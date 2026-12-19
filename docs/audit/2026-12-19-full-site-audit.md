# Full site audit — 2026-12-19

A full audit of crosbynews.com and this repository, four days after the
2026-12-15 audit (`2026-12-15-full-site-audit.md`). It re-checks that
audit's 17 findings live (fixed in #350–#359), reviews the code no audit has
seen (#360–#381: sports from MaxPreps through a Durable Object, PurpleAir,
TCEQ's AQI forecast, the TCEQ outage record, groundwater, the Luce Bayou and
Goose Creek gauge pages, retired water-sample sites, the Morgans Point tide,
the SPC severe outlook, Houston's climate record and month-to-date rain), and
audits the site again from scratch: every page in both languages and both
forms, every other route, the MCP server, every new feed against its
upstream, KV and D1, escaping, browser rendering and accessibility, the
Cloudflare zone, DNS and certificates, CI and GitHub, and the docs.

Started Saturday 2026-12-19 03:40 UTC (Friday 9:40 PM CST). Branch
`claude-code/elegant-edison-8pkev4`, from `main` at `d2ac222` (#381).

## Rules of engagement

- The audit itself changed nothing in production: no deploy, no canary
  route, no KV or D1 write, no zone setting, no GitHub write. The fixes
  follow in the same pull request as this file, as `CLAUDE.md` asks ("An
  audit's non-critical findings share one PR"), and are verified live after
  the merge deploys them.
- Every request to crosbynews.com sent the bot User-Agent from `CLAUDE.md`,
  except one comparison with a browser User-Agent (noted where it happened).
  The axe pass blocked service workers.
- D1 was read with `SELECT` only; KV with `list` and `get --remote`; the
  Cloudflare API and GraphQL with reads only; GitHub with `GET` only. No
  `POST` was sent to `/api/push/*` or `/api/news/*`.
- Upstreams were fetched from the container for comparison. Those that block
  containers were not needed: every new feed's upstream answered.
- The repository is public, so a security note names the location and the
  fix, not a working exploit.
- IDs continue the earlier audits' numbering by area (highest so far: API-5,
  CI-10, DATA-10, DOC-4, LIVE-6, PERF-1, SEC-8, SEO-3, UI-13).

## Summary

**No high-severity finding.** All 49 local checks pass (the three browser
tests included, 68 pages), the dry-run build passes, all 68 sitemap pages and
38 other routes answer correctly in both languages and both forms, the Worker
has logged zero errors in 45,228 invocations since Dec 15, the Nu checker and
axe report nothing, and every new feed matches its upstream exactly: NOAA's
tide predictions, SPC's outlook polygons, ACIS's record and normals for
Houston, TCEQ's forecast table, USGS's groundwater readings and MaxPreps'
results. The 17 fixes of 2026-12-15 hold: 14 seen live, 3 read in the code.

Five new findings: 2 medium, 3 low.

### Index

| ID | Sev. | Finding |
|---|---|---|
| API-6 | Medium | Since Dec 15, `/api/water` and MCP `get_river_levels` give Goose Creek's category as NWPS's raw `obs_not_current`, outside the enum `/openapi.json` publishes and the six values the tool description lists; `/api/water` fails its own schema |
| DATA-11 | Medium | `recordAqi()` reads Open-Meteo's Central wall-clock time as UTC, so each modeled reading from midnight to 6 AM Central is filed under the day before: since Nov 23 every modeled `aqi_daily` row spans 6 AM to 6 AM, and 5 of 19 carry the next morning's maximum |
| LIVE-7 | Low | EPA's hourly UV product answered 404 from about 6:15 PM Central on Dec 18, but `uvNightlyGap()` excuses the 404 only from midnight to 4 AM, so `/api/health` reports `uv: ok: false` every evening for a scheduled gap |
| LIVE-8 | Low | The MCP usage roll-up spends two KV operations per shard with no cap (about 100 a tick at today's ~6,000 calls a day), ahead of the health write, inside a tick limited to 1,000 |
| DOC-5 | Low | `docs/ops/anthropic-directory.md` expects 16 MCP tools (17 are live); `docs/README.md` and `.github/dependabot.yml` say `wrangler.jsonc` declares no `assets`; the zone docs do not list the two Cloudflare Tunnel hostnames on the zone |

## The 17 fixes of 2026-12-15, re-checked

| ID | Live evidence today | Holds |
|---|---|---|
| DATA-7 | `/api/pollen` and MCP `get_pollen`: `countDate` 2026-12-17, the newest count HHD's index lists at 03:47 UTC (Friday's count is not published); `pollen_daily` has every weekday Dec 10–17 | Yes |
| CI-8 | Actions run: News fallback, Pollen watch, scheduled CodeQL and both CI/Deploy runs of #380 and #381 succeeded | Yes |
| CI-7 | `pollen-watch.yml` files with `GH_TOKEN` (`.claude/rules/ci.md`); no Pollen watch issue was due in the window | As specified |
| DATA-8 | `/api/health` `air: ok: false`, "AirNow is unavailable (AirNow returned no observations); showing Open-Meteo's modeled AQI instead"; `source_outages` holds the TCEQ outage, open | Yes |
| SEC-7 | The fuzz below put a closing script tag into every KV string and every page-facing D1 text column: no unescaped hit outside the site's own gauge constants | Yes |
| UI-11 | The Markdown of `/`, `/es`, `/weather`, `/es/weather` names uvindexapi.com, the source tonight | Yes |
| DATA-10 | All 17 `/news` headlines are about Crosby or its neighbours | Yes |
| SEC-8 | Zone Page Shield `enabled: false`; no `content-security-policy-report-only` for the bot or a browser User-Agent | Yes |
| UI-12 | The current tab is inside the tab row on `/alerts`, `/uv`, `/rain` and their Spanish pages at 320, 360, 375 and 390 px (24 of 24) | Yes |
| SEC-6 | `pushSevereAlerts()` reads subscriptions 100 to a bulk get and caps prunes at 100; `sendPush()` has a 10 s timeout | As specified |
| LIVE-6 | `scripts/check-fetch-timeouts.mjs` passes | Yes |
| DATA-9 | `/fishing` names the 1 ft sensor at Jack's Ditch | Yes |
| UI-13 | `/sw.js` composes Spanish notifications that open `/es/alerts` for a Spanish opt-in | As specified |
| CI-9 | `npm audit`: 0 vulnerabilities (wrangler 4.173.1) | Yes |
| CI-10 | "Browser tests" passed on #381's PR and merge | Yes |
| DOC-3 | `cron.js` header gives calendar "about every three hours" | Yes |
| DOC-4 | Required checks: classic protection's "Syntax check", "Build check (dry-run)", "CodeQL" plus the ruleset's two "Analyze" jobs, the five `CLAUDE.md` names | Yes |

## Findings

Same scheme as the earlier audits:

- **High**: the site publishes something false, stale or unsafe for long
  enough to matter, a security hole, or something that stops the site from
  being fixed.
- **Medium**: a real defect a visitor, agent or crawler meets, or a gap that
  hides one.
- **Low**: polish, drift, hygiene.

### API-6 (Medium): Goose Creek's category is outside the published contract

- **Evidence.** NWPS has had no current observation for GMKT2 since USGS's
  gauge 08067520 stopped sending (its last reading: 15.35 ft at 2026-12-15
  08:00 UTC, read from USGS today). NWPS answers `floodCategory:
  "obs_not_current"`, stage -999. `fetchWaterFull()` stores
  `obs.floodCategory` as given (`src/features/water.js:142`) and `apiWater()`
  passes it through (`:389`). `/api/water` today: `gauges[4].category =
  "obs_not_current"`. Ajv against `/openapi.json`'s `Gauge` schema: "must be
  equal to one of the allowed values" (`no_flooding`, `action`, `minor`,
  `moderate`, `major`, `not_defined`, `unknown`). MCP `get_river_levels`
  returns the same value; its description lists "no_flooding, action, minor,
  moderate, major, or not_defined".
- **What is right.** The pages already handle it (#370, #371): `/water` and
  the gauge page say "Unavailable" / "Reading not available right now" and
  give the last reading this site recorded; MCP's text summary says
  "Unavailable". Only the machine-readable field breaks the contract.
- **Why it matters.** A client that validates `/api/water` against the
  published schema rejects the whole response, and an agent told the
  category is one of six values meets a seventh. Any NWPS category the site
  does not know would leak the same way.
- **Fix.** Publish only the documented values: in `apiWater()` (used by both
  `/api/water` and MCP), a category outside the known set becomes
  `"unknown"`, which the schema already has; say in the schema and the tool
  description that `unknown` means NWPS has no current reading. Pin it in a
  test with a gauge carrying `obs_not_current`. Update
  `docs/endpoints/api/water.md`.

### DATA-11 (Medium): modeled AQI readings are filed six hours late

- **Evidence.** `fetchAqiOpenMeteo()` asks Open-Meteo for
  `timezone=America/Chicago` (`src/features/air.js:557`), so `aqi.time` is a
  Central wall-clock time with no zone: KV `weather.aqi.time` at 03:45 UTC
  was `"2026-12-18T21:00"`, 9 PM CST. `recordAqi()` files the reading under
  `ctDay(a.time)` (`src/record.js:452`), and `ctDay()` passes the string to
  `new Date()`, which reads a zone-less date-time as UTC in Workers. Run with
  `TZ=UTC`: `ctDay("2026-12-16T05:00")` is `2026-12-15`, so 5 AM on Dec 16
  goes to Dec 15. Readings from 00:00 to 05:59 CST (to 04:59 CDT) land on
  the day before.
- **In the record.** 19 `aqi_daily` rows are modeled (`measured = 0`):
  Nov 23, and every day from Dec 1 to Dec 18, through TCEQ's outage. Each
  spans 6 AM to 6 AM Central. In 5 of them the day's
  maximum is a reading from the next morning: Dec 4 (`max_at`
  2026-12-05T02:00), Dec 7, Dec 8, Dec 9 (76, tied with Dec 10 for the highest
  of the outage) and Dec 15. `max_at` is also stored in two formats: AirNow's local
  `"2026-11-10 22:00 CST"` for measured rows, a zone-less Central time for
  modeled rows.
- **Why it matters.** `aqi_daily` is the record, kept to be shown later; no
  page reads it yet, so no visitor has seen a wrong number. The raw readings
  are not kept, so the 19 rows cannot be re-derived. Measured (AirNow) rows
  are filed correctly: they use AirNow's own local date.
- **Fix.** Read Open-Meteo's time as Central wall-clock time
  (`centralInstant()`), store `max_at` for modeled rows as an ISO instant,
  and file the day from that instant. Pin it in a test with readings at
  00:30 and 05:00 Central. Record the limit of the 19 existing rows in
  `docs/ops/record.md`: their window, and which five maxima come from the
  next morning.

### LIVE-7 (Low): `/api/health` reports UV as failing every evening

- **Evidence.** `/api/health` at 03:40 UTC (9:40 PM CST): `uv: ok: false`,
  "EPA's hourly UV product is unavailable (EPA UV request failed: 404);
  showing uvindexapi.com's hourly forecast instead", content last changed
  6:15 PM CST. EPA's hourly endpoint for 77532 answered 404 at 03:54 UTC
  while the daily endpoint answered 200. KV `weather.uv` holds
  uvindexapi.com rows (`source: "uvindexapi"`), and since its content last
  changed at the 6:15 PM tick, that tick is when the site switched from EPA.
  `uvNightlyGap()` (`src/features/air.js:315`) treats a 404 as the
  product's schedule only from midnight to 4 AM Central, the window seen in
  November.
- **Why it matters.** The row is meant for spotting a real outage. Red every
  evening for a scheduled gap teaches the reader to ignore it. UV after
  sunset is 0, and the fallback serves hourly rows meanwhile.
- **Fix.** Start the window at 6 PM Central (through 4 AM), and say in the
  comment what was observed on which night. One night is the evidence; if
  EPA's evening 404 later proves irregular, the window should go back.

### LIVE-8 (Low): the MCP roll-up's KV cost grows with traffic, uncapped

- **Evidence.** `mcpRollUp()` (`src/mcp/metrics.js:579`) does one `get`
  and one `delete` per shard. A shard is one isolate's 10-minute bucket; 68
  were listed at 03:46 UTC, covering about half an hour. `mcp_metrics.rollup` at 03:45 UTC:
  50 shards folded, so about 100 KV operations. MCP traffic is about 6,000
  calls a day (Dec 13–18). Workers allow 1,000 operations to external
  services per invocation (Cloudflare's KV limits page, read today), and the
  roll-up runs near the end of the tick, before `recordCronRun()` writes
  `cron_status`.
- **Why it matters.** At several times today's MCP volume, the roll-up would
  spend the tick's remaining budget and the health write after it would
  fail, freezing `/api/health` while every feed is fine. The deletes are not
  needed for correctness: `rolledUpThrough` prevents a second fold and every
  shard expires after 6 hours.
- **Fix.** Read shards with bulk `get()` (100 keys a single operation, as
  `pushSevereAlerts()` already does) and cap deletes per tick, leaving the
  rest to the TTL.

### DOC-5 (Low): three statements in the docs are out of date

- `docs/ops/anthropic-directory.md:154`: "Expected: 16 tools". `tools/list`
  returns 17.
- `docs/README.md:92` and `.github/dependabot.yml:6` say `wrangler.jsonc`
  declares no `assets`, so the bundle is the only upload. It declares
  `assets` (`./public`, the icons and `og:image`, `run_worker_first`). The
  conclusion each draws still holds (nothing under `docs/` or
  `node_modules/` is uploaded); the premise is wrong.
- The zone carries two proxied Cloudflare Tunnel hostnames, `stem` and
  `latin-bridge` (created 2026-09-05 and 2026-11-05, commented in DNS as the
  owner's VM services), that no file under `docs/ops/` mentions. Both
  inherit the zone's settings, HSTS with `includeSubDomains` among them.
  `stem` serves a page that requires an access key for uploads and exports,
  with its own strict CSP; `latin-bridge` answers 404 at `/`. They are not
  this Worker's, but the zone file is where a later session looks before
  changing zone settings.

## Observations that are not findings

- **Well LJ-65-07-902** (`/water/groundwater`): USGS's provisional readings
  jump from 83.85 ft below the ground (Oct 30, 2024) to 30.63 ft (Jan 29,
  2025) and stay near 30.5 ft. USGS's own field-measurements API shows the
  same jump in all three parameters (depth, NAVD88 and NGVD29 elevation), so
  the site reproduces USGS faithfully; the page lists those rows apart as
  "not yet reviewed by USGS", which is the rule.
- **`/mcp` and `/es/mcp` send no ETag** (their own handler), as the
  2026-11-30, 12-01 and 12-15 audits recorded.
- **Wrangler 4.176.0** is out; the lockfile and `deploy.yml` pin 4.173.1.
  Dependabot's monthly run will propose it.
- **Cron wall time** p99 rose from 4.6 s (Dec 15–16) to 12.9 s (Dec 17–19)
  once sports and PurpleAir joined the tick; CPU p99 73 ms. Far inside the
  limits.

## Checked and clean

- Local gates: syntax over `src/`; all 49 `check-*` and `test-*` scripts,
  each run alone (`test-layout`: "68 pages … no sideways scroll at 320 px");
  every script is named in a workflow; `npm ci`; `wrangler deploy --dry-run`
  (1,028.06 KiB, 288.93 KiB gzipped; bindings `MAXPREPS`, `WEATHER`, `DB`,
  `ASSETS`, `MCP_METRICS`, `SITE_METRICS`); `npm audit` 0.
- All 68 sitemap pages: 200 as HTML and as Markdown, one `<h1>`, unique
  titles (70 or fewer) and descriptions (50–160), self-canonical, hreflang,
  `og:locale`, `lang` matching the path, `Vary: Accept`, ETag (except the
  two `/mcp` pages), no `Last-Modified`. Heaviest: `/es/sports`, 96 KB
  (18 KB gzipped).
- 38 other routes: status and type right, DELETE 405, every ETag answers
  304; icons from static assets; trailing slash, `www` and `http` redirect
  in one hop; unknown paths 404 for GET and POST.
- `/openapi.json` (3.1.0, info 1.7.0, 11 paths): 10 of 11 `/api/*` bodies
  valid; `/api/water` is API-6.
- MCP 1.12.2 (`server.json` agrees): `initialize`, `tools/list` (17 tools,
  no type arrays in any schema), every tool called: 16 `structuredContent`
  bodies valid against their `outputSchema`, `get_radar` returns its image.
- Upstreams: NOAA CO-OPS 8770613 (every high and low, and their Central
  times); SPC days 1–3 at Crosby's point (none, none, general thunder);
  ACIS `IAHthr` for Dec 18 (normal 65/45, record 82 in 1980, low 24 in 1979
  and 1996, 133 years from 1891) and December rain (2.55 in against 2.13 in
  through Dec 16); TCEQ's forecast table (PM2.5 Fri–Sat, Good Sun–Mon);
  USGS groundwater for well 902; MaxPreps boys' basketball (results, scores
  winner-first, record 10-7); NWPS stages and flows for all six gauges; NWS
  active alerts (none) and the first four hourly periods; the Forest
  Service's Harris burn ban ("No"); HHD's pollen index.
- Escaping: a payload with a closing script tag, an `img` with `onerror`
  and an `svg` with `onload`, appended to 1,690 KV strings across all 14
  fixtures, then to every page-facing D1 text column (crest quality, NOAA
  impacts, warning names and tags, peak qualifiers, sample units and
  projects, groundwater approval, outage notes and URLs, burn-ban notes and
  URLs): every page in both languages and both forms rendered 200, and the
  payload reached 12 outputs escaped. The only raw hit is the gauge LID in
  `/water`'s link, which comes from the site's own `WATER_GAUGES`.
- Browser (Chromium, live site, 272 loads: 68 pages in light at 390 px,
  dark at 390 px, light at 1280 px, dark at 320 px): axe 4.x reports no
  violation; no page error, console error or third-party request; no
  sideways scroll.
- Nu HTML checker: no error on the 68 pages.
- Spanish: no unmarked English sentence on the 34 `/es` pages; PurpleAir's
  licence text on `/es/air` is marked `lang="en"`.
- KV: 91 keys, the `/kv` skill's set (68 `mcpm:` shards, each with a TTL;
  4 `push:`; the orphan
  `indexnow_state`).
- D1: no pending migrations; rain 96 readings each day Dec 12–17; six
  gauges a day, Goose Creek none since Dec 16 (no readings to record);
  pollen through Dec 17.
- Worker analytics since Dec 15: 45,228 invocations, 0 errors, 2 client
  disconnects; the MaxPreps Durable Object: 48 invocations, all successful.
- Zone: no header, cookie or script added for the bot or a browser
  User-Agent; Page Shield off; SSL strict, TLS 1.2 minimum, HSTS without
  `preload`; DNSSEC active; certificates (Google advanced and universal,
  Sectigo backup) valid to February 2027; CAA, SPF, DMARC `p=reject`, DKIM,
  DNS-AID SVCB and the MCP registry TXT as documented.
- GitHub: no open code-scanning or Dependabot alert; every Action pinned to
  a SHA; workflow permissions least-privilege; three open issues (#275 and
  #276 backlog, #315).
- Docs: every page and endpoint has its file under `docs/`; `llms.txt`, the
  HTML sitemap and `README.md` list the new pages.
- Code read: the sports parser (every game checked against MaxPreps' own
  sentence and link date), the Durable Object, the SPC point test (holes and
  multipolygons, expired periods dropped), the climate block (shown only for
  today's date), the PurpleAir correction (EPA's 2021 extended formula,
  piece for piece) and its key (header only), AirNow's key (scrubbed from
  every error), push bulk reads, the service worker's Spanish texts.

## Not checked, and why

- **When EPA's hourly UV 404 begins on other evenings** (LIVE-7): Workers
  Logs are off (`observability.enabled: false`), and `cron_status` keeps
  only the latest attempt, so only Dec 18 is evidenced.
- **AirNow's own forecast response**: it needs the `AIRNOW_API_KEY` secret;
  compared instead with TCEQ's page, which AirNow republishes.
- **PurpleAir's API**: it needs the key and spends points; the licence
  surfaces are pinned by `test-purpleair`.
- **The admin views and secret-scanning alerts**: the session cannot read
  either, as before.
- **Web Push end to end** and **Safari/WebKit**: as before.

## Process log

Times are UTC (Central is six hours behind).

- **03:40** Read `CLAUDE.md`, the seven rule files, the `/verify-site`
  skill, the 2026-12-15 audit's summary, method, batches and re-run
  commands, and the commit list since it: #350–#359 fixed its findings;
  #360–#381 are new (55 files, +3,529 lines under `src/`, `migrations/`,
  `.github/`). Syntax over `src/`: pass. Actions: every recent run
  succeeded.
- **03:40** `/api/health`: cron 0.2 h; record ok; `air` and `uv` `ok:
  false` with their fallbacks named; pollen last changed Thursday 9:15 AM.
  Started all 49 scripts in the background.
- **03:41–03:51** Live sweep of the sitemap's 68 pages (HTML and Markdown,
  headers kept), then head metadata per page; the 38 other routes with ETag,
  304 and DELETE; the build and `npm audit` in the background (all 49
  scripts had passed); the Nu checker; Ajv against `/openapi.json`, which
  found API-6; NWPS and MCP for the same gauge; MCP initialize, list and
  every tool against its schema; the sports module and Durable Object; KV
  list; the escaping fuzz over KV (a first pass broke the burn-ban
  fixture's status and cold-fetched, so it was re-run keeping `Yes`/`No`)
  and then over D1; tides, SPC, climate and month rain, MaxPreps, `/air`
  and TCEQ's forecast, groundwater (the well 902 jump, traced to USGS);
  axe on 272 loads; the zone, DNS and certificates (the two tunnel
  hostnames, DOC-5); GitHub protection and alerts; Worker and Durable
  Object analytics; D1 migrations and record completeness, where the
  `aqi_daily` row for Dec 15 with a `max_at` on Dec 16 led to DATA-11.
  These steps were not stamped one by one; `date -u` read 03:51:48 at
  their end.
- **03:51–03:56** The MCP roll-up's KV cost and Cloudflare's per-invocation
  limit (LIVE-8); AirNow and PurpleAir key handling; the PurpleAir
  correction; the SPC and climate staleness guards; NWPS, NWS alerts and
  hourly, the Forest Service; USGS for Goose Creek (silent since Dec 15
  08:00); Spanish pages; `llms.txt` and the sitemap; EPA's hourly UV 404 at
  03:54 and the KV `uv` entry (LIVE-7); stale counts in the docs and the
  `assets` claim (DOC-5); DATA-11 proved with `ctDay()` under `TZ=UTC`;
  UI-11, UI-12 and DATA-9 re-checked live.

## Re-run commands

Every live request uses the bot User-Agent:

```bash
UA='Mozilla/5.0 (compatible; CrosbyNewsVerifyBot/1.0; +https://crosbynews.com/)'
```

API-6 (expect no `obs_not_current`; `unknown` while GMKT2 has no reading):

```bash
curl -s -A "$UA" https://crosbynews.com/api/water | python3 -c "import sys,json; [print(g['id'], g['category']) for g in json.load(sys.stdin)['gauges']]"
curl -s https://api.water.noaa.gov/nwps/v1/gauges/GMKT2 | python3 -c "import sys,json; print(json.load(sys.stdin)['status']['observed'])"
```

DATA-11 (expect, after the fix, `max_at` as an ISO instant and no modeled
row whose `max_at` falls on another Central day):

```bash
npx wrangler d1 execute crosby-record --remote --command "SELECT day, max_aqi, max_at, measured FROM aqi_daily ORDER BY day DESC LIMIT 7"
TZ=UTC node -e 'import("./src/record.js").then(m => console.log(m.ctDay("2026-12-16T05:00")))'   # 2026-12-15 is the bug
```

LIVE-7 (between 6 PM and 4 AM Central, expect `uv.ok: true` while EPA
answers 404 and uvindexapi.com serves):

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://data.epa.gov/efservice/getEnvirofactsUVHOURLY/ZIP/77532/JSON
curl -s -A "$UA" https://crosbynews.com/api/health | python3 -c "import sys,json; print(json.load(sys.stdin)['feeds']['uv'])"
```

LIVE-8 (the record's last roll-up):

```bash
npx wrangler kv key get mcp_metrics --binding WEATHER --remote | python3 -c "import sys,json; print(json.load(sys.stdin)['rollup'])"
```

The browser pass is the earlier audits' method: Playwright Chromium (import
it by absolute path from an ES module; `NODE_PATH` does not reach ESM) with
the bot User-Agent and service workers blocked, axe-core injected with
`bypassCSP: true`, the Nu checker from the `vnu-jar` npm package, and Ajv
2020 with formats against each `/api/*` 200 schema in `/openapi.json`, all
installed in the session's scratchpad, not the repository. The fuzz runs the
real Worker through `scripts/lib/harness.mjs` with every KV fixture string
suffixed by the payload (keeping the burn-ban `status` and result codes
intact so no fixture reads as malformed), then seeds the harness's D1 with
the payload in every text column a page prints.
