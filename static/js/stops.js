/* Route stops editor (loaded into the stops dialog): add, move, remove, change type; builds the JSON on save. */
(function () {
  "use strict";
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  function renumber(list) {
    $$("[data-stop]", list).forEach((row, i, all) => {
      const n = row.querySelector("[data-n]");
      if (n) n.textContent = String(i + 1);
      const up = row.querySelector('[data-stop-act="up"]'), down = row.querySelector('[data-stop-act="down"]');
      if (up) up.disabled = i === 0;
      if (down) down.disabled = i === all.length - 1;
    });
    const empty = list.parentNode.querySelector("[data-stops-empty]");
    if (empty) empty.hidden = $$("[data-stop]", list).length > 0;
  }
  function applyType(row) {
    const t = row.querySelector('[data-k="stop_type"]').value;
    $$("[data-for-type]", row).forEach((sel) => {
      const on = sel.dataset.forType === t;
      sel.hidden = !on;
      sel.disabled = !on || sel.closest("[data-readonly]") !== null;
      if (!on) sel.value = "";
    });
  }

  document.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-stop-act]");
    if (!btn) return;
    const form = btn.closest("form");
    const list = form && form.querySelector("[data-stops-list]");
    if (!list) return;
    const act = btn.dataset.stopAct;
    if (act === "add") {
      const tpl = form.querySelector("template[data-stop-template]");
      const row = tpl.content.firstElementChild.cloneNode(true);
      list.appendChild(row);
      applyType(row);
      renumber(list);
      const first = row.querySelector("select:not([hidden])");
      if (first) first.focus();
      return;
    }
    const row = btn.closest("[data-stop]");
    if (act === "remove") row.remove();
    else if (act === "up" && row.previousElementSibling) list.insertBefore(row, row.previousElementSibling);
    else if (act === "down" && row.nextElementSibling) list.insertBefore(row.nextElementSibling, row);
    renumber(list);
    btn.focus();
  });

  document.addEventListener("change", (ev) => {
    if (ev.target.matches && ev.target.matches('[data-stop] [data-k="stop_type"]')) applyType(ev.target.closest("[data-stop]"));
  });

  window.amsBuild = window.amsBuild || {};
  window.amsBuild.stops = function (form) {
    const stops = $$("[data-stop]", form).map((row, i) => {
      const get = (k) => { const el = row.querySelector(`[data-k="${k}"]:not([hidden])`); return el ? el.value.trim() : ""; };
      const t = get("stop_type");
      const idKey = t === "customer" ? "customer_id" : t === "atm" ? "atm_id" : "plant_id";
      const id = get(idKey);
      if (!id) throw new Error(`Stop ${i + 1}: choose the ${t === "customer" ? "customer" : t === "atm" ? "water ATM" : "plant"}`);
      const qty = get("planned_qty_l");
      return { stop_type: t, customer_id: idKey === "customer_id" ? id : null, atm_id: idKey === "atm_id" ? id : null, plant_id: idKey === "plant_id" ? id : null,
        planned_qty_l: qty || null, expected_time: get("expected_time") || null, notes: get("notes") };
    });
    return { stops };
  };
})();
