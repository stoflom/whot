// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #540 — the per-group merge confirmation: one row per participating
// cluster, the target picker scoped to the group's members (a merge
// never crosses groups — John1↔John2, never Peter1), the default
// target is the member with the most faces, chips set the target,
// faceless rows are left as-is, cancel/Esc close without confirming.
// Run: npm test (vitest run; jsdom pragma).
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import MergeGroupsDialog, { type MergeGroupRow } from "./MergeGroupsDialog";
import type { Person, PersonCounts } from "../api";

afterEach(cleanup);

const P = (id: number, name: string, counts?: Partial<PersonCounts>): Person => ({
  id,
  name,
  state: "scanned",
  note: null,
  primary_face_id: null,
  primary_pinned: 0,
  created_at: "2026-01-01T00:00:00",
  groups: [],
  counts: { total: 3, provisional: 1, confirmed: 2, rejected: 0, ...counts },
});

const row = (key: string, sources: Person[], candidates: Person[]): MergeGroupRow => ({
  key,
  label: sources[0]?.name ?? key,
  sources,
  candidates,
});

const mergeBtn = (container: ParentNode) =>
  [...container.querySelectorAll(".merge-foot button")].find(
    (b) => b.textContent === "merge",
  ) as HTMLButtonElement;

describe("MergeGroupsDialog (#540)", () => {
  it("renders one row per group and confirms one plan entry per mergeable group", () => {
    const onConfirm = vi.fn();
    const a = P(1, "jane doe", { total: 5 });
    const b = P(2, "jane doe 2", { total: 2 });
    const c = P(3, "john smith", { total: 4 });
    const d = P(4, "john smite", { total: 1 });
    const { container } = render(
      <MergeGroupsDialog
        rows={[row("jane", [a, b], [a, b]), row("john", [c, d], [c, d])]}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );
    expect(container.querySelectorAll(".merge-cluster")).toHaveLength(2);
    expect(mergeBtn(container).disabled).toBe(false);
    fireEvent.click(mergeBtn(container));
    const plan = onConfirm.mock.calls[0][0] as { sourceIds: number[]; targetId: number }[];
    expect(plan).toHaveLength(2);
    // the default target is the member with the most faces — and it
    // leaves the moving set (its own faces stay put)
    expect(plan[0]).toEqual({ sourceIds: [2], targetId: 1 });
    expect(plan[1]).toEqual({ sourceIds: [4], targetId: 3 });
  });

  it("the target picker is scoped to the group — a dissimilar name resolves to nothing (#540)", () => {
    const onConfirm = vi.fn();
    const a = P(1, "jane doe", { total: 5 });
    const b = P(2, "jane doe 2", { total: 2 });
    const { container } = render(
      <MergeGroupsDialog
        rows={[row("jane", [a, b], [a, b])]}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );
    const input = container.querySelector(".merge-target-row input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "peter pan" } });
    expect(screen.getByText(/no member of this group named/)).toBeDefined();
    expect(mergeBtn(container).disabled).toBe(true);
    fireEvent.click(mergeBtn(container));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("clicking a source chip sets that row's target", () => {
    const a = P(1, "jane doe", { total: 5 });
    const b = P(2, "jane doe 2", { total: 2 });
    const { container } = render(
      <MergeGroupsDialog
        rows={[row("jane", [a, b], [a, b])]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const chips = [...container.querySelectorAll(".merge-chips button")];
    fireEvent.click(chips[1]); // pick "jane doe 2" as the target
    const picked = container.querySelector(".merge-chip-picked");
    expect(picked?.textContent).toContain("jane doe 2");
  });

  it("a faceless group is left as-is and cannot be confirmed", () => {
    const a = P(1, "jane doe", { total: 0 });
    const b = P(2, "jane doe 2", { total: 0 });
    const { container } = render(
      <MergeGroupsDialog
        rows={[row("jane", [a, b], [a, b])]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText(/no faces to move/)).toBeDefined();
    expect(mergeBtn(container).disabled).toBe(true);
  });

  it("cancel closes without confirming (⊘ and Esc)", () => {
    const onCancel = vi.fn();
    const a = P(1, "jane doe");
    const b = P(2, "jane doe 2");
    const { container } = render(
      <MergeGroupsDialog
        rows={[row("jane", [a, b], [a, b])]}
        onConfirm={vi.fn()}
        onCancel={onCancel}
      />,
    );
    fireEvent.click(container.querySelector(".merge-foot button.cancel")!);
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(2);
  });
});