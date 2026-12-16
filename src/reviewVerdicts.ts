// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.44 (gui-design rule 44) — the review-verdict callbacks, as a hook
// module. The hook itself NEVER moves the anchor (no exhaust marks, no
// focus-follow — §4.41): in Review, App arms the drain advance around
// these callbacks (#459, §4.30) — a verdict that drains the anchor moves
// it to the next pending holder in tree order, but the move is App's
// resolve effect, never the hook's. The identity rule is preserved by construction:
// the callbacks read their render values through refs inside the hook
// (the pendingRef pattern), never through the render value, so the
// identity chain doAccept/doReject → faceMenu → gridHandlers stays
// stable across a tree select in Review — a verdict re-renders no
// untouched FaceCard (every behavioural correction is regression-tested
// in reviewVerdicts.test.tsx).

import { useCallback, useRef } from "react";
import * as api from "./api";
import type { Face } from "./api";
import type { Verdict } from "./verdictFlip";

/** everything the verdict callbacks read from App */
export interface ReviewVerdictInputs {
  facesById: Map<number, Face>;
  /** the App verdict runner (rule 45): optimistic flip + in-flight
      bookkeeping + the #219 delta/refresh, clearSel — true on success */
  verdictMutate: (
    fn: () => Promise<unknown>,
    ids: number[],
    to: Verdict,
    clearSel?: boolean
  ) => Promise<boolean>;
  setInfo: (info: string | null) => void;
}

export function useReviewVerdicts(inp: ReviewVerdictInputs) {
  const { verdictMutate, setInfo } = inp;
  // (N1): facesById is read through its own ref, so a verdict delta
  // (a fresh map) churns no identity either: doAccept/doReject stay put
  // and memo(FaceCard) skips every untouched card on every verdict.
  const facesByIdRef = useRef(inp.facesById);
  facesByIdRef.current = inp.facesById;

  const doAccept = useCallback(
    (ids: number[]) => {
      // §4.35: plain accept never un-rejects — a rejected-only scope
      // is inert with guidance (an assignment is the claim path; the
      // Edit dialog claims by staging a NAME, see commitPending)
      if (
        ids.length > 0 &&
        ids.every((id) => facesByIdRef.current.get(id)?.link_status === "rejected")
      ) {
        setInfo("assign a person to bring it back");
        return;
      }
      // (rule 57): no markExhaust, no focus-follow — the anchor is
      // the user's, not the verdict's
      return verdictMutate(() => api.acceptFaces(ids), ids, "confirmed", true);
    },
    [verdictMutate, setInfo]
  );
  const doReject = useCallback(
    (ids: number[]) => {
      // a rejection just flips the verdict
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
