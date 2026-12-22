// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// §4.59/#495 — the single Restore confirmation: a scope holding
// Accepted faces asks ONCE, with the Accepted count, whether they
// are to be restored too. "Restore the rest only" declines just the
// Accepted subset (the rest of the scope is restored); the ⊘ button
// aborts the whole restore. The body stays reference-free (§4.43).
import { useEffect } from "react";
import Dialog from "./Dialog";

export default function ConfirmRestoreDialog({
  accepted,
  total,
  onRestoreAll,
  onRestoreRest,
  onCancel,
}: {
  /** Accepted faces in the scope */
  accepted: number;
  /** faces in the whole scope */
  total: number;
  onRestoreAll: () => void;
  onRestoreRest: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);
  const rest = total - accepted;
  return (
    <Dialog label="Restore accepted faces?" onBackdrop={onCancel}>
      <div className="dialog">
        <h3>Restore accepted faces?</h3>
        <p className="dim">
          There {accepted === 1 ? "is" : "are"} {accepted} face{accepted === 1 ? "" : "s"} which
          {" "}have been accepted, must {accepted === 1 ? "it" : "they"} also be restored?
        </p>
        <div className="dialog-actions">
          <button className="secondary cancel" onClick={onCancel} title="cancel" aria-label="cancel">
            ⊘
          </button>
          <button className="secondary" onClick={onRestoreRest} disabled={rest === 0}>
            Restore the rest only ({rest})
          </button>
          <button className="ok" onClick={onRestoreAll}>
            Restore all ({total})
          </button>
        </div>
      </div>
    </Dialog>
  );
}
