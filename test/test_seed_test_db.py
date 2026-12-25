# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for scripts/seed_test_db.py (#526).

Run: python3 -m pytest test/test_seed_test_db.py

Seeds the deterministic test corpus into temp dirs and pins the contract
the GUI suite and the scripts rely on:

- schema validity against `dbutil.SCHEMA_VERSION` (the DDL/Python
  reference cross-check — drift is refused, not silently consumed),
- byte-stable determinism (two runs produce identical files),
- the GUI preflight size gate (#524: >= 100 persons / >= 1000 faces),
- audit-cleanliness through the repo's own auditor
  (`check_consistency.collect_checks` — zero FAIL),
- the corpus structures the discovery-based GUI checks look for
  (nested + sibling memberships, deep/wide branches, seats, deleted
  persons, discarded faces, two-person images, every face owned),
- the seed -> `dump_snap.py` hand-off (the snapshot the mock serves).
"""
from __future__ import annotations

import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import check_consistency as cc  # noqa: E402
import cli_console  # noqa: E402
import dbutil  # noqa: E402
import seed_test_db as seed  # noqa: E402

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DUMP_SNAP = PROJECT_ROOT / "test" / "gui-mock" / "dump_snap.py"


def seed_to(path: Path) -> dict:
    """Seed the corpus into path (quiet console); returns the counts."""
    return seed.seed(path, cli_console.Console(quiet=True))


class SeededCorpusTest(unittest.TestCase):
    """One seeded corpus shared by the schema/preflight/audit/structure
    checks (seeding is ~0.6 s; the determinism test seeds its own)."""

    @classmethod
    def setUpClass(cls):
        cls.dir = Path(tempfile.mkdtemp(prefix="whot-seed526-"))
        cls.db = cls.dir / "faces.db"
        cls.counts = seed_to(cls.db)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir, ignore_errors=True)

    def open_ro(self) -> sqlite3.Connection:
        con = sqlite3.connect(f"file:{self.db}?mode=ro", uri=True)
        con.row_factory = sqlite3.Row
        return con

    # -- schema validity -------------------------------------------------

    def test_schema_version_matches_python_reference(self):
        con = self.open_ro()
        version = con.execute("SELECT version FROM schema_version").fetchone()["version"]
        self.assertEqual(version, dbutil.SCHEMA_VERSION,
                         "the DDL marker and dbutil.SCHEMA_VERSION must stay in step")
        # every table + the active-persons view exist
        names = {r["name"] for r in con.execute(
            "SELECT name FROM sqlite_master WHERE type IN ('table','view')")}
        for table in ("imports", "images", "image_paths", "faces", "persons",
                      "person_groups", "person_refcrops", "face_embeddings",
                      "schema_version", "v_persons_active"):
            self.assertIn(table, names)
        integrity = con.execute("PRAGMA integrity_check").fetchall()
        self.assertEqual([r[0] for r in integrity], ["ok"])
        self.assertEqual(con.execute("PRAGMA foreign_key_check").fetchall(), [])

    # -- the GUI preflight gate (#524) -----------------------------------

    def test_corpus_meets_gui_preflight(self):
        con = self.open_ro()
        persons = con.execute("SELECT COUNT(*) FROM persons").fetchone()[0]
        faces = con.execute("SELECT COUNT(*) FROM faces").fetchone()[0]
        self.assertGreaterEqual(persons, 100, "GUI preflight refuses < 100 persons")
        self.assertGreaterEqual(faces, 1000, "GUI preflight refuses < 1000 faces")

    # -- audit-cleanliness through the repo's own auditor ----------------

    def test_check_consistency_finds_no_fail(self):
        con = self.open_ro()
        findings = cc.collect_checks(con)
        fails = [f"{f.key} ({f.count})" for f in findings
                 if f.severity == "FAIL" and f.count > 0]
        self.assertEqual(fails, [],
                         "the seeded corpus must audit clean — FAILs: "
                         + ", ".join(fails))

    # -- the structures the discovery-based GUI checks look for ----------

    def test_corpus_structures(self):
        con = self.open_ro()
        q = lambda sql, params=(): con.execute(sql, params).fetchone()[0]  # noqa: E731

        # C23 shape: a person whose memberships hold a nested pair plus a
        # sibling branch to file onto
        self.assertGreaterEqual(q("""
            SELECT COUNT(*) FROM persons p
            WHERE EXISTS(SELECT 1 FROM person_groups g
                         WHERE g.person_id = p.id AND g.path LIKE '%|kids')
              AND EXISTS(SELECT 1 FROM person_groups g2
                         WHERE g2.person_id = p.id AND g2.path = 'work')"""), 1)
        # the deep chain (C77/C80 depth) and the wide branch (C79 window)
        self.assertEqual(q("SELECT COUNT(*) FROM person_groups "
                           "WHERE path = 'deep|l1|l2|l3|l4|l5|l6'"), 1)
        self.assertGreaterEqual(q("SELECT COUNT(*) FROM person_groups "
                                  "WHERE path LIKE 'wide|w-%'"), 30)
        # the three status seats are all populated (§4.35)
        for seat in ("New", "Accepted", "Rejected"):
            self.assertGreater(q(f"SELECT COUNT(*) FROM person_groups "
                                 f"WHERE path = '{seat}'"), 0, f"no {seat} seat")
        # soft-deleted persons hide faces (§4.60 — the undelete targets)
        self.assertGreater(q("""
            SELECT COUNT(*) FROM persons p WHERE p.state = 'deleted'
              AND EXISTS(SELECT 1 FROM faces f WHERE f.person_id = p.id
                         AND f.state != 'discarded')"""), 1)
        # discarded faces exist (§4.58 — excluded from every read path)
        self.assertGreater(q("SELECT COUNT(*) FROM faces WHERE state = 'discarded'"), 0)
        # rejected faces live on bins (§4.35)
        self.assertGreater(q("""
            SELECT COUNT(*) FROM faces f JOIN persons p ON p.id = f.person_id
            WHERE f.link_status = 'rejected'
              AND (p.name = 'Rejected' OR lower(p.name) LIKE 'rejected%')"""), 1)
        # filing drops the seat: no person carries both a status-seat row
        # and a real group (the GUI checks read committed groups and
        # their keep-all assertions do not model a dropped seat)
        self.assertEqual(q("""
            SELECT COUNT(*) FROM persons p WHERE p.state != 'deleted'
              AND EXISTS(SELECT 1 FROM person_groups g
                         WHERE g.person_id = p.id AND g.path IN ('New', 'Accepted', 'Rejected'))
              AND EXISTS(SELECT 1 FROM person_groups g2
                         WHERE g2.person_id = p.id
                         AND g2.path NOT IN ('New', 'Accepted', 'Rejected'))"""), 0)
        # the first named person is live (soft-deleted persons come
        # last, so first-named picks land on a visible person)
        self.assertEqual(q("""
            SELECT COUNT(*) FROM persons WHERE state = 'deleted'
              AND id <= ?""", [seed.N_UNKNOWN + seed.N_BINS + seed.N_NAMED]), 0,
                         "deleted persons must come after every named person")
        # every image holding a provisional (non-discarded) face also
        # holds a confirmed (non-discarded) one — C108's Ctrl-A
        # pruning needs a hidden face on the first card's image
        self.assertEqual(q("""
            SELECT COUNT(*) FROM (SELECT image_id FROM faces
                                 WHERE link_status = 'provisional'
                                   AND state != 'discarded' GROUP BY image_id) pi
             WHERE NOT EXISTS(SELECT 1 FROM faces f
                              WHERE f.image_id = pi.image_id
                                AND f.link_status = 'confirmed'
                                AND f.state != 'discarded')"""), 0)
        # no early named person (idx < 100) is pending/mixed — provisional
        # filed faces belong to idx >= 100, inside the Review grid's
        # initial window (the New seat renders first, GRID_MOUNT_INITIAL)
        self.assertEqual(q("""
            SELECT COUNT(*) FROM faces f JOIN persons p ON p.id = f.person_id
            WHERE p.state = 'created' AND p.id > ? AND p.id <= ?
              AND f.link_status = 'provisional'""",
            [seed.N_UNKNOWN + seed.N_BINS,
             seed.N_UNKNOWN + seed.N_BINS + 100]), 0)
        # every face is owned — no personless debris (the duplicate-seq
        # audit groups personless faces into one bucket and fails)
        self.assertEqual(q("SELECT COUNT(*) FROM faces WHERE person_id IS NULL"), 0)
        # images holding two or more visible persons (the two-person card)
        self.assertGreaterEqual(q("""
            SELECT COUNT(*) FROM (SELECT image_id FROM faces
                                 WHERE state != 'discarded'
                                 GROUP BY image_id
                                 HAVING COUNT(DISTINCT person_id) >= 2)"""), 100)
        # described faces (appearance groups, §4.6) and pinned primaries (§4.5)
        self.assertGreater(q("SELECT COUNT(*) FROM faces WHERE description IS NOT NULL"), 0)
        self.assertGreater(q("SELECT COUNT(*) FROM persons WHERE primary_face_id IS NOT NULL"), 0)
        self.assertGreater(q("SELECT COUNT(*) FROM persons WHERE primary_pinned = 1"), 0)


class SeedDeterminismTest(unittest.TestCase):
    """Byte-stable output: two runs produce identical files (#526)."""

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="whot-seed526-det-"))

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def test_two_runs_are_byte_identical(self):
        a = self.dir / "a.db"
        b = self.dir / "b.db"
        counts_a = seed_to(a)
        counts_b = seed_to(b)
        self.assertEqual(counts_a, counts_b)
        self.assertEqual(a.read_bytes(), b.read_bytes(),
                         "the seed must be byte-stable across runs")
        # the WAL sidecars are checkpointed away — a single clean file
        self.assertFalse(Path(str(a) + "-wal").exists())
        self.assertFalse(Path(str(a) + "-shm").exists())

    def test_existing_output_is_replaced(self):
        out = self.dir / "c.db"
        out.write_bytes(b"stale junk")
        seed_to(out)
        self.assertNotEqual(out.read_bytes(), b"stale junk")


class SeedDriftTest(unittest.TestCase):
    """DDL/script drift is refused up-front — the DDL and the seed stay
    in step (scripts-design §12)."""

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="whot-seed526-drift-"))
        self.out = self.dir / "faces.db"

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def test_drifted_ddl_version_is_refused(self):
        drifted = self.dir / "schema.sql"
        drifted.write_text(
            seed.SCHEMA_SQL.read_text()
            .replace("VALUES ('2.0', datetime('now'))",
                     "VALUES ('9.9', datetime('now'))"))
        original = seed.SCHEMA_SQL
        seed.SCHEMA_SQL = drifted
        try:
            with self.assertRaises(ValueError) as ctx:
                seed_to(self.out)
            self.assertIn("schema drift", str(ctx.exception))
        finally:
            seed.SCHEMA_SQL = original

    def test_missing_ddl_is_refused(self):
        original = seed.SCHEMA_SQL
        seed.SCHEMA_SQL = self.dir / "no-such-schema.sql"
        try:
            with self.assertRaises(FileNotFoundError):
                seed_to(self.out)
        finally:
            seed.SCHEMA_SQL = original


class SeedDumpSnapHandoffTest(unittest.TestCase):
    """The seed -> dump_snap hand-off: the snapshot the mock serves
    carries the corpus and passes the #524 preflight gate."""

    @classmethod
    def setUpClass(cls):
        cls.dir = Path(tempfile.mkdtemp(prefix="whot-seed526-dump-"))
        cls.db = cls.dir / "faces.db"
        cls.counts = seed_to(cls.db)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir, ignore_errors=True)

    def test_dump_snap_reads_the_seeded_db(self):
        import json
        proc = subprocess.run(
            [sys.executable, str(DUMP_SNAP), "--db", str(self.db)],
            capture_output=True, text=True, timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        snap = json.loads((DUMP_SNAP.parent / "snap.json").read_text())
        self.assertEqual(len(snap["persons"]), self.counts["persons"])
        self.assertEqual(len(snap["faces"]), self.counts["faces"])
        self.assertEqual(len(snap["images"]), self.counts["images"])
        self.assertEqual(len(snap["imports"]), self.counts["rolls"])
        # the preflight gate the GUI suite enforces (#524)
        self.assertGreaterEqual(len(snap["persons"]), 100)
        self.assertGreaterEqual(len(snap["faces"]), 1000)


if __name__ == "__main__":
    unittest.main()