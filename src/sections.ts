// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// Centre-pane section derivations (gui-design §4.44,) — PURE data
// mappings over the snapshot: §4.24 the image detail (Rolls + focus
// film roll), §4.9 the person view in both cluster-group modes,
// §4.35 the rejected section, §4.30 the review grouping. App composes
// them but owns none of these rules — every behavioural correction to
// the grouping is implemented and regression-tested HERE (nothing
// touches state, DOM or IPC).
//
// The identity rule is untouched: the returned Section[] is memoised
// per render in App and handed to the grid through sectionsRef; the
// latest-value refs stay App-owned.

import type { Face, FaceCluster, Person, Snapshot } from "./api";
import {
  groupByDescription,
  groupByStatus,
  matchesStatusFilter,
  type ClusterGroup,
  type FaceFilter,
} from "./viewFilters";
import { renameGroupFor } from "./groupList";
import type { Section } from "./components/FaceGrid";

/** the App view state that selects the section source. Declared here
    so the pure inputs stay structural — App keeps its own alias. */
export type Mode = "review" | "rolls" | "person";

/** everything the derivations read from the render-time screen state —
    App owns each field's identity (one useMemo per snapshot etc.) */
export interface SectionInputs {
  snap: Snapshot | null;
  mode: Mode;
  /** the Rolls image detail (§4.24); null outside an open image */
  imageId: number | null;
  /** the anchored person (§4.9) */
  personId: number | null;
  /** personsById.get(personId) ?? null — App's `selectedPerson` */
  selectedPerson: Person | null;
  /** §4.9 (#457) reference-set clusters (App's IPC state — fetched
      for the whole person view: the Accuracy mode groups by it, and
      every cluster-group mode feeds the cards' match accuracy) */
  clusters: FaceCluster[] | null;
  /** §4.9 (#454) status-mode face → similarity map (App's IPC state;
      null while the IPC is in flight or outside Status mode) */
  faceSims: Map<number, number> | null;
  /** #464: the person tree's display order over EVERY person — the
      review branch orders its sections by it (the grid's cluster
      sequence == the tree's, pruned to the pending holders). Only the
      review branch reads it; the other branches never touch it. */
  treeOrder: readonly number[];
  facesById: Map<number, Face>;
  clusterGroup: ClusterGroup;
  /** #471 (§4.10): the status filter — the grid renders only cards
      whose `link_status` matches it ('all' = every face). Every branch
      runs on it, so the tree's pruning and the grid's pruning can
      never disagree. */
  faceFilter: FaceFilter;
  /** the §4.24 grouping (same module, below) as a callback so the
      branches share one identity (App memoises it per snapshot) */
  sectionsForImage: (imgId: number) => Section[];
}

/** (F-H3): the person anchor the section derivations actually read.
    personId drives only the person view (§4.9) — the review grouping
    (§4.30) and the image detail (§4.24) never touch it. App keys the
    sections memo on THIS value instead of the raw personId, so a verdict
    advance / tree select inside Review changes no section object: the
    O(total faces) regroup and the memo(FaceCard) churn both stay away
    from a Review verdict. In person modes the key passes through, so the
    memo regroups exactly when the anchored person moves. */
export function sectionsPersonKey(
  mode: Mode,
  personId: number | null,
): number | null {
  return mode === "person" ? personId : null;
}

/** #467 (rule 64) — the default within-section card order: detection
    confidence (`faces.confidence`) DESCENDING, ties by face id
    ascending (deterministic, no jitter across renders). Every section
    that simply used snapshot (id) order runs its faceIds through this;
    sections with an explicit secondary key (Similarity #454/#457,
    Status #454) keep that key first and use confidence as the
    deterministic tie-break below it. */
function byConfidence(
  ids: readonly number[],
  facesById: Map<number, Face>,
): number[] {
  return [...ids].sort(
    (a, b) =>
      (facesById.get(b)?.confidence ?? 0) -
        (facesById.get(a)?.confidence ?? 0) || a - b,
  );
}

/** one section per person over an image's faces — the §4.24 Rolls image
    detail and the §4.19 focus-mode film roll share it. DIRECT grouping
    over every face of the image that the status filter leaves (#471,
    §4.10 — 'all' renders every face); within each group the faces order
    by detection confidence descending (#467, rule 64), ties by id. */
export function sectionsForImage(
  snap: Snapshot | null,
  personsById: Map<number, Person>,
  imgId: number,
  faceFilter: FaceFilter = "all",
): Section[] {
  if (!snap) return [];
  const byPerson = new Map<number | null, Face[]>();
  for (const f of snap.faces.filter(
    (x) => x.image_id === imgId && matchesStatusFilter(x.link_status, faceFilter),
  )) {
    const arr = byPerson.get(f.person_id) ?? [];
    arr.push(f);
    byPerson.set(f.person_id, arr);
  }
  return [...byPerson.entries()].map(([pid, fl]) => {
    const p = pid != null ? personsById.get(pid) : undefined;
    return {
      key: `img-${pid}`,
      title: p?.name ?? "unassigned",
      // #467 (rule 64): confidence desc, ties by id — the flat film
      // roll renders sections.flatMap(faceIds), so this is the strip's
      // card order
      faceIds: [...fl]
        .sort((a, b) => b.confidence - a.confidence || a.id - b.id)
        .map((f) => f.id),
      ruleDefaultName: p?.name,
      // the rename keeps the person's current group path
      ruleDefaultGroup: renameGroupFor(p),
    };
  });
}

/** #447 — the PENDING faces grouped by their person. Review's sections
    exist only for the persons in this map (§4.30), so it is the one
    predicate both the grid and the Review step list read — the two can
    never drift. */
export function pendingByPerson(faces: Face[]): Map<number | null, Face[]> {
  const byPerson = new Map<number | null, Face[]>();
  for (const f of faces.filter((x) => x.link_status === "provisional")) {
    const arr = byPerson.get(f.person_id) ?? [];
    arr.push(f);
    byPerson.set(f.person_id, arr);
  }
  return byPerson;
}

/** #447 — the Review ‹ › step list: the tree's visible order PRUNED to the
    persons that hold pending faces. Pure — App owns the two inputs (the tree
    walk and the snapshot), this owns the pruning, so the counter and the grid
    can never disagree about what a step can reach. A collapsed branch stays in
    the list (it is visible in principle, #448) — the tree unrolls it on
    reveal. #471 (§4.10): the status filter runs on the pending set too —
    under Accepted/Rejected no pending face matches, the list is empty
    and the Review grid (pruned by the same filter in buildSections) is
    empty with it — the counter and the grid never disagree. */
export function reviewStepOrder(
  treeOrder: readonly number[],
  faces: Face[],
  faceFilter: FaceFilter = "all",
): number[] {
  const pending = pendingPersonIds(
    faces.filter((f) => matchesStatusFilter(f.link_status, faceFilter)),
  );
  return treeOrder.filter((id) => pending.has(id));
}

/** #447 — the person ids holding at least one pending face. The Review
    ‹ › step list is the tree's visible order pruned to this set, so the
    counter describes what a step can actually reach and every step lands
    on a real face set. */
export function pendingPersonIds(faces: Face[]): Set<number> {
  const out = new Set<number>();
  for (const id of pendingByPerson(faces).keys()) {
    if (id != null) out.add(id);
  }
  return out;
}

/** #478 (rule 40, §4.30): Review is the provisional set by its own
    definition, so clicking **Accepted** or **Rejected** in Review mode
    empties the centre grid with no route out (the ‹ › step list is
    pruned to the same emptiness). The app offers a switch to Person
    mode instead of silently emptying it. **All** keeps the grid
    New-only (not a dead end) and **New** is Review's own set, so
    neither prompts. */
export function reviewSwitchNeeded(mode: Mode, next: FaceFilter): boolean {
  return mode === "review" && (next === "confirmed" || next === "rejected");
}

/** #454 — the within-cluster state rank for the Accuracy grouping:
    New (provisional) first, then Accepted (confirmed); rejected faces
    never enter an accuracy cluster (the IPC excludes them, and the
    appended Rejected section carries them), and a legacy link status
    lands last. The sort over a cluster is stable, so the IPC's
    similarity order holds within a rank. */
function stateRank(linkStatus: string | undefined): number {
  if (linkStatus === "provisional") return 0;
  if (linkStatus === "confirmed") return 1;
  if (linkStatus === "rejected") return 2;
  return 3;
}

/** the centre pane's sections for the CURRENT view — one call per
    render-time memo in App; every branch is deterministic over the
    snapshot and the screen state. */
export function buildSections(inp: SectionInputs): Section[] {
  const { snap, mode, imageId, personId, selectedPerson, clusters,
          faceSims, facesById, clusterGroup, treeOrder, faceFilter,
          sectionsForImage } = inp;
  if (!snap) return [];
  if (imageId != null) {
    // §4.24: an open image owns the pane — its faces (EVERY one,
    //) grouped by person, whatever mode opened it (the detail is
    // its own context)
    return sectionsForImage(imageId);
  }
  if (mode === "person" && personId != null) {
    const out: Section[] = [];
    const pname = selectedPerson?.name ?? "";
    const rg = renameGroupFor(selectedPerson ?? undefined);
    if (clusterGroup === "description") {
      // Description mode: one section per distinct description over
      // the visible faces — no similarity split, no clusters IPC.
      // the grouping reads the COMMITTED descriptions — a direct
      // commit regroups the grid on the fresh snapshot
      const visible = snap.faces.filter(
        (f) =>
          f.person_id === personId &&
          f.state !== "discarded" &&
          f.link_status !== "rejected" &&
          matchesStatusFilter(f.link_status, faceFilter)
      );
      groupByDescription(
        visible.map((f) => ({
          id: f.id,
          description: f.description ?? ""
        }))
      ).forEach((g) => {
        out.push({
          key: `pd-${personId}-${g.description}`,
          title: g.description || "(no description)",
          description: g.description || undefined,
          // #467 (rule 64): the default order — confidence desc, ties
          // by id (the grouping itself stays first-appearance)
          faceIds: byConfidence(g.faceIds, facesById),
          ruleDefaultName: pname,
          // the rename keeps the person's current group path
          ruleDefaultGroup: rg,
        });
      });
    } else if (clusterGroup === "status") {
      // Status mode (#429): the person's faces grouped by their
      // effective verdict — New / Accepted / Rejected, in that order.
      // Discarded faces leave every view (§4.58); rejected faces live
      // in the Rejected section here, so the appended section below is
      // skipped (one section per face). No similarity IPC runs.
      const visible = snap.faces.filter(
        (f) =>
          f.person_id === personId &&
          f.state !== "discarded" &&
          matchesStatusFilter(f.link_status, faceFilter)
      );
      const titles: Record<string, string> = {
        provisional: "New",
        confirmed: "Accepted",
        rejected: "Rejected",
      };
      groupByStatus(visible.map((f) => ({ id: f.id, link_status: f.link_status })))
        .forEach((g) => {
          // #454: within each verdict section, faces order by
          // accuracy — similarity to the primary, descending. A face
          // missing from the map has no similarity evidence (0.0, the
          // missing-embedding rule) and sorts last; equal scores
          // tie-break by detection confidence desc, then face id
          // (#467, rule 64). While the IPC is in flight (faceSims
          // null) the default order (#467) holds and re-sorts when the
          // similarities land.
          const faceIds = faceSims
            ? [...g.faceIds].sort(
                (a, b) =>
                  (faceSims.get(b) ?? 0) - (faceSims.get(a) ?? 0) ||
                  (facesById.get(b)?.confidence ?? 0) -
                    (facesById.get(a)?.confidence ?? 0) ||
                  a - b,
              )
            : byConfidence(g.faceIds, facesById);
          out.push({
            key: `st-${g.status}`,
            title: titles[g.status] ?? g.status,
            faceIds,
            ruleDefaultName: pname,
            ruleDefaultGroup: rg,
          });
        });
      return out;
    } else {
      // #457: one section per winning reference set — titled by the
      // winning description (the Description mode's "(no description)"
      // convention for the empty group), the No-match entry last.
      // Entries arrive best-matching-first from the IPC; a stale entry
      // (face gone from the snapshot) is dropped and the similarity
      // claim recomputed over the faces that survive. (#471, §4.10):
      // the status filter prunes the cluster's cards below — the IPC
      // itself excludes rejected faces, which live in the Rejected
      // section below (decision 6)
      const groups = clusters ?? [];
      groups.forEach((cl, ci) => {
        const ids = cl.faces
          .map((c) => c.face_id)
          .filter((id) => {
            const f = facesById.get(id);
            // #471 (§4.10): the status filter prunes the cluster's
            // cards too — a face whose status does not match leaves
            // the section (an emptied section is dropped below)
            return f != null && matchesStatusFilter(f.link_status, faceFilter);
          });
        if (ids.length === 0) return;
        // #454: within the cluster, faces order by state — New before
        // Accepted; within a state by the IPC's similarity descending,
        // and equal scores tie-break by detection confidence desc, then
        // face id (#467, rule 64 — the state/similarity keys keep
        // precedence, confidence is the deterministic fallback).
        // Rejected faces never reach here (the IPC excludes them — the
        // appended Rejected section carries them)
        const simByFace = new Map(cl.faces.map((c) => [c.face_id, c.sim]));
        ids.sort(
          (a, b) =>
            stateRank(facesById.get(a)?.link_status) -
              stateRank(facesById.get(b)?.link_status) ||
            (simByFace.get(b) ?? 0) - (simByFace.get(a) ?? 0) ||
            (facesById.get(b)?.confidence ?? 0) -
              (facesById.get(a)?.confidence ?? 0) ||
            a - b,
        );
        const kept = new Set(ids);
        const minSim = Math.min(
          ...cl.faces.filter((c) => kept.has(c.face_id)).map((c) => c.sim)
        );
        const noMatch = cl.description == null;
        out.push({
          key: `cl-${ci}`,
          title: noMatch
            ? "No-match"
            : cl.description === ""
              ? "(no description)"
              : cl.description!,
          subtitle: noMatch
            ? "below the match threshold"
            : `≥ ${Math.round(minSim * 100)}% match`,
          faceIds: ids,
          ruleDefaultName: pname,
          // the rename keeps the person's current group path
          ruleDefaultGroup: rg,
        });
      });
    }
    // (master decision 6, §4.9): the Rejected section renders whenever
    // rejected faces live here (greyed, no toggle) — #471 (§4.10): the
    // status filter gates it, so it renders under 'all' and 'rejected'
    // only
    const rej = snap.faces.filter(
      (f) => f.person_id === personId && f.link_status === "rejected"
    );
    if (rej.length > 0 && matchesStatusFilter("rejected", faceFilter))
      out.push({
        key: "rejected",
        title: "Rejected",
        // #467 (rule 64): the default order — confidence desc, ties by id
        faceIds: byConfidence(rej.map((f) => f.id), facesById),
      });
    return out;
  }
  // review (and any other non-person, non-image view): ALWAYS the
  // pending set (§4.30): Review has no status variant;
  // re-looking at accepted/rejected persons is the tree filter + the
  // Person view — grouped by importer person, in the person tree's
  // display order (#464)
  // #471 (§4.10): the status filter prunes the grid too — the pending
  // set is provisional by definition, so under Accepted/Rejected no
  // card matches and the grid is empty (reviewStepOrder is pruned to
  // the same emptiness, so ‹ › and the counter agree)
  if (faceFilter !== "all" && faceFilter !== "provisional") return [];
  const byPerson = pendingByPerson(snap.faces);
  // #464: the section order is the tree's display order — the same
  // sequence the ‹ › step list walks (#447) — so the next grid cluster
  // is always the next pending person in the tree. A person missing
  // from the order (only a deleted person can be — their faces are
  // hidden, so they hold no pending face) sorts last by id.
  const pos = new Map(treeOrder.map((id, i) => [id, i]));
  const order = [...snap.persons]
    .filter((p) => byPerson.has(p.id))
    .sort(
      (a, b) =>
        (pos.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
          (pos.get(b.id) ?? Number.MAX_SAFE_INTEGER) || a.id - b.id,
    );
  return order
    .filter((p) => byPerson.has(p.id))
    .map((p) => ({
      key: `rev-${p.id}`,
      title: p.name,
      subtitle: p.counts.total > byPerson.get(p.id)!.length ? `${p.counts.total} faces total` : undefined,
      // #467 (rule 64): within the section, confidence desc, ties by id
      faceIds: byConfidence(
        byPerson.get(p.id)!.map((f) => f.id),
        facesById,
      ),
      // #480 parity: bin persons show their committed name like
      // everyone else (the label IS the committed value — §4.24);
      // renaming them is the assign route (rename-in-place)
      ruleDefaultName: p.name,
      // the rename keeps the person's current group path
      ruleDefaultGroup: renameGroupFor(p),
    }));
}

// the full-image bar's FACE step (Person/
// Review): the right-pane person's editable faces in the view's display
// order, and the open image's position in that list. Pure — App owns
// the state, this owns the list rule.

/** The ordered "available for editing" face list of a person: Person
    mode reuses the person grid's sections (Description/Accuracy — the
    committed descriptions the grouping in buildSections reads); Review
    takes the person's PENDING faces in snapshot order — the review
    branch's own within-person order (#389, v26.0 §4.30: Review is
    always the pending set). A NULL person (an unassigned face opened
    the view) has no list. */
export function personFaceList(
  mode: Mode,
  personId: number | null,
  sections: Section[],
  faces: Face[],
): number[] {
  if (personId == null) return [];
  if (mode === "person") return sections.flatMap((s) => s.faceIds);
  // #467 (rule 64): the default order — confidence desc, ties by id
  return faces
    .filter((f) => f.person_id === personId && f.link_status === "provisional")
    .sort((a, b) => b.confidence - a.confidence || a.id - b.id)
    .map((f) => f.id);
}

/** The bar's `n` position: the FIRST face of `imageId` in the ordered
    list (-1 = the person holds no face on the open image — both
    arrows inactive). */
export function splitStepPos(
  list: number[],
  facesById: Map<number, Face>,
  imageId: number
): number {
  for (let i = 0; i < list.length; i++) {
    if (facesById.get(list[i])?.image_id === imageId) return i;
  }
  return -1;
}
