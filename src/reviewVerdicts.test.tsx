// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #222 (F-H3) — the review-verdict hook keeps a stable callback identity
// across tree selects / verdict deltas in Review: the #98 chain
// doAccept/doReject → faceMenu → gridHandlers must not churn per
// verdict, or memo(SectionView)/memo(FaceCard) re-render every mounted
// card. #388 (gui-design v26.0, rule 57): verdicts NEVER navigate —
// the markExhaust/focus-follow inputs are retired, so the hook has no
// means to move the anchor at all. renderHook keeps the hook instance
// across rerenders, so callback identity is observable here the way
// App's renders see it.
// Run: npm test (vitest run; jsdom pragma — React hook identities need a
// renderer).
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { useReviewVerdicts, type ReviewVerdictInputs } from "./reviewVerdicts";
import type { Face } from "./api";
import type { Stage } from "./stage";
import type { Verdict } from "./verdictFlip";

function faceOf(
  id: number,
  person: number | null,
  status: "provisional" | "confirmed" | "rejected" = "provisional",
): Face {
  return {
    id,
    image_id: 9,
    person_id: person,
    x: 0, y: 0, w: 1, h: 1,
    name: "",
    seq: 0,
    description: null,
    confidence: 0,
    link_status: status,
    state: "live",
    rotation: 0,
    import_id: null,
    created_at: "",
  } as Face;
}

/** App-equivalent inputs: facesById is replaced across rerenders exactly
    like App's useRef mirror sees a fresh delta map. */
function makeInputs(faces?: Face[]): ReviewVerdictInputs {
  return {
    facesById: new Map(
      (faces ?? [faceOf(1, 3), faceOf(2, 3)]).map((f) => [f.id, f])
    ),
    verdictMutate: async () => true,
    setInfo: () => {},
    setPending: () => {},
  };
}

describe("useReviewVerdicts — the identity chain (#222 F-H3)", () => {
  it("the callbacks keep identity across a rerender (gridHandlers stays put)", () => {
    const base = makeInputs();
    const { result, rerender } = renderHook(
      (p: ReviewVerdictInputs) => useReviewVerdicts(p),
      { initialProps: base }
    );
    const first = result.current;
    // an unrelated rerender with fresh props churns nothing
    rerender({ ...base });
    expect(result.current.doAccept).toBe(first.doAccept);
    expect(result.current.doReject).toBe(first.doReject);
  });

  it("the callbacks read the LIVE map but keep identity across a delta (#282 N1)", () => {
    // setInfo must be ONE function across rerenders (App's useState
    // setter is stable) — a fresh one here would churn doAccept on its
    // own, which is exactly what the test must not measure
    const info: string[] = [];
    const setInfo = (s: string | null) => info.push(s ?? "");
    const base = { ...makeInputs(), setInfo };
    const { result, rerender } = renderHook(
      (p: ReviewVerdictInputs) => useReviewVerdicts(p),
      { initialProps: base }
    );
    const first = result.current;
    // a verdict delta lands: a fresh facesById (map content changed)
    // — #282: the chain stays put (the map is read through the ref, so
    // gridHandlers keeps its identity and memo(FaceCard) skips every
    // untouched card) while the data read stays LIVE…
    const nextFaces = [faceOf(1, 3, "confirmed"), faceOf(2, 3, "rejected")];
    rerender({
      ...base,
      facesById: new Map(nextFaces.map((f) => [f.id, f])),
    });
    expect(result.current.doAccept).toBe(first.doAccept);
    expect(result.current.doReject).toBe(first.doReject);
    // …so a rejected-only scope after the delta still gets the inert
    // guidance (the fresh map, not the stale one)
    result.current.doAccept([2]);
    expect(info).toEqual(["assign a person to bring it back"]);
  });
});

describe("useReviewVerdicts — the verdict contracts", () => {
  it("a rejected-only accept scope is inert with guidance (#165/§4.35)", async () => {
    const base = makeInputs([faceOf(1, 3, "rejected")]);
    const infos: (string | null)[] = [];
    base.setInfo = (s) => infos.push(s);
    let mutated = 0;
    base.verdictMutate = async () => {
      mutated++;
      return true;
    };
    const { result } = renderHook(
      (p: ReviewVerdictInputs) => useReviewVerdicts(p),
      { initialProps: base }
    );
    const ok = await result.current.doAccept([1]);
    expect(ok).toBeUndefined();
    expect(infos).toEqual(["assign a person to bring it back"]);
    expect(mutated).toBe(0);
  });

  it("a mixed accept scope is NOT inert — it commits (the stale-map trap)", async () => {
    // one rejected + one provisional face: the every() guard must not
    // fire, the verdict runs
    const base = makeInputs([faceOf(1, 3, "rejected"), faceOf(2, 3)]);
    let args: [string, number[], Verdict, boolean | undefined] | null = null;
    base.verdictMutate = async (_fn, ids, to, clearSel) => {
      args = ["accept", ids, to, clearSel];
      return true;
    };
    const { result } = renderHook(
      (p: ReviewVerdictInputs) => useReviewVerdicts(p),
      { initialProps: base }
    );
    const ok = await result.current.doAccept([1, 2]);
    expect(ok).toBe(true);
    expect(args).toEqual(["accept", [1, 2], "confirmed", true]);
  });

  it("a reject drops the staged ops touching the rejected faces (#141/F2)", async () => {
    const base = makeInputs();
    let applied: Stage[] | null = null;
    base.setPending = (up) => {
      applied = up([
        { faceIds: [1], name: "X" },
        { faceIds: [2], desc: "y" },
      ]);
      return applied;
    };
    const { result } = renderHook(
      (p: ReviewVerdictInputs) => useReviewVerdicts(p),
      { initialProps: base }
    );
    await result.current.doReject([1]);
    expect(applied).toEqual([{ faceIds: [2], desc: "y" }]);
  });

  it("#388 (rule 57): a verdict never navigates — the mutate result passes through, nothing else moves", async () => {
    // the hook exposes no anchor-moving member any more (no
    // setPersonId/focusActed/markExhaust input); the only observable is
    // the verdictMutate pass-through — success and failure alike
    const base = makeInputs();
    let mutateCalls = 0;
    base.verdictMutate = async () => {
      mutateCalls++;
      return false; // a failed verdict — still no navigation anywhere
    };
    const { result } = renderHook(
      (p: ReviewVerdictInputs) => useReviewVerdicts(p),
      { initialProps: base }
    );
    expect(await result.current.doAccept([1])).toBe(false);
    expect(await result.current.doReject([2])).toBe(false);
    expect(mutateCalls).toBe(2);
    expect(Object.keys(result.current).sort()).toEqual(["doAccept", "doReject"]);
  });
});
