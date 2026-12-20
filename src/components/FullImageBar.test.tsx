// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the ONE full-image header bar: both
// full-image surfaces render it (path + Copy, the SAME `‹ n/m images ›`
// image-roll cluster — rule 46/#486 — the ⟳/⟲ stored rotation + the
// ↔/↕ stored flip (#452), close/back) instead of their two stacked bars.
// Pure render — the stepping/rotation/flip/close handlers are the
// caller's; this pins the shape, the always-images counter and the
// off-list disabled rule, plus the dim facts in the path tooltip.
// Run: npm test (vitest run; jsdom pragma).
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { FullImageBar } from "./FullImageBar";
import type { ImageRow } from "../api";

const IMG: ImageRow = {
  id: 42,
  primary_path: "/home/u/rolls/2026-01/sub/IMG_0001.RAW",
  width: 4000,
  height: 6000,
  orientation: "portrait",
  rotation: 90, inversion: "none",
  rtype: "raw",
  state: "imported",
  first_import_id: 7,
  last_import_id: 7,
};

const mount = (over: {
  step?: (d: 1 | -1) => void;
  canPrev?: boolean;
  canNext?: boolean;
  total?: number;
  pos?: number;
  onRotate?: (d: 90 | -90) => void;
  onFlip?: (axis: "lr" | "tb") => void;
  onExport?: () => void;
  rtype?: string | null;
  img?: ImageRow;
} = {}) => {
  const step = over.step ?? vi.fn();
  const onRotate = over.onRotate ?? vi.fn();
  const onFlip = over.onFlip ?? vi.fn();
  const onExport = over.onExport ?? vi.fn();
  const utils = render(
    <FullImageBar
      img={over.img ?? IMG}
      rtype={over.rtype ?? null}
      step={step}
      canPrev={over.canPrev ?? true}
      canNext={over.canNext ?? true}
      total={over.total ?? 5}
      pos={over.pos ?? 2}
      onRotate={onRotate}
      onFlip={onFlip}
      onExport={onExport}
      close={<button data-testid="close">×</button>}
    />
  );
  return { step, onRotate, onFlip, onExport, ...utils };
};

// scoped to a mount's own container — sibling mounts stay in the
// document until cleanup (multiple mounts per test)
const btn = (c: ParentNode, title: string) =>
  c.querySelector<HTMLButtonElement>(`button[title="${title}"]`)!;


afterEach(cleanup);

describe("FullImageBar (#486)", () => {
  it("#298 (rule 51): the ⤓ button fires the caller's export handler", () => {
    const onExport = vi.fn();
    const { container } = mount({ onExport });
    fireEvent.click(
      btn(container, "Export annotated image… (rectangles + names)"),
    );
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it("is ONE bar carrying path, copy, the LABELLED ‹ n/m images › cluster, rotation and close", () => {
    const { container } = mount(); // the focus surface
    const bar = container.querySelector(".full-image-bar")!;
    expect(bar).toBeTruthy();
    expect(bar.textContent).toContain(IMG.primary_path);
    expect(bar.querySelector(".err-copy")).toBeTruthy();
    expect(bar.querySelector(".nav-pos")!.textContent).toBe("3/5 images");
    expect(btn(container, "previous image (←)")).toBeTruthy();
    expect(btn(container, "next image (→)")).toBeTruthy();
    expect(btn(container, "Rotate 90° clockwise (stored)")).toBeTruthy();
    expect(btn(container, "Rotate 90° counter-clockwise (stored)")).toBeTruthy();
    // (rule 51): the export button sits beside the rotations,
    // before the close control
    const exp = btn(container, "Export annotated image… (rectangles + names)");
    expect(exp).toBeTruthy();
    expect(bar.querySelector('[data-testid="close"]')).toBeTruthy();
    // nothing above it — the bar is the surface's header
    expect(container.firstElementChild).toBe(bar);
    // the Rolls detail surface carries the IDENTICAL cluster — only
    // the dim facts (rtype) differ between the two surfaces
    const detail = mount({ rtype: "raw" });
    expect(detail.container.querySelector(".nav-pos")!.textContent).toBe(
      "3/5 images"
    );
    expect(btn(detail.container, "next image (→)")).toBeTruthy();
    expect(btn(detail.container, "next face (→)")).toBeFalsy();
  });

  it("folds the dim facts into the path tooltip (W×H · state · rotated, type on the detail surface)", () => {
    const focus = mount();
    expect(
      focus.container
        .querySelector(".full-image-path")!
        .getAttribute("title")
    ).toBe(
      `${IMG.primary_path} · 4000×6000 · imported · rotated 90°`
    );
    const detail = mount({ rtype: "raw" });
    expect(
      detail.container
        .querySelector(".full-image-path")!
        .getAttribute("title")
    ).toBe(
      `${IMG.primary_path} · 4000×6000 · imported · raw · rotated 90°`
    );
  });

  it("steps the image roll and lets the caller disable off-list / end arrows", () => {
    const first = mount();
    fireEvent.click(btn(first.container, "previous image (←)"));
    fireEvent.click(btn(first.container, "next image (→)"));
    expect(first.step).toHaveBeenNthCalledWith(1, -1);
    expect(first.step).toHaveBeenNthCalledWith(2, 1);
    // an off-list image (pos -1) is the caller's disabled case on
    // BOTH surfaces — the bar owns no person fallback
    const off = mount({ pos: -1, canPrev: false, canNext: false });
    expect(btn(off.container, "previous image (←)").disabled).toBe(true);
    expect(btn(off.container, "next image (→)").disabled).toBe(true);
    expect(off.container.querySelector(".nav-pos")!.textContent).toBe(
      "–/5 images"
    );
    // empty list: `–`; the callers fold total-0 into their can flags
    const empty = mount({ total: 0, canPrev: false, canNext: false });
    expect(empty.container.querySelector(".nav-pos")!.textContent).toBe("–");
    expect(btn(empty.container, "previous image (←)").disabled).toBe(true);
  });

  it("rotates the stored display rotation via the caller (±90)", () => {
    const m = mount();
    fireEvent.click(btn(m.container, "Rotate 90° clockwise (stored)"));
    fireEvent.click(btn(m.container, "Rotate 90° counter-clockwise (stored)"));
    expect(m.onRotate).toHaveBeenNthCalledWith(1, 90);
    expect(m.onRotate).toHaveBeenNthCalledWith(2, -90);
  });

  it("#452 (§4.32): the ↔/↕ stored-flip buttons fire the caller's axis", () => {
    const m = mount();
    fireEvent.click(btn(m.container, "Flip left↔right (stored)"));
    fireEvent.click(btn(m.container, "Flip top↕bottom (stored)"));
    expect(m.onFlip).toHaveBeenNthCalledWith(1, "lr");
    expect(m.onFlip).toHaveBeenNthCalledWith(2, "tb");
    // the flip buttons sit beside the rotation buttons
    const flat = Array.from(m.container.querySelectorAll("button"));
    const iRot = flat.indexOf(btn(m.container, "Rotate 90° counter-clockwise (stored)"));
    expect(flat.indexOf(btn(m.container, "Flip left↔right (stored)"))).toBe(iRot + 1);
    expect(flat.indexOf(btn(m.container, "Flip top↕bottom (stored)"))).toBe(iRot + 2);
  });

  it("renders the surface's close/back control as-is", () => {
    const { getByTestId } = mount();
    expect(getByTestId("close").textContent).toBe("×");
  });
});
