// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the commit engine's pure core (commit.ts), co-tested like
// stage.ts / reviewFlow.ts: the op routing (what one field stage
// becomes, in call order — including the batch grouping: one distinct
// owner per group-only stage, one value per description command), the
// direct-commit plan (the claimed flag + the accept
// scope), the group-op owners, and the accept routing / advance scope.
// Run: npm test (vitest run)
import { describe, expect, it } from "vitest";
import type { Face, Person } from "./api";
import {
  ownersForGroupOps,
  followAfterEditMode,
  ownerAfterEdit,
  paneFollowAfterEdit,
  renameSurvivorId,
  planEditCommit,
  planNoteOps,
  planStageOps,
  reviewScope,
  routeAccept,
} from "./commit";
import { acceptAdvancePlan, type ReviewTarget } from "./reviewFlow";
import type { Stage } from "./stage";

const person = (id: number, name: string): Person => ({
  id,
  name,
  state: "ok",
  note: null,
  primary_face_id: null,
  primary_pinned: 0,
  created_at: "",
  groups: [],
  counts: { total: 0, provisional: 0, confirmed: 0, rejected: 0 },
});

const face = (id: number, person_id: number | null, link_status = "provisional"): Face =>
  ({
    id,
    image_id: 1,
    person_id,
    x: 0, y: 0, w: 0, h: 0,
    name: null,
    seq: 1,
    description: null,
    confidence: 1,
    link_status,
    state: "ok",
    rotation: 0,
    import_id: null,
  }) as unknown as Face;

const faces = (fs: Face[]) => new Map(fs.map((f) => [f.id, f]));
const persons = (ps: Person[]) => new Map(ps.map((p) => [p.id, p]));

describe("planStageOps (#259) — the #77 routing, in call order", () => {
  it("a NAME stage leads with assign_person; the group rides its argument", () => {
    const out = planStageOps(
      { faceIds: [1, 2], name: "Alice" },
      faces([face(1, 7), face(2, 7)]),
      persons([])
    );
    expect(out).toEqual([
      { kind: "assign", ids: [1, 2], name: "Alice", group: "" },
    ]);
  });

  it("a NAME stage with a group lands set_person_group ONLY when the target person pre-existed (F2)", () => {
    const fs = faces([face(1, 7)]);
    const ps = persons([person(9, "Smith")]);
    // name taken by person 9 — the group part must not touch assign_person
    expect(
      planStageOps({ faceIds: [1], name: "Smith", group: "family" }, fs, ps)
    ).toEqual([
      { kind: "assign", ids: [1], name: "Smith", group: "family" },
      { kind: "setPersonGroup", personId: 9, group: "family" },
    ]);
    // new name — no set_person_group (the group argument covers create)
    expect(
      planStageOps({ faceIds: [1], name: "New Name", group: "family" }, fs, ps)
    ).toEqual([
      { kind: "assign", ids: [1], name: "New Name", group: "family" },
    ]);
  });

  it("name wins over group (the original if/elseif) — a name+group stage never runs the group-only path", () => {
    const out = planStageOps(
      { faceIds: [1], name: "Alice", group: "family" },
      faces([face(1, 7)]),
      persons([])
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "assign", name: "Alice" });
  });

  it("a GROUP-ONLY stage: one cmd per DISTINCT owner (grouped by person), in first-seen order", () => {
    const fs = faces([face(1, 7), face(2, 9), face(3, 7), face(4, 9)]);
    expect(planStageOps({ faceIds: [1, 2, 3, 4], group: "family" }, fs, persons([])))
      .toEqual([
        { kind: "setPersonGroup", personId: 7, group: "family" },
        { kind: "setPersonGroup", personId: 9, group: "family" },
      ]);
  });

  it("a GROUP-ONLY stage with no writer hits the #165 defensive info branch — and desc still commits", () => {
    const fs = faces([face(1, null)]);
    const out = planStageOps({ faceIds: [1], group: "family", desc: "a|b" }, fs, persons([]));
    expect(out).toEqual([
      { kind: "info", msg: "nothing to group — these faces have no person" },
      { kind: "setDescription", ids: [1], desc: "a|b" },
    ]);
  });

  it("a DESCRIPTION stage is ONE batched command over the whole id set (#209)", () => {
    const out = planStageOps(
      { faceIds: [1, 2, 3], desc: "beard|glasses" },
      faces([face(1, 7), face(2, 9), face(3, 9)]),
      persons([])
    );
    expect(out).toEqual([
      { kind: "setDescription", ids: [1, 2, 3], desc: "beard|glasses" },
    ]);
  });

  it("name + desc: assign first, then the description command (order pinned)", () => {
    const out = planStageOps(
      { faceIds: [1], name: "Alice", desc: "d" },
      faces([face(1, 7)]),
      persons([])
    );
    expect(out.map((a) => a.kind)).toEqual(["assign", "setDescription"]);
  });
});

describe("planEditCommit (#259, v27.0/#396) — the direct-commit plan", () => {
  const A = { faceIds: [1, 2] };
  const B = { faceIds: [2, 3], desc: "x" };

  it("no field stages: the run still accepts its scope (§4.30)", () => {
    const plan = planEditCommit([], [5]);
    expect(plan.union).toEqual([]);
    expect(plan.acceptScope).toEqual([5]);
  });

  it("the staged union dedups stages that overlap faces", () => {
    const plan = planEditCommit([A, B], undefined);
    expect(plan.union).toEqual([1, 2, 3]);
    expect(plan.acceptScope).toEqual([1, 2, 3]); // empty acceptIds ⇒ the union
  });

  it("the caller's displayed scope wins when non-empty (#166)", () => {
    expect(planEditCommit([A], [5]).acceptScope).toEqual([5]);
    expect(planEditCommit([A], []).acceptScope).toEqual([1, 2]); // empty ⇒ fallback
  });

  // #480 D2: the claimed flag is retired — accept confirms every
  // face, rejected included; a name stage claims rejected faces onto
  // the typed person (the claim rule, §4.35) and the scope accept then
  // confirms them as-is. No guard flags the accept any more.
});

describe("ownersForGroupOps (#259) — the #181 owners", () => {
  it("the staged deltas carry the FRESH owner — later deltas win, scanned last-first", () => {
    const fs = faces([face(1, 7), face(2, 7)]);
    const deltas = [
      { faces: [{ id: 1, person_id: 9 }] },
      { faces: [{ id: 2, person_id: 11 }] },
      { faces: [{ id: 1, person_id: 13 }] }, // the claim moved face 1 again
    ];
    expect(ownersForGroupOps([1, 2], deltas as never, fs)).toEqual([13, 11]);
  });

  it("untouched faces fall back to the pre-existing snapshot; null owners never claim", () => {
    const fs = faces([face(1, 7), face(2, null)]);
    expect(ownersForGroupOps([1, 2], [], fs)).toEqual([7]);
  });

  it("dedups to one owner per distinct person (one call per op over ALL owners, #209)", () => {
    const fs = faces([face(1, 7), face(2, 7), face(3, 9)]);
    expect(ownersForGroupOps([1, 2, 3], [], fs)).toEqual([7, 9]);
  });
});

describe("followAfterEditMode (#532) — Person mode never re-anchors on an Edit commit", () => {
  it("Person mode: no follow — the anchor stays with the initially selected person", () => {
    expect(followAfterEditMode("person")).toBe(false);
  });

  it("Review: no follow — the drain-advance owns the anchor (§4.30)", () => {
    expect(followAfterEditMode("review")).toBe(false);
  });

  it("Rolls / full-image: the #499 follow still applies", () => {
    expect(followAfterEditMode("rolls")).toBe(true);
  });
});

describe("renameSurvivorId (#547) — the rename survivor comes from the commit delta", () => {
  const delta = (persons: Person[] | null | undefined) =>
    ({ version: 2, base: 1, drifted: false, persons, removed: [] }) as never;

  it("a fresh name: the newly created person (not the swept origin)", () => {
    // named origin id 7 renamed to Bob — assign INSERTed id 42 and
    // swept 7, so the pre-commit guess (7) is a dead id
    expect(renameSurvivorId(delta([person(42, "Bob")]), "Bob", 7)).toBe(42);
  });

  it("a taken name: the merge target, even when other persons ride the delta", () => {
    expect(
      renameSurvivorId(delta([person(9, "Alice"), person(13, "Bob")]), "Bob", 9),
    ).toBe(13);
  });

  it("an in-place rename (UnknownN): the same id, now bearing the new name", () => {
    expect(renameSurvivorId(delta([person(7, "Alice")]), "Alice", 7)).toBe(7);
  });

  it("no matching row (drifted refresh / persons absent): the pre-commit fallback", () => {
    expect(renameSurvivorId(delta([person(7, "Unknown3")]), "Alice", 7)).toBe(7);
    expect(renameSurvivorId(delta(null), "Alice", 9)).toBe(9);
    expect(renameSurvivorId(delta(undefined), "Alice", 9)).toBe(9);
    expect(renameSurvivorId(null, "Alice", 9)).toBe(9);
  });
});

describe("paneFollowAfterEdit (#499) — the right pane follows faces-grid edits", () => {
  const moved = (id: number, owner: number | null) => ({ faces: [{ id, person_id: owner }] });

  it("assign to a known person moves the anchor to that person", () => {
    const fs = faces([face(1, 7), face(2, 7)]);
    expect(paneFollowAfterEdit(7, [{ faceIds: [1, 2], name: "Alice" }], [moved(1, 9), moved(2, 9)] as never, fs)).toBe(9);
  });

  it("a fresh person (multi-owner scope) moves the anchor to the new person", () => {
    const fs = faces([face(1, 7), face(2, 8)]);
    expect(paneFollowAfterEdit(7, [{ faceIds: [1, 2], name: "New" }], [moved(1, 42), moved(2, 42)] as never, fs)).toBe(42);
  });

  it("an in-place rename keeps the anchor (owner unchanged — the delta updates the pane)", () => {
    const fs = faces([face(1, 7)]);
    expect(paneFollowAfterEdit(7, [{ faceIds: [1], name: "Alice" }], [moved(1, 7)] as never, fs)).toBeNull();
  });

  it("group/note/description-only commits keep the anchor (no face row or same owner)", () => {
    const fs = faces([face(1, 7)]);
    expect(paneFollowAfterEdit(7, [{ faceIds: [1], group: "family|smiths" }], [] as never, fs)).toBeNull();
    expect(paneFollowAfterEdit(7, [{ faceIds: [1], note: "hi" }], [{ persons: [{ id: 7 }] }] as never, fs)).toBeNull();
    expect(paneFollowAfterEdit(7, [{ faceIds: [1], desc: "beard" }], [moved(1, 7)] as never, fs)).toBeNull();
  });

  it("edits to other persons' faces keep the anchor; no anchor keeps nothing", () => {
    const fs = faces([face(1, 7), face(2, 8)]);
    expect(paneFollowAfterEdit(7, [{ faceIds: [2], name: "Bob" }], [moved(2, 9)] as never, fs)).toBeNull();
    expect(paneFollowAfterEdit(null, [{ faceIds: [1], name: "Alice" }], [moved(1, 9)] as never, fs)).toBeNull();
  });

  it("the latest delta wins when a face moves twice in one commit", () => {
    const fs = faces([face(1, 7)]);
    expect(paneFollowAfterEdit(7, [{ faceIds: [1], name: "Alice" }], [moved(1, 9), moved(1, 13)] as never, fs)).toBe(13);
  });

  it("an unowned post-commit face keeps the anchor (defensive)", () => {
    const fs = faces([face(1, 7)]);
    expect(paneFollowAfterEdit(7, [{ faceIds: [1], name: "Alice" }], [moved(1, null)] as never, fs)).toBeNull();
  });
});

describe("ownerAfterEdit (#539) — the full-image anchor follows the acted face", () => {
  const moved = (id: number, owner: number | null) => ({ faces: [{ id, person_id: owner }] });

  it("assign to a known person returns the post-commit owner (any prior anchor)", () => {
    const fs = faces([face(1, 7), face(2, 7)]);
    expect(ownerAfterEdit([{ faceIds: [1, 2], name: "Alice" }], [moved(1, 9), moved(2, 9)] as never, fs)).toBe(9);
  });

  it("an in-place rename returns the (unchanged) owner — the pane shows the renamed person", () => {
    const fs = faces([face(1, 7)]);
    expect(ownerAfterEdit([{ faceIds: [1], name: "Alice" }], [moved(1, 7)] as never, fs)).toBe(7);
  });

  it("group/note-only commits return the pre-commit owner (no face delta row)", () => {
    const fs = faces([face(1, 7)]);
    expect(ownerAfterEdit([{ faceIds: [1], group: "family|smiths" }], [] as never, fs)).toBe(7);
    expect(ownerAfterEdit([{ faceIds: [1], note: "hi" }], [{ persons: [{ id: 7 }] }] as never, fs)).toBe(7);
  });

  it("the latest delta wins when a face moves twice in one commit", () => {
    const fs = faces([face(1, 7)]);
    expect(ownerAfterEdit([{ faceIds: [1], name: "Alice" }], [moved(1, 9), moved(1, 13)] as never, fs)).toBe(13);
  });

  it("the first acted face in stage order decides", () => {
    const fs = faces([face(1, 7), face(2, 8)]);
    expect(ownerAfterEdit([{ faceIds: [2], name: "Bob" }], [moved(2, 9)] as never, fs)).toBe(9);
  });

  it("no acted face, or an unowned post-commit face, returns null (leave the anchor alone)", () => {
    expect(ownerAfterEdit([], [], faces([]))).toBeNull();
    expect(ownerAfterEdit([{ faceIds: [] }], [], faces([]))).toBeNull();
    const fs = faces([face(1, 7)]);
    expect(ownerAfterEdit([{ faceIds: [1], name: "Alice" }], [moved(1, null)] as never, fs)).toBeNull();
  });
});

describe("planNoteOps (#307, v19.0) — the person-note writes", () => {
  it("per DISTINCT owner of the note stages; later stages win per person", () => {
    const fs = faces([face(1, 7), face(2, 7), face(3, 9)]);
    const stages: Stage[] = [
      { faceIds: [1], note: "first" },
      { faceIds: [2, 3], note: "second" }, // person 7 covered again — later wins
    ];
    expect(planNoteOps(stages, [], fs, new Map())).toEqual([
      { personId: 7, note: "second" },
      { personId: 9, note: "second" },
    ]);
  });

  it("the fresh deltas carry the owner (a same-Accept assignment) and the base note", () => {
    const fs = faces([face(1, 7)]);
    // the claim moved face 1 onto person 13 in this run
    const deltas = [
      {
        faces: [{ id: 1, person_id: 13 }],
        persons: [{ ...person(13, "New"), note: "existing" } as unknown as Person],
      },
    ];
    expect(planNoteOps([{ faceIds: [1], note: "added" }], deltas as never, fs, new Map()))
      .toEqual([{ personId: 13, note: "added" }]);
    // add-mode appends to the FRESH person row's note
    expect(planNoteOps([{ faceIds: [1], note: "|added" }], deltas as never, fs, new Map()))
      .toEqual([{ personId: 13, note: "existing added" }]);
  });

  it("add-mode appends to the snapshot note (single-space concat); a noteless person gets the text", () => {
    const fs = faces([face(1, 7), face(2, 9)]);
    const ps = new Map<number, Person>([
      [7, { ...person(7, "A"), note: "kept" } as unknown as Person],
      // person 9 has no note — the text becomes the note
      [9, { ...person(9, "B"), note: null } as unknown as Person],
    ]);
    expect(planNoteOps([{ faceIds: [1, 2], note: "|intro" }], [], fs, ps)).toEqual([
      { personId: 7, note: "kept intro" },
      { personId: 9, note: "intro" },
    ]);
  });

  it("plain text replaces every owner's note; an empty value clears", () => {
    const fs = faces([face(1, 7)]);
    const ps = new Map<number, Person>([[7, { ...person(7, "A"), note: "old" } as unknown as Person]]);
    expect(planNoteOps([{ faceIds: [1], note: "new" }], [], fs, ps))
      .toEqual([{ personId: 7, note: "new" }]);
    expect(planNoteOps([{ faceIds: [1], note: "" }], [], fs, ps))
      .toEqual([{ personId: 7, note: "" }]);
  });

  it("stages without a note never write; a scope with no owners writes nothing", () => {
    const fs = faces([face(1, null)]);
    expect(planNoteOps([{ faceIds: [1], name: "x" }], [], fs, new Map())).toEqual([]);
    expect(planNoteOps([{ faceIds: [1], note: "x" }], [], fs, new Map())).toEqual([]);
  });
});

describe("routeAccept + reviewScope (#259) — the accept routing / advance", () => {
  // #459: the section keys carry the person id (`rev-<pid>`, the
  // reviewSectionKey format) — the hand-over walks the #447 step list
  const sections = [
    { key: "rev-1", faceIds: [10, 11] },
    { key: "rev-2", faceIds: [20] },
    { key: "rev-3", faceIds: [30, 31] },
  ];
  const stepList = [1, 2, 3];

  it("#480 D2: a rejected-only scope is no longer inert — accept confirms it as-is", () => {
    // the old #165 inert guard ("assign a person to bring it back") is
    // retired: ✓ on a bin face confirms its link as-is; an assignment
    // is the claim route (§4.35)
    expect(routeAccept("review", [1], null, null, sections)).toMatchObject({ kind: "review" });
    expect(routeAccept("person", [1, 2], null, null, sections)).toEqual({ kind: "plain" });
  });

  it("#188/§4.40: outside Review the verdict is plain (no any-view widening)", () => {
    for (const mode of ["person", "rolls"] as const)
      expect(routeAccept(mode, [1], null, null, sections)).toEqual({ kind: "plain" });
  });

  it("Review: the acted key anchors on last-selected › hovered › first id (§4.25)", () => {
    expect(routeAccept("review", [10, 11], 11, 10, sections)).toMatchObject({
      kind: "review", actedKey: "rev-1",
    });
    const last = routeAccept("review", [20], null, null, sections);
    expect(last).toMatchObject({ kind: "review", actedKey: "rev-2" }); // ids[0] fallback
    const hover = routeAccept("review", [30], null, 31, sections);
    expect(hover).toMatchObject({ kind: "review", actedKey: "rev-3" });
  });

  it("an anchor outside every section ⇒ actedKey null ⇒ no advance at all", () => {
    const r = routeAccept("review", [10], 99, null, sections);
    expect(r).toEqual({ kind: "review", actedKey: null });
    const plan = acceptAdvancePlan(sections, stepList, (r as { actedKey: string | null }).actedKey, [10]);
    expect(plan).toBeNull();
    expect(reviewScope(plan)).toEqual({ selection: [], reveal: null });
  });

  it("the advance scope: partial accept stays on the section's REMAINING faces; a drained one hands over", () => {
    // partial: face 11 not accepted
    let plan: ReviewTarget | null = acceptAdvancePlan(sections, stepList, "rev-1", [10]);
    expect(reviewScope(plan)).toEqual({ selection: [11], reveal: 11 });
    // drained: hand over to the NEXT step-list person's faces entirely
    plan = acceptAdvancePlan(sections, stepList, "rev-2", [20]);
    expect(reviewScope(plan)).toEqual({ selection: [30, 31], reveal: 30 });
    // last section: the advance clears the selection
    plan = acceptAdvancePlan(sections, stepList, "rev-3", [30, 31]);
    expect(reviewScope(plan)).toEqual({ selection: [], reveal: null });
  });
});
