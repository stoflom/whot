// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the ONE full-image header bar. Both
// full-image surfaces (the card-double-click focus split and the Rolls
// image detail) render this component instead of their two stacked
// bars: the original's full path (truncated, dim facts in the hover
// tooltip) + Copy, the ‹ n/m images › cluster (the same image-roll step
// on both surfaces — rule 46/#486), the ⟳/⟲ stored rotation, and the
// surface's close/back control. Pure render — the stepping, rotation
// and close handlers are the caller's (the dialog lives in them).
import type { ReactNode } from "react";
import type { ImageRow } from "../api";
import { inversionNote } from "../rotation";
import { CopyButton } from "./ErrorNotice";

export interface FullImageBarProps {
  img: ImageRow;
  /** the Rolls detail shows the type (raw/processed); the focus
      surface does not */
  rtype?: string | null;
  /** the shared image-roll step (one command per press; guarded by the
      caller) */
  step: (dir: 1 | -1) => void;
  /** the step is clamped at both ends: off-list / first / last */
  canPrev: boolean;
  canNext: boolean;
  /** the roll's image count — the `m` of `n/m images` (0 → `–`) */
  total: number;
  /** the open image's position in that roll (-1 → `–/m images`) */
  pos: number;
  /** the stored display rotation — the context-menu twin */
  onRotate: (delta: 90 | -90) => void;
  /** the stored display flip (#452, §4.32) — the axis bit toggles
      (lr then tb yields both); the context-menu twin */
  onFlip: (axis: "lr" | "tb") => void;
  /** (rule 51): the annotated-image export dialog — the
      context-menu twin */
  onExport: () => void;
  /** the surface's close/back control (the ← person button / Esc on
      the split — it also returns the right pane to the open-time
      person (#564); ← rolls on the detail) */
  close: ReactNode;
}

export function FullImageBar(p: FullImageBarProps) {
  const { img } = p;
  // the ORIGINAL file's full path — never the /tmp viewer
  // fallback copy. The dim facts (W×H · state · type · rotated) ride in
  // the hover tooltip so the bar stays a single line
  const tooltip =
    `${img.primary_path} · ${img.width}×${img.height} · ${img.state}` +
    (p.rtype ? ` · ${p.rtype}` : "") +
    (img.rotation ? ` · rotated ${img.rotation}°` : "") +
    inversionNote(img.inversion);
  return (
    <div className="full-image-bar">
      <span className="full-image-path" title={tooltip}>
        {img.primary_path}
      </span>
      <CopyButton text={img.primary_path} />
      <button
        className="ghost"
        onClick={() => p.step(-1)}
        disabled={!p.canPrev}
        title="previous image (←)"
      >
        ‹
      </button>
      {/* the counter is LABELLED — it always counts IMAGES,
          whatever mode or person opened the view (#486) */}
      <span className="nav-pos">
        {p.total > 0
          ? `${p.pos === -1 ? "–" : p.pos + 1}/${p.total} images`
          : "–"}
      </span>
      <button
        className="ghost"
        onClick={() => p.step(1)}
        disabled={!p.canNext}
        title="next image (→)"
      >
        ›
      </button>
      <button
        className="ghost"
        onClick={() => p.onRotate(90)}
        title="Rotate 90° clockwise (stored)"
      >
        ⟳
      </button>
      <button
        className="ghost"
        onClick={() => p.onRotate(-90)}
        title="Rotate 90° counter-clockwise (stored)"
      >
        ⟲
      </button>
      {/* #452 (§4.32): the stored-flip twin of ⟳/⟲ — each glyph
          toggles its axis bit, so L-R then B-T yields `both` */}
      <button
        className="ghost"
        onClick={() => p.onFlip("lr")}
        title="Flip left↔right (stored)"
      >
        ↔
      </button>
      <button
        className="ghost"
        onClick={() => p.onFlip("tb")}
        title="Flip top↕bottom (stored)"
      >
        ↕
      </button>
      <button
        className="ghost"
        onClick={p.onExport}
        title="Export annotated image… (rectangles + names)"
      >
        ⤓
      </button>
      {p.close}
    </div>
  );
}
