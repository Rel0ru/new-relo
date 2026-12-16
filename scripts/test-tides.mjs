// Galveston Bay's tide at Morgans Point on /fishing (issue #95).
//
// Parses NOAA CO-OPS's real answers for station 8770613 as served on
// 2026-12-16 (scripts/fixtures/coops/) and pins the /fishing section in both
// languages against the KV fixture. Expected values are written out by hand
// from those files, read separately before this test was written.
//
// Run: node scripts/test-tides.mjs

import { readFileSync } from "node:fs";
import { parseTides, coopsTime, tidesDue, tidesView, departureText, TIDES_MAX_AGE_MS } from "../src/features/tides.js";
import { createHarness } from "./lib/harness.mjs";

let failures = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
};
const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/coops/${name}`, import.meta.url), "utf8"));
const hilo = fx("hilo-2026-12-16.json");
const level = fx("level-latest.json");
const predicted = fx("predicted-latest.json");

console.log("\ncoopsTime:");
check("CO-OPS GMT minute to ISO", coopsTime("2026-12-16 08:40"), "2026-12-16T08:40:00Z");
check("anything else is null", coopsTime("2026-12-16T08:40"), null);

console.log("\nparseTides — CO-OPS's real answers, 2026-12-16:");
const now = Date.parse("2026-12-16T04:20:00Z");
const t = parseTides(hilo, level, predicted, now);
check("ten highs and lows over 72 hours", t.extremes.length, 10);
check("the first two, as published", t.extremes.slice(0, 2), [{ at: "2026-12-16T00:12:00Z", ft: -0.086, type: "low" }, { at: "2026-12-16T08:40:00Z", ft: 0.957, type: "high" }]);
check("the last", t.extremes.at(-1), { at: "2026-12-18T23:52:00Z", ft: 0.706, type: "high" });
check("observed, with the prediction for the same six minutes", t.observed, { at: "2026-12-16T04:12:00Z", ft: 0.472, predictedFt: 0.402 });
check("observed is optional: a station outage leaves it null", parseTides(hilo, null, null, now).observed, null);
check("no prediction for that minute: predictedFt is null", parseTides(hilo, level, { predictions: [] }, now).observed.predictedFt, null);
let threw = null;
try { parseTides(fx("error.json"), level, predicted, now); } catch (e) { threw = e.message; }
check("CO-OPS's error answer throws, with its message", threw, "CO-OPS 8770613: no highs and lows (No Predictions data was found. Please make sure the Datum input is valid.)");

console.log("\nthe view and the words:");
check("the next four from 04:20 UTC Dec 16", tidesView(t, now).next.map((e) => e.at), ["2026-12-16T08:40:00Z", "2026-12-17T01:05:00Z", "2026-12-17T08:24:00Z", "2026-12-17T15:21:00Z"]);
check("an observed level two hours old is still shown", !!tidesView(t, Date.parse("2026-12-16T06:12:00Z")).observed, true);
check("...and one older than that is not", tidesView(t, Date.parse("2026-12-16T06:13:00Z")).observed, null);
check("0.472 against 0.402 is 0.1 ft above", departureText(t.observed, "en"), "0.1 ft above the tide prediction");
check("below, in Spanish", departureText({ ft: 0.2, predictedFt: 0.5 }, "es"), "0.3 ft por debajo de lo que predice la marea");
check("level with the prediction", departureText({ ft: 0.40, predictedFt: 0.42 }, "en"), "right at the tide prediction");
check("throttle 30 minutes", [TIDES_MAX_AGE_MS, tidesDue(null, now), tidesDue({ extremes: [], updated: new Date(now - 29 * 60e3).toISOString() }, now)], [1800000, true, false]);

console.log("\n/fishing, against the KV fixture (clock 2026-11-11 04:20 UTC):");
const h = await createHarness();
const page = async (path, accept) => (await h.get(path, { headers: { accept } })).text();
const en = await page("/fishing", "text/html");
check("the section", en.includes('<h2 id="tides-h">Galveston Bay tides at Morgans Point</h2>'), true);
check("the level now against the prediction", en.includes('Water level <strong>0.5 ft</strong> at <time datetime="2026-11-11T04:06:00.000Z">10:06 PM</time>, 0.1 ft above the tide prediction.'), true);
check("the next high, in Central time", en.includes('<li><strong>High</strong> 1.0 ft, <time datetime="2026-11-11T08:40:00.000Z">Wednesday 2:40 AM</time></li>'), true);
check("a low that has passed is not listed", en.includes("-0.1 ft"), false);
check("marked not for snippets", /<section class="tides"[^>]*>\s*<h2[^>]*>[^<]*<\/h2>\s*<div data-nosnippet>/.test(en), true);
const es = await page("/es/fishing", "text/html");
check("Spanish", es.includes("Mareas de la bahía de Galveston en Morgans Point") && es.includes("<strong>Pleamar</strong> 1.0 ft"), true);
const md = await page("/fishing", "text/markdown");
check("Markdown", md.includes("## Galveston Bay tides at Morgans Point\n\nWater level **0.5 ft** at 10:06 PM CT, 0.1 ft above the tide prediction.\n\n- **High** 1.0 ft, Wednesday 2:40 AM CT"), true);
const down = await createHarness({ mutate: (v) => { delete v.tides; } });
check("no tide data and no upstream: the page renders and says so", (await (await down.get("/fishing", { headers: { accept: "text/html" } })).text()).includes("The tide data is not available right now."), true);

console.log(failures ? `\n${failures} tide check(s) FAILED\n` : "\nTides OK — CO-OPS highs, lows and level read as published, both languages.\n");
process.exit(failures ? 1 : 0);
