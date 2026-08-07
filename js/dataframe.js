/* ============================================================================
   dataframe.js
   A very small stand-in for the handful of pandas features the Streamlit app
   actually used:

       pd.read_csv column naming     -> Frame.fromRows (Unnamed: 0, X.1, ...)
       df[cols]                      -> frame.select(names)
       df.select_dtypes(np.number)   -> frame.selectNumeric()
       df.replace([inf,-inf], nan)
         .dropna()                   -> frame.dropNaInf()
       df.loc[other.index]           -> frame.takeRows(index)
       df.to_numpy()                 -> frame.toMatrix()

   Storage is column-oriented: numeric columns are Float64Array (NaN = missing),
   text columns are plain arrays of strings with null for missing. Keeping the
   two apart is what lets selectNumeric() behave like pandas' dtype rules.
   ========================================================================= */

var DF = (function () {
    "use strict";

    /* pandas' default missing-value tokens (pandas.io.parsers STR_NA_VALUES).
       Anything in this set becomes NaN/null, exactly as read_csv would do. */
    var NA_STRINGS = {
        "": 1, "#N/A": 1, "#N/A N/A": 1, "#NA": 1, "-1.#IND": 1, "-1.#QNAN": 1,
        "-NaN": 1, "-nan": 1, "1.#IND": 1, "1.#QNAN": 1, "<NA>": 1, "N/A": 1,
        "NA": 1, "NULL": 1, "NaN": 1, "None": 1, "n/a": 1, "nan": 1, "null": 1
    };

    function isNAString(s) {
        return Object.prototype.hasOwnProperty.call(NA_STRINGS, s);
    }

    /* Parse one cell the way pandas' C parser would: returns a number, or
       NaN for a missing token, or null when the text is not numeric at all. */
    function parseNumeric(raw) {
        if (isNAString(raw)) return NaN;
        var s = raw.trim();
        if (s === "") return NaN;
        // pandas accepts inf / -inf / Infinity in numeric columns
        var low = s.toLowerCase();
        if (low === "inf" || low === "+inf" || low === "infinity" || low === "+infinity") return Infinity;
        if (low === "-inf" || low === "-infinity") return -Infinity;
        // Number("") is 0 and Number(" 12 ") is 12, so guard the empty case
        // above and reject anything Number cannot read.
        var v = Number(s);
        if (s !== "" && !isNaN(v)) return v;
        return null;   // not numeric -> forces the column to text dtype
    }

    /* ---------------------------------------------------------------- */
    /* Frame                                                             */
    /* ---------------------------------------------------------------- */

    function Frame(columns, cols, dtypes, index) {
        this.columns = columns;        // [name, ...]
        this.cols = cols;              // [values, ...] parallel to columns
        this.dtypes = dtypes;          // {name: "number" | "string"}
        this.n = cols.length && cols[0] ? cols[0].length : 0;
        // Original row positions, so we can line score rows back up with the
        // untouched upload after dropna -- pandas keeps this for free via .index
        this.index = index || Int32Array.from({ length: this.n }, function (_, i) { return i; });
    }

    Frame.prototype.has = function (name) {
        return this.columns.indexOf(name) !== -1;
    };

    Frame.prototype.get = function (name) {
        var i = this.columns.indexOf(name);
        return i === -1 ? null : this.cols[i];
    };

    Frame.prototype.isNumeric = function (name) {
        return this.dtypes[name] === "number";
    };

    Frame.prototype.numericColumns = function () {
        var self = this;
        return this.columns.filter(function (c) { return self.dtypes[c] === "number"; });
    };

    /* df[names] -- column subset, order follows `names`. */
    Frame.prototype.select = function (names) {
        var self = this;
        var keep = names.filter(function (n) { return self.has(n); });
        var cols = keep.map(function (n) { return self.get(n); });
        var dt = {};
        keep.forEach(function (n) { dt[n] = self.dtypes[n]; });
        return new Frame(keep, cols, dt, this.index);
    };

    /* df.select_dtypes(include=[np.number]) */
    Frame.prototype.selectNumeric = function () {
        return this.select(this.numericColumns());
    };

    /* df.drop(columns=[name]) */
    Frame.prototype.drop = function (name) {
        return this.select(this.columns.filter(function (c) { return c !== name; }));
    };

    /* df.loc[index] -- pull the given original row positions out of THIS
       frame. Used to recover every original column for the rows that
       survived cleaning, which is what the scatter colour picker needs. */
    Frame.prototype.takeRows = function (index) {
        var self = this;
        // Map original row position -> current physical row.
        var pos = new Map();
        for (var i = 0; i < this.index.length; i++) pos.set(this.index[i], i);

        var cols = this.columns.map(function (name, ci) {
            var src = self.cols[ci];
            var numeric = self.dtypes[name] === "number";
            var out = numeric ? new Float64Array(index.length) : new Array(index.length);
            for (var r = 0; r < index.length; r++) {
                var p = pos.get(index[r]);
                out[r] = p === undefined ? (numeric ? NaN : null) : src[p];
            }
            return out;
        });
        return new Frame(this.columns.slice(), cols, Object.assign({}, this.dtypes),
                         Int32Array.from(index));
    };

    /* df.replace([inf, -inf], nan).dropna()
       Drops any row with a missing value in ANY column of this frame --
       the same all-columns rule pandas applies by default. */
    Frame.prototype.dropNaInf = function () {
        var n = this.n, p = this.columns.length, self = this;
        var keepIdx = [];
        for (var r = 0; r < n; r++) {
            var ok = true;
            for (var c = 0; c < p; c++) {
                var v = self.cols[c][r];
                if (self.dtypes[self.columns[c]] === "number") {
                    // isFinite is false for NaN, Infinity and -Infinity, which
                    // is exactly the replace(inf -> nan) + dropna() combination.
                    if (!isFinite(v)) { ok = false; break; }
                } else if (v === null || v === undefined) {
                    ok = false; break;
                }
            }
            if (ok) keepIdx.push(r);
        }

        var cols = this.columns.map(function (name, ci) {
            var src = self.cols[ci];
            var numeric = self.dtypes[name] === "number";
            var out = numeric ? new Float64Array(keepIdx.length) : new Array(keepIdx.length);
            for (var k = 0; k < keepIdx.length; k++) out[k] = src[keepIdx[k]];
            return out;
        });

        var newIndex = new Int32Array(keepIdx.length);
        for (var k2 = 0; k2 < keepIdx.length; k2++) newIndex[k2] = this.index[keepIdx[k2]];

        return {
            frame: new Frame(this.columns.slice(), cols, Object.assign({}, this.dtypes), newIndex),
            before: n,
            after: keepIdx.length
        };
    };

    /* df.to_numpy() for an all-numeric frame: n x p array of Float64Array rows. */
    Frame.prototype.toMatrix = function () {
        var n = this.n, p = this.columns.length, self = this;
        var out = new Array(n);
        for (var r = 0; r < n; r++) {
            var row = new Float64Array(p);
            for (var c = 0; c < p; c++) row[c] = self.cols[c][r];
            out[r] = row;
        }
        return out;
    };

    /* Values of one column as display strings (used for tooltips/legends). */
    Frame.prototype.displayColumn = function (name) {
        var col = this.get(name);
        var numeric = this.isNumeric(name);
        var out = new Array(col.length);
        for (var i = 0; i < col.length; i++) {
            var v = col[i];
            if (numeric) out[i] = isFinite(v) ? v : null;
            else out[i] = (v === null || v === undefined) ? null : String(v);
        }
        return out;
    };

    /* Columns with zero variance break standardisation (divide by zero).
       PCA/LDA call this so they can warn instead of silently emitting NaN. */
    Frame.prototype.constantNumericColumns = function () {
        var out = [], self = this;
        this.columns.forEach(function (name, ci) {
            if (self.dtypes[name] !== "number") return;
            var col = self.cols[ci];
            if (col.length === 0) return;
            var first = col[0], same = true;
            for (var i = 1; i < col.length; i++) {
                if (col[i] !== first) { same = false; break; }
            }
            if (same) out.push(name);
        });
        return out;
    };

    /* ---------------------------------------------------------------- */
    /* Construction from parsed rows                                     */
    /* ---------------------------------------------------------------- */

    /* Reproduce pandas' header handling:
         - blank header cells become "Unnamed: 0", "Unnamed: 1", ...
         - duplicates get ".1", ".2", ... suffixes
       The bundled iris_data.csv has a blank first header, so getting this
       right is what makes the sample dataset look identical to Streamlit's. */
    function normaliseHeader(header) {
        var seen = {};
        return header.map(function (h, i) {
            var name = (h === null || h === undefined) ? "" : String(h).trim();
            if (name === "") name = "Unnamed: " + i;
            if (Object.prototype.hasOwnProperty.call(seen, name)) {
                seen[name] += 1;
                return name + "." + seen[name];
            }
            seen[name] = 0;
            return name;
        });
    }

    /* rows: array of arrays of raw strings. */
    function fromRows(header, rows) {
        var columns = normaliseHeader(header);
        var p = columns.length;
        var n = rows.length;

        // First pass: try to read every column as numeric. A single
        // unparseable cell demotes the whole column to text, matching pandas.
        var numericGuess = new Array(p).fill(true);
        var numericVals = new Array(p);
        for (var c = 0; c < p; c++) numericVals[c] = new Float64Array(n);

        for (var r = 0; r < n; r++) {
            var row = rows[r];
            for (var c2 = 0; c2 < p; c2++) {
                if (!numericGuess[c2]) continue;
                var raw = c2 < row.length ? row[c2] : "";
                var v = parseNumeric(raw === null || raw === undefined ? "" : String(raw));
                if (v === null) { numericGuess[c2] = false; continue; }
                numericVals[c2][r] = v;
            }
        }

        var cols = new Array(p);
        var dtypes = {};
        for (var c3 = 0; c3 < p; c3++) {
            if (numericGuess[c3]) {
                cols[c3] = numericVals[c3];
                dtypes[columns[c3]] = "number";
            } else {
                var arr = new Array(n);
                for (var r2 = 0; r2 < n; r2++) {
                    var raw2 = c3 < rows[r2].length ? rows[r2][c3] : "";
                    raw2 = (raw2 === null || raw2 === undefined) ? "" : String(raw2);
                    arr[r2] = isNAString(raw2) || raw2.trim() === "" ? null : raw2;
                }
                cols[c3] = arr;
                dtypes[columns[c3]] = "string";
            }
        }

        return new Frame(columns, cols, dtypes, null);
    }

    return {
        Frame: Frame,
        fromRows: fromRows,
        parseNumeric: parseNumeric,
        isNAString: isNAString
    };
})();
