// The Storm Prediction Center outlook at Crosby's point (issue #94).
//
// Pins the point-in-polygon reading against SPC's real GeoJSON (the day 1 and
// day 2 outlooks as served 2026-12-16, scripts/fixtures/spc/) and against
// hand-built polygons whose answers are known by construction, then the
// /alerts page in both languages and the MCP get_alerts output. Expected
// values are written out by hand; the real day 1 answer was checked with a
// separate Python ray cast before it was written here (no category reaches
// Texas that day: its thunderstorm areas lie between 33.98° and 46.1° N).
//
// Run: node scripts/test-severe.mjs

import { readFileSync } from "node:fs";
import {
  geometryContains, outlookAtPoint, spcTime, severeDue, outlookWords, currentOutlookDays, severeOutlookApi,
  SEVERE_MAX_AGE_MS,
} from "../src/features/severe.js";
import { createHarness } from "./lib/harness.mjs";

let failures = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
};
const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/spc/${name}`, import.meta.url), "utf8"));

// Crosby: 29.9119 N, -95.0608 W (src/config.js).
const X = -95.0608, Y = 29.9119;
const box = (w, s, e, n) => [[w, s], [e, s], [e, n], [w, n], [w, s]];

console.log("\ngeometryContains — hand-built shapes:");
check("inside a box", geometryContains({ type: "Polygon", coordinates: [box(-96, 29, -94, 31)] }, X, Y), true);
check("outside a box to the east", geometryContains({ type: "Polygon", coordinates: [box(-94, 29, -93, 31)] }, X, Y), false);
check("inside the outer ring but in a hole", geometryContains({ type: "Polygon", coordinates: [box(-96, 29, -94, 31), box(-95.2, 29.8, -94.9, 30.0)] }, X, Y), false);
check("second polygon of a MultiPolygon", geometryContains({ type: "MultiPolygon", coordinates: [[box(-100, 40, -99, 41)], [box(-95.5, 29.5, -94.5, 30.5)]] }, X, Y), true);
check("an empty GeometryCollection", geometryContains({ type: "GeometryCollection", geometries: [] }, X, Y), false);
check("a Point is not an area", geometryContains({ type: "Point", coordinates: [X, Y] }, X, Y), false);

console.log("\nspcTime:");
check("YYYYMMDDHHMM to ISO", spcTime("202612160100"), "2026-12-16T01:00:00Z");
check("garbage is null", spcTime("2026-12-16"), null);

console.log("\noutlookAtPoint — SPC's real GeoJSON, 2026-12-16:");
const d1 = outlookAtPoint(1, fixture("day1-2026-12-16.json"));
check("day 1: no category reaches Crosby", d1.category, null);
check("day 1: its period", [d1.valid, d1.expires, d1.issued], ["2026-12-16T01:00:00Z", "2026-12-16T12:00:00Z", "2026-12-16T01:08:00Z"]);
const d2 = outlookAtPoint(2, fixture("day2-2026-12-16.json"));
check("day 2: 'No Thunderstorms Forecast' is no category", d2.category, null);
check("day 2: its period", [d2.valid, d2.expires], ["2026-12-16T12:00:00Z", "2026-12-17T12:00:00Z"]);

console.log("\noutlookAtPoint — the highest level that contains the point wins:");
const feature = (label, coords) => ({ type: "Feature", properties: { LABEL: label, VALID: "202606011200", EXPIRE: "202606021200", ISSUE: "202606010600" }, geometry: { type: "Polygon", coordinates: [coords] } });
const nested = { features: [feature("TSTM", box(-100, 25, -90, 35)), feature("MRGL", box(-97, 28, -93, 32)), feature("SLGT", box(-96, 29, -94.5, 31)), feature("ENH", box(-94.9, 29, -94, 31))] };
check("TSTM > MRGL > SLGT nested over Crosby, ENH just east of it: SLGT", outlookAtPoint(1, nested).category, "SLGT");
check("order in the file does not matter", outlookAtPoint(1, { features: [...nested.features].reverse() }).category, "SLGT");
check("an unknown future label is kept as written, below the known levels", outlookAtPoint(1, { features: [feature("XTRM", box(-96, 29, -94, 31))] }).category, "XTRM");
let threw = null;
try { outlookAtPoint(1, { features: [] }); } catch (e) { threw = e.message; }
check("no features is an error, so the last outlook stays", threw, "SPC day 1: no features");

console.log("\nseverity words, both languages:");
check("MRGL in English", outlookWords("MRGL", "en"), { label: "Marginal risk (level 1 of 5)", meaning: "Isolated severe storms possible.", level: 1 });
check("ENH in Spanish", outlookWords("ENH", "es"), { label: "Riesgo mejorado (nivel 3 de 5)", meaning: "Posibles tormentas severas numerosas.", level: 3 });
check("general thunderstorms carry no level", outlookWords("TSTM", "en").label, "General thunderstorms");
check("nothing at Crosby", outlookWords(null, "es").label, "No se pronostican tormentas");

console.log("\nthrottle and staleness:");
const now = Date.parse("2026-11-11T04:20:00Z");
check("due with nothing cached", severeDue(null, now), true);
check("not due 29 minutes after a write", severeDue({ days: [], updated: new Date(now - 29 * 60e3).toISOString() }, now), false);
check("due 31 minutes after a write", severeDue({ days: [], updated: new Date(now - 31 * 60e3).toISOString() }, now), true);
check("the throttle is 30 minutes", SEVERE_MAX_AGE_MS, 1800000);
const stale = { days: [{ day: 1, category: "SLGT", valid: "2026-11-10T12:00:00Z", expires: "2026-11-11T04:00:00Z" }, { day: 2, category: null, valid: "2026-11-11T12:00:00Z", expires: "2026-11-12T12:00:00Z" }] };
check("a period that has ended is never shown as current", currentOutlookDays(stale, now).map((d) => d.day), [2]);
const later = new Date(Date.now() + 86400e3).toISOString();
check("the MCP shape", severeOutlookApi({ days: [{ day: 2, category: "HIGH", valid: "2026-11-11T12:00:00Z", expires: later }] }), [{ day: 2, validFrom: "2026-11-11T12:00:00Z", validTo: later, category: "HIGH", label: "High risk (level 5 of 5)", level: 5 }]);

console.log("\n/alerts and get_alerts, against the KV fixture (MRGL, TSTM, none):");
const h = await createHarness();
const page = async (path, accept) => (await h.get(path, { headers: { accept } })).text();
const en = await page("/alerts", "text/html");
check("/alerts: the section", en.includes('<h2 id="outlook-h">Severe storm outlook</h2>'), true);
check("/alerts: day 1 in words, with its period", en.includes("<strong>Marginal risk (level 1 of 5)</strong>") && en.includes('<time datetime="2026-11-11T01:00:00.000Z">Tuesday 7 PM to Wednesday 6 AM</time>'), true);
check("/alerts: day 3 says no thunderstorms", en.includes("<strong>No thunderstorms forecast</strong>"), true);
check("/alerts: the outlook is marked not for snippets, on a div (Google honours it only on div, section and span)", en.includes('<div data-nosnippet><ul class="ol-days">'), true);
const es = await page("/es/alerts", "text/html");
check("/es/alerts: Spanish words", es.includes("<strong>Riesgo marginal (nivel 1 de 5)</strong>") && es.includes("Pronóstico de tormentas severas"), true);
const md = await page("/alerts", "text/markdown");
check("/alerts Markdown: the section", md.includes("## Severe storm outlook\n\n- Tuesday 7 PM to Wednesday 6 AM: **Marginal risk (level 1 of 5)** Isolated severe storms possible."), true);
const esMd = await page("/es/alerts", "text/markdown");
check("/es/alerts Markdown: Spanish", esMd.includes("## Pronóstico de tormentas severas"), true);

const rpc = await (await h.get("/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_alerts", arguments: {} } }) })).json();
check("get_alerts: structured outlook", rpc.result?.structuredContent?.outlook?.map((o) => [o.day, o.category, o.level]), [[1, "MRGL", 1], [2, "TSTM", 0], [3, null, null]]);
check("get_alerts: the text names the outlook as a forecast", /Storm Prediction Center severe outlook for Crosby \(a forecast, not a warning\): .*Marginal risk \(level 1 of 5\)/.test(rpc.result?.content?.[0]?.text ?? ""), true);

const down = await createHarness({ mutate: (v) => { delete v.severe; } });
const downPage = await (await down.get("/alerts", { headers: { accept: "text/html" } })).text();
check("no outlook and no upstream: the page still renders, and says so", downPage.includes("The Storm Prediction Center's outlook is not available right now."), true);

console.log(failures ? `\n${failures} severe outlook check(s) FAILED\n` : "\nSevere outlook OK — SPC categories read at Crosby's point, both languages, MCP.\n");
process.exit(failures ? 1 : 0);
