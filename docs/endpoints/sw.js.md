# `GET /sw.js`

The service worker. Offline resilience for storm time, when Crosby's connectivity
is at its flakiest exactly when the site matters most.

| | |
|---|---|
| **Source** | the `SW_SCRIPT` constant (`src/assets/sw-script.js`), served **byte-for-byte** |
| **Content-type** | `text/javascript; charset=utf-8` |
| **Cache** | `no-cache` — so a deploy is picked up on the next visit rather than after a stale-cache window |
| **Registered from** | `HOME_SCRIPT`, so the registration's CSP hash recomputes automatically |

## Cache version

`CACHE = "crosby-v5"`. **Bump it when changing this script's behavior** — the
`activate` handler sweeps every cache whose name is not the current one. Bumped
from `crosby-v3` when the precached tab icon changed from `/favicon.svg` to
`/favicon-32.png`, so the orphaned SVG entry is swept, and from `crosby-v4` when
notification tags changed.

`PRECACHE`: `/`, `/alerts`, `/es`, `/es/alerts`, `/manifest.json`,
`/favicon-32.png` — the storm-critical set. `addAll` rejects wholesale if any
entry fails, so every non-page entry must be served; `scripts/test-icons.mjs`
checks that.

## Strategy

- **Navigations:** network-first, so pages are always fresh online. A successful
  query-less response is cached as it goes (query-ful URLs are skipped so
  variants cannot bloat the cache). Offline, it falls back to the cached copy, or
  to the language hub (`/es` for `/es/*`, else `/`).
- **Precached assets:** **stale-while-revalidate** — the cached copy is served
  immediately (still instant, still offline-proof) and a background fetch
  refreshes it for next time. Never revert this to plain cache-first. Navigations
  return from the branch above and never reach here, so the only paths this
  actually serves are `/manifest.json` and `/favicon-32.png` — and cache-first has
  no expiry, so an installed PWA kept the manifest it downloaded at install
  forever (wrong name, icons, theme colour or `start_url`), with a `CACHE` bump
  the only escape. Silent, and invisible on a fresh device because only
  already-installed clients are affected. `scripts/test-sw-revalidate.mjs` is the
  regression gate; it reports `v1,v1,v1` against the old cache-first code.
- Non-GET and cross-origin requests are ignored.

## The `ignoreVary` gotcha

Every `caches.match` call passes `{ ignoreVary: true }`, and **must**. The content
pages send `Vary: Accept`, the Cache API respects Vary, and a navigation's
`Accept` header never equals the precache fetch's `*/*` — so without it every
offline match misses and collapses to the hub. This was caught in testing, not in
production.

## Push

Carries the `push` and `notificationclick` handlers. The Worker sends a
**payload-less** VAPID wake-up, so this script composes the notification itself:
it fetches `/api/weather` with `cache: "no-store"`, filters against its own
`PUSH_EVENTS` list, and shows one notification per active severe warning.
`userVisibleOnly` requires *something* be shown. With no severe warning in
effect it shows "Crosby, TX weather alerts are on" and says nothing is in
effect: that is the wake-up `/api/push/subscribe` sends to check a new
subscription, or a warning that expired before the fetch. Until 2026-12-01
that case said "A severe weather alert may be active", which a subscribe-time
wake-up would have turned into a false alarm (audit SEC-5). The
fetch-failure path keeps the "may be active" prompt rather than a silent,
penalized push.

Each notification's `tag` is the warning's VTEC event (`KHGX.TO.W.0042`,
`alertTag()`), or the alert id when there is none, so an NWS update replaces the
notification on the screen instead of adding another.

`PUSH_EVENTS` here is **kept in sync by hand with `SEVERE_PUSH_EVENTS` in the
Worker.** Changing one means changing both.

Notification art is PNG: `icon: "/icon-192.png"`, `badge:
"/notification-badge.png"`. The badge is a white silhouette because Android
draws a badge from its alpha channel only, in the status bar; a colour icon
there renders as a solid blob.

**Spanish subscribers get Spanish notifications.** The opt-in on `/alerts`
and `/es/alerts` stores the page's language in Cache Storage (cache
`crosby-push`, key `/push-lang`, "en" or "es") before it calls
`/api/push/subscribe`, whose confirming wake-up arrives before that call
returns; turning alerts off, or a refused subscription, deletes it. The `push`
handler reads it (`pushLang()`, English when nothing is stored, as for
subscriptions made before 2026-12) and composes from `PUSH_TEXT`: the
confirmation and the fetch-failure prompt in Spanish, a warning titled with its
hand-written Spanish name (`PUSH_EVENTS_ES`, the record's wording, "Aviso de
tornado") and a fixed Spanish body rather than NWS's English headline, the
notification's `lang` set, and `data.url` `/es/alerts`. `activate` keeps
`crosby-push` when it clears old caches. Until 2026-12 every notification was
English and opened `/alerts` (2026-12-15 audit, UI-13). The Spanish strings
are `\\uXXXX` escapes in the source, so the shipped script is ASCII.

`notificationclick` focuses an existing window on the notification's page
(`/alerts` or `/es/alerts`) or opens one.

## Escaping

The script contains `\\uXXXX` and `\\n` sequences that are literal in the
template literal and become real escape sequences in the shipped JS. Reformatting
or "cleaning up" those escapes silently ships broken client code, and
`node --check` cannot see it — the whole thing is a string as far as the Worker
is concerned.

## Verification

`scripts/test-sw-offline.mjs` boots `wrangler dev`, registers and precaches, then
**kills the server** and re-navigates against a persistent profile, asserting
cached pages serve themselves and uncached paths fall back to the language hub.

It has to kill the server because Playwright's `setOffline` does **not** apply to
SW-initiated fetches. Run it after any change here rather than re-deriving the
procedure.

## CSP

`worker-src` is not set, so service-worker loading falls back to
`script-src 'self'`, which passes.
