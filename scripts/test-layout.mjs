#!/usr/bin/env node
// Layout in a real browser: every page in both languages, rendered by the
// Worker against the test fixtures and loaded into Chromium.
//
// - At 1280 px the desktop nav links sit 16 px apart (the nav's 1rem gap).
//   Until 2026-11-30 Chromium's ::details-content box swallowed the gap and the
//   links were 4 px apart, a word space, so the bar read as one run of words.
// - At 320 px (WCAG 1.4.10 Reflow's width) no page scrolls sideways, and
//   every box that scrolls sideways takes focus and has a name (WCAG 2.1.1).
// - At 320 and 375 px the weather tab row shows the current page's tab.
// - The same at 320 px with real warnings in effect, traffic incidents and
//   rivers in flood: until 2026-12-23 /alerts scrolled sideways exactly when it
//   had something to say (audit, UI-20), because no test page ever had an alert.
//
//   node scripts/test-layout.mjs
//
// Needs Playwright and Chromium: the global install in a Claude Code session,
// or PW_CHROMIUM pointing at a browser. Network is off; images do not load.
//
// Every page is laid out twice at 320 px: in the browser's own sans-serif
// and in DejaVu Sans, a wide font common on Linux and Android. A session's
// Chromium falls back to Inter, CI's to DejaVu; /es/burn-ban's checklist
// links overflowed in the second and not the first (2026-11-30).

import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { createHarness } from "./lib/harness.mjs";
import { PAGES } from "../src/registry.js";
import { esPath } from "../src/i18n.js";

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  ({ chromium } = require("/opt/node22/lib/node_modules/playwright"));
}

const h = await createHarness();
const NWS = JSON.parse(readFileSync(new URL("./fixtures/nws/alerts.json", import.meta.url), "utf8"));
const storm = await createHarness({ mutate: (v) => {
  const t = Date.parse(v.weather.updated);
  const iso = (min) => new Date(t + min * 60000).toISOString();
  v.weather.alerts = ["tornadoWarning", "tornadoWatch", "thunderstormWarning", "flashFloodWarning", "floodWarning", "freezeWarning", "statement"].map((k) => ({ ...NWS[k], sent: iso(-5), onset: iso(k === "freezeWarning" ? 240 : -5), ends: iso(600), expires: iso(600) }));
  v.traffic.incidents = [
    { location: "FM-2100 Northbound At US-90", type: "High Water", status: "Verified at 3:10 PM", lanes: "All Mainlanes" },
    { location: "IH-10 East Eastbound At Crosby Lynchburg Rd", type: "Accident, Heavy Truck", status: "Verified at 3:41 PM", lanes: "2 Mainlane(s), Right Shoulder" },
  ];
  v.water.gauges.forEach((g, i) => Object.assign(g, { category: ["minor", "major", "moderate", "action"][i % 4], stage: 54.12 }));
  v.burnban.status = "Yes";
} });
const STORM_PAGES = ["/", "/weather", "/alerts", "/water", "/traffic", "/burn-ban"];
const failures = [];
const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
const page = await browser.newPage();
await page.route("**/*", (r) => (r.request().url().startsWith("https://crosbynews.com/") && r.request().resourceType() === "document" ? r.continue() : r.abort()));

const FONTS = (html) => [["default font", html], ["DejaVu Sans", html.replace("</head>", "<style>*{font-family:'DejaVu Sans',sans-serif !important}</style></head>")]];
const sideways = () => {
  const w = document.documentElement.scrollWidth;
  if (w <= 320) return null;
  const wide = [...document.querySelectorAll("main *")]
    .filter((e) => e.getBoundingClientRect().right > 321 && !e.closest(".tbl-wrap, .hourly, pre"))
    .slice(0, 3)
    .map((e) => `${e.tagName.toLowerCase()}${e.className ? "." + String(e.className).split(" ")[0] : ""}`);
  return { w, wide };
};
for (const path of STORM_PAGES.flatMap((p) => [p, esPath(p)])) {
  const html = await (await storm.get(path, { headers: { accept: "text/html" } })).text();
  for (const [font, doc] of FONTS(html)) {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.setContent(doc, { waitUntil: "domcontentloaded" });
    const over = await page.evaluate(sideways);
    if (over) failures.push(`${path} in a storm (${font}): scrolls sideways at 320 px (scrollWidth ${over.w}; ${over.wide.join(", ")})`);
  }
}

let pages = 0;
for (const p of PAGES) {
  for (const lang of ["en", "es"]) {
    const path = lang === "es" ? esPath(p.path) : p.path;
    const html = await (await h.get(path, { headers: { accept: "text/html" } })).text();
    pages++;

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.setContent(html, { waitUntil: "domcontentloaded" });
    const gaps = await page.evaluate(() => {
      const links = [...document.querySelectorAll(".topbar nav .nav-links a")].filter((a) => a.getBoundingClientRect().width);
      return links.slice(1).map((a, i) => Math.round(a.getBoundingClientRect().left - links[i].getBoundingClientRect().right));
    });
    if (!gaps.length) failures.push(`${path}: no desktop nav links visible at 1280 px`);
    const off = gaps.filter((g) => g !== 16);
    if (off.length) failures.push(`${path}: desktop nav gaps at 1280 px are ${gaps.join(", ")}, want 16`);

    for (const [font, doc] of FONTS(html)) {
    const where = `${path} (${font})`;
    await page.setViewportSize({ width: 320, height: 800 });
    await page.setContent(doc, { waitUntil: "domcontentloaded" });
    const over = await page.evaluate(sideways);
    if (over) failures.push(`${where}: scrolls sideways at 320 px (scrollWidth ${over.w}; ${over.wide.join(", ")})`);
    // axe's scrollable-region-focusable (WCAG 2.1.1): a box that scrolls must
    // take focus, or hold something that does, or a keyboard cannot reach
    // what is past its edge. Also named, so a screen reader says what it is.
    const stuck = await page.evaluate(() =>
      [...document.querySelectorAll("body *")]
        .filter((e) => e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX))
        .filter((e) => !(e.tabIndex >= 0 && e.hasAttribute("tabindex") && e.getAttribute("aria-label")) && !e.querySelector("a[href], button, input, select, textarea, [tabindex]:not([tabindex='-1'])"))
        .map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(" ")[0]}`)
    );
    if (stuck.length) failures.push(`${where}: scrolls at 320 px but cannot take focus: ${[...new Set(stuck)].join(", ")}`);
    }

    // The weather tab row: the current page's tab is fully on screen at phone
    // widths. When the row scrolled sideways, /alerts' tab sat past its right
    // edge at 320, 360, 375 and 390 px (2026-12-15 audit, UI-12).
    if (html.includes('class="tab-row"')) {
      for (const width of [320, 375]) {
        await page.setViewportSize({ width, height: 800 });
        await page.setContent(html.replace("</head>", "<style>*{font-family:'DejaVu Sans',sans-serif !important}</style></head>"), { waitUntil: "domcontentloaded" });
        const tab = await page.evaluate(() => {
          const row = document.querySelector("nav.tab-row");
          const cur = row && row.querySelector('[aria-current="page"]');
          if (!cur) return "no current tab";
          const r = row.getBoundingClientRect(), c = cur.getBoundingClientRect();
          return c.left >= r.left - 1 && c.right <= r.right + 1 && c.right <= window.innerWidth ? null : `current tab spans ${Math.round(c.left)}-${Math.round(c.right)} px in a row of ${Math.round(r.left)}-${Math.round(r.right)} px`;
        });
        if (tab) failures.push(`${path}: at ${width} px the weather tab row hides the current tab (${tab})`);
      }
    }
  }
}
await browser.close();

if (failures.length) {
  console.error(`Layout checks failed (${failures.length}):\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log(`Layout OK: ${pages} pages, desktop nav links 16 px apart at 1280 px, no sideways scroll at 320 px, every scrolling box focusable and named.`);
