// Upstream agency outages, entered by hand into D1 `source_outages`.
//
// Each row records an outage at an agency the site reads from, dated by the
// agency's own notice, never from memory. `first_seen` is the first day this
// site's own record shows the effect, which can differ from the agency's date
// and is kept beside it rather than in its place. The cron closes an open air
// outage itself on the first day AirNow answers with measured Houston
// readings again (end_source 'observed', src/record.js closeAirOutages()).
//
//   node scripts/seed-source-outages.mjs           # print the SQL
//   node scripts/seed-source-outages.mjs --apply   # run it against production D1
//
// Safe to re-run: each row is keyed on its id. A re-run updates the sourced
// fields but never reopens a row the cron (or an earlier run) has closed: an
// end is overwritten only by a row here that states one.

import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

export const OUTAGES = [
  {
    id: "tceq-2026-12",
    feed: "air",
    agency: "TCEQ",
    started: "2026-12-02",
    start_url: "https://www.texasattorneygeneral.gov/open-government/governmental-bodies/catastrophe-notice/catastrophe-notices/texas-commission-environmental-quality-2026-12-02",
    status_url: "https://www.tceq.texas.gov/agency/it-outage",
    first_seen: "2026-12-01",
    ended: null,
    end_source: null,
    end_url: null,
    note:
      "Start: the Texas Attorney General's catastrophe notice for TCEQ, suspension starting Dec 2, 2026: TCEQ \"is currently significantly impacted by an interruption of communication facilities\" (extended Dec 9 to Dec 15). " +
      "Fox 7 Austin, Dec 3, 2026 (https://www.fox7austin.com/news/texas-commission-environmental-quality-says-its-experiencing-outage): a TCEQ post on Wednesday morning, Dec 2, said the agency had an IT outage, and TCEQ confirmed a \"cyber incident\". " +
      "Fox 7 Austin, Dec 4, 2026 (https://www.fox7austin.com/news/texas-air-quality-data-down-tceq-cyber-incident): AirNow showed dozens of Texas sites as \"No Data\"; TCEQ said \"Air monitoring stations are collecting data. Due to the IT outage, that data has not updated online. Once systems are restored, all data collected during the outage will populate.\" " +
      "TCEQ's update of Dec 14, 2026 (https://www.tceq.texas.gov/downloads/response/comment-period-extension) still describes the outage. " +
      "This site: AirNow answered with Houston-area observations at about 08:20 UTC on Dec 1, 2026 (docs/audit/2026-12-01-full-site-audit.md); from Dec 1 the modeled fallback set every day's maximum in aqi_daily (Dec 1's at 9 PM CT); on Dec 16 AirNow's reporting-area file listed only forecasts for Houston-Galveston-Brazoria (docs/investigations/2026-12-16-airnow-no-houston-observations.md).",
  },
];

const q = (v) => (v == null ? "NULL" : `'${String(v).replace(/'/g, "''")}'`);
export const seedSql = (now = new Date().toISOString()) =>
  OUTAGES.map(
    (o) =>
      `INSERT INTO source_outages (id, feed, agency, started, start_url, status_url, first_seen, ended, end_source, end_url, note, recorded) VALUES (${[o.id, o.feed, o.agency, o.started, o.start_url, o.status_url, o.first_seen, o.ended, o.end_source, o.end_url, o.note, now].map(q).join(", ")}) ` +
      `ON CONFLICT (id) DO UPDATE SET feed = excluded.feed, agency = excluded.agency, started = excluded.started, start_url = excluded.start_url, status_url = excluded.status_url, first_seen = excluded.first_seen, ` +
      `ended = COALESCE(excluded.ended, source_outages.ended), end_source = COALESCE(excluded.end_source, source_outages.end_source), end_url = COALESCE(excluded.end_url, source_outages.end_url), note = excluded.note, recorded = excluded.recorded;`,
  ).join("\n") + "\n";

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = process.env.SEED_SQL || "/tmp/seed-source-outages.sql";
  writeFileSync(out, seedSql());
  console.log(`${OUTAGES.length} outage row(s) -> ${out}`);
  if (process.argv.includes("--apply")) {
    execFileSync("npx", ["wrangler", "d1", "execute", "crosby-record", "--remote", "--file", out], { stdio: "inherit" });
  } else {
    console.log("Dry run. Apply with --apply.");
  }
}
