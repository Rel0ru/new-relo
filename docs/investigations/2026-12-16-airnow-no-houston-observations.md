# AirNow has no Houston-area observations — 2026-12-16

Why `/air` showed Open-Meteo's modeled index on 2026-12-16, and why
`/api/health` reports `air: ok: false` (2026-12-15 audit, DATA-8). Dated;
not edited after the fact.

## Finding

**At 03:08–03:12 UTC on 2026-12-16, AirNow had no current observations for
Houston-Galveston-Brazoria.** The cause was upstream of AirNow's API, not the
site's code or its key, and nothing on the site's side could fix it. The
modeled fallback worked as designed, and the health row said so. This is one
snapshot. D1 says the fallback set at least one reading's daily maximum on
every day since 2026-12-01, which is consistent with it but does not prove that
AirNow had nothing all day on each of those days.

## Evidence

All times UTC, 2026-12-16.

- **03:00 tick**, the first after #357 (which records AirNow's failure):
  `/api/health` `air` reads `ok: false`, "AirNow is unavailable (AirNow
  returned no observations); showing Open-Meteo's modeled AQI instead".
- **03:08–03:10, a temporary canary on the deployed Worker**
  (`/debug-airnow-canary`, deployed with `npx wrangler deploy`, removed and
  `main` redeployed at 03:11, as `CLAUDE.md` describes). It used the Worker's
  own `AIRNOW_API_KEY` (set, 36 characters) and never returned the key. Three
  samples:
  - `/aq/observation/current/ziplatlong/` by latitude/longitude at distance 50
    and 100, and by `zipCode=77532`: HTTP 200 with
    `{"WebServiceError":[{"Message":"There are no observations available for
    the requested latitude/longitude: No observations were found for all
    monitors within 50 miles."}]}` (the ZIP form says "zip code"). Two of the
    nine calls timed out at 10 s and one answered 502.
  - The key is accepted. `ziplatlong` answered the Worker's key with a 200 and
    a "no observations" message, where the audit's dummy key got 401 "Invalid
    API key". The retired `/aq/observation/latLong/current/` and
    `/aq/observation/zipCode/current/` answered 410, "This web service has
    been retired as of October 1, 2026"; the site already uses the
    replacement.
  - `/aq/data/`, ozone and PM2.5, bounding box `-95.25,29.68,-94.95,29.90`,
    the last three hours: HTTP 200, zero rows.
- **03:12, AirNow's public reporting-area file**
  (`files.airnowtech.org/airnow/today/reportingarea.dat`, no key). For
  Houston-Galveston-Brazoria it lists 12 rows, all forecasts (`F`), with no
  observed (`O`) or yesterday (`Y`) row. Beaumont-Port Arthur, Dallas-Fort
  Worth, San Antonio, Corpus Christi and El Paso look the same. Austin,
  Amarillo and Big Bend do have observed rows (21:00 CST).
- **D1 `aqi_daily.measured`** has been 0 on every day since 2026-12-01
  (audit): the fallback set the day's maximum at least once each day. The AQI
  code has not changed since #292 (2026-11-16), and AirNow answered through
  2026-11-30.

## What it means for the site

- `/air`, `/`, `/weather` and MCP `get_air_quality` label the number
  "modeled" and name Open-Meteo, which is true. The "nearest monitor" card
  stays hidden while `/aq/data/` has no Channelview row.
- `/api/health` `air` reads `ok: false` with AirNow's reason whenever a tick
  finds no observations. It returns to `ok: true` on the first tick AirNow answers with
  observations. No change on the site's side is needed then.
- Not tried: contacting AirNow (`dmc@airnowtech.org`) or TCEQ. That is the
  owner's call. AirNow's home page lists only a maintenance window on
  2026-12-17 and says nothing about Texas.
