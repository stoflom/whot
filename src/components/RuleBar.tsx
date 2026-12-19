// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// (§4.30): the bar's actions ALWAYS act on the selection and never
// confirm (Q2/Q9) — the Edit dialog's scope selector is the only
// object-vs-selection disambiguation. Selection actions grey out at
// N = 0. There is no Apply (the dialog commits directly) and no Undo
// (a committed edit is undone by Revert, §4.59). The bar is `✎ · ✓ · ✕ · 🗑 · ⇄ · Revert ·
// clear` (§4.61 — the icon-table actions are icon-only buttons,
// their tooltips carrying the names) — 🗑 (§4.58) is the permanent
// discard; ⇄ (§4.62/#446) rematches the selection's pending faces —
// UnknownN or named — onto the known persons; Revert (§4.59) restores the
// import-time provisional link.

interface Props {
  count: number;
  /** (rule 45): a verdict on part of the selection is in flight
      — Accept/Reject disable until it lands */
  verdictInFlight?: boolean;
  /** (§4.62): how many selected faces are eligible to rematch — the
      ⇄ entry greys out when none are */
  rematchable: number;
  /** #480 (§4.2): how many selected faces sit on a known, named
      person — the ✕ entry greys out when none are (reject is a
      decision about a positive identity claim; the backend skips the
      rest per face — defence in depth for mixed selections) */
  rejectable: number;
  /** open the Edit dialog scoped to the selection */
  onAssign: () => void;
  /** accept the selection (advances in Review) */
  onAccept: () => void;
  onReject: () => void;
  /** §4.58: permanently discard the selection — no dialog */
  onDelete: () => void;
  /** §4.62: rematch the selection's eligible pending faces */
  onRematch: () => void;
  /** §4.59: restore the selection's import-time provisional link
      — the DB-based undo; no dialog */
  onRevert: () => void;
  onClear: () => void;
}

export default function RuleBar({
  count,
  verdictInFlight,
  rematchable,
  rejectable,
  onAssign,
  onAccept,
  onReject,
  onDelete,
  onRematch,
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
      {/* §4.24 (Edit/scoped edit) + §4.30 (accept flow) — the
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
        disabled={none || !!verdictInFlight}
        onClick={onAccept}
        title={`Accept the ${count} selected face(s) — advances in Review (shortcut: A)`}
      >
        ✓
      </button>
      <button
        className="reject"
        disabled={none || !!verdictInFlight || rejectable === 0}
        onClick={() => rejectable > 0 && onReject()}
        title={
          rejectable === 0 && !none
            ? // #480 (§4.2): reject applies only to a known-person link —
              // product-language copy saying why, reference-free (§4.43)
              "Reject applies only to a known-person link — the selection's faces sit on unknown clusters or rejected-bin persons (no identity claim to reject); assign them to a person instead (shortcut: R)"
            : `Reject the ${count} selected face(s) — rejects the link to the person: the faces move onto rejected cluster persons and stay recoverable; the Rejected filter lists them (🗑 discards the faces themselves) (shortcut: R)`
        }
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
        className="rematch"
        disabled={none || rematchable === 0}
        onClick={onRematch}
        title={
          rematchable > 0
            ? `Rematch ${rematchable} pending face(s) onto the known persons — re-scan the confirmed named corpus; unmatched faces stay put`
            // #446: eligibility is NOT UnknownN-only — a named
            // person's pending faces are re-judgeable too (rematch.ts)
            : "Rematch pending faces onto the known persons — only new (provisional) faces are eligible; named persons qualify too"
        }
      >
        ⇄
      </button>
      <button
        disabled={none}
        onClick={onRevert}
        title={`Restore the ${count} selected face(s) to their provisional (import-time) person — undoes a reassignment; for a rejected face this is the way back when the provisional assignment was right after all (it becomes New again); a face already on its provisional person is left untouched`}
      >
        Revert
      </button>
      <button className="secondary" disabled={none} onClick={onClear} title="Clear the selection">
        clear
      </button>
    </footer>
  );
}