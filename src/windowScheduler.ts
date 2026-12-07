// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// #374 (gui-design v23.4) — ONE shared clock for every windowed surface.
// The centre grid and the tree each ran an independent forever 120 ms
// timeout even while idle or hidden (8+ wakeups/s for no work), and each
// poll only noticed a `scrollTop` change — a viewport-only change (maximise,
// divider drag, zoom) never woke it. Now:
//
// - one timeout chain serves every subscriber (`scheduleTick`);
// - the cadence adapts: FAST (120 ms) for a burst after activity — a
//   scroll, a window re-derivation, a reveal hold — and a long IDLE
//   heartbeat (1.5 s) otherwise (the programmatic-scroll fallback the
//   #358 poll existed for; the native scroll event alone never sufficed
//   in WebKit, and rAF is frame-starved in occluded/automated contexts);
// - the chain PAUSES while the document is hidden and resumes on
//   `visibilitychange`;
// - subscribers that unmount unsubscribe — the chain stops with the last
//   one (no dangling timer in tests or in a torn-down pane).
//
// Viewport observation is separate (a ResizeObserver per scroll surface
// re-derives on size change — event-driven, no poll needed).

export const SCHED_FAST_MS = 120; // the burst cadence (the #358 poll's)
export const SCHED_IDLE_MS = 1500; // the heartbeat when nothing moved
export const SCHED_BURST_MS = 1000; // activity keeps the FAST cadence this long

type Tick = () => void;

const subs = new Set<Tick>();
let lastActivity = 0;
let timer = 0;
let running = false;
let listening = false;

function loop(): void {
  timer = 0;
  if (!running) return;
  // a subscriber may unsubscribe during the sweep (an unmount) — Set
  // iteration skips entries removed before they are visited
  for (const tick of subs) tick();
  const interval =
    Date.now() - lastActivity < SCHED_BURST_MS ? SCHED_FAST_MS : SCHED_IDLE_MS;
  timer = window.setTimeout(loop, interval);
}

function onVisibility(): void {
  if (document.hidden) {
    // pause — a hidden document gets no ticks (browsers throttle hidden
    // timers anyway; this makes the pause explicit and immediate)
    if (timer) {
      window.clearTimeout(timer);
      timer = 0;
    }
  } else if (running && timer === 0) {
    lastActivity = Date.now();
    timer = window.setTimeout(loop, SCHED_FAST_MS);
  }
}

/** subscribe a tick to the shared clock — the returned function
    unsubscribes (the chain stops with the last subscriber) */
export function scheduleTick(tick: Tick): () => void {
  subs.add(tick);
  if (!running) {
    running = true;
    lastActivity = Date.now();
    timer = window.setTimeout(loop, SCHED_FAST_MS);
  }
  if (!listening) {
    listening = true;
    document.addEventListener("visibilitychange", onVisibility);
  }
  return () => {
    subs.delete(tick);
    if (subs.size === 0) stopScheduler();
  };
}

/** mark activity now — the next burst runs at the FAST cadence (a scroll
    event, a window re-derivation, a reveal hold's tick). A pending IDLE
    timer would keep the cadence slow until it fires — re-arm at FAST so
    the burst starts at once. A tick's own nudge lands with `timer === 0`
    (the loop is mid-sweep) and leaves the loop's own scheduling alone;
    continuous user scroll keeps re-arming, which is fine — the scroll
    HANDLER re-derives the window per event, the tick is only the
    programmatic-scroll fallback. */
export function nudgeWindowPoll(): void {
  lastActivity = Date.now();
  if (running && timer !== 0) {
    window.clearTimeout(timer);
    timer = window.setTimeout(loop, SCHED_FAST_MS);
  }
}

function stopScheduler(): void {
  running = false;
  if (timer) {
    window.clearTimeout(timer);
    timer = 0;
  }
  if (listening) {
    listening = false;
    document.removeEventListener("visibilitychange", onVisibility);
  }
}

/** test hook — drop every subscriber and stop the chain (the module
    state is process-wide; a suite that fakes timers must reset it) */
export function __resetWindowPoll(): void {
  stopScheduler();
  subs.clear();
  lastActivity = 0;
}
