// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #333 — the ONE APG roving-tabindex tree-key handler. #255 put the
// pattern on the person tree's rows/branches, the Rolls pane's branch
// headers and the pane dividers; two near-identical implementations
// (PersonTree's treeItemKey, RollsPane's branchKey) risked drifting
// apart — this shared form is exactly both contracts:
//   Enter/Space activate · Up/Down rove focus among the visible items
//   (DOM order == display order) · Right expands a collapsed branch ·
//   Left collapses an expanded one, otherwise climbs to the parent.
// The focused element is found by a CSS selector + attribute pair, so
// each host passes its own (the pane dividers keep their own handler).
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

export interface RovingKeys {
  /** the focused item's own key value (matched against `attr`) */
  id: string;
  /** the CSS selector of the roving items */
  selector: string;
  /** the attribute that carries the key value on each item */
  attr: string;
  /** Enter/Space — the item's activation (a row select, a branch's
      toggle+select, …) */
  onActivate: () => void;
  /** Right on a collapsed branch / Left on an expanded one */
  onToggle: () => void;
  /** the item is a branch node (rows pass false — arrows never
      expand/collapse them) */
  isBranch: boolean;
  /** the branch's current expanded state (rows pass false) */
  expanded: boolean;
  /** Left on a non-expanded item: climb to this key (null = nothing) */
  parentKey: string | null;
}

// #365 (gui-design v23.0, rule 31) — the MODEL-DRIVEN roving walk. The
// person tree is windowed: the DOM only carries the mounted window, so
// arrows can no longer walk the DOM list. This variant walks the
// flattened visible-row list (the model — treeWindow.ts) and reports the
// target key; the host applies window-then-focus (mount the window
// around the target, then scroll + focus it). The DOM-based
// rovingTreeKey above stays for the Rolls pane and the pane dividers.

/** the row fields the model walk needs — treeWindow.ts's TreeRow satisfies it */
export interface ModelTreeRow {
  key: string;
  kind: "branch" | "person";
  /** hierarchy depth (top-level branch = 0) */
  depth: number;
  /** branch rows: has children or persons (shows the arrow, toggles) */
  collapsible?: boolean;
  /** branch rows: effective collapsed state */
  collapsed?: boolean;
}

/** the parent branch key of the row at `idx` — the LAST branch row above
    it at the depth that makes it the parent (a person row sits AT its
    branch's depth; a branch's parent is one level up). Pre-order DFS
    guarantees the last match is the true parent. null = top level. */
export function modelParentKey(
  rows: ReadonlyArray<ModelTreeRow>,
  idx: number
): string | null {
  const row = rows[idx];
  if (!row) return null;
  // a person row sits AT its branch's depth (a top-level person's parent
  // is a depth-0 branch); a branch's parent is one level up — want < 0 is
  // the top level (no parent)
  const want = row.kind === "person" ? row.depth : row.depth - 1;
  if (want < 0) return null;
  for (let i = idx - 1; i >= 0; i--) {
    if (rows[i].kind === "branch" && rows[i].depth === want)
      return rows[i].key;
  }
  return null;
}

export interface RovingModelKeys {
  /** the flattened visible rows (model order == display order) */
  rows: ReadonlyArray<ModelTreeRow>;
  /** the focused row's key */
  id: string;
  /** Enter/Space — the row's activation (a row select, a branch toggle) */
  onActivate: () => void;
  /** Right on a collapsed branch / Left on an expanded one */
  onToggle: () => void;
  /** focus moved to a model row — the host applies window-then-focus
      (null = past the ends: nothing happens) */
  onFocusKey: (key: string | null) => void;
}

export function rovingTreeModelKey(
  e: ReactKeyboardEvent,
  o: RovingModelKeys
): void {
  const idx = o.rows.findIndex((r) => r.key === o.id);
  if (idx < 0) return;
  const row = o.rows[idx];
  const isBranch = row.kind === "branch";
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    o.onActivate();
  } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    o.onFocusKey(o.rows[idx + (e.key === "ArrowDown" ? 1 : -1)]?.key ?? null);
  } else if (e.key === "ArrowRight") {
    e.preventDefault();
    if (isBranch && row.collapsed) o.onToggle();
  } else if (e.key === "ArrowLeft") {
    e.preventDefault();
    if (isBranch && !row.collapsed) o.onToggle();
    else o.onFocusKey(modelParentKey(o.rows, idx));
  }
}

export function rovingTreeKey(e: ReactKeyboardEvent, o: RovingKeys): void {
  const items = () =>
    Array.from(document.querySelectorAll<HTMLElement>(o.selector));
  const focusKey = (k: string | null) => {
    if (k == null) return;
    const el = items().find((h) => h.getAttribute(o.attr) === k);
    if (el) {
      el.focus();
      el.scrollIntoView({ block: "nearest" });
    }
  };
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    o.onActivate();
  } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const list = items();
    const idx = list.findIndex((h) => h.getAttribute(o.attr) === o.id);
    focusKey(
      list[idx + (e.key === "ArrowDown" ? 1 : -1)]?.getAttribute(o.attr) ??
        null
    );
  } else if (e.key === "ArrowRight") {
    e.preventDefault();
    if (o.isBranch && !o.expanded) o.onToggle();
  } else if (e.key === "ArrowLeft") {
    e.preventDefault();
    if (o.isBranch && o.expanded) o.onToggle();
    else focusKey(o.parentKey);
  }
}
