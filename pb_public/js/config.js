// Central place for everything that would change if Car Tracker were merged
// into another PocketBase app (different prefix, different origin, sub-path).

const PREFIX = "car_";

export const CONFIG = {
  // PocketBase base URL. "" means the same origin that serves this page.
  apiBase: "",
  // All collection names. Change PREFIX (and the migrations) to rename them.
  collections: {
    users: PREFIX + "users",
    cars: PREFIX + "cars",
    entries: PREFIX + "log_entries",
    parts: PREFIX + "parts",
    receipts: PREFIX + "receipts",
    tools: PREFIX + "tools",
  },
  // Keys for per-device settings in localStorage.
  storageKeys: {
    auth: "car_tracker_auth",
    theme: "car_tracker_theme",
    active: "car_tracker_active",
    lastBackup: "car_tracker_last_backup",
  },
  // IndexedDB database holding the offline cache and the outbox.
  cacheDbName: "car_tracker_cache",
  // Background sync interval while the app is visible.
  syncIntervalMs: 30000,
  // PocketBase thumbnail size configured on the receipt file field.
  thumbSize: "400x400f",
};
