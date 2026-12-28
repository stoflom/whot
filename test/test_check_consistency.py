# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for scripts/check_consistency.py (#491).

Run: python3 -m pytest test/test_check_consistency.py
Builds a faces.db from database/schema.sql in a temp dir and seeds it
directly (FKs off, like the other script tests) so each invariant
class can be violated on its own.
"""
from __future__ import annotations

import contextlib
import io
import shutil
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import check_consistency as cc  # noqa: E402

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SCHEMA = PROJECT_ROOT / "database" / "schema.sql"
NOW = "2026-01-01 00:00:00"


def make_db(path: Path) -> sqlite3.Connection:
    con = sqlite3.connect(path)
    con.executescript(SCHEMA.read_text())
    con.execute(
        "INSERT INTO imports(id, path, started_at) VALUES (1, '/tmp/roll', ?)", (NOW,))
    con.execute(
        "INSERT INTO images(id, content_hash, width, height, primary_path,"
        " state, created_at) VALUES (1, ?, 100, 100, '/a.jpg', 'scanned', ?)",
        (f"{1:064d}", NOW))
    return con


def person(con, pid, name, state="created"):
    # primary_face_id is set afterwards (FK: the face must exist first)
    con.execute(
        "INSERT INTO persons(id, name, state, created_at) VALUES (?, ?, ?, ?)",
        (pid, name, state, NOW))
    con.execute("INSERT INTO person_groups VALUES (?, 'Accepted')", (pid,))


def set_primary(con, pid, fid):
    con.execute("UPDATE persons SET primary_face_id = ? WHERE id = ?", (fid, pid))


def face(con, fid, pid, status="confirmed", state="detected", provisional=None, x=None):
    con.execute(
        "INSERT INTO faces(id, image_id, x, y, w, h, person_id,"
        " provisional_person_id, link_status, state, name, seq, preview,"
        " detected_in_import_id, created_at)"
        " VALUES (?, 1, ?, 0, 10, 10, ?, ?, ?, ?, ?, ?, x'aa', 1, ?)",
        (fid, x if x is not None else fid * 10, pid, provisional, status, state,
         f"F{fid}", fid, NOW))


class CheckConsistencyTest(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="whot-check491-"))
        self.db = self.dir / "faces.db"
        self.con = make_db(self.db)
        # executescript leaves the schema INSERT in a pending
        # transaction; commit so PRAGMA toggles actually take effect
        self.con.commit()

    def tearDown(self):
        self.con.close()
        shutil.rmtree(self.dir, ignore_errors=True)

    def run_main(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            rc = cc.main(list(argv))
        return rc, out.getvalue(), err.getvalue()

    def q(self, sql, *args):
        return self.con.execute(sql, args).fetchall()

    def seed_clean(self):
        person(self.con, 1, "Alice")
        face(self.con, 1, 1, "confirmed", provisional=1)
        set_primary(self.con, 1, 1)
        self.con.commit()

    # ------------------------------------------------------------ matchers

    def test_is_rejected_cluster_canonical(self):
        self.assertTrue(cc.is_rejected_cluster("Rejected1"))
        self.assertTrue(cc.is_rejected_cluster("rejected4294967296"))
        self.assertFalse(cc.is_rejected_cluster("Rejected123abc"))
        self.assertFalse(cc.is_rejected_cluster("Rejected9223372036854775808"))
        self.assertFalse(cc.is_rejected_cluster("Rejected"))

    def test_help_documents_dry_run_and_full_output(self):
        out, err = io.StringIO(), io.StringIO()
        with self.assertRaises(SystemExit) as cm, \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            cc.main(["-h"])
        self.assertEqual(cm.exception.code, 0)
        text = " ".join(out.getvalue().split())
        self.assertIn("dry run", text)
        self.assertIn("prints all findings", text)
        self.assertIn("hide only status lines", text)
        self.assertNotIn("--samples", text)

    # ------------------------------------------------------------ clean

    def test_clean_db_passes(self):
        self.seed_clean()
        rc, out, err = self.run_main(str(self.db), "-q")
        self.assertEqual(rc, 0, out + err)
        self.assertIn("clean", out)
        self.assertIn("this is a dry run only", out)
        self.assertIn("consider making a backup", out)

    def test_all_finding_rows_printed_and_quiet_keeps_them(self):
        for i in range(1, 13):
            person(self.con, i, f"Ghost{i}")
            self.con.execute("DELETE FROM person_groups WHERE person_id = ?", (i,))
        self.con.commit()
        rc, out, _err = self.run_main(str(self.db), "-q")
        self.assertEqual(rc, 1)
        self.assertIn("FAIL: groupless-persons — 12", out)
        for i in range(1, 13):
            self.assertIn(f"#{i} Ghost{i}", out)
        self.assertNotIn("… and", out)
        self.assertIn("check_consistency.py — faces.db consistency audit", out)
        self.assertNotIn("schema v2.0 — checking", out)
        self.assertIn("FAIL,", out)

    def test_schema_gate_refuses_wrong_version(self):
        self.seed_clean()
        self.con.execute("UPDATE schema_version SET version = '1.9'")
        self.con.commit()
        rc, _out, err = self.run_main(str(self.db))
        self.assertEqual(rc, 1)
        self.assertIn("schema v1.9", err)

    # ------------------------------------------------------------ checks

    def test_stale_shells_zero_row_and_discarded_only(self):
        self.seed_clean()
        person(self.con, 2, "Rejected100")   # only a discarded face
        face(self.con, 2, 2, "rejected", state="discarded", provisional=2, x=20)
        person(self.con, 3, "Unknown5")      # zero rows at all
        person(self.con, 4, "Rejected123abc")  # non-family: never a shell
        self.con.commit()
        findings = {f.key: f for f in cc.collect_checks(self.con)}
        self.assertEqual(findings["stale-shells"].count, 2)
        self.assertEqual(findings["stale-shells"].severity, "FAIL")
        rc, out, _err = self.run_main(str(self.db), "-q")
        self.assertEqual(rc, 1)
        self.assertIn("stale-shells", out)

    def test_lowercase_rejected_shell_is_found_and_swept(self):
        person(self.con, 2, "rejected100")   # canonical prefix, lowercase
        self.con.commit()
        findings = {f.key: f for f in cc.collect_checks(self.con)}
        self.assertEqual(findings["stale-shells"].count, 1)
        rc, out, err = self.run_main(str(self.db), "--fix", "-q")
        self.assertEqual(rc, 0, out + err)
        self.assertIn("swept 1 stale shell", out)
        self.assertEqual(self.q("SELECT name FROM persons"), [])
        self.assertEqual(len(list(self.dir.glob("*.pre-consistency-*"))), 1)

    def test_groupless_stale_primary_bad_refcrop(self):
        person(self.con, 1, "Alice")
        face(self.con, 1, 1, "rejected", provisional=1)
        set_primary(self.con, 1, 1)   # primary = a rejected face
        person(self.con, 2, "Bob")                 # groupless below
        face(self.con, 2, 2, "provisional", provisional=2, x=20)
        self.con.execute("DELETE FROM person_groups WHERE person_id = 2")
        self.con.execute(
            "INSERT INTO person_refcrops VALUES (2, 2, '', 0, 1)")  # not confirmed
        self.con.commit()
        findings = {f.key: f for f in cc.collect_checks(self.con)}
        self.assertEqual(findings["groupless-persons"].count, 1)
        self.assertEqual(findings["stale-primaries"].count, 1)
        self.assertEqual(findings["ineligible-refcrops"].count, 1)
        self.assertEqual(findings["rejected-off-bin"].count, 1)  # face 1 on Alice

    def test_rejected_with_no_person_is_off_bin_514(self):
        person(self.con, 1, "Rejected")
        face(self.con, 1, None, "rejected")   # unowned rejected face
        self.con.commit()
        findings = {f.key: f for f in cc.collect_checks(self.con)}
        self.assertEqual(findings["rejected-off-bin"].count, 1)
        self.assertIn("no person", findings["rejected-off-bin"].rows[0])

    def test_duplicate_seq_and_description_key_divergence_520(self):
        person(self.con, 1, "Alice")
        face(self.con, 1, 1, "confirmed")
        face(self.con, 2, 1, "confirmed", x=20)
        self.con.execute("UPDATE faces SET seq = 1 WHERE id = 2")
        self.con.execute("UPDATE faces SET description = 'glasses'"
                         " WHERE id = 1")  # description_key still ''
        self.con.commit()
        findings = {f.key: f for f in cc.collect_checks(self.con)}
        self.assertEqual(findings["duplicate-seq"].count, 1)
        self.assertEqual(findings["description-key-divergence"].count, 1)

    def test_duplicate_seq_scoped_to_owned_faces_542(self):
        # discarded personless debris (stale-shell sweep residue) keeps
        # historical name/seq labels — sharing a (NULL, '', seq) bucket
        # is not a collision and must not FAIL (#542)
        face(self.con, 1, None, "rejected", state="discarded")
        face(self.con, 2, None, "rejected", state="discarded")
        self.con.execute("UPDATE faces SET seq = 1 WHERE id = 2")
        self.con.commit()
        findings = {f.key: f for f in cc.collect_checks(self.con)}
        self.assertEqual(findings["duplicate-seq"].count, 0)
        self.assertEqual(findings["personless-visible"].count, 0)

    def test_personless_visible_face_is_debris_542(self):
        # a VISIBLE face with no person is genuine debris — surfaced
        # by its own check, still not a duplicate-seq (#542)
        face(self.con, 1, None, "provisional")
        face(self.con, 2, None, "provisional")
        self.con.execute("UPDATE faces SET seq = 1 WHERE id = 2")
        self.con.commit()
        findings = {f.key: f for f in cc.collect_checks(self.con)}
        self.assertEqual(findings["duplicate-seq"].count, 0)
        self.assertEqual(findings["personless-visible"].count, 2)
        # WARN: since #549 a zombie purge discards the faces it owned, so
        # this check surfaces only legacy orphans / FKs-off damage — the
        # cleanup path is --recover-person-refs / --discard-person-refs
        self.assertEqual(findings["personless-visible"].severity, "WARN")
        self.assertIn("visible with no person", findings["personless-visible"].rows[0])

    def test_dangling_and_deleted_provisional(self):
        # FK pragma is a no-op inside a transaction — toggle between inserts
        self.con.execute("PRAGMA foreign_keys = OFF")  # an FK-off writer
        person(self.con, 1, "Alice")
        self.con.commit()  # close the tx so the pragma above stays OFF
        face(self.con, 1, 1, "confirmed", provisional=999)  # missing person
        self.con.execute("PRAGMA foreign_keys = ON")
        person(self.con, 2, "Ghost", state="deleted")       # hides a face
        face(self.con, 2, 2, "provisional", provisional=2, x=20)
        self.con.commit()
        findings = {f.key: f for f in cc.collect_checks(self.con)}
        self.assertEqual(findings["dangling-provisional-id"].count, 1)
        self.assertEqual(findings["dangling-provisional-id"].severity, "FAIL")
        self.assertEqual(findings["provisional-to-deleted"].count, 1)
        self.assertEqual(findings["deleted-persons"].count, 1)
        self.assertEqual(findings["deleted-persons"].severity, "WARN")

    def test_warn_only_still_exits_zero(self):
        person(self.con, 1, "Ghost", state="deleted")
        face(self.con, 1, 1, "provisional", provisional=1)
        person(self.con, 2, "UnknownX")  # non-numeric Unknown* name
        face(self.con, 2, 2, "provisional", provisional=2, x=20)
        self.con.commit()
        rc, out, _err = self.run_main(str(self.db))
        self.assertEqual(rc, 0, out)
        self.assertIn("WARN: deleted-persons", out)
        self.assertIn("WARN: reserved-names", out)

    def test_duplicate_names_warn(self):
        person(self.con, 1, "Alice")
        person(self.con, 2, "alice")     # case-fold duplicate
        person(self.con, 3, "Bob")
        self.con.commit()
        findings = {f.key: f for f in cc.collect_checks(self.con)}
        self.assertEqual(findings["duplicate-names"].count, 1)
        self.assertEqual(findings["duplicate-names"].severity, "WARN")
        rc, out, _err = self.run_main(str(self.db))
        self.assertEqual(rc, 0, out)
        self.assertIn("WARN: duplicate-names — 1", out)
        self.assertIn("#1, #2", out)

    # ------------------------------------------------------------ --fix

    def test_fix_sweeps_only_stale_shells_with_backup(self):
        self.seed_clean()
        person(self.con, 2, "Rejected100")
        face(self.con, 2, 2, "rejected", state="discarded", provisional=2, x=20)
        person(self.con, 3, "Unknown5")
        person(self.con, 4, "Rejected123abc")
        self.con.commit()
        rc, out, err = self.run_main(str(self.db), "--fix", "-q")
        self.assertEqual(rc, 0, out + err)
        self.assertIn("swept 2 stale shell", out)
        self.assertNotIn("this is a dry run only", out)
        self.assertEqual(
            self.q("SELECT name FROM persons ORDER BY id"),
            [("Alice",), ("Rejected123abc",)])
        # the discarded face lost its owner + provisional pointers
        self.assertEqual(
            self.q("SELECT person_id, provisional_person_id FROM faces WHERE id = 2"),
            [(None, None)])
        backups = list(self.dir.glob("*.pre-consistency-*"))
        self.assertEqual(len(backups), 1, "one backup, taken before the write")

    def test_fix_vacuums_before_and_after_sweep(self):
        self.seed_clean()
        person(self.con, 2, "Rejected100")
        face(self.con, 2, 2, "rejected", state="discarded", provisional=2, x=20)
        self.con.commit()
        calls: list[str] = []
        with mock.patch.object(
                cc, "vacuum", side_effect=lambda con, ui, when: calls.append(when)):
            rc, out, err = self.run_main(str(self.db), "--fix", "-q")
        self.assertEqual(rc, 0, out + err)
        self.assertEqual(calls, ["before", "after"])
        self.assertIn("swept 1 stale shell", out)

    def test_sqlite_integrity_check_fails_on_fk_violation(self):
        self.con.execute("PRAGMA foreign_keys = OFF")  # an FK-off external writer
        person(self.con, 1, "Alice")
        self.con.commit()
        face(self.con, 1, 1, "confirmed", provisional=999)  # missing person
        self.con.commit()
        findings = {f.key: f for f in cc.collect_checks(self.con)}
        self.assertGreaterEqual(findings["sqlite-integrity"].count, 1)
        self.assertEqual(findings["sqlite-integrity"].severity, "FAIL")
        rc, out, _err = self.run_main(str(self.db))
        self.assertEqual(rc, 1)
        self.assertIn("FAIL: sqlite-integrity", out)

    def test_fix_with_no_stale_shells_writes_nothing(self):
        self.seed_clean()
        with mock.patch.object(cc, "vacuum") as vacuum:
            rc, out, _err = self.run_main(str(self.db), "--fix")
        self.assertEqual(rc, 0)
        self.assertIn("no stale shells", out)
        self.assertNotIn("this is a dry run only", out)
        self.assertEqual(list(self.dir.glob("*.pre-consistency-*")), [])
        vacuum.assert_not_called()

    # ---------------------------------------------------- --purge-deleted

    def test_purge_deleted_hard_deletes_zombies_discarding_faces_549(self):
        # a zombie hiding a visible face + a provisional pointer to it
        person(self.con, 1, "Ghost", state="deleted")
        face(self.con, 1, 1, "provisional", provisional=1)
        person(self.con, 2, "Alice")
        face(self.con, 2, 2, "confirmed", provisional=1)  # provisional = zombie
        # #551: owned by the zombie, but the provisional target is live
        face(self.con, 3, 1, "confirmed", provisional=2)
        person(self.con, 3, "Bob")
        self.con.execute("INSERT INTO person_refcrops VALUES (1, 1, '', 0, 1)")
        self.con.commit()
        rc, out, err = self.run_main(str(self.db), "--purge-deleted", "-q")
        self.assertEqual(rc, 0, out + err)
        self.assertIn("purged 1 deleted person", out)
        self.assertIn("discarded 2 face", out)
        self.assertEqual(
            self.q("SELECT id, name, state FROM persons ORDER BY id"),
            [(2, "Alice", "created"), (3, "Bob", "created")])
        # #549: the zombie's owned face becomes discarded residue (owner
        # + provisional released, historical name/seq kept invisibly);
        # Alice's face lost only the provisional pointer (owner untouched)
        self.assertEqual(
            self.q("SELECT person_id, provisional_person_id, state FROM faces ORDER BY id"),
            [(None, None, "discarded"), (2, None, "detected"), (None, None, "discarded")])
        # #551: face 3's live-provisional pointer is released with the
        # discard, not kept on discarded residue
        self.assertEqual(self.q("SELECT * FROM person_groups WHERE person_id = 1"), [])
        self.assertEqual(self.q("SELECT * FROM person_refcrops"), [])
        self.assertEqual(len(list(self.dir.glob("*.pre-consistency-*"))), 1)
        # the re-check is clean: the zombie's face is now discarded
        # residue, so no deleted-persons / personless-visible WARN remains
        self.assertIn("re-check: 0 FAIL, 0 WARN", out)

    def test_purge_deleted_with_no_zombies_writes_nothing(self):
        self.seed_clean()
        with mock.patch.object(cc, "vacuum") as vacuum:
            rc, out, _err = self.run_main(str(self.db), "--purge-deleted")
        self.assertEqual(rc, 0)
        self.assertIn("no deleted persons", out)
        self.assertIn("nothing to write", out)
        self.assertEqual(list(self.dir.glob("*.pre-consistency-*")) , [])
        vacuum.assert_not_called()

    def test_fix_and_purge_together(self):
        person(self.con, 1, "Ghost", state="deleted")
        face(self.con, 1, 1, "provisional", provisional=1)
        person(self.con, 2, "Unknown9")  # zero-face stale shell
        self.con.commit()
        rc, out, err = self.run_main(str(self.db), "--fix", "--purge-deleted", "-q")
        self.assertEqual(rc, 0, out + err)
        self.assertIn("swept 1 stale shell", out)
        self.assertIn("purged 1 deleted person", out)
        self.assertEqual(self.q("SELECT id FROM persons"), [])
        self.assertEqual(len(list(self.dir.glob("*.pre-consistency-*"))), 1)

    def test_purge_failure_message_is_accurate(self):
        self.seed_clean()
        with mock.patch.object(cc, "do_fix", side_effect=RuntimeError("boom")):
            rc, out, err = self.run_main(str(self.db), "--purge-deleted")
        self.assertEqual(rc, 1)
        self.assertIn("write path FAILED: boom", err)
        self.assertIn("write path failed", out)

    def test_fix_failure_message_is_accurate(self):
        self.seed_clean()
        with mock.patch.object(cc, "do_fix", side_effect=RuntimeError("boom")):
            rc, out, err = self.run_main(str(self.db), "--fix")
        self.assertEqual(rc, 1)
        self.assertIn("write path FAILED: boom", err)
        self.assertIn("pre-commit errors roll back", err)
        self.assertNotIn("rolled back or left unchanged", err)

    # ------------------------------------------------- #550 person-refs

    def test_recover_person_refs_mints_fresh_owners_550(self):
        # personless provisional + dangling confirmed faces get fresh
        # UnknownN owners; a personless rejected face lands on a RejectedN
        # bin; a dangling person_id on a discarded face is NULLed
        self.con.execute("PRAGMA foreign_keys = OFF")  # an FK-off writer
        person(self.con, 1, "Ghost", state="deleted")
        self.con.commit()  # close the tx so the pragma above stays OFF
        face(self.con, 1, None, "provisional")                  # personless visible
        face(self.con, 2, 999, "confirmed")                     # dangling owner
        face(self.con, 3, None, "rejected")                     # personless rejected
        face(self.con, 4, 999, "confirmed", state="discarded")  # dangling discarded
        self.con.commit()
        rc, out, err = self.run_main(str(self.db), "--recover-person-refs", "-q")
        self.assertEqual(rc, 0, out + err)
        self.assertIn("recovered 3 face", out)
        # faces 1-3 moved to fresh mints (Ghost=1, then Unknown1=2,
        # Unknown2=3, Rejected1=4); face 4's dangling owner NULLed.
        # #552: provisional_person_id is the import-time link and is
        # never overwritten (all three started NULL, so they stay NULL)
        self.assertEqual(
            self.q("SELECT person_id, provisional_person_id, state FROM faces ORDER BY id"),
            [(2, None, "detected"), (3, None, "detected"), (4, None, "detected"),
             (None, None, "discarded")])
        self.assertEqual(
            self.q("SELECT name, state FROM persons ORDER BY id"),
            [("Ghost", "deleted"), ("Unknown1", "created"),
             ("Unknown2", "created"), ("Rejected1", "created")])
        # #552: seats re-derive from the moved faces' statuses — a
        # confirmed-only Unknown is Accepted, not New
        self.assertEqual(
            self.q("SELECT person_id, path FROM person_groups"
                   " WHERE person_id > 1 ORDER BY person_id, path"),
            [(2, "New"), (3, "Accepted"), (4, "Rejected")])
        # #552: primaries backfill (rejected faces are ineligible)
        self.assertEqual(
            self.q("SELECT id, primary_face_id FROM persons ORDER BY id"),
            [(1, None), (2, 1), (3, 2), (4, None)])
        self.assertEqual(len(list(self.dir.glob("*.pre-consistency-*"))), 1)

    def test_recover_person_refs_numbering_is_max_based_550(self):
        # numbering continues from the existing family max; one RejectedN
        # bin per run serves every rejected face of the run. Unknown5 and
        # Rejected3 each keep a visible face so they are not stale shells.
        person(self.con, 1, "Unknown5")
        person(self.con, 2, "Rejected3")
        face(self.con, 4, 1, "confirmed")     # keeps Unknown5 off the shell list
        face(self.con, 5, 2, "rejected")      # keeps Rejected3 off the shell list
        face(self.con, 1, None, "confirmed")        # -> Unknown6
        face(self.con, 2, None, "rejected")         # -> Rejected4
        face(self.con, 3, None, "rejected")         # -> same Rejected4 bin
        self.con.commit()
        rc, out, err = self.run_main(str(self.db), "--recover-person-refs", "-q")
        self.assertEqual(rc, 0, out + err)
        self.assertEqual(
            [name for (name,) in self.q("SELECT name FROM persons ORDER BY id")],
            ["Unknown5", "Rejected3", "Unknown6", "Rejected4"])
        # the two personless rejected faces share the one new bin; seq/name
        # re-derived MAX-based per (person, description_key)
        self.assertEqual(
            self.q("SELECT person_id, seq, name FROM faces"
                   " WHERE id IN (2, 3) ORDER BY id"),
            [(4, 1, "Rejected4-1"), (4, 2, "Rejected4-2")])

    def test_recover_preserves_valid_provisional_552(self):
        # a valid live provisional pointer survives a recover; a
        # dangling one is released by the stale-provisional pass
        self.con.execute("PRAGMA foreign_keys = OFF")
        person(self.con, 1, "Alice")
        self.con.commit()
        face(self.con, 1, 999, "confirmed", provisional=1)   # valid provisional
        face(self.con, 2, None, "provisional", provisional=1)  # valid provisional
        face(self.con, 3, 999, "confirmed", provisional=999)  # dangling provisional
        self.con.commit()
        rc, out, err = self.run_main(str(self.db), "--recover-person-refs", "-q")
        self.assertEqual(rc, 0, out + err)
        self.assertEqual(
            self.q("SELECT person_id, provisional_person_id FROM faces ORDER BY id"),
            [(2, 1), (3, 1), (4, None)])
        # the minted confirmed person is Accepted-seated, the
        # provisional one New-seated
        self.assertEqual(
            self.q("SELECT person_id, path FROM person_groups"
                   " WHERE person_id > 1 ORDER BY person_id"),
            [(2, "Accepted"), (3, "New"), (4, "Accepted")])

    def test_recover_and_discard_drop_dangling_refcrops_553(self):
        # a refcrop on a dangling owner is an FK violation the pass
        # must not leave behind; a valid refcrop is untouched
        for flag in ("--recover-person-refs", "--discard-person-refs"):
            with self.subTest(flag=flag):
                d = Path(tempfile.mkdtemp(prefix="whot-refcrop553-"))
                try:
                    db = d / "faces.db"
                    con = make_db(db)
                    con.commit()  # close the tx so the pragma takes effect
                    con.execute("PRAGMA foreign_keys = OFF")
                    person(con, 1, "Alice")
                    con.commit()
                    face(con, 1, 999, "confirmed", provisional=1)
                    face(con, 2, 1, "confirmed")
                    con.execute(
                        "INSERT INTO person_refcrops VALUES (999, 1, '', 0, 1)")
                    con.execute(
                        "INSERT INTO person_refcrops VALUES (1, 2, '', 0, 1)")
                    con.commit()
                    rc, out, err = self.run_main(str(db), flag, "-q")
                    self.assertEqual(rc, 0, out + err)
                    self.assertEqual(
                        con.execute(
                            "SELECT person_id, face_id FROM person_refcrops").fetchall(),
                        [(1, 2)], "only the valid refcrop survives")
                    self.assertEqual(con.execute("PRAGMA foreign_key_check").fetchall(), [])
                finally:
                    con.close()
                    shutil.rmtree(d, ignore_errors=True)

    def test_discard_person_refs_discards_invalid_faces_550(self):
        self.con.execute("PRAGMA foreign_keys = OFF")
        person(self.con, 1, "Ghost", state="deleted")
        self.con.commit()
        face(self.con, 1, None, "provisional")             # personless visible
        face(self.con, 2, 999, "confirmed")                # dangling owner
        face(self.con, 3, 1, "confirmed", provisional=1)   # owner valid, provisional stale
        self.con.commit()
        rc, out, err = self.run_main(str(self.db), "--discard-person-refs", "-q")
        self.assertEqual(rc, 0, out + err)
        self.assertIn("discarded 2 invalid-person face", out)
        # the two invalid-owner faces are discarded; face 3 keeps its
        # valid owner but loses the stale (deleted) provisional pointer
        self.assertEqual(
            self.q("SELECT person_id, provisional_person_id, state FROM faces ORDER BY id"),
            [(None, None, "discarded"), (None, None, "discarded"), (1, None, "detected")])
        self.assertEqual(len(list(self.dir.glob("*.pre-consistency-*"))), 1)

    def test_recover_and_discard_are_mutually_exclusive_550(self):
        self.seed_clean()
        with self.assertRaises(SystemExit) as cm, \
                contextlib.redirect_stdout(io.StringIO()), \
                contextlib.redirect_stderr(io.StringIO()):
            self.run_main(str(self.db), "--recover-person-refs",
                          "--discard-person-refs")
        self.assertEqual(cm.exception.code, 2)

    def test_person_ref_findings_print_cleanup_path_550(self):
        face(self.con, 1, None, "provisional")  # personless-visible
        self.con.commit()
        rc, out, err = self.run_main(str(self.db))
        self.assertEqual(rc, 0, out + err)
        self.assertIn("invalid person references", out)
        self.assertIn("--recover-person-refs", out)
        self.assertIn("--discard-person-refs", out)

    def test_recover_person_refs_with_no_invalid_refs_writes_nothing_550(self):
        self.seed_clean()
        with mock.patch.object(cc, "vacuum") as vacuum:
            rc, out, _err = self.run_main(str(self.db), "--recover-person-refs")
        self.assertEqual(rc, 0)
        self.assertIn("nothing to write", out)
        self.assertEqual(list(self.dir.glob("*.pre-consistency-*")), [])
        vacuum.assert_not_called()


if __name__ == "__main__":
    unittest.main()
