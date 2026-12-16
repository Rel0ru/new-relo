-- Depth to groundwater in wells the U.S. Geological Survey measures by hand
-- beside the Lake Houston dam and near Huffman (issue #281): USGS parameter
-- 72019, feet below land surface, static readings only, as published. Each
-- well is its own record (its own depth and aquifer), never combined. Filled
-- once by scripts/backfill-groundwater.mjs (dry run by default) and kept
-- current by the cron's "groundwater" record step. Additive only, like every
-- migration.
CREATE TABLE groundwater_levels (
  site      TEXT NOT NULL,  -- USGS monitoring location, e.g. USGS-295449095083401
  time      TEXT NOT NULL,  -- the reading's instant as published (date-only readings are 12:00 UTC)
  day       TEXT NOT NULL,  -- the reading's date as published (YYYY-MM-DD)
  depth_ft  REAL NOT NULL,  -- depth to water below land surface, feet
  approval  TEXT,           -- 'Approved' or 'Provisional', as published
  recorded  TEXT NOT NULL,
  PRIMARY KEY (site, time)
) WITHOUT ROWID;
