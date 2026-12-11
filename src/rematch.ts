// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.62 — rematch helpers: the eligible-face predicate the surfaces use
// to enable/disable the `⇄` entry, and the info-toast wording. Pure
// functions, unit-pinned in rematch.test.ts; the backend re-checks
// eligibility (embeddings included) and remains the authority.

import type { Face, Person, RematchTarget } from "./api";

/** the reserved importer-cluster prefix (case-insensitive, §4.35) */
export function isUnknownName(name: string): boolean {
  return name.toLowerCase().startsWith("unknown");
}

/** provisional, not discarded, owned by an active `UnknownN` (§4.62). */
export function isRematchEligible(face: Face, person: Person | undefined): boolean {
  return (
    face.link_status === "provisional" &&
    face.state !== "discarded" &&
    person != null &&
    person.state !== "deleted" &&
    isUnknownName(person.name)
  );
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
