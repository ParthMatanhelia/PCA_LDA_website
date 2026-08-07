/* ============================================================================
   linalg.js
   The linear-algebra layer. In the Streamlit build this was NumPy; in the
   browser we have to supply it ourselves, so everything numpy did for us in
   functions.py has a hand-written equivalent here:

       np.mean / np.std          -> colMeans / colStd
       A.T @ A                   -> matmulTN
       np.linalg.eigh            -> eighJacobi        (symmetric matrices)
       np.linalg.inv             -> inverse / solve   (LU, partial pivoting)
       np.linalg.eig on W^-1 B   -> eigGeneralizedSym (see the long note below)

   Matrices are plain arrays of Float64Array rows: mat[i][j] = row i, col j.
   That keeps indexing readable while still using typed arrays for speed.
   ========================================================================= */

var LinAlg = (function () {
    "use strict";

    /* ---------------------------------------------------------------- */
    /* Construction helpers                                              */
    /* ---------------------------------------------------------------- */

    function zeros(n, m) {
        var out = new Array(n);
        for (var i = 0; i < n; i++) out[i] = new Float64Array(m);
        return out;
    }

    function identity(n) {
        var out = zeros(n, n);
        for (var i = 0; i < n; i++) out[i][i] = 1;
        return out;
    }

    function clone(A) {
        var out = new Array(A.length);
        for (var i = 0; i < A.length; i++) out[i] = Float64Array.from(A[i]);
        return out;
    }

    function transpose(A) {
        var n = A.length, m = n ? A[0].length : 0;
        var out = zeros(m, n);
        for (var i = 0; i < n; i++) {
            for (var j = 0; j < m; j++) out[j][i] = A[i][j];
        }
        return out;
    }

    /* ---------------------------------------------------------------- */
    /* Products                                                          */
    /* ---------------------------------------------------------------- */

    /* C = A @ B  (n x k) @ (k x m). Loop order i-k-j keeps the inner loop
       walking B row-wise, which is what typed arrays like. */
    function matmul(A, B) {
        var n = A.length, k = B.length, m = k ? B[0].length : 0;
        var C = zeros(n, m);
        for (var i = 0; i < n; i++) {
            var Ai = A[i], Ci = C[i];
            for (var p = 0; p < k; p++) {
                var a = Ai[p];
                if (a === 0) continue;
                var Bp = B[p];
                for (var j = 0; j < m; j++) Ci[j] += a * Bp[j];
            }
        }
        return C;
    }

    /* S = A.T @ A for an (n x p) A -- the shape covariance_matrix() needs.
       Only the upper triangle is accumulated, then mirrored, which both
       halves the work and guarantees the result is exactly symmetric
       (important: eighJacobi assumes symmetry). */
    function crossprod(A) {
        var n = A.length, p = n ? A[0].length : 0;
        var S = zeros(p, p);
        for (var i = 0; i < n; i++) {
            var Ai = A[i];
            for (var j = 0; j < p; j++) {
                var a = Ai[j];
                if (a === 0) continue;
                var Sj = S[j];
                for (var k = j; k < p; k++) Sj[k] += a * Ai[k];
            }
        }
        for (var r = 0; r < p; r++) {
            for (var c = r + 1; c < p; c++) S[c][r] = S[r][c];
        }
        return S;
    }

    /* ---------------------------------------------------------------- */
    /* Column statistics                                                 */
    /* ---------------------------------------------------------------- */

    /* Column means, with Neumaier compensated summation.
       This is not fussiness: numpy sums pairwise, so np.mean of 149 copies of
       2.43 comes back as exactly 2.43 and np.std is exactly 0. A naive left-to-
       right sum lands 5e-15 away, which makes a CONSTANT column look like it
       has a tiny non-zero spread -- and standardising then divides ~1e-15 by
       ~1e-15 and turns a column carrying no information into +/-1 noise that
       pollutes the whole covariance matrix. Compensating the sum removes the
       problem at its source; stats.js also applies a scale-relative test as a
       second line of defence. */
    function compensatedColSums(A, offsets) {
        var n = A.length, p = n ? A[0].length : 0;
        var sum = new Float64Array(p);
        var comp = new Float64Array(p);         // running correction term
        for (var i = 0; i < n; i++) {
            var Ai = A[i];
            for (var j = 0; j < p; j++) {
                var v = offsets ? Ai[j] - offsets[j] : Ai[j];
                var t = sum[j] + v;
                // Neumaier: track the bits lost, whichever operand is larger
                if (Math.abs(sum[j]) >= Math.abs(v)) comp[j] += (sum[j] - t) + v;
                else comp[j] += (v - t) + sum[j];
                sum[j] = t;
            }
        }
        for (var k = 0; k < p; k++) sum[k] += comp[k];
        return sum;
    }

    function colMeans(A) {
        var n = A.length;
        var out = compensatedColSums(A, null);
        for (var j = 0; j < out.length; j++) out[j] /= n;
        return out;
    }

    /* np.std defaults to ddof = 0 (population standard deviation), so that
       is what we reproduce here -- not the sample standard deviation. */
    function colStd(A, means) {
        var n = A.length, p = n ? A[0].length : 0;
        var sq = new Float64Array(p);
        var comp = new Float64Array(p);
        for (var i = 0; i < n; i++) {
            var Ai = A[i];
            for (var j = 0; j < p; j++) {
                var d = Ai[j] - means[j];
                var v = d * d;
                var t = sq[j] + v;
                if (sq[j] >= v) comp[j] += (sq[j] - t) + v;
                else comp[j] += (v - t) + sq[j];
                sq[j] = t;
            }
        }
        var out = new Float64Array(p);
        for (var k = 0; k < p; k++) out[k] = Math.sqrt(Math.max(0, (sq[k] + comp[k]) / n));
        return out;
    }

    function frobenius(A) {
        var s = 0;
        for (var i = 0; i < A.length; i++) {
            for (var j = 0; j < A[i].length; j++) s += A[i][j] * A[i][j];
        }
        return Math.sqrt(s);
    }

    /* ---------------------------------------------------------------- */
    /* Symmetric eigendecomposition -- our np.linalg.eigh                */
    /*                                                                   */
    /* Cyclic Jacobi rotations. Chosen over a QR/tridiagonal method       */
    /* because it is short, has no pathological cases for the small       */
    /* p x p covariance matrices we feed it, and is famously accurate     */
    /* for the small eigenvalues (which matter: variance_props divides    */
    /* by their sum).                                                     */
    /*                                                                   */
    /* Returns eigenvalues ASCENDING, matching numpy.linalg.eigh, with    */
    /* eigenvectors as COLUMNS of `vectors`.                              */
    /* ---------------------------------------------------------------- */

    function eighJacobi(Sin, opts) {
        opts = opts || {};
        var maxSweeps = opts.maxSweeps || 100;
        var n = Sin.length;
        var A = clone(Sin);
        var V = identity(n);

        if (n === 1) {
            return { values: Float64Array.from([A[0][0]]), vectors: V };
        }

        // Scale-relative convergence target: stop when the off-diagonal
        // mass is negligible compared with the matrix as a whole.
        var scale = frobenius(A);
        var tol = (scale > 0 ? scale : 1) * 1e-14;

        for (var sweep = 0; sweep < maxSweeps; sweep++) {
            var off = 0;
            for (var i0 = 0; i0 < n - 1; i0++) {
                for (var j0 = i0 + 1; j0 < n; j0++) off += A[i0][j0] * A[i0][j0];
            }
            off = Math.sqrt(2 * off);
            if (off <= tol) break;

            for (var p = 0; p < n - 1; p++) {
                for (var q = p + 1; q < n; q++) {
                    var apq = A[p][q];
                    if (Math.abs(apq) <= tol * 1e-2) continue;

                    // Classic Numerical Recipes rotation coefficients.
                    var theta = (A[q][q] - A[p][p]) / (2 * apq);
                    var t;
                    if (!isFinite(theta)) {
                        t = 0;
                    } else {
                        var denom = Math.abs(theta) + Math.sqrt(theta * theta + 1);
                        t = (theta >= 0 ? 1 : -1) / denom;
                    }
                    var c = 1 / Math.sqrt(t * t + 1);
                    var s = t * c;
                    var tau = s / (1 + c);

                    A[p][p] -= t * apq;
                    A[q][q] += t * apq;
                    A[p][q] = A[q][p] = 0;

                    for (var r = 0; r < n; r++) {
                        if (r === p || r === q) continue;
                        var arp = A[r][p], arq = A[r][q];
                        A[r][p] = A[p][r] = arp - s * (arq + tau * arp);
                        A[r][q] = A[q][r] = arq + s * (arp - tau * arq);
                    }
                    for (var v = 0; v < n; v++) {
                        var vp = V[v][p], vq = V[v][q];
                        V[v][p] = vp - s * (vq + tau * vp);
                        V[v][q] = vq + s * (vp - tau * vq);
                    }
                }
            }
        }

        var vals = new Float64Array(n);
        for (var d = 0; d < n; d++) vals[d] = A[d][d];

        // numpy.linalg.eigh hands back ascending eigenvalues; match it so the
        // ported code in stats.js can keep the same argsort(...)[::-1] logic.
        var order = Array.from({ length: n }, function (_, i) { return i; })
            .sort(function (a, b) { return vals[a] - vals[b]; });

        return reorder(vals, V, order);
    }

    /* Build {values, vectors} in a given column order. */
    function reorder(vals, V, order) {
        var n = order.length;
        var outVals = new Float64Array(n);
        var outVecs = zeros(V.length, n);
        for (var k = 0; k < n; k++) {
            outVals[k] = vals[order[k]];
            for (var r = 0; r < V.length; r++) outVecs[r][k] = V[r][order[k]];
        }
        return { values: outVals, vectors: outVecs };
    }

    /* ---------------------------------------------------------------- */
    /* Cholesky + triangular solves                                      */
    /* ---------------------------------------------------------------- */

    /* A = L L.T for symmetric positive-definite A. Returns null when A is
       not positive definite (the caller decides what to do about it). */
    function cholesky(A) {
        var n = A.length;
        var L = zeros(n, n);
        for (var i = 0; i < n; i++) {
            for (var j = 0; j <= i; j++) {
                var sum = A[i][j];
                for (var k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
                if (i === j) {
                    if (!(sum > 0) || !isFinite(sum)) return null;
                    L[i][j] = Math.sqrt(sum);
                } else {
                    L[i][j] = sum / L[j][j];
                }
            }
        }
        return L;
    }

    /* Solve L X = B for lower-triangular L (forward substitution). */
    function forwardSolveMat(L, B) {
        var n = L.length, m = B[0].length;
        var X = zeros(n, m);
        for (var i = 0; i < n; i++) {
            for (var c = 0; c < m; c++) {
                var sum = B[i][c];
                for (var k = 0; k < i; k++) sum -= L[i][k] * X[k][c];
                X[i][c] = sum / L[i][i];
            }
        }
        return X;
    }

    /* Solve L.T X = B for lower-triangular L (back substitution). */
    function backSolveTransposeMat(L, B) {
        var n = L.length, m = B[0].length;
        var X = zeros(n, m);
        for (var i = n - 1; i >= 0; i--) {
            for (var c = 0; c < m; c++) {
                var sum = B[i][c];
                for (var k = i + 1; k < n; k++) sum -= L[k][i] * X[k][c];
                X[i][c] = sum / L[i][i];
            }
        }
        return X;
    }

    /* ---------------------------------------------------------------- */
    /* General solve / inverse -- our np.linalg.inv                      */
    /* LU with partial pivoting. Used for F = W^-1 B, which the           */
    /* All Outputs tab displays verbatim.                                 */
    /* ---------------------------------------------------------------- */

    function solve(A, B) {
        var n = A.length, m = B[0].length;
        var M = clone(A);
        var X = clone(B);

        for (var col = 0; col < n; col++) {
            // Partial pivot: largest magnitude entry in this column.
            var piv = col, best = Math.abs(M[col][col]);
            for (var r = col + 1; r < n; r++) {
                var v = Math.abs(M[r][col]);
                if (v > best) { best = v; piv = r; }
            }
            if (best === 0 || !isFinite(best)) return null;   // singular
            if (piv !== col) {
                var tmp = M[piv]; M[piv] = M[col]; M[col] = tmp;
                var tmp2 = X[piv]; X[piv] = X[col]; X[col] = tmp2;
            }
            var pivotVal = M[col][col];
            for (var r2 = col + 1; r2 < n; r2++) {
                var f = M[r2][col] / pivotVal;
                if (f === 0) continue;
                for (var c2 = col; c2 < n; c2++) M[r2][c2] -= f * M[col][c2];
                for (var c3 = 0; c3 < m; c3++) X[r2][c3] -= f * X[col][c3];
            }
        }
        // Back substitution.
        for (var i = n - 1; i >= 0; i--) {
            for (var c4 = 0; c4 < m; c4++) {
                var sum = X[i][c4];
                for (var k = i + 1; k < n; k++) sum -= M[i][k] * X[k][c4];
                X[i][c4] = sum / M[i][i];
            }
        }
        return X;
    }

    function inverse(A) {
        return solve(A, identity(A.length));
    }

    /* ---------------------------------------------------------------- */
    /* Generalised symmetric eigenproblem -- our np.linalg.eig(W^-1 B)   */
    /*                                                                   */
    /* functions.py builds F = W^-1 B and calls np.linalg.eig on it.      */
    /* F is not symmetric, so numpy runs a general (LAPACK dgeev)         */
    /* solver and can return complex eigenpairs -- which is exactly why   */
    /* the Python code has to mop up afterwards with np.real_if_close.    */
    /*                                                                   */
    /* We solve the mathematically identical problem in its symmetric     */
    /* form instead:                                                      */
    /*                                                                   */
    /*     W^-1 B v = lambda v   <=>   B v = lambda W v                   */
    /*     W = L L.T  (Cholesky, W is symmetric positive definite)        */
    /*     C = L^-1 B L^-T       (symmetric!)                             */
    /*     C z = lambda z ,  v = L^-T z                                   */
    /*                                                                   */
    /* Same eigenvalues, same eigenvectors (up to sign/scale), but they    */
    /* are guaranteed real -- no imaginary residue to discard -- and the  */
    /* Jacobi solver above is more accurate on it than a hand-rolled      */
    /* general QR iteration would be. Eigenvectors are normalised to unit */
    /* length to match numpy's convention.                                */
    /* ---------------------------------------------------------------- */

    function eigGeneralizedSym(B, W) {
        var p = W.length;
        var L = cholesky(W);
        var ridgeUsed = 0;

        // W can be singular when features are collinear or when there are
        // fewer rows than features. numpy would raise LinAlgError on inv(W);
        // we nudge the diagonal instead and tell the caller, so the user
        // gets a usable answer plus a warning rather than a dead page.
        if (L === null) {
            var tr = 0;
            for (var d = 0; d < p; d++) tr += W[d][d];
            var base = (tr > 0 ? tr / p : 1);
            var eps = 1e-10;
            while (L === null && eps <= 1e-2) {
                var Wr = clone(W);
                for (var d2 = 0; d2 < p; d2++) Wr[d2][d2] += eps * base;
                L = cholesky(Wr);
                if (L !== null) ridgeUsed = eps;
                eps *= 10;
            }
            if (L === null) return null;
        }

        // C = L^-1 B L^-T, computed with two triangular solves.
        var M = forwardSolveMat(L, B);                 // M   = L^-1 B
        var Ct = forwardSolveMat(L, transpose(M));     // C.T = L^-1 M.T
        var C = transpose(Ct);
        // Kill any asymmetry left by rounding so Jacobi sees a truly
        // symmetric matrix.
        for (var i = 0; i < p; i++) {
            for (var j = i + 1; j < p; j++) {
                var avg = 0.5 * (C[i][j] + C[j][i]);
                C[i][j] = C[j][i] = avg;
            }
        }

        var e = eighJacobi(C);
        var vecs = backSolveTransposeMat(L, e.vectors);   // v = L^-T z

        // numpy returns unit-norm eigenvectors; normalise so the numbers on
        // the All Outputs tab are directly comparable with the Python build.
        for (var c = 0; c < p; c++) {
            var norm = 0;
            for (var r = 0; r < p; r++) norm += vecs[r][c] * vecs[r][c];
            norm = Math.sqrt(norm);
            if (norm > 0) {
                for (var r2 = 0; r2 < p; r2++) vecs[r2][c] /= norm;
            }
        }

        return { values: e.values, vectors: vecs, ridge: ridgeUsed };
    }

    /* ---------------------------------------------------------------- */
    /* Small utilities used by stats.js                                  */
    /* ---------------------------------------------------------------- */

    /* Sort an eigen-pair set by a key function, descending. */
    function sortEigDesc(values, vectors, keyFn) {
        var n = values.length;
        var order = Array.from({ length: n }, function (_, i) { return i; })
            .sort(function (a, b) { return keyFn(values[b]) - keyFn(values[a]); });
        return reorder(values, vectors, order);
    }

    /* functions.py's sign convention: flip each eigenvector so that its
       largest-magnitude entry is positive. Without it the sign of every
       column is arbitrary and the plots flip between runs. */
    function applySignConvention(vectors) {
        var n = vectors.length, m = n ? vectors[0].length : 0;
        for (var c = 0; c < m; c++) {
            var maxAbs = -1, maxRow = 0;
            for (var r = 0; r < n; r++) {
                var a = Math.abs(vectors[r][c]);
                if (a > maxAbs) { maxAbs = a; maxRow = r; }
            }
            // np.sign(0) is 0, which would wipe out a column; treat it as +1.
            var sign = vectors[maxRow][c] < 0 ? -1 : 1;
            if (sign === -1) {
                for (var r2 = 0; r2 < n; r2++) vectors[r2][c] = -vectors[r2][c];
            }
        }
        return vectors;
    }

    return {
        zeros: zeros,
        identity: identity,
        clone: clone,
        transpose: transpose,
        matmul: matmul,
        crossprod: crossprod,
        compensatedColSums: compensatedColSums,
        colMeans: colMeans,
        colStd: colStd,
        frobenius: frobenius,
        eighJacobi: eighJacobi,
        cholesky: cholesky,
        solve: solve,
        inverse: inverse,
        eigGeneralizedSym: eigGeneralizedSym,
        sortEigDesc: sortEigDesc,
        applySignConvention: applySignConvention
    };
})();
