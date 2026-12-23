// USGS real-time water conditions for the waters people actually fish near
// Crosby. Location selection is fishing-first, not data-first: industrial
// sites that are physically closer are deliberately excluded, because nearest
// data is not the same as a place people fish.

import { UPSTREAM_TIMEOUT_MS } from "../config.js";
import { T, canonicalFor, hreflangTags } from "../i18n.js";
import { esc, fullTime, clockOrDate, dateStamp, timeTag } from "../lib/format.js";
import { BASE_CSS } from "../assets/base-css.js";
import { topbar, footer, linkRow } from "../chrome.js";
import { JSONLD_SITE, sharedHead } from "../seo.js";
import { waterSamplesHtml, waterSamplesMarkdown, WQ_CSS } from "./waterquality.js";
import { tidesHtml, tidesMarkdown } from "./tides.js";

// TCEQ's water samples on this page: the latest few days per station; the
// gauge pages carry the per-year record.
const SAMPLE_ROWS = 6;
const SAMPLES_SOURCE = {
  en: ` Water samples from the <a href="https://www.tceq.texas.gov/">Texas Commission on Environmental Quality</a>, via the <a href="https://www.waterqualitydata.us/">Water Quality Portal</a>.`,
  es: ` Muestras de agua de la <a href="https://www.tceq.texas.gov/">Comisión de Calidad Ambiental de Texas</a>, vía el <a href="https://www.waterqualitydata.us/">Water Quality Portal</a>.`,
};

// Live water conditions for the waters people ACTUALLY fish near Crosby, matched
// to the nearest USGS real-time station. Source: api.waterdata.usgs.gov —
// USGS's modernized OGC-API-Features water data service, authenticated with
// the USGS_API_KEY secret. (Previously the legacy keyless
// waterservices.usgs.gov/nwis/iv/ service, which intermittently 503'd on this
// bulk multi-site request and is being superseded by the API used here.)
// Location selection is fishing-first, not data-first: Lake Houston (the local
// lake — three in-lake stations incl. the FM 1960 bridge), the San Jacinto
// forks, and the Trinity at Liberty carry the full water-quality suite
// (temperature, dissolved oxygen, pH, turbidity); a few genuinely-fished bayous
// only have a stage gauge, so we show water level and say so. Industrial sites
// that happen to be closer (Lynchburg Reservoir, the SJRA canal) are excluded —
// "nearest data" isn't the same as "a place people fish". Cron + KV like /water,
// failure-tolerant. Honest: the station is nearby, not the exact fishing hole,
// and these are conditions, not a guaranteed bite.
export const FISHING_KV_KEY = "fishing";
export const USGS_PARAMS = { "00010": "tempC", "00300": "do", "00400": "ph", "63680": "turb", "00065": "gageFt" };
export const FISHING_SITES = [
  { id: "300032095080501", water: "Lake Houston", es: "Lake Houston", spot: "FM 1960 bridge", esSpot: "puente FM 1960", fish: "bass, crappie, white bass, catfish", esFish: "lobina, crappie, lobina blanca, bagre" },
  // USGS measures a profile here: temperature and oxygen at 1, 6, 12 and 14 ft,
  // each its own time series, all stamped the same moment. The page showed
  // whichever the response listed first, so oxygen from 6 ft could sit beside
  // temperature from 12 ft, unlabelled (2026-12-15 audit, DATA-9). `series`
  // names the 1 ft series (USGS time-series metadata, web_description "1 ft."),
  // since fishing here is mostly near the surface, and the page says so.
  { id: "295554095093402", water: "Lake Houston", es: "Lake Houston", spot: "Jack's Ditch", esSpot: "Jack's Ditch",
    series: { tempC: "ef930ee6ecde4de492de6a053eb73459", do: "0ffc5807bf764877906bf48f04f1ab29" },
    depthNote: ["Temperature and oxygen are from the sensor 1 ft below the surface. USGS also measures them at 6, 12 and 14 ft.", "La temperatura y el oxígeno son del sensor a 1 pie bajo la superficie. El USGS también los mide a 6, 12 y 14 pies."] },
  { id: "295826095082200", water: "Lake Houston", es: "Lake Houston", spot: "Union Pacific RR bridge", esSpot: "puente del FC Union Pacific" },
  { id: "08069500", water: "San Jacinto River — West Fork", es: "Río San Jacinto — Bifurcación Oeste", spot: "near Humble", esSpot: "cerca de Humble", fish: "largemouth bass, catfish", esFish: "lobina negra, bagre" },
  { id: "08070200", water: "San Jacinto River — East Fork", es: "Río San Jacinto — Bifurcación Este", spot: "near New Caney", esSpot: "cerca de New Caney", fish: "largemouth bass, catfish", esFish: "lobina negra, bagre" },
  { id: "08067000", water: "Trinity River", es: "Río Trinity", spot: "at Liberty", esSpot: "en Liberty", fish: "blue & channel catfish", esFish: "bagre azul y de canal" },
  // levelOnly: USGS's list of time series here has level and flow and no
  // water-quality sensor (read 2026-12-23).
  { id: "08067500", levelOnly: true, water: "Cedar Bayou", es: "Cedar Bayou", spot: "near Crosby", esSpot: "cerca de Crosby", fish: "crappie, bream, bass, catfish", esFish: "crappie, mojarra, lobina, bagre" },
  { id: "08071250", levelOnly: true, water: "Luce Bayou", es: "Luce Bayou", spot: "at SH-99 near Huffman", esSpot: "en SH-99 cerca de Huffman", fish: "bass, catfish", esFish: "lobina, bagre" },
  { id: "08072050", levelOnly: true, water: "San Jacinto River — below the lake", es: "Río San Jacinto — debajo del lago", spot: "near Sheldon", esSpot: "cerca de Sheldon", fish: "catfish, bass", esFish: "bagre, lobina" },
];
export const usgsSiteUrl = (id) => `https://waterdata.usgs.gov/monitoring-location/${id}/`;
export const usgsNum = (v) => (v === "" || v == null || v === "-999999" || Number.isNaN(Number(v)) ? null : Number(v));
export const fishMeta = (id) => FISHING_SITES.find((s) => s.id === id) || {};
export const cToF = (c) => Math.round((c * 9) / 5 + 32);

// api.waterdata.usgs.gov can still return a transient 503 or a 429 (over the
// per-key rate limit, though our ~4 requests/hour never come close); retry
// once, after a short delay, before treating it as a real outage. Anything
// else fails fast.
export async function fetchUsgsOgc(url, env) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), headers: { "User-Agent": "crosbynews.com", Accept: "application/json", "X-Api-Key": env.USGS_API_KEY || "" },
    });
    if (res.ok) return res;
    if (attempt > 0 || (res.status !== 503 && res.status !== 429)) {
      throw new Error(`USGS OGC request failed: ${res.status}`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
}

// One call to the "latest-continuous" collection for every station and
// parameter at once; parse the latest value per (station, parameter). USGS
// can register more than one time series for the same parameter at a site
// (different sensors/methods) — latest-continuous returns one feature per
// time series, so for a given (station, parameter) keep whichever feature has
// the most recent `time`, not just whichever the response happens to list
// last (confirmed live: Jack's Ditch returns 16 features for 4 parameters).
// Per-station filtering keeps a bad site from sinking the batch; throw only if
// nothing usable came back so the cron aborts-without-writing (water pattern).
export async function fetchFishing(env) {
  const ids = FISHING_SITES.map((s) => `USGS-${s.id}`).join(",");
  const paramCodes = Object.keys(USGS_PARAMS).join(",");
  const res = await fetchUsgsOgc(
    `https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items?monitoring_location_id=${ids}&parameter_code=${paramCodes}&limit=200&f=json`,
    env
  );
  const j = await res.json();
  const features = j?.features;
  if (!Array.isArray(features) || !features.length) throw new Error("USGS OGC: no features");
  const byId = {};
  const preferred = {}; // id → key → the named series' reading, when it came back
  for (const f of features) {
    const p = f?.properties;
    const id = p?.monitoring_location_id?.replace(/^USGS-/, "");
    const key = USGS_PARAMS[p?.parameter_code];
    if (!id || !key) continue;
    const num = usgsNum(p.value);
    if (num == null) continue;
    const time = p.time || null;
    if (p.time_series_id && fishMeta(id).series?.[key] === p.time_series_id) (preferred[id] ||= {})[key] = { value: num, time, preferred: true };
    const existing = (byId[id] ||= {})[key];
    if (!existing || (time && (!existing.time || time > existing.time))) {
      byId[id][key] = { value: num, time };
    }
  }
  // A station's named series wins unless it has fallen more than three hours
  // behind the newest reading of the same parameter (a stalled sensor).
  for (const [id, keys] of Object.entries(preferred)) {
    for (const [key, r] of Object.entries(keys)) {
      const newest = byId[id][key];
      if (!r.time || !newest.time || Date.parse(newest.time) - Date.parse(r.time) <= 3 * 3600e3) byId[id][key] = r;
    }
  }
  const stations = FISHING_SITES.map((s) => {
    const d = byId[s.id];
    if (!d) return null;
    const params = {};
    for (const k of ["tempC", "do", "ph", "turb", "gageFt"]) if (d[k]) params[k] = d[k];
    if (!Object.keys(params).length) return null;
    const times = Object.values(params).map((p) => p.time).filter(Boolean).sort();
    return { id: s.id, params, observed: times[times.length - 1] || null };
  }).filter(Boolean);
  if (!stations.length) throw new Error("USGS OGC: no usable stations");
  return { updated: new Date().toISOString(), stations };
}

// Read the cached conditions, self-healing on a cold/malformed entry (mirrors
// loadWater); empty shape on total failure so the page degrades gracefully.
export async function loadFishing(env) {
  let data = null;
  try {
    data = await env.WEATHER.get(FISHING_KV_KEY, "json");
  } catch (e) {
    console.error("KV fishing parse failed:", e && e.stack);
  }
  if (!data || !Array.isArray(data.stations)) {
    try {
      data = await fetchFishing(env);
      await env.WEATHER.put(FISHING_KV_KEY, JSON.stringify(data));
    } catch (e) {
      console.error("fishing cold fetch failed:", e && e.stack);
      data = { updated: null, stations: [] };
    }
  }
  return data;
}

// Dissolved oxygen (mg/L) is the main water-quality driver for fish activity. A
// station without an oxygen sensor and one whose sensor is silent both send no
// oxygen, and only the first is "water level only": until the 2026-12-23 audit
// (UI-22) the page said a silent station "has no water-quality sensor".
export function fishingState(st, lang) {
  const dov = st.params.do?.value;
  if (dov == null && fishMeta(st.id).levelOnly) return { cls: "f-level", label: T(lang, "Water level only", "Solo nivel del agua") };
  if (dov == null) return { cls: "f-none", label: T(lang, "No oxygen reading", "Sin lectura de oxígeno") };
  if (dov >= 6) return { cls: "f-good", label: T(lang, "Healthy oxygen", "Oxígeno saludable") };
  if (dov >= 4) return { cls: "f-fair", label: T(lang, "Moderate oxygen", "Oxígeno moderado") };
  return { cls: "f-low", label: T(lang, "Low oxygen", "Oxígeno bajo") };
}
// A short, honest read of conditions — never a guaranteed-bite claim.
//
// Oxygen near the surface is lowest around sunrise and highest in the late
// afternoon: July and August 2026 at the six stations here that measure it, hourly
// means were lowest between 6 and 8 AM and highest between 3 and 7 PM, and at Jack's
// Ditch the sensors at 12 and 14 ft averaged 2 to 5 mg/L less than the one at 1 ft.
// The page used to say it ran lowest on summer afternoons, and sent people out at
// dawn and into deeper water when it was low (2026-12-23 audit, UI-24).
export function fishingNote(st, lang) {
  const dov = st.params.do?.value;
  if (dov == null && fishMeta(st.id).levelOnly) return T(lang, "This station has no water-quality sensor, so only its water level is shown.", "Esta estación no tiene sensor de calidad del agua, así que solo se muestra el nivel.");
  // Each part is a full sentence. Healthy oxygen adds none: the badge already
  // says it, and a station with nothing else to remark on gets no note.
  const parts = [];
  if (dov == null) parts.push(T(lang, "The oxygen sensor here is not reporting right now.", "El sensor de oxígeno de esta estación no está reportando en este momento."));
  else if (dov < 4) parts.push(T(lang, "Oxygen is low and fish are likely sluggish, so try late afternoon or near inflows.", "El oxígeno está bajo y los peces probablemente están lentos, así que prueba al final de la tarde o cerca de entradas de agua."));
  else if (dov < 6) parts.push(T(lang, "Oxygen is moderate, so fish may hold near the surface or moving water.", "El oxígeno es moderado, así que los peces pueden estar cerca de la superficie o de agua en movimiento."));
  const tF = st.params.tempC ? cToF(st.params.tempC.value) : null;
  if (tF != null && tF >= 85) parts.push(T(lang, `The water is warm at ${tF}°F, so try shade or moving water at midday.`, `El agua está tibia a ${tF}°F, así que prueba a la sombra o en agua en movimiento al mediodía.`));
  else if (tF != null && tF <= 55) parts.push(T(lang, `The water is cool at ${tF}°F, so work baits slowly.`, `El agua está fría a ${tF}°F, así que mueve el señuelo despacio.`));
  const turb = st.params.turb?.value;
  if (turb != null && turb >= 50) parts.push(T(lang, "The water is stained, which suits baits with scent or vibration.", "El agua está turbia, lo que favorece señuelos con olor o vibración."));
  else if (turb != null && turb < 10) parts.push(T(lang, "The water is clear, which suits lighter, natural-looking baits.", "El agua está clara, lo que favorece señuelos más ligeros y de aspecto natural."));
  return parts.join(" ");
}
// Which depth a profiling station's readings are from, when they came from the
// series FISHING_SITES names (Jack's Ditch); nothing otherwise.
export function fishingDepthNote(st, lang) {
  const note = fishMeta(st.id).depthNote;
  return note && (st.params.tempC?.preferred || st.params.do?.preferred) ? T(lang, note[0], note[1]) : "";
}
// Metric chips: the full water-quality suite, or a water-level chip.
export function fishingMetrics(st, lang) {
  const p = st.params;
  const chip = (label, val) => `<span class="fchip"><span class="fk">${label}</span> ${val}</span>`;
  const out = [];
  if (p.tempC) out.push(chip(T(lang, "Temp", "Temp"), `${cToF(p.tempC.value)}°F`));
  if (p.do) out.push(chip(T(lang, "Oxygen", "Oxígeno"), `${p.do.value.toFixed(1)}<span class="u"> mg/L</span>`));
  if (p.ph) out.push(chip("pH", `${p.ph.value.toFixed(1)}`));
  if (p.turb) out.push(chip(T(lang, "Turbidity", "Turbidez"), `${Math.round(p.turb.value)}<span class="u"> FNU</span>`));
  if (p.gageFt && !p.do) out.push(chip(T(lang, "Water level", "Nivel"), `${p.gageFt.value.toFixed(2)}<span class="u"> ft</span>`));
  return out.join(" ");
}
// Group stations by water body, preserving FISHING_SITES order.
export function fishingGroups(stations) {
  const order = [];
  const groups = {};
  for (const st of stations) {
    const m = fishMeta(st.id);
    const w = m.water || "Other";
    if (!groups[w]) { groups[w] = { meta: m, sts: [] }; order.push(w); }
    if (!groups[w].meta.fish && m.fish) groups[w].meta = m;
    groups[w].sts.push(st);
  }
  return order.map((w) => ({ water: w, ...groups[w] }));
}

export function fishingHtml(data, lang, samples = null, tides = null) {
  const stations = data.stations ?? [];
  const samplesHtml = waterSamplesHtml(samples, lang, { recent: SAMPLE_ROWS });
  const title = T(lang, "Crosby, TX Fishing Conditions", "Condiciones de pesca de Crosby, TX");
  const desc = T(
    lang,
    "Water temperature, dissolved oxygen, pH and turbidity from USGS stations on the waters people fish near Crosby: Lake Houston, the San Jacinto and the Trinity.",
    "Temperatura del agua, oxígeno disuelto, pH y turbidez de las aguas donde se pesca cerca de Crosby, TX: Lake Houston y los ríos San Jacinto y Trinity."
  );
  const sections = stations.length
    ? fishingGroups(stations)
        .map((g) => {
          const wName = T(lang, g.water, g.meta.es || g.water);
          const fishLine = g.meta.fish
            ? `      <p class="fw-fish">${T(lang, "Known for", "Se pesca")}: ${esc(T(lang, g.meta.fish, g.meta.esFish || g.meta.fish))}</p>`
            : "";
          const cards = g.sts
            .map((st) => {
              const m = fishMeta(st.id);
              const state = fishingState(st, lang);
              const spot = T(lang, m.spot || "", m.esSpot || m.spot || "");
              return `        <article class="fcard ${state.cls}">
          <div class="fcard-head"><h3>${esc(spot)}</h3><span class="fbadge">${esc(state.label)}</span></div>
          <div class="fmetrics">${fishingMetrics(st, lang)}</div>
          ${fishingNote(st, lang) ? `<p class="fnote">${esc(fishingNote(st, lang))}</p>` : ""}
          ${fishingDepthNote(st, lang) ? `<p class="fnote">${esc(fishingDepthNote(st, lang))}</p>` : ""}
          <p class="fmeta">${st.observed ? `${T(lang, "Read", "Leído")} ${timeTag(st.observed, `${clockOrDate(st.observed, lang)} CT`)} &middot; ` : ""}<a href="${usgsSiteUrl(st.id)}" target="_blank" rel="noopener">USGS</a></p>
        </article>`;
            })
            .join("\n");
          return `    <section class="fw" data-nosnippet>
      <h2>${esc(wName)}</h2>
${fishLine}
      <div class="fgrid">
${cards}
      </div>
    </section>`;
        })
        .join("\n")
    : `    <p class="none">${T(lang, "Fishing conditions are not available right now. Try again in a few minutes.", "Las condiciones de pesca no están disponibles en este momento. Inténtalo de nuevo en unos minutos.")}</p>`;

  return `<!DOCTYPE html>
<html lang="${T(lang, "en", "es-MX")}">
<head>
<meta charset="utf-8">
<title>${esc(title)} &mdash; crosbynews.com</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${canonicalFor("/fishing", lang)}">
${sharedHead(lang)}
<link rel="canonical" href="${canonicalFor("/fishing", lang)}">
${hreflangTags("/fishing")}
${JSONLD_SITE}
<style>${BASE_CSS}
  .intro { color:var(--muted); margin:0.6rem 0 0; }
  .fw { margin-top:1.5rem; }
  .fw h2 { font-size:1.15rem; margin:0 0 0.15rem; }
  .fw-fish { margin:0 0 0.5rem; font-size:0.85rem; color:var(--muted); }
  .fgrid { display:grid; gap:0.7rem; grid-template-columns:repeat(auto-fill,minmax(250px,1fr)); }
  .fcard { background:var(--card); border-radius:12px; padding:0.85rem 1rem; box-shadow:0 1px 3px rgba(0,0,0,0.07); border-left:5px solid var(--muted); }
  .fcard-head { display:flex; justify-content:space-between; align-items:flex-start; gap:0.5rem; }
  .fcard-head h3 { margin:0; font-size:1rem; }
  .fbadge { flex:none; font-size:0.75rem; font-weight:700; text-transform:uppercase; letter-spacing:0.03em; padding:0.15rem 0.5rem; border-radius:999px; color:#fff; background:#5b6470; white-space:nowrap; }
  .fmetrics { display:flex; flex-wrap:wrap; gap:0.35rem; margin:0.55rem 0 0; }
  .fchip { font-size:0.9rem; font-weight:700; background:var(--bg); border:1px solid var(--line); border-radius:8px; padding:0.15rem 0.45rem; }
  .fchip .fk { font-size:0.68rem; font-weight:700; text-transform:uppercase; letter-spacing:0.03em; color:var(--muted); }
  .fchip .u { font-size:0.75rem; font-weight:600; }
  .fnote { margin:0.5rem 0 0; font-size:0.85rem; color:var(--ink); line-height:1.45; }
  .fmeta { margin:0.3rem 0 0; font-size:0.78rem; color:var(--muted); }
  .f-good { border-left-color:#2eb86a; } .f-good .fbadge { background:#187a40; }
  .f-fair { border-left-color:#e0a800; } .f-fair .fbadge { background:#8f6800; }
  .f-low { border-left-color:#d44230; } .f-low .fbadge { background:#b5301f; }
  .f-level { border-left-color:var(--accent); } .f-level .fbadge { background:var(--btn); }
  .tides { margin-top:1.6rem; background:var(--card); border-radius:12px; padding:0.9rem 1.1rem; box-shadow:0 1px 3px rgba(0,0,0,0.07); }
  .tides h2 { margin:0 0 0.5rem; font-size:1.1rem; }
  .tide-now { margin:0 0 0.4rem; }
  .tide-list { margin:0; padding-left:1.1rem; }
  .tide-list li { margin:0.2rem 0; }
  .tides .note { margin:0.6rem 0 0; font-size:0.85rem; color:var(--muted); }
  .fguide { margin-top:1.6rem; background:var(--card); border-radius:12px; padding:0.9rem 1.1rem; box-shadow:0 1px 3px rgba(0,0,0,0.07); }
  .fguide h2 { font-size:1.05rem; margin:0 0 0.3rem; }
  .fguide p, .fguide ul { font-size:0.88rem; color:var(--muted); line-height:1.55; margin:0.3rem 0 0; }
  .fguide ul { padding-left:1.1rem; }
  .safety { margin-top:1.4rem; font-size:0.85rem; color:var(--muted); border-top:1px solid var(--line); padding-top:0.8rem; }
${WQ_CSS}
</style>
</head>
<body>
${topbar("/fishing", lang)}
<main id="main">
  <h1>${esc(title)}</h1>
  <p class="intro">${T(lang, "Water conditions on the lakes, rivers and bayous people fish around Crosby, each read from the nearest U.S. Geological Survey station. Dissolved oxygen and temperature do the most to decide whether fish are active. A reading comes from a station near the water, which may not be the spot where you fish.", "Condiciones del agua en los lagos, ríos y bayous donde se pesca cerca de Crosby, cada una tomada de la estación más cercana del Servicio Geológico de EE. UU. (USGS). El oxígeno disuelto y la temperatura son lo que más decide si los peces están activos. La lectura viene de una estación cercana al agua, que puede no ser el punto donde pescas.")}${data.updated ? ` ${T(lang, "Updated", "Actualizado")} ${dateStamp(data.updated, lang)}.` : ""}</p>
${sections}
  ${tides ? tidesHtml(tides, lang) : ""}
  ${samplesHtml}
  <section class="fguide">
    <h2>${T(lang, "How to read it", "Cómo interpretarlo")}</h2>
    <ul>
      <li>${T(lang, "<strong>Dissolved oxygen (mg/L).</strong> Above 6 is healthy, 4 to 6 is moderate, and below 4 the fish get sluggish. Near the surface it is lowest around sunrise and highest in the late afternoon. Warm water holds less of it.", "<strong>Oxígeno disuelto (mg/L).</strong> Más de 6 es saludable, de 4 a 6 es moderado y por debajo de 4 los peces se ponen lentos. Cerca de la superficie es más bajo alrededor del amanecer y más alto al final de la tarde. El agua tibia retiene menos.")}</li>
      <li>${T(lang, "<strong>Temperature</strong> affects each species differently. <strong>Turbidity</strong> is how cloudy the water is, in FNU (formazin nephelometric units, the unit the USGS sensors report). A higher number means cloudier water. This page calls water under 10 clear and water at 50 or more stained. It helps with choosing bait: natural-looking baits in clear water, scent and vibration in stained water.", "<strong>La temperatura</strong> afecta a cada especie de manera distinta. <strong>La turbidez</strong> es qué tan turbia está el agua, en FNU (unidades nefelométricas de formazina, la unidad que reportan los sensores del USGS). Un número más alto significa agua más turbia. Esta página llama clara al agua con menos de 10 y turbia al agua con 50 o más. Ayuda a elegir el señuelo: de aspecto natural en agua clara, con olor y vibración en agua turbia.")}</li>
      <li>${T(lang, "These numbers describe the water. They cannot promise a bite: wind, pressure, season and time of day matter too.", "Estos números describen el agua. No pueden prometer que piquen: el viento, la presión, la temporada y la hora también cuentan.")}</li>
    </ul>
  </section>
  <p class="safety">${T(lang, "Most anglers need a Texas fishing license, sold by <a href=\"https://tpwd.texas.gov/\">Texas Parks &amp; Wildlife</a>. Never wade into current you do not know, and stay out of high water. River and bayou flood levels are on the <a href=\"/water\">water levels page</a>.", "La mayoría de los pescadores necesita una licencia de pesca de Texas, que vende <a href=\"https://tpwd.texas.gov/\">Texas Parks &amp; Wildlife</a>. Nunca te metas a una corriente que no conoces y no entres al agua cuando está alta. Los niveles de ríos y bayous están en la <a href=\"/es/water\">página de niveles de agua</a>.")}</p>
  ${linkRow(lang, [{ path: "/water", label: T(lang, "Water levels", "Niveles de agua") }, { path: "/weather", label: T(lang, "Forecast", "Pronóstico") }])}
</main>
${footer({ page: "/fishing", lang, source: T(lang, `Water data from the <a href="https://waterdata.usgs.gov/">U.S. Geological Survey</a> (real-time monitoring).${samplesHtml ? SAMPLES_SOURCE.en : ""}`, `Datos del agua del <a href="https://waterdata.usgs.gov/">Servicio Geológico de EE. UU.</a> (monitoreo en tiempo real).${samplesHtml ? SAMPLES_SOURCE.es : ""}`) })}
</body>
</html>`;
}

export function fishingMarkdown(data, lang, samples = null, tides = null) {
  const stations = data.stations ?? [];
  const out = [
    `# ${T(lang, "Crosby, TX Fishing Conditions", "Condiciones de pesca de Crosby, TX")}`,
    "",
    `_${T(lang, "Live water conditions for the waters people fish near Crosby, from USGS real-time monitoring. Nearby station readings, not your exact spot.", "Condiciones del agua en vivo para las aguas donde se pesca cerca de Crosby, del monitoreo en tiempo real del USGS. Lecturas de estaciones cercanas, no de tu punto exacto.")}${data.updated ? ` ${T(lang, "Updated", "Actualizado")} ${fullTime(data.updated, lang)} CT.` : ""}_`,
    "",
  ];
  if (stations.length) {
    for (const g of fishingGroups(stations)) {
      out.push(`## ${T(lang, g.water, g.meta.es || g.water)}`);
      if (g.meta.fish) out.push(`_${T(lang, "Known for", "Se pesca")}: ${T(lang, g.meta.fish, g.meta.esFish || g.meta.fish)}_`, "");
      for (const st of g.sts) {
        const m = fishMeta(st.id);
        const p = st.params;
        const bits = [];
        if (p.tempC) bits.push(`${T(lang, "temp", "temp")} ${cToF(p.tempC.value)}°F`);
        if (p.do) bits.push(`${T(lang, "oxygen", "oxígeno")} ${p.do.value.toFixed(1)} mg/L`);
        if (p.ph) bits.push(`pH ${p.ph.value.toFixed(1)}`);
        if (p.turb) bits.push(`${T(lang, "turbidity", "turbidez")} ${Math.round(p.turb.value)} FNU`);
        if (p.gageFt && !p.do) bits.push(`${T(lang, "water level", "nivel")} ${p.gageFt.value.toFixed(2)} ft`);
        out.push(`- **${T(lang, m.spot || "", m.esSpot || m.spot || "")}** (${fishingState(st, lang).label})${bits.length ? ` — ${bits.join(", ")}` : ""}${st.observed ? ` · ${T(lang, "read", "leído")} ${clockOrDate(st.observed, lang)} CT` : ""}`);
        if (fishingNote(st, lang)) out.push(`  ${fishingNote(st, lang)}`);
        if (fishingDepthNote(st, lang)) out.push(`  ${fishingDepthNote(st, lang)}`);
      }
      out.push("");
    }
  } else {
    out.push(T(lang, "Fishing conditions are not available right now.", "Las condiciones de pesca no están disponibles en este momento."), "");
  }
  if (tides) out.push(...tidesMarkdown(tides, lang));
  out.push(...waterSamplesMarkdown(samples, lang, { recent: SAMPLE_ROWS }));
  out.push(
    "---",
    `${T(lang, "Water conditions, not a bite guarantee. A Texas fishing license is required for most anglers (tpwd.texas.gov). Data from the U.S. Geological Survey.", "Condiciones del agua, no una garantía de picada. Se requiere licencia de pesca de Texas para la mayoría (tpwd.texas.gov). Datos del Servicio Geológico de EE. UU.")}${samples?.some((s) => s.visits) ? ` ${T(lang, "Water samples: Texas Commission on Environmental Quality, via the Water Quality Portal.", "Muestras de agua: Comisión de Calidad Ambiental de Texas, vía el Water Quality Portal.")}` : ""} · [crosbynews.com](${canonicalFor("/", lang)})`
  );
  return out.join("\n");
}

// JSON shape served at /api/fishing — the same USGS data behind /fishing.
export function apiFishing(data) {
  return {
    location: "Crosby, TX area — the waters people fish (Lake Houston, San Jacinto forks, Trinity River, nearby bayous)",
    source: "USGS real-time water data (api.waterdata.usgs.gov)",
    note: "Nearest USGS monitoring station per fished water body — a nearby reading, not the exact fishing spot. Dissolved oxygen, temperature, pH, and turbidity indicate conditions, not a guaranteed bite.",
    updated: data.updated ?? null,
    stations: (data.stations ?? []).map((st) => {
      const m = fishMeta(st.id);
      const p = st.params;
      return {
        id: st.id,
        water: m.water ?? null,
        spot: m.spot ?? null,
        knownFor: m.fish ?? null,
        temperatureF: p.tempC ? cToF(p.tempC.value) : null,
        dissolvedOxygenMgL: p.do?.value ?? null,
        ph: p.ph?.value ?? null,
        turbidityFNU: p.turb?.value ?? null,
        waterLevelFt: p.gageFt?.value ?? null,
        conditions: fishingState(st, "en").label,
        observed: st.observed ?? null,
        officialUrl: usgsSiteUrl(st.id),
      };
    }),
  };
}
