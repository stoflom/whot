// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #494 (§4.60) — the hard-delete confirmation for zombies: the
// soft-deleted person row leaves the database for good. The faces
// they hid stay, unowned (person_id released) — the body says so,
// staying reference-free (§4.43).
import ConfirmDialog from "./ConfirmDialog";

export default function ConfirmHardDeleteDialog({
  ids,
  onConfirm,
  onCancel,
}: {
  ids: number[];
  onConfirm: (ids: number[]) => void;
  onCancel: () => void;
}) {
  const many = ids.length > 1;
  return (
    <ConfirmDialog
      title={many ? `Hard delete ${ids.length} deleted persons` : "Hard delete deleted person"}
      body={
        `The ${many ? "person rows" : "person row"} ${many ? "leave" : "leaves"} the database ` +
        `for good — this cannot be undone. The faces they hid stay in ` +
        `the database, unowned, and are not rejected or moved.`
      }
      confirmLabel="hard delete"
      danger
      onConfirm={() => onConfirm(ids)}
      onCancel={onCancel}
    />
  );
}
