// Web Push: the only public route that writes to KV, for tornado and
// flash-flood warnings. Pins three bounds the 2026-11-30 audit (SEC-4) found
// missing: which push hosts a subscription may name, what a subscription
// stores, and that the cron wakes every subscriber, not the first list() page.
// And two the 2026-12-01 audit (SEC-5) found missing: an endpoint is stored
// only once its push service accepts a wake-up, and the store has a cap,
// reported on /api/health.
//
// Run: node scripts/test-push.mjs

import { createHarness } from "./lib/harness.mjs";
import { pushEndpointAllowed, pushSevereAlerts, pushKeyFor, countPushSubscriptions, claimPush, PUSH_PREFIX, PUSH_MAX_SUBSCRIPTIONS, PUSH_MAX_PRUNES, pushEventKey } from "../src/push.js";
import { healthReport, cronRunRecorder, recordCronRun } from "../src/api/health.js";
import { SW_SCRIPT } from "../src/assets/sw-script.js";
import { PUSH_CLIENT_SCRIPT } from "../src/assets/client-scripts.js";

const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const VAPID = { VAPID_PRIVATE_KEY: JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey)), VAPID_PUBLIC_KEY: "test" };
// Every push sent, and the status the push service answers with.
const sent = [];
let pushAnswer = 201;
// createHarness() disables the network; this lets push services through to
// the stub, after each harness is made.
const mockPush = () => {
  globalThis.fetch = async (u) => {
    const url = typeof u === "string" ? u : u.url;
    if (!/push\.apple\.com|fcm\.googleapis\.com|mozilla\.com|windows\.com/.test(url)) throw new Error(`network disabled in tests: ${url}`);
    sent.push(url);
    if (pushAnswer === "network") throw new TypeError("fetch failed");
    return new Response(null, { status: pushAnswer });
  };
};

const failures = [];
const eq = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`); };

// --- the SSRF guard: real browser push services only --------------------------
for (const [url, want] of [
  ["https://fcm.googleapis.com/fcm/send/abc", true],
  ["https://web.push.apple.com/QGxx", true],
  ["https://updates.push.services.mozilla.com/wpush/v2/x", true],
  ["https://wns2-bl2p.notify.windows.com/w/?token=x", true],
  ["https://storage.googleapis.com/bucket/x", false],
  ["https://evil.googleapis.com/x", false],
  ["https://fcm.googleapis.com.example.com/x", false],
  ["http://fcm.googleapis.com/fcm/send/abc", false],
  [`https://fcm.googleapis.com/${"a".repeat(2100)}`, false],
  [42, false],
]) eq(pushEndpointAllowed(url), want, `pushEndpointAllowed(${String(url).slice(0, 60)})`);

// --- subscribe stores the endpoint and the time, nothing the client sent else --
{
  const h = await createHarness();
  Object.assign(h.env, VAPID);
  mockPush();
  const endpoint = "https://web.push.apple.com/QGtest";
  sent.length = 0;
  const r = await h.get("/api/push/subscribe", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ endpoint, keys: { p256dh: "x".repeat(5000), auth: "y" }, extra: "z".repeat(5000) }),
  });
  eq(r.status, 200, "subscribe accepts an Apple endpoint");
  const stored = JSON.parse(h.kv.store.get(await pushKeyFor(endpoint)));
  eq(Object.keys(stored).sort(), ["added", "endpoint"], "subscribe stores only endpoint and added");
  eq(stored.endpoint, endpoint, "the endpoint as sent");
  eq(sent, [endpoint], "subscribe sends one wake-up to the endpoint before storing it");
  const bad = await h.get("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: "https://storage.googleapis.com/x" }) });
  eq(bad.status, 400, "subscribe refuses a non-push Google host");
  // A body is read only up to 64 KB (2026-12-23 audit, SEC-10).
  const before = sent.length;
  const big = await h.get("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: "https://web.push.apple.com/big", keys: { p256dh: "x".repeat(65536) } }) });
  eq([big.status, (await big.json()).error, sent.length - before], [400, "invalid_subscription", 0], "subscribe refuses a body over 64 KB and wakes nobody");
}

// --- subscribe stores an endpoint only once its push service accepts a wake-up ---
{
  const h = await createHarness();
  Object.assign(h.env, VAPID);
  mockPush();
  const subscribe = (endpoint) => h.get("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint }) });
  for (const [answer, status, error] of [[404, 400, "subscription_rejected"], [410, 400, "subscription_rejected"], [400, 400, "subscription_rejected"], [403, 400, "subscription_rejected"], [500, 502, "push_service_unavailable"], [429, 502, "push_service_unavailable"], ["network", 502, "push_service_unavailable"]]) {
    pushAnswer = answer;
    const endpoint = `https://fcm.googleapis.com/fcm/send/never-issued-${answer}`;
    const r = await subscribe(endpoint);
    eq([r.status, (await r.json()).error], [status, error], `push service answers ${answer}: subscribe answers ${status} ${error}`);
    eq(h.kv.store.has(await pushKeyFor(endpoint)), false, `push service answers ${answer}: nothing stored`);
  }
  pushAnswer = 202;
  const ok = await subscribe("https://fcm.googleapis.com/fcm/send/real");
  eq(ok.status, 200, "push service answers 202: stored");
  pushAnswer = 201;
}

// --- the store has a cap; a known endpoint may always re-subscribe ---
{
  eq(PUSH_MAX_SUBSCRIPTIONS, 800, "the cap is 800 subscriptions");
  const h = await createHarness();
  Object.assign(h.env, VAPID);
  mockPush();
  const first = "https://web.push.apple.com/sub0";
  for (let i = 0; i < 800; i++) h.kv.store.set(await pushKeyFor(`https://web.push.apple.com/sub${i}`), JSON.stringify({ endpoint: `https://web.push.apple.com/sub${i}`, added: "2026-12-01T00:00:00.000Z" }));
  eq(await countPushSubscriptions(h.kv), 800, "800 stored subscriptions are counted");
  sent.length = 0;
  const subscribe = (endpoint) => h.get("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint }) });
  const full = await subscribe("https://web.push.apple.com/one-too-many");
  eq([full.status, (await full.json()).error], [503, "subscriptions_full"], "a new endpoint past the cap is refused");
  eq(sent, [], "a refused new endpoint is sent no wake-up");
  eq(h.kv.store.has(await pushKeyFor("https://web.push.apple.com/one-too-many")), false, "a refused new endpoint is not stored");
  eq((await subscribe(first)).status, 200, "a stored endpoint may re-subscribe at the cap");
  h.kv.store.delete(await pushKeyFor("https://web.push.apple.com/sub799"));
  eq((await subscribe("https://web.push.apple.com/one-too-many")).status, 200, "a new endpoint under the cap is stored");

  // The cron counts them once a tick; /api/health reports the count and the cap.
  const run = cronRunRecorder();
  run.pushCount(await countPushSubscriptions(h.kv));
  await recordCronRun(h.env, run);
  const { body } = await healthReport(h.env);
  eq([body.push?.subscriptions, body.push?.max], [800, 800], "/api/health reports the stored count and the cap");
}

// --- the cron wakes every subscriber, across list() pages -------------------
{
  const store = new Map();
  const endpoints = Array.from({ length: 5 }, (_, i) => `https://web.push.apple.com/sub${i}`);
  for (const e of endpoints) store.set(await pushKeyFor(e), JSON.stringify({ endpoint: e, added: "2026-11-30T00:00:00.000Z" }));
  // A stored entry that names a host the guard now refuses is dropped, never posted to.
  store.set(`${PUSH_PREFIX}legacy`, JSON.stringify({ endpoint: "https://storage.googleapis.com/x", added: "2026-01-01T00:00:00.000Z" }));
  const WEATHER = {
    async get(k, type) {
      if (Array.isArray(k)) return new Map(k.map((n) => [n, store.get(n) == null ? null : JSON.parse(store.get(n))]));
      const v = store.get(k); return v == null ? null : type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { store.delete(k); },
    // Two keys a page, like a real namespace past 1,000.
    async list({ prefix = "", cursor } = {}) {
      const all = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      const from = cursor ? Number(cursor) : 0;
      const keys = all.slice(from, from + 2).map((name) => ({ name }));
      const done = from + 2 >= all.length;
      return { keys, list_complete: done, cursor: done ? undefined : String(from + 2) };
    },
  };
  const env = { WEATHER, ...VAPID };
  mockPush();
  sent.length = 0;
  await pushSevereAlerts(env, [{ id: "urn:test:1", event: "Tornado Warning" }]);
  eq(sent.sort(), [...endpoints].sort(), "every subscriber is woken once, across list pages");
  eq(store.has(`${PUSH_PREFIX}legacy`), false, "a stored entry on a refused host is dropped");
}

// --- one wake-up per warning, not per NWS message (2026-12-22 audit, LIVE-10) ---
{
  const h = await createHarness();
  Object.assign(h.env, VAPID);
  mockPush();
  const endpoint = "https://web.push.apple.com/one";
  h.kv.store.set(await pushKeyFor(endpoint), JSON.stringify({ endpoint, added: "2026-12-01T00:00:00.000Z" }));
  const wake = async (alerts) => { sent.length = 0; await pushSevereAlerts(h.env, alerts); return sent.length; };
  const tor = (id, action, etn = "0042", over = {}) => ({ id, event: "Tornado Warning", parameters: { VTEC: [`/O.${action}.KHGX.TO.W.${etn}.261111T0358Z-261111T0430Z/`], ...over } });
  eq(await wake([tor("urn:a", "NEW")]), 1, "a new tornado warning wakes the subscriber");
  eq(await wake([tor("urn:b", "CON")]), 0, "NWS updates it under a new id: no second wake-up");
  eq(await wake([tor("urn:c", "CON", "0042", { tornadoDamageThreat: ["CONSIDERABLE"] })]), 1, "raised to a considerable damage threat: one more");
  eq(await wake([tor("urn:d", "CON", "0042", { tornadoDamageThreat: ["CONSIDERABLE"] }), tor("urn:e", "NEW", "0043")]), 1, "a second warning beside it wakes the subscriber once");
  eq(await wake([]), 0, "both over");
  eq(await wake([{ id: "urn:plain", event: "Tornado Warning" }]), 1, "an alert with no VTEC goes by its id");
  eq(JSON.parse(h.kv.store.get("push_notified")), ["urn:plain"], "only active warnings are remembered");
  eq(pushEventKey(tor("urn:a", "NEW")), "HGX.TO.W.42", "the key: office, type, event number");

  // The check runs every minute, so two runs can hold the same old copy of KV's
  // set. The claim in D1 lets only the first of them push (2026-12-23 audit).
  h.kv.store.delete("push_notified");
  eq(await wake([tor("urn:f", "CON", "0043")]), 0, "KV has forgotten the warning: D1 has not, so nobody is woken again");
  const claims = await Promise.all([1, 2, 3].map(() => claimPush(h.env, "HGX.FF.W.7")));
  eq(claims.filter(Boolean).length, 1, "three runs ask at once: one gets the warning");
  const now = Date.now();
  eq([await claimPush(h.env, "HGX.FF.W.7", now + 29 * 86400000), await claimPush(h.env, "HGX.FF.W.7", now + 31 * 86400000)], [false, true], "event numbers start over each year: a claim over 30 days old does not block the next");
  h.kv.store.delete("push_notified");
  const err = console.error; console.error = () => {};
  const db = h.env.DB; h.env.DB = { prepare() { throw new Error("D1_ERROR"); } };
  eq(await wake([tor("urn:g", "NEW", "0044")]), 1, "D1 is down: the warning still goes out");
  h.env.DB = db; console.error = err;
  eq(await wake([tor("urn:h", "UPG", "0045"), tor("urn:i", "CAN", "0046")]), 0, "a warning NWS has replaced or cancelled wakes nobody");
}

// --- a wake-up the push service could not take is tried once more ---------------
// It was lost before the 2026-12-23 audit (LIVE-13): the warning was already
// marked as pushed. And six go out at a time, so the last of 800 is not a minute
// behind the first.
{
  const h = await createHarness();
  Object.assign(h.env, VAPID);
  const url = (i) => `https://web.push.apple.com/r${i}`;
  for (let i = 0; i < 20; i++) h.kv.store.set(await pushKeyFor(url(i)), JSON.stringify({ endpoint: url(i), added: "2026-12-01T00:00:00.000Z" }));
  const tries = {};
  let open = 0, most = 0;
  const status = (u) => ({ [url(1)]: [503, 201], [url(2)]: [429, 429], [url(3)]: [410] })[u]?.[tries[u] - 1] ?? 201;
  globalThis.fetch = async (u) => { tries[u] = (tries[u] ?? 0) + 1; most = Math.max(most, ++open); await new Promise((r) => setTimeout(r, 2)); open--; if (u === url(4) && tries[u] === 1) throw new TypeError("network"); return new Response(null, { status: status(u) }); };
  const err = console.error; console.error = () => {};
  await pushSevereAlerts(h.env, [{ id: "urn:retry", event: "Flash Flood Warning" }]);
  console.error = err;
  eq([tries[url(0)], tries[url(1)], tries[url(2)], tries[url(3)], tries[url(4)]], [1, 2, 2, 1, 2], "accepted: once. 503, 429 and no answer: once more, and no further. Gone: once");
  eq([h.kv.store.has(await pushKeyFor(url(3))), h.kv.store.has(await pushKeyFor(url(2)))], [false, true], "only the one that is gone is removed");
  eq(most, 6, "six at a time");
}

// --- the dispatch's KV budget at the cap (2026-12-15 audit, SEC-6) ---
// KV allows 1,000 operations per invocation and the dispatch runs mid-tick.
// One get() per subscription spent 800 of them; bulk reads of 100 make it 8,
// and prunes stop at 100 a dispatch so a mass expiry cannot eat the budget.
{
  const store = new Map();
  const ops = { list: 0, get: 0, bulkGet: 0, delete: 0, keysPerGet: [] };
  for (let i = 0; i < PUSH_MAX_SUBSCRIPTIONS; i++) {
    const e = `https://fcm.googleapis.com/fcm/send/s${i}`;
    store.set(await pushKeyFor(e), JSON.stringify({ endpoint: e, added: "2026-11-30T00:00:00.000Z" }));
  }
  store.set(`${PUSH_PREFIX}broken`, "{not json");
  const WEATHER = {
    async get(k, type) {
      if (Array.isArray(k)) {
        ops.bulkGet++; ops.keysPerGet.push(k.length);
        if (k.length > 100) throw new Error("more than 100 keys");
        const vals = k.map((n) => store.get(n));
        if (vals.some((v) => v != null && !/^\{"/.test(v))) throw new Error("KV bulk get: a value is not JSON");
        return new Map(k.map((n, i) => [n, vals[i] == null ? null : JSON.parse(vals[i])]));
      }
      if (k.startsWith(PUSH_PREFIX)) ops.get++; // not the notified-set read
      const v = store.get(k);
      if (v == null) return null;
      if (type !== "json") return v;
      try { return JSON.parse(v); } catch { throw new SyntaxError("bad json"); }
    },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { ops.delete++; store.delete(k); },
    async list({ prefix = "" } = {}) {
      ops.list++;
      return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).sort().map((name) => ({ name })), list_complete: true };
    },
  };
  const env = { WEATHER, ...VAPID };
  const signals = [];
  globalThis.fetch = async (u, init) => { signals.push(init?.signal instanceof AbortSignal); sent.push(String(u)); return new Response(null, { status: 410 }); };
  sent.length = 0;
  await pushSevereAlerts(env, [{ id: "urn:test:cap", event: "Tornado Warning" }]);
  eq(sent.length, PUSH_MAX_SUBSCRIPTIONS, "at the cap, every subscriber is still woken");
  eq(Math.max(...ops.keysPerGet), 100, "subscriptions are read 100 to a bulk get");
  eq(ops.get, 100, "only the one batch holding a non-JSON value falls back to single reads");
  eq(ops.delete, PUSH_MAX_PRUNES, "prunes stop at PUSH_MAX_PRUNES a dispatch, though every push answered 410");
  eq(ops.list + ops.bulkGet + ops.get + ops.delete <= 220, true, `the dispatch's KV operations stay far under 1,000 (${ops.list + ops.bulkGet + ops.get + ops.delete})`);
  eq(signals.every(Boolean) && signals.length === PUSH_MAX_SUBSCRIPTIONS, true, "every push is sent with a timeout signal");
}

// Cache Storage, as the page and the service worker share it.
function cacheStub(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    m,
    open: async (name) => ({
      put: async (k, r) => { m.set(`${name}${k}`, await r.text()); },
      match: async (k) => (m.has(`${name}${k}`) ? new Response(m.get(`${name}${k}`)) : undefined),
      delete: async (k) => m.delete(`${name}${k}`),
    }),
    delete: async (name) => { for (const k of [...m.keys()]) if (k.startsWith(`${name}/`)) m.delete(k); return true; },
    keys: async () => [...new Set([...m.keys()].map((k) => k.split("/")[0]))],
  };
}

// --- Spanish notifications for a subscriber from /es/alerts (2026-12-15 audit, UI-13) ---
{
  // The opt-in marks its own wake-up at /push-confirm just before subscribing.
  const NOW = String(Date.now());
  const asked = [];
  const notify = async (weather, caches) => {
    const listeners = {};
    const shown = [];
    const self = {
      addEventListener: (type, fn) => { listeners[type] = fn; },
      registration: { showNotification: async (title, opts) => { shown.push({ title, body: opts.body, url: opts.data.url, lang: opts.lang }); } },
      clients: {}, skipWaiting: async () => {},
    };
    const swFetch = async (u, init) => { asked.push([u, init]); return weather === "offline" ? Promise.reject(new TypeError("offline")) : new Response(JSON.stringify(weather)); };
    new Function("self", "fetch", "caches", SW_SCRIPT)(self, swFetch, caches);
    let wait;
    listeners.push({ waitUntil: (p) => { wait = p; } });
    await wait;
    return shown;
  };
  const es = () => cacheStub({ "crosby-push/push-lang": "es" });
  const esNew = () => cacheStub({ "crosby-push/push-lang": "es", "crosby-push/push-confirm": NOW });
  eq(await notify({ alerts: [] }, esNew()), [{ title: "Las alertas del clima de Crosby, TX están activadas", body: "No hay ningún aviso de tornado, inundación repentina ni huracán vigente para Crosby en este momento. Este dispositivo recibirá una notificación cuando se emita uno.", url: "/es/alerts?now=1", lang: "es-MX" }], "es: the confirmation is Spanish and opens /es/alerts");
  eq(asked[0], ["/api/weather?now=1", { cache: "no-store" }], "the worker asks for the list NWS has this minute");
  eq(await notify({ alerts: [] }, es()), [{ title: "Aviso del clima para Crosby, TX", body: "En la última hora se emitió un aviso de tornado, inundación repentina o huracán para Crosby. Toca para ver qué está vigente ahora.", url: "/es/alerts?now=1", lang: "es-MX" }], "es: a warning's wake-up that finds no warning says one was issued");
  eq(await notify({ alerts: [{ id: "t", event: "Tornado Warning", headline: "Tornado Warning issued for Crosby" }] }, es()), [{ title: "⚠️ Aviso de tornado - Crosby, TX", body: "Vigente para Crosby. Toca para ver los detalles y qué hacer.", url: "/es/alerts?now=1", lang: "es-MX" }], "es: a tornado warning is named in Spanish, without the English headline");
  eq((await notify({ alerts: [{ id: "f", event: "Flash Flood Warning" }] }, es()))[0].title, "⚠️ Aviso de inundación repentina - Crosby, TX", "es: a flash flood warning, with its accent intact");
  eq((await notify("offline", es()))[0].title, "Aviso del clima para Crosby, TX", "es: the fetch fails, in Spanish");
  eq((await notify({ alerts: [] }, cacheStub()))[0].url, "/alerts?now=1", "nothing stored (an older subscription): English, /alerts");
  eq((await notify({ alerts: [{ id: "t", event: "Tornado Warning", headline: "H" }] }, cacheStub({ "crosby-push/push-lang": "en" })))[0], { title: "⚠️ Tornado Warning - Crosby, TX", body: "H", url: "/alerts?now=1", lang: "en-US" }, "en stored: English with the NWS headline");
  // An update of a warning (new id, same VTEC event) replaces its notification.
  {
    const listeners = {};
    const tags = [];
    const self = { addEventListener: (type, fn) => { listeners[type] = fn; }, registration: { showNotification: async (t, o) => { tags.push(o.tag); } }, clients: {}, skipWaiting: async () => {} };
    const alerts = [{ id: "urn:b", event: "Tornado Warning", parameters: { VTEC: ["/O.CON.KHGX.TO.W.0042.000000T0000Z-261111T0430Z/"] } }, { id: "urn:plain", event: "Flash Flood Warning" }];
    new Function("self", "fetch", "caches", SW_SCRIPT)(self, async () => new Response(JSON.stringify({ alerts })), cacheStub());
    let wait; listeners.push({ waitUntil: (p) => { wait = p; } }); await wait;
    eq(tags, ["KHGX.TO.W.0042", "urn:plain"], "a notification is tagged by the warning's VTEC event, or by id without one");
  }
  // activate keeps the language: it clears every cache but the page cache and this one.
  const all = cacheStub({ "crosby-push/push-lang": "es", "crosby-v5/x": "old", "crosby-v6/y": "page" });
  const listeners = {};
  new Function("self", "fetch", "caches", SW_SCRIPT)({ addEventListener: (t, fn) => { listeners[t] = fn; }, clients: { claim: async () => {} }, skipWaiting: async () => {} }, async () => new Response(""), all);
  let wait; listeners.activate({ waitUntil: (p) => { wait = p; } }); await wait;
  eq([...all.m.keys()].sort(), ["crosby-push/push-lang", "crosby-v6/y"], "activate drops old page caches and keeps the stored language");
}

// --- the service worker's answer to a wake-up, run from the real /sw.js text ---
// "No warning is in effect" is said to one wake-up only, the one that confirms a
// new subscription. It was said to any wake-up that found no warning, and the
// list a phone is served can be a minute behind the warning that woke it
// (2026-12-23 audit, LIVE-12).
{
  const ISSUED = [["Crosby, TX weather warning", "A tornado, flash flood or hurricane warning was issued for Crosby in the last hour. Tap to see what is in effect now."]];
  const notify = async (weather, caches = cacheStub()) => {
    const listeners = {};
    const shown = [];
    const self = {
      addEventListener: (type, fn) => { listeners[type] = fn; },
      registration: { showNotification: async (title, opts) => { shown.push([title, opts.body]); } },
      clients: {},
      skipWaiting: async () => {},
    };
    const swFetch = async () => (weather === "offline" ? Promise.reject(new TypeError("offline")) : new Response(JSON.stringify(weather)));
    new Function("self", "fetch", "caches", SW_SCRIPT)(self, swFetch, caches);
    let wait;
    listeners.push({ waitUntil: (p) => { wait = p; } });
    await wait;
    return shown;
  };
  const ON = [["Crosby, TX weather alerts are on", "No tornado, flash flood or hurricane warning is in effect for Crosby right now. This device will be notified when one is issued."]];
  const marked = (agoMin) => cacheStub({ "crosby-push/push-confirm": String(Date.now() - agoMin * 60000) });
  eq(await notify({ alerts: [] }, marked(0)), ON, "the opt-in's own wake-up, nothing in effect: alerts are on");
  eq(await notify({ alerts: [{ id: "a", event: "Heat Advisory", headline: "Heat Advisory issued" }] }, marked(0)), ON, "an advisory is not a severe warning");
  eq(await notify("offline", marked(0)), [["Crosby, TX weather alerts are on", "This device will be notified when a tornado, flash flood or hurricane warning is issued for Crosby."]], "…the fetch fails: alerts are on, with nothing said about what is in effect");
  const once = marked(0);
  await notify({ alerts: [] }, once);
  eq(await notify({ alerts: [] }, once), ISSUED, "the mark is good for one wake-up");
  eq(await notify({ alerts: [] }, marked(11)), ISSUED, "and for ten minutes");
  eq(await notify({ alerts: [] }), ISSUED, "a warning's wake-up, and the list shows none: it says one was issued");
  eq(await notify({ alerts: [{ id: "a", event: "Heat Advisory" }] }), ISSUED, "…the same beside an advisory");
  eq(await notify({ alerts: [] }, {}), ISSUED, "…and when Cache Storage fails");
  eq((await notify({ alerts: [{ id: "t", event: "Tornado Warning", headline: "Tornado Warning issued for Crosby" }] }))[0][1], "Tornado Warning issued for Crosby", "a severe warning shows its headline");
  eq(await notify("offline"), ISSUED, "the fetch fails: a warning was issued");

  // Tapping it loads the alerts again in a tab that already has them open.
  const tap = async (tabs, url = "/alerts?now=1") => {
    const did = [];
    const listeners = {};
    const client = (u, ok = true) => { const c = { url: u, focus: async () => { did.push(`focus ${u}`); return c; }, navigate: async (to) => { if (!ok) throw new TypeError("not controlled"); did.push(`navigate ${to}`); return c; } }; return c; };
    const self = { addEventListener: (type, fn) => { listeners[type] = fn; }, clients: { matchAll: async () => tabs.map(([u, ok]) => client(u, ok)), openWindow: async (u) => { did.push(`open ${u}`); } }, skipWaiting: async () => {} };
    new Function("self", "fetch", "caches", SW_SCRIPT)(self, async () => new Response(""), cacheStub());
    let wait;
    listeners.notificationclick({ notification: { close() {}, data: { url } }, waitUntil: (p) => { wait = p; } });
    await wait;
    return did;
  };
  eq(await tap([["https://crosbynews.com/water"], ["https://crosbynews.com/alerts"]]), ["focus https://crosbynews.com/alerts", "navigate /alerts?now=1"], "an open alerts tab is brought forward and loaded again");
  eq(await tap([["https://crosbynews.com/es/alerts"]]), ["open /alerts?now=1"], "the Spanish page is another page");
  eq(await tap([["https://crosbynews.com/alerts", false]]), ["focus https://crosbynews.com/alerts", "open /alerts?now=1"], "a tab the worker does not control: a new one");
  eq(await tap([]), ["open /alerts?now=1"], "no tab open");
}

// --- the opt-in button, run from the real inline script ---
// When the site refuses a subscription, the browser's own copy is dropped too,
// so a later visit cannot read it as alerts being on.
{
  const optIn = async (answer, { lang = "en", caches, unsubscribeAfter = false } = {}) => {
    const node = () => ({ textContent: "", hidden: false, dataset: {}, setAttribute() {}, addEventListener(type, fn) { this.on = fn; } });
    const desc = node(), btn = node(), status = node();
    const el = { dataset: { on: "ON", off: "OFF", sub: "Turn on", unsub: "Turn off", error: "ERROR", blocked: "BLOCKED" }, hidden: true, querySelector: (q) => ({ ".push-desc": desc, ".push-btn": btn, ".push-status": status })[q] };
    const document = { getElementById: (id) => (id === "push-optin" ? el : null), documentElement: { lang } };
    let unsubscribed = 0;
    let langAtSubscribe;
    let markedAtSubscribe;
    let stored = null;
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/x", unsubscribe: async () => { unsubscribed++; stored = null; return true; }, toJSON() { return { endpoint: this.endpoint }; } };
    const reg = { pushManager: { getSubscription: async () => stored, subscribe: async () => { stored = sub; return sub; } } };
    const navigator = { serviceWorker: { register: async () => {}, ready: Promise.resolve(reg) }, userAgent: "test" };
    const window = { PushManager: {}, Notification: {} };
    const Notification = { requestPermission: async () => "granted" };
    const fetch = async (u) => {
      if (u === "/api/push/vapid-key") return new Response(JSON.stringify({ key: "AAAA" }));
      if (u === "/api/push/subscribe" && caches) {
        langAtSubscribe = caches.m.get("crosby-push/push-lang") ?? null;
        markedAtSubscribe = Math.abs(Date.now() - Number(caches.m.get("crosby-push/push-confirm") ?? 0)) < 60000;
      }
      if (answer === "network") throw new TypeError("offline");
      return new Response(JSON.stringify({}), { status: answer });
    };
    new Function("document", "navigator", "window", "Notification", "fetch", "atob", "caches", PUSH_CLIENT_SCRIPT)(document, navigator, window, Notification, fetch, atob, caches);
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
    await btn.on();
    if (unsubscribeAfter) await btn.on();
    const base = { unsubscribed, browserCopy: stored != null, desc: desc.textContent, status: status.textContent };
    return caches ? { ...base, langAtSubscribe, markedAtSubscribe, langStored: caches.m.get("crosby-push/push-lang") ?? null } : base;
  };
  eq(await optIn(200), { unsubscribed: 0, browserCopy: true, desc: "ON", status: "" }, "stored: the button says alerts are on");
  for (const answer of [502, 503, 400, "network"]) {
    eq(await optIn(answer), { unsubscribed: 1, browserCopy: false, desc: "OFF", status: "ERROR" }, `refused (${answer}): the browser's subscription is dropped and the error shown`);
  }
  // The subscriber's language reaches the service worker (2026-12-15 audit,
  // UI-13), stored BEFORE the subscribe call, whose confirming wake-up is
  // shown before the call returns.
  eq(await optIn(200, { lang: "es-MX", caches: cacheStub() }), { unsubscribed: 0, browserCopy: true, desc: "ON", status: "", langAtSubscribe: "es", markedAtSubscribe: true, langStored: "es" }, "/es/alerts: Spanish and the mark for the confirming wake-up are stored before the subscribe call");
  eq((await optIn(200, { lang: "en", caches: cacheStub() })).langAtSubscribe, "en", "/alerts: English is stored");
  eq((await optIn(503, { lang: "es-MX", caches: cacheStub() })).langStored, null, "refused: the stored language is dropped with the subscription");
  eq((await optIn(200, { lang: "es-MX", caches: cacheStub(), unsubscribeAfter: true })).langStored, null, "turned off: the stored language is dropped");
}

if (failures.length) {
  console.error(`Push checks failed (${failures.length}):\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log("Push OK: push-service hosts only, stored only after a wake-up is accepted, capped at 800 and counted on /api/health, endpoint and date stored, every subscriber woken across list pages.");
