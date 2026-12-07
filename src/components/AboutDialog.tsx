// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// The About screen (#383): the project's ABOUT statement and the app
// version, in one dialog. The text is bundled from ABOUT.txt (the file
// the repo ships as the public statement) and the version from
// package.json (the app version source of truth, in lockstep with the
// Tauri bundle — gui-design v25.0, rule 55). The dialog follows the
// HelpDialog pattern: overlay + Esc handler + click-away dismissal.
import { useEffect } from "react";
import Dialog from "./Dialog";
import pkg from "../../package.json";
import aboutText from "../../ABOUT.txt?raw";

interface Props {
  onClose: () => void;
}

export default function AboutDialog({ onClose }: Props) {
  // #248: the topmost overlay owns Esc — the listener IS its close path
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
        <pre className="about-text">{aboutText}</pre>
        <div className="dialog-actions">
          <button className="secondary" onClick={onClose}>
            close
          </button>
        </div>
      </div>
    </Dialog>
  );
}
