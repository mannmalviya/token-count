// The dashboard webview's browser-side script, extracted verbatim from the
// inline <script> block in dashboard.ts. Runs INSIDE the webview (not the
// extension host). Static string (no interpolation) — it reads its data from
// the server-rendered data-* attributes in the DOM.

export const CLIENT_SCRIPT = `    // Custom dropdown wiring. Each .dropdown element gets:
    //   - A "value" getter/setter so existing code that does
    //     rangeSel.value = ... keeps working without changes.
    //   - Click on trigger toggles the menu open/closed.
    //   - Click on an option selects it, fires a "change" event on the
    //     root, and closes the menu — same semantics as native select.
    //   - Click outside any open dropdown closes them all.
    //   - Keyboard: Space/Enter on the trigger opens, ArrowUp/Down
    //     navigates, Enter selects, Escape closes.
    //
    // Replacing the native select was needed because the popup hover
    // highlight is partly browser/OS-controlled and CSS overrides
    // (option:hover, accent-color, etc.) couldn't reliably beat
    // Chromium's default blue.
    (function () {
      function closeAllDropdowns() {
        document.querySelectorAll(".dropdown-menu:not([hidden])").forEach(function (m) {
          m.setAttribute("hidden", "");
          const t = m.parentElement.querySelector(".dropdown-trigger");
          if (t) t.setAttribute("aria-expanded", "false");
          m.querySelectorAll("li.kbd-active").forEach(function (li) {
            li.classList.remove("kbd-active");
          });
        });
      }
      document.querySelectorAll(".dropdown").forEach(function (el) {
        const trigger = el.querySelector(".dropdown-trigger");
        const menu = el.querySelector(".dropdown-menu");
        const labelEl = trigger.querySelector(".dropdown-label");
        const items = menu.querySelectorAll("li[data-value]");

        // Define a "value" property so the rest of the dashboard code
        // can read + write it just like a native select. The setter
        // does NOT dispatch a change event (matching native semantics
        // — only user-initiated selection fires "change").
        Object.defineProperty(el, "value", {
          get: function () { return el.dataset.value; },
          set: function (v) {
            el.dataset.value = v;
            items.forEach(function (li) {
              const match = li.getAttribute("data-value") === v;
              li.setAttribute("aria-selected", match ? "true" : "false");
              if (match) labelEl.textContent = li.textContent;
            });
          },
          configurable: true,
        });

        // Trigger click: toggle menu, closing any other open ones first.
        trigger.addEventListener("click", function (ev) {
          ev.stopPropagation();
          const isOpen = !menu.hasAttribute("hidden");
          closeAllDropdowns();
          if (!isOpen) {
            menu.removeAttribute("hidden");
            trigger.setAttribute("aria-expanded", "true");
          }
        });

        // Option click: select + fire change + close.
        items.forEach(function (li) {
          li.addEventListener("click", function (ev) {
            ev.stopPropagation();
            el.value = li.getAttribute("data-value");
            el.dispatchEvent(new Event("change"));
            closeAllDropdowns();
          });
          li.addEventListener("mouseenter", function () {
            // Mouse hover clears any keyboard-active highlight so the
            // two indicators don't fight.
            menu.querySelectorAll("li.kbd-active").forEach(function (x) {
              x.classList.remove("kbd-active");
            });
          });
        });

        // Keyboard nav on the trigger.
        trigger.addEventListener("keydown", function (ev) {
          const isOpen = !menu.hasAttribute("hidden");
          if (ev.key === "ArrowDown" || ev.key === "ArrowUp" || ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            if (!isOpen) {
              closeAllDropdowns();
              menu.removeAttribute("hidden");
              trigger.setAttribute("aria-expanded", "true");
            }
            // Move keyboard cursor.
            const list = Array.prototype.slice.call(items);
            let active = list.findIndex(function (x) { return x.classList.contains("kbd-active"); });
            if (active === -1) {
              active = list.findIndex(function (x) { return x.getAttribute("aria-selected") === "true"; });
              if (active === -1) active = 0;
            } else if (ev.key === "ArrowDown") {
              active = Math.min(list.length - 1, active + 1);
            } else if (ev.key === "ArrowUp") {
              active = Math.max(0, active - 1);
            } else if (ev.key === "Enter" || ev.key === " ") {
              // Confirm on Enter/Space when already open with a kbd-active row.
              if (isOpen) {
                list[active].click();
                return;
              }
            }
            list.forEach(function (x) { x.classList.remove("kbd-active"); });
            list[active].classList.add("kbd-active");
            list[active].scrollIntoView({ block: "nearest" });
          } else if (ev.key === "Escape") {
            closeAllDropdowns();
          }
        });
      });

      // Click outside: close every open dropdown.
      document.addEventListener("click", function (ev) {
        if (!ev.target.closest(".dropdown")) closeAllDropdowns();
      });
    })();

    // Timeframe + model + chart-type toggle. All (range × model × chart)
    // panels are already in the DOM; the three dropdowns just flip the
    // "hidden" class on everything but the one whose three data-attributes
    // all match. No IPC to the extension, so switching is instant.
    (function () {
      const rangeSel = document.getElementById("range");
      const modelSel = document.getElementById("model");
      const projectSel = document.getElementById("project");
      const chartBtns = document.querySelectorAll("#chart-toggle .toggle-btn");
      const metricBtns = document.querySelectorAll("#metric-toggle .toggle-btn");
      const panels = document.querySelectorAll(".chart-panel");
      const ALL = "__all__";
      // Each segmented toggle stores its value as the "active" class on one
      // of its buttons; read it back by scanning and extracting the named
      // data attribute.
      function activeValue(nodes, attr, fallback) {
        for (let i = 0; i < nodes.length; i += 1) {
          if (nodes[i].classList.contains("active")) {
            return nodes[i].getAttribute(attr);
          }
        }
        return fallback;
      }
      // Highlight (or un-highlight) a project across both pie variants —
      // both the slice and its legend row get the "highlighted" class. The
      // full project path is stored on each as data-key so we don't have to
      // deal with shortened display names.
      function highlightPie(projectKey) {
        document.querySelectorAll(".pie-panel .slice").forEach(function (s) {
          const match = projectKey && s.getAttribute("data-key") === projectKey;
          s.classList.toggle("highlighted", !!match);
        });
        document.querySelectorAll(".pie-legend .legend-item").forEach(function (li) {
          const match = projectKey && li.getAttribute("data-key") === projectKey;
          li.classList.toggle("highlighted", !!match);
        });
      }
      // Empty-state element that appears when no panel matches (i.e.
      // user picked an unused (model × project) combination — those
      // intersections aren't pre-rendered as a perf win).
      const emptyState = document.getElementById("chart-empty");
      function update() {
        const r = rangeSel.value;
        const m = modelSel.value;
        const pj = projectSel.value;
        const c = activeValue(chartBtns, "data-chart", "heatmap");
        const metric = activeValue(metricBtns, "data-metric", "tokens");
        let anyMatch = false;
        panels.forEach(function (p) {
          const match =
            p.getAttribute("data-range") === r &&
            p.getAttribute("data-model") === m &&
            p.getAttribute("data-project") === pj &&
            p.getAttribute("data-chart") === c &&
            p.getAttribute("data-metric") === metric;
          if (match) anyMatch = true;
          p.classList.toggle("hidden", !match);
        });
        if (emptyState) emptyState.classList.toggle("hidden", anyMatch);
        // Pie highlight follows the project filter: reflect the current
        // project selection on the pies so the two views stay in sync.
        highlightPie(pj !== ALL ? pj : null);
      }
      rangeSel.addEventListener("change", update);
      // Model and project filters are independent — every (model ×
      // project) combination has its own panel, so the chart can show
      // their intersection (e.g. "Opus usage in /path/to/project")
      // without one filter resetting the other.
      modelSel.addEventListener("change", update);
      projectSel.addEventListener("change", update);
      function wireToggle(btns) {
        btns.forEach(function (btn) {
          btn.addEventListener("click", function () {
            btns.forEach(function (b) { b.classList.remove("active"); });
            btn.classList.add("active");
            update();
          });
        });
      }
      wireToggle(chartBtns);
      wireToggle(metricBtns);

      // Clicking a row in a clickable table sets the matching dropdown, resets
      // the other filter to "all", and scrolls the chart into view. Project
      // rows also highlight the matching slice in the pie chart.
      document.querySelectorAll("tr.clickable").forEach(function (row) {
        row.addEventListener("click", function () {
          const model = row.getAttribute("data-select-model");
          const project = row.getAttribute("data-select-project");
          if (model) {
            modelSel.value = model;
            projectSel.value = ALL;
          } else if (project) {
            projectSel.value = project;
            modelSel.value = ALL;
          } else {
            return;
          }
          update();
          const heading = document.getElementById("tokens-per-day");
          if (heading) heading.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      });

      // Clicking a pie slice — or its matching legend row — filters the top
      // chart by that project. Same behavior as clicking its row in the By
      // project table. The "Other" aggregate wedge/legend row is skipped
      // because it isn't a single real project. Only keys that exist as an
      // option in the project dropdown are actionable (guards against
      // stale data). Clicking the already-selected project toggles back to
      // "all" so users can easily clear the filter from the pie.
      function selectProjectFromPie(key) {
        if (!key || key === "Other") return;
        // Custom dropdowns expose options as <li data-value> rather than
        // the native <option> elements, so we lookup against those.
        const opts = projectSel.querySelectorAll("li[data-value]");
        const hasOption = Array.from(opts).some(function (o) {
          return o.getAttribute("data-value") === key;
        });
        if (!hasOption) return;
        if (projectSel.value === key) {
          projectSel.value = ALL;
        } else {
          projectSel.value = key;
          modelSel.value = ALL;
        }
        update();
        const heading = document.getElementById("tokens-per-day");
        if (heading) heading.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      document.querySelectorAll(".pie-panel .slice").forEach(function (slice) {
        slice.addEventListener("click", function () {
          selectProjectFromPie(slice.getAttribute("data-key"));
        });
      });
      document.querySelectorAll(".pie-legend .legend-item.clickable").forEach(function (li) {
        li.addEventListener("click", function () {
          selectProjectFromPie(li.getAttribute("data-key"));
        });
      });
    })();

    // Bar hover tooltip. Listens globally on .chart-panel containers with
    // event delegation so we don't have to attach handlers to every <rect>.
    // We position the tooltip in viewport (fixed) coordinates near the cursor.
    (function () {
      const tooltip = document.getElementById("chart-tooltip");
      const panels = document.querySelectorAll(".chart-panel");
      panels.forEach(function (panel) {
        panel.addEventListener("mousemove", function (ev) {
          const target = ev.target;
          // Bars (rects) and line-chart points (circles) use class="bar"
          // as the hover marker; heatmap cells use class="heatmap-cell"
          // (different class so they don't pick up the bar's solid-orange
          // fill rule). Either one triggers the tooltip; anything else
          // hides it.
          if (
            !(target instanceof Element) ||
            !(
              target.classList.contains("bar") ||
              target.classList.contains("heatmap-cell")
            )
          ) {
            tooltip.classList.remove("visible");
            return;
          }
          const date = target.getAttribute("data-date");
          const value = target.getAttribute("data-value");
          tooltip.innerHTML =
            '<div class="date">' + date + '</div>' +
            '<div class="tokens">' + value + '</div>';
          // Offset the tooltip so it sits above/right of the cursor and
          // doesn't cover the bar itself.
          const x = ev.clientX + 12;
          const y = ev.clientY - 12;
          tooltip.style.left = x + "px";
          tooltip.style.top = y + "px";
          tooltip.classList.add("visible");
        });
        panel.addEventListener("mouseleave", function () {
          tooltip.classList.remove("visible");
        });
      });
    })();

    // Summary cards (Today / Last 7 days / All time): clicking any card
    // flips all three between the tokens view and the messages view.
    // Both numbers are pre-rendered inside each card; CSS picks which
    // span is visible based on data-metric on the parent #totals.
    (function () {
      const totals = document.getElementById("totals");
      if (!totals) return;
      const cards = totals.querySelectorAll(".card.clickable");
      const flip = function () {
        const next = totals.getAttribute("data-metric") === "tokens"
          ? "messages"
          : "tokens";
        totals.setAttribute("data-metric", next);
      };
      cards.forEach(function (card) {
        card.addEventListener("click", flip);
        // Keyboard parity with the role="button" semantics — Enter or
        // Space should activate the card just like a click does.
        card.addEventListener("keydown", function (ev) {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            flip();
          }
        });
      });
    })();

    // Project pie: Tokens/Messages toggle. Flips the .hidden class between
    // the two pre-rendered <div class="pie-panel"> variants.
    (function () {
      const toggle = document.getElementById("pie-metric-toggle");
      if (!toggle) return;
      const btns = toggle.querySelectorAll(".toggle-btn");
      const panels = document.querySelectorAll(".pie-panel");
      btns.forEach(function (btn) {
        btn.addEventListener("click", function () {
          btns.forEach(function (b) { b.classList.remove("active"); });
          btn.classList.add("active");
          const m = btn.getAttribute("data-metric");
          panels.forEach(function (p) {
            p.classList.toggle("hidden", p.getAttribute("data-metric") !== m);
          });
        });
      });
    })();

    // Sortable tables (By model, By project). Clicking a column header sorts
    // descending on the first click and flips to ascending on the next. The
    // <th>'s data-sort-type tells us "string" (localeCompare) or "number"
    // (parseFloat); each <td>'s data-sort-value holds the raw value so we
    // don't have to re-parse "1,234,567"-style display strings. We store the
    // active column + direction on the <table> itself so repeat clicks on
    // the same column toggle correctly.
    (function () {
      const tables = document.querySelectorAll("table.sortable");
      tables.forEach(function (table) {
        const headers = table.querySelectorAll("th[data-sort-col]");
        headers.forEach(function (th) {
          th.addEventListener("click", function () {
            const col = th.getAttribute("data-sort-col");
            const type = th.getAttribute("data-sort-type") || "string";
            const currentCol = table.getAttribute("data-sort-col");
            const currentDir = table.getAttribute("data-sort-dir");
            // Same column again → flip direction. Otherwise start at "desc"
            // since users almost always want "biggest first" on a fresh sort.
            const dir =
              currentCol === col && currentDir === "desc" ? "asc" : (currentCol === col ? "desc" : "desc");
            table.setAttribute("data-sort-col", col);
            table.setAttribute("data-sort-dir", dir);

            // Update every header's indicator: arrow on the active one, clear
            // on everyone else. We mark the active header with .sort-active
            // so the CSS can bump its opacity.
            headers.forEach(function (h) {
              const ind = h.querySelector(".sort-indicator");
              if (h === th) {
                h.classList.add("sort-active");
                if (ind) ind.textContent = dir === "desc" ? "▼" : "▲";
              } else {
                h.classList.remove("sort-active");
                if (ind) ind.textContent = "";
              }
            });

            // Sort the tbody rows in memory then re-append in the new order.
            // appendChild on an existing node moves it, so we don't have to
            // detach first — the browser handles the reorder.
            const tbody = table.querySelector("tbody");
            if (!tbody) return;
            const rows = Array.from(tbody.querySelectorAll("tr"));
            const colIdx = parseInt(col || "0", 10);
            rows.sort(function (a, b) {
              const aCell = a.children[colIdx];
              const bCell = b.children[colIdx];
              const aVal = aCell ? aCell.getAttribute("data-sort-value") || "" : "";
              const bVal = bCell ? bCell.getAttribute("data-sort-value") || "" : "";
              let cmp;
              if (type === "number") {
                cmp = parseFloat(aVal) - parseFloat(bVal);
              } else {
                cmp = aVal.localeCompare(bVal);
              }
              return dir === "desc" ? -cmp : cmp;
            });
            rows.forEach(function (r) { tbody.appendChild(r); });
          });
        });
      });
    })();

    // Pie-slice hover tooltip. Reuses the same #chart-tooltip div as the
    // bar/line chart above, just with a "project · pct" payload.
    (function () {
      const tooltip = document.getElementById("chart-tooltip");
      const pies = document.querySelectorAll(".pie-panel");
      pies.forEach(function (panel) {
        panel.addEventListener("mousemove", function (ev) {
          const target = ev.target;
          if (
            !(target instanceof Element) ||
            !target.classList.contains("slice")
          ) {
            tooltip.classList.remove("visible");
            return;
          }
          const label = target.getAttribute("data-label");
          const value = target.getAttribute("data-value");
          tooltip.innerHTML =
            '<div class="date">' + label + '</div>' +
            '<div class="tokens">' + value + '</div>';
          tooltip.style.left = (ev.clientX + 12) + "px";
          tooltip.style.top = (ev.clientY - 12) + "px";
          tooltip.classList.add("visible");
        });
        panel.addEventListener("mouseleave", function () {
          tooltip.classList.remove("visible");
        });
      });
    })();`;
