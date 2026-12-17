# PurpleAir

`/air` and `/es/air` show the median of the PurpleAir sensors within 15 miles
of Crosby, corrected with EPA's formula. Code: `src/features/purpleair.js`.
Test: `scripts/test-purpleair.mjs`. Page: `docs/pages/air.md`.

## The key

`PURPLEAIR_API_KEY`, a READ key from develop.purpleair.com, is a Worker secret
(set in the Cloudflare dashboard, 2026-12-16). A GitHub Actions secret of the
same name exists; CI does not use it. With no Worker secret the cron skips
PurpleAir and the card never shows. The key goes in the `X-API-Key` header,
never in an address, so no error message or log can carry it.

## Licence

PurpleAir's Terms of Service (updated July 18, 2022,
`purpleair.com/policies/terms-of-service`, read 2026-12-17):

- The only grant that lets the data reach anyone else is to distribute the
  "Licensee Product" to End Users, "subject to your provision of written
  notice thereof to PurpleAir". The other grants cover internal testing.
- The data and anything derived from it reach third parties only "as
  incorporated in the Licensee Products"; API calls are made only by the
  licensee.
- Attribution "shall be accompanied by conspicuous attribution" per
  `purpleair.com/attribution`.

What follows for this site:

- **Written notice before the card goes live.** The owner sends it from the
  PurpleAir account's email to contact@purpleair.com, describing the use
  below. **Sent 2026-12-17, 6:48 AM CT**, by the owner from the account's
  email, subject "Written notice of use of PurpleAir data: crosbynews.com". It
  describes the card on `/air` and `/es/air` (and the page's Markdown
  version), the hourly server-side fetch, that the data is not offered through
  the API, feeds, downloads or AI tools, and the attribution below. A reply
  from PurpleAir that asks for changes goes here.
- **The readings stay on the `/air` pages**, HTML and Markdown. Never in
  `/api/*`, MCP, the RSS feeds, `llms.txt`, the D1 record, an issue, a commit
  or a test fixture (`scripts/fixtures/kv/purpleair.json` is invented). Never
  one sensor's reading, name or location: the API is never asked for `name`,
  and coordinates are used to measure distance and not kept.
  `test-purpleair` compares the API, MCP, feeds and `llms.txt` with and
  without the key, and `/api/health`'s row carries status only.
- **Attribution.** A median of several sensors is a "Data Derivative" (the
  Terms count a compilation as one; only a correction factor alone is not),
  so the guide's "Powered by PurpleAir", with a link to purpleair.com, which
  the guide requires for "data visualizations, widgets, screens". The card
  gives a category on a health page, so it also carries the guide's
  disclaimer for health insights, verbatim with this site's name. Both stay
  in English on `/es`, marked `lang="en"`.

## Method

EPA's, as used on AirNow's Fire and Smoke Map ("AirNow Fire and Smoke Map
questions and answers", `document.airnow.gov`):

1. Each sensor's 60-minute averages of channels A and B
   (`pm2.5_60minute_a/_b`). For an outdoor sensor these are the `atm`
   variant, the one EPA applies its correction to ("since 10-minute averages
   are not currently available for the cf_1 data").
2. Valid when A and B are within 5 µg/m³ **or** 70% relative percent
   difference, and the sensor reported within the last 20 minutes
   (`max_age=1200`, then checked again).
3. A and B averaged, then the extended U.S.-wide correction (Oct 2021,
   Eq. 4), piecewise at 30, 50, 210 and 260 µg/m³ with the sensor's
   humidity. A negative result is 0. A sensor without humidity is left out.
4. The median over the valid sensors, needing at least three.
5. The category from the AQI's PM2.5 breakpoints after the 2024 revision
   (EPA-454/B-24-002, May 2026, Table 6: 9.0, 35.4, 55.4, 125.4, 225.4, and
   500 at 325.4), the concentration truncated to one decimal.

The page gives the concentration and the category, not an AQI number: EPA's
PM2.5 index is a 24-hour (NowCast) value and this is a 1-hour average.

**Checked 2026-12-17** against AirFire's export of the Fire and Smoke Map's
corrected values (`airfire-data-exports…/pas.csv`, not used by the site), for
the 33 sensors in the box with humidity:

- **The formula.** This code's Eq. 4 applied to AirFire's own hourly
  `raw_pm25` (with each sensor's humidity from this site's read half an hour
  later) gives AirFire's `epa_pm25` within 0.5 µg/m³ for 31 of 33 sensors,
  within 1.04 for all (median gap 0.22).
- **The inputs.** Eq. 4 on PurpleAir's 60-minute averages read at 03:34 UTC,
  against AirFire's 03:00 hour: within 1 µg/m³ for 26 of 33 (median gap
  0.56, largest 5.2, this site's value usually the lower). The two cover
  different hours, and the largest gaps are where AirFire's raw value is far
  higher (28.6 against 19.4 for one sensor), so the readings moved between
  them. The 10-minute averages matched worse.

Eq. 4's transcription is continuous at each breakpoint; `test-purpleair` pins
values on both sides of each, worked out by hand.

## Cadence and cost

- Readings about hourly (`purpleAirDue()`), the list of nearby sensors about
  daily, both from the cron. A page request reads KV only. `/air` hides a
  reading over three hours old.
- A 429 backs off an hour; a 402 (out of points) or 403 six hours. The state
  is stored on a failure, so a failure is not retried every tick, and the last
  good reading is kept.
- Points, computed from PurpleAir's "API Pricing" article, not yet observed
  per call: a base cost of at most 5 points a call plus each field's cost per
  row (1 point for a one-channel field, 2 for a two-channel average). The
  hourly call asks for 4 fields of about 23 sensors: at most about 120
  points, so about 2,900 a day and 88,000 a month, plus a daily list call of
  a few hundred. The account started with 1,000,000 free points; the
  organization endpoint read 999,715 after the 2026-12-17 canaries (its
  balance lagged the calls, so no single call's cost could be read from it).
  That lasts about 11 months. After that, the smallest purchase is $10 for
  1,000,000 points (100,000 per dollar), about $1 a month. Read the balance
  at develop.purpleair.com after the first live day to confirm.
- `/api/health` row `purpleair` (`docs/endpoints/api/health.md`).
