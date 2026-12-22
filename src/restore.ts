// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.59/#495 — Restore (Revert) scope helpers. Restore is a general
// undo over a selection of FACES; a person selection merely expands
// to its associated faces. Accepted (confirmed) faces in scope need
// one confirmation — never one per face — and the helpers here keep
// the counting/subsetting pure and unit-pinned.
import type { Face } from "./api";

/** the faces a person-level Restore acts on: the person's faces that
    are still in the working view (discarded faces never reach the
    backend's scope filter — including them would bail the command) */
export function personRestoreFaceIds(faces: readonly Face[], personIds: readonly number[]): number[] {
  const wanted = new Set(personIds);
  return faces
    .filter((f) => f.person_id != null && wanted.has(f.person_id) && f.state !== "discarded")
    .map((f) => f.id);
}

/** how many faces of the scope are Accepted (confirmed verdicts) —
    the count the single Restore confirmation asks about */
export function acceptedInScope(ids: readonly number[], facesById: ReadonlyMap<number, Face>): number {
  let n = 0;
  for (const id of ids) {
    if (facesById.get(id)?.link_status === "confirmed") n++;
  }
  return n;
}

/** the scope minus its Accepted faces — what a declined confirmation
    restores */
export function withoutAccepted(ids: readonly number[], facesById: ReadonlyMap<number, Face>): number[] {
  return ids.filter((id) => facesById.get(id)?.link_status !== "confirmed");
}
