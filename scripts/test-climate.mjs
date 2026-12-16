// Today in Houston's weather record on /weather (issue #96, slice 1), this
// month's rain at Houston against its normal on /rain (slice 2), and both in
// MCP get_forecast and get_rainfall (slice 3).
//
// Parses ACIS's real answers for NOAA's threaded Houston record (IAHthr) as
// served 2026-12-16 (scripts/fixtures/acis/): Dec 16, Jul 4, and May 25, whose
// record high is a three-way tie, and December 1-16's daily rain with its daily
// normals. Expected values are written out by hand from those files, read
// separately with Python before this test was written.
//
// Run: node scripts/test-climate.mjs

import { readFileSync } from "node:fs";
import { parseClimate, climateDue, climateForToday, climateLines, parseMonthRain, monthRainForNow, crosbySameDays, monthRainLines, climateApi } from "../src/features/climate.js";
import { recordRain } from "../src/record.js";
import { RAIN_STATION } from "../src/features/rain.js";
import { mcpCallTool } from "../src/mcp/server.js";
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

console.log("\nparseMonthRain — ACIS's real December answer:");
const rain = fx("month-rain-2026-12-16.json");
check("through the last day ACIS has (Dec 15 and 16 are missing)", parseMonthRain("2026-12-16", rain), { from: "2026-12-01", through: "2026-12-14", observed: 2.55, normal: 1.86, days: 14 });
check("only the days before the date", parseMonthRain("2026-12-04", rain), { from: "2026-12-01", through: "2026-12-03", observed: 1.67, normal: 0.41, days: 3 });
check("a trace is a day with data, counted as 0", parseMonthRain("2026-12-12", rain), { from: "2026-12-01", through: "2026-12-11", observed: 2.35, normal: 1.47, days: 11 });
check("nothing on the 1st", parseMonthRain("2026-12-01", rain), null);
const gap = { data: rain.data.map((r) => (r[0] === "2026-12-07" ? [r[0], "M", r[2]] : r)) };
check("a missing day inside the span gives no total", parseMonthRain("2026-12-16", gap), null);
check("rows from another month are never used", parseMonthRain("2027-01-05", rain), null);
check("ACIS's error answer", parseMonthRain("2026-12-16", fx("error.json")), null);

console.log("\nthe month it describes, the dam gauge beside it, and the words:");
const m = parseMonthRain("2026-12-16", rain);
check("shown in its own month", !!monthRainForNow({ monthRain: m }, at("2026-12-31T12:00:00Z")), true);
check("not shown once the Central month turns", monthRainForNow({ monthRain: m }, at("2027-01-01T06:01:00Z")), null);
check("not shown before its month in Central time", monthRainForNow({ monthRain: m }, at("2026-12-01T05:59:00Z")), null);
const day = (d, total, incomplete = false) => ({ day: d, total, incomplete });
const three = { from: "2026-12-01", through: "2026-12-03" };
check("the dam's total over the same days, other days ignored", crosbySameDays(three, [day("2026-12-04", 9), day("2026-12-03", 0.5), day("2026-12-02", 0), day("2026-12-01", 0.25), day("2026-11-30", 9)]), 0.75);
check("a day with no readings gives no total", crosbySameDays(three, [day("2026-12-03", 0.5), day("2026-12-01", 0.25)]), null);
check("an incomplete day gives no total", crosbySameDays(three, [day("2026-12-03", 0.5), day("2026-12-02", 0, true), day("2026-12-01", 0.25)]), null);
check("across the November time change", crosbySameDays({ from: "2026-11-01", through: "2026-11-03" }, [day("2026-11-03", 0.1), day("2026-11-02", 0.2), day("2026-11-01", 0.3)]), 0.6);
check("English lines", monthRainLines(m, 2.1, "en"), {
  heading: "This month against Houston's normal",
  houston: "Houston Intercontinental Airport measured 2.55 in from December 1 to 14, against a 1991–2020 normal of 1.86 in for those days (137% of normal).",
  crosby: "This site's gauge at the Lake Houston dam measured 2.10 in over the same days.",
  note: "Two stations: Houston's airport, 18.6 miles from Crosby, and the Lake Houston dam, about 5 miles away. Rain can differ a lot over that distance; there is no 30-year normal for the dam gauge. NOAA's airport data runs a day or two behind.",
});
check("Spanish", monthRainLines(m, null, "es").houston + " " + monthRainLines(m, null, "es").crosby, "El Aeropuerto Intercontinental de Houston midió 2.55 in del 1 al 14 de diciembre, frente a una normal de 1991–2020 de 1.86 in para esos días (137% de lo normal). Al medidor de este sitio en la presa de Lake Houston le faltan lecturas de algunos de esos días, así que no se da su total.");
const first = parseMonthRain("2026-12-02", rain);
check("one day, in English", monthRainLines(first, 0, "en").houston + " " + monthRainLines(first, 0, "en").crosby, "Houston Intercontinental Airport measured 0.00 in on December 1, against a 1991–2020 normal of 0.14 in for that day (0% of normal). This site's gauge at the Lake Houston dam measured 0.00 in over the same day.");
check("climateApi", climateApi({ ...c, monthRain: m }, at("2026-12-16T12:00:00Z")).houstonMonthRain, { from: "2026-12-01", through: "2026-12-14", inches: 2.55, normalInches: 1.86, station: "Houston Intercontinental Airport (ACIS IAHthr), 1991-2020 normals" });
check("climateApi, a month old", climateApi({ ...c, monthRain: m }, at("2027-01-02T12:00:00Z")), { houstonRecord: null, houstonMonthRain: null });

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

console.log("\n/rain, against the KV fixture (Nov 1-9 at Houston: 1.23 in against 2.10) and seeded dam readings:");
const empty = await page("/rain", "text/html");
check("the section, with no dam total while readings are missing", empty.includes('<h2 id="month-normal-h">This month against Houston&#39;s normal</h2>') || empty.includes(`<h2 id="month-normal-h">This month against Houston's normal</h2>`), true);
check("Houston's line", empty.includes("Houston Intercontinental Airport measured 1.23 in from November 1 to 9, against a 1991–2020 normal of 2.10 in for those days (59% of normal)."), true);
check("the dam's line, short of readings", empty.includes("missing readings for some of those days, so no total is given for it."), true);
check("the numbers are marked nosnippet", empty.includes("<div data-nosnippet><p>Houston Intercontinental Airport measured"), true);
// Every 15 minutes from Nov 1 00:15 CDT to Nov 10 06:00 CST: 0.25 in on Nov 3,
// 0.50 in on Nov 7, and rain outside the span (Oct 31, Nov 10) that must not count.
const readings = [{ at: "2026-10-31T15:00:00.000Z", inches: 0.4 }];
for (let t = Date.parse("2026-11-01T05:15:00Z"); t <= Date.parse("2026-11-10T12:00:00Z"); t += 900e3) {
  const iso = new Date(t).toISOString();
  readings.push({ at: iso, inches: iso === "2026-11-03T15:00:00.000Z" ? 0.25 : iso === "2026-11-07T20:00:00.000Z" ? 0.5 : iso === "2026-11-10T10:00:00.000Z" ? 0.3 : 0 });
}
const seeded = await createHarness();
await recordRain(seeded.env, RAIN_STATION, readings.map((r) => ({ ...r, approval: "Provisional" })));
const full = await (await seeded.get("/rain", { headers: { accept: "text/html" } })).text();
check("the dam's total over Nov 1-9", full.includes("This site&#39;s gauge at the Lake Houston dam measured 0.75 in over the same days.") || full.includes("This site's gauge at the Lake Houston dam measured 0.75 in over the same days."), true);
const esRain = await (await seeded.get("/es/rain", { headers: { accept: "text/html" } })).text();
check("Spanish", esRain.includes("midió 1.23 in del 1 al 9 de noviembre, frente a una normal de 1991–2020 de 2.10 in para esos días (59% de lo normal).") && esRain.includes("midió 0.75 in en los mismos días."), true);
const mdRain = await (await seeded.get("/rain", { headers: { accept: "text/markdown" } })).text();
check("Markdown", mdRain.includes("## This month against Houston's normal\n\nHouston Intercontinental Airport measured 1.23 in from November 1 to 9, against a 1991–2020 normal of 2.10 in for those days (59% of normal).\n\nThis site's gauge at the Lake Houston dam measured 0.75 in over the same days."), true);
const holed = await createHarness();
await recordRain(holed.env, RAIN_STATION, readings.filter((r) => r.at !== "2026-11-04T12:00:00.000Z").map((r) => ({ ...r, approval: "Provisional" })));
check("one reading short on Nov 4: no dam total", (await (await holed.get("/rain", { headers: { accept: "text/html" } })).text()).includes("missing readings for some of those days"), true);
const lastMonth = await createHarness({ mutate: (v) => { v.climate.monthRain = { from: "2026-10-01", through: "2026-10-30", observed: 3, normal: 4, days: 30 }; } });
check("last month's numbers are not shown as this month's", (await (await lastMonth.get("/rain", { headers: { accept: "text/html" } })).text()).includes("month-normal-h"), false);

console.log("\nMCP, against the same fixture:");
const rf = await mcpCallTool("get_rainfall", {}, seeded.env);
check("get_rainfall: houstonMonthRain", rf.structuredContent.houstonMonthRain, { from: "2026-11-01", through: "2026-11-09", inches: 1.23, normalInches: 2.1, station: "Houston Intercontinental Airport (ACIS IAHthr), 1991-2020 normals" });
check("get_rainfall: its line names the other station", rf.content[0].text.includes("Houston Intercontinental Airport (a different station, 18.6 miles away): 1.23 in from 2026-11-01 to 2026-11-09, against a 1991-2020 normal of 2.10 in for those days."), true);
const fc = await mcpCallTool("get_forecast", {}, h.env);
check("get_forecast: houstonRecord", fc.structuredContent.houstonRecord, { date: "2026-11-10", normalHighF: 74.5, normalLowF: 55.1, recordHighF: 88, recordHighYears: [1986, 2005], recordLowF: 31, recordLowYears: [1957], yearsOfRecord: 134, firstYear: 1889, station: "NOAA threaded record for Houston (ACIS IAHthr): downtown from 1888, Intercontinental Airport since 1969, 18.6 miles from Crosby" });
check("get_forecast: the day's record closes the text", fc.content[0].text.endsWith("normal high 75°F, normal low 55°F (1991-2020); record high 88°F in 1986 and 2005; record low 31°F in 1957."), true);
const hourly = await mcpCallTool("get_forecast", { hours: 3 }, h.env);
check("get_forecast hourly: the record in structuredContent, not in the per-hour text", [hourly.structuredContent.houstonRecord?.recordLowF, hourly.content[0].text.includes("Houston's record")], [31, false]);

console.log(failures ? `\n${failures} climate check(s) FAILED\n` : "\nClimate OK — Houston's normals, records and month-to-date rain read from ACIS, ties named, the dam gauge only when complete, both languages, MCP.\n");
process.exit(failures ? 1 : 0);
