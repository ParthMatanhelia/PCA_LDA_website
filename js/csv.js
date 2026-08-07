/* ============================================================================
   csv.js
   RFC-4180 CSV reader -- the browser-side replacement for pd.read_csv.

   Handles the things real uploads actually contain:
     - quoted fields with commas, quotes ("") and newlines inside them
     - CRLF / LF / CR line endings
     - a UTF-8 byte-order mark at the start of the file
       (world-happiness-report-2021.csv in data/ has one)
     - comma / semicolon / tab / pipe delimiters, sniffed from the header
     - trailing blank line at end of file
   ========================================================================= */

var CSV = (function () {
    "use strict";

    var DELIMS = [",", ";", "\t", "|"];

    /* Guess the delimiter by counting candidates outside quoted regions on
       the first few lines and taking the one with the most consistent count.
       pandas does something similar with its "sniffer". */
    function sniffDelimiter(text) {
        var sample = text.slice(0, 64 * 1024);
        var best = ",", bestScore = -1;

        for (var d = 0; d < DELIMS.length; d++) {
            var delim = DELIMS[d];
            var counts = countPerLine(sample, delim, 12);
            if (counts.length === 0) continue;
            var first = counts[0];
            if (first === 0) continue;
            // Reward a high, perfectly consistent field count.
            var consistent = counts.every(function (c) { return c === first; });
            var score = first * (consistent ? 10 : 1);
            if (score > bestScore) { bestScore = score; best = delim; }
        }
        return best;
    }

    function countPerLine(text, delim, maxLines) {
        var counts = [];
        var inQuotes = false, count = 0, lines = 0;
        for (var i = 0; i < text.length; i++) {
            var ch = text[i];
            if (ch === '"') {
                if (inQuotes && text[i + 1] === '"') { i++; continue; }
                inQuotes = !inQuotes;
            } else if (!inQuotes && ch === delim) {
                count++;
            } else if (!inQuotes && (ch === "\n" || ch === "\r")) {
                if (ch === "\r" && text[i + 1] === "\n") i++;
                counts.push(count);
                count = 0;
                if (++lines >= maxLines) break;
            }
        }
        return counts;
    }

    /* Full parse. Returns { header: [...], rows: [[...], ...], delimiter }. */
    function parse(text, delimiter) {
        // Strip the UTF-8 BOM so the first column name is not "﻿Country name".
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

        var delim = delimiter || sniffDelimiter(text);

        var rows = [];
        var row = [];
        var field = "";
        var inQuotes = false;
        var i = 0;
        var len = text.length;

        while (i < len) {
            var ch = text[i];

            if (inQuotes) {
                if (ch === '"') {
                    if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
                    inQuotes = false; i++; continue;
                }
                field += ch; i++; continue;
            }

            if (ch === '"' && field === "") { inQuotes = true; i++; continue; }

            if (ch === delim) { row.push(field); field = ""; i++; continue; }

            if (ch === "\r" || ch === "\n") {
                if (ch === "\r" && text[i + 1] === "\n") i++;
                row.push(field); field = "";
                rows.push(row); row = [];
                i++;
                continue;
            }

            field += ch; i++;
        }

        // Flush whatever is still buffered when the file has no trailing newline.
        if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }

        // Drop fully blank trailing lines (a single empty field, no content).
        while (rows.length > 0) {
            var last = rows[rows.length - 1];
            if (last.length === 1 && last[0].trim() === "") rows.pop();
            else break;
        }

        if (rows.length === 0) return { header: [], rows: [], delimiter: delim };

        var header = rows.shift();

        // Pad short rows / trim long ones so every row matches the header
        // width. pandas errors on too-many-fields; being forgiving here is
        // friendlier for hand-edited files, and we surface it as a warning.
        var ragged = 0;
        for (var r = 0; r < rows.length; r++) {
            if (rows[r].length !== header.length) {
                ragged++;
                if (rows[r].length < header.length) {
                    while (rows[r].length < header.length) rows[r].push("");
                } else {
                    rows[r] = rows[r].slice(0, header.length);
                }
            }
        }

        return { header: header, rows: rows, delimiter: delim, ragged: ragged };
    }

    /* parse() straight into a DF.Frame. */
    function toFrame(text, delimiter) {
        var parsed = parse(text, delimiter);
        if (parsed.header.length === 0) {
            throw new Error("That file looks empty -- no header row was found.");
        }
        var frame = DF.fromRows(parsed.header, parsed.rows);
        frame.__ragged = parsed.ragged || 0;
        frame.__delimiter = parsed.delimiter;
        return frame;
    }

    /* Serialise back to CSV -- powers the download buttons on All Outputs. */
    function stringify(header, rows) {
        function esc(v) {
            var s = (v === null || v === undefined) ? "" : String(v);
            return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
        }
        var out = [header.map(esc).join(",")];
        for (var r = 0; r < rows.length; r++) out.push(rows[r].map(esc).join(","));
        return out.join("\r\n");
    }

    return { parse: parse, toFrame: toFrame, stringify: stringify, sniffDelimiter: sniffDelimiter };
})();
