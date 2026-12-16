// Backfill D1 `pollen_daily` with Houston Health Department counts the cron
// did not record, read from HHD's own published count pages.
//
// The cron records only the newest count it fetches, so a day it missed (the
// 2026-12 selector break left Dec 3-15 out: 2026-12-15 audit, DATA-7) stays
// missing unless something reads that day's page. This walks HHD's index the
// way the Worker does, so it never constructs a URL: every row comes from a
// page HHD links.
//
//   node scripts/backfill-pollen.mjs 2026-12-03 2026-12-15          # fetch, parse, write the SQL, print each day
//   node scripts/backfill-pollen.mjs 2026-12-03 2026-12-15 --apply  # ...and run it against production D1
//
// Dry run by default (.claude/rules/data.md). Safe to re-run: the row is
// recordPollen()'s own upsert on `day`, built by calling recordPollen() against
// a stub D1 that captures the statement, so a backfilled row is exactly what
// the cron would have written. Each day goes through pickPollenCount(), the
// cron's selection: the candidates for that day in page order, slug-dated
// first, the first page that parses wins, and a day whose pages all fail is
// reported and left out. A slug date must also match the page's own <title>.
// Runs from a session, never from the Worker.

import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = new URL("../src/", import.meta.url).pathname;
const { POLLEN_ORIGIN, POLLEN_INDEX_PATH, pollenCandidatesFromIndex, pickPollenCount, pollenTitleDate } = await import(
  pathToFileURL(join(SRC, "features/pollen.js")).href
);
const { recordPollen } = await import(pathToFileURL(join(SRC, "record.js")).href);

const [from, to] = process.argv.slice(2).filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
if (!from || !to || from > to) {
  console.error("usage: node scripts/backfill-pollen.mjs <from YYYY-MM-DD> <to YYYY-MM-DD> [--apply]");
  process.exit(2);
}
const OUT = process.env.BACKFILL_SQL || "/tmp/backfill-pollen.sql";
const MAX_INDEX_PAGES = 20;
const headers = { "User-Agent": "crosbynews.com" };

async function get(path) {
  const res = await fetch(POLLEN_ORIGIN + path, { headers });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${res.statusText}`);
  return res.text();
}

// Walk the index, newest first, until a page holds nothing as new as `from`.
const candidates = [];
for (let page = 0; page < MAX_INDEX_PAGES; page++) {
  const found = pollenCandidatesFromIndex(await get(`${POLLEN_INDEX_PATH}?page=${page}`));
  console.log(`index page ${page}: ${found.map((c) => c.date).join(" ") || "no count links"}`);
  candidates.push(...found);
  if (!found.length || found.every((c) => c.date < from)) break;
}

const days = [...new Set(candidates.map((c) => c.date))].filter((d) => d >= from && d <= to).sort();
const html = new Map();
const getPage = async (path) => {
  if (!html.has(path)) html.set(path, await get(path));
  return html.get(path);
};

const q = (v) => (v == null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const statements = [];
const stubEnv = {
  DB: {
    prepare: (sql) => ({
      bind: (...args) => ({
        run: async () => {
          let i = 0;
          statements.push(sql.replace(/\s+/g, " ").replace(/\?/g, () => q(args[i++])).trim() + ";");
        },
      }),
    }),
  },
};

const nowIso = new Date().toISOString();
const skipped = [];
for (const day of days) {
  const picked = await pickPollenCount(candidates.filter((c) => c.date === day), getPage);
  if (!picked) {
    skipped.push(`${day}: no page for this day parsed`);
    continue;
  }
  const titleDate = pollenTitleDate(html.get(picked.path));
  if (picked.countDate !== day || titleDate !== day) {
    skipped.push(`${day}: ${picked.path} is dated ${picked.countDate} by its link and ${titleDate} by its title`);
    continue;
  }
  await recordPollen(stubEnv, { countDate: day, url: POLLEN_ORIGIN + picked.path, groups: picked.groups, species: picked.species }, nowIso);
  const g = picked.groups;
  const cell = (k) => (g[k] ? `${g[k].category} ${g[k].count}` : "-");
  console.log(`${day}  tree ${cell("tree")} · weed ${cell("weed")} · grass ${cell("grass")} · mold ${cell("mold")}  ${picked.path}`);
}
for (const s of skipped) console.log(`SKIPPED ${s}`);

writeFileSync(OUT, statements.join("\n") + "\n");
console.log(`${statements.length} of ${days.length} listed days -> ${OUT}`);

if (process.argv.includes("--apply")) {
  if (!statements.length) process.exit(0);
  execFileSync("npx", ["wrangler", "d1", "execute", "crosby-record", "--remote", "--file", OUT], { stdio: "inherit" });
} else {
  console.log("Dry run. Apply with --apply.");
}
