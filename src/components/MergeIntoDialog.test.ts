// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #405 (gui-design §4.60) — the merge-target candidate rule: UnknownN
// clusters, the RejectedN family and soft-deleted persons never appear
// in the typeahead. Pure helper, co-tested without rendering.
// Run: npm test (vitest run)
import { describe, expect, it } from "vitest";
import type { Person } from "../api";
import { mergeCandidates } from "./MergeIntoDialog";

const person = (id: number, name: string, state = "created"): Person => ({
  id,
  name,
  state,
  note: null,
  primary_face_id: null,
  primary_pinned: 0,
  created_at: "",
  groups: [],
  counts: { total: 0, provisional: 0, confirmed: 0, rejected: 0 },
});

describe("mergeCandidates (#405, §4.60)", () => {
  it("drops UnknownN, the RejectedN family and soft-deleted persons", () => {
    const persons = [
      person(1, "Mary"),
      person(2, "Unknown3"),
      person(3, "Rejected1"),
      person(4, "Ghost", "deleted"),
      person(5, "John"),
    ];
    expect(mergeCandidates(persons).map((p) => p.id)).toEqual([1, 5]);
  });
});
