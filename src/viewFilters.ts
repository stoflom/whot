// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #99 (gui-design §4.10 / §4.9) / #165, #305 — the persons-mode display
// switches, as pure helpers. #389 (v26.0, §4.10): the 4-state status
// filter is TREE-LOCAL — it decides only which persons the left pane's
// tree lists; no other view, rectangle, thumbnail strip or the
// selection is ever filtered by it. What remains here: the presence
// rule + the match predicate (the tree's own) and the Description-mode
// grouping.

import type { Face } from "./api";

/** whotrc `face_filter` — 'confirmed' is labelled **Accepted** in the UI */
export type FaceFilter = "all" | "provisional" | "confirmed" | "rejected";
/** whotrc `cluster_group` — how the person view forms sections */
export type ClusterGroup = "accuracy" | "description";

/** does a face of this link_status pass the TREE's status filter?
    `all` means every face, including `rejected` (#305/§4.10). #389:
    the tree's own presence predicate — it prunes the tree's person
    list and nothing else. */
export function matchesStatusFilter(status: string, filter: FaceFilter): boolean {
  return filter === "all" || status === filter;
}

/** #194 (§4.41), simplified by #390 — the faceless-shell guidance, the
    only empty state a person view can still show: #389 made the status
    filter tree-local, so an anchored person WITH faces always renders
    them (a filtered-empty grid is unreachable) and a no-anchor view
    keeps the bare "nothing to show" (#388 rule 57). The filter
    parameterisation and the "set Show to All" wording retired with the
    #176 guard dialogs (#390). */
export const FACELESS_SHELL_HINT =
  "This person has no faces — pick another person in the list, or click › to step to the next person.";

/** #152 (§4.10, rewritten by #165, #305; scoped tree-local by #389):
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

/** Description mode (#99): one cluster per distinct description over the
    faces given — ordered by first appearance, the empty description
    last (Ungrouped convention). #389 (v26.0, §4.10): the caller passes
    the person's faces UNFILTERED — no status filter prunes a view
    anymore. */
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
