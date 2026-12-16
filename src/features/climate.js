// Today in Houston's weather record: the normal high and low for today's date
// and the record high and low with their years (issue #96, slice 1), and this
// month's rain at Houston Intercontinental against its own 1991-2020 normal for
// the same days, shown on /rain beside the site's own gauge (slice 2).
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

// ACIS's daily rain and daily normal at the station from the 1st of the month
// → { from, through, observed, normal, days }, over the days ACIS has data for
// ("M" is missing; "T", a trace, counts as 0). Null when no day has data yet
// (the 1st, or ACIS a day or two behind).
export function parseMonthRain(date, answer) {
  const month = date.slice(0, 7);
  const rows = (answer?.data ?? []).filter((r) => String(r[0]).startsWith(month) && String(r[0]) < date);
  const have = rows.filter((r) => r[1] === "T" || num(r[1]) != null);
  if (!have.length) return null;
  const through = have[have.length - 1][0];
  const span = rows.filter((r) => r[0] <= through);
  if (span.some((r) => !(r[1] === "T" || num(r[1]) != null) || num(r[2]) == null)) return null; // a gap inside the span: no honest total
  const sum = (i) => Math.round(span.reduce((a, r) => a + (r[i] === "T" ? 0 : num(r[i])), 0) * 100) / 100;
  return { from: `${month}-01`, through, observed: sum(1), normal: sum(2), days: span.length };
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
  const climate = parseClimate(date, normals, history);
  // Optional: a failure here leaves the month's rain out, not the record.
  climate.monthRain = null;
  if (md.slice(3) !== "01") {
    try {
      const rain = await post({ sid: CLIMATE_STATION.sid, sdate: `${date.slice(0, 8)}01`, edate: date, elems: [{ name: "pcpn" }, { name: "pcpn", normal: "1" }] });
      climate.monthRain = parseMonthRain(date, rain);
    } catch (e) {
      console.error("ACIS month rain failed:", e && e.message);
    }
  }
  return climate;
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

// --- this month against normal, on /rain ------------------------------------

// The month's rain is shown only in the month it describes.
export const monthRainForNow = (data, now = Date.now()) => {
  const m = data?.monthRain;
  return m && m.from.slice(0, 7) === ctDateStr(now).slice(0, 7) ? m : null;
};

// The site's own gauge over the same days, from /rain's daily rows
// ({ day, total, incomplete }). Null unless every day is recorded and complete:
// a short total would read as a dry spell.
export function crosbySameDays(m, daily) {
  const byDay = new Map((daily ?? []).map((r) => [r.day, r]));
  let total = 0;
  for (let t = Date.parse(`${m.from}T12:00:00Z`); t <= Date.parse(`${m.through}T12:00:00Z`); t += 86400e3) {
    const r = byDay.get(new Date(t).toISOString().slice(0, 10));
    if (!r || r.incomplete) return null;
    total += r.total;
  }
  return Math.round(total * 100) / 100;
}

const inches = (x) => `${x.toFixed(2)} in`;
const monthName = (day, lang) => new Date(`${day}T18:00:00Z`).toLocaleDateString(lang === "es" ? "es-MX" : "en-US", { month: "long", timeZone: "America/Chicago" });

export function monthRainLines(m, crosby, lang) {
  const pct = m.normal > 0 ? Math.round((m.observed / m.normal) * 100) : null;
  // Both ends fall in the same month: "from November 1 to 9", "del 1 al 9 de noviembre".
  const [d1, d2] = [Number(m.from.slice(8)), Number(m.through.slice(8))];
  const one = d1 === d2;
  const span = one
    ? T(lang, `on ${monthName(m.from, "en")} ${d1}`, `el ${d1} de ${monthName(m.from, "es")}`)
    : T(lang, `from ${monthName(m.from, "en")} ${d1} to ${d2}`, `del ${d1} al ${d2} de ${monthName(m.from, "es")}`);
  return {
    heading: T(lang, "This month against Houston's normal", "Este mes frente a la normal de Houston"),
    houston: T(
      lang,
      `Houston Intercontinental Airport measured ${inches(m.observed)} ${span}, against a 1991–2020 normal of ${inches(m.normal)} for ${one ? "that day" : "those days"}${pct != null ? ` (${pct}% of normal)` : ""}.`,
      `El Aeropuerto Intercontinental de Houston midió ${inches(m.observed)} ${span}, frente a una normal de 1991–2020 de ${inches(m.normal)} para ${one ? "ese día" : "esos días"}${pct != null ? ` (${pct}% de lo normal)` : ""}.`,
    ),
    crosby:
      crosby != null
        ? T(lang, `This site's gauge at the Lake Houston dam measured ${inches(crosby)} over the same ${one ? "day" : "days"}.`, `El medidor de este sitio en la presa de Lake Houston midió ${inches(crosby)} ${one ? "ese mismo día" : "en los mismos días"}.`)
        : T(lang, `This site's gauge at the Lake Houston dam is missing readings for ${one ? "that day" : "some of those days"}, so no total is given for it.`, `Al medidor de este sitio en la presa de Lake Houston le faltan lecturas de ${one ? "ese día" : "algunos de esos días"}, así que no se da su total.`),
    note: T(
      lang,
      `Two stations: Houston's airport, ${CLIMATE_STATION.miles} miles from Crosby, and the Lake Houston dam, about 5 miles away. Rain can differ a lot over that distance; there is no 30-year normal for the dam gauge. NOAA's airport data runs a day or two behind.`,
      `Dos estaciones: el aeropuerto de Houston, a ${CLIMATE_STATION.miles} millas de Crosby, y la presa de Lake Houston, a unas 5 millas. La lluvia puede variar mucho en esa distancia; el medidor de la presa no tiene una normal de 30 años. Los datos del aeropuerto de NOAA llegan con uno o dos días de retraso.`,
    ),
  };
}

export function monthRainHtml(data, daily, lang) {
  const m = monthRainForNow(data);
  if (!m) return "";
  const l = monthRainLines(m, crosbySameDays(m, daily), lang);
  return `<section class="card climate" aria-labelledby="month-normal-h">
    <h2 id="month-normal-h">${esc(l.heading)}</h2>
    <div data-nosnippet><p>${esc(l.houston)}</p>
    <p>${esc(l.crosby)}</p></div>
    <p class="note">${esc(l.note)} ${T(lang, `Data: NOAA's Regional Climate Centers (<a href="${ACIS_SITE}">ACIS</a>).`, `Datos: Centros Climáticos Regionales de NOAA (<a href="${ACIS_SITE}">ACIS</a>).`)}</p>
  </section>`;
}

export function monthRainMarkdown(data, daily, lang) {
  const m = monthRainForNow(data);
  if (!m) return [];
  const l = monthRainLines(m, crosbySameDays(m, daily), lang);
  return [`## ${l.heading}`, "", l.houston, "", l.crosby, "", `_${l.note} ${ACIS_SITE}_`, ""];
}

// For MCP: today's normals and records, and the month against normal.
export function climateApi(data, now = Date.now()) {
  const c = climateForToday(data, now);
  const m = monthRainForNow(data, now);
  return {
    houstonRecord: c ? { date: c.date, normalHighF: c.normal.high, normalLowF: c.normal.low, recordHighF: c.recordHigh.f, recordHighYears: c.recordHigh.years, recordLowF: c.recordLow.f, recordLowYears: c.recordLow.years, yearsOfRecord: c.yearsOfRecord, firstYear: c.firstYear, station: "NOAA threaded record for Houston (ACIS IAHthr): downtown from 1888, Intercontinental Airport since 1969, 18.6 miles from Crosby" } : null,
    houstonMonthRain: m ? { from: m.from, through: m.through, inches: m.observed, normalInches: m.normal, station: "Houston Intercontinental Airport (ACIS IAHthr), 1991-2020 normals" } : null,
  };
}
