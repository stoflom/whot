// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.44 (gui-design rule 44) + round-2 session 4 (#222) — the
// review-verdict callbacks leave App as a hook module. gui-design v26.0
// (rule 57, #388): a verdict NEVER moves the anchor — the person-exhausted
// fall-through, the exhaust marks and the focus-follow (#189/§4.41) are
// retired; the right pane stays on the displayed person until the user
// selects another. The #98 identity rule is preserved by construction:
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
import { dropStagesForFaces, type Stage } from "./stage";

/** everything the verdict callbacks read from App */
export interface ReviewVerdictInputs {
  facesById: Map<number, Face>;
  /** the App verdict runner (#234/rule 45): optimistic flip + in-flight
      bookkeeping + the #219 delta/refresh, clearSel — true on success */
  verdictMutate: (
    fn: () => Promise<unknown>,
    ids: number[],
    to: Verdict,
    clearSel?: boolean
  ) => Promise<boolean>;
  setInfo: (info: string | null) => void;
  setPending: (update: (p: Stage[]) => Stage[]) => void;
}

export function useReviewVerdicts(inp: ReviewVerdictInputs) {
  const { verdictMutate, setInfo, setPending } = inp;
  // #282 (N1): facesById is read through its own ref, so a verdict delta
  // (a fresh map) churns no identity either: doAccept/doReject stay put
  // and memo(FaceCard) skips every untouched card on every verdict.
  const facesByIdRef = useRef(inp.facesById);
  facesByIdRef.current = inp.facesById;

  const doAccept = useCallback(
    (ids: number[]) => {
      // #165/§4.35: plain accept never un-rejects — a rejected-only scope
      // is inert with guidance (an assignment is the claim path; the
      // Edit dialog claims by staging a NAME, see commitPending)
      if (
        ids.length > 0 &&
        ids.every((id) => facesByIdRef.current.get(id)?.link_status === "rejected")
      ) {
        setInfo("assign a person to bring it back");
        return;
      }
      // #388 (rule 57): no markExhaust, no focus-follow — the anchor is
      // the user's, not the verdict's
      return verdictMutate(() => api.acceptFaces(ids), ids, "confirmed", true);
    },
    [verdictMutate, setInfo]
  );
  const doReject = useCallback(
    (ids: number[]) => {
      // #141 (F2): ops touching the newly-rejected faces are moot (the
      // commit skips rejected faces anyway) — drop them from the staged
      // set, however the rejection was committed (bar ✗, keyboard, card
      // ✗, Edit dialog — the dialog previously handled this itself and
      // the other paths never did)
      setPending((p) => dropStagesForFaces(p, ids));
      return verdictMutate(
        () => api.rejectFaces(ids),
        ids,
        "rejected",
        true
      );
    },
    [verdictMutate, setPending]
  );
  return { doAccept, doReject };
}
