# Full site audit — 2026-12-23

A full audit of crosbynews.com and this repository, one day after the
2026-12-22 audit. Nothing had merged since (`main` at `4f2091c`, #383). What had
changed was the weather: Tornado Watch 732 covered Crosby from 2:38 PM to
6:51 PM CST on Dec 22, the first severe alert since Web Push launched. So this
audit asked what the site does in a storm: every page in 16 states built from
real NWS messages, a phone with no connection, a tab left open, a feed that has
stopped, and what the official hurricane maps say about Crosby.

Started Wednesday 2026-12-23 02:29 UTC (Tuesday 8:29 PM CST), on branch
`cc/keen-brahmagupta-0xhzgn`.

## Rules of engagement

- The read-only half changed nothing in production. The fixes follow in their
  own pull requests, as `CLAUDE.md` asks, each verified live before the next.
- Requests to crosbynews.com sent the bot User-Agent from `CLAUDE.md`; requests
  to every other host sent a neutral client name. Browser passes blocked service
  workers, except the two that test them. D1 was read with `SELECT`, KV with
  `list` and `get --remote`, Cloudflare and GitHub with reads. No `POST` went to
  `/api/push/*` or `/api/news/*`.
- Storm, flood, hurricane, freeze, fire and outage states were rendered in Node
  from a read-only copy of production's KV and D1, with real NWS messages in
  place of the quiet alert list, never on the live site.
- IDs continue the earlier audits' numbering (highest before: API-6, CI-10,
  DATA-13, DOC-6, LIVE-10, PERF-1, SEC-8, SEO-3, UI-16).

## Summary

**Four high-severity findings, all in what the site tells someone in dangerous
weather.** The site is healthy on a quiet day: all 50 local checks pass, 68
pages and 34 other routes answer as documented, every API and agent-tool body
matches its schema, the live numbers match their sources, and the Worker logged
no error in 7,310 invocations since the last deploy. The eight fixes of
2026-12-22 hold.

### Index

| ID | Sev. | Finding |
|---|---|---|
| UI-17 | High | `/tropics` and MCP said storm surge does not reach Crosby. The National Hurricane Center's own maps put it in ZIP 77532, up the San Jacinto River to the Lake Houston dam |
| LIVE-11 | High | With no connection, the saved copy of `/alerts` shows a green "No alerts for Crosby" from the day it was saved, with nothing marking it as old |
| LIVE-12 | High | A phone woken by a tornado warning can be told that no warning is in effect: the notification is written from a list that can be up to a minute behind |
| UI-18 | High | In a tornado warning, the front page's one line about it is NWS's product code ("TORHGX"), and a tornado watch can be named as the most serious alert instead |
| LIVE-13 | Medium | Warnings are read every 15 minutes, so a push can come 15 minutes late. Nothing says so |
| LIVE-14 | Medium | A watch that NWS has replaced with a warning stays listed as an active alert, for up to days, and a test message would be listed as real |
| UI-19 | Medium | An alert that has not begun is shown as "In effect until…" |
| UI-20 | Medium | With an alert active: its name on `/alerts` is 2.32:1 in dark mode, and the page scrolls sideways at 320 px |
| LIVE-15 | Medium | Every all-clear but the alerts' stays in the present tense however old its data is, and the times beside them carry no date |
| UI-21 | Medium | `/water` says "All gauges are normal" with a gauge silent since Dec 15, and would with all six silent; at action stage it says a gauge is "at or above flood stage" |
| LIVE-16 | Medium | `/alerts` and `/tropics` say they check again by themselves. Left open, neither does |
| DATA-14 | Medium | A storm that is not moving is shown "Moving N", and a potential tropical cyclone as "PC" |
| DOC-7 | Medium | The API's stated terms call every number U.S. public domain. Four sources are not, and Open-Meteo's requires a link wherever its data is shown |
| UI-22 | Medium | `/fishing` says a station "has no water-quality sensor" when its sensor is only silent |
| SEC-9 | Medium | The trailing-slash redirect could send a visitor to another site |
| SEC-10 | Low | One POST to `/mcp` could carry any number of calls |
| API-7 | Low | `/api/weather` broke its own schema for the four hours of the tornado watch: `/openapi.json` requires an `instruction`, and a watch has none |
| UI-23 | Low | On Spanish pages, alert names not marked as English in two places, and a wind range left in English |
| DATA-15 | Low | A watch replaced by a warning is recorded as lasting to its original end |
| DOC-8 | Low | `/radar` puts the radar 40 miles away (it is 30); 19 page docs describe sitemap fields removed long ago |

## The eight fixes of 2026-12-22, re-checked

| ID | Live evidence today | Holds |
|---|---|---|
| UI-14 | Watch 732's stored `ends` drove its end time; the harness shows it on every surface | Yes |
| LIVE-9 | `/api/health` lists `alerts` apart from `weather`, both ok; on Dec 22, 84 of 84 refreshes had been stored by 8:45 PM | Yes |
| LIVE-10 | Watch 732 sent no push (watches do not); `test-push` pins one per warning | Yes |
| DATA-12 | 0 rows with `expires < issued`; watch 732 issued 20:38Z, when it was sent | Yes |
| UI-15 | `/calendar` lists the winter break once | Yes |
| UI-16 | `/traffic` links `https://drivetexas.org/` | Yes |
| DATA-13 | Watch 732's cancellation, sent 00:51Z between two ticks, was filed at 01:00Z | Yes |
| DOC-6 | `/privacy` names MaxPreps | Yes |

## Findings

**High**: the site publishes something false, stale or unsafe for long enough to
matter. **Medium**: a real defect a visitor, agent or crawler meets. **Low**:
polish, drift, hygiene.

### UI-17 (High): storm surge does reach Crosby's river side

- **Evidence.** `/tropics` in both languages, its Markdown and MCP
  `get_tropical_outlook` said Crosby is about 35 miles inland and storm surge
  does not reach it. The National Hurricane Center's Storm Surge Risk Maps
  (version 4, June 2026: the near worst case at high tide for each category)
  show surge coming up the San Jacinto River past US-90 to the Lake Houston dam.
  Of ZIP 77532's 12,556 homes in the 2020 Census, those in blocks whose center
  the maps cover number 3 in a Category 1, 4 in a 2, 29 in a 3, 33 in a 4 and
  329 in a 5. In a Category 3 most of that ground is under more than 6 feet, and
  the river bank under more than 9. The town itself is dry in every category.
- `/emergency`'s claim that Crosby is in no evacuation zone is right: 77532 is
  not on H-GAC's 2026 Zip-Zone map, valid through December 2026. Crosby is 40
  miles from the Gulf and 17 from Galveston Bay.
- **Fix.** All of them now say surge does not reach the town but can come up the
  river, that 77532 is in no evacuation zone, and link NHC's maps.

### LIVE-11 (High): the saved copy said "No alerts"

- **Evidence.** The service worker saves `/alerts` when it installs and again only
  when the reader opens the page. In Chromium with the server killed, the saved
  page answered with its green "No alerts for Crosby" and nothing on it said it was
  a copy; `/water` said "All gauges are normal", and a page never opened before got
  the front page's copy. Offline in a storm is the case the worker exists for.
- **Fix.** A saved page opens with when it was saved and where to hear warnings
  without a connection, and every "nothing in effect" on it is hidden.

### LIVE-12 (High): a warning's own notification could say there was no warning

- **Evidence.** A push carries no text; the phone composes it from `/api/weather`.
  That list comes from KV, which may serve a location its previous value for up to
  a minute after a write. Polled through the 02:45 check, one Cloudflare location
  still served the old list 22 seconds after the site had read the new one. A phone
  asking there in that time would have shown "No tornado, flash flood or hurricane
  warning is in effect for Crosby right now". Tapping it brought an already open
  `/alerts` tab forward without loading it again.
- **Fix.** A woken phone, and the page its notification opens, read NWS itself. Only
  the wake-up that confirms a new subscription may say nothing is in effect; any
  other says a warning was issued in the last hour. An open tab is loaded again.

### UI-18 (High): the banner in a tornado warning

- **Evidence.** The front page and `/weather` show one line about the most serious
  alert: the first line of NWS's text. Over about 1,200 real messages, all 7 new
  tornado warnings gave a product code ("TORLCH"; "TORHGX" for Crosby), and updates
  gave half a sentence. On Dec 22 the banner read "The National Weather Service has
  issued Tornado Watch 732 in" for six hours. "Most serious" went by severity
  alone, which NWS sets to Extreme for a tornado watch and a tornado warning alike,
  with the last message sent winning: 14 times in Oklahoma that evening a watch was
  sent again during a warning for the same counties.
- **Fix.** The headline, unless the text opens with a title of its own. A severe
  alert under way outranks any watch. `/alerts` lists the most serious first and
  puts until when and what to do before NWS's long text.

### LIVE-13, LIVE-14, UI-19, UI-20, LIVE-16, API-7, DATA-15

- **LIVE-13 (Medium).** The record shows when the site first saw each of NWS's last
  twelve messages: 1 to 15 minutes after it was sent, 8.4 on average. The ten
  tornado warnings that have covered Crosby since 2007 lasted 35 minutes on average
  and 16 at the shortest. The list is now read every minute (`alertTick()`), and the
  opt-in says a notification can come a minute or two late and that Wireless
  Emergency Alerts are faster. A wake-up the push service could not take is tried
  once more; it was lost before. D1 (`push_sent`) stops two overlapping checks from
  waking everyone twice, which KV alone could not.
- **LIVE-14 (Medium).** NWS's list held 13 alerts of 934 that it had already
  replaced, one of them 18 hours earlier, and a test. Its API returns them for a
  point as well, which is how the site asks. Replaced, cancelled and test messages
  are dropped.
- **UI-19 (Medium).** The wind advisory of Nov 29 was listed at 2:45 AM as "in
  effect until 6 PM"; it began at 6 AM. An alert still to come now says from when.
- **UI-20 (Medium).** axe on the storm pages: the alert's name at 2.32:1 in dark
  mode. At 320 px `/alerts` scrolled sideways by 9 to 13 px, and `/es/traffic` with
  an incident by 13. No test page had ever held an alert.
- **LIVE-16 (Medium).** Ten pages left open for a simulated hour: only `/` and
  `/weather` reloaded. Now every page with live numbers does, every 15 minutes and
  `/alerts` every 5, by the clock rather than a timer, so a phone unlocked after an
  hour reloads at once. With no connection the page stays and says when it is from.
- **API-7 (Low).** `instruction`, `headline` and `description` may be null.
- **DATA-15 (Low).** A replaced watch now ends in the record when it was replaced.
  No recorded event had been affected yet.
- The gap behind most of these: no test held a real NWS message.
  `scripts/fixtures/nws/alerts.json` now holds eleven, and `test-storm-alerts` and
  `test-old-page` are new. 51 deliberate breakages, each in its own clone, were all
  caught; four were not at first, and their tests were tightened.

### SEC-9, SEC-10: the redirect and the batch

- **SEC-9 (Medium).** `src/router.js` built the slash-less address by resolving
  the path as a new URL, so a crafted link on this domain could land a visitor
  on another one. It now replaces the path on this request's own URL. Anything
  but GET and HEAD gets a 308, so a `POST /mcp/` stays a POST.
- **SEC-10 (Low).** `/mcp` ran every message of a batch, however many. In a copy
  of production, 500 calls to the heaviest tool made 22,000 database statements.
  A batch now holds at most 20 messages and any request body 64 KB. In 90 days,
  one request in 481,795 carried more than one message.

## Process log

Times are UTC (Central is six hours behind).

- **02:29** Read `CLAUDE.md`, the seven rule files, the three skills and the
  audits of 2026-12-22, 2026-12-19 and 2026-12-15. Nothing has merged since
  #383, the last audit's own fixes, deployed 2026-12-22 10:07.
- **02:30** Syntax over `src/` passes, `npm audit` 0. All check and test
  scripts started in the background.
- **02:30** `/api/health`: every feed ok except `air` (AirNow's Houston
  outage, known). The `alerts` row had changed at 7:00 PM CST. D1 shows why:
  **Tornado Watch 732 covered Crosby from 2:38 PM to 6:51 PM CST on Dec 22**,
  the first severe alert since push launched, and SPC still had a Slight Risk
  here until 6 AM. No earlier audit saw the site in weather like this, so a
  recorder was started: NWS's alerts for Crosby's point every minute, and
  every alert surface of the site whenever either has something active.
- **02:31** All local scripts pass, the three browser tests included.
- **02:33** All 68 sitemap pages swept live as HTML and Markdown: clean. `/water`
  says "All gauges are normal" while its own card for Goose Creek says
  "Unavailable" (no reading since Dec 15). UI-21.
- **02:34** Read every file under `src/` (21,140 lines). SEC-9 found in the
  router and confirmed live with one request.
- **02:37** Copied production's KV content keys and D1 tables, read-only, and
  fetched the week's NWS messages for Crosby plus every alert active in the
  country (934).
- **02:41** The recorder and the NWS requests before this one had sent the
  site's verification User-Agent to NWS; changed to a neutral client name.
- **02:42** Fed about 1,200 real alerts to the front page's summary line: all 7
  new tornado warnings gave a code such as "TORLCH", and every special weather
  statement a sentence cut in half. UI-18. NWS's list still held 13 messages
  saying an alert "has been replaced", one 18 hours old. LIVE-14.
- **02:43** Rendered 33 pages in both languages, 13 API routes and 17 agent tools
  in 16 states. In Oklahoma tonight, a tornado watch was sent again while a
  tornado warning for the same counties was in effect, 14 pairs: the banner
  would have named the watch. UI-18, UI-19, LIVE-15, UI-21, UI-22.
- **02:45** Polled the live alert list through the quarter-hour check: read from
  NWS at 02:45:20, served by one Cloudflare location at 02:45:29 and by another
  only at 02:45:42. LIVE-12.
- **02:46** Chromium with the server killed: the saved `/alerts` still says "No
  alerts for Crosby". LIVE-11. Ten pages left open for an hour of simulated
  time: only `/` and `/weather` reload. LIVE-16.
- **02:47** The Nu checker on eight states: nothing. axe and the 320 px check on
  576 loads: UI-20.
- **02:48** NHC's file reference and 400 archived `CurrentStorms.json` files:
  DATA-14. Its speed field is miles per hour in 17 of 18 advisories compared.
- **02:50** Surge: NHC's map tiles sampled at 420 census blocks. UI-17.
- **02:54** Live regression: 34 other routes, 13 redirects and 404s, 11 API
  bodies against `/openapi.json`, 17 agent tools in both protocol versions.
  Forecast, gauges, tide, rain, pollen, tropics and SPC compared with their
  sources: equal. Zone, DNS, certificates (to February 2027), rulesets, code
  scanning and Dependabot (0 open): as documented.
- **02:58** The read-only half ends. Fixes start with UI-17, SEC-9 and SEC-10.
- **03:06** #384 merged (CodeQL had stopped its first push over a URL match in a
  test) and deployed. Five live samples from 03:09: redirects stay on the site, a
  `POST /mcp/` answers 308, the surge text is right in both languages and for
  agents, a batch of 21 is refused.
- **03:22** The once-a-minute job run in `wrangler dev`, on a local database with
  the new migration: list read, stored and shown.
- **03:25** Storm fixes done: all 52 local checks pass, axe and the 320 px check on
  456 storm-page loads report nothing.
