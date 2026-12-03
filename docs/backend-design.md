# WhoT Backend Design — Rust / Tauri

**Version: 2.9** (#359; v2.8 #343) (major.minor per `AGENTS.md`; major = new feature,
minor = change/correction)

This document describes the **current state only** — no change
history, no was-broken narratives. Revision history lives in the GitHub
issues; the version above is bumped with every change and referenced in
the closing comment of the issue(s) it implements.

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
  workflow.rs  # integration tests against a fixture DB built from schema.sql
  importer.rs  # arg building, scan, real child-process lifecycle
```

- **`lib.rs`** holds one `#[tauri::command]` fn per operation; each is a
  one-liner: resolve `Paths` from `AppState`, delegate to `db::*`,
  map the error to `String` (Tauri's error channel). No SQL, no logic.
  The full command list with signatures is in `README.md` — the code
  (`generate_handler![]` list) and the README must agree.
  #218: every DB-backed / heavy command is declared `async fn` so Tauri
  runs it on the async runtime's thread pool instead of the UI main
  thread (argument shapes and TS-side `invoke` calls are unchanged; the
  runner-mutex/config-file exceptions are guarded by the
  `commands_run_off_the_main_thread_218` workflow test). #343: the
  blocking bodies then run on the runtime's dedicated BLOCKING pool
  (`run_blocking`) instead of the worker threads — see §3's
  blocking-pool bullet. #323:
  `get_data_version` LEFT the sync exceptions — its first probe open
  per path is a real connection open with a 5 s `busy_timeout` (DB I/O
  that can stall the UI main thread while the importer holds the write
  lock), so it is `async fn` like the rest of the DB surface.
  #219: every mutating command returns a `db::Delta` (the touched
  rows + the new change stamp) instead of `()`/`i64` — the GUI applies
  the diff locally instead of re-fetching the whole snapshot. Read-only
  commands (`get_snapshot`, `get_refcrops`, `get_image_batch`, …) and
  the config-only `get_settings`/`set_settings` are unchanged.
- **`db.rs`** owns every query and every rule implementation. If a
  behaviour question arises, `db.rs` + gui-design §4 are the answer;
  nothing may embed SQL elsewhere (`main.rs` included).
- **`AppState`** carries `paths: Result<Paths, String>` — resolution
  happens once at startup; until it succeeds every command fails with
  the resolution error instead of panicking. It additionally carries the
  `import: Mutex<ImportState>` slot (§7 below).

## 2. Paths & configuration

`Paths::resolve()` has two modes. **Repository mode** mirrors
`import_roll.py` and is unchanged from 1.x:

1. `WHOT_ROOT` env var, if set — absolute override.
2. Else walk up from the cwd looking for a `.env` **file** or a `data/`
   directory (`.env` alone suffices — every key has a default, and a
   fresh clone has no `data/` yet).
3. Parse `.env` (`KEY=VALUE`, `${VAR}` references resolved against other
   `.env` keys first, then the process environment, 4 passes — same
   algorithm as the Python `load_env`s), then read `FACES_DB` (default
   `data/faces.db`) and `CONFIG_FILE` (default `config/whotrc.json`),
   joined onto the root. `Paths` keeps the resolved `root` itself
   (the importer locates `scripts/import_roll.py` and sets the child
   process's cwd there). A `.env` present in repo mode is the
   environment source of record — whotrc's `env` object (below) is
   NOT read there; when `.env` exists it wins (#302's fallback rule).

**Installed mode** (#301, #302) — no `WHOT_ROOT`, and the walk-up finds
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
   (`config/whotrc.default.json`, `include_str!`) so every bundle
   (AppImage, macOS, Windows) carries it without resource-dir
   plumbing. A dev build with neither source present creates no file
   (`Settings::default()` applies — the first-run flow writes one on
   the first settings save).
5. The environment keys come from whotrc's `env` object (below):
   `FACES_DB` (default `data/faces.db`) resolves a relative path
   against the app data home `~/.local/share/whot`
   (`$WHOT_DATA_DIR` overrides; `$XDG_DATA_HOME` honoured). `Paths.root`
   in installed mode is that data home — the importer child spawn
   finds no scripts there and fails with its normal not-found error
   (packaging the scripts is a separate concern; #301 scopes the
   config only).

### The `env` object (#302)

whotrc.json carries the machine's environment keys in a nested `env`
object — the same keys `.env` held (`DATA_DIR`, `CONFIG_DIR`,
`FACES_DB`, `HARVEST_DB`, `CONFIG_FILE`, `INSIGHTFACE_PATH`,
`DEFAULT_IMAGES_DIR`, `ARCHIVE_DIR`, `DIGIKAM_DB`,
`DIGIKAM_RECOGNITION_DB`, `LR_CATALOG`, `LR_SIDECARS_DIR`, `PATH_MAP`):

```json
{ "env": { "DATA_DIR": "${HOME}/.local/share/whot/data",
           "FACES_DB": "${DATA_DIR}/faces.db" } }
```

`${VAR}` expansion is the SAME algorithm both parsers already
implement for `.env`: references resolve against other `env` keys
first (4 passes), then the process environment; unresolvable
references stay literal. `Settings` round-trips the object
(`#[serde(default)] pub env: BTreeMap<String, String>`): `set_settings`
rewrites it verbatim, so a GUI settings save never clobbers it (the
setup dialog that edits it is #303). The bundled
`config/whotrc.default.json` carries ONLY an `env` object — GUI keys
keep the absent-means-default semantics and enter the file on the
first settings save.

Precedence in one line: **CLI flags → `.env` (repo mode) → user
whotrc `env` → built-in defaults.**

`get_config_info` (#303) reports the resolution as it was resolved at
startup — `{mode: "repo"|"installed", configPath, dbPath,
envSource: "dotenv"|"user-config"|"none",
configError: string|null}` — carried on `Paths` itself (`repo_paths`
reports `dotenv` when the root's `.env` exists, else `none`; installed
mode reports `user-config` when the user whotrc exists after the
first-use copy, else `none`); the environment dialog's header
(gui-design §4 rule 52) renders it. `configError` (#322) is `Some`
when the settings file exists but does not parse — the exact condition
under which `get_settings` falls back to the defaults (#44) — so a
malformed whotrc.json is surfaced in the dialog instead of vanishing
behind the default values; a missing file (first run) is `None`. It is
re-read at call time, not only at startup.

GUI settings are **not** in the database: `get_settings`/`set_settings`
read and write the resolved whotrc.json (`config/whotrc.json` in repo
mode — path from `CONFIG_FILE` in `.env`; `~/.config/whot/whotrc.json`
in installed mode)
(`{cluster_threshold, refcrop_n, face_filter, cluster_group,
merge_name_distance, merge_suffix_aliases, image_viewer,
directory_viewer}` with defaults
`0.40 / 5 / "all" / "accuracy" / 2 / [] / "" / ""`), creating it on
first write. `image_viewer` / `directory_viewer` (#273) override the
opener plugin's system default for the *Open in system viewer* /
*Open roll path* entries (gui-design §3); empty means "system
default".
A legacy `show_rejected` key is ignored (unknown field — the setting
is the 4-state `face_filter`, gui-design §4.10).

## 3. Connection & schema gate

- `connect()` opens SQLite with `foreign_keys = ON` and immediately runs
  `check_schema`: exact match against `SCHEMA_VERSION` (currently
  `'1.9'`, equal to `database/schema.sql`'s marker row) — a mismatch is
  refused: a stale `'1.6'` marker is pointed at
  `scripts/fix_status_groups.py` (gui-design §4.35) — and since #324
  the remedy says the script **only reaches v1.7**, naming the
  remaining v1.7→v1.8→v1.9 in-place steps in the `schema.sql` header
  (plus the export→recreate→restore alternative), so the message no
  longer promises the script alone completes the upgrade; anything
  else is pointed at recreate instructions. Never worked around
  (no migrations; `docs/schema-design.md` §5).
- The derived-state machinery of `db.rs` (names, primaries, refcrops)
  additionally owns the **status seats** and the **`RejectedN`
  cluster-person family** (#266) — behaviour rules in gui-design §4.35; both are
  writer-maintained like the rest of the derived state (no triggers,
  schema-design §4). The legacy single bin `Rejected` is retired by the
  one-shot idempotent split that rides the reject writers.
- Reads that only need one row batch use short-lived connections;
  mutations open one connection, run **one transaction** and commit.
- **Lock poisoning never bricks the surface** (v2.2, #318): the pool,
  the `data_version` probe and the cluster cache each serialise behind
  a process-global `std::Mutex`; a PANIC while one of them is held
  (rusqlite errors are `Err`s, never panics — a panic means a real bug
  in DB code) used to turn every subsequent DB command into a
  permanent "lock poisoned" error until the app restarted. All three
  lock helpers now recover via `PoisonError::into_inner()` (the
  pooled connections / cache contents are still valid) and log a
  diagnostic — the app degrades to retrying the buggy call, not to a
  dead database. Regression tests poison each static in a holder
  thread and assert the recovered lock serves a full `connect()`.
- **The commands' blocking bodies run on the runtime's blocking pool**
  (v2.8, #343): #218 declared every DB-backed / heavy command
  `async fn` so the UI main thread stays free — but an `async fn`
  body executes on the async runtime's WORKER threads, where blocking
  rusqlite/blob-copy/fs work starves the other tasks (a 32 MiB
  `get_image_batch` copy tied up a worker and stalled every other
  command behind it for its duration). Every such command now moves
  its body onto the runtime's dedicated BLOCKING pool via
  `lib.rs`'s `run_blocking` (a body's `Err` travels through; a
  panicking body becomes an Err, the same degradation the poison
  recovery gives the locks). The `db::POOL` serialisation is KEPT:
  the one-operator UI is serial, so head-of-line blocking behind the
  pool lock is not a real bottleneck — the bounded-connection-pool /
  per-command-connection alternative would change documented pool
  semantics (the gate-once open, the replaced-file-served-by-old-pool
  policy) and add write-lock contention windows against the importer
  for no measured need. `Paths` is `Clone` so a spawned body owns
  its resolved paths. Unit tests pin `run_blocking`'s result and
  panic-to-Err paths.
- All connections set `PRAGMA foreign_keys = ON` explicitly — the DDL's
  `PRAGMA` only affects the session that created the file.

## 4. Mutation machinery

Every mutating command follows the same shape (gui-design §4.8):

1. **validate** (name rules, group-path rules, membership preconditions)
   — fail with a message string before touching anything;
2. **mutate** the core rows in one transaction — batch-shaped, not
   per-row: seq assignment runs as one `UPDATE … FROM` statement per
   `(person, description_key)` group (base `MAX(seq)` + `ROW_NUMBER()`
   in id order, gap-proof F5 semantics preserved), and person
   existence checks are one up-front `IN (…)` fetch, not a per-id
   `COUNT(*)` in a loop (schema v1.9, #220);
3. **maintain derived state** for every affected person, still inside
   the transaction: `refresh_person_names` (§4.7 name derivation, one
   UPDATE, #210),
   `backfill_primary` (§4.5 machine rule when the slot is empty or
   stale), `recompute_refcrops` (§4.6 per-appearance top-N, `pinned`
   rows keep their `seq` slots, compare-and-skip — identical rows are
   never rewritten, #210);
4. commit; the command returns a `Delta` (#219) — the touched rows plus
   the new change stamp — which the GUI applies locally. The delta is
   built AFTER the commit by `delta_after()`: person rows for the
   affected persons (with counts/groups), all faces of any person whose
   names were re-derived (`refresh_person_names`), the directly-touched
   face/image rows, and any removed person ids. `delta_after()` reads
   the stamp before (`v1`) and after (`v2`) the write and carries both:
   `base = v1` and `version = v2`. Staleness is exact (#281): the GUI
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
   performed: person ids removed by the §4.27 sweep and by the legacy
   `Rejected` split ride `removed` (#281), and the rotation commands
   read their delta face ids *inside* the transaction (an
   image-scoped UPDATE always reaches faces a pre-tx read missed). A
   full snapshot is still used for cold load, the focus/visibility
   reload (`get_data_version` gate), and import completion.

The stale-shell sweep (gui-design §4.27) rides the writers that can
empty a person — `snapshot()` itself is a pure read (#208).

**Read-modify-write atomicity:** the rotation commands
(`rotate_image`, `rotate_images`, `rotate_face`) read a `rotation` column
and write back `current + delta`. The read and the write stay in **one
deferred transaction** (#249): `rotate_face`'s old bare `query_row` +
`execute` left a lost-update window — a concurrent importer write landing
between the read and the update was silently overwritten (the `rotation`
column is the geometric key the importer lands harvested angles in,
§7). A deferred tx that reads then writes instead fails with
`SQLITE_BUSY` on a stale snapshot, so the update is never lost silently.

Helpers: `affected_persons()` collects the person ids a mutation
touched (before *and* after — moves have an origin and a destination),
`recompute_person()` is the per-person bundle of steps 3. Helper SQL is
built with `ids_list()` for `IN (…)`, so id lists never interpolate user
text. `ids_list()` takes a **non-empty** slice — an empty one would emit
`IN ()` (invalid SQL), so every caller guards and a `debug_assert!` makes
the contract loud in test/debug builds if a future caller forgets (#249).

**NULL-safety contract:** derived-state queries must tolerate absent
derived values (`primary_face_id IS NULL` on a fresh or harvested
person) — see `docs/schema-design.md` §5.

## 5. Reads & blobs

- `snapshot()` is the one big read: persons (+groups, counts), faces,
  images, imports in a single query pass — the frontend re-fetches it
  wholesale after every mutation. It is **pure** (#208): the stale-shell
  sweep (gui-design §4.27) rides the writers that can empty a person
  (assign/merge, reject-moves); named persons are never swept.
- **The `data_version` probe is READ-ONLY** (v2.4, #321 — parity with
  the #252 `has_schema` fix): it fires on every GUI focus/visibility
  event, and the old `Connection::open` materialised an empty
  `data/faces.db` on a fresh install as a pure side effect of the
  first probe. It now opens with `SQLITE_OPEN_READ_ONLY`, so a missing
  database reports "cannot open" (the GUI's `refreshIfChanged` already
  swallows the error — nothing to sync while the no-DB screen is up);
  the cached read-only probe still observes every other connection's
  commits (`PRAGMA data_version` is a database-level counter, #208).
- Image/face content lives in the DB as BLOBs and leaves as **raw
  bytes** (#212): `get_image_batch` answers one framed `WHOTIMG`
  container per call (`tauri::ipc::Response` → ArrayBuffer → Blob URLs
  in the webview), the frontend coalesces each render-commit's image
  requests into one call per kind and caches the URLs by
  `face_id`/`image_id` (content is immutable; per-kind LRU caps revoke
  evicted Blob URLs). The batch's two passes (lengths, then bytes) run
  in **one read transaction** — a single snapshot, so a concurrent
  importer commit can't land between them and misalign the frame
  offsets (the importer is a separate process; the pool mutex only
  serialises in-process commands, #245). `get_refcrops` derives its
  filenames at read from the face and carries no pixels (rows are
  metadata since schema v1.8, #210) — the detail strip loads crops
  through the same pipeline. `open_image` is the exception (#268): it
  first resolves the image's **recorded locations** — `images.primary_path`
  then the `image_paths` alias set — and hands the **first path that
  exists on disk** to the opener plugin. Only when none exists does it fall
  back to writing `images.preview` to a unique, magic-sniffed temp file and
  handing that to the opener plugin, returning a short status string the
  frontend surfaces as a quiet info toast (gui-design §3).
- `person_face_clusters` computes, per appearance group, single-linkage
  clusters around the primary face (gui-design §4.9) — read-only
  display aid, threshold from the caller (default 0.40). Results are
  cached per `(db, person, threshold)` behind the input fingerprint
  (#211); the cache is **LRU** (#249) — a full clear on the 257th
  distinct key degenerated to recompute-every-time once more than 256
  persons were browsed, so the coldest entry (least-recently-used) is
  evicted instead and the hot set is retained.

## 6. Embeddings math

- `l2_vectors()` loads `face_embeddings.vector` BLOBs as little-endian
  `float32[dim]` and **re-normalises defensively** (schema says
  L2-normalised; a corrupt row degrades to a wrong similarity instead of
  a panic). A blob whose byte length is **not a multiple of 4** is
  treated as **no vector** for that face (a diagnostic is logged, #320 —
  the face then participates as "no embedding", the same 0.0 path as
  #41/#149): before #320 `l2_vectors` bailed, so one corrupt row held
  the person's whole similarity view and every reject/re-home
  involving that face hostage. The bin vectors in
  `resolve_rejected_clusters` already had the skip behaviour — #320
  made the two sites consistent.
- `cosine()` is a dot product over the normalised vectors (identical
  maths to `import_roll.py`'s `associate` — same corpus rules, see
  gui-design §4.12).
- Matching runs in bulk per call; ~10k faces × 512 dims is trivially
  fast in f32 — no index, no precomputation, by design (gui-design §2).

## 7. Import runner

Behaviour rules: gui-design §4.36. Structure:

- **`importer.rs`** owns everything process-related; no SQL, no Tauri
  types beyond what the commands need.
- **`ImportOptions { roll_dir, dry_run, all, reimport, gpu, threshold, recursive, create_db }`**
  (serde, camelCase over IPC) maps 1:1 onto the
  `import_roll.py` CLI; `build_args()` renders the flag vector
  (deterministic order: mode flags, `--threshold`, the directory) and
  refuses `create_db && dry_run` before anything spawns.
  `reimport` (#278, exposing the script's re-import pass — the
  per-image rules are gui-design §4.47) renders between `--all` and `--gpu` and is validated like the
  other combos: `reimport && create_db` is refused — the rework pass
  re-detects and re-links images whose `content_hash` is already in the
  database, so re-importing against a freshly created database would
  rework nothing by definition; the configuration is refused before any
  process spawns. A re-import with `--dry-run` stays legal (compute
  everything, write nothing).
- **`ImportState`** — the single `Mutex`-guarded slot in `AppState`:
  `idle`, or the child `pid`, start `Instant`, the eventual `Option<i32>`
  exit code / `killed` marker. Lines live in ONE rolling window shared
  with the readers (`Arc<Mutex<LineWindow>>` — combined stdout+stderr,
  capped at `MAX_LINES = 5000`): every line carries an absolute index
  (the count of lines produced so far); when the window is trimmed the
  oldest lines are dropped and the drop is **counted**, so the window's
  first line is at absolute index `dropped` and `dropped + lines.len()`
  is the absolute count of lines produced. Two reader threads (stdout,
  stderr) push lines into the window; `start_import` refuses while a
  live child exists (`an import is already running`) and resets the
  window on a fresh run.
  #323: the runner is poison-safe like the DB locks (#318) — a PANIC
  while the state or the shared line buffer is held recovers via
  `into_inner` (log line lost on a poisoned buffer was the user's only
  import visibility; a fake `running:false` on a poisoned state lock
  would let a live import be double-started). A `try_wait` ERROR (the
  child's state unreadable — it may be ALIVE) is treated like a stop:
  kill + wait, the `killed` flag set, and a `[whot]` line in the log —
  never a dropped child (the old code dropped it, reporting
  `running:false` for a live import).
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
- **`get_import_status(since)`** returns
  `{ running, killed, exit_code, next_since, dropped, lines }` — the
  GUI polls and appends; no event plumbing, the poll interval is 300 ms.
  The absolute-cursor contract (#359: the old index-into-a-front-trimmed-
  buffer contract froze the log once the cap kicked in — the pane's
  `since` cursor no longer matched the trimmed window, so every poll
  returned an empty slice while the child was still printing):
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
  refcrop/group flows and their derived-state consequences.
- `src-tauri/tests/importer.rs` — arg building (flag order, the
  `--create-db`+`--dry-run` refusal), `scan_import_dir` over a temp tree
  (a level-2 image IS found — the walk is recursive),
  and a real child-process lifecycle against a stub script (start →
  `get_import_status` drain → exit code; kill → `killed`).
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
