// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

import { memo, type MouseEvent as ReactMouseEvent } from "react";
import type { Face } from "../api";
import { useRotatedImage, imagePreview } from "../hooks";
import { displayDims, flipScale, rotatedRect } from "../rotation";

// Full-size image with one active, name-labelled rectangle per visible face
// (design §4.11): percentage-scaled from the canonical images.width/height
// space, status-coloured, click selects (§4.17 semantics, #436). The card ↔ rect hover
// highlight is synced imperatively via data-sync-hover (App's delegated
// mousemove listener) — no hover props, no re-render.

interface Props {
  imageId: number;
  /** canonical coordinate space (images.width / images.height, schema) */
  width: number;
  height: number;
  /** every face of the open image (§4.11: no status filter
      hides a face — the rectangles draw them all, status-coloured) */
  faces: Face[];
  sel: Set<number>;
  /** #436 — dispatches by modifier: plain focuses + anchors (§4.37),
      Ctrl/Cmd toggles, Shift ranges (§4.17) */
  onRectClick: (id: number, e: ReactMouseEvent) => void;
  /** right-click menu on the face rectangles; the image area gets its own
      functional menu (open in system viewer) because the webkit default
      menu entries don't work in Tauri (#32/#33) */
  onFaceContextMenu?: (id: number, e: ReactMouseEvent) => void;
  onImageContextMenu?: (e: ReactMouseEvent) => void;
  /** the image's stored display rotation (CW) — the preview is
      rotated and every rectangle is mapped into display space */
  rotation?: number;
  /** the image's stored display flip (none/lr/tb/both) — the preview
      pixels are already rotated, so the flip is a pure CSS screen-space
      mirror (no pixel work), and every rectangle is mirrored inside the
      display frame (§4.32: rotation first, flip after) */
  inversion?: string;
}

function FaceOverlay({
  imageId,
  width,
  height,
  faces,
  sel,
  onRectClick,
  onFaceContextMenu,
  onImageContextMenu,
  rotation = 0,
  inversion = "none",
}: Props) {
  // the pixels are rotated once (memoised hook); the rectangles
  // are positioned in DISPLAY space (the rotated frame) — same math the
  // importer uses for harvested boxes. #452: the flip is a CSS
  // screen-space mirror on top of the rotated pixels (rotation first,
  // flip after) and the rectangles mirror inside the display frame
  const url = useRotatedImage(imagePreview, imageId, rotation);
  if (!url) return <span className="dim">no preview</span>;
  const { w: dw, h: dh } = displayDims(width, height, rotation);
  const { sx, sy } = flipScale(inversion);
  return (
    <div className="annotated" onContextMenu={onImageContextMenu}>
      <img
        src={url}
        alt=""
        style={sx !== 1 || sy !== 1 ? { transform: `scale(${sx}, ${sy})` } : undefined}
      />
      {width > 0 &&
        height > 0 &&
        faces.map((f) => {
          const r = rotatedRect(f, width, height, rotation, inversion);
          return (
          <button
            key={f.id}
            type="button"
            data-overlay-face={f.id}         // sync-hover target
            className={`face-rect status-${f.link_status}${sel.has(f.id) ? " selected" : ""}`}
            style={{
              left: `${(r.x / dw) * 100}%`,
              top: `${(r.y / dh) * 100}%`,
              width: `${(r.w / dw) * 100}%`,
              height: `${(r.h / dh) * 100}%`,
            }}
            title={`${f.name} — ${Math.round(f.confidence * 100)}% (click to select)`}
            onClick={(e) => {
              e.stopPropagation();
              onRectClick(f.id, e);
            }}
            onContextMenu={(e) => onFaceContextMenu?.(f.id, e)}
          >
            <span className="face-rect-label">{f.name}</span>
          </button>
          );
        })}
    </div>
  );
}

// (F-L1): memoised — the callers hand it memoised `faces` arrays
// and stable handlers, so an unrelated App re-render (selection aside,
// which legitimately re-colours the rects) skips the whole overlay
export default memo(FaceOverlay);
