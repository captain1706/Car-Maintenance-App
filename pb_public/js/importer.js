// Backup import (one-time move from the old on-device app) and export.
// Backup format version 3:
//   {app, version: 3, exported, active, cars: {jetta: {status, notes, log: [...]}, rav4: {...}},
//    files: {<fileId>: {name, type, data: "data:<mime>;base64,..."}},
//    tools: [{id, name, cost, date, notes, cars: ["jetta", ...] (empty = all cars)}]}   (optional)
// Log entries reference receipts with files: [{id, name, type}] and shared
// tools with tools: [<tool id>, ...]. Older backups without "tools" import fine.

import { CONFIG } from "./config.js";
import { CARS, CAR_KEYS } from "./cars.js";
import { ApiError, newRecordId } from "./pb.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const COL = CONFIG.collections;

function today() { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function num(v) { const n = Number(v); return isFinite(n) && n > 0 ? n : 0; }
function str(v, max) { return String(v == null ? "" : v).slice(0, max); }
function norm(s) { return String(s || "").trim().toLowerCase().replace(/\s+/g, " "); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function retry(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e) {
      const transient = e instanceof ApiError && (e.isNetwork || e.status === 429 || e.status >= 500);
      if (!transient || i >= 4) throw e;
      await sleep(1000 * Math.pow(2, i));
    }
  }
}

function dataUrlToBlob(url) {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(url || "");
  if (!m) return null;
  const type = m[1] || "application/octet-stream";
  if (!m[2]) return new Blob([decodeURIComponent(m[3])], { type });
  const bin = atob(m[3]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
function blobToDataUrl(b) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
}

// Returns a short summary, or throws Error("...") if the file isn't a usable backup.
// mode "replace" needs every car in the file; mode "add" accepts a file with
// only some cars (for example history typed up for one car).
function logOf(d, k) { return d.cars && d.cars[k] && Array.isArray(d.cars[k].log) ? d.cars[k].log : []; }
export function inspectBackup(d, mode = "replace") {
  const cars = d && d.cars;
  const ok = mode === "add"
    ? !!cars && CAR_KEYS.some(k => cars[k] && Array.isArray(cars[k].log))
    : !!cars && CAR_KEYS.every(k => cars[k] && Array.isArray(cars[k].log));
  if (!ok) throw new Error("That file isn't a valid backup");
  if (d.version !== undefined && Number(d.version) > 3) throw new Error("This backup is from a newer version of the app");
  const entries = CAR_KEYS.reduce((n, k) => n + logOf(d, k).length, 0);
  const files = d.files ? Object.keys(d.files).length : 0;
  return { entries, files };
}

// mode "replace": replaces everything on the server with the backup.
// mode "add": keeps what's there and adds the file's entries and tools; the
//   odometer only moves forward and car notes are left alone.
// Needs a connection. onProgress(done, total) is called after each log entry.
export async function importBackup(store, d, onProgress, mode = "replace") {
  const adding = mode === "add";
  inspectBackup(d, mode);
  const pb = store.pb;
  await store.sync();
  if (store.status.state !== "ok") throw new Error("Connect to the server first (import needs to be online)");
  if (store.pendingCount()) throw new Error("Some changes haven't synced yet. Try again in a moment.");

  const ts = store.now();
  const result = { entries: 0, parts: 0, receipts: 0, failed: 0, missingFiles: 0 };

  // 1. Remove what's there now (entries are soft-deleted so other devices see it).
  if (!adding) for (const e of store.data.entries.values()) {
    if (e.deleted) continue;
    await retry(() => pb.update(COL.entries, e.id, { deleted: true, client_updated: ts }));
  }
  if (!adding) for (const p of store.data.parts.values()) await retry(() => pb.remove(COL.parts, p.id)).catch(e => { if (e.status !== 404) throw e; });
  if (!adding) for (const r of store.data.receipts.values()) await retry(() => pb.remove(COL.receipts, r.id)).catch(e => { if (e.status !== 404) throw e; });
  if (!adding) for (const t of store.data.tools.values()) {
    if (t.deleted) continue;
    await retry(() => pb.update(COL.tools, t.id, { deleted: true, client_updated: ts }));
  }

  // 2. Odometer and notes.
  for (const key of CAR_KEYS) {
    if (adding) { await raiseOdometer(store, key, d); continue; }
    const src = d.cars[key];
    const car = store.carRecord(key);
    const st = src.status || {};
    const data = {
      key, title: CARS[key].name,
      mileage: Math.round(num(st.mileage)),
      mileage_date: DATE_RE.test(st.date || "") ? st.date : "",
      notes: typeof src.notes === "string" ? str(src.notes, 20000) : (CARS[key].defaultNotes || ""),
      client_updated: ts,
    };
    try { await retry(() => pb.update(COL.cars, car.id, data)); }
    catch (e) { if (e.status === 404) await retry(() => pb.create(COL.cars, Object.assign({ id: car.id }, data))); else throw e; }
  }

  // 3. Shared tools (bought once, used on several cars).
  // In "add" mode, a tool with the same name as one already in the app (or
  // earlier in the file) overwrites it instead of being added twice.
  const toolIdMap = {};
  const toolByName = new Map();
  if (adding) for (const t of store.data.tools.values()) if (!t.deleted) toolByName.set(norm(t.name), t.id);
  result.tools = 0; result.updated = 0;
  for (const t of (Array.isArray(d.tools) ? d.tools : [])) {
    const nk = norm(t.name || "Tool");
    const existing = adding ? toolByName.get(nk) : undefined;
    const id = existing || newRecordId();
    try {
      await retry(() => (existing ? (b => pb.update(COL.tools, id, b)) : (b => pb.create(COL.tools, Object.assign({ id }, b))))({
        name: str(t.name || "Tool", 200), cost: num(t.cost),
        date: DATE_RE.test(t.date || "") ? t.date : "",
        notes: str(t.notes, 5000),
        cars: (Array.isArray(t.cars) ? t.cars : []).filter(k => CARS[k]).map(k => store.carRecord(k).id),
        deleted: false, client_updated: ts,
      }));
      if (t.id) toolIdMap[t.id] = id;
      toolByName.set(nk, id);
      if (existing) result.updated++; else result.tools++;
    } catch (err) { console.warn("Tool import failed", t, err); result.failed++; }
  }

  // 4. Log entries with their parts and receipts.
  const total = CAR_KEYS.reduce((n, k) => n + logOf(d, k).length, 0);
  let done = 0;
  // In "add" mode, an entry for the same car, date and service as one already
  // in the app (or earlier in the file) overwrites it instead of duplicating it.
  const entryByKey = new Map();
  const entryKey = (carId, date, item) => carId + "|" + date + "|" + norm(item);
  if (adding) for (const e of store.data.entries.values()) if (!e.deleted) entryByKey.set(entryKey(e.car, e.date, e.item), e.id);
  for (const key of CAR_KEYS) {
    const carId = store.carRecord(key).id;
    for (const e of logOf(d, key)) {
      const date = DATE_RE.test(e.date || "") ? e.date : today();
      const item = str(e.item || "Service", 200);
      const ek = entryKey(carId, date, item);
      const existing = adding ? entryByKey.get(ek) : undefined;
      const id = existing || newRecordId();
      try {
        if (existing) {
          // Its old parts and receipts are replaced by the file's.
          for (const p of store.data.parts.values()) if (p.entry === id) await retry(() => pb.remove(COL.parts, p.id)).catch(x => { if (x.status !== 404) throw x; });
          for (const r of store.data.receipts.values()) if (r.entry === id) await retry(() => pb.remove(COL.receipts, r.id)).catch(x => { if (x.status !== 404) throw x; });
        }
        await retry(() => (existing ? (b => pb.update(COL.entries, id, b)) : (b => pb.create(COL.entries, Object.assign({ id }, b))))({
          car: carId,
          date,
          item,
          mileage: Math.round(num(e.mileage)),
          cost: num(e.cost),
          type: /shop/i.test(e.type || "") ? "Shop" : "DIY",
          notes: str(e.notes, 10000),
          tools: (Array.isArray(e.tools) ? e.tools : []).map(x => toolIdMap[x]).filter(Boolean),
          deleted: false,
          client_updated: ts,
        }));
        entryByKey.set(ek, id);
        if (existing) result.updated++; else result.entries++;
      } catch (err) {
        console.warn("Entry import failed", e, err);
        result.failed++;
        onProgress && onProgress(++done, total);
        continue;
      }
      const parts = Array.isArray(e.parts) ? e.parts : [];
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i] || {};
        try {
          await retry(() => pb.create(COL.parts, {
            id: newRecordId(), entry: id, name: str(p.name, 200), cost: num(p.cost),
            date: DATE_RE.test(p.date || "") ? p.date : "", sort: i, entry_rev: ts, client_updated: ts,
          }));
          result.parts++;
        } catch (err) { console.warn("Part import failed", p, err); result.failed++; }
      }
      for (const f of (Array.isArray(e.files) ? e.files : [])) {
        const src = d.files && d.files[f.id];
        const blob = src && dataUrlToBlob(src.data);
        if (!blob) { result.missingFiles++; continue; }
        const type = src.type || blob.type || "";
        const fd = new FormData();
        const rid = newRecordId();
        fd.append("id", rid);
        fd.append("entry", id);
        fd.append("name", str(src.name || f.name || "receipt", 255));
        fd.append("type", str(type, 100));
        fd.append("entry_rev", String(ts));
        fd.append("client_updated", String(ts));
        fd.append("file", new Blob([blob], { type }), str(src.name || f.name || "receipt", 200));
        try { await retry(() => pb.create(COL.receipts, fd)); result.receipts++; }
        catch (err) { console.warn("Receipt import failed", f, err); result.failed++; }
      }
      onProgress && onProgress(++done, total);
    }
  }

  await store.sync();
  return result;
}

// "Add" mode: move the odometer forward if the file has a higher reading
// (from the car's status or any entry), never backward.
async function raiseOdometer(store, key, d) {
  const car = store.carRecord(key);
  let best = { mileage: Math.round(num(car.mileage)), date: car.mileage_date || "" };
  const st = (d.cars[key] && d.cars[key].status) || {};
  const cands = [{ mileage: st.mileage, date: st.date }].concat(logOf(d, key).map(e => ({ mileage: e.mileage, date: e.date })));
  let changed = false;
  cands.forEach(c => {
    const m = Math.round(num(c.mileage));
    if (m > best.mileage) { best = { mileage: m, date: DATE_RE.test(c.date || "") ? c.date : today() }; changed = true; }
  });
  if (!changed) return;
  await retry(() => store.pb.update(COL.cars, car.id, { mileage: best.mileage, mileage_date: best.date, client_updated: store.now() }));
}

// Builds a version 3 backup (same format as the old app) from the synced data.
// Receipts that aren't cached and can't be downloaded are left out.
export async function buildBackup(store, active) {
  const view = store.view();
  const files = {};
  let missing = 0;
  for (const key of CAR_KEYS) {
    for (const e of view.cars[key].log) {
      for (const f of e.files) {
        try {
          const b = await store.getFile(f.id);
          if (b) files[f.id] = { name: f.name, type: f.type || b.type, data: await blobToDataUrl(b) };
          else missing++;
        } catch (err) { missing++; }
      }
    }
  }
  const cars = {};
  CAR_KEYS.forEach(key => {
    const c = view.cars[key];
    cars[key] = {
      status: { mileage: c.status.mileage, date: c.status.date || today() },
      notes: c.notes,
      log: c.log.map(e => ({
        date: e.date, item: e.item, mileage: e.mileage, cost: e.cost === "" ? "" : String(e.cost),
        type: e.type, notes: e.notes, tools: e.tools,
        parts: e.parts.map(p => ({ name: p.name, cost: p.cost, date: p.date })),
        files: e.files.map(f => ({ id: f.id, name: f.name, type: f.type })),
      })),
    };
  });
  const tools = view.tools.map(t => ({ id: t.id, name: t.name, cost: t.cost, date: t.date, notes: t.notes, cars: t.allCars ? [] : t.cars }));
  return { payload: { app: "car-maintenance-tracker", version: 3, exported: new Date().toISOString(), active, cars, files, tools }, missing };
}
