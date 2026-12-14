// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// display-rotation + flip math. The 90/270 cases must match the
// importer box transform exactly (orientation 6/8); the #452 flip
// cases pin the "rotation first, flip after" screen-space mirror.
import { describe, expect, it } from "vitest";
import { displayDims, flipScale, inversionNote, rotStyle, rotatedRect } from "./rotation";

describe("displayDims", () => {
  it("0/180 keep the decode dims; 90/270 swap them", () => {
    expect(displayDims(10, 6, 0)).toEqual({ w: 10, h: 6 });
    expect(displayDims(10, 6, 180)).toEqual({ w: 10, h: 6 });
    expect(displayDims(10, 6, 90)).toEqual({ w: 6, h: 10 });
    expect(displayDims(10, 6, 270)).toEqual({ w: 6, h: 10 });
  });
});

describe("rotatedRect", () => {
  // decode space 10 (W) x 6 (H); box (2,1) size 3x2
  const r = { x: 2, y: 1, w: 3, h: 2 };
  it("0 is the identity", () => {
    expect(rotatedRect(r, 10, 6, 0)).toEqual(r);
  });
  it("90 CW — orientation 6: (x,y,w,h) -> (H-y-h, x, h, w)", () => {
    expect(rotatedRect(r, 10, 6, 90)).toEqual({ x: 3, y: 2, w: 2, h: 3 });
  });
  it("180 — (x,y,w,h) -> (W-x-w, H-y-h, w, h)", () => {
    expect(rotatedRect(r, 10, 6, 180)).toEqual({ x: 5, y: 3, w: 3, h: 2 });
  });
  it("270 CW — orientation 8: (x,y,w,h) -> (y, W-x-w, h, w)", () => {
    expect(rotatedRect(r, 10, 6, 270)).toEqual({ x: 1, y: 5, w: 2, h: 3 });
  });
  it("corners map to the expected display corners (90 CW)", () => {
    const W = 10, H = 6;
    // decode top-left (0,0) -> display top-right (H, 0)
    expect(rotatedRect({ x: 0, y: 0, w: 0, h: 0 }, W, H, 90)).toEqual({ x: H, y: 0, w: 0, h: 0 });
    // decode bottom-right (W,H) -> display bottom-left (0, W)
    expect(rotatedRect({ x: W, y: H, w: 0, h: 0 }, W, H, 90)).toEqual({ x: 0, y: W, w: 0, h: 0 });
  });
  it("the full frame maps to the full display frame", () => {
    expect(rotatedRect({ x: 0, y: 0, w: 10, h: 6 }, 10, 6, 90)).toEqual({ x: 0, y: 0, w: 6, h: 10 });
    expect(rotatedRect({ x: 0, y: 0, w: 10, h: 6 }, 10, 6, 270)).toEqual({ x: 0, y: 0, w: 6, h: 10 });
    expect(rotatedRect({ x: 0, y: 0, w: 10, h: 6 }, 10, 6, 180)).toEqual({ x: 0, y: 0, w: 10, h: 6 });
  });
});

describe("flipScale (#452 §4.32)", () => {
  it("none/unknown is the identity", () => {
    expect(flipScale("none")).toEqual({ sx: 1, sy: 1 });
    expect(flipScale(undefined)).toEqual({ sx: 1, sy: 1 });
  });
  it("lr mirrors X, tb mirrors Y, both mirrors both", () => {
    expect(flipScale("lr")).toEqual({ sx: -1, sy: 1 });
    expect(flipScale("tb")).toEqual({ sx: 1, sy: -1 });
    expect(flipScale("both")).toEqual({ sx: -1, sy: -1 });
  });
});

describe("rotStyle with the flip (#452 §4.32)", () => {
  it("rotation alone keeps the bare rotate", () => {
    expect(rotStyle(90)).toEqual({ transform: "rotate(90deg)" });
  });
  it("a flip alone is the bare scale", () => {
    expect(rotStyle(0, "lr")).toEqual({ transform: "scale(-1, 1)" });
    expect(rotStyle(0, "both")).toEqual({ transform: "scale(-1, -1)" });
  });
  it("rotation first then flip: scale listed BEFORE rotate (the one shared order)", () => {
    // CSS matrices multiply left-to-right — `scale(...) rotate(...)`
    // applies the rotation to the element first, the screen-space
    // mirror after it (§4.32)
    expect(rotStyle(90, "lr")).toEqual({ transform: "scale(-1, 1) rotate(90deg)" });
    expect(rotStyle(0, "none")).toBeUndefined();
  });
});

describe("rotatedRect with the flip (#452 §4.32)", () => {
  // decode space 10 (W) x 6 (H); box (2,1) size 3x2 — the flip
  // mirrors the DISPLAY rect in screen space AFTER the rotation
  const r = { x: 2, y: 1, w: 3, h: 2 };
  it("lr at rotation 0: x -> W - x - w", () => {
    expect(rotatedRect(r, 10, 6, 0, "lr")).toEqual({ x: 5, y: 1, w: 3, h: 2 });
  });
  it("tb at rotation 0: y -> H - y - h", () => {
    expect(rotatedRect(r, 10, 6, 0, "tb")).toEqual({ x: 2, y: 3, w: 3, h: 2 });
  });
  it("both at rotation 0 mirrors both axes", () => {
    expect(rotatedRect(r, 10, 6, 0, "both")).toEqual({ x: 5, y: 3, w: 3, h: 2 });
  });
  it("the mirror lands inside the DISPLAY dims at 90 CW", () => {
    // base @ 90: (3, 2, 2, 3) in a 6x10 display frame
    expect(rotatedRect(r, 10, 6, 90, "lr")).toEqual({ x: 1, y: 2, w: 2, h: 3 }); // 6 - 3 - 2 = 1
    expect(rotatedRect(r, 10, 6, 90, "tb")).toEqual({ x: 3, y: 5, w: 2, h: 3 }); // 10 - 2 - 3 = 5
  });
  it("the full frame maps to itself under any flip", () => {
    const full = { x: 0, y: 0, w: 10, h: 6 };
    for (const rot of [0, 90, 180, 270])
      for (const inv of ["lr", "tb", "both"])
        expect(rotatedRect(full, 10, 6, rot, inv)).toEqual(rotatedRect(full, 10, 6, rot));
  });
  it("none/unknown is the plain rotation", () => {
    expect(rotatedRect(r, 10, 6, 90, "none")).toEqual(rotatedRect(r, 10, 6, 90));
    expect(rotatedRect(r, 10, 6, 90, undefined)).toEqual(rotatedRect(r, 10, 6, 90));
  });
});

describe("inversionNote (#452 — the bar tooltip fact)", () => {
  it("none/unknown is empty; each axis states the mirror", () => {
    expect(inversionNote("none")).toBe("");
    expect(inversionNote(undefined)).toBe("");
    expect(inversionNote("lr")).toBe(" · flipped left-right");
    expect(inversionNote("tb")).toBe(" · flipped top-bottom");
    expect(inversionNote("both")).toBe(" · flipped both axes");
  });
});
