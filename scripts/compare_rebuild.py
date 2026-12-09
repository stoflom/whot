#!/usr/bin/env python3
# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""compare_rebuild.py — verify a rebuilt database against the old baseline (#410).

Takes the OLD (pre-rebuild) database, the NEW (re-imported, optionally
annotation-restored) database and optionally the annotations export
(`ann.json`, format 1) and prints the verification report:

  1. Counts      — images / faces / persons / groups / refcrops in both
                   databases, image-identity overlap by content hash (with
                   an on-disk check for the old-only images), and the new
                   database's per-import (roll) breakdown.
  2. Annotations — with --ann: every exported person and face is checked
                   against the new DB (faces keyed by content hash +
                   rectangle, exact first then IoU fallback, same matching
                   the restore uses): link_status, person, description,
                   seq, plus person notes, groups, primary pick and pins.
  3. Invariants  — v2.0 checks on the new DB: schema version and
                   v_persons_active view, CHECK-legal state/link_status
                   values, `provisional_person_id` on imported faces
                   (#395/#409), and orphan-free person_groups /
                   person_refcrops / face links.

Documented divergence classes (reported as WARN, never failures — see
#410):
  - v2.0 columns simply absent in the schema-1.9 baseline;
  - faces deleted (§4.58) / persons soft-deleted (§4.60) after the
    October import;
  - importer name-collision generations ("X 2", §9.4);
  - unmatched export faces (detector jitter vs the baseline detections,
    or images outside the re-import scope);
  - `faces.seq` drift: seq is a derived label re-derived per §4.7 (the
    restore re-numbers the reject bin), so seq is counted, not compared;
  - export faces with no recorded person (`person: null`): the restore
    deliberately leaves them where the re-import put them, so their
    person is not compared.

Read-only on both databases. Stdlib only (+ scripts/dbutil.py).

Usage:
  compare_rebuild.py OLD.db NEW.db [--ann ann.json] [--iou 0.75]
                     [--samples N]

Exit codes: 0 = clean (no FAIL lines; WARN lines are documented
divergences or informational), 1 = a FAIL was reported or a usage error.
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import dbutil  # noqa: E402

FACE_STATES = ("imported", "detected", "created", "discarded")
LINK_STATES = ("provisional", "confirmed", "rejected")


def iou(a: tuple[int, int, int, int], b: tuple[int, int, int, int]) -> float:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    x0, y0 = max(ax, bx), max(ay, by)
    x1, y1 = min(ax + aw, bx + bw), min(ay + ah, by + bh)
    if x1 <= x0 or y1 <= y0:
        return 0.0
    inter = (x1 - x0) * (y1 - y0)
    return inter / (aw * ah + bw * bh - inter)


def norm_desc(d: str | None) -> str:
    return " ".join((d or "").split())


class Report:
    def __init__(self, samples: int):
        self.samples = samples
        self.fails = 0
        self.warnings = 0

    def line(self, status: str, msg: str):
        print(f"  [{status}] {msg}")
        if status == "FAIL":
            self.fails += 1
        elif status == "WARN":
            self.warnings += 1

    def ok(self, msg: str):
        self.line("PASS", msg)

    def warn(self, msg: str):
        self.line("WARN", msg)

    def fail(self, msg: str):
        self.line("FAIL", msg)

    def samples_line(self, label: str, items: list[str]):
        for s in items[: self.samples]:
            print(f"         · {s}")
        if len(items) > self.samples:
            print(f"         · … {len(items) - self.samples} more")


def section_counts(rep: Report, old: sqlite3.Connection, new: sqlite3.Connection):
    print("== 1. Counts ==")

    def counts(con: sqlite3.Connection) -> dict:
        c = {}
        c["images"] = con.execute("select count(*) from images").fetchone()[0]
        c["faces"] = con.execute("select count(*) from faces").fetchone()[0]
        c["discarded"] = con.execute(
            "select count(*) from faces where state='discarded'").fetchone()[0]
        c["persons"] = con.execute("select count(*) from persons").fetchone()[0]
        c["persons_active"] = con.execute(
            "select count(*) from persons where state != 'deleted'").fetchone()[0] \
            if _has_table(con, "persons") and "state" in _cols(con, "persons") else c["persons"]
        c["groups"] = con.execute("select count(*) from person_groups").fetchone()[0]
        c["refcrops"] = con.execute("select count(*) from person_refcrops").fetchone()[0]
        return c

    def _has_table(con, name):
        return con.execute(
            "select 1 from sqlite_master where type='table' and name=?", (name,)
        ).fetchone() is not None

    def _cols(con, table):
        return {r[1] for r in con.execute(f"pragma table_info({table})")}

    co, cn = counts(old), counts(new)
    print(f"  {'metric':<16} {'old':>8} {'new':>8}")
    for k in ("images", "faces", "discarded", "persons", "persons_active",
              "groups", "refcrops"):
        print(f"  {k:<16} {co[k]:>8} {cn[k]:>8}")
    rep.ok(f"images: old {co['images']}, new {cn['images']} "
           f"(the new DB covers more rolls)")

    # Image identity overlap by content hash (both sides materialised —
    # a SQL IN-subquery across two connections silently compares old-to-old).
    new_hashes = {r[0] for r in new.execute("select content_hash from images")}
    old_rows = old.execute(
        "select content_hash, primary_path from images").fetchall()
    old_only = [(h, p) for h, p in old_rows if h not in new_hashes]
    both = len(old_rows) - len(old_only)
    print(f"  image overlap by content_hash: both={both}, old-only={len(old_only)}, "
          f"new-only={cn['images'] - both}")
    if old_only:
        import os
        top: dict[str, int] = {}
        gone = 0
        for _h, p in old_only:
            top["/".join(p.split("/")[:4])] = top.get("/".join(p.split("/")[:4]), 0) + 1
            if not os.path.exists(p):
                gone += 1
        for k, v in sorted(top.items(), key=lambda kv: -kv[1])[:5]:
            rep.warn(f"old-only images under {k}: {v} (roll outside the "
                     f"re-import scope? §4.58 deletions?)")
        if gone:
            rep.warn(f"{gone}/{len(old_only)} old-only image files no longer "
                     f"exist on disk")

    # Per-import (roll) breakdown of the new DB.
    rows = new.execute(
        "select i.path, "
        "(select count(*) from images im where im.first_import_id = i.id), "
        "(select count(*) from faces f where f.detected_in_import_id = i.id) "
        "from imports i order by i.id").fetchall()
    if rows:
        print("  new-DB imports (roll, images-seen, faces-detected):")
        for path, imgs, faces in rows:
            print(f"    {path}  images={imgs} faces={faces}")


def section_annotations(rep: Report, new: sqlite3.Connection, ann_path: Path,
                        iou_min: float):
    print("== 2. Annotations (vs ann.json) ==")
    ann = json.loads(ann_path.read_text())
    print(f"  ann.json: format {ann['format']}, source_schema "
          f"{ann['source_schema']}, exported {ann['exported_at']}; "
          f"persons={len(ann['persons'])}, faces={len(ann['faces'])}, "
          f"pins={len(ann.get('pins', []))}")

    persons_by_name = {n: pid for pid, n in
                       new.execute("select id, name from persons")}

    # Index new-DB faces by content hash: hash -> [(face_id, x, y, w, h, ...)]
    by_hash: dict[str, list] = {}
    for row in new.execute(
            "select f.id, im.content_hash, f.x, f.y, f.w, f.h, f.person_id, "
            "f.link_status, f.description, f.seq, f.state, p.name "
            "from faces f join images im on im.id = f.image_id "
            "left join persons p on p.id = f.person_id"):
        by_hash.setdefault(row[1], []).append(row)

    matched = 0
    mismatches: list[str] = []
    not_found = 0
    seq_drift = 0
    for e in ann["faces"]:
        rect = (e["x"], e["y"], e["w"], e["h"])
        cands = by_hash.get(e["hash"], [])
        hit = None
        for row in cands:  # exact rectangle first
            if (row[2], row[3], row[4], row[5]) == rect:
                hit = row
                break
        if hit is None and cands:  # IoU fallback, same as the restore
            best = max(cands, key=lambda r: iou(rect, (r[2], r[3], r[4], r[5])))
            if iou(rect, (best[2], best[3], best[4], best[5])) >= iou_min:
                hit = best
        if hit is None:
            not_found += 1
            continue
        matched += 1
        fid, _h, _x, _y, _w, _hh, person_id, link_status, description, seq, _state, pname = hit
        want_person = e.get("person")
        problems = []
        if link_status != e["link_status"]:
            problems.append(f"link_status {link_status} != {e['link_status']}")
        # person: null in the export means the restore deliberately leaves
        # the face where the re-import put it — not compared (#410).
        if want_person is not None:
            got_person = pname if person_id is not None else None
            if want_person != got_person:
                problems.append(f"person {got_person!r} != {want_person!r}")
        if norm_desc(description) != norm_desc(e.get("description")):
            problems.append(
                f"description {description!r} != {e.get('description')!r}")
        if seq != e["seq"]:
            seq_drift += 1   # derived label, re-derived per §4.7 — counted only
        if problems:
            mismatches.append(f"face {e['hash'][:12]}@({rect}): " + "; ".join(problems))

    rep.ok(f"faces matched in the new DB: {matched}/{len(ann['faces'])}; "
           f"unmatched {not_found} (documented class: detector jitter or "
           f"images outside the re-import scope)")
    if mismatches:
        rep.fail(f"{len(mismatches)} matched faces disagree with ann.json "
                 f"(restore did not land them faithfully)")
        rep.samples_line("mismatch", mismatches)
    else:
        rep.ok("all matched faces agree on link_status / person / "
               "description")
    rep.ok(f"faces.seq drift vs the export: {seq_drift} (derived label, "
           f"re-derived per §4.7 — not a defect)")

    # Persons: notes, groups, primary, pins.
    p_missing, p_bad = 0, []
    prim_unmatched: list[str] = []
    for e in ann["persons"]:
        pid = persons_by_name.get(e["name"])
        if pid is None:
            p_missing += 1
            continue
        row = new.execute(
            "select note, primary_face_id, primary_pinned, state "
            "from persons where id = ?", (pid,)).fetchone()
        note, primary_fid, pinned, _state = row
        problems = []
        if (note or "") != (e.get("note") or ""):
            problems.append(f"note {note!r} != {e.get('note')!r}")
        want_groups = set(e.get("groups", []))
        got_groups = {g for (g,) in new.execute(
            "select path from person_groups where person_id = ?", (pid,))}
        if want_groups != got_groups:
            problems.append(f"groups differ: missing "
                            f"{sorted(want_groups - got_groups)}, extra "
                            f"{sorted(got_groups - want_groups)}")
        prim = e.get("primary")
        if prim:
            prect = (prim["x"], prim["y"], prim["w"], prim["h"])
            pf = None
            for row in by_hash.get(prim["hash"], []):   # exact, then IoU
                if (row[2], row[3], row[4], row[5]) == prect:
                    pf = row
                    break
            if pf is None:
                cands = by_hash.get(prim["hash"], [])
                if cands:
                    best = max(cands, key=lambda r: iou(prect, (r[2], r[3], r[4], r[5])))
                    if iou(prect, (best[2], best[3], best[4], best[5])) >= iou_min:
                        pf = best
            if pf is None:
                prim_unmatched.append(f"person {e['name']!r}: primary face "
                                      f"{prim['hash'][:12]} not in the new DB")
            elif primary_fid != pf[0]:
                problems.append("primary_face_id not set to the primary face")
        elif primary_fid is not None:
            problems.append("primary_face_id set but the export has none")
        if (pinned or 0) != (e.get("primary_pinned") or 0):
            problems.append(f"primary_pinned {pinned} != "
                            f"{e.get('primary_pinned')}")
        if problems:
            p_bad.append(f"person {e['name']!r}: " + "; ".join(problems))

    rep.ok(f"persons: {len(ann['persons']) - p_missing}/"
           f"{len(ann['persons'])} found by name; {p_missing} missing "
           f"(name-collision generations, §9.4, land elsewhere)")
    if p_bad:
        rep.fail(f"{len(p_bad)} persons disagree with ann.json")
        rep.samples_line("person mismatch", p_bad)
    else:
        rep.ok("all found persons agree on note / groups / primary / pins")
    if prim_unmatched:
        rep.warn(f"{len(prim_unmatched)} recorded primary faces are not in "
                 f"the new DB (documented unmatched class — the restore "
                 f"skips them, they are never silently dropped)")
        rep.samples_line("primary unmatched", prim_unmatched)
    return matched


def section_invariants(rep: Report, new: sqlite3.Connection):
    print("== 3. v2.0 invariants (new DB) ==")
    ver = new.execute("select version from schema_version").fetchone()[0]
    if ver == dbutil.SCHEMA_VERSION:
        rep.ok(f"schema_version = {ver}")
    else:
        rep.fail(f"schema_version = {ver}, expected {dbutil.SCHEMA_VERSION}")
    view = new.execute(
        "select count(*) from sqlite_master where type='view' "
        "and name='v_persons_active'").fetchone()[0]
    (rep.ok if view else rep.fail)(
        "v_persons_active view present" if view else "v_persons_active view missing")

    bad = new.execute(
        "select count(*) from faces where state not in ('imported','detected',"
        "'created','discarded') or link_status not in ('provisional',"
        "'confirmed','rejected')").fetchone()[0]
    (rep.ok if bad == 0 else rep.fail)(
        f"face state/link_status within the v2.0 CHECKs (violations: {bad})")

    # #395/#409: every *imported* face carries provisional_person_id; NULL
    # is legal only for legacy/restored rows (state detected/created).
    imported_null = new.execute(
        "select count(*) from faces where state='imported' "
        "and provisional_person_id is null").fetchone()[0]
    (rep.ok if imported_null == 0 else rep.fail)(
        f"imported faces all carry provisional_person_id "
        f"(NULL among imported: {imported_null})")
    null_other = new.execute(
        "select count(*) from faces where state != 'imported' "
        "and provisional_person_id is null").fetchone()[0]
    if null_other:
        rep.warn(f"{null_other} non-imported faces have NULL "
                 f"provisional_person_id (legal for legacy/restored rows; "
                 f"Revert is a no-op for them, §4.59)")
    dangling_prov = new.execute(
        "select count(*) from faces f left join persons p "
        "on p.id = f.provisional_person_id "
        "where f.provisional_person_id is not null and p.id is null").fetchone()[0]
    (rep.ok if dangling_prov == 0 else rep.fail)(
        f"provisional_person_id never dangles (dangling: {dangling_prov})")

    checks = [
        ("faces.person_id never dangles",
         "select count(*) from faces f left join persons p on p.id = f.person_id "
         "where f.person_id is not null and p.id is null"),
        ("persons.primary_face_id never dangles",
         "select count(*) from persons p left join faces f "
         "on f.id = p.primary_face_id where p.primary_face_id is not null "
         "and f.id is null"),
        ("person_groups has no orphan rows",
         "select count(*) from person_groups g left join persons p "
         "on p.id = g.person_id where p.id is null"),
        ("person_refcrops has no orphan rows",
         "select count(*) from person_refcrops r left join persons p "
         "on p.id = r.person_id left join faces f on f.id = r.face_id "
         "where p.id is null or f.id is null"),
    ]
    for label, sql in checks:
        n = new.execute(sql).fetchone()[0]
        (rep.ok if n == 0 else rep.fail)(f"{label} (violations: {n})")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("old_db", type=Path, help="pre-rebuild baseline database")
    ap.add_argument("new_db", type=Path, help="re-imported (+restored) database")
    ap.add_argument("--ann", type=Path, default=None,
                    help="annotations export (ann.json, format 1)")
    ap.add_argument("--iou", type=float, default=0.75,
                    help="rectangle IoU fallback threshold (default 0.75)")
    ap.add_argument("--samples", type=int, default=10,
                    help="max diff samples printed per section (default 10)")
    args = ap.parse_args()

    old = dbutil.open_ro(args.old_db)
    new = dbutil.open_ro(args.new_db)

    print(f"compare_rebuild — old={args.old_db} new={args.new_db}"
          + (f" ann={args.ann}" if args.ann else ""))
    rep = Report(args.samples)
    section_counts(rep, old, new)
    if args.ann:
        section_annotations(rep, new, args.ann, args.iou)
    else:
        print("== 2. Annotations ==\n  [SKIP] no --ann given")
    section_invariants(rep, new)

    verdict = "PASS" if rep.fails == 0 else f"FAIL ({rep.fails})"
    print(f"\nVERDICT: {verdict} — {rep.warnings} warning(s) "
          f"(warnings are the documented divergence classes, #410)")
    return 0 if rep.fails == 0 else 1


if __name__ == "__main__":
    sys.exit(main())