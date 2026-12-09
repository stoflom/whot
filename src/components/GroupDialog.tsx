// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import PathTypeahead, { type SuggestOption } from "./PathTypeahead";
import Dialog from "./Dialog";

// §4.16 (#50/#165) — edit a group path: rename/move a branch or move
// persons into a group. The path is `|`-separated; empty seats the
// person by state (§4.35), and the backend rejects the five reserved
// segments (Ungrouped/New/Accepted/Rejected/Unknown).

interface Props {
  title: string;
  body: string;
  defaultPath: string;
  submitLabel: string;
  onSubmit: (path: string) => void;
  onCancel: () => void;
  /** #97: suggestions over the existing group paths */
  options: SuggestOption[];
}

export default function GroupDialog({
  title,
  body,
  defaultPath,
  submitLabel,
  onSubmit,
  onCancel,
  options,
}: Props) {
  // #248: the topmost overlay owns Esc — a field-level onEscape covers
  // only the typeahead, so Esc must work from the dialog body too
  // (ConfirmDialog/FaceMergeDialog idiom)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);
  const [path, setPath] = useState(defaultPath);
  useEffect(() => setPath(defaultPath), [defaultPath]);
  // #67/#92: group paths are structural — the default selects them whole.
  // #164 retired #92's append mode: no menu pre-fills a '|'-terminated
  // path anymore (the root/branch Add group… producer is gone), so every
  // open is wholesale-replacement.
  const submit = () => onSubmit(path);
  return (
    <Dialog label={title} onBackdrop={onCancel}>
      <div className="dialog">
        <h3>{title}</h3>
        <p className="dim">{body}</p>
        {/* #131 (§4.33): action row above the typeahead — its suggestions
            open downward and would obscure a bottom row */}
        <div className="dialog-actions">
          <button className="secondary cancel" onClick={onCancel} title="cancel" aria-label="cancel">
            ⊘
          </button>
          <button onClick={submit}>{submitLabel}</button>
        </div>
        <label>
          Group
          <PathTypeahead
            autoFocus
            className="input-group"
            value={path}
            onChange={setPath}
            options={options}
            title="Group path — '|' separated, e.g. family|smiths (empty = ungrouped)"
            placeholder="e.g. family|smiths (empty = ungrouped)"
            onSubmit={submit}
            onEscape={onCancel}
          />
        </label>
      </div>
    </Dialog>
  );
}
