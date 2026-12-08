// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #261 (gui-design 6.1) / #389 (gui-design v26.0, §3) — the left-pane
// top bar re-org: the header is three rows — row 1 the person filter
// (search) input filling the row's width with a Clear (✕) button at its
// right end; row 2 the TREE-LOCAL status filter seg (All/New/Accepted/
// Rejected — it prunes the tree only, §4.10); row 3 the ⌃/⌄ roll
// controls and the *Merge Similar* button. The old *Review — N pending*
// button is gone (the top bar's status totals, §4.41, show the pending
// count). Clearing the filter is available as the ✕ button *and* as a
// *Clear* entry in the input's context menu.
// Run: npm test (vitest run; jsdom pragma — a mounted component)
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

// no vitest globals here — unmount between tests explicitly
afterEach(cleanup);
import PersonTree from "./PersonTree";
import type { Person } from "../api";
import type { FaceFilter } from "../viewFilters";
import type { TreeNode } from "../treeIndex";

// jsdom does not implement scrollIntoView — stub it for the whole suite.
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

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

const tree: TreeNode = { name: "", personIds: [1], children: [] };
const emptyTree: TreeNode = { name: "", personIds: [], children: [] };

const renderTree = (
  filter = "",
  onFilter: (v: string) => void = vi.fn(),
  faceFilter: FaceFilter = "all",
  onFaceFilterChange: (f: FaceFilter) => void = vi.fn(),
  persons: Person[] = [person(1, "Alice")],
  treeArg: TreeNode = tree,
) =>
  render(
    <PersonTree
      tree={treeArg}
      persons={persons}
      selectedId={1}
      filter={filter}
      onFilter={onFilter}
      faceFilter={faceFilter}
      onFaceFilterChange={onFaceFilterChange}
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

describe("left-pane top bar (#261, gui-design 6.0; #389 three rows)", () => {
  it("renders three rows: search + ✕, the status filter seg, roll controls + Merge", () => {
    renderTree();
    const tools = document.querySelector(".tree-tools")!;
    const rows = Array.from(tools.children) as HTMLElement[];
    expect(rows.map((r) => r.className)).toEqual([
      "tree-filter-row",
      "tree-status-row",
      "tree-actions-row",
    ]);
    const row1 = Array.from(rows[0].children) as HTMLElement[];
    const row3 = Array.from(rows[2].children) as HTMLElement[];
    expect(row1.map((k) => k.tagName)).toEqual(["INPUT", "BUTTON"]);
    expect((row1[0] as HTMLInputElement).placeholder).toBe("search persons…");
    expect(row1[1].textContent).toBe("✕");
    // v12.7 (#286): the merge button is icon-only (⧉) — the wording
    // lives in the tooltip
    expect(row3.map((k) => k.textContent)).toEqual(["⌃", "⌄", "⧉"]);
  });

  it("#389: the status filter seg renders All/New/Accepted/Rejected with the active state", () => {
    const onFaceFilterChange = vi.fn();
    renderTree("", vi.fn(), "provisional", onFaceFilterChange);
    const seg = document.querySelector(".tree-seg")!;
    const buttons = Array.from(seg.querySelectorAll("button")) as HTMLButtonElement[];
    expect(buttons.map((b) => b.textContent)).toEqual(["All", "New", "Accepted", "Rejected"]);
    expect(buttons.map((b) => b.className)).toEqual(["", "active", "", ""]);
    fireEvent.click(buttons[3]);
    expect(onFaceFilterChange).toHaveBeenCalledWith("rejected");
  });

  it("#389: the filter's empty state — a short dim line when the filter matches nobody", () => {
    renderTree("", vi.fn(), "provisional", vi.fn(), [], emptyTree);
    expect(screen.getByText("no persons match this filter")).toBeTruthy();
  });

  it("#389: no empty line under All (the tree's other empty states are untouched)", () => {
    renderTree("", vi.fn(), "all", vi.fn(), [], emptyTree);
    expect(screen.queryByText("no persons match this filter")).toBeNull();
  });

  it("no longer renders the *Review — N pending* button", () => {
    renderTree();
    expect(screen.queryByText(/Review — /)).toBeNull();
  });

  it("the ✕ is disabled while the filter is empty", () => {
    renderTree("");
    const clear = screen.getByTitle("Clear the search filter") as HTMLButtonElement;
    expect(clear.disabled).toBe(true);
  });

  it("the ✕ clears a non-empty filter", () => {
    const onFilter = vi.fn();
    renderTree("al", onFilter);
    const clear = screen.getByTitle("Clear the search filter") as HTMLButtonElement;
    expect(clear.disabled).toBe(false);
    fireEvent.click(clear);
    expect(onFilter).toHaveBeenCalledWith("");
  });

  it("the filter input's context menu offers *Clear* (disabled when empty)", () => {
    // empty filter → Clear entry is disabled
    renderTree("");
    fireEvent.contextMenu(screen.getByPlaceholderText("search persons…"));
    const clear = screen.getByText("Clear") as HTMLButtonElement;
    expect(clear.disabled).toBe(true);
  });

  it("context-menu *Clear* clears a non-empty filter", () => {
    const onFilter = vi.fn();
    renderTree("al", onFilter);
    fireEvent.contextMenu(screen.getByPlaceholderText("search persons…"));
    const clear = screen.getByText("Clear") as HTMLButtonElement;
    expect(clear.disabled).toBe(false);
    fireEvent.click(clear);
    expect(onFilter).toHaveBeenCalledWith("");
  });

  it("the ⌃ roll-up button stays disabled while a filter is active", () => {
    renderTree("al");
    const rollUp = document.querySelector(".tree-actions-row")!.children[0] as HTMLButtonElement;
    expect(rollUp.disabled).toBe(true);
  });
});
