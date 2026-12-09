// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #101 (§4.30): the bar's actions ALWAYS act on the selection and never
// confirm (Q2/Q9) — the Edit dialog's scope selector is the only
// object-vs-selection disambiguation. Selection actions grey out at
// N = 0. v27.0 (#396): the staged-preview level is gone, so there is no
// Apply (the dialog commits directly) and no Undo (a committed edit is
// undone by Revert, §4.59). The bar is `✎ · ✓ · ✕ · 🗑 · Revert ·
// clear` (§4.61, #412 — the icon-table actions are icon-only buttons,
// their tooltips carrying the names) — 🗑 (§4.58, #397) is the permanent
// discard; Revert (§4.59, #399) restores the import-time provisional link.

interface Props {
  count: number;
  /** #234 (rule 45): a verdict on part of the selection is in flight
      — Accept/Reject disable until it lands */
  verdictInFlight?: boolean;
  /** open the Edit dialog scoped to the selection */
  onAssign: () => void;
  /** accept the selection (advances in Review) */
  onAccept: () => void;
  onReject: () => void;
  /** §4.58 (#397): permanently discard the selection — no dialog */
  onDelete: () => void;
  /** §4.59 (#399): restore the selection's import-time provisional link
      — the DB-based undo; no dialog */
  onRevert: () => void;
  onClear: () => void;
}

export default function RuleBar({
  count,
  verdictInFlight,
  onAssign,
  onAccept,
  onReject,
  onDelete,
  onRevert,
  onClear,
}: Props) {
  const none = count === 0;
  return (
    <footer className={none ? "rulebar" : "rulebar active"}>
      {none ? (
        <span className="dim">
          select faces (per card, or a whole group via its header checkbox), then act
        </span>
      ) : (
        <>
          <b>{count}</b>
          <span>selected</span>
        </>
      )}
      {/* #101/§4.24 (Edit/scoped edit) + §4.30 (accept flow) — the
          titles stay reference-free (§4.43) */}
      <button
        className="edit"
        disabled={none}
        onClick={onAssign}
        title="Edit… — open the Edit dialog over the selection: assign a person, set name/group/description; Accept writes it to the DB"
      >
        ✎
      </button>
      <button
        className="ok"
        disabled={none || !!verdictInFlight} // #234
        onClick={onAccept}
        title={`Accept the ${count} selected face(s) — advances in Review (shortcut: A)`}
      >
        ✓
      </button>
      <button
        className="reject"
        disabled={none || !!verdictInFlight} // #234
        onClick={onReject}
        title={`Reject the ${count} selected face(s) — rejects the link to the person: the faces move onto rejected cluster persons and stay recoverable; hidden unless the filter shows them (🗑 discards the faces themselves) (shortcut: R)`}
      >
        ✕
      </button>
      <button
        className="bad"
        disabled={none}
        onClick={onDelete}
        title={`Delete the ${count} selected face(s) — permanently discards them; they leave every view, count and corpus for good`}
      >
        🗑
      </button>
      <button
        disabled={none}
        onClick={onRevert}
        title={`Restore the ${count} selected face(s) to their provisional (import-time) state — undoes a reassignment; a face already provisional is left untouched`}
      >
        Revert
      </button>
      <button className="secondary" disabled={none} onClick={onClear} title="Clear the selection">
        clear
      </button>
    </footer>
  );
}