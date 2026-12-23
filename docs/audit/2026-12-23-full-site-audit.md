# Full site audit — 2026-12-23

In progress. Started Wednesday 2026-12-23 02:30 UTC (Tuesday 8:30 PM CST) on
branch `cc/keen-brahmagupta-0xhzgn`, from `main` at `4f2091c` (#383).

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
- **02:33** `/water` says "All gauges are normal" while its own card for Goose
  Creek says "Unavailable" (no reading since Dec 15).
