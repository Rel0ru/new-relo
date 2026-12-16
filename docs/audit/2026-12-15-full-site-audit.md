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
  because a merge to `main` redeploys the Worker (once CI-8 is cleared);
  both earlier audits did the same and were merged with their fixes.
- Every request to crosbynews.com sent the bot User-Agent from `CLAUDE.md`
  (`CrosbyNewsVerifyBot/1.0`), so the D1 page counts and the MCP usage
  counters file the audit as automated traffic, except the one browser
  User-Agent request the `/verify-site` skill allows for the byte
  comparison (noted where it happened). Lighthouse and two Chromium runs
  let the service worker register; its precache requests may have gone
  out without the bot User-Agent.
- D1 was read with `SELECT` only; KV with `list` and `get --remote`; the
  Cloudflare API with reads only; GitHub with `GET` only.
- No `POST` was sent to `/api/push/*` or `/api/news/*`.
- The repository is public, so a security finding names the location, the
  consequence and the fix, not a working exploit.
- IDs continue the numbering of both earlier audits by area (highest so far:
  API-5, CI-6, DATA-6, DOC-2, LIVE-5, PERF-1, SEC-5, SEO-3, UI-10).

## Summary

**Two high-severity findings, and they compound.** `/pollen` has served
Wednesday Dec 2's count for 13 days because the Houston Health Department
moved its count pages out of the path the Worker looks in (DATA-7). The
backstop built for exactly this failure filed issue #348 on Dec 4, but the
`@claude` run it was meant to start can never start (CI-7), and since Dec 11
22:12 UTC GitHub has refused every Actions job on the account for a billing
lock (CI-8): no CI on pull requests, so nothing can merge, no deploy on
merge, no Pollen watch, no News fallback, no scheduled code scan. CI-8 is
the owner's to clear in GitHub's billing settings. Until then no fix can
merge; a hand deploy from a branch (`/deploy`) is possible but would put
code on production that is not on `main`, which is the owner's call.

Everything else is healthy: all 38 local checks pass, the dry-run build
passes, all 60 pages and 38 other routes answer correctly in both
languages, NWS, NWPS, NHC, the Forest Service, TranStar, Crosby ISD and USGS
match their upstreams, the Worker has logged zero errors in 132,758
invocations since Dec 1, the Nu checker reports nothing, every `/api/*`
body validates against `/openapi.json`, and axe reports no violation on any
page in light, dark, with the phone menu open, or at desktop width. Eleven of
the 2026-12-01 audit's 12 fixes hold live, DATA-5 re-checked across noon
Central; CI-6's timing statement is off (DOC-3).

17 new findings: 2 high, 6 medium, 9 low.

### Index

| ID | Sev. | Finding | PR batch |
|---|---|---|---|
| DATA-7 | High | `/pollen` frozen on Dec 2 for 13 days: HHD moved its count pages out of `/services/pollen-mold/`; nine counts missing from the record | 1 |
| CI-8 | High | GitHub Actions refused on the account since Dec 11 for a billing lock: no CI, merges, deploys, watches or scans | owner |
| CI-7 | Medium | Pollen watch's issue can never start the `@claude` run: it is created with `GITHUB_TOKEN` | 3 |
| DATA-8 | Medium | AirNow has failed at least part of every day since Dec 1, and all through this audit, while `/api/health` says `air: ok`; the failure is recorded nowhere | 2 |
| SEC-7 | Medium | A `</script>` in a school event's title or venue ends `/calendar`'s JSON-LD early; AirNow names and the NWS wind direction print unescaped | 2 |
| UI-11 | Medium | The Markdown of `/`, `/es`, `/weather`, `/es/weather` prints the fallback UV value without naming uvindexapi.com or OpenUV.io; by the code, every night | 2 |
| DATA-10 | Medium | A Connecticut high-school football recap is on `/news` as Crosby news | 3 |
| SEC-8 | Medium | Cloudflare Page Shield is on: a sample of browsers get a report-only CSP and send violation reports to Cloudflare, which `/privacy` does not allow for | owner, 3 |
| UI-12 | Low | The tab row hides the current tab on `/alerts` at every phone width up to 390 px, and on `/uv` at 320 px | 2 |
| SEC-6 | Low | Push dispatch spends one KV read per subscription out of the tick's 1,000 operations; bulk reads would make it 8; `sendPush()` has no timeout | 2 |
| LIVE-6 | Low | 19 of the Worker's 21 upstream fetch call sites have no timeout, inside a cron that fetches feed after feed | 2 |
| DATA-9 | Low | Jack's Ditch shows oxygen from one depth and temperature from another, unlabelled, chosen by response order | 2 |
| UI-13 | Low | Push notifications are English and open the English `/alerts` for subscribers from `/es/alerts` | 2 |
| CI-9 | Low | `npm audit`: 3 high (one `ws` advisory) through wrangler 4.169.0; 4.171.0 is outside the range | 3 |
| CI-10 | Low | "Browser tests" failed on #349's PR and merge (`test-sw-offline`, which depends on every live upstream) and #349 merged | 3 |
| DOC-3 | Low | `cron.js` header still says calendar ~24 h; Pollen watch's "5 to 14 hours" was 1.5–21 h; a rain-series date; the nightly UV comment | 2, 3 |
| DOC-4 | Low | `main`'s live protection requires five checks, not the two `CLAUDE.md` names, and contradicts `docs/ops/ci-cd.md` and `github-security.md` on CodeQL, strictness and readability | 3 |

## The 12 fixes of 2026-12-01, re-checked

| ID | Live evidence today | Holds |
|---|---|---|
| DATA-5 | At 10:54 AM and again at 12:05 PM CST, the five all-day Dec 15 entries on `/api/calendar`, and "Flannel Day" (Dec 15 only) on `/calendar`, the home card and MCP `get_school_events`: unchanged across noon | Yes |
| UI-8 | `/es/traffic`: the closure's location, schedule and lane text each in `lang="en"`; the 30 Spanish pages carry no unmarked English sentence | Yes |
| API-5 | At 11:05 AM CT, KV's first hourly period was 10 AM; `/api/weather` `hourly[0]`, `/hourly` and MCP `get_forecast` began at 11 AM | Yes |
| SEC-5 | Code: host allowlist, wake-up before store, cap 800; `/api/health` push 4 of 800 | As specified; residual in SEC-6 |
| DATA-6 | KV `calendar` 1.3 h old, identical to the feed for Dec 15–24 (49 entries) | Yes |
| API-4 | Feed ETags are body digests; OpenAPI's 304 text says so | Yes |
| UI-9 | Home "Today" card: no feels-like row (High 55°, nothing hotter) | Yes |
| UI-10 | Older-datum crest table has no "#" column | Yes |
| LIVE-5 | Both 404 forms: `Vary: Accept`, `Cache-Control: no-store` | Yes |
| LIVE-4 | No `Last-Modified` on any of the 60 pages or 38 routes | Yes |
| DATA-4 | No live title ends in its outlet or a section label | Yes (DATA-10 is new) |
| CI-6 | Comment and doc now state the lateness, as "5 to 14 hours"; measured 1.5–21.1 h | Stated, wrongly; see DOC-3 |

## Findings

Same scheme as the two earlier audits, most severe first:

- **High**: the site publishes something false, stale or unsafe for long
  enough to matter, a security hole, or something that stops the site from
  being fixed.
- **Medium**: a real defect a visitor, agent or crawler meets, or a gap that
  hides one.
- **Low**: polish, drift, hygiene.

### DATA-7 (High): `/pollen` has been frozen on Dec 2 for 13 days

- **Evidence.** `/api/health`: pollen `ok: false`, "HHD pollen index listed
  no count pages", content unchanged since Dec 2 9:15 AM CST (313.7 h).
  `/api/pollen`: `countDate` 2026-12-02. HHD's index today links its counts
  at the site root, for example
  `/houston-pollen-mold-spore-count-tuesday-december-152026`; the index's
  second page has Dec 4, 7 and 8 the same way, and Dec 3 as two links with
  no date at all, `/node/14046` and `/node/14021`, both titled "Houston
  Pollen and Mold Count-Thursday, December 3,2026" (14021 is the measured
  count; 14046 does not parse). `pollenNewestFromIndex()`
  (`src/features/pollen.js:186-192`) matches only
  `href="/services/pollen-mold/…"`, so on today's index it returns `null`,
  and `fetchPollen()` throws at `:202`. The real `parsePollenCount()` on
  today's page parses all four groups (tree None 0, weed Medium 16, grass
  None 0, mold Low 4,398) and the species lists, so the path is the only
  break. D1 `pollen_daily`'s newest row is Dec 2: the nine published counts
  for Dec 3, 4, 7, 8, 9, 10, 11, 14 and 15 are missing from the record.
- **What a visitor sees.** `/pollen`: "Count for Wednesday, December 2,
  2026 · new counts publish weekday mornings", then "Only types the lab
  actually counted today are listed", which is false for that count. MCP
  `get_pollen` and `/weather` ("Mold: Low (count of Dec 2)") date it
  correctly. Nothing tells the reader that newer counts exist; the weed
  category today is Medium, not the Low shown.
- **How it unfolded.** `/api/pollen`'s `updated` is 2026-12-08 14:31 UTC
  while its `countDate` is Dec 2: for six days the old `/Services/…` link
  to Dec 2 was still on the index's first page, and the cron re-picked and
  re-stored it every hour while `/api/health` could read `ok`, the silent
  freeze of the four earlier breaks (`docs/pages/pollen.md`). Pollen watch
  was the only signal in that phase, and filed #348 on Dec 4 (CI-7). Once
  the Dec 2 link left the first page, the selector found nothing and the
  feed turned `ok: false`. The structural fact the selector kept, "the page
  lives under the pollen section", is the one HHD changed.
- **Fix.** Stop tying selection to the path: take same-site count links
  wherever they sit (`/houston-pollen-mold-…`, `/Services/pollen-mold/…`,
  absolute forms), dated by the slug when `pollenSlugDate()` can read it.
  A slug-only rule would still miss Dec 3's `/node/` links, so for an
  undated link either read the date from the count page's own `<title>`
  after fetching it, or from the link text; the latter is what Pollen
  watch reads, so it would cost the watch its independence for those
  links, and the page title is the better source. A `/node/` href carries
  no "pollen" either, so the selector can recognise one only by its link
  text or by sitting in the index's count listing; Pollen watch has the
  same blind spot (it scopes to hrefs containing `pollen-mold`,
  `.github/scripts/pollen-watch.mjs:96-97`), so a newest count published
  only as a `/node/` link would be missed by both. Two candidates can share
  a day and only one may parse (Dec 3), so try candidates newest-first
  until one parses instead of throwing on the first. Keep
  `parsePollenCount()` as the strict gate. Pin it in
  `scripts/test-pollen-parse.mjs` with today's index saved as a fixture.
  Make the species note date-honest ("Only types the lab counted on
  Tuesday, Dec 15 are listed", and the Markdown heading
  `src/features/pollen.js:389,455`). Backfill `pollen_daily` for the nine
  missing weekdays from HHD's pages, which are still published, through
  `recordPollen()` or a dry-run-by-default script as `.claude/rules/data.md`
  asks for hand-entered rows. Update `docs/pages/pollen.md` and close #348.

### CI-8 (High): GitHub Actions has refused every job since Dec 11 for a billing lock

- **Evidence (Actions API).** Every job since 2026-12-11 22:12 UTC carries
  the annotation "The job was not started because your account is locked
  due to a billing issue.": both runs of PR #350 and #351, the scheduled
  code scan (Dec 13), News fallback (Dec 12, 13, 14, 15), Pollen watch (Dec
  12 and 15). The last run that started was Pollen watch on Dec 11 08:35.
- **Why it matters.** Branch protection requires five checks (DOC-4), all
  Actions jobs, none of which can run, so no pull request can merge; a merge
  would not deploy, because the deploy job is Actions too. No fix in this
  file can merge until it clears, nor can the two open PRs (#350 closes the
  ten open code-scanning alerts in `scripts/test-uv-fallback.mjs`). A hand
  deploy (`/deploy` in `CLAUDE.md`) still works, but would serve code that
  is not on `main`. The two backstops are off: Pollen watch, and News fallback behind the news
  routine (the routine itself still ran today at 10:58 UTC). Scheduled code
  scanning has stopped.
- **Fix (owner only).** Clear the lock in GitHub's billing settings for the
  `reloru` account. Nothing in the repository or a session can do it. Then
  re-run #350 and #351's checks. Whether DATA-7 should go out by hand
  first, from a branch, is the owner's decision.

### CI-7 (Medium): Pollen watch's issue can never start the `@claude` run it exists to start

- **Evidence.** `pollen-watch.yml` creates its issue with `GH_TOKEN: ${{
  github.token }}`. GitHub's documentation ("Triggering a workflow from a
  workflow", read today): "events triggered by the GITHUB_TOKEN will not
  create a new workflow run", the exceptions being `workflow_dispatch`,
  `repository_dispatch` and some `pull_request` types; `issues` is not one.
  #348 was opened 2026-12-04 23:58 UTC by that workflow and `claude.yml` has
  no run for it (its runs list goes from Dec 2 to Dec 10). #348 is the first
  `pollen-watch` issue ever filed, so the path has never worked.
- **Why it matters.** `claude.yml`'s job-level `if:` and `allowed_bots`
  exist for this one event shape (`.claude/rules/ci.md`), and the
  repository's account of the freeze's handling assumes it fires. It did
  not, and #348 sat for 11 days with no comment.
- **Fix.** Either create the issue with a token whose events do start
  workflows (a personal access token or a GitHub App token, not
  `GITHUB_TOKEN`; if the `GH_TOKEN` Actions secret is the owner's token,
  the ordinary human path in `claude.yml` admits it), and then remove the
  `github-actions[bot]` exception from both the job `if:` and
  `allowed_bots` together as `.claude/rules/ci.md` requires; or have the
  workflow mention `@claude` from that token in a comment. Update
  `.claude/rules/ci.md`, `docs/pages/pollen.md` and the two workflow
  comments. Verify with `workflow_dispatch` once CI-8 is cleared.

### DATA-8 (Medium): AirNow has been failing for two weeks while health says `air: ok`

- **Evidence.** D1 `aqi_daily.measured` follows the source of each day's
  highest reading. It is 0 on every day from Dec 1 to Dec 15 (and Nov 23)
  and was 1 on every other day since Nov 11. A single fallback reading can
  set a day's maximum, so this proves the fallback was used on every one of
  those days, not that it was used all day. `/api/air` at 17:00, 17:02,
  17:23 and 18:05 UTC today: `"measured": false`, source Open-Meteo,
  `nearbyMonitor: null`, so both AirNow requests the Worker makes
  (`fetchAqiAirNow()` and `fetchNearbyOzone()`,
  `src/features/air.js:426,517`) were failing throughout this audit.
  `/api/health`'s `air` row is `ok: true`, because the cron judges it on
  whether any AQI came back (`src/cron.js:61,67`). The MCP server's `instructions`
  still advertise "a measured air-quality index (EPA/AirNow)"; the tool
  itself says "Modeled estimate". `/air` and MCP say
  "modeled", so nothing false is published, but the page's measured
  numbers and its "nearest monitor" card have been missing, at least part
  of every day, for two weeks, unnoticed.
- **Cause, not established.** Not this repository: no line on the AQI path
  (`fetchAqi*`, `fetchNearbyOzone()`, their calls in `fetchWeather()`, the
  cron's handling) has changed since #292 on Nov 16, and AirNow worked
  until Nov 30. Both AirNow endpoints answer a dummy key with
  401 "Invalid API key", so they exist and the key is checked first; the
  Worker's key cannot be tried from here. AirNow's API home page lists only
  a Dec 17 maintenance window; third-party reports describe other AirNow
  endpoints retired with 410, nothing on these two. Workers Logs are off,
  so the status AirNow gives the Worker is recorded nowhere, and a
  `wrangler tail` to read the cron's log line was refused (Cloudflare API
  code 10013 on `POST …/workers/scripts/crosbynews/tails`, with each of the
  three tokens in the session).
- **Fix.** Record the AirNow failure: keep `aqi.degraded` with the HTTP
  status (as `uv.degraded` does) and report `air` as `ok: false` with that
  reason while the headline is modeled. Then read the status (one canary,
  as `CLAUDE.md` describes) and fix the cause, most likely the key.

### SEC-7 (Medium): a `</script>` in a school event ends `/calendar`'s JSON-LD early

- **Evidence.** With the repository's harness, an HTML payload placed in
  every string of every KV fixture and every page rendered: on `/calendar`
  the payload's `</script>` inside an Event's `name` or `location` closes
  the `<script type="application/ld+json">` block, and the rest of the
  string is parsed as page markup. `jsonldEvents()` builds the block with
  a bare `JSON.stringify()` (`src/features/calendar.js:309`), which does not
  escape `<`. The strings are Crosby ISD's feed (summary and location).
  Two smaller gaps print trusted-upstream text without `esc()`: AirNow's
  agency and reporting-area names in `aqiSourceNote()`
  (`src/features/air.js:581-591`, shown on `/air` while AirNow is the
  source) and the NWS wind direction in the home "Wind" row
  (`src/features/home.js:169`, through `translateDir()`).
- **Why it matters.** Today's CSP lists script hashes, so a current browser
  ignores `'unsafe-inline'` and will not run an injected handler; the
  injection still lets an upstream's text place markup (links, forms,
  images) on the page. Every other page's JSON-LD holds only the site's own
  strings, and every other third-party string the fuzz reached was escaped.
- **Fix.** One `jsonLd(obj)` helper that serializes and replaces `<`, `>`,
  `&`, U+2028 and U+2029 with `\u` escapes, used for every
  `application/ld+json` block (`seo.js`, `calendar.js`, `gauge.js`,
  `burnban-history.js` and the five `src/pages/` files); `esc()` the AirNow
  names and the wind direction. Pin in `test-display` with a calendar
  fixture whose title holds `</script>`. No CSP digest changes: JSON-LD is
  not a hashed script.

### UI-11 (Medium): four Markdown pages print the fallback UV value without naming its source

- **Evidence.** Rendered with the harness with `uv.source` set to
  `uvindexapi`, and again to `openuv`: the Markdown of `/` and `/es` prints
  "UV tomorrow: 11 (Extreme)" and of `/weather` and `/es/weather` "[Peak UV
  tomorrow](…/uv): Extreme (11)", and none of the four names uvindexapi.com
  or OpenUV.io. Their HTML forms, and both forms of `/uv`, do.
  `test-uv-fallback` pins only the HTML of those four.
- **Why it matters.** uvindexapi.com's terms (dated 2026-01-17) require "a
  visible link to uvindexapi.com on any page where the UV Index data is
  displayed" (CC BY-SA 4.0). The site's Markdown is the form it offers
  agents (`Link` header, `llms.txt`). By the code this happens every night,
  not only in an outage: EPA's hourly product is down every night until
  about 3:15 AM CT (`uvNightlyGap()`;
  `carryUvToday()`'s comment says the source switches at least twice a day),
  and the chain answers those hours from uvindexapi.com; `/api/health`'s
  `uv` row last changed at 3:15 AM today. For OpenUV the same lines would
  carry its numbers into the agent-facing form unnamed.
- **Fix.** Add `uvAttributionMd(lang, src)` beside `uvAttributionHtml()`
  and print it in the home and weather Markdown whenever `uvAltSource()` is
  set; extend `test-uv-fallback`'s surface loop to Markdown.

### DATA-10 (Medium): a Connecticut football recap is on `/news` as Crosby news

- **Evidence.** `/news`, `/api/news`, the home page and MCP
  `get_crosby_news` list "Game Recap: Varsity Football Crosby High School
  vs. Derby High School" (NFHS Network, Nov 2). The linked NFHS page's own
  `SportsEvent` JSON-LD gives the game's location as Derby, CT
  (`addressRegion: "CT"`), home team Derby High School, away team Crosby
  High School, Oct 30: Crosby High School of Waterbury, Connecticut.
- **Why it matters.** The routine counts any headline containing "crosby
  high" as core Crosby (`REQUIRE`, `scripts/fetch-news.mjs:37-40`) and
  relies on "waterbury" appearing to reject this school (`GEO_REJECT`, the
  comment at `:57`). NFHS headlines name neither town, so they pass.
- **Fix.** Treat "crosby high" without Texas context as `maybeCore` (the
  model's higher bar in `news-ai.mjs`), or reject NFHS items naming a
  Connecticut opponent; add this headline to `test-fetch-news`. Hide the
  live item with the `/news?admin=` nuke until the routine's next run.

### SEC-8 (Medium): Cloudflare Page Shield makes a sample of browsers report to Cloudflare

- **Evidence.** The zone's Page Shield (client-side resource monitoring)
  setting, read at 18:08: `{"enabled": true, "use_cloudflare_reporting_endpoint":
  true}`, last changed 2026-05-30. Cloudflare's documentation ("How it
  works", "CSP HTTP header format", read today): with monitoring on,
  Cloudflare "automatically adds a `content-security-policy-report-only`
  HTTP header to a sample of HTML responses", of the form `script-src
  'unsafe-inline' 'unsafe-eval'; connect-src 'none'; report-uri
  https://csp-reporting.cloudflare.com/cdn-cgi/script_monitor/report?…`,
  and the "browser sends violation reports to Cloudflare"; it "may also
  omit the resource monitoring header from requests identified as automated
  traffic". In Chromium, on some loads of `/` and `/alerts` (Lighthouse
  17:30–17:32; a capture at 17:32), the browser reported report-only
  violations of exactly that policy: `worker-src` for `/sw.js` (the policy's
  `script-src` has no `'self'`) and `connect-src` for
  `/api/push/vapid-key` (`connect-src 'none'`). The Worker sends no such
  header, and 30 curl samples and 23 Chromium samples, all with the bot
  User-Agent, did not receive it.
- **Why it matters.** Same class as the 2026-11-30 audit's SEC-1 (NEL),
  which was turned off because `/privacy` says Cloudflare's request logs are
  "not something this site adds to your browser". This is exactly that: on
  a sampled page view the visitor's browser sends Cloudflare a report
  carrying the page URL for each blocked connection (`/`, `/weather` and
  `/alerts` in both languages register the service worker; `/alerts` also
  fetches the VAPID key). The site loads
  no third-party script, so the monitoring has nothing to find.
  `/verify-site`'s edge check greps for `nel`, `report-to` and
  `speculation-rules` with the bot User-Agent, so it cannot see this.
- **Fix.** Owner's choice, as with NEL: turn resource monitoring off
  (`PUT /zones/{zone}/page_shield` with `{"enabled": false}`, a zone change
  reversible the same way), or disclose it on `/privacy` in both languages.
  Then add `content-security-policy-report-only` to the `/verify-site` edge
  grep, run it with a browser User-Agent and several samples, and record
  the setting in `docs/ops/cloudflare-zone.md`.

### UI-12 (Low): the tab row hides the current page's tab on `/alerts` at phone widths

- **Evidence (Playwright, 17:10).** The six tabs need 379 px in English and
  391 px in Spanish; the row gets the viewport minus 32 px. On `/alerts`
  and `/es/alerts` the current tab ends past the row's right edge at 320,
  360, 375 and 390 px; on `/uv` and `/es/uv` at 320 px. `chrome.js`'s
  comment expects the row to fit from about 390 px.
- **Why it matters.** `/alerts` is the page that matters in a storm, and on
  most phones its tab row shows no marked page and no cue that it scrolls.
- **Fix.** Let the row wrap below about 400 px, or tighten the tab padding
  (0.7 rem each side is 134 px of the 379) so six fit at 375 px; pin the
  current tab's visibility at 320 and 375 px in `test-layout`.

### SEC-6 (Low): push dispatch spends one KV read per subscription

- **Evidence.** `pushSevereAlerts()` (`src/push.js:152-188`) reads each
  subscription with its own `get()`, and deletes each pruned one, inside
  the cron invocation; the rest of the tick (feed writes, D1 cached reads,
  the MCP rollup's list, get and delete over 30 shards today,
  `cron_status`) runs after it. Cloudflare's KV limits page (read today)
  allows 1,000 operations per invocation and counts a bulk `get()` of up to
  100 keys as one. At the 800 cap the dispatch alone takes about 800, so a
  warning that also prunes a few hundred dead subscriptions would push the
  tick past the limit and fail the feed writes after it. `sendPush()` has
  no timeout, so one slow push service delays every later subscriber. A
  real browser can mint genuine FCM subscriptions with the public VAPID
  key, so the cap can be filled to lock others out (4 stored today).
- **Fix.** Read subscriptions with bulk `get()` in pages of 100; give
  `sendPush()` an `AbortSignal.timeout`; optionally dispatch through a
  Queue so one invocation's budget never decides who is warned.

### LIVE-6 (Low): upstream fetches have no timeout

- **Evidence.** Of the Worker's 21 upstream `fetch()` call sites, only the
  two added for UV (`src/features/air.js:95,188`) pass a `signal`. NWS (`getJson()`,
  four calls, first in every tick), NWPS, USGS, NHC, TranStar, HHD, the
  Forest Service, Crosby ISD, the Water Quality Portal, AirNow and the
  push services do not. The cron fetches them feed after feed in one
  invocation, and a page's cold warm fetches inline.
- **Why it matters.** One upstream that accepts a connection and never
  answers holds the rest of the tick behind it. It has not happened in
  production (wall time p99 at most 29.5 s on any day since Dec 1), but it
  is the likely cause of CI-10.
- **Fix.** Pass `AbortSignal.timeout()` (8–10 s, as the UV calls do) in
  `getJson()` and each fetcher, so a hung upstream throws and the
  last-good-snapshot path takes over.

### DATA-9 (Low): Jack's Ditch mixes sensor depths, unlabelled

- **Evidence.** USGS publishes four temperature and four oxygen series for
  Lake Houston at Jack's Ditch at the same moment, at 1, 6, 12 and 14 ft
  (`web_description`, time-series metadata). At 16:00 UTC `/fishing` showed
  oxygen 9.5 mg/L, which only the 6 ft sensor read, and 59 °F, which is the
  12 ft or 14 ft sensor (both 15.2 °C; the 1 and 6 ft sensors read
  15.3 °C, 60 °F); the 1 ft oxygen sensor read 9.7 mg/L. `fetchFishing()` keeps the
  first series in response order on a timestamp tie
  (`src/features/fishing.js:99-102`).
- **Fix.** Prefer the shallowest series (fishing is mostly near the
  surface) by its time series id, or label the depth on the page.

### UI-13 (Low): push notifications are English for Spanish subscribers

- **Evidence.** `SW_SCRIPT` composes every notification in English ("Crosby,
  TX weather alerts are on", "A severe weather alert may be active") with
  the NWS event name untranslated, and opens `/alerts`
  (`src/assets/sw-script.js:111-142`), also for a subscription made on
  `/es/alerts`.
- **Fix.** Record the page language at subscribe time (the service worker
  can keep it in its cache storage) and compose Spanish text, with event
  names through the existing hand dictionary, opening `/es/alerts`.
  `SW_SCRIPT` is served verbatim, so `/sw.js` changes; no CSP digest does.

### CI-9 (Low): `npm audit` reports 3 high through wrangler 4.169.0

- **Evidence.** One advisory, `ws` 8.0.0–8.22.2 (GHSA-37g9-w4hg-h9qr, memory
  exhaustion through unbounded pong replies), via `miniflare` in wrangler up
  to 4.170.0. wrangler 4.171.0 depends on miniflare 5.20261201.0-beta,
  outside the affected range. No Dependabot alert is open for it.
- **Why it matters.** Dev-only: `ws` serves `wrangler dev`'s local socket,
  and nothing in `package.json` ships (`.claude/rules/ci.md`).
- **Fix.** Raise wrangler in `package.json`, the lockfile and
  `deploy.yml`'s `wranglerVersion` together (`check-ci-pins`).

### CI-10 (Low): "Browser tests" was red on #349 and #349 merged

- **Evidence.** On #349's PR run and its merge run (Dec 10), the
  non-required "Browser tests" job failed: `test-sw-offline` timed out
  after 30 s waiting for `networkidle` on `/`. It passes here today. The
  test runs `wrangler dev --local` with an empty local KV, so `/` cold-warms
  every feed from the live upstreams, with no timeouts (LIVE-6), so one slow
  upstream fails it.
- **Why it matters.** `CLAUDE.md` asks for that job to be read before
  merging a change to page markup, which #349 was (titles). A test that
  fails on upstream weather teaches the reader to ignore it.
- **Fix.** Seed the local KV from `scripts/fixtures/kv/` before starting
  `wrangler dev` (as the harness does for the other tests), so the test
  needs no network. Making the job required is a branch-protection setting,
  so it is the owner's step (a session gets 403 on repository settings).

### DOC-3 (Low): four statements the code or the data contradict

- `src/cron.js:7-16`: "calendar ~24h (Crosby ISD's calendar changes
  rarely), and / and burnban every tick". #341 made it about every three
  hours (`calendarDue()`), and the line repeats "and".
- `pollen-watch.yml`'s comment and `docs/pages/pollen.md` say the watch runs
  5 to 14 hours after the 17:23 UTC slot; the ten runs since Dec 1 were
  1.5–21.1 h late, five over 14 h, and the Dec 2 slot never ran.
- `src/features/rain.js:22-23` says the second precipitation series "began
  2026-07-13"; USGS's metadata says 2026-08-17.
- `src/features/air.js:291-295` says that during EPA's nightly 404 "the
  daily peak still answers, the site shows it". Since #344 the chain asks
  uvindexapi.com first, and shows its hourly rows whenever it answers.

### DOC-4 (Low): the documented branch protection is not the live one

- **Evidence (GET, 17:29).** The ruleset `new-relo-main-ruleset` requires
  "Build check (dry-run)", "Syntax check", "Analyze (actions)" and
  "Analyze (javascript-typescript)", with
  `strict_required_status_checks_policy: false` and no `code_scanning`
  rule. Classic protection (`branches/main/protection`, readable from this
  session) requires "Syntax check", "Build check (dry-run)" and "CodeQL",
  with `strict: true`. GitHub applies the union: five required contexts,
  and the branch must be up to date with `main`.
- **What the repository says.** `CLAUDE.md`: "The two required checks are
  'Syntax check' and 'Build check (dry-run)'". `docs/ops/ci-cd.md:405-447`:
  the ruleset is strict and carries a `code_scanning` rule; "Deliberately
  not the `CodeQL` check run added as a `required_status_check`";
  "`Analyze (javascript-typescript)` / `Analyze (actions)` are NOT required
  anywhere"; a session "cannot read the classic settings (… 403)".
  `docs/ops/github-security.md:64-73`: "CodeQL's workflow is advisory only;
  do NOT add it to branch protection as a required check".
- **Why it matters.** A fixing session plans merges from these files. The
  three CodeQL checks are GitHub-run Actions jobs too, so they are also
  stopped by CI-8. Whether the settings or the docs are what the owner
  intends is the owner's call; the docs should say what is live.
- **Fix.** Rewrite the protection section of `docs/ops/ci-cd.md`, the
  CodeQL lines of `docs/ops/github-security.md` and `CLAUDE.md`'s
  "Workflow" line from the live settings, or have the owner restore the
  documented ones.

## Proposed PR batches

`CLAUDE.md`: "One change per PR, verified live before the next. An audit's
non-critical findings share one PR, two at most." Nothing can merge until
CI-8 is cleared.

0. **Owner, first:** CI-8 (GitHub billing). Then let #350 and #351 run.
   SEC-8's zone setting (monitoring off, or keep it and disclose it).
   Optionally, the owner may have DATA-7 deployed by hand from its branch
   (`/deploy`) before CI-8 clears, accepting that production would run
   code not yet on `main` until the PR merges.
1. **DATA-7 alone, first**, because the page has been wrong for 13 days: the
   selector, the date-honest species note, the test fixture, the record
   backfill, `docs/pages/pollen.md`, closing #348.
2. **Site code** (`src/`, its tests, `docs/pages/`, `docs/endpoints/`):
   DATA-8, SEC-7, UI-11, UI-12, SEC-6, LIVE-6, DATA-9, UI-13, and DOC-3's
   `cron.js`, `rain.js` and `air.js` lines. Touches `/sw.js` (UI-13) but no
   CSP-hashed script.
3. **Routine and CI** (`scripts/fetch-news.mjs` and its test,
   `.github/workflows/`, `package.json`, the lockfile, `.claude/rules/ci.md`,
   `docs/pages/pollen.md`, `docs/ops/ci-cd.md`, `docs/ops/github-security.md`,
   `CLAUDE.md`, `.claude/skills/verify-site/SKILL.md`,
   `docs/ops/cloudflare-zone.md`, and `src/pages/privacy.js` if SEC-8 is
   disclosed): CI-7, DATA-10, CI-9, CI-10, DOC-3's Pollen watch line, DOC-4,
   SEC-8's documentation.

Any new test goes into `.github/workflows/deploy.yml` (`CLAUDE.md`,
"Tests"), and each check is mutation-tested as `CLAUDE.md` describes.

## Owner decisions raised, not findings

- **OpenUV.io's terms and the cloud adjustment.** Its terms of service list
  "modify … prepare derivative work(s) or adaptation(s)" among the things a
  licensee may not do, while its FAQ invites apps to correct its clear-sky
  value for cloud (the code quotes the FAQ). The site applies the FAQ's
  factors (#346). Whether the FAQ is enough permission is the owner's call;
  OpenUV has not been called yet (no `openuv` key in KV).
- **OpenUV.io's numbers in the Markdown form.** `uvForExport()` keeps them
  out of `/api/weather` and MCP; the Markdown of `/uv` (and, once UI-11 is
  fixed, of `/` and `/weather`) still carries them to agents. Its terms
  allow display to "individual end-users of your application(s)" and forbid
  transfer "outside of your application(s)". Whether a page's Markdown form
  is inside the application is a reading of their terms.

## Checked and clean

- Local gates: syntax over `src/`, all 38 check and test scripts (the three
  browser tests included), `npm ci`, `wrangler deploy --dry-run` (864.05
  KiB, 242.54 KiB gzipped). Every script is a step in a workflow.
- All 60 sitemap pages: 200, one `<h1>`, HEAD, `Vary: Accept`, ETag 304,
  both Markdown forms, PUT 405, self-canonical, unique titles (70 or fewer)
  and descriptions (65–158), `og:locale`, no `Last-Modified`.
- All 38 non-page routes: right status and type, DELETE 405, 304 on every
  ETag; one-hop redirects; 404s; security headers. For the bot
  User-Agent the edge adds nothing (headers and bytes); for a sample of
  browsers it adds Page Shield's header (SEC-8).
- Feeds against upstreams: NWS 7-day, hourly and alerts; NWPS for six
  gauges; NHC; the Forest Service for Harris and seven neighbours; TranStar
  with a looser independent pattern; Crosby ISD for ten days; USGS rain by
  Central day; eight of nine USGS fishing stations exactly.
- KV: 48 keys, the `/kv` skill's set (30 `mcpm:` shards, 4 `push:`, the
  orphan `indexnow_state`); no `openuv` key yet.
- D1: no pending migrations; rain 96 readings a day and gauges six a day
  for every day since Nov 30.
- Worker analytics since Dec 1: no error status, CPU p99 at most 114 ms.
- `/openapi.json` (3.1.0, info 1.7.0): all 11 `/api/*` bodies valid.
- MCP: 1.10.0, 17 tools, each answering and matching its page.
- Browser (Chromium, 60 pages): no page error, CSP violation, third-party
  request or cookie; no sideways scroll at 320, 390 or 1280 px; axe 4.14.1
  clean in light and dark, with the menu open and at 1280 px.
- The Nu HTML checker: no message on the 60 pages.
- Spanish: no unmarked English sentence on the 30 `/es` pages; the new
  Spanish strings read correctly.
- Escaping: every third-party string the fuzz reached (1,034 of them,
  outlet names and categories included) is escaped except the three places
  in SEC-7; news links are `http(s)` by construction.
- Zone, DNS, DNSSEC, CAA, DMARC, DKIM, DNS-AID, certificates: as recorded.
- `/emergency`: five of seven numbers confirmed on the agencies' own sites.
- Lighthouse: `/` 100/100/96/100 and `/alerts` 99/100/96/100
  (performance, accessibility, best practices, SEO); LCP under 1 s.

## Not checked, and why

- **AirNow's actual response to the Worker** (DATA-8): only a deployed
  canary can read it, and this audit deploys nothing.
- **The FEMA helpline and the CAER line** on `/emergency`: fema.gov
  answered the container 403 and disasterassistance.gov's home page shows
  no number; ehcma.org served a Cloudflare bot challenge.
- **The admin views** (`ADMIN_KEY`) and **secret-scanning alerts** (the
  session's GitHub proxy refuses that path, as before).
- **Web Push end to end**: no severe warning was active, and subscribing a
  browser would write to production KV.
- **Safari/WebKit**: only Chromium is installed.
- **Page Shield's header in a response this audit could read**: it is
  sampled and may be withheld from automated traffic, so 53 bot-labelled
  samples never carried it; the evidence is the browser's own violation
  reports and Cloudflare's documentation (SEC-8). An ordinary browser's
  DevTools on `/alerts`, reloaded a few times, would show it.
- **The uvindexapi.com and OpenUV.io paths live**: EPA's hourly product was
  up throughout; the nightly switch is read from the code and the `uv`
  health stamp, not observed.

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
- **16:55–16:56 Build.** `npm ci` then `npx wrangler deploy --dry-run`
  (wrangler 4.169.0): pass, 864.05 KiB, 242.54 KiB gzipped, bindings
  `WEATHER`, `DB`, `ASSETS`, `MCP_METRICS`, `SITE_METRICS`. `npm audit`: 3
  high, all one advisory (`ws` 8.0.0–8.22.2, GHSA-37g9-w4hg-h9qr) through
  `miniflare` in wrangler ≤ 4.170.0 (dev-only; see CI-9).
- **16:55 `/api/health`.** Cron 0.2 h ago; every feed `ok` except
  **pollen: `ok: false`, "HHD pollen index listed no count pages", content
  unchanged since Dec 2 (313.7 h)**. Push: 4 subscriptions of 800.
- **16:55–16:56 Pollen.** `/api/pollen` serves `countDate` 2026-12-02.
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
  CodeQL fix; #351, a `claude.yml` change), four News fallback runs (Dec
  12–15), both Pollen watch runs, and the scheduled code scan (CI-8); the
  annotations were read on every one at 17:19. The last deploy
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
- **17:04–17:05 NWS.** `gridpoints/HGX/75,101` forecast (generated
  17:04:59) and hourly, and alerts by point, against KV `weather` (written
  17:00:19): 14 periods identical in name, temperature and text; 48 hourly
  values identical; no alerts either side. KV's first hourly period (10 AM)
  had ended; `/api/weather` `hourly[0]`, `/hourly` Markdown and MCP
  `get_forecast {"hours": 2}` all begin at 11 AM (API-5 holds).
- **17:05 NWPS**, six gauges: stage, flood category and every threshold
  identical to `/api/water`. Goose Creek's newest NWPS reading was 08:00
  UTC; `/water` prints it "as of 2:00 AM CT".
- **17:05–17:06** NHC: no storms; `TWOAT.xml`'s outlook item still the
  Nov 30 23:09:57 issue, equal to `outlookIssued`. Forest Service layer:
  Harris and all seven neighbours "No", equal to `/api/burn-ban`.
  TranStar: 24 incidents and 138 closures upstream; a looser pattern than
  the site's (any US-90, FM-2100, FM-1942, IH-10 East, Crosby, Huffman or
  Highlands mention) adds only US-90 Alternate in southwest Houston, IH-10
  East frontage work at McCarty and Wayside, and an accident before
  Normandy St, all outside the corridor; the site keeps the one relevant
  closure.
- **17:06** Calendar (DATA-6 re-check): KV `calendar` written 15:45 UTC,
  1.3 h old; for Dec 15–24 it holds the same 49 entries as the feed parsed
  with the site's `parseIcs()`.
- **17:06 USGS rain.** The station publishes two precipitation
  series. The site reads the one USGS flags `primary: "Primary"` ("Weather
  Station"), and its Central-day sums for Dec 11–15 (0.02, 0.20, 0.62, 0,
  0 in) equal `/rain`. The other series (unflagged, from 2026-08-17) read
  0.29 and 0.74 in on Dec 12–13; the code comment says that series "began
  2026-07-13", USGS's metadata says Aug 17 (wording only).
- **17:06–17:07 Fishing.** Eight of nine stations equal USGS's latest
  values. Lake Houston at Jack's Ditch publishes four temperature and four
  oxygen series at the same moment, a profile at 1, 6, 12 and 14 ft
  (USGS's `web_description`); `/fishing` shows oxygen from the 6 ft sensor
  (9.5 mg/L) and temperature from the 12 ft one (59 °F), unlabelled,
  because `fetchFishing()` keeps the first series in response order on a
  timestamp tie (DATA-9).
- **17:07 GitHub security.** Ten open code-scanning alerts, all
  `js/incomplete-url-substring-sanitization` (high) in
  `scripts/test-uv-fallback.mjs`, opened Dec 2; PR #350 fixes them and
  cannot run CI (CI-8). No open Dependabot alert, though `npm audit`
  reports GHSA-37g9-w4hg-h9qr; wrangler 4.171.0 depends on miniflare
  5.20261201.0-beta, outside the affected range (CI-9). Open issues: #348
  and nine `backlog`/untagged, none new besides #348.
- **17:07 Zone** (GET only): SSL strict, TLS 1.2 minimum, HSTS
  without preload, NEL off, Speed Brain off, the three rewriters off; the
  redirect rule, the shared rate-limit rule and the documented skip rule for
  `160.79.104.0/21` exactly as `docs/ops/cloudflare-zone.md` describes.
- **17:08 DNS and certificates** (DNS over HTTPS): DNSSEC validates
  (DS and DNSKEY present, AD set); CAA names six CAs plus an `iodef`; DMARC
  `p=reject` with two `rua`; SPF `~all` (settled); DKIM `sig1` resolves;
  both DNS-AID SVCB records and the MCP registry TXT present. The zone's
  certificate packs: Google Trust Services, expiring 2027-02-07 and
  2027-02-21, a Sectigo backup issued. (The certificate seen from the
  container is the session proxy's.)
- **17:08–17:09 Nu checker** (`vnu-jar` 26.12.12) on the 60 saved pages: no
  message of any level. **Ajv 2020** against `/openapi.json` (3.1.0, info
  1.7.0): all 11 `/api/*` bodies valid; #344's `attribution` and `license`
  fields are in the schema.
- **17:09 Docs drift.** Only `src/cron.js:7-16` is stale: it still
  says "calendar ~24h (Crosby ISD's calendar changes rarely), and / and
  burnban" (DOC-3). The Last-Modified statements across `docs/` match the
  code.
- **17:09–17:10 Escaping, all pages.** With the harness, put an HTML and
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
- **17:10** Admin routes: `timingSafeEqual`, fail closed with no
  secret. Both image proxies pinned to fixed hosts. Service worker: the
  push text, title and target (`/alerts`) are English for every
  subscriber, including those who opt in on `/es/alerts` (UI-13).
- **17:08–17:11 Browser pass** (Playwright Chromium, bot User-Agent,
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
- **17:13–17:15 `/emergency` numbers** against the agencies' own sites:
  Poison Control (poison.org), CenterPoint electric and gas
  (centerpointenergy.com), the Red Cross (redcross.org) and the Harris
  County Sheriff ((713) 221-6000 on harriscountyso.org, read with
  Playwright) confirmed. FEMA's helpline: disasterassistance.gov's home page
  shows no number and fema.gov answers the container 403. The CAER line
  (281-476-2237): ehcma.org serves the container a Cloudflare bot
  challenge, a web search found no page with the number, and Seabrook's
  official emergency page links CAER Online without one. Those two stay
  unconfirmed here.
- **17:15 The 2026-12-01 fixes, live.** UI-8: the `/es/traffic`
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
- **17:16–17:18** `test-sw-offline` read: it boots `wrangler dev --local`
  with an empty local KV, so `/` cold-fetches every feed (CI-10). Upstream
  call sites listed: 21, two with a timeout (LIVE-6). TTFB, three samples
  on twelve routes: 0.14–0.74 s through the session proxy, `/rain` slowest.
  GitHub's "Triggering a workflow from a workflow" page read for CI-7.
- **17:17–17:20** Wrote the summary, index, re-check table, findings,
  batches and re-run commands.
- **17:20–17:25 Review and follow-up checks.** An independent review of the
  draft raised ten points; each was checked. No line on the AQI path has
  changed since #292 (Nov 16), and a single modeled reading can set a
  day's maximum in `aqi_daily`, so DATA-8 now claims "at least part of
  every day" plus every sample during the audit (17:00, 17:02, 17:23
  modeled). The
  pollen index's second page lists Dec 3 as `/node/14046` and
  `/node/14021`, undated; 14021 parses as the measured count, so all nine
  missing counts exist, and the DATA-7 fix must handle undated links.
  `/api/pollen`'s `updated` (Dec 8 14:31 UTC) shows the six quiet days
  before the feed turned `ok: false`. The NFHS page's own `SportsEvent`
  JSON-LD places the game in Derby, CT. The escaping fuzz re-run with
  `source` and `category` poisoned too (1,034 strings): no new page. The
  index's batch numbers now match "Proposed PR batches", CI-8 notes the
  hand-deploy route as the owner's call, and the log times were reconciled
  against the commit times.
- **17:25–17:26 Discovery, sitemap, privacy.** The digest
  `/.well-known/agent-skills/index.json` publishes equals the SHA-256 of
  the served `SKILL.md`; the server card and `server.json` both say 1.10.0;
  `security.txt` expires 2027-10-01. The sitemap dates each feed page by
  its content's last change (`/pollen` Dec 2, `/tropics` Nov 30, `/uv`
  09:15 UTC today). D1 `hits`: `agent` holds 24 fixed classes and `ref` 9
  (none, internal, other-site, six named engines and assistants); paths
  outside the page set are bucketed (`(other)`, `(icons)`, `(well-known)`,
  `(api-other)`) or are the named routes; retention 400 days. Matches
  `.claude/rules/privacy.md`.
- **17:26** For DATA-5, the pre-noon state in detail: `/api/calendar`'s
  all-day Dec 15 entries are "BES 12 days of Holiday Dress Up!", "BES
  Holiday Parties", "CKC 12 Days of Christmas - Flannel Day", "Final
  Exams" and "NES 12 Days of Christmas" ("Final Exams" also on Dec 16 and
  17, so "Flannel Day", Dec 15 only, is the marker for the HTML and MCP
  surfaces: once on `/calendar` and the home card, twice in the MCP
  answer). A background job captures the same four surfaces at 18:05:30
  UTC.
- **17:27 MCP error paths and the modern era.** `get_forecast
  {"hours": -3}`: `isError` with "must be a whole number from 1 to 48";
  an unknown tool: -32602; a broken body: -32700. `server/discover` at
  2026-07-28 without `Mcp-Method`: -32020 "Header mismatch"; with it and
  without client capabilities: -32602; with both: four supported versions,
  1.10.0. The server's `instructions` advertise "a measured air-quality
  index (EPA/AirNow)" while `get_air_quality` correctly says "Modeled
  estimate" (DATA-8).
- **17:27** EPA `getEnvirofactsUVHOURLY/ZIP/77532`: 7 AM–5 PM values
  0, 0, 1, 2, 3, 3, 3, 2, 1, 0, 0, equal to KV `weather.uv.hourly`.
- **17:28** uvindexapi.com, one request for Crosby's coordinates: `ok`,
  `America/Chicago`, 144 hourly rows, today's peak 3. The overnight
  fallback (UI-11) has data to serve.
- **17:28** From the saved pages: 84 JSON-LD blocks, all parse (types
  Organization, WebSite, BreadcrumbList, Event, WebPage, AboutPage,
  ContactPage, Dataset; no forecast, rating or FAQ schema); all 60 pages
  carry `en-US`, `es-MX` and `x-default` alternates pointing at the right
  pair.
- **17:28–17:29 Branch protection** (GET only): the ruleset's rules and
  the classic protection, both readable; they differ from the repository's
  account of them (DOC-4). `.github/dependabot.yml` present.
- **17:30–17:33 Lighthouse 12** (installed with `npx` into the npm cache,
  run on the preinstalled Chromium with `--emulated-user-agent` set to the
  bot): `/` performance 100, accessibility 100, best practices 96, SEO 100,
  LCP 0.9 s, CLS 0, TBT 10 ms; `/alerts` 99, 100, 96, 100, LCP 0.8 s, CLS
  0.066 (one `<div>`, below the 0.1 "good" line). The 4 best-practice
  points are Chrome "inspector issues": with the service worker allowed,
  Chromium here reports report-only CSP violations, `worker-src` for
  `/sw.js` and `connect-src` for `/api/push/vapid-key`. No response from the
  site carries a report-only policy (curl, and Chromium's own view of the
  headers on `/`, `/alerts`, `/weather`, `/sw.js` and the VAPID route).
  First put down to the sandbox's managed Chromium policies; at 18:07–18:10
  traced to Cloudflare Page Shield instead (SEC-8). Lighthouse lets the service worker register, so its precache
  requests may have gone out without the bot User-Agent.
- **18:05:30** The scheduled capture, at 12:05 PM CST: `/api/calendar`
  still lists all five all-day Dec 15 entries, and "Flannel Day" is still
  on `/calendar` (1), the home card (1) and the MCP answer (2), as before
  noon. DATA-5 holds. At the same minute `/api/air` was still modeled
  and `/api/pollen` still served Dec 2.
- **18:07–18:10 Review follow-ups.** Page Shield read from the zone API
  (enabled, Cloudflare reporting endpoint); 30 curl samples of `/alerts`
  with the bot User-Agent: no report-only header; 20 fresh Chromium
  contexts and three more loads with the service worker allowed: none
  either; Cloudflare's client-side security docs describe the sampled
  header and its omission for automated traffic, and its directives match
  the violations Chromium reported (SEC-8). `.github/scripts/pollen-watch.mjs`
  scopes to `pollen-mold` hrefs, so it shares the `/node/` blind spot
  (DATA-7's fix updated).
- **18:11** `wrangler tail crosbynews` to read the 18:15 cron's AirNow log
  line: refused by the Cloudflare API (code 10013), and the same for a
  direct `POST …/tails` with each of the three tokens (DATA-8).
- **18:12** Finished. Raw captures (sweeps, upstream copies, browser and
  Lighthouse results) stay in the session scratchpad, not the repository.

## Re-run commands

Every live request uses the bot User-Agent:

```bash
UA='Mozilla/5.0 (compatible; CrosbyNewsVerifyBot/1.0; +https://crosbynews.com/)'
```

DATA-7 (expect today's weekday date, or Friday's at a weekend, and
`pollen.ok: true`):

```bash
curl -s -A "$UA" https://crosbynews.com/api/pollen | python3 -c "import sys,json; print(json.load(sys.stdin)['countDate'])"
curl -s -A "$UA" https://crosbynews.com/api/health | python3 -c "import sys,json; print(json.load(sys.stdin)['feeds']['pollen'])"
curl -sL https://www.houstonhealth.org/services/pollen-mold | grep -oiE 'href="[^"]*pollen-mold[^"]*[0-9]{4}"' | sort -u
```

DATA-7, the selector against a saved index (save as a `.mjs` file outside
the repository; expect the newest count, not `null`):

```js
import { readFileSync } from "node:fs";
import { pollenNewestFromIndex } from "/home/user/new-relo/src/features/pollen.js";
console.log(pollenNewestFromIndex(readFileSync(process.argv[2], "utf8")));
```

CI-8 and CI-7 (expect runs that started; after a Pollen watch issue, a
`claude.yml` run with event `issues`):

```bash
gh api "repos/reloru/new-relo/actions/runs?per_page=10" --jq '.workflow_runs[] | [.name, .event, .created_at, .conclusion] | @tsv'
gh api "repos/reloru/new-relo/actions/workflows/claude.yml/runs?per_page=5&event=issues" --jq '.workflow_runs[] | [.created_at, .conclusion] | @tsv'
```

DATA-8 (expect `measured: true`, or `air.ok: false` with AirNow's status
while it is not):

```bash
curl -s -A "$UA" https://crosbynews.com/api/air | python3 -c "import sys,json; a=json.load(sys.stdin)['airQuality']; print(a['measured'], a['source'], a['nearbyMonitor'])"
npx wrangler d1 execute crosby-record --remote --command "SELECT day, measured FROM aqi_daily ORDER BY day DESC LIMIT 7"
```

SEC-7 and UI-11 use the harness. The scripts this audit ran are short:
`xss.mjs` put `"'><img src=x onerror=alert(1)></script><svg onload=1>` into
every string of every KV fixture (`createHarness({ mutate })`), rendered
each `PAGES` path in both languages and both forms, and printed the 220
characters before each unescaped hit; `uv-surfaces.mjs` rendered every page
three times with `weather.uv` set to EPA rows, `source: "uvindexapi"` rows
and `source: "openuv"` rows with different values, and listed the outputs
that change with the source and whether each names it.

DATA-10:

```bash
curl -s -A "$UA" https://crosbynews.com/api/news | python3 -c "import sys,json; [print(i['source'], '|', i['title']) for i in json.load(sys.stdin)['items']]"
```

UI-12 (Playwright; expect `true` for each once fixed):

```js
// for w of [320, 360, 375, 390] and u of ["/alerts", "/es/alerts", "/uv", "/es/uv"]
const n = document.querySelector("nav.tab-row"), a = n.querySelector("[aria-current]");
a.getBoundingClientRect().right <= n.getBoundingClientRect().right + 1;
```

DATA-9 (four oxygen and four temperature values at one stamp; compare the
one `/api/fishing` shows):

```bash
curl -s "https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items?monitoring_location_id=USGS-$(curl -s -A "$UA" https://crosbynews.com/api/fishing | python3 -c "import sys,json; print([s['id'] for s in json.load(sys.stdin)['stations'] if 'Jack' in s['spot']][0])")&parameter_code=00010,00300&f=json" | python3 -c "import sys,json; [print(f['properties']['parameter_code'], f['properties']['time_series_id'][:8], f['properties']['value']) for f in json.load(sys.stdin)['features']]"
```

CI-9: `npm audit` (expect 0 vulnerabilities).

The browser pass is the earlier audits' method: Playwright Chromium with the
bot User-Agent and service workers blocked, axe-core injected in a context
with `bypassCSP: true`, the Nu checker from the `vnu-jar` npm package, and
Ajv 2020 with formats against each `/api/*` 200 schema in `/openapi.json`,
all installed in the session's scratchpad, not the repository.
