// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useState } from "react";
import type { Person } from "../api";
import NameTypeahead from "./NameTypeahead";
import { realGroups } from "../groupList";
import { isRejectedBin } from "../personNames";
import Dialog from "./Dialog";

// Shared merge confirmation (#88, gui-design §4.28). All three entry
// points feed it — context menu, drag-and-drop (target pre-filled) and
// the Merge Similar Persons review dialog. Merging is destructive (no
// undo), so a confirmation that spells out exactly what happens is
// mandatory, DnD included.

const UNKNOWN_RE = /^unknown/i;

/** #405 (§4.60): the merge-target candidates. `UnknownN` clusters and
    the reject-bin family are excluded (§4.28/§4.35/#266), and so are
    soft-deleted persons — they are out of sight everywhere else, so
    offering one here would resurrect it by accident. Pure so the rule
    is co-tested. */
export const mergeCandidates = <P extends Person>(persons: P[]): P[] =>
  persons.filter(
    (p) =>
      !UNKNOWN_RE.test(p.name) && !isRejectedBin(p.name) && p.state !== "deleted",
  );

interface Props {
  /** persons being merged away (may include the target itself) */
  sources: Person[];
  /** pre-filled target — the DnD drop person; user may still change it */
  defaultTarget?: Person | null;
  /** all persons — typeahead suggestions (UnknownN clusters, the
      reject-bin family RejectedN and soft-deleted persons excluded here
      — §4.28/§4.35, #266, §4.60/#405) */
  persons: Person[];
  onConfirm: (target: Person) => void;
  onCancel: () => void;
}

export default function MergeIntoDialog({ sources, defaultTarget, persons, onConfirm, onCancel }: Props) {

  // #266/§4.28: the reject-bin persons are refused as merge targets in
  // the backend too (validate_person_name reserves the family) — the
  // dialog mirrors that so the typeahead never offers them. #405: a
  // soft-deleted person is no candidate either (§4.60).
  const candidates = useMemo(() => mergeCandidates(persons), [persons]);
  const [name, setName] = useState(defaultTarget?.name ?? "");
  useEffect(() => {
    if (defaultTarget) setName(defaultTarget.name);
  }, [defaultTarget]);

  // exact spelling first, then case-insensitive (#87 v4.0 convention) —
  // the confirmed target must be an EXISTING person: merging into a new
  // name is a rename, which "Rename selection to…" does instead
  // Esc cancels — the topmost dialog owns Esc (stacked review dialog
  // hands its Esc to us via the escActive prop)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);

  const trimmed = name.trim();
  // #228 (F-L5): the target lookup is indexed once per candidates change
  // — the old double linear scan re-allocated a `.toLowerCase()` string
  // per person per keystroke
  const { byName, byLowerName } = useMemo(
    () => ({
      byName: new Map(candidates.map((p) => [p.name, p])),
      byLowerName: new Map(candidates.map((p) => [p.name.toLowerCase(), p])),
    }),
    [candidates]
  );
  const target =
    byName.get(trimmed) ?? byLowerName.get(trimmed.toLowerCase()) ?? null;

  const moving = target ? sources.filter((p) => p.id !== target.id) : sources;
  const faceCount = moving.reduce((a, p) => a + p.counts.total, 0);
  const faceless = moving.filter((p) => p.counts.total === 0).length;
  const canMerge = target != null && moving.length > 0 && faceCount > 0;

  const confirm = () => {
    if (canMerge && target) onConfirm(target);
  };

  return (
    <Dialog
      label={moving.length > 1 ? `Merge ${moving.length} persons` : "Merge person"}
      onBackdrop={onCancel}
    >
      <div className="dialog">
        <h3>{moving.length > 1 ? `Merge ${moving.length} persons` : "Merge person"}</h3>
        <p className="dim">
          <b>{faceCount}</b> face(s) across <b>{moving.length}</b> person(s) move to{" "}
          <b>{target ? target.name : "…"}</b> and become <b>confirmed</b> — rejected faces keep
          their status. Source persons are emptied and deleted once their last face moves;
          {faceless > 0 && ` ${faceless} faceless source(s) are left as-is;`}
          <br />
          {/* §4.13: faces move between persons, never deleted — the
              line stays reference-free (§4.43) */}
          No undo — faces themselves are never deleted.
        </p>
        {/* #196 (§4.28): the chips are selectable — clicking one
            prefills the target input (the same name resolution as the
            typeahead); the resolved target's chip is selected and
            leaves the moving set */}
        <div className="merge-chips">
          {sources.map((p) => (
            <button
              type="button"
              className={`ev-chip${p.id === target?.id ? " merge-chip-picked" : ""}`}
              key={p.id}
              // #233 (§4.35 display rule): the hint lists the person's
              // REAL groups — a status seat is never a real group
              title={`${realGroups(p.groups).join(", ") || "(no group)"} — ${p.counts.total} face(s)`}
              onClick={() => setName(p.name)}
            >
              {p.name} · {p.counts.total}f
            </button>
          ))}
        </div>
        <label>
          Merge into
          <NameTypeahead
            autoFocus
            value={name}
            onChange={setName}
            persons={candidates}
            title="Target — must be an existing person; UnknownN clusters cannot receive merges"
            onPick={(p) => setName(p.name)}
            onSubmit={confirm}
          />
        </label>
        {!target && trimmed !== "" && (
          <p className="dim" style={{ color: "var(--bad)" }}>
            no existing person named “{trimmed}” — use “Rename selection to…” to rename instead
          </p>
        )}
        <div className="dialog-actions">
          <button className="secondary cancel" onClick={onCancel} title="cancel" aria-label="cancel">
            ⊘
          </button>
          <button className="bad" disabled={!canMerge} onClick={confirm} title={canMerge ? "merge (no undo)" : "pick a target with faces to move"}>
            merge
          </button>
        </div>
      </div>
    </Dialog>
  );
}
