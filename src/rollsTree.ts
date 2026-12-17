// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the Rolls pane's hierarchy maths, as pure helpers beside
// RollsPane.tsx. buildTree builds the directory tree; rollupIndex fuses
// the per-render recursive passes (rollup + hasListed + the
// sorted-children filter) into ONE post-order walk over the tree, so an
// expand/collapse toggle re-renders branches from precomputed maps
// instead of re-running O(depth × images) recursion per header.
// Equivalence with the reference walk is regression-tested in
// rollsTree.test.ts.

import type { Face, ImageRow } from "./api";

/** a directory node — images sit in their own directory, sub-directories branch below */
export interface DirNode {
  name: string;
  children: Map<string, DirNode>;
  images: ImageRow[];
}

/** the ONE parent-directory parse: everything before the last
    "/", or "" when the path has no directory part (a bare filename —
    the export naming's BLOB-only case). The Rolls-tree callers want
    the branch form (dirBranch). */
export function pathParent(p: string): string {
  const i = p.lastIndexOf("/");
  return i > 0 ? p.slice(0, i) : "";
}

/** the branch form of pathParent: a path with no directory part
    lives at the tree's root branch "/" (#174). Shared by the right-pane
    branch thumbs (branchThumbs), branch navigation (openRollBranch)
    and the tree's Left-climb (RollsPane). */
export function dirBranch(p: string): string {
  const d = pathParent(p);
  return d === "" ? "/" : d;
}

/** the images a branch's grid lists (#449, §4.39/§4.63): its OWN
    filings when the recursive flag is unticked, EVERY descendant when
    ticked — the shared scope resolution behind the branch thumbs,
    the branch-menu Remove/Rematch actions and the Ctrl-A select-all */
export function branchImagesOf(
  images: ImageRow[],
  absPath: string,
  recursive: boolean,
): ImageRow[] {
  const under = absPath === "/" ? "/" : `${absPath}/`;
  return recursive
    ? images.filter((x) => x.primary_path.startsWith(under))
    : images.filter((x) => dirBranch(x.primary_path) === absPath);
}

/** raw counters over a set of images */
export interface Totals {
  img: number;
  pending: number;
  done: number;
  rejected: number;
}

/** split every primary_path into DIRECTORY segments relative to the
    root and file the image under its directory — #174 (§4.39): the
    FILENAME segment is no longer a branch (the old leaf twig whose
    inline thumbnail the right-pane thumbs replaced); a file directly
    at the root lives in the tree's root node (shown by the right pane
    when the root branch is selected) */
export function buildTree(images: ImageRow[], root: string): DirNode {
  const rootPrefix = root === "/" ? "/" : `${root}/`;
  const inRoot = images.filter((x) => x.primary_path.startsWith(rootPrefix));
  const rel = (p: string) => (root === "/" ? p : p.slice(root.length + 1));
  const tree: DirNode = { name: "", children: new Map(), images: [] };
  for (const img of inRoot) {
    let node = tree;
    const segs = rel(img.primary_path).split("/").filter(Boolean);
    for (const seg of segs.slice(0, -1)) { // stop BEFORE the filename
      let next = node.children.get(seg);
      if (!next) {
        next = { name: seg, children: new Map(), images: [] };
        node.children.set(seg, next);
      }
      node = next;
    }
    node.images.push(img);
  }
  return tree;
}

/** per-image raw face counters. (§4.10, #471): the status filter
    prunes the tree's person list and the centre grid's cards only —
    every image lists in the Rolls path tree and the branch thumbnails
    (faceless images included), so there is no filter-presence set to
    compute here. */
export function faceTotalsOf(faces: Face[]): Map<number, Totals> {
  const faceTotals = new Map<number, Totals>();
  for (const f of faces) {
    let t = faceTotals.get(f.image_id);
    if (!t) {
      t = { img: 1, pending: 0, done: 0, rejected: 0 };
      faceTotals.set(f.image_id, t);
    }
    if (f.link_status === "provisional") t.pending++;
    else if (f.link_status === "confirmed") t.done++;
    else if (f.link_status === "rejected") t.rejected++;
  }
  return faceTotals;
}

/** one post-order pass over the tree:
    - totals: branch totals over every image beneath the branch — raw
      (#129) — for EVERY node (the old rollup ran per rendered header
      per render);
    - visible: the branch's sub-branches, name-sorted. #389 (v26.0,
      §4.10/#471): EVERY image lists — the status filter prunes no
      branch anywhere, so nothing is filtered out here. */
export function rollupIndex(
  tree: DirNode,
  faceTotals: Map<number, Totals>
): { totals: Map<DirNode, Totals>; visible: Map<DirNode, DirNode[]> } {
  const totals = new Map<DirNode, Totals>();
  const visible = new Map<DirNode, DirNode[]>();
  const walk = (node: DirNode): Totals => {
    const t: Totals = { img: node.images.length, pending: 0, done: 0, rejected: 0 };
    for (const img of node.images) {
      const f = faceTotals.get(img.id);
      if (f) {
        t.pending += f.pending;
        t.done += f.done;
        t.rejected += f.rejected;
      }
    }
    const kids: DirNode[] = [];
    for (const child of node.children.values()) {
      const c = walk(child);
      t.img += c.img;
      t.pending += c.pending;
      t.done += c.done;
      t.rejected += c.rejected;
      kids.push(child);
    }
    kids.sort((a, b) => a.name.localeCompare(b.name));
    totals.set(node, t);
    visible.set(node, kids);
    return t;
  };
  walk(tree);
  return { totals, visible };
}
