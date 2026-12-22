# Full site audit — 2026-12-22

A full audit of crosbynews.com and this repository, three days after the
2026-12-19 audit. Nothing had merged since (`main` at `3025e6d`, #382), so this
one looked where the earlier ones had not: what the site does while a warning is
active, what happens to it when an upstream is slow, the whole warning record
against its archive, every page at future dates, and every outbound link.

Started Tuesday 2026-12-22 09:45 UTC (3:45 AM CST), on branch
`cc/determined-einstein-5nkqxa`.

## Rules of engagement

- The read-only half changed nothing in production. The fixes are in the same
  pull request as this file, as `CLAUDE.md` asks, and are verified live after
  the merge deploys them.
- Requests to crosbynews.com sent the bot User-Agent from `CLAUDE.md`, and the
  browser passes blocked service workers. D1 was read with `SELECT`, KV with
  `list` and `get --remote`, Cloudflare and GitHub with reads. No `POST` went
  to `/api/push/*` or `/api/news/*`.
- The one production write outside the deploy is the record correction in
  DATA-12, through the committed backfill script, simulated first on a copy.
- IDs continue the earlier audits' numbering (highest before: API-6, CI-10,
  DATA-11, DOC-5, LIVE-8, PERF-1, SEC-8, SEO-3, UI-13).

## Summary

**Two high-severity findings, both in how the site handles an active warning.**
No warning was in effect during this or the last three audits, so none of them
saw the pages in that state. The rest of the site is healthy: all 49 local
checks pass, all 68 pages and 45 other routes answer as documented, every API
and MCP body matches its schema, axe and the Nu checker report nothing, and the
Worker logged 0 errors in 30,371 invocations since the last deploy. The five
fixes of 2026-12-19 hold.

### Index

| ID | Sev. | Finding |
|---|---|---|
| UI-14 | High | "In effect until" printed when the NWS message expires, not when the warning ends: hours to days too early |
| LIVE-9 | High | One slow NWS forecast call discarded the active alerts and their push. 18 of 456 refreshes were lost in five days, after none in the nine days measured before the 10-second timeout. An empty list was shown as an all-clear however old it was |
| LIVE-10 | Medium | Every NWS update to a warning would wake every push subscriber again and stack another notification |
| DATA-12 | Medium | "Issued" was the time a flood or watch was due to begin: the wrong day on 25 of 51 river flood warnings and 323 of 1,093 zone events |
| UI-15 | Medium | The school calendar repeated: 39 of `/calendar`'s 60 entries, all three on the front page and 14 of MCP's 15 were one winter break |
| UI-16 | Low | `/traffic` linked DriveTexas at `https://www.drivetexas.org/`, which does not answer over HTTPS |
| DATA-13 | Low | An alert issued and cancelled between two 15-minute ticks was never recorded |
| DOC-6 | Low | `/privacy` left out MaxPreps; `/about`, `/methods` and `/developers` each made a claim that newer pages had made untrue |

## The five fixes of 2026-12-19, re-checked

| ID | Live evidence today | Holds |
|---|---|---|
| API-6 | `/api/water`: Goose Creek `unknown`; the body validates | Yes |
| DATA-11 | Modeled `aqi_daily` rows since Dec 19 carry ISO instants inside their own Central day | Yes |
| LIVE-7 | `uv: ok: true` at 3:45 AM CST while EPA's hourly product answers 404 | Yes |
| LIVE-8 | `mcp_metrics.rollup` ok, 36 shards; 25 `mcpm:` keys left to their TTL | Yes |
| DOC-5 | 17 tools in the directory doc and live; the tunnel hostnames are documented | Yes |

## Findings

**High**: the site publishes something false, stale or unsafe for long enough to
matter. **Medium**: a real defect a visitor, agent or crawler meets. **Low**:
polish, drift, hygiene.

### UI-14 (High): warnings were said to end hours too early

- **Evidence.** NWS's CAP message has `ends`, when the event is expected to end,
  and `expires`, when the message goes stale. `/alerts` (HTML and Markdown),
  `/weather`'s Markdown and MCP `get_alerts` printed "In effect until" from
  `expires`. This site's own record holds Wind Advisory 9 of 2026-11-29 with
  `expires` 12:00 PM and `ends` 6:00 PM, so the page would have said noon.
  Nationwide on 2026-12-22, 741 of 854 active alerts had an `ends` later than
  their `expires`, by a median of 24 hours, and 146 had an `expires` already past.
- **Fix.** `src/lib/alert-status.js`: `ends`; "until further notice" when NWS's
  VTEC line has no end; `expires` only for a product with nothing else. An alert
  whose event has ended is no longer listed. `/openapi.json` and the MCP schema
  say what each field means.

### LIVE-9 (High): a slow forecast call hid the warnings

- **Evidence.** `fetchWeather()` awaited the forecast and the alerts in one
  `Promise.all`, so any failure stored neither and skipped the push. The 10-second
  timeout of 2026-12-16 (#357, LIVE-6) turned slow answers into failures.
  `aqi_daily.readings` counts stored refreshes: 864 of 864 from Dec 2 to 10, and
  438 of 456 from Dec 17 to 21. Cloudflare's subrequest analytics show 34 of 517
  ticks since Dec 17 short of NWS's usual six answers, each with an aborted
  request, nearly all at the top of the hour (some of these are the river
  products, which are fetched separately). `/api/health` showed it only until
  the next tick.
- **Also.** With no refresh for hours, or none at all, an empty list still read
  "No alerts for Crosby" and "No active weather alerts".
- **Fix.** The two are fetched apart (`fetchWeatherParts()`), each retried once
  after a timeout or 5xx; a failed half keeps the previous copy under its own
  stamp (`alertsUpdated`); `/api/health` has an `alerts` row. Past an hour, an
  empty list says when the alerts were last checked and links to NWS.

### LIVE-10 (Medium): one push per message instead of per warning

- **Evidence.** `pushSevereAlerts()` remembered alert ids. NWS gives every update
  a new id: this site's `alerts` table has Dense Fog Advisory 24 and Wind
  Advisory 9 under two ids each. A tropical storm warning updated every few hours
  would have woken every subscriber each time, and the service worker tagged
  notifications by the same id, so they would have piled up. No severe warning
  has been active since push launched, so nobody has met it.
- **Fix.** The key and the tag are the warning's VTEC event. A rise in the tornado
  or flash flood damage threat still notifies again.

### DATA-12 (Medium): "Issued" was when the flood was due

- **Evidence.** `/water/san-jacinto-sheldon` listed Flood Warning 101 of 2018 as
  issued Dec 10 and over Dec 9. NWS issued it at 3:00 AM CST on Dec 9 for a flood
  forecast to begin at 6 PM on Dec 10, and cancelled it at 10:04 AM on Dec 9. The
  archive's `issue` is the VTEC begin time, and the backfill and the live
  recorder both filed it as the issue time. 87 of 1,713 events "ended" before
  they were "issued". Counts by year for storm warnings are unaffected: those
  begin when issued.
- **Fix.** The recorder and `scripts/backfill-nws-events.mjs` file the time of the
  product. Simulated on a copy of production, the corrected backfill moves 617
  issue times earlier and none later, adds the one event of DATA-13, changes
  nothing else, and leaves no event ending before it was issued.

### UI-15 (Medium): one winter break, 39 times

- **Evidence.** The district posts the break a day at a time from three calendars
  worded three ways. See the index for what that did to each surface.
- **Fix.** `tidyEvents()` (`docs/pages/calendar.md`, "Repeats"). It joins repeats
  and drops no date; entries that name different things stay apart.

### UI-16, DATA-13, DOC-6 (Low)

- **UI-16.** `http://www.drivetexas.org/` redirects to `drivetexas.org`, but over
  HTTPS the `www` host resets the connection. `/emergency` already used the right
  one.
- **DATA-13.** Dense Fog Advisory 28 of 2026 was issued at 14:08 UTC on Dec 13
  and cancelled at 14:13. It was the only event in the archive that the record
  lacked. A tornado warning cancelled that fast would have been missed the same
  way. The cron now files what it missed once an hour from NWS's seven-day list.
- **DOC-6.** `/privacy` names the site's data sources but not MaxPreps. `/about`
  said two values are calculated here (rain totals and the PurpleAir median are
  too), `/methods` that nothing is estimated (the modeled AQI is, by its source),
  and `/developers` that every dataset is a JSON endpoint (sports, rain and the
  record are not).

## Observations that are not findings

- AirNow still carries TCEQ's forecast of Dec 18, so `/air` shows only today's;
  TCEQ's own page was updated Dec 21. The site shows what AirNow sends.
- USGS's Goose Creek gauge has sent nothing since 2 AM on Dec 15. The page says so.
- TCEQ retitled its outage page "Cyber Incident"; the old address redirects.
- The MCP Registry lists 1.12.1; publishing is a separate manual step and an
  unpublished version is normal (`docs/ops/mcp-registry.md`).
- MaxPreps answered 403 to 8 of 1,104 requests since Dec 16; the last schedule was
  kept each time.
- Wrangler 4.176.2 is out; Dependabot's monthly run will propose it.

## Checked and clean

- `npm audit` 0; dry-run build; no pending migration; every script in CI.
- 68 pages as HTML and Markdown: titles, descriptions, canonical, hreflang,
  language, headings, ids, anchors, security headers. The English pages were read
  in full; the Spanish ones have no unmarked English.
- Every page and 17 other routes rendered from a copy of production's KV and D1 at
  14 dates: both sides of midnight on New Year's, Jan 5, Feb 28, both 2027 time
  changes, a day in August, Feb 29 2028. No failure and no `undefined`, `NaN` or
  invalid date; the New Year pages were read.
- Upstreams against the site: NWPS for all six gauges, ACIS (record 82 in 2025 and
  13 in 1989; 2.90 in of rain Dec 1-20), HHD's pollen index, NHC, TranStar, the
  Fire Marshal, NWS alerts (none), the Iowa archive (every event).
- 272 browser loads (390 px light and dark, 1280 px, 320 px): no axe violation,
  page error, third-party request or sideways scroll.
- Zone, DNS, DNSSEC, certificates (to February 2027), Page Shield off, HSTS without
  preload, branch protection, code scanning and Dependabot (0 open): as documented.
- 328 outbound links: all resolve except UI-16 and `https://www.ehcma.org`, whose
  bot check refused both curl and a browser.

## Not checked, and why

- A real push to a device, and Safari: no device here. The push path is pinned by
  `test-push` and `test-alert-refresh`, which run the real cron and `/sw.js`.
- The admin reports, which need the `ADMIN_KEY` secret.
- Which of the 34 short ticks were the forecast and which the river products:
  analytics do not name the host of an aborted request.

## Process log

Times are UTC (Central is six hours behind).

- **09:45** Started. Read `CLAUDE.md`, the rule files, the `/verify-site` and `/kv` skills, and the 2026-12-15 and 2026-12-19 audits. `main` is at `3025e6d` (#382); nothing has merged since the last audit.
- **09:46** Syntax over `src/` passes; `npm audit` 0; dry-run build passes; all scripts started in the background. All 68 sitemap pages answer 200 as HTML and Markdown. Read the English pages in full as Markdown. To follow up: a Sheldon flood warning that ends the day before it was issued; the same winter break printed three times a day on `/calendar` and the front page; sources missing from `/privacy`.
- **09:47** Diffed all 1,713 `nws_events` rows in D1 against the Iowa Environmental Mesonet's archive, by event key and by the time of the product that issued each. DATA-12 (the "Issued" dates are the forecast start) and DATA-13 (one advisory missing) come from this.
- **09:51** Schemas (11 API bodies, 16 MCP outputs) valid; every other route as documented; upstreams compared; 328 outbound links checked; all pages rendered from a copy of the live data at 14 simulated dates (New Year, both 2027 time changes, Feb 29 2028): no failure. Axe on 272 page loads, the Nu checker, page metadata, the zone, DNS, certificates and GitHub: clean.
- **09:53** Read the push and cron code. Cloudflare's subrequest analytics per 15 minutes: 34 of 517 ticks since Dec 17 have fewer than six NWS answers, each with an aborted request; `aqi_daily.readings` (one per stored weather refresh) was 96 a day through Dec 10 and 84-94 since the 10-second timeout shipped. LIVE-9. The site's own `alerts` table shows one event under several ids: LIVE-10.
- **09:55** Alert end times: the pages print the CAP `expires` (UI-14). Of 854 alerts active nationwide, 741 have a later `ends`, and 146 have an `expires` already past. Spanish pages: no unmarked English. Screenshots of the main pages at 390 and 1280 px read. The read-only half ends here; fixes start.
- Fixes: each has a test with hand-written expected values
  (`test-alert-refresh.mjs` is new; `test-push`, `test-record` and
  `test-calendar-keys` grew). Twelve deliberate breakages, each in its own clone,
  were all caught. The changed pages were rendered at 390 and 1280 px with axe.
  Retrying the refused links in a browser found UI-16.

## Re-run commands

```bash
UA='Mozilla/5.0 (compatible; CrosbyNewsVerifyBot/1.0; +https://crosbynews.com/)'
# LIVE-9: two rows, each with its own ok; and refreshes stored per day (96 is all)
curl -s -A "$UA" https://crosbynews.com/api/health | python3 -c "import sys,json; f=json.load(sys.stdin)['feeds']; print(f['weather'], f['alerts'])"
npx wrangler d1 execute crosby-record --remote --command "SELECT day, readings FROM aqi_daily ORDER BY day DESC LIMIT 7"
# UI-14: how often a message expires before its event ends
curl -s https://api.weather.gov/alerts/active | python3 -c "import sys,json; f=[x['properties'] for x in json.load(sys.stdin)['features']]; print(len(f), sum(bool(p['ends']) and p['ends']>p['expires'] for p in f))"
# DATA-12: expect 0
npx wrangler d1 execute crosby-record --remote --command "SELECT COUNT(*) FROM nws_events WHERE expires < issued"
# UI-15: expect one winter-break row until Jan 4
curl -s -A "$UA" 'https://crosbynews.com/calendar?format=md' | grep -ci 'winter break'
```
