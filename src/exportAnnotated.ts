// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// gui-design rule 51 — the annotated-image export:
// the full image with every visible face's rectangle + person-name
// label baked into the pixels (optionally a number chip plus a
// name legend in a band beneath the photo). The render is a canvas composite over
// the SAME `images.preview` BLOB the viewer displays, with the stored
// CW rotation applied to the pixels (the §4.32 math) and the
// rectangles in DISPLAY space (the shared rotatedRect/displayDims
// math, so export and display can never diverge). #452: the stored
// FLIP rides along — the pixels are mirrored in screen space after
// the rotation (the one order the CSS view and the export canvas
// share) and the rectangles mirror inside the display frame, so the
// exported image is exactly the on-screen image. The selection state
// is NOT exported — selection is UI state, not annotation.
//
// The pure parts (dimension math, default name, status palette) are
// unit-pinned in exportAnnotated.test.ts; the canvas pipeline itself
// runs in the webview (jsdom has no canvas).

import { imagePreview } from "./api";
import type { Face, ImageRow } from "./api";
import { displayDims, flipScale, rotatedRect } from "./rotation";
import { pathParent } from "./rollsTree";

export type ExportFormat = "png" | "jpeg" | "webp";

export const FORMAT_EXT: Record<ExportFormat, string> = {
  png: "png",
  jpeg: "jpg",
  webp: "webp",
};

export const FORMAT_LABEL: Record<ExportFormat, string> = {
  png: "PNG",
  jpeg: "JPEG",
  webp: "WebP",
};

/** the `canvas.toBlob` MIME for a format */
export const formatMime = (format: ExportFormat): string =>
  ({ png: "image/png", jpeg: "image/jpeg", webp: "image/webp" })[format];

/** the §4.11 status palette (the CSS custom properties, resolved) —
    the export must match the viewer, not invent its own */
export const STATUS_COLOR: Record<string, string> = {
  provisional: "#d9a53a",
  confirmed: "#3fb950",
  rejected: "#f0605a",
};
/** the §4.11 rejected opacity (the rest render opaque) */
export const REJECTED_ALPHA = 0.6;
/** the label background: 80 % of the theme bg (#10141a) */
const LABEL_BG = "rgba(16, 20, 26, 0.8)";
const LABEL_TEXT = "#dce4ee";

/** the exported canvas size for a decode space of (W, H) at a CW
    rotation, capped at `maxDim` display px (0/null = original) */
export function exportDims(
  W: number,
  H: number,
  rotation: number,
  maxDim: number | null,
): { w: number; h: number; scale: number } {
  const { w: dw, h: dh } = displayDims(W, H, rotation);
  const largest = Math.max(dw, dh);
  const scale =
    maxDim && maxDim > 0 && largest > maxDim ? maxDim / largest : 1;
  return {
    w: Math.max(1, Math.round(dw * scale)),
    h: Math.max(1, Math.round(dh * scale)),
    scale,
  };
}

/** the label height scales with the exported width (~0.7 % — the
    viewer's look at a typical pane width), floored at 12 px */
export function labelFontPx(widthPx: number): number {
  return Math.max(12, Math.round(widthPx * 0.0072));
}

/** `<stem>-annotated.<ext>` next to the original file (a BLOB-only
    image — no recorded path — falls back to `image-<id>`) */
export function defaultExportName(image: ImageRow, format: ExportFormat): string {
  const base =
    image.primary_path.split("/").pop()?.trim() || `image-${image.id}`;
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return `${stem}-annotated.${FORMAT_EXT[format]}`;
}

/** the directory part of `primary_path` ("" when none / BLOB-only) —
    #333: the shared parse (rollsTree.ts pathParent) */
export function originalDir(image: ImageRow): string {
  return pathParent(image.primary_path);
}

interface RectSpec {
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  alpha: number;
  /** the person name — the legend text in numbered mode */
  label: string;
  /** set in numbered mode; the chip shows this instead of the name */
  number?: number;
}

/** display-space reading order — rows by centre-Y (a half
    average-height tolerance keeps a row of slightly misaligned faces
    together), left-to-right by centre-X within a row. The specs are
    already rotated into display space, so this is rotation-aware. */
export function readingOrder<T extends { x: number; y: number; w: number; h: number }>(
  specs: T[],
): T[] {
  if (specs.length === 0) return [];
  const avgH = specs.reduce((sum, s) => sum + s.h, 0) / specs.length;
  const tolerance = Math.max(1, avgH / 2);
  const rows: { y: number; items: T[] }[] = [];
  for (const spec of [...specs].sort(
    (a, b) => a.y + a.h / 2 - (b.y + b.h / 2),
  )) {
    const cy = spec.y + spec.h / 2;
    const row = rows.find((r) => Math.abs(r.y - cy) <= tolerance);
    if (row) {
      row.items.push(spec);
      row.y = row.items.reduce((sum, s) => sum + s.y + s.h / 2, 0) / row.items.length;
    } else {
      rows.push({ y: cy, items: [spec] });
    }
  }
  return rows.flatMap((r) =>
    [...r.items].sort((a, b) => a.x + a.w / 2 - (b.x + b.w / 2)),
  );
}

/** the display-space overlay specs — the shared rotatedRect math
    (display dims from the canonical W/H), scaled to the export size.
    #299: the label beneath each rectangle is the PERSON name — the
    caller resolves it (persons map), never the face name. #353: in
    numbered mode the specs carry a 1-based reading-order number and
    keep the name for the legend. */
export function overlaySpecs(
  image: ImageRow,
  faces: Face[],
  outW: number,
  labelFor: (face: Face) => string,
  numbered = false,
): RectSpec[] {
  const rotation = image.rotation;
  const { w: dw, h: dh } = displayDims(image.width, image.height, rotation);
  if (dw <= 0 || dh <= 0) return [];
  // the aspect is preserved, so the width ratio IS the height ratio
  const s = outW / dw;
  const specs = faces.map((f) => {
    const r = rotatedRect(f, image.width, image.height, rotation, image.inversion);
    return {
      x: r.x * s,
      y: r.y * s,
      w: r.w * s,
      h: r.h * s,
      color: STATUS_COLOR[f.link_status] ?? "#8593a6",
      alpha: f.link_status === "rejected" ? REJECTED_ALPHA : 1,
      label: labelFor(f),
    };
  });
  return numbered
    ? readingOrder(specs).map((spec, i) => ({ ...spec, number: i + 1 }))
    : specs;
}

/** truncate to ~18ch (the CSS label's max-width) with an ellipsis */
function fitLabel(ctx: CanvasRenderingContext2D, text: string, maxPx: number): string {
  if (ctx.measureText(text).width <= maxPx) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + "…").width <= maxPx) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo) + "…";
}

function roundedPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  bottom: boolean,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  if (bottom) {
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h - rr);
    ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    ctx.lineTo(x + rr, y + h);
    ctx.arcTo(x, y + h, x, y + h - rr, rr);
    ctx.closePath();
  } else {
    ctx.rect(x, y, w, h);
  }
}

/** draw the status rectangle + its chip beneath it (the CSS
    .face-rect / .face-rect-label shapes): the person name by default,
    the #353 sequential number in numbered mode. Exported for the
    rule-51 label regression test (a stub 2D context). */
export function drawRect(ctx: CanvasRenderingContext2D, spec: RectSpec, fontPx: number): void {
  const { x, y, w, h, color, alpha, label, number } = spec;
  ctx.save();
  ctx.globalAlpha = alpha;
  // border 2px at the viewer's label scale (fontPx 12), scaled with
  // the export — the label font is the export's size reference
  ctx.lineWidth = Math.max(1, 2 * (fontPx / 12));
  ctx.strokeStyle = color;
  ctx.strokeRect(x, y, Math.max(1, w), Math.max(1, h));
  // the label font must be set BEFORE any measurement —
  // measureText reads the CURRENT font, and the canvas default
  // (10px sans-serif) is far narrower than the scaled label font,
  // which left the background chip ~1 character short of the text
  ctx.font = `${fontPx}px "Inter", "Segoe UI", system-ui, sans-serif`;
  // label: beneath the rectangle, left-aligned, bg 80 % theme
  const maxPx = 18 * 0.62 * fontPx;
  const text = number != null ? String(number) : fitLabel(ctx, label, maxPx);
  const padX = 3 * (fontPx / 12);
  const padY = 0.15 * fontPx;
  const tw = Math.ceil(ctx.measureText(text).width);
  const lw = tw + 2 * padX;
  const lh = fontPx * 1.3 + 2 * padY;
  const lx = x;
  const ly = y + h;
  ctx.fillStyle = LABEL_BG;
  roundedPath(ctx, lx, ly, lw, lh, 3 * (fontPx / 12), true);
  ctx.fill();
  ctx.fillStyle = LABEL_TEXT;
  ctx.textBaseline = "top";
  ctx.fillText(text, lx + padX, ly + padY);
  ctx.restore();
}

/** the legend band's geometry, derivable without a canvas.
    At most four columns; the band grows downward from the photo. */
export interface LegendLayout {
  width: number;
  columns: number;
  rows: number;
  height: number;
  cellW: number;
  lineH: number;
  pad: number;
}
const LEGEND_MAX_COLS = 4;
const LEGEND_COL_MIN_PX = 260;
const LEGEND_BG = "#10141a"; // opaque: JPEG/WebP have no alpha

export function legendLayout(
  count: number,
  widthPx: number,
  fontPx: number,
): LegendLayout | null {
  if (count <= 0) return null;
  const columns = Math.max(
    1,
    Math.min(LEGEND_MAX_COLS, Math.floor(widthPx / LEGEND_COL_MIN_PX)),
  );
  const rows = Math.ceil(count / columns);
  const lineH = Math.ceil(fontPx * 1.6);
  const pad = Math.ceil(fontPx * 0.5);
  return {
    width: widthPx,
    columns,
    rows,
    lineH,
    pad,
    height: 2 * pad + rows * lineH,
    cellW: widthPx / columns,
  };
}

/** draw the numbered legend in the band starting at `top` —
    `N. Name` with the rectangle's status colour as a swatch (the same
    specs the rectangles used, so names and numbers cannot diverge). */
export function drawLegend(
  ctx: CanvasRenderingContext2D,
  specs: RectSpec[],
  top: number,
  layout: LegendLayout,
  fontPx: number,
): void {
  const { width, columns, cellW, lineH, pad, height } = layout;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = LEGEND_BG;
  ctx.fillRect(0, top, width, height);
  // set the font BEFORE any measurement
  ctx.font = `${fontPx}px "Inter", "Segoe UI", system-ui, sans-serif`;
  ctx.textBaseline = "top";
  const swatch = Math.max(4, Math.round(fontPx * 0.7));
  const gap = Math.max(3, Math.round(fontPx * 0.35));
  specs.forEach((spec, i) => {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const x = col * cellW + pad;
    const y = top + pad + row * lineH;
    ctx.globalAlpha = spec.alpha;
    ctx.fillStyle = spec.color;
    ctx.fillRect(x, y + Math.round((lineH - swatch) / 2), swatch, swatch);
    ctx.globalAlpha = 1;
    ctx.fillStyle = LABEL_TEXT;
    const text = `${spec.number ?? i + 1}. ${spec.label}`;
    const maxText = cellW - 2 * pad - swatch - gap;
    ctx.fillText(fitLabel(ctx, text, Math.max(1, maxText)), x + swatch + gap, y);
  });
  ctx.restore();
}

/** the annotated composite as a Blob (null when the preview BLOB is
    missing or the canvas path is unavailable — the caller toasts).
    #353: `numbered` adds the number chips + the legend band. */
export function renderAnnotatedBlob(
  image: ImageRow,
  faces: Face[],
  format: ExportFormat,
  maxDim: number | null,
  labelFor: (face: Face) => string,
  numbered = false,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    void (async () => {
      const url = await imagePreview(image.id);
      if (!url) return resolve(null);
      const im = new Image();
      await new Promise<void>((res, rej) => {
        im.onload = () => res();
        im.onerror = () => rej(new Error("cannot decode the image preview"));
        im.src = url;
      }).catch(() => resolve(null));
      if (im.naturalWidth === 0) return resolve(null);
      try {
        const rotation = image.rotation;
        const { w: dw, h: dh } = displayDims(
          image.width || im.naturalWidth,
          image.height || im.naturalHeight,
          rotation,
        );
        const { w: W, h: H } = exportDims(
          image.width || im.naturalWidth,
          image.height || im.naturalHeight,
          rotation,
          maxDim,
        );
        // stage 1: the display-space pixels (the rotation applied to
        // the image itself — the rotateCanvas math) + #452 the stored
        // flip: `scale` is composed BEFORE `rotate` here exactly as in
        // rotStyle, so the rotation lands first and the screen-space
        // mirror after it — the same display the viewer shows
        const { sx, sy } = flipScale(image.inversion);
        const base = document.createElement("canvas");
        base.width = dw;
        base.height = dh;
        const bctx = base.getContext("2d");
        if (!bctx) return resolve(null);
        bctx.translate(dw / 2, dh / 2);
        bctx.scale(sx, sy);
        bctx.rotate((rotation * Math.PI) / 180);
        bctx.drawImage(im, -im.naturalWidth / 2, -im.naturalHeight / 2);
        // stage 2: the export size + the overlay (plus the
        // legend band BELOW the photo — it never covers a face)
        const fontPx = labelFontPx(W);
        const specs = overlaySpecs(image, faces, W, labelFor, numbered);
        const legend = numbered ? legendLayout(specs.length, W, fontPx) : null;
        const c = document.createElement("canvas");
        c.width = W;
        c.height = H + (legend?.height ?? 0);
        const ctx = c.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(base, 0, 0, W, H);
        for (const spec of specs) {
          drawRect(ctx, spec, fontPx);
        }
        if (legend) drawLegend(ctx, specs, H, legend, fontPx);
        c.toBlob(
          (b) => resolve(b),
          formatMime(format),
          0.92, // the re-encode's quality
        );
      } catch {
        resolve(null);
      }
    })();
  });
}
