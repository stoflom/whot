// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #462 (gui-design 32.0, §3) — the branch context menus in the
// left-pane person tree: a real group branch keeps its Group section
// (rename/move + delete group, §4.16) and gains the person menu's
// multi-scope actions over EVERY person in the subtree; the status
// seats (New/Accepted/Rejected) open the same Persons section only —
// a seat is not a group (§4.35); the Deleted seat (§4.60) opens it
// too (#494: its bulk section carries only the Hard delete entry) and
// the virtual Unknown/Ungrouped fallback branches stay menu-free. The
// bulk entries mirror the person menu's gates: the deleted gate
// (soft-deleted only) and §4.62's coarse rematch gate; a reject-bin
// person keeps every entry, including Remove (gui-design 32.13).
// Run: npm test (vitest run; jsdom pragma — a mounted component)
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";

// no vitest globals here — unmount between tests explicitly
afterEach(cleanup);
import PersonTree from "./PersonTree";
import type { Person } from "../api";
import type { FaceFilter } from "../viewFilters";
import { buildTree } from "../treeIndex";

// jsdom does not implement scrollIntoView — stub it for the whole suite.
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

const person = (
  id: number,
  name: string,
  groups: string[] = [],
  over: Partial<Person> = {}
): Person => ({
  id,
  name,
  state: "created",
  note: null,
  primary_face_id: null,
  primary_pinned: 0,
  created_at: "2026-01-01T00:00:00Z",
  groups,
  counts: { total: 1, provisional: 0, confirmed: 1, rejected: 0 },
  ...over,
});

const renderTree = (persons: Person[], over: Record<string, unknown> = {}) =>
  render(
    <PersonTree
      tree={buildTree(persons)}
      persons={persons}
      selectedId={null}
      filter=""
      onFilter={() => {}}
      faceFilter={"all" as FaceFilter}
      onFaceFilterChange={() => {}}
      collapsed={new Set()}
      onSetCollapsed={() => {}}
      onSelect={() => {}}
      selectedIds={new Set()}
      onRename={() => {}}
      onRemovePersons={() => {}}
      onHardDeletePersons={() => {}}
      onRenameGroup={() => {}}
      onDeleteGroup={() => {}}
      onMovePersons={() => {}}
      onAddGroup={() => {}}
      onOpenMerge={() => {}}
      onMergeInto={() => {}}
      onRenameSelection={() => {}}
      primaryRot={new Map()}
      {...over}
    />
  );

/** right-click the branch row with the given group path */
const rightClickBranch = (groupPath: string) => {
  const row = document.querySelector(`.tree-node[data-group-path="${groupPath}"]`);
  if (!row) throw new Error(`no branch row for '${groupPath}'`);
  fireEvent.contextMenu(row);
};

/** the open menu's group titles and item labels */
const menuItems = () => {
  const menu = document.querySelector(".ctx-menu");
  if (!menu) return null;
  return {
    titles: Array.from(menu.querySelectorAll(".ctx-title")).map((t) => t.textContent),
    items: Array.from(menu.querySelectorAll(".ctx-item")).map((b) => ({
      label: (b as HTMLButtonElement).textContent ?? "",
      disabled: (b as HTMLButtonElement).disabled,
    })),
  };
};
const item = (items: { label: string; disabled: boolean }[], label: string) => {
  const it = items.find((x) => x.label === label);
  if (!it) throw new Error(`no menu item '${label}' — have: ${items.map((x) => x.label).join(" | ")}`);
  return it;
};

describe("branch context menus (#462, gui-design 32.0)", () => {
  it("a real branch keeps the Group section and gains the subtree bulk actions", () => {
    renderTree([
      person(1, "Alice", ["Work"], { counts: { total: 2, provisional: 1, confirmed: 1, rejected: 0 } }),
      person(2, "Bob", ["Work"]),
    ]);
    rightClickBranch("Work");
    const m = menuItems()!;
    expect(m.titles).toEqual(["Group", "Persons"]);
    expect(m.items.map((x) => x.label)).toEqual([
      "Rename/move group…",
      "Delete group",
      "Rematch 2 persons onto known persons",
      "Move 2 persons to group…",
      "Add group to 2 persons…",
      "Merge 2 persons into…",
      "Rename 2 persons to…",
      "Remove all persons in this branch (2)",
    ]);
    // §4.62 coarse gate: Alice holds a pending face → offered
    expect(item(m.items, "Rematch 2 persons onto known persons").disabled).toBe(false);
    expect(item(m.items, "Remove all persons in this branch (2)").disabled).toBe(false);
  });

  it("the bulk labels count the subtree — singular for one person", () => {
    renderTree([person(1, "Alice", ["Work"], { counts: { total: 1, provisional: 1, confirmed: 0, rejected: 0 } })]);
    rightClickBranch("Work");
    const m = menuItems()!;
    expect(item(m.items, "Rematch 1 person onto known persons").disabled).toBe(false);
    expect(item(m.items, "Move 1 person to group…")).toBeTruthy();
    expect(item(m.items, "Add group to 1 person…")).toBeTruthy();
    expect(item(m.items, "Merge 1 person into…")).toBeTruthy();
    expect(item(m.items, "Rename 1 person to…")).toBeTruthy();
    expect(item(m.items, "Remove all persons in this branch (1)").disabled).toBe(false);
  });

  it("a status seat (New) opens the Persons section only — no Group section", () => {
    renderTree([
      person(1, "Unknown1", ["New"], { counts: { total: 3, provisional: 3, confirmed: 0, rejected: 0 } }),
    ]);
    rightClickBranch("New");
    const m = menuItems()!;
    expect(m.titles).toEqual(["Persons"]);
    expect(m.items.map((x) => x.label)).toEqual([
      "Rematch 1 person onto known persons",
      "Move 1 person to group…",
      "Add group to 1 person…",
      "Merge 1 person into…",
      "Rename 1 person to…",
      "Remove all persons in this branch (1)",
    ]);
    expect(item(m.items, "Rematch 1 person onto known persons").disabled).toBe(false);
  });

  it("#494: the Deleted seat opens a Persons-only menu with Hard delete", () => {
    renderTree([person(1, "Alice", ["Work"], { state: "deleted" })]);
    rightClickBranch("Deleted");
    const m = menuItems()!;
    expect(m.titles).toEqual(["Persons"]);
    expect(item(m.items, "Hard delete deleted person in this branch").disabled).toBe(false);
  });

  it("the virtual Unknown fallback branch stays menu-free", () => {
    renderTree([person(1, "Unknown7", [])]);
    rightClickBranch("Unknown");
    expect(menuItems()).toBeNull();
  });

  it("32.13: a reject-bin person in the subtree keeps every bulk entry", () => {
    renderTree([
      person(1, "Alice", ["Work"]),
      person(2, "Rejected2", ["Work"], { counts: { total: 1, provisional: 0, confirmed: 0, rejected: 1 } }),
    ]);
    rightClickBranch("Work");
    const m = menuItems()!;
    expect(item(m.items, "Move 2 persons to group…").disabled).toBe(false);
    expect(item(m.items, "Add group to 2 persons…").disabled).toBe(false);
    expect(item(m.items, "Merge 2 persons into…").disabled).toBe(false);
    expect(item(m.items, "Rename 2 persons to…").disabled).toBe(false);
    // a bin is removable (soft-delete) like any other person; its
    // rejected face also keeps rematch offered (§4.62/32.13)
    expect(item(m.items, "Remove all persons in this branch (2)").disabled).toBe(false);
    expect(item(m.items, "Rematch 2 persons onto known persons").disabled).toBe(false);
    // the Group section is untouched by the person gate
    expect(item(m.items, "Delete group").disabled).toBe(false);
  });

  // (soft-deleted persons render only under the menu-free Deleted
  // seat, so a real branch's subtree never contains one — the
  // deleted gate is pinned by the person-row tests below instead)

  it("§4.62: rematch greys out when nobody in the subtree holds a pending face", () => {
    renderTree([person(1, "Alice", ["Work"], { counts: { total: 2, provisional: 0, confirmed: 2, rejected: 0 } })]);
    rightClickBranch("Work");
    const m = menuItems()!;
    expect(item(m.items, "Rematch 1 person onto known persons").disabled).toBe(true);
    expect(item(m.items, "Move 1 person to group…").disabled).toBe(false);
  });

  it("the subtree count dedupes a multi-group person's placements (#156)", () => {
    // Alice sits in 'Trip' directly AND under the 'Trip|Ski' sub-branch
    renderTree([
      person(1, "Alice", ["Trip", "Trip|Ski"], { counts: { total: 1, provisional: 1, confirmed: 0, rejected: 0 } }),
    ]);
    rightClickBranch("Trip");
    const m = menuItems()!;
    expect(item(m.items, "Remove all persons in this branch (1)").disabled).toBe(false);
    expect(item(m.items, "Move 1 person to group…")).toBeTruthy();
  });

  it("the branch-scope Move opens the move dialog for the whole subtree", () => {
    renderTree([
      person(1, "Alice", ["Work"]),
      person(2, "Bob", ["Work"]),
    ]);
    rightClickBranch("Work");
    fireEvent.click(
      Array.from(document.querySelectorAll(".ctx-item")).find(
        (b) => b.textContent === "Move 2 persons to group…"
      )! as HTMLButtonElement
    );
    // the shared GroupDialog — titled with the subtree's size
    expect(document.querySelector(".dialog h3")?.textContent).toBe("Move 2 persons to a group");
  });

  it("no Rename N persons… entry without the rename-merge callback", () => {
    renderTree([person(1, "Alice", ["Work"])], { onRenameSelection: undefined });
    rightClickBranch("Work");
    const m = menuItems()!;
    expect(m.items.some((x) => /^Rename \d+ persons to…$/.test(x.label))).toBe(false);
  });
});

describe("person-row context menus (#490)", () => {
  const rightClickPerson = (id: number) => {
    const row = document.querySelector(`[data-person-id="${id}"]`);
    if (!row) throw new Error(`no person row ${id}`);
    fireEvent.contextMenu(row);
  };

  it("32.13: a face-holding reject-bin offers every entry, including Remove", () => {
    renderTree([
      person(1, "Alice", ["Work"]),
      person(2, "Rejected2", ["Work"], { counts: { total: 1, provisional: 0, confirmed: 0, rejected: 1 } }),
    ]);
    rightClickPerson(2);
    const m = menuItems()!;
    expect(item(m.items, "Open person").disabled).toBe(false);
    expect(item(m.items, "Rename…").disabled).toBe(false);
    expect(item(m.items, "Move to group…").disabled).toBe(false);
    expect(item(m.items, "Add group…").disabled).toBe(false);
    expect(item(m.items, "Merge into…").disabled).toBe(false);
    // Remove is the same soft-delete as for any other person
    expect(item(m.items, "Remove person").disabled).toBe(false);
    // no provisional faces → pending-select stays off, but the rejected
    // face is re-judgeable, so rematch is offered (§4.62/32.13)
    expect(item(m.items, "Select their pending faces").disabled).toBe(true);
    expect(item(m.items, "Rematch onto known persons").disabled).toBe(false);
  });

  it("a faceless reject-bin: Rename is gated (the assign route needs faces)", () => {
    renderTree([
      person(2, "Rejected9", ["Work"], { counts: { total: 0, provisional: 0, confirmed: 0, rejected: 0 } }),
    ]);
    rightClickPerson(2);
    const m = menuItems()!;
    expect(item(m.items, "Rename…").disabled).toBe(true);
    expect(item(m.items, "Move to group…").disabled).toBe(false);
    // 32.13: even an empty bin is removable (soft-delete)
    expect(item(m.items, "Remove person").disabled).toBe(false);
  });

  it("a soft-deleted person: mutating entries gated, Restore Person undeletes (#563)", () => {
    const onUndeletePersons = vi.fn();
    renderTree(
      [
        person(2, "Ghost", ["Work"], { state: "deleted", counts: { total: 2, provisional: 1, confirmed: 1, rejected: 0 } }),
      ],
      { onUndeletePersons },
    );
    rightClickPerson(2);
    const m = menuItems()!;
    expect(item(m.items, "Open person").disabled).toBe(false);
    expect(item(m.items, "Rename…").disabled).toBe(true);
    expect(item(m.items, "Move to group…").disabled).toBe(true);
    expect(item(m.items, "Add group…").disabled).toBe(true);
    expect(item(m.items, "Merge into…").disabled).toBe(true);
    expect(item(m.items, "Remove person").disabled).toBe(true);
    // #563: Restore Person is the undelete — enabled for an all-deleted scope
    expect(item(m.items, "Restore person").disabled).toBe(false);
    fireEvent.click(
      Array.from(document.querySelectorAll(".ctx-item")).find(
        (b) => (b as HTMLButtonElement).textContent === "Restore person",
      )!,
    );
    expect(onUndeletePersons).toHaveBeenCalledWith([2]);
    // #494: the zombie purge stays offered beside it
    expect(item(m.items, "Hard delete deleted person").disabled).toBe(false);
  });

  it("a live person offers no Hard delete entry", () => {
    renderTree([person(1, "Alice", ["Work"])]);
    rightClickPerson(1);
    const m = menuItems()!;
    expect(m.items.map((x) => x.label)).not.toContain("Hard delete deleted person");
  });

  it("#494/#563: the Deleted seat's menu offers Restore Person (undelete) and Hard delete", () => {
    const onHardDeletePersons = vi.fn();
    const onUndeletePersons = vi.fn();
    renderTree(
      [
        person(1, "Ghost", ["Work"], { state: "deleted", counts: { total: 2, provisional: 1, confirmed: 1, rejected: 0 } }),
        person(2, "Wraith", ["Work"], { state: "deleted", counts: { total: 1, provisional: 0, confirmed: 1, rejected: 0 } }),
        person(3, "Alice", ["Work"]),
      ],
      { onHardDeletePersons, onUndeletePersons },
    );
    rightClickBranch("Deleted");
    const m = menuItems()!;
    expect(m.titles).toEqual(["Persons"]);
    // #563: the bulk Restore undeletes every deleted person in the seat
    expect(item(m.items, "Restore 2 persons").disabled).toBe(false);
    expect(item(m.items, "Hard delete 2 deleted persons in this branch").disabled).toBe(false);
    expect(item(m.items, "Remove all persons in this branch (2)").disabled).toBe(true);
    fireEvent.click(
      Array.from(document.querySelectorAll(".ctx-item")).find(
        (b) => (b as HTMLButtonElement).textContent === "Restore 2 persons",
      )!,
    );
    expect(onUndeletePersons).toHaveBeenCalledWith([1, 2]);
    // the click closed the menu — reopen it for the Hard delete click
    rightClickBranch("Deleted");
    fireEvent.click(
      Array.from(document.querySelectorAll(".ctx-item")).find(
        (b) => (b as HTMLButtonElement).textContent === "Hard delete 2 deleted persons in this branch",
      )!,
    );
    expect(onHardDeletePersons).toHaveBeenCalledWith([1, 2]);
  });
});
