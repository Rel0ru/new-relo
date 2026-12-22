# `/alerts` — active alerts + severe-weather guide

Active NWS alerts for Crosby, plus an evergreen plain-language guide so the page
stays substantial when nothing is active (it is quiet most of the year, and a
bare "no alerts" page is thin content).

| | |
|---|---|
| **Handlers** | `alertsHtml(data, lang)` / `alertsMarkdown(data, lang)` — `src/features/alerts.js` |
| **Route** | `PAGE_HANDLERS["/alerts"]` (`src/router.js`) |
| **Spanish** | `/es/alerts` |
| **Cache** | `public, max-age=300` |
| **Negotiation** | `Accept: text/markdown` or `?format=md`; `Vary: Accept` |

## Content blocks

| Block | Source |
|---|---|
| Tab row (`weatherTabs()` in `src/chrome.js`), first in `<main>`: Weather, Hourly, Radar, Rain, UV, Alerts, with this page marked current. Below about 400 px it wraps to a second line rather than scrolling, so the current tab stays on screen (`test-layout` pins it at 320 and 375 px). Not in the Markdown version | static |
| Status panel — active count, an all-clear, or, when the list is empty and was last read over an hour ago, a grey "Alerts have not been checked since …" with a link to NWS (`alertsChecked()`; the front page card, the footer, `/weather`, the badge, MCP and the page script follow the same rule). With alerts its title is the `<h2>` above each alert's `<h3>`, so no heading level is skipped (`scripts/test-headings.mjs`) | `weather` KV `alerts` |
| Emergency-resources row, directly under the status panel | static, links `/emergency` |
| Full alert products — event, headline, description, instruction, and when it ends: "In effect until" the event's own end (`ends`), "until further notice" when NWS's VTEC line has no end, and `expires` only for a product that has nothing else (`alertUntil()`, `src/lib/alert-status.js`). `expires` is when the NWS *message* goes stale, often hours before the event ends, and the page printed it until 2026-12-22 (audit UI-14) | `weather` KV `alerts`, verbatim NWS |
| **Severe storm outlook** (`severeOutlookHtml()` / `severeOutlookMarkdown()`, `src/features/severe.js`): the Storm Prediction Center's day 1-3 categorical risk at Crosby's point, each period with its words ("Marginal risk (level 1 of 5)", "No thunderstorms forecast") and SPC's one-line meaning, a hand-written Spanish version, and a note that it is a forecast, not a warning. Periods that have ended are dropped. `data-nosnippet` on the list | `severe` KV (see Data) |
| **Severe-alert push opt-in** (`#push-optin`) | `/api/push/vapid-key`; hidden without support or a key |
| Evergreen severe-weather guide (`ALERT_GUIDE` / `ALERT_GUIDE_ES`) — watch vs warning, what each product means, what to do | static |
| RSS discovery link | `/alerts.xml` |

This module also **owns the compact banner other pages show** —
`alertsBanner()` plus `ALERT_BANNER_CSS`, `alertRank` and `alertSummaryLine`.
It lived in `home.js` as `hubAlertsBanner` while the hub was its only caller;
once `/weather` needed it too, a weather page importing the hub's component was
backwards, and alerts are this module's domain. Both callers share one function
and one CSS constant so they cannot drift, and the banner is deliberately the
same red as this page's status panel — a reader who follows the link should
land somewhere that looks like where they came from.

**This page is the only place full alert products render.** Everywhere else
gets count + worst type + one summary line and a link here.

## Push opt-in

Progressive enhancement, driven by `PUSH_CLIENT_SCRIPT`. Stays hidden when the
browser lacks push support or `/api/push/vapid-key` returns `null` — **except on
iPhone Safari tabs**, where it shows an add-to-Home-Screen hint (`data-ios`)
instead, because iOS exposes Web Push only to Home-Screen web apps and a
plain-tab visitor would otherwise never learn the feature exists.

Two Safari behaviors are baked into the click handler and must not be
"tidied up":

1. `Notification.requestPermission()` must be the **first** await in the tap
   handler — Safari only honors the prompt during the tap's transient activation.
2. base64url → bytes padding uses the plain `while (s.length % 4) s += "="` loop.
   A slicker closed-form pad expression shipped broken once: `atob` threw on
   every subscribe attempt, in every browser.

Only life-threatening **warnings** push (`SEVERE_PUSH_EVENTS` in `src/push.js`: Tornado, Flash
Flood, Hurricane, Hurricane Force Wind, Extreme Wind, Tropical Storm) — never
watches or advisories, to avoid alert fatigue. Verified live: an active Special
Weather Statement correctly did not push.

Turning alerts on also sends one notification: `/api/push/subscribe` stores an
endpoint only after its push service accepts a wake-up, and the service
worker answers that wake-up with "Crosby, TX weather alerts are on"
(2026-12-01 audit, SEC-5). The `data-off` text says so in both languages, and
`/privacy` lists it among the times the site wakes a device. When the site refuses
a subscription (the push service did not accept the wake-up, or 800 are
stored), the script unsubscribes the browser's copy as well, so a later visit
does not read it as alerts being on. `test-push` runs the real inline script
and the real `/sw.js` text against stubs to pin both. The script also stores
the page's language for the service worker before subscribing, so a
subscriber from `/es/alerts` is notified in Spanish and sent to `/es/alerts`
(`docs/endpoints/sw.js.md`).

## Data

`loadWeather(env)` → `weather` KV `alerts`, minus any whose event has ended. On
throw: `renderError`, 502. The cron fetches the alerts apart from the forecast
(`fetchWeatherParts()`), so a failed forecast neither hides a new warning nor
stops its push; they carry their own stamp, `alertsUpdated`, which is the
"Updated" time on this page (2026-12-22 audit, LIVE-9; pinned by
`scripts/test-alert-refresh.mjs`).

The severe storm outlook comes from `loadSevere(env)` → `severe` KV, written by
the cron about every 30 minutes (`severeDue()`). `fetchSevereOutlook()` reads
SPC's `day{1,2,3}otlk_cat.lyr.geojson` and keeps, for each day, the highest
category whose polygon contains Crosby's point (`outlookAtPoint()`, ray casting
with holes), or null when none does. A failed request or an unreadable shape
throws, so the last outlook stays; a load failure drops only this section,
never the page. Issue #94 also asked about two things this does not carry: NWS
Houston/Galveston's text Hazardous Weather Outlook, which HGX no longer issues
(api.weather.gov lists 40 offices that do, checked 2026-12-16), and lightning
strikes, whose real-time networks are commercial. Worker reachability to
`www.spc.noaa.gov` was canary-verified from the deployed runtime on
2026-12-16. `scripts/test-severe.mjs` pins the reading against SPC's real
GeoJSON (`scripts/fixtures/spc/`) and hand-built polygons, both languages and
MCP `get_alerts`.

## Canonical & sitemap

- Canonical `https://crosbynews.com/alerts` · Spanish `/es/alerts`
- `hreflangTags("/alerts")`
- In `PAGE_PATHS` → `Link: rel="canonical"`
- `sitemap.xml`: yes — `changefreq: hourly`, `priority: 0.7`, no `lastmod`
- Precached by the service worker (`/alerts` and `/es/alerts`) — storm-critical

## Meta

- Title "Crosby, TX Weather Alerts" / "Alertas meteorológicas de Crosby, TX"
- Per-language description covering alerts, warnings, watches and the guide
- `<link rel="alternate" type="application/rss+xml">` → `/alerts.xml`
- OG title/description/type/url
- JSON-LD: `JSONLD_SITE` only
- `sharedHead(lang)` (`src/seo.js`): viewport, `theme-color` `#0b3d61`, `og:site_name`, `og:locale` (`en_US` or `es_MX`, the other as `og:locale:alternate`), absolute `og:image` (`/og-image.png`, 512×512 PNG with type/width/height/alt), `twitter:card`, PNG tab icons, inline 180px PNG `apple-touch-icon`, `<link rel="manifest">`

## CSP

Inlines `PUSH_CLIENT_SCRIPT` (`src/assets/client-scripts.js`), hash-allow-listed by `contentSecurityPolicy()`.
The script's bytes are **language-agnostic** — every user-facing string is read
from `data-*` attributes on `#push-optin` — so one hash serves both languages.
This is the only page that carries it.

## Locale

Page chrome and the severe-weather guide are translated (`ALERT_GUIDE_ES`).
Each Spanish guide heading starts with the NWS product's English name, kept so
a reader recognises it on a live alert; that name (the entry's `en` field) is
marked `lang="en"` in HTML and the Spanish gloss after it is not.
**Alert text itself stays in NWS's official English**, in both languages. Same
reasoning as `/weather`: NWS publishes no Spanish alert API, and a mistranslated
warning is a safety problem, not a copy problem.
