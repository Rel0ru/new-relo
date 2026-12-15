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
