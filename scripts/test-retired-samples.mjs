// Water samples at sites TCEQ and USGS no longer sample, on their waterway's
// gauge page (issue #281). The fixtures are the Water Quality Portal's real
// answers as served 2026-12-16 (scripts/fixtures/wqp/): the four TCEQ sites,
// and USGS's Lake Houston site A with every depth it measured, trimmed to the
// columns the parser reads. Every expected value below was worked out from
// those files separately with Python, before this test was written.
//
// Run: node scripts/test-retired-samples.mjs

import { readFileSync } from "node:fs";
import { createHarness } from "./lib/harness.mjs";
import { fetchWaterSamples, nearSurface, sampleFromRow, retiredStationsForGauge, WQ_RETIRED_IDS, ALL_MEASURES } from "../src/features/waterquality.js";
import { recordWaterSamples } from "../src/record.js";

const failures = [];
const ok = (cond, what) => { if (!cond) failures.push(what); };
const eq = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); };
const has = (body, text, what) => ok(body.includes(text), `${what}: expected ${JSON.stringify(text)}`);
const lacks = (body, text, what) => ok(!body.includes(text), `${what}: must not contain ${JSON.stringify(text)}`);

const CSV = readFileSync(new URL("./fixtures/wqp/retired-2026-12-16.csv", import.meta.url), "utf8");
const USGS_A = readFileSync(new URL("./fixtures/wqp/usgs-lake-site-a-2026-12-16.csv", import.meta.url), "utf8");
const TCEQ_IDS = ["TCEQMAIN-11121", "TCEQMAIN-11108", "TCEQMAIN-18671", "TCEQMAIN-13610"];
const GOOSE = readFileSync(new URL("./fixtures/wqp/goose-creek-2026-12-16.csv", import.meta.url), "utf8");
const calls = [];
const realFetch = globalThis.fetch;
let answer = [CSV, "315"];
globalThis.fetch = async (u) => { calls.push(new URL(String(u))); return new Response(answer[0], { headers: { "content-type": "text/csv", "total-result-count": answer[1] } }); };

// --- what is fetched -----------------------------------------------------------
const samples = await fetchWaterSamples(TCEQ_IDS, "1960-01-01", ALL_MEASURES);
eq([calls[0].searchParams.getAll("siteid"), calls[0].searchParams.getAll("characteristicName")],
  [["TCEQMAIN-11121", "TCEQMAIN-11108", "TCEQMAIN-18671", "TCEQMAIN-13610"], ["Escherichia coli", "Oxygen", "Depth, Secchi disk depth", "Fecal Coliform"]], "the backfill asks for the four retired sites and the four measures");
eq(samples.length, 292, "292 of the 315 results kept");
const count = (st, m) => samples.filter((s) => s.station === st && s.measure === m).length;
eq([count("TCEQMAIN-18671", "ecoli"), count("TCEQMAIN-18671", "fecal"), count("TCEQMAIN-18671", "oxygen"), count("TCEQMAIN-13610", "oxygen"), count("TCEQMAIN-11108", "oxygen"), count("TCEQMAIN-11121", "oxygen"), count("TCEQMAIN-11121", "clarity")], [35, 76, 104, 63, 8, 5, 1], "each site's results by measure");
eq(count("TCEQMAIN-13610", "fecal"), 0, "fecal coliform published with no unit (TCEQ's NS) is left out");
eq([...new Set(samples.filter((s) => s.measure === "fecal").map((s) => s.unit))], ["#/100mL"], "fecal coliform kept only as a count per 100 mL");
calls.length = 0;
const cronSide = await fetchWaterSamples();
eq([calls[0].searchParams.getAll("siteid").filter((id) => WQ_RETIRED_IDS.includes(id)), calls[0].searchParams.getAll("characteristicName").includes("Fecal Coliform")], [[], false], "the cron's fetch asks for neither the retired sites nor fecal coliform");
eq([cronSide.length, cronSide.some((s) => s.measure === "fecal")], [216, false], "fecal rows the portal sends anyway are not kept by the cron's fetch (292 less the 76)");

// --- Goose Creek: three TCEQ sites between the gauge and Baytown, 1982-1991 ---
eq(retiredStationsForGauge("GMKT2"), ["TCEQMAIN-11102", "TCEQMAIN-11101", "TCEQMAIN-11100"], "Goose Creek's retired sites, on its gauge page");
answer = [GOOSE, "18"];
const goose = await fetchWaterSamples(["TCEQMAIN-11102", "TCEQMAIN-11101", "TCEQMAIN-11100"], "1960-01-01", ALL_MEASURES);
eq(goose.length, 18, "all 18 Goose Creek results kept");

// --- USGS's lake site A: every depth measured, the reading nearest the surface kept ---
answer = [USGS_A, "1627"];
const usgs = await fetchWaterSamples(["USGS-295516095080801"], "1960-01-01", ALL_MEASURES);
const ucount = (m) => usgs.filter((s) => s.measure === m).length;
eq([usgs.length, ucount("ecoli"), ucount("fecal"), ucount("oxygen"), ucount("clarity")], [313, 15, 72, 114, 112], "site A: 313 of 1,627 results kept, one oxygen per visit");
eq(usgs.filter((s) => s.measure === "oxygen" && s.day === "1983-08-25").map((s) => s.value), [6.8], "Aug 25, 1983: 6.8 mg/L at 1 ft kept; 0.9 at 10 ft and 0.0 from 30 ft down dropped");
eq([...new Set(usgs.filter((s) => s.measure === "ecoli" || s.measure === "fecal").map((s) => s.unit))], ["cfu/100ml"], "USGS bacteria kept in their own unit, colony-forming units");
eq(usgs.filter((s) => s.measure === "clarity" && s.day === "2006-08-15").map((s) => [s.value, s.unit]), [[2.5, "ft"]], "a Secchi depth in feet is kept");
const row = (station, day, depthFt, value) => ({ station, activity: `${station}-${day}-${depthFt}`, day, measure: "oxygen", value, unit: "mg/l", depthFt });
eq(nearSurface([row("USGS-1", "2000-01-01", 5, 7), row("USGS-1", "2000-01-01", 10, 2), row("USGS-1", "2000-01-02", null, 7), row("TCEQMAIN-1", "2000-01-01", null, 7)]).map((x) => x.station + " " + x.day),
  ["TCEQMAIN-1 2000-01-01"], "a USGS day whose shallowest reading is deeper than 3.3 ft, or has no depth, keeps no oxygen; TCEQ's undated depths pass");
// Constructed: one visit measured at 1 m and at 2 ft. 1 m is 3.28 ft, so the 2 ft reading is the shallower.
const portalRow = (act, depth, unit, value) => ({ MonitoringLocationIdentifier: "USGS-1", ActivityIdentifier: act, ActivityStartDate: "2000-06-01", CharacteristicName: "Oxygen", ResultMeasureValue: String(value), "ResultMeasure/MeasureUnitCode": "mg/l", ResultSampleFractionText: "Dissolved", "ActivityDepthHeightMeasure/MeasureValue": depth, "ActivityDepthHeightMeasure/MeasureUnitCode": unit });
eq(nearSurface([portalRow("a", "1", "meters", 5), portalRow("b", "2", "feet", 6)].map(sampleFromRow)).map((x) => x.value), [6], "a depth in meters is converted before the shallowest is picked");
globalThis.fetch = realFetch;

// --- the gauge pages -------------------------------------------------------------
const h = await createHarness();
await recordWaterSamples(h.env, samples, "2026-12-16T08:00:00.000Z");
const luce = await (await h.get("/water/luce-bayou-huffman")).text();
has(luce, "<h2>Water samples at sites TCEQ no longer samples</h2>", "Luce Bayou's page has the section");
has(luce, "TCEQ station 18671, at 30.0670° N, 95.0983° W. Sampled for these measures on 130 days from Mar 9, 1999 to Nov 2, 2004.", "FM 2100: number, place and span");
has(luce, "TCEQ station 13610, at 30.1094° N, 95.0597° W. Sampled for these measures on 63 days from Feb 2, 1984 to Aug 23, 1999.", "near Huffman: number, place and span");
ok(luce.indexOf("Luce Bayou at FM 2100") < luce.indexOf("TCEQ station 13610"), "the newer site first");
has(luce, '<time datetime="2004-11-02">Nov 2, 2004</time></td><td class="num">19,000</td><td class="num">—</td><td class="num">7.5</td><td class="num">—</td>', "FM 2100's last sample: E. coli, no fecal coliform, oxygen, no clarity");
has(luce, '<tr><td>2001</td><td class="num">23</td><td class="num">2</td><td class="num">86</td><td class="num">11</td><td class="num">350</td><td class="num">3.6</td></tr>', "2001, the year both bacteria tests were reported, each in its own column");
has(luce, '<tr><td>1999</td><td class="num">40</td><td class="num">0</td><td class="num">—</td><td class="num">36</td><td class="num">3,500</td><td class="num">4.0</td></tr>', "1999: fecal coliform only");
has(luce, '<tr><td>1999</td><td class="num">3</td><td class="num">0</td><td class="num">—</td><td class="num">1.4</td></tr>', "near Huffman's 1999 has no fecal coliform column");
has(luce, "Fecal coliform (#/100 mL)", "the fecal coliform column");
has(luce, "Fecal coliform, an older bacteria test, counts a wider group of bacteria than E. coli", "the fecal coliform note");
has(luce, "Luce Bayou at FM 2100: last samples", "a retired site's table is its last samples");
lacks(luce, "half a year old", "the current sites' freshness note is not said of sites last sampled decades ago");
const at = luce.indexOf("<h2>Water samples at sites TCEQ no longer samples</h2>");
lacks(luce.slice(at - 120, at), "data-nosnippet", "the record is not marked nosnippet");

const cedar = await (await h.get("/water/cedar-bayou-crosby")).text();
has(cedar, "TCEQ station 11121, at 29.9967° N, 95.0264° W. Sampled for these measures on 3 days from May 23, 1988 to Mar 28, 1991.", "Crosby-Eastgate");
has(cedar, '<time datetime="1991-03-28">Mar 28, 1991</time></td><td class="num">—</td><td class="num">6.4</td><td class="num">11</td>', "0.28 m of Secchi depth as 11 in");
has(cedar, '<time datetime="1988-05-24">May 24, 1988</time></td><td class="num">—</td><td class="num">3.1–16.1</td><td class="num">—</td>', "Ramsey Rd: six same-day oxygen results as a range");
has(cedar, "TCEQ station 11108, at 30.0081° N, 95.0511° W. Sampled for these measures on 2 days from May 23, 1988 to May 24, 1988.", "Ramsey Rd");
lacks(cedar, "Fecal coliform", "no fecal coliform column or note where none was kept");
has(cedar, 'Water samples from the <a href="https://www.tceq.texas.gov/">Texas Commission on Environmental Quality</a>', "the footer credits TCEQ for the older sites");

lacks(await (await h.get("/water/lake-houston")).text(), "no longer samples", "a waterway whose retired sites hold no rows has no section");
const fish = await (await h.get("/fishing")).text();
for (const t of ["no longer samples", "Crosby-Eastgate", "Luce Bayou at FM 2100", "Fecal coliform"]) lacks(fish, t, `/fishing never shows the retired sites (${t})`);

const luceEs = await (await h.get("/es/water/luce-bayou-huffman")).text();
has(luceEs, "<h2>Muestras de agua en sitios que la TCEQ ya no muestrea</h2>", "Spanish heading");
has(luceEs, "Estación 18671 de la TCEQ, en 30.0670° N, 95.0983° O. Muestreada para estas medidas 130 días del 9 mar 1999 al 2 nov 2004.", "Spanish span, west as O");
has(luceEs, "Coliformes fecales (#/100 mL)", "Spanish column");
const luceMd = await (await h.get("/water/luce-bayou-huffman?format=md")).text();
has(luceMd, "## Water samples at sites TCEQ no longer samples", "Markdown heading");
has(luceMd, "| Nov 2, 2004 | 19,000 | — | 7.5 | — |", "Markdown last sample");
has(luceMd, "| 2001 | 23 | 2 | 86 | 11 | 350 | 3.6 |", "Markdown year row");

// --- the Goose Creek page ---
await recordWaterSamples(h.env, goose, "2026-12-16T08:00:00.000Z");
const gooseP = await (await h.get("/water/goose-creek-mcnair")).text();
has(gooseP, "<h2>Water samples at sites TCEQ no longer samples</h2>", "Goose Creek's section");
has(gooseP, "TCEQ station 11102, at 29.8005° N, 95.0040° W. Sampled for these measures on 7 days from Apr 1, 1982 to Aug 15, 1991.", "IH 10: place and span");
has(gooseP, '<time datetime="1991-08-15">Aug 15, 1991</time></td><td class="num">—</td><td class="num">900</td><td class="num">12.3</td><td class="num">—</td>', "IH 10's last sample: fecal coliform and oxygen");
has(gooseP, '<time datetime="1983-12-10">Dec 10, 1983</time></td><td class="num">—</td><td class="num">9,000</td><td class="num">8.2</td><td class="num">4</td>', "IH 10, 1983: a Secchi depth in inches as published");
has(gooseP, '<tr><td>1991</td><td class="num">3</td><td class="num">0</td><td class="num">—</td><td class="num">3</td><td class="num">900</td><td class="num">8.1</td></tr>', "IH 10's 1991");
has(gooseP, "TCEQ station 11100, at 29.7709° N, 94.9997° W. Sampled for these measures on 2 days from Oct 27, 1982 to Nov 9, 1982.", "Baker Road");

// --- the lake page, once site A is filed ---
await recordWaterSamples(h.env, usgs, "2026-12-16T08:00:00.000Z");
const lake = await (await h.get("/water/lake-houston")).text();
has(lake, "<h2>Water samples at sites USGS no longer samples</h2>", "the lake's section names USGS");
has(lake, "The U.S. Geological Survey once sampled these sites on the same waterway and no longer does.", "the intro names USGS");
has(lake, "Oxygen is the reading nearest the surface on each visit, no deeper than 1 m (3.3 ft); readings USGS took deeper are not shown.", "the depth rule is said");
has(lake, "USGS site 295516095080801, at 29.9213° N, 95.1358° W. Sampled for these measures on 114 days from Aug 25, 1983 to Aug 15, 2006.", "site A: number, place and span");
has(lake, '<time datetime="2006-08-15">Aug 15, 2006</time></td><td class="num">—</td><td class="num">—</td><td class="num">7.4</td><td class="num">30</td>', "the last visit: 2.5 ft of Secchi depth as 30 in");
has(lake, '<time datetime="2004-09-08">Sep 8, 2004</time></td><td class="num">34 (CFU)</td><td class="num">48 (CFU)</td><td class="num">5.9</td><td class="num">31</td>', "CFU marked in both bacteria columns; 0.78 m as 31 in");
has(lake, '<tr><td>2004</td><td class="num">3</td><td class="num">3</td><td class="num">160 (CFU)</td><td class="num">3</td><td class="num">380 (CFU)</td><td class="num">5.4</td></tr>', "the 2004 summary");
has(lake, '<tr><td>1983</td><td class="num">1</td><td class="num">0</td><td class="num">—</td><td class="num">1</td><td class="num">84 (CFU)</td><td class="num">6.8</td></tr>', "1983: the near-surface 6.8, not the 0.0 at the bottom");
has(lake, "values marked (CFU) were published as colony-forming units per 100 mL, and each is kept apart.", "how to read (CFU)");
has(lake, "They are a count per 100 mL, or colony-forming units where marked (CFU).", "the fecal coliform note names CFU");
has(lake, 'href="https://www.waterqualitydata.us/provider/NWIS/USGS-TX/USGS-295516095080801/"', "a USGS site links to its portal page");
lacks(luce, "(CFU)", "no CFU mark on Luce Bayou's TCEQ sites");
const lakeEs = await (await h.get("/es/water/lake-houston")).text();
has(lakeEs, "<h2>Muestras de agua en sitios que el USGS ya no muestrea</h2>", "Spanish heading");
has(lakeEs, "Sitio 295516095080801 del USGS, en 29.9213° N, 95.1358° O. Muestreado para estas medidas 114 días del 25 ago 1983 al 15 ago 2006.", "Spanish span");

if (failures.length) {
  console.error(`\nRetired-site sample checks failed (${failures.length}):\n  ${failures.join("\n  ")}\n`);
  process.exit(1);
}
console.log("Retired sampling sites OK — the backfill's request, the unit rules on real TCEQ and USGS results, USGS lake oxygen nearest the surface only, fecal coliform and CFU kept apart, three gauge pages in both languages, and none of it on /fishing or in the cron's fetch.");
process.exit(0);
