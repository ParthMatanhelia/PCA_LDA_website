/* ============================================================================
   pages/shared.js
   The pieces the PCA and LDA pages both need:

     - loadFile()        : st.file_uploader's read step (CSV or XLSX)
     - dataSourcePanel() : uploader + "try a sample dataset" + column picker
     - cleaningReport()  : the "Data Cleaning" block both pages print
     - themeCard()       : the st.info() + st.caption() pair used for the
                           "what does PC1/LD1 mean" explanations
   ========================================================================= */

var Shared = (function () {
    "use strict";

    var h = UI.h;

    /* ---------------------------------------------------------------- */
    /* Reading an uploaded file                                          */
    /*                                                                   */
    /* The Python version did:                                           */
    /*     try:    dataframe = pd.read_csv(a)                            */
    /*     except: dataframe = pd.read_excel(a)                          */
    /* We do the same, but decide from the file's magic bytes rather      */
    /* than by throwing: every .xlsx begins with "PK" (it is a ZIP).      */
    /* ---------------------------------------------------------------- */

    function loadFile(file) {
        var name = (file.name || "").toLowerCase();

        function asText() {
            return new Promise(function (resolve, reject) {
                var reader = new FileReader();
                reader.onload = function () { resolve(reader.result); };
                reader.onerror = function () { reject(new Error("The browser could not read that file.")); };
                reader.readAsText(file);
            });
        }

        function asBuffer() {
            return new Promise(function (resolve, reject) {
                var reader = new FileReader();
                reader.onload = function () { resolve(reader.result); };
                reader.onerror = function () { reject(new Error("The browser could not read that file.")); };
                reader.readAsArrayBuffer(file);
            });
        }

        // Sniff the first two bytes: "PK" means a zip container (.xlsx).
        return file.slice(0, 2).arrayBuffer().then(function (head) {
            var b = new Uint8Array(head);
            var isZip = b[0] === 0x50 && b[1] === 0x4b;

            if (name.slice(-4) === ".xls" && !isZip) {
                throw new Error("Old-style .xls files are not supported. Please re-save as .xlsx or .csv.");
            }
            if (isZip) {
                return asBuffer().then(function (buf) {
                    return XLSXReader.toFrame(buf).then(function (frame) {
                        return { frame: frame, kind: "xlsx" };
                    });
                });
            }
            return asText().then(function (text) {
                return { frame: CSV.toFrame(text), kind: "csv" };
            });
        });
    }

    /* Turn a File into a Store dataset, with the warnings the parse produced. */
    function adoptFile(file) {
        return loadFile(file).then(function (result) {
            var frame = result.frame;
            if (frame.n === 0) throw new Error("That file has a header but no data rows.");

            if (frame.__ragged) {
                UI.toast(frame.__ragged + " row(s) had a different number of fields than the header and were padded or trimmed.", "warn");
            }
            Store.setDataset({
                frame: frame,
                name: file.name,
                size: file.size,
                source: "upload"
            });
            UI.toast("Loaded " + file.name + " — " + UI.fmt.int(frame.n) + " rows × " +
                     frame.columns.length + " columns.", "ok");
            return frame;
        });
    }

    /* pd.read_csv("pages/iris_data.csv") */
    function adoptSample() {
        var sample = SAMPLES.iris;
        var frame = CSV.toFrame(sample.csv);
        Store.setDataset({
            frame: frame,
            name: sample.name,
            size: sample.csv.length,
            source: "sample"
        });
        return frame;
    }

    /* ---------------------------------------------------------------- */
    /* Data source panel                                                 */
    /* ---------------------------------------------------------------- */

    /* opts = {slot: "pca"|"lda", onColumns: fn(cols), extra: [nodes]} */
    function dataSourcePanel(opts) {
        var host = h("div.stack");

        function rebuild() {
            UI.clear(host);

            var zone = UI.dropzone({
                title: "Upload your file",
                subtitle: "Drag and drop, or click to browse — CSV or XLSX, read entirely in your browser",
                onFile: function (file) {
                    adoptFile(file).catch(function (err) {
                        // The Python build printed "Please upload an excel or csv
                        // file only." on SUCCESS (it sat in the try/else branch).
                        // Here it appears where it belongs: on failure.
                        UI.toast(err.message || "Please upload an excel or csv file only.", "error");
                    });
                }
            });
            host.appendChild(zone);

            var ds = Store.dataset;

            if (!ds) {
                host.appendChild(h("div", { style: { marginTop: "0.75rem" } },
                    UI.button("No data? Try a sample dataset", {
                        icon: "🌸",
                        onClick: function () { adoptSample(); }
                    })));
                return;
            }

            // Loaded-file chip
            host.appendChild(h("div.filechip", {}, [
                h("span", { text: ds.source === "sample" ? "🌸" : "📄", "aria-hidden": "true" }),
                h("span.filechip__name", { text: ds.name, title: ds.name }),
                h("span.filechip__meta", {
                    text: UI.fmt.int(ds.frame.n) + " rows × " + ds.frame.columns.length + " cols · " +
                          UI.fmt.bytes(ds.size)
                }),
                h("button.iconbtn", {
                    type: "button", title: "Remove this dataset", "aria-label": "Remove this dataset",
                    text: "×",
                    onclick: function () { Store.clearDataset(); }
                })
            ]));

            if (ds.source === "sample") {
                host.appendChild(UI.caption("Using sample dataset. Upload a file to replace it."));
            }

            // ---- column selection (st.multiselect, rebuilt) ----
            var slot = Store[opts.slot];
            var picker = UI.columnPicker({
                frame: ds.frame,
                selected: slot.columns || ds.frame.columns,
                onChange: function (cols) {
                    slot.columns = cols;
                    if (opts.onColumns) opts.onColumns(cols);
                }
            });

            host.appendChild(h("div.field", { style: { marginTop: "1.25rem" } }, [
                h("label.field__label", {
                    text: "Select your columns. Please try and make sure no columns with names in it are selected."
                }),
                h("p.field__help", {
                    text: "Columns marked 123 are numeric and are the ones the maths actually uses. " +
                          "Columns marked abc are text — they are still used to decide which rows get dropped, " +
                          "but they are left out of the analysis itself."
                }),
                picker
            ]));

            if (opts.afterColumns) UI.append(host, opts.afterColumns(ds.frame, picker));
        }

        rebuild();
        Store.on("dataset", rebuild);
        host.rebuild = rebuild;
        return host;
    }

    /* ---------------------------------------------------------------- */
    /* Data cleaning report                                              */
    /* "Please note this function removes any rows of data that contains  */
    /*  infinite or NA values"                                           */
    /* ---------------------------------------------------------------- */

    function cleaningReport(report) {
        var wrap = h("section.section");
        wrap.appendChild(h("h3", { text: "Data Cleaning" }));

        if (report.dropped === report.before) {
            wrap.appendChild(h("div.statgrid", {}, [
                UI.stat("Rows before dropping NaNs", UI.fmt.int(report.before)),
                UI.stat("Rows after dropping NaNs", UI.fmt.int(report.after)),
                UI.stat("Rows dropped", UI.fmt.int(report.dropped), true)
            ]));
            wrap.appendChild(UI.callout(
                "There is a column in your selected variables that has no values at all!", "warn"));
        } else if (report.dropped !== 0) {
            wrap.appendChild(h("div.statgrid", {}, [
                UI.stat("Rows before dropping NaNs", UI.fmt.int(report.before)),
                UI.stat("Rows after dropping NaNs", UI.fmt.int(report.after)),
                UI.stat("Rows dropped", UI.fmt.int(report.dropped), true)
            ]));
        } else {
            wrap.appendChild(UI.callout(
                "Great news! No NaNs or infinite values in your Dataframe. Pretty rare.", null, "🎉"));
        }
        return wrap;
    }

    /* Warnings the browser build adds: columns silently left out of the
       maths, and constant columns that would otherwise divide by zero. */
    function dataNotes(analysis) {
        var out = [];
        if (analysis.droppedColumns && analysis.droppedColumns.length) {
            out.push(UI.callout(
                "These selected columns are text, so they were not included in the maths: **" +
                analysis.droppedColumns.join("**, **") +
                "**. They were still used when dropping incomplete rows.", "note", "ℹ️"));
        }
        if (analysis.constantColumns && analysis.constantColumns.length) {
            out.push(UI.callout(
                "These columns have the same value in every row, so they carry no information: **" +
                analysis.constantColumns.join("**, **") +
                "**. They were kept at zero rather than dividing by a zero standard deviation. " +
                "Deselecting them will make the results easier to read.", "warn"));
        }
        if (analysis.ridge) {
            out.push(UI.callout(
                "Your columns are very close to being duplicates of one another, so the within-class " +
                "scatter matrix was not quite invertible. A tiny stabilising value was added to its " +
                "diagonal to get an answer — treat the smaller discriminants with caution.", "warn"));
        }
        return out;
    }

    /* ---------------------------------------------------------------- */
    /* Theme card: st.info(describe_*) + st.caption(...)                 */
    /* ---------------------------------------------------------------- */

    function themeCard(tag, sentence, captionText, proportion) {
        return h("div.themecard", {}, [
            h("span.themecard__tag", { text: tag }),
            h("div.themecard__text", { html: UI.md(sentence) }),
            UI.caption(captionText),
            h("div.meter", {}, h("div.meter__fill", {
                style: { "--w": Math.max(0, Math.min(1, proportion)) * 100 + "%" }
            }))
        ]);
    }

    /* ---------------------------------------------------------------- */
    /* Scatter-plot block shared by both pages                           */
    /* ---------------------------------------------------------------- */

    /* Builds the "Color the points by a column (optional):" selectbox plus
       the chart, and re-renders only the chart when the selection changes. */
    function scatterBlock(opts) {
        var chartHost = h("div.chart");
        var noteHost = h("div");
        var wrap = h("div");

        var current = opts.initial;
        var chart = null;

        function draw() {
            var colorName = (current && current !== "None") ? current : null;
            var values = null, numeric = false;
            if (colorName && opts.fullClean.has(colorName)) {
                values = opts.fullClean.displayColumn(colorName);
                numeric = opts.fullClean.isNumeric(colorName);
            }
            var chartOpts = {
                x: opts.x, y: opts.y,
                xTitle: opts.xTitle, yTitle: opts.yTitle,
                colorName: colorName,
                colorValues: values,
                colorNumeric: numeric,
                rowLabels: opts.rowLabels,
                ariaLabel: opts.ariaLabel
            };
            // Build the chart once, then update it -- a fresh Charts.scatter on
            // every dropdown change would attach a new ResizeObserver each time.
            if (chart) chart.update(chartOpts);
            else chart = Charts.scatter(chartHost, chartOpts);

            // Warn when a column has so many distinct values that colour stops
            // conveying anything (e.g. one colour per country).
            UI.clear(noteHost);
            if (colorName && values && !numeric) {
                var distinct = new Set(values).size;
                if (distinct > 12) {
                    noteHost.appendChild(UI.caption(
                        "Heads up: **" + colorName + "** has " + distinct + " distinct values, so the palette " +
                        "and marker shapes repeat. Colouring by a column with a handful of groups is easier to read."));
                }
            }
        }

        var picker = UI.select(opts.options, current, function (v) {
            current = v;
            if (opts.onChange) opts.onChange(v);
            draw();
        }, "Color the points by a column");

        wrap.appendChild(h("div.field", {}, [
            h("label.field__label", { text: "Color the points by a column (optional):" }),
            picker
        ]));
        wrap.appendChild(chartHost);
        wrap.appendChild(noteHost);

        draw();
        return wrap;
    }

    return {
        loadFile: loadFile,
        adoptFile: adoptFile,
        adoptSample: adoptSample,
        dataSourcePanel: dataSourcePanel,
        cleaningReport: cleaningReport,
        dataNotes: dataNotes,
        themeCard: themeCard,
        scatterBlock: scatterBlock
    };
})();
