# AI_log.md — Streamlit → vanilla JS/HTML/CSS conversion

**Source:** `potential_website/v2_web/` (Streamlit)
**Output:** `potential_website/website conversion/` (this folder)
**Date:** 2026-07-31
**Status:** trial conversion, complete and verified against the Python original.

---

## 1. What this is

`v2_web` is a Streamlit app that runs PCA and LDA on an uploaded dataset and
explains the results in plain language. This folder is that same app rebuilt as
static files — vanilla JavaScript, hand-written CSS, no build step, no
dependencies, no server. Drop the folder in a GitHub repo, turn on Pages, and
it runs. Double-click `index.html` and it also runs.

The content is a deliberate 1:1 port. Every sentence, heading, control and
output the Streamlit app produced is here, in the same order, with the same
wording. The changes are the four the brief asked for (better column selection,
compact collapsible All Outputs, animations, colourblind-safe charts) plus the
bug fixes listed in §7 and §8.

---

## 2. File map

```
website conversion/
├── index.html              the whole shell; script tags in dependency order
├── README.md               how to publish it / how to use it
├── AI_log.md               this file
├── css/
│   ├── theme.css           every value ported from .streamlit/config.toml
│   ├── layout.css          app shell, sidebar, headings, page transitions
│   └── components.css      the rebuilt widgets
├── js/
│   ├── linalg.js           NumPy replacement (eigh, inv, Cholesky, means/std)
│   ├── dataframe.js        the pandas subset actually used
│   ├── csv.js              pd.read_csv
│   ├── xlsx.js             pd.read_excel (best effort, no library)
│   ├── samples.js          iris_data.csv embedded as text
│   ├── stats.js            line-for-line port of functions.py
│   ├── ui.js               widget toolkit (the st.* replacements)
│   ├── charts.js           SVG charts replacing Altair + the colour palette
│   ├── state.js            st.session_state replacement
│   ├── pages/shared.js     pieces both analysis pages use
│   ├── pages/home.js       home_page.py
│   ├── pages/pca.js        PCA_page.py
│   ├── pages/lda.js        LDA_page.py
│   └── app.js              st.navigation + pg.run()
├── assets/fonts/           the five .ttf files from v2_web/static/
└── data/                   iris + world happiness CSVs, for testing uploads
```

### Where each Streamlit piece went

| Streamlit | Replacement |
| --- | --- |
| `st.navigation` / `st.Page` | `js/app.js` — hash router (`#/pca`) |
| `st.session_state` | `js/state.js` |
| `st.file_uploader` | `UI.dropzone` + `Shared.loadFile` |
| `st.multiselect` | `UI.columnPicker` (rebuilt — see §5) |
| `st.checkbox` | `UI.toggle` |
| `st.slider` | `UI.slider` |
| `st.selectbox` | `UI.select` |
| `st.button` | `UI.button` |
| `st.tabs` | `UI.tabs` |
| `st.dataframe` | `UI.dataTable` inside `UI.accordion` |
| `st.info` / `st.warning` / `st.caption` | `UI.callout` / `UI.caption` |
| `st.altair_chart` | `Charts.variance` / `Charts.scatter` |
| `pd.read_csv` / `read_excel` | `CSV.toFrame` / `XLSXReader.toFrame` |
| `numpy.linalg` | `js/linalg.js` |
| `functions.py` | `js/stats.js` |

---

## 3. The constraint that shaped the architecture

The brief asks for two things that pull in opposite directions: it has to work
on GitHub Pages, and it has to work when someone just opens the folder on their
machine. The second one is the strict one. A page opened as `file://` cannot:

* load `<script type="module">` (modules are fetched; fetch is blocked)
* call `fetch()` or `XMLHttpRequest` on a neighbouring file
* start a Web Worker

So the whole build avoids all three:

* **Plain `<script>` tags**, no ES modules. Each file is an IIFE assigning one
  global (`LinAlg`, `DF`, `CSV`, `Stats`, `UI`, `Charts`, `Store`, …).
  `index.html` loads them in dependency order.
* **The sample dataset is embedded as a string** in `js/samples.js` rather than
  fetched from `data/`. This is why the "Try a sample dataset" button works with
  no network and no server.
* **No workers.** The maths runs on the main thread; see §6 for why that is fine.
* **Hash routing**, not path routing — `/pca` would 404 on a Pages refresh and
  cannot exist at all on `file://`.

Verified: `grep` finds no `fetch(`, no `XMLHttpRequest`, no `new Worker`, no
`type="module"`, and no absolute or `http` URLs anywhere in the output. The only
external files referenced are the five local fonts.

**One caveat:** Chrome and Firefox treat every `file://` document as its own
opaque origin, so a locally-opened page may refuse to load the `@font-face`
files. The page is designed for that — `--font` and `--code-font` carry full
fallback stacks, so it degrades to the system sans-serif and stays laid out
correctly. Served over http (GitHub Pages, or `python -m http.server`) the real
Space Grotesk / Space Mono load normally.

---

## 4. Porting the maths

`functions.py` leans on NumPy for four things. Three were straightforward:

* `np.mean` / `np.std` → `LinAlg.colMeans` / `colStd` (population std, ddof=0,
  matching NumPy's default)
* `A.T @ A` → `LinAlg.crossprod`, which accumulates only the upper triangle and
  mirrors it, so the covariance matrix is *exactly* symmetric
* `np.linalg.eigh` → `LinAlg.eighJacobi`, a cyclic Jacobi rotation solver. It
  returns ascending eigenvalues exactly like `eigh`, so the ported code keeps
  its `np.argsort(...)[::-1]` logic unchanged.

The fourth needed a decision. `functions.lda` builds `F = W⁻¹B` and calls
`np.linalg.eig` on it. `F` is **not symmetric**, so NumPy runs a general
(LAPACK `dgeev`) solver that can return complex eigenpairs — which is exactly
why the Python code has to mop up afterwards with `np.real_if_close`. Writing a
general non-symmetric eigensolver (Hessenberg reduction + shifted QR +
eigenvector back-substitution) in JavaScript is a lot of delicate code with
genuinely hard failure modes.

Instead `LinAlg.eigGeneralizedSym` solves the mathematically identical problem
in its symmetric form:

```
W⁻¹B v = λv   ⟺   B v = λ W v
W = L Lᵀ                     (Cholesky; W is symmetric positive definite)
C = L⁻¹ B L⁻ᵀ                (symmetric!)
C z = λz  ,  v = L⁻ᵀ z
```

Same eigenvalues, same eigenvectors up to sign and scale, but they are
*guaranteed real* — there is no imaginary residue to discard — and the Jacobi
solver is more accurate on it than a hand-rolled QR iteration would be. The
eigenvectors are then normalised to unit length to match NumPy's convention.
This turns out to fix a crash in the original; see §7.2.

`F` itself is still formed explicitly (LU with partial pivoting) because the
All Outputs tab displays it.

**Verification.** I ran the real `functions.py` on both bundled datasets, dumped
every intermediate to JSON, then loaded the JavaScript modules in Node and
compared element by element:

| Case | Result |
| --- | --- |
| iris PCA, standardize on/off | means, covariance, eigenvalues, eigenvectors, variance props, scores, all three `describe_pc` sentences — **max relative error 7e-13** |
| iris LDA, standardize on/off | class means, `F`, the meaningful eigenpairs, LD scores, `describe_lda` sentences — **max relative error 7e-14** |
| world happiness PCA (17 cols), standardize on/off | eigenvalues, eigenvectors, scores, `describe_pc` — **max relative error 6e-10** |
| Jacobi solver, random symmetric 2×2…30×30 | `Av = λv` residual ≤ 1.8e-15, orthonormality ≤ 6.7e-16, ascending order |

81 comparisons. One difference remains and it is not a defect: on iris, **LD3's
eigenvalue is 1.2e-15 against LD1's 43.93** — a ratio of 2.7e-17. With 3 classes
only 2 discriminants can be non-degenerate, so LD3's eigenvector is an arbitrary
direction in the null space; NumPy picks one, Jacobi picks another, both
correct. It only shows up at all because the page always renders three cards.
That is what the new "only the first N discriminants can carry real separation"
caption on the LDA page is for.

A separate suite covers 42 edge cases (CSV quoting, CRLF, BOM, delimiter
sniffing, duplicate headers, pandas NA tokens, infinities, ragged rows,
collinear columns, constant columns, single-column PCA, single-class LDA,
numeric labels, ID-like labels, extreme scale differences, and a direct check
that the LDA eigenpairs satisfy `Bv = λWv` to 1e-10 relative). All pass.

---

## 5. The four requested changes

**Column selection.** `st.multiselect` is a tag box you click through one item
at a time. `UI.columnPicker` shows every column at once as a grid of toggle
chips, each with a dtype badge — `123` for numeric (used by the maths), `abc`
for text (ignored by the maths but still used when dropping incomplete rows) —
plus a live search filter, a running "6 of 6 selected · 5 numeric" count, and
**Select all / Deselect all / Numeric only** buttons. Chips are keyboard
reachable and expose `role="checkbox"` with `aria-checked`.

**Compact All Outputs.** Every matrix is now a collapsible accordion with its
shape in the header (`150 × 5`), so the whole tab fits on one screen. Tables
scroll inside a fixed-height box with sticky headers and a sticky index column,
cap at 200 rendered rows (with an honest "showing the first 200 of 20,000"
note), and each has a **Download CSV** button for the full table. Content is
built lazily — opening a 20,000-row Principal Components table costs nothing
until you actually open it.

**Animations.** Page transitions, staggered section reveals, bars growing from
the baseline, the cumulative line drawing itself in, a tab underline that slides
between tabs, accordion height slides, button ripples, toggle/slider
transitions, card hover lifts. All of them route through the `--dur-*` tokens in
`theme.css`, so `prefers-reduced-motion: reduce` switches the entire set off in
one place (durations *and* stagger delays).

**Colourblind-safe charts.** Three things:

1. The categorical palette starts with the three colours from
   `chartCategoricalColors` in `config.toml` and extends them with Okabe-Ito and
   Paul Tol entries, both designed for deuteranopia, protanopia and tritanopia.
   The order matters: the first four — blue, vermillion, green, reddish-purple —
   are the ones that stay separable under every common CVD, so small datasets
   never reach the harder pairs.
2. **Colour is never the only channel.** Every category also gets its own marker
   shape (circle, triangle, square, diamond, …) and the legend shows the shape
   too, so the chart survives greyscale printing and total colour blindness.
3. Numeric colour columns use **viridis**, which is perceptually uniform and
   monotonic in lightness, so it stays readable in greyscale and under all three
   CVD types.

The legend is also interactive — click a class to hide or show it — and if a
column has more than 12 distinct values the page says so, because at that point
colour has stopped carrying information.

---

## 6. Performance

20,000 rows × 25 numeric columns (3.5 MB of CSV), measured in Node on this
machine:

| step | time |
| --- | --- |
| CSV parse | 163 ms |
| clean (drop NaN/inf) | 28 ms |
| PCA | 149 ms |
| LDA | 201 ms |

That is why there is no Web Worker: the work is over before a worker would have
finished starting, and a worker would have broken `file://` support. The Run
button still shows a spinner and yields a frame first, so the UI never looks
frozen. Scatter points are emitted as one HTML string rather than thousands of
DOM calls, and hover uses a single listener over a grid index instead of one
listener per point.

---

## 7. Bugs found in the original Streamlit app

Each of these was reproduced by running the actual `v2_web` code.

**7.1 — PCA and LDA overwrite each other's results.** `PCA_page.py` and
`LDA_page.py` both write to `st.session_state["analysis"]`, and Streamlit shares
session state across pages. Run PCA, then open the LDA page: the LDA page reads
the PCA result and dies on `analysis['class_names']` with a `KeyError`.
*Fixed:* `state.js` gives each page its own slot (`Store.pca`, `Store.lda`). The
uploaded **file** is still shared, which is what the Python build did too (both
uploaders used `key="Main file"`) and is the friendlier behaviour — upload once,
analyse twice.

**7.2 — `describe_lda` crashes on real data.** On the bundled `iris_data.csv`
with **Standardize off**, `np.linalg.eig(W⁻¹B)` returns *complex* eigenvectors.
`np.real_if_close` does not convert them, and the third card raises:

```
ValueError: Unknown format code '%' for object of type 'complex'
```

*Fixed:* the symmetric formulation in §4 cannot produce complex results.

**7.3 — `world-happiness-report-2021.csv` crashes PCA.** That file ships in
`v2_web/pages/`. Upload it, leave Standardize on (the default), press Run:

```
numpy.linalg.LinAlgError: Eigenvalues did not converge
```

The cause is `Ladder score in Dystopia`, which is `2.430` in all 149 rows.
`np.std` returns exactly 0, `(matrix - means) / 0` fills the column with NaN,
and `eigh` cannot converge on a matrix containing NaN.
*Fixed:* constant columns are detected, held at zero instead of dividing by
zero, and reported to the user in a warning. The 18-column result now reproduces
the 17-column result (constant column removed) **bit for bit**, plus one exact
zero eigenvalue.

**7.4 — mismatched feature names in LDA.** `functions.lda` takes
`feature_names` from `features.columns` but builds the matrix from
`features.select_dtypes(include=[np.number])`. If any non-label **text** column
is selected the two have different lengths, and the All Outputs tab raises
`ValueError: Shape of passed values ...`.
*Fixed:* the names come from the numeric selection, so they cannot drift.
`js/stats.js` marks this `PORT NOTE (bug fix)`.

**7.5 — PC1 weight reported 100× too small.** `PCA_page.py` prints `top_share`
— a proportion between 0 and 1 — with `{:.2f}%`. A variable holding 26% of PC1
was reported as **"0.26%"**. It appears twice, in the "largest weight" line and
the "in simple terms" line, and both contradict the `{:.0%}` line right below
them.
*Fixed:* multiplied by 100. Iris PC1 now correctly reads 26.09%.

**7.6 — the file-type message fires on success.** Both pages have:

```python
try:    dataframe = pd.read_csv(a)
except: dataframe = pd.read_excel(a)
else:   st.write("Please upload an excel or csv file only.")
```

A `try/except/else` runs the `else` when **no** exception was raised, so this
message appeared on every successful CSV upload and never on a failure.
*Fixed:* the message is now an error toast on the failure path only.

**7.7 — typo.** "If **your** standardized your data" → "If **you** standardized
your data". This is the only wording change made to the ported content.

**7.8 — cosmetic, not fixed but flagged.** The bundled `iris_data.csv` has an
unnamed index column, so pandas names it `Unnamed: 0` and the app includes that
row-number column as a *feature* by default. It is not wrong — it is what the
Streamlit app does too — but the demo's PC1 is partly a row-order artefact. The
new **Numeric only** button does not help here since the index is numeric; the
user has to untick `Unnamed: 0` deliberately. Worth deciding whether the sample
file should keep that column.

---

## 8. Bugs found in my own port, during testing

Recorded because they are the kind of thing that would otherwise resurface.

| # | Problem | Fix |
| --- | --- | --- |
| 8.1 | Naive summation put the mean of a constant column 5e-15 off, so `std` was ~1e-15 instead of 0 and standardising turned an empty column into **±1 noise** — worse than the NaN it replaced. Found by the world-happiness test. | Neumaier compensated summation in `colMeans`/`colStd`, plus a scale-relative constant test (`std ≤ 1e-12 × |mean|`) as a second line of defence. |
| 8.2 | Drawing a chart changes its container's height, which re-fired the `ResizeObserver`, which repainted immediately and wiped the entrance animation — and could have fed itself indefinitely. | Repaint only on a **width** change; explicit redraws pass a `force` flag. |
| 8.3 | The Run button used `requestAnimationFrame` to paint its spinner before blocking. rAF is **paused in background tabs**, so clicking Run and switching tabs left the button stuck on "Running…" forever. | `UI.defer` races rAF against a 120 ms timer; whichever fires first runs the work once. |
| 8.4 | `Object.assign(el.style, {"--w": "74%"})` silently does nothing — CSS custom properties need `setProperty`. The proportion meters under the theme cards were permanently empty. | `UI.setStyle` routes `--*` keys through `setProperty`. |
| 8.5 | `.reveal`, `.chart__line` and `.meter__fill` kept their *hidden* state on the element and animated away from it, so content was invisible if the animation never ran. | Hidden state moved into the keyframe `from`, with `animation-fill-mode: both`. Content is now visible by default and the animation is pure decoration. |
| 8.6 | Accordions that start open measured `scrollHeight` inside a rAF callback, so they stayed shut whenever the tab was not being painted. | Initial open sets `height: auto` directly — no measurement, no frame needed. |
| 8.7 | Re-creating a chart on every slider drag or dropdown change attached a **new ResizeObserver each time**, with stale closures repainting old data. | Charts return `{redraw, update}`; the pages update in place. |
| 8.8 | Store subscriptions and the tab-underline resize listener accumulated on every page navigation. | `Store.resetListeners()` on navigate; the resize handler unsubscribes itself once its node leaves the document. |
| 8.9 | An out-of-range label column index produced `Cannot read properties of null`. | Explicit guard with a sentence the user can act on. |
| 8.10 | The "this column has too many distinct values" note was computed once at build time and never updated when the colour dropdown changed. | Moved inside the redraw. |
| 8.11 | `prefers-reduced-motion` zeroed animation *durations* but not the stagger *delays*, so a reduced-motion visitor still waited up to 320 ms looking at invisible content. | `animation-delay: 0ms !important` added to the same block. |

---

## 9. Deliberate deviations from the Python build

Everything here is a conscious choice, not an oversight.

1. **The uploaded file is shared between pages; the results are not.** See §7.1.
2. **The variance slider and the colour dropdown update in place.** Streamlit
   re-ran the whole script for these, which re-did the eigendecomposition. Here
   they only refresh what actually changed. The user-visible behaviour is
   identical; it is just faster.
3. **Guard rails the original did not have**, each with a plain-English message
   instead of a stack trace: fewer than 2 rows, no numeric columns, a single
   class, more classes than the data can support (an ID column mistaken for a
   label), an empty column selection, and a singular within-class scatter matrix
   (which falls back to a tiny ridge on the diagonal and says so).
4. **Eigenvector signs are pinned for LDA** using the same "largest-magnitude
   entry positive" convention the PCA path already used. NumPy leaves the sign
   arbitrary, which flipped the scatter plot between runs. The maths is
   unchanged.
5. **New informational notes:** which selected text columns were left out of the
   maths, which columns are constant, and how many discriminants can actually
   carry separation. All are additive; nothing was removed.
6. **`organizer` / `organizerer` print to the browser console** instead of a
   terminal (open DevTools to see them). They were kept because the comments
   describe them as useful for teaching.
7. **`.xls` (the old binary format) is not supported.** `.xlsx` is; see §10.

---

## 10. Known limitations

* **XLSX support is best-effort and library-free.** An `.xlsx` is a ZIP of XML,
  and the browser already ships both pieces (`DecompressionStream` and
  `DOMParser`), so `js/xlsx.js` reads one without any dependency. It reads the
  **first worksheet only**, takes formulas at their last cached value, converts
  date-formatted cells to ISO strings, and rejects ZIP64 archives with a clear
  message. Tested against a real Excel file with shared strings, dates and a
  missing value. Anything it cannot read produces "please save as CSV". If this
  turns out to be more trouble than it is worth, deleting `js/xlsx.js` and its
  `<script>` tag leaves a clean CSV-only build.
* **Custom fonts may not load from `file://`** in Chrome/Firefox. Fallbacks
  handle it; see §3.
* **Everything runs on the main thread.** Fine to ~50k rows (see §6); a much
  larger file will make the page pause for a moment while it computes.
* **The scatter draws every row.** Above roughly 20k points the SVG gets heavy.
  Hover stays fast regardless (one listener, grid index).
* **The LDA null-space discriminants are arbitrary** — inherent to the problem,
  not to this implementation. Flagged in the UI.

---

## 11. How to check my work

Both suites live in the scratchpad, not in this folder, because they need Python
with NumPy/pandas and are development tools rather than part of the site:

* `ref_python.py` runs the **original** `functions.py` and dumps every
  intermediate to JSON.
* `compare.js` loads the JavaScript modules in Node and diffs them against that
  JSON — 81 comparisons.
* `edge.js` runs 42 edge-case and performance checks against the JavaScript.

To re-run them, copy those three files somewhere and run `python ref_python.py`
then `node compare.js` and `node edge.js`. Say the word and I will move them
into a `tests/` folder here so they live with the code.

In the browser, the whole flow was exercised end to end: sample dataset and file
upload, CSV and XLSX, column filtering and the three selection buttons, running
with an empty selection, the standardize toggle, the variance slider, both tabs,
every accordion, the colour dropdown, chart tooltips, legend muting, page
navigation with results kept on both pages, and the narrow-screen layout.

---

## 12. Suggested next steps

1. Look at it and tell me whether the design language is right — it is currently
   a faithful reading of `config.toml`, but that file was written for
   Streamlit's own components.
2. Decide on §7.8 (the `Unnamed: 0` column in the sample dataset).
3. Decide whether to keep `js/xlsx.js` or go CSV-only.
4. If this conversion style is approved, the same structure extends to further
   pages — a new page is one file in `js/pages/` plus one line in the `ROUTES`
   array in `app.js`.
