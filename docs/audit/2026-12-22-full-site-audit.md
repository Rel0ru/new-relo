# Full site audit — 2026-12-22

(in progress)

## Process log

- **09:45** Started. Read `CLAUDE.md`, the rule files, the `/verify-site` and `/kv` skills, and the 2026-12-15 and 2026-12-19 audits. `main` is at `3025e6d` (#382); nothing has merged since the last audit.
- **09:46** Syntax over `src/` passes; `npm audit` 0; dry-run build passes; all scripts started in the background. All 68 sitemap pages answer 200 as HTML and Markdown. Read the English pages in full as Markdown. To follow up: a Sheldon flood warning that ends the day before it was issued; the same winter break printed three times a day on `/calendar` and the front page; sources missing from `/privacy`.
- **09:47** Diffed all 1,706 `nws_events` rows in D1 against the Iowa Environmental Mesonet's archive, by event key and by the time of the product that issued each. DATA-12 (the "Issued" dates are the forecast start) and DATA-13 (one advisory missing) come from this.
- **09:51** Schemas (11 API bodies, 16 MCP outputs) valid; every other route as documented; upstreams compared; 328 outbound links checked; all pages rendered from a copy of the live data at 14 simulated dates (New Year, both 2027 time changes, Feb 29 2028): no failure. Axe on 272 page loads, the Nu checker, page metadata, the zone, DNS, certificates and GitHub: clean.
- **09:53** Read the push and cron code. Cloudflare's subrequest analytics per 15 minutes: 34 of 517 ticks since Dec 17 have fewer than six NWS answers, each with an aborted request; `aqi_daily.readings` (one per stored weather refresh) was 96 a day through Dec 10 and 84-94 since the 10-second timeout shipped. LIVE-9. The site's own `alerts` table shows one event under several ids: LIVE-10.
- **09:55** Alert end times: the pages print the CAP `expires` (UI-14). Of 854 alerts active nationwide, 741 have a later `ends`, and 146 have an `expires` already past. Spanish pages: no unmarked English. Screenshots of the main pages at 390 and 1280 px read. The read-only half ends here; fixes start.
