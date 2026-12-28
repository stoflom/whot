// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// gui-design §4.10 / §4.9 — the persons-mode display
// switches, as pure helpers. §4.10 (#471): the 4-state status
// filter prunes the left pane's tree AND the centre face-card grid —
// under New/Accepted/Rejected only cards whose link_status matches
// render; no rectangle, thumbnail strip or the selection is ever
// filtered by it. What remains here: the presence rule + the match
// predicate (the tree's own), the grid's filter-empty guidance and the
// Description-mode grouping.

import type { Face } from "./api";

/** whotrc `face_filter` — 'confirmed' is labelled **Accepted** in the UI */
export type FaceFilter = "all" | "provisional" | "confirmed" | "rejected";
/** whotrc `cluster_group` — how the person view forms sections.
    `description` (default) groups by description, `status` (#429) by
    the face's verdict (new / accepted / rejected); both order faces
    within a section by primary similarity (#544). The former
    `accuracy` (Similarity) mode is gone — legacy stored values load
    as `description`. */
export type ClusterGroup = "description" | "status";

/** does a face of this link_status pass the status filter?
    `all` means every face, including `rejected` (#305/§4.10). #471:
    the ONE predicate both the tree's person presence and the centre
    grid's card pruning run on. */
export function matchesStatusFilter(status: string, filter: FaceFilter): boolean {
  return filter === "all" || status === filter;
}

/** (§4.41), simplified by #431 — the faceless-shell guidance. #471:
    the status filter prunes the grid, so an anchored person WITH faces
    can now be filtered to an empty grid — that state carries its own
    guidance (STATUS_FILTER_EMPTY_HINT); this hint stays for the shell
    with no faces at all. #431: the person view's ‹ › stepper steps that
    person's CLUSTERS (not persons), so the old "click › to step to the
    next person" clause is retired — the shell keeps one honest
    sentence. The filter parameterisation and the "set Show to All"
    wording retired with the #176 guard dialogs (#390). */
export const FACELESS_SHELL_HINT = "This person has no faces.";

/** (§4.41, #431) — the Review grid's empty state. Review always
    renders the pending set (§4.30) and is not person-scoped, so its
    only empty state is "nothing new to review" — guidance, not the bare
    "nothing to show". */
export const NO_PENDING_HINT = "No new faces to review.";

/** (#471, §4.10) — the centre grid's filter-empty state: the status
    filter left the grid without a card. Guidance, not the bare
    "nothing to show" — it says WHY the grid is empty. */
export const STATUS_FILTER_EMPTY_HINT = "No faces match this filter.";

/** (§4.10, rewritten by; scoped tree-local by):
    the left-pane tree's person presence. Under 'all' — every face,
    including rejected — EVERY person is listed: face holders of any
    status, the faceless shells (#127/#128) and the reject-bin persons
    `RejectedN` (§4.35/#266).
    Under New/Accepted/Rejected only persons holding ≥ 1 face of that
    status survive — a person with no matching face leaves the tree
    while the badges of those that stay carry raw totals (#129).
    #389 (rule 10): pruning the tree never touches any other view —
    the anchored person survives the pruning (rule 57) and the
    selection is never dropped by a filter switch.
    #403 (§4.10/§4.60): soft-deleted persons are ALWAYS retained — the
    snapshot hides their faces, so no status can match them, yet the
    derived `Deleted` seat must remain visible under every filter. */
export function personTreeMembers<
  P extends { id: number; name?: string; state?: string },
>(
  persons: P[],
  faces: { person_id: number | null; link_status: string }[],
  filter: FaceFilter,
): P[] {
  if (filter === "all") return persons;
  const visible = new Set<number>();
  for (const f of faces)
    if (f.person_id != null && matchesStatusFilter(f.link_status, filter))
      visible.add(f.person_id);
  return persons.filter((p) => visible.has(p.id) || p.state === "deleted");
}

/** Status mode (#429): one section per effective verdict over the
    faces given — New (provisional), Accepted (confirmed), Rejected —
    in that fixed order. The caller passes the person's faces with
    discarded ones already excluded; every face lands in exactly one
    bucket, and a non-canonical link status (legacy data) keeps its own
    section after the canonical ones instead of being dropped. Empty
    buckets are omitted. */
export function groupByStatus(
  faces: Pick<Face, "id" | "link_status">[],
): { status: string; faceIds: number[] }[] {
  const order = ["provisional", "confirmed", "rejected"];
  const buckets = new Map<string, number[]>(
    order.map((s) => [s, [] as number[]])
  );
  const extras = new Map<string, number[]>();
  for (const f of faces) {
    let ids = buckets.get(f.link_status);
    if (!ids) {
      ids = extras.get(f.link_status);
      if (!ids) {
        ids = [];
        extras.set(f.link_status, ids);
      }
    }
    ids.push(f.id);
  }
  return [...buckets.entries(), ...extras.entries()]
    .filter(([, ids]) => ids.length > 0)
    .map(([status, faceIds]) => ({ status, faceIds }));
}

/** Description mode: one cluster per distinct description over the
    faces given — ordered by first appearance, the empty description
    last (Ungrouped convention). #471 (§4.10): the caller passes the
    person's faces ALREADY PRUNED by the status filter — only matching
    cards reach the grouping. */
export function groupByDescription(
  faces: Pick<Face, "id" | "description">[],
): { description: string; faceIds: number[] }[] {
  const order: string[] = [];
  const byDesc = new Map<string, number[]>();
  for (const f of faces) {
    const d = f.description ?? "";
    let ids = byDesc.get(d);
    if (!ids) {
      ids = [];
      byDesc.set(d, ids);
      order.push(d);
    }
    ids.push(f.id);
  }
  const named = order.filter((d) => d !== "");
  const unnamed = order.filter((d) => d === "");
  return [...named, ...unnamed].map((d) => ({
    description: d,
    faceIds: byDesc.get(d)!,
  }));
}
