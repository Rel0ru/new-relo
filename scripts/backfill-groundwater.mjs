// Fill D1 `groundwater_levels` with every static depth-to-water reading USGS
// publishes for the wells on /water/groundwater (GW_WELLS in
// src/features/groundwater.js, issue #281).
//
//   node scripts/backfill-groundwater.mjs            # fetch, write the SQL, print what each well holds
//   node scripts/backfill-groundwater.mjs --apply    # ...and run it against production D1
//
// Dry run by default (.claude/rules/data.md). Uses the cron's own fetcher,
// fetchGroundwater(), so a row is what the cron files. Safe to re-run: every
// row is an upsert on (site, time), the same statement recordGroundwater()
// runs. The cron also reads every well's whole record while the table is
// empty; this script is the inspectable way to do it. Runs from a session,
// never from the Worker. USGS_API_KEY is optional (keyless requests are
// allowed at a lower rate).

import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = new URL("../src/", import.meta.url).pathname;
const { fetchGroundwater, GW_WELLS } = await import(pathToFileURL(join(SRC, "features/groundwater.js")).href);

const OUT = process.env.BACKFILL_SQL || "/tmp/backfill-groundwater.sql";
const env = { USGS_API_KEY: process.env.USGS_API_KEY || "" };
const levels = [];
for (const w of GW_WELLS) {
  const mine = await fetchGroundwater(env, w.id);
  levels.push(...mine);
  const prov = mine.filter((r) => r.approval === "Provisional").length;
  console.log(`${w.name} (${w.id}, ${w.depthFt} ft): ${mine.length} static readings, ${mine[0]?.day ?? "—"} to ${mine.at(-1)?.day ?? "—"}, ${prov} provisional`);
}
if (!levels.length) {
  console.error("USGS returned no static readings for any well; nothing written.");
  process.exit(1);
}
const q = (v) => (v == null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const now = new Date().toISOString();
const sql = levels.map(
  (r) =>
    `INSERT INTO groundwater_levels (site, time, day, depth_ft, approval, recorded) VALUES (${[r.site, r.time, r.day, r.depthFt, r.approval, now].map(q).join(", ")}) ON CONFLICT (site, time) DO UPDATE SET day = excluded.day, depth_ft = excluded.depth_ft, approval = excluded.approval WHERE day IS NOT excluded.day OR depth_ft IS NOT excluded.depth_ft OR approval IS NOT excluded.approval;`,
);
writeFileSync(OUT, sql.join("\n") + "\n");
console.log(`${levels.length} readings -> ${OUT}`);
if (process.argv.includes("--apply")) {
  execFileSync("npx", ["wrangler", "d1", "execute", "crosby-record", "--remote", "--file", OUT], { stdio: "inherit" });
} else {
  console.log("Dry run. Apply with --apply.");
}
