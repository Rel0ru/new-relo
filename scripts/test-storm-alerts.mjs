// What the site says while alerts are in effect, against real NWS messages.
//
// No earlier test held a real one: the alert fixtures were single tidy lines, so
// nothing saw that NWS wraps its text at 66 characters and opens a new warning
// with a product code. scripts/fixtures/nws/alerts.json holds eleven messages as
// NWS sent them from 2026-12-18 to 12-22, trimmed to the fields the site reads:
// Tornado Watch 732 for Crosby and that evening's tornado warning from Lake
// Charles among them. Only their times are moved here. Expected text is written
// out by hand (2026-12-23 audit, UI-18, UI-19, LIVE-12, LIVE-13, LIVE-14).
//
// Run: node scripts/test-storm-alerts.mjs

import { readFileSync } from "node:fs";
import { createHarness, freezeClock } from "./lib/harness.mjs";
import { alertCalledOff, alertInEffect, alertUntil, actualAlerts, mostSerious } from "../src/lib/alert-status.js";
import { alertSummaryLine } from "../src/features/alerts.js";
import { scheduled, alertTick, ALERT_CRON } from "../src/cron.js";
import { pushKeyFor } from "../src/push.js";
import { recordAlerts } from "../src/record.js";
import { NWS_HEADERS } from "../src/config.js";

const NWS = JSON.parse(readFileSync(new URL("./fixtures/nws/alerts.json", import.meta.url), "utf8"));
const failures = [];
const eq = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`); };
const has = (text, part, what) => { if (!text.includes(part)) failures.push(`${what}: missing ${JSON.stringify(part)}`); };
const hasNot = (text, part, what) => { if (text.includes(part)) failures.push(`${what}: should not contain ${JSON.stringify(part)}`); };
const quiet = async (fn) => { const e = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = e; } };

// --- the one line about an alert ------------------------------------------------
eq(alertSummaryLine(NWS.tornadoWarning), "Tornado Warning issued December 22 at 7:29PM CST until December 22 at 8:00PM CST by NWS Lake Charles LA", "a new tornado warning opens with its product code: the headline instead");
eq(alertSummaryLine(NWS.tornadoWarningUpdate), "Tornado Warning issued December 22 at 7:44PM CST until December 22 at 8:00PM CST by NWS Lake Charles LA", "an update opens with a wrapped sentence: the headline instead");
eq(alertSummaryLine(NWS.tornadoWatch), "Tornado Watch issued December 22 at 2:38PM CST until December 22 at 9:00PM CST by NWS Houston/Galveston TX", "Tornado Watch 732, not half its first sentence");
eq(alertSummaryLine(NWS.tornadoWatchUpdate), "Tornado Watch issued December 22 at 4:55PM CST until December 22 at 9:00PM CST by NWS Houston/Galveston TX", "its update opens with a short sentence over two lines, which is no title either");
eq(alertSummaryLine(NWS.statement), "Special Weather Statement issued December 22 at 3:30PM CST by NWS Houston/Galveston TX", "a special weather statement");
eq(alertSummaryLine({ headline: "Special Weather Statement issued", description: "Dangerous Heat Likely Through Holiday Weekend\n\nHeat index values will reach\n105 to 110 degrees." }), "Dangerous Heat Likely Through Holiday Weekend", "a title on a line of its own is used");

// --- which alert is the most serious ----------------------------------------------
const names = (list) => list.map((a) => a.event);
eq(names([NWS.tornadoWatchUpdate, NWS.statement, NWS.thunderstormWarning, NWS.tornadoWarning].sort(mostSerious)), ["Tornado Warning", "Severe Thunderstorm Warning", "Tornado Watch", "Special Weather Statement"], "warnings in effect, then the watch, though NWS rates watch and tornado warning alike and lists the watch first");
eq([NWS.tornadoWarning, NWS.tornadoWarningUpdate].sort(mostSerious).map((a) => a.sent), ["2026-12-22T19:44:00-06:00", "2026-12-22T19:29:00-06:00"], "of two alike, the newest first");

// --- called off, or never real ----------------------------------------------------
const at = (iso) => Date.parse(iso);
eq([alertCalledOff(NWS.replacedWatch), alertInEffect(NWS.replacedWatch, at("2026-12-23T00:00:00Z"))], [true, false], "a watch NWS has replaced is not in effect, though its own end is a day away");
eq(alertCalledOff({ parameters: { VTEC: ["/O.CAN.KHGX.TO.A.0732.000000T0000Z-261223T0300Z/"] } }), true, "nor is a cancelled one");
eq([alertCalledOff(NWS.tornadoWatch), alertCalledOff(NWS.statement), alertCalledOff({ parameters: { VTEC: ["/O.UPG.KHGX.FZ.A.0004.270115T0600Z-270115T1500Z/", "/O.NEW.KHGX.FZ.W.0005.270115T0600Z-270115T1500Z/"] } })], [false, false, false], "a watch in effect, a product with no VTEC line and a message that also starts an alert are not called off");
eq(names(actualAlerts([NWS.testMessage, NWS.tornadoWatch, { ...NWS.tornadoWarning, status: "Exercise" }, { event: "Flood Watch" }].map((properties) => ({ properties })))), ["Tornado Watch", "Flood Watch"], "NWS's tests and exercises are dropped");

// --- the pages, with a warning, a newer watch update, a freeze still to come and a replaced watch
const h = await createHarness();
const T0 = Date.now(); // the harness clock: 10:20 PM CT, Nov 10, 2026
const iso = (min) => new Date(T0 + min * 60000).toISOString();
const move = (a, from, to, onset = from) => ({ ...a, sent: iso(from), effective: iso(from), onset: iso(onset), ends: iso(to), expires: iso(to) });
const warning = move(NWS.tornadoWarning, -14, 21);
const watch = move(NWS.tornadoWatchUpdate, -2, 200);
const freeze = move(NWS.freezeWarning, -240, 690, 220); // 2:00 AM to 9:50 AM CT
const replaced = move(NWS.replacedWatch, -300, 900);
const store = (alerts, updatedMin = -1) => h.kv.store.set("alerts", JSON.stringify({ updated: iso(updatedMin), alerts }));
const page = async (p) => (await h.get(p, { headers: { accept: "text/html" } })).text();
store([watch, freeze, warning, replaced]);
{
  const home = await page("/");
  const banner = home.match(/<a class="alert-banner"[\s\S]*?<\/a>/)[0];
  has(banner, "3 active weather alerts", "/: the replaced watch is not counted");
  eq([...banner.matchAll(/<li>([^<]*)</g)].map((m) => m[1]), ["Tornado Warning", "Freeze Warning", "Tornado Watch"], "/: the banner lists the most serious first");
  has(banner, "Tornado Warning issued December 22 at 7:29PM CST until December 22 at 8:00PM CST", "/: the banner's line is the tornado warning's");
  hasNot(home, "TORLCH", "/: no product code");
  has(home, ">Tornado Warning, Freeze Warning, Tornado Watch</p>", "/: the card lists them in the same order");
  has(await page("/es"), '<p class="hub-water-detail"><span lang="en">Tornado Warning, Freeze Warning, Tornado Watch</span></p>', "/es: the card marks NWS's names as English");
  has(await (await h.get("/?format=md")).text(), "Tornado Warning; Freeze Warning; Tornado Watch — Tornado Warning issued", "/ Markdown: the same order and line");

  const alerts = await page("/alerts");
  eq([...alerts.matchAll(/<article class="alert">\s*<h3><span aria-hidden="true">[^<]*<\/span> ([^<]*)</g)].map((m) => m[1]), ["Tornado Warning", "Freeze Warning", "Tornado Watch"], "/alerts: the tornado warning is first and the replaced watch is absent");
  has(alerts, `In effect from <time datetime="${iso(220)}">Nov 11, 2026, 2:00 AM CT</time> until <time datetime="${iso(690)}">Nov 11, 2026, 9:50 AM CT</time>`, "/alerts: a freeze that has not begun says when it does");
  has(alerts, `In effect until <time datetime="${iso(21)}">`, "/alerts: a warning under way says only when it ends");
  const first = alerts.slice(alerts.indexOf('<article class="alert">'), alerts.indexOf("</article>"));
  const order = ["Tornado Warning issued", "In effect until", "What to do:", "TORLCH"].map((x) => first.indexOf(x));
  eq([order.every((i) => i >= 0), [...order].sort((a, b) => a - b)], [true, order], "/alerts: until when and what to do come before NWS's long text");
  const md = await (await h.get("/alerts?format=md")).text();
  const mdOrder = ["**Tornado Warning issued", "_In effect until", "What to do: Move to", "TORLCH"].map((x) => md.indexOf(x));
  eq([mdOrder.every((i) => i >= 0), [...mdOrder].sort((a, b) => a - b)], [true, mdOrder], "/alerts Markdown: the same order");
  has(await page("/es/alerts"), `Vigente desde <time datetime="${iso(220)}">11 nov 2026, 2:00 a.m. CT</time> hasta <time`, "/es/alerts: the same in Spanish");
  eq(names((await (await h.get("/api/weather")).json()).alerts), ["Tornado Warning", "Freeze Warning", "Tornado Watch"], "/api/weather: the same list");
  const rpc = await (await h.get("/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_alerts", arguments: {} } }) })).json();
  has(rpc.result.content[0].text, "(from Nov 11, 2026, 2:00 AM CT until Nov 11, 2026, 9:50 AM CT)", "MCP get_alerts: the freeze's own times");
  store([watch, freeze, warning, move(NWS.statement, -5, 40)]);
  has(await page("/"), "Most serious: Tornado Warning", "/ with four alerts names the warning, not the watch NWS sent last");
  eq(alertUntil({ ...NWS.floodWarning, onset: iso(-60) }), "until further notice", "no end given: until further notice");
}

// --- /openapi.json allows what NWS sends -----------------------------------------
// It called `instruction` a string, and a tornado watch has none, so /api/weather
// broke its own schema for the four hours of watch 732 (2026-12-23 audit, API-7).
{
  const schema = JSON.parse(await (await h.get("/openapi.json")).text()).components.schemas.Alert.properties;
  eq(NWS.tornadoWatch.instruction, null, "the watch as NWS sent it has no instruction");
  for (const [name, a] of Object.entries(NWS)) for (const [k, p] of Object.entries(schema)) {
    if (!(k in a)) continue;
    const type = a[k] === null ? "null" : typeof a[k];
    if (![p.type].flat().includes(type)) failures.push(`/openapi.json: Alert.${k} does not allow ${type}, which ${name} has`);
  }
}

// --- the check once a minute ----------------------------------------------------
const NWS_LIST = "https://api.weather.gov/alerts/active?point=29.9119,-95.0608";
const asked = [];
const answer = (list) => { asked.length = 0; globalThis.fetch = async (u, init) => { asked.push([String(u), init?.cf ?? null]); if (String(u) === NWS_LIST && list) return new Response(JSON.stringify({ features: list.map((properties) => ({ properties })) })); if (/push\.apple\.com/.test(String(u))) return new Response(null, { status: 201 }); throw new TypeError("offline"); }; };
const minute = (m) => ({ cron: ALERT_CRON, scheduledTime: Date.UTC(2026, 10, 11, 4, m) });
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
Object.assign(h.env, { VAPID_PRIVATE_KEY: JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey)), VAPID_PUBLIC_KEY: "test" });
const phone = "https://web.push.apple.com/one";
h.kv.store.set(await pushKeyFor(phone), JSON.stringify({ endpoint: phone, added: "2026-11-01T00:00:00.000Z" }));
{
  h.kv.store.delete("alerts");
  answer([warning, watch, replaced, { ...warning, id: "urn:drill", status: "Test" }]);
  const before = h.kv.store.get("water");
  await scheduled(minute(22), h.env, h.ctx);
  eq(asked.map(([u]) => u).sort(), [NWS_LIST, phone], "minute 22: one request to NWS, and the phone woken; no other feed is read");
  const stored = JSON.parse(h.kv.store.get("alerts"));
  eq([stored.updated, names(stored.alerts)], [new Date(T0).toISOString(), ["Tornado Warning", "Tornado Watch", "Coastal Flood Watch"]], "the list is stored under its own key, without the drill");
  eq(h.kv.store.get("water"), before, "nothing else is written");
  answer([warning, watch]);
  await scheduled(minute(23), h.env, h.ctx);
  eq(asked.map(([u]) => u), [NWS_LIST], "minute 23: the same warning wakes nobody again");
  answer([warning]);
  await scheduled(minute(30), h.env, h.ctx);
  eq(asked, [], "minute 30: the quarter-hour tick reads the alerts itself");
  answer(null);
  const kept = h.kv.store.get("alerts");
  await quiet(() => alertTick(minute(31), h.env));
  eq(h.kv.store.get("alerts"), kept, "NWS does not answer: the stored list stays, with its time");
}
{
  // Whichever list was read last is shown.
  const weather = JSON.parse(h.kv.store.get("weather"));
  store([warning], -3);
  h.kv.store.set("weather", JSON.stringify({ ...weather, alerts: [], alertsUpdated: iso(-1) }));
  has(await page("/alerts"), "No alerts for Crosby", "the quarter-hour list, read two minutes after the minute's, wins");
  h.kv.store.set("weather", JSON.stringify({ ...weather, alerts: [], alertsUpdated: iso(-10) }));
  has(await page("/alerts"), "1 active weather alert", "the minute's list, read after it, wins");
  eq((await (await h.get("/api/weather")).json()).alertsUpdated, iso(-3), "…with its own time");
}

// --- a phone a warning has just woken -------------------------------------------
{
  h.kv.store.set("alerts", JSON.stringify({ updated: iso(-1), alerts: [] }));
  answer([warning]);
  const r = await h.get("/api/weather?now=1");
  eq([names((await r.json()).alerts), r.headers.get("cache-control")], [["Tornado Warning"], "no-store"], "?now=1 reads NWS, not the stored list, and is not kept");
  eq(asked, [[NWS_LIST, { cacheTtl: 15, cacheEverything: true }]], "one request, shared at the edge for 15 seconds");
  const opened = await h.get("/es/alerts?now=1", { headers: { accept: "text/html" } });
  has(await opened.text(), "Tornado Warning", "/es/alerts?now=1 shows the warning");
  eq(opened.headers.get("cache-control"), "no-store", "…and is not kept");
  answer([warning]);
  hasNot(await page("/alerts"), "Tornado Warning issued", "without it, the stored list");
  eq(asked, [], "…and no request to NWS");
  store([watch]);
  answer(null);
  eq(names((await quiet(async () => (await h.get("/api/weather?now=1")).json())).alerts), ["Tornado Watch"], "NWS does not answer: the stored list");
}

// --- the full tick reports a stopped minute check on /api/health ------------------
{
  const run = async (minutesOld) => {
    if (minutesOld == null) h.kv.store.delete("alerts"); else store([], -minutesOld);
    globalThis.fetch = async (u) => { if (String(u) === NWS_LIST) return new Response(JSON.stringify({ features: [] })); throw new TypeError("offline"); };
    await quiet(() => scheduled({ cron: "*/15 * * * *" }, h.env, h.ctx));
    const row = JSON.parse(h.kv.store.get("cron_status")).feeds.alerts;
    return [row.ok, row.error ?? null];
  };
  eq(await run(2), [true, null], "a list stored two minutes ago: ok");
  eq(await run(null), [true, null], "no list yet, as on the first tick after a deploy: ok");
  eq(await run(25), [false, `the once-a-minute check last stored a list at ${iso(-25)}, so alerts are being read only every 15 minutes`], "none for 25 minutes: the row says the check has stopped");
}

// --- the record: a replaced watch ends when it was replaced -----------------------
{
  const vtec = (action) => ({ VTEC: [`/O.${action}.KHGX.FZ.A.0004.261112T0600Z-261112T1500Z/`] });
  const base = { event: "Freeze Watch", geocode: { UGC: ["TXZ213"] } };
  await recordAlerts(h.env, [{ ...base, id: "urn:fz1", sent: "2026-11-11T09:00:00Z", ends: "2026-11-12T15:00:00Z", parameters: vtec("NEW") }]);
  await recordAlerts(h.env, [{ ...base, id: "urn:fz2", sent: "2026-11-11T21:00:00Z", ends: "2026-11-12T15:00:00Z", parameters: vtec("UPG") }]);
  eq(await h.env.DB.prepare("SELECT expires FROM nws_events WHERE phenomena = 'FZ'").first("expires"), "2026-11-11T21:00:00.000Z", "a freeze watch raised to a warning ended when NWS replaced it");
}
eq(NWS_HEADERS["User-Agent"], "crosbynews.com", "NWS is told which site is asking");

freezeClock(T0);
if (failures.length) {
  console.error(`\nStorm alert checks failed (${failures.length}):\n  ${failures.join("\n  ")}\n`);
  process.exit(1);
}
console.log("Storm alerts OK — real NWS messages: the warning first, its own words and times, replaced and test messages dropped, read every minute and live for a woken phone.");
