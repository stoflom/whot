// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.59/#495 — Restore scope helpers: person→face expansion (visible
// faces only) and the Accepted-count / decline-subset rules.
// Run: npm test (vitest run)
import { describe, expect, it } from "vitest";
import type { Face } from "./api";
import { acceptedInScope, personRestoreFaceIds, withoutAccepted } from "./restore";

const face = (id: number, over: Partial<Face> = {}): Face => ({
  id,
  image_id: 1,
  person_id: 1,
  x: id * 10,
  y: 0,
  w: 10,
  h: 10,
  name: `F${id}`,
  seq: id,
  description: null,
  confidence: 0.9,
  link_status: "provisional",
  state: "detected",
  rotation: 0,
  inversion: "none",
  import_id: 1,
  created_at: "2026-01-01T00:00:00Z",
  ...over,
});

describe("personRestoreFaceIds", () => {
  it("expands a person selection to its visible faces", () => {
    const faces = [
      face(1, { person_id: 1 }),
      face(2, { person_id: 1, state: "discarded" }), // never in scope
      face(3, { person_id: 2, link_status: "confirmed" }),
      face(4, { person_id: null }), // unowned — belongs to no person
    ];
    expect(personRestoreFaceIds(faces, [1, 2])).toEqual([1, 3]);
    expect(personRestoreFaceIds(faces, [2])).toEqual([3]);
    expect(personRestoreFaceIds(faces, [])).toEqual([]);
  });
});

describe("acceptedInScope / withoutAccepted", () => {
  const byId = new Map<number, Face>([
    [1, face(1, { link_status: "confirmed" })],
    [2, face(2, { link_status: "provisional" })],
    [3, face(3, { link_status: "rejected" })],
    [4, face(4, { link_status: "confirmed" })],
  ]);
  it("counts only confirmed faces", () => {
    expect(acceptedInScope([1, 2, 3, 4], byId)).toBe(2);
    expect(acceptedInScope([2, 3], byId)).toBe(0);
    expect(acceptedInScope([99], byId)).toBe(0); // unknown id: not accepted
  });
  it("the decline subset drops exactly the accepted faces", () => {
    expect(withoutAccepted([1, 2, 3, 4], byId)).toEqual([2, 3]);
    expect(withoutAccepted([2, 3], byId)).toEqual([2, 3]);
  });
});
