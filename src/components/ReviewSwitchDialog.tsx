// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #478 (rule 40, §4.30) + #558 — the Review-mode switch offer. Every
// status-filter change away from New in Review mode (Accepted/Rejected
// would empty the centre grid; All keeps it New-only — Review is the
// provisional set by its own definition) asks before applying the
// filter. Copy is product language (rule 43), reference-free (§4.43);
// the mode switch + the filter apply stay in the caller.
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