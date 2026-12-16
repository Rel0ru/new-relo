-- Outages at an upstream agency that left one of the site's feeds without its
-- usual readings: first, TCEQ's IT outage from 2026-12-02, which kept the
-- Houston-area air monitors' readings from reaching AirNow, so /air showed a
-- model's estimate. Entered by hand through scripts/seed-source-outages.mjs
-- (dry run by default), every date sourced. The cron closes an open air outage
-- on the first day AirNow answers with measured Houston readings again
-- (end_source 'observed'). Additive only, like every migration.
CREATE TABLE source_outages (
  id          TEXT NOT NULL PRIMARY KEY, -- stable key, e.g. 'tceq-2026-12'
  feed        TEXT NOT NULL,             -- the feed it affected: 'air'
  agency      TEXT NOT NULL,             -- who had the outage, e.g. 'TCEQ'
  started     TEXT NOT NULL,             -- the day the agency's own notice dates it (YYYY-MM-DD)
  start_url   TEXT NOT NULL,             -- that notice
  status_url  TEXT,                      -- the agency's page on the outage, while it lasts
  first_seen  TEXT,                      -- the first day this site's own record shows the effect
  ended       TEXT,                      -- NULL while it lasts
  end_source  TEXT,                      -- 'observed' (readings returned) or 'agency'
  end_url     TEXT,
  note        TEXT NOT NULL,             -- what each source said, and what this site observed
  recorded    TEXT NOT NULL
) WITHOUT ROWID;
