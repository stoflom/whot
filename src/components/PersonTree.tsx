// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

import {
  memo,
  useCallback,
  useEffect,
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MouseEvent as ReactMouseEvent,
  type SetStateAction,
} from "react";
import type { Person } from "../api";
import type { FaceFilter } from "../viewFilters";
import { useFaceImage } from "../hooks";
import NameTypeahead from "./NameTypeahead";
import { groupPathOptions } from "./PathTypeahead";
import { rotStyle } from "../rotation";
import { rematchOffered } from "../rematch";
import ContextMenu, { type MenuState } from "./ContextMenu";
// the dialog cluster (group dialogs + delete confirm) moved to
// TreeDialogs.tsx
import TreeDialogs, { type TreeGroupDialog, type ConfirmDeleteGroup } from "./TreeDialogs";
// the shared "is a face drag live" predicate (faceDrop.ts) — the
// ONE definition App's grid handlers and this pane's person-row drop
// targets both read (the dup merge)
import { faceDragLive } from "../faceDrop";
import { isRejectedBin } from "../personNames";
// (/): the tree structure and its queries are pure
// (treeIndex.ts, co-tested) — the pane receives the App-built tree and
// indexes it once per (tree, persons, filter) change
import { collapsedHidingPerson, indexTree, type TreeNode } from "../treeIndex";
// the ONE APG roving-tabindex handler (treeKeys.ts) — the
// model-driven variant walks the flattened visible list, not the DOM
import { rovingTreeModelKey } from "../treeKeys";
// (gui-design rule 31): the PURE tree-window module — the
// flatten pass + measured-height window math (treeWindow.ts), mirroring
// gridMount.ts. PersonTree applies the returned geometry; nothing else
// in this pane re-walks the tree.
import {
  flattenVisibleRows,
  treePrefix,
  treeWindowForScroll,
  treeWindowForTarget,
  TREE_MOUNT_INITIAL,
  type TreeHeights,
  type TreeRow,
  type TreeWindow,
} from "../treeWindow";
// the shared window poll — ONE clock for every
// windowed surface (fast cadence during a burst, idle heartbeat otherwise,
// paused while hidden) instead of this pane's own forever 120 ms timer
import { scheduleTick, nudgeWindowPoll } from "../windowScheduler";

// the APG tree key pattern shared by branch nodes and person rows —
// Enter/Space activate (branch toggle / person select), Up/Down move focus
// among the visible items (DOM order == display order), Right expands a
// branch, Left collapses it or climbs to the parent branch. Items are
// found by their `data-tree-key`; the focused one owns its keys
// (`data-owns-keys`) so App's global arrow-step guard bails out.

interface Props {
  /** the App-built tree (built once per treePersons change) — the
      pane no longer rebuilds it per render */
  tree: TreeNode;
  persons: Person[];
  selectedId: number | null;
  /** filter text is owned by App — the toolbar person-stepping needs the
      same visible order the tree renders (#31) */
  filter: string;
  onFilter: (v: string) => void;
  /** (§4.10, #471): the status filter — it prunes this pane's person
      list (personTreeMembers) AND the centre grid's cards (App's
      buildSections); no rectangle, thumbnail strip or the selection is
      ever filtered by it. Owned by App (whotrc `face_filter`, persisted) */
  faceFilter: FaceFilter;
  onFaceFilterChange: (f: FaceFilter) => void;
  onSelect: (id: number, e?: ReactMouseEvent) => void;
  /** multi-selection for bulk actions: ctrl/cmd-click toggles,
      shift-click extends over the visible order */
  selectedIds: Set<number>;
  /** inline rename of a person — set_person_name, errors surface as toast */
  onRename: (id: number, name: string) => void;
  /** select all pending faces of a person (context menu) */
  onSelectPending?: (id: number) => void;
  /** §4.62 — rematch the selected UnknownN persons' pending faces */
  onRematchPersons?: (ids: number[]) => void;
  /** remove persons — row menu + branch bulk menus (§4.13) */
  onRemovePersons: (ids: number[]) => void;
  /** #494 (§4.60) — hard delete zombies: purge `state='deleted'`
      persons; offered only where the target is already deleted */
  onHardDeletePersons?: (ids: number[]) => void;
  /** #495 (§4.59) — Restore: a person selection merely selects the
      faces associated with the persons (App expands the scope) */
  onRestorePersons?: (ids: number[]) => void;
  /** #563 (§4.60) — Undelete: Restore Person on an all-deleted
      scope flips the rows back to `created` */
  onUndeletePersons?: (ids: number[]) => void;
  /** §4.16 — rename/move a whole branch (prefix rewrite) */
  onRenameGroup: (oldPath: string, newPath: string) => void;
  /** §4.16 — delete a branch; its persons fall to their status
      seats (#165, §4.35) */
  onDeleteGroup: (path: string) => void;
  /** §4.16 — move persons (or a selection) into a group */
  onMovePersons: (ids: number[], path: string, src?: string) => void;
  /** §4.18 — add the typed path as an ADDITIONAL membership
      (every current group of the person(s) is kept) */
  onAddGroup: (ids: number[], path: string) => void;
  /** drag-drop validation errors surface as toast */
  onError?: (msg: string) => void;
  /** §4.28 — open the Merge Similar Persons triage dialog */
  onOpenMerge: () => void;
  /** §4.28 — merge a (multi-)selection into a person: context menu
      (no targetId → typeahead in the dialog) and DnD (targetId set) */
  onMergeInto: (ids: number[], targetId?: number) => void;
  /** §4.28 — rename-merge a multi-selection via the Edit dialog */
  onRenameSelection?: (ids: number[]) => void;
  /** person id -> primary face display transform (avatar spins +
      mirrors with the crop's stored rotation/flip) */
  primaryRot: Map<number, { rotation: number; inversion: string }>;
  /** (rule 34): a face drag from the centre pane is live — every
      person row is a merge-into target for it (null = no face drag).
      Rendered for the highlight/clear bookkeeping… */
  faceDragIds?: number[] | null;
  /** …but ACCEPTANCE reads this ref at event time: the working
      person-drag path is ref-driven for exactly this reason — a drop must
      not depend on a React re-render having landed mid-drag */
  faceDragRef?: { current: number[] | null };
  /** a face drag dropped on a person row — validation +
      confirmation live in App (same shared path as every merge) */
  onDropFaces?: (faceIds: number[], personId: number) => void;
  /** (rule 50): the tree's collapsed set is owned by App so it can
      persist across restarts — the component only renders + toggles it */
  collapsed: Set<string>;
  onSetCollapsed: Dispatch<SetStateAction<Set<string>>>;
}

function PersonRow({
  person,
  indent,
  rowKey,
  level,
  setsize,
  posinset,
  personOptions,
  selected,
  multi,
  renaming,
  rot,
  dropTarget,
  groupPath,
  tabbable,
  onSelect,
  onFocus,
  onKeyDown,
  onStartRename,
  onRename,
  onRenameCancel,
  onContextMenu,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
}: {
  person: Person;
  /** the px left-inset the flat layout renders the row at
      (10 + depth·14 — the renderNode value, kept exactly) */
  indent: number;
  /** the membership-unique row key (`p:<id>@<groupPath>`) —
      the roving-walk / focus / measured-height identity; a multi-group
      person (#156) renders one row per path and the bare `p:<id>` was
      ambiguous (the walk anchored and focused the FIRST membership) */
  rowKey: string;
  /** the APG tree position — aria-level/setsize/posinset;
      the flat windowed DOM has no nested wrappers to imply the hierarchy */
  level: number;
  setsize: number;
  posinset: number;
  /** name suggestions for the inline rename */
  personOptions: Person[];
  selected: boolean;
  multi: boolean;
  renaming: boolean;
  /** the primary face's stored display transform (crop spins +
      mirrors — #452: rotation and flip ride together) */
  rot: { rotation: number; inversion: string };
  /** highlighted as the merge target while persons are dragged over it */
  dropTarget: boolean;
  /** the row's branch path ('|' form) — the person-drag src */
  groupPath: string;
  /** the roving tabindex — only the focused row is tabbable */
  tabbable: boolean;
  /** id-carrying handlers with ONE shared identity (the pane's
      rowHandlers memo) — the per-row closures that defeated memo() are
      gone; the row binds its own id at the DOM boundary */
  onSelect: (id: number, e: ReactMouseEvent) => void;
  /** the focus target is the membership-unique ROW key — focusing
      one placement of a multi-group person must not light the others */
  onFocus: (key: string) => void;
  onKeyDown: (id: number, key: string, e: React.KeyboardEvent) => void;
  onStartRename: (id: number) => void;
  onRename: (id: number, name: string) => void;
  onRenameCancel: (id: number) => void;
  onContextMenu: (id: number, e: ReactMouseEvent) => void;
  /** drag the person — or the whole selection when part of one */
  onDragStart: (id: number, groupPath: string, e: React.DragEvent) => void;
  onDragEnd: () => void;
  /** merge-on-drop target */
  onDragOver: (id: number, e: React.DragEvent) => void;
  onDragLeave: (id: number) => void;
  onDrop: (id: number, e: React.DragEvent) => void;
}) {
  const img = useFaceImage(person.primary_face_id);
  // §4.60: a soft-deleted person's row is read-only (no
  // rename/drag) — the derived `Deleted` seat is their only placement.
  // #490/32.13: a reject-bin person is NOT read-only — rename (via
  // the assign route, which needs visible faces), drag and Remove
  // (a soft-delete) work like for any other person.
  const deleted = person.state === "deleted";
  const renameable =
    !deleted && !(isRejectedBin(person.name) && person.counts.total === 0);
  const [name, setName] = useState(person.name);
  useEffect(() => setName(person.name), [person.name, renaming]);
  const commit = () => {
    const v = name.trim();
    if (v && v !== person.name) onRename(person.id, v);
    onRenameCancel(person.id);
  };
  const cls = `tree-person${selected ? " selected" : ""}${multi ? " multi-selected" : ""}${dropTarget ? " merge-target" : ""}`;
  // a reject-bin person's tooltip (legacy `Rejected` or a
  // `RejectedN` cluster, §4.35) states the ways out in product
  // language, reference-free (§4.43) — #480: rename it out of the
  // family, accept it as-is (D2), or Revert its faces
  const title = isRejectedBin(person.name)
    ? `${person.name} — a rejected cluster person; open it to rename it out of the family, accept it as-is, Revert its faces, or Remove it (soft-deleted)`
    : deleted
      ? `${person.name} — soft-deleted; its faces stay linked but hidden`
      : `${person.groups.join(", ") || "(no group)"} — double-click to rename`;
  const inner = (
    <>
      <span className="tree-avatar">
        {img ? (
          // a press on the avatar must not start a native image
          // drag — the row is the drag source
          <img
            src={img}
            alt=""
            style={rotStyle(rot.rotation, rot.inversion)}
            draggable={false}
          />
        ) : (
          person.name[0]
        )}
      </span>
      {renaming ? (
        <NameTypeahead
          className="tree-rename"
          autoFocus
          value={name}
          onChange={setName}
          persons={personOptions}
          title="Rename — an existing person merges into (Enter commits, Esc cancels)"
          // suggestions everywhere; click-away commits, Esc (list
          // closed) cancels — the dropdown's Esc closes it first (§4.21)
          onLeave={commit}
          onEscape={() => setName(person.name)}
        />
      ) : (
        <span className="tree-name">{person.name}</span>
      )}
      {person.counts.provisional > 0 && (
        <span className="tree-count prov" title="provisional (new, unreviewed) faces">
          {person.counts.provisional}
        </span>
      )}
      <span className="tree-count total" title="all faces">
        {person.counts.total}
      </span>
    </>
  );
  // while renaming, the row must NOT stay a <button> — the
  // NameTypeahead input nesting inside a button is invalid HTML and
  // WebKit bubbles input clicks to the row's select handler / fights the
  // typeahead over focus. The renaming row is a bare <div> with the same
  // class/identity data (CSS class styling ⇒ identical geometry); the
  // input owns the interaction, click-away commits via onLeave.
  if (renaming) {
    return (
      <div
        data-person-id={person.id}
        // placement identity — the windowed tree can't be walked
        // by DOM order, tests hit-test placements by their full path
        data-group-path={groupPath}
        className={`${cls} renaming`}
        style={{ paddingLeft: indent }}
        title={title}
      >
        {inner}
      </div>
    );
  }
  return (
    <button
      data-person-id={person.id} // cursor hit-test for ←/→ stepping
      data-group-path={groupPath} // placement hit-test (windowed DOM)
      data-tree-key={rowKey} // membership-unique — querySelector is unambiguous
      style={{ paddingLeft: indent }}
      data-owns-keys
      role="treeitem"
      aria-selected={selected}
      // the hierarchy stays explicit for assistive technology
      aria-level={level}
      aria-setsize={setsize}
      aria-posinset={posinset}
      tabIndex={tabbable ? 0 : -1}
      className={cls}
      onClick={(e) => onSelect(person.id, e)}
      onFocus={() => onFocus(rowKey)}
      onKeyDown={(e) => onKeyDown(person.id, rowKey, e)}
      onDoubleClick={() => renameable && onStartRename(person.id)}
      onContextMenu={(e) => onContextMenu(person.id, e)}
      draggable={!renaming && !deleted}
      onDragStart={(e) => onDragStart(person.id, groupPath, e)}
      onDragEnd={onDragEnd}
      // (§4.60): a soft-deleted row is read-only — it is not a
      // merge target either, so neither a person drag nor a face drag
      // may land on it
      onDragOver={(e) => !deleted && onDragOver(person.id, e)}
      onDragLeave={() => onDragLeave(person.id)}
      onDrop={(e) => !deleted && onDrop(person.id, e)}
      title={title}
    >
      {inner}
    </button>
  );
}

// (): memoised — every row carries its own useFaceImage and DOM
// subtree; with the id-carrying handler identities shared (rowHandlers)
// and the per-row values passed as primitives, a tree selection, drag
// highlight, rename or filter keystroke re-renders only the rows whose
// own values moved
const MemoPersonRow = memo(PersonRow);

function PersonTree({ tree, persons, selectedId, filter, onFilter, faceFilter, onFaceFilterChange, onSelect, selectedIds, onRename, onSelectPending, onRematchPersons, onRemovePersons, onHardDeletePersons, onRestorePersons, onUndeletePersons, onRenameGroup, onDeleteGroup, onMovePersons, onAddGroup, onError, onOpenMerge, onMergeInto, onRenameSelection, primaryRot, faceDragIds, faceDragRef, onDropFaces, collapsed, onSetCollapsed }: Props) {
  // a face drag ending without a drop (Esc, drop outside) must
  // clear the merge-target highlight — the drag state itself lives in
  // App, only the highlight is ours
  useEffect(() => {
    if (faceDragIds == null) setDropPerson(null);
  }, [faceDragIds]);
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: number } | null>(null);
  // the filter input's context menu — a *Clear* entry beside the ×
  // button (gui-design 6.0)
  const [clearMenu, setClearMenu] = useState<MenuState | null>(null);
  const [branchMenu, setBranchMenu] = useState<{
    x: number;
    y: number;
    node: TreeNode;
    groupPath: string;      // '|' path — branch ops live in that namespace
    // #462: a status seat (New/Accepted/Rejected) opens the persons
    // bulk section only — a seat is not a group, so no Group section
    system: boolean;
  } | null>(null);
  // §4.16 — group dialogs: rename/move a branch, move persons,
  // add a group (supersedes person rows only — the typed path
  // becomes an ADDITIONAL membership, §4.18)
  const [groupDialog, setGroupDialog] = useState<TreeGroupDialog>(null);
  // §4.21 — one path-suggestion list per persons snapshot, shared
  // by every group-path field opened from the tree
  const pathOptions = useMemo(() => groupPathOptions(persons), [persons]);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState<ConfirmDeleteGroup | null>(null);
  // drag-and-drop state: what is dragged, and the hovered branch
  const dragRef = useRef<
    | { kind: "persons"; ids: number[]; /** the dragged placement's branch path*/
      src: string }
    | { kind: "branch"; path: string }
    | null
  >(null);
  const [dropPath, setDropPath] = useState<string | null>(null); // '' = Ungrouped node
  const [dropPerson, setDropPerson] = useState<number | null>(null); // merge target
  // the render-time views the row handlers read — refs (the
  // pendingRef pattern) so the shared rowHandlers identity never depends
  // on the selection or the highlight state
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const dropPersonRef = useRef(dropPerson);
  dropPersonRef.current = dropPerson;
  // (rule 34): face drag in flight — the EVENT-TIME views read the
  // ref (acceptance and the dropped payload come from the
  // ref, mirroring how the person-drag path reads dragRef); the state
  // view only drives the clear-on-end effect below
  // the shared live-face-drag predicate (ONE definition, faceDrop.ts)
  const liveFaceDrag = () => faceDragLive(faceDragRef?.current);
  const byId = useMemo(() => new Map(persons.map((p) => [p.id, p])), [persons]);
  // (rule 50): the collapsed set is owned by App (it persists across
  // restarts) — this component only renders + toggles it
  // the roving-tabindex focus — exactly one visible item (branch
  // node or person row) is tabbable; arrows move it (treeItemKey)
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  // the filter input stays crisp — the (heavier) row filtering
  // trails a frame behind the keystrokes instead of blocking them
  const deferredFilter = useDeferredValue(filter);
  const f = deferredFilter.trim().toLowerCase();
  // (): ONE post-order pass per (tree, persons, filter) change
  // produces every node's match/count — the render reads entries instead
  // of running the two recursive subtreeMatch walks and the recursive
  // countPersons sums per node (O(n·depth) → O(n) total, once)
  const treeIdx = useMemo(() => indexTree(tree, byId, deferredFilter), [tree, byId, deferredFilter]);

  // (gui-design rule 31): the PURE flatten — the linear
  // visible-row list the collapsed set + filter actually show (the
  // renderNode recursion, replaced). Everything below applies the window
  // geometry; nothing in this pane re-walks the tree.
  const rows = useMemo(
    () => flattenVisibleRows(tree, treeIdx, byId, collapsed, deferredFilter),
    [tree, treeIdx, byId, collapsed, deferredFilter]
  );
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  // (rule 31): the measured heights — keyed by row key, recorded by
  // the ResizeObserver below; only mounted rows are measurable, the rest
  // fall back to the per-kind estimate. The version bump re-derives the
  // prefix (the spacer + window offsets) from the fresh measurements.
  const heightsRef = useRef<TreeHeights>(new Map());
  const [heightsV, setHeightsV] = useState(0);
  // the window — the flattened rows in [start, end) mount; the boot
  // floor keeps a first paint populated (treeWindowForScroll)
  const [win, setWin] = useState<TreeWindow>({
    start: 0,
    end: Math.min(rows.length, TREE_MOUNT_INITIAL),
  });
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const winRef = useRef<HTMLDivElement | null>(null);
  const applyWindow = useCallback((w: TreeWindow) => {
    // a window change is activity — the shared poll runs at the fast
    // cadence for the burst after it; the bail-out keeps an identical
    // window stable (an unmoved scroll place costs one compare, the grid's
    // rule)
    nudgeWindowPoll();
    setWin((prev) => (prev.start === w.start && prev.end === w.end ? prev : w));
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- heightsRef is a ref by construction (pattern)
  const prefix = useMemo(() => treePrefix(rows, heightsRef.current), [rows, heightsV]);
  // the scroll callbacks read the CURRENT prefix through a ref —
  // they are subscribed to the shared clock, not re-created per render,
  // and a stale prefix would derive the window over old heights
  const prefixRef = useRef<number[] | undefined>(undefined);
  prefixRef.current = prefix;
  // window-then-focus — an arrow past the window edge mounts the
  // window around the target first, then the layout effect below scrolls
  // + focuses it (it re-runs once the window lands)
  const pendingFocusRef = useRef<string | null>(null);
  const focusRowKey = useCallback((key: string | null) => {
    if (key == null) return;
    setFocusedKey(key);
    pendingFocusRef.current = key;
  }, []);
  useLayoutEffect(() => {
    const key = pendingFocusRef.current;
    if (key == null) return;
    const list = rowsRef.current;
    const idx = list.findIndex((r) => r.key === key);
    if (idx < 0) {
      pendingFocusRef.current = null; // the row vanished (filter/collapse)
      return;
    }
    const start = Math.min(win.start, list.length);
    const end = Math.max(start, Math.min(win.end, list.length));
    if (idx < start || idx >= end) {
      // viewport-covered target window — window-then-focus never
      // leaves blank space below the target row
      applyWindow(
        treeWindowForTarget(
          idx,
          list.length,
          scrollRef.current?.clientHeight ?? 600,
          list,
          prefixRef.current
        )
      );
      return;
    }
    const el = winRef.current?.querySelector<HTMLElement>(`[data-tree-key="${key}"]`);
    if (el) {
      el.scrollIntoView({ block: "nearest" });
      el.focus();
      pendingFocusRef.current = null;
    }
  });
  // #448 — reveal-on-anchor. The anchor is the model state the centre grid
  // and the right pane follow; when it CHANGES from outside this pane (a
  // card click, Review ‹ › stepping, a review advance) the anchored person's
  // row must become visible. A collapsed branch is visible in principle, so
  // the branches hiding the row are expanded FIRST, then the row is
  // windowed and scrolled into view. DOM focus is NOT taken — the grid keeps
  // its keyboard state and the roving tabindex stays where the user left it
  // (the keyboard path above is the only one that focuses). The first paint
  // does not reveal: the tree boots at its saved scroll place.
  const lastAnchorRef = useRef<number | null>(selectedId);
  const [revealId, setRevealId] = useState<number | null>(null);
  useEffect(() => {
    if (lastAnchorRef.current === selectedId) return;
    lastAnchorRef.current = selectedId;
    setRevealId(selectedId);
  }, [selectedId]);
  // open every collapsed branch hiding the anchor — App owns the set
  // (rule 50), so the pane only asks; the rows re-derive on the change and
  // the layout effect below scrolls once they land
  useEffect(() => {
    if (revealId == null) return;
    const hiding = collapsedHidingPerson(tree, revealId, collapsed, f);
    if (hiding.length === 0) return;
    onSetCollapsed((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const p of hiding) {
        if (next.delete(p)) changed = true;
      }
      return changed ? next : prev;
    });
  }, [revealId, tree, collapsed, f, onSetCollapsed]);
  // the reveal target's row — the FIRST visible placement of the anchor in
  // the row order (a multi-group person renders under every path)
  const revealKey = useMemo(() => {
    if (revealId == null) return null;
    const row = rows.find((r) => r.kind === "person" && r.person?.id === revealId);
    return row?.key ?? null;
  }, [rows, revealId]);
  // window-then-scroll, NO focus — the same idiom as the focus effect above
  // (no dep array, by design: it re-runs once the window lands). The
  // setState terminates the chain: the target is cleared as soon as it is
  // scrolled (or found gone), so a settled anchor never re-enters.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- no dep array by design (the window-then-scroll idiom)
  useLayoutEffect(() => {
    const key = revealKey;
    if (key == null) return;
    const list = rowsRef.current;
    const idx = list.findIndex((r) => r.key === key);
    if (idx < 0) {
      setRevealId(null); // filtered away — an informed no-op (#448)
      return;
    }
    const start = Math.min(win.start, list.length);
    const end = Math.max(start, Math.min(win.end, list.length));
    if (idx < start || idx >= end) {
      // viewport-covered target — window-then-scroll never leaves the
      // target row unmounted (#448)
      applyWindow(
        treeWindowForTarget(
          idx,
          list.length,
          scrollRef.current?.clientHeight ?? 600,
          list,
          prefixRef.current
        )
      );
      return;
    }
    const el = winRef.current?.querySelector<HTMLElement>(`[data-tree-key="${key}"]`);
    if (el) el.scrollIntoView({ block: "nearest" });
    setRevealId(null);
  });
  // the window slides with the scroll place — onScroll + the shared
  // poll (ONE clock for every windowed surface — fast cadence during
  // a burst, idle heartbeat otherwise, paused while hidden; programmatic
  // scrolls never fire a scroll event in WebKit, and rAF is frame-starved
  // in automated contexts). The bail-out (applyWindow) keeps it cheap.
  const onTreeScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const list = rowsRef.current;
    if (list.length === 0) return;
    applyWindow(
      treeWindowForScroll(
        el.scrollTop,
        el.clientHeight,
        list,
        heightsRef.current,
        undefined,
        prefixRef.current // the memoised prefix — no per-tick rebuild
      )
    );
  }, [applyWindow]);
  // a subscription to the shared clock — the tick is the
  // programmatic-scroll fallback; onTreeScroll covers user scrolls
  useEffect(() => {
    let last = -1;
    const tick = () => {
      const el = scrollRef.current;
      if (el) {
        const st = el.scrollTop;
        if (st !== last) {
          last = st;
          onTreeScroll();
        }
      }
    };
    return scheduleTick(tick);
  }, [onTreeScroll]);
  // viewport observation — a size change (divider drag, maximise,
  // zoom) fires NO scroll event; the ResizeObserver re-derives the window
  // at the current place so the viewport never sits over unmounted rows
  useLayoutEffect(() => {
    const el = scrollRef.current;
    // jsdom (the component tests) has no ResizeObserver — the window
    // simply re-derives on scroll/rows changes there
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const list = rowsRef.current;
      if (list.length === 0) return;
      applyWindow(
        treeWindowForScroll(
          el.scrollTop,
          el.clientHeight,
          list,
          heightsRef.current,
          undefined,
          prefixRef.current
        )
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [applyWindow]);
  // re-derive ONLY on a rows change (a filter keystroke, a collapse
  // toggle, a tree edit) — a height-only update (a measurement settling
  // over an estimate) must NOT slide the window: the shrink of the prefix
  // under a stationary scrollTop would move the DOM out from under the
  // reader (the grid's C59 lesson)
  const lastRowsRef = useRef<TreeRow[] | null>(null);
  useLayoutEffect(() => {
    if (lastRowsRef.current === rows) return;
    lastRowsRef.current = rows;
    const el = scrollRef.current;
    applyWindow(
      treeWindowForScroll(
        el?.scrollTop ?? 0,
        el?.clientHeight ?? 600,
        rows,
        heightsRef.current,
        undefined,
        prefixRef.current
      )
    );
  }, [rows, applyWindow]);
  // (rule 31): measure the mounted window rows — the real height is
  // recorded under the row key and every later mapping uses it
  useLayoutEffect(() => {
    const root = winRef.current;
    if (!root) return;
    // jsdom (the component tests) has no ResizeObserver — the measured
    // heights simply stay at the per-kind estimate there
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      let changed = false;
      for (const en of entries) {
        const el = en.target as HTMLElement;
        const key = el.getAttribute("data-tree-key");
        if (key == null) continue;
        const h = Math.round(el.offsetHeight);
        if (heightsRef.current.get(key) !== h) {
          heightsRef.current.set(key, h);
          changed = true;
        }
      }
      if (changed) setHeightsV((v) => v + 1);
    });
    root.querySelectorAll("[data-tree-key]").forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [win.start, win.end, rows]);

  // keep exactly one visible item tabbable — seed the first row
  // on mount, and if a re-render leaves `focusedKey` pointing at a row the
  // flatten does not show (collapsed away, filtered out), fall back to
  // the first visible one. The check reads the MODEL, not the DOM (the DOM
  // only carries the window).
  useEffect(() => {
    if (rows.length === 0) {
      if (focusedKey != null) setFocusedKey(null);
      return;
    }
    if (focusedKey == null || !rows.some((r) => r.key === focusedKey)) {
      setFocusedKey(rows[0].key);
    }
  }, [focusedKey, rows]);

  const toggle = (path: string) =>
    onSetCollapsed((prev) => {
      const n = new Set(prev);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });

  // structural paths of every branch (persons or sub-branches), mirroring
  // the path scheme used by renderNode — for roll-up-all
  const collectBranchPaths = (node: TreeNode, prefix: string): string[] => {
    const out: string[] = [];
    for (const c of node.children) {
      const p = prefix ? `${prefix}/${c.name}` : c.name;
      if (c.personIds.length > 0 || c.children.length > 0) {
        out.push(p);
        out.push(...collectBranchPaths(c, p));
      }
    }
    return out;
  };
  const rollUpAll = () => onSetCollapsed(new Set(collectBranchPaths(tree, "")));
  const rollDownAll = () => onSetCollapsed(new Set());

  // structural (unfiltered) person ids of a branch — bulk remove.
  // dedupe — a multi-group person sits in several sub-branches and
  // must not be removed (or confirmed) twice.
  const collectSubtreeIds = (node: TreeNode): number[] => {
    const seen = new Set<number>();
    const walk = (n: TreeNode): number[] => {
      for (const id of n.personIds) seen.add(id);
      n.children.forEach(walk);
      return [];
    };
    walk(node);
    return [...seen];
  };
  const menuTargets = menu
    ? selectedIds.has(menu.id) && selectedIds.size > 1
      ? [...selectedIds]
      : [menu.id]
    : [];
  const branchIds = branchMenu ? collectSubtreeIds(branchMenu.node) : [];
  // #494: the Deleted seat and deleted-person leaves — the only
  // targets of a hard delete (a mixed scope purges its deleted part)
  const deletedMenuIds = menuTargets.filter((id) => byId.get(id)?.state === "deleted");
  const deletedBranchIds = branchIds.filter((id) => byId.get(id)?.state === "deleted");
  // #462/#490/32.13: the branch scope's gates mirror the person menu's —
  // the bulk entries grey out when ANY subtree person is soft-deleted
  // (§4.60); a reject-bin person keeps every entry (it is removable);
  // an empty branch (a cleared status seat) offers nothing; rematch
  // keeps §4.62's coarse gate over the whole subtree
  const branchEmpty = branchIds.length === 0;
  const deletedInBranch = branchIds.some((id) => byId.get(id)?.state === "deleted");
  const rematchInBranch = rematchOffered(branchIds, byId);
  // #462: the branch-scope labels count the subtree — singular for a
  // one-person branch (the person menu's N-labels mirrored)
  const branchN = branchIds.length === 1 ? "1 person" : `${branchIds.length} persons`;
  // #490/32.13: a soft-deleted person greys every mutating entry
  // (§4.60); a reject-bin person keeps every entry, including Remove
  // (now a soft-delete), except that a single bin with no visible
  // faces greys Rename… (the assign route needs faces).
  const deletedInMenu = menuTargets.some((id) => byId.get(id)?.state === "deleted");
  // Restore splits by scope (#563/#495): an all-deleted scope
  // undeletes; a live scope reverts its faces; a mixed scope
  // gates — the two Restores are different actions and never
  // share one click. The Deleted seat's branch scope is all-deleted.
  const personRestoreEntry =
    deletedMenuIds.length > 0 && deletedMenuIds.length === menuTargets.length
      ? onUndeletePersons
        ? [
            {
              label:
                menuTargets.length > 1
                  ? `Restore ${menuTargets.length} persons`
                  : "Restore person",
              onClick: () => onUndeletePersons(deletedMenuIds),
              disabled: false,
            },
          ]
        : []
      : onRestorePersons
        ? [
            {
              label:
                menuTargets.length > 1
                  ? `Restore ${menuTargets.length} persons`
                  : "Restore person",
              onClick: () => onRestorePersons(menuTargets),
              disabled: deletedInMenu,
            },
          ]
        : [];
  const branchRestoreEntry =
    deletedBranchIds.length > 0 && deletedBranchIds.length === branchIds.length
      ? onUndeletePersons
        ? [
            {
              label: `Restore ${branchN}`,
              onClick: () => onUndeletePersons(deletedBranchIds),
              disabled: false,
            },
          ]
        : []
      : onRestorePersons
        ? [
            {
              label: `Restore ${branchN}`,
              onClick: () => onRestorePersons(branchIds),
              disabled: deletedInBranch || branchEmpty,
            },
          ]
        : [];
  // §4.14: the one-person-only entries grey out for a multi-scope
  const manyInMenu = menuTargets.length > 1;
  const singleTarget = menuTargets.length === 1 ? byId.get(menuTargets[0]) : undefined;
  const renameDisabled =
    deletedInMenu ||
    manyInMenu ||
    (singleTarget != null && isRejectedBin(singleTarget.name) && singleTarget.counts.total === 0);
  // §4.62/#446/32.13: rematch is offered when ANY targeted person is
  // active — UnknownN, named or RejectedN — holding a provisional or
  // rejected face (the predicate lives in rematch.ts, unit-pinned).
  // A mixed multi-selection is not wholly greyed out; the action rematches the
  // eligible subset (an empty eligible set at click time reports the quiet
  // toast)
  const rematchInMenu = rematchOffered(menuTargets, byId);

  // ------------------------------------------------------------ drag & drop (§4.16)

  const startDragBranch = (e: React.DragEvent, groupPath: string) => {
    dragRef.current = { kind: "branch", path: groupPath };
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", groupPath);
  };
  const clearDrag = () => {
    dragRef.current = null;
    setDropPath(null);
    setDropPerson(null);
  };
  const acceptDrop = (e: React.DragEvent, target: string) => {
    // face drags target person rows only — branches refuse them
    // (ref-checked at event time,)
    if (liveFaceDrag()) return;
    // target '' = the Ungrouped node: persons drop ungrouped, a branch
    // re-homes at the top level (its leaf name only)
    e.preventDefault();
    e.stopPropagation();
    const d = dragRef.current;
    clearDrag();
    if (!d) return;
    if (d.kind === "persons") {
      // the dragged placement's src rides along — the drop
      // re-homes that membership; without src (no placement context) the
      // §4.16 dialog-style replace-all keeps its meaning
      onMovePersons(d.ids, target, d.src);
      return;
    }
    const src = d.path;
    if (target) {
      if (target === src || target.startsWith(`${src}|`)) {
        onError?.("a branch cannot be moved inside itself"); // cycle guard
        return;
      }
    }
    const leaf = src.split("|").pop() ?? src;
    const dest = target ? `${target}|${leaf}` : leaf;
    if (dest !== src) onRenameGroup(src, dest);
  };
  const dragOver = (e: React.DragEvent, target: string) => {
    if (!dragRef.current) return;
    if (liveFaceDrag()) return; // face drags do not target branches
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    if (dropPath !== target) setDropPath(target);
  };

  // (): ONE handler set for every row — id-carrying and identity
  // stable across renders. Everything the handlers read lives behind a
  // ref (the pendingRef pattern, §4.44 rule 44): the selection, the drop
  // highlight, the snapshot map, and App's own callbacks (whose
  // identities legitimately move with the snapshot/selection — the pane
  // must not inherit that churn into every row). The row binds its own
  // id at the DOM boundary.
  const byIdRef = useRef(byId);
  byIdRef.current = byId;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onRenameRef = useRef(onRename);
  onRenameRef.current = onRename;
  const mergeIntoRef = useRef(onMergeInto);
  mergeIntoRef.current = onMergeInto;
  const dropFacesRef = useRef(onDropFaces);
  dropFacesRef.current = onDropFaces;
  const rowHandlers = useMemo(() => {
    // `clearDrag` (the shared tree-drag clear, above) and
    // `liveFaceDrag` (the shared face-drag predicate, above) are the
    // single definitions — no local dups
    return {
      onSelect: (id: number, e: ReactMouseEvent) => onSelectRef.current(id, e),
      // the row's keyboard home — focus moves the roving tabindex,
      // arrows/Enter run the APG tree pattern (the parent branch is the
      // row's nearest .tree-node ancestor, read from the DOM)
      // the key IS the membership-unique row key
      onFocus: (key: string) => setFocusedKey(key),
      onKeyDown: (id: number, key: string, e: React.KeyboardEvent) => {
        // model-driven — the walk is over the flattened rows, not
        // the (windowed) DOM; focusRowKey applies window-then-focus.
        // the walk anchors on the FOCUSED membership, not the
        // person's first placement
        rovingTreeModelKey(e, {
          rows: rowsRef.current,
          id: key,
          onActivate: () => onSelectRef.current(id),
          onToggle: () => {},
          onFocusKey: focusRowKey,
        });
      },
      onStartRename: (id: number) => setRenamingId(id),
      onRename: (id: number, name: string) => onRenameRef.current(id, name),
      onRenameCancel: (_id: number) => setRenamingId(null),
      onContextMenu: (id: number, e: ReactMouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setMenu({ x: e.clientX, y: e.clientY, id });
      },
      // drag the person — or the whole selection when part of one
      onDragStart: (id: number, groupPath: string, e: React.DragEvent) => {
        // §4.60: a soft-deleted person never drags. #490: a reject-bin
        // person drags like any other person (drop = membership
        // re-home or merge-as-source, both bin-capable now)
        if (byIdRef.current.get(id)?.state === "deleted") return;
        const sel = selectedIdsRef.current;
        const ids = sel.has(id) && sel.size > 1 ? [...sel] : [id];
        // the dragged placement's branch path rides along —
        // the drop re-homes THAT membership (owner ruling: the
        // dragged-from group leaves the person, the target group is
        // filed, other memberships are kept)
        dragRef.current = { kind: "persons", ids, src: groupPath };
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", `${ids.length} person(s)`); // firefox needs data
      },
      onDragEnd: clearDrag,
      // (§4.28): dragging persons ONTO a person row = merge into it —
      // a new drop-target type beside the branch/Ungrouped drops.
      // (rule 34) adds the same row as a target for FACE drags from the
      // centre pane. Branch drags deliberately fall through (no
      // stopPropagation) so hovering a person row inside a branch still
      // targets that branch.
      onDragOver: (id: number, e: React.DragEvent) => {
        const d = dragRef.current;
        if (d && d.kind === "persons") {
          e.preventDefault();
          e.stopPropagation(); // the branch under this row must not highlight
          e.dataTransfer.dropEffect = "move";
          if (dropPersonRef.current !== id) setDropPerson(id);
          return;
        }
        if (liveFaceDrag()) {
          // face payload — person rows accept (ref-checked at
          // event time,)
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "move";
          if (dropPersonRef.current !== id) setDropPerson(id);
        }
      },
      onDragLeave: (id: number) => {
        if (
          (dragRef.current?.kind === "persons" || liveFaceDrag()) &&
          dropPersonRef.current === id
        ) {
          setDropPerson(null);
        }
      },
      onDrop: (id: number, e: React.DragEvent) => {
        const d = dragRef.current;
        if (d && d.kind === "persons") {
          e.preventDefault();
          e.stopPropagation();
          const ids = d.ids;
          clearDrag();
          // validation + confirmation live in App (shared with
          // menu/dialog, §4.28)
          mergeIntoRef.current(ids, id);
          return;
        }
        const faces = faceDragRef?.current ?? null;
        if (faces && faces.length > 0) {
          // face payload → face-level merge (ref at drop time,)
          e.preventDefault();
          e.stopPropagation();
          clearDrag();
          dropFacesRef.current?.(faces, id);
        }
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ref-only by construction
  }, []);

  // the windowed render — only the rows in [start, end) mount; the
  // spacer gives .tree-scroll its estimated total height and the window
  // rows sit absolutely on it (the grid's spacer/window pattern, rule 31)
  const start = Math.min(win.start, rows.length);
  const end = Math.max(start, Math.min(win.end, rows.length));

  const renderBranchRow = (row: TreeRow) => {
    const node = row.node as TreeNode;
    return (
      <div
        // the row key — the windowed array reconciles by key (branch
        // paths are unique, so the row key IS the React key; the person
        // rows below need the group-path suffix for their duplicates).
        // Without a key a window slide remounts every branch row by array
        // index, and a focused branch row loses focus to <body> (WebKit
        // fires no focusout on a removed focused node — the
        // window-then-focus pending ref is already spent).
        key={row.key}
        // (§4.41): the status branches speak the status colours
        className={`tree-node${dropPath === row.dropTarget ? " drop-target" : ""}${
          row.system ? ` status-${node.name.toLowerCase()}` : ""
        }`}
        style={{ paddingLeft: row.indent }}
        // APG tree branch — roving tabindex, Enter/Space + Left/Right
        // toggle, Up/Down move focus, Left on a collapsed branch climbs
        role="treeitem"
        aria-expanded={row.collapsible ? !row.collapsed : undefined}
        // the flat windowed DOM keeps the hierarchy explicit
        // for assistive technology — the flatten states it (aria-level,
        // setsize, posinset) instead of implying it by nesting
        aria-level={row.depth + 1}
        aria-setsize={row.setsize}
        aria-posinset={row.posinset}
        tabIndex={focusedKey === row.key ? 0 : -1}
        data-tree-key={row.key}
        data-group-path={row.groupPath} // branch hit-test (windowed DOM)
        data-owns-keys
        onClick={() => (row.collapsible ? toggle(row.path) : undefined)}
        onFocus={() => setFocusedKey(row.key)}
        onKeyDown={(e) =>
          // model-driven walk (treeKeys.ts) — window-then-focus
          rovingTreeModelKey(e, {
            rows,
            id: row.key,
            onActivate: () => toggle(row.path),
            onToggle: () => toggle(row.path),
            onFocusKey: focusRowKey,
          })
        }
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          // virtual branches are fail-visible fallbacks — no menu;
          // status seats (New/Accepted/Rejected) open the persons bulk
          // section only (#462); the Deleted seat (§4.60) opens it too
          // — #494: its bulk section carries only the Hard delete entry
          // (every other entry is gated by the deleted gate)
          if (row.virtual) return;
          setBranchMenu({
            x: e.clientX,
            y: e.clientY,
            node,
            groupPath: row.groupPath,
            system: row.system ?? false,
          });
        }}
        draggable={!row.virtual && !row.system}
        onDragStart={(e) => !row.virtual && !row.system && startDragBranch(e, row.groupPath)}
        onDragEnd={clearDrag}
        onDragOver={(e) => (row.system ? undefined : dragOver(e, row.dropTarget as string))}
        onDragLeave={(e) => {
          e.stopPropagation();
          if (dropPath === row.dropTarget) setDropPath(null);
        }}
        onDrop={(e) => (row.system ? undefined : acceptDrop(e, row.dropTarget as string))}
      >
        {row.collapsible ? (
          <span className="tree-arrow">{row.collapsed ? "▸" : "▾"}</span>
        ) : (
          <span className="tree-arrow" />
        )}
        <span className="tree-node-name">{node.name}</span>
        {/* (#433): branch rows mirror the person-row badges — provisional
            (if any) + accumulated total, summed over the subtree's
            listed persons */}
        {row.prov > 0 && (
          <span className="tree-count prov" title="new (provisional) faces in this branch">
            {row.prov}
          </span>
        )}
        <span className="tree-count total" title="all faces in this branch">
          {row.count}
        </span>
      </div>
    );
  };

  return (
    <div className="person-tree">
      {/* gui-design 6.1 (§3): the left-pane top
          bar — three rows: the search input (flex) + Clear (×) on top,
          then the TREE-LOCAL status filter seg, then the roll controls +
          Merge Similar. The old *Review — N pending* button is gone: the
          top bar's status totals (§4.41) show the pending count. */}
      <div className="tree-header">
        <div className="tree-tools">
          {/* gui-design 6.1: row 1 — search input + Clear (×)*/}
          <div className="tree-filter-row">
            <input
              className="tree-filter"
            placeholder="search persons…"
            title="Filter the tree by person name or group"
            value={filter}
            onChange={(e) => onFilter(e.target.value)}
            onContextMenu={(e) => {
              e.preventDefault();
              setClearMenu({
                x: e.clientX,
                y: e.clientY,
                groups: [
                  {
                    items: [
                      {
                        label: "Clear",
                        disabled: filter === "",
                        onClick: () => onFilter("")
                      },
                    ],
                  },
                ],
              });
            }}
            />
            <button
              className="ghost dismiss"
              onClick={() => onFilter("")}
              disabled={filter === ""}
              title="Clear the search filter"
            >
              ×
            </button>
          </div>
          {/* (§4.10, #471): row 2 — the status filter:
              a compact segmented control. It decides which persons this
              tree lists AND which cards the centre grid renders
              (rule 10) — the grid shows only cards of the chosen
              status; switching it never drops the selection. The titles
              stay reference-free (§4.43) */}
          <div className="tree-status-row">
            <span
              className="seg tree-seg"
              role="group"
              aria-label="status filter"
              title="List only persons holding at least one face of the chosen status — the centre grid shows only cards of that status too"
            >
              <button
                className={faceFilter === "all" ? "active" : ""}
                data-value="all"
                onClick={() => onFaceFilterChange("all")}
              >
                All
              </button>
              <button
                className={faceFilter === "provisional" ? "active" : ""}
                data-value="provisional"
                onClick={() => onFaceFilterChange("provisional")}
              >
                New
              </button>
              <button
                className={faceFilter === "confirmed" ? "active" : ""}
                data-value="confirmed"
                onClick={() => onFaceFilterChange("confirmed")}
              >
                Accepted
              </button>
              <button
                className={faceFilter === "rejected" ? "active" : ""}
                data-value="rejected"
                onClick={() => onFaceFilterChange("rejected")}
              >
                Rejected
              </button>
            </span>
          </div>
          {/* gui-design 6.1: row 3 — roll controls + Merge Similar*/}
          <div className="tree-actions-row">
            <button
              className="ghost"
              onClick={rollUpAll}
              disabled={f !== ""}
              title={f !== "" ? "Clear the search filter first" : "Collapse (roll up) all branches"}
            >
              ⌃
            </button>
            <button className="ghost" onClick={rollDownAll} title="Expand (roll down) all branches">
              ⌄
            </button>
            {/* §4.28 + the merge-similar dialog — icon-only like
                the ⌃/⌄ neighbours (v12.7/#286); the wording lives in
                the tooltip, reference-free (§4.43) */}
            <button
              className="ghost merge-open"
              onClick={onOpenMerge}
              title="Merge Similar Persons — find and combine near-identical names"
            >
              ⧉
            </button>
          </div>
        </div>
      </div>
      {clearMenu && (
        <ContextMenu menu={clearMenu} onClose={() => setClearMenu(null)} />
      )}
      {/* the APG tree.tree-scroll is the scroll body AND the
          tree role home; only the windowed rows mount (rule 31): the
          spacer carries the estimated total height, the window rows sit
          absolutely on it. The container swallows the root context menu
          like the old root wrapper did — branch/person rows stopPropagation
          with their own menus. */}
      <div
        className="tree-scroll"
        ref={scrollRef}
        onScroll={onTreeScroll}
        // the selection is model state — the window may not carry
        // the selected row, so the tree exposes WHO is selected here
        // (hit-test contract, like the data-person-id)
        data-selected-person={selectedId ?? ""}
        role="tree"
        aria-label="persons and groups"
        onContextMenu={(e) => e.preventDefault()}
      >
        {/* (§4.10): the tree's empty state — a short
            dim line when the status filter matches no person (the
            centre grid carries its own guidance, #471). The §4.41
            guard dialogs are gone with the global filter (#390 retires
            the remnants) */}
        {rows.length === 0 && faceFilter !== "all" && (
          <div className="tree-filter-empty">no persons match this filter</div>
        )}
        {/* the spacers/window wrappers are presentational —
            role=none puts the treeitems directly under the tree */}
        <div className="tree-spacer" role="none" style={{ height: prefix[rows.length] ?? 0 }}>
          <div
            className="tree-window"
            role="none"
            ref={winRef}
            style={{ position: "absolute", top: prefix[start] ?? 0, left: 0, right: 0 }}
          >
            {rows.slice(start, end).map((row) => {
              if (row.kind === "branch") return renderBranchRow(row);
              const p = row.person;
              if (!p) return null;
              return (
                <MemoPersonRow
                  // the React key must be UNIQUE within the
                  // windowed array — a multi-group person renders
                  // under EVERY path. row.key IS the
                  // membership-unique key (`p:<id>@<groupPath>`), so the
                  // React key, the data-tree-key, the roving walk and the
                  // measured-heights map all share ONE identity (the
                  // duplicate-key guard: C48's rename-merge counts one row
                  // per membership).
                  key={row.key}
                  rowKey={row.key}
                  level={row.depth + 1}
                  setsize={row.setsize}
                  posinset={row.posinset}
                  person={p}
                  indent={row.indent}
                  personOptions={persons}
                  selected={selectedId === p.id}
                  multi={selectedIds.has(p.id)}
                  renaming={renamingId === p.id}
                  rot={primaryRot.get(p.id) ?? { rotation: 0, inversion: "none" }}
                  groupPath={row.groupPath}
                  tabbable={focusedKey === row.key}
                  {...rowHandlers}
                  dropTarget={dropPerson === p.id}
                />
              );
            })}
          </div>
        </div>
      </div>
      {menu && (
        <ContextMenu
          menu={{
            x: menu.x,
            y: menu.y,
            groups: [
              {
                items: [
                  {
                    label: "Open person",
                    onClick: () => onSelect(menu.id),
                    disabled: manyInMenu, // one person at a time
                  },
                  {
                    label: "Rename…",
                    onClick: () => setRenamingId(menu.id),
                    // inline rename is single-person — the
                    // multi-scope has 'Rename N persons to…' below;
                    // #490: a face-holding reject-bin renames via the
                    // assign route, a faceless bin cannot (renameDisabled)
                    disabled: renameDisabled,
                  },
                  {
                    label: "Select their pending faces",
                    onClick: () => onSelectPending?.(menu.id),
                    disabled:
                      (persons.find((p) => p.id === menu.id)?.counts.provisional ?? 0) === 0 ||
                      manyInMenu,
                  },
                  {
                    // §4.62/#446/32.13: re-scan the confirmed named corpus
                    // for the selected persons' provisional or rejected
                    // faces — offered when any active target holds one
                    // (the eligible subset is what the action rematches)
                    label: "Rematch onto known persons",
                    onClick: () => onRematchPersons?.(menuTargets),
                    disabled: !rematchInMenu,
                  },
                ],
              },
              {
                items: [
                  {
                    // acts on the multi-selection, like Remove does
                    label:
                      menuTargets.length > 1
                        ? `Move ${menuTargets.length} persons to group…`
                        : "Move to group…",
                    onClick: () => setGroupDialog({ kind: "move-persons", ids: menuTargets }),
                    disabled: deletedInMenu, // #490: bins are groupable
                  },
                  {
                    // (§4.18): an ADDITIONAL membership — Move
                    // replaces every group, this keeps them all
                    // (move_persons_between_groups with from='')
                    label:
                      menuTargets.length > 1
                        ? `Add group to ${menuTargets.length} persons…`
                        : "Add group…",
                    onClick: () => setGroupDialog({ kind: "add-group", ids: menuTargets }),
                    disabled: deletedInMenu, // #490: bins are groupable
                  },
                  {
                    // (§4.28): shared confirmation dialog, target via
                    // typeahead; the hint column carries shortcuts/group
                    // info only — no section numbers there (§4.43)
                    label:
                      menuTargets.length > 1
                        ? `Merge ${menuTargets.length} persons into…`
                        : "Merge into…",
                    onClick: () => onMergeInto(menuTargets),
                    disabled: deletedInMenu, // #490: bins merge as source
                  },
                  // (§4.28): rename-merge over all their faces (§4.1);
                  // a single person already has inline rename (double-click)
                  ...(menuTargets.length > 1 && onRenameSelection
                    ? [
                        {
                          label: `Rename ${menuTargets.length} persons to…`,
                          onClick: () => onRenameSelection(menuTargets),
                          disabled: deletedInMenu, // #490: bins rename via their faces
                        },
                      ]
                    : []),
                  {
                    label:
                      menuTargets.length > 1
                        ? `Remove ${menuTargets.length} persons`
                        : "Remove person",
                    onClick: () => onRemovePersons(menuTargets),
                    // 32.13: bins are removable (soft-delete); only
                    // already-deleted persons keep it gated
                    disabled: deletedInMenu,
                    danger: true,
                  },
                  ...personRestoreEntry,
                  // #494 (§4.60): the zombie purge — offered only
                  // when the scope holds a deleted person; a mixed
                  // scope purges its deleted part only
                  ...(onHardDeletePersons && deletedMenuIds.length > 0
                    ? [
                        {
                          label:
                            deletedMenuIds.length > 1
                              ? `Hard delete ${deletedMenuIds.length} deleted persons`
                              : "Hard delete deleted person",
                          onClick: () => onHardDeletePersons(deletedMenuIds),
                          danger: true,
                        },
                      ]
                    : []),
                ],
              },
            ],
          }}
          onClose={() => setMenu(null)}
        />
      )}
      {branchMenu && (
        <ContextMenu
          menu={{
            x: branchMenu.x,
            y: branchMenu.y,
            groups: [
              // (§4.16): real branches keep the Group section —
              // status seats are not groups (§4.35) and the virtual
              // branches never open a menu
              ...(branchMenu.system
                ? []
                : [
                    {
                      title: "Group",
                      items: [
                        {
                          label: "Rename/move group…",
                          onClick: () =>
                            setGroupDialog({ kind: "rename-branch", path: branchMenu.groupPath }),
                        },
                        {
                          label: "Delete group",
                          onClick: () =>
                            setConfirmDeleteGroup({
                              path: branchMenu.groupPath,
                              count: branchIds.length,
                            }),
                          disabled: branchEmpty,
                          danger: true,
                        },
                      ],
                    },
                  ]),
              // (#462/#490): the person menu's multi-scope actions
              // over EVERY person in the subtree — the gates mirror
              // the person menu (deleted/rematch; bins grey out only
              // Remove), one-person-only entries (Open person,
              // Rename…, Select their pending faces) have no
              // branch scope
              {
                title: "Persons",
                items: [
                  {
                    label: `Rematch ${branchN} onto known persons`,
                    onClick: () => onRematchPersons?.(branchIds),
                    disabled: !rematchInBranch,
                  },
                  {
                    label: `Move ${branchN} to group…`,
                    onClick: () => setGroupDialog({ kind: "move-persons", ids: branchIds }),
                    disabled: deletedInBranch || branchEmpty, // #490: bins are groupable
                  },
                  {
                    // (§4.18): the subtree-scope ADDITIONAL membership
                    // — Move replaces every group, this keeps them all
                    label: `Add group to ${branchN}…`,
                    onClick: () => setGroupDialog({ kind: "add-group", ids: branchIds }),
                    disabled: deletedInBranch || branchEmpty, // #490: bins are groupable
                  },
                  {
                    label: `Merge ${branchN} into…`,
                    onClick: () => onMergeInto(branchIds),
                    disabled: deletedInBranch || branchEmpty, // #490: bins merge as source
                  },
                  // (§4.28): rename-merge over all their faces — the
                  // single-person inline rename has no branch scope
                  ...(onRenameSelection
                    ? [
                        {
                          label: `Rename ${branchN} to…`,
                          onClick: () => onRenameSelection(branchIds),
                          disabled: deletedInBranch || branchEmpty, // #490: bins rename via their faces
                        },
                      ]
                    : []),
                  {
                    // 32.13: bins are removable (soft-delete); only
                    // already-deleted persons and an empty branch gate it
                    label: `Remove all persons in this branch (${branchIds.length})`,
                    onClick: () => onRemovePersons(branchIds),
                    disabled: deletedInBranch || branchEmpty,
                    danger: true,
                  },
                  // Restore — all-deleted (Deleted seat) undeletes
                  // (#563); live subtrees revert their faces (#495)
                  ...branchRestoreEntry,
                  // #494 (§4.60): the Deleted seat purges every
                  // deleted person in the subtree; other branches
                  // offer it only when they hold a deleted person
                  ...(onHardDeletePersons && deletedBranchIds.length > 0
                    ? [
                        {
                          label:
                            deletedBranchIds.length > 1
                              ? `Hard delete ${deletedBranchIds.length} deleted persons in this branch`
                              : "Hard delete deleted person in this branch",
                          onClick: () => onHardDeletePersons(deletedBranchIds),
                          danger: true,
                        },
                      ]
                    : []),
                ],
              },
            ],
          }}
          onClose={() => setBranchMenu(null)}
        />
      )}
      {/* §4.35 (status seats) + §4.16 (add vs replace) — the
          dialog bodies stay reference-free (§4.43) */}
      {/* the dialog cluster (TreeDialogs.tsx) — the §4.16 group
          dialogs, the shared AddGroupDialog (#256) and the delete-group
          confirmation; props are the existing values/callbacks */}
      <TreeDialogs
        groupDialog={groupDialog}
        confirmDeleteGroup={confirmDeleteGroup}
        persons={persons}
        byId={byId}
        pathOptions={pathOptions}
        onRenameGroup={onRenameGroup}
        onMovePersons={onMovePersons}
        onAddGroup={onAddGroup}
        onDeleteGroup={onDeleteGroup}
        setGroupDialog={setGroupDialog}
        setConfirmDeleteGroup={setConfirmDeleteGroup}
      />
    </div>
  );
}

// memoised — App keeps the handler identities stable, so a
// re-render that changes none of this pane's own props skips it
export default memo(PersonTree);
