// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// gui-design rule 32 — display-rotation math, shared by the
// renderer and the import box transform:
//
// decode space: the stored pixel space of the file (images.width ×
// images.height — the canonical coordinate space for rectangles).
// display space: what the user sees after the stored CW rotation
// (0/90/180/270). For 90/270 the display dimensions are swapped.
//
// A face rectangle stored in decode space maps to display space exactly
// as the importer maps harvested boxes: orientation 6 (90 CW):
// (x, y, w, h) -> (H - y - h, x, h, w); orientation 8 (270 CW):
// (y, W - x - w, h, w).
//
// #452 (§4.32) — the display FLIP twin: `images.inversion` /
// `faces.inversion` (none/lr/tb/both) mirror the display. The order is
// "rotation first, flip after" — one order shared by the CSS
// thumbnails, the canvas full-image pixels and the rule-51 export
// canvas: the flip is a SCREEN-SPACE mirror of the rotated display
// (a flip never swaps the layout box, so it is pure CSS `scale`, no
// pixel computation).

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** the display flip (schema CHECK: none/lr/tb/both) — lr mirrors
    left-right, tb mirrors top-bottom, both mirrors both axes */
export type Inversion = "none" | "lr" | "tb" | "both";

/** the CSS scale factors for an inversion — the screen-space mirror
    (§4.32: rotation first, flip after) */
export function flipScale(inversion?: string): { sx: number; sy: number } {
  return {
    sx: inversion === "lr" || inversion === "both" ? -1 : 1,
    sy: inversion === "tb" || inversion === "both" ? -1 : 1,
  };
}

/** the tooltip fact for an inversion ("" when none) — the full-image
    bar's dim facts ride in the path tooltip */
export function inversionNote(inversion?: string): string {
  switch (inversion) {
    case "lr":
      return " · flipped left-right";
    case "tb":
      return " · flipped top-bottom";
    case "both":
      return " · flipped both axes";
    default:
      return "";
  }
}

/** display dimensions for a decode space of (W, H) at a CW rotation */
export function displayDims(W: number, H: number, rotation: number): { w: number; h: number } {
  return rotation === 90 || rotation === 270 ? { w: H, h: W } : { w: W, h: H };
}

/** CSS transform for crop/thumbnail displays (no coordinate maths —
    the element just spins in place, §4.24-independent). #452: the
    stored flip rides beside the rotation — `scale` is listed BEFORE
    `rotate`, so the rotation applies to the element first and the
    screen-space mirror lands after it (§4.32: "rotation first then
    flip" — the one order the canvas paths share). */
export const rotStyle = (
  rotation: number,
  inversion?: string,
): { transform?: string } | undefined => {
  const { sx, sy } = flipScale(inversion);
  const parts: string[] = [];
  if (sx !== 1 || sy !== 1) parts.push(`scale(${sx}, ${sy})`);
  if (rotation) parts.push(`rotate(${rotation}deg)`);
  return parts.length ? { transform: parts.join(" ") } : undefined;
};

/** decode-space rectangle -> display-space rectangle (pixels).
    #452: with an inversion the rectangle is mirrored in SCREEN space
    AFTER the rotation ("rotation first, flip after" — the same order
    as rotStyle / the canvas pixels), inside the display dimensions. */
export function rotatedRect(
  r: Rect,
  W: number,
  H: number,
  rotation: number,
  inversion?: string,
): Rect {
  let out: Rect;
  switch (rotation) {
    case 90: // CW: decode top-left lands top-right
      out = { x: H - r.y - r.h, y: r.x, w: r.h, h: r.w };
      break;
    case 180:
      out = { x: W - r.x - r.w, y: H - r.y - r.h, w: r.w, h: r.h };
      break;
    case 270:
      out = { x: r.y, y: W - r.x - r.w, w: r.h, h: r.w };
      break;
    default:
      out = { x: r.x, y: r.y, w: r.w, h: r.h };
  }
  if (inversion === "lr" || inversion === "both") {
    const { w: dw } = displayDims(W, H, rotation);
    out = { ...out, x: dw - out.x - out.w };
  }
  if (inversion === "tb" || inversion === "both") {
    const { h: dh } = displayDims(W, H, rotation);
    out = { ...out, y: dh - out.y - out.h };
  }
  return out;
}
