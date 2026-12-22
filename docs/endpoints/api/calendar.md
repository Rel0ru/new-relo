# `GET /api/calendar`

The same KV data behind `/calendar`, as public JSON.

Shared contract: `docs/endpoints/api/README.md`.

| | |
|---|---|
| **Builder** | `apiCalendar(data)` (`src/features/calendar.js`) |
| **Loader** | `loadCalendar(env)` → `calendar` KV |
| **Cache** | `public, max-age=1800` |

## Response

Upcoming Crosby ISD events, soonest first, capped at 60, after `tidyEvents()`: an exact repeat is listed once, one all-day title on consecutive days is one event whose `end` is the day after the last (exclusive, as in iCal; null for a single day), and entries that name the same break collapse into the longest (`docs/pages/calendar.md`). Upcoming means today's all-day entries through the end of the Central day, and timed entries until their end (or an hour after the start when the feed gives no end), judged on the Central clock (`upcomingEvents()`, `docs/pages/calendar.md`). Floating Central wall-clock: timed events as zone-less local ISO, all-day events as plain dates — the same convention as the `Event` JSON-LD on `/calendar`.

## Page

`docs/pages/calendar.md` documents the data source, refresh cadence, and failure
mode in full — this endpoint renders exactly the same snapshot.
