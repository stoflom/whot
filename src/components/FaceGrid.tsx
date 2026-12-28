// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { Face, MatchAcc, Person } from "../api";
import type { GridWindow } from "../gridMount";
import FaceCard from "./FaceCard";
import { firstRealGroup } from "../groupList";
import { isKnownPersonName } from "../personNames";
import { rematchableFaceIds } from "../rematch";
import {
  DEFAULT_SCORE_FILTER,
  effectiveScoreFilter,
  filterFaceIds,
  hasSimilarityScores,
  type ScoreFilter,
} from "../scoreFilter";

export interface Section {
  key: string;
  title: string;
  subtitle?: string;
  faceIds: number[];
  ruleDefaultName?: string;
  ruleDefaultGroup?: string;
  /** the heading's description label (the appearance) — the title
      itself stays derived from the clustering selector (F6) */
  description?: string;
}

/** the grid-level inputs every section shares — App keeps their
    identities stable (one useMemo for the handlers, useMemo'd maps),
    which is what lets memo(SectionView) compare by identity (#109) */
interface GridShared {
  faces: Map<number, Face>;
  persons: Map<number, Person>;
  primaryFaceId: number | null;
  /** §4.9 (#457): face → match accuracy (best + mean against the
      winning reference set) for the cards' accuracy row — person view
      only; absent/null elsewhere (the full-image strip's cards span
      persons and show the detection confidence alone). Stable identity
      while the App's clusters state is unchanged (memo(FaceCard)) */
  matchAcc?: Map<number, MatchAcc> | null;
  onOpen: (id: number) => void;
  /** right-click menu on face tiles */
  onContextMenu: (id: number, e: ReactMouseEvent) => void;
  onToggle: (id: number) => void;
  /** plain click — select just this card and drop the range anchor */
  onSelectOne: (id: number) => void;
  /** shift-click — select the range anchor…clicked card */
  onRangeSelect: (id: number) => void;
  onToggleMany: (ids: number[], on: boolean) => void;
  onPrimary: (id: number) => void;
  onRefcrop: (id: number) => void;
  onReject: (id: number) => void;
  /** §4.58: the card's Delete — the PERMANENT discard under
      the §4.14 effective scope (App wires the scope) */
  onDelete: (id: number) => void;
  /** (§4.42): ✓ — accept a card as-is (bar semantics, §4.14 scope) */
  onAccept: (id: number) => void;
  /** (§4.42): ✓/✕ on the cluster header — the whole group */
  onAcceptGroup: (ids: number[]) => void;
  onRejectGroup: (ids: number[]) => void;
  /** §4.58: the cluster header's Delete — the whole group's
      permanent discard (§4.42 parity: all the section's faceIds) */
  onDeleteGroup: (ids: number[]) => void;
  /** §4.62: the cluster header's ⇄ — only shown when the sub-cluster
      holds pending faces of an UnknownN person */
  onRematchGroup: (ids: number[]) => void;
  /** (§4.24): the grid's only editable surface — the Edit dialog */
  onEditCard: (id: number) => void;
  onEditGroup: (ids: number[]) => void;
  /** (rule 34): face drag & drop — stable handler identities, */
  onFaceDragStart: (id: number, e: import("react").DragEvent) => void;
  onFaceDragEnd: () => void;
  onFaceDragOver: (id: number, e: import("react").DragEvent) => void;
  onFaceDragLeave: (id: number) => void;
  onFaceDropOnCard: (id: number, e: import("react").DragEvent) => void;
}

interface GridProps extends GridShared {
  sections: Section[];
  sel: Set<number>;
  /** (rule 45): the faces whose verdict is in flight — the acted
      cards' ✓/✕ and the cluster headers' ✓/✕ dim while their verdict
      is pending. A stable identity (App's INFLIGHT_EMPTY) while no
      verdict is pending, so nothing churns in the idle state */
  inFlight: Set<number>;
  /** the card a face drag currently hovers (null = none) */
  faceDropTarget: number | null;
  /** (§4.41): the empty-state guidance — replaces the bare
      "nothing to show" when provided (App computes it for the person
      context only; grid-level, so it never reaches a section) */
  emptyHint?: string;
  /** the bounded window — when set, only the sections in
      [win.start, win.end) render (gridMount.ts, gui-design
      rule 31); unset renders everything (nothing may mount a full
      list in review mode — the window is the App-owned geometry) */
  win?: GridWindow;
  /** #451: the focus film roll — ONE flat horizontal row of every card
      of the image (no per-person sections/headers), NOT windowed (all
      cards mount). The section/spacer/window machinery is skipped. */
  flat?: boolean;
  /** #431: the section the person view's cluster stepper points at —
      that section renders with the `current` marker (null = none) */
  currentKey?: string | null;
  /** #548: the last-used cluster score filter (App-owned, persisted
      via rule 50) — the preview a disabled cluster shows and the
      setting an enable loads */
  scoreFilter?: ScoreFilter;
  /** #548: an enabled cluster's edit saved as the new last-used setting */
  onScoreFilterChange?: (filter: ScoreFilter) => void;
  /** #548: similarity scores exist in principle (person view —
      per-section availability still depends on the loaded scores) */
  similarityAvailable?: boolean;
  /** #548: scopes per-cluster filter state (`st-*`/`rejected` keys
      carry no person id, so the same key must not leak across
      persons) — App passes the anchored person in the person view */
  filterScope?: string;
  /** the App-owned prefix sums — (measured ?? estimated) section
      heights; the spacer height and the window offsets both derive
      from it (one mapping, never two) */
  prefix: number[];
  /** report a rendered section's real height (ResizeObserver) —
      App records it and re-derives the spacer/window from it */
  onMeasure?: (key: string, px: number) => void;
}

/** (N8): the comparator's own props type — exported so the
    `sectionPropsEqual` contract is unit-testable at the component level
    (the #98/#222/#282 rules it encodes: a verdict delta that keeps every
    handler identity and this section's data must not re-render it). */
export interface SectionViewProps {
  section: Section;
  /** this section's selected face ids as "a,b,c" — identical
      while its own selection is unchanged, so memo() skips the whole
      section on an O(1) compare */
  selSig: string;
  /** the selection size — passed only to sections holding a
      selection (their selected cards' count labels need it); a
      section without one gets a stable `undefined` */
  selSize?: number;
  /** (rule 45): this section's in-flight face ids as "a,b,c" —
      identical while its own in-flight set is unchanged, so memo()
      skips the whole section on an O(1) compare ("" = none) */
  inFlightSig: string;
  /** (rule 34): this section's hovered description-drop target —
      set only on the one section a drag hovers, stable `undefined`
      elsewhere, so a hover move re-renders one or two sections */
  descTargetId?: number;
  /** #431: this section is the person view's current cluster — the
      stepper's ‹ n/m › points at it (renders the `current` marker) */
  current?: boolean;
  /** #548: this section's score filter is enabled — the header and
      group actions act on `visibleSig` (the matching subset) */
  scoreFilterEnabled: boolean;
  /** #548: the filter to show (applied when enabled, last-used
      preview when disabled) */
  scoreFilter: ScoreFilter;
  /** #548: this section carries similarity scores (person view,
      loaded, at least one face scored) — else Similarity falls
      back to Confidence */
  similarityAvailable: boolean;
  /** #548: the ids to render / act on — `section.faceIds` while the
      filter is off, the matching subset while it is on */
  visibleSig: string;
  /** #548: the scoped filter key (filterScope + section.key) */
  filterKey: string;
  /** #548: enable/disable this cluster's score filter */
  onScoreFilterToggle: (key: string, enabled: boolean) => void;
  /** #548: edit this enabled cluster's filter (also saves last-used) */
  onScoreFilterChange: (key: string, filter: ScoreFilter) => void;
}

/** #548 — the cluster-heading score filter control: enable switch,
    metric and operator toggles, percent threshold. Disabled clusters
    show the last-used setting greyed out as a preview; enabling
    applies it (the parent seeds the entry from last-used). */
function ScoreFilterControl({
  enabled,
  filter,
  similarityAvailable,
  onToggle,
  onChange,
}: {
  enabled: boolean;
  filter: ScoreFilter;
  similarityAvailable: boolean;
  onToggle: (enabled: boolean) => void;
  onChange: (filter: ScoreFilter) => void;
}) {
  const eff = effectiveScoreFilter(filter, similarityAvailable);
  const set = (patch: Partial<ScoreFilter>) =>
    onChange({ ...eff, ...patch });
  return (
    <span className={`score-filter${enabled ? " on" : ""}`}>
      <label className="score-filter-enable" title="Filter this cluster by score">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => onToggle(e.target.checked)}
        />
        Filter
      </label>
      <span className="score-filter-seg">
        <button
          disabled={!enabled || !similarityAvailable}
          title={
            !similarityAvailable
              ? "Similarity filter is available in the person view"
              : "Filter by match accuracy (⬆ best match)"
          }
          className={eff.metric === "similarity" ? "active" : ""}
          onClick={() => set({ metric: "similarity" })}
        >
          Similarity
        </button>
        <button
          disabled={!enabled}
          title="Filter by detection confidence (◉)"
          className={eff.metric === "confidence" ? "active" : ""}
          onClick={() => set({ metric: "confidence" })}
        >
          Confidence
        </button>
      </span>
      <span className="score-filter-seg">
        <button
          disabled={!enabled}
          className={eff.op === ">" ? "active" : ""}
          onClick={() => set({ op: ">" })}
          aria-label="greater than"
        >
          &gt;
        </button>
        <button
          disabled={!enabled}
          className={eff.op === "<" ? "active" : ""}
          onClick={() => set({ op: "<" })}
          aria-label="less than"
        >
          &lt;
        </button>
      </span>
      <input
        className="score-filter-value"
        type="number"
        min={0}
        max={100}
        disabled={!enabled}
        value={eff.value}
        onChange={(e) => {
          if (e.target.value === "") return;
          const v = Number.parseInt(e.target.value, 10);
          if (Number.isNaN(v)) return;
          set({ value: Math.min(100, Math.max(0, v)) });
        }}
      />
      <span className="score-filter-pct">%</span>
    </span>
  );
}

const SectionView = memo(
  function SectionView({
    section,
    selSig,
    inFlightSig,
    selSize,
    faces,
    persons,
    primaryFaceId,
    matchAcc,
    onOpen,
    onContextMenu,
    onToggle,
    onSelectOne,
    onRangeSelect,
    onToggleMany,
    onPrimary,
    onRefcrop,
    onReject,
    onDelete,
    onAccept,
    onAcceptGroup,
    onRejectGroup,
    onDeleteGroup,
    onRematchGroup,
    onEditCard,
    onEditGroup,
    onFaceDragStart,
    onFaceDragEnd,
    onFaceDragOver,
    onFaceDragLeave,
    onFaceDropOnCard,
    descTargetId,
    current,
    scoreFilterEnabled,
    scoreFilter,
    similarityAvailable,
    visibleSig,
    filterKey,
    onScoreFilterToggle,
    onScoreFilterChange,
  }: SectionViewProps & GridShared) {
    // rebuild this section's selection from its signature — the
    // body runs only when the memo lets the section through
    const sel = useMemo(() => {
      const s = new Set<number>();
      if (selSig) for (const t of selSig.split(",")) s.add(Number(t));
      return s;
    }, [selSig]);
    // #548: the render/action scope — section.faceIds while the
    // score filter is off, the matching subset while it is on
    const visible = useMemo(
      () => (visibleSig ? visibleSig.split(",").map(Number) : []),
      [visibleSig],
    );
    const allSelected =
      visible.length > 0 && visible.every((id) => sel.has(id));
    const someSelected = visible.some((id) => sel.has(id));
    const selectAllRef = useRef<HTMLInputElement | null>(null);
    useEffect(() => {
      if (selectAllRef.current)
        selectAllRef.current.indeterminate = someSelected && !allSelected;
    }, [someSelected, allSelected]);
    // (rule 45): rebuild this section's in-flight set from its
    // signature — the body runs only when the memo lets the section
    // through
    const inFlight = useMemo(() => {
      const s = new Set<number>();
      if (inFlightSig) for (const t of inFlightSig.split(",")) s.add(Number(t));
      return s;
    }, [inFlightSig]);
    const groupInFlight = inFlightSig !== "";
    // §4.62/#446: the cluster header's ⇄ appears only when this sub-cluster
    // holds eligible pending faces — UnknownN or named (the backend filters
    // the rest of the scope)
    const rematchable = rematchableFaceIds(visible, faces, persons);
    // #480 (§4.2): the header's ✕ acts on the group's rejectable faces —
    // only faces on a KNOWN, named person carry an identity claim to
    // reject; greyed with copy when none of the group's faces qualify
    // (the backend skips the rest per face — defence in depth)
    const rejectable = visible.some((id) => {
      const f = faces.get(id);
      const p = f?.person_id != null ? persons.get(f.person_id) : undefined;
      return p != null && isKnownPersonName(p.name); // personless faces carry no claim either
    });
    // (§4.24): labels, not inputs — they show the
    // COMMITTED values; a direct commit re-renders the section from the
    // fresh snapshot
    const nameVal = section.ruleDefaultName ?? "";
    const groupVal = section.ruleDefaultGroup ?? "";
    const descVal = section.description ?? "";
    // the heading always sits on its own row above the card(s) —
    // the compact one-row layout was withdrawn (a heading beside a
    // single card left a tall black column and read as broken).
    return (
      <section
        className={current ? "face-section current" : "face-section"}
        data-section-key={section.key}
      >

        <div className="face-section-header">
          <label className="select-all" title="Select whole group">
            <input
              ref={selectAllRef}
              type="checkbox"
              title="Select the whole group"
              checked={allSelected}
              onChange={(e) => onToggleMany(visible, e.target.checked)}
            />
          </label>
          <span className="face-section-title">{section.title}</span>
          <span className="face-section-count">
            {scoreFilterEnabled
              ? `${visible.length} of ${section.faceIds.length} face(s)`
              : `${section.faceIds.length} face(s)`}
          </span>
          {section.subtitle && (
            <span className="face-section-sub">{section.subtitle}</span>
          )}
          <ScoreFilterControl
            enabled={scoreFilterEnabled}
            filter={scoreFilter}
            similarityAvailable={similarityAvailable}
            onToggle={(on) => onScoreFilterToggle(filterKey, on)}
            onChange={(f) => onScoreFilterChange(filterKey, f)}
          />
          <span className="rule">
            {/* (§4.24): the heading edits via one dialog — the
                labels show the committed values (v27.0/#396: no staged
                overlay) */}
            <span
              className={`rule-label${nameVal ? "" : " is-empty"}`}
              title="Person name"
            >
              {nameVal || "–"}
            </span>
            <span
              className={`rule-label${groupVal ? "" : " is-empty"}`}
              title="Group — set via Edit… (scope Group)"
            >
              {groupVal || "Friends|School"}
            </span>
            <span
              className={`rule-label${descVal ? "" : " is-empty"}`}
              title="Description — set via Edit… (scope Group)"
            >
              {descVal || "description"}
            </span>
            {/* §4.42: accept/reject the whole group; titles stay
                reference-free (§4.43). #101/§4.24: Edit… opens the
                dialog at scope Group */}
            <button
              className={`sec-accept${groupInFlight ? " in-flight" : ""}`}
              disabled={groupInFlight || visible.length === 0} // (rule 45; #548 — empty match)
              onClick={() => onAcceptGroup(visible)}
              title={`Accept all ${visible.length} face(s) of this group as-is`}
            >
              ✓
            </button>
            <button
              className={`sec-reject${groupInFlight ? " in-flight" : ""}`}
              disabled={groupInFlight || !rejectable} // (rule 45; #480 — no identity claim in the group)
              onClick={() => rejectable && onRejectGroup(visible)}
              title={
                !rejectable
                  ? // #480 (§4.2): reject applies only to a known-person
                    // link — product-language copy saying why (§4.43)
                    "Reject applies only to a known-person link — this group's faces sit on unknown clusters or rejected-bin persons (no identity claim to reject); assign them to a person instead"
                  : // (§4.58): Reject rejects the LINKS — the faces move
                    // onto rejected cluster persons and stay recoverable;
                    // Delete is the faces' own permanent discard. Reference-
                    // free (§4.43).
                    `Reject all ${visible.length} face(s) of this group — rejects their links: the faces move onto rejected cluster persons and stay recoverable`
              }
            >
              ✕
            </button>
            {/* §4.58: Delete over the WHOLE group — the ✓/✕
                parity (all the section's faceIds); PERMANENT, no
                confirmation dialog (§4.30) */}
            <button
              className="ghost sec-delete"
              disabled={visible.length === 0} // #548 — empty match
              onClick={() => onDeleteGroup(visible)}
              title={`Delete all ${visible.length} face(s) of this group — permanently discards them; they leave every view, count and corpus for good`}
            >
              🗑
            </button>
            {/* §4.62/#446: rematch this sub-cluster only; shown when it
                holds pending faces (UnknownN or named) */}
            {rematchable.length > 0 && (
              <button
                className="ghost rematch"
                disabled={visible.length === 0}
                onClick={() => onRematchGroup(visible)}
                title={`Rematch the ${rematchable.length} pending face(s) of this group onto the known persons — unmatched faces stay put`}
              >
                ⇄
              </button>
            )}
            <button
              className="ghost edit"
              disabled={visible.length === 0} // #548 — empty match
              onClick={() => onEditGroup(visible)}
              title="Edit name/group/description — dialog, scope Group"
            >
              ✎
            </button>
          </span>
        </div>
        {scoreFilterEnabled && visible.length === 0 ? (
          <div className="score-filter-empty">no faces match this filter</div>
        ) : (
        <div className="face-grid">
          {visible.map((id) => {
            const face = faces.get(id);
            if (!face) return null;
            const selected = sel.has(id);
            // (§4.35 display rule): the card's group label shows the
            // person's REAL groups only — a status seat is never a real
            // group, so a seated person gets the empty hint
            const person =
              face.person_id != null ? persons.get(face.person_id) : undefined;
            const personGroup = person
              ? firstRealGroup(person.groups) || undefined
              : undefined;
            return (
              <FaceCard
                key={id}
                face={face}
                selected={selected}
                inFlight={inFlight.has(id)} // (rule 45)
                isPrimary={primaryFaceId === id}
                // §4.9 (#457): the accuracy row's second number —
                // person view only (undefined elsewhere)
                matchAcc={matchAcc?.get(id)}
                onOpen={onOpen}
                onContextMenu={onContextMenu}
                // the count matters only to selected cards' titles —
                // unselected cards get a stable `undefined` so their memo
                // holds across toggles elsewhere
                selSize={selected ? selSize : undefined}
                personName={person?.name}
                personGroup={personGroup}
                onEdit={onEditCard}
                onToggle={onToggle}
                onSelectOne={onSelectOne}
                onRangeSelect={onRangeSelect}
                onPrimary={onPrimary}
                onRefcrop={onRefcrop}
                onReject={onReject}
                onDelete={onDelete}
                onAccept={onAccept}
                onFaceDragStart={onFaceDragStart}
                onFaceDragEnd={onFaceDragEnd}
                onFaceDragOver={onFaceDragOver}
                onFaceDragLeave={onFaceDragLeave}
                onFaceDropOnCard={onFaceDropOnCard}
                descTarget={descTargetId === id}
              />
            );
          })}
        </div>
        )}
      </section>
    );
  },
  // identity-compare every prop — a card toggle re-renders only the
  // section whose selSig changed (plus the sections holding a selection
  // when the count moves).
  // (N8): exported for the component-level unit test (the verdict
  // delta rule keep every handler identity stable, so an
  // untouched section's compare must hold across a delta)
  sectionPropsEqual,
);

/** the memo(SectionView) comparator — identical props ⇒ skip
    the section entirely (one O(1) compare per section per render). */
export function sectionPropsEqual(
  a: SectionViewProps & GridShared,
  b: SectionViewProps & GridShared,
): boolean {
  return (
    a.section === b.section &&
    a.selSig === b.selSig &&
    a.inFlightSig === b.inFlightSig &&
    a.selSize === b.selSize &&
    a.faces === b.faces &&
    a.persons === b.persons &&
    a.primaryFaceId === b.primaryFaceId &&
    a.matchAcc === b.matchAcc &&
    a.onOpen === b.onOpen &&
    a.onContextMenu === b.onContextMenu &&
    a.onToggle === b.onToggle &&
    a.onSelectOne === b.onSelectOne &&
    a.onRangeSelect === b.onRangeSelect &&
    a.onToggleMany === b.onToggleMany &&
    a.onPrimary === b.onPrimary &&
    a.onRefcrop === b.onRefcrop &&
    a.onReject === b.onReject &&
    a.onDelete === b.onDelete &&
    a.onAccept === b.onAccept &&
    a.onAcceptGroup === b.onAcceptGroup &&
    a.onRejectGroup === b.onRejectGroup &&
    a.onDeleteGroup === b.onDeleteGroup &&
    a.onRematchGroup === b.onRematchGroup &&
    a.onEditCard === b.onEditCard &&
    a.onEditGroup === b.onEditGroup &&
    a.onFaceDragStart === b.onFaceDragStart &&
    a.onFaceDragEnd === b.onFaceDragEnd &&
    a.onFaceDragOver === b.onFaceDragOver &&
    a.onFaceDragLeave === b.onFaceDragLeave &&
    a.onFaceDropOnCard === b.onFaceDropOnCard &&
    a.descTargetId === b.descTargetId &&
    a.current === b.current &&
    a.scoreFilterEnabled === b.scoreFilterEnabled &&
    a.scoreFilter === b.scoreFilter &&
    a.similarityAvailable === b.similarityAvailable &&
    a.visibleSig === b.visibleSig &&
    a.filterKey === b.filterKey &&
    a.onScoreFilterToggle === b.onScoreFilterToggle &&
    a.onScoreFilterChange === b.onScoreFilterChange
  );
}

function FaceGrid({
  sections,
  sel,
  inFlight,
  faceDropTarget,
  emptyHint,
  win,
  flat,
  prefix,
  onMeasure,
  currentKey,
  scoreFilter,
  onScoreFilterChange,
  similarityAvailable = false,
  filterScope = "",
  ...shared
}: GridProps) {
  // #548: per-cluster score-filter state, held above memo(SectionView)
  // (keyed by scope + section key so same-shaped keys never leak
  // across persons). Only enabled entries exist — disabling drops
  // the entry, so a re-enable pulls the latest last-used setting.
  const [clusterFilters, setClusterFilters] = useState<
    Record<string, { enabled: boolean; filter: ScoreFilter }>
  >({});
  const handleScoreFilterToggle = useCallback(
    (key: string, enabled: boolean, lastUsed: ScoreFilter, similarity: boolean) => {
      setClusterFilters((prev) => {
        if (!enabled) {
          if (!(key in prev)) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        }
        const current = prev[key];
        if (current?.enabled) return prev;
        return {
          ...prev,
          [key]: { enabled: true, filter: effectiveScoreFilter(lastUsed, similarity) },
        };
      });
    },
    [],
  );
  const handleScoreFilterChange = useCallback(
    (key: string, filter: ScoreFilter, lastUsed: ScoreFilter) => {
      setClusterFilters((prev) => {
        const current = prev[key];
        if (!current?.enabled || current.filter === filter) return prev;
        return { ...prev, [key]: { enabled: true, filter } };
      });
      if (lastUsed !== filter) onScoreFilterChange?.(filter);
    },
    [onScoreFilterChange],
  );
  // the bounded window (gui-design rule 31) — the grid mounts only
  // the sections in [win.start, win.end) (unset = everything); the
  // spacer gives the container its estimated total height and the window
  // sections sit absolutely on it. The App derives the window from the
  // scroll place and the reveal targets.
  const count = sections.length;
  const start = win ? Math.max(0, Math.min(win.start, count)) : 0;
  const end = win ? Math.max(start, Math.min(win.end, count)) : count;
  const shown = sections.slice(start, end);
  // measure the mounted sections — the App records the heights
  // and re-derives the spacer/window from them
  const rootRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !onMeasure) return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const el = e.target as HTMLElement;
        const key = el.getAttribute("data-section-key");
        if (key == null) continue;
        onMeasure(key, Math.round(el.offsetHeight));
      }
    });
    root.querySelectorAll(".face-section").forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [win?.start, win?.end, sections, onMeasure]);
  if (count === 0) {
    return <div className="empty">{emptyHint ?? "nothing to show"}</div>;
  }
  if (flat) {
    // #451: the focus film roll — ONE flat horizontal row of every card
    // of the image, in section order (so a rare two-face person keeps its
    // cards adjacent). No sections, no headers, no spacer, no window —
    // every card mounts and the strip scrolls left to right. The card
    // carries its person's name/group/description + all actions, so the
    // dropped per-person header costs nothing but the redundant
    // select-whole-group checkbox and the "= 1 face" count.
    const { faces, persons, primaryFaceId } = shared;
    return (
      <div className="face-grid film-roll-flat">
        {sections.flatMap((s) => s.faceIds).map((id) => {
          const face = faces.get(id);
          if (!face) return null;
          const selected = sel.has(id);
          const person =
            face.person_id != null ? persons.get(face.person_id) : undefined;
          const personGroup = person
            ? firstRealGroup(person.groups) || undefined
            : undefined;
          return (
            <FaceCard
              key={id}
              face={face}
              selected={selected}
              inFlight={inFlight.has(id)} // (rule 45)
              isPrimary={primaryFaceId === id}
              onOpen={shared.onOpen}
              onContextMenu={shared.onContextMenu}
              selSize={selected ? sel.size : undefined}
              personName={person?.name}
              personGroup={personGroup}
              onEdit={shared.onEditCard}
              onToggle={shared.onToggle}
              onSelectOne={shared.onSelectOne}
              onRangeSelect={shared.onRangeSelect}
              onPrimary={shared.onPrimary}
              onRefcrop={shared.onRefcrop}
              onReject={shared.onReject}
              onDelete={shared.onDelete}
              onAccept={shared.onAccept}
              onFaceDragStart={shared.onFaceDragStart}
              onFaceDragEnd={shared.onFaceDragEnd}
              onFaceDragOver={shared.onFaceDragOver}
              onFaceDragLeave={shared.onFaceDragLeave}
              onFaceDropOnCard={shared.onFaceDropOnCard}
              descTarget={faceDropTarget === id}
            />
          );
        })}
      </div>
    );
  }
  return (
    <div className="face-sections" ref={rootRef}>
      <div className="grid-spacer" style={{ height: prefix[count] }}>
        <div
          className="grid-window"
          style={{ position: "absolute", top: prefix[start], left: 0, right: 0 }}
        >
          {shown.map((s) => {
            // the per-section selection identity — computed per render
            // (cheap: one `sel.has` per face), consumed only by the comparator
            const selSig = s.faceIds.filter((id) => sel.has(id)).join(",");
            // (rule 45): the per-section in-flight identity (same
            // pattern) — "" while no verdict in this section is pending
            const inFlightSig = s.faceIds
              .filter((id) => inFlight.has(id))
              .join(",");
            // only the section holding the hovered card gets a target
            const descTargetId =
              faceDropTarget != null && s.faceIds.includes(faceDropTarget)
                ? faceDropTarget
                : undefined;
            // #548: the cluster's score-filter state — the last-used
            // setting is the preview while disabled; the entry's own
            // filter applies while enabled
            const filterKey = `${filterScope}|${s.key}`;
            const entry = clusterFilters[filterKey];
            const filterEnabled = entry?.enabled ?? false;
            const shownFilter = entry?.filter ?? scoreFilter ?? DEFAULT_SCORE_FILTER;
            const sectionSimilarity =
              similarityAvailable && hasSimilarityScores(s.faceIds, shared.matchAcc);
            const visibleIds = filterEnabled
              ? filterFaceIds(
                  s.faceIds,
                  shared.faces,
                  shared.matchAcc,
                  effectiveScoreFilter(shownFilter, sectionSimilarity),
                )
              : s.faceIds;
            return (
              <SectionView
                key={s.key}
                section={s}
                selSig={selSig}
                inFlightSig={inFlightSig}
                selSize={selSig ? sel.size : undefined}
                descTargetId={descTargetId}
                current={s.key === currentKey}
                scoreFilterEnabled={filterEnabled}
                scoreFilter={shownFilter}
                similarityAvailable={sectionSimilarity}
                visibleSig={visibleIds.join(",")}
                filterKey={filterKey}
                onScoreFilterToggle={(k, on) =>
                  handleScoreFilterToggle(k, on, scoreFilter ?? DEFAULT_SCORE_FILTER, sectionSimilarity)
                }
                onScoreFilterChange={(k, f) =>
                  handleScoreFilterChange(k, f, scoreFilter ?? DEFAULT_SCORE_FILTER)
                }
                {...shared}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

// memoised — with App's handler/grid identities stable, an App
// re-render that changes none of the grid's own props (menu open, info
// toast, drag state) skips the whole section map
export default memo(FaceGrid);
