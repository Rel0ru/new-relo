// Inline assets, served byte-for-byte. Kept in their own module and moved
// verbatim: these are template literals holding client-side JS and CSS, and
// their escape sequences (\\uXXXX, \\n) are meaningful to the *shipped* string,
// not to this file. Reformatting them silently ships broken client code that
// `node --check` cannot see. Edit the content, never the framing.

// Service worker (/sw.js) — offline resilience for storm time, when Crosby's
// connectivity is at its flakiest exactly when the site matters most. Served
// as a Worker route (it is a string constant, not a file in public/) with
// `no-cache` so deploys pick up on the next visit. Strategy: precache the
// storm-critical pages at install, then network-first for navigations (always
// fresh online) with the last-good saved copy as the offline fallback, marked
// with when it was saved. Bump CACHE when changing this script's behavior so old
// caches are swept on activate.
// Registered from HOME_SCRIPT (its CSP hash recomputes automatically).
export const SW_SCRIPT = `// crosbynews.com service worker - offline cache of storm-critical pages
// plus severe-alert Web Push (empty wake-up + local composition).
var CACHE = "crosby-v6";
// The push opt-in on /alerts writes the subscriber's language here ("en" or
// "es", key /push-lang). Kept apart from CACHE, and kept by activate.
var PREFS = "crosby-push";
var PRECACHE = ["/", "/alerts", "/es", "/es/alerts", "/manifest.json", "/favicon-32.png"];
// Warning events that earn a push (life-threatening; warnings only, never
// watches/advisories - avoids alert fatigue). Kept in sync with the Worker's
// SEVERE_PUSH_EVENTS.
var PUSH_EVENTS = ["Tornado Warning", "Flash Flood Warning", "Hurricane Warning", "Hurricane Force Wind Warning", "Extreme Wind Warning", "Tropical Storm Warning"];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) { return c.addAll(PRECACHE); }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (keys) { return Promise.all(keys.filter(function (k) { return k !== CACHE && k !== PREFS; }).map(function (k) { return caches.delete(k); })); })
      .then(function () { return self.clients.claim(); })
  );
});

// A saved page says that it is one. /alerts is saved when this worker installs
// and again only when the reader opens it, so offline in a storm its "No alerts
// for Crosby" could be months old, and nothing on the page said so. The note goes
// first in <main>; the class hides every all-clear on the page (base-css.js).
var SAVED_TEXT = {
  en: "No internet connection. This page was saved {time}, and no warning issued since then is on it. For warnings now, use a TV, a radio or NOAA Weather Radio.",
  es: "Sin conexi\\u00f3n a internet. Esta p\\u00e1gina se guard\\u00f3 el {time}, y no muestra ning\\u00fan aviso emitido desde entonces. Para saber qu\\u00e9 hay vigente ahora, usa la televisi\\u00f3n, la radio o NOAA Weather Radio."
};
function savedCopy(res, path) {
  var es = path === "/es" || path.indexOf("/es/") === 0;
  return res.text().then(function (html) {
    var at = Date.parse(res.headers.get("date") || "");
    var time = isNaN(at) ? (es ? "otro d\\u00eda" : "earlier") : new Date(at).toLocaleString(es ? "es-MX" : "en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" }) + " CT";
    var note = '<p class="page-old" role="status">' + SAVED_TEXT[es ? "es" : "en"].replace("{time}", time) + "</p>";
    var headers = new Headers(res.headers);
    headers.delete("content-encoding");
    headers.delete("content-length");
    return new Response(html.replace("<html ", '<html class="is-old" ').replace(/<main[^>]*>/, function (m) { return m + note; }), { status: 200, headers: headers });
  });
}

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // Navigations: network first so pages are always fresh online; cache the
  // successful copy (query-less URLs only, so variants can't bloat the cache)
  // and fall back to it - or to the language hub - when the network dies.
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req).then(function (res) {
        if (res.ok && !url.search) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function (err) {
        // ignoreVary: the content pages send "Vary: Accept", and a navigation's
        // Accept header never equals the precache fetch's "*/*" - without it
        // every offline match misses and falls through to the hub. ignoreSearch:
        // a notification opens /alerts?now=1, which is never saved itself.
        return caches.match(req, { ignoreVary: true, ignoreSearch: true }).then(function (hit) {
          if (hit) return savedCopy(hit, url.pathname);
          var hub = url.pathname === "/es" || url.pathname.indexOf("/es/") === 0 ? "/es" : "/";
          return caches.match(hub, { ignoreVary: true }).then(function (fb) { if (fb) return savedCopy(fb, hub); throw err; });
        });
      })
    );
    return;
  }

  // Precached assets (tab icon, manifest): stale-while-revalidate. Serve the
  // cached copy immediately - still instant, still works offline - but always
  // kick off a background fetch that refreshes it for next time.
  //
  // Plain cache-first was a trap here. The pages in PRECACHE never reach this
  // branch (navigations return above), but /manifest.json and /favicon-32.png do,
  // and cache-first has no expiry: an installed PWA would keep the manifest it
  // downloaded at install FOREVER - wrong name, icons, theme colour or
  // start_url - and the only thing that ever cleared it was bumping CACHE.
  // That failure is silent and invisible on a fresh device, so it would only
  // ever be found by the one user who already installed the app.
  if (PRECACHE.indexOf(url.pathname) !== -1) {
    e.respondWith(
      caches.match(req, { ignoreVary: true }).then(function (hit) {
        var fresh = fetch(req).then(function (res) {
          if (res && res.ok) {
            var copy = res.clone();
            caches.open(CACHE).then(function (c) { c.put(req, copy); });
          }
          return res;
        });
        // Offline with nothing cached is the only case that can reject, and
        // respondWith needs that rejection to surface as a normal failure.
        if (!hit) return fresh;
        e.waitUntil(fresh.catch(function () {}));
        return hit;
      })
    );
  }
});

// Notification art is PNG: icon-192.png is the app icon; notification-badge.png
// is a white silhouette, because Android draws a badge from its alpha channel
// only, in the status bar.
//
// Severe-alert push. The Worker sends an EMPTY wake-up (no encrypted payload),
// so the SW composes the notification here from live data: it asks for the alerts
// NWS lists this minute (?now=1) and shows the severe warning(s) among them.
// userVisibleOnly requires we always show something. Only the wake-up that
// confirms a new subscription, which the opt-in marks just before it subscribes,
// may say that nothing is in effect. Any other means a warning was issued, within
// the hour a push service keeps a wake-up, even when the list does not show it:
// the warning has ended, the fetch failed, or the list lagged. Until the
// 2026-12-23 audit (LIVE-12) those said "No tornado, flash flood or hurricane
// warning is in effect for Crosby right now".
// The subscriber's language, as the opt-in stored it; English when nothing
// was stored (subscriptions made before 2026-12) or Cache Storage fails.
function pushLang() {
  try {
    return caches.open(PREFS)
      .then(function (c) { return c.match("/push-lang"); })
      .then(function (r) { return r ? r.text() : "en"; })
      .then(function (t) { return t === "es" ? "es" : "en"; })
      .catch(function () { return "en"; });
  } catch (err) {
    return Promise.resolve("en");
  }
}
// Hand-written Spanish names for PUSH_EVENTS (the record's ES_EVENT wording);
// the NWS headline itself stays English, so the Spanish body does not quote it.
var PUSH_EVENTS_ES = {
  "Tornado Warning": "Aviso de tornado",
  "Flash Flood Warning": "Aviso de inundaci\\u00f3n repentina",
  "Hurricane Warning": "Aviso de hurac\\u00e1n",
  "Hurricane Force Wind Warning": "Aviso de vientos con fuerza de hurac\\u00e1n",
  "Extreme Wind Warning": "Aviso de vientos extremos",
  "Tropical Storm Warning": "Aviso de tormenta tropical"
};
var PUSH_TEXT = {
  en: {
    lang: "en-US", url: "/alerts?now=1",
    onTitle: "Crosby, TX weather alerts are on",
    onBody: "No tornado, flash flood or hurricane warning is in effect for Crosby right now. This device will be notified when one is issued.",
    onlyOnBody: "This device will be notified when a tornado, flash flood or hurricane warning is issued for Crosby.",
    issuedTitle: "Crosby, TX weather warning",
    issuedBody: "A tornado, flash flood or hurricane warning was issued for Crosby in the last hour. Tap to see what is in effect now."
  },
  es: {
    lang: "es-MX", url: "/es/alerts?now=1",
    onTitle: "Las alertas del clima de Crosby, TX est\\u00e1n activadas",
    onBody: "No hay ning\\u00fan aviso de tornado, inundaci\\u00f3n repentina ni hurac\\u00e1n vigente para Crosby en este momento. Este dispositivo recibir\\u00e1 una notificaci\\u00f3n cuando se emita uno.",
    onlyOnBody: "Este dispositivo recibir\\u00e1 una notificaci\\u00f3n cuando se emita un aviso de tornado, inundaci\\u00f3n repentina o hurac\\u00e1n para Crosby.",
    issuedTitle: "Aviso del clima para Crosby, TX",
    issuedBody: "En la \\u00faltima hora se emiti\\u00f3 un aviso de tornado, inundaci\\u00f3n repentina o hurac\\u00e1n para Crosby. Toca para ver qu\\u00e9 est\\u00e1 vigente ahora.",
    severeBody: "Vigente para Crosby. Toca para ver los detalles y qu\\u00e9 hacer."
  }
};

// One notification per warning: NWS gives each update of a warning a new id,
// and the VTEC office, type and event number stay the same, so an update
// replaces the notification already on the screen instead of adding another.
function alertTag(a) {
  var vtec = a.parameters && a.parameters.VTEC && a.parameters.VTEC[0];
  return vtec ? String(vtec).split(".").slice(2, 6).join(".") : (a.id || a.event);
}

// Whether this is the wake-up the opt-in is waiting for: it leaves the time at
// /push-confirm just before it subscribes. Read once, and only if it is recent.
function confirming() {
  try {
    return caches.open(PREFS).then(function (c) {
      return c.match("/push-confirm").then(function (r) {
        if (!r) return false;
        return Promise.all([r.text(), c.delete("/push-confirm")]).then(function (x) { return Date.now() - Number(x[0]) < 600000; });
      });
    }).catch(function () { return false; });
  } catch (err) {
    return Promise.resolve(false);
  }
}

self.addEventListener("push", function (e) {
  e.waitUntil(Promise.all([pushLang(), confirming()]).then(function (p) {
    var lang = p[0], confirm = p[1], t = PUSH_TEXT[lang];
    function plain(title, body) {
      return self.registration.showNotification(title, {
        body: body, lang: t.lang,
        icon: "/icon-192.png", badge: "/notification-badge.png", tag: "crosby-alert", data: { url: t.url },
      });
    }
    return fetch("/api/weather?now=1", { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (data) {
        var alerts = (data && data.alerts) || [];
        var severe = alerts.filter(function (a) { return PUSH_EVENTS.indexOf(a.event) !== -1; });
        if (!severe.length) return confirm ? plain(t.onTitle, t.onBody) : plain(t.issuedTitle, t.issuedBody);
        return Promise.all(severe.map(function (a) {
          var name = lang === "es" ? (PUSH_EVENTS_ES[a.event] || a.event) : a.event;
          var body = lang === "es" ? t.severeBody : (a.headline || (a.description ? String(a.description).split("\\n")[0] : "Take shelter and follow official guidance."));
          return self.registration.showNotification("\\u26A0\\uFE0F " + name + " - Crosby, TX", {
            body: body, lang: t.lang,
            icon: "/icon-192.png", badge: "/notification-badge.png",
            tag: alertTag(a), renotify: true, requireInteraction: true,
            data: { url: t.url },
          });
        }));
      })
      .catch(function () {
        return confirm ? plain(t.onTitle, t.onlyOnBody) : plain(t.issuedTitle, t.issuedBody);
      });
  }));
});

self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var target = (e.notification.data && e.notification.data.url) || "/alerts?now=1";
  var path = target.split("?")[0];
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      // An open alerts tab is brought forward and loaded again: what it shows can
      // be hours old, and until 2026-12-23 it was only brought forward.
      for (var i = 0; i < list.length; i++) {
        var tab = list[i];
        if (new URL(tab.url).pathname === path && "focus" in tab) {
          return tab.focus().then(function (c) { return (c || tab).navigate(target); }).catch(function () { return self.clients.openWindow(target); });
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    })
  );
});
`;
