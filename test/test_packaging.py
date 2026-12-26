# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""Packaging contract (docs/packaging-design.md §3, §8) — the bundles
must carry everything the user needs.

The checks pin `tauri.conf.json`'s `bundle.resources` map: the
user-facing script set (the app runtime + the manual), the import
closure over the shared helper modules, both DDLs, the manual and the
licence texts — and no dev-only script leaking in. The packaged default
(`config/whotrc.default.json`) and the sources-route template
(`env.sample`) must agree on the `~/.config/whot` defaults, and the
app version must match across package.json / tauri.conf.json /
Cargo.toml (gui-design: the bundle reports the package.json version)."""

import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
TAURI_CONF = ROOT / "src-tauri" / "tauri.conf.json"
SCRIPTS = ROOT / "scripts"
MANUAL = ROOT / "docs" / "manual"

# the user-facing set (packaging-design §3.3): the app spawns
# import_roll.py; the manual names the rest; the maintenance tools are
# named by the app's own repair messages / #491.
USER_FACING = {
    "import_roll.py",
    "cli_console.py",
    "dbutil.py",
    "pathmap.py",
    "write_sidecars.py",
    "annotation_snapshot.py",
    "check_consistency.py",
    "harvest_legacy.py",
    "import_harvested.py",
}
# development-only tools that must NOT ship (packaging-design §3.3)
DEV_ONLY = {
    "seed_test_db.py",
    "capture_manual_screenshots.py",
    "compare_rebuild.py",
    "fix_status_groups.py",
}


@pytest.fixture(scope="module")
def resources():
    """The `bundle.resources` map: {source: target} with the source
    resolved against the repo root (entries are `../`-prefixed from the
    tauri dir)."""
    conf = json.loads(TAURI_CONF.read_text())
    res = conf["bundle"]["resources"]
    assert isinstance(res, dict), "resources must be the map form (explicit files)"
    return res


def bundled_targets(resources):
    """The installed relative paths (the map values)."""
    return {v.strip("/") for v in resources.values()}


def test_every_user_facing_script_is_bundled(resources):
    targets = bundled_targets(resources)
    missing = {s for s in USER_FACING if f"scripts/{s}" not in targets}
    assert not missing, f"not bundled: {sorted(missing)}"
    for s in USER_FACING:
        assert (SCRIPTS / s).is_file(), f"{s} vanished from scripts/"


def test_import_closure_is_bundled(resources):
    """Every local module a bundled script imports must be bundled too —
    the shipped set is self-contained (cli_console/dbutil/pathmap)."""
    local = {p.stem for p in SCRIPTS.glob("*.py")}
    targets = bundled_targets(resources)
    bundled = {t.rsplit("/", 1)[-1] for t in targets if t.startswith("scripts/")}
    for name in sorted(bundled):
        text = (SCRIPTS / name).read_text()
        for mod in local - {name[:-3]}:
            if re.search(rf"^(?:import|from)\s+{mod}\b", text, re.M):
                assert f"{mod}.py" in bundled, f"{name} imports {mod}, which is not bundled"


def test_no_dev_only_script_leaks_into_the_bundle(resources):
    targets = bundled_targets(resources)
    leaked = {s for s in DEV_ONLY if f"scripts/{s}" in targets}
    assert not leaked, f"dev-only scripts must not ship: {sorted(leaked)}"


def test_ddl_manual_and_licence_texts_are_bundled(resources):
    targets = bundled_targets(resources)
    for want in ("database/schema.sql", "database/harvest_schema.sql",
                 "LICENCE.txt", "NOTICE.txt", "ABOUT.txt"):
        assert want in targets, f"{want} not bundled"
    # the manual ships as a directory (chapters + images)
    manual_targets = [t for t in targets if t == "manual" or t.startswith("manual/")]
    assert manual_targets, "docs/manual not bundled"
    assert (MANUAL / "README.md").is_file()
    assert (MANUAL / "06-installation.md").is_file()


def test_manual_referenced_scripts_ship(resources):
    """Every `*.py` the manual names that exists in scripts/ must be
    bundled (the lap-workspace scripts don't exist here — skipped)."""
    targets = bundled_targets(resources)
    named = set()
    for md in MANUAL.glob("*.md"):
        named.update(re.findall(r"\b([a-z_]+\.py)\b", md.read_text()))
    for name in sorted(named & {p.name for p in SCRIPTS.glob("*.py")}):
        assert f"scripts/{name}" in targets, f"manual names {name}, not bundled"


def test_resource_sources_exist(resources):
    """Every map source resolves to a real file/dir — the bundler would
    fail the build otherwise, but the contract names it here too."""
    for src in resources:
        path = (TAURI_CONF.parent / src).resolve()
        assert path.exists(), f"resource source missing: {src}"


def test_packaged_default_and_env_sample_agree_on_config_home():
    """The two templates must name the same `~/.config/whot` defaults
    (packaging-design §4): the packaged default and the sources-route
    `env.sample`."""
    default = json.loads((ROOT / "config" / "whotrc.default.json").read_text())
    env = default["env"]
    assert env["DATA_DIR"] == "${HOME}/.config/whot/data"
    assert env["FACES_DB"] == "${DATA_DIR}/faces.db"
    assert env["HARVEST_DB"] == "${DATA_DIR}/harvest.db"

    sample = {}
    for line in (ROOT / "env.sample").read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, _, v = line.partition("=")
            sample[k.strip()] = v.strip()
    assert sample["DATA_DIR"] == env["DATA_DIR"], "env.sample must mirror the packaged default"
    assert sample["FACES_DB"] == env["FACES_DB"]
    assert sample["HARVEST_DB"] == env["HARVEST_DB"]
    assert sample["CONFIG_FILE"] == "${HOME}/.config/whot/whotrc.json"
    assert "CONFIG_DIR" not in sample, "CONFIG_DIR is a dead key — dropped"


def test_app_version_matches_across_manifests():
    """package.json, tauri.conf.json and Cargo.toml carry the same
    version (gui-design: the bundle reports the package.json version)."""
    pkg = json.loads((ROOT / "package.json").read_text())["version"]
    conf = json.loads(TAURI_CONF.read_text())["version"]
    cargo = re.search(r'^version = "([^"]+)"',
                      (ROOT / "src-tauri" / "Cargo.toml").read_text(), re.M).group(1)
    assert pkg == conf == cargo, f"{pkg} / {conf} / {cargo}"