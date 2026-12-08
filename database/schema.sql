-- Copyright 2026 C Lombard
-- SPDX-License-Identifier: Apache-2.0

-- who app — faces.db schema (v2.0; behaviour rules: docs/gui-design.md §4,
-- incl. §4.35: status seats New/Accepted/Rejected, the ≥1-group-row
-- invariant and the §4.60 soft-delete seat Deleted). No migrations: drop
-- and recreate. v2.0 (#394/#395/#400) is a structural change with no
-- in-place step:
--   • drop the dead `faces.reassigned` column (write-only, no reader —
--     `link_status` already protects user verdicts);
--   • add `faces.provisional_person_id` — the import-time person that
--     the GUI Revert action restores (gui-design §4.59). Writers set it
--     at face creation and assign_person never overwrites it;
--   • add 'deleted' to the `persons.state` CHECK — person soft-delete
--     (gui-design §4.60); `remove_persons` marks the row instead of
--     deleting it and the faces stay linked;
--   • add the `v_persons_active` view (persons with state != 'deleted')
--     for the normal person queries.
-- `faces.state='discarded'` now has a writer: the face Delete action
-- (gui-design §4.58, discard + reject). Discarded faces and the faces of
-- deleted persons are excluded from every read path.
-- Preserve annotations across the recreate: scripts/annotation_snapshot.py
-- export → recreate → restore (its export also reads v1.5–v1.9 sources).
--   sqlite3 data/faces.db < database/schema.sql
-- Historical (pre-v2.0), kept for readers of old databases: v1.7 reached
-- v1.8 and v1.9 IN PLACE (backup first) — the two derived refcrop columns
-- dropped and description_key was added + backfilled:
--   VACUUM INTO 'faces.db.pre-v1.8-<ts>.db';
--   ALTER TABLE person_refcrops DROP COLUMN filename;
--   ALTER TABLE person_refcrops DROP COLUMN crop;
--   UPDATE schema_version SET version = '1.8';
--   VACUUM INTO 'faces.db.pre-v1.9-<ts>.db';
--   ALTER TABLE faces ADD COLUMN description_key TEXT NOT NULL DEFAULT '';
--   UPDATE faces SET description_key = COALESCE(description, '');
--   DROP INDEX idx_faces_person;
--   CREATE INDEX idx_faces_person_desc_seq
--     ON faces(person_id, description_key, seq);
--   CREATE INDEX idx_person_groups_path ON person_groups(path);
--   UPDATE schema_version SET version = '1.9';
-- A v1.9 (or older) database reaches v2.0 only by drop & recreate; the
-- historical v1.6 fix (scripts/fix_status_groups.py) lands at v1.7.
-- The schema_version table lets the app, the importer and the annotation
-- tools verify they are talking to the matching schema (SCHEMA_VERSION in
-- src-tauri/src/db.rs, scripts/dbutil.py — the Python reference — plus
-- scripts/import_harvested.py's FACES_SCHEMA_VERSION must equal the value
-- inserted below).

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

DROP VIEW IF EXISTS v_persons_active;
DROP TABLE IF EXISTS person_refcrops;
DROP TABLE IF EXISTS face_embeddings;
DROP TABLE IF EXISTS faces;
DROP TABLE IF EXISTS person_groups;
DROP TABLE IF EXISTS persons;
DROP TABLE IF EXISTS image_paths;
DROP TABLE IF EXISTS images;
DROP TABLE IF EXISTS imports;

CREATE TABLE imports (
  id          INTEGER PRIMARY KEY,
  path        TEXT NOT NULL,                -- film-roll subdirectory
  started_at  TEXT NOT NULL                 -- ISO-8601
);

CREATE TABLE images (
  id             INTEGER PRIMARY KEY,
  content_hash   TEXT NOT NULL UNIQUE,      -- BLAKE3, 64 hex chars (identity)
  width          INTEGER NOT NULL,          -- source (decode) pixel dims — canonical
  height         INTEGER NOT NULL,          --   coordinate space for rectangles (#18)
  primary_path   TEXT NOT NULL,             -- first path found; updated on rescan
  state          TEXT NOT NULL DEFAULT 'imported'
                 CHECK (state IN ('imported','scanned','no-face')),
  orientation    TEXT CHECK (orientation IN ('landscape','portrait')),
  rotation       INTEGER NOT NULL DEFAULT 0
                 CHECK (rotation IN (0,90,180,270)),  -- EXIF display rotation, CW (#118/#122)
  inversion      TEXT NOT NULL DEFAULT 'none'
                 CHECK (inversion IN ('none','lr','tb','both')),
  type           TEXT CHECK (type IN ('raw','processed')),
  thumbnail      BLOB,                      -- stored icon; survives file loss
  preview        BLOB,                      -- embedded preview or generated
  first_import_id INTEGER REFERENCES imports(id),
  last_import_id  INTEGER REFERENCES imports(id),
  created_at     TEXT NOT NULL
);

CREATE TABLE image_paths (
  image_id  INTEGER NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  path      TEXT NOT NULL,
  PRIMARY KEY (image_id, path)
);
CREATE INDEX idx_image_paths_path ON image_paths(path);

-- NOTE: faces is created before persons so persons.primary_face_id can carry a
-- real FK; SQLite accepts FK references to tables that are created later.
-- #165 (gui-design §4.35): `persons.name` also reserves the EXACT name
-- `Rejected` for the system person that owns every rejected face (like
-- the `Unknown*` prefix rule in validate_person_name); that person is
-- created on demand, never renamed/removed, and is only listed under
-- Show → Rejected.
-- v1.9 (#220): `description_key` is the writer-maintained
-- COALESCE(description,'') normalisation — the composite index key
-- below needs a plain column; the old COALESCE filter defeated
-- idx_faces_person for the seq-group MAX(seq). It sits at the END of
-- the column list on purpose: SQLite's ALTER TABLE … ADD COLUMN (the
-- historical in-place v1.8 → v1.9 step in the header) put it there, and
-- every writer that writes `description` writes `description_key` in the
-- same statement.
-- v2.0 (#395): `reassigned` is gone (dead); `provisional_person_id` is
-- the face's import-time person, used by Revert (§4.59). Writers set it
-- at INSERT and never overwrite it — assign/merge changes only
-- `person_id`/`link_status`. A NULL is legal for legacy rows and makes
-- Revert an informed no-op. `state='discarded'` is written by Delete
-- (§4.58) and excluded from every read path.

CREATE TABLE faces (
  id                    INTEGER PRIMARY KEY,
  image_id              INTEGER NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  x                     INTEGER NOT NULL,   -- rectangle, pixel units
  y                     INTEGER NOT NULL,
  w                     INTEGER NOT NULL,
  h                     INTEGER NOT NULL,
  person_id             INTEGER REFERENCES persons(id),
  provisional_person_id INTEGER REFERENCES persons(id),  -- import-time person, Revert target (§4.59)
  link_status           TEXT NOT NULL DEFAULT 'provisional'
                        CHECK (link_status IN ('provisional','confirmed','rejected')),
  state                 TEXT NOT NULL DEFAULT 'detected'
                        CHECK (state IN ('imported','detected','created','discarded')),
  origin                TEXT NOT NULL DEFAULT 'insightface',
  description           TEXT,                -- free-form; spaces around | trimmed by writer
  name                  TEXT NOT NULL,       -- derived label: person.name[-description]-seq
  seq                   INTEGER NOT NULL,
  confidence            REAL NOT NULL DEFAULT 0 CHECK (confidence >= 0),
  rotation              INTEGER NOT NULL DEFAULT 0
                        CHECK (rotation IN (0,90,180,270)),  -- crop display rotation, CW (#122; renamed from the dead v1.5 `orientation` column)
  inversion             TEXT NOT NULL DEFAULT 'none'
                        CHECK (inversion IN ('none','lr','tb','both')),
  preview               BLOB,
  detected_in_import_id INTEGER REFERENCES imports(id),
  created_at            TEXT NOT NULL, description_key TEXT NOT NULL DEFAULT '',
  UNIQUE (image_id, x, y, w, h)              -- face identity: image + rectangle
);
-- v1.9 (#220): composite seq-group key — the (person_id) prefix still
-- serves the person-scoped lookups idx_faces_person did, and
-- (person_id, description_key) = const makes MAX(seq) an index seek;
-- one index instead of two on the same column.
CREATE INDEX idx_faces_person_desc_seq ON faces(person_id, description_key, seq);
CREATE INDEX idx_faces_image   ON faces(image_id);
CREATE INDEX idx_faces_import  ON faces(detected_in_import_id);

-- recognition vectors (insightface); model-versioned, one vector per face per model
CREATE TABLE face_embeddings (
  face_id    INTEGER NOT NULL REFERENCES faces(id) ON DELETE CASCADE,
  model      TEXT NOT NULL,                 -- e.g. 'insightface:buffalo_l'
  dim        INTEGER NOT NULL,
  vector     BLOB NOT NULL,                 -- little-endian float32[dim], L2-normalised
  created_at TEXT NOT NULL,
  PRIMARY KEY (face_id, model)
);

-- v2.0 (#400, gui-design §4.60): person deletion is SOFT — `state =
-- 'deleted'` keeps the row, its person_groups/person_refcrops and its
-- face links for an undelete. Working queries read `v_persons_active`
-- (below) or carry the same `state != 'deleted'` filter; the tree's
-- derived `Deleted` seat lists the deleted persons themselves. A
-- deliberate assignment/rename to the name resurrects the row.
CREATE TABLE persons (
  id               INTEGER PRIMARY KEY,
  name             TEXT NOT NULL UNIQUE,    -- identity; UnknownN for unknown
  state            TEXT NOT NULL DEFAULT 'created'
                   CHECK (state IN ('imported','created','deleted')),
  note             TEXT,
  primary_face_id  INTEGER UNIQUE REFERENCES faces(id) ON DELETE SET NULL,
  primary_pinned   INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL
);

-- v2.0 (#400): the normal person queries select from here (active = not
-- soft-deleted). `state != 'deleted'` is the equivalent inline filter for
-- queries that cannot use a view.
CREATE VIEW v_persons_active AS
  SELECT * FROM persons WHERE state != 'deleted';

-- #165 / gui-design §4.35 — the GROUP INVARIANT, writer-owned (no
-- trigger: the writers replace a group by inserting before deleting):
-- EVERY person carries at least one row here; the "no group" state does
-- not exist. `New`/`Accepted`/`Rejected` are system-written status
-- seats (state-derived: any provisional face ⇒ New, else Accepted; the
-- system person `Rejected` always holds `Rejected`), and `Ungrouped`,
-- `New`, `Accepted`, `Rejected` plus the retired `Unknown` are reserved
-- path segments no user input may produce (validate_group_path). The
-- fourth tree seat, `Deleted`, is NOT a path: it is derived from
-- persons.state='deleted' (§4.60), and a deleted person's rows stay
-- untouched here for an undelete.
CREATE TABLE person_groups (
  person_id  INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  path       TEXT NOT NULL,                 -- free-form | -path, e.g. family|smiths
  PRIMARY KEY (person_id, path)
);

-- #228 (B-L1): person_groups had no standalone path index — every
-- membership lookup went through the (person_id, path) PRIMARY KEY or a
-- scan. The path index serves the equality half of the BRANCH_OF match
-- (`path = ?1`) and the pure-path lookups; the substr prefix half stays
-- unsargable (SQLite cannot index a substr expression, and a range
-- rewrite of `path >= ?1 || '|'` would break on arbitrary path bytes),
-- which is why the finding is LOW: it only matters with thousands of
-- memberships × branch writes.
CREATE INDEX idx_person_groups_path ON person_groups(path);

-- #210 (schema v1.8) / gui-design §4.6: per-appearance reference faces.
-- The row is METADATA only — the crop and the filename derive at READ
-- time from the referenced face (`faces.preview`;
-- `faces.name || '-' || seq || '.jpg'`), so refcrop rebuilds copy no
-- BLOBs and renames touch no refcrop rows. `seq` is 1..n within
-- (person, description). NOTE: the `seq` line carries no trailing
-- comment — SQLite's ALTER TABLE … DROP COLUMN rebuilds the stored DDL
-- without it, and a fresh build here must stay byte-identical to a
-- migrated v1.7 database (#165's standard).
CREATE TABLE person_refcrops (
  person_id   INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  face_id     INTEGER NOT NULL UNIQUE REFERENCES faces(id) ON DELETE CASCADE,
  description TEXT NOT NULL DEFAULT '',  -- appearance group: the face's description ('' = none)
  pinned      INTEGER NOT NULL DEFAULT 0, -- 1 = manual pin: excluded from auto top-N, survives recompute (§4.6)
  seq         INTEGER NOT NULL,
  PRIMARY KEY (person_id, description, seq)
);

-- Single-row schema marker (exact-match check; no migrations by policy).
-- The version is one row kept in step with scripts/dbutil.py's
-- SCHEMA_VERSION (the Python reference, #337) and src-tauri/src/db.rs's
-- SCHEMA_VERSION; SQL/Rust cannot import Python — the comments are the link.
CREATE TABLE schema_version (
  version    TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO schema_version(version, updated_at) VALUES ('2.0', datetime('now'));
