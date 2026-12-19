// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #478 (rule 40, §4.30) — the Review-mode switch offer. Clicking
// Accepted/Rejected in Review mode would empty the centre grid (Review
// is the provisional set by its own definition), so the app asks before
// applying the filter. Copy is product language (rule 43), reference-
// free (§4.43); the mode switch + the filter apply stay in the caller.
import ConfirmDialog from "./ConfirmDialog";

export default function ReviewSwitchDialog({
  onConfirm,
  onCancel,
}: {
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ConfirmDialog
      title="Review mode"
      body="Review mode is limited to new faces. Do you want to switch to Person mode?"
      confirmLabel="OK"
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}