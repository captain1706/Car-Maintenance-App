// IndexedDB wrapper for the offline cache.
//
// Stores:
//   cars, tools, entries, parts, receipts - last known copy of each PocketBase record
//   outbox                          - local changes waiting to be pushed ({key, col, id, op, ts})
//   blobs                           - receipt files and thumbnails ({id, blob?, thumb?})
//   meta                            - small key/value data ({k, v})

export const RECORD_STORES = ["cars", "tools", "entries", "parts", "receipts"];
const ALL_STORES = [...RECORD_STORES, "outbox", "blobs", "meta"];

export class Cache {
  constructor(name) { this.name = name; this._db = null; }

  open() {
    if (this._db) return this._db;
    this._db = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error("IndexedDB is not available")); return; }
      const r = indexedDB.open(this.name, 2); // v2: added "tools"
      r.onupgradeneeded = () => {
        const db = r.result;
        RECORD_STORES.forEach(s => { if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: "id" }); });
        if (!db.objectStoreNames.contains("outbox")) db.createObjectStore("outbox", { keyPath: "key" });
        if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs", { keyPath: "id" });
        if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "k" });
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    return this._db;
  }

  // Run fn(stores) inside one transaction; resolves when it commits.
  async tx(storeNames, mode, fn) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(storeNames, mode);
      const stores = {};
      storeNames.forEach(n => { stores[n] = t.objectStore(n); });
      let result;
      try { result = fn(stores); } catch (e) { t.abort(); reject(e); return; }
      t.oncomplete = () => resolve(result && result.result !== undefined && result instanceof IDBRequest ? result.result : result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error("transaction aborted"));
    });
  }

  getAll(store) {
    return this.open().then(db => new Promise((resolve, reject) => {
      const r = db.transaction(store, "readonly").objectStore(store).getAll();
      r.onsuccess = () => resolve(r.result || []);
      r.onerror = () => reject(r.error);
    }));
  }
  get(store, key) {
    return this.open().then(db => new Promise((resolve, reject) => {
      const r = db.transaction(store, "readonly").objectStore(store).get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    }));
  }
  put(store, value) { return this.tx([store], "readwrite", s => { s[store].put(value); }); }
  del(store, key) { return this.tx([store], "readwrite", s => { s[store].delete(key); }); }

  // Replace a whole record store with the given records.
  replaceAll(store, records) {
    return this.tx([store], "readwrite", s => {
      s[store].clear();
      records.forEach(r => s[store].put(r));
    });
  }

  async getMeta(k) { const r = await this.get("meta", k); return r ? r.v : undefined; }
  setMeta(k, v) { return this.put("meta", { k, v }); }

  clearAll() { return this.tx(ALL_STORES, "readwrite", s => { ALL_STORES.forEach(n => s[n].clear()); }); }
}
