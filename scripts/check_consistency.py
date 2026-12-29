#!/usr/bin/env python3
# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""check_consistency.py — consistency audit of a `faces.db` (#491).

Run from time to time and after updates. The stale-shell sweep
(gui-design §4.27) rides the writers and the read path is pure, so
leftovers from external writers (importers, restores, interrupted
runs) are invisible until the next emptying write — this script is
the safety net. Read-only by default — it closes with SQLite integrity
and FK checks plus a dry-run/backup reminder; `--fix` reclaims stale
shells only (the §4.27 sweep predicate), backup first, VACUUM before
and after; `--purge-deleted` hard-deletes the soft-deleted persons
(state='deleted', the §4.60 zombies) — #549: their owned faces become
discarded residue; `--recover-person-refs` / `--discard-person-refs`
(#550) clean the faces whose person references are invalid (personless
or dangling owner): recover mints a fresh `UnknownN` (or a `RejectedN`
bin for rejected faces) per face, discard marks the faces discarded —
all write flags backup first, VACUUM before and after, combinable in
one pass.

Usage:
  python3 scripts/check_consistency.py [db] [-q/--quiet] [--fix] [--purge-deleted]
       [--recover-person-refs | --discard-person-refs]

`db` defaults to `FACES_DB` from `.env` (else the user whotrc,
`dbutil.resolve_env`), falling back to `data/faces.db`.

Exit codes: 0 = no FAIL found, 1 = a FAIL was found or the schema
gate refused the database (a WARN alone never fails the run).

Console (scripts-design §10): startup header, status updates and
the final summary. `-q/--quiet` hides only status lines: the header,
every finding row, errors (stderr) and the final summary are always
printed (§10.5/§10.6). Findings are the requested data (§10.6).
The unmodified run is the read-only dry run — every offending row is
printed; `--fix`, `--purge-deleted`, `--recover-person-refs` and
`--discard-person-refs` are the only write paths (backup first).
stdlib only (+ `cli_console` and `dbutil`).
"""
from __future__ import annotations

import argparse
import sqlite3
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cli_console  # noqa: E402  — shared header/status/quiet console (§10)
import dbutil        # noqa: E402  — shared .env / read-only / schema version

PROJECT_ROOT = Path(__file__).resolve().parent.parent
I64_MAX = 2**63 - 1


# ---------------------------------------------------------------- helpers

def default_db() -> Path:
    """`FACES_DB` from the environment source of record (§10.8)."""
    env = dbutil.resolve_env(PROJECT_ROOT)   # .env wins, else the user whotrc
    return PROJECT_ROOT / env.get("FACES_DB", "data/faces.db")


def is_rejected_cluster(name: str) -> bool:
    """The canonical `RejectedN` family matcher (parity with
    `is_rejected_cluster_name` in src-tauri/src/db.rs and
    `annotation_snapshot._is_rejected_cluster`): case-insensitive
    `rejected` prefix + ALL digits, number in i64 range. A non-digit
    tail or an out-of-range number is an ordinary named person."""
    if len(name) < 9 or name[:8].lower() != "rejected":
        return False
    rest = name[8:]
    if not (rest.isascii() and rest.isdigit()) or len(rest) > 19:
        return False
    return int(rest) <= I64_MAX


def _is_family(name: str) -> bool:
    """The stale-shell family pre-filter + canonical pass, mirroring
    `sweep_stale_shells`: any `Unknown*` name, or a canonical
    `RejectedN` (case-insensitive prefix, unlike the case-sensitive
    `GLOB`; the SQL pre-filter alone would also match a non-family
    `Rejected<digit>…` name)."""
    return name.startswith("Unknown") or is_rejected_cluster(name)


# ---------------------------------------------------------------- findings

@dataclass
class Finding:
    """One check's result: severity, total count, every row."""
    key: str
    severity: str  # "FAIL" or "WARN"
    count: int
    rows: list[str] = field(default_factory=list)


def _finding(key: str, severity: str, rows: list[str]) -> Finding:
    return Finding(key=key, severity=severity, count=len(rows), rows=rows)


def stale_shell_rows(con: sqlite3.Connection) -> list[tuple[int, str, str, int, int]]:
    """`(id, name, state, discarded_count, visible_count)` for every
    family person with zero *visible* faces (`state != 'discarded'`,
    #489) — the §4.27 sweep predicate. `visible_count` is always 0
    here; `discarded_count` splits zero-row shells from discarded-only
    bins."""
    rows = con.execute(
        "SELECT p.id, p.name, p.state,"
        "  (SELECT COUNT(*) FROM faces f WHERE f.person_id = p.id"
        "     AND f.state = 'discarded'),"
        "  (SELECT COUNT(*) FROM faces f WHERE f.person_id = p.id"
        "     AND f.state != 'discarded')"
        " FROM persons p"
        " WHERE (p.name GLOB 'Unknown*'"
        "        OR LOWER(p.name) GLOB 'rejected[0-9]*')"
        # §4.27/§4.60 (#562): a soft-deleted shell is a deliberate
        # Remove, not an emptying — never reported as stale
        "   AND p.state != 'deleted'"
        "   AND NOT EXISTS (SELECT 1 FROM faces f WHERE f.person_id = p.id"
        "                    AND f.state != 'discarded')"
        " ORDER BY p.id").fetchall()
    return [(r[0], r[1], r[2], r[3], r[4]) for r in rows if _is_family(r[1])]


def stale_shell_ids(con: sqlite3.Connection) -> list[int]:
    return [r[0] for r in stale_shell_rows(con)]


def deleted_person_ids(con: sqlite3.Connection) -> list[int]:
    """Ids of every soft-deleted person (`state = 'deleted'`, §4.60) —
    the `--purge-deleted` target set. A hard delete (#549): the row and
    its person_groups/person_refcrops go, and its owned faces become
    discarded residue (`state='discarded'`, links released)."""
    return [r[0] for r in con.execute(
        "SELECT id FROM persons WHERE state = 'deleted' ORDER BY id")]


def _release_refs(con: sqlite3.Connection, ids: list[int], owners: bool) -> None:
    """Release the NO ACTION FK edges into the given persons before the
    delete (Rust `release_provisional_refs`, mirrored): every face's
    `provisional_person_id`. `owners` also unlinks the discarded faces'
    `person_id` — the stale-shell sweep (visible shells have no faces
    by definition; a discarded-only bin's faces still name it as owner).
    The zombie purge no longer uses this: #549 — its owned faces become
    discarded residue, handled by `purge_zombies`."""
    marks = ",".join("?" * len(ids))
    con.execute(
        f"UPDATE faces SET provisional_person_id = NULL"
        f" WHERE provisional_person_id IN ({marks})", ids)
    if owners:
        con.execute(
            f"UPDATE faces SET person_id = NULL"
            f" WHERE person_id IN ({marks}) AND state = 'discarded'", ids)


def purge_zombies(con: sqlite3.Connection, ids: list[int]) -> int:
    """Hard-delete the zombies (#493, semantics #549): their owned faces
    become discarded residue — `state='discarded'` with `person_id` and
    `provisional_person_id` released before the row delete (the
    §4.27/#542 pattern: historical `name`/`seq` labels kept invisibly),
    so no unowned visible face is left behind; groups and refcrops go
    with the row (explicitly, not via the FK cascade). Returns the
    number of faces discarded."""
    if not ids:
        return 0
    marks = ",".join("?" * len(ids))
    con.execute(
        f"UPDATE faces SET provisional_person_id = NULL"
        f" WHERE provisional_person_id IN ({marks})", ids)
    # the discard releases the provisional pointer of every owned
    # face too — it may name a live person, not only the zombie (#551)
    cur = con.execute(
        f"UPDATE faces SET state = 'discarded', person_id = NULL,"
        f" provisional_person_id = NULL"
        f" WHERE person_id IN ({marks})", ids)
    discarded = cur.rowcount
    con.execute(f"DELETE FROM person_groups WHERE person_id IN ({marks})", ids)
    con.execute(f"DELETE FROM person_refcrops WHERE person_id IN ({marks})", ids)
    con.execute(f"DELETE FROM persons WHERE id IN ({marks})", ids)
    return discarded


def _family_max(con: sqlite3.Connection, prefix: str) -> int:
    """The max numeric suffix among existing family names, mirroring the
    Rust next-number rules (`next_unknown_number` / `next_rejected_number`):
    a case-sensitive `GLOB prefix*` pre-filter, then a case-folded
    prefix strip + all-digit parse; a non-numeric tail or an out-of-i64-range
    number is ignored. Gaps left by swept persons are harmless."""
    m = 0
    rows = con.execute(
        "SELECT name FROM persons WHERE name GLOB ?", (prefix + "*",)).fetchall()
    for (name,) in rows:
        rest = name.lower()[len(prefix):]
        if rest.isascii() and rest.isdigit() and len(rest) <= 19:
            v = int(rest)
            if v <= I64_MAX:
                m = max(m, v)
    return m


def _mint_person(con: sqlite3.Connection, name: str, seat: str) -> int:
    """Insert a person row + its one group row (the ≥1-row invariant,
    §4.35) and return its id — the mint shared by the recover paths."""
    con.execute(
        "INSERT INTO persons (name, state, created_at)"
        " VALUES (?, 'created', datetime('now'))", (name,))
    pid = con.execute("SELECT last_insert_rowid()").fetchone()[0]
    con.execute("INSERT INTO person_groups (person_id, path) VALUES (?, ?)", (pid, seat))
    return pid


def _assign_seq(con: sqlite3.Connection, person_id: int, description_key: str) -> int:
    """Next seq for one `(person, description_key)` group — MAX-based,
    mirroring import_roll.assign_seq (the §4.7 derived-name rule)."""
    row = con.execute(
        "SELECT COALESCE(MAX(seq), 0) FROM faces"
        " WHERE person_id = ? AND description_key = ?",
        (person_id, description_key)).fetchone()
    return row[0] + 1


def _backfill_primary(con: sqlite3.Connection, pid: int) -> None:
    """Machine primary, mirroring db.rs backfill_primary (and
    annotation_snapshot's Python copy): the highest-confidence
    non-discarded, non-rejected face, only when the person has none."""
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


def _ref_targets(con: sqlite3.Connection) -> tuple[int, int, int]:
    """Counts of what the person-refs pass would act on: visible faces
    with an invalid owner, discarded faces with a dangling `person_id`,
    stale provisional refs (dangling or soft-deleted target)."""
    invalid = con.execute(
        "SELECT COUNT(*) FROM faces WHERE state != 'discarded'"
        "   AND (person_id IS NULL"
        "        OR NOT EXISTS (SELECT 1 FROM persons p WHERE p.id = faces.person_id))"
    ).fetchone()[0]
    dangling = con.execute(
        "SELECT COUNT(*) FROM faces WHERE state = 'discarded'"
        "   AND person_id IS NOT NULL"
        "   AND NOT EXISTS (SELECT 1 FROM persons p WHERE p.id = faces.person_id)"
    ).fetchone()[0]
    stale = con.execute(
        "SELECT COUNT(*) FROM faces WHERE provisional_person_id IS NOT NULL"
        "   AND (NOT EXISTS (SELECT 1 FROM persons p"
        "                     WHERE p.id = faces.provisional_person_id)"
        "        OR (SELECT p.state FROM persons p"
        "            WHERE p.id = faces.provisional_person_id) = 'deleted')"
    ).fetchone()[0]
    return invalid, dangling, stale


def clean_person_refs(con: sqlite3.Connection, recover: bool) -> tuple[int, int, int]:
    """(#550) Clean the invalid person references — faces whose owner
    link is broken: `person_id IS NULL` while visible (the
    `personless-visible` WARN, #542) or naming a person that does not
    exist (`dangling-person-id` FAIL). Returns
    `(recovered, refs_discarded, released_provisional)`.

    Owner invalid and face visible (`state != 'discarded'`):
      recover — mint a fresh owner per face: a new `UnknownN`
        (max-based numbering) for provisional/confirmed faces, one
        new `RejectedN` bin for the run for rejected faces (§4.35: a
        rejected face lives on a bin); move the face there (`seq`/`name`
        re-derived MAX-based per `(person, description_key)`, mirroring
        the importer's `assign_seq`/label rule). `provisional_person_id`
        is the import-time link (§4.59) and is NEVER overwritten — a
        valid live pointer survives; a dangling/soft-deleted one is
        released by the stale-provisional pass below (#552). Minted
        persons are then re-seated (§4.35) and their primary backfilled
        (§4.5). Each mint holds a single face, which is its primary,
        so no refcrops arise (§4.6 excludes the primary).
      discard — `state='discarded'`, links released.
    Both also drop the affected faces' `person_refcrops` rows (#553),
    release stale provisional refs (dangling or soft-deleted target)
    and NULL a dangling `person_id` on discarded faces
    (invisible-residue hygiene). Discarded faces are never re-owned."""
    invalid = con.execute(
        "SELECT id, link_status, description_key FROM faces"
        " WHERE state != 'discarded'"
        "   AND (person_id IS NULL"
        "        OR NOT EXISTS (SELECT 1 FROM persons p WHERE p.id = faces.person_id))"
        " ORDER BY id").fetchall()
    recovered = refs_discarded = 0
    minted: list[int] = []
    if recover:
        unk_max = _family_max(con, "Unknown")
        rej_max = _family_max(con, "Rejected")
        bin_id: int | None = None
        bin_name = ""
        for fid, status, dkey in invalid:
            if status == "rejected":
                if bin_id is None:
                    rej_max += 1
                    bin_name = f"Rejected{rej_max}"
                    bin_id = _mint_person(con, bin_name, "Rejected")
                    minted.append(bin_id)
                target, tname = bin_id, bin_name
            else:
                unk_max += 1
                tname = f"Unknown{unk_max}"
                target = _mint_person(con, tname, "New")
                minted.append(target)
            seq = _assign_seq(con, target, dkey)
            name = f"{tname}-{dkey}-{seq}" if dkey else f"{tname}-{seq}"
            # provisional_person_id is the import-time link (§4.59) —
            # never rewritten here (#552); the stale-provisional pass
            # below releases it only when its target is dangling/deleted
            con.execute(
                "UPDATE faces SET person_id = ?, seq = ?, name = ?"
                " WHERE id = ?", (target, seq, name, fid))
            recovered += 1
        # derived state for the mints: seats re-derive from the moved
        # faces' statuses (§4.35) and the primary backfills (§4.5)
        dbutil.reseat_persons(con, minted)
        for pid in set(minted):
            _backfill_primary(con, pid)
    else:
        for fid, _status, _dkey in invalid:
            con.execute(
                "UPDATE faces SET state = 'discarded', person_id = NULL,"
                " provisional_person_id = NULL WHERE id = ?", (fid,))
            refs_discarded += 1
    # #553: a moved/discarded face takes its refcrop rows with it — a
    # refcrop still pointing at the (missing) old owner is an FK
    # violation the write must not leave behind
    if invalid:
        marks = ",".join("?" * len(invalid))
        con.execute(f"DELETE FROM person_refcrops WHERE face_id IN ({marks})",
                    [fid for fid, _s, _d in invalid])
    # invisible-residue hygiene: a dangling person_id on a discarded face
    con.execute(
        "UPDATE faces SET person_id = NULL WHERE state = 'discarded'"
        "   AND person_id IS NOT NULL"
        "   AND NOT EXISTS (SELECT 1 FROM persons p WHERE p.id = faces.person_id)")
    # #553: refcrop rows whose person_id dangles are broken the same
    # way — drop them (the face rows themselves are residue hygiene)
    con.execute(
        "DELETE FROM person_refcrops WHERE person_id IS NOT NULL"
        "   AND NOT EXISTS (SELECT 1 FROM persons p WHERE p.id = person_refcrops.person_id)")
    # stale provisional refs: dangling or soft-deleted target
    released = con.execute(
        "UPDATE faces SET provisional_person_id = NULL"
        " WHERE provisional_person_id IS NOT NULL"
        "   AND (NOT EXISTS (SELECT 1 FROM persons p"
        "                     WHERE p.id = faces.provisional_person_id)"
        "        OR (SELECT p.state FROM persons p"
        "            WHERE p.id = faces.provisional_person_id) = 'deleted')"
    ).rowcount
    return recovered, refs_discarded, released


def collect_checks(con: sqlite3.Connection) -> list[Finding]:
    """Run every check over an open (read-only) connection. Pure
    reads; the caller owns the connection."""
    findings: list[Finding] = []

    # §4.27 — stale shells: zero visible faces.
    findings.append(_finding(
        "stale-shells", "FAIL",
        [f"#{pid} {name} ({state}) — {disc} discarded face(s), 0 visible"
         for pid, name, state, disc, _vis in stale_shell_rows(con)],
        ))

    # §4.35 — the group invariant: every person has >= 1 group row.
    findings.append(_finding(
        "groupless-persons", "FAIL",
        [f"#{pid} {name} ({state})" for pid, name, state in con.execute(
            "SELECT p.id, p.name, p.state FROM persons p"
            " WHERE NOT EXISTS (SELECT 1 FROM person_groups g"
            "                    WHERE g.person_id = p.id)"
            " ORDER BY p.id").fetchall()],
        ))

    # §4.5 — a primary must name an owned, non-discarded, non-rejected
    # face (the `clear_stale_primary` eligibility rule).
    findings.append(_finding(
        "stale-primaries", "FAIL",
        [f"#{pid} {name} — primary_face_id={pfid}" for pid, name, pfid in con.execute(
            "SELECT p.id, p.name, p.primary_face_id FROM persons p"
            " WHERE p.primary_face_id IS NOT NULL"
            "   AND NOT EXISTS (SELECT 1 FROM faces f"
            "                    WHERE f.id = p.primary_face_id"
            "                      AND f.person_id = p.id"
            "                      AND f.state != 'discarded'"
            "                      AND f.link_status != 'rejected')"
            " ORDER BY p.id").fetchall()],
        ))

    # §4.6 — a refcrop row's face must be an owned, confirmed,
    # non-discarded face (the `add_refcrop` eligibility rule).
    findings.append(_finding(
        "ineligible-refcrops", "FAIL",
        [f"person #{pid} face #{fid} (pinned={pinned})"
         for pid, fid, pinned in con.execute(
            "SELECT r.person_id, r.face_id, r.pinned FROM person_refcrops r"
            " WHERE NOT EXISTS (SELECT 1 FROM faces f"
            "                    WHERE f.id = r.face_id AND f.person_id = r.person_id"
            "                      AND f.state != 'discarded'"
            "                      AND f.link_status = 'confirmed')"
            " ORDER BY r.person_id, r.face_id").fetchall()],
        ))

    # FK invariant — person links naming a missing person. (With
    # foreign_keys=ON a writer cannot produce these; an external
    # writer with FKs off can.)
    findings.append(_finding(
        "dangling-person-id", "FAIL",
        [f"face #{fid} — person_id={pid} does not exist"
         for fid, pid in con.execute(
            "SELECT id, person_id FROM faces"
            " WHERE person_id IS NOT NULL"
            "   AND NOT EXISTS (SELECT 1 FROM persons p WHERE p.id = faces.person_id)"
            " ORDER BY id").fetchall()],
        ))
    findings.append(_finding(
        "dangling-provisional-id", "FAIL",
        [f"face #{fid} — provisional_person_id={pid} does not exist"
         for fid, pid in con.execute(
            "SELECT id, provisional_person_id FROM faces"
            " WHERE provisional_person_id IS NOT NULL"
            "   AND NOT EXISTS (SELECT 1 FROM persons p"
            "                    WHERE p.id = faces.provisional_person_id)"
            " ORDER BY id").fetchall()],
        ))

    # §4.59 — a provisional target that is soft-deleted is handled by
    # Revert (it mints a fresh UnknownN), so this is a warning, not a
    # failure.
    findings.append(_finding(
        "provisional-to-deleted", "WARN",
        [f"face #{fid} — provisional person #{pid} ({name}) is deleted"
         for fid, pid, name in con.execute(
            "SELECT f.id, f.provisional_person_id, p.name FROM faces f"
            " JOIN persons p ON p.id = f.provisional_person_id"
            " WHERE p.state = 'deleted' ORDER BY f.id").fetchall()],
        ))

    # §4.35 — every non-discarded rejected face lives on a bin
    # (canonical matcher: a non-family `Rejected<digit>…` name is an
    # ordinary person, so a rejected face on it counts as off-bin).
    # LEFT JOIN (#514): a rejected face with person_id NULL is off-bin
    # too — an inner join would silently drop it from the audit
    findings.append(_finding(
        "rejected-off-bin", "FAIL",
        [f"face #{fid} — rejected on #{pid} {name}"
         if pid is not None else f"face #{fid} — rejected with no person"
         for fid, pid, name in con.execute(
            "SELECT f.id, f.person_id, p.name FROM faces f"
            " LEFT JOIN persons p ON p.id = f.person_id"
            " WHERE f.link_status = 'rejected' AND f.state != 'discarded'"
            " ORDER BY f.id").fetchall()
         if pid is None or (name != "Rejected" and not is_rejected_cluster(name))],
        ))

    # #520 — derived-state agreement the DDL does not enforce: seq is
    # per (person, description_key) and description_key must mirror
    # COALESCE(description, ''). No UNIQUE/trigger by design
    # (schema-design §4); the audit is where a writer bug shows up.
    # #542 — scoped to OWNED faces: a NULL owner has no person
    # namespace, so grouping personless faces (discarded debris
    # released by a stale-shell sweep, which keeps its historical
    # name/seq labels) in one bucket is not a collision. Visible
    # personless faces are debris of their own (below).
    findings.append(_finding(
        "duplicate-seq", "FAIL",
        [f"person #{pid} description_key={dk!r} seq={seq} — {n} faces"
         for pid, dk, seq, n in con.execute(
            "SELECT person_id, description_key, seq, COUNT(*) FROM faces"
            " WHERE person_id IS NOT NULL"
            " GROUP BY person_id, description_key, seq"
            " HAVING COUNT(*) > 1 ORDER BY person_id, description_key, seq").fetchall()],
        ))
    # #542 — a VISIBLE face with no person is debris worth
    # surfacing (no writer legitimately leaves one: import_roll
    # always supplies an owner, the harvest relabel assigns a
    # non-NULL target). WARN, not FAIL: since #549 a zombie purge
    # discards the faces it owned, so this surfaces only legacy
    # orphans / FKs-off damage. Discarded personless
    # rows are the historical sweep residue above and stay silent.
    findings.append(_finding(
        "personless-visible", "WARN",
        [f"face #{fid} — visible with no person ({name}, {status})"
         for fid, name, status in con.execute(
            "SELECT id, name, link_status FROM faces"
            " WHERE person_id IS NULL AND state != 'discarded'"
            " ORDER BY id").fetchall()],
        ))
    findings.append(_finding(
        "description-key-divergence", "FAIL",
        [f"face #{fid} — description_key={dk!r} but description={desc!r}"
         for fid, dk, desc in con.execute(
            "SELECT id, description_key, description FROM faces"
            " WHERE description_key != COALESCE(description, '') ORDER BY id").fetchall()],
        ))

    # §4.60 — soft-deleted persons hide their faces: legal, but the
    # snapshot reports their counts as 0, so surface it.
    findings.append(_finding(
        "deleted-persons", "WARN",
        [f"#{pid} {name} — {hidden} hidden face(s)"
         for pid, name, hidden in con.execute(
            "SELECT p.id, p.name,"
            "  (SELECT COUNT(*) FROM faces f WHERE f.person_id = p.id"
            "     AND f.state != 'discarded')"
            " FROM persons p WHERE p.state = 'deleted'"
            "   AND EXISTS (SELECT 1 FROM faces f WHERE f.person_id = p.id"
            "                AND f.state != 'discarded')"
            " ORDER BY p.id").fetchall()],
        ))

    # Reserved names a writer should never have created: a non-numeric
    # `Unknown*` name, or the legacy exact-name bin (pre-split).
    def _reserved(name: str) -> bool:
        if name.lower() == "rejected":
            return True
        return (name.lower().startswith("unknown")
                and not (name.startswith("Unknown")
                         and name[7:].isdigit()))
    findings.append(_finding(
        "reserved-names", "WARN",
        [f"#{pid} {name} ({state})" for pid, name, state in con.execute(
            "SELECT id, name, state FROM persons ORDER BY id").fetchall()
         if _reserved(name)],
        ))

    # #491 — duplicate names. Case-fold, as the Merge Similar Persons
    # triage does (gui-design §4.35); the importer's deliberate `X 2`
    # generations are distinct names, so only identical folds group.
    # WARN: duplicates are sometimes legitimate, not an invariant break.
    by_name: dict[str, list[tuple[int, str]]] = {}
    for pid, name in con.execute(
            "SELECT id, name FROM persons ORDER BY id").fetchall():
        by_name.setdefault(name.casefold(), []).append((pid, name))
    findings.append(_finding(
        "duplicate-names", "WARN",
        [f"{group[0][1]!r} — {len(group)} persons: "
         + ", ".join(f"#{pid}" for pid, _ in group)
         for group in by_name.values() if len(group) > 1],
        ))

    # #491 — the last word from SQLite itself, on every run. Both pragmas
    # are read-only; any integrity message other than "ok", or any FK
    # violation row, is a FAIL and closes the report.
    integ = [f"integrity: {r[0]}" for r in con.execute(
        "PRAGMA integrity_check").fetchall() if r[0] != "ok"]
    fk = [f"fk: {r[0]} rowid={r[1]} parent={r[2]} fkid={r[3]}"
          for r in con.execute("PRAGMA foreign_key_check").fetchall()]
    findings.append(_finding("sqlite-integrity", "FAIL", integ + fk))

    return findings


def print_findings(findings: list[Finding]) -> None:
    """The findings are the requested data (§10.6) — every row always
    printed, never suppressed or truncated by `-q`."""
    for f in findings:
        if f.count == 0:
            continue
        print(f"{f.severity}: {f.key} — {f.count}", flush=True)
        for row in f.rows:
            print(f"    {row}", flush=True)


def _tally(findings: list[Finding]) -> tuple[int, int]:
    fails = sum(f.count for f in findings if f.severity == "FAIL")
    warns = sum(f.count for f in findings if f.severity == "WARN")
    return fails, warns


# ---------------------------------------------------------------- --fix

def backup(con: sqlite3.Connection, db: Path,
           ui: cli_console.Console) -> Path:
    """Full copy next to the database, taken BEFORE the first write
    (sqlite backup API — consistent even with a hot -wal)."""
    ts = time.strftime("%Y%m%d-%H%M%S")
    dest = db.with_name(f"{db.name}.pre-consistency-{ts}")
    ui.status(f"backup    → {dest.name}")
    try:
        with sqlite3.connect(dest) as dst:
            con.backup(dst)
    except BaseException:
        dest.unlink(missing_ok=True)
        raise
    if not dest.is_file() or dest.stat().st_size == 0:
        dest.unlink(missing_ok=True)
        sys.exit(f"backup failed (missing or empty: {dest}) — nothing was changed")
    return dest


def vacuum(con: sqlite3.Connection, ui: cli_console.Console, when: str) -> None:
    """VACUUM outside any transaction — `--fix` only, so the default
    read-only audit never rewrites the file."""
    ui.status(f"vacuum     → {when} sweep")
    con.execute("VACUUM")


def do_fix(db: Path, ui: cli_console.Console,
           fix: bool = False, purge_deleted: bool = False,
           recover_refs: bool = False, discard_refs: bool = False) -> dict[str, object]:
    """Write path: reclaim stale shells (`--fix`, the §4.27 sweep,
    #489), hard-delete zombies (`--purge-deleted`, §4.60 — #549: their
    owned faces become discarded residue), and/or clean invalid person
    references (`--recover-person-refs` / `--discard-person-refs`,
    #550). Backup first, VACUUM before and after, one transaction,
    integrity + FK verification after. With no target present, writes
    nothing."""
    con = sqlite3.connect(db, timeout=5.0, isolation_level=None)  # explicit BEGIN only
    try:
        con.execute("PRAGMA busy_timeout = 5000")
        con.execute("PRAGMA foreign_keys = ON")
        # FK violations present BEFORE the write — pre-existing damage the
        # write did not cause (e.g. a dangling person_id the cleanup flags
        # have not been run for yet). The verification below only fails on
        # violations the write INTRODUCED, so an unrelated pre-existing
        # dangling ref does not make a successful purge look like a failure.
        fk_before = len(con.execute("PRAGMA foreign_key_check").fetchall())
        shells = stale_shell_ids(con) if fix else []
        zombies = deleted_person_ids(con) if purge_deleted else []
        refs = recover_refs or discard_refs
        ref_invalid, ref_dangling, ref_stale = _ref_targets(con) if refs else (0, 0, 0)
        if not shells and not zombies and not (refs and (ref_invalid or ref_dangling or ref_stale)):
            return {"stale_shells": 0, "purged": 0, "discarded_faces": 0,
                    "recovered": 0, "refs_discarded": 0, "released_provisional": 0}
        dest = backup(con, db, ui)
        vacuum(con, ui, "before")
        con.execute("BEGIN")
        try:
            if shells:
                _release_refs(con, shells, True)
                marks = ",".join("?" * len(shells))
                # dependents explicitly, not only via the FK cascade —
                # a connection without foreign_keys=ON would orphan
                # these rows (Rust delete paths, mirrored)
                con.execute(f"DELETE FROM person_groups WHERE person_id IN ({marks})", shells)
                con.execute(f"DELETE FROM person_refcrops WHERE person_id IN ({marks})", shells)
                con.execute(f"DELETE FROM persons WHERE id IN ({marks})", shells)
            # purge first, so its discarded debris is never re-owned (#550)
            discarded_faces = purge_zombies(con, zombies)
            recovered = refs_discarded = released_prov = 0
            if refs:
                recovered, refs_discarded, released_prov = clean_person_refs(con, recover=recover_refs)
            con.execute("COMMIT")
        except BaseException:
            con.execute("ROLLBACK")
            raise
        vacuum(con, ui, "after")
        integ = con.execute("PRAGMA integrity_check").fetchone()[0]
        fk_after = len(con.execute("PRAGMA foreign_key_check").fetchall())
        if integ != "ok" or fk_after > fk_before:
            raise RuntimeError(
                f"post-fix verification failed after commit: integrity={integ}, "
                f"fk_violations={fk_after} (was {fk_before} before the write); "
                f"backup: {dest.name}")
        return {"stale_shells": len(shells), "purged": len(zombies),
                "discarded_faces": discarded_faces, "recovered": recovered,
                "refs_discarded": refs_discarded, "released_provisional": released_prov,
                "backup": dest.name}
    finally:
        con.close()


# ---------------------------------------------------------------- main

def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        prog="check_consistency.py",
        description="read-only consistency audit of a faces.db (#491) — "
                    "the default run is a dry run that prints all findings; "
                    "--fix reclaims stale shells, --purge-deleted hard-deletes "
                    "zombies (soft-deleted persons), --recover-person-refs / "
                    "--discard-person-refs clean invalid person references, "
                    "all backup first")
    ap.add_argument("db", nargs="?", type=Path, default=None,
                    help="database to check (default: FACES_DB from .env)")
    ap.add_argument("--fix", action="store_true",
                    help="reclaim stale shells (§4.27), backup first")
    ap.add_argument("--purge-deleted", action="store_true",
                    help="hard delete zombies — persons with state='deleted' "
                         "(§4.60); their owned faces become discarded residue "
                         "(#549); backup first; combinable with --fix")
    ap.add_argument("--recover-person-refs", action="store_true",
                    help="recover faces with invalid person references "
                         "(personless-visible / dangling-person-id, #550): "
                         "mint a fresh UnknownN (or a RejectedN bin for "
                         "rejected faces) per face; backup first")
    ap.add_argument("--discard-person-refs", action="store_true",
                    help="discard the faces with invalid person references "
                         "(#550); backup first")
    ap.add_argument("-q", "--quiet", action="store_true",
                    help="hide only status lines; header, all findings, "
                         "errors and final summary are still printed")
    args = ap.parse_args(argv)
    if args.recover_person_refs and args.discard_person_refs:
        ap.error("--recover-person-refs and --discard-person-refs are mutually exclusive")
    ui = cli_console.Console(quiet=args.quiet)

    db = args.db if args.db is not None else default_db()
    ui.header("check_consistency.py — faces.db consistency audit (#491)",
              f"database  : {db}",
              f"mode      : " + (" ".join(
                  flag for flag, on in (
                      ("--fix (stale shells, backup first)", args.fix),
                      ("--purge-deleted (zombies, backup first)", args.purge_deleted),
                      ("--recover-person-refs (mint owners, backup first)", args.recover_person_refs),
                      ("--discard-person-refs (discard faces, backup first)", args.discard_person_refs))
                      if on) or "read-only"))
    if not db.is_file():
        ui.error(f"no database at {db}")
        ui.summary(f"{db}: no database — nothing checked")
        return 1

    con = dbutil.open_ro(db)
    try:
        try:
            row = con.execute("SELECT version FROM schema_version").fetchone()
        except sqlite3.Error:
            row = None
        if row is None or row[0] != dbutil.SCHEMA_VERSION:
            got = row[0] if row else "missing"
            ui.error(f"{db} schema v{got}: expected v{dbutil.SCHEMA_VERSION} "
                     "— refusing (the app gate, schema-design §5)")
            ui.summary(f"{db}: schema gate refused — nothing checked")
            return 1
        ui.status(f"schema v{row[0]} — checking …")
        findings = collect_checks(con)
    finally:
        con.close()

    print_findings(findings)
    fails, warns = _tally(findings)

    # #550: the invalid-person-reference findings state their clean-up
    # path — the flag pair is the remediation (always printed, -q or not)
    ref_keys = ("personless-visible", "dangling-person-id",
                "dangling-provisional-id", "provisional-to-deleted")
    if any(f.count and f.key in ref_keys for f in findings):
        ui.always("invalid person references — clean up with "
                  "--recover-person-refs (mint fresh owners) or "
                  "--discard-person-refs (discard the faces), backup first")

    write_path = (args.fix or args.purge_deleted
                  or args.recover_person_refs or args.discard_person_refs)
    if write_path:
        try:
            stats = do_fix(db, ui, fix=args.fix, purge_deleted=args.purge_deleted,
                           recover_refs=args.recover_person_refs,
                           discard_refs=args.discard_person_refs)
        except (sqlite3.Error, RuntimeError, OSError) as exc:
            ui.error(f"write path FAILED: {exc} — pre-commit errors roll back; "
                     "post-commit verification failures keep the backup")
            ui.summary(f"{db}: write path failed")
            return 1
        if (stats["stale_shells"] or stats["purged"] or stats["recovered"]
                or stats["refs_discarded"] or stats["released_provisional"]):
            parts = []
            if stats["stale_shells"]:
                parts.append(f"swept {stats['stale_shells']} stale shell(s)")
            if stats["purged"]:
                parts.append(f"purged {stats['purged']} deleted person(s)")
            if stats["discarded_faces"]:
                parts.append(f"discarded {stats['discarded_faces']} face(s) with the purge")
            if stats["recovered"]:
                parts.append(f"recovered {stats['recovered']} face(s)")
            if stats["refs_discarded"]:
                parts.append(f"discarded {stats['refs_discarded']} invalid-person face(s)")
            if stats["released_provisional"]:
                parts.append(f"released {stats['released_provisional']} stale provisional ref(s)")
            ui.status(", ".join(parts) + " — re-checking …")
            con = dbutil.open_ro(db)
            try:
                findings = collect_checks(con)
            finally:
                con.close()
            print_findings(findings)
            fails, warns = _tally(findings)
            ui.summary(
                f"{db}: " + ", ".join(parts) +
                f" (backup: {stats['backup']}); re-check: {fails} FAIL, {warns} WARN")
            return 1 if fails else 0  # the write-path summary is the closing line
        else:
            nothing = []
            if args.fix:
                nothing.append("no stale shells")
            if args.purge_deleted:
                nothing.append("no deleted persons")
            if args.recover_person_refs or args.discard_person_refs:
                nothing.append("no invalid person references")
            ui.summary(f"{db}: nothing to write ({', '.join(nothing)}) "
                       f"({fails} FAIL, {warns} WARN)")

    if fails:
        ui.summary(f"{db}: {fails} FAIL, {warns} WARN — see findings above")
        rc = 1
    else:
        ui.summary(f"{db}: clean ({warns} WARN)" if warns else f"{db}: clean")
        rc = 0
    if not write_path:
        ui.summary(
            "this is a dry run only — consider making a backup "
            "before rerunning with a write flag "
            "(--fix / --purge-deleted / --recover-person-refs / --discard-person-refs)")
    return rc


if __name__ == "__main__":
    sys.exit(main())
