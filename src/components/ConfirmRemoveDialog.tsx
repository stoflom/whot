// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// The person-removal confirm (gui-design §4.44 round 2 stage 4, #295)
// — the #165/§4.13 informational copy and the #266 wording as a
// dedicated component; the removal action (the exhaust mark, the
// anchor drop, the mutation) stays in App. Copy is product language
// (rule 43).
import ConfirmDialog from "./ConfirmDialog";

export default function ConfirmRemoveDialog({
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
      title={many ? `Remove ${ids.length} persons` : "Remove person"}
      body={
        // v27.0 (#400/§4.13/§4.60): soft delete — the faces stay
        // linked (hidden, never rejected or re-homed) and the person
        // lists under the derived Deleted seat; an undelete is a
        // planned follow-up. The body stays reference-free (§4.43).
        `All faces of ${many ? "these persons" : "this person"} leave the ` +
        `grids and counts and ${many ? "the persons are" : "the person is"} ` +
        `listed under Deleted — the faces stay linked in the database, ` +
        `not rejected or moved.`
      }
      confirmLabel="remove"
      danger
      onConfirm={() => onConfirm(ids)}
      onCancel={onCancel}
    />
  );
}
