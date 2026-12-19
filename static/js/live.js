/* Live updates: one authenticated WebSocket per tab. Each confirmed change
 * (published only after the database commits) triggers a debounced
 * "ams:refresh"; pages re-fetch through their normal permission-checked
 * views. When the socket is down the page polls every 20 seconds instead,
 * and a warning appears if figures may be stale. */
(function () {
  "use strict";
  const POLL_MS = 20000;
  const STALE_MS = 90000;
  let ws = null;
  let state = "connecting";
  let retry = 1000;
  let lastOk = Date.now();
  let timer = null;
  let pollTimer = null;

  function setState(s) {
    state = s;
    const online = navigator.onLine;
    const shown = !online ? "offline" : s;
    document.querySelectorAll("[data-net]").forEach((el) => {
      el.classList.remove("text-success", "text-warning", "text-error");
      el.classList.add(shown === "live" ? "text-success" : shown === "offline" ? "text-error" : "text-warning");
      const t = el.querySelector("[data-net-text]");
      if (t) t.textContent = shown === "live" ? "Live" : shown === "offline" ? "Offline" : shown === "down" ? "Reconnecting…" : "Connecting…";
      const on = el.querySelector("[data-net-on]"), off = el.querySelector("[data-net-off]");
      if (on) on.hidden = !online;
      if (off) off.hidden = online;
    });
    schedulePoll();
    checkStale();
  }

  function refreshSoon() {
    clearTimeout(timer);
    timer = setTimeout(() => document.body.dispatchEvent(new CustomEvent("ams:refresh")), 400);
  }

  function connect() {
    if (!("WebSocket" in window)) { setState("down"); return; }
    const url = (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws/live";
    try { ws = new WebSocket(url); } catch (e) { setState("down"); return; }
    ws.onopen = () => { retry = 1000; lastOk = Date.now(); setState("live"); };
    ws.onmessage = (m) => {
      lastOk = Date.now();
      let ev = null;
      try { ev = JSON.parse(m.data); } catch (e) { return; }
      if (ev.type === "hello" || ev.type === "ping") { if (state !== "live") setState("live"); return; }
      if (ev.type === "change") {
        document.dispatchEvent(new CustomEvent("ams:change", { detail: ev }));
        refreshSoon();
      }
    };
    ws.onclose = (e) => {
      ws = null;
      setState("down");
      if (e.code === 4401) return; // signed out / session ended: the next page load redirects to sign-in
      setTimeout(connect, retry);
      retry = Math.min(retry * 2, 30000);
    };
    ws.onerror = () => { try { ws && ws.close(); } catch (e) { /* ignore */ } };
  }

  function schedulePoll() {
    clearInterval(pollTimer);
    if (state !== "live") {
      pollTimer = setInterval(() => { if (navigator.onLine) document.body.dispatchEvent(new CustomEvent("ams:refresh")); }, POLL_MS);
    }
  }

  function checkStale() {
    const box = document.getElementById("stale");
    if (!box) return;
    const stale = !navigator.onLine || (state !== "live" && Date.now() - lastOk > STALE_MS);
    box.hidden = !stale;
    const at = box.querySelector("[data-stale-at]");
    if (at) at.textContent = ` (last loaded ${new Date(lastOk).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })})`;
  }

  document.addEventListener("htmx:afterSwap", () => { lastOk = Date.now(); checkStale(); });
  window.addEventListener("online", () => setState(state));
  window.addEventListener("offline", () => setState(state));
  setInterval(checkStale, 10000);
  document.addEventListener("DOMContentLoaded", () => { setState("connecting"); connect(); });
  window.amsLiveState = () => state;
})();
