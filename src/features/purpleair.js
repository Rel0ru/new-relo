// PurpleAir: nearby low-cost PM2.5 sensors, corrected with EPA's formula,
// shown on /air and /es/air only.
//
// Licence (PurpleAir Terms of Service, updated July 18, 2022; docs/ops/
// purpleair.md): the data may reach visitors only inside this site's pages,
// after written notice to PurpleAir. Never through /api/*, MCP, the feeds or a
// download; never an individual sensor's reading, name or location; API calls
// only from this Worker. Attribution (purpleair.com/attribution): a median of
// several sensors is a Data Derivative, so "Powered by PurpleAir" with a link,
// plus PurpleAir's disclaimer for health insights, naming this site.
// scripts/test-purpleair.mjs checks the API, MCP, the feeds and llms.txt for
// the reading.
//
// Method, EPA's for the AirNow Fire and Smoke Map ("AirNow Fire and Smoke Map
// questions and answers"):
//   - per sensor, the 60-minute averages of channels A and B
//     (`pm2.5_60minute_a/_b`, which for an outdoor sensor are the atm variant
//     EPA applies its correction to);
//   - valid when A and B agree within 5 µg/m³ or 70% relative percent
//     difference, and the sensor reported within the last 20 minutes;
//   - A and B averaged, then the extended U.S.-wide correction (Oct 2021,
//     Eq. 4) with the sensor's humidity. A negative result is 0.
// The page shows the median over sensors within PA_RADIUS_MI of Crosby, and
// where it falls on the AQI's PM2.5 scale (EPA-454/B-24-002, May 2026,
// Table 6). Checked 2026-12-17 against AirFire's EPA-corrected export: this
// Eq. 4 on AirFire's own hourly raw values gives its corrected values within
// 0.5 µg/m³ for 31 of 33 sensors (docs/ops/purpleair.md, "Method").
//
// Cadence: the cron asks for readings about hourly and refreshes the list of
// nearby sensors about daily (PurpleAir's guidelines: query only needed
// fields, and metadata rarely). A 402, 403 or 429 backs off.

import { LAT, LON, UPSTREAM_TIMEOUT_MS } from "../config.js";
import { T, inEnglish } from "../i18n.js";
import { esc, dateStamp } from "../lib/format.js";

export const PURPLEAIR_KV_KEY = "purpleair";
export const PA_RADIUS_MI = 15;
export const PA_MIN_SENSORS = 3;
const PA_DATA_EVERY_MS = 60 * 60e3;
const PA_META_EVERY_MS = 24 * 3600e3;
// A reading older than this is not shown.
const PA_SHOW_FOR_MS = 3 * 3600e3;
// EPA: an hour counts only if the sensor reported within the last 20 minutes.
const PA_FRESH_S = 20 * 60;
const PA_API = "https://api.purpleair.com/v1/sensors";
export const PURPLEAIR_SITE = "https://www.purpleair.com/";

// EPA's extended U.S.-wide correction (Eq. 4, Oct 2021), x the A/B average in
// µg/m³ and rh the sensor's relative humidity in %.
export function epaCorrect(x, rh) {
  let y;
  if (x < 30) y = 0.524 * x - 0.0862 * rh + 5.75;
  else if (x < 50) {
    const w = x / 20 - 3 / 2;
    y = (0.786 * w + 0.524 * (1 - w)) * x - 0.0862 * rh + 5.75;
  } else if (x < 210) y = 0.786 * x - 0.0862 * rh + 5.75;
  else if (x < 260) {
    const w = x / 50 - 21 / 5;
    y = (0.69 * w + 0.786 * (1 - w)) * x - 0.0862 * rh * (1 - w) + 2.966 * w + 5.75 * (1 - w) + 8.84e-4 * x * x * w;
  } else y = 2.966 + 0.69 * x + 8.84e-4 * x * x;
  return Math.max(0, y);
}

// EPA's A/B check: valid when the channels agree within 5 µg/m³ OR within 70%
// relative percent difference. Invalid only when both are exceeded.
export function abValid(a, b) {
  const d = Math.abs(a - b);
  return d <= 5 || (a + b > 0 && d / ((a + b) / 2) <= 0.7);
}

// The AQI's PM2.5 breakpoints (EPA-454/B-24-002, Table 6, after the 2024
// revision). Concentrations truncate to one decimal; above 325.4 the last row
// extends (Table 6, note 4).
export const PM25_BREAKPOINTS = [
  [0.0, 9.0, 0, 50],
  [9.1, 35.4, 51, 100],
  [35.5, 55.4, 101, 150],
  [55.5, 125.4, 151, 200],
  [125.5, 225.4, 201, 300],
  [225.5, 325.4, 301, 500],
];
export function pm25Aqi(c) {
  if (!Number.isFinite(c) || c < 0) return null;
  const t = Math.floor(c * 10 + 1e-9) / 10;
  const row = PM25_BREAKPOINTS.find((r) => t <= r[1]) || PM25_BREAKPOINTS[PM25_BREAKPOINTS.length - 1];
  const [clo, chi, ilo, ihi] = row;
  return Math.round(((ihi - ilo) / (chi - clo)) * (t - clo) + ilo);
}

const milesBetween = (lat1, lon1, lat2, lon2) => {
  const r = Math.PI / 180;
  const h = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
};

// Columns by name: PurpleAir answers { fields: [...], data: [[...], ...] }.
const columns = (json, names) => {
  if (!Array.isArray(json?.fields) || !Array.isArray(json?.data)) throw new Error("PurpleAir: unexpected response");
  const at = names.map((n) => json.fields.indexOf(n));
  if (at.some((i) => i < 0)) throw new Error(`PurpleAir: missing field ${names[at.findIndex((i) => i < 0)]}`);
  return json.data.map((row) => at.map((i) => row[i]));
};

async function paGet(key, url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    headers: { "X-API-Key": key, "User-Agent": "crosbynews.com", Accept: "application/json" },
  });
  if (!res.ok) {
    const e = new Error(`PurpleAir request failed: ${res.status}`);
    e.status = res.status;
    throw e;
  }
  return res.json();
}

// Outdoor sensors within the radius, nearest first: indexes and distances
// only. Coordinates are used here and not kept.
export async function paSensorList(key) {
  const dLat = (PA_RADIUS_MI / 68.7) * 1.05;
  const dLon = (PA_RADIUS_MI / (69.17 * Math.cos((LAT * Math.PI) / 180))) * 1.05;
  const box = `nwlng=${(LON - dLon).toFixed(4)}&nwlat=${(LAT + dLat).toFixed(4)}&selng=${(LON + dLon).toFixed(4)}&selat=${(LAT - dLat).toFixed(4)}`;
  const rows = columns(await paGet(key, `${PA_API}?fields=latitude,longitude&location_type=0&max_age=86400&${box}`), ["sensor_index", "latitude", "longitude"]);
  return rows
    .filter(([i, la, lo]) => Number.isInteger(i) && Number.isFinite(la) && Number.isFinite(lo))
    .map(([i, la, lo]) => ({ i, mi: Math.round(milesBetween(LAT, LON, la, lo) * 10) / 10 }))
    .filter((s) => s.mi <= PA_RADIUS_MI)
    .sort((a, b) => a.mi - b.mi);
}

// One reading from the data call: the median of the sensors that pass EPA's
// checks, or null when fewer than PA_MIN_SENSORS do.
export function paReading(json, nowS) {
  const rows = columns(json, ["sensor_index", "last_seen", "humidity", "pm2.5_60minute_a", "pm2.5_60minute_b"]);
  const vals = [];
  for (const [, seen, rh, a, b] of rows) {
    if (![seen, rh, a, b].every(Number.isFinite) || a < 0 || b < 0) continue;
    if (nowS - seen > PA_FRESH_S || !abValid(a, b)) continue;
    vals.push(epaCorrect((a + b) / 2, rh));
  }
  if (vals.length < PA_MIN_SENSORS) return null;
  vals.sort((x, y) => x - y);
  const mid = vals.length >> 1;
  const median = vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
  const stamp = Number.isFinite(json.data_time_stamp) ? json.data_time_stamp : nowS;
  return { pm25: Math.round(median * 10) / 10, n: vals.length, of: rows.length, at: new Date(stamp * 1000).toISOString() };
}

export function purpleAirDue(state, now = Date.now()) {
  if (state?.backoffUntil && now < Date.parse(state.backoffUntil)) return false;
  const last = Date.parse(state?.attemptedAt ?? "");
  // Two minutes' slack so a tick that runs a little early still counts.
  return !Number.isFinite(last) || now - last >= PA_DATA_EVERY_MS - 2 * 60e3;
}

// One refresh: the sensor list when it is a day old, then the readings. Always
// returns the state to store (bookkeeping changes even when the fetch fails,
// so a failure is not retried every tick); the last good `reading` is kept
// on failure. `error` is the failure, or null.
export async function refreshPurpleAir(env, prev, now = Date.now()) {
  const state = { ...(prev || {}), attemptedAt: new Date(now).toISOString() };
  delete state.backoffUntil;
  try {
    const key = env?.PURPLEAIR_API_KEY;
    if (!key) throw new Error("PURPLEAIR_API_KEY is not set");
    if (!state.sensors?.length || !(now - Date.parse(state.sensorsAt ?? "") < PA_META_EVERY_MS)) {
      state.sensors = await paSensorList(key);
      state.sensorsAt = new Date(now).toISOString();
    }
    if (state.sensors.length < PA_MIN_SENSORS) throw new Error(`PurpleAir: only ${state.sensors.length} outdoor sensors within ${PA_RADIUS_MI} mi`);
    const show = state.sensors.map((s) => s.i).join(",");
    const reading = paReading(await paGet(key, `${PA_API}?fields=last_seen,humidity,pm2.5_60minute_a,pm2.5_60minute_b&show_only=${show}&max_age=${PA_FRESH_S}`), Math.floor(now / 1000));
    if (!reading) throw new Error(`PurpleAir: fewer than ${PA_MIN_SENSORS} nearby sensors passed EPA's checks`);
    state.reading = reading;
    state.error = null;
    state.updated = new Date(now).toISOString();
    return { state, error: null };
  } catch (e) {
    state.error = String((e && e.message) || "PurpleAir refresh failed").slice(0, 200);
    if (e?.status === 429) state.backoffUntil = new Date(now + 60 * 60e3).toISOString();
    else if (e?.status === 402 || e?.status === 403) state.backoffUntil = new Date(now + 6 * 3600e3).toISOString();
    return { state, error: e };
  }
}

// The reading for /air, or null when there is none less than three hours old.
// Read from KV only: a page request never calls PurpleAir.
export async function loadPurpleAir(env, now = Date.now()) {
  const state = await env?.WEATHER?.get(PURPLEAIR_KV_KEY, "json");
  const r = state?.reading;
  if (!r || !Number.isFinite(r.pm25) || !(now - Date.parse(r.at) <= PA_SHOW_FOR_MS)) return null;
  return r;
}

// PurpleAir's required disclaimer for health insights, verbatim with this
// site's name. Licence text: shown in English on /es too, marked lang="en".
export const PURPLEAIR_DISCLAIMER =
  "Underlying air quality data utilized by crosbynews.com is sourced from PurpleAir, a network of consumer sensors. Sensors are owned and managed by consumers, therefore PurpleAir does not guarantee data accuracy. All insights and claims are solely made by crosbynews.com.";

// The words, shared by HTML and Markdown. `band` is the AQI_BANDS entry for
// the reading's PM2.5 AQI (passed in so this module does not import air.js).
function paWords(r, lang) {
  return T(
    lang,
    `The median of ${r.n} PurpleAir sensors within ${PA_RADIUS_MI} miles of Crosby: fine particles (PM2.5), each sensor's 1-hour average corrected with EPA's formula for these sensors. Residents own them. They are low-cost sensors, not regulatory monitors, so this is not the official AQI; the category is where the number falls on the AQI's PM2.5 scale.`,
    `La mediana de ${r.n} sensores de PurpleAir a menos de ${PA_RADIUS_MI} millas de Crosby: partículas finas (PM2.5), el promedio de 1 hora de cada sensor corregido con la fórmula de la EPA para estos sensores. Los sensores son de residentes y de bajo costo, no monitores regulatorios, así que este no es el AQI oficial; la categoría es donde cae el número en la escala de PM2.5 del AQI.`,
  );
}
const fmtPm = (v) => v.toFixed(1);

export function purpleAirCardHtml(r, band, lang) {
  if (!r || !band) return "";
  return `<section class="pa" data-nosnippet>
    <h2 class="nearby-head">${T(lang, "Nearby air sensors", "Sensores de aire cercanos")}</h2>
    <article class="pgroup ${band.cls} pa-card">
      <p class="pcat">${fmtPm(r.pm25)} <span class="pa-unit">µg/m³ PM2.5</span></p>
      <p class="fcat">${esc(T(lang, band.en, band.es))}</p>
    </article>
    <p class="pa-text">${esc(paWords(r, lang))} ${T(lang, "Measured", "Medido")} ${dateStamp(r.at, lang)}.</p>
    <p class="pa-credit">${inEnglish(lang, `Powered by <a href="${PURPLEAIR_SITE}">PurpleAir</a>.`)} ${inEnglish(lang, esc(PURPLEAIR_DISCLAIMER))}</p>
  </section>`;
}

export function purpleAirMd(r, band, lang) {
  if (!r || !band) return [];
  return [
    `## ${T(lang, "Nearby air sensors", "Sensores de aire cercanos")}`,
    "",
    `${T(lang, "PM2.5", "PM2.5")}: ${fmtPm(r.pm25)} µg/m³, ${T(lang, band.en, band.es)}. ${paWords(r, lang)}`,
    "",
    `Powered by PurpleAir (${PURPLEAIR_SITE}). ${PURPLEAIR_DISCLAIMER}`,
    "",
  ];
}
