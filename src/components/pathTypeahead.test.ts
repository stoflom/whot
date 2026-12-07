// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #97 (§4.21) — group-path suggestion options.
// Run: npm test (vitest run)
import { describe, expect, it } from "vitest";
import { groupPathOptions } from "./PathTypeahead";

const persons = [
  { groups: ["family|smiths"] },
  { groups: ["family|smiths"] }, // duplicate collapses
  { groups: [] }, // ungrouped person — no path contributed
  { groups: ["travel"] },
  { groups: ["family"] }, // first segment also exists on its own
  { groups: ["New"] }, // #233: seated person — the seat is never suggested
  { groups: ["Accepted", "Rejected"] }, // every seat is reserved
];

describe("groupPathOptions", () => {
  it("collects the distinct non-empty paths, sorted, plus 'ungrouped'", () => {
    expect(groupPathOptions(persons)).toEqual([
      { value: "family" },
      { value: "family|smiths" },
      { value: "travel" },
      { value: "", label: "ungrouped" },
    ]);
  });

  it("#233 (§4.35 display rule): status seats are never suggested — they are not actual groups", () => {
    const opts = groupPathOptions(persons).map((o) => o.value);
    for (const seat of ["New", "Accepted", "Rejected"])
      expect(opts).not.toContain(seat);
  });

  it("the ungrouped entry inserts '' — a literal 'Ungrouped' path is illegal", () => {
    const opts = groupPathOptions([]);
    const last = opts[opts.length - 1];
    expect(last.value).toBe("");
    expect(last.label).toBe("ungrouped");
  });
});
