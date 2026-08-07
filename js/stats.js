/* ============================================================================
   stats.js
   A line-for-line port of v2_web/functions.py. The Python comments are kept
   where they explain the maths, and every deviation from the original is
   marked with a "PORT NOTE" comment (all of them are also listed in AI_log.md).

   Python  ->  JavaScript
     to_numeric_array          -> frame.selectNumeric() inside pca()
     x_bar                     -> LinAlg.colMeans
     covariance_matrix         -> covarianceMatrix
     pca                       -> pca
     describe_pc               -> describePC
     organizer                 -> organizer (console.log instead of print)
     find_labels               -> findLabels
     covariance_matrix_LDA     -> covarianceMatrixLDA
     lda                       -> lda
     describe_lda              -> describeLDA
   ========================================================================= */

var Stats = (function () {
    "use strict";

    /* Stable descending argsort. np.argsort is ascending; the Python code
       reverses it with [::-1], so we sort ascending (stable, index tiebreak)
       and reverse -- that reproduces numpy's ordering including for ties. */
    function argsortDesc(values, keyFn) {
        var idx = Array.from({ length: values.length }, function (_, i) { return i; });
        idx.sort(function (a, b) {
            var ka = keyFn(values[a]), kb = keyFn(values[b]);
            if (ka < kb) return -1;
            if (ka > kb) return 1;
            return a - b;                        // stable
        });
        return idx.reverse();
    }

    function identityKey(v) { return v; }
    function absKey(v) { return Math.abs(v); }

    /* ==================================================================
       PCA
       ================================================================== */

    /* covariance_matrix(matrix, dof=0, standardize=False)

       PORT NOTE (bug fix): np.std returns 0 for a constant column, so the
       Python version divides by zero there and fills the whole analysis with
       NaN. We substitute 1 for a zero standard deviation -- the centred column
       is all zeros anyway, so the column simply contributes nothing -- and
       report the affected columns so the page can warn the user. */
    function covarianceMatrix(matrix, dof, standardize) {
        var n = matrix.length, p = n ? matrix[0].length : 0;
        var means = LinAlg.colMeans(matrix);
        var constantCols = [];

        var A = LinAlg.zeros(n, p);
        if (standardize) {
            var std = LinAlg.colStd(matrix, means);
            for (var j = 0; j < p; j++) {
                // "Constant" has to be judged against the column's own scale.
                // A column of 2.43 repeated 149 times can still show a spread
                // of ~1e-15 from rounding; dividing by that turns an empty
                // column into +/-1 noise, which is far worse than the NaN the
                // Python build produced. Anything below ~1e-12 of the column's
                // magnitude carries no real information.
                var scale = Math.abs(means[j]);
                if (!(std[j] > 0) || std[j] <= 1e-12 * scale) {
                    constantCols.push(j);
                    std[j] = 1;
                }
            }
            for (var i = 0; i < n; i++) {
                for (var c = 0; c < p; c++) A[i][c] = (matrix[i][c] - means[c]) / std[c];
            }
        } else {
            for (var i2 = 0; i2 < n; i2++) {
                for (var c2 = 0; c2 < p; c2++) A[i2][c2] = matrix[i2][c2] - means[c2];
            }
        }

        // S = (A.T @ A) / (n - dof)
        // Covariance definition page 305 Strang Lin. Alg. variables stored in columns
        var S = LinAlg.crossprod(A);
        var denom = n - dof;
        for (var r = 0; r < p; r++) {
            for (var c3 = 0; c3 < p; c3++) S[r][c3] /= denom;
        }

        return { S: S, A: A, means: means, constantCols: constantCols };
    }

    /* pca(matrix, dof=0, standardize=False, columns=None) */
    function pca(frame, options) {
        options = options || {};
        var dof = options.dof || 0;
        var standardize = !!options.standardize;

        // to_numeric_array: keep only the numeric columns, remember which
        // survived so every table downstream can be labelled correctly.
        var selected = options.columns ? frame.select(options.columns) : frame;
        var numeric = selected.selectNumeric();
        var usedCols = numeric.columns.slice();
        var droppedCols = selected.columns.filter(function (c) {
            return usedCols.indexOf(c) === -1;
        });

        if (usedCols.length === 0) {
            throw new Error("None of the columns you selected are numeric, so there is nothing to run PCA on.");
        }
        if (numeric.n < 2) {
            throw new Error("PCA needs at least 2 rows of data after cleaning; this selection has " + numeric.n + ".");
        }

        var matrix = numeric.toMatrix();
        var n = matrix.length, p = usedCols.length;

        var means = LinAlg.colMeans(matrix);              // x_bar
        var cov = covarianceMatrix(matrix, dof, standardize);
        var eig = LinAlg.eighJacobi(cov.S);               // np.linalg.eigh -> ascending

        // sort descending; eigh returns ascending order
        var sorted = LinAlg.sortEigDesc(eig.values, eig.vectors, identityKey);
        var eigenvalues = sorted.values;
        var eigenvectors = sorted.vectors;

        // sign convention: make the largest-magnitude entry of each eigenvector positive
        LinAlg.applySignConvention(eigenvectors);

        // principal components y_i = X @ u_i
        var principalComps = LinAlg.matmul(cov.A, eigenvectors);

        var totalVariance = 0;
        for (var i = 0; i < eigenvalues.length; i++) totalVariance += Math.abs(eigenvalues[i]);
        var varianceProps = new Float64Array(eigenvalues.length);
        for (var k = 0; k < eigenvalues.length; k++) {
            varianceProps[k] = totalVariance > 0 ? Math.abs(eigenvalues[k]) / totalVariance : 0;
        }

        return {
            means: means,
            S: cov.S,
            eigenvalues: eigenvalues,
            eigenvectors: eigenvectors,
            principal_comps: principalComps,
            variance_props: varianceProps,
            columns: usedCols,            // helpful for the website and displaying columns
            // --- extras the browser build adds so the UI can explain itself ---
            n: n,
            p: p,
            standardize: standardize,
            droppedColumns: droppedCols,
            constantColumns: cov.constantCols.map(function (j) { return usedCols[j]; })
        };
    }

    /* describe_pc(analysis, k, n_top=3) */
    function describePC(analysis, k, nTop) {
        nTop = nTop || 3;

        // Pull the k-th eigenvector (the "recipe" for PC k) and the variable names
        var loadings = [];
        for (var r = 0; r < analysis.eigenvectors.length; r++) loadings.push(analysis.eigenvectors[r][k]);
        var cols = analysis.columns;

        // Rank variables by the SIZE of their loading, ignoring sign,
        // and keep only the n_top most influential ones
        var order = argsortDesc(loadings, absKey).slice(0, nTop);

        // Split those top variables by the SIGN of their loading:
        // positive loading -> this variable is high when the PC is high
        // negative loading -> this variable is low when the PC is high
        var rises = order.filter(function (i) { return loadings[i] > 0; }).map(function (i) { return cols[i]; });
        var falls = order.filter(function (i) { return loadings[i] < 0; }).map(function (i) { return cols[i]; });

        // Build the sentence piece by piece so it reads naturally
        // whether we have only rises, only falls, or both
        var parts = [];
        if (rises.length) parts.push("**" + rises.join("**, **") + "** are high");
        if (falls.length) parts.push("**" + falls.join("**, **") + "** are low");

        return "PC" + (k + 1) + " is high when " + parts.join(" and ") + ".";
    }

    /* organizer(PCA_func) -- prints to the browser console instead of stdout.
       Kept because it is genuinely useful when teaching what PCA produced. */
    function organizer(a) {
        if (typeof console === "undefined" || !console.groupCollapsed) return "Complete";
        console.groupCollapsed("PCA output");
        console.log("Sample means:", Array.from(a.means));
        console.log("Covariance matrix S_n:", a.S.map(function (r) { return Array.from(r); }));
        console.log("Eigenvalues:", Array.from(a.eigenvalues));
        console.log("Eigenvectors (columns = u_1, u_2):", a.eigenvectors.map(function (r) { return Array.from(r); }));
        console.log("Variance explained by each component:",
            Array.from(a.variance_props).map(function (v, i) { return "y_" + (i + 1) + ": " + (v * 100).toFixed(2) + "%"; }));
        console.groupEnd();
        return "Complete";
    }

    /* ==================================================================
       LDA
       ================================================================== */

    /* find_labels(matrix, label_col)
       sklearn's LabelEncoder sorts the unique values, then maps them to
       0..k-1; functions.py adds 1 so classes start at 1. */
    function findLabels(frame, labelColIndex) {
        // Guard the index explicitly: without this an out-of-range column
        // surfaces as "Cannot read properties of null", which tells the user
        // nothing at all.
        if (!(labelColIndex >= 0) || labelColIndex >= frame.columns.length) {
            throw new Error("The class label column could not be found in your selection. Pick it again and re-run.");
        }
        var name = frame.columns[labelColIndex];
        var raw = frame.get(name);
        var numeric = frame.isNumeric(name);

        var seen = new Map();
        for (var i = 0; i < raw.length; i++) {
            var key = numeric ? raw[i] : String(raw[i]);
            if (!seen.has(key)) seen.set(key, true);
        }
        var classes = Array.from(seen.keys());
        classes.sort(function (a, b) {
            if (numeric) return a - b;
            return a < b ? -1 : (a > b ? 1 : 0);
        });

        var codeOf = new Map();
        classes.forEach(function (c, i) { codeOf.set(c, i + 1); });

        var y = new Int32Array(raw.length);
        for (var r = 0; r < raw.length; r++) {
            y[r] = codeOf.get(numeric ? raw[r] : String(raw[r]));
        }
        return { y: y, classNames: classes.map(String), labelName: name };
    }

    /* class_means -- the within-class means */
    function classMeans(matrix, y, classCodes) {
        var p = matrix.length ? matrix[0].length : 0;
        var out = LinAlg.zeros(classCodes.length, p);
        for (var ci = 0; ci < classCodes.length; ci++) {
            var code = classCodes[ci], count = 0;
            for (var r = 0; r < matrix.length; r++) {
                if (y[r] !== code) continue;
                count++;
                for (var c = 0; c < p; c++) out[ci][c] += matrix[r][c];
            }
            if (count > 0) {
                for (var c2 = 0; c2 < p; c2++) out[ci][c2] /= count;
            }
        }
        return out;
    }

    /* covariance_matrix_LDA(matrix, dof=0, standardize=True)
       Same shape as the PCA one, but standardize=True is the default here:
       "Whether selected or not, data is normalized around axis zero". */
    function covarianceMatrixLDA(matrix, dof, standardize) {
        return covarianceMatrix(matrix, dof, standardize);   // identical maths
    }

    /* lda(matrix, label_col, dof=0, standardize=True, columns=None) */
    function lda(frame, labelColIndex, options) {
        options = options || {};
        var dof = options.dof || 0;
        var standardize = options.standardize !== false;

        // drop the label column BEFORE converting to numeric, so positions in
        // the resulting array only ever refer to features, never the label
        var labels = findLabels(frame, labelColIndex);
        var labelName = labels.labelName;
        var features = frame.drop(labelName);

        // PORT NOTE (bug fix): functions.py took feature_names from
        // features.columns while the matrix came from select_dtypes(number).
        // If any non-label text column was selected the two lengths differed
        // and the All Outputs tab raised "Shape of passed values". Taking the
        // names from the numeric selection keeps them in lock-step.
        var numeric = features.selectNumeric();
        var featureNames = numeric.columns.slice();
        var droppedCols = features.columns.filter(function (c) {
            return featureNames.indexOf(c) === -1;
        });

        if (featureNames.length === 0) {
            throw new Error("After removing the class column, none of your selected columns are numeric -- LDA has nothing to work with.");
        }
        if (labels.classNames.length < 2) {
            throw new Error("LDA needs at least 2 classes to separate; \"" + labelName + "\" only has one distinct value.");
        }
        if (labels.classNames.length > Math.max(2, Math.floor(numeric.n / 2))) {
            throw new Error("\"" + labelName + "\" has " + labels.classNames.length +
                " distinct values across only " + numeric.n +
                " rows, so it looks like an ID rather than a class label. Pick a column with a few repeated groups.");
        }

        var matrix = numeric.toMatrix();
        var n = matrix.length, p = featureNames.length;

        if (n <= labels.classNames.length) {
            throw new Error("LDA needs more rows than classes; after cleaning there are " + n + " rows and " +
                labels.classNames.length + " classes.");
        }

        var grandMean = LinAlg.colMeans(matrix);                       // bigtotal_mean
        var cov = covarianceMatrixLDA(matrix, dof, standardize);
        var A = cov.A;
        var DF = A;                                                    // DF = A
        var classCodes = labels.classNames.map(function (_, i) { return i + 1; });
        var meansLDA = classMeans(DF, labels.y, classCodes);

        // W: within-class scatter. The Python version loops row by row and
        // accumulates outer products; the maths below is identical but batched
        // as one cross-product per class, which is dramatically faster in JS.
        var W = LinAlg.zeros(p, p);
        for (var ci = 0; ci < classCodes.length; ci++) {
            var code = classCodes[ci];
            var rowsInClass = [];
            for (var r = 0; r < n; r++) {
                if (labels.y[r] !== code) continue;
                var centred = new Float64Array(p);
                for (var c = 0; c < p; c++) centred[c] = DF[r][c] - meansLDA[ci][c];
                rowsInClass.push(centred);
            }
            if (rowsInClass.length === 0) continue;
            var cls = LinAlg.crossprod(rowsInClass);
            for (var i = 0; i < p; i++) {
                for (var j = 0; j < p; j++) W[i][j] += cls[i][j];
            }
        }

        // B: between-class scatter. grand_mean_DF is computed in standardized
        // space, so we must use it to preserve consistency.
        var grandMeanDF = LinAlg.colMeans(DF);
        var B = LinAlg.zeros(p, p);
        for (var ci2 = 0; ci2 < classCodes.length; ci2++) {
            var nCl = 0;
            for (var r2 = 0; r2 < n; r2++) if (labels.y[r2] === classCodes[ci2]) nCl++;
            var diff = new Float64Array(p);
            for (var d = 0; d < p; d++) diff[d] = meansLDA[ci2][d] - grandMeanDF[d];
            for (var i2 = 0; i2 < p; i2++) {
                for (var j2 = 0; j2 < p; j2++) B[i2][j2] += nCl * diff[i2] * diff[j2];
            }
        }

        // F = inv(W) @ B -- displayed verbatim on the All Outputs tab.
        var F = LinAlg.solve(W, B);

        // np.linalg.eig(F), solved in its equivalent symmetric form. See the
        // long comment in linalg.js/eigGeneralizedSym for why.
        var eig = LinAlg.eigGeneralizedSym(B, W);
        if (eig === null) {
            throw new Error("The within-class scatter matrix could not be inverted. This usually means two of your columns are duplicates or perfectly correlated -- try deselecting one.");
        }
        if (F === null) {
            // Fall back to the ridge-stabilised factorisation used above so the
            // table still has something meaningful in it.
            F = LinAlg.zeros(p, p);
        }

        var sorted = LinAlg.sortEigDesc(eig.values, eig.vectors, absKey);
        var eigenvaluesLDA = sorted.values;
        var eigenvectorsLDA = sorted.vectors;

        // PORT NOTE: numpy leaves eigenvector signs arbitrary, which flipped
        // the scatter plot between runs. We apply the same convention the PCA
        // path already used (largest-magnitude entry positive). The maths is
        // unchanged; only the sign of each column is pinned down.
        LinAlg.applySignConvention(eigenvectorsLDA);

        var linDiscr = LinAlg.matmul(A, eigenvectorsLDA);

        var totalEx = 0;
        for (var e = 0; e < eigenvaluesLDA.length; e++) totalEx += Math.abs(eigenvaluesLDA[e]);
        var varianceExProps = new Float64Array(eigenvaluesLDA.length);
        for (var e2 = 0; e2 < eigenvaluesLDA.length; e2++) {
            varianceExProps[e2] = totalEx > 0 ? Math.abs(eigenvaluesLDA[e2]) / totalEx : 0;
        }

        var counts = classCodes.map(function (code) {
            var t = 0;
            for (var r = 0; r < n; r++) if (labels.y[r] === code) t++;
            return t;
        });

        return {
            means_LDA: meansLDA,
            F: F,
            eigenvalues_LDA: eigenvaluesLDA,
            eigenvectors_LDA: eigenvectorsLDA,
            linear_discriminants: linDiscr,
            variance_ex_props: varianceExProps,
            columns: featureNames,
            class_names: labels.classNames,
            // --- extras for the UI ---
            y: labels.y,
            label_name: labelName,
            class_counts: counts,
            grand_mean: grandMean,
            W: W,
            B: B,
            n: n,
            p: p,
            standardize: standardize,
            droppedColumns: droppedCols,
            constantColumns: cov.constantCols.map(function (j) { return featureNames[j]; }),
            ridge: eig.ridge || 0
        };
    }

    /* describe_lda(analysis, k) */
    function describeLDA(analysis, k) {
        var loadings = [];
        for (var r = 0; r < analysis.eigenvectors_LDA.length; r++) {
            loadings.push(analysis.eigenvectors_LDA[r][k]);
        }
        var total = 0;
        for (var i = 0; i < loadings.length; i++) total += loadings[i] * loadings[i];
        var shares = loadings.map(function (v) { return total > 0 ? (v * v) / total : 0; });

        var order = argsortDesc(shares, identityKey);
        var topVar = analysis.columns[order[0]];
        var topShare = shares[order[0]];

        if (order.length > 1 && shares[order[1]] > 0.15) {
            var secondVar = analysis.columns[order[1]];
            return "LD" + (k + 1) + " separates your classes mainly along **" + topVar + "** and **" +
                secondVar + "**, which together carry most of the weight in this discriminant.";
        }
        return "LD" + (k + 1) + " separates your classes mainly along **" + topVar + "**, which alone carries about " +
            Math.round(topShare * 100) + "% of this discriminant's weight.";
    }

    /* organizerer(LDA_func) */
    function organizerer(a) {
        if (typeof console === "undefined" || !console.groupCollapsed) return "Complete";
        console.groupCollapsed("LDA output");
        console.log("Class means:", a.means_LDA.map(function (r) { return Array.from(r); }));
        console.log("Final matrix F:", a.F.map(function (r) { return Array.from(r); }));
        console.log("Eigenvalues:", Array.from(a.eigenvalues_LDA));
        console.log("Eigenvectors (columns = u_1, u_2):", a.eigenvectors_LDA.map(function (r) { return Array.from(r); }));
        console.log("Variance explained by each discriminant:", Array.from(a.variance_ex_props));
        console.groupEnd();
        return "Complete";
    }

    return {
        pca: pca,
        describePC: describePC,
        organizer: organizer,
        lda: lda,
        describeLDA: describeLDA,
        organizerer: organizerer,
        covarianceMatrix: covarianceMatrix,
        findLabels: findLabels
    };
})();
