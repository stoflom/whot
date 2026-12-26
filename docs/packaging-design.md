# WhoT Packaging Design — Linux installation packages

**Version: 1.3**

Revision history lives in the GitHub issues; the version above is bumped
with every change and referenced in the closing comment of the issue(s)
it implements.

This design governs what the installation packages carry, where they
install, and where user data lives after install. It cross-references
`backend-design.md` §2 (paths & configuration, installed mode),
`scripts-design.md` (the Python tooling), `sidecar-design.md` and
`manual-design.md` (Ch. 6 — Installation). Where this document and
those documents meet, this one owns the packaging questions and the
other owns the behaviour they reference.

## §1 Goal and scope

The three Linux bundles the build produces — `.deb`, `.rpm`, AppImage
(`npm run tauri build`, `bundle.targets: "all"`) — must be **self-
contained**: everything the user manual tells a user they need is
present after install. That means the app, the import tooling, the
user-facing CLI scripts, the database DDL, the user manual and the
licence texts. A user who installs a package and never opens the source
checkout can do everything the manual describes (the one exception is
the insightface venv, §6.3 — a Python environment no bundle can carry,
set up once by the user).

Install locations follow each variant's convention (§3); user data and
config live in the home folder under `~/.config/whot` (§4). The
packages are **optional** installs: nothing requires them, nothing is
written outside the variant's own directories at install time, and
removing the package removes exactly what it installed.

**In scope:** bundle contents; installed-mode script resolution
(the import tooling becoming available from a package); the user-data
default move to `~/.config/whot`; manual bundling; the documentation
updates that follow; tests.

**Out of scope (follow-up issues, §9):** a GUI "open user manual"
action; split optional packages; a custom `/opt`/`/usr/local` installer
for the deb/rpm variant; macOS/Windows bundles; the manual screenshots
(#419).

## §2 Current state (audit)

What the bundles carry today:

- the Rust binary and the embedded frontend (`dist/`), icons and the
  desktop entry (deb/rpm);
- the packaged default config, **embedded in the binary**
  (`config/whotrc.default.json` via `include_str!`) — copied to
  `~/.config/whot/whotrc.json` on first use; `db.rs` also checks
  `/usr/share/whot/whotrc.json` first (a distro-maintainer hook that no
  Tauri bundle ever fills).

What is missing — the gaps this design closes:

1. **The import tooling.** `tauri.conf.json` has no `bundle.resources`,
   so no bundle carries `scripts/import_roll.py` (or its imports
   `cli_console.py`, `dbutil.py`) nor `database/schema.sql` (the
   `--create-db` source). In installed mode `Paths.root` is the data
   home, the importer spawns `root/scripts/import_roll.py`, finds no
   script and fails — importing a film roll is impossible from a
   package. `backend-design.md` §2 defers this explicitly ("packaging
   the scripts is a separate concern"); manual §6.1 tells the user so.
2. **The user manual.** `docs/manual/` ships with the sources only.
3. **The user-facing CLI scripts** of manual Ch. 3 (legacy recovery:
   `harvest_legacy.py`, `import_harvested.py`, `pathmap.py`,
   `database/harvest_schema.sql`) and Ch. 4 (sharing:
   `write_sidecars.py`), plus the maintenance tools the app's own error
   messages point at (`annotation_snapshot.py`, `check_consistency.py`).
4. **The licence texts** (`LICENCE.txt`, `NOTICE.txt`, `ABOUT.txt`) —
   the About dialog embeds its copy at build time, but the packages
   themselves carry none.

Everything else a user needs is already covered: the default config is
embedded (§2 above), the system tools the scripts need (`exiv2`,
`b3sum`, WebKitGTK/GTK at runtime) are distribution packages named in
the manual, and the insightface venv is a user setup step by design.

## §3 Package contents and install layout

### 3.1 Bundle resources

`tauri.conf.json` gains a `bundle.resources` map carrying, relative to
the bundle's resource directory (§3.2):

| Source (repo) | Installed under | Contents |
| --- | --- | --- |
| `scripts/` (explicit file list, §3.3) | `scripts/` | the user-facing tooling |
| `database/` | `database/` | `schema.sql`, `harvest_schema.sql` |
| `docs/manual/` | `manual/` | the manual: chapters, `README.md`, `images/` (~1.4 MB) |
| `LICENCE.txt`, `NOTICE.txt`, `ABOUT.txt` | repository root | the licence texts |

The map lists scripts **explicitly**, not as a directory glob, so the
dev-only tools stay out (§3.3) and adding a script is a deliberate
edit here.

### 3.2 Install layout — each variant follows its own convention

The packages are optional, convention-following installs; no variant
writes into a directory it does not own, and none requires `/opt` or
`/usr/local` for the distro variants:

- **`.deb` / `.rpm`** — the distribution convention (FHS): the installer
  runs as root and the package manager tracks every file. The binary
  (the Cargo package name) goes to `/usr/bin/whotapp`; the resources
  above go to **`/usr/lib/WhoT/`** (Tauri's resource-directory
  convention, `${exe_dir}/../lib/<productName>`, which the runtime
  resolves for us); the desktop entry to
  `/usr/share/applications/WhoT.desktop` and the icons under
  `/usr/share/icons/hicolor/`. The files: `WhoT_<version>_amd64.deb`
  (its control name is the kebab-cased `who-t`, the filename keeps the
  product name) and `WhoT-<version>-1.x86_64.rpm`. Install: `sudo apt
  install ./WhoT_…deb` / `sudo dnf install ./WhoT-…rpm`; remove with
  `apt remove` / `dnf remove` — exactly what was installed goes away,
  and user data (§4) is untouched. **Verified against the real builds**
  (32.19.2): deb, rpm and AppImage all carry the identical layout.
- **AppImage** — the self-contained variant: one executable file, its
  resources carried inside the image and resolved relative to it at
  runtime. Convention is to keep it where the user keeps such apps —
  **`/opt/whot/`** on a multi-user machine, or `~/Applications` /
  `~/.local/bin` for a single user; `chmod +x` and run. It never
  touches system directories; deleting the file removes the app.
- **`/usr/local`** is the convention for locally compiled software,
  not for these packages — no variant installs there. The sources route
  (manual §6.2) is the way to run from a checkout, and it stays that.

A custom `/opt`/`/usr/local` layout for the deb/rpm variant is not
reachable: Tauri's Linux bundler hardcodes the `/usr` paths above. The
AppImage covers the "self-contained under `/opt`" use case, which is
why the variant set stays as it is.

### 3.3 The script set

Shipped (user-facing — the app runtime or the manual names them):

| Script | Why |
| --- | --- |
| `import_roll.py` | the app spawns it (import pane); `--create-db` reads `database/schema.sql` |
| `cli_console.py`, `dbutil.py` | the shared imports every shipped script uses |
| `pathmap.py` | legacy path-map files (manual Ch. 3, `scripts-design` §8.6) |
| `harvest_legacy.py`, `import_harvested.py` | manual Ch. 3 — legacy recovery |
| `write_sidecars.py` | manual Ch. 4 — sharing with darktable/digiKam/Lightroom |
| `annotation_snapshot.py` | annotation export/restore — the app's repair messages name it |
| `check_consistency.py` | the user-runnable consistency audit (#491) |

Not shipped (development-only): `seed_test_db.py` (test seeding),
`capture_manual_screenshots.py` (manual tooling), `compare_rebuild.py`
(rebuild verification), `fix_status_groups.py` (a one-off v1.6→v1.7
data fix), `legacy/`.

The shipped scripts keep their `PROJECT_ROOT = parent-of-scripts-dir`
identity rule: installed under `/usr/lib/WhoT/scripts/`, their project
root is `/usr/lib/WhoT`, where `database/schema.sql` sits beside
`scripts/` — so `--create-db` and the repair paths work unchanged from
a package (§5).

## §4 User data and config — `~/.config/whot` by default

Installed mode keeps one user folder: **`~/.config/whot/`** holds the
config and the databases.

- **Config**: `~/.config/whot/whotrc.json` — unchanged (created on
  first use from the packaged default; `$WHOT_CONFIG_DIR` /
  `$XDG_CONFIG_HOME` hooks unchanged, `backend-design` §2).
- **Data**: the packaged default's `DATA_DIR` moves from
  `${HOME}/.local/share/whot/data` to **`${HOME}/.config/whot/data`**;
  `FACES_DB` and `HARVEST_DB` follow (`…/data/faces.db`,
  `…/data/harvest.db`). The nested `data/` keeps the config folder
  tidy — the databases still live under `~/.config/whot` as required.
- **`INSIGHTFACE_PATH` default is unchanged**
  (`${HOME}/.local/share/whot/insightface`) — the venv is a tool
  environment the user builds (§6.3 of the manual), not user data;
  moving it would churn the one setup step that already works.
- **`app_data_home()`** (the installed-mode fallback for relative
  paths and `Paths.root`) follows the same move: its default becomes
  `~/.config/whot` (from `~/.local/share/whot`); the `$WHOT_DATA_DIR`
  and `$XDG_DATA_HOME` overrides and the macOS/Windows equivalents are
  unchanged (`backend-design` §2, `src-tauri/tests/config_paths.rs`).
- **Repository mode's resolution is untouched** (walk-up, `.env` as
  the source of record, relative defaults like `data/` still working),
  but its **template** changes: `env.sample` mirrors the packaged
  default — `DATA_DIR=${HOME}/.config/whot/data`,
  `CONFIG_FILE=${HOME}/.config/whot/whotrc.json`,
  `INSIGHTFACE_PATH=${HOME}/.local/share/whot/insightface` — so both
  routes agree out of the box and "your stuff is in `~/.config/whot`"
  holds whichever route a user took. Absolute values in `.env` work in
  both parsers: Rust's `PathBuf::join` and Python's `/` both replace
  the root on an absolute right operand. `CONFIG_DIR` leaves the
  sample — nothing reads it (`CONFIG_FILE` is the key of record, and
  the packaged default never carried it; the live dev `.env` keeps its
  own values either way, being gitignored).
- **The manual §6.3 venv setup follows the default**: the venv is
  created at `${HOME}/.local/share/whot/insightface` on both routes
  (the sample and the packaged default name that folder), or anywhere
  with an absolute `INSIGHTFACE_PATH` set to match.

This is a deliberate override of the XDG config/data split, made as a
product decision: one folder holds everything user-owned, and the
manual can say "your stuff is in `~/.config/whot`" without exceptions.
Existing installed users with data under `~/.local/share/whot` keep
working — their whotrc pins the old paths — and the manual names the
move for anyone who wants it.

## §5 Installed-mode script resolution

The importer stops looking for the script under the data home and
looks in the bundle's resource directory instead. Resolution happens
at spawn time, because `Paths::resolve()` runs before any `AppHandle`
exists (builder `.manage()`), while the resource directory comes from
the Tauri runtime:

- **A pure helper** `importer::resolve_script(mode, root, resource_dir)`
  returns `(script, cwd)` — repository mode: `<root>/scripts/import_roll.py`,
  cwd = repo root (unchanged; `$WHOT_ROOT` still overrides the root);
  installed mode: `<resource_dir>/scripts/import_roll.py`, cwd = the
  resource root, so the child's `PROJECT_ROOT` (parent of its own
  `scripts/`) is the resource root and finds `database/schema.sql`.
- **`start_import` gains the `tauri::AppHandle`** and feeds
  `app.path().resource_dir()` to the helper in installed mode
  (`/usr/lib/WhoT` for deb/rpm, relative to the AppImage for the
  AppImage); `ImportRunner::start` takes the resolved `(script, cwd)`
  instead of the repo root. The helper takes the resource directory as
  a parameter, so both modes are testable without the Tauri runtime.
- **Environment for the child is unchanged**: the script resolves its
  env itself (`dbutil.resolve_env` — `.env` wins, else the user
  whotrc's `env` object, which exists from first use). Installed mode
  therefore reads `FACES_DB`/`INSIGHTFACE_PATH` from the user's
  whotrc exactly like the app does. Relative `INSIGHTFACE_PATH` values
  would resolve against the resource root — the manual instructs an
  absolute path on the installed route (the environment dialog's
  default is absolute), and the venv-missing error already names the
  path it looked at.
- **The not-found error keeps its shape**, naming the directory it
  searched — in installed mode that is the resource directory, which
  makes a broken bundle diagnosable.

## §6 Manual bundling and access

`docs/manual/` ships under the resource directory's `manual/`
(`/usr/lib/WhoT/manual/` for deb/rpm; inside the AppImage). This round
the manual documents those locations (Ch. 6); the GUI action that opens
it (About → **User manual…**, via the opener plugin on
`manual/README.md`) shipped with #528 — the files are in the package
either way.

## §7 Documentation updates

- **`manual/06-installation.md`** — Ch. 6 rewrite: what the packages
  carry (the §3.1 table, user-facing), the per-variant layout (§3.2,
  AppImage under `/opt` named), import tooling now included (the
  "does not yet come with the package" note goes away), the
  `~/.config/whot` data location (§4), where the scripts and the manual
  live, and the absolute-path note for `INSIGHTFACE_PATH` on the
  installed route. Ch. 3/4 script invocations gain the installed-mode
  paths (the scripts live under the resource directory, not a checkout).
- **`env.sample`** — updated to the packaged defaults (§4): data and
  config under `~/.config/whot`, the venv default, `CONFIG_DIR` gone;
  the header states that absolute paths replace the project root so the
  values work verbatim in a checkout. Manual §6.2 ("copy `env.sample`
  to `.env`") keeps its shape — the sample now simply defaults to the
  same places the installed route uses — and §6.3's venv commands name
  the default folder.
- **`manual-design.md`** 2.10 → 2.11 — the Ch. 6 revision recorded.
- **`backend-design.md`** 5.3 → **6.0** — §2 installed mode: the data
  default move, `scripts_dir`, the importer's script resolution; the
  "packaging the scripts is a separate concern" deferral is lifted
  (this document is where it lands).
- **`README.md`** — the installation pointer and the repository-layout
  note updated to the package contents; the packaging questions point
  here.
- **`gui-design.md`** — unchanged this round (no GUI change); the app
  version keeps its gui-driven lineage with a subminor bump
  (32.19.1 → 32.19.2) at implementation.

## §8 Tests

- **Rust** (`src-tauri/tests/`): `config_paths.rs` — the new
  `app_data_home()` default (`~/.config/whot`), with the existing
  override hooks unchanged; `importer.rs` — `resolve_script` for both
  modes (the resource directory is a parameter, so no Tauri runtime is
  needed), the spawn uses the resolved `(script, cwd)`, and the
  not-found error names the directory it searched.
- **Packaging contract** (`test/test_packaging.py`, new): the
  `bundle.resources` map covers every script the manual names and
  every script the shipped set imports (closure over `cli_console`,
  `dbutil`, `pathmap`); `database/schema.sql` and `harvest_schema.sql`
  are carried; the manual and the licence texts are carried; no dev-only
  script leaks into the map.
- The full suite (`run_tests.sh`) runs before committing, per AGENTS.md.

## §9 Follow-ups

Issues to open after this lands (labels per AGENTS.md):

1. **GUI — open the user manual from the app** — done (#528): About →
   **User manual…** opens the bundled `manual/README.md` via the opener
   plugin.
2. **Split optional packages** (`whot-doc`, `whot-scripts`) — only if
   a minimal-install demand appears; one complete package is the
   decision this design makes (§1).
3. **Manual screenshots** — #419 (open); the bundled manual grows with
   them.
4. **macOS/Windows bundles** — the resource map works there too; the
   manual stays Linux-only for now (`manual-design.md`).

## §10 Decisions recorded

- **One complete package per variant** — scripts, manual and DDL ride
  along; splitting into optional sub-packages was considered and
  rejected (a partial install cannot do what the manual describes, and
  Tauri bundles one app per package).
- **Distro convention for deb/rpm** (`/usr/bin/whotapp` +
  `/usr/lib/WhoT`), **`/opt` convention for the AppImage** — "depending
  on conventions" resolved per variant; `/usr/local` is not a package
  destination here.
- **User data under `~/.config/whot`** — config file plus a nested
  `data/` for the databases; the insightface venv default stays put.
- **`env.sample` mirrors the packaged default** — both routes default
  to `~/.config/whot`; `CONFIG_DIR` is dropped as a dead key.
- **Dev-only scripts stay out of the bundles** — the explicit file map
  is the gate.