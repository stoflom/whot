// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { Person, Refcrop, Snapshot } from "../api";
import { useFaceImage } from "../hooks";
import { rotStyle } from "../rotation";
import { applyGroupOps, type GroupOp } from "../groupList";
import NameTypeahead from "./NameTypeahead";
import PathTypeahead, { useGroupPathOptions } from "./PathTypeahead";
import GroupListEditor from "./GroupListEditor";
import type { SuggestOption } from "./SuggestInput";
import { selectAll } from "../autoText";
import { isRejectedBin } from "../personNames";
import { isRematchEligible } from "../rematch";
import ContextMenu, { type MenuState } from "./ContextMenu";
import { personPaneMenuGroups, refcropMenuGroups } from "../menus";

// (#485): the pane's pending-delta handle. App owns the ref and guards
// the pane-closing navigations with it — when the pane holds pending
// changes (the pending name/note, the staged group ops, the group
// list's un-staged add/edit drafts) and a navigation would close the
// pane, the navigation is deferred behind an update/discard/stay
// dialog instead of silently dropping the draft.
export interface PaneGuard {
  /** true when the pane holds pending changes — flushes the group
   *  list's un-staged add/edit drafts into the staged ops first */
  hasDelta(): boolean;
  /** the Update person action (pending name → note → staged group
   *  ops); resolves false on failure */
  commit(): Promise<boolean>;
}

interface Props {
  person: Person | null;
  refcrops: Refcrop[];
  snapshot: Snapshot | null;
  /** (#485): the pane registers its pending-delta handle here; App's
      confirmContext guards the pane-closing navigations with it */
  paneGuardRef?: { current: PaneGuard | null };
  // the avatar opens the primary face's full image in focus mode
  onOpenPrimary: (faceId: number) => void;
  onRemoveRefcrop: (faceId: number) => void;
  /** remove this person (§4.13) */
  onRemovePerson?: (id: number) => void;
  /** (§4.38): the pane's Update person commit — the pending
      name (rename-merge), the pending note, then the staged group ops,
      in that order, against the surviving person; resolves true when
      everything committed (the pane then clears its staging) */
  onUpdate?: (id: number, name: string, note: string, ops: GroupOp[]) => Promise<boolean>;
  /** the anchored Merge Similar route — the §4.28 triage
      dialog scoped to this person (the button is disabled, not hidden,
      for system persons — v13.1/#289) */
  onMergeSimilar?: (id: number) => void;
  // the reference images (refcrops) are interactive —
  // the row's context menu / double-click routes
  /** the face selected in the centre grid (filter-switched if hidden)
      and scrolled into view — the double-click runs the same action */
  onSelectRefcrop?: (faceId: number) => void;
  /** the face's image in full-image focus mode */
  onOpenRefcropImage?: (faceId: number) => void;
  /** Rolls mode with the tree opened at the image's branch */
  onOpenRefcropRoll?: (faceId: number) => void;
  /** the image's own directory in the file manager */
  onOpenRefcropRollPath?: (faceId: number) => void;
  /** (rule 54): the pane's context menu — open this person's
      faces in the centre panel (the person view a tree click produces) */
  onOpenFaces?: (id: number) => void;
  /** the centre already shows this person's faces — the menu entry is
      disabled (the view is already there) */
  facesOpen?: boolean;
  /** §4.62 — rematch this person's eligible pending faces */
  onRematchFaces?: (ids: number[]) => void;
  /** #495 (§4.59) — Restore this person's faces to their import-time
      provisional persons (the scope is the person's visible faces) */
  onRestorePerson?: (id: number) => void;
}

function Editable({
  label,
  value,
  placeholder,
  multiline,
  variant,
  onApply,
  persons,
  pathOptions,
  title,
  selectAllOnFocus,
  onDraft,
}: {
  label: string;
  value: string;
  placeholder?: string;
  multiline?: boolean;
  /** (§4.20): input family — 'group' for paths, 'desc' for face
      descriptions; Name/Note keep the default look */
  variant?: "group" | "desc";
  /** (#461, §4.38): Enter in the field — the pane's apply, the
      Update person action (pending name → note → staged group ops).
      Blur NEVER commits: the draft survives focus movement between
      the pane's fields, so they can be edited in any order */
  onApply?: () => void;
  /** (§4.38): live draft mirror for the parent (Update person) */
  onDraft?: (v: string) => void;
  /** existing persons → name suggestions (Name field only) */
  persons?: Person[];
  /** existing group paths → path suggestions (Group field only) */
  pathOptions?: SuggestOption[];
  /** / hint shown on hover; select-all-on-focus (group paths) */
  title?: string;
  selectAllOnFocus?: boolean;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const cls = variant === "group" ? "input-group" : variant === "desc" ? "input-desc" : undefined;
  return (
    <label className="dp-field">
      <span>{label}</span>
      {multiline ? (
        <textarea
          rows={2}
          className={cls}
          value={v}
          onChange={(e) => { setV(e.target.value); onDraft?.(e.target.value); }}
          // (#461, §4.38): plain Enter applies the pane (the app-wide
          // Enter-commits idiom); Shift+Enter keeps the newline. Blur
          // never commits — the draft survives focus movement.
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.stopPropagation();
              onApply?.();
            }
          }}
          placeholder={placeholder}
          title={title}
        />
      ) : persons ? (
        // (#461, §4.38): draft-only until apply — no click-away
        // commit; Enter (no suggestion highlighted) applies
        <NameTypeahead value={v} onChange={(nv) => { setV(nv); onDraft?.(nv); }} persons={persons} onSubmit={onApply} title={title} />
      ) : pathOptions ? (
        <PathTypeahead className={cls} value={v} onChange={setV} options={pathOptions} onSubmit={onApply} placeholder={placeholder} title={title} />
      ) : (
        <input
          className={cls}
          value={v}
          onChange={(e) => { setV(e.target.value); onDraft?.(e.target.value); }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") onApply?.();
          }}
          onFocus={selectAllOnFocus ? selectAll : undefined}
          onClick={selectAllOnFocus ? selectAll : undefined}
          title={title}
          placeholder={placeholder}
        />
      )}
    </label>
  );
}

interface PersonViewProps extends Omit<Props, "person"> {
  person: Person;
}

// one reference group per appearance (person_refcrops.description = §4.6);
// get_refcrops orders by (description, seq), so groups and rows stay sorted
function groupRefcrops(rcs: Refcrop[]): [string, Refcrop[]][] {
  const m = new Map<string, Refcrop[]>();
  for (const rc of rcs) {
    const arr = m.get(rc.description) ?? [];
    arr.push(rc);
    m.set(rc.description, arr);
  }
  return [...m.entries()];
}

// the crop renders through the binary image pipeline — the rows
// are metadata and derive their pixels from the face itself
function RefcropThumb({
  faceId,
  rotation,
  inversion,
}: {
  faceId: number;
  rotation: number;
  inversion?: string;
}) {
  const img = useFaceImage(faceId);
  return img ? (
    <img src={img} alt="" style={rotStyle(rotation, inversion)} />
  ) : (
    <div className="face-img-loading" />
  );
}

function PersonView({ person, refcrops, snapshot, onOpenPrimary, onRemoveRefcrop, onRemovePerson, onUpdate, onMergeSimilar, onSelectRefcrop, onOpenRefcropImage, onOpenRefcropRoll, onOpenRefcropRollPath, onOpenFaces, facesOpen, onRematchFaces, onRestorePerson, paneGuardRef }: PersonViewProps) {
  // #560 — a person with no primary face (a RejectedN bin: rejected faces
  // are ineligible for primary, §4.5) still gets a face in the pane: the
  // highest-confidence non-discarded face is a DISPLAY fallback only — it
  // never writes primary_face_id and never enters refcrops or the
  // similarity reference (the same fallback face_similarities picks).
  const avatarFaceId = useMemo(() => {
    if (person.primary_face_id != null) return person.primary_face_id;
    return (snapshot?.faces ?? [])
      .filter((f) => f.person_id === person.id && f.state !== "discarded")
      .sort((a, b) => b.confidence - a.confidence || a.id - b.id)[0]?.id ?? null;
  }, [person.primary_face_id, person.id, snapshot]);
  const primaryImg = useFaceImage(avatarFaceId);
  const system = isRejectedBin(person.name); // §4.35 family
  // importer UnknownN clusters are also not merge anchors
  // (§4.28 — refused as merge targets, excluded from detection)
  const mergeAnchorable = !system && !/^unknown/i.test(person.name);
  // §4.62: the eligible pending faces of THIS person — the backend
  // additionally skips faces without a usable embedding
  const rematchIds = useMemo(
    () =>
      (snapshot?.faces ?? [])
        .filter((f) => f.person_id === person.id && isRematchEligible(f, person))
        .map((f) => f.id),
    [snapshot, person]
  );
  // #495 (§4.59): Restore's scope — every visible face of this person
  // (the person-level entry merely selects these faces)
  const restoreIds = useMemo(
    () =>
      (snapshot?.faces ?? [])
        .filter((f) => f.person_id === person.id && f.state !== "discarded")
        .map((f) => f.id),
    [snapshot, person]
  );
  // the refcrop image context menu (row-local state — the
  // menu's own outside-click/Esc handling lives in ContextMenu)
  const [rcMenu, setRcMenu] = useState<{ faceId: number } & Pick<MenuState, "x" | "y"> | null>(null);
  // (rule 54): the PANE's context menu — right-clicking
  // anywhere on the person details opens the Open-faces entry. Text
  // fields keep their own (webview) menu, and a right-click inside an
  // open menu keeps that menu; the refcrop rows stop propagation (their
  // menu wins). Row-local state, like rcMenu.
  const [paneMenu, setPaneMenu] = useState<Pick<MenuState, "x" | "y"> | null>(null);
  const paneMenuState: MenuState | null = paneMenu
    ? {
        x: paneMenu.x,
        y: paneMenu.y,
        groups: personPaneMenuGroups({
          facesOpen: !!facesOpen,
          onOpenFaces: () => {
            setPaneMenu(null);
            onOpenFaces?.(person.id);
          },
        }),
      }
    : null;
  // per-face lookups for the menu's gating — a stale row
  // (face gone from the snapshot) loses its image routes; an image with
  // no roll (last_import_id null) greys out the open routes (the image
  // menu's gating)
  const faceById = useMemo(
    () => new Map((snapshot?.faces ?? []).map((f) => [f.id, f])),
    [snapshot]
  );
  const rollImportByImage = useMemo(
    () => new Map((snapshot?.images ?? []).map((i) => [i.id, i.last_import_id])),
    [snapshot]
  );
  const rcMenuState = (faceId: number): MenuState => {
    const face = faceById.get(faceId);
    const imported =
      face != null && rollImportByImage.get(face.image_id) != null;
    const close = () => setRcMenu(null);
    const state: MenuState = {
      x: rcMenu?.x ?? 0,
      y: rcMenu?.y ?? 0,
      groups: refcropMenuGroups({
        faceKnown: face != null,
        imported,
        onSelect: () => { close(); onSelectRefcrop?.(faceId); },
        onRemove: () => { close(); onRemoveRefcrop(faceId); },
        onOpenImage: () => { close(); onOpenRefcropImage?.(faceId); },
        onOpenRoll: () => { close(); onOpenRefcropRoll?.(faceId); },
        onOpenRollPath: () => { close(); onOpenRefcropRollPath?.(faceId); },
      }),
    };
    return state;
  };
  // §4.38 — pane-local staging for the group list plus the
  // name/note drafts Update person commits; the staging resets whenever
  // the pane RE-ANCHORS (the person changes — tree select, any §4.37
  // path, a rename-merge onto the target) and the drafts resync on a
  // committed rename/note of the same person. (#461: every field is
  // draft-only until apply — focus movement never commits)
  const [ops, setOps] = useState<GroupOp[]>([]);
  const [nameDraft, setNameDraft] = useState(person.name);
  const [noteDraft, setNoteDraft] = useState(person.note ?? "");
  // the group list's pending drafts — the apply (Update person button
  // or Enter in any field, #461) stages them before the commit (the
  // blur-proof button never blurs it)
  const groupFlush = useRef<(() => GroupOp[]) | null>(null);
  const pidRef = useRef(person.id);
  useEffect(() => {
    if (pidRef.current !== person.id) {
      pidRef.current = person.id;
      setOps([]);
      setNameDraft(person.name);
      setNoteDraft(person.note ?? "");
    }
    // the id guard makes the wider dep list a no-op for same-person
    // name/note changes (the sync effects below own those)
  }, [person.id, person.name, person.note]);
  useEffect(() => setNameDraft(person.name), [person.name]);
  useEffect(() => setNoteDraft(person.note ?? ""), [person.note]);
  // crop rotations and flips are per-face — the primary face and
  // every refcrop spin/mirror with their own stored transform. The
  // lookup is a memoised id → {rotation, inversion} map (a `faces.find`
  // per crop per pane render would be O(n) per crop); App builds the
  // same shape for primaryRot
  const rotByFace = useMemo(
    () =>
      new Map(
        (snapshot?.faces ?? []).map((f) => [
          f.id,
          { rotation: f.rotation, inversion: f.inversion },
        ]),
      ),
    [snapshot]
  );
  const rotOf = (faceId: number) =>
    rotByFace.get(faceId) ?? { rotation: 0, inversion: "none" };
  const pathOptions = useGroupPathOptions(snapshot?.persons ?? []);
  // the staged result — the committed memberships with the ops applied
  const display = applyGroupOps(person.groups, ops);
  const commit = (next: GroupOp[]): Promise<boolean> => {
    // a successful commit clears the staging — the ops must never
    // replay over the already-committed result (the add/edit drafts
    // live inside GroupListEditor and clear themselves on staging)
    return (onUpdate?.(person.id, nameDraft, noteDraft, next) ?? Promise.resolve(false)).then(
      (ok) => {
        if (ok) setOps([]);
        return ok;
      }
    );
  };
  // (#461, §4.38): the pane's apply — the Update person action:
  // flush the group list's pending drafts, then commit the pending
  // name, note and staged ops in order. Enter in any pane field and
  // the Update person button are the SAME action.
  const apply = () => void commit(groupFlush.current?.() ?? ops);
  // (#485): the pending-delta handle App guards the pane-closing
  // navigations with. hasDelta() flushes the group list's un-staged
  // add/edit drafts into the staged ops first, then reports whether any
  // draft differs from the committed values; commit() is the Update
  // person action (it re-flushes, so a staged draft is never lost even
  // when the re-render between the two calls has not landed yet).
  // Registered on every render so the closures never go stale; cleared
  // on unmount (the pane is gone — nothing left to guard).
  useEffect(() => {
    if (!paneGuardRef) return;
    paneGuardRef.current = {
      hasDelta: () => {
        const next = groupFlush.current?.() ?? ops;
        return (
          next.length > 0 ||
          nameDraft !== person.name ||
          noteDraft !== (person.note ?? "")
        );
      },
      commit: () => commit(groupFlush.current?.() ?? ops),
    };
  });
  useEffect(
    () => () => {
      if (paneGuardRef) paneGuardRef.current = null;
    },
    [paneGuardRef]
  );
  return (
    <div
      className="dp-person"
      key={person.id}
      // (rule 54): the pane-level Open-faces route — text fields
      // (input/textarea/select) keep their own webview menu, and an
      // open context menu keeps its own right-clicks
      onContextMenu={(e) => {
        const el = e.target as HTMLElement;
        if (el.closest("input, textarea, select, .ctx-menu")) return;
        e.preventDefault();
        setPaneMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      {/* this avatar IS the primary face — or, for a person with no
          primary (a RejectedN bin, #560), its display-fallback face —
          clicking it opens the face's full image in focus mode (the old handler called
          setPrimary(primary_face_id): a self-no-op). Opening is the
          view-context-change path, honouring the confirm dialog (#123).
          #327: a real <button> (role/tabIndex/Enter like every other
          comparable control — it was the one missed div). */}
      <button
        type="button"
        className="dp-avatar"
        title={
          avatarFaceId != null
            ? person.primary_face_id != null
              ? "Open the primary face's full image (focus mode)"
              : "Open the person's face's full image (focus mode)"
            : undefined
        }
        onClick={() => avatarFaceId != null && onOpenPrimary(avatarFaceId)}
        disabled={avatarFaceId == null}
      >
        {primaryImg ? (
          <img
            src={primaryImg}
            alt=""
            style={rotStyle(
              rotOf(avatarFaceId ?? -1).rotation,
              rotOf(avatarFaceId ?? -1).inversion,
            )}
          />
        ) : (
          <span>▢</span>
        )}
      </button>
      {/* §4.35/#480 — the reject-bin persons (RejectedN) carry the SAME
          person-editing affordances as an `UnknownN` (#480 parity): the
          Name is rename-in-place out of the family via the assign route
          (the bin → assign-back route — the claim rule confirms the
          faces and the person re-seats by state), the group list is
          editable. Remove/Merge stay gated (§4.13/§4.28); the strings
          stay reference-free (§4.43) */}
      <Editable
        label="Name"
        value={person.name}
        persons={snapshot?.persons}
        title="Name — an existing person merges into (Enter applies all pending changes)"
        onDraft={setNameDraft}
        onApply={apply}
      />
      {/* §4.38 — the group LIST replaces the single field: every
        // REAL membership with an × that stages its removal — the status
        // seat is never a row (a seated person's list is empty, §4.35/
        // display rule); rows are editable inline (re-home that one
        // membership); Add group stages a new membership; the staged set
        // commits via Enter-in-add or the Update person button —
        // never per-gesture. the rows live in the SHARED
        // GroupListEditor (the Edit dialog fronts the same list when the
        // Name holds a known person) */}
      <div className="dp-field">
        <span>Groups ({display.length})</span>
        <GroupListEditor
          groups={person.groups}
          ops={ops}
          onOps={setOps}
          options={pathOptions}
          className="dp-groups"
          onAddCommit={commit}
          flushRef={groupFlush}
        />
      </div>
      <Editable
        label="Note"
        value={person.note ?? ""}
        multiline
        title="Note — free text about this person (Enter applies — Shift+Enter adds a line)"
        onDraft={setNoteDraft}
        onApply={apply}
      />
      <div className="dp-counts">
        <span>{person.counts.total} faces</span>
        <span className="c-prov">{person.counts.provisional} new</span>
        <span className="c-conf">{person.counts.confirmed} ✓</span>
        <span className="c-rej">{person.counts.rejected} ✕</span>
      </div>
      {/* §4.38/#480 — the action stack's top slot: Update person for
          EVERY person, bin persons included (#480 parity — the ✎
          Assign faces… special case is retired: rename-in-place via the
          Name field IS the bin → assign-back route). Directly above
          Remove person, styled like it: commits the pending name
          (rename-merge / assign route), the pending note and the staged
          group ops, in that order — the same action as Enter in any
          pane field (#461). mousedown must NOT blur the focused field:
          the click leaves the field focused with its draft intact */}
      {/* #496: the action buttons live in a 2-column grid (Update
          spans both rows' width as the primary commit; the rest pair
          up) instead of full-width stacked rows. The DOM order is
          unchanged — Update directly above Remove, Merge similar
          directly after Remove (C33/C65 adjacency contracts). */}
      <div className="dp-actions">
      <button
        type="button"
        className="dp-update"
        onMouseDown={(e) => e.preventDefault()}
        title={
          ops.length > 0
            ? "Commit the pending name/note and the staged group changes — same as Enter"
            : "Commit any pending name/note change — same as Enter"
        }
        onClick={apply}
      >
        ✓ Update person
      </button>
      {/* §4.35/§4.60/32.13 — a reject-bin person is removable like any
          other: the same soft-delete (listed under Deleted; faces stay
          linked, hidden from grids/counts, never rejected or re-homed
          — #476), matching the confirm dialog's copy. `system` still
          gates Merge, not Remove. */}
      <button
        className="bad dp-remove"
        title="Remove this person from the working list (listed under Deleted) — their faces leave the grids and counts but stay linked; not rejected or moved (no undo)"
        onClick={() => onRemovePerson?.(person.id)}
      >
        🗑 Remove person
      </button>
      {/* v13.0 / v13.1: the anchored Merge Similar route
          — the same §4.28 triage scoped to THIS person only (its own
          cluster). The button ALWAYS renders; for system persons
          (UnknownN clusters, RejectedN bins — refused as merge targets,
          like the pane's other system gating) it is greyed out with a
          why-tooltip: a missing button in an otherwise-identical pane
          reads as a bug. The ⧉ glyph matches the tree's merge button
          (#286) */}
      <button
        type="button"
        className="dp-merge-similar"
        onMouseDown={(e) => e.preventDefault()}
        disabled={!mergeAnchorable}
        title={
          mergeAnchorable
            ? "Find the persons similar to THIS one (near-identical names) and merge them"
            : system
              ? "A rejected cluster person can't be a merge target"
              : "An unknown cluster person can't be a merge target"
        }
        onClick={() => onMergeSimilar?.(person.id)}
      >
        ⧉ Merge similar
      </button>
      {/* §4.62/#446: rematch this person's pending faces onto the known
          persons — icon + text like every other pane action button
          (#496 grid; the icon-only rule is for the table/rule-bar
          actions, §4.61), disabled when none are eligible. Any active
          person qualifies (UnknownN or named): the reference corpus may
          have grown since the roll was imported. The backend filters
          faces without a usable embedding. Appended after Merge similar:
          the pane's action stack keeps its adjacency contracts — Update
          person directly above Remove person (§4.38, C33) and Merge
          similar directly after Remove (§4.28, C65). */}
      <button
        type="button"
        className="rematch dp-rematch"
        onMouseDown={(e) => e.preventDefault()}
        disabled={rematchIds.length === 0}
        title={
          rematchIds.length > 0
            ? `Rematch this person's ${rematchIds.length} pending face(s) onto the known persons — unmatched faces stay put`
            // the gate is eligibility (rematch.ts): a disabled ⇄ means
            // the person holds NO eligible pending face — the embedding
            // check is the backend's, not this button's reason
            : "No pending faces to rematch — only new (provisional) faces qualify"
        }
        onClick={() => onRematchFaces?.(rematchIds)}
      >
        ⇄ Rematch
      </button>
      {/* #495 (§4.59): Restore — every visible face of this person
          back to its import-time provisional person (the general
          undo). The button ALWAYS renders; with no faces it is greyed
          out with a why-tooltip, like Merge similar. App owns the
          single Accepted-face confirmation. */}
      <button
        type="button"
        className="dp-restore"
        onMouseDown={(e) => e.preventDefault()}
        disabled={restoreIds.length === 0}
        title={
          restoreIds.length > 0
            ? `Restore this person's ${restoreIds.length} face(s) to their import-time provisional persons — undoes reassignments`
            : "No faces to restore — this person holds no faces"
        }
        onClick={() => onRestorePerson?.(person.id)}
      >
        ↩ Restore
      </button>
      </div>
      <h3>
        Reference faces ({refcrops.length})
      </h3>
      <div className="dp-refcrops">
        {groupRefcrops(refcrops).map(([group, rows]) => (
          <div className="refcrop-group" key={group !== "" ? group : "none"}>
            <div className="refcrop-group-title">
              {group !== "" ? group : "no description"} ({rows.length})
            </div>
            {rows.map((rc) => (
              <div
                className="refcrop"
                key={rc.face_id}
                title={rc.filename}
                // the reference image is interactive — the
                // context menu carries Select/Remove/open routes, and the
                // double-click runs Select (the grid-focus action)
                onContextMenu={(e) => {
                  e.preventDefault();
                  // (rule 54): the row's menu wins over the pane's
                  e.stopPropagation();
                  setRcMenu({ x: e.clientX, y: e.clientY, faceId: rc.face_id });
                }}
                onDoubleClick={() => onSelectRefcrop?.(rc.face_id)}
              >
                <RefcropThumb
                  faceId={rc.face_id}
                  rotation={rotOf(rc.face_id).rotation}
                  inversion={rotOf(rc.face_id).inversion}
                />
                <span className="refcrop-desc">
                  {rc.pinned ? "📌 " : ""}#{rc.seq}
                </span>
                <button className="refcrop-x" title="Remove reference face" onClick={() => onRemoveRefcrop(rc.face_id)}>
                  ×
                </button>
              </div>
            ))}
          </div>
        ))}
        {refcrops.length === 0 && <span className="dim">no reference faces yet (confirm faces first)</span>}
      </div>
      {rcMenu && <ContextMenu menu={rcMenuState(rcMenu.faceId)} onClose={() => setRcMenu(null)} />}
      {paneMenuState && (
        <ContextMenu menu={paneMenuState} onClose={() => setPaneMenu(null)} />
      )}
    </div>
  );
}

function DetailPane(props: Props) {
  const { person, snapshot } = props;
  if (person) {
    return <PersonView {...props} person={person} />;
  }
  if (!snapshot) return <div className="dim">loading…</div>;
  // (rule 57): the no-selection Overview reports the RAW database
  // totals — the status filter never touches them (§4.10/#471)
  const t = { total: 0, provisional: 0, confirmed: 0, rejected: 0 };
  const faces = snapshot.faces;
  for (const f of faces) {
    t.total++;
    t[f.link_status as keyof typeof t]++;
  }
  const known = snapshot.persons.filter((p) => !p.name.startsWith("Unknown")).length;
  return (
    <div className="dp-summary">
      <h3>Overview</h3>
      <p>
        {snapshot.persons.length} persons ({known} named) · {snapshot.images.length} images ·{" "}
        {snapshot.imports.length} rolls
      </p>
      <p>
        {t.total} faces: <span className="c-prov">{t.provisional} new</span> ·{" "}
        <span className="c-conf">{t.confirmed} confirmed</span> ·{" "}
        <span className="c-rej">{t.rejected} rejected</span>
      </p>
      <p className="dim">
        Select a person in the tree, or work through the Review grid. After any change all panes
        refresh automatically.
      </p>
    </div>
  );
}

// memoised — App keeps the handler identities stable, so a
// re-render that changes none of this pane's own props skips it
export default memo(DetailPane);
