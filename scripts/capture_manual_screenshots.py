#!/usr/bin/env python3
# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""capture_manual_screenshots.py — capture the WhoT manual screendumps.

Design: docs/screencapture-design.md (§ numbers below cite it). The single
reproducible entry point for (re-)capturing the ten slots of #419: a future
UI change only requires a re-run. It drives the built frontend against the
gui-mock harness (test/gui-mock) seeded from `sample/faces.db` — generated
pictures of not-real people — NEVER the private `data/faces.db`.

Invariants (screencapture-design §1):
  C1 privacy — the capture only ever opens `sample/faces.db`; the private
     database is never touched and no capture shows a real face or name.
  C2 capture mode is opt-in — the mock serves real image blobs only when the
     page URL carries `?images=1` (§2.2); this script's navigations carry it.
  C3 the script never touches `docs/manual/*.md` — placeholder insertion is
     a docs edit, not a script job (§3).
  C4 a failing recipe is reported, never fatal — each slot runs in isolation
     and the script exits 0 when every in-scope slot is captured or skipped.

Usage:
    python3 scripts/capture_manual_screenshots.py [--slots 1,3,4] [--list]
        [--out DIR] [--size WxH] [--port N]

Requirements: a current `npm run build`, `sample/faces.db` present (the
gitignored sample corpus), selenium + the system WebKitWebDriver/MiniBrowser,
a display (Xvfb/Xvnc per the gui-mock README), PIL for annotation.
"""
import argparse
import base64
import json
import pathlib
import socket
import subprocess
import sys
import time

REPO = pathlib.Path(__file__).resolve().parents[1]
GUI_MOCK = REPO / "test" / "gui-mock"
SAMPLE_DB = REPO / "sample" / "faces.db"
DEFAULT_OUT = REPO / "docs" / "manual" / "images"

sys.path.insert(0, str(GUI_MOCK))
from selenium.webdriver.common.by import By  # noqa: E402
from webkit_tester import WebKitTester  # noqa: E402

# --- the slot registry (§4) -------------------------------------------------
# name → (output file, recipe function). Slots 7 and 9 are out of scope
# (§5): 7 needs a recovery flow the mock does not emulate, 9 is the Lap
# app (a separate repo). They are listed so the report accounts for them.
SLOTS = {
    1: ("00-window-tour.png", "slot_window_tour"),
    2: ("01-import-pane-mid-import.png", "slot_import_mid"),
    3: ("01-review-pending-group.png", "slot_review_pending"),
    4: ("01-edit-dialog.png", "slot_edit_dialog"),
    5: ("01-export-numbered-legend.png", "slot_export_legend"),
    6: ("02-reimport-ticked.png", "slot_reimport_ticked"),
    7: ("03-recovered-pending.png", "slot_recovered_pending"),
    8: ("04-sidecar-report.png", "slot_sidecar_report"),
    9: ("04-lap-shared-copy.png", "slot_lap_shared"),
    10: ("05-reference-window.png", "slot_reference_window"),
}

# the five numbered areas of the whole-window tour (Ch. 0.3 / Ch. 5), in the
# order the manual's numbered list uses: 1 Top bar, 2 Left pane, 3 Centre
# pane, 4 Right pane, 5 Rule bar. CSS selectors locate each from the DOM.
AREA_SELECTORS = [
    ("topbar", ".topbar"),
    ("left", ".left"),
    ("centre", ".center-scroll"),
    ("right", ".right"),
    ("rulebar", ".rulebar"),
]

# slots 7 and 9 are out of scope (§5) — skipped with this reason
OUT_OF_SCOPE = {
    7: "recovery flow not emulated by the mock (screencapture-design §5)",
    9: "Lap is a separate application (screencapture-design §5)",
}


# --- pure helpers (covered by test/test_capture_manual.py) ------------------

def badge_positions(boxes):
    """Badge anchor for each area: the top-left corner inset by a margin.

    `boxes` maps area name → (x, y, w, h) in pixels. Returns a list of
    (label_index, cx, cy) in AREA_SELECTORS order, with the badge centre
    placed near each area's top-left corner so the number sits inside the
    area and reads in the manual's 1…5 order. Pure — no driver, no PIL.
    """
    inset = 14
    out = []
    for i, (name, _) in enumerate(AREA_SELECTORS, start=1):
        x, y, _w, _h = boxes[name]
        out.append((i, x + inset, y + inset))
    return out


def render_terminal(lines, out_path, bg=(24, 24, 28), fg=(220, 220, 224),
                    font_size=15, pad=18):
    """Render terminal text to a PNG (dark background, monospace).

    Slot 8 is not a GUI shot (§4): it is the stdout of
    `scripts/write_sidecars.py --check` rendered to an image. Pure-ish —
    writes a file via PIL; tested with a synthetic line list.
    """
    from PIL import Image, ImageDraw, ImageFont
    lines = [ln.rstrip() for ln in lines]
    try:
        font = ImageFont.truetype(
            "/usr/share/fonts/TTF/DejaVuSansMono.ttf", font_size)
    except OSError:
        font = ImageFont.load_default()
    line_h = font_size + 6
    width = max(320, max((len(ln) for ln in lines), default=0) *
                int(font_size * 0.62) + 2 * pad)
    height = max(line_h * (len(lines) + 1) + 2 * pad, 80)
    img = Image.new("RGB", (width, height), bg)
    draw = ImageDraw.Draw(img)
    y = pad
    for ln in lines:
        draw.text((pad, y), ln, font=font, fill=fg)
        y += line_h
    img.save(out_path)
    return out_path


def read_sidecar(path):
    """Load a snap_images.json sidecar; return {kind: {id: bytes}}.

    Mirrors the dump_snap.py --with-images format (§2.1): the file holds
    base64 strings keyed by kind and id; this decodes them to bytes. Tested
    against a synthetic sidecar.
    """
    data = json.loads(pathlib.Path(path).read_text())
    return {
        kind: {kid: base64.b64decode(b64) for kid, b64 in entries.items()}
        for kind, entries in data.items()
    }


# --- harness plumbing (§3) ---------------------------------------------------

def dist_is_current():
    """True when dist/index.html is not older than any frontend source."""
    dist_index = REPO / "dist" / "index.html"
    if not dist_index.exists():
        return False
    dist_mtime = dist_index.stat().st_mtime
    for rel in ("src", "index.html"):
        p = REPO / rel
        targets = [p] if p.is_file() else list(p.rglob("*"))
        for f in targets:
            if f.is_file() and f.stat().st_mtime > dist_mtime:
                return False
    return True


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def dump_sample(with_images=True):
    """Dump the sample corpus into the mock snapshot (+ blob sidecar)."""
    cmd = [sys.executable, str(GUI_MOCK / "dump_snap.py"),
           "--db", str(SAMPLE_DB), "--raw"]
    if with_images:
        cmd.append("--with-images")
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("dump_snap.py failed:\n" + r.stdout + r.stderr)
    return r.stdout.strip()


def start_server(port):
    """Start server.py; return the Popen (caller terminates it)."""
    proc = subprocess.Popen(
        [sys.executable, str(GUI_MOCK / "server.py"), str(port)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    deadline = time.time() + 10
    while time.time() < deadline:
        with socket.socket() as s:
            s.settimeout(0.3)
            try:
                s.connect(("127.0.0.1", port))
                return proc
            except OSError:
                time.sleep(0.2)
    proc.terminate()
    raise RuntimeError("mock server did not come up")


def fresh(t, url):
    """Fresh page load (clean mock state) + wait for ready and cards (§2.2:
    the URL carries ?images=1 so the mock serves real blobs)."""
    try:
        t.execute_script("localStorage.removeItem('whot.session.v1')")
    except Exception:
        pass
    t.navigate(url)
    t.execute_script("localStorage.removeItem('whot.session.v1')")
    t.navigate(url)
    deadline = time.time() + 30
    while time.time() < deadline:
        err = t.execute_script("return window.__MOCK_ERROR__ || null")
        if err:
            raise RuntimeError("mock error: " + err)
        if t.execute_script("return !!window.__MOCK_READY__"):
            break
        time.sleep(0.2)
    else:
        raise RuntimeError("mock never became ready")
    deadline = time.time() + 30
    while time.time() < deadline:
        n = t.execute_script(
            "return document.querySelectorAll('.face-card').length")
        if n:
            return n
        time.sleep(0.3)
    raise RuntimeError("no face cards rendered")


def find_area_box(t, selector):
    """Bounding box (x, y, w, h) of the first element matching selector."""
    el = t.find_element(By.CSS_SELECTOR, selector)
    r = el.rect
    return (r["x"], r["y"], r["width"], r["height"])


def annotate_with_boxes(src_png, out_png, boxes):
    """Draw numbered badges at the five area corners (1…5, §3 step 5)."""
    from PIL import Image, ImageDraw, ImageFont
    img = Image.open(src_png).convert("RGB")
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype(
            "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf", 16)
    except OSError:
        font = ImageFont.load_default()
    for idx, cx, cy in badge_positions(boxes):
        r = 13
        draw.ellipse((cx - r, cy - r, cx + r, cy + r),
                     fill=(230, 80, 60), outline=(255, 255, 255), width=2)
        label = str(idx)
        tw = draw.textlength(label, font=font)
        draw.text((cx - tw / 2, cy - 9), label, font=font,
                  fill=(255, 255, 255))
    img.save(out_png)
    return out_png


# --- recipes (§4) — each takes (t, url, out_path) and returns a note --------

def slot_window_tour(t, url, out):
    """Slot 1/10: whole window, five areas numbered 1–5."""
    fresh(t, url)
    tmp = out.with_suffix(".raw.png")
    t.screenshot(str(tmp))
    boxes = {name: find_area_box(t, sel) for name, sel in AREA_SELECTORS}
    annotate_with_boxes(str(tmp), str(out), boxes)
    tmp.unlink(missing_ok=True)
    return "whole window, areas 1–5 annotated"


def slot_reference_window(t, url, out):
    """Slot 10: whole window as slot 1 (one capture serves both, §4)."""
    return slot_window_tour(t, url, out)


def slot_review_pending(t, url, out):
    """Slot 3: Review view with a pending Unknown… group (§4).

    The default view is Review; the sample corpus carries Unknown4–Unknown9
    under `New`. The whole window is captured so the pending group's
    select-all box and face count are visible.
    """
    fresh(t, url)
    t.screenshot(str(out))
    return "Review view, pending Unknown groups visible"


def slot_edit_dialog(t, url, out):
    """Slot 4: the Edit dialog on a face (§4)."""
    fresh(t, url)
    t.find_element(By.CSS_SELECTOR, ".face-card .card-edit").click()
    time.sleep(0.6)
    t.screenshot(str(out))
    return "Edit dialog open on the first face"


def slot_import_mid(t, url, out):
    """Slot 2: import pane mid-import with Stop available (§2.3, §4).

    Seeds a roll dir, opens the import pane on it, starts a slow import, and
    captures while the run is still in progress.
    """
    fresh(t, url)
    # seed a roll dir the mock's scan_import_dir recognises, and slow the
    # scripted stream so the run is still going when the shot is taken
    t.execute_script(
        "window.__MOCK_ROLL_DIRS__ = {'/sample/aino': 14};"
        "window.__MOCK_IMPORT_LINE_MS__ = 4000;")
    # open the import pane: Rolls mode → the branch ⇩ trigger
    _open_rolls(t)
    _click_import_trigger(t)
    time.sleep(0.4)
    _start_import(t)
    time.sleep(1.0)  # a couple of lines in, run still going
    t.screenshot(str(out))
    return "import pane, run in progress, Stop visible"


def slot_reimport_ticked(t, url, out):
    """Slot 6: the same import pane with Re-import ticked (§4)."""
    fresh(t, url)
    t.execute_script(
        "window.__MOCK_ROLL_DIRS__ = {'/sample/aino': 14};"
        "window.__MOCK_IMPORT_LINE_MS__ = 4000;")
    _open_rolls(t)
    _click_reimport_trigger(t)  # routes open the pane with Re-import pre-checked
    time.sleep(0.4)
    t.screenshot(str(out))
    return "import pane, Re-import ticked"


def slot_export_legend(t, url, out):
    """Slot 5: annotated full-size view + export dialog, numbered legend (§4).

    Opens a face's full-image focus mode, opens the annotated-export dialog
    (FullImageBar ⤓), ticks "number the rectangles and add a name legend at
    the bottom", and captures the dialog showing the legend.
    """
    fresh(t, url)
    _open_full_image(t)
    _click_export_button(t)
    time.sleep(0.5)
    _tick_number_legend(t)
    time.sleep(0.4)
    t.screenshot(str(out))
    return "export dialog, numbered legend ticked"


def slot_sidecar_report(t, url, out):
    """Slot 8: terminal render of write_sidecars.py --check (§3 step 6, §4).

    Not a GUI shot — runs the sidecar writer's verify-only check against the
    sample pictures (with their sidecars) and the SAMPLE faces.db, and
    renders the per-picture stdout to a PNG. --faces-db always points at the
    sample corpus: the writer's default resolves to the private
    data/faces.db, which a capture must never open (§1).
    """
    r = subprocess.run(
        [sys.executable, str(REPO / "scripts" / "write_sidecars.py"),
         "--style", "darktable", "--check",
         "--faces-db", str(SAMPLE_DB),
         str(REPO / "sample" / "aino")],
        capture_output=True, text=True, cwd=str(REPO))
    lines = (r.stdout + r.stderr).splitlines() or ["(no output)"]
    render_terminal(lines, out)
    return "write_sidecars.py --check output rendered"


def slot_recovered_pending(t, url, out):
    raise _OutOfScope(OUT_OF_SCOPE[7])


def slot_lap_shared(t, url, out):
    raise _OutOfScope(OUT_OF_SCOPE[9])


class _OutOfScope(Exception):
    pass


# --- import/export/dialog interaction helpers (best-effort, §4) -------------

def _open_rolls(t):
    """Switch the left pane to the Rolls hierarchy view."""
    try:
        el = t.find_element(By.CSS_SELECTOR, ".nav button, .topbar button")
    except Exception:
        return
    # the Rolls nav tab — discovered at run time; no-op if absent
    for b in t.find_elements(By.CSS_SELECTOR, "button"):
        if (b.text or "").strip().lower() in ("rolls", "film roll", "rolls pane"):
            b.click()
            time.sleep(0.4)
            return


def _click_import_trigger(t):
    """Click the branch ⇩ (or header import) trigger that opens the pane."""
    for sel in (".roll-row button", "button[title*='import']",
                ".import-trigger", "button[title*='Import']"):
        els = t.find_elements(By.CSS_SELECTOR, sel)
        if els:
            els[0].click()
            time.sleep(0.4)
            return True
    return False


def _click_reimport_trigger(t):
    """Click the ⇩ / Re-import… route (opens the pane, Re-import pre-checked)."""
    for sel in ("button[title*='Re-import']", ".roll-row button",
                "button[title*='import']"):
        els = t.find_elements(By.CSS_SELECTOR, sel)
        if els:
            els[0].click()
            time.sleep(0.4)
            return True
    return False


def _start_import(t):
    """Press the import pane's start button."""
    for sel in (".import-actions button.ok", ".import-actions button",
                "button[title*='import' i]"):
        els = t.find_elements(By.CSS_SELECTOR, sel)
        if els:
            els[0].click()
            time.sleep(0.3)
            return True
    return False


def _open_full_image(t):
    """Open the first face's full-image focus mode (double-click the card)."""
    card = t.find_element(By.CSS_SELECTOR, ".face-card")
    from selenium.webdriver.common.action_chains import ActionChains
    ActionChains(t.driver).double_click(card).perform()
    time.sleep(0.6)


def _click_export_button(t):
    """Click the FullImageBar ⤓ (export annotated image) button."""
    els = t.find_elements(By.CSS_SELECTOR,
                         "button[title*='Export annotated']")
    if els:
        els[0].click()
        time.sleep(0.4)
        return True
    return False


def _tick_number_legend(t):
    """Tick 'number the rectangles and add a name legend at the bottom'."""
    dlg = t.find_element(By.CSS_SELECTOR, ".overlay .dialog")
    cbs = dlg.find_elements(By.CSS_SELECTOR, "input[type=checkbox]")
    for cb in cbs:
        labels = cb.find_elements(By.XPATH, "ancestor::label")
        parent_text = labels[0].text if labels else ""
        if "number the rectangles" in (parent_text or "") or \
                "name legend" in (parent_text or ""):
            cb.click()
            return True
    if cbs:
        cbs[0].click()  # best-effort: the only/first checkbox
        return True
    return False


# --- driver of the registry --------------------------------------------------

def run_slot(num, t, url, out_dir, size):
    fname, recipe = SLOTS[num]
    out = out_dir / fname
    t.set_window_size(*size)
    fn = globals()[recipe]
    try:
        note = fn(t, url, out)
        return (num, "CAPTURED", note, out)
    except _OutOfScope as e:
        return (num, "SKIPPED", str(e), None)
    except Exception as e:  # a failing recipe is reported, never fatal (C4)
        return (num, "FAILED", f"{type(e).__name__}: {e}", None)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--slots", default="all",
                    help="comma-separated slot numbers, or 'all'")
    ap.add_argument("--list", action="store_true", help="list the slots and exit")
    ap.add_argument("--out", default=str(DEFAULT_OUT),
                    help="output directory (default: docs/manual/images)")
    ap.add_argument("--size", default="1440x900", help="window size WxH")
    ap.add_argument("--port", type=int, default=0,
                    help="mock-server port (0 = a free port)")
    args = ap.parse_args()

    if args.list:
        for n, (fname, recipe) in sorted(SLOTS.items()):
            tag = "OUT-OF-SCOPE" if n in OUT_OF_SCOPE else "gui"
            print(f"  {n:>2}  {fname:<34} {tag}")
        return 0

    if not SAMPLE_DB.exists():
        sys.exit(
            f"{SAMPLE_DB} not found — the sample corpus is a gitignored local "
            "input directory (screencapture-design §1); populate sample/ first.")
    if not dist_is_current():
        sys.exit("dist/ is stale or missing — run `npm run build` first.")

    nums = (sorted(SLOTS) if args.slots == "all"
            else [int(x) for x in args.slots.split(",")])
    out_dir = pathlib.Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    size = tuple(int(x) for x in args.size.lower().split("x"))

    print(dump_sample(with_images=True))
    port = args.port or free_port()
    url = f"http://127.0.0.1:{port}/?images=1"  # §2.2: capture mode
    proc = start_server(port)
    results = []
    t = WebKitTester()
    try:
        t.start()
        for n in nums:
            num, status, note, out = run_slot(n, t, url, out_dir, size)
            results.append((num, status, note, out))
            loc = ""
            if out:
                try:
                    loc = f" → {out.relative_to(REPO)}"
                except ValueError:
                    loc = f" → {out}"
            print(f"  [{status}] slot {num}: {note}{loc}")
    finally:
        try:
            t.driver.quit()
        except Exception:
            pass
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()

    captured = sum(1 for r in results if r[1] == "CAPTURED")
    failed = sum(1 for r in results if r[1] == "FAILED")
    skipped = sum(1 for r in results if r[1] == "SKIPPED")
    print(f"\n{captured} captured, {skipped} skipped, {failed} failed "
          f"(of {len(results)})")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())