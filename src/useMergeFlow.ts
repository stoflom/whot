// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// The merge engine (gui-design §4.44 round 2 stage 5) — ONE hook
// owns the merge state and its ordering: the triage
// (`mergeOpen`/`mergeAnchor` — null = the tree route, non-null = the
// anchored detail-panel route), the shared §4.28 person-merge
// confirmation (`mergeInto` — the manual tree paths), the per-group
// confirmation (#540 — `mergeGroups`, the triage route: one target per
// participating cluster, merges never cross clusters), the face-level
// confirmation (`faceMerge`, the rule 34 drop-on-person-row path), the refusals and
// designed no-ops, the one-transaction `assign_person` merges and the
// post-merge re-anchor. The dialogs (MergeSimilarDialog/
// MergeIntoDialog/FaceMergeDialog) read the state; this engine owns
// the ordering.
//
// Callback identity churns only at the rate its deps change; the view
// reactions —
// the anchor/image/mode setters, the drag clear, the
// Edit-dialog open — are injected deps.

import { useCallback, useState, type RefObject } from "react";
import * as api from "./api";
import type { Person, Settings, Snapshot } from "./api";
import type { Mode } from "./sections";
import { faceMergePlan } from "./faceDrop";
import { faceIdsOf } from "./nameCluster";
import type { StageScope } from "./stage";
import type {
  MergeGroupPlan,
  MergeGroupRow,
} from "./components/MergeGroupsDialog";

export interface MergeFlowDeps {
  snap: Snapshot | null;
  personsById: Map<number, Person>;
  /** the one IPC seam (App binds this hook's sibling transports) */
  mutate: (fn: () => Promise<unknown>, clearSel?: boolean) => Promise<boolean>;
  refresh: () => Promise<void>;
  setInfo: (m: string) => void;
  setError: (m: string) => void;
  setPersonId: (id: number | null) => void;
  setImageId: (id: number | null) => void;
  setMode: (m: Mode) => void;
  /** the shared face-drag clear (App side of the drag hook) */
  clearFaceDrag: () => void;
  /** #532: the live mode — a face drag-merge in Person mode keeps
      the focused person; other modes open the merged target */
  modeRef: RefObject<Mode>;
  /** rename-selection opens the shared Edit dialog */
  openEdit: (
    defaultScope: StageScope,
    target?: { card?: number; group?: number[] },
    selectionOverride?: number[]
  ) => void;
}

export function useMergeFlow(deps: MergeFlowDeps) {
  const {
    snap,
    personsById,
    mutate,
    refresh,
    setInfo,
    setError,
    setPersonId,
    setImageId,
    setMode,
    clearFaceDrag,
    openEdit,
    modeRef,
  } = deps;

  // (§4.28): Merge Similar Persons triage + shared merge confirmation;
  // mergeAnchor != null = the anchored detail-panel route
  // (the dialog lists only that person's cluster); null = the tree route
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeAnchor, setMergeAnchor] = useState<number | null>(null);
  const [mergeInto, setMergeInto] = useState<
    { sourceIds: number[]; targetId?: number } | null
  >(null);
  // (#540): the per-group merge confirmation — the triage route's
  // `Merge into…` step; one row per participating cluster, each with
  // its own target (restricted to the cluster's members)
  const [mergeGroups, setMergeGroups] = useState<MergeGroupRow[] | null>(null);
  // (#540/v34.1): the targets of the group merges confirmed THIS
  // triage session — the triage list drops every cluster holding one
  // of them, so a processed group (and its residue: target + unticked
  // members) does not linger; reset when the triage opens
  const [mergedTargetIds, setMergedTargetIds] = useState<number[]>([]);
  // (rule 34): a face drag dropped on a person row — face-level
  // merge confirmation (the §4.28 person-level dialog moves whole persons)
  const [faceMerge, setFaceMerge] = useState<
    { faceIds: number[]; targetId: number } | null
  >(null);

  const openMergeDialog = useCallback(() => {
    setMergeAnchor(null);
    setMergeOpen(true);
    setMergedTargetIds([]); // a fresh triage session — the list is clean
  }, []);
  const openMergeSimilar = useCallback((id: number) => {
    setMergeAnchor(id);
    setMergeOpen(true);
    setMergedTargetIds([]);
  }, []);
  const closeMergeDialog = useCallback(() => {
    setMergeOpen(false);
    setMergeAnchor(null);
  }, []);

  const saveMergeSettings = useCallback(
    async (patch: Partial<Settings>) => {
      if (!snap) return;
      try {
        await api.setSettings({ ...snap.settings, ...patch });
        await refresh().catch((e) => setError(String(e)));
      } catch (e) {
        setError(String(e));
      }
    },
    [snap, refresh, setError],
  );

  /** menu / DnD path: open the shared confirmation (§4.28). Refuses an
      UnknownN *target* up-front (also refused server-side) and treats a
      drop onto the only selection as the designed no-op. */
  const openMergeInto = useCallback(
    (sourceIds: number[], targetId?: number) => {
      if (!snap) return;
      if (targetId != null) {
        const target = snap.persons.find((p) => p.id === targetId);
        if (target && /^unknown/i.test(target.name)) {
          setError(
            "cannot merge into an UnknownN cluster — it is an importer placeholder, not a person",
          );
          return;
        }
        if (sourceIds.every((id) => id === targetId)) {
          setInfo("already merged — the drop target is the only selection");
          return;
        }
      }
      setMergeInto({ sourceIds, targetId });
    },
    [snap, setError, setInfo],
  );

  /** (#540): the triage route's per-group confirmation — up-front
      validation (every source/candidate still exists and is not
      soft-deleted) keeps the later execution window narrow; the rows
      carry the cluster's ticked set as BOTH sources and candidates, so
      a merge can never cross clusters. */
  const openMergeGroups = useCallback(
    (rows: MergeGroupRow[]) => {
      if (!snap || rows.length === 0) return;
      const live = new Map(snap.persons.map((p) => [p.id, p]));
      for (const r of rows) {
        for (const p of [...r.sources, ...r.candidates]) {
          const cur = live.get(p.id);
          if (!cur || cur.state === "deleted") {
            setError(
              "the selection changed while merging — re-open Merge Similar and tick the groups again",
            );
            return;
          }
        }
      }
      setMergeGroups(rows);
    },
    [snap, setError],
  );

  /** (#540): confirm the per-group plan — ONE `assign_person` per
      group (each its own transaction, §4.1 semantics), in plan order
      inside the shared `mutate`, which applies the deltas in order.
      A mid-plan failure reports how many groups merged before it;
      faceless groups are skipped (the dialog already marks them).
      Post-merge focus (§4.28): the centre opens the FIRST target —
      except in Person mode (#532): the anchor stays on the person
      in focus and the merged faces simply leave its grid. */
  const confirmMergeGroups = useCallback(
    async (plan: MergeGroupPlan[]) => {
      if (!snap || !mergeGroups || plan.length === 0) return;
      setMergeGroups(null);
      // resolve the targets against the LIVE snapshot — the dialog's
      // rows are a render-time copy
      const resolved: Array<{ sourceIds: number[]; target: Person }> = [];
      for (const g of plan) {
        const target = personsById.get(g.targetId);
        if (!target || target.state === "deleted") {
          setError("the merge target no longer exists — nothing merged");
          return;
        }
        resolved.push({
          sourceIds: g.sourceIds.filter((id) => id !== target.id),
          target,
        });
      }
      const ok = await mutate(async () => {
        const deltas: unknown[] = [];
        let done = 0;
        for (const g of resolved) {
          const faceIds = snap.faces
            .filter((f) => f.person_id != null && g.sourceIds.includes(f.person_id))
            .map((f) => f.id);
          if (faceIds.length === 0) continue; // faceless group — left as-is
          try {
            // §4.28/v34.1: faceless movers are deleted with the merge
            // (the move above only deletes shells it empties; a 0-face
            // source never enters old_persons) — §4.1: the group part
            // is "" — never the target's group
            const faceless = snap.persons
              .filter((p) => g.sourceIds.includes(p.id) && p.counts.total === 0)
              .map((p) => p.id);
            deltas.push(await api.assignPerson(faceIds, g.target.name, "", faceless));
            done++;
          } catch (e) {
            // the app's error currency is the string (Tauri rejects
            // with a message; mutate reports it via String(e)) — keep
            // the toast clean and count the committed groups
            throw `merged ${done} of ${resolved.length} group(s) before failure — ${
              e instanceof Error ? e.message : String(e)
            }`;
          }
        }
        if (deltas.length === 0) {
          throw "nothing to merge — the selected groups have no faces";
        }
        return deltas;
      });
      if (ok && resolved.length > 0) {
        // (#540/v34.1): the processed groups leave the triage list —
        // every cluster holding one of these targets is a residue
        setMergedTargetIds((prev) => [...prev, ...plan.map((g) => g.targetId)]);
        // §4.28 post-merge focus — except in Person mode (#532)
        if (modeRef.current !== "person") {
          setPersonId(resolved[0].target.id);
          setImageId(null);
          setMode("person");
        }
      }
    },
    [snap, mergeGroups, personsById, mutate, setError, setPersonId, setImageId, setMode, modeRef],
  );

  const confirmMerge = useCallback(
    async (target: Person) => {
      if (!snap || !mergeInto) return;
      const sourceIds = mergeInto.sourceIds.filter((id) => id !== target.id);
      // target's own faces stay put: only the sources' faces move (§4.28)
      const faceIds = snap.faces
        .filter((f) => f.person_id != null && sourceIds.includes(f.person_id))
        .map((f) => f.id);
      setMergeInto(null);
      if (faceIds.length === 0) {
        setInfo("nothing to merge — the selected persons have no faces");
        return;
      }
      // one assign_person call = one transaction, §4.1 merge semantics
      // (claim on rejected, emptied shells deleted, derived state recomputed).
      // §4.28/v34.1: faceless sources are deleted with the merge
      // (see confirmMergeGroups). §4.1: the group is never applied to an
      // existing target — pass "" so a STATUS SEAT can never reach
      // assign_person's up-front path validation (an unfiled target's
      // groups[0] IS their seat)
      const faceless = snap.persons
        .filter((p) => sourceIds.includes(p.id) && p.counts.total === 0)
        .map((p) => p.id);
      const ok = await mutate(() => api.assignPerson(faceIds, target.name, "", faceless));
      if (ok) {
        // (§4.28): the centre pane opens the merged target — all the
        // combined faces (a failed merge leaves the selection
        // unchanged) — except in Person mode (#532): the anchor stays
        // on the person in focus and the merged faces simply leave
        // its grid
        if (modeRef.current !== "person") {
          setPersonId(target.id);
          setImageId(null);
          setMode("person");
        }
      }
    },
    [snap, mergeInto, mutate, setInfo, setPersonId, setImageId, setMode, modeRef],
  );

  // (rule 34): a face drag dropped on a person row — the same
  // shared merge validation as every path; the confirmation is the
  // face-level dialog (whole-person merges use the §4.28 one)
  const onFacesDropped = useCallback(
    (faceIds: number[], targetId: number) => {
      // the drag is over — clear the payload and highlights (App side,
      // the shared clear from useFaceDrag)
      clearFaceDrag();
      if (!snap) return;
      const target = personsById.get(targetId);
      if (!target) return;
      // §4.28: an UnknownN cluster is an importer placeholder, not a
      // person — refused here and server-side; the message stays
      // reference-free (§4.43)
      if (/^unknown/i.test(target.name)) {
        setError(
          "cannot merge into an UnknownN cluster — it is an importer placeholder, not a person",
        );
        return;
      }
      const plan = faceMergePlan(faceIds, target.id, snap.faces, snap.persons);
      if (plan.movers.length === 0) {
        setInfo(
          `all ${faceIds.length} face(s) are already on ${target.name} — nothing to move`,
        );
        return;
      }
      setFaceMerge({ faceIds: plan.movers, targetId });
    },
    [snap, personsById, clearFaceDrag, setError, setInfo],
  );

  const confirmFaceMerge = useCallback(async () => {
    if (!snap || !faceMerge) return;
    const target = personsById.get(faceMerge.targetId);
    const faceIds = faceMerge.faceIds;
    setFaceMerge(null);
    if (!target) return;
    // one assign_person call = one transaction, §4.1 merge semantics
    // (claim on rejected, emptied shells deleted, derived state recomputed)
    // §4.1: "" — never the target's group (ignores it anyway,
    // and for an unfiled target groups[0] IS their status seat, which
    // the up-front validation refuses)
    const ok = await mutate(() => api.assignPerson(faceIds, target.name, ""));
    if (ok) {
      // (rule 34): the centre pane opens the merged target — except
      // in Person mode (#532): a face-card action that moves the
      // card elsewhere never re-anchors (and never closes the full
      // image), so the person in focus stays the person in focus
      // and the moved faces leave its grid
      if (modeRef.current !== "person") {
        setImageId(null);
        setPersonId(target.id);
        setMode("person");
      }
    }
  }, [snap, faceMerge, personsById, mutate, setPersonId, setImageId, setMode, modeRef]);

  /** bulk rename/merge over a person selection: open the Edit dialog
      over all their faces (§4.1 rename-merge, #101) */
  const renamePersons = useCallback(
    (ids: number[]) => {
      if (!snap) return;
      const faceIds = faceIdsOf(snap.faces, new Set(ids));
      if (faceIds.length === 0) {
        setInfo("no faces to rename — the selection has no faces");
        return;
      }
      // rename-selection opens the shared dialog scoped to all
      // faces of those persons (a synthetic Group scope)
      openEdit("group", { group: faceIds });
    },
    [snap, openEdit, setInfo],
  );

  /** bulk group apply from the review dialog (§4.16, reversible) */
  const applyGroupToSelection = useCallback((ids: number[], group: string) => {
    if (ids.length === 0) return;
    void mutate(() => api.movePersonsToGroup(ids, group));
  }, [mutate]);

  return {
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
  };
}

export type MergeFlow = ReturnType<typeof useMergeFlow>;
