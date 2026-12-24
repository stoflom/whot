#!/usr/bin/env python3
# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""annotation_snapshot.py — one-off export/restore of manual annotations.

Supports the drop & recreate (gui-design §4.35; AGENTS.md: no
migrations). Export reads the database and writes the
manual work — named persons, groups, notes, primary picks, per-face
link_status/description/person moves and pinned refcrops — keyed by stable
face identity (image BLAKE3 content hash + rectangle). Restore applies it to
a freshly recreated + re-imported database, matching faces exactly first and
falling back to rectangle IoU on the same image.

Usage:
  annotation_snapshot.py export [db] [-q] > annotations.json
  annotation_snapshot.py restore annotations.json [db] [--iou 0.75] [-q]

Console (scripts-design §10): startup header, status updates and a final
summary on **stderr** (stdout is the JSON data channel); -q/--quiet prints
only the header and the final summary.

Export never writes to the database (read-only connection) and reads any
schema from pre-1.5 to the current one (the `source_schema` field records
it). Restore requires the current schema version (schema_version gate), runs in
one transaction and prints a summary; unmatched faces are reported, never
silently dropped.

Exit codes: 0 ok, 1 failure / incompatible schema. stdlib only.
"""
from __future__ import annotations

import argparse
import json
import re
import sqlite3
import sys
import time
from pathlib import Path

import cli_console  # shared header/status/quiet console (scripts-design §10)
import dbutil       # shared .env / read-only / coverage / seat helpers

PROJECT_ROOT = Path(__file__).resolve().parent.parent
# the ONE Python copy lives in dbutil (must match database/schema.sql
# and src-tauri/src/db.rs — both kept in step by their comments)
SCHEMA_VERSION = dbutil.SCHEMA_VERSION
FORMAT = 1


# ---------------------------------------------------------------- helpers

def default_db() -> Path:
    env = dbutil.resolve_env(PROJECT_ROOT)   # .env wins, else the user whotrc
    return PROJECT_ROOT / env.get("FACES_DB", "data/faces.db")


def detect_schema(con: sqlite3.Connection) -> str:
    """schema_version value, or 'pre-1.5' when the marker table is absent."""
    try:
        row = con.execute("SELECT version FROM schema_version").fetchone()
        return row[0] if row else "unknown"
    except sqlite3.Error:
        return "pre-1.5"


def require_schema(con: sqlite3.Connection, db: Path) -> None:
    """Compatibility gate for RESTORE: the target must be the current
    version (like import_roll.check_schema)."""
    try:
        row = con.execute("SELECT version FROM schema_version").fetchone()
    except sqlite3.Error:
        sys.exit(
            f"{db} has no schema_version marker — not a WhoT v{SCHEMA_VERSION} database.\n"
            f"Create it with: sqlite3 {db} < database/schema.sql"
        )
    if row is None or row[0] != SCHEMA_VERSION:
        got = row[0] if row else "empty schema_version table"
        remedy = (
            "upgrade it in place (backup first): scripts/fix_status_groups.py"
            if got == "1.6"
            else f"Recreate with: sqlite3 {db} < database/schema.sql")
        sys.exit(
            f"{db} schema v{got} does not match restore target (v{SCHEMA_VERSION}).\n"
            f"{remedy}"
        )


def derive_name(person: str, desc: str | None, seq: int) -> str:
    return f"{person}-{desc}-{seq}" if desc else f"{person}-{seq}"


def normalize_group_path(path: str) -> str:
    """trim segments, drop empties; '' = ungrouped (mirrors db.rs)."""
    return "|".join(s.strip() for s in path.split("|") if s.strip())


def restore_refcrop_n() -> int:
    """refcrop_n from whotrc.json when present (default 5, like db.rs).
    The config file is CONFIG_FILE from the resolved env, falling
    back to the user whotrc.json when the env carries no CONFIG_FILE
    (installed setups)."""
    try:
        env = dbutil.resolve_env(PROJECT_ROOT)
        cfg_path = env.get("CONFIG_FILE") or dbutil.user_config_path()
        cfg = json.loads(Path(cfg_path).read_text())
        return max(1, int(cfg.get("refcrop_n", 5)))
    except (OSError, ValueError, json.JSONDecodeError):
        return 5


def backfill_primary(con: sqlite3.Connection, pid: int) -> None:
    """Machine primary, mirroring db.rs backfill_primary: the highest-confidence
    non-discarded, non-rejected face (the db.rs criterion); only when the
    person has none."""
    con.execute(
        "UPDATE persons SET primary_face_id = ("
        "  SELECT f.id FROM faces f"
        "  WHERE f.person_id = persons.id"
        "    AND f.state != 'discarded' AND f.link_status != 'rejected'"
        "  ORDER BY f.confidence DESC, f.id LIMIT 1)"
        " WHERE id = ? AND primary_face_id IS NULL"
        "   AND EXISTS (SELECT 1 FROM faces f WHERE f.person_id = persons.id"
        "               AND f.state != 'discarded' AND f.link_status != 'rejected')",
        (pid,))


def recompute_refcrops(con: sqlite3.Connection, pid: int, n: int) -> int:
    """Rebuild the person's auto refcrops, mirroring db.rs recompute_refcrops:
    top-n per description group by confidence, excluding the primary face and
    pinned faces; pinned rows keep their seq slots. (schema): the
    rows are metadata — the crop and the filename derive at read from the
    face. Returns the row count."""
    con.execute("DELETE FROM person_refcrops WHERE person_id = ? AND pinned = 0", (pid,))
    primary = con.execute(
        "SELECT primary_face_id FROM persons WHERE id = ?", (pid,)).fetchone()[0]
    pinned: dict[str, set[int]] = {}
    for group, seq in con.execute(
            "SELECT description, seq FROM person_refcrops WHERE person_id = ?", (pid,)):
        pinned.setdefault(group, set()).add(seq)
    rows = con.execute(
        "SELECT face_id, description, preview, rn FROM ("
        "  SELECT f.id AS face_id, COALESCE(f.description, '') AS description,"
        "         f.preview,"
        "         ROW_NUMBER() OVER (PARTITION BY COALESCE(f.description, '')"
        "                            ORDER BY f.confidence DESC, f.id) AS rn"
        "  FROM faces f"
        "  WHERE f.person_id = ? AND f.state != 'discarded' AND f.link_status = 'confirmed'"
        "    AND f.id IS NOT ?"
        "    AND NOT EXISTS (SELECT 1 FROM person_refcrops pr"
        "                    WHERE pr.face_id = f.id AND pr.pinned = 1)"
        "  ) WHERE rn <= ? ORDER BY rn",
        (pid, primary, n)).fetchall()
    next_seq: dict[str, int] = {}
    count = 0
    for face_id, group, crop, rn in rows:
        if crop is None:
            continue  # a preview-less face cannot become a refcrop
        cursor = next_seq.get(group, 1)
        seq = max(rn, cursor)
        while seq in pinned.get(group, ()):  # pinned rows keep their slots
            seq += 1
        next_seq[group] = seq + 1
        con.execute(
            "INSERT OR REPLACE INTO person_refcrops"
            " (person_id, face_id, description, pinned, seq)"
            " VALUES (?, ?, ?, 0, ?)",
            (pid, face_id, group, seq))
        count += 1
    return count


def iou(a: tuple, b: tuple) -> float:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    ix = max(0, min(ax + aw, bx + bw) - max(ax, bx))
    iy = max(0, min(ay + ah, by + bh) - max(ay, by))
    inter = ix * iy
    union = aw * ah + bw * bh - inter
    return inter / union if union > 0 else 0.0


def is_known(name: str | None) -> bool:
    # SQLite LIKE is ASCII-case-insensitive, matching the importer's corpora
    return bool(name) and not name.lower().startswith("unknown")


def _is_rejected_cluster(name: str) -> bool:
    # the canonical `RejectedN` family matcher (parity with db.rs
    # is_rejected_cluster_name): case-insensitive `rejected` prefix +
    # ALL digits, with the number in i64 range. A non-digit tail or a
    # number past i64::MAX is an ordinary named person — never a family
    # member — so the restore sweep (like db.rs's) must not delete it.
    if len(name) < 9 or name[:8].lower() != "rejected":
        return False
    rest = name[8:]
    if not (rest.isascii() and rest.isdigit()):
        return False
    return int(rest) <= 0x7FFFFFFFFFFFFFFF  # i64::MAX


# ---------------------------------------------------------------- export

def do_export(db: Path) -> dict:
    con = dbutil.open_ro(db)
    schema = detect_schema(con)

    persons = []
    for pid, name, state, note, prim_pinned in con.execute(
        "SELECT id, name, state, note, primary_pinned FROM persons "
        "WHERE name NOT LIKE 'Unknown%' AND state != 'deleted' ORDER BY name"
    ):
        groups = [r[0] for r in con.execute(
            "SELECT path FROM person_groups WHERE person_id = ? ORDER BY path", (pid,))]
        prim = con.execute(
            "SELECT i.content_hash, f.x, f.y, f.w, f.h FROM faces f "
            "JOIN images i ON i.id = f.image_id WHERE f.id = "
            "(SELECT primary_face_id FROM persons WHERE id = ?)", (pid,)).fetchone()
        persons.append({
            "name": name, "state": state, "note": note, "groups": groups,
            "primary": dict(zip(("hash", "x", "y", "w", "h"), prim)) if prim else None,
            "primary_pinned": prim_pinned,
        })

    # every face with a user decision (defaults are reproduced by re-import).
    # §4.58: discarded faces NEVER export — Delete is permanent, so
    # export → recreate → restore must not resurrect them (a discarded
    # face is `rejected`, so the decision filter alone would let it slip
    # through and come back as an ordinary detected face).
    faces = []
    for h, x, y, w, hh, pname, status, desc, seq in con.execute(
        "SELECT i.content_hash, f.x, f.y, f.w, f.h, p.name, f.link_status, "
        "       f.description, f.seq FROM faces f "
        "JOIN images i ON i.id = f.image_id LEFT JOIN persons p ON p.id = f.person_id "
        "WHERE f.state != 'discarded'"
    ):
        if status != "provisional" or desc is not None or is_known(pname):
            faces.append({"hash": h, "x": x, "y": y, "w": w, "h": hh,
                          "person": pname if is_known(pname) else None,
                          "link_status": status, "description": desc, "seq": seq})

    # pins: current rows carry the pin in the column; legacy rows carry the 'pin:' prefix
    pins = []
    skipped_unknown = 0
    cols = {r[1] for r in con.execute("PRAGMA table_info(person_refcrops)")}
    if "pinned" in cols:
        pin_rows = con.execute(
            "SELECT i.content_hash, f.x, f.y, f.w, f.h, p.name, pr.description "
            "FROM person_refcrops pr JOIN faces f ON f.id = pr.face_id "
            "JOIN images i ON i.id = f.image_id JOIN persons p ON p.id = pr.person_id "
            "WHERE pr.pinned = 1 AND f.state != 'discarded' AND p.state != 'deleted'").fetchall()  # §4.58
        strip_prefix = False
    else:
        pin_rows = con.execute(
            "SELECT i.content_hash, f.x, f.y, f.w, f.h, p.name, pr.description "
            "FROM person_refcrops pr JOIN faces f ON f.id = pr.face_id "
            "JOIN images i ON i.id = f.image_id JOIN persons p ON p.id = pr.person_id "
            "WHERE pr.description LIKE 'pin:%' AND f.state != 'discarded' AND p.state != 'deleted'").fetchall()  # §4.58
        strip_prefix = True
    for h, x, y, w, hh, pname, group in pin_rows:
        if not is_known(pname):
            skipped_unknown += 1
            continue
        if strip_prefix:
            group = group[4:]
        pins.append({"hash": h, "x": x, "y": y, "w": w, "h": hh,
                     "person": pname, "group": group})
    con.close()

    return {"format": FORMAT, "source_schema": schema,
            "exported_at": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()),  # UTC
            "persons": persons, "faces": faces, "pins": pins,
            "skipped_unknown_pins": skipped_unknown}


# ---------------------------------------------------------------- restore

def do_restore(data: dict, db: Path, iou_threshold: float = 0.75) -> dict:
    if data.get("format") != FORMAT:
        sys.exit(f"unsupported snapshot format: {data.get('format')!r}")
    con = sqlite3.connect(db)
    con.execute("PRAGMA foreign_keys = ON")
    require_schema(con, db)

    # face identity index: exact (hash + rect), IoU candidates per image
    exact: dict[tuple, int] = {}
    by_hash: dict[str, list[tuple]] = {}
    for fid, h, x, y, w, hh in con.execute(
        "SELECT f.id, i.content_hash, f.x, f.y, f.w, f.h FROM faces f "
        "JOIN images i ON i.id = f.image_id"
    ):
        exact[(h, x, y, w, hh)] = fid
        by_hash.setdefault(h, []).append((fid, (x, y, w, hh)))

    used: set[int] = set()
    resolved: dict[tuple, int] = {}

    def resolve(key: tuple, claim: bool) -> int | None:
        if key in resolved:
            return resolved[key]
        fid = exact.get(key)
        if fid is not None and (not claim or fid not in used):
            if claim:
                used.add(fid)
            resolved[key] = fid
            return fid
        if claim:  # tiny detector jitter: IoU fallback on the same image
            best, best_iou = None, 0.0
            for cand, rect in by_hash.get(key[0], []):
                if cand in used:
                    continue
                score = iou(key[1:], rect)
                if score > best_iou:
                    best, best_iou = cand, score
            if best is not None and best_iou >= iou_threshold:
                used.add(best)
                resolved[key] = best
                return best
        return None

    def key_of(rec: dict) -> tuple:
        return (rec["hash"], rec["x"], rec["y"], rec["w"], rec["h"])

    def ensure_rejected_bin(name: str | None) -> tuple[int, str]:
        """§4.35: resolve the reject-bin person owner for a
        restored rejected face. A recorded `RejectedN` (cluster-bin export)
        is the face's recorded CLUSTER bin — created on demand (seat row
        `Rejected`) if the persons pass did not already recreate it. The
        exact name `Rejected` (or no recorded owner at all) parks on the LEGACY single bin, which db.rs's
        reject-time split retires at the next reject write; the
        legacy-vs-squatter guard from still applies."""
        if name is None:
            name = "Rejected"          # also the legacy bin's name
        is_legacy = name.casefold() == "rejected"
        row = con.execute("SELECT id FROM persons WHERE name = ?", (name,)).fetchone()
        if row:
            if is_legacy:
                # never silently adopt a legacy person squatting the reserved
                # name — the system person is seat-only + rejected-faces-only
                seats, others = con.execute(
                    "SELECT COALESCE(SUM(path IN ('New','Accepted','Rejected')),0),"
                    " COUNT(*) FROM person_groups WHERE person_id = ?", (row[0],)).fetchone()
                bad = con.execute(
                    "SELECT COUNT(*) FROM faces WHERE person_id = ?"
                    " AND link_status != 'rejected'", (row[0],)).fetchone()[0]
                if others > seats or bad:
                    sys.exit(
                        f"a legacy person named 'Rejected' conflicts with the system "
                        f"person (#165): {others} group row(s), {bad} non-rejected "
                        f"face(s) — rename it (in the target DB or the snapshot) first")
            con.execute(
                "INSERT OR IGNORE INTO person_groups(person_id, path) VALUES (?, 'Rejected')",
                (row[0],))
            return row[0], name
        pid = con.execute(
            "INSERT INTO persons(name, state, created_at)"
            " VALUES (?, 'created', ?)", (name, now)).lastrowid
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (?, 'Rejected')",
                    (pid,))
        return pid, name

    def park_rejected(fid: int, desc: str | None, owner: str | None) -> None:
        """§4.35/ home a rejected face on its reject-bin owner
        (`RejectedN` cluster bin when the snapshot recorded one — the
        insightface cluster association travels through the snapshot —
        else the legacy single bin), seq/name re-derived per §4.7; the
        recorded description travels with the face (like the §4.1
        assignment branch below — the seq grouping keys on it)."""
        rej, name = ensure_rejected_bin(owner)
        seq = con.execute(
            "SELECT COALESCE(MAX(seq), 0) + 1 FROM faces "
            "WHERE person_id = ? AND description_key = ?",
            (rej, desc or "")).fetchone()[0]
        con.execute(
            "UPDATE faces SET person_id = ?, seq = ?, link_status = 'rejected', "
            "description = ?, description_key = ?, name = ? "
            "WHERE id = ?",
            (rej, seq, desc, desc or "", derive_name(name, desc, seq), fid))

    stats = {"persons": 0, "faces": 0, "unmatched_faces": 0,
             "moved_faces": 0, "primary": 0, "primary_skipped": 0,
             "pins": 0, "unmatched_pins": 0,
             "shells_deleted": 0, "refcrops": 0}
    # UTC, same convention as the importer's datetime('now')
    now = time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime())
    try:
        restored: dict[str, int] = {}
        for p in data["persons"]:
            row = con.execute("SELECT id FROM persons WHERE name = ?", (p["name"],)).fetchone()
            if row:
                pid = row[0]
            else:
                pid = con.execute(
                    "INSERT INTO persons(name, state, created_at) VALUES (?, ?, ?)",
                    (p["name"], p["state"] or "created", now)).lastrowid
            con.execute("DELETE FROM person_groups WHERE person_id = ?", (pid,))
            for g in p["groups"]:
                g = normalize_group_path(g)  # normalize on the write side
                # §4.35: reserved segments may appear in an old export
                # never land — the final seat pass below re-seats the
                # person (a valid status seat in the export travels on)
                if not g or any(s in ("Ungrouped", "Unknown") for s in g.split("|")):
                    continue
                con.execute("INSERT OR IGNORE INTO person_groups(person_id, path) VALUES (?, ?)",
                            (pid, g))
            if p["note"] is not None:
                con.execute("UPDATE persons SET note = ? WHERE id = ?", (p["note"], pid))
            restored[p["name"]] = pid
            stats["persons"] += 1

        for f in data["faces"]:
            fid = resolve(key_of(f), claim=True)
            if fid is None:
                stats["unmatched_faces"] += 1
                continue
            pname = f.get("person")
            if f.get("link_status") == "rejected":
                # §4.35/ a restored rejected face homes on its
                # reject-bin owner (seq/name re-derived) — its recorded
                # cluster bin `RejectedN` when the snapshot recorded one
                # when the snapshot recorded one, else the legacy single bin
                REJECTED_BIN_RE = r"^rejected\d*$"
                owner = (
                    pname
                    if pname and re.match(REJECTED_BIN_RE, pname, re.IGNORECASE)
                    else None
                )
                park_rejected(fid, f.get("description"), owner)
                stats["moved_faces"] += 1
            elif pname in restored:
                # #511: next free seq in the target (person, description)
                # group, not the exported seq — an unmoved re-imported
                # face may already occupy it, and (person, description_key,
                # seq) has no UNIQUE to catch the duplicate (§4.7 MAX-based)
                seq = con.execute(
                    "SELECT COALESCE(MAX(seq), 0) + 1 FROM faces "
                    "WHERE person_id = ? AND description_key = ?",
                    (restored[pname], f["description"] or "")).fetchone()[0]
                con.execute(
                    "UPDATE faces SET person_id = ?, seq = ?, link_status = ?, "
                    "description = ?, description_key = ?, name = ? WHERE id = ?",
                    (restored[pname], seq, f["link_status"], f["description"],
                     f["description"] or "",   # description_key mirrors description
                     derive_name(pname, f["description"], seq), fid))
                stats["moved_faces"] += 1
            else:
                # stays wherever the re-import put it; keep its current seq/person
                cur = con.execute(
                    "SELECT p.name, f.seq FROM faces f LEFT JOIN persons p ON p.id = f.person_id "
                    "WHERE f.id = ?", (fid,)).fetchone()
                new_name = derive_name(cur[0] or "?", f["description"], cur[1])
                con.execute(
                    "UPDATE faces SET link_status = ?, description = ?, "
                    "description_key = ?, name = ? WHERE id = ?",
                    (f["link_status"], f["description"], f["description"] or "", new_name, fid))
            stats["faces"] += 1

        # §4.35: group invariant + seat derivation for every person
        # the restore touched — groupless gets its seat, a seat-only
        # person re-derives from the faces it now holds; a real group (or
        # the system person's `Rejected`) is never touched. Insert-first.
        # the per-person seat derivation now lives in dbutil (ONE
        # copy, shared with import_harvested)
        for pid in sorted(set(restored.values())):
            dbutil.reseat_person(con, pid)

        for p in data["persons"]:
            if not p.get("primary"):
                continue
            pr = p["primary"]
            fid = resolve((pr["hash"], pr["x"], pr["y"], pr["w"], pr["h"]), claim=False)
            if fid is None:
                continue
            pid = restored[p["name"]]
            # The backend's clear_stale_primary guard (db.rs §4.5): the
            # recorded primary must be a face OF this person after the
            # re-face pass, and any other claim on it is released first —
            # persons.primary_face_id is UNIQUE, so two exported persons
            # whose primary keys alias onto one face (detector jitter / a
            # duplicate detection sharing hash+rect) would otherwise abort
            # the whole restore with an IntegrityError.
            owner = con.execute(
                "SELECT person_id FROM faces WHERE id = ?", (fid,)).fetchone()
            if owner is None or owner[0] != pid:
                stats["primary_skipped"] += 1
                continue
            con.execute(
                "UPDATE persons SET primary_face_id = NULL"
                " WHERE primary_face_id = ? AND id != ?", (fid, pid))
            con.execute(
                "UPDATE persons SET primary_face_id = ?, primary_pinned = ? WHERE id = ?",
                (fid, p["primary_pinned"], pid))
            stats["primary"] += 1

        for pin in data["pins"]:
            pid = restored.get(pin["person"])
            fid = resolve(key_of(pin), claim=False) if pid is not None else None
            if pid is None or fid is None:
                stats["unmatched_pins"] += 1
                continue
            crop = con.execute("SELECT preview FROM faces WHERE id = ?", (fid,)).fetchone()
            if not crop or crop[0] is None:
                stats["unmatched_pins"] += 1
                continue
            group = pin.get("group", "")
            seq = con.execute(
                "SELECT COALESCE(MAX(seq), 0) + 1 FROM person_refcrops "
                "WHERE person_id = ? AND description = ?", (pid, group)).fetchone()[0]
            con.execute(
                "INSERT OR REPLACE INTO person_refcrops "
                "(person_id, face_id, description, pinned, seq) "
                "VALUES (?, ?, ?, 1, ?)",
                (pid, fid, group, seq))
            stats["pins"] += 1

        # housekeeping: the restore moves faces directly, so run
        # the derived-state maintenance the GUI would otherwise do on the
        # first mutation — machine primary + refcrops for each restored
        # person (after the pins, so pinned rows keep their seq slots), then
        # delete the UnknownN shells AND the RejectedN cluster bins the
        # restore emptied (— same sweep rule as db.rs §4.27; the
        # legacy single bin `Rejected` is never swept, its split is the
        # backend's one-shot fix).
        n = restore_refcrop_n()
        # §4.5 invariant sweep (the backend's clear_stale_primary, applied
        # en bloc): the face pass re-homed faces between persons AFTER the
        # importer had set machine primaries, so some claims now name a
        # face the claimer does not own — a backfill onto that face
        # would abort the restore on UNIQUE persons.primary_face_id.
        con.execute(
            "UPDATE persons SET primary_face_id = NULL"
            " WHERE primary_face_id IS NOT NULL"
            "   AND EXISTS (SELECT 1 FROM faces f"
            "                WHERE f.id = persons.primary_face_id"
            "                  AND (f.person_id IS NULL OR f.person_id != persons.id))")
        for pid in restored.values():
            backfill_primary(con, pid)
        for pid in restored.values():
            stats["refcrops"] += recompute_refcrops(con, pid, n)
        # the GLOBs are pre-filters: Rejected candidates must
        # pass the canonical family matcher (parity with db.rs
        # is_rejected_cluster_name — 'Rejected' + all digits, i64
        # range), so a non-family `Rejected<digit>…` name stays an
        # ordinary named person and is never swept.
        # §4.27 (#489): zero VISIBLE faces — a discarded-only bin is a
        # shell too (Delete's reject half re-homes discarded faces
        # onto bins); the Rust sweep's predicate, mirrored.
        rows = con.execute(
            "SELECT id, name FROM persons WHERE (name LIKE 'Unknown%' "
            "OR name GLOB 'Rejected[0-9]*') "
            "AND NOT EXISTS (SELECT 1 FROM faces f WHERE f.person_id = persons.id "
            "AND f.state != 'discarded')"
        ).fetchall()
        ids = [
            pid for pid, name in rows
            if name.startswith("Unknown") or _is_rejected_cluster(name)
        ]
        if ids:
            # faces.provisional_person_id is a NO ACTION FK — release
            # the references before the delete (NULL = legal "no Revert
            # target"; revert treats a vanished provisional as a no-op).
            # Discarded-only shells' discarded faces also name the person
            # as owner (person_id, NO ACTION) — release those too.
            con.execute(
                "UPDATE faces SET provisional_person_id = NULL"
                " WHERE provisional_person_id IN (%s)" % ",".join("?" * len(ids)), ids)
            con.execute(
                "UPDATE faces SET person_id = NULL"
                " WHERE person_id IN (%s) AND state = 'discarded'" % ",".join("?" * len(ids)), ids)
            cur = con.execute(
                "DELETE FROM persons WHERE id IN (%s)" % ",".join("?" * len(ids)), ids)
            stats["shells_deleted"] = cur.rowcount

        con.commit()
    except BaseException:
        con.rollback()
        raise
    finally:
        con.close()
    return stats


# ---------------------------------------------------------------- cli

def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    # -q accepted before AND after the subcommand: the sub-level flag must
    # not clobber a top-level True, hence default=SUPPRESS (§10.5)
    cli_console.add_quiet_arg(ap)
    ex = sub.add_parser("export", help="old DB -> JSON (read-only)")
    ex.add_argument("db", nargs="?", type=Path, default=None)
    ex.add_argument("-q", "--quiet", action="store_true",
                    default=argparse.SUPPRESS,
                    help="quiet: print only the startup header and the "
                         "final summary (no status updates)")
    re = sub.add_parser("restore", help="JSON -> recreated + re-imported DB")
    re.add_argument("snapshot", type=Path)
    re.add_argument("db", nargs="?", type=Path, default=None)
    re.add_argument("-q", "--quiet", action="store_true",
                    default=argparse.SUPPRESS,
                    help="quiet: print only the startup header and the "
                         "final summary (no status updates)")
    re.add_argument("--iou", type=float, default=0.75,
                    help="min rectangle IoU for fuzzy face matching (default 0.75)")
    args = ap.parse_args(argv)

    # stdout is the data channel (export JSON) — console goes to stderr (§10.6)
    ui = cli_console.Console(quiet=getattr(args, "quiet", False),
                             use_stderr=True)

    if args.cmd == "export":
        db = args.db or default_db()
        ui.header("WhoT annotation_snapshot — export", f"database  : {db}")
        if not db.is_file():
            ui.error(f"no database at {db}")
            return 1
        ui.start_beat("exporting")
        data = do_export(db)
        ui.stop_beat()
        json.dump(data, sys.stdout, indent=1)
        print()
        # final summary — always printed (§10.1)
        ui.summary(f"# {db}: schema {data['source_schema']}, "
                   f"{len(data['persons'])} persons, {len(data['faces'])} faces, "
                   f"{len(data['pins'])} pins")
        return 0

    db = args.db or default_db()
    ui.header("WhoT annotation_snapshot — restore",
              f"snapshot  : {args.snapshot}",
              f"database  : {db}",
              f"iou       : {args.iou}")
    if not db.is_file():
        ui.error(f"no database at {db}")
        return 1
    ui.start_beat("restoring")
    stats = do_restore(json.loads(args.snapshot.read_text()), db, args.iou)
    ui.stop_beat()
    # final summary — always printed (§10.1)
    ui.summary(f"restored into {db}: "
               + ", ".join(f"{k}={v}" for k, v in stats.items()))
    if stats["unmatched_faces"] or stats["unmatched_pins"]:
        ui.error("WARNING: some exported records could not be matched — review "
                 "them (detector jitter? try --iou lower)")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
