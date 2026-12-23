// What the site says when a feed has stopped, or when a gauge or a sensor has.
//
// Every feed keeps its last good copy when its source fails. Until the 2026-12-23
// audit the pages read that copy in the present tense for as long as the outage
// lasted: "All gauges are normal", "No incidents ... right now", "Nothing active
// in the Atlantic", "No burn ban", beside a clock time with no date (LIVE-15). A
// river gauge that had sent nothing for a week counted as normal, and action stage
// was called flood stage (UI-21). Expected text and limits are written by hand.
//
// Run: node scripts/test-old-data.mjs

import { createHarness, freezeClock } from "./lib/harness.mjs";
import { mcpCallTool } from "../src/mcp/server.js";
import { clockOrDate } from "../src/lib/format.js";

const failures = [];
const eq = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`); };
const has = (text, part, what) => { if (!text.includes(part)) failures.push(`${what}: missing ${JSON.stringify(part)}\n      in ${JSON.stringify(text.slice(0, 300))}`); };
const hasNot = (text, part, what) => { if (text.includes(part)) failures.push(`${what}: should not contain ${JSON.stringify(part)}`); };
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

const h = await createHarness();
const H0 = Date.now(); // the clock the fixtures belong to: Nov 10, 2026, 10:20 PM CT
const fixture = {};
for (const k of ["weather", "water", "traffic", "tropics", "burnban", "fishing", "news", "calendar"]) fixture[k] = await h.env.WEATHER.get(k, "json");
const put = (key, over) => h.env.WEATHER.put(key, JSON.stringify({ ...fixture[key], ...over }));
const iso = (ms) => new Date(ms).toISOString();
// The page's own text, without tags, styles or the shared header and footer.
const page = async (path) => {
  const html = await (await h.get(path, { headers: { accept: "text/html" } })).text();
  return html.slice(html.indexOf("<main"), html.indexOf("</main>")).replace(/<[^>]+>/g, " ").replace(/&middot;/g, "·").replace(/&deg;/g, "°").replace(/&amp;/g, "&").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1");
};
const raw = async (path) => (await h.get(path, { headers: { accept: "text/html" } })).text();
const md = async (path) => (await (await h.get(`${path}?format=md`)).text()).replace(/\s+/g, " ");
const tool = async (name) => (await mcpCallTool(name, {}, h.env)).content[0].text;

// --- an all-clear needs a recent reading -------------------------------------------
// Each feed a minute inside its limit still says it; a minute past, no page, no
// Markdown and no agent tool does, and each says since when.
const gaugesNow = (t) => fixture.water.gauges.map((g) => ({ ...g, validTime: iso(t - 60 * MIN) }));
const FEEDS = [
  { key: "water", limit: 2 * HOUR, over: () => ({ gauges: gaugesNow(H0) }), path: "/water", tool: "get_river_levels",
    clear: ["All gauges are normal", "Todos los medidores están normales"], hub: ["All normal", "Todo normal"],
    old: ["River levels have not been checked since", "Los niveles de los ríos no se han revisado desde el"], link: "https://www.harriscountyfws.org" },
  { key: "traffic", limit: HOUR, over: () => ({ incidents: [] }), path: "/traffic", tool: "get_traffic",
    clear: ["No incidents on Crosby-area roads", "Sin incidentes en los caminos del área de Crosby"], toolClear: "No monitored incidents",
    old: ["Traffic incidents have not been checked since", "Los incidentes de tráfico no se han revisado desde el"], link: "https://traffic.houstontranstar.org/layers/" },
  { key: "tropics", limit: 7 * HOUR, over: () => ({ storms: [], disturbances: [], otherBasins: [] }), path: "/tropics", tool: "get_tropical_outlook",
    clear: ["Nothing active in the Atlantic", "Nada activo en el Atlántico"], mdClear: ["No named storms and no areas under watch", "No hay tormentas con nombre ni zonas bajo vigilancia"], toolClear: "No active tropical systems",
    old: ["The tropical outlook has not been checked since", "La perspectiva tropical no se ha revisado desde el"], link: "https://www.nhc.noaa.gov" },
  { key: "burnban", limit: 24 * HOUR, over: () => ({ status: "No", startDate: null, statusSince: "2026-10-01T15:00:00.000Z", trackingSince: "2026-08-24T17:45:30.504Z" }), path: "/burn-ban", tool: "get_burn_ban",
    clear: ["No burn ban in Harris County", "Sin prohibición de quemas en el condado de Harris"], hub: ["Burn ban None", "Prohibición de quemas Ninguna"],
    old: ["The burn ban has not been checked since", "La prohibición de quemas no se ha revisado desde el"], link: "https://" },
];
const SINCE = { water: ["Nov 10, 2026, 8:19 PM CT", "10 nov 2026, 8:19 p.m. CT"], traffic: ["Nov 10, 2026, 9:19 PM CT", "10 nov 2026, 9:19 p.m. CT"], tropics: ["Nov 10, 2026, 3:19 PM CT", "10 nov 2026, 3:19 p.m. CT"], burnban: ["Nov 9, 2026, 10:19 PM CT", "9 nov 2026, 10:19 p.m. CT"] };
eq(clockOrDate(iso(H0), "en"), "10:20 PM", "the test's clock");
for (const f of FEEDS) {
  for (const [age, isOld] of [[f.limit - MIN, false], [f.limit + MIN, true]]) {
    await put(f.key, { ...f.over(), updated: iso(H0 - age) });
    const when = `${f.path}, ${Math.round(age / MIN)} minutes old`;
    const texts = [
      [await page(f.path), f.clear[0], 0], [await page(`/es${f.path}`), f.clear[1], 1],
      [await md(f.path), (f.mdClear ?? f.clear)[0], 0], [await md(`/es${f.path}`), (f.mdClear ?? f.clear)[1], 1],
      [await tool(f.tool), f.toolClear ?? f.clear[0], 0],
      ...(f.hub ? [[await page("/"), f.hub[0], 0], [await page("/es"), f.hub[1], 1]] : []),
    ];
    for (const [text, clear, es] of texts) {
      if (isOld) {
        hasNot(text, clear, when);
        has(text, `${f.old[es]} ${SINCE[f.key][es]}`, when);
      } else {
        has(text, clear, when);
        hasNot(text, f.old[es], when);
      }
    }
    const html = await raw(f.path);
    eq([html.includes('class="status status-ok"'), html.includes('class="status status-unknown"')], [!isOld, isOld], `${when}: the panel's colour`);
    if (isOld) { has(html, f.link, `${when}: where to look instead`); has(await tool(f.tool), f.link, `${when}: the tool says where to look`); }
  }
  await put(f.key, {});
}
await put("burnban", { status: "No", startDate: null, statusSince: "2026-10-01T15:00:00.000Z", trackingSince: "2026-08-24T17:45:30.504Z", updated: iso(H0 - 25 * HOUR) });
hasNot(await page("/burn-ban"), "No ban reported in this site's checks since", "/burn-ban: no history sentence that reads as current");

// Each of these tools says when its data was read: an agent repeats the text.
for (const [name, words] of [["get_alerts", "Checked Nov 10, 2026, 10:15 PM CT."], ["get_air_quality", "Read Nov 10, 2026, 10:15 PM CT."], ["get_burn_ban", "Checked Nov 10, 2026, 10:"], ["get_traffic", "Read Nov 10, 2026, 10:"], ["get_tropical_outlook", "Read Nov 10, 2026, "], ["get_river_levels", "read Nov 10, 2026, "], ["get_fishing", "read Nov 10, 2026, "]]) {
  if (name === "get_burn_ban") await put("burnban", { updated: iso(H0 - 5 * MIN), status: "No" });
  has(await tool(name), words, `${name}: when it was read`);
}

// --- a warning does not expire that way ------------------------------------------------
await put("burnban", { status: "Yes", startDate: "2026-11-01T12:00:00.000Z", updated: iso(H0 - 48 * HOUR) });
has(await page("/burn-ban"), "Burn ban in effect", "/burn-ban: a ban read two days ago is still shown as a ban");
has(await page("/burn-ban"), "Checked Nov 8, 2026, 10:20 PM CT", "/burn-ban: with the day it was read");
has(await page("/"), "Burn ban In effect", "/: the same");
await put("burnban", {});
const gauge = (lid, over) => fixture.water.gauges.map((g) => ({ ...g, validTime: iso(H0 - HOUR), ...(g.lid === lid ? over : {}) }));
await put("water", { updated: iso(H0 - 5 * HOUR), gauges: gauge("SHLT2", { stage: 15.2, category: "moderate", validTime: iso(H0 - 6 * HOUR) }) });
{
  const t = await page("/water");
  has(t, "Flooding at 1 gauge San Jacinto River near Sheldon: moderate flooding.", "/water: flooding read five hours ago is still flooding");
  has(t, "River levels have not been checked since Nov 10, 2026, 5:20 PM CT.", "/water: and the panel says how old that is");
  has(t, "Moderate flooding 15.2 ft", "/water: its card keeps the category");
}
await put("traffic", { updated: iso(H0 - 20 * HOUR), incidents: [{ location: "US-90 Eastbound At FM-2100", type: "Accident", status: "Verified", lanes: "" }] });
hasNot(await page("/traffic"), "US-90 Eastbound At FM-2100", "/traffic: yesterday's wreck is not listed as today's");
hasNot(await tool("get_traffic"), "US-90 Eastbound At FM-2100", "get_traffic: the same");
has(await page("/traffic"), "Traffic incidents have not been checked since Nov 10, 2026, 2:20 AM CT.", "/traffic: it says when it last read them");
await put("traffic", {});

// --- what the gauges say together ---------------------------------------------------------
const water = async (gauges) => { await put("water", { updated: iso(H0 - 5 * MIN), gauges }); return { en: await page("/water"), es: await page("/es/water"), hub: await page("/"), hubEs: await page("/es"), md: await md("/water"), tool: await tool("get_river_levels") }; };
{
  // Goose Creek as NWPS has sent it since 2026-12-15.
  const w = await water(gauge("GMKT2", { stage: null, flow: null, category: "obs_not_current", validTime: null }));
  for (const [k, t] of Object.entries({ "/water": w.en, "/water Markdown": w.md, get_river_levels: w.tool, "/": w.hub })) {
    hasNot(t, "All gauges are normal", `one silent gauge, ${k}`); hasNot(t, "All normal", `one silent gauge, ${k}`);
    has(t, "No flooding", `one silent gauge, ${k}`);
    has(t, "5 of the 6 gauges near Crosby are reporting, and none is at flood stage. Goose Creek near McNair is not reporting", `one silent gauge, ${k}`);
  }
  has(w.es, "Sin inundación 5 de los 6 medidores cerca de Crosby están reportando y ninguno está en etapa de inundación. Goose Creek cerca de McNair no está reportando.", "one silent gauge, /es/water");
  has(w.hubEs, "Goose Creek cerca de McNair no está reportando.", "one silent gauge, /es");
}
{
  // The same gauge on the day it stopped: NWPS still sent its last reading, nine hours old.
  const w = await water(gauge("GMKT2", { validTime: iso(H0 - 9 * HOUR) }));
  has(w.en, "Goose Creek near McNair is not reporting.", "a nine-hour-old reading is not a current one");
  has(w.en, "Goose Creek near McNair No recent reading 15.35 ft", "its card does not say Normal");
  has(w.en, "Read 1:20 PM CT", "its card says when it was read");
}
{
  const w = await water(fixture.water.gauges.map((g) => ({ ...g, stage: null, flow: null, category: "obs_not_current", validTime: null })));
  has(w.en, "No gauge near Crosby is reporting right now The Harris County Flood Warning System runs its own gauges and shows their levels now.", "every gauge silent, /water");
  has(w.es, "Ningún medidor cerca de Crosby está reportando en este momento El Harris County Flood Warning System tiene sus propios medidores y muestra sus niveles actuales.", "every gauge silent, /es/water");
  has(w.hub, "Water levels Unavailable No gauge near Crosby is reporting right now", "every gauge silent, /");
  has(w.tool, "No gauge near Crosby is reporting right now. Harris County runs its own gauges: https://www.harriscountyfws.org", "every gauge silent, get_river_levels");
}
{
  const w = await water(gauge("HCDT2", { stage: 50.6, category: "action" }));
  has(w.en, "High water, below flood stage At action stage: Cedar Bayou near Crosby.", "action stage, /water");
  has(w.es, "Agua alta, por debajo de la etapa de inundación En etapa de acción: Cedar Bayou cerca de Crosby.", "action stage, /es/water");
  has(w.hub, "Action stage Cedar Bayou near Crosby, below flood stage", "action stage, /");
  has(w.tool, "High water, below flood stage. At action stage: Cedar Bayou near Crosby.", "action stage, get_river_levels");
  for (const t of [w.en, w.tool]) hasNot(t, "at or above flood stage", "action stage is not flood stage");
}
{
  const w = await water(gauge("HCDT2", { stage: 53.6, category: "minor" }).map((g) => (g.lid === "SHLT2" ? { ...g, stage: 15.2, category: "moderate" } : g.lid === "HFFT2" ? { ...g, category: "action" } : g)));
  has(w.en, "Flooding at 2 gauges San Jacinto River near Sheldon: moderate flooding. Cedar Bayou near Crosby: minor flooding. At action stage: Luce Bayou near Huffman.", "two floods, the worst first");
  has(w.es, "Inundación en 2 medidores Río San Jacinto cerca de Sheldon: inundación moderada. Cedar Bayou cerca de Crosby: inundación menor.", "two floods, Spanish");
  has(w.hub, "Moderate flooding San Jacinto River near Sheldon and 1 more", "two floods, /");
  has(w.hubEs, "Inundación moderada Río San Jacinto cerca de Sheldon y 1 más", "two floods, /es: the gauge's Spanish name");
}
await put("water", {});

// --- a clock time is today's, any other gets its date -------------------------------------
eq([clockOrDate("2026-11-11T03:30:00Z", "en"), clockOrDate("2026-11-10T05:30:00Z", "en"), clockOrDate("2026-11-10T05:30:00Z", "es")], ["9:30 PM", "Nov 9, 2026, 11:30 PM", "9 nov 2026, 11:30 p.m."], "a clock time, and a dated one for yesterday");
await put("weather", { updated: iso(H0 - 48 * HOUR), alertsUpdated: iso(H0 - 48 * HOUR) });
has(await page("/weather"), "Updated Nov 8, 2026, 10:20 PM", "/weather: conditions from two days ago carry their date");
await put("weather", {});

// --- a silent oxygen sensor is not a station without one ------------------------------------
const stations = fixture.fishing.stations.map((s) => { const { do: _, ...rest } = s.params; return s.id === "300032095080501" ? { ...s, params: rest } : s; });
await put("fishing", { stations });
{
  const en = await page("/fishing");
  has(en, "FM 1960 bridge No oxygen reading", "/fishing: a station whose oxygen sensor is silent");
  has(en, "The oxygen sensor here is not reporting right now.", "/fishing: its note");
  has(en, "near Crosby Water level only", "/fishing: Cedar Bayou has no sensor");
  eq(en.split("This station has no water-quality sensor").length - 1, 3, "/fishing: three stations have no sensor");
  has(await page("/es/fishing"), "Sin lectura de oxígeno", "/es/fishing: the same");
  has(await tool("get_fishing"), "Lake Houston (FM 1960 bridge): No oxygen reading: ", "get_fishing: the same, with the readings it does send");
  has(await tool("get_fishing"), " CT", "get_fishing: each reading has its time");
  hasNot(en, "lowest on summer afternoons", "/fishing: oxygen is not lowest in the afternoon (UI-24)");
  has(en, "Near the surface it is lowest around sunrise and highest in the late afternoon.", "/fishing: when oxygen is lowest");
}
await put("fishing", {});

// --- nothing read is not nothing there --------------------------------------------------------
await h.env.WEATHER.put("news", JSON.stringify({ updated: null, items: [] }));
await h.env.WEATHER.put("calendar", JSON.stringify({ updated: null, events: [] }));
await put("weather", { hourly: [] });
{
  const e = console.error; console.error = () => {};
  const hub = await page("/");
  has(hub, "Headlines are not available right now.", "/: headlines never read");
  has(hub, "The school calendar is not available right now.", "/: calendar never read");
  hasNot(hub, "Rain chance", "/: no 0% rain chance without an hourly forecast");
  has(await page("/news"), "Headlines are not available right now.", "/news: the same");
  has(await page("/calendar"), "The school calendar is not available right now. See crosbyisd.org.", "/calendar: the same");
  await h.env.WEATHER.put("news", JSON.stringify({ updated: iso(H0), items: [] }));
  await h.env.WEATHER.put("calendar", JSON.stringify({ updated: iso(H0), events: [] }));
  has(await page("/"), "No headlines in the last few days.", "/: an empty list that was read");
  has(await page("/"), "The district has no upcoming events posted.", "/: an empty calendar that was read");
  console.error = e;
}
await put("news", {}); await put("calendar", {});

// --- /es/burn-ban: the wind in Spanish, NWS's alert name marked as English -----------------------
await put("weather", { hourly: fixture.weather.hourly.map((x) => ({ ...x, windSpeed: "20 to 30 mph" })), alerts: [{ event: "Red Flag Warning", headline: "Red Flag Warning", severity: "Severe", urgency: "Expected", status: "Actual", ends: iso(H0 + 6 * HOUR), expires: iso(H0 + 6 * HOUR), sent: iso(H0) }] });
{
  const es = await raw("/es/burn-ban");
  has(es, '<p class="fw-alert"><span lang="en">Red Flag Warning</span>. <a', "/es/burn-ban: the alert's name");
  has(es, "20 a 30 mph", "/es/burn-ban: the wind range");
  hasNot(es.slice(es.indexOf("<main")), "20 to 30 mph", "/es/burn-ban: no English range");
}

freezeClock(H0);
if (failures.length) {
  console.error(`\nOld-data checks failed (${failures.length}):`);
  for (const f of failures) console.error("  " + f);
  process.exit(1);
}
console.log("Old data OK — an all-clear needs a recent reading, a warning keeps its date, silent gauges and sensors are named, and nothing read is not nothing there.");
