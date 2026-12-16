// The Storm Prediction Center's convective outlook for Crosby: the severe
// thunderstorm risk category for days 1, 2 and 3, read at Crosby's point.
//
// The site's alerts are the warning side: what NWS has issued for Crosby right
// now. This is the outlook side the alerts page lacked, "is severe weather
// expected in the next three days?" (issue #94). SPC publishes each day's
// categorical outlook as GeoJSON polygons, one per risk level, nested so a
// higher level sits inside the lower ones; Crosby's category is the highest
// level whose polygon contains its point.
//
// Two things the issue asked about are not here, and why:
// - NWS Houston/Galveston's Hazardous Weather Outlook: HGX no longer issues the
//   text product. api.weather.gov lists HWOs from 40 offices and HGX is not
//   one of them (checked 2026-12-16).
// - Lightning strikes: the real-time networks (Vaisala, Earth Networks) are
//   commercial, and nothing free covers Crosby.
//
// Worker reachability to www.spc.noaa.gov was canary-verified from the deployed
// runtime on 2026-12-16 (200, 26–117 ms) before this shipped.

import { T } from "../i18n.js";
import { LAT, LON, UPSTREAM_TIMEOUT_MS } from "../config.js";
import { esc, fmt, timeTag } from "../lib/format.js";

export const SEVERE_KV_KEY = "severe";
export const SPC_OUTLOOK_PAGE = "https://www.spc.noaa.gov/products/outlook/";
const SPC_DAY_URL = (day) => `https://www.spc.noaa.gov/products/outlook/day${day}otlk_cat.lyr.geojson`;

// SPC's categories, lowest to highest, with SPC's own one-line meaning
// (spc.noaa.gov/misc/about.html#Categories) and hand-written Spanish. "TSTM" is
// general thunderstorms, below the five severe levels. A category SPC adds
// later is kept by its LABEL and shown as SPC wrote it, never guessed into a
// level.
export const SPC_CATEGORIES = {
  TSTM: { level: 0, en: "General thunderstorms", es: "Tormentas eléctricas generales", meanEn: "No severe storms expected, though any thunderstorm brings lightning and heavy rain.", meanEs: "No se esperan tormentas severas, aunque toda tormenta trae rayos y lluvia fuerte." },
  MRGL: { level: 1, en: "Marginal risk", es: "Riesgo marginal", meanEn: "Isolated severe storms possible.", meanEs: "Posibles tormentas severas aisladas." },
  SLGT: { level: 2, en: "Slight risk", es: "Riesgo ligero", meanEn: "Scattered severe storms possible.", meanEs: "Posibles tormentas severas dispersas." },
  ENH: { level: 3, en: "Enhanced risk", es: "Riesgo mejorado", meanEn: "Numerous severe storms possible.", meanEs: "Posibles tormentas severas numerosas." },
  MDT: { level: 4, en: "Moderate risk", es: "Riesgo moderado", meanEn: "Widespread severe storms likely.", meanEs: "Probables tormentas severas extensas." },
  HIGH: { level: 5, en: "High risk", es: "Riesgo alto", meanEn: "Widespread, long-lived and intense severe storms expected.", meanEs: "Se esperan tormentas severas extensas, duraderas e intensas." },
};

// About every half hour. SPC reissues day 1 five times a day and days 2 and 3
// twice, so this reads each issue within 30 minutes for three small requests
// and one KV write.
export const SEVERE_MAX_AGE_MS = 30 * 60 * 1000;
export function severeDue(cur, now = Date.now()) {
  if (!cur || !Array.isArray(cur.days)) return true;
  const t = Date.parse(cur.updated ?? "");
  return !Number.isFinite(t) || now - t > SEVERE_MAX_AGE_MS;
}

// Ray casting on one ring of [lon, lat] pairs.
function ringContains(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// A GeoJSON Polygon, MultiPolygon or GeometryCollection: inside an outer ring
// and outside its holes. Anything else contains nothing.
export function geometryContains(geom, lon, lat) {
  if (!geom) return false;
  const polygon = (rings) => Array.isArray(rings) && rings.length > 0 && ringContains(rings[0], lon, lat) && !rings.slice(1).some((h) => ringContains(h, lon, lat));
  if (geom.type === "Polygon") return polygon(geom.coordinates);
  if (geom.type === "MultiPolygon") return (geom.coordinates ?? []).some(polygon);
  if (geom.type === "GeometryCollection") return (geom.geometries ?? []).some((g) => geometryContains(g, lon, lat));
  return false;
}

// SPC's "YYYYMMDDHHMM" (UTC) → ISO, or null.
export function spcTime(s) {
  const m = String(s ?? "").match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00Z` : null;
}

// One day's GeoJSON → { day, category, valid, expires, issued } for Crosby's
// point. `category` is the highest-level LABEL whose polygon contains the point,
// or null when none does (SPC forecasts no thunderstorms there). Throws on a
// shape it cannot read, so the cron keeps the last good outlook.
export function outlookAtPoint(day, geojson, lon = LON, lat = LAT) {
  const features = geojson?.features;
  if (!Array.isArray(features) || !features.length) throw new Error(`SPC day ${day}: no features`);
  let best = null;
  for (const f of features) {
    const label = String(f?.properties?.LABEL ?? "").trim();
    if (!label || !(label in SPC_CATEGORIES || /^[A-Z]{3,5}$/.test(label))) continue; // "No Thunderstorms Forecast" has no category
    if (!geometryContains(f.geometry, lon, lat)) continue;
    const level = SPC_CATEGORIES[label]?.level ?? -1;
    if (!best || level > best.level) best = { label, level };
  }
  const p = features[0].properties ?? {};
  const valid = spcTime(p.VALID);
  const expires = spcTime(p.EXPIRE);
  if (!valid || !expires) throw new Error(`SPC day ${day}: no valid period`);
  return { day, category: best ? best.label : null, valid, expires, issued: spcTime(p.ISSUE) };
}

export async function fetchSevereOutlook() {
  const days = [];
  for (const day of [1, 2, 3]) {
    const res = await fetch(SPC_DAY_URL(day), {
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), headers: { "User-Agent": "crosbynews.com", Accept: "application/geo+json, application/json" },
    });
    if (!res.ok) throw new Error(`SPC day ${day} outlook failed: ${res.status}`);
    days.push(outlookAtPoint(day, await res.json()));
  }
  return { updated: new Date().toISOString(), days };
}

export async function loadSevere(env) {
  let data = null;
  try {
    data = await env.WEATHER.get(SEVERE_KV_KEY, "json");
  } catch (e) {
    console.error("KV severe parse failed:", e && e.stack);
  }
  if (!data || !Array.isArray(data.days)) {
    try {
      data = await fetchSevereOutlook();
      await env.WEATHER.put(SEVERE_KV_KEY, JSON.stringify(data));
    } catch (e) {
      console.error("severe outlook cold fetch failed:", e && e.stack);
      data = { updated: null, days: [] };
    }
  }
  return data;
}

// The label and meaning for one day, in the page's language.
export function outlookWords(category, lang) {
  if (!category) return { label: T(lang, "No thunderstorms forecast", "No se pronostican tormentas"), meaning: "", level: null };
  const c = SPC_CATEGORIES[category];
  if (!c) return { label: category, meaning: "", level: null };
  const label = c.level > 0 ? T(lang, `${c.en} (level ${c.level} of 5)`, `${c.es} (nivel ${c.level} de 5)`) : T(lang, c.en, c.es);
  return { label, meaning: T(lang, c.meanEn, c.meanEs), level: c.level };
}

// "Tuesday 7 PM to Wednesday 6 AM", the period a day's outlook covers.
export function outlookPeriod(d, lang) {
  const when = (iso) => fmt(iso, { weekday: "long", hour: "numeric" }, lang);
  return T(lang, `${when(d.valid)} to ${when(d.expires)}`, `${when(d.valid)} a ${when(d.expires)}`);
}
// The current periods only: a day whose period has ended is not shown, so a
// snapshot the cron could not refresh never presents a past outlook as now.
export const currentOutlookDays = (data, now = Date.now()) => (data?.days ?? []).filter((d) => Date.parse(d.expires) > now);

export function severeOutlookHtml(data, lang) {
  const days = currentOutlookDays(data);
  const rows = days
    .map((d) => {
      const w = outlookWords(d.category, lang);
      return `      <li><span class="ol-when">${timeTag(d.valid, outlookPeriod(d, lang))}</span> <strong>${esc(w.label)}</strong>${w.meaning ? ` <span class="ol-mean">${esc(w.meaning)}</span>` : ""}</li>`;
    })
    .join("\n");
  return `<section class="outlook" aria-labelledby="outlook-h">
    <h2 id="outlook-h">${T(lang, "Severe storm outlook", "Pronóstico de tormentas severas")}</h2>
    ${
      days.length
        ? `<div data-nosnippet><ul class="ol-days">
${rows}
    </ul></div>
    <p class="ol-note">${T(lang, `The <a href="${SPC_OUTLOOK_PAGE}">Storm Prediction Center</a>'s risk of severe thunderstorms at Crosby for the next three days, on its five-level scale. It is a forecast of what may develop, not a warning; warnings appear at the top of this page.`, `El riesgo de tormentas eléctricas severas en Crosby para los próximos tres días según el <a href="${SPC_OUTLOOK_PAGE}">Storm Prediction Center</a>, en su escala de cinco niveles. Es un pronóstico de lo que podría desarrollarse, no un aviso; los avisos aparecen al principio de esta página.`)}</p>`
        : `<p class="ol-note">${T(lang, `The Storm Prediction Center's outlook is not available right now. Read it on <a href="${SPC_OUTLOOK_PAGE}">spc.noaa.gov</a>.`, `El pronóstico del Storm Prediction Center no está disponible en este momento. Consúltalo en <a href="${SPC_OUTLOOK_PAGE}">spc.noaa.gov</a>.`)}</p>`
    }
  </section>`;
}

export function severeOutlookMarkdown(data, lang) {
  const days = currentOutlookDays(data);
  const out = [`## ${T(lang, "Severe storm outlook", "Pronóstico de tormentas severas")}`, ""];
  if (!days.length) {
    out.push(T(lang, `The Storm Prediction Center's outlook is not available right now: ${SPC_OUTLOOK_PAGE}`, `El pronóstico del Storm Prediction Center no está disponible en este momento: ${SPC_OUTLOOK_PAGE}`), "");
    return out;
  }
  for (const d of days) {
    const w = outlookWords(d.category, lang);
    out.push(`- ${outlookPeriod(d, lang)}: **${w.label}**${w.meaning ? ` ${w.meaning}` : ""}`);
  }
  out.push("", `_${T(lang, "The Storm Prediction Center's risk of severe thunderstorms at Crosby, on its five-level scale. A forecast, not a warning.", "El riesgo de tormentas eléctricas severas en Crosby según el Storm Prediction Center, en su escala de cinco niveles. Un pronóstico, no un aviso.")} ${SPC_OUTLOOK_PAGE}_`, "");
  return out;
}

// The outlook as /mcp's get_alerts carries it.
export function severeOutlookApi(data) {
  return currentOutlookDays(data).map((d) => {
    const c = d.category ? SPC_CATEGORIES[d.category] : null;
    return { day: d.day, validFrom: d.valid, validTo: d.expires, category: d.category, label: outlookWords(d.category, "en").label, level: c ? c.level : null };
  });
}
