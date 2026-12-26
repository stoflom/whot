// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// gui-design rule 55 — the About screen's contract: the
// ABOUT.txt statement renders (the same source the app
// ships as the public statement), the app version from package.json
// renders, and the dialog closes via the close button, Esc and
// click-away. The sources are bundled at build time, so the pins read
// the same text the shipped app shows.
// Run: npm test (vitest run; jsdom pragma).
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import AboutDialog from "./AboutDialog";
import { openManual } from "../api";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return { ...actual, openManual: vi.fn() };
});

const mockOpenManual = openManual as ReturnType<typeof vi.fn>;
import pkg from "../../package.json";
import aboutText from "../../ABOUT.txt?raw";
import { paragraphsOf } from "../textBlocks";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const mount = (onClose = vi.fn(), onError = vi.fn()) =>
  render(<AboutDialog onClose={onClose} onError={onError} />);

describe("AboutDialog", () => {
  it("renders the ABOUT statement", () => {
    mount();
    expect(screen.getByText(/Copyright © 2026 C Lombard/)).toBeTruthy();
    expect(screen.getByText(/Licensed under the Apache License, Version 2\.0/)).toBeTruthy();
    expect(screen.getByText(/at your own risk/i)).toBeTruthy();
  });

  it("renders the app version from package.json", () => {
    mount();
    expect(screen.getByText(`v${pkg.version}`)).toBeTruthy();
  });

  it("renders the statement as flowing paragraphs — no hard line breaks (#466)", () => {
    mount();
    const block = document.querySelector(".dialog.about .about-text");
    expect(block).toBeTruthy();
    // #466: the file's hard wraps collapse; every paragraph renders
    expect(block?.textContent).not.toContain("\n");
    expect(block?.querySelectorAll("p").length).toBe(
      paragraphsOf(aboutText).length,
    );
  });

  it("User manual… invokes openManual and keeps the dialog open (#528)", async () => {
    const onClose = vi.fn();
    mockOpenManual.mockResolvedValue(undefined);
    mount(onClose);
    fireEvent.click(screen.getByRole("button", { name: "User manual…" }));
    expect(mockOpenManual).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    expect(onClose).not.toHaveBeenCalled();
  });

  it("a manual-open failure surfaces via onError (#528)", async () => {
    const onError = vi.fn();
    mockOpenManual.mockRejectedValue(new Error("user manual not found: /x/README.md"));
    mount(vi.fn(), onError);
    fireEvent.click(screen.getByRole("button", { name: "User manual…" }));
    await vi.waitFor(() =>
      expect(onError).toHaveBeenCalledWith("user manual not found: /x/README.md"),
    );
  });

  it("closes via the close button, Esc and click-away", () => {
    const onClose = vi.fn();
    mount(onClose);
    fireEvent.click(screen.getByRole("button", { name: "close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
