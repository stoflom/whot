-- Copyright 2026 C Lombard
-- SPDX-License-Identifier: Apache-2.0

-- who app — faces.db schema (v2.0; behaviour rules: docs/gui-design.md §4,
-- incl. §4.35: status seats New/Accepted/Rejected, the ≥1-group-row
-- invariant and the §4.60 soft-delete seat Deleted).
--   sqlite3 data/faces.db < database/schema.sql
-- No migrations by policy: the database is dropped and recreated from
-- this DDL — an older database reaches v2.0 only that way. Preserve
-- annotations across the recreate with scripts/annotation_snapshot.py
-- (export → recreate → restore; its export also reads older schema
-- versions). Discarded faces and the faces of deleted persons are
-- excluded from every read path.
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
  height         INTEGER NOT NULL,          --   coordinate space for rectangles
  primary_path   TEXT NOT NULL,             -- first path found; updated on rescan
  state          TEXT NOT NULL DEFAULT 'imported'
                 CHECK (state IN ('imported','scanned','no-face')),
  orientation    TEXT CHECK (orientation IN ('landscape','portrait')),
  rotation       INTEGER NOT NULL DEFAULT 0
                 CHECK (rotation IN (0,90,180,270)),  -- EXIF display rotation, CW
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
-- `description_key` is the writer-maintained COALESCE(description,'')
-- normalisation the composite index below keys on; every writer that
-- writes `description` writes `description_key` in the same statement.
-- `provisional_person_id` is the face's import-time person — the Revert
-- target (§4.59). Writers set it at INSERT and never overwrite it —
-- assign/merge changes only `person_id`/`link_status`. A NULL is legal
-- and makes Revert an informed no-op. `state='discarded'` is written by
-- the face Delete action (§4.58, discard + reject) and excluded from
-- every read path.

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
                        CHECK (rotation IN (0,90,180,270)),  -- crop display rotation, CW
  inversion             TEXT NOT NULL DEFAULT 'none'
                        CHECK (inversion IN ('none','lr','tb','both')),
  preview               BLOB,
  detected_in_import_id INTEGER REFERENCES imports(id),
  created_at            TEXT NOT NULL, description_key TEXT NOT NULL DEFAULT '',
  UNIQUE (image_id, x, y, w, h)              -- face identity: image + rectangle
);
-- Composite seq-group key: the (person_id) prefix serves the
-- person-scoped lookups, and (person_id, description_key) = const makes
-- MAX(seq) an index seek — one index instead of two on the same column.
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

-- Person deletion is SOFT (§4.60): `state='deleted'` keeps the row, its
-- person_groups/person_refcrops and its face links for an undelete.
-- Working queries read `v_persons_active` (below) or carry the same
-- `state != 'deleted'` filter; the tree's derived `Deleted` seat lists
-- the deleted persons themselves. A deliberate assignment/rename to the
-- name resurrects the row. `persons.name` reserves the system status
-- seats: the exact name `Rejected` and the `RejectedN` cluster family
-- (§4.35, like the `Unknown*` prefix rule) are writer-owned — created
-- on demand, never renamed or removed.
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

-- The normal person queries select from here (active = not soft-deleted).
-- `state != 'deleted'` is the equivalent inline filter for queries that
-- cannot use a view.
CREATE VIEW v_persons_active AS
  SELECT * FROM persons WHERE state != 'deleted';

-- §4.35 — the GROUP INVARIANT, writer-owned (no trigger: the writers
-- replace a group by inserting before deleting): EVERY person carries at
-- least one row here; the "no group" state does not exist.
-- `New`/`Accepted`/`Rejected` are system-written status seats —
-- state-derived: any provisional face ⇒ New, else Accepted; `Rejected`
-- is never derived, it is the reject-bin persons' own fixed seat (the
-- `RejectedN` family). `Ungrouped`, `Unknown`, `New`, `Accepted`,
-- `Rejected` and `Deleted` are reserved path segments no user input may
-- produce (validate_group_path). The tree seat `Deleted` is NOT a path:
-- it is derived from persons.state='deleted' (§4.60), and a deleted
-- person's rows stay untouched here for an undelete.
CREATE TABLE person_groups (
  person_id  INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  path       TEXT NOT NULL,                 -- free-form | -path, e.g. family|smiths
  PRIMARY KEY (person_id, path)
);

-- Standalone path index: it serves the equality half of the BRANCH_OF
-- match (`path = ?1`) and the pure-path lookups; the substr prefix half
-- stays unsargable (SQLite cannot index a substr expression, and a range
-- rewrite of `path >= ?1 || '|'` would break on arbitrary path bytes).
-- At realistic membership counts that is fine — the equality half is the
-- hot path.
CREATE INDEX idx_person_groups_path ON person_groups(path);

-- §4.6 — per-appearance reference faces. The row is METADATA only — the
-- crop and the filename derive at READ time from the referenced face
-- (`faces.preview`; `faces.name || '-' || seq || '.jpg'`), so refcrop
-- rebuilds copy no BLOBs and renames touch no refcrop rows. `seq` is
-- 1..n within (person, description).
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
-- SCHEMA_VERSION (the Python reference) and src-tauri/src/db.rs's
-- SCHEMA_VERSION; SQL/Rust cannot import Python — the comments are the link.
CREATE TABLE schema_version (
  version    TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO schema_version(version, updated_at) VALUES ('2.0', datetime('now'));
