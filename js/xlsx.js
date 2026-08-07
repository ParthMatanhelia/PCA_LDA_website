/* ============================================================================
   xlsx.js
   Best-effort .xlsx reader, so the site keeps the "csv OR excel" behaviour the
   Streamlit uploader had (it fell back to pd.read_excel).

   No library is used. An .xlsx file is just a ZIP of XML, and the browser
   already ships both pieces we need:
       DecompressionStream("deflate-raw")  -> unzip
       DOMParser                            -> read the sheet XML

   Known limits (documented in AI_log.md):
     - reads the FIRST worksheet only
     - formulas are read as their last cached value, not recalculated
     - ZIP64 archives (very large workbooks) are rejected with a message
     - .xls (the old binary format) is not supported -- it is not a ZIP
   If anything fails, the caller falls back to asking for a CSV export.
   ========================================================================= */

var XLSXReader = (function () {
    "use strict";

    function supported() {
        return typeof DecompressionStream === "function" && typeof DOMParser === "function";
    }

    /* ------------------------------ ZIP ------------------------------ */

    function findEOCD(view, len) {
        // End-of-central-directory record: "PK\x05\x06". It sits in the last
        // 22 bytes unless there is a ZIP comment (max 65535 bytes).
        var max = Math.min(len, 65557);
        for (var i = len - 22; i >= len - max; i--) {
            if (i < 0) break;
            if (view.getUint32(i, true) === 0x06054b50) return i;
        }
        return -1;
    }

    function readCentralDirectory(buf) {
        var view = new DataView(buf);
        var len = buf.byteLength;
        var eocd = findEOCD(view, len);
        if (eocd === -1) throw new Error("Not a valid .xlsx file (no ZIP directory found).");

        var count = view.getUint16(eocd + 10, true);
        var cdOffset = view.getUint32(eocd + 16, true);
        if (cdOffset === 0xffffffff) throw new Error("ZIP64 workbooks are not supported. Please export the sheet as CSV.");

        var entries = {};
        var ptr = cdOffset;
        var decoder = new TextDecoder("utf-8");

        for (var e = 0; e < count; e++) {
            if (view.getUint32(ptr, true) !== 0x02014b50) break;
            var method = view.getUint16(ptr + 10, true);
            var compSize = view.getUint32(ptr + 20, true);
            var nameLen = view.getUint16(ptr + 28, true);
            var extraLen = view.getUint16(ptr + 30, true);
            var commentLen = view.getUint16(ptr + 32, true);
            var localOffset = view.getUint32(ptr + 42, true);
            var name = decoder.decode(new Uint8Array(buf, ptr + 46, nameLen));

            entries[name] = { method: method, compSize: compSize, localOffset: localOffset };
            ptr += 46 + nameLen + extraLen + commentLen;
        }
        return { buf: buf, view: view, entries: entries };
    }

    function rawBytes(zip, name) {
        var meta = zip.entries[name];
        if (!meta) return null;
        var v = zip.view;
        var off = meta.localOffset;
        if (v.getUint32(off, true) !== 0x04034b50) return null;
        var nameLen = v.getUint16(off + 26, true);
        var extraLen = v.getUint16(off + 28, true);
        var start = off + 30 + nameLen + extraLen;
        return { method: meta.method, bytes: new Uint8Array(zip.buf, start, meta.compSize) };
    }

    function readText(zip, name) {
        var entry = rawBytes(zip, name);
        if (!entry) return Promise.resolve(null);
        if (entry.method === 0) {
            return Promise.resolve(new TextDecoder("utf-8").decode(entry.bytes));
        }
        if (entry.method !== 8) {
            return Promise.reject(new Error("Unsupported compression inside the .xlsx file."));
        }
        // deflate-raw == a bare deflate stream, which is what ZIP stores.
        var ds = new DecompressionStream("deflate-raw");
        var stream = new Blob([entry.bytes]).stream().pipeThrough(ds);
        return new Response(stream).arrayBuffer().then(function (ab) {
            return new TextDecoder("utf-8").decode(new Uint8Array(ab));
        });
    }

    /* ------------------------------ XML ------------------------------ */

    function parseXML(text) {
        var doc = new DOMParser().parseFromString(text, "application/xml");
        if (doc.getElementsByTagName("parsererror").length) {
            throw new Error("The .xlsx file contains XML this browser could not read.");
        }
        return doc;
    }

    /* Shared strings table: cells with t="s" hold an index into this list. */
    function readSharedStrings(doc) {
        if (!doc) return [];
        var out = [];
        var items = doc.getElementsByTagName("si");
        for (var i = 0; i < items.length; i++) {
            // Concatenate every <t> so rich-text runs come out as one string.
            var ts = items[i].getElementsByTagName("t");
            var s = "";
            for (var j = 0; j < ts.length; j++) s += ts[j].textContent;
            out.push(s);
        }
        return out;
    }

    /* Built-in Excel number formats 14-22 and 45-47 are dates/times; custom
       formats are dates if their code contains y/d or m paired with y/d. */
    var BUILTIN_DATE_IDS = { 14:1, 15:1, 16:1, 17:1, 18:1, 19:1, 20:1, 21:1, 22:1, 45:1, 46:1, 47:1 };

    function readDateStyles(doc) {
        var isDate = [];
        if (!doc) return isDate;

        var customDate = {};
        var numFmts = doc.getElementsByTagName("numFmt");
        for (var i = 0; i < numFmts.length; i++) {
            var id = parseInt(numFmts[i].getAttribute("numFmtId"), 10);
            var code = (numFmts[i].getAttribute("formatCode") || "").toLowerCase();
            // strip quoted literals and colour/condition blocks before testing
            code = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "");
            if (/[ymdhs]/.test(code)) customDate[id] = true;
        }

        var xfsBlocks = doc.getElementsByTagName("cellXfs");
        if (!xfsBlocks.length) return isDate;
        var xfs = xfsBlocks[0].getElementsByTagName("xf");
        for (var x = 0; x < xfs.length; x++) {
            var fid = parseInt(xfs[x].getAttribute("numFmtId") || "0", 10);
            isDate[x] = !!(BUILTIN_DATE_IDS[fid] || customDate[fid]);
        }
        return isDate;
    }

    /* Excel stores dates as days since 1899-12-30 (the 1900 leap-year bug
       is baked into that epoch). Render as ISO so the column stays text and
       is never mistaken for a plain number by the dtype sniffer. */
    function serialToDate(serial) {
        var ms = Math.round((serial - 25569) * 86400000);   // 25569 = 1970-01-01
        var d = new Date(ms);
        if (isNaN(d.getTime())) return String(serial);
        var iso = d.toISOString();
        // Whole days -> date only; anything with a time keeps the time part.
        return Math.abs(serial - Math.round(serial)) < 1e-9 ? iso.slice(0, 10) : iso.slice(0, 19).replace("T", " ");
    }

    function colIndex(ref) {
        // "BC12" -> column index 54
        var n = 0;
        for (var i = 0; i < ref.length; i++) {
            var code = ref.charCodeAt(i);
            if (code >= 65 && code <= 90) n = n * 26 + (code - 64);
            else if (code >= 97 && code <= 122) n = n * 26 + (code - 96);
            else break;
        }
        return n - 1;
    }

    function readSheet(doc, shared, dateStyles) {
        var rowsEl = doc.getElementsByTagName("row");
        var grid = [];
        var width = 0;

        for (var i = 0; i < rowsEl.length; i++) {
            var cells = rowsEl[i].getElementsByTagName("c");
            var row = [];
            for (var c = 0; c < cells.length; c++) {
                var cell = cells[c];
                var ref = cell.getAttribute("r");
                var idx = ref ? colIndex(ref) : row.length;
                var t = cell.getAttribute("t");
                var sAttr = cell.getAttribute("s");
                var value = "";

                if (t === "inlineStr") {
                    var isEl = cell.getElementsByTagName("t");
                    for (var k = 0; k < isEl.length; k++) value += isEl[k].textContent;
                } else {
                    var vEl = cell.getElementsByTagName("v")[0];
                    var raw = vEl ? vEl.textContent : "";
                    if (t === "s") {
                        var si = parseInt(raw, 10);
                        value = shared[si] !== undefined ? shared[si] : "";
                    } else if (t === "b") {
                        value = raw === "1" ? "TRUE" : "FALSE";
                    } else if (t === "e") {
                        value = "";                 // #DIV/0! etc -> treat as missing
                    } else {
                        value = raw;
                        if (raw !== "" && sAttr !== null && dateStyles[parseInt(sAttr, 10)]) {
                            var num = Number(raw);
                            if (!isNaN(num)) value = serialToDate(num);
                        }
                    }
                }

                while (row.length < idx) row.push("");
                row[idx] = value;
            }
            // Honour the row's own r attribute so blank rows are preserved.
            var rAttr = parseInt(rowsEl[i].getAttribute("r") || "0", 10);
            var targetRow = rAttr > 0 ? rAttr - 1 : grid.length;
            while (grid.length < targetRow) grid.push([]);
            grid[targetRow] = row;
            if (row.length > width) width = row.length;
        }

        for (var g = 0; g < grid.length; g++) {
            while (grid[g].length < width) grid[g].push("");
        }
        return grid;
    }

    /* Resolve the first sheet's part name through workbook.xml + its rels. */
    function firstSheetPath(zip) {
        return readText(zip, "xl/workbook.xml").then(function (wbText) {
            if (!wbText) return "xl/worksheets/sheet1.xml";
            var wb = parseXML(wbText);
            var sheet = wb.getElementsByTagName("sheet")[0];
            if (!sheet) return "xl/worksheets/sheet1.xml";
            var rid = sheet.getAttribute("r:id") || sheet.getAttribute("id");
            if (!rid) return "xl/worksheets/sheet1.xml";
            return readText(zip, "xl/_rels/workbook.xml.rels").then(function (relText) {
                if (!relText) return "xl/worksheets/sheet1.xml";
                var rels = parseXML(relText).getElementsByTagName("Relationship");
                for (var i = 0; i < rels.length; i++) {
                    if (rels[i].getAttribute("Id") === rid) {
                        var target = rels[i].getAttribute("Target") || "";
                        target = target.replace(/^\//, "").replace(/^xl\//, "");
                        return "xl/" + target;
                    }
                }
                return "xl/worksheets/sheet1.xml";
            });
        });
    }

    /* Public entry point: ArrayBuffer -> DF.Frame (async). */
    function toFrame(arrayBuffer) {
        if (!supported()) {
            return Promise.reject(new Error(
                "This browser cannot unzip .xlsx files. Please save your sheet as CSV and upload that."
            ));
        }
        return Promise.resolve().then(function () {
            var zip = readCentralDirectory(arrayBuffer);
            return Promise.all([
                readText(zip, "xl/sharedStrings.xml"),
                readText(zip, "xl/styles.xml"),
                firstSheetPath(zip).then(function (path) { return readText(zip, path); })
            ]).then(function (parts) {
                var shared = readSharedStrings(parts[0] ? parseXML(parts[0]) : null);
                var dateStyles = readDateStyles(parts[1] ? parseXML(parts[1]) : null);
                if (!parts[2]) throw new Error("Could not find a worksheet inside that .xlsx file.");
                var grid = readSheet(parseXML(parts[2]), shared, dateStyles);

                // Skip fully empty leading rows, then treat the first as the header.
                while (grid.length && grid[0].every(function (v) { return String(v).trim() === ""; })) grid.shift();
                if (grid.length === 0) throw new Error("That worksheet appears to be empty.");

                var header = grid.shift();
                return DF.fromRows(header, grid);
            });
        });
    }

    return { toFrame: toFrame, supported: supported };
})();
