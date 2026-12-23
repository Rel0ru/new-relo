# `/air` — air quality

The US Air Quality Index for the area that includes Crosby, measured by the
area's monitors when they report and a model's estimate when they do not, with
a per-pollutant breakdown, health guidance, the median of nearby PurpleAir
sensors, TCEQ's AQI forecast for the next few days, and the record of outages
that left the page on the model.

| | |
|---|---|
| **Handlers** | `airHtml(weather, lang, outages, sensors)` / `airMarkdown(weather, lang, outages, sensors)` — `src/features/air.js` |
| **Route** | `PAGE_HANDLERS["/air"]` (`src/router.js`) |
| **Spanish** | `/es/air` |
| **Cache** | `public, max-age=600` |
| **Negotiation** | `Accept: text/markdown` or `?format=md`; `Vary: Accept` |
| **Nav label** | "Air Quality" / "Calidad del aire" (`m-only`, under Weather) |

## Content blocks

| Block | Source |
|---|---|
| AQI hero, colored by the EPA band (`AQI_BANDS`) | `weather.aqi.usAqi` |
| Per-pollutant sub-index cards (O₃, PM2.5, PM10), dominant flagged, each naming its monitor site | `weather.aqi.subIndices` + `aqi.sites` |
| Category health guidance (`aqiHealth`) | derived from the AQI value |
| "Nearby ozone monitor" card (`nearbyOzoneCard`) — Channelview C15, "Measured" with a `dateStamp()`, and a native `<details>` "i" expander | `weather.aqi.nearby`; **card hidden entirely when absent** |
| "Nearby air sensors" / "Sensores de aire cercanos" (`purpleAirCardHtml`/`purpleAirMd`, `src/features/purpleair.js`), `data-nosnippet`: the EPA-corrected PM2.5 median in µg/m³, its category on the AQI's PM2.5 scale (colored by `AQI_BANDS`), how many sensors and how far, that they are low-cost sensors and not the official AQI, a `dateStamp()`, then "Powered by PurpleAir" with a link and PurpleAir's disclaimer, both in English marked `lang="en"` on `/es`. Hidden when there is no reading under three hours old | KV `purpleair` (`loadPurpleAir()`) |
| "Air quality forecast" / "Pronóstico de calidad del aire" (`aqiForecastCard`/`aqiForecastMd`), `data-nosnippet`: one card per day from today on (Central time), colored by `AQI_BANDS`, with the day's category, the pollutants forecast at it when it is above Good, the number only when the agency forecast one, and any Action Day; then who issued it and when (a `<time>`), "through EPA's AirNow", and a link to TCEQ's forecast page. Shown whether the number above is measured or modeled; hidden when there is no forecast or every day has passed | `weather.aqi.forecast` |
| EPA-band "how to read the AQI" table | static |
| Evergreen Gulf Coast ozone / PM2.5 guide — ozone peaks on hot stagnant afternoons; TCEQ Ozone Action Days | static |
| Source note (`aqiSourceNote`) — names the per-pollutant monitors, or says modeled | derived |
| Outage note under the number (`airOutageNoteHtml`/`Md`), `data-nosnippet`: the agency, since when (its notice's date, in a `<time>`), what it said, a link to its page on the outage. Shown only when an air outage is open in D1 **and** AirNow answered with no observations (`airMonitorsSilent()`); a 401, a timeout or a measured reading never shows it | D1 `source_outages`, `weather.aqi.degraded` |
| "Monitor outages" / "Fallas de los monitores": each ended outage, start to end, what happened, a link to the notice that dates it | D1 `source_outages` |

## Data

**No KV key of its own and no cron write.** This page renders the AQI object that
`fetchAqi()` already folds into the `weather` cache, so `loadWeather(env)` feeds
it. It also reads D1 `source_outages` (`loadAirOutages()`): outages at the agency
behind the monitors, entered by hand with every date sourced
(`scripts/seed-source-outages.mjs`) and closed by the cron on the first day
AirNow answers with measured readings again (`docs/ops/record.md`). Like
`/fishing`'s samples, a D1 failure drops only the outage note and record, never
the page. The first row is TCEQ's IT outage, dated Dec 2, 2026 by the Attorney
General's catastrophe notice; this site's own record shows the model setting
every daily maximum from Dec 1. The dedicated URL exists to give the number a standalone page for search
("Crosby / Houston air quality") and room for the breakdown.

**Measured first, modeled as fallback.** `fetchAqi(env)` tries EPA/AirNow —
`airnowapi.org` `/aq/observation/current/ziplatlong/`, `AIRNOW_API_KEY` Worker
secret — which returns the **closest reporting monitor per pollutant**. So the
page names real TCEQ monitors (e.g. ozone from Baytown Garth, PM2.5 from Baytown
C148, ~8–15 mi). There is no monitor in Crosby itself, and the page says so.

**Why per-pollutant rather than one nearest monitor:** a single station rarely
measures everything. Channelview C15 (~8 mi) reports ozone only, so pinning to it
would hide an elevated PM2.5 reading at a Baytown monitor and understate risk.

Overall AQI is the max of the pollutant NowCast sub-indices; dominant is the one
at that max. When AirNow is unreachable, the key is unset, or the monitors report
nothing, it falls back to **Open-Meteo's modeled** US AQI for Crosby's exact
coordinates (CAMS-based, keyless), labeled "modeled" everywhere it appears.
The fallback reading carries `degraded`, AirNow's reason with its HTTP status
("AirNow request failed: 401", or "AIRNOW_API_KEY is not set"), and
`/api/health`'s `air` row reports `ok: false` with it
(`docs/endpoints/api/health.md`); until 2026-12 nothing recorded the failure
(2026-12-15 audit, DATA-8). On 2026-12-16 AirNow had no observations for
Houston-Galveston-Brazoria, only forecasts; the key was valid and nothing on
the site's side caused it
(`docs/investigations/2026-12-16-airnow-no-houston-observations.md`).
The provenance line under the number prints
AirNow's agency, area and site names through `esc()` (SEC-7).

The nearby-ozone cross-reference (`fetchNearbyOzone`) is a separate
failure-tolerant call to AirNow's **observations-by-monitoring-site** endpoint
(`/aq/data/`) — an active service, not one of the by-zip endpoints retiring in
fall 2026. It attaches only when both it and the headline AQI resolve.

**The forecast** (`fetchAqiForecast`) is TCEQ's daily category forecast for
the Houston-Galveston-Brazoria area, from AirNow's
`/aq/forecast/current/ziplatlong/` with the same key, canaried from the
deployed Worker on 2026-12-17 (the retired `/aq/forecast/latLong/` and
`/aq/forecast/zipCode/` answer 410). It is a separate failure-tolerant call,
attached as `aqi.forecast` like the ozone cross-check, and it kept arriving
while TCEQ's monitor readings did not (its IT outage, Dec 2026; the forecast
then was issued Dec 15 for Dec 16–18). `parseAqiForecast()` keeps each day's
newest issue, takes the day's highest category (1–6, `AQI_BANDS` order;
anything else is dropped), names the pollutants forecast at it, and keeps a
number only when AirNow's `aqi` is not -1. TCEQ forecasts categories only, so
the card says "It forecasts the category, not a number" when no day has one.
AirNow's `discussion` is linked only when it is an https address (for TCEQ, its
forecast page). The forecast is page content: `/api/air` and MCP do not carry
it. `scripts/test-air-forecast.mjs`.

**Nearby sensors** come from PurpleAir through the cron only (KV `purpleair`,
about hourly; a page request never calls PurpleAir). The median of the outdoor
sensors within 15 miles whose two channels agree, each 1-hour average corrected
with EPA's formula, needing at least three; method, licence, attribution and
cost are in `docs/ops/purpleair.md`. The licence keeps the readings on this
page: `/api/air`, `/api/weather`, MCP and the feeds do not carry them, and
`scripts/test-purpleair.mjs` checks that they are the same with and without
the key. A failed KV read drops only the card.

**Endpoint retirement, already handled:** the legacy
`/aq/observation/latLong/current/` endpoint retires 2026-09-30; we migrated to
the June-2026 replacement. Open-Meteo remains the fallback, so any future AirNow
change degrades gracefully and the swap stays localized to `fetchAqiAirNow()`.

On throw: `renderError`, 502.

## Canonical & sitemap

- Canonical `https://crosbynews.com/air` · Spanish `/es/air`
- `hreflangTags("/air")`
- In `PAGE_PATHS` → `Link: rel="canonical"`
- `sitemap.xml`: yes — `<lastmod>` is when the `air` or `purpleair` data last changed

## Meta

- Title and `<h1>` "Crosby, TX Air Quality" / "Calidad del aire de Crosby, TX"; description built in `airHtml`. Neither the description, the intro nor the AirNow link says the number is measured outright: each says it is measured when the monitors report and a model's estimate when they do not
- OG title/description/type/url
- JSON-LD: `JSONLD_SITE` only
- `sharedHead(lang)` (`src/seo.js`): viewport, `theme-color` `#0b3d61`, `og:site_name`, `og:locale` (`en_US` or `es_MX`, the other as `og:locale:alternate`), absolute `og:image` (`/og-image.png`, 512×512 PNG with type/width/height/alt), `twitter:card`, PNG tab icons, inline 180px PNG `apple-touch-icon`, `<link rel="manifest">`

## CSP

No inline script. The `<details>` expander on the nearby-ozone card is native
HTML, deliberately — it needs no JS and so needs no CSP hash.

## Locale

Health guidance and guide copy via `T()`; pollutant names via
`aqiDominantLabel(key, lang)`; band names via `aqiCategory(v, lang)`. Monitor
site names stay in their official English.

## Honest-labeling invariant

Measured-vs-modeled is disclosed everywhere the number appears, via
`aqiSourceTag()` (short — "Baytown Garth monitor" or "modeled") and
`aqiSourceNote()` (the full sentence listing per-pollutant monitors): this page,
`/api/air`, `/api/weather`, and the MCP tools. The homepage glance explainer
says in one sentence whether the number is measured by Houston-area monitors
or modeled, and its data-source footnote names AirNow or Open-Meteo. The
`/weather` "Sun, air and pollen" row carries only the category and number,
plus ", modeled" when the reading is not measured. The monitor names are here
and on `/methods`. The disclosure also lives on
`/about`. Unlike UV, AQI is meaningful day and night, so it is never gated.

AirNow stamps its reading in local time (`observed`, e.g. "2026-11-16 15:00
CST"). The API keeps that string as published; the page and its Markdown turn
it into an instant with `aqiObservedIso()` and print it in the site's stamp
format ("measured Nov 16, 2026, 3:00 PM CT", in a `<time>`), falling back to
the raw string for any other shape. `scripts/test-display.mjs` pins both.
