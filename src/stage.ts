// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// v27.0 (#396) — the direct-commit field model (gui-design §4.24). The
// staged preview is GONE: a dialog commit writes the DB and the fresh
// snapshot re-renders the affected cards — there is no pending overlay,
// no bottom-bar `staged:` strip, and an undo is the DB-based Revert
// (§4.59), not a stage. What remains is the pure commit vocabulary:
//
//   - `Stage` — the values one commit run touched (a dialog's touched
//     fields, add-mode expanded per face);
//   - `buildStage` — the touched-field → Stage projection (nothing
//     touched ⇒ null — the "nothing to apply" path);
//   - `addTokens`/`applyAdd`/`expandAddStage` — the `|` add mode made
//     concrete per face;
//   - `prefillForFaces` — the dialog prefill: the cards SHOW the
//     committed values, so the prefill IS the committed value;
//   - `objectInsideSelection` — the §4.24 selection rule on open.

/** which faces an edit acts on — the dialog's scope selector */
export type StageScope = "card" | "group" | "selection";

/** the values one commit run writes; only the fields that were touched
    exist (#77 routing: an empty/untouched name means unchanged; group
    and description may be deliberately cleared — empty string) */
export interface Stage {
  faceIds: number[];
  name?: string;
  group?: string;
  desc?: string;
  /** #307 (v19.0): the person-note value (raw dialog value — a leading
      `|` marks the concat-add; the expansion happens at commit) */
  note?: string;
}

/** dialog prefill for one scope: uniform values, or a field the scope's
    faces disagree on is OMITTED (mixed) — an empty untouched field
    stays out of the commit, and typing then sets them all */
export interface Prefill {
  name?: string;
  group?: string;
  desc?: string;
  /** #307: the scope's distinct owners' note — uniform, or mixed */
  note?: string;
  mixed?: ("name" | "group" | "desc" | "note")[];
}

/** #77 routing kept: an empty/untouched name means unchanged; group and
    description may be deliberately cleared (empty string). No field
    touched ⇒ nothing to commit (null). */
export function buildStage(
  faceIds: number[],
  values: { name: string; group: string; desc: string; note: string },
  touched: { name: boolean; group: boolean; desc: boolean; note: boolean },
): Stage | null {
  const stage: Stage = { faceIds };
  const name = values.name.trim();
  if (touched.name && name) stage.name = name;
  if (touched.group) stage.group = values.group;
  if (touched.desc) {
    // #231/#263 (§4.24): a `|` add-mode value with no tokens is a no-op —
    // it never commits (a literal leading `|` must not reach the writer)
    const d = values.desc.trim();
    if (!(d.startsWith("|") && addTokens(values.desc).length === 0))
      stage.desc = values.desc;
  }
  if (touched.note) {
    // #307 (v19.0): the note mirrors the deliberate-clear semantics — an
    // empty touched value clears; a lone `|` (nothing to add) is a no-op
    const n = values.note.trim();
    if (!(n.startsWith("|") && n.slice(1).trim() === "")) stage.note = values.note;
  }
  if (stage.name == null && stage.group == null && stage.desc == null && stage.note == null)
    return null;
  return stage;
}

/** #231/#263 (§4.24): the add-mode tokens of a `|`-prefixed description
    value — the value minus the leading `|`, split on `|`, trimmed,
    empties dropped. A value without a leading `|` yields no tokens
    (plain replace semantics). */
export function addTokens(desc: string): string[] {
  const v = desc.trim();
  if (!v.startsWith("|")) return [];
  return v
    .slice(1)
    .split("|")
    .map((t) => t.trim())
    .filter(Boolean);
}

/** #231: append the add-mode tokens to a face's existing descriptors —
    the existing order is kept, new tokens come in typed order, and a
    token the face already carries is skipped (no duplicates). */
export function applyAdd(existing: string, tokens: string[]): string {
  const cur = existing
    .split("|")
    .map((t) => t.trim())
    .filter(Boolean);
  for (const t of tokens) if (!cur.includes(t)) cur.push(t);
  return cur.join("|");
}

/** #231 (§4.24): expand a `|`-prefixed description stage into concrete
    per-face stages. Each face resolves the add against its COMMITTED
    value (v27.0/#396 — there is no staged overlay anymore); faces the
    add leaves unchanged drop out (no-op — no re-seq/refcrop churn);
    and each distinct resolved value carries its own stage (the batched
    writer takes one value per call). A name/group part, if any, rides
    its own stage over the full id set; a uniform result collapses back
    to the original single stage. Null when nothing changes and no
    field part remains (the "nothing to apply" path). */
export function expandAddStage(
  st: Stage,
  committed: (id: number) => string,
): Stage[] | null {
  const tokens = addTokens(st.desc ?? "");
  if (tokens.length === 0) return [st];
  const groups = new Map<string, number[]>();
  for (const id of st.faceIds) {
    const cur = committed(id);
    const next = applyAdd(cur, tokens);
    if (next === cur) continue; // already there — or nothing to add onto
    let bucket = groups.get(next);
    if (!bucket) groups.set(next, (bucket = []));
    bucket.push(id);
  }
  const hasField = st.name != null || st.group != null;
  if (groups.size === 1) {
    const [[value, ids]] = groups;
    if (ids.length === st.faceIds.length) {
      // uniform — the original single-stage shape, concrete value
      return hasField
        ? [{ faceIds: st.faceIds, name: st.name, group: st.group, desc: value }]
        : [{ faceIds: ids, desc: value }];
    }
  }
  if (!hasField && groups.size === 0) return null;
  const out: Stage[] = hasField
    ? [{ faceIds: st.faceIds, name: st.name, group: st.group }]
    : [];
  for (const [value, ids] of groups) out.push({ faceIds: ids, desc: value });
  return out;
}

/** #199 (§4.24): the dialog prefill for a set of faces — v27.0 (#396):
    the cards SHOW the committed values, so the prefill IS the committed
    value (no staged overlay); a field the faces disagree on is mixed
    (NO value — an empty untouched field stays out of the commit, and
    typing then sets them all) */
export function prefillForFaces(
  ids: number[],
  committed: (id: number) => { name: string; group: string; desc: string; note: string },
): Prefill {
  if (ids.length === 0) return {};
  const names = new Set<string>();
  const groups = new Set<string>();
  const descs = new Set<string>();
  const notes = new Set<string>();
  for (const id of ids) {
    const c = committed(id);
    names.add(c.name);
    groups.add(c.group);
    descs.add(c.desc);
    // #307: the note is person-level — the caller maps each face to its
    // owner's note (a scope spanning several persons mixes unless uniform)
    notes.add(c.note);
  }
  const mixed: Prefill["mixed"] = [];
  if (names.size > 1) mixed.push("name");
  if (groups.size > 1) mixed.push("group");
  if (descs.size > 1) mixed.push("desc");
  if (notes.size > 1) mixed.push("note");
  return {
    ...(names.size === 1 ? { name: [...names][0] } : {}),
    ...(groups.size === 1 ? { group: [...groups][0] } : {}),
    ...(descs.size === 1 ? { desc: [...descs][0] } : {}),
    ...(notes.size === 1 ? { note: [...notes][0] } : {}),
    ...(mixed.length ? { mixed } : {}),
  };
}

/** Q1/G3: is the object part of the current selection? (any member —
    a partially selected cluster still counts as "inside") */
export function objectInsideSelection(
  objectIds: number[],
  selection: ReadonlySet<number>,
): boolean {
  return objectIds.some((id) => selection.has(id));
}