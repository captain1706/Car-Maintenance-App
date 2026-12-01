// App-shell cache. Data is cached separately in IndexedDB by js/store.js.
// Bump CACHE when you want every device to drop its old copy of the shell.
const CACHE = "car-tracker-v4";
const ASSETS = [
  "./", "./index.html", "./manifest.json", "./icon-192.png", "./icon-512.png",
  "./css/app.css",
  "./js/app.js", "./js/config.js", "./js/cars.js", "./js/pb.js",
  "./js/cache.js", "./js/store.js", "./js/importer.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Network first for the app shell (updates show up as soon as you're online),
// cache as the offline fallback. API calls and the PocketBase dashboard are
// never cached here.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/_/")) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        // Only cache real responses (not a Cloudflare Access login redirect).
        if (res.ok && res.type === "basic" && !res.redirected) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(e.request).then((r) => r || (e.request.mode === "navigate" ? caches.match("./index.html") : Response.error()))
      )
  );
});
