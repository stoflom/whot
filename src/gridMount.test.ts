// #358 — the bounded-window centre-grid rule (gui-design rule 31,
// v22.0): the grid mounts only the sections in and just beyond the
// viewport; estimated heights keep the scroll geometry cheap.
// Run: npm test (vitest run)
import { describe, expect, it } from "vitest";
import type { SectionHeights } from "./gridMount";
import {
  estimateSectionHeight,
  estimatePrefix,
  estimateTotalHeight,
  findSectionAt,
  windowForScroll,
  windowForTarget,
  revealHoldAligned,
  revealHoldOutcome,
  revealHoldVisible,
  EST_GAP_PX,
  WINDOW_BEFORE,
  WINDOW_PREFETCH_PX,
  REVEAL_MARGIN,
  GRID_MOUNT_INITIAL,
  REVEAL_HOLD_TOL_PX,
  REVEAL_HOLD_STABLE,
  REVEAL_HOLD_MAX_TICKS,
  growLimit,
} from "./gridMount";

const SECTION_FACES = 4; // ~one row per section
const makeSections = (n: number, faces = SECTION_FACES) =>
  Array.from({ length: n }, (_, i) => ({ faceIds: Array.from({ length: faces }, (_, j) => i * 10 + j) }));

describe("estimateSectionHeight (#358)", () => {
  it("stays order-correct across sizes", () => {
    expect(estimateSectionHeight(1)).toBeGreaterThan(0);
    expect(estimateSectionHeight(4)).toBe(estimateSectionHeight(1)); // one row — flat per 4
    expect(estimateSectionHeight(5)).toBeGreaterThan(estimateSectionHeight(4));
    expect(estimateSectionHeight(8)).toBeGreaterThan(estimateSectionHeight(4));
  });

  it("is within 10% of the measured single-row section (the live DOM)", () => {
    // measured on the live DOM (review grid, 1600×1000, one face):
    // 42 header + ~247 card + ~19 padding/border → ~308px
    expect(estimateSectionHeight(1)).toBeGreaterThan(277);
    expect(estimateSectionHeight(1)).toBeLessThan(339);
  });
});

describe("estimatePrefix / estimateTotalHeight (#358)", () => {
  it("is a consistent prefix sum over the sections", () => {
    const sections = makeSections(10);
    const prefix = estimatePrefix(sections);
    expect(prefix.length).toBe(11);
    expect(prefix[0]).toBe(0);
    for (let i = 1; i < prefix.length; i++) {
      expect(prefix[i]).toBeGreaterThan(prefix[i - 1]);
    }
    expect(estimateTotalHeight(sections)).toBe(prefix[prefix.length - 1]);
  });

  it("applies measured heights over the estimates", () => {
    const sections = makeSections(4).map((_s, i) => ({ key: `rev-${i}`, faceIds: [0] }));
    const measured = { "rev-1": 777 };
    const prefix = estimatePrefix(sections, measured);
    expect(prefix[2] - prefix[1]).toBe(777 + EST_GAP_PX); // measured height + the gap
    // unmeasured sections fall back to the estimate
    expect(prefix[1] - prefix[0]).toBe(estimateSectionHeight(1) + EST_GAP_PX);
  });
});

describe("findSectionAt (#358)", () => {
  it("finds the section whose estimated range contains y", () => {
    const sections = makeSections(4);
    const prefix = estimatePrefix(sections);
    expect(findSectionAt(prefix, 0)).toBe(0);
    expect(findSectionAt(prefix, prefix[1] - 1)).toBe(0);
    expect(findSectionAt(prefix, prefix[1])).toBe(1);
    expect(findSectionAt(prefix, prefix[4] - 1)).toBe(3);
    expect(findSectionAt(prefix, prefix[4])).toBe(3); // past the end → last
  });
});

describe("windowForScroll (#358)", () => {
  const sections = makeSections(10);
  const viewportH = 600;

  it("covers the viewport plus the prefetch within the list", () => {
    const prefix = estimatePrefix(sections);
    for (const scrollTop of [0, 500, 900]) {
      const win = windowForScroll(scrollTop, viewportH, sections);
      expect(win.end).toBeGreaterThan(win.start);
      expect(win.end).toBeLessThanOrEqual(sections.length);
      expect(win.start).toBeGreaterThanOrEqual(0);
      // the window must cover the region [scrollTop, scrollTop + viewportH]
      // — the user never sees an unmounted region in the middle
      expect(prefix[win.start]).toBeLessThanOrEqual(scrollTop + 1);
      expect(prefix[win.end]).toBeGreaterThanOrEqual(scrollTop + viewportH - 1);
    }
  });

  it("clamps a place beyond the list's end to the last sections", () => {
    const win = windowForScroll(9000, viewportH, sections);
    expect(win.start).toBeLessThanOrEqual(sections.length - 1);
    expect(win.end).toBe(sections.length);
  });

  it("slides as the scroll place moves", () => {
    const top = windowForScroll(0, viewportH, sections);
    const bottom = windowForScroll(3000, viewportH, sections);
    expect(top.start).toBe(0);
    expect(bottom.start).toBeGreaterThan(top.start);
    expect(bottom.end).toBeLessThanOrEqual(sections.length);
  });

  it("keeps WINDOW_BEFORE sections of context above the anchor", () => {
    const prefix = estimatePrefix(sections);
    const y = prefix[5];
    const win = windowForScroll(y, viewportH, sections);
    expect(win.start).toBeLessThanOrEqual(findSectionAt(prefix, y));
    expect(win.end).toBeGreaterThan(findSectionAt(prefix, y));
    expect(win.end - win.start).toBeLessThanOrEqual(sections.length);
  });

  it("never mounts zero sections at the top", () => {
    const win = windowForScroll(0, viewportH, sections);
    expect(win.end).toBeGreaterThanOrEqual(1);
  });

  it("handles an empty grid", () => {
    expect(windowForScroll(0, viewportH, [])).toEqual({ start: 0, end: 0 });
  });
});

describe("windowForTarget (#358 — the reveal rule)", () => {
  it("mounts the target plus the reveal margin", () => {
    const win = windowForTarget(20, 100);
    expect(win.start).toBe(20 - WINDOW_BEFORE);
    expect(win.end).toBe(20 + 1 + REVEAL_MARGIN);
  });

  it("clamps the window to the section count", () => {
    const win = windowForTarget(99, 100);
    expect(win.end).toBe(100);
    expect(win.start).toBeLessThanOrEqual(99);
    const low = windowForTarget(0, 100);
    expect(low.start).toBe(0);
    expect(low.end).toBe(1 + REVEAL_MARGIN);
  });

  it("keeps the window non-empty even for a missing target", () => {
    expect(windowForTarget(-1, 100)).toEqual({ start: 0, end: GRID_MOUNT_INITIAL });
  });
});

describe("growLimit (#225 — the branch-thumbs surface, retained)", () => {
  it("grows geometrically so a deep scroll converges in a few steps", () => {
    let n = GRID_MOUNT_INITIAL;
    let hits = 0;
    while (n < 5000) {
      n = growLimit(n);
      hits++;
    }
    expect(n).toBeGreaterThanOrEqual(5000);
    expect(hits).toBeLessThanOrEqual(16);
  });

  it("never grows by less than the step", () => {
    expect(growLimit(2)).toBe(2 + 8);
    expect(growLimit(16)).toBe(16 + 8);
  });
});

describe("WINDOW_PREFETCH_PX / REVEAL_MARGIN constants", () => {
  it("keep the interim prefetch bounded", () => {
    expect(WINDOW_PREFETCH_PX).toBeGreaterThan(0);
    expect(REVEAL_MARGIN).toBeGreaterThan(0);
  });
});

describe("windowForScroll at board scale (#364 — Stage 2 measurement harness)", () => {
  // the 2–10× data target: ~5000 sections (~2× the current ~2291),
  // several sections of ~4 faces each — the window must stay bounded
  // and always cover the viewport + prefetch regardless of depth
  const scale = 5000;
  const sections = Array.from({ length: scale }, (_, i) => ({
    key: `rev-${i}`,
    faceIds: Array.from({ length: 4 }, (_, j) => i * 10 + j),
  }));
  const viewportH = 600;

  const assertBounded = (scrollTop: number, heights: SectionHeights = {}) => {
    const prefix = estimatePrefix(sections, heights);
    const win = windowForScroll(scrollTop, viewportH, sections, undefined, undefined, heights);
    // bounded: never a full-list mount, never empty
    const mounted = win.end - win.start;
    expect(win.start).toBeGreaterThanOrEqual(0);
    expect(win.end).toBeLessThanOrEqual(scale);
    expect(mounted).toBeGreaterThan(0);
    expect(mounted).toBeLessThanOrEqual(GRID_MOUNT_INITIAL + REVEAL_MARGIN + WINDOW_BEFORE + 2);
    // the viewport never sees an unmounted region in the middle
    expect(prefix[win.start]).toBeLessThanOrEqual(scrollTop + 1);
    expect(prefix[win.end]).toBeGreaterThanOrEqual(scrollTop + viewportH - 1);
    // pre-mount ahead of the viewport edge — scrolling never waits a frame
    expect(prefix[win.end]).toBeGreaterThanOrEqual(
      scrollTop + viewportH + WINDOW_PREFETCH_PX - 1
    );
    return win;
  };

  it("stays bounded and covers the viewport at every anchor depth", () => {
    const prefix = estimatePrefix(sections);
    const depths = [0, 1, Math.floor(prefix.length / 4) * 1, Math.floor(prefix.length / 2), Math.floor(prefix.length * 0.75)];
    for (const i of depths) {
      const scrollTop = prefix[Math.min(i, prefix.length - 1)];
      assertBounded(scrollTop);
    }
  });

  it("stays bounded with mixed measured/estimated heights (a settled window)", () => {
    const heights: SectionHeights = {};
    // ~half the list measured — the settled window around a deep anchor
    for (let i = 0; i < scale; i++) heights[`rev-${i}`] = 250 + (i % 5) * 40;
    const prefix = estimatePrefix(sections, heights);
    const scrollTop = prefix[2500];
    const win = assertBounded(scrollTop, heights);
    // the window slid with the anchor, not the estimate
    expect(win.start).toBeGreaterThan(0);
  });

  it("windows around the last section where the estimate and the real differ", () => {
    const prefix = estimatePrefix(sections);
    const win = windowForScroll(prefix[scale - 1] - 1, viewportH, sections);
    expect(win.end).toBe(scale);
    expect(win.start).toBeLessThanOrEqual(scale - 1);
  });
});

describe("windowForTarget at board scale (#364 — the reveal rule)", () => {
  const scale = 5000;

  it("mounts only the target plus the reveal margin", () => {
    for (const target of [0, 1, 1000, 4999]) {
      const win = windowForTarget(target, scale);
      expect(win.start).toBe(Math.max(0, target - WINDOW_BEFORE));
      expect(win.end).toBe(Math.min(scale, target + 1 + REVEAL_MARGIN));
      expect(win.end - win.start).toBeLessThanOrEqual(REVEAL_MARGIN + WINDOW_BEFORE + 1);
    }
  });
});

// #370 (gui-design v23.1, rule 31) — the reveal hold: after a reveal the
// poll keeps the target mounted and top-aligned (or bottom-clamped) while
// the window/measurement churn settles, then releases.
describe("revealHoldAligned (#370)", () => {
  it("treats a sub-tolerance offset as aligned", () => {
    expect(revealHoldAligned(0, 1000, 5000)).toBe(true);
    expect(revealHoldAligned(REVEAL_HOLD_TOL_PX, 1000, 5000)).toBe(true);
    expect(revealHoldAligned(-REVEAL_HOLD_TOL_PX, 1000, 5000)).toBe(true);
  });

  it("rejects an offset beyond the tolerance", () => {
    expect(revealHoldAligned(REVEAL_HOLD_TOL_PX + 1, 1000, 5000)).toBe(false);
    expect(revealHoldAligned(-1530, 765175, 850000)).toBe(false); // the #370 shift
  });

  it("counts the #352 bottom clamp as aligned", () => {
    // at the document bottom the last sections cannot top-align — the
    // clamp IS the contract: scrollTop at max and the target at/above
    // the viewport top
    expect(revealHoldAligned(196, 9999, 10000)).toBe(true);
    expect(revealHoldAligned(0, 9999, 10000)).toBe(true);
    // …but one pixel short of the clamp is NOT aligned (the target is
    // still reachable — the hold must re-scroll to it)
    expect(revealHoldAligned(196, 9998, 10000)).toBe(false);
    // above the clamp with the target BELOW the viewport top is not
    // aligned either (offset negative = scrolled past it)
    expect(revealHoldAligned(-50, 9999, 10000)).toBe(false);
  });
});

describe("revealHoldOutcome (#370)", () => {
  it("re-mounts an unmounted target that still exists in the model", () => {
    expect(revealHoldOutcome(false, true, false, 0, 1)).toBe("remount");
  });

  it("releases when the target is gone from the model entirely", () => {
    expect(revealHoldOutcome(false, false, false, 0, 1)).toBe("release");
  });

  it("re-scrolls a mounted but shifted target", () => {
    expect(revealHoldOutcome(true, true, false, 0, 1)).toBe("realign");
  });

  it("waits while the target is aligned but not yet stable", () => {
    expect(revealHoldOutcome(true, true, true, 0, 1)).toBe("wait");
    expect(revealHoldOutcome(true, true, true, REVEAL_HOLD_STABLE - 1, 4)).toBe(
      "wait"
    );
  });

  it("releases after REVEAL_HOLD_STABLE consecutive aligned ticks", () => {
    expect(
      revealHoldOutcome(true, true, true, REVEAL_HOLD_STABLE, REVEAL_HOLD_STABLE)
    ).toBe("release");
  });

  it("releases at the hard tick cap even when never stable", () => {
    expect(
      revealHoldOutcome(true, true, false, 0, REVEAL_HOLD_MAX_TICKS)
    ).toBe("release");
  });

  it("keeps the cap authoritative over the stable count", () => {
    // aligned at the cap tick — release either way
    expect(
      revealHoldOutcome(true, true, true, 1, REVEAL_HOLD_MAX_TICKS)
    ).toBe("release");
  });

  // #377 — the cap is checked FIRST: a target that exists but never
  // mounts must not re-arm forever (the pre-#377 order returned
  // "remount" before the cap ever ran)
  it("releases an unmounted-but-existing target at the cap (#377)", () => {
    expect(
      revealHoldOutcome(false, true, false, 0, REVEAL_HOLD_MAX_TICKS)
    ).toBe("release");
    // past the cap as well — the valve never lapses
    expect(
      revealHoldOutcome(false, true, false, 0, REVEAL_HOLD_MAX_TICKS + 10)
    ).toBe("release");
  });
});

describe("revealHoldVisible (#377)", () => {
  // the nearest-mode hold predicate: the face overlaps the viewport
  // beyond the tolerance (a face taller than the viewport can never
  // fully show — partial visibility is the settle state)
  const VIEW_TOP = 100;
  const VIEW_BOTTOM = 700;

  it("sees a face fully inside the viewport", () => {
    expect(revealHoldVisible(200, 400, VIEW_TOP, VIEW_BOTTOM)).toBe(true);
  });

  it("sees a face poking in from below the viewport bottom", () => {
    // top at 690 — 10px of overlap, beyond the 2px tolerance
    expect(revealHoldVisible(690, 890, VIEW_TOP, VIEW_BOTTOM)).toBe(true);
  });

  it("sees a face poking in from above the viewport top", () => {
    expect(revealHoldVisible(-100, 110, VIEW_TOP, VIEW_BOTTOM)).toBe(true);
  });

  it("sees a face taller than the viewport (always partially visible)", () => {
    expect(revealHoldVisible(0, 2000, VIEW_TOP, VIEW_BOTTOM)).toBe(true);
  });

  it("misses a face entirely below the viewport", () => {
    expect(revealHoldVisible(750, 950, VIEW_TOP, VIEW_BOTTOM)).toBe(false);
  });

  it("misses a face entirely above the viewport", () => {
    expect(revealHoldVisible(-300, -50, VIEW_TOP, VIEW_BOTTOM)).toBe(false);
  });

  it("misses an overlap within the tolerance (sub-pixel noise)", () => {
    // exactly at the edges — no overlap beyond the tolerance
    expect(
      revealHoldVisible(
        VIEW_BOTTOM - REVEAL_HOLD_TOL_PX,
        VIEW_BOTTOM + 200,
        VIEW_TOP,
        VIEW_BOTTOM
      )
    ).toBe(false);
    expect(
      revealHoldVisible(VIEW_TOP - 200, VIEW_TOP + REVEAL_HOLD_TOL_PX, VIEW_TOP, VIEW_BOTTOM)
    ).toBe(false);
  });
});
