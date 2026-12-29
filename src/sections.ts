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

import type { Face, Person, Snapshot } from "./api";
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
  /** §4.9 (#454) face → similarity-to-primary map (App's IPC state;
      null while the IPC is in flight or outside the person view).
      The reference-set clusters (#457) feed only the cards' match
      accuracy, so they stay App-local. */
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
    sections with an explicit secondary key (Description and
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

/** #478 (rule 40, §4.30) + #558: Review is the provisional set by its
    own definition, so changing the status filter to **Accepted**,
    **Rejected** or **All** in Review mode leaves that set — the first
    two empty the centre grid with no route out (the ‹ › step list is
    pruned to the same emptiness), All keeps it New-only with no route
    to the rest. The app offers a switch to Person mode instead of
    applying silently. **New** is Review's own set, so it never prompts:
    every filter change away from New raises the same offer (#558). */
export function reviewSwitchNeeded(mode: Mode, next: FaceFilter): boolean {
  return mode === "review" && next !== "provisional";
}

/** #559 (rule 40, §4.30): entering Review from another mode resets
    the status filter to **New** — Review's own set, so the tree and
    the grid agree on entry. Only an actual switch counts: already
    being in Review (a re-clicked tab) or leaving Review never resets
    it, and an initial session restore is not a switch at all (the
    useState initializer bypasses switchMode). */
export function reviewEntryNeedsNewFilter(from: Mode, to: Mode, current: FaceFilter): boolean {
  return to === "review" && from !== "review" && current !== "provisional";
}

/** the centre pane's sections for the CURRENT view — one call per
    render-time memo in App; every branch is deterministic over the
    snapshot and the screen state. */
export function buildSections(inp: SectionInputs): Section[] {
  const { snap, mode, imageId, personId, selectedPerson,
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
      // Description mode (#544): one section per distinct description
      // over the visible faces. The grouping reads the COMMITTED
      // descriptions — a direct commit regroups the grid on the fresh
      // snapshot. Within each section faces order by primary
      // similarity, like Status (#454); while the IPC is in flight
      // (faceSims null) the rule-64 default holds and re-sorts on
      // landing.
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
          faceIds: faceSims
            ? [...g.faceIds].sort(
                (a, b) =>
                  (faceSims.get(b) ?? 0) - (faceSims.get(a) ?? 0) ||
                  (facesById.get(b)?.confidence ?? 0) -
                    (facesById.get(a)?.confidence ?? 0) ||
                  a - b,
              )
            : byConfidence(g.faceIds, facesById),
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
      // skipped (one section per face). The similarity IPC runs for
      // the within-section order (#454, #544).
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

