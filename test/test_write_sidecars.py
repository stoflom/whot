# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""Tests for scripts/write_sidecars.py (design §11, T0–T6).

Run: python3 -m pytest test/test_write_sidecars.py -q

Fixture provenance: test/fixtures/sidecars/ holds SANITIZED copies of real
darktable-exported sidecars (GPS attributes stripped, author anonymised) —
read-only forever; every test that writes copies them into a temp dir first.
All databases and images are synthetic, built in temp dirs; nothing here
touches ~/Pictures or the real faces.db.

Coverage map (§11): T0 tool gate (exiv2 recipe on the fixture corpus),
T1 unit (orientation brute force, hash/tag/coordinate helpers), T2/T5
invariants (preservation, idempotence, backups, failure matrix), T3 fixture
parsing (both mwg-rs serializations, hash-line forms), T4 round-trip into
harvest_legacy, T6 CLI contract (flags, statuses, exit codes).
"""
from __future__ import annotations

import contextlib
import io
import random
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import dbutil  # noqa: E402
import write_sidecars as ws  # noqa: E402
import harvest_legacy as hl  # noqa: E402

try:
    from PIL import Image
    HAVE_PIL = True
except ImportError:                      # pragma: no cover
    HAVE_PIL = False

HAVE_TOOLS = bool(shutil.which("exiv2") and shutil.which("b3sum"))
FIXTURES = ROOT / "test" / "fixtures" / "sidecars"
SCHEMA = (ROOT / "database" / "schema.sql").read_text()


def b3sum(path: Path) -> str:
    r = subprocess.run(["b3sum", "-l", "32", "--", str(path)],
                       capture_output=True, text=True, check=True)
    return r.stdout.split()[0]


def make_image(path: Path, w: int = 100, h: int = 60,
               orientation: int | None = None,
               color: tuple[int, int, int] = (120, 30, 30)) -> Path:
    im = Image.new("RGB", (w, h), color)
    if orientation is not None:
        ex = im.getexif()
        ex[0x0112] = orientation
        path.write_bytes(b"")
        im.save(path, exif=ex.tobytes())
    else:
        im.save(path)
    return path


class Base(unittest.TestCase):
    """Temp-dir sandbox: synthetic faces.db, images, fixture copies."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="ws-test-"))
        self.pics = self.tmp / "pics"
        self.pics.mkdir()
        self.db = self.tmp / "faces.db"
        self.con = sqlite3.connect(self.db)
        self.con.executescript(SCHEMA)
        self.con.execute("INSERT INTO imports(id, path, started_at)"
                         " VALUES (1, ?, '2026-01-01')", (str(self.tmp),))
        self.con.execute("INSERT INTO persons(id, name, state, created_at)"
                         " VALUES (1, 'Albie Otte', 'created', '2026-01-01')")
        self.con.execute("INSERT INTO person_groups(person_id, path)"
                         " VALUES (1, 'Familie|Otte')")
        self.next_image = 10
        self.next_face = 10

    def tearDown(self):
        self.con.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    # -- DB helpers -------------------------------------------------------
    def add_image(self, name: str = "IMG_0001.JPG", w: int = 100, h: int = 60,
                  orientation: int | None = None, state: str = "imported",
                  in_db: bool = True) -> Path:
        # distinct content per image: images.content_hash is UNIQUE, and
        # identical solid-colour frames would collide
        color = (self.next_image * 37 % 256,
                 self.next_image * 91 % 256,
                 self.next_image * 151 % 256)
        path = make_image(self.pics / name, w, h, orientation, color)
        self.next_image += 1
        if in_db:
            self.con.execute(
                "INSERT INTO images(id, content_hash, width, height,"
                " primary_path, state, created_at) VALUES (?, ?, ?, ?, ?, ?, '2026-01-01')",
                (self.next_image, b3sum(path), w, h, str(path), state))
            self.con.commit()
        return path

    def add_face(self, image_path: Path, person_id: int = 1,
                 person_name: str = "Albie Otte",
                 link_status: str = "confirmed", x: int = 20, y: int = 10,
                 w: int = 30, h: int = 30) -> int:
        digest = b3sum(image_path)
        row = self.con.execute(
            "SELECT id FROM images WHERE content_hash = ?", (digest,)).fetchone()
        self.next_face += 1
        self.con.execute(
            "INSERT INTO faces(id, image_id, x, y, w, h, person_id,"
            " link_status, state, name, seq, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'created', ?, 1, '2026-01-01')",
            (self.next_face, row[0], x, y, w, h, person_id, link_status,
             f"{person_name}-1"))
        self.con.commit()
        return self.next_face

    # -- CLI runner -------------------------------------------------------
    def run_ws(self, *args: str) -> tuple[int, dict, str]:
        """Run main() capturing stdout -> (rc, {filename: status}, text)."""
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rc = ws.main(list(args))
        statuses: dict[str, str] = {}
        for line in out.getvalue().splitlines():
            if line.startswith("summary:") or ": " not in line:
                continue
            path, rest = line.split(": ", 1)
            statuses[Path(path).name] = rest.split(" ")[0]
        return rc, statuses, out.getvalue()

    def ws_args(self, *paths: Path, **kw) -> list[str]:
        args = ["--style", kw.pop("style", "darktable"),
                "--faces-db", str(self.db)]
        for k, v in kw.items():
            flag = "--" + k.replace("_", "-")
            if k == "tag_root":
                args += [flag, str(v)]
            elif v:
                args.append(flag)
        args.extend(str(p) for p in paths)
        return args

    # -- fixture helpers ---------------------------------------------------
    def fixture_copy(self, name: str) -> Path:
        """Read-only fixture copied into the temp dir (writes never touch
        the original — §11 T3)."""
        dst = self.pics / name
        dst.write_bytes((FIXTURES / name).read_bytes())
        return dst

    def align_hash(self, sidecar: Path, digest: str) -> None:
        """Rewrite the copy's acdsee hash line to the test image digest."""
        text = sidecar.read_text()
        text = re.sub(r"hash:[0-9a-f]{64}", f"hash:{digest}", text)
        sidecar.write_text(text)


# ---------------------------------------------------------------- T1: units

class OrientationTests(unittest.TestCase):
    """display_to_stored must be the exact inverse of import_roll §4.29."""

    # stored -> display pixel mapping (import_roll._apply_orientation)
    FORWARD = {
        1: lambda sx, sy, W, H: (sx, sy),
        2: lambda sx, sy, W, H: (W - 1 - sx, sy),
        3: lambda sx, sy, W, H: (W - 1 - sx, H - 1 - sy),
        4: lambda sx, sy, W, H: (sx, H - 1 - sy),
        5: lambda sx, sy, W, H: (sy, sx),
        6: lambda sx, sy, W, H: (H - 1 - sy, sx),
        7: lambda sx, sy, W, H: (H - 1 - sy, W - 1 - sx),
        8: lambda sx, sy, W, H: (sy, W - 1 - sx),
    }

    def test_all_eight_orientations_bijection(self):
        rng = random.Random(420)
        Ws, Hs = 7, 5                      # non-square: catches axis swaps
        for o in range(1, 9):
            transposed = o in (5, 6, 7, 8)
            wd, hd = (Hs, Ws) if transposed else (Ws, Hs)
            for _ in range(40):
                w = rng.randint(1, wd)
                h = rng.randint(1, hd)
                x = rng.randint(0, wd - w)
                y = rng.randint(0, hd - h)
                sx, sy, sw, sh, ew, eh = ws.display_to_stored(
                    x, y, w, h, o, wd, hd)
                self.assertEqual((ew, eh), (Ws, Hs), f"orientation {o}: stored dims")
                self.assertGreaterEqual(sx, 0)
                self.assertGreaterEqual(sy, 0)
                self.assertLessEqual(sx + sw, Ws)
                self.assertLessEqual(sy + sh, Hs)
                # every stored pixel maps into the display rect, bijectively
                fwd = {self.FORWARD[o](px, py, Ws, Hs)
                       for px in range(sx, sx + sw)
                       for py in range(sy, sy + sh)}
                want = {(dx, dy)
                        for dx in range(x, x + w)
                        for dy in range(y, y + h)}
                self.assertEqual(fwd, want, f"orientation {o}, rect {(x, y, w, h)}")

    def test_out_of_range_orientation_raises(self):
        with self.assertRaises(RuntimeError):
            ws.display_to_stored(0, 0, 1, 1, 0, 10, 10)
        with self.assertRaises(RuntimeError):
            ws.display_to_stored(0, 0, 1, 1, 9, 10, 10)

    def test_centre_normalised_regions(self):
        # 100x60 display, orientation 1: face (20,10,30,30) -> centre .35/.4167
        regions = ws.desired_regions(
            [{"x": 20, "y": 10, "w": 30, "h": 30, "name": "Albie Otte"}],
            1, 100, 60)
        r = regions[0]
        self.assertEqual((r["img_w"], r["img_h"]), (100, 60))
        self.assertAlmostEqual(r["x"], 35 / 100, places=6)
        self.assertAlmostEqual(r["y"], 25 / 60, places=6)
        self.assertAlmostEqual(r["w"], 30 / 100, places=6)
        self.assertAlmostEqual(r["h"], 30 / 60, places=6)
        self.assertEqual(r["unit"], "normalized")


class HelperTests(unittest.TestCase):
    def test_fmt_short_decimal(self):
        self.assertEqual(ws._fmt(0.35), "0.35")
        self.assertEqual(ws._fmt(1), "1")
        self.assertEqual(ws._fmt(0.416666666), "0.416667")

    def test_quote_escapes_backslash_then_quote(self):
        self.assertEqual(ws._quote('a"b'), 'a\\"b')
        self.assertEqual(ws._quote("a\\b"), "a\\\\b")
        # backslash AND quote in one value: both escaped, backslash first
        self.assertEqual(ws._quote('a\\"b'), 'a\\\\\\"b')

    def test_rejected_cluster_matcher_504(self):
        for name in ["Rejected1", "Rejected12", "rejected99", "REJECTED4294967296"]:
            self.assertTrue(ws.is_rejected_cluster(name), name)
        for name in ["Rejected", "RejectedN3", "Rejected123abc", "Rejected9223372036854775808"]:
            self.assertFalse(ws.is_rejected_cluster(name), name)

    def test_accepted_faces_excludes_rejected_family_504(self):
        con = sqlite3.connect(":memory:")
        con.executescript(SCHEMA)
        con.row_factory = sqlite3.Row
        con.execute("INSERT INTO images(id, content_hash, width, height,"
                    " primary_path, state, created_at) VALUES (1, ?, 100, 60,"
                    " '/a.jpg', 'scanned', '2026-01-01')", ("a" * 64,))
        fid = 0
        for pid, name in [(1, "Albie"), (2, "Rejected1"), (3, "Rejected12"),
                          (4, "rejected"), (5, "RejectedN3")]:
            con.execute("INSERT INTO persons(id, name, state, created_at)"
                        " VALUES (?, ?, 'created', '2026-01-01')", (pid, name))
            con.execute("INSERT INTO person_groups VALUES (?, 'Accepted')", (pid,))
            fid += 1
            con.execute("INSERT INTO faces(id, image_id, x, y, w, h, person_id,"
                        " link_status, state, name, seq, created_at)"
                        " VALUES (?, 1, ?, 10, 10, 10, ?, 'confirmed',"
                        " 'detected', ?, 1, '2026-01-01')", (fid, pid * 20, pid, f"{name}-1"))
        con.commit()
        names = [r["name"] for r in ws.accepted_faces(con, 1, strict=False)]
        # Rejected<digits> and lowercase 'rejected' are bins; a literal
        # 'RejectedN3' person is an ordinary named person and travels
        self.assertEqual(names, ["Albie", "RejectedN3"])
        con.close()

    def test_split_tag_strips_brace(self):
        self.assertEqual(ws._split_tag("{http://x}Regions"), ("http://x", "Regions"))
        self.assertEqual(ws._split_tag("Description"), ("", "Description"))


@unittest.skipUnless(HAVE_TOOLS and HAVE_PIL, "exiv2/b3sum/PIL required")
class FirstGroupTests(Base):
    def test_seat_paths_excluded_and_root_stripped(self):
        self.con.execute("INSERT INTO persons(id, name, state, created_at)"
                         " VALUES (2, 'Bo', 'created', '2026-01-01')")
        con = self.con
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (2, 'New')")
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (2, 'Accepted')")
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (2, 'Rejected')")
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (2, 'RejectedN3')")
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (2, 'Ungrouped')")
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (2, 'Unknown')")
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (2, 'Vriende|Crosby')")
        con.commit()
        self.assertEqual(ws.first_group(con, 2, "People"), "Vriende|Crosby")

    def test_first_row_by_rowid_wins(self):
        con = self.con
        con.execute("INSERT INTO persons(id, name, state, created_at)"
                    " VALUES (3, 'Ce', 'created', '2026-01-01')")
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (3, 'A')")
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (3, 'B')")
        con.commit()
        self.assertEqual(ws.first_group(con, 3, "People"), "A")

    def test_root_prefix_stripped_when_present(self):
        con = self.con
        con.execute("INSERT INTO persons(id, name, state, created_at)"
                    " VALUES (4, 'Di', 'created', '2026-01-01')")
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (4, 'People|Familie')")
        con.commit()
        self.assertEqual(ws.first_group(con, 4, "People"), "Familie")

    def test_only_seats_returns_none(self):
        con = self.con
        con.execute("INSERT INTO persons(id, name, state, created_at)"
                    " VALUES (5, 'El', 'created', '2026-01-01')")
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (5, 'New')")
        con.commit()
        self.assertIsNone(ws.first_group(con, 5, "People"))


# ------------------------------------------------- T0/T2/T5: write & preserve

@unittest.skipUnless(HAVE_TOOLS and HAVE_PIL, "exiv2/b3sum/PIL required")
class PreservationTests(Base):
    def test_fixture_notes_lr_preserved(self):
        """Fixture with acdsee notes + lr + dc fields: write adds the
        whitelisted fields; everything else survives byte-for-byte
        semantically (W2/W7 tier 2)."""
        sc = self.fixture_copy("darktable-notes-lr.xmp")
        img = make_image(self.pics / "photo.JPG")
        digest = b3sum(img)
        self.align_hash(sc, digest)
        before = sc.read_bytes()
        snap_before = ws._packet_snapshot(before)
        self.con.execute(
            "INSERT INTO images(id, content_hash, width, height,"
            " primary_path, state, created_at) VALUES (20, ?, 100, 60, ?, 'imported', '2026-01-01')",
            (digest, str(img)))
        self.con.commit()
        self.add_face(img)
        rc, statuses, _ = self.run_ws(*self.ws_args(img))
        self.assertEqual(statuses["photo.JPG"], "updated")
        self.assertEqual(rc, 0)
        snap_after = ws._packet_snapshot(sc.read_bytes())
        self.assertEqual(snap_before, snap_after,
                         "non-whitelisted content changed across the write")
        # hash line and darktable history still present verbatim
        after_text = sc.read_text()
        self.assertIn(f"hash:{digest}", after_text)
        self.assertIn("darktable", after_text)

    def test_fixture_regions_preserved(self):
        """Fixture with attribute-form mwg-rs regions + crs + digiKam/MPRI:
        regions are replaced (whitelisted), all other content survives."""
        sc = self.fixture_copy("darktable-regions.xmp")
        img = make_image(self.pics / "photo2.JPG")
        digest = b3sum(img)
        self.align_hash(sc, digest)
        snap_before = ws._packet_snapshot(sc.read_bytes())
        self.con.execute(
            "INSERT INTO images(id, content_hash, width, height,"
            " primary_path, state, created_at) VALUES (21, ?, 100, 60, ?, 'imported', '2026-01-01')",
            (digest, str(img)))
        self.con.commit()
        self.add_face(img)
        rc, statuses, _ = self.run_ws(*self.ws_args(img))
        self.assertEqual(statuses["photo2.JPG"], "updated")
        self.assertEqual(rc, 0)
        self.assertEqual(snap_before, ws._packet_snapshot(sc.read_bytes()))
        # crs (Lightroom) field survived
        self.assertIn("crs:", sc.read_text())

    def test_dc_subject_and_iptc_keywords_untouched(self):
        """The v1.3 regression: dc.subject is IPTC-mapped to
        Iptc.Application2.Keywords and exiv2 fails (error 102, exit 0!) on
        indexed writes once keywords exist. The writer never touches
        dc.subject, so both must survive a full write."""
        img = self.add_image(name="kw.JPG")
        sc = img.with_suffix(".JPG.xmp")
        digest = b3sum(img)
        # build a sidecar that already carries dc.subject + IPTC keywords
        skel = ('<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
                '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
                ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
                '  <rdf:Description rdf:about=""'
                ' xmlns:dc="http://purl.org/dc/elements/1.1/"'
                ' xmlns:iptc="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"'
                ' xmlns:acdsee="http://ns.acdsee.com/iptc/1.0/">'
                f'  <acdsee:notes>hash:{digest}</acdsee:notes>\n'
                '  <dc:subject><rdf:Bag>'
                '<rdf:li>Flower</rdf:li><rdf:li>Garden</rdf:li>'
                '</rdf:Bag></dc:subject>\n'
                ' </rdf:Description>\n'
                ' </rdf:RDF>\n'
                '</x:xmpmeta>\n<?xpacket end="w"?>\n')
        sc.write_text(skel)
        # add IPTC keywords through exiv2 (the mapping trigger)
        cmds = ["add Iptc.Application2.Keywords XmpText Flower",
                "add Iptc.Application2.Keywords XmpText Garden"]
        ok, err = ws.exiv2_modify(sc, cmds)
        self.assertTrue(ok, err)
        self.add_face(img)
        rc, statuses, _ = self.run_ws(*self.ws_args(img))
        self.assertEqual(statuses["kw.JPG"], "updated")
        text = sc.read_text()
        self.assertIn("Flower", text)
        self.assertIn("Garden", text)
        state = ws.read_state(sc)
        self.assertEqual(sorted(state["dc"]), ["Flower", "Garden"])

    def test_backup_never_clobbers_numbered(self):
        """§9.2/W4: the backup takes the first free name; an existing file is
        never overwritten — a second write lands on .orig1, .orig stays."""
        sc = self.pics / "IMG_0009.JPG.xmp"
        img = make_image(self.pics / "IMG_0009.JPG")
        digest = b3sum(img)
        original = ('<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
                    '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
                    ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
                    '  <rdf:Description rdf:about=""'
                    ' xmlns:acdsee="http://ns.acdsee.com/iptc/1.0/">'
                    f'  <acdsee:notes>hash:{digest}</acdsee:notes>\n'
                    ' </rdf:Description>\n'
                    ' </rdf:RDF>\n'
                    '</x:xmpmeta>\n<?xpacket end="w"?>\n')
        sc.write_text(original)
        self.con.execute(
            "INSERT INTO images(id, content_hash, width, height,"
            " primary_path, state, created_at) VALUES (22, ?, 100, 60, ?, 'imported', '2026-01-01')",
            (digest, str(img)))
        self.con.commit()
        self.add_face(img)
        # first write: .orig is free -> backup lands on .orig
        self.run_ws(*self.ws_args(img))
        self.assertEqual(sc.with_suffix(".xmp.orig").read_text(), original,
                         ".orig must hold the pre-write bytes")
        # second write: .orig exists -> backup lands on .orig1, .orig untouched
        self.run_ws(*self.ws_args(img, tag_root="Custom", force=True))
        self.assertIn("Custom|Familie|Otte|Albie Otte", sc.read_text())
        self.assertEqual(sc.with_suffix(".xmp.orig").read_text(), original,
                         ".orig must NOT be overwritten by the second write")
        self.assertIn("People|Familie|Otte|Albie Otte",
                      sc.with_suffix(".xmp.orig1").read_text(),
                      "the second backup lands on .orig1")

    def test_user_saved_orig_not_clobbered(self):
        """The rationale case: a .orig the USER saved before WhoT ever ran
        must survive; WhoT's own backup goes to the next free name."""
        img = self.add_image(name="IMG_0012.JPG")
        sc = img.with_suffix(".JPG.xmp")
        digest = b3sum(img)
        sc.write_text(
            '<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
            '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
            ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
            '  <rdf:Description rdf:about=""'
            ' xmlns:acdsee="http://ns.acdsee.com/iptc/1.0/">'
            f'   <acdsee:notes>hash:{digest}</acdsee:notes>\n'
            '  </rdf:Description>\n'
            ' </rdf:RDF>\n'
            '</x:xmpmeta>\n<?xpacket end="w"?>\n')
        user_orig = sc.with_suffix(".xmp.orig")
        user_orig.write_text("USER-SAVED ORIGINAL - must never be touched")
        self.add_face(img)
        rc, statuses, _ = self.run_ws(*self.ws_args(img))
        self.assertEqual(statuses["IMG_0012.JPG"], "updated")
        self.assertEqual(user_orig.read_text(),
                         "USER-SAVED ORIGINAL - must never be touched",
                         "a user-saved .orig must never be clobbered")
        self.assertTrue(sc.with_suffix(".xmp.orig1").exists(),
                        "WhoT's backup goes to the next free name (.orig1)")

    def test_no_backup_with_flag(self):
        img = self.add_image()
        self.add_face(img)
        self.run_ws(*self.ws_args(img, no_backup=True))
        self.assertFalse(img.with_suffix(".JPG.xmp.orig").exists())

    def test_idempotence(self):
        img = self.add_image()
        self.add_face(img)
        rc1, s1, _ = self.run_ws(*self.ws_args(img))
        self.assertEqual(s1["IMG_0001.JPG"], "updated")
        first = img.with_suffix(".JPG.xmp").read_bytes()
        rc2, s2, _ = self.run_ws(*self.ws_args(img))
        self.assertEqual(s2["IMG_0001.JPG"], "up-to-date")
        self.assertEqual(img.with_suffix(".JPG.xmp").read_bytes(), first)
        self.assertFalse(img.with_suffix(".JPG.xmp.orig").exists(),
                         "idempotent run must not create a backup")

    def test_skipped_tagged_preserves_user_tags_unless_force(self):
        """§9.1: a sidecar that already carries our root's tags is never
        overwritten silently — skipped-tagged unless --force."""
        img = self.add_image(name="TAG1.JPG")
        self.add_face(img)
        digest = b3sum(img)
        sc = img.with_suffix(".JPG.xmp")
        sc.write_text(
            '<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
            '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
            ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
            '  <rdf:Description rdf:about=""'
            ' xmlns:lr="http://ns.adobe.com/lightroom/1.0/"'
            ' xmlns:acdsee="http://ns.acdsee.com/iptc/1.0/">\n'
            f'   <acdsee:notes>hash:{digest}</acdsee:notes>\n'
            '   <lr:hierarchicalSubject><rdf:Bag>'
            '<rdf:li>People|Familie|Otte|Albie Otte</rdf:li>'
            '<rdf:li>People|User Extra</rdf:li>'
            '</rdf:Bag></lr:hierarchicalSubject>\n'
            '  </rdf:Description>\n'
            ' </rdf:RDF>\n'
            '</x:xmpmeta>\n<?xpacket end="w"?>\n')
        rc, statuses, _ = self.run_ws(*self.ws_args(img))
        self.assertEqual(statuses["TAG1.JPG"], "skipped-tagged")
        self.assertEqual(rc, 0)
        self.assertIn("People|User Extra", ws.read_state(sc)["lr"])
        rc, statuses, _ = self.run_ws(*self.ws_args(img, force=True))
        self.assertEqual(statuses["TAG1.JPG"], "updated")
        self.assertEqual(ws.read_state(sc)["lr"],
                         ["People|Familie|Otte|Albie Otte"])


# ------------------------------------------------------ T5: failure matrix

@unittest.skipUnless(HAVE_TOOLS and HAVE_PIL, "exiv2/b3sum/PIL required")
class FailureMatrixTests(Base):
    def test_not_imported(self):
        img = self.add_image(in_db=False)
        rc, statuses, _ = self.run_ws(*self.ws_args(img))
        self.assertEqual(statuses["IMG_0001.JPG"], "not-imported")
        self.assertEqual(rc, 0)
        self.assertFalse(img.with_suffix(".JPG.xmp").exists())

    def test_hash_mismatch_no_write_no_backup(self):
        img = self.add_image()
        self.add_face(img)
        sc = img.with_suffix(".JPG.xmp")
        wrong = ('<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
                 '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
                 ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
                 '  <rdf:Description rdf:about=""'
                 ' xmlns:acdsee="http://ns.acdsee.com/iptc/1.0/">'
                 '  <acdsee:notes>hash:deadbeef</acdsee:notes>\n'
                 ' </rdf:Description>\n'
                 ' </rdf:RDF>\n'
                 '</x:xmpmeta>\n<?xpacket end="w"?>\n')
        sc.write_text(wrong)
        rc, statuses, _ = self.run_ws(*self.ws_args(img))
        self.assertEqual(statuses["IMG_0001.JPG"], "skipped-hash-mismatch")
        self.assertEqual(rc, 1)
        self.assertEqual(sc.read_text(), wrong, "mismatched sidecar must not be written")
        self.assertFalse(sc.with_suffix(".orig").exists())

    def test_no_accepted_faces_provisional_only(self):
        img = self.add_image()
        self.add_face(img, link_status="provisional")
        rc, statuses, _ = self.run_ws(*self.ws_args(img))
        self.assertEqual(statuses["IMG_0001.JPG"], "no-accepted-faces")
        self.assertFalse(img.with_suffix(".JPG.xmp").exists())

    def test_unknown_person_excluded(self):
        img = self.add_image()
        self.con.execute("INSERT INTO persons(id, name, state, created_at)"
                         " VALUES (9, 'Unknown1', 'created', '2026-01-01')")
        self.con.commit()
        self.add_face(img, person_id=9, person_name="Unknown1")
        rc, statuses, _ = self.run_ws(*self.ws_args(img))
        self.assertEqual(statuses["IMG_0001.JPG"], "no-accepted-faces")

    def test_strict_gate_excludes_new_seat(self):
        img = self.add_image()
        self.con.execute("INSERT INTO persons(id, name, state, created_at)"
                         " VALUES (8, 'Bo', 'created', '2026-01-01')")
        self.con.execute("INSERT INTO person_groups(person_id, path) VALUES (8, 'New')")
        self.con.commit()
        self.add_face(img, person_id=8, person_name="Bo")
        rc, statuses, _ = self.run_ws(*self.ws_args(img))
        self.assertEqual(statuses["IMG_0001.JPG"], "updated",
                         "default gate: seat does not matter")
        # fresh image, same setup, strict
        # seat_for derives the seat from faces: a provisional face => New
        img2 = self.add_image(name="IMG_0010.JPG")
        self.con.execute("INSERT INTO persons(id, name, state, created_at)"
                         " VALUES (7, 'Cy', 'created', '2026-01-01')")
        self.con.commit()
        self.add_face(img2, person_id=7, person_name="Cy")
        self.add_face(img2, person_id=7, person_name="Cy",
                      link_status="provisional", x=60, y=30, w=10, h=10)
        rc, statuses, _ = self.run_ws(*self.ws_args(img2))
        self.assertEqual(statuses["IMG_0010.JPG"], "updated",
                         "default gate: a provisional face does not block")
        img3 = self.add_image(name="IMG_0011.JPG")
        self.con.execute("INSERT INTO persons(id, name, state, created_at)"
                         " VALUES (6, 'Dee', 'created', '2026-01-01')")
        self.con.commit()
        self.add_face(img3, person_id=6, person_name="Dee")
        self.add_face(img3, person_id=6, person_name="Dee",
                      link_status="provisional", x=60, y=30, w=10, h=10)
        rc, statuses, _ = self.run_ws(*self.ws_args(img3, strict=True))
        self.assertEqual(statuses["IMG_0011.JPG"], "no-accepted-faces",
                         "strict: a New-seat person's faces stay home")

    def test_malformed_sidecar_error_no_write(self):
        img = self.add_image()
        self.add_face(img)
        sc = img.with_suffix(".JPG.xmp")
        # genuinely malformed: an UNDECLARED prefix (unbound prefix on parse)
        broken = ('<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
                  '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
                  ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
                  '  <rdf:Description rdf:about="">\n'
                  '   <undefined:tag/></rdf:Description>\n'
                  ' </rdf:RDF>\n'
                  '</x:xmpmeta>\n<?xpacket end="w"?>\n')
        sc.write_text(broken)
        rc, statuses, _ = self.run_ws(*self.ws_args(img))
        self.assertEqual(statuses["IMG_0001.JPG"], "error")
        self.assertEqual(rc, 1)
        self.assertEqual(sc.read_text(), broken, "unreadable sidecar must not be written")

    def test_ambiguous_and_missing_companions(self):
        # bare-stem sidecar with two candidate companions -> ambiguous
        a = self.pics / "STEM.jpg"
        b = self.pics / "STEM.jpeg"
        make_image(a)
        make_image(b)
        stem_xmp = self.pics / "STEM.xmp"
        stem_xmp.write_text("<x/>")
        img, kind = ws.resolve_companion(stem_xmp)
        self.assertIsNone(img)
        self.assertEqual(kind, "ambiguous")
        rc, statuses, _ = self.run_ws(*self.ws_args(stem_xmp))
        self.assertEqual(statuses["STEM.xmp"], "ambiguous")
        self.assertEqual(rc, 1)
        # orphan sidecar -> missing
        orphan = self.pics / "ORPHAN.xmp"
        orphan.write_text("<x/>")
        img, kind = ws.resolve_companion(orphan)
        self.assertIsNone(img)
        self.assertEqual(kind, "missing")
        rc, statuses, _ = self.run_ws(*self.ws_args(orphan))
        self.assertEqual(statuses["ORPHAN.xmp"], "missing")
        self.assertEqual(rc, 1)

    def test_mixed_batch_summary_and_rc(self):
        good = self.add_image(name="M1.JPG")
        self.add_face(good)
        bad = self.add_image(name="M2.JPG")
        bad_sc = bad.with_suffix(".JPG.xmp")
        bad_sc.write_text('hash mismatch placeholder')  # unreadable -> error
        unimported = self.add_image(name="M3.JPG", in_db=False)
        rc, statuses, text = self.run_ws(*self.ws_args(good, bad, unimported))
        self.assertEqual(statuses["M1.JPG"], "updated")
        self.assertEqual(statuses["M3.JPG"], "not-imported")
        self.assertEqual(rc, 1)
        self.assertIn("summary:", text)


# ---------------------------------------------------- T6: CLI contract

@unittest.skipUnless(HAVE_TOOLS and HAVE_PIL, "exiv2/b3sum/PIL required")
class CliContractTests(Base):
    def test_style_mandatory(self):
        img = self.add_image()
        with self.assertRaises(SystemExit) as cm:
            ws.main(["--faces-db", str(self.db), str(img)])
        self.assertEqual(cm.exception.code, 2)

    def test_no_candidates_rc2(self):
        empty = self.tmp / "empty"
        empty.mkdir()
        rc, _, _ = self.run_ws(*self.ws_args(empty))
        self.assertEqual(rc, 2)

    def test_dry_run_writes_nothing(self):
        img = self.add_image()
        self.add_face(img)
        rc, statuses, _ = self.run_ws(*self.ws_args(img, dry_run=True))
        self.assertEqual(statuses["IMG_0001.JPG"], "would-update")
        self.assertEqual(rc, 0)
        self.assertFalse(img.with_suffix(".JPG.xmp").exists())
        self.assertFalse(img.with_suffix(".JPG.xmp.orig").exists())

    def test_naming_per_style(self):
        img1 = self.add_image(name="N1.JPG")
        self.add_face(img1)
        self.run_ws(*self.ws_args(img1, style="lightroom"))
        self.assertTrue((self.pics / "N1.xmp").exists(),
                        "lightroom: bare-stem sidecar")
        self.assertFalse(img1.with_suffix(".JPG.xmp").exists())
        img2 = self.add_image(name="N2.JPG")
        self.add_face(img2)
        self.run_ws(*self.ws_args(img2, style="digikam"))
        self.assertTrue(img2.with_suffix(".JPG.xmp").exists(),
                        "digikam: full-name sidecar")

    def test_repeatable_styles_union_and_first_naming(self):
        img = self.add_image(name="R1.JPG")
        self.add_face(img)
        # lightroom first -> bare stem; both styles -> lr + pii + regions
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rc = ws.main(["--style", "lightroom", "--style", "darktable",
                          "--faces-db", str(self.db), str(img)])
        self.assertEqual(rc, 0)
        self.assertTrue((self.pics / "R1.xmp").exists())
        text = (self.pics / "R1.xmp").read_text()
        self.assertIn("People|Familie|Otte|Albie Otte", text)
        self.assertIn("Albie Otte", text)          # PersonInImage written

    def test_tag_root_custom(self):
        img = self.add_image(name="T1.JPG")
        self.add_face(img)
        self.run_ws(*self.ws_args(img, tag_root="Bekend"))
        text = img.with_suffix(".JPG.xmp").read_text()
        self.assertIn("Bekend|Familie|Otte|Albie Otte", text)
        self.assertNotIn("People|Familie|Otte|Albie Otte", text)

    def test_recursive(self):
        sub = self.pics / "deep" / "deeper"
        sub.mkdir(parents=True)
        img = make_image(sub / "S1.JPG")
        digest = b3sum(img)
        self.con.execute(
            "INSERT INTO images(id, content_hash, width, height,"
            " primary_path, state, created_at) VALUES (30, ?, 100, 60, ?, 'imported', '2026-01-01')",
            (digest, str(img)))
        self.con.commit()
        self.add_face(img)
        rc, statuses, _ = self.run_ws(*self.ws_args(self.pics))
        self.assertNotIn("S1.JPG", statuses, "non-recursive must skip subdirs")
        rc, statuses, _ = self.run_ws(*self.ws_args(self.pics, recursive=True))
        self.assertEqual(statuses["S1.JPG"], "updated")

    def test_xmp_path_input(self):
        img = self.add_image(name="X1.JPG")
        self.add_face(img)
        self.run_ws(*self.ws_args(img))
        sc = img.with_suffix(".JPG.xmp")
        rc, statuses, _ = self.run_ws(*self.ws_args(sc))
        self.assertEqual(statuses["X1.JPG"], "up-to-date", "xmp input reports the image path")

    def test_check_mode(self):
        # C1: sidecar carrying the correct hash line -> ok
        img = self.add_image(name="C1.JPG")
        self.add_face(img)
        sc = img.with_suffix(".JPG.xmp")
        sc.write_text(
            '<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
            '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
            ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
            '  <rdf:Description rdf:about=""'
            ' xmlns:acdsee="http://ns.acdsee.com/iptc/1.0/">\n'
            f'   <acdsee:notes>hash:{b3sum(img)}</acdsee:notes>\n'
            '  </rdf:Description>\n'
            ' </rdf:RDF>\n'
            '</x:xmpmeta>\n<?xpacket end="w"?>\n')
        rc, statuses, _ = self.run_ws(*self.ws_args(img, check=True))
        self.assertEqual(statuses["C1.JPG"], "ok")
        self.assertEqual(rc, 0)
        # C2: freshly written sidecar (writer never writes the hash line)
        img2 = self.add_image(name="C2.JPG")
        self.add_face(img2)
        self.run_ws(*self.ws_args(img2))
        rc, statuses, _ = self.run_ws(*self.ws_args(img2, check=True))
        self.assertEqual(statuses["C2.JPG"], "missing")
        self.assertEqual(rc, 0, "missing is reported, not a failure (§10.1)")
        # C3: wrong hash -> mismatch
        img3 = self.add_image(name="C3.JPG")
        self.add_face(img3)
        sc3 = img3.with_suffix(".JPG.xmp")
        sc3.write_text(
            '<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
            '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
            ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
            '  <rdf:Description rdf:about=""'
            ' xmlns:acdsee="http://ns.acdsee.com/iptc/1.0/">\n'
            '   <acdsee:notes>hash:0000</acdsee:notes>\n'
            '  </rdf:Description>\n'
            ' </rdf:RDF>\n'
            '</x:xmpmeta>\n<?xpacket end="w"?>\n')
        rc, statuses, _ = self.run_ws(*self.ws_args(img3, check=True))
        self.assertEqual(statuses["C3.JPG"], "mismatch")
        self.assertEqual(rc, 1)

    def test_verify_flag_runs_tier2(self):
        img = self.add_image()
        self.add_face(img)
        rc, statuses, _ = self.run_ws(*self.ws_args(img, verify=True))
        self.assertEqual(statuses["IMG_0001.JPG"], "updated")
        self.assertEqual(rc, 0)


# ---------------------------------------------------- T3: fixture parsing

@unittest.skipUnless(HAVE_TOOLS and HAVE_PIL, "exiv2/b3sum/PIL required")
class FixtureParseTests(Base):
    def test_element_form_regions(self):
        text = (FIXTURES / "element-form-regions.xmp").read_text()
        regions = ws.read_mwg_regions(text)
        self.assertTrue(regions, "element-form regions must parse")
        for r in regions:
            self.assertEqual(r["type"], "Face")
            self.assertIsNotNone(r["img_w"])
            self.assertIsNotNone(r["img_h"])
            self.assertGreater(r["w"], 0)

    def test_attribute_form_regions(self):
        text = (FIXTURES / "darktable-regions.xmp").read_text()
        regions = ws.read_mwg_regions(text)
        self.assertTrue(regions, "attribute-form regions must parse")
        self.assertEqual(regions[0]["type"], "Face")

    def test_hash_line_attribute_and_element_forms(self):
        # attribute form (real darktable exports)
        sc = self.fixture_copy("darktable-notes-lr.xmp")
        state = ws.read_state(sc)
        self.assertIsNotNone(state["notes_hash"])
        self.assertRegex(state["notes_hash"], r"^[0-9a-f]{64}$")
        # element form (synthetic, above) handled in dc_subject test; check here
        el = self.pics / "el.xmp"
        el.write_text(
            '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
            '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"'
            ' xmlns:acdsee="http://ns.acdsee.com/iptc/1.0/">\n'
            '<rdf:Description rdf:about="">'
            '<acdsee:notes>hash:abcdef</acdsee:notes>'
            '</rdf:Description></rdf:RDF></x:xmpmeta>')
        self.assertEqual(ws.read_state(el)["notes_hash"], "abcdef")


# --------------------------------------------------- T4: round-trip contract

@unittest.skipUnless(HAVE_TOOLS and HAVE_PIL, "exiv2/b3sum/PIL required")
class RoundTripTests(Base):
    def test_write_then_harvest(self):
        img = self.add_image()
        self.add_face(img)
        self.run_ws(*self.ws_args(img))
        text = img.with_suffix(".JPG.xmp").read_text()
        paths = hl.sidecar_people_paths(text)
        self.assertIn("People|Familie|Otte|Albie Otte", paths)
        faces = list(hl.sidecar_face_data(text))
        self.assertTrue(faces, "harvester must read back the written region")
        name, x, y, w, h, unit, iw, ih = faces[0]
        self.assertEqual(name, "Albie Otte")
        self.assertEqual(unit, "normalized")
        self.assertEqual((iw, ih), (100, 60))
        # centre-normalised values agree with what the writer computed
        regions = ws.desired_regions(
            [{"x": 20, "y": 10, "w": 30, "h": 30, "name": "Albie Otte"}], 1, 100, 60)
        self.assertAlmostEqual(x, regions[0]["x"], places=5)
        self.assertAlmostEqual(y, regions[0]["y"], places=5)

    def test_element_form_written_then_harvested(self):
        """A sidecar we rewrite in element form... (writer emits attribute
        form; verify the harvester reads OUR output — the contract is that
        write -> harvest round-trips, regardless of serialization.)"""
        img = self.add_image(name="RT2.JPG")
        self.add_face(img)
        self.run_ws(*self.ws_args(img))
        text = img.with_suffix(".JPG.xmp").read_text()
        self.assertIn("People|Familie|Otte|Albie Otte", hl.sidecar_people_paths(text))
        self.assertTrue(list(hl.sidecar_face_data(text)))


if __name__ == "__main__":
    unittest.main()