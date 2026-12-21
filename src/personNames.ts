// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// gui-design §4.35/#480 — the RejectedN cluster-person name family:
// `Rejected` + digits, case-insensitive (the backend's
// `is_rejected_cluster_name` parse rule, mirrored here so the family
// lives in one place). The exact name `Rejected` (no
// digits) is the legacy system person — still reserved in the backend.
// #480 — a `RejectedN` is ordinary-editable like an `UnknownN`: its
// name is rename-in-place out of the family via the assign route, its
// groups and note are editable, and its faces are acceptable as-is
// (D2). It is still NOT a merge target (§4.28). Since gui-design 32.13
// a bin is removable like any other person (a normal soft-delete), and
// reject clustering then skips the deleted bin. The family is listed
// under All and Rejected while it holds faces (§4.10).
// Pure.

/** does this name belong to the reject-bin family
    (legacy `Rejected` included)? */
export const isRejectedBin = (name: string): boolean =>
  /^rejected\d*$/i.test(name.trim());

/** #480 — is this a KNOWN, named person: not an `UnknownN`
    importer placeholder and not a `RejectedN`/legacy `Rejected` bin
    person? Reject is a decision about a positive identity claim, so it
    is only offered on the faces of such a person (the GUI mirrors the
    backend's `is_known_person_name` guard — an `UnknownN` link carries
    no identity claim and a bin face is already postponed). */
export const isKnownPersonName = (name: string): boolean => {
  const n = name.trim();
  return !n.toLowerCase().startsWith("unknown") && !isRejectedBin(n);
};
