// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// (F-H3) — the review-verdict hook keeps a stable callback identity
// across tree selects / verdict deltas in Review: the chain
// doAccept/doReject → faceMenu → gridHandlers must not churn per
// verdict, or memo(SectionView)/memo(FaceCard) re-render every mounted
// card. (gui-design rule 57): verdicts NEVER navigate — the hook has no
// anchor-moving input at all. renderHook keeps the hook instance
// across rerenders, so callback identity is observable here the way
// App's renders see it.
// #480: the hook carries no rejected-only guard any more — D2's plain
// accept confirms every face, rejected included (a bin face's ✓
// confirms its link as-is; an assignment is the claim route, §4.35),
// and the verdict semantics (known-person reject, accept-confirms)
// live in the backend + verdictFlip.
// Run: npm test (vitest run; jsdom pragma — React hook identities need a
// renderer).
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { useReviewVerdicts, type ReviewVerdictInputs } from "./reviewVerdicts";

/** App-equivalent inputs: only the verdict runner */
function makeInputs(): ReviewVerdictInputs {
  return {
    verdictMutate: async () => true,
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

  it("the callbacks close over nothing but the runner — identity is structural (#480)", () => {
    // with the rejected-only guard retired the hook reads no render
    // values at all: a fresh verdictMutate identity is the only thing
    // that can churn the callbacks, and App's runner is stable
    const base = makeInputs();
    const { result } = renderHook(
      (p: ReviewVerdictInputs) => useReviewVerdicts(p),
      { initialProps: base }
    );
    expect(Object.keys(result.current).sort()).toEqual(["doAccept", "doReject"]);
  });
});

describe("useReviewVerdicts — the verdict contracts", () => {
  it("#480 D2: a rejected-only scope is NOT inert — accept confirms it as-is", async () => {
    // the old #165 inert guard ("assign a person to bring it back") is
    // retired: ✓ on a bin face confirms its link as-is
    const base = makeInputs();
    let mutated = 0;
    base.verdictMutate = async (_fn, ids, to, clearSel) => {
      mutated++;
      expect(ids).toEqual([1]);
      expect(to).toBe("confirmed");
      expect(clearSel).toBe(true);
      return true;
    };
    const { result } = renderHook(
      (p: ReviewVerdictInputs) => useReviewVerdicts(p),
      { initialProps: base }
    );
    expect(await result.current.doAccept([1])).toBe(true);
    expect(mutated).toBe(1);
  });

  it("a reject is a plain verdict flip (v27.0/#396: no staged set to drop)", async () => {
    const base = makeInputs();
    const args: unknown[] = [];
    base.verdictMutate = async (...a: unknown[]) => {
      args.push(...a);
      return true;
    };
    const { result } = renderHook(
      (p: ReviewVerdictInputs) => useReviewVerdicts(p),
      { initialProps: base }
    );
    expect(await result.current.doReject([1])).toBe(true);
    expect(args[1]).toEqual([1]);
    expect(args[2]).toBe("rejected");
    expect(args[3]).toBe(true);
  });

  it("#388 (rule 57): a verdict never navigates — the mutate result passes through, nothing else moves", async () => {
    // the hook exposes no anchor-moving member (no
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