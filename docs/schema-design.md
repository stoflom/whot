# WhoT Database Schema Design

**Version: 3.0** (major.minor per `AGENTS.md`; major = new feature, minor =
change/correction)

Split out of `docs/gui-design.md` (v3.16). Revision history lives in the
GitHub issues; the version above is bumped with every change and
referenced in the closing comment of the issue(s) it implements.

The **DDL is normative**: `database/schema.sql` (faces.db) and
`database/harvest_schema.sql` (harvest staging). This document explains
the design decisions behind it — it never restates column lists; read the
DDL for those. Behaviour rules for what the columns *mean* during
operations are `docs/gui-design.md` §4; the harvest staging schema is
specified in `docs/scripts-design.md` §8.2 (not repeated here).

## 1. The two databases

| Database | DDL | Version row | Lifetime |
| --- | --- | --- | --- |
| `faces.db` | `database/schema.sql` | `'2.0'` | long-lived; **dropped & recreated** on structural schema change; semantic changes ship as a one-off data fix (§5) |
| harvest staging | `database/harvest_schema.sql` | `'1.2'` | created fresh by every `harvest_legacy.py` run; consumed once by `import_harvested.py` |

The harvester never touches `faces.db` (scripts-design §8 H2); the
importer writes only a **vacuumed copy** of it (scripts-design §9 J1).

## 2. faces.db — table roles

One line each; the DDL carries the columns.

- `imports` — one row per roll import; faces/images reference it
  (`first_import_id`/`last_import_id`, `detected_in_import_id`) so the
  Rolls view can group by run (UTC, same clock as the scripts).
- `images` — one row per distinct **content** (see §3); decode
  dimensions, state, orientation/inversion, thumbnail/preview BLOBs.
- `image_paths` — mutable paths as an *attribute set* of the image
  (paths are regarded as mutable; content is identity).
- `faces` — rectangle + lifecycle columns; `name`/`seq` are **derived**
  (§4); per-image rectangle is the face identity (§3).
  `description_key` mirrors `description` normalised (`''` for NULL) so
  the seq-group key is indexable (v1.9, #220).
  `provisional_person_id` records the import-time person (v2.0, #395) so
  **Revert** can restore it; `reassigned` is gone (it was write-only —
  `link_status` already protects user verdicts). `state='discarded'` is
  now written by the face **Delete** action (gui-design §4.58) and read
  as an exclusion everywhere.
- `face_embeddings` — one vector per `(face_id, model)`; storage in §6.
- `persons` — name is unique and **reserved** at the edges: `UnknownN`
  for importer clusters and the `RejectedN` cluster-person family
  (`^Rejected\d+$`, plus the retired exact name `Rejected` — #266,
  gui-design §4.35); optional
  `primary_face_id` (nullable — see §5) with `primary_pinned`.
  `state='deleted'` is the soft-delete marker (v2.0, #400): the row,
  groups, refcrops and faces survive, working queries use the
  `v_persons_active` view (or the same `state != 'deleted'` filter), and
  the tree owns the derived `Deleted` seat (gui-design §4.60).
- `person_groups` — `|`-paths, one row per membership; the person tree
  is *derived* from these paths (gui-design §3), never stored. **At least
  one row per person is invariant** (gui-design §4.35): the three
  status seats (`New`/`Accepted`/`Rejected`) are system-written
  fallbacks for unfiled/rejected state, so *zero rows* is impossible —
  `path` is `NOT NULL`; the "no group" state does not exist — the
  seat system is writer-owned, asserted by the fix script, documented
  in the DDL.
- `person_refcrops` — per-appearance reference faces; `pinned` rows are
  manual and survive recompute (gui-design §4.6). Schema v1.8 (#210):
  the row is metadata — the crop and the filename derive at read from
  the referenced face (`faces.preview`, `faces.name || '-' || seq ||
  '.jpg'`).
- `schema_version` — single row; the gate (§5).

## 3. Identities

- **Image identity = BLAKE3 content hash** (`images.content_hash`,
  UNIQUE, 64 hex). File paths are mutable and may collide across disks —
  `image_paths` records every known location, `primary_path` the first
  found. The harvest pipeline matches on the same hash
  (scripts-design §9 J2).
- **Face identity = `(image_id, x, y, w, h)`** (UNIQUE). Rectangle-only
  identity is what lets a re-detected or harvested rectangle re-attach to
  the same face (annotation restore fuzzy-matches with IoU on top of it).
- **Person identity = `persons.name`** (UNIQUE, case-sensitive like
  SQLite UNIQUE). Assigning to an existing name *merges*, never collides
  (gui-design §4.1) — the uniqueness is for reference, not for control
  flow.
- **Refcrop identity = `(person_id, description, seq)`**, with
  `face_id` UNIQUE across the table (a face is a refcrop of at most one
  person).

## 4. Derived state

Some columns exist for reading but are **owned by the writers**; every
mutating path re-derives them (gui-design §4.4/§4.5/§4.6/§4.7):

- `faces.name` = `person.name[-description]-seq`; `faces.seq` is
  per `(person, description)`.
- `faces.description_key` = `COALESCE(description, '')` — the writer-
  maintained normalisation of `description`, stored so the seq-group key
  `(person_id, description_key, seq)` is a **composite index** rather than
  a `COALESCE` filter that defeats one (v1.9, #220). Every writer that
  writes `faces.description` writes `description_key` in the same
  statement: `db.rs` `set_face_description`, `import_roll.py` (insert +
  `assign_seq`), `annotation_snapshot.py` restore, `import_harvested.py`
  relabel. `description` stays the human column; `description_key` is a
  derived index aid (gui-design §4.12 semantics unchanged — gaps stay
  legal, MAX-based numbering).
- `persons.primary_face_id` — user picks pin it (`primary_pinned=1`);
  otherwise the machine rule (highest-confidence, non-discarded,
  non-rejected face) backfills an empty slot.
- `person_refcrops` rows (membership, `seq`) — re-derived per appearance
  group after any accept/reject/primary/description change; `pinned=1`
  rows are exempt and identical rows are never rewritten (#210).

No stored triggers: derivation lives in one place per writer
(`src-tauri/src/db.rs` for the GUI, `import_roll.py`/`import_harvested.py`
for the scripts), so the rules in gui-design §4 stay single-sourced in
code review. The group invariant (§2) is writer-owned the same way:
a stored trigger enforcing "≥ 1 row per person" would abort the writers'
replace-a-group sequences (delete-then-insert inside one transaction)
mid-flight — both writers seat instead, and the fix script asserts.

## 5. Version gate & drop & recreate

- `schema_version` holds **one row**; `version` is checked by **exact
  match** — there are **no migrations** (AGENTS.md). A mismatched or
  missing marker is refused up-front: a stale `'1.6'` marker is pointed
  at the data fix (`scripts/fix_status_groups.py`, gui-design §4.35),
  anything else at recreate instructions
  (`sqlite3 data/faces.db < database/schema.sql`), never on the first
  query.
- The expected value `'2.0'` is kept equal across **five** places, one
  of them the Python reference: `scripts/dbutil.py` (`SCHEMA_VERSION`,
  #337 — the ONE Python copy; `import_roll.py` and
  `annotation_snapshot.py` take theirs from it); the non-Python copies
  are `schema.sql` (the `INSERT`) and `src-tauri/src/db.rs`
  (`SCHEMA_VERSION`), each pointing at dbutil by comment;
  `scripts/import_harvested.py` has its own staging-gate constant
  (`FACES_SCHEMA_VERSION`).
- **v1.6 → v1.7** changed no column — the upgrade is semantic
  (status seats, system person `Rejected`, writer-owned group
  invariant), so it ships as `scripts/fix_status_groups.py`: a one-off,
  backed-up, verified **in-place data fix**, not a migration framework — the app itself never migrates
  (AGENTS.md). The gate forces it: a v1.6 database is refused by a v1.7
  build until fixed. Fresh databases come from the DDL as always.
- **v1.9 → v2.0** is a **drop & recreate** (the first structural change
  since v1.9): drop the dead `faces.reassigned` column, add
  `faces.provisional_person_id` (the import-time person that Revert
  restores, gui-design §4.59), add `deleted` to the `persons.state`
  CHECK (gui-design §4.60) and add the `v_persons_active` exclusion
  view. There is no in-place step: preserve annotations with
  `scripts/annotation_snapshot.py export` → recreate → `restore`.
  The boot-time gate refuses any marker other than `'2.0'` and points
  at the recreate instructions.
- **v1.8 → v1.9** moved no data: one column added
  (`faces.description_key`, backfilled from `description`), one index
  swapped (`idx_faces_person` → `idx_faces_person_desc_seq`) and one
  index added (`idx_person_groups_path`, #228 — it entered the fresh
  DDL under the v1.9 marker, so the in-place step must create it too or
  the stored DDL drifts from a fresh build). The documented in-place
  step (exact statements in the `schema.sql` header; backup first)
  keeps the stored DDL byte-identical with a fresh v1.9 build — the
  `description_key` column therefore sits at the **end** of the `faces`
  column list, where SQLite's `ALTER TABLE … ADD COLUMN` puts it. The
  export → recreate → restore path still works and is the option when a
  full rebuild is wanted anyway.
- Drop & recreate loses manual annotations by design — that is what
  `scripts/annotation_snapshot.py` (export before, restore after) is
  for; its matching keys are exactly the identities in §3.
- **Nullability contract:** `persons.primary_face_id` is nullable and
  queries must tolerate `NULL` (a person with no eligible face has no
  primary — freshly imported `UnknownN`s, harvested persons before GUI
  confirmation). Any expression derived from it must be NULL-safe
  (`IS NULL` / `COALESCE`), never bare `= (SELECT …)` in a boolean
  context that is later read as an integer.

## 6. Embeddings & coordinates (storage side)

- `face_embeddings.vector` — little-endian `float32[dim]`, **L2-
  normalised**, `dim = 512` for `insightface:buffalo_l` (the `model`
  column versions the vector; a model change = new row per face, not an
  in-place rewrite). L2-normalisation makes cosine similarity a plain
  dot product — computed in Rust in bulk (backend-design §6).
- Rectangle coordinates are **pixel units** in the canonical decode
  space of `images.width/height` (`inversion` records the flip, if
  any). The DDL's `CHECK`s pin the state/status/orientation/
  inversion vocabularies so both writers (Rust and Python) fail loudly
  rather than store a surprise value.
- `PRAGMA journal_mode = WAL` and `PRAGMA foreign_keys = ON` are set in
  the DDL itself (connection-time enforcement in Rust: backend-design
  §3).

## 7. State model — transition tables

Every mutable fact in the app hangs off three state axes; together these
tables are the app's entire state surface — everything else in the DDL
(names, seq, descriptions, primaries, refcrops, rotation, embeddings,
BLOBs) is derived or immutable display data driven from them. The
headers carry the actual DDL column names: each table pairs the entity's
own state with its **link** — the image's `image_paths` set (append-only,
stateless), the face's `faces.link_status` (the face↔person link —
provisional/confirmed/rejected; no column is named `link_state`) — and
the person's `person_groups.path`. Behaviour behind the triggers is
gui-design §4 (esp. §4.35); `scripts/fix_status_groups.py` asserts the
invariants below.

All rows describe **committed** states: every mutation runs in one
transaction, so mid-transaction intermediates are never observable.
Legend: **✗** marks a **not-logical** combination — its trigger cell
gives the reason; every unmarked row is produced by the listed triggers.

### 7.1 images — `images.state` × `image_paths`

| images.state (1) | image_paths (1) | images.state (2) | image_paths (2) | transition triggers (1) → (2) |
| --- | --- | --- | --- | --- |
| — | — | `scanned` | {first path} | **roll import, ≥ 1 detection** — `INSERT INTO images` writes `state='scanned'` + the first path row (`plan_image`/`store_image`) |
| — | — | `no-face` | {first path} | **roll import, 0 detections** — born `no-face`, first write wins |
| `scanned` | P | `scanned` | P ∪ {p′} | **same content re-imported from a new path** — `INSERT OR IGNORE image_paths`, state untouched |
| `no-face` | P | `no-face` | P ∪ {p′} | same (paths are mutable, content hash is identity — §3) |
| ✗ `imported` | any | `imported` | — | **✗ NOT LOGICAL** — no writer passes the DDL default: every INSERT writes `scanned`/`no-face` — foreign/legacy rows only |
| ✗ `scanned` | any | `no-face` | — | **✗ NOT LOGICAL** — no writer flips state after birth (content identity: first import wins) |
| ✗ `no-face` | any | `scanned` | — | **✗ NOT LOGICAL** — same (no upgrade path exists) |

### 7.2 faces — `faces.state` × `faces.link_status`

| faces.state (1) | faces.link_status (1) | faces.state (2) | faces.link_status (2) | transition triggers (1) → (2) |
| --- | --- | --- | --- | --- |
| — | — | `detected` | `provisional` | **roll import INSERT** (`store_image`) — both columns born fixed: `state='detected'`, status starts `provisional` (new cluster, joined cluster or known-person match alike) |
| `detected` | `provisional` | `detected` | `confirmed` | **Accept** (§4.3); **Assignment/merge** (§4.1, person re-homes); **snapshot restore** applying a recorded `confirmed` |
| `detected` | `provisional` | `detected` | `rejected` | **Reject** (§4.2 — re-homes onto its `RejectedN` cluster person, #266); **restore** of a recorded-rejected face |
| `detected` | `confirmed` | `detected` | `rejected` | **Reject**; **restore** of a recorded-rejected face |
| `detected` | `confirmed` | `detected` | `provisional` | **Harvest claim `--overwrite`** (forces `provisional`; person re-homes) |
| `detected` | `rejected` | `detected` | `provisional` | **Harvest claim `--overwrite`** — also moves the face *out* of the reject bin (claim-like) |
| `detected` | `rejected` | `detected` | `confirmed` | **Assignment = the claim** (§4.35 — the only GUI exit from `rejected`); restore of a recorded-`confirmed` face over a rejected one |
| `detected` | any | `detected` | recorded value | **Snapshot restore** (`annotation_snapshot`) — writes the recorded `link_status` + person move; recorded-rejected homes on its recorded `RejectedN` cluster bin (or the legacy bin — #266); unmatched faces skipped |
| `detected` | `confirmed` | `detected` | `confirmed` | pair unchanged — **person re-homes** on assignment/merge; description/seq/name/rotation edits (derived/display only) |
| `detected` | `provisional` | `detected` | `provisional` | pair unchanged — **harvest claim of a provisional face** (status kept; person re-homes) |
| `detected` | `provisional`, `confirmed`, `rejected` | `discarded` | `rejected` | **Delete** (gui-design §4.58) — the reject half re-homes onto the face's `RejectedN` cluster; the discard half is permanent (no un-discard path; re-import never resurrects) |
| `detected` | `confirmed`, `rejected` | `detected` | `provisional` | **Revert** (gui-design §4.59) — `person_id = provisional_person_id`, status back to `provisional`; a missing/deleted provisional person mints an `UnknownN`. Single-level; `provisional_person_id` is never overwritten by `assign_person` |
| ✗ `imported`, `created` | any | same | — | **✗ NOT LOGICAL** — no writer ever sets those `faces.state` values; every INSERT passes `'detected'` (`created` is reserved for a future draw-a-rectangle path) |
| ✗ `discarded` | any | `detected` | any | **✗ NOT LOGICAL** — discard is permanent this pass; no writer un-discards |
| ✗ any | — (NULL) | any | — | **✗ NOT LOGICAL** — `link_status` is `NOT NULL` (DDL): a face never exists without a link state |

Discarded faces are **excluded from every read path** (gui-design §4.58):
a query that selects faces for a view, count, primary/refcrop eligibility,
clustering, corpus, export or annotation pass must filter
`faces.state != 'discarded'`. The writer that discards also re-homes the
face onto its `RejectedN` cluster (§7.4), so the ordinary rejected-face
invariants hold for it too.

### 7.3 persons — `persons.state` × `person_groups.path`

`persons.state` is set at INSERT (`created` = roll import/GUI/restore,
`imported` = harvest) and has one transition pair: **soft delete**
(`created`/`imported` → `deleted`) and its deliberate resurrection
(`deleted` → `created`, by an explicit assignment/rename to the name —
gui-design §4.60). Every other later change lives in the link column and
in the row's existence.

| persons.state (1) | person_groups.path (1) | persons.state (2) | person_groups.path (2) | transition triggers (1) → (2) |
| --- | --- | --- | --- | --- |
| — | — | `created` | seat `New` | **roll import** mints an `UnknownN` (`ensure_person` seeds `New`) |
| — | — | `created` | seat-by-state / real path | **assignment creates a named person** — empty input ⇒ seat, given path ⇒ real |
| — | — | `imported` | real path / seat | **harvest import creates** (staging groups, else the §9.4 seat pass) |
| — | — | `created` | real path / seat | **snapshot restore creates** (recorded groups; groupless ⇒ seat pass) |
| — | — | `created` | seat `Rejected` | **a reject-bin person created on demand** (#266) — first Reject (per cluster resolution), restore of a recorded bin, or the legacy split |
| `created`, `imported` | seat `New` | `created`, `imported` | seat `Accepted` | **last provisional leaves** — Accept of it, reject-move/claim/harvest-claim takes it, or restore's seat pass |
| `created`, `imported` | seat `Accepted` | `created`, `imported` | seat `New` | **roll import matches** a new provisional onto a seated person (`store_image` re-seat) |
| `created`, `imported` | seat … | `created`, `imported` | real path P | **filing replaces the seat** — assign-with-path, *Move to group…*, *Add group…*, D&D |
| `created`, `imported` | real path P | `created`, `imported` | seat-by-state | **unfiling re-derives** — `delete_group` (last row), empty *Move to group…*, `rename_group → ""`, D&D-unfile |
| `created`, `imported` | real P | `created`, `imported` | real P′ | **`rename_group`/move prefix rewrite** — path value changes, still a real link |
| `created`, `imported` | any | `deleted` | unchanged | **Remove person** (§4.13/§4.60) — soft delete; faces, groups and refcrops stay for an undelete |
| `deleted` | any | `created` | unchanged | **deliberate resurrection** — an explicit assignment/rename to the deleted person's name (§4.60) |
| `created`, `imported` | any | — | — | **row physically deleted** — source emptied by assign/merge (§4.1 shell rule), sweeps (§4.27 `UnknownN`, harvest §9.8 `imported` shells, restore-end); the future hard **Remove** of a deleted person also lands here |
| `created` | seat `Rejected` | — row deleted | — | **emptied by claims** — swept (§4.27 extends to the family, #266), invisible outside `Show → Rejected`; the number is free again once the row is gone |
| ✗ `created`, `imported` | ∅ (no rows) | — | — | **✗ NOT LOGICAL** — group invariant: ≥ 1 `person_groups` row (writer-enforced; pre-seating databases are migrated by `fix_status_groups.py`) |
| ✗ — | a path on nobody | — | — | **✗ NOT LOGICAL** — orphan group row (FK `person_id → persons`) |
| ✗ `imported` | seat `Rejected` | — | — | **✗ NOT LOGICAL** — the reject-bin persons are always `'created'`: harvest never mints the reserved family (`taken_cf` guard), restore/fix insert `'created'` |
| ✗ `deleted` | seat `Rejected` | `deleted` | — | **✗ NOT LOGICAL** — the `RejectedN` cluster persons are writer-owned and cannot be removed/soft-deleted (`guard_system_person`, §4.35) |
| ✗ (row deleted) | any path | — | — | **✗ NOT LOGICAL** — group rows die with the person (`ON DELETE CASCADE`) |

### 7.4 Cross-table invariants (also asserted by the fix script / writer guards)

- `path = 'New'` on a person whose §7.2 faces contain **zero
  `provisional`** is not logical — seat derivation re-evaluates at every
  mutation (`reseat`), including harvest claims of the origin's faces.
- **Discarded faces are invisible**: every read path filters
  `faces.state != 'discarded'`; a discarded face still exists (re-import
  must consume its detection) but never reaches a grid, count, corpus,
  export, annotation pass or eligibility query.
- **Deleted persons own only invisible faces**: a `persons.state='deleted'`
  row keeps its `faces.person_id` links, but no working query may expose
  those faces (nor the person outside the tree's `Deleted` seat). Reads
  use `v_persons_active` or the equivalent `state != 'deleted'` filter.
- **Every new face carries `provisional_person_id`** — both importers and
  the GUI's creation paths set it at INSERT; `assign_person` never
  overwrites it. A NULL is legal only for legacy/restored rows and makes
  Revert an informed no-op (gui-design §4.59).
- **Any non-rejected face on a reject-bin person** (`RejectedN` family
  or the retired exact `Rejected`, + `confirmed`/`provisional`) is not
  logical (#266) — guarded in the reject writers, asserted by the fix
  script; the reserved family is un-mintable in the importer.
- **A user person named `RejectedN`** (`^Rejected\d+$`, case-insensitive)
  is not logical — reserved in `validate_person_name` (#266); the exact
  name `Rejected` stays reserved for the legacy bin, retired by the
  one-shot split, never adopted silently.
- Snapshot of the v1.7-era live database (counts drift with use): 2084
  images all `scanned`; 4116 faces all `detected` — 1733 confirmed /
  1697 provisional / 686 rejected (all on the legacy bin `Rejected`
  until #266's one-shot split files them into `RejectedN` clusters —
  this observation predates #266); 0 groupless persons, 0 unowned
  faces.

