# `/sports` — Crosby High School sports

Schedules, scores and season records for Crosby High School's varsity teams
(the Cougars), from MaxPreps. Added 2026-12-16; MaxPreps and SI were accepted
as sources by the owner that day.

| | |
|---|---|
| **Handlers** | `sportsHtml(data, lang)` / `sportsMarkdown(data, lang)` — `src/features/sports.js` |
| **Loader** | `loadSports(env)` → `sports` KV (cold-fetches once on a missing or malformed entry) |
| **Route** | `PAGE_HANDLERS["/sports"]` (`src/router.js`) |
| **Spanish** | `/es/sports` |
| **Cache** | `public, max-age=900` |
| **Negotiation** | `Accept: text/markdown` or `?format=md`; `Vary: Accept` |
| **Nav label** | "Sports" / "Deportes" (`m-only`, under Community). Also linked from the home page's calendar card and from `/calendar` ("Sports scores") |
| **Feed** | `sports` on `/api/health`, refreshed about hourly by the cron (`sportsDue()`, 55 min) |

## Content blocks

| Block | Source |
|---|---|
| Status panel (navy gradient): games in the next 7 days, and the next game | `weekWindow()` over every sport |
| "Coming up this week" and "Results from the last 7 days" cards | `weekWindow()` |
| One card per sport, in season first (`orderedSports()`): season, MaxPreps' record, last game, next or first game, a collapsed table of every game, a link to the sport's MaxPreps schedule | the sport's entry in `sports` KV |
| Source note: who posts the scores, hourly refresh, record format, not part of Crosby ISD or MaxPreps | static (`SOURCE_NOTE`) |

The status panel and the two week cards are inside `data-nosnippet`. There is
no JSON-LD beyond the site's own: the page publishes no `SportsEvent` nodes.

Sports covered (`SPORTS`): football, volleyball, boys and girls basketball,
boys and girls soccer, baseball, softball. Swimming, golf, wrestling and track
are meets on MaxPreps, not game-by-game schedules, and are left out.

## Data

Each sport's MaxPreps schedule page
(`https://www.maxpreps.com/tx/crosby/crosby-cougars/<sport>/schedule/`) is a
Next.js page. `parseSchedule()` decodes its server payload
(`self.__next_f.push([1,"…"])` chunks, `flightText()`) and reads:

- **`"standingsData"`** (named JSON): `year` ("26-27"), and MaxPreps' own
  `overallWinLossTies`, `conferenceWinLossTies`, `conferenceStandingPlacement`
  and `leagueName`. Shown as published; the site counts nothing. A field that
  is not the expected shape is dropped (`readStandings()`).
- **`"contests"`** (positional arrays): every game. The page's schema.org
  `SportsEvent` list is not used because it leaves out neutral-site games: on
  2026-12-16 boys basketball had 35 entries in `contests` (33 shown, 2 deleted)
  and 23 in schema.org, and MaxPreps' 10-7 record counts games only `contests`
  holds.

Fields read from a contest: the two teams (`[5]` W/L/T, `[6]` score, `[11]`
0 home / 1 away / 2 neutral, `[13]` team URL, `[14]` name, `[15]` city) and
`[11]` of the contest (the Central wall-clock start, `00:00:00` meaning no
time set). The game link and MaxPreps' one-line summary are found by pattern,
not position. An entry with neither is one MaxPreps hides too (deleted,
invalid, date TBA) and is skipped.

**Every game is checked against MaxPreps' own summary and link**
(`readContest()`), and a disagreement throws for that sport:

- the date field must be the date in the game link;
- the W/L/T must match the summary's "won/lost/tied", told from the summary's
  subject team, which may be the opponent ("North Shore … won … against
  Crosby" is a Crosby loss);
- the two scores must be the summary's "by a score of A-B" (winner first);
- home/away/neutral must match the summary's side.

All 639 games on 24 pages (eight sports, 2024-25 to 2026-27) agreed on
2026-12-16, and on every page the games' W-L-T equals MaxPreps' published
record.

Crosby is the team whose URL contains `/tx/crosby/crosby-cougars/`. Each game
is stored as `{ date, start, opponent, opponentCity, where, kind, result, us,
them, forfeit, url }`, Crosby's score in `us`; a forfeit keeps its W/L and no
score. `kind` is the summary's conference (shown as "District"),
non-conference, tournament, playoff, scrimmage or exhibition.

**One sport failing does not cost the others.** `fetchSports()` fetches all
eight in parallel. A sport that fails keeps its previous games with `stale`
(when they were fetched) and the card says so; one with nothing to keep is
stored with `games: null` and says "not available right now". The `sports`
row on `/api/health` is `ok: false` naming the failed sports. Only when all
eight fail does the fetch throw, leaving the whole last snapshot.

**The fetch runs in a Durable Object placed in eastern North America.**
MaxPreps (itself behind Cloudflare) answers "403 - Forbidden" to requests that
reach it through a European Cloudflare location, and a Cron Trigger can run in
any location. The first production tick after this page shipped (2026-12-17
03:30 UTC) got HTTP 403 for all eight sports. A throwaway Worker's
every-minute cron then fetched the football page directly from MIA and DFW
(200) and AMS and OTP (403), and through a Durable Object created with
`locationHint: "enam"`, which ran in IAD and got 200 on every tick. So
`fetchSportsFromUS(env, prev)` POSTs the previous snapshot to the
`MaxPrepsFetcher` object named `maxpreps-enam` (binding `MAXPREPS` in
`wrangler.jsonc`, exported from `src/index.js`), whose `fetch()` runs
`fetchSports()` and answers `{ snapshot, failed }`, or a 502 with `{ error }`
when every sport failed. The cron and `loadSports()`'s cold fetch both use it.
A location hint applies when the object is first created, and it stays there.
The first call to a new object once failed with an internal error, so a
thrown call is tried once more. Without the binding (tests, a local run),
`fetchSports()` runs in place.

The class is a plain one with a `fetch()` handler rather than an RPC class
extending `DurableObject`, so the module loads in Node without
`cloudflare:workers`. It keeps no storage.

Requests from a Worker's request path reach MaxPreps too: a temporary canary on
the deployed Worker fetched all eight pages and SI's page with HTTP 200 from
ATL and CMH on 2026-12-16. Both robots.txt files allow these paths (MaxPreps
disallows `/*/schedule/all-time/`, which is not used).

## What a game says

- Crosby's score first: "Won 45-15", "Lost 0-58", "Tied 1-1", "Lost by
  forfeit"; Spanish "Ganó", "Perdió", "Empató", "por default".
- No result: "Not played yet" until three hours after the start (the end of
  the day when no time is set), then "No score posted". A score is never
  inferred.
- "vs Willis" at home or a neutral site, "at Dayton" away (Spanish "en"); the
  Where column says Home, Away or Neutral site.
- Times are instants formatted in Central time with `<time datetime>`; a game
  with no time is a bare date and "time not posted".
- The record shows once a game has a result, and the district line once a
  district game has one (before that MaxPreps lists 0-0 and a placement).
- Spanish: sport names, labels and placement ("6.º") are hand-written; school
  and league names are third-party English, marked `lang="en"`.

## Canonical & sitemap

- Canonical `https://crosbynews.com/sports` · Spanish `/es/sports`
- `hreflangTags("/sports")`
- `sitemap.xml`: dated by the `sports` feed's last content change

## Tests

`scripts/test-sports.mjs`: the parser on four real MaxPreps pages
(`scripts/fixtures/sports/`, trimmed to `standingsData` and `contests`): every
football game written out by hand and diffed against SI's own table for the
season (`si-football-26-27.html`, read with a looser pattern of its own);
neutral sites, deleted entries and a game to come (boys basketball 2026-27); a
forfeit (girls soccer 2025-26); ties (boys soccer 2025-26); each validation
throwing on a mutated entry; `fetchSports()` with one and with every sport
failing; the Durable Object's handler and `fetchSportsFromUS()` (the `enam`
hint, the one retry, a 502 throwing); `sportsDue()`; and the page in both languages against
`scripts/fixtures/kv/sports.json`.
