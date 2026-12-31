/* CCL Market Desk — service worker
 * Scope: /ccl/ only (relative to this file). GitHub Pages static hosting.
 *
 *  - data.json          : network-first (cache: "no-store") → update cache on success → cache fallback
 *                         (auto-refreshed at 08:00 / 16:30 KST, must never be pinned to old values)
 *  - notices.json       : network-first (cache: "no-store") → cache fallback
 *                         (new notices / events must show as soon as they are published)
 *  - navigation / HTML  : network-first → cache fallback
 *  - other static files : stale-while-revalidate
 */
"use strict";

var VERSION = "v11";
var CACHE_PREFIX = "ccl-desk-";
var CACHE = CACHE_PREFIX + VERSION;
var SCOPE_URL = new URL(self.registration.scope);
var SCOPE_PATH = SCOPE_URL.pathname; // "/ccl/"
var DATA_URL = new URL("data.json", SCOPE_URL).href;
var NOTICES_URL = new URL("notices.json", SCOPE_URL).href;
var SHELL_URL = new URL("./", SCOPE_URL).href;

var SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./logo.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-512-maskable.png",
  "./icons/apple-touch-icon.png",
  "./favicon.ico",
  "./payda/notice.png",
  "./notices.json"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      // addAll fails the whole install if one entry 404s; add individually and tolerate misses.
      return Promise.all(
        SHELL.map(function (path) {
          return cache.add(new Request(path, { cache: "reload" })).catch(function () {});
        })
      );
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (key) {
          if (key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE) return caches.delete(key);
        })
      );
    }).then(function () { return self.clients.claim(); })
  );
});

function offlineJson() {
  return new Response("{}", {
    status: 503,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}

/* data.json: always go to network first, never serve stale HTML-fallback defaults as final. */
function dataNetworkFirst(event) {
  return caches.open(CACHE).then(function (cache) {
    return fetch(event.request.url, { cache: "no-store", credentials: "same-origin" })
      .then(function (res) {
        if (res && res.ok) {
          // store under a canonical key (without the ?ts cache-buster) so fallback always hits
          cache.put(DATA_URL, res.clone()).catch(function () {});
          return res;
        }
        return cache.match(DATA_URL).then(function (cached) {
          return cached || res;
        });
      })
      .catch(function () {
        return cache.match(DATA_URL).then(function (cached) {
          return cached || offlineJson();
        });
      });
  });
}

/* notices.json: 공지·이벤트 목록 — always network-first, never serve a stale list. */
function noticesNetworkFirst(event) {
  return caches.open(CACHE).then(function (cache) {
    return fetch(event.request.url, { cache: "no-store", credentials: "same-origin" })
      .then(function (res) {
        if (res && res.ok) {
          // store under a canonical key (without the ?_= cache-buster) so fallback always hits
          cache.put(NOTICES_URL, res.clone()).catch(function () {});
          return res;
        }
        return cache.match(NOTICES_URL).then(function (cached) {
          return cached || res;
        });
      })
      .catch(function () {
        return cache.match(NOTICES_URL).then(function (cached) {
          return cached || offlineJson();
        });
      });
  });
}

/* Navigation (the app shell HTML): network-first, revalidating with the server,
 * so new builds show up right away. Falls back to the cached shell when offline. */
function navigationNetworkFirst(event) {
  var req = event.request;
  return caches.open(CACHE).then(function (cache) {
    return fetch(req, { cache: "no-cache" })
      .then(function (res) {
        if (res && res.ok) {
          // store under the canonical shell URL (not the navigation Request itself)
          cache.put(SHELL_URL, res.clone()).catch(function () {});
        }
        return res;
      })
      .catch(function () {
        return cache.match(SHELL_URL, { ignoreSearch: true }).then(function (cached) {
          if (cached) return cached;
          return cache.match("./index.html");
        }).then(function (cached) {
          return cached || new Response("Offline", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" }
          });
        });
      });
  });
}

/* Static assets: stale-while-revalidate. */
function staleWhileRevalidate(event) {
  var req = event.request;
  return caches.open(CACHE).then(function (cache) {
    return cache.match(req, { ignoreSearch: true }).then(function (cached) {
      var network = fetch(req)
        .then(function (res) {
          if (res && res.ok && res.type === "basic") {
            cache.put(req, res.clone()).catch(function () {});
          }
          return res;
        })
        .catch(function () {
          return cached || new Response("", { status: 504 });
        });
      if (cached) {
        event.waitUntil(network.catch(function () {}));
        return cached;
      }
      return network;
    });
  });
}

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== SCOPE_URL.origin) return;          // external (e.g. FX rate APIs: api.manana.kr, open.er-api.com): untouched
  if (url.pathname.indexOf(SCOPE_PATH) !== 0) return;   // only the /ccl/ sub-site

  if (url.pathname === SCOPE_PATH + "data.json") {
    event.respondWith(dataNetworkFirst(event));
    return;
  }
  if (url.pathname === SCOPE_PATH + "notices.json") {
    event.respondWith(noticesNetworkFirst(event));
    return;
  }
  if (req.mode === "navigate" ||
      url.pathname === SCOPE_PATH ||
      url.pathname === SCOPE_PATH + "index.html") {
    event.respondWith(navigationNetworkFirst(event));
    return;
  }
  event.respondWith(staleWhileRevalidate(event));
});
