// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.14 scope model (#426) — the card's glyphs act on the CARD:
// ✓/✕/🗑 call back with the card's own id and their tooltips never
// name the selection; the single-face actions ★/◈ stay gated inside a
// multi-selection. The scope WIRING itself lives in App (the card
// passes [id], the bar the selection, the menu keeps selection-wins)
// and is pinned in menus.test.ts + the gui-mock suite (C91/C92).
// Run: npm test (vitest run; jsdom pragma — mounted components)
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import FaceCard from "./FaceCard";
import type { Face } from "../api";

// the card's thumbnail loader talks IPC — the surfaces under test never
// read the image, so the hook is stubbed to "no image yet"
vi.mock("../hooks", () => ({ useFaceImage: () => null }));

afterEach(cleanup);

const face = (o: { id?: number; status?: Face["link_status"] } = {}): Face =>
  ({
    id: o.id ?? 1,
    image_id: 9,
    person_id: 4,
    x: 0, y: 0, w: 1, h: 1,
    name: "f",
    seq: 0,
    description: null,
    confidence: 0.5,
    link_status: o.status ?? "provisional",
    state: "live",
    rotation: 0,
    import_id: null,
    created_at: "",
  }) as Face;

const cardProps = (f: Face, over: Partial<React.ComponentProps<typeof FaceCard>> = {}) => ({
  face: f,
  // a KNOWN, named person (#480: the card's ✕ needs an identity claim
  // in the group to be offered — these tests pin the scope model)
  personName: "Alice",
  selected: false,
  isPrimary: false,
  onToggle: () => {},
  onSelectOne: () => {},
  onRangeSelect: () => {},
  onOpen: () => {},
  onContextMenu: () => {},
  onEdit: () => {},
  onPrimary: () => {},
  onRefcrop: () => {},
  onReject: () => {},
  onDelete: () => {},
  onAccept: () => {},
  onFaceDragStart: () => {},
  onFaceDragEnd: () => {},
  onFaceDragOver: () => {},
  onFaceDragLeave: () => {},
  onFaceDropOnCard: () => {},
  descTarget: false,
  ...over,
});

describe("the §4.14 face-action scope model (#426)", () => {
  it("a card inside a multi-selection: ✓/✕/🗑 act on the card, their tooltips never name the selection", () => {
    const calls: Record<string, number[]> = { accept: [], reject: [], delete: [] };
    const f = face({ id: 7 });
    const { container } = render(
      <FaceCard
        {...cardProps(f, {
          selected: true,
          selSize: 3,
          onAccept: (id) => calls.accept.push(id),
          onReject: (id) => calls.reject.push(id),
          onDelete: (id) => calls.delete.push(id),
        })}
      />
    );
    const btn = (glyph: string) =>
      [...container.querySelectorAll(".face-actions button")].find(
        (b) => b.textContent === glyph
      ) as HTMLButtonElement | undefined;
    for (const [glyph, sink] of [
      ["✓", calls.accept],
      ["✕", calls.reject],
      ["🗑", calls.delete],
    ] as const) {
      const b = btn(glyph);
      expect(b, `no ${glyph} button on the card`).toBeTruthy();
      expect(b!.disabled, `${glyph} stays enabled inside a selection`).toBe(false);
      expect(b!.title, `${glyph} tooltip never names the selection`).not.toMatch(/selected/);
      fireEvent.click(b!);
      expect(sink, `${glyph} called back with the card's own id`).toEqual([7]);
    }
    // every glyph called back with the CARD's own id — the component
    // never widens the scope itself
    expect(calls).toEqual({ accept: [7], reject: [7], delete: [7] });
  });

  it("★/◈ stay gated inside a multi-selection — single-face actions never act on a card's selection", () => {
    const f = face({ id: 7, status: "confirmed" });
    const { container } = render(
      <FaceCard {...cardProps(f, { selected: true, selSize: 3 })} />
    );
    const btn = (glyph: string) =>
      [...container.querySelectorAll(".face-actions button")].find(
        (b) => b.textContent === glyph
      ) as HTMLButtonElement | undefined;
    expect(btn("★")!.disabled).toBe(true);
    expect(btn("★")!.title).toMatch(/not available/);
    expect(btn("◈")!.disabled).toBe(true);
    expect(btn("◈")!.title).toMatch(/not available/);
  });
});