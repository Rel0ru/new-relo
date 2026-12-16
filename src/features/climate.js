// Today in Houston's weather record: the normal high and low for today's date
// and the record high and low with their years (issue #96, slice 1).
//
// Source: ACIS, the Applied Climate Information System of NOAA's Regional
// Climate Centers (data.rcc-acis.org), keyless. Station "IAHthr", NOAA's
// threaded Houston record: downtown Houston from 1888, Intercontinental Airport
// (IAH) since 1969, the record NWS quotes as "Houston's record high". No
// long-record station is in Crosby; IAH is 18.6 miles from Crosby's
// coordinates, and every surface says whose record it is.
//
// Records are computed here from each year's value on the date (one ACIS
// request), not from ACIS's own summary, so a record held by more than one year
// names every year. Normals are ACIS's 1991-2020 set ("normal": "1").
//
// Worker reachability to data.rcc-acis.org was canary-verified from the
// deployed runtime on 2026-12-16 (200, about 210 ms) before this shipped.

import { T } from "../i18n.js";
import { UPSTREAM_TIMEOUT_MS } from "../config.js";
import { esc } from "../lib/format.js";
import { ctDateStr } from "./air.js";

export const CLIMATE_KV_KEY = "climate";
export const CLIMATE_STATION = { sid: "IAHthr", miles: 18.6 };
const ACIS = "https://data.rcc-acis.org/StnData";
export const ACIS_SITE = "https://www.rcc-acis.org/";

// Once per Central date: the numbers are for a calendar day.
export function climateDue(cur, now = Date.now()) {
  return !cur || cur.date !== ctDateStr(now) || !cur.normal;
}

const int = (v) => (/^-?\d+$/.test(String(v ?? "").trim()) ? Number(v) : null);
const num = (v) => (/^-?\d+(\.\d+)?$/.test(String(v ?? "").trim()) ? Number(v) : null);

// The highest (or lowest) value and every year that holds it.
function extreme(rows, i, pick) {
  const vals = rows.map((r) => ({ year: Number(String(r[0]).slice(0, 4)), v: int(r[i]) })).filter((x) => x.v != null && Number.isFinite(x.year));
  if (!vals.length) return null;
  const best = pick(...vals.map((x) => x.v));
  return { f: best, years: vals.filter((x) => x.v === best).map((x) => x.year).sort((a, b) => a - b) };
}

// ACIS's two answers → the stored snapshot for `date` (YYYY-MM-DD, Central).
// `normals` is the StnData answer for the date with normal "1"; `history` is
// each earlier year's value on the same month and day. Throws when either is
// unusable, so the cron keeps the last good snapshot.
export function parseClimate(date, normals, history) {
  const n = normals?.data?.[0];
  const normal = n ? { high: num(n[1]), low: num(n[2]) } : null;
  if (!normal || normal.high == null || normal.low == null) throw new Error(`ACIS normals for ${date}: none${normals?.error ? ` (${normals.error})` : ""}`);
  const rows = (history?.data ?? []).filter((r) => String(r[0]).slice(5) === date.slice(5));
  const recordHigh = extreme(rows, 1, Math.max);
  const recordLow = extreme(rows, 2, Math.min);
  if (!recordHigh || !recordLow) throw new Error(`ACIS history for ${date}: no values${history?.error ? ` (${history.error})` : ""}`);
  const years = rows.filter((r) => int(r[1]) != null).map((r) => Number(String(r[0]).slice(0, 4)));
  return {
    updated: new Date().toISOString(),
    date,
    station: CLIMATE_STATION.sid,
    normal,
    recordHigh,
    recordLow,
    yearsOfRecord: years.length,
    firstYear: Math.min(...years),
  };
}

export async function fetchClimate(now = Date.now()) {
  const date = ctDateStr(now);
  const [y, md] = [Number(date.slice(0, 4)), date.slice(5)];
  // Feb 29 exists every fourth year, so it steps four years from 1888's.
  const leap = md === "02-29";
  const post = async (body) => {
    const res = await fetch(ACIS, {
      method: "POST",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      headers: { "User-Agent": "crosbynews.com", "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`ACIS failed: ${res.status}`);
    return res.json();
  };
  const normals = await post({ sid: CLIMATE_STATION.sid, sdate: date, edate: date, elems: [{ name: "maxt", normal: "1" }, { name: "mint", normal: "1" }] });
  const step = leap ? [4, 0, 0] : [1, 0, 0];
  const history = await post({ sid: CLIMATE_STATION.sid, sdate: `1888-${md}`, edate: `${leap ? y - 4 : y - 1}-${md}`, elems: [{ name: "maxt", interval: step }, { name: "mint", interval: step }] });
  return parseClimate(date, normals, history);
}

export async function loadClimate(env) {
  let data = null;
  try {
    data = await env.WEATHER.get(CLIMATE_KV_KEY, "json");
  } catch (e) {
    console.error("KV climate parse failed:", e && e.stack);
  }
  if (!data || !data.normal) {
    try {
      data = await fetchClimate();
      await env.WEATHER.put(CLIMATE_KV_KEY, JSON.stringify(data));
    } catch (e) {
      console.error("climate cold fetch failed:", e && e.stack);
      data = null;
    }
  }
  return data;
}

// Shown only for the day it describes: yesterday's normals are not today's.
// The numbers change every day, so the page marks them data-nosnippet: a
// search snippet must not quote one date's record under another. Google
// honours the attribute only on div, section and span, hence the div.
export const climateForToday = (data, now = Date.now()) => (data?.normal && data.date === ctDateStr(now) ? data : null);

const yearsText = (years, lang) => {
  if (years.length === 1) return String(years[0]);
  const last = years[years.length - 1];
  return T(lang, `${years.slice(0, -1).join(", ")} and ${last}`, `${years.slice(0, -1).join(", ")} y ${last}`);
};
const dayName = (date, lang) => new Date(`${date}T18:00:00Z`).toLocaleDateString(lang === "es" ? "es-MX" : "en-US", { month: "long", day: "numeric", timeZone: "America/Chicago" });

export function climateLines(c, lang) {
  return {
    heading: T(lang, `${dayName(c.date, "en")} in Houston's weather record`, `El ${dayName(c.date, "es")} en el registro del clima de Houston`),
    normal: T(lang, `Normal high ${Math.round(c.normal.high)}°F, normal low ${Math.round(c.normal.low)}°F (1991–2020).`, `Máxima normal ${Math.round(c.normal.high)}°F, mínima normal ${Math.round(c.normal.low)}°F (1991–2020).`),
    high: T(lang, `Record high ${c.recordHigh.f}°F, in ${yearsText(c.recordHigh.years, "en")}.`, `Máxima récord ${c.recordHigh.f}°F, en ${yearsText(c.recordHigh.years, "es")}.`),
    low: T(lang, `Record low ${c.recordLow.f}°F, in ${yearsText(c.recordLow.years, "en")}.`, `Mínima récord ${c.recordLow.f}°F, en ${yearsText(c.recordLow.years, "es")}.`),
    note: T(
      lang,
      `Houston's official record, ${c.yearsOfRecord} years of this date since ${c.firstYear}: downtown until 1969, then Intercontinental Airport, ${CLIMATE_STATION.miles} miles from Crosby. Crosby has no long-record station, so these are Houston's numbers, not Crosby's.`,
      `El registro oficial de Houston, ${c.yearsOfRecord} años de esta fecha desde ${c.firstYear}: el centro de Houston hasta 1969 y luego el Aeropuerto Intercontinental, a ${CLIMATE_STATION.miles} millas de Crosby. Crosby no tiene una estación con registro largo, así que son cifras de Houston, no de Crosby.`,
    ),
  };
}

export function climateHtml(data, lang) {
  const c = climateForToday(data);
  if (!c) return "";
  const l = climateLines(c, lang);
  return `<section class="card climate" aria-labelledby="climate-h">
    <h2 id="climate-h">${esc(l.heading)}</h2>
    <div data-nosnippet><ul class="climate-list">
      <li>${esc(l.normal)}</li>
      <li>${esc(l.high)}</li>
      <li>${esc(l.low)}</li>
    </ul></div>
    <p class="note">${esc(l.note)} ${T(lang, `Data: NOAA's Regional Climate Centers (<a href="${ACIS_SITE}">ACIS</a>).`, `Datos: Centros Climáticos Regionales de NOAA (<a href="${ACIS_SITE}">ACIS</a>).`)}</p>
  </section>`;
}

export function climateMarkdown(data, lang) {
  const c = climateForToday(data);
  if (!c) return [];
  const l = climateLines(c, lang);
  return [`## ${l.heading}`, "", `- ${l.normal}`, `- ${l.high}`, `- ${l.low}`, "", `_${l.note} ${T(lang, "Data: NOAA's Regional Climate Centers (ACIS).", "Datos: Centros Climáticos Regionales de NOAA (ACIS).")} ${ACIS_SITE}_`, ""];
}
