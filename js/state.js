/* ============================================================================
   state.js
   Our replacement for st.session_state.

   In Streamlit the whole script re-runs on every widget interaction and
   session_state is what survives that. Here nothing re-runs by itself, so this
   module has the simpler job of holding the loaded dataset and the results of
   each analysis while the user moves between pages.

   ONE DELIBERATE DIFFERENCE FROM THE PYTHON BUILD
   -----------------------------------------------
   PCA_page.py and LDA_page.py both wrote their result to
   st.session_state["analysis"]. Because Streamlit shares session_state across
   pages, running PCA and then opening the LDA page handed LDA a PCA result
   and the page crashed on analysis['class_names'] (KeyError). Here each page
   keeps its own slot -- store.pca and store.lda -- so that cannot happen.

   The uploaded FILE is still shared between the two pages, which is what the
   Python build did as well (both file_uploaders used key="Main file"), and it
   is the friendlier behaviour: upload once, analyse twice.
   ========================================================================= */

var Store = (function () {
    "use strict";

    var listeners = {};

    var store = {
        /* {frame, name, size, source} -- source is "upload" or "sample" */
        dataset: null,

        pca: {
            analysis: null,
            report: null,          // {before, after, dropped}
            cleanFrame: null,      // rows that survived cleaning, selected cols
            fullClean: null,       // same rows, ALL original columns
            columns: null,         // the column selection the run used
            standardize: true,     // st.checkbox(value=True)
            threshold: 90,         // st.slider(value=90)
            colorCol: "None"
        },

        lda: {
            analysis: null,
            report: null,
            cleanFrame: null,
            fullClean: null,
            columns: null,
            labelCol: null,        // column NAME chosen as the class label
            standardize: true,
            colorCol: null
        },

        on: function (event, fn) {
            (listeners[event] = listeners[event] || []).push(fn);
        },

        /* Pages subscribe during render(); the router calls this before
           rendering the next page so listeners bound to discarded DOM do not
           pile up (and do not try to update nodes that are gone). */
        resetListeners: function () { listeners = {}; },

        emit: function (event, payload) {
            (listeners[event] || []).forEach(function (fn) { fn(payload); });
        },

        /* A new dataset invalidates both analyses: their column names, row
           counts and score matrices all belong to the previous file. */
        setDataset: function (dataset) {
            store.dataset = dataset;
            ["pca", "lda"].forEach(function (k) {
                store[k].analysis = null;
                store[k].report = null;
                store[k].cleanFrame = null;
                store[k].fullClean = null;
                store[k].columns = dataset ? dataset.frame.columns.slice() : null;
            });
            store.pca.colorCol = "None";
            store.lda.labelCol = null;
            store.lda.colorCol = null;
            store.emit("dataset", dataset);
        },

        clearDataset: function () { store.setDataset(null); }
    };

    return store;
})();
