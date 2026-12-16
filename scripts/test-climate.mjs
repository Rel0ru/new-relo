// Today in Houston's weather record on /weather (issue #96, slice 1).
//
// Parses ACIS's real answers for NOAA's threaded Houston record (IAHthr) as
// served 2026-12-16 (scripts/fixtures/acis/): Dec 16, Jul 4, and May 25, whose
// record high is a three-way tie. Expected values are written out by hand from
// those files, read separately with Python before this test was written.
//
// Run: node scripts/test-climate.mjs

import { readFileSync } from "node:fs";
import { parseClimate, climateDue, climateForToday, climateLines } from "../src/features/climate.js";
import { createHarness } from "./lib/harness.mjs";

let failures = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
};
const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/acis/${name}`, import.meta.url), "utf8"));
const normals = fx("normals-2026-12-16.json");
const pick = (c) => ({ normal: c.normal, recordHigh: c.recordHigh, recordLow: c.recordLow, yearsOfRecord: c.yearsOfRecord, firstYear: c.firstYear });

console.log("\nparseClimate — ACIS's real answers:");
check("Dec 16", pick(parseClimate("2026-12-16", normals, fx("history-12-16.json"))), { normal: { high: 65, low: 46 }, recordHigh: { f: 83, years: [2021] }, recordLow: { f: 19, years: [1989] }, yearsOfRecord: 132, firstYear: 1891 });
check("Jul 4", pick(parseClimate("2026-07-04", normals, fx("history-07-04.json"))).recordHigh, { f: 101, years: [2009] });
check("Jul 4 record low", pick(parseClimate("2026-07-04", normals, fx("history-07-04.json"))).recordLow, { f: 66, years: [1910] });
const may = pick(parseClimate("2026-05-25", normals, fx("history-05-25.json")));
check("May 25: a three-way tie names every year", may.recordHigh, { f: 95, years: [1927, 2011, 2025] });
check("May 25: a two-way tie for the low", may.recordLow, { f: 56, years: [1891, 1979] });
let threw = null;
try { parseClimate("2026-12-16", fx("error.json"), fx("history-12-16.json")); } catch (e) { threw = e.message; }
check("ACIS's error answer throws, with its message", threw, "ACIS normals for 2026-12-16: none (no data available)");
threw = null;
try { parseClimate("2026-12-16", normals, { data: [] }); } catch (e) { threw = e.message; }
check("no history throws", threw, "ACIS history for 2026-12-16: no values");
threw = null;
try { parseClimate("2026-12-17", normals, fx("history-12-16.json")); } catch (e) { threw = e.message; }
check("rows for another date are never used", threw, "ACIS history for 2026-12-17: no values");

console.log("\nthe day it describes, and the words:");
const c = parseClimate("2026-12-16", normals, fx("history-12-16.json"));
const at = (iso) => Date.parse(iso);
check("due when nothing is cached", climateDue(null, at("2026-12-16T12:00:00Z")), true);
check("not due later the same Central day", climateDue(c, at("2026-12-17T05:59:00Z")), false);
check("due once the Central date turns", climateDue(c, at("2026-12-17T06:01:00Z")), true);
check("shown on its own Central day", !!climateForToday(c, at("2026-12-17T05:59:00Z")), true);
check("not shown the next day", climateForToday(c, at("2026-12-17T06:01:00Z")), null);
check("English lines", climateLines(c, "en"), {
  heading: "December 16 in Houston's weather record",
  normal: "Normal high 65°F, normal low 46°F (1991–2020).",
  high: "Record high 83°F, in 2021.",
  low: "Record low 19°F, in 1989.",
  note: "Houston's official record, 132 years of this date since 1891: downtown until 1969, then Intercontinental Airport, 18.6 miles from Crosby. Crosby has no long-record station, so these are Houston's numbers, not Crosby's.",
});
const tie = parseClimate("2026-05-25", normals, fx("history-05-25.json"));
check("a tie, in English", climateLines(tie, "en").high, "Record high 95°F, in 1927, 2011 and 2025.");
check("a tie, in Spanish", climateLines(tie, "es").high, "Máxima récord 95°F, en 1927, 2011 y 2025.");
check("Spanish heading", climateLines(c, "es").heading, "El 16 de diciembre en el registro del clima de Houston");

console.log("\n/weather, against the KV fixture (Nov 10, Central):");
const h = await createHarness();
const page = async (path, accept) => (await h.get(path, { headers: { accept } })).text();
const en = await page("/weather", "text/html");
check("the section", en.includes('<h2 id="climate-h">November 10 in Houston&#39;s weather record</h2>') || en.includes(`<h2 id="climate-h">November 10 in Houston's weather record</h2>`), true);
check("a tied record names both years", en.includes("Record high 88°F, in 1986 and 2005."), true);
check("the day's numbers are marked nosnippet, since they change daily", en.includes('<div data-nosnippet><ul class="climate-list">'), true);
const es = await page("/es/weather", "text/html");
check("Spanish", es.includes("Máxima normal 75°F, mínima normal 55°F (1991–2020).") && es.includes("en 1986 y 2005"), true);
const md = await page("/weather", "text/markdown");
check("Markdown", md.includes("## November 10 in Houston's weather record\n\n- Normal high 75°F, normal low 55°F (1991–2020).\n- Record high 88°F, in 1986 and 2005.\n- Record low 31°F, in 1957."), true);
const stale = await createHarness({ mutate: (v) => { v.climate.date = "2026-11-09"; } });
check("yesterday's numbers are not shown as today's", (await (await stale.get("/weather", { headers: { accept: "text/html" } })).text()).includes("climate-h"), false);

console.log(failures ? `\n${failures} climate check(s) FAILED\n` : "\nClimate OK — Houston's normals and records read from ACIS, ties named, both languages.\n");
process.exit(failures ? 1 : 0);
