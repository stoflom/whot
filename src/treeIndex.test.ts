// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the person tree's index pass. The suite pins the contract:
// buildTree's placement/sort rules, and the index (one post-order pass)
// answers exactly what the per-node subtreeMatch walks and the
// recursive countPersons sums answer — for every filter, on every
// subtree, in the same order.
// Run: npm test (vitest run)
import { describe, expect, it } from "vitest";
import type { Person } from "./api";
import {
  buildTree,
  collapsedHidingPerson,
  indexTree,
  orderedVisiblePersonIdsFromTree,
  type TreeNode,
} from "./treeIndex";

function person(
  id: number,
  name: string,
  groups: string[],
  total = 1,
  provisional = 0
): Person {
  return {
    id,
    name,
    state: "imported",
    note: null,
    primary_face_id: null,
    primary_pinned: 0,
    created_at: "",
    groups,
    counts: { total, provisional, confirmed: 0, rejected: 0 },
  } as Person;
}

/** the reference implementation — the index must answer
    identically on every input */
function referenceOrder(persons: Person[], filter: string): number[] {
  const tree = buildTree(persons);
  const byId = new Map(persons.map((p) => [p.id, p]));
  const f = filter.trim().toLowerCase();
  const matches = (p: Person) =>
    f === "" ||
    p.name.toLowerCase().includes(f) ||
    p.groups.some((g) => g.toLowerCase().includes(f));
  const subtreeMatch = (node: TreeNode): boolean =>
    node.personIds.some((id) => {
      const p = byId.get(id);
      return !!p && matches(p);
    }) || node.children.some(subtreeMatch);
  const out: number[] = [];
  const seen = new Set<number>();
  const walk = (node: TreeNode, isRoot: boolean) => {
    if (!isRoot && !subtreeMatch(node)) return;
    for (const id of node.personIds) {
      if (seen.has(id)) continue;
      const p = byId.get(id);
      if (p && matches(p)) {
        out.push(id);
        seen.add(id);
      }
    }
    for (const c of node.children) walk(c, false);
  };
  walk(tree, true);
  return out;
}

/** the per-node badge count (countPersons) */
function referenceCount(node: TreeNode, persons: Person[], filter: string): number {
  const byId = new Map(persons.map((p) => [p.id, p]));
  const f = filter.trim().toLowerCase();
  const matches = (p: Person) =>
    f === "" ||
    p.name.toLowerCase().includes(f) ||
    p.groups.some((g) => g.toLowerCase().includes(f));
  const countPersons = (n: TreeNode): number => {
    if (f !== "") {
      return (
        n.personIds.filter((id) => byId.get(id) && matches(byId.get(id)!)).length +
        n.children.reduce((acc, c) => acc + countPersons(c), 0)
      );
    }
    return (
      n.personIds.length + n.children.reduce((acc, c) => acc + countPersons(c), 0)
    );
  };
  return countPersons(node);
}

/** the per-node accumulated face totals (#433 — the branch badges) */
function referenceFaces(
  node: TreeNode,
  persons: Person[],
  filter: string
): { total: number; provisional: number } {
  const byId = new Map(persons.map((p) => [p.id, p]));
  const f = filter.trim().toLowerCase();
  const matches = (p: Person) =>
    f === "" ||
    p.name.toLowerCase().includes(f) ||
    p.groups.some((g) => g.toLowerCase().includes(f));
  const sum = (n: TreeNode): { total: number; provisional: number } => {
    const out = { total: 0, provisional: 0 };
    for (const id of n.personIds) {
      const p = byId.get(id);
      if (!p || !matches(p)) continue;
      out.total += p.counts.total;
      out.provisional += p.counts.provisional;
    }
    for (const c of n.children) {
      const e = sum(c);
      out.total += e.total;
      out.provisional += e.provisional;
    }
    return out;
  };
  return sum(node);
}

const fixture = [
  person(1, "John Smith", ["Friends", "Friends|PHS"], 19),
  person(2, "Jane Smith", ["Friends", "Friends|PHS"], 30),
  person(3, "Mary", ["Family|Smith-PaMa|Friends"], 2),
  person(4, "Solo", [], 1),
  person(5, "Unknown7", [], 5),
  person(6, "Rejected", ["Rejected"], 3),
];

/** every subtree of the tree (the root's children, recursively) */
function subtrees(node: TreeNode, out: TreeNode[] = []): TreeNode[] {
  for (const c of node.children) {
    out.push(c);
    subtrees(c, out);
  }
  return out;
}

describe("indexTree (#223) — one pass answers the walks", () => {
  const persons = fixture;
  const byId = new Map(persons.map((p) => [p.id, p]));

  for (const filter of ["", "friends", "MARY", "phs", "unknown", "zzz"]) {
    it(`matches the reference walk and counts for filter ${filter.trim() || "''"}`, () => {
      const tree = buildTree(persons);
      const idx = indexTree(tree, byId, filter);
      // the root's entry: match iff any person is visible; count = the
      // reference badge count
      const root = idx.get(tree)!;
      expect(root.match).toBe(referenceCount(tree, persons, filter) > 0);
      expect(root.count).toBe(referenceCount(tree, persons, filter));
      // every subtree: match/count identical to the reference walks
      for (const node of subtrees(tree)) {
        const e = idx.get(node)!;
        expect(e.count).toBe(referenceCount(node, persons, filter));
        // (#433): the branch badges accumulate the listed persons' raw
        // face totals per placement — identical to the reference sum
        expect({ total: e.total, provisional: e.provisional }).toEqual(
          referenceFaces(node, persons, filter)
        );
        // match ⇔ the subtree holds a visible person (count > 0 — the
        // same predicate subtreeMatch computed, recursion included)
        expect(e.match).toBe(e.count > 0);
      }
    });
  }

  it("an empty filter matches everything (the unfiltered badge counts)", () => {
    const tree = buildTree(persons);
    const idx = indexTree(tree, byId, "");
    const friends = tree.children.find((c) => c.name === "Friends")!;
    // per-placement counting: p1 twice (Friends, Friends|PHS), p2 twice,
    // Mary once under Family|Smith-PaMa|Friends, Solo/Unknown7/
    // Rejected once each — 8 placements over 6 persons
    expect(idx.get(friends)!.count).toBe(4);
    expect(idx.get(tree)!.count).toBe(8);
  });

  it("accumulates the per-state face totals up the branches (#433)", () => {
    const ps = [
      person(1, "Ann", ["A"], 5, 2),
      person(2, "Ben", ["A"], 3, 1),
      person(3, "Cat", ["A|B"], 2, 1),
    ];
    const tree = buildTree(ps as Person[]);
    const idx = indexTree(tree, new Map(ps.map((p) => [p.id, p as Person])), "");
    const a = tree.children.find((c) => c.name === "A")!;
    const ab = a.children.find((c) => c.name === "B")!;
    // A: Ann + Ben + Cat = 10 faces, 4 provisional; A|B: Cat only
    expect(idx.get(a)).toMatchObject({ total: 10, provisional: 4 });
    expect(idx.get(ab)).toMatchObject({ total: 2, provisional: 1 });
    // the root sums the placements once (each person files once here)
    expect(idx.get(tree)).toMatchObject({ total: 10, provisional: 4 });
    // the status filter changes WHO is summed, never a counter
    const filtered = indexTree(tree, new Map(ps.map((p) => [p.id, p as Person])), "ann");
    expect(filtered.get(a)).toMatchObject({ count: 1, total: 5, provisional: 2 });
  });

  it("a deleted person's seat accumulates its retained linked-face counts (#563, §4.60)", () => {
    const ghost = {
      ...person(9, "Ghost", [], 3, 1),
      state: "deleted",
    } as Person;
    const ps = [...(fixture as Person[]), ghost];
    const tree = buildTree(ps);
    const idx = indexTree(tree, new Map(ps.map((p) => [p.id, p])), "");
    const deleted = tree.children.find((c) => c.name === "Deleted")!;
    expect(idx.get(deleted)).toMatchObject({ count: 1, total: 3, provisional: 1 });
  });

  it("a filter matching only a deep descendant marks every ancestor", () => {
    const tree = buildTree(persons);
    const idx = indexTree(tree, byId, "smith");
    const family = tree.children.find((c) => c.name === "Family")!;
    expect(idx.get(family)!.match).toBe(true);
    expect(idx.get(family)!.count).toBe(1);
    expect(idx.get(tree)!.match).toBe(true);
  });

  it("a filter matching nothing: match=false everywhere, count=0", () => {
    const tree = buildTree(persons);
    const idx = indexTree(tree, byId, "zzz-nothing");
    for (const e of idx.values()) {
      expect(e.match).toBe(false);
      expect(e.count).toBe(0);
    }
  });
});

describe("orderedVisiblePersonIdsFromTree (#223)", () => {
  const persons = fixture;

  for (const filter of ["", "friends", "MARY", "phs", "unknown", "zzz"]) {
    it(`the shared-tree walk equals the reference order for filter ${filter.trim() || "''"}`, () => {
      const tree = buildTree(persons);
      expect(orderedVisiblePersonIdsFromTree(tree, persons, filter)).toEqual(
        referenceOrder(persons, filter)
      );
    });
  }

  it("building the tree once and walking it per filter matches building per walk", () => {
    // App's shape: one buildTree, many walks (deferred filter)
    const tree = buildTree(persons);
    const a = orderedVisiblePersonIdsFromTree(tree, persons, "friends");
    const b = orderedVisiblePersonIdsFromTree(tree, persons, "mary");
    expect(a).toEqual(referenceOrder(persons, "friends"));
    expect(b).toEqual(referenceOrder(persons, "mary"));
  });

  it("a multi-group person is stepped once, at the first placement (#156 kept)", () => {
    const tree = buildTree(persons);
    const ids = orderedVisiblePersonIdsFromTree(tree, persons, "");
    for (const id of [1, 2, 3]) {
      expect(ids.filter((x) => x === id).length).toBe(1);
    }
    expect(ids.length).toBe(new Set(ids).size);
  });
});

describe("buildTree — the derived Deleted seat (§4.60/#400)", () => {
  // a soft-deleted person: state='deleted' while their group rows (and
  // faces) stay linked — Restore Person (#563) restores them unchanged
  const ghost = { ...person(7, "Ghost", ["Friends"]), state: "deleted" };
  const persons = [...fixture, ghost];

  const findBranch = (node: TreeNode, name: string): TreeNode | undefined => {
    for (const c of node.children) {
      if (c.name === name) return c;
      const deep = findBranch(c, name);
      if (deep) return deep;
    }
    return undefined;
  };

  it("files a deleted person only under the derived Deleted branch", () => {
    const tree = buildTree(persons);
    const deleted = findBranch(tree, "Deleted");
    expect(deleted, "the derived Deleted branch should exist").toBeTruthy();
    expect(deleted!.personIds).toContain(7);
    // their real group does not list them (§4.60: out of the working view)
    expect(findBranch(tree, "Friends")?.personIds).not.toContain(7);
  });

  it("trails the Deleted branch after every real one", () => {
    const tree = buildTree(persons);
    const names = tree.children.map((c) => c.name);
    expect(names[names.length - 1]).toBe("Deleted");
  });

  it("files a group-less deleted person under Deleted, not Ungrouped", () => {
    const boo = { ...person(8, "Boo", []), state: "deleted" };
    const tree = buildTree([...fixture, boo]);
    expect(findBranch(tree, "Ungrouped")?.personIds).not.toContain(8);
    expect(findBranch(tree, "Deleted")?.personIds).toContain(8);
  });

  it("steps past deleted persons (orderedVisiblePersonIdsFromTree)", () => {
    const tree = buildTree(persons);
    const ids = orderedVisiblePersonIdsFromTree(tree, persons, "");
    expect(ids).not.toContain(7);
    // every active fixture person is still stepped (§4.60: only deleted
    // persons leave the ‹ › stepping)
    for (const p of fixture) expect(ids).toContain(p.id);
  });
});


// ---------------------------------------------------------------- #474

describe("buildTree — the display order (#474)", () => {
  it("the New seat leads, real branches A–Z, the archival seats trail", () => {
    const persons = [
      person(1, "Alice", ["Zoo"], 1),
      person(2, "Bob", ["Albums"], 1),
      person(3, "Unknown3", ["New"], 5),
      person(4, "Carol", ["Accepted"], 1),
      person(5, "Dan", ["Rejected"], 1),
      person(6, "Solo", [], 1), // group-less → the Ungrouped fallback bucket
      { ...person(7, "Ghost", ["Family"]), state: "deleted" },
    ];
    const tree = buildTree(persons);
    const names = tree.children.map((c) => c.name);
    // New first (the review queue stays contiguous at the head of the
    // tree and of the grid), real branches and the fail-visible fallback
    // bucket A–Z (Albums < Ungrouped < Zoo), then the archival seats in
    // lifecycle order — Deleted last (§4.60)
    expect(names).toEqual([
      "New", "Albums", "Ungrouped", "Zoo", "Accepted", "Rejected", "Deleted",
    ]);
  });

  it("twigs sort A–Z on their branch too", () => {
    const persons = [
      person(1, "X", ["Family|Zoo"], 1),
      person(2, "Y", ["Family|Albums"], 1),
      person(3, "Z", ["Family|Mid"], 1),
    ];
    const tree = buildTree(persons);
    const family = tree.children.find((c) => c.name === "Family")!;
    expect(family.children.map((c) => c.name)).toEqual(["Albums", "Mid", "Zoo"]);
  });

  it("named persons sort A–Z by name — face count never matters outside the New seat", () => {
    const persons = [
      person(3, "Carol", ["Trips"], 1),
      person(1, "Anna", ["Trips"], 1), // the FEWEST faces — still first by name
      person(2, "Bob", ["Trips"], 9), // the MOST faces — not first
    ];
    const tree = buildTree(persons);
    const trips = tree.children.find((c) => c.name === "Trips")!;
    expect(trips.personIds).toEqual([1, 2, 3]); // Anna, Bob, Carol — A–Z
  });

  it("the New seat keeps face count desc, ties by name then id", () => {
    const persons = [
      person(1, "Unknown3", ["New"], 3),
      person(2, "Unknown7", ["New"], 9),
      person(3, "Unknown5", ["New"], 9), // tie with Unknown7 → the name decides
    ];
    const tree = buildTree(persons);
    const neu = tree.children.find((c) => c.name === "New")!;
    expect(neu.personIds).toEqual([3, 2, 1]); // Unknown5(9), Unknown7(9), Unknown3(3)
  });

  it("the step walk follows the display order across branches (#473)", () => {
    const persons = [
      person(1, "Unknown3", ["New"], 5),
      person(2, "Alice", ["Albums"], 2),
      person(3, "Bob", ["Zoo"], 1),
    ];
    const tree = buildTree(persons);
    // New leads (Unknown3), then Albums (Alice), then Zoo (Bob) — the
    // ‹ › walk crosses the branches in the tree's display order
    expect(orderedVisiblePersonIdsFromTree(tree, persons, "")).toEqual([1, 2, 3]);
  });
});

// ---------------------------------------------------------------- #448

describe("collapsedHidingPerson (#448) — the branches the reveal must open", () => {
  const persons = [
    person(1, "Alice", ["Family"]),
    person(2, "Bob", ["Family|Kids"]),
    person(3, "Solo", []), // group-less → the Ungrouped seat
    person(4, "Multi", ["Friends", "Family|Kids"]),
  ];
  const tree = buildTree(persons);
  // the chain order is a walk artefact the caller does not care about —
  // it deletes every path it is given
  const hiding = (id: number, collapsed: string[], filter = "") =>
    [...collapsedHidingPerson(tree, id, new Set(collapsed), filter)].sort();

  it("a person under a collapsed branch is hidden by it", () => {
    expect(hiding(1, ["Family"])).toEqual(["Family"]);
  });

  it("a collapsed ancestor hides a deeper placement too", () => {
    expect(hiding(2, ["Family"])).toEqual(["Family"]);
  });

  it("every collapsed branch on the chain is returned", () => {
    expect(hiding(2, ["Family", "Family/Kids"])).toEqual(["Family", "Family/Kids"]);
  });

  it("nothing is hidden when no branch on the chain is collapsed", () => {
    expect(hiding(2, [])).toEqual([]);
    // a collapsed branch that does not hold the person is none of its business
    expect(hiding(2, ["Friends"])).toEqual([]);
  });

  it("a filter expands everything — collapse hides nobody (the flatten's rule)", () => {
    expect(hiding(2, ["Family", "Family/Kids"], "bob")).toEqual([]);
  });

  it("a multi-group person contributes the chain of EVERY placement", () => {
    expect(hiding(4, ["Friends", "Family/Kids"])).toEqual(["Family/Kids", "Friends"]);
  });

  it("a group-less person is hidden by its Ungrouped seat", () => {
    expect(hiding(3, ["Ungrouped"])).toEqual(["Ungrouped"]);
  });

  it("the step list still counts a person inside a collapsed branch", () => {
    // #448: a collapsed branch is visible in principle — the STEP list never
    // consults the collapsed set, so the person stays steppable and the
    // reveal opens the branch instead of skipping them
    const step = orderedVisiblePersonIdsFromTree(tree, persons, "");
    expect(step).toContain(2);
    expect(collapsedHidingPerson(tree, 2, new Set(["Family"]), "")).toEqual(["Family"]);
  });
});
