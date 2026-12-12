// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// The face-selection layer (gui-design §4.44 round 2 stage 2) —
// ONE hook owns the `sel` state, its mirroring `selRef`, the
// latest-selection anchor (`lastSelRef`, the Ctrl-G fallback
// merge target), the range anchor and the selection origin
// (rule 57: the right pane anchors on the card that STARTED the
// selection), plus the whole ref-driven handler family: `changeSel`,
// `toggle`, `toggleMany`, `rectSelect`, `actionScope`, `selectOnly`,
// `rangeSelect` and `renderedIds`. Also the tree's `selPersons` state
// (its select logic — the context confirm, the re-anchor,
// the mode routing — stays in App's `handleTreeSelect`; only the state
// moves here).
//
// (rule 57) anchoring rules:
// - plain click (`selectOnly`) anchors the pane on the clicked card's
// person — a NULL person leaves it as it was;
// - ctrl/⌘-click (`toggle`) does NOT move the pane outside the focus
// split (inside it, §37's film-roll click still anchors via
// `followCrop`);
// - bulk ops (`toggleMany`) anchor on the first card in display
// order ONLY when the selection was empty — an extension never
// re-anchors;
// - shift-range (`rangeSelect`) never moves the pane (its fallback to
// `selectOnly` on a gone anchor is a plain click by definition).
//
// Identity per every handler reads the live selection through
// `selRef` — a selection change churns no callback identity, so
// memo(FaceCard) and the menu/grid handlers keep skipping re-renders.
// The view-context reactions a toggle triggers (`closeSplitForFaces`,
// and `followCrop`, §4.37) are injected deps with the same
// churn rates the inline handlers had.
//
// `imgSel` (the §4.23 right-pane thumb selection) stays App-owned: its
// branch-reset lives in the root/branch state block, above this hook's
// placement (the session state must keep clearing it).

import { useCallback, useRef, useState, type RefObject } from "react";
import type { Face } from "./api";
import type { Section } from "./components/FaceGrid";

export interface SelectionDeps {
  /** (§4.15): the split follows the selection — it closes itself
      when the selection moves to a different image and stays open while
      the new selection is on the image it already shows; manual opens
      always win */
  closeSplitForFaces: (ids: number[]) => void;
  /** §4.37 — a crop click in the focus split follows the same
      plain-anchor rule as the overlay rects (#171): the right pane moves
      to the clicked face's person; a NULL person_id leaves it as it was.
      Split-gated (App): ctrl-clicks anchor inside the split only */
  followCrop: (id: number) => void;
  /** stable setter identity */
  setPersonId: (id: number | null) => void;
  /** read at event time, never a dependency */
  facesByIdRef: RefObject<Map<number, Face>>;
  /** the rendered card order sources (§4.44 stage 1: App-owned) */
  sectionsRef: RefObject<Section[]>;
  sectionsForImageRef: RefObject<(imgId: number) => Section[]>;
  /** the focus split routes `renderedIds` to the split's own sections */
  splitImageId: number | null;
}

export function useSelectionState(deps: SelectionDeps) {
  const {
    closeSplitForFaces,
    followCrop,
    setPersonId,
    facesByIdRef,
    sectionsRef,
    sectionsForImageRef,
    splitImageId,
  } = deps;

  const [sel, setSel] = useState<Set<number>>(new Set());
  const [selPersons, setSelPersons] = useState<Set<number>>(new Set());

  // §4.31 — the "latest selection" is a ref: the pointer crossing
  // cards must never re-render the app; callbacks read it at event time
  const selRef = useRef<Set<number>>(new Set());
  selRef.current = sel;
  const lastSelRef = useRef<number | null>(null);
  // anchor + shift-click range selection over the rendered card
  // order (sections render back-to-back, so ranges may span sections).
  // NOTE: this is the RANGE anchor — re-set on every toggle by design;
  // the pane-anchoring rule (rule 57) lives in `anchorToFace`
  // below and is driven by the selection ORIGIN, not by this ref.
  const anchorRef = useRef<number | null>(null);

  // (rule 57) — anchor the right pane on a face's person; a NULL
  // person_id (legacy rows) leaves it untouched
  const anchorToFace = useCallback(
    (id: number) => {
      const f = facesByIdRef.current.get(id);
      if (f && f.person_id != null) setPersonId(f.person_id);
    },
    [facesByIdRef, setPersonId]
  );

  // a selection change INSIDE the context never asks — the
  // Apply → change → Apply loop is dialog-free by design
  const changeSel = useCallback((next: Set<number>) => {
    setSel(next);
  }, []);

  const toggle = useCallback(
    (id: number) => {
      anchorRef.current = id; // the toggled card becomes the range anchor
      closeSplitForFaces([id]);
      followCrop(id); // (§4.37): the right pane follows the crop
      const n = new Set(selRef.current);
      if (n.has(id)) n.delete(id);
      else {
        n.add(id);
        lastSelRef.current = id;
      }
      changeSel(n);
    },
    [closeSplitForFaces, followCrop, changeSel]
  );
  const toggleMany = useCallback(
    (ids: number[], on: boolean) => {
      // (rule 57): a bulk op anchors on the FIRST card in display
      // order — but only when the selection was empty; extending an
      // existing selection never re-anchors the pane
      if (on && ids.length > 0 && selRef.current.size === 0)
        anchorToFace(ids[0]);
      if (on && ids.length > 0) lastSelRef.current = ids[ids.length - 1];
      const n = new Set(selRef.current);
      ids.forEach((i) => (on ? n.add(i) : n.delete(i)));
      changeSel(n);
    },
    [changeSel, anchorToFace]
  );
  // §4.14 — effective action scope: the active selection when the
  // invoked card is part of it, otherwise just that card. Reads selRef so
  // the callback identity never changes with the selection.
  const actionScope = useCallback((id: number): number[] => {
    const s = selRef.current;
    return s.has(id) && s.size > 1 ? [...s] : [id];
  }, []);

  const renderedIds = useCallback(
    () =>
      (splitImageId != null
        ? sectionsForImageRef.current(splitImageId)
        : sectionsRef.current
      ).flatMap((s) => s.faceIds),
    [splitImageId, sectionsRef, sectionsForImageRef]
  );
  // plain click: select just this card, drop the range anchor — and the
  // pane anchors on the clicked card's person wherever the card is
  // (rule 57: a plain click is an explicit selection act; the
  // split-gated `followCrop` covers ctrl-clicks only)
  const selectOnly = useCallback(
    (id: number) => {
      anchorRef.current = id;
      closeSplitForFaces([id]);
      anchorToFace(id);
      lastSelRef.current = id;
      changeSel(new Set([id]));
    },
    [closeSplitForFaces, anchorToFace, changeSel]
  );
  // shift-click: the contiguous range anchor…clicked card; the anchor
  // stays put so repeated shift-clicks re-anchor the same start, the
  // clicked card becomes the new last-selected
  const rangeSelect = useCallback(
    (id: number) => {
      const ids = renderedIds();
      const ai = anchorRef.current == null ? -1 : ids.indexOf(anchorRef.current);
      const ci = ids.indexOf(id);
      if (ai === -1 || ci === -1) {
        // anchor gone (filtered/removed) or card not in this view
        selectOnly(id);
        return;
      }
      const [lo, hi] = ai <= ci ? [ai, ci] : [ci, ai];
      lastSelRef.current = id;
      changeSel(new Set(ids.slice(lo, hi + 1)));
    },
    [renderedIds, selectOnly, changeSel]
  );

  // #436 — a rect click in a full-image view follows the face-card grid's
  // selection semantics (§4.17): a plain click focuses + anchors the
  // selection on the face (selectOnly — §4.37's anchorToFace moves the right
  // pane to the face's person), Ctrl/Cmd-click toggles it, Shift-click
  // selects the range from the anchor over the image's faces. The event's
  // modifiers drive the dispatch; FaceOverlay renders only in the focus
  // split and the rolls detail, so this is scoped to the full-image
  // surfaces by construction.
  const rectSelect = useCallback(
    (
      id: number,
      e?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }
    ) => {
      if (e?.shiftKey) {
        rangeSelect(id);
      } else if (e?.ctrlKey || e?.metaKey) {
        toggle(id);
      } else {
        selectOnly(id);
      }
    },
    [rangeSelect, toggle, selectOnly]
  );

  return {
    sel,
    setSel,
    selRef,
    lastSelRef,
    anchorRef,
    changeSel,
    toggle,
    toggleMany,
    rectSelect,
    actionScope,
    renderedIds,
    selectOnly,
    rangeSelect,
    selPersons,
    setSelPersons,
  };
}

export type SelectionState = ReturnType<typeof useSelectionState>;
