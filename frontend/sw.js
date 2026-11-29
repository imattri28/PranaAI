/* Prana AI service worker — installable PWA shell (user-directed scope amendment).
   Caching policy is safety-first for an emergency tool:
   - /api/*            -> network ONLY. Triage, bed locks and clinic data must never
                          be answered from a stale cache.
   - navigations       -> network first, cached shell as offline fallback.
   - static assets     -> cache first, filled from network on first use.
   The map tiles stay network-only (they are cross-origin); offline, the app's
   R-18 fallback hospital list still works. */
const CACHE = "prana-shell-v2";
const SHELL = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (url.origin === self.location.origin && url.pathname.startsWith("/api/")) return; // live data only
  // Offline map: the browser fetches byte ranges of one large file; partial responses cannot be cached here.
  if (url.origin === self.location.origin && url.pathname.startsWith("/maps/")) return;
  if (e.request.headers.has("range")) return;

  if (e.request.mode === "navigate") {
    e.respondWith(
      fetch(e.request)
        .then((res) => { caches.open(CACHE).then((c) => c.put("/", res.clone())); return res; })
        .catch(() => caches.match("/")));
    return;
  }
  e.respondWith(
    caches.match(e.request, { ignoreSearch: url.origin !== self.location.origin }).then((hit) =>
      hit ||
      fetch(e.request).then((res) => {
        if (res.ok || res.type === "opaque") {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      }).catch(() => hit)));
});
