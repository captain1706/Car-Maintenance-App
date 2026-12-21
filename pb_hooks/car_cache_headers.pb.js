/// <reference path="../pb_data/types.d.ts" />
// The app's files (HTML, JS, CSS) must never be served stale after an
// update. Without this, Cloudflare and the phone's browser keep old copies
// for hours. "no-cache" still allows caching but makes the browser and
// Cloudflare check with the server first (cheap: unchanged files get 304).
routerUse((e) => {
  const p = e.request.url.path;
  if (!p.startsWith("/api/") && !p.startsWith("/_/")) {
    e.response.header().set("Cache-Control", "no-cache");
  }
  return e.next();
});
