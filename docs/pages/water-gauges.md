# `/water/<gauge>` — river-gauge flood history pages

One page per river gauge whose record has content of its own. All six share
one handler, so this one file describes them all.

| Path | Gauge (NWS LID) | Spanish |
|---|---|---|
| `/water/cedar-bayou-crosby` | HCDT2, Cedar Bayou near Crosby | `/es/water/cedar-bayou-crosby` |
| `/water/san-jacinto-sheldon` | SHLT2, San Jacinto River near Sheldon | `/es/water/san-jacinto-sheldon` |
| `/water/lake-houston` | HSJT2, San Jacinto River at Lake Houston | `/es/water/lake-houston` |
| `/water/east-fork-new-caney` | NCET2, East Fork San Jacinto River near New Caney | `/es/water/east-fork-new-caney` |
| `/water/luce-bayou-huffman` | HFFT2, Luce Bayou near Huffman | `/es/water/luce-bayou-huffman` |
| `/water/goose-creek-mcnair` | GMKT2, Goose Creek near McNair | `/es/water/goose-creek-mcnair` |

Luce Bayou and Goose Creek have no NOAA crests. Each page exists because of
another USGS station's annual peaks on the same water (below): a retired one
for Luce Bayou (#281), and for Goose Creek USGS's gauge at Baytown, which
still reports. GMKT2's own USGS station (08067520) began in June 2022 and has
no annual peaks. Until 2026-12-16 Goose Creek had no page, because only the
gauge's own station had been checked.

| | |
|---|---|
| **Handlers** | `loadGaugePage(env, lid, { samples })` (the route passes `samples: true`; the MCP flood-history tool does not), `gaugeHtml(d, lang)`, `gaugeMarkdown(d, lang)`, `gaugeLastmod(env, lid)` — `src/features/gauge.js` |
| **Route** | generated in `src/router.js` for every `PAGES` entry with a `gauge` field |
| **Registry** | `src/registry.js`, section `weather`, no nav or footer entry; reached from its `/water` card ("Flood history →") |
| **Cache** | `public, max-age=900` |
| **Negotiation** | `Accept: text/markdown` or `?format=md`; `Vary: Accept` |

## Content blocks

| Block | Source | Snippet |
|---|---|---|
| Lede: gauge id, how many crests NOAA lists and since when, the highest one against today's stages | D1 `gauge_crests` + `water` KV thresholds | quotable |
| Current level: stage, flood-category badge, distance to action stage, reading time. With no current reading (NWPS `obs_not_current`, as at GMKT2 from 2026-12-15 08:00 UTC, when USGS's gauge stopped sending) it says so once and gives the last reading this site recorded (`last_stage`/`last_at` of the newest `gauge_daily` row) with its time; with none recorded either, only "Reading not available right now" | `water` KV, `gauge_daily` | `data-nosnippet` |
| Flood stages defined today | `water` KV thresholds | quotable |
| Highest recorded crests (every crest on the current datum, highest first) with today's-stage comparison, NOAA flow, USGS flow, status | D1 `gauge_crests`, `gauge_peaks` | quotable |
| Crests on an older gauge datum (newest first, never compared, no "#" column: the rows are in date order, unlike the ranked table above; 2026-12-01 audit, UI-10) | D1 `gauge_crests.old_datum = 1` | quotable |
| What NOAA says happens at each level (highest first; English on `/es`, marked `lang="en"`) | D1 `gauge_meta.impacts` | quotable |
| River flood warnings for this gauge | D1 `nws_events`, `scope = 'gauge'`, `nwsli = lid` — filed live from NWS flood products since 2026-11-12, IEM archive before | quotable |
| Daily readings recorded by this site (latest 31 days) | D1 `gauge_daily` | quotable |
| Water samples (Lake Houston: TCEQ station 11212; Cedar Bayou: 11123 and 11120; Luce Bayou: 22429, on this page since 2026-12-16): latest 12 sampling days, every year on record (sampling days, days with E. coli, highest E. coli, lowest oxygen), and the limits list. Other gauges have no station and no section | D1 `water_samples` (`docs/pages/fishing.md` for the rules) | quotable |
| **Water samples at sites TCEQ (or USGS) no longer samples** (`retiredSamplesHtml()` / `retiredSamplesMarkdown()`, `WQ_RETIRED_STATIONS` in `src/features/waterquality.js`, #281). Cedar Bayou: at Crosby-Eastgate (11121, 3 days 1988–1991) and above tidal, Ramsey Rd (11108, 2 days in 1988). Luce Bayou: at FM 2100 (18671, 130 days 1999–2004) and near Huffman (13610, 63 days 1984–1999). Lake Houston: USGS's mid-lake transect sites A to F from the dam north (97–114 days each, 1983 to 2003–2017), with oxygen only from the reading nearest the surface (`nearSurface()`: the shallowest depth of the visit, kept only within 3.3 ft) and bacteria in colony-forming units marked (CFU). The heading names the agency. Each site shows its agency number, coordinates and the span it was sampled for these measures, then its last 12 sampling days and every year on record. Where a site has fecal coliform (18671, 1999–2001), it gets its own columns after E. coli. The intro says each site is a different spot from the gauge and from TCEQ's current sites, and that its results describe the water then. The limits drop the current sites' "half a year old" note and add a fecal coliform note where one is shown | D1 `water_samples`, loaded once by `scripts/backfill-retired-samples.mjs` | quotable |
| About these numbers (method notes) | computed | quotable |

A section with nothing to show is left out (impacts, old-datum crests) or says
so in a sentence (warnings, daily record). Lake Houston defines no flood
stages, so its crest table has no comparison column.


**Another station's annual peaks** (`retiredSection` in `gaugeHtml()`, and
the Markdown). A gauge in `WATER_GAUGES` may name a `retired` USGS station on
the same water, or a `nearby` one that still reports. Its annual peaks (D1
`station_peaks`) show largest flow first, with the date and the height at that
gauge, and a paragraph saying it stands at a different spot with its own
reference level, so its heights are not set against this gauge's readings or
flood stages. A year with a height but no flow is not ranked and follows the
flows, newest first. The lede says the gauge has no NOAA crests and points to
the section.

- **Luce Bayou, retired:** USGS 08071280, Luce Bayou above Lake Houston near
  Huffman, 37 peaks from water years 1985 to 2021 (the largest 33,600 cfs on
  Sep 20, 2019), under "Annual peaks at a gauge that no longer reports";
  filled once by `scripts/backfill-station-peaks.mjs`.
- **Goose Creek, nearby:** USGS 08067525, Goose Creek at Baytown, about 2
  miles downstream at Baker Road (its coordinates match TCEQ's Baker Road
  site), 38 peaks from water years 1985 to 2024 (none for 1989 or 2006),
  with heights throughout and flows since 2007; the largest is 16,300 cfs on
  Aug 27, 2017. Under "Annual peaks at USGS's gauge at Baytown". The cron's
  "nearby peaks" record step refreshes it daily at 10:00 UTC, or at once
  while it has no rows.

Goose Creek's page also shows three TCEQ sites sampled from 1982 to 1991 on
the stretch between the gauge and Baytown (IH 10, Lynchburg Road, Baker Road)
under the retired-sites section below.
## Rules the page follows

- **Comparisons use today's flood stages**, and the page says so: the stages in
  force when a crest happened may have been different. A crest is described
  against the highest stage it reached, or the lowest it fell short of.
- **Old-datum crests are never compared.** NOAA's `olddatum` flag means the
  number is on a different reference level. Cedar Bayou has 23 of these.
- **A crest NOAA dates without a time arrives as midnight UTC** and is shown as
  that calendar date, never converted to Central (which would move it back a
  day). A crest with a real time is shown in Central time. A genuine crest at
  exactly 00:00 UTC would be shown date-only; none is known.
- **Status** is NWS's crest status, from the letter NWPS sends in its
  `preliminary` field: P Preliminary, O Official, R Record (`crestStatus()`).
  The mapping is inferred: NWS's HydroBase Crest History screen offers exactly
  those three statuses and the field comes from the IHFS `crest.prelim`
  column, but no NWS document prints the letters beside the words. R sits only
  on each gauge's highest crest. An unexpected letter is shown as sent. By the
  owner's decision (2026-11-12) the page carries no note about the mapping.
- **USGS flow** is USGS's annual peak flow (D1 `gauge_peaks`, from
  `api.waterdata.usgs.gov` collection `peaks`), shown beside a crest only when
  that water year's peak falls on the crest's date: NOAA's own date for a
  date-only crest, the Central date for a timed one (`crestDay()`). The column
  appears only when at least one crest in the table has a match. At Cedar
  Bayou the two agencies' Harvey flows differ (NOAA 45,125 cfs, USGS 10,600
  cfs); both are shown, each named. A one-line note explains the column's
  dashes.
- **NOAA crest flow of 0 was stored as NULL** (unknown) by
  `recordGaugeHistory()` and shows as a dash. The two `noFlow` gauges have no
  NOAA flow column (NOAA's figure there is not a measured flow); USGS's own
  peak flows still show where USGS published them (Sheldon, 2021 onward).
- **River flood warnings: live since 2026-11-12, archive before.** The cron
  files them from NWS's own flood products (`recordRiverWarnings()`,
  `docs/ops/record.md`); earlier ones come from the IEM archive. The page
  prints only the limit, the earliest gauge warning in the record (computed),
  so a gap before it is not read as "no flooding"; where the warnings come
  from is on `/methods#water` and `/methods#history`.

## Data and failure

`loadGaugePage()` reads the `water` KV snapshot (degrading to empty like
`/water`), seven D1 queries, and one `water_samples` query per TCEQ station on
the waterway, current and retired. **No `env.DB`, or any D1 error, is a 502** naming
"the site's flood record": a page with its history silently missing would be a
wrong page.

## Dates

The sitemap `<lastmod>` is the newer of
the gauge's latest reading (`validTime`) and its newest crest. Not the
snapshot's fetch time, which moves every 15 minutes whether or not the page
did. The sitemap reads it through the handler's `lastmod(env)` hook, which
overrides registry `feeds`. No `Last-Modified` header is sent (see
`docs/ops/search.md`).

## Canonical, meta, CSP

- Canonical and hreflang from the page's own path; in `PAGE_PATHS`, so it gets
  the `Link: rel="canonical"` header and the GET/HEAD-only guard.
- Description is the registry `desc` (no live value). The `<title>` is
  `GAUGE_DOC_TITLE` in `src/features/gauge.js` plus " — crosbynews.com", for
  example "Cedar Bayou near Crosby: Flood History" and "Río San Jacinto cerca
  de Sheldon: inundaciones": at most 70 characters, so results show it whole
  with the words that tell the five gauges apart first (2026-11-30 audit,
  SEO-1; the longest had been 114). `og:title` keeps the long form,
  "<gauge>: Flood History and Current Level". `test-routes` fails any page
  title over 70 characters.
- JSON-LD: `JSONLD_SITE` plus a `BreadcrumbList` (Water Levels › gauge).
- No inline script.

## Tested

`scripts/test-gauge-pages.mjs` ("Check gauge pages" in CI) seeds production
rows and checks literal values: Harvey at Cedar Bayou is "5.59 ft above minor
flood stage", Lake Houston's Harvey crest stays on Aug 29, the old-datum crest
is never compared, impacts sort highest first, Sheldon shows no flow, Spanish
pages link Spanish pages, a D1 failure is a 502, and a newer crest dates the
page in the sitemap; Goose Creek's Baytown peaks (five real rows, two of them
height-only) render flows largest first and height-only years unranked after,
and the gauge is never called retired. `scripts/test-water-samples.mjs`
checks the samples section: hand-written portal rows render as literal table
rows in both languages and formats, a 24-hour oxygen day shows no oxygen,
same-day values show as a range, a year mixing a count with an MPN shows both,
and a `water_samples` failure is a 502. `scripts/test-retired-samples.mjs`
checks the older sites against the portal's real 1984–2004 results: the
backfill's request, fecal coliform with no unit left out, each site's number,
coordinates and span, last-sample and year rows written out by hand, fecal
coliform in its own columns only where kept, both languages and Markdown, and
none of it on `/fishing` or in the cron's fetch. For USGS it reads site A's
real answer with every depth (1,627 rows): 313 kept, one oxygen per visit
(6.8 mg/L at 1 ft on 1983-08-25, not the 0.0 at 30 ft), CFU marked, a Secchi
depth in feet, and the lake page in both languages. `scripts/test-routes.mjs` covers
the generic page contract once the page is registered.
