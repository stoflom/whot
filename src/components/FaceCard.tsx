// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

import {
  memo,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { Face, MatchAcc } from "../api";
import { useFaceImage } from "../hooks";
import { isKnownPersonName } from "../personNames";
import { rotStyle } from "../rotation";

interface Props {
  face: Face;
  selected: boolean;
  /** (rule 45): this card's verdict is in flight — the ✓/✕ dim
      and disable until the delta lands (or the flip rolls back) */
  inFlight?: boolean;
  isPrimary: boolean;
  /** §4.9 (#457): the face's match accuracy against its winning
      reference set — the accuracy row's second number, person view
      only. Absent (e.g. the full-image strip, whose cards span
      persons): the card shows the detection confidence alone */
  matchAcc?: MatchAcc;
  onToggle: (id: number) => void;
  /** plain click: select just this card — drops the range anchor */
  onSelectOne: (id: number) => void;
  /** shift-click: select the range from the anchor to this card */
  onRangeSelect: (id: number) => void;
  /** double-click: open the full image (§3 card double-click) */
  onOpen: (id: number) => void;
  /** right-click context menu */
  onContextMenu: (id: number, e: ReactMouseEvent) => void;
  /** the card's person (name + group path) — shown as labels */
  personName?: string;
  personGroup?: string;
  /** total selection size — ★/◈ are single-face actions and grey out
      while this card is part of a multi-selection (#49, §4.14). Passed
      only to selected cards (#109): a stable `undefined` is what lets
      an unselected card's memo hold across toggles elsewhere */
  selSize?: number;
  /** (§4.24): the card's only editable surface — the Edit dialog */
  onEdit: (id: number) => void;
  onPrimary: (id: number) => void;
  onRefcrop: (id: number) => void;
  onReject: (id: number) => void;
  /** §4.58: the card's Delete — the PERMANENT discard under
      the §4.14 effective scope (the selection when this card is part of
      one, else the card; App wires the scope); no confirmation (§4.30) */
  onDelete: (id: number) => void;
  /** (§4.42): ✓ — accept this card as-is (bar semantics, §4.14
      effective-action-scope: the selection when the card is in it) */
  onAccept: (id: number) => void;
  /** (rule 34): start dragging this card — or the whole
      selection it is part of (the payload rule lives in App) */
  onFaceDragStart: (id: number, e: ReactDragEvent) => void;
  /** the drag ended (drop, Esc, cancel) — clears the App payload */
  onFaceDragEnd: () => void;
  /** a face drag hovers this card — valid only with a description */
  onFaceDragOver: (id: number, e: ReactDragEvent) => void;
  onFaceDragLeave: (id: number) => void;
  /** a face drag dropped on this card — copy its description */
  onFaceDropOnCard: (id: number, e: ReactDragEvent) => void;
  /** a description drop is currently hovering this card */
  descTarget: boolean;
}

// (§4.31): memoised — with the grid handlers stable (one useMemo in
// App), every selection/mutation re-render skips the cards whose own
// props did not change (thousands of cards in review mode).
// (§4.24): the card shows labels (name, group, description) + one
// Edit… button — no inline inputs, no blur/commit machinery.
function FaceCard({
  face,
  selected,
  inFlight,
  isPrimary,
  matchAcc,
  onToggle,
  onSelectOne,
  onRangeSelect,
  onOpen,
  onContextMenu,
  personName,
  personGroup,
  selSize,
  onEdit,
  onPrimary,
  onRefcrop,
  onReject,
  onDelete,
  onAccept,
  onFaceDragStart,
  onFaceDragEnd,
  onFaceDragOver,
  onFaceDragLeave,
  onFaceDropOnCard,
  descTarget,
}: Props) {
  const img = useFaceImage(face.id);
  // the labels show the COMMITTED values only — a direct
  // commit re-renders the affected cards from the fresh snapshot
  const nameVal = personName ?? "";
  const groupVal = personGroup ?? "";
  const descVal = face.description ?? "";
  // unowned faces (defensive — none exist since, §4.13): no primary/reference actions
  const unowned = face.person_id == null;
  // #480 (§4.2): reject is a decision about a positive identity claim —
  // it is offered only on the faces of a KNOWN, named person. An
  // `UnknownN` link carries no identity claim and a `RejectedN` bin face
  // is already postponed, so the ✕ greys out with copy saying why (the
  // backend guards the same rule — defence in depth)
  // #480: a personless face carries no identity claim either (the
  // backend's INNER JOIN drops it) — personName undefined = no person
  const rejectable = personName != null && isKnownPersonName(personName);
  // (§4.14): this card is part of a multi-selection — ★/◈ cannot
  // apply to more than one face, so they are greyed out, never re-routed
  const scopeMulti = selected && (selSize ?? 0) > 1;
  const scopeLabel = scopeMulti ? ` (${selSize} selected)` : "";

  return (
    <div
      className={`face-card status-${face.link_status}${selected ? " selected" : ""}${descTarget ? " desc-target" : ""}`}
      data-face-id={face.id}              // accept-&-next scroll target
      title={face.name}
      // (rule 34): the card is a drag source — the payload is
      // the whole selection when this card is part of one (App decides)
      draggable
      // fix: a plain press on an UNSELECTED card selects it
      // first, so a drag started immediately carries it; the payload rule
      // (selection vs single) then applies uniformly. Modifier presses
      // (ctrl/shift) keep the click handler's semantics untouched.
      onMouseDown={(e) => {
        if (
          e.button !== 0 ||
          e.ctrlKey ||
          e.metaKey ||
          e.shiftKey ||
          selected ||
          (e.target as HTMLElement).closest(".face-check, input, textarea, button")
        )
          return;
        onSelectOne(face.id);
      }}
      onDragStart={(e) => onFaceDragStart(face.id, e)}
      onDragEnd={onFaceDragEnd}
      onDragOver={(e) => onFaceDragOver(face.id, e)}
      onDragLeave={() => onFaceDragLeave(face.id)}
      onDrop={(e) => onFaceDropOnCard(face.id, e)}
      onDoubleClick={() => onOpen(face.id)}
      onContextMenu={(e) => onContextMenu(face.id, e)}
      // (§4.17): ctrl/cmd-click toggles the selection; plain
      // click drops the anchor (selects just this card), shift-click
      // selects the range from the anchor — double-click-to-open is
      // unaffected
      onClick={(e) => {
        // clicks inside the card's own controls — checkbox, Edit and the
        // ★/◈/✕ buttons — are theirs, never a re-selection: a
        // multi-selection must survive acting on one card
        if (
          (e.target as HTMLElement).closest(
            ".face-check, input, textarea, button"
          )
        )
          return;
        if (e.shiftKey) {
          onRangeSelect(face.id);
        } else if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          onToggle(face.id);
        } else {
          onSelectOne(face.id);
        }
      }}
    >
      <label className="face-check">
        <input
          type="checkbox"
          // the checkbox toggles THIS face; the range select is the
          // CARD's shift-click (the checkbox swallows it — §4.14)
          title="Select — click toggles this face; Shift-click the card selects a range"
          checked={selected}
          onChange={() => onToggle(face.id)}
        />
      </label>
      <div className="face-img">
        {img ? (
          // the crop's stored display rotation, independent of the
          // full-image rotation. fix: draggable={false} —
          // otherwise pressing on the crop (most of the card's area) starts
          // a native IMAGE drag (a URL, copy-only) that WebKit never drops
          // back into the app; the card div is the drag source
          <img
            src={img}
            alt=""
            style={rotStyle(face.rotation, face.inversion)}
            draggable={false}
          />
        ) : (
          <div className="face-img-loading" />
        )}
        {/* the name sits inside the frame, at the top — its own strip*/}
        <span
          className={`card-label name${nameVal ? "" : " is-empty"}`}
          title="Person name"
        >
          {nameVal || "–"}
        </span>
        {isPrimary && <span className="face-badge primary">★</span>}
        <span className={`face-badge status status-${face.link_status}`}>
          {face.link_status === "provisional"
            ? "new"
            : face.link_status === "confirmed"
              ? "✓"
              : "✕"}
        </span>
      </div>
      {/* group and description as full-width rows, then accuracy +
          Edit… — the three fields stay visually distinct */}
      <div className="card-row">
        <span
          className={`card-label group${groupVal ? "" : " is-empty"}`}
          title="Group — edit via the Edit… dialog"
        >
          {groupVal || "Friends|School"}
        </span>
      </div>
      <div className="card-row">
        <span
          className={`card-label desc${descVal ? "" : " is-empty"}`}
          title="Description — edit via the Edit… dialog"
        >
          {descVal || "description"}
        </span>
      </div>
      <div className="card-foot">
        {/* §4.9 (#457): three glyph-prefixed read-only numbers — ◉
            detection confidence, ⬆ max and x̄ mean cosine to the
            winning reference set (the latter two, person view only);
            the glyphs keep the row compact so the ✎ always fits, and
            the tooltips keep the three clearly apart */}
        <span
          className="face-conf"
          title="Detection confidence — how sure the face detector was that a face is in this crop (read-only; also ranks the reference crops)"
        >
          ◉{Math.round(face.confidence * 100)}%
        </span>
        {matchAcc != null && (
          <>
            <span
              className="face-match"
              title="Match accuracy — max (best) cosine similarity to the face's winning reference set (read-only)"
            >
              ⬆{Math.round(matchAcc.sim * 100)}%
            </span>
            <span
              className="face-match"
              title="Match accuracy — mean cosine similarity to the face's winning reference set (read-only)"
            >
              x̄{Math.round(matchAcc.mean * 100)}%
            </span>
          </>
        )}
        {/* §4.24: the card's Edit opens the shared dialog at scope
            Card — the title stays reference-free (§4.43) */}
        <button
          className="ghost card-edit edit"
          onClick={() => onEdit(face.id)}
          title="Edit name/group/description — dialog, scope Card"
        >
          ✎
        </button>
      </div>
      <div className="face-actions">
        <button
          title={
            scopeMulti
              ? `Set as primary face${scopeLabel} — single-face action, not available`
              : isPrimary
                ? "Primary face"
                : "Set as primary face"
          }
          className={isPrimary ? "on" : ""}
          disabled={unowned || isPrimary || scopeMulti}
          onClick={() => !isPrimary && onPrimary(face.id)}
        >
          ★
        </button>
        <button
          title={
            scopeMulti
              ? `Add as reference face${scopeLabel} — single-face action, not available`
              : "Add as reference face"
          }
          onClick={() => onRefcrop(face.id)}
          disabled={face.link_status !== "confirmed" || unowned || scopeMulti}
        >
          ◈
        </button>
        {/* §4.35/#480: a rejected face renders no REJECT button (it is
            already postponed). #177/§4.42: the ✓ renders for every
            face accept can still address — a confirmed card needs none
            (its status badge reads ✓); a rejected face's ✓ confirms its
            link as-is (#480 D2 — "these faces are this unknown-to-me
            person"). §4.14 scope model: the card's glyphs act on the
            CARD — the titles never name the selection. */}
        {face.link_status !== "confirmed" && (
          <button
            className={`card-accept${inFlight ? " in-flight" : ""}`}
            disabled={inFlight} // (rule 45)
            title={
              "Accept this card as-is" +
              (face.link_status === "rejected"
                ? " — confirms the link to the person it sits on: a bin face stays with its bin person (these faces are this unknown-to-me person)"
                : "")
            }
            onClick={() => onAccept(face.id)}
          >
            ✓
          </button>
        )}
        {face.link_status !== "rejected" && (
          <button
            className={`card-reject${inFlight ? " in-flight" : ""}`}
            disabled={inFlight || !rejectable} // (rule 45; #480 — unknown/bin faces carry no identity claim)
            title={
              !rejectable
                ? // #480 (§4.2): reject applies only to a known-person link —
                  // product-language copy saying why, reference-free (§4.43)
                  "Reject applies only to a known-person link — this face sits on an unknown cluster or a rejected-bin person (no identity claim to reject); assign it to a person instead"
                : // (§4.58): Reject rejects the LINK to the person — the
                  // face moves onto a rejected cluster person and stays
                  // recoverable; the face itself is only ever discarded by
                  // Delete. The titles stay reference-free (§4.43).
                  "Reject — the link to the person is rejected: the face moves onto a rejected cluster person and stays recoverable (Delete discards the face itself)"
            }
            onClick={() => rejectable && onReject(face.id)}
          >
            ✕
          </button>
        )}
        {/* §4.58: Delete is PERMANENT — the card's own
            discard of the card's face (§4.14 scope model; App wires
            it); no confirmation dialog (§4.30). Never disabled — a
            discarded face leaves the grid, so a scope can't be all-
            discarded (the menu's rule, §4.58) */}
        <button
          className="bad card-delete"
          title="Delete this card — permanently discards the face; it leaves every view, count and corpus for good"
          onClick={() => onDelete(face.id)}
        >
          🗑
        </button>
      </div>
    </div>
  );
}

export default memo(FaceCard);
