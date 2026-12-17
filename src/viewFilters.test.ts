// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// (gui-design §4.10 status filter / §4.9 Description mode).
// Run: npm test (vitest run)
import { describe, expect, it } from "vitest";
import {
  FACELESS_SHELL_HINT,
  groupByDescription,
  groupByStatus,
  matchesStatusFilter,
  NO_PENDING_HINT,
  personTreeMembers,
  STATUS_FILTER_EMPTY_HINT,
} from "./viewFilters";

describe("personTreeMembers (#152, rewritten by #165)", () => {
  const persons = [
    { id: 1, name: "Unknown1" }, // new only
    { id: 2, name: "Mary" }, // accepted only
    { id: 3, name: "Unknown3" }, // rejected only
    { id: 4, name: "Unknown4" }, // mixed
    { id: 5, name: "Ghost" }, // faceless shell
    { id: 6, name: "Rejected" }, // the legacy system person (§4.35)
    { id: 7, name: "Rejected1" }, // a cluster bin (§4.35)
  ];
  const faces = [
    { person_id: 1, link_status: "provisional" },
    { person_id: 2, link_status: "confirmed" },
    { person_id: 3, link_status: "rejected" },
    { person_id: 4, link_status: "provisional" },
    { person_id: 4, link_status: "confirmed" },
    { person_id: 4, link_status: "rejected" },
    { person_id: 6, link_status: "rejected" },
    { person_id: 7, link_status: "rejected" },
    { person_id: null, link_status: "provisional" }, // unowned — no person to list
  ];

  it("'all' (#305) lists every person holding ≥ 1 face (any status) + the faceless shells — reject bins included", () => {
    expect(personTreeMembers(persons, faces, "all").map((p) => p.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("'provisional' lists only persons with ≥ 1 provisional face", () => {
    expect(personTreeMembers(persons, faces, "provisional").map((p) => p.id)).toEqual([1, 4]);
  });

  it("'confirmed' lists only persons with ≥ 1 confirmed face", () => {
    expect(personTreeMembers(persons, faces, "confirmed").map((p) => p.id)).toEqual([2, 4]);
  });

  it("'rejected' lists every holder of a rejected face — incl. the reject-bin persons", () => {
    expect(personTreeMembers(persons, faces, "rejected").map((p) => p.id)).toEqual([3, 4, 6, 7]);
  });

  it("an empty face set: 'all' lists every faceless person (reject bins included); a status filter lists nobody", () => {
    expect(personTreeMembers(persons, [], "provisional")).toEqual([]);
    expect(personTreeMembers(persons, [], "rejected")).toEqual([]);
    expect(personTreeMembers(persons, [], "all").map((p) => p.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("retains soft-deleted persons under every filter (#403, §4.10/§4.60)", () => {
    // a deleted person's faces are hidden from the snapshot, so no
    // status can match them — the derived Deleted seat must still get
    // the person under New/Accepted/Rejected
    const withGhost = [
      ...persons,
      { id: 8, name: "Ghost", state: "deleted" },
    ];
    for (const filter of ["provisional", "confirmed", "rejected"] as const) {
      expect(
        personTreeMembers(withGhost, faces, filter).some((p) => p.id === 8),
        filter,
      ).toBe(true);
    }
    expect(personTreeMembers(withGhost, faces, "all")).toContainEqual(
      expect.objectContaining({ id: 8 }),
    );
  });
});

describe("matchesStatusFilter (#165)", () => {
  it("'all' (#305) means every status, incl. rejected; the others match link_status exactly", () => {
    expect(matchesStatusFilter("provisional", "all")).toBe(true);
    expect(matchesStatusFilter("confirmed", "all")).toBe(true);
    expect(matchesStatusFilter("rejected", "all")).toBe(true);
    expect(matchesStatusFilter("provisional", "provisional")).toBe(true);
    expect(matchesStatusFilter("confirmed", "confirmed")).toBe(true);
    expect(matchesStatusFilter("rejected", "rejected")).toBe(true);
    expect(matchesStatusFilter("confirmed", "provisional")).toBe(false);
    expect(matchesStatusFilter("provisional", "rejected")).toBe(false);
    expect(matchesStatusFilter("rejected", "confirmed")).toBe(false);
  });
});

describe("groupByDescription", () => {
  const faces = [
    { id: 1, description: "beard" },
    { id: 2, description: null },
    { id: 3, description: "glasses" },
    { id: 4, description: "beard" },
    { id: 5, description: null },
  ];

  it("one group per description in first-appearance order, no-description last", () => {
    expect(groupByDescription(faces)).toEqual([
      { description: "beard", faceIds: [1, 4] },
      { description: "glasses", faceIds: [3] },
      { description: "", faceIds: [2, 5] },
    ]);
  });

  it("faces without a description land in the trailing empty group", () => {
    expect(groupByDescription([{ id: 9, description: null }])).toEqual([
      { description: "", faceIds: [9] },
    ]);
  });

  it("an empty person yields no sections", () => {
    expect(groupByDescription([])).toEqual([]);
  });

  // the Description-mode sections group the COMMITTED
  // descriptions (App maps face → committed description before
  // calling this)
  it("grouping over committed descriptions", () => {
    const committed = [
      { id: 1, description: "beard" },
      { id: 2, description: null },
      { id: 3, description: "glasses" },
    ];
    expect(
      groupByDescription(
        committed.map((f) => ({
          id: f.id,
          description: f.description ?? ""
        }))
      )
    ).toEqual([
      { description: "beard", faceIds: [1] },
      { description: "glasses", faceIds: [3] },
      { description: "", faceIds: [2] },
    ]);
  });
});

describe("groupByStatus (#429 — Status mode)", () => {
  it("one bucket per verdict in New → Accepted → Rejected order", () => {
    expect(
      groupByStatus([
        { id: 1, link_status: "confirmed" },
        { id: 2, link_status: "provisional" },
        { id: 3, link_status: "rejected" },
        { id: 4, link_status: "provisional" },
        { id: 5, link_status: "confirmed" },
      ])
    ).toEqual([
      { status: "provisional", faceIds: [2, 4] },
      { status: "confirmed", faceIds: [1, 5] },
      { status: "rejected", faceIds: [3] },
    ]);
  });

  it("omits empty buckets and keeps a legacy status in its own trailing bucket", () => {
    expect(groupByStatus([{ id: 9, link_status: "unknown" }])).toEqual([
      { status: "unknown", faceIds: [9] },
    ]);
  });

  it("an empty face set yields no sections", () => {
    expect(groupByStatus([])).toEqual([]);
  });
});

describe("FACELESS_SHELL_HINT (#194, §4.41, simplified by #390, #431)", () => {
  it("is the faceless-shell guidance, and never points at the retired Show filter", () => {
    expect(FACELESS_SHELL_HINT).toBe("This person has no faces.");
    expect(FACELESS_SHELL_HINT).not.toContain("Show to All");
  });
  it("#431: no longer tells the user to click › to step to the next person", () => {
    // the Person view's ‹ › stepper steps CLUSTERS, not persons, so the
    // old "click › to step to the next person" clause is retired
    expect(FACELESS_SHELL_HINT).not.toContain("next person");
    expect(FACELESS_SHELL_HINT).not.toContain("›");
  });
});

describe("NO_PENDING_HINT (#431, §4.41)", () => {
  it("is the Review grid's empty-state guidance", () => {
    expect(NO_PENDING_HINT).toBe("No new faces to review.");
  });
});

describe("STATUS_FILTER_EMPTY_HINT (#471, §4.10)", () => {
  it("the grid's filter-empty guidance says why the grid is empty", () => {
    expect(STATUS_FILTER_EMPTY_HINT).toBe("No faces match this filter.");
  });
});
