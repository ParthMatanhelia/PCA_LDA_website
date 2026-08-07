# PCA & LDA Analysis

Run Principal Component Analysis and Linear Discriminant Analysis on your own
dataset, with an explanation of what the output means.

Everything happens inside your browser. Your file is never uploaded anywhere,
there is no server, and the page works with your network disconnected.

---

## Running it

**Option 1 — just open it.** Double-click `index.html`. That is the whole
install.

*(Opened this way, some browsers refuse to load the bundled Space Grotesk /
Space Mono fonts because a local file counts as its own security origin. The
page falls back to your system font and everything still works. Serve it over
http — either option below — to see the real typeface.)*

**Option 2 — publish it on GitHub Pages, free.**

1. Create a repository and upload the contents of this folder so that
   `index.html` sits at the top level.
2. Repository → **Settings** → **Pages**.
3. Under *Build and deployment*, set **Source** to `Deploy from a branch`, pick
   your branch and the `/ (root)` folder, and press **Save**.
4. Wait a minute. Your site is at
   `https://<your-username>.github.io/<your-repo>/`.

There is nothing to build and nothing to install — no npm, no bundler, no
`requirements.txt`. The files you see are the files that get served.

**Option 3 — a local web server**, if you want the fonts without publishing:

```bash
cd "website conversion"
python -m http.server 8000
# then open http://localhost:8000
```

---

## Using it

1. Open **PCA Analysis** or **LDA Analysis** from the sidebar.
2. Upload a **CSV** or **XLSX** file — or press *No data? Try a sample dataset*
   to load the iris data and have a look around first.
3. Pick your columns. Each one is tagged:
   * `123` — numeric. These are what the maths actually uses.
   * `abc` — text. Left out of the analysis, but still used when deciding which
     rows to drop.

   Use **Numeric only** to keep just the usable ones, or the search box if you
   have a lot of columns.
4. **LDA only:** choose the column holding your class labels — the grouping you
   want separated (species, treatment, region…).
5. Choose whether to **standardize**. Do it if your columns are in different
   units; a column measured in thousands would otherwise drown out one measured
   in decimals.
6. Press **Click to Run**.

The **Main** tab explains the result in sentences. The **All Outputs** tab has
every matrix behind it — means, eigenvalues, covariance, eigenvectors, scores —
each collapsible and each downloadable as CSV.

Rows containing blanks, `NA` or infinite values are dropped before the maths
runs, and the page tells you how many.

---

## Reading the charts

Points are distinguished by **shape as well as colour**, so the plots stay
readable if you have any form of colour vision deficiency, and they still work
printed in black and white. Numeric colouring uses viridis, which keeps its
ordering in greyscale.

Click a class in the legend to hide or show it. Hover any point for its values.

---

## Browser support

Any current version of Chrome, Edge, Firefox or Safari. `.xlsx` reading needs
Chrome 103+, Firefox 113+ or Safari 16.4+; if your browser is older the page
will ask for a CSV instead.

---

## For developers

No build step, no dependencies. Edit a file, reload the page.

* `css/theme.css` holds every colour, font and radius, ported from the
  Streamlit `config.toml`. Change the design there and it propagates.
* `js/stats.js` is the PCA/LDA maths, a direct port of the original
  `functions.py`.
* `js/linalg.js` is the NumPy replacement it sits on.
* Adding a page is one file in `js/pages/` plus one entry in the `ROUTES` array
  in `js/app.js`.

`AI_log.md` documents the conversion in detail: how each Streamlit widget was
replaced, how the maths was verified against the Python original, and the bugs
found along the way.
