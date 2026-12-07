// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #382 (gui-design v24.0, rule 54) — the one-deep "return to" view of
// the right pane's Open-faces route: the PURE liveness and staleness
// rules behind the centre toolbar's ← back button. App owns the state
// and the two callbacks (entry: save + navigate; back: validate +
// restore); everything below is deterministic and co-tested.

import type { Mode } from "./sections";

/** the saved view — everything the centre pane and the right pane's
    anchor consist of at the moment the person view was opened from the
    right pane's context menu */
export interface ReturnView {
  mode: Mode;
  /** the open Rolls image detail (§4.24); null = none */
  imageId: number | null;
  /** the full-image focus split (§4.19); null = none */
  splitImageId: number | null;
  /** the right pane's anchored person (§4.37) */
  personId: number | null;
}

/** the live view state the liveness rule reads (App's own state) */
export interface CurrentView {
  mode: Mode;
  imageId: number | null;
  splitImageId: number | null;
  personId: number | null;
}

/** rule 54's liveness: the saved view lives ONLY while the centre still
    shows exactly the view it was saved for — the person view on the
    same anchor, nothing open over it. Any navigation away (a tree
    select, person stepping, an image or full-image open, a tab switch)
    fails the rule and the back button goes away with it. */
export function returnViewLive(rv: ReturnView, cur: CurrentView): boolean {
  return (
    cur.mode === "person" &&
    cur.imageId == null &&
    cur.splitImageId == null &&
    cur.personId === rv.personId
  );
}

/** rule 54's staleness guard: the back target validated against the
    LIVE snapshot — an image re-imported away (or deleted) must never
    restore a dangling detail. A stale image id drops its surface: the
    Rolls image detail to rolls browsing, the focus split to the grid.
    The mode and the anchor ride through unchanged. */
export function validateReturnView(
  rv: ReturnView,
  imageIds: Set<number>,
): ReturnView {
  const keep = (id: number | null): number | null =>
    id != null && imageIds.has(id) ? id : null;
  return {
    mode: rv.mode,
    imageId: keep(rv.imageId),
    splitImageId: keep(rv.splitImageId),
    personId: rv.personId,
  };
}
