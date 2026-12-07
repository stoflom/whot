// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #383 (gui-design v25.0, rule 55) — the About screen's contract: the
// ABOUT.txt statement renders (verbatim-ish — same source the app
// ships as the public statement), the app version from package.json
// renders, and the dialog closes via the close button, Esc and
// click-away. The sources are bundled at build time, so the pins read
// the same text the shipped app shows.
// Run: npm test (vitest run; jsdom pragma).
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import AboutDialog from "./AboutDialog";
import pkg from "../../package.json";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const mount = (onClose = vi.fn()) => render(<AboutDialog onClose={onClose} />);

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
