// A page that has gone old says so, and one that says it keeps itself current does.
//
// Two scripts run from the text that ships: RELOAD_SCRIPT, which the shared footer
// adds to every page with live numbers, and the service worker's offline copy.
// Until the 2026-12-23 audit /alerts said "This page checks again every 15
// minutes" and never did (LIVE-16), and with no connection the saved /alerts
// showed "No alerts for Crosby" from the day it was saved, unmarked (LIVE-11).
// scripts/test-sw-offline.mjs checks the same copy in a browser.
//
// Run: node scripts/test-old-page.mjs

import { createHash } from "node:crypto";
import { createHarness, freezeClock } from "./lib/harness.mjs";
import { PAGES } from "../src/registry.js";
import { esPath } from "../src/i18n.js";
import { RELOAD_SCRIPT } from "../src/assets/client-scripts.js";
import { SW_SCRIPT } from "../src/assets/sw-script.js";

const failures = [];
const eq = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`); };
const ok = (cond, what) => { if (!cond) failures.push(what); };

// --- which pages reload, and that their scripts may run ---------------------------
const h = await createHarness();
const H0 = Date.now(); // the clock the fixtures belong to
const WANT = { 5: ["/alerts"], 15: ["/", "/weather", "/hourly", "/radar", "/rain", "/water", "/water/cedar-bayou-crosby", "/water/san-jacinto-sheldon", "/water/lake-houston", "/water/east-fork-new-caney", "/water/luce-bayou-huffman", "/water/goose-creek-mcnair", "/fishing", "/tropics", "/air", "/uv", "/burn-ban", "/news", "/traffic", "/sports"] };
const hash = `'sha256-${createHash("sha256").update(RELOAD_SCRIPT).digest("base64")}'`;
for (const p of PAGES) {
  if (p.custom) continue;
  for (const path of [p.path, esPath(p.path)]) {
    const r = await h.get(path, { headers: { accept: "text/html" } });
    const html = await r.text();
    const minutes = html.match(/<script data-minutes="(\d+)"/)?.[1] ?? null;
    const want = Object.keys(WANT).find((m) => WANT[m].includes(p.path)) ?? null;
    eq(minutes, want, `${path}: reloads after`);
    if (want) ok(html.includes(`">${RELOAD_SCRIPT}</script>`) && r.headers.get("content-security-policy").includes(hash), `${path}: the script ships whole and its hash is in the policy`);
    if (/reloads itself|se recarga sola/.test(html.slice(html.indexOf("<main"))) && !["/about"].includes(p.path)) ok(want === "5" && /every 5 minutes|cada 5 minutos/.test(html), `${path}: says it reloads itself and does, as often as it says`);
  }
}

// --- the reload script, with a clock and a server made by hand ----------------------
const open = async ({ minutes = "15", answer = 200, lang = "en-US" } = {}) => {
  const did = { reloads: 0, asked: [], notes: [], classes: [] };
  const on = {};
  let every;
  const main = { firstChild: {}, insertBefore: (n) => did.notes.push(n.textContent) };
  const document = {
    currentScript: { dataset: { minutes, late: "Not refreshed. From {time}." } }, visibilityState: "visible",
    documentElement: { lang, classList: { add: (c) => did.classes.push(c) } },
    querySelector: (q) => (q === "main" ? main : did.notes.length ? {} : null),
    createElement: () => ({ setAttribute() {} }), addEventListener: (t, f) => { on[t] = f; },
  };
  const fetch = async (u, init) => { did.asked.push([u, init]); if (did.answer === "none") throw new TypeError("offline"); return new Response(null, { status: did.answer }); };
  did.answer = answer;
  new Function("document", "window", "location", "fetch", "setInterval", RELOAD_SCRIPT)(document, { addEventListener: (t, f) => { on[t] = f; } }, { reload: () => did.reloads++ }, fetch, (f) => { every = f; });
  const tick = async (event) => { (event ? on[event] : every)(); for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
  return { did, tick, document };
};
const T0 = Date.parse("2026-12-22T22:05:00Z"); // 4:05 PM CT
const later = (min) => freezeClock(T0 + min * 60000);
{
  later(0);
  const { did, tick } = await open();
  later(14); await tick();
  eq([did.reloads, did.asked.length], [0, 0], "14 minutes open: nothing yet");
  later(15); await tick();
  eq([did.reloads, did.asked], [1, [["/favicon-32.png", { method: "HEAD", cache: "no-store" }]]], "15 minutes: it asks whether the site answers, then reloads");
}
{
  later(0);
  const { did, tick, document } = await open({ minutes: "5" });
  document.visibilityState = "hidden";
  later(90); await tick();
  eq(did.reloads, 0, "a tab in the background waits");
  document.visibilityState = "visible";
  await tick("visibilitychange");
  eq(did.reloads, 1, "looked at again after 90 minutes, or a phone unlocked: it reloads at once");
}
{
  later(0);
  const { did, tick } = await open({ answer: "none" });
  later(16); await tick(); await tick();
  eq([did.reloads, did.notes, did.classes], [0, ["Not refreshed. From Dec 22, 4:05 PM CT."], ["is-old"]], "no connection: the page stays, marked once with its own time");
  did.answer = 200; later(17); await tick();
  eq(did.reloads, 1, "the connection is back: it reloads");
}
{
  later(0);
  const { did, tick } = await open({ answer: 503, lang: "es-MX" });
  later(16); await tick();
  eq([did.reloads, did.notes], [0, ["Not refreshed. From 22 dic, 4:05 p.m. CT."]], "the site answers with an error: the same, in the page's language");
}

// --- the service worker's saved copy ---------------------------------------------
{
  const page = (lang, name) => `<!DOCTYPE html>\n<html lang="${lang}"><head></head><body><main id="main"><div class="status status-ok">No alerts</div>${name}</main></body></html>`;
  const saved = { "/alerts": page("en", "the alerts page"), "/es/alerts": page("es-MX", "the Spanish alerts page"), "/": page("en", "the front page"), "/es": page("es-MX", "the Spanish front page") };
  const visit = async (path, date = "Wed, 14 Oct 2026 01:30:00 GMT") => {
    const listeners = {};
    let answer;
    const caches = {
      open: async () => ({ put() {} }),
      match: async (req, opts) => {
        const u = new URL(typeof req === "string" ? req : req.url, "https://crosbynews.com");
        const body = opts?.ignoreVary && (opts.ignoreSearch || !u.search) ? saved[u.pathname] : undefined;
        return body && new Response(body, { headers: { "content-type": "text/html; charset=utf-8", "content-encoding": "br", ...(date ? { date } : {}) } });
      },
    };
    new Function("self", "fetch", "caches", "location", SW_SCRIPT)({ addEventListener: (t, f) => { listeners[t] = f; }, clients: {} }, async () => { throw new TypeError("offline"); }, caches, { origin: "https://crosbynews.com" });
    listeners.fetch({ request: { method: "GET", mode: "navigate", url: `https://crosbynews.com${path}` }, respondWith: (p) => { answer = p; } });
    const r = await answer;
    return { html: await r.text(), encoding: r.headers.get("content-encoding"), type: r.headers.get("content-type") };
  };
  const EN = '<main id="main"><p class="page-old" role="status">No internet connection. This page was saved Oct 13, 2026, 8:30 PM CT, and no warning issued since then is on it. For warnings now, use a TV, a radio or NOAA Weather Radio.</p>';
  const ES = '<main id="main"><p class="page-old" role="status">Sin conexión a internet. Esta página se guardó el 13 oct 2026, 8:30 p.m. CT, y no muestra ningún aviso emitido desde entonces. Para saber qué hay vigente ahora, usa la televisión, la radio o NOAA Weather Radio.</p>';
  for (const [path, note, which] of [["/alerts", EN, "the alerts page"], ["/alerts?now=1", EN, "the alerts page"], ["/traffic", EN, "the front page"], ["/es/alerts", ES, "the Spanish alerts page"], ["/es/traffic", ES, "the Spanish front page"]]) {
    const { html, encoding, type } = await visit(path);
    ok(html.includes(`</div>${which}</main>`), `${path} offline: answered with ${which}`);
    ok(html.includes(note), `${path} offline: the note, first on the page, says when it was saved\n      got  ${html.slice(html.indexOf("<main"), html.indexOf("<main") + 330)}`);
    ok(/<html class="is-old" lang=/.test(html), `${path} offline: marked, so its all-clears are hidden`);
    eq([encoding, type], [null, "text/html; charset=utf-8"], `${path} offline: served as the decoded page it is`);
  }
  ok((await visit("/alerts", null)).html.includes("This page was saved earlier, and no warning"), "a copy with no date still says it is saved");
}
// The class hides every "nothing in effect" on a page: the green panels, the
// footer's line and the front page's green cards.
{
  freezeClock(H0);
  const css = (await (await h.get("/", { headers: { accept: "text/html" } })).text()).match(/\.is-old \.status-ok[^{]*\{[^}]*\}/)?.[0];
  eq(css, ".is-old .status-ok, .is-old .all-clear, .is-old .hub-water.w-normal, .is-old .hub-water.w-normal + .hub-water-detail { display:none; }", "the rule that hides them");
  const clears = async (path, needles) => { const html = await (await h.get(path, { headers: { accept: "text/html" } })).text(); for (const n of needles) ok(html.includes(n), `${path}: its all-clear carries a class the rule hides (${n})`); };
  await clears("/alerts", ['<div class="status status-ok"', '<span class="all-clear">No active weather alerts.</span>']);
  await clears("/water", ['<div class="status status-ok"']);
  await clears("/traffic", ['<div class="status status-ok"']);
  await clears("/tropics", ['<div class="status status-ok"']);
  await clears("/", ['<p class="hub-water w-normal"><span class="hub-water-badge">None</span></p>\n        <p class="hub-water-detail">No active weather alerts</p>', '<p class="hub-water w-normal"><span class="hub-water-badge">All normal</span></p>']);
}

if (failures.length) {
  console.error(`\nOld-page checks failed (${failures.length}):\n  ${failures.join("\n  ")}\n`);
  process.exit(1);
}
console.log("Old pages OK — live pages reload while open, a page without a connection says when it is from, and its all-clears are hidden.");
