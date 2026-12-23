# The record (D1 `crosby-record`)

Current expected state of everything the site keeps beyond the latest snapshot.
Overwritten in place — no history; see `docs/README.md`.

The KV cache holds *now*: every 15 minutes the cron replaces each key with the
newest reading. The record is the other half. `src/record.js` files each
observation in D1, so what happened yesterday, last month and in 2017 can still
be read — and the pages built on it do not change between a crawler's visits.

| | |
|---|---|
| **Database** | D1 `crosby-record`, bound as `env.DB` (`wrangler.jsonc`) |
| **Schema** | `migrations/0002_record.sql` (plus `0001_hits.sql`, the request counts — `docs/ops/analytics.md`) |
| **Writers** | `src/record.js`, called from `recordTick()` at the end of `scheduled()` (`src/cron.js`) |
| **Backfill** | `scripts/backfill-nws-events.mjs`, run from a session |
| **Health** | the `record` object on `/api/health` |
| **Readers** | the gauge pages, `/water/<gauge>` (`src/features/gauge.js`, `docs/pages/water-gauges.md`); `/history` (`src/features/history.js`, `docs/pages/history.md`) |
| **Tests** | `scripts/test-record.mjs` ("Check the record" in CI); `scripts/test-gauge-pages.mjs` for the pages that read it |

## Rules every writer follows

- **Idempotent.** Each row has a natural key and is upserted. Recording the same
  observation twice changes nothing, so a retry or a replay is always safe.
- **Only what a source published or this site observed.** Nothing is inferred,
  smoothed or filled in. A gap in a feed is a gap in the record.
- **Never in the way.** The cron writes the record after its cache writes, each
  table in its own try/catch. A database failure cannot cost a live page its
  refresh; it shows as `record.ok: false` with the error on `/api/health`,
  which — with Workers Logs off — is the only place it would show.

## Tables

| Table | One row per | Written | Source |
|---|---|---|---|
| `nws_events` | NWS watch/warning/advisory event (its VTEC key: year, office, phenomena, significance, event number) | every tick an alert is active; every tick for new river flood products; backfill | live alerts and NWS flood products (`source = 'observed'`), IEM archive (`'iem'`) |
| `alerts` | alert *message* this site received, with the official text | every tick an alert is active | live alerts |
| `gauge_crests` | historic crest per gauge, as NOAA publishes it | daily (10:00 UTC), or at once when empty | NWPS gauge response |
| `gauge_meta` | gauge: name, USGS id, flood-impact statements | with the crests | NWPS gauge response |
| `rain_readings` | 15-minute rain amount at the Lake Houston dam station (USGS 08072000), as published (`migrations/0004_rain.sql`); `day` from `rainDay()` | every tick (last 26 h), daily at 10:00 UTC (last 35 days); backfill `scripts/backfill-rain.mjs` from 2024-10-30 | `api.waterdata.usgs.gov` collection `continuous`, primary series only (`docs/pages/rain.md`) |
| `water_samples` | TCEQ station × sampling activity × measure (`ecoli`, `oxygen`, `clarity`; `fecal` for fecal coliform at the retired sites only): value and unit as published, sample date, project (`migrations/0005_water_samples.sql`) | the retired sites (`WQ_RETIRED_STATIONS`: four TCEQ sites, 292 results 1984–2004, and six USGS Lake Houston sites, 1,539 results 1983–2017 with lake oxygen nearest the surface only) once, by `scripts/backfill-retired-samples.mjs` (dry run by default, `--apply`; the cron never fetches them); the current stations daily at 11:00 UTC, or at once when empty: the four stations' whole history (about 1 MB), replayed in one batch (one transaction, so a failed load files nothing and is retried next tick); a row is written only when new or revised | Water Quality Portal `waterqualitydata.us/data/Result/search`, profile `resultPhysChem`, no key (`fetchWaterSamples()`; throws unless the parsed row count equals the `Total-Result-Count` header). Rows that are not the measure (E. coli in hours, unitless oxygen counts) and a day's oxygen made ambiguous by a 24-hour deployment are not stored (`docs/pages/fishing.md`). A result TCEQ later withdraws is not deleted |
| `gauge_peaks` | gauge × USGS annual-peak date: peak flow and gauge height with USGS's qualifiers (`migrations/0003_gauge_peaks.sql`) | daily (10:00 UTC), or at once when empty; replayed in full | `api.waterdata.usgs.gov` collection `peaks` (`fetchUsgsPeaks()`, `USGS_API_KEY`); a peak dated only to the month is skipped |
| `station_peaks` | another USGS station × annual-peak date: peak flow and gauge height on that station's own datum, with qualifiers (`migrations/0008_station_peaks.sql`, #281): a retired station, or a still-reporting one elsewhere on a gauge's water | a retired station once, by `scripts/backfill-station-peaks.mjs <usgs id>` (dry run by default, `--apply` to write); a nearby station also by the cron's "nearby peaks" step, daily at 10:00 UTC or at once while it has no rows | `api.waterdata.usgs.gov` collection `peaks` through the cron's `fetchUsgsPeaks()`; only a station named `retired` or `nearby` in `WATER_GAUGES`. Now: USGS 08071280, Luce Bayou above Lake Houston near Huffman (retired), 37 peaks 1985–2021, on `/water/luce-bayou-huffman`; USGS 08067525, Goose Creek at Baytown (nearby), 38 peaks 1985–2024, on `/water/goose-creek-mcnair` |
| `groundwater_levels` | USGS well × reading instant: depth to water below land surface (parameter `72019`), static readings only, with the reading's published date and approval (`migrations/0009_groundwater.sql`, #281) | the cron's "groundwater" step at 12:00 UTC re-reads each well's last 400 days, or every well's whole record while the table is empty; backfill `scripts/backfill-groundwater.mjs` (dry run by default, `--apply`), 3,463 readings 1954–2026 | `api.waterdata.usgs.gov` collection `field-measurements` through `fetchGroundwater()`; the eleven wells in `GW_WELLS`, shown on `/water/groundwater` (`docs/pages/groundwater.md`) |
| `gauge_daily` | gauge × Central day: max (and when), min, latest, highest flood category, distinct readings | every tick | the `water` snapshot |
| `pollen_daily` | HHD count date | when a count is fetched, and hourly from the cache; backfill `scripts/backfill-pollen.mjs` for days the cron missed | the `pollen` snapshot; HHD's count pages for a backfill |
| `aqi_daily` | Central day: highest index seen, its time and pollutant, measured vs modeled | every tick | the `weather` snapshot's `aqi` |
| `burnban_periods` | burn ban: start day, end day, where each date came from | on each burn-ban refresh, and hourly from the cache | the `burnban` snapshot |
| `push_sent` | warning a push notification has gone out for: `pushEventKey()` and when (`migrations/0011_push_sent.sql`). Not a record to show: it stops two overlapping alert checks from waking everyone twice. Nothing about a subscriber | `claimPush()` (`src/push.js`), by the first check to see the warning | the NWS alert list |
| `source_outages` | outage at an agency the site reads from: the feed it affected, the start dated by the agency's own notice, its page on the outage, the first day this site's record shows the effect, the end and where it came from (`migrations/0010_source_outages.sql`) | by hand, `scripts/seed-source-outages.mjs` (dry run by default, `--apply`); the cron's "air outages" step closes an open air outage on the first day AirNow answers with measured readings again | the agency's notices; this site's own observation for an end (`end_source = 'observed'`) |

### `aqi_daily`: modeled rows before 2026-12-19

Until the fix for the 2026-12-19 audit's DATA-11, a modeled reading
(Open-Meteo, `measured = 0`) was filed by a Central wall-clock time read as
UTC, so each modeled row covers 6 AM to 6 AM Central (5 AM to 5 AM in CDT),
not the calendar day. At the audit that was 19 rows, 2026-11-23 and every
day from 2026-12-01 to 2026-12-18; the row for the Central day the fix
deployed also holds readings filed the old way until the deploy. In five of them the maximum is a reading from the next
morning (`max_at` on the following date): Dec 4, 7, 8, 9 and 15. Their
`max_at` is a zone-less Central time ("2026-12-16T05:00"); later modeled rows
carry an ISO instant ("2026-12-16T11:00:00Z"), and measured rows AirNow's own
local stamp ("2026-11-10 22:00 CST"). Open-Meteo's readings are not kept, so
these rows cannot be re-derived; a page that shows them must state the
window. Measured rows were always filed by AirNow's own local date.

### `nws_events.expires`: what ends an event

The event's own end, until a message ends it sooner: a cancellation (`CAN`), an
expiration (`EXP`) or, since 2026-12-23, a replacement by a stronger alert
(`UPG`) ends it when that message was sent (audit DATA-15). No row on that day
came from an `UPG`, so nothing needed correcting.

### `nws_events.scope` — how an event covered Crosby

| Scope | Meaning | From |
|---|---|---|
| `point` | the warning's polygon contained Crosby's coordinates (tornado, severe thunderstorm, flash flood, areal flood) | live: the alert reached us through a point query. Archive: IEM `sbw_by_point` |
| `zone` | issued for forecast zone TXZ213, which contains Crosby (tropical, winter, heat, fire weather, fog) | live: the alert's UGC list. Archive: IEM `vtec_events_byugc` |
| `county` | issued for Harris County as a whole (tornado and severe-thunderstorm watches) | same, UGC `TXC201` |
| `gauge` | a river flood warning for a forecast point this site tracks (`nwsli`, the NWS LID) | live since 2026-11-12: `recordRiverWarnings()` reads HGX's FLW/FLS products from `api.weather.gov/products` and pairs each VTEC line with the hydrologic VTEC line after it (`/SHLT2.1.ER.…/`), which names the point — the alert API carries no point. Archive: IEM county list, `hvtec_nwsli` |

**Limits to state wherever these are shown:**

- Polygon warnings are recorded from **2007-10-01**, the day storm-based
  warnings became the official warned area. IEM holds earlier polygons, but
  before that date a warning legally covered the whole county, so "the polygon
  included Crosby" says nothing about who was warned.
- Zone products are "issued for TXZ213", and **the zone has been redrawn** (its
  current definition, "Inland Harris", took effect 2026-04-16). An older entry
  covers whatever TXZ213 covered then; coastal flood products in the record
  through 2018 show it once took in shoreline it no longer does.
- County-coded *polygon* warnings are deliberately not taken from the county
  list: most were for some other part of a very large county.
- An event number is unique within the year the event was **issued**. A
  continuation that arrives after New Year is filed under the year that already
  holds the event (`eventYear()`), not the year the message was sent.
- A cancellation or expiration ends an event when that message was sent,
  whatever end time earlier messages stated.
- `issued` is when NWS sent the product that issued the event, or when the
  event began if that is earlier (an event first seen midway). The VTEC line's
  first time is when the event *begins*, which for a watch or a river flood
  forecast is hours or days later; it was filed as `issued` until 2026-12-22,
  so 25 of the 51 river flood warnings carried the wrong day and one "ended"
  the day before it was "issued" (2026-12-22 audit, DATA-12). The archive's
  issue time is the stamp in IEM's `product_id` (`issuedOf()` in
  `scripts/backfill-nws-events.mjs`).
- A tick files only what is active at that moment. Once an hour the cron also
  reads NWS's list of the last seven days for Crosby's point and files the
  messages no tick saw, cancellations included (`recordMissedAlerts()`); their
  `first_seen` and `last_seen` are the time they were filed. Before 2026-12-22
  an alert that lasted under 15 minutes could be missed: Dense Fog Advisory 28
  of 2026 was, and came from the archive (audit DATA-13).
- River flood warnings: products read are remembered in KV `river_products`
  (`{ seen: [product ids], tries: {id: n}, at }`, last 300) and marked read
  only after their rows are written, so a failed tick is retried. At most 20
  products per tick. Each product stands alone: one NWS lists but no longer has
  (404/410) is marked read at once; any other failure is retried for 3 ticks
  and then given up; either way the products behind it are still filed, and
  the tick reports the failure. A
  warning that also reaches the site as an alert keeps `scope = 'gauge'` and its
  `nwsli` (the alert writer never touches scope). Only FL.W for the six tracked
  gauges is filed. Failure shows as `record.ok: false` ("river warnings: …").

### `gauge_daily`

Days are **Central days of the reading's own time**, not UTC days and not the
time we fetched. `readings` counts distinct reading times, so re-recording the
same reading on every tick until the gauge reports again adds nothing. An
out-of-order older reading can raise the day's max or lower its min but never
becomes "latest". `max_rank` is the highest NWS flood category that day: 0 none,
1 action, 2 minor, 3 moderate, 4 major. Flow is in thousand cubic feet per
second, as NWPS reports it in the live reading; crest flow is in cubic feet per
second, as NWPS publishes crests.

### `source_outages`

One row per outage at an agency the site reads from, shown on the page of the
feed it affected. The first is TCEQ's IT outage, which kept the Houston-area
air monitors' readings from reaching AirNow: `started` is Dec 2, 2026, the
start of the Texas Attorney General's catastrophe notice for TCEQ
(`start_url`), and `first_seen` is Dec 1, the first day the modeled fallback
set the daily maximum in `aqi_daily`; the two are kept apart rather than one
standing in for the other. `note` quotes each source: the notice, TCEQ's
statement that the monitors kept collecting, its Dec 14 update.

An open air outage (`ended IS NULL`) explains `/air`'s modeled number. The
cron's "air outages" step (`closeAirOutages()`, `src/record.js`) closes it on
the first measured AirNow reading, dated by that reading's own local date,
with `end_source = 'observed'`; only open rows are touched, and never one
starting after that date. A re-run of the seed updates the sourced fields
but never reopens a closed row (`COALESCE` on the end columns). A second
outage at the same agency is a new row with its own id.

### `burnban_periods`

An active ban opens one period, dated by the Forest Service's own start date
when it gives one (`start_source = 'tfs'`), otherwise by the day this site first saw it
(`'observed'`). "No ban" closes whichever period is open on the day first seen
lifted (`end_source = 'observed'`), accurate to the 15-minute refresh. Rows
entered by hand (`scripts/seed-burnban-periods.mjs`) use `start_source =
'order'` with the Commissioners Court record (Legistar) in `url`. Before 2021
they use `start_source = 'fmo'` with the Harris County Fire Marshal's Office
release in `url`, or `start_source = 'news'` with "Start as reported by Outlet
(url)" in `note`. They end with either `end_source = 'order'` and the
terminating court record in `end_url`, or `end_source = 'news'` and the
reporting outlet and link in `note`, or `end_source = 'fmo'` and the Fire
Marshal's Office announcement in `end_url`. The court's online records hold
no vote ending the 2024, 2025 or 2026 ban; the Fire Marshal's Office lifted
the 2005 and February 2009 bans itself. The 2026 row was opened by the cron
and closed by the seed script, because the Forest Service map still listed
a ban a day after the Fire Marshal's Office lifted it. A hand-closed row
stays closed: the cron's insert does nothing on an existing start date, and
its close touches only open rows.
Every hand-entered row has `ended` set, or `end_unknown = 1` when no source
dates its end (with `ended_by`, the latest day a source allows, when one
bounds it; migration 0007). The cron closes and opens only rows with
`end_unknown = 0`, so an unknown end is never mistaken for an open ban. When the Fire Marshal's Office announces a lift before the Forest Service
map shows it (`liftedBy`, `docs/pages/burnban.md`), the period closes on the
office's day with `end_source = 'fmo'` and `end_url` its homepage.

## Backfill

```bash
node scripts/backfill-nws-events.mjs            # fetch, write SQL, print a summary by type
node scripts/backfill-nws-events.mjs --apply    # …and run it against production D1
```

Fetches three IEM queries (polygons by point, events by zone, events by county),
keeps what each scope allows (table above), and upserts. Safe to re-run: a row
the Worker has since observed keeps `source = 'observed'`. It runs from a
session, never from the Worker — nothing the live site serves depends on IEM
being reachable. Credit on any page that shows this data: Iowa Environmental
Mesonet, Iowa State University.

```bash
node scripts/backfill-pollen.mjs 2026-12-03 2026-12-15            # walk HHD's index, parse each day, write SQL, print each row
node scripts/backfill-pollen.mjs 2026-12-03 2026-12-15 --apply    # …and run it against production D1
```

Fills `pollen_daily` for weekdays the cron missed, from the count pages HHD
links (never a constructed URL), through the cron's own `pickPollenCount()` and
`recordPollen()`; a slug date must match the page's `<title>` or the day is
skipped. Safe to re-run: the row is the same upsert on `day`. Used once, for
Dec 3–15, 2026 (`docs/pages/pollen.md`).

Gauge crests need no backfill script: they arrive in the NWPS response the cron
already fetches, and the cron seeds them on its first tick.

## Reading it

```bash
npx wrangler d1 execute crosby-record --remote --command \
  "SELECT name, COUNT(*) FROM nws_events WHERE scope = 'point' GROUP BY name"
```
