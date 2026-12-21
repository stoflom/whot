// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { facePreview, imagePreview, imageThumb } from "./api";
import { LruCache, revokeUrlAfterGrace } from "./lruCache";
export { imagePreview, facePreview }; // useRotatedImage callers pass their loader

function useCached(loader: (id: number) => Promise<string | null>, id: number | null) {
  const [state, setState] = useState<{ id: number | null; url: string | null }>(
    { id: null, url: null },
  );
  // #492: drop the previous image's url SYNCHRONOUSLY when the id
  // changes (render-phase adjustment). The old effect-phase
  // `setUrl(null)` landed a render later, so consumers briefly ran
  // with the NEW id and the PREVIOUS image's base — and a fast
  // canvas encode could complete and cache the previous image's
  // pixels under the new id's key before the live guard's cleanup
  // ever ran (the #487 guard only helps once the superseding effect
  // has actually run). Tagging the url with its id makes the stale
  // base unrepresentable.
  if (state.id !== id) setState({ id, url: null });
  useEffect(() => {
    if (id == null) return;
    let live = true;
    loader(id).then((u) => {
      if (live) setState({ id, url: u });
    });
    return () => {
      live = false;
    };
  }, [id, loader]);
  return state.url;
}

// id may be null (no primary face yet) — the hook is called unconditionally
// to keep the hook count stable between renders

export const useFaceImage = (id: number | null) => useCached(facePreview, id);
export const useImageThumbImg = (id: number) => useCached(imageThumb, id);

// display rotation is server state (faces.rotation /
// images.rotation, 0/90/180/270 CW). The renderer applies it by rotating
// the loaded preview pixels once (canvas), memoised per (id, rotation) —
// switching views never re-encodes.
//
// (F-H1): the cache holds Blob URLs (canvas.toBlob →
// URL.createObjectURL), not base64 data URLs — a rotated full-size photo
// costs its compressed bytes, not ≈4/3 × as a JS string — and the LRU
// cap bounds the session: evicted entries revoke their Blob URL (the
// same contract as the api.ts preview caches). The cap is small because
// a full-size JPEG blob is MB-scale; a re-encode on a cap-evicted
// (id, rotation) pair is the same cost the first view paid.
export const ROTATED_CACHE_CAP = 24;
export const rotatedCache = new LruCache<string, string>(
  ROTATED_CACHE_CAP,
  // (N7): revoke after the grace, like the api.ts caches
  (_key, url) => revokeUrlAfterGrace(url)
);

/** the rotated pixels as a fresh Blob URL, or null when the canvas
    path failed (the caller falls back to the unrotated base — a
    failure is never cached: the fallback IS the base URL, which the
    api.ts cache owns and revokes) */
function rotateCanvas(url: string, rotation: number): Promise<string | null> {
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => {
      try {
        const swap = rotation === 90 || rotation === 270;
        const c = document.createElement("canvas");
        c.width = swap ? im.naturalHeight : im.naturalWidth;
        c.height = swap ? im.naturalWidth : im.naturalHeight;
        const ctx = c.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.translate(c.width / 2, c.height / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.drawImage(im, -im.naturalWidth / 2, -im.naturalHeight / 2);
        c.toBlob((b) => resolve(b ? URL.createObjectURL(b) : null), "image/jpeg", 0.92);
      } catch {
        resolve(null); // fallback: unrotated beats missing
      }
    };
    im.onerror = () => resolve(null);
    im.src = url;
  });
}

export function useRotatedImage(
  loader: (id: number) => Promise<string | null>,
  id: number | null,
  rotation: number,
): string | null {
  const base = useCached(loader, id);
  const [out, setOut] = useState<string | null>(null);
  useEffect(() => {
    if (!base) {
      setOut(null);
      return;
    }
    if (!rotation) {
      setOut(base);
      return;
    }
    const key = `${id}:${rotation}`;
    const hit = rotatedCache.get(key);
    if (hit) {
      setOut(hit);
      return;
    }
    let live = true;
    setOut(null);
    rotateCanvas(base, rotation).then((u) => {
      // a failed encode resolves null — fall back to the unrotated base
      // and cache nothing (the base URL belongs to the api.ts cache)
      // #487: the cache write rides the SAME `live` guard as setOut.
      // Without it, an effect superseded mid-encode (the image id or
      // rotation changed) still writes under the STALE run's key —
      // and when the id changed, the run briefly held the PREVIOUS
      // image's base (useCached's setUrl(null) lands a render later),
      // so the cache permanently served the previous image under the
      // new id's key while the overlay drew the new image's rects.
      if (live && u) rotatedCache.set(key, u);
      if (live) setOut(u ?? base);
    });
    return () => {
      live = false;
    };
  }, [base, rotation, id]);
  return out;
}
