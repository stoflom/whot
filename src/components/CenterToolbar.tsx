// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the centre pane's toolbar subtree (the mode's ‹ n/m › stepper
// cluster + the person view's cluster-group seg). App stays the state
// owner — the props ARE the values and callbacks.
// The contract suite (C1–C74) pins the surface.
import type { Mode } from "../sections";
import type { ClusterGroup } from "../viewFilters";

interface Props {
  mode: Mode;
  /** Rolls: the selected branch's images (the ‹ n/m › denominator) */
  branchImageCount: number;
  /** Rolls: the open image's index in the branch list (-1 = off-list) */
  imgStepIdx: number;
  /** Person/Review: the tree's visible order (the stepper's range) */
  stepIds: number[];
  /** the anchored person's index in stepIds (-1 = not in it) */
  stepIdx: number;
  /** #431 Person view: the anchored person's section (cluster) count —
      the ‹ n/m › denominator; 0 outside the person view */
  clusterCount: number;
  /** #431 Person view: the stepper's current cluster position */
  clusterIdx: number;
  /** #431 Person view: step prev/next cluster (section) */
  stepCluster: (dir: 1 | -1) => void;
  /** Person view only: how faces form sections (§4.9) */
  clusterGroup: ClusterGroup;
  stepImage: (dir: 1 | -1) => void;
  stepPerson: (dir: 1 | -1) => void;
  setClusterGroup: (g: ClusterGroup) => void;
  /** (rule 54): present when the person view was opened from the
      right pane's context menu — the ← back button restores the saved
      view (App owns the one-deep state) */
  onBack?: () => void;
}

export default function CenterToolbar({
  mode,
  branchImageCount,
  imgStepIdx,
  stepIds,
  stepIdx,
  clusterCount,
  clusterIdx,
  stepCluster,
  clusterGroup,
  stepImage,
  stepPerson,
  setClusterGroup,
  onBack,
}: Props) {
  return (
    <div className="center-toolbar">
      <span className="toolbar-left">
        {/* (rule 54): the one-deep back — rendered only while the
            saved view is live (App clears it on any navigation away) */}
        {onBack && (
          <button
            className="ghost"
            onClick={onBack}
            title="Return to the view this person view was opened from"
          >
            ← back
          </button>
        )}
        {mode === "rolls" ? (
          <>
            <button
              className="ghost"
              onClick={() => stepImage(-1)}
              disabled={
                branchImageCount === 0 ||
                imgStepIdx === -1 ||
                imgStepIdx <= 0
              }
              title="previous image (←)"
            >
              ‹
            </button>
            <span className="nav-pos">
              {branchImageCount > 0
                ? `${imgStepIdx === -1 ? "–" : imgStepIdx + 1}/${branchImageCount}`
                : "–"}
            </span>
            <button
              className="ghost"
              onClick={() => stepImage(1)}
              disabled={
                branchImageCount === 0 ||
                imgStepIdx === -1 ||
                imgStepIdx >= branchImageCount - 1
              }
              title="next image (→)"
            >
              ›
            </button>
          </>
        ) : mode === "person" ? (
          // #431 — the person view steps the anchored person's CLUSTERS
          // (sections), not persons: the counter is the cluster position;
          // disabled at the ends (the existing stepper's clamping)
          <>
            <button
              className="ghost"
              onClick={() => stepCluster(-1)}
              disabled={clusterCount === 0 || clusterIdx <= 0}
              title="previous cluster (←)"
            >
              ‹
            </button>
            <span className="nav-pos">
              {clusterCount > 0 ? `${clusterIdx + 1}/${clusterCount}` : "–"}
            </span>
            <button
              className="ghost"
              onClick={() => stepCluster(1)}
              disabled={clusterCount === 0 || clusterIdx >= clusterCount - 1}
              title="next cluster (→)"
            >
              ›
            </button>
          </>
        ) : (
          // Review — ‹ › keep stepping persons (the tree's filtered order)
          <>
            <button
              className="ghost"
              onClick={() => stepPerson(-1)}
              disabled={stepIds.length === 0 || (stepIdx !== -1 && stepIdx <= 0)}
              title="previous person (←)"
            >
              ‹
            </button>
            <span className="nav-pos">
              {stepIds.length > 0
                ? `${stepIdx === -1 ? "–" : stepIdx + 1}/${stepIds.length}`
                : "–"}
            </span>
            <button
              className="ghost"
              onClick={() => stepPerson(1)}
              disabled={
                stepIds.length === 0 || (stepIdx !== -1 && stepIdx >= stepIds.length - 1)
              }
              title="next person (→)"
            >
              ›
            </button>
          </>
        )}
      </span>
      {/* the cluster-group seg hugs the right side of the
          person view — the Show filter is a global control and lives
          in the top bar (#158, v3.57); #163: person view ONLY —
          cluster_group shapes that view's sections alone (§4.9), so
          Review and Rolls must not show it; its title stays
          reference-free (§4.43) */}
      {mode === "person" && (
        <span className="toolbar-right">
          <span
            className="seg"
            title="Person view: how faces form sections — Similarity = similarity clusters over the whole face set (no description partition); Description = one section per description (threshold ignored); Status = one section per verdict (New / Accepted / Rejected)"
          >
            <button
              className={clusterGroup === "description" ? "active" : ""}
              onClick={() => setClusterGroup("description")}
            >
              Description
            </button>
            <button
              className={clusterGroup === "accuracy" ? "active" : ""}
              onClick={() => setClusterGroup("accuracy")}
            >
              Similarity
            </button>
            <button
              className={clusterGroup === "status" ? "active" : ""}
              onClick={() => setClusterGroup("status")}
            >
              Status
            </button>
          </span>
        </span>
      )}
    </div>
  );
}
