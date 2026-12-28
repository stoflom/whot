# WhoT Database Schema Design

**Version: 3.7**

Revision history lives in the GitHub issues; the version above is bumped
with every change and referenced in the closing comment of the issue(s)
it implements.

The **DDL is normative**: `database/schema.sql` (faces.db) and
`database/harvest_schema.sql` (harvest staging). This document explains
the design decisions behind it — it never restates column lists; read the
DDL for those. Behaviour rules for what the columns *mean* during
operations are `docs/gui-design.md` §4; the harvest staging schema is
specified in `docs/scripts-design.md` §8.2 (not repeated here).

## 1. The two databases

| Database | DDL | Version row | Lifetime |
| --- | --- | --- | --- |
| `faces.db` | `database/schema.sql` | `'2.0'` | long-lived; **dropped & recreated** on structural schema change |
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
  the seq-group key is indexable.
  `provisional_person_id` records the import-time person so **Revert**
  can restore it.
  `state='discarded'` is written by the face **Delete** action
  (gui-design §4.58) and read as an exclusion everywhere.
- `face_embeddings` — one vector per `(face_id, model)`; storage in §6.
- `persons` — name is unique and **reserved** at the edges: `UnknownN`
  for importer clusters and the `RejectedN` cluster-person family
  (`^Rejected\d+$`, plus the exact name `Rejected` reserved for the
  legacy system person — gui-design §4.35); optional
  `primary_face_id` (nullable — see §5) with `primary_pinned`.
  `state='deleted'` is the soft-delete marker: the row,
  groups, refcrops and faces survive, working queries use the
  `v_persons_active` view (or the same `state != 'deleted'` filter), and
  the tree owns the derived `Deleted` seat (gui-design §4.60). The hard
  delete (purge, gui-design §4.60 / #549) takes the row out for good:
  its owned faces become discarded residue (`state='discarded'`,
  `person_id`/`provisional_person_id` released) and the groups and
  refcrops die with the row.
- `person_groups` — `|`-paths, one row per membership; the person tree
  is *derived* from these paths (gui-design §3), never stored. **At least
  one row per person is invariant** (gui-design §4.35): the three
  status seats (`New`/`Accepted`/`Rejected`) are system-written
  fallbacks for unfiled/rejected state, so *zero rows* is impossible —
  `path` is `NOT NULL`; the "no group" state does not exist — the
  seat system is writer-owned, documented in the DDL.
- `person_refcrops` — per-appearance reference faces; `pinned` rows are
  manual and survive recompute (gui-design §4.6). The row is metadata —
  the crop and the filename derive at read from the referenced face
  (`faces.preview`, `faces.name || '-' || seq || '.jpg'`).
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
  a `COALESCE` filter that defeats one. Every writer that
  writes `faces.description` writes `description_key` in the same
  statement: `db.rs` `set_face_description`, `import_roll.py` (face
  insert and seq assignment), `annotation_snapshot.py` restore, and
  `import_harvested.py` relabel. `description` stays the human column;
  `description_key` is a derived index aid (gui-design §4.12 semantics —
  gaps stay legal, MAX-based numbering).
- `persons.primary_face_id` — user picks pin it (`primary_pinned=1`);
  otherwise the machine rule (highest-confidence, non-discarded,
  non-rejected face) backfills an empty slot.
- `person_refcrops` rows (membership, `seq`) — re-derived per appearance
  group after any accept/reject/primary/description change; `pinned=1`
  rows are exempt and identical rows are never rewritten.

No stored triggers — and no UNIQUE on `(person_id, description_key, seq)`:
the seq invariant and the `description_key` mirror are writer-maintained
only, and `check_consistency.py` audits both (`duplicate-seq`,
`description-key-divergence`) so a writer bug shows up instead of
silently forking derived names (#520). The `duplicate-seq` audit is
scoped to **owned** faces (#542): a NULL owner has no person namespace,
and discarded faces released by a stale-shell sweep keep their
historical `name`/`seq` as invisible provenance; visible personless
faces are surfaced separately (`personless-visible`, WARN). A UNIQUE constraint would
require a schema bump and drop & recreate; the audit was chosen first.
(`src-tauri/src/db.rs` for the GUI, `import_roll.py`/`import_harvested.py`
for the scripts), so the rules in gui-design §4 stay single-sourced in
code review. The group invariant (§2) is writer-owned the same way:
a stored trigger enforcing "≥ 1 row per person" would abort the writers'
replace-a-group sequences (delete-then-insert inside one transaction)
mid-flight — both writers seat instead, and the writer guards assert the
invariant.

## 5. Version gate & drop & recreate

- `schema_version` holds **one row**; `version` is checked by **exact
  match** — there are no migrations (AGENTS.md). A missing or mismatched
  marker is refused up-front with recreate instructions
  (`sqlite3 "$FACES_DB" < database/schema.sql`, see `.env` for the
  `FACES_DB` path), never on the first query.
- The expected value `'2.0'` is defined once per language: `SCHEMA_VERSION`
  in `scripts/dbutil.py` (the Python reference, imported by
  `import_roll.py` and `annotation_snapshot.py`); the `INSERT` in
  `schema.sql`; `SCHEMA_VERSION` in `src-tauri/src/db.rs`; and
  `FACES_SCHEMA_VERSION` in `scripts/import_harvested.py`. The staging
  gate is separate: `STAGING_SCHEMA_VERSION = '1.2'` (scripts-design
  §8.2).
- **Drop & recreate** is the only upgrade path: it loses manual
  annotations by design — that is what `scripts/annotation_snapshot.py`
  (export before, restore after) is for; its matching keys are exactly
  the identities in §3. Export reads any older schema; restore requires
  the current `'2.0'` target.
- **Nullability contract:** `persons.primary_face_id` is nullable and
  queries must tolerate `NULL` (a person with no eligible face has no
  confirmation). Any expression derived from it must be NULL-safe
  (`IS NULL` / `COALESCE`), never bare `= (SELECT …)` in a boolean
  context that is later read as an integer.
- **The DDL is exercised by the test-DB generator** (#526):
  `scripts/seed_test_db.py` (scripts-design §12) builds a `faces.db`
  from `schema.sql` and populates a fixed fictional corpus — a broken
  DDL fails the seed, and the pytest suite pins validity, byte-stable
  determinism and audit-cleanliness. Generating the test database this
  way also keeps the test corpus independent of the live
  `data/faces.db`, which mutates during testing and experimentation.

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
  §3). `cache_size` is the exception: it is per-connection and NOT
  persisted in the file, so it cannot live in the DDL — the Rust open
  sets `PRAGMA cache_size = -64000` (64 MiB page cache) instead
  (backend-design §3, #453).

## 7. State model — transition tables

Every mutable fact in the app hangs off three state axes; together these
tables are the app's entire state surface — everything else in the DDL
(names, seq, descriptions, primaries, refcrops, rotation, embeddings,
BLOBs) is derived or immutable display data driven from them. The
headers carry the actual DDL column names: each table pairs the entity's
own state with its **link** — the image's `image_paths` set (append-only,
stateless), the face's `faces.link_status` (the face↔person link —
provisional/confirmed/rejected; no column is named `link_state`) — and
the person's `person_groups.path`. Behaviour behind the transitions is
gui-design §4 (esp. §4.35); writer guards assert the invariants below.

All rows describe **committed** states: every mutation runs in one
transaction, so mid-transaction intermediates are never observable.
Legend: **✗** marks a **not-logical** combination — its transition cell
gives the reason; every unmarked row is produced by the listed triggers.

### 7.1 images — `images.state` × `image_paths`

| images.state (1) | image_paths (1) | images.state (2) | image_paths (2) | transition triggers (1) → (2) |
| --- | --- | --- | --- | --- |
| — | — | `scanned` | {first path} | **roll import, ≥ 1 detection** — `INSERT INTO images` writes `state='scanned'` + the first path row (`plan_image`/`store_image`) |
| — | — | `no-face` | {first path} | **roll import, 0 detections** — born `no-face`, first write wins |
| `scanned` | P | `scanned` | P ∪ {p′} | **same content re-imported from a new path** — `INSERT OR IGNORE image_paths`, state untouched |
| `no-face` | P | `no-face` | P ∪ {p′} | same (paths are mutable, content hash is identity — §3) |
| ✗ `imported` | any | `imported` | — | **✗ NOT LOGICAL** — no writer leaves the DDL default: every INSERT writes `scanned`/`no-face`; such rows come only from outside the app |
| ✗ `scanned` | any | `no-face` | — | **✗ NOT LOGICAL** — no writer flips `scanned` back (content identity: the first import's state wins) |
| `no-face` | P | `scanned` | P | **re-import finds faces** — `import_roll.py` flips a `no-face` image to `scanned` when a re-import detects faces (§4.47); the path set is unchanged |

### 7.2 faces — `faces.state` × `faces.link_status`

| faces.state (1) | faces.link_status (1) | faces.state (2) | faces.link_status (2) | transition triggers (1) → (2) |
| --- | --- | --- | --- | --- |
| — | — | `detected` | `provisional` | **roll import INSERT** (`store_image`) — both columns born fixed: `state='detected'`, status starts `provisional` (new cluster, joined cluster or known-person match alike) |
| `detected` | `provisional` | `detected` | `confirmed` | **Accept** (§4.3); **Assignment/merge** (§4.1, person re-homes); **snapshot restore** applying a recorded `confirmed` |
| `detected` | `provisional` | `detected` | `rejected` | **Reject** (§4.2 — re-homes onto its `RejectedN` cluster person; offered only when the face's person is a **known, named person**, #480); **restore** of a recorded-rejected face |
| `detected` | `confirmed` | `detected` | `rejected` | **Reject** (known-named person only, #480); **restore** of a recorded-rejected face |
| `detected` | `confirmed` | `detected` | `provisional` | **Harvest claim `--overwrite`** (forces `provisional`; person re-homes) |
| `detected` | `rejected` | `detected` | `provisional` | **Harvest claim `--overwrite`** — also moves the face *out* of the reject bin (claim-like) |
| `detected` | `rejected` | `detected` | `confirmed` | **Assignment = the claim** (§4.35 — re-homes the face onto its target); **Accept (✓)** confirms a bin face as belonging to its `RejectedN` person (#480 D2 — the face stays on the bin person, which re-seats by state); restore of a recorded-`confirmed` face over a rejected one |
| `detected` | any | `detected` | recorded value | **Snapshot restore** (`annotation_snapshot`) — writes the recorded `link_status` + person move; recorded-rejected homes on its recorded `RejectedN` cluster bin (or the exact-name `Rejected` bin); unmatched faces skipped |
| `detected` | `confirmed` | `detected` | `confirmed` | pair unchanged — **person re-homes** on assignment/merge; description/seq/name/rotation edits (derived/display only) |
| `detected` | `provisional` | `detected` | `provisional` | pair unchanged — **harvest claim of a provisional face** (status kept; person re-homes) |
| `detected` | `provisional`, `confirmed`, `rejected` | `discarded` | `rejected` | **Delete** (gui-design §4.58) — the reject half re-homes onto the face's `RejectedN` cluster; the discard half is permanent (no un-discard path; re-import never resurrects) |
| `detected` | `confirmed`, `rejected` | `detected` | `provisional` | **Revert** (gui-design §4.59) — `person_id = provisional_person_id`, status back to `provisional`; a missing/deleted provisional person mints an `UnknownN`. Single-level; `provisional_person_id` is never overwritten by `assign_person` |
| ✗ `imported`, `created` | any | same | — | **✗ NOT LOGICAL** — no writer ever sets those `faces.state` values; every INSERT passes `'detected'` (`created` is reserved) |
| ✗ `discarded` | any | `detected` | any | **✗ NOT LOGICAL** — discard is permanent; no writer un-discards |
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
| — | — | `created` | seat `Rejected` | **a reject-bin person created on demand** — first Reject (per cluster resolution), restore of a recorded bin, or the exact-name `Rejected` split |
| `created`, `imported` | seat `New` | `created`, `imported` | seat `Accepted` | **last provisional leaves** — Accept of it, reject-move/claim/harvest-claim takes it, or restore's seat pass |
| `created` | seat `Rejected` | `created` | seat `Accepted` | **last rejected face confirmed** — Accept of it (#480 D2) or a claim/assignment takes it; the bin person re-seats by state (#480 D1) |
| `created`, `imported` | seat `Accepted` | `created`, `imported` | seat `New` | **roll import matches** a new provisional onto a seated person (`store_image` re-seat) |
| `created`, `imported` | seat … | `created`, `imported` | real path P | **filing replaces the seat** — assign-with-path, *Move to group…*, *Add group…*, D&D |
| `created`, `imported` | real path P | `created`, `imported` | seat-by-state | **unfiling re-derives** — `delete_group` (last row), empty *Move to group…*, `rename_group → ""`, D&D-unfile |
| `created`, `imported` | real P | `created`, `imported` | real P′ | **`rename_group`/move prefix rewrite** — path value changes, still a real link |
| `created`, `imported` | any | `deleted` | unchanged | **Remove person** (§4.13/§4.60) — soft delete; faces, groups and refcrops stay for an undelete |
| `deleted` | any | `created` | unchanged | **deliberate resurrection** — an explicit assignment/rename to the deleted person's name (§4.60) |
| `created`, `imported` | any | — | — | **row physically deleted** — source emptied by assign/merge (§4.1 shell rule), sweeps (§4.27 `UnknownN`, harvest §9.8 `imported` shells, restore-end) |
| `deleted` | any | — | — | **Hard delete (purge)** (#493/#494, semantics #549) — `hard_delete_persons` / `--purge-deleted`: the row goes; its owned faces become discarded residue (`state='discarded'`, `person_id`/`provisional_person_id` released); groups and refcrops die with the row |
| `created` | seat `Rejected` | — row deleted | — | **emptied by claims** — swept (§4.27 extends to the family), invisible outside `Show → Rejected`; the number is free again once the row is gone |
| ✗ `created`, `imported` | ∅ (no rows) | — | — | **✗ NOT LOGICAL** — group invariant: ≥ 1 `person_groups` row (writer-enforced) |
| ✗ — | a path on nobody | — | — | **✗ NOT LOGICAL** — orphan group row (FK `person_id → persons`) |
| ✗ `imported` | seat `Rejected` | — | — | **✗ NOT LOGICAL** — the reject-bin persons are always `'created'`: harvest never mints the reserved family (`taken_cf` guard), restore inserts `'created'` |
| `created`, `imported` | seat `Rejected` | `deleted` | — | **Remove person on a bin** — gui-design 32.13: same soft delete as any person; faces stay linked and hidden, and reject clustering never homes a face onto a deleted bin (the `guard_system_person` removal ban is gone) |
| ✗ (row deleted) | any path | — | — | **✗ NOT LOGICAL** — group rows die with the person (`ON DELETE CASCADE`) |

### 7.4 Cross-table invariants (asserted by writer guards)

- `path = 'New'` on a person whose §7.2 faces contain **zero
  `provisional`** is not logical — seat derivation re-evaluates at every
  mutation (`reseat`), including harvest claims of the origin's faces.
  #480 D1: the derivation gains a rejected case (≥ 1 provisional ⇒
  `New`, else ≥ 1 rejected ⇒ `Rejected`, else `Accepted`), and a
  `RejectedN` bin person's seat is **no longer fixed** — `reseat`
  re-derives it like any person's, so an accepted bin person lands on
  `Accepted`.
- **Discarded faces are invisible**: every read path filters
  `faces.state != 'discarded'`; a discarded face still exists (re-import
  must consume its detection) but never reaches a grid, count, corpus,
  export, annotation pass or eligibility query.
- **Deleted persons own only invisible faces**: a `persons.state='deleted'`
  row keeps its `faces.person_id` links, but no working query may expose
  those faces (nor the person outside the tree's `Deleted` seat). Reads
  use `v_persons_active` or the equivalent `state != 'deleted'` filter.
- **Every new face carries `provisional_person_id`** — the roll importer
  sets it at INSERT, harvest import backfills it with `COALESCE`, and
  restore preserves it; `assign_person` never overwrites it. A NULL is
  legal only for restored rows and makes Revert an informed no-op
  (gui-design §4.59).
- **Any non-rejected face on a reject-bin person** (`RejectedN` family
  or the exact-name `Rejected` bin, + `confirmed`/`provisional`) is not
  logical — guarded in the reject writers; the reserved family is
  un-mintable in the importer.
- **A user person named `RejectedN`** (`^Rejected\d+$`, case-insensitive)
  is not logical — reserved in `validate_person_name`; the exact name
  `Rejected` is reserved for the legacy system person and is never
  adopted silently.

