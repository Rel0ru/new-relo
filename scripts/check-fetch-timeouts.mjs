// Every upstream fetch() the Worker makes passes a timeout signal.
//
// The cron fetches NWS, NWPS, USGS, NHC, TranStar, HHD, the Forest Service,
// Crosby ISD, the Water Quality Portal, AirNow and the push services one after
// another in one invocation. Until 2026-12 only the two UV calls had a
// timeout, so one upstream that accepted a connection and never answered
// would hold the rest of the tick behind it (2026-12-15 audit, LIVE-6).
//
// Reads the source, not the running Worker: each `fetch(` call outside
// src/assets/ (browser code that only talks to this site) is cut out by
// matching its parentheses, and must contain `signal:`. The number of calls
// is written out by hand, so a new fetch() makes this fail until it is
// counted here, with its timeout.
//
// Run: node scripts/check-fetch-timeouts.mjs

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const SRC = join(ROOT, "src");
const EXPECTED_CALLS = 24;

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (relative(SRC, p) !== "assets") walk(p);
    } else if (p.endsWith(".js")) files.push(p);
  }
};
walk(SRC);

const calls = [];
for (const file of files) {
  const s = readFileSync(file, "utf8");
  // `fetch(` not preceded by a word character or a dot: skips env.ASSETS.fetch(
  // and the Worker's own `async fetch(request, env, ctx)` handler below.
  for (const m of s.matchAll(/(?<![\w.])fetch\(/g)) {
    if (/async\s+$/.test(s.slice(Math.max(0, m.index - 10), m.index))) continue;
    const lineStart = s.lastIndexOf("\n", m.index) + 1;
    if (/^\s*\/\//.test(s.slice(lineStart, m.index))) continue; // a comment
    let depth = 0;
    let j = m.index + m[0].length - 1;
    for (; j < s.length; j++) {
      if (s[j] === "(") depth++;
      else if (s[j] === ")" && --depth === 0) break;
    }
    const line = s.slice(0, m.index).split("\n").length;
    calls.push({ where: `${relative(ROOT, file)}:${line}`, hasSignal: /\bsignal:/.test(s.slice(m.index, j + 1)) });
  }
}

const missing = calls.filter((c) => !c.hasSignal);
const problems = [];
if (calls.length !== EXPECTED_CALLS) problems.push(`found ${calls.length} upstream fetch() calls, expected ${EXPECTED_CALLS}: count a new one here once it has a timeout (${calls.map((c) => c.where).join(", ")})`);
for (const c of missing) problems.push(`${c.where}: fetch() without a timeout signal (pass signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS))`);

if (problems.length) {
  console.error(`Fetch timeout check failed:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`Fetch timeouts OK: all ${calls.length} upstream fetch() calls in src/ pass a timeout signal.`);
