# `GET /api/water`

The same KV data behind `/water`, as public JSON.

Shared contract: `docs/endpoints/api/README.md`.

| | |
|---|---|
| **Builder** | `apiWater(data)` (`src/features/water.js`) |
| **Loader** | `loadWater(env)` → `water` KV |
| **Cache** | `public, max-age=300` |

## Response

Per-gauge `id`, `name`, `usgsId`, observed stage (ft) and flow (cfs; `null` at HSJT2 and SHLT2, where USGS measures no flow it could stand for — see `docs/pages/water.md`), NWPS `category` (one of `no_flooding`, `action`, `minor`, `moderate`, `major`, `not_defined`, or `unknown`: any other NWPS value, such as `obs_not_current` for a gauge with no current reading, GMKT2 since 2026-12-15, is sent as `unknown`, so the body always matches `/openapi.json`; 2026-12-19 audit, API-6), the NWS `thresholds` object, and `officialUrl`. Reading and thresholds share one gauge datum, so they are directly comparable.

## Page

`docs/pages/water.md` documents the data source, refresh cadence, and failure
mode in full — this endpoint renders exactly the same snapshot.
