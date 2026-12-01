// Offline-first data store backed by PocketBase.
//
// - Every record is kept in memory and in IndexedDB (cache.js), so the app
//   starts and works without a connection.
// - Local edits are written to the cache immediately and queued in an outbox.
// - sync() pushes the outbox, then pulls the full record lists (the data set is
//   small) and merges them.
// - Conflicts are last-write-wins on "client_updated" (the editing device's
//   clock). A log entry is saved together with its parts and receipts, which are
//   stamped with entry_rev = the entry's client_updated; only children whose
//   entry_rev matches are shown, so the whole entry wins or loses as one.

import { CONFIG } from "./config.js";
import { CARS, CAR_KEYS } from "./cars.js";
import { Cache, RECORD_STORES } from "./cache.js";
import { PocketBaseClient, ApiError, newRecordId } from "./pb.js";

const COL = {
  cars: CONFIG.collections.cars,
  entries: CONFIG.collections.entries,
  parts: CONFIG.collections.parts,
  receipts: CONFIG.collections.receipts,
  tools: CONFIG.collections.tools,
};
const PUSH_ORDER = ["cars", "tools", "entries", "parts", "receipts"]; // parents before children

// Fields sent to the server for each store.
const FIELDS = {
  cars: ["key", "title", "mileage", "mileage_date", "notes", "client_updated"],
  tools: ["name", "cost", "date", "cars", "notes", "deleted", "client_updated"],
  entries: ["car", "date", "item", "mileage", "cost", "type", "notes", "tools", "deleted", "client_updated"],
  parts: ["entry", "name", "cost", "date", "sort", "entry_rev", "client_updated"],
  receipts: ["entry", "name", "type", "entry_rev", "client_updated"],
};

function pick(rec, fields) {
  const o = {};
  fields.forEach(f => { if (rec[f] !== undefined) o[f] = rec[f]; });
  return o;
}
function num(v) { const n = Number(v); return isFinite(n) && n > 0 ? n : 0; }
function sameRecord(a, b) {
  return !!a && !!b && a.updated === b.updated && a.client_updated === b.client_updated && a.file === b.file;
}

export class Store {
  constructor() {
    this.pb = new PocketBaseClient(CONFIG.apiBase, CONFIG.collections.users);
    this.cache = new Cache(CONFIG.cacheDbName);
    this.data = { cars: new Map(), tools: new Map(), entries: new Map(), parts: new Map(), receipts: new Map() };
    this.outbox = new Map();
    this.status = { state: "idle", lastSync: null, error: "", needsLogin: !this.pb.hasToken(), rejected: 0 };
    this._listeners = new Set();
    this._syncP = null;
    this._again = false;
    this._timer = null;
    this._lastTs = 0;
    this._lastRefresh = 0;
    this._blobP = new Map();
  }

  // ---------- events ----------
  on(fn) { this._listeners.add(fn); return () => this._listeners.delete(fn); }
  _emit(kind) { this._listeners.forEach(fn => { try { fn(kind); } catch (e) { console.error(e); } }); }
  _setStatus(patch) { Object.assign(this.status, patch); this._emit("status"); }

  // ---------- startup ----------
  async init() {
    try {
      for (const s of RECORD_STORES) {
        const all = await this.cache.getAll(s);
        this.data[s] = new Map(all.map(r => [r.id, r]));
      }
      const ob = await this.cache.getAll("outbox");
      this.outbox = new Map(ob.map(o => [o.key, o]));
      this.status.lastSync = (await this.cache.getMeta("lastSync")) || null;
    } catch (e) {
      console.warn("Offline cache unavailable", e);
    }
  }
  hasCachedData() { return this.data.entries.size > 0 || this.status.lastSync !== null; }
  pendingCount() { return this.outbox.size; }

  // A strictly increasing timestamp so two quick edits never tie.
  now() { this._lastTs = Math.max(Date.now(), this._lastTs + 1); return this._lastTs; }

  // ---------- read model ----------
  carRecord(key) {
    const def = CARS[key];
    for (const c of this.data.cars.values()) if (c.key === key) return c;
    return { id: def.id, key, title: def.name, mileage: 0, mileage_date: "", notes: "", client_updated: 0 };
  }

  // Builds the same shape the UI always used:
  // {cars: {jetta: {id, status:{mileage,date}, notes, log:[{id,date,item,mileage,cost,type,notes,parts,files}]}}}
  view() {
    const cars = {};
    const keyOfCar = {};
    CAR_KEYS.forEach(key => {
      const rec = this.carRecord(key);
      keyOfCar[rec.id] = key;
      cars[key] = {
        id: rec.id,
        status: { mileage: rec.mileage > 0 ? rec.mileage : null, date: rec.mileage_date || "" },
        // Until anyone edits the notes, show the built-in defaults.
        notes: rec.client_updated ? (rec.notes || "") : (rec.notes || CARS[key].defaultNotes || ""),
        log: [],
      };
    });
    // Shared tools. cars: [] means every car, including ones added later.
    const tools = [];
    const toolIds = new Set();
    this.data.tools.forEach(t => {
      if (t.deleted) return;
      const keys = (t.cars || []).map(id => keyOfCar[id]).filter(Boolean);
      const allCars = !(t.cars || []).length;
      tools.push({
        id: t.id, name: t.name || "Tool", cost: t.cost > 0 ? t.cost : "", date: t.date || "",
        notes: t.notes || "", allCars, cars: allCars ? CAR_KEYS.slice() : keys,
        client_updated: t.client_updated || 0,
      });
      toolIds.add(t.id);
    });
    tools.sort((a, b) => (b.date || "").localeCompare(a.date || "") || a.name.localeCompare(b.name));

    const partsBy = new Map(), recBy = new Map();
    const add = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
    this.data.parts.forEach(p => add(partsBy, p.entry, p));
    this.data.receipts.forEach(r => add(recBy, r.entry, r));
    this.data.entries.forEach(e => {
      if (e.deleted) return;
      const key = keyOfCar[e.car];
      if (!key) return;
      const rev = e.client_updated || 0;
      cars[key].log.push({
        id: e.id,
        date: e.date,
        item: e.item,
        mileage: e.mileage > 0 ? e.mileage : "",
        cost: e.cost > 0 ? e.cost : "",
        type: e.type || "DIY",
        notes: e.notes || "",
        tools: (e.tools || []).filter(id => toolIds.has(id)),
        parts: (partsBy.get(e.id) || []).filter(p => (p.entry_rev || 0) === rev)
          .sort((a, b) => (a.sort || 0) - (b.sort || 0))
          .map(p => ({ id: p.id, name: p.name || "", cost: p.cost > 0 ? p.cost : "", date: p.date || "" })),
        files: (recBy.get(e.id) || []).filter(r => (r.entry_rev || 0) === rev)
          .sort((a, b) => (a.created || "").localeCompare(b.created || "") || a.id.localeCompare(b.id))
          .map(r => ({ id: r.id, name: r.name || "receipt", type: r.type || "" })),
      });
    });
    return { cars, tools };
  }

  // ---------- local writes ----------
  // changes: [{store, rec, op: "upsert"|"delete"}]
  async _commit(changes, blobPuts = [], blobDels = []) {
    const obs = [];
    changes.forEach(c => {
      const op = c.op || "upsert";
      if (op === "delete") this.data[c.store].delete(c.rec.id);
      else this.data[c.store].set(c.rec.id, c.rec);
      const ob = { key: c.store + ":" + c.rec.id, store: c.store, id: c.rec.id, op, ts: c.rec.client_updated || this.now() };
      // A record created offline and deleted before it was ever pushed needs no server call.
      const prev = this.outbox.get(ob.key);
      if (op === "delete" && prev && prev.local) { this.outbox.delete(ob.key); obs.push({ key: ob.key, drop: true }); return; }
      if (op === "upsert" && (c.isNew || (prev && prev.local))) ob.local = true;
      this.outbox.set(ob.key, ob);
      obs.push(ob);
    });
    try {
      await this.cache.tx([...RECORD_STORES, "outbox", "blobs"], "readwrite", s => {
        changes.forEach(c => { if ((c.op || "upsert") === "delete") s[c.store].delete(c.rec.id); else s[c.store].put(c.rec); });
        obs.forEach(o => { if (o.drop) s.outbox.delete(o.key); else s.outbox.put(o); });
        blobPuts.forEach(b => s.blobs.put(b));
        blobDels.forEach(id => s.blobs.delete(id));
      });
    } catch (e) {
      console.warn("Could not write offline cache", e);
    }
    this._emit("data");
    this.requestSync();
  }

  saveCar(key, patch) {
    const cur = this.carRecord(key);
    const rec = Object.assign({}, cur, patch, { client_updated: this.now() });
    return this._commit([{ store: "cars", rec }]);
  }

  // input: {carKey, id?, date, item, mileage, cost, type, notes,
  //         parts:[{name,cost,date}], files:[{id,name,type,isNew,blob?,thumb?}]}
  async saveEntry(input) {
    const ts = this.now();
    const carRec = this.carRecord(input.carKey);
    const isNew = !input.id;
    const id = input.id || newRecordId();
    const existing = this.data.entries.get(id);
    const entry = Object.assign({}, existing || {}, {
      id, car: carRec.id, date: input.date, item: input.item,
      mileage: Math.round(num(input.mileage)), cost: num(input.cost),
      type: input.type === "Shop" ? "Shop" : "DIY", notes: input.notes || "",
      tools: (input.tools || []).filter(id => this.data.tools.has(id)),
      deleted: false, client_updated: ts,
    });
    const changes = [{ store: "entries", rec: entry, isNew }];
    const blobPuts = [], blobDels = [];

    // Parts are rewritten as a set.
    this.data.parts.forEach(p => { if (p.entry === id) changes.push({ store: "parts", rec: p, op: "delete" }); });
    input.parts.forEach((p, i) => changes.push({
      store: "parts", isNew: true,
      rec: { id: newRecordId(), entry: id, name: p.name || "", cost: num(p.cost), date: p.date || "", sort: i, entry_rev: ts, client_updated: ts },
    }));

    // Receipts: keep (restamp), add, and delete whatever was removed.
    const keep = new Set();
    input.files.forEach(f => {
      if (f.isNew) {
        keep.add(f.id);
        changes.push({ store: "receipts", isNew: true, rec: { id: f.id, entry: id, name: f.name, type: f.type, entry_rev: ts, client_updated: ts } });
        blobPuts.push({ id: f.id, blob: f.blob, thumb: f.thumb || null });
      } else {
        const r = this.data.receipts.get(f.id);
        if (r) { keep.add(f.id); changes.push({ store: "receipts", rec: Object.assign({}, r, { entry: id, entry_rev: ts, client_updated: ts }) }); }
      }
    });
    this.data.receipts.forEach(r => {
      if (r.entry === id && !keep.has(r.id)) { changes.push({ store: "receipts", rec: r, op: "delete" }); blobDels.push(r.id); }
    });

    // Logging a higher mileage moves the odometer forward.
    if (entry.mileage > 0 && entry.mileage > (carRec.mileage || 0)) {
      const curDate = carRec.mileage_date || input.date;
      changes.push({ store: "cars", rec: Object.assign({}, carRec, {
        mileage: entry.mileage,
        mileage_date: input.date > curDate ? input.date : curDate,
        client_updated: ts,
      }) });
    }
    await this._commit(changes, blobPuts, blobDels);
    return id;
  }

  // input: {id?, name, cost, date, notes, cars: [carKey...] (empty = all cars)}
  async saveTool(input) {
    const id = input.id || newRecordId();
    const existing = this.data.tools.get(id);
    const rec = Object.assign({}, existing || {}, {
      id, name: input.name, cost: num(input.cost), date: input.date || "",
      notes: input.notes || "",
      cars: (input.cars || []).map(k => this.carRecord(k).id),
      deleted: false, client_updated: this.now(),
    });
    await this._commit([{ store: "tools", rec, isNew: !existing }]);
    return id;
  }
  async deleteTool(id) {
    const t = this.data.tools.get(id);
    if (!t) return;
    await this._commit([{ store: "tools", rec: Object.assign({}, t, { deleted: true, client_updated: this.now() }) }]);
  }

  async deleteEntry(id) {
    const e = this.data.entries.get(id);
    if (!e) return;
    const ts = this.now();
    const changes = [{ store: "entries", rec: Object.assign({}, e, { deleted: true, client_updated: ts }) }];
    const blobDels = [];
    this.data.parts.forEach(p => { if (p.entry === id) changes.push({ store: "parts", rec: p, op: "delete" }); });
    this.data.receipts.forEach(r => { if (r.entry === id) { changes.push({ store: "receipts", rec: r, op: "delete" }); blobDels.push(r.id); } });
    await this._commit(changes, [], blobDels);
  }

  // ---------- receipt files ----------
  _blobOnce(key, fn) {
    if (this._blobP.has(key)) return this._blobP.get(key);
    const p = fn().finally(() => this._blobP.delete(key));
    this._blobP.set(key, p);
    return p;
  }
  // Thumbnail (or the full image) for a receipt; null when unavailable offline.
  getThumb(id) {
    return this._blobOnce("t:" + id, async () => {
      const b = await this.cache.get("blobs", id).catch(() => null);
      if (b && (b.thumb || b.blob)) return b.thumb || b.blob;
      const rec = this.data.receipts.get(id);
      if (!rec || !rec.file || !this.pb.hasToken()) return null;
      const blob = await this.pb.fetchFile(rec, { thumb: (rec.type || "").startsWith("image/") ? CONFIG.thumbSize : undefined });
      const cur = await this.cache.get("blobs", id).catch(() => null);
      await this.cache.put("blobs", Object.assign({}, cur || {}, { id, thumb: blob })).catch(() => {});
      return blob;
    });
  }
  // Full file for a receipt; null when unavailable offline.
  getFile(id) {
    return this._blobOnce("f:" + id, async () => {
      const b = await this.cache.get("blobs", id).catch(() => null);
      if (b && b.blob) return b.blob;
      const rec = this.data.receipts.get(id);
      if (!rec || !rec.file || !this.pb.hasToken()) return null;
      const blob = await this.pb.fetchFile(rec);
      const cur = await this.cache.get("blobs", id).catch(() => null);
      await this.cache.put("blobs", Object.assign({}, cur || {}, { id, blob })).catch(() => {});
      return blob;
    });
  }
  receiptMeta(id) { return this.data.receipts.get(id) || null; }

  // ---------- auth ----------
  async login(email, password) {
    const user = await this.pb.login(email, password);
    this._lastRefresh = Date.now();
    this._setStatus({ needsLogin: false, error: "" });
    await this.sync();
    return user;
  }
  async logout() {
    this.pb.logout();
    this.data = { cars: new Map(), tools: new Map(), entries: new Map(), parts: new Map(), receipts: new Map() };
    this.outbox = new Map();
    try { await this.cache.clearAll(); } catch (e) {}
    this.status.lastSync = null;
    this._setStatus({ needsLogin: true, state: "idle" });
    this._emit("data");
  }

  // ---------- sync ----------
  requestSync(delay = 400) {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => { this.sync(); }, delay);
  }
  sync() {
    if (this._syncP) { this._again = true; return this._syncP; }
    this._syncP = (async () => {
      do { this._again = false; await this._syncOnce(); } while (this._again);
    })().finally(() => { this._syncP = null; });
    return this._syncP;
  }
  async _ensureAuth() {
    if (!this.pb.hasToken()) throw new ApiError(401, null, "Not signed in");
    // An expired token is ignored by PocketBase (the request runs as a guest and
    // list rules return nothing), so never sync with one.
    if (!this.pb.tokenValid()) { this.pb.logout(); throw new ApiError(401, null, "Session expired"); }
    if (Date.now() - this._lastRefresh > 10 * 60 * 1000) {
      try { await this.pb.refresh(); this._lastRefresh = Date.now(); }
      catch (e) { if (e.isAuth) this.pb.logout(); throw e; }
    }
  }
  async _syncOnce() {
    this._setStatus({ state: "syncing" });
    try {
      await this._ensureAuth();
      await this._push();
      await this._pull();
      this.status.lastSync = Date.now();
      this.cache.setMeta("lastSync", this.status.lastSync).catch(() => {});
      this._setStatus({ state: "ok", error: "", needsLogin: false });
      this._prefetchThumbs();
    } catch (e) {
      if (e instanceof ApiError && e.isAuth) this._setStatus({ state: "auth", needsLogin: true, error: "" });
      else if (e instanceof ApiError && e.isNetwork) this._setStatus({ state: "offline", error: "" });
      else { console.error(e); this._setStatus({ state: "error", error: e.message || String(e) }); }
    }
  }

  async _dropOp(o) {
    const cur = this.outbox.get(o.key);
    if (cur && cur.ts === o.ts) {
      this.outbox.delete(o.key);
      await this.cache.del("outbox", o.key).catch(() => {});
    }
  }
  async _accept(store, rec, o) {
    const cur = this.outbox.get(o.key);
    if (cur && cur.ts !== o.ts) return; // edited again while we were pushing; push that next time
    this.data[store].set(rec.id, rec);
    this.outbox.delete(o.key);
    await this.cache.tx([store, "outbox"], "readwrite", s => { s[store].put(rec); s.outbox.delete(o.key); }).catch(() => {});
  }

  async _push() {
    const ops = [...this.outbox.values()];
    const ord = s => PUSH_ORDER.indexOf(s);
    const ups = ops.filter(o => o.op === "upsert").sort((a, b) => ord(a.store) - ord(b.store) || a.ts - b.ts);
    const dels = ops.filter(o => o.op === "delete").sort((a, b) => ord(b.store) - ord(a.store));
    for (const o of [...ups, ...dels]) {
      try {
        await this._pushOne(o);
      } catch (e) {
        if (!(e instanceof ApiError) || e.isNetwork || e.isAuth || e.status === 429 || e.status >= 500) throw e;
        // The server rejected this change (validation, missing parent). Drop it so
        // the queue can't get stuck; the next pull restores the server copy.
        console.warn("Change rejected by server", o, e.data);
        this.status.rejected++;
        await this._dropOp(o);
      }
    }
  }

  async _pushOne(o) {
    const col = COL[o.store];
    if (o.op === "delete") {
      try { await this.pb.remove(col, o.id); } catch (e) { if (e.status !== 404) throw e; }
      await this._dropOp(o);
      return;
    }
    const local = this.data[o.store].get(o.id);
    if (!local) { await this._dropOp(o); return; }
    let server = null;
    if (!o.local) {
      try { server = await this.pb.getOne(col, o.id); } catch (e) { if (e.status !== 404) throw e; }
    }
    let saved;
    if (server) {
      if ((server.client_updated || 0) > (local.client_updated || 0)) { await this._accept(o.store, server, o); return; }
      saved = await this.pb.update(col, o.id, pick(local, FIELDS[o.store]));
    } else if (o.store === "receipts") {
      const b = await this.cache.get("blobs", o.id).catch(() => null);
      if (!b || !b.blob) { await this._dropOp(o); return; }
      const fd = new FormData();
      fd.append("id", o.id);
      FIELDS.receipts.forEach(f => fd.append(f, local[f] === undefined || local[f] === null ? "" : String(local[f])));
      fd.append("file", b.blob, local.name || "receipt");
      try {
        saved = await this.pb.create(col, fd);
      } catch (e) {
        // Already uploaded by an earlier attempt whose response was lost.
        if (e.status === 400 && e.data && e.data.data && e.data.data.id) saved = await this.pb.update(col, o.id, pick(local, FIELDS.receipts));
        else throw e;
      }
    } else {
      try {
        saved = await this.pb.create(col, Object.assign({ id: o.id }, pick(local, FIELDS[o.store])));
      } catch (e) {
        if (e.status === 400 && e.data && e.data.data && e.data.data.id) saved = await this.pb.update(col, o.id, pick(local, FIELDS[o.store]));
        else throw e;
      }
    }
    await this._accept(o.store, saved, o);
  }

  async _pull() {
    const server = {};
    for (const s of PUSH_ORDER) server[s] = await this.pb.fullList(COL[s]);
    // The two cars always exist; an empty list means we're not really signed in.
    if (!server.cars.length) throw new ApiError(401, null, "Not signed in");

    let changed = false;
    const droppedOps = [];
    const removedReceipts = [];
    for (const s of PUSH_ORDER) {
      const prev = this.data[s];
      const next = new Map();
      for (const rec of server[s]) {
        const key = s + ":" + rec.id;
        const op = this.outbox.get(key);
        const local = prev.get(rec.id);
        if (op) {
          if (op.op === "delete") continue;
          if (local && (rec.client_updated || 0) <= (local.client_updated || 0)) { next.set(rec.id, local); continue; }
          this.outbox.delete(key); droppedOps.push(key); // the server copy is newer
        }
        next.set(rec.id, rec);
        if (!sameRecord(local, rec)) changed = true;
      }
      // Keep records created here that haven't reached the server yet.
      prev.forEach((local, id) => {
        if (next.has(id)) return;
        const op = this.outbox.get(s + ":" + id);
        if (op && op.op === "upsert") next.set(id, local);
        else { changed = true; if (s === "receipts") removedReceipts.push(id); }
      });
      this.data[s] = next;
    }
    await this.cache.tx([...RECORD_STORES, "outbox", "blobs"], "readwrite", st => {
      PUSH_ORDER.forEach(s => { st[s].clear(); this.data[s].forEach(r => st[s].put(r)); });
      droppedOps.forEach(k => st.outbox.delete(k));
      removedReceipts.forEach(id => st.blobs.delete(id));
    }).catch(e => console.warn("Could not write offline cache", e));
    if (changed || droppedOps.length) this._emit("data");
  }

  // Cache thumbnails in the background so the timeline works offline.
  async _prefetchThumbs() {
    if (this._prefetching) return;
    this._prefetching = true;
    try {
      const visible = new Set();
      this.data.entries.forEach(e => { if (!e.deleted) visible.add(e.id); });
      for (const r of this.data.receipts.values()) {
        if (!visible.has(r.entry) || !(r.type || "").startsWith("image/") || !r.file) continue;
        const b = await this.cache.get("blobs", r.id).catch(() => null);
        if (b && (b.thumb || b.blob)) continue;
        try { await this.getThumb(r.id); } catch (e) { break; }
      }
    } finally { this._prefetching = false; }
  }
}
