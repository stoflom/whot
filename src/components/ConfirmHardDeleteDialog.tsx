// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #494 (§4.60) — the hard-delete confirmation for zombies: the
// soft-deleted person row leaves the database for good. #549: the
// faces they hid are discarded with them (person_id released, out of
// every view); the body states how many when the count is known
// (null = unavailable → generic wording), staying reference-free
// (§4.43).
import ConfirmDialog from "./ConfirmDialog";

export default function ConfirmHardDeleteDialog({
  ids,
  faceCount,
  onConfirm,
  onCancel,
}: {
  ids: number[];
  faceCount: number | null;
  onConfirm: (ids: number[]) => void;
  onCancel: () => void;
}) {
  const many = ids.length > 1;
  const faceLine =
    faceCount == null
      ? "The faces they hid are discarded with them — out of every view, for good."
      : faceCount === 0
        ? "These persons hide no faces — only the rows leave the database."
        : `${faceCount} hidden ${faceCount === 1 ? "face" : "faces"} will be discarded with them — out of every view, for good.`;
  return (
    <ConfirmDialog
      title={many ? `Hard delete ${ids.length} deleted persons` : "Hard delete deleted person"}
      body={
        `The ${many ? "person rows" : "person row"} ${many ? "leave" : "leaves"} the database ` +
        `for good — this cannot be undone. ${faceLine}`
      }
      confirmLabel="hard delete"
      danger
      onConfirm={() => onConfirm(ids)}
      onCancel={onCancel}
    />
  );
}