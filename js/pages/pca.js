/* ============================================================================
   pages/pca.js
   A port of v2_web/pages/PCA_page.py.

   The Streamlit page re-ran top to bottom on every interaction and kept its
   results in session_state. Here the page is built once and the pieces that
   Streamlit would have recomputed -- the "how many components" sentence, the
   target line on the chart, the scatter colouring -- update in place. The
   analysis itself only runs when "Click to Run" is pressed, exactly as before.
   ========================================================================= */

var PCAPage = (function () {
    "use strict";

    var h = UI.h;

    function render(root) {
        var state = Store.pca;

        /* ------------------------------------------------------------ */
        /* Header                                                        */
        /* ------------------------------------------------------------ */
        root.appendChild(h("h2", { text: "PCA Analysis" }));
        root.appendChild(UI.p(
            "This page is dedicated for performing Principal Component Analysis (PCA) on your dataset. " +
            "You can upload your dataset on the PCA page, then we will help you understand the output by " +
            "providing a detailed explanation of the results."
        ));

        /* ------------------------------------------------------------ */
        /* Data source: uploader + sample + column picker                */
        /* ------------------------------------------------------------ */
        var source = Shared.dataSourcePanel({ slot: "pca" });
        root.appendChild(h("div.card", { style: { marginTop: "1.5rem" } }, source));

        /* ------------------------------------------------------------ */
        /* Options                                                       */
        /* ------------------------------------------------------------ */
        var standardizeToggle = UI.toggle("Standardize data", state.standardize, function (v) {
            state.standardize = v;
        });

        var sliderNote = h("p.hint");
        function paintSliderNote() {
            sliderNote.innerHTML = UI.md(
                "You care about: **" + state.threshold + "** % of the variance in your PCA analysis");
        }

        var varianceSlider = UI.slider({
            label: "How much % variance explained do you care about",
            min: 1, max: 100, step: 1, value: state.threshold, suffix: "%",
            onInput: function (v) {
                state.threshold = v;
                paintSliderNote();
                // Streamlit re-ran the script here, which refreshed the
                // component count and the dashed target line. Same effect,
                // without recomputing the eigendecomposition.
                refreshThresholdBits();
            }
        });
        paintSliderNote();

        var runBtn = UI.button("Click to Run", { primary: true, icon: "▶" });

        var options = h("div.card", { style: { marginTop: "1.25rem" } }, [
            h("div.field", {}, [
                standardizeToggle,
                h("p.field__help", {
                    style: { marginTop: "0.5rem" },
                    text: "It is highly recommended to standardize data using this button if your dataset " +
                          "contains columns with different units of measurements"
                })
            ]),
            h("div.field", {}, [
                h("label.field__label", { text: "How much % variance explained do you care about" }),
                varianceSlider,
                sliderNote
            ]),
            UI.caption("Please note this function removes any rows of data that contains infinite or NA values"),
            h("p", { text: "Cool, let's run PCA on this dataset whenever you are ready" }),
            runBtn
        ]);
        root.appendChild(options);

        /* ------------------------------------------------------------ */
        /* Tabs                                                          */
        /* ------------------------------------------------------------ */
        var tabs = UI.tabs([
            { label: "Main PCA Analysis" },
            { label: "All Outputs" }
        ]);
        root.appendChild(tabs);

        var mainPanel = tabs.panels[0];
        var outputsPanel = tabs.panels[1];

        /* Live handles for the bits the slider updates without a re-run. */
        var countLine = null;
        var varianceChart = null;

        function refreshThresholdBits() {
            var analysis = state.analysis;
            if (!analysis) return;

            if (countLine) {
                countLine.innerHTML = UI.md(
                    "Your *desired variance* can be explained with only **" +
                    componentsNeeded(analysis, state.threshold) + "** principal components!");
            }
            if (varianceChart) varianceChart.update(varianceChartOptions(analysis, state.threshold));
        }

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
                UI.toast("Select at least one column before running PCA.", "warn");
                return;
            }

            UI.setBusy(runBtn, true);
            UI.defer(function () {
                try {
                    // raw_df = dataframe[cols].replace([inf,-inf], nan); dropna()
                    var cleaned = ds.frame.select(cols).dropNaInf();

                    state.cleanFrame = cleaned.frame;
                    // Keep the cleaned dataframe: its rows line up one-to-one with
                    // the PCA score rows, which we need for colouring the scatter plot
                    state.fullClean = ds.frame.takeRows(cleaned.frame.index);
                    state.report = {
                        before: cleaned.before,
                        after: cleaned.after,
                        dropped: cleaned.before - cleaned.after
                    };
                    state.analysis = Stats.pca(cleaned.frame, { standardize: state.standardize });
                    Stats.organizer(state.analysis);
                    state.colorCol = "None";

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

        /* A new upload wipes the results, same as a fresh Streamlit session. */
        Store.on("dataset", function () {
            renderMain();
            renderOutputs();
        });

        /* ------------------------------------------------------------ */
        /* Main tab                                                      */
        /* ------------------------------------------------------------ */

        function renderMain() {
            UI.clear(mainPanel);
            countLine = null;
            varianceChart = null;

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

            // ---- Principal Component Analysis ----
            var pcaSection = h("section.section", {}, h("h3", { text: "Principal Component Analysis" }));

            // if PC1 is explaining a lot and data is not standardized, suggest standardizing
            if (analysis.variance_props[0] > 0.95 && analysis.standardize === false) {
                pcaSection.appendChild(UI.callout(
                    "**Note:** It seems that your data may have different units of measurements amongst the " +
                    "columns. Try getting rid of un-suitable columns OR normalize the data", "warn"));
            }

            countLine = h("p");
            countLine.innerHTML = UI.md(
                "Your *desired variance* can be explained with only **" +
                componentsNeeded(analysis, state.threshold) + "** principal components!");
            pcaSection.appendChild(countLine);
            body.appendChild(pcaSection);

            // ---- Variance explained chart ----
            var chartSection = h("section.section", {}, [
                h("h3", { text: "Variance Explained by top Principal Components" })
            ]);
            var chartHost = h("div.chart");
            chartSection.appendChild(chartHost);
            body.appendChild(chartSection);
            varianceChart = Charts.variance(chartHost, varianceChartOptions(analysis, state.threshold));

            // ---- PC1 weight discussion ----
            body.appendChild(pc1Section(analysis));

            // ---- What do your principal components mean? ----
            var meaning = h("section.section", {}, [
                h("h3", { text: "What do your principal components mean?" }),
                h("p", {
                    text: "Each principal component is a theme in your data, not a single column. " +
                          "Here are the strongest themes:"
                })
            ]);
            // Show cards for at most the top 3 PCs, fewer if the dataset is small
            var nCards = Math.min(3, analysis.eigenvalues.length);
            for (var k = 0; k < nCards; k++) {
                meaning.appendChild(Shared.themeCard(
                    "PC" + (k + 1),
                    Stats.describePC(analysis, k),
                    "This pattern explains " + UI.fmt.pct(analysis.variance_props[k], 1) +
                        " of the total variance in your data.",
                    analysis.variance_props[k]
                ));
            }
            body.appendChild(meaning);

            // ---- Scatter ----
            var scatterSection = h("section.section", {}, h("h3", { text: "Your data on the two biggest themes" }));

            // A scatter needs two components; tiny datasets may only have one
            if (analysis.eigenvalues.length < 2) {
                scatterSection.appendChild(h("p", {
                    text: "Your data has fewer than two principal components, so there is nothing to plot here."
                }));
            } else {
                var full = state.fullClean;
                var x = column(analysis.principal_comps, 0);
                var y = column(analysis.principal_comps, 1);

                scatterSection.appendChild(Shared.scatterBlock({
                    x: x, y: y,
                    xTitle: "PC1 score", yTitle: "PC2 score",
                    // Let the user color the points by any column they selected,
                    // including text columns like names or categories
                    options: ["None"].concat(full.columns),
                    initial: state.colorCol,
                    fullClean: full,
                    rowLabels: Array.from(full.index),
                    ariaLabel: "PCA scores",
                    onChange: function (v) { state.colorCol = v; }
                }));
                scatterSection.appendChild(UI.caption(
                    "Each dot is one row of your data. Dots close together are similar across all the " +
                    "variables at once. Clusters and outliers you see here are real structure in your dataset."));
            }
            body.appendChild(scatterSection);

            mainPanel.appendChild(body);
            UI.stagger(body);
        }

        /* The "If you standardized your data..." block. */
        function pc1Section(analysis) {
            var loadings = column(analysis.eigenvectors, 0);
            var shares = loadings.map(function (v) { return v * v; });   // sums to 1 by unit-norm property
            var p = shares.length;
            var baseline = 1.0 / p;

            var topIdx = 0;
            for (var i = 1; i < p; i++) if (shares[i] > shares[topIdx]) topIdx = i;
            var topVar = analysis.columns[topIdx];
            var topShare = shares[topIdx];
            var pc1Pct = analysis.variance_props[0] * 100;

            var sec = h("section.section", {}, [
                // PORT NOTE (typo): the Python heading read "If your standardized
                // your data"; corrected to "If you standardized your data".
                h("h3", {
                    text: "If you standardized your data, this section will help you understand the " +
                          "impact of the variables in your first principal component"
                })
            ]);

            // PORT NOTE (formatting bug): the Python build printed top_share --
            // a proportion between 0 and 1 -- with "{:.2f}%", so a variable
            // holding 45% of PC1 was reported as "0.45%". Multiplied by 100 here.
            sec.appendChild(UI.p(
                "The largest weight in Principal Component 1 (PC1) is held by the variable **" + topVar +
                "**. The column **" + topVar + "** accounts for about **" + (topShare * 100).toFixed(2) +
                "%** of the variance in the first principal component"));

            sec.appendChild(UI.p(
                "If there was a single lever to impact the most in your dataset, it would be **" + topVar + "**"));

            sec.appendChild(UI.p(
                "In simple terms, since PC1 explains for " + pc1Pct.toFixed(2) + "% of the total variance, " +
                topVar + " pulls for " + (topShare * 100).toFixed(2) + "% of the " + pc1Pct.toFixed(2) +
                "% total variance."));

            if (topShare > 2 * baseline) {
                sec.appendChild(UI.p(
                    "PC1 leans heavily on **" + topVar + "**, which carries " + UI.fmt.pct0(topShare) +
                    " of the component (equal contribution would be " + UI.fmt.pct0(baseline) + ")."));
            } else {
                sec.appendChild(UI.p(
                    "PC1 is a balanced blend. **" + topVar + "** contributes the most (" +
                    UI.fmt.pct0(topShare) + "), but no single variable dominates (equal contribution would be " +
                    UI.fmt.pct0(baseline) + ")."));
            }
            return sec;
        }

        /* ------------------------------------------------------------ */
        /* All Outputs tab -- compacted into collapsible sections        */
        /* ------------------------------------------------------------ */

        function renderOutputs() {
            UI.clear(outputsPanel);
            var analysis = state.analysis;

            outputsPanel.appendChild(h("p", { text: "Here are all the outputs of the PCA analysis:" }));

            if (!analysis) {
                outputsPanel.appendChild(UI.callout("Run the PCA analysis first.", "note", "ℹ️"));
                return;
            }

            var usedCols = analysis.columns;
            var nComponents = analysis.eigenvalues.length;
            var pcLabels = [];
            for (var i = 0; i < nComponents; i++) pcLabels.push("PC" + (i + 1));

            var wrap = h("div");

            // Sample Means
            wrap.appendChild(UI.accordion({
                title: "Sample Means",
                meta: usedCols.length + " × 1",
                open: true,
                content: function () {
                    return UI.dataTable({
                        indexName: "Variable",
                        index: usedCols,
                        columns: ["Mean"],
                        rows: usedCols.map(function (_, i) { return [analysis.means[i]]; }),
                        downloadName: "pca_sample_means"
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
                        indexName: "Component",
                        index: pcLabels,
                        columns: ["Eigenvalue", "Variance Explained (%)"],
                        rows: pcLabels.map(function (_, i) {
                            return [analysis.eigenvalues[i], analysis.variance_props[i]];
                        }),
                        // .style.format({'Variance Explained (%)': '{:.2%}'})
                        format: function (v, c) { return c === 1 ? UI.fmt.pct(v) : UI.fmt.num(v); },
                        downloadName: "pca_eigenvalues"
                    });
                }
            }));

            // Covariance Matrix
            wrap.appendChild(UI.accordion({
                title: "Covariance Matrix",
                meta: usedCols.length + " × " + usedCols.length,
                content: function () {
                    return UI.dataTable({
                        indexName: "Variable",
                        index: usedCols,
                        columns: usedCols,
                        rows: analysis.S.map(function (r) { return Array.from(r); }),
                        downloadName: "pca_covariance_matrix"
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
                        columns: pcLabels,
                        rows: analysis.eigenvectors.map(function (r) { return Array.from(r); }),
                        downloadName: "pca_eigenvectors"
                    });
                }
            }));

            // Principal Components (one row per observation -- can be large)
            wrap.appendChild(UI.accordion({
                title: "Principal Components",
                meta: analysis.principal_comps.length + " × " + nComponents,
                content: function () {
                    return UI.dataTable({
                        indexName: "Row",
                        index: Array.from(state.cleanFrame.index),
                        columns: pcLabels,
                        rows: analysis.principal_comps.map(function (r) { return Array.from(r); }),
                        downloadName: "pca_principal_components"
                    });
                }
            }));

            outputsPanel.appendChild(wrap);
            UI.stagger(wrap);
        }

        renderMain();
        renderOutputs();
    }

    /* ---------------------------------------------------------------- */
    /* Helpers                                                           */
    /* ---------------------------------------------------------------- */

    /* Extract column k of a matrix as a plain array. */
    function column(matrix, k) {
        var out = new Float64Array(matrix.length);
        for (var i = 0; i < matrix.length; i++) out[i] = matrix[i][k];
        return out;
    }

    /* The Python loop that counts how many PCs reach the user's target:
           sum = 0; count = 0
           for i in variance_props:
               if sum >= slider/100: break
               else: sum += i; count += 1                                */
    function componentsNeeded(analysis, thresholdPct) {
        var total = 0, count = 0;
        for (var i = 0; i < analysis.variance_props.length; i++) {
            if (total >= thresholdPct / 100) break;
            total += analysis.variance_props[i];
            count += 1;
        }
        return count;
    }

    /* n_show = min(7, len(variance_props)); bars + cumulative + target rule */
    function varianceChartOptions(analysis, thresholdPct) {
        var nShow = Math.min(7, analysis.variance_props.length);
        var labels = [], individual = [], cumulative = [];
        var running = 0;
        for (var i = 0; i < nShow; i++) {
            labels.push("PC" + (i + 1));
            individual.push(analysis.variance_props[i]);
            running += analysis.variance_props[i];
            cumulative.push(running);
        }
        return {
            labels: labels,
            individual: individual,
            cumulative: cumulative,
            threshold: thresholdPct / 100,
            xTitle: "Principal Component",
            yTitle: "Variance Explained",
            ariaLabel: "Variance explained by each principal component"
        };
    }

    return { render: render };
})();
