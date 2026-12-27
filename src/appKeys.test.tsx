// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the global keyboard dispatcher + Q8 Esc stack moved out of
// App.tsx into appKeys.ts (the 15-property keyRef double literal is
// now the ONE `input` object). This mirrors the dialogKeys /
// personFetchGuard patterns: a mounted probe exercises every guard
// bail and every shortcut through the window-level listener.
// Run: npm test (vitest run; jsdom pragma — a mounted component with
// window listeners needs a DOM).
// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { fireEvent, render, cleanup } from "@testing-library/react";
import { useAppKeys, type AppKeysInput, type AppKeysInternals } from "./appKeys";
import type { Section } from "./components/FaceGrid";

const SECTION: Section = { key: "k1", title: "t", faceIds: [1, 2, 3] };

const makeInput = (over: Partial<AppKeysInput> = {}): AppKeysInput => ({
  overlayCount: 0,
  sections: [SECTION],
  sectionsForImage: vi.fn(() => [SECTION]),
  sectionUnderCursor: vi.fn(() => undefined),
  sel: new Set([5]),
  splitImageId: null,
  imageId: null,
  mode: "review",
  toggle: vi.fn(),
  toggleMany: vi.fn(),
  changeSel: vi.fn(),
  acceptAndNext: vi.fn(),
  doReject: vi.fn(),
  // #498: the E/D/Alt-R/Alt-F chords
  doDelete: vi.fn(),
  openEdit: vi.fn(),
  doRevert: vi.fn(),
  openFullImageFace: vi.fn(),
  openPersonId: null,
  removeOpenPerson: vi.fn(),
  hardDeleteOpenPerson: vi.fn(),
  stepPerson: vi.fn(),
  stepCluster: vi.fn(),
  stepImage: vi.fn(),
  stepSplitImage: vi.fn(),
  // (#497): Ctrl-A in full-image view reads sectionsForImage
  // (filter-pruned) — there is no unfiltered imageFaceIds input
  // #449 (§4.63): the Rolls image-selection twin — off by default
  rollsBrowse: false,
  branchImageIds: [],
  changeImgSel: vi.fn(),
  ...over,
});

const makeInternals = (
  over: Partial<AppKeysInternals> = {}
): AppKeysInternals => ({
  hoverRef: { current: null },
  lastSelRef: { current: null },
  closeSplit: vi.fn(),
  ...over,
});

function Probe({ input, internals }: { input: AppKeysInput; internals: AppKeysInternals }) {
  useAppKeys(input, internals);
  return <button data-testid="btn">probe</button>;
}

const mount = (over?: { input?: Partial<AppKeysInput>; internals?: Partial<AppKeysInternals> }) => {
  const input = makeInput(over?.input);
  const internals = makeInternals(over?.internals);
  render(<Probe input={input} internals={internals} />);
  return { input: input as MockedInput, internals };
};
type MockedInput = AppKeysInput & Record<string, ReturnType<typeof vi.fn>>;

const key = (target: Element | Document, k: string, over: Partial<KeyboardEventInit> = {}) =>
  fireEvent.keyDown(target, { key: k, ...over } as KeyboardEventInit);

describe("useAppKeys (#258) — the guard bails", () => {
  afterEach(cleanup);

  it("bails when focus is in an INPUT (fields own their keys)", () => {
    const { input } = mount();
    const field = document.createElement("input");
    document.body.appendChild(field);
    key(field, "a");
    key(field, "Enter");
    key(field, "ArrowRight");
    expect(input.acceptAndNext).not.toHaveBeenCalled();
    expect(input.stepPerson).not.toHaveBeenCalled();
  });

  it("a focused BUTTON suppresses only Enter/Space (#96 native activation; #530)", () => {
    const { input } = mount({
      internals: { hoverRef: { current: 7 } },
    });
    const btn = document.querySelector("[data-testid=btn]")!;
    // plain letters and arrows act from a focused button (#530)
    key(btn, "r");
    expect(input.doReject).toHaveBeenCalledWith([5]);
    key(btn, "d");
    expect(input.doDelete).toHaveBeenCalledWith([5]);
    key(btn, "ArrowRight");
    expect(input.stepPerson).toHaveBeenCalledWith(1);
    // Enter/Space stay native — never doubled by the shortcuts
    key(btn, "Enter");
    expect(input.acceptAndNext).not.toHaveBeenCalled();
    key(btn, " ");
    expect(input.toggle).not.toHaveBeenCalled();
  });

  it("a focused checkbox suppresses only Space (#531 — the face strip's select)", () => {
    const { input, internals } = mount({
      internals: { hoverRef: { current: 7 } },
    });
    const box = document.createElement("input");
    box.type = "checkbox";
    document.body.appendChild(box);
    // letters, arrows and chords act from a focused checkbox —
    // a selection made with the strip's checkboxes stays live
    key(box, "d");
    expect(input.doDelete).toHaveBeenCalledWith([5]);
    key(box, "r");
    expect(input.doReject).toHaveBeenCalledWith([5]);
    key(box, "a", { ctrlKey: true });
    expect(input.changeSel).toHaveBeenCalledWith(new Set([1, 2, 3]));
    key(box, "ArrowRight");
    expect(input.stepPerson).toHaveBeenCalledWith(1);
    // Space stays native (the checkbox toggle, not the card toggle)
    key(box, " ");
    expect(input.toggle).not.toHaveBeenCalled();
    expect(internals.hoverRef.current).toBe(7);
  });

  it("bails behind data-owns-keys (#255: the focused a11y control owns its keys)", () => {
    const { input } = mount();
    const node = document.createElement("div");
    node.setAttribute("data-owns-keys", "");
    document.body.appendChild(node);
    key(node, "ArrowRight");
    key(node, "a");
    expect(input.stepPerson).not.toHaveBeenCalled();
    expect(input.acceptAndNext).not.toHaveBeenCalled();
  });

  it("bails behind ANY overlay (the #138 registry count — the Q8 stack)", () => {
    const { input } = mount({ input: { overlayCount: 1 } });
    key(document.body, "a");
    key(document.body, " ");
    key(document.body, "ArrowRight");
    expect(input.acceptAndNext).not.toHaveBeenCalled();
    expect(input.toggle).not.toHaveBeenCalled();
    expect(input.stepPerson).not.toHaveBeenCalled();
  });
});

describe("useAppKeys (#258) — the shortcuts (#68/#53/#96/#95/#235)", () => {
  afterEach(cleanup);

  it("Ctrl-G toggles the section under the cursor (#74)", () => {
    const { input } = mount({
      input: { sectionUnderCursor: vi.fn((s) => s[0]) },
    });
    key(document.body, "g", { ctrlKey: true });
    expect(input.toggleMany).toHaveBeenCalledWith([1, 2, 3], true);
  });

  it("Ctrl-G falls back to the hovered card's section (#75 cursor-as-target)", () => {
    const { input, internals } = mount({
      internals: { hoverRef: { current: 2 } },
    });
    key(document.body, "g", { ctrlKey: true });
    expect(input.toggleMany).toHaveBeenCalledWith([1, 2, 3], true);
    expect(internals.hoverRef.current).toBe(2);
  });

  it("Ctrl-G in focus mode renders the film roll's sections (#55)", () => {
    const { input, internals } = mount({
      input: {
        splitImageId: 3,
        sectionUnderCursor: vi.fn((s) => s[0]),
      },
    });
    key(document.body, "g", { ctrlKey: true });
    expect(input.sectionsForImage).toHaveBeenCalledWith(3);
    expect(input.toggleMany).toHaveBeenCalledWith([1, 2, 3], true);
    expect(internals.hoverRef.current).toBeNull();
  });

  it("Ctrl-A selects all rendered faces", () => {
    const { input } = mount();
    key(document.body, "a", { ctrlKey: true });
    expect(input.changeSel).toHaveBeenCalledWith(new Set([1, 2, 3]));
  });

  // #497: full-image view — Ctrl-A selects only the DISPLAYED
  // faces: the filter-pruned sectionsForImage scope, never faces
  // hidden by the status filter (the unfiltered scope lives on the
  // image-area context menu only, #488)
  it("Ctrl-A in the split selects the displayed faces of the image (#497)", () => {
    const { input } = mount({ input: { splitImageId: 3 } });
    key(document.body, "a", { ctrlKey: true });
    expect(input.sectionsForImage).toHaveBeenCalledWith(3);
    expect(input.changeSel).toHaveBeenCalledWith(new Set([1, 2, 3]));
  });

  it("Ctrl-A in the Rolls detail selects the displayed faces of the open image (#497)", () => {
    const { input } = mount({ input: { mode: "rolls", imageId: 7 } });
    key(document.body, "a", { ctrlKey: true });
    expect(input.sectionsForImage).toHaveBeenCalledWith(7);
    expect(input.changeSel).toHaveBeenCalledWith(new Set([1, 2, 3]));
  });

  // #488: the full view is full of buttons — a Ctrl chord must not
  // bail on a focused button (WebKit's select-all used to take over)
  it("Ctrl-A works when a button has focus in full view (#488)", () => {
    const { input } = mount({ input: { splitImageId: 3 } });
    key(document.querySelector("[data-testid=btn]")!, "a", { ctrlKey: true });
    expect(input.changeSel).toHaveBeenCalledWith(new Set([1, 2, 3]));
  });

  it("Ctrl-A still bails in an INPUT (fields own their keys, #488)", () => {
    const { input } = mount({ input: { splitImageId: 3 } });
    const field = document.createElement("input");
    document.body.appendChild(field);
    key(field, "a", { ctrlKey: true });
    expect(input.changeSel).not.toHaveBeenCalled();
  });

  it("Ctrl-U clears the selection (#427/§4.22 — the bar's Clear twin)", () => {
    const { input } = mount();
    key(document.body, "u", { ctrlKey: true });
    expect(input.changeSel).toHaveBeenCalledWith(new Set());
  });

  it("Ctrl-U is suppressed while a dialog or menu owns the keyboard (Q8)", () => {
    const { input } = mount({ input: { overlayCount: 1 } });
    key(document.body, "u", { ctrlKey: true });
    expect(input.changeSel).not.toHaveBeenCalled();
  });

  it("Ctrl-A in Rolls browsing selects every thumb of the branch's grid (#449/§4.63)", () => {
    const { input } = mount({
      input: { rollsBrowse: true, branchImageIds: [10, 11, 12] },
    });
    key(document.body, "a", { ctrlKey: true });
    expect(input.changeSel).not.toHaveBeenCalled();
    expect(input.changeImgSel).toHaveBeenCalledWith({
      sel: new Set([10, 11, 12]),
      anchor: 10,
    });
  });

  it("Ctrl-U in Rolls browsing clears the IMAGE selection (#449/§4.63)", () => {
    const { input } = mount({ input: { rollsBrowse: true } });
    key(document.body, "u", { ctrlKey: true });
    expect(input.changeSel).not.toHaveBeenCalled();
    expect(input.changeImgSel).toHaveBeenCalledWith({ sel: new Set(), anchor: null });
  });

  it("the face twin stays put outside Rolls browsing (#449)", () => {
    const { input } = mount({
      input: { rollsBrowse: false, branchImageIds: [10] },
    });
    key(document.body, "a", { ctrlKey: true });
    expect(input.changeSel).toHaveBeenCalledWith(new Set([1, 2, 3]));
    expect(input.changeImgSel).not.toHaveBeenCalled();
  });

  it("Space toggles the hovered/last card (#75 cursor-as-target)", () => {
    const { input, internals } = mount({
      internals: { hoverRef: { current: 7 } },
    });
    key(document.body, " ");
    expect(input.toggle).toHaveBeenCalledWith(7);
    expect(internals.hoverRef.current).toBe(7);
  });

  it("'a' accepts the selection through acceptAndNext (v27.0/#396: one commit level)", () => {
    const { input } = mount();
    key(document.body, "a");
    expect(input.acceptAndNext).toHaveBeenCalledWith([5]);
  });

  it("Enter in review mode accepts & next (#96); outside review it is inert", () => {
    const { input } = mount();
    key(document.body, "Enter");
    expect(input.acceptAndNext).toHaveBeenCalledWith([5]);
    cleanup();
    const second = mount({ input: { mode: "person" } });
    key(document.body, "Enter");
    expect(second.input.acceptAndNext).not.toHaveBeenCalled();
  });

  it("'r' rejects the selection", () => {
    const { input } = mount();
    key(document.body, "r");
    expect(input.doReject).toHaveBeenCalledWith([5]);
  });

  it("arrows step persons in Review (non-Rolls, no split) — both directions (#95)", () => {
    const { input } = mount();
    key(document.body, "ArrowRight");
    expect(input.stepPerson).toHaveBeenCalledWith(1);
    key(document.body, "ArrowLeft");
    expect(input.stepPerson).toHaveBeenCalledWith(-1);
    expect(input.stepImage).not.toHaveBeenCalled();
    expect(input.stepCluster).not.toHaveBeenCalled();
  });

  it("arrows step CLUSTERS in the person view, not persons (#431)", () => {
    const { input } = mount({ input: { mode: "person" } });
    key(document.body, "ArrowRight");
    expect(input.stepCluster).toHaveBeenCalledWith(1);
    key(document.body, "ArrowLeft");
    expect(input.stepCluster).toHaveBeenCalledWith(-1);
    expect(input.stepPerson).not.toHaveBeenCalled();
    expect(input.stepImage).not.toHaveBeenCalled();
  });

  it("arrows mirror the full-image IMAGE-ROLL step whenever a split is open (#486)", () => {
    const { input } = mount({ input: { splitImageId: 42, mode: "person" } });
    key(document.body, "ArrowLeft");
    key(document.body, "ArrowRight");
    expect(input.stepSplitImage).toHaveBeenNthCalledWith(1, -1);
    expect(input.stepSplitImage).toHaveBeenNthCalledWith(2, 1);
    expect(input.stepPerson).not.toHaveBeenCalled(); // the grid step no longer fires
    expect(input.stepImage).not.toHaveBeenCalled();
    // the focus surface owns the keys in ANY mode — including Rolls
    cleanup();
    const rollsSplit = mount({
      input: { splitImageId: 42, mode: "rolls", imageId: 9 },
    });
    key(document.body, "ArrowRight");
    expect(rollsSplit.input.stepSplitImage).toHaveBeenCalledWith(1);
    expect(rollsSplit.input.stepImage).not.toHaveBeenCalled();
  });

  it("arrows step the OPEN image in Rolls; inert while browsing (#486/rule 46)", () => {
    const { input } = mount({ input: { mode: "rolls", imageId: 9 } });
    key(document.body, "ArrowRight");
    expect(input.stepImage).toHaveBeenCalledWith(1);
    cleanup();
    const browse = mount({ input: { mode: "rolls", imageId: null } });
    key(document.body, "ArrowRight");
    expect(browse.input.stepImage).not.toHaveBeenCalled(); // native scroll lives
    expect(browse.input.stepPerson).not.toHaveBeenCalled();
  });
});

describe("useAppKeys (#258) — the Esc stack (Q8)", () => {
  afterEach(cleanup);

  it("Esc closes the image split (#25)", () => {
    const closeSplit = vi.fn();
    mount({
      input: { splitImageId: 3 },
      internals: { closeSplit },
    });
    key(document.body, "Escape");
    expect(closeSplit).toHaveBeenCalledTimes(1);
  });

  it("while typing, Esc cancels the field itself — never the split (v27.0/#396)", () => {
    const closeSplit = vi.fn();
    mount({
      input: { splitImageId: 3 },
      internals: { closeSplit },
    });
    const field = document.createElement("input");
    document.body.appendChild(field);
    key(field, "Escape");
    expect(closeSplit).not.toHaveBeenCalled();
  });

  it("behind an overlay the Esc stack resigns (the dialog owns Esc)", () => {
    const closeSplit = vi.fn();
    mount({
      input: { overlayCount: 1, splitImageId: 3 },
      internals: { closeSplit },
    });
    key(document.body, "Escape");
    expect(closeSplit).not.toHaveBeenCalled();
  });
});

describe("useAppKeys (#498) — E/D/Alt-R/Alt-F", () => {
  afterEach(cleanup);

  it("E opens Edit over the selection, else the hovered card", () => {
    const { input } = mount();
    key(document.body, "e");
    expect(input.openEdit).toHaveBeenCalledWith("selection");
    const { input: input2 } = mount({
      input: { sel: new Set() },
      internals: { hoverRef: { current: 7 } },
    });
    key(document.body, "E");
    expect(input2.openEdit).toHaveBeenCalledWith("card", { card: 7 });
  });

  it("D deletes the face scope (selection, else hovered card)", () => {
    const { input } = mount();
    key(document.body, "d");
    expect(input.doDelete).toHaveBeenCalledWith([5]);
    expect(input.removeOpenPerson).not.toHaveBeenCalled();
    const { input: input2 } = mount({
      input: { sel: new Set(), openPersonId: 9 },
      internals: { hoverRef: { current: 42 } },
    });
    key(document.body, "d");
    expect(input2.doDelete).toHaveBeenCalledWith([42]);
  });

  it("D with no face scope soft-deletes the open person", () => {
    const { input } = mount({
      input: { sel: new Set(), openPersonId: 9 },
      internals: { hoverRef: { current: null }, lastSelRef: { current: null } },
    });
    key(document.body, "d");
    expect(input.doDelete).not.toHaveBeenCalled();
    expect(input.removeOpenPerson).toHaveBeenCalledTimes(1);
  });

  it("Shift-D hard-deletes the open person only", () => {
    const { input } = mount({ input: { openPersonId: 9 } });
    key(document.body, "D", { shiftKey: true });
    expect(input.hardDeleteOpenPerson).toHaveBeenCalledTimes(1);
    expect(input.doDelete).not.toHaveBeenCalled();
    const { input: input2 } = mount(); // no open person
    key(document.body, "D", { shiftKey: true });
    expect(input2.hardDeleteOpenPerson).not.toHaveBeenCalled();
  });

  it("Del deletes the face scope (selection, else hovered card) — the D twin (#538)", () => {
    const { input } = mount();
    key(document.body, "Delete");
    expect(input.doDelete).toHaveBeenCalledWith([5]);
    expect(input.removeOpenPerson).not.toHaveBeenCalled();
    const { input: input2 } = mount({
      input: { sel: new Set(), openPersonId: 9 },
      internals: { hoverRef: { current: 42 } },
    });
    key(document.body, "Delete");
    expect(input2.doDelete).toHaveBeenCalledWith([42]);
  });

  it("Del with no face scope soft-deletes the open person (#538)", () => {
    const { input } = mount({
      input: { sel: new Set(), openPersonId: 9 },
      internals: { hoverRef: { current: null }, lastSelRef: { current: null } },
    });
    key(document.body, "Delete");
    expect(input.doDelete).not.toHaveBeenCalled();
    expect(input.removeOpenPerson).toHaveBeenCalledTimes(1);
  });

  it("Shift-Del hard-deletes the open person only (#538)", () => {
    const { input } = mount({ input: { openPersonId: 9 } });
    key(document.body, "Delete", { shiftKey: true });
    expect(input.hardDeleteOpenPerson).toHaveBeenCalledTimes(1);
    expect(input.doDelete).not.toHaveBeenCalled();
    const { input: input2 } = mount(); // no open person
    key(document.body, "Delete", { shiftKey: true });
    expect(input2.hardDeleteOpenPerson).not.toHaveBeenCalled();
  });

  it("Alt-R reverts the face scope; Alt-F opens the hovered card's image", () => {
    const { input } = mount();
    key(document.body, "r", { altKey: true });
    expect(input.doRevert).toHaveBeenCalledWith([5]);
    const { input: input2 } = mount({
      input: { sel: new Set() },
      internals: { hoverRef: { current: 7 } },
    });
    key(document.body, "f", { altKey: true });
    expect(input2.openFullImageFace).toHaveBeenCalledWith(7);
  });

  it("D deletes right after Ctrl-A from a focused step button (#530)", () => {
    // the reported sequence: `›` leaves focus on the FullImageBar
    // button; Ctrl-A (exempt since #488) selected all faces, but D
    // was swallowed by the over-broad button bail until a click on
    // the image moved focus
    const { input } = mount({
      input: { splitImageId: 3, sel: new Set([1, 2, 3]) },
    });
    const btn = document.querySelector("[data-testid=btn]")!;
    key(btn, "a", { ctrlKey: true });
    expect(input.changeSel).toHaveBeenCalledWith(new Set([1, 2, 3]));
    key(btn, "d");
    expect(input.doDelete).toHaveBeenCalledWith([1, 2, 3]);
    // #538: the Del twin rides the same branch — not swallowed by the
    // focused-button bail either
    key(btn, "Delete");
    expect(input.doDelete).toHaveBeenCalledWith([1, 2, 3]);
  });

  it("the new chords bail behind overlays and in inputs", () => {
    const { input } = mount({ input: { overlayCount: 1 } });
    key(document.body, "d");
    key(document.body, "Delete");
    key(document.body, "r", { altKey: true });
    expect(input.doDelete).not.toHaveBeenCalled();
    expect(input.doRevert).not.toHaveBeenCalled();
    const field = document.createElement("input");
    document.body.appendChild(field);
    key(field, "d");
    key(field, "Delete");
    expect(input.doDelete).not.toHaveBeenCalled();
  });
});
