// No page skips a heading level, on a quiet day or a busy one.
//
// A screen reader user moves through a page by its headings, and a jump from
// <h1> to <h3> reads as a missing section (axe's `heading-order`). The busy
// day matters: /alerts and /traffic render their cards' <h3> only while an
// alert or an incident is active, which is how both shipped with an <h1>
// followed by an <h3> that no quiet-day check could see (found 2026-12-16).
//
// Every page in PAGES, both languages, each heading in document order (those
// inside scripts and styles skipped): a heading may go at most one level deeper than the one
// before it, and the first heading inside <main> is the page's <h1>.

import { createHarness } from "./lib/harness.mjs";
import { PAGES } from "../src/registry.js";

const failures = [];

// What "things happening" looks like, with field names from the real payloads.
function busy(v) {
  const now = Date.parse(v.weather.updated);
  const iso = (h) => new Date(now + h * 3600e3).toISOString();
  v.weather.alerts = [{
    id: "urn:oid:2.49.0.1.840.0.headings", event: "Flash Flood Warning", severity: "Severe", urgency: "Immediate", certainty: "Likely",
    headline: "Flash Flood Warning issued November 10 at 9:58PM CST by NWS Houston/Galveston TX",
    description: "Heavy rain is falling over Crosby.", instruction: "Turn around, don't drown.",
    areaDesc: "Harris, TX", senderName: "NWS Houston/Galveston TX",
    sent: iso(-0.1), effective: iso(-0.1), onset: iso(-0.1), expires: iso(2), ends: iso(2),
    parameters: { VTEC: ["/O.NEW.KHGX.FF.W.0042.261111T0358Z-261111T0600Z/"] },
  }];
  v.traffic.incidents = [{ location: "US-90 Eastbound at FM-2100", type: "Accident", status: "Verified", lanes: "Right Lane" }];
  v.water.gauges[0].category = "moderate";
  v.water.gauges[0].stage = 56.1;
  v.tropics.storms = [{ id: "al142026", name: "Testa", classification: "HU", intensityKt: 90, pressureMb: 970, lat: 25.1, lon: -88.4, movementDeg: 330, lastUpdate: iso(-1), advisoryUrl: "https://www.nhc.noaa.gov/" }];
  v.tropics.disturbances = [{ area: "Central Tropical Atlantic", id: "AL95", chance48: 30, category48: "low", chance7: 60, category7: "medium" }];
}

// Each heading's level and position, in document order, skipping anything
// inside <script> or <style>. A scan, not a rewrite of the HTML.
function headings(html) {
  const out = [];
  let inside = null;
  for (const m of html.matchAll(/<(\/?)(script|style|h[1-6])\b[^>]*>/gi)) {
    const close = m[1] === "/", name = m[2].toLowerCase();
    if (inside) { if (close && name === inside) inside = null; continue; }
    if (close) continue;
    if (name === "script" || name === "style") inside = name;
    else out.push({ level: +name[1], at: m.index });
  }
  return out;
}
// The heading's markup as written, for the failure message.
const textAt = (html, at) => html.slice(at, at + 90).split(/\s+/).join(" ");

let checked = 0;
for (const [day, mutate] of [["quiet", undefined], ["busy", busy]]) {
  const h = await createHarness({ mutate });
  for (const p of PAGES) {
    for (const lang of ["en", "es"]) {
      const path = lang === "es" ? (p.path === "/" ? "/es" : `/es${p.path}`) : p.path;
      const res = await h.get(path, { headers: { accept: "text/html" } });
      if (res.status !== 200) { failures.push(`${day} ${path}: status ${res.status}`); continue; }
      const html = await res.text();
      checked++;
      const hs = headings(html);
      for (let i = 1; i < hs.length; i++) {
        if (hs[i].level > hs[i - 1].level + 1) {
          failures.push(`${day} ${path}: <h${hs[i - 1].level}> then <h${hs[i].level}> ("${textAt(html, hs[i].at)}")`);
          break;
        }
      }
      const first = hs.find((x) => x.at > html.indexOf("<main"));
      if (!first || first.level !== 1) failures.push(`${day} ${path}: the first heading in <main> is ${first ? `<h${first.level}>` : "missing"}, not <h1>`);
    }
  }
}

if (failures.length) {
  console.error(`Heading order failed:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log(`Headings OK: ${checked} page renders (quiet and busy, both languages), no level skipped, each <main> opens with its <h1>.`);
