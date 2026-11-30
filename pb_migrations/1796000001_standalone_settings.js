/// <reference path="../pb_data/types.d.ts" />

// STANDALONE ONLY: instance-wide settings for when Car Tracker runs in its own
// PocketBase. Drop this file if you merge the car_ collections into another app.

migrate((app) => {
  const s = app.settings();
  s.meta.appName = "Car Tracker";
  // Requests arrive through Cloudflare Tunnel; log the real client IP.
  s.trustedProxy.headers = ["CF-Connecting-IP"];
  s.trustedProxy.useLeftmostIP = false;
  app.save(s);
});
