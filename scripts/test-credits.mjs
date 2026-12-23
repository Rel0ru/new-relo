// Who the data belongs to, and the credit two licences ask for.
//
// Until the 2026-12-23 audit (DOC-7) /llms.txt, the agent skill, /openapi.json and
// /developers called everything on the site U.S. public domain. Open-Meteo's
// licence (CC BY 4.0) asks for a link next to its data wherever it is shown, and
// AirNow's data guidelines ask every display to call its readings preliminary;
// neither was done everywhere. Expected text is written out by hand.
//
// Run: node scripts/test-credits.mjs

import { createHarness } from "./lib/harness.mjs";
import { mcpCallTool } from "../src/mcp/server.js";

const failures = [];
const ok = (cond, what) => { if (!cond) failures.push(what); };
const LINK = 'href="https://open-meteo.com/"';
const MD = "](https://open-meteo.com/)";

const at = (measured) => createHarness({ mutate: (v) => {
  v.weather.aqi = measured
    ? { ...v.weather.aqi, usAqi: 60, measured: true, dominant: "pm25", sites: { pm25: "Clinton C403" }, dominantSite: "Clinton C403" }
    : { usAqi: 60, measured: false, source: "openmeteo", dominant: "pm25", pm25: 12, pm10: 20, ozone: 60, degraded: "AirNow request failed: 503" };
} });
const read = async (h, path, accept = "text/html") => (await h.get(path, { headers: { accept } })).text();
const tool = async (h, name) => (await mcpCallTool(name, {}, h.env)).content[0].text;

// --- modeled air quality: a link wherever the number is -------------------------------
let h = await at(false);
for (const path of ["/", "/es", "/weather", "/es/weather", "/air", "/es/air"]) {
  ok((await read(h, path)).includes(LINK), `${path}: links Open-Meteo beside its number`);
  ok((await read(h, path, "text/markdown")).includes(MD), `${path} Markdown: links Open-Meteo`);
}
for (const path of ["/api/air", "/api/weather"]) {
  const a = JSON.parse(await read(h, path)).airQuality;
  ok(a.attribution === "Air quality data by Open-Meteo.com (https://open-meteo.com/)" && a.license === "CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)", `${path}: carries the credit and the licence, got ${a.attribution} | ${a.license}`);
}
for (const [name, words] of [["get_air_quality", "Air quality data by Open-Meteo.com (https://open-meteo.com/)."], ["get_current_conditions", "Air quality (modeled by Open-Meteo, https://open-meteo.com/) US AQI 60 (Moderate)."]]) {
  ok((await tool(h, name)).includes(words), `${name}: the text an agent repeats has the link`);
}

// --- measured air quality: preliminary, and no Open-Meteo ---------------------------------
h = await at(true);
ok((await read(h, "/air")).includes("They are preliminary: the agencies that run the monitors have not reviewed them yet."), "/air: calls AirNow's readings preliminary");
ok((await read(h, "/es/air")).includes("Son preliminares: las agencias que operan los monitores aún no las han revisado."), "/es/air: the same");
ok((await tool(h, "get_air_quality")).includes("Preliminary EPA/AirNow data."), "get_air_quality: the same");
{
  const a = JSON.parse(await read(h, "/api/air")).airQuality;
  ok(!("attribution" in a) && /[Pp]reliminary/.test(a.source), "/api/air: a measured value is preliminary and is not Open-Meteo's");
  ok(!(await read(h, "/")).includes(LINK) && !(await read(h, "/weather")).includes(LINK), "/ and /weather: no Open-Meteo credit for a measured value");
}

// --- the terms agents and developers are given ------------------------------------------------
const FACTS = ["public domain", "CC BY 4.0", "https://open-meteo.com/", "CC BY-SA 4.0", "https://uvindexapi.com/", "preliminary", "Houston Health Department", "Houston TranStar", "Texas A&M Forest Service", "Crosby ISD"];
const openapi = JSON.parse(await read(h, "/openapi.json")).info;
const surfaces = {
  "/llms.txt": await read(h, "/llms.txt"),
  "the agent skill": await read(h, "/.well-known/agent-skills/crosby-weather/SKILL.md"),
  "/openapi.json": `${openapi.description} ${openapi.license.name}`,
  "/developers": (await read(h, "/developers")).replace(/&amp;/g, "&"),
};
for (const [name, text] of Object.entries(surfaces)) {
  for (const f of FACTS) ok(text.includes(f), `${name}: says ${JSON.stringify(f)}`);
  ok(!/exclusively from|[Ss]ource data is (U\.S\. government )?public domain|Public domain \(/.test(text), `${name}: does not call everything public domain`);
}
const es = await read(h, "/es/developers");
for (const f of [LINK, 'href="https://uvindexapi.com/"', "CC BY 4.0", "CC BY-SA 4.0", "preliminar"]) ok(es.includes(f), `/es/developers: has ${f}`);

if (failures.length) {
  console.error(`\nCredit checks failed (${failures.length}):`);
  for (const f of failures) console.error("  " + f);
  process.exit(1);
}
console.log("Credits OK — modeled air quality links Open-Meteo, measured air quality is preliminary, and every statement of terms names what is not public domain.");
