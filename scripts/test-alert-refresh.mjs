// Active warnings: refreshed whatever the forecast does, shown until the event
// ends, and never reported as "none" when nobody could check.
//
// Until 2026-12-22 the forecast and the alerts were one all-or-nothing fetch,
// so a slow forecast call discarded the alerts beside it and the push that
// goes with them; and the pages printed the time the NWS message expires as
// the time the warning ends (2026-12-22 audit, LIVE-9 and UI-14). Expected
// values are written out by hand.
//
// Run: node scripts/test-alert-refresh.mjs

import { createHarness, loadFixtures, freezeClock } from "./lib/harness.mjs";
import { fetchWeatherParts, loadWeather } from "../src/features/weather.js";
import { alertEnd, alertInEffect, alertUntil, alertsChecked } from "../src/lib/alert-status.js";
import { scheduled } from "../src/cron.js";
import { pushKeyFor } from "../src/push.js";
import { HOME_SCRIPT } from "../src/assets/client-scripts.js";

const failures = [];
const eq = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`); };
const has = (text, part, what) => { if (!text.includes(part)) failures.push(`${what}: missing ${JSON.stringify(part)}`); };
const hasNot = (text, part, what) => { if (text.includes(part)) failures.push(`${what}: should not contain ${JSON.stringify(part)}`); };
const quiet = async (fn) => { const e = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = e; } };

// The wind advisory of 2026-11-29 as this site's own record holds it: the
// message went stale at noon, the advisory ran to 6 PM Central.
const WIND = { id: "urn:wi9", event: "Wind Advisory", headline: "Wind Advisory issued", severity: "Moderate", sent: "2026-11-29T02:42:00-06:00", expires: "2026-11-29T12:00:00-06:00", ends: "2026-11-29T18:00:00-06:00", description: "* WHAT...South winds.", instruction: null, parameters: { VTEC: ["/O.EXB.KHGX.WI.Y.0009.261129T1200Z-261130T0000Z/"] } };
const FLOOD_OPEN = { id: "urn:fl1", event: "Flood Warning", sent: "2026-11-29T02:00:00-06:00", expires: "2026-11-29T10:00:00-06:00", ends: null, parameters: { VTEC: ["/O.NEW.KHGX.FL.W.0101.261129T0800Z-000000T0000Z/"] } };
const STATEMENT = { id: "urn:sps", event: "Special Weather Statement", sent: "2026-11-29T09:00:00-06:00", expires: "2026-11-29T10:00:00-06:00", ends: null, parameters: {} };

// --- when an alert ends ------------------------------------------------------
eq(alertEnd(WIND), "2026-11-29T18:00:00-06:00", "the event's end, not the message's expiry");
eq(alertUntil(WIND), "until Nov 29, 2026, 6:00 PM CT", "in words");
eq(alertUntil(FLOOD_OPEN), "until further notice", "a VTEC end of zeros is until further notice, whatever `expires` says");
eq(alertUntil(FLOOD_OPEN, "es"), "hasta nuevo aviso", "…in Spanish");
eq(alertUntil(STATEMENT), "until Nov 29, 2026, 10:00 AM CT", "a product with only an expiry ends then");
eq(alertUntil({ event: "x" }), "", "no time at all: nothing is claimed");
const at = (iso) => Date.parse(iso);
eq([alertInEffect(WIND, at("2026-11-29T19:00:00Z")), alertInEffect(WIND, at("2026-11-30T00:01:00Z"))], [true, false], "the advisory is in effect at 1 PM Central, past its message's expiry, and over at 6:01 PM");
eq(alertInEffect(FLOOD_OPEN, at("2026-12-05T00:00:00Z")), true, "an open-ended warning stays until NWS drops it");
eq([alertsChecked({ updated: "2026-11-29T18:00:00Z", alertsUpdated: "2026-11-29T18:00:00Z" }, at("2026-11-29T18:29:00Z")), alertsChecked({ updated: "2026-11-29T18:30:00Z", alertsUpdated: "2026-11-29T18:00:00Z" }, at("2026-11-29T18:31:00Z")), alertsChecked({ updated: null }, at("2026-11-29T18:00:00Z"))], [true, false, false], "an alert list is good for half an hour, on its own stamp");

// --- the fetch: each half stands alone ----------------------------------------
const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const GOOD = { points: () => json({ properties: { forecast: "https://api.weather.gov/f", forecastHourly: "https://api.weather.gov/h", relativeLocation: { properties: { city: "Crosby", state: "TX" } } } }), f: () => json({ properties: { periods: [{ name: "New" }] } }), h: () => json({ properties: { periods: [{ startTime: "new" }] } }), alerts: () => json({ features: [{ properties: WIND }] }) };
const calls = {};
const nws = (over = {}) => {
  for (const k of ["points", "f", "h", "alerts"]) calls[k] = 0;
  const r = { ...GOOD, ...over };
  globalThis.fetch = async (u) => {
    const url = String(typeof u === "string" ? u : u.url);
    const k = url.includes("/points/") ? "points" : url.includes("/alerts") ? "alerts" : url === "https://api.weather.gov/f" ? "f" : url === "https://api.weather.gov/h" ? "h" : null;
    if (!k) throw new Error("offline");
    calls[k]++;
    return r[k](calls[k]);
  };
};
const down = () => json({}, 503);
const timeout = () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); };
const PREV = { updated: "2026-11-29T08:00:00.000Z", alertsUpdated: "2026-11-29T08:15:00.000Z", place: "Crosby, TX", periods: [{ name: "Old" }], hourly: [{ startTime: "old" }], alerts: [{ id: "old-alert" }] };
const parts = (prev = PREV) => quiet(() => fetchWeatherParts({}, { prev }));
const NOW = at("2026-11-29T18:30:00Z");
freezeClock(NOW);

nws();
let r = await parts();
eq([r.data.updated, r.data.alertsUpdated, r.data.hourly, r.data.alerts.length, r.forecastError, r.alertsError], ["2026-11-29T18:30:00.000Z", "2026-11-29T18:30:00.000Z", [{ startTime: "new" }], 1, null, null], "both halves answer: both are new");
nws({ h: down });
r = await parts();
eq([r.data.updated, r.data.alertsUpdated, r.data.periods, r.data.hourly, r.data.alerts.map((a) => a.id)], ["2026-11-29T08:00:00.000Z", "2026-11-29T18:30:00.000Z", [{ name: "Old" }], [{ startTime: "old" }], ["urn:wi9"]], "the forecast is down: the new alerts are kept beside the old forecast, each with its own time");
eq([/503/.test(r.forecastError?.message), r.alertsError], [true, null], "…and only the forecast is reported failed");
nws({ alerts: down });
r = await parts();
eq([r.data.updated, r.data.alertsUpdated, r.data.alerts, /503/.test(r.alertsError?.message)], ["2026-11-29T18:30:00.000Z", "2026-11-29T08:15:00.000Z", [{ id: "old-alert" }], true], "the alerts are down: the old list keeps its old time");
nws({ alerts: () => json({ title: "Unexpected Problem" }) });
r = await parts();
eq([r.data.alerts, !!r.alertsError], [[{ id: "old-alert" }], true], "an alerts answer with no list is a failure, not an all-clear");
const threw = async (over, prev) => { nws(over); try { await parts(prev); return false; } catch { return true; } };
eq([await threw({ f: down, alerts: down }), await threw({ alerts: down }, null), await threw({ f: down }, null)], [true, true, true], "with nothing to stand in for a failed half, the refresh throws");

// One retry for a stall or a 5xx, none for a plain 4xx.
nws({ f: (n) => (n === 1 ? timeout() : GOOD.f()), alerts: (n) => (n === 1 ? down() : GOOD.alerts()) });
r = await parts(null);
eq([r.forecastError, r.alertsError, calls], [null, null, { points: 1, f: 2, h: 1, alerts: 2 }], "a timeout and a 503 are each tried once more");
nws({ points: () => json({}, 404) });
await parts();
eq(calls.points, 1, "a 404 is an answer: not retried");

// --- the real cron, with the forecast down and a new tornado warning ------------
{
  const h = await createHarness();
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  h.env.VAPID_PRIVATE_KEY = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
  h.env.VAPID_PUBLIC_KEY = "test";
  const endpoint = "https://web.push.apple.com/one";
  h.kv.store.set(await pushKeyFor(endpoint), JSON.stringify({ endpoint, added: "2026-11-01T00:00:00.000Z" }));
  const now = Date.now();
  const tor = { id: "urn:to42", event: "Tornado Warning", sent: new Date(now - 60000).toISOString(), expires: new Date(now + 1800000).toISOString(), ends: new Date(now + 1800000).toISOString(), parameters: { VTEC: ["/O.NEW.KHGX.TO.W.0042.261111T0420Z-261111T0450Z/"] } };
  nws({ points: timeout, alerts: () => json({ features: [{ properties: tor }] }) });
  const inner = globalThis.fetch;
  const pushed = [];
  globalThis.fetch = async (u, init) => (String(u) === endpoint ? (pushed.push(init.method), new Response(null, { status: 201 })) : inner(u, init));
  const before = JSON.parse(h.kv.store.get("weather"));
  await quiet(() => scheduled({}, h.env, h.ctx));
  const stored = JSON.parse(h.kv.store.get("weather"));
  eq([stored.alerts.map((a) => a.event), stored.updated === before.updated, stored.alertsUpdated === new Date(now).toISOString()], [["Tornado Warning"], true, true], "cron: the warning is stored though the forecast failed");
  eq(pushed, ["POST"], "cron: and the subscriber is woken");
  const feeds = JSON.parse(h.kv.store.get("cron_status")).feeds;
  eq([feeds.weather.ok, feeds.alerts.ok], [false, true], "cron: /api/health tells the two apart");
  eq(await h.env.DB.prepare("SELECT COUNT(*) AS c FROM nws_events WHERE phenomena = 'TO'").first("c"), 1, "cron: and it is filed in the record");
  const page = await (await h.get("/alerts", { headers: { accept: "text/html" } })).text();
  has(page, "Tornado Warning", "/alerts shows it");
}

// --- the pages ---------------------------------------------------------------
const noScript = (html) => html.split(HOME_SCRIPT).join(""); // the page's own script holds both wordings
const mutateAlerts = (alerts, over = {}) => createHarness({ mutate: (v) => Object.assign(v.weather, { alerts, ...over }) });
{
  const fx = await loadFixtures();
  const t0 = Date.parse(fx.weather.updated) + 5 * 60 * 1000; // the harness clock: 10:20 PM CT, Nov 10, 2026
  const iso = (h) => new Date(t0 + h * 3600000).toISOString();
  const wind = { ...WIND, sent: iso(-9), expires: iso(-1), ends: iso(6) };
  const over = { ...WIND, id: "urn:over", event: "Dense Fog Advisory", expires: iso(-3), ends: iso(-2) };
  const h = await mutateAlerts([wind, over]);
  const text = async (p) => (await h.get(p, { headers: { accept: "text/html" } })).text();
  const until = alertUntil(wind).slice("until ".length);
  for (const [p, words] of [["/alerts", "In effect until"], ["/es/alerts", "Vigente hasta"]]) {
    const html = await text(p);
    has(html, `${words} <time datetime="${wind.ends}">`, `${p}: in effect until the event ends`);
    hasNot(html, wind.expires, `${p}: the message's expiry is not shown`);
    hasNot(html, "Dense Fog Advisory", `${p}: an advisory that has ended is not listed`);
  }
  has(await text("/weather?format=md"), `(until ${until})`, "/weather Markdown gives the event's end");
  const rpc = await (await h.get("/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_alerts", arguments: {} } }) })).json();
  has(rpc.result.content[0].text, `(until ${until})`, "MCP get_alerts gives the event's end");
  eq([rpc.result.structuredContent.count, rpc.result.structuredContent.alerts[0].ends], [1, wind.ends], "MCP get_alerts: the ended advisory is not counted");
  eq((await (await h.get("/api/weather")).json()).alerts.map((a) => a.event), ["Wind Advisory"], "/api/weather lists only alerts in effect");
}
{
  // The alert list was last read two hours ago and is empty.
  const h = await createHarness({ mutate: (v) => { v.weather.alerts = []; v.weather.alertsUpdated = new Date(Date.parse(v.weather.updated) - 2 * 3600000).toISOString(); } });
  const claims = { "/": ["No active weather alerts"], "/es": ["Sin alertas meteorológicas activas"], "/weather": ["No active weather alerts"], "/alerts": ["No alerts for Crosby", "No active weather alerts"], "/es/alerts": ["Sin alertas para Crosby"], "/alerts?format=md": ["None right now."], "/weather?format=md": ["## Active alerts\nNone."], "/badge.svg": ["NO ALERTS", "no active alerts"] };
  for (const [p, all] of Object.entries(claims)) {
    const body = noScript(await (await h.get(p, { headers: { accept: "text/html" } })).text());
    for (const c of all) hasNot(body, c, `${p}, alerts not checked for two hours`);
  }
  for (const [p, words] of [["/", "Alerts have not been checked since Nov 10, 2026, 8:15 PM CT."], ["/alerts", "Alerts have not been checked since Nov 10, 2026, 8:15 PM CT."], ["/es/alerts", "Las alertas no se han revisado desde el"], ["/alerts?format=md", "Alerts have not been checked since Nov 10, 2026, 8:15 PM CT."]])
    has(await (await h.get(p, { headers: { accept: "text/html" } })).text(), words, `${p}, alerts not checked for two hours`);
}
{
  // Nothing stored and NWS down: the front page still renders, without an all-clear.
  const h = await createHarness();
  h.kv.store.delete("weather");
  const body = noScript(await quiet(async () => (await h.get("/", { headers: { accept: "text/html" } })).text()));
  hasNot(body, "No active weather alerts", "/ with no weather at all");
  has(body, "Alerts are not available right now.", "/ with no weather at all");
}
{
  const h = await createHarness();
  const { data } = await loadWeather(h.env);
  eq(data.alerts, [], "a snapshot written before alertsUpdated existed still loads");
  has(await (await h.get("/alerts", { headers: { accept: "text/html" } })).text(), "No alerts for Crosby", "a fresh, empty list is an all-clear");
}

if (failures.length) {
  console.error(`\nAlert refresh checks failed (${failures.length}):\n  ${failures.join("\n  ")}\n`);
  process.exit(1);
}
console.log("Alert refresh OK — alerts and forecast fail apart, one retry, the event's own end, nothing reported clear unchecked.");
