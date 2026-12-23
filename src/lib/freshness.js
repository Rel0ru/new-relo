// How old a stored reading may be before a page stops calling it an all-clear.
//
// Every feed keeps its last good copy when its source fails, so "No burn ban" or
// "All gauges are normal" would stay on the page, in the present tense, for as
// long as the outage lasted (2026-12-23 audit, LIVE-15; the alert list has its own
// limit, alertsChecked() in alert-status.js). Past the limit the page says when it
// last read the source and links to it. Only an all-clear needs this: a flood or a
// ban read hours ago is still worth showing, with its date.
//
// Each limit allows several missed refreshes. Gauges, traffic and the burn ban are
// read every 15 minutes, the tropical outlook about hourly. Traffic changes within
// the hour, NHC writes an outlook every six hours, and a burn ban is a county order
// that holds for weeks.

import { T } from "../i18n.js";
import { fullTime } from "./format.js";

const HOUR = 3600 * 1000;
export const READ_LIMIT_MS = { water: 2 * HOUR, traffic: HOUR, tropics: 7 * HOUR, burnban: 24 * HOUR };

export function readRecently(feed, data, now = Date.now()) {
  const t = Date.parse(data?.updated ?? "");
  return Number.isFinite(t) && now - t <= READ_LIMIT_MS[feed];
}

const NOT_READ = {
  water: ["River levels have not been checked since", "Los niveles de los ríos no se han revisado desde el"],
  traffic: ["Traffic incidents have not been checked since", "Los incidentes de tráfico no se han revisado desde el"],
  tropics: ["The tropical outlook has not been checked since", "La perspectiva tropical no se ha revisado desde el"],
  burnban: ["The burn ban has not been checked since", "La prohibición de quemas no se ha revisado desde el"],
};
// "River levels have not been checked since Dec 22, 2026, 8:30 PM CT.", or "" when
// the feed was never read (each page has its own words for that).
export function notReadText(feed, data, lang = "en") {
  const [en, es] = NOT_READ[feed];
  return data?.updated ? `${T(lang, en, es)} ${fullTime(data.updated, lang)} CT.` : "";
}
