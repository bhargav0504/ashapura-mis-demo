/* Static preview only: answers the app's requests from saved copies; refuses every change. */
(function () {
  "use strict";
  var meta = function (n) { var m = document.querySelector('meta[name="' + n + '"]'); return m ? m.content : ""; };
  var ROLE = meta("preview-role"), BASE = meta("preview-base") || "/";
  var MSG = "Preview only: nothing is saved here. This is a copy of the screens with invented demo data.";
  function fnv(s) {
    var b = new TextEncoder().encode(s), h = 0x811c9dc5;
    for (var i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 0x01000193) >>> 0; }
    return ("0000000" + h.toString(16)).slice(-8);
  }
  function mapped(url, file) {
    var u = new URL(url, location.origin);
    if (u.origin !== location.origin || u.pathname.indexOf(BASE) === 0) return null;
    var path = u.pathname.replace(/^\/+|\/+$/g, "");
    var q = u.search ? u.search.slice(1) : "";
    return BASE + ROLE + "/p" + (path ? "/" + path : "") + (q ? "/q-" + fnv(q) : "") + "/" + (file || "");
  }
  function note(text) {
    var t = document.createElement("div");
    t.className = "preview-toast"; t.setAttribute("role", "status"); t.textContent = text || MSG;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, 4500);
  }
  window.amsPreviewNote = note;
  var realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === "string" ? input : input.url;
    var method = ((init && init.method) || (input && input.method) || "GET").toUpperCase();
    var u = new URL(url, location.origin);
    if (u.origin === location.origin && u.pathname.indexOf(BASE) !== 0) {
      if (method !== "GET") {
        return Promise.resolve(new Response(JSON.stringify({ error: MSG }), { status: 403, headers: { "Content-Type": "application/json" } }));
      }
      return realFetch(mapped(url, u.pathname.indexOf("/api/") === 0 ? "index.json" : "index.html"), { credentials: "same-origin" });
    }
    return realFetch(input, init);
  };
  var open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    var args = Array.prototype.slice.call(arguments);
    var m = String(method).toUpperCase() === "GET" ? mapped(url, "index.html") : null;
    if (m) args[1] = m;
    return open.apply(this, args);
  };
  window.WebSocket = function () { throw new Error("No live updates in the preview"); };
  if (navigator.serviceWorker) navigator.serviceWorker.register = function () { return Promise.resolve(); };
  document.addEventListener("click", function (ev) {
    var a = ev.target.closest && ev.target.closest("a[href]");
    if (!a || a.target === "_blank") return;
    var href = a.getAttribute("href");
    if (!href || href.charAt(0) !== "/" || href.indexOf(BASE) === 0) return;
    ev.preventDefault();
    var m = mapped(href, "");
    realFetch(m + "index.html", { method: "HEAD" }).then(function (r) { if (r.ok) location.href = m; else note("This page is not part of the preview."); });
  }, true);
  document.addEventListener("submit", function (ev) {
    var f = ev.target;
    var method = (f.getAttribute("method") || "").toLowerCase();
    if (method === "get") {
      ev.preventDefault();
      var action = f.getAttribute("action") || meta("preview-path") || "/";
      var params = new URLSearchParams(new FormData(f)).toString();
      var m = mapped(action.split("?")[0] + (params ? "?" + params : ""), "");
      realFetch(m + "index.html", { method: "HEAD" }).then(function (r) {
        if (r.ok) location.href = m; else note("The preview has only the pages as first shown. Other filters need the live system.");
      });
      return;
    }
    ev.preventDefault(); // never leave the page; forms the app sends itself still run and get the "Preview only" answer
    if ((f.getAttribute("action") || "").indexOf("/logout") === 0) { location.href = BASE; return; }
    if (method === "post") note();
  }, true);
  var css = ".preview-bar{position:sticky;top:0;z-index:9999;background:#fef3c7;color:#78350f;border-bottom:1px solid #f59e0b;" +
    "font:14px/1.4 system-ui,sans-serif;padding:8px 12px;text-align:center}.preview-bar a{color:#92400e;font-weight:600;text-decoration:underline}" +
    "[data-net]{display:none!important}.preview-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:10000;max-width:92vw;background:#1f2937;color:#fff;" +
    "font:14px/1.4 system-ui,sans-serif;padding:10px 14px;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.25)}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
})();
