// Air quality and UV — the vertical slice: upstream fetch, derived helpers,
// the /air page, and the JSON shape, together.
//
// Neither number comes from NWS. UV is the EPA's hourly forecast for Crosby's
// ZIP; AQI is measured from EPA/AirNow monitors with an Open-Meteo modeled
// fallback. Both are folded into the `weather` KV entry by fetchWeather()
// rather than getting their own keys, and both are labeled by source wherever
// they appear.

import { LAT, LON, TZ, UPSTREAM_TIMEOUT_MS } from "../config.js";
import { T, canonicalFor, hreflangTags } from "../i18n.js";
import { esc, fullTime, dateStamp, fmt } from "../lib/format.js";
import { BASE_CSS } from "../assets/base-css.js";
import { topbar, footer, scrollBox } from "../chrome.js";
import { JSONLD_SITE, sharedHead } from "../seo.js";
import { purpleAirCardHtml, purpleAirMd, pm25Aqi } from "./purpleair.js";

// UV index — the EPA's hourly UV forecast for Crosby's ZIP (Envirofacts, no
// API key; Worker reachability canary-verified before shipping, like NHC).
// The one weather number on the site sourced from EPA rather than NWS. EPA
// publishes DATE_TIME in the ZIP's LOCAL wall-clock time (Central here) and
// the product only covers roughly 6 AM–8 PM — and its row list can wrap into
// the previous day's evening hours, so consumers always filter by CT date.
export const UV_ZIP = "77532"; // Crosby
export const UV_MONTHS = { JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06", JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12" };
async function fetchUvHourly() {
  const res = await fetch(`https://data.epa.gov/efservice/getEnvirofactsUVHOURLY/ZIP/${UV_ZIP}/JSON`, {
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), headers: { "User-Agent": "crosbynews.com", Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`EPA UV request failed: ${res.status}`);
  const rows = await res.json();
  const hourly = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    // DATE_TIME like "Jul/04/2026 01 PM" (local Central wall time).
    const m = /^([A-Za-z]{3})\/(\d{2})\/(\d{4})\s+(\d{1,2})\s+(AM|PM)$/.exec(String(r.DATE_TIME || "").trim());
    const mon = m && UV_MONTHS[m[1].toUpperCase()];
    if (!mon) continue;
    let hour = Number(m[4]) % 12;
    if (m[5].toUpperCase() === "PM") hour += 12;
    hourly.push({ date: `${m[3]}-${mon}-${m[2]}`, hour, value: Number(r.UV_VALUE) || 0 });
  }
  if (!hourly.length) throw new Error("EPA UV: no parseable rows");
  return { hourly };
}

// EPA's DAILY product: one row, the forecast day's peak index. A separate
// product from the hourly one, and it has stayed up while the hourly one was
// down (2026-11-10: hourly answered 404 "could not be found for that location"
// for every Texas and New York ZIP for over a day, while California ZIPs and
// this daily product kept working).
export function parseUvDaily(rows) {
  const r = Array.isArray(rows) ? rows[0] : null;
  const m = /^([A-Za-z]{3})\/(\d{2})\/(\d{4})$/.exec(String(r?.DATE || "").trim());
  const mon = m && UV_MONTHS[m[1].toUpperCase()];
  const peak = Number(r?.UV_INDEX);
  if (!mon || !Number.isFinite(peak) || String(r.UV_INDEX).trim() === "") return null;
  return { date: `${m[3]}-${mon}-${m[2]}`, peak };
}
async function fetchUvDaily() {
  const res = await fetch(`https://data.epa.gov/efservice/getEnvirofactsUVDAILY/ZIP/${UV_ZIP}/JSON`, {
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), headers: { "User-Agent": "crosbynews.com", Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`EPA daily UV request failed: ${res.status}`);
  const daily = parseUvDaily(await res.json());
  if (!daily) throw new Error("EPA daily UV: no parseable row");
  return daily;
}

// uvindexapi.com: a free hourly UV forecast that says its data comes from
// NOAA. The operator is not named, there is no uptime promise, and the data is
// CC BY-SA 4.0, which requires a visible link to uvindexapi.com wherever its
// numbers are shown (uvAttributionHtml below, and `attribution` in the JSON).
// Used only while EPA's hourly product is down. Its values are decimals over
// all 24 hours; they are rounded to whole numbers and kept to the hours EPA's
// product covers for the forecast day, so every consumer reads the same shape.
// Worker reachability canary-verified 2026-12-02.
export const UVINDEX_SITE = "https://uvindexapi.com";
const UVINDEX_FORECAST = `${UVINDEX_SITE}/api/v1/forecast?latitude=${LAT}&longitude=${LON}&timezone=${TZ}&hourly=true`;
export const UV_DAY_HOURS = [6, 18];
export function parseUvIndexApi(json, today) {
  if (json?.ok !== true || json?.timezone?.id !== TZ || !Array.isArray(json.hourly)) return null;
  const last = new Date(Date.parse(`${today}T12:00:00Z`) + 2 * 86400000).toISOString().slice(0, 10);
  const hourly = [];
  for (const r of json.hourly) {
    const d = /^\d{4}-\d{2}-\d{2}$/.exec(String(r?.date || ""));
    const t = /^(\d{2}):00(?::00)?$/.exec(String(r?.time || ""));
    const value = Number(r?.uv_index);
    if (!d || !t || r.uv_index == null || !Number.isFinite(value)) continue;
    const hour = Number(t[1]);
    if (r.date < today || r.date > last || hour < UV_DAY_HOURS[0] || hour > UV_DAY_HOURS[1]) continue;
    hourly.push({ date: r.date, hour, value: Math.round(value) });
  }
  return hourly.length ? hourly : null;
}
async function fetchUvIndexApi() {
  const res = await fetch(UVINDEX_FORECAST, {
    headers: { "User-Agent": "crosbynews.com", Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`uvindexapi.com request failed: ${res.status}`);
  const hourly = parseUvIndexApi(await res.json(), ctDateStr(Date.now()));
  if (!hourly) throw new Error("uvindexapi.com: no parseable rows");
  return { hourly };
}

// OpenUV.io: the last hourly fallback, on the owner's free key (Worker secret
// OPENUV_API_KEY, 50 requests a day). Its terms allow showing the data to this
// site's own visitors and forbid passing it on ("under no circumstances
// whatsoever may You transfer ... outside of your application(s)"), so its
// numbers appear on pages only, never in /api/weather or MCP (uvForExport).
// Its UV is clear-sky by its own FAQ: computed from the sun's zenith angle and
// ozone (NASA OMI OMTO3e) with NIWA's model, factored for elevation and
// sun-earth distance, with cloud correction left to the client: its FAQ gives
// the factors and invites apps to apply them ("you could use that information
// ... to correct OpenUV UV Index value"). fetchWeather() does, per hour, with
// the NWS gridpoint sky-cover forecast (applyCloudCover); without it the
// clear-sky numbers are shown and labeled so. Seen 2026-12-02: its Dec 2
// forecast matched Dec 1's although Dec 2 was cloudier. A forecast covers one day, sunrise to
// sunset, stamped a few seconds off the hour; `dt` picks the day.
//
// Quota: calls are made only from the cron (never from a request's cold
// warm, where several regions could each miss the throttle), at most one
// attempt (two calls: today and tomorrow) every OPENUV_EVERY_MS, recorded
// whether it succeeded or not, in the `openuv` KV key. A 401/403 or fewer than
// OPENUV_MIN_LEFT requests left stops further calls for OPENUV_BLOCK_MS.
export const OPENUV_SITE = "https://www.openuv.io";
export const OPENUV_KV_KEY = "openuv";
export const OPENUV_EVERY_MS = 2 * 3600 * 1000;
export const OPENUV_BLOCK_MS = 12 * 3600 * 1000;
export const OPENUV_MIN_LEFT = 10;
const ctHourOf = (ms) => Number(new Date(ms).toLocaleString("en-US", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" })) % 24;
const plusDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export function parseOpenUv(json, date) {
  const rows = [];
  for (const r of Array.isArray(json?.result) ? json.result : []) {
    const ms = Date.parse(r?.uv_time);
    const value = Number(r?.uv);
    if (!Number.isFinite(ms) || r?.uv == null || !Number.isFinite(value)) continue;
    const at = Math.round(ms / 3600000) * 3600000;
    const hour = ctHourOf(at);
    if (ctDateStr(at) !== date || hour < UV_DAY_HOURS[0] || hour > UV_DAY_HOURS[1]) continue;
    rows.push({ date, hour, value: Math.round(value), raw: value });
  }
  return rows;
}

// OpenUV's FAQ cloud factors, on its cloud-cover fraction thresholds (NWS
// sky cover is a percent). Its rain/sleet/snow rule is not applied: NWS gives
// precipitation as a probability, not a condition, and a forecast that is
// mostly overcast is already in the 31% band.
export function openUvCloudFactor(skyPercent) {
  if (skyPercent >= 90) return 0.31;
  if (skyPercent >= 70) return 0.73;
  if (skyPercent >= 20) return 0.89;
  return 1;
}
// NWS gridpoint skyCover ({ validTime: "2026-12-02T06:00:00+00:00/PT2H",
// value: 58 }) as a Map "YYYY-MM-DD H" (Central) → percent, one entry per hour
// each value covers.
export function skyCoverByHour(grid) {
  const out = new Map();
  for (const v of grid?.properties?.skyCover?.values ?? []) {
    const m = /^([^/]+)\/P(?:(\d+)D)?(?:T(?:(\d+)H)?)?$/.exec(String(v?.validTime || ""));
    const start = m && Date.parse(m[1]);
    if (!m || !Number.isFinite(start) || !Number.isFinite(v.value)) continue;
    const hours = Number(m[2] || 0) * 24 + Number(m[3] || 0);
    for (let i = 0; i < hours; i++) {
      const ms = start + i * 3600000;
      out.set(`${ctDateStr(ms)} ${ctHourOf(ms)}`, v.value);
    }
  }
  return out;
}
// Each OpenUV hour times its cloud factor, rounded. `cloudAdjusted` is true
// only when every hour had a sky-cover value; an hour without one keeps its
// clear-sky value. Rows cached before `raw` existed use their rounded value.
export function applyCloudCover(uv, sky) {
  if (!Array.isArray(uv?.hourly)) return uv;
  let all = sky instanceof Map && sky.size > 0;
  const hourly = uv.hourly.map((e) => {
    const raw = Number.isFinite(e.raw) ? e.raw : e.value;
    const pct = sky instanceof Map ? sky.get(`${e.date} ${e.hour}`) : undefined;
    if (!Number.isFinite(pct)) { all = false; return { date: e.date, hour: e.hour, value: Math.round(raw), raw }; }
    return { date: e.date, hour: e.hour, value: Math.round(raw * openUvCloudFactor(pct)), raw, sky: pct };
  });
  return { ...uv, hourly, cloudAdjusted: all };
}
async function openUvDay(key, date) {
  const res = await fetch(`https://api.openuv.io/api/v1/forecast?lat=${LAT}&lng=${LON}&alt=10&dt=${date}T18:00:00.000Z`, {
    headers: { "x-access-token": key, "User-Agent": "crosbynews.com", Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  const left = Number(res.headers.get("x-ratelimit-remaining"));
  if (!res.ok) return { status: res.status, left, rows: [] };
  return { status: res.status, left, rows: parseOpenUv(await res.json(), date) };
}
// Today's and tomorrow's rows: from the `openuv` cache, refreshed only when
// `allowFetch` (the cron) and the throttle allows. Null when there are none.
export async function openUvRows(env, { allowFetch = false } = {}) {
  const key = env?.OPENUV_API_KEY;
  if (!key || !env?.WEATHER) return null;
  const now = Date.now();
  const today = ctDateStr(now), tomorrow = plusDays(today, 1);
  const state = (await env.WEATHER.get(OPENUV_KV_KEY, "json").catch(() => null)) || {};
  const keep = (rows) => (Array.isArray(rows) ? rows.filter((e) => e.date === today || e.date === tomorrow) : []);
  const cached = keep(state.hourly);
  const due = allowFetch && now - (Date.parse(state.lastAttemptAt) || 0) >= OPENUV_EVERY_MS && !(Date.parse(state.blockedUntil) > now);
  if (!due) return cached.length ? cached : null;
  const next = { ...state, lastAttemptAt: new Date(now).toISOString() };
  const fresh = [];
  for (const date of [today, tomorrow]) {
    const r = await openUvDay(key, date).catch((e) => ({ error: String(e && e.message), rows: [] }));
    fresh.push(...r.rows);
    next.lastStatus = r.status ?? r.error;
    if (Number.isFinite(r.left)) next.left = r.left;
    if (r.status === 401 || r.status === 403 || (Number.isFinite(r.left) && r.left < OPENUV_MIN_LEFT)) {
      next.blockedUntil = new Date(now + OPENUV_BLOCK_MS).toISOString();
      break;
    }
  }
  if (fresh.length) {
    const have = new Set(fresh.map((e) => e.date));
    next.hourly = [...fresh, ...cached.filter((e) => !have.has(e.date))];
    next.fetchedAt = new Date(now).toISOString();
  } else next.hourly = cached;
  await env.WEATHER.put(OPENUV_KV_KEY, JSON.stringify(next)).catch((e) => console.error("openuv state write failed:", e && e.message));
  return next.hourly.length ? next.hourly : null;
}

// The chain: EPA's hourly product; uvindexapi.com's hourly forecast; EPA's
// daily peak when it is for today; OpenUV.io's hourly forecast (with `env`;
// it fetches only when `allowOpenUvFetch`, i.e. from the cron); EPA's daily
// peak for an earlier date. Every fallback carries `degraded` so the cron can
// say on /api/health that EPA's hourly product is down, and the hourly
// fallbacks carry `source`. With only the daily peak there is no current-hour
// value, and nothing invents one.
export async function fetchUv({ env, allowOpenUvFetch = false } = {}) {
  try {
    return await fetchUvHourly();
  } catch (hourlyError) {
    const degraded = (hourlyError && hourlyError.message) || "hourly product unavailable";
    const alt = await fetchUvIndexApi().catch((e) => {
      console.error("uvindexapi.com UV fetch failed:", e && e.message);
      return null;
    });
    if (alt) return { ...alt, source: "uvindexapi", degraded };
    const daily = await fetchUvDaily().catch(() => null);
    if (daily && daily.date === ctDateStr(Date.now())) return { hourly: [], daily, degraded };
    const ou = await openUvRows(env, { allowFetch: allowOpenUvFetch }).catch((e) => {
      console.error("OpenUV fetch failed:", e && e.message);
      return null;
    });
    if (ou) return { hourly: ou, source: "openuv", degraded };
    if (!daily) throw hourlyError;
    return { hourly: [], daily, degraded };
  }
}

// Which forecast the stored UV numbers came from, for every place that shows
// or serves them.
export const uvAltSource = (data) => data?.uv?.source || null;
export const uvFromUvIndexApi = (data) => uvAltSource(data) === "uvindexapi";
// What leaves the site's own pages (/api/weather, MCP): the same data, with
// OpenUV.io's numbers taken out, since its terms forbid passing them on.
export const uvForExport = (data) => (uvAltSource(data) === "openuv" ? { ...data, uv: null } : data);
export function uvSourceInfo(data) {
  const src = uvAltSource(data);
  if (src === "openuv") {
    return { source: "Not included: the only UV forecast available right now is OpenUV.io's, whose terms allow showing it only on crosbynews.com's own pages. The U.S. EPA's hourly UV product and uvindexapi.com are unavailable." };
  }
  return src === "uvindexapi"
    ? {
        source: "uvindexapi.com hourly forecast (data it says comes from NOAA), shown while the U.S. EPA's hourly UV product is unavailable",
        attribution: "UV Index Data retrieved from https://uvindexapi.com.",
        license: "CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/)",
      }
    : { source: "U.S. EPA (Envirofacts UV, ZIP 77532)" };
}
export const uvAttributionHtml = (lang, src = "uvindexapi") =>
  src === "openuv"
    ? T(
        lang,
        `UV forecast from <a href="${OPENUV_SITE}">OpenUV.io</a>, shown while the EPA's forecasts and uvindexapi.com are not available.`,
        `Pronóstico UV de <a href="${OPENUV_SITE}">OpenUV.io</a>, mostrado mientras los pronósticos de la EPA y uvindexapi.com no están disponibles.`,
      )
    : T(
        lang,
        `UV forecast from <a href="${UVINDEX_SITE}">uvindexapi.com</a>, shown while the EPA's hourly forecast is not available.`,
        `Pronóstico UV de <a href="${UVINDEX_SITE}">uvindexapi.com</a>, mostrado mientras el pronóstico por hora de la EPA no está disponible.`,
      );
// The same credit for a page's Markdown form, the one the site offers agents.
// uvindexapi.com's terms ask for a visible link wherever its numbers are shown,
// and until 2026-12 the Markdown of /, /es, /weather and /es/weather printed
// the fallback UV value with no source at all, every night while EPA's hourly
// product is down (2026-12-15 audit, UI-11).
export const uvAttributionMd = (lang, src = "uvindexapi") =>
  src === "openuv"
    ? T(
        lang,
        `UV forecast from [OpenUV.io](${OPENUV_SITE}), shown while the EPA's forecasts and uvindexapi.com are not available.`,
        `Pronóstico UV de [OpenUV.io](${OPENUV_SITE}), mostrado mientras los pronósticos de la EPA y uvindexapi.com no están disponibles.`,
      )
    : T(
        lang,
        `UV forecast from [uvindexapi.com](${UVINDEX_SITE}), shown while the EPA's hourly forecast is not available.`,
        `Pronóstico UV de [uvindexapi.com](${UVINDEX_SITE}), mostrado mientras el pronóstico por hora de la EPA no está disponible.`,
      );

// EPA's hourly product answers 404 every night until the new forecast day
// posts, around 3:15 AM Central (seen after midnight on Nov 13 and Nov 17,
// 2026, and nightly through the week between). The gap starts in the evening,
// not at midnight: on Dec 18, 2026 the site switched to uvindexapi.com at the
// 6:15 PM tick and EPA still answered 404 at 9:54 PM (2026-12-19 audit,
// LIVE-7). In those hours fetchUv() shows uvindexapi.com's hourly rows whenever
// it answers (EPA's daily peak only when it does not), so a 404 from 6 PM to
// 4 AM Central is the product's schedule, not an outage.
export const UV_GAP_FROM_HOUR = 18;
export const UV_GAP_UNTIL_HOUR = 4;
export function uvNightlyGap(degraded, ms = Date.now()) {
  if (!degraded || !/\b404\b/.test(String(degraded))) return false;
  const hour = Number(new Date(ms).toLocaleString("en-US", { timeZone: TZ, hour: "2-digit", hour12: false })) % 24;
  return hour >= UV_GAP_FROM_HOUR || hour < UV_GAP_UNTIL_HOUR;
}

// Current-hour and peak-of-today UV from the stored entries, matched on the
// CT wall clock (the convention EPA publishes in). Null-safe: cache entries
// written before this feature have no `uv`, and hours outside the product's
// window simply don't match.
export const ctDateStr = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: TZ });
export function uvCurrent(data) {
  const entries = data?.uv?.hourly;
  if (!Array.isArray(entries)) return null;
  const now = Date.now();
  const date = ctDateStr(now);
  const hour = Number(new Date(now).toLocaleString("en-US", { timeZone: TZ, hour: "2-digit", hour12: false })) % 24;
  const hit = entries.find((e) => e.date === date && e.hour === hour);
  return hit ? hit.value : null;
}
// The product is one forecast day (6 AM–6 PM) plus the previous evening, and it
// rolls to tomorrow around 7 PM. After that, a fresh fetch carries none of
// today's daytime hours — carryUvToday() keeps them from the previous snapshot
// so the peak survives until midnight. A peak is reported only for a date whose
// rows include midday (12 and 13 cover solar noon in both CST and CDT): a cold
// cache warmed after the rollover has only zero-UV evening rows for today, and
// their max of 0 is not the day's peak.
export function uvPeakOn(data, date) {
  const entries = data?.uv?.hourly;
  if (!Array.isArray(entries)) return null;
  const day = entries.filter((e) => e.date === date);
  if (day.some((e) => e.hour === 12) && day.some((e) => e.hour === 13)) return Math.max(...day.map((e) => e.value));
  // No usable hourly rows for that date: EPA's own daily peak, if it is for
  // the same date.
  const daily = data.uv.daily;
  return daily && daily.date === date && Number.isFinite(daily.peak) ? daily.peak : null;
}
export const uvPeakToday = (data) => uvPeakOn(data, ctDateStr(Date.now()));
// The day a UV forecast is about: today, or tomorrow once NWS's first daytime
// period is tomorrow's (the evening), when today's peak is behind us.
export function uvFocusDate(data) {
  const today = ctDateStr(Date.now());
  const day = (data?.periods ?? []).find((p) => p.isDaytime);
  return day ? ctDateStr(Date.parse(day.startTime)) : today;
}
// Merge today's rows from the previous `uv` snapshot into a fresh fetch, for
// hours the fresh product no longer carries. Fresh rows win on overlap; rows
// for any other date are dropped, so the carry ends at CT midnight on its own.
// Rows are carried only between snapshots from the same forecast, so one day
// never mixes EPA's numbers with uvindexapi.com's (EPA's hourly product is
// down every night, so the source switches at least twice a day).
export function carryUvToday(fresh, prev) {
  if (!Array.isArray(fresh?.hourly) || !Array.isArray(prev?.hourly)) return fresh;
  if ((fresh.source || "epa") !== (prev.source || "epa")) return fresh;
  const date = ctDateStr(Date.now());
  const have = new Set(fresh.hourly.map((e) => `${e.date} ${e.hour}`));
  const kept = prev.hourly.filter((e) => e.date === date && !have.has(`${e.date} ${e.hour}`));
  return kept.length ? { ...fresh, hourly: [...fresh.hourly, ...kept] } : fresh;
}
// EPA/WHO UV index categories.
export function uvCategory(v, lang = "en") {
  if (v == null) return null;
  if (v >= 11) return T(lang, "Extreme", "Extremo");
  if (v >= 8) return T(lang, "Very High", "Muy alto");
  if (v >= 6) return T(lang, "High", "Alto");
  if (v >= 3) return T(lang, "Moderate", "Moderado");
  return T(lang, "Low", "Bajo");
}

// Air quality (US AQI). Two sources, in preference order:
//   1. AirNow (EPA/AirNow official MEASURED monitors) — the current observation
//      for the "Houston-Galveston-Brazoria" reporting area, the nearest official
//      area, which includes Crosby. A real monitor reading, not a model. Needs
//      the AIRNOW_API_KEY Worker secret; Worker reachability to airnowapi.org was
//      canary-verified from the deployed runtime before shipping.
//   2. Open-Meteo — a MODELED US AQI for Crosby's exact coordinates (CAMS-based,
//      no key). The fallback when AirNow is unavailable, the key is unset, or the
//      monitors report nothing (e.g. a station outage). Labeled "modeled".
// Either way it's a REGIONAL/estimated value (no EPA monitor sits in Crosby
// itself), so the source and its nature are labeled honestly everywhere it
// appears — measured metro-area vs modeled local. Folded into the `weather` KV
// entry as `aqi:{...}`, failure-tolerant (aqi:null on any error) so it can never
// block the NWS refresh. Unlike UV, AQI is meaningful day and night.
//
// Canonical pollutant tokens → bilingual labels, shared by both sources.
export const AQI_POLLUTANTS = {
  pm25: ["PM2.5", "PM2.5"],
  pm10: ["PM10", "PM10"],
  ozone: ["ozone", "ozono"],
  no2: ["nitrogen dioxide", "dióxido de nitrógeno"],
  so2: ["sulfur dioxide", "dióxido de azufre"],
  co: ["carbon monoxide", "monóxido de carbono"],
};
// Open-Meteo's licence asks for a link next to its data wherever it is shown
// (open-meteo.com/en/license), on a page and in what an agent repeats.
export const OPEN_METEO = { url: "https://open-meteo.com/", credit: "Air quality data by Open-Meteo.com (https://open-meteo.com/)", license: "CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)" };
export const openMeteoHtml = (lang) => T(lang, `Modeled air quality by <a href="${OPEN_METEO.url}">Open-Meteo</a>.`, `Calidad del aire modelada por <a href="${OPEN_METEO.url}">Open-Meteo</a>.`);
export const openMeteoMd = (lang) => T(lang, `Modeled air quality by [Open-Meteo](${OPEN_METEO.url}).`, `Calidad del aire modelada por [Open-Meteo](${OPEN_METEO.url}).`);
// Open-Meteo sub-AQI field → canonical token.
export const OPENMETEO_AQI_FIELDS = {
  us_aqi_pm2_5: "pm25",
  us_aqi_pm10: "pm10",
  us_aqi_ozone: "ozone",
  us_aqi_nitrogen_dioxide: "no2",
  us_aqi_sulphur_dioxide: "so2",
  us_aqi_carbon_monoxide: "co",
};
// AirNow parameterName → canonical token (the ziplatlong endpoint uses "OZONE";
// the legacy one used "O3" — accept both).
export const AIRNOW_PARAM = { OZONE: "ozone", O3: "ozone", "PM2.5": "pm25", PM10: "pm10", NO2: "no2", SO2: "so2", CO: "co" };

// When AirNow fails, the modeled reading carries `degraded`: why AirNow did
// not answer, with its HTTP status (the way `uv.degraded` works), so the cron
// can report `air` as ok: false on /api/health. Until 2026-12 the row was
// judged only on whether any AQI came back, and AirNow failed at least part of
// every day from Dec 1 to Dec 15 with the row reading ok (2026-12-15 audit,
// DATA-8). Workers Logs are off, so this is the only record of the status.
export async function fetchAqi(env) {
  let degraded = "AIRNOW_API_KEY is not set";
  if (env?.AIRNOW_API_KEY) {
    try {
      return await fetchAqiAirNow(env.AIRNOW_API_KEY);
    } catch (e) {
      // /api/health is public: never let a key in a URL reach it.
      degraded = String((e && e.message) || "AirNow request failed").replace(/API_KEY=[^&\s"']*/gi, "API_KEY=…").slice(0, 200);
      console.error("AirNow AQI failed, falling back to Open-Meteo:", degraded);
    }
  }
  return { ...(await fetchAqiOpenMeteo()), degraded };
}

// AirNow current observations for the area covering Crosby, via the NowCast
// endpoint that returns the CLOSEST reporting monitor for each pollutant (per
// AirNow) — so we can name the real nearby TCEQ monitors instead of a vague
// "metro" tag. Overall US AQI is the max of the pollutant NowCast sub-indices;
// the pollutant at that max is the dominant one (EPA's definition). Only the
// NowCast AQI per pollutant is available (not raw concentrations), so
// `subIndices` carries them and the raw pm/ozone fields stay null on this path.
// `sites` maps each pollutant token to the monitor site name that reported it.
//
// Endpoint: /aq/observation/current/ziplatlong/ — the June-2026 replacement for
// the legacy /aq/observation/latLong/current/, which AirNow RETIRES 2026-09-30
// (see the AirNow API Updates June 2026 notice). Same host (airnowapi.org),
// already Worker-egress-canaried; Open-Meteo remains the fallback.
export async function fetchAqiAirNow(key) {
  const res = await fetch(
    `https://www.airnowapi.org/aq/observation/current/ziplatlong/?format=application/json&latitude=${LAT}&longitude=${LON}&distance=50&API_KEY=${key}`,
    { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), headers: { "User-Agent": "crosbynews.com", Accept: "application/json" } }
  );
  if (!res.ok) throw new Error(`AirNow request failed: ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("AirNow returned no observations");
  let usAqi = -1, dominant = null, reportingArea = null, observed = null, agency = null;
  const subIndices = {}, sites = {};
  for (const r of rows) {
    const tok = AIRNOW_PARAM[r.parameterName];
    const v = typeof r.nowcastAQI === "number" ? r.nowcastAQI : null;
    if (tok && v != null) {
      subIndices[tok] = v;
      if (r.siteName) sites[tok] = r.siteName;
      if (v > usAqi) { usAqi = v; dominant = tok; }
    }
    if (!reportingArea && r.reportingAreaName) reportingArea = `${r.reportingAreaName}${/,/.test(r.reportingAreaName) ? "" : ", TX"}`;
    if (!agency && r.reportingAgency) agency = r.reportingAgency;
    if (!observed && r.dateObserved) {
      observed = `${String(r.dateObserved).trim()}${r.hourObserved ? ` ${r.hourObserved}` : ""} ${r.localTimeZone || "CT"}`.trim();
    }
  }
  if (usAqi < 0) throw new Error("AirNow: no usable AQI value");
  return {
    usAqi,
    dominant,
    subIndices,
    sites,
    dominantSite: dominant ? sites[dominant] || null : null,
    agency,
    pm25: null, pm10: null, ozone: null, // raw concentrations unavailable from AirNow
    source: "airnow",
    measured: true,
    reportingArea,
    observed,
    time: new Date().toISOString(),
  };
}

// --- TCEQ's AQI forecast, through AirNow ---------------------------------------
// TCEQ forecasts the AQI category for the Houston-Galveston-Brazoria area each
// day, for today and the next two or three days, and AirNow publishes it at
// /aq/forecast/current/ziplatlong/ (canaried from the deployed Worker
// 2026-12-17; the latLong and zipCode forecast services answer 410, retired
// 2026-10-01). One row per pollutant per day: `categoryNumber` 1–6 in
// AQI_BANDS order, `aqi` -1 when only a category is forecast (TCEQ's usual),
// `actionDay`, and `discussion`, which for TCEQ is the address of its forecast
// page. It reaches AirNow while TCEQ's monitors do not (its IT outage, Dec
// 2026), so it is fetched on its own and rides along on `weather.aqi` like the
// ozone cross-check. Failure-tolerant: null on any error.
export async function fetchAqiForecast(env) {
  if (!env?.AIRNOW_API_KEY) return null;
  const res = await fetch(
    `https://www.airnowapi.org/aq/forecast/current/ziplatlong/?format=application/json&latitude=${LAT}&longitude=${LON}&distance=50&API_KEY=${env.AIRNOW_API_KEY}`,
    { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), headers: { "User-Agent": "crosbynews.com", Accept: "application/json" } }
  );
  if (!res.ok) throw new Error(`AirNow forecast request failed: ${res.status}`);
  return parseAqiForecast(await res.json());
}

// AirNow's rows → { issued, agency, area, url, days: [{ date, category, aqi,
// pollutants, actionDay }] }, oldest day first. A day keeps only its newest
// issue. `category` is the day's highest across pollutants, `pollutants` the
// ones forecast at it, `aqi` a number only when the agency forecast one.
// Rows with a date or category this code does not recognise are dropped.
export function parseAqiForecast(rows) {
  if (!Array.isArray(rows)) return null;
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const byDay = new Map();
  let agency = null, area = null, url = null;
  for (const r of rows) {
    const date = String(r?.dateValid ?? "").trim();
    const issued = String(r?.dateIssue ?? "").trim();
    const cat = r?.categoryNumber;
    if (!DAY.test(date) || !DAY.test(issued) || !Number.isInteger(cat) || cat < 1 || cat > AQI_BANDS.length) continue;
    const prev = byDay.get(date);
    if (prev && prev.issued > issued) continue;
    if (!prev || prev.issued < issued) byDay.set(date, { issued, rows: [] });
    byDay.get(date).rows.push(r);
    if (!agency && typeof r.forecastAgency === "string" && r.forecastAgency.trim()) agency = r.forecastAgency.trim();
    if (!area && typeof r.reportingArea === "string" && r.reportingArea.trim()) area = r.reportingArea.trim();
    if (!url && typeof r.discussion === "string" && /^https:\/\/\S+$/.test(r.discussion.trim())) url = r.discussion.trim();
  }
  if (!byDay.size) return null;
  const days = [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .slice(0, 4)
    .map(([date, { issued, rows: rs }]) => {
      const category = Math.max(...rs.map((r) => r.categoryNumber));
      const top = rs.filter((r) => r.categoryNumber === category);
      const toks = (list) => [...new Set(list.map((r) => AIRNOW_PARAM[r.parameterName]).filter(Boolean))];
      const nums = top.map((r) => r.aqi).filter((v) => Number.isInteger(v) && v >= 0);
      return { date, issued, category, aqi: nums.length ? Math.max(...nums) : null, pollutants: toks(top), actionDay: toks(rs.filter((r) => r.actionDay === true)) };
    });
  return { issued: days.reduce((m, d) => (d.issued > m ? d.issued : m), ""), agency, area, url, days };
}

// Open-Meteo's `current.time`, asked for in GMT ("2026-12-19T03:00"), as an
// ISO instant. Until 2026-12-19 the request asked for America/Chicago, and the
// zone-less Central time was later read as UTC by recordAqi(), which filed
// every modeled reading from midnight to 6 AM Central under the day before
// (2026-12-19 audit, DATA-11). Null for anything not in that shape.
export const openMeteoInstant = (t) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(t ?? "")) ? `${t}:00Z` : null);

// Open-Meteo modeled US AQI for Crosby's coordinates — the fallback.
export async function fetchAqiOpenMeteo() {
  const fields = ["us_aqi", ...Object.keys(OPENMETEO_AQI_FIELDS), "pm2_5", "pm10", "ozone"].join(",");
  const res = await fetch(
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${LAT}&longitude=${LON}&current=${fields}&timezone=GMT`,
    { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), headers: { "User-Agent": "crosbynews.com", Accept: "application/json" } }
  );
  if (!res.ok) throw new Error(`Open-Meteo AQI request failed: ${res.status}`);
  const j = await res.json();
  const c = j.current || {};
  const usAqi = typeof c.us_aqi === "number" ? Math.round(c.us_aqi) : null;
  if (usAqi == null) throw new Error("Open-Meteo AQI: no us_aqi value");
  // Dominant pollutant = the component whose sub-AQI drives the overall (the
  // max component AQI; overall US AQI is the max of the components).
  let dominant = null, best = -1;
  const subIndices = {};
  for (const [field, tok] of Object.entries(OPENMETEO_AQI_FIELDS)) {
    const v = c[field];
    if (typeof v === "number") {
      subIndices[tok] = Math.round(v);
      if (v > best) { best = v; dominant = tok; }
    }
  }
  return {
    usAqi,
    dominant, // canonical token, mapped to a label at render time
    subIndices,
    pm25: typeof c.pm2_5 === "number" ? c.pm2_5 : null,
    pm10: typeof c.pm10 === "number" ? c.pm10 : null,
    ozone: typeof c.ozone === "number" ? c.ozone : null,
    source: "openmeteo",
    measured: false,
    reportingArea: null,
    observed: null,
    time: openMeteoInstant(c.time),
  };
}

// --- Nearest dedicated ozone monitor (cross-reference) -----------------------
// The headline AQI names the CLOSEST reporting monitor per pollutant, so a
// locally elevated reading at a slightly-farther monitor could hide behind it.
// Channelview C15 is the nearest dedicated ozone monitor to Crosby (~8.5 mi;
// Baytown Garth, ~7.7 mi, is marginally closer and usually drives the headline
// ozone), so we surface it as a cross-check. Source: AirNow "observations by
// monitoring site" (/aq/data/ — hourly, bounding box; an ACTIVE service, NOT one
// of the by-zip/lat-long endpoints AirNow retires in fall 2026). Ozone only (PM
// is already covered by the headline monitors). Failure-tolerant: any error or a
// gap in reporting → null, and the /air card just doesn't render. Reuses the
// AIRNOW_API_KEY Worker secret and the already-canaried airnowapi.org egress.
export const NEARBY_OZONE = { aqs: "482010026", site: "Channelview C15", distanceMi: 8.5 };
export async function fetchNearbyOzone(env) {
  if (!env?.AIRNOW_API_KEY) return null;
  const end = new Date();
  const start = new Date(end.getTime() - 3 * 3600 * 1000);
  const hourUTC = (d) => d.toISOString().slice(0, 13); // YYYY-MM-DDTHH (UTC)
  const res = await fetch(
    `https://www.airnowapi.org/aq/data/?startDate=${hourUTC(start)}&endDate=${hourUTC(end)}` +
      `&parameters=OZONE&BBOX=-95.25,29.68,-94.95,29.90&dataType=A&format=application/json` +
      `&verbose=1&monitorType=2&API_KEY=${env.AIRNOW_API_KEY}`,
    { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), headers: { "User-Agent": "crosbynews.com", Accept: "application/json" } }
  );
  if (!res.ok) throw new Error(`AirNow site data failed: ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error("AirNow site data: unexpected shape");
  const mine = rows.filter(
    (r) => String(r.FullAQSCode) === NEARBY_OZONE.aqs || r.SiteName === NEARBY_OZONE.site
  );
  if (!mine.length) return null; // Channelview not in this window — hide the card
  const latest = mine.reduce((a, b) => ((b.UTC || "") > (a.UTC || "") ? b : a));
  const aqi = typeof latest.AQI === "number" && latest.AQI >= 0 ? latest.AQI : null;
  if (aqi == null) return null;
  const utc = latest.UTC || "";
  return {
    site: NEARBY_OZONE.site,
    distanceMi: NEARBY_OZONE.distanceMi,
    aqi,
    agency: latest.AgencyName || "TCEQ",
    // AirNow's UTC field is "YYYY-MM-DDTHH:MM" (no zone) — normalize to a real ISO.
    observedIso: /T\d{2}:\d{2}$/.test(utc) ? `${utc}:00Z` : utc ? `${utc}Z` : null,
  };
}
// EPA US AQI categories (the official 0–500 bands).
export function aqiCategory(v, lang = "en") {
  if (v == null) return null;
  if (v > 300) return T(lang, "Hazardous", "Peligroso");
  if (v > 200) return T(lang, "Very Unhealthy", "Muy insalubre");
  if (v > 150) return T(lang, "Unhealthy", "Insalubre");
  if (v > 100) return T(lang, "Unhealthy for Sensitive Groups", "Insalubre para grupos sensibles");
  if (v > 50) return T(lang, "Moderate", "Moderada");
  return T(lang, "Good", "Buena");
}
export function aqiDominantLabel(key, lang = "en") {
  const pair = AQI_POLLUTANTS[key];
  return pair ? T(lang, pair[0], pair[1]) : null;
}
// Drop AirNow's trailing monitor code ("Baytown Garth C1017" → "Baytown Garth")
// for a human-readable site label.
export function aqiSiteShort(name) {
  if (!name) return null;
  return String(name).replace(/\s+C\d+[A-Za-z]?$/i, "").trim() || String(name).trim();
}
// Short honest source tag for inline spots (hero, `Now` meta): the measured
// AirNow value names the dominant pollutant's monitor; the Open-Meteo fallback
// is modeled.
export function aqiSourceTag(aqi, lang = "en") {
  if (!aqi) return "";
  if (!aqi.measured) return T(lang, "modeled", "modelado");
  const site = aqiSiteShort(aqi.dominantSite);
  return site ? T(lang, `${site} monitor`, `monitor ${site}`) : T(lang, "Houston area", "área de Houston");
}
// One-sentence provenance line for explainers / API notes. For the measured
// path, name the closest reporting monitor for each pollutant.
export function aqiSourceNote(aqi, lang = "en") {
  if (aqi?.measured) {
    const area = aqi.reportingArea || "Houston-Galveston-Brazoria, TX";
    const agency = aqi.agency || "TCEQ/AirNow";
    const siteList =
      aqi.sites && Object.keys(aqi.sites).length
        ? Object.entries(aqi.sites)
            .map(([tok, name]) => `${aqiDominantLabel(tok, lang)} ${T(lang, "at", "en")} ${aqiSiteShort(name)}`)
            .join("; ")
        : "";
    return T(
      lang,
      `Crosby has no air monitor of its own. Each pollutant is read from the nearest ${agency} monitor reporting it to AirNow in the ${area} area${siteList ? ` (${siteList})` : ""}. These are real measurements for the area, taken some miles from Crosby. They are preliminary: the agencies that run the monitors have not reviewed them yet.`,
      `Crosby no tiene un monitor de aire propio. Cada contaminante se toma del monitor de ${agency} más cercano que lo reporta a AirNow en el área ${area}${siteList ? ` (${siteList})` : ""}. Son mediciones reales del área, tomadas a algunas millas de Crosby. Son preliminares: las agencias que operan los monitores aún no las han revisado.`
    );
  }
  return T(
    lang,
    "The AirNow monitors are not reporting, so this number is an estimate from Open-Meteo's CAMS-based forecast model for Crosby's coordinates. No monitor measured it.",
    "Los monitores de AirNow no están reportando, así que este número es una estimación del modelo de pronóstico CAMS de Open-Meteo para las coordenadas de Crosby. Ningún monitor lo midió."
  );
}

// --- Upstream outages behind the modeled number ------------------------------
// D1 `source_outages` holds outages at the agency behind the monitors, entered
// by hand with every date sourced (scripts/seed-source-outages.mjs) and closed
// by the cron when AirNow's measured readings return (closeAirOutages() in
// src/record.js). /air reads them: the open one explains a modeled number, and
// the ended ones stay on the page as the record.

// AirNow answered, but with no observations near Crosby: what an outage at the
// agency running the monitors looks like from here. A key or network failure
// (a 401, a timeout) is not that, so it never shows an agency outage's note.
export const airMonitorsSilent = (aqi) => !!aqi && !aqi.measured && /no observations/i.test(String(aqi.degraded || ""));

// { open, past } for the air feed, newest first; throws on a D1 failure (the
// router drops the outage sections then, never the page).
export async function loadAirOutages(env) {
  if (!env?.DB) return null;
  const { results } = await env.DB.prepare(
    "SELECT id, agency, started, start_url, status_url, ended, end_source FROM source_outages WHERE feed = 'air' ORDER BY started DESC LIMIT 20",
  ).all();
  return { open: results.find((r) => !r.ended) || null, past: results.filter((r) => r.ended) };
}

const outageDay = (day, lang) => fmt(`${day}T18:00:00Z`, { weekday: "long", month: "short", day: "numeric", year: "numeric" }, lang);
const outageDate = (day, lang) => fmt(`${day}T18:00:00Z`, { month: "short", day: "numeric", year: "numeric" }, lang);
const dayTag = (day, text) => `<time datetime="${esc(day)}">${esc(text)}</time>`;

// The words for each outage, by id. An outage without its own words still
// gets a plain sentence built from the row.
const AIR_OUTAGE_WORDS = {
  "tceq-2026-12": {
    live: (since, lang) =>
      T(
        lang,
        `Since ${since}, TCEQ, the state agency that runs the Houston-area monitors, has had an IT outage that it calls a cyber incident. TCEQ says the monitors are still collecting, but their readings are not reaching AirNow, so the number above is a model's estimate.`,
        `Desde el ${since}, la TCEQ, la agencia estatal que opera los monitores del área de Houston, tiene una falla informática que describe como un incidente cibernético. La TCEQ dice que los monitores siguen midiendo, pero sus lecturas no llegan a AirNow, así que el número de arriba es una estimación de un modelo.`,
      ),
    past: (lang) =>
      T(
        lang,
        "TCEQ's IT outage, which it called a cyber incident. The Houston-area monitors kept collecting, but their readings did not reach AirNow, so this page showed a model's estimate.",
        "La falla informática de la TCEQ, que describió como un incidente cibernético. Los monitores del área de Houston siguieron midiendo, pero sus lecturas no llegaron a AirNow, así que esta página mostró una estimación de un modelo.",
      ),
    statusLink: (lang) => T(lang, "TCEQ's page on the outage", "Página de la TCEQ sobre la falla"),
    sourceLink: (lang) => T(lang, "Attorney General's notice of the outage", "Aviso de la Procuraduría General sobre la falla"),
  },
};
const outageWords = (o) =>
  AIR_OUTAGE_WORDS[o.id] || {
    live: (since, lang) =>
      T(
        lang,
        `Since ${since}, an outage at ${o.agency} has kept the Houston-area monitors' readings from reaching AirNow, so the number above is a model's estimate.`,
        `Desde el ${since}, una falla en ${o.agency} impide que las lecturas de los monitores del área de Houston lleguen a AirNow, así que el número de arriba es una estimación de un modelo.`,
      ),
    past: (lang) => T(lang, `An outage at ${o.agency} kept the Houston-area monitors' readings from reaching AirNow, so this page showed a model's estimate.`, `Una falla en ${o.agency} impidió que las lecturas de los monitores del área de Houston llegaran a AirNow, así que esta página mostró una estimación de un modelo.`),
    statusLink: (lang) => T(lang, `${o.agency}'s page on the outage`, `Página de ${o.agency} sobre la falla`),
    sourceLink: (lang) => T(lang, "Notice of the outage", "Aviso de la falla"),
  };

// The live note, under the number, while an open outage explains it.
export function airOutageNoteHtml(aqi, outages, lang) {
  const o = outages?.open;
  if (!o || !airMonitorsSilent(aqi)) return "";
  const w = outageWords(o);
  // live() returns markup (the <time> tag goes in), so the row's own text is
  // escaped before it does.
  const live = outageWords({ ...o, agency: esc(o.agency) }).live(dayTag(o.started, outageDay(o.started, lang)), lang);
  const link = o.status_url ? ` <a href="${esc(o.status_url)}">${esc(w.statusLink(lang))}</a>` : "";
  return `<p class="outage" data-nosnippet>${live}${link}</p>`;
}
export function airOutageNoteMd(aqi, outages, lang) {
  const o = outages?.open;
  if (!o || !airMonitorsSilent(aqi)) return null;
  const w = outageWords(o);
  return `${w.live(outageDay(o.started, lang), lang)}${o.status_url ? ` ${w.statusLink(lang)}: ${o.status_url}` : ""}`;
}

// Ended outages, kept on the page as the record of when the number was modeled.
export function airOutageHistoryHtml(outages, lang) {
  const past = outages?.past || [];
  if (!past.length) return "";
  const items = past
    .map((o) => {
      const w = outageWords(o);
      return `      <li>${dayTag(o.started, outageDate(o.started, lang))} ${T(lang, "to", "al")} ${dayTag(o.ended, outageDate(o.ended, lang))}: ${esc(w.past(lang))} <a href="${esc(o.start_url)}">${esc(w.sourceLink(lang))}</a></li>`;
    })
    .join("\n");
  return `<section class="outages">
    <h2>${T(lang, "Monitor outages", "Fallas de los monitores")}</h2>
    <ul>
${items}
    </ul>
  </section>`;
}
export function airOutageHistoryMd(outages, lang) {
  const past = outages?.past || [];
  if (!past.length) return [];
  return [
    `## ${T(lang, "Monitor outages", "Fallas de los monitores")}`,
    "",
    ...past.map((o) => {
      const w = outageWords(o);
      return `- ${outageDate(o.started, lang)} ${T(lang, "to", "al")} ${outageDate(o.ended, lang)}: ${w.past(lang)} ${w.sourceLink(lang)}: ${o.start_url}`;
    }),
    "",
  ];
}

// The public airQuality JSON object, shared by /api/weather and /api/air so the
// two can't drift. Null when no reading is available.
export function aqiApiObject(aqi) {
  if (aqi?.usAqi == null) return null;
  return {
    usAqi: aqi.usAqi,
    category: aqiCategory(aqi.usAqi),
    dominantPollutant: aqiDominantLabel(aqi.dominant),
    dominantMonitor: aqi.measured ? aqiSiteShort(aqi.dominantSite) : null,
    subIndices: aqi.subIndices ?? null,
    monitors: aqi.measured ? aqi.sites ?? null : null, // per-pollutant reporting monitor site names
    reportingAgency: aqi.measured ? aqi.agency ?? null : null,
    pm2_5: aqi.pm25,
    pm10: aqi.pm10,
    ozone: aqi.ozone,
    concentrationUnit: "µg/m³",
    measured: !!aqi.measured,
    modeled: !aqi.measured, // retained for back-compat with existing clients
    reportingArea: aqi.reportingArea ?? null,
    observed: aqi.observed ?? null,
    source: aqi.measured
      ? "EPA/AirNow measured monitors — closest reporting monitor per pollutant in the Houston-Galveston-Brazoria area (nearest official monitors to Crosby). Preliminary readings"
      : "Open-Meteo (CAMS-based model); modeled forecast used when AirNow isn't reporting",
    ...(aqi.measured ? {} : { attribution: OPEN_METEO.credit, license: OPEN_METEO.license }),
    nearbyMonitor: aqi.nearby
      ? {
          site: aqi.nearby.site,
          pollutant: "ozone",
          usAqi: aqi.nearby.aqi,
          category: aqiCategory(aqi.nearby.aqi),
          distanceMiles: aqi.nearby.distanceMi,
          observed: aqi.nearby.observedIso,
          reportingAgency: aqi.nearby.agency ?? null,
          note: "Nearest dedicated ozone monitor. A cross-reference so a locally elevated ozone reading isn't hidden by the closest-per-pollutant headline; hourly, EPA/AirNow.",
        }
      : null,
  };
}

// --- Air quality page (/air) -------------------------------------------------
// Renders the AQI already folded into the `weather` KV entry by fetchAqi()
// (AirNow measured, Open-Meteo modeled fallback) — no new KV key or cron write.
// The dedicated page gives the number room for a per-pollutant breakdown,
// category health guidance, and an evergreen AQI guide, and gives it a
// standalone URL for search ("Crosby / Houston air quality").
export const AQI_BANDS = [
  { max: 50, cls: "a-good", en: "Good", es: "Buena" },
  { max: 100, cls: "a-mod", en: "Moderate", es: "Moderada" },
  { max: 150, cls: "a-usg", en: "Unhealthy for Sensitive Groups", es: "Insalubre para grupos sensibles" },
  { max: 200, cls: "a-unh", en: "Unhealthy", es: "Insalubre" },
  { max: 300, cls: "a-vunh", en: "Very Unhealthy", es: "Muy insalubre" },
  { max: Infinity, cls: "a-haz", en: "Hazardous", es: "Peligroso" },
];
export const aqiBand = (v) => AQI_BANDS.find((b) => v <= b.max) || AQI_BANDS[AQI_BANDS.length - 1];
// Standard EPA category health guidance, condensed.
export function aqiHealth(v, lang) {
  if (v == null) return "";
  if (v <= 50) return T(lang, "The air is clean. No precautions are needed.", "El aire está limpio. No se necesitan precauciones.");
  if (v <= 100) return T(lang, "Fine for most people. If you are unusually sensitive to pollution, consider cutting back on long, hard activity outdoors.", "Bien para la mayoría. Si eres muy sensible a la contaminación, considera reducir la actividad intensa y prolongada al aire libre.");
  if (v <= 150) return T(lang, "People with heart or lung disease, older adults, children and teenagers should cut back on long, hard activity outdoors.", "Las personas con enfermedades del corazón o de los pulmones, los adultos mayores, los niños y los adolescentes deben reducir la actividad intensa y prolongada al aire libre.");
  if (v <= 200) return T(lang, "Everyone may begin to feel effects; sensitive groups should avoid prolonged outdoor exertion, and everyone else should limit it.", "Todos pueden empezar a sentir efectos; los grupos sensibles deben evitar el esfuerzo prolongado al aire libre, y los demás deben limitarlo.");
  if (v <= 300) return T(lang, "Health alert: everyone may experience more serious effects. Avoid outdoor exertion.", "Alerta de salud: todos pueden sufrir efectos más graves. Evita el esfuerzo al aire libre.");
  return T(lang, "Health warning of emergency conditions: everyone should avoid all outdoor exertion.", "Advertencia de salud por condiciones de emergencia: todos deben evitar toda actividad al aire libre.");
}

// AirNow stamps a reading in local time ("2026-11-16 15:00 CST"). Pages show
// it in the site's own stamp format, so turn it into an instant. Returns null
// for anything that is not that shape, and the caller prints the raw string.
export function aqiObservedIso(observed) {
  const m = /^(\d{4}-\d{2}-\d{2})\s+(\d{1,2})(?::(\d{2}))?\s+(CST|CDT)$/.exec(String(observed ?? "").trim());
  if (!m) return null;
  const iso = `${m[1]}T${m[2].padStart(2, "0")}:${m[3] || "00"}:00${m[4] === "CDT" ? "-05:00" : "-06:00"}`;
  return Number.isFinite(Date.parse(iso)) ? iso : null;
}

// A small cross-reference card for the nearest dedicated ozone monitor, with a
// timestamp and a native <details> "i" expander (no JS — CSP-safe). Rendered on
// /air only when a reading is present.
export function nearbyOzoneCard(n, lang) {
  if (!n || n.aqi == null) return "";
  const band = aqiBand(n.aqi);
  const when = n.observedIso ? dateStamp(n.observedIso, lang) : null;
  const info = T(
    lang,
    `${n.site} is the nearest dedicated ozone monitor to Crosby (about ${n.distanceMi} mi). It measures ozone only. The main number above already uses the closest monitor reporting each pollutant, and this one is shown as a second check in case ozone is high near the ship channel. TCEQ measures it every hour and reports it through EPA's AirNow.`,
    `${n.site} es el monitor de ozono dedicado más cercano a Crosby (unas ${n.distanceMi} mi). Solo mide ozono. El número principal de arriba ya usa el monitor más cercano que reporta cada contaminante, y este se muestra como segunda verificación por si el ozono está alto cerca del canal de navegación. La TCEQ lo mide cada hora y lo reporta a través de AirNow de la EPA.`
  );
  return `<section class="nearby" data-nosnippet>
    <h2 class="nearby-head">${T(lang, "Nearby ozone monitor", "Monitor de ozono cercano")}<details class="infox"><summary title="${esc(T(lang, "About this monitor", "Acerca de este monitor"))}">i</summary><p>${esc(info)}</p></details></h2>
    <article class="pgroup ${band.cls} nearby-card">
      <h3>${esc(n.site)} <span class="dom">${T(lang, "· ozone", "· ozono")}</span></h3>
      <p class="pcat">${n.aqi}</p>
      <p class="pcount">${esc(T(lang, band.en, band.es))}${when ? `<br><span class="psite">${T(lang, "Measured", "Medido")} ${when}</span>` : ""}</p>
    </article>
  </section>`;
}

// The AQI band of the nearby sensors' PM2.5 (src/features/purpleair.js).
const sensorBand = (r) => (r && Number.isFinite(r.pm25) ? aqiBand(pm25Aqi(r.pm25)) : null);

// The forecast card: one small card per day from today on, then who issued it.
const TCEQ_NAME = "Texas Commission on Environmental Quality";
const fcDay = (day, lang) => fmt(`${day}T18:00:00Z`, { weekday: "long", month: "short", day: "numeric" }, lang);
const ctToday = (now) => new Date(now).toLocaleDateString("en-CA", { timeZone: TZ });
export function aqiForecastDays(f, now = Date.now()) {
  const today = ctToday(now);
  return (f?.days || []).filter((d) => d.date >= today && AQI_BANDS[d.category - 1]);
}
const fcAgency = (f, lang) => (f.agency === TCEQ_NAME || !f.agency ? T(lang, "TCEQ", "la TCEQ") : f.agency);
const fcAction = (tok, lang) => {
  const name = aqiDominantLabel(tok, lang) || tok;
  return tok === "ozone" ? T(lang, "Ozone Action Day", "Día de Acción por Ozono") : T(lang, `${name} Action Day`, `Día de Acción por ${name}`);
};
const fcWhat = (d, lang) => (d.category > 1 ? d.pollutants.map((t) => aqiDominantLabel(t, lang) || t).join(", ") : "");
// "TCEQ's forecast for the Houston-Galveston-Brazoria area, issued …" — the
// date goes in as markup in HTML and as text in Markdown.
function fcIssued(f, issuedText, lang) {
  const who = fcAgency(f, lang);
  const area = f.area ? T(lang, ` for the ${f.area} area`, ` para el área de ${f.area}`) : "";
  const kind = f.days.every((d) => d.aqi == null) ? T(lang, " It forecasts the category, not a number.", " Pronostica la categoría, no un número.") : "";
  return T(
    lang,
    `${who === "TCEQ" ? "TCEQ's" : `${who}'s`} forecast${area}, issued ${issuedText}, through EPA's AirNow.${kind}`,
    `Pronóstico de ${who}${area}, emitido el ${issuedText}, a través de AirNow de la EPA.${kind}`,
  );
}
const fcLinkText = (f, lang) => T(lang, `${fcAgency(f, "en") === "TCEQ" ? "TCEQ's" : "The agency's"} forecast page`, `Página de pronóstico de ${fcAgency(f, "es")}`);
export function aqiForecastCard(f, lang, now = Date.now()) {
  const days = aqiForecastDays(f, now);
  if (!days.length) return "";
  const cards = days
    .map((d) => {
      const b = AQI_BANDS[d.category - 1];
      const what = fcWhat(d, lang);
      const action = d.actionDay.map((t) => fcAction(t, lang)).join(", ");
      return `      <article class="pgroup ${b.cls}">
        <h3>${dayTag(d.date, fcDay(d.date, lang))}</h3>
        <p class="fcat">${esc(T(lang, b.en, b.es))}${d.aqi != null ? ` <span class="dom">AQI ${d.aqi}</span>` : ""}</p>${what ? `\n        <p class="pcount">${esc(what)}</p>` : ""}${action ? `\n        <p class="pcount fact">${esc(action)}</p>` : ""}
      </article>`;
    })
    .join("\n");
  const whoHtml = { ...f, agency: f.agency ? esc(f.agency) : f.agency, area: f.area ? esc(f.area) : f.area };
  const link = f.url ? ` <a href="${esc(f.url)}">${esc(fcLinkText(f, lang))}</a>` : "";
  return `<section class="fcast" data-nosnippet>
    <h2 class="nearby-head">${T(lang, "Air quality forecast", "Pronóstico de calidad del aire")}</h2>
    <div class="pgrid">
${cards}
    </div>
    <p class="stamp">${fcIssued(whoHtml, dayTag(f.issued, outageDay(f.issued, lang)), lang)}${link}</p>
  </section>`;
}
export function aqiForecastMd(f, lang, now = Date.now()) {
  const days = aqiForecastDays(f, now);
  if (!days.length) return [];
  return [
    `## ${T(lang, "Air quality forecast", "Pronóstico de calidad del aire")}`,
    "",
    ...days.map((d) => {
      const b = AQI_BANDS[d.category - 1];
      const what = fcWhat(d, lang);
      const action = d.actionDay.map((t) => fcAction(t, lang)).join(", ");
      return `- ${fcDay(d.date, lang)}: ${T(lang, b.en, b.es)}${d.aqi != null ? ` (AQI ${d.aqi})` : ""}${what ? `, ${what}` : ""}${action ? `. ${action}` : ""}`;
    }),
    "",
    `${fcIssued(f, outageDay(f.issued, lang), lang)}${f.url ? ` ${fcLinkText(f, lang)}: ${f.url}` : ""}`,
    "",
  ];
}

export function airHtml(weather, lang, outages = null, sensors = null) {
  const aqi = weather.aqi;
  const has = aqi?.usAqi != null;
  const band = has ? aqiBand(aqi.usAqi) : null;
  const title = T(lang, "Crosby, TX Air Quality", "Calidad del aire de Crosby, TX");
  const desc = T(
    lang,
    "Air quality (AQI) for the Houston / Crosby, TX area from EPA/AirNow monitors, or a model when they are not reporting, and what it means for your health.",
    "Calidad del aire (AQI) para la zona de Houston / Crosby, TX, de monitores de EPA/AirNow o de un modelo cuando no reportan, y qué significa para tu salud."
  );
  const subCards = has && aqi.subIndices
    ? Object.entries(aqi.subIndices)
        .sort((a, b) => b[1] - a[1])
        .map(([tok, v]) => {
          const b = aqiBand(v);
          const site = aqi.sites ? aqiSiteShort(aqi.sites[tok]) : null;
          return `      <article class="pgroup ${b.cls}">
        <h2>${esc(aqiDominantLabel(tok, lang) || tok)}${tok === aqi.dominant ? ` <span class="dom">${T(lang, "· main", "· principal")}</span>` : ""}</h2>
        <p class="pcat">${v}</p>
        <p class="pcount">${esc(T(lang, b.en, b.es))}${site ? `<br><span class="psite">${esc(site)}</span>` : ""}</p>
      </article>`;
        })
        .join("\n")
    : "";
  return `<!DOCTYPE html>
<html lang="${T(lang, "en", "es-MX")}">
<head>
<meta charset="utf-8">
<title>${esc(title)} &mdash; crosbynews.com</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${canonicalFor("/air", lang)}">
${sharedHead(lang)}
<link rel="canonical" href="${canonicalFor("/air", lang)}">
${hreflangTags("/air")}
${JSONLD_SITE}
<style>${BASE_CSS}
  .stamp { color:var(--muted); margin:0.6rem 0 0; }
  .aqi-hero { display:flex; align-items:center; gap:1.1rem; border-radius:16px; padding:1.2rem 1.4rem; margin-top:1rem; color:#fff; }
  .aqi-num { font-size:3rem; font-weight:800; line-height:1; flex:none; }
  .aqi-cat { margin:0; font-size:1.4rem; font-weight:800; line-height:1.15; }
  .aqi-sub { margin:0.3rem 0 0; font-size:0.95rem; }
  .a-good { background:linear-gradient(135deg,#15693a,#1e8649); --pg:#1f8b4c; }
  .a-mod { background:linear-gradient(135deg,#846600,#90710f); --pg:#b58900; }
  .a-usg { background:linear-gradient(135deg,#c2410c,#cc490f); --pg:#d9480f; }
  .a-unh { background:linear-gradient(135deg,#c92a2a,#d63030); --pg:#c92a2a; }
  .a-vunh { background:linear-gradient(135deg,#7b2ff7,#9146ff); --pg:#7b2ff7; }
  .a-haz { background:linear-gradient(135deg,#7a1020,#a11a2f); --pg:#7a1020; }
  .pgrid { display:grid; gap:0.7rem; grid-template-columns:repeat(auto-fill,minmax(150px,1fr)); margin-top:1rem; }
  .pgroup { border-radius:12px; padding:0.8rem 1rem; background:var(--card); box-shadow:0 1px 3px rgba(0,0,0,0.07); border-left:5px solid var(--pg,#9aa4af); }
  .pgroup h2 { margin:0; font-size:0.95rem; }
  .dom { color:var(--muted); font-weight:600; font-size:0.8rem; }
  .pcat { margin:0.2rem 0 0; font-size:1.7rem; font-weight:800; line-height:1; }
  .pcount { margin:0.15rem 0 0; font-size:0.9rem; color:var(--muted); }
  .psite { font-size:0.78rem; }
  .health { margin-top:1rem; background:var(--card); border-radius:12px; padding:0.9rem 1.1rem; box-shadow:0 1px 3px rgba(0,0,0,0.07); }
  .health h2 { margin:0 0 0.3rem; font-size:1.05rem; }
  .guide { margin-top:1.6rem; }
  .guide h2 { font-size:1.15rem; }
  .guide p { font-size:0.95rem; line-height:1.55; }
  .guide .links { margin:0.5rem 0 0; padding-left:1.1rem; }
  .guide .links li { margin:0.3rem 0; font-size:0.92rem; }
  .scale-wrap { overflow-x:auto; }
  .scale { border-collapse:collapse; margin-top:0.5rem; font-size:0.88rem; min-width:420px; }
  .scale th, .scale td { border:1px solid var(--line); padding:0.35rem 0.6rem; text-align:left; }
  .scale th { background:var(--card); }
  .sw { display:inline-block; width:0.8rem; height:0.8rem; border-radius:3px; vertical-align:middle; margin-right:0.35rem; }
  .nearby { margin-top:1.2rem; }
  .nearby-head { display:flex; align-items:center; gap:0.45rem; font-size:1.05rem; font-weight:800; margin:0 0 0.5rem; }
  .nearby-card { max-width:230px; }
  .nearby-card h3 { margin:0; font-size:0.95rem; }
  .infox { font-weight:400; }
  .infox > summary { list-style:none; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; width:1.15rem; height:1.15rem; border:1px solid var(--muted); border-radius:50%; font-size:0.75rem; font-style:italic; font-weight:700; line-height:1; color:var(--muted); }
  .infox > summary::-webkit-details-marker { display:none; }
  .infox[open] > summary { color:inherit; border-color:currentColor; }
  .infox > p { margin:0.5rem 0 0; font-size:0.85rem; font-weight:400; color:var(--muted); line-height:1.5; max-width:56ch; }
  .outage { margin:0.8rem 0 0; background:var(--card); border-left:5px solid #b58900; border-radius:12px; padding:0.8rem 1rem; box-shadow:0 1px 3px rgba(0,0,0,0.07); font-size:0.95rem; line-height:1.5; }
  .pa { margin-top:1.2rem; }
  .pa-card { max-width:230px; }
  .pa-unit { font-size:0.85rem; font-weight:700; color:var(--muted); }
  .pa-text { margin:0.6rem 0 0; font-size:0.92rem; line-height:1.5; max-width:62ch; }
  .pa-credit { margin:0.4rem 0 0; font-size:0.8rem; color:var(--muted); line-height:1.45; max-width:62ch; }
  .fcast { margin-top:1.2rem; }
  .fcast .pgrid { grid-template-columns:repeat(auto-fill,minmax(190px,1fr)); }
  .fcast h3 { margin:0; font-size:0.95rem; }
  .fcat { margin:0.25rem 0 0; font-size:1.05rem; font-weight:800; }
  .fcat .dom { white-space:nowrap; }
  .fact { font-weight:700; color:inherit; }
  .outages { margin-top:1.6rem; }
  .outages h2 { font-size:1.15rem; }
  .outages ul { margin:0.5rem 0 0; padding-left:1.1rem; }
  .outages li { margin:0.35rem 0; font-size:0.92rem; line-height:1.5; }
</style>
</head>
<body>
${topbar("/air", lang)}
<main id="main">
  <h1>${esc(title)}</h1>
  <p class="intro">${T(
    lang,
    "Air quality for the Houston metro area, which includes Crosby. The U.S. Air Quality Index (AQI) runs from 0 to 500. The number below is the highest among the pollutants, because the worst one sets the level for the day. It is measured by the area's monitors when they report, and a model's estimate when they do not.",
    "Calidad del aire para el área metropolitana de Houston, que incluye a Crosby. El Índice de Calidad del Aire de EE. UU. (AQI) va de 0 a 500. El número de abajo es el más alto entre los contaminantes, porque el peor define el nivel del día. Lo miden los monitores del área cuando reportan, y es una estimación de un modelo cuando no."
  )}</p>
  ${
    has
      ? `<div class="aqi-hero ${band.cls}" data-nosnippet>
    <span class="aqi-num">${aqi.usAqi}</span>
    <div>
      <p class="aqi-cat">${esc(T(lang, band.en, band.es))}</p>
      <p class="aqi-sub">${aqi.dominant ? `${T(lang, "Main pollutant", "Contaminante principal")}: ${esc(aqiDominantLabel(aqi.dominant, lang))}, ` : ""}${esc(aqiSourceTag(aqi, lang))}${aqi.observed ? `, ${T(lang, "measured", "medido")} ${aqiObservedIso(aqi.observed) ? dateStamp(aqiObservedIso(aqi.observed), lang) : esc(aqi.observed)}` : ""}</p>
    </div>
  </div>
  <p class="stamp">${esc(aqiSourceNote(aqi, lang))}${weather.updated ? ` ${T(lang, "Checked", "Verificado")} ${dateStamp(weather.updated, lang)}.` : ""}</p>
  ${airOutageNoteHtml(aqi, outages, lang)}
  ${subCards ? `<div class="pgrid" data-nosnippet>\n${subCards}\n  </div>` : ""}
  ${nearbyOzoneCard(aqi.nearby, lang)}
  <section class="health">
    <h2>${T(lang, "What this means", "Qué significa")}</h2>
    <p>${aqiHealth(aqi.usAqi, lang)}</p>
  </section>`
      : `<p class="stamp">${T(lang, "The air quality reading is not available right now. Try again in a few minutes.", "La lectura de calidad del aire no está disponible en este momento. Inténtalo de nuevo en unos minutos.")}</p>`
  }
  ${purpleAirCardHtml(sensors, sensorBand(sensors), lang)}
  ${aqiForecastCard(aqi?.forecast, lang)}
  <section class="guide">
    <h2>${T(lang, "How to read the AQI", "Cómo leer el AQI")}</h2>
    ${scrollBox(T(lang, "How to read the AQI", "Cómo leer el AQI"), "scale-wrap")}<table class="scale">
      <tr><th>${T(lang, "AQI", "AQI")}</th><th>${T(lang, "Level", "Nivel")}</th><th>${T(lang, "What to do", "Qué hacer")}</th></tr>
      <tr><td><span class="sw" style="background:#1f8b4c"></span>0&ndash;50</td><td>${T(lang, "Good", "Buena")}</td><td>${T(lang, "The air is clean. No precautions.", "El aire está limpio. Sin precauciones.")}</td></tr>
      <tr><td><span class="sw" style="background:#b58900"></span>51&ndash;100</td><td>${T(lang, "Moderate", "Moderada")}</td><td>${T(lang, "Unusually sensitive people: ease up on hard outdoor exertion.", "Personas muy sensibles: bajen el ritmo del esfuerzo intenso al aire libre.")}</td></tr>
      <tr><td><span class="sw" style="background:#d9480f"></span>101&ndash;150</td><td>${T(lang, "Sensitive groups", "Grupos sensibles")}</td><td>${T(lang, "Heart/lung conditions, kids, older adults: limit prolonged exertion.", "Condiciones cardíacas/pulmonares, niños, adultos mayores: limiten el esfuerzo prolongado.")}</td></tr>
      <tr><td><span class="sw" style="background:#c92a2a"></span>151&ndash;200</td><td>${T(lang, "Unhealthy", "Insalubre")}</td><td>${T(lang, "Everyone limits prolonged exertion; sensitive groups avoid it.", "Todos limitan el esfuerzo prolongado; los grupos sensibles lo evitan.")}</td></tr>
      <tr><td><span class="sw" style="background:#7b2ff7"></span>201&ndash;300</td><td>${T(lang, "Very Unhealthy", "Muy insalubre")}</td><td>${T(lang, "Avoid outdoor exertion.", "Evita el esfuerzo al aire libre.")}</td></tr>
      <tr><td><span class="sw" style="background:#7a1020"></span>301+</td><td>${T(lang, "Hazardous", "Peligroso")}</td><td>${T(lang, "Stay indoors; avoid all outdoor exertion.", "Quédate adentro; evita toda actividad al aire libre.")}</td></tr>
    </table></div>
    <h2>${T(lang, "Air quality on the Gulf Coast", "La calidad del aire en la costa del Golfo")}</h2>
    <p>${T(
      lang,
      "Ground-level ozone is the Houston area's main summer pollutant. It forms on hot, sunny afternoons with little wind, when sunlight reacts with emissions from traffic and the plants along the ship channel, so the ozone reading usually peaks in mid-afternoon and falls overnight. Fine particles (PM2.5) are a concern all year. They rise with wildfire smoke, with Saharan dust in summer and on still winter mornings. When TCEQ calls an Ozone Action Day, sensitive groups should plan outdoor activity for the morning.",
      "El ozono a nivel del suelo es el principal contaminante de verano en el área de Houston. Se forma en las tardes calurosas, soleadas y con poco viento, cuando la luz del sol reacciona con las emisiones del tráfico y de las plantas del canal de navegación, así que la lectura de ozono suele llegar a su punto más alto a media tarde y bajar de noche. Las partículas finas (PM2.5) preocupan todo el año. Suben con el humo de incendios, con el polvo del Sahara en verano y en las mañanas de invierno sin viento. Cuando la TCEQ declara un Día de Acción por Ozono, los grupos sensibles deben planear la actividad al aire libre para la mañana."
    )}</p>
    <ul class="links">
      <li><a href="https://www.airnow.gov/?city=Houston&state=TX&country=USA">${T(lang, "AirNow (EPA)", "AirNow (EPA)")}</a>: ${T(lang, "the EPA's measured air quality data, where this page gets its numbers when the monitors are reporting", "los datos de calidad del aire medidos por la EPA, de donde esta página toma sus números cuando los monitores reportan")}</li>
      <li><a href="https://www.tceq.texas.gov/airquality/monops">${T(lang, "TCEQ air monitoring", "Monitoreo del aire de la TCEQ")}</a>: ${T(lang, "the Texas agency that runs the monitors", "la agencia de Texas que opera los monitores")}</li>
      <li><a href="${lang === "es" ? "/es/pollen" : "/pollen"}">${T(lang, "Pollen &amp; mold", "Polen y moho")}</a>: ${T(lang, "the daily pollen and mold count for the Crosby area", "el conteo diario medido de polen y moho para la zona de Crosby")}</li>
      <li><a href="${lang === "es" ? "/es/weather" : "/weather"}">${T(lang, "Crosby forecast", "Pronóstico de Crosby")}</a>: ${T(lang, "hot, still days are the ones when ozone builds", "los días calurosos y sin viento son cuando se acumula el ozono")}</li>
    </ul>
  </section>
  ${airOutageHistoryHtml(outages, lang)}
</main>
${footer({ page: "/air", lang, source: aqi?.measured ? T(lang, `Air quality measured by <a href="https://www.airnow.gov/">EPA/AirNow</a>.`, `Calidad del aire medida por <a href="https://www.airnow.gov/">EPA/AirNow</a>.`) : T(lang, `Modeled air quality from <a href="https://open-meteo.com/">Open-Meteo</a> (AirNow fallback).`, `Calidad del aire modelada por <a href="https://open-meteo.com/">Open-Meteo</a> (respaldo de AirNow).`), data: weather })}
</body>
</html>`;
}

export function airMarkdown(weather, lang, outages = null, sensors = null) {
  const aqi = weather.aqi;
  const out = [`# ${T(lang, "Crosby, TX Air Quality", "Calidad del aire de Crosby, TX")}`, ""];
  if (aqi?.usAqi != null) {
    const band = aqiBand(aqi.usAqi);
    out.push(
      `**${T(lang, "US AQI", "AQI de EE. UU.")}: ${aqi.usAqi} — ${T(lang, band.en, band.es)}**${aqi.dominant ? ` (${T(lang, "main pollutant", "contaminante principal")}: ${aqiDominantLabel(aqi.dominant, lang)})` : ""}`,
      "",
      `_${aqiSourceNote(aqi, lang)}${aqi.observed ? ` ${T(lang, "Measured", "Medido")} ${aqiObservedIso(aqi.observed) ? `${fullTime(aqiObservedIso(aqi.observed), lang)} CT` : aqi.observed}.` : ""}_`,
      ""
    );
    const outageNote = airOutageNoteMd(aqi, outages, lang);
    if (outageNote) out.push(outageNote, "");
    if (aqi.subIndices && Object.keys(aqi.subIndices).length) {
      out.push(`## ${T(lang, "By pollutant", "Por contaminante")}`, "");
      for (const [tok, v] of Object.entries(aqi.subIndices).sort((a, b) => b[1] - a[1])) {
        const site = aqi.sites ? aqiSiteShort(aqi.sites[tok]) : null;
        out.push(`- ${aqiDominantLabel(tok, lang) || tok}: ${v} (${T(lang, aqiBand(v).en, aqiBand(v).es)})${site ? ` — ${site}` : ""}`);
      }
      out.push("");
    }
    if (aqi.nearby && aqi.nearby.aqi != null) {
      const nb = aqi.nearby;
      const nbWhen = nb.observedIso ? `${fullTime(nb.observedIso, lang)} CT` : null;
      out.push(
        `## ${T(lang, "Nearby ozone monitor", "Monitor de ozono cercano")}`,
        "",
        `- ${nb.site} (${T(lang, "ozone", "ozono")}): ${nb.aqi} (${T(lang, aqiBand(nb.aqi).en, aqiBand(nb.aqi).es)})${nbWhen ? ` — ${T(lang, "measured", "medido")} ${nbWhen}` : ""}`,
        `  ${T(lang, `Nearest dedicated ozone monitor (~${nb.distanceMi} mi); a cross-check so a locally elevated reading isn't hidden by the closest-per-pollutant headline.`, `El monitor de ozono dedicado más cercano (~${nb.distanceMi} mi); una verificación para que una lectura localmente elevada no quede oculta por el titular del monitor más cercano por contaminante.`)}`,
        ""
      );
    }
    out.push(`## ${T(lang, "What this means", "Qué significa")}`, "", aqiHealth(aqi.usAqi, lang), "");
  } else {
    out.push(T(lang, "The air quality reading is not available right now.", "La lectura de calidad del aire no está disponible en este momento."), "");
  }
  out.push(...purpleAirMd(sensors, sensorBand(sensors), lang));
  out.push(...aqiForecastMd(aqi?.forecast, lang));
  out.push(...airOutageHistoryMd(outages, lang));
  out.push(
    "---",
    `${aqi?.measured ? T(lang, "Source: EPA/AirNow measured monitors (Houston metro reporting area).", "Fuente: monitores medidos de EPA/AirNow (área de reporte del área metropolitana de Houston).") : openMeteoMd(lang)} · [${T(lang, "Pollen", "Polen")}](${canonicalFor("/pollen", lang)}) · [crosbynews.com](${canonicalFor("/", lang)})`
  );
  return out.join("\n");
}
// JSON shape served at /api/air — the same AQI data behind /air (and /api/weather).
export function apiAir(data) {
  return {
    location: "Houston metro area (Houston-Galveston-Brazoria reporting area, which includes Crosby, TX)",
    updated: data.updated ?? null,
    airQuality: aqiApiObject(data.aqi),
  };
}
// --- end Air quality ----------------------------------------------------------
