# `/emergency` — emergency resources

A bilingual directory of official emergency contacts for Crosby / NE Harris
County. Pure static content — **zero data loading**.

| | |
|---|---|
| **Handlers** | `emergencyHtml(lang)` / `emergencyMarkdown(lang)` — `src/pages/emergency.js` |
| **Content** | `EMERGENCY` / `EMERGENCY_ES` objects, `{h, p, links}` shape |
| **Route** | `PAGE_HANDLERS["/emergency"]` (`src/router.js`) |
| **Spanish** | `/es/emergency` |
| **Cache** | `public, max-age=3600` |
| **Negotiation** | `Accept: text/markdown` or `?format=md`; `Vary: Accept` |
| **Nav label** | "Emergency" / "Emergencias" (`m-only`, under More) |

## Content blocks

All sections come from the `EMERGENCY` / `EMERGENCY_ES` objects — there is no
live data on this page and it cannot fail.

| Section | Contents |
|---|---|
| Emergency numbers | 911, HCSO non-emergency, Poison Control, 988, 211, plus a note that **Houston 311 does not cover unincorporated Crosby** |
| Official alert channels | ReadyHarris, NWS HGX |
| Flood tools | Harris County FWS, the FEMT address-level floodplain lookup, HCFCD, FloodSmart/NFIP 30-day-wait basics, our `/water` |
| Roads | TranStar, DriveTexas |
| Utilities | CenterPoint outage and gas-leak reporting |
| Industrial | East Harris County **CAER** incident line, 281-476-2237 / ehcma.org — Crosby has plants of its own |
| Shelters & recovery | Red Cross, DisasterAssistance.gov |
| Hurricane prep | H-GAC's evacuation zones, TxDOT's evacuation routes, and NHC's surge maps, which do reach Crosby's river side. See "Evacuation zones and routes" |

Phone numbers are `tel:` links.

## Evacuation zones and routes

Read 2026-12-23:

- **Zones.** 77532 is in none. It is on no list of H-GAC's Zip-Zone map (revised
  April 2025, valid through December 2026; the National Weather Service hosts a copy
  at `weather.gov/media/hgx/ZipZoneMap2026.pdf`, whose text layer is unreliable, so
  it was read by eye), and H-GAC's data layer behind Harris County's "Hurricane
  Evacuation Routes and Zones 2026" map marks it "NOT Zip-Zone"
  (`HGAC_Hurricane_Evacuation__ZipZones__Updated`, edited 2026-07-30). Highlands
  (77562) and Channelview (77530) are in Zone C, Baytown in B and C.
- **Routes.** TxDOT's layer (`TxDOT_Evacuation_Routes`, edited 2026-06-04), its
  Houston map (May 2025) and H-GAC's map agree: the nearest to Crosby are I-10, 8
  miles south, and SH 146, which runs through Dayton. US-90 is one only from
  Liberty east. Until 2026-12-23 the page told people to expect evacuation traffic "on
  US-90 and I-10" and did not name SH 146.
- `h-gac.com` answers automated clients with Cloudflare's "Just a moment" browser
  check (403), so neither its page nor its own 2026 map file could be read from a
  session. Whether that file is a newer edition than the April 2025 one is unknown.

**Every external link and phone number was curl-verified before shipping.**
Findings worth keeping: `texaspoison.com` is a parked domain now, so poison
numbers point at poison.org; `ready.gov`, `disasterassistance.gov` and
`ehcma.org` WAF-block datacenter curl but are canonical and correct.

## Canonical & sitemap

- Canonical `https://crosbynews.com/emergency` · Spanish `/es/emergency`
- `hreflangTags("/emergency")`
- In `PAGE_PATHS` → `Link: rel="canonical"`
- `sitemap.xml`: yes — no `<lastmod>`, because no feed dates the page

## Meta

- Title from `EMERGENCY.title` — Crosby, TX — crosbynews.com
- Description from `EMERGENCY.description`
- OG title/description/type/url
- JSON-LD: `JSONLD_SITE` + `jsonldEmergency(lang)` (`WebPage`)
- `sharedHead(lang)` (`src/seo.js`): viewport, `theme-color` `#0b3d61`, `og:site_name`, `og:locale` (`en_US` or `es_MX`, the other as `og:locale:alternate`), absolute `og:image` (`/og-image.png`, 512×512 PNG with type/width/height/alt), `twitter:card`, PNG tab icons, inline 180px PNG `apple-touch-icon`, `<link rel="manifest">`

## CSP

No inline script.

## Locale

Fully translated — `EMERGENCY_ES` is a parallel content object, not a
machine translation, so both languages are hand-written. Agency names and phone
numbers are identical in both.

## Inbound links

Linked prominently from `/alerts` (the intro row directly under the status
panel, in both languages and in the markdown), from the shared footer
("Emergency" / "Emergencias"), from `/sitemap`, and from `llms.txt`. It is kept
off the flat desktop topbar deliberately, to avoid re-wrapping it.
