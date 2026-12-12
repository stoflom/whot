// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// gui-design rule 31 — the person-tree window rule. The
// tree never mounts the full list: a PURE flatten pass turns the
// hierarchical tree into the linear visible-row list the `collapsed` set
// + filter actually show (replacing PersonTree's `renderNode` recursion),
// and only the rows in and just beyond the viewport mount — the spacer
// gives `.tree-scroll` its estimated total height, the window rows sit
// absolutely on it. PURE: PersonTree applies the returned geometry.
//
// Mirrors gridMount.ts on purpose, with two differences:
// * the height model is per ROW KIND (a branch row vs a person row),
// not per face count — and there is NO inter-row gap term: row
// spacing comes from each row's own `padding: 3px 6px`, which is
// already inside its height (the grid's sections carry a flex gap).
// * the rows come from a hierarchical flatten, so the window math is
// the same prefix-sum slide over a flat list.
//
// Measured heights (rule 31): only the mounted window rows are
// measurable, so unmounted rows fall back to the per-kind estimate; once
// a row mounts its real height is recorded under its row key and every
// later mapping (spacer, window) uses it. The spacer stays an estimate
// for the unmeasurable tail — the scroll clamp absorbs the drift.

import type { Person } from "./api";
import type { TreeNode, TreeIndex } from "./treeIndex";
import { personMatchesFilter } from "./treeIndex";

/** a branch node row or a person row — the two treeitem kinds */
export type TreeRowKind = "branch" | "person";

/** one flattened visible row — everything PersonTree needs to render it
    without re-walking the tree. Branch rows carry `node`; person rows
    carry `person`. `indent` is the px left-inset the row renders at
    (branch: 8 + depth·14; person: 10 + depth·14 — the renderNode values,
    so the flat layout keeps the exact hierarchy look). */
export interface TreeRow {
  /** `b:${path}` | `p:${personId}@${groupPath}` — the roving-tabindex /
      measured-height key. #372 (v23.3): the person key carries the group
      path — a multi-group person (#156) renders one row under EVERY path,
      so the bare `p:<id>` was ambiguous: the walk anchored and the focus
      target hit the FIRST membership instead of the focused one */
  key: string;
  kind: TreeRowKind;
  /** hierarchy depth (top-level branch = 0) */
  depth: number;
  /** the row's position among its parent's VISIBLE children
      (persons first, then sub-branches — the renderNode DOM order). The
      flat windowed DOM has no nested wrappers, so the APG tree hierarchy
      rides on aria-level/setsize/posinset; the flatten knows the full
      visible order, so a windowed AT experience still knows the
      collection's size and the row's place in it */
  setsize: number;
  posinset: number;
  /** branch: the '/'-joined path (the `collapsed` set key); person: '' */
  path: string;
  /** the '|' group path this row sits under (drag / context-menu target) */
  groupPath: string;
  /** px left-inset for the row */
  indent: number;
  /** branch: accumulated subtree face total; person: the person's total
      face count (#433 — the branch badge mirrors the person row) */
  count: number;
  /** (#433) provisional faces of the same accumulation — a person row's
      provisional count, a branch's summed provisional count */
  prov: number;
  /** branch rows only */
  node?: TreeNode;
  /** person rows only */
  person?: Person;
  /** branch: has children or persons (shows the arrow, toggles) */
  collapsible?: boolean;
  /** branch: effective collapsed state (filter-aware — never collapses under a filter) */
  collapsed?: boolean;
  /** branch: virtual Unknown/Ungrouped branch (no drop, no menu) */
  virtual?: boolean;
  /** branch: system status branch (New/Accepted/Rejected — no drop, no menu) */
  system?: boolean;
  /** branch: the group path a drop targets ('' = Ungrouped, no group) */
  dropTarget?: string;
}

// --- row-height model -----------------------------------------------------
// Measured from the live DOM (1600×1000): a branch row is a ~17px line
// plus `padding: 3px 6px` ≈ 23px; a person row carries the 22px avatar
// plus the same padding ≈ 28px. Cheap, order-stable (a row never changes
// its own top), and the measured heights correct the estimate once the
// row mounts.

/** a branch row's estimated height (px) */
export const TREE_BRANCH_H = 23;
/** a person row's estimated height (px) — the 22px avatar + padding */
export const TREE_PERSON_H = 28;

/** measured per-row heights — keyed by row key; only mounted rows measured */
export type TreeHeights = Map<string, number>;

/** the row's height: measured if mounted, else the per-kind estimate */
export function treeRowHeight(
  kind: TreeRowKind,
  heights: TreeHeights,
  key: string,
): number {
  const measured = heights.get(key);
  return measured ?? (kind === "person" ? TREE_PERSON_H : TREE_BRANCH_H);
}

// --- the flatten -----------------------------------------------------------
// Replicates PersonTree's `renderNode` walk exactly (order, indent,
// collapse + filter rules) but emits a flat row list instead of nested
// JSX. Pre-order DFS: a branch row, then its person rows, then its
// sub-branches — the DOM order the tree shows. The rows also carry
// their membership-unique key and their
// APG position (setsize/posinset) in the parent's visible children.

/** flatten the tree into the linear visible-row list (collapsed + filter
    aware). `treeIdx` is the post-order index (indexTree); `byId` the
    person map; `filter` the already-trim/lowercased filter string. */
export function flattenVisibleRows(
  tree: TreeNode,
  treeIdx: TreeIndex,
  byId: Map<number, Person>,
  collapsed: Set<string>,
  filter: string,
): TreeRow[] {
  const f = filter.trim().toLowerCase();
  const matches = (p: Person) => personMatchesFilter(p, f);
  const rows: TreeRow[] = [];

  const walk = (
    node: TreeNode,
    depth: number,
    path: string,
    groupPath: string,
    setsize: number,
    posinset: number,
  ): void => {
    const entry = treeIdx.get(node);
    // a node with no filter-visible person renders nothing
    if (!entry || !entry.match) return;
    const children = node.children.filter((c) => treeIdx.get(c)?.match);

    if (node.name === "") {
      // root: render its children at depth 0 (no root row). The
      // root holds no persons directly (treeIndex files groupless persons
      // under Unknown/Ungrouped), so its visible children are its
      // branches — they carry the root's setsize
      const rootSize = children.length;
      children.forEach((c, i) =>
        walk(c, 0, c.name, c.name, rootSize, i + 1)
      );
      return;
    }

    const virtual = depth === 0 && (node.name === "Unknown" || node.name === "Ungrouped");
    const system =
      depth === 0 &&
      (node.name === "New" ||
        node.name === "Accepted" ||
        node.name === "Rejected" ||
        node.name === "Deleted"); // §4.60: the derived seat is system furniture too
    // '' = Ungrouped (virtual) — no group path; status branches accept no drops
    const dropTarget = virtual && node.name === "Ungrouped" ? "" : groupPath;
    // collapse only applies with no filter — a filter expands everything
    const isCollapsed = collapsed.has(path) && f === "";
    const collapsible = node.children.length > 0 || node.personIds.length > 0;

    rows.push({
      key: `b:${path}`,
      kind: "branch",
      depth,
      path,
      groupPath,
      indent: 8 + depth * 14,
      count: entry.total,
      prov: entry.provisional,
      node,
      collapsible,
      collapsed: isCollapsed,
      virtual,
      system,
      dropTarget,
      setsize,
      posinset,
    });

    if (isCollapsed) return;

    // person rows first, then sub-branches (the renderNode DOM order) —
    // the branch's visible children are [persons…, sub-branches…], so the
    // persons hold posinset 1..P and the branches P+1..P+C
    const visible: Person[] = [];
    for (const id of node.personIds) {
      const p = byId.get(id);
      if (p && matches(p)) visible.push(p);
    }
    const childCount = visible.length + children.length;
    visible.forEach((p, i) => {
      rows.push({
        // membership-unique identity — the group path makes
        // a multi-group person's rows distinguishable in the walk, the
        // DOM and the measured-heights map
        key: `p:${p.id}@${groupPath}`,
        kind: "person",
        depth,
        path: "",
        groupPath,
        indent: 10 + depth * 14,
        count: p.counts.total,
        prov: p.counts.provisional,
        person: p,
        setsize: childCount,
        posinset: i + 1,
      });
    });
    children.forEach((c, j) => {
      walk(
        c,
        depth + 1,
        `${path}/${c.name}`,
        groupPath ? `${groupPath}|${c.name}` : c.name,
        childCount,
        visible.length + j + 1
      );
    });
  };

  walk(tree, 0, "", "", 0, 0);
  return rows;
}

// --- window math (mirrors gridMount.ts) ------------------------------------

/** the boot floor — first paint mounts this many rows */
export const TREE_MOUNT_INITIAL = 40;
/** the window keeps this many rows of prefetch above the anchor */
export const TREE_WINDOW_BEFORE = 5;
/** the window covers this much past the viewport's bottom edge (px) */
export const TREE_PREFETCH_PX = 400;
/** reveal margin — the window must cover the target plus this many rows */
export const TREE_REVEAL_MARGIN = 4;

/** prefix sums of (measured ?? estimated) row heights — [0..n]. No gap
    term: row spacing lives inside each row's height. */
export function treePrefix(rows: ReadonlyArray<TreeRow>, heights: TreeHeights = new Map()): number[] {
  const prefix = new Array<number>(rows.length + 1);
  prefix[0] = 0;
  let sum = 0;
  for (let i = 0; i < rows.length; i++) {
    sum += treeRowHeight(rows[i].kind, heights, rows[i].key);
    prefix[i + 1] = sum;
  }
  return prefix;
}

/** the spacer height — the estimated total content height */
export function treeTotalHeight(rows: ReadonlyArray<TreeRow>, heights: TreeHeights = new Map()): number {
  let sum = 0;
  for (const r of rows) sum += treeRowHeight(r.kind, heights, r.key);
  return sum;
}

/** the index of the row whose range contains y (the last row if y falls
    past the end). #376: binary search — the prefix is sorted and the
    window is re-derived on every poll tick. */
export function treeRowAt(prefix: number[], y: number): number {
  const last = prefix.length - 2; // the last row index (-1 when empty)
  if (last < 0) return last;
  let lo = 0;
  let hi = last;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (prefix[mid + 1] > y) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

export interface TreeWindow {
  /** first mounted row (inclusive) */
  start: number;
  /** last mounted row (exclusive) */
  end: number;
}

/** the sliding window around the scroll place — from the anchor (the row
    at scrollTop) minus TREE_WINDOW_BEFORE to just past the viewport's
    bottom edge (+ prefetch), so the window never dead-ends at a scroll
    position. The boot floor (TREE_MOUNT_INITIAL) keeps a first paint
    populated. */
export function treeWindowForScroll(
  scrollTop: number,
  viewportH: number,
  rows: ReadonlyArray<TreeRow>,
  heights: TreeHeights = new Map(),
  prefetchPx: number = TREE_PREFETCH_PX,
  prefix?: number[],
): TreeWindow {
  const count = rows.length;
  if (count === 0) return { start: 0, end: 0 };
  // the host holds a memoised prefix — pass it instead of
  // rebuilding an O(n) array on every poll tick
  const sums = prefix ?? treePrefix(rows, heights);
  const anchor = treeRowAt(sums, Math.max(0, scrollTop));
  const bottom = scrollTop + viewportH + prefetchPx;
  const last = Math.min(count, treeRowAt(sums, bottom) + 1);
  const start = Math.max(0, anchor - TREE_WINDOW_BEFORE);
  const end = Math.min(
    count,
    Math.max(start + Math.min(TREE_MOUNT_INITIAL, count), last),
  );
  return { start, end };
}

/** the window around a reveal target (keyboard nav past the window edge,
    a drop target) — the target plus the reveal margin, kept above the
    target so the scroll has context. #376: with the rows + a viewport
    height the scroll logic is reused with the target's top as the scroll
    place — the window covers the viewport + prefetch past the target, so
    keyboard nav never leaves blank space below the target row. Without
    them the old target±margin window stands. */
export function treeWindowForTarget(
  targetIdx: number,
  count: number,
  viewportH: number = 0,
  rows?: ReadonlyArray<TreeRow>,
  prefix?: number[],
): TreeWindow {
  if (targetIdx < 0) return { start: 0, end: Math.min(TREE_MOUNT_INITIAL, count) };
  if (viewportH > 0 && rows && prefix) {
    return treeWindowForScroll(
      prefix[targetIdx],
      viewportH,
      rows,
      undefined,
      undefined,
      prefix,
    );
  }
  const start = Math.max(0, targetIdx - TREE_WINDOW_BEFORE);
  const end = Math.min(count, targetIdx + 1 + TREE_REVEAL_MARGIN);
  return { start, end: Math.max(start + 1, end) };
}