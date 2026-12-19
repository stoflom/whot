// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the top bar subtree (the header element: the mark, the three mode
// tabs, the busy roller, the DB-wide status totals and the ↻ / ? / ⚙ /
// About buttons). There is no global Show filter in the top bar — the
// status filter lives in the Person Tree's pinned header as the tree's
// own filter (§4.10). App stays the state owner — the props ARE the
// values and callbacks. The contract suite (C1–C74) pins the surface.
import type { Mode } from "../sections";

export interface StatusTotals {
  provisional: number;
  confirmed: number;
  rejected: number;
}

interface Props {
  mode: Mode;
  pendingCount: number;
  busy: boolean;
  statusTotals: StatusTotals;
  personId: number | null;
  /** (#485): the open full image — the Rolls tab closes the detail pane
      only when there is no open image (rolls browsing) */
  imageId: number | null;
  /** (#485): the pane-aware context guard — `closesPane` marks the
      actions that close the person pane while it holds a pending delta */
  confirmContext: (fn: () => void, closesPane?: boolean) => void;
  setMode: (m: Mode) => void;
  setImageId: (id: number | null) => void;
  setSplitImageId: (id: number | null) => void;
  refresh: () => Promise<unknown>;
  setError: (e: string | null) => void;
  setHelpOpen: (v: boolean) => void;
  setSettingsOpen: (v: boolean) => void;
  setAboutOpen: (v: boolean) => void;
}

export default function TopBar({
  mode,
  pendingCount,
  busy,
  statusTotals,
  personId,
  imageId,
  confirmContext,
  setMode,
  setImageId,
  setSplitImageId,
  refresh,
  setError,
  setHelpOpen,
  setSettingsOpen,
  setAboutOpen,
}: Props) {
  return (
    <header className="topbar">
      {/* (§4.9): the whot mark beside the title*/}
      <img className="topbar-logo" src="/whot.svg" alt="" />
      <h1>WhoT <span className="dim">Face Manager</span></h1>
      <nav>
        <button
          className={mode === "review" ? "active" : ""}
          onClick={() =>
            // a tab switch is a view-context change
            confirmContext(() => {
              setMode("review");
              setImageId(null);
              setSplitImageId(null); // (§4.19): explicit navigation ends focus mode
            })
          }
        >
          Review <span className="pill">{pendingCount}</span>
        </button>
        <button
          className={mode === "rolls" ? "active" : ""}
          onClick={() =>
            // (#485): the Rolls tab closes the detail pane only when
            // browsing (no open image) — guarded then; with an image open
            // the pane survives, so it runs direct
            confirmContext(() => {
              setMode("rolls");
              setSplitImageId(null); // (§4.19)
            }, imageId == null)
          }
        >
          Rolls
        </button>
        <button
          className={mode === "person" ? "active" : ""}
          onClick={() =>
            confirmContext(() => {
              setMode("person");
              setImageId(null);
              setSplitImageId(null); // (§4.19)
              // (decision 9): no anchor → a PLAIN mode switch;
              // the right pane shows the status Overview (rule 57). No
              // picker dialog, no filter nudge.
            })
          }
          title={
            personId == null
              ? "no person anchored yet — pick one in the tree"
              : undefined
          }
        >
          Person
        </button>
      </nav>
      <span className="topbar-right">
        {busy && (
          <>
            {/* an animated roller — a static word is too easy to miss*/}
            <span className="busy-roller" title="working…" />
            <span className="dim">working…</span>
          </>
        )}
        {/* (v26.0, §3): the Show select is GONE from the top bar —
            the status filter lives in the Person Tree's pinned header
            and prunes the tree only (§4.10). */}
        {/* (§4.40) → (v26.0, §3/§4.40): the padlock is GONE
            with the lock — the mode selector is the only mode surface
            (§4.40 v26.0: no padlock, no disabled control), and the
            status filter lives in the tree header (§4.10). */}
        {/* (§4.41): the DB-wide status totals — always visible,
            an overview of the database; never scoped to the anchor,
            the mode or the filter */}
        <span className="status-counts" title="totals in the database">
          <span className="c-prov" title="new faces">★ {statusTotals.provisional}</span>
          <span className="c-conf" title="accepted faces">✓ {statusTotals.confirmed}</span>
          <span className="c-rej" title="rejected faces">✕ {statusTotals.rejected}</span>
        </span>
        <button
          className="ghost"
          onClick={() => refresh().catch((e) => setError(String(e)))}
          title="Refresh"
        >
          ↻
        </button>
        {/* ? opens the shortcuts help screen — ? is now
            taken in the top bar, which is why the New totals chip
            became ★ */}
        <button
          className="ghost"
          onClick={() => setHelpOpen(true)}
          title="Keyboard shortcuts"
        >
          ?
        </button>
        <button className="ghost" onClick={() => setSettingsOpen(true)} title="Settings">
          ⚙
        </button>
        {/* (rule 55): the About button — ABOUT.txt + app version*/}
        <button className="ghost" onClick={() => setAboutOpen(true)} title="About WhoT">
          About
        </button>
      </span>
    </header>
  );
}
