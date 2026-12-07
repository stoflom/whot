# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""The SPDX header contract (#386): every source/script file in the repo
carries the licence header near the top.

The header is the SPDX.txt pair (copyright + SPDX-License-Identifier) in
the language's own comment syntax; a shebang line, where present, stays
first. The scope mirrors scratch/add_spdx.py's one-shot: the source roots
plus the root-level build/test entry points. Generated, vendored and
documentation files are out of scope.
"""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent.parent

EXTENSIONS = {".ts", ".tsx", ".js", ".css", ".py", ".rs", ".sql", ".sh", ".html"}
SKIP_DIRS = {
    "node_modules", "target", "gen", "dist", "__pycache__", "scratch",
    "archive-fixture", ".git", ".github", "docs", "public", "config",
    "data", "icons", "capabilities", ".vscode", ".pytest_cache",
}
SOURCE_ROOTS = ["src", "src-tauri/src", "src-tauri/tests", "scripts", "test", "database"]
ROOT_FILES = ["vite.config.ts", "eslint.config.js", "run_tests.sh", "index.html",
              "src-tauri/build.rs"]

COPYRIGHT_RE = re.compile(r"^.*Copyright 2026 C Lombard.*$", re.MULTILINE)
SPDX_RE = re.compile(r"^.*SPDX-License-Identifier: Apache-2\.0.*$", re.MULTILINE)


def source_files():
    seen = set()
    for root in SOURCE_ROOTS:
        base = ROOT / root
        if not base.is_dir():
            continue
        for path in sorted(base.rglob("*")):
            if not path.is_file() or path.suffix not in EXTENSIONS:
                continue
            if any(part in SKIP_DIRS for part in path.relative_to(ROOT).parts):
                continue
            if path not in seen:
                seen.add(path)
                yield path
    for name in ROOT_FILES:
        path = ROOT / name
        if path.is_file() and path not in seen:
            seen.add(path)
            yield path


FILES = sorted(source_files(), key=str)


def test_scope_is_not_empty():
    # a silently-empty scope would make the whole contract vacuous
    assert len(FILES) > 100


def test_every_source_file_carries_the_spdx_pair():
    missing = []
    for path in FILES:
        text = path.read_text(encoding="utf-8", errors="replace")
        # the header lives in the first lines (a shebang may precede it)
        head = "\n".join(text.splitlines()[:6])
        if not (COPYRIGHT_RE.search(head) and SPDX_RE.search(head)):
            missing.append(str(path.relative_to(ROOT)))
    assert not missing, "files missing the SPDX header: " + ", ".join(missing)


def test_spdx_line_is_a_comment_not_code():
    # the SPDX identifier must sit in a comment — a stray bare line would
    # be a syntax error in most languages and is never what we want
    for path in FILES:
        text = path.read_text(encoding="utf-8", errors="replace")
        line = next((ln for ln in text.splitlines()[:6]
                     if "SPDX-License-Identifier" in ln), None)
        assert line is not None, f"{path}: no SPDX line"
        stripped = line.strip()
        assert stripped.startswith(("//", "#", "--", "/*", "<!--")), \
            f"{path}: SPDX line is not a comment: {line!r}"
