// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// () — the Rolls pane's hierarchy maths, extracted pure from
// RollsPane.tsx. The regression contract: rollupIndex's per-node totals
// and sub-branch lists are EQUIVALENT to the per-render recursive
// walk (rollup + the sorted children) for every node of the fixture
// trees — the fusion into one post-order pass must not move a single
// counter. §4.10 (#471): the status filter lists EVERY image and
// branch (it prunes the tree's person list and the grid's cards only);
// the totals stay raw.

import { describe, expect, it } from "vitest";
import type { Face, ImageRow } from "./api";
import { branchImagesOf, buildTree, faceTotalsOf, rollupIndex, type DirNode, type Totals } from "./rollsTree";

// ---- the reference walk — the oracle ----

function rollup(node: DirNode, faceTotals: Map<number, Totals>): Totals {
  const t: Totals = { img: node.images.length, pending: 0, done: 0, rejected: 0 };
  for (const img of node.images) {
    const f = faceTotals.get(img.id);
    if (f) {
      t.pending += f.pending;
      t.done += f.done;
      t.rejected += f.rejected;
    }
  }
  for (const child of node.children.values()) {
    const c = rollup(child, faceTotals);
    t.img += c.img;
    t.pending += c.pending;
    t.done += c.done;
    t.rejected += c.rejected;
  }
  return t;
}

// every sub-branch lists — the oracle is the plain sorted set
const allBranches = (node: DirNode): DirNode[] =>
  [...node.children.values()].sort((a, b) => a.name.localeCompare(b.name));

// ---- fixtures ----

const img = (id: number, primary_path: string): ImageRow => ({
  id,
  primary_path,
  width: 100,
  height: 80,
  orientation: null,
  rotation: 0, inversion: "none",
  rtype: null,
  state: "ok",
  first_import_id: null,
  last_import_id: null,
});

const face = (id: number, image_id: number, link_status: string): Face => ({
  id,
  image_id,
  person_id: null,
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  name: "",
  seq: 0,
  description: null,
  state: "ok",
  import_id: null,
  created_at: "",
  link_status: link_status as Face["link_status"],
  confidence: 1,
  rotation: 0, inversion: "none",
});

// a roll with: deep nesting, a file at the root, sibling branches that
// sort non-alphabetically in insertion order, and a faceless image
const IMAGES: ImageRow[] = [
  img(1, "/roll/a/one.jpg"),
  img(2, "/roll/a/two.jpg"),
  img(3, "/roll/a/b/deep.jpg"),
  img(4, "/roll/zeta.jpg"),
  img(5, "/roll/m/n.jpg"),
  img(6, "/roll/m/o/p.jpg"),
  img(7, "/empty/q.jpg"), // outside the /roll root
  img(8, "/roll/m/p/q.jpg"), // a provisional-only branch pruning case
];

const FACES: Face[] = [
  face(11, 1, "provisional"),
  face(12, 1, "confirmed"),
  face(13, 2, "rejected"),
  face(14, 3, "confirmed"),
  // image 4 faceless — it lists like any other (§4.39)
  face(15, 5, "provisional"),
  face(16, 6, "confirmed"),
  face(17, 8, "provisional"), // branch p: provisional-only — under the
  // old Show filter it would have been pruned under 'confirmed'
  // image 7 has no faces at all
];

describe("buildTree (#226, verbatim)", () => {
  it("files images under their directory branches, filename excluded", () => {
    const tree = buildTree(IMAGES, "/roll");
    expect(tree.name).toBe("");
    expect(tree.images.map((x) => x.id)).toEqual([4]); // file at the root
    const a = tree.children.get("a")!;
    expect(a.images.map((x) => x.id)).toEqual([1, 2]);
    expect(a.children.get("b")!.images.map((x) => x.id)).toEqual([3]);
    expect(tree.children.has("empty")).toBe(false); // outside the root
  });

  it("roots the whole tree at '/'", () => {
    const tree = buildTree(IMAGES, "/");
    expect(tree.children.has("roll")).toBe(true);
    expect(tree.images).toEqual([]); // no file directly at '/'
  });
});

describe("faceTotalsOf (#226)", () => {
  it("counts raw per-image statuses", () => {
    const faceTotals = faceTotalsOf(FACES);
    expect(faceTotals.get(1)).toEqual({ img: 1, pending: 1, done: 1, rejected: 0 });
    expect(faceTotals.get(2)).toEqual({ img: 1, pending: 0, done: 0, rejected: 1 });
    expect(faceTotals.get(4)).toBeUndefined(); // faceless
  });
});

describe("rollupIndex (#226) — equivalence with the verbatim walk", () => {
  for (const root of ["/", "/roll", "/roll/a"] as const) {
    it(`root=${root}: every node's totals and branches match`, () => {
      const tree = buildTree(IMAGES, root);
      const faceTotals = faceTotalsOf(FACES);
      const { totals, visible } = rollupIndex(tree, faceTotals);

      // every node of the tree got an entry, and each matches the old
      // recursion exactly
      const walk = (node: DirNode) => {
        expect(totals.get(node)).toEqual(rollup(node, faceTotals));
        expect(visible.get(node)).toEqual(allBranches(node));
        for (const c of node.children.values()) walk(c);
      };
      walk(tree);
    });
  }

  it("#389: no subtree is pruned — a provisional-only branch lists like any other", () => {
    // branch p holds only a provisional face — no pruning: EVERY branch
    // lists whatever its faces' statuses, and the parent's totals stay
    // raw
    const tree = buildTree(IMAGES, "/roll");
    const faceTotals = faceTotalsOf(FACES);
    const { visible, totals } = rollupIndex(tree, faceTotals);
    const m = tree.children.get("m")!;
    expect(visible.get(m)!.map((c) => c.name)).toEqual(["o", "p"]);
    expect(totals.get(m)).toEqual({ img: 3, pending: 2, done: 1, rejected: 0 });
  });

  it("branches are name-sorted regardless of insertion order", () => {
    const tree = buildTree(IMAGES, "/roll");
    const faceTotals = faceTotalsOf(FACES);
    const { visible } = rollupIndex(tree, faceTotals);
    // insertion order is a, zeta(file? no — zeta is a file), m → children
    // of the root are a, m; sorted alphabetically
    expect(visible.get(tree)!.map((c) => c.name)).toEqual(["a", "m"]);
  });

  it("an empty tree yields empty maps with the root present", () => {
    const tree = buildTree([], "/");
    const faceTotals = faceTotalsOf([]);
    const { totals, visible } = rollupIndex(tree, faceTotals);
    expect(totals.get(tree)).toEqual({ img: 0, pending: 0, done: 0, rejected: 0 });
    expect(visible.get(tree)).toEqual([]);
  });
});

// #449 (§4.63) — the grid's listing scope: the shared resolution behind
// the branch thumbs and the branch-menu Remove/Rematch actions
describe("branchImagesOf (#449/§4.63)", () => {
  const IMAGES = [
    img(1, "/roll/a.jpg"),           // filed at /roll
    img(2, "/roll/sub/b.jpg"),       // filed at /roll/sub
    img(3, "/roll/sub/deep/c.jpg"),  // filed at /roll/sub/deep
  ];

  it("unticked: only the branch's own filings", () => {
    expect(branchImagesOf(IMAGES, "/roll", false).map((x) => x.id)).toEqual([1]);
    expect(branchImagesOf(IMAGES, "/roll/sub", false).map((x) => x.id)).toEqual([2]);
  });

  it("ticked: every descendant", () => {
    expect(branchImagesOf(IMAGES, "/roll", true).map((x) => x.id)).toEqual([1, 2, 3]);
    expect(branchImagesOf(IMAGES, "/roll/sub", true).map((x) => x.id)).toEqual([2, 3]);
  });

  it("the root lists everything when ticked, nothing filed AT it when unticked", () => {
    expect(branchImagesOf(IMAGES, "/", true).map((x) => x.id)).toEqual([1, 2, 3]);
    expect(branchImagesOf(IMAGES, "/", false).map((x) => x.id)).toEqual([]);
  });
});
