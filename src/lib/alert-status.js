// When an NWS alert begins and ends, whether NWS has called it off, which alert
// is the most serious, and whether the stored alert list is recent enough to say
// nothing is in effect. Its own module because the pages, the footer, the badge,
// the API, the push and the MCP server all ask, and features/alerts.js already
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
// NWS's API carries tests and exercises beside the real thing, told apart only by
// CAP's `status` (Actual, Exercise, System, Test, Draft). Dropped where the lists
// are read, so none is shown, recorded or pushed (2026-12-23 audit, LIVE-14).
export const actualAlerts = (features) => features.map((f) => f.properties).filter((a) => (a?.status ?? "Actual") === "Actual");

// NWS calls an alert off in its VTEC line: UPG when a stronger one has replaced
// it, CAN when it is cancelled. A replaced watch stays in NWS's active list, with
// the text "has been replaced", until the watch's own end hours or days later: 13
// of the 934 alerts active in the country on 2026-12-23, one of them 18 hours
// after it was replaced (audit LIVE-14).
const CALLED_OFF = /^\/[A-Z]\.(UPG|CAN)\./;
export function alertCalledOff(a) {
  const lines = a?.parameters?.VTEC;
  return Array.isArray(lines) && lines.length > 0 && lines.every((v) => CALLED_OFF.test(String(v)));
}
export const alertInEffect = (a, now = Date.now()) => !alertCalledOff(a) && !(Date.parse(alertEnd(a) ?? "") <= now);

// When an alert begins, if that is still ahead. NWS sends a freeze warning or a
// flood watch hours or days early, and the pages said "In effect until" of a
// freeze that had not started (2026-12-23 audit, UI-19).
export function alertBegins(a, now = Date.now()) {
  return Date.parse(a?.onset ?? "") > now ? a.onset : null;
}
// "until Dec 22, 2026, 6:00 PM CT" / "until further notice" / "" when NWS gave
// no end at all, with "from Dec 23, 2026, 2:00 AM CT" before it for an alert that
// has not begun. `stamp` lets the HTML wrap the times in <time>.
export function alertUntil(a, lang = "en", stamp = (iso) => `${fullTime(iso, lang)} CT`) {
  const begins = alertBegins(a);
  const end = alertEnd(a);
  const until = end ? `${T(lang, "until", "hasta")} ${stamp(end)}` : openEnded(a) ? T(lang, "until further notice", "hasta nuevo aviso") : "";
  return [begins ? `${T(lang, "from", "desde")} ${stamp(begins)}` : "", until].filter(Boolean).join(" ");
}

// Most serious first, for Array.sort(). NWS rates a tornado WATCH "Extreme", the
// same as a tornado warning, and lists whatever it sent last first, so by
// severity alone the watch could be named over the warning: on 2026-12-22 a
// tornado watch was sent again while a tornado warning covered the same Oklahoma
// counties, 14 pairs of them (2026-12-23 audit, UI-18). So a severe alert that is
// happening or expected outranks any watch, which is CAP urgency "Future". Then
// severity, urgency, and the newest.
const SEVERITY = { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1 };
const URGENCY = { Immediate: 3, Expected: 2, Future: 1 };
const seriousness = (a) => {
  const severity = SEVERITY[a?.severity] ?? 0;
  return [severity >= 3 && a.urgency !== "Future" ? 1 : 0, severity, URGENCY[a?.urgency] ?? 0, Date.parse(a?.sent ?? "") || 0];
};
export function mostSerious(a, b) {
  const x = seriousness(a);
  const y = seriousness(b);
  const i = x.findIndex((v, k) => v !== y[k]);
  return i < 0 ? 0 : y[i] - x[i];
}

// Whether the alert list is recent enough to say "none". It is read every minute,
// and by the 15-minute tick as well; past half an hour an empty list means nobody
// has looked, not that nothing is in effect (2026-12-22 audit, LIVE-9). The tornado
// warnings that have covered Crosby lasted 35 minutes on average.
export const ALERTS_STALE_MS = 30 * 60 * 1000;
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
