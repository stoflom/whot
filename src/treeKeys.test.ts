// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #333 — the ONE APG roving-tabindex tree-key handler (extracted from
// PersonTree's treeItemKey and RollsPane's branchKey): this pins the
// shared contract at the unit level — Enter/Space activate, Up/Down
// rove, Right/Left expand/collapse (branch only), Left climbs on a
// non-expanded item. The two hosts' end-to-end wiring is covered in
// components/treeKeys.test.tsx. The handler is a pure function over
// the event + a DOM query, so the tests drive it directly.
// #365 (gui-design v23.0): the MODEL-DRIVEN variant walks the flattened
// visible-row list (the windowed tree's DOM only carries the window) and
// reports the target key — window-then-focus is the host's job.
// Run: npm test (vitest run; jsdom pragma — focus).
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modelParentKey, rovingTreeKey, rovingTreeModelKey, type ModelTreeRow } from "./treeKeys";

// jsdom does not implement scrollIntoView — the handler calls it
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

/** a minimal keydown: the handler calls preventDefault */
function ev(key: string, shift = false) {
  const e = {
    key,
    shiftKey: shift,
    defaultPrevented: false,
    preventDefault() {
      e.defaultPrevented = true;
    },
  };
  return e as unknown as React.KeyboardEvent;
}

/** a fake tree host: the selector finds these three items */
function host() {
  const wrap = document.createElement("div");
  for (const id of ["a", "b", "c"]) {
    const el = document.createElement("button");
    el.setAttribute("data-id", id);
    wrap.appendChild(el);
  }
  document.body.appendChild(wrap);
  return wrap;
}

const at = (id: string) =>
  document.querySelector(`[data-id="${id}"]`) as HTMLElement;
const active = () => document.activeElement?.getAttribute("data-id");

const opts = {
  selector: "[data-id]",
  attr: "data-id",
  onActivate: vi.fn(),
  onToggle: vi.fn(),
  isBranch: false,
  expanded: false,
  parentKey: null,
} as const;

describe("rovingTreeKey (#333 — the shared APG tree handler)", () => {
  it("Enter and Space activate (preventDefault)", () => {
    host();
    const activate = vi.fn();
    for (const key of ["Enter", " "]) {
      const e = ev(key);
      rovingTreeKey(e, { ...opts, id: "b", onActivate: activate });
      expect(e.defaultPrevented).toBe(true);
    }
    expect(activate).toHaveBeenCalledTimes(2);
  });

  it("ArrowDown/ArrowUp rove among the items, clamped at the ends", () => {
    host();
    at("b").focus();
    rovingTreeKey(ev("ArrowDown"), { ...opts, id: "b" });
    expect(active()).toBe("c");
    rovingTreeKey(ev("ArrowDown"), { ...opts, id: "c" });
    expect(active()).toBe("c"); // clamped — no next item
    rovingTreeKey(ev("ArrowUp"), { ...opts, id: "c" });
    expect(active()).toBe("b");
    at("a").focus();
    rovingTreeKey(ev("ArrowUp"), { ...opts, id: "a" });
    expect(active()).toBe("a"); // clamped
  });

  it("Right/Left expand and collapse a BRANCH; Left climbs otherwise", () => {
    host();
    const toggle = vi.fn();
    // collapsed branch: Right expands, Left climbs to the parent
    rovingTreeKey(ev("ArrowRight"), { ...opts, id: "b", isBranch: true, expanded: false, onToggle: toggle, parentKey: "a" });
    expect(toggle).toHaveBeenCalledTimes(1);
    rovingTreeKey(ev("ArrowLeft"), { ...opts, id: "b", isBranch: true, expanded: false, onToggle: toggle, parentKey: "a" });
    expect(active()).toBe("a");
    // expanded branch: Right is a no-op, Left collapses
    rovingTreeKey(ev("ArrowRight"), { ...opts, id: "b", isBranch: true, expanded: true, onToggle: toggle, parentKey: "a" });
    expect(toggle).toHaveBeenCalledTimes(1);
    rovingTreeKey(ev("ArrowLeft"), { ...opts, id: "b", isBranch: true, expanded: true, onToggle: toggle, parentKey: "a" });
    expect(toggle).toHaveBeenCalledTimes(2);
    // a row (isBranch: false) never expands/collapses — Left climbs
    at("b").focus();
    rovingTreeKey(ev("ArrowRight"), { ...opts, id: "b", isBranch: false, expanded: false, onToggle: toggle, parentKey: "a" });
    expect(toggle).toHaveBeenCalledTimes(2);
    rovingTreeKey(ev("ArrowLeft"), { ...opts, id: "b", isBranch: false, expanded: false, onToggle: toggle, parentKey: "a" });
    expect(toggle).toHaveBeenCalledTimes(2);
    expect(active()).toBe("a");
  });

  it("Left without a parent key is a no-op", () => {
    host();
    at("b").focus();
    rovingTreeKey(ev("ArrowLeft"), { ...opts, id: "b", isBranch: true, expanded: false, parentKey: null });
    expect(active()).toBe("b");
  });
});

// #365 — the model-driven walk over the flattened visible rows
const mrow = (
  key: string,
  kind: "branch" | "person",
  depth: number,
  extra: Partial<ModelTreeRow> = {}
): ModelTreeRow => ({ key, kind, depth, ...extra });

// a small hierarchy: Friends (branch) > Alice/Bob (persons), Family (branch)
// > Kids (branch) > Cy (person)
const modelRows: ModelTreeRow[] = [
  mrow("b:Friends", "branch", 0, { collapsible: true, collapsed: false }),
  mrow("p:1", "person", 0),
  mrow("p:2", "person", 0),
  mrow("b:Family", "branch", 0, { collapsible: true, collapsed: false }),
  mrow("b:Family/Kids", "branch", 1, { collapsible: true, collapsed: true }),
  mrow("p:3", "person", 1),
];

describe("rovingTreeModelKey (#365 — the model-driven walk)", () => {
  const mopts = {
    rows: modelRows,
    onActivate: vi.fn(),
    onToggle: vi.fn(),
    onFocusKey: vi.fn(),
  };

  beforeEach(() => {
    mopts.onActivate.mockClear();
    mopts.onToggle.mockClear();
    mopts.onFocusKey.mockClear();
  });

  it("ArrowDown/ArrowUp report the neighbouring model row", () => {
    rovingTreeModelKey(ev("ArrowDown"), { ...mopts, id: "b:Friends" });
    expect(mopts.onFocusKey).toHaveBeenCalledWith("p:1");
    rovingTreeModelKey(ev("ArrowUp"), { ...mopts, id: "p:1" });
    expect(mopts.onFocusKey).toHaveBeenCalledWith("b:Friends");
  });

  it("arrows past the ends report null (the host does nothing)", () => {
    rovingTreeModelKey(ev("ArrowUp"), { ...mopts, id: "b:Friends" });
    expect(mopts.onFocusKey).toHaveBeenCalledWith(null);
    rovingTreeModelKey(ev("ArrowDown"), { ...mopts, id: "p:3" });
    expect(mopts.onFocusKey).toHaveBeenCalledWith(null);
  });

  it("Enter/Space activate; an unknown id is a no-op", () => {
    const e = ev("Enter");
    rovingTreeModelKey(e, { ...mopts, id: "p:1" });
    expect(e.defaultPrevented).toBe(true);
    expect(mopts.onActivate).toHaveBeenCalledTimes(1);
    rovingTreeModelKey(ev("ArrowDown"), { ...mopts, id: "nope" });
    expect(mopts.onFocusKey).not.toHaveBeenCalled();
  });

  it("Right expands a collapsed branch; Left collapses an expanded one", () => {
    rovingTreeModelKey(ev("ArrowRight"), { ...mopts, id: "b:Family/Kids" });
    expect(mopts.onToggle).toHaveBeenCalledTimes(1);
    rovingTreeModelKey(ev("ArrowRight"), { ...mopts, id: "b:Friends" });
    expect(mopts.onToggle).toHaveBeenCalledTimes(1); // expanded — no-op
    rovingTreeModelKey(ev("ArrowLeft"), { ...mopts, id: "b:Friends" });
    expect(mopts.onToggle).toHaveBeenCalledTimes(2);
  });

  it("Left climbs to the parent — a person to its branch, a branch one level up", () => {
    // person rows sit AT their branch's depth
    rovingTreeModelKey(ev("ArrowLeft"), { ...mopts, id: "p:3" });
    expect(mopts.onFocusKey).toHaveBeenCalledWith("b:Family/Kids");
    rovingTreeModelKey(ev("ArrowLeft"), { ...mopts, id: "b:Family/Kids" });
    expect(mopts.onFocusKey).toHaveBeenCalledWith("b:Family");
    // an expanded branch collapses instead of climbing
    mopts.onFocusKey.mockClear();
    rovingTreeModelKey(ev("ArrowLeft"), { ...mopts, id: "b:Friends" });
    expect(mopts.onToggle).toHaveBeenCalled();
    expect(mopts.onFocusKey).not.toHaveBeenCalled();
  });
});

// #372 (v23.3) — the membership-unique row key: a multi-group person
// (#156) renders one row under EVERY path (`p:<id>@<groupPath>`), so the
// walk anchors on the FOCUSED membership — the bare `p:<id>` anchored on
// the first occurrence (ArrowUp from the second membership skipped the
// row directly above) and the focus target hit the first placement
const dupRows: ModelTreeRow[] = [
  mrow("b:GA", "branch", 0, { collapsible: true, collapsed: false }),
  mrow("p:9@GA", "person", 0),
  mrow("b:GB", "branch", 0, { collapsible: true, collapsed: false }),
  mrow("p:9@GB", "person", 0),
];

describe("rovingTreeModelKey — multi-group identity (#372)", () => {
  const focus = vi.fn();
  const opts = {
    rows: dupRows,
    onActivate: vi.fn(),
    onToggle: vi.fn(),
    onFocusKey: focus,
  };

  beforeEach(() => focus.mockClear());

  it("ArrowUp from the second membership lands on the row above it", () => {
    rovingTreeModelKey(ev("ArrowUp"), { ...opts, id: "p:9@GB" });
    expect(focus).toHaveBeenCalledWith("b:GB");
  });

  it("ArrowDown from the branch targets THAT membership, not the first", () => {
    rovingTreeModelKey(ev("ArrowDown"), { ...opts, id: "b:GB" });
    expect(focus).toHaveBeenCalledWith("p:9@GB");
  });

  it("the walk still crosses between memberships in display order", () => {
    // p:9@GA → b:GB → p:9@GB: the walk visits every row in order
    rovingTreeModelKey(ev("ArrowDown"), { ...opts, id: "p:9@GA" });
    expect(focus).toHaveBeenCalledWith("b:GB");
    rovingTreeModelKey(ev("ArrowUp"), { ...opts, id: "b:GB" });
    expect(focus).toHaveBeenCalledWith("p:9@GA");
  });
});

describe("modelParentKey (#365)", () => {
  it("finds the enclosing branch by the pre-order last-match rule", () => {
    expect(modelParentKey(modelRows, 1)).toBe("b:Friends"); // Alice → Friends (top-level person)
    expect(modelParentKey(modelRows, 5)).toBe("b:Family/Kids"); // Cy → Kids
    expect(modelParentKey(modelRows, 4)).toBe("b:Family"); // Kids → Family
    expect(modelParentKey(modelRows, 0)).toBe(null); // top level
    expect(modelParentKey(modelRows, 99)).toBe(null); // out of range
  });
});
