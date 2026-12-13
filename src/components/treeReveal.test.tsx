// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #448 — reveal-on-anchor in the person tree. The anchor (`selectedId`) is
// the model state the centre grid and the right pane follow; when it changes
// from OUTSIDE the tree (a card click, Review ‹ › stepping, a review advance)
// the anchored person's row must become visible: a collapsed branch is visible
// in principle, so the branches hiding the row are expanded first, then the row
// is windowed and scrolled into view — and DOM focus is NOT taken (the grid
// keeps its keyboard state). This pins the DOM-level wiring; the full App is
// Tauri-dependent and not mounted in tests.
// Run: npm test (vitest run; jsdom pragma — a mounted component with
// scroll-into-view needs a DOM).
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import PersonTree from "./PersonTree";
import type { Person } from "../api";
import type { FaceFilter } from "../viewFilters";
import type { TreeNode } from "../treeIndex";

// jsdom does not implement scrollIntoView — stub it for the whole suite and
// count the calls: the reveal is exactly one scroll per anchor change.
let scrolls: { el: Element; opts: ScrollIntoViewOptions | undefined }[] = [];
beforeEach(() => {
  scrolls = [];
  Element.prototype.scrollIntoView = vi.fn(function (
    this: Element,
    opts?: ScrollIntoViewOptions
  ) {
    scrolls.push({ el: this, opts });
  });
});
afterEach(cleanup);

const person = (id: number, name: string, groups: string[] = []): Person => ({
  id,
  name,
  state: "created",
  note: null,
  primary_face_id: null,
  primary_pinned: 0,
  created_at: "2026-01-01T00:00:00Z",
  groups,
  counts: { total: 1, provisional: 1, confirmed: 0, rejected: 0 },
});

// Family ▸ Kids — Bob sits two levels down, so a collapsed Family hides him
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

const rowKey = (id: number, groupPath: string) => `p:${id}@${groupPath}`;

interface HarnessProps {
  collapsed?: Set<string>;
  selected?: number | null;
  filter?: string;
}

// (rule 50): the collapsed set is owned by the PARENT — the harness plays it
function Harness({ collapsed = new Set(), selected = 1, filter = "" }: HarnessProps) {
  const [coll, setColl] = useState<Set<string>>(collapsed);
  const [sel, setSel] = useState<number | null>(selected);
  const [selIds, setSelIds] = useState<Set<number>>(new Set());
  return (
    <div>
      <button data-testid="anchor-2" onClick={() => setSel(2)} />
      <button data-testid="anchor-1" onClick={() => setSel(1)} />
      {/* a selection extension that does NOT move the anchor */}
      <button data-testid="extend" onClick={() => setSelIds(new Set([1, 2]))} />
      <PersonTree
        tree={tree}
        persons={persons}
        selectedId={sel}
        filter={filter}
        onFilter={() => {}}
        faceFilter={"all" as FaceFilter}
        onFaceFilterChange={() => {}}
        collapsed={coll}
        onSetCollapsed={setColl}
        onSelect={() => {}}
        selectedIds={selIds}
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
    </div>
  );
}

const keys = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>("[data-tree-key]")).map((el) =>
    el.getAttribute("data-tree-key")
  );

describe("PersonTree reveal-on-anchor (#448)", () => {
  it("does not reveal on the first paint — the tree boots at its saved place", () => {
    // Alice is visible (Kids collapsed, not Family); the anchor is already on
    // her at mount, so nothing may scroll
    const { container } = render(<Harness collapsed={new Set(["Family/Kids"])} selected={1} />);
    expect(scrolls).toHaveLength(0);
    expect(keys(container)).toContain(rowKey(1, "Family"));
  });

  it("an anchor change expands the collapsed branch hiding the row, then scrolls it", () => {
    const { container, getByTestId } = render(
      <Harness collapsed={new Set(["Family"])} selected={1} />
    );
    // Bob is hidden while Family is collapsed
    expect(keys(container)).not.toContain(rowKey(2, "Family|Kids"));

    fireEvent.click(getByTestId("anchor-2"));

    // the branch opened (rule 50: App owns the set, the pane asked)
    expect(keys(container)).toContain(rowKey(2, "Family|Kids"));
    // and the row was scrolled into view — top-aligned is not required, the
    // nearest edge is enough for a tree row
    expect(scrolls).toHaveLength(1);
    expect(scrolls[0].el.getAttribute("data-tree-key")).toBe(rowKey(2, "Family|Kids"));
    expect(scrolls[0].opts).toMatchObject({ block: "nearest" });
  });

  it("the reveal takes NO DOM focus — the grid keeps its keyboard state", () => {
    const { getByTestId } = render(
      <Harness collapsed={new Set(["Family"])} selected={1} />
    );
    fireEvent.click(getByTestId("anchor-2"));
    const row = document.querySelector<HTMLElement>(
      `[data-tree-key="${rowKey(2, "Family|Kids")}"]`
    )!;
    expect(document.activeElement).not.toBe(row);
  });

  it("a selection extension that does not move the anchor never scrolls", () => {
    const { getByTestId } = render(<Harness selected={1} />);
    fireEvent.click(getByTestId("extend"));
    expect(scrolls).toHaveLength(0);
  });

  it("moving the anchor back reveals it again", () => {
    const { getByTestId } = render(
      <Harness collapsed={new Set(["Family"])} selected={2} />
    );
    fireEvent.click(getByTestId("anchor-1"));
    expect(scrolls).toHaveLength(1);
    expect(scrolls[0].el.getAttribute("data-tree-key")).toBe(rowKey(1, "Family"));
  });

  it("an anchor with no visible row is an informed no-op, never an error", () => {
    // the filter hides Bob — collapse is irrelevant under a filter (the
    // flatten expands everything), so there is simply no row to reveal
    const { container, getByTestId } = render(
      <Harness collapsed={new Set()} selected={1} filter="alice" />
    );
    expect(keys(container)).not.toContain(rowKey(2, "Family|Kids"));
    fireEvent.click(getByTestId("anchor-2"));
    expect(scrolls).toHaveLength(0);
  });

  it("an already-open branch still scrolls the row into view", () => {
    const { container, getByTestId } = render(<Harness collapsed={new Set()} selected={1} />);
    expect(keys(container)).toContain(rowKey(2, "Family|Kids"));
    fireEvent.click(getByTestId("anchor-2"));
    expect(scrolls).toHaveLength(1);
    expect(scrolls[0].el.getAttribute("data-tree-key")).toBe(rowKey(2, "Family|Kids"));
  });
});