// When an NWS alert ends, and whether the stored alert list is recent enough to
// say nothing is in effect. Its own module because the pages, the footer, the
// badge, the API and the MCP server all ask, and features/alerts.js already
// imports the page chrome.

import { T } from "../i18n.js";
import { fullTime } from "./format.js";

// When an alert ends. NWS's CAP message carries two times: `ends`, when the
// hazard is expected to end, and `expires`, when the MESSAGE goes stale and a
// newer one should have replaced it. The pages printed "In effect until" from
// `expires` until 2026-12-22, hours or days too early for anything NWS updates
// while it runs (audit UI-14: a wind advisory in effect to 6 PM read "until
// 12 PM"). `expires` is the end only for a product with no event end of its
// own. A VTEC line that ends in zeros is NWS's "until further notice".
const openEnded = (a) => (a?.parameters?.VTEC ?? []).some((v) => String(v).includes("-000000T0000Z/"));
export function alertEnd(a) {
  if (a?.ends) return a.ends;
  return openEnded(a) ? null : (a?.expires ?? null);
}
export const alertInEffect = (a, now = Date.now()) => !(Date.parse(alertEnd(a) ?? "") <= now);
// "until Dec 22, 2026, 6:00 PM CT" / "until further notice" / "" when NWS gave
// no end at all. `stamp` lets the HTML wrap the time in <time>.
export function alertUntil(a, lang = "en", stamp = (iso) => `${fullTime(iso, lang)} CT`) {
  const end = alertEnd(a);
  if (end) return `${T(lang, "until", "hasta")} ${stamp(end)}`;
  return openEnded(a) ? T(lang, "until further notice", "hasta nuevo aviso") : "";
}

// Whether the alert list is recent enough to say "none". The cron checks every
// 15 minutes; past an hour an empty list means nobody has looked, not that
// nothing is in effect (2026-12-22 audit, LIVE-9).
export const ALERTS_STALE_MS = 3600 * 1000;
export const alertsStamp = (data) => data?.alertsUpdated ?? data?.updated ?? null;
export function alertsChecked(data, now = Date.now()) {
  const t = Date.parse(alertsStamp(data) ?? "");
  return Number.isFinite(t) && now - t <= ALERTS_STALE_MS;
}
export const alertsUncheckedText = (data, lang = "en") => {
  const at = alertsStamp(data);
  return at
    ? T(lang, `Alerts have not been checked since ${fullTime(at, lang)} CT.`, `Las alertas no se han revisado desde el ${fullTime(at, lang)} CT.`)
    : T(lang, "Alerts are not available right now.", "Las alertas no están disponibles en este momento.");
};
