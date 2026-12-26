// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// The About screen: the project's ABOUT statement and the app
// version, in one dialog. The text is bundled from ABOUT.txt (the file
// the repo ships as the public statement) and the version from
// package.json (the app version source of truth, in lockstep with the
// Tauri bundle — gui-design rule 55). The dialog follows the
// HelpDialog pattern: overlay + Esc handler + click-away dismissal.
import { useEffect } from "react";
import Dialog from "./Dialog";
import pkg from "../../package.json";
import aboutText from "../../ABOUT.txt?raw";
import { paragraphsOf } from "../textBlocks";
import { openManual } from "../api";

interface Props {
  onClose: () => void;
  /** #528: a manual-open failure (missing bundle file / launch) toasts */
  onError: (msg: string) => void;
}

export default function AboutDialog({ onClose, onError }: Props) {
  // the topmost overlay owns Esc — the listener IS its close path
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  return (
    <Dialog label="About WhoT" className="settings-overlay" onBackdrop={onClose}>
      <div className="dialog settings about">
        <h3>WhoT <span className="dim">Face Manager</span></h3>
        <p className="version dim">v{pkg.version}</p>
        {/* #466: flowing paragraphs — the file's hard wraps collapse
            and the statement wraps to fit the dialog */}
        <div className="about-text">
          {paragraphsOf(aboutText).map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
        <div className="dialog-actions">
          {/* #528: opens the bundled manual in the system default
              application; the dialog stays open — the manual is
              external, not a view */}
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
          <button className="secondary" onClick={onClose}>
            close
          </button>
        </div>
      </div>
    </Dialog>
  );
}
