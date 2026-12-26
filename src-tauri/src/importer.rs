// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

//! the import runner: spawn/monitor/kill `scripts/import_roll.py`
//! as an independent child process + the `scan_import_dir` fs probe.
//! The script location resolves per mode — the checkout in repo mode,
//! the bundle's resource directory in installed mode (packaging-design
//! §5). Behaviour rules: docs/gui-design.md §4.36; structure:
//! docs/backend-design.md §7.

use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Instant;

/// the script's IMAGE_SUFFIXES (import_roll.py) — exact parity,
/// incl. the RAW formats the importer decodes. `pub` so the
/// `open_image_file` command can gate on the same set.
pub const IMAGE_SUFFIXES: [&str; 14] = [
    ".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".pef", ".dng", ".cr2", ".cr3", ".nef",
    ".arw", ".rw2", ".orf", // ".heic"/".avif" are NOT the script's — never probe them
];
/// the rolling line buffer never grows without bound: a chatty
/// --recursive scan of a huge tree must not eat the GUI's memory (the
/// newest lines win, the oldest are dropped and counted)
const MAX_LINES: usize = 5000;

/// the rolling line window the readers push into and the pane polls from
/// (combined stdout+stderr, capped at `MAX_LINES`, oldest dropped — counted
/// so a gap is always surfaced, never silent). Every line carries an
/// absolute index: the count of lines produced since the window reset —
/// so `dropped` is the absolute index of `lines[0]` and `dropped + lines.len()`
/// is the absolute count of lines produced.
struct LineWindow {
    lines: Vec<String>,
    /// absolute index of `lines[0]` — the number of lines dropped from
    /// the window since the last `reset()`
    dropped: usize,
}

impl LineWindow {
    fn new() -> Self {
        LineWindow { lines: Vec::new(), dropped: 0 }
    }
    /// start a fresh run: forget the old lines and the old drop count
    fn reset(&mut self) {
        self.lines.clear();
        self.dropped = 0;
    }
    /// push one line, trimming the oldest past the cap (and counting them)
    fn push(&mut self, line: String) {
        self.lines.push(line);
        if self.lines.len() > MAX_LINES {
            let drop = self.lines.len() - MAX_LINES;
            self.lines.drain(0..drop);
            self.dropped += drop;
        }
    }
    /// absolute count of lines produced since the reset
    fn total(&self) -> usize {
        self.dropped + self.lines.len()
    }
    /// the slice the pane should render: the lines with absolute index
    /// at or beyond `max(since, dropped)`. When the pane's cursor is
    /// behind the window (`since < dropped`) the requested lines are
    /// gone; the pane sees the gap via `dropped` and marks it, it never
    /// invents lines.
    fn slice(&self, since: usize) -> Vec<String> {
        let total = self.total();
        let since = since.min(total);
        let from = since.saturating_sub(self.dropped);
        self.lines[from..].to_vec()
    }
}

/// per-roll CLI options, mapped 1:1 onto import_roll.py's argparse
/// surface (scripts-design §8; the pane's toggles — gui-design §4.36).
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportOptions {
    pub roll_dir: String,
    pub dry_run: bool,
    pub all: bool,
    /// rework already-imported images (re-detect, IoU-match,
    /// re-link provisional/rejected faces): the script's --reimport
    /// (gui-design §4.36 option; the per-image rules are §4.47)
    pub reimport: bool,
    pub gpu: bool,
    pub threshold: f64,
    /// #458 — minimum insightface detection confidence before a result
    /// counts as a face (the script's --det-threshold; the GUI passes
    /// the det_threshold setting next to the match threshold)
    pub det_threshold: f64,
    /// #456/#457 — the reference-crop gate: only the top N
    /// clearly-detected faces per (person, description) group teach
    /// (the script's --refcrop-n; the GUI passes the refcrop_n setting)
    pub refcrop_n: i64,
    pub recursive: bool,
    pub create_db: bool,
}

/// render the flag vector (deterministic order); refuses the
/// `--create-db` + `--dry-run` combination before anything spawns —
/// the script's `validate_args` would reject it too (creation is a
/// write). `--reimport` + `--create-db` is refused as well —
/// re-importing against a freshly created database reworks nothing
/// by definition (there is no imported content to rework yet).
pub fn build_args(opts: &ImportOptions) -> Result<Vec<String>, String> {
    if opts.create_db && opts.dry_run {
        return Err("--create-db cannot be combined with --dry-run (creation is a write)".into());
    }
    if opts.reimport && opts.create_db {
        return Err(
            "--reimport cannot be combined with --create-db (a fresh database has nothing to rework)".
                into(),
        );
    }
    // the threshold arrives raw from the IPC (f64) — a NaN/inf/negative
    // or >1 value would only fail deep inside the child Python process. The
    // range check rejects NaN/inf too (their comparisons are false).
    if !(0.0..=1.0).contains(&opts.threshold) {
        return Err(format!("--threshold must be in [0, 1] (got {})", opts.threshold));
    }
    // #458 — same range check for the detection gate: a NaN/inf/negative
    // would only be refused by the child after the model had loaded.
    if !(0.0..=1.0).contains(&opts.det_threshold) {
        return Err(format!(
            "--det-threshold must be in [0, 1] (got {})",
            opts.det_threshold
        ));
    }
    // #456/#457 — a gate below 1 would match against nothing at all
    if opts.refcrop_n < 1 {
        return Err(format!("--refcrop-n must be >= 1 (got {})", opts.refcrop_n));
    }
    let mut args: Vec<String> = Vec::new();
    if opts.dry_run {
        args.push("--dry-run".into());
    }
    if opts.all {
        args.push("--all".into());
    }
    // next to --all, per backend-design §7's deterministic order
    if opts.reimport {
        args.push("--reimport".into());
    }
    if opts.gpu {
        args.push("--gpu".into());
    }
    if opts.recursive {
        args.push("--recursive".into());
    }
    if opts.create_db {
        args.push("--create-db".into());
    }
    args.push("--threshold".into());
    args.push(format!("{}", opts.threshold));
    // #458 — next to the match threshold, same deterministic order
    args.push("--det-threshold".into());
    args.push(format!("{}", opts.det_threshold));
    args.push("--refcrop-n".into());
    args.push(opts.refcrop_n.to_string());
    args.push(opts.roll_dir.clone());
    Ok(args)
}

/// Does this path hold ≥ 1 image file **at any depth**? — the one
/// boolean the GUI's "not yet imported" probe needs (rolls are
/// organised in sub-folders, a one-level scan misread them as empty).
/// Recursive with hidden directories skipped and a bounded depth
/// (symlink cycles), **early-exit on the first hit**: the full count is
/// never displayed, so a huge tree costs one match. `IMAGE_SUFFIXES` is
/// the script's exact set. Not-a-directory / unreadable ⇒ false.
pub fn scan_import_dir(path: &Path) -> bool {
    has_image(path, 0)
}

const MAX_SCAN_DEPTH: usize = 32;

fn has_image(dir: &Path, depth: usize) -> bool {
    if depth > MAX_SCAN_DEPTH {
        return false;
    }
    let Ok(mut entries) = std::fs::read_dir(dir) else {
        return false;
    };
    while let Some(Ok(entry)) = entries.next() {
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() {
            // hidden directories are never part of a roll walk
            if entry.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            if has_image(&entry.path(), depth + 1) {
                return true;
            }
        } else if kind.is_file() {
            let suffix = entry
                .path()
                .extension()
                .map(|e| format!(".{}", e.to_string_lossy().to_lowercase()))
                .unwrap_or_default();
            if IMAGE_SUFFIXES.contains(&suffix.as_str()) {
                return true;
            }
        }
    }
    false
}

/// the observable state of the one import slot (gui-design §4.36: the
/// pane shows running / exit n / killed + the elapsed time)
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportStatus {
    pub running: bool,
    pub killed: bool,
    pub exit_code: Option<i32>,
    /// seconds since the current/last run started (the pane's timer)
    pub elapsed: Option<u64>,
    /// absolute index one past the last line produced — the pane's cursor
    pub next_since: usize,
    /// absolute index of the first line currently in the window (the
    /// number of lines dropped from the capped buffer since the run started)
    pub dropped: usize,
    /// the slice of the window with absolute index >= max(since, dropped)
    pub lines: Vec<String>,
}

/// the single import slot — one child at a time (a second Start is
/// refused with an error line). The child handle lives here for
/// `stop_import`; the readers' shared line buffer is the runner's.
struct ImportState {
    child: Option<Child>,
    started: Option<Instant>,
    killed: bool,
    exit_code: Option<i32>,
}

impl ImportState {
    fn new() -> Self {
        ImportState {
            child: None,
            started: None,
            killed: false,
            exit_code: None,
        }
    }

    fn status(&mut self, shared: &Arc<Mutex<LineWindow>>, since: usize) -> ImportStatus {
        // reap a finished child
        if let Some(mut child) = self.child.take() {
            match child.try_wait() {
                Ok(None) => self.child = Some(child),
                Ok(Some(status)) => self.exit_code = status.code(),
                // a try_wait ERROR means the child's state could
                // not be read — it may still be ALIVE. Dropping it here
                // would report running:false for a live import and the
                // next start would double-launch a second importer on
                // the same DB. Treat it like a stop: kill + wait, set
                // the killed flag, and leave a line the user can see.
                Err(e) => {
                    eprintln!("[importer] try_wait failed ({e}) — killing the import");
                    let _ = child.kill();
                    self.exit_code = child.wait().ok().and_then(|s| s.code());
                    self.killed = true;
                    // the synthetic line goes into the shared window —
                    // the pane's only visibility
                    recover(shared.lock()).push(format!(
                        "[whot] the import was stopped: the process state could not be read ({e})"
                    ));
                }
            }
        }
        // (a poisoned buffer lock must not drop the import log —
        // recover it; the log is the user's only visibility)
        let win = recover(shared.lock());
        let total = win.total();
        ImportStatus {
            running: self.child.is_some(),
            killed: self.killed,
            exit_code: self.exit_code,
            elapsed: self.started.map(|s| s.elapsed().as_secs()),
            next_since: total,
            dropped: win.dropped,
            lines: win.slice(since),
        }
    }
}

/// the import slot held in AppState (backend-design §1): the Mutex-guarded
/// state + the one shared rolling line window the reader threads push into
pub struct ImportRunner {
    state: Mutex<ImportState>,
    shared: Arc<Mutex<LineWindow>>,
}

/// a poisoned runner lock (a PANIC while some other thread held
/// it) must not drop the import's state or its log: the guarded data
/// is still valid — recover it via into_inner and log a diagnostic
/// (the same policy as the db.rs lock helpers).
fn recover<T>(guard: std::sync::LockResult<T>) -> T {
    match guard {
        Ok(g) => g,
        Err(poisoned) => {
            eprintln!("[importer] runner lock poisoned (a previous call panicked) — recovering");
            poisoned.into_inner()
        }
    }
}

/// Resolve the import child's `(script, cwd)` for the resolution mode
/// (packaging-design §5). Repository mode runs the checkout's
/// `scripts/import_roll.py` with cwd = repo root (unchanged); installed
/// mode runs the bundle's copy under the Tauri resource directory
/// (`/usr/lib/whot` for deb/rpm, AppImage-relative) with cwd = the
/// resource root — the script's own `PROJECT_ROOT` (parent of its
/// `scripts/`) is then the resource root, where `database/schema.sql`
/// sits beside `scripts/`, so `--create-db` works from a package. The
/// resource directory is a parameter so both modes are testable without
/// the Tauri runtime.
pub fn resolve_script(
    mode: &str,
    root: &Path,
    resource_dir: Option<&Path>,
) -> Result<(PathBuf, PathBuf), String> {
    if mode == "repo" {
        return Ok((root.join("scripts").join("import_roll.py"), root.to_path_buf()));
    }
    match resource_dir {
        Some(rd) => Ok((rd.join("scripts").join("import_roll.py"), rd.to_path_buf())),
        None => Err(
            "import tooling not available — no bundled resource directory (installed mode)".into(),
        ),
    }
}

impl ImportRunner {
    pub fn new() -> Self {
        ImportRunner {
            state: Mutex::new(ImportState::new()),
            shared: Arc::new(Mutex::new(LineWindow::new())),
        }
    }
    /// spawn the child (refusing while one is live) and start the two
    /// reader threads; the pane polls `status(0)` from a fresh cursor.
    /// `script`/`cwd` come from `resolve_script` (packaging-design §5).
    pub fn start(&self, script: &Path, cwd: &Path, opts: &ImportOptions) -> Result<ImportStatus, String> {
        let args = build_args(opts)?;
        let mut st = recover(self.state.lock());
        // reap a finished child so a new run is allowed; refuse a live one
        if let Some(child) = st.child.as_mut() {
            match child.try_wait() {
                Ok(None) => return Err("an import is already running".into()),
                Ok(Some(status)) => {
                    st.exit_code = status.code();
                    st.child = None;
                }
                // a live child whose state we cannot read is
                // treated as live (refuse) — never as gone
                Err(e) => return Err(format!("cannot inspect the running import: {e}")),
            }
        }
        let python = std::env::var("WHOT_IMPORT_PYTHON").unwrap_or_else(|_| "python3".into());
        if !script.is_file() {
            return Err(format!("import script not found: {}", script.display()));
        }
        // cwd = the resolution root: repo mode the checkout root — the
        // script resolves .env / FACES_DB from it, exactly like a terminal
        // run (scripts-design §8); installed mode the resource root, so the
        // script's PROJECT_ROOT finds database/schema.sql beside scripts/
        // (packaging-design §5)
        let mut child = Command::new(python)
            .arg(script)
            .args(&args)
            .current_dir(cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("cannot start the import process: {e}"))?;

        let stdout = child.stdout.take().expect("stdout piped");
        let stderr = child.stderr.take().expect("stderr piped");

        // fresh run: the window is the readers' — reset it before they
        // start (recover, never drop, a poisoned buffer lock)
        recover(self.shared.lock()).reset();
        st.killed = false;
        st.exit_code = None;
        st.started = Some(Instant::now());
        st.child = Some(child);

        let out = Arc::clone(&self.shared);
        std::thread::spawn(move || drain(stdout, &out));
        let err = Arc::clone(&self.shared);
        std::thread::spawn(move || drain(stderr, &err));

        Ok(st.status(&self.shared, 0))
    }

    /// append the readers' new lines, reap if the child has exited, and
    /// return the slice `[since..]` (the pane's poll, 300 ms).
    /// a poisoned state lock recovers (never a fake
    /// running:false — that would let a live import be double-started).
    pub fn status(&self, since: usize) -> ImportStatus {
        let mut st = recover(self.state.lock());
        st.status(&self.shared, since)
    }

    /// kill the child, if any; reports whether one was killed
    pub fn stop(&self) -> Result<bool, String> {
        let mut st = recover(self.state.lock());
        let Some(mut child) = st.child.take() else {
            return Ok(false);
        };
        child
            .kill()
            .map_err(|e| format!("cannot kill the import: {e}"))?;
        let _ = child.wait();
        st.killed = true;
        st.exit_code = None;
        Ok(true)
    }
}

impl Default for ImportRunner {
    fn default() -> Self {
        Self::new()
    }
}

/// drain one pipe into the shared rolling window (combined stdout+stderr)
fn drain<R: std::io::Read>(pipe: R, lines: &Arc<Mutex<LineWindow>>) {
    for line in BufReader::new(pipe).lines() {
        match line {
            // a poisoned buffer lock must not eat the import log
            Ok(l) => recover(lines.lock()).push(l),
            Err(_) => break,
        }
    }
}

#[cfg(test)]
mod tests {
    // a poisoned runner lock (a PANIC while another thread held
    // it) must not drop the import's state or its log: the guarded
    // data is still valid — the helpers recover via into_inner.
    use super::{ImportRunner, drain, MAX_LINES};
    use std::sync::Arc;

    /// poison `m` from a thread that panics while holding it
    macro_rules! poison {
        ($m:expr) => {{
            let t = std::thread::spawn(move || {
                let _g = $m.lock().unwrap();
                panic!("poison the lock");
            });
            assert!(t.join().is_err(), "the holder panicked, as intended");
        }};
    }

    #[test]
    fn poisoned_state_lock_still_reports_live_child() {
        let runner = Arc::new(ImportRunner::new());
        {
            let child = std::process::Command::new("sleep")
                .arg("30")
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
                .unwrap();
            let mut st = runner.state.lock().unwrap();
            st.child = Some(child);
            st.started = Some(std::time::Instant::now());
        }
        let r2 = Arc::clone(&runner);
        poison!(&r2.state);
        // before the poisoned state lock returned a FAKE
        // running:false for a live import — the double-start risk
        let st = runner.status(0);
        assert!(
            st.running,
            "a live child reports running despite the poisoned lock"
        );
        // stop() recovers the same lock and kills the child
        assert!(runner.stop().unwrap(), "stop reaps the live child");
        assert!(!runner.status(0).running, "the child is gone after stop");
    }

    #[test]
    fn rolling_window_counts_drops_and_keeps_the_tail_absolute() {
        // past MAX_LINES the oldest lines are dropped and COUNTED —
        // the pane's cursor is absolute, so it never goes stale and the
        // gap is always surfaced (never invented, never silent)
        let runner = Arc::new(ImportRunner::new());
        {
            let mut win = runner.shared.lock().unwrap();
            for i in 0..(MAX_LINES + 137) {
                win.push(format!("line-{i}"));
            }
        }
        // a fresh pane (cursor 0) sees the window tail + the gap count
        let st = runner.status(0);
        assert_eq!(st.dropped, 137, "drops are counted, never silent");
        assert_eq!(st.next_since, MAX_LINES + 137);
        assert_eq!(st.lines.len(), MAX_LINES, "the newest lines survive");
        assert_eq!(
            st.lines.last().unwrap(),
            &format!("line-{}", MAX_LINES + 136)
        );
        assert_eq!(st.lines.first().unwrap().as_str(), "line-137");
        // a pane whose cursor fell behind the window start (since < dropped)
        // gets the whole window — the cursor's lines have left the window,
        // and the pane marks the gap via `dropped`
        let st = runner.status(10);
        assert_eq!(st.dropped, 137);
        assert_eq!(st.lines.first().unwrap().as_str(), "line-137");
        // a caught-up pane sees only what it missed
        let st = runner.status(MAX_LINES + 137 - 3);
        assert_eq!(st.lines.len(), 3);
        assert_eq!(st.lines.first().unwrap(), &format!("line-{}", MAX_LINES + 134));
        // a bogus cursor (past the total) clips to an empty slice,
        // never to a panic
        let st = runner.status(usize::MAX);
        assert!(st.lines.is_empty());
        assert_eq!(st.next_since, MAX_LINES + 137);
    }

    #[test]
    fn poisoned_shared_buffer_does_not_drop_lines() {
        let runner = Arc::new(ImportRunner::new());
        runner.shared.lock().unwrap().push("line-1".into());
        let r2 = Arc::clone(&runner);
        poison!(&r2.shared);
        // the status poll must recover the buffer and report the line
        let st = runner.status(0);
        assert_eq!(st.lines, vec!["line-1".to_string()]);
        // and the drain path (the reader threads) still lands pushes
        let mut child = std::process::Command::new("sh")
            .arg("-c")
            .arg("echo line-2")
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        let pipe = child.stdout.take().unwrap();
        drain(pipe, &runner.shared);
        child.wait().unwrap();
        let st = runner.status(st.next_since);
        assert_eq!(st.lines, vec!["line-2".to_string()]);
    }
}
