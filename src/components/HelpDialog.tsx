// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the ? help screen: the shortcuts list is its own overlay (the
// settings popover carries only value fields; §4.48). A
// plain modal dialog like every other overlay: registers with the
// overlay registry (useOwnsKeyboard), carries the window-level
// Esc handler and click-away dismissal.
import { useEffect } from "react";
import Dialog from "./Dialog";
import { openManual } from "../api";

interface Props {
  onClose: () => void;
  /** #528: a manual-open failure (missing bundle file / launch) toasts */
  onError: (msg: string) => void;
}

export default function HelpDialog({ onClose, onError }: Props) {
  // the topmost overlay owns Esc — a field-level escape cannot
  // cover a list-only dialog, so this listener IS its Esc
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  return (
    <Dialog label="Shortcuts" className="settings-overlay" onBackdrop={onClose}>
      <div className="dialog settings">
        <h3>Shortcuts</h3>
        <div className="shortcuts">
          <ul>
            <li><b>←</b> / <b>→</b> — previous / next person (Review, from the person under the cursor if none is selected); in the person view, the person's clusters; with a full image open in any view, the open image's roll images — except when a person-tree row, Rolls branch header or pane divider has keyboard focus, where they belong to that control instead</li>
            <li><b>Ctrl-G</b> — select/deselect the group under the cursor (else the hovered or last-selected card's section)</li>
            <li><b>Space</b> — toggle selection of the hovered / last-selected card (with a tree row focused, Space activates the row instead)</li>
            <li><b>↑</b> / <b>↓</b> — move focus through the visible rows of the person tree (person rows and group branches alike; Tab reaches the tree first)</li>
            <li><b>person tree</b> — Enter / Space select the focused person or toggle a group branch; → expands a collapsed branch; ← collapses an expanded branch, otherwise moves to its parent group. Rolls branch headers: Enter / Space toggle and select. Pane dividers: ← / → resize by 20px</li>
            <li><b>Ctrl-A</b> — select all displayed faces of the open image in full view (the status filter applies), otherwise all cards in the current view</li>
            <li><b>Ctrl-U</b> — clear the selection</li>
            <li><b>A</b> / <b>R</b> — accept / reject the selection (the hovered card if nothing is selected)</li>
            <li><b>E</b> — edit the selection (the hovered card if nothing is selected)</li>
            <li><b>D</b> / <b>Del</b> — delete the selection's faces (the hovered card if nothing is selected); with no face scope, soft-delete the open person</li>
            <li><b>Shift-D</b> / <b>Shift-Del</b> — hard delete the open person (deleted persons only)</li>
            <li><b>Alt-R</b> — restore the selection to its import-time persons (the hovered card if nothing is selected)</li>
            <li><b>Alt-F</b> — open the hovered card's full image</li>
            <li><b>click</b> — select a single card (drops the range anchor)</li>
            <li><b>Shift-click</b> — select everything from the anchor to the clicked card</li>
            <li><b>Ctrl-click</b> — toggle a face card in the selection</li>
            <li><b>Esc</b> — close split, dialog or context menu</li>
            <li><b>Enter</b> — commit an edited field; in Review, accept & next (no field focused)</li>
            <li>face-card name — assign that person (asks: this face or whole group — unless the card is selected, then the whole selection)</li>
            <li>double-click — rename a person · open a face's full image</li>
            <li>right-click — context menus on tiles and images</li>
          </ul>
        </div>
        <div className="dialog-actions">
          {/* #528: the About dialog's User manual… twin — opens the
              bundled manual in the system default application; the
              dialog stays open (the manual is external, not a view) */}
          <button
            className="secondary"
            onClick={() =>
              openManual().catch((e) =>
                onError(e instanceof Error ? e.message : String(e)),
              )
            }
          >
            User manual…
          </button>
          <button className="secondary" onClick={onClose}>close</button>
        </div>
      </div>
    </Dialog>
  );
}
