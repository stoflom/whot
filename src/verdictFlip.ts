// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// gui-design rule 45 — the optimistic verdict flip: the local,
// pre-IPC status change a verdict applies to the snapshot so the
// acted-upon cards respond the moment the click fires. The §219 delta
// overwrites the flipped rows with authoritative state on arrival;
// `restoreLinkStatus` rolls a failed verdict back.
//
// Flip rules mirror the backend (db.rs):
// accept → EVERY face in the scope becomes 'confirmed', rejected
// included (#480 D2 — a bin face confirms its link as-is, "these
// faces are this unknown-to-me person"; accept no longer skips
// rejected faces)
// reject → faces with link_status != 'rejected' become 'rejected',
// but ONLY faces whose person is a known, named person (#480 — the
// backend skips `UnknownN`/`RejectedN` origins; the flip mirrors the
// guard). Reject re-homes onto a `RejectedN` cluster person (§4.35) —
// the local flip does NOT
// re-home: it only marks the status, so the card's badge and
// buttons respond at once. The authoritative delta moves the
// rows, re-derives names, reseats and backfills primaries.)
//
// identity rule: only the flipped rows get new identities; every
// other face row (and every person) keeps its referential identity so
// memo(FaceCard) skips untouched cards.

import type { Face, Snapshot } from "./api";
import { isKnownPersonName } from "./personNames";

/** the verdict a flip applies — the destination `link_status` */
export type Verdict = "confirmed" | "rejected";

export interface FlipResult {
  /** the snapshot to render; `=== snap` when nothing flipped */
  next: Snapshot;
  /** the pre-flip rows, for rollback (empty when nothing flipped) */
  prior: Map<number, Face>;
}

/** Flip `ids`' `link_status` to `to` in `snap` (see the module header).
    Faces already at `to` are no-ops — no new identity, no rollback
    entry. A reject only flips faces whose person is a known, named
    person (#480 — the backend skips `UnknownN`/`RejectedN` origins).
    Accept flips every face, rejected included (#480 D2). */
export function flipLinkStatus(
  snap: Snapshot,
  ids: number[],
  to: Verdict,
): FlipResult {
  const idSet = new Set(ids);
  const prior = new Map<number, Face>();
  let changed = false;
  // the reject guard mirrors the backend's `rejectable_face_ids`: the
  // person names are read once per flip (the snapshot's own rows)
  const personById = new Map(snap.persons.map((p) => [p.id, p]));
  const faces = snap.faces.map((f) => {
    if (!idSet.has(f.id)) return f;
    if (f.link_status === to) return f; // no-op
    if (to === "rejected") {
      const p = f.person_id != null ? personById.get(f.person_id) : undefined;
      // #480: no identity claim to reject — the backend's INNER JOIN
      // drops personless faces too, so a missing person is skipped here
      if (p == null || !isKnownPersonName(p.name)) return f;
    }
    prior.set(f.id, f);
    changed = true;
    return { ...f, link_status: to };
  });
  return changed ? { next: { ...snap, faces }, prior } : { next: snap, prior };
}

/** Field equality over the whole IPC face row — the §219 delta replaces
    rows wholesale, so identity alone can't tell "our optimistic flip is
    still in place" from "an authoritative row landed with the same
    fields". */
function sameRow(a: Face, b: Face): boolean {
  return (
    a.id === b.id &&
    a.image_id === b.image_id &&
    a.person_id === b.person_id &&
    a.x === b.x &&
    a.y === b.y &&
    a.w === b.w &&
    a.h === b.h &&
    a.name === b.name &&
    a.seq === b.seq &&
    a.description === b.description &&
    a.confidence === b.confidence &&
    a.link_status === b.link_status &&
    a.state === b.state &&
    a.rotation === b.rotation &&
    a.import_id === b.import_id &&
    a.created_at === b.created_at
  );
}

/** Restore the pre-flip rows into `snap` (rollback of a failed
    verdict). #325 — GUARDED: a prior row is restored only when the
    current row is still exactly the row THIS flip produced (field-equal
    to `{...row, link_status: to}`) — i.e. nothing authoritative (a
    concurrent verdict's applied delta, an import delta, a
    focus/visibility `refreshIfChanged`) has touched the face since.
    An unconditional overwrite would revert those faces' statuses to
    pre-verdict values and the UI would disagree with the DB until the
    next full refresh; it also made overlapping verdicts' restores
    order-dependent. Id order is preserved — the Map is built from
    `snap.faces` and re-setting an existing key does not move it. `snap`
    is returned unchanged when `prior` is empty. */
export function restoreLinkStatus(
  snap: Snapshot,
  prior: Map<number, Face>,
  to: Verdict,
): Snapshot {
  if (prior.size === 0) return snap;
  const cur = new Map<number, Face>();
  for (const f of snap.faces) cur.set(f.id, f);
  const m = new Map<number, Face>();
  for (const f of snap.faces) m.set(f.id, f);
  for (const [id, row] of prior) {
    const c = cur.get(id);
    // skip when the face moved on: an authoritative row (or a different
    // verdict's flip) replaced ours, so rolling this verdict back must
    // not clobber it
    if (!c || !sameRow(c, { ...row, link_status: to })) continue;
    m.set(id, row);
  }
  return { ...snap, faces: [...m.values()] };
}
