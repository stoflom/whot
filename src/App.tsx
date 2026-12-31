// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type SetStateAction,
} from "react";
import * as api from "./api";
import type {
  Delta,
  Face,
  FaceCluster,
  ImageRow,
  ImportOptions,
  MatchAcc,
  Refcrop,
  Snapshot,
} from "./api";
// the dialog host subtree
import DialogHost from "./components/DialogHost";
// §4.44 round 2 stage 4: the guard/confirm dialog surfaces —
// the copy + button contracts as components, actions stay App-side
import { FatalError } from "./components/ErrorNotice";
import { FullImageBar } from "./components/FullImageBar";

import { personDataSig } from "./personSig";
import { useFaceDrag } from "./useFaceDrag";
import {
  followAfterEditMode,
  ownersForGroupOps,
  ownerAfterEdit,
  paneFollowAfterEdit,
  planEditCommit,
  planNoteOps,
  planStageOps,
  renameSurvivorId,
  reviewScope,
  routeAccept,
} from "./commit";
import {
  flipLinkStatus,
  restoreLinkStatus,
  type Verdict,
} from "./verdictFlip";
import {
  windowForScroll,
  windowForTarget,
  estimatePrefix,
  revealHoldAligned,
  revealHoldOutcome,
  revealHoldVisible,
  GRID_MOUNT_INITIAL,
  type GridWindow,
  type SectionHeights,
} from "./gridMount";
import {
  firstRealGroup,
  renameGroupFor as renameGroup,
  type GroupOp,
} from "./groupList";
import { acceptAdvancePlan, drainAdvanceArmed, drainLanding } from "./reviewFlow";
import { useAppKeys } from "./appKeys";
import {
  FACELESS_SHELL_HINT,
  NO_PENDING_HINT,
  personTreeMembers,
  STATUS_FILTER_EMPTY_HINT,
  type ClusterGroup,
  type FaceFilter,
} from "./viewFilters";
import { stepBase } from "./stepFlow";
import { groupPathOptions } from "./components/PathTypeahead";
import { descTagOptions } from "./descTags";
import { useScrollPlace } from "./scrollPlace";
import { scheduleTick, nudgeWindowPoll } from "./windowScheduler";
import {
  objectInsideSelection,
  prefillForFaces,
  type Prefill,
  type Stage,
  type StageScope,
} from "./stage";
import { type MenuGroup, type MenuState } from "./components/ContextMenu";
import DetailPane, { type PaneGuard } from "./components/DetailPane";
import PaneLeaveDialog from "./components/PaneLeaveDialog";
import { useOverlayCount } from "./overlays";
import FaceGrid, { type Section } from "./components/FaceGrid";
import FaceOverlay from "./components/FaceOverlay";
import PersonTree from "./components/PersonTree";
import { acceptedInScope, personRestoreFaceIds } from "./restore";
// (): the tree is built ONCE per treePersons change and shared
// with the pane; the step list walks the shared tree
import { buildTree, orderedVisiblePersonIdsFromTree } from "./treeIndex";
import { branchImagesOf, dirBranch } from "./rollsTree";
import RollsPane from "./components/RollsPane";
import RollsThumbs from "./components/RollsThumbs";
// the render subtrees — top bar, centre toolbar, bottom bar, the
// dialog cluster (props are the values/callbacks)
import TopBar from "./components/TopBar";
import CenterToolbar from "./components/CenterToolbar";
import ImportPane from "./components/ImportPane";
import FirstRun from "./components/FirstRun";
import RuleBar from "./components/RuleBar";
import EnvDialog from "./components/EnvDialog";
import {
  byFilename,
  clickImage,
  emptyImageSel,
  imageScope,
  imageStepTarget,
  type ImageSel,
} from "./imageSelect";
import { faceMenuGroups, imageAreaMenuGroups, rollBranchMenuGroups, thumbMenuGroups } from "./menus";
// §4.62 — the rematch eligibility predicate and toast wording are the
// pure, co-tested helpers (rematch.ts); App binds them to the command
import { isRematchEligible, rematchableFaceIds, rematchMessage } from "./rematch";
import { isKnownPersonName } from "./personNames";
// §4.44: the centre-pane section derivations are the
// pure, co-tested buildSections/sectionsForImageOf; App owns only the
// identities (see the rules there)
import {
  buildSections,
  reviewEntryNeedsNewFilter,
  reviewStepOrder,
  reviewSwitchNeeded,
  sectionsForImage as sectionsForImageOf,
  sectionsPersonKey,
} from "./sections";
// (gui-design rule 54): the right pane's Open-faces route —
// the pure liveness/staleness rules behind the centre toolbar's back
// button (returnView.ts, co-tested); App owns the one-deep state
import { returnViewLive, validateReturnView, type ReturnView } from "./returnView";
// §4.44 round 2: the detail derivations — pure/co-tested,
// App keeps only the useMemo bindings
import {
  facesOfImage,
  fullImageOpenFor,
  fullImageOpenForIds,
  imageRollStepFor,
  imageRowFor,
  stepIndexIn,
} from "./detailView";
// §4.44 stage 2: the pane layout rules + the click-pair
// guard — pure/co-tested, App owns only the wiring
import { usePaneSizes, clampRollCenterFor } from "./paneState";
import { useClickPairGuard } from "./clickPair";
// §4.44 + (F-H3): the review-verdict callbacks — the identity
// rule lives in the hook (person anchor read via refs), co-tested
import { useReviewVerdicts } from "./reviewVerdicts";
// §4.44 round 2 stage 2: the face-selection layer — the sel
// state + mirroring refs + the whole ref-driven handler family
import { useSelectionState } from "./useSelectionState";
// §4.44 round 2 stage 3: the backend sync layer — snapshot
// state + the delta transport + the focus probe
import { useSnapshotSync } from "./useSnapshotSync";
// (rule 50): session persistence — the synchronous seed + the
// restore/save effects (App keeps only setter bindings)
import {
  persistSessionPatch,
  useSessionInitial,
  useSessionPersistence,
} from "./useSessionState";
import type { ScoreFilter } from "./scoreFilter";
// §4.44 round 2 stage 5: the merge engine — triage + §4.28
// confirmation + the face-level path, co-tested
import { useMergeFlow } from "./useMergeFlow";

type Mode = "review" | "rolls" | "person";

/** a mutation's result is a `Delta` (apply locally) vs `void`
    (config-only / non-DB command → full refresh). */
function isDelta(x: unknown): x is Delta {
  return typeof x === "object" && x != null && "version" in x && "drifted" in x;
}

// (rule 45): the shared empty in-flight set — a stable identity so
// the grid's `inFlight` prop churns nothing while no verdict is pending
const INFLIGHT_EMPTY: Set<number> = new Set();
// #451: the flat film rolls (BOTH full-image surfaces) are not windowed —
// FaceGrid ignores the prefix, but the prop is required; a stable empty
// array keeps memo(FaceGrid) honest
const FLAT_NO_PREFIX: number[] = [];

export default function App() {
  // §4.44 round 2 stage 3: the backend sync layer — the snapshot
  // state, the delta transport, the version probe + focus
  // reload and the first-run routing (useSnapshotSync.ts,
  // co-tested). `mutate` below binds applyDeltas/refresh as the one IPC
  // seam the other modules bind to.
  const {
    snap,
    setSnap,
    snapRef,
    loadError,
    setLoadError,
    noDb,
    setNoDb,
    refresh,
    applyDeltas,
    onImported,
  } = useSnapshotSync();
  // (rule 50): the synchronous session seed (localStorage needs no
  // snapshot — the ids are reconciled by useSessionPersistence below)
  const sessionInitial = useSessionInitial();
  // #548: the last-used cluster score filter (rule 50, localStorage)
  const [scoreFilter, setScoreFilter] = useState<ScoreFilter>(
    () => sessionInitial.scoreFilter,
  );
  const handleScoreFilterChange = useCallback((filter: ScoreFilter) => {
    setScoreFilter(filter);
    persistSessionPatch({ scoreFilter: filter });
  }, []);
  const [mode, setMode] = useState<Mode>(() => sessionInitial.mode);
  const [personId, setPersonId] = useState<number | null>(() => sessionInitial.personId);
  // the WebKitGTK right-click/left-click synthetic pair guard
  // (the rule and its wiring live in clickPair.ts, §4.44 co-tested)
  useClickPairGuard();
  const [imageId, setImageId] = useState<number | null>(() => sessionInitial.imageId);
  // the Rolls path-filter root — session state so it survives tab
  // switches (RollsPane unmounts when the view changes); '/' = whole tree
  const [rollRoot, setRollRoot] = useState<string>(() => sessionInitial.rollRoot);
  // latest-value ref — the menu callback reads it without churning
  // its identity (the rule)
  const rollRootRef = useRef(rollRoot);
  rollRootRef.current = rollRoot;
  // (§4.39): the selected branch of the Rolls path hierarchy —
  // session state like the root (survives mode switches): absolute
  // path, defaults to the root itself, re-validated when the root
  // changes (a selection outside the new root falls back to it)
  const [rollBranch, setRollBranch] = useState<string>(() => sessionInitial.rollBranch);
  // the open branches of the Rolls path hierarchy — session
  // state like the root (RollsPane unmounts while a roll's grid is
  // open; returning must show the tree the way it was)
  const [rollOpenSet, setRollOpenSet] = useState<Set<string>>(
    () => new Set(sessionInitial.rollOpen)
  );
  const toggleRollBranch = useCallback((path: string) => {
    setRollOpenSet((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);
  // §4.39: the per-branch recursive-grid state — ABSOLUTE
  // paths, session state like the open-set; the selected branch's grid
  // lists every descendant image while ticked
  const [rollRecursive, setRollRecursive] = useState<Set<string>>(
    () => new Set(sessionInitial.rollRecursive)
  );
  const toggleRollRecursive = useCallback((path: string) => {
    setRollRecursive((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);
  // (§4.39): the right-pane thumbnail selection — the §4.23
  // anchor pattern over images; clears when the branch selection
  // changes (a different thumb set)
  const [imgSel, setImgSel] = useState<ImageSel>(emptyImageSel());
  useEffect(() => setImgSel(emptyImageSel()), [rollBranch]);
  const changeRollRoot = useCallback((p: string) => {
    setRollRoot(p);
    setRollBranch((prev) =>
      p === "/" || prev === p || prev.startsWith(`${p}/`) ? prev : p
    );
    setImgSel(emptyImageSel());
  }, []);
  // (§4.36): the import pane's directory — session state in the
  // DetailPane's right-pane slot (survives tab switches); null = closed.
  // the branch re-import routes pre-check Re-import, so
  // the pane state carries optional initial options alongside the dir
  const [importDir, setImportDir] = useState<string | null>(
    () => sessionInitial.importDir
  );
  const [importInitial, setImportInitial] = useState<
    Partial<Omit<ImportOptions, "rollDir">> | null
  >(null);
  // the import pane's visibility while it is MOUNTED — a
  // branch click hides it (the pane keeps its poll chain alive), the
  // reopen chip reveals it again. Never persisted — a boot restores the
  // pane OPEN (sessionInitial.importDir), the flag always starts false
  const [importPaneHidden, setImportPaneHidden] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<number[] | null>(null);
  // #494 (§4.60) — the hard-delete confirmation: the deleted-person
  // ids whose zombie purge is pending confirmation, plus the face
  // count the dialog states (#549; null = the count is unavailable)
  const [confirmHardDelete, setConfirmHardDelete] = useState<{ ids: number[]; faceCount: number | null } | null>(null);
  // #495 (§4.59): the single Restore confirmation — the scope and its
  // Accepted-face count pending the "must they also be restored?" ask
  const [confirmRestore, setConfirmRestore] = useState<{ ids: number[]; accepted: number } | null>(null);
  // #495: faces the last Restore could not restore for want of an
  // import-time link — the error dialog's count
  const [restoreError, setRestoreError] = useState<number | null>(null);
  // #449 (§4.63) — the Remove confirmation: the image ids whose hard
  // delete is pending confirmation (the counted dialog guards it)
  const [confirmRemoveImages, setConfirmRemoveImages] = useState<number[] | null>(null);
  // #478 (rule 40, §4.30) — the status filter the user clicked in
  // Review mode that would empty the grid, pending the switch offer
  const [reviewSwitchPrompt, setReviewSwitchPrompt] = useState<FaceFilter | null>(null);
  // §4.31 — hover is a ref: the pointer crossing cards must never
  // re-render the app. The highlight is synced imperatively
  // (data-sync-hover on card + overlay rect) by the mousemove/scroll
  // listener below. (The selection refs live in useSelectionState.)
  const hoverRef = useRef<number | null>(null);
  // (F-L4): the menu callbacks read the selections through these
  // refs so memo(RollsThumbs) is not re-rendered by a face/image
  // selection change via callback identity churn
  const imgSelRef = useRef<ImageSel>(emptyImageSel());
  imgSelRef.current = imgSel;
  // the full-image image-roll step, defined below (it needs
  // splitRow) but read by useAppKeys above — the house latest-value
  // ref pattern (the key listener reads it at event time)
  const stepSplitImageRef = useRef<(dir: 1 | -1) => void>(() => {});
  // sections handed to callbacks defined *before* them (the memoised
  // grid handlers) — same latest-value pattern as selRef/hoverRef
  const sectionsRef = useRef<Section[]>([]);
  const sectionsForImageRef = useRef<(imgId: number) => Section[]>(() => []);
  const [splitImageId, setSplitImageId] = useState<number | null>(
    () => sessionInitial.splitImageId
  );
  // (#564): the open-time anchor — the person in focus when the focus
  // split was OPENED (rule 37's close act). Recorded on the open
  // TRANSITION only, so the image-roll step (#486) and same-image
  // re-opens keep the original open-time anchor; every open path
  // batches its setPersonId with setSplitImageId, so the effect reads
  // the post-anchor personId in the same commit. `null` (Overview) is
  // a valid recorded value; `undefined` = no open recorded. In-memory
  // only (not session state), like the rule-54 return view.
  const splitOpenPersonRef = useRef<number | null | undefined>(undefined);
  const prevSplitImageIdRef = useRef<number | null>(null);
  useEffect(() => {
    if (splitImageId != null && prevSplitImageIdRef.current == null)
      splitOpenPersonRef.current = personId;
    prevSplitImageIdRef.current = splitImageId;
  }, [splitImageId, personId, splitOpenPersonRef, prevSplitImageIdRef]);
  // reopened (gui-design, §4.40): the pending review
  // re-anchor scroll — a tree select during Review re-anchors the
  // review, and the grid scrolls to that person's section through a
  // layout effect (deterministic, post-commit; rAF is frame-starved
  // in occluded/automated WebKit and must not gate user-visible work)
  const [reanchor, setReanchor] = useState<{ pid: number } | null>(null);
  // (gui-design rule 31,): the centre grid's bounded window —
  // the grid never mounts the full list; it mounts only the sections in
  // and just beyond the viewport (gridMount.ts). App-owned so the
  // geometry survives grid unmounts: the §4.40 restore then lands on a
  // window that covers the restored place. (): the window
  // covers every centre surface — review, person, image detail and the
  // focus film roll (the gui-mock harness scroll-reaches its subjects
  // the real way, so the in-view card contracts C12/C13 hold through
  // the windowing). The v1 session contract persists the window END
  // (mountLimit) — a restored scroll place mounts the window around its
  // anchor and clamps.
  const [win, setWin] = useState<GridWindow>(() => ({
    start: 0,
    end: sessionInitial.mountLimit ?? GRID_MOUNT_INITIAL,
  }));
  /** the window re-derivation — stable via a setState bail-out on
      no-change; called from the scroll handler, the reveal effects
      and the mode/place restore. #374: every window change is ACTIVITY —
      it nudges the shared poll into the fast cadence for the burst */
  const applyWindow = useCallback(
    (next: GridWindow) => {
      nudgeWindowPoll();
      setWin((prev) =>
        next.start === prev.start && next.end === prev.end ? prev : next
      );
    },
    []
  );
  // (gui-design rule 31): measured per-section heights — the
  // ResizeObserver in FaceGrid reports each mounted section's real
  // height; unmounted sections fall back to the estimate. Drives every
  // later mapping (spacer height, window anchor).
  const [sectionHeights, setSectionHeights] = useState<SectionHeights>({});
  const handleMeasure = useCallback((key: string, px: number) => {
    setSectionHeights((prev) => (prev[key] === px ? prev : { ...prev, [key]: px }));
  }, []);
  // (the prefix memo sits next to the sections declaration — it is
  // defined below the window state but derived from the sections)
  // the accept-&-next reveal target (§4.30) — grown into the
  // mounted prefix first, then scrolled into view by the layout effect
  // below (post-commit; replaces the frame-dependent double-rAF, which
  // could never reach an unmounted card)
  const [revealFace, setRevealFace] = useState<number | null>(null);
  // the pane's refcrop *Select in grid* — the same
  // grow-then-scroll reveal, but it WAITS while the face is absent (the
  // Show-filter switch refetches the grid a beat later)
  const [focusFace, setFocusFace] = useState<number | null>(null);
  // #428 — the rect-click reveal: a full-image rect click reveals the
  // clicked face's card in the film roll below. One state; the single
  // layout effect below serves BOTH full-image surfaces (the focus split
  // and the Rolls image detail carry the SAME flat strip — #451); only
  // one is ever open (the render branches on splitRow first).
  const [rectReveal, setRectReveal] = useState<number | null>(null);
  // #431 — the person view's cluster stepper: ‹ › (and ←/→) walk the
  // anchored person's CLUSTERS (sections), not persons. clusterIdx is the
  // stepper's position over the sections; clusterReveal arms the
  // grow-then-scroll to the stepped section (the layout effect below).
  const [clusterIdx, setClusterIdx] = useState(0);
  const [clusterReveal, setClusterReveal] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  // the centre shows the HIERARCHY (no image open, no focus split) —
  // the detail views need the full width again (§4.39)
  const rollsBrowse = mode === "rolls" && imageId == null && splitImageId == null;
  // §4.39 — the session pane widths and the Rolls browsing
  // centre width: the state + drag logic live in paneState.ts (§4.44
  // co-tested clamp rule); App keeps the named handles it always had
  const { paneSizes, setPaneSizes, rollCenterPx, setRollCenter, startDrag } =
    usePaneSizes(rollsBrowse, {
      left: sessionInitial.paneLeft,
      right: sessionInitial.paneRight,
    });
  // keyboard resize for the pane dividers (the mouse drag is
  // startDrag; the arrows step the SAME size the drag clamps to). The
  // divider owns its keys (data-owns-keys) so the global arrow-step
  // guard above bails while it is focused.
  const dividerKey = (
    e: React.KeyboardEvent,
    edge: "left" | "right"
  ) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    e.stopPropagation();
    const right = e.key === "ArrowRight";
    if (edge === "left") {
      setPaneSizes((s) => ({ ...s, left: Math.min(Math.max(s.left + (right ? 20 : -20), 160), 480) }));
      return;
    }
    if (rollsBrowse) {
      // §4.39: while browsing the centre|right divider drives the
      // centre width, not the right pane
      setRollCenter((rc) =>
        clampRollCenterFor((rc ?? paneSizes.left) + (right ? -20 : 20), window.innerWidth, paneSizes.left)
      );
      return;
    }
    setPaneSizes((s) => ({ ...s, right: Math.min(Math.max(s.right + (right ? -20 : 20), 200), 560) }));
  };
  const [clusters, setClusters] = useState<FaceCluster[] | null>(null);
  // §4.9 (#454): the within-section accuracy ordering for the
  // Description and Status groupings — face → similarity to the
  // primary (rejected included); null while the IPC is in flight
  // or outside the person view
  const [faceSims, setFaceSims] = useState<Map<number, number> | null>(null);
  const [refcrops, setRefcrops] = useState<Refcrop[]>([]);
  // (§4.17): most recently selected card — Ctrl-G's fallback target
  // when nothing is hovered — lives in useSelectionState now (lastSelRef)
  // (the merge engine state lives in useMergeFlow, §4.44 round 2)
  // (rule 34) + face drag & drop — the machine is the
  // co-tested `useFaceDrag` hook (below): the payload + drop-target
  // state, the refs that mirror them, and the five grid handlers. A
  // drag must not churn the grid memo while it is in flight, so the
  // handlers read the live values through refs (the identity rule).
  // a face drag dropped on a person row — face-level merge
  // confirmation (the §4.28 person-level dialog moves whole persons)
  // (§4.18): the face menu's 'Add group…' — the dialog over every
  // DISTINCT person of the scope (the tree owns its own instance for
  // person rows)
  const [faceAddGroup, setFaceAddGroup] = useState<{ ids: number[] } | null>(null);
  // (rule 51): the annotated-image export — the dialog targets
  // the invoked image's row (its faces are the §4.10 visible pass,
  // computed beside the dialog's render)
  const [exportImage, setExportImage] = useState<ImageRow | null>(null);
  // (§4.24): grid editing lives in one dialog; the dialog commits
  // DIRECTLY to the DB
  const [edit, setEdit] = useState<{
    defaultScope: StageScope;
    card: number[];
    group: number[];
    prefills: Record<StageScope, Prefill>;
  } | null>(null);

  const [error, setError] = useState<string | null>(null);
  // (§4.24): the accept-but-stay-open rebase — {Enter} in an edit
  // dialog field commits and KEEPS the dialog open; the tick signals
  // the effect below to re-base the dialog's prefills on the committed
  // state once the commit's deltas have rendered (the refs are fresh
  // by the time effects run). The Accept button closes the dialog, so
  // the rebase is a no-op there (edit is null)
  const [rebaseTick, setRebaseTick] = useState(0);
  // (§4.26): guidance/info — expected no-ops, quiet toast, no Copy,
  // auto-goes-away on the next user action (any click or keystroke)
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // #521: mutate is the one IPC seam for non-idempotent commands
  // (rotate/flip read-modify-write) — a second activation while one
  // is in flight is ignored, not applied twice. `busy` alone is
  // display-only (setState is async, so it cannot guard re-entry).
  const mutatingRef = useRef(false);
  // the tree's text filter (declared early — stepIds needs it)
  const [filter, setFilter] = useState<string>(() => sessionInitial.treeFilter);
  // (rule 50): the tree's collapsed set — lifted out of PersonTree so
  // it persists across restarts. The toggle is identity-stable (a plain
  // setter wrapper) so memo(PersonTree) is not churned by a toggle.
  const [treeCollapsed, setTreeCollapsed] = useState<Set<string>>(
    () => new Set(sessionInitial.treeCollapsed)
  );
  const toggleTreeCollapsed = useCallback(
    (updater: SetStateAction<Set<string>>) => setTreeCollapsed(updater),
    []
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  // (rule 52) — the environment dialog: the settings popover's
  // entry and the first-run screen's entry both open the SAME dialog
  const [envOpen, setEnvOpen] = useState(false);
  // the ? help screen (top-bar ghost button beside ⚙)
  const [helpOpen, setHelpOpen] = useState(false);
  // (rule 55) — the About screen (top-bar button: ABOUT.txt + version)
  const [aboutOpen, setAboutOpen] = useState(false);

  // the info toast survives the action that raised it and clears on
  // the NEXT user action — capture phase, so it beats any child handler
  useEffect(() => {
    if (info == null) return;
    const clear = () => setInfo(null);
    window.addEventListener("pointerdown", clear, { capture: true });
    window.addEventListener("keydown", clear, { capture: true });
    return () => {
      window.removeEventListener("pointerdown", clear, { capture: true });
      window.removeEventListener("keydown", clear, { capture: true });
    };
  }, [info]);

  // (N1): the id maps key on the ARRAYS, not the whole snapshot — a
  // person-only delta (group/note/name) rebuilds neither, so the handler
  // chain that reads them through refs (below) keeps its identity and
  // memo(FaceCard) skips untouched cards on those mutations too
  const facesById = useMemo(
    () => new Map((snap?.faces ?? []).map((f) => [f.id, f])),
    [snap?.faces]
  );
  const personsById = useMemo(
    () => new Map((snap?.persons ?? []).map((p) => [p.id, p])),
    [snap?.persons]
  );
  // (N1): the identity rule — handlers that only READ the id
  // maps do so through this ref (the pendingRef pattern), so their
  // identities never churn with a delta and memo(FaceCard) skips every
  // untouched card on a verdict.
  const facesByIdRef = useRef(facesById);
  facesByIdRef.current = facesById;

  // ------------------------------------------------------------ selection

  // (§4.15): the split follows the selection — it closes itself when
  // the selection moves to a different image and stays open while the new
  // selection is on the image it already shows; manual opens always win
  const closeSplitForFaces = useCallback(
    (ids: number[]) => {
      if (splitImageId == null) return;
      if (!ids.some((id) => facesByIdRef.current.get(id)?.image_id === splitImageId))
        setSplitImageId(null);
    },
    [splitImageId]
  );

  // §4.37 — a crop click in the focus split follows the same
  // plain-anchor rule as the overlay rects: the right pane moves
  // to the clicked face's person; a NULL person_id leaves it as it was
  const followCrop = useCallback(
    (id: number) => {
      if (splitImageId == null) return;
      const f = facesByIdRef.current.get(id);
      if (f && f.person_id != null) setPersonId(f.person_id);
    },
    [splitImageId]
  );

  // §4.44 round 2 stage 2: the face-selection layer — the sel
  // state + its mirroring refs and the whole ref-driven handler family
  // (useSelectionState.ts, co-tested). Identity per a selection
  // change churns no callback identity; the injected view-context
  // reactions keep the churn they always had. `imgSel` (the §4.23
  // right-pane thumb selection) stays App-owned above — its branch
  // reset lives in the root/branch state block.
  const {
    sel,
    setSel,
    selRef,
    lastSelRef,
    changeSel,
    toggle,
    toggleMany,
    actionScope,
    selectOnly,
    rangeSelect,
    rectSelect,
    selPersons,
    setSelPersons,
  } = useSelectionState({
    closeSplitForFaces,
    followCrop,
    setPersonId,
    facesByIdRef,
    sectionsRef,
    sectionsForImageRef,
    splitImageId,
  });
  // #436 — a rect click in a full-image view follows the face-card grid's
  // selection semantics (§4.17): the modifier dispatch lives in the hook's
  // `rectSelect` (plain focuses + anchors §4.37, Ctrl/Cmd toggles, Shift
  // ranges); every click also arms the reveal of the face's card in the
  // grid pane below (#428)
  const rectClick = useCallback(
    (id: number, e?: ReactMouseEvent) => {
      rectSelect(id, e);
      setRectReveal(id);
    },
    [rectSelect],
  );
  const selectedPerson = personId != null ? personsById.get(personId) ?? null : null;
  // (§4.10, #471): the status filter — it decides which persons the
  // left pane's tree lists (personTreeMembers) AND which cards the
  // centre grid renders (buildSections/reviewStepOrder); no rectangle,
  // thumbnail strip or the selection is ever filtered by it
  const faceFilter = (snap?.settings.face_filter ?? "all") as FaceFilter;
  // (rule 50): the persistence — the ONE restore effect (ids
  // validated against the snapshot; the boot-guard key pre-seeded)
  // and the throttled save of the whole persisted set. Setters only —
  // no callback churn.
  useSessionPersistence({
    snapRef,
    mode,
    personId,
    imageId,
    splitImageId,
    rollRoot,
    rollBranch,
    rollOpen: rollOpenSet,
    rollRecursive,
    importDir,
    treeFilter: filter,
    treeCollapsed,
    mountLimit: win.end,
    paneLeft: paneSizes.left,
    paneRight: paneSizes.right,
    setPersonId,
    setImageId,
    setSplitImageId,
  });
  const clusterGroup = snap?.settings.cluster_group ?? "description";
  const clusterThreshold = snap?.settings.cluster_threshold ?? 0.4;
  // → (§4.10); scoped tree-local by
  // the status filter decides the tree's person presence — All means
  // every face, including rejected: persons holding ≥ 1 face (any
  // status) stay (plus the faceless shells), the reject-bin
  // persons `RejectedN` list under All while they hold faces
  // (§4.35); New/Accepted/Rejected list only persons holding ≥ 1
  // face of that status; the listed badges stay raw totals ('s
  // badge rule — unchanged, only presence moved). (rule 10, #471): the
  // SAME predicate prunes the centre grid's cards (buildSections) —
  // nothing else is touched: the anchored person survives the pruning
  // (rule 57), no selection member is ever dropped by a switch and the
  // derived Deleted seat stays visible under every filter
  const treePersons = useMemo(
    () => (snap ? personTreeMembers(snap.persons, snap.faces, faceFilter) : []),
    [snap, faceFilter],
  );
  // the selection survives its person dropping out of the tree —
  // the detail pane keeps working off the unfiltered snapshot (
  // the person view shows ALL of their faces whatever the tree filter)
  const displayPerson = useMemo(
    () => (personId != null ? personsById.get(personId) ?? null : null),
    [personsById, personId]
  );
  // person id -> primary face's stored crop transform (tree
  // avatars — #452: rotation and flip ride together)
  const primaryRot = useMemo(() => {
    const m = new Map<number, { rotation: number; inversion: string }>();
    if (!snap) return m;
    const rot = new Map(
      snap.faces.map((f) => [f.id, { rotation: f.rotation, inversion: f.inversion }]),
    );
    for (const p of snap.persons)
      if (p.primary_face_id != null)
        m.set(p.id, rot.get(p.primary_face_id) ?? { rotation: 0, inversion: "none" });
    return m;
  }, [snap]);
  // the review step list: the persons in the tree's current
  // (filtered) display order; declared early — the exhaust check and
  // doAccept/doReject need the index before their point of use.
  // (): the tree is built once per treePersons change (shared
  // with the pane) and the step walk runs over it; the filter is
  // deferred so a keystroke does not re-walk synchronously (the pane
  // defers its own copy the same way)
  const tree = useMemo(() => buildTree(treePersons), [treePersons]);
  const deferredStepFilter = useDeferredValue(filter);
  const stepIds = useMemo(
    () => orderedVisiblePersonIdsFromTree(tree, treePersons, deferredStepFilter),
    [tree, treePersons, deferredStepFilter]
  );
  // #447 — the Review step list: the tree's visible order PRUNED to the
  // persons that hold pending faces. Review sections exist only for those
  // (§4.30, and `pendingPersonIds` is the ONE predicate buildSections'
  // review branch reads), so the counter describes what ‹ › can actually
  // reach and every step lands on a real face set. A collapsed branch stays
  // in the list — it is visible in principle — and the tree unrolls it when
  // a step lands inside (#448). #471 (§4.10): the status filter runs on
  // the pending set too — under Accepted/Rejected the list is empty and
  // the Review grid is empty with it, so the counter and the grid never
  // disagree.
  // keyed on the FACES array, not the snapshot object (the (N1) rule): a
  // person-only delta must not re-prune the step list
  const reviewFaces = snap?.faces;
  const reviewStepIds = useMemo(
    () => (reviewFaces == null ? stepIds : reviewStepOrder(stepIds, reviewFaces, faceFilter)),
    [reviewFaces, stepIds, faceFilter]
  );
  // #464 — the grid's section order: the tree's display order over
  // EVERY person (unpruned). buildSections' review branch orders its
  // sections by it, so the next grid cluster is always the next pending
  // person in the tree. Built over snap.persons, NOT treePersons: a
  // status-filtered person out of the tree keeps its canonical place
  // instead of falling to the end — every filter (name/status) only
  // prunes rows, never re-orders them, so the relative order still
  // matches whatever the tree shows.
  const gridTreeOrder = useMemo(
    () =>
      snap
        ? orderedVisiblePersonIdsFromTree(buildTree(snap.persons), snap.persons, "")
        : [],
    [snap],
  );
  // the list ‹ › / ← → walks in the CURRENT mode: Review walks the pending
  // holders in tree order (#447); every other mode walks the tree order
  // (the person view's arrows step clusters, Rolls steps images — the list
  // is only the tree's range there)
  const stepList = mode === "review" ? reviewStepIds : stepIds;
  // the step index of the anchor — one O(n) scan per
  // [stepList, personId] change, not per render
  const stepIdx = useMemo(
    () => (personId != null ? stepList.indexOf(personId) : -1),
    [stepList, personId]
  );

  // one person-data signature per snapshot — the cluster and
  // refcrop effects below key on IT instead of the snapshot identity, so
  // a verdict on an unrelated person (or any unrelated mutation) no
  // longer re-fetches the anchored person's refcrop images or recomputes
  // their clusters. `refcropEpoch` covers what the snapshot cannot see:
  // pin changes (add/remove_refcrop write person_refcrops only).
  const [refcropEpoch, setRefcropEpoch] = useState(0);
  const personSig = useMemo(
    () => personDataSig(displayPerson, snap?.faces ?? [], snap?.settings ?? null),
    [displayPerson, snap]
  );

  // #457: the reference-set clusters for the WHOLE person view —
  // they feed only the cards' match accuracy row (the IPC is a linear
  // pass, uncached); the sections group by description/verdict (§4.9)
  useEffect(() => {
    let live = true;                  // the fetch dies with the deps
    if (mode === "person" && personId != null && personSig) {
      api
        .personFaceClusters(personId, clusterThreshold)
        .then((groups) => {
          if (live) setClusters(groups);   // stale fetches never land
        })
        .catch((e) => {
          if (live) setError(String(e));
        });
    } else {
      setClusters(null);
    }
    return () => {      // a person switch / view change revokes any
      live = false;     // in-flight fetch — person A's clusters can never
    };                  // render in person B's view
  }, [mode, personId, personSig, clusterThreshold]);

  // §4.9 (#457): face → match accuracy (best + mean against the
  // winning reference set) for the cards' accuracy row — person view
  // only; a stable identity while `clusters` is unchanged, so
  // memo(FaceCard) holds across unrelated re-renders
  const matchAcc = useMemo(() => {
    if (mode !== "person" || clusters == null) return null;
    const m = new Map<number, MatchAcc>();
    for (const cl of clusters)
      for (const f of cl.faces) m.set(f.face_id, { sim: f.sim, mean: f.mean });
    return m;
  }, [mode, clusters]);

  // §4.9 (#454): the within-section accuracy ordering — every
  // face's similarity to the primary (rejected included), for both
  // Description and Status (#544). Keyed on the same person-data
  // signature as the cluster fetch.
  useEffect(() => {
    let live = true;                  // the fetch dies with the deps
    if (mode === "person" && personId != null && personSig) {
      api
        .faceSimilarities(personId)
        .then((rows) => {
          if (live) setFaceSims(new Map(rows.map((r) => [r.face_id, r.sim])));
        })
        .catch((e) => {
          if (live) setError(String(e));
        });
    } else {
      setFaceSims(null);
    }
    return () => {      // a person switch / view change revokes any
      live = false;     // in-flight fetch — person A's similarities can
    };                  // never render in person B's view
  }, [mode, personId, personSig]);

  // refcrops for the detail pane. keyed on the person-data
  // signature + the pin epoch (pin changes are invisible to the
  // snapshot, so doRefcrop/paneRemoveRefcrop bump the epoch)
  useEffect(() => {
    let live = true;                  // the fetch dies with the deps
    if (personId == null || !personSig) {
      setRefcrops([]);
      return;
    }
    api
      .getRefcrops(personId)
      .then((crops) => {
        if (live) setRefcrops(crops); // stale fetches never land
      })
      .catch((e) => {
        // errors surface like every other fetch — an emptied strip
        // that pretends "no refcrops" hides a broken fetch
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [personId, personSig, refcropEpoch]);

  // Esc closes the double-click image split
  // which overlays are open is ONE registry count, not a list of
  // states — the ladder state list has drifted before (face-merge, tree
  // menus, group dialog were invisible to it)
  // the Esc stack + the global keydown dispatcher live in the
  // useAppKeys hook (src/appKeys.ts) — they run below, where every
  // input they take is in scope
  const overlayCount = useOverlayCount();

  // resolves to whether the operation AND the refresh succeeded —
  // callers may act only on success (errors are still surfaced as the
  // error toast, never thrown)
  // a mutating command returns a `Delta` — apply it locally
  // instead of a full re-fetch (a `void` result, e.g. set_settings, and
  // a drifted delta fall back to the full refresh).
  // runMutation is mutate's engine: it returns the applied
  // deltas too, so a caller that must learn WHO a write created
  // (the rename survivor, #547) can read the commit delta instead
  // of guessing from pre-commit state. `mutate` keeps the plain
  // boolean contract every other caller uses.
  const runMutation = useCallback(
    async (fn: () => Promise<unknown>, clearSel = false): Promise<{ ok: boolean; deltas: Delta[] }> => {
      if (mutatingRef.current) return { ok: false, deltas: [] };  // #521: already in flight
      mutatingRef.current = true;
      setBusy(true);
      setError(null);
      try {
        const result = await fn();
        const deltas = (Array.isArray(result) ? result : [result]).filter(isDelta);
        if (deltas.length > 0) {
          // in plan order against the live stamp — a drifted or
          // base-stale delta (external write before/mid-command) falls
          // back to one full refresh, the rest of the plan with it
          await applyDeltas(deltas);
        } else {
          await refresh(); // non-delta command (settings) / void result
        }
        if (clearSel) setSel(new Set());
        return { ok: true, deltas };
      } catch (e) {
        setError(String(e));
        return { ok: false, deltas: [] };
      } finally {
        mutatingRef.current = false;
        setBusy(false);
      }
    },
    // setSel is a stable useState setter
    [refresh, applyDeltas, setSel]
  );
  const mutate = useCallback(
    async (fn: () => Promise<unknown>, clearSel = false): Promise<boolean> =>
      (await runMutation(fn, clearSel)).ok,
    [runMutation]
  );

  // rotations are server state — command, then refresh
  const rotateImg = useCallback(
    (imageId: number, delta: number) => mutate(() => api.rotateImage(imageId, delta)),
    [mutate]
  );
  // (§4.39): rotate a whole thumbnail scope — one batched command
  //, one refresh
  const rotateImages = useCallback(
    (ids: number[], delta: number) => mutate(() => api.rotateImages(ids, delta)),
    [mutate]
  );
  // #452 (§4.32): the stored display flip — the axis bit toggles
  // server-side (lr then tb yields both); command, then refresh
  const flipImg = useCallback(
    (imageId: number, axis: "lr" | "tb") => mutate(() => api.flipImage(imageId, axis)),
    [mutate]
  );
  // the batch twin over a thumbnail scope — one command, one refresh
  const flipImages = useCallback(
    (ids: number[], axis: "lr" | "tb") => mutate(() => api.flipImages(ids, axis)),
    [mutate]
  );
  const rotateFace = useCallback(
    (faceId: number, delta: number) => mutate(() => api.rotateFace(faceId, delta)),
    [mutate]
  );

  // (#485): the pane's pending-delta handle — DetailPane registers it
  // here, and the pane-closing navigations prompt through it.
  const paneGuardRef = useRef<PaneGuard | null>(null);
  // the deferred navigation the pane-leave dialog's Update/Discard runs;
  // Cancel (stay) keeps the pane
  const [paneLeave, setPaneLeave] = useState<{ action: () => void } | null>(null);

  // (#485): the landed guard. A context change just runs — the edits are
  // in the DB — UNLESS the action closes the person pane while it holds a
  // pending delta (the pending name/note, the staged group ops, the group
  // list's un-staged add/edit drafts): the navigation is then deferred
  // behind an update/discard/stay dialog instead of silently dropping the
  // draft. `closesPane` is the caller's hint — actions that keep the pane
  // open (full-image open/close/step) omit it and run direct.
  // (`changeSel` itself is useSelectionState's.)
  const confirmContext = useCallback(
    (action: () => void, closesPane = false) => {
      if (closesPane && paneGuardRef.current?.hasDelta()) {
        setPaneLeave({ action });
        return;
      }
      action();
    },
    []
  );

  // (#485): the pane-leave dialog actions. Update commits the pane's
  // pending changes then runs the deferred navigation; Discard runs it
  // dropping the drafts; Cancel (stay) keeps the pane. A failed commit
  // stays in the pane (the error toast already exists) — never navigate.
  const paneLeaveUpdate = useCallback(async () => {
    const deferred = paneLeave;
    setPaneLeave(null);
    if (!deferred) return;
    const guard = paneGuardRef.current;
    if (guard && !(await guard.commit())) return;
    deferred.action();
  }, [paneLeave]);
  const paneLeaveDiscard = useCallback(() => {
    const deferred = paneLeave;
    setPaneLeave(null);
    deferred?.action();
  }, [paneLeave]);
  const paneLeaveCancel = useCallback(() => setPaneLeave(null), []);

  // ------------------------------------------------------------ mutations

  // returns the applied commit delta (#547): the rename survivor
  // is resolved from it (renameSurvivorId), never guessed pre-commit
  const doAssign = useCallback(
    async (ids: number[], name: string, group: string): Promise<Delta | null> => {
      const r = await runMutation(() => api.assignPerson(ids, name, group), true);
      return r.ok ? r.deltas[0] ?? null : null;
    },
    [runMutation]
  );
  // (§4.18 semantics): ADD a membership — from='' deletes
  // nothing, INSERT OR IGNORE files them, every current group is kept —
  // shared by the tree's person rows and the face menu's entry
  const addPersonsToGroup = useCallback(
    (ids: number[], path: string) =>
      void mutate(() => api.movePersonsBetweenGroups(ids, "", path)),
    [mutate]
  );
  // (rule 45) — optimistic verdicts: the flip and the in-flight
  // bookkeeping live in one stable callback, so the identity
  // chain doAccept/doReject → faceMenu → gridHandlers stays put. Every
  // render-value it needs is read via a latest-value ref (the
  // pendingRef pattern). (#459): verdicts never navigate on their own —
  // in Review the drain advance (App-side, armed around the verdict
  // wrappers below) moves the anchor when a verdict drains it.
  const [inFlight, setInFlight] = useState<Set<number>>(INFLIGHT_EMPTY);
  const inFlightRef = useRef(inFlight);
  inFlightRef.current = inFlight;
  // (snapRef is useSnapshotSync's mirror)
  const modeRef = useRef(mode);
  modeRef.current = mode;
  // (#559, rule 40, §4.30): the ONE mode-switch route — every setMode
  // call (top-bar tabs, the return-view restore, useMergeFlow and
  // DialogHost's switch) goes through here. Entering Review from
  // another mode sets the status filter to New, persisted like any
  // other filter change; the initial session restore is a useState
  // initializer, not a switch, and re-clicking Review while already
  // in Review leaves the filter alone. Leaving Review never forces
  // the filter back.
  const switchMode = useCallback((next: Mode) => {
    setMode(next);
    if (snap && reviewEntryNeedsNewFilter(modeRef.current, next, snap.settings.face_filter)) {
      void mutate(() => api.setSettings({ ...snap.settings, face_filter: "provisional" }));
    }
  }, [snap, mutate]);
  // #459 (§4.30 drain advance): the armed drain check. A mutating act
  // that can drain the anchor (a verdict, a discard, a person remove)
  // arms it BEFORE the act — the anchor's id, the pre-act step list and
  // the pre-act snapshot are captured; the resolve effect below lands on
  // the COMMITTED snapshot and moves the anchor to the next pending
  // holder in tree order when it left the list. Armed only for a
  // review-mode anchor that HOLDS a step — an intentional re-anchor onto
  // a person without a review section never arms, and a partial act
  // disarms without moving. The arm values are read through refs (the
  // identity rule), so the arming callback's identity never churns.
  const personIdRef = useRef(personId);
  personIdRef.current = personId;
  const reviewStepIdsRef = useRef(reviewStepIds);
  reviewStepIdsRef.current = reviewStepIds;
  const [drainArm, setDrainArm] = useState<{
    anchorId: number;
    oldList: number[];
    snapAtArm: Snapshot | null;
    // #460 — a rename's survivor (the renamed-in-place person, or the
    // merge target when the name was taken); verdict paths pass null
    survivorId: number | null;
  } | null>(null);
  // anchorId defaults to the current anchor; a rename passes the acted
  // person explicitly (the pane's person) and its survivor (#460)
  const armDrainAdvance = useCallback((anchorId?: number | null, survivorId?: number | null) => {
    if (!drainAdvanceArmed(modeRef.current)) return; // #532: Review only
    const pid = anchorId ?? personIdRef.current;
    if (pid == null) return;
    const list = reviewStepIdsRef.current;
    if (!list.includes(pid)) return;
    setDrainArm({ anchorId: pid, oldList: list, snapAtArm: snapRef.current, survivorId: survivorId ?? null });
    // snapRef is a stable ref object — listing it keeps the lint rule
    // quiet without churning the callback's identity
  }, [snapRef]);
  // (rule 54): the one-deep "return to" view — saved when the
  // person view opens from the right pane's context menu; the centre
  // toolbar's ← back restores it. In-memory only (not session state),
  // and the liveness effect below clears it on any navigation away.
  const [returnView, setReturnView] = useState<ReturnView | null>(null);
  const returnViewRef = useRef(returnView);
  returnViewRef.current = returnView;
  // identity rule — the entry callback below reads the view state
  // at event time through refs, so its identity stays stable
  // (memo(DetailPane))
  const imageIdRef = useRef(imageId);
  imageIdRef.current = imageId;
  const splitImageIdRef = useRef(splitImageId);
  splitImageIdRef.current = splitImageId;
  // (rule 54): the return view lives only while the centre still
  // shows exactly the view it was saved for (returnViewLive) — any
  // navigation away (tree select, stepping, an image or full-image
  // open, a tab switch) replaces it; the back button never resurrects
  // a stale place
  useEffect(() => {
    if (returnView == null) return;
    if (!returnViewLive(returnView, { mode, imageId, splitImageId, personId })) {
      setReturnView(null);
    }
  }, [mode, imageId, splitImageId, personId, returnView]);
  const personsByIdRef = useRef(personsById);
  personsByIdRef.current = personsById;
  const verdictMutate = useCallback(
    (
      fn: () => Promise<unknown>,
      ids: number[],
      to: Verdict,
      clearSel = false
    ): Promise<boolean> => {
      const s = snapRef.current;
      let prior: Map<number, Face> | null = null;
      if (s) {
        const r = flipLinkStatus(s, ids, to);
        if (r.next !== s) {
          prior = r.prior;
          setSnap(r.next); // the cards respond BEFORE the IPC begins
        }
      }
      const flight = new Set(inFlightRef.current);
      for (const id of ids) flight.add(id);
      inFlightRef.current = flight;
      setInFlight(flight);
      return mutate(fn, clearSel).then((ok) => {
        if (inFlightRef.current.size > 0) {
          const rest = new Set(inFlightRef.current);
          for (const id of ids) rest.delete(id);
          inFlightRef.current = rest.size > 0 ? rest : INFLIGHT_EMPTY;
          setInFlight(inFlightRef.current);
        }
        if (!ok) {
          // guarded rollback — restores only the faces this
          // verdict flipped that no authoritative delta has since
          // touched
          if (prior && prior.size > 0)
            setSnap((cur) => (cur ? restoreLinkStatus(cur, prior, to) : cur));
        }
        return ok;
      });
    },
    // setSnap/setInFlight are stable setters; snapRef a stable mirror ref
    [mutate, setInFlight, setSnap, snapRef]
  );
  // §4.44 + (F-H3): the verdict callbacks live in reviewVerdicts.ts
  // (hook module, co-tested) — the identity rule is preserved there:
  // facesById is read via a ref, so doAccept/doReject → faceMenu →
  // gridHandlers stay identity-stable across a tree select and
  // memo(FaceCard) skips untouched cards on every verdict
  const { doAccept: verdictAccept, doReject: verdictReject } =
    useReviewVerdicts({
      verdictMutate,
    });
  // #539: whether a full image is open, at event time (the render-time
  // fullImageOpen reads the rows; handlers gate through the id refs).
  // While one is open the person anchor follows the acted face, in
  // Review and Rolls — Person mode stays strict (#532), and the
  // drain-advance (Review's context advance) does not arm for
  // face-card actions, and closing the image does not retroactively
  // advance. Pane/tree rename-merge is a person action and keeps
  // arming.
  const isFullImageOpen = useCallback(
    () =>
      fullImageOpenForIds(
        splitImageIdRef.current,
        modeRef.current,
        imageIdRef.current,
      ),
    [],
  );
  // #539: anchor the person tree/detail on the acted face's owner
  // while a full image is open. Verdicts never change person_id, so
  // the pre-mutation owner read is the owner; delete anchors on the
  // previous owner (the face leaves the strip, the selection clears
  // — the anchor simply stays). The first acted face decides (one
  // assign stage has one target). A no-op outside a full image and
  // when the face has no owner. Person mode stays strict (#532):
  // the follow applies only in Review and Rolls.
  const anchorOnActedFace = useCallback(
    (ids: number[]) => {
      if (ids.length === 0 || modeRef.current === "person" || !isFullImageOpen()) return;
      const owner = facesByIdRef.current.get(ids[0])?.person_id;
      if (owner != null && owner !== personIdRef.current) setPersonId(owner);
    },
    [isFullImageOpen],
  );
  // #459: every verdict can drain the anchor — arm the drain advance
  // around the face-card actions (the resolve effect moves the anchor
  // only when it left the step list; a partial verdict disarms without
  // moving) — except while a full image is open (#539), where
  // anchorOnActedFace owns the anchor instead. The wrappers keep the
  // verdict chain's identity rule — their deps are stable, so
  // doAccept/doReject → faceMenu → gridHandlers stay put.
  const armDrainAdvanceForFaceAction = useCallback(() => {
    if (!isFullImageOpen()) armDrainAdvance();
  }, [isFullImageOpen, armDrainAdvance]);
  const doAccept = useCallback(
    (ids: number[]) => {
      armDrainAdvanceForFaceAction();
      anchorOnActedFace(ids);
      return verdictAccept(ids);
    },
    [verdictAccept, armDrainAdvanceForFaceAction, anchorOnActedFace]
  );
  const doReject = useCallback(
    (ids: number[]) => {
      armDrainAdvanceForFaceAction();
      anchorOnActedFace(ids);
      return verdictReject(ids);
    },
    [verdictReject, armDrainAdvanceForFaceAction, anchorOnActedFace]
  );
  // §4.58: Delete is PERMANENT — one command discards the scope
  // (state='discarded' + the reject half's re-home, one transaction);
  // the delta carries removedFaces and the grid/counts drop the rows on
  // the applied snapshot. No confirmation dialog (§4.30: the bar and the
  // menus act on the selection directly); the selection clears with the
  // discard (the faces are gone). `mutate` is stable, so doDelete's
  // identity never churns — the faceMenu/gridHandlers chain stays put.
  const doDelete = useCallback(
    (ids: number[]) => {
      if (ids.length === 0) return Promise.resolve(false);
      // #459: a discard can drain the anchor — arm the drain advance
      // (not while a full image is open: the anchor stays on the
      // previous owner, #539)
      armDrainAdvanceForFaceAction();
      anchorOnActedFace(ids);
      return mutate(() => api.discardFaces(ids), true);
    },
    [mutate, armDrainAdvanceForFaceAction, anchorOnActedFace]
  );
  // §4.59/#495: Restore (Revert) is the general undo — one command
  // restores the scope's import-time link (person_id →
  // provisional_person_id, link_status → provisional, one transaction;
  // both the old owner and the target re-derive). The selection is
  // KEPT — unlike Delete's permanent discard the faces stay
  // (provisional), so there is nothing to clear. #495 changes the old
  // "no confirmation" contract: a scope holding Accepted faces asks
  // ONCE (the count), declining restores the non-accepted subset; a
  // scope with no import-time link at all surfaces an error dialog
  // (backend `unrestorable`), never a silent no-op; a scope already on
  // its provisional link reports the no-op as an info toast.
  // `mutate` is stable, so these identities never churn.
  const runRestore = useCallback(
    async (ids: number[]): Promise<boolean> => {
      if (ids.length === 0) return false;
      let result: api.RevertResult | undefined;
      const ok = await mutate(async () => {
        result = await api.revertFaces(ids);
        return result;
      });
      if (!ok || !result) return false;
      if (result.unrestorable > 0) setRestoreError(result.unrestorable);
      else if (result.restored === 0)
        setInfo("Nothing to restore — the selected faces are already on their import-time person");
      return true;
    },
    [mutate, setInfo]
  );
  const requestRestore = useCallback(
    (ids: number[]) => {
      if (ids.length === 0) return;
      const accepted = acceptedInScope(ids, facesByIdRef.current);
      if (accepted > 0) setConfirmRestore({ ids, accepted });
      else void runRestore(ids);
    },
    [runRestore]
  );
  // the face-menu / RuleBar entry — the selection is the scope
  const doRevert = useCallback((ids: number[]) => requestRestore(ids), [requestRestore]);
  // #495: a person selection merely selects the faces associated with
  // the persons — the Restore then acts on that face scope
  const doRestorePersons = useCallback(
    (personIds: number[]) => {
      const faceIds = personRestoreFaceIds(snap?.faces ?? [], personIds);
      if (faceIds.length === 0) {
        setInfo("Nothing to restore — the selected persons hold no faces");
        return;
      }
      requestRestore(faceIds);
    },
    [snap, requestRestore, setInfo]
  );
  // §4.62: Rematch re-scans the confirmed named corpus for the scope's
  // eligible provisional or rejected faces of active persons — each
  // face is scored independently, so one cluster may split across
  // several known persons, and the winners move as proposals
  // (link_status becomes provisional, un-rejecting a matched rejected
  // face; the user still accepts or rejects by name). No confirmation
  // dialog and no dry run: the quiet info toast reports
  // matched-of-considered and the targets, and the selection is
  // neither cleared nor followed — a bad match stays where the user
  // can act on it. The backend re-checks eligibility (embeddings
  // included) and remains the authority.
  const doRematch = useCallback(
    (ids: number[]) => {
      // §4.62: an empty eligible scope is never silent — the surfaces
      // gate on it, but a gate that passed on provisional/rejected
      // counts can meet an empty eligible set at click time; report it
      if (ids.length === 0) {
        setInfo("Nothing to rematch — no eligible pending faces");
        return Promise.resolve(false);
      }
      return mutate(async () => {
        const r = await api.rematchFaces(ids);
        setInfo(rematchMessage(r.considered, r.matched, r.by_person));
        return r;
      }, false);
    },
    [mutate]
  );
  // (§4.14): per-card inputs honour the same scope — editing the
  // description of a card inside a multi-selection updates the whole
  // selection; applied sequentially because each call re-assigns seq
  // within its new (person, description) group (§4.4) and concurrent
  // transactions could compute the same next seq
  // (N1): both read facesById through the ref — the identities
  // never churn with a delta (they feed the gridHandlers memo)
  const doPrimary = useCallback(
    (id: number) => {
      const f = facesByIdRef.current.get(id);
      if (f && f.person_id != null) mutate(() => api.setPrimaryFace(f.person_id!, id));
    },
    [mutate]
  );
  const doRefcrop = useCallback(
    (id: number) => {
      const f = facesByIdRef.current.get(id);
      if (f && f.person_id != null)
        // pin changes are invisible to the snapshot signature —
        // bump the epoch so the strip refetches
        void mutate(() => api.addRefcrop(f.person_id!, id)).then((ok) => {
          if (ok) setRefcropEpoch((n) => n + 1);
        });
    },
    [mutate]
  );

  // tree selection: click selects, ctrl/cmd toggles, shift extends
  // over the tree's visible order; the anchor row stays the person shown.
  // a tree select shifts the attention to that person, so the full
  // image closes whether the person appears in it or not (§4.15) — no
  // person-relevance check
  // stable identity (the memo(PersonTree) rule) — changes only
  // with the context it actually reads, never per selection toggle
  const handleTreeSelect = useCallback((id: number, e?: ReactMouseEvent) => {
    // a tree select shifts attention to another person — with a
    // live pending set that is a context change (drop-or-accept)
    confirmContext(() => {
      if (splitImageId != null) setSplitImageId(null);
      if (e?.ctrlKey || e?.metaKey) {
        setSelPersons((prev) => {
          const n = new Set(prev);
          if (n.has(id)) n.delete(id);
          else n.add(id);
          return n;
        });
        setPersonId(id); // anchor follows the click; view unchanged
      } else if (e?.shiftKey && personId != null) {
        const a = stepIds.indexOf(personId);
        const b = stepIds.indexOf(id);
        if (a === -1 || b === -1) return;
        const [lo, hi] = a < b ? [a, b] : [b, a];
        setSelPersons(new Set(stepIds.slice(lo, hi + 1)));
        setPersonId(id);
      } else {
        setSelPersons(new Set([id]));
        setPersonId(id);
        if (mode === "review") {
          // reopened (gui-design, §4.40): Review is sticky —
          // a tree select re-anchors the review instead of yanking into
          // Person mode: the clicked person becomes the review focus
          // (the step index points at them; the split already closed
          // above — the attention shifted) and the grid scrolls to
          // their section (the re-anchor layout effect — declared after
          // the scroll-restore, so the section wins when the full image
          // just closed), so the toolbar index and the visible place
          // never disagree; stepping and verdicts then continue from
          // there. The Rolls/Person tab clicks remain the only exit.
          setReanchor({ pid: id });
        } else {
          switchMode("person");
        }
        setImageId(null);
      }
      // (#485): a tree select onto a DIFFERENT person closes the pane —
      // guarded; re-selecting the same person re-anchors it, nothing lost
    }, id !== personId);
    // setSelPersons is a stable useState setter
  }, [confirmContext, splitImageId, stepIds, personId, mode, switchMode, setSelPersons]);
  const doRemovePersons = useCallback((ids: number[]) => {
    if (ids.length > 0) setConfirmRemove(ids);
  }, []);
  // #563 (§4.60) — Undelete: Restore Person on a soft-deleted scope
  // flips the rows back to `created`; faces, groups and refcrops
  // return unchanged (distinct from doRestorePersons' §4.59 face
  // revert).
  const doUndeletePersons = useCallback(
    (ids: number[]) => {
      if (ids.length > 0) void mutate(() => api.restorePersons(ids));
    },
    [mutate],
  );
  // #494 (§4.60) — hard delete of zombies: the tree's Deleted-seat /
  // deleted-person menu asks; the confirmation lives in DialogHost.
  // #549: the confirmation states how many faces will be discarded —
  // a read-only count; a failed count falls back to the generic body.
  const doHardDeletePersons = useCallback((ids: number[]) => {
    if (ids.length === 0) return;
    api.countPersonFaces(ids)
      .then((faceCount) => setConfirmHardDelete({ ids, faceCount }))
      .catch(() => setConfirmHardDelete({ ids, faceCount: null }));
  }, []);

  // renameGroup — the rule now lives in
  // groupList.renameGroupFor (§4.44: pure, co-tested; imported above as
  // `renameGroup`, so every call site keeps its meaning)

  // rename-merge: EVERY GUI rename (tree, context menu,
  // detail pane) routes through assign over all the person's faces — a
  // colliding name merges; the 'person already exists' error is
  // unreachable from the GUI. Returns the SURVIVING person's id —
  // resolved from the commit delta (#547), not guessed pre-commit —
  // or null on failure, so the pane can re-anchor on who the faces
  // now belong to (§4.38)
  const renameMerge = useCallback(
    async (id: number, n: string): Promise<number | null> => {
      if (!snap) return null;
      const name = n.trim();
      const p = personsById.get(id);
      if (!name || name === p?.name) return id; // empty / no-op: never an error
      const taken = snap.persons.find((x) => x.id !== id && x.name === name);
      // #460: a rename routes over ALL the person's faces, so it always
      // drains the anchor — in Review arm the drain advance around the
      // commit (the survivor guess is the merge target when the name
      // was taken, else the origin — correct for an in-place rename,
      // a swept id for a re-created person, which drainLanding falls
      // through from to the next pending holder). A no-op above
      // never arms.
      armDrainAdvance(id, taken?.id ?? id);
      const ids = snap.faces.filter((f) => f.person_id === id).map((f) => f.id);
      if (ids.length === 0) {
        // faceless person: merge-by-deletion when the name is taken
        // (the survivor is the pre-existing taken person — nothing is
        // created, so its id needs no delta lookup), or a rename
        // resolved from the set_person_name delta (#557)
        if (taken) return (await mutate(() => api.removePersons([id]), false)) ? taken.id : null;
        const r = await runMutation(() => api.setPersonName(id, name), false);
        if (!r.ok) return null;
        return renameSurvivorId(r.deltas[0] ?? null, name, id);
      }
      const delta = await doAssign(ids, name, renameGroup(p));
      if (delta == null) return null;
      // #547: the survivor is the person now bearing the new name
      // in the commit delta — the origin renamed in place, a fresh
      // person, or the existing person the name was taken by. The
      // pre-commit guess (taken?.id ?? id) is only the fallback.
      return renameSurvivorId(delta, name, taken?.id ?? id);
    },
    [snap, personsById, mutate, runMutation, doAssign, armDrainAdvance]
  );
  const renameOrMerge = useCallback(
    (id: number, n: string) => {
      // §4.38/ a rename-merge re-anchors the pane on the surviving
      // person (the merge target) — the origin shell is deleted.
      // #460: in Review, a rename of a PENDING holder arms the drain
      // advance (inside renameMerge) — the resolve effect owns the
      // anchor move (the survivor when it still holds pending faces,
      // else the walk); the re-anchor only applies when the person was
      // not a review anchor (rule 57's unavoidable re-anchor)
      const reviewAnchor =
        modeRef.current === "review" && reviewStepIdsRef.current.includes(id);
      void renameMerge(id, n).then((t) => {
        if (t == null) return;
        if (reviewAnchor) return; // the drain resolve lands the anchor
        setPersonId(t);
      });
    },
    [renameMerge]
  );

  // the remaining stable pane handlers (the memo(pane) identity
  // rule — see gridHandlers below)
  const renameGroupCmd = useCallback(
    (oldPath: string, newPath: string) => mutate(() => api.renameGroup(oldPath, newPath)),
    [mutate]
  );
  const deleteGroupCmd = useCallback(
    (path: string) => mutate(() => api.deleteGroup(path)),
    [mutate]
  );
  const movePersonsCmd = useCallback(
    (ids: number[], path: string, src?: string) => {
      // a tree D&D drop carries the dragged placement's
      // branch path — re-home THAT membership (remove the dragged-from
      // row when the person has it, file into the target; other
      // memberships kept). Same branch → no-op: the person already
      // renders under the target. Without src (dialog paths) the §4.16
      // replace-all keeps its meaning.
      if (src != null) {
        if (src === path) return;
        void mutate(() => api.movePersonsBetweenGroups(ids, src, path));
        return;
      }
      void mutate(() => api.movePersonsToGroup(ids, path));
    },
    [mutate]
  );
  // (openMergeDialog/openMergeSimilar/closeMergeDialog are useMergeFlow's
  // §4.44 round 2; the setters keep the identity rule)
  const selectPendingFaces = useCallback(
    (id: number) => {
      if (!snap) return;
      const ids = snap.faces
        .filter((f) => f.person_id === id && f.link_status === "provisional")
        .map((f) => f.id);
      toggleMany(ids, true);
    },
    [snap, toggleMany]
  );
  // §4.62: the tree's person-row scope — the selected `UnknownN`
  // persons' eligible pending faces (single and multi selection);
  // the backend re-checks eligibility and remains the authority
  const doRematchPersons = useCallback(
    (personIds: number[]) => {
      const targets = new Set(personIds);
      const ids = (snap?.faces ?? [])
        .filter(
          (f) =>
            f.person_id != null &&
            targets.has(f.person_id) &&
            isRematchEligible(f, personsById.get(f.person_id))
        )
        .map((f) => f.id);
      doRematch(ids);
    },
    [snap, personsById, doRematch]
  );
  const paneRemovePerson = useCallback(
    (id: number) => doRemovePersons([id]),
    [doRemovePersons]
  );
  const paneOpenPrimary = useCallback(
    (fid: number) => {
      const f = facesById.get(fid);
      if (f) confirmContext(() => setSplitImageId(f.image_id));
    },
    [facesById, confirmContext]
  );
  // (rule 54): the right pane's Open-faces route — save the view
  // being left for the back button, then open the person view (the exact
  // view a tree click produces; no new view type). A view-context change
  // like any other — confirmContext is the direct-run seam.
  // Reads at event time through refs so the identity stays stable.
  const paneOpenFaces = useCallback(
    (id: number) => {
      confirmContext(() => {
        setReturnView({
          mode: modeRef.current,
          imageId: imageIdRef.current,
          splitImageId: splitImageIdRef.current,
          personId: id,
        });
        if (splitImageIdRef.current != null) setSplitImageId(null);
        setImageId(null);
        switchMode("person");
      });
    },
    [confirmContext, switchMode]
  );
  // (rule 54): the toolbar's ← back — restore the saved view
  // exactly, validated against the live snapshot (validateReturnView:
  // a stale image id drops to rolls browsing / the grid, never a
  // dangling detail)
  const centreBack = useCallback(() => {
    const rv = returnViewRef.current;
    setReturnView(null);
    if (rv == null) return;
    const ids = new Set((snapRef.current?.images ?? []).map((i) => i.id));
    const target = validateReturnView(rv, ids);
    // (#485): the back restores a saved view — if it re-anchors the pane
    // onto a different person, a pending delta would be dropped, so it's
    // guarded like any pane-closing navigation
    confirmContext(() => {
      setSplitImageId(target.splitImageId);
      setImageId(target.imageId);
      switchMode(target.mode);
      setPersonId(target.personId);
    }, target.personId !== personIdRef.current);
    // snapRef is useSnapshotSync's stable mirror ref — listing it keeps
    // the identity stable and the dep list honest
  }, [snapRef, confirmContext, personIdRef, switchMode]);
  // (#564): the explicit close of the focus split — the ← person button
  // and its Esc twin (useAppKeys' closeSplit). The right pane returns
  // to the open-time anchor (splitOpenPersonRef, recorded on the open
  // transition): the §37 drift while the image was open (rect/crop
  // clicks, the pane's edits) is temporary context work. Staleness: a
  // recorded person merged/deleted away during the session is never
  // restored — the anchor stays where it is; `null` (Overview) restores
  // to Overview. The anchor move is guarded like any pane re-anchor
  // (#485): a pending pane delta prompts through the pane-leave dialog.
  const closeSplitRestore = useCallback(() => {
    const rec = splitOpenPersonRef.current;
    const cur = personIdRef.current;
    const target =
      rec === undefined || (rec != null && !personsByIdRef.current.has(rec))
        ? cur
        : rec;
    const moves = target !== cur;
    confirmContext(() => {
      setSplitImageId(null);
      if (moves) setPersonId(target);
    }, moves);
  }, [confirmContext, personIdRef, personsByIdRef, splitOpenPersonRef]);
  // the pane's reference-image (refcrop) routes — the
  // centre grid's own handlers, addressed by face (the refcrop row
  // carries only the face_id; the image derives from it)
  const paneOpenRefcropImage = useCallback(
    (faceId: number) => {
      const f = facesById.get(faceId);
      if (f) confirmContext(() => setSplitImageId(f.image_id));
    },
    [facesById, confirmContext]
  );
  const paneRemoveRefcrop = useCallback(
    (fid: number) => {
      if (personId == null) return;
      // pin changes are invisible to the snapshot signature
      void mutate(() => api.removeRefcrop(personId, fid)).then((ok) => {
        if (ok) setRefcropEpoch((n) => n + 1);
      });
    },
    [personId, mutate]
  );

  // §4.38 — the person pane's Update person commit: the
  // pending name FIRST (the rename-merge helper, which may re-anchor),
  // then the pending note, then the staged group ops IN ORDER against
  // the surviving person; a failed name/note commit aborts the ops so
  // they can never land on a person the merge just deleted
  const updatePerson = useCallback(
    (id: number, name: string, note: string, ops: GroupOp[]): Promise<boolean> =>
      (async () => {
        // #460: in Review, a rename of a PENDING holder drains the
        // anchor — the drain resolve lands it (the survivor when it
        // still holds pending faces, else the walk); the re-anchor on
        // the survivor applies outside that case
        const reviewAnchor =
          modeRef.current === "review" && reviewStepIdsRef.current.includes(id);
        const target = await renameMerge(id, name);
        if (target == null) return false;
        // the note and the list edits land in ONE mutate (one
        // refresh per user action); a failure still aborts what follows
        // (a failed name/note never lets the ops land on a person the
        // merge just deleted)
        // #555: the note lands on the SURVIVOR, not the pre-rename
        // origin — after a fresh rename or merge the origin row is
        // swept and a write to `id` silently affects 0 rows
        const noteChanged =
          note.trim() !== (personsById.get(target)?.note ?? "").trim();
        if (noteChanged || ops.length > 0) {
          const ok = await mutate(async () => {
            const ds: Delta[] = [];
            if (noteChanged) ds.push(await api.setPersonNote(target, note));
            for (const op of ops)
              ds.push(await api.movePersonsBetweenGroups([target], op.from, op.to));
            return ds;
          });
          if (!ok) return false;
        }
        if (!reviewAnchor) setPersonId(target);
        return true;
      })(),
    [renameMerge, personsById, mutate]
  );

  // change the tree's status filter (§4.10): the filter is
  // TREE-LOCAL — switching it never drops faces from the selection (no
  // face is hidden anywhere); it only persists the new value for the
  // tree. Identity-stable (the rule)
  const changeFaceFilter = useCallback((next: FaceFilter) => {
    if (!snap || next === snap.settings.face_filter) return;
    // #478 (rule 40, §4.30) + #558: Review is the provisional set by
    // definition — under Accepted/Rejected the Review grid empties with
    // no route out, and All keeps it New-only with no route to the rest.
    // Every filter change away from New offers the switch to Person mode
    // instead of applying silently; only New (Review's own set) applies
    // directly.
    if (reviewSwitchNeeded(modeRef.current, next)) {
      setReviewSwitchPrompt(next);
      return;
    }
    mutate(() => api.setSettings({ ...snap.settings, face_filter: next }));
  }, [snap, mutate, setReviewSwitchPrompt]);
  // *Select in grid* (also the refcrop row's
  // double-click): single-select (a card click), then the lazy grid
  // grows-then-scrolls it into view (the focusFace reveal below).
  // (§4.10): the tree's status filter hides nothing — every face
  // renders in every view, so the face is always reachable as-is
  const paneSelectRefcrop = useCallback(
    (faceId: number) => {
      const snap = snapRef.current;
      const f = snap?.faces.find((x) => x.id === faceId);
      if (!snap || !f) return; // stale row — no grid target
      changeSel(new Set([faceId]));
      setFocusFace(faceId);
    },
    // snapRef is useSnapshotSync's stable mirror ref
    [changeSel, snapRef]
  );
  // (§4.40): there is no Review entry pin — the status filter prunes
  // the tree's list and the grid's cards (§4.10/#471) and Review is the
  // pending set by its own definition (§4.30) — under
  // Accepted/Rejected the grid is simply empty, still nothing to pin;
  // `mode === "review"` drives the centre panel and nothing else (the
  // mode selector is the only mode surface). No padlock indicator
  // (TopBar).
  // + reopened (gui-design, §4.40) + the centre GRID
  // keeps its scroll place in EVERY mode — the place is saved while the
  // grid is on screen (the hook's gate: not while the full image is
  // open, whose container scroll is the focus view's own) and restored
  // whenever the grid RETURNS — a mode switch or the full image closing
  // so the toolbar index and the visible place never disagree
  // (rule 50): the `mode` also persists the place across restarts.
  // The key carries the loading state: on a boot restore the grid
  // mounts EMPTY (the snapshot has not landed) and a place beyond the
  // empty range clamps to 0 — re-keying when the content arrives
  // re-applies the restored place (the in-session §4.40 path is
  // unaffected: the key then changes only with the mode).
  const centerScroll = useScrollPlace(
    mode + (snap ? "" : "-loading"),
    splitImageId == null,
    mode,
  );
  // the window slides with the scroll place — derived from the
  // scroll position so the grid always covers the viewport + prefetch.
  // A light poll (not the native scroll event alone) keeps it correct
  // everywhere — including programmatic scrolls, which never fire a
  // scroll event in WebKit — and rAF is frame-starved in occluded and
  // automated contexts, so the loop runs on a short timeout, not a
  // frame. The bail-out (applyWindow) keeps an identical window stable,
  // so an unmoved scroll place costs one ref compare.
  const heightsRef = useRef<SectionHeights>(sectionHeights);
  heightsRef.current = sectionHeights;
  // gui-design rule 31 — the reveal hold: after a reveal
  // has scrolled, the poll keeps the target mounted and in place while
  // the window/measurement churn settles, then releases.
  // EVERY reveal path arms it — the re-anchor reveal in start mode
  // (section top-aligned, or bottom-clamped), the accept-&-next and
  // refcrop reveals in nearest mode (`faceId` set: the face stays
  // visible); user scroll input releases it. A ref — the hold drives
  // the poll, it is not render state.
  const revealHoldRef = useRef<{
    key: string;
    faceId?: number;
    stable: number;
    ticks: number;
  } | null>(null);
  const onCenterScroll = (e: React.UIEvent<HTMLDivElement>) => {
    centerScroll.onScroll(e);
    // while a hold is active the hold owns the place — the scroll
    // events it writes itself (and any user scroll inside the hold) must
    // not re-derive the window underneath it
    if (revealHoldRef.current) return;
    const el = e.currentTarget;
    const sec = sectionsRef.current;
    if (sec.length === 0) return;
    applyWindow(
      windowForScroll(
        el.scrollTop,
        el.clientHeight,
        sec,
        undefined,
        undefined,
        heightsRef.current,
        sectionPrefixRef.current // the memoised prefix — no per-tick rebuild
      )
    );
  };
  // the poll is a subscription to the SHARED clock (one chain for
  // every windowed surface) — fast cadence during a burst (a scroll, a
  // window change, a hold), idle heartbeat otherwise, paused while the
  // document is hidden. The tick is the programmatic-scroll fallback;
  // the native scroll event (onCenterScroll) covers user scrolls.
  useEffect(() => {
    let last = -1;
    const tick = () => {
      const el = centerScroll.ref.current;
      if (el) {
        const hold = revealHoldRef.current;
        if (hold) {
          // the hold branch — keep the reveal target mounted and
          // aligned instead of re-deriving the window from the place.
          // the hold owns the ticks — keep the cadence fast for its
          // whole life (the tick calibration is in 120 ms ticks)
          nudgeWindowPoll();
          hold.ticks += 1;
          const faceId = hold.faceId;
          const sec = el.querySelector(
            `.face-section[data-section-key="${hold.key}"]`
          );
          const idx = sec
            ? -1
            : sectionsRef.current.findIndex((s) => s.key === hold.key);
          // nearest holds (face reveals) track the FACE's
          // visibility; start holds (re-anchor) keep the section
          // top-aligned
          const face =
            faceId != null && sec
              ? sec.querySelector(`[data-face-id="${faceId}"]`)
              : null;
          let aligned = false;
          if (faceId != null) {
            aligned =
              !!face &&
              revealHoldVisible(
                face.getBoundingClientRect().top,
                face.getBoundingClientRect().bottom,
                el.getBoundingClientRect().top,
                el.getBoundingClientRect().bottom
              );
          } else if (sec) {
            aligned = revealHoldAligned(
              Math.round(
                sec.getBoundingClientRect().top -
                  el.getBoundingClientRect().top
              ),
              el.scrollTop,
              el.scrollHeight - el.clientHeight
            );
          }
          if (aligned) hold.stable += 1;
          else hold.stable = 0;
          const outcome = revealHoldOutcome(
            !!sec,
            sec ? true : idx >= 0,
            aligned,
            hold.stable,
            hold.ticks
          );
          if (outcome === "release") revealHoldRef.current = null;
          else if (outcome === "remount") {
            // viewport-covered target window — the remount never
            // leaves blank space below the hold target
            applyWindow(
              windowForTarget(
                idx,
                sectionsRef.current.length,
                el.clientHeight,
                sectionsRef.current,
                sectionPrefixRef.current
              )
            );
          } else if (outcome === "realign" && sec) {
            if (faceId != null) {
              // nearest realign — scroll the face back into view
              // with the same block the reveal used; a face that left
              // the model has nothing to hold (release early)
              if (
                sectionsRef.current.some((s) => s.faceIds.includes(faceId))
              ) {
                face?.scrollIntoView({ block: "nearest" });
              } else {
                revealHoldRef.current = null;
              }
            } else {
              // re-scroll to the section's LIVE DOM position — the exact
              // truth after any window-slide/measurement shift; the
              // browser clamps at the document bottom
              el.scrollTop += Math.round(
                sec.getBoundingClientRect().top - el.getBoundingClientRect().top
              );
            }
          }
        } else {
          const st = el.scrollTop;
          if (st !== last) {
            last = st;
            const sec = sectionsRef.current;
            if (sec.length > 0) {
              applyWindow(
                windowForScroll(
                  st,
                  el.clientHeight,
                  sec,
                  undefined,
                  undefined,
                  heightsRef.current,
                  sectionPrefixRef.current
                )
              );
            }
          }
        }
      }
    };
    return scheduleTick(tick);
    // centerScroll.ref is a stable ref object — dep for lint only
  }, [applyWindow, centerScroll.ref]);
  // viewport observation — a size change (maximise, divider drag,
  // zoom) fires NO scroll event; the ResizeObserver re-derives the window
  // at the current place so the viewport never sits over unmounted space.
  // The hold owns the place while it is armed (the rule); a hidden
  // surface costs nothing (the observer fires on the next layout).
  useLayoutEffect(() => {
    const el = centerScroll.ref.current;
    // jsdom (the component tests) has no ResizeObserver — the window
    // simply re-derives on scroll/sections changes there
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (revealHoldRef.current) return;
      const sec = sectionsRef.current;
      if (sec.length === 0) return;
      applyWindow(
        windowForScroll(
          el.scrollTop,
          el.clientHeight,
          sec,
          undefined,
          undefined,
          heightsRef.current,
          sectionPrefixRef.current
        )
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
    // centerScroll.ref is a stable ref object — dep for lint only
  }, [applyWindow, centerScroll.ref]);
  // user scroll input wins over the hold — a deliberate wheel /
  // pointer / key input on the scroll surface releases it at once, so a
  // user who takes over during a reveal is never fought (up to ~6 s
  // before). The hold's own realign is programmatic (scrollTop writes,
  // scrollIntoView) and fires none of these events, so only a real user
  // input cancels. .center-scroll is persistent across modes, so the
  // listeners attach once.
  useEffect(() => {
    const el = centerScroll.ref.current;
    if (!el) return;
    const cancel = () => {
      revealHoldRef.current = null;
    };
    el.addEventListener("wheel", cancel, { passive: true });
    el.addEventListener("pointerdown", cancel);
    el.addEventListener("keydown", cancel);
    return () => {
      el.removeEventListener("wheel", cancel);
      el.removeEventListener("pointerdown", cancel);
      el.removeEventListener("keydown", cancel);
    };
    // centerScroll.ref is a stable ref object — dep for lint only
  }, [centerScroll.ref]);
  // reopened (gui-design, §4.40): the tree re-anchor scroll —
  // layout effect (post-commit, pre-paint, no frame dependency); the
  // optional chain: a tree person without a review section (no face
  // under the review status) re-anchors without a scroll target.
  // grown into the mounted prefix first (the effect re-runs on the
  // growth), then scrolled — one-shot, cleared after the attempt
  useLayoutEffect(() => {
    if (reanchor == null || mode !== "review") return;
    const key = `rev-${reanchor.pid}`;
    const idx = sectionsRef.current.findIndex((s) => s.key === key);
    // the window mounts the target before the scroll runs
    // (viewport-covered — the reveal never shows blank below)
    if (idx >= 0 && (idx < win.start || idx >= win.end)) {
      applyWindow(
        windowForTarget(
          idx,
          sectionsRef.current.length,
          centerScroll.ref.current?.clientHeight ?? 600,
          sectionsRef.current,
          sectionPrefixRef.current
        )
      );
      return;
    }
    setReanchor(null);
    document
      .querySelector(`.face-section[data-section-key="${key}"]`)
      ?.scrollIntoView({ block: "start" });
    // hold the reveal — the poll keeps this section mounted and
    // top-aligned (or bottom-clamped) while the window/measurement
    // churn settles, then releases
    revealHoldRef.current = { key, stable: 0, ticks: 0 };
    // centerScroll.ref is a stable ref object — dep for lint only
  }, [reanchor, mode, win, applyWindow, centerScroll.ref]);
  // #459 — the drain advance resolve: armed before the act, this lands
  // on the snapshot the act COMMITTED (the snapAtArm gate — the arm's
  // own render still carries the pre-act snapshot; the inFlight gate
  // waits out a verdict's optimistic flip, so a failed verdict's
  // rollback never navigates) and moves the anchor when it left the
  // review step list. The target is the first SURVIVING pending holder
  // after the anchor's old step position (#447 list = tree order ∩
  // pending — a batch act skips every drained/removed person in one
  // move, and the old-position walk is robust to seats moving in the
  // tree: a reject re-homes onto a RejectedN seat, an assign re-seats
  // onto a named person). #460 — a rename arms the drain with its
  // survivor: the survivor keeps the anchor while it still holds
  // pending faces (rule 57's unavoidable re-anchor), a drained
  // survivor falls through to the walk (drainLanding). No survivor:
  // Review ends without an anchor — the grid's empty state + the
  // status Overview (rule 57). A still-anchored person (a partial act)
  // disarms without moving. Review only — the strict anchor contract
  // (rule 57) stands everywhere else.
  useEffect(() => {
    if (drainArm == null) return;
    if (snap === drainArm.snapAtArm) return;
    if (inFlight.size > 0) return;
    setDrainArm(null);
    if (mode !== "review") return;
    if (reviewStepIds.includes(drainArm.anchorId)) return;
    const target = drainLanding(
      drainArm.survivorId,
      drainArm.oldList,
      drainArm.anchorId,
      reviewStepIds
    );
    if (target == null) {
      setPersonId(null);
    } else {
      setPersonId(target);
      // the grid reveal + the tree follow (#448) — the same idiom as
      // stepping (§4.40)
      setReanchor({ pid: target });
    }
  }, [drainArm, snap, mode, reviewStepIds, inFlight]);
  // #431 — the cluster stepper's reveal: grow-then-scroll to the stepped
  // section (person view only — the centre grid is the scroller here),
  // then hold it top-aligned while the window/measurement churn settles,
  // the same idiom as the review re-anchor above.
  useLayoutEffect(() => {
    if (clusterReveal == null || mode !== "person") return;
    const idx = sectionsRef.current.findIndex((s) => s.key === clusterReveal);
    if (idx < 0) {
      setClusterReveal(null); // the section is gone — nothing to reveal
      return;
    }
    // the window mounts the target before the scroll runs
    if (idx < win.start || idx >= win.end) {
      applyWindow(
        windowForTarget(
          idx,
          sectionsRef.current.length,
          centerScroll.ref.current?.clientHeight ?? 600,
          sectionsRef.current,
          sectionPrefixRef.current
        )
      );
      return;
    }
    setClusterReveal(null);
    document
      .querySelector(`.face-section[data-section-key="${clusterReveal}"]`)
      ?.scrollIntoView({ block: "start" });
    // hold the reveal — the poll keeps this section mounted and
    // top-aligned (or bottom-clamped) while the churn settles
    revealHoldRef.current = { key: clusterReveal, stable: 0, ticks: 0 };
    // centerScroll.ref is a stable ref object — dep for lint only
  }, [clusterReveal, mode, win, applyWindow, centerScroll.ref]);
  // the accept-&-next reveal (§4.30) — the same grow-then-scroll
  // pattern as the re-anchor above; one-shot
  useLayoutEffect(() => {
    if (revealFace == null) return;
    const idx = sectionsRef.current.findIndex((s) => s.faceIds.includes(revealFace));
    if (idx < 0) {
      setRevealFace(null); // gone — nothing to reveal
      return;
    }
    // the window mounts the target before the scroll runs
    // (viewport-covered — the reveal never shows blank below)
    if (idx < win.start || idx >= win.end) {
      applyWindow(
        windowForTarget(
          idx,
          sectionsRef.current.length,
          centerScroll.ref.current?.clientHeight ?? 600,
          sectionsRef.current,
          sectionPrefixRef.current
        )
      );
      return;
    }
    document
      .querySelector(`[data-face-id="${revealFace}"]`)
      ?.scrollIntoView({ block: "nearest" });
    // hold the reveal — nearest mode: the face stays visible
    // while the window/measurement churn settles, then the hold
    // releases (the cap is absolute)
    const holdKey = sectionsRef.current[idx].key;
    if (holdKey != null) {
      revealHoldRef.current = {
        key: holdKey,
        faceId: revealFace,
        stable: 0,
        ticks: 0,
      };
    }
    setRevealFace(null);
    // centerScroll.ref is a stable ref object — dep for lint only
  }, [revealFace, win, applyWindow, centerScroll.ref]);
  // the refcrop *Select in grid* scroll — the same
  // grow-then-scroll as above, but it WAITS while the face is absent
  // (the Show-filter switch refetches the grid a beat later) and drops
  // itself once the focused person does not hold the face
  useLayoutEffect(() => {
    if (focusFace == null) return;
    const idx = sectionsRef.current.findIndex((s) => s.faceIds.includes(focusFace));
    if (idx < 0) {
      if (
        personId != null &&
        !snapRef.current?.faces.some(
          (f) => f.id === focusFace && f.person_id === personId
        )
      ) {
        setFocusFace(null);
      }
      return;
    }
    // the window mounts the target before the scroll runs
    // (viewport-covered — the reveal never shows blank below)
    if (idx < win.start || idx >= win.end) {
      applyWindow(
        windowForTarget(
          idx,
          sectionsRef.current.length,
          centerScroll.ref.current?.clientHeight ?? 600,
          sectionsRef.current,
          sectionPrefixRef.current
        )
      );
      return;
    }
    document
      .querySelector(`[data-face-id="${focusFace}"]`)
      ?.scrollIntoView({ block: "nearest" });
    // hold the reveal — nearest mode (see the accept-&-next above)
    const holdKey = sectionsRef.current[idx].key;
    if (holdKey != null) {
      revealHoldRef.current = {
        key: holdKey,
        faceId: focusFace,
        stable: 0,
        ticks: 0,
      };
    }
    setFocusFace(null);
  // snapRef is useSnapshotSync's stable mirror ref; centerScroll.ref is
  // a stable ref object — deps for lint only
  }, [focusFace, win, personId, snap, snapRef, applyWindow, centerScroll.ref]);
  // (§4.9): persons-view cluster grouping — one section per
  // description (default) or per verdict (Status); display-only,
  // the selection is untouched
  const setClusterGroup = (next: ClusterGroup) => {
    if (!snap || next === snap.settings.cluster_group) return;
    mutate(() => api.setSettings({ ...snap.settings, cluster_group: next }));
  };

  // tile context menus; full images keep the default webview menu
  const openMenu = useCallback((e: ReactMouseEvent, groups: MenuGroup[]) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, groups });
  }, []);
  const closeMenu = useCallback(() => setMenu(null), []);

  // (§4.24): the dialog engine — openEdit reads the sections via
  // the latest-value ref (it only fires on events), so the memoised
  // grid handlers and faceMenu can share it without ordering traps
  // (N1): the maps are read through refs (identity-stable for the
  // memoised grid handlers / faceMenu below — see facesByIdRef)
  const prefillFor = useCallback(
    (ids: number[]): Prefill =>
      // (§4.24): the prefill is what the card SHOWS — the cards
      // show the COMMITTED values, so the prefill IS the committed
      // value
      prefillForFaces(
        ids,
        (id) => {
          const f = facesByIdRef.current.get(id);
          const p = f?.person_id != null ? personsByIdRef.current.get(f.person_id) : undefined;
          // (#480 parity): bin persons prefill like everyone else —
          // untouched = no stage, typing a name is the claim/assign
          // route (§4.35). (§4.35 display rule): a status seat never
          // prefills — the group prefill is the person's first
          // REAL group
          return {
            name: p?.name ?? "",
            group: firstRealGroup(p?.groups ?? []),
            desc: f?.description ?? "",
            // the owner's note prefills (uniform across the
            // scope, else the field opens mixed/empty)
            note: p?.note ?? "",
          };
        },
      ),
    []
  );

  /** Q1/G3 + invocation-site defaults (§4.24): Edit on a card →
      Selection when it sits inside a multi-face selection, else Card
      (#230); header → Group; bottom bar → Selection */
  const openEdit = useCallback(
    (
      defaultScope: StageScope,
      target?: { card?: number; group?: number[] }
    ) => {
      if (!snapRef.current) return;
      const card = target?.card != null ? [target.card] : [];
      const group =
        target?.group ??
        (target?.card != null
          ? sectionsRef.current.find((s) => s.faceIds.includes(target.card!))?.faceIds ?? []
          : []);
      const objIds = target?.group ?? card;
      const reselect =
        objIds.length > 0 && !objectInsideSelection(objIds, selRef.current);
      // selection rules: inside keeps the selection, outside becomes the object
      if (reselect) changeSel(new Set(objIds));
      const selIds = reselect ? objIds : [...selRef.current];
      // never open the shared dialog without a concrete target —
      // every scope would read "0 face(s)" and all its actions be no-ops
      if (selIds.length === 0) return;
      setEdit({
        defaultScope,
        card,
        group,
        prefills: {
          card: prefillFor(card),
          group: prefillFor(group),
          selection: prefillFor(selIds),
        },
      });
    },
    // selRef/snapRef are stable refs (useSelectionState / useSnapshotSync)
    [changeSel, prefillFor, selRef, snapRef]
  );

  // (N1): the map read goes through the ref so the identity never
  // churns with a delta (faceMenu feeds the gridHandlers memo — a churn
  // re-renders every mounted section and its cards)
  const faceMenu = useCallback((id: number, e: ReactMouseEvent) => {
    const f = facesByIdRef.current.get(id);
    if (!f) return;
    // §4.14 scope model / §4.25: right-click NEVER adds to the
    // selection — the menu's scope falls back to the card under the
    // cursor via actionScope (empty selection → [id])
    // §4.44 stage 4: the composition is the pure faceMenuGroups; this
    // wrapper feeds it the live values (refs — the identity rule)
    openMenu(e, faceMenuGroups({
      id,
      face: f,
      sel: selRef.current,
      actionScope,
      section: sectionsRef.current.find((s) => s.faceIds.includes(id)) ?? null,
      facesById: facesByIdRef.current,
      // #480: the Reject entry resolves the scope's persons (known-
      // named only) — the ref keeps the menu identity stable
      personsById: personsByIdRef.current,
      toggle,
      toggleMany,
      doAccept,
      doReject,
      doDelete,
      doRevert,
      doRematch,
      // §4.62: the eligible subset of the effective scope — the entry
      // disables when none are (the backend re-checks the rest)
      rematchIds: rematchableFaceIds(
        actionScope(id),
        facesByIdRef.current,
        personsByIdRef.current
      ),
      doPrimary,
      doRefcrop,
      rotateFace,
      changeSel,
      openEdit,
      openFullImage: (face) =>
        // (#485): opening a face re-anchors the pane onto its person —
        // a different person drops a pending delta, so it's guarded
        confirmContext(() => {
          setSplitImageId(face.image_id);
          if (face.person_id != null) setPersonId(face.person_id);
        }, face.person_id != null && face.person_id !== personIdRef.current),
      addFaceGroup: (ids) => setFaceAddGroup({ ids }),
      splitImageId,
    }));
  }, [actionScope, toggle, toggleMany, doAccept, doReject, doDelete, doRevert, doRematch,
      doPrimary, doRefcrop, splitImageId, openMenu, openEdit, changeSel,
      confirmContext, rotateFace,
      // the ref is stable (useSelectionState member)
      selRef]);

  // (§4.39): the selected branch's images for the right pane —
  // DIRECT children only (the directory of primary_path equals the
  // branch — never the recursion), filename order; `deeper` drives the
  // drill hint. (§4.39): EVERY image lists — the status
  // filter prunes the tree's list and the grid's cards only and prunes
  // no thumbnail (faceless images included; §4.10/#471)
  const branchThumbs = useMemo(() => {
    if (!snap) return { images: [] as ImageRow[], deeper: false };
    const under = rollBranch === "/" ? "/" : `${rollBranch}/`;
    // §4.39: the branch's recursive toggle — ticked lists
    // every descendant image, not just the ones filed *at* the branch
    const recursive = rollRecursive.has(rollBranch);
    // the shared scope resolution (rollsTree.ts) — the branch-menu
    // Remove/Rematch actions scope over the same listing (#449)
    const inBranch = branchImagesOf(snap.images, rollBranch, recursive);
    const deeper = snap.images.some(
      (x) =>
        dirBranch(x.primary_path) !== rollBranch &&
        x.primary_path.startsWith(under)
    );
    return {
      images: [...inBranch].sort((a, b) => byFilename(a, b)),
      deeper,
    };
  }, [snap, rollBranch, rollRecursive]);
  // the open image rows feed BOTH full-image bars and the rule-46 roll
  // step; hoisted here so the step callbacks below share stable values
  const imgRow: ImageRow | undefined = useMemo(
    () => imageRowFor(snap, imageId),
    [snap, imageId],
  );
  const splitRow: ImageRow | undefined = useMemo(
    () => imageRowFor(snap, splitImageId),
    [snap, splitImageId],
  );
  // #486: ONE pure image-roll step composition for both surfaces —
  // independent of mode, person anchor, status filter and the selected
  // Rolls branch (rule 46)
  const rollStep = useMemo(() => imageRollStepFor(snap, imgRow), [snap, imgRow]);
  const splitRollStep = useMemo(
    () => imageRollStepFor(snap, splitRow),
    [snap, splitRow],
  );
  // thumb clicks — §4.23's anchor pattern over the branch's display
  // order (face selection untouched); the pane drops stale ids itself
  const thumbClick = useCallback(
    (id: number, mods: { ctrl: boolean; shift: boolean }) =>
      setImgSel((s) => clickImage(s, branchThumbs.images.map((x) => x.id), id, mods)),
    [branchThumbs]
  );
  // (rule 57): the Rolls image open does not re-anchor the right
  // pane on the image's first crop — the pane keeps the displayed
  // person until the user selects another (§4.37; face-context opens
  // keep re-anchoring, §37)
  // the thumbnail double-click / path-filter file entry: the view-
  // context change behind the drop-or-accept dialog
  const openThumb = useCallback(
    (id: number) =>
      confirmContext(() => {
        switchMode("rolls");
        setImageId(id);
      }),
    [confirmContext, switchMode]
  );
  // (rule 46/#486) — the Rolls detail's ‹/› walk the OPEN image's own
  // roll (imageRollStepFor), not the selected branch's thumbnail list:
  // the same image step as the focus bar. A step keeps the surface and
  // the mode, leaves the anchor/selection untouched (§4.15), and opens
  // the new image at the top of the centre scroll. Off-list / end →
  // null: the bar's buttons are disabled.
  const stepImage = useCallback(
    (dir: 1 | -1) => {
      const id = imageStepTarget(rollStep.ids, imageId, dir);
      if (id == null) return;
      confirmContext(() => {
        if (splitImageId != null) setSplitImageId(null);
        setImageId(id);
        centerScroll.ref.current?.scrollTo({ top: 0 });
      });
    },
    [rollStep, imageId, splitImageId, confirmContext, centerScroll.ref],
  );

  // full image → Rolls mode with the path tree opened and
  // selected at the image's own branch (the dir-of-primary_path rule,
  // §4.22): the end state of clicking *Rolls* and expanding the tree
  // down to that branch. A root that would exclude the branch falls
  // back to the whole tree; every ancestor of the branch (relative
  // segment paths — the openSet keys) joins the open set, so the tree
  // is fully expanded at the target. Explicit navigation ends focus
  // (§4.15): the dialog guards the context change.
  const openRollBranch = useCallback(
    (id: number) =>
      confirmContext(() => {
        const img = snapRef.current?.images.find((i) => i.id === id);
        if (!img) return;
        // the shared parent-directory parse (rollsTree.ts)
        const branch = dirBranch(img.primary_path);
        const root = rollRootRef.current;
        const effRoot =
          root === "/" || branch.startsWith(`${root}/`) ? root : "/";
        if (effRoot !== root) changeRollRoot(effRoot);
        if (branch !== "/") {
          const rel =
            effRoot === "/" ? branch : branch.slice(effRoot.length + 1);
          setRollOpenSet((prev) => {
            const next = new Set(prev);
            for (let p = rel; p !== ""; ) {
              next.add(p);
              const j = p.lastIndexOf("/");
              p = j <= 0 ? "" : p.slice(0, j);
            }
            return next;
          });
        }
        setRollBranch(branch);
        switchMode("rolls");
        setImageId(null);
        if (splitImageId != null) setSplitImageId(null);
        // (#485): the Rolls route unmounts the pane (rolls browsing) —
        // always a pane-closing navigation
      }, true),
    // snapRef is useSnapshotSync's stable mirror ref
    [confirmContext, changeRollRoot, splitImageId, snapRef, switchMode]
  );
  // the pane's refcrop *Open roll* / *Open roll path*
  // (the image's own routes, addressed by face); defined right below
  // openRollBranch (dep arrays read it eagerly — TDZ above)
  const paneOpenRefcropRoll = useCallback(
    (faceId: number) => {
      const img = facesById.get(faceId)?.image_id;
      if (img != null) openRollBranch(img);
    },
    [facesById, openRollBranch]
  );
  const paneOpenRefcropRollPath = useCallback(
    (faceId: number) => {
      const img = facesById.get(faceId)?.image_id;
      if (img != null) api.openRoll(img).catch((err) => setError(String(err)));
    },
    [facesById]
  );
  // the branch menu's *Open roll* — select the branch
  // (its grid lands in the right pane) and add it to the open-set when
  // closed; unlike the header click's toggle this never collapses an
  // open branch. A rendered branch's ancestors are already open (it is
  // visible in the tree), so the branch's own rel path suffices.
  // Identity-stable (setters stable, the root read through the ref —
  // the identity rule).
  const openRollAt = useCallback((absPath: string) => {
    // a branch click — the header's toggle+select — also
    // hides the import pane (the thumbnails view opens); an *Open roll*
    // entry is the same end state
    setRollBranch(absPath);
    setImportPaneHidden(true);
    const root = rollRootRef.current;
    const rel =
      absPath === "/"
        ? ""
        : root === "/"
          ? absPath.slice(1)
          : absPath.startsWith(`${root}/`)
            ? absPath.slice(root.length + 1)
            : null;
    if (rel !== "" && rel != null) {
      setRollOpenSet((prev) => (prev.has(rel) ? prev : new Set(prev).add(rel)));
    }
  }, []);
  // a branch click — header click (toggle + select) and
  // its keyboard equivalent (Enter/Space) — selects the branch AND
  // hides the import pane (thumbnails view opens). Kept mounted and
  // polling; the reopen chip reveals it. Identity-stable (the
  // setters are stable)
  const handleRollBranch = useCallback((path: string) => {
    setRollBranch(path);
    setImportPaneHidden(true);
  }, []);
  // the latest recursive state for the event-time menu
  // read (the identity rule — branchMenu must not churn per toggle)
  const rollRecursiveRef = useRef(rollRecursive);
  rollRecursiveRef.current = rollRecursive;
  // §4.36 branch route: the header ⇩ / the menu's Re-import… open the
  // import pane on the branch with Re-import pre-checked (every tree
  // branch holds imported images; the pane's own gating rules apply)
  // (N2): the functional update drops `splitImageId` from the
  // deps — the identity stays put for the memo(RollsPane) prop check
  const reimportBranch = useCallback((path: string) => {
    setImportDir(path);
    setImportInitial({ reimport: true });
    setImportPaneHidden(false); // routes open the pane
    setImageId(null);
    setSplitImageId((cur) => (cur != null ? null : cur));
  }, []);
  // (N2): identity-stable (the setters are stable) — see the
  // RollsPane JSX note
  const onImportDir = useCallback((path: string) => {
    setImportDir(path);
    setImportInitial(null);
    setImportPaneHidden(false); // the trigger opens the pane
  }, []);
  // #449 (§4.63): the scope resolution behind the Remove/Rematch menu
  // entries — the images a branch's grid lists at event time (recursive
  // per the branch's ☑ flag, the shared rollsTree.ts parse) and their
  // eligible pending faces (the Rematch scope; the backend re-checks
  // eligibility and stays the authority)
  const branchScopeIds = useCallback((absPath: string) => {
    const s = snapRef.current;
    if (!s) return [];
    return branchImagesOf(s.images, absPath, rollRecursiveRef.current.has(absPath))
      .map((x) => x.id);
    // snapRef is a stable ref object — listing it keeps the lint rule
    // quiet without churning the callback's identity
  }, [snapRef]);
  const eligiblePendingOnImages = useCallback((imageIds: readonly number[]) => {
    const s = snapRef.current;
    if (!s || imageIds.length === 0) return [];
    const inImages = new Set(imageIds);
    const persons = personsByIdRef.current;
    return s.faces
      .filter(
        (f) =>
          inImages.has(f.image_id) &&
          isRematchEligible(f, f.person_id == null ? undefined : persons.get(f.person_id)),
      )
      .map((f) => f.id);
    // snapRef is a stable ref object — listing it keeps the lint rule
    // quiet without churning the callback's identity
  }, [snapRef]);
  // #449 (§4.63): Remove opens the counted confirmation dialog — the
  // command runs only on confirm (the dialog guards the hard delete)
  const openRemoveImages = useCallback((ids: number[]) => {
    if (ids.length === 0) return;
    setConfirmRemoveImages(ids);
  }, []);
  const branchMenu = useCallback(
    (e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }, path: string) => {
      const scopeIds = branchScopeIds(path);
      openMenu(e as unknown as ReactMouseEvent, rollBranchMenuGroups({
        path,
        onOpenRoll: openRollAt,
        onOpenRollPath: (p) =>
          api.openDir(p).catch((err) => setError(String(err))),
        onReimport: reimportBranch,
        recursive: rollRecursiveRef.current.has(path),
        onToggleRecursive: toggleRollRecursive,
        // #449 (§4.63): the destructive pair over the branch's listing —
        // the action closures re-resolve the scope at click time (the
        // live recursive flag), the menu input carries the gate values
        imageCount: scopeIds.length,
        rematchIds: eligiblePendingOnImages(scopeIds),
        doRemoveImages: (p) => openRemoveImages(branchScopeIds(p)),
        doRematch: (p) => doRematch(eligiblePendingOnImages(branchScopeIds(p))),
      }));
    },
    [openMenu, openRollAt, reimportBranch, toggleRollRecursive,
     branchScopeIds, eligiblePendingOnImages, openRemoveImages, doRematch]
  );
  // (rule 51): the annotated-image export — the bar's ⤓ button
  // and the image-area menu's entry both open the ONE dialog on the
  // invoked image's row
  const openExport = useCallback(
    (imageId: number) => {
      const row = snap?.images.find((i) => i.id === imageId);
      if (row) setExportImage(row);
    },
    [snap]
  );
  const imageAreaMenu = useCallback(
    (e: ReactMouseEvent, imageId: number) => {
      if (!snap) return;
      // (§4.10): EVERY face of the image — no status filter
      const faces = snap.faces.filter((f) => f.image_id === imageId);
      openMenu(e, imageAreaMenuGroups({
        imageId,
        faces,
        // non-empty return = original not found, temp copy opened —
        // quiet info toast (the success path is silent)
        openInViewer: (id) =>
          api
            .openImage(id)
            .then((msg) => { if (msg) setInfo(msg); })
            .catch((err) => setError(String(err))),
        // the surface image's importing roll (null = never imported)
        rollImportId:
          snap.images.find((i) => i.id === imageId)?.last_import_id ?? null,
        // Rolls mode with the tree opened at the image's branch
        // (the dialog lives in openRollBranch)
        openRoll: openRollBranch,
        // the image's own directory in the file
        // manager — a stale directory reaches the error toast
        openRollPath: (imageId) =>
          api.openRoll(imageId).catch((err) => setError(String(err))),
        rotateImage: rotateImg,
        // #452 (§4.32): the stored display flip twin
        flipImage: flipImg,
        // (rule 51): the export dialog's entry
        exportAnnotated: openExport,
        changeSel,
        // #449 (§4.63): the destructive pair for this image
        rematchIds: eligiblePendingOnImages([imageId]),
        doRemoveImage: (id) => openRemoveImages([id]),
        doRematch: (id) => doRematch(eligiblePendingOnImages([id])),
      }));
    },
    // (F-L4): sel read via selRef — the callback identity must not
    // churn per face selection (it re-renders memo(RollsThumbs))
    [snap, openMenu, rotateImg, flipImg, changeSel, openRollBranch, openExport,
     eligiblePendingOnImages, openRemoveImages, doRematch]
  );

  const imageMenu = useCallback(
    (image: ImageRow, e: ReactMouseEvent) => {
      if (!snap) return;
      const inBranch = new Set(branchThumbs.images.map((x) => x.id));
      // (§4.10): EVERY face of the image — no status filter
      const faces = snap.faces.filter((f) => f.image_id === image.id);
      // #449 (§4.63): the §4.14 scope the menu acts over — the same
      // resolution the builder applies, so the Remove scope and the
      // Rematch scope agree
      const scopeIds = imageScope(imgSelRef.current, inBranch, image.id);
      openMenu(e, thumbMenuGroups({
        image,
        imgSel: imgSelRef.current,
        inBranch,
        faces,
        sel: selRef.current,
        openImageInView: (id) =>
          confirmContext(() => {
            switchMode("rolls");
            setImageId(id);
          }),
        rotateImages,
        // #452 (§4.32): the batch flip over the scope
        flipImages,
        // non-empty return = original not found, temp copy opened —
        // quiet info toast (the success path is silent)
        openInViewer: (id) =>
          api
            .openImage(id)
            .then((msg) => { if (msg) setInfo(msg); })
            .catch((err) => setError(String(err))),
        // branch images that have a roll (id → last_import_id)
        rollImport: new Map(
          snap.images
            .filter((i) => i.last_import_id != null)
            .map((i): [number, number] => [i.id, i.last_import_id as number])
        ),
        // each image's own directory in the
        // file manager — a stale directory reaches the error toast
        openRollPath: (imageId) =>
          api.openRoll(imageId).catch((err) => setError(String(err))),
        doAccept,
        changeSel,
        // #449 (§4.63): the destructive pair over the scope
        rematchIds: eligiblePendingOnImages(scopeIds),
        doRemoveImages: (ids) => openRemoveImages(ids),
        doRematch: (ids) => doRematch(ids),
      }));
    },
    // (F-L4): sel/imgSel read via refs (see imageAreaMenu)
    // selRef is useSelectionState's stable member
    [snap, branchThumbs, openMenu, confirmContext, switchMode,
     rotateImages, flipImages, doAccept, changeSel, selRef,
     eligiblePendingOnImages, openRemoveImages, doRematch]
  );

  // ------------------------------------------------------------ sections

  // one suggestion source per snapshot — stable identity.
  // §4.60: deleted persons are out of sight — they never surface
  // as name/group suggestions or merge candidates (the tree's `Deleted`
  // seat reads the raw snapshot, not this list).
  const personOptions = useMemo(
    () => (snap?.persons ?? []).filter((p) => p.state !== "deleted"),
    [snap],
  );
  const pathOptions = useMemo(() => groupPathOptions(personOptions), [personOptions]);
  // (§4.21): the description tag vocabulary — distinct tokens of
  // the snapshot's face descriptions (pure, co-tested in descTags.ts)
  const descOptions = useMemo(() => descTagOptions(snap?.faces ?? []), [snap]);

  // (rule 34) + the face-drag machine — one hook owns the
  // state/refs and the five identity-stable grid handlers (co-tested in
  // useFaceDrag.test.tsx). Placed after facesById/mutate so the handlers
  // read the current snapshot; the grid memo below re-binds only when
  // facesById does.
  const {
    faceDrag,
    faceDropTarget,
    faceDragRef,
    onFaceDragStart,
    onFaceDragEnd,
    onFaceDragOver,
    onFaceDragLeave,
    onFaceDropOnCard,
    clearFaceDrag,
  } = useFaceDrag(selRef, facesByIdRef, mutate);

  // (§4.42): the accept path behind the ✓ — bound through a ref
  // so this early memo (identity rule) keeps a stable callback
  const acceptFlowRef = useRef<(ids: number[]) => void>(() => {});
  // (§4.31): the card handlers are ONE memo — identity changes only
  // when their inputs do (never per hover, never per selection change:
  // sel/hover/sections are read through refs), which is what lets
  // memo(FaceCard) skip untouched cards
  const gridHandlers = useMemo(() => ({
    faces: facesById,
    persons: personsById,
    onContextMenu: faceMenu,
    onToggle: toggle,
    onSelectOne: selectOnly,
    onRangeSelect: rangeSelect,
    onOpen: (id: number) => {
      const f = facesById.get(id);
      // opening focus mode is a view-context change; §4.19/#450:
      // the double-click is a plain-click selection act — selectOnly
      // makes the card the whole selection and anchors the right pane
      // on the face's person (rule 57; NULL keeps the previous
      // anchor), a split on the same image stays open (§4.15) — and
      // the #428 reveal scrolls the card into view in the grid below
      // the image (the roll's own poll holds the place)
      if (f)
        confirmContext(() => {
          selectOnly(id);
          setSplitImageId(f.image_id);
          setRectReveal(id);
        });
    },
    onToggleMany: toggleMany,
    onPrimary: doPrimary,
    onRefcrop: doRefcrop,
    // §4.14 scope model: the card's glyphs are immediate, CARD-scoped
    // actions — the selection is never widened or narrowed by them
    // (bottom-bar/keys never confirm, Q2/Q9)
    onReject: (id: number) => doReject([id]),
    // §4.58: Delete is PERMANENT — the card's Delete discards the
    // card's face (§4.14 scope model), the cluster header's runs the
    // whole group (§4.42 parity); both are the one doDelete command, no
    // confirmation dialog (§4.30)
    onDelete: (id: number) => doDelete([id]),
    // (§4.42): ✓ on the card (the card itself, bar semantics) and
    // ✓/✕ on the cluster header (the whole group)
    onAccept: (id: number) => acceptFlowRef.current([id]),
    onAcceptGroup: (ids: number[]) => acceptFlowRef.current(ids),
    onRejectGroup: (ids: number[]) => doReject(ids),
    onDeleteGroup: (ids: number[]) => doDelete(ids),
    // §4.62: the cluster header's ⇄ — this sub-cluster's eligible
    // pending faces only (the backend re-checks the rest)
    onRematchGroup: (ids: number[]) =>
      doRematch(rematchableFaceIds(ids, facesById, personsById)),
    // the grid's only editable surface — one dialog. (§4.14 scope
    // model / §4.24): the card's ✎ opens the dialog at Card scope;
    // the context menu's Edit… keeps the selection-wins scope
    onEditCard: (id: number) => openEdit("card", { card: id }),
    onEditGroup: (ids: number[]) => openEdit("group", { group: ids }),
    // (rule 34) + the face-drag handlers are the
    // identity-stable callbacks from useFaceDrag (co-tested) — they read
    // the live payload through refs, so the grid memo never churns while
    // a drag is in flight
    onFaceDragStart,
    onFaceDragEnd,
    onFaceDragOver,
    onFaceDragLeave,
    onFaceDropOnCard,
  }), [facesById, personsById, faceMenu, toggle, selectOnly, rangeSelect,
      toggleMany, doPrimary, doRefcrop, doReject, doDelete, doRematch, openEdit,
      confirmContext, onFaceDragStart, onFaceDragEnd, onFaceDragOver,
      onFaceDragLeave, onFaceDropOnCard]);

  // one section per person over an image's faces — the Rolls image
  // detail and the focus-mode film roll share it (§4.44: the rule
  // is the pure sectionsForImage; this is the identity-stable wrapper)
  const sectionsForImage = useCallback(
    (imgId: number): Section[] => sectionsForImageOf(snap, personsById, imgId, faceFilter),
    [snap, personsById, faceFilter]
  );

  // (§4.31): memoised — computed once per snapshot/view/person/focus
  // change (sectionsForImage is a stable useCallback, so the memo holds),
  // never per render. §4.44: the grouping rules are the pure
  // buildSections (sections.ts, co-tested); App owns only the identities.
  // (F-H3): the person inputs are value-gated through
  // sectionsPersonKey — in Review the derivations never read the anchor,
  // so the memo keys on null there and a verdict advance / tree select
  // rebuilds nothing (section objects survive referentially, the
  // O(total faces) regroup stays out of the verdict path). The
  // grouping reads the COMMITTED descriptions — a direct commit
  // regroups on the fresh snapshot.
  const sectionsPerson = sectionsPersonKey(mode, personId);
  const sectionsPersonObj =
    sectionsPerson != null ? personsById.get(sectionsPerson) ?? null : null;
  const sections: Section[] = useMemo(
    () =>
      buildSections({
        snap,
        mode,
        imageId,
        personId: sectionsPerson,
        selectedPerson: sectionsPersonObj,
        faceSims,
        facesById,
        clusterGroup,
        treeOrder: gridTreeOrder,
        faceFilter,
        sectionsForImage,
      }),
    [snap, mode, imageId, sectionsPerson, sectionsPersonObj, faceSims,
     facesById, clusterGroup, gridTreeOrder, faceFilter, sectionsForImage]
  );
  sectionsRef.current = sections;
  // the measured-height prefix — shared with FaceGrid (the spacer
  // + window offsets) and the window derivation below
  const sectionPrefix = useMemo(
    () => estimatePrefix(sections, sectionHeights),
    [sections, sectionHeights]
  );
  // the poll/RO/scroll callbacks read the CURRENT prefix through a
  // ref — they are subscribed to the shared clock, not re-created per
  // render, and a stale prefix would derive the window over old heights
  const sectionPrefixRef = useRef(sectionPrefix);
  sectionPrefixRef.current = sectionPrefix;
  // the window is anchored to the SECTIONS, not to the scroll place —
  // a sections change (a mode switch, a verdict regroup, an image detail)
  // re-derives the window around the current scroll place; the stale
  // window from the previous surface would otherwise leave the centre
  // pane empty (observed on the post-merge person view).
  const lastSectionsRef = useRef<Section[] | null>(null);
  useLayoutEffect(() => {
    // re-derive ONLY on a sections change. A height-only update (a
    // measurement settling over an estimate) must NOT slide the window:
    // the shrink of the prefix under a stationary scrollTop would move the
    // DOM out from under the reader (the C59 −88 px re-anchor drift). The
    // current window already covers the viewport + prefetch with margin
    // (≥ GRID_MOUNT_INITIAL sections), so it stays valid until the next
    // scroll or surface change re-derives it.
    if (lastSectionsRef.current === sections) return;
    lastSectionsRef.current = sections;
    const el = centerScroll.ref.current;
    const scrollTop = el?.scrollTop ?? 0;
    const viewportH = el?.clientHeight ?? 600;
    applyWindow(
      windowForScroll(
        scrollTop,
        viewportH,
        sections,
        undefined,
        undefined,
        sectionHeights,
        sectionPrefix // fresh for these deps — the memo and the
        // effect key on the same (sections, sectionHeights)
      )
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sections, sectionHeights, applyWindow]);
  sectionsForImageRef.current = sectionsForImage;
  // the focus film-roll sections — memoised per split image (the
  // inline sectionsForImage(splitRow.id) built a fresh array identity on
  // every App render, defeating memo(FaceGrid))
  const splitSections = useMemo(
    () => (splitImageId != null ? sectionsForImage(splitImageId) : []),
    [sectionsForImage, splitImageId]
  );
  // #451: BOTH full-image film rolls are NOT windowed — FaceGrid renders
  // every card of the image in one flat horizontal strip (`flat`) on
  // either surface, so there is no window state, no measured heights and
  // no scroll clock to derive for them.

  // #428/#450/#451 — the reveal, BOTH full-image surfaces (the focus
  // split and the Rolls image detail carry the same flat strip): the
  // card is always mounted; the reveal just scrolls it into view
  // (horizontal — `nearest` on both axes; on the detail surface
  // `block: nearest` rides the centre scroller, where the strip sits
  // under the image). No hold is armed: there is no window/measurement
  // churn to settle. Only one surface is ever open (the render branches
  // on splitRow first).
  useLayoutEffect(() => {
    if (rectReveal == null || (splitImageId == null && imageId == null)) return;
    document
      .querySelector(`[data-face-id="${rectReveal}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    setRectReveal(null);
  }, [rectReveal, splitImageId, imageId]);

  // §4.30 — Review mode: accept advances the context; person and
  // focus mode route to the plain accept (context only ever moves by the
  // user's own hand there). The plan comes from the pre-accept sections,
  // which stay valid across the refresh — see reviewFlow.ts.
  // the gate + mode routing + advance dance are the pure
  // routeAccept/reviewScope (commit.ts, co-tested); App binds the mark,
  // the verdict mutate and the focus follow in the same order.
  const acceptAndNext = useCallback(
    async (ids: number[], opts?: { anchor?: boolean }) => {
      if (!snap) return;
      // #539: while a full image is open the anchor follows the acted
      // face (the verdicts never change person_id, so the pre-mutation
      // owner read is the owner); commitEdit passes anchor: false —
      // its follow block already anchored on the post-commit owner,
      // and this read would see the stale pre-commit owner map.
      if (opts?.anchor !== false) anchorOnActedFace(ids);
      const route = routeAccept(
        mode,
        ids,
        lastSelRef.current,
        hoverRef.current,
        sections
      );
      // #480 D2: accept confirms every face, rejected included — the
      // rejected-only inert guard is retired (a bin face's ✓ confirms
      // its link as-is; an assignment is the claim route, §4.35)
      if (route.kind === "plain") {
        // §4.40 + reopened: the lock is the mode —
        // no any-view widening; the plain path applies only OUTSIDE Review
        // (a focus/rolls split is then its own context)
        await verdictMutate(
          () => api.acceptFaces(ids),
          ids,
          "confirmed",
          true
        );
        return;
      }
      // #459: the hand-over walks the #447 step list (the tree display
      // order — the same list ‹ › steps); the grid's sections follow the
      // tree's display order too (#464), but the step list is the
      // filter-pruned sequence the advance reaches, so the selection,
      // the anchor, the reveal and the toolbar index always agree; the
      // step list is read at event time through the ref (the identity
      // rule)
      const plan = acceptAdvancePlan(
        sections,
        reviewStepIdsRef.current,
        route.actedKey,
        ids
      );
      // The selection rewrite / scroll-to-next must not run
      // unconditionally — a failed accept (error toast from mutate) would
      // wipe the selection and point the cursor at a plan built from
      // pre-failure state. Everything below runs only on success.
      // commitEdit runs the field writes before calling
      // this — each its own mutate; a mid-run failure just toasts.)
      // #459: a full accept can drain the anchor — arm the drain
      // advance (the resolve effect lands the anchor on the same
      // hand-over target); #539: not while a full image is open —
      // anchorOnActedFace above owns the anchor there instead.
      armDrainAdvanceForFaceAction();
      const ok = await verdictMutate(
        () => api.acceptFaces(ids),
        ids,
        "confirmed",
        false
      );
      if (!ok) return;
      // (#459): the anchor move — when the accept drained the anchor —
      // is the drain advance's (armed above). The section-level advance
      // below moves the SELECTION and the reveal.
      const { selection, reveal } = reviewScope(plan);
      setSel(new Set(selection));
      if (reveal != null) {
        // post-commit reveal — the layout effect below grows the
        // mounted prefix to the target section first, then scrolls
        // (replaces the frame-dependent double-rAF, which could never
        // reach an unmounted card)
        setRevealFace(reveal);
      }
    },
    [
      snap,
      mode,
      sections,
      verdictMutate,
      // facesById is read via facesByIdRef (identity rule) — not a dep
      // lastSelRef (useSelectionState's stable member) + setSel
      // (a stable useState setter)
      lastSelRef,
      setSel,
      armDrainAdvanceForFaceAction,
      anchorOnActedFace,
    ]
  );

  // (rule 57): no person-exhausted fall-through —
  // a verdict that drains the displayed person leaves the pane on it
  // (the person view simply shows fewer/no matching faces; the tree
  // badges tell the story). No mark, no advance, no navigation.

  // §4.24 — the direct-commit engine. The dialog
  // opening half (prefillFor/openEdit) lives above faceMenu, which needs
  // it too. the routing is the PURE plan (commit.ts, co-tested);
  // App binds it to the IPC in plan order.
  const stageOps = useCallback(
    async (st: Stage): Promise<Delta[]> => {
      const deltas: Delta[] = [];
      for (const a of planStageOps(st, facesById, personsById)) {
        switch (a.kind) {
          case "info":
            setInfo(a.msg);
            break;
          case "assign":
            deltas.push(await api.assignPerson(a.ids, a.name, a.group));
            break;
          case "setPersonGroup":
            deltas.push(await api.setPersonGroup(a.personId, a.group));
            break;
          case "setDescription":
            deltas.push(await api.setFaceDescriptions(a.ids, a.desc));
            break;
        }
      }
      return deltas;
    },
    [facesById, personsById]
  );

  /** §4.24 — the DIRECT commit: the dialog's field stages
      write the DB through the #77 routing, #307's note ops and #181's
      group-list edits ride along, then the chosen scope is accepted (the
      §4.30 advance in Review; bar/keys: selection or cursor-as-target).
      There is no pending set any more: a failed field write surfaces its
      error toast, lands the deltas that did apply and leaves the rest
      to the user (the field writes are idempotent — reopening the dialog
      and Accepting again retries them). #259: the plan (the scope) is
      the pure commit.ts core; App binds the sequencing. */
  const commitEdit = useCallback(
    async (stages: Stage[], acceptIds: number[], groupOps: GroupOp[]) => {
      const { acceptScope } = planEditCommit(stages, acceptIds);
      // collect the commit's deltas — they carry the fresh
      // face→owner mapping (the claim/merge moves faces between persons),
      // so the group ops below need no full snapshot re-fetch.
      const deltas: Delta[] = [];
      // the plan's deltas apply in order against the live stamp
      // (`applyDeltas` — a drifted/base-stale delta is one full refresh)
      const flush = () => applyDeltas(deltas);
      try {
        for (const st of stages) {
          deltas.push(...(await stageOps(st)));
        }
      } catch (e) {
        // the applied prefix is in and lands; the error toast carries
        // the failure — there is no staged remainder to re-run
        setError(`Edit commit failed: ${e}`);
        await flush(); // land the deltas that did apply
        return;
      }
      // the person-note ops — per DISTINCT owner, resolved
      // AFTER the field writes (the deltas above carry the fresh
      // face→owner mapping, so a same-commit assignment lands the note
      // on the surviving/created person). A failed write surfaces but
      // does not abort the rest (the groupOps pattern).
      for (const op of planNoteOps(stages, deltas, facesById, personsById)) {
        try {
          deltas.push(await api.setPersonNote(op.personId, op.note));
        } catch (e) {
          setError(String(e));
        }
      }
      // (§4.38): the dialog's group-LIST edits — the name has
      // landed, so the scope's faces now name the SURVIVING person (the
      // merge target when the name was taken, the renamed/created one
      // otherwise); the owner comes from the commit's deltas (fresh) or
      // the pre-existing snap for untouched faces
      if (groupOps.length > 0) {
        const owners = ownersForGroupOps(acceptScope, deltas, facesById);
        // ONE call per op over ALL owners (the command is
        // per-person independent) — no refresh per call; the accept
        // below lands exactly one delta for the whole action. A failed
        // op surfaces the error toast and does not abort the rest. A
        // merge may have deleted some owners — one existing owner still
        // applies the op for all (per-owner calls would toast on each
        // deleted one).
        for (const op of groupOps) {
          try {
            deltas.push(await api.movePersonsBetweenGroups(owners, op.from, op.to));
          } catch (e) {
            setError(String(e));
          }
        }
      }
      // land the field + group-op deltas locally, then the accept
      // delta lands through acceptAndNext's mutate. A drifted delta falls
      // back to one full refresh.
      await flush();
      // #499: the faces-grid commit can move the anchored person's
      // faces to another person (assign to a known/new person, merge)
      // — the right pane follows the edited faces to their new owner,
      // like the pane's own rename-merge re-anchors. In Review the
      // drain-advance owns the anchor (§4.30) and in Person mode the
      // anchor stays with the initially selected person (#532) — both
      // are left alone.
      // `facesById` is still the pre-commit map here (the flush's
      // setSnap has not re-rendered yet) — exactly what the follow
      // decision needs to tell pre-commit from post-commit owners.
      if (modeRef.current !== "person" && isFullImageOpen()) {
        // #539: a full image is open — the anchor follows the acted
        // face, not the mode's follow rule; the post-commit
        // owner comes from the commit deltas (latest wins) or the
        // pre-commit map when the commit left the owner untouched.
        // Person mode stays strict (#532): no follow at all.
        const owner = ownerAfterEdit(stages, deltas, facesById);
        if (owner != null && owner !== personIdRef.current) setPersonId(owner);
      } else if (followAfterEditMode(modeRef.current)) {
        const follow = paneFollowAfterEdit(personIdRef.current, stages, deltas, facesById);
        if (follow != null) setPersonId(follow);
      }
      // a committed description REGROUPS
      // the Description grid on the fresh snapshot — the scroll place is
      // stale post-regroup (the face lands in its new section), so the
      // first committed face is revealed: the window mounts its section
      // and the view scrolls to it — the grow-then-scroll contract (the
      // commit IS the regroup). Gated to the surface where the
      // description drives the grouping (person Description mode) —
      // elsewhere the commit cannot move the card.
      if (mode === "person" && clusterGroup === "description") {
        const st = stages.find((s) => s.desc !== undefined);
        if (st != null && st.faceIds[0] != null) setRevealFace(st.faceIds[0]);
      }
      // anchor: false — the follow block above already anchored on
      // the post-commit owner (#539); acceptAndNext's own anchoring
      // would read the stale pre-commit owner map.
      await acceptAndNext(acceptScope, { anchor: false });
      // (§4.24): signal the stay-open rebase — the effect below
      // recomputes the (still-mounted) dialog's prefills from the fresh
      // snapshot; a no-op when the dialog closed (the Accept button)
      setRebaseTick((t) => t + 1);
    },
    // refresh removed — the body only lands deltas locally (flush)
    // and through acceptAndNext's mutate
    [acceptAndNext, stageOps, applyDeltas, facesById, personsById,
     mode, clusterGroup, isFullImageOpen]
  );

  // (§4.24): the accept-but-stay-open rebase. Runs after the render
  // that landed the commit's deltas, so prefillFor reads the fresh
  // faces/persons — the group prefill (and through it the group list)
  // then reflects the person the scope just landed on. The dialog's own
  // re-base effect picks the new prefills up and flows them into
  // every field (the dialog reset its touched flags on the stay commit)
  useEffect(() => {
    if (rebaseTick === 0) return;
    setEdit((prev) =>
      prev == null
        ? prev
        : {
            ...prev,
            prefills: {
              card: prefillFor(prev.card),
              group: prefillFor(prev.group),
              selection: prefillFor([...selRef.current]),
            },
          }
    );
    // prefillFor/selRef are stable (useCallback [] / latest-value
    // ref) — the tick is the only trigger
  }, [rebaseTick, prefillFor, selRef]);

  // §4.42 — accept a scope EXACTLY like the bar accepts the
  // selection: the accept (+ the §4.30 advance in Review). The ref just
  // bridges the definition order (faceMenu above, acceptAndNext below).
  acceptFlowRef.current = (ids: number[]) => void acceptAndNext(ids);

  // (rule 45): the bar's verdicts disable while any selected face
  // is in flight (its optimistic flip / delta is pending)
  const barInFlight = useMemo(
    () => [...sel].some((id) => inFlight.has(id)),
    [sel, inFlight]
  );

  // §4.62: the selection's eligible pending faces — the rule bar's ⇄
  // count and scope (the backend re-checks the rest)
  const rematchSelIds = useMemo(
    () => rematchableFaceIds([...sel], facesById, personsById),
    [sel, facesById, personsById]
  );

  // #480 (§4.2): how many selected faces sit on a known, named
  // person — the rule bar's ✕ greys out when none are (reject is a
  // decision about a positive identity claim; the backend skips the
  // rest per face — defence in depth for mixed selections)
  const rejectableSelCount = useMemo(
    () =>
      [...sel].filter((id) => {
        const f = facesById.get(id);
        const p = f?.person_id != null ? personsById.get(f.person_id) : undefined;
        return p != null && isKnownPersonName(p.name);
      }).length,
    [sel, facesById, personsById]
  );

  // person stepping: ‹ › and ← → walk the persons in the tree's
  // current (filtered) display order (stepIds/stepIdx declared early —
  //); the shortcut set is listed in the settings popover
  // shared cursor position for the cursor-as-target rules ()
  const mouseRef = useRef({ x: -1, y: -1 });
  // (§4.25): the LAST anchored person's position in the current step
  // list — the step base when the anchor has left the list (stepIdx -1,
  // e.g. a verdict drained it and §4.10 pruned it under the New filter) and
  // the cursor hit missed (the cursor is over the ‹ › buttons themselves).
  // Updated wherever the anchor lands, so every selection path feeds it.
  const lastStepPosRef = useRef(-1);
  useEffect(() => {
    if (personId == null) return;
    const i = stepList.indexOf(personId);
    if (i !== -1) lastStepPosRef.current = i;
  }, [personId, stepList]);
  const stepPerson = useCallback(
    (dir: 1 | -1) => {
      // cursor-as-target (§4.25): with no selected person the
      // person under the mouse cursor anchors the step (mouseRef is the
      // same ref object every render, so this closure never goes stale)
      let cursorIdx = -1;
      if (stepIdx === -1) {
        const el = document.elementFromPoint(
          mouseRef.current.x,
          mouseRef.current.y
        );
        const v = el
          ?.closest("[data-person-id]")
          ?.getAttribute("data-person-id");
        cursorIdx = v == null ? -1 : stepList.indexOf(parseInt(v, 10));
      }
      // (§4.25): the base chain — anchored position, cursor, last
      // anchored position (clamped), else the start/end fallback below
      const base = stepBase(stepIdx, cursorIdx, lastStepPosRef.current, stepList.length);
      const next =
        base === -1
          ? dir === 1
            ? 0
            : Math.max(stepList.length - 1, 0)
          : Math.min(Math.max(base + dir, 0), stepList.length - 1);
      const id = stepList[next];
      if (id == null) return;
      // attention shifted to the new person: the full image ends
      // whether they appear in it or not (§4.15, same rule as a tree-row
      // select; the relevance check dropped) — stepping is a
      // context change (drop-or-accept with a live set)
      confirmContext(() => {
        if (splitImageId != null) setSplitImageId(null);
        setPersonId(id);
        // (§4.40): Review is sticky — stepping advances the anchor
        // INSIDE Review; the mode switch runs only from another mode
        // (the Rolls/Person tab clicks are the only Review exit)
        if (mode !== "review") switchMode("person");
        // #447 — the centre grid follows the step: the re-anchor reveal
        // (grow-then-scroll + hold, the same idiom as the tree select)
        // keeps the toolbar index and the visible place in agreement. A
        // stepped person with no pending section has no `rev-<pid>` section
        // and the reveal is an informed no-op, never a blank pane. The face
        // SELECTION is untouched — a step is a pure place change.
        if (mode === "review") setReanchor({ pid: id });
        setImageId(null);
        // (#485): a step onto a different person closes the pane —
        // guarded; onto the same person it stays
      }, id !== personId);
    },
    [stepIdx, stepList, splitImageId, confirmContext, mode, personId, switchMode]
  );
  // #431 — the person view's cluster stepper. ‹ › / ← → walk the
  // anchored person's sections (clusters): the counter is the cluster
  // position, stepping scrolls the grid to the neighbouring section and
  // marks it current. Reset to the first cluster when the anchor moves;
  // clamped when the grouping changes the section count. Review keeps
  // stepping persons (stepPerson above); Rolls keeps stepping images.
  useEffect(() => {
    setClusterIdx(0);
  }, [personId]);
  useEffect(() => {
    setClusterIdx((i) =>
      sections.length === 0 ? 0 : Math.min(i, sections.length - 1)
    );
  }, [sections.length]);
  const stepCluster = useCallback(
    (dir: 1 | -1) => {
      const count = sections.length;
      if (count === 0) return;
      const base = Math.min(Math.max(clusterIdx, 0), count - 1);
      const next = Math.min(Math.max(base + dir, 0), count - 1);
      setClusterIdx(next);
      setClusterReveal(sections[next].key);
    },
    [clusterIdx, sections]
  );
  // the stepper's display values + the current section's highlight key
  // (person view only — the grid marks the section the stepper points at)
  const clusterCount = mode === "person" ? sections.length : 0;
  const clusterPos = clusterCount > 0 ? Math.min(clusterIdx, clusterCount - 1) : 0;
  const currentKey =
    mode === "person" ? sections[clusterPos]?.key ?? null : null;
  // §4.41 — the empty state says what to do next. #471: the status
  // filter prunes the grid, so it CAN empty a view that holds faces —
  // the grid then shows the filter's own guidance instead of the bare
  // message (Review under New/All keeps "nothing new": its pending set
  // is unchanged there, §4.10). The faceless shell (total 0) keeps its
  // hint — a filter cannot explain it (#431: the person stepper steps
  // clusters, so the faceless hint drops its "click ›" clause).
  // Everywhere else the bare message stays (the grid falls back when
  // the hint is undefined).
  const emptyHint =
    mode === "person" && selectedPerson && selectedPerson.counts.total === 0
      ? FACELESS_SHELL_HINT
      : sections.length === 0 &&
          faceFilter !== "all" &&
          !(mode === "review" && faceFilter === "provisional")
        ? STATUS_FILTER_EMPTY_HINT
        : mode === "review" && sections.length === 0
          ? NO_PENDING_HINT
          : undefined;
  // section under the mouse cursor: Ctrl-G must work with the
  // cursor anywhere inside a group, without a prior click/hover on one
  // of its cards — the cursor position is tracked, the DOM resolves it
  useEffect(() => {
    // one delegated listener feeds BOTH the cursor-as-target
    // shortcuts (hoverRef) and the card ↔ overlay-rect highlight
    // (data-sync-hover) — no React state, no re-render per hover
    let last: number | null = null;
    const sync = (id: number | null) => {
      if (id === last) return;
      if (last != null)
        document
          .querySelectorAll(`[data-face-id="${last}"], [data-overlay-face="${last}"]`)
          .forEach((el) => el.removeAttribute("data-sync-hover"));
      if (id != null)
        document
          .querySelectorAll(`[data-face-id="${id}"], [data-overlay-face="${id}"]`)
          .forEach((el) => el.setAttribute("data-sync-hover", ""));
      last = id;
      hoverRef.current = id;
    };
    const recompute = () => {
      const el = document.elementFromPoint(mouseRef.current.x, mouseRef.current.y);
      const hit = el?.closest?.("[data-face-id],[data-overlay-face]") as HTMLElement | null;
      const raw =
        hit?.getAttribute("data-face-id") ?? hit?.getAttribute("data-overlay-face");
      sync(raw == null || Number.isNaN(parseInt(raw, 10)) ? null : parseInt(raw, 10));
    };
    // at most one recompute per frame — elementFromPoint plus the
    // querySelectorAll pair must not run per raw mousemove/scroll event
    let raf = 0;
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        recompute();
      });
    };
    const move = (e: MouseEvent) => {
      mouseRef.current = { x: e.clientX, y: e.clientY };
      schedule();
    };
    window.addEventListener("mousemove", move);
    // scrolling moves cards under a stationary pointer (mouseenter-equivalent)
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("scroll", schedule, { capture: true } as EventListenerOptions);
      cancelAnimationFrame(raf);
      sync(null);
    };
  }, []);
  const sectionUnderCursor = (rendered: Section[]): Section | undefined => {
    const el = document.elementFromPoint(mouseRef.current.x, mouseRef.current.y);
    const key = el
      ?.closest("[data-section-key]")
      ?.getAttribute("data-section-key");
    return key ? rendered.find((s) => s.key === key) : undefined;
  };
  // the hot keydown listener + Esc stack are the useAppKeys hook
  // (src/appKeys.ts) — the ONE input object, stored once per render
  useAppKeys(
    {
      overlayCount,
      sections,
      sectionsForImage,
      sectionUnderCursor,
      sel,
      splitImageId,
      imageId,
      mode,
      toggle,
      toggleMany,
      changeSel,
      acceptAndNext,
      doReject,
      // #498: the E/D/Alt-R/Alt-F chords — the face scope is the
      // selection (else the hovered / last-selected card); D with no
      // face scope soft-deletes the open person, Shift-D hard-deletes
      // it (only a deleted person purges — the guard lives here)
      doDelete,
      openEdit,
      doRevert,
      openFullImageFace: (faceId) => {
        const f = facesByIdRef.current.get(faceId);
        if (!f) return;
        confirmContext(() => {
          setSplitImageId(f.image_id);
          if (f.person_id != null) setPersonId(f.person_id);
        }, f.person_id != null && f.person_id !== personIdRef.current);
      },
      openPersonId: personId,
      removeOpenPerson: () => {
        if (personId != null) doRemovePersons([personId]);
      },
      hardDeleteOpenPerson: () => {
        if (personId == null) return;
        if (personsById.get(personId)?.state === "deleted") doHardDeletePersons([personId]);
        else setInfo("Hard delete only applies to deleted persons");
      },
      stepPerson,
      stepCluster,
      stepImage,
      stepSplitImage: (d) => stepSplitImageRef.current(d),
      // (#497): no `imageFaceIds` — Ctrl-A reads the filter-pruned
      // `sectionsForImage` scope; the unfiltered scope lives on the
      // image-area context menu only (#488)
      // #449 (§4.63): the Rolls image-selection keyboard twin —
      // Ctrl-A selects the branch's grid listing, Ctrl-U clears it
      rollsBrowse,
      branchImageIds: branchThumbs.images.map((x) => x.id),
      changeImgSel: setImgSel,
    },
    {
      hoverRef,
      lastSelRef,
      // (#564): Esc is the ← person button's twin — the same return
      // (the open-time anchor), not a bare dismissal
      closeSplit: closeSplitRestore,
    }
  );

  const pendingCount = useMemo(
    () => snap?.faces.filter((f) => f.link_status === "provisional").length ?? 0,
    [snap]
  );

  // (§4.41): the top bar's DB-wide status totals — an overview of
  // the whole database, independent of mode/filter/selection; one pass
  // per refreshed snapshot so every verdict lands (memoised)
  const statusTotals = useMemo(() => {
    const t = { provisional: 0, confirmed: 0, rejected: 0 };
    for (const f of snap?.faces ?? []) {
      if (f.link_status === "provisional") t.provisional++;
      else if (f.link_status === "confirmed") t.confirmed++;
      else if (f.link_status === "rejected") t.rejected++;
    }
    return t;
  }, [snap]);

  // ------------------------------------------------- Merge Similar Persons

  // §4.44 round 2 stage 5: the merge engine — the triage
  // state, the shared §4.28 confirmation, the face-level path, the
  // refusals/no-ops, the one-transaction assign_person merges and the
  // re-anchor (useMergeFlow.ts, co-tested). The view reactions are
  // injected deps; the callbacks churn only at the rate their deps change.
  const {
    mergeOpen,
    mergeAnchor,
    mergeInto,
    setMergeInto,
    mergeGroups,
    setMergeGroups,
    mergedTargetIds,
    openMergeGroups,
    confirmMergeGroups,
    faceMerge,
    setFaceMerge,
    openMergeDialog,
    openMergeSimilar,
    closeMergeDialog,
    saveMergeSettings,
    openMergeInto,
    confirmMerge,
    onFacesDropped,
    confirmFaceMerge,
    renamePersons,
    applyGroupToSelection,
  } = useMergeFlow({
    snap,
    personsById,
    mutate,
    refresh,
    setInfo,
    setError,
    setPersonId,
    setImageId,
    setMode: switchMode,
    clearFaceDrag,
    openEdit,
    modeRef,
  });

  // the face lists are memoised — an inline `snap.faces.filter(...)`
  // per render would hand FaceOverlay a fresh array every time; with
  // stable identities memo(FaceOverlay) can skip when only unrelated
  // state moved. The image rows and the rule-46 roll steps are the
  // hoisted memos above (§4.44 round 2 / detailView.ts, #486).
  const focusFaces = useMemo(
    () => (splitRow ? facesOfImage(snap, splitRow.id) : []),
    [snap, splitRow]
  );
  const detailFaces = useMemo(
    () => (imgRow ? facesOfImage(snap, imgRow.id) : []),
    [snap, imgRow]
  );
  // the Rolls BROWSING toolbar's position in the selected branch's
  // list — the full-image bars use rollStep/splitRollStep instead
  const imgStepIdx = useMemo(
    () => stepIndexIn(branchThumbs.images, imageId),
    [branchThumbs, imageId],
  );
  // a full image is up on either surface: the
  // card-double-click split (focus pane) or the Rolls image detail.
  // While it is, the centre's own toolbar does not render: the single
  // bar above the image carries the shared image-step cluster
  const fullImageOpen = fullImageOpenFor(splitRow, mode, imageId, imgRow);
  // the focus bar's IMAGE step (rule 46/#486): the open image's own
  // roll, the same rule as the Rolls detail. One step opens the
  // neighbouring image; the view STAYS in full-image mode and at the
  // roll's ends the step is a no-op — arrows and ← → share the rule.
  const stepSplitImage = useCallback(
    (dir: 1 | -1) => {
      const idx = splitRollStep.pos + dir;
      if (
        splitRollStep.pos === -1 ||
        idx < 0 ||
        idx >= splitRollStep.ids.length
      ) return;
      confirmContext(() => setSplitImageId(splitRollStep.ids[idx]));
    },
    [splitRollStep, confirmContext]
  );
  stepSplitImageRef.current = stepSplitImage;

  if (noDb) {
    // (§4.36): no usable database — the first-run screen owns the
    // whole flow incl. the dialog → import-pane switch (components/
    // FirstRun.tsx, §4.44 stage 3); App routes its outcomes onto the
    // loadError/noDb/error states exactly as the inline branch did
    return (
      <>
        <FirstRun
          refresh={refresh}
          onUsable={() => setNoDb(false)}
          onBroken={(m) => setLoadError(m)}
          onError={setError}
          onEnv={() => setEnvOpen(true)}
        />
        {/* #465: the env dialog renders AFTER the first-run overlay —
            both are `.overlay` at the same z-index, so DOM order is the
            stacking order: the env dialog must come last to open ON
            TOP of the first-run screen (rule 52) */}
        {envOpen && (
          <EnvDialog
            onClose={() => setEnvOpen(false)}
            onError={setError}
            onSave={async (s) => {
              // first-run: no refresh — there is no database yet
              await api.setSettings(s);
              setInfo("environment saved — path changes take effect after a restart");
            }}
          />
        )}
      </>
    );
  }
  if (loadError) {
    return <FatalError title="Could not load database" message={loadError} />;
  }
  if (!snap) {
    return <div className="dim center-msg">loading…</div>;
  }

  return (
    <div className="app">
      {/* the top bar subtree (TopBar.tsx) — props are the existing
          values/callbacks, relocated; no behaviour change */}
      <TopBar
        mode={mode}
        pendingCount={pendingCount}
        busy={busy}
        statusTotals={statusTotals}
        personId={personId}
        imageId={imageId}
        confirmContext={confirmContext}
        setMode={switchMode}
        setImageId={setImageId}
        setSplitImageId={setSplitImageId}
        refresh={refresh}
        setError={setError}
        setHelpOpen={setHelpOpen}
        setAboutOpen={setAboutOpen}
        setSettingsOpen={setSettingsOpen}
      />

      <div className="main">
        <aside className="left" style={{ width: paneSizes.left }}>
          <PersonTree
            tree={tree}
            persons={treePersons}
            primaryRot={primaryRot}
            selectedId={personId}
            filter={filter}
            onFilter={setFilter}
            faceFilter={faceFilter}
            onFaceFilterChange={changeFaceFilter}
            collapsed={treeCollapsed}
            onSetCollapsed={toggleTreeCollapsed}
            onSelect={handleTreeSelect}
            selectedIds={selPersons}
            onRemovePersons={doRemovePersons}
            onHardDeletePersons={doHardDeletePersons}
            onRestorePersons={doRestorePersons}
            onUndeletePersons={doUndeletePersons}
            onRename={renameOrMerge}
            // §4.16 — group management: membership only, faces untouched
            onRenameGroup={renameGroupCmd}
            onDeleteGroup={deleteGroupCmd}
            onMovePersons={movePersonsCmd}
            // (§4.18): 'Add group…' on person rows — ADD a membership
            // (from='' deletes nothing, INSERT OR IGNORE files them; every
            // current group is kept); shares it with the face menu
            onAddGroup={addPersonsToGroup}
            onError={setError}
            onOpenMerge={openMergeDialog}
            onMergeInto={openMergeInto}
            // (rule 34): face drags from the centre pane — merge
            // into the dropped person (validation + dialog in App)
            faceDragIds={faceDrag}
            // acceptance in the tree reads this ref at event time
            faceDragRef={faceDragRef}
            onDropFaces={onFacesDropped}
            onRenameSelection={renamePersons}
            onSelectPending={selectPendingFaces}
            // §4.62/#446 — rematch the selected persons' pending faces
            // (UnknownN or named)
            onRematchPersons={doRematchPersons}
          />
        </aside>
        <div
          className="v-divider"
          role="separator"
          aria-orientation="vertical"
          aria-valuetext={`${paneSizes.left}px`}
          tabIndex={0}
          data-owns-keys
          onKeyDown={(e) => dividerKey(e, "left")}
          onMouseDown={startDrag("left")}
          onDoubleClick={() => setPaneSizes((s) => ({ ...s, left: 250 }))}
          title="drag to resize, double-click to reset, arrow keys to adjust"
        />

        <main
          className={splitRow ? "center focus" : "center"}
          // §4.39: browsing Rolls — the centre holds its explicit
          // width (default = the left pane's); the right pane flexes
          style={rollsBrowse ? { width: rollCenterPx, flex: "none" } : undefined}
        >
          {/* browsing Rolls renders no centre toolbar at
              all — no nav cluster (person stepping always lands in
              Person — it used to yank a rolls browser away), no seg
              (§4.9); the grid gets the pane's full height. #275 (rule
              46 refined): a FULL IMAGE is up with its OWN single bar —
              path, the mode's ‹ n/m › cluster, rotation, close/back —
              so no centre toolbar renders while one is open */}
          {!fullImageOpen && (mode !== "rolls" || imageId != null) ? (
            // the centre toolbar subtree (CenterToolbar.tsx)
            <CenterToolbar
              mode={mode}
              branchImageCount={branchThumbs.images.length}
              imgStepIdx={imgStepIdx}
              stepIds={stepList}
              stepIdx={stepIdx}
              clusterGroup={clusterGroup}
              stepImage={stepImage}
              stepPerson={stepPerson}
              clusterCount={clusterCount}
              clusterIdx={clusterPos}
              stepCluster={stepCluster}
              setClusterGroup={setClusterGroup}
              // (rule 54): the one-deep back — rendered only while
              // the saved view is live
              onBack={returnView != null ? centreBack : undefined}
            />
          ) : null}
          {/* the bar is the pane's real header — only the area below
              it scrolls, so no section content can ever pass above it */}
          <div
            className="center-scroll"
            ref={centerScroll.ref}
            onScroll={onCenterScroll}
          >
          <div className={splitRow ? "center-focus" : undefined}>
            {splitRow ? (
              // §4.19 — full-image focus mode: the annotated image
              // takes the pane's full width, a film roll below shows only
              // this image's faces; the regular grid returns when the mode
              // ends (return/Esc, §4.15 selection move, explicit navigation)
              <div className="focus-pane">
                {/* the ONE full-image bar (focus surface) — the
                    shared image-roll stepper (rule 46/#486); the #123
                    dialog lives in stepSplitImage/close */}
                <FullImageBar
                  img={splitRow}
                  step={stepSplitImage}
                  canPrev={splitRollStep.pos !== -1 && splitRollStep.pos > 0}
                  canNext={
                    splitRollStep.pos !== -1 &&
                    splitRollStep.pos < splitRollStep.ids.length - 1
                  }
                  total={splitRollStep.ids.length}
                  pos={splitRollStep.pos}
                  onRotate={(d) => rotateImg(splitRow.id, d)}
                  onFlip={(axis) => flipImg(splitRow.id, axis)}
                  onExport={() => openExport(splitRow.id)}
                  close={
                    // (#564): the RETURN control — like the Rolls
                    // detail's *← rolls*: closing hands the right pane
                    // back to the person the image was opened on
                    // (closeSplitRestore — the open-time anchor, §37)
                    <button
                      className="secondary"
                      onClick={closeSplitRestore}
                      title="back to person"
                    >
                      ← person
                    </button>
                  }
                />
                <div className="focus-image">
                  <FaceOverlay
                    imageId={splitRow.id}
                    width={splitRow.width}
                    height={splitRow.height}
                    faces={focusFaces}
                    sel={sel}
                    onRectClick={rectClick}
                    onFaceContextMenu={faceMenu}
                    onImageContextMenu={(e) => imageAreaMenu(e, splitRow.id)}
                    rotation={splitRow.rotation}
                    inversion={splitRow.inversion}
                  />
                </div>
                <div className="film-roll">
                  <FaceGrid
                    sections={splitSections} // memoised per split image
                    sel={sel}
                    inFlight={inFlight} // (rule 45)
                    faceDropTarget={faceDropTarget}
                    // #451: ONE flat horizontal row of every card of the
                    // image — not windowed, every card mounts
                    flat
                    prefix={FLAT_NO_PREFIX}
                    {...gridHandlers}
                    primaryFaceId={displayPerson?.primary_face_id ?? null}
                  />
                </div>
              </div>
            ) : (
              <>
          {mode === "rolls" && imageId == null ? (
            <RollsPane
              images={snap.images}
              faces={snap.faces}
              root={rollRoot}
              onRootChange={changeRollRoot}
              // (§4.39): the selected branch — a header click
              // toggles AND selects; its direct images land in the
              // right-pane thumbnails
              selected={rollBranch}
              onSelect={handleRollBranch}
              // the open state — session state, survives the
              // grid round-trip that unmounts the pane
              openSet={rollOpenSet}
              onToggle={toggleRollBranch}
              // opening an image from the path filter is a full
              // view-context change — it runs through confirmContext
              // (the direct-run seam)
              onOpenImage={openThumb}
              // (§4.36): a not-yet-imported directory opens the
              // import pane in the right pane — the path-filter route is
              // always a FRESH import (clear any branch-route initial).
              // (N2): hoisted out of the JSX — an inline arrow here
              // re-rendered the whole visible roll tree on every App
              // render (memo(RollsPane) never held)
              onImportDir={onImportDir}
              // §4.36: header ⇩ / menu Re-import… route
              onReimport={reimportBranch}
              // §4.39: the per-branch recursive-grid state
              recursiveSet={rollRecursive}
              onToggleRecursive={toggleRollRecursive}
              onBranchMenu={branchMenu}
            />
          ) : mode === "rolls" && imageId != null && imgRow ? (
            <div className="image-detail">
              {/* the ONE full-image bar (Rolls detail surface) —
                  the same image-roll stepper as the focus surface
                  (rule 46/#486); the #123 dialog lives in stepImage */}
              <FullImageBar
                img={imgRow}
                rtype={imgRow.rtype}
                step={stepImage}
                canPrev={rollStep.pos !== -1 && rollStep.pos > 0}
                canNext={
                  rollStep.pos !== -1 && rollStep.pos < rollStep.ids.length - 1
                }
                total={rollStep.ids.length}
                pos={rollStep.pos}
                onRotate={(d) => rotateImg(imgRow.id, d)}
                onFlip={(axis) => flipImg(imgRow.id, axis)}
                onExport={() => openExport(imgRow.id)}
                close={
                  <button className="secondary" onClick={() => setImageId(null)}>
                    ← rolls
                  </button>
                }
              />
              <div className="image-preview">
                <FaceOverlay
                  imageId={imgRow.id}
                  width={imgRow.width}
                  height={imgRow.height}
                  faces={detailFaces}
                  sel={sel}
                  onRectClick={rectClick}
                  onFaceContextMenu={faceMenu}
                  onImageContextMenu={(e) => imageAreaMenu(e, imgRow.id)}
                  rotation={imgRow.rotation}
                  inversion={imgRow.inversion}
                />
              </div>
              {/* #451: the SAME flat horizontal film roll as the focus
                  pane — one left-to-right row of every card of the
                  image, not windowed; `.film-roll` is the strip's
                  horizontal scroller */}
              <div className="film-roll">
                <FaceGrid sections={sections} sel={sel} inFlight={inFlight}
                  faceDropTarget={faceDropTarget}
                  flat
                  prefix={FLAT_NO_PREFIX}
                  {...gridHandlers} primaryFaceId={null} />
              </div>
            </div>
          ) : (
            <FaceGrid
              sections={sections}
              sel={sel}
              inFlight={inFlight} // (rule 45)
              faceDropTarget={faceDropTarget}
              // §4.9 (#457): the accuracy row's second number —
              // person view only (the grid's flat film rolls never
              // get it: their cards span persons)
              matchAcc={matchAcc ?? undefined}
              // #548: the cluster-heading score filter — last-used
              // setting from rule 50; similarity exists only in the
              // person view (per-section availability is the grid's)
              scoreFilter={scoreFilter}
              onScoreFilterChange={handleScoreFilterChange}
              similarityAvailable={mode === "person"}
              filterScope={mode === "person" ? `person:${personId ?? "none"}` : mode}
              emptyHint={emptyHint} // guidance instead of bare "nothing to show"
              // windowed on every centre surface — the
              // thousands-of-cards surfaces mount only the window
              win={win}
              prefix={sectionPrefix}
              onMeasure={handleMeasure}
              {...gridHandlers}
              currentKey={currentKey}
              primaryFaceId={mode === "person" ? selectedPerson?.primary_face_id ?? null : null}
            />
          )}
              </>
            )}
          </div>
          </div>
        </main>

        <div
          className="v-divider"
          role="separator"
          aria-orientation="vertical"
          aria-valuetext={`${rollsBrowse ? rollCenterPx : paneSizes.right}px`}
          tabIndex={0}
          data-owns-keys
          onKeyDown={(e) => dividerKey(e, "right")}
          onMouseDown={startDrag("right")}
          onDoubleClick={() => {
            // §4.39: while browsing Rolls the divider owns the
            // CENTRE — double-click returns to the left-following default
            if (rollsBrowse) setRollCenter(null);
            else setPaneSizes((s) => ({ ...s, right: 290 }));
          }}
          title={
            rollsBrowse
              ? "drag to resize the centre (10–70% of the window), double-click to reset, arrow keys to adjust"
              : "drag to resize, double-click to reset, arrow keys to adjust"
          }
        />
        <aside
          className="right"
          // §4.39: browsing Rolls — the right pane takes the rest
          style={rollsBrowse ? { flex: "1" } : { width: paneSizes.right }}
        >
          {/* the import pane occupies the right pane while
              OPEN — hidden (display:none, still mounted + polling) by a
              branch click; the chip reveals it again. × = the explicit
              unmount semantics (poll chain stops, facility gone) */}
          {importDir != null ? (
            <div className={importPaneHidden ? "import-pane-host hidden" : "import-pane-host"}>
              {/* (§4.36): the import pane takes the right pane while
                  open; a successful run refreshes the snapshot (the new
                  faces show up in the rolls tree) */}
              <ImportPane
                dir={importDir}
                // the branch routes pre-check Re-import
                // (initial resets with the pane — see onClose)
                initial={importInitial ?? undefined}
                onClose={() => {
                  setImportDir(null);
                  setImportInitial(null);
                  setImportPaneHidden(false);
                }}
                onImported={onImported}
              />
            </div>
          ) : null}
          {(importDir == null || importPaneHidden) ? (
            <>
              {/* the reopen facility — a small chip above
                  the thumbnails re-reveals the mounted pane on the same
                  directory (log, scroll, options intact) */}
              {importDir != null && rollsBrowse ? (
                <button
                  className="import-reopen"
                  title={importDir}
                  onClick={() => setImportPaneHidden(false)}
                >
                  View the import dialog again
                </button>
              ) : null}
              {mode === "rolls" && imageId == null ? (
                // (§4.39): browsing the hierarchy → the selected
                // branch's direct images (an OPEN image falls through to
                // DetailPane — §4.37 person editing while the face work
                // is on screen)
                <RollsThumbs
                  branch={rollBranch}
                  images={branchThumbs.images}
                  hasSubBranches={branchThumbs.deeper}
                  // §4.39: the branch's recursive-grid state
                  recursive={rollRecursive.has(rollBranch)}
                  sel={imgSel.sel}
                  onClickImage={thumbClick}
                  onOpenImage={openThumb}
                  onContextMenuImage={imageMenu}
                />
              ) : (
                <DetailPane
                  person={displayPerson}
                  refcrops={refcrops}
                  snapshot={snap}
                  // (#485): the pane registers its pending-delta handle
                  // here; the pane-closing navigations guard with it
                  paneGuardRef={paneGuardRef}
                  // (§4.38/#461): the pane's ONLY commit route — Enter in
                  // any field or the Update person button: pending name
                  // (rename-merge + re-anchor), note, staged group ops,
                  // in that order
                  onUpdate={updatePerson}
                  onRemovePerson={paneRemovePerson}
                  // the anchored Merge Similar route — the
                  // §4.28 triage scoped to the pane's person
                  onMergeSimilar={openMergeSimilar}
                  // the detail-pane avatar opens the primary face's full
                  // image in focus mode — the same confirmContext path as the
                  // card double-click / "Open full image" menu entries
                  onOpenPrimary={paneOpenPrimary}
                  // the reference images are interactive — the
                  // context menu routes plus the double-click's Select
                  onSelectRefcrop={paneSelectRefcrop}
                  onOpenRefcropImage={paneOpenRefcropImage}
                  onOpenRefcropRoll={paneOpenRefcropRoll}
                  onOpenRefcropRollPath={paneOpenRefcropRollPath}
                  onRemoveRefcrop={paneRemoveRefcrop}
                  // (rule 54): the pane's Open-faces route — the
                  // centre toolbar's ← back restores the saved view
                  onOpenFaces={paneOpenFaces}
                  facesOpen={
                    mode === "person" && imageId == null && splitImageId == null
                  }
                  // §4.62 — the pane's ⇄ acts on this person's eligible
                  // pending faces (the pane computes the scope)
                  onRematchFaces={doRematch}
                  // #495 — the pane's Restore acts on this person's
                  // faces (the pane computes the scope)
                  onRestorePerson={(id) => doRestorePersons([id])}
                />
              )}
            </>
          ) : null}
        </aside>
      </div>

      <RuleBar
        count={sel.size}
        verdictInFlight={barInFlight} // (rule 45)
        rematchable={rematchSelIds.length} // §4.62 — ⇄ greys out when none are
        rejectable={rejectableSelCount} // #480 (§4.2) — ✕ greys out when none are
        onAssign={() => openEdit("selection")}
        onAccept={() => acceptAndNext([...selRef.current])}
        onReject={() => doReject([...sel])}
        onDelete={() => doDelete([...selRef.current])} // §4.58
        onRematch={() => doRematch(rematchSelIds)} // §4.62
        onRevert={() => doRevert([...selRef.current])} // §4.59
        onClear={() => changeSel(new Set())}
      />

      {/* the dialog host subtree (DialogHost.tsx) — the merge
          cluster, the Edit dialog, the chrome/guard dialogs, the context
          menu and the toasts; props are the existing values/callbacks,
          relocated; no behaviour change */}
      {/* (#485): the pane-leave dialog — a pane-closing navigation with
          a pending delta is deferred here until Update/Discard/Stay */}
      {paneLeave != null && (
        <PaneLeaveDialog
          onUpdate={paneLeaveUpdate}
          onDiscard={paneLeaveDiscard}
          onCancel={paneLeaveCancel}
        />
      )}
      <DialogHost
        snap={snap}
        mergeOpen={mergeOpen}
        mergeAnchor={mergeAnchor}
        mergeInto={mergeInto}
        mergeGroups={mergeGroups}
        mergedTargetIds={mergedTargetIds}
        faceMerge={faceMerge}
        faceAddGroup={faceAddGroup}
        exportImage={exportImage}
        edit={edit}
        helpOpen={helpOpen}
        aboutOpen={aboutOpen}
        settingsOpen={settingsOpen}
        envOpen={envOpen}
        noDb={noDb}
        confirmRemove={confirmRemove}
        confirmHardDelete={confirmHardDelete}
        confirmRestore={confirmRestore}
        restoreError={restoreError}
        confirmRemoveImages={confirmRemoveImages}
        reviewSwitchPrompt={reviewSwitchPrompt}
        menu={menu}
        sel={sel}
        selRef={selRef}
        mode={mode}
        personId={personId}
        personsById={personsById}
        facesById={facesById}
        personOptions={personOptions}
        pathOptions={pathOptions}
        descOptions={descOptions}
        error={error}
        info={info}
        saveMergeSettings={saveMergeSettings}
        openMergeGroups={openMergeGroups}
        applyGroupToSelection={applyGroupToSelection}
        renamePersons={renamePersons}
        closeMergeDialog={closeMergeDialog}
        confirmMerge={confirmMerge}
        confirmMergeGroups={confirmMergeGroups}
        confirmFaceMerge={confirmFaceMerge}
        addPersonsToGroup={addPersonsToGroup}
        commitEdit={commitEdit}
        doReject={doReject}
        doDelete={doDelete} // §4.58: the Edit dialog's Delete
        // #459: the remove confirm arms the drain advance in Review
        armDrainAdvance={armDrainAdvance}
        mutate={mutate}
        refresh={refresh}
        closeMenu={closeMenu}
        setMergeInto={setMergeInto}
        setMergeGroups={setMergeGroups}
        setFaceMerge={setFaceMerge}
        setFaceAddGroup={setFaceAddGroup}
        setExportImage={setExportImage}
        setEdit={setEdit}
        setHelpOpen={setHelpOpen}
        setAboutOpen={setAboutOpen}
        setSettingsOpen={setSettingsOpen}
        setEnvOpen={setEnvOpen}
        setConfirmRemove={setConfirmRemove}
        setConfirmHardDelete={setConfirmHardDelete}
        setConfirmRestore={setConfirmRestore}
        setRestoreError={setRestoreError}
        runRestore={runRestore}
        setConfirmRemoveImages={setConfirmRemoveImages}
        setReviewSwitchPrompt={setReviewSwitchPrompt}
        setImgSel={setImgSel}
        setImageId={setImageId}
        setSplitImageId={setSplitImageId}
        setSelPersons={setSelPersons}
        setPersonId={setPersonId}
        setMode={switchMode}
        setInfo={setInfo}
        setError={setError}
      />    </div>
  );
}
