// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the bounded-window person-tree rule (gui-design rule 31):
// the tree flattens to a linear visible-row list and mounts only the rows
// in and just beyond the viewport. PURE math + flatten correctness.
// Run: npm test (vitest run)
import { describe, expect, it } from "vitest";
import type { Person, PersonCounts } from "./api";
import { buildTree, indexTree } from "./treeIndex";
import {
  flattenVisibleRows,
  treeRowHeight,
  treePrefix,
  treeTotalHeight,
  treeRowAt,
  treeWindowForScroll,
  treeWindowForTarget,
  TREE_BRANCH_H,
  TREE_PERSON_H,
  TREE_WINDOW_BEFORE,
  TREE_PREFETCH_PX,
  TREE_REVEAL_MARGIN,
  TREE_MOUNT_INITIAL,
  type TreeRow,
  type TreeHeights,
} from "./treeWindow";

// --- test-data helpers -----------------------------------------------------

const counts = (total: number, provisional = 0): PersonCounts => ({
  total,
  provisional,
  confirmed: Math.max(0, total - provisional),
  rejected: 0,
});

/** explicit ids — the flatten tests assert exact `p:${id}@${groupPath}`
    keys (#372), so the ids must be deterministic across tests (a shared
    auto-increment would drift as earlier tests consume ids) */
const person = (id: number, name: string, groups: string[], total = 1): Person => ({
  id,
  name,
  state: "new",
  note: null,
  primary_face_id: null,
  primary_pinned: 0,
  created_at: "2024-01-01T00:00:00Z",
  groups,
  counts: counts(total),
});

/** the canonical small tree used across the flatten tests (the display
 * order, #474 — real branches A–Z; the fail-visible Unknown bucket
 * sorts as an ordinary branch, so it lands between Family and Work):
 *
 * Family
 * Alice(5) Bob(3) Eve(1)
 * Kids
 * Carol(2)
 * Unknown ← virtual branch (groupless UnknownN)
 * Unknown1(2)
 * Work
 * Dave(4) Eve(1) ← Eve is multi-group
 */
const makePersons = () => [
  person(1, "Alice", ["Family"], 5),
  person(2, "Bob", ["Family"], 3),
  person(3, "Carol", ["Family|Kids"], 2),
  person(4, "Dave", ["Work"], 4),
  person(5, "Eve", ["Family", "Work"], 1),
  person(6, "Unknown1", [], 2),
];

const flatten = (
  persons: Person[],
  opts: { collapsed?: Set<string>; filter?: string } = {},
): { rows: TreeRow[]; tree: ReturnType<typeof buildTree>; byId: Map<number, Person> } => {
  const tree = buildTree(persons);
  const byId = new Map(persons.map((p) => [p.id, p]));
  const idx = indexTree(tree, byId, opts.filter ?? "");
  const rows = flattenVisibleRows(tree, idx, byId, opts.collapsed ?? new Set(), opts.filter ?? "");
  return { rows, tree, byId };
};

// --- flatten correctness ---------------------------------------------------

describe("flattenVisibleRows (#365)", () => {
  it("emits the renderNode DOM order: branch, its persons, then sub-branches", () => {
    const { rows } = flatten(makePersons());
    const keys = rows.map((r) => r.key);
    expect(keys).toEqual([
      "b:Family",
      `p:${1}@Family`, // Alice
      `p:${2}@Family`, // Bob
      `p:${5}@Family`, // Eve (Family placement)
      "b:Family/Kids",
      `p:${3}@Family|Kids`, // Carol
      "b:Unknown", // A–Z: Family < Unknown < Work (#474)
      `p:${6}@Unknown`, // Unknown1
      "b:Work",
      `p:${4}@Work`, // Dave
      `p:${5}@Work`, // Eve (Work placement)
    ]);
  });

  it("keys branch rows by path and person rows by id@groupPath", () => {
    const { rows } = flatten(makePersons());
    for (const r of rows) {
      if (r.kind === "branch") expect(r.key.startsWith("b:")).toBe(true);
      else expect(r.key.startsWith("p:")).toBe(true);
    }
  });

  // the membership-unique identity: a multi-group person
  // renders one row under EVERY path, so EVERY row key must be
  // unique — the roving walk anchors and the focus target resolves on the
  // key, and a duplicate `p:<id>` anchored/focused the first membership
  it("gives every row a unique key, even for multi-group persons", () => {
    const { rows } = flatten(makePersons());
    const keys = rows.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
    // Eve's two placements are distinct rows
    expect(keys).toContain("p:5@Family");
    expect(keys).toContain("p:5@Work");
  });

  it("carries the renderNode indent (branch 8+d·14, person 10+d·14)", () => {
    const { rows } = flatten(makePersons());
    const family = rows.find((r) => r.key === "b:Family")!;
    const kids = rows.find((r) => r.key === "b:Family/Kids")!;
    const alice = rows.find((r) => r.key === "p:1@Family")!;
    const carol = rows.find((r) => r.key === "p:3@Family|Kids")!;
    expect(family.indent).toBe(8); // depth 0
    expect(kids.indent).toBe(8 + 14); // depth 1
    expect(alice.indent).toBe(10); // person under a depth-0 branch
    expect(carol.indent).toBe(10 + 14); // person under a depth-1 branch
  });

  it("accumulates branch face totals and a person's total faces (#433)", () => {
    const { rows } = flatten(makePersons());
    // Family: Alice 5 + Bob 3 + Eve 1 + Carol 2 = 11 (Carol sits in Kids,
    // a descendant, and rolls up); Kids: Carol 2; Work: Dave 4 + Eve 1
    expect(rows.find((r) => r.key === "b:Family")!.count).toBe(11);
    expect(rows.find((r) => r.key === "b:Family/Kids")!.count).toBe(2);
    expect(rows.find((r) => r.key === "b:Work")!.count).toBe(5);
    expect(rows.find((r) => r.key === "b:Unknown")!.count).toBe(2);
    expect(rows.find((r) => r.key === "p:1@Family")!.count).toBe(5); // Alice's faces
  });

  it("carries the accumulated provisional count on every row (#433)", () => {
    const persons = makePersons();
    persons[0].counts.provisional = 2; // Alice
    persons[3].counts.provisional = 1; // Dave
    const { rows } = flatten(persons);
    expect(rows.find((r) => r.key === "b:Family")!.prov).toBe(2);
    expect(rows.find((r) => r.key === "b:Family/Kids")!.prov).toBe(0);
    expect(rows.find((r) => r.key === "b:Work")!.prov).toBe(1);
    expect(rows.find((r) => r.key === "p:1@Family")!.prov).toBe(2);
  });

  it("renders a multi-group person under every path (#156)", () => {
    const { rows } = flatten(makePersons());
    const eve = rows.filter((r) => r.kind === "person" && r.person?.id === 5);
    expect(eve.length).toBe(2); // once under Family, once under Work
    expect(eve.map((r) => r.key)).toEqual(["p:5@Family", "p:5@Work"]);
  });

  // the flat windowed DOM has no nested wrappers, so the
  // APG hierarchy rides on setsize/posinset: the row's position among its
  // parent's VISIBLE children (persons first, then sub-branches)
  it("states the APG position of every row (setsize/posinset)", () => {
    const { rows } = flatten(makePersons());
    const at = (key: string) => rows.find((r) => r.key === key)!;
    // root has three visible children, A–Z (#474): Family, Unknown, Work
    expect(at("b:Family")).toMatchObject({ setsize: 3, posinset: 1 });
    expect(at("b:Unknown")).toMatchObject({ setsize: 3, posinset: 2 });
    expect(at("b:Work")).toMatchObject({ setsize: 3, posinset: 3 });
    // Family's visible children: Alice, Bob, Eve (persons) + Kids (branch)
    expect(at("p:1@Family")).toMatchObject({ setsize: 4, posinset: 1 });
    expect(at("p:2@Family")).toMatchObject({ setsize: 4, posinset: 2 });
    expect(at("p:5@Family")).toMatchObject({ setsize: 4, posinset: 3 });
    expect(at("b:Family/Kids")).toMatchObject({ setsize: 4, posinset: 4 });
    // Kids' only visible child: Carol
    expect(at("p:3@Family|Kids")).toMatchObject({ setsize: 1, posinset: 1 });
    // Work's visible children: Dave, Eve
    expect(at("p:4@Work")).toMatchObject({ setsize: 2, posinset: 1 });
    expect(at("p:5@Work")).toMatchObject({ setsize: 2, posinset: 2 });
    // Unknown's only visible child: Unknown1
    expect(at("p:6@Unknown")).toMatchObject({ setsize: 1, posinset: 1 });
  });

  it("recounts the collection under a filter (only visible children count)", () => {
    const { rows } = flatten(makePersons(), { filter: "carol" });
    const keys = rows.map((r) => r.key);
    expect(keys).toEqual(["b:Family", "b:Family/Kids", "p:3@Family|Kids"]);
    const at = (key: string) => rows.find((r) => r.key === key)!;
    // root shows only Family; Family's only visible child is Kids (the
    // non-matching persons drop out of the collection); Kids has Carol
    expect(at("b:Family")).toMatchObject({ setsize: 1, posinset: 1 });
    expect(at("b:Family/Kids")).toMatchObject({ setsize: 1, posinset: 1 });
    expect(at("p:3@Family|Kids")).toMatchObject({ setsize: 1, posinset: 1 });
  });

  it("flags the Unknown/Ungrouped branch virtual with no drop target", () => {
    const { rows } = flatten(makePersons());
    const unknown = rows.find((r) => r.key === "b:Unknown")!;
    expect(unknown.virtual).toBe(true);
    expect(unknown.dropTarget).toBe("Unknown"); // groupPath (only Ungrouped is '')
  });

  it("flags the derived Deleted branch as system furniture (§4.60/#400)", () => {
    const persons = [
      ...makePersons(),
      { ...person(7, "Ghost", ["Family"]), state: "deleted" },
    ];
    const { rows } = flatten(persons);
    const deleted = rows.find((r) => r.key === "b:Deleted");
    expect(deleted, "the derived Deleted branch should render").toBeTruthy();
    expect(deleted!.system).toBe(true);
    // a real branch is not system furniture, and the ghost leaves Family
    expect(rows.find((r) => r.key === "b:Family")!.system).toBe(false);
    expect(rows.some((r) => r.key === "p:7@Family")).toBe(false);
  });

  it("collapses a branch: hides its persons and sub-branches", () => {
    const { rows } = flatten(makePersons(), { collapsed: new Set(["Family"]) });
    const keys = rows.map((r) => r.key);
    expect(keys).toContain("b:Family");
    // Family's persons (Alice, Bob, Eve), Kids and Carol are all hidden
    expect(keys).not.toContain("p:1@Family");
    expect(keys).not.toContain("b:Family/Kids");
    expect(keys).not.toContain("p:3@Family|Kids");
    // but Work / Unknown still render
    expect(keys).toContain("b:Work");
    expect(keys).toContain("b:Unknown");
    expect(rows.find((r) => r.key === "b:Family")!.collapsed).toBe(true);
  });

  it("ignores collapse under a filter (a filter expands everything)", () => {
    const { rows } = flatten(makePersons(), {
      collapsed: new Set(["Family"]),
      filter: "ali",
    });
    // only the Alice branch path survives; collapse is moot under a filter
    const keys = rows.map((r) => r.key);
    expect(keys).toContain("b:Family");
    expect(keys).toContain("p:1@Family"); // Alice visible despite the collapsed flag
    expect(rows.find((r) => r.key === "b:Family")!.collapsed).toBe(false);
  });

  it("filters to matching persons and their matching branches only", () => {
    const { rows } = flatten(makePersons(), { filter: "carol" });
    const keys = rows.map((r) => r.key);
    expect(keys).toEqual(["b:Family", "b:Family/Kids", "p:3@Family|Kids"]);
  });

  it("marks a status branch (New/Accepted/Rejected at depth 0) as system", () => {
    // a group literally named "Accepted" produces a depth-0 status branch
    const accepted = person(100, "Zoe", ["Accepted"], 2);
    const { rows } = flatten([accepted]);
    const branch = rows.find((r) => r.key === "b:Accepted")!;
    expect(branch.system).toBe(true);
    expect(branch.dropTarget).toBe("Accepted"); // drop is disabled by `system`
  });

  it("emits an empty list for an empty tree", () => {
    const { rows } = flatten([]);
    expect(rows).toEqual([]);
  });
});

// --- row-height model ------------------------------------------------------

describe("treeRowHeight (#365)", () => {
  it("falls back to the per-kind estimate", () => {
    const heights: TreeHeights = new Map();
    expect(treeRowHeight("branch", heights, "b:x")).toBe(TREE_BRANCH_H);
    expect(treeRowHeight("person", heights, "p:1@Family")).toBe(TREE_PERSON_H);
    expect(TREE_PERSON_H).toBeGreaterThan(TREE_BRANCH_H); // the avatar row is taller
  });

  it("prefers the measured height once the row mounted", () => {
    const heights: TreeHeights = new Map([["p:1@Family", 41]]);
    expect(treeRowHeight("person", heights, "p:1@Family")).toBe(41);
    expect(treeRowHeight("branch", heights, "b:Family")).toBe(TREE_BRANCH_H);
  });
});

// --- prefix / total / at ---------------------------------------------------

describe("treePrefix / treeTotalHeight / treeRowAt (#365)", () => {
  const rows = flatten(makePersons()).rows;

  it("is a consistent, gap-free prefix sum over the rows", () => {
    const prefix = treePrefix(rows);
    expect(prefix.length).toBe(rows.length + 1);
    expect(prefix[0]).toBe(0);
    for (let i = 1; i < prefix.length; i++) {
      expect(prefix[i]).toBeGreaterThan(prefix[i - 1]);
    }
    expect(treeTotalHeight(rows)).toBe(prefix[prefix.length - 1]);
  });

  it("applies measured heights over the estimates", () => {
    const heights: TreeHeights = new Map([["p:1@Family", 77]]);
    const prefix = treePrefix(rows, heights);
    // the Alice row (index 1) now measures 77
    expect(prefix[2] - prefix[1]).toBe(77);
    expect(prefix[1] - prefix[0]).toBe(TREE_BRANCH_H); // Family row, unmeasured
  });

  it("finds the row whose range contains y", () => {
    const prefix = treePrefix(rows);
    expect(treeRowAt(prefix, 0)).toBe(0);
    expect(treeRowAt(prefix, prefix[1] - 1)).toBe(0);
    expect(treeRowAt(prefix, prefix[1])).toBe(1);
    expect(treeRowAt(prefix, prefix[prefix.length - 1])).toBe(rows.length - 1); // past the end
  });
});

// --- the sliding window ----------------------------------------------------

describe("treeWindowForScroll (#365)", () => {
  const rows = flatten(makePersons()).rows;
  const viewportH = 600;

  it("covers the viewport (clamped to the list) within the list", () => {
    const prefix = treePrefix(rows);
    const total = prefix[rows.length];
    for (const scrollTop of [0, 40, 80]) {
      const win = treeWindowForScroll(scrollTop, viewportH, rows);
      expect(win.start).toBeGreaterThanOrEqual(0);
      expect(win.end).toBeLessThanOrEqual(rows.length);
      expect(win.end).toBeGreaterThan(win.start);
      expect(prefix[win.start]).toBeLessThanOrEqual(scrollTop + 1);
      // this tree is shorter than the viewport — it never scrolls, so the
      // coverage target clamps to the list end
      expect(prefix[win.end]).toBeGreaterThanOrEqual(Math.min(scrollTop + viewportH - 1, total));
    }
  });

  it("keeps TREE_WINDOW_BEFORE rows of context above the anchor", () => {
    const prefix = treePrefix(rows);
    const y = prefix[6];
    const win = treeWindowForScroll(y, viewportH, rows);
    expect(win.start).toBeLessThanOrEqual(Math.max(0, treeRowAt(prefix, y) - TREE_WINDOW_BEFORE));
  });

  it("mounts at least the boot floor at the top", () => {
    const win = treeWindowForScroll(0, viewportH, rows);
    expect(win.end).toBeGreaterThanOrEqual(Math.min(TREE_MOUNT_INITIAL, rows.length));
  });

  it("handles an empty tree", () => {
    expect(treeWindowForScroll(0, viewportH, [])).toEqual({ start: 0, end: 0 });
  });
});

describe("treeWindowForTarget (#365 — the reveal rule)", () => {
  it("mounts the target plus the reveal margin", () => {
    const win = treeWindowForTarget(20, 1000);
    expect(win.start).toBe(20 - TREE_WINDOW_BEFORE);
    expect(win.end).toBe(20 + 1 + TREE_REVEAL_MARGIN);
  });

  // --- binary-search anchor, provided prefix, viewport
  // coverage — the mirrors of the gridMount pins --------------

  /** minimal window-math rows — the math reads only kind + key */
  const winRows = (n: number): TreeRow[] =>
    Array.from({ length: n }, (_, i) => ({
      key: `p:${i}@G`,
      kind: "person" as const,
      depth: 0,
      setsize: n,
      posinset: i + 1,
      path: "",
      groupPath: "G",
      indent: 10,
      count: 1,
      prov: 0,
    }));

  const linearRowAt = (prefix: number[], y: number) => {
    for (let i = 0; i < prefix.length - 1; i++) {
      if (y < prefix[i + 1]) return i;
    }
    return prefix.length - 2;
  };

  it("treeRowAt binary search matches the linear scan (#376)", () => {
    const prefix = [0, 28, 56, 56, 84, 200]; // a zero-height row included
    for (let y = -20; y <= 260; y += 5) {
      expect(treeRowAt(prefix, y)).toBe(linearRowAt(prefix, y));
    }
    for (const y of prefix) {
      expect(treeRowAt(prefix, y)).toBe(linearRowAt(prefix, y));
    }
    expect(treeRowAt([], 0)).toBe(linearRowAt([], 0));
    expect(treeRowAt([0], 0)).toBe(linearRowAt([0], 0));
  });

  it("treeWindowForScroll honours the provided prefix (#376)", () => {
    const rows = winRows(200);
    const heights: TreeHeights = new Map([["p:7@G", 400]]);
    const prefix = treePrefix(rows, heights);
    const st = prefix[5] + 50;
    // provided prefix == rebuild over the same heights …
    expect(
      treeWindowForScroll(st, 600, rows, heights, undefined, prefix)
    ).toEqual(treeWindowForScroll(st, 600, rows, heights));
    // … and the parameter is consumed (a different prefix moves the window)
    const defaultHeights = treeWindowForScroll(st, 600, rows);
    expect(
      treeWindowForScroll(st, 600, rows, heights, undefined, prefix)
    ).not.toEqual(defaultHeights);
  });

  it("treeWindowForTarget covers the viewport with rows + prefix (#376)", () => {
    const rows = winRows(200);
    const prefix = treePrefix(rows);
    const viewportH = 600;
    const win = treeWindowForTarget(80, 200, viewportH, rows, prefix);
    // the target's top is the scroll place — the window reaches past the
    // viewport's bottom edge (+ prefetch): keyboard nav never leaves
    // blank space below the target row
    expect(win.start).toBeLessThanOrEqual(80);
    expect(prefix[win.end]).toBeGreaterThanOrEqual(
      prefix[80] + viewportH + TREE_PREFETCH_PX - 1
    );
    // …strictly more coverage than the plain target±margin window
    const old = treeWindowForTarget(80, 200);
    expect(win.end - win.start).toBeGreaterThan(old.end - old.start);
    // the parameterless call sites keep the plain window
    expect(treeWindowForTarget(80, 200)).toEqual(
      treeWindowForTarget(80, 200, 0, rows, prefix)
    );
  });

  it("clamps to the row count", () => {
    const win = treeWindowForTarget(999, 1000);
    expect(win.end).toBe(1000);
    expect(treeWindowForTarget(0, 1000).start).toBe(0);
  });

  it("keeps the window non-empty for a missing target", () => {
    const win = treeWindowForTarget(-1, 1000);
    expect(win.start).toBe(0);
    expect(win.end).toBe(Math.min(TREE_MOUNT_INITIAL, 1000));
  });
});

// --- board scale (the done-when: interactive at 10k+ persons) ---------

describe("tree window at board scale (#365)", () => {
  // 10 020 rows — the flat list a 10k-person board flattens to (one row
  // per person plus its branch). The window must stay bounded and always
  // cover the viewport + prefetch, at any anchor depth.
  const SCALE = 10_020;
  const rows: TreeRow[] = [];
  for (let i = 0; i < SCALE; i++) {
    const isBranch = i % 501 === 0; // a branch every 500 persons
    rows.push(
      isBranch
        ? { key: `b:g${i}`, kind: "branch", depth: 0, path: `g${i}`, groupPath: `g${i}`, indent: 8, count: 500, prov: 0, setsize: 501, posinset: 1 }
        : { key: `p:${i}@g${i - 1}`, kind: "person", depth: 1, path: "", groupPath: `g${i - 1}`, indent: 22, count: 1, prov: 0, setsize: 500, posinset: i % 500 },
    );
  }
  const viewportH = 600;

  const assertBounded = (scrollTop: number, heights: TreeHeights = new Map()) => {
    const prefix = treePrefix(rows, heights);
    const win = treeWindowForScroll(scrollTop, viewportH, rows, heights);
    const mounted = win.end - win.start;
    expect(win.start).toBeGreaterThanOrEqual(0);
    expect(win.end).toBeLessThanOrEqual(SCALE);
    expect(mounted).toBeGreaterThan(0);
    // bounded: the window never approaches a full-list mount
    expect(mounted).toBeLessThanOrEqual(
      Math.ceil((viewportH + TREE_PREFETCH_PX) / TREE_BRANCH_H) + TREE_WINDOW_BEFORE + TREE_MOUNT_INITIAL,
    );
    // the viewport never sees an unmounted region in the middle (clamped to
    // the list end — an anchor near the bottom covers to the last row)
    const total = prefix[SCALE];
    expect(prefix[win.start]).toBeLessThanOrEqual(scrollTop + 1);
    expect(prefix[win.end]).toBeGreaterThanOrEqual(Math.min(scrollTop + viewportH - 1, total));
    // pre-mount ahead of the viewport edge — scrolling never waits a frame
    expect(prefix[win.end]).toBeGreaterThanOrEqual(
      Math.min(scrollTop + viewportH + TREE_PREFETCH_PX - 1, total)
    );
    return win;
  };

  it("stays bounded and covers the viewport at every anchor depth", () => {
    const prefix = treePrefix(rows);
    for (const frac of [0, 0.25, 0.5, 0.75, 0.999]) {
      assertBounded(prefix[Math.floor(frac * (prefix.length - 1))]);
    }
  });

  it("stays bounded with mixed measured/estimated heights (a settled window)", () => {
    const heights: TreeHeights = new Map();
    for (let i = 0; i < SCALE; i += 2) heights.set(rows[i].key, 20 + (i % 7) * 6); // ~half measured
    const prefix = treePrefix(rows, heights);
    const win = assertBounded(prefix[5000], heights);
    expect(win.start).toBeGreaterThan(0); // the window slid with the anchor
  });

  it("windows around the last row where the estimate and the real differ", () => {
    const prefix = treePrefix(rows);
    const win = treeWindowForScroll(prefix[SCALE - 1] - 1, viewportH, rows);
    expect(win.end).toBe(SCALE);
    expect(win.start).toBeLessThanOrEqual(SCALE - 1);
  });

  it("flattens a 10k-person board to a bounded window in the pure pass", () => {
    // tie the flatten to the window: a 10k-person board flattens to a flat
    // list whose window stays bounded — no O(n) commit
    const persons: Person[] = [];
    for (let g = 0; g < 20; g++) {
      for (let i = 0; i < 500; i++) persons.push(person(g * 500 + i + 1, `P${g}_${i}`, [`G${g}`], 1));
    }
    const { rows: flat } = flatten(persons);
    expect(flat.length).toBe(persons.length + 20); // 10 000 persons + 20 branches
    const win = treeWindowForScroll(0, viewportH, flat);
    expect(win.end - win.start).toBeLessThanOrEqual(
      Math.ceil((viewportH + TREE_PREFETCH_PX) / TREE_BRANCH_H) + TREE_WINDOW_BEFORE + TREE_MOUNT_INITIAL,
    );
    expect(win.end).toBeLessThan(flat.length); // never the full mount
  });
});