/* Ashapura MIS: small progressive-enhancement layer for office pages.
 *
 * - Dialogs: [data-open="id"] opens <dialog id>, optional data-fill='{"name": value}'
 *   fills inputs (by name) and [data-text="name"] elements; [data-close] closes.
 * - Commands: <form data-cmd="name"> posts {"idem", "payload"} as JSON to /cmd/<name>.
 *   One idempotency key per attempt; it is kept after a network failure so a
 *   retry can never post twice, and cleared after a definite answer.
 * - JSON forms: <form data-post="/api/..."> posts the same way to any endpoint.
 * - After success: toast, close dialog, reset form, and fire "ams:refresh".
 * No inline scripts or eval: works with a strict Content-Security-Policy.
 */
(function () {
  "use strict";

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  // ---------------------------------------------------------------- CSRF
  function csrf() {
    const name = ($('meta[name="csrf-cookie"]') || {}).content || "csrftoken";
    const m = document.cookie.split(";").map((c) => c.trim()).find((c) => c.startsWith(name + "="));
    return m ? decodeURIComponent(m.slice(name.length + 1)) : ($('meta[name="csrf-token"]') || {}).content || "";
  }
  window.amsCsrf = csrf;

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  window.amsUuid = uuid;

  async function postJson(url, body, method) {
    let res;
    try {
      res = await fetch(url, {
        method: method || "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRFToken": csrf(), "X-Requested-With": "fetch" },
        body: JSON.stringify(body),
      });
    } catch (e) {
      const err = new Error("No connection. Nothing was saved yet; try again.");
      err.status = 0;
      throw err;
    }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      const err = new Error((data && data.error) || `Request failed (${res.status})`);
      err.status = res.status;
      if (res.status === 401) setTimeout(() => { location.href = "/login?next=" + encodeURIComponent(location.pathname); }, 1500);
      throw err;
    }
    return data;
  }
  window.amsPost = postJson;

  // ---------------------------------------------------------------- toasts
  const ICON = { good: "check-circle-2", bad: "x-circle", info: "info" };
  function toast(tone, text) {
    const box = $("#toasts");
    if (!box) return;
    while (box.children.length > 2) box.firstChild.remove();
    const el = document.createElement("div");
    el.className = "toast " + (tone === "good" ? "bg-success" : tone === "bad" ? "bg-error" : "bg-navy");
    el.setAttribute("role", tone === "bad" ? "alert" : "status");
    el.innerHTML = `<svg class="h-5 w-5 shrink-0" aria-hidden="true"><use href="/ashapura-mis-demo/static/icons/sprite.svg#${ICON[tone] || "info"}"></use></svg>`;
    const span = document.createElement("span");
    span.textContent = text;
    el.appendChild(span);
    box.appendChild(el);
    setTimeout(() => el.remove(), tone === "bad" ? 7000 : 4000);
  }
  window.amsToast = toast;

  // ---------------------------------------------------------------- form -> JSON
  // Names: "a", "a.b", "items.0.amount". data-type on inputs: number|bool|json.
  // Empty optional values are left out unless the input has data-keep.
  function setPath(obj, path, value) {
    const parts = path.split(".");
    let cur = obj;
    parts.forEach((p, i) => {
      const last = i === parts.length - 1;
      const nextIsIndex = !last && /^\d+$/.test(parts[i + 1]);
      if (last) cur[p] = value;
      else {
        if (cur[p] === undefined) cur[p] = nextIsIndex ? [] : {};
        cur = cur[p];
      }
    });
  }
  function compact(v) {
    if (Array.isArray(v)) return v.filter((x) => x !== undefined && x !== null).map(compact);
    if (v && typeof v === "object") { Object.keys(v).forEach((k) => (v[k] = compact(v[k]))); return v; }
    return v;
  }
  function formJson(form) {
    const out = {};
    $$("input, select, textarea", form).forEach((el) => {
      if (!el.name || el.disabled || el.name === "csrfmiddlewaretoken" || el.name.startsWith("_") || el.closest("[data-skip]")) return;
      if ((el.type === "radio") && !el.checked) return;
      let v;
      if (el.type === "checkbox") {
        if (el.dataset.type === "list") { if (!el.checked) return; const arr = (out[el.name] = out[el.name] || []); arr.push(el.value); return; }
        v = el.checked;
      } else if (el.multiple) v = Array.from(el.selectedOptions, (o) => o.value);
      else v = el.value;
      if (typeof v === "string") {
        v = v.trim();
        if (v === "" && !("keep" in el.dataset)) return;
        if (el.dataset.type === "json") { try { v = JSON.parse(v); } catch (e) { return; } }
      }
      setPath(out, el.name, v);
    });
    return compact(out);
  }
  window.amsFormJson = formJson;

  function showError(form, msg) {
    const box = $("[data-error]", form);
    if (box) { box.textContent = msg || ""; box.hidden = !msg; }
  }

  function refresh() { document.body.dispatchEvent(new CustomEvent("ams:refresh")); }
  // A dialog that lives inside #page would be closed by a live refresh: wait until it is closed.
  let refreshWaiting = false;
  document.addEventListener("htmx:beforeRequest", (ev) => {
    const elt = ev.detail && ev.detail.elt;
    if (elt && elt.id === "page" && elt.querySelector("dialog[open]")) { ev.preventDefault(); refreshWaiting = true; }
  });
  document.addEventListener("close", (ev) => {
    if (refreshWaiting && ev.target instanceof HTMLDialogElement) { refreshWaiting = false; setTimeout(refresh, 50); }
  }, true);
  window.amsRefresh = refresh;

  async function submitForm(form, submitter) {
    if (form.dataset.busy) return;
    if (form.dataset.confirm && !confirm(form.dataset.confirm)) return;
    if (!form.reportValidity()) return;
    const isCmd = !!form.dataset.cmd;
    const url = isCmd ? `/cmd/${form.dataset.cmd}` : form.dataset.post;
    let payload = formJson(form);
    if (submitter && submitter.name) payload[submitter.name] = submitter.value;
    const build = form.dataset.build && window.amsBuild && window.amsBuild[form.dataset.build];
    if (typeof build === "function") {
      try { payload = build(form, payload); } catch (e) { showError(form, e.message); return; }
    }
    if (typeof form.amsBefore === "function") {
      const r = form.amsBefore(payload);
      if (r === false) return;
      if (r && typeof r === "object") payload = r;
    }
    if (!form.dataset.idem) form.dataset.idem = uuid();
    form.dataset.busy = "1";
    const buttons = $$("button", form);
    buttons.forEach((b) => (b.disabled = true));
    showError(form, "");
    try {
      const body = isCmd ? { idem: form.dataset.idem, payload } : payload;
      const r = await postJson(url, body, form.dataset.method);
      delete form.dataset.idem;
      if (r && r.ok === false) throw Object.assign(new Error(r.error || "Not saved"), { status: 400 });
      let ok = form.dataset.ok || "Saved";
      if (r && r.ref && !form.dataset.ok) ok += ` · ${r.ref}`;
      if (r && r.duplicate) ok += " (already recorded)";
      toast("good", ok);
      if (form.dataset.result) {
        const rd = document.getElementById(form.dataset.result);
        if (rd && r) { fill(rd, r); setTimeout(() => rd.showModal(), 0); }
      }
      const dlg = form.closest("dialog");
      if (dlg && !("keepOpen" in form.dataset)) dlg.close();
      if (!("noReset" in form.dataset)) form.reset();
      form.dispatchEvent(new CustomEvent("ams:done", { detail: r, bubbles: true }));
      // data-redirect="/billing/{invoice_id}": {key} is taken from the command's result
      if (form.dataset.redirect) location.href = form.dataset.redirect.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(r && r[k] != null ? r[k] : ""));
      else if ("reload" in form.dataset) location.reload();
      else if (!("norefresh" in form.dataset)) refresh();
    } catch (e) {
      if (e.status !== 0) delete form.dataset.idem; // a definite answer: next try is a new request
      if (e.status === 403 && /Confirm your password/.test(e.message)) {
        openReauth(() => submitForm(form, submitter));
      } else {
        showError(form, e.message);
        toast("bad", e.message);
      }
    } finally {
      delete form.dataset.busy;
      buttons.forEach((b) => (b.disabled = false));
    }
  }

  document.addEventListener("submit", (ev) => {
    const form = ev.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (ev.submitter && ev.submitter.dataset.confirm && !confirm(ev.submitter.dataset.confirm)) { ev.preventDefault(); return; }
    if (form.dataset.needsReauth !== undefined) {
      // plain form that needs a recent password check: confirm first, then submit normally
      ev.preventDefault();
      openReauth(() => { delete form.dataset.needsReauth; form.submit(); });
      return;
    }
    if (form.dataset.cmd || form.dataset.post) {
      ev.preventDefault();
      submitForm(form, ev.submitter);
    } else if (form.dataset.reauth !== undefined) {
      ev.preventDefault();
      doReauth(form);
    } else if (form.dataset.confirm && !confirm(form.dataset.confirm)) {
      ev.preventDefault();
    }
  });

  // ---------------------------------------------------------------- re-authentication
  let reauthThen = null;
  function openReauth(then) {
    reauthThen = then;
    const d = $("#dlg-reauth");
    if (d) { d.showModal(); const i = $("input", d); if (i) i.focus(); }
  }
  window.amsReauth = openReauth;
  async function doReauth(form) {
    showError(form, "");
    try {
      const r = await postJson("/api/auth/reauth", { password: form.password.value });
      if (!r.ok) throw new Error(r.error || "Wrong password.");
      form.reset();
      form.closest("dialog").close();
      const t = reauthThen; reauthThen = null;
      if (t) t(); else location.reload();
    } catch (e) { showError(form, e.message); }
  }

  // ---------------------------------------------------------------- dialogs
  function fmtVal(v, fmt) {
    if (v === null || v === undefined || v === "") return "—";
    if (fmt === "l" || fmt === "rs") {
      const n = Number(v);
      if (isNaN(n)) return String(v);
      const s = Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: fmt === "rs" && n % 1 ? 2 : 0, maximumFractionDigits: 2 });
      const sign = n < 0 ? "−" : "";
      return fmt === "l" ? `${sign}${s} L` : `${sign}Rs. ${s}`;
    }
    return String(v);
  }
  window.amsFmt = fmtVal;

  function fill(root, data) {
    Object.entries(data || {}).forEach(([k, v]) => {
      $$(`[name="${CSS.escape(k)}"]`, root).forEach((el) => {
        if (el.type === "checkbox") el.checked = !!v;
        else if (el.type === "radio") el.checked = String(el.value) === String(v);
        else el.value = v === null || v === undefined ? "" : String(v);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
      $$(`[data-text="${CSS.escape(k)}"]`, root).forEach((el) => (el.textContent = fmtVal(v, el.dataset.fmt)));
      $$(`[data-show-if="${CSS.escape(k)}"]`, root).forEach((el) => (el.hidden = !v));
    });
  }
  window.amsFill = fill;

  // [data-open][data-load="/same-origin/url"]: fetch an HTML fragment into the dialog's [data-load-target].
  async function loadInto(d, url) {
    const box = $("[data-load-target]", d);
    if (!box || !url.startsWith("/") || url.startsWith("//")) return;
    box.innerHTML = '<div class="spinner" role="status" aria-label="Loading"></div>';
    try {
      const r = await fetch(url, { credentials: "same-origin", headers: { "HX-Request": "true" } });
      if (!r.ok) throw new Error(r.status === 403 ? "You do not have access to this." : "Could not load. Try again.");
      box.innerHTML = await r.text();
    } catch (e) {
      box.textContent = e.message || "Could not load. Try again.";
    }
  }

  document.addEventListener("click", (ev) => {
    const opener = ev.target.closest("[data-open]");
    if (opener) {
      const d = document.getElementById(opener.dataset.open);
      if (d) {
        $$("form", d).forEach((f) => { if (!("noReset" in f.dataset)) f.reset(); delete f.dataset.idem; showError(f, ""); });
        // data-options='[{"id":..,"label":..}]': the choices for the dialog's <select data-options-target>
        if (opener.dataset.options) {
          let opts = [];
          try { opts = JSON.parse(opener.dataset.options); } catch (e) { /* ignore bad data */ }
          $$("select[data-options-target]", d).forEach((sel) => sel.replaceChildren(...opts.map((o) => new Option(String(o.label), String(o.id)))));
        }
        if (opener.dataset.fill) { try { fill(d, JSON.parse(opener.dataset.fill)); } catch (e) { /* ignore bad data */ } }
        d.dispatchEvent(new CustomEvent("ams:open", { detail: opener.dataset.fill ? JSON.parse(opener.dataset.fill) : {} }));
        if (opener.dataset.load) loadInto(d, opener.dataset.load);
        d.showModal();
        const first = $("[autofocus], input:not([type=hidden]):not([readonly]), select, textarea", d);
        if (first) first.focus();
      }
      return;
    }
    if (ev.target.closest("[data-reauth-open]")) { openReauth(null); return; }
    const closer = ev.target.closest("[data-close]");
    if (closer) { const d = closer.closest("dialog"); if (d) d.close(); return; }
    if (ev.target.closest("[data-drawer-open]")) { const dr = $("#drawer"); if (dr) dr.hidden = false; return; }
    if (ev.target.closest("[data-drawer-close]")) { const dr = $("#drawer"); if (dr) dr.hidden = true; return; }
    if (ev.target.closest("[data-collapse]")) { toggleCollapse(); return; }
    const go = ev.target.closest("tr[data-href]");
    if (go && !ev.target.closest("a, button, input, select")) location.href = go.dataset.href;
    const pr = ev.target.closest("[data-print]");
    if (pr) {
      const inDlg = !!pr.closest("dialog");
      if (inDlg) document.body.classList.add("printing-dialog");
      window.print();
      document.body.classList.remove("printing-dialog");
      return;
    }
    const tabBtn = ev.target.closest("[data-tab]");
    if (tabBtn) selectTab(tabBtn);
  });

  // ---------------------------------------------------------------- client tabs (no reload)
  function selectTab(btn) {
    const group = btn.closest("[data-tabs]");
    if (!group) return;
    const name = btn.dataset.tab;
    $$("[data-tab]", group).forEach((b) => b.setAttribute("aria-selected", String(b === btn)));
    const scope = document.getElementById(group.dataset.tabs) || document;
    $$("[data-panel]", scope).forEach((p) => (p.hidden = p.dataset.panel !== name));
    const url = new URL(location.href);
    url.searchParams.set(group.dataset.param || "tab", name);
    history.replaceState(null, "", url);
  }
  function restoreTabs(root) {
    $$("[data-tabs]", root).forEach((group) => {
      const want = new URL(location.href).searchParams.get(group.dataset.param || "tab");
      const btn = (want && $(`[data-tab="${CSS.escape(want)}"]`, group)) || $('[data-tab][aria-selected="true"]', group) || $("[data-tab]", group);
      if (btn) selectTab(btn);
    });
  }

  // ---------------------------------------------------------------- sidebar collapse
  function applyCollapse(on) {
    const side = $("[data-sidebar]");
    if (!side) return;
    side.classList.toggle("w-64", !on);
    side.classList.toggle("w-[72px]", on);
    $$("[data-hide-collapsed]", side).forEach((el) => (el.hidden = on));
    const l = $("[data-collapse-label]", side);
    const b = $("[data-collapse]", side);
    if (b) b.setAttribute("aria-label", on ? "Expand menu" : "Collapse menu");
    if (l) l.hidden = on;
    const svg = b && $("svg", b);
    if (svg) svg.classList.toggle("rotate-180", on);
  }
  function toggleCollapse() {
    const on = localStorage.getItem("ams.nav.collapsed") !== "1";
    localStorage.setItem("ams.nav.collapsed", on ? "1" : "0");
    applyCollapse(on);
  }

  // ---------------------------------------------------------------- dependent fields
  // <x data-show-when="fieldname=value1,value2"> visible only when the named field has one of the values.
  function updateConditionals(root) {
    $$("[data-show-when]", root).forEach((el) => {
      const [name, vals] = el.dataset.showWhen.split("=");
      const scope = el.closest("form") || document;
      const field = $$(`[name="${CSS.escape(name)}"]`, scope).find((f) => f.type !== "radio" || f.checked);
      const v = field ? (field.type === "checkbox" ? String(field.checked) : field.value) : "";
      const show = vals.split(",").includes(v);
      el.hidden = !show;
      $$("input, select, textarea", el).forEach((i) => (i.disabled = !show));
    });
  }
  document.addEventListener("change", (ev) => {
    if (ev.target.closest && ev.target.closest("form")) updateConditionals(ev.target.closest("form"));
    const auto = ev.target.closest && ev.target.closest("[data-autosubmit]");
    if (auto) auto.form ? auto.form.requestSubmit() : auto.closest("form").requestSubmit();
  });

  // ---------------------------------------------------------------- live warnings
  // <p data-warn="qty_l" data-ref="_free" data-cmp="gt|lt|ne" hidden> shows when the field breaks the reference.
  // data-ref may be "selectName:datasetKey" to read the selected option's data attribute.
  function refValue(form, src) {
    if (src.includes(":")) {
      const [sel, key] = src.split(":");
      const s = form.elements[sel];
      const o = s && s.selectedOptions && s.selectedOptions[0];
      return o && o.dataset[key] !== undefined ? Number(o.dataset[key]) : NaN;
    }
    const f = form.elements[src];
    return f ? Number(f.value) : NaN;
  }
  function evalWarns(form) {
    $$("[data-warn]", form).forEach((el) => {
      const f = form.elements[el.dataset.warn];
      const raw = f ? String(f.value).trim() : "";
      const v = Number(raw.replace(/,/g, ""));
      const ref = refValue(form, el.dataset.ref || "");
      const cmp = el.dataset.cmp || "gt";
      const show = raw !== "" && !isNaN(v) && !isNaN(ref) && (cmp === "gt" ? v > ref : cmp === "lt" ? v < ref : v !== ref);
      el.hidden = !show;
      if (el.dataset.req && form.elements[el.dataset.req]) form.elements[el.dataset.req].required = show;
    });
    // <dl data-diff="selectName:datasetKey" data-diff-field="amount"> with [data-diff-now] and [data-diff-then]: balance before/after.
    $$("[data-diff]", form).forEach((el) => {
      const ref = refValue(form, el.dataset.diff);
      const f = form.elements[el.dataset.diffField];
      const v = f ? Number(String(f.value).replace(/,/g, "")) || 0 : 0;
      el.hidden = isNaN(ref);
      if (isNaN(ref)) return;
      const now = $("[data-diff-now]", el), then = $("[data-diff-then]", el);
      if (now) now.textContent = fmtVal(ref, "rs");
      if (then) then.textContent = fmtVal(ref - v, "rs");
    });
  }
  document.addEventListener("input", (ev) => { const f = ev.target.closest && ev.target.closest("form"); if (f) evalWarns(f); });
  document.addEventListener("change", (ev) => { const f = ev.target.closest && ev.target.closest("form"); if (f) evalWarns(f); });
  window.amsEvalWarns = evalWarns;

  // ---------------------------------------------------------------- planned water on a new trip
  // Default: what the route's stops need, else a full tank, never more than the tank holds.
  document.addEventListener("change", (ev) => {
    const sel = ev.target.closest && ev.target.closest("[data-plan]");
    if (!sel) return;
    const form = sel.form;
    const opt = (name) => { const s = form.elements[name]; return s && s.selectedOptions[0] ? s.selectedOptions[0].dataset : {}; };
    const cap = Number(opt("vehicle_id").capacity || 0) || null;
    const need = Number(opt("route_id").need || 0) || null;
    const v = need ? (cap ? Math.min(need, cap) : need) : cap;
    form.elements.planned_qty_l.value = v ? String(v) : "";
    const help = form.querySelector("[data-plan-help]");
    if (help) {
      const fmt = (n) => Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 }) + " L";
      help.textContent = "Sent to the plant as a loading request. The plant issues the actual litres and the driver accepts them." +
        (need ? ` Route stops plan ${fmt(need)}.` : "") + (cap ? ` Tank: ${fmt(cap)}.` : "") + " Leave empty for no load.";
    }
    evalWarns(form);
  });

  // keyboard activation for clickable rows/cards
  document.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    const el = ev.target;
    if (el.matches && el.matches("tr[data-open], tr[data-href], div[data-open]")) { ev.preventDefault(); el.click(); }
  });

  function init(root) {
    updateConditionals(root);
    restoreTabs(root);
  }

  document.addEventListener("DOMContentLoaded", () => {
    applyCollapse(localStorage.getItem("ams.nav.collapsed") === "1");
    init(document);
    const flash = $("#flash");
    if (flash) { try { JSON.parse(flash.textContent).forEach((m) => toast(m.tone, m.text)); } catch (e) { /* ignore */ } }
    if ("serviceWorker" in navigator && location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1") {
      if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  });
  document.addEventListener("htmx:afterSwap", (ev) => init(ev.target));
  document.addEventListener("htmx:configRequest", (ev) => { ev.detail.headers["X-CSRFToken"] = csrf(); });
  window.amsInit = init;
})();
