// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.62 rematch helpers — the eligible-face predicate and toast wording.
// Run: npm test (vitest run)
import { describe, expect, it } from "vitest";
import type { Face, Person, RematchTarget } from "./api";
import {
  isRematchEligible,
  rematchableFaceIds,
  rematchMessage,
  rematchOffered,
} from "./rematch";

const face = (id: number, personId: number | null, over: Partial<Face> = {}): Face => ({
  id,
  image_id: 1,
  person_id: personId,
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  name: `p${personId}-${id}`,
  seq: id,
  description: null,
  confidence: 0.9,
  link_status: "provisional",
  state: "detected",
  rotation: 0, inversion: "none",
  import_id: null,
  created_at: "now",
  ...over,
});

const person = (id: number, over: Partial<Person> = {}): Person => ({
  id,
  name: `Unknown${id}`,
  state: "created",
  note: null,
  primary_face_id: null,
  primary_pinned: 0,
  created_at: "now",
  groups: ["New"],
  counts: { total: 1, provisional: 1, confirmed: 0, rejected: 0 },
  ...over,
});

describe("rematch eligibility (§4.62)", () => {
  it("accepts a provisional face of an active UnknownN person", () => {
    expect(isRematchEligible(face(1, 7), person(7))).toBe(true);
    expect(isRematchEligible(face(1, 7), person(7, { name: "unknown12" }))).toBe(true);
  });

  it("rejects confirmed and discarded faces", () => {
    expect(isRematchEligible(face(1, 7, { link_status: "confirmed" }), person(7))).toBe(false);
    expect(isRematchEligible(face(1, 7, { state: "discarded" }), person(7))).toBe(false);
  });

  it("32.13: accepts a rejected face of an active person, including a bin", () => {
    expect(
      isRematchEligible(
        face(1, 7, { link_status: "rejected" }),
        person(7, { name: "Rejected10" })
      )
    ).toBe(true);
    expect(
      isRematchEligible(face(1, 7, { link_status: "rejected" }), person(7, { name: "Alice" }))
    ).toBe(true);
    expect(
      isRematchEligible(
        face(1, 7, { link_status: "rejected", state: "discarded" }),
        person(7, { name: "Rejected10" })
      )
    ).toBe(false);
    expect(
      isRematchEligible(
        face(1, 7, { link_status: "rejected" }),
        person(7, { state: "deleted", name: "Rejected10" })
      )
    ).toBe(false);
  });

  it("#446: accepts a provisional face of an active NAMED person too", () => {
    // the reference corpus may have grown since the roll was imported, so a
    // face already sitting on a named person is re-judgeable
    expect(isRematchEligible(face(1, 7), person(7, { name: "Alice" }))).toBe(true);
    expect(isRematchEligible(face(1, 7), person(7, { name: "Chris+baby" }))).toBe(true);
  });

  it("rejects soft-deleted owners and missing owners", () => {
    expect(isRematchEligible(face(1, 7), person(7, { state: "deleted" }))).toBe(false);
    expect(isRematchEligible(face(1, 7, { state: "discarded" }), person(7, { name: "Alice" }))).toBe(false);
    expect(isRematchEligible(face(1, 7), undefined)).toBe(false);
    expect(isRematchEligible(face(1, null), undefined)).toBe(false);
  });

  it("filters a mixed scope to the eligible faces", () => {
    const faces = new Map<number, Face>([
      [1, face(1, 7)],
      [2, face(2, 7, { link_status: "confirmed" })],
      [3, face(3, 8)],
      [4, face(4, 9, { state: "discarded" })],
      [5, face(5, 10, { link_status: "rejected" })],
    ]);
    const persons = new Map<number, Person>([
      [7, person(7)],
      [8, person(8, { name: "Alice" })],
      [9, person(9, { state: "deleted" })],
      [10, person(10, { name: "Rejected10" })],
    ]);
    // #446/32.13: named (8) and rejected-bin (10) owners are eligible;
    // the confirmed face (2), the discarded face (4) and the deleted
    // owner (9) are not
    expect(rematchableFaceIds([1, 2, 3, 4, 5, 99], faces, persons)).toEqual([1, 3, 5]);
  });
});

describe("the tree menu's gate — rematchOffered (§4.62/#446)", () => {
  const map = (...ps: Person[]) => new Map<number, Person>(ps.map((p) => [p.id, p]));
  const idle = (id: number, name = "Alice") =>
    person(id, { name, counts: { total: 3, provisional: 0, confirmed: 3, rejected: 0 } });

  it("#446: offers the entry for a NAMED person holding pending faces", () => {
    // the coarse gate is the same for UnknownN and named owners
    expect(rematchOffered([7], map(person(7)))).toBe(true);
    expect(rematchOffered([8], map(person(8, { name: "Alice" })))).toBe(true);
  });

  it("32.13: the gate counts rejected faces on an active bin too", () => {
    const bin = person(10, {
      name: "Rejected10",
      counts: { total: 2, provisional: 0, confirmed: 0, rejected: 2 },
    });
    expect(rematchOffered([10], map(bin))).toBe(true);
    expect(rematchOffered([10], map({ ...bin, state: "deleted" }))).toBe(false);
  });

  it("stays off for a person with nothing pending", () => {
    expect(rematchOffered([8], map(idle(8)))).toBe(false);
    expect(rematchOffered([8], map(idle(8, "Unknown8")))).toBe(false);
    expect(rematchOffered([10], map(idle(10, "Rejected10")))).toBe(false);
  });

  it("stays off for deleted owners, unknown ids and an empty selection", () => {
    expect(rematchOffered([9], map(person(9, { state: "deleted" })))).toBe(false);
    expect(rematchOffered([99], map(person(7)))).toBe(false);
    expect(rematchOffered([], map(person(7)))).toBe(false);
  });

  it("a mixed multi-selection is not wholly greyed out", () => {
    // one idle named person plus one pending named person → offered
    expect(rematchOffered([8, 9], map(idle(8), person(9, { name: "Bob" })))).toBe(true);
    // one idle UnknownN plus one pending named person → offered
    expect(
      rematchOffered([7, 9], map(idle(7, "Unknown7"), person(9, { name: "Bob" })))
    ).toBe(true);
    // an idle person plus a rejected-only active bin → offered (32.13)
    const bin = person(10, {
      name: "Rejected10",
      counts: { total: 1, provisional: 0, confirmed: 0, rejected: 1 },
    });
    expect(rematchOffered([8, 10], map(idle(8), bin))).toBe(true);
    // all idle → off
    expect(rematchOffered([7, 8], map(idle(7, "Unknown7"), idle(8)))).toBe(false);
  });
});

describe("rematchMessage (§4.62)", () => {
  const target = (name: string, count: number): RematchTarget => ({
    person_id: count,
    name,
    count,
  });

  it("reports matched of considered and the target counts", () => {
    expect(rematchMessage(12, 7, [target("Alice", 5), target("Bob", 2)])).toBe(
      "matched 7 of 12 — Alice 5, Bob 2"
    );
  });

  it("reports a zero-match scope without a target list", () => {
    expect(rematchMessage(4, 0, [])).toBe("matched 0 of 4");
  });

  it("caps the target list at three names then P persons", () => {
    const targets = [target("Alice", 4), target("Bob", 3), target("Carol", 2), target("Dave", 1)];
    expect(rematchMessage(10, 10, targets)).toBe(
      "matched 10 of 10 — Alice 4, Bob 3, Carol 2, 4 persons"
    );
  });
});
