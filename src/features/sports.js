// Crosby High School varsity sports: schedules, scores and season records from
// MaxPreps, where Crosby's coaches and their opponents post them.
//
// Each sport's MaxPreps schedule page is a Next.js page whose server payload
// (the `self.__next_f.push([1,"…"])` chunks) carries two things this reads:
//
//   - "standingsData": named JSON, the season and MaxPreps' own overall and
//     district record ("4-6", "2-5", "6th"). The page shows it as published;
//     nothing here counts wins.
//   - "contests": every game, as positional arrays. The page's schema.org list
//     is NOT the schedule: it leaves out neutral-site games (on 2026-12-16 boys
//     basketball had 35 entries in "contests" and 23 in the schema.org list,
//     and MaxPreps' 10-7 record counts 17 games, which only "contests" holds).
//
// Positional fields can move without notice, so every game read from them is
// checked against two things MaxPreps publishes for the same game: its own
// sentence ("On 11/13, the Crosby varsity basketball team lost their away
// non-conference game against College Park (The Woodlands, TX) by a score of
// 79-49.") and the date in the game's link. When they disagree, that sport's
// fetch throws and its last good schedule stays. All 639 games on 24 pages
// (eight sports, three seasons) agreed on 2026-12-16.
//
// The Worker can reach MaxPreps: a canary on the deployed Worker fetched all
// eight pages from two Cloudflare locations on 2026-12-16. Both robots.txt
// files allow these paths.

import { UPSTREAM_TIMEOUT_MS } from "../config.js";
import { T, canonicalFor, hreflangTags, inEnglish } from "../i18n.js";
import { esc, fmt, clockTime, timeTag, dateStamp, fullTime } from "../lib/format.js";
import { BASE_CSS } from "../assets/base-css.js";
import { topbar, footer, scrollBox, linkRow } from "../chrome.js";
import { JSONLD_SITE, sharedHead } from "../seo.js";
import { centralWallClock } from "./calendar.js";

export const SPORTS_KV_KEY = "sports";
export const MAXPREPS_SCHOOL = "https://www.maxpreps.com/tx/crosby/crosby-cougars/";
// A team URL on MaxPreps is the school's path plus the sport; Crosby's own side
// of a game is the team whose URL starts with this.
const SCHOOL_PATH = "/tx/crosby/crosby-cougars/";

// The eight varsity sports MaxPreps keeps game-by-game schedules for. Swimming,
// golf, wrestling and track are meets, not games, and are left out.
export const SPORTS = [
  { key: "football", path: "football", en: "Football", es: "Fútbol americano" },
  { key: "volleyball", path: "volleyball", en: "Volleyball", es: "Voleibol" },
  { key: "boys-basketball", path: "basketball", en: "Boys basketball", es: "Básquetbol varonil" },
  { key: "girls-basketball", path: "basketball/girls", en: "Girls basketball", es: "Básquetbol femenil" },
  { key: "boys-soccer", path: "soccer/winter", en: "Boys soccer", es: "Fútbol varonil" },
  { key: "girls-soccer", path: "soccer/girls/winter", en: "Girls soccer", es: "Fútbol femenil" },
  { key: "baseball", path: "baseball", en: "Baseball", es: "Béisbol" },
  { key: "softball", path: "softball", en: "Softball", es: "Sóftbol" },
];
export const scheduleUrl = (sport) => `${MAXPREPS_SCHOOL}${sport.path}/schedule/`;
const sportByKey = (key) => SPORTS.find((s) => s.key === key);
const sportName = (key, lang) => {
  const s = sportByKey(key);
  return s ? T(lang, s.en, s.es) : key;
};

// --- Reading a MaxPreps page ----------------------------------------------

// The server payload as one string: each chunk is a JSON string literal.
export function flightText(html) {
  let out = "";
  for (const m of String(html).matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)) {
    try {
      out += JSON.parse(`"${m[1]}"`);
    } catch {
      // A chunk that is not a plain string literal holds nothing read here.
    }
  }
  return out;
}

// The JSON value (object or array) that follows the first `key` in `text`, or
// null when the key is absent or followed by something else (`null`).
export function jsonAfter(text, key) {
  const at = text.indexOf(key);
  if (at === -1) return null;
  let i = at + key.length;
  while (text[i] === " ") i++;
  if (text[i] !== "{" && text[i] !== "[") return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let j = i; j < text.length; j++) {
    const c = text[j];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") {
      depth--;
      if (depth === 0) return JSON.parse(text.slice(i, j + 1));
    }
  }
  return null;
}

// A Central wall-clock time ("2026-11-13T19:00:00", how MaxPreps dates a game
// in the school's own zone) as an instant. Two passes settle the offset across
// a DST change.
export function centralInstant(local) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  let t = guess - (centralWallClock(guess) - guess);
  t = guess - (centralWallClock(t) - t);
  return t;
}

const GAME_URL = /^https:\/\/www\.maxpreps\.com\/.*\/(?:game|match)\/.*\?c=/;
const RESULT = new Set(["W", "L", "T", null]);
const SIDES = ["home", "away", "neutral"];
const INVERSE = { won: "L", lost: "W", tied: "T" };
const SAME = { won: "W", lost: "L", tied: "T" };

function teamOk(t) {
  return Array.isArray(t) && typeof t[13] === "string" && t[13].startsWith("https://www.maxpreps.com/") && typeof t[14] === "string" &&
    [0, 1, 2].includes(t[11]) && RESULT.has(t[5] ?? null) && (t[6] === null || t[6] === undefined || Number.isFinite(t[6])) &&
    (t[15] === null || t[15] === undefined || typeof t[15] === "string");
}

// One game, or null for an entry MaxPreps itself does not show (deleted,
// invalid, date TBA: these have no game link and no sentence). Throws when the
// entry's shape or its fields disagree with its own sentence or link.
export function readContest(c, sportKey = "") {
  const where = (what) => new Error(`MaxPreps ${sportKey}: ${what}`);
  if (!Array.isArray(c) || !Array.isArray(c[0])) throw where("a game entry is not the expected shape");
  const url = c.find((x) => typeof x === "string" && GAME_URL.test(x));
  const prose = c.find((x) => typeof x === "string" && / varsity /.test(x));
  if (!url || !prose) return null;
  const teams = c[0];
  if (teams.length !== 2 || !teams.every(teamOk)) throw where(`${url}: the two teams are not the expected shape`);
  const us = teams.find((t) => t[13].includes(SCHOOL_PATH));
  const them = teams.find((t) => t !== us);
  if (!us || !them) throw where(`${url}: Crosby is not one of the teams`);
  const local = c[11];
  const start = centralInstant(typeof local === "string" ? local : "");
  if (start === null) throw where(`${url}: no date in the expected field`);
  const date = local.slice(0, 10);
  const u = /\/(\d{1,2})-(\d{1,2})-(\d{4})\/\?c=/.exec(url);
  if (!u || `${u[3]}-${u[1].padStart(2, "0")}-${u[2].padStart(2, "0")}` !== date) throw where(`${url}: the date field (${date}) is not the date in the link`);

  // The sentence is told from one team's side, and MaxPreps writes the score
  // winner first: "North Shore … won … against Crosby (TX) by a score of
  // 58-0" is a Crosby loss, 0-58.
  const tail = prose.slice(prose.indexOf(" varsity "));
  const subject = /^(?:On \d{1,2}\/\d{1,2}, )?(?:No result has been reported for )?the (.+?) varsity /i.exec(prose)?.[1];
  const subjectIsUs = subject === us[14] ? true : subject === them[14] ? false : null;
  const verb = / team (won|lost|tied)\b/.exec(tail)?.[1];
  const side = /\b(away|neutral|home)\b/.exec(tail)?.[1];
  const score = /by a score of (\d+)-(\d+)\./.exec(tail);
  const result = us[5] ?? null;
  if (!verb !== (result === null)) throw where(`${url}: the result field (${result}) disagrees with the sentence`);
  if (verb && subjectIsUs !== null && (subjectIsUs ? SAME : INVERSE)[verb] !== result) throw where(`${url}: the result field (${result}) is not what the sentence says`);
  if (score) {
    const said = [+score[1], +score[2]].sort((a, b) => b - a).join("-");
    const held = [us[6], them[6]].sort((a, b) => b - a).join("-");
    if (said !== held) throw where(`${url}: the scores (${held}) are not the sentence's ${said}`);
  }
  if (side && subjectIsUs !== null) {
    const expect = side === "neutral" ? 2 : (side === "away") === subjectIsUs ? 1 : 0;
    if (us[11] !== expect) throw where(`${url}: home/away (${us[11]}) disagrees with the sentence`);
  }
  const forfeit = /\bby forfeit\b/.test(tail);
  return {
    date,
    start: local.endsWith("T00:00:00") ? null : new Date(start).toISOString(),
    opponent: them[14],
    opponentCity: typeof them[15] === "string" && them[15] && them[15] !== them[14] ? them[15] : null,
    where: SIDES[us[11]],
    kind: /\b(?:away|neutral|home) (non-conference|conference|tournament|playoff|scrimmage|exhibition) (?:game|match)\b/.exec(tail)?.[1] ?? null,
    result,
    us: result && !forfeit ? us[6] : null,
    them: result && !forfeit ? them[6] : null,
    forfeit,
    url,
  };
}

const WLT = /^\d+-\d+(?:-\d+)?$/;
// MaxPreps' published season record, kept only where each field is the shape
// expected; a field that is not is left out rather than guessed.
export function readStandings(s) {
  if (!s || typeof s !== "object") return { season: null, record: null };
  const season = typeof s.year === "string" && /^\d\d-\d\d$/.test(s.year) ? s.year : null;
  const overall = s.overallStanding?.overallWinLossTies;
  const lg = s.leagueStanding ?? {};
  const record = {
    overall: WLT.test(overall ?? "") ? overall : null,
    league: WLT.test(lg.conferenceWinLossTies ?? "") ? lg.conferenceWinLossTies : null,
    place: /^\d+(?:st|nd|rd|th)$/.test(lg.conferenceStandingPlacement ?? "") ? lg.conferenceStandingPlacement : null,
    leagueName: typeof lg.leagueName === "string" && lg.leagueName.trim() ? lg.leagueName.trim() : null,
  };
  return { season, record: record.overall || record.league ? record : null };
}

// One sport's page: { season, record, games }. Throws when the page has no
// game list at all, which is a layout change, not an empty season.
export function parseSchedule(html, sportKey = "") {
  const text = flightText(html);
  const contests = jsonAfter(text, '"contests":');
  if (!Array.isArray(contests)) throw new Error(`MaxPreps ${sportKey}: no game list on the page`);
  const games = contests.map((c) => readContest(c, sportKey)).filter(Boolean);
  games.sort((a, b) => (a.start ?? `${a.date}T12:00:00.000Z`).localeCompare(b.start ?? `${b.date}T12:00:00.000Z`));
  return { ...readStandings(jsonAfter(text, '"standingsData":')), games };
}

async function fetchSport(sport) {
  const res = await fetch(scheduleUrl(sport), {
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), headers: { "User-Agent": "crosbynews.com", Accept: "text/html" },
  });
  if (!res.ok) throw new Error(`MaxPreps ${sport.key}: HTTP ${res.status}`);
  return parseSchedule(await res.text(), sport.key);
}

// Every sport, fetched together. A sport whose page fails keeps its previous
// schedule, marked `stale` with when that schedule was fetched; a sport with
// nothing to keep is stored with `games: null` and the page says so. Throws
// only when every sport fails, so an outage keeps the last snapshot whole.
export async function fetchSports(prev, now = Date.now(), fetchOne = fetchSport) {
  const settled = await Promise.allSettled(SPORTS.map((s) => fetchOne(s)));
  const failed = [];
  const sports = SPORTS.map((s, i) => {
    const r = settled[i];
    if (r.status === "fulfilled") return { key: s.key, ...r.value };
    failed.push(`${s.key}: ${(r.reason && r.reason.message) || r.reason}`);
    const old = (prev?.sports ?? []).find((x) => x.key === s.key && Array.isArray(x.games));
    if (old) return { ...old, stale: old.stale ?? prev.updated ?? null };
    return { key: s.key, season: null, record: null, games: null };
  });
  if (failed.length === SPORTS.length) throw new Error(`MaxPreps: every sport failed (${failed.join("; ")})`);
  return { snapshot: { updated: new Date(now).toISOString(), sports }, failed };
}

// --- Fetching from the United States -----------------------------------------
//
// MaxPreps answers "403 - Forbidden" to requests that reach it through a
// European Cloudflare location, and a Cron Trigger can run in any of them. On
// 2026-12-16 a throwaway Worker's every-minute cron fetched the football page
// directly from MIA and DFW (200) and from AMS and OTP (403, all eight pages
// alike); the same requests made from a Durable Object created with
// locationHint "enam" ran in IAD and got 200 every time. The first production
// tick after /sports shipped failed this way (HTTP 403 for every sport).
//
// So the fetch runs inside this Durable Object, placed once in eastern North
// America (a location hint applies when the object is created, and it stays
// there). It is a plain class with a fetch() handler, not an RPC class, so the
// module still loads in Node for the tests.
export const MAXPREPS_DO_NAME = "maxpreps-enam";
export class MaxPrepsFetcher {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }
  // POST the previous snapshot (or null); answers { snapshot, failed }, or a
  // 502 with { error } when every sport failed.
  async fetch(request) {
    const prev = await request.json().catch(() => null);
    try {
      return Response.json(await fetchSports(prev));
    } catch (e) {
      return Response.json({ error: (e && e.message) || String(e) }, { status: 502 });
    }
  }
}

// fetchSports() as run from the Durable Object when the binding exists (the
// deployed Worker), or in place when it does not (tests, a local run). The
// first call to a newly created object can fail with an internal error before
// it answers (seen once on 2026-12-16), so a thrown call is tried once more.
export async function fetchSportsFromUS(env, prev) {
  if (!env?.MAXPREPS) return fetchSports(prev);
  const stub = env.MAXPREPS.get(env.MAXPREPS.idFromName(MAXPREPS_DO_NAME), { locationHint: "enam" });
  const call = () => stub.fetch("https://maxpreps-fetcher/sports", { method: "POST", body: JSON.stringify(prev ?? null) });
  let res;
  try {
    res = await call();
  } catch {
    res = await call();
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.snapshot) throw new Error(body.error || `MaxPreps fetcher: HTTP ${res.status}`);
  return body;
}

// About hourly: scores land on MaxPreps the night of a game, and eight pages of
// about half a megabyte each every 15 minutes would be more than that needs.
export const SPORTS_MAX_AGE_MS = 55 * 60 * 1000;
export function sportsDue(cur, now = Date.now()) {
  if (!cur || !Array.isArray(cur.sports)) return true;
  const t = Date.parse(cur.updated ?? "");
  return !Number.isFinite(t) || now - t > SPORTS_MAX_AGE_MS;
}

// Read the cached snapshot, fetching once on a missing or malformed entry.
export async function loadSports(env) {
  let data = null;
  try {
    data = await env.WEATHER.get(SPORTS_KV_KEY, "json");
  } catch (e) {
    console.error("KV sports parse failed:", e && e.stack);
  }
  if (!data || !Array.isArray(data.sports)) {
    try {
      data = (await fetchSportsFromUS(env, null)).snapshot;
      await env.WEATHER.put(SPORTS_KV_KEY, JSON.stringify(data));
    } catch (e) {
      console.error("sports cold fetch failed:", e && e.stack);
      data = { updated: null, sports: [] };
    }
  }
  return data;
}

// --- What the page shows ---------------------------------------------------

const DAY_MS = 86400000;
// A game's moment for sorting and windows: its start, or noon Central on its
// date when MaxPreps has no time for it.
const momentOf = (g) => (g.start ? Date.parse(g.start) : centralInstant(`${g.date}T12:00:00`));
// A game with no result is "not played yet" until three hours after it starts
// (or the end of its day when it has no time); after that it is a game nobody
// has posted a score for.
const isPending = (g, now) => g.result === null && (g.start ? Date.parse(g.start) + 3 * 3600000 > now : centralInstant(`${g.date}T23:59:59`) > now);

export function sportState(sport, now = Date.now()) {
  const games = sport.games ?? [];
  const upcoming = games.filter((g) => isPending(g, now));
  const played = games.filter((g) => g.result !== null);
  const state = !games.length ? "none" : !upcoming.length ? "over" : played.length ? "on" : "starts";
  return { state, next: upcoming[0] ?? null, last: played.at(-1) ?? null, upcoming, played };
}

// The sports in reading order: in season first (soonest next game), then
// seasons about to start, then finished ones, then any with nothing posted.
export function orderedSports(data, now = Date.now()) {
  const rank = { on: 0, starts: 1, over: 2, none: 3 };
  return (data.sports ?? [])
    .filter((s) => sportByKey(s.key))
    .map((s) => ({ sport: s, ...sportState(s, now) }))
    .sort((a, b) => rank[a.state] - rank[b.state] ||
      (a.next && b.next ? momentOf(a.next) - momentOf(b.next) : 0) ||
      (a.last && b.last ? momentOf(b.last) - momentOf(a.last) : 0) ||
      SPORTS.findIndex((x) => x.key === a.sport.key) - SPORTS.findIndex((x) => x.key === b.sport.key));
}

// Every sport's games in the next week and results from the last week.
export function weekWindow(data, now = Date.now()) {
  const all = (data.sports ?? []).filter((s) => sportByKey(s.key)).flatMap((s) => (s.games ?? []).map((g) => ({ key: s.key, g })));
  const next = all.filter(({ g }) => isPending(g, now) && momentOf(g) <= now + 7 * DAY_MS).sort((a, b) => momentOf(a.g) - momentOf(b.g));
  const recent = all.filter(({ g }) => g.result !== null && momentOf(g) >= now - 7 * DAY_MS && momentOf(g) <= now).sort((a, b) => momentOf(b.g) - momentOf(a.g));
  const nextAny = all.filter(({ g }) => isPending(g, now)).sort((a, b) => momentOf(a.g) - momentOf(b.g))[0] ?? null;
  return { next, recent, nextAny };
}

const locale = (lang) => (lang === "es" ? "es-MX" : "en-US");
const dayText = (g, lang) => new Date(`${g.date}T12:00:00Z`).toLocaleDateString(locale(lang), { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
export function whenText(g, lang) {
  return g.start ? `${fmt(g.start, { weekday: "short", month: "short", day: "numeric" }, lang)}, ${clockTime(g.start, lang)}` : `${dayText(g, lang)}, ${T(lang, "time not posted", "hora no publicada")}`;
}
const whenHtml = (g, lang) =>
  g.start
    ? timeTag(g.start, whenText(g, lang))
    : `<time datetime="${g.date}">${esc(dayText(g, lang))}</time>, ${T(lang, "time not posted", "hora no publicada")}`;

// A sentence that ends on a Spanish "p.m." already has its full stop.
const stop = (g, lang) => (whenText(g, lang).endsWith(".") ? "" : ".");

export const whereText = (g, lang) => ({ home: T(lang, "Home", "En casa"), away: T(lang, "Away", "De visita"), neutral: T(lang, "Neutral site", "Sede neutral") })[g.where] ?? "";
const KIND = {
  conference: ["District", "Distrito"],
  "non-conference": ["Non-district", "Fuera del distrito"],
  tournament: ["Tournament", "Torneo"],
  playoff: ["Playoff", "Postemporada"],
  scrimmage: ["Scrimmage", "Partido de práctica"],
  exhibition: ["Exhibition", "Exhibición"],
};
export const kindText = (g, lang) => (KIND[g.kind] ? T(lang, ...KIND[g.kind]) : "");
export const opponentText = (g) => (g.opponentCity ? `${g.opponent} (${g.opponentCity})` : g.opponent);
// "vs Willis" at home or a neutral site, "at Dayton" away.
export const matchupText = (g, lang) => `${g.where === "away" ? T(lang, "at", "en") : "vs"} ${opponentText(g)}`;
const matchupHtml = (g, lang) => `${g.where === "away" ? T(lang, "at", "en") : "vs"} ${inEnglish(lang, esc(opponentText(g)))}`;

// Crosby's score first: "Won 45-15", "Lost 20-45".
export function resultText(g, lang, now = Date.now()) {
  if (g.result === null) return isPending(g, now) ? T(lang, "Not played yet", "Por jugarse") : T(lang, "No score posted", "Sin marcador publicado");
  const word = { W: T(lang, "Won", "Ganó"), L: T(lang, "Lost", "Perdió"), T: T(lang, "Tied", "Empató") }[g.result];
  if (g.forfeit) return `${word} ${T(lang, "by forfeit", "por default")}`;
  return Number.isFinite(g.us) && Number.isFinite(g.them) ? `${word} ${g.us}-${g.them}` : word;
}
function resultHtml(g, lang, now) {
  const text = resultText(g, lang, now);
  if (g.result === null) return `<span class="pending">${esc(text)}</span>`;
  const [word, ...rest] = text.split(" ");
  return `<span class="res res-${g.result.toLowerCase()}">${esc(word)}</span>${rest.length ? ` ${keepTogether(esc(rest.join(" ")))}` : ""}`;
}

const seasonText = (season) => (season ? `20${season.slice(0, 2)}-${season.slice(3)}` : null);
const placeText = (place, lang) => (lang === "es" ? `${parseInt(place, 10)}.º` : place);
// "2026-27 season. Record 4-6. District 2-5, 6th in 6A Region III District 17."
// The record shows once a game has a result, and the district line once a
// district game has one; before that MaxPreps lists 0-0 and a placement.
export function recordParts(sport, lang) {
  const parts = [];
  const season = seasonText(sport.season);
  if (season) parts.push(T(lang, `${season} season`, `Temporada ${season}`));
  const r = sport.record;
  const played = (sport.games ?? []).some((g) => g.result !== null);
  if (r?.overall && played) parts.push(`${T(lang, "Record", "Récord")} ${r.overall}`);
  const leaguePlayed = r?.league && r.league.split("-").some((n) => +n > 0);
  if (leaguePlayed) {
    const place = r.place && r.leagueName ? { place: placeText(r.place, lang), name: r.leagueName } : null;
    parts.push({ text: `${T(lang, "District", "Distrito")} ${r.league}`, place });
  }
  return parts;
}
// A record or score stays on one line: "0-2" must not wrap at its hyphen.
const keepTogether = (html) => html.replace(/\b(\d+-\d+(?:-\d+)?)\b/g, '<span class="nw">$1</span>');
const recordHtml = (sport, lang) =>
  recordParts(sport, lang)
    .map((p) => (typeof p === "string" ? keepTogether(esc(p)) : `${keepTogether(esc(p.text))}${p.place ? `, ${esc(p.place.place)} ${T(lang, "in", "en")} ${inEnglish(lang, esc(p.place.name))}` : ""}`))
    .join(". ");
const recordMd = (sport, lang) =>
  recordParts(sport, lang)
    .map((p) => (typeof p === "string" ? p : `${p.text}${p.place ? `, ${p.place.place} ${T(lang, "in", "en")} ${p.place.name}` : ""}`))
    .join(". ");

function stateText(o, lang) {
  if (o.sport.games === null) return T(lang, "This schedule is not available right now.", "Este calendario no está disponible en este momento.");
  if (o.state === "none") return T(lang, "MaxPreps has no games posted for this team yet.", "MaxPreps aún no tiene partidos publicados para este equipo.");
  if (o.state === "over") return T(lang, "Season over.", "Temporada terminada.");
  if (o.state === "starts") return T(lang, `First game: ${matchupText(o.next, lang)}, ${whenText(o.next, lang)}${stop(o.next, lang)}`, `Primer partido: ${matchupText(o.next, lang)}, ${whenText(o.next, lang)}${stop(o.next, lang)}`);
  return T(lang, `Next game: ${matchupText(o.next, lang)}, ${whenText(o.next, lang)}${stop(o.next, lang)}`, `Próximo partido: ${matchupText(o.next, lang)}, ${whenText(o.next, lang)}${stop(o.next, lang)}`);
}
// "Last game: at King (Houston), Tue, Dec 15, 7:00 PM. Lost 26-68."
function lastText(o, lang) {
  if (!o.last || o.sport.games === null) return "";
  return `${T(lang, "Last game", "Último partido")}: ${matchupText(o.last, lang)}, ${whenText(o.last, lang)}${stop(o.last, lang)} ${resultText(o.last, lang)}.`;
}
function lastHtml(o, lang) {
  if (!o.last || o.sport.games === null) return "";
  return `${T(lang, "Last game", "Último partido")}: ${matchupHtml(o.last, lang)}, ${whenHtml(o.last, lang)}${stop(o.last, lang)} ${resultHtml(o.last, lang)}.`;
}
function stateHtml(o, lang) {
  if (o.sport.games === null || o.state === "none" || o.state === "over") return esc(stateText(o, lang));
  const label = o.state === "starts" ? T(lang, "First game", "Primer partido") : T(lang, "Next game", "Próximo partido");
  return `${label}: ${matchupHtml(o.next, lang)}, ${whenHtml(o.next, lang)}${stop(o.next, lang)}`;
}
const staleNote = (sport, lang) =>
  sport.stale
    ? T(lang, `MaxPreps could not be reached for this team on the last try. This is the schedule as of ${fullTime(sport.stale, lang)} CT.`, `No se pudo consultar MaxPreps para este equipo en el último intento. Este es el calendario al ${fullTime(sport.stale, lang)} CT.`)
    : "";

const SOURCE_NOTE = [
  "Crosby's coaches and the other schools post these scores and schedules on MaxPreps, and this page checks MaxPreps about once an hour. A game shows its score once one is posted there; a game that has been played with no score posted says so. Records are wins and losses, then ties when there are any, as MaxPreps counts them. crosbynews.com is not part of Crosby ISD or MaxPreps.",
  "Los entrenadores de Crosby y las otras escuelas publican estos marcadores y calendarios en MaxPreps, y esta página consulta MaxPreps más o menos cada hora. Un partido muestra su marcador cuando se publica ahí; un partido ya jugado sin marcador publicado lo indica. Los récords son victorias y derrotas, y luego empates cuando los hay, como los cuenta MaxPreps. crosbynews.com no forma parte de Crosby ISD ni de MaxPreps.",
];

const TITLE = ["Crosby High School Sports: Scores and Schedules", "Deportes de Crosby High School: marcadores y fechas"];
const DESC = [
  "Scores, schedules and season records for the Crosby Cougars varsity teams: football, volleyball, basketball, soccer, baseball and softball.",
  "Marcadores, calendarios y récords de los equipos varsity de los Crosby Cougars: fútbol americano, voleibol, básquetbol, fútbol, béisbol y sóftbol.",
];

function gameRowHtml(g, lang, now) {
  const kind = kindText(g, lang);
  return `<tr><td>${whenHtml(g, lang)}</td><td><a href="${esc(g.url)}">${matchupHtml(g, lang)}</a>${kind ? `<span class="kind">${esc(kind)}</span>` : ""}</td><td>${esc(whereText(g, lang))}</td><td>${resultHtml(g, lang, now)}</td></tr>`;
}

function weekListHtml(items, lang, now, withResult) {
  return `<ul class="week">${items
    .map(({ key, g }) => `<li><strong>${esc(sportName(key, lang))}</strong> ${matchupHtml(g, lang)}<span class="week-meta">${whenHtml(g, lang)}${withResult ? `${stop(g, lang)} ${resultHtml(g, lang, now)}` : ""}</span></li>`)
    .join("")}</ul>`;
}

export function sportsHtml(data, lang, now = Date.now()) {
  const title = T(lang, ...TITLE);
  const desc = T(lang, ...DESC);
  const order = orderedSports(data, now);
  const { next, recent, nextAny } = weekWindow(data, now);
  const status = !order.length
    ? `<p class="none">${T(lang, "The schedules are not available right now. MaxPreps has every team's schedule.", "Los calendarios no están disponibles en este momento. MaxPreps tiene el calendario de cada equipo.")}</p>`
    : `<div class="status" role="status"><p class="status-title">${
        next.length
          ? next.length === 1 ? T(lang, "1 varsity game in the next 7 days", "1 partido varsity en los próximos 7 días") : T(lang, `${next.length} varsity games in the next 7 days`, `${next.length} partidos varsity en los próximos 7 días`)
          : T(lang, "No varsity games in the next 7 days", "Sin partidos varsity en los próximos 7 días")
      }</p><p class="status-sub">${
        nextAny
          ? `${T(lang, "Next", "Próximo")}: ${esc(sportName(nextAny.key, lang))} ${matchupHtml(nextAny.g, lang)}, ${whenHtml(nextAny.g, lang)}${stop(nextAny.g, lang)}`
          : T(lang, "MaxPreps has no upcoming games posted.", "MaxPreps no tiene próximos partidos publicados.")
      }</p></div>`;
  const week = [
    next.length ? `<section class="card"><h2>${T(lang, "Coming up this week", "Esta semana")}</h2>${weekListHtml(next, lang, now, false)}</section>` : "",
    recent.length ? `<section class="card"><h2>${T(lang, "Results from the last 7 days", "Resultados de los últimos 7 días")}</h2>${weekListHtml(recent, lang, now, true)}</section>` : "",
  ].join("\n");
  const cards = order
    .map((o) => {
      const s = o.sport;
      const name = sportName(s.key, lang);
      const rec = recordHtml(s, lang);
      const games = s.games ?? [];
      const table = games.length
        ? `<details><summary>${T(lang, `All ${games.length} games`, `Los ${games.length} partidos`)}</summary>
    ${scrollBox(T(lang, `${name} schedule`, `Calendario de ${name.toLowerCase()}`))}<table><thead><tr><th scope="col">${T(lang, "Date", "Fecha")}</th><th scope="col">${T(lang, "Opponent", "Rival")}</th><th scope="col">${T(lang, "Where", "Dónde")}</th><th scope="col">${T(lang, "Result", "Resultado")}</th></tr></thead><tbody>
${games.map((g) => `      ${gameRowHtml(g, lang, now)}`).join("\n")}
    </tbody></table></div></details>`
        : "";
      const stale = staleNote(s, lang);
      return `  <section class="card sport" id="${s.key}">
    <h2>${esc(name)}</h2>
    ${rec ? `<p class="rec">${rec}.</p>` : ""}
    ${lastHtml(o, lang) ? `<p class="state">${lastHtml(o, lang)}</p>` : ""}
    <p class="state">${stateHtml(o, lang)}</p>
    ${stale ? `<p class="note">${esc(stale)}</p>` : ""}
    ${table}
    <p class="src"><a href="${esc(scheduleUrl(sportByKey(s.key)))}">${esc(T(lang, `${name} on MaxPreps`, `${name} en MaxPreps`))}</a></p>
  </section>`;
    })
    .join("\n");
  return `<!DOCTYPE html>
<html lang="${T(lang, "en", "es-MX")}">
<head>
<meta charset="utf-8">
<title>${esc(title)} &mdash; crosbynews.com</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${canonicalFor("/sports", lang)}">
${sharedHead(lang)}
<link rel="canonical" href="${canonicalFor("/sports", lang)}">
${hreflangTags("/sports")}
${JSONLD_SITE}
<style>${BASE_CSS}
  .intro { color:var(--muted); margin:0.6rem 0 0; }
  .status { border-radius:16px; padding:1.1rem 1.3rem; margin-top:0.9rem; color:#fff; background:linear-gradient(135deg,var(--blue),var(--btn)); }
  .status-title { margin:0; font-size:1.35rem; font-weight:800; line-height:1.15; }
  .status-sub { margin:0.4rem 0 0; font-size:0.98rem; }
  .status a, .status time { color:#fff; }
  .card { background:var(--card); border-radius:12px; padding:0.85rem 1.1rem; margin-top:1rem; box-shadow:0 1px 3px rgba(0,0,0,0.07); }
  .card h2 { margin:0 0 0.4rem; }
  .week { list-style:none; margin:0; padding:0; }
  .week li { padding:0.45rem 0; border-bottom:1px solid var(--line); }
  .week li:last-child { border-bottom:none; }
  .week-meta { display:block; font-size:0.88rem; color:var(--muted); }
  .rec { margin:0; font-weight:600; }
  .state { margin:0.35rem 0 0; }
  .note, .src { font-size:0.85rem; color:var(--muted); margin:0.5rem 0 0; }
  details { margin-top:0.6rem; }
  summary { cursor:pointer; color:var(--link); font-weight:600; min-height:2.75rem; display:flex; align-items:center; }
  .tbl-wrap { overflow-x:auto; margin-top:0.3rem; }
  table { border-collapse:collapse; width:100%; font-size:0.9rem; }
  th, td { text-align:left; padding:0.4rem 0.5rem; border-bottom:1px solid var(--line); vertical-align:top; }
  th { font-size:0.78rem; text-transform:uppercase; letter-spacing:0.03em; color:var(--muted); white-space:nowrap; }
  td:first-child { white-space:nowrap; }
  .kind { display:block; font-size:0.78rem; color:var(--muted); }
  .res { display:inline-block; font-size:0.75rem; font-weight:700; text-transform:uppercase; letter-spacing:0.03em; padding:0.1rem 0.5rem; border-radius:999px; }
  .res-w { color:#fff; background:#15693a; }
  .res-l { color:#fff; background:#a3271b; }
  .res-t { color:#fff; background:#5b6470; }
  .pending { color:var(--muted); }
  .nw { white-space:nowrap; }
  .disclaimer { margin-top:1.4rem; font-size:0.8rem; color:var(--muted); border-top:1px solid var(--line); padding-top:0.7rem; }
</style>
</head>
<body>
${topbar("/sports", lang)}
<main id="main">
  <h1>${esc(T(lang, "Crosby High School sports", "Deportes de Crosby High School"))}</h1>
  <p class="intro">${T(lang, "Scores, schedules and season records for the Crosby Cougars varsity teams, from MaxPreps.", "Marcadores, calendarios y récords de los equipos varsity de los Crosby Cougars, de MaxPreps.")}${data.updated ? ` ${T(lang, "Updated", "Actualizado")} ${dateStamp(data.updated, lang)}.` : ""}</p>
  <div data-nosnippet>
  ${status}
  ${week}
  </div>
${cards}
  ${linkRow(lang, [{ path: "/calendar", label: T(lang, "School calendar", "Calendario escolar") }, { path: "/news", label: T(lang, "News", "Noticias") }])}
  <p class="disclaimer">${esc(T(lang, ...SOURCE_NOTE))}</p>
</main>
${footer({ page: "/sports", lang, source: T(lang, `Scores and schedules from <a href="${MAXPREPS_SCHOOL}">MaxPreps</a>.`, `Marcadores y calendarios de <a href="${MAXPREPS_SCHOOL}">MaxPreps</a>.`) })}
</body>
</html>`;
}

export function sportsMarkdown(data, lang, now = Date.now()) {
  const out = [
    `# ${T(lang, "Crosby High School sports", "Deportes de Crosby High School")}`,
    "",
    `_${T(lang, "Scores, schedules and season records for the Crosby Cougars varsity teams, from MaxPreps.", "Marcadores, calendarios y récords de los equipos varsity de los Crosby Cougars, de MaxPreps.")}${data.updated ? ` ${T(lang, "Updated", "Actualizado")} ${fullTime(data.updated, lang)} CT.` : ""}_`,
    "",
  ];
  const order = orderedSports(data, now);
  if (!order.length) {
    out.push(T(lang, "The schedules are not available right now.", "Los calendarios no están disponibles en este momento."), "");
  }
  const { next, recent } = weekWindow(data, now);
  if (next.length) {
    out.push(`## ${T(lang, "Coming up this week", "Esta semana")}`, "");
    for (const { key, g } of next) out.push(`- **${sportName(key, lang)}** ${matchupText(g, lang)}: ${whenText(g, lang)}`);
    out.push("");
  }
  if (recent.length) {
    out.push(`## ${T(lang, "Results from the last 7 days", "Resultados de los últimos 7 días")}`, "");
    for (const { key, g } of recent) out.push(`- **${sportName(key, lang)}** ${matchupText(g, lang)}, ${whenText(g, lang)}: ${resultText(g, lang, now)}`);
    out.push("");
  }
  for (const o of order) {
    const s = o.sport;
    const name = sportName(s.key, lang);
    out.push(`## ${name}`, "");
    const rec = recordMd(s, lang);
    if (rec) out.push(`${rec}.`, "");
    const last = lastText(o, lang);
    if (last) out.push(last, "");
    out.push(stateText(o, lang), "");
    const stale = staleNote(s, lang);
    if (stale) out.push(stale, "");
    if ((s.games ?? []).length) {
      out.push(`| ${T(lang, "Date", "Fecha")} | ${T(lang, "Opponent", "Rival")} | ${T(lang, "Where", "Dónde")} | ${T(lang, "Game", "Partido")} | ${T(lang, "Result", "Resultado")} |`, "|---|---|---|---|---|");
      for (const g of s.games) {
        out.push(`| ${whenText(g, lang)} | ${matchupText(g, lang)} | ${whereText(g, lang)} | ${kindText(g, lang)} | ${resultText(g, lang, now)} |`);
      }
      out.push("");
    }
    out.push(`[${T(lang, `${name} on MaxPreps`, `${name} en MaxPreps`)}](${scheduleUrl(sportByKey(s.key))})`, "");
  }
  out.push("---", `${T(lang, ...SOURCE_NOTE)} · [crosbynews.com](${canonicalFor("/", lang)})`);
  return out.join("\n");
}
