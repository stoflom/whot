// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #534 (re-opened) — the touched-only delta pipeline, end to end:
// a merge delta carrying ONLY the target row, the moved faces and
// `removed=[source]` (the real backend's shape — the gui-mock
// returns full snapshots and cannot exercise this) must drop the
// source from the snapshot AND from the built tree, and a move
// delta must re-file the person. Run: npm test (vitest run)
// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useSnapshotSync } from "./useSnapshotSync";
import { buildTree } from "./treeIndex";
import type { Delta, Face, Person, Snapshot } from "./api";

vi.mock("./api", async (importOriginal) => {
  const mod = (await importOriginal()) as typeof import("./api");
  return {
    ...mod,
    getSnapshot: vi.fn(),
    getDataVersion: vi.fn(),
    getImportInfo: vi.fn(),
  };
});
import * as api from "./api";

const getSnapshot = api.getSnapshot as ReturnType<typeof vi.fn>;

const person = (id: number, name: string, groups: string[], total: number): Person =>
  ({
    id,
    name,
    state: "created",
    note: null,
    primary_face_id: null,
    primary_pinned: 0,
    created_at: "",
    groups,
    counts: { total, provisional: total, confirmed: 0, rejected: 0 },
  }) as Person;

const face = (id: number, person_id: number): Face =>
  ({
    id,
    image_id: 1,
    person_id,
    x: 0,
    y: 0,
    w: 10,
    h: 12,
    name: `f${id}`,
    seq: id,
    description: null,
    confidence: 1,
    link_status: "provisional",
    state: "detected",
    rotation: 0,
    inversion: "none",
  }) as Face;

const snapshot = (version: number, persons: Person[], faces: Face[]): Snapshot =>
  ({
    version,
    persons,
    faces,
    images: [],
    imports: [],
    settings: {
      cluster_threshold: 0.4,
      det_threshold: 0.51,
      refcrop_n: 5,
      face_filter: "all",
      cluster_group: "description",
      merge_name_distance: 2,
      merge_suffix_aliases: [],
      image_viewer: "",
      directory_viewer: "",
    },
  }) as Snapshot;

const treeIds = (persons: Person[]) => {
  const walk = (n: ReturnType<typeof buildTree>, out: number[] = []): number[] => {
    out.push(...n.personIds);
    for (const c of n.children) walk(c, out);
    return out;
  };
  return walk(buildTree(persons));
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("touched-only delta pipeline (#534 re-opened)", () => {
  it("a merge delta drops the source from the snapshot and the tree", async () => {
    const source = person(1, "Johan (Sandrivier)", ["Vriende|Sandrivier"], 3);
    const target = person(2, "Johan vd Walt", ["Vriende|Sandrivier"], 2);
    getSnapshot.mockResolvedValue(
      snapshot(1, [source, target], [face(10, 1), face(11, 1), face(12, 1), face(20, 2), face(21, 2)]),
    );
    const { result } = renderHook(() => useSnapshotSync());
    await waitFor(() => expect(result.current.snap?.version).toBe(1));
    expect(treeIds(result.current.snap!.persons).sort()).toEqual([1, 2]);

    // the real backend's touched-only delta: only the target row,
    // all five faces moved + confirmed, removed=[source]
    const moved = [face(10, 2), face(11, 2), face(12, 2), face(20, 2), face(21, 2)].map((f) => ({
      ...f,
      link_status: "confirmed",
    }));
    const mergedTarget = { ...target, counts: { total: 5, provisional: 0, confirmed: 5, rejected: 0 } };
    const delta: Delta = {
      version: 2,
      base: 1,
      drifted: false,
      persons: [mergedTarget],
      faces: moved,
      removed: [1],
      removedFaces: [],
    };
    act(() => result.current.applyDelta(delta));

    expect(result.current.snap?.persons.map((p) => p.id)).toEqual([2]);
    expect(result.current.snap?.persons[0].counts.total).toBe(5);
    expect(treeIds(result.current.snap!.persons)).toEqual([2]);
    expect(result.current.snap?.version).toBe(2);
  });

  it("a move delta re-files the person in the tree", async () => {
    const p = person(1, "Ann", ["GroupA"], 1);
    getSnapshot.mockResolvedValue(snapshot(1, [p], [face(10, 1)]));
    const { result } = renderHook(() => useSnapshotSync());
    await waitFor(() => expect(result.current.snap?.version).toBe(1));
    const delta: Delta = {
      version: 2,
      base: 1,
      drifted: false,
      persons: [{ ...p, groups: ["GroupB"] }],
      removed: [],
      removedFaces: [],
    };
    act(() => result.current.applyDelta(delta));
    const tree = buildTree(result.current.snap!.persons);
    expect(tree.children.map((c) => c.name)).toEqual(["GroupB"]);
    expect(tree.children[0].personIds).toEqual([1]);
  });
});
