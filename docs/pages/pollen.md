# `/pollen` — pollen & mold count

The Houston Health Department's measured daily pollen and mold count — a directly
measured, Crosby-area-relevant number, not a model.

| | |
|---|---|
| **Handlers** | `pollenHtml(data, lang)` / `pollenMarkdown(data, lang)` — `src/features/pollen.js` |
| **Route** | `PAGE_HANDLERS["/pollen"]` (`src/router.js`) |
| **Spanish** | `/es/pollen` |
| **Cache** | `public, max-age=1800` |
| **Negotiation** | `Accept: text/markdown` or `?format=md`; `Vary: Accept` |
| **Nav label** | "Pollen" / "Polen" (`m-only`, under Weather) |

## Content blocks

| Block | Source |
|---|---|
| Four category-colored cards — tree, weed, grass pollen + mold spores, each with NAB category and grains/m³ | `pollen` KV `groups` |
| Count-date label ("Count for Friday, Jul 10") | `pollen.countDate` via `pollenDateLabel` |
| "What's in the air" species breakdown, per genus, with the note "Only types the lab counted on Tuesday, Dec 15 are listed" naming the count's own day (it said "today" until 2026-12, which was false on every day the count was old) | `pollen` KV `species` |
| NAB threshold table (thresholds differ per group) | static |
| Evergreen Gulf Coast allergy-calendar guide | static |
| Link to the HHD source page | `pollen.url` |

**Categories are republished verbatim** from the lab — never reclassified.
`pollenCatRank` is used only for ordering and for deciding whether the MCP
briefing mentions pollen (Heavy or worse).

## Data

Cron + KV, key `pollen`, cron-owned. HHD publishes exactly one count per
weekday morning, so the gate isn't a flat age threshold: the cron skips the
block entirely on Sat/Sun (Central time), and on weekdays fetches only when
the cached entry's `countDate` isn't today's Central-time date yet — "have we
got today's count," not "how long has it been."

That condition self-limits on a normal weekday (it stops the moment the morning
count lands) but nothing ended it on a day the count never arrives, so it ran all
96 ticks — twice a real case: HHD skips **City of Houston holidays**, and on
2026-09-04 a slug change hid a count that *had* been published. A **1h floor
between attempts** (added 2026-09-06) bounds that. It keys on the last successful
*write*, not the last attempt, because the case being bounded is a fetch that
succeeds and re-stores the same `countDate` — quiet, and persists for days. A
throwing upstream writes nothing and still retries each tick; that one is loud in
`/api/health` (`ok: false` with the error) and transient, so it needs no floor.

There is **no API** — HHD's only structured output is a *monthly*
`pollen-count-archive-YYYYMM.xlsx` linked from the index, which cannot serve
daily freshness. `fetchPollen()` scrapes `houstonhealth.org`: the index page
(`/services/pollen-mold`) links one page per count, newest first, five to a
page; `pollenCandidatesFromIndex()` lists the links that can be counts,
`pickPollenCount()` picks the newest and fetches it, and `parsePollenCount`
reads the four groups plus the per-genus species lists (the first `<ul>` after
each "Major … counted" heading, bounded at `</ul>`).

**A candidate is any same-site link whose URL or link text mentions pollen and
that yields a date.** Same-site means a relative href (not `//…`) or an
absolute one on `houstonhealth.org`; an href with `?` or `#` (pagination, the
monthly archive spreadsheets' `?inline`) or under `/media/` is not one. The date
comes from the slug when `pollenSlugDate()` reads one, else from the link text
(`pollenTextDate()`). A link whose URL or text says "projected" is never a
candidate (below). Nothing is asserted about the path or the slug's wording.

`pollenSlugDate()` accepts both `…-july-31-2026` and `…-august-52026` (day-year
hyphen optional, greedy so a two-digit day still wins), and full or abbreviated
month names via `pollenMonth()`, which resolves by **unique prefix** — three
characters is the shortest unambiguous prefix across all twelve months, so
`sept` and any other truncation resolve. An ambiguous or too-short prefix
yields **no date** rather than a guessed month: a wrong date would present a
stale count as current, which is worse than showing none. `pollenTextDate()`
reads the words HHD puts in link text and titles, with the comma before the
year and the space after it both optional ("Tuesday, December 15,2026",
"Thursday December 10,2026", "Monday, November 23, 2026"), months through the
same `pollenMonth()`.

**`pickPollenCount()` tries only the candidates that share the newest date**,
slug-dated first, then in page order, at most three. HHD can list one day
twice with only one real count: Dec 3 was `/node/14046`, an empty page, and
`/node/14021`, the count. An **older** day is never a fallback. If the newest
day's pages stop parsing, falling back would re-store yesterday's count with
the feed reporting `ok`, the silent freeze below; instead `fetchPollen()`
throws, `/api/health` shows `ok: false`, and the last good count stays. The
stored `countDate` is the slug's date, or for a link without one the count
page's own `<title>` (`pollenTitleDate()`), never the index's link text. A
failed page fetch throws rather than skipping to the next link.

Every rule above replaced an assumption HHD broke, each time silently:

| Date | What changed | Result |
|---|---|---|
| 2026-08-03 | day-year hyphen dropped (`…-august-52026`) | 3 days hidden, page pinned to Jul 31 |
| 2026-08-05 | some days moved to capitalized `/Services/` | same outage, second cause |
| 2026-08-24 | month abbreviated (`…-mon-aug-242026`) | newest entry invisible; Friday's count served into Monday evening |
| 2026-09-06 | stem lost "count" (`houston-pollen-mold-friday-…`) | Sep 3 + Sep 4 hidden; Wednesday's count served into Sunday |
| 2026-12-03 | counts moved to the site root (`/houston-pollen-mold-spore-count-tuesday-december-152026`), and Dec 3 listed only as two `/node/` links with no date or "pollen" in the URL | the selector still required `/services/pollen-mold/`: Dec 2's count served for 13 days, six of them with the feed `ok` while the Dec 2 link was still on the index's first page (2026-12-15 audit, DATA-7) |

The first four were fixed by relaxing the one thing that had just changed. After
the fourth, selection kept the two facts that had held: under the section path,
and a dated slug. The fifth broke both, which is why selection now rests on
nothing about the URL but "same site" and reads the link text too.

**A frozen count is the failure this page is most exposed to, and it is quiet.**
The fetch succeeds, an older page parses, the KV entry is rewritten on schedule,
and the page renders a real, correctly-labelled, **frozen** count with
`/api/health` reporting the feed `ok`. Let `parsePollenCount` be the strict
gate — it is the one that can distinguish a real layout change from a cosmetic
URL change.

**The species markup is matched with attributes, never as a bare tag**
(`<ul\b[^>]*>`, `<li\b[^>]*>`). HHD's Drupal began emitting
`<li data-list-item-id="…">` on some lists; a bare `<li>` match dropped every
attributed entry, and since the block only renders when a group has species, the
whole "What's in the air" section disappeared from `/pollen` rather than showing
empty. Found 2026-09-06, affecting weed and mold on every count page checked —
including the one already being served, so it predates the slug change. The
`<ul>` lookup is a regex rather than `indexOf("<ul>")` for the same reason and
one worse: an attribute on `<ul>` would make `indexOf` skip *past* the real list
to a later bare one and parse an unrelated block.

**Every one of these was found by a human noticing a date, not by a check** —
which is what `.github/workflows/pollen-watch.yml` now exists to end. It runs
weekdays, scheduled for 17:23 UTC, and in practice runs some time after
that, often the next day: GitHub starts scheduled runs late under load, and
the ten runs from Dec 1 to Dec 11, 2026 started 1.5 to 21.1 hours late, five
of them more than 14 hours, with the Dec 2 slot never run at all (2026-12-15
audit, DOC-3). So a missed weekday count is caught that evening or the next
day, and a dropped run costs a day more. A check inside the Worker cron would report sooner on
`/api/health`, but the issue that starts the fix would still come from this
late workflow, so it was not moved. The watch compares the date in HHD's human-readable **link text**
against the `countDate` in `/api/pollen`, opening a labelled `pollen-watch` issue
when HHD is ahead. The issue is filed with the owner's token (the `GH_TOKEN`
Actions secret), so it arrives as an ordinary issue from a `MEMBER` and starts
`claude.yml`. Until 2026-12 it was filed with `GITHUB_TOKEN`, and GitHub
starts no workflow run from an event that token makes: #348 (Dec 4) sat 11
days with no `@claude` run (2026-12-15 audit, CI-7). Every run of the watch
ends by checking that token acts as a user with push access, and fails if it
does not; if the secret is ever missing, the issue is still filed, under
`GITHUB_TOKEN`. It keys on nothing time-based, so weekends and City of Houston
holidays cannot trigger it. `.github/scripts/pollen-watch.mjs` deliberately does
**not** import from `src/`: reusing the selection code would inherit the bug it
exists to catch.

It reads the link **text** where the selector reads the **slug**, and those
mutate independently — the text lost its "Count" on 2026-09-03 and lost the
spaces around its dash by 2026-09-14, while the date inside it survived every
rename. **But text-vs-slug was not enough on its own.** Until 2026-09-17 the
check also scoped to hrefs under `/services/pollen-mold/` — the selector's own
assumption, which meant it could not falsify a move off that path, the exact
cause the filed issue tells a reader to look for. It now matches **any**
`pollen-mold` href anywhere on the index, and since 2026-12 any anchor whose
text says pollen, such as `/node/14021`, still dated from that text; the
selector takes the same links but dates them from the slug or the count page's
own `<title>`.

**Projected counts are excluded, and that exclusion is what makes the wider
scope safe.** HHD began publishing e.g.
`/houston-pollen-mold-projected-count-thursday-september-17-2026` — at the root,
outside the section — rendering as `TREE POLLEN Projected None` where a measured
page reads `TREE POLLEN NONE 0`: an NAB category with **no grains/m³ number at
all**. A projection is a forecast, and `/pollen` is the site's only measured
environmental number and says so, with `/api/pollen` asserting
`measured: true` — so it must never be selected. `parsePollenCount` already
refuses one (0 groups → `fetchPollen()` throws → last good count survives), and
the watchdog drops any entry whose link text **or** href says "projected", on
either signal since HHD has used both. Without that, a projection dated ahead of
the newest measured count would report a missed count every time HHD posts one.
Owner decision 2026-09-17: measured only, no projected line on the page.

`stripToText()` in that script reduces HHD's anchor markup to a plain label
before the date parse, and it is **not** a single `replace(/<[^>]+>/g, "")` —
that pattern needs a closing `>`, so an unterminated `<script` is never matched
and passes through into the GitHub issue body verbatim (CodeQL
`js/incomplete-multi-character-sanitization`, high, caught on #218 *after* it
merged). It strips tags to a fixpoint, separates with a space rather than `""`
so nothing re-forms across the seam — which is what `pollenStrip` in
`src/features/pollen.js` always did and this had diverged from — then drops any
surviving angle brackets outright, which is what makes it complete by
construction. Pinned in `scripts/test-pollen-parse.mjs`, which imports the
watchdog for exactly this (its only import from outside `src/`); the script's
CLI is behind an `import.meta.url` direct-execution guard so that import doesn't
run it.

`pollenCandidatesFromIndex()` and `pickPollenCount()` are split out of
`fetchPollen()` (the page fetch is passed in), so the selection is pinned
offline by **`scripts/test-pollen-parse.mjs`** in the required `Syntax check`
job: both URL formats, both path casings, full and abbreviated month names, the
greedy day/year split on the joined form, ambiguous prefixes yielding no date,
newest-wins regardless of page order, every date form HHD writes in text and
titles, and, from `scripts/fixtures/hhd/`, every `<a>` on HHD's real index pages
of 2026-12-16 plus the two Dec 3 `/node/` pages: the newest is the root-level
Dec 15 page, both `/node/` links are candidates, 14046 is skipped and 14021
picked and dated by its `<title>`, and an older day is never fetched when the
newest fails. The composed assertions are the load-bearing ones —
fixing `pollenSlugDate` alone still looks correct, because the entries that do
parse yield a real, correctly-labelled count that is merely days old.
Fixing only one of the two matchers still yields a wrong-but-plausible answer
(Aug 3 rather than Aug 5), which is why the test asserts the composed result and
not just the date parser.

**That suite stayed green through the 2026-09-06 outage**, because every fixture
in it embedded `houston-pollen-mold-count` — the exact stem that had just
changed. A test built from the format that broke last time cannot catch the
format that breaks next time. It now also carries the real Sept 2026 index (both
stems on one page, plus the dateless section links that must not be selected), a
slug with **no recognisable stem** to prove selection is wording-independent, and
`parsePollenCount` fixtures with `data-list-item-id` on `<li>` and attributes on
`<ul>`. Each of those was confirmed to fail against the pre-fix patterns before
being committed.

`fetchPollen()` **throws on failure OR on an unrecognizable layout** (fewer than
2 groups parsed), so neither a transient outage nor a Drupal redesign can wipe
the last good count. `loadPollen()` cold-warms.

Note what that guarantee does and does not cover: it protects the last good
count from being *wiped*, not from going *stale*. A count that stops advancing
is the failure mode this page is most exposed to. `/api/health` now surfaces it:
`feeds.pollen.dataChangedAt` moves only when the cached content actually
changes, so a refresh that keeps re-storing the same count leaves that stamp
sitting still while `lastAttempt` keeps advancing.

**Weekends serve Friday's count**, labeled honestly with the count's own date.
It is never presented as today's.

**The record (`pollen_daily` in D1) gets only the count the cron fetched**, so
a day it missed stays missing. `scripts/backfill-pollen.mjs <from> <to>` walks
HHD's index pages, runs each day through `pickPollenCount()`, requires the slug
date to match the page's `<title>`, and builds each row with `recordPollen()`
itself; it prints the SQL and applies it only with `--apply`. Dec 3–15, 2026
were filled this way after the fifth break.

Worker reachability was canary-verified from the deployed runtime on 2026-07-17 —
200 with a real body, for both the index and a count page.

On throw: `renderError`, 502.

## Canonical & sitemap

- Canonical `https://crosbynews.com/pollen` · Spanish `/es/pollen`
- `hreflangTags("/pollen")`
- In `PAGE_PATHS` → `Link: rel="canonical"`
- `sitemap.xml`: yes — `changefreq: daily`, `priority: 0.6`, no `lastmod`

## Meta

- Title and `<h1>` "Crosby, TX Pollen and Mold Count" / "Conteo de polen y moho de Crosby, TX" (the place first, the way people search); description built in `pollenHtml`
- OG title/description/type/url
- JSON-LD: `JSONLD_SITE` only
- `sharedHead(lang)` (`src/seo.js`): viewport, `theme-color` `#0b3d61`, `og:site_name`, `og:locale` (`en_US` or `es_MX`, the other as `og:locale:alternate`), absolute `og:image` (`/og-image.png`, 512×512 PNG with type/width/height/alt), `twitter:card`, PNG tab icons, inline 180px PNG `apple-touch-icon`, `<link rel="manifest">`

## CSP

No inline script.

## Locale

NAB categories via the `POLLEN_CAT_ES` hand dictionary; group labels via
`pollenGroupLabel`; guide copy via `T()`. **Species and genus names stay in the
lab's official English + Latin** — the same policy as NWS text.

## Related surface

Pairs with `/air` — both answer "what's in the air". Unlike AQI, pollen is not
shown on the homepage glance; it surfaces via `/api/pollen`, MCP `get_pollen`,
and a briefing line only when a group is Heavy or worse.
