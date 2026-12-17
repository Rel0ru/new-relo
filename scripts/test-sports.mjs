// Crosby High School sports on /sports, from MaxPreps.
//
// Parses MaxPreps's real schedule pages for Crosby as served on 2026-12-16
// (scripts/fixtures/sports/maxpreps-*.html, trimmed to the two parts the parser
// reads) and pins the page in both languages against the KV fixture. Expected
// values are written out by hand from those pages and from SI's own table for
// the same football season (si-football-26-27.html), a second publisher the
// parser never reads. SI's table is also read here with a looser pattern of its
// own and diffed against the parse, game by game.
//
// Run: node scripts/test-sports.mjs

import { readFileSync } from "node:fs";
import {
  parseSchedule, readContest, flightText, jsonAfter, centralInstant, fetchSports, sportsDue, SPORTS, SPORTS_MAX_AGE_MS,
  resultText, matchupText, whenText, recordParts, sportState, weekWindow, MaxPrepsFetcher, fetchSportsFromUS, MAXPREPS_DO_NAME,
} from "../src/features/sports.js";
import { createHarness } from "./lib/harness.mjs";

let failures = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
};
const page = (name) => readFileSync(new URL(`./fixtures/sports/${name}`, import.meta.url), "utf8");
const football = parseSchedule(page("maxpreps-football-26-27.html"), "football");
const boysBb = parseSchedule(page("maxpreps-boys-basketball-26-27.html"), "boys-basketball");
const girlsSoccer = parseSchedule(page("maxpreps-girls-soccer-25-26.html"), "girls-soccer");
const boysSoccer = parseSchedule(page("maxpreps-boys-soccer-25-26.html"), "boys-soccer");
const row = (g) => (g ? [g.date, g.where, g.opponent, g.result, g.us, g.them] : null);
const count = (games) => ["W", "L", "T"].map((r) => games.filter((g) => g.result === r).length);

console.log("\ncentralInstant — MaxPreps's Central wall-clock times:");
check("7 PM in November is 01:00 UTC the next day", new Date(centralInstant("2026-11-13T19:00:00")).toISOString(), "2026-11-14T01:00:00.000Z");
check("7 PM in September (daylight time) is 00:00 UTC", new Date(centralInstant("2026-09-18T19:00:00")).toISOString(), "2026-09-19T00:00:00.000Z");
check("anything else is null", centralInstant("2026-09-18"), null);

console.log("\nflightText / jsonAfter:");
check("a chunk's string is decoded", flightText('<script>self.__next_f.push([1,"a\\"b"])</script><script>self.__next_f.push([1,"c"])</script>'), 'a"bc');
check("the value after a key, braces inside strings ignored", jsonAfter('x "k":{"a":"}{","b":[1,2]} y', '"k":'), { a: "}{", b: [1, 2] });
check("a null value is null", jsonAfter('"k":null', '"k":'), null);
check("a missing key is null", jsonAfter('"j":{}', '"k":'), null);

console.log("\nFootball 2026-27 — MaxPreps, as SI also lists it:");
check("the season", football.season, "26-27");
check("MaxPreps's record", football.record, { overall: "4-6", league: "2-5", place: "6th", leagueName: "6A Region III District 17" });
check("every game, Crosby's score first", football.games.map(row), [
  ["2026-08-28", "away", "Dayton", "W", 45, 15],
  ["2026-09-04", "away", "Barbers Hill", "L", 20, 45],
  ["2026-09-11", "home", "Fort Bend Marshall", "W", 34, 14],
  ["2026-09-18", "home", "North Shore", "L", 0, 58],
  ["2026-09-25", "away", "King", "L", 3, 45],
  ["2026-10-02", "home", "Channelview", "W", 65, 3],
  ["2026-10-08", "away", "Kingwood", "W", 37, 29],
  ["2026-10-23", "home", "Summer Creek", "L", 24, 30],
  ["2026-10-30", "home", "Atascocita", "L", 19, 56],
  ["2026-11-07", "away", "Humble", "L", 19, 34],
]);
check("North Shore's win is told from North Shore's side: Crosby lost 0-58 at home", football.games[3], {
  date: "2026-09-18", start: "2026-09-19T00:00:00.000Z", opponent: "North Shore", opponentCity: "Houston", where: "home", kind: "conference",
  result: "L", us: 0, them: 58, forfeit: false, url: football.games[3].url,
});
check("the game link is MaxPreps's", football.games[3].url.startsWith("https://www.maxpreps.com/tx/football/game/"), true);
check("Fort Bend Marshall's loss is a Crosby win, 34-14", row(football.games[2]), ["2026-09-11", "home", "Fort Bend Marshall", "W", 34, 14]);
check("a city that is the school's name is not repeated", football.games[0].opponentCity, null);
check("the games add up to MaxPreps's 4-6", count(football.games), [4, 6, 0]);

// SI's table, read with a pattern of its own: "@ Dayton W 45-15" / "vs North Shore L 0-58".
const siText = page("si-football-26-27.html").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
const si = [...siText.matchAll(/(@|vs) ([A-Z][\w .'-]*?) ([WLT]) (\d+)-(\d+)/g)].map((m) => [m[1] === "@" ? "away" : "home", m[2], m[3], +m[4], +m[5]]);
check("SI lists ten games", si.length, 10);
check("SI and the MaxPreps parse agree on every game", football.games.map((g) => [g.where, g.opponent, g.result, g.us, g.them]), si);

console.log("\nBoys basketball 2026-27 — neutral sites, deleted entries, games to come:");
check("33 games: the page's 35 entries less 2 MaxPreps deleted", boysBb.games.length, 33);
check("no game against North Shore on Dec 18 (deleted; Channelview is that night)", boysBb.games.filter((g) => g.date === "2026-12-18").map((g) => g.opponent), ["Channelview"]);
check("the played games add up to MaxPreps's 10-7", count(boysBb.games), [10, 7, 0]);
check("neutral-site tournament games are in (the schema.org list leaves them out)", boysBb.games.filter((g) => g.where === "neutral" && g.result).length, 8);
check("Richardson, neutral site", row(boysBb.games.find((g) => g.opponent === "Richardson")), ["2026-11-19", "neutral", "Richardson", "L", 46, 60]);
check("Willis lost to Crosby: a Crosby home win, 66-21", row(boysBb.games.find((g) => g.opponent === "Willis")), ["2026-12-08", "home", "Willis", "W", 66, 21]);
check("a game to come has no result and its real start", (({ date, start, where, kind, result, us, them }) => ({ date, start, where, kind, result, us, them }))(boysBb.games.find((g) => g.date === "2026-12-18")),
  { date: "2026-12-18", start: "2026-12-19T01:00:00.000Z", where: "away", kind: "conference", result: null, us: null, them: null });
check("MaxPreps's 0-0 district record before district play", boysBb.record, { overall: "10-7", league: "0-0", place: "1st", leagueName: "6A Region III District 17" });

console.log("\nGirls soccer 2025-26 — a forfeit:");
const steele = girlsSoccer.games.find((g) => g.opponent === "Steele") ?? {};
check("27 games, soccer's links being /match/ ones", girlsSoccer.games.length, 27);
check("lost by forfeit, no score shown", [steele.result, steele.forfeit, steele.us, steele.them], ["L", true, null, null]);
check("the games add up to MaxPreps's 16-9", count(girlsSoccer.games), [16, 9, 0]);
check("a playoff game", [row(girlsSoccer.games.at(-1)), girlsSoccer.games.at(-1)?.kind], [["2026-03-20", "neutral", "A&M Consolidated", "L", 2, 7], "playoff"]);

console.log("\nBoys soccer 2025-26 — ties:");
check("24 games", boysSoccer.games.length, 24);
check("MaxPreps's record keeps ties third", boysSoccer.record?.overall, "13-5-5");
check("the games add up to 13-5-5", count(boysSoccer.games), [13, 5, 5]);
check("a 1-1 tie at Texas City", row(boysSoccer.games.find((g) => g.opponent === "Texas City")), ["2026-01-06", "away", "Texas City", "T", 1, 1]);

console.log("\nreadContest — a game whose fields disagree with its own sentence throws:");
const contests = jsonAfter(flightText(page("maxpreps-football-26-27.html")), '"contests":');
const ns = () => JSON.parse(JSON.stringify(contests[3])); // North Shore 58, Crosby 0
const crosbyAt = (c) => c[0].findIndex((t) => t[13].includes("/crosby/crosby-cougars/"));
const throws = (c) => { try { readContest(c, "football"); return null; } catch (e) { return e.message.split(contests[3][18]).join("URL"); } };
check("the real entry reads", readContest(ns(), "football").result, "L");
let c = ns(); c[0][crosbyAt(c)][6] = 7;
check("a score that is not the sentence's", throws(c), "MaxPreps football: URL: the scores (58-7) are not the sentence's 58-0");
c = ns(); c[0][crosbyAt(c)][5] = "W"; c[0][1 - crosbyAt(c)][5] = "L";
check("a result that is not the sentence's", throws(c), "MaxPreps football: URL: the result field (W) is not what the sentence says");
c = ns(); c[11] = "2026-09-19T19:00:00";
check("a date that is not the link's", throws(c), "MaxPreps football: URL: the date field (2026-09-19) is not the date in the link");
c = ns(); c[0][crosbyAt(c)][11] = 1;
check("home and away swapped", throws(c), "MaxPreps football: URL: home/away (1) disagrees with the sentence");
c = ns(); c[0][crosbyAt(c)][13] = "https://www.maxpreps.com/tx/dayton/dayton-broncos/football/";
check("no Crosby team", throws(c), "MaxPreps football: URL: Crosby is not one of the teams");
c = ns(); c[0][0] = "Crosby";
check("a team that is not the expected shape", throws(c), "MaxPreps football: URL: the two teams are not the expected shape");
c = ns(); c[11] = "2026-09-18T00:00:00";
check("midnight is MaxPreps's time-not-set: a date with no start", (({ date, start }) => ({ date, start }))(readContest(c, "football")), { date: "2026-09-18", start: null });
c = ns(); c[c.findIndex((x) => typeof x === "string" && x.includes("/game/"))] = null;
check("an entry with no game link (deleted, TBA) is skipped", readContest(c, "football"), null);
let threw = null;
try { parseSchedule("<html>no payload</html>", "football"); } catch (e) { threw = e.message; }
check("a page with no game list throws", threw, "MaxPreps football: no game list on the page");

console.log("\nfetchSports — one sport failing, all failing:");
const okFetch = async (s) => (s.key === "football" ? football : { season: "26-27", record: null, games: [] });
const prev = { updated: "2026-12-16T20:00:00.000Z", sports: [{ key: "volleyball", season: "26-27", record: null, games: [{ date: "2026-10-23" }] }] };
const oneDown = await fetchSports(prev, Date.parse("2026-12-16T21:00:00Z"), async (s) => { if (s.key === "volleyball" || s.key === "softball") throw new Error("HTTP 503"); return okFetch(s); });
check("the failures are named", oneDown.failed, ["volleyball: HTTP 503", "softball: HTTP 503"]);
check("a failed sport keeps its last schedule, marked with when it was fetched", oneDown.snapshot.sports.find((s) => s.key === "volleyball"), { key: "volleyball", season: "26-27", record: null, games: [{ date: "2026-10-23" }], stale: "2026-12-16T20:00:00.000Z" });
check("a failed sport with nothing to keep has no games", oneDown.snapshot.sports.find((s) => s.key === "softball"), { key: "softball", season: null, record: null, games: null });
check("the rest are fresh, in the site's order", oneDown.snapshot.sports.map((s) => s.key), SPORTS.map((s) => s.key));
check("the snapshot is stamped", oneDown.snapshot.updated, "2026-12-16T21:00:00.000Z");
threw = null;
try { await fetchSports(prev, Date.now(), async () => { throw new Error("HTTP 503"); }); } catch (e) { threw = e.message.slice(0, 40); }
check("every sport failing throws, so the last snapshot stays", threw, "MaxPreps: every sport failed (football: ");

console.log("\nThe Durable Object that fetches from eastern North America:");
// MaxPreps answered 403 from AMS and OTP and 200 from IAD on 2026-12-16; the
// object's handler is fetchSports() behind a POST.
const realFetch = globalThis.fetch;
const fbPage = page("maxpreps-football-26-27.html");
globalThis.fetch = async (u) => (String(u).includes("/football/schedule/") ? new Response(fbPage) : new Response("<h1>403 - Forbidden</h1>", { status: 403 }));
const doRes = await new MaxPrepsFetcher({}, {}).fetch(new Request("https://maxpreps-fetcher/sports", { method: "POST", body: "null" }));
const doBody = await doRes.json();
check("one sport up: 200, its games, the rest named as failed", [doRes.status, doBody.snapshot.sports[0].games.length, doBody.failed.length, doBody.failed[0]], [200, 10, 7, "volleyball: MaxPreps volleyball: HTTP 403"]);
globalThis.fetch = async () => new Response("<h1>403 - Forbidden</h1>", { status: 403 });
const allDown = await new MaxPrepsFetcher({}, {}).fetch(new Request("https://maxpreps-fetcher/sports", { method: "POST", body: "null" }));
check("every sport refused: 502 with the reason", [allDown.status, (await allDown.json()).error?.slice(0, 68)], [502, "MaxPreps: every sport failed (football: MaxPreps football: HTTP 403;"]);
globalThis.fetch = realFetch;

const calls = [];
const fakeNs = (answers) => ({
  idFromName: (n) => `id:${n}`,
  get: (id, opts) => ({
    fetch: async (url, init) => {
      calls.push({ id, opts, url, method: init.method, body: init.body });
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return next;
    },
  }),
});
const good = { snapshot: { updated: "2026-12-17T05:00:00.000Z", sports: [] }, failed: [] };
const viaDo = await fetchSportsFromUS({ MAXPREPS: fakeNs([new Error("internal error; reference = x"), Response.json(good)]) }, { updated: "prev" }).catch((e) => ({ threw: e.message }));
check("a first call that throws is tried once more", [calls.length, viaDo], [2, good]);
check("the object is the named one, placed with the enam hint", [calls[0].id, calls[0].opts, MAXPREPS_DO_NAME], ["id:maxpreps-enam", { locationHint: "enam" }, "maxpreps-enam"]);
check("the previous snapshot goes in the POST body", [calls[1]?.method, calls[1]?.body], ["POST", '{"updated":"prev"}']);
threw = null;
try { await fetchSportsFromUS({ MAXPREPS: fakeNs([Response.json({ error: "MaxPreps: every sport failed (…)" }, { status: 502 })]) }, null); } catch (e) { threw = e.message; }
check("the object's 502 throws its reason, so the last snapshot stays", threw, "MaxPreps: every sport failed (…)");
threw = null;
try { await fetchSportsFromUS({ MAXPREPS: fakeNs([new Error("a"), new Error("internal error twice")]) }, null); } catch (e) { threw = e.message; }
check("two failed calls throw", threw, "internal error twice");

console.log("\nsportsDue:");
const T0 = Date.parse("2026-12-16T21:00:00Z");
check("nothing stored", sportsDue(null, T0), true);
check("stored 10 minutes ago", sportsDue({ updated: "2026-12-16T20:50:00Z", sports: [] }, T0), false);
check("stored an hour ago", sportsDue({ updated: "2026-12-16T20:00:00Z", sports: [] }, T0), true);
check("an unreadable stamp fetches", sportsDue({ updated: "x", sports: [] }, T0), true);
check("the throttle is under an hour", SPORTS_MAX_AGE_MS, 55 * 60 * 1000);

console.log("\nWhat a game says:");
const now = Date.parse("2026-12-16T21:00:00Z");
const nsGame = football.games[3];
check("a loss, Crosby first", resultText(nsGame, "en", now), "Lost 0-58");
check("in Spanish", resultText(nsGame, "es", now), "Perdió 0-58");
check("a forfeit", resultText(steele, "en", now), "Lost by forfeit");
check("a tie", resultText(boysSoccer.games.find((g) => g.opponent === "Texas City") ?? { result: "W" }, "es", now), "Empató 1-1");
const dec18 = boysBb.games.find((g) => g.date === "2026-12-18") ?? {};
check("a game to come", resultText(dec18, "en", now), "Not played yet");
check("a game played with no score posted", resultText(dec18, "en", Date.parse("2026-12-19T05:00:00Z")), "No score posted");
check("home is vs, away is at", [matchupText(nsGame, "en"), matchupText(football.games[1], "en"), matchupText(football.games[1], "es")], ["vs North Shore (Houston)", "at Barbers Hill (Mt. Belvieu)", "en Barbers Hill (Mt. Belvieu)"]);
check("when, in Central time", [whenText(dec18, "en"), whenText(dec18, "es")], ["Fri, Dec 18, 7:00 PM", "vie 18 de dic, 7:00 p.m."]);
check("the record line", recordParts({ ...football, games: football.games }, "es"), ["Temporada 2026-27", "Récord 4-6", { text: "Distrito 2-5", place: { place: "6.º", name: "6A Region III District 17" } }]);
check("no district line before district play", recordParts(boysBb, "en"), ["2026-27 season", "Record 10-7"]);
check("a season with games to come and games played is on", sportState(boysBb, now).state, "on");
check("a finished season is over", sportState(football, now).state, "over");

console.log("\nThe page, against the KV fixture (MaxPreps, 2026-12-16):");
const h = await createHarness();
const html = await (await h.get("/sports", { headers: { accept: "text/html" } })).text();
const es = await (await h.get("/es/sports", { headers: { accept: "text/html" } })).text();
const md = await (await h.get("/sports?format=md")).text();
check("the football record", html.includes('<p class="rec"><span class="nw">2026-27</span> season. Record <span class="nw">4-6</span>. District <span class="nw">2-5</span>, 6th in 6A Region III District 17.</p>'), true);
check("Spanish: the placement in Mexican Spanish, the league name marked English", es.includes('Distrito <span class="nw">2-5</span>, 6.º en <span lang="en">6A Region III District 17</span>.'), true);
check("the North Shore row, linked to MaxPreps's game page", html.includes(`<tr><td><time datetime="2026-09-19T00:00:00.000Z">Fri, Sep 18, 7:00 PM</time></td><td><a href="${nsGame.url}">vs North Shore (Houston)</a><span class="kind">District</span></td><td>Home</td><td><span class="res res-l">Lost</span> <span class="nw">0-58</span></td></tr>`), true);
check("Spanish: the opponent's name marked English", es.includes(`<a href="${nsGame.url}">vs <span lang="en">North Shore (Houston)</span></a><span class="kind">Distrito</span>`), true);
check("the Markdown row", md.includes("| Fri, Sep 18, 7:00 PM | vs North Shore (Houston) | Home | District | Lost 0-58 |"), true);
check("each sport links its MaxPreps schedule", html.includes('<a href="https://www.maxpreps.com/tx/crosby/crosby-cougars/basketball/girls/schedule/">Girls basketball on MaxPreps</a>'), true);
check("eight sports", (html.match(/<section class="card sport"/g) || []).length, 8);
check("the live part is kept out of snippets", /<div data-nosnippet>\s*<div class="status" role="status">/.test(html), true);
check("no doubled full stop after p.m.", /p\.m\.(?:<\/time>)?\./.test(es), false);
check("the source is named in the footer", html.includes('Scores and schedules from <a href="https://www.maxpreps.com/tx/crosby/crosby-cougars/">MaxPreps</a>.'), true);
const week = weekWindow({ sports: [{ key: "boys-basketball", games: boysBb.games }] }, now);
check("this week: the Dec 18 game", week.next.map(({ g }) => g.date), ["2026-12-18"]);
check("the last 7 days' results: Kingwood Park (Willis, 7 days 20 hours back, is out)", week.recent.map(({ g }) => `${g.date} ${g.opponent}`), ["2026-12-11 Kingwood Park"]);

console.log(failures ? `\n${failures} FAILED` : "\nSports OK.");
process.exit(failures ? 1 : 0);
