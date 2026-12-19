/* Driver app (mobile, offline-capable). The page markup and texts come from the
 * server (translated); this script loads the driver's trip from
 * /api/driver/home (kept on the phone for offline use), fills the screens,
 * shows live totals and checks, and sends entries through AmsOffline.
 * Business rules are re-checked by the server for every entry.
 * Money is handled in whole paise here and sent as rupee strings ("123.45").
 * Data is only ever written with textContent (never as HTML). */
(function () {
  "use strict";
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const root = $("#driver");
  if (!root) return;
  const T = JSON.parse($("#i18n").textContent);
  const t = (k) => T[k] || k;
  const Q = window.AmsOffline;
  const toast = (tone, text) => window.amsToast(tone, text);

  // ------------------------------------------------------------ number helpers
  const MONEY_RE = /^\d{1,10}(\.\d{1,2})?$/;
  const QTY_RE = /^\d{1,10}(\.\d{1,2})?$/;
  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  /** "123.45" -> 12345; "" -> 0; invalid -> null */
  function toPaise(s) {
    s = String(s == null ? "" : s).trim().replace(/,/g, "");
    if (s === "") return 0;
    if (!MONEY_RE.test(s)) return null;
    const [a, b = ""] = s.split(".");
    return Number(a) * 100 + Number((b + "00").slice(0, 2));
  }
  const rupeeStr = (p) => (p / 100).toFixed(2);
  const pFromRupees = (v) => toPaise(v == null ? "" : String(v)) || 0;
  function qty(s) {
    s = String(s == null ? "" : s).trim().replace(/,/g, "");
    if (s === "") return 0;
    return QTY_RE.test(s) ? Number(s) : null;
  }
  const fmtNum = (n, d) => Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: d || 0, maximumFractionDigits: 2 });
  const L = (n, sign) => { n = num(n); return `${n < 0 ? "−" : sign && n > 0 ? "+" : ""}${fmtNum(n)} L`; };
  const RS = (p, sign) => { p = Math.round(num(p)); return `${p < 0 ? "−" : sign && p > 0 ? "+" : ""}Rs. ${fmtNum(p / 100, p % 100 ? 2 : 0)}`; };
  const timeOf = (iso) => { try { return new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }); } catch (e) { return ""; } };
  function ago(iso) {
    if (!iso) return "—";
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return `${m} min ago`;
    if (m < 1440) return `${Math.round(m / 60)} h ago`;
    return `${Math.round(m / 1440)} d ago`;
  }
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function icon(name, cls) {
    const ns = "http://www.w3.org/2000/svg";
    const s = document.createElementNS(ns, "svg");
    s.setAttribute("class", cls || "h-5 w-5"); s.setAttribute("aria-hidden", "true");
    const u = document.createElementNS(ns, "use"); u.setAttribute("href", `/ashapura-mis-demo/static/icons/sprite.svg#${name}`); s.appendChild(u);
    return s;
  }
  function setText(sel, text, scope) { $$(sel, scope || root).forEach((e) => (e.textContent = text)); }
  function show(node, on) { if (node) node.hidden = !on; }

  /** Sale amount in paise, mirroring the server's sale_amount() (the server recalculates it). */
  function saleAmount(c, q) {
    if (!c || !q || c.rate == null) return 0;
    const r = pFromRupees(c.rate);
    switch (c.pricing_unit) {
      case "litre": return Math.round(q * r);
      case "kilolitre": return Math.round((q * r) / 1000);
      case "delivery": return r;
      default: {
        const size = num(c.container_size_l);
        if (!size || q % size !== 0) return NaN;
        return Math.round((q / size) * r);
      }
    }
  }
  function getGps() {
    if (!("geolocation" in navigator)) return Promise.resolve(null);
    return new Promise((resolve) => {
      const tm = setTimeout(() => resolve(null), 4000);
      navigator.geolocation.getCurrentPosition(
        (p) => { clearTimeout(tm); resolve({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), accuracy: Math.round(p.coords.accuracy) }); },
        () => { clearTimeout(tm); resolve(null); },
        { enableHighAccuracy: true, timeout: 4000, maximumAge: 60000 });
    });
  }

  // ------------------------------------------------------------ state
  const S = { data: null, fromCache: false, queue: [], view: "home", preset: {}, recon: null };
  const methodKind = (code) => ((S.data && S.data.payment_methods) || []).find((m) => m.code === code)?.kind;
  const waiting = () => S.queue.filter((q) => q.status === "waiting");
  const eff = () => Q.pendingEffect(S.queue, methodKind);
  const trip = () => S.data && S.data.trip;
  const active = () => trip() && trip().status === "active";
  const waterNow = () => (S.data && S.data.vehicle ? num(S.data.vehicle.water_l) - eff().water : 0);

  /** Customers with balances including entries still waiting on this phone (provisional), in paise. */
  function customers() {
    const list = ((S.data && S.data.customers) || []).map((c) => Object.assign({}, c, { out_p: pFromRupees(c.outstanding), limit_p: pFromRupees(c.credit_limit) }));
    for (const e of waiting()) {
      const p = e.payload || {};
      const c = list.find((x) => x.id === p.customer_id);
      if (!c) continue;
      if (e.op === "record_delivery") c.out_p += (saleAmount(c, num(p.qty_l)) || 0) - pFromRupees(p.current_paid) - pFromRupees(p.previous_recovered);
      if (e.op === "record_collection") c.out_p -= (p.payments || []).reduce((a, l) => a + pFromRupees(l.amount), 0);
    }
    return list;
  }

  // ------------------------------------------------------------ loading
  async function load() {
    try {
      const r = await fetch("/api/driver/home", { credentials: "same-origin", headers: { Accept: "application/json" } });
      if (r.status === 401) { location.href = "/login?next=/driver"; return; }
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error((d && d.error) || "Could not load");
      S.data = d; S.fromCache = false;
      // a minimal copy for offline use (no phone numbers)
      Q.cacheSet("home", Object.assign({}, d, { customers: (d.customers || []).map((c) => Object.assign({}, c, { phone: undefined })) }));
    } catch (e) {
      const cached = await Q.cacheGet("home").catch(() => undefined);
      if (cached) { S.data = cached; S.fromCache = true; }
      else if (!S.data) { show($('[data-d="loading"]'), false); const f = $('[data-d="fatal"]'); f.textContent = e.message || "Could not load"; f.hidden = false; return; }
    }
    show($('[data-d="loading"]'), false);
    show($('[data-d="fatal"]'), false);
    render();
  }
  async function refreshQueue() { S.queue = await Q.list().catch(() => []); if (S.data) render(); }

  // ------------------------------------------------------------ navigation
  const FORM_VIEWS = new Set(["deliver", "collect", "atm_refill", "atm_collect", "request", "issue"]);
  function go(view, preset) {
    S.view = view; S.preset = preset || {};
    $$("[data-view]", root).forEach((s) => (s.hidden = s.dataset.view !== view));
    $$("[data-tabbtn]", root).forEach((b) => {
      const on = b.dataset.tabbtn === view;
      b.classList.toggle("text-blue", on); b.classList.toggle("text-muted", !on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    show($("[data-back]", root), FORM_VIEWS.has(view));
    if (FORM_VIEWS.has(view)) openForm(view);
    if (view === "reconcile") openReconcile();
    window.scrollTo(0, 0);
  }

  // ------------------------------------------------------------ render
  function render() {
    const d = S.data;
    const tr = d.trip, v = d.vehicle;
    const w = waiting().length, rej = S.queue.filter((q) => q.status === "rejected").length;
    show($('[data-d="waiting-badge"]'), w > 0); setText('[data-d="waiting-n"]', String(w));
    const sub = $('[data-d="subtitle"]');
    if (tr && v) { sub.textContent = `${v.name} · ${(d.route && d.route.name) || "—"} · ${t("trip")} ${String(tr.trip_no).padStart(2, "0")}`; sub.hidden = false; } else sub.hidden = true;
    show($('[data-d="from-cache"]'), S.fromCache);
    show($('[data-d="rejected"]'), rej > 0); setText('[data-d="rejected-n"]', String(rej));
    show($('[data-d="no-trip"]'), !tr);
    show($('[data-d="trip-home"]'), !!(tr && v));
    if (tr && v) renderHome();
    renderRoute();
    renderMore();
    fillLists();
    if (FORM_VIEWS.has(S.view)) updateForm(S.view);
    if (S.view === "reconcile" && !$('[data-dform="submit_reconciliation"]').hidden) updateRecon();
  }

  function renderHome() {
    const d = S.data, tr = d.trip, v = d.vehicle, st = d.stats || {};
    const e = eff();
    const water = waterNow(), cap = num(v.capacity_l) || 1;
    const pct = Math.max(0, Math.min(100, Math.round((water / cap) * 100)));
    setText('[data-d="water"]', L(water));
    $('[data-d="water-fill"]').setAttribute("width", String(pct));
    $('[data-d="water-bar"]').setAttribute("aria-valuenow", String(pct));
    setText('[data-d="water-pct"]', `${pct}% · ${L(cap)}`);
    setText('[data-d="issued"]', L(st.issued_l));
    show($('[data-d="water-prov"]'), e.water > 0);
    const stats = {
      customer_cash: RS(pFromRupees(st.customer_cash)), atm_cash: RS(pFromRupees(st.atm_cash)), credit_given: RS(pFromRupees(st.credit_given)),
      cash_in_hand: RS(pFromRupees(v.cash) + e.cash), digital: RS(pFromRupees(st.customer_digital) + pFromRupees(st.atm_digital)),
      deliveries_done: `${st.stops_done || 0} / ${st.stops_total || 0}`,
    };
    Object.entries(stats).forEach(([k, val]) => setText(`[data-d="s-${k}"]`, val));

    const loads = (d.loads || []).filter((l) => l.status === "issued");
    const box = $('[data-d="loads"]');
    box.replaceChildren(...loads.map(loadCard));
    $('[data-d="floats"]').replaceChildren(...(d.floats || []).filter((x) => x.status === "issued").map(floatCard));
    const open = tr.status === "planned" || tr.status === "active";
    const ww = $('[data-d="waiting-water"]');
    if (!loads.length && water <= 0 && open) {
      const asked = (d.requests || []).filter((r) => r.status === "open").reduce((a, r) => a + num(r.qty_l), 0);
      setText('[data-d="waiting-water-text"]', asked > 0 ? `${t("planned_water")}: ${L(asked)}` : t("ask_plant_or_request"));
      ww.hidden = false;
    } else ww.hidden = true;
    const start = $('[data-act="start_trip"]');
    start.hidden = tr.status !== "planned";
    start.disabled = loads.length > 0;

    const next = active() ? (d.stops || []).find((s) => s.status === "pending") : null;
    const nb = $('[data-d="next"]');
    nb.hidden = !next;
    if (next) {
      setText('[data-d="next-name"]', next.name);
      setText('[data-d="next-addr"]', `${next.address || ""}${next.planned_qty_l ? " · " + L(next.planned_qty_l) : ""}`);
      const dv = $('[data-d="next-deliver"]'), rf = $('[data-d="next-refill"]'), co = $('[data-d="next-collect"]');
      dv.hidden = next.type !== "customer"; rf.hidden = next.type !== "atm"; co.hidden = next.type !== "atm";
      dv.onclick = () => go("deliver", { customer_id: next.customer_id, stop_id: next.id });
      rf.onclick = () => go("atm_refill", { atm_id: next.atm_id });
      co.onclick = () => go("atm_collect", { atm_id: next.atm_id });
      const nav = $('[data-d="next-nav"]');
      nav.hidden = !next.lat;
      if (next.lat) nav.href = mapsUrl(next.lat, next.lng);
    }
    show($('[data-d="home-actions"]'), active());
    const aw = $('[data-d="awaiting"]');
    aw.hidden = tr.status !== "awaiting_reconciliation";
    if (d.recon) setText('[data-d="awaiting-text"]', `${d.recon.ref} · ${String(d.recon.status).replace(/_/g, " ")}`);
    const rr = $('[data-d="recon-receipt"]');
    if (rr) { rr.hidden = !d.recon; if (d.recon) rr.href = `/reconciliation/${encodeURIComponent(d.recon.id)}/receipt`; }
  }
  const mapsUrl = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(lat)},${encodeURIComponent(lng)}`;

  function loadCard(l) {
    const c = el("section", "rounded-2xl border-2 border-warning/40 bg-warning-50 p-4");
    c.append(el("div", "text-sm font-semibold text-muted", t("water_issued_by_plant")), el("div", "num text-3xl font-extrabold text-navy", L(l.qty_l)),
      el("div", "text-xs text-muted", `${l.ref} · ${l.storage}`));
    const g = el("div", "mt-3 grid grid-cols-2 gap-2");
    const ok = el("button", "btn btn-success btn-xl", t("accept_load")); ok.type = "button";
    ok.addEventListener("click", async () => {
      ok.disabled = true;
      try { await window.amsPost("/api/cmd/respond_load", { idem: window.amsUuid(), payload: { load_id: l.id, accept: true } }); toast("good", t("accept_load")); await load(); }
      catch (e) { toast("bad", e.message); } finally { ok.disabled = false; }
    });
    const no = el("button", "btn btn-secondary btn-xl", t("report_difference")); no.type = "button";
    no.addEventListener("click", () => openDialog("dlg-dispute", { load_id: l.id }));
    g.append(ok, no); c.append(g);
    return c;
  }

  function floatCard(fl) {
    const c = el("section", "rounded-2xl border-2 border-warning/40 bg-warning-50 p-4");
    c.append(el("div", "text-sm font-semibold text-muted", t("opening_cash_given")), el("div", "num text-3xl font-extrabold text-navy", RS(pFromRupees(fl.amount))),
      el("div", "text-xs text-muted", fl.ref));
    const g = el("div", "mt-3 grid grid-cols-2 gap-2");
    const ok = el("button", "btn btn-success btn-xl", t("accept_cash")); ok.type = "button";
    ok.addEventListener("click", async () => {
      ok.disabled = true;
      try { await window.amsPost("/api/cmd/respond_opening_cash", { idem: window.amsUuid(), payload: { float_id: fl.id, accept: true } }); toast("good", t("accept_cash")); await load(); }
      catch (e) { toast("bad", e.message); } finally { ok.disabled = false; }
    });
    const no = el("button", "btn btn-secondary btn-xl", t("report_difference")); no.type = "button";
    no.addEventListener("click", () => openDialog("dlg-float-dispute", { float_id: fl.id }));
    g.append(ok, no); c.append(g);
    return c;
  }

  function renderRoute() {
    const d = S.data, stops = d.stops || [];
    setText('[data-d="route-name"]', (d.route && d.route.name) || "—");
    const ins = $('[data-d="route-instr"]');
    ins.hidden = !(d.route && d.route.instructions); if (!ins.hidden) ins.textContent = d.route.instructions;
    show($('[data-d="route-empty"]'), !stops.length);
    $('[data-d="stops"]').replaceChildren(...stops.map((s) => {
      const li = el("li", "rounded-xl bg-white p-3 shadow-sm" + (s.status !== "pending" ? " opacity-70" : ""));
      const row = el("div", "flex items-start gap-3");
      row.append(el("span", "grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-bold " +
        (s.status === "done" ? "bg-success text-white" : s.status === "skipped" ? "bg-warning text-white" : "bg-blue-50 text-blue"), String(s.seq)));
      const mid = el("div", "min-w-0 flex-1");
      const nm = el("div", "font-semibold", s.name + " "); if (s.type === "atm") nm.append(el("span", "text-xs text-muted", "ATM"));
      mid.append(nm, el("div", "text-sm text-muted", `${s.address || ""}${s.planned_qty_l ? " · " + L(s.planned_qty_l) : ""}`));
      const badge = el("div", "mt-1");
      badge.append(el("span", "badge " + (s.status === "done" ? "badge-good" : s.status === "skipped" ? "badge-warn" : ""), t(s.status)));
      if (s.skip_reason) badge.append(el("span", "ml-2 text-xs text-muted", s.skip_reason));
      mid.append(badge); row.append(mid);
      if (s.lat) { const a = el("a", "rounded-lg p-2 text-blue"); a.href = mapsUrl(s.lat, s.lng); a.target = "_blank"; a.rel = "noopener noreferrer"; a.setAttribute("aria-label", t("navigate")); a.append(icon("navigation", "h-6 w-6")); row.append(a); }
      li.append(row);
      if (active() && s.status === "pending") {
        const g = el("div", "mt-2 grid grid-cols-2 gap-2");
        if (s.type === "customer") { const b = el("button", "btn btn-primary btn-lg", t("customer_delivery")); b.type = "button"; b.onclick = () => go("deliver", { customer_id: s.customer_id, stop_id: s.id }); g.append(b); }
        if (s.type === "atm") { const b = el("button", "btn btn-teal btn-lg", t("atm_refill")); b.type = "button"; b.onclick = () => go("atm_refill", { atm_id: s.atm_id }); g.append(b); }
        const sk = el("button", "btn btn-secondary btn-lg", t("skip_stop")); sk.type = "button";
        sk.onclick = () => openDialog("dlg-skip", { trip_stop_id: s.id }, { "stop-name": s.name });
        g.append(sk); li.append(g);
      }
      return li;
    }));
  }

  function renderMore() {
    const d = S.data;
    const q = S.queue;
    show($('[data-m="synced"]'), q.length === 0);
    $('[data-m="queue"]').replaceChildren(...q.map((e) => {
      const li = el("li", "flex items-start justify-between gap-2 rounded-lg border border-line p-2 text-sm");
      const info = el("div"); info.append(el("div", "font-medium", e.label),
        el("div", "text-xs text-muted", `${timeOf(e.created_at)} · ${e.status === "waiting" ? t("waiting_sync") : t("requires_review") + ": " + (e.error || "")}`));
      li.append(info);
      if (e.status === "rejected") { const b = el("button", "btn btn-ghost btn-sm", "OK"); b.type = "button"; b.onclick = () => Q.discard(e.id); li.append(b); }
      return li;
    }));
    const err = $('[data-m="sync-error"]'); err.hidden = !Q.lastError; if (Q.lastError) err.textContent = Q.lastError;
    const tr = d.trip;
    show($('[data-m="expense"]'), !!(tr && (tr.status === "active" || tr.status === "awaiting_reconciliation")));
    const dels = d.deliveries || [];
    show($('[data-m="corrections"]'), dels.length > 0);
    $('[data-m="deliveries"]').replaceChildren(...dels.map((x) => {
      const li = el("li", "flex items-center justify-between gap-2 py-2 text-sm");
      li.append(el("span", "", `${timeOf(x.at)} · ${x.customer} · ${L(x.qty_l)}`));
      if (x.correction_pending) li.append(el("span", "badge badge-warn", t("pending")));
      else { const b = el("button", "btn btn-secondary btn-sm"); b.type = "button"; b.setAttribute("aria-label", t("correction")); b.append(icon("chevron-right", "h-4 w-4"));
        b.onclick = () => openDialog("dlg-corr", { delivery_id: x.id }, { "corr-what": `${x.customer} · ${L(x.qty_l)}` }); li.append(b); }
      return li;
    }));
  }

  function options(sel, items, keepFirst) {
    const cur = sel.value;
    const first = keepFirst ? sel.options[0] : null;
    sel.replaceChildren(...(first ? [first] : []), ...items.map(([v, label]) => { const o = el("option", "", label); o.value = v; return o; }));
    if (items.some(([v]) => v === cur)) sel.value = cur;
  }
  function fillLists() {
    const d = S.data;
    const cs = customers();
    $$('select[data-list="customers"]').forEach((s) => options(s, cs.map((c) => [c.id, `${c.name} (${c.code})`]), true));
    $$('select[data-list="owing"]').forEach((s) => options(s, cs.filter((c) => c.out_p > 0 || c.id === S.preset.customer_id).map((c) => [c.id, `${c.name} · ${RS(c.out_p)}`]), true));
    $$('select[data-list="atms"]').forEach((s) => options(s, (d.atms || []).map((a) => [a.id, `${a.name} (${a.code})`]), true));
    $$('select[data-list="plants"]').forEach((s) => options(s, (d.plants || []).map((p) => [p.id, p.name])));
    $$('select[data-list="expense_categories"]').forEach((s) => options(s, (d.expense_categories || []).map((c) => [c.id, c.name])));
    $$("[data-methods]").forEach((box) => {
      const name = box.dataset.methods;
      const cur = (box.querySelector("input:checked") || {}).value || "cash";
      box.replaceChildren(...(d.payment_methods || []).map((m) => {
        const lab = el("label", "choice");
        const inp = el("input", "sr-only"); inp.type = "radio"; inp.name = name; inp.value = m.code; inp.checked = m.code === cur;
        lab.append(inp, el("span", "", m.name));
        return lab;
      }));
    });
  }

  // ------------------------------------------------------------ forms
  const FORM_OF = { deliver: "record_delivery", collect: "record_collection", atm_refill: "record_atm_refill", atm_collect: "record_atm_collection", request: "request_water", issue: "report_issue" };
  const formFor = (view) => $(`[data-dform="${FORM_OF[view]}"]`);
  const val = (f, name) => { const e = f.elements[name]; if (!e) return ""; if (e instanceof RadioNodeList) return e.value; return e.type === "checkbox" ? e.checked : String(e.value).trim(); };
  function setErrors(f, list) {
    const box = $('[data-o="errors"]', f);
    if (box) box.replaceChildren(...list.map((m) => el("div", "notice notice-bad", m)));
    return list;
  }
  function o(f, key) { return $(`[data-o="${key}"]`, f); }

  function openForm(view) {
    const f = formFor(view);
    f.reset();
    delete f.dataset.idem;
    setErrors(f, []);
    if (!S.data) return;
    fillLists();
    const p = S.preset || {};
    if (p.customer_id && f.elements.customer_id) f.elements.customer_id.value = p.customer_id;
    if (p.atm_id && f.elements.atm_id) f.elements.atm_id.value = p.atm_id;
    if (f.elements.trip_stop_id) f.elements.trip_stop_id.value = p.stop_id || "";
    updateForm(view);
  }

  function updateForm(view) {
    const f = formFor(view);
    if (!S.data) return [];
    const water = waterNow();
    if (view === "deliver") {
      const c = customers().find((x) => x.id === val(f, "customer_id"));
      const q = qty(val(f, "qty_l"));
      const sale = c && q ? saleAmount(c, q) : 0;
      const paid = toPaise(val(f, "current_paid")), rec = toPaise(val(f, "previous_recovered"));
      const paidP = paid || 0, recP = c && c.out_p > 0 ? rec || 0 : 0;
      const credit = (sale || 0) - paidP, total = paidP + recP;
      const after = (c ? c.out_p : 0) + Math.max(credit, 0) - recP;
      show(o(f, "cust-box"), !!c);
      if (c) {
        const unit = c.pricing_unit === "kilolitre" ? "1,000 L" : c.pricing_unit === "litre" ? "L" : c.pricing_unit;
        o(f, "rate").textContent = c.rate == null ? "—" : `${RS(pFromRupees(c.rate))} / ${unit}`;
        o(f, "before").textContent = RS(c.out_p); o(f, "before").className = c.out_p > 0 ? "text-warning" : "";
        o(f, "water").textContent = L(water);
        o(f, "before2").textContent = RS(c.out_p);
      }
      show(o(f, "rec-box"), !!(c && c.out_p > 0));
      o(f, "sale").textContent = RS(sale || 0); o(f, "sale2").textContent = RS(sale || 0);
      o(f, "paid").textContent = RS(paidP); o(f, "credit").textContent = RS(Math.max(credit, 0)); o(f, "credit").className = credit > 0 ? "text-warning" : "";
      o(f, "rec").textContent = RS(recP); o(f, "total").textContent = RS(total); o(f, "after").textContent = RS(after);
      o(f, "water-after").textContent = L(water - (q || 0)); o(f, "btn-total").textContent = RS(total);
      const method = val(f, "method") || "cash", split = method === "cash" && val(f, "split") === true;
      show(o(f, "pay-box"), total > 0);
      show(o(f, "split-box"), method === "cash");
      show(o(f, "upi-box"), split);
      show(o(f, "ref-box"), total > 0 && (methodKind(method) === "digital" || split));
      const upi = split ? toPaise(val(f, "upi_part")) : 0;
      const errs = [];
      if (q === null) errs.push(`${t("litres_delivered")}: ?`);
      if (paid === null || rec === null || upi === null) errs.push(`${t("amount")}: ?`);
      if (c && q && isNaN(sale)) errs.push(`Quantity must be a whole number of ${L(c.container_size_l)} containers`);
      if (c && c.rate == null) errs.push(`${t("rate")}: —`);
      if (paidP > (sale || 0)) errs.push(t("pay_more_than_sale"));
      if (credit > 0 && c && !c.credit_allowed) errs.push(t("credit_not_allowed"));
      else if (credit > 0 && c && after > c.limit_p) errs.push(`${t("credit_limit_exceeded")}: ${RS(after)} > ${RS(c.limit_p)}`);
      if (c && recP > c.out_p) errs.push(`${t("old_credit_recovered")} > ${RS(c.out_p)}`);
      if (q && q > water) errs.push(`${t("water_remaining")}: ${L(water)}`);
      if (split && upi > total) errs.push("UPI > total");
      return setErrors(f, errs);
    }
    if (view === "collect") {
      const c = customers().find((x) => x.id === val(f, "customer_id"));
      const a = toPaise(val(f, "amount"));
      show(o(f, "cust-box"), !!c);
      if (c) { o(f, "before").textContent = RS(c.out_p); o(f, "after").textContent = RS(c.out_p - (a || 0)); }
      o(f, "btn-total").textContent = RS(a || 0);
      show(o(f, "ref-box"), methodKind(val(f, "method") || "cash") === "digital");
      const errs = [];
      if (a === null) errs.push(`${t("amount_collected")}: ?`);
      if (c && a > c.out_p) errs.push(`${t("amount_collected")} > ${RS(c.out_p)}`);
      return setErrors(f, errs);
    }
    if (view === "atm_refill" || view === "atm_collect") {
      const atm = (S.data.atms || []).find((x) => x.id === val(f, "atm_id"));
      show(o(f, "atm-box"), !!atm);
      if (atm) {
        o(f, "atm-title").textContent = `${atm.name} · ${atm.location || ""}`;
        o(f, "atm-cap").textContent = L(atm.capacity_l);
        const lr = atm.last_refill;
        o(f, "atm-refill").textContent = lr ? `${L(lr.qty_l)} · ${ago(lr.at)}` : "—";
        o(f, "atm-level").textContent = lr && lr.level_after_l != null ? `${L(lr.level_after_l)} (${lr.level_source}, ${timeOf(lr.at)})` : "Unknown";
        o(f, "atm-coll").textContent = atm.last_collection_at ? ago(atm.last_collection_at) : "—";
      }
      const errs = [];
      if (view === "atm_refill") {
        const q = qty(val(f, "qty_l")), b = qty(val(f, "level_before_l")), a = qty(val(f, "level_after_l"));
        show(o(f, "src-box"), !!(val(f, "level_before_l") || val(f, "level_after_l")));
        o(f, "water").textContent = L(water); o(f, "water-after").textContent = L(water - (q || 0)); o(f, "btn-total").textContent = L(q || 0);
        if (q === null || b === null || a === null) errs.push(`${t("litres_delivered")}: ?`);
        if (q && q > water) errs.push(`${t("water_remaining")}: ${L(water)}`);
        if (atm && b && val(f, "level_source") === "measured" && b + (q || 0) > num(atm.capacity_l)) errs.push(`ATM capacity ${L(atm.capacity_l)}`);
      } else {
        const a = toPaise(val(f, "amount"));
        o(f, "btn-total").textContent = RS(a || 0);
        show(o(f, "ref-box"), methodKind(val(f, "method") || "cash") === "digital");
        if (a === null) errs.push(`${t("amount_collected")}: ?`);
      }
      return setErrors(f, errs);
    }
    if (view === "request") {
      o(f, "open-requests").replaceChildren(...(S.data.requests || []).filter((r) => r.status === "open").map((r) => el("div", "notice notice-info", `${r.ref} · ${L(r.qty_l)} · ${t("pending")}`)));
      const q = qty(val(f, "qty_l"));
      return setErrors(f, q === null ? [`${t("litres_needed")}: ?`] : []);
    }
    if (view === "issue") {
      show(o(f, "lost-box"), val(f, "issue_type") === "leakage");
      const q = qty(val(f, "qty_l"));
      return setErrors(f, q === null ? [`${t("litres_lost")}: ?`] : []);
    }
    return [];
  }

  function buildPayload(view, f) {
    const tr = trip();
    if (view === "deliver") {
      const c = customers().find((x) => x.id === val(f, "customer_id"));
      const paidP = toPaise(val(f, "current_paid")) || 0, recP = c && c.out_p > 0 ? toPaise(val(f, "previous_recovered")) || 0 : 0;
      const total = paidP + recP, method = val(f, "method") || "cash";
      const split = method === "cash" && val(f, "split") === true;
      const upi = split ? toPaise(val(f, "upi_part")) || 0 : 0;
      const ref = val(f, "reference");
      const payments = split
        ? [{ method: "cash", amount: rupeeStr(total - upi), reference: "" }, { method: "upi", amount: rupeeStr(upi), reference: ref }].filter((x) => toPaise(x.amount) > 0)
        : total > 0 ? [{ method, amount: rupeeStr(total), reference: ref }] : [];
      return [{ trip_id: tr.id, customer_id: c.id, trip_stop_id: val(f, "trip_stop_id") || null, qty_l: val(f, "qty_l"), current_paid: rupeeStr(paidP),
        previous_recovered: rupeeStr(recP), payments, notes: val(f, "notes") }, `${c.name} · ${L(val(f, "qty_l"))}`];
    }
    if (view === "collect") {
      const c = customers().find((x) => x.id === val(f, "customer_id"));
      const a = toPaise(val(f, "amount"));
      return [{ trip_id: tr.id, customer_id: c.id, payments: [{ method: val(f, "method") || "cash", amount: rupeeStr(a), reference: val(f, "reference") }] }, `${c.name} · ${RS(a)}`];
    }
    if (view === "atm_refill") {
      const atm = S.data.atms.find((x) => x.id === val(f, "atm_id"));
      const b = val(f, "level_before_l"), a = val(f, "level_after_l");
      return [{ trip_id: tr.id, atm_id: atm.id, qty_l: val(f, "qty_l"), level_before_l: b || null, level_after_l: a || null, level_source: b || a ? val(f, "level_source") : "unknown" },
        `${atm.name} · ${L(val(f, "qty_l"))}`];
    }
    if (view === "atm_collect") {
      const atm = S.data.atms.find((x) => x.id === val(f, "atm_id"));
      const a = toPaise(val(f, "amount"));
      return [{ trip_id: tr.id, atm_id: atm.id, amount: rupeeStr(a), method: val(f, "method") || "cash", reference: val(f, "reference"),
        counter_reading: val(f, "counter_reading"), remarks: val(f, "remarks") }, `${atm.name} · ${RS(a)}`];
    }
    if (view === "request") return [{ trip_id: tr.id, qty_l: val(f, "qty_l"), note: val(f, "note") }, `${t("request_water")} ${val(f, "qty_l")} L`];
    if (view === "issue") return [{ trip_id: tr.id, issue_type: val(f, "issue_type"), description: val(f, "description"), qty_l: val(f, "issue_type") === "leakage" ? val(f, "qty_l") || null : null }, t("report_issue")];
    return [null, ""];
  }
  function ready(view, f) {
    if (!trip()) return false;
    if (view === "deliver") return !!val(f, "customer_id") && qty(val(f, "qty_l")) > 0;
    if (view === "collect") return !!val(f, "customer_id") && toPaise(val(f, "amount")) > 0;
    if (view === "atm_refill") return !!val(f, "atm_id") && qty(val(f, "qty_l")) > 0;
    if (view === "atm_collect") return !!val(f, "atm_id") && toPaise(val(f, "amount")) > 0;
    if (view === "request") return qty(val(f, "qty_l")) > 0;
    if (view === "issue") return !!val(f, "description");
    return true;
  }

  async function submitEntry(view, f) {
    if (f.dataset.busy) return;
    const errs = updateForm(view);
    if (errs.length) return;
    if (!ready(view, f)) { setErrors(f, [t("submit") + ": ?"]); return; }
    const [payload, label] = buildPayload(view, f);
    f.dataset.busy = "1";
    $$("button", f).forEach((b) => (b.disabled = true));
    try {
      payload.gps = await getGps();
      const op = FORM_OF[view];
      const r = await Q.submit(op, payload, label);
      if (r.mode === "synced") {
        const res = r.result || {};
        const rn = (res.receipts || []).map((x) => x.receipt_no).join(", ");
        toast("good", `${t("saved_online")} ${res.ref || res.receipt_no || ""}${rn ? " · " + rn : ""}`.trim());
      } else toast("info", t("saved_device"));
      go("home");
      if (r.mode === "synced") await load(); else await refreshQueue();
    } catch (e) {
      setErrors(f, [e.message]);
      toast("bad", e.message);
    } finally {
      delete f.dataset.busy;
      $$("button", f).forEach((b) => (b.disabled = false));
    }
  }

  // ------------------------------------------------------------ dialogs (load dispute, skip, correction)
  function openDialog(id, values, texts) {
    const d = document.getElementById(id);
    const f = $("form", d);
    if (f) { f.reset(); setErrors(f, []); }
    Object.entries(values || {}).forEach(([k, v]) => { if (f && f.elements[k]) f.elements[k].value = v; });
    Object.entries(texts || {}).forEach(([k, v]) => setText(`[data-o="${k}"]`, v, d));
    d.showModal();
    const first = $("input:not([type=hidden]), select, textarea", d);
    if (first) first.focus();
  }
  async function submitDialog(f) {
    const op = f.dataset.dform;
    const v = (n) => val(f, n);
    let payload, label = "", offline = false;
    if (op === "respond_load") {
      if (!(qty(v("reported_qty_l")) >= 0) || v("reported_qty_l") === "" || !v("note")) { setErrors(f, [`${t("reported_qty")} / ${t("reason")}`]); return; }
      payload = { load_id: v("load_id"), accept: false, reported_qty_l: v("reported_qty_l"), note: v("note") };
    } else if (op === "respond_opening_cash") {
      if (v("reported_amount") === "" || toPaise(v("reported_amount")) === null || !v("note")) { setErrors(f, [`${t("reported_amount")} / ${t("reason")}`]); return; }
      payload = { float_id: v("float_id"), accept: false, reported_amount: v("reported_amount"), note: v("note") };
    } else if (op === "skip_stop") {
      payload = { trip_stop_id: v("trip_stop_id"), reason: v("reason"), gps: await getGps() };
      label = `${t("skip_stop")} ${$('[data-o="stop-name"]', f.closest("dialog")).textContent}`; offline = true;
    } else if (op === "request_correction") {
      if (!(qty(v("new_qty_l")) > 0) || !v("reason")) { setErrors(f, [`${t("correct_litres")} / ${t("reason")}`]); return; }
      payload = { delivery_id: v("delivery_id"), new_qty_l: v("new_qty_l"), reason: v("reason") };
    } else return;
    if (f.dataset.busy) return;
    f.dataset.busy = "1";
    $$("button", f).forEach((b) => (b.disabled = true));
    try {
      if (offline) {
        const r = await Q.submit(op, payload, label);
        toast(r.mode === "synced" ? "good" : "info", r.mode === "synced" ? t("saved_online") : t("saved_device"));
        f.closest("dialog").close();
        if (r.mode === "synced") await load(); else await refreshQueue();
      } else {
        await window.amsPost(`/api/cmd/${op}`, { idem: window.amsUuid(), payload });
        toast("good", op === "respond_load" || op === "respond_opening_cash" ? t("report_difference") : t("saved_online"));
        f.closest("dialog").close();
        await load();
      }
    } catch (e) { setErrors(f, [e.message]); toast("bad", e.message); }
    finally { delete f.dataset.busy; $$("button", f).forEach((b) => (b.disabled = false)); }
  }

  // ------------------------------------------------------------ expense (online only)
  async function submitExpense(f) {
    const a = toPaise(val(f, "amount"));
    if (!a) { setErrors(f, [`${t("amount")}: ?`]); return; }
    if (f.dataset.busy) return;
    f.dataset.busy = "1";
    try {
      await window.amsPost("/api/cmd/record_expense", { idem: window.amsUuid(), payload: { trip_id: trip().id, paid_from: "vehicle", category_id: val(f, "category_id"), amount: rupeeStr(a), description: val(f, "description") } });
      toast("good", `${t("saved_online")} · ${t("pending")}`);
      f.elements.amount.value = ""; f.elements.description.value = "";
      setErrors(f, []);
    } catch (e) { setErrors(f, [e.message]); toast("bad", e.message); } finally { delete f.dataset.busy; }
  }

  // ------------------------------------------------------------ reconciliation (online only)
  const RF = () => $('[data-dform="submit_reconciliation"]');
  const R = (k) => $(`[data-r="${k}"]`);
  async function openReconcile() {
    const f = RF(), blocked = R("blocked");
    f.hidden = true; blocked.hidden = true; R("loading").hidden = true;
    const tr = trip();
    const block = (msg, tone) => { blocked.className = `notice ${tone || "notice-info"}`; blocked.replaceChildren(document.createTextNode(msg)); blocked.hidden = false; };
    if (!tr || tr.status !== "active") return block(tr && tr.status === "awaiting_reconciliation" ? t("awaiting_plant") : t("no_trip"));
    if (!navigator.onLine) return block(`${t("offline")}: ${t("reconcile")} needs a connection.`, "notice-warn");
    const w = waiting().length;
    if (w > 0) {
      block(`${w} ${t("waiting_sync")} `, "notice-warn");
      const b = el("button", "btn btn-primary btn-sm ml-2", t("sync_now")); b.type = "button";
      b.onclick = async () => { await Q.syncNow(); await load(); await refreshQueue(); openReconcile(); };
      blocked.append(b);
      return;
    }
    R("loading").hidden = false;
    try {
      const r = await fetch(`/api/recon_preview?trip_id=${encodeURIComponent(tr.id)}`, { credentials: "same-origin" });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error((d && d.error) || "Could not load");
      S.recon = d;
    } catch (e) { R("loading").hidden = true; return block(e.message, "notice-bad"); }
    R("loading").hidden = true;
    f.reset();
    const k = S.preset.kind;
    if (k) f.elements.kind.value = k;
    delete f.dataset.idem;
    setErrors(f, []);
    fillLists();
    fillStorages();
    const pv = S.recon, W = pv.water, C = pv.cash, I = pv.info;
    const neg = (x) => L(-num(x));
    R("w-opening").textContent = L(W.opening_l); R("w-issued").textContent = L(W.plant_issued_l); R("w-additional").textContent = L(W.additional_l);
    R("w-customers").textContent = neg(W.customer_l); R("w-atms").textContent = neg(W.atm_l); R("w-returned").textContent = neg(W.returned_l);
    R("w-loss").textContent = neg(W.loss_l); R("w-expected").textContent = L(W.expected_l);
    R("c-opening").textContent = RS(pFromRupees(C.opening)); R("c-customer").textContent = RS(pFromRupees(C.customer_cash_current));
    R("c-recovered").textContent = RS(pFromRupees(C.credit_recovered_cash)); R("c-atm").textContent = RS(pFromRupees(C.atm_cash));
    R("c-handed").textContent = RS(-pFromRupees(C.handed_over)); R("c-expenses").textContent = RS(-pFromRupees(C.expenses)); R("c-expected").textContent = RS(pFromRupees(C.expected));
    const dp = pFromRupees(I.digital_pending), dv = pFromRupees(I.digital_verified), pe = pFromRupees(I.pending_expenses);
    R("c-info").textContent = `${t("digital")}: ${RS(dp + dv)} (pending ${RS(dp)}) · ${t("credit_given")}: ${RS(pFromRupees(I.credit_given))}${pe > 0 ? ` · Unapproved expenses: ${RS(pe)}` : ""}`;
    f.hidden = false;
    updateRecon();
  }
  function fillStorages() {
    const f = RF();
    const p = (S.data.plants || []).find((x) => x.id === f.elements.plant_id.value);
    options(f.elements.storage_id, ((p && p.storages) || []).map((s) => [s.id, s.name]));
  }
  function reconState() {
    const f = RF(), pv = S.recon;
    const expW = num(pv.water.expected_l), expC = pFromRupees(pv.cash.expected);
    const unmeasured = val(f, "unmeasured") === true;
    const measRaw = val(f, "measured_water_l"), countRaw = val(f, "counted_cash");
    const mW = unmeasured || measRaw === "" ? null : qty(measRaw);
    const cC = countRaw === "" ? null : toPaise(countRaw);
    const retN = qty(val(f, "return_water_l")), handP = toPaise(val(f, "handover_cash"));
    const kind = val(f, "kind");
    const wDiff = mW == null ? null : mW - expW;
    const cDiff = cC == null ? null : cC - expC;
    const needReason = unmeasured || (wDiff !== null && wDiff !== 0) || (cDiff !== null && cDiff !== 0) || (kind === "end_of_day" && pv.pending_stops > 0);
    const problems = [];
    if ((!unmeasured && measRaw !== "" && mW === null) || (countRaw !== "" && cC === null) || retN === null || handP === null) problems.push(`${t("amount")}: ?`);
    const maxRet = Math.min(mW == null ? expW : mW, expW);
    if ((retN || 0) > maxRet) problems.push(`${t("water_to_return")} > ${L(maxRet)}`);
    if (cC != null && (handP || 0) > Math.min(cC, expC)) problems.push(`${t("cash_to_hand_over")} > ${RS(Math.min(cC, expC))}`);
    if (needReason && !val(f, "reason")) problems.push(t("reason"));
    const ok = (unmeasured || measRaw !== "") && countRaw !== "" && problems.length === 0;
    return { f, expW, expC, unmeasured, mW, cC, retN: retN || 0, handP: handP || 0, kind, wDiff, cDiff, needReason, problems, ok };
  }
  function updateRecon() {
    if (!S.recon) return;
    const s = reconState(), f = s.f;
    f.elements.measured_water_l.disabled = s.unmeasured;
    const wd = R("w-diff"), cd = R("c-diff");
    wd.hidden = s.wDiff === null; if (s.wDiff !== null) { wd.className = `notice ${s.wDiff === 0 ? "notice-good" : "notice-warn"}`; wd.textContent = `${t("difference")}: ${L(s.wDiff, true)}`; }
    cd.hidden = s.cDiff === null; if (s.cDiff !== null) { cd.className = `notice ${s.cDiff === 0 ? "notice-good" : "notice-warn"}`; cd.textContent = `${t("difference")}: ${RS(s.cDiff, true)}`; }
    const toOffice = val(s.f, "cash_to") === "office";
    R("cashto-box").hidden = !(s.handP > 0);
    R("plant-box").hidden = !(s.retN > 0 || (s.handP > 0 && !toOffice));
    R("storage-box").hidden = !(s.retN > 0);
    R("carry").textContent = `${L(s.expW - s.retN)} · ${RS(s.expC - s.handP)}`;
    R("reason-box").hidden = !s.needReason;
    const ps = R("pending-stops");
    ps.hidden = !(s.kind === "end_of_day" && S.recon.pending_stops > 0);
    if (!ps.hidden) ps.textContent = `${S.recon.pending_stops} stops not done`;
    return s;
  }
  function confirmRecon() {
    const s = updateRecon();
    if (!s.ok) { setErrors(s.f, s.problems.length ? s.problems : [`${t("measured_water")} / ${t("counted_cash")}`]); return; }
    setErrors(s.f, []);
    const d = $("#dlg-recon");
    setText('[data-o="cf-water"]', s.unmeasured ? "UNMEASURED" : L(s.mW), d);
    setText('[data-o="cf-cash"]', RS(s.cC), d);
    setText('[data-o="cf-ret"]', L(s.retN), d);
    setText('[data-o="cf-hand"]', RS(s.handP), d);
    setText('[data-o="cf-carry"]', `${L(s.expW - s.retN)} · ${RS(s.expC - s.handP)}`, d);
    $('[data-o="cf-error"]', d).hidden = true;
    d.showModal();
  }
  async function sendRecon(btn) {
    const s = reconState(), f = s.f;
    if (!s.ok || btn.disabled) return;
    if (!f.dataset.idem) f.dataset.idem = window.amsUuid();
    btn.disabled = true;
    const d = $("#dlg-recon");
    try {
      const r = await window.amsPost("/api/cmd/submit_reconciliation", { idem: f.dataset.idem, payload: {
        trip_id: trip().id, kind: s.kind, measured_water_l: s.unmeasured ? null : val(f, "measured_water_l"), counted_cash: rupeeStr(s.cC),
        return_water_l: String(s.retN), handover_cash: rupeeStr(s.handP), cash_to: val(f, "cash_to") || "plant",
        plant_id: s.retN > 0 || (s.handP > 0 && val(f, "cash_to") !== "office") ? val(f, "plant_id") || null : null,
        storage_id: s.retN > 0 ? val(f, "storage_id") || null : null, reason: val(f, "reason"), gps: await getGps() } });
      delete f.dataset.idem;
      toast("good", `${r.ref} · ${String(r.status || "").replace(/_/g, " ")}`);
      d.close();
      await load();
      go("home");
    } catch (e) {
      if (e.status !== 0) delete f.dataset.idem; // keep the same key only when the answer was lost
      const box = $('[data-o="cf-error"]', d); box.textContent = e.message; box.hidden = false;
      toast("bad", e.message);
    } finally { btn.disabled = false; }
  }

  // ------------------------------------------------------------ events
  root.addEventListener("click", async (ev) => {
    const g = ev.target.closest("[data-go]");
    if (g) { go(g.dataset.go, g.dataset.kind ? { kind: g.dataset.kind } : {}); return; }
    const fp = ev.target.closest("[data-fillpay]");
    if (fp) {
      const f = fp.closest("form");
      const c = customers().find((x) => x.id === val(f, "customer_id"));
      const sale = c ? saleAmount(c, qty(val(f, "qty_l")) || 0) : 0;
      f.elements.current_paid.value = fp.dataset.fillpay === "full" && sale > 0 ? rupeeStr(sale) : "0";
      updateForm("deliver");
      return;
    }
    const act = ev.target.closest("[data-act]");
    if (!act) return;
    if (act.dataset.act === "sync") { act.disabled = true; await Q.syncNow(); await load(); await refreshQueue(); act.disabled = false; }
    if (act.dataset.act === "start_trip") {
      act.disabled = true;
      try { await window.amsPost("/api/cmd/start_trip", { idem: window.amsUuid(), payload: { trip_id: trip().id, gps: await getGps() } }); toast("good", t("start_trip")); await load(); }
      catch (e) { toast("bad", e.message); } finally { act.disabled = false; }
    }
  });
  document.addEventListener("click", (ev) => {
    const b = ev.target.closest('[data-act="recon-confirm"]');
    if (b) sendRecon(b);
  });
  const onEdit = (ev) => {
    const f = ev.target.closest && ev.target.closest("form[data-dform]");
    if (!f || !S.data) return;
    if (f.dataset.dform === "submit_reconciliation") { if (ev.target.name === "plant_id") fillStorages(); updateRecon(); return; }
    const view = Object.keys(FORM_OF).find((k) => FORM_OF[k] === f.dataset.dform);
    if (view) updateForm(view);
  };
  document.addEventListener("input", onEdit);
  document.addEventListener("change", onEdit);
  document.addEventListener("submit", (ev) => {
    const f = ev.target.closest("form[data-dform]");
    if (!f) return;
    ev.preventDefault();
    const op = f.dataset.dform;
    if (op === "submit_reconciliation") return confirmRecon();
    if (op === "record_expense") return submitExpense(f);
    if (["respond_load", "respond_opening_cash", "skip_stop", "request_correction"].includes(op)) return submitDialog(f);
    const view = Object.keys(FORM_OF).find((k) => FORM_OF[k] === op);
    if (view) submitEntry(view, f);
  });
  // signing out: entries still on the phone stay there for this driver; cached screens are removed
  const logout = $('[data-d="logout"]');
  if (logout) logout.addEventListener("submit", (ev) => {
    const w = waiting().length;
    if (w && !confirm(`${w} ${t("waiting_sync")}. They stay on this phone and sync after the same driver signs in again. Sign out?`)) { ev.preventDefault(); return; }
    if (window.caches) caches.keys().then((ks) => ks.forEach((k) => { if (k.includes("pages")) caches.delete(k); })).catch(() => {});
  });

  function setNet() {
    const n = $('[data-d="net"]');
    const on = navigator.onLine;
    n.textContent = on ? t("online") : t("offline");
    n.classList.toggle("bg-success", on); n.classList.toggle("bg-error", !on);
  }
  window.addEventListener("online", () => { setNet(); Q.syncNow().then(load).then(refreshQueue); });
  window.addEventListener("offline", setNet);
  // live updates from the office/plant (live.js dispatches ams:refresh); polling while the socket is down
  let tmr = null;
  document.body.addEventListener("ams:refresh", () => { clearTimeout(tmr); tmr = setTimeout(load, 300); });

  // ------------------------------------------------------------ start
  Q.init(root.dataset.user);
  Q.onChange(refreshQueue);
  Q.startAutoSync();
  setNet();
  go("home");
  refreshQueue().then(load);
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
})();
