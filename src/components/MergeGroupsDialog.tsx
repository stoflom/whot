// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import type { Person } from "../api";
import { realGroups } from "../groupList";
import NameTypeahead from "./NameTypeahead";
import Dialog from "./Dialog";

// gui-design §4.28 (#540) — the PER-GROUP merge confirmation: the
// triage route's `Merge into…` step. One row per participating cluster;
// each row picks its OWN target — restricted to that cluster's ticked
// members, so a merge never crosses groups and dissimilar names never
// land in one merge (John1 combines with John2, never with Peter1).
// The single-target shared dialog (MergeIntoDialog) stays the manual
// tree-path confirmation. Merging is destructive (no undo): sources are
// emptied and deleted once their last face moves; faces are never
// deleted (§4.13).

/** one group row — the cluster's ticked set and its allowed targets */
export interface MergeGroupRow {
  /** cluster identity — stable key while the dialog is open */
  key: string;
  /** display label (the cluster's first member's spelling) */
  label: string;
  /** the persons to merge away — the resolved target leaves the set */
  sources: Person[];
  /** allowed targets — the cluster's members; the picker is scoped here */
  candidates: Person[];
}

/** the confirmed plan — one entry per mergeable group, target excluded */
export interface MergeGroupPlan {
  sourceIds: number[];
  targetId: number;
}

interface Props {
  rows: MergeGroupRow[];
  onConfirm: (plan: MergeGroupPlan[]) => void;
  onCancel: () => void;
}

/** the default target of a row — the candidate with the most faces,
    tie: the lowest id (the natural pick; the user may still change it) */
const defaultTarget = (row: MergeGroupRow): Person | null =>
  row.candidates.length === 0
    ? null
    : [...row.candidates].sort(
        (a, b) => b.counts.total - a.counts.total || a.id - b.id,
      )[0];

export default function MergeGroupsDialog({ rows, onConfirm, onCancel }: Props) {
  // one target name per row — seeded with the default (the rows are
  // fixed while the dialog is open, so the seed runs once)
  const [names, setNames] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const r of rows) init[r.key] = defaultTarget(r)?.name ?? "";
    return init;
  });
  const setName = (key: string, v: string) =>
    setNames((prev) => ({ ...prev, [key]: v }));

  // Esc cancels — this dialog owns Esc while it is open (the triage
  // dialog hands its Esc over via escActive)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);

  // resolve every row: exact spelling first, then case-insensitive —
  // the target must be an EXISTING member of the group's candidates
  // (the picker only offers them, a typed dissimilar name resolves to
  // nothing and the row stays unmergeable)
  const resolved = rows.map((row) => {
    const trimmed = (names[row.key] ?? "").trim();
    const target =
      row.candidates.find((p) => p.name === trimmed) ??
      row.candidates.find((p) => p.name.toLowerCase() === trimmed.toLowerCase()) ??
      null;
    const moving = target ? row.sources.filter((p) => p.id !== target.id) : row.sources;
    const faceCount = moving.reduce((a, p) => a + p.counts.total, 0);
    const mergeable = target != null && moving.length > 0 && faceCount > 0;
    return { row, target, moving, faceCount, mergeable };
  });

  const mergeable = resolved.filter((r) => r.mergeable);
  const totalFaces = mergeable.reduce((a, r) => a + r.faceCount, 0);

  const confirm = () => {
    if (mergeable.length === 0) return;
    onConfirm(
      mergeable.map((r) => ({
        sourceIds: r.moving.map((p) => p.id),
        targetId: r.target!.id,
      })),
    );
  };

  return (
    <Dialog
      label={mergeable.length > 1 ? `Merge ${mergeable.length} groups` : "Merge group"}
      onBackdrop={onCancel}
    >
      <div className="dialog merge-dialog">
        <h3>
          {mergeable.length > 1
            ? `Merge ${mergeable.length} groups`
            : "Merge group"}
        </h3>
        <p className="dim">
          Each group merges into <b>its own</b> target — pick one per
          group; the target is a member of that group's ticked set, so a
          merge <b>never crosses groups</b>. Sources are emptied and
          deleted once their last face moves, and faceless sources are
          removed with the merge; rejected faces keep their status;
          <b>no undo</b> — faces themselves are never deleted.
          {mergeable.length < resolved.length && (
            <>
              {" "}
              {resolved.length - mergeable.length} group(s) below cannot
              move and will be left as-is.
            </>
          )}
        </p>
        {/* the group list scrolls under the same viewport cap as the
            triage list (the groups can be many) */}
        <div className="merge-list merge-groups-list">
          {resolved.map(({ row, target, moving, faceCount, mergeable: ok }) => {
            const trimmed = (names[row.key] ?? "").trim();
            return (
              <div className="merge-cluster" key={row.key}>
                <div className="merge-cluster-head">
                  <b>{row.label}</b>
                  <span className="dim">
                    {row.sources.length} source(s) · {faceCount} face(s) →{" "}
                    {target?.name ?? "…"}
                  </span>
                </div>
                <div className="merge-groups-body">
                  {/* the source chips are selectable — clicking one sets
                      this row's target (the same resolution as the
                      picker); the resolved target's chip stays selected */}
                  <div className="merge-chips">
                    {row.sources.map((p) => (
                      <button
                        type="button"
                        className={`ev-chip${p.id === target?.id ? " merge-chip-picked" : ""}`}
                        key={p.id}
                        title={`${realGroups(p.groups).join(", ") || "(no group)"} — ${p.counts.total} face(s)`}
                        onClick={() => setName(row.key, p.name)}
                      >
                        {p.name} · {p.counts.total}f
                      </button>
                    ))}
                  </div>
                  <div className="merge-target-row">
                    <label>
                      Merge into
                      <NameTypeahead
                        value={names[row.key] ?? ""}
                        onChange={(v) => setName(row.key, v)}
                        persons={row.candidates}
                        title="Target — one of this group's members; a merge never crosses groups"
                        onPick={(p) => setName(row.key, p.name)}
                      />
                    </label>
                    {target == null && trimmed !== "" && (
                      <span className="dim merge-note">
                        no member of this group named “{trimmed}” — pick a
                        ticked member of the group
                      </span>
                    )}
                    {ok && (
                      <span className="dim merge-note">
                        {faceCount} face(s) across {moving.length} person(s)
                        move to {target?.name}
                        {moving.filter((p) => p.counts.total === 0).length > 0 &&
                          ` · ${moving.filter((p) => p.counts.total === 0).length} faceless source(s) removed`}
                      </span>
                    )}
                    {!ok && target != null && moving.length === 0 && (
                      <span className="dim merge-note">
                        the target is the only ticked member — nothing to move
                      </span>
                    )}
                    {!ok && target != null && moving.length > 0 && faceCount === 0 && (
                      <span className="dim merge-note">
                        no faces to move — this group is left as-is
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <div className="merge-foot">
          <span className="dim">
            {mergeable.length === 0
              ? "no group can move — pick a target with faces in at least one group"
              : `${mergeable.length} group(s) · ${totalFaces} face(s) ready`}
          </span>
          <span className="merge-spacer" />
          <button
            className="secondary cancel"
            onClick={onCancel}
            title="cancel — close without doing anything (same as Esc)"
            aria-label="cancel"
          >
            ⊘
          </button>
          <button
            className="bad"
            disabled={mergeable.length === 0}
            onClick={confirm}
            title={
              mergeable.length === 0
                ? "pick a target with faces in at least one group"
                : `merge ${mergeable.length} group(s) — no undo`
            }
          >
            merge
          </button>
        </div>
      </div>
    </Dialog>
  );
}