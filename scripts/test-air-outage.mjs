// /air's outage note and record (D1 `source_outages`), against the real Worker
// and a real SQLite D1 with the migrations applied.
//
// What each check guards:
//   - the note explains a modeled number only when AirNow answered with no
//     observations and an outage is open: a 401 or a timeout is the site's own
//     problem, not the agency's, and a measured number needs no note;
//   - both languages, HTML and Markdown, carry it, dated by the agency's notice;
//   - an ended outage stays on the page as the record;
//   - a D1 failure drops the outage sections, never the page;
//   - the cron closes an open outage on the first day measured readings
//     return, and only then;
//   - re-running the seed never reopens a closed outage.
//
// Expected strings are written out by hand, not built with the code under test.

import { createHarness } from "./lib/harness.mjs";
import { closeAirOutages } from "../src/record.js";
import { seedSql } from "./seed-source-outages.mjs";

const failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
  if (!ok) failures.push(name);
};

const MODELED = (degraded) => ({
  usAqi: 41, dominant: "pm25", subIndices: { pm25: 41, ozone: 20 }, pm25: 9.9, pm10: 12, ozone: 40,
  source: "openmeteo", measured: false, time: "2026-11-10T16:00:00.000Z", degraded,
});
const MEASURED = {
  usAqi: 30, dominant: "ozone", subIndices: { ozone: 30 }, sites: { ozone: "Baytown Garth C1017" }, dominantSite: "Baytown Garth C1017",
  agency: "Texas Commission on Environmental Quality", pm25: null, pm10: null, ozone: null, source: "airnow", measured: true,
  reportingArea: "Houston-Galveston-Brazoria, TX", observed: "2026-12-21 10:00 CST", time: "2026-12-21T16:05:00.000Z",
};
const ROW = (ended) =>
  `INSERT INTO source_outages (id, feed, agency, started, start_url, status_url, first_seen, ended, end_source, end_url, note, recorded) VALUES ` +
  `('tceq-2026-12', 'air', 'TCEQ', '2026-12-02', 'https://www.texasattorneygeneral.gov/notice-x', 'https://www.tceq.texas.gov/agency/it-outage', '2026-12-01', ${ended ? `'${ended}'` : "NULL"}, ${ended ? "'observed'" : "NULL"}, NULL, 'n', '2026-12-16T00:00:00Z')`;

const page = async (h, path, md = false) => {
  const r = await h.get(path, { headers: { accept: md ? "text/markdown" : "text/html" } });
  return { status: r.status, text: await r.text() };
};
const withAqi = async (aqi, ended, opts = {}) => {
  const h = await createHarness({ mutate: (v) => { v.weather.aqi = aqi; } });
  if (ended !== undefined) h.env.DB.raw.exec(ROW(ended));
  if (opts.brokenDb) h.env.DB = { prepare() { throw new Error("D1 is down"); }, batch() { throw new Error("D1 is down"); } };
  return h;
};

const LIVE_EN = 'Since <time datetime="2026-12-02">Wednesday, Dec 2, 2026</time>, TCEQ, the state agency that runs the Houston-area monitors, has had an IT outage that it calls a cyber incident.';
const LIVE_ES = 'Desde el <time datetime="2026-12-02">miércoles, 2 de dic de 2026</time>, la TCEQ, la agencia estatal que opera los monitores del área de Houston, tiene una falla informática';
const STATUS_LINK = '<a href="https://www.tceq.texas.gov/agency/it-outage">';

console.log("\nOpen outage, AirNow with no observations:");
{
  const h = await withAqi(MODELED("AirNow returned no observations"), null);
  const en = await page(h, "/air"), es = await page(h, "/es/air"), md = await page(h, "/air", true), esMd = await page(h, "/es/air", true);
  check("/air 200", en.status, 200);
  check("/air: the note, dated by the notice", en.text.includes(LIVE_EN), true);
  check("/air: links TCEQ's outage page", en.text.includes(STATUS_LINK), true);
  check("/air: the note is marked as live status", en.text.includes('<p class="outage" data-nosnippet>'), true);
  check("/es/air: the note in Spanish", es.text.includes(LIVE_ES), true);
  check("/air Markdown: the note", md.text.includes("Since Wednesday, Dec 2, 2026, TCEQ, the state agency that runs the Houston-area monitors"), true);
  check(
    "/air Markdown: the whole note, with the outage page's address",
    md.text.split("\n").find((l) => l.startsWith("Since ")),
    "Since Wednesday, Dec 2, 2026, TCEQ, the state agency that runs the Houston-area monitors, has had an IT outage that it calls a cyber incident. TCEQ says the monitors are still collecting, but their readings are not reaching AirNow, so the number above is a model's estimate. TCEQ's page on the outage: https://www.tceq.texas.gov/agency/it-outage",
  );
  check("/es/air Markdown: the note in Spanish", esMd.text.includes("Desde el miércoles, 2 de dic de 2026, la TCEQ"), true);
  check("/air: no past-outage list while it lasts", en.text.includes("Monitor outages"), false);
  check("/air: the description no longer claims monitors measured it", en.text.includes("measured by EPA/AirNow monitors"), false);
  check("/air: the intro no longer opens with \"Measured\"", en.text.includes("<p class=\"intro\">Measured air quality"), false);
}

console.log("\nNo note when the outage does not explain the number:");
{
  const k = await page(await withAqi(MODELED("AirNow request failed: 401"), null), "/air");
  check("AirNow 401 (the site's key): no agency note", k.text.includes("TCEQ, the state agency"), false);
  const t = await page(await withAqi(MODELED("The operation was aborted due to timeout"), null), "/air");
  check("AirNow timeout: no agency note", t.text.includes("TCEQ, the state agency"), false);
  const m = await page(await withAqi(MEASURED, null), "/air");
  check("measured reading: no note", m.text.includes("TCEQ, the state agency"), false);
  const n = await page(await withAqi(MODELED("AirNow returned no observations")), "/air");
  check("no outage on record: no note", n.text.includes('class="outage"'), false);
}

console.log("\nAn ended outage stays on the page:");
{
  const h = await withAqi(MEASURED, "2026-12-21");
  const en = await page(h, "/air"), es = await page(h, "/es/air"), md = await page(h, "/air", true);
  check("/air: the record's heading", en.text.includes("<h2>Monitor outages</h2>"), true);
  check("/air: dated start to end", en.text.includes('<time datetime="2026-12-02">Dec 2, 2026</time> to <time datetime="2026-12-21">Dec 21, 2026</time>:'), true);
  check("/air: cites the notice", en.text.includes('<a href="https://www.texasattorneygeneral.gov/notice-x">'), true);
  check("/air: no live note once ended", en.text.includes("has had an IT outage"), false);
  check("/es/air: the record in Spanish", es.text.includes("<h2>Fallas de los monitores</h2>"), true);
  check("/air Markdown: the record", md.text.includes("## Monitor outages") && md.text.includes("Dec 2, 2026 to Dec 21, 2026:"), true);
}

console.log("\nA D1 failure drops only the outage sections:");
{
  const h = await withAqi(MODELED("AirNow returned no observations"), undefined, { brokenDb: true });
  const en = await page(h, "/air"), md = await page(h, "/air", true);
  check("/air still 200", en.status, 200);
  check("/air Markdown still 200", md.status, 200);
  check("/air: the number still shows", en.text.includes('<span class="aqi-num">41</span>'), true);
  check("/air: no note without the record", en.text.includes('class="outage"'), false);
}

console.log("\nThe cron closes an outage when measured readings return:");
{
  const h = await withAqi(MODELED("AirNow returned no observations"), null);
  const ended = () => h.env.DB.raw.prepare("SELECT ended, end_source FROM source_outages WHERE id = 'tceq-2026-12'").get();
  check("modeled reading: stays open", { n: await closeAirOutages(h.env, MODELED("AirNow returned no observations")), row: { ...ended() } }, { n: 0, row: { ended: null, end_source: null } });
  check("no reading: stays open", await closeAirOutages(h.env, null), 0);
  check("measured reading: closed on its own date", { n: await closeAirOutages(h.env, MEASURED), row: { ...ended() } }, { n: 1, row: { ended: "2026-12-21", end_source: "observed" } });
  check("a second measured tick changes nothing", await closeAirOutages(h.env, { ...MEASURED, observed: "2026-12-22 09:00 CST" }), 0);
  check("still dated by the first measured day", { ...ended() }, { ended: "2026-12-21", end_source: "observed" });
  h.env.DB.raw.exec(seedSql("2026-12-22T00:00:00Z"));
  check("re-running the seed keeps the end", { ...ended() }, { ended: "2026-12-21", end_source: "observed" });
  const later = await withAqi(MODELED("x"), undefined);
  later.env.DB.raw.exec(ROW(null).replace("'2026-12-02'", "'2026-12-30'"));
  check("an outage that starts after the reading stays open", await closeAirOutages(later.env, MEASURED), 0);
}

if (failures.length) {
  console.error(`\nAir outage checks failed (${failures.length}):\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log("\nall air outage checks passed");
