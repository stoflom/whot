// #214 rewritten for v22.0 (#358) — the bounded-window centre-grid rule
// (gui-design rule 31): the grid never mounts the full list — it mounts
// only the sections in and just beyond the viewport. The window slides
// with the scroll place and is anchored to the reveal target; the
// spacer gives the container its estimated total height, the window
// sections sit absolutely on it. PURE: App/FaceGrid apply the returned
// geometry.
//
// Measured heights (gui-design v22.0, rule 31): only the mounted window
// sections are measurable, so unmounted sections fall back to the
// estimate; once a section mounts its real height is recorded under its
// key and every later mapping (spacer, window) uses it. The spacer stays
// an estimate for the unmeasurable tail — the scroll clamp absorbs the
// drift, the real content is what scrolls.

/** the boot floor — first paint mounts this many sections */
export const GRID_MOUNT_INITIAL = 12;

/** the window keeps this many sections of prefetch above the anchor */
export const WINDOW_BEFORE = 2;

/** the window covers this much past the viewport's bottom edge (px) —
    the prefetch the window slides ahead of the scroll */
export const WINDOW_PREFETCH_PX = 800;

/** reveal margin — the window must cover the target plus this many */
export const REVEAL_MARGIN = 4;

// #225/#311: the branch-thumbs surface (RollsThumbs) keeps the same
// PREFIX + sentinel rule on purpose — it is bounded to one branch's
// thumbs; the centre grid is windowed. Retained here for it.
/** growth step (sentinel reached / reveal target) */
export const GRID_MOUNT_STEP = 8;

/** the sentinel growth: the prefix grows geometrically so a deep scroll
    target converges in a few steps (a flat step would take one step per
    handful of sections) while staying O(depth actually reached) —
    nothing mounts that the user did not scroll toward. */
export function growLimit(current: number): number {
  return current + Math.max(GRID_MOUNT_STEP, Math.ceil(current / 2));
}

/** the gap between sections in the flex column (1rem = 14px at the 14px
    root font-size; the film roll tightens it to 0.4rem) */
export const EST_GAP_PX = 14;

/** cheap per-section estimate, measured from the live DOM (1600×1000,
    review grid): one header row (42px) plus one card row (~255px — a
    square face image plus its footer, wrapping at the default pane
    width) per four faces, plus grid padding/border (~11px). The card
    height tracks the pane width (aspect-ratio: 1), so this is a
    ballpark — the measured heights correct it once mounted. Order-correct
    by design: a section never changes its own top. */
export const EST_HEADER_PX = 42;
export const EST_ROW_PX = 255;
export const EST_SECTION_PAD_PX = 11;
export const EST_ROWS_PER_FACE_SET = 4;

export function estimateSectionHeight(faceCount: number): number {
  const rows = Math.ceil(Math.max(1, faceCount) / EST_ROWS_PER_FACE_SET);
  return EST_HEADER_PX + rows * EST_ROW_PX + EST_SECTION_PAD_PX;
}

/** measured per-section heights — keyed by section key; only mounted
    sections are measured */
export interface SectionHeights {
  [key: string]: number;
}

/** the reusable section shape — the height model only needs the key
    (for measured heights) and the face count */
export interface SectionShape {
  key?: string;
  faceIds: { length: number };
}

export function sectionHeight(
  section: SectionShape,
  heights: SectionHeights
): number {
  return (section.key != null ? heights[section.key] : undefined) ?? estimateSectionHeight(section.faceIds.length);
}

/** prefix sums of (measured ?? estimated) heights — [0..n]; the gap is
    modelled per section so the total converges to the real content */
export function estimatePrefix(
  sections: ReadonlyArray<SectionShape>,
  heights: SectionHeights = {}
): number[] {
  const prefix = new Array<number>(sections.length + 1);
  prefix[0] = 0;
  let sum = 0;
  for (let i = 0; i < sections.length; i++) {
    sum += sectionHeight(sections[i], heights) + EST_GAP_PX;
    prefix[i + 1] = sum;
  }
  return prefix;
}

export function estimateTotalHeight(
  sections: ReadonlyArray<SectionShape>,
  heights: SectionHeights = {}
): number {
  let sum = 0;
  for (const s of sections) sum += sectionHeight(s, heights) + EST_GAP_PX;
  return sum;
}

/** the index of the section whose range contains y (the last section if
    y falls past the end) */
export function findSectionAt(
  prefix: number[],
  y: number
): number {
  for (let i = 0; i < prefix.length - 1; i++) {
    if (y < prefix[i + 1]) return i;
  }
  return prefix.length - 2;
}

export interface GridWindow {
  /** first mounted section (inclusive) */
  start: number;
  /** last mounted section (exclusive) */
  end: number;
}

/** the sliding window around the scroll place — covers the region from
    the anchor (the section at scrollTop) minus WINDOW_BEFORE to just
    past the viewport's bottom edge (+ prefetch, + margin) so the
    window never dead-ends at a scroll position. */
export function windowForScroll(
  scrollTop: number,
  viewportH: number,
  sections: ReadonlyArray<SectionShape>,
  prefetchH: number = WINDOW_PREFETCH_PX,
  margin: number = REVEAL_MARGIN,
  heights: SectionHeights = {}
): GridWindow {
  const count = sections.length;
  if (count === 0) return { start: 0, end: 0 };
  const prefix = estimatePrefix(sections, heights);
  const anchor = findSectionAt(prefix, Math.max(0, scrollTop));
  const bottom = scrollTop + viewportH + prefetchH;
  const last = Math.min(count, findSectionAt(prefix, bottom) + 1 + margin);
  const start = Math.max(0, anchor - WINDOW_BEFORE);
  // the boot floor — a first paint mounts at least GRID_MOUNT_INITIAL
  // sections; the derived window may not shrink below it
  const end = Math.min(
    count,
    Math.max(start + Math.min(GRID_MOUNT_INITIAL, count), start + 1, last)
  );
  return { start, end };
}

// #370 (gui-design v23.1, rule 31) — the reveal hold. After a reveal
// has scrolled its target into view, the window/measurement churn that
// follows (the poll re-deriving the window over a not-yet-mounted
// section swaps its estimate for its natural height and shifts the
// mounted content under a stationary scrollTop) must not steal the
// place: the poll keeps the target mounted and top-aligned (or
// bottom-clamped, #352) until it is stable, then releases. PURE — App
// owns the DOM and the tick counters.

/** top-alignment tolerance (px) — sub-pixel layout noise is aligned */
export const REVEAL_HOLD_TOL_PX = 2;

/** consecutive aligned polls before the hold releases */
export const REVEAL_HOLD_STABLE = 3;

/** the hard cap — a hold can never outlive the reveal (~6 s) */
export const REVEAL_HOLD_MAX_TICKS = 50;

/** the target rests aligned: top-aligned within the tolerance, or the
    #352 bottom clamp — the document bottom reached and the target at
    or above the viewport top (the last sections cannot top-align) */
export function revealHoldAligned(
  offsetPx: number,
  scrollTop: number,
  maxScroll: number
): boolean {
  return (
    Math.abs(offsetPx) <= REVEAL_HOLD_TOL_PX ||
    (scrollTop >= maxScroll - 1 && offsetPx >= 0)
  );
}

/** what the hold does on its next poll tick */
export type RevealHoldOutcome = "remount" | "realign" | "release" | "wait";

/** the hold's decision — `stable`/`total` are the counters AFTER this
    tick's increment (App owns them); an unmounted target re-mounts its
    window, a shifted one re-scrolls to its live DOM position, and the
    hold releases once the place has been aligned for
    REVEAL_HOLD_STABLE ticks (or the cap hits) */
export function revealHoldOutcome(
  mounted: boolean,
  exists: boolean,
  aligned: boolean,
  stable: number,
  total: number
): RevealHoldOutcome {
  // #377: the cap is the safety valve — it is checked FIRST, even for a
  // target that never mounts, so a hold can never outlive the reveal
  // (the pre-#377 order let an unmounted-but-existing target re-arm
  // forever: "remount" returned before the cap ever ran)
  if (total >= REVEAL_HOLD_MAX_TICKS) return "release";
  if (!mounted) return exists ? "remount" : "release";
  if (!aligned) return "realign";
  return stable >= REVEAL_HOLD_STABLE ? "release" : "wait";
}

// #377 — the nearest-mode hold (the accept-&-next and refcrop reveals
// scroll with block:nearest, so their hold tracks the target FACE's
// visibility, not a top-alignment): aligned means the face overlaps the
// viewport beyond the tolerance — a face taller than the viewport can
// never fully show, so partial visibility is the settle state.
export function revealHoldVisible(
  top: number,
  bottom: number,
  viewTop: number,
  viewBottom: number
): boolean {
  return (
    bottom > viewTop + REVEAL_HOLD_TOL_PX &&
    top < viewBottom - REVEAL_HOLD_TOL_PX
  );
}

/** the window around a reveal target — the target plus the prefetch and
    the reveal margin, kept above the target so the scroll has context */
export function windowForTarget(
  targetIdx: number,
  count: number
): GridWindow {
  if (targetIdx < 0) return { start: 0, end: GRID_MOUNT_INITIAL };
  const start = Math.max(0, targetIdx - WINDOW_BEFORE);
  const end = Math.min(count, targetIdx + 1 + REVEAL_MARGIN);
  return { start, end: Math.max(start + 1, end) };
}
