// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.30 — where an accept leaves the Review-mode context, plus the
// #459 drain advance.
//
// The accept plan is computed from the **pre-accept** sections and stays
// valid afterwards: accepting faces never changes another section's members
// (sections group provisional faces per importer person), and the acted
// section either keeps exactly the non-accepted faces or disappears.
//
// #459 — the hand-over and the drain advance walk the **#447 step list**
// (the tree's display order pruned to pending holders) — the same list
// ‹ › steps and the toolbar counts. The grid's sections follow the tree's
// display order too (#464), but the step list is the filter-pruned
// sequence the advance reaches, so the selection, the anchor, the reveal
// and the toolbar index always agree.

import type { Mode } from "./sections";

/** #532 — the drain advance arms only in Review. In Person mode a
    verdict (accept/reject/delete) that empties the focused person
    leaves the anchor on that person (rule 57) — the move is a
    Review-only context advance (§4.30), never a Person-mode one. */
export function drainAdvanceArmed(mode: Mode): boolean {
  return mode === "review";
}

export interface ReviewTarget {
  personId: number;
  faceIds: number[];
}

/** Accept & next: partial accept stays on the acted-on person (its
    remaining faces), a fully accepted person hands over to the next
    SURVIVING pending holder in the step list (all of its faces), and
    the last one clears the target (null). `actedKey` null/unknown ⇒ no
    anchor ⇒ null. A batch accept skips every person drained by the same
    act — the hand-over lands on the first holder that still holds faces
    the accept did not take. */
export function acceptAdvancePlan(
  sections: { key: string; faceIds: number[] }[],
  stepList: readonly number[],
  actedKey: string | null,
  acceptedIds: number[],
): ReviewTarget | null {
  const actedPid =
    actedKey != null && actedKey.startsWith("rev-")
      ? Number(actedKey.slice(4))
      : null;
  if (actedPid == null || !Number.isFinite(actedPid)) return null;
  const acted = sections.find((s) => s.key === actedKey);
  if (acted == null) return null;
  const accepted = new Set(acceptedIds);
  const remaining = acted.faceIds.filter((id) => !accepted.has(id));
  if (remaining.length > 0) {
    return { personId: actedPid, faceIds: remaining };
  }
  // fully accepted — hand over to the next SURVIVING pending holder in
  // the step list (the tree order the ‹ › stepper walks); persons the
  // same act drained are skipped
  const pos = stepList.indexOf(actedPid);
  if (pos === -1) return null;
  for (let i = pos + 1; i < stepList.length; i++) {
    const pid = stepList[i];
    const s = sections.find((x) => x.key === `rev-${pid}`);
    if (s == null) continue; // no section — never a hand-over target
    if (s.faceIds.some((id) => !accepted.has(id))) {
      return { personId: pid, faceIds: [...s.faceIds] };
    }
  }
  return null;
}

/** #459 — the drain advance target: when the anchored person left the
    review step list (a verdict drained it, a discard drained it, a
    remove deleted it), the focus moves to the first SURVIVING pending
    holder after the anchor's OLD step position. The scan walks the old
    list's order, so a batch act skips every drained/removed person in
    one move, and a seat that moved in the tree (a reject re-homes onto
    a RejectedN seat, an assign re-seats onto a named person) never
    resurrects a predecessor. `newList` is the refreshed step list
    (tree order ∩ pending — #447). Null: no survivor — Review ends
    without an anchor (the grid's empty state + the status Overview). */
export function drainAdvanceTarget(
  oldList: readonly number[],
  anchorId: number,
  newList: readonly number[],
): number | null {
  const pos = oldList.indexOf(anchorId);
  if (pos === -1) return null;
  const survivors = new Set(newList);
  for (let i = pos + 1; i < oldList.length; i++) {
    if (survivors.has(oldList[i])) return oldList[i];
  }
  return null;
}

/** #460 — where a RENAME lands the anchor in Review. The survivor (the
    renamed-in-place person, or the merge target when the name was
    taken) keeps the anchor while it still holds pending faces — rule
    57's unavoidable re-anchor ("the pane must keep showing the person
    the faces now belong to"). A drained survivor (a rename-in-place
    confirms every face, so the person itself is always drained; a merge
    target with no pending faces of its own is drained too) falls
    through to the drain walk from the anchor's OLD step position,
    skipping every drained/deleted person. Null: no survivor remains —
    Review ends without an anchor (the grid's empty state + the status
    Overview). Verdict paths pass a null survivor and walk unchanged. */
export function drainLanding(
  survivorId: number | null,
  oldList: readonly number[],
  anchorId: number,
  newList: readonly number[],
): number | null {
  if (survivorId != null && newList.includes(survivorId)) return survivorId;
  return drainAdvanceTarget(oldList, anchorId, newList);
}