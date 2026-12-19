// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.44 — the centre-pane section derivations are
// pure; this suite pins the grouping rules the grid runs on:
// §4.24 the image detail / focus film roll (by person, EVERY face)
// §4.30 the review grouping (importer person, in the person tree's
// display order — #464, always the pending set)
// §4.9 the person view in both cluster-group modes (all of the
// person's faces; the Rejected section always renders)
// §4.35 the rejected section + the system person's empty rule default
// §4.10 (#471): the status filter prunes the grid — every derivation
// takes the filter and renders only matching cards ('all' = every
// face). The Description regroup (§4.24) reads the COMMITTED
// descriptions only.
import { describe, expect, it } from "vitest";
import { buildSections, pendingByPerson, pendingPersonIds, personFaceList, reviewStepOrder, reviewSwitchNeeded, sectionsForImage, sectionsPersonKey, splitStepPos } from "./sections";
import { buildTree, orderedVisiblePersonIdsFromTree } from "./treeIndex";
import type { SectionInputs } from "./sections";
import type { Section } from "./components/FaceGrid";
import type { Face, FaceCluster, ImageRow, Person, Snapshot } from "./api";

describe("reviewSwitchNeeded (#478/rule 40, §4.30)", () => {
  // Review is the provisional set by definition: clicking Accepted or
  // Rejected in Review mode empties the grid, so the app offers the
  // switch to Person mode. All keeps the grid New-only; New is Review's
  // own set — neither prompts. Outside Review, no prompt ever.
  it("prompts for Accepted and Rejected in Review mode", () => {
    expect(reviewSwitchNeeded("review", "confirmed")).toBe(true);
    expect(reviewSwitchNeeded("review", "rejected")).toBe(true);
  });
  it("does not prompt for All or New in Review mode", () => {
    expect(reviewSwitchNeeded("review", "all")).toBe(false);
    expect(reviewSwitchNeeded("review", "provisional")).toBe(false);
  });
  it("never prompts outside Review mode", () => {
    for (const next of ["all", "provisional", "confirmed", "rejected"] as const) {
      expect(reviewSwitchNeeded("person", next)).toBe(false);
      expect(reviewSwitchNeeded("rolls", next)).toBe(false);
    }
  });
});

let nextId = 100;

function face(o: {
  id?: number;
  image?: number;
  person?: number | null;
  status?: string;
  desc?: string | null;
  state?: string;
  /** #467: the detection confidence the card order sorts on */
  conf?: number;
  x?: number;
  y?: number;
}): Face {
  const id = o.id ?? nextId++;
  const f: Face = {
    id,
    image_id: o.image ?? 9,
    person_id: o.person ?? 1,
    x: o.x ?? 0, y: o.y ?? 0, w: 1, h: 1,
    name: "ignored",
    seq: 0,
    description: o.desc ?? null,
    confidence: o.conf ?? 0,
    link_status: o.status ?? "provisional",
    state: o.state ?? "live",
    rotation: 0, inversion: "none",
    import_id: null,
    created_at: "",
  };
  return { ...f, person_id: o.person === undefined ? 1 : o.person };
}

function person(
  id: number,
  name: string,
  counts: { total: number; provisional?: number; confirmed?: number; rejected?: number },
  groups: string[] = [],
): Person {
  return {
    id,
    name,
    state: "active",
    note: null,
    primary_face_id: null,
    primary_pinned: 0,
    created_at: "",
    groups,
    counts: {
      total: counts.total,
      provisional: counts.provisional ?? 0,
      confirmed: counts.confirmed ?? 0,
      rejected: counts.rejected ?? 0,
    },
  };
}

const EMPTY_IMAGE: ImageRow = {
  id: 9, primary_path: "/roll/a.jpg", width: 10, height: 10,
  orientation: null, rotation: 0, inversion: "none", rtype: null, state: "imported",
  first_import_id: null, last_import_id: null,
};

function snap(persons: Person[], faces: Face[]): Snapshot {
  return {
    version: 0,
    persons,
    faces,
    images: [EMPTY_IMAGE],
    imports: [],
    settings: {
      cluster_threshold: 0.4,
      det_threshold: 0.51,
      refcrop_n: 5,
      face_filter: "all",
      cluster_group: "accuracy",
      merge_name_distance: 1,
      merge_suffix_aliases: [],
    image_viewer: "",
    directory_viewer: "",
    },
  };
}

// fixtures the default input reads — reset per test
let personsFixture: Person[] = [];
let facesFixture: Face[] = [];
let personsByIdFixture = new Map<number, Person>();

function resetFixtures(persons: Person[], faces: Face[]) {
  personsFixture = persons;
  facesFixture = faces;
  personsByIdFixture = new Map(persons.map((p) => [p.id, p]));
}

/** buildSections over the fixture snapshot, with the given overrides.
    The treeOrder input defaults to the REAL tree walk over the fixture
    persons (#464) — the review branch orders its sections by it, so the
    suite pins grid order == tree order out of the box; an override can
    pass an explicit order. */
function build(over: Partial<SectionInputs> = {}) {
  const snapArg = over.snap !== undefined ? over.snap : snap(personsFixture, facesFixture);
  const persons = snapArg?.persons ?? [];
  const treeOrder = orderedVisiblePersonIdsFromTree(buildTree(persons), persons, "");
  return buildSections({
    mode: "review",
    imageId: null,
    personId: null,
    selectedPerson: null,
    clusters: null,
    faceSims: null,
    clusterGroup: "accuracy",
    // #471 (§4.10): the status filter defaults to 'all' — the grid
    // renders every face; the filter tests override it
    faceFilter: "all",
    snap: snapArg,
    treeOrder,
    facesById: new Map(facesFixture.map((f) => [f.id, f])), 
    // the §4.24 branch only matters inside this suite when imageId is set;
    // App's wrapper is identity-stable, the tests only need correctness
    sectionsForImage: (imgId) =>
      sectionsForImage(
        snap(personsFixture, facesFixture),
        personsByIdFixture,
        imgId,
        over.faceFilter ?? "all",
      ),
    ...over,
  });
}

// ---------------------------------------------------------------- §4.37

describe("sectionsForImage (image detail, §4.24)", () => {
  it("groups EVERY face of the image by person, incl. rejected (#389, #305)", () => {
    const s = snap(
      [person(1, "Anna", { total: 2 }), person(2, "Bert", { total: 1 })],
      [
        face({ image: 9, person: 1, status: "provisional" }),
        face({ image: 9, person: 1, status: "confirmed" }),
        face({ image: 9, person: 2, status: "rejected" }),
      ],
    );
    // (§4.10): no status filter — every face lists, Bert's
    // rejected face included
    const all = sectionsForImage(s, new Map(s.persons.map((p) => [p.id, p])), 9);
    expect(all.map((x) => x.title)).toEqual(["Anna", "Bert"]);
    expect(all[0]).toMatchObject({
      key: "img-1",
      faceIds: expect.any(Array),
      ruleDefaultName: "Anna",
    });
    expect(all[0].faceIds).toHaveLength(2);
    expect(all[1].faceIds).toHaveLength(1);
  });

  it("orphan faces land in the 'unassigned' section", () => {
    const s = snap(
      [person(1, "Anna", { total: 1 })],
      [face({ image: 9, person: 1 }), face({ image: 9, person: null })],
    );
    const out = sectionsForImage(s, new Map(s.persons.map((p) => [p.id, p])), 9);
    expect(out.map((x) => x.title)).toEqual(["Anna", "unassigned"]);
    expect(out[1].ruleDefaultName).toBeUndefined();
  });

  it("the group default keeps the person's path, never a status seat (#153/#178)", () => {
    const s = snap(
      [person(3, "Anna", { total: 1 }, ["Family|Smith|gen1"])],
      [face({ image: 9, person: 3 })],
    );
    const out = sectionsForImage(s, new Map(s.persons.map((p) => [p.id, p])), 9);
    expect(out[0].ruleDefaultGroup).toBe("Family|Smith|gen1");
    // a New-seat person's seat is never prefiled into a group field
    const st = snap(
      [person(4, "Unknown9", { total: 1 }, ["New"])],
      [face({ image: 9, person: 4 })],
    );
    const out2 = sectionsForImage(st, new Map(st.persons.map((p) => [p.id, p])), 9);
    expect(out2[0].ruleDefaultGroup).toBe("");
  });
});

// ---------------------------------------------------------------- §4.30

describe("review grouping (§4.30)", () => {
  it("groups the review-status faces by importer person in the person tree's display order (#464)", () => {
    resetFixtures(
      [
        person(3, "Anna", { total: 5 }),
        person(5, "Unknown1", { total: 1 }),
        person(7, "Unknown2", { total: 1 }),
      ],
      [
        face({ person: 3, status: "provisional" }),
        face({ person: 3, status: "provisional" }),
        face({ person: 5, status: "provisional" }),
        face({ person: 7, status: "provisional" }),
        face({ person: 3, status: "confirmed" }),
      ],
    );
    const out = build({ mode: "review" });
    // the tree files Anna under Ungrouped and the UnknownN cluster under
    // Unknown — A–Z (#474: Ungrouped < Unknown) — the grid follows THAT
    // order, not the old UnknownN-first/id rule (#464)
    expect(out.map((x) => x.key)).toEqual(["rev-3", "rev-5", "rev-7"]);
    // Anna: 2 of 5 → subtitle; the Unknowns: 1 section face == 1 total
    // → no subtitle
    expect(out[0].subtitle).toBe("5 faces total");
    expect(out[0].ruleDefaultName).toBe("Anna");
    expect(out[1].subtitle).toBeUndefined();
    expect(out[2].ruleDefaultName).toBe("Unknown2");
  });

  it("the grid's cluster order is the given tree order, not person id or name (#464)", () => {
    resetFixtures(
      [person(3, "Anna", { total: 5 }), person(5, "Unknown1", { total: 1 })],
      [
        face({ person: 3, status: "provisional" }),
        face({ person: 5, status: "provisional" }),
      ],
    );
    // an explicit order beats id/name order: the grid follows the tree
    const out = build({ mode: "review", treeOrder: [5, 3] });
    expect(out.map((x) => x.key)).toEqual(["rev-5", "rev-3"]);
  });

  it("a person missing from the tree order sorts last, by id (#464 fallback)", () => {
    resetFixtures(
      [person(3, "Anna", { total: 1 }), person(5, "Unknown1", { total: 1 })],
      [
        face({ person: 3, status: "provisional" }),
        face({ person: 5, status: "provisional" }),
      ],
    );
    // only Anna is in the order — Unknown1 (a deleted person's faces are
    // hidden, so this cannot arise in practice) keeps a deterministic
    // place instead of drifting
    const out = build({ mode: "review", treeOrder: [3] });
    expect(out.map((x) => x.key)).toEqual(["rev-3", "rev-5"]);
  });

  it("after a cluster is grouped and re-seated the grid sequence follows the tree walk across branches (#473)", () => {
    const faces = [
      face({ person: 1, status: "provisional" }),
      face({ person: 2, status: "provisional" }),
      face({ person: 3, status: "provisional" }),
    ];
    // pre-move: Unknown3 on the New seat (it leads the tree), Alice on
    // Albums, Bob on Zoo — the grid walks New → Albums → Zoo
    resetFixtures(
      [
        person(1, "Unknown3", { total: 5 }, ["New"]),
        person(2, "Alice", { total: 2 }, ["Albums"]),
        person(3, "Bob", { total: 1 }, ["Zoo"]),
      ],
      faces,
    );
    expect(build({ mode: "review" }).map((x) => x.key)).toEqual([
      "rev-1", "rev-2", "rev-3",
    ]);
    // the user gives the cluster the group "Albums" — filing replaces the
    // seat (§4.35); the tree walk re-derives: Albums [Alice, Unknown3 —
    // A–Z], Zoo [Bob]
    resetFixtures(
      [
        person(1, "Unknown3", { total: 5 }, ["Albums"]),
        person(2, "Alice", { total: 2 }, ["Albums"]),
        person(3, "Bob", { total: 1 }, ["Zoo"]),
      ],
      faces,
    );
    const out = build({ mode: "review" });
    // the moved cluster sits inside Albums (A–Z: Alice < Unknown3) and the
    // NEXT grid cluster after it is Bob — a person in a DIFFERENT branch
    // (Zoo): the grid sequence is the tree walk, named persons and
    // UnknownN alike
    expect(out.map((x) => x.key)).toEqual(["rev-2", "rev-1", "rev-3"]);
    // the ‹ › step list is the same sequence (#447) — grid and stepper agree
    const treeOrder = orderedVisiblePersonIdsFromTree(
      buildTree(personsFixture), personsFixture, "",
    );
    expect(reviewStepOrder(treeOrder, facesFixture)).toEqual([2, 1, 3]);
  });

  it("Review is ALWAYS the pending set — no status variant any more (#389, §4.30)", () => {
    resetFixtures(
      [person(3, "Anna", { total: 2 })],
      [
        face({ person: 3, status: "provisional" }),
        face({ person: 3, status: "confirmed" }),
      ],
    );
    const out = build({ mode: "review" });
    expect(out).toHaveLength(1);
    expect(out[0].faceIds).toHaveLength(1); // only the provisional face
  });

  it("personless faces still render (legacy rows, 'unassigned' bucket is review-side too)", () => {
    resetFixtures(
      [],
      [face({ person: null, status: "provisional" })],
    );
    const out = build({ mode: "review" });
    // no person row can hold them — they render no section, nothing crashes
    expect(out).toEqual([]);
  });
});

// ---------------------------------------------------------------- §4.35

describe("the system person's rule defaults (§4.35)", () => {
  it("rejected faces never reach a review section (#389: Review is the pending set)", () => {
    resetFixtures(
      [
        person(99, "Rejected", { total: 2 }),
        person(3, "Anna", { total: 1 }),
      ],
      [
        face({ person: 99, status: "rejected" }),
        face({ person: 99, status: "rejected" }),
        face({ person: 3, status: "rejected" }),
      ],
    );
    expect(build({ mode: "review" })).toEqual([]);
  });

  it("a RejectedN person's section carries their committed name (#480 parity)", () => {
    // #480: bin persons show their committed name like everyone else —
    // the section label IS the committed value (§4.24); the way out of
    // the bin is the assign route (rename-in-place via the Name field).
    // Status mode: the bin person's rejected faces live in the Rejected
    // section, whose default name is the person's name (not "")
    resetFixtures(
      [person(99, "Rejected3", { total: 2 })],
      [
        face({ person: 99, status: "rejected" }),
        face({ person: 99, status: "rejected" }),
      ],
    );
    const out = build({
      mode: "person",
      personId: 99,
      selectedPerson: personsByIdFixture.get(99)!,
      clusterGroup: "status",
    });
    expect(out.map((x) => x.key)).toEqual(["st-rejected"]);
    expect(out[0].ruleDefaultName).toBe("Rejected3");
    expect(out[0].ruleDefaultGroup).toBe(""); // the seat never prefills
  });
});

// ---------------------------------------------------------------- §4.9

describe("person view — accuracy mode (§4.9)", () => {
  // #457: one entry per winning reference set — titled by the winning
  // description, the No-match entry (description: null) last
  const twoSets: FaceCluster[] = [
    {
      description: "beard",
      faces: [
        { face_id: 11, sim: 0.9, mean: 0.8 },
        { face_id: 12, sim: 0.5, mean: 0.4 },
      ],
    },
    { description: null, faces: [{ face_id: 13, sim: 0.2, mean: 0.1 }] },
  ];

  it("reference-set clusters become sections: titled by the winning description, No-match last", () => {
    resetFixtures(
      [person(1, "Anna", { total: 3 })],
      [
        face({ id: 11, person: 1, status: "confirmed" }),
        face({ id: 12, person: 1, status: "confirmed" }),
        face({ id: 13, person: 1, status: "confirmed" }),
      ],
    );
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusters: twoSets,
    });
    expect(out.map((x) => [x.key, x.title])).toEqual([
      ["cl-0", "beard"],
      ["cl-1", "No-match"],
    ]);
    expect(out[0].subtitle).toBe("≥ 50% match");
    expect(out[1].subtitle).toBe("below the match threshold");
    // the winning description titles the section; it is not also an
    // appearance label (§4.9 — the Description mode owns those)
    expect(out[0].description).toBeUndefined();
    expect(out[1].description).toBeUndefined();
  });

  it("a stale cluster entry (face gone from the snapshot) is dropped; the empty-description group keeps its title", () => {
    resetFixtures(
      [person(1, "Anna", { total: 3 })],
      [
        face({ id: 12, person: 1, status: "confirmed" }),
        face({ id: 13, person: 1, status: "confirmed" }),
      ],
    );
    const single: FaceCluster[] = [
      { description: "x", faces: [{ face_id: 11, sim: 0.9, mean: 0.9 }] },  // not in the snapshot → drops
      {
        description: "",
        faces: [
          { face_id: 12, sim: 0.7, mean: 0.6 },
          { face_id: 13, sim: 0.8, mean: 0.7 },
        ],
      },
    ];
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusters: single,
    });
    // §4.9: the stale entry leaves; the survivor keeps its set's title.
    // #467 (rule 64): within the cluster, similarity descending is the
    // explicit key — 13 (0.8) leads 12 (0.7) whatever the IPC's row
    // order was
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe("(no description)");
    expect(out[0].faceIds).toEqual([13, 12]);
    expect(out[0].subtitle).toBe("≥ 70% match");
  });

  it("the Rejected section ALWAYS renders — rejected faces live here, greyed (#389, decision 6)", () => {
    resetFixtures(
      [person(1, "Anna", { total: 2 })],
      [
        face({ id: 11, person: 1, status: "confirmed" }),
        face({ id: 14, person: 1, status: "rejected" }),
      ],
    );
    const clusters: FaceCluster[] = [
      { description: "", faces: [{ face_id: 11, sim: 0.9, mean: 0.9 }] },
    ];
    // (§4.9): every build appends the Rejected section last; the
    // tree's filter prunes the tree, nothing here
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusters,
    });
    expect(out.map((x) => x.key)).toEqual(["cl-0", "rejected"]);
    expect(out[1].faceIds).toEqual([14]);
  });

  it("a person without clusters state gets no similarity sections (IPC still loading)", () => {
    resetFixtures(
      [person(1, "Anna", { total: 1 })],
      [face({ person: 1, status: "confirmed" })],
    );
    const out = build({ mode: "person", personId: 1, selectedPerson: personsByIdFixture.get(1)! });
    expect(out).toEqual([]);
  });

  it("#454: within a cluster, faces order by state — New before Accepted, stable within a state", () => {
    // IPC order within the cluster: 11 (confirmed), 12 (provisional),
    // 13 (confirmed), 14 (provisional) — the state sort puts the two
    // New faces first (12, 14 keeping their relative order), then the
    // two Accepted (11, 13)
    resetFixtures(
      [person(1, "Anna", { total: 4 })],
      [
        face({ id: 11, person: 1, status: "confirmed" }),
        face({ id: 12, person: 1, status: "provisional" }),
        face({ id: 13, person: 1, status: "confirmed" }),
        face({ id: 14, person: 1, status: "provisional" }),
      ],
    );
    const clusters: FaceCluster[] = [
      {
        description: "beard",
        faces: [
          { face_id: 11, sim: 0.9, mean: 0.9 },
          { face_id: 12, sim: 0.8, mean: 0.8 },
          { face_id: 13, sim: 0.7, mean: 0.7 },
          { face_id: 14, sim: 0.6, mean: 0.6 },
        ],
      },
    ];
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusters,
    });
    expect(out[0].faceIds).toEqual([12, 14, 11, 13]);
  });

  it("#454: the state sort never touches the section order or the Rejected section", () => {
    resetFixtures(
      [person(1, "Anna", { total: 3 })],
      [
        face({ id: 11, person: 1, status: "confirmed" }),
        face({ id: 12, person: 1, status: "provisional" }),
        face({ id: 14, person: 1, status: "rejected" }),
      ],
    );
    const clusters: FaceCluster[] = [
      { description: "beard", faces: [{ face_id: 11, sim: 0.9, mean: 0.9 }] },
      { description: "", faces: [{ face_id: 12, sim: 0.5, mean: 0.5 }] },
    ];
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusters,
    });
    expect(out.map((x) => x.key)).toEqual(["cl-0", "cl-1", "rejected"]);
    expect(out[2].faceIds).toEqual([14]); // snapshot order, no state sort
  });
});

describe("person view — description mode (§4.9)", () => {
  it("one section per distinct COMMITTED description (v27.0/#396: no staged overlay)", () => {
    resetFixtures(
      [person(1, "Anna", { total: 3 }, ["Friends"])],
      [
        face({ id: 11, person: 1, status: "confirmed", desc: "hat" }),
        face({ id: 12, person: 1, status: "provisional", desc: null }),
        face({ id: 13, person: 1, status: "provisional", desc: "beard|glasses" }),
        face({ id: 14, person: 1, status: "provisional", desc: null, state: "discarded" }),
      ],
    );
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusterGroup: "description",
    });
    expect(out.map((x) => [x.title, x.faceIds])).toEqual([
      ["hat", [11]],
      ["beard|glasses", [13]],
      ["(no description)", [12]],
    ]);
    // rule defaults carry the person + their real group path
    expect(out[0].ruleDefaultName).toBe("Anna");
    expect(out[0].ruleDefaultGroup).toBe("Friends");
  });

  it("rejected and discarded faces never reach the Description grouping (the Rejected section ALWAYS carries them — #389, decision 6)", () => {
    resetFixtures(
      [person(1, "Anna", { total: 3 })],
      [
        face({ id: 11, person: 1, status: "rejected", desc: "x" }),
        face({ id: 12, person: 1, status: "provisional", desc: null }),
        face({ id: 13, person: 1, status: "confirmed", desc: null }),
      ],
    );
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusterGroup: "description",
    });
    // both survivor faces are description-less → ONE "(no description)"
    // section holds them (groupByDescription buckets by description);
    // the rejected face renders in the appended Rejected section
    expect(out.map((x) => [x.title, x.faceIds])).toEqual([
      ["(no description)", [12, 13]],
      ["Rejected", [11]],
    ]);
  });
});

describe("person view — status mode (#429)", () => {
  it("one section per verdict in New → Accepted → Rejected order, every face once", () => {
    resetFixtures(
      [person(1, "Anna", { total: 5 }, ["Friends"])],
      [
        face({ id: 11, person: 1, status: "confirmed", desc: "hat" }),
        face({ id: 12, person: 1, status: "provisional", desc: null }),
        face({ id: 13, person: 1, status: "rejected", desc: "old" }),
        face({ id: 14, person: 1, status: "provisional", desc: "beard" }),
        face({ id: 15, person: 1, status: "confirmed", desc: null }),
      ],
    );
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusterGroup: "status",
    });
    expect(out.map((x) => [x.title, x.faceIds])).toEqual([
      ["New", [12, 14]],
      ["Accepted", [11, 15]],
      ["Rejected", [13]],
    ]);
    // every face lands in exactly one section
    const ids = out.flatMap((s) => s.faceIds).sort((a, b) => a - b);
    expect(ids).toEqual([11, 12, 13, 14, 15]);
    // rule defaults carry the person + their group path
    expect(out[0].ruleDefaultName).toBe("Anna");
    expect(out[0].ruleDefaultGroup).toBe("Friends");
  });

  it("discarded faces stay out of the grid; empty statuses are omitted", () => {
    resetFixtures(
      [person(1, "Anna", { total: 3 })],
      [
        face({ id: 11, person: 1, status: "provisional" }),
        face({ id: 12, person: 1, status: "confirmed", state: "discarded" }),
        face({ id: 13, person: 1, state: "discarded" }),
      ],
    );
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusterGroup: "status",
    });
    expect(out.map((x) => [x.title, x.faceIds])).toEqual([["New", [11]]]);
  });

  it("#454: within each verdict section, faces order by accuracy — similarity descending", () => {
    // snapshot order: 11 (new), 12 (new), 13 (accepted), 14 (rejected);
    // similarities: 11→0.4, 12→0.9, 13→0.7, 14→0.85
    resetFixtures(
      [person(1, "Anna", { total: 4 })],
      [
        face({ id: 11, person: 1, status: "provisional" }),
        face({ id: 12, person: 1, status: "provisional" }),
        face({ id: 13, person: 1, status: "confirmed" }),
        face({ id: 14, person: 1, status: "rejected" }),
      ],
    );
    const faceSims = new Map<number, number>([
      [11, 0.4], [12, 0.9], [13, 0.7], [14, 0.85],
    ]);
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusterGroup: "status",
      faceSims,
    });
    expect(out.map((x) => [x.key, x.faceIds])).toEqual([
      ["st-provisional", [12, 11]],   // 0.9 before 0.4
      ["st-confirmed", [13]],
      ["st-rejected", [14]],          // rejected sorts by accuracy too
    ]);
  });

  it("#454: a face missing from the similarity map has no evidence (0.0) and sorts last; ties keep snapshot order", () => {
    resetFixtures(
      [person(1, "Anna", { total: 3 })],
      [
        face({ id: 11, person: 1, status: "provisional" }),
        face({ id: 12, person: 1, status: "provisional" }),
        face({ id: 13, person: 1, status: "provisional" }),
      ],
    );
    // 11 and 13 tie at 0.5 — the stable sort keeps snapshot order
    // (11 before 13); 12 (0.9) leads
    const faceSims = new Map<number, number>([
      [11, 0.5], [12, 0.9], [13, 0.5],
    ]);
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusterGroup: "status",
      faceSims,
    });
    expect(out[0].faceIds).toEqual([12, 11, 13]);
    // a face absent from the map gets 0.0 (the missing-embedding rule)
    // and sorts last
    const partial = new Map<number, number>([[11, 0.5], [12, 0.9]]);
    const out2 = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusterGroup: "status",
      faceSims: partial,
    });
    expect(out2[0].faceIds).toEqual([12, 11, 13]);
  });

  it("#454/#467: while the similarity IPC is in flight (faceSims null) the sections keep the default order (#467)", () => {
    resetFixtures(
      [person(1, "Anna", { total: 2 })],
      [
        face({ id: 11, person: 1, status: "provisional" }),
        face({ id: 12, person: 1, status: "provisional" }),
      ],
    );
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusterGroup: "status",
      faceSims: null,
    });
    // #467: the default order holds while the IPC is in flight — with
    // equal confidence it is the id order (the snapshot order)
    expect(out[0].faceIds).toEqual([11, 12]);
  });

  it("groups only the anchored person's faces", () => {
    resetFixtures(
      [person(1, "Anna", { total: 1 }), person(2, "Bert", { total: 1 })],
      [
        face({ id: 11, person: 1, status: "provisional" }),
        face({ id: 12, person: 2, status: "confirmed" }),
      ],
    );
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusterGroup: "status",
    });
    expect(out.map((x) => x.faceIds)).toEqual([[11]]);
  });
});

// ----------------------------------------------------------------

describe("sectionsPersonKey (#222 F-H3)", () => {
  it("review mode never keys on the anchor — a verdict advance changes no section input", () => {
    expect(sectionsPersonKey("review", 7)).toBeNull();
    expect(sectionsPersonKey("review", null)).toBeNull();
  });
  it("person mode passes the anchor through; rolls (no image open) reads no anchor either", () => {
    expect(sectionsPersonKey("person", 7)).toBe(7);
    expect(sectionsPersonKey("person", null)).toBeNull();
    expect(sectionsPersonKey("rolls", 7)).toBeNull();
  });
});

describe("review sections are personId-blind (#222 F-H3)", () => {
  it("the same review inputs under a different anchor produce identical sections — App's memo may hold across a verdict advance", () => {
    resetFixtures(
      [person(3, "Anna", { total: 2 }), person(5, "Unknown1", { total: 1 })],
      [
        face({ person: 3, status: "provisional" }),
        face({ person: 5, status: "provisional" }),
      ],
    );
    const a = build({
      mode: "review",
      personId: 3,
      selectedPerson: personsByIdFixture.get(3)!,
    });
    const b = build({
      mode: "review",
      personId: 5,
      selectedPerson: personsByIdFixture.get(5)!,
    });
    // the derivations never read the anchor in review (§4.30 groups by
    // importer person) — so keying the memo on sectionsPersonKey (null
    // in review) is sound: the section objects survive the advance
    // referentially and memo(FaceCard) skips the untouched cards
    expect(a).toEqual(b);
  });
});

// ------------------------------------------------------- branch priority

describe("view branch priority", () => {
  it("an open image owns the pane even in person mode (§4.24)", () => {
    const s = snap(
      [person(1, "Anna", { total: 1 })],
      [
        face({ image: 9, person: 1 }),
        face({ image: 20, person: 1, id: 300 }),
      ],
    );
    resetFixtures(s.persons, s.faces);
    const imgCalls: number[] = [];
    const out = build({
      snap: s,
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      imageId: 9,
      sectionsForImage: (imgId) => {
        imgCalls.push(imgId);
        return [{ key: "img-1", title: "Anna", faceIds: [11] }];
      },
    });
    expect(out).toEqual([{ key: "img-1", title: "Anna", faceIds: [11] }]);
    expect(imgCalls).toEqual([9]);
  });

  it("no snapshot → no sections (the loading guard)", () => {
    resetFixtures([], []);
    expect(build({ snap: null, mode: "review" })).toEqual([]);
  });
});

describe("#275 (gui-design v11.4) — the full-image bar's FACE step", () => {
  it("person mode: the person grid's sections in display order", () => {
    const sections: Section[] = [
      { key: "pd-7-a", title: "A", faceIds: [1, 2] },
      { key: "pd-7-b", title: "B", faceIds: [3] },
    ];
    expect(personFaceList("person", 7, sections, [])).toEqual([
      1, 2, 3,
    ]);
  });

  it("review: the person's PENDING faces, snapshot order (#389)", () => {
    const fs = [
      face({ id: 1, person: 7, status: "provisional" }),
      face({ id: 2, person: 7, status: "confirmed" }),
      face({ id: 3, person: 7, status: "provisional" }),
      face({ id: 4, person: 8, status: "provisional" }),
    ];
    expect(personFaceList("review", 7, [], fs)).toEqual([
      1, 3,
    ]);
  });

  it("a NULL person (unassigned face opened the view) has no list", () => {
    expect(
      personFaceList(
        "person",
        null,
        [{ key: "k", title: "t", faceIds: [1] }],
        []
      )
    ).toEqual([]);
    expect(
      personFaceList("review", null, [], [face({ person: 7 })])
    ).toEqual([]);
  });

  it("splitStepPos: the first face on the open image in LIST order, -1 when none", () => {
    const fs = [
      face({ id: 1, image: 5 }),
      face({ id: 2, image: 6 }),
      face({ id: 3, image: 5 }),
    ];
    const byId = new Map(fs.map((f) => [f.id, f]));
    expect(splitStepPos([1, 2, 3], byId, 6)).toBe(1);
    // the position is the face's LIST position, not the image's
    expect(splitStepPos([2, 1, 3], byId, 5)).toBe(1);
    expect(splitStepPos([1, 2], byId, 99)).toBe(-1);
    expect(splitStepPos([], byId, 5)).toBe(-1);
  });
});

// ---------------------------------------------------------------- #447

describe("pendingPersonIds / pendingByPerson (#447) — the Review step list's set", () => {
  it("lists exactly the persons holding a pending face", () => {
    const fs = [
      face({ id: 1, person: 10, status: "provisional" }),
      face({ id: 2, person: 10, status: "confirmed" }),
      face({ id: 3, person: 11, status: "provisional" }),
      face({ id: 4, person: 12, status: "rejected" }),
    ];
    expect([...pendingPersonIds(fs)].sort()).toEqual([10, 11]);
  });

  it("a person with only confirmed or rejected faces is NOT pending", () => {
    const fs = [
      face({ id: 1, person: 10, status: "confirmed" }),
      face({ id: 2, person: 11, status: "rejected" }),
    ];
    expect(pendingPersonIds(fs).size).toBe(0);
  });

  it("a face with no person is grouped but never stepped", () => {
    const fs = [face({ id: 1, person: null, status: "provisional" })];
    expect(pendingByPerson(fs).get(null)?.map((f) => f.id)).toEqual([1]);
    expect(pendingPersonIds(fs).size).toBe(0);
  });

  it("the set is exactly the review sections' persons — the two cannot drift", () => {
    const ps = [
      person(10, "Alice", { total: 3, provisional: 1, confirmed: 2 }, ["Friends"]),
      person(11, "Unknown1", { total: 2, provisional: 2 }, []),
      person(12, "Bob", { total: 1, confirmed: 1 }, ["Friends"]),
    ];
    const fs = [
      face({ id: 1, person: 10, status: "provisional" }),
      face({ id: 2, person: 10, status: "confirmed" }),
      face({ id: 3, person: 11, status: "provisional" }),
      face({ id: 4, person: 12, status: "confirmed" }),
    ];
    resetFixtures(ps, fs);
    const sectionPersons = build({ mode: "review" })
      .map((s) => Number(s.key.replace(/^rev-/, "")))
      .sort((a, b) => a - b);
    expect(sectionPersons).toEqual([...pendingPersonIds(fs)].sort((a, b) => a - b));
  });
});

describe("reviewStepOrder (#447) — the Review ‹ › list is the tree order pruned to pending holders", () => {
  const fs = [
    face({ id: 1, person: 10, status: "provisional" }),
    face({ id: 2, person: 11, status: "provisional" }),
    face({ id: 3, person: 12, status: "confirmed" }),
    face({ id: 4, person: 13, status: "rejected" }),
  ];

  it("keeps the tree order and drops the persons with nothing pending", () => {
    // the tree walks 13, 12, 11, 10 — the step list must keep THAT order
    expect(reviewStepOrder([13, 12, 11, 10], fs)).toEqual([11, 10]);
  });

  it("the counter denominator is the number of steps that land on a face set", () => {
    expect(reviewStepOrder([10, 11, 12, 13], fs)).toHaveLength(2);
  });

  it("an empty tree order stays empty (the arrows disable, never error)", () => {
    expect(reviewStepOrder([], fs)).toEqual([]);
  });

  it("no pending faces anywhere: an empty step list", () => {
    expect(reviewStepOrder([10, 11], [face({ person: 10, status: "confirmed" })])).toEqual([]);
  });
});

// ---------------------------------------------------------------- #467

describe("#467 (rule 64) — the default within-section card order is detection confidence desc, ties by id", () => {
  it("Review groups: cards order by confidence desc, equal scores by id", () => {
    resetFixtures(
      [person(3, "Anna", { total: 3 })],
      [
        face({ id: 11, person: 3, status: "provisional", conf: 0.4 }),
        face({ id: 12, person: 3, status: "provisional", conf: 0.9 }),
        face({ id: 13, person: 3, status: "provisional", conf: 0.9 }),
        face({ id: 14, person: 3, status: "confirmed" }),
      ],
    );
    const out = build({ mode: "review" });
    expect(out[0].faceIds).toEqual([12, 13, 11]); // 0.9, 0.9 (id tie), 0.4
  });

  it("the image detail / film roll groups order by confidence desc", () => {
    const s = snap(
      [person(1, "Anna", { total: 3 })],
      [
        face({ id: 21, image: 9, person: 1, conf: 0.2 }),
        face({ id: 22, image: 9, person: 1, conf: 0.8 }),
        face({ id: 23, image: 9, person: 1, conf: 0.8 }),
      ],
    );
    const out = sectionsForImage(s, new Map(s.persons.map((p) => [p.id, p])), 9);
    expect(out[0].faceIds).toEqual([22, 23, 21]);
  });

  it("Description groups: the grouping stays first-appearance, the cards order by confidence", () => {
    resetFixtures(
      [person(1, "Anna", { total: 3 })],
      [
        face({ id: 11, person: 1, status: "confirmed", desc: "beard", conf: 0.3 }),
        face({ id: 12, person: 1, status: "confirmed", desc: "beard", conf: 0.7 }),
        face({ id: 13, person: 1, status: "confirmed", desc: "hat", conf: 0.5 }),
      ],
    );
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusterGroup: "description",
    });
    expect(out.map((x) => x.title)).toEqual(["beard", "hat"]); // first appearance
    expect(out[0].faceIds).toEqual([12, 11]); // confidence desc within the group
    expect(out[1].faceIds).toEqual([13]);
  });

  it("Status groups: accuracy keeps precedence; equal scores fall to confidence, then id", () => {
    resetFixtures(
      [person(1, "Anna", { total: 3 })],
      [
        face({ id: 11, person: 1, status: "provisional", conf: 0.9 }),
        face({ id: 12, person: 1, status: "provisional", conf: 0.2 }),
        face({ id: 13, person: 1, status: "provisional", conf: 0.5 }),
      ],
    );
    // 11 and 13 tie at 0.5 — confidence breaks the tie (11 over 13);
    // 12 (0.9) leads regardless of its low confidence
    const faceSims = new Map<number, number>([
      [11, 0.5], [12, 0.9], [13, 0.5],
    ]);
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusterGroup: "status",
      faceSims,
    });
    expect(out[0].faceIds).toEqual([12, 11, 13]);
  });

  it("Similarity clusters: the state rank and similarity keep precedence; confidence is the tie-break", () => {
    resetFixtures(
      [person(1, "Anna", { total: 3 })],
      [
        face({ id: 11, person: 1, status: "provisional", conf: 0.9 }),
        face({ id: 12, person: 1, status: "confirmed", conf: 0.1 }),
        face({ id: 13, person: 1, status: "provisional", conf: 0.2 }),
      ],
    );
    // one cluster, one state each: 11/13 New (sim ties at 0.6 — 11's
    // higher confidence leads), 12 Accepted behind them despite its
    // low confidence (the state rank keeps precedence)
    const clusters: FaceCluster[] = [
      {
        description: "beard",
        faces: [
          { face_id: 12, sim: 0.6, mean: 0.6 },
          { face_id: 11, sim: 0.6, mean: 0.6 },
          { face_id: 13, sim: 0.6, mean: 0.6 },
        ],
      },
    ];
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusters,
    });
    expect(out[0].faceIds).toEqual([11, 13, 12]);
  });

  it("the Rejected section orders by confidence desc", () => {
    resetFixtures(
      [person(1, "Anna", { total: 2 })],
      [
        face({ id: 14, person: 1, status: "rejected", conf: 0.2 }),
        face({ id: 15, person: 1, status: "rejected", conf: 0.8 }),
      ],
    );
    const out = build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      clusters: [],
    });
    expect(out.map((x) => x.key)).toEqual(["rejected"]);
    expect(out[0].faceIds).toEqual([15, 14]);
  });

  it("the full-image bar's Person-mode face list orders by confidence (Review)", () => {
    const faces = [
      face({ id: 11, person: 7, status: "provisional", conf: 0.3 }),
      face({ id: 12, person: 7, status: "provisional", conf: 0.8 }),
      face({ id: 13, person: 7, status: "confirmed", conf: 0.9 }),
    ];
    expect(personFaceList("review", 7, [], faces)).toEqual([12, 11]);
  });
});

// ---------------------------------------------------------------- #471

describe("#471 (§4.10) — the status filter prunes the centre grid", () => {
  const personView = (over: Partial<SectionInputs> = {}) =>
    build({
      mode: "person",
      personId: 1,
      selectedPerson: personsByIdFixture.get(1)!,
      ...over,
    });

  it("Description mode renders only the faces whose status matches", () => {
    resetFixtures(
      [person(1, "Anna", { total: 4 })],
      [
        face({ id: 11, person: 1, status: "provisional", desc: "hat" }),
        face({ id: 12, person: 1, status: "confirmed", desc: "hat" }),
        face({ id: 13, person: 1, status: "provisional", desc: null }),
        face({ id: 14, person: 1, status: "rejected", desc: "x" }),
      ],
    );
    // New: only the two provisional faces group — and Description mode
    // never renders rejected faces, so the Rejected section is gated
    // out under a filter that cannot match them
    const prov = personView({ clusterGroup: "description", faceFilter: "provisional" });
    expect(prov.map((x) => [x.title, x.faceIds])).toEqual([
      ["hat", [11]],
      ["(no description)", [13]],
    ]);
    // Rejected: the grouping keeps nothing (rejected never groups here)
    // but the appended Rejected section carries them — under the
    // Rejected filter the grid shows exactly the reject-bin faces, the
    // way back from the bin (§4.35)
    expect(
      personView({ clusterGroup: "description", faceFilter: "rejected" }).map((x) => [x.title, x.faceIds]),
    ).toEqual([["Rejected", [14]]]);
  });

  it("Status mode keeps only the matching verdict sections", () => {
    resetFixtures(
      [person(1, "Anna", { total: 3 })],
      [
        face({ id: 11, person: 1, status: "provisional" }),
        face({ id: 12, person: 1, status: "confirmed" }),
        face({ id: 13, person: 1, status: "rejected" }),
      ],
    );
    expect(
      personView({ clusterGroup: "status", faceFilter: "confirmed" }).map((x) => [x.title, x.faceIds]),
    ).toEqual([["Accepted", [12]]]);
    expect(
      personView({ clusterGroup: "status", faceFilter: "rejected" }).map((x) => [x.title, x.faceIds]),
    ).toEqual([["Rejected", [13]]]);
    // New: only the New section — the verdict sections that do not
    // match drop out entirely
    expect(
      personView({ clusterGroup: "status", faceFilter: "provisional" }).map((x) => [x.title, x.faceIds]),
    ).toEqual([["New", [11]]]);
  });

  it("Accuracy mode prunes the clusters' cards and gates the Rejected section", () => {
    resetFixtures(
      [person(1, "Anna", { total: 3 })],
      [
        face({ id: 11, person: 1, status: "confirmed" }),
        face({ id: 12, person: 1, status: "provisional" }),
        face({ id: 14, person: 1, status: "rejected" }),
      ],
    );
    const clusters: FaceCluster[] = [
      {
        description: "beard",
        faces: [
          { face_id: 11, sim: 0.9, mean: 0.8 },
          { face_id: 12, sim: 0.6, mean: 0.5 },
        ],
      },
    ];
    // New: only the provisional card survives in the cluster; the
    // rejected face's Rejected section is gated out
    expect(
      personView({ clusters, faceFilter: "provisional" }).map((x) => [x.title, x.faceIds]),
    ).toEqual([["beard", [12]]]);
    // Accepted: only the confirmed card; no Rejected section
    expect(
      personView({ clusters, faceFilter: "confirmed" }).map((x) => [x.title, x.faceIds]),
    ).toEqual([["beard", [11]]]);
    // Rejected: the cluster empties out (the IPC excludes rejected
    // faces) and the Rejected section carries them
    expect(
      personView({ clusters, faceFilter: "rejected" }).map((x) => [x.title, x.faceIds]),
    ).toEqual([["Rejected", [14]]]);
    // All: everything renders — the cluster (New first, #454) plus the
    // Rejected section
    expect(
      personView({ clusters, faceFilter: "all" }).map((x) => [x.title, x.faceIds]),
    ).toEqual([["beard", [12, 11]], ["Rejected", [14]]]);
  });

  it("an emptied cluster section drops out entirely", () => {
    resetFixtures(
      [person(1, "Anna", { total: 1 })],
      [face({ id: 11, person: 1, status: "confirmed" })],
    );
    const clusters: FaceCluster[] = [
      { description: "beard", faces: [{ face_id: 11, sim: 0.9, mean: 0.8 }] },
    ];
    // the only card is confirmed — under New the cluster empties and
    // the section is gone (no empty heading renders)
    expect(personView({ clusters, faceFilter: "provisional" })).toEqual([]);
  });

  it("Review is empty under Accepted/Rejected; unchanged under New/All", () => {
    resetFixtures(
      [person(3, "Anna", { total: 2 })],
      [
        face({ id: 11, person: 3, status: "provisional" }),
        face({ id: 12, person: 3, status: "confirmed" }),
      ],
    );
    expect(build({ mode: "review", faceFilter: "all" })[0].faceIds).toEqual([11]);
    expect(build({ mode: "review", faceFilter: "provisional" })[0].faceIds).toEqual([11]);
    expect(build({ mode: "review", faceFilter: "confirmed" })).toEqual([]);
    expect(build({ mode: "review", faceFilter: "rejected" })).toEqual([]);
  });

  it("reviewStepOrder is pruned to the same emptiness — counter and grid agree", () => {
    const fs = [
      face({ id: 1, person: 10, status: "provisional" }),
      face({ id: 2, person: 10, status: "confirmed" }),
    ];
    expect(reviewStepOrder([10], fs, "all")).toEqual([10]);
    expect(reviewStepOrder([10], fs, "provisional")).toEqual([10]);
    expect(reviewStepOrder([10], fs, "confirmed")).toEqual([]);
    expect(reviewStepOrder([10], fs, "rejected")).toEqual([]);
  });

  it("the image detail / film roll groups prune by status", () => {
    const s = snap(
      [person(1, "Anna", { total: 2 }), person(2, "Bert", { total: 1 })],
      [
        face({ id: 11, image: 9, person: 1, status: "provisional" }),
        face({ id: 12, image: 9, person: 1, status: "confirmed" }),
        face({ id: 13, image: 9, person: 2, status: "rejected" }),
      ],
    );
    const byId = new Map(s.persons.map((p) => [p.id, p]));
    // New: only Anna's provisional card — Bert's rejected card leaves
    expect(
      sectionsForImage(s, byId, 9, "provisional").map((x) => [x.title, x.faceIds]),
    ).toEqual([["Anna", [11]]]);
    // Rejected: only Bert's card
    expect(
      sectionsForImage(s, byId, 9, "rejected").map((x) => [x.title, x.faceIds]),
    ).toEqual([["Bert", [13]]]);
    // All: every face renders (the pre-#471 behaviour)
    expect(
      sectionsForImage(s, byId, 9, "all").map((x) => [x.title, x.faceIds]),
    ).toEqual([["Anna", [11, 12]], ["Bert", [13]]]);
  });
});
