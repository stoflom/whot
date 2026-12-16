// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.30 — Review accept-&-next planning and the #459 drain advance.
// Run: npm test (vitest run)
import { describe, expect, it } from "vitest";
import { acceptAdvancePlan, drainAdvanceTarget } from "./reviewFlow";

// the grid's sections (Unknown-first / id order) — one per pending holder
const sections = [
  { key: "rev-1", faceIds: [1, 2, 3] },
  { key: "rev-2", faceIds: [4, 5] },
  { key: "rev-3", faceIds: [6] },
];
// the #447 step list — the tree's display order (person ids)
const stepList = [1, 2, 3];

describe("acceptAdvancePlan", () => {
  it("partial accept stays on the acted person with its remaining faces", () => {
    expect(acceptAdvancePlan(sections, stepList, "rev-1", [1, 2])).toEqual({
      personId: 1,
      faceIds: [3],
    });
  });

  it("fully accepted section hands over to the NEXT person in the step list", () => {
    expect(acceptAdvancePlan(sections, stepList, "rev-1", [1, 2, 3])).toEqual({
      personId: 2,
      faceIds: [4, 5],
    });
    expect(acceptAdvancePlan(sections, stepList, "rev-2", [4, 5])).toEqual({
      personId: 3,
      faceIds: [6],
    });
  });

  it("the hand-over walks the STEP list, not the grid's grouping order (#459)", () => {
    // the tree order puts person 1 LAST — the grid order would hand over
    // to rev-2, the step list has nothing after person 1 → null
    expect(acceptAdvancePlan(sections, [3, 2, 1], "rev-1", [1, 2, 3])).toBeNull();
    expect(acceptAdvancePlan(sections, [3, 2, 1], "rev-3", [6])).toEqual({
      personId: 2,
      faceIds: [4, 5],
    });
  });

  it("a batch accept skips every person drained by the same act", () => {
    // persons 1 AND 2 are fully accepted by the same act — the hand-over
    // lands on person 3, the first survivor
    expect(
      acceptAdvancePlan(sections, stepList, "rev-1", [1, 2, 3, 4, 5])
    ).toEqual({ personId: 3, faceIds: [6] });
  });

  it("the last person clears the target (null)", () => {
    expect(acceptAdvancePlan(sections, stepList, "rev-3", [6])).toBeNull();
  });

  it("without an anchor (or an unknown one) there is no target", () => {
    expect(acceptAdvancePlan(sections, stepList, null, [1])).toBeNull();
    expect(acceptAdvancePlan(sections, stepList, "rev-404", [1])).toBeNull();
    expect(acceptAdvancePlan([], stepList, "rev-1", [1])).toBeNull();
  });

  it("an acted person outside the step list has no target", () => {
    expect(acceptAdvancePlan(sections, [], "rev-1", [1, 2, 3])).toBeNull();
  });

  it("accepting faces outside the acted section does not move it", () => {
    // an unrelated id (100) is neither a 'remaining' blocker nor a drain
    expect(acceptAdvancePlan(sections, stepList, "rev-1", [1, 2, 3, 100])).toEqual(
      { personId: 2, faceIds: [4, 5] }
    );
  });
});

describe("drainAdvanceTarget (#459)", () => {
  it("advances to the next survivor in the refreshed list", () => {
    expect(drainAdvanceTarget([1, 2, 3], 2, [1, 3])).toBe(3);
  });

  it("skips every removed/drained person in one move (batch)", () => {
    // persons 2 AND 4 left the list — person 3 is the first survivor
    expect(drainAdvanceTarget([1, 2, 3, 4], 1, [3])).toBe(3);
  });

  it("no survivor after the anchor → null (Review ends without an anchor)", () => {
    expect(drainAdvanceTarget([1, 2, 3], 3, [1, 2])).toBeNull();
  });

  it("a predecessor never resurrects — the scan walks the OLD positions", () => {
    // person 1 survives but sat BEFORE the anchor's old slot
    expect(drainAdvanceTarget([1, 2, 3], 2, [3, 1])).toBe(3);
    expect(drainAdvanceTarget([1, 2, 3], 3, [1, 2])).toBeNull();
  });

  it("the anchor missing from the old list → null", () => {
    expect(drainAdvanceTarget([1, 2], 9, [1])).toBeNull();
  });
});