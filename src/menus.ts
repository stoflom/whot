// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.44 (gui-design stage 4) — the context-menu compositions
// as PURE functions returning MenuGroup[]: the face card menu (
// §4.14/§4.24), the right-pane thumbnail menu (§4.39) and the
// full-image surface menu. The caller resolves the live values
// (selection/sections at event time through App's refs — the
// identity rule) and performs the opening (openMenu); everything below
// only COMPOSES — no state, no DOM access. The disabled/danger rules
// are unit-pinned in menus.test.ts.

import type { Face, ImageRow, Person } from "./api";
import type { MenuGroup } from "./components/ContextMenu";
import type { Section } from "./components/FaceGrid";
import type { ImageSel } from "./imageSelect";
import { imageScope } from "./imageSelect";
import { isKnownPersonName } from "./personNames";
import type { StageScope } from "./stage";

// ---------------------------------------------------------------- face

export interface FaceMenuInput {
  /** the right-clicked face's id */
  id: number;
  /** the right-clicked face (resolved; the caller returns early on none) */
  face: Face;
  /** the live selection at event time */
  sel: ReadonlySet<number>;
  /** (§4.14): the effective action scope — the selection when the
      card is part of it, elsewhere just the card (App's resolver) */
  actionScope: (id: number) => number[];
  /** the face's section, or null when none (select-all needs it) */
  section: Section | null;
  facesById: Map<number, Face>;
  /** #480: resolves the scope's faces to their persons — the Reject
      entry is offered only on known, named persons (the backend skips
      the rest per face — defence in depth) */
  personsById: Map<number, Person>;
  toggle: (id: number) => void;
  toggleMany: (ids: number[], on: boolean) => void;
  doAccept: (ids: number[]) => void;
  doReject: (ids: number[]) => void;
  /** §4.58: the permanent discard — one command over the scope,
      no confirmation dialog (§4.30: the bar/menus act on the selection) */
  doDelete: (ids: number[]) => void;
  /** §4.59/#495: the DB-based undo — restore the scope's import-time
      provisional link; App gates Accepted faces behind one
      confirmation and reports unrestorable/no-op scopes */
  doRevert: (ids: number[]) => void;
  /** §4.62: rematch the scope's eligible pending faces onto the known
      persons — the eligible subset is resolved by the caller */
  doRematch: (ids: number[]) => void;
  /** §4.62: the eligible subset of the effective action scope — the
      entry is disabled when none are */
  rematchIds: number[];
  doPrimary: (id: number) => void;
  doRefcrop: (id: number) => void;
  /** crop display rotation — per face, independent of the image */
  rotateFace: (id: number, delta: number) => void;
  changeSel: (next: Set<number>) => void;
  openEdit: (defaultScope: StageScope, target: { card: number }) => void;
  /** the focus-open is a view-context change; the right pane
      follows the opening face's person */
  openFullImage: (face: Face) => void;
  /** (§4.18): 'Add group…' files the distinct OWNED persons */
  addFaceGroup: (ids: number[]) => void;
  /** the image already open in the split, or null */
  splitImageId: number | null;
}

export function faceMenuGroups(inp: FaceMenuInput): MenuGroup[] {
  const { id, face: f, sel, section, facesById, personsById } = inp;
  // actions hit the whole selection when this card is part of it
  const scope = inp.actionScope(id);
  const multi = scope.length > 1;
  const label = (s: string) => (multi ? `${s} (${scope.length} selected)` : s);
  // #480 (§4.2): Reject is a decision about a positive identity claim —
  // offered only when a face of the scope sits on a known, named person
  // (an UnknownN/bin link carries none; a rejected face always sits on
  // its bin, so this subsumes the old all-rejected disable)
  const rejectableScope = scope.filter((sid) => {
    const person = facesById.get(sid)?.person_id;
    const p = person != null ? personsById.get(person) : undefined;
    return p != null && isKnownPersonName(p.name);
  });
  // (§4.18): the distinct OWNED persons of the effective scope —
  // the Add group… entry files them all (unowned faces count nothing)
  const groupIds = [
    ...new Set(
      scope.map((sid) => facesById.get(sid)?.person_id).filter((p): p is number => p != null)
    ),
  ];
  return [
    {
      title: "Selection",
      items: [
        {
          // §4.14 scope model: right-click never selects — the entry
          // reflects the card's actual selection state
          label: sel.has(id) ? "Deselect" : "Select",
          hint: "Space",
          onClick: () => inp.toggle(id),
        },
        {
          label: "Select whole section",
          hint: "Ctrl-G", // advertise the existing shortcut
          onClick: () => section && inp.toggleMany(section.faceIds, true),
          disabled: !section,
        },
        // #437 — the Ctrl-U twin advertises itself like every other
        // shortcut-bearing entry (hint renders right-aligned)
        { label: "Clear selection", hint: "Ctrl-U", onClick: () => inp.changeSel(new Set()), disabled: sel.size === 0 },
      ],
    },
    {
      title: multi ? `Face — ${scope.length} selected` : "Face",
      items: [
        {
          label: label("Accept"),
          hint: "A",
          onClick: () => inp.doAccept(scope),
        },
        {
          label: label("Reject"),
          hint: "R",
          onClick: () => inp.doReject(scope),
          // #480 (§4.2): offered only while a face of the scope sits on
          // a known, named person — the backend skips the rest per face
          disabled: rejectableScope.length === 0,
          danger: true,
        },
        {
          // §4.58: Delete is PERMANENT — the faces leave every
          // view, count and corpus for good (Reject is the recoverable
          // bin); no confirmation dialog, the action is the selection
          label: label("Delete"),
          onClick: () => inp.doDelete(scope),
          danger: true,
        },
        {
          // §4.59: Revert is the DB-based undo — the face returns
          // to its import-time provisional link. Rejected faces are
          // revertible (an explicit un-reject, like a claim); a scope
          // already on its provisional link is an informed no-op, never
          // an error — so the entry is never disabled
          label: label("Revert"),
          onClick: () => inp.doRevert(scope),
        },
        {
          // §4.62: re-scan the confirmed named corpus for this scope's
          // pending UnknownN faces; unmatched faces stay put. Disabled
          // when no face of the scope is eligible (not an error)
          label: "Rematch onto known persons",
          onClick: () => inp.doRematch(inp.rematchIds),
          disabled: inp.rematchIds.length === 0,
        },
        {
          label: "Set as primary",
          onClick: () => inp.doPrimary(id),
          // single-face action: greyed out for a multi-scope
          disabled: f.person_id == null || multi,
        },
        {
          label: "Add as reference",
          onClick: () => inp.doRefcrop(id),
          disabled: f.link_status !== "confirmed" || f.person_id == null || multi,
        },
        // crop display rotation — per face, independent of the
        // full-image rotation
        {
          label: label("Rotate crop 90° CW"),
          onClick: () => inp.rotateFace(id, 90),
          disabled: multi,
        },
        {
          label: label("Rotate crop 90° CCW"),
          onClick: () => inp.rotateFace(id, -90),
          disabled: multi,
        },
        // (§4.18): file every DISTINCT person of the scope —
        // the same GroupDialog + add semantics as the tree's rows
        {
          label:
            groupIds.length > 1
              ? `Add group to ${groupIds.length} persons…`
              : "Add group…",
          onClick: () => inp.addFaceGroup(groupIds),
          disabled: groupIds.length === 0,
        },
        // §4.24: ONE label — 'Edit…' — for every dialog opener
        { label: label("Edit…"), onClick: () => inp.openEdit(scope.length > 1 ? "selection" : "card", { card: id }) },
        // pointless while this very image is already open in the split
        ...(f.image_id === inp.splitImageId
          ? []
          : [{
              // opening focus mode is a view-context change;
              // §4.37: the right pane follows the opening face's person
              label: "Open full image",
              // §4.14: focus mode shows one image — disabled for
              // a multi-scope like its primary/reference/crop siblings
              disabled: multi,
              onClick: () => inp.openFullImage(f),
            }]),
      ],
    },
  ];
}

// ------------------------------------------------------------ thumbnails

export interface ThumbMenuInput {
  /** the invoked thumb — one thumb out of a multi-scope is refused */
  image: ImageRow;
  /** the right-pane selection (§4.23) */
  imgSel: ImageSel;
  /** the thumbs present in the branch — stale ids drop (§4.39) */
  inBranch: ReadonlySet<number>;
  /** the invoked image's visible faces (§4.10 pass done by the caller) */
  faces: Face[];
  sel: ReadonlySet<number>;
  /** the full view-context open (confirmContext-wrapped) */
  openImageInView: (imageId: number) => void;
  /** §4.39: one command per image of the scope, in order */
  rotateImages: (ids: number[], delta: number) => void;
  /** #452 (§4.32): the batch display flip over the scope — the
      axis bit toggles per image (one command, like rotateImages) */
  flipImages: (ids: number[], axis: "lr" | "tb") => void;
  /** the system viewer — rejections reach the error toast */
  openInViewer: (imageId: number) => void;
  /** the images of the branch that have a roll (id →
      last_import_id) — the never-imported ones are skipped */
  rollImport: ReadonlyMap<number, number>;
  /** the image's own directory (parent of
      primary_path — recursive roll imports place it below the roll
      root) in the file manager (#144) */
  openRollPath: (imageId: number) => void;
  /** #449 (§4.63): the eligible pending faces of the SCOPE's images —
      the Rematch entry's scope (disabled when none) */
  rematchIds: number[];
  /** #449 (§4.63): Remove the scope's images "as if never imported" —
      opens the counted confirmation dialog (danger, no undo) */
  doRemoveImages: (ids: number[]) => void;
  /** #449 (§4.63): rematch the scope's eligible pending faces onto the
      known persons (§4.62 semantics) */
  doRematch: (ids: number[]) => void;
  doAccept: (ids: number[]) => void;
  changeSel: (next: Set<number>) => void;
}

export function thumbMenuGroups(inp: ThumbMenuInput): MenuGroup[] {
  const { image, imgSel, inBranch } = inp;
  // (§4.39): the right-pane thumbnails own this menu — scope is
  // the selection when the invoked thumb is part of it, else just
  // that thumb (§4.14); stale ids (outside the branch) are dropped
  const scope = imageScope(imgSel, inBranch, image.id);
  // the scope images that actually have a roll, in scope order
  const rollOpen = scope.filter((id) => inp.rollImport.has(id));
  const many = scope.length > 1;
  const faces = inp.faces;
  const pending = faces.filter((f) => f.link_status === "provisional").map((f) => f.id);
  return [
    {
      items: [
        {
          // + opening an image is a full view-context change
          // (the centre pane rebinds to that image's faces) and honours
          // the drop-or-accept dialog exactly like the focused-open
          // entry just below — it never silently carries a staged set
          label: "Open image",
          // §4.14: one-image-only — never silently the invoked
          // thumb out of a multi-scope
          disabled: many,
          onClick: () => inp.openImageInView(image.id),
        },
        // stored display rotation (EXIF key) — over the
        // whole scope (§4.39), one command each in order
        {
          label: many ? `Rotate 90° CW (${scope.length})` : "Rotate 90° CW",
          onClick: () => inp.rotateImages(scope, 90),
        },
        {
          label: many ? `Rotate 90° CCW (${scope.length})` : "Rotate 90° CCW",
          onClick: () => inp.rotateImages(scope, -90),
        },
        {
          // #452 (§4.32): the stored display flip over the whole
          // scope — each entry toggles its axis bit per image
          label: many ? `Flip left-right (${scope.length})` : "Flip left-right",
          onClick: () => inp.flipImages(scope, "lr"),
        },
        {
          label: many ? `Flip top-bottom (${scope.length})` : "Flip top-bottom",
          onClick: () => inp.flipImages(scope, "tb"),
        },
        {
          // rejections (no preview blob, viewer not found) reach
          // the error toast; one temp file per image of the scope
          label: many ? `Open in system viewer (${scope.length})` : "Open in system viewer",
          onClick: () => {
            for (const id of scope) inp.openInViewer(id);
          },
        },
        {
          // each image's own directory in the
          // file manager (a recursive roll import puts it in a
          // subdirectory below the roll root) — never-imported images
          // skip, so the (N) suffix counts the images that actually
          // open (zero = greyed out)
          label: rollOpen.length > 1 ? `Open roll path (${rollOpen.length})` : "Open roll path",
          disabled: rollOpen.length === 0,
          onClick: () => {
            for (const id of rollOpen) inp.openRollPath(id);
          },
        },
        {
          // #449 (§4.63): the destructive pair over the §4.14 scope —
          // Remove takes the scope's images "as if never imported"
          // (faces ride the cascade, accepted included; the counted
          // confirmation dialog guards it), Rematch re-judges the
          // scope's pending faces (§4.62)
          label: many ? `Remove… (${scope.length})` : "Remove…",
          onClick: () => inp.doRemoveImages(scope),
          danger: true,
        },
        {
          label: "Rematch onto known persons",
          onClick: () => inp.doRematch(inp.rematchIds),
          disabled: inp.rematchIds.length === 0,
        },
      ],
    },
    {
      title: "Faces of this image",
      items: [
        {
          label: "Select all",
          onClick: () => inp.changeSel(new Set(faces.map((f) => f.id))),
          disabled: faces.length === 0,
        },
        // #437 — the Ctrl-U twin advertises itself like every other
        // shortcut-bearing entry (hint renders right-aligned)
        { label: "Clear selection", hint: "Ctrl-U", onClick: () => inp.changeSel(new Set()), disabled: inp.sel.size === 0 },
        {
          label: "Accept all pending",
          onClick: () => inp.doAccept(pending),
          disabled: pending.length === 0,
        },
      ],
    },
  ];
}

// ------------------------------------------------------- image surface

export interface ImageAreaMenuInput {
  /** the invoked image (one row; a selection-free surface menu) */
  imageId: number;
  /** the image's visible faces (§4.10 pass done by the caller) */
  faces: Face[];
  /** the system viewer */
  openInViewer: (imageId: number) => void;
  /** the image's importing roll (last_import_id), or null when
      never imported — the entry stays greyed out */
  rollImportId: number | null;
  /** Rolls mode with the tree opened + the image's branch
      selected (view-context change, #123) */
  openRoll: (imageId: number) => void;
  /** the image's own directory (parent of
      primary_path) in the file manager (#144) */
  openRollPath: (imageId: number) => void;
  /** the stored display rotation (EXIF key) */
  rotateImage: (imageId: number, delta: number) => void;
  /** the stored display flip (#452, §4.32) — the axis bit toggles
      (lr then tb yields both) */
  flipImage: (imageId: number, axis: "lr" | "tb") => void;
  /** (rule 51): the annotated-image export dialog (the image's
      row — the dialog's faces are the §4.10 visible pass) */
  exportAnnotated: (imageId: number) => void;
  /** #449 (§4.63): the image's eligible pending faces — the Rematch
      entry's scope (disabled when none) */
  rematchIds: number[];
  /** #449 (§4.63): Remove the image "as if never imported" — opens the
      counted confirmation dialog (danger, no undo) */
  doRemoveImage: (imageId: number) => void;
  /** #449 (§4.63): rematch the image's pending faces onto the known
      persons (§4.62 semantics) */
  doRematch: (imageId: number) => void;
  changeSel: (next: Set<number>) => void;
}

export function imageAreaMenuGroups(inp: ImageAreaMenuInput): MenuGroup[] {
  const faces = inp.faces;
  return [
    {
      items: [
        {
          // a rejection (no preview blob, viewer not found) never
          // dangers silently — errors reach the error toast
          label: "Open in system viewer",
          onClick: () => inp.openInViewer(inp.imageId),
        },
        {
          // Rolls mode with the path tree opened and selected at
          // the image's own branch (the §4.22 dir-of-primary_path rule)
          // greyed out while the image was never imported
          label: "Open roll",
          disabled: inp.rollImportId == null,
          onClick: () => {
            if (inp.rollImportId != null) inp.openRoll(inp.imageId);
          },
        },
        {
          // the image's own directory in the
          // file manager (a recursive roll import puts it in a
          // subdirectory below the roll root) — greyed out while the
          // image was never imported
          label: "Open roll path",
          disabled: inp.rollImportId == null,
          onClick: () => {
            if (inp.rollImportId != null) inp.openRollPath(inp.imageId);
          },
        },
        {
          // stored display rotation (EXIF key)
          label: "Rotate 90° CW",
          onClick: () => inp.rotateImage(inp.imageId, 90),
        },
        {
          label: "Rotate 90° CCW",
          onClick: () => inp.rotateImage(inp.imageId, -90),
        },
        {
          // #452 (§4.32): the stored display flip — each entry
          // toggles its axis bit (L-R then B-T yields both)
          label: "Flip left-right",
          onClick: () => inp.flipImage(inp.imageId, "lr"),
        },
        {
          label: "Flip top-bottom",
          onClick: () => inp.flipImage(inp.imageId, "tb"),
        },
        {
          // (rule 51): the annotated composite — the same
          // overlay the viewer shows, saved to a chosen path
          label: "Export annotated image…",
          onClick: () => inp.exportAnnotated(inp.imageId),
        },
        {
          label: "Select all faces",
          onClick: () => inp.changeSel(new Set(faces.map((f) => f.id))),
          disabled: faces.length === 0,
        },
        {
          // #449 (§4.63): the destructive pair for this image — Remove
          // takes it "as if never imported" (the counted confirmation
          // dialog guards it), Rematch re-judges its pending faces
          // (§4.62)
          label: "Remove…",
          onClick: () => inp.doRemoveImage(inp.imageId),
          danger: true,
        },
        {
          label: "Rematch onto known persons",
          onClick: () => inp.doRematch(inp.imageId),
          disabled: inp.rematchIds.length === 0,
        },
      ],
    },
  ];
}

// -------------------------------------------------------- roll branch

// the roll-branch header context menu — the pane's
// branch-scoped actions that are not the header's own toggle+select
// click, plus the branch's open routes (Open roll, Open
// roll path). Pure like every builder here: the caller resolves the
// live per-branch recursive state at event time.
export interface RollBranchMenuInput {
  /** the branch's absolute path (labels only — the actions are closures) */
  path: string;
  /** select the branch (its grid lands in the right
      pane, §4.39) and add it to the open-set when closed — a menu
      entry named *Open* never collapses an open branch the way the
      header's toggle can */
  onOpenRoll: (path: string) => void;
  /** the branch's own directory in the file manager
      (#144) — unconditionally enabled, the action targets the branch
      itself (a visible branch may hold no direct listing image) */
  onOpenRollPath: (path: string) => void;
  /** §4.36 re-import route: open the import pane, Re-import pre-checked */
  onReimport: (path: string) => void;
  /** §4.39: the branch's recursive grid state (☐ unticked / ☑ ticked) */
  recursive: boolean;
  onToggleRecursive: (path: string) => void;
  /** #449 (§4.63): the images the branch's grid lists at event time
      (recursive per the ☑ flag) — the Remove scope's count */
  imageCount: number;
  /** #449 (§4.63): the eligible pending faces of the branch's listing —
      the Rematch entry's scope (disabled when none) */
  rematchIds: number[];
  /** #449 (§4.63): Remove the branch's listing "as if never imported" —
      opens the counted confirmation dialog (danger, no undo) */
  doRemoveImages: (path: string) => void;
  /** #449 (§4.63): rematch the branch listing's pending faces onto the
      known persons (§4.62 semantics) */
  doRematch: (path: string) => void;
}

export function rollBranchMenuGroups(inp: RollBranchMenuInput): MenuGroup[] {
  return [
    {
      title: inp.path,
      items: [
        {
          // the branch's open route — the same end state
          // as the header click's select, plus the open-set entry when
          // closed (never a collapse)
          label: "Open roll",
          onClick: () => inp.onOpenRoll(inp.path),
        },
        {
          // the branch's own directory in the file
          // manager — always enabled (the branch is its own target)
          label: "Open roll path",
          onClick: () => inp.onOpenRollPath(inp.path),
        },
        {
          // §4.36 branch route — every tree branch holds ≥ 1 imported
          // image, so this is always a genuine RE-import
          label: "Re-import…",
          onClick: () => inp.onReimport(inp.path),
        },
        {
          label: `${inp.recursive ? "☑" : "☐"} Include sub-branch images`,
          onClick: () => inp.onToggleRecursive(inp.path),
        },
        {
          // #449 (§4.63): the destructive pair — Remove takes the
          // branch's grid listing (recursive per the ☑ flag) "as if
          // never imported", the counted confirmation dialog guards
          // it; Rematch re-judges its pending faces (§4.62)
          label: inp.imageCount > 1 ? `Remove… (${inp.imageCount})` : "Remove…",
          onClick: () => inp.doRemoveImages(inp.path),
          danger: true,
        },
        {
          label: "Rematch onto known persons",
          onClick: () => inp.doRematch(inp.path),
          disabled: inp.rematchIds.length === 0,
        },
      ],
    },
  ];
}

// -------------------------------------------------------- refcrop image

// the person detail pane's reference-image (refcrop)
// context menu — the row's own actions plus the face's image routes.
// Pure like every builder here: the caller resolves the live per-face
// state (image existence, roll import) at event time.
export interface RefcropMenuInput {
  /** the face is still in the snapshot (defensive — a stale row has
      no image routes) */
  faceKnown: boolean;
  /** the face's image has a roll (last_import_id != null) — the open
      routes stay greyed out while it doesn't (the image menu's gating,
      #272/#274) */
  imported: boolean;
  /** dbl-click's action: the face selected in the centre grid
      (filter-switched if hidden) and scrolled into view */
  onSelect: () => void;
  /** the row's × button action (the close glyph) */
  onRemove: () => void;
  /** the face's image in full-image focus mode */
  onOpenImage: () => void;
  /** Rolls mode with the tree opened at the image's branch */
  onOpenRoll: () => void;
  /** the image's own directory in the file manager */
  onOpenRollPath: () => void;
}

export function refcropMenuGroups(inp: RefcropMenuInput): MenuGroup[] {
  return [
    {
      items: [
        {
          // single-select semantics (a card click) + the
          // grow-then-scroll; the double-click runs the same action
          label: "Select in grid",
          onClick: inp.onSelect,
          disabled: !inp.faceKnown,
        },
        {
          label: "Open full image",
          onClick: inp.onOpenImage,
          disabled: !inp.faceKnown,
        },
        {
          label: "Open roll",
          disabled: !inp.faceKnown || !inp.imported,
          onClick: () => {
            if (inp.faceKnown && inp.imported) inp.onOpenRoll();
          },
        },
        {
          label: "Open roll path",
          disabled: !inp.faceKnown || !inp.imported,
          onClick: () => {
            if (inp.faceKnown && inp.imported) inp.onOpenRollPath();
          },
        },
      ],
    },
    {
      items: [
        {
          label: "Remove reference face",
          danger: true,
          onClick: inp.onRemove,
        },
      ],
    },
  ];
}

// --------------------------------------------------------- person pane

/** (gui-design rule 54): the right pane's person menu —
    the Open-faces entry and its gating (the centre already shows this
    person's faces: the view is already there, the entry goes inert) */
export interface PersonPaneMenuInput {
  facesOpen: boolean;
  onOpenFaces: () => void;
}

export function personPaneMenuGroups(inp: PersonPaneMenuInput): MenuGroup[] {
  return [
    {
      items: [
        {
          label: "Open faces in centre panel",
          onClick: () => {
            // the refcrop pattern: a greyed entry must never fire, even
            // if a caller invokes it (the real menu renders it disabled)
            if (!inp.facesOpen) inp.onOpenFaces();
          },
          disabled: inp.facesOpen,
        },
      ],
    },
  ];
}
