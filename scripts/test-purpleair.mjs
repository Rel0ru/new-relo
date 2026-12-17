// Nearby PurpleAir sensors on /air (src/features/purpleair.js).
//
// What each check guards:
//   - EPA's correction (Eq. 4) is transcribed right on both sides of every
//     breakpoint, and the A/B check is EPA's "within 5 µg/m³ OR 70%";
//   - the AQI's PM2.5 breakpoints are the 2024 ones, truncated to a decimal;
//   - a reading is the median of fresh, valid sensors with humidity, and
//     needs at least three;
//   - the API calls ask only for the fields used (never a sensor's name), list
//     sensors daily and readings hourly, and back off on 402/403/429;
//   - the real cron writes the key only when PURPLEAIR_API_KEY is set;
//   - /air and /es/air show the card with PurpleAir's attribution and
//     disclaimer, and hide a stale or missing reading;
//   - LICENCE: the JSON API, MCP, the RSS feeds and llms.txt are identical with
//     and without PurpleAir data, and /api/health carries status only.
//
// Every value is invented. Expected numbers were worked out by hand from
// EPA's equations, not with the code under test.

import { createHarness } from "./lib/harness.mjs";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import {
  epaCorrect, abValid, pm25Aqi, paReading, paSensorList, refreshPurpleAir, purpleAirDue, PURPLEAIR_DISCLAIMER,
} from "../src/features/purpleair.js";
import { mcpCallTool, mcpTools } from "../src/mcp/server.js";

const failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
  if (!ok) failures.push(name);
};
const r4 = (v) => Math.round(v * 1e4) / 1e4;

console.log("\nEPA's correction, RH 50%:");
for (const [x, want] of [[20, 11.92], [29.9, 17.1076], [30, 17.16], [40, 27.64], [49.9, 40.596], [50, 40.74], [100, 80.04], [209.9, 166.4214], [210, 166.5], [235, 200.0425], [259.9, 241.9369], [260, 242.1244], [300, 289.526]]) {
  check(`x = ${x}`, r4(epaCorrect(x, 50)), want);
}
check("a negative result is 0 (x 0.5, RH 90%)", epaCorrect(0.5, 90), 0);

console.log("\nA/B agreement:");
check("4.9 apart", abValid(10, 14.9), true);
check("6 apart, 46%", abValid(10, 16), true);
check("6 apart, 150%", abValid(1, 7), false);
check("4.5 apart, 153%", abValid(0.7, 5.2), true);
check("one channel failed", abValid(184.4, 0.8), false);
check("100 apart, 67%", abValid(100, 200), true);
check("150 apart, 86%", abValid(100, 250), false);

console.log("\nPM2.5 on the AQI's scale:");
for (const [c, want] of [[0, 0], [9.0, 50], [9.05, 50], [9.1, 51], [12.0, 56], [35.4, 100], [35.5, 101], [55.4, 150], [55.5, 151], [125.4, 200], [125.5, 201], [225.4, 300], [225.5, 301], [325.4, 500]]) {
  check(`${c} µg/m³`, pm25Aqi(c), want);
}
check("negative is null", pm25Aqi(-1), null);

console.log("\nA reading:");
const NOW_S = 1800000000;
const DATA = {
  data_time_stamp: NOW_S - 30,
  fields: ["sensor_index", "pm2.5_60minute_b", "last_seen", "pm2.5_60minute_a", "humidity"],
  data: [
    [1, 20, NOW_S - 60, 20, 50],
    [2, 40, NOW_S - 60, 40, 50],
    [3, 100, NOW_S - 60, 100, 50],
    [4, 30, NOW_S - 60, 30, 50],
    [5, 50, NOW_S - 25 * 60, 50, 50],
    [6, 0.8, NOW_S - 60, 184.4, 50],
    [7, 20, NOW_S - 60, 20, null],
    [8, 20, NOW_S - 60, -1, 50],
  ],
};
check("median of the four that pass", paReading(DATA, NOW_S), { pm25: 22.4, n: 4, of: 8, at: new Date((NOW_S - 30) * 1000).toISOString() });
check("fewer than three is null", paReading({ ...DATA, data: DATA.data.slice(0, 2) }, NOW_S), null);

console.log("\nAPI calls:");
const calls = [];
const stub = (handler) => {
  globalThis.fetch = async (u, init) => {
    const url = new URL(typeof u === "string" ? u : u.url);
    calls.push({ url, key: init?.headers?.["X-API-Key"] });
    return handler(url);
  };
};
const META = {
  fields: ["sensor_index", "latitude", "longitude"],
  data: [[11, 29.9119, -95.0608], [12, 30.0566, -95.0608], [13, 30.2, -95.0608], [14, null, -95.06], [15, 29.9119, -94.9]],
};
const READINGS = { data_time_stamp: 1800000000, fields: DATA.fields, data: DATA.data };
const ok = (j) => new Response(JSON.stringify(j), { status: 200 });
stub((url) => ok(url.searchParams.get("show_only") ? READINGS : META));
check("sensor list: within 15 mi, nearest first, no coordinates kept", await paSensorList("k"), [{ i: 11, mi: 0 }, { i: 15, mi: 9.6 }, { i: 12, mi: 10 }]);
check("asks PurpleAir's sensors endpoint", [calls[0].url.hostname, calls[0].url.pathname], ["api.purpleair.com", "/v1/sensors"]);
check("…for locations of outdoor sensors only", [calls[0].url.searchParams.get("fields"), calls[0].url.searchParams.get("location_type")], ["latitude,longitude", "0"]);
check("…with the key in the header, not the address", [calls[0].key, [...calls[0].url.searchParams.keys()].some((k) => /key/i.test(k))], ["k", false]);

calls.length = 0;
const T0 = 1800000000 * 1000 + 60e3;
let { state, error } = await refreshPurpleAir({ PURPLEAIR_API_KEY: "k" }, null, T0);
check("first refresh: list, then readings", calls.length, 2);
check("readings ask only the fields used", calls[1].url.searchParams.get("fields"), "last_seen,humidity,pm2.5_60minute_a,pm2.5_60minute_b");
check("…for the listed sensors", calls[1].url.searchParams.get("show_only"), "11,15,12");
check("…reported within 20 minutes", calls[1].url.searchParams.get("max_age"), "1200");
check("no call asks for a sensor's name", calls.some((c) => /name/.test(c.url.searchParams.get("fields") || "")), false);
check("the stored state", { ...state, sensorsAt: undefined, attemptedAt: undefined, updated: undefined }, {
  sensors: [{ i: 11, mi: 0 }, { i: 15, mi: 9.6 }, { i: 12, mi: 10 }], reading: { pm25: 22.4, n: 4, of: 8, at: new Date(1800000000 * 1000).toISOString() }, error: null,
});
check("no error", error, null);
check("not due 10 minutes later", purpleAirDue(state, T0 + 10 * 60e3), false);
check("due an hour later", purpleAirDue(state, T0 + 60 * 60e3), true);
calls.length = 0;
({ state } = await refreshPurpleAir({ PURPLEAIR_API_KEY: "k" }, state, T0 + 60 * 60e3));
check("within a day, readings only", calls.map((c) => !!c.url.searchParams.get("show_only")), [true]);
calls.length = 0;
({ state } = await refreshPurpleAir({ PURPLEAIR_API_KEY: "k" }, state, T0 + 25 * 3600e3));
check("a day later, the list again", calls.length, 2);

stub(() => new Response("{}", { status: 429 }));
let r429 = await refreshPurpleAir({ PURPLEAIR_API_KEY: "k" }, state, T0 + 26 * 3600e3);
check("429: the last reading kept", r429.state.reading.pm25, 22.4);
check("429: the error stored", r429.state.error, "PurpleAir request failed: 429");
check("429: backs off an hour", r429.state.backoffUntil, new Date(T0 + 27 * 3600e3).toISOString());
check("429: not due during the back-off", purpleAirDue(r429.state, T0 + 26.5 * 3600e3), false);
stub(() => new Response("{}", { status: 402 }));
const r402 = await refreshPurpleAir({ PURPLEAIR_API_KEY: "k" }, state, T0 + 26 * 3600e3);
check("402: backs off six hours", r402.state.backoffUntil, new Date(T0 + 32 * 3600e3).toISOString());
calls.length = 0;
const noKey = await refreshPurpleAir({}, null, T0);
check("no key: an error and no call", [noKey.error?.message, calls.length], ["PURPLEAIR_API_KEY is not set", 0]);

console.log("\nThe real cron:");
{
  const h = await createHarness();
  const { scheduled } = await import(pathToFileURL(join(new URL("..", import.meta.url).pathname, "src/cron.js")).href);
  h.kv.store.delete("purpleair");
  const quiet = console.error;
  console.error = () => {};
  globalThis.fetch = async (u) => {
    const url = new URL(typeof u === "string" ? u : u.url);
    if (url.hostname === "api.purpleair.com") return ok(url.searchParams.get("show_only") ? { ...READINGS, data_time_stamp: Math.floor(Date.now() / 1000), data: READINGS.data.map((r) => { const x = [...r]; x[2] = Math.floor(Date.now() / 1000) - (NOW_S - r[2]); return x; }) } : META);
    throw new Error("upstream down in test: " + url);
  };
  await scheduled({}, h.env, h.ctx);
  const row0 = JSON.parse(h.kv.store.get("cron_status")).feeds.purpleair;
  check("without the key the cron leaves PurpleAir alone", [h.kv.store.has("purpleair"), row0?.at ?? null, row0?.ok ?? null], [false, null, null]);
  h.env.PURPLEAIR_API_KEY = "k";
  await scheduled({}, h.env, h.ctx);
  console.error = quiet;
  check("with it, the cron stores a reading", JSON.parse(h.kv.store.get("purpleair") || "{}").reading?.pm25, 22.4);
  check("…and reports the row ok", JSON.parse(h.kv.store.get("cron_status")).feeds.purpleair?.ok, true);
}

const page = async (h, path, md = false) => {
  const r = await h.get(path, { headers: { accept: md ? "text/markdown" : "text/html" } });
  return { status: r.status, text: await r.text() };
};
const between = (text, start, end) => {
  const i = text.indexOf(start);
  return i < 0 ? null : text.slice(i, text.indexOf(end, i) + end.length);
};

console.log("\nThe page (fixture: 23.7 µg/m³ from 4 of 5 sensors, 10 minutes old):");
{
  const h = await createHarness();
  const en = await page(h, "/air"), es = await page(h, "/es/air"), md = await page(h, "/air", true), esMd = await page(h, "/es/air", true);
  check("/air 200", en.status, 200);
  check("/air: the card", between(en.text, '<section class="pa"', "</article>"), '<section class="pa" data-nosnippet>\n    <h2 class="nearby-head">Nearby air sensors</h2>\n    <article class="pgroup a-mod pa-card">\n      <p class="pcat">23.7 <span class="pa-unit">µg/m³ PM2.5</span></p>\n      <p class="fcat">Moderate</p>\n    </article>');
  check("/air: what it is", en.text.includes("The median of 4 PurpleAir sensors within 15 miles of Crosby: fine particles (PM2.5), each sensor's 1-hour average corrected with EPA's formula for these sensors. Residents own them. They are low-cost sensors, not regulatory monitors, so this is not the official AQI; the category is where the number falls on the AQI's PM2.5 scale. Measured <time"), true);
  check("/air: PurpleAir's credit and disclaimer", between(en.text, '<p class="pa-credit">', "</p>"), `<p class="pa-credit">Powered by <a href="${"https"}://www.purpleair.com/">PurpleAir</a>. ${PURPLEAIR_DISCLAIMER}</p>`);
  check("/air: the disclaimer names this site", PURPLEAIR_DISCLAIMER, "Underlying air quality data utilized by crosbynews.com is sourced from PurpleAir, a network of consumer sensors. Sensors are owned and managed by consumers, therefore PurpleAir does not guarantee data accuracy. All insights and claims are solely made by crosbynews.com.");
  check("/es/air: Spanish card", es.text.includes('<h2 class="nearby-head">Sensores de aire cercanos</h2>') && es.text.includes('<p class="fcat">Moderada</p>') && es.text.includes("La mediana de 4 sensores de PurpleAir a menos de 15 millas de Crosby"), true);
  check("/es/air: the credit stays English, marked", between(es.text, '<p class="pa-credit">', "</p>"), `<p class="pa-credit"><span lang="en">Powered by <a href="${"https"}://www.purpleair.com/">PurpleAir</a>.</span> <span lang="en">${PURPLEAIR_DISCLAIMER}</span></p>`);
  const block = between(md.text, "## Nearby air sensors", "crosbynews.com.\n");
  check("/air Markdown: the block", block, `## Nearby air sensors\n\nPM2.5: 23.7 µg/m³, Moderate. The median of 4 PurpleAir sensors within 15 miles of Crosby: fine particles (PM2.5), each sensor's 1-hour average corrected with EPA's formula for these sensors. Residents own them. They are low-cost sensors, not regulatory monitors, so this is not the official AQI; the category is where the number falls on the AQI's PM2.5 scale.\n\nPowered by PurpleAir (${"https"}://www.purpleair.com/). ${PURPLEAIR_DISCLAIMER}\n`);
  check("/es/air Markdown: Spanish", esMd.text.includes("PM2.5: 23.7 µg/m³, Moderada. La mediana de 4 sensores"), true);
}
{
  const stale = await createHarness({ mutate: (v) => { v.purpleair.reading.at = "2026-11-11T01:10:00.000Z"; } });
  check("a reading over three hours old is not shown", (await page(stale, "/air")).text.includes('class="pa"'), false);
  const none = await createHarness({ mutate: (v) => { delete v.purpleair; } });
  const p = await page(none, "/air");
  check("no key, no card, still 200", [p.status, p.text.includes('class="pa"')], [200, false]);
  const broken = await createHarness();
  const get = broken.env.WEATHER.get.bind(broken.env.WEATHER);
  broken.env.WEATHER.get = async (k, t) => { if (k === "purpleair") throw new Error("KV down"); return get(k, t); };
  const b = await page(broken, "/air");
  check("a failed read drops only the card", [b.status, b.text.includes('class="pa"'), b.text.includes('class="aqi-hero')], [200, false, true]);
}

console.log("\nLicence: nothing outside the pages carries it:");
{
  const withPa = await createHarness();
  const withoutPa = await createHarness({ mutate: (v) => { delete v.purpleair; } });
  for (const path of ["/api/air", "/api/weather", "/alerts.xml", "/news.xml", "/llms.txt", "/llms-full.txt", "/openapi.json"]) {
    const a = await withPa.get(path), b = await withoutPa.get(path);
    check(`${path} is the same with and without PurpleAir data`, [a.status, await a.text()], [b.status, await b.text()]);
  }
  for (const { name } of mcpTools()) {
    const a = await mcpCallTool(name, {}, withPa.env).catch((e) => String(e));
    const b = await mcpCallTool(name, {}, withoutPa.env).catch((e) => String(e));
    check(`MCP ${name} is the same with and without PurpleAir data`, JSON.stringify(a), JSON.stringify(b));
  }
  const health = await (await withPa.get("/api/health")).json();
  const row = health.feeds?.purpleair;
  check("/api/health's row carries no reading", JSON.stringify(row ?? {}).includes("23.7"), false);
}

if (failures.length) {
  console.error(`\n${failures.length} PurpleAir check(s) failed`);
  process.exit(1);
}
console.log("\nall PurpleAir checks passed");
