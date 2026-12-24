# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""Tests for scripts/annotation_snapshot.py (export/restore).

Run: python3 -m unittest discover -s test
Builds old/new databases from database/schema.sql — no local data needed.
"""
from __future__ import annotations

import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import annotation_snapshot as ansi  # noqa: E402

SCHEMA = Path(__file__).resolve().parent.parent / "database" / "schema.sql"
NOW = "2026-10-15T00:00:00"
HASH = "a" * 64


def build_db(path: Path) -> None:
    con = sqlite3.connect(path)
    con.executescript(SCHEMA.read_text())
    con.execute(
        "INSERT INTO imports(id, path, started_at) VALUES (1, '/tmp/roll1', ?)", (NOW,))
    con.execute(
        "INSERT INTO images(id, content_hash, width, height, primary_path, state, "
        "orientation, type, created_at) VALUES (1, ?, 100, 100, 'a.jpg', 'scanned', "
        "'landscape', 'processed', ?)", (HASH, NOW))
    con.execute(
        "INSERT INTO persons(id, name, state, created_at) VALUES (1, 'Unknown1', 'created', ?)",
        (NOW,))
    con.execute("INSERT INTO person_groups(person_id, path) VALUES (1, 'Unknown')")
    con.execute(
        "INSERT INTO persons(id, name, state, created_at) VALUES (2, 'Unknown2', 'created', ?)",
        (NOW,))
    con.execute("INSERT INTO person_groups(person_id, path) VALUES (2, 'Unknown')")
    for fid, (x, y), seq, conf in [
        (1, (10, 10), 1, 0.9), (2, (50, 50), 2, 0.8), (3, (80, 5), 3, 0.7),
    ]:
        con.execute(
            "INSERT INTO faces(id, image_id, x, y, w, h, person_id, link_status, state, "
            "origin, name, seq, confidence, preview, detected_in_import_id, created_at) "
            "VALUES (?, 1, ?, ?, 20, 20, 1, 'provisional', 'detected', 'insightface', "
            "'Unknown1-?', ?, ?, ?, 1, ?)",
            (fid, x, y, seq, conf, f"prev{fid}".encode(), NOW))
    # a second, never-renamed importer cluster: its face keeps its person on restore
    con.execute(
        "INSERT INTO faces(id, image_id, x, y, w, h, person_id, link_status, state, "
        "origin, name, seq, confidence, preview, detected_in_import_id, created_at) "
        "VALUES (4, 1, 5, 60, 20, 20, 2, 'provisional', 'detected', 'insightface', "
        "'Unknown2-1', 1, 0.6, ?, 1, ?)",
        (b"prev4", NOW))
    con.commit()
    con.close()


def apply_user_work(db: Path) -> None:
    """Simulate what a session of GUI work would leave behind (db1)."""
    con = sqlite3.connect(db)
    con.execute("UPDATE persons SET name = 'Alice', note = 'mom', "
                "primary_face_id = 1, primary_pinned = 1 WHERE id = 1")
    con.execute("DELETE FROM person_groups WHERE person_id = 1")
    con.execute("INSERT INTO person_groups VALUES (1, 'family|test')")
    con.execute("UPDATE faces SET link_status = 'confirmed', description = 'beard', "
                "name = 'Alice-beard-1' WHERE id = 1")
    con.execute("UPDATE faces SET link_status = 'confirmed', description = 'glasses', "
                "name = 'Alice-glasses-2' WHERE id = 2")
    con.execute("UPDATE faces SET link_status = 'rejected' WHERE id IN (3, 4)")
    con.execute(
        "INSERT INTO person_refcrops(person_id, face_id, description, pinned, seq) "
        "VALUES (1, 2, 'glasses', 1, 1)")
    con.commit()
    con.close()



class RoundTripTest(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="whot-ansi-"))
        self.old = self.dir / "old.db"
        self.new = self.dir / "new.db"
        build_db(self.old)
        apply_user_work(self.old)
        build_db(self.new)  # freshly recreated + re-imported state

    def tearDown(self):
        import shutil
        shutil.rmtree(self.dir, ignore_errors=True)

    def test_restore_sweep_uses_the_canonical_rejected_matcher_319(self):
        """the restore sweep must apply the SAME canonical family
        matcher as db.rs — `Rejected<digits>` in i64 range is family
        (an empty shell sweeps, even past u32::MAX, which the old
        u32-based backend validator let users create), while a
        non-digit tail or an out-of-i64-range number is an ordinary
        named person and survives."""
        # matcher parity with db.rs is_rejected_cluster_name
        for name in ["Rejected1", "Rejected4294967296", "rejected7"]:
            self.assertTrue(ansi._is_rejected_cluster(name), name)
        for name in ["Rejected", "Rejected123abc", "Rejected9223372036854775808",
                     "Rejected+7", "Rejected1.5"]:
            self.assertFalse(ansi._is_rejected_cluster(name), name)
        con = sqlite3.connect(self.new)
        for (id, name) in [(90, "Rejected90"),
                           (91, "Rejected4294967296"),
                           (92, "Rejected123abc"),
                           (93, "Rejected9223372036854775808")]:
            con.execute(
                "INSERT INTO persons(id, name, state, created_at) VALUES (?, ?, 'created', ?)",
                (id, name, NOW))
        con.commit(); con.close()
        data = {
            "format": 1, "source_schema": "1.6", "exported_at": NOW,
            "persons": [], "faces": [], "pins": [], "skipped_unknown_pins": 0,
        }
        stats = ansi.do_restore(data, self.new)
        self.assertEqual(stats["unmatched_faces"], 0)
        con = sqlite3.connect(self.new)
        names = {r[0] for r in con.execute(
            "SELECT name FROM persons WHERE id IN (90, 91, 92, 93)")}
        con.close()
        self.assertNotIn("Rejected90", names, "an empty family shell sweeps")
        self.assertNotIn("Rejected4294967296", names,
                         "past u32::MAX is still family (i64 bounds — #319)")
        self.assertIn("Rejected123abc", names,
                      "a non-digit tail is an ordinary named person, never swept")
        self.assertIn("Rejected9223372036854775808", names,
                      "an out-of-i64-range number is an ordinary named person, never swept")

    def test_export_reports_schema_and_decisions(self):
        data = ansi.do_export(self.old)
        self.assertEqual(data["format"], 1)
        self.assertEqual(data["source_schema"], "2.0")
        self.assertEqual([p["name"] for p in data["persons"]], ["Alice"])
        self.assertEqual(data["persons"][0]["groups"], ["family|test"])
        self.assertEqual(data["persons"][0]["note"], "mom")
        self.assertEqual(len(data["faces"]), 4)  # all four have decisions
        self.assertEqual(len(data["pins"]), 1)
        self.assertEqual(data["pins"][0]["group"], "glasses")

    def test_export_excludes_discarded_faces_397(self):
        """§4.58 — Delete is permanent: a discarded face (and any
        pin on it) must never reach the export, so export → recreate →
        restore cannot resurrect it. Without the state filter the face
        slips through (discarded faces are `rejected`, so the
        decision filter keeps it) and comes back as an ordinary face.
        """
        con = sqlite3.connect(self.old)
        con.execute("INSERT INTO persons(id, name, state, created_at) "
                    "VALUES (10, 'Rejected10', 'created', ?)", (NOW,))
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (10, 'Rejected')")
        # the Delete action's shape: re-home onto RejectedN, then discard
        con.execute("UPDATE faces SET person_id = 10, state = 'discarded' "
                    "WHERE id = 3")
        con.execute("INSERT INTO person_refcrops(person_id, face_id, description, "
                    "pinned, seq) VALUES (10, 3, 'gone', 1, 1)")
        con.commit()
        con.close()

        data = ansi.do_export(self.old)
        rects = {(f["x"], f["y"]) for f in data["faces"]}
        self.assertNotIn((80, 5), rects, "the discarded face must not export")
        self.assertEqual(len(data["faces"]), 3, "faces 1, 2 and 4 keep their decisions")
        self.assertNotIn((80, 5), {(p["x"], p["y"]) for p in data["pins"]},
                         "a pin on a discarded face must not export")
        self.assertEqual(len(data["pins"]), 1, "the Alice pin survives")

        # the full round trip: the discarded verdict is never re-applied,
        # and the position stays whatever the re-import left there
        stats = ansi.do_restore(data, self.new)
        self.assertEqual(stats["unmatched_faces"], 0)
        con = sqlite3.connect(self.new)
        row = con.execute("SELECT link_status, state FROM faces WHERE x = 80 AND y = 5").fetchone()
        con.close()
        self.assertEqual(row, ("provisional", "detected"),
                         "the discarded face is not resurrected as a verdict")

    def test_restore_reapplies_everything(self):
        stats = ansi.do_restore(ansi.do_export(self.old), self.new)
        self.assertEqual(stats["unmatched_faces"], 0)
        con = sqlite3.connect(self.new)
        alice = con.execute(
            "SELECT id, note, primary_face_id, primary_pinned FROM persons "
            "WHERE name = 'Alice'").fetchone()
        self.assertIsNotNone(alice, "named person must be recreated")
        self.assertEqual(alice[1], "mom")
        self.assertEqual(alice[3], 1)
        groups = [r[0] for r in con.execute(
            "SELECT path FROM person_groups WHERE person_id = ?", (alice[0],))]
        self.assertEqual(groups, ["family|test"])
        f1 = con.execute(
            "SELECT person_id, link_status, description, seq, name FROM faces "
            "WHERE id = 1").fetchone()
        self.assertEqual(f1[0], alice[0], "face must move to the restored person")
        self.assertEqual(f1[1:], ("confirmed", "beard", 1, "Alice-beard-1"))
        self.assertEqual(alice[2], 1, "primary resolved to the matched face")
        f3 = con.execute(
            "SELECT person_id, link_status, name FROM faces WHERE id = 3").fetchone()
        rej = con.execute("SELECT id FROM persons WHERE name = 'Rejected'").fetchone()
        self.assertIsNotNone(rej, "#165: the restore creates the system person")
        self.assertEqual(
            [r[0] for r in con.execute(
                "SELECT path FROM person_groups WHERE person_id = ?", (rej[0],))],
            ["Rejected"], "#165: the system person carries its seat")
        self.assertEqual(f3[0], rej[0],
                         "#165: a rejected face homes on the system person, not its old cluster")
        self.assertEqual(f3[1:], ("rejected", "Rejected-1"))
        f4 = con.execute(
            "SELECT person_id, link_status, name FROM faces WHERE id = 4").fetchone()
        self.assertEqual(f4[0], rej[0],
                         "#165: every restored rejected face homes on the system person")
        self.assertEqual(f4[1:], ("rejected", "Rejected-2"),
                         "seq/name re-derived against the system person (§4.7)")
        pin = con.execute(
            "SELECT description, pinned, seq FROM person_refcrops WHERE person_id = ?",
            (alice[0],)).fetchone()
        self.assertEqual(pin, ("glasses", 1, 1), "pin restored with its group")
        # Unknown1 lost all three faces -> shell deleted; the
        # rejected face of Unknown2 homes on the system person as well,
        # so that shell loses its last face and is swept (§4.27)
        self.assertEqual(
            con.execute("SELECT count(*) FROM persons WHERE id = 1").fetchone()[0], 0,
            "emptied UnknownN shell must be deleted")
        self.assertEqual(
            con.execute("SELECT count(*) FROM persons WHERE id = 2").fetchone()[0], 0,
            "#165: its rejected face left for the system person — the shell is swept")
        con.close()

    def test_legacy_pre15_export(self):
        con = sqlite3.connect(self.old)
        # pre-1.5 database: no schema_version, pin expressed as 'pin:' prefix
        con.execute("DROP TABLE schema_version")
        con.execute("ALTER TABLE person_refcrops DROP COLUMN pinned")
        con.execute("UPDATE person_refcrops SET description = 'pin:glasses'")
        con.commit()
        con.close()
        data = ansi.do_export(self.old)
        self.assertEqual(data["source_schema"], "pre-1.5")
        self.assertEqual(data["pins"][0]["group"], "glasses", "pin: prefix stripped")
        stats = ansi.do_restore(data, self.new)
        self.assertEqual(stats["unmatched_faces"], 0)
        con = sqlite3.connect(self.new)
        pin = con.execute("SELECT description, pinned FROM person_refcrops").fetchone()
        con.close()
        self.assertEqual(pin, ("glasses", 1))

    def test_export_reads_v17_source(self):
        """The documented upgrade path: export must read a v1.7
        source — rows carrying the derived filename/crop columns — as
        readily as the current schema, while restore targets the
        recreated database."""
        con = sqlite3.connect(self.old)
        con.executescript(
            "ALTER TABLE person_refcrops ADD COLUMN filename TEXT NOT NULL DEFAULT '';"
            "ALTER TABLE person_refcrops ADD COLUMN crop BLOB;")
        con.execute(
            "UPDATE person_refcrops SET filename = 'Alice-glasses-2-1.jpg', "
            "crop = x'63726f70'")
        con.execute("UPDATE schema_version SET version = '1.7'")
        con.commit()
        con.close()
        data = ansi.do_export(self.old)
        self.assertEqual(data["source_schema"], "1.7")
        self.assertEqual(data["pins"][0]["group"], "glasses")
        stats = ansi.do_restore(data, self.new)
        self.assertEqual(stats["unmatched_faces"], 0)
        self.assertEqual(stats["pins"], 1, "the pin round-trips through the upgrade")

    def test_restore_assigns_next_free_seq_511(self):
        """Restore uses MAX+1 per (person, description_key), not the
        exported seq — an unmoved face already holding that seq must
        not collide."""
        data = ansi.do_export(self.old)
        con = sqlite3.connect(self.new)
        con.execute("INSERT INTO persons(id, name, state, created_at)"
                    " VALUES (50, 'Alice', 'created', ?)", (NOW,))
        con.execute("INSERT INTO person_groups VALUES (50, 'family|test')")
        con.execute(
            "INSERT INTO faces(id, image_id, x, y, w, h, person_id, link_status,"
            " state, origin, name, seq, confidence, preview,"
            " detected_in_import_id, created_at, description_key)"
            " VALUES (9, 1, 900, 900, 20, 20, 50, 'provisional', 'detected',"
            " 'insightface', 'Alice-beard-1', 1, 0.5, NULL, 1, ?, 'beard')", (NOW,))
        con.commit(); con.close()
        ansi.do_restore(data, self.new)
        con = sqlite3.connect(self.new)
        rows = con.execute("SELECT seq, name FROM faces WHERE person_id = 50"
                           " AND description_key = 'beard' ORDER BY seq").fetchall()
        con.close()
        self.assertEqual([r[0] for r in rows], [1, 2], "no duplicate seq")
        self.assertEqual(rows[1][1], "Alice-beard-2")

    def test_export_excludes_deleted_persons_512(self):
        """Soft-deleted persons are not exported — restoring them would
        move faces onto a deleted (invisible) person."""
        con = sqlite3.connect(self.old)
        con.execute("INSERT INTO persons(id, name, state, created_at)"
                    " VALUES (3, 'Ghost', 'deleted', ?)", (NOW,))
        con.execute("INSERT INTO person_groups VALUES (3, 'family|test')")
        con.commit(); con.close()
        data = ansi.do_export(self.old)
        self.assertNotIn("Ghost", [p["name"] for p in data["persons"]])

    def test_restore_refuses_wrong_schema(self):
        con = sqlite3.connect(self.new)
        con.execute("UPDATE schema_version SET version = '1.4'")
        con.commit()
        con.close()
        with self.assertRaises(SystemExit):
            ansi.do_restore(ansi.do_export(self.old), self.new)

    def test_restore_keeps_rejectedn_cluster_bins_266(self):
        """a v8-era snapshot records each rejected face's cluster
        bin owner (`RejectedN`); restore replays it — the insightface
        cluster association travels through the snapshot. An EMPTY
        recorded bin is swept (§4.27 extends to the family)."""
        con = sqlite3.connect(self.old)
        con.executescript(
            "INSERT INTO persons(id, name, state, created_at) "
            "VALUES (3, 'Rejected1', 'created', '" + NOW + "'),"
            "       (4, 'Rejected2', 'created', '" + NOW + "'),"
            "       (9, 'Rejected3', 'created', '" + NOW + "');"
            "INSERT INTO person_groups(person_id, path) VALUES "
            " (3, 'Rejected'), (4, 'Rejected'), (9, 'Rejected');"
            # faces 3/4 rejected onto recorded cluster bins; face 2 too
            "UPDATE faces SET person_id = 3, link_status = 'rejected', seq = 1, "
            "name = 'Rejected1-1' WHERE id = 2;"
            "UPDATE faces SET person_id = 4, link_status = 'rejected', seq = 1, "
            "description = 'glasses', description_key = 'glasses', "
            "name = 'Rejected2-glasses-1' WHERE id = 3;"
            "UPDATE faces SET person_id = 4, link_status = 'rejected', seq = 2, "
            "description = 'glasses', description_key = 'glasses', "
            "name = 'Rejected2-glasses-2' WHERE id = 4;")
        con.commit(); con.close()
        data = ansi.do_export(self.old)
        bins = [(p["name"], p["groups"]) for p in data["persons"]
                if p["name"].startswith("Rejected")]
        self.assertEqual(bins, [("Rejected1", ["Rejected"]),
                                ("Rejected2", ["Rejected"]),
                                ("Rejected3", ["Rejected"])],
                         "the bins are exported as persons with their seat")
        owners = {f["person"] for f in data["faces"] if f["link_status"] == "rejected"}
        self.assertEqual(owners, {"Rejected1", "Rejected2"},
                         "each rejected face records its cluster bin")
        stats = ansi.do_restore(data, self.new)
        self.assertEqual(stats["unmatched_faces"], 0)
        con = sqlite3.connect(self.new)
        for name, fid in [("Rejected1", 2), ("Rejected2", 3)]:
            row = con.execute(
                "SELECT p.name, f.name FROM faces f "
                "JOIN persons p ON p.id = f.person_id WHERE f.id = ?",
                (fid,)).fetchone()
            expect = "Rejected1-glasses-1" if name == "Rejected1" else "Rejected2-glasses-1"
            self.assertEqual(row, (name, expect),
                             f"the bin association is preserved for {name}")
        # per-bin per-group numbering restarts and stays contiguous
        # (§4.7/§4.35/§4.28) regardless of the snapshot's face order
        glass = con.execute(
            "SELECT f.id, f.seq, f.name FROM faces f "
            "JOIN persons p ON p.id = f.person_id "
            "WHERE p.name = 'Rejected2' AND f.name LIKE 'Rejected2-glasses-%' "
            "ORDER BY f.seq").fetchall()
        self.assertEqual(glass, [(3, 1, "Rejected2-glasses-1"), (4, 2, "Rejected2-glasses-2")])
        # the empty recorded bin is swept; the legacy-named single bin
        # never appears in a v8-era restore that needs no legacy park
        self.assertEqual(
            con.execute(
                "SELECT count(*) FROM persons WHERE name = 'Rejected3'").fetchone()[0],
            0, "empty RejectedN bin swept (§4.27/#266)")
        self.assertEqual(
            con.execute(
                "SELECT count(*) FROM persons WHERE name = 'Rejected'").fetchone()[0],
            0, "no legacy bin is created when every face has a recorded bin")
        con.close()

    def test_unmatched_face_is_reported_not_dropped(self):
        data = ansi.do_export(self.old)
        data["faces"].append({"hash": "b" * 64, "x": 0, "y": 0, "w": 10, "h": 10,
                              "person": None, "link_status": "confirmed",
                              "description": None, "seq": 1})
        stats = ansi.do_restore(data, self.new)
        self.assertEqual(stats["unmatched_faces"], 1)
        self.assertEqual(stats["faces"], 4)

    def test_json_roundtrip_is_stable(self):
        data = ansi.do_export(self.old)
        again = json.loads(json.dumps(data))
        self.assertEqual(data, again)

    def test_restore_housekeeping_primary_refcrops_shells(self):
        """restore writes faces directly, so it must also do the
        derived-state maintenance: machine primary, auto refcrops, and
        deletion of the UnknownN shells the moves emptied."""
        data = {
            "format": 1, "source_schema": "1.6", "exported_at": NOW,
            "persons": [{"name": "Bob", "state": "created", "note": None,
                         "groups": ["family|test"],
                         "primary": None, "primary_pinned": 0}],
            # take face 1 (conf .90) from Unknown1 and face 4 (conf .60)
            # from Unknown2 — the latter move empties Unknown2
            "faces": [
                {"hash": HASH, "x": 10, "y": 10, "w": 20, "h": 20,
                 "person": "Bob", "link_status": "confirmed", "description": None,
                 "seq": 1},
                {"hash": HASH, "x": 5, "y": 60, "w": 20, "h": 20,
                 "person": "Bob", "link_status": "confirmed", "description": None,
                 "seq": 2},
            ],
            "pins": [], "skipped_unknown_pins": 0,
        }
        stats = ansi.do_restore(data, self.new)
        self.assertEqual(stats["unmatched_faces"], 0)
        self.assertEqual(stats["shells_deleted"], 1, "emptied Unknown2 shell")
        con = sqlite3.connect(self.new)
        self.assertIsNone(con.execute(
            "SELECT id FROM persons WHERE name LIKE 'Unknown%' "
            "AND NOT EXISTS (SELECT 1 FROM faces f WHERE f.person_id = persons.id)"
        ).fetchone(), "no faceless UnknownN shell may remain")
        bob = con.execute("SELECT id FROM persons WHERE name = 'Bob'").fetchone()
        self.assertIsNotNone(bob)
        prim = con.execute(
            "SELECT primary_face_id, primary_pinned FROM persons WHERE id = ?",
            (bob[0],)).fetchone()
        self.assertEqual(prim, (1, 0), "machine primary = highest-confidence face")
        rc = con.execute(
            "SELECT pr.face_id, pr.description, pr.seq, pr.pinned,"
            " f.name || '-' || pr.seq || '.jpg' FROM person_refcrops pr"
            " JOIN faces f ON f.id = pr.face_id"
            " WHERE pr.person_id = ? ORDER BY pr.seq", (bob[0],)).fetchall()
        self.assertEqual(len(rc), 1, "only the non-primary confirmed face qualifies")
        self.assertEqual(rc[0][0], 4, "face 4 is Bob's non-primary confirmed face")
        self.assertEqual(rc[0][1], "")
        self.assertEqual(rc[0][2], 1)
        self.assertEqual(rc[0][3], 0)
        self.assertEqual(rc[0][4], "Bob-2-1.jpg", "<face name>-<seq>.jpg like db.rs")
        self.assertIsNotNone(con.execute(
            "SELECT id FROM persons WHERE name = 'Unknown1'").fetchone(),
            "Unknown1 keeps its remaining faces and survives")
        con.close()


if __name__ == "__main__":
    unittest.main()
