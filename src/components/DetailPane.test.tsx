// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the DetailPane avatar is a real <button> (role/tabIndex/Enter
// like every other comparable control): focusable, keyboard-activatable
// semantics, and inert when the person has no primary face. The avatar
// was the one click-only div left after the repo-wide button conversion.
// Run: npm test (vitest run; jsdom pragma — a mounted component).
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import DetailPane from "./DetailPane";
import type { Person, Refcrop, Snapshot } from "../api";
import type { GroupOp } from "../groupList";

// the face-image loader hits Tauri — the avatar test only needs the
// button semantics, so stub it out
vi.mock("../hooks", () => ({ useFaceImage: () => null }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const PERSON: Person = {
  id: 3,
  name: "A",
  state: "live",
  note: null,
  primary_face_id: 7,
  primary_pinned: 0,
  created_at: "",
  groups: [],
  counts: { total: 1, provisional: 0, confirmed: 1, rejected: 0 },
};

function renderPane(primary_face_id: number | null, onOpenPrimary: () => void) {
  const person: Person = { ...PERSON, primary_face_id };
  return render(
    <DetailPane
      person={person}
      refcrops={[]}
      snapshot={null}
      onOpenPrimary={onOpenPrimary}
      onRemoveRefcrop={() => {}}
    />,
  );
}

describe("DetailPane avatar — a real button (#327)", () => {
  it("is a real <button> (role + focusable) that opens the primary face", () => {
    const onOpenPrimary = vi.fn();
    const { container } = renderPane(7, onOpenPrimary);
    // the accessible name is the glyph content; the affordance hint is
    // the title — find it by class
    const av = container.querySelector(
      ".dp-avatar",
    ) as HTMLButtonElement;
    expect(av).toBeInstanceOf(HTMLButtonElement); // role=button, Enter/Space native
    expect(av.tabIndex).toBe(0); // keyboard-reachable
    expect(av.title).toBe(
      "Open the primary face's full image (focus mode)",
    );
    fireEvent.click(av);
    expect(onOpenPrimary).toHaveBeenCalledWith(7);
  });

  it("is disabled and inert when the person has no primary face", () => {
    const onOpenPrimary = vi.fn();
    const { container } = renderPane(null, onOpenPrimary);
    // no title when there is no primary — find it by class
    const av = container.querySelector(
      ".dp-avatar",
    ) as HTMLButtonElement;
    expect(av).toBeInstanceOf(HTMLButtonElement);
    expect(av.disabled).toBe(true);
    fireEvent.click(av); // a disabled button never activates
    expect(onOpenPrimary).not.toHaveBeenCalled();
  });
});

// gui-design rule 54 — the person pane's context menu:
// the Open-faces entry, its gating, and the two surfaces that keep
// their own menus (text fields, refcrop rows)
describe("person pane context menu (#382, rule 54)", () => {
  function renderMenuPane(
    over: {
      facesOpen?: boolean;
      onOpenFaces?: (id: number) => void;
      refcrops?: Refcrop[];
    } = {},
  ) {
    const onOpenFaces = over.onOpenFaces ?? vi.fn();
    const utils = render(
      <DetailPane
        person={PERSON}
        refcrops={over.refcrops ?? []}
        snapshot={null}
        onOpenPrimary={() => {}}
        onRemoveRefcrop={() => {}}
        onOpenFaces={onOpenFaces}
        facesOpen={over.facesOpen}
      />,
    );
    return { ...utils, onOpenFaces };
  }

  const menuLabels = (container: HTMLElement) =>
    [...container.querySelectorAll(".ctx-menu .ctx-item")].map((b) =>
      b.textContent,
    );

  it("right-click on the pane opens the Open-faces entry; the click routes it", () => {
    const onOpenFaces = vi.fn();
    const { container } = renderMenuPane({ onOpenFaces });
    const pane = container.querySelector(".dp-person") as HTMLElement;
    expect(container.querySelector(".ctx-menu")).toBeNull();
    fireEvent.contextMenu(pane);
    expect(menuLabels(container)).toEqual(["Open faces in centre panel"]);
    fireEvent.click(container.querySelector(".ctx-menu .ctx-item") as HTMLElement);
    expect(onOpenFaces).toHaveBeenCalledWith(PERSON.id);
    // the menu closes after the route
    expect(container.querySelector(".ctx-menu")).toBeNull();
  });

  it("the entry is disabled while the centre already shows the person's faces", () => {
    const onOpenFaces = vi.fn();
    const { container } = renderMenuPane({ facesOpen: true, onOpenFaces });
    fireEvent.contextMenu(container.querySelector(".dp-person") as HTMLElement);
    const item = container.querySelector(".ctx-menu .ctx-item") as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    fireEvent.click(item); // a disabled button never activates
    expect(onOpenFaces).not.toHaveBeenCalled();
  });

  it("text fields keep their own menu — no pane menu on them", () => {
    const { container } = renderMenuPane();
    const input = container.querySelector(".dp-field input") as HTMLElement;
    fireEvent.contextMenu(input);
    expect(container.querySelector(".ctx-menu")).toBeNull();
  });

  it("a refcrop row keeps ITS menu — the pane menu never opens over it", () => {
    const { container } = renderMenuPane({
      refcrops: [
        { face_id: 11, seq: 1, description: "", pinned: false, filename: "a.jpg" },
      ],
    });
    const row = container.querySelector(".refcrop") as HTMLElement;
    fireEvent.contextMenu(row);
    const labels = menuLabels(container);
    expect(labels).toContain("Remove reference face");
    expect(labels).not.toContain("Open faces in centre panel");
  });
});

// #480 (§4.35/#4.38): the RejectedN bin person's pane carries the
// SAME person-editing affordances as an UnknownN — Update person takes
// the top slot for EVERY person (the ✎ Assign faces… special case is
// retired: rename-in-place via the Name field IS the bin →
// assign-back route), and the Name/Groups fields are editable;
// Remove/Merge stay gated (§4.13/§4.28).
describe("DetailPane bin person parity (#480)", () => {
  const BIN: Person = { ...PERSON, name: "Rejected1" };
  const mount = (person: Person) =>
    render(
      <DetailPane
        person={person}
        refcrops={[]}
        snapshot={null}
        onOpenPrimary={() => {}}
        onRemoveRefcrop={() => {}}
      />,
    );

  it("a rejected-cluster person gets Update person — the ✎ Assign faces… slot is retired", () => {
    const { container } = mount(BIN);
    expect(container.querySelector(".dp-assign")).toBeNull();
    const btn = container.querySelector(".dp-update") as HTMLButtonElement;
    expect(btn).not.toBeNull();
    expect(btn.textContent).toBe("✓ Update person");
  });

  it("the Name and Groups fields are editable — no 'not renameable'/'not editable' gate", () => {
    const { container } = mount(BIN);
    expect(container.textContent).not.toMatch(/not renameable/);
    expect(container.textContent).not.toMatch(/not editable/);
    // the Name field is an input holding the person's committed name
    const nameInput = container.querySelector(".dp-field input") as HTMLInputElement;
    expect(nameInput).not.toBeNull();
    expect(nameInput.value).toBe("Rejected1");
  });

  it("a real person keeps the same affordances — nothing person-specific gates the pane", () => {
    const { container } = mount(PERSON);
    expect(container.querySelector(".dp-update")).not.toBeNull();
  });
});

// #499: when the snapshot updates the anchored person in place
// (a faces-grid edit that renames/groups it without changing its id),
// the pane's fields must resync from the new person prop — the
// Name/Note drafts and the group list follow the delta, not the
// first-render values. (The id-CHANGING case is App-side:
// commitEdit re-anchors personId, co-tested in commit.test.ts.)
describe("DetailPane in-place person update (#499)", () => {
  function renderWith(person: Person) {
    return render(
      <DetailPane
        person={person}
        refcrops={[]}
        snapshot={null}
        onOpenPrimary={() => {}}
        onRemoveRefcrop={() => {}}
      />,
    );
  }
  it("resyncs Name, Note and Groups when the person prop changes", () => {
    const unknown: Person = { ...PERSON, id: 3, name: "Unknown3", note: null, groups: [] };
    const { container, rerender } = renderWith(unknown);
    expect(container.querySelector<HTMLInputElement>(".dp-field input")?.value).toBe("Unknown3");
    rerender(
      <DetailPane
        person={{ ...unknown, name: "Alice", note: "hello", groups: ["family|smiths"] }}
        refcrops={[]}
        snapshot={null}
        onOpenPrimary={() => {}}
        onRemoveRefcrop={() => {}}
      />,
    );
    expect(container.querySelector<HTMLInputElement>(".dp-field input")?.value).toBe("Alice");
    expect(container.querySelector<HTMLElement>("textarea")?.textContent ?? container.querySelector("textarea")?.value).toBe("hello");
    expect(container.querySelector(".dp-groups")?.textContent).toContain("family|smiths");
  });
});

// #476: the "Remove person" tooltip must describe the actual
// soft-delete behaviour (person listed under Deleted; faces stay
// linked, hidden from grids/counts, never rejected or re-homed) —
// NOT the old reject/re-home wording, and consistent with the
// ConfirmRemoveDialog copy.
describe("DetailPane Remove person tooltip (#476)", () => {
  const mount = (person: Person) =>
    render(
      <DetailPane
        person={person}
        refcrops={[]}
        snapshot={null}
        onOpenPrimary={() => {}}
        onRemoveRefcrop={() => {}}
      />,
    );

  it("a live person's tooltip describes the soft-delete, not reject/re-home", () => {
    const { container } = mount(PERSON);
    const btn = container.querySelector(".dp-remove") as HTMLButtonElement;
    expect(btn.title).toBe(
      "Remove this person from the working list (listed under Deleted) — " +
        "their faces leave the grids and counts but stay linked; " +
        "not rejected or moved (no undo)",
    );
    // the old (wrong) wording must not come back
    expect(btn.title).not.toMatch(/rejected cluster/i);
  });

  it("32.13: a rejected-cluster person is removable (soft-delete) like any other", () => {
    const { container } = mount({ ...PERSON, name: "Rejected1" });
    const btn = container.querySelector(".dp-remove") as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    expect(btn.title).toBe(
      "Remove this person from the working list (listed under Deleted) — " +
        "their faces leave the grids and counts but stay linked; " +
        "not rejected or moved (no undo)",
    );
  });
});

// #461 (§4.38 draft-only until apply): the pane's fields never commit
// on blur — focus moves between them freely (edits in any order);
// Enter in any field (or the Update person button) applies everything
// pending: name → note → staged group ops, in one ordered commit.
describe("DetailPane draft-only fields (#461)", () => {
  const ALICE: Person = {
    id: 42,
    name: "Alice",
    state: "live",
    note: "old note",
    primary_face_id: null,
    primary_pinned: 0,
    created_at: "",
    groups: ["Ck461|Old"],
    counts: { total: 1, provisional: 0, confirmed: 1, rejected: 0 },
  };
  const SNAP = { persons: [ALICE], faces: [], images: [], imports: [] } as unknown as Snapshot;

  const mount = (
    onUpdate: (id: number, name: string, note: string, ops: GroupOp[]) => Promise<boolean>,
  ) =>
    render(
      <DetailPane
        person={ALICE}
        refcrops={[]}
        snapshot={SNAP}
        onOpenPrimary={() => {}}
        onRemoveRefcrop={() => {}}
        onUpdate={onUpdate}
      />,
    );

  it("blurring the Name field never commits — the draft survives", () => {
    const onUpdate = vi.fn().mockResolvedValue(true);
    const { container } = mount(onUpdate);
    const input = container.querySelector(".dp-person .typeahead input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Bob" } });
    fireEvent.blur(input);
    expect(onUpdate).not.toHaveBeenCalled();
    expect(input.value).toBe("Bob"); // the draft survives focus-out
  });

  it("blurring the Note field never commits — the draft survives", () => {
    const onUpdate = vi.fn().mockResolvedValue(true);
    const { container } = mount(onUpdate);
    const ta = container.querySelector(".dp-person textarea") as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: "new note" } });
    fireEvent.blur(ta);
    expect(onUpdate).not.toHaveBeenCalled();
    expect(ta.value).toBe("new note");
  });

  it("Enter in the Name field applies the pending changes", () => {
    const onUpdate = vi.fn().mockResolvedValue(true);
    const { container } = mount(onUpdate);
    const input = container.querySelector(".dp-person .typeahead input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Bob" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onUpdate).toHaveBeenCalledWith(42, "Bob", "old note", []);
  });

  it("plain Enter in the Note field applies; Shift+Enter keeps the newline", () => {
    const onUpdate = vi.fn().mockResolvedValue(true);
    const { container } = mount(onUpdate);
    const ta = container.querySelector(".dp-person textarea") as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: "new note" } });
    fireEvent.keyDown(ta, { key: "Enter", shiftKey: true });
    expect(onUpdate).not.toHaveBeenCalled(); // Shift+Enter = newline, no apply
    fireEvent.keyDown(ta, { key: "Enter" });
    expect(onUpdate).toHaveBeenCalledWith(42, "Alice", "new note", []);
  });

  it("the row inline-edit Enter stages the re-home AND applies", () => {
    const onUpdate = vi.fn().mockResolvedValue(true);
    const { container } = mount(onUpdate);
    fireEvent.click(container.querySelector(".dp-groups .dp-group-path") as HTMLElement);
    const edit = container.querySelector(".dp-group-edit") as HTMLInputElement;
    fireEvent.change(edit, { target: { value: "Ck461|Renamed" } });
    fireEvent.keyDown(edit, { key: "Enter" });
    expect(onUpdate).toHaveBeenCalledWith(42, "Alice", "old note", [
      { from: "Ck461|Old", to: "Ck461|Renamed" },
    ]);
  });

  it("the add-row Enter stages and applies", () => {
    const onUpdate = vi.fn().mockResolvedValue(true);
    const { container } = mount(onUpdate);
    const add = container.querySelector(".dp-add-group input") as HTMLInputElement;
    fireEvent.change(add, { target: { value: "Ck461|Add" } });
    fireEvent.keyDown(add, { key: "Enter" });
    expect(onUpdate).toHaveBeenCalledWith(42, "Alice", "old note", [
      { from: "", to: "Ck461|Add" },
    ]);
  });

  it("the Update person button applies the pending name/note", () => {
    const onUpdate = vi.fn().mockResolvedValue(true);
    const { container } = mount(onUpdate);
    const input = container.querySelector(".dp-person .typeahead input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Bob" } });
    fireEvent.click(container.querySelector(".dp-update") as HTMLElement);
    expect(onUpdate).toHaveBeenCalledWith(42, "Bob", "old note", []);
  });
});

// #560 — a RejectedN bin has no primary face (rejected faces are
// primary-ineligible, §4.5) yet its faces show in the centre grid;
// the pane's avatar falls back to the highest-confidence
// non-discarded face (display-only) instead of the ▢ placeholder.
describe("DetailPane RejectedN avatar fallback (#560)", () => {
  const face = (
    id: number,
    confidence: number,
    over: Record<string, unknown> = {},
  ) =>
    ({
      id,
      image_id: 1,
      person_id: 3,
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      name: `Rejected1-${id}`,
      seq: id,
      description: null,
      confidence,
      link_status: "rejected",
      state: "live",
      rotation: 0,
      inversion: "none",
      import_id: null,
      created_at: "",
      ...over,
    }) as unknown as Snapshot["faces"][number];
  const mount = (person: Person, faces: Snapshot["faces"]) => {
    const onOpenPrimary = vi.fn();
    const utils = render(
      <DetailPane
        person={person}
        refcrops={[]}
        snapshot={{ persons: [person], faces, images: [], imports: [] } as unknown as Snapshot}
        onOpenPrimary={onOpenPrimary}
        onRemoveRefcrop={() => {}}
      />,
    );
    return { ...utils, onOpenPrimary };
  };
  const BIN: Person = {
    ...PERSON,
    name: "Rejected1",
    primary_face_id: null,
    counts: { total: 2, provisional: 0, confirmed: 0, rejected: 2 },
  };

  it("shows the highest-confidence non-discarded rejected face and opens it", () => {
    const { container, onOpenPrimary } = mount(BIN, [
      face(11, 0.7),
      face(12, 0.9),
      face(13, 0.99, { state: "discarded" }), // discarded never wins
    ]);
    const av = container.querySelector(".dp-avatar") as HTMLButtonElement;
    expect(av.disabled).toBe(false);
    expect(av.title).toBe("Open the person's face's full image (focus mode)");
    fireEvent.click(av);
    expect(onOpenPrimary).toHaveBeenCalledWith(12);
  });

  it("a real primary wins over the fallback", () => {
    const { container, onOpenPrimary } = mount(
      { ...PERSON, primary_face_id: 7 },
      [face(8, 0.99, { link_status: "confirmed" })],
    );
    const av = container.querySelector(".dp-avatar") as HTMLButtonElement;
    expect(av.title).toBe("Open the primary face's full image (focus mode)");
    fireEvent.click(av);
    expect(onOpenPrimary).toHaveBeenCalledWith(7);
  });

  it("stays inert when the person holds no non-discarded face", () => {
    const { container, onOpenPrimary } = mount(BIN, [face(13, 0.99, { state: "discarded" })]);
    const av = container.querySelector(".dp-avatar") as HTMLButtonElement;
    expect(av.disabled).toBe(true);
    expect(av.title).toBe("");
    fireEvent.click(av);
    expect(onOpenPrimary).not.toHaveBeenCalled();
  });
});

describe("DetailPane action grid (#496)", () => {
  it("pairs the action buttons in a grid, DOM order unchanged", () => {
    const { container } = renderPane(7, () => {});
    const actions = container.querySelector(".dp-actions");
    expect(actions).not.toBeNull();
    const order = [...actions!.children].map((el) => el.className);
    // C33: Update directly above Remove; C65: Merge similar directly
    // after Remove — the grid keeps the DOM order, only the layout changes
    expect(order).toEqual([
      "dp-update",
      "bad dp-remove",
      "dp-merge-similar",
      "rematch dp-rematch",
      "dp-restore",
    ]);
  });
});
