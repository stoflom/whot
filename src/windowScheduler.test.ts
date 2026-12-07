// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment jsdom
// #374 (gui-design v23.4) — the shared window poll: one chain for every
// windowed surface, an adaptive cadence (FAST after activity, IDLE
// heartbeat), a pause while the document is hidden, and a clean stop with
// the last subscriber.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SCHED_BURST_MS,
  SCHED_FAST_MS,
  SCHED_IDLE_MS,
  __resetWindowPoll,
  nudgeWindowPoll,
  scheduleTick,
} from "./windowScheduler";

const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, "hidden", {
    value: hidden,
    configurable: true,
  });
  document.dispatchEvent(new Event("visibilitychange"));
};

describe("windowScheduler (#374)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetWindowPoll();
  });
  afterEach(() => {
    __resetWindowPoll();
    setHidden(false);
    vi.useRealTimers();
  });

  it("ticks every subscriber at the fast cadence", () => {
    const a = vi.fn();
    const b = vi.fn();
    const offA = scheduleTick(a);
    const offB = scheduleTick(b);
    vi.advanceTimersByTime(SCHED_FAST_MS);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SCHED_FAST_MS * 5);
    expect(a).toHaveBeenCalledTimes(6);
    offA();
    offB();
  });

  it("stops the chain with the last subscriber", () => {
    const a = vi.fn();
    const b = vi.fn();
    const offA = scheduleTick(a);
    const offB = scheduleTick(b);
    offA();
    vi.advanceTimersByTime(SCHED_FAST_MS);
    expect(a).not.toHaveBeenCalled(); // unsubscribed mid-chain
    expect(b).toHaveBeenCalledTimes(1);
    offB();
    vi.advanceTimersByTime(SCHED_FAST_MS * 10);
    expect(b).toHaveBeenCalledTimes(1); // the chain stopped
  });

  it("backs off to the idle heartbeat when nothing moved", () => {
    const tick = vi.fn();
    const off = scheduleTick(tick);
    vi.advanceTimersByTime(SCHED_BURST_MS); // the burst ran at the fast cadence
    const fastTicks = tick.mock.calls.length;
    expect(fastTicks).toBeGreaterThan(4); // several ticks inside the burst
    vi.advanceTimersByTime(SCHED_IDLE_MS); // idle: the heartbeat only
    const idleTicks = tick.mock.calls.length - fastTicks;
    expect(idleTicks).toBeGreaterThanOrEqual(1); // the heartbeat fired…
    expect(idleTicks).toBeLessThanOrEqual(2); // …not the fast cadence (~12)
    off();
  });

  it("a nudge restores the fast cadence at once (re-arms a pending idle)", () => {
    const tick = vi.fn();
    const off = scheduleTick(tick);
    vi.advanceTimersByTime(SCHED_BURST_MS + SCHED_FAST_MS); // idle now
    const before = tick.mock.calls.length;
    nudgeWindowPoll(); // e.g. a scroll event landed
    vi.advanceTimersByTime(SCHED_FAST_MS);
    // the pending idle timer was re-armed — the tick lands at once, not
    // one idle-heartbeat later
    expect(tick.mock.calls.length).toBe(before + 1);
    // …and the cadence stays fast through the burst
    const mid = tick.mock.calls.length;
    vi.advanceTimersByTime(SCHED_BURST_MS);
    expect(tick.mock.calls.length).toBeGreaterThan(mid);
    off();
  });

  it("pauses while the document is hidden and resumes on visible", () => {
    const tick = vi.fn();
    const off = scheduleTick(tick);
    vi.advanceTimersByTime(SCHED_FAST_MS);
    expect(tick).toHaveBeenCalledTimes(1);
    setHidden(true);
    vi.advanceTimersByTime(SCHED_IDLE_MS * 3);
    expect(tick).toHaveBeenCalledTimes(1); // paused — no ticks at all
    setHidden(false);
    vi.advanceTimersByTime(SCHED_FAST_MS);
    expect(tick).toHaveBeenCalledTimes(2); // resumed
    off();
  });

  it("survives a subscriber that unsubscribes during a sweep", () => {
    const a = vi.fn(() => offA());
    const b = vi.fn();
    const offA = scheduleTick(a);
    scheduleTick(b);
    vi.advanceTimersByTime(SCHED_FAST_MS);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SCHED_FAST_MS * 3);
    expect(a).toHaveBeenCalledTimes(1); // gone
    expect(b).toHaveBeenCalledTimes(4); // the chain continues
  });
});
