// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #548 — the cluster-heading score filter: enabling seeds from the
// last-used setting, edits save last-used without touching other
// enabled clusters, header actions act on the visible subset, and
// Similarity falls back to Confidence where scores are unavailable.
// Run: npm test (vitest run; jsdom pragma — mounted components)
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import FaceGrid, { type Section } from "./FaceGrid";
import type { Face, MatchAcc, Person } from "../api";
import type { ScoreFilter } from "../scoreFilter";

vi.mock("../hooks", () => ({ useFaceImage: () => null }));

afterEach(cleanup);

const face = (id: number, confidence: number): Face =>
  ({
    id,
    image_id: 1,
    person_id: 1,
    x: 0, y: 0, w: 1, h: 1,
    name: `f${id}`,
    seq: id,
    description: "beard",
    confidence,
    link_status: "confirmed",
    state: "detected",
    rotation: 0,
    inversion: "none",
    import_id: null,
    created_at: "",
  }) as Face;

const person = (id: number): Person =>
  ({
    id,
    name: `Person${id}`,
    state: "created",
    note: null,
    primary_face_id: null,
    primary_pinned: 0,
    created_at: "",
    groups: ["Accepted"],
    counts: { total: 3, provisional: 0, confirmed: 3, rejected: 0 },
  }) as Person;

const sections: Section[] = [
  { key: "pd-1-beard", title: "beard", faceIds: [1, 2, 3] },
  { key: "pd-1-hat", title: "hat", faceIds: [4, 5] },
];
const faces = new Map<number, Face>([
  [1, face(1, 0.9)],
  [2, face(2, 0.4)],
  [3, face(3, 0.2)],
  [4, face(4, 0.95)],
  [5, face(5, 0.1)],
]);
const matchAcc = new Map<number, MatchAcc>([
  [1, { sim: 0.8, mean: 0.7 }],
  [2, { sim: 0.6, mean: 0.5 }],
  [3, { sim: 0.3, mean: 0.2 }],
  [4, { sim: 0.9, mean: 0.8 }],
  [5, { sim: 0.1, mean: 0.05 }],
]);

type GridOver = Partial<React.ComponentProps<typeof FaceGrid>>;
const renderGrid = (over: GridOver = {}) => {
  const onScoreFilterChange = vi.fn();
  const utils = render(
    <FaceGrid
      sections={sections}
      sel={new Set<number>()}
      inFlight={new Set<number>()}
      faceDropTarget={null}
      prefix={[0, 100, 200]}
      faces={faces}
      persons={new Map([[1, person(1)]])}
      primaryFaceId={null}
      matchAcc={matchAcc}
      similarityAvailable
      filterScope="person:1"
      scoreFilter={{ metric: "similarity", op: ">", value: 50 }}
      onScoreFilterChange={onScoreFilterChange}
      onOpen={() => {}}
      onContextMenu={() => {}}
      onToggle={() => {}}
      onSelectOne={() => {}}
      onRangeSelect={() => {}}
      onToggleMany={() => {}}
      onPrimary={() => {}}
      onRefcrop={() => {}}
      onReject={() => {}}
      onDelete={() => {}}
      onAccept={() => {}}
      onAcceptGroup={() => {}}
      onRejectGroup={() => {}}
      onDeleteGroup={() => {}}
      onRematchGroup={() => {}}
      onEditCard={() => {}}
      onEditGroup={() => {}}
      onFaceDragStart={() => {}}
      onFaceDragEnd={() => {}}
      onFaceDragOver={() => {}}
      onFaceDragLeave={() => {}}
      onFaceDropOnCard={() => {}}
      {...over}
    />,
  );
  return { ...utils, onScoreFilterChange };
};

const header = (container: HTMLElement, key: string) =>
  container.querySelector<HTMLElement>(`.face-section[data-section-key="${key}"] .face-section-header`)!;
const cards = (container: HTMLElement, key: string) =>
  [...container.querySelectorAll(`.face-section[data-section-key="${key}"] .face-card`)]
    .map((c) => c.getAttribute("data-face-id"));
const enableSwitch = (container: HTMLElement, key: string) =>
  header(container, key).querySelector<HTMLInputElement>(".score-filter-enable input")!;

describe("cluster-heading score filter (#548)", () => {
  it("disabled by default: all faces render, controls greyed", () => {
    const { container } = renderGrid();
    expect(cards(container, "pd-1-beard")).toEqual(["1", "2", "3"]);
    expect(header(container, "pd-1-beard").querySelector(".face-section-count")!.textContent)
      .toBe("3 face(s)");
    const value = header(container, "pd-1-beard").querySelector<HTMLInputElement>(".score-filter-value")!;
    expect(value.disabled).toBe(true);
    expect(value.value).toBe("50"); // last-used preview
  });

  it("enabling seeds from last-used and filters the cards + header scope", () => {
    const accept = vi.fn();
    const { container } = renderGrid({ onAcceptGroup: accept });
    fireEvent.click(enableSwitch(container, "pd-1-beard"));
    // Similarity > 50%: faces 1 (80%) and 2 (60%) pass, 3 (30%) does not
    expect(cards(container, "pd-1-beard")).toEqual(["1", "2"]);
    expect(header(container, "pd-1-beard").querySelector(".face-section-count")!.textContent)
      .toBe("2 of 3 face(s)");
    fireEvent.click(header(container, "pd-1-beard").querySelector(".sec-accept")!);
    expect(accept).toHaveBeenCalledWith([1, 2]);
  });

  it("editing an enabled cluster updates its filter and last-used, not other clusters", () => {
    const { container, onScoreFilterChange } = renderGrid();
    fireEvent.click(enableSwitch(container, "pd-1-beard"));
    fireEvent.click(enableSwitch(container, "pd-1-hat"));
    // beard: switch metric to Confidence (was Similarity > 50%)
    const metricBtns = header(container, "pd-1-beard").querySelectorAll(".score-filter-seg button");
    fireEvent.click(metricBtns[1]); // Confidence
    expect(onScoreFilterChange).toHaveBeenCalledWith({
      metric: "confidence", op: ">", value: 50,
    } as ScoreFilter);
    // beard now Confidence > 50%: faces 1 (90%) and 2 (40% no) → only 1
    expect(cards(container, "pd-1-beard")).toEqual(["1"]);
    // hat keeps its own Similarity > 50%: face 4 (90%) only, not 5 (10%)
    expect(cards(container, "pd-1-hat")).toEqual(["4"]);
  });

  it("disabling then re-enabling picks up the newer last-used setting", () => {
    const { container, rerender, onScoreFilterChange } = renderGrid();
    fireEvent.click(enableSwitch(container, "pd-1-beard"));
    const value = header(container, "pd-1-beard").querySelector<HTMLInputElement>(".score-filter-value")!;
    fireEvent.change(value, { target: { value: "20" } });
    expect(onScoreFilterChange).toHaveBeenLastCalledWith({
      metric: "similarity", op: ">", value: 20,
    } as ScoreFilter);
    fireEvent.click(enableSwitch(container, "pd-1-beard")); // disable
    expect(cards(container, "pd-1-beard")).toEqual(["1", "2", "3"]);
    // App would now hold the new last-used; re-render with it, then
    // enable again (> 20%: all three pass)
    rerender(
      <FaceGrid
        sections={sections}
        sel={new Set<number>()}
        inFlight={new Set<number>()}
        faceDropTarget={null}
        prefix={[0, 100, 200]}
        faces={faces}
        persons={new Map([[1, person(1)]])}
        primaryFaceId={null}
        matchAcc={matchAcc}
        similarityAvailable
        filterScope="person:1"
        scoreFilter={{ metric: "similarity", op: ">", value: 20 }}
        onScoreFilterChange={onScoreFilterChange}
        onOpen={() => {}}
        onContextMenu={() => {}}
        onToggle={() => {}}
        onSelectOne={() => {}}
        onRangeSelect={() => {}}
        onToggleMany={() => {}}
        onPrimary={() => {}}
        onRefcrop={() => {}}
        onReject={() => {}}
        onDelete={() => {}}
        onAccept={() => {}}
        onAcceptGroup={() => {}}
        onRejectGroup={() => {}}
        onDeleteGroup={() => {}}
        onRematchGroup={() => {}}
        onEditCard={() => {}}
        onEditGroup={() => {}}
        onFaceDragStart={() => {}}
        onFaceDragEnd={() => {}}
        onFaceDragOver={() => {}}
        onFaceDragLeave={() => {}}
        onFaceDropOnCard={() => {}}
      />,
    );
    fireEvent.click(enableSwitch(container, "pd-1-beard"));
    expect(cards(container, "pd-1-beard")).toEqual(["1", "2", "3"]);
  });

  it("0 matches disables group actions and shows the empty line", () => {
    const { container } = renderGrid({
      scoreFilter: { metric: "confidence", op: ">", value: 99 },
    });
    fireEvent.click(enableSwitch(container, "pd-1-beard"));
    expect(cards(container, "pd-1-beard")).toEqual([]);
    expect(
      container.querySelector('.face-section[data-section-key="pd-1-beard"] .score-filter-empty'),
    ).toBeTruthy();
    const accept = header(container, "pd-1-beard").querySelector<HTMLButtonElement>(".sec-accept")!;
    const del = header(container, "pd-1-beard").querySelector<HTMLButtonElement>(".sec-delete")!;
    expect(accept.disabled).toBe(true);
    expect(del.disabled).toBe(true);
  });

  it("without similarity scores the Similarity option disables and enabling falls back to Confidence", () => {
    const { container } = renderGrid({
      matchAcc: undefined,
      similarityAvailable: false,
    });
    const simBtn = header(container, "pd-1-beard").querySelectorAll(".score-filter-seg button")[0]!;
    expect((simBtn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(enableSwitch(container, "pd-1-beard"));
    // last-used Similarity > 50% falls back to Confidence > 50%:
    // faces 1 (90%) and 2 (40% no) → only 1
    expect(cards(container, "pd-1-beard")).toEqual(["1"]);
  });
});
