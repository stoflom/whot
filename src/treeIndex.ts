// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the person tree's index pass. The tree structure (buildTree) and the
// two queries App and the pane run over it live here as PURE functions:
// • App builds the tree ONCE per treePersons change and hands it to
// PersonTree (the pane never rebuilds it per render), and walks
// it once for the step list (orderedVisiblePersonIdsFromTree).
// • PersonTree indexes it ONCE per (tree, persons, filter) change —
// one post-order pass producing every node's match, person count and
// accumulated face totals — and the render reads the entries instead of
// running per-node O(n·depth) subtreeMatch walks and recursive
// countPersons sums.
// Nothing here touches state, DOM or IPC (§4.44 rule 44 shape).

import type { Person } from "./api";

export interface TreeNode {
  name: string;
  personIds: number[];
  children: TreeNode[];
}

export function buildTree(persons: Person[]): TreeNode {
  const root: TreeNode = { name: "", personIds: [], children: [] };
  const find = (parent: TreeNode, name: string): TreeNode => {
    let n = parent.children.find((c) => c.name === name);
    if (!n) {
      n = { name, personIds: [], children: [] };
      parent.children.push(n);
    }
    return n;
  };
  // (§3): group placement first — a person with a group row renders
  // under their first path even when named UnknownN (the user may group
  // an UnknownN they remember by face but not by name). (§4.35):
  // every person carries ≥ 1 group row — the virtual
  // Unknown/Ungrouped branches appear only as a fail-visible
  // fallback for a groupless person (an invariant breach no
  // writer can produce; created lazily, so healthy snapshots never show
  // them). a person with SEVERAL group rows renders under
  // every listed path — the §9 harvest importer legally leaves multiple
  // person_groups rows per person (§9.6 additive shell groups), and
  // hiding them on all but the alphabetically-first branch made the
  // person unfindable in the branch the user filed them under. Each
  // distinct row is one placement; duplicates are impossible (PK).
  for (const p of persons) {
    // §4.60: a soft-deleted person never files under their real
    // groups — the derived `Deleted` seat (filed below) is their only
    // placement, so their person_groups rows stay untouched for an undelete.
    if (p.state === "deleted") continue;
    if (p.groups.length > 0) {
      for (const g of p.groups) {
        const parts = g.split("|").filter(Boolean);
        let node = root;
        for (const part of parts) node = find(node, part);
        node.personIds.push(p.id);
      }
    } else {
      find(root, p.name.startsWith("Unknown") ? "Unknown" : "Ungrouped").personIds.push(p.id);
    }
  }
  // §4.60: the derived `Deleted` seat — deleted persons, listed
  // with zero visible faces (the snapshot hides them). Filed in a second
  // pass so the branch trails the real ones; it is NOT a group path (no
  // person_group row can ever spell it), hence derived here from state.
  for (const p of persons) {
    if (p.state === "deleted") find(root, "Deleted").personIds.push(p.id);
  }
  // (§3, #474): the display order. Branch rows: the `New` seat FIRST
  // (the snapshot files Unknown* persons first, so the review queue
  // stays contiguous at the head of the tree and of the grid), then the
  // REAL branches A–Z by name at every level (twigs included), then the
  // archival seats trailing in lifecycle order Accepted, Rejected,
  // Deleted (§4.60 keeps Deleted trailing the real ones). The
  // fail-visible fallback buckets (Unknown/Ungrouped) sort as ordinary
  // branches — a healthy tree never shows them. The seats are reserved
  // (§4.16), so no real branch can ever share a seat name.
  // Within a branch, persons order A–Z BY NAME (ties by id —
  // deterministic), EXCEPT on the `New` branch, where the seated
  // UnknownN clusters keep FACE COUNT DESC (ties by name, then id) —
  // the review queue's triage order. A nested "New" branch is
  // impossible (reserved segment), so the seat test is the name alone.
  const SEAT_RANK: Record<string, number> = {
    New: 0,
    Accepted: 2,
    Rejected: 3,
    Deleted: 4,
  };
  const seatRank = (name: string): number => SEAT_RANK[name] ?? 1;
  const byId = new Map(persons.map((p) => [p.id, p]));
  const sortNodes = (n: TreeNode) => {
    n.personIds.sort((a, b) => {
      const pa = byId.get(a);
      const pb = byId.get(b);
      if (n.name === "New") {
        // the New seat: biggest clusters first (the triage order)
        const d = (pb?.counts.total ?? 0) - (pa?.counts.total ?? 0);
        if (d !== 0) return d;
      }
      // A–Z by name, ties by id — everywhere else (incl. the New seat's
      // name tie-break above)
      const c = (pa?.name ?? "").localeCompare(pb?.name ?? "");
      return c !== 0 ? c : a - b;
    });
    n.children.sort((a, b) => {
      const r = seatRank(a.name) - seatRank(b.name);
      return r !== 0 ? r : a.name.localeCompare(b.name);
    });
    n.children.forEach(sortNodes);
  };
  sortNodes(root);
  return root;
}

/** one node's indexed view facts */
export interface TreeIndexEntry {
  /** does the subtree hold a filter-visible person? (the render's
      subtreeMatch — a node with none renders nothing) */
  match: boolean;
  /** visible persons in the subtree, per PLACEMENT (a multi-group person
      counts under every branch that lists them — the badge rule the
      render has always shown; with an empty filter this is every
      placement, i.e. the old countPersons' unfiltered branch) */
  count: number;
  /** (#433): accumulated face totals of those placements — the branch
      rows mirror the person-row badges (provisional + total). Raw
      per-person counts, so the status filter changes WHO is summed
      (§4.10), never a counter; the `Deleted` seat sums each deleted
      person's retained linked-face counts (#563, §4.60). */
  total: number;
  provisional: number;
}

/** node -> view facts, one post-order pass over the tree */
export type TreeIndex = Map<TreeNode, TreeIndexEntry>;

/** the ONE person-tree filter rule: `f` is the already
    trimmed/lowercased filter; an empty filter matches everything,
    otherwise the person's name or any of its group paths must contain
    it. indexTree, orderedVisiblePersonIdsFromTree and PersonTree's
    row-level match all share it (the pre-#333 copies could drift). */
export function personMatchesFilter(p: Person, f: string): boolean {
  return (
    f === "" ||
    p.name.toLowerCase().includes(f) ||
    p.groups.some((g) => g.toLowerCase().includes(f))
  );
}

export function indexTree(
  tree: TreeNode,
  byId: Map<number, Person>,
  filter: string,
): TreeIndex {
  const f = filter.trim().toLowerCase();
  const matches = (p: Person) => personMatchesFilter(p, f);
  const idx: TreeIndex = new Map();
  const walk = (node: TreeNode): TreeIndexEntry => {
    let count = 0;
    let total = 0;
    let provisional = 0;
    for (const id of node.personIds) {
      const p = byId.get(id);
      if (p && matches(p)) {
        count++;
        total += p.counts.total;
        provisional += p.counts.provisional;
      }
    }
    let match = count > 0;
    for (const c of node.children) {
      const e = walk(c);
      count += e.count;
      total += e.total;
      provisional += e.provisional;
      match = match || e.match;
    }
    const entry = { match, count, total, provisional };
    idx.set(node, entry);
    return entry;
  };
  walk(tree);
  return idx;
}

/** Person ids in the tree's visual (filtered) display order — the
 * ‹ › / arrow-key person stepping walks this list. A multi-group
 * person renders under every path but is stepped once, at the
 * first placement reached. The tree is handed in (App builds it once
 * per treePersons change) and the filter walk runs over the
 * post-order index instead of re-matching every subtree. */
export function orderedVisiblePersonIdsFromTree(
  tree: TreeNode,
  persons: Person[],
  filter: string,
): number[] {
  const byId = new Map(persons.map((p) => [p.id, p]));
  const idx = indexTree(tree, byId, filter);
  const f = filter.trim().toLowerCase();
  const matches = (p: Person) => personMatchesFilter(p, f);
  const out: number[] = [];
  const seen = new Set<number>();
  const walk = (node: TreeNode, isRoot: boolean) => {
    if (!isRoot && !idx.get(node)?.match) return;
    for (const id of node.personIds) {
      if (seen.has(id)) continue; // one placement only per id
      const p = byId.get(id);
      // §4.60: a deleted person is out of sight for person
      // stepping too — the `Deleted` seat lists them, the ‹ › walk skips them
      if (p && p.state !== "deleted" && matches(p)) {
        out.push(id);
        seen.add(id);
      }
    }
    for (const c of node.children) walk(c, false);
  };
  walk(tree, true);
  return out;
}

/** #448 — the collapsed branch paths that HIDE a person from the tree's
 * visible rows. `flattenVisibleRows` returns at a collapsed branch (its
 * persons and sub-branches are never emitted), so a person filed under one
 * — or under a descendant of one — has no row at all and the selection
 * highlight is invisible. A collapsed branch is **visible in principle**,
 * so the reveal EXPANDS these paths instead of skipping the person:
 * `orderedVisiblePersonIdsFromTree` never consults the collapsed set, so
 * the step list already counts those persons.
 *
 * Collapse only applies with an empty filter (the flatten's own rule,
 * `collapsed.has(path) && f === ""`), so a non-empty filter hides nobody
 * by collapse and this returns []. The root carries no path and is never
 * collapsed. A multi-group person contributes the chain of EVERY placement,
 * so all the branches listing them open — deterministic, and the reveal
 * still scrolls the first visible placement. */
export function collapsedHidingPerson(
  tree: TreeNode,
  personId: number,
  collapsed: Set<string>,
  filter: string,
): string[] {
  if (filter.trim() !== "") return [];
  const out: string[] = [];
  const walk = (node: TreeNode, path: string, chain: string[]) => {
    // the root (path '') holds no persons and is never collapsed — the
    // chain stays as it was; every real branch appends its own path
    const here = path === "" ? chain : [...chain, path];
    if (node.personIds.includes(personId)) {
      for (const p of here) {
        if (collapsed.has(p)) out.push(p);
      }
    }
    for (const c of node.children) {
      walk(c, path === "" ? c.name : `${path}/${c.name}`, here);
    }
  };
  walk(tree, "", []);
  return out;
}

