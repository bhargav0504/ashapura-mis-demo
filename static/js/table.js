/* Data tables: search, sort and paging for <table data-table> (25 rows a page).
 * Cells may carry data-v for a sort value. Phones show each row as a card (CSS). */
(function () {
  "use strict";
  const PAGE = 25;

  function enhance(table) {
    if (table.dataset.enhanced) return;
    table.dataset.enhanced = "1";
    const tbody = table.tBodies[0];
    if (!tbody) return;
    const rows = Array.from(tbody.rows);
    const wrap = table.closest(".tbl-wrap") || table;
    const st = { q: "", key: -1, dir: 1, page: 0 };
    const size = Number(table.dataset.page) || PAGE;

    let search = null;
    if ("search" in table.dataset) {
      search = document.createElement("div");
      search.className = "relative mb-3 max-w-sm no-print";
      search.innerHTML = '<svg class="pointer-events-none absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2 text-muted" aria-hidden="true"><use href="/ashapura-mis-demo/static/icons/sprite.svg#search"></use></svg><input class="input pl-10" type="search" placeholder="Search…" aria-label="Search">';
      wrap.parentNode.insertBefore(search, wrap);
      search.querySelector("input").addEventListener("input", (e) => { st.q = e.target.value.toLowerCase(); st.page = 0; draw(); });
    }
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = table.dataset.empty || "Nothing to show.";
    empty.hidden = true;
    wrap.parentNode.insertBefore(empty, wrap.nextSibling);
    const pager = document.createElement("div");
    pager.className = "mt-3 flex items-center justify-between text-sm text-muted no-print";
    pager.hidden = true;
    pager.innerHTML = '<span data-info></span><div class="flex gap-2"><button type="button" class="btn btn-secondary" data-prev>Previous</button><button type="button" class="btn btn-secondary" data-next>Next</button></div>';
    empty.parentNode.insertBefore(pager, empty.nextSibling);
    pager.querySelector("[data-prev]").addEventListener("click", () => { st.page--; draw(); });
    pager.querySelector("[data-next]").addEventListener("click", () => { st.page++; draw(); });

    Array.from(table.tHead ? table.tHead.rows[0].cells : []).forEach((th, i) => {
      if ("nosort" in th.dataset) return;
      const b = document.createElement("button");
      b.type = "button";
      b.innerHTML = th.innerHTML;
      th.innerHTML = "";
      th.appendChild(b);
      th.setAttribute("aria-sort", "none");
      b.addEventListener("click", () => {
        st.dir = st.key === i ? -st.dir : 1;
        st.key = i;
        Array.from(th.parentNode.cells).forEach((c) => c.setAttribute("aria-sort", "none"));
        th.setAttribute("aria-sort", st.dir === 1 ? "ascending" : "descending");
        draw();
      });
    });

    const val = (row, i) => {
      const c = row.cells[i];
      if (!c) return "";
      return c.dataset.v !== undefined ? c.dataset.v : c.textContent.trim();
    };

    function draw() {
      let list = rows;
      if (st.q) list = list.filter((r) => r.textContent.toLowerCase().includes(st.q));
      if (st.key >= 0) {
        list = list.slice().sort((a, b) => {
          const x = val(a, st.key), y = val(b, st.key);
          const nx = Number(x), ny = Number(y);
          const cmp = x !== "" && y !== "" && !isNaN(nx) && !isNaN(ny) ? nx - ny : x.localeCompare(y);
          return cmp * st.dir;
        });
      }
      const pages = Math.max(1, Math.ceil(list.length / size));
      st.page = Math.max(0, Math.min(st.page, pages - 1));
      const view = new Set(list.slice(st.page * size, st.page * size + size));
      rows.forEach((r) => (r.hidden = !view.has(r)));
      list.forEach((r) => tbody.appendChild(r));
      wrap.hidden = list.length === 0;
      empty.hidden = list.length !== 0;
      pager.hidden = pages <= 1;
      pager.querySelector("[data-info]").textContent = `${list.length} rows · page ${st.page + 1} of ${pages}`;
      pager.querySelector("[data-prev]").disabled = st.page === 0;
      pager.querySelector("[data-next]").disabled = st.page >= pages - 1;
    }
    draw();
  }

  function scan(root) { (root || document).querySelectorAll("table[data-table]").forEach(enhance); }
  document.addEventListener("DOMContentLoaded", () => scan());
  document.addEventListener("htmx:afterSwap", (e) => scan(e.target));
  window.amsTables = scan;
})();
