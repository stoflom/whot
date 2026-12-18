// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo, useRef, useState } from "react";
import type { Person } from "../api";
import NameTypeahead from "./NameTypeahead";
import PathTypeahead from "./PathTypeahead";
import SuggestInput from "./SuggestInput";
import GroupListEditor from "./GroupListEditor";
import { applyGroupOps, type GroupOp } from "../groupList";
import { descApplyPick, descCurrentToken } from "../descTags";
import type { SuggestOption } from "./SuggestInput";
import Dialog from "./Dialog";
import type { Prefill, StageScope } from "../stage";

// §4.24 — THE edit dialog: the four value fields (name, group,
// description, note) with type-ahead on the first three, plus the
// Card | Group | Selection scope selector. The dialog commits
// DIRECTLY to the DB — Accept writes the touched fields and accepts
// the chosen scope. {Enter} in a field is ACCEPT-BUT-STAY-OPEN —
// it commits like Accept but keeps the dialog open and rebases the
// prefills on the committed state (the power-user loop); the Accept
// button still closes (Esc = Cancel — discard). Reject decides
// the scope immediately (a verdict, not a field edit).
// the buttons are blur-proof — clicking Accept acts as if Enter had
// been pressed in the focused field first (preventDefault keeps the
// focus, and the commit reads each field's LIVE DOM value as the last
// word, so an engine-lost input event can never drop typed text). Cards
// and headers never host inputs — they show labels and this button.

export interface EditResult {
  scope: StageScope;
  values: { name: string; group: string; desc: string; note: string };
  touched: { name: boolean; group: boolean; desc: boolean; note: boolean };
  /** (§4.38): the group-LIST edits — kept local to the dialog and
      committed by Accept with it (the name first, then the memberships
      on the surviving person) */
  groupOps: GroupOp[];
  /** (§4.24): true when the commit came from a field's {Enter}
      (accept-but-stay-open — the dialog stays mounted and the prefills
      rebase on the committed state); false for the Accept button,
      which closes the dialog */
  stay: boolean;
}

interface Props {
  /** scope preselected per invocation site (§4.14 scope model /
      §4.24): the card's ✎ → Card (even inside a multi-selection);
      the cluster header → Group; the bottom bar → Selection */
  defaultScope: StageScope;
  /** live face counts of each scope (0 = the choice is disabled) */
  counts: { card: number; group: number; selection: number };
  /** is the scope fully rejected? the Reject button is then
      disabled — re-rejecting a postponed face is a no-op (the backend
      skips faces already home; #165, §4.35) */
  rejected: Record<StageScope, boolean>;
  /** #480 (§4.2): has NO face of the scope a known, named person?
      the Reject button is then greyed with copy — reject is a decision
      about a positive identity claim, and an `UnknownN`/`RejectedN`
      origin carries none (the backend skips such faces per face —
      defence in depth for mixed scopes). Optional for tests; the
      backend guard is the authority either way */
  rejectBlocked?: Record<StageScope, boolean>;
  prefills: Record<StageScope, Prefill>;
  persons: Person[];
  pathOptions: SuggestOption[];
  /** (§4.21): the existing description tags — type-ahead options
      for the Description field (most-used first, count as hint) */
  descOptions: SuggestOption[];
  onDone: (r: EditResult) => void;
  /** commit the verdict on the scope now */
  onReject: (scope: StageScope) => void;
  /** §4.58: the scope's PERMANENT discard — the same
      doDelete command as every other Delete entry point, no
      confirmation dialog (§4.30); the dialog closes with the discard */
  onDelete: (scope: StageScope) => void;
  onCancel: () => void;
}

const SCOPES: { id: StageScope; label: string }[] = [
  { id: "card", label: "Card" },
  { id: "group", label: "Group" },
  { id: "selection", label: "Selection" },
];

// (§4.24): mixed-scope placeholder — placeholder only, the value
// stays '' (a literal `various` value would be staged and committed)
const MIXED_HINT = "various — type to set all";

export default function EditDialog({
  defaultScope,
  counts,
  rejected,
  rejectBlocked,
  prefills,
  persons,
  pathOptions,
  descOptions,
  onDone,
  onReject,
  onDelete,
  onCancel,
}: Props) {
  // header-open has no card scope (count 0) — never open on an empty scope
  // the topmost overlay owns Esc — the field-level onEscape covers
  // only the typeaheads/desc input, so Esc must work from the dialog
  // body too (ConfirmDialog/FaceMergeDialog idiom)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);
  const [scope, setScope] = useState<StageScope>(
    counts[defaultScope] > 0
      ? defaultScope
      : counts.selection > 0
        ? "selection"
        : counts.group > 0
          ? "group"
          : defaultScope
  );
  // #480 (§4.2): the Reject entry greys out when the CURRENT scope has
  // no known, named person faces — no identity claim to reject (the
  // backend skips such faces per face — defence in depth)
  const blocked = (s: StageScope): boolean => rejectBlocked?.[s] ?? false;
  const base = prefills[scope] ?? {};
  const [name, setName] = useState(base.name ?? "");
  const [group, setGroup] = useState(base.group ?? "");
  const [desc, setDesc] = useState(base.desc ?? "");
  const [note, setNote] = useState(base.note ?? "");
  const [touched, setTouched] = useState({ name: false, group: false, desc: false, note: false });
  // (§4.38): the staged membership edits of the group LIST — shown
  // while the Name field holds a KNOWN person's name (the same list the
  // details pane shows, §4.38); a new/empty name keeps the single field
  const [groupOps, setGroupOps] = useState<GroupOp[]>([]);
  const knownName = name.trim();
  // the known-person lookup is indexed once per persons
  // change — a linear `find` with a `.trim()` per person would run per
  // keystroke
  const byTrimmedName = useMemo(
    () => new Map(persons.map((p) => [p.name.trim(), p])),
    [persons]
  );
  const known = knownName ? byTrimmedName.get(knownName) ?? null : null;

  // (§4.24): a scope switch (or a snapshot refresh re-basing the
  // prefills) keeps every field the user already TOUCHED in this dialog
  // session — only untouched fields re-base on the new scope's prefill.
  // The latest touched flags live in a ref: they must not be a dep
  // (a touch would re-fire the re-base) but the effect needs them fresh.
  const touchedRef = useRef(touched);
  useEffect(() => {
    touchedRef.current = touched;
  }, [touched]);
  useEffect(() => {
    const b = prefills[scope] ?? {};
    const t = touchedRef.current;
    if (!t.name) setName(b.name ?? "");
    if (!t.group) setGroup(b.group ?? "");
    if (!t.desc) setDesc(b.desc ?? "");
    if (!t.note) setNote(b.note ?? "");
    // the list staging is per name — it survives only while the
    // name field (its owner) survives the re-base
    if (!t.name) setGroupOps([]);
  }, [scope, prefills]);

  const ph = (f: "name" | "group" | "desc" | "note") =>
    (base.mixed ?? []).includes(f) ? MIXED_HINT : undefined;

  // the LIVE DOM elements behind the fields — the commit
  // reads them as the last word. A DOM value diverging from the dialog
  // state means an input event was lost at the engine level: the DOM
  // value wins and the field counts as touched.
  const nameRef = useRef<HTMLInputElement | null>(null);
  const groupRef = useRef<HTMLInputElement | null>(null);
  const descRef = useRef<HTMLInputElement | null>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  // (§4.38): the group list's pending drafts (add row, inline
  // re-home) — Accept acts as Enter in the focused field first, so a
  // typed-but-unstaged entry must stage before the commit:
  // the blur-proof buttons never blur it)
  const groupFlush = useRef<(() => GroupOp[]) | null>(null);

  // (§4.24): `stay` marks the accept-but-stay-open path (a field's
  // {Enter}) — the dialog keeps its mounted fields and goes back to
  // prefill-driven, so App's post-commit prefill rebase lands in every
  // field; the Accept button commits with `stay=false` and closes.
  // #432: `scopeOverride` lets a scope button commit ITS scope in the
  // same click (the state update would not be visible to this closure)
  const done = (stay = false, scopeOverride?: StageScope) => {
    const useScope = scopeOverride ?? scope;
    const live = (
      el: HTMLInputElement | HTMLTextAreaElement | null,
      v: string,
    ): { value: string; touched: boolean } => {
      if (el == null || el.value === v) return { value: v, touched: false };
      return { value: el.value, touched: true };
    };
    const n = live(nameRef.current, name);
    const g = live(groupRef.current, group);
    const d = live(descRef.current, desc);
    const nt = live(noteRef.current, note);
    // the group list's pending drafts stage NOW (a no-op when none are
    // pending) — the flushed set is what Accept commits
    const flushed = groupFlush.current?.() ?? groupOps;
    onDone({
      scope: useScope,
      values: { name: n.value, group: g.value, desc: d.value, note: nt.value },
      touched: {
        name: touched.name || n.touched,
        group: touched.group || g.touched,
        desc: touched.desc || d.touched,
        note: touched.note || nt.touched,
      },
      groupOps: flushed,
      stay,
    });
    if (stay) {
      // the fields are committed — back to prefill-driven state so the
      // rebased prefills (App refreshes them once the commit's deltas
      // have rendered) flow into every field; the group list's staging
      // is per name and starts over
      setTouched({ name: false, group: false, desc: false, note: false });
      setGroupOps([]);
    }
  };

  return (
    <Dialog label="Edit" onBackdrop={onCancel}>
      <div className="dialog edit-dialog">
        <h3>Edit</h3>
        <p className="dim">
          applies to {counts[scope]} face(s) — <b>Accept</b> writes the touched
          fields to the DB and accepts the scope (and advances in Review),
          <b>Reject</b> rejects the scope's links (the faces move onto
          rejected cluster persons), <b>Delete</b> discards the scope
          permanently
        </p>
        {/* (§4.33): the action row sits ABOVE the fields — the
            typeahead suggestions open downward and would obscure a bottom
            row while they are showing */}
        <div className="dialog-actions">
          <button
            className="secondary cancel"
            onClick={onCancel}
            title="cancel — close the dialog without saving (Esc)"
            aria-label="cancel"
          >
            ⊘
          </button>
          {/* §4.35 + §4.2 wording: Reject moves the scope onto a
              rejected cluster person, and is offered only on a known,
              named person (#480 — an UnknownN/bin link carries no
              identity claim); a fully-rejected scope's ✓ confirms its
              faces as-is (#480 D2) — the titles stay reference-free
              (§4.43). #307: the action buttons are blur-proof — mousedown
              never takes the focus from a field (the DetailPane "Update
              person" idiom), so a click acts as if Enter was pressed
              first and typed text can never be lost to the click */}
          <button
            className="reject"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() =>
              !rejected[scope] && !blocked(scope) && onReject(scope)
            }
            disabled={rejected[scope] || blocked(scope)}
            title={
              rejected[scope]
                ? // re-rejecting a postponed face is a no-op — the exits
                  // are the assignment (the claim) or ✓ (D2: confirm as-is)
                  "already rejected — an assignment or ✓ (accept as-is) are the way back"
                : blocked(scope)
                  ? // #480 (§4.2): reject applies only to a known-person
                    // link — product-language copy saying why (§4.43)
                    "Reject applies only to a known-person link — the scope's faces sit on unknown clusters or rejected-bin persons (no identity claim to reject); assign them to a person instead"
                  : // (§4.58): Reject rejects the LINKS to the persons —
                    // the faces move onto rejected cluster persons and stay
                    // recoverable; nothing is deleted (🗑 is). Reference-
                    // free (§4.43). §4.61: icon-only, tooltip-named.
                    "Reject — the links to the persons are rejected: the faces move onto rejected cluster persons and stay recoverable (nothing is deleted)"
            }
          >
            ✕
          </button>
          {/* §4.58: Delete is PERMANENT — the scope's
              discard; no confirmation dialog (§4.30 — the actions act
              on the scope directly), the dialog closes with the
              discard (DialogHost). Never disabled — a discarded face
              leaves the grid, so a scope can't be all-discarded */}
          <button
            className="bad"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onDelete(scope)}
            title="Delete — permanently discards the scope's faces; they leave every view, count and corpus for good"
          >
            🗑
          </button>
          <button
            className="ok"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => done(false)}
            title={
              rejected[scope] && !knownName
                ? // #480 D2: a fully-rejected scope with no typed name is
                  // an accept-as-is — the scope's rejected faces confirm
                  // with their current (bin) person; a typed name claims
                  // them onto that person (§4.35)
                  "Accept — confirms the scope's rejected faces as-is (they stay with their current person; type a name to claim them onto that person instead)"
                : "Accept — write the pending fields to the DB and accept the scope (and advance in Review)"
            }
          >
            ✓
          </button>
        </div>
        {/* §4.24 + #432: which faces the action covers — clicking a
            scope button sets the scope AND immediately Accepts it (the
            same commit as ✓, closing the dialog and advancing in
            Review). The buttons are blur-proof so the click acts as
            Enter in the focused field first. */}
        <div className="scope-seg" title="Which faces the action covers — clicking a scope sets it and immediately accepts (✓ does the same for the current scope)">
          {SCOPES.map((s) => (
            <button
              key={s.id}
              className={scope === s.id ? "active" : ""}
              disabled={counts[s.id] === 0 && scope !== s.id}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setScope(s.id);
                done(false, s.id);
              }}
              title={`Set the scope to ${s.label} and accept it now — writes the touched fields, accepts this scope and advances in Review`}
            >
              {s.label} ({counts[s.id]})
            </button>
          ))}
        </div>
        <label>
          Name
          <NameTypeahead
            autoFocus
            value={name}
            inputRef={(el) => (nameRef.current = el)}
            onChange={(v) => {
              setName(v);
              setTouched((t) => ({ ...t, name: true }));
            }}
            persons={persons}
            placeholder={ph("name")}
            title="Person name — an existing person is the merge target; empty keeps the current name"
            onPick={() => setTouched((t) => ({ ...t, name: true }))}
            onSubmit={() => done(true)}
            onEscape={onCancel}
          />
        </label>
        {known ? (
          // (§4.38): a KNOWN name fronts that person's group LIST —
          // the shared rows (× removal, inline re-home, add), staged
          // locally here; Accept commits them after the name lands
          <div className="ed-groups-field">
            <span>Groups ({applyGroupOps(known.groups, groupOps).length})</span>
            <GroupListEditor
              groups={known.groups}
              ops={groupOps}
              onOps={setGroupOps}
              options={pathOptions}
              className="ed-groups"
              flushRef={groupFlush}
            />
          </div>
        ) : (
          <label>
            Person group
            <PathTypeahead
              value={group}
              inputRef={(el) => (groupRef.current = el)}
              onChange={(v) => {
                setGroup(v);
                setTouched((t) => ({ ...t, group: true }));
              }}
              options={pathOptions}
              placeholder={ph("group") ?? "ungrouped (empty)"}
              title="Group path — '|' separated; empty files the faces as ungrouped"
              onSubmit={() => done(true)}
              onEscape={onCancel}
            />
          </label>
        )}
        <label>
          Face description
          {/* (§4.21): type-ahead over the existing description
              tags — free text stays free text, suggestions only assist.
              Matching runs over the CURRENT token (after the last `|`),
              so compounds build incrementally (beard|s → side →
              beard|side); a pick replaces only that token, so the
              `|` add-mode prefix survives (|b → |beard). */}
          <SuggestInput
            className="input-desc"
            value={desc}
            inputRef={(el) => (descRef.current = el)}
            placeholder={ph("desc") ?? "e.g. beard|glasses"}
            title="Face description — free text; empty clears it. Start with | to ADD tags to the current ones (e.g. |beard → beard|glasses), no duplicates"
            options={descOptions}
            select="none"
            queryFor={descCurrentToken}
            onChange={(v) => {
              setDesc(v);
              setTouched((t) => ({ ...t, desc: true }));
            }}
            // the pick is a discrete event after the re-render, so the
            // closure's desc IS the pre-pick value (the functional form
            // would see onChange's already-updated state and lose the
            // typed prefix); descApplyPick swaps only the current token
            onPick={(o) => setDesc(descApplyPick(desc, o.value))}
            onSubmit={() => done(true)}
            onEscape={onCancel}
          />
        </label>
        <label>
          Note
          {/* the person note — the pane's free text (§4.37),
              plain multiline input (Enter inserts a newline there; Esc
              still cancels via the dialog-level listener; the buttons
              commit). A leading `|` is the concat-add (the remainder is
              appended to EACH person's existing note — with several
              persons in scope each keeps its own note); plain text
              replaces; touched + empty clears. */}
          <textarea
            className="input-note"
            rows={2}
            value={note}
            placeholder={ph("note") ?? "person note — free text (start with | to append)"}
            title="Person note — free text, stored on the person (the details pane shows it). Start with | to APPEND to the current notes — with several persons in scope each keeps its own note; empty clears"
            ref={noteRef}
            onChange={(e) => {
              setNote(e.target.value);
              setTouched((t) => ({ ...t, note: true }));
            }}
            onKeyDown={(e) => {
              // typing must not fire the app's global shortcuts;
              // Esc keeps its dialog meaning (cancel), Enter stays a
              // newline (multiline — the buttons commit)
              e.stopPropagation();
              if (e.key === "Escape") onCancel();
            }}
          />
        </label>
      </div>
    </Dialog>
  );
}
