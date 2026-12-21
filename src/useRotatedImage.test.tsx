// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #487 regression — useRotatedImage must never cache a rotation
// computed from a superseded run's base. When the image id changes,
// useCached's setUrl(null) lands a render later, so the rotation
// effect briefly runs with the NEW id and the PREVIOUS image's base;
// its encode must be discarded (not written to rotatedCache under
// the new id's key), or every later view of that id serves the
// previous image while the overlay draws the new image's rects.
// Run: npm test (vitest run; jsdom pragma — the hook needs a DOM).
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { useRotatedImage, rotatedCache } from "./hooks";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

// the canvas stub records which image was drawn and hands the test
// the toBlob callbacks, so encodes complete only when the test says
const pendingBlobs: { src: string; cb: (b: { __src: string }) => void }[] = [];
let drawnSrc = "";

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 4;
  naturalHeight = 2;
  private _src = "";
  static instances: FakeImage[] = [];
  constructor() {
    FakeImage.instances.push(this);
  }
  set src(v: string) {
    this._src = v;
  }
  get src() {
    return this._src;
  }
}

function Probe({
  loader,
  id,
  rotation,
}: {
  loader: (id: number) => Promise<string | null>;
  id: number;
  rotation: number;
}) {
  const url = useRotatedImage(loader, id, rotation);
  return <span data-testid="out">{url ?? "null"}</span>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  FakeImage.instances.length = 0;
  pendingBlobs.length = 0;
  drawnSrc = "";
  rotatedCache.delete("1:90");
  rotatedCache.delete("2:90");
});

describe("useRotatedImage (#487/#492)", () => {
  it("a superseded encode from the previous image's base is never cached under the new id", async () => {
    // the base loader: one deferred per id, resolved by the test
    const base1 = deferred<string | null>();
    const base2 = deferred<string | null>();
    const loader = vi.fn((id: number) => (id === 1 ? base1.promise : base2.promise));

    // canvas: getContext records the drawn image; toBlob queues
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      translate: vi.fn(),
      rotate: vi.fn(),
      drawImage: vi.fn((_im: FakeImage) => {
        drawnSrc = _im.src;
      }),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      ((cb: (b: { __src: string } | null) => void) => {
        pendingBlobs.push({ src: drawnSrc, cb: cb as (b: { __src: string }) => void });
      }) as unknown as typeof HTMLCanvasElement.prototype.toBlob,
    );
    vi.spyOn(URL, "createObjectURL").mockImplementation(
      (b: Blob | MediaSource) => `blob:${(b as unknown as { __src: string }).__src}`,
    );
    vi.stubGlobal("Image", FakeImage);

    const { container, rerender } = render(
      <Probe loader={loader} id={1} rotation={90} />,
    );
    const out = () => container.querySelector("[data-testid=out]")!.textContent;

    // id 1's base arrives and its encode starts — keep it pending
    await act(async () => {
      base1.resolve("url-1");
      await base1.promise;
    });
    expect(FakeImage.instances).toHaveLength(1);
    await act(async () => {
      FakeImage.instances[0].onload?.();
    });
    expect(pendingBlobs).toHaveLength(1);
    expect(pendingBlobs[0].src).toBe("url-1");

    // switch to id 2 while the id-1 encode is still in flight. #492:
    // useCached drops the stale base synchronously (render-phase
    // adjustment), so NO stale-base encode starts at all — the old
    // effect-phase setUrl(null) let one run, and a fast encode could
    // cache the previous image's pixels under the new id's key before
    // the live guard's cleanup ran.
    rerender(<Probe loader={loader} id={2} rotation={90} />);
    expect(FakeImage.instances).toHaveLength(1);
    expect(pendingBlobs).toHaveLength(1);

    // the superseded id-1 encode completes — discarded, never cached
    await act(async () => {
      pendingBlobs[0].cb({ __src: "url-1" });
      await Promise.resolve();
    });
    expect(rotatedCache.get("2:90")).toBeUndefined();

    // id 2's own base arrives and encodes from ITS pixels
    await act(async () => {
      base2.resolve("url-2");
      await base2.promise;
    });
    await act(async () => {
      FakeImage.instances[FakeImage.instances.length - 1].onload?.();
    });
    expect(pendingBlobs).toHaveLength(2);
    expect(pendingBlobs[1].src).toBe("url-2");
    await act(async () => {
      pendingBlobs[1].cb({ __src: "url-2" });
      await Promise.resolve();
    });

    // the displayed URL is the rotation of url-2 — never url-1's —
    // and the cache holds url-2's rotation under id 2's key
    expect(out()).toBe("blob:url-2");
    expect(rotatedCache.get("2:90")).toBe("blob:url-2");
  });
});
