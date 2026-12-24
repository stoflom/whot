// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState } from "react";
import {
  getImportInfo,
  getImportStatus,
  getSettings,
  startImport,
  stopImport,
  type ImportOptions,
  type ImportStatus,
} from "../api";
import { pollDelayMs } from "../importPoll";

// gui-design §4.36 — the Rolls import pane: a per-roll option
// panel + stdout monitoring viewport driving scripts/import_roll.py as
// an independent child process (the backend owns the process; this pane
// only starts/stops it and polls get_import_status).

/** the viewport renders only the tail — the log grows to the
    process's output, never beyond this (one gap marker included);
    backend-design §7 caps the buffer at MAX_LINES = 5000 too */
const MAX_DISPLAY_LINES = 5000;

interface Props {
  /** the not-yet-imported directory the path filter handed us */
  dir: string;
  onClose: () => void;
  /** exit 0 ⇒ the caller refreshes the snapshot (new faces appear) */
  onImported: () => void;
  /** (§4.36): the first-run flow pre-checks --create-db */
  initial?: Partial<Omit<ImportOptions, "rollDir">>;
}

/** the pane's default options — the script's own defaults, except
    #169: --recursive starts ON — the probe that opened the pane found
    its images below the top level, a default-off import would skip the
    very sub-folders that triggered it */
const DEFAULTS: Omit<ImportOptions, "rollDir"> = {
  dryRun: false,
  all: false,
  gpu: false,
  threshold: 0.4,
  // #458: the detection-side gate — the configured det_threshold
  // overrides this at start (the backend refuses anything outside [0,1])
  detThreshold: 0.51,
  // #456/#457: the top-N teaching gate — the configured refcrop_n
  // overrides this at start (the script's own default is 5 too)
  refcropN: 5,
  recursive: true,
  createDb: false,
  reimport: false,
};

export default function ImportPane({ dir, onClose, onImported, initial }: Props) {
  const [opts, setOpts] = useState<Omit<ImportOptions, "rollDir">>({
    ...DEFAULTS,
    ...initial,
  });
  const [dbPath, setDbPath] = useState<string | null>(null);
  // (§4.36): --create-db only exists where it can succeed — the
  // probe answers "usable schema present", not "a file exists"
  const [dbExists, setDbExists] = useState(true);
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  // the pane's log tail, kept bounded so the viewport stays cheap
  // on huge imports; the marker line is part of the budget
  const trimLog = (lines: string[]): string[] => {
    if (lines.length <= MAX_DISPLAY_LINES) return lines;
    const keep = MAX_DISPLAY_LINES - 1;
    const hidden = lines.length - keep;
    return [`… ${hidden} earlier line${hidden === 1 ? "" : "s"} hidden …`, ...lines.slice(hidden)];
  };

  // stdout viewport: auto-follow the tail unless the user scrolled up
  // (scroll-lock), re-engaged at the bottom; the buffer lives in the
  // backend, the pane appends the [since..] slices
  const logRef = useRef<HTMLPreElement | null>(null);
  const followRef = useRef(true);
  const sinceRef = useRef(0);
  const linesRef = useRef<string[]>([]);
  const runningRef = useRef(false);

  useEffect(() => {
    getImportInfo()
      .then((i) => {
        setDbPath(i.dbPath);
        setDbExists(i.dbExists);
      })
      .catch((e) => setError(String(e)));
  }, []);

  // #522: seed the det-threshold / refcrop gates from settings once,
  // then the pane's own values are honoured (start() no longer
  // overrides them) — a user edit wins over a late settings fetch
  const detTouchedRef = useRef(false);
  useEffect(() => {
    getSettings()
      .then((s) => {
        if (!detTouchedRef.current)
          setOpts((o) => ({ ...o, detThreshold: s.det_threshold, refcropN: s.refcrop_n }));
      })
      .catch(() => { /* settings unavailable — pane defaults stand */ });
  }, []);

  // poll while the pane is open: 300 ms only while a run
  // is live (the viewport must feel live), a 2.5 s heartbeat otherwise
  // (a fixed 300 ms interval would wake the renderer's task queue for
  // the pane's whole lifetime); a finished run is detected by the
  // flip running → !running and a clean exit refreshes the snapshot
  useEffect(() => {
    let stop = false;
    let timer: number | undefined;
    let prevRunning = false;
    // consecutive getImportStatus failures — the next beat backs
    // off exponentially (capped) instead of re-polling every 2.5 s
    // forever; a success resets the streak (and the poll-originated
    // error, which a success clears)
    let failures = 0;
    const tick = async () => {
      if (stop) return;
      try {
        const s = await getImportStatus(sinceRef.current);
        if (stop) return;
        if (failures > 0) {
          failures = 0;
          setError(null);
        }
        // the log window is capped — when a poll reports `dropped`
        // past the pane's cursor, the lines the pane never received were
        // lost to the cap. Mark the gap (the log is the user's only
        // visibility) and keep appending from the window's tail instead
        // of going stale — the cursor is absolute, so it always advances.
        const gap = s.dropped - sinceRef.current;
        let gapAdded = false;
        if (gap > 0) {
          linesRef.current = [
            ...linesRef.current,
            `… ${gap} earlier line${gap === 1 ? "" : "s"} dropped (the log buffer is capped)`,
          ];
          gapAdded = true;
        }
        if (s.lines.length > 0) linesRef.current = [...linesRef.current, ...s.lines];
        // #522: re-render while running even with no new lines, so
        // the elapsed clock advances during quiet phases
        if (gapAdded || s.lines.length > 0 || s.running) {
          linesRef.current = trimLog(linesRef.current);
          setStatus({ ...s, lines: linesRef.current });
        } else if (s.running !== prevRunning || s.exitCode !== null) {
          setStatus({ ...s, lines: linesRef.current });
        }
        sinceRef.current = s.nextSince;
        runningRef.current = s.running;
        if (prevRunning && !s.running && s.exitCode === 0 && !s.killed) {
          onImported(); // successful run — the faces are in the DB now
        }
        prevRunning = s.running;
      } catch (e) {
        if (!stop) {
          failures += 1;
          setError(String(e));
        }
      }
      // the next beat follows the state just observed — one chained
      // timeout, never overlapping ticks (a setInterval could pile
      // up a slow IPC response behind the next fire); after
      // failures it backs off
      if (!stop)
        timer = window.setTimeout(
          () => void tick(),
          pollDelayMs(runningRef.current, failures)
        );
    };
    void tick();
    return () => {
      stop = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [onImported]);

  // auto-follow: pin to the bottom while following; a manual scroll-up
  // disengages, scrolling back to the bottom re-engages
  useEffect(() => {
    const el = logRef.current;
    if (el && followRef.current) el.scrollTop = el.scrollHeight;
  }, [status]);
  const onScroll = () => {
    const el = logRef.current;
    if (!el) return;
    followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  };

  const running = status?.running ?? false;
  const finished = status != null && !status.running && (status.exitCode !== null || status.killed);

  const start = useCallback(async () => {
    setError(null);
    try {
      sinceRef.current = 0;
      linesRef.current = [];
      followRef.current = true;
      // #522: the pane's gates (seeded from settings on mount) ride
      // with every import — the backend refuses an out-of-range
      // threshold or a refcrop_n below 1
      const s = await startImport({ ...opts, rollDir: dir });
      runningRef.current = s.running;
      setStatus({ ...s, lines: linesRef.current });
    } catch (e) {
      setError(String(e));
    }
  }, [dir, opts]);

  const stop = useCallback(async () => {
    try {
      await stopImport();
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const toggle = (key: keyof typeof DEFAULTS) =>
    setOpts((o) => ({ ...o, [key]: !o[key] }));

  const badCombo = opts.createDb && opts.dryRun;

  return (
    <div className="import-pane">
      <header className="import-head">
        <h3>import roll</h3>
        <button className="ghost dismiss" onClick={onClose} title="close the import pane (a running import keeps going)">
          ×
        </button>
      </header>

      <div className="import-meta dim">
        <div title="the directory the import will read (picked in the Rolls path filter)">
          dir <span className="import-path">{dir}</span>
        </div>
        <div title="the database the script writes (FACES_DB from .env)">
          db <span className="import-path">{dbPath ?? "…"}</span>
        </div>
      </div>

      <fieldset className="import-opts" disabled={running}>
        <legend className="dim">options</legend>
        <label title="scan + detect, report what would be imported — no writes">
          <input type="checkbox" checked={opts.dryRun} onChange={() => toggle("dryRun")} /> --dry-run
        </label>
        <label title="import every image, faceless ones with state no-face">
          <input type="checkbox" checked={opts.all} onChange={() => toggle("all")} /> --all
        </label>
        {/* hidden while no usable database exists — a
            re-import against a freshly-created database has nothing to
            rework by definition (the backend refuses the combination
            too); default off — a committed-path trigger means a fresh
            roll, and the toggle must be deliberate. The IoU rework
            parameters stay script-side (--min-overlap default 0.50); no
            pane control in this pass. */}
        {dbExists && (
          <label title="re-detect and re-link this roll's already-imported images: accepted faces stay as-is, rejected/unmatched faces get a second match — like reviewing them again">
            <input type="checkbox" checked={opts.reimport} onChange={() => toggle("reimport")} /> --reimport
          </label>
        )}
        <label title="opt in to the MIGraphX GPU provider (CPU is the default)">
          <input type="checkbox" checked={opts.gpu} onChange={() => toggle("gpu")} /> --gpu
        </label>
        <label title="walk sub-directories too">
          <input type="checkbox" checked={opts.recursive} onChange={() => toggle("recursive")} /> --recursive
        </label>
        {!dbExists && (
          // hidden while a usable database exists — the script
          // refuses an existing non-empty one, so the checkbox could
          // only fail; offered (pre-checked) in the first-run flow
          <label title="create the database from database/schema.sql — only offered while no usable database exists">
            <input type="checkbox" checked={opts.createDb} onChange={() => toggle("createDb")} /> --create-db
          </label>
        )}
        <label title="same-person similarity threshold (the script's default 0.40)">
          --threshold
          <input
            type="number"
            step="0.05"
            min="0"
            max="1"
            value={opts.threshold}
            onChange={(e) =>
              setOpts((o) => ({ ...o, threshold: Number(e.target.value) || 0 }))
            }
          />
        </label>
        <label title="minimum insightface detection confidence before a result counts as a face (--det-threshold; the script's default 0.51) — NOT the identity/match similarity above">
          --det-threshold
          <input
            type="number"
            step="0.01"
            min="0"
            max="1"
            value={opts.detThreshold}
            onChange={(e) => {
              detTouchedRef.current = true;  // #522: user edit beats the settings seed
              setOpts((o) => ({ ...o, detThreshold: Number(e.target.value) || 0 }));
            }}
          />
        </label>
      </fieldset>
      {badCombo && (
        <div className="import-error">
          --create-db cannot be combined with --dry-run (creation is a write)
        </div>
      )}

      <div className="import-actions">
        <button className="ok" onClick={() => void start()} disabled={running || badCombo}>
          start
        </button>
        <button className="bad" onClick={() => void stop()} disabled={!running}>
          stop
        </button>
        <span className="dim">
          {status == null
            ? "idle"
            : running
              ? `running${status.elapsed != null ? ` · ${status.elapsed}s` : ""}`
              : status.killed
                ? "killed"
                : `exit ${status.exitCode ?? "?"}`}
        </span>
      </div>

      {error && <div className="import-error">{error}</div>}

      <pre className="import-log" ref={logRef} onScroll={onScroll}>
        {linesRef.current.length === 0 && !running && !finished
          ? "… output of scripts/import_roll.py appears here"
          : linesRef.current.join("\n")}
      </pre>
    </div>
  );
}
