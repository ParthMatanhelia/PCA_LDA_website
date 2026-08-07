/* ============================================================================
   ui.js
   DOM helpers plus the hand-built widgets that stand in for Streamlit's.
   Everything here is framework-free: element factories, a tiny markdown-bold
   renderer (functions.py returns strings with **bold** in them), number
   formatting, and the interactive components used by both analysis pages.
   ========================================================================= */

var UI = (function () {
    "use strict";

    /* ---------------------------------------------------------------- */
    /* DOM helpers                                                       */
    /* ---------------------------------------------------------------- */

    /* h("div.card", {onclick: fn}, [children])
       The tag string accepts CSS-ish shorthand: "button.btn.btn--primary" */
    function h(tag, attrs, children) {
        var parts = tag.split(".");
        var el = document.createElement(parts[0] || "div");
        for (var i = 1; i < parts.length; i++) el.classList.add(parts[i]);

        if (attrs) {
            Object.keys(attrs).forEach(function (k) {
                var v = attrs[k];
                if (v === null || v === undefined || v === false) return;
                if (k === "class") { String(v).split(/\s+/).filter(Boolean).forEach(function (c) { el.classList.add(c); }); }
                else if (k === "html") el.innerHTML = v;
                else if (k === "text") el.textContent = v;
                else if (k === "style" && typeof v === "object") setStyle(el, v);
                else if (k.slice(0, 2) === "on" && typeof v === "function") el.addEventListener(k.slice(2), v);
                else if (v === true) el.setAttribute(k, "");
                else el.setAttribute(k, v);
            });
        }

        append(el, children);
        return el;
    }

    /* Apply a style object. Custom properties ("--w") MUST go through
       setProperty -- assigning them as plain object keys silently does
       nothing, which is how the proportion meters under the theme cards ended
       up permanently empty. */
    function setStyle(el, styles) {
        Object.keys(styles).forEach(function (key) {
            if (key.slice(0, 2) === "--") el.style.setProperty(key, styles[key]);
            else el.style[key] = styles[key];
        });
    }

    function append(parent, children) {
        if (children === null || children === undefined || children === false) return parent;
        if (Array.isArray(children)) {
            children.forEach(function (c) { append(parent, c); });
            return parent;
        }
        if (children instanceof Node) parent.appendChild(children);
        else parent.appendChild(document.createTextNode(String(children)));
        return parent;
    }

    function clear(el) {
        while (el.firstChild) el.removeChild(el.firstChild);
        return el;
    }

    function esc(s) {
        return String(s)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }

    /* st.markdown's subset that functions.py actually emits: **bold** and
       *italic*. Escape first, so a column called "<script>" is harmless. */
    function md(text) {
        return esc(text)
            .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
            .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
    }

    /* Convenience: a <p> whose content is markdown-rendered. */
    function p(text, cls) {
        return h("p" + (cls ? "." + cls : ""), { html: md(text) });
    }

    /* ---------------------------------------------------------------- */
    /* Number formatting                                                 */
    /* ---------------------------------------------------------------- */

    var fmt = {
        /* Table-friendly float: fixed 4 dp in the readable range, scientific
           outside it. tabular-nums in the CSS keeps the columns aligned. */
        num: function (v, dp) {
            if (v === null || v === undefined || v === "") return "";
            if (typeof v !== "number") return String(v);
            if (Number.isNaN(v)) return "NaN";
            if (!isFinite(v)) return v > 0 ? "∞" : "-∞";
            if (v === 0) return "0";
            var a = Math.abs(v);
            if (a >= 1e7 || a < 1e-4) return v.toExponential(3);
            return v.toFixed(dp === undefined ? 4 : dp);
        },
        /* Compact version for chart labels and tooltips. */
        short: function (v) {
            if (typeof v !== "number" || !isFinite(v)) return String(v);
            var a = Math.abs(v);
            if (v === 0) return "0";
            if (a >= 1e6 || a < 1e-3) return v.toExponential(2);
            if (a >= 100) return v.toFixed(1);
            return v.toFixed(3);
        },
        pct: function (v, dp) { return (v * 100).toFixed(dp === undefined ? 2 : dp) + "%"; },
        pct0: function (v) { return Math.round(v * 100) + "%"; },
        int: function (v) { return Number(v).toLocaleString(); },
        bytes: function (b) {
            if (b < 1024) return b + " B";
            if (b < 1024 * 1024) return (b / 1024).toFixed(1) + " KB";
            return (b / 1048576).toFixed(1) + " MB";
        }
    };

    /* ---------------------------------------------------------------- */
    /* Entrance animation helper                                         */
    /* Adds .reveal.dN to direct children so sections fade up in sequence */
    /* ---------------------------------------------------------------- */

    function stagger(container, from) {
        var kids = Array.prototype.slice.call(container.children);
        kids.forEach(function (kid, i) {
            var d = Math.min(8, (from || 0) + i + 1);
            kid.classList.add("reveal", "d" + d);
        });
        return container;
    }

    /* ---------------------------------------------------------------- */
    /* Toasts                                                            */
    /* ---------------------------------------------------------------- */

    function toastHost() {
        var host = document.querySelector(".toasts");
        if (!host) {
            host = h("div.toasts", { role: "status", "aria-live": "polite" });
            document.body.appendChild(host);
        }
        return host;
    }

    function toast(message, kind, ms) {
        var icons = { error: "⚠️", warn: "⚠️", info: "ℹ️", ok: "✅" };
        var el = h("div.toast" + (kind ? ".toast--" + kind : ""), {}, [
            h("span", { text: icons[kind] || icons.info }),
            h("span", { text: message })
        ]);
        toastHost().appendChild(el);
        var life = ms || (kind === "error" ? 9000 : 5500);
        setTimeout(function () {
            el.classList.add("is-leaving");
            el.addEventListener("animationend", function () { el.remove(); });
            setTimeout(function () { el.remove(); }, 600);
        }, life);
        return el;
    }

    /* ---------------------------------------------------------------- */
    /* Buttons                                                           */
    /* ---------------------------------------------------------------- */

    function button(label, opts) {
        opts = opts || {};
        var btn = h("button.btn" + (opts.primary ? ".btn--primary" : "") + (opts.small ? ".btn--sm" : "") +
            (opts.ghost ? ".btn--ghost" : ""), {
            type: "button",
            title: opts.title || null,
            "aria-label": opts.ariaLabel || null
        });
        if (opts.icon) btn.appendChild(h("span", { text: opts.icon, "aria-hidden": "true" }));
        btn.appendChild(h("span.btn__label", { text: label }));

        // Ripple: position the circle at the click point, then let CSS run it.
        btn.addEventListener("click", function (e) {
            var rect = btn.getBoundingClientRect();
            var r = h("span.ripple");
            r.style.setProperty("--rx", (e.clientX - rect.left) + "px");
            r.style.setProperty("--ry", (e.clientY - rect.top) + "px");
            btn.appendChild(r);
            r.addEventListener("animationend", function () { r.remove(); });
        });
        if (opts.onClick) btn.addEventListener("click", opts.onClick);
        return btn;
    }

    /* Run `fn` after giving the browser one chance to paint.
       We want the Run button to show its spinner before the eigendecomposition
       blocks the main thread, and requestAnimationFrame is the natural way to
       do that -- except rAF is PAUSED while the tab is in the background, so a
       plain rAF would leave the button stuck on "Running…" forever for anyone
       who clicks Run and switches tabs. The timer below is the safety net:
       whichever fires first wins, and `done` stops the work running twice. */
    function defer(fn) {
        var done = false;
        function go() {
            if (done) return;
            done = true;
            fn();
        }
        if (typeof requestAnimationFrame === "function") {
            requestAnimationFrame(function () { setTimeout(go, 0); });
        }
        setTimeout(go, 120);
    }

    /* Swap a button into a "working..." state while the maths runs. */
    function setBusy(btn, busy, busyLabel) {
        var label = btn.querySelector(".btn__label");
        if (busy) {
            btn.dataset.prevLabel = label.textContent;
            btn.disabled = true;
            label.textContent = busyLabel || "Running…";
            if (!btn.querySelector(".spinner")) btn.insertBefore(h("span.spinner"), label);
        } else {
            btn.disabled = false;
            if (btn.dataset.prevLabel) label.textContent = btn.dataset.prevLabel;
            var sp = btn.querySelector(".spinner");
            if (sp) sp.remove();
        }
    }

    /* ---------------------------------------------------------------- */
    /* Switch (st.checkbox)                                              */
    /* ---------------------------------------------------------------- */

    function toggle(label, checked, onChange) {
        var input = h("input", { type: "checkbox", checked: !!checked });
        input.addEventListener("change", function () { onChange(input.checked); });
        var wrap = h("label.switch", {}, [
            input,
            h("span.switch__track", {}, h("span.switch__thumb")),
            h("span.switch__label", { text: label })
        ]);
        wrap.__input = input;
        return wrap;
    }

    /* ---------------------------------------------------------------- */
    /* Slider (st.slider)                                                */
    /* ---------------------------------------------------------------- */

    function slider(opts) {
        var input = h("input", {
            type: "range",
            min: opts.min, max: opts.max, step: opts.step || 1, value: opts.value,
            "aria-label": opts.label || "value"
        });
        var out = h("output.slider__value", { text: opts.value + (opts.suffix || "") });

        function paint() {
            var pct = ((input.value - opts.min) / (opts.max - opts.min)) * 100;
            input.style.setProperty("--pct", pct + "%");
            out.textContent = input.value + (opts.suffix || "");
        }
        input.addEventListener("input", function () {
            paint();
            if (opts.onInput) opts.onInput(Number(input.value));
        });
        paint();

        var wrap = h("div.slider", {}, [input, out]);
        wrap.__input = input;
        return wrap;
    }

    /* ---------------------------------------------------------------- */
    /* Select (st.selectbox)                                             */
    /* ---------------------------------------------------------------- */

    function select(options, value, onChange, ariaLabel) {
        var sel = h("select", { "aria-label": ariaLabel || "select" });
        options.forEach(function (o) {
            var label = typeof o === "object" ? o.label : o;
            var val = typeof o === "object" ? o.value : o;
            var opt = h("option", { value: val, text: label });
            if (String(val) === String(value)) opt.selected = true;
            sel.appendChild(opt);
        });
        sel.addEventListener("change", function () { onChange(sel.value); });
        var wrap = h("div.select", {}, sel);
        wrap.__select = sel;
        return wrap;
    }

    /* ---------------------------------------------------------------- */
    /* File dropzone (st.file_uploader)                                  */
    /* ---------------------------------------------------------------- */

    function dropzone(opts) {
        var input = h("input", { type: "file", accept: opts.accept || ".csv,.tsv,.txt,.xlsx" });
        var zone = h("div.dropzone", { role: "button", tabindex: "0" }, [
            h("span.dropzone__icon", { text: "📄", "aria-hidden": "true" }),
            h("div.dropzone__text", {}, [
                h("div.dropzone__title", { text: opts.title || "Upload your file" }),
                h("div.dropzone__sub", { text: opts.subtitle || "Drag and drop, or click to browse — CSV or XLSX" })
            ]),
            button("Browse", { small: true, onClick: function (e) { e.stopPropagation(); input.click(); } }),
            input
        ]);

        function pick() { input.click(); }
        zone.addEventListener("click", pick);
        zone.addEventListener("keydown", function (e) {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); }
        });
        input.addEventListener("change", function () {
            if (input.files && input.files[0]) opts.onFile(input.files[0]);
            input.value = "";                     // allow re-picking the same file
        });

        ["dragenter", "dragover"].forEach(function (ev) {
            zone.addEventListener(ev, function (e) {
                e.preventDefault(); e.stopPropagation();
                zone.classList.add("is-dragging");
            });
        });
        ["dragleave", "drop"].forEach(function (ev) {
            zone.addEventListener(ev, function (e) {
                e.preventDefault(); e.stopPropagation();
                zone.classList.remove("is-dragging");
            });
        });
        zone.addEventListener("drop", function (e) {
            var files = e.dataTransfer && e.dataTransfer.files;
            if (files && files[0]) opts.onFile(files[0]);
        });

        return zone;
    }

    /* ---------------------------------------------------------------- */
    /* Column picker (st.multiselect, rebuilt)                           */
    /*                                                                   */
    /* Streamlit's multiselect is a tag box you have to click through one */
    /* column at a time. This version shows every column at once with a   */
    /* dtype badge, a search filter, and select-all / none / numeric-only */
    /* shortcuts -- which is what the brief asked for.                    */
    /* ---------------------------------------------------------------- */

    function columnPicker(opts) {
        var frame = opts.frame;
        var selected = new Set(opts.selected || frame.columns);
        var chips = {};

        var search = h("input.colpicker__search", {
            type: "search",
            placeholder: "Filter columns…",
            "aria-label": "Filter the column list"
        });
        var count = h("span.colpicker__count");
        var list = h("div.colpicker__list", { role: "group", "aria-label": "Column selection" });

        function notify() {
            updateCount();
            if (opts.onChange) opts.onChange(order());
        }

        /* Selection is returned in the dataset's own column order, matching
           what pandas would give for df[cols]. */
        function order() {
            return frame.columns.filter(function (c) { return selected.has(c); });
        }

        function updateCount() {
            var numericSelected = order().filter(function (c) { return frame.isNumeric(c); }).length;
            count.textContent = selected.size + " of " + frame.columns.length + " selected · " +
                numericSelected + " numeric";
        }

        function setChip(name, on) {
            var chip = chips[name];
            chip.classList.toggle("is-on", on);
            chip.setAttribute("aria-checked", on ? "true" : "false");
        }

        function toggleCol(name) {
            if (selected.has(name)) selected.delete(name); else selected.add(name);
            setChip(name, selected.has(name));
            notify();
        }

        function setAll(names, on) {
            names.forEach(function (n) {
                if (on) selected.add(n); else selected.delete(n);
                setChip(n, on);
            });
            notify();
        }

        frame.columns.forEach(function (name) {
            var numeric = frame.isNumeric(name);
            var chip = h("div.colchip", {
                role: "checkbox",
                tabindex: "0",
                "aria-checked": selected.has(name) ? "true" : "false"
            }, [
                h("span.colchip__box", { "aria-hidden": "true" }),
                h("span.colchip__name", { text: name, title: name }),
                h("span.badge" + (numeric ? ".badge--num" : ".badge--txt"), {
                    text: numeric ? "123" : "abc",
                    title: numeric ? "Numeric column — used in the maths" : "Text column — ignored by the maths"
                })
            ]);
            chip.addEventListener("click", function () { toggleCol(name); });
            chip.addEventListener("keydown", function (e) {
                if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleCol(name); }
            });
            if (selected.has(name)) chip.classList.add("is-on");
            chips[name] = chip;
            list.appendChild(chip);
        });

        var empty = h("div.colpicker__empty", { text: "No columns match that filter.", hidden: true });
        list.appendChild(empty);

        search.addEventListener("input", function () {
            var q = search.value.trim().toLowerCase();
            var shown = 0;
            frame.columns.forEach(function (name) {
                var match = name.toLowerCase().indexOf(q) !== -1;
                chips[name].classList.toggle("is-hidden", !match);
                if (match) shown++;
            });
            empty.hidden = shown !== 0;
        });

        var bar = h("div.colpicker__bar", {}, [
            search,
            button("Select all", { small: true, ghost: true, onClick: function () { setAll(frame.columns, true); } }),
            button("Deselect all", { small: true, ghost: true, onClick: function () { setAll(frame.columns, false); } }),
            button("Numeric only", {
                small: true, ghost: true,
                title: "Keep only the columns PCA/LDA can actually use",
                onClick: function () {
                    setAll(frame.columns, false);
                    setAll(frame.numericColumns(), true);
                }
            }),
            count
        ]);

        updateCount();

        var root = h("div.colpicker", {}, [bar, list]);
        root.getSelection = order;
        root.setSelection = function (names) {
            selected = new Set(names);
            frame.columns.forEach(function (n) { setChip(n, selected.has(n)); });
            updateCount();
        };
        return root;
    }

    /* ---------------------------------------------------------------- */
    /* Tabs (st.tabs)                                                    */
    /* ---------------------------------------------------------------- */

    function tabs(items) {
        var list = h("div.tabs__list", { role: "tablist" });
        var ink = h("div.tabs__ink");
        var panels = [];
        var buttons = [];

        function activate(i, animate) {
            buttons.forEach(function (b, j) {
                b.classList.toggle("is-active", j === i);
                b.setAttribute("aria-selected", j === i ? "true" : "false");
                b.tabIndex = j === i ? 0 : -1;
            });
            panels.forEach(function (pnl, j) {
                pnl.hidden = j !== i;
                if (j === i && animate !== false) {
                    pnl.classList.remove("is-entering");
                    void pnl.offsetWidth;                    // restart the animation
                    pnl.classList.add("is-entering");
                }
            });
            moveInk(i);
        }

        function moveInk(i) {
            var b = buttons[i];
            if (!b) return;
            ink.style.width = b.offsetWidth + "px";
            ink.style.transform = "translateX(" + b.offsetLeft + "px)";
        }

        items.forEach(function (item, i) {
            var id = "tab-" + Math.random().toString(36).slice(2, 8);
            var btn = h("button.tab", {
                type: "button", role: "tab", id: id + "-tab",
                "aria-controls": id, "aria-selected": i === 0 ? "true" : "false"
            }, item.label);
            var panel = h("div.tabpanel", {
                role: "tabpanel", id: id, "aria-labelledby": id + "-tab", hidden: i !== 0
            });
            btn.addEventListener("click", function () { activate(i); });
            btn.addEventListener("keydown", function (e) {
                var next = e.key === "ArrowRight" ? i + 1 : (e.key === "ArrowLeft" ? i - 1 : null);
                if (next === null) return;
                e.preventDefault();
                next = (next + buttons.length) % buttons.length;
                buttons[next].focus();
                activate(next);
            });
            buttons.push(btn);
            panels.push(panel);
            list.appendChild(btn);
        });

        list.appendChild(ink);
        var root = h("div.tabs", {}, [list].concat(panels));
        root.panels = panels;
        root.activate = activate;
        // Ink position needs layout, which is not available until the node is
        // in the document; do it on the next frame and on resize.
        requestAnimationFrame(function () { activate(0, false); });

        // The ink is positioned in pixels, so it has to be repositioned when
        // the tab strip reflows. The handler unsubscribes itself once the tab
        // set has been removed from the document (page navigation).
        function onResize() {
            if (!root.isConnected) { window.removeEventListener("resize", onResize); return; }
            var active = buttons.findIndex(function (b) { return b.classList.contains("is-active"); });
            if (active >= 0) moveInk(active);
        }
        window.addEventListener("resize", onResize);
        return root;
    }

    /* ---------------------------------------------------------------- */
    /* Accordion -- the compaction the brief asked for on All Outputs    */
    /* ---------------------------------------------------------------- */

    function accordion(opts) {
        var body = h("div.accordion__body");
        var panel = h("div.accordion__panel", {}, body);
        var head = h("button.accordion__head", { type: "button", "aria-expanded": "false" }, [
            h("span.accordion__chevron", { "aria-hidden": "true" }),
            h("span.accordion__title", { text: opts.title }),
            opts.meta ? h("span.accordion__meta", { text: opts.meta }) : null
        ]);
        var root = h("div.accordion", {}, [head, panel]);

        var built = false;
        var open = false;

        function build() {
            if (built) return;
            built = true;
            // Content is built lazily: a 5000-row Principal Components table
            // should not cost anything until someone actually opens it.
            append(body, opts.content());
        }

        function setOpen(next, instant) {
            open = next;
            root.classList.toggle("is-open", open);
            head.setAttribute("aria-expanded", open ? "true" : "false");
            if (open) {
                build();
                // The sections that start open do so without measuring or
                // animating. Measuring needs the node to already be in the
                // document, which it is not at construction time, and deferring
                // that measurement to a frame callback meant the section stayed
                // shut whenever the tab was not being painted.
                if (instant) { panel.style.height = "auto"; return; }
                panel.style.height = panel.scrollHeight + "px";
                // After the slide finishes, release the fixed height so nested
                // content (e.g. a table that grows) is not clipped.
                var done = function () {
                    panel.style.height = "auto";
                    panel.removeEventListener("transitionend", done);
                };
                panel.addEventListener("transitionend", done);
            } else {
                panel.style.height = panel.scrollHeight + "px";
                void panel.offsetHeight;                     // force reflow
                panel.style.height = "0px";
            }
        }

        head.addEventListener("click", function () { setOpen(!open); });
        if (opts.open) setOpen(true, true);

        root.setOpen = setOpen;
        return root;
    }

    /* ---------------------------------------------------------------- */
    /* Data table (st.dataframe)                                         */
    /* ---------------------------------------------------------------- */

    /* spec = {
         index:   [row labels],
         columns: [column labels],
         rows:    [[value, ...], ...]  (numbers or strings),
         format:  optional (value, colIndex) => string,
         maxRows: cap rendered rows (default 200) -- big matrices stay snappy,
         download: {name, enabled}
       } */
    function dataTable(spec) {
        var maxRows = spec.maxRows === undefined ? 200 : spec.maxRows;
        var format = spec.format || function (v) { return fmt.num(v); };

        var thead = h("thead", {}, h("tr", {}, [h("th.dtable__idx", { text: spec.indexName || "" })]
            .concat(spec.columns.map(function (c) { return h("th", { text: String(c), title: String(c) }); }))));

        var tbody = h("tbody");
        var shown = Math.min(spec.rows.length, maxRows);
        for (var r = 0; r < shown; r++) {
            var cells = [h("th.dtable__idx", { scope: "row", text: String(spec.index[r]), title: String(spec.index[r]) })];
            for (var c = 0; c < spec.rows[r].length; c++) {
                cells.push(h("td", { text: format(spec.rows[r][c], c) }));
            }
            tbody.appendChild(h("tr", {}, cells));
        }

        var wrap = h("div.dtable-wrap", {}, h("table.dtable", {}, [thead, tbody]));
        var out = [wrap];

        if (spec.rows.length > shown) {
            out.push(h("div.dtable__more", {
                text: "Showing the first " + fmt.int(shown) + " of " + fmt.int(spec.rows.length) +
                      " rows. Use Download CSV for the full table."
            }));
        }

        if (spec.download !== false) {
            out.push(h("div.accordion__actions", {}, button("Download CSV", {
                small: true,
                icon: "⬇",
                onClick: function () {
                    var header = [spec.indexName || ""].concat(spec.columns.map(String));
                    var rows = spec.rows.map(function (row, i) {
                        return [spec.index[i]].concat(Array.prototype.slice.call(row));
                    });
                    downloadText((spec.downloadName || "table") + ".csv", CSV.stringify(header, rows));
                }
            })));
        }

        return out;
    }

    function downloadText(filename, text) {
        var blob = new Blob([text], { type: "text/csv;charset=utf-8" });
        var url = URL.createObjectURL(blob);
        var a = h("a", { href: url, download: filename });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }

    /* ---------------------------------------------------------------- */
    /* Small content blocks                                              */
    /* ---------------------------------------------------------------- */

    function callout(text, kind, icon) {
        return h("div.callout" + (kind ? ".callout--" + kind : ""), {}, [
            h("span.callout__icon", { text: icon || (kind === "warn" ? "⚠️" : "💡"), "aria-hidden": "true" }),
            h("div", { html: md(text) })
        ]);
    }

    function caption(text) { return h("p.caption", { html: md(text) }); }

    function stat(label, value, flag) {
        return h("div.stat" + (flag ? ".stat--flag" : ""), {}, [
            h("div.stat__label", { text: label }),
            h("div.stat__value", { text: value })
        ]);
    }

    function section(titleText, children) {
        var kids = [h("h3", { text: titleText })];
        return h("section.section", {}, kids.concat(Array.isArray(children) ? children : [children]));
    }

    /* Shared floating tooltip used by the charts. */
    var tipEl = null;
    function tooltip() {
        if (!tipEl) {
            tipEl = h("div.tooltip", { role: "tooltip" });
            document.body.appendChild(tipEl);
        }
        return {
            show: function (html, x, y) {
                tipEl.innerHTML = html;
                tipEl.classList.add("is-visible");
                var pad = 14;
                var w = tipEl.offsetWidth, hh = tipEl.offsetHeight;
                var left = x + pad, top = y + pad;
                if (left + w > window.innerWidth - 8) left = x - w - pad;
                if (top + hh > window.innerHeight - 8) top = y - hh - pad;
                tipEl.style.left = Math.max(8, left) + "px";
                tipEl.style.top = Math.max(8, top) + "px";
            },
            hide: function () { if (tipEl) tipEl.classList.remove("is-visible"); }
        };
    }

    return {
        h: h, append: append, clear: clear, esc: esc, md: md, p: p,
        fmt: fmt, stagger: stagger, toast: toast, defer: defer,
        button: button, setBusy: setBusy, toggle: toggle, slider: slider, select: select,
        dropzone: dropzone, columnPicker: columnPicker, tabs: tabs, accordion: accordion,
        dataTable: dataTable, downloadText: downloadText,
        callout: callout, caption: caption, stat: stat, section: section, tooltip: tooltip
    };
})();
