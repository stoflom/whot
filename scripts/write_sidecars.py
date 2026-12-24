#!/usr/bin/env python3
# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""write_sidecars.py — write WhoT's face knowledge into XMP sidecars.

Design: docs/sidecar-design.md (§ numbers below cite it). A standalone
sharing tool: it reads faces.db read-only and the picture tree, and writes
the accepted face knowledge of each imported image into the sidecar files
darktable, digiKam and Lightroom read. Nothing in WhoT changes; the picture
files themselves are never rewritten.

Invariants (sidecar-design §2):
  W1 exiv2 does the writing — the script never hand-edits XMP text.
  W2 field whitelist — only lr:hierarchicalSubject, mwg-rs:Regions (and
     PersonInImage for the lightroom style) are written; everything else
     (darktable history, acdsee notes, dc.subject, crs, ...) passes
     through untouched. dc.subject is protected, not written: exiv2 maps it
     to IPTC keywords and cannot write it reliably in sidecars that already
     carry keywords (design §8, v1.3 finding).
  W3 no write on tool failure.
  W4 backup before every write (default): the first free name in .orig,
     .orig1, .orig2, ... — an existing file is never overwritten (a .orig may
     be a user-saved original); --no-backup opts out.
  W5 idempotence — an up-to-date sidecar is never written or backed up.
  W6 a new sidecar is a minimal skeleton with verified namespace URIs.
  W7 verify-after-write, two tiers — always: re-parse + target-field
     check; --verify: non-target preservation against the pre-write
     snapshot. exiv2 can exit 0 on an encode failure, so exit codes are
     never trusted.

Usage:
  write_sidecars.py [OPTIONS] PATH [PATH ...]

  PATH may be a directory (top level only; --recursive to descend), an
  image file, or a sidecar file.

Options:
  --style lightroom|darktable|digikam   mandatory, repeatable — which
                                        dialect(s) to write (§7)
  --tag-root ROOT                       hierarchy root (default People;
                                        §5.2 round-trip caveat)
  --recursive                           walk subdirectories (§3)
  --dry-run                             report what would change, write
                                        nothing (§10.1)
  --force                               update sidecars that already carry
                                        face/person data (§9.1)
  --no-backup                           skip the .orig backup (§9.2)
  --strict                              only Accepted-seat persons travel;
                                        the image gate counts both gates
                                        (§5.1)
  --check                               verify-only: check existing
                                        sidecars' hash lines without
                                        writing; exit 1 on mismatch (§10.1)
  --verify                              add the non-target preservation
                                        check (W7 tier 2)
  --faces-db PATH                       override the resolved FACES_DB
  -q, --quiet                           only errors and the summary

Exit codes: 0 = ok (or dry-run/check passed) · 1 = errors or hash
mismatches · 2 = usage (missing tools, bad flags, no candidates).
"""
from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import dbutil  # noqa: E402

PROJECT_ROOT = Path(__file__).resolve().parent.parent

# ---------------------------------------------------------------- constants

STYLES = ("lightroom", "darktable", "digikam")
DEFAULT_TAG_ROOT = "People"

# The image set import_roll imports (import_roll.py IMAGE_SUFFIXES).
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff",
                  ".pef", ".dng", ".cr2", ".cr3", ".nef", ".arw", ".rw2",
                  ".orf"}

# Namespace URIs (sidecar-design §7.4 — the verified set).
NS_DC = "http://purl.org/dc/elements/1.1/"
NS_LR = "http://ns.adobe.com/lightroom/1.0/"
NS_MWG = "http://www.metadataworkinggroup.com/schemas/regions/"
NS_IPC = "http://iptc.org/std/Iptc4xmpExt/2008-02-29/"
NS_RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#"
NS_ACDSEE = "http://ns.acdsee.com/iptc/1.0/"

# System seat paths are never group placement (§5.2; schema §4.35
# writer-owned seats: New/Accepted/Rejected, the RejectedN family,
# Ungrouped and Unknown).
SEAT_PATHS = {"New", "Accepted", "Rejected", "Ungrouped", "Unknown"}

# The W2 whitelist as (namespace URI, local name) pairs — everything else
# in the packet is protected. dc.subject is NOT here (v1.3 finding, §8):
# exiv2 cannot write it reliably in sidecars, so it is protected.
WHITELISTED = {
    (NS_LR, "hierarchicalSubject"),
    (NS_MWG, "Regions"),
    (NS_IPC, "PersonInImage"),
}

HASH_PREFIX = "hash:"

# Minimal skeleton for a sidecar that does not exist yet (W6). Verified
# URIs only; exiv2 declares whatever else it needs (reg commands).
XMP_SKELETON = (
    '<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
    ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
    '  <rdf:Description rdf:about=""\n'
    '    xmlns:dc="http://purl.org/dc/elements/1.1/"/>\n'
    ' </rdf:RDF>\n'
    '</x:xmpmeta>\n'
    '<?xpacket end="w"?>\n'
)


def _q(uri: str, local: str) -> str:
    return "{%s}%s" % (uri, local)


# ---------------------------------------------------------------- tool checks

def check_tools() -> tuple[str, str | None]:
    """(exiv2 version, error). Exit-2 conditions live here (§1, §8)."""
    if not shutil.which("exiv2"):
        return "", "exiv2 not found in PATH (required, >= 0.27)"
    out = subprocess.run(["exiv2", "--version"], capture_output=True,
                         text=True).stdout
    m = re.search(r"(\d+)\.(\d+)", out)
    if not m:
        return "", "could not parse exiv2 version: %s" % out.strip()[:120]
    major, minor = int(m.group(1)), int(m.group(2))
    version = "%d.%d" % (major, minor)
    if (major, minor) < (0, 27):
        return version, "exiv2 %s too old — need >= 0.27" % version
    if not shutil.which("b3sum"):
        return version, "b3sum not found in PATH (required)"
    return version, None


# ---------------------------------------------------------------- candidates

def resolve_companion(xmp: Path) -> tuple[Path | None, str | None]:
    """Sidecar path -> (image path, error kind). Full-name `<image.ext>.xmp`
    resolves exactly; a bare-stem `basename.xmp` resolves to the unique
    image with that stem (ambiguous/missing otherwise — §3)."""
    stem = xmp.name[:-len(".xmp")]
    direct = xmp.with_name(stem)
    if "." in stem and direct.is_file():
        return direct, None                      # IMG_0001.JPG.xmp form
    candidates = [xmp.with_name(stem + ext)
                  for ext in sorted(IMAGE_SUFFIXES)]
    hits = [c for c in candidates if c.is_file()]
    if not hits:
        return None, "missing"
    if len(hits) > 1:
        return None, "ambiguous"
    return hits[0], None


def collect_items(paths: list[str],
                  recursive: bool) -> tuple[list[tuple[Path, Path | None]],
                                            dict[Path, tuple[str, str]]]:
    """PATH spec -> (work items, problems). A work item is (image,
    sidecar override); override None means derive it per the style rules
    (§7.2). Problems map a problem path to (status, detail)."""
    items: list[tuple[Path, Path | None]] = []
    seen: set[Path] = set()
    problems: dict[Path, tuple[str, str]] = {}

    def add(img: Path, sidecar: Path | None) -> None:
        if img not in seen:
            seen.add(img)
            items.append((img, sidecar))

    for raw in paths:
        p = Path(raw)
        if p.is_dir():
            entries = sorted(p.rglob("*") if recursive else _children(p))
            for child in entries:
                if child.is_file() and child.suffix.lower() in IMAGE_SUFFIXES:
                    add(child, None)
        elif p.is_file() and p.suffix.lower() == ".xmp":
            img, kind = resolve_companion(p)
            if kind:
                problems[p] = (kind, "no unique companion image")
            else:
                add(img, p)
        elif p.is_file() and p.suffix.lower() in IMAGE_SUFFIXES:
            add(p, None)
        else:
            problems[p] = ("error", "not a file, or not an image/sidecar")
    return items, problems


def _children(directory: Path) -> list[Path]:
    try:
        return sorted(directory.iterdir())
    except OSError:
        return []


def sidecar_for(image: Path, styles: list[str]) -> Path:
    """The sidecar path for an image: existing detection takes precedence
    (full-name first, then bare stem); otherwise the first --style decides
    the naming for a new file (§7.2)."""
    full = image.with_name(image.name + ".xmp")
    if full.is_file():
        return full
    bare = image.with_name(image.stem + ".xmp")
    if bare.is_file():
        return bare
    return bare if styles[0] == "lightroom" else full


def existing_sidecar(image: Path) -> Path | None:
    """The sidecar that already exists for an image (full-name first, then
    bare stem), or None — the detection half of §7.2 without the naming
    fallback (used by --check, which never creates files)."""
    full = image.with_name(image.name + ".xmp")
    if full.is_file():
        return full
    bare = image.with_name(image.stem + ".xmp")
    if bare.is_file():
        return bare
    return None


# ---------------------------------------------------------------- hashing

def hash_images(paths: list[Path]) -> dict[Path, str]:
    """Batched b3sum, the reference script's approach (§4)."""
    digests: dict[Path, str] = {}
    for i in range(0, len(paths), 200):
        chunk = paths[i:i + 200]
        out = subprocess.run(["b3sum", "-l", "32", "--"] + [str(p) for p in chunk],
                             capture_output=True, text=True)
        for line in out.stdout.splitlines():
            digest, sep, path = line.partition("  ")
            if sep:
                digests[Path(path.strip())] = digest.strip().lower()
        if out.returncode != 0 and not digests:
            raise RuntimeError("b3sum failed: %s" % out.stderr.strip()[:300])
    return digests


# ---------------------------------------------------------------- database

def faces_db_path(args) -> Path:
    """--faces-db, else FACES_DB from the resolved env, else the project
    default (the annotation_snapshot.py resolution order)."""
    if args.faces_db:
        return Path(args.faces_db)
    env = dbutil.resolve_env(PROJECT_ROOT)
    return PROJECT_ROOT / env.get("FACES_DB", "data/faces.db")


def find_image(con, digest: str):
    return con.execute("SELECT id, width, height FROM images"
                       " WHERE content_hash = ?", (digest,)).fetchone()


def is_rejected_cluster(name: str) -> bool:
    """The canonical `RejectedN` family matcher (parity with
    db.rs::is_rejected_cluster_name / check_consistency):
    case-insensitive `rejected` prefix + ALL digits, number in i64
    range. `RejectedN%` (literal N) would miss `Rejected1` etc. (#504)."""
    if len(name) < 9 or name[:8].lower() != "rejected":
        return False
    rest = name[8:]
    return rest.isascii() and rest.isdigit() and int(rest) <= 0x7FFFFFFFFFFFFFFF


def accepted_faces(con, image_id: int, strict: bool) -> list:
    """Faces passing the §5.1 gate: confirmed, not discarded, person not a
    placeholder (Unknown*/Rejected families) and not deleted. --strict adds
    the Accepted-seat gate (§4.35 derivation via dbutil.seat_for)."""
    rows = con.execute(
        "SELECT f.x, f.y, f.w, f.h, p.id AS person_id, p.name"
        " FROM faces f JOIN persons p ON p.id = f.person_id"
        " WHERE f.image_id = ? AND f.link_status = 'confirmed'"
        "   AND f.state != 'discarded' AND p.state != 'deleted'"
        "   AND p.name NOT LIKE 'Unknown%'"
        " ORDER BY p.name, f.y, f.x", (image_id,)).fetchall()
    # #504: the Rejected family is filtered in Python — SQL `LIKE
    # 'RejectedN%'` matched a literal N, not digits
    rows = [r for r in rows
            if r["name"].casefold() != "rejected"
            and not is_rejected_cluster(r["name"])]
    if strict:
        seats: dict[int, str] = {}
        kept = []
        for r in rows:
            pid = r["person_id"]
            if pid not in seats:
                seats[pid] = dbutil.seat_for(con, pid)
            if seats[pid] == "Accepted":
                kept.append(r)
        rows = kept
    return rows


def first_group(con, person_id: int, root: str) -> str | None:
    """The person's first group row by rowid (§5.2), seat paths excluded,
    a leading `<root>|` stripped. None when no real group remains."""
    rows = con.execute(
        "SELECT path FROM person_groups WHERE person_id = ? ORDER BY rowid",
        (person_id,)).fetchall()
    for (path,) in rows:
        if path in SEAT_PATHS or path.startswith("RejectedN"):
            continue
        if path.startswith(root + "|"):
            path = path[len(root) + 1:]
        if path.strip():
            return path
    return None


# ---------------------------------------------------------------- orientation

def orientation_of(image: Path) -> int:
    """The file's EXIF Orientation tag — a header read only, no pixel
    decode (§6). Absent tag = 1; anything else is an error."""
    out = subprocess.run(["exiv2", "--print", "e", "--grep", "Orientation",
                          str(image)], capture_output=True, text=True)
    # exiv2 exits 1 when --grep matches nothing (no Orientation tag = 1);
    # only a real stderr message is a failure.
    if out.returncode != 0 and out.stderr.strip():
        raise RuntimeError("exiv2 orientation read failed: %s"
                           % out.stderr.strip()[:200])
    value = 1
    for line in out.stdout.splitlines():
        tokens = line.split()
        if tokens and tokens[0] == "Exif.Image.Orientation":
            try:
                value = int(tokens[-1])
            except ValueError:
                raise RuntimeError("unparsable Orientation: %s" % line)
    if not 1 <= value <= 8:
        raise RuntimeError("Orientation %d outside 1..8" % value)
    return value


def display_to_stored(x: int, y: int, w: int, h: int, orientation: int,
                      wd: int, hd: int) -> tuple[int, int, int, int, int, int]:
    """Map a display-space rectangle back to stored space — the exact
    inverse of import_roll.py §4.29's orientation mapping (§6). Returns
    (x', y', w', h', W_stored, H_stored). Axis-aligned rects stay
    axis-aligned under all eight orientations."""
    if orientation in (5, 6, 7, 8):            # transposed: dims swap
        ws, hs = hd, wd
    else:
        ws, hs = wd, hd
    if orientation == 1:
        return x, y, w, h, ws, hs
    if orientation == 2:                       # flip LR
        return wd - (x + w), y, w, h, ws, hs
    if orientation == 3:                       # rot 180
        return wd - (x + w), hd - (y + h), w, h, ws, hs
    if orientation == 4:                       # flip UD
        return x, hd - (y + h), w, h, ws, hs
    if orientation == 5:                       # transpose
        return y, x, h, w, ws, hs
    if orientation == 6:                       # rot 90 CW
        return y, hs - x - w, h, w, ws, hs
    if orientation == 7:                       # transverse
        return ws - y - h, hs - x - w, h, w, ws, hs
    if orientation == 8:                       # rot 90 CCW
        return ws - y - h, x, h, w, ws, hs
    raise RuntimeError("orientation %d outside 1..8" % orientation)


# ---------------------------------------------------------------- sidecar read

# mwg-rs regions appear in TWO serializations (harvest_legacy.py's comment
# block documents both; the same regex parsing is mirrored here so the
# write -> harvest round trip (§5.4, T4) reads exactly what the harvester
# reads):
#   A (attribute form, digiKam/exiv2):
#     <rdf:Description mwg-rs:Name="X" mwg-rs:Type="Face">
#     <mwg-rs:Area stArea:x="0.47" ... stArea:unit="normalized"/>
#   B (element form, Lightroom/darktable):
#     <rdf:li rdf:parseType='Resource'> ... <stArea:x>..</stArea:x> ...
MWG_REG_PAT = re.compile(r'<mwg-rs:Regions\b.*?</mwg-rs:Regions>', re.S)
LI_ANY_PAT = re.compile(r'<rdf:li\b.*?</rdf:li>', re.S)


def _mwg_field(seg: str, field: str):
    """Value of a mwg-rs/stArea/stDim field in attribute or element form."""
    m = re.search(rf'{re.escape(field)}="([^"]*)"', seg)
    if m:
        return m.group(1)
    m = re.search(rf'<{re.escape(field)}>([^<]*)</{re.escape(field)}>', seg)
    return m.group(1).strip() if m else None


def _fnum(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


def read_mwg_regions(text: str) -> list[dict]:
    """One dict per MWG-RS region: name, type, x, y, w, h, unit, img_w,
    img_h (coords as floats, dims as ints or None)."""
    out = []
    for block in MWG_REG_PAT.finditer(text):
        bsec = block.group(0)
        img_w = _fnum(_mwg_field(bsec, "stDim:w"))
        img_h = _fnum(_mwg_field(bsec, "stDim:h"))
        for li in LI_ANY_PAT.finditer(bsec):
            seg = li.group(0)
            if "mwg-rs:Name" not in seg:
                continue
            name = _mwg_field(seg, "mwg-rs:Name")
            rtype = _mwg_field(seg, "mwg-rs:Type") or "Face"
            if not name:
                continue
            asec = seg[seg.find("<mwg-rs:Area"):]
            if asec.startswith("<"):
                asec = asec.split("</mwg-rs:")[0]
            else:
                asec = seg
            geo = {axis: _fnum(_mwg_field(asec, f"stArea:{axis}"))
                   for axis in ("x", "y", "w", "h")}
            unit = _mwg_field(asec, "stArea:unit") or "normalized"
            out.append({"name": name, "type": rtype, **geo, "unit": unit,
                        "img_w": int(img_w) if img_w is not None else None,
                        "img_h": int(img_h) if img_h is not None else None})
    return out


def read_state(path: Path) -> dict:
    """Parse a sidecar for the state the writer needs: the acdsee hash
    line, the hierarchical bags, PersonInImage, and the MWG-RS regions.
    Malformed XML raises ET.ParseError (caller reports an error)."""
    raw = path.read_bytes()
    tree = ET.fromstring(raw)
    text = raw.decode("utf-8", "replace")
    state = {"notes_hash": None, "lr": [], "dc": [], "pii": [],
             "regions": read_mwg_regions(text)}
    for desc in tree.iter(_q(NS_RDF, "Description")):
        # ElementTree expands prefixed attributes to {uri}local form;
        # the acdsee:notes attribute (HASH.md) and element form both read.
        notes = desc.get(_q(NS_ACDSEE, "notes"))
        if notes is None:
            el = desc.find(_q(NS_ACDSEE, "notes"))
            if el is not None and el.text:
                notes = el.text
        if notes and state["notes_hash"] is None:
            for line in notes.splitlines():
                line = line.strip()
                if line.startswith(HASH_PREFIX):
                    state["notes_hash"] = line[len(HASH_PREFIX):].strip().lower()
                    break
        for key, uri, local in (("lr", NS_LR, "hierarchicalSubject"),
                                ("dc", NS_DC, "subject"),
                                ("pii", NS_IPC, "PersonInImage")):
            el = desc.find(_q(uri, local))
            if el is not None:
                state[key].extend(_bag_items(el))
    return state


def _bag_items(el) -> list[str]:
    """rdf:Bag/Seq/Alt items (the element form every writer uses)."""
    containers = el.findall(_q(NS_RDF, "Bag")) + \
        el.findall(_q(NS_RDF, "Seq")) + el.findall(_q(NS_RDF, "Alt"))
    if containers:
        lis = []
        for c in containers:
            lis.extend(c.findall(_q(NS_RDF, "li")))
    else:
        lis = el.findall(_q(NS_RDF, "li")) or [el]
    items = []
    for li in lis:
        txt = "".join(li.itertext()).strip()
        if txt:
            items.append(txt)
    return items


# ---------------------------------------------------------------- desired state

def desired_tags(faces: list, con, root: str) -> tuple[list[str], list[str]]:
    """(hierarchical paths, person names). Paths are `root|group|name`,
    deduplicated, sorted; the group is the person's first real group row
    (§5.2). Persons travel only if they carry at least one shared face —
    by construction, since every path comes from a gated face."""
    person_ids: dict[str, int] = {}
    for r in faces:
        person_ids.setdefault(r["name"], r["person_id"])
    paths, names = [], []
    for name in sorted(person_ids):
        group = first_group(con, person_ids[name], root)
        parts = [root] + ([group] if group else []) + [name]
        paths.append("|".join(parts))
        names.append(name)
    return paths, names


def desired_regions(faces: list, orientation: int, wd: int,
                    hd: int) -> list[dict]:
    """Normalized centre-based stArea in stored space (§6)."""
    regions = []
    for r in faces:
        x, y, w, h, ws, hs = display_to_stored(
            r["x"], r["y"], r["w"], r["h"], orientation, wd, hd)
        regions.append({
            "name": r["name"], "type": "Face",
            "x": (x + w / 2.0) / ws, "y": (y + h / 2.0) / hs,
            "w": w / float(ws), "h": h / float(hs),
            "unit": "normalized", "img_w": ws, "img_h": hs,
        })
    return regions


def _fmt(v: float) -> str:
    """Deterministic short decimal for exiv2 XmpText values."""
    s = "%.6f" % v
    if "." in s:
        s = s.rstrip("0").rstrip(".")
    return s or "0"


def _quote(v: str) -> str:
    """Command-file value: rest-of-line, so inner quotes/backslashes are
    the only characters needing an escape."""
    return v.replace("\\", "\\\\").replace('"', '\\"')


# ---------------------------------------------------------------- writing

def build_commands(lr_items: list[str], pii_items: list[str],
                   styles: list[str], regions: list[dict]) -> list[str]:
    """The proven exiv2 command-file recipe (sidecar-design §8, tool gate
    + real-file testing): bags -> del + `set XmpBag ""` + indexed add (the
    del is what makes replacement work on an existing bag — `set` is a
    no-op there); structs -> leaf sets (exiv2 auto-creates intermediates);
    Regions replaced wholesale. dc.subject is not written (§8 finding)."""
    cmds = ["reg iptcExt " + NS_IPC if "lightroom" in styles else None]
    cmds = [c for c in cmds if c]
    key = "Xmp.lr.hierarchicalSubject"
    cmds.append("del " + key)
    cmds.append('set %s XmpBag ""' % key)
    for i, v in enumerate(lr_items, 1):
        cmds.append("add %s[%d] %s" % (key, i, _quote(v)))
    if "lightroom" in styles:
        key = "Xmp.Iptc4xmpExt.PersonInImage"
        cmds.append("del " + key)
        cmds.append('set %s XmpBag ""' % key)
        for i, v in enumerate(pii_items, 1):
            cmds.append("add %s[%d] %s" % (key, i, _quote(v)))
    cmds.append("del Xmp.mwg-rs.Regions")
    w, h = regions[0]["img_w"], regions[0]["img_h"]
    base = "Xmp.mwg-rs.Regions/mwg-rs:AppliedToDimensions"
    cmds.append("set %s/stDim:w XmpText %d" % (base, w))
    cmds.append("set %s/stDim:h XmpText %d" % (base, h))
    cmds.append("set %s/stDim:unit XmpText pixel" % base)
    cmds.append('set Xmp.mwg-rs.Regions/mwg-rs:RegionList XmpBag ""')
    for i, r in enumerate(regions, 1):
        p = "Xmp.mwg-rs.Regions/mwg-rs:RegionList[%d]" % i
        cmds.append("set %s/mwg-rs:Name XmpText %s" % (p, _quote(r["name"])))
        cmds.append("set %s/mwg-rs:Type XmpText Face" % p)
        for axis in ("x", "y", "w", "h"):
            cmds.append("set %s/mwg-rs:Area/stArea:%s XmpText %s"
                        % (p, axis, _fmt(r[axis])))
        cmds.append("set %s/mwg-rs:Area/stArea:unit XmpText normalized" % p)
    return cmds


def exiv2_modify(sidecar: Path, cmds: list[str]) -> tuple[bool, str]:
    """Run one exiv2 command file. The return code is NOT trusted (W7:
    exiv2 can exit 0 on an encode failure) — the caller verifies."""
    fd, cmdpath = tempfile.mkstemp(suffix=".txt", prefix="whot-sidecar-")
    try:
        with os.fdopen(fd, "w") as fh:
            fh.write("\n".join(cmds) + "\n")
        out = subprocess.run(["exiv2", "--modify", cmdpath, str(sidecar)],
                             capture_output=True, text=True)
        return out.returncode == 0, (out.stderr or "").strip()
    finally:
        try:
            os.unlink(cmdpath)
        except OSError:
            pass


# ---------------------------------------------------------------- verification

def regions_match(cur: list[dict], want: list[dict]) -> bool:
    """Current regions equal the desired ones: same count, names in order,
    dims, normalized centre coords within 1e-6."""
    if len(cur) != len(want):
        return False
    for c, d in zip(cur, want):
        if c["name"] != d["name"]:
            return False
        if c["img_w"] != d["img_w"] or c["img_h"] != d["img_h"]:
            return False
        if (c["unit"] or "normalized") != "normalized":
            return False
        for axis in ("x", "y", "w", "h"):
            if c[axis] is None or abs(c[axis] - d[axis]) > 1e-6:
                return False
    return True


def tier1_ok(sidecar: Path, lr: list[str], pii: list[str],
             styles: list[str], regions: list[dict]) -> bool:
    """W7 tier 1 (always): re-parse and check the whitelisted fields hold
    what was written."""
    try:
        state = read_state(sidecar)
    except (ET.ParseError, OSError, UnicodeDecodeError):
        return False
    if state["lr"] != lr:
        return False
    if "lightroom" in styles and state["pii"] != pii:
        return False
    return regions_match(state["regions"], regions)


def _canon(el) -> tuple:
    """Order-independent canonical form of one element subtree."""
    attrs = sorted((k, v) for k, v in el.attrib.items()
                   if not k.startswith("xmlns"))
    return (el.tag, tuple(attrs), (el.text or "").strip(),
            tuple(_canon(c) for c in el))


# ---------------------------------------------------------------- per-image

class Result:
    """One image's outcome."""

    def __init__(self, image: Path, status: str, detail: str = ""):
        self.image = image
        self.status = status
        self.detail = detail


def _backup(sidecar: Path) -> Path:
    """Preserve sidecar as the first FREE backup name — .orig, .orig1,
    .orig2, ... — claimed atomically (O_CREAT|O_EXCL). An existing file is
    never overwritten (a .orig may be a user-saved original, §9.2/W4), and
    concurrent runs cannot pick the same slot. Returns the backup path."""
    base = sidecar.name + ".orig"
    src_stat = sidecar.stat()
    data = sidecar.read_bytes()
    n = 0
    while True:
        target = sidecar.with_name(base if n == 0 else f"{base}{n}")
        try:
            fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
        except FileExistsError:
            n += 1
            continue
        try:
            with os.fdopen(fd, "wb") as fh:
                fh.write(data)
            os.chmod(target, src_stat.st_mode & 0o777)
            os.utime(target, (src_stat.st_atime, src_stat.st_mtime))
        except OSError:
            target.unlink(missing_ok=True)
            raise
        return target


def process_image(image: Path, sidecar: Path | None, con, root: str,
                  styles: list[str], args, digest: str | None) -> Result:
    """The full per-image pipeline for one work item (§10.1 statuses)."""
    if digest is None:
        return Result(image, "error", "cannot hash the image")
    row = find_image(con, digest)
    if row is None:
        return Result(image, "not-imported")

    sidecar = sidecar or sidecar_for(image, styles)

    cur = None
    if sidecar.is_file():
        try:
            cur = read_state(sidecar)
        except (ET.ParseError, OSError, UnicodeDecodeError) as e:
            return Result(image, "error", "sidecar unreadable: %s" % e)
        if cur["notes_hash"] and cur["notes_hash"] != digest:
            return Result(image, "skipped-hash-mismatch",
                          "sidecar hash %s != image %s"
                          % (cur["notes_hash"][:12], digest[:12]))

    faces = accepted_faces(con, row["id"], args.strict)
    if not faces:
        return Result(image, "no-accepted-faces")

    lr_paths, pii_names = desired_tags(faces, con, root)
    try:
        orientation = orientation_of(image)
    except RuntimeError as e:
        return Result(image, "error", str(e))
    regions = desired_regions(faces, orientation, row["width"], row["height"])

    # Merge semantics: non-root existing tags are kept, our paths appended
    # (W2 — the writer never removes user data outside the tag root).
    kept_lr = [t for t in (cur["lr"] if cur else [])
               if not t.startswith(root + "|") and t != root]
    want_lr = kept_lr + lr_paths
    want_pii = list(cur["pii"]) if (cur and "lightroom" in styles) else []
    if "lightroom" in styles:
        for n in pii_names:
            if n not in want_pii:
                want_pii.append(n)

    # W5 idempotence first: content already exact => up-to-date, never
    # written or backed up.
    if cur is not None and cur["lr"] == want_lr \
            and ("lightroom" not in styles or cur["pii"] == want_pii) \
            and regions_match(cur["regions"], regions):
        return Result(image, "up-to-date")

    # skip-if-tagged (§9.1): face/person data we would overwrite.
    tagged = (cur is not None and (
        bool(cur["regions"]) or bool(cur["pii"])
        or any(t.startswith(root + "|") or t == root for t in cur["lr"])))
    if tagged and not args.force:
        return Result(image, "skipped-tagged")

    if args.dry_run:
        return Result(image, "would-update")

    # ---- the write (W1..W7)
    before = sidecar.read_bytes() if sidecar.is_file() else None
    if not args.no_backup and sidecar.is_file():
        try:
            _backup(sidecar)
        except OSError as e:
            return Result(image, "error", "backup failed: %s" % e)
    if not sidecar.is_file():
        try:
            sidecar.write_text(XMP_SKELETON, encoding="utf-8")
        except OSError as e:
            return Result(image, "error", "skeleton write failed: %s" % e)

    cmds = build_commands(want_lr, want_pii, styles, regions)
    ok, err = exiv2_modify(sidecar, cmds)
    if not ok:
        return Result(image, "error", "exiv2 failed: %s" % err[:200])
    if not tier1_ok(sidecar, want_lr, want_pii, styles, regions):
        return Result(image, "verify-failed",
                      "re-parse does not show what was written"
                      + ("; " + err[:120] if err else ""))
    if args.verify and before is not None:
        if _packet_snapshot(before) != _packet_snapshot(sidecar.read_bytes()):
            return Result(image, "verify-failed",
                          "non-whitelisted content changed")
    return Result(image, "updated")


def _split_tag(tag: str) -> tuple[str, str]:
    """'{uri}local' -> (uri, local); an unprefixed tag -> ('', tag). The
    leading brace must be stripped — partition('}') alone leaves it on the
    URI and silently breaks every whitelist match."""
    if tag.startswith("{"):
        uri, _, local = tag.partition("}")
        return uri[1:], local
    return "", tag


def _packet_snapshot(raw: bytes) -> list | None:
    """W7 tier 2: all non-whitelisted packet content — every Description's
    non-xmlns attributes and every element outside the whitelist, in
    order-independent canonical form. Whitelisted subtrees are never
    descended into (region internals belong to the whitelisted field)."""
    try:
        tree = ET.fromstring(raw)
    except (ET.ParseError, UnicodeDecodeError):
        return None
    out = []

    def walk(el, skipped):
        if skipped:
            return
        uri, local = _split_tag(el.tag)
        if uri and (uri, local) in WHITELISTED:
            return
        if el.tag == _q(NS_RDF, "Description"):
            out.append(tuple(sorted((k, v) for k, v in el.attrib.items()
                                    if not k.startswith("xmlns"))))
            for child in el:
                cu, cl = _split_tag(child.tag)
                if cu and (cu, cl) in WHITELISTED:
                    continue
                out.append(_canon(child))
        else:
            for child in el:
                walk(child, False)

    walk(tree, False)          # ET.fromstring returns the root element
    return sorted(out, key=repr)


# ---------------------------------------------------------------- --check mode

def run_check(items, problems, digests, con) -> tuple[list[Result], int]:
    """Verify-only mode (§10.1): existing sidecars' hash lines against the
    image identity, no writes. Mismatch/error => exit 1."""
    results = []
    for path, (status, detail) in problems.items():
        results.append(Result(path, status, detail))
    for image, sidecar in items:
        sidecar = sidecar or existing_sidecar(image)
        if sidecar is None or not sidecar.is_file():
            results.append(Result(image, "no-sidecar"))
            continue
        try:
            state = read_state(sidecar)
        except (ET.ParseError, OSError, UnicodeDecodeError) as e:
            results.append(Result(image, "error", "sidecar unreadable: %s" % e))
            continue
        digest = digests.get(image)
        if digest is None:
            results.append(Result(image, "error", "cannot hash the image"))
            continue
        if state["notes_hash"] is None:
            results.append(Result(image, "missing", "no hash line"))
            continue
        if find_image(con, digest) is None:
            results.append(Result(image, "not-imported"))
            continue
        if state["notes_hash"] == digest:
            results.append(Result(image, "ok"))
        else:
            results.append(Result(image, "mismatch",
                                  "sidecar %s != image %s"
                                  % (state["notes_hash"][:12], digest[:12])))
    return results, 1 if any(r.status in ("mismatch", "error")
                             for r in results) else 0


# ---------------------------------------------------------------- main

def parse_args(argv=None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(
        prog="write_sidecars.py",
        description="Write WhoT face knowledge into XMP sidecars "
                    "(docs/sidecar-design.md).")
    ap.add_argument("paths", nargs="+", metavar="PATH",
                    help="directory, image file, or sidecar file")
    ap.add_argument("--style", action="append", required=True,
                    choices=STYLES, metavar="STYLE",
                    help="lightroom|darktable|digikam — repeatable, mandatory")
    ap.add_argument("--tag-root", default=DEFAULT_TAG_ROOT, metavar="ROOT",
                    help="hierarchy root (default: %(default)s)")
    ap.add_argument("--recursive", action="store_true",
                    help="walk subdirectories")
    ap.add_argument("--dry-run", action="store_true",
                    help="report what would change, write nothing")
    ap.add_argument("--force", action="store_true",
                    help="update sidecars that already carry face/person data")
    ap.add_argument("--no-backup", action="store_true",
                    help="skip the .orig backup")
    ap.add_argument("--strict", action="store_true",
                    help="only Accepted-seat persons travel (§5.1)")
    ap.add_argument("--check", action="store_true",
                    help="verify-only: check sidecar hash lines, no writes")
    ap.add_argument("--verify", action="store_true",
                    help="non-target preservation check (W7 tier 2)")
    ap.add_argument("--faces-db", metavar="PATH",
                    help="override the resolved FACES_DB")
    ap.add_argument("-q", "--quiet", action="store_true",
                    help="only errors and the summary")
    args = ap.parse_args(argv)
    # de-duplicate styles, keeping first-use order (naming rule, §7.2)
    seen, styles = set(), []
    for s in args.style:
        if s not in seen:
            seen.add(s)
            styles.append(s)
    args.styles = styles
    return args


def main(argv=None) -> int:
    args = parse_args(argv)
    version, tool_err = check_tools()
    if tool_err:
        print("error: %s" % tool_err, file=sys.stderr)
        return 2
    db_path = faces_db_path(args)
    if not db_path.is_file():
        print("error: faces.db not found: %s" % db_path, file=sys.stderr)
        return 2

    items, problems = collect_items(args.paths, args.recursive)
    if not items and not problems:
        print("error: no candidate images in the given paths", file=sys.stderr)
        return 2

    digests = hash_images([img for img, _ in items])

    try:
        con = dbutil.open_ro(db_path)
    except Exception as e:                      # sqlite3.Error & friends
        print("error: cannot open %s: %s" % (db_path, e), file=sys.stderr)
        return 2

    if args.check:
        results, rc = run_check(items, problems, digests, con)
        return _report(results, rc, args.quiet)

    results = []
    for path, (status, detail) in problems.items():
        results.append(Result(path, status, detail))
    for image, sidecar in items:
        results.append(process_image(image, sidecar, con, args.tag_root,
                                     args.styles, args, digests.get(image)))
    rc = 1 if any(r.status in ("error", "verify-failed",
                               "skipped-hash-mismatch", "ambiguous",
                               "missing") for r in results) else 0
    return _report(results, rc, args.quiet)


def _report(results: list[Result], rc: int, quiet: bool) -> int:
    counts: dict[str, int] = {}
    for r in results:
        counts[r.status] = counts.get(r.status, 0) + 1
        if not quiet or r.status in ("error", "verify-failed",
                                     "skipped-hash-mismatch"):
            line = "%s: %s" % (r.image, r.status)
            if r.detail:
                line += " (%s)" % r.detail
            print(line)
    if counts:
        summary = ", ".join("%s=%d" % kv for kv in sorted(counts.items()))
        print("summary: %s" % summary)
    return rc


if __name__ == "__main__":
    sys.exit(main())