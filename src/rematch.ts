// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.62 — rematch helpers: the eligible-face predicate the surfaces use
// to enable/disable the `⇄` entry, and the info-toast wording. Pure
// functions, unit-pinned in rematch.test.ts; the backend re-checks
// eligibility (embeddings included) and remains the authority.

import type { Face, Person, RematchTarget } from "./api";

// The reserved `Unknown` prefix (§4.35) is a NAMING rule the backend
// enforces in SQL (`LIKE 'Unknown%'` for the corpus, the sweep's shells).
// #446 took it out of eligibility, so the frontend has no predicate for it
// any more — the helper that used to live here is gone rather than left dead.

/** provisional OR rejected (since gui-design 32.13), not discarded,
    owned by an ACTIVE person — `UnknownN`, named or `RejectedN` (#446).
    The reference corpus may have grown since the roll was imported,
    so a face already sitting on a named person — or already rejected
    onto a bin — is exactly the case worth re-judging; a matched
    rejected face moves as a provisional proposal (un-rejecting it).
    The backend re-checks eligibility and stays the authority; it also
    skips a face whose best match is the person AND appearance group it
    already has (a no-op, §4.47). */
export function isRematchEligible(face: Face, person: Person | undefined): boolean {
  return (
    (face.link_status === "provisional" || face.link_status === "rejected") &&
    face.state !== "discarded" &&
    person != null &&
    person.state !== "deleted"
  );
}

/** the tree menu's COARSE gate: offered when ANY targeted person is active
    and holds provisional or rejected faces (§4.62 — the eligible subset
    is judged at click time, so a mixed multi-selection is not wholly
    greyed out). #446: the owner's NAME is not part of it — a named
    person's pending faces are re-judgeable too; since 32.13 a bin's
    rejected faces are too. */
export function rematchOffered(
  personIds: readonly number[],
  personsById: ReadonlyMap<number, Person>
): boolean {
  return personIds.some((id) => {
    const p = personsById.get(id);
    return p != null && p.state !== "deleted" && p.counts.provisional + p.counts.rejected > 0;
  });
}

/** the eligible subset of `ids` — the surfaces' enabled predicate; the
    backend additionally skips faces without a usable embedding. */
export function rematchableFaceIds(
  ids: readonly number[],
  facesById: ReadonlyMap<number, Face>,
  personsById: ReadonlyMap<number, Person>
): number[] {
  return ids.filter((id) => {
    const face = facesById.get(id);
    if (!face) return false;
    const person = face.person_id == null ? undefined : personsById.get(face.person_id);
    return isRematchEligible(face, person);
  });
}

/** the quiet info toast: `matched 7 of 12 — Alice 5, Bob 2`; the target
    list is capped at three names, then `P persons` (§4.62). */
export function rematchMessage(
  considered: number,
  matched: number,
  byPerson: readonly RematchTarget[]
): string {
  const base = `matched ${matched} of ${considered}`;
  if (matched === 0 || byPerson.length === 0) return base;
  const shown = byPerson.slice(0, 3).map((t) => `${t.name} ${t.count}`);
  if (byPerson.length > 3) shown.push(`${byPerson.length} persons`);
  return `${base} — ${shown.join(", ")}`;
}
