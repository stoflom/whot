// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #451 — the full-image film roll is ONE flat horizontal strip. With
// `flat`, FaceGrid renders every card of the image in a single
// `.film-roll-flat` row — no per-person `.face-sections`, no spacer, no
// window (every card mounts). BOTH full-image surfaces carry the same
// strip: the focus pane (card double-click) and the Rolls image detail
// (thumbnail double-click, path filter, *Open image*, ‹ › stepping).
// The live wiring, the horizontal scroll and the #428 reveal are pinned
// in the gui-mock suite (C81/C82/C93/C97).
// Run: npm test (vitest run; jsdom pragma — mounted components)
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import FaceGrid, { type Section } from "./FaceGrid";
import type { Face } from "../api";

// the card's thumbnail loader talks IPC — the surfaces under test never
// read the image, so the hook is stubbed to "no image yet"
vi.mock("../hooks", () => ({ useFaceImage: () => null }));

afterEach(cleanup);

const face = (id: number): Face =>
  ({
    id,
    image_id: 9,
    person_id: null,
    x: 0, y: 0, w: 1, h: 1,
    name: "f",
    seq: 0,
    description: null,
    confidence: 0.5,
    link_status: "provisional",
    state: "live",
    rotation: 0,
    import_id: null,
    created_at: "",
  }) as Face;

const noop = () => {};
type GridOver = Partial<React.ComponentProps<typeof FaceGrid>>;
const gridProps = (sections: Section[], over: GridOver = {}) => ({
  sections,
  sel: new Set<number>(),
  inFlight: new Set<number>(),
  faceDropTarget: null,
  prefix: [],
  faces: new Map(sections.flatMap((s) => s.faceIds).map((id) => [id, face(id)])),
  persons: new Map(),
  primaryFaceId: null,
  onOpen: noop,
  onContextMenu: noop,
  onToggle: noop,
  onSelectOne: noop,
  onRangeSelect: noop,
  onToggleMany: noop,
  onPrimary: noop,
  onRefcrop: noop,
  onReject: noop,
  onDelete: noop,
  onAccept: noop,
  onAcceptGroup: noop,
  onRejectGroup: noop,
  onDeleteGroup: noop,
  onRematchGroup: noop,
  onEditCard: noop,
  onEditGroup: noop,
  onFaceDragStart: noop,
  onFaceDragEnd: noop,
  onFaceDragOver: noop,
  onFaceDragLeave: noop,
  onFaceDropOnCard: noop,
  ...over,
});

describe("the flat film roll (#451)", () => {
  it("flat renders EVERY card in one .film-roll-flat row — no sections, no spacer, no window", () => {
    const sections: Section[] = [
      { key: "img-1", title: "Alice", faceIds: [1, 2] },
      { key: "img-2", title: "Bob", faceIds: [3] },
    ];
    const { container } = render(<FaceGrid {...gridProps(sections, { flat: true })} />);
    const strip = container.querySelector(".film-roll-flat");
    expect(strip, "no flat strip").toBeTruthy();
    // every card of every section mounts, in section order
    const cards = [...strip!.querySelectorAll(".face-card")];
    expect(cards.map((c) => c.getAttribute("data-face-id"))).toEqual(["1", "2", "3"]);
    // the section machinery is gone entirely — no per-person windows,
    // no cluster headers, no windowed spacer
    expect(container.querySelector(".face-sections")).toBeNull();
    expect(container.querySelector(".grid-spacer")).toBeNull();
    expect(container.querySelector(".grid-window")).toBeNull();
    expect(container.querySelectorAll(".face-section-header").length).toBe(0);
  });

  it("the selection still marks the card (.selected) in the flat strip", () => {
    const sections: Section[] = [{ key: "img-1", title: "Alice", faceIds: [1, 2] }];
    const { container } = render(
      <FaceGrid {...gridProps(sections, { flat: true, sel: new Set([2]) })} />
    );
    const cards = [...container.querySelectorAll(".film-roll-flat .face-card")];
    expect(cards[0].classList.contains("selected")).toBe(false);
    expect(cards[1].classList.contains("selected")).toBe(true);
  });
});