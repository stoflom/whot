// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// Detail-pane derivations (gui-design §4.44 round 2) — PURE
// data mappings over the snapshot: the open image's row (the §4.24 Rolls
// detail and the focus split), the browsing branch-thumb step index,
// the face list of an image (§4.10: EVERY face — no status filter
// hides one), the full-image-open rule (one bar above the image, no
// separate centre toolbar) and the shared image-roll step composition
// (rule 46/#486: the `‹ n/m images ›` step and the ← → keys share one
// rule on BOTH full-image surfaces). App composes them but owns none of
// these rules — every behavioural correction is implemented and
// regression-tested HERE (nothing touches state, DOM or IPC).
//
// The identity rule: App keeps only the useMemo bindings (stable
// identities, no per-render churn); the step state transitions stay
// App-owned.

import type { Face, ImageRow, Snapshot } from "./api";
import type { Mode } from "./sections";
import { byFilename } from "./imageSelect";
import { branchImagesOf, dirBranch } from "./rollsTree";

/** The image row of the open id in the snapshot (`undefined` = no such
    image, or nothing open). Both full-image surfaces read it: the §4.24
    Rolls image detail (`imageId`) and the card-double-click split
    (#275, `splitImageId`). */
export function imageRowFor(
  snap: Snapshot | null,
  imageId: number | null,
): ImageRow | undefined {
  return imageId != null ? snap?.images.find((i) => i.id === imageId) : undefined;
}

/** The Rolls BROWSING toolbar's position in the selected branch's
    listed images: 0-based index, or -1 = not in that list (a path-filter
    open in another branch) → `–/m`. The full-image bar no longer uses
    this — rule 46/#486 steps the open image's OWN roll
    (imageRollStepFor). #389 (v26.0 §4.39): every image lists — the status
    filter prunes the tree's list and the grid's cards only and never
    removes one from a list (§4.10/#471). */
export function stepIndexIn(images: ImageRow[], imageId: number | null): number {
  return imageId != null ? images.findIndex((x) => x.id === imageId) : -1;
}

/** The face list of one image — EVERY face of it (§4.10:
    no status filter hides a face anywhere; the full-image rectangles
    and the image menus all read this): snapshot order. `snap` null or
    no image row → the empty list. */
export function facesOfImage(
  snap: Snapshot | null,
  imageId: number | null,
): Face[] {
  if (snap == null || imageId == null) return [];
  return snap.faces.filter((f) => f.image_id === imageId);
}

/** a full image is up on either surface: the
    card-double-click split (focus pane) or the Rolls image detail.
    While it is, the centre's own toolbar does not render: the single
    bar above the image carries the mode's nav cluster instead. */
export function fullImageOpenFor(
  splitRow: ImageRow | null | undefined,
  mode: Mode,
  imageId: number | null,
  imgRow: ImageRow | null | undefined,
): boolean {
  return splitRow != null || (mode === "rolls" && imageId != null && imgRow != null);
}

/** #539 — the event-time counterpart of `fullImageOpenFor` (ids, not
    rows): handlers gate on the open surface through refs, where the
    rows are not handy. A stale `imageId` with no row renders no
    surface, but anchoring on the acted face's owner is harmless
    either way, so the id alone decides. */
export function fullImageOpenForIds(
  splitImageId: number | null,
  mode: Mode,
  imageId: number | null,
): boolean {
  return splitImageId != null || (mode === "rolls" && imageId != null);
}

/** The roll the open image is filed in (#486, rule 46): every image
    whose `primary_path` sits in that image's own parent-directory
    branch, in filename order. Independent of the selected Rolls branch,
    its recursive toggle, the status filter, the anchored person and
    the mode — one list for both full-image surfaces. */
export function imageRollOf(images: ImageRow[], row: ImageRow): ImageRow[] {
  return [...branchImagesOf(images, dirBranch(row.primary_path), false)].sort(
    (a, b) => byFilename(a, b),
  );
}

/** The full-image bar's IMAGE step composition: ids of that roll and
    the open image's 0-based position (-1 = no image row in the snapshot
    → `–/m`). The focus split and the Rolls detail share this one rule;
    the ← → keys mirror it. */
export function imageRollStepFor(
  snap: Snapshot | null,
  row: ImageRow | null | undefined,
): { ids: number[]; pos: number } {
  if (snap == null || row == null) return { ids: [], pos: -1 };
  const roll = imageRollOf(snap.images, row);
  return {
    ids: roll.map((x) => x.id),
    pos: roll.findIndex((x) => x.id === row.id),
  };
}
