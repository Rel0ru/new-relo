---
paths:
  - "src/cron.js"
  - "src/record.js"
  - "src/features/**/*.js"
  - "src/mcp/history-tools.js"
  - "migrations/**"
  - "scripts/seed-burnban-periods.mjs"
  - "scripts/backfill-nws-events.mjs"
  - "scripts/backfill-rain.mjs"
  - "scripts/lib/**"
  - "scripts/fixtures/**"
---

# Data: the cache and the record

## KV holds now

- Two crons (`src/cron.js`). Every minute, `alertTick()` reads the NWS alert list,
  stores it in `alerts` and sends the push. Every 15 minutes, the full tick writes
  one key per feed. `loadWeather()` shows whichever alert list was read last.
- KV can serve a location the previous value for a minute after a write, so the
  push claims each warning in D1 (`push_sent`) and a phone it wakes reads NWS
  itself (`?now=1`).
- `load*()` cold-warms a missing or stale-shaped entry. A fetcher throws rather
  than store a partial snapshot, so an outage keeps the last good data. Every
  upstream `fetch()`
  passes `signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)` (10 s,
  `src/config.js`), so a hung upstream throws too;
  `scripts/check-fetch-timeouts.mjs` counts the calls.
- `news` is written out-of-band by a routine, because Google News blocks
  Worker IPs (`docs/ops/news-pipeline.md`).
- `sports` is fetched inside the `MaxPrepsFetcher` Durable Object, placed in
  eastern North America, because MaxPreps answers 403 to European Cloudflare
  locations and a cron can run in any (`docs/pages/sports.md`).
- PurpleAir's readings (`purpleair`) stay on the `/air` pages: never in
  `/api/*`, MCP, the feeds, a fixture or the record, and never one sensor's
  value, name or location (its licence, `docs/ops/purpleair.md`).
  `test-purpleair` compares those surfaces with and without the key.
- Keys, owners and cadence are in `.claude/skills/kv/SKILL.md`.

## D1 `crosby-record` (`env.DB`) holds everything after

- Record only what a source published or the site observed, and print the
  limits wherever the data is shown.
- `src/record.js` files each tick's observations with idempotent upserts,
  after the cache writes and isolated from them (`record.ok` on
  `/api/health`).
- `migrations/` is additive only. The deploy job applies it before the Worker
  ships, while the previous Worker is still serving.
- Pages built on D1 compute every count at request time.
- Crests are compared only with today's flood stages, and the page says so.
  Old-datum crests are never compared. A crest NOAA dates without a time
  stays a calendar date.
- USGS's annual peak flow (`gauge_peaks`) shows beside a crest only when the
  dates match. Both agencies' flows are shown, never merged.
- Another USGS station's annual peaks (`station_peaks`), retired or still
  reporting nearby, show on the gauge page as that station's own record,
  apart from the current gauge's crests, readings and flood stages (another
  spot, its own datum). A station that still reports is never called retired.
- Rain (`/rain`) is stored as USGS's raw 15-minute amounts (`rain_readings`)
  and summed at request time. `rainDay()` files the reading stamped midnight
  under the day it closes, and a day short of readings is marked incomplete,
  never shown as dry.
- TCEQ water samples (`water_samples`) are stored as the Water Quality Portal
  publishes them, units included; E. coli as a count (`#`) is never merged
  with an MPN. A day's oxygen is dropped when one activity holds several
  unlabeled values (a 24-hour deployment), so it is never set beside a single
  reading. Same-day results that differ show as a range. Cite no Texas
  standard unless verified from a TCEQ primary source. Sites TCEQ or USGS no
  longer samples (`WQ_RETIRED_STATIONS`) are loaded once by
  `scripts/backfill-retired-samples.mjs`, shown only on their waterway's gauge
  page under their own heading, and never fetched by the cron; their fecal
  coliform is a measure of its own, never merged with E. coli. USGS lake
  oxygen measured at several depths keeps only the reading nearest the
  surface (`nearSurface()`), so a bottom reading never forms a range with it.
- Groundwater (`groundwater_levels`) keeps only USGS's depth below land
  surface (`72019`), only static readings, each well its own record, never
  combined. Reviewed and provisional readings are shown apart, and a negative
  depth is shown as "above ground".
- River flood warnings are filed live from NWS's own flood products: the
  hydrologic VTEC line names the gauge's NWS LID, which the alert API does
  not carry. Before 2026-11-12 they come from the IEM archive.
- Hand-entered rows (past burn bans, upstream outages in `source_outages`)
  go through a committed script that dry-runs by default
  (`scripts/seed-burnban-periods.mjs`, `scripts/seed-source-outages.mjs`),
  and every date must be sourced. A burn ban with no dated end is
  `end_unknown = 1`, never an open row: the cron closes and opens only rows
  with `end_unknown = 0`. For an outage, the agency's own date and the day
  this site's record first shows the effect are kept apart, and the cron
  closes an open air outage on the first measured AirNow reading; a re-run
  of the seed never reopens it.
- Tables, scopes, the archive backfill and hand-entered rows:
  `docs/ops/record.md`.

## Testing against data

Tests run the real Worker against `scripts/fixtures/kv/` and a real SQLite D1
with the migrations applied (`scripts/lib/harness.mjs`, `d1-stub.mjs`).

`scripts/fixtures/nws/alerts.json` holds eleven messages as NWS sent them. Real
ones differ from tidy ones: the text is wrapped at 66 characters, a new warning
opens with a product code, a replaced alert stays on NWS's list, tests come on the
same feed, and a tornado watch is rated as severe as a tornado warning
(`mostSerious()`, `src/lib/alert-status.js`).
