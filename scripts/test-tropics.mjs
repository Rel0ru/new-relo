// Pin the tropical outlook's refresh cadence and the publish date the page,
// its Markdown and the MCP tool print, at fixed clocks on both sides of NHC's
// routine-outlook season (May 15 – Nov 30, Central time).
//
// Before 2026-12-01 the cron refreshed daily from December through May, so
// the green panel's "checks again about every hour" was false for half the
// year, May 15–31 was polled as off-season, and nothing said when NHC
// published the outlook the page described.
//
// Run: node scripts/test-tropics.mjs

import { createHarness, freezeClock } from "./lib/harness.mjs";
import { fetchTropics, stormMovement, tropicsDue, inRoutineOutlookSeason, TROPICS_MAX_AGE_MS } from "../src/features/tropics.js";
import { mcpCallTool } from "../src/mcp/server.js";

let failures = 0;
function check(label, ok, detail = "") {
  if (!ok) failures++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok && detail) console.log(`          ${String(detail).slice(0, 600)}`);
}
const at = (iso) => Date.parse(iso);

console.log("\nTropics cadence and outlook date:\n");

// --- the cron's refresh decision -------------------------------------------

check("max age is one hour", TROPICS_MAX_AGE_MS === 3600000, TROPICS_MAX_AGE_MS);
check("no entry → due", tropicsDue(null, at("2026-12-01T18:00:00Z")) === true);
check("entry without a storms array → due", tropicsDue({ updated: "2026-12-01T17:30:00Z" }, at("2026-12-01T18:00:00Z")) === true);
check("unparseable updated → due", tropicsDue({ storms: [], updated: "nope" }, at("2026-12-01T18:00:00Z")) === true);
for (const [label, now] of [
  ["Dec 1 (off-season)", "2026-12-01T18:00:00Z"],
  ["May 16 (routine season, before June)", "2027-05-16T18:00:00Z"],
  ["Aug 20 (peak season)", "2027-08-20T18:00:00Z"],
]) {
  const n = at(now);
  check(`${label}: 59 minutes old → not due`, tropicsDue({ storms: [], updated: new Date(n - 59 * 60000).toISOString() }, n) === false);
  check(`${label}: 61 minutes old → due`, tropicsDue({ storms: [], updated: new Date(n - 61 * 60000).toISOString() }, n) === true);
}

// --- the season boundary, by the Central-time date -------------------------

check("Nov 30 11:30 PM CST (Dec 1 05:30 UTC) is in season", inRoutineOutlookSeason(new Date("2026-12-01T05:30:00Z")) === true);
check("Dec 1 12:30 AM CST (06:30 UTC) is off-season", inRoutineOutlookSeason(new Date("2026-12-01T06:30:00Z")) === false);
check("May 14 11:30 PM CDT (May 15 04:30 UTC) is off-season", inRoutineOutlookSeason(new Date("2027-05-15T04:30:00Z")) === false);
check("May 15 12:30 AM CDT (05:30 UTC) is in season", inRoutineOutlookSeason(new Date("2027-05-15T05:30:00Z")) === true);

// --- what the page, the Markdown and the MCP tool say -----------------------

const quiet = { updated: "2026-12-01T17:55:00.000Z", storms: [], otherBasins: [], disturbances: [], outlookIssued: "2026-11-30T11:14:48.000Z" };
const h = await createHarness({ mutate: (v) => { v.tropics = quiet; } });

async function text(path, init) {
  const r = await h.get(path, init);
  return { status: r.status, body: await r.text() };
}

// Off-season: Dec 1, noon CST.
freezeClock(at("2026-12-01T18:00:00Z"));
{
  const en = await text("/tropics", { headers: { accept: "text/html" } });
  check("/tropics 200", en.status === 200, en.status);
  check(
    "/tropics prints the publish time as a <time>",
    en.body.includes(`The National Hurricane Center&#39;s latest Atlantic outlook was published <time datetime="2026-11-30T11:14:48.000Z">Nov 30, 2026, 5:14 AM CT</time>.`) ||
      en.body.includes(`The National Hurricane Center's latest Atlantic outlook was published <time datetime="2026-11-30T11:14:48.000Z">Nov 30, 2026, 5:14 AM CT</time>.`),
    en.body.match(/<p class="basin-note">[^]*?<\/p>/)?.[0]
  );
  check(
    "/tropics says off-season outlooks can be weeks old",
    en.body.includes("From December 1 to May 14 the National Hurricane Center issues no routine Atlantic outlook, only a special one when a disturbance needs it, so the latest can be weeks old."),
  );
  check("/tropics still says the outlook is read about every hour", en.body.includes("The outlook is read again about every hour."));

  const es = await text("/es/tropics", { headers: { accept: "text/html" } });
  check(
    "/es/tropics prints the publish time as a <time>",
    es.body.includes(`La perspectiva del Atlántico más reciente del Centro Nacional de Huracanes se publicó el <time datetime="2026-11-30T11:14:48.000Z">30 nov 2026, 5:14 a.m. CT</time>.`),
    es.body.match(/<p class="basin-note">[^]*?<\/p>/)?.[0]
  );
  check(
    "/es/tropics off-season sentence",
    es.body.includes("Del 1 de diciembre al 14 de mayo el Centro Nacional de Huracanes no emite perspectivas rutinarias del Atlántico, solo especiales cuando alguna perturbación lo amerita, así que la más reciente puede tener semanas."),
  );

  const md = await text("/tropics?format=md");
  check(
    "/tropics Markdown prints the publish time",
    md.body.includes("_The National Hurricane Center's latest Atlantic outlook was published Nov 30, 2026, 5:14 AM CT. From December 1 to May 14 the National Hurricane Center issues no routine Atlantic outlook, only a special one when a disturbance needs it, so the latest can be weeks old._"),
    md.body
  );

  const r = await mcpCallTool("get_tropical_outlook", {}, h.env);
  const t = r?.content?.[0]?.text ?? "";
  check(
    "get_tropical_outlook names the publish time",
    t.includes("NHC published this outlook Nov 30, 2026, 5:14 AM CT (2026-11-30T11:14:48.000Z). NHC issues no routine Atlantic outlook from December 1 to May 14, only a special one when a disturbance needs it, so the latest can be weeks old."),
    t
  );
  check("get_tropical_outlook says no 'all clear'", !/all.clear/i.test(t), t);
  check("get_tropical_outlook quiet text", t.startsWith("No active tropical systems in the Atlantic basin and no areas under watch for development."), t);
}

// In season: Aug 20, noon CDT. No off-season sentence.
freezeClock(at("2027-08-20T17:00:00Z"));
await h.env.WEATHER.put("tropics", JSON.stringify({ ...(await h.env.WEATHER.get("tropics", "json")), updated: "2027-08-20T16:30:00.000Z" }));
{
  const en = await text("/tropics", { headers: { accept: "text/html" } });
  check("in season: publish time still printed", en.body.includes(`<time datetime="2026-11-30T11:14:48.000Z">Nov 30, 2026, 5:14 AM CT</time>.`));
  check("in season: no off-season sentence", !en.body.includes("From December 1 to May 14"));
  const r = await mcpCallTool("get_tropical_outlook", {}, h.env);
  const t = r?.content?.[0]?.text ?? "";
  check("in season: MCP text has no off-season sentence", t.endsWith("NHC published this outlook Nov 30, 2026, 5:14 AM CT (2026-11-30T11:14:48.000Z).\n\nRead Aug 20, 2027, 11:30 AM CT."), t);
}

// Storm surge. NHC's risk maps put water on Crosby's river side, so no page may
// say surge cannot reach here, as four did until the 2026-12-23 audit (UI-17).
{
  const link = 'href="https://www.nhc.noaa.gov/nationalsurge/"';
  for (const [path, words] of [
    ["/tropics", "Storm surge does not reach the town itself, but it can come up the San Jacinto River."],
    ["/es/tropics", "La marejada ciclónica no llega al pueblo, pero puede subir por el río San Jacinto."],
    ["/emergency", "Homes near the San Jacinto River can get storm surge in a strong hurricane"],
    ["/es/emergency", "A las casas cerca del río San Jacinto les puede llegar marejada en un huracán fuerte"],
  ]) {
    const { body } = await text(path, { headers: { accept: "text/html" } });
    check(`${path} says surge can come up the river, and links NHC's maps`, body.includes(words) && body.includes(link), words);
    const md = (await text(`${path}?format=md`)).body;
    check(`${path} Markdown too`, md.includes(words) && md.includes("](https://www.nhc.noaa.gov/nationalsurge/)"), words);
    check(`${path} never says surge cannot reach Crosby`, !/surge does not reach (this far|it\b)|not surge|marejada( ciclónica)? no llega(\.| hasta)|35 (miles|millas)/i.test(body + md));
  }
  // Which roads near Crosby are official evacuation routes, from TxDOT's and H-GAC's
  // maps and data read 2026-12-23: I-10 and SH 146, and not US-90 west of Liberty.
  for (const [path, words, href] of [
    ["/emergency", "The official evacuation routes nearest Crosby are I-10 and Highway 146, which runs north through Dayton. US-90 through Crosby is not one.", 'href="https://www.txdot.gov/safety/severe-weather/hurricane-preparation.html"'],
    ["/es/emergency", "Las rutas oficiales de evacuación más cercanas a Crosby son la I-10 y la carretera 146, que va al norte por Dayton. La US-90 a su paso por Crosby no lo es.", 'href="https://www.txdot.gov/es/safety/severe-weather/hurricane-preparation.html"'],
  ]) {
    const { body } = await text(path, { headers: { accept: "text/html" } });
    check(`${path} names the official evacuation routes and links TxDOT's map`, body.includes(words) && body.includes(href), words);
    check(`${path} Markdown too`, (await text(`${path}?format=md`)).body.includes(words));
  }
  const t = (await mcpCallTool("get_tropical_outlook", {}, h.env))?.content?.[0]?.text ?? "";
  check("get_tropical_outlook says it too", t.includes("Storm surge does not reach the town but can come up the San Jacinto River on its west side: https://www.nhc.noaa.gov/nationalsurge/"), t);
}

// --- a storm that is not moving, and one that has not formed --------------------
// NHC's own CurrentStorms.json entries: Melissa on 2025-10-24 (its advisory said
// STATIONARY), Emilia on 2024-08-05 (its advisory said S at 2 mph) and Potential
// Tropical Cyclone One on 2024-06-17, in the Gulf two days before it became Alberto.
// The page said "Moving N", "Moving S" and "PC One" (2026-12-23 audit, DATA-14).
// Emilia was in the Pacific; its id is an Atlantic one here so the page lists it.
{
  const nhc = [
    { id: "al132025", name: "Melissa", classification: "TS", intensity: "40", pressure: "1001", latitudeNumeric: 16, longitudeNumeric: -75.5, movementDir: null, movementSpeed: null, lastUpdate: "2025-10-24T09:00:00.000Z" },
    { id: "al052024", name: "Emilia", classification: "TS", intensity: "45", pressure: "1001", latitudeNumeric: 13.6, longitudeNumeric: -114.0, movementDir: 180, movementSpeed: 0, lastUpdate: "2024-08-05T21:00:00.000Z" },
    { id: "al012024", name: "One", classification: "PC", intensity: "35", pressure: null, latitudeNumeric: 20.3, longitudeNumeric: -93.2, movementDir: 345, movementSpeed: 7, lastUpdate: "2024-06-17T21:00:00.000Z" },
  ];
  const offline = globalThis.fetch;
  const err = console.error;
  console.error = () => {};
  globalThis.fetch = async (u) => {
    if (new URL(typeof u === "string" ? u : u.url).pathname.endsWith("/CurrentStorms.json")) return Response.json({ activeStorms: nhc });
    return new Response("<rss><channel><item><description><![CDATA[Tropical Weather Outlook<br />NWS National Hurricane Center Miami FL<br /><br />Tropical cyclone formation is not expected during the next 7 days.]]></description></item></channel></rss>");
  };
  const got = await fetchTropics().finally(() => { globalThis.fetch = offline; console.error = err; });
  const before = await h.env.WEATHER.get("tropics");
  h.kv.store.set("tropics", JSON.stringify(got));
  const plain = async (path) => {
    const { body } = await text(path, { headers: { accept: "text/html" } });
    return body.slice(body.indexOf("<main"), body.indexOf("</main>")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  };
  const en = await plain("/tropics");
  const es = await plain("/es/tropics");
  check("a stationary storm is barely moving, never N", en.includes("Tropical Storm Melissa Max sustained winds 45 mph Central pressure 1001 mb Position 16.0°N, 75.5°W Movement Barely moving"), en.slice(en.indexOf("Melissa"), en.indexOf("Melissa") + 200));
  check("so is one NHC gives a direction and no speed", en.includes("13.6°N, 114.0°W Movement Barely moving"));
  check("a potential tropical cyclone is named, with its speed", en.includes("Potential Tropical Cyclone One Max sustained winds 40 mph Position 20.3°N, 93.2°W Movement NNW at 7 mph"), en.slice(en.indexOf("Cyclone One") - 40, en.indexOf("Cyclone One") + 200));
  check("no pressure is not 0 mb", !/\b0 mb/.test(en + es));
  check("the same in Spanish, longitude west as O", es.includes("Potencial ciclón tropical One Vientos máximos sostenidos 40 mph Posición 20.3°N, 93.2°O Movimiento NNO a 7 mph") && es.includes("Movimiento Casi no se mueve"), es.slice(es.indexOf("tropical One") - 40, es.indexOf("tropical One") + 200));
  const md = (await text("/tropics?format=md")).body;
  check("the Markdown too", md.includes("- Movement: Barely moving") && md.includes("- Movement: NNW at 7 mph") && md.includes("## Potential Tropical Cyclone One"));
  const t = (await mcpCallTool("get_tropical_outlook", {}, h.env)).content[0].text;
  check("get_tropical_outlook too", t.includes("Tropical Storm Melissa — 45 mph winds, 1001 mb, near 16°N 75.5°W, barely moving") && t.includes("Potential Tropical Cyclone One — 40 mph winds, near 20.3°N 93.2°W, moving NNW at 7 mph"), t);
  const api = JSON.parse((await text("/api/tropics")).body).storms;
  check("/api/tropics: no direction for a storm at 0 mph", JSON.stringify(api.map((s) => [s.movementDirection, s.movementMph, s.pressureMb])) === JSON.stringify([[null, 0, 1001], [null, 0, 1001], ["NNW", 7, null]]), JSON.stringify(api));
  check("an entry stored before the speed was kept still shows its direction", stormMovement({ movementDeg: 315 }, "en") === "NW" && stormMovement({ movementDeg: null }, "en") === "");
  h.kv.store.set("tropics", before);
}

// No publish time (an entry written before the field existed): no sentence about it.
{
  delete quiet.outlookIssued;
  h.kv.store.set("tropics", JSON.stringify(quiet));
  const en = await text("/tropics", { headers: { accept: "text/html" } });
  check("no outlookIssued → no publish sentence", !en.body.includes("latest Atlantic outlook was published"));
}

// --- the real cron asks NHC only when the entry is over an hour old ---------
// Every upstream fails here (each refresh has its own try/catch), so the only
// observable is which hosts the tick tried.
{
  const { pathToFileURL } = await import("node:url");
  const { scheduled } = await import(pathToFileURL(new URL("../src/cron.js", import.meta.url).pathname).href);
  const tick = async (ageMin, nowIso) => {
    const n = at(nowIso);
    freezeClock(n);
    h.kv.store.set("tropics", JSON.stringify({ ...quiet, updated: new Date(n - ageMin * 60000).toISOString() }));
    const asked = [];
    globalThis.fetch = async (u) => {
      asked.push(typeof u === "string" ? u : u.url);
      throw new Error("offline");
    };
    const err = console.error;
    console.error = () => {};
    try {
      await scheduled({}, h.env, h.ctx);
    } finally {
      console.error = err;
    }
    return asked.some((u) => new URL(u).hostname === "www.nhc.noaa.gov");
  };
  check("cron, Dec 1, entry 2 hours old → asks NHC", (await tick(120, "2026-12-01T18:00:00Z")) === true);
  check("cron, Dec 1, entry 30 minutes old → does not ask NHC", (await tick(30, "2026-12-01T18:00:00Z")) === false);
  check("cron, May 16, entry 2 hours old → asks NHC", (await tick(120, "2027-05-16T18:00:00Z")) === true);
}

console.log(failures ? `\n${failures} FAILED\n` : "\nAll passed.\n");
process.exit(failures ? 1 : 0);
