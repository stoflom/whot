// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.44 round 2 — the detail derivations, extracted from
// App for testability (pure: no state, no DOM, no IPC). The wiring
// itself runs against the WebKitGTK window in gui-mock (the C-suite
// pins the rendered surfaces).
// Run: npm test (vitest run)
import { describe, expect, it } from "vitest";
import type { Face, ImageRow, Snapshot } from "./api";
import {
  facesOfImage,
  fullImageOpenFor,
  fullImageOpenForIds,
  imageRollOf,
  imageRollStepFor,
  imageRowFor,
  stepIndexIn,
} from "./detailView";

// ----------------------------------------------------------- fixtures

const img = (id: number): ImageRow => ({
  id,
  primary_path: `/roll/img${id}.jpg`,
  width: 100,
  height: 80,
  orientation: null,
  rotation: 0, inversion: "none",
  rtype: null,
  state: "ok",
  first_import_id: null,
  last_import_id: null,
});

const face = (id: number, imageId: number, status: string, personId = 1): Face => ({
  id,
  image_id: imageId,
  person_id: personId,
  x: 0,
  y: 0,
  w: 10,
  h: 12,
  name: `face${id}`,
  seq: id,
  description: null,
  confidence: 0.9,
  link_status: status,
  state: "ok",
  rotation: 0, inversion: "none",
  import_id: null,
  created_at: "",
});

const snapWith = (images: ImageRow[], faces: Face[]): Snapshot => ({
  version: 1,
  persons: [],
  faces,
  images,
  imports: [],
  settings: {
    face_filter: "all",
    cluster_group: "description",
    cluster_threshold: 0.4,
    det_threshold: 0.51,
  } as Snapshot["settings"],
});

// ------------------------------------------------------- imageRowFor

describe("imageRowFor (§4.24 / #275)", () => {
  const snap = snapWith([img(3), img(7)], []);

  it("finds the open image's row", () => {
    expect(imageRowFor(snap, 7)).toBe(snap.images[1]);
  });

  it("undefined when nothing is open (null id)", () => {
    expect(imageRowFor(snap, null)).toBeUndefined();
  });

  it("undefined for an absent id", () => {
    expect(imageRowFor(snap, 99)).toBeUndefined();
  });

  it("undefined with no snapshot at all", () => {
    expect(imageRowFor(null, 7)).toBeUndefined();
  });
});

// ------------------------------------------------------- stepIndexIn

describe("stepIndexIn (rule 46 / #235)", () => {
  const list = [img(5), img(9), img(2)];

  it("returns the 0-based position in the branch's listed roll", () => {
    expect(stepIndexIn(list, 9)).toBe(1);
    expect(stepIndexIn(list, 5)).toBe(0);
  });

  it("-1 = not in the list → `–/m`, both buttons disabled", () => {
    // opened from the path filter in another branch (every image
    // lists — the tree's status filter removes none from a list)
    expect(stepIndexIn(list, 99)).toBe(-1);
  });

  it("-1 with nothing open", () => {
    expect(stepIndexIn(list, null)).toBe(-1);
  });
});

// ------------------------------------------------------- facesOfImage

describe("facesOfImage (#389, v26.0 §4.10 — EVERY face of the image)", () => {
  const snap = snapWith(
    [img(1)],
    [
      face(10, 1, "provisional"),
      face(11, 1, "confirmed"),
      face(12, 1, "rejected"),
      face(13, 2, "provisional"), // another image — never listed
    ],
  );

  it("every face of the image, incl. rejected (#305), snapshot order", () => {
    expect(facesOfImage(snap, 1).map((f) => f.id)).toEqual([10, 11, 12]);
  });

  it("only the named image's faces (never a neighbour's)", () => {
    expect(facesOfImage(snap, 2).map((f) => f.id)).toEqual([13]);
    expect(facesOfImage(snap, 3)).toEqual([]); // no face on image 3
  });

  it("the empty list with no snapshot or nothing open", () => {
    expect(facesOfImage(null, 1)).toEqual([]);
    expect(facesOfImage(snap, null)).toEqual([]);
  });
});

// --------------------------------------------------- fullImageOpenFor

describe("fullImageOpenFor (rule 46/#275 — one bar above the image)", () => {
  const row = img(1);

  it("the card-double-click split is a full-image surface (any mode)", () => {
    expect(fullImageOpenFor(row, "person", null, undefined)).toBe(true);
    expect(fullImageOpenFor(row, "review", null, undefined)).toBe(true);
  });

  it("the Rolls image detail is a full-image surface", () => {
    expect(fullImageOpenFor(null, "rolls", 1, row)).toBe(true);
  });

  it("Rolls browsing (no image open) is not", () => {
    expect(fullImageOpenFor(null, "rolls", null, null)).toBe(false);
    // an imageId with no row (mid-refresh) is not an open image either
    expect(fullImageOpenFor(null, "rolls", 1, undefined)).toBe(false);
  });

  it("a full image is not open outside Rolls without a split", () => {
    expect(fullImageOpenFor(null, "person", 1, undefined)).toBe(false);
  });
});

// ------------------------------------- fullImageOpenForIds

describe("fullImageOpenForIds (#539 — the event-time full-image gate)", () => {
  it("the card-double-click split is a full-image surface (any mode)", () => {
    expect(fullImageOpenForIds(3, "person", null)).toBe(true);
    expect(fullImageOpenForIds(3, "review", null)).toBe(true);
    expect(fullImageOpenForIds(3, "rolls", null)).toBe(true);
  });

  it("the Rolls image detail is a full-image surface", () => {
    expect(fullImageOpenForIds(null, "rolls", 1)).toBe(true);
  });

  it("Rolls browsing (no image open) and the grids are not", () => {
    expect(fullImageOpenForIds(null, "rolls", null)).toBe(false);
    expect(fullImageOpenForIds(null, "person", null)).toBe(false);
    expect(fullImageOpenForIds(null, "review", null)).toBe(false);
  });

  it("an imageId outside Rolls is not a full-image surface (no split)", () => {
    expect(fullImageOpenForIds(null, "person", 1)).toBe(false);
    expect(fullImageOpenForIds(null, "review", 1)).toBe(false);
  });
});

// ------------------------------------- imageRollOf / imageRollStepFor

describe("imageRollStepFor (#486 — the full-image bar's `‹ n/m images ›` step)", () => {
  const at = (id: number, primary_path: string): ImageRow => ({
    ...img(id),
    primary_path,
  });
  const roll = [
    at(3, "/rolls/2026/B.jpg"),
    at(7, "/rolls/2026/A.jpg"),
    at(9, "/rolls/2026/C.jpg"),
    at(11, "/rolls/2025/A.jpg"), // another branch
    at(12, "/rolls/2026/sub/D.jpg"), // a descendant, not this branch
  ];
  const snap = snapWith(roll, []);

  it("lists the open image's own branch in filename order", () => {
    expect(imageRollOf(roll, at(7, "/rolls/2026/A.jpg")).map((x) => x.id)).toEqual(
      [7, 3, 9]
    );
  });

  it("returns the roll ids and the open image's position (no person/mode/filter input)", () => {
    expect(imageRollStepFor(snap, at(3, "/rolls/2026/B.jpg"))).toEqual({
      ids: [7, 3, 9],
      pos: 1,
    });
    expect(imageRollStepFor(snap, at(7, "/rolls/2026/A.jpg")).pos).toBe(0);
    expect(imageRollStepFor(snap, at(9, "/rolls/2026/C.jpg")).pos).toBe(2);
  });

  it("a neighbour branch (or a recursive descendant) never joins the roll", () => {
    expect(imageRollStepFor(snap, at(11, "/rolls/2025/A.jpg"))).toEqual({
      ids: [11],
      pos: 0,
    });
    expect(imageRollStepFor(snap, at(12, "/rolls/2026/sub/D.jpg"))).toEqual({
      ids: [12],
      pos: 0,
    });
  });

  it("no image row / no snapshot → an empty roll and `–/m`", () => {
    expect(imageRollStepFor(snap, null)).toEqual({ ids: [], pos: -1 });
    expect(imageRollStepFor(null, img(7))).toEqual({ ids: [], pos: -1 });
  });

  it("a stale open id with no row in the snapshot has pos -1", () => {
    expect(imageRollStepFor(snap, at(99, "/rolls/2026/Z.jpg"))).toEqual({
      ids: [7, 3, 9],
      pos: -1,
    });
  });
});
