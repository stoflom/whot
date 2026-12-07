// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #327 — the DetailPane avatar is a real <button> (role/tabIndex/Enter
// like every other comparable control): focusable, keyboard-activatable
// semantics, and inert when the person has no primary face. The avatar
// was the one click-only div left after the repo-wide button conversion.
// Run: npm test (vitest run; jsdom pragma — a mounted component).
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import DetailPane from "./DetailPane";
import type { FaceFilter } from "../viewFilters";
import type { Person, Refcrop } from "../api";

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
      faceFilter={"all" as FaceFilter}
      onName={() => {}}
      onNote={() => {}}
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

// #382 (gui-design v24.0, rule 54) — the person pane's context menu:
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
        faceFilter={"all" as FaceFilter}
        onName={() => {}}
        onNote={() => {}}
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
