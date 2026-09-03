/**
 * NetCDF Studio — Service Worker
 * ==================================
 * Online-only app. The service worker exists for install + fast repeat loads
 * and to let deploys reach users; it does NOT provide an offline app shell.
 * Strategy:
 *  - Documents + JS/CSS: Network-first, cache successful responses for speed
 *  - Static assets (images/fonts): Cache-first
 *  - /api/* routes: Network-first with a graceful unreachable error
 *  - /socket.io/*: Network-only (skip SW)
 */

const CACHE_NAME    = "imdaa-v3.5";
const ASSET_VERSION = "20260902-03";

const PRECACHE = [
  "/",
  "/login",
  "/signup",
  "/dashboard",
  "/index.html",
  "/manifest.json",
  `/shared/css/style.css?v=${ASSET_VERSION}`,
  `/shared/js/firebase-config.js?v=${ASSET_VERSION}`,
  `/shared/js/auth.js?v=${ASSET_VERSION}`,
  `/js/public.js?v=${ASSET_VERSION}`,
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;600&display=swap",
];

// ── Install: pre-cache app shell ─────────────────────────────────────────
self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache =>
      cache.addAll(PRECACHE.filter(u => !u.startsWith("http") || navigator.onLine))
    ).then(() => self.skipWaiting())
  );
});

// ── Activate: prune old caches ────────────────────────────────────────────
self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

// ── Fetch ────────────────────────────────────────────────────────────────
self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") {
    return;
  }

  const url = new URL(event.request.url);

  // Never intercept Socket.IO
  if (url.pathname.startsWith("/socket.io")) {
    return;
  }

  // API calls: network-first, no offline fallback (online-only app)
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(
      fetch(event.request).catch(() =>
        new Response(
          JSON.stringify({ error: "Server is temporarily unreachable. Please try again in a moment." }),
          { status: 503, headers: { "Content-Type": "application/json" } }
        )
      )
    );
    return;
  }

  const isDocument = event.request.mode === "navigate" || url.pathname === "/" || url.pathname.endsWith(".html");
  const isLiveAsset = /\.(?:js|css)$/i.test(url.pathname);

  // Documents: network-first, cache for speed/deploys. No offline shell fallback.
  if (isDocument) {
    event.respondWith(
      fetch(event.request).then(response => {
        if (response && response.status === 200 && response.type === "basic") {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      })
    );
    return;
  }

  // JS/CSS: network-first, fall back to cache so an already-loaded page keeps working.
  if (isLiveAsset) {
    event.respondWith(
      fetch(event.request).then(response => {
        if (response && response.status === 200 && response.type === "basic") {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      }).catch(() => caches.match(event.request))
    );
    return;
  }

  // Static assets (images/fonts): cache-first
  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) return cached;
      return fetch(event.request).then(response => {
        if (response && response.status === 200 && response.type === "basic") {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      });
    })
  );
});

// ── Message: update flow ──────────────────────────────────────────────────
self.addEventListener("message", event => {
  if (event.data === "SKIP_WAITING") {
    self.skipWaiting();
  }
});
