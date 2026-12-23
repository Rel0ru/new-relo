# CI / GitHub Actions

Current expected state of the repo's two workflows —
`.github/workflows/deploy.yml` (CI + production deploy) and
`.github/workflows/claude.yml` (the `@claude` assistant) — and the
branch-merge gates the first one feeds. Overwritten in place — no history;
see `docs/README.md`.

## The jobs

`.github/workflows/deploy.yml` runs these jobs on every push/PR to `main`
(the deploy on push only):

- **Syntax check** (`find src -name '*.js' -print0 | xargs -0 -n1 node --check`)
  — runs on all PRs and pushes. A required status check (protection keys on
  the exact name "Syntax check", so don't rename this job). It covers
  **every file under `src/`, not just the entry point**: `node --check`
  validates one file at a time and does not follow imports, so checking
  only `src/index.js` would go green while an imported module was
  unparseable.
- **Build check (dry-run)** (`npm ci` + `npx wrangler deploy --dry-run`) —
  runs on all PRs and pushes. Parses `wrangler.jsonc` and bundles the Worker
  without uploading, catching config/bundling errors and the
  compat-date/wrangler-pin coupling that `node --check` can't see. No auth
  needed (`--dry-run` uploads nothing). **Also a required check** — verified
  2026-08-09 in `new-relo-main-ruleset`, which lists both this and
  "Syntax check" as `required_status_checks`. (This entry previously said it
  was NOT required and that adding it "needs the admin API"; both were
  stale.) The deploy job also `needs` it, so a broken build blocks the prod
  deploy independently of the merge gate.
  It resolves imports, so it catches a missing or renamed export across
  files — a failure `node --check` cannot see.
  **But it does NOT catch a module using another module's export without
  importing it**: esbuild treats an unresolved identifier as a *global* and
  emits no error. That gap is covered by the next step.
- **Check cross-module references** (`node scripts/check-module-refs.mjs`)
  — runs inside the required `Syntax check` job (pure node, no install).
  Flags any module referencing a name exported elsewhere under `src/`
  without importing or declaring it. Added after a real escape during the
  decomposition: `src/lib/format.js` used `TZ` without importing it and
  BOTH gates went green. It wouldn't even have crashed — `fmt()` wraps its
  body in try/catch and returns `""`, so every timestamp, day heading and
  "Updated" stamp on the site would have silently rendered empty. A
  swallowed `ReferenceError` is worse than a loud one.
  **It has a known blind spot**: it does not descend into a template
  literal nested inside a `${...}` substitution, so
  `${lang === "es" ? \`<p>${ES_NWS_NOTE}</p>\` : ""}` is invisible to it.
  That exact line shipped `/es/hourly` as a **502 in production** with all
  three gates green.
- **Check renderers (both languages)** (`node scripts/check-renders.mjs`)
  — also in the required job. Imports every module and calls every
  `*Html`/`*Markdown`/`api*`/`jsonld*` export with stub data **in both `en`
  and `es`**, failing on `ReferenceError`. Running the code is the only
  ground truth; every static approximation of "is this name in scope" has
  so far found a new way to be wrong. **The two-language sweep is the
  point** — roughly half the site's render branches never execute under
  `lang="en"`, which is why `/hourly` was fine while `/es/hourly` was down.
- **Check routes** (`node scripts/test-routes.mjs`) — also in the required
  job. Runs the real Worker (`src/index.js`) in node against a snapshot of the
  production cache (`scripts/fixtures/kv/`, clock frozen at the snapshot) and
  requests **every page in `src/registry.js`, in both languages, as HTML and
  as Markdown**, twice: on the quiet snapshot and on a busy variant (active
  warning, gauge in flood, named storm, road incident). Fails on a registered
  page that is not served, a wrong canonical or hreflang, a page missing from
  `/sitemap.xml`, `llms.txt` or the `/sitemap` page, an `/api/*` endpoint
  missing from either spec, or **a Spanish page linking to an English page**
  (deliberate exceptions live in its `ES_LINK_ALLOW`). `check-renders` remains
  the wide, shallow sweep for unresolved names; this is the one that proves
  each page renders. Shared plumbing is `scripts/lib/harness.mjs`.
- **Five content/behaviour checks**, all inside the required `Syntax check`
  job, all pure node with no install. Each exists because its failure mode is
  a **cheerful green**: the code runs, the page returns 200, and only the
  output is wrong. `Check /api/health` (`scripts/test-health.mjs`) — a broken
  health check still answers 200, so this drives the real recorder against a
  stubbed KV, centrally that re-storing identical content must not move
  `dataChangedAt`. `Check pollen index parsing`
  (`scripts/test-pollen-parse.mjs`) — when an HHD URL-shape change makes a
  matcher stop matching, an older slug still parses and health still reports
  fresh while the count silently stops advancing. `Check burn-ban logic`
  (`scripts/test-burnban-history.mjs`) — both derived lines on `/burn-ban`
  fail by writing a well-formed FALSE sentence. `Check entity decoding`
  (`scripts/test-decode-entities.mjs`) — decoding Google News titles in
  stages lets one stage's output be rescanned by the next, turning
  `&amp;lt;script&amp;gt;` into a live `<script>` in markdown, which is
  emitted unescaped. `Check UV peak rollover` (`scripts/test-uv-peak.mjs`) —
  EPA's UV product rolls to the next day around 7 PM CT; a max over
  today's remaining rows reported "peak today: 0" every night, then null.
  Pins the cron's carry-over of today's rows and the homepage's "UV tomorrow".
- **Check colour contrast** (`node scripts/test-contrast.mjs`) — same job,
  same reason, added 2026-08-24. Parses the palette out of `BASE_CSS` itself
  (not a copy, which could drift and pass anyway) and measures `--link`,
  `--ink`, `--muted` and white-on-`--btn` against `--bg`/`--card` in **both
  themes**, plus a sweep failing any new `color:var(--accent)`. `--accent` is
  a decoration token at 3.6–4.3:1 — under WCAG AA — and had been carrying
  body text sitewide until a reader reported `/burn-ban`'s link list as
  "blue on blue".
- **Check wording** (`node scripts/test-wording.mjs`) — same job, no
  install. Renders every page in both languages and refuses a symbol or
  emoji outside an `aria-hidden` span, an arrow in a link label, and "we",
  "us" or "our" (nosotros, nuestro) on a page whose text is the site's own. A
  ".us" web address is not "us". It also reads `src/features` and `src/pages`
  for "temporarily unavailable", because the outage branches never render
  against the fixtures.
- **Check page display** (`node scripts/test-display.mjs`) — same job, no
  install. Repeated TranStar lane closures collapse to one, a measured air
  reading is never called modeled, AirNow's local stamp is shown in the
  site's format, the fishing note never repeats its badge, and `/water`
  explains "Monitored", action stage and cfs.
- **Check Fire Marshal lift** (`node scripts/test-burnban-hcfmo.mjs`) — same
  job, no install. Reads the Fire Marshal's homepage fixture, refuses an old
  lift over a newer ban, closes the record on the office's day, and checks
  what `/burn-ban` and `/api/burn-ban` say.
- **Check MCP server contract** (`node scripts/test-mcp-server.mjs`) — same
  job, added with the Anthropic directory preparation. Pins what that review
  tests directly: bad arguments return an actionable `isError` result before
  any KV read (never silently clamped), a data-load failure names the feed and
  the page, unknown tools are `-32602`, every tool has a `title` +
  `readOnlyHint` and a name ≤ 64 chars, and the `/mcp` example prompts name
  real tools. Real dispatcher, stubbed KV and `fetch`; no network.
- **Check MCP dual-era contract** (`node scripts/test-mcp-modern.mjs`) — same
  job. Drives `POST /mcp` through the real Worker: legacy traffic (the
  `initialize` handshake, a legacy `MCP-Protocol-Version` header, batches)
  is answered as before, and a 2026-07-28 request gets the header checks
  (`-32020`), `-32022` for an unsupported version, 404 `-32601` for a removed
  method, and `resultType`/`ttlMs`/`cacheScope` on results. Expected values
  are written from the spec, not read from the code.
- **Check app icons** (`node scripts/test-icons.mjs`) — same job. Whether
  Chrome on Android installs a real WebAPK and whether iOS Add to Home Screen
  shows the icon or a letter tile both fail silently: every page still
  returns 200. Verifies the committed PNGs in `public/` pixel-for-pixel
  against the art in `scripts/build-icons.mjs`, measures each file's platform
  rule from its decoded pixels (opaque touch icon and og:image, maskable art
  inside the safe zone, white-only badge), checks the manifest, the SW's
  notification art and the icon routes, and renders every page head in both
  languages plus the `/news?admin=` and error views. See
  `docs/endpoints/app-icons.md`.
- **Check tropical outlook cadence and date** (`node scripts/test-tropics.mjs`)
  — in the required job. The real cron at fixed clocks either side of NHC's
  routine season, refreshing about hourly all year, and the outlook's
  publish time on the page, its Markdown and the MCP text.
- **Check alert refresh and end times** (`node scripts/test-alert-refresh.mjs`),
  **Check storm alerts** (`node scripts/test-storm-alerts.mjs`), **Check old
  pages** (`node scripts/test-old-page.mjs`) and **Check old data** (`node
  scripts/test-old-data.mjs`) — in the required job. What the site says while
  something is wrong: alerts read apart from the forecast; the warning named
  before the watch and in its own words, against eleven real NWS messages; an open
  or saved page that has gone old; and every all-clear once its feed, gauge or
  sensor has stopped.
- **Check credits** (`node scripts/test-credits.mjs`) — in the required job. The
  link Open-Meteo's licence asks for beside its numbers, AirNow's readings called
  preliminary, and the terms in `/llms.txt`, the agent skill, `/openapi.json` and
  `/developers`.
- **Check Web Push bounds** (`node scripts/test-push.mjs`) — in the required
  job. The only public route that writes to KV: push-service hosts only,
  `{endpoint, added}` stored, every subscriber woken across `list()` pages and
  once per warning, one retry, the dispatch's KV budget at the cap, what the
  notification says, and the Spanish one.
- **Check fetch timeouts** (`node scripts/check-fetch-timeouts.mjs`) — in the
  required job. Every upstream `fetch()` in `src/` outside `src/assets/` passes
  a timeout signal, and the number of calls (31) is written out by hand, so a
  new one fails until it is counted (2026-12-15 audit, LIVE-6).
- **Check CI pins** (`node scripts/check-ci-pins.mjs`) — in the required job.
  Every `wranglerVersion` in `deploy.yml` equals `package-lock.json`'s
  wrangler, the deploy job runs `npm ci` first, and every Action in every
  workflow is pinned to a 40-character commit SHA with its tag as a comment.
  See "`wranglerVersion` pin" below.
- **Browser tests** — its own job, **not** a required check, no secrets.
  Installs Playwright 1.63.0 (the version a Claude Code session ships) and
  Chromium, then runs `test-layout.mjs` (every page in both languages: desktop
  nav gaps at 1280 px, no sideways scroll and focusable scroll boxes at 320
  px), `test-sw-offline.mjs` and `test-sw-revalidate.mjs` (both boot
  `wrangler dev`). Until 2026-11-30 the two service-worker tests ran nowhere
  unless a session remembered them (audit CI-1). Not required, so a browser
  flake cannot block a merge; read its result before merging CSS, markup or
  service-worker changes.
- **Renewal reminders** (`node scripts/check-renewals.mjs`) — its own job,
  **not** a required check and not in the deploy's `needs`. Fails from 30
  days before a date a person renews by hand (today `security.txt`'s
  `Expires`), so it shows red without blocking an unrelated merge or deploy.
- **Deploy** (`cloudflare/wrangler-action@v4`) — runs on push to `main`
  only, after BOTH checks pass (`needs: [check, build]`). Has a
  `concurrency: { group: deploy-production, cancel-in-progress: false }`
  guard so two quick squash-merges deploy in order instead of racing
  (wrangler is last-write-wins). **Two steps, in this order:** `Apply D1
  migrations` (`wrangler d1 migrations apply crosby-record --remote`), then
  `Deploy via Wrangler`. Schema goes first because the Worker about to ship
  may read a table the previous one never needed. Applying is idempotent — a
  no-op when nothing is pending — and a failure stops the job before the
  deploy, leaving the old Worker on the old schema. **Migrations must be
  additive** (new tables, new columns with defaults): the previous Worker
  keeps serving during the gap, and a rollback redeploys old code onto the
  new schema. Wrangler asks for confirmation before applying and answers
  itself "yes" in a non-interactive shell, so the step needs no flag.
- **Check freshness signals** (`node scripts/test-freshness.mjs`) — in the
  required job. Conditional GETs, the absence of `Last-Modified`, and sitemap dates,
  each tested as a claim a search engine can check. See `docs/ops/search.md`.
- **Check the record** (`node scripts/test-record.mjs`) — in the required job.
  Every writer in `src/record.js` plus the real `scheduled()` against SQLite:
  replays change nothing, a day's maximum is the maximum, a cancelled event
  ends when it was cancelled, an event that crosses New Year keeps its year,
  and a failing database is reported on `/api/health` without costing the
  cache its refresh. See `docs/ops/record.md`.
- **Check site metrics and privacy claim** (`node scripts/test-site-metrics.mjs`)
  — in the required job. Runs the page-request counters against SQLite with
  the repo's real `migrations/` applied (`scripts/lib/d1-stub.mjs`), so it
  doubles as the gate that a migration parses. See `docs/ops/analytics.md`.

## `wranglerVersion` pin

The deploy job runs `npm ci` and then `cloudflare/wrangler-action` with
`wranglerVersion` set to **the exact version in `package-lock.json`**. With
that version already installed, the action runs it rather than installing
anything, so production deploys with the same tree "Build check (dry-run)"
tested. `scripts/check-ci-pins.mjs` (in "Syntax check") fails when the two
differ, so a wrangler bump changes `package.json`, the lockfile and both
`wranglerVersion` lines in one commit.

Until 2026-11-30 the pin was `"4"` and the deploy job had no `npm ci`. The
action then ran `npm i wrangler@4` and deployed whatever 4.x was newest:
4.169.0 on 2026-11-29 while CI had tested 4.156.0 (audit SEC-3). The threat
model is the deploy token (`docs/ops/github-security.md`), and that job holds
it.

**CI still cannot exercise wrangler-action itself.** The build job runs
`npx wrangler deploy --dry-run` directly, so the action runs only in the
post-merge deploy. Read an action bump's release notes before merging it.

Every Action in every workflow is pinned to a full commit SHA with its tag as
a comment (`actions/checkout@3d3c42e… # v7.0.1`). Dependabot's monthly
`github-actions` update moves both. Resolve a tag to its commit with the
GitHub MCP `get_tag` tool (an annotated tag's own SHA is not the commit);
`gh api` cannot read other repositories from a session.

## Compatibility date

**The constraint is one-directional.** `compatibility_date` (currently
`2026-12-08`, raised on 2026-12-16 from `2026-08-11`) must be ≤ the bundled
`workerd`'s ceiling. With wrangler 4.173.1 that ceiling is 2026-12-08
(`require("workerd").compatibilityDate`), so the browser tests' `wrangler
dev` runs the same runtime behaviour production gets. The raise was checked
against Cloudflare's compatibility-flags list: of the 13 flags that turn on
between the two dates, the Worker uses none of the APIs they change
(`pipeTo`, `dispatchEvent`, `request.signal`, a `cache` option on a
server-side `fetch`), has no Python, Durable Objects, WebAssembly or
Node.js compatibility, and uses no import attributes, `import.meta`,
`require()` or dynamic `import()` that the new module registry
(default from 2026-11-17) validates differently. Read the flags between the
old and new dates before every raise. Bumping `wrangler`
RAISES that ceiling, so a version bump can never violate it and needs no
boot check. Only RAISING the date is risky ("The Workers runtime failed to
start"), and CI never runs `wrangler dev`, so that's the one change worth a
local `npx wrangler dev`.

## Verification gate

`node --check` + `npx wrangler deploy --dry-run`. Runtime coverage comes
from `/verify-site` against the live deploy, not a local boot. Don't add
`wrangler dev` to routine checks — it's a server, so it never exits 0
(timeout → 124, SIGTERM → 143) and reads as failed after serving fine.
Judge it by HTTP, not exit status. `scripts/test-sw-offline.mjs` is the one
legitimate user and already does this right.

**`wrangler <cmd> | head -N` hangs** — wrangler doesn't exit on EPIPE, so a
short `head` wedges it until the command timeout. `--version | head -2`
hangs; `| head -20` is fine. Redirect to a file, or use `tail`.

## Runtime / secrets

- `FORCE_JAVASCRIPT_ACTIONS_TO_NODE24: "true"` is set on the deploy step
  (GitHub is migrating Actions to Node 24; this opts in early to suppress
  deprecation failures).
- The workflow installs **Node 22** via `actions/setup-node@v4` for the job
  steps (the `node --check` syntax check runs on it). That's separate from
  `FORCE_..._NODE24`, which targets GitHub's JS-Actions runtime, not the
  Node the steps themselves use.
- Repo secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are set at
  the repository level — same token as used by the manual deploy path.
- Every deploy also uploads `public/` as Workers static assets (the icon
  PNGs). That needs no permission beyond the script upload: the
  `assets-upload-session` call sits under the same
  `/workers/scripts/crosbynews/` resource, and a `wrangler versions upload`
  with this token uploaded assets successfully on 2026-10-14. Unchanged
  files are skipped by hash, so an ordinary deploy re-sends none of them.

## `claude.yml` — the `@claude` assistant workflow

Separate workflow, `anthropics/claude-code-action@v1`. Mentioning the
trigger phrase (default `@claude`) in an issue, an issue comment, a PR
review, or a PR review comment hands Claude the thread as context and it
does what it was asked — commenting back, or pushing a branch and opening
a PR.

Auth is `secrets.CLAUDE_CODE_OAUTH_TOKEN` (repo secret, owner-configured).
That is a **different credential from `CLOUDFLARE_API_TOKEN`** and grants
nothing on Cloudflare; a compromise there costs a Claude quota, not the
site.

**Deliberately unconstrained** (owner policy, 2026-08-15): no `--max-turns`
cap, no `--disallowedTools`, and bare `Bash` in `--allowedTools` (no
parenthesised command filter), so any shell command is permitted. The
intent is "do what we ask," so the tool surface is opened rather than
curated. `--dangerously-skip-permissions` is the further step if even the
enumerated allowlist becomes the thing in the way.

Three things worth knowing before changing it:

- **Who can fire it: anyone with write access, and no bot.** There is no
  `allowed_bots` entry. One bot path existed from 2026-09-09 to 2026-12:
  `pollen-watch.yml` filed its issue under `GITHUB_TOKEN` as
  `github-actions[bot]`, and the job `if:` and `allowed_bots` admitted that
  one event shape. It never ran once: GitHub starts no workflow run from an
  event `GITHUB_TOKEN` makes, so #348 (2026-12-04) sat 11 days unanswered
  (2026-12-15 audit, CI-7). `pollen-watch.yml` now files the issue with the
  owner's token (the `GH_TOKEN` Actions secret), so it arrives as an ordinary
  issue from `reloru`, and the bot clause and `allowed_bots` were removed
  together. Cloud sessions were never a bot path. Measured on issue #185
  (2026-08-15), a comment from a Claude Code **cloud session** reports as:

  | field | value |
  |---|---|
  | `user.login` | `reloru` |
  | `user.type` | `User` |
  | `author_association` | `OWNER` then; `MEMBER` since the repo moved to the organization `Rel0ru` |
  | `performed_via_github_app` | `claude` |

  The GitHub **UI** renders `performed_via_github_app` as an app badge, so
  these comments *look* bot-authored — but the **actor** the action's
  permission check evaluates is `reloru`, a User with write access. Cloud
  sessions therefore trigger through the ordinary human path. Do not add a
  bot entry "so Claude can trigger it".
- **The loop guard is the type check.** The action ships no documented
  self-trigger prevention, and `GITHUB_TOKEN` recursion prevention is
  **not** a backstop: the action resolves its token as
  `steps.run.outputs.github_token || inputs.github_token || github.token`,
  and the first of those is the Claude App token, which is not
  `GITHUB_TOKEN` and so *does* create new runs. Every event whose sender is a
  bot fails the job `if:`, so Claude's replies (as `claude[bot]`, or as
  `github-actions[bot]` under the `github.token` fallback) cannot re-fire it.

  | Event | Runs? |
  |---|---|
  | owner (or cloud session, as `reloru`) comments | yes |
  | `claude[bot]` replies | no |
  | `github-actions[bot]` comments `@claude` | no |
  | pollen-watch issue filed by `reloru` (the `GH_TOKEN` secret) | yes |
  | pollen-watch issue filed by `github-actions[bot]` (the fallback when the secret is missing) | no; the owner can `@claude` on it |
- **Never set `allowed_bots: "*"` — the repo is public.** The action's
  `docs/security.md` is explicit: *"A bot that matches an entry does not
  need to be installed on your repository or have write access."* So `"*"`
  hands bare `Bash` and `contents: write` to any bot account that can
  comment on a public issue. An earlier revision of this file used `"*"`
  and claimed only already-installed Apps could reach it; that was
  **wrong**. If a future surface genuinely needs a bot trigger, name that
  one login.
- **`github_token` is optional and intentionally unset.** Same precedence
  chain as above — the Claude App token is used when the App is installed,
  otherwise the workflow's `github.token`. Supplying one is only required
  for `allowed_non_write_users`, which this workflow does not use.
- **No `if:` trigger-PHRASE guard, on purpose.** The common pattern gates
  the job with `contains(github.event.comment.body, '@claude')`. GitHub
  expressions have no `toLower()` and `contains()` is case-sensitive, so
  that guard silently drops `@Claude` — the spelling a human most often
  types at the start of a sentence, and a dropped trigger is
  indistinguishable from a broken workflow. Phrase matching therefore stays
  with the action, which does it case-insensitively. Do not "optimize" it
  back into the workflow without handling case.
- **There IS an `if:` guard on the ACTOR**, and since 2026-12-12 it also
  requires a **trusted thread** (next bullet):

  ```
  github.event.sender.type != 'Bot'
  && (contains(fromJSON('["OWNER","MEMBER","COLLABORATOR"]'),
               github.event.issue.author_association || github.event.pull_request.author_association)
      || contains(fromJSON('["github-actions[bot]","dependabot[bot]"]'),
                  github.event.issue.user.login || github.event.pull_request.user.login))
  ```

  None of the phrase-guard risk above — it never inspects the comment body.
  Measured on #184 before the type check existed: a single `@claude`
  interaction spawned **two** extra no-op runs (`31919355089`,
  `31919520557`), both from `claude[bot]`'s own replies starting a runner
  that immediately exited. Verified identities: `reloru` → `type: User`
  (owner *and* Claude Code cloud sessions), `claude[bot]` → `type: Bot`
  (this workflow's replies).

- **Trusted threads only (2026-12-12): whose text Claude reads, not just
  who starts it.** The actor guard and the action's write-access check
  decide who can *start* a run. They say nothing about the thread Claude
  then reads. The repo is public, so anyone can open a pull request (and,
  until issues were restricted to collaborators on 2026-12-12, an issue).
  When the owner or a cloud session `@claude`s, labels or assigns such a
  thread, Claude reads a stranger's title and body with bare `Bash` and
  `CLAUDE_CODE_OAUTH_TOKEN` in its environment: the "Comment and Control"
  prompt-injection class. The action (v1.0.290, checked in its source)
  already strips HTML comments, invisible characters and hidden HTML
  attributes, refuses actors without write access, denies code-running
  commands on PRs whose author lacks write access (`restrict_untrusted_prs`,
  default on) and redacts GitHub and Anthropic tokens from its output, but
  plain visible text reaches Claude unchanged. Two guards close that:

  - the job `if:` above requires the issue or PR to be opened by an
    `OWNER`/`MEMBER`/`COLLABORATOR`, or by `github-actions[bot]`
    (a pollen-watch issue filed by the fallback token) or `dependabot[bot]` (its PR bodies quote upstream
    release notes; accepted risk, they come from the repo's own
    dependencies);
  - `include_comments_by_actor` limits the comments, reviews and review
    comments Claude sees to `reloru`, `claude[bot]`, `github-actions[bot]`,
    `dependabot[bot]` and `github-advanced-security[bot]`, so a stranger's
    reply on one of the owner's threads is dropped. Add a collaborator's
    login there if one is ever added.

  | Event | Runs? |
  |---|---|
  | owner `@claude`s on an owner-opened issue or PR | yes |
  | owner `@claude`s, labels or assigns a stranger's issue or PR | no |
  | owner `@claude`s on a Dependabot PR | yes |
  | pollen-watch issue opened by `reloru` | yes |
  | owner `@claude`s on a pollen-watch issue opened by `github-actions[bot]` | yes |
  | stranger comments on an owner thread, owner then `@claude`s | yes, stranger's comment filtered out |

`permissions:` is `contents: write`, `pull-requests: write`,
`issues: write`, `actions: read`, `id-token: write`. `contents: write` is
what lets Claude push a branch; it still **cannot** push to `main`, which
`new-relo-main-ruleset` and classic protection guard (PR mandatory, linear
history, five required checks; "Branch protection" below). That ruleset — not this token's scope — is the backstop
on production. `actions: read` pairs with `additional_permissions:
actions: read`: one grants the token scope, the other enables the CI-reading
tools (`get_ci_status`, `get_workflow_run_details`, `download_job_log`).

## Branch workflow after a squash-merge

A session cannot delete a branch or write repo settings: both the git proxy and the GitHub API answer 403. "Automatically delete head branches" is on, so a squash-merge removes its own head branch; don't retry those writes.

PRs are squash-merged. After a squash-merge, the old branch diverges from
main (its history is rewritten into one commit). Always branch fresh off
`origin/main` before starting new work; never reuse a branch that was
already merged **by just continuing to commit on it** — main has a
rewritten single commit where your branch has the full original history,
so a naive push diverges or conflicts.

There's one sanctioned exception, used repeatedly across PRs #48–70: to
keep working on the *same* long-lived feature branch across many small
PRs, reconcile immediately after each squash-merge with
`git fetch origin main && git merge -X ours origin/main` (merge, not
rebase) and push, before opening the next PR from that branch. `-X ours`
discards the now-redundant diff (main already has your changes, squashed)
while keeping the branch valid for a fresh PR. This is different from
resuming a stale branch untouched — always reconcile first.

## Branch protection: two systems at once

The repo is **public** and **MIT licensed** (`LICENSE`, added 2026-08-09;
`package.json`'s `license` field matches). `main` is protected by **two
systems at once**, classic branch protection AND a repository ruleset
(`new-relo-main-ruleset`). GitHub evaluates both and applies the union, so
"why did this merge get blocked" has two places to look. Both are readable
from a session (`GET repos/Rel0ru/new-relo/rulesets/20437066` and
`GET …/branches/main/protection`); writing either is a dashboard step for the
owner. This section is the live state read on 2026-12-16, after the
repository moved to the organization `Rel0ru` (the ruleset was re-saved at
2026-12-16 01:13 UTC); until then it described settings that were no longer
live (2026-12-15 audit, DOC-4).

**The ruleset** (`new-relo-main-ruleset`, active, no bypass actors):
`deletion` and `non_fast_forward` (no branch deletion, no force-push),
`pull_request` with `required_approving_review_count: 0` and squash as the
only merge method (a PR is mandatory, no approval needed, which is what makes
solo squash-merges work), `required_linear_history`, and
`required_status_checks` listing **four** checks, `Build check (dry-run)`,
`Syntax check`, `Analyze (actions)` and `Analyze (javascript-typescript)`
(the last two are the CodeQL workflow's jobs), with
`strict_required_status_checks_policy: false`. It has **no** `code_scanning`
rule.

**Classic protection**: required status checks `Syntax check`,
`Build check (dry-run)` and `CodeQL` (the code-scanning check run, from the
`github-advanced-security` app) with **`strict: true`**, linear history, no
required approvals, no force-push or deletion, and **`enforce_admins: false`**.

**Effective rule: five required checks**, `Syntax check`,
`Build check (dry-run)`, `Analyze (actions)`, `Analyze (javascript-typescript)`
and `CodeQL`, all of them Actions jobs or Actions-run scans. `CodeQL`
**fails on new high-severity alerts**: it failed on #357 for two
`js/incomplete-url-substring-sanitization` alerts in a test stub, and passed
once the stub matched on the parsed hostname. Classic protection asks for the
branch to be up to date with `main`, but it does not bind admins: #355 merged
on 2026-12-16 one commit behind `main` (#352 had landed). Update the branch
when `main` has moved anyway, so CI has tested what lands.

`Dependabot` (only on Dependabot's own PRs) and `Deploy to Cloudflare Workers`
(`if: push to main`, never on a PR) are not required and must not be: either
would block every PR, with no session-side fix.

**`Require code quality results` and `Restrict code coverage` are
available in the ruleset UI but must stay OFF** — this repo has neither
GitHub Code Quality nor any coverage-instrumented test run wired up
(`grep -riE "nyc|c8|istanbul|coverage" package.json .github/workflows/` →
nothing), so either would create the identical deadlock: a required gate
no tool ever satisfies. Enabling would need standing up the underlying
tool first and confirming it posts results on a real PR — never flip the
ruleset rule before that.

Secret scanning + push protection are **on** (free on public repos): a push
containing a detectable secret is blocked before it lands.
