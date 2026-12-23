# WhoT Manual Screen Captures — Design

**Version: 1.0**

Revision history lives in the GitHub issues; the version above is bumped
with every change and referenced in the closing comment of the issue(s)
it implements. Tracked by #419 (manual: capture the chapter screenshots).

Major.minor per `AGENTS.md`: major = a new capture scope or a
restructuring, minor = a change or correction of the capture design.

This document governs the **screen captures of the user manual** — the ten
slots of #419 across Ch. 0–5 — and the repo tooling that produces and
refreshes them. It is a tooling document: it governs how the images are
produced, never what the app does. Where this document and another design
document disagree, the other document is right.

## 1. Scope and the privacy rule

- The captures serve `docs/manual/` (issue #419): ten slots, listed in
  the issue's checklist; this document maps each slot to a capture recipe
  (§4).
- **Privacy:** captures are driven exclusively against `sample/faces.db`
  — generated pictures of not-real people (Aino, Onni, and the cast
  directories aada, harri, kirsi, leena, olavi, samu). The private
  database `data/faces.db` is NEVER opened for a capture, and no capture
  may show a real person's face or name.
- `sample/` is a **gitignored local input directory** (`.gitignore`):
  CC0 1.0 photos from kuutti-ry/kumpa-app-demo-photos, never tracked in
  git. Only the final screendumps (`docs/manual/images/`) and the
  manual's source credit are committed. The capture script requires
  `sample/faces.db` to be present and exits with a clear error when the
  directory is missing (a fresh clone has no `sample/`).
- If a slot cannot be produced from the sample corpus, the gap is noted on
  #419 describing what content is needed — never worked around with
  private data.

## 2. Approach: the gui-mock harness, in capture mode

The captures reuse the GUI contract harness (`test/gui-mock/`): the built
frontend (`dist/`) served by `server.py` with the in-memory Tauri backend
emulator `mock.js`, driven by `webkit_tester.py`'s `WebKitTester`
(Selenium → WebKitWebDriver — the engine Tauri actually ships; Xvfb/Xvnc
when there is no desktop session, per the gui-mock README). The harness
provides trusted W3C input, deterministic state per page load, and
viewport screenshots — exactly what a capture needs.

Three harness additions turn contract mode into capture mode. All are
additive and default-off: the contract suite keeps seeing today's
behaviour byte-for-byte.

### 2.1 Snapshot images (`dump_snap.py --with-images`)

`dump_snap.py` (which already accepts `--db PATH`) gains `--with-images`:
with the flag, the image blobs are written to a sidecar
`test/gui-mock/snap_images.json` (gitignored), in capture mode keyed by
kind and id:

| kind | source | key |
|---|---|---|
| `face` | `faces.preview` | face id |
| `thumb` | `images.thumbnail` | image id |
| `preview` | `images.preview` | image id |

The kinds and columns mirror what the backend serves (`db::image_batch_bytes`
in `src-tauri/src/db.rs`: "face" → faces.preview, "thumb" →
images.thumbnail, "preview" → images.preview). `snap.json` itself stays
blob-free.

The sample corpus is fictional by construction (generated faces, generated
names), so capture mode dumps it **unsanitized** (`--raw`): the manual
shows the sample names (Aino, Onni, …), which are better teaching material
than the sanitizer's `John Smith1…`. The "never commit or share a `--raw`
dump" rule exists for the private corpus; it does not apply to
`sample/faces.db`. The sidecar stays gitignored regardless.

### 2.2 Real blobs in the mock (`mock.js`)

`get_image_batch({ kind, ids })` currently answers every id with the tiny
13×16 placeholder JPEG (#212 — "layout checks only, never pixel checks").
In capture mode the mock loads the sidecar (served by `server.py`
alongside `snap.json`) and returns the real blob per id/kind; ids without
a blob fall back to the placeholder. The sidecar is loaded **only when the
page URL carries `?images=1`** — the capture script's navigations carry it,
contract runs never do — so the contract suite keeps seeing the placeholder
path byte-for-byte even with a sidecar present on disk.

### 2.3 A slower import stream (capture knob)

The mock's scripted import stream emits one line per 120 ms and ends after
eight lines — too fast to photograph "mid-import with stop available".
`mock.js` reads `window.__MOCK_IMPORT_LINE_MS__` (default 120) as the line
interval; the capture script sets a large value (e.g. 4000 ms) so the run
stays in progress while the shot is taken.

## 3. The capture script

`scripts/capture_manual_screenshots.py` — the single reproducible entry
point for (re-)capturing every slot; a future UI change only requires a
re-run. It:

1. verifies `dist/` is current (refuses to run against a stale build),
2. dumps the snapshot: `dump_snap.py --db sample/faces.db --raw --with-images`,
3. starts `server.py` on a free port and stops it on exit,
4. drives `WebKitTester` through the per-slot recipes (§4), writing
   `docs/manual/images/NN-name.png` — the names #419 proposes,
5. annotates the whole-window shots (slots 1 and 10): the five areas are
   located from the DOM (`.topbar`, `.left`, the centre pane, `.right`,
   `.rulebar`), and numbered badges 1–5 are drawn with PIL at the area
   corners, matching the numbered list directly below the manual slot,
6. renders slot 8's terminal output (a PNG — dark background, monospace)
   from the live stdout of `scripts/write_sidecars.py --check` run
   against a shared copy of the sample pictures,
7. prints a per-slot report: captured / skipped + reason.

Placeholder insertion into the manual `.md` files is a docs edit, not a
script job: the script never touches `docs/manual/*.md`.

Dependencies: `selenium`, the system `WebKitWebDriver` + MiniBrowser, a
display (Xvfb/Xvnc per the gui-mock README), PIL for annotation. The
script imports `WebKitTester` from `test/gui-mock/webkit_tester.py`
(path-inserted) — the harness stays the single source of truth for
driving the app.

## 4. Per-slot recipes

| # | Output file | State to drive / method |
|---|---|---|
| 1 | `00-window-tour.png` | Default view, whole window (1440×900); annotate areas 1–5 (§3 step 5) |
| 2 | `01-import-pane-mid-import.png` | Import pane: folder selected (mocked picker `__MOCK_DIALOG_PICK__`, roll dir via `__MOCK_ROLL_DIRS__`), `start_import` running with the slow line interval (§2.3); Stop visible |
| 3 | `01-review-pending-group.png` | Review view with a pending `Unknown…` group — select-all box + face count (the sample corpus has Unknown4–Unknown9 under `New`) |
| 4 | `01-edit-dialog.png` | Edit dialog on a face (RuleBar **Edit…** or a card's right-click): Name / Group / Description, scope, Accept/Reject/Cancel |
| 5 | `01-export-numbered-legend.png` | Composite: the annotated full-size view (real preview blob + face rectangles + names) and the export dialog with **"number the rectangles and add a name legend at the bottom"** ticked, showing the numbered legend |
| 6 | `02-reimport-ticked.png` | Same import pane as slot 2, Re-import ticked |
| 7 | `03-recovered-pending.png` | **Gap — see §5** (the mock does not emulate the recovery flow) |
| 8 | `04-sidecar-report.png` | Not a GUI shot: terminal render (§3 step 6) of `write_sidecars.py --check` output |
| 9 | `04-lap-shared-copy.png` | **Out of scope — see §5** (Lap is a separate application) |
| 10 | `05-reference-window.png` | Whole window as slot 1; decide at capture time whether one annotated capture serves both slots |

Captions/alt text use the exact UI wording the interface shows (per
`docs/manual-design.md` §4). The manual credits the photo source (CC0,
kuutti-ry/kumpa-app-demo-photos) wherever the captures ship — the source
credit is committed even though `sample/` itself is not.

## 5. Gaps and out-of-scope slots

- **Slot 7 (recovery):** `mock.js` has no recovery / legacy-recovery
  command, so "recovered persons arriving pending" cannot be produced in
  capture mode as-is. Producing it needs either a minimal mock extension
  or a run against the real backend pointed at a recovered copy of the
  sample DB. Decide at implementation time; if the sample corpus itself
  turns out to lack the needed state, note it on #419 (what content is
  needed).
- **Slot 9 (Lap):** Lap is a different application (its own repo); this
  design cannot produce that capture. Note it on #419.
- **Slot 8:** not a GUI capture — rendered by the script (§3 step 6).

## 6. Testing

- The harness changes are covered by the existing contract suite:
  `run_tests.sh -g` must stay green — capture mode is additive and
  default-off, so the checks keep seeing the placeholder behaviour.
- `test/test_capture_manual.py` (pytest): pure-function coverage — the
  slot recipe table, the annotation badge-placement geometry, and the
  sidecar blob format round-trip. No browser, no display; runs in the
  default suite.
- The capture script itself is not part of the regression suite (it needs
  a display and a built frontend); it is run on demand, like the gui-mock
  manual poking.

## 7. Versioning

- This document: new, **1.0**.
- **No application version bump**: the changes are tooling and test
  harness (`mock.js`, `dump_snap.py`, `server.py`, `scripts/`), not app
  behaviour; `package.json` is untouched.
- `docs/scripts-design.md` is unchanged — the capture script is governed
  by this document, not by the scripts design.