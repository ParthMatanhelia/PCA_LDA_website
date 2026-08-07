/* ============================================================================
   pages/home.js
   A port of v2_web/pages/home_page.py. The three sentences from the Python
   page are kept word for word; the cards below them are navigation, not new
   content -- they go to the same two pages the sidebar does.
   ========================================================================= */

var HomePage = (function () {
    "use strict";

    var h = UI.h;

    function render(root) {
        var hero = h("header", {}, [
            h("p.hero__eyebrow", { text: "SCRiMP 2026" }),
            h("h1", { text: "PCA & LDA Analysis" }),
            h("p", {
                text: "This website will help you perform PCA and LDA analysis on your dataset. " +
                      "You can upload your dataset in the PCA Analysis or LDA Analysis pages."
            }),
            h("p", {
                text: "We also help you understand the output of PCA and LDA analysis by providing " +
                      "a detailed explanation of the results."
            }),
            h("p", {
                text: "Use the sidebar on the left to navigate between the PCA and LDA analysis pages."
            })
        ]);
        root.appendChild(hero);

        root.appendChild(h("div.cardgrid", { style: { marginTop: "2rem" } }, [
            h("a.linkcard", { href: "#/pca" }, [
                h("div.linkcard__icon", { text: "📊", "aria-hidden": "true" }),
                h("h2.linkcard__title", { text: "PCA Analysis" }),
                h("p.linkcard__body", {
                    text: "Find the directions your data varies in most. Best when you want to compress " +
                          "many columns into a few themes, or spot clusters and outliers."
                }),
                h("div.linkcard__go", { text: "Open PCA" })
            ]),
            h("a.linkcard", { href: "#/lda" }, [
                h("div.linkcard__icon", { text: "📈", "aria-hidden": "true" }),
                h("h2.linkcard__title", { text: "LDA Analysis" }),
                h("p.linkcard__body", {
                    text: "Find the directions that best separate groups you already know about. " +
                          "Needs one column holding the class labels."
                }),
                h("div.linkcard__go", { text: "Open LDA" })
            ])
        ]));

        root.appendChild(h("section.section", {}, [
            h("h3", { text: "How it works" }),
            h("ol.steps", {}, [
                h("li", { text: "Upload a CSV or XLSX file — or press the sample dataset button to try it with iris data." }),
                h("li", { text: "Pick the columns you want included. Text columns are ignored by the maths but still decide which rows get dropped." }),
                h("li", { text: "Choose whether to standardize, then press Click to Run." }),
                h("li", { text: "Read the Main tab for the explanation, or open All Outputs for every matrix behind it." })
            ])
        ]));

        root.appendChild(h("div.panel", { style: { marginTop: "2rem" } }, [
            h("h3", { text: "Your data never leaves your computer" }),
            h("p", {
                style: { marginBottom: 0 },
                text: "Every calculation on this site — reading your file, the covariance matrix, the " +
                      "eigenvectors, the charts — runs inside your browser. Nothing is uploaded to a " +
                      "server, and the page works with your network disconnected."
            })
        ]));

        UI.stagger(root);
    }

    return { render: render };
})();
