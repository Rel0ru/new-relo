// Fill D1 `water_samples` with the results of the sites TCEQ
// and USGS no longer sample (WQ_RETIRED_STATIONS in
// src/features/waterquality.js, issue #281): E. coli, fecal coliform,
// dissolved oxygen (USGS's nearest the surface, nearSurface()) and Secchi
// depth, as the Water Quality Portal publishes them. The cron never fetches
// these sites: their record is fixed, read once. One request per site keeps
// each answer small enough for the fetcher's 10-second timeout.
//
//   node scripts/backfill-retired-samples.mjs                      # every site: fetch, write the SQL, print what each holds
//   node scripts/backfill-retired-samples.mjs USGS-295516095080801 # one or more sites by id
//   node scripts/backfill-retired-samples.mjs ... --apply          # ...and run it against production D1
//
// Dry run by default (.claude/rules/data.md). Uses the cron's own fetcher and
// unit rules, fetchWaterSamples(), so a row is what the gauge pages already
// read. Safe to re-run: every row is an upsert on (station, activity,
// measure), the same statement recordWaterSamples() runs. Runs from a
// session, never from the Worker.

import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = new URL("../src/", import.meta.url).pathname;
const { fetchWaterSamples, WQ_RETIRED_STATIONS, ALL_MEASURES } = await import(pathToFileURL(join(SRC, "features/waterquality.js")).href);

const OUT = process.env.BACKFILL_SQL || "/tmp/backfill-retired-samples.sql";
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const sites = only.length ? WQ_RETIRED_STATIONS.filter((s) => only.includes(s.id)) : WQ_RETIRED_STATIONS;
if (only.length && sites.length !== only.length) {
  console.error(`usage: node scripts/backfill-retired-samples.mjs [site id ...] [--apply]; sites: ${WQ_RETIRED_STATIONS.map((s) => s.id).join(", ")}`);
  process.exit(2);
}
const samples = [];
for (const st of sites) samples.push(...(await fetchWaterSamples([st.id], "1960-01-01", ALL_MEASURES)));
if (!samples.length) {
  console.error("The portal returned no usable results for the retired sites; nothing written.");
  process.exit(1);
}
const q = (v) => (v == null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const now = new Date().toISOString();
const sql = samples.map(
  (s) =>
    `INSERT INTO water_samples (station, activity, day, measure, value, unit, project, recorded) VALUES (${[s.station, s.activity, s.day, s.measure, s.value, s.unit, s.project ?? null, now].map(q).join(", ")}) ON CONFLICT (station, activity, measure) DO UPDATE SET day = excluded.day, value = excluded.value, unit = excluded.unit, project = excluded.project WHERE day IS NOT excluded.day OR value IS NOT excluded.value OR unit IS NOT excluded.unit OR project IS NOT excluded.project;`,
);
writeFileSync(OUT, sql.join("\n") + "\n");
for (const st of sites) {
  const mine = samples.filter((s) => s.station === st.id);
  const days = [...new Set(mine.map((s) => s.day))].sort();
  const per = Object.fromEntries(ALL_MEASURES.map((m) => [m, mine.filter((s) => s.measure === m).length]));
  console.log(`${st.en} (${st.id}): ${mine.length} results on ${days.length} days, ${days[0] ?? "—"} to ${days.at(-1) ?? "—"}`, per);
}
console.log(`${samples.length} results -> ${OUT}`);
if (process.argv.includes("--apply")) {
  execFileSync("npx", ["wrangler", "d1", "execute", "crosby-record", "--remote", "--file", OUT], { stdio: "inherit" });
} else {
  console.log("Dry run. Apply with --apply.");
}
