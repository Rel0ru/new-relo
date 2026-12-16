// Water-quality samples near Crosby: E. coli, dissolved oxygen and clarity
// (Secchi depth) from the Texas Commission on Environmental Quality's
// monitoring stations, as the Water Quality Portal (waterqualitydata.us)
// publishes them. Stored in D1 (`water_samples`, written by
// recordWaterSamples() in src/record.js) and shown on /fishing and on the
// gauge page of the waterway each station samples.
//
// Sites TCEQ no longer samples (WQ_RETIRED_STATIONS, issue #281) are loaded
// once by scripts/backfill-retired-samples.mjs, with fecal coliform, the older
// bacteria test, as a measure of its own. They show only on their waterway's
// gauge page, under their own heading: never on /fishing, never fetched by
// the cron.
//
// These are dated results published months after the sample, not live
// readings: every value is shown with its sample date, never as "now".
//
// Units are taken from the source. TCEQ's E. coli results since about 2007
// carry the unit "None" in the portal, with TCEQ's own unit in the result
// comment ("TCEQ Unit: MPN/100ml."); that comment is what labels them. Rows
// the portal files under the same names but that are not these measures
// (E. coli holding time in "hours", unitless oxygen counts) are left out.

import { T } from "../i18n.js";
import { esc } from "../lib/format.js";
import { scrollBox } from "../chrome.js";
import { SITE, UPSTREAM_TIMEOUT_MS } from "../config.js";

// `lid` is the river gauge whose page shows the station; null shows it on
// /fishing only.
export const WQ_STATIONS = [
  { id: "TCEQMAIN-11212", en: "Lake Houston at FM 1960 East", es: "Lake Houston en FM 1960 Este", lid: "HSJT2" },
  { id: "TCEQMAIN-11123", en: "Cedar Bayou at FM 1960", es: "Cedar Bayou en FM 1960", lid: "HCDT2" },
  { id: "TCEQMAIN-11120", en: "Cedar Bayou at US 90", es: "Cedar Bayou en US 90", lid: "HCDT2" },
  { id: "TCEQMAIN-22429", en: "Luce Bayou at the Grand Parkway (SH-99)", es: "Luce Bayou en el Grand Parkway (SH-99)", lid: "HFFT2" },
];
export const WQ_STATION_IDS = WQ_STATIONS.map((s) => s.id);
// Names from the agency's own ("CEDAR BAYOU AT CROSBY-EASTGATE", "Lk Houston
// Site AC"); coordinates as the portal lists them. On the bayous, newest
// first; on the lake, USGS's mid-lake transect sites A to F from the dam north
// (the center site of each; its bank sites ran only 1983-89). Every site here
// has no sample after its last date in the portal's WQX 3.0 profile either,
// checked 2026-12-16 (USGS's legacy-profile data stopped updating in 2024).
export const WQ_RETIRED_STATIONS = [
  { id: "TCEQMAIN-11121", agency: "TCEQ", en: "Cedar Bayou at Crosby-Eastgate", es: "Cedar Bayou en Crosby-Eastgate", lid: "HCDT2", lat: 29.9967, lon: -95.0264 },
  { id: "TCEQMAIN-11108", agency: "TCEQ", en: "Cedar Bayou above tidal, Ramsey Rd", es: "Cedar Bayou arriba de la zona de marea, Ramsey Rd", lid: "HCDT2", lat: 30.0081, lon: -95.0511 },
  { id: "TCEQMAIN-18671", agency: "TCEQ", en: "Luce Bayou at FM 2100", es: "Luce Bayou en FM 2100", lid: "HFFT2", lat: 30.067, lon: -95.0983 },
  { id: "TCEQMAIN-13610", agency: "TCEQ", en: "Luce Bayou near Huffman", es: "Luce Bayou cerca de Huffman", lid: "HFFT2", lat: 30.1094, lon: -95.0597 },
  { id: "TCEQMAIN-11102", agency: "TCEQ", en: "Goose Creek at IH 10", es: "Goose Creek en la IH 10", lid: "GMKT2", lat: 29.8005, lon: -95.004 },
  { id: "TCEQMAIN-11101", agency: "TCEQ", en: "Goose Creek at Lynchburg Road", es: "Goose Creek en Lynchburg Road", lid: "GMKT2", lat: 29.7822, lon: -95.0022 },
  { id: "TCEQMAIN-11100", agency: "TCEQ", en: "Goose Creek at Baker Road", es: "Goose Creek en Baker Road", lid: "GMKT2", lat: 29.7709, lon: -94.9997 },
  { id: "USGS-295516095080801", agency: "USGS", en: "Lake Houston site A, mid-lake by the dam", es: "Lake Houston, sitio A, a mitad del lago junto a la presa", lid: "HSJT2", lat: 29.9213, lon: -95.1358 },
  { id: "USGS-295702095091401", agency: "USGS", en: "Lake Houston site B, mid-lake", es: "Lake Houston, sitio B, a mitad del lago", lid: "HSJT2", lat: 29.9508, lon: -95.1541 },
  { id: "USGS-295902095074201", agency: "USGS", en: "Lake Houston site C, mid-lake", es: "Lake Houston, sitio C, a mitad del lago", lid: "HSJT2", lat: 29.9841, lon: -95.1285 },
  { id: "USGS-300016095073401", agency: "USGS", en: "Lake Houston site D, mid-lake", es: "Lake Houston, sitio D, a mitad del lago", lid: "HSJT2", lat: 30.0047, lon: -95.1263 },
  { id: "USGS-300158095074601", agency: "USGS", en: "Lake Houston site E, mid-lake", es: "Lake Houston, sitio E, a mitad del lago", lid: "HSJT2", lat: 30.033, lon: -95.1297 },
  { id: "USGS-300209095091201", agency: "USGS", en: "Lake Houston site F, mid-lake, farthest north", es: "Lake Houston, sitio F, a mitad del lago, el más al norte", lid: "HSJT2", lat: 30.0361, lon: -95.1535 },
];
export const WQ_RETIRED_IDS = WQ_RETIRED_STATIONS.map((s) => s.id);
export const wqStationUrl = (id) => (id.startsWith("USGS-") ? `https://www.waterqualitydata.us/provider/NWIS/USGS-TX/${id}/` : `https://www.waterqualitydata.us/provider/STORET/TCEQMAIN/${id}/`);
// The stations that sample a gauge's waterway.
export const stationsForGauge = (lid) => WQ_STATIONS.filter((s) => s.lid === lid).map((s) => s.id);
export const retiredStationsForGauge = (lid) => WQ_RETIRED_STATIONS.filter((s) => s.lid === lid).map((s) => s.id);

const CHARACTERISTICS = { "Escherichia coli": "ecoli", Oxygen: "oxygen", "Depth, Secchi disk depth": "clarity", "Fecal Coliform": "fecal" };
// What the cron fetches for the current stations. Fecal coliform is fetched
// only for the retired sites, where it is the bacteria record before E. coli.
export const CURRENT_MEASURES = ["ecoli", "oxygen", "clarity"];
export const ALL_MEASURES = [...CURRENT_MEASURES, "fecal"];
const COLUMNS = ["MonitoringLocationIdentifier", "ActivityIdentifier", "ActivityStartDate", "CharacteristicName", "ResultMeasureValue", "ResultMeasure/MeasureUnitCode", "ResultSampleFractionText", "ResultCommentText", "ProjectIdentifier"];

// RFC 4180 CSV: quoted fields may hold commas, quotes ("") and newlines. A row
// whose field count differs from the header's is dropped, so a cut-off
// response comes up short rather than misaligned.
export function parseCsv(text) {
  const rows = [];
  let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [head = [], ...body] = rows.filter((r) => r.length > 1 || r[0]);
  return body.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

// A portal row → { station, activity, day, measure, value, unit, project }, or
// null when it is not one of the three measures in a unit we can label.
export function sampleFromRow(r) {
  const measure = CHARACTERISTICS[r.CharacteristicName];
  const value = Number(r.ResultMeasureValue);
  if (!measure || r.ResultMeasureValue === "" || !Number.isFinite(value) || value < 0) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.ActivityStartDate || "") || !r.ActivityIdentifier) return null;
  let unit = (r["ResultMeasure/MeasureUnitCode"] || "").trim();
  if (measure === "ecoli") {
    if (unit === "None" && /TCEQ Unit:\s*MPN\/100ml/i.test(r.ResultCommentText || "")) unit = "MPN/100mL";
    // USGS writes "MPN/100 ml" and "cfu/100ml"; a colony count (CFU) is kept
    // apart from an MPN and from TCEQ's "#".
    if (!/^(MPN|#|cfu)\/100 ?mL$/i.test(unit)) return null;
  } else if (measure === "oxygen") {
    if (!/^mg\/l$/i.test(unit) || (r.ResultSampleFractionText && r.ResultSampleFractionText !== "Dissolved")) return null;
  } else if (measure === "clarity") {
    if (unit !== "m" && unit !== "in" && unit !== "ft") return null;
  } else if (measure === "fecal") {
    // TCEQ's 1980s-90s results carry "None" with "TCEQ Unit: NS." (no unit
    // named): left out, since a number with no unit cannot be labelled.
    if (!/^(#|cfu)\/100 ?mL$/i.test(unit)) return null;
  }
  // The depth a reading was taken at, in feet, where the portal gives one
  // (USGS does; TCEQ's rows carry none). Used to pick, not stored.
  const dv = Number(r["ActivityDepthHeightMeasure/MeasureValue"]);
  const du = (r["ActivityDepthHeightMeasure/MeasureUnitCode"] || "").trim().toLowerCase();
  const depthFt = r["ActivityDepthHeightMeasure/MeasureValue"] && Number.isFinite(dv) ? (du === "feet" || du === "ft" ? dv : du === "meters" || du === "m" ? dv / 0.3048 : null) : null;
  return {
    station: r.MonitoringLocationIdentifier,
    activity: r.ActivityIdentifier,
    day: r.ActivityStartDate,
    measure,
    value,
    unit,
    project: r.ProjectIdentifier || null,
    depthFt,
  };
}

// USGS measured lake oxygen at several depths on each visit, each depth its
// own activity. Only the reading nearest the surface is kept, and only when
// it is within 1 m (3.3 ft) of it, so it reads like TCEQ's near-surface
// samples; a USGS oxygen value with no depth is dropped. Other measures and
// TCEQ's rows pass unchanged.
export const NEAR_SURFACE_FT = 3.3;
export function nearSurface(samples) {
  const usgsOxygen = (x) => x.measure === "oxygen" && String(x.station).startsWith("USGS-");
  const top = new Map();
  for (const x of samples) {
    if (!usgsOxygen(x) || x.depthFt == null) continue;
    const k = `${x.station}|${x.day}`;
    top.set(k, Math.min(top.get(k) ?? Infinity, x.depthFt));
  }
  return samples.filter((x) => {
    if (!usgsOxygen(x)) return true;
    const t = top.get(`${x.station}|${x.day}`);
    return x.depthFt != null && x.depthFt === t && t <= NEAR_SURFACE_FT;
  });
}

// A sampling activity that carries the same measure more than once, with no
// statistic named, cannot say which value is which. TCEQ's 24-hour oxygen
// deployments publish three such values per activity, on a day whose other
// activities hold single readings, E. coli and clarity. That measure is left
// out for the whole station-day, so a 24-hour value is never set beside a
// single daytime reading; the day's other measures are kept.
export function dropAmbiguous(samples) {
  const perActivity = new Map();
  for (const x of samples) {
    const k = `${x.station}|${x.activity}|${x.measure}`;
    perActivity.set(k, (perActivity.get(k) || 0) + 1);
  }
  const ambiguous = new Set(samples.filter((x) => perActivity.get(`${x.station}|${x.activity}|${x.measure}`) > 1).map((x) => `${x.station}|${x.day}|${x.measure}`));
  return samples.filter((x) => !ambiguous.has(`${x.station}|${x.day}|${x.measure}`));
}

const portalDate = (iso) => `${iso.slice(5, 7)}-${iso.slice(8, 10)}-${iso.slice(0, 4)}`;

// Every sample of the given measures at the given stations since a date. The
// portal states how many results it is sending (Total-Result-Count); a
// response that parses to any other number throws rather than file a partial
// set.
export async function fetchWaterSamples(stationIds = WQ_STATION_IDS, sinceIso = "1960-01-01", measures = CURRENT_MEASURES) {
  const p = new URLSearchParams();
  for (const id of stationIds) p.append("siteid", id);
  for (const [c, m] of Object.entries(CHARACTERISTICS)) if (measures.includes(m)) p.append("characteristicName", c);
  p.set("startDateLo", portalDate(sinceIso));
  p.set("mimeType", "csv");
  p.set("dataProfile", "resultPhysChem");
  const res = await fetch(`https://www.waterqualitydata.us/data/Result/search?${p}`, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), headers: { "User-Agent": "crosbynews.com", Accept: "text/csv" } });
  if (!res.ok) throw new Error(`Water Quality Portal: HTTP ${res.status}`);
  const text = await res.text();
  const rows = parseCsv(text);
  const header = (text.split("\n", 1)[0] || "").trim().replaceAll('"', "").split(",");
  const missing = COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) throw new Error(`Water Quality Portal: missing columns ${missing.join(", ")}`);
  const stated = res.headers.get("total-result-count");
  if (stated != null && Number(stated) !== rows.length) throw new Error(`Water Quality Portal: ${rows.length} of ${stated} results parsed`);
  return dropAmbiguous(nearSurface(rows.map(sampleFromRow).filter((x) => x && measures.includes(x.measure))));
}

// --- reading the record -----------------------------------------------------

export const RECENT = 12;
const isCount = (unit) => unit.startsWith("#");
const isCfu = (unit) => /^cfu/i.test(unit);
const inches = (value, unit) => (unit === "in" ? value : unit === "ft" ? value * 12 : value * 39.3701);

// One station's rows → the latest sampling days (each measure's values that
// day), a per-year summary, and how far back it goes. E. coli is kept apart by
// unit: an MPN and a count are not the same number.
export function summarizeStation(rows) {
  const days = new Map();
  const years = new Map();
  for (const r of rows) {
    const d = days.get(r.day) || { day: r.day, ecoliMpn: [], ecoliCount: [], ecoliCfu: [], oxygen: [], clarityIn: [], fecal: [], fecalCfu: [] };
    days.set(r.day, d);
    const y = years.get(r.day.slice(0, 4)) || { year: r.day.slice(0, 4), days: new Set(), ecoliDays: new Set(), ecoliMpnMax: null, ecoliCountMax: null, ecoliCfuMax: null, oxygenMin: null, fecalDays: new Set(), fecalMax: null, fecalCfuMax: null };
    years.set(y.year, y);
    y.days.add(r.day);
    if (r.measure === "ecoli") {
      y.ecoliDays.add(r.day);
      if (isCount(r.unit)) { d.ecoliCount.push(r.value); y.ecoliCountMax = Math.max(y.ecoliCountMax ?? r.value, r.value); }
      else if (isCfu(r.unit)) { d.ecoliCfu.push(r.value); y.ecoliCfuMax = Math.max(y.ecoliCfuMax ?? r.value, r.value); }
      else { d.ecoliMpn.push(r.value); y.ecoliMpnMax = Math.max(y.ecoliMpnMax ?? r.value, r.value); }
    } else if (r.measure === "oxygen") {
      d.oxygen.push(r.value);
      y.oxygenMin = Math.min(y.oxygenMin ?? r.value, r.value);
    } else if (r.measure === "clarity") d.clarityIn.push(inches(r.value, r.unit));
    else if (r.measure === "fecal") {
      y.fecalDays.add(r.day);
      if (isCfu(r.unit)) { d.fecalCfu.push(r.value); y.fecalCfuMax = Math.max(y.fecalCfuMax ?? r.value, r.value); }
      else { d.fecal.push(r.value); y.fecalMax = Math.max(y.fecalMax ?? r.value, r.value); }
    }
  }
  const sorted = [...days.keys()].sort();
  return {
    first: sorted[0] ?? null,
    last: sorted.at(-1) ?? null,
    visits: sorted.length,
    // A fecal coliform column appears only for a station that has one.
    fecal: rows.some((r) => r.measure === "fecal"),
    cfu: rows.some((r) => isCfu(r.unit)),
    ecoliCount: rows.some((r) => r.measure === "ecoli" && isCount(r.unit)),
    recent: sorted.slice(-RECENT).reverse().map((k) => days.get(k)),
    years: [...years.values()].sort((a, b) => (a.year < b.year ? 1 : -1)).map((y) => ({ year: y.year, visits: y.days.size, ecoliDays: y.ecoliDays.size, ecoliMpnMax: y.ecoliMpnMax, ecoliCountMax: y.ecoliCountMax, ecoliCfuMax: y.ecoliCfuMax, oxygenMin: y.oxygenMin, fecalDays: y.fecalDays.size, fecalMax: y.fecalMax, fecalCfuMax: y.fecalCfuMax })),
  };
}

// The stations' summaries, in the order asked. Throws on a database failure;
// /fishing catches it, the gauge pages do not.
export async function loadWaterSamples(env, stationIds = WQ_STATION_IDS) {
  if (!env.DB) throw new Error("the sample record is not available");
  return Promise.all(
    stationIds.map(async (id) => {
      const st = WQ_STATIONS.find((s) => s.id === id) || WQ_RETIRED_STATIONS.find((s) => s.id === id);
      const rows = (await env.DB.prepare("SELECT day, measure, value, unit FROM water_samples WHERE station = ?").bind(id).all()).results || [];
      return { ...st, ...summarizeStation(rows) };
    }),
  );
}

// --- rendering ----------------------------------------------------------------

const loc = (lang) => (lang === "es" ? "es-MX" : "en-US");
const dayText = (day, lang) => new Date(`${day}T12:00:00Z`).toLocaleDateString(loc(lang), { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
const n0 = (lang) => (v) => Math.round(v).toLocaleString(loc(lang));
const n1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
// The values one day holds for a measure: one figure, or low–high when TCEQ
// published several that differ.
const span = (vals, f) => {
  if (!vals.length) return "";
  const lo = f(Math.min(...vals)), hi = f(Math.max(...vals));
  return lo === hi ? lo : `${lo}–${hi}`;
};
const dash = (s) => s || "—";
// One cell from values in different units: unmarked first (the column's own
// unit), then each other unit marked, "·" between, never merged.
const marked = (parts) => dash(parts.filter(([v]) => v.length).map(([v, mark]) => `${span(v, mark.f)}${mark.s}`).join(" · "));
const ecoliCell = (r, lang) => marked([[r.ecoliMpn, { f: n0(lang), s: "" }], [r.ecoliCount, { f: n0(lang), s: " (#)" }], [r.ecoliCfu, { f: n0(lang), s: " (CFU)" }]]);
const fecalCell = (r, lang) => marked([[r.fecal, { f: n0(lang), s: "" }], [r.fecalCfu, { f: n0(lang), s: " (CFU)" }]]);
const maxes = (pairs, lang) => dash(pairs.filter(([v]) => v != null).map(([v, s]) => `${n0(lang)(v)}${s}`).join(" · "));
const ecoliMaxCell = (y, lang) => maxes([[y.ecoliMpnMax, ""], [y.ecoliCountMax, " (#)"], [y.ecoliCfuMax, " (CFU)"]], lang);
const fecalMaxCell = (y, lang) => maxes([[y.fecalMax, ""], [y.fecalCfuMax, " (CFU)"]], lang);
// Fecal coliform sits in its own column after E. coli, never merged with it.
const recentCells = (r, lang, fecal = false) => [ecoliCell(r, lang), ...(fecal ? [fecalCell(r, lang)] : []), dash(span(r.oxygen, n1)), dash(span(r.clarityIn, n0(lang)))];
const yearCells = (y, lang, fecal = false) => [String(y.visits), String(y.ecoliDays), ecoliMaxCell(y, lang), ...(fecal ? [String(y.fecalDays), fecalMaxCell(y, lang)] : []), y.oxygenMin == null ? "—" : n1(y.oxygenMin)];

const heads = (lang, fecal = false) => ({
  recent: [T(lang, "Sampled", "Muestreo"), T(lang, "E. coli (MPN/100 mL)", "E. coli (NMP/100 mL)"), ...(fecal ? [T(lang, "Fecal coliform (#/100 mL)", "Coliformes fecales (#/100 mL)")] : []), T(lang, "Oxygen (mg/L)", "Oxígeno (mg/L)"), T(lang, "Clarity (in)", "Claridad (pulg.)")],
  years: [T(lang, "Year", "Año"), T(lang, "Sampling days", "Días de muestreo"), T(lang, "Days with E. coli", "Días con E. coli"), T(lang, "Highest E. coli", "E. coli más alto"), ...(fecal ? [T(lang, "Days with fecal coliform", "Días con coliformes fecales"), T(lang, "Highest fecal coliform", "Coliformes fecales más altos")] : []), T(lang, "Lowest oxygen", "Oxígeno más bajo")],
});

const intro = (lang) =>
  T(
    lang,
    "Water samples taken by the Texas Commission on Environmental Quality's monitoring program and published in the Water Quality Portal: bacteria (E. coli), dissolved oxygen, and clarity measured as Secchi depth (how deep a black-and-white disk stays visible). These are dated results, not live readings.",
    "Muestras de agua tomadas por el programa de monitoreo de la Comisión de Calidad Ambiental de Texas y publicadas en el Water Quality Portal: bacterias (E. coli), oxígeno disuelto y claridad medida como profundidad Secchi (hasta qué profundidad se ve un disco blanco y negro). Son resultados fechados, no lecturas en vivo.",
  );

// What a reader needs beside the table: how old the results are, what one
// result can say, and how to read a cell. How same-day duplicates and
// day-long meter deployments are handled is on /methods#samples.
export function waterSampleLimits(lang) {
  return [
    T(lang, "Each value is one result from one day, published by TCEQ months after the sample was taken, so the newest result here can be half a year old.", "Cada valor es un resultado de un día, publicado por la TCEQ meses después de tomar la muestra, así que el resultado más reciente aquí puede tener medio año."),
    T(lang, "Bacteria counts swing widely from day to day and after rain; a single result is a snapshot, not a verdict on the water. This site does not compare results with Texas water-quality standards.", "Los conteos de bacterias varían mucho de un día a otro y después de la lluvia; un solo resultado es una instantánea, no un veredicto sobre el agua. Este sitio no compara los resultados con las normas de calidad del agua de Texas."),
    T(lang, "E. coli is in MPN (most probable number) per 100 mL; values marked (#) were published as a count per 100 mL instead, and are kept apart. A range (low–high) means TCEQ published several results that day. A dash means the measure was not taken that day.", "El E. coli está en NMP (número más probable) por 100 mL; los valores marcados (#) se publicaron como un conteo por 100 mL y se muestran aparte. Un rango (bajo–alto) significa que la TCEQ publicó varios resultados ese día. Un guion significa que la medida no se tomó ese día."),
  ];
}
const methodsLine = (lang) => T(lang, "How same-day results and day-long meter readings are handled", "Cómo se manejan los resultados del mismo día y las lecturas de medidores de un día entero");

const span1 = (s, lang) => T(lang, `${s.visits.toLocaleString("en-US")} sampling days from ${dayText(s.first, lang)} to ${dayText(s.last, lang)}.`, `${s.visits.toLocaleString("es-MX")} días de muestreo del ${dayText(s.first, lang)} al ${dayText(s.last, lang)}.`);
// A retired site: its TCEQ number, where it is, and when it was sampled for
// these measures (TCEQ may have sampled it for others after that).
const coord = (v, pos, neg, lang) => `${Math.abs(v).toFixed(4)}° ${v >= 0 ? pos : neg}`;
const where = (s, lang) => `${coord(s.lat, "N", "S", lang)}, ${coord(s.lon, "E", T(lang, "W", "O"), lang)}`;
const retiredSpan = (s, lang) => {
  const n = s.id.replace(/^(TCEQMAIN|USGS)-/, "");
  const days = T(lang, `${s.visits.toLocaleString("en-US")} ${s.visits === 1 ? "day" : "days"} from ${dayText(s.first, lang)} to ${dayText(s.last, lang)}`, `${s.visits.toLocaleString("es-MX")} ${s.visits === 1 ? "día" : "días"} del ${dayText(s.first, lang)} al ${dayText(s.last, lang)}`);
  return s.agency === "USGS"
    ? T(lang, `USGS site ${n}, at ${where(s, lang)}. Sampled for these measures on ${days}.`, `Sitio ${n} del USGS, en ${where(s, lang)}. Muestreado para estas medidas ${days}.`)
    : T(lang, `TCEQ station ${n}, at ${where(s, lang)}. Sampled for these measures on ${days}.`, `Estación ${n} de la TCEQ, en ${where(s, lang)}. Muestreada para estas medidas ${days}.`);
};
const hasAny = (stations) => Array.isArray(stations) && stations.some((s) => s.visits);

// One station's block. `years` adds the per-year summary (gauge pages);
// `recent` caps the latest-days table; `retired` labels a site no longer
// sampled, whose table holds its last samples rather than its latest.
function stationHtml(s, lang, { years = false, recent = RECENT, retired = false } = {}) {
  const name = T(lang, s.en, s.es);
  if (!s.visits) return `<h3>${esc(name)}</h3>\n    <p class="note">${T(lang, "No samples in the record yet.", "Aún no hay muestras en el registro.")}</p>`;
  const h = heads(lang, s.fecal);
  const yearTable =
    years && s.years.length
      ? `
    <details class="years"><summary>${T(lang, "Every year on record", "Cada año del registro")}</summary>
    ${scrollBox(T(lang, `${name}: every year on record`, `${name}: cada año del registro`))}<table class="tbl">
      <thead><tr>${h.years.map((x) => `<th>${esc(x)}</th>`).join("")}</tr></thead>
      <tbody>
${s.years.map((y) => `        <tr><td>${esc(y.year)}</td>${yearCells(y, lang, s.fecal).map((c) => `<td class="num">${esc(c)}</td>`).join("")}</tr>`).join("\n")}
      </tbody>
    </table></div></details>`
      : "";
  const label = retired ? T(lang, `${name}: last samples`, `${name}: últimas muestras`) : T(lang, `${name}: latest samples`, `${name}: muestras más recientes`);
  return `<h3><a href="${wqStationUrl(s.id)}">${esc(name)}</a></h3>
    <p class="note">${esc(retired ? retiredSpan(s, lang) : span1(s, lang))}</p>
    ${scrollBox(label)}<table class="tbl">
      <thead><tr>${h.recent.map((x) => `<th>${esc(x)}</th>`).join("")}</tr></thead>
      <tbody>
${s.recent.slice(0, recent).map((r) => `        <tr><td><time datetime="${esc(r.day)}">${esc(dayText(r.day, lang))}</time></td>${recentCells(r, lang, s.fecal).map((c) => `<td class="num">${esc(c)}</td>`).join("")}</tr>`).join("\n")}
      </tbody>
    </table></div>${yearTable}`;
}

export const WQ_CSS = `
  .wq { margin-top:1.6rem; }
  .wq h3 { font-size:0.98rem; margin:1rem 0 0.2rem; }
  .wq .note { font-size:0.85rem; color:var(--muted); margin:0.3rem 0 0; }
  .wq .tbl-wrap { overflow-x:auto; margin-top:0.4rem; }
  .wq .tbl { border-collapse:collapse; font-size:0.88rem; width:100%; }
  .wq .tbl th, .wq .tbl td { border:1px solid var(--line); padding:0.35rem 0.55rem; text-align:left; }
  .wq .tbl th { background:var(--card); }
  .wq .num { white-space:nowrap; }
  .wq details.years { margin-top:0.4rem; font-size:0.9rem; }
  .wq .limits { font-size:0.85rem; color:var(--muted); padding-left:1.2rem; margin:0.5rem 0 0; }
  .wq .limits li { margin:0.3rem 0; }
`;

const headingOf = (lang, opts) => (opts.heading ? T(lang, opts.heading[0], opts.heading[1]) : T(lang, "Water samples", "Muestras de agua"));

// The section, or "" while no station has a sample on record.
export function waterSamplesHtml(stations, lang, opts = {}) {
  if (!hasAny(stations)) return "";
  return `<section class="wq">
    <h2>${esc(headingOf(lang, opts))}</h2>
    <p class="note">${esc(intro(lang))}</p>
    ${stations.map((s) => stationHtml(s, lang, opts)).join("\n    ")}
    <h3>${T(lang, "About these samples", "Sobre estas muestras")}</h3>
    <ul class="limits">
${waterSampleLimits(lang).map((n) => `      <li>${esc(n)}</li>`).join("\n")}
    </ul>
    <p class="note"><a href="${lang === "es" ? "/es/methods" : "/methods"}#samples">${esc(methodsLine(lang))}</a></p>
  </section>`;
}

const mdRow = (cells) => `| ${cells.join(" | ")} |`;

function stationsMarkdown(stations, lang, { years = false, recent = RECENT, retired = false } = {}) {
  const out = [];
  for (const s of stations) {
    out.push(`### ${T(lang, s.en, s.es)}`, "");
    if (!s.visits) { out.push(T(lang, "No samples in the record yet.", "Aún no hay muestras en el registro."), ""); continue; }
    const h = heads(lang, s.fecal);
    out.push(retired ? retiredSpan(s, lang) : span1(s, lang), "", mdRow(h.recent), mdRow(h.recent.map(() => "---")));
    for (const r of s.recent.slice(0, recent)) out.push(mdRow([dayText(r.day, lang), ...recentCells(r, lang, s.fecal)]));
    out.push("");
    if (years && s.years.length) {
      out.push(`${T(lang, "Every year on record", "Cada año del registro")}:`, "", mdRow(h.years), mdRow(h.years.map(() => "---")));
      for (const y of s.years) out.push(mdRow([y.year, ...yearCells(y, lang, s.fecal)]));
      out.push("");
    }
    out.push(`${T(lang, "Station", "Estación")}: ${wqStationUrl(s.id)}`, "");
  }
  return out;
}

export function waterSamplesMarkdown(stations, lang, opts = {}) {
  if (!hasAny(stations)) return [];
  const out = [`## ${headingOf(lang, opts)}`, "", intro(lang), "", ...stationsMarkdown(stations, lang, opts)];
  out.push(`### ${T(lang, "About these samples", "Sobre estas muestras")}`, "", ...waterSampleLimits(lang).map((n) => `- ${n}`), "", `${methodsLine(lang)}: ${SITE}${lang === "es" ? "/es/methods" : "/methods"}#samples`, "");
  return out;
}

// --- sites TCEQ no longer samples (#281) -------------------------------------

const AGENCY = {
  TCEQ: { en: "TCEQ", es: "la TCEQ", long: ["The Texas Commission on Environmental Quality", "La Comisión de Calidad Ambiental de Texas"] },
  USGS: { en: "USGS", es: "el USGS", long: ["The U.S. Geological Survey", "El Servicio Geológico de EE. UU."] },
};
const agenciesOf = (stations) => [...new Set(stations.map((s) => s.agency))].filter((a) => AGENCY[a]);
const retiredHeading = (stations, lang) => {
  const [a, more] = agenciesOf(stations);
  return a && !more
    ? T(lang, `Water samples at sites ${AGENCY[a].en} no longer samples`, `Muestras de agua en sitios que ${AGENCY[a].es} ya no muestrea`)
    : T(lang, "Water samples at sites no longer sampled", "Muestras de agua en sitios que ya no se muestrean");
};
const retiredIntro = (stations, lang) => {
  const ags = agenciesOf(stations);
  const who = ags.map((a) => T(lang, AGENCY[a].long[0], AGENCY[a].long[1]));
  const subject = who.length > 1 ? T(lang, `${who[0]} and ${who[1].replace(/^The/, "the")}`, `${who[0]} y ${who[1].replace(/^El/, "el")}`) : who[0];
  const out = [
    T(lang, `${subject} once sampled these sites on the same waterway and no longer ${who.length > 1 ? "do" : "does"}.`, `${subject} ${who.length > 1 ? "muestrearon" : "muestreó"} antes estos sitios del mismo cuerpo de agua y ya no lo ${who.length > 1 ? "hacen" : "hace"}.`),
    T(lang, "Each is a different spot from the gauge and from the sites sampled today, and its results are from the dates shown, so they describe the water there and then, not now.", "Cada uno está en un lugar distinto del medidor y de los sitios que se muestrean hoy, y sus resultados son de las fechas indicadas, así que describen el agua de ese lugar en ese momento, no la de ahora."),
  ];
  if (ags.includes("USGS"))
    out.push(T(lang, "Oxygen is the reading nearest the surface on each visit, no deeper than 1 m (3.3 ft); readings USGS took deeper are not shown.", "El oxígeno es la lectura más cercana a la superficie en cada visita, a no más de 1 m (3.3 pies); no se muestran las lecturas que el USGS tomó más hondo."));
  return out.join(" ");
};
export function retiredSampleLimits(stations, lang) {
  const [, bacteria] = waterSampleLimits(lang);
  const count = stations.some((s) => s.ecoliCount), cfu = stations.some((s) => s.cfu);
  const marks = [count && T(lang, "values marked (#) were published as a count per 100 mL", "los valores marcados (#) se publicaron como un conteo por 100 mL"), cfu && (count ? T(lang, "values marked (CFU) as colony-forming units per 100 mL", "los marcados (CFU), como unidades formadoras de colonias por 100 mL") : T(lang, "values marked (CFU) were published as colony-forming units per 100 mL", "los valores marcados (CFU) se publicaron como unidades formadoras de colonias por 100 mL"))].filter(Boolean);
  const out = [
    bacteria,
    T(
      lang,
      `E. coli is in MPN (most probable number) per 100 mL${marks.length ? `; ${marks.join(", and ")}, and each is kept apart` : ""}. A range (low–high) means several results were published that day. A dash means the measure was not taken that day.`,
      `El E. coli está en NMP (número más probable) por 100 mL${marks.length ? `; ${marks.join(", y ")}, y cada uno se muestra aparte` : ""}. Un rango (bajo–alto) significa que se publicaron varios resultados ese día. Un guion significa que la medida no se tomó ese día.`,
    ),
  ];
  if (stations.some((s) => s.fecal))
    out.push(T(lang, `Fecal coliform, an older bacteria test, counts a wider group of bacteria than E. coli, so its results are in a column of their own and are never compared with E. coli's. They are a count per 100 mL${cfu ? ", or colony-forming units where marked (CFU)" : ""}.`, `Los coliformes fecales, una prueba de bacterias más antigua, cuentan un grupo de bacterias más amplio que el E. coli, así que sus resultados van en una columna aparte y nunca se comparan con los del E. coli. Son un conteo por 100 mL${cfu ? ", o unidades formadoras de colonias donde se marca (CFU)" : ""}.`));
  return out;
}

// The section, or "" while none of the sites has a sample on record.
export function retiredSamplesHtml(stations, lang) {
  if (!hasAny(stations)) return "";
  const shown = stations.filter((s) => s.visits);
  return `<section class="wq">
    <h2>${esc(retiredHeading(shown, lang))}</h2>
    <p class="note">${esc(retiredIntro(shown, lang))}</p>
    ${shown.map((s) => stationHtml(s, lang, { years: true, retired: true })).join("\n    ")}
    <h3>${T(lang, "About these older samples", "Sobre estas muestras antiguas")}</h3>
    <ul class="limits">
${retiredSampleLimits(shown, lang).map((n) => `      <li>${esc(n)}</li>`).join("\n")}
    </ul>
    <p class="note"><a href="${lang === "es" ? "/es/methods" : "/methods"}#samples">${esc(methodsLine(lang))}</a></p>
  </section>`;
}

export function retiredSamplesMarkdown(stations, lang) {
  if (!hasAny(stations)) return [];
  const shown = stations.filter((s) => s.visits);
  return [
    `## ${retiredHeading(shown, lang)}`, "", retiredIntro(shown, lang), "",
    ...stationsMarkdown(shown, lang, { years: true, retired: true }),
    `### ${T(lang, "About these older samples", "Sobre estas muestras antiguas")}`, "", ...retiredSampleLimits(shown, lang).map((n) => `- ${n}`), "",
    `${methodsLine(lang)}: ${SITE}${lang === "es" ? "/es/methods" : "/methods"}#samples`, "",
  ];
}
