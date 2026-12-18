// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.44 (gui-design rule 44) — the review-verdict callbacks, as a hook
// module. The hook itself NEVER moves the anchor (no exhaust marks, no
// focus-follow — §4.41): in Review, App arms the drain advance around
// these callbacks (#459, §4.30) — a verdict that drains the anchor moves
// it to the next pending holder in tree order, but the move is App's
// resolve effect, never the hook's. The identity rule is preserved by construction:
// the callbacks close over nothing but the verdict runner, so the
// identity chain doAccept/doReject → faceMenu → gridHandlers stays
// stable across a tree select in Review — a verdict re-renders no
// untouched FaceCard (every behavioural correction is regression-tested
// in reviewVerdicts.test.tsx).
//
// #480: the verdict semantics live in the backend + verdictFlip (accept
// confirms every face, rejected included — D2; reject flips only faces
// on a known, named person). The hook carries no rejected-only guard
// any more — the old "plain accept never un-rejects" inert branch is
// retired with D2.

import { useCallback } from "react";
import * as api from "./api";
import type { Verdict } from "./verdictFlip";

/** everything the verdict callbacks read from App */
export interface ReviewVerdictInputs {
  /** the App verdict runner (rule 45): optimistic flip + in-flight
      bookkeeping + the #219 delta/refresh, clearSel — true on success */
  verdictMutate: (
    fn: () => Promise<unknown>,
    ids: number[],
    to: Verdict,
    clearSel?: boolean
  ) => Promise<boolean>;
}

export function useReviewVerdicts(inp: ReviewVerdictInputs) {
  const { verdictMutate } = inp;

  const doAccept = useCallback(
    (ids: number[]) => {
      // #480 D2: plain accept confirms EVERY face, rejected included —
      // a bin face's ✓ confirms its link as-is ("these faces are this
      // unknown-to-me person"); no inert rejected-only guard any more
      // (an assignment is the claim route, §4.35)
      // (rule 57): no markExhaust, no focus-follow — the anchor is
      // the user's, not the verdict's
      return verdictMutate(() => api.acceptFaces(ids), ids, "confirmed", true);
    },
    [verdictMutate]
  );
  const doReject = useCallback(
    (ids: number[]) => {
      // a rejection just flips the verdict (verdictFlip mirrors the
      // backend's known-person guard — #480)
      return verdictMutate(
        () => api.rejectFaces(ids),
        ids,
        "rejected",
        true
      );
    },
    [verdictMutate]
  );
  return { doAccept, doReject };
}