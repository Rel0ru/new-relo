// /water/groundwater: how far below the ground the water stands in wells the
// U.S. Geological Survey measures by hand beside the Lake Houston dam and near
// Huffman, some since 1954 (issue #281). The record is D1 `groundwater_levels`,
// filled once by scripts/backfill-groundwater.mjs and kept current by the cron
// (src/cron.js, record step "groundwater").
//
// Source: api.waterdata.usgs.gov, collection `field-measurements`, parameter
// 72019 ("Depth to water level, feet below land surface"). USGS publishes each
// hand measurement three times, as depth below land surface and as an altitude
// above two vertical datums (62610 NGVD 1929, 62611 NAVD 1988); only the depth
// is kept, so no datum is mixed and nothing is counted three times. Only
// readings USGS qualifies as "Static" are kept: "Pumping" readings (the well or
// one near it was pumping) are not a resting level.
//
// Each well is its own record: they reach from 196 to 2,592 ft into three
// aquifers, so their levels are never set side by side or combined.
//
// The decade tables hold only readings USGS has approved. Provisional ones are
// listed apart, because USGS revises them: at LJ-65-07-902 the provisional
// readings jump from 83.85 ft (2024-10-30) to 30.63 ft (2025-01-29).
//
// A negative depth is water standing above the land surface: USGS's own
// altitude for the same reading says so (LJ-65-07-905, 1987-08-20: depth
// -63.30 ft, altitude 117.12 ft NAVD88, land surface 53.82 ft). It is shown
// as "above ground", never as a minus sign.
//
// The extensometer at the dam (LJ-65-07-909) also publishes "Compaction,
// aquifer system" (50012), but only since 2023 and with no stated sign
// convention, so it is not shown (decided 2026-12-16, #281).
//
// Built on D1, so a D1 failure answers 502 (router.js) rather than rendering a
// record with its rows missing.

import { T, canonicalFor, hreflangTags, esPath } from "../i18n.js";
import { esc, jsonLdScript } from "../lib/format.js";
import { BASE_CSS } from "../assets/base-css.js";
import { topbar, footer, scrollBox, linkRow } from "../chrome.js";
import { JSONLD_SITE, sharedHead } from "../seo.js";
import { LAT, LON } from "../config.js";
import { fetchUsgsOgc } from "./fishing.js";

export const GROUNDWATER_PATH = "/water/groundwater";
export const GW_PARAMETER = "72019";

// Aquifer names as USGS's own aquifer-codes table gives them.
export const AQUIFERS = {
  "112CHCT": ["Chicot aquifer", "acuífero Chicot"],
  "112CHCTU": ["upper Chicot aquifer", "acuífero Chicot superior"],
  "121EVGL": ["Evangeline aquifer", "acuífero Evangeline"],
  "122JSPR": ["Jasper aquifer", "acuífero Jasper"],
};

// Depth, aquifer and coordinates as USGS's monitoring-locations collection
// lists each well (read 2026-12-16). Shallowest first within a group.
export const GW_GROUPS = [
  { id: "dam", en: "Beside the Lake Houston dam", es: "Junto a la presa de Lake Houston" },
  { id: "huffman", en: "Near Huffman", es: "Cerca de Huffman" },
];
export const GW_WELLS = [
  { id: "USGS-295449095083401", name: "LJ-65-07-902", group: "dam", depthFt: 196, aquifer: "112CHCTU", lat: 29.9139, lon: -95.1431 },
  { id: "USGS-295451095083901", name: "LJ-65-07-904", group: "dam", depthFt: 540, aquifer: "112CHCT", lat: 29.9144, lon: -95.1444 },
  { id: "USGS-295449095084103", name: "LJ-65-07-907", group: "dam", depthFt: 699, aquifer: "112CHCT", lat: 29.9139, lon: -95.145 },
  { id: "USGS-295449095084104", name: "LJ-65-07-908", group: "dam", depthFt: 1048, aquifer: "112CHCT", lat: 29.9139, lon: -95.145 },
  { id: "USGS-295449095084102", name: "LJ-65-07-906", group: "dam", depthFt: 1503, aquifer: "121EVGL", lat: 29.9139, lon: -95.145 },
  { id: "USGS-295449095084105", name: "LJ-65-07-909", label: ["the Lake Houston extensometer", "el extensómetro de Lake Houston"], group: "dam", depthFt: 1940, aquifer: "121EVGL", lat: 29.9132, lon: -95.1455 },
  { id: "USGS-295449095084101", name: "LJ-65-07-905", label: ["Lake Houston Piezometer No. 2", "piezómetro n.º 2 de Lake Houston"], group: "dam", depthFt: 2592, aquifer: "122JSPR", lat: 29.9139, lon: -95.145 },
  { id: "USGS-300120095063601", name: "LJ-60-64-701", group: "huffman", depthFt: 367, aquifer: "112CHCT", lat: 30.0225, lon: -95.1103 },
  { id: "USGS-300120095063602", name: "LJ-60-64-702", group: "huffman", depthFt: 637, aquifer: "112CHCT", lat: 30.0225, lon: -95.1103 },
  { id: "USGS-300133095065101", name: "LJ-60-64-713", group: "huffman", depthFt: 1010, aquifer: "112CHCT", lat: 30.0269, lon: -95.115 },
  { id: "USGS-300122095063601", name: "LJ-60-64-715", group: "huffman", depthFt: 1080, aquifer: "112CHCT", lat: 30.0228, lon: -95.11 },
];
export const GW_WELL_IDS = GW_WELLS.map((w) => w.id);

// A field-measurements answer → [{ site, day, time, depthFt, approval }]:
// depth to water only, static readings only, in feet. `day` is the date USGS
// publishes with the reading (its date-only readings are stamped 12:00 UTC).
export function levelsFromFeatures(features) {
  const out = [];
  for (const f of features || []) {
    const p = f?.properties || {};
    if (p.parameter_code !== GW_PARAMETER || p.unit_of_measure !== "ft") continue;
    if (!Array.isArray(p.qualifier) || p.qualifier.length !== 1 || p.qualifier[0] !== "Static") continue;
    const v = p.value === "" || p.value == null ? NaN : Number(p.value);
    if (!Number.isFinite(v) || !/^\d{4}-\d{2}-\d{2}T/.test(p.time || "")) continue;
    const day = Number.isInteger(p.year) && Number.isInteger(p.month) && Number.isInteger(p.day) ? `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}` : p.time.slice(0, 10);
    out.push({ site: p.monitoring_location_id, day, time: p.time, depthFt: v, approval: p.approval_status || null });
  }
  return out.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

// One well's static depths to water, since a date or (null) all of them. The
// answer is one page of at most LIMIT features; a full page throws rather than
// file a partial record.
const LIMIT = 10000;
export async function fetchGroundwater(env, site, sinceIso = null) {
  const q = `monitoring_location_id=${encodeURIComponent(site)}&parameter_code=${GW_PARAMETER}&f=json&limit=${LIMIT}${sinceIso ? `&datetime=${encodeURIComponent(`${sinceIso}/..`)}` : ""}`;
  const res = await fetchUsgsOgc(`https://api.waterdata.usgs.gov/ogcapi/v0/collections/field-measurements/items?${q}`, env);
  const body = await res.json();
  const features = body?.features;
  if (!Array.isArray(features)) throw new Error(`USGS field measurements for ${site}: no feature list`);
  if (features.length >= LIMIT) throw new Error(`USGS field measurements for ${site}: ${features.length} features, a full page`);
  return levelsFromFeatures(features).filter((r) => r.site === site);
}

// --- reading the record -------------------------------------------------------

const rows = (db, sql) => db.prepare(sql).all().then((r) => r.results || []);

export async function loadGroundwater(env) {
  if (!env.DB) throw new Error("the groundwater record is not available");
  const APPROVED = "approval = 'Approved'";
  const [spans, decades, latest, provisional] = await Promise.all([
    rows(env.DB, `SELECT site, COUNT(*) AS n, MIN(day) AS first, MAX(day) AS last FROM groundwater_levels WHERE ${APPROVED} GROUP BY site`),
    rows(env.DB, `SELECT site, substr(day, 1, 3) || '0' AS decade, COUNT(*) AS n, MIN(depth_ft) AS shallow, MAX(depth_ft) AS deep FROM groundwater_levels WHERE ${APPROVED} GROUP BY site, decade ORDER BY site, decade DESC`),
    rows(env.DB, `SELECT g.site, g.day, g.depth_ft AS depth FROM groundwater_levels g JOIN (SELECT site, MAX(time) AS t FROM groundwater_levels WHERE ${APPROVED} GROUP BY site) m ON g.site = m.site AND g.time = m.t`),
    rows(env.DB, "SELECT site, day, depth_ft AS depth FROM groundwater_levels WHERE approval IS NOT 'Approved' ORDER BY site, time DESC"),
  ]);
  const wells = GW_WELLS.map((w) => {
    const s = spans.find((x) => x.site === w.id);
    return {
      ...w,
      readings: s?.n ?? 0,
      first: s?.first ?? null,
      last: s?.last ?? null,
      latest: latest.find((x) => x.site === w.id) ?? null,
      decades: decades.filter((x) => x.site === w.id).map((x) => ({ decade: x.decade, n: x.n, shallow: x.shallow, deep: x.deep })),
      provisional: provisional.filter((x) => x.site === w.id).map((x) => ({ day: x.day, depth: x.depth })),
    };
  });
  const days = wells.flatMap((w) => [w.last, w.provisional[0]?.day]).filter(Boolean);
  return { wells, updated: days.length ? days.sort().at(-1) : null };
}

// The sitemap date: the newest reading's instant.
export async function groundwaterLastmod(env) {
  if (!env.DB) return null;
  return (await rows(env.DB, "SELECT MAX(time) AS t FROM groundwater_levels"))[0]?.t ?? null;
}

// --- rendering ----------------------------------------------------------------

const loc = (lang) => (lang === "es" ? "es-MX" : "en-US");
const dayText = (day, lang) => new Date(`${day}T12:00:00Z`).toLocaleDateString(loc(lang), { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
const ft1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
// A depth for a table cell: feet below ground, or "above ground" for a
// negative depth.
const depthCell = (v, lang) => (v < 0 ? T(lang, `${ft1(-v)} above ground`, `${ft1(-v)} sobre el suelo`) : ft1(v));
const depthWords = (v, lang) => (v < 0 ? T(lang, `${ft1(-v)} ft above the ground`, `${ft1(-v)} pies sobre el suelo`) : T(lang, `${ft1(v)} ft below the ground`, `${ft1(v)} pies bajo el suelo`));
const num = (n, lang) => n.toLocaleString(loc(lang));
const coord = (v, pos, neg) => `${Math.abs(v).toFixed(4)}° ${v >= 0 ? pos : neg}`;
const where = (w, lang) => `${coord(w.lat, "N", "S")}, ${coord(w.lon, "E", T(lang, "W", "O"))}`;
// Miles from Crosby (config LAT/LON), rounded to a whole mile.
export function milesFromCrosby(lat, lon) {
  const r = (d) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat - LAT) / 2) ** 2 + Math.cos(r(LAT)) * Math.cos(r(lat)) * Math.sin(r(lon - LON) / 2) ** 2;
  return Math.round(3958.8 * 2 * Math.asin(Math.sqrt(a)));
}
const decadeText = (d, lang) => T(lang, `${d}s`, `década de ${d}`);

const title = (lang) => T(lang, "Groundwater near Lake Houston", "Agua subterránea cerca de Lake Houston");
const desc = (lang) =>
  T(
    lang,
    "Depth to groundwater in wells USGS measures by hand beside the Lake Houston dam and near Huffman, some since 1954, decade by decade.",
    "Profundidad del agua subterránea en pozos que el USGS mide a mano junto a la presa de Lake Houston y cerca de Huffman, algunos desde 1954.",
  );
const lede = (lang) =>
  T(
    lang,
    "How far below the ground the water stands in wells the U.S. Geological Survey measures by hand, each well its own record. A larger depth means the water stands lower.",
    "A qué profundidad bajo el suelo está el agua en pozos que el Servicio Geológico de EE. UU. mide a mano, cada pozo con su propio registro. Una profundidad mayor significa que el agua está más abajo.",
  );
const groupLine = (g, lang) => {
  const w = GW_WELLS.find((x) => x.group === g.id);
  const mi = milesFromCrosby(w.lat, w.lon);
  return T(lang, `About ${mi} miles from Crosby.`, `A unas ${mi} millas de Crosby.`);
};

const wellHeading = (w, lang) => {
  const aq = AQUIFERS[w.aquifer] ? T(lang, AQUIFERS[w.aquifer][0], AQUIFERS[w.aquifer][1]) : w.aquifer;
  const label = w.label ? ` (${T(lang, w.label[0], w.label[1])})` : "";
  return T(lang, `Well ${w.name}${label}: ${num(w.depthFt, lang)} ft deep, ${aq}`, `Pozo ${w.name}${label}: ${num(w.depthFt, lang)} pies de profundidad, ${aq}`);
};
const wellSpan = (w, lang) =>
  w.readings
    ? T(
        lang,
        `At ${where(w, lang)}. ${num(w.readings, lang)} reviewed static ${w.readings === 1 ? "reading" : "readings"} from ${dayText(w.first, lang)} to ${dayText(w.last, lang)}.`,
        `En ${where(w, lang)}. ${num(w.readings, lang)} ${w.readings === 1 ? "lectura estática revisada" : "lecturas estáticas revisadas"} del ${dayText(w.first, lang)} al ${dayText(w.last, lang)}.`,
      )
    : T(lang, `At ${where(w, lang)}.`, `En ${where(w, lang)}.`);
const latestLine = (w, lang) => {
  const l = w.latest;
  if (!l) return "";
  return T(lang, `Latest reviewed reading: the water stood ${depthWords(l.depth, lang)} on ${dayText(l.day, lang)}.`, `Lectura revisada más reciente: el agua estaba a ${depthWords(l.depth, lang)} el ${dayText(l.day, lang)}.`);
};
const heads = (lang) => [T(lang, "Decade", "Década"), T(lang, "Readings", "Lecturas"), T(lang, "Shallowest (ft below ground)", "Menos profunda (pies bajo el suelo)"), T(lang, "Deepest (ft below ground)", "Más profunda (pies bajo el suelo)")];
const decadeCells = (d, lang) => [decadeText(d.decade, lang), num(d.n, lang), depthCell(d.shallow, lang), depthCell(d.deep, lang)];
const provLabel = (w, lang) => T(lang, `Provisional readings since, not yet reviewed by USGS (${num(w.provisional.length, lang)}):`, `Lecturas provisionales posteriores, aún no revisadas por el USGS (${num(w.provisional.length, lang)}):`);
const provHeads = (lang) => [T(lang, "Date", "Fecha"), T(lang, "Depth (ft below ground)", "Profundidad (pies bajo el suelo)")];
const provCells = (r, lang) => [dayText(r.day, lang), depthCell(r.depth, lang)];

export function groundwaterLimits(lang, wells = []) {
  const above = wells.some((w) => w.decades.some((d) => d.shallow < 0) || w.provisional.some((r) => r.depth < 0) || (w.latest && w.latest.depth < 0));
  return [
    T(lang, "Depth to water is measured down from the land surface at each well, so a larger number means the water stands lower.", "La profundidad del agua se mide hacia abajo desde la superficie del suelo en cada pozo, así que un número mayor significa que el agua está más abajo."),
    T(lang, "Each well reaches its own depth and aquifer, so its levels are never set beside another well's or combined.", "Cada pozo llega a su propia profundidad y acuífero, así que sus niveles nunca se comparan con los de otro pozo ni se combinan."),
    T(lang, "Only readings USGS marks as static are shown. A reading taken while the well or one near it was pumping is left out, as is one with no mark.", "Solo se muestran las lecturas que el USGS marca como estáticas. Se deja fuera una lectura tomada mientras se bombeaba el pozo o uno cercano, y también una sin marca."),
    T(lang, "The decade tables and each well's latest reading hold only readings USGS has reviewed. Newer provisional readings are listed apart, because USGS can still revise them.", "Las tablas por década y la lectura más reciente de cada pozo solo incluyen lecturas que el USGS ya revisó. Las lecturas provisionales más nuevas se listan aparte, porque el USGS todavía puede corregirlas."),
    ...(above ? [T(lang, "Where the water stood above the ground, as in a flowing well, the depth is marked \"above ground\". USGS publishes it as a negative depth.", "Donde el agua estaba sobre el suelo, como en un pozo surgente, la profundidad se marca \"sobre el suelo\". El USGS la publica como una profundidad negativa.")] : []),
    T(lang, "Well LJ-65-07-909 is also the Lake Houston extensometer, which measures how much the sediments around it compact. USGS's data service publishes its compaction readings only since 2023 and does not say which way they run, so they are not shown.", "El pozo LJ-65-07-909 es también el extensómetro de Lake Houston, que mide cuánto se compactan los sedimentos a su alrededor. El servicio de datos del USGS publica sus lecturas de compactación solo desde 2023 y no dice en qué sentido van, así que no se muestran."),
  ];
}

const wellUrl = (id) => `https://waterdata.usgs.gov/monitoring-location/${id}/`;

function wellHtml(w, lang) {
  const h = wellHeading(w, lang);
  if (!w.readings && !w.provisional.length) return `<h3>${esc(h)}</h3>\n    <p class="note">${T(lang, "No readings in the record yet.", "Aún no hay lecturas en el registro.")}</p>`;
  const decades = w.readings
    ? `
    <p>${esc(latestLine(w, lang))}</p>
    ${scrollBox(T(lang, `Well ${w.name}: decade by decade`, `Pozo ${w.name}: década por década`))}<table class="tbl">
      <thead><tr>${heads(lang).map((x) => `<th>${esc(x)}</th>`).join("")}</tr></thead>
      <tbody>
${w.decades.map((d) => `        <tr>${decadeCells(d, lang).map((c, i) => `<td${i ? ' class="num"' : ""}>${esc(c)}</td>`).join("")}</tr>`).join("\n")}
      </tbody>
    </table></div>`
    : "";
  const prov = w.provisional.length
    ? `
    <p class="note">${esc(provLabel(w, lang))}</p>
    ${scrollBox(T(lang, `Well ${w.name}: provisional readings`, `Pozo ${w.name}: lecturas provisionales`))}<table class="tbl">
      <thead><tr>${provHeads(lang).map((x) => `<th>${esc(x)}</th>`).join("")}</tr></thead>
      <tbody>
${w.provisional.map((r) => `        <tr><td><time datetime="${esc(r.day)}">${esc(provCells(r, lang)[0])}</time></td><td class="num">${esc(provCells(r, lang)[1])}</td></tr>`).join("\n")}
      </tbody>
    </table></div>`
    : "";
  return `<h3><a href="${wellUrl(w.id)}">${esc(h)}</a></h3>
    <p class="note">${esc(wellSpan(w, lang))}</p>${decades}${prov}`;
}

export function groundwaterHtml(d, lang) {
  const lk = (p) => (lang === "es" ? esPath(p) : p);
  const breadcrumb = jsonLdScript({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: T(lang, "Water Levels", "Niveles de agua"), item: canonicalFor("/water", lang) },
      { "@type": "ListItem", position: 2, name: title(lang), item: canonicalFor(GROUNDWATER_PATH, lang) },
    ],
  });
  const groups = GW_GROUPS.map(
    (g) => `<section class="card">
    <h2>${esc(T(lang, g.en, g.es))}</h2>
    <p class="note">${esc(groupLine(g, lang))}</p>
    ${d.wells.filter((w) => w.group === g.id).map((w) => wellHtml(w, lang)).join("\n    ")}
  </section>`,
  ).join("\n  ");
  return `<!DOCTYPE html>
<html lang="${T(lang, "en", "es-MX")}">
<head>
<meta charset="utf-8">
<title>${esc(title(lang))} &mdash; crosbynews.com</title>
<meta name="description" content="${esc(desc(lang))}">
<meta property="og:title" content="${esc(title(lang))}">
<meta property="og:description" content="${esc(desc(lang))}">
<meta property="og:type" content="website">
<meta property="og:url" content="${canonicalFor(GROUNDWATER_PATH, lang)}">
${sharedHead(lang)}
<link rel="canonical" href="${canonicalFor(GROUNDWATER_PATH, lang)}">
${hreflangTags(GROUNDWATER_PATH)}
${JSONLD_SITE}
${breadcrumb}
<style>${BASE_CSS}
  .crumbs { font-size:0.85rem; color:var(--muted); margin:0; }
  .lede { margin:0.7rem 0 0; font-size:1.02rem; }
  .card { background:var(--card); border-radius:12px; padding:0.9rem 1.1rem; margin-top:1rem; box-shadow:0 1px 3px rgba(0,0,0,0.07); }
  .card h2 { margin:0 0 0.3rem; font-size:1.15rem; }
  .card h3 { font-size:0.98rem; margin:1.1rem 0 0.2rem; }
  .card p { font-size:0.95rem; line-height:1.55; margin:0.3rem 0 0; }
  .tbl-wrap { overflow-x:auto; margin-top:0.4rem; }
  .tbl { border-collapse:collapse; font-size:0.88rem; width:100%; }
  .tbl th, .tbl td { border:1px solid var(--line); padding:0.35rem 0.55rem; text-align:left; }
  .num { white-space:nowrap; }
  .note { font-size:0.85rem; color:var(--muted); }
  .limits { font-size:0.88rem; padding-left:1.2rem; margin:0.4rem 0 0; }
  .limits li { margin:0.3rem 0; }
</style>
</head>
<body>
${topbar(GROUNDWATER_PATH, lang)}
<main id="main">
  <p class="crumbs"><a href="${lk("/water")}">${T(lang, "Water Levels", "Niveles de agua")}</a> &rsaquo; ${esc(title(lang))}</p>
  <h1>${esc(title(lang))}</h1>
  <p class="lede">${esc(lede(lang))}</p>
  ${groups}
  <section class="card">
    <h2>${T(lang, "About these numbers", "Sobre estas cifras")}</h2>
    <ul class="limits">
${groundwaterLimits(lang, d.wells).map((n) => `      <li>${esc(n)}</li>`).join("\n")}
    </ul>
    <p class="note"><a href="${lk("/methods")}#groundwater">${T(lang, "How the readings are chosen", "Cómo se eligen las lecturas")}</a></p>
  </section>
  ${linkRow(lang, [{ path: "/water", label: T(lang, "Water levels", "Niveles de agua") }, { path: "/water/lake-houston", label: "Lake Houston" }, { path: "/rain", label: T(lang, "Rain totals", "Totales de lluvia") }])}
</main>
${footer({ page: GROUNDWATER_PATH, lang, source: T(lang, `Water levels measured by the <a href="https://www.usgs.gov/">U.S. Geological Survey</a>, via its <a href="https://api.waterdata.usgs.gov/">water data service</a>.`, `Niveles medidos por el <a href="https://www.usgs.gov/">Servicio Geológico de EE. UU.</a>, vía su <a href="https://api.waterdata.usgs.gov/">servicio de datos de agua</a>.`) })}
</body>
</html>`;
}

const mdRow = (cells) => `| ${cells.join(" | ")} |`;

export function groundwaterMarkdown(d, lang) {
  const out = [`# ${title(lang)}`, "", lede(lang), ""];
  for (const g of GW_GROUPS) {
    out.push(`## ${T(lang, g.en, g.es)}`, "", groupLine(g, lang), "");
    for (const w of d.wells.filter((x) => x.group === g.id)) {
      out.push(`### ${wellHeading(w, lang)}`, "");
      if (!w.readings && !w.provisional.length) { out.push(T(lang, "No readings in the record yet.", "Aún no hay lecturas en el registro."), ""); continue; }
      out.push(wellSpan(w, lang), "");
      if (w.readings) {
        out.push(latestLine(w, lang), "", mdRow(heads(lang)), mdRow(heads(lang).map(() => "---")));
        for (const x of w.decades) out.push(mdRow(decadeCells(x, lang)));
        out.push("");
      }
      if (w.provisional.length) {
        out.push(provLabel(w, lang), "", mdRow(provHeads(lang)), mdRow(provHeads(lang).map(() => "---")));
        for (const r of w.provisional) out.push(mdRow(provCells(r, lang)));
        out.push("");
      }
      out.push(`${T(lang, "Well", "Pozo")}: ${wellUrl(w.id)}`, "");
    }
  }
  out.push(`## ${T(lang, "About these numbers", "Sobre estas cifras")}`, "", ...groundwaterLimits(lang, d.wells).map((n) => `- ${n}`), "");
  out.push("---", `${T(lang, "Data: U.S. Geological Survey water data service.", "Datos: servicio de datos de agua del Servicio Geológico de EE. UU.")} · [${T(lang, "Water levels", "Niveles de agua")}](${canonicalFor("/water", lang)})`);
  return out.join("\n");
}
