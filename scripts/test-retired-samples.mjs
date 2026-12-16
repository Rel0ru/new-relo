// Water samples at sites TCEQ no longer samples, on their waterway's gauge
// page (issue #281). The fixture is the Water Quality Portal's real answer for
// the four sites as served 2026-12-16 (scripts/fixtures/wqp/), trimmed to the
// columns the parser reads; every expected value below was worked out from
// that file separately with Python, before this test was written.
//
// Run: node scripts/test-retired-samples.mjs

import { readFileSync } from "node:fs";
import { createHarness } from "./lib/harness.mjs";
import { fetchWaterSamples, WQ_RETIRED_IDS, ALL_MEASURES } from "../src/features/waterquality.js";
import { recordWaterSamples } from "../src/record.js";

const failures = [];
const ok = (cond, what) => { if (!cond) failures.push(what); };
const eq = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); };
const has = (body, text, what) => ok(body.includes(text), `${what}: expected ${JSON.stringify(text)}`);
const lacks = (body, text, what) => ok(!body.includes(text), `${what}: must not contain ${JSON.stringify(text)}`);

const CSV = readFileSync(new URL("./fixtures/wqp/retired-2026-12-16.csv", import.meta.url), "utf8");
const calls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (u) => { calls.push(new URL(String(u))); return new Response(CSV, { headers: { "content-type": "text/csv", "total-result-count": "315" } }); };

// --- what is fetched -----------------------------------------------------------
const samples = await fetchWaterSamples(WQ_RETIRED_IDS, "1960-01-01", ALL_MEASURES);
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

lacks(await (await h.get("/water/lake-houston")).text(), "no longer samples", "a waterway with no retired site has no section");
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

if (failures.length) {
  console.error(`\nRetired-site sample checks failed (${failures.length}):\n  ${failures.join("\n  ")}\n`);
  process.exit(1);
}
console.log("Retired sampling sites OK — the backfill's request, the unit rules on real 1984-2004 results, fecal coliform kept apart, both gauge pages in both languages and Markdown, and none of it on /fishing or in the cron's fetch.");
process.exit(0);
