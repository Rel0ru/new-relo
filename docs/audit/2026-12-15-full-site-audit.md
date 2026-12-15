# Full site audit — 2026-12-15

A fresh, read-only audit of crosbynews.com and this repository, two weeks
after the 2026-12-01 audit (`2026-12-01-full-site-audit.md`). It re-checks
that audit's 12 findings live (fixed in #340 and #341), reviews the code no
audit has seen (#342–#349: the weather tab row, the UV fallback chain through
uvindexapi.com and OpenUV.io, `/mcp` wording, titles), and audits the site
again from scratch: the live Worker in both languages, every route, the MCP
server, every feed against its upstream, KV and D1, browser rendering and
accessibility, search signals, the Cloudflare zone, DNS and certificates,
CI and GitHub, the docs, and a code review.

Started Tuesday 2026-12-15 16:52 UTC (10:52 CST). Branch
`claude-code/focused-babbage-cxs29w`, from `main` at `6e37597` (#349).

## Rules of engagement

The owner asked for a full audit with the process documented. An audit
leaves production alone, so:

- Nothing was changed: no code, no deploy, no canary route, no KV or D1
  write, no zone setting, no GitHub issue, comment or PR. This file is the
  only addition. It is committed to the session branch and not merged here,
  because a push to `main` redeploys the Worker; both earlier audits did the
  same and were merged with their fixes.
- Every request to crosbynews.com sent the bot User-Agent from `CLAUDE.md`
  (`CrosbyNewsVerifyBot/1.0`), so the D1 page counts and the MCP usage
  counters file the audit as automated traffic, except the one browser
  User-Agent request the `/verify-site` skill allows for the byte
  comparison (noted where it happened).
- D1 was read with `SELECT` only; KV with `list` and `get --remote`; the
  Cloudflare API with reads only; GitHub with `GET` only.
- No `POST` was sent to `/api/push/*` or `/api/news/*`.
- The repository is public, so a security finding names the location, the
  consequence and the fix, not a working exploit.
- IDs continue the numbering of both earlier audits by area (highest so far:
  API-5, CI-6, DATA-6, DOC-2, LIVE-5, PERF-1, SEC-5, SEO-3, UI-10).

## Process log

Times are UTC (Central is six hours behind).

- **16:52** Read `CLAUDE.md`, the seven rule files, the `/verify-site` and
  `/kv` skills, the 2026-12-01 audit in full and the head of the 2026-12-01
  fixes record, and the commit list since `d6bf60d`: #340 and #341 fixed
  the 12 findings; #342–#349 are new.
- **16:52–16:54 Local gates.** `node --check` over every file in `src/`:
  pass. All 38 `scripts/check-*.mjs` and `scripts/test-*.mjs`, each run
  alone with `NODE_PATH` set for Playwright: all exit 0 (slowest
  `test-mcp-metrics` 9.1 s). The three browser tests ran, not skipped
  ("Layout OK: 60 pages…", six precached entries, three revalidation
  steps). Every script is named in a workflow.
- **16:54** Captured `/api/calendar`, `/calendar`, the home page and MCP
  `get_school_events` before noon Central, to re-check DATA-5 across noon:
  five all-day entries dated Dec 15 ("Final Exams" and four dress-up days).
- **16:53–16:55 Build.** `npm ci` then `npx wrangler deploy --dry-run`
  (wrangler 4.169.0): pass, 864.05 KiB, 242.54 KiB gzipped, bindings
  `WEATHER`, `DB`, `ASSETS`, `MCP_METRICS`, `SITE_METRICS`. `npm audit`: 3
  high, all one advisory (`ws` 8.0.0–8.22.2, GHSA-37g9-w4hg-h9qr) through
  `miniflare` in wrangler ≤ 4.170.0 (dev-only; see CI-9).
- **16:55 `/api/health`.** Cron 0.2 h ago; every feed `ok` except
  **pollen: `ok: false`, "HHD pollen index listed no count pages", content
  unchanged since Dec 2 (313.7 h)**. Push: 4 subscriptions of 800.
- **16:55 Pollen.** `/api/pollen` serves `countDate` 2026-12-02.
  HHD's index (fetched from the container) now links each count at the site
  root, `/houston-pollen-mold-spore-count-tuesday-december-152026`, not under
  `/services/pollen-mold/`; page 2 of the index has Dec 4, 7 and 8 the same
  way. The real `pollenNewestFromIndex()` on today's index returns `null`;
  the real `parsePollenCount()` on today's page parses all four groups and
  the species lists. So the selector's path prefix is the only break
  (DATA-7).
- **16:56 Why nobody fixed it.** Pollen watch filed #348 on Dec 4
  ("serving 2026-12-02, published 2026-12-04") and it is still open with no
  comment. The `@claude` workflow has no run for that event: the issue is
  created with `github.token`, and GitHub starts no workflow run from an
  event made with `GITHUB_TOKEN` (CI-7). Then the Dec 12 and Dec 15 Pollen
  watch runs failed with "The job was not started because your account is
  locked due to a billing issue."
- **16:56–16:57 GitHub Actions.** Every job since 2026-12-11 22:12 UTC has
  been refused for the billing lock: both open PRs (#350, a test-only
  CodeQL fix; #351, a `claude.yml` change), three News fallback runs, both
  Pollen watch runs, and the scheduled code scan (CI-8). The last deploy
  was #349's merge on Dec 10 20:46, whose deploy job passed; #349's titles
  are live. On that run and on #349's PR run, the non-required "Browser
  tests" job failed: `test-sw-offline` timed out after 30 s waiting for
  `networkidle` on `/` under `wrangler dev`; it passes here today (CI-10).
- **16:57–16:59 UV fallback chain (#344–#346).** Read the diff of
  `src/features/air.js`, `uv.js`, `weather.js`, `cron.js` and the MCP
  server. Live state (KV `weather`, read only): EPA's hourly product is the
  source now (no `source`, no `degraded`, 11 rows 7 AM–5 PM); the `openuv`
  key does not exist, so OpenUV.io has never been called. `wrangler secret
  list`: `ADMIN_KEY`, `AIRNOW_API_KEY`, `OPENUV_API_KEY`, `USGS_ACCOUNT_ID`,
  `USGS_API_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`; no literal key in
  the repository. Read both providers' terms on their own sites:
  uvindexapi.com (terms dated 2026-01-17) requires "a visible link to
  uvindexapi.com on any page where the UV Index data is displayed", CC BY-SA
  4.0, 1,000 requests a day per IP; OpenUV.io's `/kb/tos` (a script-rendered
  page, read with Playwright) permits display "to individual end-users of
  your application(s)" and forbids transfer "outside of your
  application(s)", and lists "modify … prepare derivative work(s)" among the
  prohibited acts, while its FAQ invites cloud correction (the code's
  comment quotes it).
- **16:59–17:00 UV attribution, every surface.** With the repository's
  harness, rendered all 60 pages in HTML and Markdown three times (EPA
  rows, uvindexapi.com rows, OpenUV rows, with different values) and kept
  the outputs that change with the UV source. HTML of `/`, `/es`,
  `/weather`, `/es/weather`, `/uv`, `/es/uv` and the Markdown of `/uv`,
  `/es/uv` name the source. **The Markdown of `/`, `/es`, `/weather` and
  `/es/weather` prints the value ("UV tomorrow: 11 (Extreme)", "[Peak UV
  tomorrow](…/uv): Extreme (11)") and names neither provider** (UI-11).
  `test-uv-fallback` pins only the HTML of those four. `/api/weather` and
  MCP strip OpenUV's numbers as intended (`uvForExport`), and say why.
- **17:00 Push subscribe (SEC-5's fix), code only.** The endpoint
  must be an allowlisted push host over HTTPS; the Worker sends the same
  empty VAPID wake-up the cron sends and stores the endpoint only on 2xx;
  new endpoints are refused past 800. Cloudflare's KV limits page, read
  today through the Cloudflare docs search: 1,000 operations per invocation
  on both plans, and a bulk `get()` of up to 100 keys counts as one. The
  dispatch does one `get` per subscription and one `delete` per pruned one,
  mid-tick, and the rest of the tick (feeds, D1 cached reads, the MCP
  rollup over 30 shards, `cron_status`) runs after it (SEC-6).
- **17:00–17:02 Live page sweep** (60 URLs from the live `/sitemap.xml`; for
  each: GET as HTML, HEAD, `If-None-Match`, `?format=md`, `Accept:
  text/markdown`, PUT). All 60: 200, one `<h1>`, 17.5–54.7 KB (median
  26.5 KB), `Vary: Accept`, no `Last-Modified` (LIVE-4 holds), HEAD 200,
  both Markdown forms identical and `text/markdown`, PUT 405 with `Allow:
  GET, HEAD` (`/mcp` adds POST and OPTIONS; `/es/mcp` 404 by design). Every
  ETag revalidates to 304 (the two `/mcp` pages send none). Titles 70
  characters or fewer once entities are decoded, unique; descriptions
  65–158, unique; self-canonical; `lang` `en` and `es-MX`; `og:locale` on
  all 60.
- **17:01 D1** (SELECT only; no migrations pending). Rain: 96
  readings every day Nov 30–Dec 14. Gauges: six a day. **Pollen: newest row
  Dec 2**; nine published counts are missing (DATA-7). **AQI: `measured` is
  0 for every day since Dec 1**, and Nov 23 (DATA-8).
- **17:02 AQI.** `/api/air` now: Open-Meteo modeled, `nearbyMonitor`
  null, so both AirNow requests the Worker makes are failing.
  `/api/health` says `air: ok`, because the row is judged on whether any
  AQI came back. From the container, both AirNow endpoints answer 401
  "Invalid API key" to a dummy key, so they exist, but the key check comes
  first and the cause can't be told apart from here; AirNow's API home page
  lists only a Dec 17 maintenance window, and a web search found
  third-party reports of other AirNow endpoints retired with 410 but
  nothing on `ziplatlong` or `/aq/data/`. Without Workers Logs, nothing
  records the status AirNow gives the Worker.
- **17:03 Non-page routes** (38): every one 200 with the documented
  type; none sends `Last-Modified`; every ETag revalidates to 304; DELETE
  405 on all. `/og-image.png` is byte-identical to `/icon-maskable-512.png`
  (512 × 512), by design in `scripts/build-icons.mjs`, with a `summary`
  card. 404s: HTML in the path's language with `Vary: Accept` and
  `Cache-Control: no-store` (LIVE-5 holds); `POST /nope` and `POST /es/mcp`
  404; `OPTIONS /api/weather` 204; `/weather/` one 301; www and http one
  301 each, query kept. Homepage security headers all present; no `nel`,
  `report-to` or `speculation-rules`.
- **17:03–17:04 MCP.** `initialize` (2025-06-18, as `crosbynews-verify`):
  server 1.10.0. `tools/list`: 17. Each tool called with no arguments: all
  answer. `get_pollen` says "measured count for Wednesday, Dec 2"; `/pollen`
  says "Count for Wednesday, December 2, 2026", then "Only types the lab
  actually counted today are listed"; `/weather` says "Mold: Low (count of
  Dec 2)".
- **17:04–17:06 NWS.** `gridpoints/HGX/75,101` forecast (generated
  17:04:59) and hourly, and alerts by point, against KV `weather` (written
  17:00:19): 14 periods identical in name, temperature and text; 48 hourly
  values identical; no alerts either side. KV's first hourly period (10 AM)
  had ended; `/api/weather` `hourly[0]`, `/hourly` Markdown and MCP
  `get_forecast {"hours": 2}` all begin at 11 AM (API-5 holds).
- **17:06 NWPS**, six gauges: stage, flood category and every threshold
  identical to `/api/water`. Goose Creek's newest NWPS reading was 08:00
  UTC; `/water` prints it "as of 2:00 AM CT".
- **17:06–17:07** NHC: no storms; `TWOAT.xml`'s outlook item still the
  Nov 30 23:09:57 issue, equal to `outlookIssued`. Forest Service layer:
  Harris and all seven neighbours "No", equal to `/api/burn-ban`.
  TranStar: 24 incidents and 138 closures upstream; a looser pattern than
  the site's (any US-90, FM-2100, FM-1942, IH-10 East, Crosby, Huffman or
  Highlands mention) adds only US-90 Alternate in southwest Houston, IH-10
  East frontage work at McCarty and Wayside, and an accident before
  Normandy St, all outside the corridor; the site keeps the one relevant
  closure.
- **17:07** Calendar (DATA-6 re-check): KV `calendar` written 15:45 UTC,
  1.3 h old; for Dec 15–24 it holds the same 49 entries as the feed parsed
  with the site's `parseIcs()`.
- **17:07–17:08 USGS rain.** The station publishes two precipitation
  series. The site reads the one USGS flags `primary: "Primary"` ("Weather
  Station"), and its Central-day sums for Dec 11–15 (0.02, 0.20, 0.62, 0,
  0 in) equal `/rain`. The other series (unflagged, from 2026-08-17) read
  0.29 and 0.74 in on Dec 12–13; the code comment says that series "began
  2026-07-13", USGS's metadata says Aug 17 (wording only).
- **17:08–17:09 Fishing.** Eight of nine stations equal USGS's latest
  values. Lake Houston at Jack's Ditch publishes four temperature and four
  oxygen series at the same moment, a profile at 1, 6, 12 and 14 ft
  (USGS's `web_description`); `/fishing` shows oxygen from the 6 ft sensor
  (9.5 mg/L) and temperature from the 12 ft one (59 °F), unlabelled,
  because `fetchFishing()` keeps the first series in response order on a
  timestamp tie (DATA-9).
- **17:07–17:08 GitHub security.** Ten open code-scanning alerts, all
  `js/incomplete-url-substring-sanitization` (high) in
  `scripts/test-uv-fallback.mjs`, opened Dec 2; PR #350 fixes them and
  cannot run CI (CI-8). No open Dependabot alert, though `npm audit`
  reports GHSA-37g9-w4hg-h9qr; wrangler 4.171.0 depends on miniflare
  5.20261201.0-beta, outside the affected range (CI-9). Open issues: #348
  and nine `backlog`/untagged, none new besides #348.
- **17:08–17:09 Zone** (GET only): SSL strict, TLS 1.2 minimum, HSTS
  without preload, NEL off, Speed Brain off, the three rewriters off; the
  redirect rule, the shared rate-limit rule and the documented skip rule for
  `160.79.104.0/21` exactly as `docs/ops/cloudflare-zone.md` describes.
- **17:09–17:10 DNS and certificates** (DNS over HTTPS): DNSSEC validates
  (DS and DNSKEY present, AD set); CAA names six CAs plus an `iodef`; DMARC
  `p=reject` with two `rua`; SPF `~all` (settled); DKIM `sig1` resolves;
  both DNS-AID SVCB records and the MCP registry TXT present. The zone's
  certificate packs: Google Trust Services, expiring 2027-02-07 and
  2027-02-21, a Sectigo backup issued. (The certificate seen from the
  container is the session proxy's.)
- **17:10–17:12 Nu checker** (`vnu-jar` 26.12.12) on the 60 saved pages: no
  message of any level. **Ajv 2020** against `/openapi.json` (3.1.0, info
  1.7.0): all 11 `/api/*` bodies valid; #344's `attribution` and `license`
  fields are in the schema.
- **17:11–17:13 Docs drift.** Only `src/cron.js:7-16` is stale: it still
  says "calendar ~24h (Crosby ISD's calendar changes rarely), and / and
  burnban" (DOC-3). The Last-Modified statements across `docs/` match the
  code.
- **17:12–17:15 Escaping, all pages.** With the harness, put an HTML and
  quote payload into 1,010 strings across every KV fixture and
  `javascript:alert(1)` into every link field, rendered all 60 pages in
  HTML and Markdown plus the two feeds, and read the context of each hit.
  **`/calendar`'s Event JSON-LD is closed early by a `</script>` in an
  event's title or venue**, so what follows renders as page markup
  (SEC-7). Two smaller gaps print trusted-upstream text unescaped: AirNow's
  agency and reporting-area names in `aqiSourceNote()` and the NWS wind
  direction in the home "Wind" row (SEC-7). The `javascript:` hits need a
  link the routine never stores (`parseGnBatch()` keeps only `http(s)`
  publisher URLs) or the `url` the cron builds from a fixed origin, so they
  are not reachable. `/api/*` carries the strings raw in JSON, as it should.
- **17:13–17:14** Admin routes: `timingSafeEqual`, fail closed with no
  secret. Both image proxies pinned to fixed hosts. Service worker: the
  push text, title and target (`/alerts`) are English for every
  subscriber, including those who opt in on `/es/alerts` (UI-13).
- **17:08–17:13 Browser pass** (Playwright Chromium, bot User-Agent,
  service workers blocked, 60 pages): no page error, CSP violation,
  third-party request or cookie (the only console lines are Playwright's
  own service-worker block); no sideways page scroll at 320, 390 or 1280
  px. axe-core 4.14.1 in a CSP-bypassing context: no violation on any page
  at 320 px light, 320 px dark, with the phone menu open, or at 1280 px on
  eleven pages. The tab row: first in `<main>` on all 12 weather pages,
  labelled, one `aria-current`. **Measured at 320, 360, 375 and 390 px, the
  current tab on `/alerts` and `/es/alerts` sits past the row's right edge
  at every width** (tabs need 379 px in English and 391 px in Spanish; the
  row gets the viewport minus 32 px), and `/uv` and `/es/uv` too at 320 px
  (UI-12).
- **17:11** Cloudflare API: the live Worker is version `724e487d`, deployed
  2026-12-10 20:47 UTC by #349's merge. GraphQL `workersInvocationsAdaptive`
  for Dec 1–15: 132,758 invocations, every one `success` except three
  `clientDisconnected`; CPU p99 at most 114 ms on any day.
- **17:12** News snapshot (written 10:58 UTC today, 10 items): DATA-4 holds,
  no title ends in its outlet or a section label. **"Game Recap: Varsity
  Football Crosby High School vs. Derby High School" (NFHS Network, Nov 2)
  is a Connecticut game**: the NFHS page carries the Connecticut
  Interscholastic Athletic Conference as its publisher (DATA-10).
- **17:12** The one browser-User-Agent request: `/contact` for iPhone Safari
  and for the bot, byte-identical.
- **17:13** Spanish pages: an HTML parser walked every text node of the 30
  `/es` pages outside `lang="en"` and flagged any with two or more common
  English function words. Nothing flagged. Control: the same scan with
  `lang` ignored flags 13 passages on `/weather`. Read the Spanish strings
  added since the last audit (UV notes, `/methods`, `/es/mcp`): correct,
  and the cloud factors in the text match the code.
- **17:14–17:17 `/emergency` numbers** against the agencies' own sites:
  Poison Control (poison.org), CenterPoint electric and gas
  (centerpointenergy.com), the Red Cross (redcross.org) and the Harris
  County Sheriff ((713) 221-6000 on harriscountyso.org, read with
  Playwright) confirmed. FEMA's helpline: disasterassistance.gov's home page
  shows no number and fema.gov answers the container 403. The CAER line
  (281-476-2237): ehcma.org serves the container a Cloudflare bot
  challenge, a web search found no page with the number, and Seabrook's
  official emergency page links CAER Online without one. Those two stay
  unconfirmed here.
- **17:17–17:18 The 2026-12-01 fixes, live.** UI-8: the `/es/traffic`
  closure's location, schedule and lanes each in `lang="en"`. API-4:
  `/alerts.xml` and `/news.xml` ETags are body digests
  (`W/"OjjcDoHrn0Vg…"`). UI-9: the home "Today" rows are High 55°, Low 36°,
  rain, UV, wind, humidity, dew point, air quality; no feels-like row.
  UI-10: the older-datum table has no "#" column. CI-6: measured against
  the latest weekday 17:23 UTC slot before each run, the ten scheduled
  Pollen watch runs since Dec 1 started 14.4, 21.1, 1.5, 6.6, 12.3, 9.4,
  13.6, 15.2, 15.5 and 20.0 h late, five of them more than 14 h (the Dec 2
  slot never ran); the workflow
  comment and `docs/pages/pollen.md` now say "5 to 14 hours".
