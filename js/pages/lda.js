/* ============================================================================
   pages/lda.js
   A port of v2_web/pages/LDA_page.py.

   Same shape as the PCA page, with one extra control: LDA needs to be told
   which column holds the class labels, so a select sits under the column
   picker and its options follow the current column selection.
   ========================================================================= */

var LDAPage = (function () {
    "use strict";

    var h = UI.h;

    function render(root) {
        var state = Store.lda;

        /* ------------------------------------------------------------ */
        /* Header                                                        */
        /* ------------------------------------------------------------ */
        root.appendChild(h("h2", { text: "LDA Analysis" }));
        root.appendChild(UI.p(
            "This page is dedicated for performing Linear Discriminant Analysis (LDA) on your dataset. " +
            "You can upload your dataset on the LDA page, then we will help you understand the output by " +
            "providing a detailed explanation of the results."
        ));

        /* ------------------------------------------------------------ */
        /* Data source + class-label picker                              */
        /* ------------------------------------------------------------ */

        var labelField = h("div.field", { style: { marginTop: "1.25rem" } });

        /* The label options are whatever columns are currently selected --
           st.selectbox(options=cols) in the Python build. */
        function buildLabelField(cols) {
            UI.clear(labelField);
            if (!cols || cols.length === 0) {
                state.labelCol = null;
                return;
            }
            // Drop a remembered choice that is no longer in the selection.
            if (state.labelCol && cols.indexOf(state.labelCol) === -1) state.labelCol = null;

            var options = [{ value: "", label: "Choose a column…" }].concat(cols.map(function (c) {
                var ds = Store.dataset;
                var numeric = ds && ds.frame.isNumeric(c);
                return { value: c, label: c + (numeric ? "  (numeric)" : "  (text)") };
            }));

            labelField.appendChild(h("label.field__label", {
                text: "Select only one column to be your class labels."
            }));
            labelField.appendChild(h("p.field__help", {
                text: "This is the grouping LDA tries to separate — species, treatment, region, and so on. " +
                      "It is removed from the features before the maths runs."
            }));
            labelField.appendChild(UI.select(options, state.labelCol || "", function (v) {
                state.labelCol = v || null;
            }, "Class label column"));
        }

        var source = Shared.dataSourcePanel({
            slot: "lda",
            onColumns: function (cols) { buildLabelField(cols); }
        });
        root.appendChild(h("div.card", { style: { marginTop: "1.5rem" } }, [source, labelField]));

        buildLabelField(state.columns || (Store.dataset ? Store.dataset.frame.columns : null));
        Store.on("dataset", function () {
            buildLabelField(Store.dataset ? Store.dataset.frame.columns : null);
        });

        /* ------------------------------------------------------------ */
        /* Options                                                       */
        /* ------------------------------------------------------------ */
        var standardizeToggle = UI.toggle("Standardize data", state.standardize, function (v) {
            state.standardize = v;
        });

        var runBtn = UI.button("Click to Run", { primary: true, icon: "▶" });

        root.appendChild(h("div.card", { style: { marginTop: "1.25rem" } }, [
            h("div.field", {}, [
                standardizeToggle,
                h("p.field__help", {
                    style: { marginTop: "0.5rem" },
                    text: "Click Standardize data if you wish to apply z-scoring. Whether selected or not, " +
                          "data is normalized around axis zero according to standard LDA procedure."
                })
            ]),
            UI.caption("Please note this function removes any rows of data that contains infinite or NA values"),
            h("p", { text: "Cool, let's run LDA on this dataset whenever you are ready" }),
            runBtn
        ]));

        /* ------------------------------------------------------------ */
        /* Tabs                                                          */
        /* ------------------------------------------------------------ */
        var tabs = UI.tabs([
            { label: "Main LDA Analysis" },
            { label: "All Outputs" }
        ]);
        root.appendChild(tabs);

        var mainPanel = tabs.panels[0];
        var outputsPanel = tabs.panels[1];

        /* ------------------------------------------------------------ */
        /* Run                                                           */
        /* ------------------------------------------------------------ */

        runBtn.addEventListener("click", function () {
            var ds = Store.dataset;
            if (!ds) {
                UI.toast("Please upload a dataset first and then click the run button", "warn");
                return;
            }
            var cols = state.columns || ds.frame.columns;
            if (cols.length === 0) {
                UI.toast("Select at least one column before running LDA.", "warn");
                return;
            }
            if (!state.labelCol) {
                UI.toast("Please select a class label column before running LDA.", "warn");
                return;
            }

            UI.setBusy(runBtn, true);
            UI.defer(function () {
                try {
                    var cleaned = ds.frame.select(cols).dropNaInf();

                    state.cleanFrame = cleaned.frame;
                    // rows line up one-to-one with the LD score rows, which we
                    // need for colouring the scatter plot
                    state.fullClean = ds.frame.takeRows(cleaned.frame.index);
                    state.report = {
                        before: cleaned.before,
                        after: cleaned.after,
                        dropped: cleaned.before - cleaned.after
                    };

                    var labelIdx = cleaned.frame.columns.indexOf(state.labelCol);
                    if (labelIdx === -1) throw new Error("The class label column is no longer part of your selection.");
                    if (cleaned.after === 0) throw new Error("Every row was dropped during cleaning, so there is nothing to analyse.");

                    state.analysis = Stats.lda(cleaned.frame, labelIdx, { standardize: state.standardize });
                    Stats.organizerer(state.analysis);
                    // Default to colouring by the class label column, since that's
                    // the grouping LDA is actually optimizing for
                    state.colorCol = state.labelCol;

                    renderMain();
                    renderOutputs();
                    tabs.activate(0);
                } catch (err) {
                    state.analysis = null;
                    renderMain();
                    renderOutputs();
                    UI.toast(err.message || String(err), "error");
                } finally {
                    UI.setBusy(runBtn, false);
                }
            });
        });

        Store.on("dataset", function () {
            renderMain();
            renderOutputs();
        });

        /* ------------------------------------------------------------ */
        /* Main tab                                                      */
        /* ------------------------------------------------------------ */

        function renderMain() {
            UI.clear(mainPanel);
            var analysis = state.analysis;

            if (!analysis) {
                mainPanel.appendChild(UI.callout(
                    Store.dataset
                        ? "Click the run button to see the analysis"
                        : "Please upload a dataset first and then click the run button",
                    "note", Store.dataset ? "▶" : "📄"));
                return;
            }

            var body = h("div");

            // ---- Data Cleaning ----
            body.appendChild(Shared.cleaningReport(state.report));
            Shared.dataNotes(analysis).forEach(function (node) {
                node.style.marginTop = "0.75rem";
                body.appendChild(node);
            });

            // ---- Linear Discriminant Analysis ----
            var head = h("section.section", {}, h("h3", { text: "Linear Discriminant Analysis" }));
            head.appendChild(UI.p(
                "Your dataset has **" + analysis.class_names.length + "** classes: " +
                analysis.class_names.join(", ")));
            head.appendChild(h("div.statgrid", { style: { marginTop: "0.75rem" } },
                analysis.class_names.map(function (name, i) {
                    return UI.stat(String(name), UI.fmt.int(analysis.class_counts[i]) + " rows");
                })));
            body.appendChild(head);

            // ---- Variance explained chart ----
            var chartSection = h("section.section", {}, [
                h("h3", { text: "Variance Explained by top Linear Discriminants" })
            ]);
            var chartHost = h("div.chart");
            chartSection.appendChild(chartHost);
            body.appendChild(chartSection);

            var nShow = Math.min(7, analysis.variance_ex_props.length);
            var labels = [], individual = [], cumulative = [], running = 0;
            for (var i = 0; i < nShow; i++) {
                labels.push("LD" + (i + 1));
                individual.push(analysis.variance_ex_props[i]);
                running += analysis.variance_ex_props[i];
                cumulative.push(running);
            }
            Charts.variance(chartHost, {
                labels: labels, individual: individual, cumulative: cumulative,
                threshold: null,                     // the LDA page has no slider
                xTitle: "Linear Discriminant",
                yTitle: "Variance Explained",
                ariaLabel: "Variance explained by each linear discriminant"
            });

            // Only (number of classes - 1) discriminants can carry information;
            // the rest are numerical noise. Worth saying out loud.
            var meaningful = Math.min(analysis.class_names.length - 1, analysis.p);
            if (analysis.variance_ex_props.length > meaningful) {
                chartSection.appendChild(UI.caption(
                    "With **" + analysis.class_names.length + "** classes and **" + analysis.p +
                    "** features, only the first **" + meaningful + "** discriminant" +
                    (meaningful === 1 ? "" : "s") + " can carry real separation — anything beyond that is " +
                    "numerical noise sitting near zero."));
            }

            // ---- What do your linear discriminants mean? ----
            var meaning = h("section.section", {}, [
                h("h3", { text: "What do your linear discriminants mean?" }),
                h("p", {
                    text: "Each linear discriminant is a direction that best separates your classes, " +
                          "not a single column. Here are the strongest ones:"
                })
            ]);
            var nCards = Math.min(3, analysis.eigenvalues_LDA.length);
            for (var k = 0; k < nCards; k++) {
                meaning.appendChild(Shared.themeCard(
                    "LD" + (k + 1),
                    Stats.describeLDA(analysis, k),
                    "This discriminant explains " + UI.fmt.pct(analysis.variance_ex_props[k], 1) +
                        " of the total between-class variance separating your groups.",
                    analysis.variance_ex_props[k]
                ));
            }
            body.appendChild(meaning);

            // ---- Scatter ----
            var scatterSection = h("section.section", {},
                h("h3", { text: "Your data on the two biggest discriminants" }));

            if (analysis.eigenvalues_LDA.length < 2) {
                scatterSection.appendChild(h("p", {
                    text: "Your data has fewer than two linear discriminants, so there is nothing to plot here."
                }));
            } else {
                var full = state.fullClean;
                var usedLabel = state.labelCol;
                // Default to the class label column, then every other column
                var otherCols = full.columns.filter(function (c) { return c !== usedLabel; });
                var options = ["None", usedLabel].concat(otherCols);

                scatterSection.appendChild(Shared.scatterBlock({
                    x: column(analysis.linear_discriminants, 0),
                    y: column(analysis.linear_discriminants, 1),
                    xTitle: "LD1 score", yTitle: "LD2 score",
                    options: options,
                    initial: state.colorCol || usedLabel,
                    fullClean: full,
                    rowLabels: Array.from(full.index),
                    ariaLabel: "LDA scores",
                    onChange: function (v) { state.colorCol = v; }
                }));
                scatterSection.appendChild(UI.caption(
                    "Each dot is one row of your data. Points from the same class clustering together " +
                    "means LDA found good separation between your groups."));
            }
            body.appendChild(scatterSection);

            mainPanel.appendChild(body);
            UI.stagger(body);
        }

        /* ------------------------------------------------------------ */
        /* All Outputs tab                                               */
        /* ------------------------------------------------------------ */

        function renderOutputs() {
            UI.clear(outputsPanel);
            var analysis = state.analysis;

            outputsPanel.appendChild(h("p", { text: "Here are all the outputs of the LDA analysis:" }));

            if (!analysis) {
                outputsPanel.appendChild(UI.callout("Run the LDA analysis first.", "note", "ℹ️"));
                return;
            }

            var usedCols = analysis.columns;
            var nComponents = analysis.eigenvalues_LDA.length;
            var ldLabels = [];
            for (var i = 0; i < nComponents; i++) ldLabels.push("LD" + (i + 1));

            var wrap = h("div");

            // Class Means -- one row per class, one column per variable
            wrap.appendChild(UI.accordion({
                title: "Class Means",
                meta: analysis.class_names.length + " × " + usedCols.length,
                open: true,
                content: function () {
                    return UI.dataTable({
                        indexName: analysis.label_name,
                        index: analysis.class_names,
                        columns: usedCols,
                        rows: analysis.means_LDA.map(function (r) { return Array.from(r); }),
                        downloadName: "lda_class_means"
                    });
                }
            }));

            // Eigenvalues & Variance Explained
            wrap.appendChild(UI.accordion({
                title: "Eigenvalues & Variance Explained",
                meta: nComponents + " × 2",
                open: true,
                content: function () {
                    return UI.dataTable({
                        indexName: "Discriminant",
                        index: ldLabels,
                        columns: ["Eigenvalue", "Variance Explained (%)"],
                        rows: ldLabels.map(function (_, i) {
                            return [analysis.eigenvalues_LDA[i], analysis.variance_ex_props[i]];
                        }),
                        format: function (v, c) { return c === 1 ? UI.fmt.pct(v) : UI.fmt.num(v); },
                        downloadName: "lda_eigenvalues"
                    });
                }
            }));

            // Discriminant Matrix
            wrap.appendChild(UI.accordion({
                title: "Discriminant Matrix (F = W⁻¹B)",
                meta: usedCols.length + " × " + usedCols.length,
                content: function () {
                    return UI.dataTable({
                        indexName: "Variable",
                        index: usedCols,
                        columns: usedCols,
                        rows: analysis.F.map(function (r) { return Array.from(r); }),
                        downloadName: "lda_F_matrix"
                    });
                }
            }));

            // Eigenvectors (Weights)
            wrap.appendChild(UI.accordion({
                title: "Eigenvectors (Weights)",
                meta: usedCols.length + " × " + nComponents,
                content: function () {
                    return UI.dataTable({
                        indexName: "Variable",
                        index: usedCols,
                        columns: ldLabels,
                        rows: analysis.eigenvectors_LDA.map(function (r) { return Array.from(r); }),
                        downloadName: "lda_eigenvectors"
                    });
                }
            }));

            // Linear Discriminants (one row per observation)
            wrap.appendChild(UI.accordion({
                title: "Linear Discriminants",
                meta: analysis.linear_discriminants.length + " × " + nComponents,
                content: function () {
                    return UI.dataTable({
                        indexName: "Row",
                        index: Array.from(state.cleanFrame.index),
                        columns: ldLabels,
                        rows: analysis.linear_discriminants.map(function (r) { return Array.from(r); }),
                        downloadName: "lda_linear_discriminants"
                    });
                }
            }));

            // The scatter matrices are not shown by the Python build, but they
            // are the two ingredients of F and cost nothing to expose.
            wrap.appendChild(UI.accordion({
                title: "Scatter matrices (W within-class, B between-class)",
                meta: usedCols.length + " × " + usedCols.length + " each",
                content: function () {
                    return [
                        h("h4", { text: "W — within-class scatter" }),
                        UI.dataTable({
                            indexName: "Variable", index: usedCols, columns: usedCols,
                            rows: analysis.W.map(function (r) { return Array.from(r); }),
                            downloadName: "lda_W_matrix"
                        }),
                        h("h4", { style: { marginTop: "1rem" }, text: "B — between-class scatter" }),
                        UI.dataTable({
                            indexName: "Variable", index: usedCols, columns: usedCols,
                            rows: analysis.B.map(function (r) { return Array.from(r); }),
                            downloadName: "lda_B_matrix"
                        })
                    ];
                }
            }));

            outputsPanel.appendChild(wrap);
            UI.stagger(wrap);
        }

        renderMain();
        renderOutputs();
    }

    function column(matrix, k) {
        var out = new Float64Array(matrix.length);
        for (var i = 0; i < matrix.length; i++) out[i] = matrix[i][k];
        return out;
    }

    return { render: render };
})();
