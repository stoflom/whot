// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// (§4.58) — the Delete action is reachable from EVERY face
// surface: the face card's action row (the §4.14 effective scope — the
// scope wiring itself lives in App and is pinned there), the cluster
// header (the whole group, ✓/✕ parity) and the Edit dialog (its
// current scope); the face context menu's Delete is pinned in
// menus.test.ts and the live wiring in the gui-mock suite (C85).
// This suite pins the three component-level surfaces + the Reject
// wording rule: Reject rejects the LINK to the person (the faces move
// onto rejected cluster persons, recoverable) — never "the face".
// Run: npm test (vitest run; jsdom pragma — mounted components)
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import FaceCard from "./FaceCard";
import FaceGrid, { type Section } from "./FaceGrid";
import EditDialog from "./EditDialog";
import type { Face, Person } from "../api";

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

// a KNOWN, named person for the face fixture (#480: the ✕ needs an
// identity claim in the group to be offered)
const ALICE: Person = {
  id: 4,
  name: "Alice",
  state: "live",
  note: null,
  primary_face_id: null,
  primary_pinned: 0,
  created_at: "",
  groups: [],
  counts: { total: 1, provisional: 1, confirmed: 0, rejected: 0 },
} as Person;

const cardProps = (f: Face, over: Partial<React.ComponentProps<typeof FaceCard>> = {}) => ({
  face: f,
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

describe("face card Delete (#411, §4.58)", () => {
  it("the card carries a Delete button that discards the card's id — and it renders even for a rejected face (Delete addresses the link's bin too)", () => {
    const calls: number[] = [];
    for (const status of ["provisional", "rejected"] as const) {
      cleanup();
      const f = face({ status });
      const { container } = render(
        <FaceCard {...cardProps(f, { onDelete: (id) => calls.push(id) })} />
      );
      const del = [...container.querySelectorAll(".face-actions button")].find(
        (b) => b.textContent === "🗑" // §4.61: icon-only Delete
      ) as HTMLButtonElement;
      expect(del, `no Delete button for a ${status} card`).toBeTruthy();
      fireEvent.click(del);
    }
    expect(calls).toEqual([1, 1]);
  });

  it("the Delete tooltip says PERMANENT; the ✕ tooltip rejects the LINK to the person, not the face", () => {
    const { container } = render(<FaceCard {...cardProps(face())} />);
    const btns = [...container.querySelectorAll(".face-actions button")];
    const del = btns.find((b) => b.textContent === "🗑") as HTMLButtonElement;
    const rej = btns.find((b) => b.textContent === "✕") as HTMLButtonElement;
    expect(del.title).toMatch(/permanently discards/);
    expect(rej.title).toMatch(/link to the person/);
    expect(rej.title).toMatch(/recoverable/);
    // the Reject tooltip must not read as "the face is rejected"
    expect(rej.title).not.toMatch(/^Reject face/);
  });
});

describe("cluster header Delete (#411, §4.58)", () => {
  const noop = () => {};
  const gridProps = (
    section: Section,
    over: { onDeleteGroup?: (ids: number[]) => void; persons?: Map<number, Person> } = {}
  ) => ({
    sections: [section],
    sel: new Set<number>(),
    inFlight: new Set<number>(),
    faceDropTarget: null,
    prefix: [0, 1000],
    faces: new Map([[section.faceIds[0], face({ id: section.faceIds[0] })]]),
    // the section's face sits on ALICE (a known, named person) — the
    // header's ✕ needs an identity claim in the group (#480)
    persons: over.persons ?? new Map([[4, ALICE]]),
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

  it("the header's Delete runs the WHOLE group (all its faceIds — ✓/✕ parity), no confirmation", () => {
    const section: Section = { key: "k", title: "Unknown1", faceIds: [7, 8] };
    const calls: number[][] = [];
    const { container } = render(
      <FaceGrid {...gridProps(section, { onDeleteGroup: (ids) => calls.push(ids) })} />
    );
    const del = [...container.querySelectorAll(".face-section-header button")].find(
      (b) => b.textContent === "🗑" // §4.61: icon-only Delete
    ) as HTMLButtonElement;
    expect(del, "no Delete button on the cluster header").toBeTruthy();
    fireEvent.click(del!);
    expect(calls).toEqual([[7, 8]]);
    expect(del.title).toMatch(/permanently discards/);
  });

  it("the header's ✕ tooltip rejects the group's LINKS — the faces move onto rejected cluster persons", () => {
    const section: Section = { key: "k", title: "Unknown1", faceIds: [7] };
    const { container } = render(<FaceGrid {...gridProps(section)} />);
    const rej = [...container.querySelectorAll(".face-section-header button")].find(
      (b) => b.textContent === "✕"
    ) as HTMLButtonElement;
    expect(rej.title).toMatch(/rejects their links/);
    expect(rej.title).toMatch(/recoverable/);
  });

  it("#480: the header's ✕ greys out when the group holds no known-person faces", () => {
    // an UnknownN group's faces carry no identity claim — the backend
    // skips them per face (defence in depth); the header greys out
    // with copy instead of offering a no-op reject
    const section: Section = { key: "k", title: "Unknown1", faceIds: [7] };
    const { container } = render(
      <FaceGrid
        {...gridProps(section, { persons: new Map([[4, { ...ALICE, name: "Unknown1" } as Person]]) })}
      />
    );
    const rej = [...container.querySelectorAll(".face-section-header button")].find(
      (b) => b.textContent === "✕"
    ) as HTMLButtonElement;
    expect(rej.disabled).toBe(true);
    expect(rej.title).toMatch(/known-person link/);
    expect(rej.title).toMatch(/assign them to a person instead/);
  });
});

describe("Edit dialog Delete (#411, §4.58)", () => {
  const renderDialog = (over: {
    defaultScope?: "card" | "group" | "selection";
    onDelete?: (scope: "card" | "group" | "selection") => void;
  } = {}) =>
    render(
      <EditDialog
        defaultScope={over.defaultScope ?? "selection"}
        counts={{ card: 1, group: 2, selection: 3 }}
        rejected={{ card: false, group: false, selection: false }}
        prefills={{ card: {}, group: {}, selection: {} }}
        persons={[]}
        pathOptions={[]}
        descOptions={[]}
        onDone={() => {}}
        onReject={() => {}}
        onDelete={over.onDelete ?? (() => {})}
        onCancel={() => {}}
      />
    );

  // §4.61: icon-only action buttons — glyph OR tooltip name
  const actionBtn = (label: string): HTMLElement => {
    const b = [...document.querySelectorAll(".edit-dialog .dialog-actions button")].find(
      (x) =>
        x.textContent === label ||
        (x.getAttribute("title") ?? "").startsWith(`${label} —`)
    );
    if (!b) throw new Error(`no ${label} button`);
    return b as HTMLElement;
  };

  it("the dialog carries a Delete button that runs the CURRENT scope", () => {
    const calls: string[] = [];
    renderDialog({ onDelete: (s) => calls.push(s) });
    const del = actionBtn("Delete");
    expect(del.title).toMatch(/permanently discards/);
    fireEvent.click(del);
    expect(calls).toEqual(["selection"]);
    cleanup();
    renderDialog({
      defaultScope: "group",
      onDelete: (s) => calls.push(s),
    });
    fireEvent.click(actionBtn("Delete"));
    expect(calls).toEqual(["selection", "group"]);
  });

  it("the intro and the Reject tooltip say the LINKS are rejected — Delete is the permanent one", () => {
    renderDialog();
    const intro = document.querySelector(".edit-dialog p.dim")!;
    expect(intro.textContent).toMatch(/Reject.*links/);
    expect(intro.textContent).toMatch(/Delete.*permanently/);
    const rej = actionBtn("Reject");
    expect(rej.title).toMatch(/links to the persons are rejected/);
    expect(rej.title).toMatch(/nothing is deleted/);
  });
});