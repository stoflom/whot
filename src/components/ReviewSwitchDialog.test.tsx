// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #478 (rule 40, §4.30) — the Review-mode switch offer's copy + button
// contract. Pins rule 43 (product language — no §-sections, no #issues
// in the user-visible copy) and the OK/cancel semantics: OK confirms the
// switch to Person mode, cancel leaves Review and the filter untouched.
// Run: npm test (vitest run; jsdom pragma — mounted components)
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ReviewSwitchDialog from "./ReviewSwitchDialog";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const NO_REFS = /[§#]|C\d\d/;

describe("ReviewSwitchDialog (#478/rule 40, §4.30 copy)", () => {
  it("offers the switch with product-language copy", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(<ReviewSwitchDialog onConfirm={onConfirm} onCancel={onCancel} />);
    expect(screen.getByRole("heading", { name: "Review mode" })).toBeDefined();
    expect(
      screen.getByText(/Review mode is limited to new faces/),
    ).toBeDefined();
    expect(screen.getByText(/switch to Person mode/)).toBeDefined();
    expect(
      NO_REFS.test(document.querySelector(".dialog")!.textContent ?? ""),
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(onConfirm).toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("cancel leaves Review and the filter untouched", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(<ReviewSwitchDialog onConfirm={onConfirm} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: "cancel" }));
    expect(onCancel).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});