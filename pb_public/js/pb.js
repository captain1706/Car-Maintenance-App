// Minimal PocketBase REST client (no SDK, no build step).
import { CONFIG } from "./config.js";

export class ApiError extends Error {
  constructor(status, data, message) {
    super(message || (data && data.message) || ("HTTP " + status));
    this.status = status; // 0 = network error / offline / blocked by Cloudflare Access
    this.data = data || {};
  }
  get isNetwork() { return this.status === 0; }
  get isAuth() { return this.status === 401 || this.status === 403; }
}

function b64urlDecode(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return atob(s);
}

export class PocketBaseClient {
  constructor(baseUrl, usersCollection) {
    this.base = (baseUrl || "").replace(/\/+$/, "");
    this.usersCollection = usersCollection;
    this._fileToken = null;
    this._fileTokenAt = 0;
    this._loadAuth();
  }

  // ---------- auth state ----------
  _loadAuth() {
    try {
      const raw = localStorage.getItem(CONFIG.storageKeys.auth);
      const a = raw ? JSON.parse(raw) : null;
      this.token = a && a.token || "";
      this.user = a && a.user || null;
    } catch (e) { this.token = ""; this.user = null; }
  }
  _saveAuth(token, user) {
    this.token = token || "";
    this.user = user || null;
    try {
      if (this.token) localStorage.setItem(CONFIG.storageKeys.auth, JSON.stringify({ token: this.token, user: this.user }));
      else localStorage.removeItem(CONFIG.storageKeys.auth);
    } catch (e) {}
  }
  tokenExpiry() {
    try { return JSON.parse(b64urlDecode(this.token.split(".")[1])).exp * 1000; } catch (e) { return 0; }
  }
  hasToken() { return !!this.token; }
  tokenValid() { return !!this.token && this.tokenExpiry() > Date.now() + 10000; }

  async login(email, password) {
    const r = await this.send("/api/collections/" + this.usersCollection + "/auth-with-password", {
      method: "POST", json: { identity: email, password: password }, noAuth: true,
    });
    this._saveAuth(r.token, r.record);
    return r.record;
  }
  async refresh() {
    const r = await this.send("/api/collections/" + this.usersCollection + "/auth-refresh", { method: "POST" });
    this._saveAuth(r.token, r.record);
    return r.record;
  }
  logout() { this._saveAuth("", null); this._fileToken = null; }

  // ---------- transport ----------
  async send(path, opts = {}) {
    const headers = {};
    let body = opts.body;
    if (opts.json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(opts.json); }
    if (this.token && !opts.noAuth) headers["Authorization"] = this.token;
    let url = this.base + path;
    if (opts.query) {
      const q = new URLSearchParams();
      Object.keys(opts.query).forEach(k => { if (opts.query[k] !== undefined && opts.query[k] !== null) q.set(k, opts.query[k]); });
      const qs = q.toString();
      if (qs) url += (url.includes("?") ? "&" : "?") + qs;
    }
    let res;
    try {
      res = await fetch(url, { method: opts.method || "GET", headers, body, credentials: "same-origin", cache: "no-store" });
    } catch (e) {
      // Offline, DNS failure, or a Cloudflare Access login redirect (blocked by CORS).
      throw new ApiError(0, null, "Can't reach the server");
    }
    if (res.type === "opaqueredirect" || (res.redirected && new URL(res.url).origin !== location.origin)) {
      throw new ApiError(0, null, "Redirected (sign-in expired?)");
    }
    if (opts.raw) {
      if (!res.ok) throw new ApiError(res.status, null);
      return res;
    }
    let data = null;
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("application/json")) { try { data = await res.json(); } catch (e) {} }
    else if (res.status !== 204) {
      // HTML instead of JSON usually means a proxy / Access login page.
      if (!res.ok || path.startsWith("/api/")) throw new ApiError(res.ok ? 0 : res.status, null, "Unexpected response from server");
    }
    if (!res.ok) throw new ApiError(res.status, data);
    return data;
  }

  // ---------- records ----------
  recordsPath(col, id) { return "/api/collections/" + encodeURIComponent(col) + "/records" + (id ? "/" + encodeURIComponent(id) : ""); }

  async fullList(col, query = {}) {
    const out = [];
    const perPage = 500;
    for (let page = 1; page < 1000; page++) {
      const r = await this.send(this.recordsPath(col), { query: Object.assign({ page, perPage, skipTotal: 1, sort: "id" }, query) });
      out.push(...r.items);
      if (r.items.length < perPage) break;
    }
    return out;
  }
  getOne(col, id) { return this.send(this.recordsPath(col, id)); }
  create(col, data) {
    return data instanceof FormData
      ? this.send(this.recordsPath(col), { method: "POST", body: data })
      : this.send(this.recordsPath(col), { method: "POST", json: data });
  }
  update(col, id, data) { return this.send(this.recordsPath(col, id), { method: "PATCH", json: data }); }
  remove(col, id) { return this.send(this.recordsPath(col, id), { method: "DELETE" }); }

  // ---------- protected files ----------
  async fileToken() {
    if (this._fileToken && Date.now() - this._fileTokenAt < 90000) return this._fileToken;
    const r = await this.send("/api/files/token", { method: "POST" });
    this._fileToken = r.token; this._fileTokenAt = Date.now();
    return r.token;
  }
  async fetchFile(record, opts = {}) {
    const token = await this.fileToken();
    const path = "/api/files/" + encodeURIComponent(record.collectionId || record.collectionName) + "/" +
      encodeURIComponent(record.id) + "/" + encodeURIComponent(record.file);
    const res = await this.send(path, { query: { token, thumb: opts.thumb }, raw: true });
    return res.blob();
  }
}

export function newRecordId() {
  // PocketBase ids: 15 chars of [a-z0-9]
  const abc = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = new Uint8Array(15);
  crypto.getRandomValues(bytes);
  let s = "";
  for (let i = 0; i < 15; i++) s += abc[bytes[i] % 36];
  return s;
}
