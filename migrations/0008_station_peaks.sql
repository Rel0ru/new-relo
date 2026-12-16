-- Annual peaks from USGS stations that no longer report. A retired station
-- stood at a different spot from any current gauge, with its own reference
-- level, so its record is kept apart and never merged with a current gauge's
-- (issue #281). Filled once by scripts/backfill-station-peaks.mjs, which
-- dry-runs by default; the cron never writes here. Additive only, like every
-- migration.
CREATE TABLE station_peaks (
  usgs_id         TEXT    NOT NULL,  -- USGS site number of the retired station
  day             TEXT    NOT NULL,  -- peak date as USGS publishes it (YYYY-MM-DD)
  water_year      INTEGER NOT NULL,
  flow            REAL,              -- peak flow, cubic feet per second (parameter 00060)
  stage           REAL,              -- peak gauge height at that station, feet (00065), on its own datum
  flow_qualifier  TEXT,              -- USGS qualifiers as published, JSON array
  stage_qualifier TEXT,
  recorded        TEXT    NOT NULL,
  PRIMARY KEY (usgs_id, day)
) WITHOUT ROWID;
