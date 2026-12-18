// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.44 (stage 4) — the context-menu compositions are pure; this
// suite pins the rules the three menus run on:
// §4.14 the multi-scope label suffixes + one-face-only entries
// §4.18 the Rejected-scope rule / the distinct-persons Add group…
// 'Open full image' omitted while the image is in the split
// §4.39 the thumbnail scope (selection ∩ branch, else the thumb)
// one-item-only entries disable for a multi-scope
// The wiring itself runs against the WebKitGTK window in gui-mock
// (C39–C43, C52 check the composed menus live).
import { describe, expect, it } from "vitest";
import {
  faceMenuGroups,
  thumbMenuGroups,
  imageAreaMenuGroups,
  rollBranchMenuGroups,
  refcropMenuGroups,
  personPaneMenuGroups,
  type FaceMenuInput,
  type ThumbMenuInput,
  type ImageAreaMenuInput,
} from "./menus";
import type { Face, ImageRow, Person } from "./api";
import type { Section } from "./components/FaceGrid";

let nextId = 300;

function face(o: {
  id?: number;
  image?: number;
  person?: number | null;
  status?: string;
} = {}): Face {
  const id = o.id ?? nextId++;
  return {
    id,
    image_id: o.image ?? 9,
    person_id: o.person === undefined ? 1 : o.person,
    x: 0, y: 0, w: 1, h: 1,
    name: "ignored",
    seq: 0,
    description: null,
    confidence: 0,
    link_status: o.status ?? "provisional",
    state: "live",
    rotation: 0, inversion: "none",
    import_id: null,
    created_at: "",
  };
}

function img(id: number): ImageRow {
  return {
    id,
    primary_path: "/x/a.jpg",
  } as unknown as ImageRow; // the composer never reads beyond the ids
}

const section = (faceIds: number[]): Section => ({
  key: "k",
  title: "t",
  faceIds,
});

/** flat label lookup over all groups/entries */
function item(
  groups: { title?: string; items: { label: string; disabled?: boolean; hint?: string; danger?: boolean; onClick: () => void }[] }[],
  label: string,
) {
  return groups.flatMap((g) => g.items).find((i) => i.label === label);
}

const noOp = () => {};

/** person 1 is a known, named person — the default fixture owner, so
    the Reject entry is offered unless a case overrides personsById */
const person = (id: number, name: string): Person =>
  ({
    id,
    name,
    state: "live",
    note: null,
    primary_face_id: null,
    primary_pinned: 0,
    created_at: "",
    groups: [],
    counts: { total: 0, provisional: 0, confirmed: 0, rejected: 0 },
  }) as Person;

/** complete callback bag; individual cases override what they pin */
const faceCb = {
  personsById: new Map<number, Person>([[1, person(1, "Alice")]]),
  actionScope: (id: number) => [id],
  toggle: noOp,
  toggleMany: noOp,
  doAccept: noOp,
  doReject: noOp,
  doDelete: noOp,
  doRevert: noOp,
  doRematch: noOp,
  rematchIds: [] as number[],
  doPrimary: noOp,
  doRefcrop: noOp,
  rotateFace: noOp,
  changeSel: noOp,
  openEdit: noOp,
  openFullImage: noOp,
  addFaceGroup: noOp,
  splitImageId: null as number | null,
};

const thumbCb = {
  openImageInView: noOp,
  rotateImages: noOp,
  // #452 (§4.32): the batch flip twin of rotateImages
  flipImages: noOp,
  openInViewer: noOp,
  rollImport: new Map<number, number>(),
  openRollPath: noOp,
  doAccept: noOp,
  changeSel: noOp,
  // #449 (§4.63): the destructive pair — the entries exist, the scope
  // is empty so Rematch greys out
  rematchIds: [] as number[],
  doRemoveImages: noOp,
  doRematch: noOp,
};

// #449 (§4.63) — the destructive pair's fixture wiring for the
// image-area and roll-branch menus (empty scope ⇒ Rematch greyed out)
const area449 = { rematchIds: [] as number[], doRemoveImage: noOp, doRematch: noOp };
const branch449 = {
  imageCount: 0,
  rematchIds: [] as number[],
  doRemoveImages: noOp,
  doRematch: noOp,
};

describe("faceMenuGroups (#49, §4.18, #51)", () => {
  it("labels scope-width actions with '(N selected)' for a multi-scope", () => {
    const f = face({ id: 1 });
    const g = faceMenuGroups({
      ...faceCb,
      id: 1,
      face: f,
      sel: new Set<number>(),
      section: null,
      facesById: new Map<number, Face>([[1, f], [2, f], [3, f]]),
      actionScope: () => [1, 2, 3],
    });
    expect(item(g, "Accept (3 selected)")).toBeTruthy();
    expect(item(g, "Reject (3 selected)")).toBeTruthy();
    expect(item(g, "Rotate crop 90° CW (3 selected)")).toBeTruthy();
    expect(item(g, "Edit… (3 selected)")).toBeTruthy();
    expect(g.some((gr) => gr.title === "Face — 3 selected")).toBe(true);
  });

  it("keeps the plain labels for a single-face scope", () => {
    const g = faceMenuGroups({
      ...faceCb,
      id: 1,
      face: face({ id: 1 }),
      sel: new Set<number>(),
      section: null,
      facesById: new Map<number, Face>(),
    });
    expect(item(g, "Accept")).toBeTruthy();
    expect(item(g, "Accept (1 selected)")).toBeFalsy();
  });

  it("an empty selection scopes the menu to the card and offers Select — right-click never selects (#426/§4.14)", () => {
    const f = face({ id: 1 });
    const calls: number[][] = [];
    const g = faceMenuGroups({
      ...faceCb,
      id: 1,
      face: f,
      sel: new Set<number>(), // empty — the cursor-as-target fallback
      section: null,
      facesById: new Map<number, Face>([[1, f]]),
      actionScope: (id: number) => [id],
      doAccept: (ids: number[]) => calls.push(ids),
    });
    // the entry reflects the card's actual selection state — not a
    // phantom auto-selection
    expect(item(g, "Select")).toBeTruthy();
    expect(item(g, "Deselect")).toBeFalsy();
    item(g, "Accept")!.onClick();
    expect(calls).toEqual([[1]]); // the card only — the selection stays empty
  });

  it("offers the rematch entry, disabled without eligible faces (§4.62)", () => {
    const base = {
      ...faceCb,
      id: 1,
      face: face({ id: 1 }),
      sel: new Set<number>(),
      section: null,
      facesById: new Map<number, Face>([[1, face({ id: 1 })]]),
      actionScope: () => [1],
    };
    // no eligible face in the scope — the entry greys out (not an error)
    const off = faceMenuGroups({ ...base, rematchIds: [] });
    expect(item(off, "Rematch onto known persons")?.disabled).toBe(true);
    // an eligible subset — the entry acts on it
    const on = faceMenuGroups({ ...base, rematchIds: [1] });
    expect(item(on, "Rematch onto known persons")?.disabled).toBeFalsy();
  });

  it("#480: disables Reject when no face of the scope sits on a known, named person", () => {
    // face 1 is rejected (its person is absent from the map — a bin
    // face, not rejectable); face 2 sits on Alice (known) — offered
    const g = faceMenuGroups({
      ...faceCb,
      id: 1,
      face: face({ id: 1 }),
      sel: new Set<number>(),
      section: null,
      actionScope: () => [1, 2],
      facesById: new Map<number, Face>([
        [1, face({ id: 1, status: "rejected", person: 2 })],
        [2, face({ id: 2, status: "confirmed", person: 1 })],
      ]),
    });
    expect(item(g, "Reject (2 selected)")!.disabled).toBe(false);
    // every face on an UnknownN — no identity claim in the scope
    const g2 = faceMenuGroups({
      ...faceCb,
      id: 1,
      face: face({ id: 1, person: 3 }),
      sel: new Set<number>(),
      section: null,
      actionScope: () => [1, 2],
      facesById: new Map<number, Face>([
        [1, face({ id: 1, person: 3 })],
        [2, face({ id: 2, person: 3 })],
      ]),
      personsById: new Map<number, Person>([[3, person(3, "Unknown2")]]),
    });
    expect(item(g2, "Reject (2 selected)")!.disabled).toBe(true);
  });

  it("offers Delete over the whole scope, danger-styled, never disabled (§4.58/#397)", () => {
    const calls: number[][] = [];
    const g = faceMenuGroups({
      ...faceCb,
      doDelete: (ids: number[]) => calls.push(ids),
      id: 1,
      face: face({ id: 1 }),
      sel: new Set<number>(),
      section: null,
      actionScope: () => [1, 2],
      facesById: new Map<number, Face>([
        [1, face({ id: 1, status: "rejected" })],
        [2, face({ id: 2, status: "confirmed" })],
      ]),
    });
    const del = item(g, "Delete (2 selected)");
    expect(del).toBeTruthy();
    // never disabled: a discarded face is out of the grid, so the scope
    // can never be all-discarded (Reject's disable rule does NOT apply)
    expect(del!.disabled).toBeFalsy();
    del!.onClick();
    expect(calls).toEqual([[1, 2]]);
    // a single-face scope keeps the plain label
    const g1 = faceMenuGroups({
      ...faceCb,
      id: 1,
      face: face({ id: 1 }),
      sel: new Set<number>(),
      section: null,
      facesById: new Map<number, Face>(),
    });
    expect(item(g1, "Delete")).toBeTruthy();
    expect(item(g1, "Delete (1 selected)")).toBeFalsy();
  });

  it("offers Revert over the whole scope, never disabled, not danger (§4.59/#399)", () => {
    const calls: number[][] = [];
    const g = faceMenuGroups({
      ...faceCb,
      doRevert: (ids: number[]) => calls.push(ids),
      id: 1,
      face: face({ id: 1 }),
      sel: new Set<number>(),
      section: null,
      actionScope: () => [1, 2],
      facesById: new Map<number, Face>([
        [1, face({ id: 1 })],
        [2, face({ id: 2 })],
      ]),
    });
    const rev = item(g, "Revert (2 selected)");
    expect(rev).toBeTruthy();
    // never disabled: a scope already on its provisional link is an
    // informed no-op (§4.59 — "never an error"), so the entry always fires
    expect(rev!.disabled).toBeFalsy();
    // Revert restores — it is not a destructive action (no danger styling)
    expect(rev!.danger).toBeFalsy();
    rev!.onClick();
    expect(calls).toEqual([[1, 2]]);
    // a single-face scope keeps the plain label
    const g1 = faceMenuGroups({
      ...faceCb,
      id: 1,
      face: face({ id: 1 }),
      sel: new Set<number>(),
      section: null,
      facesById: new Map<number, Face>(),
    });
    expect(item(g1, "Revert")).toBeTruthy();
    expect(item(g1, "Revert (1 selected)")).toBeFalsy();
  });

  it("greys the one-face-only entries for a multi-scope (#182/§4.14)", () => {
    const f = face({ id: 1, status: "confirmed" });
    const g = faceMenuGroups({
      ...faceCb,
      id: 1,
      face: f,
      sel: new Set<number>(),
      section: null,
      actionScope: () => [1, 2],
      facesById: new Map<number, Face>([[1, f]]),
    });
    expect(item(g, "Set as primary")!.disabled).toBe(true);
    expect(item(g, "Add as reference")!.disabled).toBe(true);
    expect(item(g, "Rotate crop 90° CW (2 selected)")!.disabled).toBe(true);
  });

  it("omits 'Open full image' while the face's image IS the split (#51)", () => {
    const f = face({ id: 1, image: 9 });
    const withIt = faceMenuGroups({
      ...faceCb,
      id: 1, face: f, sel: new Set<number>(), section: null,
      facesById: new Map(), splitImageId: 5,
    });
    expect(item(withIt, "Open full image")).toBeTruthy();
    const without = faceMenuGroups({
      ...faceCb,
      id: 1, face: f, sel: new Set<number>(), section: null,
      facesById: new Map(), splitImageId: 9,
    });
    expect(item(without, "Open full image")).toBeFalsy();
  });

  it("files the distinct OWNED persons of the scope as the Add group target (§4.18)", () => {
    const f1 = face({ id: 1, person: 7 });
    const f2 = face({ id: 2, person: 7 });
    const f3 = face({ id: 3, person: 4 });
    // 7 seen twice → distinct = [7, 4] → the N-person label
    const g = faceMenuGroups({
      ...faceCb,
      id: 1, face: f1, sel: new Set<number>(), section: null,
      facesById: new Map<number, Face>([[1, f1], [2, f2], [3, f3]]),
      actionScope: () => [1, 2, 3],
    });
    expect(item(g, "Add group to 2 persons…")).toBeTruthy();
    const one = faceMenuGroups({
      ...faceCb,
      id: 1, face: f1, sel: new Set<number>(), section: null,
      facesById: new Map<number, Face>([[1, f1]]),
    });
    expect(item(one, "Add group…")).toBeTruthy();
    // unowned faces count nothing — the entry greys out
    const unowned = faceMenuGroups({
      ...faceCb,
      id: 5, face: face({ id: 5, person: null }), sel: new Set<number>(), section: null,
      facesById: new Map<number, Face>(),
    });
    expect(item(unowned, "Add group…")!.disabled).toBe(true);
  });

  it("'Select whole section' is disabled without a section; label flips by membership", () => {
    const f = face({ id: 1 });
    const noSec = faceMenuGroups({
      ...faceCb,
      id: 1, face: f, sel: new Set<number>(),
      section: null as FaceMenuInput["section"], facesById: new Map(),
    });
    expect(item(noSec, "Select whole section")!.disabled).toBe(true);
    const inp: FaceMenuInput = {
      ...faceCb,
      id: 1,
      face: f,
      sel: new Set([1]),
      section: section([1, 2, 3]),
      facesById: new Map(),
    };
    const withSec = faceMenuGroups(inp);
    expect(item(withSec, "Select whole section")!.disabled).toBe(false);
    expect(item(withSec, "Select whole section")!.hint).toBe("Ctrl-G");
    expect(item(withSec, "Clear selection")!.hint).toBe("Ctrl-U"); // #437
    expect(item(withSec, "Deselect")).toBeTruthy();
    const outside = faceMenuGroups({ ...inp, sel: new Set([2]) });
    expect(item(outside, "Select")).toBeTruthy();
  });
});

describe("thumbMenuGroups (#174/§4.39, #182)", () => {
  const branch = new Set([1]);
  const single: ThumbMenuInput = {
    image: img(1),
    imgSel: { sel: new Set<number>(), anchor: null },
    inBranch: branch,
    faces: [],
    sel: new Set<number>(),
    ...thumbCb,
  };

  it("the single-thumb scope keeps the plain labels", () => {
    const g = thumbMenuGroups(single);
    expect(item(g, "Open image")!.disabled).toBe(false);
    expect(item(g, "Rotate 90° CW")).toBeTruthy();
    expect(item(g, "Open in system viewer")).toBeTruthy();
    // #452 (§4.32): the flip pair beside the rotations
    expect(item(g, "Flip left-right")).toBeTruthy();
    expect(item(g, "Flip top-bottom")).toBeTruthy();
  });

  it("#452 (§4.32): the flip entries batch over the scope, one command each", () => {
    const flipped: [number[], string][] = [];
    const wired = thumbMenuGroups({
      ...single,
      inBranch: new Set([1, 2]),
      imgSel: { sel: new Set([1, 2]), anchor: 1 },
      flipImages: (ids, axis) => { flipped.push([ids, axis]); },
    });
    expect(item(wired, "Flip left-right (2)")).toBeTruthy();
    expect(item(wired, "Flip top-bottom (2)")).toBeTruthy();
    item(wired, "Flip left-right (2)")!.onClick();
    item(wired, "Flip top-bottom (2)")!.onClick();
    // the whole scope rides to ONE command per axis (§4.39 shape)
    expect(flipped).toEqual([[[1, 2], "lr"], [[1, 2], "tb"]]);
  });

  it("the multi-scope disables the one-image entries and suffixes the rest (#182)", () => {
    const g = thumbMenuGroups({
      ...single,
      imgSel: { sel: new Set([1, 2, 3]), anchor: 1 },
      inBranch: new Set([1, 2, 3]),
    });
    expect(item(g, "Open image")!.disabled).toBe(true);
    expect(item(g, "Rotate 90° CW (3)")).toBeTruthy();
    expect(item(g, "Open in system viewer (3)")).toBeTruthy();
  });

  it("'Open roll path' opens each scope roll, skips the never-imported, counts the rest (#272)", () => {
    const opened: number[] = [];
    const g = thumbMenuGroups({
      ...single,
      imgSel: { sel: new Set([1, 2, 3]), anchor: 1 },
      inBranch: new Set([1, 2, 3]),
      rollImport: new Map([[1, 7], [3, 9]]), // 2 was never imported
      openRollPath: (imp) => { opened.push(imp); },
    });
    const entry = item(g, "Open roll path (2)")!;
    expect(entry.disabled).toBe(false);
    entry.onClick();
    expect(opened).toEqual([1, 3]); // image ids in scope order, 2 skipped
  });

  it("greys 'Open roll path' while none of the scope has a roll (#272)", () => {
    const g = thumbMenuGroups({ ...single, rollImport: new Map() });
    expect(item(g, "Open roll path")!.disabled).toBe(true);
  });

  it("drops stale ids outside the branch from the scope (§4.39)", () => {
    const g = thumbMenuGroups({
      ...single,
      imgSel: { sel: new Set([1, 2, 3]), anchor: 1 },
      inBranch: new Set([1, 2]), // 3 is stale
    });
    expect(item(g, "Rotate 90° CW (2)")).toBeTruthy();
  });

  it("'Accept all pending' collects the pending faces and greys on none", () => {
    let accepted: number[] | null = null;
    const g = thumbMenuGroups({
      ...single,
      faces: [
        face({ status: "provisional" }),
        face({ status: "confirmed" }),
        face({ status: "provisional" }),
      ],
      doAccept: (ids) => { accepted = ids; },
    });
    const entry = item(g, "Accept all pending")!;
    expect(entry.disabled).toBe(false);
    entry.onClick();
    expect(accepted!.length).toBe(2);
    const empty = thumbMenuGroups({
      ...single,
      faces: [face({ status: "confirmed" })],
    });
    expect(item(empty, "Accept all pending")!.disabled).toBe(true);
  });

  it("'Select all' greys on an empty image, 'Clear' on an empty selection", () => {
    const g = thumbMenuGroups(single);
    expect(item(g, "Select all")!.disabled).toBe(true);
    const withFaces = thumbMenuGroups({
      ...single,
      faces: [face()],
      sel: new Set<number>(),
    });
    expect(item(withFaces, "Select all")!.disabled).toBe(false);
    expect(item(withFaces, "Clear selection")!.disabled).toBe(true);
    expect(item(withFaces, "Clear selection")!.hint).toBe("Ctrl-U"); // #437
  });

  it("#449 (§4.63): Remove carries the scope count and Rematch greys on an empty scope", () => {
    // single scope: the invoked thumb's own id, plain label
    let removed: number[] | null = null;
    const wired = thumbMenuGroups({ ...single, doRemoveImages: (ids) => { removed = ids; } });
    const remove = item(wired, "Remove…")!;
    expect(remove.danger).toBe(true);
    remove.onClick();
    expect(removed).toEqual([1]);
    // the Rematch entry greys out on an empty eligible scope (§4.62)
    expect(item(thumbMenuGroups(single), "Rematch onto known persons")!.disabled).toBe(true);
    let rematched: number[] | null = null;
    const withPending = thumbMenuGroups({
      ...single,
      rematchIds: [7],
      doRematch: (ids) => { rematched = ids; },
    });
    expect(item(withPending, "Rematch onto known persons")!.disabled).toBe(false);
    item(withPending, "Rematch onto known persons")!.onClick();
    expect(rematched).toEqual([7]);
    // multi scope: the label carries the count, the click passes the scope
    const multi = thumbMenuGroups({
      ...single,
      inBranch: new Set([1, 2]),
      imgSel: { sel: new Set([1, 2]), anchor: 1 },
      image: img(2),
    });
    expect(item(multi, "Remove… (2)")!.danger).toBe(true);
  });
});

describe("imageAreaMenuGroups", () => {
  it("greys 'Select all faces' on an image without faces; wires the image id", () => {
    let rotated: [number, number] | null = null;
    let flipped: [number, string] | null = null;
    const inp: ImageAreaMenuInput = {
      imageId: 42,
      faces: [],
      openInViewer: noOp,
      rollImportId: null,
      openRoll: noOp,
      openRollPath: noOp,
      rotateImage: (id, delta) => { rotated = [id, delta]; },
      // #452 (§4.32): the stored-flip twin — the axis rides along
      flipImage: (id, axis) => { flipped = [id, axis]; },
      exportAnnotated: noOp,
      changeSel: noOp,
      ...area449,
    };
    const g = imageAreaMenuGroups(inp);
    expect(item(g, "Select all faces")!.disabled).toBe(true);
    item(g, "Rotate 90° CCW")!.onClick();
    expect(rotated).toEqual([42, -90]);
    item(g, "Flip left-right")!.onClick();
    item(g, "Flip top-bottom")!.onClick();
    expect(flipped).toEqual([42, "tb"]);
    const withFaces = imageAreaMenuGroups({ ...inp, faces: [face()] });
    expect(item(withFaces, "Select all faces")!.disabled).toBe(false);
  });

  it("'Export annotated image…' sits after the rotations and opens the dialog on the invoked image (#298)", () => {
    let exported: number | null = null;
    const inp: ImageAreaMenuInput = {
      imageId: 42,
      faces: [],
      openInViewer: noOp,
      rollImportId: null,
      openRoll: noOp,
      openRollPath: noOp,
      rotateImage: noOp,
      flipImage: noOp,
      exportAnnotated: (id) => { exported = id; },
      changeSel: noOp,
      ...area449,
    };
    const g = imageAreaMenuGroups(inp);
    const flat = g.flatMap((grp) => grp.items);
    const entry = item(g, "Export annotated image…")!;
    // placement (#452): the flip pair sits between the rotations and
    // the export entry — 'Rotate 90° CCW' → 'Flip left-right' →
    // 'Flip top-bottom' → 'Export annotated image…' → 'Select all faces'
    expect(flat.indexOf(item(g, "Flip left-right")!)).toBe(
      flat.indexOf(item(g, "Rotate 90° CCW")!) + 1,
    );
    expect(flat.indexOf(item(g, "Flip top-bottom")!)).toBe(
      flat.indexOf(item(g, "Flip left-right")!) + 1,
    );
    expect(flat.indexOf(entry)).toBe(flat.indexOf(item(g, "Flip top-bottom")!) + 1);
    expect(flat.indexOf(entry)).toBe(flat.indexOf(item(g, "Select all faces")!) - 1);
    expect(entry.disabled ?? false).toBe(false); // always enabled
    entry.onClick();
    expect(exported).toBe(42);
  });

  it("'Open roll' sits above 'Open roll path', greys on never-imported, opens the image's branch (#274)", () => {
    const inp: ImageAreaMenuInput = {
      imageId: 42,
      faces: [],
      openInViewer: noOp,
      rollImportId: null,
      openRoll: noOp,
      openRollPath: noOp,
      rotateImage: noOp,
      flipImage: noOp,
      exportAnnotated: noOp,
      changeSel: noOp,
      ...area449,
    };
    const g = imageAreaMenuGroups(inp);
    const roll = item(g, "Open roll")!;
    const rollPath = item(g, "Open roll path")!;
    // placement: 'Open roll' directly above 'Open roll path'
    const flat = g.flatMap((grp) => grp.items);
    expect(flat.indexOf(roll)).toBe(flat.indexOf(rollPath) - 1);
    // both gate on the import
    expect(roll.disabled).toBe(true);
    expect(rollPath.disabled).toBe(true);
    let opened: number | null = null;
    const withRoll = imageAreaMenuGroups({
      ...inp,
      rollImportId: 7,
      openRoll: (i) => { opened = i; },
    });
    const entry = item(withRoll, "Open roll")!;
    expect(entry.disabled).toBe(false);
    entry.onClick();
    expect(opened).toBe(42); // the invoked image (its branch is derived)
  });

  it("'Open roll path' greys on a never-imported image and opens the roll otherwise (#272)", () => {
    const inp: ImageAreaMenuInput = {
      imageId: 42,
      faces: [],
      openInViewer: noOp,
      rollImportId: null,
      openRoll: noOp,
      openRollPath: noOp,
      rotateImage: noOp,
      flipImage: noOp,
      exportAnnotated: noOp,
      changeSel: noOp,
      ...area449,
    };
    expect(item(imageAreaMenuGroups(inp), "Open roll path")!.disabled).toBe(true);
    let roll: number | null = null;
    const withRoll = imageAreaMenuGroups({
      ...inp,
      rollImportId: 7,
      openRollPath: (i) => { roll = i; },
    }); // openRoll stays the fixture no-op
    const entry = item(withRoll, "Open roll path")!;
    expect(entry.disabled).toBe(false);
    entry.onClick();
    expect(roll).toBe(42); // the image's own id
  });

  it("#449 (§4.63): the destructive pair targets the invoked image; Rematch greys without pending faces", () => {
    let removed: number | null = null;
    let rematched: number | null = null;
    const inp: ImageAreaMenuInput = {
      imageId: 42,
      faces: [],
      openInViewer: noOp,
      rollImportId: null,
      openRoll: noOp,
      openRollPath: noOp,
      rotateImage: noOp,
      flipImage: noOp,
      exportAnnotated: noOp,
      changeSel: noOp,
      ...area449,
      doRemoveImage: (id) => { removed = id; },
      doRematch: (id) => { rematched = id; },
    };
    const g = imageAreaMenuGroups(inp);
    expect(item(g, "Remove…")!.danger).toBe(true);
    expect(item(g, "Rematch onto known persons")!.disabled).toBe(true);
    item(g, "Remove…")!.onClick();
    expect(removed).toBe(42);
    const withPending = imageAreaMenuGroups({ ...inp, rematchIds: [7] });
    expect(item(withPending, "Rematch onto known persons")!.disabled).toBe(false);
    item(withPending, "Rematch onto known persons")!.onClick();
    expect(rematched).toBe(42);
  });
});

// the roll-branch header context menu —
// the §4.36 re-import route + the §4.39 recursive-grid mirror + the
// branch's open routes
describe("rollBranchMenuGroups (#280)", () => {
  it("'Re-import…' opens the pane route on the invoked branch", () => {
    const calls: string[] = [];
    const groups = rollBranchMenuGroups({
      path: "/mnt/rolls/2024",
      onOpenRoll: noOp,
      onOpenRollPath: noOp,
      onReimport: (p) => calls.push(`re:${p}`),
      recursive: false,
      onToggleRecursive: (p) => calls.push(`rec:${p}`),
      ...branch449,
    });
    const entry = item(groups, "Re-import…")!;
    expect(entry.disabled).not.toBe(true);
    entry.onClick();
    expect(calls).toEqual(["re:/mnt/rolls/2024"]);
  });

  it("the recursive entry labels ☐/☑ and toggles the same branch", () => {
    const calls: string[] = [];
    const findRecursive = (groups: ReturnType<typeof rollBranchMenuGroups>) =>
      groups.flatMap((g) => g.items).find((i) => i.label.includes("Include sub-branch images"))!;
    const off = rollBranchMenuGroups({
      path: "/a",
      onOpenRoll: noOp,
      onOpenRollPath: noOp,
      onReimport: noOp,
      recursive: false,
      onToggleRecursive: (p) => calls.push(p),
      ...branch449,
    });
    const offEntry = findRecursive(off);
    expect(offEntry.label.startsWith("☐")).toBe(true);
    offEntry.onClick();
    const on = rollBranchMenuGroups({
      path: "/a",
      onOpenRoll: noOp,
      onOpenRollPath: noOp,
      onReimport: noOp,
      recursive: true,
      onToggleRecursive: (p) => calls.push(p),
      ...branch449,
    });
    const onEntry = findRecursive(on);
    expect(onEntry.label.startsWith("☑")).toBe(true);
    onEntry.onClick();
    expect(calls).toEqual(["/a", "/a"]);
  });

  // the branch's open routes — both act on the branch
  // itself and are unconditionally enabled (a visible branch may hold
  // no direct listing image: sub-branch-only branches, Show pruning)
  it("'Open roll' and 'Open roll path' target the invoked branch path, never gated (#284)", () => {
    const calls: string[] = [];
    const groups = rollBranchMenuGroups({
      path: "/mnt/rolls/2024",
      onOpenRoll: (p) => calls.push(`roll:${p}`),
      onOpenRollPath: (p) => calls.push(`path:${p}`),
      onReimport: noOp,
      recursive: false,
      onToggleRecursive: noOp,
      // #449 (§4.63): a scope with faces — the destructive pair stays enabled
      imageCount: 2,
      rematchIds: [10],
      doRemoveImages: noOp,
      doRematch: noOp,
    });
    const entries = groups.flatMap((g) => g.items);
    // menu order: the open routes first, then the re-import pair
    expect(entries.map((i) => i.label)).toEqual([
      "Open roll",
      "Open roll path",
      "Re-import…",
      expect.stringContaining("Include sub-branch images"),
      // #449 (§4.63): the destructive pair closes the menu
      "Remove… (2)",
      "Rematch onto known persons",
    ]);
    for (const e of entries) expect(e.disabled).not.toBe(true);
    item(groups, "Open roll")!.onClick();
    item(groups, "Open roll path")!.onClick();
    expect(calls).toEqual(["roll:/mnt/rolls/2024", "path:/mnt/rolls/2024"]);
  });

  it("#449 (§4.63): Remove carries the listing count, Rematch greys on an empty scope; both target the branch", () => {
    let removed: string | null = null;
    let rematched: string | null = null;
    const groups = rollBranchMenuGroups({
      path: "/a",
      onOpenRoll: noOp,
      onOpenRollPath: noOp,
      onReimport: noOp,
      recursive: true,
      onToggleRecursive: noOp,
      imageCount: 3,
      rematchIds: [7],
      doRemoveImages: (p) => { removed = p; },
      doRematch: (p) => { rematched = p; },
    });
    expect(item(groups, "Remove… (3)")!.danger).toBe(true);
    expect(item(groups, "Rematch onto known persons")!.disabled).toBe(false);
    item(groups, "Remove… (3)")!.onClick();
    expect(removed).toBe("/a");
    item(groups, "Rematch onto known persons")!.onClick();
    expect(rematched).toBe("/a");
    // a single-image listing: no count suffix; an empty scope greys Rematch
    const empty = rollBranchMenuGroups({
      path: "/a",
      onOpenRoll: noOp,
      onOpenRollPath: noOp,
      onReimport: noOp,
      recursive: false,
      onToggleRecursive: noOp,
      imageCount: 1,
      rematchIds: [],
      doRemoveImages: noOp,
      doRematch: noOp,
    });
    expect(item(empty, "Remove…")!.danger).toBe(true);
    expect(item(empty, "Rematch onto known persons")!.disabled).toBe(true);
  });
});

describe("refcropMenuGroups (v14.0, #288)", () => {
  const base = (calls: string[]) => ({
    faceKnown: true,
    imported: true,
    onSelect: () => calls.push("select"),
    onRemove: () => calls.push("remove"),
    onOpenImage: () => calls.push("image"),
    onOpenRoll: () => calls.push("roll"),
    onOpenRollPath: () => calls.push("path"),
  });

  it("carries the five routes in order: Select in grid first, Remove last (danger)", () => {
    const calls: string[] = [];
    const groups = refcropMenuGroups(base(calls));
    expect(groups.flatMap((g) => g.items).map((i) => i.label)).toEqual([
      "Select in grid",
      "Open full image",
      "Open roll",
      "Open roll path",
      "Remove reference face",
    ]);
    expect((item(groups, "Remove reference face") as { danger?: boolean })!.danger).toBe(true);
    for (const e of groups.flatMap((g) => g.items)) expect(e.disabled).not.toBe(true);
    const byCall: Record<string, string> = {
      select: "Select in grid",
      image: "Open full image",
      roll: "Open roll",
      path: "Open roll path",
      remove: "Remove reference face",
    };
    for (const [call, label] of Object.entries(byCall)) {
      item(groups, label)!.onClick();
      expect(calls).toContain(call);
    }
  });

  it("greys the open routes while the image has no roll (#272/#274 gating)", () => {
    const calls: string[] = [];
    const groups = refcropMenuGroups({ ...base(calls), imported: false });
    expect(item(groups, "Open roll")!.disabled).toBe(true);
    expect(item(groups, "Open roll path")!.disabled).toBe(true);
    expect(item(groups, "Select in grid")!.disabled).not.toBe(true);
    item(groups, "Open roll")!.onClick(); // a greyed entry must not fire
    expect(calls.filter((c) => c === "roll" || c === "path")).toEqual([]);
  });

  it("greys the image routes for a stale row (face gone from the snapshot)", () => {
    const groups = refcropMenuGroups({ ...base([]), faceKnown: false });
    expect(item(groups, "Select in grid")!.disabled).toBe(true);
    expect(item(groups, "Open full image")!.disabled).toBe(true);
    expect(item(groups, "Open roll")!.disabled).toBe(true);
    expect(item(groups, "Open roll path")!.disabled).toBe(true);
    expect(item(groups, "Remove reference face")!.disabled).not.toBe(true);
  });
});

describe("personPaneMenuGroups (v24.0, #382 rule 54)", () => {
  it("carries the one Open-faces entry and runs it", () => {
    let calls = 0;
    const groups = personPaneMenuGroups({
      facesOpen: false,
      onOpenFaces: () => calls++,
    });
    const labels = groups.flatMap((g) => g.items).map((i) => i.label);
    expect(labels).toEqual(["Open faces in centre panel"]);
    expect(item(groups, "Open faces in centre panel")!.disabled).not.toBe(true);
    item(groups, "Open faces in centre panel")!.onClick();
    expect(calls).toBe(1);
  });

  it("greys the entry while the centre already shows the person's faces", () => {
    let calls = 0;
    const groups = personPaneMenuGroups({
      facesOpen: true,
      onOpenFaces: () => calls++,
    });
    expect(item(groups, "Open faces in centre panel")!.disabled).toBe(true);
    item(groups, "Open faces in centre panel")!.onClick(); // inert when greyed
    expect(calls).toBe(0);
  });
});
