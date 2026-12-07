// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #101 (§4.30): the bar's actions ALWAYS act on the selection and never
// confirm (Q2/Q9) — the Edit dialog's scope selector is the only
// object-vs-selection disambiguation. Selection actions grey out at
// N = 0; Undo greys out without a live stage.

interface Props {
  count: number;
  /** #234 (rule 45): a verdict on part of the selection is in flight
      — Accept/Reject disable until it lands */
  verdictInFlight?: boolean;
  /** a staged (Apply) preview is live — Undo becomes available */
  stageLive: boolean;
  /** #103: human summary of the live stage, shown beside the buttons */
  stageText?: string;
  /** with a live stage: re-scope it to the selection; else open the dialog */
  onApply: () => void;
  /** commit the stage (if any) and accept the selection */
  onAccept: () => void;
  /** drop the staged preview (Esc does the same, F1) */
  onUndo: () => void;
  /** open the Edit dialog scoped to the selection */
  onAssign: () => void;
  onReject: () => void;
  onClear: () => void;
}

export default function RuleBar({
  count,
  verdictInFlight,
  stageLive,
  stageText,
  onApply,
  onAccept,
  onUndo,
  onAssign,
  onReject,
  onClear,
}: Props) {
  const none = count === 0;
  return (
    <footer className={none && !stageLive ? "rulebar" : "rulebar active"}>
      {none && !stageLive ? (
        <span className="dim">
          select faces (per card, or a whole group via its header checkbox), then act
        </span>
      ) : (
        <>
          <b>{count}</b>
          <span>selected</span>
        </>
      )}
      {/* #101/§4.24 (Apply/scoped edit) + §4.30 (accept flow) — the
          titles stay reference-free (§4.43) */}
      <button
        disabled={none && !stageLive}
        onClick={onApply}
        title={
          stageLive
            ? "Re-scope the staged preview to the whole selection"
            : "Edit name/group/description — dialog, scope Selection; Apply stages a preview"
        }
      >
        Apply
      </button>
      <button
        className="ok"
        disabled={(none && !stageLive) || !!verdictInFlight} // #234
        onClick={onAccept}
        title={
          stageLive
            ? none
              ? "Commit the staged preview — with nothing selected it accepts the staged faces"
              : `Commit the staged preview, then accept the ${count} selected face(s) — advances in Review`
            : `Accept the ${count} selected face(s) — advances in Review (shortcut: A)`
        }
      >
        ✓ Accept
      </button>
      {stageText && (
        <span
          className="stage-strip"
          title="staged preview — Accept commits it, Undo or Esc reverts it"
        >
          staged: {stageText}
        </span>
      )}
      <button
        disabled={!stageLive}
        onClick={onUndo}
        title="Undo the staged preview — nothing was written yet; Esc does the same (shortcut: F1)"
      >
        Undo
      </button>
      <button
        disabled={none}
        onClick={onAssign}
        title="Open the Edit dialog over the selection — assign a person, set name/group/description"
      >
        Edit…
      </button>
      <button
        className="bad"
        disabled={none || !!verdictInFlight} // #234
        onClick={onReject}
        title={`Reject the ${count} selected face(s) — hidden unless the filter shows them (shortcut: R)`}
      >
        ✗ Reject
      </button>
      <button className="secondary" disabled={none} onClick={onClear} title="Clear the selection">
        clear
      </button>
    </footer>
  );
}
