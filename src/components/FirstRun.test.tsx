// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #384 (gui-design v25.0, rule 56) — the first-run dialog's NOTICE: the
// shipped NOTICE.txt renders in the "No database yet" dialog (bundled
// verbatim via ?raw, so the screen can never drift from the file the
// repo ships), and the flow's buttons are untouched by the addition.
// Run: npm test (vitest run; jsdom pragma).
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import FirstRun from "./FirstRun";
import noticeText from "../../NOTICE.txt?raw";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const mount = () =>
  render(
    <FirstRun
      refresh={vi.fn().mockResolvedValue(undefined)}
      onUsable={vi.fn()}
      onBroken={vi.fn()}
      onError={vi.fn()}
      onEnv={vi.fn()}
    />
  );

describe("FirstRun notice (#384)", () => {
  it("displays the shipped NOTICE.txt in the dialog", () => {
    mount();
    // the whole notice as one pre block — the file the repo ships
    expect(
      screen.getByText((_, el) => el?.textContent?.trim() === noticeText.trim())
    ).toBeTruthy();
    expect(screen.getByText(/Copyright 2026 C Lombard/)).toBeTruthy();
    expect(
      screen.getByText(/Modified versions must clearly indicate that changes were made/)
    ).toBeTruthy();
  });

  it("keeps the flow intact — the notice is an addition, not a change", () => {
    mount();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open import pane" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "environment…" })).toBeTruthy();
  });
});
