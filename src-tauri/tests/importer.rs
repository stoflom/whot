// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

//! import runner integration tests (backend-design §8): arg
//! building, `scan_import_dir` over a temp tree, and a real child-process
//! lifecycle against a stub script.

use std::sync::{Mutex, MutexGuard};

use std::path::Path;

use whotapp_lib::importer::{
    build_args, resolve_script, scan_import_dir, ImportOptions, ImportRunner,
};

// the env is process-global shared state and cargo test runs these tests
// in parallel threads; the runner-lifecycle tests set WHOT_IMPORT_PYTHON,
// so one lock serialises them (same pattern as tests/config_paths.rs)
static ENV: Mutex<()> = Mutex::new(());

fn env_lock() -> MutexGuard<'static, ()> {
    ENV.lock().unwrap_or_else(|p| p.into_inner())
}

// the #456/#458 fields pushed the fixture builder past clippy's
// 7-argument threshold — same allow as the db.rs / workflow.rs fixtures
#[allow(clippy::too_many_arguments)]
fn opts(
    dry_run: bool,
    all: bool,
    reimport: bool,
    gpu: bool,
    threshold: f64,
    det_threshold: f64,
    refcrop_n: i64,
    recursive: bool,
    create_db: bool,
) -> ImportOptions {
    ImportOptions {
        roll_dir: "/tmp/roll".into(),
        dry_run,
        all,
        reimport,
        gpu,
        threshold,
        det_threshold,
        refcrop_n,
        recursive,
        create_db,
    }
}

#[test]
fn build_args_default_is_threshold_and_dir_only() {
    let a = build_args(&opts(false, false, false, false, 0.40, 0.51, 5, false, false)).unwrap();
    assert_eq!(
        a,
        vec![
            "--threshold",
            "0.4",
            "--det-threshold",
            "0.51",
            "--refcrop-n",
            "5",
            "/tmp/roll"
        ]
    );
}

#[test]
fn build_args_flags_in_deterministic_order() {
    let a = build_args(&opts(true, true, true, true, 0.55, 0.51, 5, true, false)).unwrap();
    assert_eq!(
        a,
        vec![
            "--dry-run",
            "--all",
            "--reimport",
            "--gpu",
            "--recursive",
            "--threshold",
            "0.55",
            "--det-threshold",
            "0.51",
            "--refcrop-n",
            "5",
            "/tmp/roll"
        ]
    );
}

#[test]
fn build_args_create_db_dry_run_refused() {
    let e = build_args(&opts(true, false, false, false, 0.40, 0.51, 5, false, true)).unwrap_err();
    assert!(e.contains("--create-db"), "{e}");
    // create-db alone is fine
    let a = build_args(&opts(false, false, false, false, 0.40, 0.51, 5, false, true)).unwrap();
    assert_eq!(a[0], "--create-db");
}

/// `--reimport` + `--create-db` is refused — re-importing against
/// a freshly created database reworks nothing by definition. A
/// re-import with `--dry-run` stays legal (compute everything, write
/// nothing).
#[test]
fn build_args_reimport_opts_278() {
    let e = build_args(&opts(false, false, true, false, 0.40, 0.51, 5, false, true)).unwrap_err();
    assert!(e.contains("--reimport"), "{e}");
    assert!(e.contains("--create-db"), "{e}");
    // reimport alone renders in the deterministic position (next to --all)
    let a = build_args(&opts(false, true, true, false, 0.40, 0.51, 5, false, false)).unwrap();
    assert_eq!(
        a,
        vec![
            "--all",
            "--reimport",
            "--threshold",
            "0.4",
            "--det-threshold",
            "0.51",
            "--refcrop-n",
            "5",
            "/tmp/roll"
        ]
    );
    // reimport + dry-run is legal
    let a = build_args(&opts(true, false, true, false, 0.40, 0.51, 5, false, false)).unwrap();
    assert_eq!(a[0], "--dry-run");
    assert_eq!(a[1], "--reimport");
}

/// the threshold arrives raw from the IPC — NaN/inf/negative/>1 are
/// refused up front instead of failing deep inside the child process.
#[test]
fn build_args_threshold_out_of_range_refused() {
    for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, -0.1, 1.5] {
        let e = build_args(&opts(false, false, false, false, bad, 0.51, 5, false, false)).unwrap_err();
        assert!(e.contains("--threshold"), "expected a threshold error, got: {e}");
    }
    // the inclusive bounds are accepted
    assert!(build_args(&opts(false, false, false, false, 0.0, 0.51, 5, false, false)).is_ok());
    assert!(build_args(&opts(false, false, false, false, 1.0, 0.51, 5, false, false)).is_ok());
}

/// #458 — the detection threshold gets the same up-front range check
/// as the match threshold (both are f64 straight off the IPC).
#[test]
fn build_args_det_threshold_out_of_range_refused() {
    for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, -0.1, 1.5] {
        let e =
            build_args(&opts(false, false, false, false, 0.40, bad, 5, false, false)).unwrap_err();
        assert!(e.contains("--det-threshold"), "expected a det-threshold error, got: {e}");
    }
    assert!(build_args(&opts(false, false, false, false, 0.40, 0.0, 5, false, false)).is_ok());
    assert!(build_args(&opts(false, false, false, false, 0.40, 1.0, 5, false, false)).is_ok());
    // the configured value is rendered next to the match threshold
    let a = build_args(&opts(false, false, false, false, 0.40, 0.62, 5, false, false)).unwrap();
    assert_eq!(a[2], "--det-threshold");
    assert_eq!(a[3], "0.62");
}

/// #456/#457 — `--refcrop-n` below 1 is refused up front: a gate
/// that small would match against nothing at all.
#[test]
fn build_args_refcrop_n_below_one_refused() {
    for bad in [0, -1, i64::MIN] {
        let e =
            build_args(&opts(false, false, false, false, 0.40, 0.51, bad, false, false)).unwrap_err();
        assert!(e.contains("--refcrop-n"), "expected a refcrop-n error, got: {e}");
    }
    assert!(build_args(&opts(false, false, false, false, 0.40, 0.51, 1, false, false)).is_ok());
}

/// the probe walks RECURSIVELY — a level-2 image opens the pane —
/// hidden directories are skipped, non-image files don't count, and
/// file/missing paths are false
#[test]
fn scan_import_dir_finds_images_at_any_depth() {
    let dir = std::env::temp_dir().join(format!("whot-scan-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("sub/deeper")).unwrap();
    std::fs::create_dir_all(dir.join(".hidden")).unwrap();
    std::fs::write(dir.join("c.txt"), b"x").unwrap();
    // the ONLY image is two levels down — reachable only via the
    // recursive walk
    std::fs::write(dir.join("sub/deeper/shot.cr3"), b"x").unwrap();
    assert!(scan_import_dir(&dir));
    // a tree whose only image hides in a dot-directory (skipped) and
    // non-image files are NOT "has an image"
    let flat = std::env::temp_dir().join(format!("whot-scan-flat-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&flat);
    std::fs::create_dir_all(flat.join(".hidden")).unwrap();
    std::fs::write(flat.join(".hidden/x.jpg"), b"x").unwrap();
    std::fs::write(flat.join("c.txt"), b"x").unwrap();
    assert!(!scan_import_dir(&flat));
    // a file / missing path is not a directory → false
    assert!(!scan_import_dir(&flat.join("c.txt")));
    assert!(!scan_import_dir(&flat.join("missing")));
    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&flat);
}

/// the full lifecycle: start → refused second start → drain both pipes →
/// kill. The stub "script" is a shell file; WHOT_IMPORT_PYTHON points at
/// /bin/sh so no python is needed.
#[test]
fn runner_lifecycle_start_status_stop() {
    let _env = env_lock();
    let root = std::env::temp_dir().join(format!("whot-runner-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join("scripts")).unwrap();
    std::fs::write(
        root.join("scripts/import_roll.py"),
        "#!/bin/sh\necho line-one\necho line-two >&2\nsleep 30\n",
    )
    .unwrap();
    // SAFETY: the env tests are serialised by env_lock() above
    unsafe { std::env::set_var("WHOT_IMPORT_PYTHON", "/bin/sh") };

    let runner = ImportRunner::new();
    let o = opts(false, false, false, false, 0.40, 0.51, 5, false, false);
    let script = root.join("scripts").join("import_roll.py");
    let st = runner.start(&script, &root, &o).unwrap();
    assert!(st.running);
    // second start while live is refused
    assert!(runner
        .start(&script, &root, &o)
        .unwrap_err()
        .to_string()
        .contains("already running"));
    // drain until both lines arrive — order across the TWO pipes is not
    // guaranteed (separate reader threads), so assert presence, not order
    let mut since = 0;
    let mut got: Vec<String> = Vec::new();
    for _ in 0..100 {
        let s = runner.status(since);
        since = s.next_since;
        got.extend(s.lines);
        if got.len() >= 2 {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    got.sort();
    assert_eq!(got, vec!["line-one", "line-two"]);
    // kill it
    assert!(runner.stop().unwrap());
    let s = runner.status(0);
    assert!(!s.running);
    assert!(s.killed);
    let _ = std::fs::remove_dir_all(&root);
}

/// a child that exits on its own is reaped by the next poll and reports
/// its exit code (gui-design §4.36: `exit n` in the pane)
#[test]
fn runner_exit_code_reaped_on_poll() {
    let _env = env_lock();
    let root = std::env::temp_dir().join(format!("whot-exit-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join("scripts")).unwrap();
    std::fs::write(
        root.join("scripts/import_roll.py"),
        "#!/bin/sh\necho done\nexit 3\n",
    )
    .unwrap();
    // SAFETY: the env tests are serialised by env_lock() above
    unsafe { std::env::set_var("WHOT_IMPORT_PYTHON", "/bin/sh") };

    let runner = ImportRunner::new();
    runner
        .start(
            &root.join("scripts").join("import_roll.py"),
            &root,
            &opts(false, false, false, false, 0.40, 0.51, 5, false, false),
        )
        .unwrap();
    let mut since = 0;
    let mut code = None;
    for _ in 0..100 {
        let s = runner.status(since);
        since = s.next_since;
        if !s.running {
            code = s.exit_code;
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert_eq!(code, Some(3));
    let _ = std::fs::remove_dir_all(&root);
}

/// the missing-script refusal (the pane surfaces it as an error line)
#[test]
fn runner_refuses_missing_script() {
    let root = std::env::temp_dir().join(format!("whot-missing-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    let runner = ImportRunner::new();
    let e = runner
        .start(
            &root.join("scripts").join("import_roll.py"),
            &root,
            &opts(false, false, false, false, 0.40, 0.51, 5, false, false),
        )
        .unwrap_err();
    assert!(e.contains("import script not found"), "{e}");
    let _ = std::fs::remove_dir_all(&root);
}

/// resolve_script (packaging-design §5): repo mode → the checkout's
/// script with the repo root as cwd; installed mode → the bundle's
/// resource directory (cwd = resource root, so the script's PROJECT_ROOT
/// finds database/schema.sql beside scripts/); installed without a
/// resource directory is the honest error, never a silent fallback.
#[test]
fn resolve_script_per_mode() {
    let root = Path::new("/repo");
    let (script, cwd) = resolve_script("repo", root, None).unwrap();
    assert_eq!(script, Path::new("/repo/scripts/import_roll.py"));
    assert_eq!(cwd, Path::new("/repo"));

    let (script, cwd) =
        resolve_script("installed", root, Some(Path::new("/usr/lib/WhoT"))).unwrap();
    assert_eq!(script, Path::new("/usr/lib/WhoT/scripts/import_roll.py"));
    assert_eq!(cwd, Path::new("/usr/lib/WhoT"));

    let e = resolve_script("installed", root, None).unwrap_err();
    assert!(e.contains("no bundled resource directory"), "{e}");
}
