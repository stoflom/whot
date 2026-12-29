// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

//! WhoT Face Manager — database layer.
//!
//! All SQL, embeddings math and derived-state maintenance (face names,
//! primary faces, refcrops) lives here. See docs/gui-design.md §4 for the
//! behaviour rules implemented in this file.

use anyhow::{bail, Context, Result};
use rusqlite::{params, Connection, OptionalExtension, OpenFlags};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::ops::{Deref, DerefMut};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

pub const MODEL_TAG: &str = "insightface:buffalo_l";
/// Must match `schema_version.version` in database/schema.sql — exact
/// match, no migrations by policy: mismatched DBs are refused up-front
/// with recreate instructions instead of failing on the first query.
/// the Python scripts take their copy from scripts/dbutil.py (the
/// Python reference); SQL/Rust cannot import Python — the comments link.
pub const SCHEMA_VERSION: &str = "2.0";
const DEFAULT_THRESHOLD: f64 = 0.40;
/// #458 — minimum insightface detection confidence before a result is
/// accepted as a face at import/re-import. Separate from the cosine
/// identity threshold above; default 0.51 (gui-design §4.12).
const DEFAULT_DET_THRESHOLD: f64 = 0.51;
const DEFAULT_REFCROP_N: i64 = 5;
/// the packaged default config, embedded at compile time so every
/// bundle (AppImage, macOS, Windows) carries it without resource-dir
/// plumbing; distro packages may instead install it at
/// /usr/share/whot/whotrc.json (checked first). See backend-design §2.
pub const EMBEDDED_DEFAULT_CONFIG: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../config/whotrc.default.json"
));

// ---------------------------------------------------------------- paths

/// Clone — the `#[tauri::command]` bodies move onto the async
/// runtime's blocking pool (`run_blocking`, lib.rs), and a spawned
/// closure needs an owned copy of the resolved paths.
#[derive(Clone)]
pub struct Paths {
    /// the resolved project root (the importer locates its script
    /// and sets the child process's cwd there)
    pub root: PathBuf,
    pub db: PathBuf,
    pub config: PathBuf,
    /// the resolution mode (backend-design §2): `"repo"` (a
    /// checkout: WHOT_ROOT / walk-up) or `"installed"` (the per-user
    /// config). `get_config_info` reports it.
    pub mode: &'static str,
    /// where the environment keys came from: `"dotenv"` (the
    /// repo `.env`), `"user-config"` (the whotrc `env` object), or
    /// `"none"` (everything defaults).
    pub env_source: &'static str,
}

impl Paths {
    /// Resolve in one of two modes:
    ///
    /// **Repository mode** (backend-design §2, unchanged from 1.x):
    /// `WHOT_ROOT`, else a walk-up from the cwd for a `.env` file or a
    /// `data/` directory; `FACES_DB` / `CONFIG_FILE` from the parsed
    /// `.env`, joined onto the root. A `.env` present here is the
    /// environment source of record — whotrc's `env` object is not read.
    ///
    /// **Installed mode**: no repo found — the user config
    /// `~/.config/whot/whotrc.json` (`$WHOT_CONFIG_DIR` override), copied
    /// from `/usr/share/whot/whotrc.json` or the binary-embedded default
    /// on first use; `FACES_DB` from the file's `env` object, relative
    /// paths resolved against the app data home (`~/.config/whot`,
    /// packaging-design §4).
    pub fn resolve() -> Result<Paths> {
        if let Some(root) = repo_root() {
            Ok(repo_paths(root))
        } else {
            Ok(installed_paths(user_config_dir(), app_data_home(), default_config_text()))
        }
    }
}

/// Repository mode paths for a resolved root: `FACES_DB` / `CONFIG_FILE`
/// from the parsed `.env`, joined onto the root (backend-design §2).
pub fn repo_paths(root: PathBuf) -> Paths {
    let env = parse_env(&root.join(".env"));
    let db = root.join(env.get("FACES_DB").map(|s| s.as_str()).unwrap_or("data/faces.db"));
    let config = root.join(
        env.get("CONFIG_FILE")
            .map(|s| s.as_str())
            .unwrap_or("config/whotrc.json"),
    );
    let env_source = if root.join(".env").is_file() { "dotenv" } else { "none" };
    Paths { root, db, config, mode: "repo", env_source }
}

/// Resolve a stored image path against the project root. A DB written
/// from a relative `FACES_DB` cwd stores `primary_path` relative to the
/// repo root (`sample/aino/1.jpg`); the Rolls hierarchy and the file
/// manager assume absolute paths. Absolute paths pass through
/// unchanged — the no-op for the common case (#439).
fn resolve_image_path(root: &std::path::Path, p: &str) -> String {
    if p.is_empty() {
        // an empty recorded path is not a location — joining it would
        // turn it into the project root (#443)
        return String::new();
    }
    let path = std::path::Path::new(p);
    if path.is_absolute() {
        p.to_string()
    } else {
        root.join(path).to_string_lossy().into_owned()
    }
}

/// Installed mode paths: `config_dir`/`data_home` are the
/// caller-resolved per-user dirs (`user_config_dir` / `app_data_home`).
/// On first use the user config is created by copying `default`
/// (the packaged default text — `default_config_text()`); `FACES_DB`
/// comes from the file's `env` object, a relative path resolved against
/// the data home, which is also `Paths.root` (backend-design §2).
pub fn installed_paths(
    config_dir: PathBuf,
    data_home: PathBuf,
    default: Option<String>,
) -> Paths {
    let config = config_dir.join("whotrc.json");
    if !config.exists() {
        // first use: the packaged default is copied into the user's
        // config dir and used from there — the user copy owns all later
        // edits and survives package upgrades.
        if let Some(default) = default {
            let _ = std::fs::create_dir_all(&config_dir);
            let _ = std::fs::write(&config, default);
        }
    }
    let env = expand_env(read_env_object(&config));
    let db = match env.get("FACES_DB") {
        Some(p) => PathBuf::from(p),
        None => PathBuf::from("data/faces.db"),
    };
    let db = if db.is_absolute() { db } else { data_home.join(db) };
    let env_source = if config.is_file() { "user-config" } else { "none" };
    Paths { root: data_home, db, config, mode: "installed", env_source }
}

/// The repository root for repo mode: `WHOT_ROOT`, else the nearest
/// ancestor of the cwd holding a `.env` file or a `data/` directory.
/// `None` selects installed mode (backend-design §2).
fn repo_root() -> Option<PathBuf> {
    if let Ok(r) = std::env::var("WHOT_ROOT") {
        return Some(PathBuf::from(r));
    }
    let mut dir = std::env::current_dir().ok()?;
    loop {
        // `.env` alone suffices — every key has a default, and a
        // fresh clone has no data/ directory yet
        if dir.join(".env").is_file() || dir.join("data").is_dir() {
            return Some(dir);
        }
        if !dir.pop() {
            return None;
        }
    }
}

/// the per-user config dir for the app identifier `whot`
/// (backend-design §2): `$WHOT_CONFIG_DIR` overrides (the test hook),
/// then `$XDG_CONFIG_HOME/whot` under XDG, then the platform
/// equivalent of `~/.config/whot` (`~/Library/Application Support/whot`
/// on macOS, `%APPDATA%\whot` on Windows).
pub fn user_config_dir() -> PathBuf {
    if let Some(d) = nonempty_env("WHOT_CONFIG_DIR") {
        return d;
    }
    if let Some(d) = nonempty_env("XDG_CONFIG_HOME") {
        return d.join("whot");
    }
    match home_dir() {
        Some(home) => match std::env::consts::OS {
            "macos" => home.join("Library/Application Support/whot"),
            "windows" => home.join("AppData/Roaming/whot"),
            _ => home.join(".config/whot"),
        },
        None => PathBuf::from(".config/whot"),
    }
}

/// the app data home for installed mode: `$WHOT_DATA_DIR`
/// overrides (the test hook), then `$XDG_DATA_HOME/whot` under XDG,
/// then the platform equivalent of `~/.config/whot` — user data lives
/// under the config home by default (packaging-design §4), so one
/// folder holds everything user-owned.
pub fn app_data_home() -> PathBuf {
    if let Some(d) = nonempty_env("WHOT_DATA_DIR") {
        return d;
    }
    if let Some(d) = nonempty_env("XDG_DATA_HOME") {
        return d.join("whot");
    }
    match home_dir() {
        Some(home) => match std::env::consts::OS {
            "macos" => home.join("Library/Application Support/whot"),
            "windows" => home.join("AppData/Roaming/whot"),
            _ => home.join(".config/whot"),
        },
        None => PathBuf::from(".config/whot"),
    }
}

fn nonempty_env(key: &str) -> Option<PathBuf> {
    std::env::var_os(key)
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

fn home_dir() -> Option<PathBuf> {
    nonempty_env("HOME").or_else(|| nonempty_env("USERPROFILE"))
}

/// the packaged default config text: the FHS-installed
/// `/usr/share/whot/whotrc.json` (the rpm/deb/pacman convention; the
/// installer runs as root and never touches a user home) when present,
/// else the default embedded in the binary at compile time
/// (`config/whotrc.default.json`; `$WHOT_DEFAULT_CONFIG` overrides —
/// the test hook).
fn default_config_text() -> Option<String> {
    if let Some(p) = nonempty_env("WHOT_DEFAULT_CONFIG")
        && let Ok(text) = std::fs::read_to_string(p)
    {
        return Some(text);
    }
    if let Ok(text) = std::fs::read_to_string("/usr/share/whot/whotrc.json") {
        return Some(text);
    }
    Some(EMBEDDED_DEFAULT_CONFIG.to_string())
}

/// the `env` object of a whotrc.json, unexpanded (empty when the
/// file is missing or malformed — `get_config_info` reports malformed
/// configs to the user). Parsed from the raw JSON so the
/// `env` extraction never depends on the Settings schema's evolution.
fn read_env_object(path: &Path) -> BTreeMap<String, String> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|v| {
            serde_json::from_value::<BTreeMap<String, String>>(
                v.get("env").cloned().unwrap_or_default(),
            )
            .ok()
        })
        .unwrap_or_default()
}

/// the `${VAR}` expansion for the whotrc `env` object, the SAME
/// algorithm `parse_env` applies to `.env`: references resolve against
/// other `env` keys first (4 passes), then the process environment;
/// unresolvable references stay literal.
pub fn expand_env(mut env: BTreeMap<String, String>) -> BTreeMap<String, String> {
    for _ in 0..4 {
        let pairs: Vec<(String, String)> =
            env.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
        for val in env.values_mut() {
            if val.contains("${") {
                for (k, v) in &pairs {
                    *val = val.replace(&format!("${{{k}}}"), v);
                }
            }
        }
    }
    for val in env.values_mut() {
        if val.contains("${") {
            *val = expand_process_env(val);
        }
    }
    env
}

/// Minimal .env parser mirroring import_roll.py (KEY=VALUE, ${VAR}, 4 passes).
pub fn parse_env(path: &Path) -> HashMap<String, String> {
    let mut raw: HashMap<String, String> = HashMap::new();
    if let Ok(text) = std::fs::read_to_string(path) {
        for line in text.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let Some((key, val)) = line.split_once('=') else { continue };
            let val = val.trim().trim_matches('"').trim_matches('\'').to_string();
            raw.insert(key.trim().to_string(), val);
        }
        for _ in 0..4 {
            let pairs: Vec<(String, String)> = raw.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
            for val in raw.values_mut() {
                if val.contains("${") {
                    for (k, v) in &pairs {
                        *val = val.replace(&format!("${{{k}}}"), v);
                    }
                }
            }
        }
        // keys not defined in the file fall back to the process environment
        // so `${HOME}`/`${USER}` resolve; unknown refs stay literal
        for val in raw.values_mut() {
            if val.contains("${") {
                *val = expand_process_env(val);
            }
        }
    }
    raw
}

/// Replace `${KEY}` with the process-environment value; unknown keys stay literal.
fn expand_process_env(val: &str) -> String {
    let mut out = String::with_capacity(val.len());
    let mut rest = val;
    while let Some(start) = rest.find("${") {
        out.push_str(&rest[..start]);
        rest = &rest[start + 2..];
        let Some(end) = rest.find('}') else {
            out.push_str("${");
            break;
        };
        let key = &rest[..end];
        match std::env::var(key) {
            Ok(v) => out.push_str(&v),
            Err(_) => {
                out.push_str("${");
                out.push_str(key);
                out.push('}');
            }
        }
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    out
}

/// does a USABLE database exist? The schema must be present — a
/// missing file AND the empty file a failed first load can leave behind
/// (`connect`'s `Connection::open` creates it) both mean "no database".
/// opened READ-ONLY so the probe itself never creates a file — the
/// old `Connection::open` would leave an empty `data/faces.db` behind as a
/// side effect of `get_import_info`'s `db_exists` check.
pub fn has_schema(paths: &Paths) -> bool {
    let Ok(con) = Connection::open_with_flags(
        &paths.db,
        OpenFlags::SQLITE_OPEN_READ_ONLY,
    ) else {
        return false;
    };
    con.query_row(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'faces'",
        [],
        |_| Ok(()),
    )
    .is_ok()
}

/// one connection per database path, opened once per process.
/// The guard keeps the pool lock for the caller's scope (the DB surface
/// is serialised — commands are short and the UI is serial anyway), so
/// `connect` callers keep their `let mut con = connect(paths)?;` shape
/// unchanged through Deref/DerefMut. `create_dir_all`, the pragmas and
/// the compatibility gate run on first open only — per-call cost is
/// just the gate's marker query. A database REPLACED on disk (unlink +
/// recreate) while the app runs keeps being served by the old file —
/// the drop-and-recreate maintenance policy implies an app restart.
/// The `data_version` probe stays a SEPARATE connection on
/// purpose: own writes must still move the stamp.
static POOL: Mutex<Option<HashMap<PathBuf, Connection>>> = Mutex::new(None);

pub struct DbConn {
    guard: MutexGuard<'static, Option<HashMap<PathBuf, Connection>>>,
    key: PathBuf,
}

impl Deref for DbConn {
    type Target = Connection;
    fn deref(&self) -> &Connection {
        self.guard
            .as_ref()
            .expect("pool map initialised in connect")
            .get(&self.key)
            .expect("pool entry inserted in connect")
    }
}

impl DerefMut for DbConn {
    fn deref_mut(&mut self) -> &mut Connection {
        self.guard
            .as_mut()
            .expect("pool map initialised in connect")
            .get_mut(&self.key)
            .expect("pool entry inserted in connect")
    }
}

impl std::fmt::Debug for DbConn {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DbConn").field("db", &self.key).finish()
    }
}

/// a poisoned lock (a PANIC while some DB call held it) must not
/// brick every DB command for the process's remaining lifetime: the
/// map is an Option<HashMap> the panicking thread left behind, and the
/// pooled connections in it are still valid (rusqlite errors are Errs,
/// never panics) — recover via into_inner and log. A panic in DB code
/// is a real bug; the app degrades to logging + retrying it, not to a
/// permanently dead database surface.
fn pool_lock() -> Result<MutexGuard<'static, Option<HashMap<PathBuf, Connection>>>> {
    match POOL.lock() {
        Ok(guard) => Ok(guard),
        Err(poisoned) => {
            eprintln!("[db] POOL lock poisoned (a previous DB call panicked) — recovering");
            Ok(poisoned.into_inner())
        }
    }
}

pub fn connect(paths: &Paths) -> Result<DbConn> {
    let mut guard = pool_lock()?;
    let map = guard.get_or_insert_with(HashMap::new);
    if !map.contains_key(&paths.db) {
        if let Some(parent) = paths.db.parent() {
            std::fs::create_dir_all(parent)
                .with_context(|| format!("cannot create {}", parent.display()))?;
        }
        let con = Connection::open(&paths.db)
            .with_context(|| format!("cannot open {}", paths.db.display()))?;
        con.pragma_update(None, "journal_mode", "WAL")?;
        con.pragma_update(None, "foreign_keys", "ON")?;
        // the importer runs in a separate process — don't fail instantly on lock
        // contention; matches python sqlite3's 5s default timeout
        con.pragma_update(None, "busy_timeout", 5000)?;
        // 64 MiB page cache (#453): cache_size is per-connection and NOT
        // persisted in the file — the DDL cannot carry it — and SQLite's
        // 2 MiB default is ~0.03% of a multi-GB faces.db. The pooled
        // connection lives for the process, so the cache stays warm for
        // the whole session (backend-design §3).
        con.pragma_update(None, "cache_size", -64000)?;
        // gate before caching — a broken database is never pooled
        check_schema(&con, &paths.db)?;
        map.insert(paths.db.clone(), con);
    } else {
        // the compatibility gate is one marker query and stays PER CALL:
        // a database corrupted/restored under the running app must keep
        // being refused (workflow.rs schema_version_compatibility_gate)
        let con = map.get(&paths.db).unwrap();
        check_schema(con, &paths.db)?;
    }
    let key = paths.db.clone();
    Ok(DbConn { guard, key })
}

/// Compatibility gate: every connection must see the schema this build
/// expects.
fn check_schema(con: &Connection, db: &Path) -> Result<()> {
    let v: String = con
        .query_row("SELECT version FROM schema_version", [], |r| r.get(0))
        .with_context(|| {
            format!(
                "{} has no schema_version marker — not a WhoT v{SCHEMA_VERSION} database;\n\
                 create it with: sqlite3 {} < database/schema.sql",
                db.display(),
                db.display()
            )
        })?;
    if v != SCHEMA_VERSION {
        let remedy = if v == "1.6" {
            // there is no in-place path to this schema, so the honest
            // remedy is the annotation-preserving recreate (the fix-script
            // step is optional, for its data repair)
            format!(
                "v2.0 has no in-place path. The v1.6 fix script only reaches \
v1.7 (data repair; optional):\n  1. python3 scripts/fix_status_groups.py {}\n\
then preserve the annotations and recreate:\n  \
scripts/annotation_snapshot.py export, then\n  sqlite3 {} \
< database/schema.sql, then\n  scripts/annotation_snapshot.py restore",
                db.display(),
                db.display()
            )
        } else {
            // #430: the remedy must give the COMPLETE recipe — export,
            // recreate, AND restore — so the annotations can come back;
            // naming only export + recreate left the user without the
            // import step (the v1.6 branch above already had it)
            format!(
                "no migrations by policy. Preserve the annotations and recreate:\n\
                 scripts/annotation_snapshot.py export, then\n\
                 sqlite3 {} < database/schema.sql, then\n\
                 scripts/annotation_snapshot.py restore",
                db.display()
            )
        };
        bail!(
            "database schema v{v} does not match this build (v{SCHEMA_VERSION}) — {remedy}"
        );
    }
    Ok(())
}

// ---------------------------------------------------------------- settings

/// the `get_config_info` payload (gui-design §4 rule 52):
/// the startup resolution, reported to the environment dialog's header.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ConfigInfo {
    pub mode: &'static str,
    pub config_path: String,
    pub db_path: String,
    pub env_source: &'static str,
    /// Some when the settings file EXISTS but does not parse
    /// (the exact condition under which `get_settings` falls back to
    /// the defaults): the dialog's header shows it, so a
    /// malformed whotrc.json is never hidden behind the default
    /// values. A missing file (first run) is not an error.
    pub config_error: Option<String>,
}

pub fn config_info(paths: &Paths) -> Result<ConfigInfo> {
    // re-read the file at call time (it is small) so the header
    // reflects the CURRENT state, not just the startup one
    let config_error = match std::fs::read_to_string(&paths.config) {
        Ok(text) => serde_json::from_str::<Settings>(&text).err().map(|e| {
            format!("settings file is malformed ({e}) — the default settings are in effect",)
        }),
        Err(_) => None, // first run: no config file yet
    };
    Ok(ConfigInfo {
        mode: paths.mode,
        config_path: paths.config.display().to_string(),
        db_path: paths.db.display().to_string(),
        env_source: paths.env_source,
        config_error,
    })
}

/// gui-design §4.10 — which face statuses every view shows.
/// Serialized lowercase: "all" | "provisional" | "confirmed" | "rejected"
/// (the UI labels `confirmed` **Accepted**); `accepted` is accepted as an
/// alias so a hand-edited whotrc.json in UI vocabulary still parses.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "lowercase")]
pub enum FaceFilter {
    /// everything — all statuses
    #[default]
    All,
    Provisional,
    #[serde(alias = "accepted")]
    Confirmed,
    Rejected,
}

/// gui-design §4.9 — how the person view groups faces into sections.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "lowercase")]
pub enum ClusterGroup {
    /// one section per description (default) — within-section order
    /// by primary similarity (#544)
    #[default]
    #[serde(alias = "accuracy")] // legacy stored value → Description
    Description,
    /// one section per verdict (New / Accepted / Rejected) — within-
    /// section order by primary similarity (#429, #454)
    Status,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Settings {
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub env: BTreeMap<String, String>,
    /// serde defaults keep env-only whotrc.json files loading — a
    /// missing GUI key means the default.
    #[serde(default = "default_threshold")]
    pub cluster_threshold: f64,
    /// #458 — detector-confidence gate at import/re-import (0..1),
    /// distinct from the match/grouping similarity threshold.
    #[serde(default = "default_det_threshold")]
    pub det_threshold: f64,
    #[serde(default = "default_refcrop_n")]
    pub refcrop_n: i64,
    /// face-status filter for every view; defaults to `all` — every
    /// status. Unknown keys in whotrc.json are ignored.
    #[serde(default)]
    pub face_filter: FaceFilter,
    /// persons-view cluster grouping: Description (default, one
    /// section per distinct description) or Status (one section per
    /// verdict).
    #[serde(default)]
    pub cluster_group: ClusterGroup,
    /// Merge Similar Persons (§4.28): max Damerau-Levenshtein
    /// distance for name clustering. Default 2, clamped to 1..=3 on read;
    /// serde default keeps existing whotrc.json files loading.
    #[serde(default = "default_merge_name_distance")]
    pub merge_name_distance: u32,
    /// Generational-suffix equivalence groups (§4.28), e.g.
    /// [["J","Jr","Junior"],["S","Sr","Senior"]] — stripped before
    /// comparing. Default empty = off.
    #[serde(default)]
    pub merge_suffix_aliases: Vec<Vec<String>>,
  /// gui-design §3 — the program for *Open in system viewer*;
  /// empty/absent = the system default. serde default keeps existing
  /// whotrc.json files loading.
  #[serde(default)]
  pub image_viewer: String,
  /// gui-design §3 — the program for *Open roll path*;
  /// empty/absent = the system default file manager.
  #[serde(default)]
  pub directory_viewer: String,
}

fn default_merge_name_distance() -> u32 {
    2
}

fn default_threshold() -> f64 {
    DEFAULT_THRESHOLD
}

fn default_det_threshold() -> f64 {
    DEFAULT_DET_THRESHOLD
}

fn default_refcrop_n() -> i64 {
    DEFAULT_REFCROP_N
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            env: BTreeMap::new(),
            cluster_threshold: DEFAULT_THRESHOLD,
            det_threshold: DEFAULT_DET_THRESHOLD,
            refcrop_n: DEFAULT_REFCROP_N,
            face_filter: FaceFilter::All,
            cluster_group: ClusterGroup::Description,
            merge_name_distance: default_merge_name_distance(),
            merge_suffix_aliases: Vec::new(),
            image_viewer: String::new(),
            directory_viewer: String::new(),
        }
    }
}

pub fn get_settings(paths: &Paths) -> Result<Settings> {
    match std::fs::read_to_string(&paths.config) {
        Ok(text) => match serde_json::from_str::<Settings>(&text) {
            Ok(mut s) => {
                // hand-edited values may sit outside their ranges —
                // clamp every numeric setting on read, so a bad edit can
                // never silently produce a flag the importer would reject
                // or a gate that matches everything/nothing (#518)
                s.merge_name_distance = s.merge_name_distance.clamp(1, 3);
                s.cluster_threshold = s.cluster_threshold.clamp(0.0, 1.0);
                // #458 — a hand-edited detection gate still clamps to [0,1]
                s.det_threshold = s.det_threshold.clamp(0.0, 1.0);
                s.refcrop_n = s.refcrop_n.max(1);
                Ok(s)
            }
            Err(e) => {
                // a malformed whotrc.json must not vanish
                // silently — log here, the USER-FACING report is the
                // config_error on get_config_info (the Env dialog
                // header, gui-design rule 52); the app keeps working
                // on the defaults
                eprintln!(
                    "warning: could not parse {} ({e}); using default settings",
                    paths.config.display()
                );
                Ok(Settings::default())
            }
        },
        Err(_) => Ok(Settings::default()), // first run: no config file yet
    }
}

pub fn set_settings(paths: &Paths, settings: Settings) -> Result<()> {
    if let Some(parent) = paths.config.parent() {
        std::fs::create_dir_all(parent)?;
    }
    // clamp before writing — the same ranges get_settings enforces on
    // read, so a caller passing out-of-range values (e.g. a hand-built
    // Settings) can never persist a value the importer would refuse
    // or a gate that matches everything/nothing (#518)
    let mut settings = settings;
    settings.cluster_threshold = settings.cluster_threshold.clamp(0.0, 1.0);
    settings.det_threshold = settings.det_threshold.clamp(0.0, 1.0);
    settings.merge_name_distance = settings.merge_name_distance.clamp(1, 3);
    settings.refcrop_n = settings.refcrop_n.max(1);
    // atomic write: temp file in the same directory, then rename — a
    // crash mid-write can no longer truncate whotrc.json and silently
    // fall back to defaults (#518)
    let text = serde_json::to_string_pretty(&settings)?;
    let tmp = paths.config.with_extension("json.tmp");
    std::fs::write(&tmp, text)?;
    std::fs::rename(&tmp, &paths.config)?;
    Ok(())
}

// ---------------------------------------------------------------- snapshot

#[derive(Serialize, Clone, Debug)]
pub struct PersonCounts {
    pub total: i64,
    pub provisional: i64,
    pub confirmed: i64,
    pub rejected: i64,
}

#[derive(Serialize, Clone, Debug)]
pub struct Person {
    pub id: i64,
    pub name: String,
    pub state: String,
    pub note: Option<String>,
    pub primary_face_id: Option<i64>,
    pub primary_pinned: i64,
    /// creation timestamp (UTC) — provenance for the triage view:
    /// persons minted by one import run share it
    pub created_at: String,
    pub groups: Vec<String>,
    pub counts: PersonCounts,
}

#[derive(Serialize, Clone, Debug)]
pub struct Face {
    pub id: i64,
    pub image_id: i64,
    /// NULL never occurs — every writer homes its faces
    /// (§4.13 re-homes removed persons' faces into `RejectedN` cluster
    /// persons, §4.35); the column
    /// stays nullable only for legacy rows
    pub person_id: Option<i64>,
    pub x: i64,
    pub y: i64,
    pub w: i64,
    pub h: i64,
    pub name: String,
    pub seq: i64,
    pub description: Option<String>,
    pub confidence: f64,
    pub link_status: String,
    pub state: String,
    /// display rotation of the face crop (CW, 0/90/180/270)
    /// independent of the full-image rotation
    pub rotation: i64,
    /// display flip of the face crop (none/lr/tb/both) — the cascade
    /// target of the image flip; an independent per-crop flip is deferred
    pub inversion: String,
    pub import_id: Option<i64>,
    pub created_at: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct ImageRow {
    pub id: i64,
    pub primary_path: String,
    pub width: i64,
    pub height: i64,
    pub orientation: Option<String>,
    /// EXIF display rotation, CW (0/90/180/270) — the geometric
    /// key the importer lands harvested angles in
    pub rotation: i64,
    /// display flip (none/lr/tb/both) — lr mirrors left-right, tb
    /// top-bottom, both both; the image flip cascades to every crop
    pub inversion: String,
    pub rtype: Option<String>,
    pub state: String,
    pub first_import_id: Option<i64>,
    pub last_import_id: Option<i64>,
}

#[derive(Serialize, Clone)]
pub struct ImportRow {
    pub id: i64,
    pub path: String,
    pub started_at: String,
}

#[derive(Serialize)]
pub struct Snapshot {
    /// the change stamp read BEFORE the rows below (see
    /// `data_version`): the GUI stores it and skips no-op reloads
    pub version: i64,
    pub persons: Vec<Person>,
    pub faces: Vec<Face>,
    pub images: Vec<ImageRow>,
    pub imports: Vec<ImportRow>,
    pub settings: Settings,
}

/// the change stamp behind the GUI's no-op reload skip: a
/// persistent connection whose `PRAGMA data_version` bumps whenever ANY
/// connection (ours or the importer's) commits a real modification — a
/// zero-row write never bumps it. Fresh connections cannot observe
/// changes at all (every open sees the same baseline), so the probe
/// connections persist, one per database path (the test fixtures each
/// bring their own; the app has exactly one). Full command-connection
/// pooling is the `POOL` map (`connect`).
static PROBE: Mutex<Option<HashMap<PathBuf, Connection>>> = Mutex::new(None);

/// poison recovery like `pool_lock` (see there).
fn probe_lock() -> Result<std::sync::MutexGuard<'static, Option<HashMap<PathBuf, Connection>>>> {
    match PROBE.lock() {
        Ok(guard) => Ok(guard),
        Err(poisoned) => {
            eprintln!(
                "[db] PROBE lock poisoned (a previous data_version call panicked) — recovering"
            );
            Ok(poisoned.into_inner())
        }
    }
}

/// Cheap "has anything changed since?" stamp for the frontend's
/// focus/visibility reloads: equal stamps ⇒ the reload can skip.
/// Read the stamp BEFORE the snapshot data it accompanies — a write
/// landing in between can then only cause a redundant refresh later,
/// never a missed one (see `snapshot`).
pub fn data_version(paths: &Paths) -> Result<i64> {
    let mut guard = probe_lock()?;
    let map = guard.get_or_insert_with(HashMap::new);
    if !map.contains_key(&paths.db) {
        // READ-ONLY: the probe must never MATERIALISE an empty
        // data/faces.db as a side effect — it fires on every GUI
        // focus/visibility event, so a writable open on a fresh
        // install (no database yet) would leave an empty file behind.
        // A missing database reports "cannot open" (the GUI's
        // refreshIfChanged already swallows the error — nothing to
        // sync while the no-DB screen is up).
        let con = Connection::open_with_flags(&paths.db, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .with_context(|| format!("cannot open {}", paths.db.display()))?;
        // the importer may hold the write lock — same patience as `connect`
        con.pragma_update(None, "busy_timeout", 5000)?;
        map.insert(paths.db.clone(), con);
    }
    Ok(map
        .get(&paths.db)
        .expect("just inserted")
        .query_row("PRAGMA data_version", [], |r| r.get(0))?)
}

pub fn snapshot(paths: &Paths) -> Result<Snapshot> {
    // the stamp first, then the data (ordering rule above). The
    // read path is pure: the §4.27 sweep rides the writers that can
    // empty a person (sweep_stale_shells), so a snapshot never writes.
    // All data queries run in ONE read transaction: the importer is a
    // separate process, so a commit landing between two queries would
    // otherwise produce a torn snapshot stamped with the old version
    // (#517; the same single-snapshot rationale as image_batch_bytes).
    let version = data_version(paths)?;
    let mut con = connect(paths)?;
    let tx = con.transaction()?;

    // grouped queries — one pass for all face counts, one for all group paths
    let mut counts: HashMap<i64, PersonCounts> = HashMap::new();
    {
        let mut st = tx.prepare(
            "SELECT person_id, COUNT(*),
                    COALESCE(SUM(link_status = 'provisional'), 0),
                    COALESCE(SUM(link_status = 'confirmed'), 0),
                    COALESCE(SUM(link_status = 'rejected'), 0)
               FROM faces f JOIN persons p ON p.id = f.person_id
              -- #563: no state filter — a deleted person's row retains
              -- the count of faces still linked to it (the faces
              -- themselves stay hidden from every working view)
              WHERE f.person_id IS NOT NULL AND f.state != 'discarded'
              GROUP BY f.person_id",
        )?;
        for row in st.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                PersonCounts {
                    total: r.get(1)?,
                    provisional: r.get(2)?,
                    confirmed: r.get(3)?,
                    rejected: r.get(4)?,
                },
            ))
        })? {
            let (pid, c) = row?;
            counts.insert(pid, c);
        }
    }
    let mut groups: HashMap<i64, Vec<String>> = HashMap::new();
    {
        let mut st =
            tx.prepare("SELECT person_id, path FROM person_groups ORDER BY person_id, path")?;
        for row in st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))? {
            let (pid, path) = row?;
            groups.entry(pid).or_default().push(path);
        }
    }

    let mut persons = Vec::new();
    {
        let mut st = tx.prepare(
            "SELECT p.id, p.name, p.state, p.note, p.primary_face_id, p.primary_pinned,
                    p.created_at
               FROM persons p
              ORDER BY (p.name GLOB 'Unknown*') DESC, p.name COLLATE NOCASE, p.id",
        )?;
        let rows = st.query_map([], |r| {
            Ok(Person {
                id: r.get(0)?,
                name: r.get(1)?,
                state: r.get(2)?,
                note: r.get(3)?,
                primary_face_id: r.get(4)?,
                primary_pinned: r.get(5)?,
                created_at: r.get(6)?,
                groups: Vec::new(),
                counts: PersonCounts { total: 0, provisional: 0, confirmed: 0, rejected: 0 },
            })
        })?;
        for row in rows {
            let mut p = row?;
            p.counts = counts
                .remove(&p.id)
                .unwrap_or(PersonCounts { total: 0, provisional: 0, confirmed: 0, rejected: 0 });
            p.groups = groups.remove(&p.id).unwrap_or_default();
            persons.push(p);
        }
    }

    let faces: Vec<Face> = {
        let mut st = tx.prepare(
            "SELECT id, image_id, person_id, x, y, w, h, name, seq, description,
                    confidence, link_status, state, rotation, inversion,
                    detected_in_import_id, created_at
               FROM faces
              WHERE state != 'discarded'
                AND (person_id IS NULL
                     OR person_id IN (SELECT id FROM v_persons_active))
              ORDER BY id",
        )?;
        st.query_map([], |r| {
            Ok(Face {
                id: r.get(0)?,
                image_id: r.get(1)?,
                person_id: r.get(2)?,
                x: r.get(3)?,
                y: r.get(4)?,
                w: r.get(5)?,
                h: r.get(6)?,
                name: r.get(7)?,
                seq: r.get(8)?,
                description: r.get(9)?,
                confidence: r.get(10)?,
                link_status: r.get(11)?,
                state: r.get(12)?,
                rotation: r.get(13)?,
                inversion: r.get(14)?,
                import_id: r.get(15)?,
                created_at: r.get(16)?,
            })
        })?
        .collect::<std::result::Result<_, _>>()?
    };

    let mut images: Vec<ImageRow> = {
        let mut st = tx.prepare(
            "SELECT id, primary_path, width, height, orientation, rotation, inversion,
                    type, state, first_import_id, last_import_id FROM images ORDER BY id",
        )?;
        st.query_map([], |r| {
            Ok(ImageRow {
                id: r.get(0)?,
                primary_path: r.get(1)?,
                width: r.get(2)?,
                height: r.get(3)?,
                orientation: r.get(4)?,
                rotation: r.get(5)?,
                inversion: r.get(6)?,
                rtype: r.get(7)?,
                state: r.get(8)?,
                first_import_id: r.get(9)?,
                last_import_id: r.get(10)?,
            })
        })?
        .collect::<std::result::Result<_, _>>()?
    };

    for img in &mut images {
        img.primary_path = resolve_image_path(&paths.root, &img.primary_path);
    }

    let imports: Vec<ImportRow> = {
        let mut st = tx.prepare("SELECT id, path, started_at FROM imports ORDER BY id DESC")?;
        st.query_map([], |r| Ok(ImportRow { id: r.get(0)?, path: r.get(1)?, started_at: r.get(2)? }))?
            .collect::<std::result::Result<_, _>>()?
    };

    tx.commit()?;
    let settings = get_settings(paths)?;
    Ok(Snapshot { version, persons, faces, images, imports, settings })
}

// ---------------------------------------------------------------- delta protocol

/// the delta a mutation sends to the GUI instead of a full
/// snapshot: only the tables/rows the mutation touched, plus the new
/// change stamp.
#[derive(Serialize, Clone, Debug)]
pub struct Delta {
    pub version: i64,
    /// the stamp read BEFORE the write (the `v1` of the drift
    /// check). The GUI compares it against the stamp of the state it
    /// has applied (`Snapshot.version`, or the previous delta's
    /// `version` inside a sequential plan): a mismatch means an
    /// external write landed before this command's pre-read and this
    /// delta cannot cover it — full refresh. `drifted` alone only sees
    /// writes landing between the pre-read and the commit, and a
    /// zero-row write never moves the stamp at all, so `base` (not
    /// `version`) is the sound comparison.
    pub base: i64,
    /// an external write moved the stamp by more than 1 between our
    /// pre-read and our commit — the delta may be incomplete and the
    /// frontend must full-refresh instead of applying it.
    pub drifted: bool,
    /// touched person rows (counts + groups included); `None` = none.
    pub persons: Option<Vec<Person>>,
    /// touched face rows; `None` = none.
    pub faces: Option<Vec<Face>>,
    /// touched image rows; `None` = none.
    pub images: Option<Vec<ImageRow>>,
    /// removed person ids (faces are never physically deleted — they are
    /// re-homed, discarded or hidden behind a soft-deleted person).
    pub removed: Vec<i64>,
    /// face ids that left the visible snapshot (a face Delete or a person
    /// soft-delete); the GUI drops these rows.
    // the TS client reads `removedFaces` — every other Delta field
    // is a single word, so only this one needs the explicit wire key
    #[serde(rename = "removedFaces")]
    pub removed_faces: Vec<i64>,
    /// image ids HARD-deleted by the Remove action (#449, gui-design
    /// §4.63) — the images leave the database "as if never imported",
    /// their faces riding the cascade; the GUI drops these rows.
    // the camelCase wire key needs the explicit rename, like removedFaces
    #[serde(rename = "removedImages")]
    pub removed_images: Vec<i64>,
}

/// Person rows (with counts + groups) for the given ids, shaped exactly
/// like `snapshot()` produces — used for a `Delta`'s `persons`.
fn person_rows(con: &Connection, ids: &[i64]) -> Result<Vec<Person>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let list = ids_list(ids);
    let mut counts: HashMap<i64, PersonCounts> = HashMap::new();
    {
        let mut st = con.prepare(&format!(
            "SELECT person_id, COUNT(*),
                    COALESCE(SUM(link_status = 'provisional'), 0),
                    COALESCE(SUM(link_status = 'confirmed'), 0),
                    COALESCE(SUM(f.link_status = 'rejected'), 0)
               FROM faces f JOIN persons p ON p.id = f.person_id
              -- #563: as in snapshot() — deleted persons keep their
              -- linked-face counts; only discarded faces never count
              WHERE f.person_id IS NOT NULL AND f.person_id IN ({list})
                AND f.state != 'discarded'
              GROUP BY f.person_id"
        ))?;
        for row in st.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                PersonCounts { total: r.get(1)?, provisional: r.get(2)?, confirmed: r.get(3)?, rejected: r.get(4)? },
            ))
        })? {
            let (pid, c) = row?; counts.insert(pid, c);
        }
    }
    let mut groups: HashMap<i64, Vec<String>> = HashMap::new();
    {
        let mut st = con.prepare(&format!(
            "SELECT person_id, path FROM person_groups WHERE person_id IN ({list}) ORDER BY person_id, path"
        ))?;
        for row in st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))? {
            let (pid, path) = row?; groups.entry(pid).or_default().push(path);
        }
    }
    let mut out = Vec::new();
    let mut st = con.prepare(&format!(
        "SELECT p.id, p.name, p.state, p.note, p.primary_face_id, p.primary_pinned, p.created_at
           FROM persons p WHERE p.id IN ({list})
           ORDER BY (p.name GLOB 'Unknown*') DESC, p.name COLLATE NOCASE, p.id"
    ))?;
    for row in st.query_map([], |r| {
        Ok(Person {
            id: r.get(0)?, name: r.get(1)?, state: r.get(2)?, note: r.get(3)?,
            primary_face_id: r.get(4)?, primary_pinned: r.get(5)?, created_at: r.get(6)?,
            groups: Vec::new(),
            counts: PersonCounts { total: 0, provisional: 0, confirmed: 0, rejected: 0 },
        })
    })? {
        let mut p = row?;
        p.counts = counts.remove(&p.id).unwrap_or(PersonCounts { total: 0, provisional: 0, confirmed: 0, rejected: 0 });
        p.groups = groups.remove(&p.id).unwrap_or_default();
        out.push(p);
    }
    Ok(out)
}

fn face_rows(con: &Connection, ids: &[i64]) -> Result<Vec<Face>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let list = ids_list(ids);
    let mut st = con.prepare(&format!(
        "SELECT id, image_id, person_id, x, y, w, h, name, seq, description,
                confidence, link_status, state, rotation, inversion,
                detected_in_import_id, created_at
           FROM faces WHERE id IN ({list}) ORDER BY id"
    ))?;
    Ok(st
        .query_map([], |r| {
            Ok(Face {
                id: r.get(0)?, image_id: r.get(1)?, person_id: r.get(2)?, x: r.get(3)?, y: r.get(4)?,
                w: r.get(5)?, h: r.get(6)?, name: r.get(7)?, seq: r.get(8)?, description: r.get(9)?,
                confidence: r.get(10)?, link_status: r.get(11)?, state: r.get(12)?, rotation: r.get(13)?,
                inversion: r.get(14)?, import_id: r.get(15)?, created_at: r.get(16)?,
            })
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?)
}

fn image_rows(con: &Connection, ids: &[i64], root: &std::path::Path) -> Result<Vec<ImageRow>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let list = ids_list(ids);
    let mut st = con.prepare(&format!(
        "SELECT id, primary_path, width, height, orientation, rotation, inversion,
                type, state, first_import_id, last_import_id FROM images WHERE id IN ({list}) ORDER BY id"
    ))?;
    let mut rows = st
        .query_map([], |r| {
            Ok(ImageRow {
                id: r.get(0)?, primary_path: r.get(1)?, width: r.get(2)?, height: r.get(3)?,
                orientation: r.get(4)?, rotation: r.get(5)?, inversion: r.get(6)?,
                rtype: r.get(7)?, state: r.get(8)?,
                first_import_id: r.get(9)?, last_import_id: r.get(10)?,
            })
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    for row in &mut rows {
        row.primary_path = resolve_image_path(root, &row.primary_path);
    }
    Ok(rows)
}

/// build the `Delta` for a mutation that just committed: read the
/// stamp before (`v1`, taken by the caller before the write) and after
/// (`v2`). Drift (`v2 > v1 + 1`) means an external write (importer)
/// interleaved — the delta may be incomplete, so `drifted` is true and
/// the frontend must full-refresh instead of applying it. `v1`
/// also travels as `base` — the frontend compares it against the stamp
/// of the state it has applied, which closes the other window (an
/// external write landing BEFORE the pre-read moves the stamp without
/// tripping the count check; see `Delta::base`).
///
/// `con` is the caller's open connection (the POOL lock is already held
/// by the caller's `DbConn` guard — calling `connect` here would
/// deadlock). The rows are read through it after the write, so they see
/// the committed state.
// the five id-list arguments are each a distinct delta scope;
// folding them into a struct would blur the call sites for no gain
#[allow(clippy::too_many_arguments)]
pub fn delta_after(
    paths: &Paths,
    con: &Connection,
    v1: i64,
    person_ids: &[i64],        // person rows only
    person_face_ids: &[i64],   // person ids → fetch ALL their faces
    face_ids: &[i64],          // additional specific face rows
    image_ids: &[i64],         // image rows
    removed: Vec<i64>,
) -> Result<Delta> {
    let v2 = data_version(paths)?;
    let drifted = v2 > v1 + 1;
    let mut all_face_ids: Vec<i64> = face_ids.to_vec();
    if !person_face_ids.is_empty() {
        let mut st = con.prepare(&format!(
            "SELECT id FROM faces WHERE person_id IN ({})
              AND state != 'discarded' ORDER BY id",
            ids_list(person_face_ids)
        ))?;
        for row in st.query_map([], |r| r.get::<_, i64>(0))? {
            all_face_ids.push(row?);
        }
    }
    all_face_ids.sort_unstable();
    all_face_ids.dedup();
    let persons = if person_ids.is_empty() {
        None
    } else {
        Some(person_rows(con, person_ids)?)
    };
    let faces = if all_face_ids.is_empty() {
        None
    } else {
        Some(face_rows(con, &all_face_ids)?)
    };
    let images = if image_ids.is_empty() {
        None
    } else {
        Some(image_rows(con, image_ids, &paths.root)?)
    };
    Ok(Delta {
        version: v2,
        base: v1,
        drifted,
        persons,
        faces,
        images,
        removed,
        removed_faces: Vec::new(),
        removed_images: Vec::new(),
    })
}

// ---------------------------------------------------------------- images

/// raw image bytes leave over the IPC as `tauri::ipc::Response`
/// (→ ArrayBuffer on the JS side) and render from Blob URLs: no base64
/// (~33% smaller transfers, no giant JS strings).
// deliberate test seams (the next dead-code sweep should not
// re-flag these): production serves blobs exclusively through
// `image_batch_bytes`; these single-row reads are the reference path
// the batch-framing tests (tests/workflow.rs) cross-check the
// frames against.
pub fn face_preview_bytes(paths: &Paths, face_id: i64) -> Result<Option<Vec<u8>>> {
    let con = connect(paths)?;
    Ok(con
        .query_row("SELECT preview FROM faces WHERE id = ?", params![face_id], |r| r.get(0))?)
}

pub fn image_thumb_bytes(paths: &Paths, image_id: i64) -> Result<Option<Vec<u8>>> {
    let con = connect(paths)?;
    Ok(con
        .query_row("SELECT thumbnail FROM images WHERE id = ?", params![image_id], |r| r.get(0))?)
}

/// the byte cap on one batch's blob payload. A `preview` batch
/// (full-image bytes; the frontend coalesces up to 500 ids) must not
/// balloon the response to 50–100 MB and 2–3× in transient copies. A
/// single oversized image is always served alone; the rest of the batch
/// is deferred and the frontend re-requests it (see splitImageBatch in
/// src/api.ts). The wire format is unchanged — truncation is detected by
/// the frontend as "requested ids that carry no frame entry".
pub const IMAGE_BATCH_MAX_BYTES: usize = 32 * 1024 * 1024;

/// one binary batch per kind ("face" = faces.preview, "thumb" =
/// images.thumbnail, "preview" = images.preview), id-ordered; images
/// without a blob are omitted (the callers cache the miss).
///
/// built in two passes so the blob bytes are never held twice:
/// a lengths-only first pass (`length(col)` reads the header, not the
/// blob) resolves the exact frame size and applies the byte cap, then
/// the second pass streams each blob straight into the response buffer
/// (the per-row rusqlite `Vec<u8>` is the only temp copy, dropped as
/// soon as it is appended). Serving stays a strict id-prefix: the
/// frontend re-requests deferred ids and only a SINGLE-id response may
/// cache a genuine miss.
pub fn image_batch_bytes(paths: &Paths, kind: &str, ids: &[i64]) -> Result<Vec<u8>> {
    image_batch_bytes_capped(paths, kind, ids, IMAGE_BATCH_MAX_BYTES)
}

/// the cap-aware implementation; the cap is a parameter so the
/// tests exercise truncation without allocating 32 MiB blobs.
pub fn image_batch_bytes_capped(
    paths: &Paths,
    kind: &str,
    ids: &[i64],
    max_bytes: usize,
) -> Result<Vec<u8>> {
    let (table, col) = match kind {
        "face" => ("faces", "preview"),
        "thumb" => ("images", "thumbnail"),
        "preview" => ("images", "preview"),
        _ => bail!("unknown image kind {kind:?}"),
    };
    let mut sorted: Vec<i64> = ids.to_vec();
    sorted.sort_unstable();
    sorted.dedup();
    let mut con = connect(paths)?;
    // both passes run in ONE transaction — a single read snapshot,
    // so a concurrent importer commit can't land between the length
    // pass and the byte pass and misalign the WHOTIMG frame offsets
    // (the importer is a separate process; the pool mutex only serialises
    // in-process commands)
    let tx = con.transaction()?;
    // pass 1 — lengths only, grouped so a huge selection never outgrows
    // the SQL string budget; a cap hit defers the rest (strict prefix)
    let mut served: Vec<(i64, u32)> = Vec::new();
    let mut total = 0usize;
    'lengths: for chunk in sorted.chunks(500) {
        let list = ids_list(chunk);
        let mut st = tx.prepare(&format!(
            "SELECT id, length({col}) FROM {table} WHERE id IN ({list}) AND {col} IS NOT NULL ORDER BY id"
        ))?;
        let rows: Vec<(i64, i64)> = st
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?;
        for (id, len) in rows {
            let len = len as usize;
            // a single oversized image is served alone, never dropped
            if served.is_empty() && len > max_bytes {
                served.push((id, len as u32));
                total = len;
                break 'lengths;
            }
            if total + len > max_bytes {
                break 'lengths;
            }
            served.push((id, len as u32));
            total += len;
        }
    }
    // exact-size frame: header first, then the blob area the second
    // pass streams into
    let mut out = Vec::with_capacity(12 + served.len() * 16 + total);
    out.extend_from_slice(b"WHOTIMG\x01");
    out.extend_from_slice(&(served.len() as u32).to_le_bytes());
    let mut offset = 0u32;
    for (id, len) in &served {
        out.extend_from_slice(&id.to_le_bytes());
        out.extend_from_slice(&offset.to_le_bytes());
        out.extend_from_slice(&len.to_le_bytes());
        offset += *len;
    }
    // pass 2 — stream the blobs straight into the response buffer
    let served_ids: Vec<i64> = served.iter().map(|(id, _)| *id).collect();
    for chunk in served_ids.chunks(500) {
        let list = ids_list(chunk);
        let mut st = tx.prepare(&format!(
            "SELECT {col} FROM {table} WHERE id IN ({list}) AND {col} IS NOT NULL ORDER BY id"
        ))?;
        for row in st.query_map([], |r| r.get::<_, Vec<u8>>(0))? {
            let blob = row?;
            out.extend_from_slice(&blob);
        }
    }
    // read-only: the commit only ends the snapshot (no writes were made)
    tx.commit()?;
    Ok(out)
}

/// Raw preview bytes (thumbnail fallback) for the full-image context menu:
/// written to a temp file and handed to the system viewer.
pub fn image_preview_bytes(paths: &Paths, image_id: i64) -> Result<Option<Vec<u8>>> {
    let con = connect(paths)?;
    let (preview, thumb): (Option<Vec<u8>>, Option<Vec<u8>>) = con
        .query_row(
            "SELECT preview, thumbnail FROM images WHERE id = ?",
            params![image_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .context("image not found")?;
    Ok(preview.or(thumb))
}

/// the image's recorded locations, ordered for the system
/// viewer: `primary_path` first, then the `image_paths` alias set
/// (deduplicated; aliases in path order for determinism).
pub fn image_open_paths(paths: &Paths, image_id: i64) -> Result<Vec<String>> {
    let con = connect(paths)?;
    let primary: Option<String> = con
        .query_row(
            "SELECT primary_path FROM images WHERE id = ?",
            params![image_id],
            |r| r.get(0),
        )
        .optional()?
        .context("image not found")?;
    let mut st = con
        .prepare("SELECT path FROM image_paths WHERE image_id = ? ORDER BY path")?;
    let mut out: Vec<String> = Vec::new();
    if let Some(p) = primary {
        let abs = resolve_image_path(&paths.root, &p);
        // an empty primary_path records no location, not the root (#443)
        if !abs.is_empty() {
            out.push(abs);
        }
    }
    for row in st
        .query_map(params![image_id], |r| r.get::<_, String>(0))?
        .flatten()
    {
        let row = resolve_image_path(&paths.root, &row);
        if !row.is_empty() && !out.contains(&row) {
            out.push(row);
        }
    }
    Ok(out)
}

/// what `open_image` should open:
/// [`OpenImageTarget::Original`] — the first recorded location that
/// exists on disk (primary first, then the aliases; the alias set is
/// append-only, so a recorded location can be stale); or
/// [`OpenImageTarget::Preview`] — only when NO location is recorded at
/// all (a BLOB-only image; `images.primary_path` is `NOT NULL` today,
/// so this is the defensive reservation). `Err` when ≥ 1 location IS
/// recorded but none exists on disk (moved/deleted, or the volume
/// holding it is unmounted) — the message names the looked-at paths
/// for the caller's error toast: a missing original must never
/// masquerade as one that opened.
#[derive(Debug)]
pub enum OpenImageTarget {
    /// the first recorded location that exists on disk
    Original(String),
    /// no recorded location at all — open the preview blob instead
    Preview,
}

pub fn resolve_open_image_target(paths: &Paths, image_id: i64) -> Result<OpenImageTarget> {
    let recorded = image_open_paths(paths, image_id)?;
    match recorded.iter().find(|p| std::path::Path::new(p).exists()) {
        Some(p) => Ok(OpenImageTarget::Original(p.clone())),
        None if recorded.is_empty() => Ok(OpenImageTarget::Preview),
        None => bail!("original image not found at its recorded paths: {}", recorded.join(", ")),
    }
}

/// the directory containing the image file:
/// the parent of `images.primary_path`. Roll imports may be recursive,
/// so `imports.path` records only the roll root while the image can sit
/// in a subdirectory — the file manager opens where the file actually
/// lives. `None` for an unknown image id.
pub fn image_file_dir(paths: &Paths, image_id: i64) -> Result<Option<String>> {
    let con = connect(paths)?;
    let p: Option<String> = con
        .query_row(
            "SELECT primary_path FROM images WHERE id = ?",
            params![image_id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(p.and_then(|s| {
        let abs = resolve_image_path(&paths.root, &s);
        if abs.is_empty() {
            // no recorded location — nothing to open (#443)
            return None;
        }
        std::path::Path::new(&abs)
            .parent()
            .map(|d| d.to_string_lossy().into_owned())
    }))
}

// ---------------------------------------------------------------- derived state

/// Derived face label: `person.name[-description]-seq` (design §4.7).
pub fn face_name(person_name: &str, description: Option<&str>, seq: i64) -> String {
    match description {
        Some(d) if !d.is_empty() => format!("{person_name}-{d}-{seq}"),
        _ => format!("{person_name}-{seq}"),
    }
}

/// Re-derive `faces.name` for every face of a person (after renames / moves).
/// one UPDATE — the label (§4.7) is pure SQL over the person's name
/// and the face's own description/seq.
fn refresh_person_names(con: &Connection, person_id: i64) -> Result<()> {
    con.execute(
        "UPDATE faces SET name = (
               SELECT p.name FROM persons p WHERE p.id = ?1)
              || CASE WHEN COALESCE(description, '') != ''
                      THEN '-' || description ELSE '' END
              || '-' || seq
          WHERE person_id = ?1",
        params![person_id],
    )?;
    Ok(())
}

/// §4.27 — the stale-shell sweep: zero-**visible**-face `UnknownN`
/// persons are leftovers no other code path revisits (assign/merge
/// deletes the shells it empties itself; reject-moves empty them here),
/// and a `RejectedN` fully **claimed** — every face assigned away — or
/// whose only faces are **discarded** is swept the same way (§4.35 —
/// Delete's reject half re-homes discarded faces onto a bin, so a
/// discarded-only bin is a shell too). Named persons are never swept — an empty
/// named person is a legitimate future assignment target — and the
/// legacy `Rejected` (no number) never matches this GLOB: the split
/// (split_legacy_rejected_person) handles it, not the sweep. The READ
/// path is pure — the
/// sweep rides the writers that can empty a person, so leftovers from
/// external writers are swept at the next write instead of the next
/// snapshot.
/// returns the ids it deleted — the caller's delta must report
/// them in `removed` (the GUI drops rows by id; a swept shell would
/// otherwise linger until the next full refresh).
/// release `faces.provisional_person_id` references BEFORE a
/// person row is deleted: the schema declares the FK with the default
/// NO ACTION, and an emptied `UnknownN` shell is exactly the person its
/// moved-away faces still name as their Revert target. NULL is the
/// schema's legal "no Revert target" value — `revert_faces` treats a
/// vanished provisional as an informed no-op / a fresh `UnknownN`
/// replacement, so the Revert semantics survive the release.
fn release_provisional_refs(con: &Connection, ids: &[i64]) -> Result<()> {
    if ids.is_empty() {
        return Ok(());
    }
    con.execute(
        &format!(
            "UPDATE faces SET provisional_person_id = NULL
              WHERE provisional_person_id IN ({})",
            ids_list(ids)
        ),
        [],
    )?;
    Ok(())
}

fn sweep_stale_shells(con: &Connection) -> Result<Vec<i64>> {
    let ids: Vec<i64> = {
        // the GLOBs are pre-filters — Rejected candidates must
        // pass the CANONICAL matcher, so a non-family name that merely
        // starts with `Rejected<digit>` (a non-digit tail, an
        // out-of-i64-range number) stays an ordinary named person and
        // is never swept.
        // LOWER() for the Rejected pre-filter: the canonical matcher
        // is case-insensitive (like `Unknown*`'s reserved prefix in
        // validate_person_name), so a lowercase `rejected99` shell is
        // family too — the Python sweep mirror's predicate, kept in step
        let mut st = con.prepare(
            "SELECT id, name FROM persons
              WHERE (name GLOB 'Unknown*' OR LOWER(name) GLOB 'rejected[0-9]*')
                AND state != 'deleted' -- §4.27/§4.60 (#562): a soft-deleted
                  -- shell is a deliberate Remove, not an emptying — it
                  -- survives for name-assignment resurrection
                AND NOT EXISTS (SELECT 1 FROM faces f
                                  WHERE f.person_id = persons.id
                                    AND f.state != 'discarded')",
        )?;
        let rows: Vec<(i64, String)> = st
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        rows.into_iter()
            .filter(|(_, name)| {
                let lower = name.to_ascii_lowercase();
                !lower.starts_with("rejected") || is_rejected_cluster_name(name)
            })
            .map(|(id, _)| id)
            .collect()
    };
    if !ids.is_empty() {
        // dependent rows (groups/refcrops) cascade with the FK — the
        // schema declares ON DELETE CASCADE and connections set it ON;
        // faces.provisional_person_id has NO ACTION and must be released
        // first. A discarded-only shell's discarded faces still name it
        // as their owner (person_id, also NO ACTION) — release those
        // too: discarded faces are invisible to every read path, so
        // losing the owner pointer costs nothing.
        release_provisional_refs(con, &ids)?;
        let list = ids_list(&ids);
        con.execute(
            &format!(
                "UPDATE faces SET person_id = NULL
                  WHERE person_id IN ({list}) AND state = 'discarded'"
            ),
            [],
        )?;
        con.execute(&format!("DELETE FROM persons WHERE id IN ({list})"), [])?;
    }
    Ok(ids)
}

/// §4.5 — clear a person's primary when the pointer is stale or ineligible
/// (it names a face that moved away, was discarded or rejected). Split out
/// so a multi-person move can clear EVERY old owner before any target
/// claims a face: `persons.primary_face_id` is UNIQUE, so claiming before
/// releasing is a constraint violation.
fn clear_stale_primary(con: &Connection, person_id: i64) -> Result<()> {
    con.execute(
        "UPDATE persons SET primary_face_id = NULL, primary_pinned = 0
          WHERE id = ? AND primary_face_id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM faces f
                             WHERE f.id = persons.primary_face_id
                               AND f.person_id = ? AND f.state != 'discarded'
                               AND f.link_status != 'rejected')",
        params![person_id, person_id],
    )?;
    Ok(())
}

/// §4.5 — machine primary: highest-confidence non-discarded, non-rejected face;
/// unpin & clear stale/ineligible primaries first (a rejected face must not
/// stay primary ). Mirrors import_roll.assign_missing_primaries.
fn backfill_primary(con: &Connection, person_id: i64) -> Result<()> {
    clear_stale_primary(con, person_id)?;
    con.execute(
        "UPDATE persons SET primary_face_id = (
               SELECT f.id FROM faces f
                WHERE f.person_id = ? AND f.state != 'discarded' AND f.link_status != 'rejected'
                ORDER BY f.confidence DESC, f.id LIMIT 1)
          WHERE id = ? AND primary_face_id IS NULL
            AND EXISTS (SELECT 1 FROM faces f
                        WHERE f.person_id = ? AND f.state != 'discarded'
                          AND f.link_status != 'rejected')",
        params![person_id, person_id, person_id],
    )?;
    Ok(())
}

/// §4.6 — refcrops: one top-N group per distinct (person, description).
/// Pinned rows (`pinned = 1`) are excluded from auto-selection, survive the
/// rebuild, and their seq slots are skipped by that group's auto rows.
/// (schema): the rows are METADATA — the crop and the filename
/// derive at read from the face — and the rebuild is compare-and-skip: a
/// recompute whose rows come out identical (a rename, say) writes nothing.
fn recompute_refcrops(con: &Connection, person_id: i64, n: i64) -> Result<()> {
    // seq slots still occupied by surviving pins, per appearance group
    let mut pinned: HashMap<String, HashSet<i64>> = HashMap::new();
    {
        let mut st = con.prepare(
            "SELECT description, seq FROM person_refcrops WHERE person_id = ? AND pinned = 1",
        )?;
        let rows = st.query_map(params![person_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })?;
        for row in rows {
            let (group, seq) = row?;
            pinned.entry(group).or_default().insert(seq);
        }
    }
    let primary: Option<i64> = con
        .query_row("SELECT primary_face_id FROM persons WHERE id = ?", params![person_id], |r| {
            r.get(0)
        })
        .optional()?
        .flatten();
    let mut st = con.prepare(
        "SELECT face_id, description, has_preview, rn FROM (
             SELECT f.id AS face_id, COALESCE(f.description, '') AS description,
                    f.preview IS NOT NULL AS has_preview,
                    ROW_NUMBER() OVER (PARTITION BY COALESCE(f.description, '')
                                       ORDER BY f.confidence DESC, f.id) AS rn
               FROM faces f
              WHERE f.person_id = ? AND f.link_status = 'confirmed'
                AND f.state != 'discarded'
                AND f.id IS NOT ?
                AND NOT EXISTS (SELECT 1 FROM person_refcrops pr    -- pins survive
                                 WHERE pr.face_id = f.id AND pr.pinned = 1)
          ) WHERE rn <= ? ORDER BY rn",
    )?;
    let rows = st
        .query_map(params![person_id, primary, n], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, bool>(2)?,
                r.get::<_, i64>(3)?,
            ))
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    // rn-order within each group; skip seq slots held by pins of that
    // group; a preview-less face cannot become a refcrop but keeps
    // its rank slot, so the numbering leaves the same gaps
    let mut next: HashMap<String, i64> = HashMap::new();
    let mut want: Vec<(i64, String, i64)> = Vec::new(); // (face_id, group, seq)
    for (face_id, group, has_preview, rn) in rows {
        if !has_preview {
            continue;
        }
        let cursor = next.get(&group).copied().unwrap_or(1);
        let mut seq = rn.max(cursor);
        while pinned.get(&group).is_some_and(|s| s.contains(&seq)) {
            seq += 1;
        }
        next.insert(group.clone(), seq + 1);
        want.push((face_id, group, seq));
    }
    // compare-and-skip — identical output means no write at all
    let mut have: Vec<(i64, String, i64)> = {
        let mut st = con.prepare(
            "SELECT face_id, description, seq FROM person_refcrops
              WHERE person_id = ? AND pinned = 0",
        )?;
        st.query_map(params![person_id], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?))
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?
    };
    have.sort_unstable();
    let mut same = want.clone();
    same.sort_unstable();
    if have == same {
        return Ok(());
    }
    con.execute(
        "DELETE FROM person_refcrops WHERE person_id = ? AND pinned = 0",
        params![person_id],
    )?;
    // Prepare the INSERT once; the loop reuses it for every row
    // (inside the writer tx).
    let mut ins = con.prepare(
        "INSERT OR REPLACE INTO person_refcrops
           (person_id, face_id, description, pinned, seq)
         VALUES (?, ?, ?, 0, ?)",
    )?;
    for (face_id, group, seq) in want {
        ins.execute(params![person_id, face_id, group, seq])?;
    }
    Ok(())
}

fn recompute_person(con: &Connection, person_id: i64, settings: &Settings) -> Result<()> {
    backfill_primary(con, person_id)?;
    recompute_refcrops(con, person_id, settings.refcrop_n)
}

/// The `IN (...)` placeholder for a NON-EMPTY id slice. Callers must guard
/// against an empty slice — an empty one would emit `IN ()`, which is
/// invalid SQL (every current caller guards, this makes the
/// contract explicit). The assert fires in test/debug builds so a future
/// unguarded caller fails loudly and locally, not as a cryptic SQL error
/// deep in the query.
fn ids_list(ids: &[i64]) -> String {
    debug_assert!(!ids.is_empty(), "ids_list: empty slice emits invalid `IN ()` — guard the caller");
    ids.iter().map(|i| i.to_string()).collect::<Vec<_>>().join(",")
}

/// Persons touched by a set of faces + any additional id, deduped.
fn affected_persons(
    con: &Connection,
    face_ids: &[i64],
    extra: Option<i64>,
) -> Result<Vec<i64>> {
    let mut set: HashSet<i64> = HashSet::new();
    if let Some(id) = extra {
        set.insert(id);
    }
    if !face_ids.is_empty() {
        let list = ids_list(face_ids);
        // person_id IS NOT NULL: defensive — since no writer leaves
        // a face unowned (the fix script migrated the historical ones)
        let mut st = con.prepare(&format!(
            "SELECT DISTINCT person_id FROM faces WHERE person_id IS NOT NULL AND id IN ({list})"
        ))?;
        let rows = st.query_map([], |r| r.get::<_, i64>(0))?;
        for row in rows {
            set.insert(row?);
        }
    }
    let mut out: Vec<i64> = set.into_iter().collect();
    out.sort();
    Ok(out)
}

pub fn normalize_description(raw: &str) -> Option<String> {
    let parts: Vec<&str> = raw
        .split('|')
        .map(|p| p.trim())
        .filter(|p| !p.is_empty())
        .collect();
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("|"))
    }
}

fn validate_person_name(name: &str) -> Result<()> {
    let name = name.trim();
    if name.is_empty() {
        bail!("person name must not be empty");
    }
    if name.to_ascii_lowercase().starts_with("unknown") {
        bail!("person names may not start with 'Unknown' (reserved for importer clusters)");
    }
    if name.eq_ignore_ascii_case("Rejected") {
        bail!("the name 'Rejected' is reserved (#165: legacy system person for rejected faces)");
    }
    if is_rejected_cluster_name(name) {
        bail!("the name '{name}' is reserved (#266: RejectedN cluster persons are writer-owned)");
    }
    Ok(())
}

// ------------------------------------------------------ status seats

/// §4.35 — the three system-written status-seat paths. Reserved
/// against user input (validate_group_path); written only by these
/// helpers, the importer and scripts/fix_status_groups.py.
const STATUS_SEATS: [&str; 3] = ["New", "Accepted", "Rejected"];

fn is_status_seat(path: &str) -> bool {
    STATUS_SEATS.contains(&path)
}

/// §4.35/#480 D1 seat derivation: any provisional face ⇒ `New`, else any
/// rejected face ⇒ `Rejected`, else `Accepted` (all confirmed — or none
/// left). The `Rejected` branch only ever fires for a `RejectedN` bin
/// person (ordinary persons hold only provisional/confirmed faces);
/// once its last rejected face is claimed the person re-seats to
/// `Accepted` and becomes an ordinary accepted person (#480 D1).
fn derive_seat(con: &Connection, person_id: i64) -> Result<&'static str> {
    let has_new: bool = con.query_row(
        "SELECT EXISTS(SELECT 1 FROM faces
                 WHERE person_id = ?1 AND link_status = 'provisional')",
        params![person_id],
        |r| r.get(0),
    )?;
    if has_new {
        return Ok("New");
    }
    let has_rejected: bool = con.query_row(
        "SELECT EXISTS(SELECT 1 FROM faces
                 WHERE person_id = ?1 AND link_status = 'rejected')",
        params![person_id],
        |r| r.get(0),
    )?;
    Ok(if has_rejected { "Rejected" } else { "Accepted" })
}

/// §4.35 — writer-owned group invariant: a person left with no
/// `person_groups` row is seated by state. Every writer that can remove
/// a person's rows ends with this (no trigger by design —
/// schema-design §4: the committed state is what the invariant governs).
fn ensure_seat(con: &Connection, person_id: i64) -> Result<()> {
    let n: i64 = con.query_row(
        "SELECT COUNT(*) FROM person_groups WHERE person_id = ?",
        params![person_id],
        |r| r.get(0),
    )?;
    if n == 0 {
        con.execute(
            "INSERT INTO person_groups (person_id, path) VALUES (?1, ?2)",
            params![person_id, derive_seat(con, person_id)?],
        )?;
    }
    Ok(())
}

/// §4.35/#480 D1 — re-evaluate a seat holder's seat after its faces
/// changed (accept/reject/import). No-op unless ALL of the person's rows
/// are status seats: filing replaces the seat (§4.18), and a user-given
/// group is never touched. A `RejectedN` bin person re-derives like any
/// other seat holder (#480 D1): while it still holds rejected faces it
/// stays `Rejected`, and once its last rejected face is claimed it
/// re-seats to `Accepted`.
fn reseat(con: &Connection, person_id: i64) -> Result<()> {
    let exists: bool = con.query_row(
        "SELECT EXISTS(SELECT 1 FROM persons WHERE id = ?)",
        params![person_id],
        |r| r.get(0),
    )?;
    if !exists {
        return Ok(()); // shells deleted by the same tx never get a seat
    }
    let (seats, total): (i64, i64) = con.query_row(
        "SELECT COALESCE(SUM(path IN ('New', 'Accepted', 'Rejected')), 0), COUNT(*)
           FROM person_groups WHERE person_id = ?",
        params![person_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if total == 0 {
        return ensure_seat(con, person_id);
    }
    if seats != total {
        return Ok(()); // filed: real groups win, never touched (§4.35)
    }
    let seat = derive_seat(con, person_id)?;
    // insert-first: the fresh seat lands before the stale one drops
    con.execute(
        "INSERT OR REPLACE INTO person_groups (person_id, path) VALUES (?1, ?2)",
        params![person_id, seat],
    )?;
    con.execute(
        "DELETE FROM person_groups
          WHERE person_id = ?1 AND path != ?2 AND path IN ('New', 'Accepted', 'Rejected')",
        params![person_id, seat],
    )?;
    Ok(())
}

/// the CANONICAL `RejectedN` cluster-person matcher:
/// `Rejected` + all digits (case-insensitive, like the `Unknown*`
/// rule), with the number in i64 range. Every use of the family goes
/// through this function — `validate_person_name` (reserved),
/// `sweep_stale_shells` (family shells only) and
/// `resolve_rejected_clusters` (bin candidates) — so a name that the
/// SQL `GLOB 'Rejected[0-9]*'` pre-filter matches but this does not
/// (a non-digit tail, an out-of-i64-range number) is an ordinary
/// NAMED person everywhere: never reserved, never swept, never a
/// reject bin. The exact name `Rejected` (no number) is the legacy
/// system person, handled separately.
fn is_rejected_cluster_name(name: &str) -> bool {
    name.to_ascii_lowercase()
        .strip_prefix("rejected")
        .and_then(|rest| rest.parse::<i64>().ok())
        .is_some()
}

/// #480 — the name of a KNOWN, named person: not an `UnknownN`
/// placeholder and not a `RejectedN`/legacy `Rejected` bin person.
/// Reject is a decision about a positive identity claim, so it is only
/// offered on the faces of such a person (an `UnknownN` link carries no
/// identity claim and a bin face is already postponed).
fn is_known_person_name(name: &str) -> bool {
    let n = name.trim();
    !n.to_ascii_lowercase().starts_with("unknown")
        && !n.eq_ignore_ascii_case("Rejected")
        && !is_rejected_cluster_name(n)
}

/// #480 — the faces a Reject may claim: those whose current person is a
/// known, named person. Faces on an `UnknownN` or a `RejectedN` bin
/// person are skipped (the GUI hides the ✕ on them; this guard is
/// defence in depth for mixed selections).
fn rejectable_face_ids(tx: &Connection, face_ids: &[i64]) -> Result<Vec<i64>> {
    if face_ids.is_empty() {
        return Ok(Vec::new());
    }
    let list = ids_list(face_ids);
    let mut st = tx.prepare(&format!(
        "SELECT f.id, p.name FROM faces f
          JOIN persons p ON p.id = f.person_id
          WHERE f.id IN ({list})"
    ))?;
    let rows = st
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    Ok(rows
        .into_iter()
        .filter(|(_, name)| is_known_person_name(name))
        .map(|(id, _)| id)
        .collect())
}

/// the next collision-free `RejectedN` number: the max of the
/// existing family numbers + 1 (the importer's `UnknownN` numbering
/// rule — gaps left by swept persons are harmless).
fn next_rejected_number(tx: &Connection) -> Result<i64> {
    let mut st = tx.prepare("SELECT name FROM persons WHERE name GLOB 'Rejected[0-9]*'")?;
    let rows: Vec<String> = st
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let mut max_n = 0i64;
    for n in &rows {
        if let Some(d) = n.to_ascii_lowercase().strip_prefix("rejected")
            && let Ok(v) = d.parse::<i64>()
        {
            max_n = max_n.max(v);
        }
    }
    Ok(max_n + 1)
}

/// a fresh `RejectedN` cluster person: state `created`, seat row
/// `Rejected` (its one derivation — never re-evaluated, §4.35).
fn create_rejected_person(tx: &Connection) -> Result<i64> {
    let n = next_rejected_number(tx)?;
    tx.execute(
        "INSERT INTO persons (name, state, created_at)
         VALUES (?1, 'created', datetime('now'))",
        params![format!("Rejected{n}")],
    )?;
    let id = tx.last_insert_rowid();
    tx.execute(
        "INSERT INTO person_groups (person_id, path) VALUES (?1, 'Rejected')",
        params![id],
    )?;
    Ok(id)
}

/// The next collision-free `UnknownN` number, mirroring the
/// importer rule (max numeric `UnknownN` + 1; non-numeric `Unknown…`
/// names are ignored).
fn next_unknown_number(tx: &Connection) -> Result<i64> {
    let mut st = tx.prepare("SELECT name FROM persons WHERE name GLOB 'Unknown[0-9]*'")?;
    let rows: Vec<String> = st
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let mut max_n = 0i64;
    for n in &rows {
        if let Some(d) = n.strip_prefix("Unknown")
            && let Ok(v) = d.parse::<i64>()
        {
            max_n = max_n.max(v);
        }
    }
    Ok(max_n + 1)
}

/// A fresh `UnknownN` cluster person for Revert when the
/// stored provisional person is gone or soft-deleted. Seeded with the
/// `New` seat, like the importer's clusters (§4.35).
fn create_unknown_person(tx: &Connection) -> Result<i64> {
    let n = next_unknown_number(tx)?;
    tx.execute(
        "INSERT INTO persons (name, state, created_at)
         VALUES (?1, 'created', datetime('now'))",
        params![format!("Unknown{n}")],
    )?;
    let id = tx.last_insert_rowid();
    tx.execute(
        "INSERT INTO person_groups (person_id, path) VALUES (?1, 'New')",
        params![id],
    )?;
    Ok(id)
}

/// resolve each face's `RejectedN` target: single-linkage greedy
/// matching (cosine ≥ threshold — the importer's and the §4.9
/// grouping's same parameter) against the faces of the existing
/// `RejectedN` persons, then against faces resolved earlier in the same
/// batch; a face matching nothing — including one with no embedding
/// (legacy) — starts a fresh `RejectedN`. A non-finite cosine is
/// no match evidence, like the NaN handling. Returns `(face_id,
/// person_id)` in input order.
fn resolve_rejected_clusters(
    tx: &Connection,
    face_ids: &[i64],
    threshold: f64,
) -> Result<Vec<(i64, i64)>> {
    // every existing bin with all of its face vectors, one pass
    let mut bins: BTreeMap<i64, Vec<Vec<f32>>> = BTreeMap::new();
    {
        // the GLOB is a pre-filter — the person name must pass
        // the CANONICAL matcher, so a non-family `Rejected<digit>…`
        // shell (non-digit tail / out-of-i64-range) is never a bin.
        let mut st = tx.prepare(
            "SELECT f.person_id, p.name, e.vector FROM face_embeddings e
              JOIN faces f ON f.id = e.face_id
              JOIN persons p ON p.id = f.person_id
              WHERE e.model = ? AND p.name GLOB 'Rejected[0-9]*'
                AND p.state != 'deleted'",
        )?;
        let rows: Vec<(i64, String, Vec<u8>)> = st
            .query_map(params![MODEL_TAG], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Vec<u8>>(2)?,
                ))
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        for (pid, name, blob) in rows {
            if !is_rejected_cluster_name(&name) {
                continue;
            }
            if blob.len() % 4 != 0 {
                // a corrupt blob cannot match — treat it as no
                // vector, never a panic
                continue;
            }
            let v: Vec<f32> = blob
                .as_chunks::<4>()
                .0
                .iter()
                .map(|c| f32::from_le_bytes(*c))
                .collect();
            bins.entry(pid).or_default().push(v);
        }
    }
    let batch_vecs = l2_vectors(tx, face_ids)?;
    let mut out: Vec<(i64, i64)> = Vec::with_capacity(face_ids.len());
    let mut assigned: Vec<(Vec<f32>, i64)> = Vec::new(); // this batch: (vector, target)
    for (&fid, v) in face_ids.iter().zip(batch_vecs.iter()) {
        let mut target: Option<i64> = None;
        if !v.is_empty() {
            for (pid, vecs) in bins.iter() {
                if vecs.iter().any(|pv| !pv.is_empty() && cosine(v, pv) >= threshold) {
                    target = Some(*pid);
                    break;
                }
            }
            if target.is_none()
                && let Some((_, t)) = assigned
                    .iter()
                    .find(|(pv, _)| !pv.is_empty() && cosine(v, pv) >= threshold)
            {
                target = Some(*t);
            }
        }
        let t = match target {
            Some(t) => t,
            None => create_rejected_person(tx)?,
        };
        assigned.push((v.clone(), t));
        out.push((fid, t));
    }
    Ok(out)
}

/// apply the reject move to the resolved targets:
/// `link_status='rejected'`, set-based seq per `(target,
/// description_key)` (the gap-proof logic, parameterised per
/// person), the §4.7 label from the target's name, and the stale
/// refcrops of the moved faces dropped (rejected faces are
/// refcrop-ineligible, §4.6).
fn apply_reject_moves(tx: &Connection, assignments: &[(i64, i64)]) -> Result<()> {
    if assignments.is_empty() {
        return Ok(());
    }
    let tids: Vec<i64> = assignments.iter().map(|(_, t)| *t).collect();
    let t_list = ids_list(&tids);
    let mut names: HashMap<i64, String> = HashMap::new();
    {
        let mut st = tx.prepare(&format!("SELECT id, name FROM persons WHERE id IN ({t_list})"))?;
        let rows: Vec<(i64, String)> = st
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        for (id, name) in rows {
            names.insert(id, name);
        }
    }
    let fids: Vec<i64> = assignments.iter().map(|(f, _)| *f).collect();
    let f_list = ids_list(&fids);
    let mut by_key: BTreeMap<(i64, String), Vec<i64>> = BTreeMap::new();
    {
        let mut st = tx.prepare(&format!("SELECT id, description_key FROM faces WHERE id IN ({f_list})"))?;
        let rows: Vec<(i64, String)> = st
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        let target_of: HashMap<i64, i64> = assignments.iter().map(|(f, t)| (*f, *t)).collect();
        for (fid, key) in rows {
            by_key.entry((target_of[&fid], key)).or_default().push(fid);
        }
    }
    for ((pid, key), fids) in by_key {
        let fids_list = ids_list(&fids);
        let pname = &names[&pid];
        tx.execute(
            &format!(
                "WITH base AS (
                     SELECT COALESCE(MAX(seq), 0) AS m FROM faces
                       WHERE person_id = {pid} AND description_key = ?1),
                  n AS (
                     SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS rn
                       FROM faces WHERE id IN ({fids_list}))
                 UPDATE faces SET
                   person_id = {pid},
                   link_status = 'rejected',
                   seq = base.m + n.rn,
                   name = ?2 || '-' || CASE WHEN ?1 = '' THEN ''
                                             ELSE ?1 || '-' END
                        || (base.m + n.rn)
                 FROM n, base WHERE faces.id = n.id",
            ),
            params![key, pname],
        )?;
    }
    tx.execute(&format!("DELETE FROM person_refcrops WHERE face_id IN ({f_list})"), [])?;
    Ok(())
}

/// the one-shot idempotent fix that retires the legacy single
/// system person `Rejected`: its faces are split into `RejectedN`
/// clusters by the same resolution (a face not already rejected is
/// force-rejected — that state was an invariant breach already), the
/// person row is deleted, and the caller's reseat pass rewrites the
/// seats. Databases without the person (fresh builds, dev drop-and-
/// recreate) skip it.
/// returns what it changed so the caller's delta covers it — the
/// deleted legacy id rides `removed`, the `RejectedN` targets that
/// received its faces join the affected persons, and the moved faces
/// join the delta's face rows.
struct SplitLegacy {
    /// the deleted `Rejected` id (empty when the person is absent)
    removed: Vec<i64>,
    /// `RejectedN` targets that received the legacy faces
    targets: Vec<i64>,
    /// the legacy faces that were re-homed
    faces: Vec<i64>,
}

fn split_legacy_rejected_person(tx: &Connection, threshold: f64) -> Result<SplitLegacy> {
    // a soft-deleted legacy bin stays hidden — splitting it would
    // resurrect its faces onto bins; only an active legacy person splits
    let legacy: Option<i64> = tx
        .query_row(
            "SELECT id FROM persons WHERE name = 'Rejected' AND state != 'deleted'",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let Some(legacy) = legacy else {
        return Ok(SplitLegacy { removed: Vec::new(), targets: Vec::new(), faces: Vec::new() });
    };
    let mut st = tx.prepare("SELECT id FROM faces WHERE person_id = ?1")?;
    let mut fids: Vec<i64> = st
        .query_map(params![legacy], |r| r.get::<_, i64>(0))?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    fids.sort_unstable();
    let mut targets: Vec<i64> = Vec::new();
    if !fids.is_empty() {
        let assignments = resolve_rejected_clusters(tx, &fids, threshold)?;
        apply_reject_moves(tx, &assignments)?;
        let mut seen = std::collections::HashSet::new();
        for (_, t) in &assignments {
            if seen.insert(*t) {
                targets.push(*t);
            }
        }
        targets.sort_unstable();
    }
    release_provisional_refs(tx, &[legacy])?;
    tx.execute("DELETE FROM person_groups WHERE person_id = ?1", params![legacy])?;
    tx.execute("DELETE FROM person_refcrops WHERE person_id = ?1", params![legacy])?;
    tx.execute("DELETE FROM persons WHERE id = ?1", params![legacy])?;
    Ok(SplitLegacy { removed: vec![legacy], targets, faces: fids })
}

// #480: the writer-owned rename/group guards (`is_system_person`,
// `guard_system_person`) are gone — a `RejectedN` bin person is now
// editable like an `UnknownN` (renamed out of the family via the assign
// route, grouped, noted). Removal is a soft-delete like any other
// person (gui-design 32.13), and
// renaming INTO the family stays reserved in `validate_person_name`.

/// §4.2/§4.35 — the reject move: `link_status='rejected'`
/// plus the re-home onto each face's `RejectedN` cluster person (cluster
/// resolution per the face's embedding, §4.35; seq/name re-derived per
/// §4.7), dropping stale pins at those faces (rejected faces are
/// refcrop-ineligible, §4.6). Faces already home are skipped —
/// re-rejecting is a no-op. Returns (affected, removed, faces): every
/// person touched — the pre-move origins AND the `RejectedN` targets,
/// sorted, so callers only recompute/reseat over that list — plus
/// the ids the legacy split deleted (→ the delta's
/// `removed`) and the faces it moved (→ the delta's face rows).
fn reject_and_rehome(
    tx: &Connection,
    face_ids: &[i64],
    threshold: f64,
) -> Result<(Vec<i64>, Vec<i64>, Vec<i64>)> {
    // retire the legacy single bin first (idempotent no-op when
    // absent)
    let split = split_legacy_rejected_person(tx, threshold)?;
    let mut affected = affected_persons(tx, face_ids, None)?;
    affected.extend(split.targets.iter().copied());
    let mut ids: Vec<i64> = face_ids.to_vec();
    ids.sort_unstable();
    ids.dedup();
    if ids.is_empty() {
        affected.sort_unstable();
        affected.dedup();
        return Ok((affected, split.removed, split.faces));
    }
    let list = ids_list(&ids);
    // faces already home (rejected on a RejectedN) are skipped
    let pending: Vec<i64> = {
        let mut st = tx.prepare(&format!(
            "SELECT id FROM faces WHERE id IN ({list})
              AND state != 'discarded'
              AND NOT (link_status = 'rejected' AND person_id IN
                       (SELECT id FROM persons WHERE name GLOB 'Rejected[0-9]*'))"
        ))?;
        st.query_map([], |r| r.get::<_, i64>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    if !pending.is_empty() {
        let assignments = resolve_rejected_clusters(tx, &pending, threshold)?;
        apply_reject_moves(tx, &assignments)?;
        for (_, t) in &assignments {
            affected.push(*t);
        }
    }
    affected.sort();
    affected.dedup();
    Ok((affected, split.removed, split.faces))
}

/// §4.35 — insert the derived seat of every person whose group rows lie
/// ENTIRELY inside `branch` (they would otherwise hit zero rows when the
/// branch goes away). The seat lands BEFORE the caller drops the branch
/// rows — writer-side invariant, no trigger (schema-design §4). Returns
/// how many seats were written.
fn seat_branch_doomed(tx: &Connection, branch: &str) -> Result<usize> {
    let mut st = tx.prepare(&format!(
        "SELECT DISTINCT person_id FROM person_groups pg
          WHERE {BRANCH_OF}
            AND NOT EXISTS (SELECT 1 FROM person_groups g2
                             WHERE g2.person_id = pg.person_id
                               AND NOT (g2.path = ?1
                                   OR (substr(g2.path, 1, length(?1) + 1) = ?1 || '|')))"
    ))?;
    let pids: Vec<i64> = st
        .query_map(params![branch], |r| r.get::<_, i64>(0))?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    for pid in &pids {
        let seat = derive_seat(tx, *pid)?;
        tx.execute(
            "INSERT OR IGNORE INTO person_groups (person_id, path) VALUES (?1, ?2)",
            params![pid, seat],
        )?;
    }
    Ok(pids.len())
}

// ---------------------------------------------------------------- mutations

/// §4.1 — assign selected faces to a person (accept + name + group).
/// Renames an UnknownN in place when the selection is exactly its faces;
/// otherwise moves faces to an existing or newly created person.
pub fn assign_person(
    paths: &Paths,
    face_ids: &[i64],
    name: &str,
    group_path: &str,
    shell_ids: &[i64],
) -> Result<Delta> {
    validate_person_name(name)?;
    let name = name.trim().to_string();
    let group_path = normalize_group_path(group_path);
    validate_group_path(&group_path)?; // status seats are system-only
    if face_ids.is_empty() {
        bail!("no faces selected");
    }
    // dedupe: a repeated id must not trip the existence check below
    let mut ids: Vec<i64> = face_ids.to_vec();
    ids.sort_unstable();
    ids.dedup();
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let settings = get_settings(paths)?;
    let tx = con.transaction()?;

    let selected: Vec<(i64, Option<i64>, String)> = {
        let list = ids_list(&ids);
        let mut st = tx.prepare(&format!("SELECT id, person_id, link_status FROM faces WHERE id IN ({list})"))?;
        let rows = st
            .query_map(
                [],
                |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, Option<i64>>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                },
            )?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        if rows.len() != ids.len() {
            bail!("some selected faces no longer exist");
        }
        rows
    };
    let mut old_persons: HashSet<i64> = selected.iter().filter_map(|(_, p, _)| *p).collect();

    // (target, owns_group): the group field only applies when we rename an
    // UnknownN in place or create the person — merging into an existing
    // person must not clobber their group path (design §4.1)
    let (target, owns_group): (i64, bool) = match tx
        .query_row("SELECT id FROM persons WHERE name = ?", params![name], |r| r.get(0))
        .optional()?
    {
        Some(id) => {
            // §4.60: an explicit assignment to a soft-deleted
            // person's name resurrects it (a deliberate act, like a claim).
            tx.execute(
                "UPDATE persons SET state = 'created' WHERE id = ? AND state = 'deleted'",
                params![id],
            )?;
            (id, false)
        }
        None => {
            // rename-in-place: the single affected `UnknownN` — or a
            // `RejectedN` bin person renamed OUT of the family (#480, the
            // claim rule then confirms its faces) — keeps its identity.
            let single_renamable = if old_persons.len() == 1 {
                let pid = *old_persons.iter().next().unwrap();
                let pname: String =
                    tx.query_row("SELECT name FROM persons WHERE id = ?", params![pid], |r| r.get(0))?;
                if pname.starts_with("Unknown") || is_rejected_cluster_name(&pname) {
                    tx.execute("UPDATE persons SET name = ? WHERE id = ?", params![name, pid])?;
                    Some(pid)
                } else {
                    None
                }
            } else {
                None
            };
            match single_renamable {
                Some(pid) => {
                    old_persons.remove(&pid);
                    (pid, true)
                }
                None => {
                    tx.execute(
                        "INSERT INTO persons (name, state, created_at) VALUES (?, 'created', datetime('now'))",
                        params![name],
                    )?;
                    (tx.last_insert_rowid(), true)
                }
            }
        }
    };

    // group: one path per person; empty ⇒ the status seat (§4.35 — the
    // invariant forbids zero rows). Filing replaces the seat: the final
    // path lands FIRST and the old rows drop after, so the person is
    // never groupless, not even mid-transaction.
    if owns_group {
        let final_path = if group_path.is_empty() {
            derive_seat(&tx, target)?.to_string()
        } else {
            group_path.clone()
        };
        tx.execute(
            "INSERT OR REPLACE INTO person_groups (person_id, path) VALUES (?1, ?2)",
            params![target, final_path],
        )?;
        tx.execute(
            "DELETE FROM person_groups WHERE person_id = ?1 AND path != ?2",
            params![target, final_path],
        )?;
    }

    // claim rule (§4.35): an assignment ALWAYS confirms what it
    // touches — including rejected faces (the status filter's Rejected
    // view, §4.10), which it un-rejects and moves. Plain accept never
    // un-rejects (§4.3).
    // Set-based per (target, description_key) group: one statement
    // per group instead of a per-face MAX+UPDATE loop. The gap-proof
    // next free number: base = the group's MAX before this batch, each
    // face takes base + its ROW_NUMBER in id order — moving faces out
    // leaves seq gaps and COUNT+1 could collide (design §4.7).
    let sel_list = ids_list(&ids);
    tx.execute(
        &format!("UPDATE faces SET link_status = 'confirmed'
                  WHERE person_id = {target} AND id IN ({sel_list})"),
        [],
    )?;
    let mut by_key: BTreeMap<String, Vec<i64>> = BTreeMap::new();
    {
        // NULL-owned faces join the batch too: `person_id != target`
        // alone would drop NULLs from the SQL
        let mut st = tx.prepare(&format!(
            "SELECT id, description_key FROM faces
              WHERE id IN ({sel_list})
                AND (person_id != {target} OR person_id IS NULL)"
        ))?;
        let rows = st
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        for (fid, key) in rows {
            by_key.entry(key).or_default().push(fid);
        }
    }
    for (key, fids) in by_key {
        let fids_list = ids_list(&fids);
        tx.execute(
            &format!(
                "WITH base AS (
                     SELECT COALESCE(MAX(seq), 0) AS m FROM faces
                       WHERE person_id = {target} AND description_key = ?1),
                  n AS (
                     SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS rn
                       FROM faces WHERE id IN ({fids_list}))
                 UPDATE faces SET
                   person_id = {target},
                   link_status = 'confirmed',
                   seq = base.m + n.rn
                 FROM n, base WHERE faces.id = n.id",
            ),
            params![key],
        )?;
    }

    refresh_person_names(&tx, target)?;
    // §4.1/§4.13 housekeeping: a person left with zero VISIBLE faces
    // by this move is a stale shell — delete it (groups/refcrops with
    // it) so merges don't leave the old person behind in the tree.
    // "Visible" = non-discarded (PersonCounts.total's predicate): the
    // GUI merges from the snapshot, which excludes discarded faces, so
    // a source left with only discarded faces would otherwise survive
    // as a 0-face tree row (#534, re-opened). Its discarded faces are
    // re-homed to the target first, so no face row is orphaned.
    // Candidates are the move's old owners plus the explicit
    // `shell_ids` (§4.28/v34.1: faceless sources that never enter
    // `old_persons`, derived from the selected faces' owners) — one
    // rule, verified in-transaction.
    let mut removed: Vec<i64> = Vec::new();
    {
        let mut candidates: HashSet<i64> = old_persons.clone();
        candidates.extend(shell_ids.iter().copied());
        candidates.remove(&target);
        if !candidates.is_empty() {
            let mut pids: Vec<i64> = candidates.into_iter().collect();
            pids.sort();
            let p_list = ids_list(&pids);
            // §4.35/§4.60: writer-owned persons are never deleted here
            // — the legacy `Rejected` is handled by the split, an
            // emptied `RejectedN` is swept by §4.27, and a soft-deleted
            // row is a deliberate state (restore keeps its groups)
            let excluded: HashSet<i64> = {
                let mut st = tx.prepare(&format!(
                    "SELECT id FROM persons WHERE id IN ({p_list})
                      AND (state = 'deleted' OR name = 'Rejected' OR name GLOB 'Rejected[0-9]*')"
                ))?;
                st.query_map([], |r| r.get::<_, i64>(0))?
                    .collect::<std::result::Result<HashSet<_>, _>>()?
            };
            // still holding a visible (non-discarded) face ⇒ not a shell
            let live: HashSet<i64> = {
                let mut st = tx.prepare(&format!(
                    "SELECT DISTINCT person_id FROM faces
                      WHERE person_id IN ({p_list}) AND state != 'discarded'"
                ))?;
                st.query_map([], |r| r.get::<_, i64>(0))?
                    .collect::<std::result::Result<HashSet<_>, _>>()?
            };
            let shells: Vec<i64> = pids
                .into_iter()
                .filter(|pid| !excluded.contains(pid) && !live.contains(pid))
                .collect();
            if !shells.is_empty() {
                let r_list = ids_list(&shells);
                // the discarded faces follow the merge (they stay
                // discarded; only the ownership changes)
                let rehomed = tx.execute(
                    &format!(
                        "UPDATE faces SET person_id = ?1
                          WHERE person_id IN ({r_list}) AND state = 'discarded'"
                    ),
                    params![target],
                )?;
                release_provisional_refs(&tx, &shells)?;
                // delete dependents explicitly instead of trusting
                // the FK cascade — a connection opened without
                // foreign_keys=ON would otherwise orphan these rows
                tx.execute(&format!("DELETE FROM person_groups WHERE person_id IN ({r_list})"), [])?;
                tx.execute(&format!("DELETE FROM person_refcrops WHERE person_id IN ({r_list})"), [])?;
                tx.execute(&format!("DELETE FROM persons WHERE id IN ({r_list})"), [])?;
                removed.extend(shells);
                if rehomed > 0 {
                    refresh_person_names(&tx, target)?;
                }
            }
        }
    }
    // NOTE: affected must include the *old* owners — after the UPDATEs above the
    // faces point away from them, so querying faces would miss them and they
    // would keep stale primary_face_id pointers (UNIQUE violation).
    let mut affected: Vec<i64> = old_persons.iter().copied().collect();
    if !affected.contains(&target) {
        affected.push(target);
    }
    affected.sort();
    for pid in &affected {
        recompute_person(&tx, *pid, &settings)?;
        reseat(&tx, *pid)?; // §4.35: seat-holders re-derive; filed/system no-op
    }
    // the sweep's deletions ride `removed` too — a `RejectedN`
    // emptied by this move (un-rejecting its faces via the claim rule)
    // is deleted by the sweep, not the inline path, and the GUI must
    // drop the row instead of keeping a stale shell
    let swept = sweep_stale_shells(&tx)?; // §4.27: sweep rides the writers
    removed.extend(swept);
    removed.sort_unstable();
    removed.dedup();
    tx.commit()?;
    // affected = old owners + target; the target's faces are
    // re-named by refresh_person_names (person_face_ids), the moved faces
    // are the selected ids; removed = old owners emptied by the move.
    delta_after(
        paths,
        &con,
        v1,
        &affected,
        &[target],
        &ids,
        &[],
        removed,
    )
}

/// §4.2/§4.3 — set the face verdict. `rejected` RE-HOMES every face of
/// a KNOWN, named person into its `RejectedN` cluster person in the same
/// transaction (cluster resolution per the face's embedding; seq/name
/// re-derived per §4.7, §4.35); faces on an `UnknownN` or a bin person
/// are skipped (#480 — reject is a decision about a positive identity
/// claim). `confirmed` confirms every face in the scope, rejected
/// included (#480 D2): a rejected face sits on its `RejectedN` bin
/// person, and confirming it there makes that person an ordinary accepted
/// person. An assignment is the other exit from `rejected` (the claim).
pub fn set_link_status(paths: &Paths, face_ids: &[i64], status: &str) -> Result<Delta> {
    if !matches!(status, "confirmed" | "rejected") {
        bail!("bad status {status}");
    }
    if face_ids.is_empty() {
        bail!("no faces selected");
    }
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let settings = get_settings(paths)?;
    let tx = con.transaction()?;
    // (affected, removed, faces) — a reject re-homes faces and may
    // retire the legacy `Rejected` bin: its targets join the affected
    // persons, its deleted id and moved faces ride the delta.
    let (affected, mut removed, extra_faces) = if status == "rejected" {
        // §4.2/#480: reject is offered only on the faces of a known,
        // named person — an `UnknownN` link carries no identity claim and
        // a `RejectedN` bin face is already postponed, so those faces are
        // skipped (the GUI hides the ✕ on them; this guard is defence in
        // depth for mixed selections).
        let rejectable = rejectable_face_ids(&tx, face_ids)?;
        reject_and_rehome(&tx, &rejectable, settings.cluster_threshold)?
    } else {
        // §4.3/#480 D2: accept confirms every face in the scope, rejected
        // included — a rejected face sits on its `RejectedN` bin person, and
        // confirming it there makes the bin person an ordinary accepted
        // person (it re-seats by state, §4.35/D1). An assignment is the
        // other exit from `rejected` (the claim rule).
        tx.execute(
            &format!(
                "UPDATE faces SET link_status = 'confirmed'
                  WHERE id IN ({}) AND state != 'discarded'",
                ids_list(face_ids)
            ),
            [],
        )?;
        (affected_persons(&tx, face_ids, None)?, Vec::new(), Vec::new())
    };
    for pid in &affected {
        recompute_person(&tx, *pid, &settings)?;
        reseat(&tx, *pid)?; // §4.35: e.g. `UnknownN` New → Accepted
    }
    // the sweep's deletions ride `removed` — the GUI drops the
    // rows instead of keeping stale shells until the next full refresh
    removed.extend(sweep_stale_shells(&tx)?); // §4.27: sweep rides the writers
    removed.sort_unstable();
    removed.dedup();
    tx.commit()?;
    // affected = face owners (+ `Rejected` on a reject); the faces
    // whose status/person changed are `face_ids` (plus the legacy
    // split's moved faces); names are untouched by accept/reject so no
    // person's full face set needs re-fetching.
    let mut all_faces: Vec<i64> = face_ids.to_vec();
    all_faces.extend(extra_faces);
    delta_after(paths, &con, v1, &affected, &[], &all_faces, &[], removed)
}

/// gui-design §4.58 — Delete: the reject half (re-home onto
/// the face's `RejectedN`, so the §4.35 invariant holds) plus the
/// permanent `state='discarded'` flag. Discarded faces are excluded from
/// every read path and are never un-discarded; re-import consumes their
/// detection instead of resurrecting them.
pub fn discard_faces(paths: &Paths, face_ids: &[i64]) -> Result<Delta> {
    if face_ids.is_empty() {
        bail!("no faces selected");
    }
    let mut ids: Vec<i64> = face_ids.to_vec();
    ids.sort_unstable();
    ids.dedup();
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let settings = get_settings(paths)?;
    let tx = con.transaction()?;
    let present: i64 = tx.query_row(
        &format!("SELECT COUNT(*) FROM faces WHERE id IN ({})", ids_list(&ids)),
        [],
        |r| r.get(0),
    )?;
    if present != ids.len() as i64 {
        bail!("some selected faces no longer exist");
    }
    // the reject half first (idempotent on already-rejected/discarded rows),
    // then the lifecycle flag — one transaction for the whole batch.
    let (affected, mut removed, extra_faces) =
        reject_and_rehome(&tx, &ids, settings.cluster_threshold)?;
    tx.execute(
        &format!(
            "UPDATE faces SET state = 'discarded', link_status = 'rejected'
              WHERE id IN ({})",
            ids_list(&ids)
        ),
        [],
    )?;
    // release stale primaries for every touched person before any claims a
    // face (UNIQUE `persons.primary_face_id`)
    for pid in &affected {
        clear_stale_primary(&tx, *pid)?;
    }
    for pid in &affected {
        recompute_person(&tx, *pid, &settings)?;
        reseat(&tx, *pid)?;
    }
    // (§4.27 rule 27): the sweep rides EVERY writer that can empty a
    // person — discarding a shell's last face leaves an UnknownN/RejectedN
    // behind otherwise, swept only by the next assign/reject write
    removed.extend(sweep_stale_shells(&tx)?);
    removed.sort_unstable();
    removed.dedup();
    tx.commit()?;
    let mut delta = delta_after(paths, &con, v1, &affected, &[], &extra_faces, &[], removed)?;
    // the discarded rows leave the visible snapshot; the GUI drops them
    delta.removed_faces = ids;
    Ok(delta)
}

/// One row of the Revert selection: face id, current `person_id`,
/// `link_status`, `provisional_person_id` and `description_key`.
type RevertRow = (i64, Option<i64>, String, Option<i64>, String);

/// §4.59 (#495) — the revert result: the usual `Delta` flattened
/// beside the counts the frontend reports. `restored` counts the
/// faces actually moved or re-stated onto their provisional person;
/// `unrestorable` counts the faces skipped for want of an import-time
/// link (NULL `provisional_person_id` — the restore prerequisite).
/// A NULL is no longer a silent no-op: the frontend raises an error
/// dialog for it. A provisional person that vanished or is
/// soft-deleted still mints a fresh `UnknownN` (restorable).
#[derive(Serialize, Clone, Debug)]
pub struct RevertResult {
    #[serde(flatten)]
    pub delta: Delta,
    /// faces moved or re-stated onto their provisional person
    pub restored: i64,
    /// faces skipped: no import-time provisional link in the db
    pub unrestorable: i64,
}

/// gui-design §4.59 — Revert: restore
/// `person_id = provisional_person_id` and `link_status = 'provisional'`.
/// Single-level; `provisional_person_id` is never rewritten.
pub fn revert_faces(paths: &Paths, face_ids: &[i64]) -> Result<RevertResult> {
    if face_ids.is_empty() {
        bail!("no faces selected");
    }
    let mut ids: Vec<i64> = face_ids.to_vec();
    ids.sort_unstable();
    ids.dedup();
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let settings = get_settings(paths)?;
    let tx = con.transaction()?;
    let selected: Vec<RevertRow> = {
        let mut st = tx.prepare(&format!(
            "SELECT id, person_id, link_status, provisional_person_id, description_key
               FROM faces WHERE id IN ({}) AND state != 'discarded'",
            ids_list(&ids)
        ))?;
        st.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, Option<i64>>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Option<i64>>(3)?,
                r.get::<_, String>(4)?,
            ))
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?
    };
    if selected.len() != ids.len() {
        bail!("some selected faces no longer exist");
    }
    let mut affected: HashSet<i64> = HashSet::new();
    let mut targets: HashSet<i64> = HashSet::new();
    let mut changed: Vec<i64> = Vec::new();
    // same-person status-only reversions
    let mut restatus: Vec<i64> = Vec::new();
    // faces that must move, grouped by (target, description_key)
    let mut moves: BTreeMap<(i64, String), Vec<i64>> = BTreeMap::new();
    // one fresh UnknownN per vanished/deleted provisional person
    let mut replacements: HashMap<i64, i64> = HashMap::new();
    let mut unrestorable: i64 = 0;
    for (fid, cur, status, prov, key) in selected {
        let Some(prov) = prov else {
            unrestorable += 1; // no import-time link — unrestorable (#495)
            continue;
        };
        let pstate: Option<String> = tx
            .query_row("SELECT state FROM persons WHERE id = ?", params![prov], |r| r.get(0))
            .optional()?;
        let target = match pstate {
            Some(st) if st != "deleted" => prov,
            _ => {
                if let Some(t) = replacements.get(&prov) {
                    *t
                } else {
                    let t = create_unknown_person(&tx)?;
                    replacements.insert(prov, t);
                    t
                }
            }
        };
        if cur == Some(target) && status == "provisional" {
            continue; // already there — no-op
        }
        if let Some(c) = cur {
            affected.insert(c);
        }
        affected.insert(target);
        targets.insert(target);
        changed.push(fid);
        if cur == Some(target) {
            restatus.push(fid);
        } else {
            moves.entry((target, key)).or_default().push(fid);
        }
    }
    if !changed.is_empty() {
        // §4.7 seq: gap-proof base + ROW_NUMBER, like assign_person
        for ((target, key), fids) in &moves {
            tx.execute(
                &format!(
                    "WITH base AS (
                         SELECT COALESCE(MAX(seq), 0) AS m FROM faces
                           WHERE person_id = {target} AND description_key = ?1),
                      n AS (
                         SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS rn
                           FROM faces WHERE id IN ({}))
                     UPDATE faces SET
                       person_id = {target},
                       link_status = 'provisional',
                       seq = base.m + n.rn
                     FROM n, base WHERE faces.id = n.id",
                    ids_list(fids)
                ),
                params![key],
            )?;
            refresh_person_names(&tx, *target)?;
        }
        if !restatus.is_empty() {
            tx.execute(
                &format!(
                    "UPDATE faces SET link_status = 'provisional'
                      WHERE id IN ({})",
                    ids_list(&restatus)
                ),
                [],
            )?;
        }
        let affected_list: Vec<i64> = affected.iter().copied().collect();
        // release stale primaries for every touched person before any
        // claims a face (UNIQUE `persons.primary_face_id`)
        for pid in &affected_list {
            clear_stale_primary(&tx, *pid)?;
        }
        for pid in &affected_list {
            recompute_person(&tx, *pid, &settings)?;
            reseat(&tx, *pid)?;
        }
    }
    // (§4.27 rule 27): the sweep rides EVERY writer that can empty a
    // person — a revert moving a shell's last face away leaves the
    // UnknownN/RejectedN behind otherwise. Idempotent and cheap; runs
    // even on an all-no-op revert (the sweep catches pre- leftovers).
    let swept = sweep_stale_shells(&tx)?;
    tx.commit()?;
    let affected_vec: Vec<i64> = affected.into_iter().collect();
    let targets_vec: Vec<i64> = targets.into_iter().collect();
    let delta = delta_after(
        paths,
        &con,
        v1,
        &affected_vec,
        &targets_vec,
        &changed,
        &[],
        swept,
    )?;
    Ok(RevertResult {
        restored: changed.len() as i64,
        unrestorable,
        delta,
    })
}

// ------------------------------------------------------------ rematch (§4.62)

/// One target's share of a rematch, for the info toast (§4.62).
#[derive(Serialize, Clone, Debug)]
pub struct RematchTarget {
    pub person_id: i64,
    pub name: String,
    pub count: i64,
}

/// The `rematch_faces` result: the usual `Delta` flattened beside the
/// §4.62 counts the toast reports.
#[derive(Serialize, Clone, Debug)]
pub struct RematchResult {
    #[serde(flatten)]
    pub delta: Delta,
    /// eligible faces in the scope (status/owner), embedding or not
    pub considered: i64,
    /// faces that scored at or above `cluster_threshold` and moved
    pub matched: i64,
    /// per target person, highest count first then name
    pub by_person: Vec<RematchTarget>,
}

/// gui-design §4.62 — rematch eligible provisional faces onto the
/// confirmed corpus of named persons. The unit is the face: each face is
/// scored independently, so one `UnknownN` cluster may split across
/// several known persons.
///
/// Eligible faces (#446, rejected since gui-design 32.13) are provisional
/// or rejected, not discarded and owned by an
/// **active** person — `UnknownN`, named **or `RejectedN`** — and (for a move) carry a
/// usable embedding. The corpus may have grown since the roll was
/// imported, so a face already sitting on a named person is exactly the
/// case worth re-judging. Ineligible faces in a mixed scope are skipped
/// — a missing or corrupt vector is still "considered" but scores
/// nothing. A face whose best match is the person AND appearance group it
/// already has is a **no-op** (#446, the §4.47 rule): it is considered,
/// never counted as matched, and its `seq`/description are untouched — no
/// churn on a face that is already where it belongs. A match on a
/// *different* group of the same person is a real move (the face takes
/// that group's description). Moved faces keep `link_status='provisional'`
/// (a proposal, not a verdict), taking the §4.7 gap-proof `seq` in that
/// description group on the target; unmatched faces stay put. The sweep
/// (§4.27) only ever reclaims `UnknownN`/`RejectedN` shells, so a named
/// person emptied of its provisional faces is never swept — it keeps its
/// confirmed faces and re-derives its seat. Never compares `Unknown`
/// against `Unknown`, never creates a person and never clusters.
pub fn rematch_faces(paths: &Paths, face_ids: &[i64]) -> Result<RematchResult> {
    if face_ids.is_empty() {
        bail!("no faces selected");
    }
    let mut ids: Vec<i64> = face_ids.to_vec();
    ids.sort_unstable();
    ids.dedup();
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let settings = get_settings(paths)?;
    let threshold = settings.cluster_threshold;
    let tx = con.transaction()?;

    // Eligible sources (#446, rejected since gui-design 32.13):
    // provisional OR rejected, not discarded, owner an ACTIVE person —
    // `UnknownN`, named or `RejectedN`. A matched rejected face moves
    // as a provisional proposal (un-rejected); an unmatched one stays
    // rejected on its bin. The owner's canonical `description_key`
    // rides along so the scorer can recognise a no-op (best match =
    // the face's own person AND group). Missing ids are simply not
    // eligible — a stale scope is skipped like any other ineligible
    // face, never an error.
    let sources: Vec<(i64, i64, String)> = {
        let list = ids_list(&ids);
        let mut st = tx.prepare(&format!(
            "SELECT f.id, f.person_id, COALESCE(f.description_key, '')
               FROM faces f JOIN persons p ON p.id = f.person_id
              WHERE f.id IN ({list})
                AND f.link_status IN ('provisional', 'rejected')
                AND f.state != 'discarded'
                AND p.state != 'deleted'
              ORDER BY f.id"
        ))?;
        st.query_map([], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?))
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?
    };
    let considered = sources.len() as i64;

    // Corpus: confirmed, not-discarded faces of active named persons
    // (`Unknown…` excluded), keyed per (person, appearance group) — the
    // winning group's description is inherited by the moved face (#441,
    // §4.12). #456 — each group contributes only its **top
    // `refcrop_n` faces by detection confidence** (the importer's
    // gate — poorly defined faces never teach). The canonical
    // `description_key` (the writer-maintained
    // `COALESCE(description,'')` group key) is read and written back so
    // rematch stays aligned with `assign_seq`/`set_face_description`
    // even if a legacy row ever diverges (#442). The reject-bin family
    // is never a target; its faces are normally not confirmed, but the
    // canonical name guard also keeps the legacy `Rejected` person and
    // any stray confirmed row out.
    let corpus: Vec<(i64, String, String, Vec<f32>)> = {
        let rows: Vec<(i64, String, String, i64)> = {
            // #456 — the top-N gate: ROW_NUMBER over each
            // (person, description) group by detection confidence
            // (DESC), ties on id — the same ranking as
            // `recompute_refcrops` and the §4.9 reference sets
            let mut st = tx.prepare(
                "SELECT person_id, name, description_key, id FROM (
                     SELECT f.person_id AS person_id, p.name AS name,
                            COALESCE(f.description_key, '') AS description_key,
                            f.id AS id,
                            ROW_NUMBER() OVER (PARTITION BY f.person_id,
                                                        COALESCE(f.description_key, '')
                                               ORDER BY f.confidence DESC, f.id) AS rn
                       FROM faces f JOIN persons p ON p.id = f.person_id
                      WHERE f.link_status = 'confirmed'
                        AND f.state != 'discarded'
                        AND p.state != 'deleted'
                        AND p.name NOT LIKE 'Unknown%'
                   ) WHERE rn <= ?1 ORDER BY id",
            )?;
            st.query_map(params![settings.refcrop_n], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                ))
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?
        };
        let rows: Vec<(i64, String, String, i64)> = rows
            .into_iter()
            .filter(|(_, name, _, _)| name != "Rejected" && !is_rejected_cluster_name(name))
            .collect();
        let fids: Vec<i64> = rows.iter().map(|(_, _, _, fid)| *fid).collect();
        let vectors = if fids.is_empty() { Vec::new() } else { l2_vectors(&tx, &fids)? };
        rows.into_iter()
            .zip(vectors)
            .filter(|(_, v)| !v.is_empty())
            .map(|((pid, name, desc, _), v)| (pid, name, desc, v))
            .collect()
    };

    // Score each eligible face against the corpus. The corpus is
    // id-ordered and the comparison is strict-greater, so the lowest-id
    // confirmed face wins an exact tie. (The Python importer iterates
    // its corpus group-first, so an exact tie can pick a different group
    // there; the difference is immaterial because the tie means the
    // similarity evidence is identical, #442.) A non-finite cosine is no
    // match evidence, like every other similarity path.
    let source_fids: Vec<i64> = sources.iter().map(|(fid, _, _)| *fid).collect();
    let source_vectors =
        if source_fids.is_empty() { Vec::new() } else { l2_vectors(&tx, &source_fids)? };
    let mut by_target: BTreeMap<(i64, String), Vec<i64>> = BTreeMap::new();
    let mut target_names: HashMap<i64, String> = HashMap::new();
    let mut target_counts: HashMap<i64, i64> = HashMap::new();
    let mut old_owners: HashSet<i64> = HashSet::new();
    let mut matched = 0i64;
    for ((fid, owner, cur_key), vector) in sources.iter().zip(source_vectors) {
        if vector.is_empty() {
            continue; // considered, not matched — no usable embedding
        }
        let mut best_sim = -1.0f64;
        // the winner carries its appearance group's description: the
        // moved face inherits it (#441, §4.12)
        let mut best: Option<(i64, &str, &str)> = None;
        for (pid, name, cdesc, cvec) in &corpus {
            let sim = cosine(&vector, cvec);
            if !sim.is_finite() {
                continue;
            }
            if sim > best_sim {
                best_sim = sim;
                best = Some((*pid, name.as_str(), cdesc.as_str()));
            }
        }
        let Some((pid, name, wdesc)) = best else { continue };
        if best_sim < threshold {
            continue;
        }
        // #446 — the §4.47 no-op: the face already sits on the winning
        // person AND the winning appearance group, so it is already where
        // it belongs. Considered, never counted as matched, and its
        // `seq`/description are untouched (the UPDATE would otherwise
        // re-number it off MAX(seq) — churn on a face nothing moves).
        // A match on a DIFFERENT group of the same person IS a real move:
        // the face takes that group's description.
        if pid == *owner && wdesc == cur_key.as_str() {
            continue;
        }
        by_target.entry((pid, wdesc.to_string())).or_default().push(*fid);
        target_names.entry(pid).or_insert_with(|| name.to_string());
        *target_counts.entry(pid).or_insert(0) += 1;
        old_owners.insert(*owner);
        matched += 1;
    }

    // Move set-based per (target, winning description_key), keeping the
    // provisional status (a proposal) and taking the winning group's
    // description (#441, §4.12 — only provisional or rejected faces
    // are eligible, so an accepted face's description is never
    // overwritten; a moved rejected face is un-rejected by this);
    // §4.7 gap-proof base + ROW_NUMBER, like assign_person/revert.
    for ((target, key), fids) in &by_target {
        tx.execute(
            &format!(
                "WITH base AS (
                     SELECT COALESCE(MAX(seq), 0) AS m FROM faces
                       WHERE person_id = {target} AND description_key = ?1),
                  n AS (
                     SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS rn
                       FROM faces WHERE id IN ({}))
                 UPDATE faces SET
                   person_id = {target},
                   link_status = 'provisional',
                   description = NULLIF(?1, ''),
                   description_key = ?1,
                   seq = base.m + n.rn
                 FROM n, base WHERE faces.id = n.id",
                ids_list(fids)
            ),
            params![key],
        )?;
        refresh_person_names(&tx, *target)?;
    }

    let mut targets: Vec<i64> = by_target.keys().map(|(pid, _)| *pid).collect();
    targets.sort_unstable();
    targets.dedup();
    let mut affected: Vec<i64> = old_owners.into_iter().collect();
    affected.extend(targets.iter().copied());
    affected.sort_unstable();
    affected.dedup();
    // release stale primaries before any recompute claims a face
    // (UNIQUE `persons.primary_face_id`)
    for pid in &affected {
        clear_stale_primary(&tx, *pid)?;
    }
    for pid in &affected {
        recompute_person(&tx, *pid, &settings)?;
        reseat(&tx, *pid)?; // §4.35: a source seat re-derives; a target no-op
    }
    // (§4.27): an UnknownN emptied by the move is a stale shell.
    let mut removed = sweep_stale_shells(&tx)?;
    removed.sort_unstable();
    removed.dedup();
    tx.commit()?;

    let mut moved: Vec<i64> = by_target.values().flatten().copied().collect();
    moved.sort_unstable();
    moved.dedup();
    let mut by_person: Vec<RematchTarget> = target_counts
        .into_iter()
        .map(|(pid, count)| RematchTarget {
            person_id: pid,
            name: target_names.remove(&pid).unwrap_or_default(),
            count,
        })
        .collect();
    by_person.sort_by(|a, b| {
        b.count
            .cmp(&a.count)
            .then_with(|| a.name.cmp(&b.name))
            .then_with(|| a.person_id.cmp(&b.person_id))
    });
    let delta = delta_after(paths, &con, v1, &affected, &targets, &moved, &[], removed)?;
    Ok(RematchResult { delta, considered, matched, by_person })
}

/// image display rotation, set-based: the images UPDATE and the faces
/// cascade are ONE statement each for the whole id set, and a missing
/// image rolls the whole batch back (matched rows < ids ⇒ bail before
/// the commit). `d` is normalised to 0..359 in Rust; both columns are
/// non-negative, so `(x + d) % 360` in SQL keeps the 0..359 range
/// exactly. Returns the delta's face ids read INSIDE the
/// transaction: the faces UPDATE is image-scoped, so a face
/// added between a pre-tx read and the commit would be rotated but
/// missing from the delta — the in-tx read cannot drift from what the
/// UPDATE touched.
fn rotate_images_tx(
    tx: &Connection,
    image_ids: &[i64],
    delta: i64,
) -> Result<Vec<i64>> {
    let d = delta.rem_euclid(360);
    let list = ids_list(image_ids);
    let n = tx.execute(
        &format!("UPDATE images SET rotation = (rotation + {d}) % 360 WHERE id IN ({list})"),
        [],
    )?;
    if n != image_ids.len() {
        bail!("image not found");
    }
    tx.execute(
        &format!(
            "UPDATE faces SET rotation = ((rotation + {d}) % 360 + 360) % 360
               WHERE image_id IN ({list})"
        ),
        [],
    )?;
    let face_ids: Vec<i64> = {
        let mut st =
            tx.prepare(&format!("SELECT id FROM faces WHERE image_id IN ({list}) ORDER BY id"))?;
        st.query_map([], |r| r.get::<_, i64>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    Ok(face_ids)
}

pub fn rotate_image(paths: &Paths, image_id: i64, delta: i64) -> Result<Delta> {
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let tx = con.transaction()?;
    // the single-image rotation is the batch with one id —
    // same set-based shape (one statement per table), same
    // not-found refusal
    let face_ids = rotate_images_tx(&tx, &[image_id], delta)?;
    tx.commit()?;
    // the image row and every face on it change rotation; no
    // person rows are affected.
    delta_after(paths, &con, v1, &[], &[], &face_ids, &[image_id], Vec::new())
}

/// batch display rotation: N images in ONE transaction behind one
/// IPC call (the GUI rotates a whole thumbnail scope at once) — same
/// per-image semantics as `rotate_image`, incl. the crop cascade. A
/// repeated id rotates once; a missing image rolls the whole batch
/// back.
pub fn rotate_images(paths: &Paths, image_ids: &[i64], delta: i64) -> Result<Delta> {
    let mut ids: Vec<i64> = image_ids.to_vec();
    ids.sort_unstable();
    ids.dedup();
    if ids.is_empty() {
        bail!("no images selected");
    }
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let tx = con.transaction()?;
    let face_ids = rotate_images_tx(&tx, &ids, delta)?;
    tx.commit()?;
    // the image rows and every face on them change rotation; no
    // person rows are affected.
    delta_after(paths, &con, v1, &[], &[], &face_ids, &ids, Vec::new())
}

/// face-crop display rotation (server state): the per-crop
/// correction — independent of the full-image rotation in the CONVERSE
/// direction only (rotating the image cascades to its crops, this never
/// touches the image); same ±90 quarter-turn contract as `rotate_image`.
pub fn rotate_face(paths: &Paths, face_id: i64, delta: i64) -> Result<Delta> {
    let d = delta.rem_euclid(360);
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    // the read+write must be ONE transaction. The old bare
    // query_row + execute left a lost-update window: a concurrent importer
    // write landing between the read and the update was silently
    // overwritten (the `rotation` column is the geometric key the importer
    // lands harvested angles in). A deferred tx that reads then writes
    // fails with SQLITE_BUSY on a stale snapshot instead of overwriting it
    // the same guarantee `rotate_image` / `rotate_image_tx` already had.
    let tx = con.transaction()?;
    let cur: i64 = tx
        .query_row("SELECT rotation FROM faces WHERE id = ?", params![face_id], |r| r.get(0))
        .context("face not found")?;
    let next = (cur + d) % 360;
    tx.execute("UPDATE faces SET rotation = ? WHERE id = ?", params![next, face_id])?;
    tx.commit()?;
    // only this face's crop rotation changes.
    delta_after(paths, &con, v1, &[], &[], &[face_id], &[], Vec::new())
}

/// image display flip, set-based: the images UPDATE and the faces
/// cascade are ONE statement each for the whole id set, and a missing
/// image rolls the whole batch back (matched rows < ids ⇒ bail before
/// the commit). `axis` is "lr" or "tb"; the lr/tb bit toggle is a CASE
/// (none↔lr and tb↔both for lr; none↔tb and lr↔both for tb), so
/// toggling L-R then B-T yields `both` — there is no separate `both`
/// action. `axis` is a fixed command parameter, never free text, so the
/// CASE branches come from a match, not interpolated input. Returns the
/// delta's face ids read INSIDE the transaction (the faces UPDATE is
/// image-scoped, so a face added between a pre-tx read and the commit
/// would be flipped but missing from the delta).
fn flip_images_tx(tx: &Connection, image_ids: &[i64], axis: &str) -> Result<Vec<i64>> {
    let case = match axis {
        "lr" => "CASE inversion WHEN 'none' THEN 'lr' WHEN 'lr' THEN 'none' WHEN 'tb' THEN 'both' WHEN 'both' THEN 'tb' END",
        "tb" => "CASE inversion WHEN 'none' THEN 'tb' WHEN 'tb' THEN 'none' WHEN 'lr' THEN 'both' WHEN 'both' THEN 'lr' END",
        _ => bail!("invalid flip axis"),
    };
    let list = ids_list(image_ids);
    let n = tx.execute(
        &format!("UPDATE images SET inversion = {case} WHERE id IN ({list})"),
        [],
    )?;
    if n != image_ids.len() {
        bail!("image not found");
    }
    tx.execute(
        &format!("UPDATE faces SET inversion = {case} WHERE image_id IN ({list})"),
        [],
    )?;
    let face_ids: Vec<i64> = {
        let mut st =
            tx.prepare(&format!("SELECT id FROM faces WHERE image_id IN ({list}) ORDER BY id"))?;
        st.query_map([], |r| r.get::<_, i64>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    Ok(face_ids)
}

pub fn flip_image(paths: &Paths, image_id: i64, axis: &str) -> Result<Delta> {
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let tx = con.transaction()?;
    // the single-image flip is the batch with one id — same set-based
    // shape (one statement per table), same not-found refusal
    let face_ids = flip_images_tx(&tx, &[image_id], axis)?;
    tx.commit()?;
    // the image row and every face on it change inversion; no
    // person rows are affected.
    delta_after(paths, &con, v1, &[], &[], &face_ids, &[image_id], Vec::new())
}

/// batch display flip: N images in ONE transaction behind one IPC call
/// (the GUI flips a whole thumbnail scope at once) — same per-image
/// semantics as `flip_image`, incl. the crop cascade. A repeated id
/// flips once; a missing image rolls the whole batch back.
pub fn flip_images(paths: &Paths, image_ids: &[i64], axis: &str) -> Result<Delta> {
    let mut ids: Vec<i64> = image_ids.to_vec();
    ids.sort_unstable();
    ids.dedup();
    if ids.is_empty() {
        bail!("no images selected");
    }
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let tx = con.transaction()?;
    let face_ids = flip_images_tx(&tx, &ids, axis)?;
    tx.commit()?;
    // the image rows and every face on them change inversion; no
    // person rows are affected.
    delta_after(paths, &con, v1, &[], &[], &face_ids, &ids, Vec::new())
}

/// The per-face core of `set_face_description` inside the caller's
/// transaction: records the normalised description, re-assigns seq within
/// the NEW (person, description) group and re-derives the label. Returns
/// the owning person when the face actually moved groups (the caller
/// re-derives their state once per person, not per face).
fn set_face_description_tx(
    tx: &Connection,
    face_id: i64,
    desc: &Option<String>,
) -> Result<Option<i64>> {
    let (person_id, old_desc): (Option<i64>, Option<String>) = tx.query_row(
        "SELECT person_id, description FROM faces WHERE id = ?",
        params![face_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if desc == &old_desc {
        return Ok(None);
    }
    let Some(person_id) = person_id else {
        // unowned face (removed person, §4.13): just record the tags
        // (description_key mirrors description )
        tx.execute(
            "UPDATE faces SET description = ?, description_key = ? WHERE id = ?",
            params![desc, desc.clone().unwrap_or_default(), face_id],
        )?;
        return Ok(None);
    };
    // next free seq of the new group, counting the OTHER faces only (§4.7)
    // keyed on description_key so the composite index serves it
    let key = desc.clone().unwrap_or_default();
    let seq: i64 = tx.query_row(
        "SELECT COALESCE(MAX(seq), 0) + 1 FROM faces
          WHERE person_id = ? AND id != ? AND description_key = ?",
        params![person_id, face_id, key],
        |r| r.get(0),
    )?;
    tx.execute(
        "UPDATE faces SET description = ?, description_key = ?, seq = ? WHERE id = ?",
        params![desc, key, seq, face_id],
    )?;
    let person_name: String =
        tx.query_row("SELECT name FROM persons WHERE id = ?", params![person_id], |r| r.get(0))?;
    tx.execute(
        "UPDATE faces SET name = ? WHERE id = ?",
        params![face_name(&person_name, desc.as_deref(), seq), face_id],
    )?;
    Ok(Some(person_id))
}

/// §4.4 — set face description (normalised): re-assign seq within the NEW
/// (person, description) group, re-derive the label, and rebuild the
/// person's refcrops — the face has changed appearance group (§4.6).
pub fn set_face_description(paths: &Paths, face_id: i64, raw: &str) -> Result<Delta> {
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let settings = get_settings(paths)?;
    let tx = con.transaction()?;
    let owner = set_face_description_tx(&tx, face_id, &normalize_description(raw))?;
    if let Some(person_id) = owner {
        recompute_person(&tx, person_id, &settings)?;
    }
    tx.commit()?;
    // this face's description/seq/label changed; its owner's
    // primary may have been re-derived by recompute_person.
    let person_ids: Vec<i64> = owner.into_iter().collect();
    delta_after(paths, &con, v1, &person_ids, &[], &[face_id], &[], Vec::new())
}

/// batch description write behind one IPC call: one transaction,
/// faces processed in CALL ORDER (each takes the next seq of the shared
/// new group exactly as the sequential single calls did), and each
/// owner's derived state recomputed once at the end instead of per face.
pub fn set_face_descriptions(paths: &Paths, face_ids: &[i64], raw: &str) -> Result<Delta> {
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let settings = get_settings(paths)?;
    let tx = con.transaction()?;
    let desc = normalize_description(raw);
    let mut touched: Vec<i64> = Vec::new();
    // O(1) membership: the HashSet keeps dedup O(1) per face over the
    // whole batch (a large --all description write touches many)
    let mut touched_set: HashSet<i64> = HashSet::new();
    for face_id in face_ids {
        if let Some(pid) = set_face_description_tx(&tx, *face_id, &desc)?
            && touched_set.insert(pid) {
                touched.push(pid);
            }
    }
    for pid in &touched {
        recompute_person(&tx, *pid, &settings)?;
    }
    tx.commit()?;
    // the described faces changed; each touched owner's primary may
    // have been re-derived (names are untouched — no refresh_person_names).
    delta_after(paths, &con, v1, &touched, &[], face_ids, &[], Vec::new())
}

/// §4.5 — user-pinned primary face.
pub fn set_primary_face(paths: &Paths, person_id: i64, face_id: i64) -> Result<Delta> {
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let settings = get_settings(paths)?;
    let tx = con.transaction()?;
    let ok: bool = tx.query_row(
        "SELECT 1 FROM faces WHERE id = ? AND person_id = ?
          AND state != 'discarded' AND link_status != 'rejected'",
        params![face_id, person_id],
        |r| r.get(0),
    )
    .optional()?
    .unwrap_or(false);
    if !ok {
        bail!("face does not belong to this person or is not eligible");
    }
    tx.execute(
        "UPDATE persons SET primary_face_id = ?, primary_pinned = 1 WHERE id = ?",
        params![face_id, person_id],
    )?;
    recompute_person(&tx, person_id, &settings)?;
    tx.commit()?;
    // only the person row (primary pointer) changed.
    delta_after(paths, &con, v1, &[person_id], &[], &[], &[], Vec::new())
}

pub fn set_person_name(paths: &Paths, person_id: i64, name: &str) -> Result<Delta> {
    validate_person_name(name)?;
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let tx = con.transaction()?;
    let exists: bool = tx
        .query_row(
            "SELECT 1 FROM persons WHERE name = ? AND id != ?",
            params![name.trim(), person_id],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(false);
    if exists {
        bail!("a person named {name} already exists");
    }
    let old_name: String =
        tx.query_row("SELECT name FROM persons WHERE id = ?", params![person_id], |r| r.get(0))?;
    if old_name == "Rejected" || is_rejected_cluster_name(&old_name) {
        // §4.35: writer-owned persons are never renamed
        // (validate_person_name reserves the target name as well — this
        // guards the source)
        bail!("'{old_name}' is writer-owned (the RejectedN cluster family, #266) and cannot be renamed");
    }
    tx.execute("UPDATE persons SET name = ? WHERE id = ?", params![name.trim(), person_id])?;
    // A rename keeps the person's rows exactly as they are (status
    // seat or real path)
    refresh_person_names(&tx, person_id)?;
    // + refcrop filenames/crops derive at read from the face,
    // so a rename needs no rebuild — the recompute below is a no-op
    // (compare-and-skip) and stays for symmetry with assign_person
    recompute_person(&tx, person_id, &get_settings(paths)?)?;
    tx.commit()?;
    // the person row changed and ALL its faces were re-named by
    // refresh_person_names (person_face_ids).
    delta_after(paths, &con, v1, &[person_id], &[person_id], &[], &[], Vec::new())
}

/// normalise a group path on the write side: trim each segment and
/// drop empty ones; the empty result means ungrouped (no person_groups row).
/// Without this, 'a | b' and 'a||b' would render as distinct, partly-empty
/// tree branches depending on where they were typed.
fn normalize_group_path(path: &str) -> String {
    path.split('|')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("|")
}

pub fn set_person_group(paths: &Paths, person_id: i64, path: &str) -> Result<Delta> {
    let path = normalize_group_path(path);
    validate_group_path(&path)?; // status seats are system-only
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let tx = con.transaction()?;
    // #480: a `RejectedN` bin person is groupable like any other seat
    // holder (parity with `UnknownN`) — the writer-owned guard is gone.
    // §4.35: the final row (given path, or the derived seat for empty
    // input) lands BEFORE the old rows drop — never zero rows.
    let final_path = if path.is_empty() {
        derive_seat(&tx, person_id)?.to_string()
    } else {
        path
    };
    tx.execute(
        "INSERT OR REPLACE INTO person_groups (person_id, path) VALUES (?1, ?2)",
        params![person_id, final_path],
    )?;
    tx.execute(
        "DELETE FROM person_groups WHERE person_id = ?1 AND path != ?2",
        params![person_id, final_path],
    )?;
    tx.commit()?;
    // only the person row (groups) changed.
    delta_after(paths, &con, v1, &[person_id], &[], &[], &[], Vec::new())
}

/// §4.16 — group paths are normalised and six segments
/// are RESERVED: `Ungrouped`, `Unknown`, the three status seats `New`,
/// `Accepted`,
/// `Rejected` (§4.35: system-written — no typed path, dialog or drop may
/// produce them; their branches carry no menu and accept no drops) and
/// `Deleted` (the derived §4.60 seat, which is not a group path).
fn validate_group_path(path: &str) -> Result<()> {
    // (§4.35/§4.60): `Deleted` is a reserved segment too — the
    // derived seat is not a group path, so no person_group row may
    // spell it.
    const RESERVED: [&str; 6] =
        ["Ungrouped", "New", "Accepted", "Rejected", "Unknown", "Deleted"];
    // case-insensitive (#519): a lowercase 'new'/'rejected' would look
    // like a status seat in the tree but never be recognised as one by
    // the case-sensitive seat logic — parity with validate_person_name
    if let Some(seg) = path.split('|').find(|s| RESERVED.iter().any(|r| s.eq_ignore_ascii_case(r))) {
        bail!("'{seg}' is a reserved group name (#165: status seats and retired segments)");
    }
    Ok(())
}

/// Path-or-subtree match on segment boundaries: `path = ?` or
/// `path LIKE ?|…%` without LIKE's wildcard pitfalls (segments may contain
/// `%`/`_`). Character-based, so multi-byte segments are safe.
const BRANCH_OF: &str = "(path = ?1 OR (substr(path, 1, length(?1) + 1) = ?1 || '|'))";

/// §4.16 — rename/move a group branch: rewrite the path prefix of
/// every person whose group path is inside the branch (the branch itself
/// or any sub-branch). `new_path` empty ⇒ the whole subtree drops to
/// Ungrouped (rows deleted). A branch cannot be moved inside itself.
/// Membership only — faces, names, statuses, primaries untouched.
/// (§4.16): a clash with an existing branch is a MERGE, never an
/// error — a person in both the source (branch or sub-branch) and the
/// destination path would duplicate their `(person_id, path)` key under
/// the rewrite; the clashing source rows are dropped (the person keeps
/// the single destination row), the rest rewrite, and the source branch
/// is absorbed by the destination (gone once emptied).
pub fn rename_group(paths: &Paths, old_path: &str, new_path: &str) -> Result<Delta> {
    let old = normalize_group_path(old_path);
    let new = normalize_group_path(new_path);
    if old.is_empty() {
        bail!("no group to rename");
    }
    if is_status_seat(&old) {
        bail!("status branches are system furniture (#165, §4.35) — rename is refused");
    }
    validate_group_path(&new)?;
    if new == old || new.starts_with(&format!("{old}|")) {
        bail!("a branch cannot be moved inside itself");
    }
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    // every person in the branch has their group path rewritten.
    let affected: Vec<i64> = {
        let mut st = con.prepare(&format!(
            "SELECT DISTINCT person_id FROM person_groups WHERE {BRANCH_OF}"
        ))?;
        st.query_map(params![old], |r| r.get(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    let tx = con.transaction()?;
    // The emptiness check runs BEFORE the rewrite: an all-clashing
    // branch loses every row in the merge and rewrites none — still a
    // successful rename, never “no persons in that group”.
    let before: i64 = tx.query_row(
        &format!("SELECT COUNT(*) FROM person_groups WHERE {BRANCH_OF}"),
        params![old],
        |r| r.get(0),
    )?;
    if before == 0 {
        bail!("no persons in that group");
    }
    if new.is_empty() {
        // §4.35: every person doomed by this rewrite gets its derived seat
        // BEFORE the branch rows drop (never zero rows, no trigger)
        seat_branch_doomed(&tx, &old)?;
        tx.execute(
            &format!("DELETE FROM person_groups WHERE {BRANCH_OF}"),
            params![old],
        )?;
    } else {
        // drop the clashing source rows first — the person keeps the
        // single destination row — then rewrite the rest (the destination
        // rows are never in the old branch: `new` is neither `old` nor
        // inside/outside a prefix of it, so the EXISTS is stable while the
        // DELETE runs)
        tx.execute(
            &format!(
                "DELETE FROM person_groups
                 WHERE {BRANCH_OF}
                   AND EXISTS (
                     SELECT 1 FROM person_groups k
                     WHERE k.person_id = person_groups.person_id
                       AND k.path = CASE
                         WHEN person_groups.path = ?1 THEN ?2
                         ELSE ?2 || substr(person_groups.path, length(?1) + 1) END
                   )"
            ),
            params![old, new],
        )?;
        tx.execute(
            &format!(
                "UPDATE person_groups SET path = ?2 || substr(path, length(?1) + 1)
                  WHERE {BRANCH_OF}"
            ),
            params![old, new],
        )?;
    }
    tx.commit()?;
    // the persons in the branch have new group paths (person rows).
    delta_after(paths, &con, v1, &affected, &[], &[], &[], Vec::new())
}

/// §4.16 — delete a group branch: the `person_groups` rows of
/// the whole subtree go away; persons left without any row fall to their
/// status seat (§4.35 — seated before the rows drop). Structure below
/// the branch is not preserved — re-group via move/rename. Faces, names,
/// statuses untouched. Status branches are system furniture and cannot
/// be deleted.
pub fn delete_group(paths: &Paths, path: &str) -> Result<Delta> {
    let path = normalize_group_path(path);
    if path.is_empty() {
        bail!("no group to delete");
    }
    if is_status_seat(&path) {
        bail!("status branches are system furniture (#165, §4.35) — delete is refused");
    }
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    // every person in the branch has their group path rewritten/dropped.
    let affected: Vec<i64> = {
        let mut st = con.prepare(&format!(
            "SELECT DISTINCT person_id FROM person_groups WHERE {BRANCH_OF}"
        ))?;
        st.query_map(params![path], |r| r.get(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    let tx = con.transaction()?;
    seat_branch_doomed(&tx, &path)?; // §4.35
    let n = tx.execute(
        &format!("DELETE FROM person_groups WHERE {BRANCH_OF}"),
        params![path],
    )?;
    if n == 0 {
        bail!("no persons in that group");
    }
    tx.commit()?;
    // the persons in the branch have new group paths (person rows).
    delta_after(paths, &con, v1, &affected, &[], &[], &[], Vec::new())
}

/// §4.16 — move persons to a (possibly new) group: each
/// person's group path is replaced with the target; empty ⇒ the person
/// falls to their status seat (§4.35). Works for any persons, wherever
/// they live (rows in the status branches included — writer-owned
/// persons are refused, §4.35). Faces, names, statuses, primaries untouched.
pub fn move_persons_to_group(paths: &Paths, person_ids: &[i64], group: &str) -> Result<Delta> {
    let ids: HashSet<i64> = person_ids.iter().copied().collect();
    if ids.is_empty() {
        bail!("no persons selected");
    }
    let id_list: Vec<i64> = ids.iter().copied().collect();
    let path = normalize_group_path(group);
    validate_group_path(&path)?;
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let tx = con.transaction()?;
    // the per-pid existence check is one IN-cluster fetch. #480
    // parity (#490): a `RejectedN` bin person is groupable like any
    // other seat holder — the writer-owned guard is gone (the family
    // stays unremovable and unrenamable by name; grouping is
    // neither). This function and move_persons_between_groups now
    // share that rule.
    let list = ids_list(&id_list);
    let present: Vec<(i64, String)> = {
        let mut st = tx.prepare(&format!("SELECT id, name FROM persons WHERE id IN ({list})"))?;
        st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    if present.is_empty() {
        bail!("none of the selected persons exist any more");
    }
    // the common case (a real target path) is TWO set-based
    // statements for the whole selection; insert-first: the final row
    // lands before the old rows drop — §4.35
    if !path.is_empty() {
        tx.execute(
            &format!(
                "INSERT OR REPLACE INTO person_groups (person_id, path)
                   SELECT id, ?1 FROM persons WHERE id IN ({list})"
            ),
            params![path],
        )?;
        tx.execute(
            &format!(
                "DELETE FROM person_groups WHERE person_id IN ({list}) AND path != ?1"
            ),
            params![path],
        )?;
    } else {
        // to the status seat: derive it per person (a per-pid CASE in SQL
        // would have to be spelled twice per person — the loop stays)
        for (pid, _) in &present {
            let final_path = derive_seat(&tx, *pid)?.to_string();
            tx.execute(
                "INSERT OR REPLACE INTO person_groups (person_id, path) VALUES (?1, ?2)",
                params![pid, final_path],
            )?;
            tx.execute(
                "DELETE FROM person_groups WHERE person_id = ?1 AND path != ?2",
                params![pid, final_path],
            )?;
        }
    }
    tx.commit()?;
    // the moved persons have new group paths (person rows).
    delta_after(paths, &con, v1, &id_list, &[], &[], &[], Vec::new())
}

/// §4.16 (,) — tree D&D move for the §9 multi-row world:
/// **one membership re-homes**. Dropping a person row from placement
/// `from` onto branch `to` removes the `from` row (when the person has
/// it — every placement is one stored row) and files the person into
/// `to`; any other membership is kept, so a multi-group person stays
/// multi-group (`INSERT OR IGNORE` dedupes the PK when `to` is already
/// present). **Filing drops the person's status seat** (§4.35/§4.18:
/// filing replaces the seat). A person dragged from a branch they are
/// not in (another member of the dragged selection) is simply filed into
/// `to`. `to = ""` removes only the dragged membership — when it was
/// the last, the person falls to their status seat (§4.35). `from = to`
/// is a no-op: the person is
/// already rendered under the target.
pub fn move_persons_between_groups(
    paths: &Paths,
    person_ids: &[i64],
    from_group: &str,
    to_group: &str,
) -> Result<Delta> {
    let ids: HashSet<i64> = person_ids.iter().copied().collect();
    if ids.is_empty() {
        bail!("no persons selected");
    }
    let id_list: Vec<i64> = ids.iter().copied().collect();
    let from = normalize_group_path(from_group);
    let to = normalize_group_path(to_group);
    if !to.is_empty() {
        validate_group_path(&to)?;
    }
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let tx = con.transaction()?;
    // the per-pid existence COUNT is one IN-cluster fetch.
    // #480: a `RejectedN` bin person is groupable like any other seat
    // holder (parity with `UnknownN`) — the writer-owned guard is gone
    // (the GUI tree gates these bulk routes per §4.35; this function
    // also serves the detail-pane and Edit-dialog group editors, which
    // #480 makes editable for bin persons).
    let list = ids_list(&id_list);
    let moved: i64 = tx.query_row(
        &format!("SELECT COUNT(*) FROM persons WHERE id IN ({list})"),
        [],
        |r| r.get(0),
    )?;
    if moved == 0 {
        bail!("none of the selected persons exist any more");
    }
    // set-based — one statement per shape over the whole
    // selection
    if from != to {
        tx.execute(
            &format!(
                "DELETE FROM person_groups WHERE person_id IN ({list}) AND path = ?1"
            ),
            params![from],
        )?;
    }
    if !to.is_empty() {
        // insert-first: the target row lands before the seat drops
        tx.execute(
            &format!(
                "INSERT OR IGNORE INTO person_groups (person_id, path)
                   SELECT id, ?1 FROM persons WHERE id IN ({list})"
            ),
            params![to],
        )?;
        // §4.35/§4.18: filing replaces the seat — an add-group onto a
        // seated person drops the seat (insert happened above first)
        tx.execute(
            &format!(
                "DELETE FROM person_groups
                   WHERE person_id IN ({list})
                     AND path IN ('New', 'Accepted', 'Rejected')"
            ),
            [],
        )?;
    } else {
        // §4.35: last membership removed ⇒ the derived seat — ensure_seat
        // for the whole selection at once (insert only where the person
        // has no row left; the seat is derived per person by the same
        // CASE as derive_seat — #480 D1: provisional ⇒ New, else
        // rejected ⇒ Rejected, else Accepted)
        tx.execute(
            &format!(
                "INSERT OR IGNORE INTO person_groups (person_id, path)
                   SELECT p.id, CASE
                     WHEN EXISTS(SELECT 1 FROM faces f
                                  WHERE f.person_id = p.id
                                    AND f.link_status = 'provisional')
                       THEN 'New'
                     WHEN EXISTS(SELECT 1 FROM faces f
                                  WHERE f.person_id = p.id
                                    AND f.link_status = 'rejected')
                       THEN 'Rejected'
                     ELSE 'Accepted'
                   END
                     FROM persons p WHERE p.id IN ({list})
                       AND NOT EXISTS (SELECT 1 FROM person_groups g
                                        WHERE g.person_id = p.id)"
            ),
            [],
        )?;
    }
    tx.commit()?;
    // the moved persons have new group paths (person rows).
    delta_after(paths, &con, v1, &id_list, &[], &[], &[], Vec::new())
}

pub fn set_person_note(paths: &Paths, person_id: i64, note: &str) -> Result<Delta> {
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let con = connect(paths)?;
    con.execute(
        "UPDATE persons SET note = ? WHERE id = ?",
        params![if note.trim().is_empty() { None } else { Some(note.trim()) }, person_id],
    )?;
    // only the person row (note) changed.
    delta_after(paths, &con, v1, &[person_id], &[], &[], &[], Vec::new())
}

/// gui-design §4.13/§4.60 — remove unwanted persons SOFTLY:
/// each row becomes `persons.state='deleted'`; its faces stay linked (not
/// re-homed, rejected or discarded) and its `person_groups`/`person_refcrops`
/// rows survive for an undelete. The snapshot hides the person's faces and
/// the tree lists the person under the derived `Deleted` seat. A
/// `RejectedN` bin is removable like any other person (gui-design 32.13):
/// its rejected faces stay linked and hidden, and reject clustering
/// never homes a face onto a soft-deleted bin. One transaction for
/// the whole batch. Undelete is `restore_persons` (§4.60/#563).
pub fn remove_persons(paths: &Paths, person_ids: &[i64]) -> Result<Delta> {
    let ids: HashSet<i64> = person_ids.iter().copied().collect();
    if ids.is_empty() {
        bail!("no persons selected");
    }
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let tx = con.transaction()?;
    let id_list: Vec<i64> = ids.iter().copied().collect();
    let p_list = ids_list(&id_list);
    let present: Vec<(i64, String)> = {
        let mut st = tx.prepare(&format!("SELECT id, name FROM persons WHERE id IN ({p_list})"))?;
        st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    if present.is_empty() {
        bail!("none of the selected persons exist any more");
    }
    // the faces that leave the visible snapshot with their owner
    let hidden_faces: Vec<i64> = {
        let mut st = tx.prepare(&format!(
            "SELECT id FROM faces WHERE person_id IN ({p_list}) AND state != 'discarded'"
        ))?;
        st.query_map([], |r| r.get::<_, i64>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    tx.execute(
        &format!("UPDATE persons SET state = 'deleted' WHERE id IN ({p_list})"),
        [],
    )?;
    tx.commit()?;
    // the person rows ride the delta (state changed; #563: counts
    // retain the linked faces); the hidden faces are dropped
    // client-side via removed_faces.
    let mut delta = delta_after(paths, &con, v1, &id_list, &[], &[], &[], Vec::new())?;
    delta.removed_faces = hidden_faces;
    Ok(delta)
}

/// #494 (gui-design §4.60) — hard delete of zombies: purge the
/// `state='deleted'` person rows. Only deleted persons are eligible;
/// a selection naming none is refused. The faces they hid become
/// **discarded residue** (#549): `state='discarded'` with
/// `person_id`/`provisional_person_id` released before the delete
/// (both NO ACTION FKs) — the §4.27/#542 discarded-residue pattern
/// (historical `name`/`seq` labels kept invisibly), so the purge
/// leaves no unowned visible faces behind. The visible faces it
/// discards leave the GUI via `removed_faces`; the already-discarded
/// ones are invisible either way. The `person_groups`/
/// `person_refcrops` dependents go explicitly, mirroring the other
/// delete paths — the script's `--purge-deleted` (`scripts-design`
/// §11, #493) is the same transaction off-line.
pub fn hard_delete_persons(paths: &Paths, person_ids: &[i64]) -> Result<Delta> {
    let ids: HashSet<i64> = person_ids.iter().copied().collect();
    if ids.is_empty() {
        bail!("no persons selected");
    }
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let tx = con.transaction()?;
    let id_list: Vec<i64> = ids.into_iter().collect();
    let p_list = ids_list(&id_list);
    let zombies: Vec<i64> = {
        let mut st = tx.prepare(&format!(
            "SELECT id FROM persons WHERE id IN ({p_list}) AND state = 'deleted' ORDER BY id"
        ))?;
        st.query_map([], |r| r.get::<_, i64>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    if zombies.is_empty() {
        bail!("none of the selected persons are deleted");
    }
    let z_list = ids_list(&zombies);
    // the faces the purge discards (#549): the visible ones leave the
    // client via removed_faces; already-discarded ones stay invisible
    let discarded_faces: Vec<i64> = {
        let mut st = tx.prepare(&format!(
            "SELECT id FROM faces WHERE person_id IN ({z_list}) AND state != 'discarded' ORDER BY id"
        ))?;
        st.query_map([], |r| r.get::<_, i64>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    // provisional pointers at the zombies go on every face (owner
    // or not); the discard below also releases the provisional
    // pointer of every owned face — it may name a live person, not
    // only the zombie (#551)
    release_provisional_refs(&tx, &zombies)?;
    tx.execute(
        &format!("UPDATE faces SET state = 'discarded', person_id = NULL, provisional_person_id = NULL WHERE person_id IN ({z_list})"),
        [],
    )?;
    tx.execute(
        &format!("DELETE FROM person_groups WHERE person_id IN ({z_list})"),
        [],
    )?;
    tx.execute(
        &format!("DELETE FROM person_refcrops WHERE person_id IN ({z_list})"),
        [],
    )?;
    tx.execute(&format!("DELETE FROM persons WHERE id IN ({z_list})"), [])?;
    tx.commit()?;
    let mut delta = delta_after(paths, &con, v1, &[], &[], &[], &[], zombies)?;
    delta.removed_faces = discarded_faces;
    Ok(delta)
}

/// #563 (gui-design §4.60) — Undelete: flip `state='deleted'` rows
/// back to `created` in one transaction. `person_groups` and
/// `person_refcrops` are untouched and linked faces become visible
/// again with their original `person_id`/`link_status`; a mixed
/// selection restores only its deleted part, and a selection naming
/// no deleted person is refused (the live part's Restore is the
/// §4.59 face revert, a different action). The delta carries the
/// restored person rows and their face rows.
pub fn restore_persons(paths: &Paths, person_ids: &[i64]) -> Result<Delta> {
    let ids: HashSet<i64> = person_ids.iter().copied().collect();
    if ids.is_empty() {
        bail!("no persons selected");
    }
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let settings = get_settings(paths)?;
    let tx = con.transaction()?;
    let id_list: Vec<i64> = ids.into_iter().collect();
    let p_list = ids_list(&id_list);
    let deleted: Vec<i64> = {
        let mut st = tx.prepare(&format!(
            "SELECT id FROM persons WHERE id IN ({p_list}) AND state = 'deleted' ORDER BY id"
        ))?;
        st.query_map([], |r| r.get::<_, i64>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    if deleted.is_empty() {
        bail!("none of the selected persons are deleted");
    }
    let d_list = ids_list(&deleted);
    tx.execute(&format!("UPDATE persons SET state = 'created' WHERE id IN ({d_list})"), [])?;
    for pid in &deleted {
        recompute_person(&tx, *pid, &settings)?;
        reseat(&tx, *pid)?; // §4.35: a restored seat-holder re-derives; filed persons are untouched
    }
    tx.commit()?;
    // person_face_ids brings the restored faces back client-side
    delta_after(paths, &con, v1, &deleted, &deleted, &[], &[], Vec::new())
}

/// #549 (gui-design §4.60) — the read-only count the hard-delete
/// confirmation states: the visible (non-discarded) faces owned by the
/// given persons — the faces a purge would discard. Never mutates.
pub fn count_person_faces(paths: &Paths, person_ids: &[i64]) -> Result<i64> {
    if person_ids.is_empty() {
        return Ok(0);
    }
    let con = connect(paths)?;
    let id_list: Vec<i64> = person_ids.to_vec();
    Ok(con.query_row(
        &format!("SELECT COUNT(*) FROM faces WHERE person_id IN ({}) AND state != 'discarded'", ids_list(&id_list)),
        [],
        |r| r.get::<_, i64>(0),
    )?)
}

/// #449 (gui-design §4.63) — the hard delete: Remove takes the targeted
/// images "as if never imported". The `images` rows go in one transaction;
/// `faces`, `image_paths` and `face_embeddings` ride the schema's
/// `ON DELETE CASCADE` (every face of a removed image leaves with it —
/// provisional, confirmed or rejected), `persons.primary_face_id` is
/// `ON DELETE SET NULL` and the refcrop rows cascade, so every affected
/// person re-derives its primary face and refcrops inside the transaction.
/// The §4.27 sweep reclaims the `UnknownN`/`RejectedN` shells the removal
/// emptied (a named person left faceless keeps its seat — the sweep is the
/// only reclamation path). The `imports` run log and the image FILES on
/// disk are never touched — re-importing a file later starts fresh under
/// the content-hash identity (§4.36).
pub fn remove_images(paths: &Paths, image_ids: &[i64]) -> Result<Delta> {
    let ids: HashSet<i64> = image_ids.iter().copied().collect();
    if ids.is_empty() {
        bail!("no images selected");
    }
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let settings = get_settings(paths)?;
    let mut id_list: Vec<i64> = ids.into_iter().collect();
    id_list.sort_unstable();
    let list = ids_list(&id_list);
    // the images that are actually there — stale ids drop out
    let present: Vec<i64> = {
        let mut st = con.prepare(&format!("SELECT id FROM images WHERE id IN ({list})"))?;
        st.query_map([], |r| r.get::<_, i64>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    if present.is_empty() {
        bail!("none of the selected images exist any more");
    }
    let p_list = ids_list(&present);
    // the faces that leave the VISIBLE snapshot with their images
    // (discarded faces are already invisible — they ride the cascade but
    // are not counted as removals)
    let gone_faces: Vec<i64> = {
        let mut st = con.prepare(&format!(
            "SELECT id FROM faces WHERE image_id IN ({p_list}) AND state != 'discarded'"
        ))?;
        st.query_map([], |r| r.get::<_, i64>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    // every person owning a face of a removed image re-derives
    let mut owners: Vec<i64> = {
        let mut st = con.prepare(&format!(
            "SELECT DISTINCT person_id FROM faces WHERE image_id IN ({p_list}) AND person_id IS NOT NULL"
        ))?;
        st.query_map([], |r| r.get::<_, i64>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    owners.sort_unstable();
    let tx = con.transaction()?;
    tx.execute(&format!("DELETE FROM images WHERE id IN ({list})"), [])?;
    for pid in &owners {
        recompute_person(&tx, *pid, &settings)?;
        reseat(&tx, *pid)?; // §4.35: seat-holders re-derive (e.g. New → Accepted)
    }
    // §4.27: the sweep rides the writers that can empty a person
    let swept = sweep_stale_shells(&tx)?;
    tx.commit()?;
    // the owners' rows ride the delta (counts/primary changed; swept
    // owners are gone and person_rows skips them — they ride `removed`);
    // the gone faces and images are dropped client-side via the
    // removed_faces / removed_images lists
    let mut delta = delta_after(paths, &con, v1, &owners, &[], &[], &[], swept)?;
    delta.removed_faces = gone_faces;
    delta.removed_images = present;
    Ok(delta)
}

/// §4.6 — manually promote a confirmed face into refcrops (survives rebuilds).
/// the row is metadata only — crop and filename derive at read.
pub fn add_refcrop(paths: &Paths, person_id: i64, face_id: i64) -> Result<Delta> {
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let mut con = connect(paths)?;
    let tx = con.transaction()?;
    let (ok, desc, preview): (bool, Option<String>, Option<Vec<u8>>) = tx
        .query_row(
            "SELECT person_id = ?, description, preview FROM faces
              WHERE id = ? AND link_status = 'confirmed' AND state != 'discarded'",
            params![person_id, face_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?
        .unwrap_or((false, None, None));
    if !ok {
        bail!("face is not a confirmed face of this person");
    }
    let other: Option<i64> = tx
        .query_row(
            "SELECT person_id FROM person_refcrops WHERE face_id = ? AND person_id != ?",
            params![face_id, person_id],
            |r| r.get(0),
        )
        .optional()?;
    if other.is_some() {
        bail!("face is already a reference face of another person");
    }
    let group = desc.filter(|d| !d.is_empty()).unwrap_or_default();
    let existing: Option<i64> = tx
        .query_row(
            "SELECT pinned FROM person_refcrops WHERE person_id = ? AND face_id = ?",
            params![person_id, face_id],
            |r| r.get(0),
        )
        .optional()?;
    match existing {
        Some(1) => {} // already pinned — no-op
        Some(_) => {
            // upgrade an auto row to a pin in place (keeps its seq)
            tx.execute(
                "UPDATE person_refcrops SET pinned = 1, description = ?
                  WHERE person_id = ? AND face_id = ?",
                params![group, person_id, face_id],
            )?;
        }
        None => {
            // next free seq within this appearance group (§4.6)
            let seq: i64 = tx.query_row(
                "SELECT COALESCE(MAX(seq), 0) + 1 FROM person_refcrops WHERE person_id = ? AND description = ?",
                params![person_id, group],
                |r| r.get(0),
            )?;
            // §4.6 invariant: a crop-less face cannot become a refcrop
            // (the crop itself derives at read — schema)
            preview.context("face has no preview")?;
            tx.execute(
                "INSERT INTO person_refcrops (person_id, face_id, description, pinned, seq)
                 VALUES (?, ?, ?, 1, ?)",
                params![person_id, face_id, group, seq],
            )?;
        }
    }
    tx.commit()?;
    // only person_refcrops changed (metadata, not in the
    // snapshot); the frontend tracks refcrops via refcropEpoch. The delta
    // carries the new stamp only.
    delta_after(paths, &con, v1, &[], &[], &[], &[], Vec::new())
}

pub fn remove_refcrop(paths: &Paths, person_id: i64, face_id: i64) -> Result<Delta> {
    // the stamp before the write, for drift detection.
    let v1 = data_version(paths)?;
    let con = connect(paths)?;
    con.execute(
        "DELETE FROM person_refcrops WHERE person_id = ? AND face_id = ?",
        params![person_id, face_id],
    )?;
    // only person_refcrops changed (metadata, not in the
    // snapshot); the delta carries the new stamp only.
    delta_after(paths, &con, v1, &[], &[], &[], &[], Vec::new())
}

// ---------------------------------------------------------------- similarity

fn l2_vectors(con: &Connection, face_ids: &[i64]) -> Result<Vec<Vec<f32>>> {
    let mut out = Vec::with_capacity(face_ids.len());
    let list = ids_list(face_ids);
    let mut st = con.prepare(&format!(
        "SELECT face_id, vector FROM face_embeddings
          WHERE face_id IN ({list}) AND model = ? ORDER BY face_id"
    ))?;
    let rows: Vec<(i64, Vec<u8>)> = st
        .query_map(params![MODEL_TAG], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Vec<u8>>(1)?)))?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let mut map: HashMap<i64, Vec<f32>> = HashMap::new();
    for (fid, blob) in rows {
        // a blob whose length is not a multiple of 4 is
        // corrupt — as_chunks::<4> would silently drop the trailing
        // bytes and every subsequent similarity from that face would
        // be wrong. Treat it like the bin case in
        // resolve_rejected_clusters: NO vector (the face then
        // participates as "no embedding"), with a diagnostic — never
        // bail. One corrupt row must not hold the person's whole
        // similarity view or every reject/re-home hostage.
        if blob.len() % 4 != 0 {
            eprintln!(
                "[db] corrupt embedding for face {fid}: {} bytes is not a multiple of 4 ({MODEL_TAG}) — treated as no vector",
                blob.len()
            );
            continue;
        }
        let v: Vec<f32> = blob.as_chunks::<4>().0.iter().map(|c| f32::from_le_bytes(*c)).collect();
        map.insert(fid, v);
    }
    for &id in face_ids {
        out.push(map.remove(&id).unwrap_or_default());
    }
    Ok(out)
}

fn cosine(a: &[f32], b: &[f32]) -> f64 {
    a.iter().zip(b).map(|(x, y)| (*x as f64) * (*y as f64)).sum()
}

#[derive(Serialize, Clone, Debug)]
pub struct ClusterFace {
    pub face_id: i64,
    /// best cosine similarity to the winning reference set (§4.9, #457)
    pub sim: f64,
    /// mean cosine similarity over the winning set's reference vectors
    /// (leave-one-out like `sim`; the closest set's numbers when the
    /// face matched no set)
    pub mean: f64,
}

/// §4.9 (#457) — one reference-set cluster: the winning
/// `(person, description)` group (`Some("")` is the empty-description
/// group; `None` is the trailing No-match entry) and its faces,
/// best-similarity first.
#[derive(Serialize, Clone, Debug)]
pub struct FaceCluster {
    pub description: Option<String>,
    pub faces: Vec<ClusterFace>,
}

/// §4.9 (#457) — display-side grouping of one person's faces by
/// best-matching reference set. A reference set is one
/// `(person, description)` group's top `refcrop_n` clearly-detected
/// faces — ranked by the `confidence` detection score (the #456 gate,
/// the same ranking as `recompute_refcrops`) — derived on the fly: a
/// named person's pool is its confirmed, non-discarded faces; an
/// `UnknownN` person's pool is its non-rejected, non-discarded faces
/// (no descriptions yet — a single group). Each eligible face
/// (non-discarded, non-rejected) is scored against every set by max
/// cosine — **leave-one-out** when the face is a member of the set
/// (a face never vouches for itself; a set holding nothing but the
/// face falls back to its own vector), so a wrongly accepted
/// impostor still shows its true number. The best set at or above
/// `threshold` wins; everything else — below threshold, no usable
/// embedding, no reference sets at all — lands in the single trailing
/// No-match entry (`description: None`), which still carries the
/// closest set's numbers. Entries order best-matching-first by their
/// top face's best similarity (ties: description, then id), No-match
/// last; faces inside an entry order by best similarity descending
/// (stable — id order within ties). Linear pass, uncached: the
/// O(n²)-linkage LRU is gone with the single-linkage algorithm.
/// Read-only display aid — it writes nothing.
pub fn person_face_clusters(
    paths: &Paths,
    person_id: i64,
    threshold: f64,
) -> Result<Vec<FaceCluster>> {
    let con = connect(paths)?;
    let settings = get_settings(paths)?;
    let n = settings.refcrop_n.max(1);
    // the person's name picks the pool rule — a missing person has no
    // faces to group either way
    let pname: Option<String> = con
        .query_row(
            "SELECT name FROM persons WHERE id = ?1",
            params![person_id],
            |r| r.get(0),
        )
        .ok();
    let Some(pname) = pname else {
        return Ok(Vec::new());
    };
    // eligible faces — the section members (rejected faces live in the
    // appended Rejected section, discarded faces nowhere — §4.9/§4.58)
    let faces: Vec<i64> = {
        let mut st = con.prepare(
            "SELECT id FROM faces
              WHERE person_id = ?1 AND state != 'discarded' AND link_status != 'rejected'
              ORDER BY id",
        )?;
        st.query_map(params![person_id], |r| r.get(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    if faces.is_empty() {
        return Ok(Vec::new());
    }
    // the reference sets (#456 gate): top-N by detection confidence per
    // description group of the pool — the pool rule follows the name
    let pool_where = if pname.starts_with("Unknown") {
        "link_status != 'rejected' AND state != 'discarded'"
    } else {
        "link_status = 'confirmed' AND state != 'discarded'"
    };
    let sql = format!(
        "SELECT face_id, description_key FROM (
             SELECT f.id AS face_id, COALESCE(f.description_key, '') AS description_key,
                    ROW_NUMBER() OVER (PARTITION BY COALESCE(f.description_key, '')
                                       ORDER BY f.confidence DESC, f.id) AS rn
               FROM faces f
              WHERE f.person_id = ?1 AND {pool_where}
           ) WHERE rn <= ?2 ORDER BY description_key, rn"
    );
    let refs: Vec<(i64, String)> = {
        let mut st = con.prepare(&sql)?;
        st.query_map(params![person_id, n], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    // one vector load for every face the pass touches
    let mut all_ids: Vec<i64> = refs.iter().map(|(id, _)| *id).collect();
    all_ids.extend_from_slice(&faces);
    all_ids.sort_unstable();
    all_ids.dedup();
    let vectors = l2_vectors(&con, &all_ids)?;
    let vmap: HashMap<i64, usize> = all_ids
        .iter()
        .enumerate()
        .map(|(i, id)| (*id, i))
        .collect();
    // the sets: description -> (face id, vector index) members in
    // deterministic order; a member without a usable vector
    // contributes nothing (a corrupt blob only drops it from the set)
    let mut sets: Vec<(String, Vec<(i64, usize)>)> = Vec::new();
    for (fid, desc) in &refs {
        let Some(&vi) = vmap.get(fid) else { continue };
        if vectors[vi].is_empty() {
            continue;
        }
        match sets.iter_mut().find(|(d, _)| d == desc) {
            Some((_, members)) => members.push((*fid, vi)),
            None => sets.push((desc.clone(), vec![(*fid, vi)])),
        }
    }
    // a non-finite cosine is "no similarity evidence" — exactly like
    // the missing-embedding 0.0, keeping every stored score finite
    let clean = |s: f64| if s.is_finite() { s } else { 0.0 };
    // the leave-one-out candidate vector indices of one set for one
    // face: every member but the face itself; a set holding nothing
    // but the face vouches for itself (its own vector)
    let candidates = |fid: i64, members: &[(i64, usize)]| -> Vec<usize> {
        let loo: Vec<usize> = members
            .iter()
            .filter(|&&(rfid, _)| rfid != fid)
            .map(|&(_, rvi)| rvi)
            .collect();
        if loo.is_empty() {
            members.iter().map(|&(_, rvi)| rvi).collect()
        } else {
            loo
        }
    };
    // (face_id, winning description, matched, best, mean) — one entry
    // per eligible face, in id order
    let mut scored: Vec<(i64, String, bool, f64, f64)> = Vec::new();
    for &fid in &faces {
        let Some(&vi) = vmap.get(&fid) else {
            scored.push((fid, String::new(), false, 0.0, 0.0));
            continue;
        };
        let fv = &vectors[vi];
        if fv.is_empty() {
            // no embedding ⇒ no similarity evidence — 0.0, never the
            // 1.0 that made the GUI claim a match it could not measure
            scored.push((fid, String::new(), false, 0.0, 0.0));
            continue;
        }
        // the closest set by leave-one-out best cosine
        let mut best: Option<(usize, f64, Vec<usize>)> = None;
        for (si, (_, members)) in sets.iter().enumerate() {
            let cands = candidates(fid, members);
            let mut bs = -1.0f64;
            for &rvi in &cands {
                bs = bs.max(clean(cosine(fv, &vectors[rvi])));
            }
            if best.as_ref().map(|(_, b, _)| bs > *b).unwrap_or(true) {
                best = Some((si, bs, cands));
            }
        }
        let Some((_si, best_sim, cands)) = best else {
            // no reference sets at all — every face is No-match
            scored.push((fid, String::new(), false, 0.0, 0.0));
            continue;
        };
        let sum: f64 = cands
            .iter()
            .map(|&rvi| clean(cosine(fv, &vectors[rvi])))
            .sum();
        let mean = sum / cands.len() as f64;
        let matched = best_sim >= threshold;
        let desc = if matched { sets[_si].0.clone() } else { String::new() };
        scored.push((fid, desc, matched, best_sim, mean));
    }
    // group by the winning set; No-match (nothing cleared the threshold)
    // is collected separately and goes last
    let mut groups: Vec<(String, Vec<ClusterFace>)> = Vec::new();
    let mut nomatch: Vec<ClusterFace> = Vec::new();
    for (fid, desc, matched, sim, mean) in scored {
        let cf = ClusterFace { face_id: fid, sim, mean };
        if matched {
            match groups.iter_mut().find(|(d, _)| *d == desc) {
                Some((_, fs)) => fs.push(cf),
                None => groups.push((desc, vec![cf])),
            }
        } else {
            nomatch.push(cf);
        }
    }
    // faces inside an entry: best similarity first (the scan above is
    // id order, so the stable sort keeps id order within ties)
    let by_sim = |a: &ClusterFace, b: &ClusterFace| {
        b.sim.partial_cmp(&a.sim).unwrap_or(std::cmp::Ordering::Equal)
    };
    for (_, fs) in groups.iter_mut() {
        fs.sort_by(by_sim);
    }
    nomatch.sort_by(by_sim);
    // entries: best-matching-first by the top face's best similarity,
    // ties on description; No-match last
    groups.sort_by(|a, b| {
        let sa = a.1.first().map(|c| c.sim).unwrap_or(0.0);
        let sb = b.1.first().map(|c| c.sim).unwrap_or(0.0);
        sb.partial_cmp(&sa)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.cmp(&b.0))
    });
    let mut out: Vec<FaceCluster> = groups
        .into_iter()
        .map(|(desc, fs)| FaceCluster { description: Some(desc), faces: fs })
        .collect();
    if !nomatch.is_empty() {
        out.push(FaceCluster { description: None, faces: nomatch });
    }
    Ok(out)
}

#[derive(Serialize, Clone, Debug)]
pub struct FaceSim {
    pub face_id: i64,
    /// cosine similarity to the person's reference (primary) face
    pub sim: f64,
}

/// §4.9 (#454) — the Description and Status groupings' within-
/// section ordering: one row per **non-discarded** face of the person, every
/// link status included (**rejected too** — a rejected face still
/// carries its embedding and scores against the primary), each with its
/// cosine similarity to the primary-face reference. Same reference
/// selection (primary, else the highest-confidence fallback) and the
/// same clean rules as `person_face_clusters`: primary `1.0`, missing
/// embedding `0.0`, non-finite cosine `0.0` (degrade, not panic).
/// Uncached: one O(n) pass against the reference vector — the cluster
/// cache exists for the O(n²) linkage.
pub fn face_similarities(paths: &Paths, person_id: i64) -> Result<Vec<FaceSim>> {
    let con = connect(paths)?;
    let rows: Vec<(i64, f64, bool)> = {
        let mut st = con.prepare(
            // NULL-safe like person_face_clusters: `id = NULL` is NULL,
            // not 0 — coalesce keeps 1/0 semantics
            "SELECT id, confidence, COALESCE(id = (SELECT primary_face_id FROM persons WHERE id = ?), 0) AS is_primary
               FROM faces
              WHERE person_id = ? AND state != 'discarded'
              ORDER BY id",
        )?;
        st.query_map(params![person_id, person_id], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, f64>(1)?,
                r.get::<_, i64>(2)? != 0,
            ))
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?
    };
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    // reference selection + clean rules mirror person_face_clusters —
    // NaN confidence must not panic (Equal fallback), and a non-finite
    // cosine is "no similarity evidence", exactly like the
    // missing-embedding 0.0
    let primary = rows.iter().find(|(_, _, p)| *p).map(|(id, _, _)| *id)
        .or_else(|| {
            rows.iter().max_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal))
                .map(|(id, _, _)| *id)
        });
    let ids: Vec<i64> = rows.iter().map(|(id, _, _)| *id).collect();
    let vectors = l2_vectors(&con, &ids)?;
    let ref_idx = rows.iter().position(|(id, _, _)| Some(*id) == primary).unwrap_or(0);
    let clean = |s: f64| if s.is_finite() { s } else { 0.0 };
    Ok(rows
        .iter()
        .enumerate()
        .map(|(i, &(id, _, _))| FaceSim {
            face_id: id,
            sim: if Some(id) == primary {
                1.0
            } else if vectors[i].is_empty() {
                0.0
            } else {
                clean(cosine(&vectors[ref_idx], &vectors[i]))
            },
        })
        .collect())
}

#[derive(Serialize, Clone, Debug)]
pub struct Refcrop {
    pub face_id: i64,
    pub seq: i64,
    /// appearance group (the face's description; "" = none)
    pub description: String,
    pub pinned: bool,
    pub filename: String,
}

pub fn get_refcrops(paths: &Paths, person_id: i64) -> Result<Vec<Refcrop>> {
    let con = connect(paths)?;
    // the rows are metadata — the filename derives from the
    // face and the crop pixels load through the binary image pipeline
    // (face/<face_id>); a crop-less face is never a refcrop (§4.6)
    let mut st = con.prepare(
        "SELECT r.face_id, r.seq, r.description, r.pinned,
                f.name || '-' || r.seq || '.jpg'
           FROM person_refcrops r JOIN faces f ON f.id = r.face_id
          WHERE r.person_id = ? AND f.preview IS NOT NULL
          ORDER BY r.description, r.seq",
    )?;
    let rows = st.query_map(params![person_id], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, i64>(3)?,
            r.get::<_, String>(4)?,
        ))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (face_id, seq, description, pinned, filename) = row?;
        out.push(Refcrop {
            face_id,
            seq,
            description,
            pinned: pinned != 0,
            filename,
        });
    }
    Ok(out)
}



#[cfg(test)]
mod poison_recovery_tests {
    // A panic while a DB call holds the lock must not brick the WHOLE
    // database surface for the process's lifetime. Both lock helpers
    // recover via into_inner: the app degrades to logging + retrying
    // the panicking call, never to a dead DB.
    use super::{POOL, PROBE, Paths, connect, pool_lock, probe_lock};

    /// poison POOL/PROBE: a thread locks + panics while
    /// holding (statics — the closure captures nothing)
    macro_rules! poison {
        ($m:expr) => {{
            let t = std::thread::spawn(|| {
                let _g = $m.lock().unwrap();
                panic!("poison the lock");
            });
            assert!(t.join().is_err(), "the holder panicked, as intended");
        }};
    }

    #[test]
    fn pool_lock_recovers_from_poison() {
        poison!(POOL);
        let g = pool_lock().expect("a poisoned pool lock must not brick the surface");
        drop(g);
        assert!(pool_lock().is_ok(), "recovery must hold across calls");
        // functional: a full connect still works through the recovered lock
        let tmp = std::env::temp_dir().join(format!("whot-poison-pool-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        let schema =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../database/schema.sql");
        let sql = std::fs::read_to_string(&schema).unwrap();
        let paths = Paths {
            root: tmp.clone(),
            db: tmp.join("p.db"),
            config: tmp.join("c.json"),
            mode: "repo",
            env_source: "dotenv",
        };
        // build a valid schema so connect's compatibility gate passes
        {
            let con = rusqlite::Connection::open(&paths.db).unwrap();
            con.execute_batch(&sql).unwrap();
        }
        let con = connect(&paths).expect("connect after pool poison");
        let n: i64 = con
            .query_row("SELECT count(*) FROM persons", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn probe_lock_recovers_from_poison() {
        poison!(PROBE);
        assert!(probe_lock().is_ok());
        assert!(probe_lock().is_ok());
    }

}
