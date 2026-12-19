/* Offline queue for the driver app (spec 18).
 * - Stored in IndexedDB, one database per signed-in user (isolation).
 * - Each entry has a UUID that doubles as the server idempotency key, so a
 *   retry after a lost response can never post twice.
 * - Entries are sent strictly oldest-first; while anything is queued, new
 *   entries are queued behind it to keep the order.
 * - Entries are provisional until the server accepts them. Rejected entries
 *   stay on the device (and in the server log) for review.
 * Money in payloads is a rupee string with 2 decimals ("123.45").
 */
(function () {
  "use strict";
  const OFFLINE_OPS = new Set(["record_delivery", "record_collection", "record_atm_refill", "record_atm_collection", "skip_stop", "report_issue", "request_water"]);
  let dbName = "";
  let dbp = null;
  const subs = new Set();
  const notify = () => subs.forEach((f) => { try { f(); } catch (e) { /* a listener failing must not stop others */ } });

  function init(userId) {
    const name = `ams-${userId}`;
    if (name === dbName && dbp) return;
    dbName = name;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("events")) db.createObjectStore("events", { keyPath: "id" });
        if (!db.objectStoreNames.contains("cache")) db.createObjectStore("cache");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function store(name, mode) {
    if (!dbp) throw new Error("queue not initialised");
    return (await dbp).transaction(name, mode).objectStore(name);
  }
  const wrap = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  async function list() {
    if (!dbp) return [];
    const all = await wrap((await store("events", "readonly")).getAll());
    return all.sort((a, b) => a.created_at.localeCompare(b.created_at));
  }
  async function put(e) { await wrap((await store("events", "readwrite")).put(e)); notify(); }
  async function del(id) { await wrap((await store("events", "readwrite")).delete(id)); notify(); }
  async function cacheSet(key, v) { if (dbp) await wrap((await store("cache", "readwrite")).put(v, key)); }
  async function cacheGet(key) { return dbp ? wrap((await store("cache", "readonly")).get(key)) : undefined; }

  /** Send now if possible; otherwise (offline-capable actions only) keep it on the device. */
  async function submit(op, payload, label) {
    const id = window.amsUuid();
    const waiting = (await list()).filter((e) => e.status === "waiting");
    const canQueue = OFFLINE_OPS.has(op);
    const ev = { id, op, payload, created_at: new Date().toISOString(), status: "waiting", label };
    if (canQueue && (waiting.length > 0 || !navigator.onLine)) {
      await put(ev);
      syncNow();
      return { mode: "queued" };
    }
    try {
      return { mode: "synced", result: await window.amsPost(`/api/cmd/${op}`, { idem: id, payload }) };
    } catch (e) {
      if (e.status === 0 && canQueue) {
        // the network failed mid-request: queue with the SAME id, so if the server
        // did receive it, the retry returns the original result instead of posting twice
        await put(ev);
        return { mode: "queued" };
      }
      throw e;
    }
  }

  let syncing = null;
  let lastError = null;
  function syncNow() {
    if (syncing) return syncing;
    syncing = (async () => {
      try {
        for (let round = 0; round < 10; round++) {
          const waiting = (await list()).filter((e) => e.status === "waiting").slice(0, 50);
          if (!waiting.length || !navigator.onLine) break;
          const r = await window.amsPost("/api/sync", { events: waiting.map(({ id, op, payload, created_at }) => ({ id, op, payload, created_at })) });
          const byId = new Map((r.results || []).map((x) => [x.id, x]));
          for (const ev of waiting) {
            const res = byId.get(ev.id);
            if (!res) continue; // not processed (e.g. stopped after sign-out): keep waiting
            if (res.status === "retry") continue; // temporary server problem: keep waiting, sent again next time
            if (res.status === "accepted" || res.status === "duplicate") await del(ev.id);
            else await put(Object.assign({}, ev, { status: "rejected", error: res.error || "Rejected" }));
          }
          lastError = null;
          if ((r.results || []).length < waiting.length) break;
        }
      } catch (e) {
        lastError = e.message;
        notify();
      } finally {
        syncing = null;
      }
    })();
    return syncing;
  }

  let started = false;
  function startAutoSync() {
    if (started) return;
    started = true;
    window.addEventListener("online", () => syncNow());
    setInterval(() => { if (navigator.onLine) syncNow(); }, 20000);
    syncNow();
  }

  const paise = (v) => { const n = Number(v); return isFinite(n) ? Math.round(n * 100) : 0; };

  /** Water (litres) and cash (paise) effect of entries still on the device, for provisional display. */
  function pendingEffect(events, methodKind) {
    let water = 0, cash = 0;
    for (const e of events) {
      if (e.status !== "waiting") continue;
      const p = e.payload || {};
      if (e.op === "record_delivery" || e.op === "record_atm_refill") water += Number(p.qty_l || 0);
      if (e.op === "record_delivery" || e.op === "record_collection") {
        for (const l of p.payments || []) if (methodKind(l.method) === "cash") cash += paise(l.amount);
      }
      if (e.op === "record_atm_collection" && methodKind(String(p.method || "cash")) === "cash") cash += paise(p.amount);
    }
    return { water, cash };
  }

  window.AmsOffline = {
    init, list, submit, syncNow, startAutoSync, pendingEffect, cacheGet, cacheSet,
    discard: del,
    onChange(f) { subs.add(f); return () => subs.delete(f); },
    get lastError() { return lastError; },
  };
})();
