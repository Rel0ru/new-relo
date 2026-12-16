// Fill D1 `station_peaks` with another USGS station's annual peaks, as USGS
// publishes them (issue #281): a retired station (fixed record, read once), or
// a still-reporting one elsewhere on a gauge's water, which the cron's
// "nearby peaks" step also keeps current.
//
//   node scripts/backfill-station-peaks.mjs 08071280            # fetch, write the SQL, print each peak
//   node scripts/backfill-station-peaks.mjs 08071280 --apply    # ...and run it against production D1
//
// Dry run by default (.claude/rules/data.md). Uses the cron's own peak parser,
// fetchUsgsPeaks(), so a row is what the gauge pages already read for current
// gauges. Safe to re-run: every row is an upsert on (usgs_id, day). Only a
// station named as `retired` in WATER_GAUGES (src/features/water.js) is
// accepted, so the page that shows it exists. Runs from a session, never from
// the Worker. USGS_API_KEY is optional (USGS allows keyless requests at a lower
// rate).

import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = new URL("../src/", import.meta.url).pathname;
const { fetchUsgsPeaks, WATER_GAUGES } = await import(pathToFileURL(join(SRC, "features/water.js")).href);

const usgsId = process.argv.slice(2).find((a) => /^\d{8,15}$/.test(a));
// A retired station, or a still-reporting one elsewhere on a gauge's water
// (`nearby`, which the cron also keeps current).
const gauge = WATER_GAUGES.find((g) => (g.retired || g.nearby)?.usgsId === usgsId);
if (!usgsId || !gauge) {
  console.error(`usage: node scripts/backfill-station-peaks.mjs <usgs id> [--apply]; stations: ${WATER_GAUGES.filter((g) => g.retired || g.nearby).map((g) => (g.retired || g.nearby).usgsId).join(", ")}`);
  process.exit(2);
}
const station = gauge.retired || gauge.nearby;
const OUT = process.env.BACKFILL_SQL || "/tmp/backfill-station-peaks.sql";
const peaks = await fetchUsgsPeaks({ USGS_API_KEY: process.env.USGS_API_KEY || "" }, usgsId);
if (!peaks.length) {
  console.error(`USGS lists no peaks for ${usgsId}; nothing written.`);
  process.exit(1);
}
const q = (v) => (v == null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const now = new Date().toISOString();
const sql = peaks.map(
  (p) =>
    `INSERT INTO station_peaks (usgs_id, day, water_year, flow, stage, flow_qualifier, stage_qualifier, recorded) VALUES (${[usgsId, p.day, p.waterYear, p.flow, p.stage, p.flowQualifier, p.stageQualifier, now].map(q).join(", ")}) ON CONFLICT (usgs_id, day) DO UPDATE SET water_year = excluded.water_year, flow = excluded.flow, stage = excluded.stage, flow_qualifier = excluded.flow_qualifier, stage_qualifier = excluded.stage_qualifier;`,
);
writeFileSync(OUT, sql.join("\n") + "\n");
for (const p of [...peaks].sort((a, b) => (b.flow ?? -1) - (a.flow ?? -1)).slice(0, 5)) console.log(`${p.day}  ${p.flow ?? "—"} cfs  ${p.stage ?? "—"} ft`);
console.log(`${station.en} (USGS ${usgsId}): ${peaks.length} peaks, water years ${Math.min(...peaks.map((p) => p.waterYear))}–${Math.max(...peaks.map((p) => p.waterYear))} -> ${OUT}`);
if (process.argv.includes("--apply")) {
  execFileSync("npx", ["wrangler", "d1", "execute", "crosby-record", "--remote", "--file", OUT], { stdio: "inherit" });
} else {
  console.log("Dry run. Apply with --apply.");
}
