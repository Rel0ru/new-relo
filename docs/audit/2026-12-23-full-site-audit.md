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

Every finding below was fixed the same night, in three pull requests: #384 (the
surge, the redirect, the batch), #385 (alerts, push, offline copies and open pages)
and the one that carries this sentence (old data, gauges, storms, fishing and
credits).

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
| DOC-7 | Medium | The API's stated terms call every number U.S. public domain. Several sources are not, and Open-Meteo's requires a link wherever its data is shown |
| UI-22 | Medium | `/fishing` says a station "has no water-quality sensor" when its sensor is only silent |
| UI-24 | Medium | `/fishing` says oxygen is lowest on summer afternoons and sends people out at dawn when it is low. Its own stations show the opposite |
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

### LIVE-15, UI-21 (Medium): "all clear" from old data and silent gauges

- **Evidence.** Every feed keeps its last good copy when its source fails. With the
  copies aged 48 hours, `/water` still said "All gauges are normal", `/traffic` "No
  incidents", `/tropics` "Nothing active in the Atlantic", `/burn-ban` "No burn ban",
  and so did the front page's cards, the Markdown and three agent tools. The time
  beside them was "Updated 8:30 PM", with no date. LIVE-9 had fixed this for alerts
  only. On `/water` "normal" meant that no gauge reported high water, so Goose Creek,
  silent since Dec 15, counted as normal, and all six silent would have. At action
  stage the page said a gauge was "at or above flood stage" while explaining, one
  paragraph up, that flooding begins at the minor stage.
- **Fix.** An all-clear needs a recent reading (`src/lib/freshness.js`: rivers 2
  hours, traffic 1, tropics 7, burn ban 24, and alerts half an hour instead of one).
  Past that, every surface says since when the source has not been checked and links
  to it. A flood or a ban stays, with its date. One judgement of all six gauges
  (`waterOverview()`) feeds the page, the front page, the Markdown and the agent tool:
  a gauge with no reading in four hours is named, and action stage is "High water,
  below flood stage". A clock time that is not today's carries its date.

### DATA-14, UI-22, UI-24, DOC-7 (Medium)

- **DATA-14.** NHC sends no direction or a speed of 0 for a storm that is stationary
  or drifting (13 of 806 entries sampled from its 2024–2026 archive, each compared
  with its advisory), and `Number(null)` is 0 degrees, so the page said "Moving N".
  Melissa was one, south of Jamaica in October 2025. It says "Barely moving" now, and
  a speed in mph for the rest: NHC's own reference for the file gives the unit, which
  the code called undocumented. The same reference names `PC`, which the page would
  have headed "PC One" for the system in the Gulf that became Alberto in June 2024.
- **UI-22.** "Water level only. It has no water-quality sensor" was printed whenever
  a station sent no oxygen. USGS lists no such sensor at three of the nine stations;
  at the other six the page now says the sensor is not reporting.
- **UI-24.** The guide said oxygen "runs lowest on summer afternoons", and a low
  reading sent people out in "early morning" or to deeper water. USGS's readings for
  July and August 2026 at the six stations: lowest between 6 and 8 AM, highest between
  3 and 7 PM, and 2 to 5 mg/L less at 12 and 14 ft than at 1 ft. Corrected in both
  languages.
- **DOC-7.** `/llms.txt`, the agent skill, `/openapi.json` and `/developers` called
  the data U.S. public domain. Open-Meteo's (CC BY 4.0) and uvindexapi.com's (CC BY-SA
  4.0) are not and need a link wherever they are shown, and AirNow asks for credit and
  for its readings to be called preliminary. Pollen, traffic, burn ban, calendar and
  headlines belong to their publishers. One statement (`DATA_TERMS`) says so
  everywhere now, Open-Meteo is linked on the front page, `/weather`, the API and the
  agent texts whenever its number shows, and `/air` says "preliminary".

### UI-23, DOC-8 (Low), and small things on the way

- **UI-23.** `/es/burn-ban`: the wind range in Spanish and NWS's alert name marked as
  English; the front page's alert names likewise (#385); longitudes on `/es/tropics`
  end in O, not W.
- **DOC-8.** The KHGX radar stands at the NWS office in Dickinson, 30 miles south,
  not "at Galveston Bay, roughly 40 miles". Nineteen page docs described sitemap
  fields removed long ago; the counts of tools and endpoints were old.
- The front page promised "Rain chance 0%" without an hourly forecast, and "No
  headlines" or "no upcoming events" when neither had been read. `/news`,
  `/calendar` and two agent tools did the same.
- 50 deliberate breakages of this part, each in its own clone, were all caught.
  `test-old-data` and `test-credits` are new.

### SEC-9, SEC-10: the redirect and the batch

- **SEC-9 (Medium).** `src/router.js` built the slash-less address by resolving
  the path as a new URL, so a crafted link on this domain could land a visitor
  on another one. It now replaces the path on this request's own URL. Anything
  but GET and HEAD gets a 308, so a `POST /mcp/` stays a POST.
- **SEC-10 (Low).** `/mcp` ran every message of a batch, however many. In a copy
  of production, 500 calls to the heaviest tool made 22,000 database statements.
  A batch now holds at most 20 messages and any request body 64 KB. In 90 days,
  one request in 481,795 carried more than one message.

## Observations that are not findings

- AirNow still returns nothing for Houston (an outage the site records and explains
  on `/air`), so the air number is modeled. That is why Open-Meteo's credit matters
  now.
- Goose Creek near McNair has sent no reading since Dec 15. USGS runs that gauge.
- The minute check adds about 1,350 invocations, KV writes and NWS requests a day,
  far inside the plan's included amounts.
- Within a page's cache time (60 seconds for `/alerts`) a phone that has just lost
  its connection can show the page it loaded a moment ago without the "saved" note.
- The unused KV key `indexnow_state` is still there; removing it needs the owner.

## Checked and clean

- `npm audit` 0; dry-run build; every script in CI; workflows and their pins; no
  credential in any tracked file (scanned for token patterns and for this session's
  own values).
- 68 pages live as HTML and Markdown; 34 other routes, 13 redirects and 404s, 11
  API bodies against `/openapi.json`, 17 agent tools in both protocol versions.
- 33 pages in both languages, 13 API routes and 17 agent tools rendered in 16
  states (tornado, flood, action stage, hurricane, freeze, fire, silent gauges, old
  data, an empty cache, a dead database): no `undefined`, `NaN` or invalid date.
  Their 423 API and agent bodies match their schemas.
- axe and the 320 px check after the fixes, in light and dark: 1,632 page loads over
  eleven states, nothing.
- Upstreams against the site: NWS forecast and alerts, NWPS's six gauges, NOAA's
  tide, USGS rain, the pollen index, NHC, SPC, TranStar.
- Zone, DNS, certificates (to February 2027), rulesets, code scanning and Dependabot
  (0 open): as documented.
- Usage: 7,310 Worker invocations since the 2026-12-22 deploy, 0 errors.

## Not checked, and why

- A real push to a device, and Safari: no device here. `test-push` and
  `test-storm-alerts` run the real cron and the shipped `/sw.js`.
- The admin reports, which need the `ADMIN_KEY` secret.
- GitHub's secret-scanning alerts: the session's proxy refuses that path.
- H-GAC's own evacuation page (`h-gac.com` answers 403 to automated clients). The
  2026 zone map was read from the National Weather Service's copy instead.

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
- **03:28** #385 merged and deployed. Five live samples from 03:29: the new service
  worker, texts, cache times and policy hashes in place. Cloudflare started the
  minute job at 03:39, eleven minutes after the deploy; the stored list has been
  renewed every minute since. In Chromium on the live site, `/alerts` left open
  reloads after 5 minutes, and with the connection cut the saved pages say when they
  were saved and show no all-clear.
- **03:30** Last part. Reading `/fishing` for UI-22, its oxygen advice looked
  backwards; two months of USGS readings confirmed it. UI-24.
- **03:36** Each of the 13 stationary or drifting storms compared with the text of its
  advisory; the Spanish name for a potential cyclone taken from NWS San Juan.
- **03:38** AirNow's data guidelines and uvindexapi.com's terms read before
  describing them. DOC-7 grew by the word "preliminary".
- **03:44** All 54 local checks pass; 50 of 50 deliberate breakages caught.
- **03:50** CodeQL stopped #386 over three patterns in the new test files (a URL
  matched as a substring, an entity decoded too early, a style tag stripped by
  regex). Fixed, not dismissed.

## Re-run commands

```bash
UA='Mozilla/5.0 (compatible; CrosbyNewsVerifyBot/1.0; +https://crosbynews.com/)'
# LIVE-13: the stored list is renewed every minute (run twice, a minute apart)
curl -s -A "$UA" https://crosbynews.com/api/weather | python3 -c "import sys,json; print(json.load(sys.stdin)['alertsUpdated'])"
# LIVE-12: the live list is never cached
curl -sI -A "$UA" 'https://crosbynews.com/api/weather?now=1' | grep -i cache-control
# LIVE-14: messages NWS keeps on its list after replacing them
curl -s https://api.weather.gov/alerts/active | python3 -c "import sys,json; f=[x['properties'] for x in json.load(sys.stdin)['features']]; v=[(p['parameters'].get('VTEC') or [''])[0] for p in f]; print(len(f), sum('.UPG.' in x for x in v), sum(p['status']!='Actual' for p in f))"
# UI-18, LIVE-14, LIVE-15, UI-21, DATA-14: every state, in Node
node scripts/test-storm-alerts.mjs && node scripts/test-old-page.mjs && node scripts/test-old-data.mjs && node scripts/test-tropics.mjs
# UI-24: oxygen through the day at FM 1960 (USGS parameter 00300)
curl -s 'https://waterservices.usgs.gov/nwis/iv/?format=json&sites=300032095080501&parameterCd=00300&startDT=2026-08-01&endDT=2026-08-07'
```
