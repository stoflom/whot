// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.44 round 2 stage 4 (#295) — the guard/confirm dialog surfaces'
// copy + button contracts, co-located per component. Pins the rule 43
// string rule (product language — no §-sections, no #issues in the
// user-visible copy) and the button semantics (singular vs plural
// removal). The #176 Person-mode guard dialogs (PickPersonDialog /
// NoFacesDialog) retired with #390; the #123 ContextConfirmDialog
// retired with #396 (the staged preview is gone — nothing survives a
// context change to drop-or-accept).
// Run: npm test (vitest run; jsdom pragma — mounted components)
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ConfirmRemoveDialog from "./ConfirmRemoveDialog";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const NO_REFS = /[§#]|C\d\d/;

describe("ConfirmRemoveDialog (#165/§4.13 copy, #266 wording)", () => {
  it("singular: one person, danger remove", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(<ConfirmRemoveDialog ids={[7]} onConfirm={onConfirm} onCancel={onCancel} />);
    expect(screen.getByText("Remove person")).toBeDefined();
    expect(screen.getByText(/All faces of this person/)).toBeDefined();
    const remove = screen.getByRole("button", { name: "remove" });
    expect(remove.className).toContain("bad"); // the danger styling
    fireEvent.click(remove);
    expect(onConfirm).toHaveBeenCalledWith([7]);
    expect(NO_REFS.test(document.querySelector(".dialog")!.textContent ?? "")).toBe(false);
  });

  it("plural: the count in title and body", () => {
    render(
      <ConfirmRemoveDialog ids={[7, 8, 9]} onConfirm={vi.fn()} onCancel={vi.fn()} />
    );
    expect(screen.getByText("Remove 3 persons")).toBeDefined();
    expect(screen.getByText(/All faces of these persons/)).toBeDefined();
  });
});
