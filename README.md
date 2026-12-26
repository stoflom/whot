# WhoT (Whos'that)

Face database and review GUI for photo rolls. Faces detected at import
(insightface) are stored with 512-d embeddings in a SQLite database; the GUI
is used to review, name, accept, reject and annotate them. Image files are
BLAKE3 hashed for identification, file paths are regarded as mutable.

![WhoT window with the five areas numbered: 1 Top bar, 2 Left pane, 3 Centre pane, 4 Right pane, 5 Rule bar](docs/manual/images/00-window-tour.png)

The GUI in Review mode, working through pending `UnknownN` face groups
(the picture is from the generated demo corpus, CC0 — manual Ch. 0.3
tours the five areas and Ch. 1.2 covers the review flow).

Whot is intended as a standalone face-management tool in its own right,
independent from any asset management or contact management tool. The face detection
[InsightFace](https://github.com/deepinsight/insightface) is not tightly coupled and only used
via a python script (import_roll.py) on import of a film roll. In principle any other tool could
be used by changing the import_roll.pyscript. However, the embeddings of the tool is
imported in the database for face recognition, and this aspect is therefore dependent
on the face recognition tool and model. If another tool is used the embeddings will need to be updated.

The output is also not coupled to a specific asset management tool and again the philosphy is that
the data from the faces database can be exported to any other tool via a script or direct integration.

NOTE:
This project is now very useful, but evolving and stability is not guaranteed. Sharing with other applications
is available today:
  i) `scripts/write_sidecars.py` writes WhoT's face knowledge — named
     persons, their groups and face rectangles — into the XMP sidecars that
     darktable, digiKam and Lightroom read (design
     `docs/sidecar-design.md`, manual Ch. 4.2).
  ii) Script to export data to Lap asset management (available for testing —
     preliminary scripts live in the separate `lap` workspace; manual
     Ch. 4.3 documents them).

Recovering person/face knowledge from digiKam, Lightroom and darktable
sidecars is available today — see [Legacy recovery](#legacy-recovery-harvest--import).

**User manual**: `docs/manual/` — a non-technical (not always up-to-date) user manual covering how a
film roll is imported, reviewed, edited and exported (Ch. 1), re-imported
(Ch. 2), how legacy data is recovered (Ch. 3), how the data is shared with
darktable, digiKam, Lightroom and Lap (Ch. 4), a reference for every mode,
pane and dialog (Ch. 5), and installation on Linux (Ch. 6). This README is the
developer-facing reference; where the two overlap, the manual is the
user-facing telling and this file keeps the technical detail — each
section below points to its manual chapter instead of repeating it.

All assistance is welcome.

## Components

| Part | Where | Notes |
|---|---|---|
| Schema | `database/schema.sql` | single source of truth; DB is dropped & recreated on schema changes |
| Roll import | `scripts/import_roll.py` | scans a roll, detects faces, clusters (single-linkage ≥ 0.40), writes the faces DB (`FACES_DB`, default path in `.env`) |
| Legacy harvest | `scripts/harvest_legacy.py` | read-only scan of sidecars/Lightroom/digiKam into a staging DB (`docs/scripts-design.md` §8) |
| Harvest import | `scripts/import_harvested.py` | attaches harvested persons to existing faces in a **copy** of `faces.db` (`docs/scripts-design.md` §9) |
| Annotation snapshot | `scripts/annotation_snapshot.py` | export/restore manual annotations across drop & recreate |
| Rebuild verify | `scripts/compare_rebuild.py` | verify a rebuilt `faces.db` against the pre-rebuild baseline + `ann.json` (counts, annotation diffs, v2.0 invariants; `docs/scripts-design.md`) |
| Status-group fix | `scripts/fix_status_groups.py` | data fix: upgrades a v1.6 `faces.db` in place to the v1.7 status-group layout (`docs/gui-design.md` §4.35) — it reaches v1.7 only; the current schema is reached via annotation snapshot (export → recreate → restore) |
| Consistency check | `scripts/check_consistency.py` | read-only audit of a `faces.db` against the §4.27/§4.35/§4.5/§4.6/§4.60 invariants; prints every finding row (`-q` hides status only), final SQLite integrity/FK gate; `--fix` vacuums + reclaims stale shells, backup first (`docs/scripts-design.md` §11) |
| Staging schema | `database/harvest_schema.sql` | harvest staging DB, created by `harvest_legacy.py` |
| Sidecar writer | `scripts/write_sidecars.py` | writes accepted face knowledge into darktable/digiKam/Lightroom XMP sidecars (`docs/sidecar-design.md`) |
| GUI | repo root (Tauri 2 + React + TS, Rust backend in `src-tauri/`) | review/naming/annotation; serves images from DB BLOBs, no Python at runtime |
| Config | `.env` (paths, repo checkout) — `CONFIG_FILE` (GUI settings; default `config/whotrc.json`, created at runtime); installed: `~/.config/whot/whotrc.json` (GUI settings + the same env keys in its `env` object, copied from the packaged default on first use), records under `~/.config/whot/data` (`docs/packaging-design.md` §4) | |

## Setup

> Non-technical installation walkthrough (Linux: package or sources):
> manual Ch. 6. The bullets below stay the developer reference.

- For face detection: Python venv with `insightface` at `<INSIGHTFACE_PATH>/insight_env`,
  Refer [InsightFace](https://github.com/deepinsight/insightface/blob/master/python-package/README.md).
  The import scripts locate the venv's site-packages under `lib/python*/` or
  `lib64/python*/` (some platforms, e.g. Fedora, install packages into the
  `lib64` half) and prefer the directory that contains `insightface`.
- Node 22+, Rust (Tauri prerequisites: webkit2gtk-4.1, gtk3).
- Sidecar writer (and its tests): `exiv2` ≥ 0.27 and `b3sum` on `PATH`.
- Paths (data, config, insightface, input directories) live in `.env` —
  copy the committed `env.sample` template and adjust. The template
  mirrors the packaged default: data and config under `~/.config/whot`
  (`docs/packaging-design.md` §4); absolute paths replace the project
  root, so they work verbatim in a checkout too. `${VAR}` references
  resolve against other `.env` keys first, then the process environment
  (`${HOME}`, `${USER}`, …).
- The GUI resolves the project root by looking for `.env` or `data/` in the
  current directory or its parents; set `WHOT_ROOT=/path/to/whot` to
  override. When no repo is found (installed setups), the config is
  `~/.config/whot/whotrc.json` — created on first use from
  `/usr/share/whot/whotrc.json` (a distro hook) or the binary-embedded
  packaged default — the environment keys live in that file's `env`
  object, and relative data paths resolve against the app data home
  `~/.config/whot` (`docs/backend-design.md` §2, `docs/packaging-design.md`
  §4). The import tooling runs from the bundle's resource directory
  (`/usr/lib/whot` for deb/rpm, AppImage-relative — packaging-design §5).
  A `.env` in the repo, when present, always wins.
- The import scripts follow the same rule (`dbutil.resolve_env`): `.env`
  in the scripts' project root if it exists, else
  `~/.config/whot/whotrc.json`'s `env` object.

```sh
npm install
mkdir -p ~/.local/share/whot/insightface &&
    python3 -m venv ~/.local/share/whot/insightface/insight_env
~/.local/share/whot/insightface/insight_env/bin/pip install insightface onnxruntime opencv-python-headless rawpy blake3 numpy
```

## Scripts

**Console output** (all scripts, `docs/scripts-design.md` §10): a
startup header is printed immediately, status updates follow while the
script works (plus a 10 s heartbeat during long silent phases), and a
final summary always closes the run — errors go to stderr and are never
suppressed. Pass **`-q` / `--quiet`** to print *only* the header and the
final summary (requested data — export JSON, `--list-sources` — is never
suppressed).

### Import a roll

> Non-technical walkthrough: manual Ch. 1.1 (import), Ch. 1.2 (review) and
> Ch. 2 (re-import). This section is the script's flag reference.

```sh
./scripts/import_roll.py "${ROLL_DIR}"
```

Flags: `--dry-run` (detect only, no writes), `--all` (also import faceless
images), `--recursive`, `--gpu` (opt in to the MIGraphX GPU provider —
**CPU is the default**: MIGraphX has hung GPUs and taken desktop
sessions down with it; `--cpu` is still accepted as a no-op), `--threshold F` (cosine similarity for identity matching, default 0.40), `--det-threshold F` (minimum detector confidence before a result counts as a face, default 0.51; below this it is discarded, not stored), `--refcrop-n N` (only the top N clearly-detected faces per person/description group teach future recognition, default 5), `--create-db` (build the
database named by `FACES_DB` in `.env` from `database/schema.sql`, creating
missing parent directories; refuses an existing non-empty database and
exits 1; `ROLL_DIR` is optional with it — omit it to create only, pass it to
create and then import), `--reimport` with `--min-overlap F`
(rework already-imported images: re-detect their faces,
IoU-match the re-detections against the existing crops (≥ 0.50,
default) and re-link the **provisional/rejected** faces against today's
known corpus — accepted faces stay as-is, orphans untouched; new images
in the same roll import as usual).

Progress lines print the **full path** of every file (`-q` still prints
only the header and the final summary). A missing database is reported as
`database not found: <path>` instead of a schema-version error, and is
never created implicitly — use `--create-db` (design `docs/gui-design.md`
§4.29).

Every cluster becomes an `UnknownN` person; all faces start `provisional`.
New `UnknownN` persons start in the **`New`** status branch: the
importer seeds their `New` group row, and they stay seated by state
(`New` while any face is provisional, `Accepted` once all are decided)
until you file them into a group yourself.

### Legacy recovery (harvest → import)

Recaptures work already done in legacy applications (digiKam, Lightroom,
darktable sidecars) by **attaching persons to the faces insightface has
already detected** — it never imports new images, faces or detections
(design `docs/scripts-design.md` §8/§9; the non-technical walkthrough of
the whole loop is manual Ch. 3).

Two steps, both safe by construction:

1. **`scripts/harvest_legacy.py`** scans the archival sources into a fresh
   *staging DB* it creates (never `faces.db`; sources are opened read-only).
   It captures faces **with rectangles**, person names, group paths, the
   source's own references, the harvest time and the image's fs path — and
   the **BLAKE3 hash** of every certainly-resolved image.
2. **`scripts/import_harvested.py`** merges that staging DB into a
   **vacuumed copy** of `faces.db` (`data/faces-<YYYYmmdd-HHMMSS>.db` — the
   original is never written). Harvested rectangles are matched to existing
   faces by IoU ≥ 0.50 (configurable) on images identified by **exact
   BLAKE3 equality**; `UnknownN` clusters are merged on unanimous evidence;
   links stay `provisional` for you to confirm in the GUI. Open the app
   against the copy (e.g. a symlink) and promote it only if you like the
   result. Every non-import is logged (`faces-*.import.log` / `.json`).

```sh
# 1) harvest (flags default to the .env input keys shown)
python3 scripts/harvest_legacy.py --out "${HARVEST_DB}" \
    --images "${DEFAULT_IMAGES_DIR}" --images "${ARCHIVE_DIR}" \
    --digikam-db "${DIGIKAM_DB}" \
    --recognition-db "${DIGIKAM_RECOGNITION_DB}" \
    --lightroom-catalog "${LR_CATALOG}" \
    --lr-root "D:/PICTURES/=${ARCHIVE_DIR}"

# 2) import — always dry-run first, then the real thing
python3 scripts/import_harvested.py "${HARVEST_DB}" --dry-run
python3 scripts/import_harvested.py "${HARVEST_DB}"
```

Harvest flags: `--sources` (comma list of the canonical names printed by
`--list-sources`, default all), `--lr-root 'CATALOG=LOCAL'` (repeatable,
tried in order; maps the catalog's paths onto disk), `--dry-run` (parse and
count, write nothing), `--no-hash` (skip the BLAKE3 reads for a quick
first pass), `--resume` (rerun against an existing `--out` staging DB —
e.g. after fixing a path map: full paths already hashed there are never
read again, `docs/scripts-design.md` §8.7). Without `--out` the staging
DB is created under
`~/.cache/whot/harvest/`.

Import flags: `--faces-db` (default `FACES_DB` from `.env`),
`--min-overlap` (IoU threshold, default 0.50), `--overwrite` (also touch
faces you already confirmed/rejected — they become provisional again),
`--dry-run` (full pipeline, no copy, no writes).

**Path map** (both scripts; `docs/scripts-design.md` §8.6): legacy
sources state roots that no longer exist (`D:/LIVE/...`). Point both
scripts at one text file — the `PATH_MAP` path from `.env` (or
`--path-map FILE`, repeatable):

```text
# legacy root                = local root (example; set the right side to your ARCHIVE_DIR)
D:/images/PicFiles           = /mnt/archive/PICTURES/PicFiles
D:/LIVE                      = /mnt/archive
!D:/LIVE/PICTURES/PicFiles/SourcePictures   # deliberately ignored (not in scope)
```

One `OLD = NEW` prefix rewrite per line (`#` comments, blank lines
ignored, longest prefix wins, case-insensitive, no globbing); a leading
`!` marks a prefix as **deliberately ignored** — rows under it are
counted `excluded`, never warned about, never rescued. The map is a
*lookup aid only* — identity stays the BLAKE3 hash; at import time it
also drives a **rescue pass** that re-hashes staging images whose file
is reachable again under a mapped root, so a moved archive does not
force a full re-harvest. When more than 20% of a run's rows are
unusable, the scripts end with a prominent `stderr` warning — never
suppressed by `-q` — that names each entry's **source**
(`lightroom-catalog: …`, `digiKam: …`), breaks unmapped roots down by
**subtree with counts**, and counts only rows **in scope** (whose files
sit under the indexed `--images` trees) toward the threshold, so a
deliberately scoped run doesn't read as a catastrophe.

#### Recovery workflow: harvest → import → promote

The loop — harvest with a full path map, dry-run the import and read its
summary/logs, import for real onto a copy, review the copy, promote or
discard — is described step by step, non-technically, in manual Ch. 3.
Developer-level specifics that stay here:

- The loop is safe to repeat end to end: re-importing the same staging DB
  converges (`faces_moved=0`, `persons_created=0`) instead of duplicating
  persons, so extend the path map and iterate until the coverage warning
  settles.
- The harvest writes a fresh staging DB per run under `HARVEST_DB`'s
  directory (`~/.cache/whot/harvest/` by default in `.env`, or `--out`);
  the import writes a new **copy** `faces-<YYYYmmdd-HHMMSS>.db` next to
  `FACES_DB` plus its `.import.log`/`.import.json` — the original
  `FACES_DB` is never written. **Import from the source `FACES_DB`, not
  from a copy** — a copy that already received a harvest import is the
  wrong base for the next one.
- The import's **rescue pass** (active whenever a path map is configured)
  re-hashes staging images whose files are reachable under a mapped root
  before matching — on a large archive the initial index walk takes a few
  minutes (the §10 heartbeat keeps it visibly alive).

`test/archive-fixture/` (gitignored) holds a small hand-picked photo set
with real Lightroom/digiKam/darktable person data for trying the pipeline
end to end before pointing it at the full archive (manual Ch. 3.4 points
the reader at it too).

### Write sidecars

The write-side mirror of the harvester: it exports the face knowledge WhoT
already holds — named persons, their groups and face rectangles — into the
XMP companion files that darktable, digiKam and Lightroom read (design
`docs/sidecar-design.md`; non-technical walkthrough in manual Ch. 4.2).
`faces.db` is opened read-only and the picture files are never modified;
only sidecars are written.

```sh
python3 scripts/write_sidecars.py --style darktable --dry-run "${ROLL_DIR}"
python3 scripts/write_sidecars.py --style darktable "${ROLL_DIR}"
```

`PATH` may be a directory (top level only; `--recursive` descends), an
image file, or an existing sidecar file.

- **`--style lightroom|darktable|digikam`** — mandatory and repeatable;
  the style fixes both the XMP dialect and the sidecar name. `lightroom`
  uses the bare stem (`IMG_0001.xmp`); `darktable` and `digikam` use the
  full name (`IMG_0001.CR3.xmp`). An existing sidecar under either name is
  used as-is; when styles disagree, the first style on the command line
  decides a new sidecar's name. digiKam's "compatible with commercial
  programs" setting switches it to the bare stem — pair that with
  `--style lightroom`.
- **Identity is the content hash** (BLAKE3, via `b3sum`): the picture must
  be imported in WhoT and its on-disk hash must still match the database
  row; a sidecar's `hash:` notes line (`acdsee:notes`, HASH.md format) is
  checked when present and never written. Unimported pictures
  (`not-imported`) and hash mismatches are skipped and reported.
- **Gate:** only faces with `link_status = 'confirmed'` travel —
  provisional/rejected links and discarded faces never do, nor do
  `Unknown*` placeholders or the `Rejected`/`RejectedN` family. The
  default image gate is "at least one face passes"; `--strict` also
  requires the person to sit in the `Accepted` seat.
- **Hierarchy:** `People|<group>|<person>`, using the person's first group
  row (rowid order); status seats (`New`, `Accepted`, `Rejected`,
  `RejectedN`, `Ungrouped`, `Unknown`) are excluded, a leading `People|`
  is stripped, and a person with no group row sits directly under
  `People`. `--tag-root` overrides the root, but the harvester reads back
  only `People|`-rooted paths — a custom root breaks the write→harvest
  round trip.
- **Face rectangles** are written as MWG-RS regions in stored
  (pre-orientation) space (WhoT's display-space rectangles are mapped back
  through the inverse of the `import_roll.py` §4.29 transform), with
  centre-based normalized areas and `AppliedToDimensions` set to the
  stored size.
- **Protected fields:** only `lr:hierarchicalSubject`, `mwg-rs:Regions`
  and (lightroom only) `Iptc4xmpExt.PersonInImage` are written.
  Everything else — other tags, ratings, camera data, `darktable:*`,
  `crs:*`, `acdsee:notes`, `dc.subject` — passes through untouched. A
  sidecar that already carries face/person data is skipped
  (`skipped-tagged`); `--force` updates WhoT's own content there. Every
  write is re-read and verified.
- **Backups never clobber:** before a write, the existing sidecar is
  copied to the first **free** name — `<sidecar>.orig`, then `.orig1`,
  `.orig2`, … — claimed atomically. An existing file is never
  overwritten (a `.orig` may be one you saved yourself), backups
  accumulate across writes, and WhoT never deletes `.orig*` files.
  `--no-backup` skips the backup. An `up-to-date` file is not backed up.
- **Rehearse and verify:** `--dry-run` reports and writes nothing;
  `--check` verifies existing sidecars' hash lines against WhoT without
  writing (files without a hash line are reported `missing`, not
  failures); `--verify` adds the non-target preservation check to a real
  run. Unchanged pictures are reported `up-to-date` and not rewritten.
- **Requirements:** `exiv2` ≥ 0.27 (the library darktable and digiKam use)
  and `b3sum`, checked up front; a missing tool is a usage error. Exit
  codes: `0` ok, `1` errors/hash mismatches, `2` usage. `--faces-db PATH`
  overrides the resolved `FACES_DB`.

### Annotation snapshot

Preserves manual annotations (persons, groups, links, statuses,
descriptions, primaries, refcrops) across a `faces.db` drop & recreate.

```sh
python3 scripts/annotation_snapshot.py export "${FACES_DB}" > "${SNAPSHOT}.json"
python3 scripts/annotation_snapshot.py restore "${SNAPSHOT}.json" "${FACES_DB}"
```

Restore flags: `--iou F` (min rectangle IoU for fuzzy face matching after
a re-import moved boxes, default 0.75).

## Run the GUI

```sh
npm run tauri dev      # development
npm run tauri build    # release bundles — self-contained: the user-facing
                       # scripts, DDLs, manual and licence texts ride along
                       # (docs/packaging-design.md)
```

### The window at a glance

The manual is the window's field guide — Ch. 0 tours the five areas and
Ch. 5 is the per-control reference (every mode, pane, button, dialog,
glyph and keyboard shortcut). In short:

- **Top bar** — modes `Review / Rolls / Person`, the database-wide face
  totals, refresh ↻, `?` shortcuts, ⚙ settings (with `environment…`)
  and About.
- **Left pane** — the person tree over `person_groups.path` with the
  tree's status filter `All | New | Accepted | Rejected` (§4.10) and the
  system status branches `New` / `Accepted` / `Rejected` (§4.35);
  right-click menus on rows, branches and cards; dragging a row onto a
  branch re-homes that one membership.
- **Centre pane** — by mode: Review groups the pending faces by the
  importer's `UnknownN` clusters; Person groups one person's faces by
  similarity to the primary face (`Similarity`, the default — no
  description partition) or, with the centre toolbar's cluster-group
  toggle, one section per description or per verdict (§4.9); Rolls
  mirrors the pictures' filesystem paths. The centre toolbar's `‹ n/m ›`
  steps the view — Review walks the persons in the left list's order,
  skipping anyone with nothing pending; Person walks that person's
  sections — and scrolls the grid to the stepped group, so the counter and
  what you see agree (§4.62/#431). Double-clicking a card or thumbnail opens the annotated
  full-size image with a `‹ n/m images ›` stepper that always walks the
  open image's roll, in every mode and for every person (rule 46/#486);
  a card double-click also selects the card and reveals it in the
  horizontal strip below (§4.19/#450/#451).
- **Rule bar** (bottom) — the selection's `Edit… / Accept / Reject /
  Delete / ⇄ rematch / Revert / clear` actions.

The three panes stay together on the person you are working on: the right
pane describes them, the left list scrolls to their row (opening a
collapsed group if they sit inside one), and the centre scrolls to their
faces.

The review flows themselves — naming an `UnknownN` cluster (accepts and
names it), assigning faces to an existing or new person, rejecting into
the Rejected bin (its only exit is an assignment, since plain accept
never un-rejects), per-face descriptions (`beard|sunglasses`, the `|`
reserved as tag separator; the derived label is
`person-name-description-seq`), primary face and per-appearance
reference faces, and `⧉ merge similar` — are manual Ch. 1.2–1.3. The
behaviour contract for all of it is `docs/gui-design.md` (§3 layout, §4
the decided-behaviour rules) — that document remains normative; this
section only orients.

## Tauri commands (Rust)

The full `#[tauri::command]` surface (signature reference — behaviour
rules are `docs/gui-design.md` §4, architecture is
`docs/backend-design.md`):

**Reads**

- `get_snapshot()` → `{ version, persons: [{id, name, state, note, primary_face_id,
  primary_pinned, created_at, groups[], counts{total, provisional, confirmed, rejected}}],
  faces: [{id, image_id, person_id, x, y, w, h, name, seq, description,
  confidence, link_status, state, rotation, inversion, import_id, created_at}],
  images: [{id, primary_path, width, height, orientation, rotation, inversion, rtype, state,
  first_import_id, last_import_id}], imports: [{id, path, started_at}],
  settings {cluster_threshold, det_threshold, refcrop_n, face_filter, cluster_group,
  merge_name_distance, merge_suffix_aliases, image_viewer, directory_viewer} }`
- `get_data_version() → number` — the cheap change stamp (the
  snapshot's `version` column); equal to the last-seen stamp ⇒ the GUI
  skips its focus/visibility reload
- `get_image_batch(kind, ids) → bytes` — raw JPEG bytes (no base64) in
  the framed `WHOTIMG` container: kind = `face` (`faces.preview`),
  `thumb` (`images.thumbnail`) or `preview` (`images.preview`); images
  without a blob are omitted. A batch never carries more than
  32 MiB of blob payload (single oversized images always served whole);
  deferred ids come back through a follow-up request (the frontend
  re-requests anything a truncated batch left out, and only a single-id
  miss is cached as "no blob")
- `get_refcrops(person_id) → [{seq, description, pinned, face_id, filename}]
  grouped by appearance (§4.6)` — metadata rows; the crop pixels load
  through `get_image_batch("face", …)`
- `open_image(image_id) → ()` — open the image's **first actual
  location** (primary, then alias set) with the system viewer; recorded
  paths may be relative — a repo-mode path resolves against the project
  root, an installed-mode one against the per-user data home, and an
  empty recorded path is no location (gui-design §2); the unique temp
  copy of `images.preview` is the fallback **only when no location is
  recorded at all** (BLOB-only images) — when ≥ 1 recorded location
  exists but none exists on disk (moved / unmounted volume) the command
  is refused and the error toast names the looked-at paths (opener
  plugin; gui-design §3; `image_viewer` in whotrc.json overrides the
  system viewer)
- `open_roll(image_id) → ()` — open the directory containing the image
  file (parent of `images.primary_path`; the recursive roll import may
  place it in a subdirectory below the roll root `imports.path`) in the
  system file manager (opener plugin; gui-design §3 context menus;
  `directory_viewer` in whotrc.json overrides the default manager)
- `open_dir(path) → ()` — open an **arbitrary directory** in the system
  file manager (opener plugin; the Rolls tree branch menu's *Open roll
  path*, gui-design §4.36; `directory_viewer` in whotrc.json overrides
  the default manager). A stale (moved/deleted) path is a
  rejection — the caller's error toast names the path
- `save_image_file(path, data) → ()` — write the annotated export's
  image bytes to disk (the export's write side; `open_image_file` opens
  the result). A target whose parent directory is missing is refused
- `open_image_file(path) → ()` — open a **written image file** in the
  image viewer (the annotated export's *open after export*, gui-design
  §4 rule 51; `image_viewer` in whotrc.json overrides the system
  viewer). A stale (moved/deleted) path is a rejection — the
  caller's error toast names the path; it never fails the
  export, which already succeeded
- `person_face_clusters(person_id, threshold) → [[{face_id, sim}]]` — a
  flat similarity-cluster list over the person's whole face set against
  the primary face (§4.9, Similarity mode — no description partition; the
  Description grouping makes no IPC call; Status mode reads
  `face_similarities` instead)
- `face_similarities(person_id) → [{face_id, sim}]` — the similarity of
  **every non-discarded face** of the person (all link statuses,
  rejected included) to the primary face (§4.9, #454: the Status
  grouping's within-section accuracy ordering); same reference selection
  and clean rules as `person_face_clusters`, uncached (one O(n) pass)
- `scan_import_dir(path) → bool` (§4.36) — does the path hold
  ≥ 1 image file at ANY depth (recursive, hidden dirs skipped, exact
  `IMAGE_SUFFIXES` parity with `import_roll.py`, early-exit on the first
  hit); `true` + no snapshot match = "not yet imported" ⇒ the Rolls
  filter opens the import pane
- `get_import_status(since) → { running, killed, exitCode, elapsed,
  nextSince, lines }` — the import pane's stdout poll: lines
  `[since..]` of the combined stdout/stderr buffer + process state
- `get_import_info() → {dbPath, dbExists}` — the resolved `FACES_DB`
  path and whether a usable database exists, for the pane's read-only
  header

**Mutations** (each ends with refcrops recompute + primary backfill for all
affected persons; all return an error string on constraint violation).
Each returns a `Delta` `{ version, drifted, persons?, faces?,
images?, removed[] }` — the touched rows + the new change stamp — which
the GUI applies locally instead of re-fetching `get_snapshot()` (a
`drifted` delta means an external write interleaved and the GUI
full-refreshes instead).

- `assign_person(face_ids, name, group_path)` — §4.1 (empty group ⇒ the
  person's status seat, §4.35; a rename keeps the person's current group
  path; assignment **claims** rejected faces — §4.35)
- `accept_faces(face_ids)` — §4.3 (never un-rejects; §4.35)
- `reject_faces(face_ids)` — §4.2 (re-homes the face onto its
  `RejectedN` cluster person; §4.35)
- `discard_faces(face_ids)` — §4.58 (Delete: re-home onto the face's
  `RejectedN` **and** flag `state='discarded'`; discarded faces leave
  every read path, are never un-discarded, and re-import consumes their
  detection instead of resurrecting them)
- `revert_faces(face_ids)` — §4.59 (Revert: restore
  `person_id = provisional_person_id` and `link_status='provisional'`;
  single-level — the provisional pointer is never rewritten, a NULL one
  is an informed no-op, a vanished/soft-deleted provisional person is
  replaced by a fresh `UnknownN`)
- `rematch_faces(face_ids)` — §4.62 (re-run the importer's association
  for the eligible provisional faces — `UnknownN` **or named**, #446:
  best confirmed named person at `cluster_threshold`, moved faces stay
  provisional and take the winning group's description (§4.12
  inheritance — a confirmed face's description is never overwritten)
  plus the gap-proof seq; a face already on the winning person *and*
  group is a no-op, never counted as matched. Returns
  `{ ...Delta, considered, matched, by_person: [{person_id, name,
  count}] }`)
- `rotate_image(image_id, delta)` / `rotate_face(face_id, delta)` /
  `rotate_images(image_ids, delta)` — display rotation in 90° steps
  (§4.32; the plural is the one-call batch for the thumbnail-scope
  multi-image rotate, same per-image semantics)
- `flip_image(image_id, axis)` / `flip_images(image_ids, axis)` —
  stored display flip (§4.32; `axis ∈ {lr, tb}` TOGGLES that bit —
  left-right then top-bottom yields `both`, so there is no `both`
  action; an image flip cascades to every crop; the plural is the
  one-call batch for the thumbnail scope, same per-image semantics)
- `set_face_description(face_id, description)` /
  `set_face_descriptions(face_ids, description)` — §4.4 (the plural is
  the one-call batch: the sequential per-face `seq` re-assignment
  happens inside its transaction, in call order)
- `set_primary_face(person_id, face_id)` — §4.5
- `set_person_name(person_id, name)` / `set_person_group(person_id, path)` /
  `set_person_note(person_id, note)`
- `add_refcrop(person_id, face_id)` (manual, pinned) /
  `remove_refcrop(person_id, face_id)`
- `remove_persons(person_ids)` — §4.13/§4.60/32.13 (soft delete:
  `persons.state='deleted'`; faces stay linked; a `RejectedN` bin is
  removable like any other person, and reject clustering never homes a
  face onto a deleted bin)
- `hard_delete_persons(person_ids)` — §4.60/#494 (hard delete of
  zombies: purge person rows that are already `state='deleted'`; their
  faces stay, unowned; irreversible; the Deleted-branch / deleted-person
  bulk and row actions)
- `remove_images(image_ids)` — §4.63 (hard delete: the images leave the
  database "as if never imported" — faces ride the `ON DELETE CASCADE`,
  accepted faces included; the affected persons re-derive and the §4.27
  sweep reclaims emptied `UnknownN`/`RejectedN` shells; the `imports`
  run log and the image files on disk are untouched; the delta carries
  `removed` (swept persons), `removedFaces` and `removedImages`)
- `rename_group(old_path, new_path)` / `delete_group(path)` /
  `move_persons_to_group(person_ids, group)` /
  `move_persons_between_groups(person_ids, from_group, to_group)` —
  §4.16 group membership: prefix rewrite / subtree drop to status seats
  (§4.35) / per-person replace / the drag-and-drop placement (per
  person: drop the `from_group` row if present, file into `to_group`,
  every other membership kept; `from_group == to_group` is a no-op,
  `to_group = ''` ungroups that one membership only); all normalised;
  the `Ungrouped`, `New`, `Accepted`, `Rejected` and `Unknown` segments
  are reserved
- `get_settings()` / `set_settings(json)` — the `CONFIG_FILE` settings
  file (the GUI settings + the `env` object, backend-design §2)
- `get_config_info()` — the resolved configuration: `{mode:
  "repo"|"installed", configPath, dbPath, envSource:
  "dotenv"|"user-config"|"none", configError: string|null}` (the
  environment dialog's header, gui-design §4 rule 52)

**Import runner** (§4.36 — spawns, never blocks the GUI)

- `start_import(options) → { running, killed, exitCode, elapsed,
  nextSince, lines }` — spawn `scripts/import_roll.py` as an independent
  child process (`{rollDir, dryRun, all, reimport, gpu, threshold,
  detThreshold, refcropN, recursive, createDb}` → the CLI flags; cwd =
  project root; `WHOT_IMPORT_PYTHON` overrides the interpreter; one run at
  a time; refused:
  `--create-db` + `--dry-run` and `--reimport` + `--create-db`)
- `stop_import() → bool` — kill the running import child (if any)

Section numbers (`§4.x`) refer to `docs/gui-design.md`.

## Repository layout

```
whot/
  package.json  vite.config.ts  index.html      # frontend
  src/                              # React app (TypeScript)
    main.tsx  App.tsx  api.ts      # api.ts = typed tauri invoke wrapper
    components/                    # PersonTree, FaceCard, FaceGrid, RuleBar,
      DetailPane.tsx  RollsPane.tsx  RollsThumbs.tsx  # DetailPane, RollsPane,
      EditDialog.tsx  GroupDialog.tsx                 # FaceOverlay (active
      ConfirmDialog.tsx  ContextMenu.tsx              # rectangles on full-size
      MergeIntoDialog.tsx  MergeSimilarDialog.tsx     # images) and the dialogs
      FaceMergeDialog.tsx  AddGroupDialog.tsx         # (Edit, Group, Confirm,
      ConfirmRemoveDialog.tsx  HelpDialog.tsx         # MergeInto, MergeSimilar,
      ImportPane.tsx  FirstRun.tsx  GroupListEditor.tsx  # FaceMerge, AddGroup, the
      EnvDialog.tsx                                   # §4.36 first-run screen,
      NameTypeahead.tsx  PathTypeahead.tsx            # the environment dialog,
      SuggestInput.tsx  SettingsPopover.tsx           # the group-list editor, the
      ErrorNotice.tsx  FullImageBar.tsx               # typeaheads, settings, toasts
      AboutDialog.tsx  AnnotatedExportDialog.tsx      # + About and the annotated
      Dialog.tsx  TopBar.tsx  CenterToolbar.tsx       # export dialog; the bars; the
      DialogHost.tsx  TreeDialogs.tsx                 # dialog host; App subtrees
    viewFilters.ts  reviewFlow.ts  stage.ts  faceDrop.ts  stepFlow.ts  exportAnnotated.ts  # pure logic
    sections.ts  detailView.ts  commit.ts  deltas.ts  menus.ts  returnView.ts  # §4.44 pure extractions
    paneState.ts  clickPair.ts  appKeys.ts  descTags.ts  verdictFlip.ts  sessionState.ts  # §4.44 pure + verdict rules
    useFaceDrag.ts  useSelectionState.ts  useSnapshotSync.ts  useMergeFlow.ts  reviewVerdicts.ts  useSessionState.ts  # §4.44 hooks
    gridMount.ts  personSig.ts  treeIndex.ts  rollsTree.ts  scrollPlace.ts  treeWindow.ts  # view/grid logic
    treeKeys.ts                                                   # the APG tree-key handler
    groupList.ts  imageSelect.ts  nameCluster.ts  personNames.ts  autoText.ts  windowScheduler.ts  # helpers
    imageBatch.ts  lruCache.ts  importPoll.ts  rotation.ts  hooks.ts           # helpers
    overlays.tsx                   # one overlay registry (Esc/keys)
    styles.css
    *.test.ts                      # vitest unit tests (`npm test`)
  src-tauri/
    tauri.conf.json  Cargo.toml    # tauri 2, rusqlite(bundled), serde
    src/main.rs  src/lib.rs        # lib.rs: #[tauri::command] surface
    src/db.rs                      # db.rs: queries + embeddings + refcrops +
                                   # pooled connection pragmas (backend-design §3)
    src/importer.rs                # the import runner (spawn/monitor/kill
                                   # import_roll.py + scan_import_dir, §4.36)
    tests/workflow.rs  tests/importer.rs  # Rust integration tests (embed dist/;
                                   # fixture DB; real child lifecycle)
  scripts/                         # Python tooling — the user-facing set
                                   # ships in the packages (packaging-design §3.3)
    cli_console.py                 # shared header/status/quiet console (scripts-design §10)
    dbutil.py                      # shared .env / read-only / coverage / seat helpers
    pathmap.py                     # legacy path-map file (scripts-design §8.6)
    import_roll.py                 # roll import into the faces DB (FACES_DB)
    annotation_snapshot.py         # annotation export/restore across drop&recreate
    compare_rebuild.py             # verify a rebuilt faces.db against the baseline
    fix_status_groups.py           # data fix: v1.6 -> v1.7 status-group layout
    check_consistency.py           # §11: all rows, integrity/FK gate; --fix: VACUUM + stale shells
    harvest_legacy.py              # scripts-design §8: read-only archival harvester
    import_harvested.py            # scripts-design §9: attach harvested persons (copy-only)
    write_sidecars.py              # sidecar-design: XMP sidecar writer (darktable/digiKam/Lightroom)
  database/
    schema.sql                     # faces.db DDL (v2.0)
    harvest_schema.sql             # staging DDL for harvest_legacy.py (v1.2)
  test/
    test_*.py                      # Python unit tests (import + harvest + sidecar helpers)
    fixtures/sidecars/             # darktable/digiKam/Lightroom sidecar fixtures (sidecar-design §11)
    gui-mock/                      # GUI contract checks against a mocked backend (see test/gui-mock/README.md)
  docs/                            # design documents (see Docs below)
  config/whotrc.json               # created at runtime (CONFIG_FILE default in .env)
  data/faces.db                    # faces DB (FACES_DB default in .env; never touched by the §8/§9 scripts)
  dist/                            # vite build output (npm run build); dist must be
                                   # current for cargo test and test/gui-mock
```

## Tests

Current test counts, by subsystem (how to recount: `python3 -m pytest test/
-q --collect-only`, `npx vitest list`, `cargo test`, and the check list the
GUI suite prints from `gui_check.py` — that list is authoritative):

| Subsystem | Suite | Tests |
|---|---|---|
| Python (repo-level) | `test/*.py` — pytest | 333 |
| Frontend (TS/React) | `src/**/*.test.ts(x)` — vitest | 888 |
| Rust backend | `src-tauri/` — cargo test | 131 |
| GUI contract | `test/gui-mock/gui_check.py` — C/R checks | 105 |
| **Total** | | **1,436** |

```sh
npm test                          # vitest unit tests (src/*.test.ts)
npx tsc --noEmit                  # TypeScript
npm run lint                      # ESLint (incl. react-hooks rules)
npm run build                     # dist/ first — cargo test and gui-mock need it
(cd src-tauri && cargo test)      # Rust integration tests (fixture DB built from database/schema.sql)
python3 -m pytest test/ -q       # Python: import + harvest + sidecar + annotation helpers
                                 # (needs numpy + blake3; the sidecar writer
                                 # tests need exiv2 + b3sum + PIL, the import_roll
                                 # decode/detector tests cv2, PIL and tifffile —
                                 # each class self-skips without its tools, CI
                                 # covers them nightly)

# GUI contract checks against the mocked backend (WebKitGTK by
# default — the engine Tauri ships; needs selenium, the system
# WebKitWebDriver binary + a display — a desktop session, or a private
# virtual display when the desktop is idle (Xvfb; Xvnc if no Xvfb:
# `Xvnc :123 -geometry 1600x1000 -depth 24 -SecurityTypes None` +
# `DISPLAY=:123`), snap.json, and the mock server; Firefox stays
# available via WHOT_GUI_DRIVER=firefox):
python3 test/gui-mock/dump_snap.py
python3 test/gui-mock/server.py &
python3 test/gui-mock/gui_check.py                      # WebKitGTK (default)
WHOT_GUI_DRIVER=firefox python3 test/gui-mock/gui_check.py   # Firefox
```

### All suites in one go: `./run_tests.sh`

Runs the suites above (mirroring `.github/workflows/ci.yml`: typecheck +
lint + vitest, cargo test, pytest — including the decode/detector class,
which self-skips without cv2/PIL/tifffile — and the gui-mock checks),
prints a per-suite PASS/FAIL summary with timings, and cleans up after
itself (stops the mock server, kills browser processes spawned during
the run, removes `test/__pycache__`). Exit code is 0 only if every
selected suite passed.

```sh
./run_tests.sh                # all suites
./run_tests.sh -p             # python only
./run_tests.sh -b -g          # backend + GUI
./run_tests.sh -g -k -B       # GUI, freeing port 8123 and sweeping
                              # dangling MiniBrowser/WebKitWebDriver
                              # processes first
./run_tests.sh -h             # help
```

Suite flags: `-f` frontend · `-b` backend · `-p` python ·
`-P` python-heavy · `-g` gui · `-a` all. Other options: `--port N`
(mock-server port, default 8123), `-n` dry-run. `-k/--kill-port` kills
whatever occupies the mock-server port before the GUI suite starts;
`-B/--kill-browsers` sweeps leftover WebKitWebDriver/MiniBrowser
processes before (and, for ones this run spawned, after) the GUI suite.

## Docs

- `AGENTS.md` — agent conventions (branching, versioning, testing)
- `README.md` (this file) — setup, usage, Tauri command reference, repository layout
- `docs/manual/` — **the user manual** (non-technical): `README.md` front
  page, Ch. 0 concepts, Ch. 1 a film roll (import/review/edit/export),
  Ch. 2 re-import, Ch. 3 legacy recovery, Ch. 4 sharing with darktable,
  digiKam, Lightroom and Lap, Ch. 5 reference, Ch. 6 installation (Linux)
- `docs/manual-design.md` — the manual's governing design document
  (v2.11): audience, style rules, terminology, chapter briefs
- `docs/gui-design.md` — GUI design document (versioned; the primary design doc — app version tracks it)
- `docs/scripts-design.md` — Python tooling: §8 harvest, §9 harvest import
- `docs/sidecar-design.md` — XMP sidecar writer: identity, accepted gate, dialects, backups, tests
- `docs/schema-design.md` — `faces.db` DDL design: identities, version gate, drop & recreate
- `docs/backend-design.md` — Rust backend architecture (`lib.rs`/`db.rs`)
- `docs/packaging-design.md` — Linux installation packages: bundle contents,
  install conventions per variant, the `~/.config/whot` user-data defaults
- `test/gui-mock/README.md` — the mocked-backend GUI contract harness (the `C`/`R` checks; `gui_check.py`'s list is authoritative and the suite prints its own count)

## License

WhoT is licensed under the Apache License, Version 2.0 — the full text
lives in [`LICENCE.txt`](LICENCE.txt). The project's short notice —
copyright, distribution terms, and the requirement that modified versions
clearly indicate changes — is in [`NOTICE.txt`](NOTICE.txt). The app
itself shows the same statement in its **About** dialog (top bar).
