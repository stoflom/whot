// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #331 — the top bar subtree, extracted verbatim from App.tsx's render
// (the header element: the mark, the three mode tabs, the busy roller,
// the Review-lock indicator, the DB-wide status totals and the
// ↻ / ? / ⚙ / About buttons). #389 (v26.0, §3): the global Show filter
// is GONE from the top bar — the status filter lives in the Person
// Tree's pinned header as the tree's own filter (§4.10). App stays the
// state owner — the props ARE the existing values and callbacks,
// relocated. The contract suite (C1–C74) pins the surface.
import type { FaceFilter } from "../viewFilters";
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
  /** the #123 drop-or-accept guard wrapping every tab switch */
  confirmContext: (fn: () => void) => Promise<unknown> | void;
  setMode: (m: Mode) => void;
  setImageId: (id: number | null) => void;
  setSplitImageId: (id: number | null) => void;
  /** #176 (§4.41): the Person tab with no anchor opens the picker */
  setPickPersonDialog: (v: boolean) => void;
  /** #389: still the tree's status filter setter — the Person tab's
      no-anchor path lands the tree on All (#176; the dialog and this
      nudge both retire with #390) */
  changeFaceFilter: (f: FaceFilter) => void;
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
  confirmContext,
  setMode,
  setImageId,
  setSplitImageId,
  setPickPersonDialog,
  changeFaceFilter,
  refresh,
  setError,
  setHelpOpen,
  setSettingsOpen,
  setAboutOpen,
}: Props) {
  return (
    <header className="topbar">
      {/* #198 (§4.9): the whot mark beside the title */}
      <img className="topbar-logo" src="/whot.svg" alt="" />
      <h1>WhoT <span className="dim">Face Manager</span></h1>
      <nav>
        <button
          className={mode === "review" ? "active" : ""}
          onClick={() =>
            // #123: a tab switch is a view-context change
            confirmContext(() => {
              setMode("review");
              setImageId(null);
              setSplitImageId(null); // #55 (§4.19): explicit navigation ends focus mode
            })
          }
        >
          Review <span className="pill">{pendingCount}</span>
        </button>
        <button
          className={mode === "rolls" ? "active" : ""}
          onClick={() =>
            confirmContext(() => {
              setMode("rolls");
              setSplitImageId(null); // #55 (§4.19)
            })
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
              setSplitImageId(null); // #55 (§4.19)
              // #176 (§4.41): no anchor yet — land in Person mode with
              // the tree filter at All (every status is listed) and
              // point at the tree
              if (personId == null) {
                changeFaceFilter("all");
                setPickPersonDialog(true);
              }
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
            {/* #100: an animated roller — a static word is too easy to miss */}
            <span className="busy-roller" title="working…" />
            <span className="dim">working…</span>
          </>
        )}
        {/* #389 (v26.0, §3): the Show select is GONE from the top bar —
            the status filter lives in the Person Tree's pinned header
            and prunes the tree only (§4.10). */}
        {/* #188 (§4.40) → #389 (v26.0, §3/§4.40): the padlock is GONE
            with the lock — the mode selector is the only mode surface
            (§4.40 v26.0: no padlock, no disabled control), and the
            status filter lives in the tree header (§4.10). */}
        {/* #179 (§4.41): the DB-wide status totals — always visible,
            an overview of the database; never scoped to the anchor,
            the mode or the filter */}
        <span className="status-counts" title="totals in the database">
          <span className="c-prov" title="new faces">★ {statusTotals.provisional}</span>
          <span className="c-conf" title="accepted faces">✓ {statusTotals.confirmed}</span>
          <span className="c-rej" title="rejected faces">✗ {statusTotals.rejected}</span>
        </span>
        <button
          className="ghost"
          onClick={() => refresh().catch((e) => setError(String(e)))}
          title="Refresh"
        >
          ↻
        </button>
        {/* v12.2 (#279): ? opens the shortcuts help screen — ? is now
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
        {/* #383 (rule 55): the About button — ABOUT.txt + app version */}
        <button className="ghost" onClick={() => setAboutOpen(true)} title="About WhoT">
          About
        </button>
      </span>
    </header>
  );
}
