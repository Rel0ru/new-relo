// Opt-in Web Push for life-threatening warnings only.
//
// Design: the Worker sends an EMPTY VAPID-authenticated wake-up — no encrypted
// payload, which sidesteps the ECDH/HKDF/AES-GCM payload encryption entirely —
// and the service worker composes the notification locally from /api/weather.
// Only an anonymous endpoint and the time it was added are stored, one KV
// entry per subscription under the `push:` prefix; dead ones are pruned on
// 404/410. The browser's encryption keys are not kept: an empty wake-up never
// uses them, and storing them as sent was an unbounded write on a public route
// (2026-11-30 audit, SEC-4).
//
// SEVERE_PUSH_EVENTS is kept in sync BY HAND with PUSH_EVENTS in SW_SCRIPT.
// Changing one means changing both.
//
// pushEndpointAllowed() is an SSRF guard, not a formality: the cron POSTs to
// whatever endpoint was stored, so an arbitrary URL here would be a
// server-side request forgery primitive. Do not relax it to 'any https URL'.
//
// The store is bounded in the Worker, not by the zone's rate-limit rule, which
// /api/push/subscribe shares with /mcp at the MCP threshold (2026-12-01 audit,
// SEC-5): an endpoint is stored only after its push service accepts a wake-up
// (so an endpoint no push service issued is never stored), and new ones are
// refused past PUSH_MAX_SUBSCRIPTIONS.

import { parseVtec } from "./record.js";
import { alertInEffect } from "./lib/alert-status.js";

export const PUSH_PREFIX = "push:";
export const PUSH_NOTIFIED_KEY = "push_notified"; // pushEventKey()s of the warnings in effect, already pushed
// Warnings that earn a push — warnings only, never watches/advisories. Kept in
// sync with PUSH_EVENTS in SW_SCRIPT.
export const SEVERE_PUSH_EVENTS = new Set([
  "Tornado Warning",
  "Flash Flood Warning",
  "Hurricane Warning",
  "Hurricane Force Wind Warning",
  "Extreme Wind Warning",
  "Tropical Storm Warning",
]);
// SSRF guard: the cron POSTs to whatever endpoint a subscription stored, so we
// only ever accept real browser push-service hosts. Without this, a crafted
// subscribe body could turn our cron into an SSRF vector.
export const PUSH_HOST_ALLOW = [
  /^fcm\.googleapis\.com$/, // FCM (Chrome/Edge/Android); not any googleapis.com host
  /\.push\.apple\.com$/, // Safari/iOS
  /\.notify\.windows\.com$/, // legacy Edge/Windows
  /\.push\.services\.mozilla\.com$/, // Firefox
];
export const PUSH_ENDPOINT_MAX = 2048;
export function pushEndpointAllowed(endpoint) {
  if (typeof endpoint !== "string" || endpoint.length > PUSH_ENDPOINT_MAX) return false;
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && PUSH_HOST_ALLOW.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

// The most subscriptions stored. The cron's dispatch reads each subscription
// from KV inside one invocation, and Cloudflare documents 1,000 KV operations
// per invocation (developers.cloudflare.com/kv/platform/limits, read
// 2026-12-01; its Workers limits page allows 10,000 subrequests). 800 leaves
// the rest of the tick room under the stricter figure, so a full store never
// stops a warning's dispatch part-way.
export const PUSH_MAX_SUBSCRIPTIONS = 800;

// Stored subscriptions, counted page by page, stopping once `stopAt` is reached.
export async function countPushSubscriptions(kv, stopAt = Infinity) {
  let n = 0;
  let cursor;
  do {
    const page = await kv.list({ prefix: PUSH_PREFIX, cursor });
    n += page.keys.length;
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor && n < stopAt);
  return n;
}

// Store a subscription: { status, body } for the route. Refused when the
// endpoint is not a push service's, when the store is full and this endpoint
// is new, or when the push service does not accept a wake-up for it. The
// wake-up is the one the cron sends; the service worker answers it with a
// notification that alerts are on (no severe warning being active), so the
// subscriber sees one confirmation.
export async function subscribePush(env, sub) {
  if (!sub || typeof sub.endpoint !== "string" || !pushEndpointAllowed(sub.endpoint)) return { status: 400, body: { error: "invalid_subscription" } };
  const key = await pushKeyFor(sub.endpoint);
  const known = (await env.WEATHER.get(key)) != null;
  if (!known && (await countPushSubscriptions(env.WEATHER, PUSH_MAX_SUBSCRIPTIONS)) >= PUSH_MAX_SUBSCRIPTIONS) {
    return { status: 503, body: { error: "subscriptions_full" } };
  }
  const pushed = await sendPush({ endpoint: sub.endpoint }, env);
  if (pushed === 0 || pushed === 429 || pushed >= 500) return { status: 502, body: { error: "push_service_unavailable" } };
  if (pushed < 200 || pushed >= 300) return { status: 400, body: { error: "subscription_rejected" } };
  await env.WEATHER.put(key, JSON.stringify({ endpoint: sub.endpoint, added: new Date().toISOString() }));
  return { status: 200, body: { ok: true } };
}

// Only the encode direction is needed: the JWT and the public key are built
// here, never parsed here. (A decode helper lived alongside this one until the
// 2026-08-01 audit — it was the leftover of a payload-encryption path this
// design deliberately avoids, and nothing ever called it.)
export const bytesToB64url = (bytes) => {
  let bin = "";
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
export const b64urlJson = (obj) => bytesToB64url(new TextEncoder().encode(JSON.stringify(obj)));

// Build a VAPID Authorization header for a given push endpoint. Signs a short
// ES256 JWT (WebCrypto ECDSA P-256 already yields the raw r||s form JWS wants,
// so no DER unwrapping) with the private JWK secret. Returns null if the
// VAPID secrets aren't configured, so the whole feature no-ops safely.
export async function vapidAuth(endpoint, env) {
  if (!env.VAPID_PRIVATE_KEY || !env.VAPID_PUBLIC_KEY) return null;
  const { origin } = new URL(endpoint);
  const jwk = JSON.parse(env.VAPID_PRIVATE_KEY);
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const header = b64urlJson({ typ: "JWT", alg: "ES256" });
  const payload = b64urlJson({ aud: origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "mailto:security@crosbynews.com" });
  const unsigned = `${header}.${payload}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned));
  const jwt = `${unsigned}.${bytesToB64url(sig)}`;
  return { Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}` };
}

// Send one empty wake-up. 201/202 = accepted; 404/410 = subscription gone
// (caller prunes). Returns the HTTP status (or 0 on network error or timeout).
// A push service that holds the connection open would delay the subscribers
// behind it, so each send gets PUSH_SEND_TIMEOUT_MS (2026-12-15 audit, SEC-6).
export const PUSH_SEND_TIMEOUT_MS = 10000;
export async function sendPush(subscription, env) {
  try {
    const headers = await vapidAuth(subscription.endpoint, env);
    if (!headers) return 0;
    const res = await fetch(subscription.endpoint, {
      method: "POST",
      headers: { ...headers, TTL: "3600", "Content-Length": "0", Urgency: "high" },
      signal: AbortSignal.timeout(PUSH_SEND_TIMEOUT_MS),
    });
    return res.status;
  } catch (e) {
    console.error("push send failed:", e && e.message);
    return 0;
  }
}

// A stable KV key for a subscription (hash of its endpoint), so re-subscribing
// the same browser overwrites rather than duplicates.
export async function pushKeyFor(endpoint) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return PUSH_PREFIX + [...new Uint8Array(buf)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// One key per warning, not per message. NWS gives every update of a warning a
// new alert id, and the dedupe went by id until 2026-12-22, so a tropical storm
// warning updated every few hours for two days would have woken every
// subscriber each time (audit LIVE-10). The VTEC line's office, type and event
// number stay the same for the warning's whole life. A tornado or flash flood
// warning raised to "considerable" or "catastrophic" is worth a second
// notification, so the damage threat is part of the key. An alert with no VTEC
// falls back to its id. The service worker tags notifications the same way.
export function pushEventKey(a) {
  const v = parseVtec(a?.parameters?.VTEC?.[0]);
  if (!v) return a?.id ?? null;
  const threat = a.parameters.tornadoDamageThreat?.[0] || a.parameters.flashFloodDamageThreat?.[0];
  return [v.wfo, v.phenomena, v.significance, v.etn, threat].filter(Boolean).join(".");
}

// Take a warning for this run: true for the first to ask, false once another run
// has it (push_sent, migrations/0011). VTEC event numbers start over each year,
// so a claim older than 30 days is another warning's. When D1 cannot answer, push:
// a second notification is better than none.
const PUSH_CLAIM_DAYS = 30;
export async function claimPush(env, key, now = Date.now()) {
  if (!env.DB) return true;
  try {
    const { meta } = await env.DB.prepare("INSERT INTO push_sent (key, at) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET at = excluded.at WHERE push_sent.at < ?3")
      .bind(key, new Date(now).toISOString(), new Date(now - PUSH_CLAIM_DAYS * 86400000).toISOString())
      .run();
    return meta.changes > 0;
  } catch (e) {
    console.error("push claim failed:", e && e.message);
    return true;
  }
}

// Cron hook, every minute: if any NEW severe warning is in effect, wake every
// subscriber once. An ongoing warning does not notify again, on the next minute
// or on an NWS update: KV remembers the warnings in effect, and claimPush()
// settles two runs that read KV at the same moment. Prunes dead subscriptions.
export async function pushSevereAlerts(env, alerts) {
  if (!env.VAPID_PRIVATE_KEY) return; // feature not configured
  const severe = (alerts ?? []).filter((a) => SEVERE_PUSH_EVENTS.has(a.event) && alertInEffect(a));
  const activeKeys = [...new Set(severe.map(pushEventKey).filter(Boolean))];
  let notified = [];
  try {
    notified = (await env.WEATHER.get(PUSH_NOTIFIED_KEY, "json")) || [];
  } catch {}
  const fresh = [];
  for (const k of activeKeys) if (!notified.includes(k) && (await claimPush(env, k))) fresh.push(k);
  // Always reconcile the notified set to the warnings active now, so one that
  // clears and is later issued again can notify again.
  const nextNotified = activeKeys.slice();
  if (JSON.stringify(nextNotified.sort()) !== JSON.stringify([...notified].sort())) {
    await env.WEATHER.put(PUSH_NOTIFIED_KEY, JSON.stringify(nextNotified));
  }
  if (!fresh.length) return; // nothing new to announce

  // Every subscription, page by page: one list() returns at most 1,000 keys,
  // and the rest would never be woken.
  //
  // KV allows 1,000 operations per invocation, and this runs mid-tick with the
  // feed writes after it. One get() per subscription spent up to 800 of them
  // at the cap, so a dispatch that also pruned a few hundred dead entries
  // could fail the writes that follow (2026-12-15 audit, SEC-6). A bulk get()
  // of up to 100 keys counts as one operation, and prunes stop at
  // PUSH_MAX_PRUNES a dispatch (the rest go next time): at 800 subscriptions
  // the dispatch now costs at most 1 list + 8 gets + 100 deletes.
  //
  // PUSH_PARALLEL sends at a time, the most connections a Worker may hold open:
  // one after another, 800 subscribers would take over a minute. A send the push
  // service refused for the moment (no answer, 429, 5xx) is tried once more at
  // the end; until the 2026-12-23 audit it was lost, because the warning was
  // already marked as pushed (LIVE-13).
  let cursor;
  let prunes = 0;
  const prune = async (name) => {
    if (prunes >= PUSH_MAX_PRUNES) return;
    prunes++;
    await env.WEATHER.delete(name);
  };
  const again = [];
  const wake = async (list, retry) => {
    for (let i = 0; i < list.length; i += PUSH_PARALLEL) {
      await Promise.all(
        list.slice(i, i + PUSH_PARALLEL).map(async ([name, sub]) => {
          const status = await sendPush(sub, env);
          if (status === 404 || status === 410) await prune(name); // gone
          else if (retry && (status === 0 || status === 429 || status >= 500)) again.push([name, sub]);
        }),
      );
    }
  };
  do {
    const page = await env.WEATHER.list({ prefix: PUSH_PREFIX, cursor });
    const names = page.keys.map((k) => k.name);
    for (let i = 0; i < names.length; i += PUSH_BULK_GET) {
      const subs = await getJsonBulk(env.WEATHER, names.slice(i, i + PUSH_BULK_GET));
      const good = ([, sub]) => sub && sub.endpoint && pushEndpointAllowed(sub.endpoint);
      for (const entry of subs) if (!good(entry)) await prune(entry[0]);
      await wake(subs.filter(good), true);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  await wake(again, false);
}

export const PUSH_BULK_GET = 100; // KV's limit for one bulk get()
export const PUSH_PARALLEL = 6;
export const PUSH_MAX_PRUNES = 100;

// Up to 100 keys in one KV read, as [name, value] pairs in the order asked.
// A bulk read fails as a whole if one value is not JSON, so that batch falls
// back to one read per key, where a bad value reads as null and is pruned.
export async function getJsonBulk(kv, names) {
  if (!names.length) return [];
  try {
    const map = await kv.get(names, "json");
    if (map instanceof Map) return names.map((n) => [n, map.get(n) ?? null]);
  } catch {}
  const out = [];
  for (const n of names) {
    let v = null;
    try {
      v = await kv.get(n, "json");
    } catch {}
    out.push([n, v]);
  }
  return out;
}
