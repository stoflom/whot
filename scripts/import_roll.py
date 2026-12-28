#!/usr/bin/env python3
# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""import_roll.py — import a film-roll directory into data/faces.db.

Pipeline (see docs/gui-design.md §4 and README.md):
  scan -> BLAKE3 hash -> skip existing (or rework it with --reimport,
  gui-design §4.47) -> detect+embed -> associate -> store

Usage: import_roll.py [--dry-run] [--all] [--recursive] [--gpu]
                      [--threshold F] [--reimport] [--min-overlap F]
                      [-q] [--create-db] [ROLL_DIR]
Console (scripts-design §10): startup header, status updates (full paths),
final summary; -q/--quiet prints only the header and the final summary.
--create-db builds the database from database/schema.sql (§4.29).
CPU provider by default; --gpu opts in to MIGraphX (§4.29) — its
compute hangs have wedged this machine's amdgpu and killed the session.
Run with the insight_env venv python (insightface, cv2, rawpy, blake3).
"""
from __future__ import annotations

import argparse
import math
import os
import re
import sqlite3
import sys
import time
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

import cli_console  # shared header/status/quiet console (scripts-design §10)
import dbutil       # shared .env / read-only / coverage / seat helpers

PROJECT_ROOT = Path(__file__).resolve().parent.parent
MODEL_TAG = "insightface:buffalo_l"
# the ONE Python copy lives in dbutil (must match database/schema.sql
# and src-tauri/src/db.rs — both kept in step by their comments)
SCHEMA_VERSION = dbutil.SCHEMA_VERSION


# ---------------------------------------------------------------- insightface venv

def _venv_site_packages(insightface_path: Path) -> list[Path]:
    """All of insight_env's site-packages directories, in prepend order.

    a venv may split its site-packages over `lib/python*` and
    `lib64/python*` (Fedora Python 3.15 puts the C-extension packages —
    insightface, cv2, onnx — in the `lib64` half, leaving only
    pure-Python deps in `lib`). The venv's own interpreter sees BOTH
    halves, so the injection must too — returning only the first
    candidate made `import insightface` fail with a bare
    ModuleNotFoundError. Directories are returned `lib` before `lib64`;
    prepending them in this order puts `lib64` first on `sys.path`, the
    venv's own order."""
    insight_env = insightface_path / "insight_env"
    if not insight_env.is_dir():
        return []
    out: list[Path] = []
    for lib in ("lib", "lib64"):
        # Try versioned site-packages first (python3.Y/, python3.Y.Z/)
        for lib_dir in sorted((insight_env / lib).glob("python*")):
            sp = lib_dir / "site-packages"
            if sp.is_dir() and sp not in out:
                out.append(sp)
        # Fallback: bare "<lib>/site-packages" (rare)
        sp = insight_env / lib / "site-packages"
        if sp.is_dir() and sp not in out:
            out.append(sp)
    return out


def inject_insightface_venv(env: dict[str, str]) -> None:
    """Add the insightface venv's site-packages to sys.path (in-place).

    Reads INSIGHTFACE_PATH from *env* (already loaded from .env), resolves
    it relative to PROJECT_ROOT, finds the insight_env venv, and prepends
    its site-packages to sys.path so that *import insightface* works
    without the venv being activated.

    Raises SystemExit with a clear message when the path or venv is missing.
    """
    raw = env.get("INSIGHTFACE_PATH")
    if not raw:
        return  # optional — no env var, rely on activation

    p = Path(raw)
    if not p.is_absolute():
        p = (PROJECT_ROOT / p).resolve()
    else:
        p = p.resolve()

    site_dirs = _venv_site_packages(p)
    if not site_dirs:
        sys.exit(
            f"insightface venv not found at {p}/insight_env (INSIGHTFACE_PATH={raw})\n"
            f"Check that the venv exists and has a lib/python*/site-packages\n"
            f"(or lib64/python*/site-packages) directory."
        )

    for sp in site_dirs:   # every half the venv sees (lib before lib64)
        if str(sp) not in sys.path:
            sys.path.insert(0, str(sp))
THRESHOLD_DEFAULT = 0.40          # cosine similarity, same parameter as GUI ranking (req 4.3)
DET_THRESHOLD_DEFAULT = 0.51      # #458: minimum insightface det_score before a result is a face
REFCROP_N_DEFAULT = 5             # #456: top-N clearly-detected refs per group teach
                                  # (same default as the refcrop_n setting)
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff",
                  ".pef", ".dng", ".cr2", ".cr3", ".nef", ".arw", ".rw2", ".orf"}
RAW_SUFFIXES = {".pef", ".dng", ".cr2", ".cr3", ".nef", ".arw", ".rw2", ".orf"}
TIFF_SUFFIXES = {".tif", ".tiff"}
ICON_LONG_EDGE = 256              # thumbnails (req 3.3)
PREVIEW_LONG_EDGE = 1600
FACE_CROP_LONG_EDGE = 512


def check_schema(con: sqlite3.Connection, db_path: Path) -> None:
    """Compatibility gate: refuse a DB whose schema_version doesn't match
    this script (exact match — no migrations by policy)."""
    try:
        row = con.execute("SELECT version FROM schema_version").fetchone()
    except sqlite3.Error:
        sys.exit(
            f"{db_path} has no schema_version marker — not a WhoT v{SCHEMA_VERSION} database.\n"
            f"Move that file away, then create a fresh database:\n"
            f"  scripts/import_roll.py --create-db\n"
            f"(or: sqlite3 {db_path} < database/schema.sql)"
        )
    if row is None:                       # was rendered as 'vempty …'
        sys.exit(
            f"{db_path} has an empty schema_version table — not a WhoT v{SCHEMA_VERSION} database.\n"
            f"Move that file away, then create a fresh database:\n"
            f"  scripts/import_roll.py --create-db"
        )
    if row[0] != SCHEMA_VERSION:
        remedy = (
            "Upgrade it in place (backup first): scripts/fix_status_groups.py"
            if row[0] == "1.6"
            else "Preserve annotations first if wanted: scripts/annotation_snapshot.py export,\n"
                 f"  then recreate: scripts/import_roll.py --create-db "
                 f"(or: sqlite3 {db_path} < database/schema.sql)")
        sys.exit(
            f"{db_path} schema v{row[0]} does not match this script (v{SCHEMA_VERSION}).\n"
            f"{remedy}"
        )


def missing_db_message(db_path: Path) -> str | None:
    """a missing FACES_DB must say so — sqlite3.connect() would silently
    create an empty file and the schema gate would then reject it with a
    bogus 'wrong schema version' style error."""
    if db_path.is_file():
        return None
    return (f"database not found: {db_path}\n"
            f"  FACES_DB in .env points at a missing file — create it with:\n"
            f"  scripts/import_roll.py --create-db")


def create_database(db_path: Path, ui: cli_console.Console) -> bool:
    """--create-db: build *db_path* from database/schema.sql, creating
    missing parent directories. An existing **usable** database is kept
    (warning on stderr, returns False ⇒ exit 1); a schema-less placeholder
    counts as absent and is replaced whatever its size — the 0-byte file a
    bare sqlite3.connect() leaves behind AND the WAL-initialised file the
    app's failed first load leaves behind (db::connect runs
    `PRAGMA journal_mode = WAL` before the schema gate rejects the file,
    so the placeholder is 4 KiB, not 0). Unreadable (non-SQLite) bytes are
    kept too — never clobber foreign files. A failed build removes its own
    debris."""
    if db_path.exists():
        # read-only probe: deciding must never create or initialise anything
        try:
            con = sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True)
            try:
                placeholder = con.execute(
                    "SELECT 1 FROM sqlite_master LIMIT 1").fetchone() is None
            finally:
                con.close()
        except sqlite3.Error:
            ui.error(f"cannot read the existing file as a SQLite database: {db_path} "
                     "— refusing to overwrite it")
            ui.summary("--create-db: nothing to do (existing file kept)")
            return False
        if not placeholder:
            ui.error(f"database already exists: {db_path} — refusing to overwrite it")
            ui.summary("--create-db: nothing to do (existing database kept)")
            return False
    db_path.parent.mkdir(parents=True, exist_ok=True)
    schema_sql = (PROJECT_ROOT / "database" / "schema.sql").read_text()
    con = sqlite3.connect(db_path)
    try:
        con.executescript(schema_sql)
        con.commit()
        row = con.execute("SELECT version FROM schema_version").fetchone()
    except Exception:
        con.close()
        db_path.unlink(missing_ok=True)      # never leave a half-built DB
        raise
    con.close()
    ui.summary(f"created database {db_path} — WhoT schema v{row[0] if row else '?'}")
    return True


# ---------------------------------------------------------------- data model

@dataclass
class Detection:
    box: tuple[int, int, int, int]         # x, y, w, h (8-bit quantised, req 3.4)
    det_score: float
    embedding: np.ndarray                  # L2-normalised float32[512]
    crop_jpeg: bytes | None = None

@dataclass
class ImportPlan:
    """Everything decided for one new image, before writing."""
    content_hash: str
    path: str
    state: str
    width: int                             # source (decode) pixels — canonical
    height: int                            # coordinate space
    orientation: str | None
    type: str
    icon_jpeg: bytes
    preview_jpeg: bytes
    detections: list[Detection] = field(default_factory=list)


# ---------------------------------------------------------------- image io

def _decode(path: Path):
    """Decode to a BGR uint8 ndarray — always the **displayed** image,
    EXIF orientation applied (§4.29):

      RAW → rawpy JPEG thumbnail, else postprocess(half_size); *any*
              ``rawpy.LibRawError`` from the thumbnail step (missing AND
              unsupported/bitmap thumbs — merged Pano/HDR DNGs raise
              ``LibRawUnsupportedThumbnailError``) falls through to the
              full decode instead of failing the file;
      other → cv2 → Pillow (OpenCV's TIFF blind spots: crashes on TIFFs
              carrying an EXIF Orientation tag, refuses 32-bit samples)
              → tifffile (TIFFs Pillow cannot identify, e.g. float32).

    Raises ValueError only when *no* decoder can read the file.
    """
    import cv2
    if path.suffix.lower() in RAW_SUFFIXES:
        import rawpy
        with rawpy.imread(str(path)) as raw:
            try:
                thumb = raw.extract_thumb()
                if thumb.format == rawpy.ThumbFormat.JPEG:
                    img = cv2.imdecode(np.frombuffer(thumb.data, np.uint8),
                                       cv2.IMREAD_COLOR)
                    if img is not None:
                        return img
            except rawpy.LibRawError:
                pass            # missing/unsupported thumb → full decode
            rgb = raw.postprocess(half_size=True, use_camera_wb=True)
        return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    img = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if img is not None:
        return img
    for fallback in (_decode_pillow, _decode_tifffile):
        img = fallback(path)
        if img is not None:
            return img
    raise ValueError(f"cannot decode {path}")


def _decode_pillow(path: Path):
    """Pillow fallback: reads what OpenCV refuses — TIFFs with an EXIF
    Orientation tag (cv2 dies with 'original_ptr == real_mat.data'), 32-bit
    and other exotic TIFFs. exif_transpose keeps the decode space identical
    to cv2's default (orientation applied)."""
    try:
        from PIL import Image, ImageOps
        with Image.open(path) as im:
            transposed = ImageOps.exif_transpose(im)
            if transposed is not None:      # older Pillow: None without EXIF
                im = transposed
            if im.mode != "RGB":
                im = im.convert("RGB")
            return np.ascontiguousarray(np.asarray(im)[:, :, ::-1])   # RGB → BGR
    except Exception:
        return None


def _decode_tifffile(path: Path):
    """tifffile last resort: TIFFs neither cv2 nor Pillow can read —
    32-bit float exports of raw development above all. Samples are
    normalised to uint8 and the TIFF Orientation tag applied, so the decode
    space matches every other branch."""
    if path.suffix.lower() not in TIFF_SUFFIXES:
        return None
    try:
        import tifffile
        with tifffile.TiffFile(path) as tf:
            page = tf.pages[0]
            arr = page.asarray()
            tag = page.tags.get("Orientation")
            orientation = int(tag.value) if tag is not None else 1
    except Exception:
        return None
    if arr.ndim == 2:
        arr = arr[:, :, None]
    if arr.shape[-1] == 1:
        arr = np.repeat(arr, 3, axis=-1)
    img = _apply_orientation(_to_uint8(arr[..., :3]), orientation)
    return np.ascontiguousarray(img[:, :, ::-1])                 # RGB → BGR


# EXIF orientation 2..8 → displayed pixels; 1 / unknown = identity. Same
# mapping as Pillow's ImageOps.exif_transpose (1 none, 2 flip-LR, 3 rot180,
# 4 flip-UD, 5 transpose, 6 rot90 CW, 7 transverse, 8 rot90 CCW).
def _apply_orientation(img: np.ndarray, orientation: int) -> np.ndarray:
    if orientation == 2:
        return img[:, ::-1]
    if orientation == 3:
        return img[::-1, ::-1]
    if orientation == 4:
        return img[::-1, :]
    if orientation == 5:
        return img.transpose(1, 0, 2)
    if orientation == 6:
        return np.rot90(img, -1)                # 90° clockwise
    if orientation == 7:
        return img.transpose(1, 0, 2)[::-1, ::-1]
    if orientation == 8:
        return np.rot90(img, 1)                 # 90° counter-clockwise
    return img


def _to_uint8(arr: np.ndarray) -> np.ndarray:
    """Normalise decoded samples to uint8 (§4.29): uint8 passes
    through; integers scale over their dtype range (uint16 ⇒ ÷257); floats
    with max ≤ 1.5 are 0..1 *linear* and get gamma-encoded to sRGB (so face
    detection sees JPEG-like tones for float TIFF exports), ≤ 255 stay as
    they are, larger values are treated as 16-bit. NaN/inf ⇒ 0/255."""
    if arr.dtype == np.uint8:
        return arr
    if np.issubdtype(arr.dtype, np.integer):
        hi = float(np.iinfo(arr.dtype).max) or 1.0
        a = np.clip(arr, 0, None).astype(np.float32)
        return np.clip(a * (255.0 / hi) + 0.5, 0, 255).astype(np.uint8)
    a = np.nan_to_num(arr.astype(np.float32, copy=False),
                      nan=0.0, posinf=3.0e38, neginf=-3.0e38)
    peak = float(a.max()) if a.size else 0.0
    if peak <= 1.5:                             # 0..1 linear → sRGB encode
        a = np.clip(a, 0.0, 1.0)
        a = np.where(a <= 0.0031308, a * 12.92,
                     1.055 * np.power(a, 1.0 / 2.4) - 0.055)
        a = a * 255.0
    elif peak <= 255.5:                         # already 8-bit-range
        a = np.clip(a, 0.0, 255.0)
    else:                                       # 16-bit range
        a = np.clip(a, 0.0, 65535.0) * (255.0 / 65535.0)
    return (a + 0.5).astype(np.uint8)


def _resize_jpeg(img, long_edge: int, quality: int = 88) -> bytes:
    import cv2
    h, w = img.shape[:2]
    scale = long_edge / max(h, w)
    if scale < 1.0:
        img = cv2.resize(img, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality])
    # an explicit raise — asserts vanish under `python -O`
    # and would fail later as an opaque AttributeError on `buf.tobytes()`
    if not ok:
        raise ValueError("cv2.imencode(.jpg) failed")
    return buf.tobytes()


# ---------------------------------------------------------------- detection

class Detector:
    """insightface FaceAnalysis, loaded once.

    **CPU by default**; MIGraphX only behind --gpu: its compute
    hangs wedged the amdgpu and took the GNOME session down (2026-10-21),
    so the unsafe path must be requested explicitly."""

    def __init__(self, gpu: bool = False, det_threshold: float = DET_THRESHOLD_DEFAULT):
        # #458 — a detector result is a face only at/above this confidence.
        # Kept on the detector so both fresh import and re-import (same
        # Detector instance) enforce it before embedding/crop/storage.
        self.det_threshold = det_threshold
        from insightface.app import FaceAnalysis
        if gpu:
            # mirror activate.custom: direct bin/python calls don't inherit
            # the cache path, and MIGraphX fails hard when it is empty
            # (sessions are created lazily at first detect, so set it up-front)
            cache = os.environ.setdefault("ORT_MIGRAPHX_MODEL_CACHE_PATH",
                                          str(Path.home() / ".cache" / "migraphx"))
            Path(cache).mkdir(parents=True, exist_ok=True)
            try:
                self.app = FaceAnalysis(name="buffalo_l",
                                        providers=["MIGraphXExecutionProvider", "CPUExecutionProvider"])
                self.app.prepare(ctx_id=0, det_size=(640, 640))
                # sessions are created lazily on first detect — probe now so a
                # provider failure surfaces here, where we can fall back
                self.app.get(np.zeros((640, 640, 3), dtype=np.uint8))
                return
            except Exception as exc:               # GPU when it works, CPU otherwise
                print(f"MIGraphX unavailable ({exc}); falling back to CPU", file=sys.stderr)
        self.app = FaceAnalysis(name="buffalo_l", providers=["CPUExecutionProvider"])
        self.app.prepare(ctx_id=-1, det_size=(640, 640))

    def detect(self, img_bgr) -> list[Detection]:
        faces = self.app.get(img_bgr)
        out = []
        for f in faces:
            # #458 detection-side gate: a low-confidence insightface result
            # is not a face — discard before embedding/crop/matching/storage.
            # NaN fails the >= test (a corrupt score cannot sneak through).
            score = float(f.det_score)
            if not score >= self.det_threshold:
                continue
            x1, y1, x2, y2 = np.clip(np.round(f.bbox).astype(int), 0, [10**9, 10**9,
                                                                      img_bgr.shape[1], img_bgr.shape[0]])
            x, y, w, h = int(x1), int(y1), int(x2 - x1), int(y2 - y1)
            if w <= 0 or h <= 0:
                continue
            emb = np.asarray(f.normed_embedding, dtype=np.float32)
            crop = img_bgr[y:y + h, x:x + w]
            out.append(Detection(box=(x, y, w, h),
                                 det_score=score,
                                 embedding=emb,
                                 crop_jpeg=_resize_jpeg(crop, FACE_CROP_LONG_EDGE)))
        return out


# ---------------------------------------------------------------- association

def cosine(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.dot(a, b))             # vectors are L2-normalised


@dataclass
class PersonStub:
    person_id: int
    name: str
    is_known: bool                          # False = UnknownN (created by imports)
    vectors: list[np.ndarray] = field(default_factory=list)
    description: str = ""                   # appearance group of these vectors (§4.12)


def load_known_corpus(con: sqlite3.Connection,
                      refcrop_n: int = REFCROP_N_DEFAULT,
                      ui: "cli_console.Console | None" = None) -> list[PersonStub]:
    """Confirmed-face vectors keyed per (person, appearance group) — the
    matching corpus (design 3.8, OQ-3; §4.12). The groups *partition* the
    person's pooled vectors, so the winning person and match/no-match are
    unchanged; what changes is that the winning stub carries its
    description for inheritance at insert time. The group key is the
    canonical `description_key` (writer-maintained `COALESCE(description,'')`),
    so a legacy divergence cannot split a group (#442).

    #456 — the top-`refcrop_n` gate: only the `refcrop_n` most clearly
    detected faces per group teach, ranked by the detection confidence
    (ties on id) — the same criterion as `recompute_refcrops` and the
    §4.9 reference sets. Poorly defined faces never teach."""
    rows = con.execute("""
        SELECT f.person_id, p.name, e.vector, COALESCE(f.description_key, ''),
               f.confidence
          FROM faces f
          JOIN persons p ON p.id = f.person_id
          JOIN face_embeddings e ON e.face_id = f.id AND e.model = ?
         WHERE f.link_status = 'confirmed' AND p.name NOT LIKE 'Unknown%'
           AND f.state != 'discarded' -- §4.58: garbage never teaches
         ORDER BY f.confidence DESC, f.id
    """, (MODEL_TAG,)).fetchall()
    groups: dict[tuple[int, str], PersonStub] = {}
    kept: dict[tuple[int, str], int] = {}
    for pid, name, vec, desc, _conf in rows:
        if ui is not None:
            ui.tick_beat()   # heartbeat: corpus faces (#546)
        n = kept.get((pid, desc), 0)
        if n >= refcrop_n:
            continue  # #456 gate: the rest of the group never teaches
        kept[(pid, desc)] = n + 1
        stub = groups.setdefault((pid, desc), PersonStub(pid, name, True, description=desc))
        stub.vectors.append(_vec(vec))
    return list(groups.values())


def _vec(blob: bytes) -> np.ndarray:
    return np.frombuffer(blob, dtype=np.float32)


def load_unknown_corpus(con: sqlite3.Connection,
                        refcrop_n: int = REFCROP_N_DEFAULT,
                        ui: "cli_console.Console | None" = None) -> list[PersonStub]:
    """Existing UnknownN vectors, keyed per (person, appearance group) (§4.12)
    new faces may match them. #456 — the same top-`refcrop_n`
    detection-confidence gate as the known corpus."""
    rows = con.execute("""
        SELECT f.person_id, p.name, e.vector, COALESCE(f.description, ''),
               f.confidence
          FROM faces f
          JOIN persons p ON p.id = f.person_id
          JOIN face_embeddings e ON e.face_id = f.id AND e.model = ?
         WHERE p.name LIKE 'Unknown%' AND f.link_status != 'rejected'
           AND f.state != 'discarded' -- §4.58: explicit, not just implied by rejected
         ORDER BY f.confidence DESC, f.id
    """, (MODEL_TAG,)).fetchall()
    groups: dict[tuple[int, str], PersonStub] = {}
    kept: dict[tuple[int, str], int] = {}
    for pid, name, vec, desc, _conf in rows:
        if ui is not None:
            ui.tick_beat()   # heartbeat: corpus faces (#546)
        n = kept.get((pid, desc), 0)
        if n >= refcrop_n:
            continue  # #456 gate: the rest of the group never teaches
        kept[(pid, desc)] = n + 1
        stub = groups.setdefault((pid, desc), PersonStub(pid, name, False, description=desc))
        stub.vectors.append(_vec(vec))
    return list(groups.values())


def load_unknown_numbering_names(con: sqlite3.Connection) -> list[str]:
    """Every person name that owns an `UnknownN` number: all `Unknown%`
    names — including faceless and rejected-only persons, which the *matching*
    corpus above deliberately excludes. Numbers must never be reused."""
    return [r[0] for r in con.execute("SELECT name FROM persons WHERE name LIKE 'Unknown%'")]


def associate(detections: list[Detection], corpus: list[PersonStub],
              unknowns: list[PersonStub], threshold: float,
              existing_names: Iterable[str] = ()) -> list[tuple[Detection, PersonStub]]:
    """Match each face to a person: known corpus first, then UnknownN clusters.

    Faces with no match above threshold are clustered among themselves
    (single-linkage greedy); each new cluster becomes a fresh UnknownN,
    numbered over `existing_names` + every UnknownN seen this run.
    Returns (detection, person) pairs in input order.
    """
    assignments: dict[int, PersonStub] = {}

    # 1. known persons first (highest det_score wins ties)
    for idx in sorted(range(len(detections)), key=lambda i: -detections[i].det_score):
        best_sim, best_person = -1.0, None
        for person in corpus + unknowns:
            for v in person.vectors:
                sim = cosine(detections[idx].embedding, v)
                if sim > best_sim:
                    best_sim, best_person = sim, person
        if best_person is not None and best_sim >= threshold:
            assignments[idx] = best_person

    # 2. cluster the rest among themselves; each cluster = new UnknownN
    pending = [i for i in range(len(detections)) if i not in assignments]
    clusters: list[list[int]] = []
    for i in pending:
        joined = False
        for cluster in clusters:
            if any(cosine(detections[i].embedding, detections[j].embedding) >= threshold
                   for j in cluster):
                cluster.append(i)
                joined = True
                break
        if not joined:
            clusters.append([i])

    # every existing UnknownN owns its number — faceless/rejected-only included
    #; clusters created earlier in this run rejoin via `unknowns`
    next_n = _next_unknown_number_for([*existing_names, *(u.name for u in unknowns)])
    for cluster in clusters:
        person = PersonStub(0, f"Unknown{next_n}", False)
        next_n += 1
        for i in cluster:
            assignments[i] = person
            person.vectors.append(detections[i].embedding)   # later faces may join this UnknownN

    return [(detections[i], assignments[i]) for i in range(len(detections))]


# Only this exact form carries a number; any other `Unknown…` name is ignored by
# numbering so it can neither skew the sequence nor abort a run
_UNKNOWN_NUM = re.compile(r"^Unknown(\d+)$")


def _next_unknown_number_for(names: Iterable[str]) -> int:
    """Next free UnknownN over raw person names. The caller supplies *every*
    existing `UnknownN` name; non-numeric `Unknown…` names are skipped
    instead of raising."""
    nums = [int(m.group(1)) for n in names if (m := _UNKNOWN_NUM.match(n))]
    return max(nums, default=0) + 1


# ---------------------------------------------------------------- storage

# the streamed BLAKE3 identity lives in dbutil (ONE copy); the
# alias keeps the module-level patch target for the tests.
blake3_hex = dbutil.blake3_hex


def ensure_person(con: sqlite3.Connection, stub: PersonStub, unknowns: list[PersonStub]) -> int:
    """Return the matched person's id, or insert a brand-new UnknownN for a
    fresh cluster. minting is collision-free, so a fresh cluster is NEVER
    reused/linked by name — `persons.name` UNIQUE is the backstop.
    (gui-design §4.35): a fresh cluster is seeded with the status seat
    `New` — every person carries ≥1 group row from birth; filing it into a
    real group is the *user's* act (and replaces the seat)."""
    if stub.person_id:
        return stub.person_id
    cur = con.execute("INSERT INTO persons(name, state, created_at) VALUES (?, 'created', datetime('now'))",
                      (stub.name,))
    stub.person_id = cur.lastrowid
    con.execute("INSERT INTO person_groups(person_id, path) VALUES (?, 'New')",
                (stub.person_id,))
    unknowns.append(stub)
    return stub.person_id


def assign_seq(con: sqlite3.Connection, person_id: int, description: str = "") -> int:
    """Next seq for one (person, description) group — derived face name part
    (design 5, §4.12): MAX-based and scoped to the appearance group.
    Keyed on description_key (schema) so the composite
    (person_id, description_key, seq) index serves the MAX."""
    row = con.execute(
        "SELECT COALESCE(MAX(seq), 0) FROM faces WHERE person_id = ? AND description_key = ?",
        (person_id, description)).fetchone()
    return row[0] + 1


def store_image(con: sqlite3.Connection, plan: ImportPlan, pairs, unknowns, import_id: int,
                now: str) -> None:
    cur = con.execute("""
        INSERT INTO images(content_hash, width, height, primary_path, state, orientation, type,
                           thumbnail, preview, first_import_id, last_import_id, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    """, (plan.content_hash, plan.width, plan.height, plan.path, plan.state, plan.orientation, plan.type,
          plan.icon_jpeg, plan.preview_jpeg, import_id, import_id, now))
    image_id = cur.lastrowid
    con.execute("INSERT OR IGNORE INTO image_paths(image_id, path) VALUES (?, ?)", (image_id, plan.path))
    store_faces(con, image_id, pairs, unknowns, import_id, now)


def store_faces(con: sqlite3.Connection, image_id: int, pairs, unknowns, import_id: int,
                now: str) -> None:
    """Insert the face rows + embeddings for one image, then re-seat the
    touched persons (the provisional face half of the group invariant,
    §4.35). Shared by the fresh-import path and the re-import path."""
    for det, stub in pairs:
        person_id = ensure_person(con, stub, unknowns)
        # §4.12: inherit the winning appearance group; seq & label follow it
        desc = stub.description or None
        seq = assign_seq(con, person_id, stub.description)
        name = f"{stub.name}-{desc}-{seq}" if desc else f"{stub.name}-{seq}"
        cur = con.execute("""
            INSERT INTO faces(image_id, x, y, w, h, person_id, provisional_person_id,
                              link_status, state, origin,
                              description, name, seq, confidence, preview, detected_in_import_id, created_at,
                              description_key)
            VALUES (?,?,?,?,?,?,?, 'provisional', 'detected', 'insightface', ?,?,?,?,?,?, ?, ?)
        """, (image_id, *det.box, person_id, person_id, desc, name, seq, det.det_score,
               det.crop_jpeg, import_id, now, desc or ""))  # description_key mirrors description
        con.execute("INSERT INTO face_embeddings(face_id, model, dim, vector, created_at) "
                    "VALUES (?,?,?,?,?)",
                    (cur.lastrowid, MODEL_TAG, det.embedding.size,
                     det.embedding.astype("<f4").tobytes(), now))
    # / gui-design §4.35: provisional faces landed on these persons —
    # a seated person (no user-given group) re-seats to `New`; a filed
    # person's rows are never touched (a reject-bin seat can't be
    # in play: the `RejectedN` family is never an import target).
    # the ONE re-seat implementation (dbutil — was a divergent
    # bulk UPDATE copy here)
    dbutil.reseat_persons(con, {ensure_person(con, stub, unknowns) for _, stub in pairs})


# ---------------------------------------------------------------- re-import (gui-design §4.47)

@dataclass
class ExistingFace:
    """One face crop already in the database (stable ORDER BY id)."""
    id: int
    box: tuple[int, int, int, int]
    person_id: int | None
    link_status: str
    state: str
    description_key: str


def load_existing_faces(con: sqlite3.Connection, image_id: int) -> list[ExistingFace]:
    """The image's existing face crops, in stable order."""
    rows = con.execute(
        "SELECT id, x, y, w, h, person_id, link_status, state, description_key"
        "  FROM faces WHERE image_id = ? ORDER BY id", (image_id,)).fetchall()
    return [ExistingFace(id=r[0], box=(r[1], r[2], r[3], r[4]), person_id=r[5],
                         link_status=r[6], state=r[7], description_key=r[8]) for r in rows]


def iou(a: tuple[int, int, int, int], b: tuple[int, int, int, int]) -> float:
    """IoU = |A∩B|/|A∪B| of two (x, y, w, h) boxes — the §9.3 matching
    rule, re-used for the crop match."""
    ax1, ay1, ax2, ay2 = a[0], a[1], a[0] + a[2], a[1] + a[3]
    bx1, by1, bx2, by2 = b[0], b[1], b[0] + b[2], b[1] + b[3]
    inter = (max(0, min(ax2, bx2) - max(ax1, bx1))
             * max(0, min(ay2, by2) - max(ay1, by1)))
    if inter == 0:
        return 0.0
    return inter / (a[2] * a[3] + b[2] * b[3] - inter)


def match_detections(detections: list[Detection],
                     existing: list[tuple[int, int, int, int]],
                     min_overlap: float) -> list[int | None]:
    """1:1 greedy best-IoU assignment of new detections to the image's
    existing face crops: every (detection, crop) pair with
    IoU ≥ min_overlap is considered best-first (ties: lower detection,
    then lower crop) and each side is used once. Returns, per detection,
    the index into *existing* or None."""
    scored: list[tuple[float, int, int]] = []
    for di, det in enumerate(detections):
        for ei, box in enumerate(existing):
            v = iou(det.box, box)
            if v >= min_overlap:
                scored.append((v, di, ei))
    scored.sort(key=lambda t: (-t[0], t[1], t[2]))
    used_det: set[int] = set()
    used_box: set[int] = set()
    out: list[int | None] = [None] * len(detections)
    for v, di, ei in scored:
        if di in used_det or ei in used_box:
            continue
        out[di] = ei
        used_det.add(di)
        used_box.add(ei)
    return out


def repair_stale_primaries(con: sqlite3.Connection, person_ids: set[int]) -> None:
    """After faces moved between persons, a source person's primary may
    point at a face that does not belong to it. Recompute such a
    primary with the machine rule (the same statement
    assign_missing_primaries uses; no eligible face → NULL) and clear
    the pinned flag — the user's pick moved with the face (§4.47).
    One statement for the whole person set."""
    # a None owner (unowned face) must not suppress repair for the
    # real source persons — filter it out instead of bailing (#509)
    pids = [p for p in person_ids if p is not None]
    if not pids:
        return
    marks = ",".join("?" * len(pids))
    con.execute(f"""
        UPDATE persons SET primary_face_id = (
            SELECT f.id FROM faces f
             WHERE f.person_id = persons.id AND f.state != 'discarded'
               AND f.link_status != 'rejected'
             ORDER BY f.confidence DESC, f.id LIMIT 1),
             primary_pinned = 0
         WHERE id IN ({marks})
           AND primary_face_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM faces f
                            WHERE f.id = persons.primary_face_id
                              AND f.person_id = persons.id)
    """, tuple(pids))


def reimport_image(con: sqlite3.Connection, image_id: int, detections: list[Detection],
                   corpus: list[PersonStub], unknowns: list[PersonStub], threshold: float,
                   numbering_names: list[str], min_overlap: float,
                   import_id: int, now: str, dry_run: bool) -> dict[str, int]:
    """ / gui-design §4.47: rework ONE existing image.

    The detections are IoU-matched 1:1 against the image's existing face
    crops. Unmatched detections take the fresh-detection path (new face
    rows, `detected_in_import_id` = this run). A matched
    provisional/rejected face is re-matched through the same association
    on its STORED embedding — it takes the winning person at
    `link_status='provisional'` (a rejected face re-links even to the
    person it already carries: the re-scan is the user's deliberate
    rework), or joins an existing/new UnknownN cluster;
    re-linking rewrites person_id/seq/name AND description — the face
    takes the winning group's description (#441, §4.12 inheritance) —
    and keeps the face's box, preview and confidence. A face re-matching
    the same person AND the same appearance group is a no-op (no seq
    churn). confirmed and
    discarded faces are untouched — discarded ones still consume their
    re-detection, so they are never duplicated. Orphaned crops stay as
    they are (never auto-deleted). Writes are skipped when *dry_run* (a
    fresh UnknownN, still person_id 0, counts as a change). Returns the
    per-image counts {kept, relinked, new, orphaned}.
    """
    faces = load_existing_faces(con, image_id)
    matches = match_detections(detections, [f.box for f in faces], min_overlap)
    counts = {"kept": 0, "relinked": 0, "new": 0, "orphaned": 0}

    # 1. matched provisional/rejected faces → re-match on the stored embedding
    det_to_face = {di: ei for di, ei in enumerate(matches) if ei is not None}
    matched_faces: set[int] = set(det_to_face.values())
    # (N5): the embeddings preload in ONE batched query (the old
    # loop ran one SELECT per re-link candidate); the kept semantics
    # stay per-face in the loop below (confirmed/discarded consume their
    # re-detection, a missing vector leaves the face as-is)
    preload_ids = [
        faces[ei].id for ei in sorted(det_to_face.values())
        if faces[ei].link_status != "confirmed" and faces[ei].state != "discarded"
    ]
    embeddings: dict[int, np.ndarray] = {}
    if preload_ids:
        marks = ",".join("?" * len(preload_ids))
        for fid, blob in con.execute(
                f"SELECT face_id, vector FROM face_embeddings"
                f" WHERE model = ? AND face_id IN ({marks})",
                (MODEL_TAG, *preload_ids)).fetchall():
            embeddings[fid] = _vec(blob)
    pending: list[tuple[ExistingFace, np.ndarray]] = []
    for ei in sorted(det_to_face.values()):
        f = faces[ei]
        if f.link_status == "confirmed" or f.state == "discarded":
            counts["kept"] += 1
            continue
        emb = embeddings.get(f.id)
        if emb is None:           # e.g. a face without a vector — left as-is
            counts["kept"] += 1
            continue
        pending.append((f, emb))
    for ei, f in enumerate(faces):
        if ei not in matched_faces:
            counts["orphaned"] += 1

    relinked_pids: set[int] = set()
    source_pids: set[int | None] = set()
    if pending:
        stubs = [Detection(box=f.box, det_score=0.0, embedding=emb) for f, emb in pending]
        pairs = associate(stubs, corpus, unknowns, threshold, numbering_names)
        for (f, _), (_, stub) in zip(pending, pairs):
            if dry_run:
                new_pid = stub.person_id or -1   # a fresh UnknownN would be minted
                if new_pid == f.person_id and (stub.description or "") == (f.description_key or ""):
                    counts["kept"] += 1
                    continue
                counts["relinked"] += 1
                continue
            new_pid = ensure_person(con, stub, unknowns)
            win_desc = stub.description or ""
            if new_pid == f.person_id and win_desc == (f.description_key or ""):
                counts["kept"] += 1      # same person AND group: no seq churn
                continue
            counts["relinked"] += 1
            # #441: the re-linked face takes the winning group's
            # description (§4.12 inheritance) — only provisional/rejected
            # faces reach here, so an accepted face is never touched.
            desc = stub.description or None
            seq = assign_seq(con, new_pid, win_desc)
            name = f"{stub.name}-{win_desc}-{seq}" if win_desc else f"{stub.name}-{seq}"
            con.execute(
                "UPDATE faces SET person_id = ?, link_status = 'provisional', "
                "seq = ?, name = ?, description = ?, description_key = ? WHERE id = ?",
                (new_pid, seq, name, desc, win_desc, f.id))
            relinked_pids.add(new_pid)
            source_pids.add(f.person_id)
        if relinked_pids:
            # destinations gain provisional faces, sources lose them —
            # both sides re-derive their seat (#509)
            dbutil.reseat_persons(con, relinked_pids | source_pids)
            repair_stale_primaries(con, source_pids)

    # 2. unmatched detections → fresh-detection path (new face rows)
    new_dets = [detections[di] for di in range(len(detections)) if matches[di] is None]
    if new_dets:
        pairs = associate(new_dets, corpus, unknowns, threshold, numbering_names)
        if not dry_run:
            store_faces(con, image_id, pairs, unknowns, import_id, now)
            # a no-face image that now has faces flips state (§4.47)
            con.execute("UPDATE images SET state = 'scanned' WHERE id = ? AND state = 'no-face'",
                        (image_id,))
        counts["new"] += len(new_dets)
    return counts


# ---------------------------------------------------------------- main

def plan_image(path: Path, detector: Detector | None) -> ImportPlan:
    """Build the import plan for one file. State: 'scanned' when faces were
    found, 'no-face' otherwise (kept by bulk imports until a face exists,
    req §3.3 / issue)."""
    img = _decode(path)
    hash_ = blake3_hex(path)
    orientation = "landscape" if img.shape[1] >= img.shape[0] else "portrait"
    plan = ImportPlan(content_hash=hash_, path=str(path), state="scanned",
                      width=int(img.shape[1]), height=int(img.shape[0]),
                      orientation=orientation,
                      type="raw" if path.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"} else "processed",
                      icon_jpeg=_resize_jpeg(img, ICON_LONG_EDGE),
                      preview_jpeg=_resize_jpeg(img, PREVIEW_LONG_EDGE))
    if detector is not None:
        plan.detections = detector.detect(img)
    if not plan.detections:
        plan.state = "no-face"
    return plan


def assign_missing_primaries(con: sqlite3.Connection) -> None:
    """Set the machine-initial primary face for every person lacking one
    (req §3.2.2: the highest-confidence non-discarded, non-rejected face;
    user picks are pinned and never overwritten). Idempotent — also
    backfills persons imported before this pass existed (issue)."""
    con.execute("""
        UPDATE persons SET primary_face_id = (
            SELECT f.id FROM faces f
             WHERE f.person_id = persons.id AND f.state != 'discarded'
               AND f.link_status != 'rejected'
             ORDER BY f.confidence DESC, f.id LIMIT 1)
        WHERE primary_face_id IS NULL
          AND EXISTS (SELECT 1 FROM faces f
                       WHERE f.person_id = persons.id AND f.state != 'discarded'
                         AND f.link_status != 'rejected')
    """)


def build_parser() -> argparse.ArgumentParser:
    """Flag contract of one run — extracted from main() so the
    defaults and refusals are unit-testable without a database or a model."""
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("roll_dir", type=Path, nargs="?",
                    help="roll directory to import (optional with --create-db)")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--all", action="store_true",
                    help="import every image, faceless ones with state no-face (issue #1)")
    ap.add_argument("--gpu", action="store_true",
                    help="opt in to the MIGraphX GPU provider (CPU is the default, #91)")
    ap.add_argument("--cpu", action="store_true",
                    help="deprecated no-op: CPU is the default now (#91)")
    ap.add_argument("--threshold", type=float, default=THRESHOLD_DEFAULT)
    ap.add_argument("--det-threshold", type=float, default=DET_THRESHOLD_DEFAULT,
                    help="minimum insightface detection confidence before a result counts "
                         "as a face (#458; default 0.51, the det_threshold setting)")
    ap.add_argument("--refcrop-n", type=int, default=REFCROP_N_DEFAULT,
                    help="only the top N clearly-detected faces per (person, description) "
                         "group teach (#456; default 5, the refcrop_n setting)")
    ap.add_argument("--recursive", action="store_true")
    ap.add_argument("--reimport", action="store_true",
                    help="rework images already in the database: re-detect, IoU-match "
                         "against existing crops, re-link provisional/rejected faces "
                         "(gui-design §4.47, #277)")
    ap.add_argument("--min-overlap", type=float, default=0.50,
                    help="minimum IoU for matching new detections to existing crops "
                         "(--reimport; default 0.50, the §9.3 rule)")
    ap.add_argument("--create-db", action="store_true",
                    help="create the database named in .env from database/schema.sql; "
                         "refuses an existing non-empty database (#90)")
    cli_console.add_quiet_arg(ap)
    return ap


def validate_args(ap: argparse.ArgumentParser, args: argparse.Namespace) -> None:
    """Combinations refused before anything runs."""
    if args.create_db and args.dry_run:
        ap.error("--create-db cannot be combined with --dry-run (creation is a write)")
    if args.roll_dir is None and not args.create_db:
        ap.error("roll_dir is required unless --create-db is given")
    if not math.isfinite(args.threshold) or not 0.0 <= args.threshold <= 1.0:
        ap.error("--threshold must be in [0, 1] (#510)")
    if not 0 < args.min_overlap <= 1:
        ap.error("--min-overlap must be in (0, 1]")
    if not math.isfinite(args.det_threshold) or not 0 <= args.det_threshold <= 1:
        ap.error("--det-threshold must be in [0, 1]")
    if args.refcrop_n < 1:
        ap.error("--refcrop-n must be >= 1 (a smaller gate would match against nothing)")


def roll_dir_problem(roll_dir: Path) -> str | None:
    """The up-front roll-dir gate: a nonexistent directory gets its
    own message instead of folding into the misleading post-scan 'no image
    files found' summary. None = fine to scan."""
    if not roll_dir.is_dir():
        return f"roll directory not found: {roll_dir}"
    return None


def main(argv: list[str] | None = None) -> int:
    ap = build_parser()
    args = ap.parse_args(argv)
    validate_args(ap, args)

    ui = cli_console.Console(quiet=args.quiet)

    env = dbutil.resolve_env(PROJECT_ROOT)   # .env wins, else the user whotrc
    db_path = PROJECT_ROOT / env.get("FACES_DB", "data/faces.db")

    if args.dry_run:
        mode = "DRY RUN — no writes"
    elif args.create_db:
        mode = "create database" + (" + import" if args.roll_dir else "")
    else:
        mode = "import"
    ui.header(f"WhoT import_roll — {mode}",
               f"roll dir  : {args.roll_dir or '(none — create only)'}",
               f"recursive : {'yes' if args.recursive else 'no'}",
               f"threshold : {args.threshold}  (model {MODEL_TAG}; match similarity)",
               f"det-threshold : {args.det_threshold}  (#458 detection-confidence gate)",
               f"refcrop-n : {args.refcrop_n}  (#456 top-N teaching gate)",
               f"provider  : {'gpu (MIGraphX, --gpu)' if args.gpu else 'cpu (default, --gpu to opt in)'}",
               f"reimport  : {'yes (min-overlap ' + str(args.min_overlap) + ')' if args.reimport else 'no'}",
               f"database  : {db_path}")

    # --- database first: never create one implicitly, never misreport a
    # missing file as a schema mismatch
    if args.create_db and not create_database(db_path, ui):
        return 1
    if args.roll_dir is None:                # --create-db alone: done here
        return 0
    missing = missing_db_message(db_path)
    if missing:
        ui.error(missing)
        ui.summary(f"no database at {db_path} — nothing imported")
        return 1

    inject_insightface_venv(env)            # must precede Detector creation

    # non-recursive by default; --recursive walks subdirectories (design §3.1)
    problem = roll_dir_problem(args.roll_dir)
    if problem:
        ui.error(problem)
        return 1
    ui.status(f"scanning {args.roll_dir} ...")
    walk = args.roll_dir.rglob("*") if args.recursive else args.roll_dir.glob("*")
    files = sorted(p for p in walk
                   if p.is_file() and p.suffix.lower() in IMAGE_SUFFIXES)
    if not files:
        ui.summary(f"no image files in {args.roll_dir}")
        return 1
    ui.status(f"found {len(files)} image file(s)")

    con = sqlite3.connect(db_path)
    con.execute("PRAGMA foreign_keys = ON")
    check_schema(con, db_path)   # refuse a mismatched schema up-front
    ui.status(f"loading face model {MODEL_TAG} (first run may take a moment)...")
    ui.start_beat("loading face model")
    detector = Detector(gpu=args.gpu, det_threshold=args.det_threshold)   # dry-run still detects; it only suppresses writes
    ui.stop_beat()
    ui.status("face model ready")
    ui.status("loading match corpus from database...")
    ui.start_beat("loading match corpus", count_unit="face")
    unknowns = load_unknown_corpus(con, args.refcrop_n, ui=ui)   # existing UnknownN are matchable (design 3.2)
    corpus = load_known_corpus(con, args.refcrop_n, ui=ui)
    # every UnknownN name owns its number, incl. faceless/rejected-only
    numbering_names = load_unknown_numbering_names(con)
    ui.stop_beat()
    ui.status(f"corpus ready: {len(corpus)} known group(s), {len(unknowns)} unknown group(s)")

    # UTC, same convention as persons (datetime('now')) — one clock,
    # one format, for the whole import
    import_id, now = None, time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime())
    if not args.dry_run:
        cur = con.execute("INSERT INTO imports(path, started_at) VALUES (?, ?)",
                          (str(args.roll_dir), now))
        import_id = cur.lastrowid
        con.commit()               # record the run up-front, even if it adds nothing
        ui.status(f"import run #{import_id} started at {now} UTC")

    failures: list[tuple[Path, str]] = []
    n_new = n_existing = n_noface = n_faces = 0
    n_reworked = 0
    re_counts = {"kept": 0, "relinked": 0, "new": 0, "orphaned": 0}
    ui.start_beat("importing", count_unit="image")          # a single slow image must not go silent
    for i, path in enumerate(files, 1):
        n_stub = len(unknowns)     # run-created stubs before this file (dropped on failure)
        ui.set_phase(f"importing [{i}/{len(files)}]")
        # set_phase resets the count — restore it: i-1 files done (#546)
        ui.set_beat_count(i - 1)
        ui.status(f"[{i}/{len(files)}] {path}")
        try:
            hash_ = blake3_hex(path)
            existing = con.execute("SELECT id FROM images WHERE content_hash = ?", (hash_,)).fetchone()
            if existing:
                n_existing += 1
                if not args.reimport:
                    ui.status("  already in database — skipping")
                    if not args.dry_run:      # dry-run must not write
                        con.execute("INSERT OR IGNORE INTO image_paths(image_id, path) VALUES (?, ?)",
                                    (existing[0], str(path)))
                        # rescan touches the image: keep last_import_id truthful
                        con.execute("UPDATE images SET last_import_id = ? WHERE id = ?",
                                    (import_id, existing[0]))
                        con.commit()
                    continue
                # / gui-design §4.47: rework this existing image
                ui.status("  in database — reworking (--reimport)")
                plan = plan_image(path, detector)
                c = reimport_image(con, existing[0], plan.detections, corpus, unknowns,
                                   args.threshold, numbering_names, args.min_overlap,
                                   import_id, now, args.dry_run)
                if not args.dry_run:      # dry-run must not write
                    con.execute("INSERT OR IGNORE INTO image_paths(image_id, path) VALUES (?, ?)",
                                (existing[0], str(path)))
                    # rescan touches the image: keep last_import_id truthful
                    con.execute("UPDATE images SET last_import_id = ? WHERE id = ?",
                                (import_id, existing[0]))
                    con.commit()
                n_reworked += 1
                for k, v in c.items():
                    re_counts[k] += v
                ui.status(f"  reworked: {c['kept']} kept, {c['relinked']} re-linked, "
                          f"{c['new']} new face(s), {c['orphaned']} orphaned")
                continue
            plan = plan_image(path, detector)
            if not plan.detections and not args.all:
                n_noface += 1
                ui.status("  no faces")        # verdict only — path is on
                continue                       # the [i/N] line
            pairs = associate(plan.detections, corpus, unknowns, args.threshold, numbering_names)
            if not args.dry_run:
                store_image(con, plan, pairs, unknowns, import_id, now)
                # per-image transaction: commit each image as soon as it is
                # stored — a later failure or kill keeps the imported prefix
                con.commit()
            n_new += 1
            n_faces += len(plan.detections)
            if plan.detections:
                ui.status(f"  imported: {len(plan.detections)} face(s), "
                          f"{len(set(id(s) for _, s in pairs))} person(s)")
            else:
                ui.status("  imported: no faces (state no-face, bulk)")
        except Exception as exc:
            # isolate the failure to THIS file: discard its partial rows
            # and any person stubs it created, then continue with the batch
            if not args.dry_run:
                con.rollback()
            del unknowns[n_stub:]
            failures.append((path, str(exc)))
            ui.error(f"  FAILED: {exc}")      # path only on the [i/N] line
            # and in the closing failure list
    ui.stop_beat()

    if not args.dry_run:
        assign_missing_primaries(con)   # machine-initial primaries (req 3.2.2, issue)
        con.commit()
    con.close()
    ui.summary("-" * 64,
               f"{'would import' if args.dry_run else 'imported'} {n_new} image(s) "
               f"({n_faces} faces), "
               f"{'reworked' if args.reimport else 'skipped'} {n_existing} existing, "
               f"{n_noface} without faces")
    if args.reimport:
        ui.summary(f"{'would rework' if args.dry_run else 'reworked'} {n_reworked} existing image(s): "
                   f"{re_counts['kept']} face(s) kept, {re_counts['relinked']} re-linked, "
                   f"{re_counts['new']} new, {re_counts['orphaned']} orphaned")
    if failures:
        ui.error(f"failed {len(failures)} file(s) (the rest of the batch was imported):")
        for p, err in failures:
            ui.error(f"  {p}: {err}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
