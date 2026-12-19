// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// (#485): the pane-leave dialog — the person pane holds pending changes
// (the pending name/note, the staged group ops, the group list's
// un-staged add/edit drafts) and a navigation would close the pane,
// silently dropping the draft. The dialog defers the navigation:
// Update commits the pending changes then navigates, Discard navigates
// dropping them, Cancel (stay) keeps the pane. Copy is product language
// (rule 43), reference-free (§4.43). Esc = stay. Renders through the
// shared Dialog wrapper (role/aria-modal/aria-label + focus trap); the
// Escape listener rides here, as in ConfirmDialog.
import { useEffect } from "react";
import Dialog from "./Dialog";

interface Props {
  onUpdate: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}

export default function PaneLeaveDialog({ onUpdate, onDiscard, onCancel }: Props) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);
  return (
    <Dialog label="Pending changes" onBackdrop={onCancel}>
      <div className="dialog">
        <h3>Pending changes</h3>
        <p className="dim">
          The person pane has pending changes. Update the person, discard the
          changes, or stay and keep editing.
        </p>
        <div className="dialog-actions">
          <button
            className="secondary cancel"
            onClick={onCancel}
            title="stay and keep editing"
            aria-label="stay"
          >
            ⊘
          </button>
          <button className="bad" onClick={onDiscard}>
            Discard
          </button>
          <button className="ok" onClick={onUpdate}>
            ✓ Update person
          </button>
        </div>
      </div>
    </Dialog>
  );
}