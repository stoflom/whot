#!/usr/bin/env python3
# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""seed_test_db.py — deterministic test faces.db from the DDL (#526).

The GUI contract suite (test/gui-mock/) and the script tests need a
faces.db whose content is stable and reproducible — not the live
data/faces.db, which mutates during testing and experimentation. This
script GENERATES one from the normative DDL (database/schema.sql,
schema-design §1/§5): building the database from the DDL exercises it
(a broken DDL fails the seed), and the deterministic populator below
writes a fixed fictional corpus on top. The DDL and this script are
maintained together as the source of the test corpus (scripts-design
§12); test/test_seed_test_db.py pins validity, byte-stable
determinism and audit-cleanliness.

Usage:
    python3 scripts/seed_test_db.py [--out PATH] [-q/--quiet]

`--out` defaults to scratch/test-faces.db (gitignored). The output is
byte-stable: fixed ids, fixed timestamps, one seeded RNG, the DDL's
datetime('now') marker overwritten with a fixed updated_at, and the WAL
checkpointed away — two runs produce identical files. data/faces.db is
never read or written.

The corpus is fictional by construction (generated name pools,
/home/tester paths) — like sample/faces.db there is no personal data,
so a --raw dump of the seeded database is shareable. Every face is
owned (no personless debris) and the writer-owned invariants hold, so
scripts/check_consistency.py runs clean (0 FAIL; only the legal
deleted-persons WARN).

stdlib only (+ cli_console and dbutil.SCHEMA_VERSION, §10.7/§10.8).
"""
from __future__ import annotations

import argparse
import hashlib
import math
import random
import sqlite3
import struct
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cli_console  # noqa: E402  — shared console (§10)
import dbutil        # noqa: E402  — the Python SCHEMA_VERSION reference

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SCHEMA_SQL = PROJECT_ROOT / "database" / "schema.sql"
DEFAULT_OUT = PROJECT_ROOT / "scratch" / "test-faces.db"

# Everything time- or luck-dependent is pinned: one fixed clock, one
# seeded RNG, formula-derived blobs/vectors/hashes. Two runs are
# byte-identical (pinned by test/test_seed_test_db.py).
NOW = "2026-06-15T12:00:00"
RNG_SEED = 526                      # the issue number — the seed is the corpus
EMBED_MODEL = "insightface:buffalo_l"
EMBED_DIM = 512                     # schema-design §6 storage side

# Corpus shape (scripts-design §12). Id order matters: checks pick the
# FIRST named person, so the named block precedes the soft-deleted one
# (the live corpus had no deleted persons at all).
N_ROLLS = 60
IMAGES_PER_ROLL = 25
N_IMAGES = N_ROLLS * IMAGES_PER_ROLL            # 1500
# Only 8 Unknown clusters: the Review grid's initial window mounts
# just 12 sections (gridMount GRID_MOUNT_INITIAL) and the New seat
# renders first — with a large Unknown seat, a filed person's section
# is never in the initial window and the face-card picks time out.
N_UNKNOWN = 8                                    # Unknown1..8, ids 1..8
N_BINS = 5                                      # Rejected1..5, ids 9..13
N_NAMED = 833                                   # ids 14..846
N_DELETED = 12                                  # ids 847..858 (last)
N_PERSONS = N_UNKNOWN + N_BINS + N_NAMED + N_DELETED   # 858

# Fictional name pools — generated combinations, no personal data.
FIRST_NAMES = [
    "Asha", "Bram", "Cato", "Dina", "Elio", "Farida", "Gideon", "Hana",
    "Ivo", "Juno", "Kira", "Lev", "Mira", "Nino", "Omar", "Pia",
    "Quinn", "Rasa", "Sven", "Talia", "Uwe", "Vera", "Wout", "Xen",
    "Yara", "Zane", "Bella", "Carlo", "Dora", "Emre", "Fenna", "Gijs",
]
LAST_NAMES = [
    "Bakker", "Visser", "Smit", "Meijer", "Janssen", "Kuipers", "Vos",
    "Willems", "Dirkx", "Prins", "Bernard", "Curvelo", "Dekker", "Everts",
    "Fraaije", "Grote", "Hendriks", "Kool", "Langer", "Nauta", "Ottens",
    "Pollman", "Rietveld", "Schipper", "Toldam", "Ubbink", "Vdagt",
    "Wagenaar", "Zandber", "Aalders", "Beekman", "Cppers",
]
DESCRIPTIONS = ["smiling", "outdoors", "glasses", "beard", "hat", "portrait"]

TOP_BRANCHES = [
    "family", "work", "friends", "travel", "music", "sport",
    "art", "nature", "events", "history", "community", "studio",
]
DEEP_CHAIN_TOP = "deep"                 # a 6-level chain (C77/C80 depth)
WIDE_BRANCH = "wide"                    # one top with WIDE_CHILDREN kids
WIDE_CHILDREN = 30

C23_BRANCH = "family"                   # nested pair + sibling (C23)
C23_CHILD = "family|kids"
C23_SIBLING = "work"


# ---------------------------------------------------------------- primitives

def content_hash(label: str) -> str:
    """The images.content_hash value — a deterministic 64-hex identity.

    The real importer hashes file bytes with BLAKE3; the seed corpus is
    fictional (no files on disk), so the identity is a SHA-256 of a
    fixed label — unique, stable, and CHECK-legal (TEXT UNIQUE)."""
    return hashlib.sha256(label.encode("ascii")).hexdigest()


def tiny_png(w: int, h: int, rgb: tuple[int, int, int]) -> bytes:
    """A minimal solid-colour PNG (stdlib zlib/struct) — the stand-in
    blob for thumbnails/previews. Layout and interaction checks only,
    never pixel checks; capture mode (--with-images) serves them as-is."""
    r, g, b = rgb
    scanline = bytes((r, g, b)) * w
    raw = b"".join(b"\x00" + scanline for _ in range(h))

    def chunk(tag: bytes, data: bytes) -> bytes:
        body = tag + data
        return (struct.pack(">I", len(data)) + body
                + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF))

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))


def embedding(face_id: int) -> bytes:
    """A deterministic L2-normalised float32[EMBED_DIM] vector — the
    storage-side shape of face_embeddings (schema-design §6). Formula
    (not RNG) so the seed stays cheap and stable."""
    vec = [math.sin(face_id * 0.37 + k * 0.91) + 0.3 * math.cos(k * 0.53)
           for k in range(EMBED_DIM)]
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return struct.pack(f"<{EMBED_DIM}f", *(v / norm for v in vec))


# ---------------------------------------------------------------- corpus plan

def image_state(img_id: int) -> str:
    """The images.state mix: ~10% no-face, ~4% imported, the rest scanned."""
    if img_id % 20 in (0, 1):
        return "no-face"
    if img_id % 25 == 3:
        return "imported"
    return "scanned"


def named_idx(pid: int) -> int:
    """0-based index of a named person (ids N_UNKNOWN+N_BINS+1..)."""
    return pid - (N_UNKNOWN + N_BINS) - 1


def named_kind(pid: int) -> str:
    """Filed (all confirmed) / pending (first face provisional) / mixed
    (first two provisional) — the review-flow varieties. The first 100
    named persons are filed (all confirmed): provisional filed faces
    belong to idx >= 100, whose sections sit in the Review grid's
    initial window (see N_UNKNOWN)."""
    idx = named_idx(pid)
    if idx < 100 or idx % 5 in (0, 1, 2):
        return "filed"
    return "pending" if idx % 5 == 3 else "mixed"


def person_kind(pid: int) -> str:
    if pid <= N_UNKNOWN:
        return "unknown"
    if pid <= N_UNKNOWN + N_BINS:
        return "bin"
    if pid <= N_UNKNOWN + N_BINS + N_NAMED:
        return named_kind(pid)
    return "deleted"


def build_names(rng: random.Random) -> list[str]:
    """N_NAMED + N_DELETED unique fictional names (shuffled pool, no
    repeats — the duplicate-names audit stays clean). The first
    N_NAMED go to the named persons; the rest to the deleted ones."""
    pool = [f"{FIRST_NAMES[i % len(FIRST_NAMES)]} "
            f"{LAST_NAMES[(i // len(FIRST_NAMES)) % len(LAST_NAMES)]}"
            for i in range(len(FIRST_NAMES) * len(LAST_NAMES))]
    rng.shuffle(pool)
    return pool[:N_NAMED + N_DELETED]


def owner_sequence() -> list[tuple[int, str, str | None]]:
    """The face plan: (person_id, link_status, description) per face, in
    placement order. Every face is owned — no personless debris (the
    duplicate-seq audit groups personless faces into one bucket and
    fails; the live DB carries 485 such groups as legacy residue)."""
    seq: list[tuple[int, str, str | None]] = []
    # Unknown clusters: 1..5 provisional faces each (>= 1 visible — no
    # stale shell, §4.27).
    for pid in range(1, N_UNKNOWN + 1):
        for _ in range(1 + pid % 5):
            seq.append((pid, "provisional", None))
    # RejectedN bins: 4..6 rejected faces each (on-bin, §4.35).
    for j in range(1, N_BINS + 1):
        for _ in range(4 + j % 3):
            seq.append((N_UNKNOWN + j, "rejected", None))
    # Named persons: 1..5 faces; filed all confirmed, pending/mixed
    # start provisional (the New seat derives, §4.35). ~40% of filed
    # persons carry described faces (appearance groups, §4.6).
    for idx in range(N_NAMED):
        pid = N_UNKNOWN + N_BINS + 1 + idx
        kind = named_kind(pid)
        # described (appearance-group) faces only on idx >= 100:
        # C13's smallest-first candidate walk then picks a unique-
        # substring serial (>= 101) whose name filter mounts one row
        described = kind == "filed" and idx >= 100 and (idx % 10) < 4
        for s in range(1 + idx % 5):
            if kind == "filed":
                link = "confirmed"
            elif kind == "pending":
                link = "provisional" if s == 0 else "confirmed"
            else:
                link = "provisional" if s < 2 else "confirmed"
            desc = DESCRIPTIONS[(pid + s) % len(DESCRIPTIONS)] if described else None
            seq.append((pid, link, desc))
    # Soft-deleted persons (ids at the end): 1..3 confirmed faces
    # (hidden with the person, §4.60 — the undelete/restore targets).
    for k in range(1, N_DELETED + 1):
        for _ in range(1 + k % 3):
            seq.append((N_UNKNOWN + N_BINS + N_NAMED + k, "confirmed", None))
    return seq


def groups_for(pid: int, kind: str, idx: int, seat: str) -> list[str]:
    """The person_groups rows (§4.35, the >= 1-group-row invariant).

    FILING DROPS THE SEAT: a person with real (custom) groups carries
    NO status-seat row — the seat is system furniture for unfiled
    persons only (groupList.ts `realGroups`; the GUI checks read the
    committed groups, so a seat alongside real groups breaks their
    keep-all assertions). Seat-only persons get the derived seat.
    Carries the structures the discovery-based GUI checks look for:
    the C23 nested pair + sibling, the deep chain (C77/C80), the wide
    branch."""
    if kind == "unknown":
        return [seat]                     # New seat only
    if kind == "bin":
        return [seat]                     # Rejected seat only
    if kind == "deleted":
        return [seat]                     # seat only
    if idx < 100:
        return [seat]                     # early named: filed, seat-only
    if kind in ("pending", "mixed"):
        # filed under one early branch: their Review sections sit
        # just past the small New seat, inside the initial window
        return ["family"]
    real: list[str] = []
    # deep-chain person: the full path derives every intermediate node
    deep = (idx - 7) % 50 == 0 and idx >= 7
    if deep:
        level = (idx - 7) // 50 + 1
        real.append("|".join([DEEP_CHAIN_TOP] + [f"l{n}" for n in range(1, level + 1)]))
        return real
    # wide-branch child: WIDE_BRANCH|w-NN (the wide node derives)
    if (idx - 100) % 25 == 0:
        real.append(f"{WIDE_BRANCH}|w-{(idx - 100) // 25 + 1:02d}")
        return real
    if (idx - 100) % 20 == 0:
        # C23: nested pair (C23_BRANCH + child) + sibling branch —
        # idx >= 100 so the pick's serial is unique (>= 101): the
        # name filter matches exactly one person and every placement
        # mounts in one window
        return [C23_BRANCH, C23_CHILD, C23_SIBLING]
    if idx % 10 in (5, 6, 7, 8):
        top = TOP_BRANCHES[idx % len(TOP_BRANCHES)]
        real.append(top)
        if idx >= 105 and (idx - 105) % 20 == 0:
            # the two-group top+child shape — also idx >= 100
            real.append(f"{top}|{top}-a")
    return real or [seat]


# ---------------------------------------------------------------- the seed

def seed(out: Path, ui: cli_console.Console) -> dict:
    """Generate the database; returns the corpus counts. Raises on any
    schema/drift problem (the caller turns it into exit 1)."""
    if not SCHEMA_SQL.exists():
        raise FileNotFoundError(f"DDL not found: {SCHEMA_SQL}")
    rng = random.Random(RNG_SEED)
    names = build_names(rng)

    # -- fresh file (deterministic output: never append to a stale db)
    for suffix in ("", "-wal", "-shm"):
        p = Path(str(out) + suffix)
        if p.exists():
            p.unlink()
    out.parent.mkdir(parents=True, exist_ok=True)

    con = sqlite3.connect(out)
    con.isolation_level = None            # explicit transactions only
    # Throwaway fixture — never fsync (btrfs makes every fsync expensive;
    # the OS flushes the file on close, and a crash mid-seed just means
    # re-running the seed). Byte stability is unaffected: synchronous
    # only gates fsync timing, not file content.
    con.execute("PRAGMA synchronous = OFF")
    con.executescript(SCHEMA_SQL.read_text())

    # The DDL's schema_version marker: exact-match gate (schema-design
    # §5). Pin updated_at for byte stability, and cross-check the DDL's
    # value against the Python reference — DDL and script drift fails
    # here, not silently at a consumer.
    version = con.execute("SELECT version FROM schema_version").fetchone()[0]
    if version != dbutil.SCHEMA_VERSION:
        raise ValueError(
            f"schema drift: DDL inserts {version!r}, dbutil.SCHEMA_VERSION "
            f"is {dbutil.SCHEMA_VERSION!r} — keep them in step (#526)")
    con.execute("UPDATE schema_version SET updated_at = ?", (NOW,))

    ui.status(f"DDL applied ({SCHEMA_SQL.name} v{version}) — seeding corpus")

    # -- imports (film rolls)
    roll_of = {}
    for r in range(1, N_ROLLS + 1):
        roll_of[r] = f"/home/tester/rolls/roll-{r:03d}"
        con.execute("INSERT INTO imports(id, path, started_at) VALUES (?, ?, ?)",
                    (r, roll_of[r], f"2026-06-{(r % 28) + 1:02d}T08:00:00"))

    # -- images (+ the path attribute set, image_paths)
    scanned: list[int] = []
    for i in range(1, N_IMAGES + 1):
        state = image_state(i)
        roll = (i - 1) // IMAGES_PER_ROLL + 1
        landscape = i % 3 != 0
        width, height = (6000, 4000) if landscape else (4000, 6000)
        raw = i % 2 == 0
        name = f"_DSC{i:05d}.CR3" if raw else f"IMG_{i:05d}.jpg"
        primary = f"{roll_of[roll]}/{name}"
        rotation = 90 if i % 7 == 0 else 180 if i % 11 == 0 else \
            270 if i % 13 == 0 else 0
        inversion = "lr" if i % 17 == 0 else "tb" if i % 19 == 0 else \
            "both" if i % 23 == 0 else "none"
        con.execute(
            "INSERT INTO images(id, content_hash, width, height, primary_path,"
            " state, orientation, rotation, inversion, type, thumbnail, preview,"
            " first_import_id, last_import_id, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (i, content_hash(f"whot-seed-image-{i}"), width, height, primary,
             state, "landscape" if landscape else "portrait", rotation,
             inversion, "raw" if raw else "processed",
             tiny_png(32, 24, ((i * 37) % 256, (i * 53) % 256, (i * 71) % 256)),
             tiny_png(96, 72, ((i * 13) % 256, (i * 97) % 256, (i * 41) % 256)),
             roll, roll, NOW))
        con.execute("INSERT INTO image_paths(image_id, path) VALUES (?, ?)",
                    (i, primary))
        if i % 5 == 0:
            con.execute("INSERT INTO image_paths(image_id, path) VALUES (?, ?)",
                        (i, f"{roll_of[roll]}/alt_{name}"))
        if state == "scanned":
            scanned.append(i)

    # -- persons
    person_name: dict[int, str] = {}
    for pid in range(1, N_UNKNOWN + 1):
        person_name[pid] = f"Unknown{pid}"
    for j in range(1, N_BINS + 1):
        person_name[N_UNKNOWN + j] = f"Rejected{j}"
    for idx in range(N_NAMED):
        person_name[N_UNKNOWN + N_BINS + 1 + idx] = names[idx]
    for k in range(N_DELETED):
        person_name[N_UNKNOWN + N_BINS + N_NAMED + 1 + k] = \
            names[N_NAMED + k]

    for pid in range(1, N_PERSONS + 1):
        kind = person_kind(pid)
        state = "deleted" if kind == "deleted" else "created"
        con.execute(
            "INSERT INTO persons(id, name, state, created_at) VALUES (?, ?, ?, ?)",
            (pid, person_name[pid], state, NOW))

    # -- faces: image assignment in three passes over the scanned
    # images (round-robin within each pass, a per-image slot counter
    # keeps the rectangles UNIQUE and spreads the persons):
    #   A) provisional, non-discarded faces — every image that holds
    #      one also holds a confirmed face (pass B), so C108's
    #      Ctrl-A pruning always has a hidden face to prove;
    #   B) confirmed, non-discarded faces (every image gets >= 1);
    #   C) everything else (rejected + discarded faces).
    # Face ids stay in plan order; only the image_id is assigned here.
    plan = owner_sequence()
    n_scanned = len(scanned)
    faces: list[dict] = []
    for f, (pid, link, desc) in enumerate(plan):
        kind = person_kind(pid)
        # discarded faces: named faces only (~5%) — never a cluster/bin's
        # last visible face (no stale shell), never a deleted person's
        # (their faces stay visible-but-hidden, §4.60)
        discarded = f % 20 == 7 and kind in ("filed", "pending", "mixed")
        faces.append({
            "id": f + 1, "person_id": pid,
            # import-time origin: clusters/bins/named faces were imported
            # into an Unknown cluster; deleted-person faces carry NULL
            # (Revert is an informed no-op, §4.59)
            "provisional_person_id": None if kind == "deleted"
            else (pid if kind in ("unknown", "bin")
                  else 1 + (pid % N_UNKNOWN)),
            "link_status": link,
            "state": "discarded" if discarded else "detected",
            "description": desc,
            "description_key": desc or "",
            # faces 1-2 (the first Unknown1 cluster) carry the 0.88
            # detection confidence C99 pins as 'the mock's 0.88'
            "confidence": 0.88 if f in (0, 1)
            else 0.55 + ((f * 37) % 45) / 100.0,
            "rotation": 90 if f % 13 == 0 else 180 if f % 29 == 0 else 0,
            # every face starts at 'none' — C98 flips the first
            # multi-face image and expects every crop to cascade
            # to 'lr' then 'both' (inversion variety lives on images)
            "inversion": "none",
            "preview": tiny_png(48, 36, ((f * 61) % 256, (f * 29) % 256,
                                         (f * 83) % 256)),
            "discarded": discarded,
        })
    slot_of: dict[int, int] = {}
    passes = [
        [f for f in faces
         if f["link_status"] == "provisional" and not f["discarded"]],
        [f for f in faces
         if f["link_status"] == "confirmed" and not f["discarded"]],
        [f for f in faces
         if f["discarded"] or f["link_status"] == "rejected"],
    ]
    for pass_faces in passes:
        for k, face in enumerate(pass_faces):
            img = scanned[k % n_scanned]
            slot = slot_of.get(img, 0)
            slot_of[img] = slot + 1
            width, height = (6000, 4000) if img % 3 != 0 else (4000, 6000)
            face.update({"image_id": img, "x": 60 + slot * (width // 4),
                         "y": 40 + slot * 60, "w": width // 6,
                         "h": height // 6,
                         "detected_in_import_id":
                         (img - 1) // IMAGES_PER_ROLL + 1})

    # -- seq + derived names: visible faces get contiguous seqs 1..n in
    # id order (the mock's rederiveNames parity); discarded faces
    # continue past the visible range — unique per
    # (person_id, description_key), so the duplicate-seq audit stays
    # clean (#520). name = person.name[-description]-seq (§4).
    groups: dict[tuple[int, str], list[int]] = {}
    for face in faces:
        groups.setdefault((face["person_id"], face["description_key"]), []) \
            .append(face["id"] - 1)
    for members in groups.values():
        visible = [fi for fi in members if not faces[fi]["discarded"]]
        dropped = [fi for fi in members if faces[fi]["discarded"]]
        for n, fi in enumerate(visible, 1):
            faces[fi]["seq"] = n
        for n, fi in enumerate(dropped, len(visible) + 1):
            faces[fi]["seq"] = n
    for face in faces:
        desc = face["description"]
        face["name"] = (f"{person_name[face['person_id']]}"
                        + (f"-{desc}" if desc else "")
                        + f"-{face['seq']}")

    con.execute("BEGIN")
    for face in faces:
        con.execute(
            "INSERT INTO faces(id, image_id, x, y, w, h, person_id,"
            " provisional_person_id, link_status, state, description,"
            " name, seq, confidence, rotation, inversion, preview,"
            " detected_in_import_id, created_at, description_key)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,"
            " ?, ?, ?)",
            (face["id"], face["image_id"], face["x"], face["y"], face["w"],
             face["h"], face["person_id"], face["provisional_person_id"],
             face["link_status"], face["state"], face["description"],
             face["name"], face["seq"], face["confidence"], face["rotation"],
             face["inversion"], face["preview"], face["detected_in_import_id"],
             NOW, face["description_key"]))
        con.execute(
            "INSERT INTO face_embeddings(face_id, model, dim, vector, created_at)"
            " VALUES (?, ?, ?, ?, ?)",
            (face["id"], EMBED_MODEL, EMBED_DIM, embedding(face["id"]), NOW))
    con.execute("COMMIT")

    # -- person_groups: the derived seat (§4.35) — or real groups
    # only when filed (filing drops the seat; groups_for decides)
    for pid in range(1, N_PERSONS + 1):
        kind = person_kind(pid)
        idx = named_idx(pid) if kind not in ("unknown", "bin", "deleted") else 0
        if kind in ("unknown", "bin", "deleted"):
            seat = {"unknown": "New", "bin": "Rejected",
                    "deleted": "Accepted"}[kind]
        else:
            # pending/mixed hold provisional faces -> New seat derives;
            # filed are all-confirmed -> Accepted (seat_for parity)
            seat = "New" if kind in ("pending", "mixed") else "Accepted"
        for path in groups_for(pid, kind, idx, seat):
            con.execute("INSERT INTO person_groups(person_id, path) VALUES (?, ?)",
                        (pid, path))

    # -- primaries (§4.5): only on an owned, confirmed, non-discarded
    # face; pinned for a subset
    primary_of: dict[int, int | None] = {}
    for pid in range(N_UNKNOWN + N_BINS + 1, N_UNKNOWN + N_BINS + N_NAMED + 1):
        idx = named_idx(pid)
        if idx % 4 != 0:
            continue
        first = next((f for f in faces
                      if f["person_id"] == pid and f["link_status"] == "confirmed"
                      and not f["discarded"]), None)
        if first is not None:
            primary_of[pid] = first["id"]
    for pid, fid in primary_of.items():
        pinned = 1 if named_idx(pid) % 8 == 0 else 0
        con.execute("UPDATE persons SET primary_face_id = ?, primary_pinned = ?"
                    " WHERE id = ?", (fid, pinned, pid))

    # -- refcrops (§4.6): eligible rows only — owned, confirmed,
    # non-discarded; seq 1..n within (person, description)
    refcrop_n = 0
    for pid in range(N_UNKNOWN + N_BINS + 1, N_UNKNOWN + N_BINS + N_NAMED + 1):
        idx = named_idx(pid)
        if idx % 30 != 0:
            continue
        by_desc: dict[str, list[int]] = {}
        for f in faces:
            if (f["person_id"] == pid and f["link_status"] == "confirmed"
                    and not f["discarded"]):
                by_desc.setdefault(f["description_key"], []).append(f["id"])
        pin = idx % 60 == 0
        for desc, fids in by_desc.items():
            for n, fid in enumerate(fids[:2], 1):
                con.execute(
                    "INSERT INTO person_refcrops(person_id, face_id, description,"
                    " pinned, seq) VALUES (?, ?, ?, ?, ?)",
                    (pid, fid, desc, 1 if (pin and n == 1 and desc == "") else 0,
                     n))
                refcrop_n += 1

    # -- byte-stable close: checkpoint the WAL away, drop the sidecars
    con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    con.close()
    for suffix in ("-wal", "-shm"):
        p = Path(str(out) + suffix)
        if p.exists():
            p.unlink()

    return {
        "persons": N_PERSONS, "faces": len(faces), "images": N_IMAGES,
        "rolls": N_ROLLS, "refcrops": refcrop_n,
        "discarded": sum(1 for f in faces if f["discarded"]),
        "scanned_images": n_scanned,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", default=str(DEFAULT_OUT),
                    help=f"path to write the seeded database "
                         f"(default: {DEFAULT_OUT.relative_to(PROJECT_ROOT)})")
    cli_console.add_quiet_arg(ap)
    args = ap.parse_args()

    ui = cli_console.Console(quiet=args.quiet)
    out = Path(args.out)
    ui.header("seed_test_db.py — deterministic test faces.db (#526)",
              f"  database  : {out}",
              f"  schema    : {SCHEMA_SQL.relative_to(PROJECT_ROOT)}",
              "  mode      : generate (DDL + seed), byte-stable")
    try:
        counts = seed(out, ui)
    except Exception as exc:  # noqa: BLE001 — one actionable error line
        ui.error(f"seed FAILED: {exc}")
        return 1
    ui.summary(
        f"{out}: persons={counts['persons']} faces={counts['faces']} "
        f"images={counts['images']} rolls={counts['rolls']} "
        f"refcrops={counts['refcrops']} discarded={counts['discarded']} "
        f"— audit-clean, byte-stable",
        "GUI suite: dump_snap.py --db "
        f"{out.relative_to(PROJECT_ROOT) if out.is_relative_to(PROJECT_ROOT) else out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())