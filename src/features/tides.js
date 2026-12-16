// Galveston Bay's tide at Morgans Point, for /fishing (issue #95).
//
// Crosby is inland, and the tidal river level that matters for its flooding is
// already measured at the San Jacinto gauge near Sheldon on /water. What the
// site lacked is the bay that Crosby anglers fish: when the tide turns and
// whether wind has pushed the water above or below the prediction. NOAA CO-OPS
// station 8770613, Morgans Point at Barbours Cut, is the nearest bay station,
// at the head of upper Galveston Bay. Its tide is small (about a foot between
// high and low), so the observed level beside the prediction is the useful
// number: on this bay wind often moves the water more than the tide does.
//
// Worker reachability to api.tidesandcurrents.noaa.gov was canary-verified from
// the deployed runtime on 2026-12-16 (200, 130–377 ms) before this shipped.

import { T } from "../i18n.js";
import { UPSTREAM_TIMEOUT_MS } from "../config.js";
import { esc, fmt, timeTag } from "../lib/format.js";

export const TIDES_KV_KEY = "tides";
export const TIDE_STATION = { id: "8770613", name: "Morgans Point, Barbours Cut" };
export const TIDE_STATION_PAGE = `https://tidesandcurrents.noaa.gov/stationhome.html?id=${TIDE_STATION.id}`;
const COOPS = (params) =>
  `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?station=${TIDE_STATION.id}&datum=MLLW&units=english&time_zone=gmt&format=json&application=crosbynews.com&${params}`;

// About every half hour: the observed level posts every 6 minutes, and the
// highs and lows are a fixed prediction. Three small requests and one write.
export const TIDES_MAX_AGE_MS = 30 * 60 * 1000;
export function tidesDue(cur, now = Date.now()) {
  if (!cur || !Array.isArray(cur.extremes)) return true;
  const t = Date.parse(cur.updated ?? "");
  return !Number.isFinite(t) || now - t > TIDES_MAX_AGE_MS;
}

// CO-OPS "YYYY-MM-DD HH:MM" in GMT → ISO, or null.
export const coopsTime = (s) => (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(String(s ?? "")) ? `${s.replace(" ", "T")}:00Z` : null);
const num = (v) => (v === "" || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

// The three CO-OPS answers → the stored snapshot. Throws when the highs and
// lows are missing, so the cron keeps the last good snapshot; the observed level
// and its prediction may be missing (the station can be down) and are then null.
export function parseTides(hilo, level, predicted, now = Date.now()) {
  const extremes = (hilo?.predictions ?? [])
    .map((p) => ({ at: coopsTime(p.t), ft: num(p.v), type: p.type === "H" ? "high" : p.type === "L" ? "low" : null }))
    .filter((p) => p.at && p.ft != null && p.type);
  if (!extremes.length) throw new Error(`CO-OPS ${TIDE_STATION.id}: no highs and lows${hilo?.error?.message ? ` (${hilo.error.message})` : ""}`);
  const row = (level?.data ?? [])[0];
  const observed = row && coopsTime(row.t) && num(row.v) != null ? { at: coopsTime(row.t), ft: num(row.v) } : null;
  const match = observed ? (predicted?.predictions ?? []).find((p) => coopsTime(p.t) === observed.at) : null;
  return {
    updated: new Date(now).toISOString(),
    station: TIDE_STATION.id,
    extremes,
    observed: observed ? { ...observed, predictedFt: match ? num(match.v) : null } : null,
  };
}

export async function fetchTides() {
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const get = async (params) => {
    const res = await fetch(COOPS(params), { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), headers: { "User-Agent": "crosbynews.com", Accept: "application/json" } });
    if (!res.ok) throw new Error(`CO-OPS ${TIDE_STATION.id} failed: ${res.status}`);
    return res.json();
  };
  const hilo = await get(`product=predictions&interval=hilo&begin_date=${day}&range=72`);
  const level = await get("product=water_level&date=latest").catch(() => null);
  const predicted = level ? await get("product=predictions&date=latest").catch(() => null) : null;
  return parseTides(hilo, level, predicted);
}

export async function loadTides(env) {
  let data = null;
  try {
    data = await env.WEATHER.get(TIDES_KV_KEY, "json");
  } catch (e) {
    console.error("KV tides parse failed:", e && e.stack);
  }
  if (!data || !Array.isArray(data.extremes)) {
    try {
      data = await fetchTides();
      await env.WEATHER.put(TIDES_KV_KEY, JSON.stringify(data));
    } catch (e) {
      console.error("tides cold fetch failed:", e && e.stack);
      data = { updated: null, extremes: [], observed: null };
    }
  }
  return data;
}

// The next four highs and lows from now. An observed level older than two
// hours is not shown as current.
export function tidesView(data, now = Date.now()) {
  const next = (data?.extremes ?? []).filter((e) => Date.parse(e.at) > now).slice(0, 4);
  const o = data?.observed;
  const observed = o && now - Date.parse(o.at) <= 2 * 3600e3 ? o : null;
  return { next, observed };
}

const ft2 = (v) => `${v.toFixed(1)} ft`;
const when = (iso, lang) => fmt(iso, { weekday: "long", hour: "numeric", minute: "2-digit" }, lang);

// "0.1 ft above the tide prediction", from the observed level and the
// prediction for the same six minutes.
export function departureText(o, lang) {
  if (!o || o.predictedFt == null) return "";
  const d = Math.round((o.ft - o.predictedFt) * 10) / 10;
  if (d === 0) return T(lang, "right at the tide prediction", "justo en lo que predice la marea");
  return d > 0
    ? T(lang, `${ft2(d)} above the tide prediction`, `${ft2(d)} por encima de lo que predice la marea`)
    : T(lang, `${ft2(-d)} below the tide prediction`, `${ft2(-d)} por debajo de lo que predice la marea`);
}
const typeWord = (t, lang) => (t === "high" ? T(lang, "High", "Pleamar") : T(lang, "Low", "Bajamar"));

export function tidesHtml(data, lang) {
  const v = tidesView(data);
  if (!v.next.length && !v.observed) {
    return `<section class="tides" aria-labelledby="tides-h">
    <h2 id="tides-h">${T(lang, "Galveston Bay tides at Morgans Point", "Mareas de la bahía de Galveston en Morgans Point")}</h2>
    <p class="none">${T(lang, `The tide data is not available right now. NOAA publishes it on <a href="${TIDE_STATION_PAGE}">tidesandcurrents.noaa.gov</a>.`, `Los datos de marea no están disponibles en este momento. NOAA los publica en <a href="${TIDE_STATION_PAGE}">tidesandcurrents.noaa.gov</a>.`)}</p>
  </section>`;
  }
  const o = v.observed;
  const dep = departureText(o, lang);
  return `<section class="tides" aria-labelledby="tides-h">
    <h2 id="tides-h">${T(lang, "Galveston Bay tides at Morgans Point", "Mareas de la bahía de Galveston en Morgans Point")}</h2>
    <div data-nosnippet>
    ${o ? `<p class="tide-now">${T(lang, "Water level", "Nivel del agua")} <strong>${esc(ft2(o.ft))}</strong> ${T(lang, "at", "a las")} ${timeTag(o.at, fmt(o.at, { hour: "numeric", minute: "2-digit" }, lang))}${dep ? `, ${esc(dep)}` : ""}.</p>` : ""}
    ${
      v.next.length
        ? `<ul class="tide-list">
${v.next.map((e) => `      <li><strong>${typeWord(e.type, lang)}</strong> ${esc(ft2(e.ft))}, ${timeTag(e.at, when(e.at, lang))}</li>`).join("\n")}
    </ul>`
        : ""
    }
    </div>
    <p class="note">${T(
      lang,
      `NOAA station ${TIDE_STATION.id}, Morgans Point at Barbours Cut, where the Houston Ship Channel meets upper Galveston Bay. Heights are above mean lower low water. The tide here is small, about a foot between high and low, and wind often moves the bay more than the tide does, so the level now is set beside what the tide alone would give. <a href="${TIDE_STATION_PAGE}">The station on NOAA's site</a>`,
      `Estación ${TIDE_STATION.id} de NOAA, Morgans Point en Barbours Cut, donde el Canal de Navegación de Houston llega a la parte alta de la bahía de Galveston. Las alturas son sobre la bajamar media inferior. La marea aquí es pequeña, de alrededor de un pie entre pleamar y bajamar, y el viento a menudo mueve la bahía más que la marea, así que el nivel actual se compara con lo que daría la marea sola. <a href="${TIDE_STATION_PAGE}">La estación en el sitio de NOAA</a>`,
    )}</p>
  </section>`;
}

export function tidesMarkdown(data, lang) {
  const v = tidesView(data);
  const out = [`## ${T(lang, "Galveston Bay tides at Morgans Point", "Mareas de la bahía de Galveston en Morgans Point")}`, ""];
  if (!v.next.length && !v.observed) {
    out.push(T(lang, `The tide data is not available right now: ${TIDE_STATION_PAGE}`, `Los datos de marea no están disponibles en este momento: ${TIDE_STATION_PAGE}`), "");
    return out;
  }
  const o = v.observed;
  if (o) {
    const dep = departureText(o, lang);
    out.push(`${T(lang, "Water level", "Nivel del agua")} **${ft2(o.ft)}** ${T(lang, "at", "a las")} ${fmt(o.at, { hour: "numeric", minute: "2-digit" }, lang)} CT${dep ? `, ${dep}` : ""}.`, "");
  }
  for (const e of v.next) out.push(`- **${typeWord(e.type, lang)}** ${ft2(e.ft)}, ${when(e.at, lang)} CT`);
  out.push("", `_${T(lang, `NOAA station ${TIDE_STATION.id}, Morgans Point at Barbours Cut. Heights above mean lower low water. The tide here is about a foot; wind often moves the bay more.`, `Estación ${TIDE_STATION.id} de NOAA, Morgans Point en Barbours Cut. Alturas sobre la bajamar media inferior. La marea aquí es de alrededor de un pie; el viento a menudo mueve más la bahía.`)} ${TIDE_STATION_PAGE}_`, "");
  return out;
}
