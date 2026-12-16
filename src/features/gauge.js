// One page per river gauge: the flood record for that gauge, with the current
// level as its newest entry.
//
// Everything on the page is something a source published or this site
// observed, read at request time:
//   * the current level and today's flood stages — the `water` KV snapshot
//     (NOAA/NWS NWPS), the same reading /water shows;
//   * historic crests and flood-impact statements — NOAA's own lists, filed in
//     D1 by the cron (gauge_crests, gauge_meta);
//   * river flood warnings for the gauge — filed by the cron from NWS's own
//     flood products since RIVER_WARNINGS_OBSERVED_FROM (recordRiverWarnings),
//     and before that from the Iowa Environmental Mesonet's archive
//     (scripts/backfill-nws-events.mjs);
//   * daily highs and lows — this site's own 15-minute readings (gauge_daily).
//
// Crests are compared with TODAY'S flood stages, and the page says so: NWS may
// have used different stages when a crest happened. Crests NOAA marks as on an
// older gauge datum are never compared at all.

import { T, canonicalFor, hreflangTags, esPath } from "../i18n.js";
import { esc, fmt, clockTime, timeTag, dateStamp, jsonLdScript } from "../lib/format.js";
import { BASE_CSS } from "../assets/base-css.js";
import { topbar, footer, scrollBox } from "../chrome.js";
import { JSONLD_SITE, sharedHead } from "../seo.js";
import { SITE } from "../config.js";
import { pageFor, gaugePagePath } from "../registry.js";
import { FLOOD_RANK_NAME, ctDay } from "../record.js";
import { WATER_GAUGES, WATER_STATE_CSS, loadWater, waterState, waterContext, waterCatLabel, nwpsGaugeUrl, noStagesNote } from "./water.js";
import { loadWaterSamples, stationsForGauge, retiredStationsForGauge, waterSamplesHtml, waterSamplesMarkdown, retiredSamplesHtml, retiredSamplesMarkdown, WQ_CSS } from "./waterquality.js";

const STAGE_KEYS = ["action", "minor", "moderate", "major"];
const DAILY_ROWS = 31;
// NOAA dates some crests without a time; they arrive as midnight UTC. Built
// from a string: scripts/check-module-refs.mjs reads regex literals as code.
const DATE_ONLY = new RegExp("T00:00:00(\\.0+)?Z$");

const loc = (lang) => (lang === "es" ? "es-MX" : "en-US");
const ft = (x) => String(Math.round(x * 100) / 100);

function stageName(k, lang) {
  return {
    action: T(lang, "action stage", "etapa de acción"),
    minor: T(lang, "minor flood stage", "etapa de inundación menor"),
    moderate: T(lang, "moderate flood stage", "etapa de inundación moderada"),
    major: T(lang, "major flood stage", "etapa de inundación mayor"),
  }[k];
}

// A crest measured against the flood stages defined today: how far above the
// highest stage it reached, or how far below the lowest. null when the gauge
// defines no stages (or the current snapshot is unavailable).
export function crestVsStages(stage, thresholds, lang) {
  const defined = STAGE_KEYS.filter((k) => typeof thresholds?.[k] === "number").sort((a, b) => thresholds[a] - thresholds[b]);
  if (!defined.length || typeof stage !== "number") return null;
  const reached = defined.filter((k) => stage >= thresholds[k]).at(-1);
  if (reached) {
    const d = Math.round((stage - thresholds[reached]) * 100) / 100;
    return d === 0
      ? T(lang, `at ${stageName(reached, lang)}`, `en la ${stageName(reached, lang)}`)
      : T(lang, `${ft(d)} ft above ${stageName(reached, lang)}`, `${ft(d)} ft por encima de la ${stageName(reached, lang)}`);
  }
  const d = Math.round((thresholds[defined[0]] - stage) * 100) / 100;
  return T(lang, `${ft(d)} ft below ${stageName(defined[0], lang)}`, `${ft(d)} ft por debajo de la ${stageName(defined[0], lang)}`);
}

// A crest's date as NOAA gave it: a calendar date when it carries no time
// (never shifted into Central time, which would move it back a day), else the
// Central date and time.
export function crestWhen(iso, lang) {
  if (DATE_ONLY.test(iso)) {
    const text = new Date(iso).toLocaleDateString(loc(lang), { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" });
    return { text, html: `<time datetime="${iso.slice(0, 10)}">${esc(text)}</time>` };
  }
  const text = `${fmt(iso, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }, lang)} CT`;
  return { text, html: timeTag(iso, text) };
}

// The calendar date a crest belongs to: NOAA's own date for a date-only
// crest, the Central date for one with a time.
export const crestDay = (iso) => (DATE_ONLY.test(iso) ? iso.slice(0, 10) : ctDay(iso));

// NWS's crest statuses (Preliminary, Official, Record), by the letter NWPS
// sends in its `preliminary` field. An unexpected letter is shown as sent.
const CREST_STATUS = { P: ["Preliminary", "Preliminar"], O: ["Official", "Oficial"], R: ["Record", "Récord"] };
export const crestStatus = (code, lang) => (code ? (CREST_STATUS[code] ? CREST_STATUS[code][lang === "es" ? 1 : 0] : code) : "—");

const dayText = (day, lang) => new Date(`${day}T12:00:00Z`).toLocaleDateString(loc(lang), { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" });
const ctDate = (iso, lang) => fmt(iso, { year: "numeric", month: "short", day: "numeric" }, lang);

// The newest instant the page's content depends on: this gauge's latest
// reading, or a crest NOAA added since. The snapshot's own fetch time is not
// used — it moves every 15 minutes whether or not anything on the page did.
function newest(...isos) {
  const t = isos.map((x) => Date.parse(x ?? "")).filter(Number.isFinite);
  return t.length ? new Date(Math.max(...t)).toISOString() : null;
}

function rows(db, sql, ...args) {
  const st = db.prepare(sql);
  return (args.length ? st.bind(...args) : st).all().then((r) => r.results || []);
}

// `samples` adds TCEQ's water samples for the stations on this waterway (the
// page does; the MCP flood-history tool does not need them).
export async function loadGaugePage(env, lid, { samples = false } = {}) {
  const meta = WATER_GAUGES.find((g) => g.lid === lid);
  if (!meta) throw new Error(`unknown gauge ${lid}`);
  if (!env.DB) throw new Error("the flood record is not available");
  const stations = samples ? stationsForGauge(lid) : [];
  // Another USGS station's annual peaks: retired (Luce Bayou) or still
  // reporting elsewhere on the same water (Goose Creek at Baytown).
  const other = meta.retired || meta.nearby || null;
  const oldStations = samples ? retiredStationsForGauge(lid) : [];
  const [water, crests, gaugeMeta, warnings, archive, daily, dailyStats, peaks, waterSamples, retiredPeaks, oldSamples] = await Promise.all([
    loadWater(env),
    rows(env.DB, "SELECT occurred, stage, flow, quality, old_datum FROM gauge_crests WHERE lid = ? ORDER BY stage DESC, occurred DESC", lid),
    rows(env.DB, "SELECT impacts FROM gauge_meta WHERE lid = ?", lid),
    rows(env.DB, "SELECT year, etn, issued, expires FROM nws_events WHERE scope = 'gauge' AND nwsli = ? ORDER BY issued DESC", lid),
    rows(env.DB, "SELECT MIN(issued) AS first FROM nws_events WHERE scope = 'gauge'"),
    rows(env.DB, "SELECT day, max_stage, max_at, min_stage, max_rank, readings, last_stage, last_at FROM gauge_daily WHERE lid = ? ORDER BY day DESC LIMIT ?", lid, DAILY_ROWS),
    rows(env.DB, "SELECT COUNT(*) AS days, MIN(day) AS since FROM gauge_daily WHERE lid = ?", lid),
    rows(env.DB, "SELECT day, flow FROM gauge_peaks WHERE lid = ? AND flow IS NOT NULL", lid),
    stations.length ? loadWaterSamples(env, stations) : null,
    other ? rows(env.DB, "SELECT day, water_year, flow, stage FROM station_peaks WHERE usgs_id = ? ORDER BY flow IS NULL, flow DESC, day DESC", other.usgsId) : [],
    oldStations.length ? loadWaterSamples(env, oldStations) : null,
  ]);
  const gauge = (water.gauges || []).find((g) => g.lid === lid) || null;
  let impacts = [];
  try {
    impacts = JSON.parse(gaugeMeta[0]?.impacts || "[]");
  } catch {}
  // USGS publishes one peak per water year; its flow belongs beside a crest
  // only when the two fall on the same date.
  const usgsFlow = new Map(peaks.map((p) => [p.day, p.flow]));
  const all = crests.map((c) => ({ occurred: c.occurred, stage: c.stage, flow: c.flow, usgsFlow: usgsFlow.get(crestDay(c.occurred)) ?? null, quality: c.quality, oldDatum: !!c.old_datum }));
  return {
    lid,
    page: gaugePagePath(lid),
    names: { en: meta.en, es: meta.es },
    noFlow: !!meta.noFlow,
    gauge,
    crests: all.filter((c) => !c.oldDatum),
    oldCrests: all.filter((c) => c.oldDatum).sort((a, b) => (a.occurred < b.occurred ? 1 : -1)),
    impacts: impacts.filter((i) => typeof i?.stage === "number" && typeof i.statement === "string").sort((a, b) => b.stage - a.stage),
    warnings,
    warningsArchiveFrom: archive[0]?.first ?? null,
    daily,
    dailyDays: dailyStats[0]?.days ?? 0,
    dailySince: dailyStats[0]?.since ?? null,
    samples: waterSamples,
    // Sites TCEQ no longer samples, under their own heading (#281).
    retiredSamples: oldSamples,
    retired: other && retiredPeaks.length ? { usgsId: other.usgsId, names: { en: other.en, es: other.es }, active: !!meta.nearby, where: other.where || null, peaks: retiredPeaks } : null,
    updated: newest(gauge?.validTime, ...all.map((c) => c.occurred)),
  };
}

// For /sitemap.xml: the newer of the latest reading and the newest crest,
// read without loading the whole page.
export async function gaugeLastmod(env, lid) {
  const [water, top] = await Promise.all([
    loadWater(env),
    env.DB ? rows(env.DB, "SELECT MAX(occurred) AS last FROM gauge_crests WHERE lid = ?", lid) : [],
  ]);
  return newest((water.gauges || []).find((g) => g.lid === lid)?.validTime, top[0]?.last);
}

// --- shared content ---------------------------------------------------------

function facts(d, lang) {
  const name = T(lang, d.names.en, d.names.es);
  const everything = [...d.crests, ...d.oldCrests];
  const top = d.crests[0];
  const since = everything.length ? Math.min(...everything.map((c) => new Date(c.occurred).getUTCFullYear())) : null;
  const th = d.gauge?.thresholds;
  return { name, everything, top, since, th, hasStages: STAGE_KEYS.some((k) => typeof th?.[k] === "number") };
}

function introText(d, lang) {
  const f = facts(d, lang);
  const parts = [T(lang, `${f.name} is National Weather Service river gauge ${d.lid}.`, `${f.name} es el medidor fluvial ${d.lid} del Servicio Meteorológico Nacional.`)];
  if (!f.everything.length) {
    parts.push(T(lang, "NOAA lists no historic crests for it yet.", "NOAA aún no registra crestas históricas para este medidor."));
    if (d.retired && !d.retired.active) parts.push(T(lang, `A USGS gauge on the same bayou that no longer reports recorded its highest flow in each of ${d.retired.peaks.length} years; those peaks are below.`, `Un medidor del USGS en el mismo arroyo, que ya no reporta, registró su caudal más alto en cada uno de ${d.retired.peaks.length} años; esos picos están abajo.`));
    if (d.retired?.active) parts.push(T(lang, `USGS's gauge ${d.retired.names.en.replace(/^.* at /, "at ")}, ${d.retired.where[0]}, recorded the highest water in each of ${d.retired.peaks.length} years; those peaks are below.`, `El medidor del USGS ${d.retired.names.es.replace(/^.* en /, "en ")}, ${d.retired.where[1]}, registró el agua más alta en cada uno de ${d.retired.peaks.length} años; esos picos están abajo.`));
    return parts.join(" ");
  }
  const old = d.oldCrests.length;
  parts.push(
    T(
      lang,
      `NOAA lists ${f.everything.length} historic crest${f.everything.length === 1 ? "" : "s"} for it since ${f.since}${old ? `, ${old} of them measured on an older gauge datum` : ""}.`,
      `NOAA registra ${f.everything.length} cresta${f.everything.length === 1 ? "" : "s"} histórica${f.everything.length === 1 ? "" : "s"} desde ${f.since}${old ? `, ${old} de ellas medidas con un datum anterior del medidor` : ""}.`,
    ),
  );
  if (f.top) {
    const vs = crestVsStages(f.top.stage, f.th, lang);
    parts.push(
      T(
        lang,
        `The highest is ${ft(f.top.stage)} ft on ${crestWhen(f.top.occurred, lang).text}${vs ? `, ${vs} as the stages are defined today` : ""}.`,
        `La más alta es de ${ft(f.top.stage)} ft el ${crestWhen(f.top.occurred, lang).text}${vs ? `, ${vs} según las etapas definidas hoy` : ""}.`,
      ),
    );
  }
  return parts.join(" ");
}

function stagesText(d, lang) {
  const th = d.gauge?.thresholds;
  const defined = STAGE_KEYS.filter((k) => typeof th?.[k] === "number");
  if (!d.gauge) return T(lang, "Flood stages are unavailable while the current reading is.", "Las etapas de inundación no están disponibles mientras la lectura actual no lo esté.");
  if (!defined.length) return noStagesNote(lang);
  return defined.map((k) => `${waterCatLabel(k, lang)}: ${ft(th[k])} ft`).join(" · ");
}

function notes(d, lang) {
  const out = [
    T(
      lang,
      "Crests are compared with the flood stages the National Weather Service defines today. The stages in force when a crest happened may have been different.",
      "Las crestas se comparan con las etapas de inundación que el Servicio Meteorológico Nacional define hoy. Las etapas vigentes cuando ocurrió una cresta pudieron ser distintas.",
    ),
    T(
      lang,
      "A crest shown with a date and no time is one NOAA dates without a time.",
      "Una cresta que aparece con fecha y sin hora es una que NOAA fecha sin hora.",
    ),
    d.noFlow
      ? T(
          lang,
          "NOAA's crest flow is not shown for this gauge: its level is real, but NOAA's flow figure here does not match what USGS measures.",
          "No se muestra el caudal de cresta de NOAA para este medidor: su nivel es real, pero la cifra de caudal de NOAA aquí no coincide con lo que mide el USGS.",
        )
      : T(
          lang,
          "NOAA flow is in cubic feet per second as NOAA publishes it with each crest; a dash means it published none, or zero, which this site treats as unknown.",
          "El caudal NOAA está en pies cúbicos por segundo, como NOAA lo publica con cada cresta; un guion significa que no publicó ninguno, o publicó cero, que este sitio trata como desconocido.",
        ),
    T(
      lang,
      "USGS flow is the annual peak flow USGS publishes for a gauge, shown when that year's peak falls on the crest's date; a dash means it does not.",
      "El caudal USGS es el caudal máximo anual que publica el USGS para un medidor, mostrado cuando el máximo de ese año cae en la fecha de la cresta; un guion significa que no.",
    ),
  ];
  if (d.oldCrests.length) {
    out.push(
      T(
        lang,
        "NOAA marks some crests as measured on an older datum (the reference level the gauge's readings start from). Their numbers cannot be compared with today's readings or flood stages, so they are listed separately and never compared.",
        "NOAA marca algunas crestas como medidas con un datum anterior (el nivel de referencia desde el que parten las lecturas del medidor). Sus cifras no se pueden comparar con las lecturas ni con las etapas de hoy, así que se listan aparte y nunca se comparan.",
      ),
    );
  }
  return out;
}

// Where the warning record starts, the limit a reader needs. Where it comes
// from is on /methods#history.
function warningsText(d, lang) {
  const from = d.warningsArchiveFrom ? ctDate(d.warningsArchiveFrom, lang) : null;
  if (!from) return "";
  return T(
    lang,
    `River flood warnings in the record start on ${from}, so a flood before then can be missing from this list.`,
    `Los avisos de inundación fluvial del registro empiezan el ${from}, así que una inundación anterior puede faltar en esta lista.`,
  );
}

function dailyText(d, lang) {
  if (!d.dailyDays) return T(lang, "This site has not recorded a daily reading for this gauge yet.", "Este sitio aún no ha registrado una lectura diaria para este medidor.");
  return T(
    lang,
    `This site's own record: the highest and lowest of the readings it fetches every 15 minutes, by Central day. It began on ${dayText(d.dailySince, lang)} and holds ${d.dailyDays} day${d.dailyDays === 1 ? "" : "s"}${d.dailyDays > DAILY_ROWS ? `; the latest ${DAILY_ROWS} are shown` : ""}.`,
    `El registro propio de este sitio: la lectura más alta y la más baja de las que obtiene cada 15 minutos, por día (hora del centro). Comenzó el ${dayText(d.dailySince, lang)} y tiene ${d.dailyDays} día${d.dailyDays === 1 ? "" : "s"}${d.dailyDays > DAILY_ROWS ? `; se muestran los ${DAILY_ROWS} más recientes` : ""}.`,
  );
}

function rankText(rank, hasStages, lang) {
  if (rank > 0) return waterCatLabel(FLOOD_RANK_NAME[rank], lang);
  return hasStages ? T(lang, "Below action stage", "Debajo de la etapa de acción") : "—";
}

const cfs = (v, lang) => (typeof v === "number" ? v.toLocaleString(loc(lang)) : "—");
const warningId = (w, lang) => T(lang, `No. ${w.etn} of ${w.year}`, `Núm. ${w.etn} de ${w.year}`);

// The newest reading in the site's own daily record, for when the gauge has
// no current one: the last reading of the latest recorded day.
const lastRecorded = (d) => {
  const r = d.daily?.[0];
  return r && typeof r.last_stage === "number" && r.last_at ? { stage: r.last_stage, at: r.last_at } : null;
};

// --- HTML ---------------------------------------------------------------------

// A retired station's annual peaks, largest flow first. Its heights are on its
// own datum at another spot, so they are shown as that station's and never
// set against this gauge's readings or flood stages.
function retiredYears(r) {
  const ys = r.peaks.map((p) => p.water_year);
  return { first: Math.min(...ys), last: Math.max(...ys) };
}
function retiredIntro(r, lang) {
  const { first, last } = retiredYears(r);
  if (r.active) {
    const withFlow = r.peaks.filter((p) => typeof p.flow === "number");
    const flowSince = withFlow.length ? Math.min(...withFlow.map((p) => p.water_year)) : null;
    return T(
      lang,
      `USGS's ${r.names.en.replace(" at ", " gauge at ")} (site ${r.usgsId}), ${r.where[0]}, still reports and has recorded each water year's highest water from ${first} to ${last}, ${r.peaks.length} years in all${flowSince ? `, with its flow since ${flowSince}` : ""}. It stands at a different spot from this one and measures height against its own reference level, so its heights cannot be set against this gauge's readings or flood stages. Largest flow first${flowSince && withFlow.length < r.peaks.length ? `; the years before ${flowSince} have a height but no flow and follow, newest first` : ""}.`,
      `El medidor de ${r.names.es.replace(" en ", " del USGS en ")} (sitio ${r.usgsId}), ${r.where[1]}, sigue reportando y ha registrado el agua más alta de cada año hídrico de ${first} a ${last}, ${r.peaks.length} años en total${flowSince ? `, con su caudal desde ${flowSince}` : ""}. Está en otro punto y mide la altura con su propio nivel de referencia, así que sus alturas no se pueden comparar con las lecturas ni las etapas de este medidor. Del mayor caudal al menor${flowSince && withFlow.length < r.peaks.length ? `; los años antes de ${flowSince} tienen altura pero no caudal y van después, del más reciente al más antiguo` : ""}.`,
    );
  }
  return T(
    lang,
    `USGS measured ${r.names.en} (site ${r.usgsId}) for decades, and that gauge no longer reports. It stood at a different spot from this one and measured height against its own reference level, so its heights cannot be set against this gauge's readings or flood stages. Its flows show how often and how hard Luce Bayou floods: the highest flow of each water year from ${first} to ${last}, ${r.peaks.length} in all, largest first.`,
    `El USGS midió ${r.names.es} (sitio ${r.usgsId}) durante décadas, y ese medidor ya no reporta. Estaba en otro punto y medía la altura con su propio nivel de referencia, así que sus alturas no se pueden comparar con las lecturas ni las etapas de este medidor. Sus caudales muestran con qué frecuencia y con qué fuerza se inunda Luce Bayou: el caudal más alto de cada año hídrico de ${first} a ${last}, ${r.peaks.length} en total, del mayor al menor.`,
  );
}
const retiredHeading = (lang, r) => (r?.active ? T(lang, `Annual peaks at USGS's gauge ${r.names.en.replace(/^.* at /, "at ")}`, `Picos anuales en el medidor del USGS ${r.names.es.replace(/^.* en /, "en ")}`) : T(lang, "Annual peaks at a gauge that no longer reports", "Picos anuales en un medidor que ya no reporta"));
const retiredHead = (lang) => ["#", T(lang, "Peak flow (cfs)", "Caudal máximo (pie³/s)"), T(lang, "Date", "Fecha"), T(lang, "Height at that gauge", "Altura en ese medidor")];
// A peak is a calendar date; anchored at noon Central so it cannot shift a day.
// A year with a height but no flow is not ranked.
const retiredCells = (p, i, lang) => [typeof p.flow === "number" ? String(i + 1) : "—", cfs(p.flow, lang), ctDate(`${p.day}T18:00:00Z`, lang), typeof p.stage === "number" ? `${ft(p.stage)} ft` : "—"];

const GAUGE_DOC_TITLE = {
  "/water/cedar-bayou-crosby": { en: "Cedar Bayou near Crosby: Flood History", es: "Cedar Bayou cerca de Crosby: inundaciones" },
  "/water/san-jacinto-sheldon": { en: "San Jacinto River near Sheldon: Flood History", es: "Río San Jacinto cerca de Sheldon: inundaciones" },
  "/water/lake-houston": { en: "San Jacinto River at Lake Houston: Flood History", es: "Río San Jacinto en Lake Houston: inundaciones" },
  "/water/east-fork-new-caney": { en: "East Fork San Jacinto near New Caney: Flood History", es: "Bifurcación Este del San Jacinto: inundaciones" },
  "/water/luce-bayou-huffman": { en: "Luce Bayou near Huffman: Flood History", es: "Luce Bayou cerca de Huffman: inundaciones" },
  "/water/goose-creek-mcnair": { en: "Goose Creek near McNair: Flood History", es: "Goose Creek cerca de McNair: inundaciones" },
};

export function gaugeHtml(d, lang) {
  const f = facts(d, lang);
  const page = pageFor(d.page);
  const href = (p) => (lang === "es" ? esPath(p) : p);
  const title = T(lang, `${f.name}: Flood History and Current Level`, `${f.name}: historial de inundaciones y nivel actual`);
  // The <title> is short enough that results show it whole, with the words
  // that tell the four gauges apart first. og:title keeps the long form.
  const docTitle = GAUGE_DOC_TITLE[d.page] ? T(lang, GAUGE_DOC_TITLE[d.page].en, GAUGE_DOC_TITLE[d.page].es) : title;
  const desc = T(lang, page.desc.en, page.desc.es);
  const g = d.gauge;
  const st = g ? waterState(g, lang) : { cls: "w-unknown", label: T(lang, "Unavailable", "No disponible") };
  const ctx = g ? waterContext(g, lang) : "";

  // `ranked`: the rows are in height order, so a "#" column numbers them. The
  // older-datum table is in date order and carries none.
  const crestTable = (list, compare, label, ranked = true) => {
    const usgs = list.some((c) => c.usgsFlow != null);
    return `${scrollBox(label)}<table class="tbl">
      <thead><tr>${ranked ? "<th>#</th>" : ""}<th>${T(lang, "Crest", "Cresta")}</th><th>${T(lang, "Date", "Fecha")}</th>${compare ? `<th>${T(lang, "Against today's flood stages", "Frente a las etapas de hoy")}</th>` : ""}${d.noFlow ? "" : `<th>${T(lang, "NOAA flow (cfs)", "Caudal NOAA (pie³/s)")}</th>`}${usgs ? `<th>${T(lang, "USGS flow (cfs)", "Caudal USGS (pie³/s)")}</th>` : ""}<th>${T(lang, "Status", "Estado")}</th></tr></thead>
      <tbody>
${list
  .map(
    (c, i) =>
      `        <tr>${ranked ? `<td>${i + 1}</td>` : ""}<td class="num">${esc(ft(c.stage))} ft</td><td>${crestWhen(c.occurred, lang).html}</td>${compare ? `<td>${esc(crestVsStages(c.stage, f.th, lang) ?? "—")}</td>` : ""}${d.noFlow ? "" : `<td class="num">${esc(cfs(c.flow, lang))}</td>`}${usgs ? `<td class="num">${esc(cfs(c.usgsFlow, lang))}</td>` : ""}<td>${esc(crestStatus(c.quality, lang))}</td></tr>`,
  )
  .join("\n")}
      </tbody>
    </table></div>`;
  };

  const crestsSection = d.crests.length
    ? `<h2>${T(lang, "Highest recorded crests", "Crestas más altas registradas")}</h2>
    <p class="intro">${T(lang, `Every crest NOAA lists for this gauge, highest first.`, `Cada cresta que NOAA registra para este medidor, de la más alta a la más baja.`)}</p>
    ${crestTable(d.crests, f.hasStages, T(lang, "Highest recorded crests", "Crestas más altas registradas"))}`
    : `<h2>${T(lang, "Recorded crests", "Crestas registradas")}</h2>
    <p class="none">${T(lang, "NOAA lists no historic crests on the gauge's current datum.", "NOAA no registra crestas históricas con el datum actual del medidor.")}</p>`;

  const oldSection = d.oldCrests.length
    ? `<h2>${T(lang, "Crests on an older gauge datum", "Crestas con un datum anterior")}</h2>
    <p class="intro">${T(lang, "Measured against an older reference level, so not comparable with today's readings or flood stages. Newest first.", "Medidas con un nivel de referencia anterior, así que no se pueden comparar con las lecturas ni las etapas de hoy. De la más reciente a la más antigua.")}</p>
    ${crestTable(d.oldCrests, false, T(lang, "Crests on an older gauge datum", "Crestas con un datum anterior"), false)}`
    : "";

  const retiredSection = d.retired
    ? `<h2>${esc(retiredHeading(lang, d.retired))}</h2>
    <p class="intro">${esc(retiredIntro(d.retired, lang))}</p>
    ${scrollBox(retiredHeading(lang, d.retired))}<table class="tbl">
      <thead><tr>${retiredHead(lang).map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
      <tbody>
${d.retired.peaks.map((p, i) => { const c = retiredCells(p, i, lang); return `        <tr><td>${c[0]}</td><td class="num">${esc(c[1])}</td><td><time datetime="${esc(p.day)}">${esc(c[2])}</time></td><td class="num">${esc(c[3])}</td></tr>`; }).join("\n")}
      </tbody>
    </table></div>
    <p class="note">${T(lang, `Source: USGS annual peak flows for site ${d.retired.usgsId}.`, `Fuente: caudales máximos anuales del USGS para el sitio ${d.retired.usgsId}.`)} <a href="https://waterdata.usgs.gov/monitoring-location/USGS-${d.retired.usgsId}/">USGS ${d.retired.usgsId}</a></p>`
    : "";

  const impactsSection = d.impacts.length
    ? `<h2>${T(lang, "What NOAA says happens at each level", "Lo que NOAA indica que ocurre en cada nivel")}</h2>
    ${lang === "es" ? `<p class="intro nws-note">${"Las descripciones de impacto son de NOAA y se muestran en su idioma oficial (inglés)."}</p>` : ""}
    <ul class="impacts">
${d.impacts.map((i) => `      <li><strong>${esc(ft(i.stage))} ft:</strong> <span lang="en">${esc(i.statement)}</span></li>`).join("\n")}
    </ul>`
    : "";

  const warningsSection = `<h2>${T(lang, "River flood warnings for this gauge", "Avisos de inundación fluvial para este medidor")}</h2>
    ${
      d.warnings.length
        ? `<p class="intro">${T(lang, `${d.warnings.length} in the record, newest first.`, `${d.warnings.length} en el registro, del más reciente al más antiguo.`)}</p>
    ${scrollBox(T(lang, "River flood warnings for this gauge", "Avisos de inundación fluvial para este medidor"))}<table class="tbl">
      <thead><tr><th>${T(lang, "Issued", "Emitido")}</th><th>${T(lang, "Until", "Hasta")}</th><th>${T(lang, "NWS event", "Evento del NWS")}</th></tr></thead>
      <tbody>
${d.warnings.map((w) => `        <tr><td>${timeTag(w.issued, ctDate(w.issued, lang))}</td><td>${w.expires ? timeTag(w.expires, ctDate(w.expires, lang)) : "—"}</td><td>${esc(warningId(w, lang))}</td></tr>`).join("\n")}
      </tbody>
    </table></div>`
        : `<p class="none">${T(lang, "The record holds no river flood warnings for this gauge.", "El registro no tiene avisos de inundación fluvial para este medidor.")}</p>`
    }
    <p class="note">${esc(warningsText(d, lang))} <a href="${lang === "es" ? "/es/history" : "/history"}">${T(lang, "Every NWS warning for Crosby", "Todos los avisos del NWS para Crosby")}</a></p>`;

  const dailySection = `<h2>${T(lang, "Daily readings recorded by this site", "Lecturas diarias registradas por este sitio")}</h2>
    <p class="note">${esc(dailyText(d, lang))}</p>
    ${
      d.daily.length
        ? `${scrollBox(T(lang, "Daily readings recorded by this site", "Lecturas diarias registradas por este sitio"))}<table class="tbl">
      <thead><tr><th>${T(lang, "Day", "Día")}</th><th>${T(lang, "High", "Máximo")}</th><th>${T(lang, "Low", "Mínimo")}</th><th>${T(lang, "Highest category", "Categoría más alta")}</th><th>${T(lang, "Readings", "Lecturas")}</th></tr></thead>
      <tbody>
${d.daily
  .map(
    (r) =>
      `        <tr><td><time datetime="${esc(r.day)}">${esc(dayText(r.day, lang))}</time></td><td class="num">${typeof r.max_stage === "number" ? `${esc(ft(r.max_stage))} ft${r.max_at ? ` <span class="at">(${timeTag(r.max_at, clockTime(r.max_at, lang))})</span>` : ""}` : "—"}</td><td class="num">${typeof r.min_stage === "number" ? `${esc(ft(r.min_stage))} ft` : "—"}</td><td>${esc(rankText(r.max_rank, f.hasStages, lang))}</td><td class="num">${esc(r.readings)}</td></tr>`,
  )
  .join("\n")}
      </tbody>
    </table></div>`
        : ""
    }`;

  const breadcrumb = jsonLdScript({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: T(lang, "Water Levels", "Niveles de agua"), item: canonicalFor("/water", lang) },
      { "@type": "ListItem", position: 2, name: f.name, item: canonicalFor(d.page, lang) },
    ],
  });

  return `<!DOCTYPE html>
<html lang="${T(lang, "en", "es-MX")}">
<head>
<meta charset="utf-8">
<title>${esc(docTitle)} &mdash; crosbynews.com</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${canonicalFor(d.page, lang)}">
${sharedHead(lang)}
<link rel="canonical" href="${canonicalFor(d.page, lang)}">
${hreflangTags(d.page)}
${JSONLD_SITE}
${breadcrumb}
<style>${BASE_CSS}
  .crumbs { font-size:0.85rem; color:var(--muted); margin:0; }
  .intro { color:var(--muted); margin:0.6rem 0 0; }
  .lede { margin:0.7rem 0 0; font-size:1.02rem; }
  .now { background:var(--card); border-radius:12px; padding:0.85rem 1rem; box-shadow:0 1px 3px rgba(0,0,0,0.07); border-left:5px solid var(--muted); margin-top:1rem; }
  .now-head { display:flex; justify-content:space-between; align-items:flex-start; gap:0.5rem; }
  .now-head h2 { margin:0; font-size:1rem; }
  .now-stage { margin:0.5rem 0 0; font-size:1.9rem; font-weight:800; line-height:1; }
  .now-stage .u { font-size:0.9rem; font-weight:600; }
  .now-meta { margin:0.3rem 0 0; font-size:0.82rem; color:var(--muted); }
  .stages { margin:0.6rem 0 0; font-size:0.9rem; }
${WATER_STATE_CSS}
  .tbl-wrap { overflow-x:auto; margin-top:0.5rem; }
  .tbl { border-collapse:collapse; font-size:0.88rem; width:100%; }
  .tbl th, .tbl td { border:1px solid var(--line); padding:0.35rem 0.55rem; text-align:left; vertical-align:top; }
  .tbl th { background:var(--card); }
  .tbl .num { white-space:nowrap; }
  .tbl .at { color:var(--muted); font-size:0.8rem; }
  .impacts { padding-left:1.2rem; }
  .impacts li { margin:0.35rem 0; }
  .note { font-size:0.85rem; color:var(--muted); margin:0.5rem 0 0; }
  .notes { font-size:0.88rem; padding-left:1.2rem; }
  .notes li { margin:0.3rem 0; }
  .safety { margin-top:1.4rem; font-size:0.85rem; color:var(--muted); border-top:1px solid var(--line); padding-top:0.8rem; }
${WQ_CSS}
</style>
</head>
<body>
${topbar(d.page, lang)}
<main id="main">
  <p class="crumbs"><a href="${href("/water")}">${T(lang, "Water Levels", "Niveles de agua")}</a> &rsaquo; ${esc(f.name)}</p>
  <h1>${esc(f.name)}</h1>
  <p class="lede">${esc(introText(d, lang))}</p>

  <section class="now ${st.cls}">
    <div class="now-head">
      <h2>${T(lang, "Current level", "Nivel actual")}</h2>
      <span class="gauge-badge" data-nosnippet>${esc(st.label)}</span>
    </div>
    <div data-nosnippet>
    <p class="now-stage">${g && g.stage != null ? `${esc(ft(g.stage))}<span class="u"> ft</span>` : "&ndash;"}</p>
    <p class="now-meta">${[
      ctx ? esc(ctx) : "",
      g?.validTime
        ? `${T(lang, "reading of", "lectura de")} ${dateStamp(g.validTime, lang)}`
        : g?.stage == null && lastRecorded(d)
          ? `${T(lang, "Last reading this site recorded:", "Última lectura que registró este sitio:")} ${esc(ft(lastRecorded(d).stage))} ft, ${dateStamp(lastRecorded(d).at, lang)}.`
          : ctx ? "" : T(lang, "Current reading unavailable.", "Lectura actual no disponible."),
    ].filter(Boolean).join(" &middot; ")}</p>
    </div>
    <p class="stages">${esc(stagesText(d, lang))}</p>
  </section>

  ${crestsSection}
  ${oldSection}
  ${retiredSection}
  ${impactsSection}
  ${warningsSection}
  ${dailySection}
  ${waterSamplesHtml(d.samples, lang, { years: true })}
  ${retiredSamplesHtml(d.retiredSamples, lang)}

  <h2>${T(lang, "About these numbers", "Sobre estas cifras")}</h2>
  <ul class="notes">
${notes(d, lang).map((n) => `    <li>${esc(n)}</li>`).join("\n")}
  </ul>
  <p class="safety">${T(lang, `In a flood emergency call 911. Never drive or walk into floodwater. The official source for this gauge is <a href="${nwpsGaugeUrl(d.lid)}">NOAA's gauge page</a>; active warnings appear on the <a href="/alerts">alerts page</a>.`, `En una emergencia por inundación llama al 911. Nunca conduzcas ni camines hacia el agua de inundación. La fuente oficial de este medidor es <a href="${nwpsGaugeUrl(d.lid)}">la página del medidor de NOAA</a>; los avisos activos aparecen en la <a href="/es/alerts">página de alertas</a>.`)}</p>
  <p class="intro"><a href="${href("/water")}">${T(lang, "All six gauges", "Los seis medidores")}</a></p>
</main>
${footer({ page: d.page, lang, source: T(lang, `Levels, flood stages and crests from the NOAA/NWS <a href="https://water.noaa.gov">National Water Prediction Service</a>; river flood warnings from the National Weather Service and, before 2026-11-12, the <a href="https://mesonet.agron.iastate.edu/">Iowa Environmental Mesonet</a>, Iowa State University.${[...(d.samples || []), ...(d.retiredSamples || [])].some((s) => s.visits) ? ` Water samples from the <a href="https://www.tceq.texas.gov/">Texas Commission on Environmental Quality</a>, via the <a href="https://www.waterqualitydata.us/">Water Quality Portal</a>.` : ""}`, `Niveles, etapas y crestas del <a href="https://water.noaa.gov">Servicio Nacional de Predicción de Agua</a> de NOAA/NWS; avisos anteriores del <a href="https://mesonet.agron.iastate.edu/">Iowa Environmental Mesonet</a>, Universidad Estatal de Iowa.${[...(d.samples || []), ...(d.retiredSamples || [])].some((s) => s.visits) ? ` Muestras de agua de la <a href="https://www.tceq.texas.gov/">Comisión de Calidad Ambiental de Texas</a>, vía el <a href="https://www.waterqualitydata.us/">Water Quality Portal</a>.` : ""}`) })}
</body>
</html>`;
}

// --- Markdown -----------------------------------------------------------------

export function gaugeMarkdown(d, lang) {
  const f = facts(d, lang);
  const g = d.gauge;
  const out = [`# ${f.name}`, "", `_${T(lang, "Flood history and current level", "Historial de inundaciones y nivel actual")}_`, "", introText(d, lang), ""];
  out.push(`## ${T(lang, "Current level", "Nivel actual")}`, "");
  if (g && g.stage != null) {
    const ctx = waterContext(g, lang);
    out.push(`- **${waterState(g, lang).label}** — ${ft(g.stage)} ft${ctx ? ` (${ctx})` : ""}${g.validTime ? `, ${T(lang, "reading of", "lectura de")} ${fmt(g.validTime, { dateStyle: "medium", timeStyle: "short" }, lang)} CT` : ""}`);
  } else if (lastRecorded(d)) {
    const l = lastRecorded(d);
    out.push(`- ${T(lang, "Reading not available right now. Last reading this site recorded:", "Lectura no disponible en este momento. Última lectura que registró este sitio:")} ${ft(l.stage)} ft, ${fmt(l.at, { dateStyle: "medium", timeStyle: "short" }, lang)} CT.`);
  } else {
    out.push(`- ${T(lang, "Current reading unavailable.", "Lectura actual no disponible.")}`);
  }
  out.push(`- ${stagesText(d, lang)}`, "");

  const crestRows = (list, compare, ranked = true) => {
    const usgs = list.some((c) => c.usgsFlow != null);
    const head = [...(ranked ? ["#"] : []), T(lang, "Crest", "Cresta"), T(lang, "Date", "Fecha"), ...(compare ? [T(lang, "Against today's flood stages", "Frente a las etapas de hoy")] : []), ...(d.noFlow ? [] : [T(lang, "NOAA flow (cfs)", "Caudal NOAA (pie³/s)")]), ...(usgs ? [T(lang, "USGS flow (cfs)", "Caudal USGS (pie³/s)")] : []), T(lang, "Status", "Estado")];
    return [
      `| ${head.join(" | ")} |`,
      `|${head.map(() => "---").join("|")}|`,
      ...list.map((c, i) => `| ${[...(ranked ? [i + 1] : []), `${ft(c.stage)} ft`, crestWhen(c.occurred, lang).text, ...(compare ? [crestVsStages(c.stage, f.th, lang) ?? "—"] : []), ...(d.noFlow ? [] : [cfs(c.flow, lang)]), ...(usgs ? [cfs(c.usgsFlow, lang)] : []), crestStatus(c.quality, lang)].join(" | ")} |`),
    ];
  };
  if (d.crests.length) {
    out.push(`## ${T(lang, "Highest recorded crests", "Crestas más altas registradas")}`, "", ...crestRows(d.crests, f.hasStages), "");
  } else {
    out.push(`## ${T(lang, "Recorded crests", "Crestas registradas")}`, "", T(lang, "NOAA lists no historic crests on the gauge's current datum.", "NOAA no registra crestas históricas con el datum actual del medidor."), "");
  }
  if (d.oldCrests.length) {
    out.push(`## ${T(lang, "Crests on an older gauge datum", "Crestas con un datum anterior")}`, "", T(lang, "Not comparable with today's readings or flood stages.", "No comparables con las lecturas ni las etapas de hoy."), "", ...crestRows(d.oldCrests, false, false), "");
  }
  if (d.retired) {
    const head = retiredHead(lang);
    out.push(`## ${retiredHeading(lang, d.retired)}`, "", retiredIntro(d.retired, lang), "", `| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...d.retired.peaks.map((p, i) => `| ${retiredCells(p, i, lang).join(" | ")} |`), "", T(lang, `Source: USGS annual peak flows for site ${d.retired.usgsId}: https://waterdata.usgs.gov/monitoring-location/USGS-${d.retired.usgsId}/`, `Fuente: caudales máximos anuales del USGS para el sitio ${d.retired.usgsId}: https://waterdata.usgs.gov/monitoring-location/USGS-${d.retired.usgsId}/`), "");
  }
  if (d.impacts.length) {
    out.push(`## ${T(lang, "What NOAA says happens at each level", "Lo que NOAA indica que ocurre en cada nivel")}`, "");
    if (lang === "es") out.push("_Las descripciones de impacto son de NOAA y se muestran en su idioma oficial (inglés)._", "");
    for (const i of d.impacts) out.push(`- **${ft(i.stage)} ft** — ${i.statement}`);
    out.push("");
  }
  out.push(`## ${T(lang, "River flood warnings for this gauge", "Avisos de inundación fluvial para este medidor")}`, "");
  if (d.warnings.length) {
    out.push(`| ${T(lang, "Issued", "Emitido")} | ${T(lang, "Until", "Hasta")} | ${T(lang, "NWS event", "Evento del NWS")} |`, "|---|---|---|");
    for (const w of d.warnings) out.push(`| ${ctDate(w.issued, lang)} | ${w.expires ? ctDate(w.expires, lang) : "—"} | ${warningId(w, lang)} |`);
  } else {
    out.push(T(lang, "The record holds no river flood warnings for this gauge.", "El registro no tiene avisos de inundación fluvial para este medidor."));
  }
  if (warningsText(d, lang)) out.push("", warningsText(d, lang), "");
  out.push(`## ${T(lang, "Daily readings recorded by this site", "Lecturas diarias registradas por este sitio")}`, "", dailyText(d, lang), "");
  if (d.daily.length) {
    out.push(`| ${T(lang, "Day", "Día")} | ${T(lang, "High", "Máximo")} | ${T(lang, "Low", "Mínimo")} | ${T(lang, "Highest category", "Categoría más alta")} | ${T(lang, "Readings", "Lecturas")} |`, "|---|---|---|---|---|");
    for (const r of d.daily) {
      out.push(`| ${dayText(r.day, lang)} | ${typeof r.max_stage === "number" ? `${ft(r.max_stage)} ft${r.max_at ? ` (${clockTime(r.max_at, lang)})` : ""}` : "—"} | ${typeof r.min_stage === "number" ? `${ft(r.min_stage)} ft` : "—"} | ${rankText(r.max_rank, f.hasStages, lang)} | ${r.readings} |`);
    }
    out.push("");
  }
  out.push(...waterSamplesMarkdown(d.samples, lang, { years: true }));
  out.push(...retiredSamplesMarkdown(d.retiredSamples, lang));
  out.push(`## ${T(lang, "About these numbers", "Sobre estas cifras")}`, "", ...notes(d, lang).map((n) => `- ${n}`), "");
  out.push(
    "---",
    `${T(lang, "In a flood emergency call 911. Never drive into floodwater.", "En una emergencia por inundación llama al 911. Nunca conduzcas hacia el agua de inundación.")} ${T(lang, "Official gauge", "Medidor oficial")}: ${nwpsGaugeUrl(d.lid)} · ${T(lang, "Data: NOAA/NWS National Water Prediction Service; past warnings from the Iowa Environmental Mesonet, Iowa State University.", "Datos: Servicio Nacional de Predicción de Agua de NOAA/NWS; avisos anteriores del Iowa Environmental Mesonet, Universidad Estatal de Iowa.")}${[...(d.samples || []), ...(d.retiredSamples || [])].some((s) => s.visits) ? ` ${T(lang, "Water samples: Texas Commission on Environmental Quality, via the Water Quality Portal.", "Muestras de agua: Comisión de Calidad Ambiental de Texas, vía el Water Quality Portal.")}` : ""} · [${T(lang, "All water levels", "Todos los niveles de agua")}](${SITE}${lang === "es" ? esPath("/water") : "/water"})`,
  );
  return out.join("\n");
}
