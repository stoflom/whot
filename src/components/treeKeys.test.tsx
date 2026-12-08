// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #255 — keyboard accessibility for the three mouse-only controls: the
// PersonTree branch nodes + person rows and the RollsPane branch headers
// each now speak the APG tree pattern (role / aria / roving tabindex) and
// mark themselves `data-owns-keys` so App's global arrow-step guard bails
// out while one is focused. The App pane dividers ride on the same
// `data-owns-keys` attribute + the same APG keys, so they are covered by
// the same contract. This pins the DOM-level wiring on the two
// self-contained panes (the full App is Tauri-dependent and not mounted
// in tests).
// Run: npm test (vitest run; jsdom pragma — a mounted component with key
// handlers needs a DOM).
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import PersonTree from "./PersonTree";
import RollsPane from "./RollsPane";
import type { Face, ImageRow, Person } from "../api";
import type { TreeNode } from "../treeIndex";

// jsdom does not implement scrollIntoView — the APG handlers call it to
// keep the focused item in view, so stub it out for the whole suite.
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

// #365: unmount between tests — the windowed tree's keyboard walk reads
// document.activeElement, and a leaked render from an earlier test used
// to masquerade as the next visible row
afterEach(cleanup);

// ---------------------------------------------------------------- fixtures

const person = (id: number, name: string, groups: string[] = []): Person => ({
  id,
  name,
  state: "created",
  note: null,
  primary_face_id: null,
  primary_pinned: 0,
  created_at: "2026-01-01T00:00:00Z",
  groups,
  counts: { total: 1, provisional: 0, confirmed: 1, rejected: 0 },
});

const image = (id: number, primary_path: string): ImageRow => ({
  id,
  primary_path,
  width: 100,
  height: 100,
  orientation: null,
  rotation: 0,
  rtype: null,
  state: "created",
  first_import_id: null,
  last_import_id: null,
});

const face = (id: number, image_id: number): Face => ({
  id,
  image_id,
  person_id: 1,
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  name: "p",
  seq: 1,
  description: null,
  confidence: 0.9,
  link_status: "confirmed",
  state: "created",
  rotation: 0,
  import_id: null,
  created_at: "2026-01-01T00:00:00Z",
});

const treeItems = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>("[data-tree-key]"));
const rollHeaders = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>("[role=\"treeitem\"].roll-header"));

// ----------------------------------------------------------------- PersonTree

describe("PersonTree APG tree (#255)", () => {
  const tree: TreeNode = {
    name: "",
    personIds: [],
    children: [
      {
        name: "Family",
        personIds: [1],
        children: [{ name: "Kids", personIds: [2], children: [] }],
      },
    ],
  };
  const persons = [person(1, "Alice", ["Family"]), person(2, "Bob", ["Family|Kids"])];

  // #297 (rule 50): the collapsed set is owned by the PARENT now (it
  // persists across restarts in App) — the harness plays that parent
  function TreeHarness() {
    const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
    return (
      <PersonTree
        tree={tree}
        persons={persons}
        selectedId={1}
        filter=""
        onFilter={() => {}}
        faceFilter="all"
        onFaceFilterChange={() => {}}
        collapsed={collapsed}
        onSetCollapsed={setCollapsed}
        onSelect={() => {}}
        selectedIds={new Set()}
        onRename={() => {}}
        onRemovePersons={() => {}}
        onRenameGroup={() => {}}
        onDeleteGroup={() => {}}
        onMovePersons={() => {}}
        onAddGroup={() => {}}
        onOpenMerge={() => {}}
        onMergeInto={() => {}}
        primaryRot={new Map()}
      />
    );
  }
  const renderTree = () => render(<TreeHarness />);

  it("declares the tree, treeitems and exactly one tabbable item", () => {
    const { container } = renderTree();
    expect(container.querySelector('[role="tree"]')).not.toBeNull();

    const items = treeItems(container);
    // DOM order == display order: branch, its person, the nested branch, its person
    // (#372/v23.3: person rows carry the membership-unique `p:<id>@<groupPath>`)
    expect(items.map((el) => el.getAttribute("data-tree-key"))).toEqual([
      "b:Family",
      "p:1@Family",
      "b:Family/Kids",
      "p:2@Family|Kids",
    ]);
    // every item is a treeitem that owns its keys
    for (const el of items) {
      expect(el.getAttribute("role")).toBe("treeitem");
      expect(el.hasAttribute("data-owns-keys")).toBe(true);
    }
    // roving tabindex: exactly one tabbable, seeded on the first item
    const tabbable = items.filter((el) => el.getAttribute("tabindex") === "0");
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0].getAttribute("data-tree-key")).toBe("b:Family");
  });

  it("exposes aria-expanded on branches and aria-selected on the selected row", () => {
    const { container } = renderTree();
    const fam = container.querySelector<HTMLElement>('[data-tree-key="b:Family"]')!;
    const alice = container.querySelector<HTMLElement>('[data-tree-key="p:1@Family"]')!;
    const bob = container.querySelector<HTMLElement>('[data-tree-key="p:2@Family|Kids"]')!;
    expect(fam.getAttribute("aria-expanded")).toBe("true"); // open by default
    expect(alice.getAttribute("aria-selected")).toBe("true"); // selectedId=1
    expect(bob.getAttribute("aria-selected")).toBe("false");
  });

  // #375 (v23.3) — the flat windowed DOM has no nested wrappers, so the
  // APG hierarchy rides on aria-level/setsize/posinset and the wrappers
  // are presentational (role=none puts the treeitems under the tree)
  it("states the APG hierarchy — aria-level/setsize/posinset, role=none wrappers", () => {
    const { container } = renderTree();
    const at = (key: string) =>
      container.querySelector<HTMLElement>(`[data-tree-key="${key}"]`)!;
    const aria = (el: HTMLElement, name: string) =>
      el.getAttribute(name);
    // root has one visible child: Family
    expect(aria(at("b:Family"), "aria-level")).toBe("1");
    expect(aria(at("b:Family"), "aria-setsize")).toBe("1");
    expect(aria(at("b:Family"), "aria-posinset")).toBe("1");
    // Family's visible children: Alice (person) + Kids (branch)
    expect(aria(at("p:1@Family"), "aria-level")).toBe("1");
    expect(aria(at("p:1@Family"), "aria-setsize")).toBe("2");
    expect(aria(at("p:1@Family"), "aria-posinset")).toBe("1");
    expect(aria(at("b:Family/Kids"), "aria-level")).toBe("2");
    expect(aria(at("b:Family/Kids"), "aria-setsize")).toBe("2");
    expect(aria(at("b:Family/Kids"), "aria-posinset")).toBe("2");
    // Kids' only visible child: Bob
    expect(aria(at("p:2@Family|Kids"), "aria-level")).toBe("2");
    expect(aria(at("p:2@Family|Kids"), "aria-setsize")).toBe("1");
    expect(aria(at("p:2@Family|Kids"), "aria-posinset")).toBe("1");
    // the wrappers are presentational
    expect(container.querySelector(".tree-spacer")?.getAttribute("role")).toBe("none");
    expect(container.querySelector(".tree-window")?.getAttribute("role")).toBe("none");
  });

  it("Enter on a focused branch toggles it; ArrowDown moves focus to the next item", () => {
    const { container } = renderTree();
    const fam = container.querySelector<HTMLElement>('[data-tree-key="b:Family"]')!;
    // ArrowDown from the branch lands on its first person row
    fam.focus();
    fireEvent.keyDown(fam, { key: "ArrowDown" });
    expect((document.activeElement as HTMLElement).getAttribute("data-tree-key")).toBe(
      "p:1@Family"
    );
    // Enter collapses the branch (aria-expanded flips)
    fam.focus();
    fireEvent.keyDown(fam, { key: "Enter" });
    expect(fam.getAttribute("aria-expanded")).toBe("false");
    // #365: the flatten hides a collapsed branch's rows — ArrowDown has
    // no next VISIBLE row (Family is the only top-level branch) and stays
    // put (APG: the arrows move among the visible items)
    fam.focus();
    fireEvent.keyDown(fam, { key: "ArrowDown" });
    expect((document.activeElement as HTMLElement).getAttribute("data-tree-key")).toBe(
      "b:Family"
    );
  });
});

// #371 (gui-design v23.0 rule 31): windowed rows keep their DOM identity
// across window slides — branch rows carry a React key exactly like the
// person rows. An unkeyed branch row is reconciled by array index, so
// EVERY window slide remounts it: when the focused row is a branch, the
// focused node is destroyed and WebKit drops focus to <body> WITHOUT a
// focusout event — the window-then-focus pending ref is already spent and
// the walk dies off-window (C78). The window below slides with a 160px
// scroll (the row at the anchor moves, the focused branch stays inside).
describe("PersonTree windowed rows (#371)", () => {
  // 12 branches × (branch + 2 persons + sub-branch + 1 person) = 60 rows —
  // above the TREE_MOUNT_INITIAL floor of 40, so only a subset mounts and
  // a scroll slides the window. Row layout (estimated heights: branch 23,
  // person 28): each 5-row block is 130px; G2 starts at row 10 = 260px.
  const bigTree: TreeNode = {
    name: "",
    personIds: [],
    children: Array.from({ length: 12 }, (_, g) => ({
      name: `G${g}`,
      personIds: [g * 10 + 1, g * 10 + 2],
      children: [{ name: "S", personIds: [g * 10 + 3], children: [] }],
    })),
  };
  const bigPersons = bigTree.children.flatMap((_, g) => [
    person(g * 10 + 1, `A${g}`, [`G${g}`]),
    person(g * 10 + 2, `B${g}`, [`G${g}`]),
    person(g * 10 + 3, `C${g}`, [`G${g}|S`]),
  ]);

  function BigTreeHarness() {
    const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
    return (
      <PersonTree
        tree={bigTree}
        persons={bigPersons}
        selectedId={null}
        filter=""
        onFilter={() => {}}
        faceFilter="all"
        onFaceFilterChange={() => {}}
        collapsed={collapsed}
        onSetCollapsed={setCollapsed}
        onSelect={() => {}}
        selectedIds={new Set()}
        onRename={() => {}}
        onRemovePersons={() => {}}
        onRenameGroup={() => {}}
        onDeleteGroup={() => {}}
        onMovePersons={() => {}}
        onAddGroup={() => {}}
        onOpenMerge={() => {}}
        onMergeInto={() => {}}
        primaryRot={new Map()}
      />
    );
  }

  it("a focused branch row survives a window slide as the SAME node", () => {
    const { container } = render(<BigTreeHarness />);
    const scroll = container.querySelector<HTMLElement>(".tree-scroll")!;
    const win = container.querySelector<HTMLElement>(".tree-window")!;
    // boot window: the 40-row floor — G2 (row 10) is mounted
    const g2 = win.querySelector<HTMLElement>('[data-tree-key="b:G2"]')!;
    expect(g2).not.toBeNull();
    expect(win.firstElementChild?.getAttribute("data-tree-key")).toBe("b:G0");
    g2.focus();
    // slide: 160px anchors row 6 → the window start moves (0 → 1) while G2
    // stays mounted
    scroll.scrollTop = 160;
    fireEvent.scroll(scroll);
    // the window actually slid — otherwise this check would be vacuous
    expect(win.firstElementChild?.getAttribute("data-tree-key")).not.toBe("b:G0");
    // identity: the slide MOVED the row, it did not remount it
    const g2After = win.querySelector<HTMLElement>('[data-tree-key="b:G2"]')!;
    expect(g2After).toBe(g2);
    // focus stayed on the row — the #371 failure mode: an unkeyed branch
    // row remounts and WebKit drops focus to <body> without a focusout
    expect(document.activeElement).toBe(g2);
  });

  it("keeps exactly one row per membership when a model change drops one (C48)", () => {
    // a multi-group person (#156) renders under EVERY path — before #372
    // the bare row key `p:9` repeated in the windowed array, and React's
    // key-map reconciliation over duplicate keys left the removed row
    // mounted (C48's rename-merge counted two rows). Since v23.3 the row
    // key IS membership-unique (`p:9@G10` / `p:9@ClashC48`).
    function TwoGroups() {
      const [both, setBoth] = useState(true);
      const tree: TreeNode = {
        name: "",
        personIds: [],
        children: both
          ? [
              { name: "G10", personIds: [9], children: [] },
              { name: "ClashC48", personIds: [9], children: [] },
            ]
          : [{ name: "ClashC48", personIds: [9], children: [] }],
      };
      const persons = [
        person(9, "Nine", both ? ["G10", "ClashC48"] : ["ClashC48"]),
      ];
      return (
        <>
          <button data-testid="shrink" onClick={() => setBoth(false)} />
          <PersonTree
            tree={tree}
            persons={persons}
            selectedId={null}
            filter=""
            onFilter={() => {}}
            faceFilter="all"
            onFaceFilterChange={() => {}}
            collapsed={new Set()}
            onSetCollapsed={() => {}}
            onSelect={() => {}}
            selectedIds={new Set()}
            onRename={() => {}}
            onRemovePersons={() => {}}
            onRenameGroup={() => {}}
            onDeleteGroup={() => {}}
            onMovePersons={() => {}}
            onAddGroup={() => {}}
            onOpenMerge={() => {}}
            onMergeInto={() => {}}
            primaryRot={new Map()}
          />
        </>
      );
    }
    const { container } = render(<TwoGroups />);
    const rows = () =>
      container.querySelectorAll('.tree-person[data-person-id="9"]');
    // both memberships render — one row per path
    expect(rows()).toHaveLength(2);
    // the model drops one membership (the rename merge) — the row goes
    fireEvent.click(container.querySelector('[data-testid="shrink"]')!);
    expect(rows()).toHaveLength(1);
    expect(
      rows()[0].getAttribute("data-group-path")
    ).toBe("ClashC48");
  });

  // #372 (v23.3) — the membership-unique identity end to end: the roving
  // walk anchors on the FOCUSED membership (the bare `p:9` anchored on the
  // first occurrence — ArrowUp from the second membership skipped the row
  // directly above) and the focus target resolves unambiguously in the DOM
  it("walks a multi-group person's memberships independently (#372)", () => {
    function TwoGroups() {
      const tree: TreeNode = {
        name: "",
        personIds: [],
        children: [
          { name: "GA", personIds: [9], children: [] },
          { name: "GB", personIds: [9], children: [] },
        ],
      };
      const persons = [person(9, "Nine", ["GA", "GB"])];
      return (
        <PersonTree
          tree={tree}
          persons={persons}
          selectedId={null}
          filter=""
          onFilter={() => {}}
          faceFilter="all"
          onFaceFilterChange={() => {}}
          collapsed={new Set()}
          onSetCollapsed={() => {}}
          onSelect={() => {}}
          selectedIds={new Set()}
          onRename={() => {}}
          onRemovePersons={() => {}}
          onRenameGroup={() => {}}
          onDeleteGroup={() => {}}
          onMovePersons={() => {}}
          onAddGroup={() => {}}
          onOpenMerge={() => {}}
          onMergeInto={() => {}}
          primaryRot={new Map()}
        />
      );
    }
    const { container } = render(<TwoGroups />);
    const win = container.querySelector<HTMLElement>(".tree-window")!;
    // display order: b:GA, p:9@GA, b:GB, p:9@GB — unique keys
    expect(
      treeItems(container).map((el) => el.getAttribute("data-tree-key"))
    ).toEqual(["b:GA", "p:9@GA", "b:GB", "p:9@GB"]);
    // focus the SECOND membership, ArrowUp → the row directly above
    // (b:GB), NOT the first occurrence of p:9
    const eve2 = win.querySelector<HTMLElement>('[data-tree-key="p:9@GB"]')!;
    eve2.focus();
    fireEvent.keyDown(eve2, { key: "ArrowUp" });
    expect(document.activeElement?.getAttribute("data-tree-key")).toBe("b:GB");
    // ArrowDown from b:GB → THAT membership (p:9@GB), not the first
    const gb = win.querySelector<HTMLElement>('[data-tree-key="b:GB"]')!;
    gb.focus();
    fireEvent.keyDown(gb, { key: "ArrowDown" });
    expect(document.activeElement?.getAttribute("data-tree-key")).toBe("p:9@GB");
    // the roving tabindex: exactly one row tabbable, on the FOCUSED row
    const tabbable = treeItems(container).filter(
      (el) => el.getAttribute("tabindex") === "0"
    );
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0].getAttribute("data-tree-key")).toBe("p:9@GB");
  });
});

// ------------------------------------------------------------------- RollsPane

describe("RollsPane APG tree (#255)", () => {
  const images = [
    image(1, "/a/photo1.jpg"),
    image(2, "/a/sub/photo2.jpg"),
    image(3, "/b/photo3.jpg"),
  ];
  const faces = [face(1, 1), face(2, 2), face(3, 3)];

  const renderRolls = (
    onSelect: (path: string) => void,
    openSet: Set<string> = new Set()
  ) =>
    render(
      <RollsPane
        images={images}
        faces={faces}
        root="/"
        onRootChange={() => {}}
        onOpenImage={() => {}}
        selected=""
        onSelect={onSelect}
        // #265: the open state is session state owned by App
        openSet={openSet}
        onToggle={() => {}}
        onImportDir={() => {}}
        onReimport={() => {}}
        recursiveSet={new Set()}
        onToggleRecursive={() => {}}
        onBranchMenu={() => {}}
      />
    );

  it("declares the tree, treeitem headers and exactly one tabbable header", () => {
    const { container } = renderRolls(() => {});
    expect(container.querySelector('[role="tree"]')).not.toBeNull();

    const headers = rollHeaders(container);
    // collapsed by default: only the two top-level branches render
    expect(headers.map((el) => el.getAttribute("data-path"))).toEqual(["/a", "/b"]);
    for (const el of headers) {
      expect(el.getAttribute("role")).toBe("treeitem");
      expect(el.hasAttribute("data-owns-keys")).toBe(true);
      expect(el.getAttribute("aria-expanded")).toBe("false");
    }
    const tabbable = headers.filter((el) => el.getAttribute("tabindex") === "0");
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0].getAttribute("data-path")).toBe("/a");
  });

  it("Enter on a focused header selects it; ArrowDown moves focus to the next header", () => {
    const onSelect = vi.fn();
    const { container } = renderRolls(onSelect);
    const a = container.querySelector<HTMLElement>('[data-path="/a"]')!;
    a.focus();
    fireEvent.keyDown(a, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("/a");
    // ArrowDown from /a lands on /b
    a.focus();
    fireEvent.keyDown(a, { key: "ArrowDown" });
    expect((document.activeElement as HTMLElement).getAttribute("data-path")).toBe("/b");
  });
});
