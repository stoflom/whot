# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for the pure parts of scripts/import_roll.py.

Run: python3 -m unittest discover -s test
No insightface/cv2/rawpy needed: load_env, numbering, assign_seq,
assign_missing_primaries, associate, the schema gate, the decode
normalisation and fallback chain (fake cv2/rawpy modules) and the
database helpers are exercised. Tests needing the *real* decoders
(cv2/Pillow/tifffile) skip themselves when those are absent — CI
installs numpy only.
"""
from __future__ import annotations

import importlib.util
import io
import os
import sqlite3
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import dbutil  # noqa: E402
import import_roll as ir  # noqa: E402


# ---------------------------------------------------------------- helpers

def vec(*components: float) -> np.ndarray:
    """L2-normalised float32 test vector."""
    v = np.asarray(components, dtype=np.float32)
    return v / np.linalg.norm(v)


def det(embedding: np.ndarray, score: float = 0.9) -> ir.Detection:
    return ir.Detection(box=(0, 0, 10, 10), det_score=score, embedding=embedding)


def write_env(text: str) -> Path:
    fd, name = tempfile.mkstemp(suffix=".env")
    with os.fdopen(fd, "w") as fh:
        fh.write(text)
    return Path(name)


# ---------------------------------------------------------------- load_env

class LoadEnvTest(unittest.TestCase):
    def test_quotes_comments_and_nested_refs(self):
        p = write_env(
            "# comment\n"
            "A=one\n"
            "B=\"${A}/two\"\n"
            "C='${B}/three'\n"
            "  D = spaced  \n"
            "not-a-assignment\n"
        )
        try:
            env = dbutil.load_env(p)
        finally:
            p.unlink()
        self.assertEqual(env["A"], "one")
        self.assertEqual(env["B"], "one/two")
        self.assertEqual(env["C"], "one/two/three")
        self.assertEqual(env["D"], "spaced")

    def test_process_env_fallback(self):           # F15
        os.environ["WHOT_TEST_PROC_VAR"] = "procval"
        p = write_env("X=${WHOT_TEST_PROC_VAR}/pics\nY=${WHOT_UNDEFINED_42}/x\n")
        try:
            env = dbutil.load_env(p)
        finally:
            p.unlink()
            del os.environ["WHOT_TEST_PROC_VAR"]
        self.assertEqual(env["X"], "procval/pics")
        self.assertEqual(env["Y"], "${WHOT_UNDEFINED_42}/x")  # stays literal


# ---------------------------------------------------------------- numbering

class UnknownNumberingTest(unittest.TestCase):
    def test_next_number_over_mixed_names(self):
        names = ["Unknown1", "Unknown3", "Unknownish", "Alice"]
        self.assertEqual(ir._next_unknown_number_for(names), 4)

    def test_non_numeric_ignored(self):
        self.assertEqual(ir._next_unknown_number_for(["Unknown", "unknownX"]), 1)

    def test_empty(self):
        self.assertEqual(ir._next_unknown_number_for([]), 1)


# ---------------------------------------------------------------- seq / primary

# assign_seq keys on description_key (schema)
SEQ_DDL = ("CREATE TABLE faces (id INTEGER PRIMARY KEY, person_id INT, "
           "description TEXT, description_key TEXT, seq INT)")


class AssignSeqTest(unittest.TestCase):
    def test_max_based_seq_is_gap_proof(self):     # F5
        con = sqlite3.connect(":memory:")
        con.execute(SEQ_DDL)
        # Alice keeps seqs {1,3} after the GUI moved face seq 2 away
        con.execute("INSERT INTO faces VALUES (1,1,NULL,'',1)")
        con.execute("INSERT INTO faces VALUES (3,1,NULL,'',3)")
        self.assertEqual(ir.assign_seq(con, 1, ""), 4)   # COUNT+1 would yield 3 → collision

    def test_scoped_to_its_appearance_group(self):  # §4.12 / S2
        con = sqlite3.connect(":memory:")
        con.execute(SEQ_DDL)
        con.execute("INSERT INTO faces VALUES (1,1,'beard','beard',1)")
        self.assertEqual(ir.assign_seq(con, 1, ""), 1)   # no desc-group row yet
        self.assertEqual(ir.assign_seq(con, 1, "beard"), 2)
        self.assertEqual(ir.assign_seq(con, 2, "beard"), 1)  # other person unaffected


PRIMARY_DDL = """
CREATE TABLE persons (id INTEGER PRIMARY KEY, name TEXT, primary_face_id INTEGER, primary_pinned INT DEFAULT 0);
CREATE TABLE faces (id INTEGER PRIMARY KEY, person_id INT, state TEXT DEFAULT 'detected',
                    link_status TEXT DEFAULT 'confirmed', confidence REAL);
"""


class AssignMissingPrimariesTest(unittest.TestCase):
    def _db(self) -> sqlite3.Connection:
        con = sqlite3.connect(":memory:")
        con.executescript(PRIMARY_DDL)
        return con

    def test_prefers_highest_confidence(self):
        con = self._db()
        con.execute("INSERT INTO persons VALUES (1,'Alice',NULL,0)")
        con.execute("INSERT INTO faces VALUES (10,1,'detected','confirmed',0.8)")
        con.execute("INSERT INTO faces VALUES (11,1,'detected','confirmed',0.9)")
        ir.assign_missing_primaries(con)
        self.assertEqual(con.execute("SELECT primary_face_id FROM persons").fetchone()[0], 11)

    def test_skips_rejected_faces(self):           # F3
        con = self._db()
        con.execute("INSERT INTO persons VALUES (1,'Alice',NULL,0)")
        con.execute("INSERT INTO faces VALUES (10,1,'detected','rejected',0.95)")
        con.execute("INSERT INTO faces VALUES (11,1,'detected','confirmed',0.7)")
        ir.assign_missing_primaries(con)
        self.assertEqual(con.execute("SELECT primary_face_id FROM persons").fetchone()[0], 11)

    def test_no_eligible_face_leaves_null(self):
        con = self._db()
        con.execute("INSERT INTO persons VALUES (1,'Alice',NULL,0)")
        con.execute("INSERT INTO faces VALUES (10,1,'detected','rejected',0.95)")
        ir.assign_missing_primaries(con)
        self.assertIsNone(con.execute("SELECT primary_face_id FROM persons").fetchone()[0])


class DetectorDetectionGateTest(unittest.TestCase):
    """#458 — a detection below det_threshold is not a face at all."""

    def _detector(self, threshold: float, scores: list[float]) -> ir.Detector:
        det = ir.Detector.__new__(ir.Detector)   # no insightface model load
        det.det_threshold = threshold

        class App:
            def get(self, _img):
                return [types.SimpleNamespace(
                    bbox=(0, 0, 10, 10), det_score=s,
                    normed_embedding=np.zeros(4, dtype=np.float32)) for s in scores]
        det.app = App()
        return det

    def test_below_gate_discarded_before_storage(self):
        det = self._detector(0.51, [0.509, 0.51, 0.9, float("nan")])
        with patch.object(ir, "_resize_jpeg", return_value=b"crop"):
            out = det.detect(np.zeros((20, 20, 3), dtype=np.uint8))
        self.assertEqual([d.det_score for d in out], [0.51, 0.9])

    def test_configured_gate_is_honoured(self):
        det = self._detector(0.8, [0.51, 0.79, 0.8])
        with patch.object(ir, "_resize_jpeg", return_value=b"crop"):
            out = det.detect(np.zeros((20, 20, 3), dtype=np.uint8))
        self.assertEqual([d.det_score for d in out], [0.8])


# ---------------------------------------------------------------- associate

class AssociateTest(unittest.TestCase):
    def test_known_person_match_wins(self):
        alice = ir.PersonStub(10, "Alice", True, vectors=[vec(1, 0, 0, 0)])
        pairs = ir.associate([det(vec(1, 0, 0, 0))], [alice], [], 0.4)
        self.assertEqual(pairs[0][1].person_id, 10)
        self.assertEqual(pairs[0][1].name, "Alice")

    def test_match_to_existing_unknown(self):
        unk = ir.PersonStub(7, "Unknown7", False, vectors=[vec(0, 1, 0, 0)])
        pairs = ir.associate([det(vec(0, 1, 0, 0))], [], [unk], 0.4)
        self.assertEqual(pairs[0][1].person_id, 7)

    def test_unmatched_singletons_get_sequential_numbers(self):
        # orthogonal detections → two singleton clusters; numbering continues
        # over existing_names
        pairs = ir.associate([det(vec(1, 0, 0, 0)), det(vec(0, 1, 0, 0))],
                             [], [], 0.4, existing_names=["Unknown1", "Unknown2"])
        names = [p.name for _, p in pairs]
        self.assertEqual(names, ["Unknown3", "Unknown4"])
        self.assertTrue(all(p.person_id == 0 for _, p in pairs))

    def test_similar_unmatched_share_one_cluster(self):
        pairs = ir.associate([det(vec(1, 0, 0, 0)), det(vec(1, 1, 0, 0))],
                             [], [], 0.4, existing_names=[])
        (d1, s1), (d2, s2) = pairs
        self.assertIs(s1, s2, "similar detections must land in the same cluster")
        self.assertEqual(s1.name, "Unknown1")
        self.assertEqual(len(s1.vectors), 2, "cluster stub collects its members' vectors")

    def test_best_similarity_wins(self):
        # both detections match Alice (0.71 sim) and Bob (1.0 sim): Bob wins
        alice = ir.PersonStub(10, "Alice", True, vectors=[vec(1, 0)])
        bob = ir.PersonStub(11, "Bob", True, vectors=[vec(1, 1)])
        pairs = ir.associate([det(vec(1, 1), score=0.5)], [alice, bob], [], 0.4)
        self.assertEqual(pairs[0][1].name, "Bob")


# ---------------------------------------------------------------- schema gate

class SchemaCheckTest(unittest.TestCase):
    def _con(self, version: str | None) -> sqlite3.Connection:
        con = sqlite3.connect(":memory:")
        con.execute("CREATE TABLE schema_version (version TEXT, updated_at TEXT)")
        if version is not None:
            con.execute(
                "INSERT INTO schema_version VALUES (?, datetime('now'))", (version,)
            )
        return con

    def test_matching_version_passes(self):
        ir.check_schema(self._con(ir.SCHEMA_VERSION), Path(":memory:"))  # no raise

    def test_mismatched_version_exits(self):
        with self.assertRaises(SystemExit):
            ir.check_schema(self._con("1.4"), Path(":memory:"))

    def test_missing_marker_exits(self):
        con = sqlite3.connect(":memory:")  # no schema_version table at all
        with self.assertRaises(SystemExit):
            ir.check_schema(con, Path(":memory:"))
        with self.assertRaises(SystemExit) as cm:   # empty table: its own
            ir.check_schema(self._con(None), Path(":memory:"))  # message
        self.assertIn("empty schema_version table", str(cm.exception.code))
        self.assertNotIn("does not match", str(cm.exception.code))

    def test_messages_point_at_create_db(self):
        with self.assertRaises(SystemExit) as cm:
            ir.check_schema(self._con("1.4"), Path("data/faces.db"))
        msg = str(cm.exception.code)
        self.assertIn("schema v1.4 does not match", msg)
        self.assertIn("--create-db", msg)


# ---------------------------------------------------------------- §4.12 inheritance

CORPUS_DDL = """
CREATE TABLE persons (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE faces (id INTEGER PRIMARY KEY, person_id INT, link_status TEXT,
                    description TEXT, state TEXT DEFAULT 'detected',
                    description_key TEXT NOT NULL DEFAULT '',
                    confidence REAL NOT NULL DEFAULT 0);
CREATE TABLE face_embeddings (face_id INT, model TEXT, dim INT, vector BLOB,
                              created_at TEXT);
"""


def _seed_corpus(con: sqlite3.Connection) -> None:
    """Alice: face 1 = 'beard' vectors, face 2 = no-description vectors."""
    con.execute("INSERT INTO persons VALUES (1, 'Alice')")
    con.execute("INSERT INTO faces VALUES (1, 1, 'confirmed', 'beard', 'detected', 'beard', 0.9)")
    con.execute("INSERT INTO faces VALUES (2, 1, 'confirmed', NULL, 'detected', '', 0.8)")
    for fid, v in ((1, vec(1.0, 0.0, 0.0, 0.0)), (2, vec(0.0, 1.0, 0.0, 0.0))):
        con.execute(
            "INSERT INTO face_embeddings VALUES (?, ?, 4, ?, ?)",
            (fid, ir.MODEL_TAG, v.astype("<f4").tobytes(), "t"))


class AppearanceCorpusTest(unittest.TestCase):
    def _con(self) -> sqlite3.Connection:
        con = sqlite3.connect(":memory:")
        con.executescript(CORPUS_DDL)
        _seed_corpus(con)
        return con

    def test_corpus_keyed_per_person_and_description(self):
        stubs = ir.load_known_corpus(self._con())
        self.assertEqual(len(stubs), 2, "one stub per (person, appearance)")
        self.assertEqual({s.description for s in stubs}, {"beard", ""})
        self.assertTrue(all(s.person_id == 1 and s.is_known for s in stubs))

    def test_match_inherits_the_winning_group_description(self):
        corpus = ir.load_known_corpus(self._con())
        # detection ≈ beard vector -> beard group; ≈ other vector -> '' group
        got = ir.associate([det(vec(1.0, 0.1, 0.0, 0.0))], corpus, [], 0.4)[0][1]
        self.assertEqual((got.person_id, got.description), (1, "beard"))
        got = ir.associate([det(vec(0.1, 1.0, 0.0, 0.0))], corpus, [], 0.4)[0][1]
        self.assertEqual((got.person_id, got.description), (1, ""))

    def test_corpus_uses_the_canonical_description_key_442(self):
        """The corpus groups by `description_key`, the writer-maintained
        canonical `COALESCE(description,'')` key. A legacy row whose
        description and key diverge must follow the key (#442)."""
        con = self._con()
        con.execute("UPDATE faces SET description = 'beard', description_key = ''"
                    " WHERE id = 1")
        stubs = ir.load_known_corpus(con)
        self.assertEqual(len(stubs), 1, "both faces share the canonical empty key")
        self.assertEqual({s.description for s in stubs}, {""})

    def test_discarded_faces_never_teach_397(self):
        """§4.58 — a discarded (Deleted) face is garbage: its vector
        must not enter the matching corpus, even though it is confirmed.
        The filter is explicit in the query, not just implied by the
        discarded-implies-rejected invariant."""
        con = self._con()
        # a discarded face in its own appearance group ('hats') — if it
        # leaked into the corpus it would add a third stub
        con.execute("INSERT INTO faces VALUES (3, 1, 'confirmed', 'hats', 'discarded', 'hats', 0.7)")
        con.execute("INSERT INTO face_embeddings VALUES (3, ?, 4, ?, 't')",
                    (ir.MODEL_TAG, vec(2.0, 0.0, 0.0, 0.0).astype("<f4").tobytes()))
        stubs = ir.load_known_corpus(con)
        self.assertEqual(len(stubs), 2, "the discarded face adds no stub")
        self.assertNotIn("hats", {s.description for s in stubs})

    def test_topn_gate_drops_poorly_defined_refs_456(self):
        """#456 — only the top-`refcrop_n` most clearly detected faces
        per (person, description) group teach: a detection that only
        resembles a gated-out face falls through to a fresh UnknownN
        instead of matching the known person."""
        con = self._con()
        # the beard group grows a third and a fourth face, both less
        # well detected than face 1 (0.9)
        con.execute("INSERT INTO faces VALUES (3, 1, 'confirmed', 'beard', 'detected', 'beard', 0.1)")
        con.execute("INSERT INTO face_embeddings VALUES (3, ?, 4, ?, 't')",
                    (ir.MODEL_TAG, vec(0.5, 0.5, 0.0, 0.0).astype("<f4").tobytes()))
        con.execute("INSERT INTO faces VALUES (4, 1, 'confirmed', 'beard', 'detected', 'beard', 0.05)")
        con.execute("INSERT INTO face_embeddings VALUES (4, ?, 4, ?, 't')",
                    (ir.MODEL_TAG, vec(0.0, 0.0, 1.0, 0.0).astype("<f4").tobytes()))
        stubs = ir.load_known_corpus(con, refcrop_n=2)
        beard = next(s for s in stubs if s.description == "beard")
        self.assertEqual(len(beard.vectors), 2, "the top-2 beard faces teach")
        # a detection along the gated-out face 4's vector: without the
        # gate it would match beard at 1.0; with it, nothing clears 0.4
        got = ir.associate([det(vec(0.0, 0.0, 1.0, 0.0))], stubs, [], 0.4)
        self.assertFalse(got[0][1].is_known,
                         "the gated-out look-alike matches nothing known")

    def test_unknown_corpus_honours_the_topn_gate_456(self):
        """#456 — the unknown corpus carries the same gate: only the
        top-`refcrop_n` clearly-detected faces of each group teach."""
        con = self._con()
        con.execute("INSERT INTO persons VALUES (2, 'Unknown1')")
        for fid, conf in ((3, 0.9), (4, 0.5), (5, 0.1)):
            con.execute("INSERT INTO faces VALUES (?, 2, 'provisional', '', 'detected', '', ?)",
                        (fid, conf))
            con.execute("INSERT INTO face_embeddings VALUES (?, ?, 4, ?, 't')",
                        (fid, ir.MODEL_TAG,
                         vec(0.0, 0.0, float(fid), 0.0).astype("<f4").tobytes()))
        stubs = ir.load_unknown_corpus(con, refcrop_n=2)
        self.assertEqual(len(stubs), 1)
        self.assertEqual(len(stubs[0].vectors), 2, "the top-2 unknown faces teach")

    def test_store_image_inherits_seq_and_label(self):
        """End-to-end: matched face is inserted with the inherited
        description, the group-scoped seq and the derived label (§4.12)."""
        con = sqlite3.connect(":memory:")
        con.executescript((Path(__file__).resolve().parent.parent
                           / "database" / "schema.sql").read_text())
        con.execute("PRAGMA foreign_keys = ON")
        con.execute("INSERT INTO imports(path, started_at) VALUES ('/tmp/r', 't')")
        # seed Alice + one beard face (seq 1) and one plain face against the real schema
        con.execute("INSERT INTO images(id, content_hash, width, height, primary_path, "
                    "state, created_at) VALUES (1, ?, 100, 100, 'seed.jpg', 'scanned', 't')",
                    ("e" * 64,))
        con.execute("INSERT INTO persons(id, name, state, created_at) "
                    "VALUES (1, 'Alice', 'created', 't')")
        for fid, (x, y), desc_name, seq in [(1, (0, 0), "Alice-beard-1", 1),
                                            (2, (20, 20), "Alice-1", 1)]:
            con.execute(
                "INSERT INTO faces(id, image_id, x, y, w, h, person_id, link_status, "
                "state, origin, description, name, seq, confidence, detected_in_import_id, "
                "created_at, description_key) VALUES (?, 1, ?, ?, 10, 10, 1, 'confirmed', "
                "'detected', 'insightface', ?, ?, ?, 0.9, 1, 't', ?)",
                (fid, x, y, "beard" if fid == 1 else None, desc_name, seq,
                 "beard" if fid == 1 else ""))
        for fid, v in ((1, vec(1.0, 0.0, 0.0, 0.0)), (2, vec(0.0, 1.0, 0.0, 0.0))):
            con.execute("INSERT INTO face_embeddings(face_id, model, dim, vector, created_at) "
                        "VALUES (?, ?, 4, ?, 't')",
                        (fid, ir.MODEL_TAG, v.astype("<f4").tobytes()))
        corpus = ir.load_known_corpus(con)
        detection = det(vec(1.0, 0.1, 0.0, 0.0))
        pairs = ir.associate([detection], corpus, [], 0.4)
        plan = ir.ImportPlan(content_hash="f" * 64, path="x.jpg", state="scanned",
                             width=100, height=100, orientation="landscape",
                             type="processed", icon_jpeg=b"i", preview_jpeg=b"p",
                             detections=[detection])
        ir.store_image(con, plan, pairs, [], import_id=1, now="t")
        row = con.execute(
            "SELECT person_id, description, seq, name FROM faces "
            "WHERE detected_in_import_id = 1 ORDER BY id DESC LIMIT 1"
        ).fetchone()
        self.assertEqual(row, (1, "beard", 2, "Alice-beard-2"),
                         "inherited desc, group-scoped seq (beard had seq 1), derived label")


# ---------------------------------------------------------------- CLI contract

class ParserTest(unittest.TestCase):
    def test_cpu_provider_is_the_default(self):
        args = ir.build_parser().parse_args(["/tmp/roll"])
        self.assertFalse(args.gpu)
        self.assertFalse(args.cpu)

    def test_gpu_is_opt_in(self):
        self.assertTrue(ir.build_parser().parse_args(["/tmp/roll", "--gpu"]).gpu)

    def test_cpu_flag_is_a_deprecated_no_op(self):       # old invocations keep working
        args = ir.build_parser().parse_args(["/tmp/roll", "--cpu"])
        self.assertFalse(args.gpu)                       # never switches the GPU on

    def test_roll_dir_is_optional_with_create_db(self):
        args = ir.build_parser().parse_args(["--create-db"])
        self.assertTrue(args.create_db)
        self.assertIsNone(args.roll_dir)

    def test_refcrop_n_default_and_override_456(self):
        args = ir.build_parser().parse_args(["/tmp/roll"])
        self.assertEqual(args.refcrop_n, ir.REFCROP_N_DEFAULT)
        args = ir.build_parser().parse_args(["/tmp/roll", "--refcrop-n", "3"])
        self.assertEqual(args.refcrop_n, 3)

    def test_det_threshold_default_and_override_458(self):
        args = ir.build_parser().parse_args(["/tmp/roll"])
        self.assertEqual(args.det_threshold, ir.DET_THRESHOLD_DEFAULT)
        self.assertEqual(args.det_threshold, 0.51)
        args = ir.build_parser().parse_args(["/tmp/roll", "--det-threshold", "0.6"])
        self.assertEqual(args.det_threshold, 0.6)


class ValidateArgsTest(unittest.TestCase):
    def test_create_db_with_dry_run_refused(self):
        ap = ir.build_parser()
        args = ap.parse_args(["--create-db", "--dry-run"])
        with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            ir.validate_args(ap, args)

    def test_roll_dir_required_unless_create_db(self):
        ap = ir.build_parser()
        with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            ir.validate_args(ap, ap.parse_args([]))
        ir.validate_args(ap, ap.parse_args(["--create-db"]))    # no raise

    def test_ordinary_import_passes(self):
        ap = ir.build_parser()
        ir.validate_args(ap, ap.parse_args(["/tmp/roll"]))       # no raise

    def test_refcrop_n_below_one_refused_456(self):
        ap = ir.build_parser()
        args = ap.parse_args(["/tmp/roll", "--refcrop-n", "0"])
        with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            ir.validate_args(ap, args)

    def test_threshold_range_refused_510(self):
        ap = ir.build_parser()
        for bad in ["-0.1", "1.5", "nan", "inf", "-inf"]:
            args = ap.parse_args(["/tmp/roll", f"--threshold={bad}"])
            with self.subTest(bad=bad), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                ir.validate_args(ap, args)
        for good in ["0", "0.4", "1"]:
            ir.validate_args(ap, ap.parse_args(["/tmp/roll", f"--threshold={good}"]))

    def test_det_threshold_range_refused_458(self):
        ap = ir.build_parser()
        for bad in ["-0.1", "1.5", "nan", "inf", "-inf"]:
            # `=` form so argparse doesn't read a leading '-' as a new flag
            args = ap.parse_args(["/tmp/roll", f"--det-threshold={bad}"])
            with self.subTest(bad=bad), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                ir.validate_args(ap, args)
        for good in ["0", "0.51", "1"]:
            ir.validate_args(ap, ap.parse_args(["/tmp/roll", f"--det-threshold={good}"]))


# ---------------------------------------------------------------- decode

def _has(module: str) -> bool:
    try:
        return importlib.util.find_spec(module) is not None
    except (ImportError, ValueError):
        return False


class ToUint8Test(unittest.TestCase):
    """§4.29 sample normalisation — pure numpy, runs everywhere."""

    def test_uint8_passes_through(self):
        a = np.array([[1, 2]], np.uint8)
        self.assertIs(ir._to_uint8(a), a)

    def test_uint16_scales_over_dtype_range(self):        # ÷257
        out = ir._to_uint8(np.array([[0, 65535, 32768]], np.uint16))
        np.testing.assert_array_equal(out, [[0, 255, 128]])

    def test_linear_float_is_gamma_encoded_to_srgb(self):
        out = ir._to_uint8(np.array([[0.0, 0.5, 1.0]], np.float32))
        np.testing.assert_array_equal(out, [[0, 188, 255]])

    def test_8bit_range_float_kept_nan_becomes_zero(self):
        out = ir._to_uint8(np.array([[10.4, 200.6, np.nan]], np.float32))
        np.testing.assert_array_equal(out, [[10, 201, 0]])

    def test_negative_and_infinite_values_clamped(self):
        out = ir._to_uint8(np.array([[-0.2, np.inf]], np.float32))
        np.testing.assert_array_equal(out, [[0, 255]])


class ApplyOrientationTest(unittest.TestCase):
    """EXIF orientation mapping used by the tifffile path (§4.29)."""

    SRC = np.arange(6, dtype=np.uint8).reshape(2, 3, 1)   # [[0 1 2] [3 4 5]]

    def _ch(self, orientation: int) -> np.ndarray:
        return ir._apply_orientation(self.SRC, orientation)[:, :, 0]

    def test_orientation_1_is_identity(self):
        np.testing.assert_array_equal(self._ch(1), [[0, 1, 2], [3, 4, 5]])

    def test_orientation_6_rotates_90_clockwise(self):
        np.testing.assert_array_equal(self._ch(6), [[3, 0], [4, 1], [5, 2]])

    def test_orientation_8_rotates_90_counter_clockwise(self):
        np.testing.assert_array_equal(self._ch(8), [[2, 5], [1, 4], [0, 3]])


class _FakeThumbError(Exception):     # mimics rawpy.LibRawUnsupportedThumbnailError
    pass


def _fake_cv2():                      # imread finds nothing → fallbacks run
    mod = types.ModuleType("cv2")
    mod.IMREAD_COLOR = 1
    mod.COLOR_RGB2BGR = 4
    mod.imread = lambda *a, **k: None
    mod.imdecode = lambda buf, flag: np.zeros((4, 6, 3), np.uint8)
    mod.cvtColor = lambda img, code: np.ascontiguousarray(img[:, :, ::-1])
    return mod


def _fake_rawpy(thumb_raises: bool):
    mod = types.ModuleType("rawpy")
    mod.ThumbFormat = types.SimpleNamespace(JPEG="JPEG")
    mod.LibRawError = _FakeThumbError

    class _Raw:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def extract_thumb(self):
            if thumb_raises:
                raise _FakeThumbError(b"Unsupported thumbnail format")
            return types.SimpleNamespace(format=mod.ThumbFormat.JPEG, data=b"jpg")

        def postprocess(self, **kw):
            return np.full((3, 5, 3), 7, np.uint8)   # marker: full decode

    mod.imread = lambda path: _Raw()
    return mod


class DecodeFallbackTest(unittest.TestCase):
    """any rawpy thumbnail error falls through to postprocess(), an
    unreadable file fails alone. Fake cv2/rawpy — no native deps needed."""

    def setUp(self):
        self._saved = {n: sys.modules.get(n) for n in ("cv2", "rawpy")}
        sys.modules["cv2"] = _fake_cv2()
        self.tmp = tempfile.TemporaryDirectory()
        self.raw = Path(self.tmp.name) / "shot.PEF"
        self.raw.write_bytes(b"\x00")
        self.bad = Path(self.tmp.name) / "notimage.jpg"
        self.bad.write_bytes(b"no decoder in the chain can read this bytes blob")

    def tearDown(self):
        for name, prev in self._saved.items():
            if prev is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = prev
        self.tmp.cleanup()

    def test_unsupported_thumbnail_falls_through_to_postprocess(self):
        sys.modules["rawpy"] = _fake_rawpy(thumb_raises=True)
        img = ir._decode(self.raw)
        self.assertEqual(img.shape, (3, 5, 3))
        self.assertEqual(int(img.max()), 7)          # marker → postprocess won

    def test_jpeg_thumbnail_is_used_when_available(self):
        sys.modules["rawpy"] = _fake_rawpy(thumb_raises=False)
        img = ir._decode(self.raw)
        self.assertEqual(img.shape, (4, 6, 3))
        self.assertEqual(int(img.max()), 0)          # zeros → thumb won

    def test_undecodable_file_raises_cannot_decode(self):
        sys.modules["rawpy"] = _fake_rawpy(thumb_raises=True)
        with self.assertRaises(ValueError) as cm:
            ir._decode(self.bad)
        self.assertIn("cannot decode", str(cm.exception))


@unittest.skipUnless(all(_has(m) for m in ("cv2", "PIL", "tifffile")),
                     "needs the real decoders (cv2, Pillow, tifffile)")
class RealDecoderFallbackTest(unittest.TestCase):
    """Synthetic twins of the files that failed in the full import."""

    def test_tiff_with_exif_orientation_decodes_via_pillow(self):
        # OpenCV refuses any TIFF carrying an Orientation tag
        from PIL import Image
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "orient6.tif"
            im = Image.fromarray(np.full((4, 8, 3), 60, np.uint8))
            exif = im.getexif()
            exif[274] = 6
            im.save(p, exif=exif)
            img = ir._decode(p)
        self.assertEqual(img.dtype, np.uint8)
        self.assertEqual(img.shape[:2], (8, 4))      # stored 4×8 → EXIF 6 ⇒ 8×4

    def test_float32_tiff_decodes_via_tifffile(self):
        # 32-bit linear-float export: cv2 "can not handle 32-bit samples",
        # Pillow cannot identify it — tifffile + gamma encode must win
        import tifffile
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "linear.tif"
            src = np.full((6, 5, 3), 0.25, np.float32)
            src[2, 2, 0] = 0.5
            tifffile.imwrite(p, src)
            img = ir._decode(p)
        self.assertEqual(img.dtype, np.uint8)
        self.assertEqual(img.shape, (6, 5, 3))
        self.assertEqual(int(img[2, 2, 2]), 188)     # linear 0.5 → sRGB 188
        self.assertEqual(int(img[2, 2, 0]), 137)     # linear 0.25 → sRGB 137
        self.assertEqual(int(img[0, 0, 0]), 137)


# ---------------------------------------------------------------- database

class MissingDbMessageTest(unittest.TestCase):
    def test_missing_file_reports_not_found(self):
        with tempfile.TemporaryDirectory() as tmp:
            msg = ir.missing_db_message(Path(tmp) / "faces.db")
        self.assertIsNotNone(msg)
        self.assertIn("database not found", msg)
        self.assertIn("--create-db", msg)

    def test_existing_file_has_no_message(self):
        with tempfile.NamedTemporaryFile() as fh:
            self.assertIsNone(ir.missing_db_message(Path(fh.name)))


class RollDirProblemTest(unittest.TestCase):
    """the up-front roll-dir gate — a nonexistent directory says so,
    instead of the misleading post-scan 'no image files' summary."""
    def test_nonexistent_dir_is_the_problem(self):
        with tempfile.TemporaryDirectory() as tmp:
            msg = ir.roll_dir_problem(Path(tmp) / "nope")
        self.assertIsNotNone(msg)
        self.assertIn("roll directory not found", msg)

    def test_a_file_is_also_refused(self):
        with tempfile.NamedTemporaryFile() as fh:
            self.assertIsNotNone(ir.roll_dir_problem(Path(fh.name)),
                                 "only a directory is scannable")

    def test_a_real_directory_is_fine(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertIsNone(ir.roll_dir_problem(Path(tmp)))


class CreateDatabaseTest(unittest.TestCase):
    """--create-db: built from schema.sql, refuses a real database, replaces
    the stray 0-byte file sqlite3.connect() leaves behind."""

    def _ui(self):
        return ir.cli_console.Console(quiet=True)

    def test_creates_parents_and_schema_version(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "nested" / "faces.db"
            out = io.StringIO()
            with redirect_stdout(out):
                self.assertTrue(ir.create_database(db, self._ui()))
            self.assertIn(f"WhoT schema v{ir.SCHEMA_VERSION}", out.getvalue())
            con = sqlite3.connect(db)
            row = con.execute("SELECT version FROM schema_version").fetchone()
            con.close()
            self.assertEqual(row[0], ir.SCHEMA_VERSION)

    def test_existing_database_is_kept_and_reported(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "faces.db"
            db.write_bytes(b"existing content")
            err, out = io.StringIO(), io.StringIO()
            with redirect_stdout(out), redirect_stderr(err):
                kept = ir.create_database(db, self._ui())
            self.assertFalse(kept)
            self.assertIn("already exists", err.getvalue())
            self.assertIn("nothing to do", out.getvalue())
            self.assertEqual(db.read_bytes(), b"existing content")

    def test_zero_byte_leftover_is_replaced(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "faces.db"
            db.write_bytes(b"")                    # the artifact
            with redirect_stdout(io.StringIO()):
                self.assertTrue(ir.create_database(db, self._ui()))
            self.assertGreater(db.stat().st_size, 0)


class EnsurePersonTest(unittest.TestCase):
    """ensure_person mints a fresh UnknownN seated in `New` — §4.35:
    every person carries ≥ 1 group row from birth; filing an UnknownN
    remains the user's act."""

    def _con(self) -> tuple[sqlite3.Connection, tempfile.TemporaryDirectory]:
        """A real: file DB built from database/schema.sql via --create-db."""
        tmp = tempfile.TemporaryDirectory()
        db = Path(tmp.name) / "faces.db"
        with redirect_stdout(io.StringIO()):
            self.assertTrue(ir.create_database(db, ir.cli_console.Console(quiet=True)))
        return sqlite3.connect(db), tmp

    def test_new_unknownn_gets_new_status_seat(self):
        con, tmp = self._con()
        try:
            stub = ir.PersonStub(0, "Unknown1", False)
            fresh: list[ir.PersonStub] = []
            pid = ir.ensure_person(con, stub, fresh)
            self.assertEqual(stub.person_id, pid)
            self.assertEqual([s.person_id for s in fresh], [pid])
            self.assertEqual(
                [
                    r[0]
                    for r in con.execute(
                        "SELECT path FROM person_groups WHERE person_id = ?", (pid,)
                    )
                ],
                ["New"],
                "#165/§4.35: a fresh cluster is seeded with the status seat",
            )
            self.assertEqual(
                con.execute("SELECT name FROM persons WHERE id = ?", (pid,)).fetchone()[0],
                "Unknown1",
            )
        finally:
            con.close()
            tmp.cleanup()

    def test_matched_person_is_returned_untouched(self):
        con, tmp = self._con()
        try:
            stub = ir.PersonStub(7, "Mary", True)
            fresh: list[ir.PersonStub] = []
            self.assertEqual(ir.ensure_person(con, stub, fresh), 7)
            self.assertEqual(fresh, [])
        finally:
            con.close()
            tmp.cleanup()


if __name__ == "__main__":
    unittest.main()


# ---------------------------------------------------------------- create-db

class CreateDatabaseTest(unittest.TestCase):
    """--create-db: a usable database is never clobbered; a
    schema-less placeholder counts as absent and is built on whatever its
    size — including the WAL-initialised file the app's failed first load
    leaves behind (the bug that made first-run imports refuse with
    'database already exists')."""

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="whot-createdb-"))
        self.db = self.dir / "faces.db"
        self.ui = ir.cli_console.Console(quiet=True)

    def tearDown(self):
        import shutil
        shutil.rmtree(self.dir, ignore_errors=True)

    def build(self):
        with redirect_stderr(io.StringIO()):
            return ir.create_database(self.db, self.ui)

    def test_wal_placeholder_is_replaced_217(self):
        # exactly what db::connect leaves behind on a failed first load:
        # journal_mode = WAL writes a header BEFORE the schema gate refuses
        # the file — 4096 bytes, not the 0-byte stray a guard might tolerate
        con = sqlite3.connect(self.db)
        con.execute("PRAGMA journal_mode = WAL")
        con.close()
        self.assertGreater(self.db.stat().st_size, 0, "the #217 placeholder is non-empty")
        self.assertTrue(self.build(), "a schema-less placeholder counts as absent")
        con = sqlite3.connect(self.db)
        self.assertEqual(
            con.execute("SELECT version FROM schema_version").fetchone()[0],
            ir.SCHEMA_VERSION)
        con.close()

    def test_zero_byte_stray_is_replaced(self):
        self.db.touch()
        self.assertTrue(self.build())
        con = sqlite3.connect(self.db)
        self.assertEqual(
            con.execute("SELECT version FROM schema_version").fetchone()[0],
            ir.SCHEMA_VERSION)
        con.close()

    def test_existing_database_is_kept(self):
        self.assertTrue(self.build())
        con = sqlite3.connect(self.db)
        con.execute("INSERT INTO imports(path, started_at) VALUES ('/x', 'now')")
        con.commit()
        con.close()
        before = self.db.read_bytes()
        err = io.StringIO()
        with redirect_stderr(err):
            self.assertFalse(ir.create_database(self.db, self.ui))
        self.assertIn("already exists", err.getvalue())
        self.assertEqual(self.db.read_bytes(), before, "nothing written")

    def test_foreign_database_and_unreadable_bytes_are_kept(self):
        # a non-whot SQLite database is data too
        con = sqlite3.connect(self.db)
        con.execute("CREATE TABLE notes(x)")
        con.commit()
        con.close()
        self.assertFalse(self.build())
        # unreadable bytes are never clobbered
        other = self.dir / "garbage.db"
        junk = b"\x00\x01 not a database"
        other.write_bytes(junk)
        err = io.StringIO()
        with redirect_stderr(err):
            self.assertFalse(ir.create_database(other, self.ui))
        self.assertIn("cannot read the existing file", err.getvalue())
        self.assertIn("refusing to overwrite it", err.getvalue())
        self.assertEqual(other.read_bytes(), junk)


# ---------------------------------------------------------------- venv discovery

class VenvSitePackagesTest(unittest.TestCase):
    """a venv may split site-packages over lib/ and lib64/ (Fedora
    Python 3.15); the injection must hand the interpreter ALL halves."""

    def _root(self) -> Path:
        d = Path(tempfile.mkdtemp())
        (d / "insightface").mkdir()
        return d / "insightface"

    def _sp(self, root: Path, *parts: str) -> Path:
        p = root / "insight_env" / Path(*parts)
        p.mkdir(parents=True)
        return p

    def test_fedora_split_returns_both_halves(self):
        root = self._root()
        lib = self._sp(root, "lib", "python3.15", "site-packages")
        lib64 = self._sp(root, "lib64", "python3.15", "site-packages")
        got = ir._venv_site_packages(root)
        self.assertEqual(got, [lib, lib64], "lib first, then lib64 (prepend order)")

    def test_plain_lib_layout(self):
        root = self._root()
        lib = self._sp(root, "lib", "python3.12", "site-packages")
        self.assertEqual(ir._venv_site_packages(root), [lib])

    def test_bare_site_packages_fallback(self):
        root = self._root()
        bare = self._sp(root, "lib64", "site-packages")
        self.assertEqual(ir._venv_site_packages(root), [bare])

    def test_missing_venv(self):
        self.assertEqual(ir._venv_site_packages(self._root()), [])

    def test_inject_prepends_every_half_in_venv_order(self):
        root = self._root()
        lib = self._sp(root, "lib", "python3.15", "site-packages")
        lib64 = self._sp(root, "lib64", "python3.15", "site-packages")
        before = list(sys.path)
        try:
            ir.inject_insightface_venv({"INSIGHTFACE_PATH": str(root)})
            for sp in (lib, lib64):
                self.assertIn(str(sp), sys.path)
            self.assertLess(sys.path.index(str(lib64)), sys.path.index(str(lib)),
                            "lib64 (the C-extension half) must import first")
        finally:
            sys.path[:] = before

    def test_inject_without_env_var_is_a_noop(self):
        before = list(sys.path)
        ir.inject_insightface_venv({})
        self.assertEqual(sys.path, before)

    def test_inject_missing_venv_exits_with_both_layouts_named(self):
        root = self._root()   # insightface/ exists, insight_env/ does not
        with self.assertRaises(SystemExit) as cm:
            ir.inject_insightface_venv({"INSIGHTFACE_PATH": str(root)})
        self.assertIn("lib64/python*/site-packages", str(cm.exception.code))


# ---------------------------------------------------------------- IoU matching

class IouTest(unittest.TestCase):
    def test_identical_boxes(self):
        self.assertAlmostEqual(ir.iou((0, 0, 20, 20), (0, 0, 20, 20)), 1.0)

    def test_disjoint_boxes(self):
        self.assertEqual(ir.iou((0, 0, 10, 10), (100, 100, 10, 10)), 0.0)

    def test_half_overlap(self):
        self.assertAlmostEqual(ir.iou((0, 0, 10, 10), (5, 0, 10, 10)), 1.0 / 3.0)

    def test_touching_edges_do_not_overlap(self):
        self.assertEqual(ir.iou((0, 0, 10, 10), (10, 0, 10, 10)), 0.0)


def _det(box, emb):
    return ir.Detection(box=box, det_score=0.9, embedding=emb)


class MatchDetectionsTest(unittest.TestCase):
    """1:1 greedy best-IoU assignment (the §9.3 rule)."""

    A = (0, 0, 20, 20)
    B = (10, 0, 20, 20)          # IoU(A, B) = 1/3 < 0.5

    def test_exact_rematch(self):
        dets = [_det(self.A, vec(1, 0, 0, 0)), _det(self.B, vec(0, 1, 0, 0))]
        self.assertEqual(ir.match_detections(dets, [self.A, self.B], 0.5), [0, 1])

    def test_each_takes_its_best(self):
        # d2 hugs B (0.818) and is below threshold vs A (0.428)
        d1 = _det((0, 0, 20, 20), vec(1, 0, 0, 0))
        d2 = _det((8, 0, 20, 20), vec(0, 1, 0, 0))
        self.assertEqual(ir.match_detections([d1, d2], [self.A, self.B], 0.5), [0, 1])

    def test_collision_best_wins(self):
        # both dets only qualify for A; d1 (IoU 1.0) wins, d2 (0.818) loses
        d1 = _det((0, 0, 20, 20), vec(1, 0, 0, 0))
        d2 = _det((2, 0, 20, 20), vec(0, 1, 0, 0))
        self.assertEqual(ir.match_detections([d1, d2], [self.A, self.B], 0.5), [0, None])

    def test_below_threshold_is_unmatched(self):
        dets = [_det((100, 100, 10, 10), vec(1, 0, 0, 0))]
        self.assertEqual(ir.match_detections(dets, [self.A, self.B], 0.5), [None])

    def test_each_crop_is_used_once(self):
        dets = [_det(self.A, vec(1, 0, 0, 0)), _det(self.A, vec(0, 1, 0, 0))]
        self.assertEqual(ir.match_detections(dets, [self.A, self.B], 0.5), [0, None])


# ---------------------------------------------------------------- re-import

def _reimport_db() -> sqlite3.Connection:
    """Full-schema DB: image 1 with one face per scenario of §4.47.
    Alice (known, filed), Unknown1 (provisional family), Rejected1
    (owns the rejected face whose re-link must re-link it to Alice)."""
    con = sqlite3.connect(":memory:")
    con.executescript((Path(__file__).resolve().parent.parent
                       / "database" / "schema.sql").read_text())
    con.execute("PRAGMA foreign_keys = ON")
    con.execute("INSERT INTO imports(id, path, started_at) VALUES (1, '/r', 't')")
    con.execute("INSERT INTO imports(id, path, started_at) VALUES (2, '/r', 't')")
    con.execute("INSERT INTO images(id, content_hash, width, height, primary_path, "
                "state, created_at) VALUES (1, ?, 1000, 1000, 'r.jpg', 'scanned', 't')",
                ("a" * 64,))
    for pid, name, seat in ((1, "Alice", "family|a"), (2, "Unknown1", "Accepted"),
                            (3, "Rejected1", "Rejected")):
        con.execute("INSERT INTO persons(id, name, state, created_at) "
                    "VALUES (?, ?, 'created', 't')", (pid, name))
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (?, ?)",
                    (pid, seat))
    A, U = vec(1.0, 0.0, 0.0, 0.0), vec(0.0, 1.0, 0.0, 0.0)
    # f2/f5 were filed as Unknown1/Rejected1 but their stored embeddings are
    # Alice-like: the re-scan must re-link them to Alice.
    faces = [  # id, box, person, link_status, state, name, seq, emb
        (1, (0, 0, 20, 20), 1, "confirmed", "detected", "Alice-1", 1, A),
        (2, (100, 0, 20, 20), 2, "provisional", "detected", "Unknown1-1", 1, A),
        (3, (200, 0, 20, 20), 2, "provisional", "detected", "Unknown1-2", 2, U),
        (4, (300, 0, 20, 20), 2, "provisional", "discarded", "Unknown1-3", 3, U),
        (5, (400, 0, 20, 20), 3, "rejected", "detected", "Rejected1-1", 1, A),
        (6, (500, 0, 20, 20), 2, "provisional", "detected", "Unknown1-4", 4, U),
    ]
    for fid, box, pid, ls, st, name, seq, emb in faces:
        con.execute(
            "INSERT INTO faces(id, image_id, x, y, w, h, person_id, link_status, state,"
            " origin, description, name, seq, confidence, detected_in_import_id, created_at,"
            " description_key) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, 'insightface', NULL, ?,"
            " ?, 0.9, 1, 't', '')",
            (fid, *box, pid, ls, st, name, seq))
        con.execute("INSERT INTO face_embeddings(face_id, model, dim, vector, created_at)"
                    " VALUES (?, ?, 4, ?, 't')",
                    (fid, ir.MODEL_TAG, emb.astype("<f4").tobytes()))
    con.execute("UPDATE persons SET primary_face_id = 1 WHERE id = 1")
    con.execute("UPDATE persons SET primary_face_id = 2 WHERE id = 2")
    # Rejected1's primary is face 5 — it goes stale when face 5 re-links
    con.execute("UPDATE persons SET primary_face_id = 5, primary_pinned = 1 WHERE id = 3")
    con.commit()
    return con


def _reimport_dets() -> list:
    """One re-detection per existing crop + one brand-new face at x=600."""
    A, U = vec(1.0, 0.0, 0.0, 0.0), vec(0.0, 1.0, 0.0, 0.0)
    return [
        _det((0, 0, 20, 20), A),      # -> f1 (confirmed, kept)
        _det((100, 0, 20, 20), A),    # -> f2 (re-matches Alice, re-links)
        _det((200, 0, 20, 20), U),    # -> f3 (re-matches Unknown1, no-op)
        _det((300, 0, 20, 20), U),    # -> f4 (discarded, consumed)
        _det((400, 0, 20, 20), A),    # -> f5 (rejected, re-links to Alice)
        _det((600, 0, 20, 20), U),    # no crop there -> new face (Unknown1)
    ]


def _run_reimport(con: sqlite3.Connection, dry_run: bool = False) -> dict:
    corpus = ir.load_known_corpus(con)
    unknowns = ir.load_unknown_corpus(con)
    names = ir.load_unknown_numbering_names(con)
    return ir.reimport_image(con, 1, _reimport_dets(), corpus, unknowns, 0.4,
                             names, 0.5, import_id=2, now="t", dry_run=dry_run)


class ReimportImageTest(unittest.TestCase):
    def test_scenario_counts(self):
        counts = _run_reimport(_reimport_db())
        self.assertEqual(counts, {"kept": 3, "relinked": 2, "new": 1, "orphaned": 1})

    def test_relink_rewrites_person_seq_and_name(self):
        con = _reimport_db()
        _run_reimport(con)
        con.commit()
        row = con.execute("SELECT person_id, link_status, seq, name FROM faces WHERE id = 2"
                          ).fetchone()
        self.assertEqual(row, (1, "provisional", 2, "Alice-2"),
                         "f2 re-linked to Alice, next-in-group seq, derived label")
        row = con.execute("SELECT person_id, link_status, seq, name FROM faces WHERE id = 5"
                          ).fetchone()
        self.assertEqual(row, (1, "provisional", 3, "Alice-3"),
                         "rejected face re-links to provisional (deliberate rework)")

    def test_relink_inherits_the_winning_description_441(self):
        con = _reimport_db()
        # give Alice's confirmed corpus face the appearance 'beard'
        con.execute("UPDATE faces SET description = 'beard', description_key = 'beard'"
                    " WHERE id = 1")
        con.commit()
        _run_reimport(con)
        con.commit()
        row = con.execute("SELECT person_id, description, description_key, seq, name"
                          " FROM faces WHERE id = 2").fetchone()
        self.assertEqual(row, (1, "beard", "beard", 2, "Alice-beard-2"),
                         "re-linked face takes the winning group's description (#441)")
        row = con.execute("SELECT description, description_key FROM faces WHERE id = 1"
                          ).fetchone()
        self.assertEqual(row, ("beard", "beard"),
                         "the confirmed corpus face keeps its description (#442)")
        row = con.execute("SELECT description, seq, name FROM faces WHERE id = 5").fetchone()
        self.assertEqual(row, ("beard", 3, "Alice-beard-3"),
                         "a rejected face re-links into the winning group too")

    def test_relink_same_person_different_group_moves_441(self):
        con = _reimport_db()
        # f2 sits on Alice with no description; Alice's only embeddable
        # corpus face is a 'beard' one (face 1 loses its vector), so the
        # re-match lands on the beard group — same person, different
        # group: NOT a no-op, f2 moves and inherits 'beard' (#441)
        con.execute("UPDATE faces SET person_id = 1 WHERE id = 2")
        con.execute("DELETE FROM face_embeddings WHERE face_id = 1")
        con.execute("INSERT INTO faces(id, image_id, x, y, w, h, person_id, link_status,"
                    " state, origin, description, name, seq, confidence,"
                    " detected_in_import_id, created_at, description_key)"
                    " VALUES (8, 1, 700, 0, 20, 20, 1, 'confirmed', 'detected',"
                    " 'insightface', 'beard', 'Alice-beard-1', 1, 0.9, 1, 't', 'beard')")
        con.execute("INSERT INTO face_embeddings(face_id, model, dim, vector, created_at)"
                    " VALUES (8, ?, 4, ?, 't')",
                    (ir.MODEL_TAG, vec(1.0, 0.0, 0.0, 0.0).astype("<f4").tobytes()))
        con.commit()
        _run_reimport(con)
        con.commit()
        row = con.execute("SELECT person_id, description, seq, name FROM faces WHERE id = 2").fetchone()
        self.assertEqual(row, (1, "beard", 2, "Alice-beard-2"),
                         "same person, different group: moves and inherits (#441)")

    def test_noop_same_person_keeps_seq(self):
        con = _reimport_db()
        _run_reimport(con)
        con.commit()
        row = con.execute("SELECT person_id, seq, name FROM faces WHERE id = 3").fetchone()
        self.assertEqual(row, (2, 2, "Unknown1-2"), "same person: no seq churn")

    def test_discarded_consumed_orphaned_untouched(self):
        con = _reimport_db()
        _run_reimport(con)
        con.commit()
        discarded = con.execute("SELECT COUNT(*) FROM faces WHERE id = 4"
                                ).fetchone()[0]
        self.assertEqual(discarded, 1, "discarded face is not duplicated")
        orphan = con.execute("SELECT person_id, seq FROM faces WHERE id = 6").fetchone()
        self.assertEqual(orphan, (2, 4), "orphaned face stays as-is")

    def test_new_face_takes_the_fresh_path(self):
        con = _reimport_db()
        _run_reimport(con)
        con.commit()
        row = con.execute("SELECT image_id, x, person_id, link_status, seq, name,"
                          " detected_in_import_id FROM faces WHERE id = 7").fetchone()
        self.assertEqual(row, (1, 600, 2, "provisional", 5, "Unknown1-5", 2),
                         "new detection stored as a fresh face under Unknown1")
        emb = con.execute("SELECT COUNT(*) FROM face_embeddings WHERE face_id = 7"
                          ).fetchone()[0]
        self.assertEqual(emb, 1)

    def test_reseat_and_stale_primary(self):
        con = _reimport_db()
        _run_reimport(con)
        con.commit()
        seat = con.execute("SELECT path FROM person_groups WHERE person_id = 2"
                           ).fetchone()[0]
        self.assertEqual(seat, "New", "provisional face re-seats the person (4.35)")
        filed = con.execute("SELECT path FROM person_groups WHERE person_id = 1"
                            ).fetchone()[0]
        self.assertEqual(filed, "family|a", "a filed person's rows are never touched")
        row = con.execute("SELECT primary_face_id, primary_pinned FROM persons WHERE id = 3"
                          ).fetchone()
        self.assertEqual(row, (None, 0),
                         "source person's stale primary recomputed, pinned cleared")

    def test_source_person_reseated_when_it_loses_last_provisional_509(self):
        """A source person whose last provisional face re-links away
        re-derives its seat (New -> Accepted), not just destinations."""
        con = _reimport_db()
        con.execute("UPDATE person_groups SET path = 'New' WHERE person_id = 2")
        # Unknown1's other provisional faces (3, 6) and its discarded
        # one (4, which still counts as provisional for seat derivation)
        con.execute("DELETE FROM faces WHERE id IN (3, 4, 6)")
        con.commit()
        _run_reimport(con)
        con.commit()
        seat = con.execute("SELECT path FROM person_groups WHERE person_id = 2"
                           ).fetchone()[0]
        self.assertEqual(seat, "Accepted")

    def test_repair_stale_primaries_ignores_none_owner_509(self):
        """One unowned moved face (None owner) must not suppress
        stale-primary repair for the real source persons."""
        con = _reimport_db()
        con.execute("UPDATE faces SET person_id = 1 WHERE id = 5")  # person 3's primary goes stale
        con.commit()
        ir.repair_stale_primaries(con, {None, 3})
        row = con.execute("SELECT primary_face_id, primary_pinned FROM persons WHERE id = 3"
                          ).fetchone()
        self.assertEqual(row, (None, 0))

    def test_dry_run_writes_nothing(self):
        con = _reimport_db()
        before = (con.execute("SELECT * FROM faces ORDER BY id").fetchall(),
                  con.execute("SELECT * FROM persons ORDER BY id").fetchall(),
                  con.execute("SELECT * FROM person_groups ORDER BY 1, 2").fetchall())
        counts = _run_reimport(con, dry_run=True)
        self.assertEqual(counts, {"kept": 3, "relinked": 2, "new": 1, "orphaned": 1})
        after = (con.execute("SELECT * FROM faces ORDER BY id").fetchall(),
                 con.execute("SELECT * FROM persons ORDER BY id").fetchall(),
                 con.execute("SELECT * FROM person_groups ORDER BY 1, 2").fetchall())
        self.assertEqual(after, before, "dry-run changes nothing")

    def test_no_face_image_flips_to_scanned(self):
        con = _reimport_db()
        con.execute("DELETE FROM faces")
        con.execute("UPDATE images SET state = 'no-face' WHERE id = 1")
        con.commit()
        A = vec(1.0, 0.0, 0.0, 0.0)
        counts = ir.reimport_image(con, 1, [_det((0, 0, 20, 20), A)],
                                   [], [], 0.4, ["Unknown1"], 0.5, import_id=2, now="t",
                                   dry_run=False)
        con.commit()
        self.assertEqual(counts["new"], 1)
        self.assertEqual(con.execute("SELECT state FROM images WHERE id = 1"
                                     ).fetchone()[0], "scanned")


class ReimportParserTest(unittest.TestCase):
    def test_flags(self):
        ap = ir.build_parser()
        args = ap.parse_args(["/tmp/roll", "--reimport"])
        self.assertTrue(args.reimport)
        self.assertEqual(args.min_overlap, 0.5, "the 9.3 default")
        args = ap.parse_args(["/tmp/roll", "--reimport", "--min-overlap", "0.8"])
        self.assertEqual(args.min_overlap, 0.8)

    def test_min_overlap_range_refused(self):
        ap = ir.build_parser()
        for bad in ("0", "1.5", "-0.2"):
            with self.assertRaises(SystemExit):
                ir.validate_args(ap, ap.parse_args(["/tmp/roll", "--min-overlap", bad]))
