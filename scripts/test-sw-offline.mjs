#!/usr/bin/env node
// Two-phase offline test for the service worker (/sw.js). Verifies that the SW
// precaches the storm-critical pages and serves them (plus a language-hub
// fallback for uncached paths) when the network is truly gone — the behavior
// that keeps the site answering during storm-time connectivity drops.
//
//   NODE_PATH=/opt/node22/lib/node_modules node scripts/test-sw-offline.mjs
//
// Why two phases with the dev server actually KILLED (not Playwright's
// setOffline): setOffline does NOT apply to SW-initiated fetches, so it can't
// exercise the offline path at all. This script boots `wrangler dev`, registers
// + precaches with it up (phase 1), then kills the server and navigates again
// (phase 2) against a persistent browser profile that keeps the registered SW.
//
// Vary gotcha (why this test exists): the content pages send `Vary: Accept`,
// and the Cache API respects Vary — a navigation's Accept header never equals
// the precache fetch's `*/*`, so every `caches.match` in the SW must pass
// `{ ignoreVary: true }` or all offline matches miss and collapse to the hub.
// If someone drops that flag, phase 2's per-page assertions fail here.
//
// Env overrides: PORT (default 8799), PW_CHROMIUM (default /opt/pw-browsers/chromium).
// Playwright is the global install (no devDependency); NODE_PATH must point at it.

import { createRequire } from "node:module";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadFixtures } from "./lib/harness.mjs";

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  ({ chromium } = require("/opt/node22/lib/node_modules/playwright"));
}

const PORT = process.env.PORT || "8799";
const BASE = `http://127.0.0.1:${PORT}`;
// The session image ships Chromium at /opt/pw-browsers; in CI, Playwright's own
// download is used (undefined = Playwright's default).
const CHROMIUM = process.env.PW_CHROMIUM || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const PRECACHE = ["/", "/alerts", "/es", "/es/alerts", "/manifest.json", "/favicon-32.png"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => { console.log(`  ✗ ${m}`); failures++; };

// LIVENESS probe. /robots.txt is static — no KV, no data dependency — so it
// answers "is the Worker up" and nothing else, which is the question being
// asked here.
//
// Worth keeping even though /api/health is a valid liveness signal again (it
// answers 200 whenever the Worker is answering, and no longer 503s over a stale
// local cache — a regression that once sat this script in its retry loop for
// the full 60s before declaring a perfectly healthy server dead). /robots.txt
// still reads no KV at all, so it stays the cheaper and narrower probe.
const LIVENESS_PATH = "/robots.txt";

async function waitForServer(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}${LIVENESS_PATH}`);
      if (r.ok) return true;
    } catch {}
    await sleep(500);
  }
  return false;
}
async function serverUp() {
  try { return (await fetch(`${BASE}${LIVENESS_PATH}`)).ok; } catch { return false; }
}

async function main() {
  const profile = mkdtempSync(join(tmpdir(), "sw-test-"));

  // Seed the local KV with the test fixtures, in a state directory of its own.
  // With an empty KV, `/` cold-warmed every feed from the live upstreams, so
  // one slow upstream timed out the networkidle wait below: "Browser tests"
  // failed on #349 for weather, not for the service worker (2026-12-15 audit,
  // CI-10). load*() judge freshness by shape, not age, so the fixtures serve.
  const state = mkdtempSync(join(tmpdir(), "sw-state-"));
  const fixtures = await loadFixtures();
  // An alert list read a moment ago, so the saved pages hold a real all-clear.
  fixtures.alerts = { updated: new Date().toISOString(), alerts: [] };
  const bulk = join(state, "kv.json");
  writeFileSync(bulk, JSON.stringify(Object.entries(fixtures).map(([key, v]) => ({ key, value: JSON.stringify(v) }))));
  execFileSync("npx", ["wrangler", "kv", "bulk", "put", bulk, "--binding", "WEATHER", "--local", "--persist-to", state], { stdio: "ignore" });

  // Boot wrangler dev in its own process group so we can kill the whole tree
  // (wrangler spawns workerd as a child).
  console.log(`Starting wrangler dev on :${PORT} ...`);
  const dev = spawn("npx", ["wrangler", "dev", "--port", PORT, "--local", "--ip", "127.0.0.1", "--persist-to", state], {
    stdio: "ignore",
    detached: true,
  });
  const killDev = () => { try { process.kill(-dev.pid, "SIGKILL"); } catch {} };

  let browser;
  try {
    if (!(await waitForServer(60000))) throw new Error("dev server never became ready");
    ok("dev server ready");
    const served = await (await fetch(`${BASE}/api/weather`)).json().catch(() => ({}));
    if (served.updated === fixtures.weather.updated) ok("the Worker reads the seeded fixtures, not the live upstreams");
    else bad(`the Worker is not reading the seeded fixtures (weather.updated ${served.updated}, fixture ${fixtures.weather.updated})`);

    // --- Phase 1: register + precache with the server UP ---
    console.log("Phase 1 — register SW and precache:");
    browser = await chromium.launchPersistentContext(profile, { executablePath: CHROMIUM });
    let page = await browser.newPage();
    await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
    const cached = await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      for (let i = 0; i < 50; i++) {
        const keys = await caches.keys();
        if (keys.length) {
          const c = await caches.open(keys[0]);
          const entries = await c.keys();
          if (entries.length >= 6) return entries.map((e) => new URL(e.url).pathname).sort();
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      return [];
    });
    const missing = PRECACHE.filter((p) => !cached.includes(p));
    if (missing.length === 0) ok(`precached all ${PRECACHE.length} storm-critical entries`);
    else bad(`precache missing: ${missing.join(", ")} (got ${JSON.stringify(cached)})`);
    await browser.close();
    browser = null;

    // --- Kill the server: a real network failure the SW cannot bypass ---
    console.log("Killing dev server ...");
    killDev();
    for (let i = 0; i < 20 && (await serverUp()); i++) await sleep(300);
    if (await serverUp()) throw new Error("dev server still up after kill");
    ok("dev server confirmed down");

    // --- Phase 2: navigate with the server GONE ---
    console.log("Phase 2 — navigate offline (server killed):");
    browser = await chromium.launchPersistentContext(profile, { executablePath: CHROMIUM });
    page = await browser.newPage();
    // A copy under a minute old may still come from the browser's own cache,
    // which is no older than the page says. Cleared, so the worker answers.
    await (await browser.newCDPSession(page)).send("Network.clearBrowserCache");
    // The saved copy says when it is from and hides what was true only then
    // (2026-12-23 audit, LIVE-11).
    const old = async (path, words) => {
      const note = await page.locator("main > .page-old:first-child").innerText().catch(() => "");
      const all = await page.locator(".status-ok, .all-clear, .hub-water.w-normal").evaluateAll((els) => els.map((e) => ({ text: e.textContent.trim().slice(0, 40), shown: e.offsetParent !== null })));
      const shown = all.filter((x) => x.shown);
      if (note.startsWith(words) && all.length && !shown.length) ok(`${path} says it is a saved copy, and hides its ${all.length} all-clear(s)`);
      else bad(`${path} offline: note "${note.slice(0, 80)}", all-clears on the page ${all.length}, still shown: ${JSON.stringify(shown)}`);
    };
    const title = async (path) => {
      await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
      return (await page.title()).trim();
    };
    // Precached pages serve their own cached copy (correct per-language title).
    if ((await title("/alerts")).includes("Weather Alerts")) ok("/alerts served its cached page"); else bad(`/alerts wrong: "${await page.title()}"`);
    await old("/alerts", "No internet connection. This page was saved ");
    if ((await title("/es/alerts")).includes("Alertas")) ok("/es/alerts served its cached Spanish page"); else bad(`/es/alerts wrong: "${await page.title()}"`);
    await old("/es/alerts", "Sin conexión a internet. Esta página se guardó el ");
    // What a notification opens, with the connection already gone.
    if ((await title("/alerts?now=1")).includes("Weather Alerts")) ok("/alerts?now=1 served the saved /alerts"); else bad(`/alerts?now=1 wrong: "${await page.title()}"`);
    // Uncached path falls back to the language hub, not a browser error. Match
    // the hub title positively — "News & Schools" is unique to the hub (the
    // real /water page title is "Crosby, TX Water Levels"; note the hub title
    // also contains the word "Water", so a "lacks water" check would misfire).
    const waterTitle = await title("/water");
    if (/News & Schools/.test(waterTitle)) ok(`uncached /water fell back to the hub ("${waterTitle}")`);
    else bad(`/water offline fallback wrong: "${waterTitle}"`);
    await old("/water, the hub's copy", "No internet connection. This page was saved ");
    // Spanish uncached path falls back to the Spanish hub.
    const esWater = await title("/es/water");
    if (/noticias y escuelas/.test(esWater)) ok(`uncached /es/water fell back to the Spanish hub ("${esWater}")`);
    else bad(`/es/water offline fallback wrong: "${esWater}"`);
    await browser.close();
    browser = null;
  } finally {
    if (browser) await browser.close().catch(() => {});
    killDev();
    rmSync(profile, { recursive: true, force: true });
    rmSync(state, { recursive: true, force: true });
  }

  console.log("");
  if (failures) { console.log(`FAIL — ${failures} check(s) failed`); process.exit(1); }
  console.log("PASS — service worker offline behavior verified");
}

main().catch((e) => { console.error("ERROR:", e.message); process.exit(1); });
