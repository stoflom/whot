// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.24 — the commit engine's PURE core, co-tested like
// stage.ts / reviewFlow.ts: what a commit's field ops turn into (the
// routing), the note/list-op resolution, and where an accept leaves
// the context (mode routing + the review advance). A commit run is
// ONE dialog's direct write (planEditCommit): a failed write surfaces
// its error toast and the
// user retries from the dialog.
// The IPC execution (awaiting the api calls in plan order), the delta
// flushing/applyDelta and the state transitions stay in App — this
// module only decides; App does.

import type { Delta, Face, Person } from "./api";
import type { Stage } from "./stage";
import type { Mode } from "./sections";

/** one IPC action a field stage resolves to, in call order. `info` is
    the #165 defensive "nothing to group" branch — the executor
    surfaces it through the info toast and CONTINUES (the op's other
    fields still commit, exactly like the inline original). */
export type OpAction =
  | { kind: "info"; msg: string }
  | { kind: "assign"; ids: number[]; name: string; group: string }
  | { kind: "setPersonGroup"; personId: number; group: string }
  | { kind: "setDescription"; ids: number[]; desc: string };

/** one resolved person-note write. The raw staged
    `|` add-mode value is EXPANDED here: the final note is what the
    executor writes through set_person_note. */
export interface NoteOp {
  personId: number;
  note: string;
}

/** the routing ONE field stage runs through:
    - a NAME stage always leads with assign_person (its group argument
      carries create / UnknownN-rename; an existing target person's
      group is never touched by assign_person, so an explicit group
      lands as its own set_person_group — F2);
    - a GROUP-ONLY stage files each DISTINCT owner once (the batched
      §4.4 re-seq stays inside the command's transaction, in call
      order); faces without a writer hit the #165 defensive info
      branch;
    - a DESCRIPTION stage is one batched command over the whole id set
      (one value per call — expandAddStage's per-value grouping feeds
      it);
    - name wins over group (the original if/elseif), desc always adds. */
export function planStageOps(
  st: Stage,
  facesById: Map<number, Face>,
  personsById: Map<number, Person>,
): OpAction[] {
  const ids = st.faceIds;
  const out: OpAction[] = [];
  if (st.name != null) {
    // routing kept: the name path carries the group (create /
    // UnknownN rename); an explicit group also lands when the target
    // person pre-existed (: assign_person never touches its group)
    const name = st.name.trim();
    const target = [...personsById.values()].find((p) => p.name === name);
    out.push({ kind: "assign", ids, name, group: st.group ?? "" });
    if (st.group != null && target)
      out.push({ kind: "setPersonGroup", personId: target.id, group: st.group });
  } else if (st.group != null) {
    // group-only: set_person_group never validates names — filing an
    // UnknownN cluster into a group without naming it stays possible
    const pids = [
      ...new Set(
        ids
          .map((id) => facesById.get(id)?.person_id)
          .filter((p): p is number => p != null)
      ),
    ];
    if (pids.length === 0) {
      // no writer ever leaves a face unowned — defensive only
      out.push({ kind: "info", msg: "nothing to group — these faces have no person" });
    } else {
      for (const pid of pids)
        out.push({ kind: "setPersonGroup", personId: pid, group: st.group });
    }
  }
  if (st.desc != null) {
    // one batched command — the sequential per-face seq
    // re-assignment (§4.4) happens inside its transaction, in call
    // order
    out.push({ kind: "setDescription", ids, desc: st.desc });
  }
  return out;
}

/** what ONE direct commit run accepts over: `acceptScope` is the
    caller's DISPLAYED scope (bar/keys: selection or cursor-as-target,
    dialog: its chosen scope) — the field stages supply only the edits;
    an empty scope falls back to the staged ids' union. A run with no
    field stages at all still accepts its scope (§4.30 — "Accept with no
    changes still accepts the scope"), and the caller raises the
    "nothing to apply" toast.
    #480 D2: accept confirms EVERY face, rejected included — a name
    stage claims rejected faces onto the typed person (the claim rule,
    §4.35) and the scope accept then confirms them as-is; no claimed
    flag guards the accept any more. */
export interface EditCommitPlan {
  union: number[];
  acceptScope: number[];
}

export function planEditCommit(
  stages: Stage[],
  acceptIds: number[] | undefined,
): EditCommitPlan {
  const union = [...new Set(stages.flatMap((s) => s.faceIds))];
  return {
    union,
    acceptScope: acceptIds && acceptIds.length > 0 ? acceptIds : union,
  };
}

/** the note ops of a commit run: the field stages'
    `note` values resolved to per-person writes. Runs AFTER the field
    writes (the same point the §4.38 group-list edits resolve their
    owners): the commit deltas carry the fresh face→owner mapping, so a name
    assignment in the same run lands the note on the surviving/created
    person. Later stages win per person (the labels' later-ops-wins
    merge); the add-mode expansion is per person:
    - plain text → the note becomes the text (a replace);
    - `|rest` → appended to the person's EXISTING note with a single
      space (a person without a note gets the text);
    - "" → the note is cleared.
    The existing note comes from the applied deltas' person rows first
    (fresh), falling back to the snapshot. Pure — App binds the IPC. */
export function planNoteOps(
  all: Stage[],
  deltas: Delta[],
  facesById: Map<number, Face>,
  personsById: Map<number, Person>,
): NoteOp[] {
  const ownerOf = (faceId: number): number | null => {
    for (let i = deltas.length - 1; i >= 0; i--) {
      const f = deltas[i].faces?.find((x) => x.id === faceId);
      if (f) return f.person_id ?? null;
    }
    return facesById.get(faceId)?.person_id ?? null;
  };
  // later stages win per person
  const raw = new Map<number, string>();
  for (const st of all) {
    if (st.note == null) continue;
    for (const id of st.faceIds) {
      const pid = ownerOf(id);
      if (pid != null) raw.set(pid, st.note);
    }
  }
  const noteOf = (pid: number): string => {
    for (let i = deltas.length - 1; i >= 0; i--) {
      const p = deltas[i].persons?.find((x) => x.id === pid);
      if (p) return p.note ?? "";
    }
    return personsById.get(pid)?.note ?? "";
  };
  return [...raw].map(([personId, v]) => {
    const t = v.trim();
    const note = t.startsWith("|")
      ? (() => {
          const rest = t.slice(1).trim();
          const base = noteOf(personId);
          return base ? `${base} ${rest}` : rest;
        })()
      : t;
    return { personId, note };
  });
}

/** the owners for the dialog's group-LIST edits: from the
    commit deltas FIRST (fresh, the #219 face→owner mapping carried
    through the claim/merge moves), falling back to the pre-existing
    snapshot for untouched faces. One owner per DISTINCT person; the
    per-person-independent commands then run once per op over them all
    (#209), surviving owners deleted by a merge. */
export function ownersForGroupOps(
  faceIds: number[],
  deltas: Delta[],
  facesById: Map<number, Face>,
): number[] {
  const ownerOf = (faceId: number): number | null => {
    for (let i = deltas.length - 1; i >= 0; i--) {
      const f = deltas[i].faces?.find((x) => x.id === faceId);
      if (f) return f.person_id ?? null;
    }
    return facesById.get(faceId)?.person_id ?? null;
  };
  return [
    ...new Set(
      faceIds.map((id) => ownerOf(id)).filter((p): p is number => p != null)
    ),
  ];
}

/** #532 — whether a faces-grid Edit commit may re-anchor the
    right pane at all. Review's drain-advance owns the anchor
    (§4.30); Person mode NEVER re-anchors — the user is working
    through the initially selected person's faces, so a rename
    (Accept or stay-open) leaves the anchor where it was and the
    renamed faces simply leave the person's grid. Only Rolls /
    full-image views keep the #499 follow. */
export function followAfterEditMode(mode: Mode): boolean {
  return mode !== "review" && mode !== "person";
}

/** #499 — where the right pane's anchor goes after a faces-grid
    (Edit dialog) commit. The pane must keep showing the person the
    edited faces now belong to: an assign that moves the anchored
    person's faces to a known person, a fresh person, or an
    in-place rename keeps the anchor only when the owner did not
    change (an in-place rename / group / note / description commit
    updates the pane through the delta alone). Returns the new
    anchor id when an edited face that the anchored person owned
    pre-commit now belongs to a DIFFERENT person (the post-commit
    owner, read from the commit deltas — latest delta wins), else
    null (keep the anchor). The first anchored face in stage order
    decides — one assign stage has one target, so anchored faces
    never split across owners. Review gates the caller (its
    drain-advance owns the anchor there, §4.30). */
export function paneFollowAfterEdit(
  anchorId: number | null,
  stages: Stage[],
  deltas: Delta[],
  facesById: Map<number, Face>,
): number | null {
  if (anchorId == null) return null;
  for (const st of stages) {
    for (const id of st.faceIds) {
      if (facesById.get(id)?.person_id !== anchorId) continue;
      for (let i = deltas.length - 1; i >= 0; i--) {
        const f = deltas[i].faces?.find((x) => x.id === id);
        if (!f) continue;
        return f.person_id != null && f.person_id !== anchorId ? f.person_id : null;
      }
      // no delta row for this face — the commit left its owner
      // untouched (group/note-only deltas carry no faces)
      return null;
    }
  }
  return null;
}

/** #547 — the surviving person after a rename-merge. A rename
    moves ALL of the person's faces, so the origin becomes invisible
    and the anchor shifts to the survivor — but the survivor is
    never guessed from pre-commit state: `assign_person` renames
    in place only for `Unknown*`/`RejectedN` single owners, so a
    named person renamed to a fresh name is re-created under a new
    id and the origin shell is swept. The commit delta's person
    rows are the affected persons (old owners + target) as they
    stand after the write, swept rows absent — the survivor is
    the row now bearing the new name (in-place rename, fresh
    person, or the existing person the name was taken by).
    Falls back to `fallback` (the pre-commit guess: the taken
    person's id, else the origin) only when the delta carries no
    such row (e.g. a failed write). `runMutation` still returns
    the commit delta when `applyDeltas` fell back to a full refresh
    on a drifted/base-stale delta, so the survivor resolves from
    that post-commit delta in that case too (#557). */
export function renameSurvivorId(
  delta: Delta | null,
  name: string,
  fallback: number | null,
): number | null {
  const hit = delta?.persons?.find((p) => p.name === name);
  return hit != null ? hit.id : fallback;
}

/** #539 — the post-commit owner of the first acted face, for the
    full-image anchor rule (gui-design: while a full image is open
    the person anchor follows the acted face, in any mode). The
    commit's deltas carry the authoritative post-commit owner
    (latest delta wins); a face with no delta row kept its owner
    (group/note-only commits), so the pre-commit `facesById` map
    answers. Returns null when there is no acted face or its owner
    is null — the caller then leaves the anchor alone. The first
    acted face in stage order decides (one assign stage has one
    target, so a commit never splits its faces across owners). */
export function ownerAfterEdit(
  stages: Stage[],
  deltas: Delta[],
  facesById: Map<number, Face>,
): number | null {
  for (const st of stages) {
    for (const id of st.faceIds) {
      for (let i = deltas.length - 1; i >= 0; i--) {
        const f = deltas[i].faces?.find((x) => x.id === id);
        if (f) return f.person_id;
      }
      return facesById.get(id)?.person_id ?? null;
    }
  }
  return null;
}

/** §4.30 + §4.40 — where an ACCEPT leaves the
    context. `plain`: outside Review there is no any-view widening — the
    verdict applies with focus following (#189) and no advance; `review`:
    the acted key derives from the anchor (last-selected, hovered, first
    accepted id — yesterday's cursor-as-target ordering §4.25) and feeds
    reviewFlow's acceptAdvancePlan.
    #480 D2: accept confirms EVERY face in the scope, rejected included
    — a rejected-only scope is no longer inert (✓ confirms a bin face
    as-is, "these faces are this unknown-to-me person"; an assignment is
    the claim route, §4.35). */
export type AcceptRoute =
  | { kind: "plain" }
  | { kind: "review"; actedKey: string | null };

export function routeAccept(
  mode: Mode,
  ids: number[],
  lastSel: number | null,
  hover: number | null,
  sections: { key: string; faceIds: number[] }[],
): AcceptRoute {
  if (mode !== "review") {
    return { kind: "plain" };
  }
  // a split open IN Review is a zoom of the review: the verdict keeps
  // the review path (mark + advance plan, §4.30)
  const anchor = lastSel ?? hover ?? ids[0] ?? null;
  return {
    kind: "review",
    actedKey:
      anchor == null
        ? null
        : sections.find((s) => s.faceIds.includes(anchor))?.key ?? null,
  };
}

/** the accept SUCCESS effects as data: the selection rewrite and the
    §4.30 reveal (the first face to scroll to) come straight from the
    plan — everything else (the mark, the verdict mutate, the focus
    follow) happens in App in the same order. */
export function reviewScope(plan: { faceIds: number[] } | null): {
  selection: number[];
  reveal: number | null;
} {
  return {
    selection: plan?.faceIds ?? [],
    reveal: plan?.faceIds[0] ?? null,
  };
}
