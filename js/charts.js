/* ============================================================================
   charts.js
   Hand-rolled SVG charts replacing the Altair charts from the Streamlit build:

     bars + line + dashed rule   -> Charts.variance()   (variance explained)
     mark_circle scatter         -> Charts.scatter()    (PC1/PC2, LD1/LD2)

   COLOUR ACCESSIBILITY
   --------------------
   The brief asks specifically that the scatter colours work for colourblind
   viewers, so three things happen here:

     1. The categorical palette starts with the three colours from
        config.toml (chartCategoricalColors) and extends them with the
        Okabe-Ito and Paul Tol palettes, both designed for deuteranopia,
        protanopia and tritanopia. The first four entries -- blue,
        vermillion, green, reddish-purple -- are the pairs that stay
        separable under every common form of colour vision deficiency.

     2. Colour is never the only channel. Every category also gets its own
        MARKER SHAPE (circle, triangle, square, diamond, ...) and the legend
        shows the shape too, so the chart survives being printed in
        greyscale or read by someone who cannot separate the hues at all.

     3. Numeric colour columns use viridis, which is perceptually uniform
        and monotonic in lightness -- it stays readable in greyscale and
        under all three CVD types. (Altair's default gradient, "blues", is
        fine too, but viridis carries more usable range.)
   ========================================================================= */

var Charts = (function () {
    "use strict";

    /* ---------------------------------------------------------------- */
    /* Palette                                                           */
    /* ---------------------------------------------------------------- */

    var CATEGORICAL = [
        "#0ea5e9",  // config.toml chartCategoricalColors[0] -- sky blue
        "#d55e00",  // Okabe-Ito vermillion
        "#059669",  // config.toml chartCategoricalColors[1] -- emerald
        "#cc79a7",  // Okabe-Ito reddish purple
        "#fbbf24",  // config.toml chartCategoricalColors[2] -- amber
        "#0072b2",  // Okabe-Ito deep blue
        "#882255",  // Tol wine
        "#999933",  // Tol olive
        "#88ccee",  // Tol pale cyan
        "#117733"   // Tol dark green
    ];

    /* Marker shapes, drawn centred on (0,0) and translated into place.
       Order is chosen so consecutive categories differ in silhouette, not
       just in colour. */
    function shapePath(i, r) {
        switch (i % 8) {
            case 0: return null;                                   // circle (uses <circle>)
            case 1: return "M0," + (-r * 1.15) + "L" + (r * 1.05) + "," + (r * 0.8) + "L" + (-r * 1.05) + "," + (r * 0.8) + "Z";      // triangle up
            case 2: return "M" + (-r * .92) + "," + (-r * .92) + "h" + (r * 1.84) + "v" + (r * 1.84) + "h" + (-r * 1.84) + "Z";       // square
            case 3: return "M0," + (-r * 1.3) + "L" + (r * 1.3) + ",0L0," + (r * 1.3) + "L" + (-r * 1.3) + ",0Z";                     // diamond
            case 4: return "M0," + (r * 1.15) + "L" + (r * 1.05) + "," + (-r * 0.8) + "L" + (-r * 1.05) + "," + (-r * 0.8) + "Z";     // triangle down
            case 5: return "M" + (-r * 1.25) + "," + (-r * .42) + "h" + (r * .83) + "v" + (-r * .83) + "h" + (r * .84) + "v" + (r * .83) +
                           "h" + (r * .83) + "v" + (r * .84) + "h" + (-r * .83) + "v" + (r * .83) + "h" + (-r * .84) + "v" + (-r * .83) +
                           "h" + (-r * .83) + "Z";                 // plus
            case 6: return "M" + (-r) + "," + (-r * 1.3) + "L0," + (-r * .3) + "L" + r + "," + (-r * 1.3) + "L" + (r * 1.3) + "," + (-r * .6) +
                           "L" + (r * .35) + ",0L" + (r * 1.3) + "," + (r * .6) + "L" + r + "," + (r * 1.3) + "L0," + (r * .3) +
                           "L" + (-r) + "," + (r * 1.3) + "L" + (-r * 1.3) + "," + (r * .6) + "L" + (-r * .35) + ",0L" + (-r * 1.3) + "," + (-r * .6) + "Z"; // star/cross
            default: return "M0," + (-r * 1.2) + "L" + (r * 1.04) + "," + (-r * .6) + "L" + (r * 1.04) + "," + (r * .6) +
                            "L0," + (r * 1.2) + "L" + (-r * 1.04) + "," + (r * .6) + "L" + (-r * 1.04) + "," + (-r * .6) + "Z";       // hexagon
        }
    }

    /* Viridis anchors, interpolated in sRGB. Close enough to the real thing
       for a legend ramp and far lighter than shipping a colour library. */
    var VIRIDIS = [
        [68, 1, 84], [70, 50, 126], [54, 92, 141], [39, 127, 142],
        [31, 161, 135], [74, 193, 109], [160, 218, 57], [253, 231, 37]
    ];

    function viridis(t) {
        if (!isFinite(t)) return "#bdbdb5";
        t = Math.max(0, Math.min(1, t));
        var scaled = t * (VIRIDIS.length - 1);
        var i = Math.min(VIRIDIS.length - 2, Math.floor(scaled));
        var f = scaled - i;
        var a = VIRIDIS[i], b = VIRIDIS[i + 1];
        return "rgb(" + Math.round(a[0] + (b[0] - a[0]) * f) + "," +
                        Math.round(a[1] + (b[1] - a[1]) * f) + "," +
                        Math.round(a[2] + (b[2] - a[2]) * f) + ")";
    }

    function categorical(i) { return CATEGORICAL[i % CATEGORICAL.length]; }

    /* ---------------------------------------------------------------- */
    /* Scales and ticks                                                  */
    /* ---------------------------------------------------------------- */

    /* d3-style "nice" tick steps: 1, 2, 5 x 10^n */
    function niceTicks(min, max, count) {
        if (!isFinite(min) || !isFinite(max)) return { ticks: [0], min: 0, max: 1 };
        if (min === max) { min -= 0.5; max += 0.5; }
        var span = max - min;
        var step = Math.pow(10, Math.floor(Math.log10(span / count)));
        var err = (span / count) / step;
        if (err >= 7.5) step *= 10;
        else if (err >= 3) step *= 5;
        else if (err >= 1.5) step *= 2;

        var start = Math.ceil(min / step) * step;
        var ticks = [];
        for (var v = start; v <= max + step * 1e-6; v += step) {
            ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
        }
        return { ticks: ticks, step: step };
    }

    function svgEl(name, attrs) {
        var el = document.createElementNS("http://www.w3.org/2000/svg", name);
        if (attrs) Object.keys(attrs).forEach(function (k) {
            if (attrs[k] !== null && attrs[k] !== undefined) el.setAttribute(k, attrs[k]);
        });
        return el;
    }

    /* Mount a chart that re-renders itself when its container is resized, so
       axis labels stay at a real pixel size instead of being scaled by a
       viewBox. Animations run on the first paint only. */
    function mount(container, render) {
        var first = true;
        var raf = null;
        var lastWidth = -1;

        function draw(force) {
            var w = container.clientWidth;
            if (w < 40) return;                       // not laid out yet
            // Drawing into the container changes its HEIGHT, which makes the
            // ResizeObserver fire again. Without this guard that second pass
            // repaints immediately with animate=false, so the bars and the
            // cumulative line never get their entrance animation -- and in the
            // worst case the observer feeds itself forever. Only a real WIDTH
            // change needs a repaint; everything else must be explicit.
            if (!force && w === lastWidth) return;
            lastWidth = w;
            UI.clear(container);
            render(container, w, first);
            first = false;
        }

        function schedule(force) {
            if (raf) cancelAnimationFrame(raf);
            raf = requestAnimationFrame(function () { draw(force); });
        }

        function onSizeChange() { schedule(false); }

        if (typeof ResizeObserver === "function") {
            var ro = new ResizeObserver(onSizeChange);
            ro.observe(container);
        } else {
            window.addEventListener("resize", onSizeChange);
        }
        schedule(true);
        return { redraw: function () { schedule(true); } };
    }

    /* ---------------------------------------------------------------- */
    /* Variance-explained chart (bars + cumulative line + target rule)   */
    /* ---------------------------------------------------------------- */

    /* opts = {labels, individual, cumulative, threshold (0..1 or null),
               xTitle, yTitle}

       Returns {redraw, update}. update() swaps the options and repaints in
       place -- the variance slider calls it on every drag, and creating a
       fresh chart each time would pile up ResizeObservers on a dead node. */
    function variance(container, opts) {
        var current = opts;
        var handle = mount(container, function (host, width, animate) {
            var opts = current;                 // always read the live options
            var height = Math.max(260, Math.min(380, width * 0.42));
            var m = { top: 18, right: 18, bottom: 46, left: 58 };
            var iw = width - m.left - m.right;
            var ih = height - m.top - m.bottom;

            var svg = svgEl("svg", {
                width: width, height: height,
                viewBox: "0 0 " + width + " " + height,
                role: "img",
                "aria-label": opts.ariaLabel || "Variance explained by component"
            });
            var g = svgEl("g", { transform: "translate(" + m.left + "," + m.top + ")" });
            svg.appendChild(g);

            var n = opts.labels.length;
            var band = iw / n;
            var barW = Math.min(band * 0.62, 64);

            var y = function (v) { return ih - v * ih; };          // domain fixed to [0, 1]

            // --- grid + y axis (percent formatted, like Altair's format="%") ---
            var axis = svgEl("g", { class: "chart__axis" });
            var grid = svgEl("g", { class: "chart__grid" });
            [0, 0.2, 0.4, 0.6, 0.8, 1].forEach(function (t) {
                grid.appendChild(svgEl("line", { x1: 0, x2: iw, y1: y(t), y2: y(t) }));
                var lbl = svgEl("text", { x: -10, y: y(t) + 4, "text-anchor": "end" });
                lbl.textContent = Math.round(t * 100) + "%";
                axis.appendChild(lbl);
            });
            g.appendChild(grid);

            axis.appendChild(svgEl("line", { x1: 0, x2: iw, y1: ih, y2: ih }));
            g.appendChild(axis);

            // --- axis titles ---
            var yTitle = svgEl("text", {
                class: "chart__title", transform: "rotate(-90)",
                x: -ih / 2, y: -m.left + 14, "text-anchor": "middle"
            });
            yTitle.textContent = opts.yTitle || "Variance Explained";
            g.appendChild(yTitle);

            var xTitle = svgEl("text", {
                class: "chart__title", x: iw / 2, y: ih + 40, "text-anchor": "middle"
            });
            xTitle.textContent = opts.xTitle || "Component";
            g.appendChild(xTitle);

            var tip = UI.tooltip();

            // --- bars ---
            opts.labels.forEach(function (label, i) {
                var cx = band * i + band / 2;
                var v = opts.individual[i];
                var barH = Math.max(0, v * ih);
                var rect = svgEl("rect", {
                    class: animate ? "chart__bar" : null,
                    x: cx - barW / 2, y: y(v), width: barW, height: barH,
                    rx: 4, fill: CATEGORICAL[0]
                });
                if (animate) rect.style.animationDelay = (i * 45) + "ms";
                rect.addEventListener("pointerenter", function (e) {
                    tip.show("<b>" + UI.esc(label) + "</b><br>Individual: " + UI.fmt.pct(v) +
                             "<br>Cumulative: " + UI.fmt.pct(opts.cumulative[i]), e.clientX, e.clientY);
                });
                rect.addEventListener("pointermove", function (e) {
                    tip.show("<b>" + UI.esc(label) + "</b><br>Individual: " + UI.fmt.pct(v) +
                             "<br>Cumulative: " + UI.fmt.pct(opts.cumulative[i]), e.clientX, e.clientY);
                });
                rect.addEventListener("pointerleave", tip.hide);
                g.appendChild(rect);

                var xl = svgEl("text", { x: cx, y: ih + 18, "text-anchor": "middle" });
                xl.textContent = label;
                axis.appendChild(xl);
            });

            // --- cumulative line (mark_line(point=True)) ---
            var d = "";
            opts.labels.forEach(function (_, i) {
                var cx = band * i + band / 2;
                d += (i === 0 ? "M" : "L") + cx + "," + y(opts.cumulative[i]);
            });
            var path = svgEl("path", {
                class: animate ? "chart__line" : null, d: d,
                stroke: "var(--primary-color)", fill: "none", "stroke-width": 2
            });
            if (animate) {
                // stroke-dasharray needs the real path length for the draw-in
                g.appendChild(path);
                var len = path.getTotalLength ? path.getTotalLength() : 1000;
                path.style.setProperty("--len", len);
            } else {
                g.appendChild(path);
            }

            opts.labels.forEach(function (label, i) {
                var cx = band * i + band / 2;
                var pt = svgEl("rect", {
                    class: animate ? "chart__point" : null,
                    x: cx - 3.5, y: y(opts.cumulative[i]) - 3.5, width: 7, height: 7,
                    fill: "var(--primary-color)", stroke: "var(--surface)", "stroke-width": 1
                });
                if (animate) pt.style.animationDelay = (300 + i * 45) + "ms";
                g.appendChild(pt);
            });

            // --- target rule (the variance slider) ---
            if (opts.threshold !== null && opts.threshold !== undefined) {
                var ry = y(opts.threshold);
                g.appendChild(svgEl("line", { class: "chart__rule", x1: 0, x2: iw, y1: ry, y2: ry }));
                var rl = svgEl("text", { class: "chart__rule-label", x: iw - 2, y: ry - 6, "text-anchor": "end" });
                rl.textContent = "your target · " + Math.round(opts.threshold * 100) + "%";
                g.appendChild(rl);
            }

            host.appendChild(svg);

            // --- legend ---
            host.appendChild(UI.h("div.legend", {}, [
                UI.h("span.legend__item", {}, [
                    UI.h("span.legend__swatch", { style: { background: CATEGORICAL[0], borderRadius: "3px" } }),
                    UI.h("span.legend__label", { text: "Individual" })
                ]),
                UI.h("span.legend__item", {}, [
                    UI.h("span.legend__swatch", { style: { background: "var(--primary-color)", borderRadius: "3px" } }),
                    UI.h("span.legend__label", { text: "Cumulative" })
                ])
            ]));
        });

        return {
            redraw: handle.redraw,
            update: function (next) { current = next; handle.redraw(); }
        };
    }

    /* ---------------------------------------------------------------- */
    /* Scatter (PC1 vs PC2 / LD1 vs LD2)                                 */
    /* ---------------------------------------------------------------- */

    /* opts = {
         x, y            : Float64Array of scores
         xTitle, yTitle  : axis titles
         colorName       : column name or null
         colorValues     : array aligned with x/y (numbers or strings), or null
         colorNumeric    : true when the colour column is numeric
       } */
    function scatter(container, opts) {
        var current = opts;
        var muted = new Set();          // legend entries the user has clicked off
        var categories = null, catIndex = null, cmin = 0, cmax = 1;
        var chart = null;

        /* Work out the colour encoding once per option change, not once per
           repaint -- resizing the window must not recompute the categories. */
        function prepare(o) {
            current = o;
            muted = new Set();
            categories = null; catIndex = null; cmin = 0; cmax = 1;

            if (o.colorValues && !o.colorNumeric) {
                var seen = new Map();
                for (var i = 0; i < o.colorValues.length; i++) {
                    var key = o.colorValues[i] === null ? "(missing)" : String(o.colorValues[i]);
                    if (!seen.has(key)) seen.set(key, seen.size);
                }
                categories = Array.from(seen.keys()).sort(function (a, b) {
                    return a < b ? -1 : (a > b ? 1 : 0);
                });
                catIndex = new Map();
                categories.forEach(function (c, idx) { catIndex.set(c, idx); });
            } else if (o.colorValues && o.colorNumeric) {
                cmin = Infinity; cmax = -Infinity;
                for (var j = 0; j < o.colorValues.length; j++) {
                    var v = o.colorValues[j];
                    if (typeof v === "number" && isFinite(v)) {
                        if (v < cmin) cmin = v;
                        if (v > cmax) cmax = v;
                    }
                }
                if (!isFinite(cmin)) { cmin = 0; cmax = 1; }
                if (cmin === cmax) cmax = cmin + 1;
            }
        }
        prepare(opts);

        chart = mount(container, function (host, width, animate) {
            var opts = current;                 // always read the live options
            var height = Math.max(320, Math.min(520, width * 0.6));
            var m = { top: 16, right: 18, bottom: 50, left: 62 };
            var iw = width - m.left - m.right;
            var ih = height - m.top - m.bottom;

            // --- domains, padded by 4% so points do not sit on the frame ---
            var xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
            for (var i = 0; i < opts.x.length; i++) {
                if (opts.x[i] < xmin) xmin = opts.x[i];
                if (opts.x[i] > xmax) xmax = opts.x[i];
                if (opts.y[i] < ymin) ymin = opts.y[i];
                if (opts.y[i] > ymax) ymax = opts.y[i];
            }
            if (!isFinite(xmin)) { xmin = 0; xmax = 1; ymin = 0; ymax = 1; }
            var padX = (xmax - xmin) * 0.04 || 0.5;
            var padY = (ymax - ymin) * 0.04 || 0.5;
            xmin -= padX; xmax += padX; ymin -= padY; ymax += padY;

            var sx = function (v) { return (v - xmin) / (xmax - xmin) * iw; };
            var sy = function (v) { return ih - (v - ymin) / (ymax - ymin) * ih; };

            var svg = svgEl("svg", {
                width: width, height: height, viewBox: "0 0 " + width + " " + height,
                role: "img",
                "aria-label": (opts.ariaLabel || "Scatter plot") + " of " + opts.x.length + " rows"
            });
            var g = svgEl("g", { transform: "translate(" + m.left + "," + m.top + ")" });
            svg.appendChild(g);

            // --- grid + axes ---
            var xt = niceTicks(xmin, xmax, Math.max(3, Math.round(iw / 90)));
            var yt = niceTicks(ymin, ymax, Math.max(3, Math.round(ih / 60)));
            var grid = svgEl("g", { class: "chart__grid" });
            var axis = svgEl("g", { class: "chart__axis" });

            xt.ticks.forEach(function (t) {
                grid.appendChild(svgEl("line", { x1: sx(t), x2: sx(t), y1: 0, y2: ih }));
                var lbl = svgEl("text", { x: sx(t), y: ih + 18, "text-anchor": "middle" });
                lbl.textContent = UI.fmt.short(t);
                axis.appendChild(lbl);
            });
            yt.ticks.forEach(function (t) {
                grid.appendChild(svgEl("line", { x1: 0, x2: iw, y1: sy(t), y2: sy(t) }));
                var lbl2 = svgEl("text", { x: -10, y: sy(t) + 4, "text-anchor": "end" });
                lbl2.textContent = UI.fmt.short(t);
                axis.appendChild(lbl2);
            });
            g.appendChild(grid);

            // Zero lines: PC/LD scores are centred, so the origin is meaningful.
            if (xmin < 0 && xmax > 0) {
                g.appendChild(svgEl("line", {
                    x1: sx(0), x2: sx(0), y1: 0, y2: ih,
                    stroke: "var(--border-color)", "stroke-width": 1.5
                }));
            }
            if (ymin < 0 && ymax > 0) {
                g.appendChild(svgEl("line", {
                    x1: 0, x2: iw, y1: sy(0), y2: sy(0),
                    stroke: "var(--border-color)", "stroke-width": 1.5
                }));
            }
            g.appendChild(axis);

            var yTitle = svgEl("text", {
                class: "chart__title", transform: "rotate(-90)",
                x: -ih / 2, y: -m.left + 16, "text-anchor": "middle"
            });
            yTitle.textContent = opts.yTitle;
            g.appendChild(yTitle);

            var xTitle = svgEl("text", {
                class: "chart__title", x: iw / 2, y: ih + 42, "text-anchor": "middle"
            });
            xTitle.textContent = opts.xTitle;
            g.appendChild(xTitle);

            // --- points -------------------------------------------------
            // Built as one innerHTML string: for a few thousand rows this is
            // an order of magnitude faster than creating each node, and the
            // hover handling below needs no per-point listeners anyway.
            var n = opts.x.length;
            var r = n > 2000 ? 2.6 : (n > 600 ? 3.4 : 4.6);
            var markup = [];
            var visible = new Array(n);

            for (var k = 0; k < n; k++) {
                var fill, shapeIdx = 0, isMuted = false;
                if (categories) {
                    var key = opts.colorValues[k] === null ? "(missing)" : String(opts.colorValues[k]);
                    var ci = catIndex.get(key);
                    fill = categorical(ci);
                    shapeIdx = ci;
                    isMuted = muted.has(key);
                } else if (opts.colorNumeric) {
                    var val = opts.colorValues[k];
                    fill = (typeof val === "number" && isFinite(val))
                        ? viridis((val - cmin) / (cmax - cmin))
                        : "#bdbdb5";
                } else {
                    fill = CATEGORICAL[0];
                }
                visible[k] = !isMuted;

                var px = sx(opts.x[k]), py = sy(opts.y[k]);
                var cls = "chart__dot" + (isMuted ? " chart__dot--dim" : "");
                var path = categories ? shapePath(shapeIdx, r) : null;
                if (path) {
                    markup.push('<path class="' + cls + '" d="' + path + '" fill="' + fill +
                                '" transform="translate(' + px.toFixed(2) + ',' + py.toFixed(2) + ')" fill-opacity="0.82"/>');
                } else {
                    markup.push('<circle class="' + cls + '" cx="' + px.toFixed(2) + '" cy="' + py.toFixed(2) +
                                '" r="' + r + '" fill="' + fill + '" fill-opacity="0.82"/>');
                }
            }

            var layer = svgEl("g");
            layer.innerHTML = markup.join("");
            g.appendChild(layer);

            // --- hover: one transparent rect + a grid index for the nearest
            //     point, instead of n event listeners -------------------
            var cell = 24;
            var buckets = new Map();
            for (var b = 0; b < n; b++) {
                if (!visible[b]) continue;
                var gx = Math.floor(sx(opts.x[b]) / cell), gy = Math.floor(sy(opts.y[b]) / cell);
                var kk = gx + "|" + gy;
                if (!buckets.has(kk)) buckets.set(kk, []);
                buckets.get(kk).push(b);
            }

            var tip = UI.tooltip();
            var highlight = svgEl("circle", {
                r: r + 4, fill: "none", stroke: "var(--text-color)", "stroke-width": 1.5, opacity: 0
            });
            g.appendChild(highlight);

            var hit = svgEl("rect", { x: 0, y: 0, width: iw, height: ih, fill: "transparent" });
            hit.style.cursor = "crosshair";
            g.appendChild(hit);

            hit.addEventListener("pointermove", function (e) {
                var rect = svg.getBoundingClientRect();
                var mx = e.clientX - rect.left - m.left;
                var my = e.clientY - rect.top - m.top;
                var gx0 = Math.floor(mx / cell), gy0 = Math.floor(my / cell);
                var best = -1, bestD = 400;                    // 20px search radius
                for (var dx = -1; dx <= 1; dx++) {
                    for (var dy = -1; dy <= 1; dy++) {
                        var arr = buckets.get((gx0 + dx) + "|" + (gy0 + dy));
                        if (!arr) continue;
                        for (var q = 0; q < arr.length; q++) {
                            var idx = arr[q];
                            var ddx = sx(opts.x[idx]) - mx, ddy = sy(opts.y[idx]) - my;
                            var dist = ddx * ddx + ddy * ddy;
                            if (dist < bestD) { bestD = dist; best = idx; }
                        }
                    }
                }
                if (best === -1) { tip.hide(); highlight.setAttribute("opacity", 0); return; }

                highlight.setAttribute("cx", sx(opts.x[best]));
                highlight.setAttribute("cy", sy(opts.y[best]));
                highlight.setAttribute("opacity", 0.9);

                // Same tooltip fields Altair was given: the two scores plus
                // the colour column, if one is selected.
                var rows = "<b>" + UI.esc(opts.xTitle) + "</b>: " + UI.fmt.short(opts.x[best]) +
                           "<br><b>" + UI.esc(opts.yTitle) + "</b>: " + UI.fmt.short(opts.y[best]);
                if (opts.colorName) {
                    var cv = opts.colorValues[best];
                    rows += "<br><b>" + UI.esc(opts.colorName) + "</b>: " +
                        UI.esc(cv === null || cv === undefined ? "(missing)" :
                            (typeof cv === "number" ? UI.fmt.short(cv) : cv));
                }
                if (opts.rowLabels) rows = "<b>row " + UI.esc(opts.rowLabels[best]) + "</b><br>" + rows;
                tip.show(rows, e.clientX, e.clientY);
            });
            hit.addEventListener("pointerleave", function () {
                tip.hide(); highlight.setAttribute("opacity", 0);
            });

            host.appendChild(svg);

            // --- legend -------------------------------------------------
            if (categories) {
                var legend = UI.h("div.legend", { role: "group", "aria-label": "Colour legend" });
                var capped = categories.slice(0, 40);
                capped.forEach(function (cat, idx) {
                    var swatchWrap = UI.h("span.legend__swatch");
                    // Draw the marker shape into the swatch so shape and colour
                    // are always presented together.
                    var s = svgEl("svg", { viewBox: "-8 -8 16 16", width: 14, height: 14 });
                    var pathD = shapePath(idx, 5.5);
                    if (pathD) s.appendChild(svgEl("path", { d: pathD, fill: categorical(idx) }));
                    else s.appendChild(svgEl("circle", { cx: 0, cy: 0, r: 5.5, fill: categorical(idx) }));
                    swatchWrap.appendChild(s);

                    var item = UI.h("span.legend__item" + (muted.has(cat) ? ".is-muted" : ""), {
                        role: "button", tabindex: "0",
                        title: "Click to hide or show this class"
                    }, [swatchWrap, UI.h("span.legend__label", { text: cat, title: cat })]);

                    function toggleCat() {
                        if (muted.has(cat)) muted.delete(cat); else muted.add(cat);
                        chart.redraw();
                    }
                    item.addEventListener("click", toggleCat);
                    item.addEventListener("keydown", function (e) {
                        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleCat(); }
                    });
                    legend.appendChild(item);
                });
                if (categories.length > capped.length) {
                    legend.appendChild(UI.h("span.legend__item", {
                        text: "+" + (categories.length - capped.length) + " more classes"
                    }));
                }
                host.appendChild(legend);
            } else if (opts.colorNumeric) {
                // Continuous ramp legend for numeric colour columns.
                var stops = [];
                for (var s2 = 0; s2 <= 10; s2++) stops.push(viridis(s2 / 10));
                host.appendChild(UI.h("div", { style: { padding: "0.5rem 0.2rem 0.2rem" } }, [
                    UI.h("div", {
                        style: { fontSize: "0.8rem", color: "var(--text-muted)" },
                        text: opts.colorName
                    }),
                    UI.h("div.rampbar", { style: { background: "linear-gradient(to right," + stops.join(",") + ")" } }),
                    UI.h("div.rampticks", {}, [
                        UI.h("span", { text: UI.fmt.short(cmin) }),
                        UI.h("span", { text: UI.fmt.short((cmin + cmax) / 2) }),
                        UI.h("span", { text: UI.fmt.short(cmax) })
                    ])
                ]));
            }
        });

        return {
            redraw: chart.redraw,
            update: function (next) { prepare(next); chart.redraw(); }
        };
    }

    return {
        variance: variance,
        scatter: scatter,
        categorical: categorical,
        viridis: viridis,
        CATEGORICAL: CATEGORICAL,
        shapePath: shapePath,
        niceTicks: niceTicks
    };
})();
