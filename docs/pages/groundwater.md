# `/water/groundwater` — groundwater near Lake Houston

How far below the ground the water stands in eleven wells the U.S. Geological
Survey measures by hand: seven beside the Lake Houston dam (about 5 miles from
Crosby) and four near Huffman (about 8 miles), 196 to 2,592 ft deep in the
Chicot, Evangeline and Jasper aquifers, some since 1954. Each well is its own
record (issue #281).

| | |
|---|---|
| **Handlers** | `loadGroundwater(env)`, `groundwaterHtml(d, lang)`, `groundwaterMarkdown(d, lang)`, `groundwaterLastmod(env)` — `src/features/groundwater.js` |
| **Route** | `PAGE_HANDLERS["/water/groundwater"]` (`src/router.js`) |
| **Spanish** | `/es/water/groundwater` |
| **Registry** | section `weather`, name "Groundwater near Lake Houston" / "Agua subterránea cerca de Lake Houston"; not in the nav |
| **Cache** | `public, max-age=3600` |
| **Linked from** | `/water` (the link row, and a line in its Markdown) |

## Content blocks

| Block | Snippet |
|---|---|
| Lede: what depth to water is, and that a larger depth means the water stands lower | quotable |
| Two groups, "Beside the Lake Houston dam" and "Near Huffman", each with its distance from Crosby (`milesFromCrosby()`, from `config.js` `LAT`/`LON`) | quotable |
| Per well (`GW_WELLS`, shallowest first): its name, USGS label where it has one ("Lake Houston Piezometer No. 2", "the Lake Houston extensometer"), depth and aquifer as heading, linked to its USGS page; coordinates and the span of its reviewed static readings; its latest reviewed reading in words; a decade table (readings, shallowest, deepest); then, where USGS has published newer provisional readings, all of them in their own table, newest first | quotable |
| About these numbers: which way depth runs, each well its own record, static readings only, reviewed vs provisional, "above ground" where it occurs, and why the extensometer's compaction is not shown; a link to `/methods#groundwater` | quotable |

## Data

- **Source:** `api.waterdata.usgs.gov` collection `field-measurements`,
  parameter `72019` ("Depth to water level, feet below land surface"), with
  the Worker's `USGS_API_KEY` (`fetchGroundwater()`, one request per well).
  USGS publishes each reading three times (also as altitudes `62610` NGVD
  1929 and `62611` NAVD 1988); only `72019` is kept.
- **Static only:** a reading is kept only when its qualifier is exactly
  `["Static"]`. On 2026-12-16 USGS marked 91 readings across the wells
  `["Above", "Pumping"]` and 3 with no qualifier, 94 of 3,557; all are left out.
- **Reviewed vs provisional:** the span, latest reading and decade tables use
  `approval = 'Approved'` only. Provisional readings are listed apart: at
  LJ-65-07-902 they run 83.80 and 83.85 ft (2024), then 30.63 ft and lower
  from 2025-01-29, a 53 ft change USGS has not reviewed.
- **Above ground:** a negative depth is water above the land surface, checked
  against USGS's own altitude for the same reading (LJ-65-07-905, 1987-08-20:
  depth −63.30 ft, altitude 117.12 ft NAVD88, land surface 53.82 ft). 905 has
  304 such readings from its early years. They render as "N above ground",
  never with a minus sign.
- **Stored:** D1 `groundwater_levels` (`migrations/0009_groundwater.sql`), one
  row per well and reading instant, with the reading's own published date.
- **Filled:** `scripts/backfill-groundwater.mjs` (dry run by default,
  `--apply`): 3,463 static readings on 2026-12-16. The cron's record step
  "groundwater" re-reads each well's last 400 days at 12:00 UTC, and every
  well's whole record while the table is empty.
- **Not shown:** the extensometer at the dam (LJ-65-07-909) also publishes
  `50012`, "Compaction, aquifer system, feet", but only 36 readings since
  2023-05-30 and with no stated sign convention, so the page says why it is
  left out. The long compaction record since 1980 is in USGS reports (Open-File
  Report 2005-1128 and later), not in this data service.

D1 failure → 502 naming "this site's groundwater record".

## Dates

The sitemap `<lastmod>` is the newest reading's instant
(`groundwaterLastmod()`), provisional ones included. No `Last-Modified`
header (see `docs/ops/search.md`).

## Tested

`scripts/test-groundwater.mjs` ("Check groundwater page" in CI) reads USGS's
real answers for LJ-65-07-902 (1954–2026), LJ-60-64-701 (1955–2002) and
LJ-65-07-905's 1987 readings (`scripts/fixtures/usgs-gw/`), with expected
values worked out separately in Python: static readings kept (631, 34, 13),
the fetcher's request and its throws, distances, replay-safe writes, the
reviewed span and decade rows, provisional readings apart, above-ground rows,
both languages, Markdown, the `/water` links, the sitemap and a 502 on D1
failure. `test-record` covers the cron step while the table is empty.
