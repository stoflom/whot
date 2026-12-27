// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the anchored Merge Similar route (the person detail
// panel): the same §4.28 triage dialog scoped to ONE person (only its
// cluster is listed, titled `Similar to "name"`, the empty state names
// the person) and the pane's trigger button (always rendered; disabled
// not hidden — for RejectedN/UnknownN system persons, with
// a why-tooltip; the suite also pins the pane's action buttons
// to icon + text: ✓ Update person, ✕ Remove person, ⧉ Merge similar).
// Run: npm test (vitest run; jsdom pragma).
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import DetailPane from "./DetailPane";
import MergeSimilarDialog from "./MergeSimilarDialog";
import type { Person, PersonCounts, Settings } from "../api";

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

const SETTINGS: Settings = {
  cluster_threshold: 0.5,
  det_threshold: 0.51,
  refcrop_n: 5,
  face_filter: "all",
  cluster_group: "description",
  merge_name_distance: 2,
  merge_suffix_aliases: [],
  image_viewer: "",
  directory_viewer: "",
};

// two clusters: the seq-suffix pair (jane doe / jane doe 2) and the
// edit-distance pair (john smith / john smite); "smith" is a singleton
// (never listed)
const PERSONS: Person[] = [
  P(1, "jane doe"),
  P(2, "jane doe 2"),
  P(3, "smith"),
  P(4, "john smith"),
  P(5, "john smite"),
];

const memberNames = (c: ParentNode) =>
  [...c.querySelectorAll(".merge-name")].map((n) => n.textContent);

describe("MergeSimilarDialog anchored route (#287)", () => {
  it("anchorId lists ONLY the anchor's cluster and titles the dialog after the person", () => {
    const { container } = render(
      <MergeSimilarDialog
        persons={PERSONS}
        settings={SETTINGS}
        anchorId={1}
        onSaveSettings={vi.fn()}
        onMergeGroups={vi.fn()}
        onApplyGroup={vi.fn()}
        onRename={vi.fn()}
        onClose={vi.fn()}
        escActive
      />
    );
    expect(screen.getByText("Similar to “jane doe”")).toBeDefined();
    // the seq-suffix neighbour is in; the edit-distance cluster is out
    expect(memberNames(container).sort()).toEqual(["jane doe", "jane doe 2"]);
  });

  it("no anchorId keeps the tree route: every cluster, the original title", () => {
    const { container } = render(
      <MergeSimilarDialog
        persons={PERSONS}
        settings={SETTINGS}
        onSaveSettings={vi.fn()}
        onMergeGroups={vi.fn()}
        onApplyGroup={vi.fn()}
        onRename={vi.fn()}
        onClose={vi.fn()}
        escActive
      />
    );
    expect(screen.getByText("Merge Similar Persons")).toBeDefined();
    expect(memberNames(container).sort()).toEqual([
      "jane doe",
      "jane doe 2",
      "john smite",
      "john smith",
    ]);
  });

  it("an anchor with no similar names gets the named empty state", () => {
    render(
      <MergeSimilarDialog
        persons={PERSONS}
        settings={SETTINGS}
        anchorId={3}
        onSaveSettings={vi.fn()}
        onMergeGroups={vi.fn()}
        onApplyGroup={vi.fn()}
        onRename={vi.fn()}
        onClose={vi.fn()}
        escActive
      />
    );
    expect(screen.getByText("No names similar to “smith” under the current rule.")).toBeDefined();
  });
});

describe("DetailPane trigger (#287 / v13.1 #289)", () => {
  const mount = (person: Person, onMergeSimilar: (id: number) => void) =>
    render(
      <DetailPane
        person={person}
        refcrops={[]}
        snapshot={null}
        onOpenPrimary={vi.fn()}
        onRemoveRefcrop={vi.fn()}
        onMergeSimilar={onMergeSimilar}
      />
    );

  it("a named person gets the button; it fires with the person's id", () => {
    const onMergeSimilar = vi.fn();
    mount(P(1, "jane doe"), onMergeSimilar);
    const btn = screen.getByRole("button", { name: /merge similar/i }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(onMergeSimilar).toHaveBeenCalledWith(1);
  });

  it("system persons (UnknownN / RejectedN) get the button DISABLED, with a why-tooltip (v13.1/#289)", () => {
    for (const [name, tooltip] of [
      ["Unknown7", "An unknown cluster person can't be a merge target"],
      ["Rejected2", "A rejected cluster person can't be a merge target"],
    ]) {
      const { unmount } = mount(P(9, name), vi.fn());
      const btn = screen.getByRole("button", { name: /merge similar/i }) as HTMLButtonElement;
      expect(btn.disabled).toBe(true);
      expect(btn.getAttribute("title")).toBe(tooltip);
      unmount();
    }
  });

  it("the action buttons render icon + text: ✓ Update person, 🗑 Remove person, ⧉ Merge similar (v13.1/#289; v27.4/#412 — Remove wears the delete glyph)", () => {
    mount(P(1, "jane doe"), vi.fn());
    expect(screen.getByRole("button", { name: /update person/i }).textContent).toBe("✓ Update person");
    expect(screen.getByRole("button", { name: /remove person/i }).textContent).toBe("🗑 Remove person");
    expect(screen.getByRole("button", { name: /merge similar/i }).textContent).toBe("⧉ Merge similar");
  });
});

// #540 — the per-group merge step: ticks are cluster-scoped, the
// footer feeds ONE row per ready cluster, and a right-click never
// toggles a tick (the rows are plain divs with explicit checkboxes)
describe("per-group merge (#540)", () => {
  const renderTree = (onMergeGroups = vi.fn(), persons = PERSONS, settings = SETTINGS) =>
    render(
      <MergeSimilarDialog
        persons={persons}
        settings={settings}
        onSaveSettings={vi.fn()}
        onMergeGroups={onMergeGroups}
        onApplyGroup={vi.fn()}
        onRename={vi.fn()}
        onClose={vi.fn()}
        escActive
      />
    );
  const mergeBtn = (container: ParentNode) =>
    [...container.querySelectorAll(".merge-foot button")].find(
      (b) => b.textContent?.includes("Merge into"),
    ) as HTMLButtonElement;

  it("the footer Merge into… is disabled until a cluster has ≥2 ticks, then passes ONE row per ready cluster", () => {
    const onMergeGroups = vi.fn();
    const { container } = renderTree(onMergeGroups);
    expect(mergeBtn(container).disabled).toBe(true);
    // tick ONE member — still nothing to move into
    fireEvent.click(container.querySelectorAll(".merge-member input")[0]);
    expect(mergeBtn(container).disabled).toBe(true);
    // tick the cluster's second member — the group is ready
    fireEvent.click(container.querySelectorAll(".merge-member input")[1]);
    expect(mergeBtn(container).disabled).toBe(false);
    fireEvent.click(mergeBtn(container));
    expect(onMergeGroups).toHaveBeenCalledTimes(1);
    const rows = onMergeGroups.mock.calls[0][0] as { sources: Person[]; candidates: Person[] }[];
    expect(rows).toHaveLength(1);
    // the ticked members are BOTH the sources and the candidates —
    // a merge never crosses clusters (John1↔John2, never Peter1)
    expect(rows[0].sources.map((p) => p.id).sort()).toEqual([1, 2]);
    expect(rows[0].candidates.map((p) => p.id).sort()).toEqual([1, 2]);
  });

  it("ticks may span clusters — a cluster with a single tick does not take part", () => {
    const onMergeGroups = vi.fn();
    const { container } = renderTree(onMergeGroups);
    const boxes = [...container.querySelectorAll(".merge-member input")] as HTMLInputElement[];
    // clusters render sorted: [jane doe, jane doe 2], [john smith, john smite]
    fireEvent.click(boxes[0]); // jane doe — a single tick
    fireEvent.click(boxes[2]); // john smith
    fireEvent.click(boxes[3]); // john smite
    expect(mergeBtn(container).disabled).toBe(false);
    fireEvent.click(mergeBtn(container));
    const rows = onMergeGroups.mock.calls[0][0] as { label: string; sources: Person[] }[];
    expect(rows).toHaveLength(1);
    expect(rows[0].label).toBe("john smith");
    expect(rows[0].sources.map((p) => p.id).sort()).toEqual([4, 5]);
  });

  it("a right-click on a member row opens the menu WITHOUT toggling the tick; the row click toggles on the primary button only", () => {
    const { container } = renderTree();
    const row = container.querySelectorAll(".merge-member")[0];
    const box = row.querySelector("input") as HTMLInputElement;
    fireEvent.contextMenu(row);
    expect(document.querySelector(".ctx-menu")).not.toBeNull(); // the menu opened
    expect(box.checked).toBe(false); // the tick did NOT toggle
    fireEvent.click(row);
    expect(box.checked).toBe(true); // a primary row click toggles
    fireEvent.click(row, { button: 2 });
    expect(box.checked).toBe(true); // a non-primary click never toggles
  });

  it("the checkbox click toggles exactly once (no double-toggle through the row)", () => {
    const { container } = renderTree();
    const box = container.querySelectorAll(".merge-member input")[0] as HTMLInputElement;
    fireEvent.click(box);
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(box.checked).toBe(false);
  });

  it("clusters holding a merged target leave the list (processed groups, v34.1)", () => {
    const renderWith = (mergedTargetIds: number[]) =>
      render(
        <MergeSimilarDialog
          persons={PERSONS}
          settings={SETTINGS}
          mergedTargetIds={mergedTargetIds}
          onSaveSettings={vi.fn()}
          onMergeGroups={vi.fn()}
          onApplyGroup={vi.fn()}
          onRename={vi.fn()}
          onClose={vi.fn()}
          escActive
        />
      );
    const { container, rerender } = renderWith([]);
    expect(memberNames(container).sort()).toEqual([
      "jane doe",
      "jane doe 2",
      "john smite",
      "john smith",
    ]);
    // the jane group was merged into id 1 — its cluster (target +
    // residue) is gone, the john cluster stays
    rerender(
      <MergeSimilarDialog
        persons={PERSONS}
        settings={SETTINGS}
        mergedTargetIds={[1]}
        onSaveSettings={vi.fn()}
        onMergeGroups={vi.fn()}
        onApplyGroup={vi.fn()}
        onRename={vi.fn()}
        onClose={vi.fn()}
        escActive
      />,
    );
    expect(memberNames(container).sort()).toEqual(["john smite", "john smith"]);
  });

  it("ticks are pruned to the current clusters when the rule changes (#540)", () => {
    const persons: Person[] = [
      P(1, "jane doe"),
      P(2, "jane doe 2"),
      P(3, "john smith"),
      P(4, "john Smythe"), // edit distance 2 from "john smith"
    ];
    const dialog = (s: Settings) => (
      <MergeSimilarDialog
        persons={persons}
        settings={s}
        onSaveSettings={vi.fn()}
        onMergeGroups={vi.fn()}
        onApplyGroup={vi.fn()}
        onRename={vi.fn()}
        onClose={vi.fn()}
        escActive
      />
    );
    const { container, rerender } = render(dialog(SETTINGS)); // distance 2
    const boxes = [...container.querySelectorAll(".merge-member input")] as HTMLInputElement[];
    // the john pair clusters at distance 2 — tick both
    fireEvent.click(boxes[2]);
    fireEvent.click(boxes[3]);
    expect(boxes[2].checked).toBe(true);
    // distance 1: the pair no longer clusters — the stale ticks must
    // never ride along as unrelated sources
    rerender(dialog({ ...SETTINGS, merge_name_distance: 1 }));
    const names = [...container.querySelectorAll(".merge-name")].map((n) => n.textContent);
    expect(names).not.toContain("john smith");
    expect(container.querySelector(".merge-foot .dim")?.textContent).toContain(
      "select persons first",
    );
  });
});
