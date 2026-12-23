// Site-wide constants: where Crosby is, how we identify ourselves upstream, and
// the canonical origin every generated URL is built from.

export const LAT = 29.9119;
export const LON = -95.0608;

// NWS requires a descriptive User-Agent on every request.
export const NWS_HEADERS = {
  "User-Agent": "crosbynews.com",
  Accept: "application/geo+json",
};

export const KV_KEY = "weather";
export const TZ = "America/Chicago";
// Canonical origin — used for robots.txt, sitemap, canonical link, and Link
// headers so everything consolidates to the brand domain.
export const SITE = "https://crosbynews.com";

// Every upstream fetch() passes AbortSignal.timeout(UPSTREAM_TIMEOUT_MS). The
// cron fetches feed after feed in one invocation, so one upstream that accepts
// a connection and never answers would hold the rest of the tick behind it;
// with a timeout it throws and the last good snapshot stays (2026-12-15 audit,
// LIVE-6). scripts/check-fetch-timeouts.mjs fails a call without a signal.
export const UPSTREAM_TIMEOUT_MS = 10000;

// The one upstream read made while a visitor waits, the alert list for a phone a
// warning has just woken (fetchAlertsNow()), gives up sooner: the stored list
// answers when NWS is slow.
export const ALERTS_NOW_TIMEOUT_MS = 3000;
