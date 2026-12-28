# WhoT Backend Design — Rust / Tauri

**Version: 6.3**

Revision history lives in the GitHub issues; the version above is bumped
with every change and referenced in the closing comment of the issue(s)
it implements.

This document describes the **structure** of the Rust backend: module
layout, path resolution, the transaction/derived-state machinery and the
test setup. It does **not** restate behaviour rules — those are
normative in `docs/gui-design.md` §4 — nor the schema — see
`docs/schema-design.md` — nor the user-facing command reference, which
lives in `README.md` (§ *Tauri commands*).

## 1. Module layout

```
src-tauri/src/
  main.rs   # binary entry: tauri::Builder → lib::run()
  lib.rs    # #[tauri::command] surface + AppState; thin by design
  db.rs     # ALL SQL, embeddings math, derived-state maintenance
  importer.rs # spawn/monitor/kill import_roll.py, scan_import_dir
src-tauri/tests/
  workflow.rs         # derived-state flows against a fixture DB built from schema.sql
  importer.rs         # arg building, scan, real child-process lifecycle
  config_paths.rs     # repo/installed path resolution and the env object
  open_image_paths.rs # open_image location resolution (original vs preview)
  open_roll.rs        # open_roll directory resolution
  perf216.rs          # opt-in performance bench (skips without a copied real DB)
```

- **`lib.rs`** holds one `#[tauri::command]` fn per operation. The
  database commands are thin: resolve `Paths` from `AppState`, delegate
  to `db::*` through `run_blocking`, map the error to `String` (Tauri's
  error channel). `lib.rs` also owns the non-SQL plumbing — the
  `run_blocking` wrapper, the export gate (`save_image_file`), the
  opener routing (`open_image`, `open_image_file`, `open_dir`,
  `open_roll`) and the import commands (§7). No SQL lives outside
  `db.rs`.
  The full command list with signatures is in `README.md` — the code
  (`generate_handler![]` list) and the README must agree.
  Every DB-backed / heavy command is declared `async fn` so it never
  runs on the UI main thread; its blocking body then runs on the
  runtime's dedicated BLOCKING pool via `run_blocking` (§3's
  blocking-pool bullet). The runner-mutex/config-file commands stay
  synchronous — `get_settings`, `set_settings`, `start_import`,
  `stop_import`, `get_import_status`; the
  `commands_run_off_the_main_thread_218` workflow test pins the split.
  `get_data_version` is `async fn` like the rest of the DB surface: its
  first probe open per path is a real connection open with a 5 s
  `busy_timeout`.
  Every database-mutating command returns a `db::Delta` (the touched
  rows plus the base/current change stamps) instead of `()`/`i64` — the
  GUI applies the diff locally instead of re-fetching the whole
  snapshot. The GUI's full-snapshot `refresh()` is generation-guarded
  and stamp-monotonic (#534): a fetch that started before a mutation's
  delta landed is discarded when it resolves after it, and no fetch
  ever moves the applied stamp backwards — a slow snapshot racing a
  merge used to revert the tree/detail pane to the pre-merge person
  until restart. Read-only commands (`get_snapshot`, `get_refcrops`,
  `get_image_batch`, …) return their payload directly; the config and
  runner commands keep their own shapes (§2, §7).
- **`db.rs`** owns every query and every rule implementation. If a
  behaviour question arises, `db.rs` + gui-design §4 are the answer;
  nothing may embed SQL elsewhere (`main.rs` included).
- **`AppState`** carries `paths: Result<Paths, String>` — resolution
  happens once at startup; until it succeeds every command fails with
  the resolution error instead of panicking. It additionally carries the
  `runner: ImportRunner` import slot (§7 below).

## 2. Paths & configuration

`Paths::resolve()` has two modes. **Repository mode** mirrors
`import_roll.py`:

1. `WHOT_ROOT` env var, if set — absolute override.
2. Else walk up from the cwd looking for a `.env` **file** or a `data/`
   directory (`.env` alone suffices — every key has a default, and a
   fresh clone has no `data/` yet).
3. Parse `.env` (`KEY=VALUE`, `${VAR}` references resolved against other
   `.env` keys first, then the process environment, 4 passes — same
   algorithm as the Python `load_env`s), then read `FACES_DB` and
   `CONFIG_FILE` (defaults from `.env`: `data/faces.db` /
   `config/whotrc.json`), joined onto the root. `Paths` keeps the
   resolved `root` itself (the importer locates `scripts/import_roll.py`
   and sets the child process's cwd there). A `.env` present in repo
   mode is the environment source of record — whotrc's `env` object
   (below) is NOT read there; when `.env` exists it wins.

**Installed mode** — no `WHOT_ROOT`, and the walk-up finds
no repo (packaged builds; also a scripts checkout without `.env`):

4. The user config is `~/.config/whot/whotrc.json`
   (`$WHOT_CONFIG_DIR` overrides — the test hook; `$XDG_CONFIG_HOME/whot`
   under XDG; the platform-equivalent user config dir elsewhere:
   `~/Library/Application Support/whot` on macOS,
   `%APPDATA%\whot` on Windows — Tauri's `app_config_dir()` for the
   app identifier `whot`). On **first use** the file is created by
   copying the packaged default: `/usr/share/whot/whotrc.json` when
   the distro package installed it there (the FHS convention rpm,
   deb and pacman share — the installer runs as root and never
   touches a user home), else the default **embedded in the binary**
   (`config/whotrc.default.json`, `include_str!`; `$WHOT_DEFAULT_CONFIG`
   overrides — the test hook) so every bundle
   (AppImage, macOS, Windows) carries it without resource-dir
   plumbing. The embedded default is always present, so first use
   always writes the file; only a failed write leaves
   `Settings::default()` in effect until the first settings save.
5. The environment keys come from whotrc's `env` object (below):
   `FACES_DB` (default from `.env`: `data/faces.db`) resolves a relative
   path against the app data home `~/.config/whot` — user data lives
   under the config home by default (packaging-design §4)
   (`$WHOT_DATA_DIR` overrides; `$XDG_DATA_HOME` honoured). `Paths.root`
   in installed mode is that data home. The importer child spawn does
   NOT look for scripts there: installed mode runs the bundle's copy of
   `scripts/import_roll.py` from the Tauri resource directory
   (`/usr/lib/WhoT` for deb/rpm, AppImage-relative) with cwd = the
   resource root — §7 and packaging-design §5.

### The `env` object

whotrc.json carries the machine's environment keys in a nested `env`
object — the same keys `.env` carries (`DATA_DIR`, `CONFIG_DIR`,
`FACES_DB`, `HARVEST_DB`, `CONFIG_FILE`, `INSIGHTFACE_PATH`,
`DEFAULT_IMAGES_DIR`, `ARCHIVE_DIR`, `DIGIKAM_DB`,
`DIGIKAM_RECOGNITION_DB`, `LR_CATALOG`, `LR_SIDECARS_DIR`, `PATH_MAP`):

```json
{ "env": { "DATA_DIR": "${HOME}/.config/whot/data",
           "FACES_DB": "${DATA_DIR}/faces.db" } }
```

`${VAR}` expansion is the SAME algorithm both parsers already
implement for `.env`: references resolve against other `env` keys
first (4 passes), then the process environment; unresolvable
references stay literal. `Settings` round-trips the object
(`#[serde(default)] pub env: BTreeMap<String, String>`): `set_settings`
rewrites it verbatim, so a GUI settings save never clobbers it — the
environment dialog (gui-design §4 rule 52) owns the edits. The bundled
`config/whotrc.default.json` carries ONLY an `env` object — GUI keys
keep the absent-means-default semantics and enter the file on the
first settings save.

Precedence in one line: **CLI flags → `.env` (repo mode) → user
whotrc `env` → built-in defaults.**

`get_config_info` reports the resolution as it was resolved at
startup — `{mode: "repo"|"installed", configPath, dbPath,
envSource: "dotenv"|"user-config"|"none",
configError: string|null}`. `mode` and `envSource` live on `Paths`
(`repo_paths` reports `dotenv` when the root's `.env` exists, else
`none`; installed mode reports `user-config` when the user whotrc
exists after the first-use copy, else `none`); `configError` is re-read
at call time. It is `Some` when the settings file exists but does not
parse — the exact condition under which `get_settings` falls back to
the defaults — so a malformed whotrc.json is surfaced in the
environment dialog's header (gui-design §4 rule 52) instead of
vanishing behind the default values; a missing file (first run) is
`None`.

GUI settings are **not** in the database: `get_settings`/`set_settings`
read and write the resolved whotrc.json (path from `CONFIG_FILE` in
`.env`; default `config/whotrc.json` in repo mode, `~/.config/whot/whotrc.json`
in installed mode)
(`{cluster_threshold, det_threshold, refcrop_n, face_filter, cluster_group,
merge_name_distance, merge_suffix_aliases, image_viewer,
directory_viewer}` with defaults
`0.40 / 0.51 / 5 / "all" / "description" / 2 / [] / "" / ""`), creating it on
first write. `det_threshold` is the detector-confidence gate at import
time (gui-design §4.12): a serde default keeps configs written before
it exists loading with `0.51`; hand-edited values clamp to `[0,1]` on
read like the other numeric setting. Every numeric setting is clamped
on read (`cluster_threshold`/`det_threshold` to `[0,1]`,
`refcrop_n` to `>= 1`, `merge_name_distance` to `1..=3`) and
`set_settings` clamps before writing and writes atomically (temp
file + rename, so a crash cannot truncate `whotrc.json`) (#518). `image_viewer` / `directory_viewer` override the
opener plugin's system default for the *Open in system viewer* /
*Open roll path* entries (gui-design §3); empty means "system
default".
An unknown `show_rejected` key is ignored (the setting is the 4-state
`face_filter`, gui-design §4.10).

## 3. Connection & schema gate

- `connect()` opens SQLite with `foreign_keys = ON` and immediately runs
  `check_schema`: exact match against `SCHEMA_VERSION` (`'2.0'`, equal to
  `database/schema.sql`'s marker row) — a mismatch is refused up-front
  with the COMPLETE annotation-preserving recipe: `annotation_snapshot.py
  export` → recreate from `database/schema.sql` → `annotation_snapshot.py
  restore` (#430 — the remedy must name both the export and the restore,
  so the annotations can come back after the recreate). A stale `'1.6'`
  marker additionally names `scripts/fix_status_groups.py`, which only
  reaches `'1.7'` (an optional data repair), then the same export →
  recreate → restore path. Never worked around (no migrations;
  `docs/schema-design.md` §5).
- The derived-state machinery of `db.rs` (names, primaries, refcrops)
  additionally owns the **status seats** and the **`RejectedN`
  cluster-person family** — behaviour rules in gui-design §4.35; both are
  writer-maintained like the rest of the derived state (no triggers,
  schema-design §4). The reject writers also split any faces still homed
  on the exact-name `Rejected` person into `RejectedN` clusters
  (idempotent; a no-op once that person is gone). **#480**: the seat
  derivation gains a rejected case (≥ 1 provisional ⇒ `New`, else ≥ 1
  rejected ⇒ `Rejected`, else `Accepted`) and a bin person's seat is no
  longer fixed — `reseat` re-derives it like any person's, so an
  accepted bin person lands on `Accepted`; `reject_faces` guards that
  the origin person is known-named (reject is offered only on known,
  named persons, gui-design §4.2); `accept_faces` confirms rejected
  faces (no longer skips them, gui-design §4.3 / #480 D2); and
  `assign_person` may rename a bin person **out** of the `RejectedN`
  family while a rename **into** it stays reserved (#266) — removal of
  the family stays gated (§4.13/§4.60).
- `connect()` serves one pooled connection per database path (opened
  once per process, guarded by the `POOL` mutex); reads reuse it and
  mutations run **one transaction** and commit. The pool keeps being
  served for a file replaced on disk until the app restarts — the
  drop-and-recreate policy implies a restart.
- **Lock poisoning never bricks the surface:** the pool, the
  `data_version` probe and the cluster cache each serialise behind a
  process-global `std::Mutex`. A PANIC while one of them is held
  (rusqlite errors are `Err`s, never panics — a panic means a real bug
  in DB code) would otherwise turn every subsequent DB command into a
  permanent "lock poisoned" error. All three lock helpers recover via
  `PoisonError::into_inner()` (the pooled connections / cache contents
  are still valid) and log a diagnostic — the app degrades to retrying
  the buggy call, not to a dead database. Regression tests poison each
  static in a holder thread and assert the recovered lock serves a full
  `connect()`.
- **The commands' blocking bodies run on the runtime's blocking pool:**
  every DB-backed / heavy command is `async fn` so the UI main thread
  stays free, and its body moves onto the runtime's dedicated BLOCKING
  pool via `lib.rs`'s `run_blocking` — an `async fn` body would
  otherwise run on the async runtime's WORKER threads, where blocking
  rusqlite/blob-copy/fs work starves the other tasks (a 32 MiB
  `get_image_batch` copy would tie up a worker and stall every other
  command behind it). A body's `Err` travels through; a panicking body
  becomes an Err, the same degradation the poison recovery gives the
  locks. The `db::POOL` serialisation is kept: the one-operator UI is
  serial, so head-of-line blocking behind the pool lock is not a real
  bottleneck — the bounded-connection-pool / per-command-connection
  alternative would change the documented pool semantics (the
  gate-once open, the replaced-file-served-by-old-pool policy) and add
  write-lock contention windows against the importer for no measured
  need. `Paths` is `Clone` so a spawned body owns its resolved paths.
  Unit tests pin `run_blocking`'s result and panic-to-Err paths.
- The pooled connection sets `PRAGMA foreign_keys = ON` explicitly —
  the DDL's `PRAGMA` only affects the session that created the file. The
  read-only probes (`data_version`, `has_schema`) need no FK enforcement.
- The pooled connection also sets `PRAGMA cache_size = -64000` (64 MiB
  page cache, #453) on first open. `cache_size` is **per-connection and
  NOT persisted in the file** — unlike `journal_mode = WAL`, the DDL
  cannot carry it — and SQLite's 2 MiB default is ~0.03% of a multi-GB
  faces.db. The pool holds each connection for the process lifetime, so
  the enlarged cache stays warm for the whole session (a replaced-on-disk
  file keeps the old connection — same restart policy). The read-only
  probes need none (single stamp read).

## 4. Mutation machinery

Every mutating command follows the same shape (gui-design §4.8):

1. **validate** (name rules, group-path rules, membership preconditions)
   — fail with a message string before touching anything;
2. **mutate** the core rows in one transaction — batch-shaped, not
   per-row: seq assignment runs as one `UPDATE … FROM` statement per
   `(person, description_key)` group (base `MAX(seq)` + `ROW_NUMBER()`
   in id order, gap-proof F5 semantics preserved), and person
   existence checks are one up-front `IN (…)` fetch, not a per-id
   `COUNT(*)` in a loop;
3. **maintain derived state** for every affected person, still inside
   the transaction: `refresh_person_names` (§4.7 name derivation, one
   UPDATE), `backfill_primary` (§4.5 machine rule when the slot is empty
   or stale), `recompute_refcrops` (§4.6 per-appearance top-N, `pinned`
   rows keep their `seq` slots, compare-and-skip — identical rows are
   never rewritten);
4. commit; the command returns a `Delta` — the touched rows plus the
   change stamps — which the GUI applies locally. The delta is built
   AFTER the commit by `delta_after()`: person rows for the affected
   persons (with counts/groups), all faces of any person whose names
   were re-derived (`refresh_person_names`), the directly-touched
   face/image rows, and any removed person ids (`removed`) or face ids
   that left the visible snapshot (`removedFaces`). `delta_after()`
   reads the stamp before (`v1`) and after (`v2`) the write and carries
   both: `base = v1` and `version = v2`. Staleness is exact: the GUI
   compares `base` against the stamp of the state it has applied
   (`Snapshot.version`, or the previous delta's `version` in a
   sequential plan) — a mismatch means an external write landed *before*
   this command's pre-read and the delta cannot cover it, so the GUI
   falls back to a full `get_snapshot()`; `v2 > v1 + 1` (`drifted`) means
   the external write landed *between* the pre-read and the commit.
   Either flag is sufficient on its own; together they close the
   single-interleaved-write gap of the count-only check (a zero-row
   write never moves the stamp, so `base` — not `version` — is the
   sound comparison). The delta covers every deletion the command
   performed: person ids removed by the §4.27 sweep and the exact-name
   `Rejected` split ride `removed`, and the rotation commands read
   their delta face ids *inside* the transaction (an image-scoped UPDATE
   always reaches faces a pre-tx read missed). A full snapshot is still
   used for cold load, the focus/visibility reload (`get_data_version`
   gate), and import completion.

The stale-shell sweep (gui-design §4.27) rides the writers that can
empty a person — `snapshot()` itself is a pure read. Its predicate is
zero **visible** faces (`state != 'discarded'`): a `RejectedN` whose
only faces are discarded is a shell (Delete's reject half re-homes
discarded faces onto bins), and deleting it releases the discarded
faces' `person_id` as well as their `provisional_person_id`. The
tree's bulk *Move to group…* (`move_persons_to_group`) carries the
same #480 parity as `move_persons_between_groups`: a `RejectedN` is
groupable; only *Remove* stays refused for the family (rename out
first). `scripts/check_consistency.py` (§11, `docs/scripts-design.md`)
reports and `--fix`es the same shells on demand.

**Read-modify-write atomicity:** the rotation commands
(`rotate_image`, `rotate_images`, `rotate_face`) read a `rotation` column
and write back `current + delta`; the flip commands (`flip_image`,
`flip_images`) read an `inversion` column and write back the toggled lr/tb
bit (the image flip cascades the same bit to every crop, §4.32). The read
and the write stay in **one deferred transaction**: a concurrent importer
write landing between the read and the update would otherwise be silently
overwritten (the `rotation` column is the geometric key the importer lands
harvested angles in, §7). A deferred tx that reads then writes instead
fails with `SQLITE_BUSY` on a stale snapshot, so the update is never lost
silently.

Helpers: `affected_persons()` collects the person ids a mutation
touched (before *and* after — moves have an origin and a destination),
`recompute_person()` is the per-person bundle of steps 3. Helper SQL is
built with `ids_list()` for `IN (…)`, so id lists never interpolate user
text. `ids_list()` takes a **non-empty** slice — an empty one would emit
`IN ()` (invalid SQL), so every caller guards and a `debug_assert!` makes
the contract loud in test/debug builds for a caller that forgets.

**NULL-safety contract:** derived-state queries must tolerate absent
derived values (`primary_face_id IS NULL` on a fresh or harvested
person) — see `docs/schema-design.md` §5.

**Hard delete — `remove_images()`** (#449, gui-design §4.63): the only
command that removes image rows. It deletes the targeted `images` rows in
one transaction — `faces` and `image_paths` ride their `ON DELETE CASCADE`,
so every face of a removed image leaves with it — then runs the same
affected-person derived-state pass (step 3): a person emptied of all its
faces keeps its seat unless the §4.27 sweep reclaims the `UnknownN`/
`RejectedN` shell. The `imports` run rows and the image files on disk are
never touched. The delta carries the removed image ids beside the cascaded
`removedFaces`, so the GUI drops the rows locally. The §4.63 rematch scope
extension needs no backend change — `rematch_faces()` already takes an
arbitrary face-id scope (§6).

## 5. Reads & blobs

- `snapshot()` is the one big read: persons (+groups, counts), faces,
  images, imports — all data queries in **one read transaction** after
  the version stamp, so an importer commit cannot land between two
  queries and produce a torn snapshot stamped with the old version
  (#517). The GUI uses it for cold load,
  the focus/visibility reload and import completion; mutations carry a
  delta instead (§4). It is **pure**: the stale-shell sweep (gui-design
  §4.27) rides the writers that can empty a person (assign/merge,
  reject-moves); named persons are never swept.
- **The `data_version` probe is READ-ONLY:** it fires on every GUI
  focus/visibility event and opens with `SQLITE_OPEN_READ_ONLY`, so it
  never materialises an empty `FACES_DB` as a side effect and a
  missing database reports "cannot open" (the GUI's `refreshIfChanged`
  already swallows the error — nothing to sync while the no-DB screen is
  up). The cached read-only probe still observes every other
  connection's commits (`PRAGMA data_version` is a database-level
  counter). `has_schema` opens the same way.
- Image/face content lives in the DB as BLOBs and leaves as **raw
  bytes**: `get_image_batch` answers one framed `WHOTIMG` container per
  call (`tauri::ipc::Response` → ArrayBuffer → Blob URLs in the
  webview), the frontend coalesces each render-commit's image requests
  into one call per kind and caches the URLs by `face_id`/`image_id`
  (content is immutable; per-kind LRU caps revoke evicted Blob URLs).
  The batch's two passes (lengths, then bytes) run in **one read
  transaction** — a single snapshot, so a concurrent importer commit
  can't land between them and misalign the frame offsets (the importer
  is a separate process; the pool mutex only serialises in-process
  commands). `get_refcrops` derives its filenames at read from the face
  and carries no pixels (rows are metadata) — the detail strip loads
  crops through the same pipeline. `open_image` resolves the image's
  **recorded locations** — `images.primary_path` then the `image_paths`
  alias set — and hands the **first path that exists on disk** to the
  opener plugin; recorded paths that all miss are an error naming them.
  Only when no location is recorded at all (BLOB-only) does it write
  `images.preview` to a unique, magic-sniffed temp file and hand that to
  the opener plugin, returning a short status string the frontend
  surfaces as a quiet info toast (gui-design §3).
- `person_face_clusters` (gui-design §4.9, #457) clusters a person's
  eligible faces by **best-matching reference set**: it derives the
  person's reference sets on the fly — per `(person, description)`
  group, the top `refcrop_n` faces by `confidence` (detection score —
  the #456 gate) from the named-confirmed / Unknown-non-rejected pool —
  scores every eligible face against all of them by **max cosine**
  (threshold from the caller, `cluster_threshold`, default 0.40), and
  returns one entry per winning set (its description key, or `null` for
  the trailing No-match entry; entries ordered best-first, No-match
  last) with per-face `sim` (best cosine) and `mean` (mean cosine over
  the winning set's vectors). Linear pass — **no cache**: the O(n²)-
  linkage LRU and its fingerprint are gone with the single-linkage
  algorithm. Read-only display aid; it writes nothing.
- `face_similarities` returns one row per **non-discarded** face of a
  person — every link status, **rejected included** — with its cosine
  similarity against the primary-face reference (gui-design §4.9, #454:
  the Description and Status groupings' within-section ordering).
  Reference selection (primary, else highest confidence) and clean rules
  (primary `1.0`; missing/empty embedding and non-finite cosine `0.0`),
  one O(n) pass against the reference vector. **Unchanged by #457**: the
  within-section ordering stays primary-based; the reference-set
  scores (formerly the Accuracy grouping, removed #544) do not feed it.

## 6. Embeddings math

- `l2_vectors()` loads `face_embeddings.vector` BLOBs as little-endian
  `float32[dim]`; the stored vectors are L2-normalised (schema-design
  §6), so cosine is a plain dot product. A blob whose byte length is
  **not a multiple of 4** is treated as **no vector** for that face (a
  diagnostic is logged): the
  face participates as "no embedding", the same 0.0 path a face without
  an embedding takes. `resolve_rejected_clusters`' bin vectors apply the
  same skip, so one corrupt row never holds a person's whole similarity
  view or a reject/re-home involving that face hostage.
- `cosine()` is a dot product over the normalised vectors (identical
  maths to `import_roll.py`'s `associate` — same corpus rules, see
  gui-design §4.12).
- Matching runs in bulk per call; ~10k faces × 512 dims is trivially
  fast in f32 — no index, no precomputation, by design (gui-design §2).
- `rematch_faces()` is the GUI-side twin of the importer's
  `load_known_corpus` + best-match (gui-design §4.62): it scores each
  eligible provisional face against the named persons' confirmed vectors
  only — filtered per `(person, description)` to the **top `refcrop_n`
  by detection confidence** (#456, the importer's gate) — at
  `cluster_threshold`, and moves the winners while keeping them
  provisional. Eligibility (#446) is provisional + not discarded + an
  **active** owner — `UnknownN` **or named** — because the corpus may have
  grown since the roll was imported; the reserved-prefix test is not part
  of it. A face whose best match is its own person **and** appearance group
  is a no-op (§4.47): considered, never counted as `matched`, and its
  `seq`/description untouched. It never clusters, never creates a person,
  never compares `Unknown`-against-`Unknown`, and the sweep only reclaims
  `UnknownN`/`RejectedN` shells — a named person emptied of its provisional
  faces is never swept. The result is the usual `Delta` flattened beside
  `considered`, `matched` and the per-target `by_person` counts the info
  toast reports.

## 7. Import runner

Behaviour rules: gui-design §4.36. Structure:

- **`importer.rs`** owns everything process-related; no SQL, no Tauri
  types beyond what the commands need.
- **`ImportOptions { roll_dir, dry_run, all, reimport, gpu, threshold, det_threshold, refcrop_n, recursive, create_db }`**
  (serde, camelCase over IPC) maps 1:1 onto the
  `import_roll.py` CLI; `build_args()` renders the flag vector
  (deterministic order: mode flags, `--threshold`, `--det-threshold`,
  `--refcrop-n`, the directory) and
  refuses `create_db && dry_run` before anything spawns; a `threshold`
  or `det_threshold` outside `[0, 1]` (NaN/inf included) is rejected the
  same way, and so is a `refcrop_n` below 1 (`refcrop_n` gates the #456
  top-N corpora; the GUI passes the `refcrop_n` setting, the script's
  CLI default is 5; `det_threshold` is the §4.12 detection-side quality
  gate, default 0.51, passed from the matching-named setting).
  `reimport` (the script's re-import pass — the per-image rules are
  gui-design §4.47) renders between `--all` and `--gpu` and is validated
  like the other combos: `reimport && create_db` is refused — the rework
  pass re-detects and re-links images whose `content_hash` is already in
  the database, so re-importing against a freshly created database would
  rework nothing by definition; the configuration is refused before any
  process spawns. A re-import with `--dry-run` stays legal (compute
  everything, write nothing).
- **Script resolution** (packaging-design §5): `resolve_script(mode,
  root, resource_dir)` returns the child's `(script, cwd)` — repo mode
  `<root>/scripts/import_roll.py` with cwd = repo root (unchanged);
  installed mode the bundle's copy under the Tauri resource directory
  with cwd = the resource root, so the script's own `PROJECT_ROOT`
  (parent of its `scripts/`) is the resource root, where
  `database/schema.sql` sits beside `scripts/` (`--create-db` works
  from a package). `start_import` feeds `app.path().resource_dir()` in
  installed mode; installed mode without a resource directory is the
  honest error, never a silent fallback. The resource directory is a
  parameter, so both modes are testable without the Tauri runtime.
- **`ImportState`** — the child handle, start `Instant`, the
  `Option<i32>` exit code and the `killed` marker, guarded by the single
  `Mutex` in `ImportRunner` (the `AppState` slot). Lines live in ONE
  rolling window shared
  with the readers (`Arc<Mutex<LineWindow>>` — combined stdout+stderr,
  capped at `MAX_LINES = 5000`): every line carries an absolute index
  (the count of lines produced so far); when the window is trimmed the
  oldest lines are dropped and the drop is **counted**, so the window's
  first line is at absolute index `dropped` and `dropped + lines.len()`
  is the absolute count of lines produced. Two reader threads (stdout,
  stderr) push lines into the window; `start_import` refuses while a
  live child exists (`an import is already running`) and resets the
  window on a fresh run.
  The runner is poison-safe like the DB locks: a PANIC while the state
  or the shared line buffer is held recovers via `into_inner` (the log
  is the user's only import visibility; a fake `running:false` on a
  poisoned state lock would let a live import be double-started). A
  `try_wait` ERROR (the child's state unreadable — it may be ALIVE) is
  treated like a stop: kill + wait, the `killed` flag set, and a
  `[whot]` line in the log — never a dropped child reported as
  `running:false`.
- **Interpreter**: `WHOT_IMPORT_PYTHON` env var, else `python3`; script
  path `<root>/scripts/import_roll.py`, cwd `<root>` — the script
  resolves `.env`/DB itself from the project root, exactly like a
  terminal run (scripts-design §8).
- **`scan_import_dir(path)`** — a **recursive** walk (hidden directories
  skipped, bounded depth 32 against symlink cycles) over the script's
  exact `IMAGE_SUFFIXES`, **early-exit on the first image**: the GUI
  contract is a boolean `≥ 1 image anywhere beneath it` (the full count
  is never displayed, so a huge tree costs one hit), and the GUI treats
  `true` + no snapshot match as "not yet imported" (gui-design §4.36
  trigger — rolls live in sub-folders, so the walk is recursive;
  a one-level probe would misread them as empty).
- **`get_import_info()`** answers `{ db_path, db_exists }` — the resolved
  database path and whether a usable schema is present (`has_schema`,
  read-only). The import pane headers with it; a failed initial snapshot
  load uses `db_exists: false` to offer the first-run create+import flow
  instead of the raw error (gui-design §4.36).
- **`get_import_status(since)`** returns
  `{ running, killed, exit_code, elapsed, next_since, dropped, lines }`
  — the GUI polls and appends; no event plumbing. The pane polls at
  300 ms while a run is live, drops to a 2.5 s heartbeat when idle, and
  backs off by doubling (capped at 30 s) while the call keeps failing.
  The absolute-cursor contract:
  - `next_since` is the **absolute index one past the last line produced**
    (`dropped + lines.len()`), monotonic for the whole run — the pane's
    cursor always advances, however many lines are dropped.
  - `dropped` is the **absolute index of the first line currently in the
    window** — the number of lines dropped from the capped buffer since
    the run started (or the run's reset).
  - `lines` is the slice of the window with absolute index
    ≥ `max(since, dropped)`. When `since < dropped` the pane has
    fallen behind the window; the missing lines are gone and the pane
    marks the gap (it must not invent them).
  The window is the user's only visibility into the import, so a gap is
  **always** surfaced to the pane, never silent.

## 8. Testing

- `src-tauri/tests/workflow.rs` — integration tests build a fixture DB
  **from `database/schema.sql`** (never a committed binary DB), then
  exercise the `db::` functions end-to-end: assign/reject/primary/
  refcrop/group flows and their derived-state consequences, the
  reference-set clustering and the #456 top-N corpus gate (#457), plus
  the command-surface and lock-poison pins.
- `src-tauri/tests/importer.rs` — arg building (flag order, the
  `--create-db`+`--dry-run` refusal), `scan_import_dir` over a temp tree
  (a level-2 image IS found — the walk is recursive), `resolve_script`
  per mode (repo / installed / installed-without-resource-dir),
  and a real child-process lifecycle against a stub script (start →
  `get_import_status` drain → exit code; kill → `killed`).
- `test/test_packaging.py` (repo-level pytest) — the bundling contract
  (packaging-design §8): the resource map carries the user-facing
  script set + import closure + DDLs + manual + licence texts, no
  dev-only leak, the templates agree on the `~/.config/whot` defaults,
  and the version matches across the three manifests.
- `src-tauri/tests/config_paths.rs` — repository vs installed path
  resolution: `.env` parsing/expansion, first-use copy, the `env`
  object and its round-trip.
- `src-tauri/tests/open_image_paths.rs` and `open_roll.rs` — the
  `open_image` and `open_roll` location resolution over a fixture DB.
- `src-tauri/tests/perf216.rs` — opt-in benchmark against a copy of a
  real `faces.db`; every test skips when the copy is absent, so the
  regular run is unaffected.
- Run with `(cd src-tauri && cargo test)`; the Tauri context embeds
  `dist/`, so `npm run build` once on a fresh clone first (README
  § Tests).
- Python-side behaviour shared with the scripts (corpus/numbering
  rules) is covered by the `test/` suite; each side must pass before a
  commit (AGENTS.md).
- **GUI contract suite** (`test/gui-mock/`): `gui_check.py` runs
  against the mocked backend in **WebKitGTK** by default — the engine
  the Tauri app actually ships, so engine-specific rendering bugs are
  caught by the suite instead of a human — via
  `webkit_tester.py` (Selenium `Remote` → the system `WebKitWebDriver`
  binary, a `WebElement` subclass fixing WebKit's broken `getElementText`
  and its pre-dispatch occlusion check, one driver process per run — no
  leaked sessions). The suite's snapshot is **sanitized at dump time**
  (`test/gui-mock/README.md` → Sanitization): no personal names,
  surnames, notes or home paths survive, so the test corpus is sharable
  (the suite is corpus-agnostic: no check hardcodes a person or group
  name; C23 discovers its drag-drop scenario in the loaded snapshot).
  Firefox remains a supported choice (true headless):
  `WHOT_GUI_DRIVER=firefox` uses the personal firefox-testing skill,
  resolved from `WHOT_FIREFOX_SKILL` (default `~/.pi/agent/skills/
  firefox-testing`). WebKit has no headless mode — it needs a display
  (a desktop `DISPLAY`, or a **private virtual display** when the
  session is remote/idle: Xvfb, or Xvnc — `Xvnc :123 -geometry
  1600x1000 -depth 24 -SecurityTypes None` — since an idle
  GNOME/Xwayland compositor suspends `requestAnimationFrame` and the
  grid's incremental mount never grows); both drivers must pass
  before a commit.
