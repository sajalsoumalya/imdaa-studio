/**
 * NetCDF Studio — Service Worker
 * ==================================
 * Strategy:
 *  - App shell documents + JS/CSS: Network-first so deploys reach users
 *  - /api/* routes: Network-first with graceful offline error
 *  - /socket.io/*: Network-only (skip SW)
 */

const CACHE_NAME   = "imdaa-v3.0";
const OFFLINE_URL  = "/offline.html";
const ASSET_VERSION = "20260901-01";

const PRECACHE = [
  "/",
  "/login",
  "/signup",
  "/dashboard",
  "/index.html",
  "/dashboard.html",
  `/css/style.css?v=${ASSET_VERSION}`,
  `/js/firebase-config.js?v=${ASSET_VERSION}`,
  `/js/auth.js?v=${ASSET_VERSION}`,
  `/js/public.js?v=${ASSET_VERSION}`,
  `/js/app.js?v=${ASSET_VERSION}`,
  `/js/unit-converter.js?v=${ASSET_VERSION}`,
  `/js/settings.js?v=${ASSET_VERSION}`,
  "/manifest.json",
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
  const normalizedPath = url.pathname.length > 1 && url.pathname.endsWith("/")
    ? url.pathname.slice(0, -1)
    : url.pathname;
  const protectedDocumentPaths = new Set([
    "/dashboard",
    "/home",
    "/requests",
    "/files",
    "/corrections",
    "/settings",
    "/account",
    "/profile",
    "/about",
    "/designer"
  ]);

  // Never intercept Socket.IO
  if (url.pathname.startsWith("/socket.io")) {
    return;
  }

  // API calls: network-first
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(
      fetch(event.request).catch(() => {
        const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
        const msg = isLocal
          ? "Local server is not running. Start it to use offline processing mode."
          : "Server is temporarily unreachable. Please try again in a moment.";
        return new Response(JSON.stringify({ error: msg }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      })
    );
    return;
  }

  const isDocument = event.request.mode === "navigate" || url.pathname === "/" || url.pathname.endsWith(".html");
  const isLiveAsset = /\.(?:js|css)$/i.test(url.pathname);

  if (isDocument || isLiveAsset) {
    event.respondWith(
      fetch(event.request).then(response => {
        if (response && response.status === 200 && response.type === "basic") {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      }).catch(async () => {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        if (protectedDocumentPaths.has(normalizedPath)) {
          return caches.match("/dashboard") || caches.match("/dashboard.html") || caches.match("/index.html");
        }
        return caches.match("/index.html") || caches.match("/");
      })
    );
    return;
  }

  // Stable assets: cache-first
  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) return cached;
      return fetch(event.request).then(response => {
        if (response && response.status === 200 && response.type === "basic") {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      }).catch(() => caches.match("/index.html") || caches.match("/"));
    })
  );
});

// ── Push: update notification ─────────────────────────────────────────────
self.addEventListener("message", event => {
  if (event.data === "SKIP_WAITING") {
    self.skipWaiting();
  }
});
