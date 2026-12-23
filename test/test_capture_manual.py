# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""Tests for scripts/capture_manual_screenshots.py (screencapture-design §3).

Run: python3 -m pytest test/test_capture_manual.py -q

Pure-function coverage only — the slot registry, the five-area selector
order, the annotation badge geometry, the terminal renderer and the blob
sidecar reader. No browser, no display, no database: the driver-dependent
recipes are exercised by the gui harness, not here. Skips cleanly when
selenium is unavailable (the script imports it at module load).
"""
from __future__ import annotations

import base64
import json
import sys
from pathlib import Path

import pytest

pytest.importorskip("selenium")  # the script imports selenium at module load

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import capture_manual_screenshots as cap  # noqa: E402


EXPECTED_FILES = {
    1: "00-window-tour.png",
    2: "01-import-pane-mid-import.png",
    3: "01-review-pending-group.png",
    4: "01-edit-dialog.png",
    5: "01-export-numbered-legend.png",
    6: "02-reimport-ticked.png",
    7: "03-recovered-pending.png",
    8: "04-sidecar-report.png",
    9: "04-lap-shared-copy.png",
    10: "05-reference-window.png",
}


def test_slot_registry_complete_and_named():
    """All ten slots of #419 are registered with the issue's file names."""
    assert set(cap.SLOTS) == set(EXPECTED_FILES)
    for num, (fname, _recipe) in cap.SLOTS.items():
        assert fname == EXPECTED_FILES[num]


def test_slot_recipes_resolve():
    """Every recipe name points at a real function in the module."""
    for _num, (_fname, recipe) in cap.SLOTS.items():
        assert callable(getattr(cap, recipe, None)), recipe


def test_out_of_scope_slots():
    """Slots 7 (recovery) and 9 (Lap) are the documented out-of-scope pair."""
    assert set(cap.OUT_OF_SCOPE) == {7, 9}
    for num, reason in cap.OUT_OF_SCOPE.items():
        assert reason.strip()


def test_five_area_selectors_in_manual_order():
    """The tour numbers areas 1–5: top bar, left, centre, right, rule bar."""
    names = [name for name, _sel in cap.AREA_SELECTORS]
    assert names == ["topbar", "left", "centre", "right", "rulebar"]
    assert all(sel.strip() for _name, sel in cap.AREA_SELECTORS)


def test_badge_positions_order_and_inset():
    """Badges run 1…5 in area order, inset from each area's top-left."""
    boxes = {
        "topbar": (0, 0, 1440, 48),
        "left": (0, 48, 300, 852),
        "centre": (300, 48, 840, 852),
        "right": (1140, 48, 300, 852),
        "rulebar": (0, 900, 1440, 40),
    }
    badges = cap.badge_positions(boxes)
    assert [idx for idx, _cx, _cy in badges] == [1, 2, 3, 4, 5]
    inset = 14
    for (idx, cx, cy), (name, _sel) in zip(badges, cap.AREA_SELECTORS):
        x, y, _w, _h = boxes[name]
        assert (cx, cy) == (x + inset, y + inset)


def test_render_terminal_writes_png(tmp_path):
    """The slot-8 renderer turns synthetic lines into a non-trivial PNG."""
    out = tmp_path / "report.png"
    cap.render_terminal(["written: a.jpg", "skipped: b.jpg", "(no output)"], out)
    assert out.exists()
    data = out.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n"  # PNG magic
    assert len(data) > 200


def test_read_sidecar_decodes_base64(tmp_path):
    """read_sidecar mirrors dump_snap --with-images and decodes to bytes."""
    sidecar = tmp_path / "snap_images.json"
    blob = b"\xff\xd8\xff\xe0fake-jpeg-bytes"
    sidecar.write_text(json.dumps({
        "face": {"1": base64.b64encode(blob).decode("ascii")},
        "thumb": {"7": base64.b64encode(b"thumb-bytes").decode("ascii")},
        "preview": {},
    }))
    decoded = cap.read_sidecar(sidecar)
    assert decoded["face"]["1"] == blob
    assert decoded["thumb"]["7"] == b"thumb-bytes"
    assert decoded["preview"] == {}


def test_dist_is_current_returns_bool():
    """The build-freshness gate returns a bool without raising."""
    assert isinstance(cap.dist_is_current(), bool)