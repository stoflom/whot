// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// App's global keyboard dispatcher and its §-Q8 Esc stack, as ONE
// co-tested hook.
//
// The hook takes a single latest-value `input` object — one literal,
// stored once per render, and the once-bound listener reads it at
// event time.
//
// Only the volatile render values ride `input`. The refs that live
// across events (the cursor/hover anchors) stay in App — the hook
// receives them plus the state transition the Esc stack needs.
//
// The guards, in order: the typing+focus bail, the data-owns-keys
// bail, the Q8 overlay-count bail (ONE registry count covers
// every overlay layer), then the §4.30 review shortcuts.

import { useEffect, useRef, type RefObject } from "react";
import type { Mode } from "./sections";
import type { StageScope } from "./stage";
import type { Section } from "./components/FaceGrid";
import { emptyImageSel, type ImageSel } from "./imageSelect";

export interface AppKeysInput {
  overlayCount: number;
  sections: Section[];
  sectionsForImage: (imgId: number) => Section[];
  sectionUnderCursor: (rendered: Section[]) => Section | undefined;
  sel: Set<number>;
  splitImageId: number | null;
  imageId: number | null;
  mode: Mode;
  toggle: (id: number) => void;
  toggleMany: (ids: number[], on: boolean) => void;
  changeSel: (next: Set<number>) => void;
  acceptAndNext: (ids: number[], opts?: { anchor?: boolean }) => unknown;
  doReject: (ids: number[]) => void;
  /** #498/#538 — D / Del deletes the face scope (§4.58) */
  doDelete: (ids: number[]) => void;
  /** #498 — E opens the Edit dialog over the scope */
  openEdit: (scope: StageScope, target?: { card?: number }) => void;
  /** #498 — Alt-R restores the face scope (§4.59/#495) */
  doRevert: (ids: number[]) => void;
  /** #498 — Alt-F opens the face's full image (focus mode) */
  openFullImageFace: (faceId: number) => void;
  /** #498/#538 — the open person (detail pane), for D / Del / Shift-D */
  openPersonId: number | null;
  /** #498/#538 — D / Del soft-deletes the open person; Shift-D / Shift-Del hard-deletes it */
  removeOpenPerson: () => void;
  hardDeleteOpenPerson: () => void;
  stepPerson: (dir: 1 | -1) => void;
  /** #431: person view — step prev/next cluster (section) */
  stepCluster: (dir: 1 | -1) => void;
  stepImage: (dir: 1 | -1) => void;
  /** the full-image focus bar's image-roll step — the arrows
      mirror its ‹ › whenever the split is open (rule 46/#486) */
  stepSplitImage: (dir: 1 | -1) => void;
  // (#497): Ctrl-A in full-image view reads the filter-pruned
  // `sectionsForImage` scope (displayed faces only) — the unfiltered
  // "Select all faces" scope lives on the image-area context menu only
  /** #449 (§4.63): Rolls browsing mode — no image is open in the
      centre (the branch thumbs own the grid); Ctrl-A/Ctrl-U act on the
      IMAGE selection instead of the (empty) face grid */
  rollsBrowse: boolean;
  /** #449 (§4.63): the branch grid's listed image ids (display order) */
  branchImageIds: number[];
  /** #449 (§4.63): the image selection setter (the §4.23 anchor state) */
  changeImgSel: (next: ImageSel) => void;
}

export interface AppKeysInternals {
  hoverRef: RefObject<number | null>;
  lastSelRef: RefObject<number | null>;
  /** Esc closes the double-click image split */
  closeSplit: () => void;
}

export function useAppKeys(input: AppKeysInput, x: AppKeysInternals): void {
  // the house latest-value pattern: assign once per render, read at
  // event time — the listener below binds once for the app lifetime
  const inputRef = useRef(input);
  inputRef.current = input;
  const xRef = useRef(x);
  xRef.current = x;

  // ── the global keydown dispatcher () ──
  // (F-L3): everything volatile is read via inputRef above — the
  // listener binds once for the app's lifetime (no exhaustive-deps
  // disable needed: the empty dep list is literally correct)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const {
        overlayCount, sections, sectionsForImage, sectionUnderCursor,
        sel, splitImageId, imageId,
        mode,
        toggle, toggleMany, changeSel, acceptAndNext, doReject,
        doDelete, openEdit, doRevert, openFullImageFace,
        openPersonId, removeOpenPerson, hardDeleteOpenPerson,
        stepPerson, stepCluster, stepImage, stepSplitImage,
        rollsBrowse, branchImageIds, changeImgSel,
      } = inputRef.current;
      const { hoverRef, lastSelRef } = xRef.current;
      const tgt = e.target as HTMLElement | null;
      // #530/#531: a focused button suppresses ONLY Enter/Space —
      // the two keys that activate it natively; a focused
      // checkbox/radio suppresses ONLY Space (its native toggle).
      // Bailing on every key (the old behaviour) silently swallowed
      // plain letters and arrows whenever focus sat on a button,
      // e.g. right after clicking the full-image `›` step (focus
      // stays on it), or on a face-card checkbox — so `D` did
      // nothing until a click on the image moved focus, even with
      // a selection made. Text inputs / textareas / selects /
      // contentEditable still own every key; data-owns-keys too.
      const checkable =
        tgt?.tagName === "INPUT" &&
        ((tgt as HTMLInputElement).type === "checkbox" || (tgt as HTMLInputElement).type === "radio");
      if (
        tgt &&
        ((tgt.tagName === "INPUT" && !checkable) ||
          tgt.tagName === "TEXTAREA" ||
          tgt.tagName === "SELECT" || tgt.isContentEditable ||
          // Enter/Space activate a focused button natively — never
          // double them with the shortcuts below
          (tgt.tagName === "BUTTON" && (e.key === "Enter" || e.key === " ")) ||
          // Space toggles a focused checkbox natively — never
          // double it with the Space-toggle shortcut below
          (checkable && e.key === " ") ||
          // a focused a11y control (tree node / roll header / pane
          // divider) owns its own keys — never step/accept behind it
          tgt.hasAttribute("data-owns-keys"))
      )
        return;
      // an open modal dialog owns the keyboard (Q8 stack): never act
      // behind it — the registry count covers EVERY overlay layer,
      // App-owned or child-owned (the face-merge dialog, tree
      // menus/group dialog and the settings popover all count)
      if (overlayCount > 0) return;
      // (§4.17): Ctrl-G toggles the whole section — the one under
      // the mouse cursor first, else the hovered card's, else the
      // most recently selected card's; preventDefault so webkit cannot
      // steal the chord
      if ((e.ctrlKey || e.metaKey) && (e.key === "g" || e.key === "G")) {
        e.preventDefault();
        // in focus mode the rendered sections are the film roll's
        const rendered =
          splitImageId != null ? sectionsForImage(splitImageId) : sections;
        let section = sectionUnderCursor(rendered);
        if (!section) {
          const targetId = hoverRef.current ?? lastSelRef.current;
          if (targetId == null) return;
          section = rendered.find((s) => s.faceIds.includes(targetId));
        }
        if (!section || section.faceIds.length === 0) return;
        const all = section.faceIds.every((id) => sel.has(id));
        toggleMany(section.faceIds, !all);
        return;
      }
      // core shortcut set: scope follows the hovered/last-selected
      // card (like Ctrl-G); plain letters only, dialogs/menus/inputs above
      if ((e.ctrlKey || e.metaKey) && (e.key === "a" || e.key === "A")) {
        e.preventDefault();
        // #497 (rule 22): Ctrl-A selects only ACTIVELY DISPLAYED
        // faces — in full-image view (the focus split, or the Rolls
        // image detail) that is the filter-pruned `sectionsForImage`
        // scope of the open image, the same scope as the main grid.
        // Faces hidden by the status filter are never selected (the
        // unfiltered "Select all faces" scope lives on the image-area
        // context menu only, #488).
        const fullImageId =
          splitImageId != null ? splitImageId : mode === "rolls" ? imageId : null;
        if (fullImageId != null) {
          changeSel(new Set(sectionsForImage(fullImageId).flatMap((s) => s.faceIds)));
          return;
        }
        // #449 (§4.63): while browsing a branch in Rolls the twin
        // selects every thumb the branch's grid lists (the recursive
        // flag is baked into the listing by the caller)
        if (rollsBrowse) {
          changeImgSel({
            sel: new Set(branchImageIds),
            anchor: branchImageIds[0] ?? null,
          });
          return;
        }
        changeSel(new Set(sections.flatMap((s) => s.faceIds)));
        return;
      }
      // §4.22 (#427): Ctrl-U clears the selection — the keyboard twin
      // of the rule bar's Clear; a no-op on an empty selection.
      // #449 (§4.63): while browsing a branch in Rolls it clears the
      // IMAGE selection — the grid's own twin
      if ((e.ctrlKey || e.metaKey) && (e.key === "u" || e.key === "U")) {
        e.preventDefault();
        if (rollsBrowse) {
          changeImgSel(emptyImageSel());
          return;
        }
        changeSel(new Set());
        return;
      }
      // #498: Alt-R restores the face scope (selection, else the
      // hovered / last-selected card — like A/R) and Alt-F opens that
      // card's full image; both ride the overlay/input bails above
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const targetId = hoverRef.current ?? lastSelRef.current;
        if (e.key === "r" || e.key === "R") {
          const ids = sel.size > 0 ? [...sel] : targetId != null ? [targetId] : [];
          if (ids.length > 0) {
            e.preventDefault();
            doRevert(ids);
          }
        } else if (e.key === "f" || e.key === "F") {
          if (targetId != null) {
            e.preventDefault();
            openFullImageFace(targetId);
          }
        }
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === " ") {
          const targetId = hoverRef.current ?? lastSelRef.current;
          if (targetId == null) return;
          e.preventDefault();
          toggle(targetId);
        } else if (e.key === "a" || e.key === "A") {
          // §4.30: one commit level — the keys accept the
          // DISPLAYED scope directly (selection, else the hovered card —
          // cursor-as-target §4.25) with the review advance
          // cursor-as-target — the hovered card stands in for the
          // selection when there is none
          const ids =
            sel.size > 0 ? [...sel] : hoverRef.current != null ? [hoverRef.current] : [];
          if (ids.length > 0) {
            e.preventDefault();
            acceptAndNext(ids);          // advances in review mode
          }
        } else if (e.key === "Enter" && mode === "review") {
          // (§4.30): Enter with no field focused = Accept & next —
          // in-field Enter keeps its commit meaning (the guard above
          // already keeps inputs out of this handler)
          const ids =
            sel.size > 0 ? [...sel] : hoverRef.current != null ? [hoverRef.current] : [];
          if (ids.length > 0) {
            e.preventDefault();
            acceptAndNext(ids);
          }
        } else if (e.key === "r" || e.key === "R") {
          const ids =
            sel.size > 0 ? [...sel] : hoverRef.current != null ? [hoverRef.current] : [];
          if (ids.length > 0) {
            e.preventDefault();
            doReject(ids);
          }
        } else if (e.key === "e" || e.key === "E") {
          // #498: E opens the Edit dialog over the selection (else
          // the hovered / last-selected card, like A/R)
          const targetId = hoverRef.current ?? lastSelRef.current;
          if (sel.size > 0) {
            e.preventDefault();
            openEdit("selection");
          } else if (targetId != null) {
            e.preventDefault();
            openEdit("card", { card: targetId });
          }
        } else if (e.key.toLowerCase() === "d" || e.key === "Delete") {
          // #498/#538: D (and its Del twin) deletes the face scope
          // (selection, else the hovered / last-selected card — §4.58,
          // like the RuleBar 🗑). With NO face scope at all, D soft-
          // deletes the open person; Shift-D / Shift-Del always hard-
          // deletes the open person (#494). The confirmation dialogs
          // guard both person actions; a face delete never asks (the
          // §4.30 rule).
          if (e.shiftKey) {
            if (openPersonId != null) {
              e.preventDefault();
              hardDeleteOpenPerson();
            }
          } else {
            const ids =
              sel.size > 0 ? [...sel] : hoverRef.current != null ? [hoverRef.current] : [];
            if (ids.length > 0) {
              e.preventDefault();
              doDelete(ids);
            } else if (openPersonId != null) {
              e.preventDefault();
              removeOpenPerson();
            }
          }
        } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          const dir: 1 | -1 = e.key === "ArrowRight" ? 1 : -1;
          if (splitImageId != null) {
            // #486: the focus surface owns the keys whenever it is
            // open (any mode) — they mirror its ‹ › image-roll step
            e.preventDefault();
            stepSplitImage(dir);
          } else if (mode === "rolls") {
            // rule 46: the Rolls detail's open image steps its own
            // roll; browsing (no image open) keeps native scroll
            if (imageId == null) return;
            e.preventDefault();
            stepImage(dir);
          } else if (mode === "person") {
            // #431 — the person view steps the anchored person's
            // CLUSTERS (sections), not persons (Review keeps persons)
            e.preventDefault();
            stepCluster(dir);
          } else {
            // Review — plain arrows step persons (§4.22) — they were
            // dead because this block returned before the arrow checks
            e.preventDefault();
            stepPerson(dir);
          }
        }
        return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ── the Esc stack (; §4.19 + the Q8 stack) ──
  // dialogs/menus/popovers own Esc first, then the split — while
  // typing, Esc always cancels the field itself. The stack's only
  // App-level rung is the image split.
  // Esc closes the double-click image split
  // which overlays are open is ONE registry count, not a list of
  // states — the ladder state list has drifted before (face-merge, tree
  // menus, group dialog were invisible to it)
  useEffect(() => {
    if (input.overlayCount > 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const tgt = e.target as HTMLElement | null;
      const typing =
        !!tgt &&
        (tgt.tagName === "INPUT" ||
          tgt.tagName === "TEXTAREA" ||
          tgt.tagName === "SELECT" ||
          tgt.isContentEditable);
      if (typing) return;
      if (input.splitImageId != null) xRef.current.closeSplit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [input.overlayCount, input.splitImageId]);
}
