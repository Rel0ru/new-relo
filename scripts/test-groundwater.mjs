// /water/groundwater (issue #281): the parser's rules on USGS's real
// field-measurements answers (scripts/fixtures/usgs-gw/, as served
// 2026-12-16: wells LJ-65-07-902 since 1954, LJ-60-64-701 to 2002, and
// LJ-65-07-905's 1987 readings, when its water stood above the ground), the
// fetcher's request, the D1 writer, and the page in both languages and
// Markdown. Every expected value was worked out from the fixtures separately
// with Python before this test was written.
//
// Run: node scripts/test-groundwater.mjs

import { readFileSync } from "node:fs";
import { createHarness } from "./lib/harness.mjs";
import { levelsFromFeatures, fetchGroundwater, milesFromCrosby, GW_WELLS } from "../src/features/groundwater.js";
import { recordGroundwater, hasGroundwater } from "../src/record.js";

const failures = [];
const ok = (cond, what) => { if (!cond) failures.push(what); };
const eq = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); };
const has = (body, text, what) => ok(body.includes(text), `${what}: expected ${JSON.stringify(text)}`);
const lacks = (body, text, what) => ok(!body.includes(text), `${what}: must not contain ${JSON.stringify(text)}`);
const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/usgs-gw/${name}-2026-12-16.json`, import.meta.url), "utf8"));

// --- the parser ---------------------------------------------------------------
const w902 = levelsFromFeatures(fx("lj-65-07-902").features);
const w701 = levelsFromFeatures(fx("lj-60-64-701").features);
const w905 = levelsFromFeatures(fx("lj-65-07-905-1987").features);
eq([w902.length, w701.length, w905.length], [631, 34, 13], "static depth-to-water readings kept: 631 of 902's 650 (19 taken while pumping), 34 of 701's 38, 13 of 905's 1987");
eq(new Set(w902.map((r) => r.site)).size, 1, "every reading carries its site");
eq([w902[0].day, w902[0].depthFt, w902[0].approval], ["1954-02-13", 75.85, "Approved"], "the first reading, 1954, as published");
eq(w902.at(-1), { site: "USGS-295449095083401", day: "2026-10-26", time: "2026-10-26T14:15:00+00:00", depthFt: 30.51, approval: "Provisional" }, "the newest reading, with USGS's own date and approval");
eq(w905.at(-1).depthFt, -61.5, "a level above the ground is kept as USGS publishes it, a negative depth");
const base = { monitoring_location_id: "USGS-1", parameter_code: "72019", time: "2000-01-01T12:00:00+00:00", year: 2000, month: 1, day: 1, value: "10.0", unit_of_measure: "ft", qualifier: ["Static"], approval_status: "Approved" };
const one = (over) => levelsFromFeatures([{ properties: { ...base, ...over } }]).length;
eq([one({}), one({ qualifier: null }), one({ qualifier: ["Static", "Pumping"] }), one({ parameter_code: "62611" }), one({ unit_of_measure: "m" }), one({ value: "" })], [1, 0, 0, 0, 0, 0],
  "kept only as a static depth in feet: no mark, a second mark, an altitude, another unit or no value is left out");
eq(levelsFromFeatures([{ properties: { ...base, time: "2000-01-02T03:00:00+00:00", year: 2000, month: 1, day: 2 } }])[0].day, "2000-01-02", "the date is the one USGS publishes, even when the instant is still the evening before in Central time");

// --- the fetcher ----------------------------------------------------------------
const calls = [];
const realFetch = globalThis.fetch;
let answer = fx("lj-65-07-902");
globalThis.fetch = async (u) => { calls.push(new URL(String(u))); return new Response(JSON.stringify(answer), { headers: { "content-type": "application/json" } }); };
eq((await fetchGroundwater({ USGS_API_KEY: "k" }, "USGS-295449095083401")).length, 631, "the fetcher returns the parsed readings");
const u = calls[0];
eq([u.origin + u.pathname, u.searchParams.get("monitoring_location_id"), u.searchParams.get("parameter_code"), u.searchParams.get("datetime")],
  ["https://api.waterdata.usgs.gov/ogcapi/v0/collections/field-measurements/items", "USGS-295449095083401", "72019", null], "the whole record: one well, depth to water, no date limit");
await fetchGroundwater({}, "USGS-295449095083401", "2025-11-12T12:00:00.000Z");
eq(calls[1].searchParams.get("datetime"), "2025-11-12T12:00:00.000Z/..", "a re-read asks only from a date on");
eq((await fetchGroundwater({}, "USGS-300120095063601")).length, 0, "readings of another well in the answer are not filed under this one");
answer = { features: Array.from({ length: 10000 }, () => ({ properties: base })) };
eq(await fetchGroundwater({}, "USGS-1").then(() => null, (e) => e.message), "USGS field measurements for USGS-1: 10000 features, a full page", "a full page throws rather than file part of a record");
answer = { error: "x" };
eq(await fetchGroundwater({}, "USGS-1").then(() => null, (e) => e.message), "USGS field measurements for USGS-1: no feature list", "an answer with no features throws");
globalThis.fetch = realFetch;

// --- distances ----------------------------------------------------------------
eq([milesFromCrosby(29.9139, -95.1431), milesFromCrosby(30.0225, -95.1103)], [5, 8], "the dam wells are about 5 miles from Crosby, the Huffman wells about 8");

// --- the writer -----------------------------------------------------------------
const h = await createHarness();
eq(await hasGroundwater(h.env), false, "the cron sees an empty table");
const empty = await (await h.get("/water/groundwater")).text();
has(empty, "No readings in the record yet.", "an empty record says so");
await recordGroundwater(h.env, [...w902, ...w701, ...w905], "2026-12-16T09:00:00.000Z");
const raw = h.env.DB.raw;
eq(raw.prepare("SELECT COUNT(*) AS n FROM groundwater_levels").get().n, 678, "678 readings filed");
const before = raw.prepare("SELECT total_changes() AS n").get().n;
await recordGroundwater(h.env, [...w902, ...w701, ...w905], "2026-12-17T09:00:00.000Z");
eq(raw.prepare("SELECT total_changes() AS n").get().n - before, 0, "replaying the record writes no row");
await recordGroundwater(h.env, [{ ...w902[0], depthFt: 75.9 }], "2026-12-18T09:00:00.000Z");
eq(raw.prepare("SELECT depth_ft, recorded FROM groundwater_levels WHERE site = 'USGS-295449095083401' AND day = '1954-02-13'").get(), { depth_ft: 75.9, recorded: "2026-12-16T09:00:00.000Z" }, "a revised reading is updated in place");
await recordGroundwater(h.env, [w902[0]]);

// --- the page -------------------------------------------------------------------
const page = await (await h.get("/water/groundwater")).text();
has(page, "<h1>Groundwater near Lake Houston</h1>", "the heading");
has(page, "A larger depth means the water stands lower.", "the direction is said up front");
has(page, ">Well LJ-65-07-902: 196 ft deep, upper Chicot aquifer</a></h3>", "902: depth and aquifer");
has(page, "At 29.9139° N, 95.1431° W. 625 reviewed static readings from Feb 13, 1954 to Jan 31, 2024.", "902: place and reviewed span");
has(page, "Latest reviewed reading: the water stood 84.0 ft below the ground on Jan 31, 2024.", "902: the latest reviewed reading, not the provisional one");
has(page, '<tr><td>2020s</td><td class="num">11</td><td class="num">80.0</td><td class="num">84.0</td></tr>', "902: the 2020s hold only the 11 reviewed readings");
has(page, '<tr><td>1950s</td><td class="num">71</td><td class="num">75.3</td><td class="num">84.4</td></tr>', "902: the 1950s");
has(page, "Provisional readings since, not yet reviewed by USGS (6):", "902: six provisional readings, apart");
has(page, '<time datetime="2025-01-29">Jan 29, 2025</time></td><td class="num">30.6</td>', "902: the provisional 30.6 is listed as provisional");
ok(page.indexOf('<time datetime="2026-10-26">') < page.indexOf('<time datetime="2024-04-30">'), "provisional readings newest first");
has(page, "Well LJ-65-07-905 (Lake Houston Piezometer No. 2): 2,592 ft deep, Jasper aquifer", "905: its USGS name, depth and aquifer");
has(page, "Latest reviewed reading: the water stood 61.5 ft above the ground on Dec 9, 1987.", "905: above the ground, in words");
has(page, '<tr><td>1980s</td><td class="num">13</td><td class="num">68.0 above ground</td><td class="num">60.9 above ground</td></tr>', "905: above-ground depths marked, never a minus sign");
has(page, "Where the water stood above the ground, as in a flowing well, the depth is marked", "the above-ground note");
has(page, "At 30.0225° N, 95.1103° W. 34 reviewed static readings from Apr 1, 1955 to Nov 25, 2002.", "701: its span");
has(page, '<tr><td>2000s</td><td class="num">4</td><td class="num">101.1</td><td class="num">103.8</td></tr>', "701: the 2000s");
has(page, "About 5 miles from Crosby.", "the dam group's distance");
has(page, "About 8 miles from Crosby.", "the Huffman group's distance");
has(page, "No readings in the record yet.", "a well with no rows filed says so");
has(page, "USGS's data service publishes its compaction readings only since 2023 and does not say which way they run, so they are not shown.", "why the extensometer's compaction is not shown");
has(page, 'href="https://waterdata.usgs.gov/monitoring-location/USGS-295449095083401/"', "a well links to its USGS page");
lacks(page, "data-nosnippet", "the record is quotable");
const es = await (await h.get("/es/water/groundwater")).text();
has(es, "<h1>Agua subterránea cerca de Lake Houston</h1>", "Spanish heading");
has(es, ">Pozo LJ-65-07-902: 196 pies de profundidad, acuífero Chicot superior</a></h3>", "Spanish well heading");
has(es, "En 29.9139° N, 95.1431° O. 625 lecturas estáticas revisadas del 13 feb 1954 al 31 ene 2024.", "Spanish span, west as O");
has(es, '<tr><td>década de 2020</td><td class="num">11</td><td class="num">80.0</td><td class="num">84.0</td></tr>', "Spanish decade");
has(es, "el agua estaba a 61.5 pies sobre el suelo el 9 dic 1987.", "Spanish above ground");
const md = await (await h.get("/water/groundwater?format=md")).text();
has(md, "### Well LJ-65-07-902: 196 ft deep, upper Chicot aquifer", "Markdown well heading");
has(md, "| 2020s | 11 | 80.0 | 84.0 |", "Markdown decade row");
has(md, "| Jan 29, 2025 | 30.6 |", "Markdown provisional row");
has(md, "| 1980s | 13 | 68.0 above ground | 60.9 above ground |", "Markdown above-ground row");

// --- links and failure ------------------------------------------------------------
has(await (await h.get("/water")).text(), 'href="/water/groundwater"', "/water links the page");
has(await (await h.get("/es/water")).text(), 'href="/es/water/groundwater"', "/es/water links the Spanish page");
has(await (await h.get("/water?format=md")).text(), "Groundwater near Lake Houston: https://crosbynews.com/water/groundwater", "/water's Markdown links it");
has(await (await h.get("/sitemap.xml")).text(), "<loc>https://crosbynews.com/water/groundwater</loc>", "the sitemap lists it");
{
  const real = h.env.DB;
  h.env.DB = { ...real, prepare: (sql) => { if (sql.includes("groundwater_levels")) throw new Error("D1 down"); return real.prepare(sql); } };
  const quiet = console.error;
  console.error = () => {};
  eq((await h.get("/water/groundwater")).status, 502, "a D1 failure is a 502, never wells with their record missing");
  console.error = quiet;
  h.env.DB = real;
}
eq(GW_WELLS.length, 11, "eleven wells");

if (failures.length) {
  console.error(`\nGroundwater checks failed (${failures.length}):\n  ${failures.join("\n  ")}\n`);
  process.exit(1);
}
console.log("Groundwater OK — static depth to water only, reviewed readings apart from provisional ones, above-ground levels in words, replay-safe writes, the page in both languages and Markdown, a D1 failure a 502.");
process.exit(0);
