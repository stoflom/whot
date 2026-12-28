// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// the import pane's poll chain survives App re-renders and still
// fires `onImported` on the running → clean-exit flip. The callback is
// memoized in App (an inline arrow's identity would change every render,
// and the poll effect keyed on `[onImported]` would tear down and
// restart on each one, resetting `prevRunning` and dropping the
// clean-exit snapshot refresh) — pinned here the way App's renders see
// it.
// Run: npm test (vitest run; jsdom pragma — a mounted component with
// timers needs a DOM).
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import ImportPane from "./ImportPane";
import type { ImportStatus } from "../api";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const RUNNING: ImportStatus = {
  running: true, killed: false, exitCode: null,
  elapsed: 2, nextSince: 5, dropped: 0, lines: ["importing…"],
};
const DONE: ImportStatus = {
  running: false, killed: false, exitCode: 0,
  elapsed: 9, nextSince: 5, dropped: 0, lines: [],
};

beforeEach(() => {
  invoke.mockReset();
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup(); // DOM queries must not see a previous test's pane
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** invoke dispatch: `get_import_info` answers statically, the status
    poll answers from `statuses` in call order, repeating the last one. */
function program(statuses: ImportStatus[]) {
  let i = 0;
  invoke.mockImplementation((cmd: string) => {
    if (cmd === "get_import_status") {
      const s = statuses[Math.min(i++, statuses.length - 1)];
      return Promise.resolve(s);
    }
    return answerOther(cmd);
  });
}

const SETTINGS = {
  env: {}, cluster_threshold: 0.4, det_threshold: 0.62, refcrop_n: 3,
  face_filter: "all", cluster_group: "description", merge_name_distance: 2,
  merge_suffix_aliases: [], image_viewer: "", directory_viewer: "",
};
const answerOther = (cmd: string) =>
  cmd === "get_settings"
    ? Promise.resolve(SETTINGS)
    : Promise.resolve({ dbPath: "/arc/faces.db", dbExists: true });

const pane = (onImported: () => void) => (
  <ImportPane dir="/arc/roll" onClose={() => {}} onImported={onImported} />
);

describe("ImportPane — the failing-poll backoff (#330)", () => {
  const failThen = (after: number, status: ImportStatus) => {
    let i = 0;
    invoke.mockImplementation((cmd: string) => {
      if (cmd !== "get_import_status") return answerOther(cmd);
      // Tauri rejects a failing command with the String the backend
      // returned — mirror that shape
      return i++ < after
        ? Promise.reject("backend rejected")
        : Promise.resolve(status);
    });
  };

  it("keeps failing, the beats back off instead of looping every 2.5 s", async () => {
    failThen(Infinity, DONE);
    render(pane(vi.fn()));
    const statusCalls = () =>
      invoke.mock.calls.filter((c) => c[0] === "get_import_status").length;
    await act(async () => {}); // tick 1 @ t=0 — fails, next beat in 5 s
    expect(statusCalls()).toBe(1);
    await act(async () => vi.advanceTimersByTimeAsync(2500));
    expect(statusCalls()).toBe(1); // the old 2.5 s beat must NOT have fired
    await act(async () => vi.advanceTimersByTimeAsync(2500)); // t=5 s
    expect(statusCalls()).toBe(2); // failure 2 → next in 10 s
    await act(async () => vi.advanceTimersByTimeAsync(10_000)); // t=15 s
    expect(statusCalls()).toBe(3); // failure 3 → next in 20 s
    await act(async () => vi.advanceTimersByTimeAsync(20_000)); // t=35 s
    expect(statusCalls()).toBe(4); // failure 4 → next in 40 s, capped at 30 s
    await act(async () => vi.advanceTimersByTimeAsync(30_000)); // t=65 s
    expect(statusCalls()).toBe(5); // …and the pane is still alive
  });

  it("recovery resets the streak: the heartbeat returns, the error clears", async () => {
    failThen(2, DONE);
    const { getByText, queryByText } = render(pane(vi.fn()));
    await act(async () => {}); // tick 1 — fails (streak 1)
    expect(getByText(/backend rejected/)).toBeDefined(); // surfaced
    await act(async () => vi.advanceTimersByTimeAsync(5000)); // tick 2 — fails (streak 2)
    await act(async () => vi.advanceTimersByTimeAsync(10_000)); // tick 3 — succeeds
    expect(queryByText(/backend rejected/)).toBeNull(); // the error clears
    // the base 2.5 s heartbeat is back: the next beat at t=17.5 s, not
    // the 20 s the capped backoff would schedule
    await act(async () => vi.advanceTimersByTimeAsync(2500));
    expect(
      invoke.mock.calls.filter((c) => c[0] === "get_import_status").length
    ).toBe(4);
  });
});

describe("ImportPane — the onImported poll chain (#247)", () => {
  it("a stable onImported keeps the chain across re-renders: the clean-exit flush still fires", async () => {
    program([RUNNING, DONE]);
    // App-equivalent: a memoized callback keeps its identity across
    // re-renders (the fix)
    const onImported = vi.fn();
    const { rerender } = render(pane(onImported));
    await act(async () => {});           // tick 1 — running (prevRunning remembers)
    expect(onImported).not.toHaveBeenCalled();
    // App re-renders while the pane is open (dialog text, hover churn…)
    for (let i = 0; i < 3; i++) rerender(pane(onImported));
    await act(async () => vi.advanceTimersByTimeAsync(2500)); // next beat: exit 0
    expect(onImported).toHaveBeenCalledTimes(1);
  });

  it("a churned onImported (the pre-fix inline arrow) loses prevRunning and drops the flush", async () => {
    program([RUNNING, DONE]);
    let n = 0;
    const { rerender } = render(pane(() => { n += 1; }));
    await act(async () => {});           // chain 1, tick 1 — running
                                         // (prevRunning=true lives in chain 1)
    // an App re-render hands the effect a FRESH identity → tear-down +
    // restart (chain 2): its first tick consumes the exit-0 beat with
    // prevRunning still false — the flip is unobservable, no fire
    rerender(pane(() => { n += 1; }));
    await act(async () => {});
    await act(async () => vi.advanceTimersByTimeAsync(2500)); // idle heartbeats
    expect(n).toBe(0);                   // the snapshot refresh was lost
  });
});

describe("ImportPane — the capped-log gap marker (#359)", () => {
  const EARLY: ImportStatus = {
    running: true, killed: false, exitCode: null,
    elapsed: 2, nextSince: 2, dropped: 0, lines: ["early-one", "early-two"],
  };
  // the backend window was trimmed: dropped = 8 (window start), total = 10 —
  // the pane fell behind by 6 lines, which are gone
  const LATE: ImportStatus = {
    running: true, killed: false, exitCode: null,
    elapsed: 9, nextSince: 10, dropped: 8, lines: ["late-one", "late-two"],
  };

  it("marks the gap and keeps appending instead of going stale", async () => {
    invoke.mockImplementation((cmd: string, args: { since?: number }) => {
      if (cmd === "get_import_status") {
        const since = args?.since ?? 0;
        return Promise.resolve(since < 2 ? EARLY : LATE);
      }
      return answerOther(cmd);
    });
    const { container } = render(pane(vi.fn()));
    await act(async () => {});            // tick 1 — early lines, no gap yet
    expect(container.textContent).toContain("early-one");
    expect(container.textContent).not.toContain("dropped");
    await act(async () => vi.advanceTimersByTimeAsync(300)); // running cadence
    expect(container.textContent).toContain("late-one");
    expect(container.textContent).toContain("late-two");
    // the 6 missing lines (absolute idx 2..8) are marked, not invented
    expect(container.textContent).toContain("6 earlier lines dropped");
    await act(async () => vi.advanceTimersByTimeAsync(300)); // tick 3
    const calls = invoke.mock.calls
      .filter((c) => c[0] === "get_import_status")
      .map((c) => c[1]);
    expect(calls[calls.length - 1]).toEqual({ since: 10 });
  });

  it("keeps the rendered tail bounded on huge imports", async () => {
    const BIG: ImportStatus = {
      running: true, killed: false, exitCode: null,
      elapsed: 3, nextSince: 5100, dropped: 0,
      lines: Array.from({ length: 5100 }, (_, i) => `line-${i}`),
    };
    program([BIG]);
    const { container } = render(pane(vi.fn()));
    await act(async () => {}); // one poll with a 5100-line window
    const log = container.querySelector("pre.import-log")!;
    expect(log.textContent).toContain("earlier lines hidden");
    expect(log.textContent).not.toContain("line-0");   // the tail survives
    expect(log.textContent).toContain("line-5099");
    // 1 marker + 4999 lines = the 5000-line budget, no unbounded growth
    expect(log.textContent!.split("\n").length).toBeLessThanOrEqual(5000);
  });
});

describe("ImportPane — gates and elapsed clock (#522)", () => {
  it("seeds det-threshold from settings and honours the pane value", async () => {
    program([DONE]);
    const { container } = render(pane(vi.fn()));
    await act(async () => {}); // settings seed lands
    const detInput = container.querySelectorAll('input[type="number"]')[1] as HTMLInputElement;
    expect(detInput.value).toBe("0.62");
    // start passes the seeded value, not the pane default 0.51
    const startBtn = Array.from(container.querySelectorAll("button"))
      .find((b) => b.textContent === "start")!;
    await act(async () => { startBtn.click(); });
    const startCall = invoke.mock.calls.find((c) => c[0] === "start_import");
    expect(startCall?.[1]?.options.detThreshold).toBe(0.62);
  });

  it("shows elapsed while the log is quiet (running poll re-renders)", async () => {
    const QUIET: ImportStatus = { running: true, killed: false, exitCode: null,
      elapsed: 4, nextSince: 0, dropped: 0, lines: [] };
    program([QUIET]);
    const { container } = render(pane(vi.fn()));
    await act(async () => {});
    expect(container.textContent).toContain("running");
    expect(container.textContent).toContain("4s");
  });
});
