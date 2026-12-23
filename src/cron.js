// Two crons. Every minute, alertTick() reads the NWS alert list and nothing else.
// Every 15 minutes, the full tick below refreshes every feed.
//
// The full tick: each refresh gets its OWN try/catch so one failing upstream
// never blocks the others, and every fetcher throws rather than writing a
// partial snapshot — so an outage keeps the last good data instead of wiping
// it. News is NOT refreshed here: Google News blocks Worker IPs, so that key
// is written out-of-band by scripts/fetch-news.mjs.
//
// Cadences differ on purpose: weather/water/fishing/traffic every tick (they
// move fast), the SPC severe outlook and the bay tide ~30 min, Houston's
// climate record once a day, tropics ~1h all year (NHC's off-season special outlooks and its
// May 15 season start would sit unread under a daily throttle), pollen only on
// weekdays until that day's count has posted and at most hourly (HHD publishes
// one count per weekday — polling more often buys nothing, and on a day it
// publishes none the hourly floor is the only thing that ends the retry),
// calendar about every three hours (calendarDue(): the district adds and moves
// events daily), MaxPreps sports about hourly (sportsDue(): scores land the
// night of a game), PurpleAir about hourly (purpleAirDue(): its readings are
// 1-hour averages, and each call costs API points), and burnban every tick (one small ArcGIS query; on
// 2026-11-16 the 4-hour gate it had added up to four hours to the map's own
// lag behind the Fire Marshal's Office).
//
// Every branch that actually FETCHES records its outcome through the recorder,
// written once at the end to the `cron_status` key — the only place
// /api/health can learn when each feed last tried and whether it worked. A
// throttled feed that was not due records nothing at all, so its previous
// attempt is carried forward: "last time it tried" must not be reset by a tick
// where it did not try. recordCronRun() also fingerprints every cached entry
// there, which is what lets /api/health report when the data on the page
// actually changed rather than when it was last rewritten.

import { KV_KEY, LAT, LON, TZ } from "./config.js";
import { ALERTS_KV_KEY, fetchAlerts, fetchWeatherParts, getJson, storeAlerts } from "./features/weather.js";
import { actualAlerts } from "./lib/alert-status.js";
import { fetchCalendar, calendarDue, CALENDAR_KV_KEY } from "./features/calendar.js";
import { fetchWaterFull, fetchUsgsPeaks, WATER_KV_KEY, WATER_GAUGES } from "./features/water.js";
import { fetchRainReadings, RAIN_STATION } from "./features/rain.js";
import { fetchWaterSamples } from "./features/waterquality.js";
import { fetchGroundwater, GW_WELL_IDS } from "./features/groundwater.js";
import { fetchFishing, FISHING_KV_KEY } from "./features/fishing.js";
import { fetchTropics, tropicsDue, TROPICS_KV_KEY } from "./features/tropics.js";
import { fetchSevereOutlook, severeDue, SEVERE_KV_KEY } from "./features/severe.js";
import { fetchTides, tidesDue, TIDES_KV_KEY } from "./features/tides.js";
import { fetchClimate, climateDue, CLIMATE_KV_KEY } from "./features/climate.js";
import { fetchTraffic, TRAFFIC_KV_KEY } from "./features/traffic.js";
import { fetchSportsFromUS, sportsDue, SPORTS_KV_KEY } from "./features/sports.js";
import { refreshPurpleAir, purpleAirDue, PURPLEAIR_KV_KEY } from "./features/purpleair.js";
import { fetchPollen, POLLEN_KV_KEY } from "./features/pollen.js";
import { fetchBurnBan, fetchHcfmoLift, applyHcfmoLift, burnbanHistory, BURNBAN_KV_KEY } from "./features/burnban.js";
import { ctDateStr, carryUvToday, uvNightlyGap } from "./features/air.js";
import { pushSevereAlerts, countPushSubscriptions, PUSH_MAX_SUBSCRIPTIONS } from "./push.js";
import { cronRunRecorder, recordCronRun } from "./api/health.js";
import { mcpRollUp } from "./mcp/metrics.js";
import { pruneHits } from "./metrics.js";
import { recordAlerts, recordMissedAlerts, recordAqi, closeAirOutages, recordGauges, recordGaugeHistory, hasGaugeHistory, recordPollen, recordBurnBan, recordRiverWarnings, recordUsgsPeaks, hasUsgsPeaks, recordRain, recordWaterSamples, hasWaterSamples, recordGroundwater, hasGroundwater, recordStationPeaks, hasStationPeaks } from "./record.js";

// The `air` row on /api/health, judged on the fresh fetch. A modeled reading
// that stands in for AirNow is a failure of the measured source, not a success
// (2026-12-15 audit, DATA-8): fetchAqi() marks it `degraded` with AirNow's
// status, and the row says so.
export function airVerdict(aqi) {
  if (aqi == null) return { ok: false, error: "AQI fetch returned nothing (AirNow and Open-Meteo both failed; see Worker logs)" };
  if (aqi.degraded) return { ok: false, error: `AirNow is unavailable (${aqi.degraded}); showing Open-Meteo's modeled AQI instead` };
  return { ok: true };
}

// The alert list once a minute, between the full ticks. It was read every 15
// minutes until the 2026-12-23 audit (LIVE-13): the site's own record shows it
// first saw NWS's last twelve messages 1 to 15 minutes after NWS sent them, eight
// on average, while a tornado warning here lasts 35 minutes on average and the
// shortest lasted 16. One NWS request and one KV write a minute. A failed read
// changes nothing and is tried again the next minute.
export const ALERT_CRON = "* * * * *";
export async function alertTick(event, env) {
  if (new Date(event?.scheduledTime ?? Date.now()).getUTCMinutes() % 15 === 0) return; // the full tick reads them
  let alerts;
  try {
    alerts = await fetchAlerts();
  } catch (e) {
    console.error("Alert check failed:", e && e.message);
    return;
  }
  // Side by side: neither may hold up or stop the other. A phone the push wakes
  // reads the list from NWS itself (fetchAlertsNow()), not the copy stored here.
  const jobs = { store: storeAlerts(env, alerts), push: pushSevereAlerts(env, alerts) };
  await Promise.all(Object.entries(jobs).map(([name, job]) => job.catch((e) => console.error(`Alert check ${name} failed:`, e && e.stack))));
}

// How old the minute check's list may be before the full tick reports that the
// check has stopped: several missed minutes, and the minute KV may lag.
const ALERT_CHECK_LATE_MS = 10 * 60 * 1000;

export async function scheduled(event, env, ctx) {
    if (event?.cron === ALERT_CRON) return alertTick(event, env);
    // Refresh the weather cache. News is NOT fetched here — it's written to the
    // KV "news" key out-of-band by scripts/fetch-news.mjs (a Claude routine),
    // because Google News blocks Worker IPs. The Worker only renders that key.
    const run = cronRunRecorder();
    // What this tick observed, kept for the record written at the end.
    const seen = {};
    try {
      // The previous snapshot stands in for whichever half of NWS fails, the
      // forecast or the alerts, and lends today's UV hours below. A failed
      // read only loses that, never the refresh.
      const prev = await env.WEATHER.get(KV_KEY, "json").catch(() => null);
      const { data, forecastError, alertsError } = await fetchWeatherParts(env, { cron: true, prev });
      // EPA's UV product drops today's daytime hours at its ~7 PM rollover;
      // keep them from the previous snapshot so "peak today" lasts until
      // midnight.
      // AQI and UV ride inside the weather fetch and come back null when their
      // upstream fails, so they need their own health rows to be seen. Judged on
      // the fresh fetch, before the UV carry-over can fill in yesterday's rows.
      const uvOk = data.uv != null;
      data.uv = carryUvToday(data.uv, prev?.uv);
      await env.WEATHER.put(KV_KEY, JSON.stringify(data));
      seen.weather = data;
      if (forecastError) run.failed("weather", forecastError);
      else run.ok("weather");
      if (alertsError) run.failed("alerts", alertsError);
      else {
        seen.alerts = data.alerts;
        // The minute check has no row of its own: a list it has not stored for ten
        // minutes means it has stopped, and only this tick is reading alerts.
        const minute = await env.WEATHER.get(ALERTS_KV_KEY, "json").catch(() => null);
        if (minute && Date.now() - Date.parse(minute.updated) > ALERT_CHECK_LATE_MS) run.failed("alerts", new Error(`the once-a-minute check last stored a list at ${minute.updated}, so alerts are being read only every 15 minutes`));
        else run.ok("alerts");
      }
      const air = airVerdict(data.aqi);
      if (air.ok) run.ok("air");
      else run.failed("air", air.error);
      if (uvOk && (!data.uv.degraded || uvNightlyGap(data.uv.degraded))) run.ok("uv");
      else if (uvOk) run.failed("uv", `EPA's hourly UV product is unavailable (${data.uv.degraded}); ${{ uvindexapi: "showing uvindexapi.com's hourly forecast instead", openuv: "showing OpenUV.io's hourly forecast instead (uvindexapi.com is down too)" }[data.uv.source] || "showing EPA's daily peak forecast only"}`);
      else run.failed("uv", "EPA UV fetch returned nothing (see Worker logs)");
      // With freshly read alerts, wake push subscribers for any NEW severe
      // warning, whether or not the forecast beside them came back. A push
      // failure is logged and never blocks the cache refresh.
      try {
        if (!alertsError) await pushSevereAlerts(env, data.alerts);
      } catch (e) {
        console.error("Cron push dispatch failed:", e && e.stack);
      }
    } catch (e) {
      console.error("Cron weather refresh failed:", e && e.stack);
      run.failed("weather", e);
      // The alerts, AQI and UV are fetched in the same call, so they were not
      // stored either.
      run.failed("alerts", e);
      run.failed("air", e);
      run.failed("uv", e);
    }
    // Count the stored push subscriptions for /api/health, against the cap
    // /api/push/subscribe enforces. One KV list a tick; never blocks the rest.
    try {
      run.pushCount(await countPushSubscriptions(env.WEATHER, PUSH_MAX_SUBSCRIPTIONS + 1000));
    } catch (e) {
      console.error("Cron push count failed:", e && e.stack);
    }
    // Refresh the Crosby ISD school calendar about every three hours
    // (calendarDue(), src/features/calendar.js): the district adds and moves
    // events daily, and the Worker CAN reach crosbyisd.org. This is NOT how
    // same-day closure announcements would reach users: those aren't
    // published to this calendar feed at all. Independent try/catch so a
    // calendar hiccup never affects the weather refresh above.
    try {
      const cur = await env.WEATHER.get(CALENDAR_KV_KEY, "json");
      if (calendarDue(cur)) {
        await env.WEATHER.put(CALENDAR_KV_KEY, JSON.stringify(await fetchCalendar()));
        run.ok("calendar");
      }
    } catch (e) {
      console.error("Cron calendar refresh failed:", e && e.stack);
      run.failed("calendar", e);
    }
    // Refresh river/bayou levels every tick (levels move fast in a flood).
    // fetchWater() throws on a total NWPS outage, so we skip the write and the
    // last good snapshot survives. Independent try/catch from the above.
    try {
      const { snapshot, history } = await fetchWaterFull();
      await env.WEATHER.put(WATER_KV_KEY, JSON.stringify(snapshot));
      seen.water = snapshot;
      seen.waterHistory = history;
      run.ok("water");
    } catch (e) {
      console.error("Cron water refresh failed:", e && e.stack);
      run.failed("water", e);
    }
    // Refresh fishing conditions every tick (USGS continuous data posts ~every
    // 15-30 min). fetchFishing() throws on a total USGS outage, so a hiccup
    // keeps the last snapshot. Independent try/catch from the above.
    try {
      await env.WEATHER.put(FISHING_KV_KEY, JSON.stringify(await fetchFishing(env)));
      run.ok("fishing");
    } catch (e) {
      console.error("Cron fishing refresh failed:", e && e.stack);
      run.failed("fishing", e);
    }
    // Refresh the Atlantic tropical outlook about hourly, all year
    // (tropicsDue(), src/features/tropics.js). fetchTropics() throws on
    // failure, so a transient NHC outage skips the write and the last
    // snapshot survives.
    try {
      const cur = await env.WEATHER.get(TROPICS_KV_KEY, "json");
      if (tropicsDue(cur)) {
        const fresh = await fetchTropics();
        await env.WEATHER.put(TROPICS_KV_KEY, JSON.stringify(fresh));
        seen.tropics = fresh;
        run.ok("tropics");
      }
    } catch (e) {
      console.error("Cron tropics refresh failed:", e && e.stack);
      run.failed("tropics", e);
    }
    // Refresh the Storm Prediction Center's day 1-3 outlook for Crosby about
    // every half hour (severeDue(), src/features/severe.js). It throws on a
    // failed request or a shape it cannot read, so the last outlook survives.
    try {
      const cur = await env.WEATHER.get(SEVERE_KV_KEY, "json");
      if (severeDue(cur)) {
        await env.WEATHER.put(SEVERE_KV_KEY, JSON.stringify(await fetchSevereOutlook()));
        run.ok("severe");
      }
    } catch (e) {
      console.error("Cron severe outlook refresh failed:", e && e.stack);
      run.failed("severe", e);
    }
    // Refresh Galveston Bay's tide at Morgans Point about every half hour
    // (tidesDue(), src/features/tides.js), for /fishing. It throws when the
    // highs and lows are missing, so the last snapshot survives.
    try {
      const cur = await env.WEATHER.get(TIDES_KV_KEY, "json");
      if (tidesDue(cur)) {
        await env.WEATHER.put(TIDES_KV_KEY, JSON.stringify(await fetchTides()));
        run.ok("tides");
      }
    } catch (e) {
      console.error("Cron tides refresh failed:", e && e.stack);
      run.failed("tides", e);
    }
    // Today's normals and records in Houston's weather record (ACIS), once per
    // Central date (climateDue(), src/features/climate.js). It throws on an
    // unusable answer, so the last snapshot stays; /weather shows a snapshot
    // only for the date it describes.
    try {
      const cur = await env.WEATHER.get(CLIMATE_KV_KEY, "json");
      if (climateDue(cur)) {
        await env.WEATHER.put(CLIMATE_KV_KEY, JSON.stringify(await fetchClimate()));
        run.ok("climate");
      }
    } catch (e) {
      console.error("Cron climate refresh failed:", e && e.stack);
      run.failed("climate", e);
    }
    // Refresh Crosby-corridor traffic every tick (TranStar updates the feeds
    // about once a minute; incidents and high-water reports move fast).
    // fetchTraffic() throws only when BOTH feeds fail, so a total TranStar
    // outage skips the write and the last snapshot survives.
    try {
      await env.WEATHER.put(TRAFFIC_KV_KEY, JSON.stringify(await fetchTraffic()));
      run.ok("traffic");
    } catch (e) {
      console.error("Cron traffic refresh failed:", e && e.stack);
      run.failed("traffic", e);
    }
    // Refresh the pollen & mold count on weekday mornings only — HHD publishes
    // exactly one count per weekday, so a flat age threshold is the wrong
    // mechanism (it can't tell "still waiting on today's count" from "already
    // have it"). Skip the block entirely on Sat/Sun (Central time); on
    // weekdays, only fetch if the cached entry's countDate isn't today's date
    // yet. fetchPollen() throws on failure OR an unparseable layout, so the
    // last good count survives.
    //
    // The 1h floor bounds the case that condition can't settle. "Keep asking
    // until countDate is today" self-limits on a normal weekday — it stops the
    // moment the morning count lands — but nothing ended it on a day the count
    // never arrives, so it ran all 96 ticks. That is not hypothetical: HHD
    // doesn't publish on City of Houston holidays (Labor Day, Thanksgiving,
    // Christmas…), and on 2026-09-04 a slug change hid a count that HAD been
    // published, which put the feed in that state every weekday until it was
    // fixed. Each tick costs two requests to a city health department, so the
    // floor is politeness, not correctness — a count still lands within an hour
    // of posting, which is immaterial for a once-a-day number.
    //
    // Deliberately keyed on the last successful WRITE, not the last attempt:
    // the case being bounded is a fetch that SUCCEEDS and re-stores the same
    // countDate (quiet, and persists for days). A throwing upstream writes
    // nothing, so it still retries each tick — that one is loud in /api/health
    // (ok:false with the error) and transient, so it doesn't need a floor.
    try {
      const weekday = new Date().toLocaleDateString("en-US", { timeZone: TZ, weekday: "short" });
      if (weekday !== "Sat" && weekday !== "Sun") {
        const cur = await env.WEATHER.get(POLLEN_KV_KEY, "json");
        const today = ctDateStr(Date.now());
        const sinceWrite = cur?.updated ? Date.now() - new Date(cur.updated).getTime() : Infinity;
        // Written as "is it throttled" rather than "is it old enough" so an
        // unparseable `updated` (NaN) fails OPEN and fetches. The inverted form
        // would compare NaN, get false, and skip forever — a brand-new silent
        // freeze in the throttle added to stop one.
        const throttled = Number.isFinite(sinceWrite) && sinceWrite <= 3600 * 1000;
        if ((!cur || !cur.groups || !cur.countDate || cur.countDate !== today) && !throttled) {
          const fresh = await fetchPollen();
          await env.WEATHER.put(POLLEN_KV_KEY, JSON.stringify(fresh));
          seen.pollen = fresh;
          run.ok("pollen");
        }
      }
    } catch (e) {
      console.error("Cron pollen refresh failed:", e && e.stack);
      run.failed("pollen", e);
    }
    // Refresh the Harris County burn-ban status every tick. It was gated at 12h,
    // then 4h (2026-08-26). On 2026-11-16 the Fire Marshal's Office lifted the
    // ban, the Forest Service map followed the next day, and the 4h gate kept
    // the site on "in effect" for hours after the map changed. The query is
    // one small ArcGIS request, so there is no reason to add delay of our own.
    // fetchBurnBan() throws on failure, an error-shaped body, or an
    // unrecognized status, so a transient TFS outage skips the write and the
    // last good status survives.
    try {
      const cur = await env.WEATHER.get(BURNBAN_KV_KEY, "json");
      const age = cur?.updated ? Date.now() - new Date(cur.updated).getTime() : Infinity;
      if (!cur || (cur.status !== "Yes" && cur.status !== "No") || !Array.isArray(cur.neighbors) || age > 10 * 60 * 1000) {
        // burnbanHistory carries the status-history stamps forward off the
        // PREVIOUS entry, so the write has to be built from `cur` — a bare
        // fetchBurnBan() result would reset "since when" on every refresh.
        // While the map says "Yes", check the Fire Marshal's homepage for a
        // lift the map has not shown yet. Its failure never costs the refresh.
        const tfs = await fetchBurnBan();
        const lift = tfs.status === "Yes" ? await fetchHcfmoLift().catch((e) => (console.error("Fire Marshal lift check failed:", e && e.message), null)) : null;
        const fresh = burnbanHistory(cur, applyHcfmoLift(tfs, lift));
        await env.WEATHER.put(BURNBAN_KV_KEY, JSON.stringify(fresh));
        seen.burnban = fresh;
        run.ok("burnban");
      }
    } catch (e) {
      console.error("Cron burnban refresh failed:", e && e.stack);
      run.failed("burnban", e);
    }
    // Crosby High School's varsity schedules and scores from MaxPreps, about
    // hourly (sportsDue(), src/features/sports.js). A sport whose page fails
    // keeps its last schedule inside the new snapshot, and the row reports the
    // failure; fetchSports() throws only when every sport fails, so a MaxPreps
    // outage keeps the whole last snapshot. The fetch runs in a Durable Object
    // placed in eastern North America: MaxPreps refuses European Cloudflare
    // locations, and a cron can run in any (fetchSportsFromUS()).
    try {
      const cur = await env.WEATHER.get(SPORTS_KV_KEY, "json");
      if (sportsDue(cur)) {
        const { snapshot, failed } = await fetchSportsFromUS(env, cur);
        await env.WEATHER.put(SPORTS_KV_KEY, JSON.stringify(snapshot));
        if (failed.length) run.failed("sports", new Error(`kept the last schedule for ${failed.join("; ")}`));
        else run.ok("sports");
      }
    } catch (e) {
      console.error("Cron sports refresh failed:", e && e.stack);
      run.failed("sports", e);
    }
    // Nearby PurpleAir sensors for /air, about hourly (purpleAirDue(),
    // src/features/purpleair.js), only when PURPLEAIR_API_KEY is set. The
    // state is stored even on a failure (its attempt time and any back-off,
    // the last good reading kept), so a failing key is not retried every tick.
    // The readings stay in this key and on the /air pages: never in the API,
    // MCP or the feeds (PurpleAir's licence, docs/ops/purpleair.md).
    try {
      if (env.PURPLEAIR_API_KEY) {
        const cur = await env.WEATHER.get(PURPLEAIR_KV_KEY, "json");
        if (purpleAirDue(cur)) {
          const { state, error } = await refreshPurpleAir(env, cur);
          await env.WEATHER.put(PURPLEAIR_KV_KEY, JSON.stringify(state));
          if (error) run.failed("purpleair", error);
          else run.ok("purpleair");
        }
      }
    } catch (e) {
      console.error("Cron PurpleAir refresh failed:", e && e.stack);
      run.failed("purpleair", e);
    }
    // File what this tick observed in the record (src/record.js). After every
    // cache write, so the record can never cost a live page its refresh.
    await recordTick(env, seen, run);

    // Fold the per-isolate MCP counters into the durable record. Its own
    // try/catch, and deliberately NOT a `run` feed: this is not a content feed,
    // and a fake row in /api/health's table would cost that endpoint the
    // honesty it exists for. Its health is reported inside `mcp_metrics.rollup`
    // and surfaced by /api/mcp-usage.
    try {
      await mcpRollUp(env);
    } catch (e) {
      console.error("Cron MCP metrics rollup failed:", e && e.stack);
    }

    // Drop page-request totals past retention. Once a day is plenty, so it
    // runs on the first tick of the 09:00 UTC hour. Not a `run` feed, for the
    // same reason the MCP rollup is not.
    try {
      const now = new Date();
      if (now.getUTCHours() === 9 && now.getUTCMinutes() < 15) await pruneHits(env);
    } catch (e) {
      console.error("Cron site-metrics prune failed:", e && e.stack);
    }

    // After everything it describes, so a failure here cannot affect it.
    await recordCronRun(env, run);
}

// Write this tick's observations to D1. Each writer is isolated, so one
// failing table does not stop the others, and the outcome is reported as the
// `record` row on /api/health — with Workers Logs off, that row is the only
// place a failing database would show.
async function recordTick(env, seen, run) {
  if (!env.DB) return;
  const errors = [];
  const step = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      errors.push(`${name}: ${(e && e.message) || e}`);
      console.error(`Cron record (${name}) failed:`, e && e.stack);
    }
  };
  const now = new Date();
  const topOfHour = now.getUTCMinutes() < 15;

  if (seen.alerts) await step("alerts", () => recordAlerts(env, seen.alerts));
  // A tick sees only what is active at that moment, so an alert issued and
  // cancelled between two ticks was never filed: Dense Fog Advisory 28 lasted
  // five minutes on 2026-12-13 (2026-12-22 audit, DATA-13). NWS lists every
  // message of the last seven days for a point; once an hour, file the ones no
  // tick saw, cancellations included.
  if (topOfHour) {
    await step("missed alerts", async () => {
      const week = await getJson(`https://api.weather.gov/alerts?point=${LAT},${LON}`);
      await recordMissedAlerts(env, actualAlerts(week.features ?? []));
    });
  }
  if (seen.weather) {
    await step("air quality", () => recordAqi(env, seen.weather));
    await step("air outages", () => closeAirOutages(env, seen.weather.aqi));
  }
  if (seen.water) {
    await step("gauges", () => recordGauges(env, seen.water));
    // Crests and impact statements change a few times a decade: once a day,
    // or at once when the tables are still empty.
    await step("gauge history", async () => {
      if ((now.getUTCHours() === 10 && topOfHour) || !(await hasGaugeHistory(env))) await recordGaugeHistory(env, seen.waterHistory);
    });
    // USGS annual peaks change once a year at most: on the same daily tick, or
    // at once while the table is empty. One request per gauge.
    await step("usgs peaks", async () => {
      if (!((now.getUTCHours() === 10 && topOfHour) || !(await hasUsgsPeaks(env)))) return;
      for (const g of seen.water.gauges) {
        if (g.usgsId) await recordUsgsPeaks(env, g.lid, g.usgsId, await fetchUsgsPeaks(env, g.usgsId));
      }
    });
    // A still-reporting USGS station elsewhere on a gauge's water (Goose Creek
    // at Baytown): its annual peaks in station_peaks, on the same daily tick,
    // or at once while it has none.
    await step("nearby peaks", async () => {
      for (const g of WATER_GAUGES) {
        if (!g.nearby) continue;
        if (!(now.getUTCHours() === 10 && topOfHour) && (await hasStationPeaks(env, g.nearby.usgsId))) continue;
        await recordStationPeaks(env, g.nearby.usgsId, await fetchUsgsPeaks(env, g.nearby.usgsId));
      }
    });
  }
  // River flood warnings for the tracked gauges, from NWS's own products.
  await step("river warnings", () => recordRiverWarnings(env, new Set(WATER_GAUGES.map((g) => g.lid))));
  // Pollen and the burn ban are fetched only when due, so the cached value is
  // also filed once an hour: that seeds the record after a deploy and keeps a
  // count from being missed when the fetch and the first write straddle one.
  const cached = async (key) => (topOfHour ? env.WEATHER.get(key, "json").catch(() => null) : null);
  await step("pollen", async () => {
    const pollen = seen.pollen || (await cached(POLLEN_KV_KEY));
    if (pollen) await recordPollen(env, pollen);
  });
  await step("burn ban", async () => {
    const ban = seen.burnban || (await cached(BURNBAN_KV_KEY));
    if (ban) await recordBurnBan(env, ban);
  });

  // Rain at the Lake Houston dam: the last 26 hours every tick, and the last
  // 35 days once a day so USGS's revisions of provisional readings land.
  await step("rain", async () => {
    const days = now.getUTCHours() === 10 && topOfHour ? 35 : 26 / 24;
    await recordRain(env, RAIN_STATION, await fetchRainReadings(env, new Date(now.getTime() - days * 86400e3).toISOString(), now.toISOString()));
  });

  // TCEQ water samples: the whole published history (about 1 MB) once a day
  // at 11:00 UTC, so revisions of old results land, or at once while the
  // table is empty.
  await step("water samples", async () => {
    if ((now.getUTCHours() === 11 && topOfHour) || !(await hasWaterSamples(env))) await recordWaterSamples(env, await fetchWaterSamples());
  });

  // Groundwater: USGS measures these wells by hand a few times a year, and
  // revises provisional readings; once a day at 12:00 UTC re-read each well's
  // last 400 days. While the table is empty, read every well's whole record.
  await step("groundwater", async () => {
    const empty = !(await hasGroundwater(env));
    if (!(now.getUTCHours() === 12 && topOfHour) && !empty) return;
    const since = empty ? null : new Date(now.getTime() - 400 * 86400e3).toISOString();
    for (const site of GW_WELL_IDS) await recordGroundwater(env, await fetchGroundwater(env, site, since));
  });

  if (errors.length) run.failed("record", new Error(errors.join("; ")));
  else run.ok("record");
}
