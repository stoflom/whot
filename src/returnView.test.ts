// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #382 (gui-design v24.0, rule 54) — the one-deep "return to" view of
// the right pane's Open-faces route: the liveness rule behind the
// centre toolbar's ← back button and the staleness guard behind the
// restore. Pure data mappings — no state, no DOM (co-tested, §4.44).
import { describe, expect, it } from "vitest";
import { returnViewLive, validateReturnView, type ReturnView } from "./returnView";

const RV: ReturnView = {
  mode: "rolls",
  imageId: 42,
  splitImageId: null,
  personId: 7,
};

const cur = (o: Partial<Parameters<typeof returnViewLive>[1]> = {}) => ({
  mode: "person" as const,
  imageId: null,
  splitImageId: null,
  personId: 7,
  ...o,
});

describe("returnViewLive (rule 54)", () => {
  it("lives while the centre shows the person view on the same anchor", () => {
    expect(returnViewLive(RV, cur())).toBe(true);
  });

  it("dies when the anchor moves (tree select, person stepping)", () => {
    expect(returnViewLive(RV, cur({ personId: 8 }))).toBe(false);
    expect(returnViewLive(RV, cur({ personId: null }))).toBe(false);
  });

  it("dies when a tab switch leaves the person view", () => {
    expect(returnViewLive(RV, cur({ mode: "review" }))).toBe(false);
    expect(returnViewLive(RV, cur({ mode: "rolls" }))).toBe(false);
  });

  it("dies when an image or the full-image split opens over it", () => {
    expect(returnViewLive(RV, cur({ imageId: 9 }))).toBe(false);
    expect(returnViewLive(RV, cur({ splitImageId: 9 }))).toBe(false);
  });

  it("compares the anchor, not the saved view's own mode fields", () => {
    // the saved view came FROM rolls with an image open — its own
    // imageId must not leak into the liveness comparison
    const rv: ReturnView = { mode: "rolls", imageId: 42, splitImageId: 5, personId: 7 };
    expect(returnViewLive(rv, cur())).toBe(true);
  });
});

describe("validateReturnView (rule 54 staleness)", () => {
  const ids = new Set([1, 2, 42]);

  it("keeps live image ids and the mode/anchor as saved", () => {
    const rv: ReturnView = { mode: "rolls", imageId: 42, splitImageId: 1, personId: 7 };
    expect(validateReturnView(rv, ids)).toEqual(rv);
  });

  it("drops a stale image id — the detail falls back to rolls browsing", () => {
    const rv: ReturnView = { mode: "rolls", imageId: 99, splitImageId: null, personId: 7 };
    expect(validateReturnView(rv, ids)).toEqual({
      mode: "rolls",
      imageId: null,
      splitImageId: null,
      personId: 7,
    });
  });

  it("drops a stale focus split — back to the grid, image intact", () => {
    const rv: ReturnView = { mode: "person", imageId: null, splitImageId: 99, personId: 7 };
    expect(validateReturnView(rv, ids)).toEqual({
      mode: "person",
      imageId: null,
      splitImageId: null,
      personId: 7,
    });
  });

  it("leaves nulls null and never invents an anchor", () => {
    const rv: ReturnView = { mode: "review", imageId: null, splitImageId: null, personId: null };
    expect(validateReturnView(rv, ids)).toEqual(rv);
    expect(validateReturnView(rv, new Set()).personId).toBeNull();
  });
});
