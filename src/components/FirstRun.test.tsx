// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// gui-design rule 56 — the first-run dialog's NOTICE: the
// shipped NOTICE.txt renders in the "No database yet" dialog (bundled
// verbatim via ?raw, so the screen can never drift from the file the
// repo ships), and the flow's buttons are untouched by the addition.
// Run: npm test (vitest run; jsdom pragma).
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import FirstRun from "./FirstRun";
import noticeText from "../../NOTICE.txt?raw";
import { paragraphsOf } from "../textBlocks";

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

describe("FirstRun notice (#384, #466)", () => {
  it("displays the shipped NOTICE.txt as flowing paragraphs", () => {
    mount();
    const notice = document.querySelector(".first-run .dialog .notice");
    expect(notice).toBeTruthy();
    // #466: no hard line breaks — the file's wraps collapse and the
    // text wraps to fit; a phrase the file wraps mid-sentence reads
    // contiguously
    expect(notice?.textContent).not.toContain("\n");
    expect(notice?.textContent).toContain(
      "without any guarantee of usefulness, reliability, or fitness",
    );
    // every paragraph of the shipped file renders (rule 56 — the
    // screen cannot drift from NOTICE.txt)
    expect(notice?.querySelectorAll("p").length).toBe(
      paragraphsOf(noticeText).length,
    );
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
