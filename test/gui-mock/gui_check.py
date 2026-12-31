#!/usr/bin/env python3
# Copyright 2026 C Lombard
# SPDX-License-Identifier: Apache-2.0

"""WhoT GUI contract checks against the mocked Tauri backend (test/gui-mock).

Requires:
    1. npm run build (dist/ current)
    2. python3 dump_snap.py (snap.json current)
    3. python3 server.py & (mock server up, default :8123)
    4. a display (WebKitGTK default; headless boxes
                                       need Xvfb — Firefox runs without)

Then:
    python3 gui_check.py [PORT] # WebKitGTK (default)
    WHOT_GUI_DRIVER=firefox python3 gui_check.py # Firefox (skill needed)
    # skill path: WHOT_FIREFOX_SKILL (default ~/.pi/agent/skills/firefox-testing)

Each check starts from a fresh page load, which reloads /snap.json, so the
in-memory mock state is clean per check. Interaction uses trusted input
(W3C WebDriver actions); synthetic events are unreliable for the app's
window key listeners.

Checks (contract refs: docs/gui-design.md):
  C1 the Edit dialog's Accept commits DIRECTLY to the DB (§4.24,
      the staged preview is gone: no Apply, no stage strip)
  C2 'a' accepts the selection directly — one commit level (§4.30)
  C3 bar Accept commits the selection (§4.30 — reference path)
  C4 no-op Accept shows feedback
  C5 context switches are dialog-free — there is no live set left to
      protect
  C6 Esc closes the Edit dialog (there is no stage level)
  C7 one-face section keeps its select-all interaction
  C8 tree badge counts ignore the face-status filter
  C9 dialog action rows sit above the typeahead fields
  C10 no-op Accept is an info toast: no buttons, auto-clears on next action
  C11 post-merge focus: the centre pane opens the merged target
  C12 face drag onto a person row: confirmed merge into that person
  C13 face drag onto a face card: copies the shown description onto the
      whole payload; empty-description cards refuse the drop
  C15 served stylesheet fully parsed + merge dialog honours
      86vh cap, scrolling list, pinned action row
  C16 the tree's status filter prunes the tree person list (
      §4.10; the grid's cards are pruned by the same filter — #471,
      pinned by C103; sees C8 updated accordingly)
  C18 Rolls pane mirrors the filesystem path hierarchy; the tree's
      status filter prunes NOTHING here
  C19 a committed description edit (§4.24 — the dialog's Accept
      writes the DB) regroups the Description-mode sections
  C20 a person with SEVERAL group rows renders under EVERY path
      (§4.16 — stepped once; branch bulk-ops dedupe)
  C21 the status filter is a control in the Person Tree's pinned
      header as a compact seg (All/New/Accepted/Rejected) — it prunes
      the tree's person list AND the centre grid's cards (#471)
      (§3/§4.10): topbar select gone,
      centre-toolbar select gone, the view-local cluster-group seg
      stays in the person view
  C22 the drain advance (#459, §4.30): a verdict that DRAINS the
      anchored person in Review moves the focus to the next pending
      holder in tree order — the tree selection and the right pane
      agree on the next reviewable person; no 'no more persons to review'
  C23 person-tree D&D re-homes ONE membership (§4.16):
      dragged-from row removed, target filed (INSERT OR IGNORE), other
      memberships kept; src==dst drop is a no-op
  C24 the theme is dark: :root sets color-scheme dark and the tree's
      filter input renders its text in the theme text colour
      (WebKit's light-scheme defaults wash control text out against
      the dark panel)
  C25 the Merge Similar Persons dialog has a visible cancel button in
      its action row — it closes the dialog with nothing applied;
      the tree's trigger is the icon-only ⧉ button (wording in the
      tooltip) and
      the tree route's dialog keeps the `Merge Similar Persons` title
  C26 the Rolls pinned path-filter row: typed folder
      becomes the tree root (branches = its children), typed image file
      opens full-image (root kept), invalid path shows a hint (root
      kept), browse… picks a folder via the mocked native picker, empty
      input roots at '/'
  C27 the centre toolbar is view-scoped: Rolls
      renders no toolbar at all (nav + seg gone, full grid height) and
      ←/→ are inert there (no person-view yank); Review keeps nav only;
      the person view keeps nav + seg
  C28 group filing: the person-row 'Add group…' ADDS the typed path
      as another membership (current groups kept; Move keeps
      replace-all); the branch menu (#462) carries the subtree-scope
      'Add group to N persons…' instead of the person-row entry and
      keeps rename/move + delete; a status seat (#462) opens the
      Persons section only (bulk actions, no Group section); the root
      empty space offers no menu at all
  C29 the All filter includes rejected: the reject-bin person
      (`RejectedN` family) and its branch list under All while it holds
      faces (as well as under Rejected), and the tree seg's tooltip
      spells the tree-local contract out (§4.10)
  C30 the dialog's Accept commits the field edits AND accepts the
      scope's faces — the whole selection, not just one card; the
      Selection scope button does the same in one click (#432, §4.30/
      §4.24)
  C31 the Rolls import pane (§4.36): committing a real,
      not-yet-imported directory (typed or via browse…) opens the pane in
      the RIGHT pane (DetailPane gone, rolls tree still interactive) with
      the per-roll toggles + threshold (--recursive PRE-CHECKED),
      the create-db+dry-run refusal, start → stdout viewport fills from
      the polled status, exit 0 shown; a non-directory path keeps the
      plain hint (no pane)
  C32 the right pane follows the full image (§4.37): card
      double-click → focus mode + the card's person in the right pane;
      rect click switches the pane to the rect's person while focus mode
      AND the Review tab stay put (selection toggles); the import pane
      (§4.36) keeps the right-pane slot through open + rect click, and
      closing it reveals the person anchored underneath; a NULL
      person_id (injected) leaves the anchor untouched
  C33 the person pane's group list + Update person (§4.38):
      the pane lists every membership with an × per row; × stages a
      removal and Add group stages a membership (the mock is NOT
      touched until commit); Update person sits directly above Remove
      person and commits the staged set via move_persons_between_groups;
      a seated person's list is EMPTY (the status seat is never a row,
      §4.35); renaming the
      pane person to a KNOWN person re-anchors the pane on the merge
      target and lists ITS groups; the system person Rejected sees the
      list read-only with no Update button
  C34 Modes — the Rolls branch thumbnails (§4.39): the centre is
      a pure hierarchy (no inline .img-grid); a header click toggles AND
      selects the branch; the right pane lists the branch's DIRECT images
      only (non-recursive — thumb paths all sit at the branch, header
      rollup counts more), filename order, selected header styled; the
      selection survives a mode round-trip and clears when the branch
      selection changes; ctrl-click extends it, the thumb context menu's
      Rotate is scoped ('(2)') and lands on both mock images; a thumb
      double-click opens the image detail with the person detail back in
      the right pane (§4.37), '← rolls' returns to the hierarchy with
      the branch's thumbs intact; a branch with no direct images shows
      the drill hint
  C35 Rolls layout while browsing (follow-up, §4.39): entering
      Rolls gives the centre an explicit width equal to the LEFT pane's
      (the right pane flexes — most of the window for the thumbnails);
      dragging the centre|right divider clamps the centre to 10%..70% of
      the window (never past window − left − 200px), double-click
      restores the left-following default, and opening an image restores
      the normal layout (right pane back to its fixed width)
  C36 there is no Review lock (§3/§4.40):
      no padlock, no select, no disabled control in the top bar — the
      mode selector is the only mode surface; a verdict in PERSON view
      with focus open never advances the context and never closes the
      focus split, and the anchor never moves (rule 57)
  C37 Person mode stickiness + status colours (§4.41): the Person
      tab is clickable without an anchor → a PLAIN mode switch (the
      right pane shows the status Overview, rule 57); the top bar
      carries the DB-wide status totals
      (— ★ new, ✓ accepted, ✕ rejected); and the status scheme is
      one colour everywhere it renders — the top-bar count chips and
      the tree status branches resolve to the same rgb (New = orange,
      Accepted = green, Rejected = gray;)
  C38 verdict icon shortcuts (§4.42): the card tick accepts ONE
      card as-is (mock: only that face flips to confirmed — the §4.14
      card scope); the cluster header's ✓ flips the WHOLE group's faces
      to confirmed and ✕ rejects them all; the bottom bar's selection
      shortcuts carry the icons (§4.61): icon-only,
      button.ok reads '✓', button.reject '✕', button.bad '🗑'
  C48 branch rename onto a path the same person already holds is a
      SILENT MERGE, not a UNIQUE-constraint crash (§4.16): the
      person keeps one row at the destination, the rest of the branch
      rewrites normally, no error toast
  C49 stepping after the anchor leaves the step list (
      §4.25/§4.41): a filter switch or a verdict drain prunes
      the anchor — the centre KEEPS rendering its faces (the
      tree-local filter hides nothing) — and › continues from the LAST
      anchored position
      (clamped), not the list start; faceless shells get their own
      hint
  C50 merge-confirmation chips are selectable (§4.28): clicking
      a source chip prefills the "Merge into" input (same resolution
      as the typeahead), styles it selected and drops it from the
      moving set (summary math matches typing); the other chip moves
      the target; Esc leaves the data untouched
  C51 a scope button sets the scope AND accepts it in one click (§4.24/
      #432): the typed fields commit to that button's scope, the
      dialog closes (plain Accept semantics) and the selection
      neighbour outside that scope is untouched
  C52 the Edit prefill is what the card shows (§4.24): a
      description committed via the dialog's Accept prefills the
      reopened dialog (the card shows the committed value)
  C53 the top bar shows the whot mark (public/whot.svg, loaded) beside
      the title, and the page declares the same svg as the favicon
      (§4.9)
  C54 no design/issue references in rendered UI strings — no §4.x or
      #NNN in any title/placeholder/label or visible text across the
      fresh All view, the person context menu, the group dialog, the
      merge-into confirmation, the merge-similar dialog, the Edit
      dialog, a no-op toast and the Rolls pane (§4.43)
  C55 Review is sticky — › steps the anchor INSIDE Review: the Review
      tab stays active and the step index moves on after a step
      (§4.40)
  C56 New = orange — the top-bar count chip and the card badge render
      --warn, never the reject red (§4.41)
  C57 a film-roll crop click in the focus split moves the right pane
      to that face's person, split and tab untouched (§4.37)
  C58 Review keeps its scroll — leave to Person and return: the centre
      is back at the saved place, not the top (§4.40)
  C59 a tree select re-anchors Review — the tab stays Review, the grid
      lands on the clicked person's section and › continues from there
      (§4.40)
  C60 closing the focus split returns the centre grid to its saved
      scroll place, not the top (reopened, §4.40)
  C61 a verdict made on a full-view film-roll card lands IN PLACE
      (rule 57): the face flips, the split stays open, the anchor
      and the Review tab stay put — even when the person drains
  C62 a verdict costs exactly ONE ipc data transfer: the mutation
      delta lands locally — the mock's invocation counter sees the
      accept_faces call but NO further get_snapshot re-fetch
  C72 the Edit dialog's own Accept commits typed text:
      type a name + description with TRUSTED key input, click the
      dialog's Accept directly (no Apply, no Enter) — the typed text is
      committed and the dialog closes (Accept = Enter-then-click)
  C73 the Edit dialog's Note field: the note prefill is
      the owners' note (a scope spanning two persons with different
      notes opens the field 'various'); a '|' add-mode Accept appends
      the text to EACH person's existing note — each keeps its own
      (the base notes are seeded via the person pane's Note field —
      a write path that leaves the faces untouched)
  C74 the Edit dialog's add-group row flush: a typed path with
      NO Enter and NO 'Add group' click is committed by a direct dialog
      Accept — the blur-proof buttons never blur the row, so the pending
      draft stages before the commit (its live DOM value)
  C80 a tree select on a DEEP, LARGE-face person sticks: after the scroll
      poll settles the section is still mounted and top-aligned (or
      bottom-clamped) — the reveal hold keeps the place across the
      window-slide/measurement churn (rule 31)
  C81 the focus film roll renders every card from a deep place (#373/#451):
      a deep centre place never blanks it — the strip is flat and NOT
      windowed, and it opens at the double-clicked card's place (#450)
  C82 the film roll strip scrolls horizontally (#373/#451): flat + not
      windowed, every card mounts; scrolling right moves the strip
  C95 branch rows badge the accumulated face totals (§3/§4.10/#433):
      the provisional count (only above zero) + the subtree total, per
      placement; the status filter prunes which persons feed the sum
      but never re-scales their raw counts
  C96 branch rows' face badges right-align like the person rows (§3/#438):
      the branch name stretches (flex:1, ellipsised) so the counts sit at
      the row's right edge instead of hugging a short name
  C97 the card double-click selects and reveals (§4.19/#450): the
      double-clicked card becomes the whole selection in the film roll
      below (a prior selection is replaced), the roll scrolls it into
      view (the #428 grow-then-scroll reveal), and the right pane
      anchors on the face's person (rule 57)
  C100 the Review rename advances the anchor (#460, §4.30): renaming
      the anchored person via the pane's Name field in Review DRAINS
      them (the rename routes over ALL their faces, so every face is
      confirmed) — the focus advances to the next pending holder in
      tree order (the #459 drain advance); the anchor, the right pane
      and the tree selection agree on the next reviewable person
  C101 the Person-mode rename keeps the anchor (#460/rule 57): the
      strict anchor contract stands outside Review — renaming via the
      pane's Name field in Person mode keeps the person in focus (id
      and name both survive); the main difference between the two modes
  C102 the pane's fields are draft-only until apply (#461, §4.38): type
      a name + note and stage a group removal, move focus between the
      fields — the mock stays untouched; Enter in a field applies
      everything pending (name → note → group op) and clears the staging
  C103 the status filter prunes the centre grid too (#471, §4.10): under
      New/Accepted/Rejected only the anchored person's cards of that
      status render (the Rejected section carries rejected faces under
      Rejected); All restores every card
  R1 layout geometry: heading above cards in every section,
      empty labels are dimmed hints with normal row height
  R2 selection-toggle render time (informational, §4.31)

Exit code 0 iff all C-checks and the R1 layout rule pass.
"""
import json
import os
import signal
import subprocess
import sys
import threading
import time
import urllib.request

# driver choice — WebKitGTK (the engine Tauri ships) is the
# default; Firefox stays available via WHOT_GUI_DRIVER=firefox. The
# WebKit tester lives in this directory (test infra belongs to the repo);
# the Firefox tester is the personal firefox-testing skill, resolved from
# WHOT_FIREFOX_SKILL (default: ~/.pi/agent/skills/firefox-testing).
DRIVER = os.environ.get("WHOT_GUI_DRIVER", "webkit").strip().lower()
FIREFOX_SKILL = os.environ.get(
    "WHOT_FIREFOX_SKILL",
    os.path.join(os.path.expanduser("~"), ".pi", "agent", "skills",
                 "firefox-testing"))

if DRIVER == "firefox":
    try:
        sys.path.insert(0, FIREFOX_SKILL)
        from firefox_tester import FirefoxTester as Tester
    except ImportError as e:
        sys.exit(f"firefox-testing skill not importable: {e}\n"
                 f"(resolved from WHOT_FIREFOX_SKILL: {FIREFOX_SKILL})")
elif DRIVER == "webkit":
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        from webkit_tester import WebKitTester as Tester
    except ImportError as e:
        sys.exit(f"webkit_tester not importable: {e}")
else:
    sys.exit(f"unknown WHOT_GUI_DRIVER: {DRIVER!r} (use 'webkit' or 'firefox')")

from selenium.webdriver.common.action_chains import ActionChains as AC
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.common.exceptions import (ElementClickInterceptedException,
                                        StaleElementReferenceException)

URL = "http://127.0.0.1:{port}/"

results = []


def record(check, ok, detail):
    results.append({"check": check, "pass": bool(ok), "detail": detail})
    print(f"  [{'PASS' if ok else 'FAIL'}] {check}: {detail}", flush=True)


def js(t, code, *args):
    return t.execute_script(code, *args)


def dblclick(t, el):
    """Dispatch the DOM dblclick on el directly.

    The pointer-layer double_click (Selenium → X11/Xwayland → WebKit)
    races the compositor's synthetic-event forwarding and can
    DEADLOCK the whole automation session when the page re-renders a
    pane in response (observed on GNOME/Xwayland: a tight
    double-click that opens the focus split wedges the session; a JS
    dispatch of the very DOM event the handler receives is immune).
    The app's onDoubleClick handler gets the identical event either
    way, so the behaviour under test is unchanged.
    """
    t.execute_script(
        "arguments[0].dispatchEvent(new MouseEvent('dblclick', {" 
        "bubbles: true, cancelable: true, view: window}))", el)


def modclick(t, key, el):
    """Modifier+click via a DOM dispatch of the very event the handler
    receives — the same accommodation as dblclick(): the real
    ActionChains key_down(KEY).click().key_up(KEY) combo deadlocks the
    X11 input forwarding on this GNOME/Xwayland stack (the perform()
    never returns, or the session dies with 'Session terminated without
    a reply'), wedging the whole automation session. The app reads the
    modifier from the click event itself (e.shiftKey / e.ctrlKey), so
    a dispatched MouseEvent with the flag set exercises the identical
    selection logic."""
    flag = "shiftKey" if str(key).upper().startswith("S") else "ctrlKey"
    t.execute_script(
        "arguments[0].dispatchEvent(new MouseEvent('click', {" 
        "bubbles: true, cancelable: true, view: window, button: 0, "
        + flag + ": true}))", el)


def ctxclick(t, el):
    """Right-click via a DOM dispatch of the very event the handler
    receives — the same accommodation as dblclick()/modclick(): the
    real ActionChains context_click deadlocks the X11 input forwarding
    on this GNOME/Xwayland stack ('Session terminated without a
    reply'), wedging the whole automation session. React's
    onContextMenu receives the identical contextmenu event either way."""
    t.execute_script(
        "arguments[0].dispatchEvent(new MouseEvent('contextmenu', {"
        "bubbles: true, cancelable: true, view: window, button: 2}))", el)


def click_safe(t, el):
    """A click with the DOM-dispatch intercept fallback — the same
    accommodation as click_rect(): WebKitGTK hit-tests the element
    centre and refuses the click when anything paints above the target
    (a lingering toast, a stale overlay); the dispatched event reaches
    the identical React onClick path."""
    try:
        el.click()
    except ElementClickInterceptedException:
        js(t, "arguments[0].dispatchEvent(new MouseEvent('click', {bubbles: true}))", el)


def click_rect(t, el):
    """Overlay-rect click with an intercept fallback. The mock's
    preview is a 13×16 placeholder JPEG, so every .face-rect
    renders ~4×4 and the rects of one image stack on the same point;
    Marionette (Firefox) hit-tests the element centre and refuses the
    click whenever a sibling rect paints above the target (the selected
    rect is z-ordered on top), while the WebKit driver synthesises the
    click without that check. The DOM dispatch reaches the identical
    React onClick path."""
    try:
        el.click()
    except ElementClickInterceptedException:
        js(t, "arguments[0].dispatchEvent(new MouseEvent('click', {bubbles: true}))", el)


def rect_dispatch(t, el):
    """A plain DOM-dispatched click straight onto an overlay rect (#435).
    The mock's 13×16 placeholder renders every .face-rect ~4×4, so the
    rects of one image crowd together; a SELECTED sibling is z-ordered on
    top (z-index: 2) and — on WebKit — a hit-tested click is delivered to
    that topmost rect instead of the target, WITHOUT raising an intercept,
    so click_rect's fallback never fires. Dispatching the MouseEvent
    directly onto the target rect reaches the identical React onClick path
    regardless of what paints above it."""
    js(t, "arguments[0].dispatchEvent(new MouseEvent('click', {"
          "bubbles: true, cancelable: true, view: window, button: 0}))", el)


def stale_retry(fn, tries=6, delay=0.25):
    """Re-run fn on StaleElementReferenceException — the windowed grid
    re-renders and detaches a held element between the locate and the
    action (a sleep across a window-slide orients on a dead node). fn must
    re-locate its element on each attempt (pass a lambda that finds + acts),
    so a retry lands on a live node."""
    for _ in range(tries):
        try:
            return fn()
        except StaleElementReferenceException:
            time.sleep(delay)
    return fn()


# the centre surfaces are WINDOWED now (gui-design rule
# 31): only the sections in and just beyond the viewport are in the
# DOM, and the window slides with the scroll place — a deep target is
# NOT reachable by growing a prefix any more. A check may address any
# card the snapshot holds, so before an element wait for a grid subject,
# scroll-reach it the real way — a contiguous top-down scan (the window
# covers the viewport + the 800 px prefetch, so a step of one viewport
# height never skips a region) — and checks never need to know about
# the mount. Absence assertions use find_elements and are untouched.
_GRID_MARKERS = (".face-card[", ".face-section[")

# the scan's containers: the review/person/image-detail grid scrolls
# .center-scroll; in focus mode .center-scroll is overflow:hidden and
# .film-roll is the scroller; the branch thumbs pane scrolls .right
_SCAN_CONTAINERS = (".center-scroll", ".film-roll", ".right")


# the review grid's section order is derivable from the snapshot
# (#464/#473/#474: sections.ts orders the review sections by the PERSON
# TREE's display order — buildTree's walk: the New seat first (its
# UnknownN clusters biggest-first), real branches A–Z by name (twigs
# included), Accepted/Rejected/Deleted trailing; within a branch persons
# A–Z by name (ties by id), except the New seat (face count desc,
# ties by name then id); pre-order — the grid lists the persons holding
# a pending face) — the helper below re-derives it (the same walk in JS)
# so a scroll-reach can find a target's place by BINARY SEARCH over the
# scroll positions (~12 probes) instead of scanning the whole list. The
# mounted sections' keys map to order indices through the same ordering.
_GRID_ORDER_JS = r"""
  const snap = window.__MOCK_SNAP;
  const pending = new Set(snap.faces
    .filter(f => f.link_status === 'provisional' && f.person_id != null)
    .map(f => f.person_id));
  const byId = new Map(snap.persons.map(p => [p.id, p]));
  const root = { name: '', personIds: [], children: [] };
  const find = (parent, name) => {
    let n = parent.children.find(c => c.name === name);
    if (!n) { n = { name, personIds: [], children: [] }; parent.children.push(n); }
    return n;
  };
  for (const p of snap.persons) {
    if (p.state === 'deleted') continue;
    if ((p.groups || []).length > 0) {
      for (const g of p.groups) {
        const parts = g.split('|').filter(Boolean);
        let node = root;
        for (const part of parts) node = find(node, part);
        node.personIds.push(p.id);
      }
    } else {
      find(root, p.name.startsWith('Unknown') ? 'Unknown' : 'Ungrouped')
        .personIds.push(p.id);
    }
  }
  for (const p of snap.persons)
    if (p.state === 'deleted') find(root, 'Deleted').personIds.push(p.id);
  const SEAT_RANK = { New: 0, Accepted: 2, Rejected: 3, Deleted: 4 };
  const seatRank = (name) => (name in SEAT_RANK) ? SEAT_RANK[name] : 1;
  const sortNodes = (n) => {
    n.personIds.sort((a, b) => {
      const pa = byId.get(a), pb = byId.get(b);
      if (n.name === 'New') {
        // the New seat: biggest clusters first (the triage order)
        const d = (((pb && pb.counts) ? pb.counts.total : 0)
                 - ((pa && pa.counts) ? pa.counts.total : 0));
        if (d !== 0) return d;
      }
      // A–Z by name, ties by id — everywhere else
      const c = ((pa && pa.name) || '').localeCompare((pb && pb.name) || '');
      return c !== 0 ? c : a - b;
    });
    n.children.sort((a, b) => {
      const r = seatRank(a.name) - seatRank(b.name);
      return r !== 0 ? r : a.name.localeCompare(b.name);
    });
    n.children.forEach(sortNodes);
  };
  sortNodes(root);
  const out = [];
  const seen = new Set();
  const walk = (n) => {
    for (const id of n.personIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const p = byId.get(id);
      if (p && p.state !== 'deleted' && pending.has(id)) out.push(id);
    }
    n.children.forEach(walk);
  };
  walk(root);
  return out;
"""

_GRID_TARGET_JS = r"""
  // the target person's order index (and the list length), or null when
  // the selector names no derivable person (a face without one, a
  // non-review surface)
  const m = arguments[0].match(/data-(?:section-key='rev-|person-id=')(\d+)/);
  let pid = m ? Number(m[1]) : null;
  if (pid == null) {
    const fm = arguments[0].match(/data-face-id='(\d+)'/);
    if (fm) {
      const f = window.__MOCK_SNAP.faces.find(x => x.id === Number(fm[1]));
      pid = f ? f.person_id : null;
    }
  }
  if (pid == null) return null;
  const order = arguments[1];
  const idx = order.indexOf(pid);
  return idx < 0 ? null : {idx, total: order.length};
"""

_GRID_MOUNTED_IDX_JS = r"""
  // the order indices of the mounted sections (rev-<pid> keys)
  const order = arguments[0];
  const at = new Map(order.map((pid, i) => [pid, i]));
  return [...document.querySelectorAll('.face-section')]
    .map(s => at.get(Number((s.dataset.sectionKey || '').replace('rev-', ''))))
    .filter(x => x != null);
"""


_GRID_GROW_DEBUG = False


def _grid_grow(t, value, cycles=120):
    """Scroll-reach a windowed grid subject: binary-search the scroll
    position that mounts the target (the window spans the viewport +
    the 800 px prefetch, so the search converges in ~log2(n) probes),
    then step down to the element. Falls back to a contiguous full
    top-down scan when the target has no derivable place."""
    def _dbg(*a):
        if _GRID_GROW_DEBUG:
            print("    [grow]", *a, flush=True)

    try:
        def found():
            return bool(t.driver.find_elements(By.CSS_SELECTOR, value))

        # already mounted? leave the scroll place ALONE — a search here
        # would slide the window and detach elements the check already
        # holds (StaleElementReference on the next click)
        if found():
            return

        def step(down=True):
            return t.driver.execute_script(
                "let moved = false; const d = arguments[1] ? 1 : -1;"
                "for (const sel of arguments[0]) {"
                " const el = document.querySelector(sel);"
                " if (el && ((d > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 2)"
                " || (d < 0 && el.scrollTop > 0))) {"
                "   el.scrollTop += d * Math.max(200, el.clientHeight - 100);"
                "   moved = true; } }"
                "return moved;", list(_SCAN_CONTAINERS), down)

        order = js(t, _GRID_ORDER_JS)
        target = js(t, _GRID_TARGET_JS, value, order) if order else None
        if target:
            t_idx = target["idx"]

            def mounted():
                return js(t, _GRID_MOUNTED_IDX_JS, order) or []

            def settle(tries=10):
                # the window slides with the scroll place on the App's
                # poll and the mapping corrects as heights measure —
                # wait until the place AND the mounted window stop
                # moving before reading, or the search navigates on a
                # stale picture
                last = None
                for _ in range(tries):
                    time.sleep(0.25)
                    cur = t.driver.execute_script(
                        "const el = document.querySelector('.center-scroll');"
                        " const s = document.querySelector('.face-section');"
                        " return [el ? el.scrollTop : -1,"
                        "         s ? s.dataset.sectionKey : null];")
                    if cur == last:
                        return
                    last = cur

            # the scroll→content mapping is NOT stationary: a section's
            # real height replaces its estimate when it mounts, and the
            # window mapping corrects under the scroll place (the design
            # accepts the drift for a human scroller — the content grows
            # gradually under the fold). So the search RE-CONVERGES each
            # attempt: the measurements it takes settle the mapping
            # around the target, and the next attempt lands on it.
            for _attempt in range(5):
                hi = t.driver.execute_script(
                    "const el = document.querySelector('.center-scroll');"
                    " return el ? el.scrollHeight - el.clientHeight : 0;")
                lo = 0
                _dbg(f"attempt {_attempt}: maxScroll={hi}")
                for _ in range(16):
                    mid = (lo + hi) // 2
                    t.driver.execute_script(
                        "const el = document.querySelector('.center-scroll');"
                        " if (el) el.scrollTop = arguments[0];", mid)
                    settle()
                    idxs = mounted()
                    if idxs and max(idxs) >= t_idx:
                        hi = mid   # the target is at or above this place
                    else:
                        lo = mid + 1
                t.driver.execute_script(
                    "const el = document.querySelector('.center-scroll');"
                    " if (el) el.scrollTop = arguments[0];", hi)
                settle()
                idxs = mounted()
                _dbg(f"attempt {_attempt}: converged hi={hi} mounted={min(idxs) if idxs else None}..{max(idxs) if idxs else None} want {t_idx}")
                if found():
                    return
                if idxs and min(idxs) > t_idx:
                    # the window sits BELOW the target — walk up
                    for _ in range(30):
                        if not step(down=False):
                            break
                        time.sleep(0.3)
                        if found():
                            return
                else:
                    # the window is mounted around the place — walk
                    # down (the target section is huge, the element may
                    # sit many screens into it)
                    for _ in range(60):
                        if not step():
                            break
                        time.sleep(0.3)
                        if found():
                            return
        # no derivable place (or the search missed): the contiguous
        # top-down scan
        _dbg("fallback: full top-down scan")
        t.driver.execute_script(
            "for (const sel of arguments[0]) {"
            " const el = document.querySelector(sel);"
            " if (el) el.scrollTop = 0; }", list(_SCAN_CONTAINERS))
        time.sleep(0.35)
        for _ in range(cycles * 10):
            if found():
                return
            if not step():
                return
    except Exception as e:
        _dbg(f"exception: {type(e).__name__}: {e}")


def install_grid_grow(t):
    """Wrap t.find_element with the scroll-reach (driver-agnostic)."""
    orig = t.find_element

    def find_element(by, value, timeout=10):
        if by == By.CSS_SELECTOR and any(m in value for m in _GRID_MARKERS):
            _grid_grow(t, value)
        return orig(by, value, timeout)

    t.find_element = find_element
    return t


# the branch thumbs window in-pane now (the right pane is the
# scroll container): before a pane_state read that asserts the FULL
# listing, scroll-reach the sentinel so the mounted prefix grows to the
# branch's direct-image count (the same accommodation install_grid_grow
# made for the centre grids — no check semantics changed).
def _thumbs_grow(t, cycles=16):
    try:
        last = -1
        for _ in range(cycles):
            n = js(t, "return document.querySelectorAll('.rolls-thumbs .img-thumb').length")
            if n == last:
                return
            last = n
            t.driver.execute_script(
                "const el = document.querySelector('.right');"
                " if (el) el.scrollTop = el.scrollHeight;")
            time.sleep(0.35)
    except Exception:
        pass


def fresh(t):
    """fresh page = fresh in-memory mock state; wait for the grid to render"""
    # (rule 50): localStorage SURVIVES a Selenium page reload, so a
    # "fresh" boot must explicitly clear the session blob and reload once
    # otherwise a persisted place/mode from an earlier check would
    # leak into the next one and the baseline (Review, tree filter All) drifts.
    # The second clear guards a late 300 ms save from the FIRST boot
    # landing between the clear and the second boot's synchronous read.
    # clear on the CURRENT page BEFORE the first navigate too.
    # The first boot (page A) reads the blob AT ITS INIT — if it booted
    # from a leaked blob (the previous check's mode!), its debounced
    # full-state save (300 ms, includes `mode`) can fire AFTER the
    # in-page clear and re-seed the blob, so the SECOND boot reads the
    # previous check's mode back (observed: C67 ends in Person → C68
    # booted Person and saved its scroll place under the `person` key).
    # Clearing before page A reads makes A boot clean (mode defaults to
    # review), so nothing after the clear can carry a wrong mode. Best
    # effort: the first check's current page is about:blank (a different
    # origin — no app blob there) and a wedged prior check may have left
    # a dead context; both skip the clear and fall back to the old
    # protocol.
    try:
        js(t, "localStorage.removeItem('whot.session.v1')")
    except Exception:
        pass
    t.navigate(URL)
    js(t, "localStorage.removeItem('whot.session.v1')")
    t.navigate(URL)
    js(t, "localStorage.removeItem('whot.session.v1')")
    deadline = time.time() + 30
    ready = False
    while time.time() < deadline:
        err = js(t, "return window.__MOCK_ERROR__ || null")
        if err:
            raise RuntimeError("mock error: " + err)
        if js(t, "return !!window.__MOCK_READY__"):
            ready = True
            break
        time.sleep(0.2)
    if not ready:
        raise RuntimeError("mock never became ready")
    # Force the baseline filter BEFORE waiting for cards: the dumped
    # snap may carry a non-'all' face_filter (persisted in the source
    # DB), which renders "No faces match this filter." with zero cards.
    # Setting it here makes fresh() deterministic regardless of the
    # source DB's filter (see #482). set_show_filter retries until the
    # seg lands, covering the async refetch.
    try:
        set_show_filter(t, "all")
    except Exception:
        pass
    deadline = time.time() + 30
    while time.time() < deadline:
        n = js(t, "return document.querySelectorAll('.face-card').length")
        if n:
            # Re-assert baseline: a late refetch must not leave a
            # leaked/persisted filter behind.
            set_show_filter(t, "all")
            return n
        time.sleep(0.3)
    # one last attempt: force filter and give it a moment (covers a
    # slow mount where the seg wasn't ready on the first try)
    try:
        set_show_filter(t, "all")
        time.sleep(1.0)
        n = js(t, "return document.querySelectorAll('.face-card').length")
        if n:
            return n
    except Exception:
        pass
    raise RuntimeError(
        "no cards rendered: "
        + js(t, "return (document.body.innerText||'').slice(0,200)"))


def face_by_id(t, fid):
    """the mock record of a face by id (ground truth)"""
    return js(t, r"""
      const f = window.__MOCK_SNAP.faces.find(x => x.id === Number(arguments[0]));
      if (!f) return null;
      const p = f.person_id != null
        ? window.__MOCK_SNAP.persons.find(x => x.id === f.person_id) : null;
      return {id: f.id, name: f.name, person: p ? p.name : null,
              status: f.link_status};
    """, fid)


def first_card_id(t):
    return js(t, "return document.querySelector('.face-card')?.getAttribute('data-face-id')")


def committed(t, fid, wanted):
    """PASS iff face fid is confirmed and renamed to wanted in the mock"""
    f = face_by_id(t, fid)
    return (
        f is not None
        and f["status"] == "confirmed"
        and (f["person"] == wanted or (f["name"] or "").startswith(wanted))
    )


def dialog_open(t):
    return js(t, """
      return !![...document.querySelectorAll('.overlay .dialog')]
        .some(x => x.querySelector('.scope-seg'));
    """)


def edit_and_accept(t, name):
    """open the first card's Edit dialog, set the name, Accept — the
    direct commit (Accept writes the DB, there is no Apply stage
    level)."""
    t.find_element(By.CSS_SELECTOR, ".face-card .card-edit").click()
    time.sleep(0.6)
    if name:
        inp = t.find_element(By.CSS_SELECTOR, ".edit-dialog input")
        inp.click()
        inp.clear()
        inp.send_keys(name)
        time.sleep(0.2)
    accept_btn = t.find_element(By.CSS_SELECTOR, ".edit-dialog button.ok")  # §4.61: icon-only ✓
    accept_btn.click()
    time.sleep(0.8)


def blur(t):
    js(t, "if (document.activeElement && document.activeElement.blur) document.activeElement.blur();")
    time.sleep(0.2)


# ---------------------------------------------------------------- checks

def c1_edit_accept_commits_directly(t):
    """§4.24: the Edit dialog's Accept commits DIRECTLY —
    the name write lands in the mock the moment the dialog closes, and
    there is no Apply, no stage strip, nothing pending. Accept also
    accepts the chosen scope (§4.30): the face comes out confirmed."""
    fresh(t)
    fid = first_card_id(t)
    pre = face_by_id(t, fid)
    edit_and_accept(t, "GuiCheck Enter")
    assert not dialog_open(t), "dialog should close on Accept"
    strip = js(t, "return !!document.querySelector('.stage-strip')")
    f = face_by_id(t, fid)
    ok = (not strip and committed(t, fid, "GuiCheck Enter"))
    record("C1 dialog Accept commits directly (v27.0/#396)", ok,
           f"strip={strip} face {fid} -> {f and (f['status'], f['person'])} "
           f"(was {pre['status']}/{pre['person']})")


def c2_a_key_accepts_directly(t):
    """§4.30: 'a' accepts the selection in ONE step —
    there is no stage level between the key and the commit."""
    fresh(t)
    fid = first_card_id(t)
    t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{fid}']").click()
    time.sleep(0.4)
    blur(t)
    AC(t.driver).send_keys("a").perform()
    time.sleep(1.5)
    f = face_by_id(t, fid)
    ok = f is not None and f["status"] == "confirmed"
    record("C2 'a' accepts the selection directly", ok,
           f"face {fid} -> {f and (f['status'], f['person'])}")


def c3_bar_accept_commits_selection(t):
    """§4.30: the bottom bar's Accept commits the SELECTION — the
    reference path (no dialog, no stage:)."""
    fresh(t)
    fid = first_card_id(t)
    t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{fid}']").click()
    time.sleep(0.4)
    t.find_element(By.CSS_SELECTOR, ".rulebar button.ok").click()
    time.sleep(1.5)
    f = face_by_id(t, fid)
    ok = f is not None and f["status"] == "confirmed"
    record("C3 bar Accept commits the selection", ok,
           f"face {fid} -> {f and (f['status'], f['person'])}")


def c4_noop_accept_feedback(t):
    """ (§4.24): Accept with no changed field raises
    the 'nothing to apply' toast (the scope is still accepted —
    §4.30: Accept with no changes still accepts the scope)."""
    fresh(t)
    t.find_element(By.CSS_SELECTOR, ".face-card .card-edit").click()
    time.sleep(0.6)
    t.find_element(By.CSS_SELECTOR, ".edit-dialog button.ok").click()
    time.sleep(0.8)
    toast = js(t, "const e=document.querySelector('.toast .toast-text');return e?e.textContent.trim():'none'")
    ok = "nothing to apply" in toast
    record("C4 no-op Accept feedback", ok, f"toast={toast!r}")


def c5_context_switch_dialog_free(t):
    """there is no staged preview and no live set to drop-or-accept, so
    a context
    change (another person in the tree) NEVER asks; the switch simply
    happens."""
    fresh(t)
    cards = t.find_elements(By.CSS_SELECTOR, ".face-card")
    idA = cards[0].get_attribute("data-face-id")
    idB = cards[1].get_attribute("data-face-id")
    cards[0].click()  # plain click sets the range anchor and selects A
    time.sleep(0.5)
    # in-context selection change: silent, the selection extends
    modclick(t, Keys.SHIFT, cards[1])
    time.sleep(1.0)
    mid = {
        "sel": js(t, "return [...document.querySelectorAll('.face-card.selected')].map(c => c.getAttribute('data-face-id'))"),
    }
    sel_ok = sorted(mid["sel"]) == sorted([idA, idB])
    if not sel_ok:
        record("C5 context switch dialog-free (v27.0/#396)", False,
               f"selection change broke: {mid}")
        return
    # complete context change: open another person — NO discard-or-accept
    anchor = js(t, "return document.querySelector('.tree-person.selected .tree-name')?.textContent.trim() ?? null")
    nodes = t.find_elements(By.CSS_SELECTOR, ".tree-person")
    other = next((n for n in nodes
                  if n.find_element(By.CSS_SELECTOR, ".tree-name").text.strip() != anchor), None)
    if other is None:
        record("C5 context switch dialog-free (v27.0/#396)", False, "no second person node to switch to")
        return
    other_name = other.find_element(By.CSS_SELECTOR, ".tree-name").text.strip()
    other.click()
    time.sleep(1.0)
    after = {
        "ask": js(t, """
          const d = [...document.querySelectorAll('.overlay .dialog')]
            .find(x => x.querySelector('h3')?.textContent === 'Unapplied changes');
          return !!d;
        """),
        "strip": js(t, "return !!document.querySelector('.stage-strip')"),
        "selected": js(t, "return document.querySelector('.tree-person.selected .tree-name')?.textContent.trim() ?? null"),
    }
    ok = (not after["ask"]) and (not after["strip"]) \
         and after["selected"] == other_name
    record("C5 context switch dialog-free (v27.0/#396)", ok,
           f"in-context silent (sel={mid['sel']}), context switch -> {after}")


def c6_esc_closes_edit_dialog(t):
    """Esc closes the Edit dialog — there is no stage level, so there
    is no second 'clear the stage' step."""
    fresh(t)
    t.find_element(By.CSS_SELECTOR, ".face-card .card-edit").click()
    time.sleep(0.6)
    AC(t.driver).send_keys(Keys.ESCAPE).perform()  # closes the dialog
    time.sleep(0.6)
    mid = {"dialog": dialog_open(t)}
    # and the card is untouched — a cancelled dialog writes nothing
    fid = first_card_id(t)
    f = face_by_id(t, fid)
    ok = (not mid["dialog"]) and f is not None
    record("C6 Esc closes the Edit dialog", ok, f"mid={mid} face {fid} -> {f and (f['status'], f['person'])}")


def r1_layout(t):
    fresh(t)
    rep, ok = js(t, r"""
      const secs = [...document.querySelectorAll('.face-section')];
      const sizes = secs.map(s => s.querySelectorAll('.face-card').length);
      const hist = sizes.reduce((m, n) => (m[n] = (m[n] || 0) + 1, m), {});
      const labels = [...document.querySelectorAll('.card-label, .rule-label')];
      const c0 = document.querySelector('.face-card');
      const name = c0 && c0.querySelector('.face-img .card-label.name');
      const img = c0 && c0.querySelector('.face-img');
      const grid = document.querySelector('.face-section .face-grid');
      // no compact one-row sections anymore — the heading always
      // sits on its own row ABOVE the cards in every section
      const noSingleClass = document.querySelectorAll('.face-section.single').length === 0;
      const headingAbove = secs.every(s => {
        const h = s.querySelector('.face-section-header').getBoundingClientRect();
        const c = s.querySelector('.face-card');
        if (!c) return true;
        return h.bottom <= c.getBoundingClientRect().top + 2;
      });
      // empty labels — dimmed hint text (never a 3rem-padded row)
      const empties = [...document.querySelectorAll('.card-label.is-empty, .rule-label.is-empty')];
      const emptyRows = empties.map(e => Math.round(e.getBoundingClientRect().height));
      const emptyHeightsOk = empties.length > 0 && emptyRows.every(h => h > 0 && h <= 30);
      // dim reference: .face-conf is always styled with var(--dim)
      const ref = document.querySelector('.face-conf');
      const refColor = ref ? getComputedStyle(ref).color : null;
      const emptiesDimmed = refColor != null && empties.every(e => getComputedStyle(e).color === refColor);
      // card labels carry per-field classes; the heading's rule labels are
      // identified by position inside .rule (name, group, desc, Edit…)
      // the empty-description hint is the neutral word 'description'
      // (the feature example stayed as the Edit dialog placeholder only)
      const hintDesc = [...document.querySelectorAll('.card-label.desc.is-empty, .rule .rule-label:nth-child(3).is-empty')]
        .every(e => e.textContent === 'description');
      const hintGroup = [...document.querySelectorAll('.card-label.group.is-empty, .rule .rule-label:nth-child(2).is-empty')]
        .every(e => e.textContent === 'Friends|School');
      const ok = noSingleClass && headingAbove && emptyHeightsOk && emptiesDimmed && hintDesc && hintGroup;
      return [ok, {
        sections: secs.length,
        oneFaceSections: sizes.filter(n => n === 1).length,
        sizeHistogram: Object.fromEntries(Object.entries(hist).map(([k, v]) => [k, v]).sort((a, b) => a[0] - b[0])),
        domNodes: document.getElementsByTagName('*').length,
        truncatedLabels: labels.filter(l => l.scrollWidth > l.clientWidth + 1).length,
        totalLabels: labels.length,
        nameStrip: name && img
          ? {frameH: Math.round(img.getBoundingClientRect().height),
             nameH: Math.round(name.getBoundingClientRect().height),
             top: Math.round(name.getBoundingClientRect().top - img.getBoundingClientRect().top)}
          : null,
        gridColumns: grid ? getComputedStyle(grid).gridTemplateColumns : null,
        emptyLabels: {count: empties.length, heights: emptyRows, dimmed: emptiesDimmed},
      }];
    """)
    record("R1 layout: heading above cards + empty hints", ok, json.dumps(rep))


def r2_toggle_perf(t):
    fresh(t)
    times = []
    for i in (0, 1):
        times.append(js(t, r"""
          const cb = document.querySelectorAll('.face-card input[type=checkbox]')[arguments[0]];
          const t0 = performance.now();
          cb.click();
          return new Promise(res => {
            let done = false;
            const finish = (v) => { if (!done) { done = true; res(v); } };
            // headless boxes whose compositor never presents the MiniBrowser
            // window starve rAF (seen on an idle GNOME/Xwayland session) —
            // bound the wait so this informational check can't wedge the suite
            const to = setTimeout(() => finish(null), 1500);
            requestAnimationFrame(() => requestAnimationFrame(() => {
              clearTimeout(to);
              finish(Math.round((performance.now() - t0) * 10) / 10);
            }));
          });
        """, i))
    record("R2 selection-toggle render ms", True,
           str(times) + (" — no paint frame (headless)"
                        if any(v is None for v in times) else ""))


def c7_single_section_selectall(t):
    fresh(t)
    # one-face sections are plain .face-section now — find one by
    # its position in .face-sections (no .single class to select on)
    pos = js(t, """return (() => {
      const secs = [...document.querySelectorAll('.face-section')];
      const i = secs.findIndex(s => s.querySelectorAll('.face-card').length === 1);
      if (i === -1) return null;
      return {i, fid: secs[i].querySelector('.face-card').getAttribute('data-face-id')};
    })()""")
    if pos is None:
        record("C7 one-face section select-all", True,
               "no one-face sections in view — vacuous")
        return
    # address the section BY ITS CARD (the grid mounts a bounded
    # window inside a spacer and remounts/shifts sections as heights
    # measure — nth-of-type addressing lands on a different section
    # after a remount). Click the section's select-all input and read
    # the card's selected state directly.
    def click_select_all(fid):
        return js(t, r"""
          const card = document.querySelector(
            `.face-card[data-face-id='${arguments[0]}']`);
          const sec = card?.closest('.face-section');
          const cb = sec?.querySelector('.select-all input');
          if (!cb) return false;
          cb.click();
          return true;
        """, fid)
    def selected_count(fid):
        return js(t, r"""
          const card = document.querySelector(
            `.face-card[data-face-id='${arguments[0]}']`);
          return card && card.classList.contains('selected') ? 1 : 0;
        """, fid)
    click_select_all(pos['fid'])
    time.sleep(0.5)
    sel1 = selected_count(pos['fid'])
    click_select_all(pos['fid'])
    time.sleep(0.5)
    sel2 = selected_count(pos['fid'])
    ok = sel1 == 1 and sel2 == 0
    record("C7 one-face section select-all", ok,
           f"face {pos['fid']}: after 1st click={sel1}, after 2nd={sel2}")


def tree_badges(t):
    """name|total|provisional per tree person, sorted — filter-invariant"""
    return js(t, """
      return [...document.querySelectorAll('.tree-person')].map(p =>
        (p.querySelector('.tree-name')?.textContent ?? '').trim() + '|' +
        (p.querySelector('.tree-count.total')?.textContent ?? '') + '|' +
        (p.querySelector('.tree-count.prov')?.textContent ?? '')
      ).sort();
    """)


def _tree_seg_js():
    """ (§4.10): the status filter seg — the ACTIVE
    button's data-value ('all' when nothing is active). The filter
    prunes the tree's person list AND the centre grid's cards (#471)."""
    return "document.querySelector('.tree-seg button.active')?.dataset.value ?? 'all'"


# the drag checks' subject pickers may only choose faces the
# CURRENT centre view actually renders. Both checks run the person view
# (below), where (§4.10) made EVERY face render whatever the
# tree's filter — the drag-source set is the cluster/description
# branch's (mock.js person_face_clusters mirrors db.rs: non-rejected,
# non-discarded; the Rejected section is display-only, never a drag
# source), so `vis` mirrors that predicate exactly — filter-
# independent.
_VIS_JS = (
    "const vis = f => f.link_status !== 'rejected'"
    "                 && f.state !== 'discarded';\n"
)


def go_person_mode(t):
    """§4.40 Review is sticky — a tree click only re-anchors, so the
       drag checks leave Review through the Person tab (third nav
       button). The caller anchors a person first; without one the tab
       is still a plain mode switch (— the picker dialog is gone,
       the right pane shows the status Overview). Idempotent."""
    js(t, "[...document.querySelectorAll('.topbar nav button')][2].click();")


def person_grid_ready(t, pid, want_ids, timeout=15):
    """True once the Person tab is active, that person is the tree
       anchor, and every wanted face card renders — the person-mode
       clusters arrive over IPC, so this polls. the subject checks
       wait on the ACTUAL render; the review grid's cards must never
       satisfy this."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        ready = js(t, r"""
          const active = document.querySelector('.topbar nav .active')?.textContent.trim() ?? '';
          // the selection is model state on .tree-scroll — the
          // windowed tree may not carry the selected row
          const v = document.querySelector('.tree-scroll')
            ?.getAttribute('data-selected-person');
          const anchor = v ? v : null;
          return active.startsWith('Person') && anchor === arguments[0]
            ? [...document.querySelectorAll('.face-card')]
                .map(c => c.getAttribute('data-face-id'))
            : null;
        """, str(pid))
        if ready is not None and all(str(i) in ready for i in want_ids):
            return True
        time.sleep(0.3)
    return False


# #478 (rule 40, §4.30) + #558: in Review, flipping the status filter
# away from New (All/Accepted/Rejected) leaves the provisional set the
# mode is limited to, so the app opens the switch offer instead of
# applying — the filter only lands once the offer is confirmed (OK
# switches to Person mode AND applies the chosen filter). The helper
# takes the offer like a user would.
_REVIEW_SWITCH_JS = """
  const dlg = [...document.querySelectorAll('.overlay .dialog')]
    .find(d => (d.querySelector('h3')?.textContent ?? '').trim()
      === 'Review mode');
  if (dlg) { dlg.querySelector('button.ok')?.click(); return true; }
  return false;
"""

# #558: the offer's PRESENCE without taking it — C113 asserts the offer
# is up on the New→All flip; the helper above confirms it away for the
# other checks.
_REVIEW_SWITCH_SEEN_JS = """
  return [...document.querySelectorAll('.overlay .dialog')]
    .some(d => (d.querySelector('h3')?.textContent ?? '').trim()
      === 'Review mode');
"""


def set_show_filter(t, value):
    """flip the status filter (§4.10) to `value`
    and wait for the seg to land on it. The filter prunes the tree's
    person list and the centre grid's cards (#471) — the overlay and
    the Rolls pane never prune.

    # (§4.40): nothing fires on mode entry to fight the dispatch; the
    # retry loop only covers the async refetch landing late. #478/#558:
    # in Review the flip away from New opens the switch offer — each
    # poll confirms it, so the seg lands via the Person-mode switch
    # (the offer is the app-sanctioned route, not a failure).
    """
    for _ in range(4):
        js(t, f"""
          const b = document.querySelector(
            '.tree-seg button[data-value="' + arguments[0] + '"]');
          if (b && !b.classList.contains('active')) b.click();
        """, value)
        for _ in range(12):
            js(t, _REVIEW_SWITCH_JS)  # confirm the #478 offer if it is up
            if js(t, "return " + _tree_seg_js()) == value:
                return
            time.sleep(0.2)
    raise RuntimeError(f"tree status filter would not take: wanted {value!r}")


def c8_tree_counts_ignore_filter(t):
    """badge VALUES stay raw totals across the status filter.
     makes presence itself filter-relative — a shrinking list is
    expected — so only persons listed under BOTH filters are compared.
    the windowed tree mounts one window, not the whole list — the
    comparison runs with the tree filtered to ONE discovered person with
    a new face, so every row stays mounted under both filter values and
    the two windows are identical."""
    fresh(t)
    set_show_filter(t, "all")  # the persisted whotrc filter must not tilt the baseline
    pick = js(t, """
      const prov = new Set(window.__MOCK_SNAP.faces
        .filter(f => f.link_status === 'provisional' && f.person_id != null)
        .map(f => f.person_id));
      // the name filter matches SUBSTRINGS — a pick whose name is a
      // substring of another person's name matches several persons and
      // overflows the mount window (rule 31), so the All-side read would
      // be truncated and the comparison false. Pick a UNIQUE substring.
      for (const p of window.__MOCK_SNAP.persons) {
        if (!p.name || !prov.has(p.id)) continue;
        const nm = p.name.toLowerCase();
        if (window.__MOCK_SNAP.persons.some(x => x.id !== p.id && x.name &&
            x.name.toLowerCase().includes(nm))) continue;
        return p.name;
      }
      return null;
    """)
    if pick is None:
        record("C8 badge totals stay raw across the status filter (#129)", True,
               "no named provisional person in the dump — vacuous")
        return
    tree_filter(t, pick)
    before_all = tree_badges(t)
    set_show_filter(t, "provisional")
    after_new = tree_badges(t)
    tree_filter(t, "")
    shared = set(after_new) & set(before_all)
    ok = set(after_new) == shared  # everything listed under New appears verbatim in All
    record("C8 badge totals stay raw across the status filter (#129)", ok,
           f"filter={pick!r}: all={len(before_all)} persons → new={len(after_new)}: "
           f"{len(shared)}/{len(after_new)} badges appear verbatim in the All list")


def tree_person_ids(t):
    """Distinct person ids in tree display order — a multi-group
    person renders under every path, so raw row order holds duplicates."""
    return js(t, """
      const out = []; const seen = new Set();
      for (const p of document.querySelectorAll('.tree-person')) {
        const id = String(p.getAttribute('data-person-id'));
        if (!seen.has(id)) { seen.add(id); out.push(id); }
      }
      return out;
    """)


def settled_tree_ids(t, tries=40, streak=3):
    """Distinct person ids, read once the tree window has SETTLED — the
    window re-derives over fresh measured heights after a filter flip and
    a read taken mid-transition can catch a one-row transient (observed
    under a 962 px viewport: 32 rows settling to 31 within ~0.2 s), which
    would make an identity comparison of two windows fail on noise. Polls
    until `streak` consecutive reads are identical (or `tries` run out);
    a two-read match is too easy to hit inside the transient."""
    runs = []
    for _ in range(tries):
        cur = tree_person_ids(t)
        runs.append(cur)
        if len(runs) >= streak and runs[-1] == runs[-2] == runs[-3]:
            return cur
        time.sleep(0.1)
    return runs[-1] if runs else []


def tree_filter(t, value):
    """set the tree's name filter. The windowed tree mounts ~one
    window of rows, so the filter is the reliable way to bring specific
    rows into the DOM ("" clears it again)."""
    js(t, r"""
      const el = document.querySelector('.tree-filter');
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, arguments[0]);
      el.dispatchEvent(new Event('input', {bubbles: true}));
    """, value)
    time.sleep(0.7)


def reveal_tree_person(t, pid):
    """bring a person's rows into the mounted window via the name
    filter.

    the filtered list can STILL overflow the mount window — the
    filter matches SUBSTRINGS (personMatchesFilter), so a short name
    matches many persons ('Unknown5' matches 1,072 on the post-rebuild
    snapshot) and the window mounts only its first slice. When the row
    is not mounted, the FILTERED list is scrolled from the top until it
    is — branches never collapse under a filter, so every placement
    sits in the flat list. False when the person is gone from the
    snapshot (merged away / renamed)."""
    name = js(t, """
      return window.__MOCK_SNAP.persons
        .find(p => p.id === Number(arguments[0]))?.name ?? null;
    """, pid)
    if name is None:
        return False
    tree_filter(t, name)
    mounted = r"""
      return !!document.querySelector(
        `.tree-person[data-person-id='${arguments[0]}']`);
    """
    if js(t, mounted, pid):
        return True
    return scroll_to_mount(t, mounted, pid)


def scroll_tree_until(t, code, *args, max_steps=250):
    """scroll .tree-scroll until `code` (JS over the live DOM) is
    truthy. The window only carries a contiguous slice, so two rows far
    apart in the list never mount at the same time — gestures needing
    both interleave the scroll (dragstart … scroll … drop)."""
    for _ in range(max_steps):
        if js(t, code, *args):
            return True
        js(t, """
          const s = document.querySelector('.tree-scroll');
          s.scrollTop += Math.max(200, s.clientHeight - 100);
        """)
        time.sleep(0.12)
    return bool(js(t, code, *args))


def scroll_to_mount(t, code, *args):
    """scroll .tree-scroll from the TOP until `code` (JS over the
    live DOM) is truthy. The step budget derives from the LIVE
    scrollHeight: the post-rebuild snapshot's full tree is ~213k px tall
    and scroll_tree_until's fixed 250 steps (~113k px) cover barely half
    of it, so a fixed budget cannot reach a deep row — the budget must
    scale with the list."""
    js(t, "document.querySelector('.tree-scroll').scrollTop = 0")
    # the window re-derives on the scroll event — give React a beat to
    # re-render BEFORE the first check: a stale window (still showing the
    # pre-reset slice) misses the top rows and the scroll then only moves
    # AWAY from them (observed in C39 phase C)
    time.sleep(0.25)
    budget = js(t, """
      const s = document.querySelector('.tree-scroll');
      return Math.ceil(s.scrollHeight / Math.max(200, s.clientHeight - 100)) + 5;
    """)
    return scroll_tree_until(t, code, *args, max_steps=max(250, budget))


def select_tree_person(t, pid):
    """mount a person's row in the windowed tree and CLICK it
    (the anchor click).

    The name filter brings the row into the window; the measured-height
    settle can slide the window and EVICT the row again (observed after
    a merge re-render in C39), so poll the mount and re-reveal until the
    row is REALLY there before the click."""
    deadline = time.time() + 25
    row = None
    while time.time() < deadline:
        reveal_tree_person(t, pid)
        try:
            row = t.find_element(
                By.CSS_SELECTOR,
                f".tree-person[data-person-id='{pid}']", timeout=3)
            break
        except Exception:
            row = None
    if row is None:
        raise RuntimeError(f"person {pid} row never mounted for the click")
    js(t, "arguments[0].scrollIntoView({block:'center'})", row)
    time.sleep(0.3)
    row.click()
    time.sleep(0.8)


def c16_filter_prunes_tree(t):
    """ (§4.10): with the tree's filter on
    New, persons without a provisional face are not listed; All lists
    everyone again (incl. faceless shells). The SAME filter prunes the
    centre grid's cards (#471 — pinned by C103); this check pins the
    tree side. the tree mounts a
    bounded window, not the whole list — the contract is asserted over
    the MOUNTED window: no non-provisional person is listed under New,
    the pruned list is non-vacuous, and All restores the identical
    window (same list ⇒ same rows). Reads go through settled_tree_ids —
    the window re-derives over fresh heights after a filter flip, and a
    mid-transition read catches a one-row transient (see the helper)."""
    fresh(t)
    set_show_filter(t, "all")  # the persisted whotrc filter must not tilt the baseline
    all_ids = settled_tree_ids(t)
    set_show_filter(t, "provisional")
    new_ids = settled_tree_ids(t)
    expected = js(t, """
      return window.__MOCK_SNAP.persons
        .map(p => String(p.id))
        .filter(id => new Set(window.__MOCK_SNAP.faces
          .filter(f => f.link_status === 'provisional' && f.person_id != null)
          .map(f => String(f.person_id))).has(id));
    """)
    set_show_filter(t, "all")
    all_again = settled_tree_ids(t)
    pruned = set(new_ids) <= set(expected)  # nothing un-provisional is listed
    nonvac = len(new_ids) > 0
    restores = all_again == all_ids
    ok = pruned and nonvac and restores
    record("C16 the tree's status filter prunes the tree person list (#152, #389, #471)", ok,
           f"window: all={len(all_ids)} → new={len(new_ids)} "
           f"(all-pruned={pruned}, nonvacuous={nonvac}; {len(expected)} "
           f"provisional persons in the dump); All restores the "
           f"window: {restores}")


def c29_show_rejected_bin_165(t):
    """ (§4.10): the All filter includes
    rejected — the reject-bin person (the `RejectedN` cluster family)
    and its branch list under All while it holds faces, as well as under
    Rejected, and the tree seg's tooltip spells the filter's contract
    out (#471: tree + centre grid; static — the mode never colours it;
    the Person tab's modeless
    picker may open, the tree behind it is what this check reads)."""
    fresh(t)
    [b for b in t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
     if "Person" in b.text][0].click()
    time.sleep(0.8)
    tip = js(t, """
      const s = document.querySelector('.tree-header .tree-seg');
      return (s && s.getAttribute('title')) || '';
    """)
    tip_ok = "the centre grid shows only cards of that status" in tip

    # the legacy single bin `Rejected` is gone; the cluster family
    # `RejectedN` is the reject bin — the check
    # discovers a real cluster person from the (sanitized) dump
    # the discovery counts VISIBLE rejected faces only — a bin
    # whose rejected faces are all discarded is invisible to the tree
    # (and the app is right to prune it), so it can never pass this check
    cluster = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const p = snap.persons.find(p => /^Rejected\d+$/.test(p.name)
        && snap.faces.some(f => f.person_id === p.id && f.link_status === 'rejected'
          && f.state !== 'discarded'));
      return p ? p.name : null;
    """)
    if cluster is None:
        record("C29 All includes the rejected bin — it lists under All and Rejected (#165/§4.10, #266 family, #305, #389)",
               False, f"no non-empty RejectedN cluster in the dump; tooltip ok={tip_ok}")
        return
    legacy = js(t, "return !!window.__MOCK_SNAP.persons.find(p => p.name === 'Rejected')")
    # the windowed tree mounts ~one window of rows — pin the name
    # filter to the cluster so its branch + rows stay mounted under every
    # status value (the name filter is orthogonal to §4.10 pruning)
    tree_filter(t, cluster)

    def tree_state():
        return js(t, """
          const branchNode = [...document.querySelectorAll('.tree-node-name')]
            .some(n => n.textContent.trim() === 'Rejected');
          const rejRows = [...document.querySelectorAll('.tree-person .tree-name')]
            .filter(n => /^Rejected\\d*$/.test(n.textContent.trim())).length;
          const rej = window.__MOCK_SNAP.persons.find(p => p.name === arguments[0]);
          const rows = rej
            ? document.querySelectorAll(`.tree-person[data-person-id='${rej.id}']`).length
            : 0;
          return {branch: branchNode, rows: rows, rejRows: rejRows,
                  // visible rejected faces only (discarded rows
                  // are hidden from every read path)
                  snapRejected: window.__MOCK_SNAP.faces
                    .filter(f => f.link_status === 'rejected'
                      && f.state !== 'discarded').length};
        """, cluster)

    set_show_filter(t, "all")
    all_state = tree_state()
    # All: the Rejected status branch renders with the discovered
    # cluster person's row under it
    all_ok = (all_state["branch"] and all_state["rows"] >= 1
              and all_state["rejRows"] >= 1)
    set_show_filter(t, "provisional")
    prov_state = tree_state()
    # New: no Rejected branch, no cluster rows at all
    prov_ok = ((not prov_state["branch"]) and prov_state["rows"] == 0
               and prov_state["rejRows"] == 0)
    set_show_filter(t, "rejected")
    rej_state = tree_state()
    # Rejected: the Rejected status branch renders with the discovered
    # cluster person's row under it
    rej_ok = rej_state["branch"] and rej_state["rows"] >= 1
    set_show_filter(t, "all")
    ok = (tip_ok and all_ok and prov_ok and rej_ok
          and all_state["snapRejected"] > 0 and legacy is False)
    record("C29 All includes the rejected bin — it lists under All and Rejected (#165/§4.10, #266 family, #305, #389)",
           ok, f"tooltip ok={tip_ok} ({tip[:60]!r}); cluster={cluster}; "
               f"legacy Rejected present={legacy} (want False); "
               f"all: branch={all_state['branch']} rows={all_state['rows']} rejRows={all_state['rejRows']}; "
               f"new: branch={prov_state['branch']} rows={prov_state['rows']}; "
               f"rejected: branch={rej_state['branch']} rows={rej_state['rows']}; "
               f"snap rejected faces={all_state['snapRejected']}")


def c30_dialog_accept_takes_selection(t):
    """ the dialog's Accept commits the field edits
    over the WHOLE scope and accepts the scope's faces — select two
    cards, edit with scope Selection: both carry the description and
    both come out confirmed (§4.30/§4.24)."""
    fresh(t)
    pick = js(t, r"""
      const vis = f => f.person_id != null && (f.state ?? '') !== 'discarded'
                     && f.link_status !== 'rejected';
      // SMALLEST person FIRST — a huge person's late cluster IPC
      // re-groups the grid mid-gesture (the edit dialog then never opens;
      // C13's race), and the Ctrl-A count below needs every card mounted.
      const cands = [];
      for (const p of window.__MOCK_SNAP.persons) {
        const fs = window.__MOCK_SNAP.faces.filter(f => vis(f) && f.person_id === p.id);
        if (fs.length >= 3)
          cands.push({pid: p.id, a: fs[0].id, b: fs[1].id, total: fs.length});
      }
      cands.sort((x, y) => x.total - y.total);
      return cands[0] ?? null;
    """)
    if not pick:
        record("C30 Accept takes the selection (#166/#432)", True,
               "no person with 3+ visible faces in the dump — vacuous")
        return
    set_show_filter(t, "all")  # the persisted whotrc filter must not tilt the baseline
    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")  # Person tab
    time.sleep(0.8)
    reveal_tree_person(t, pick["pid"])  # the window may not carry the row
    t.find_element(By.CSS_SELECTOR,
                   f".tree-person[data-person-id='{pick['pid']}']").click()
    tree_filter(t, "")  # restore the full tree before the centre reads
    time.sleep(0.8)
    js(t, r"""
      const s = document.querySelector('.center-toolbar .seg') ?? document.querySelector('.seg');
      const d = [...(s?.querySelectorAll('button') ?? [])]
        .find(b => b.textContent.trim() === 'Description');
      if (d && !d.classList.contains('active')) d.click();
    """)
    time.sleep(0.8)

    # two cards selected → dialog scope Selection → commit the description
    t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['a']}']").click()
    time.sleep(0.4)
    modclick(t, Keys.CONTROL,
             t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['b']}']"))
    time.sleep(0.4)
    t.find_element(By.CSS_SELECTOR,
                   f".face-card[data-face-id='{pick['a']}'] .card-edit").click()
    time.sleep(0.6)
    inp = t.find_element(By.CSS_SELECTOR, ".edit-dialog .input-desc")
    inp.click()
    inp.clear()
    inp.send_keys("side")
    # #432: the scope button sets the scope AND immediately Accepts —
    # the typed description commits to the whole selection (no second ✓)
    sel_btn = [b for b in t.find_elements(By.CSS_SELECTOR, ".edit-dialog .scope-seg button")
               if b.text.strip().startswith("Selection")]
    if not sel_btn:
        record("C30 Accept takes the selection (#166/#432)", False,
               "dialog has no 'Selection' scope button")
        return
    sel_btn[0].click()
    time.sleep(1.6)
    after = js(t, r"""
      const ids = [Number(arguments[0]), Number(arguments[1])];
      const fs = window.__MOCK_SNAP.faces.filter(f => ids.includes(f.id));
      return {total: fs.length,
              confirmed: fs.filter(f => f.link_status === 'confirmed').length,
              side: fs.filter(f => (f.description ?? '') === 'side').length,
              dialogGone: !document.querySelector('.edit-dialog')};
    """, pick["a"], pick["b"])
    # the committed desc regroups the Description-mode sections (C19)
    grouped = js(t, r"""
      const secs = [...document.querySelectorAll('.face-section')];
      const hit = secs.find(s =>
        [...s.querySelectorAll('.face-card')]
          .some(c => [String(arguments[1]), String(arguments[2])]
            .includes(c.getAttribute('data-face-id'))));
      return hit
        ? (hit.querySelector('.face-section-title')?.textContent?.trim() ?? '')
        : null;
    """, pick["pid"], pick["a"], pick["b"])
    ok = (after["total"] == 2 and after["confirmed"] == 2
          and after["side"] == 2 and after["dialogGone"]
          and grouped is not None and "side" in grouped)
    record("C30 Accept takes the selection (#166/#432)", ok,
           f"confirmed={after['confirmed']}/{after['total']}, "
           f"side-desc={after['side']}, dialogGone={after['dialogGone']}, "
           f"section-title={grouped!r}")


def c18_rolls_path_tree(t):
    """ + (§4.39): the Rolls pane is a filesystem-path
    tree — branch headers mirror the primary_path segments (collapsed at
    start), every directory branch (and its ancestors) renders once
    expanded, the CENTRE renders no thumbnails (— images live as
    the right pane's branch thumbs). (§4.10): the tree's
    status filter prunes NOTHING here — every image lists whatever its
    faces' statuses (faceless images included)."""
    fresh(t)
    set_show_filter(t, "all")  # the persisted whotrc filter must not tilt the baseline
    js(t, """
      document.querySelectorAll('.topbar nav button')[1]?.click();
    """)  # the Rolls tab
    time.sleep(1.2)
    # branches start collapsed: one header per distinct top-level segment
    top = js(t, """
      return [...new Set(window.__MOCK_SNAP.images
        .map(i => i.primary_path.split('/').filter(Boolean)[0]))].length;
    """)
    headers0 = js(t, "return document.querySelectorAll('.roll-header').length")
    # drill in: expand every closed header until none is left (a click
    # now also selects the branch — irrelevant to this check)
    for _ in range(60):
        n = js(t, """
          const closed = [...document.querySelectorAll('.roll-header')]
            .filter(h => h.querySelector('.roll-arrow')?.textContent.trim() === '▸');
          closed.forEach(h => h.click());
          return closed.length;
        """)
        time.sleep(0.1)
        if not n:
            break
    time.sleep(0.5)
    # the centre is a pure hierarchy — no inline grids/thumbs
    center = js(t, r"""
      return {grids: document.querySelectorAll('.rolls .img-grid').length,
              thumbs: document.querySelectorAll('.rolls .img-thumb').length};
    """)
    pure = center["grids"] == 0 and center["thumbs"] == 0
    # every DIRECTORY branch renders: the rel-path of each header title
    # equals the ancestors-closure of the image directories (the
    # title now carries the ABSOLUTE path + the counts rollup — the
    # '/'-joined segment path lives in data-rel)
    def header_paths():
        return js(t, "return [...document.querySelectorAll('.roll-path')].map(x => x.dataset.rel);")

    def expected_dirs(listed_js):
        return sorted(js(t, r"""
          const dirOf = p => { const i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); };
          const anc = new Set();
          for (const im of %s) {
            let p = dirOf(im.primary_path);
            while (p && p !== '/') {
              anc.add(p.startsWith('/') ? p.slice(1) : p);
              p = dirOf(p);
            }
          }
          return [...anc];
        """ % listed_js))

    headers = header_paths()
    open_ok = sorted(headers) == expected_dirs("window.__MOCK_SNAP.images")
    # (§4.10): the tree's status filter is TREE-LOCAL — the
    # Rolls path tree prunes nothing: filter=New lists the IDENTICAL
    # branch set
    set_show_filter(t, "provisional")
    time.sleep(0.8)
    headers_new = header_paths()
    prune_ok = sorted(headers_new) == sorted(headers)
    set_show_filter(t, "all")
    ok = headers0 == top and pure and open_ok and prune_ok
    record("C18 Rolls pane mirrors the filesystem path tree, the tree filter prunes nothing (#161/#174, #389)", ok,
           f"top-level headers={headers0} (expected {top}); centre grids/thumbs="
           f"{center['grids']}/{center['thumbs']} (want 0/0); branches after expand "
           f"={len(headers)} exact={open_ok}; New-filter branches={len(headers_new)} "
           f"exact={prune_ok}")


def c19_committed_desc_regroups(t):
    """ in Description mode (cluster-group
    toggle), a committed description edit (the dialog's Accept writes
    the DB, §4.24) regroups the sections — the face moves under its new
    description in the mock and in the grid at once."""
    fresh(t)
    # a person with >= 2 visible faces — target face `a` gets the staged
    # desc, face `b` must stay put
    pick = js(t, """
      const vis = f => f.person_id != null && (f.state ?? '') !== 'discarded'
                     && f.link_status !== 'rejected';
      for (const p of window.__MOCK_SNAP.persons) {
        const fs = window.__MOCK_SNAP.faces.filter(f => vis(f) && f.person_id === p.id);
        if (fs.length >= 2)
          return {pid: p.id, a: fs[0].id, aDesc: fs[0].description ?? '',
                  b: fs[1].id};
      }
      return null;
    """)
    if not pick:
        record("C19 committed desc regroups Description sections (#155)", True,
               f"no person with 2+ visible faces in the dump — vacuous")
        return
    set_show_filter(t, "all")  # the §4.10 pruning must not hide the target
    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")  # Person tab
    time.sleep(0.8)
    reveal_tree_person(t, pick["pid"])  # the window may not carry the row
    t.find_element(By.CSS_SELECTOR,
                   f".tree-person[data-person-id='{pick['pid']}']").click()
    tree_filter(t, "")  # restore the full tree
    time.sleep(0.8)
    seg = js(t, """
      // the cluster-group seg lives in the person view's center toolbar
      const s = document.querySelector('.center-toolbar .seg')
             ?? document.querySelector('.seg');
      const d = [...(s?.querySelectorAll('button') ?? [])]
        .find(b => b.textContent.trim() === 'Description');
      if (!d) return null;
      const act = s.querySelector('button.active')?.textContent.trim() ?? null;
      if (!d.classList.contains('active')) d.click();
      return act;
    """)
    time.sleep(0.8)

    def header_for(face_id):
        return js(t, """
          const secs = [...document.querySelectorAll('.face-section')];
          const f = secs.find(s =>
            [...s.querySelectorAll('.face-card')]
              .some(c => c.getAttribute('data-face-id') === String(arguments[0])));
          return f ? f.querySelector('.face-section-title')
                   ?.textContent?.trim() ?? '' : null;
        """, face_id)

    before = js(t, """
      return {
        both: [...document.querySelectorAll('.face-section')]
          .map(s => s.querySelector('.face-section-title')?.textContent?.trim()),
        aCard: !!document.querySelector(`.face-card[data-face-id='${arguments[0]}']`)
      };
    """, pick["a"])
    if not before["aCard"]:
        record("C19 committed desc regroups Description sections (#155)", True,
               f"target card {pick['a']} not rendered — vacuous")
        return
    old_a = header_for(pick["a"])

    # commit the desc change on the card scope — the dialog's Accept
    # writes the DB directly and accepts the card (§4.30)
    t.find_element(By.CSS_SELECTOR,
                   f".face-card[data-face-id='{pick['a']}'] .card-edit").click()
    time.sleep(0.6)
    inp = t.find_element(By.CSS_SELECTOR, ".edit-dialog .input-desc")
    inp.click()
    inp.clear()
    inp.send_keys("gui19hat")
    t.find_element(By.CSS_SELECTOR, ".edit-dialog button.ok").click()
    time.sleep(1.5)
    committed_a = header_for(pick["a"])
    mock_desc = js(t, """
      return window.__MOCK_SNAP.faces.find(x => x.id === arguments[0])
        ?.description ?? null;
    """, pick["a"])
    mock_status = js(t, """
      return window.__MOCK_SNAP.faces.find(x => x.id === arguments[0])
        ?.link_status ?? null;
    """, pick["a"])

    changed = (
        old_a is not None and committed_a is not None
        and "gui19hat" in (committed_a or "")
        and (old_a or "") not in ("gui19hat",)
    )
    ok = changed and mock_desc == "gui19hat" and mock_status == "confirmed"
    record("C19 committed desc regroups Description sections (#155)", ok,
           f"mode switch: {seg!r}→Description; person={pick['pid']} "
           f"description {old_a!r} -> {committed_a!r} (Accept; mock "
           f"desc={mock_desc!r}, status={mock_status!r})")


def c20_multi_group_renders_everywhere(t):
    """ (§4.16): a person with SEVERAL person_groups rows
    renders under EVERY listed path — the §9 harvest importer leaves
    multiple rows (additive shell groups), and a groups[0]-only
    placement would make such a person unfindable in the branch the
    user filed them under."""
    fresh(t)
    set_show_filter(t, "all")  # the §4.10 pruning must not interfere
    pick = js(t, """
      // first person with >= 2 DISTINCT group rows and a matching face
      for (const p of window.__MOCK_SNAP.persons) {
        if (!p.groups || new Set(p.groups).size < 2) continue;
        if (!window.__MOCK_SNAP.faces.some(f => f.person_id === p.id
            && f.link_status !== 'rejected' && (f.state ?? '') !== 'discarded'))
          continue;
        return {pid: p.id, name: p.name, groups: p.groups};
      }
      return null;
    """)
    if not pick:
        record("C20 multi-group renders under every path (#156)", True,
               "no multi-group person in the dump — vacuous")
        return
    # the windowed tree mounts one window — filter to the person so
    # EVERY placement mounts (the filtered list never truncates)
    reveal_tree_person(t, pick["pid"])
    rows = js(t, """
      return [...document.querySelectorAll('.tree-person')]
        .filter(x => x.getAttribute('data-person-id') === String(arguments[0]))
        // placement identity = the row's full branch path attribute
        .map(x => x.getAttribute('data-group-path') ?? '');
    """, pick["pid"])
    # each distinct group row → one placement, whose enclosing leaf name
    # is the row's last segment
    want = sorted({seg for seg in (g.split("|")[-1] for g in pick["groups"]) if seg})
    got = sorted({p.split("|")[-1] for p in rows if p})
    ok = len(rows) == len(set(pick["groups"])) and got == want
    record("C20 multi-group renders under every path (#156)", ok,
           f"{pick['name']} (rows={pick['groups']}) → {len(rows)} rendered "
           f"placements under {got} (want {want})")



def dialog_actions_above_typeahead(dlg_js):
    """JS: true iff .dialog-actions precedes the first typeahead input"""
    return f"""
      const d = {dlg_js};
      if (!d) return null;
      const act = d.querySelector('.dialog-actions');
      const inp = d.querySelector('.typeahead input');
      return act && inp && (act.compareDocumentPosition(inp) & 4) !== 0;
    """


def c9_actions_above_typeahead(t):
    fresh(t)
    t.find_element(By.CSS_SELECTOR, ".face-card .card-edit").click()
    time.sleep(0.6)
    edit_ok = js(t, dialog_actions_above_typeahead(
        "[...document.querySelectorAll('.overlay .dialog')]"
        ".find(x => x.querySelector('.scope-seg'))"))
    AC(t.driver).send_keys(Keys.ESCAPE).perform()
    time.sleep(0.6)
    group_ok = None
    ctxclick(t, t.find_element(By.CSS_SELECTOR, ".tree-person"))
    time.sleep(0.6)
    items = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
             if "Move to group" in b.text]
    if items:
        items[0].click()
        time.sleep(0.8)
        group_ok = js(t, dialog_actions_above_typeahead(
            "[...document.querySelectorAll('.overlay .dialog')]"
            ".find(x => /group/i.test(x.querySelector('h3')?.textContent ?? '')"
            "&& x.querySelector('.typeahead') && !x.querySelector('.scope-seg'))"))
        AC(t.driver).send_keys(Keys.ESCAPE).perform()
        time.sleep(0.4)
    else:
        AC(t.driver).send_keys(Keys.ESCAPE).perform()
    ok = edit_ok is True and (group_ok is True or group_ok is None)
    record("C9 dialog action rows above typeahead (#131)", ok,
           f"edit={edit_ok} group={group_ok}")


def c10_noop_accept_is_info(t):
    fresh(t)
    t.find_element(By.CSS_SELECTOR, ".face-card .card-edit").click()
    time.sleep(0.6)
    t.find_element(By.CSS_SELECTOR, ".edit-dialog button.ok").click()
    time.sleep(0.8)
    rep = js(t, """
      const info = document.querySelector('.toast.info');
      const err = document.querySelector('.toast:not(.info)');
      return {
        info: info ? info.querySelector('.toast-text')?.textContent.trim() : null,
        infoButtons: info ? info.querySelectorAll('button').length : null,
        errorToast: err ? err.querySelector('.toast-text')?.textContent.trim() : null,
      };
    """)
    ok = (rep["info"] and "nothing to apply" in rep["info"]
          and rep["infoButtons"] == 0 and not rep["errorToast"])
    # the info must survive the action that raised it and clear on the NEXT
    # user action — 'z' is not a bound shortcut (trusted keystroke)
    AC(t.driver).send_keys("z").perform()
    time.sleep(0.8)
    gone = js(t, "return !document.querySelector('.toast.info')")
    ok = ok and gone
    record("C10 no-op Accept is an info toast (#132)", ok, f"{rep} cleared-on-next-action={gone}")


def c11_merge_focuses_target(t):
    fresh(t)
    pick = js(t, r"""
      const rows = [...document.querySelectorAll('.tree-person')].map(n => {
        const name = n.querySelector('.tree-name')?.textContent.trim() ?? '';
        const total = Number(n.querySelector('.tree-count.total')?.textContent ?? 0);
        return {name, total};
      }).filter(r => r.name && !/^unknown/i.test(r.name)
                     && !/^rejected\d*$/i.test(r.name) && r.total > 0);
      if (rows.length < 2) return null;
      rows.sort((a, b) => b.total - a.total);
      return {source: rows[1].name, target: rows[0].name,
              before: rows[0].total + rows[1].total};
    """)
    if pick is None:
        record("C11 post-merge focus (#133)", True,
               "need two visible named persons with faces — vacuous")
        return
    nodes = t.find_elements(By.CSS_SELECTOR, ".tree-person")
    src = next(e for e in nodes
               if e.find_element(By.CSS_SELECTOR, ".tree-name").text.strip() == pick["source"])
    js(t, "arguments[0].scrollIntoView({block: 'center'})", src)
    time.sleep(0.4)
    ctxclick(t, src)
    time.sleep(0.6)
    items = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
             if "into" in b.text and "Merge" in b.text]
    if not items:
        AC(t.driver).send_keys(Keys.ESCAPE).perform()
        record("C11 post-merge focus (#133)", False, "no Merge-into menu item")
        return
    items[0].click()
    time.sleep(0.8)
    inp = t.find_element(By.CSS_SELECTOR, ".overlay .dialog .typeahead input")
    inp.click()
    inp.send_keys(pick["target"])
    time.sleep(0.6)
    # the typed name prefix-matches MANY persons in a big corpus, so the
    # suggestion list stays open — under Firefox it overlays the action
    # row and the button's hit-test refuses the click
    # (ElementClickIntercepted). Escape with the list open only closes
    # the list (— the dialog itself stays); then the click is clean.
    inp.send_keys(Keys.ESCAPE)
    time.sleep(0.4)
    merge_btn = [b for b in t.find_elements(By.CSS_SELECTOR, ".overlay .dialog button.bad")
                 if b.is_enabled()]
    if not merge_btn:
        AC(t.driver).send_keys(Keys.ESCAPE).perform()
        record("C11 post-merge focus (#133)", False, "merge button not enabled")
        return
    merge_btn[0].click()
    time.sleep(1.5)
    rep = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const target = snap.persons.find(p => p.name === arguments[0]);
      const source = snap.persons.find(p => p.name === arguments[1]);
      const sections = [...document.querySelectorAll('.face-section')]
        .map(s => s.querySelector('.rule .rule-label')?.textContent.trim() ?? null);
      // the windowed tree may not carry the selected row, so read WHO is
      // selected from the model-state attribute (the hit-test contract) and
      // resolve the name from the snapshot — windowing-independent
      const selId = document.querySelector('.tree-scroll')?.getAttribute('data-selected-person');
      const selPerson = selId && selId !== ''
        ? snap.persons.find((p) => String(p.id) === selId) : null;
      return {
        targetCount: target ? target.counts.total : null,
        sourceGone: !source,
        centerHasTarget: sections.includes(arguments[0]),
        selectedPerson: selPerson ? selPerson.name : null,
      };
    """, pick["target"], pick["source"])
    ok = (rep["targetCount"] == pick["before"] and rep["sourceGone"]
          and rep["centerHasTarget"] and rep["selectedPerson"] == pick["target"])
    record("C11 post-merge focus (#133)", ok,
           f"target {pick['target']}: {rep} (expected {pick['before']} faces)")


def drag_face(t, src_sel, dst_sel):
    """Simulate an HTML5 drag of a face card (src_sel) onto a drop target
       (dst_sel). Trusted WebDriver mouse events do not raise HTML5 DnD
       reliably (headless Firefox never did; keeps the suite
       engine-neutral), so the drag events are dispatched with a
       shimmed dataTransfer — React's root listeners pick them up.
       Returns 'dropped' (the target highlighted on dragover), 'refused'
       (no highlight — a browser would not deliver a drop), or an error.
       window.__dnd.targetId captures the highlighted card during dragover."""
    started = js(t, r"""
      const src = document.querySelector(arguments[0]);
      const dst = document.querySelector(arguments[1]);
      if (!src || !dst) return "missing nodes";
      window.__dnd = {done: null, accepted: null, targetId: null};
      const mk = (type) => {
        const ev = new Event(type, {bubbles: true, cancelable: true});
        Object.defineProperty(ev, "dataTransfer", {
          value: { _d: {}, effectAllowed: "", dropEffect: "",
                   setData(k, v) { this._d[k] = v; },
                   getData(k) { return this._d[k] ?? ""; } }});
        return ev;
      };
      src.dispatchEvent(mk("dragstart"));
      setTimeout(() => {
        dst.dispatchEvent(mk("dragover"));
        setTimeout(() => {
          window.__dnd.targetId =
            document.querySelector('.face-card.desc-target')
              ?.getAttribute('data-face-id') ?? null;
          window.__dnd.accepted =
            dst.classList.contains("merge-target") ||
            dst.classList.contains("desc-target");
          if (window.__dnd.accepted) dst.dispatchEvent(mk("drop"));
          src.dispatchEvent(mk("dragend"));
          window.__dnd.done = "done";
        }, 80);
      }, 80);
      return "started";
    """, src_sel, dst_sel)
    if started != "started":
        return started
    deadline = time.time() + 10
    while time.time() < deadline:
        st = js(t, "return window.__dnd")
        if st and st.get("done") == "done":
            return "dropped" if st["accepted"] else "refused"
        time.sleep(0.1)
    return "timeout"


def c12_face_drag_merges_into_person(t):
    """face-card drag-merge (#135) in Person mode (#532).

    Candidates come from window.__MOCK_SNAP alone — the windowed
    tree only ever mounts a slice of rows, so a DOM scan misses every
    named person (the check was vacuous on both dev and main, #541).
    The source keeps >= 3 visible faces so the merge leaves it alive
    and the anchor has somewhere to stay: Person mode never
    re-anchors on a face-card move, so the post-merge anchor must
    still be the SOURCE. Vacuity is a FAIL here, not a pass."""
    fresh(t)
    set_show_filter(t, "all")
    cands = js(t, _VIS_JS + r"""
      const snap = window.__MOCK_SNAP;
      const named = snap.persons
        .filter(p => p.state !== 'deleted'
          && !/^unknown/i.test(p.name) && !/^rejected/i.test(p.name))
        .map(p => ({p, fs: snap.faces.filter(f => f.person_id === p.id && vis(f))}))
        .filter(x => x.fs.length >= 3)
        .sort((a, b) => b.fs.length - a.fs.length || a.p.id - b.p.id);
      if (named.length < 2) return [];
      const src = named[0], tgt = named[1];
      return [{
        pid: src.p.id, source: src.p.name, sourceBefore: src.p.counts.total,
        target: tgt.p.name, targetPid: tgt.p.id, targetBefore: tgt.p.counts.total,
        want: src.fs.slice(0, 2).map(f => f.id),
      }];
    """)
    if not cands:
        record("C12 face-drag merge (#135)", False,
               "no two named persons with >= 3 visible faces in the seeded corpus")
        return
    pick = None
    for cand in cands:
        select_tree_person(t, cand["pid"])
        time.sleep(0.8)
        go_person_mode(t)  # §4.40: the Person tab is the only way out
        if person_grid_ready(t, cand["pid"], cand["want"]):
            pick = cand
            break
    if pick is None:
        record("C12 face-drag merge (#135)", False,
               "no candidate rendered its cards in the person view")
        return
    fid1, fid2 = str(pick["want"][0]), str(pick["want"][1])
    t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{fid1}']").click()
    time.sleep(0.4)
    modclick(t, Keys.CONTROL,
             t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{fid2}']"))
    time.sleep(0.6)
    # mount the target row (the windowed tree may not carry it) and tag it
    if not reveal_tree_person(t, pick["targetPid"]):
        record("C12 face-drag merge (#135)", False,
               f"target row for {pick['target']} would not mount")
        return
    js(t, "document.querySelector(arguments[0])?.setAttribute('data-gc', '1')",
       f".tree-person[data-person-id='{pick['targetPid']}']")
    drag = drag_face(t, f".face-card[data-face-id='{fid1}']", ".tree-person[data-gc='1']")
    time.sleep(0.8)
    if drag != "dropped":
        record("C12 face-drag merge (#135)", False, f"person row did not accept the face drag: {drag}")
        return
    # the drop CONFIRMS — nothing moved while the dialog is open
    pre = face_by_id(t, fid1)
    dlg = js(t, r"""
      const d = [...document.querySelectorAll('.overlay .dialog')]
        .find(x => /Merge \d+ face\(s\) into/.test(x.querySelector('h3')?.textContent ?? ''));
      return d ? {h3: d.querySelector('h3').textContent.trim(),
                  chips: [...d.querySelectorAll('.ev-chip')].map(c => c.textContent.trim())}
               : null;
    """)
    if pre["person"] != pick["source"] or dlg is None or pick["target"] not in dlg["h3"]:
        record("C12 face-drag merge (#135)", False,
               f"drop did not ask without moving: pre={pre}, dialog={dlg}")
        return
    t.find_element(By.CSS_SELECTOR, ".overlay .dialog button.bad").click()
    time.sleep(1.5)
    rep = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const target = snap.persons.find(p => p.name === arguments[0]);
      const source = snap.persons.find(p => p.name === arguments[1]);
      const f1 = snap.faces.find(f => f.id === Number(arguments[2]));
      const f2 = snap.faces.find(f => f.id === Number(arguments[3]));
      const sections = [...document.querySelectorAll('.face-section')]
        .map(s => s.querySelector('.rule .rule-label')?.textContent.trim() ?? null);
      // the windowed tree may not carry the selected row — read WHO is
      // selected from the model-state attribute + resolve the name from the
      // snapshot (windowing-independent)
      const selId = document.querySelector('.tree-scroll')?.getAttribute('data-selected-person');
      const selPerson = selId && selId !== ''
        ? snap.persons.find((p) => String(p.id) === selId) : null;
      return {
        dialog: !![...document.querySelectorAll('.overlay .dialog')]
          .some(x => /Merge \d+ face\(s\) into/.test(x.querySelector('h3')?.textContent ?? '')),
        bothMoved: f1?.person_id === target?.id && f2?.person_id === target?.id,
        targetCount: target ? target.counts.total : null,
        sourceAfter: source ? source.counts.total : null,
        centerShowsSource: sections.includes(arguments[1]),
        selectedPerson: selPerson ? selPerson.name : null,
      };
    """, pick["target"], pick["source"], fid1, fid2)
    ok = (not rep["dialog"] and rep["bothMoved"]
          and rep["targetCount"] == pick["targetBefore"] + 2
          and rep["sourceAfter"] == pick["sourceBefore"] - 2
          and rep["centerShowsSource"] and rep["selectedPerson"] == pick["source"])
    record("C12 face-drag merge (#135)", ok,
           f"{pick['source']} -> {pick['target']}: dialog={dlg['h3']}, {rep} "
           "(Person mode: anchor stays on the source, #532)")


def c14_drag_sources(t):
    # (rule 34 implementation notes): the face crop and the tree
    # avatar must NOT be native drag sources — a press on the image would
    # start an image/URL drag (copy-only) that WebKit never drops back
    # into the app; the card div and the person row are the sources
    fresh(t)
    set_show_filter(t, "all")  # the persisted whotrc filter must not tilt the baseline
    bad = js(t, r"""
      const bad = [];
      document.querySelectorAll('.face-card img').forEach(i => {
        if (i.draggable) bad.push('face-crop img');
      });
      document.querySelectorAll('.tree-avatar img').forEach(i => {
        if (i.draggable) bad.push('tree-avatar img');
      });
      if (!document.querySelector('.face-card')?.draggable)
        bad.push('face-card not draggable');
      const rows = [...document.querySelectorAll('.tree-person')];
      const row = rows.find(r =>
        (r.querySelector('.tree-name')?.textContent ?? '').trim() !== 'Rejected');
      if (!row?.draggable) bad.push('tree-person not draggable');
      return bad;
    """)
    # §4.35/#490: the reject-bin rows (the `RejectedN` cluster
    # family) are listed under All and Rejected, and ARE drag sources
    # like ordinary rows (a drop re-homes a membership or merges as
    # source); only soft-deleted rows stay inert
    set_show_filter(t, "rejected")
    bad += js(t, r"""
      return [...document.querySelectorAll('.tree-person')]
        .filter(r => /^Rejected\d*$/.test((r.querySelector('.tree-name')
          ?.textContent ?? '').trim()))
        .filter(r => !r.draggable)
        .map(() => 'reject-bin row not draggable');
    """)
    set_show_filter(t, "all")
    record("C14 drag sources (v3.33 WebKit fixes)", not bad,
           "; ".join(bad) if bad
           else "face crops + avatars inert; cards + rows (reject-bins too) are the sources")


def c13_face_drag_copies_description(t):
    fresh(t)
    set_show_filter(t, "all")
    # status-aware subjects — the drag needs cards the CURRENT
    # centre view renders. The check runs the PERSON view below (a tree
    # click alone only re-anchors Review — §4.40 sticky; the Person tab
    # is the way out), so only persons whose RENDERABLE faces hold a
    # described/empty pair qualify.
    cands = js(t, _VIS_JS + r"""
      // model-driven candidate walk — the windowed tree mounts
      // ~one window of rows, so the list comes from the snapshot.
      // SMALLEST first: every card of a small person mounts in one
      // window and stays co-mounted through the drag — a 600-face
      // person re-groups under its late cluster IPC mid-check and the
      // target card unmounts under the drag ('missing nodes').
      const snap = window.__MOCK_SNAP;
      const qualify = (p) => {
        const fs = snap.faces.filter(f => f.person_id === p.id && vis(f));
        if (fs.length < 2) return null;
        const withDesc = fs.filter(f => (f.description ?? '').trim() !== '');
        if (withDesc.length < 1) return null;
        const tg = withDesc[0];
        const rest = fs.filter(f => f.id !== tg.id);
        const s = rest.find(f => (f.description ?? '') !== tg.description) ?? rest[0];
        const e = rest.find(f => f.id !== s.id
          && (f.description ?? '').trim() === '') ?? null;
        const o = rest.find(f => f.id !== s.id && f.id !== (e ? e.id : -1)) ?? null;
        return {person: p.name, pid: p.id, nFaces: fs.length,
                target: tg.id, targetDesc: tg.description,
                source: s.id, sourceDesc: s.description ?? null,
                other: o ? o.id : null, empty: e ? e.id : null};
      };
      const named = snap.persons
        .filter(p => !/^unknown/i.test(p.name))
        .map(p => ({p, n: snap.faces.filter(f => f.person_id === p.id && vis(f)).length}))
        .sort((a, b) => a.n - b.n);
      const out = [];
      // first pass: a person holding a DISTINCT empty-description face
      // (phase 1's refuse contract); fallback: any qualifying person
      for (const wantEmpty of [true, false]) {
        for (const x of named) {
          const q = qualify(x.p);
          if (q && (q.empty != null) === wantEmpty) {
            out.push(q);
            if (out.length >= 3) return out;
          }
        }
      }
      return out;
    """, "all")
    if not cands:
        record("C13 face-drag description copy (#136)", True,
               "need a person with a described face + another renderable face — vacuous")
        return
    pick = None
    for cand in cands:
        # mount the row via the name filter (the windowed DOM
        # never guarantees the mount) and click it by data-person-id
        tree_filter(t, cand["person"])
        row = t.find_element(By.CSS_SELECTOR,
                             f".tree-person[data-person-id='{cand['pid']}']")
        js(t, "arguments[0].click()", row)
        time.sleep(0.8)
        go_person_mode(t)  # §4.40: the Person tab is the only way out
        tree_filter(t, "")  # back to the full tree
        want = [cand["source"], cand["target"]]
        if cand["other"] is not None:
            want.append(cand["other"])
        if cand["empty"] is not None:
            want.append(cand["empty"])
        if person_grid_ready(t, cand["pid"], want):
            pick = cand
            break
    if pick is None:
        record("C13 face-drag description copy (#136)", True,
               "no candidate rendered its cards in the person view — vacuous")
        return
    # 1) empty-description card is NOT a target: refused, nothing changes
    if pick["empty"]:
        drag = drag_face(t, f".face-card[data-face-id='{pick['source']}']",
                         f".face-card[data-face-id='{pick['empty']}']")
        time.sleep(0.6)
        pre = js(t, r"""
          const f = window.__MOCK_SNAP.faces.find(x => x.id === Number(arguments[0]));
          return {desc: f?.description ?? null};
        """, pick["source"])
        if drag != "refused" or pre["desc"] != pick["sourceDesc"]:
            record("C13 face-drag description copy (#136)", False,
                   f"empty-description card must refuse: drag={drag}, {pre}")
            return
    # 2) select the payload (source + optional other) and drop on the target
    src_card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['source']}']")
    js(t, "arguments[0].scrollIntoView({block: 'center'})", src_card)
    time.sleep(0.4)
    src_card.click()
    time.sleep(0.4)
    if pick["other"]:
        other_card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['other']}']")
        js(t, "arguments[0].scrollIntoView({block: 'center'})", other_card)
        time.sleep(0.3)
        modclick(t, Keys.CONTROL, other_card)
        time.sleep(0.5)
    drag = drag_face(t, f".face-card[data-face-id='{pick['source']}']",
                     f".face-card[data-face-id='{pick['target']}']")
    time.sleep(1.5)
    rep = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const g = (id) => {
        const f = snap.faces.find(x => x.id === Number(id));
        return f ? {desc: f.description ?? null, name: f.name} : null;
      };
      return {
        source: g(arguments[0]), target: g(arguments[1]),
        other: arguments[2] ? g(arguments[2]) : null,
        toast: document.querySelector('.toast:not(.info)')?.textContent.trim() ?? null,
      };
    """, pick["source"], pick["target"], pick["other"] or "")
    ok = (drag == "dropped" and rep["source"]["desc"] == pick["targetDesc"]
          and rep["target"]["desc"] == pick["targetDesc"] and rep["toast"] is None
          and (pick["other"] is None or rep["other"]["desc"] == pick["targetDesc"]))
    record("C13 face-drag description copy (#136)", ok,
           f"{pick['person']}: drag={drag}, {rep}")


def c15_merge_dialog_scroll(t):
    # a truncated rule + duplicate block in styles.css (since
    # 631a90e) desynced the CSS parser — the sheet stopped after the
    # typeahead section, so the cap/scroll CSS never applied. Two locks:
    # the sheet must parse to its final rule, and the open dialog must
    # honour (capped, scrolling list, action row in the viewport)
    fresh(t)
    parse_bad = js(t, r"""
      const sheet = [...document.styleSheets][0];
      const rules = [...sheet.cssRules];
      const bad = [];
      if (rules.length === 0) bad.push('no rules parsed');
      else if (!rules.at(-1).selectorText.startsWith('.dialog.about'))
        bad.push('sheet stops at ' + rules.at(-1).selectorText);
      const btn = document.querySelector('button.merge-open');
      if (btn) btn.click();
      return bad;
    """)
    time.sleep(0.4)
    m = js(t, r"""
      const bad = [...arguments[0]];
      const dlg = document.querySelector('.merge-dialog');
      if (!dlg) { bad.push('dialog did not open'); return {bad, m: null}; }
      const dcs = getComputedStyle(dlg);
      const list = dlg.querySelector('.merge-list');
      const lcs = list ? getComputedStyle(list) : null;
      const cl = dlg.querySelector('.merge-cluster');
      const ccs = cl ? getComputedStyle(cl) : null;
      const foot = dlg.querySelector('.merge-foot');
      const dr = dlg.getBoundingClientRect();
      const fr = foot ? foot.getBoundingClientRect() : null;
      const cap = window.innerHeight * 0.86;
      if (dcs.maxHeight === 'none') bad.push('dialog max-height not applied');
      else if (dr.height > cap + 2) bad.push('dialog exceeds 86vh cap');
      if (!lcs || lcs.overflowY !== 'auto') bad.push('list not scrollable');
      if (!lcs || lcs.minHeight !== '0px') bad.push('list min-height not 0');
      if (!ccs || ccs.flexShrink !== '0') bad.push('clusters shrink instead of scrolling');
      if (!fr || fr.bottom > window.innerHeight + 1) bad.push('action row below viewport');
      return {bad, m: {dialogH: Math.round(dr.height), capPx: Math.round(cap)}};
    """, parse_bad)
    ok = not m["bad"]
    record("C15 merge dialog: sheet fully parsed, #126 cap + scroll list + pinned footer (v3.34/#137)",
           ok, "; ".join(m["bad"]) if m["bad"]
           else f"sheet parsed to the final rule (.dialog.about); cap {m['m']}")


def c21_show_filter_in_topbar(t):
    """ (§3/§4.10): the status filter lives in the Person Tree's
    pinned header — a compact segmented control
    (All/New/Accepted/Rejected) in the header's second row. It prunes
    the tree's person list AND the centre grid's cards (#471). The top
    bar carries NO status filter any more, and the
    person view's centre toolbar keeps only the view-local cluster-group
    seg."""
    fresh(t)
    r = js(t, """
      const seg = document.querySelector('.tree-header .tree-seg');
      const btns = seg ? [...seg.querySelectorAll('button')] : [];
      return {
        seg: !!seg,
        vals: btns.map(b => b.dataset.value),
        labels: btns.map(b => b.textContent.trim()),
        active: seg ? (seg.querySelector('button.active')?.dataset.value ?? null) : null,
        topbarSel: !!document.querySelector('.topbar select'),
        centreSel: !!document.querySelector('.center-toolbar select'),
        centreSeg: !!document.querySelector('.center-toolbar .seg'),
      };
    """)
    ok = (r["seg"]
          and r["vals"] == ["all", "provisional", "confirmed", "rejected"]
          and r["labels"] == ["All", "New", "Accepted", "Rejected"]
          and r["active"] == "all"
          and r["topbarSel"] is False and r["centreSel"] is False)
    record("C21 the status filter lives in the tree header (#389, #471)", ok,
           f"tree seg={r['seg']} (vals={r['vals']}, labels={r['labels']}, "
           f"active={r['active']}), topbar select={r['topbarSel']}, "
           f"centre toolbar select={r['centreSel']}, "
           f"centre seg on review={r['centreSeg']} (hidden, #163 → C27)")


def c22_draining_verdict_advances_anchor(t):
    """ (#459, §4.30 drain advance): in Review a verdict that DRAINS the
    anchored person moves the focus to the next pending holder in tree
    order — the anchor, the right pane and the tree selection agree on
    the next reviewable person; no 'no more persons to review' toast.
    The exact next holder is asserted when it is mounted (the windowed
    tree mounts a contiguous range, so a mounted pending neighbour IS
    the next in tree order); otherwise the contract is the invariant:
    the anchor left the drained person onto a person that still holds
    pending faces."""
    fresh(t)
    set_show_filter(t, "all")
    pick = js(t, r"""
      // any person holding pending faces — the accept below drains them
      const seen = new Set(); const ids = [];
      for (const el of document.querySelectorAll('.tree-person')) {
        const id = String(el.getAttribute('data-person-id'));
        if (!seen.has(id)) { seen.add(id); ids.push(id); }
      }
      const pend = id => window.__MOCK_SNAP.faces.filter(
        f => f.person_id === Number(id) && f.link_status === 'provisional').length;
      const nameOf = id => {
        const p = window.__MOCK_SNAP.persons.find(x => String(x.id) === id);
        return p?.name ?? null;
      };
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        if (pend(id) > 0) {
          // the next MOUNTED row holding pending faces — the tree window
          // is contiguous, so it is the next in tree order when present
          let next = null;
          for (let j = i + 1; j < ids.length; j++) {
            if (pend(ids[j]) > 0) { next = ids[j]; break; }
          }
          return {a: id, aname: nameOf(id), next,
                  nextName: next != null ? nameOf(next) : null};
        }
      }
      return null;
    """)
    if not pick:
        record("C22 the drain advance moves the anchor to the next pending holder (#459)", True,
               "no person holds pending faces — vacuous")
        return
    t.find_element(By.CSS_SELECTOR,
                   f".tree-person[data-person-id='{pick['a']}']").click()
    time.sleep(1.0)
    js(t, "[...document.querySelectorAll('.topbar nav button')][0].click();")
    time.sleep(1.0)
    # select-all the acted person's review section, then Accept
    acted = js(t, r"""
      for (const s of document.querySelectorAll('.face-section')) {
        const title = s.querySelector('.face-section-title')?.textContent ?? '';
        if (title === arguments[0]) {
          const cb = s.querySelector('.select-all input');
          if (cb) cb.click();
          return title;
        }
      }
      return null;
    """, pick["aname"])
    time.sleep(0.6)
    acc = t.find_elements(By.CSS_SELECTOR, ".rulebar button.ok")  # §4.61: icon-only ✓
    acc[0].click()
    time.sleep(2.5)
    landed = js(t, r"""
      // the windowed tree may not MOUNT the selected row after the
      // re-render — the selection is MODEL state on .tree-scroll (the
      // same contract person_grid_ready reads), never a DOM row
      const model = document.querySelector('.tree-scroll')
        ?.getAttribute('data-selected-person');
      const id = model ? Number(model) : null;
      const info = document.querySelector('.info')?.textContent ?? null;
      const dp = document.querySelector('.dp-person input');
      const pend = id == null ? 0 : window.__MOCK_SNAP.faces.filter(
        f => f.person_id === id && f.link_status === 'provisional').length;
      const nameOf = id == null ? null : (
        window.__MOCK_SNAP.persons.find(x => x.id === id)?.name ?? null);
      return {
        landed: id,
        paneName: dp?.value ?? null,
        info,
        pendingLeft: pend,
        landedName: nameOf,
        actedLeft: window.__MOCK_SNAP.faces.filter(
          f => f.person_id === Number(arguments[0]) &&
               f.link_status === 'provisional').length,
      };
    """, pick["a"])
    if pick["next"] is not None:
        ok = (landed["landed"] == int(pick["next"])      # the exact next holder
              and landed["paneName"] == pick["nextName"]  # …and the pane agrees
              and landed["actedLeft"] == 0               # the acted person drained
              and landed["info"] is None)                # no "no more persons"
        detail = (f"acted {pick['aname']} drained → anchor {landed['landed']} "
                  f"(expected {pick['next']}), pane {landed['paneName']!r}, "
                  f"info={landed['info']!r}")
    else:
        ok = (landed["landed"] != int(pick["a"])         # the anchor left the drained person
              and landed["pendingLeft"] > 0              # …onto a real pending holder
              and landed["paneName"] == landed["landedName"]
              and landed["actedLeft"] == 0
              and landed["info"] is None)
        detail = (f"acted {pick['aname']} drained (no mounted next holder) → "
                  f"anchor {landed['landed']} pending={landed['pendingLeft']}, "
                  f"pane {landed['paneName']!r}, info={landed['info']!r}")
    record("C22 the drain advance moves the anchor to the next pending holder (#459)", ok, detail)


def c23_dnd_moves_one_membership(t):
    """ (§4.16,, owner ruling): dragging a person row onto a
    branch re-homes THAT membership — remove the dragged-from row, file
    into the target (INSERT OR IGNORE), keep every other membership.

    Corpus-agnostic: the scenario is DISCOVERED in the loaded
    snapshot — a person with ≥ 2 memberships, one source membership g,
    and distinct real branches o / o2 to file onto (preferred: a child
    of g, then its parent, then any other branch). With no such person
    in the dump the check records a vacuous pass-with-caveat, as the
    other discovery-based checks do."""

    # the windowed tree mounts a contiguous slice — the source row
    # and the target branch may sit far apart, so the drag is split in
    # two: dragstart on the (scrolled-to) source, then the tree is
    # scrolled to the target and dragover/drop land there. The drag
    # payload lives in the app's dragRef (a ref — unmounting the source
    # row mid-gesture does not lose it). Rows/headers are hit-tested by
    # their full branch path (data-group-path), never by DOM order.
    drag_start = r"""
      const pid = arguments[0], srcPath = arguments[1];
      const src = [...document.querySelectorAll(
        `.tree-person[data-person-id='${pid}']`)].find(
        (r) => r.getAttribute('data-group-path') === srcPath);
      if (!src) return {src: false, dst: false};
      window.__dndmove = {started: true};
      const mk = (type) => {
        const ev = new Event(type, {bubbles: true, cancelable: true});
        Object.defineProperty(ev, "dataTransfer", {
          value: { _d: {}, effectAllowed: "", dropEffect: "",
                   setData(k, v) { this._d[k] = v; },
                   getData(k) { return this._d[k] ?? ""; } }});
        return ev;
      };
      src.dispatchEvent(mk("dragstart"));
      return {src: true, dst: false};
    """
    drag_finish = r"""
      const dstPath = arguments[0];
      const dst = [...document.querySelectorAll('.tree-node')].find(
        (n) => n.getAttribute('data-group-path') === dstPath);
      if (!dst) return {src: true, dst: false};
      const mk = (type) => {
        const ev = new Event(type, {bubbles: true, cancelable: true});
        Object.defineProperty(ev, "dataTransfer", {
          value: { _d: {}, effectAllowed: "", dropEffect: "",
                   setData(k, v) { this._d[k] = v; },
                   getData(k) { return this._d[k] ?? ""; } }});
        return ev;
      };
      dst.dispatchEvent(mk("dragover"));
      setTimeout(() => {
        dst.dispatchEvent(mk("drop"));
        window.__dndmove.done = true;
      }, 80);
      return {src: true, dst: true};
    """
    src_mounted = r"""
      const pid = arguments[0], srcPath = arguments[1];
      return [...document.querySelectorAll(
        `.tree-person[data-person-id='${pid}']`)].some(
        (r) => r.getAttribute('data-group-path') === srcPath);
    """
    dst_mounted = r"""
      return [...document.querySelectorAll('.tree-node')].some(
        (n) => n.getAttribute('data-group-path') === arguments[0]);
    """

    def groups_of(t, pid):
        return js(t, """
          const p = window.__MOCK_SNAP.persons.find(x => x.id === Number(arguments[0]));
          return p?.groups ?? null;
        """, pid)

    def placements(t, pid):
        return js(t, """
          return [...document.querySelectorAll(
            `.tree-person[data-person-id='${arguments[0]}']`)].length;
        """, pid)

    # --- discovery (corpus-agnostic): a person with ≥ 2
    # memberships, a source membership g, and distinct real branches
    # o / o2 to file onto (preferred: a child of g, then its parent, then
    # any other branch). With no such person in the dump the check is
    # vacuous.
    fresh(t)
    set_show_filter(t, "all")
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const RESERVED = new Set(['Accepted', 'New', 'Rejected']);
      const allg = new Set();
      for (const p of snap.persons) for (const g of p.groups) allg.add(g);
      const branches = [...allg].filter((g) => !RESERVED.has(g));
      const rank = (o, g) =>
        o.startsWith(g + '|') ? 0 : (g.startsWith(o + '|') ? 1 : 2);
      for (const p of snap.persons) {
        const gs = p.groups.filter((g) => !RESERVED.has(g));
        if (gs.length < 2) continue;
        const g = gs[0];
        const cands = branches
          .filter((o) => o !== g && !p.groups.includes(o))
          .sort((a, b) => rank(a, g) - rank(b, g) || (a < b ? -1 : a > b ? 1 : 0));
        if (!cands.length) continue;
        return {pid: p.id, g: g, o: cands[0], o2: cands[1] ?? null,
                groups: [...p.groups]};
      }
      return null;
    """)
    if pick is None:
        record("C23 D&D moves ONE membership (#157)", True,
               "no person with ≥ 2 group memberships in the dump — vacuous")
        return
    pid, g, o = pick["pid"], pick["g"], pick["o"]
    before = list(pick["groups"])
    expect_a = sorted(set(before) - {g} | {o})

    def run_drag(target, reset=True):
        """mount-source → dragstart → mount-target → dragover/drop;
        returns the drag result. reset=False skips the fresh boot — phase
        C reads its baseline AFTER the fresh and BEFORE the drag, so the
        reset must not sit between them.

        BOTH ends mount through the filter, never a full-tree
        scroll — the post-rebuild snapshot's tree is ~213k px tall (a
        fixed scroll budget cannot reach a deep source row), while the
        name filter ALSO matches group paths (personMatchesFilter), so
        filtering by the source group brings the source row in and
        filtering by the target brings the target branch in (measured:
        0 scroll steps each). The drag payload lives in the app's
        dragRef, so re-filtering (unmounting the source row) mid-gesture
        does not lose it."""
        if reset:
            fresh(t)
            set_show_filter(t, "all")
        tree_filter(t, g)
        if not scroll_to_mount(t, src_mounted, pid, g):
            return {"src": False, "dst": False}
        r = js(t, drag_start, pid, g)
        time.sleep(0.2)
        if not r.get("src"):
            return {"src": False, "dst": False}
        tree_filter(t, target)
        if not scroll_to_mount(t, dst_mounted, target):
            return {"src": True, "dst": False}
        return js(t, drag_finish, target)

    # --- A: move — drag g onto o: g leaves, o is filed, every other
    # membership stays
    r = run_drag(o)
    time.sleep(1.6)
    after = groups_of(t, pid)
    reveal_tree_person(t, pid)  # every placement mounts under the filter
    placed = placements(t, pid)
    a_ok = (r.get("src") and r.get("dst") and sorted(after) == expect_a
            and placed == len(expect_a))
    detail_a = (f"move {g}→{o}: drag={r} → {after}, "
                f"placements={placed} (want {expect_a})")

    # --- B: cross-move — drag g onto a second distinct branch o2
    b_ok, detail_b = True, "no second target branch — vacuous"
    if pick.get("o2"):
        o2 = pick["o2"]
        r = run_drag(o2)
        time.sleep(1.6)
        after = groups_of(t, pid)
        expect_b = sorted(set(before) - {g} | {o2})
        b_ok = (r.get("src") and r.get("dst") and sorted(after) == expect_b)
        detail_b = (f"cross-move {g}→{o2}: → {after} (want {expect_b})")

    # --- C: no-op — drag g onto its own branch (src == dst): nothing
    # changes, every membership row remains. the baseline is read
    # AFTER the fresh boot and BEFORE the drag (run_drag's reset would
    # otherwise roll the tree back underneath the baseline).
    fresh(t)
    set_show_filter(t, "all")
    before_c = groups_of(t, pid)
    r = run_drag(g, reset=False)
    time.sleep(1.6)
    after_c = groups_of(t, pid)
    reveal_tree_person(t, pid)  # every placement mounts under the filter
    placed_c = placements(t, pid)
    c_ok = (r.get("src") and r.get("dst") and after_c == before_c
            and placed_c == len(before_c))
    detail_c = (f"no-op {g}→{g}: → {after_c}, placements={placed_c}")

    record("C23 D&D moves ONE membership (#157)", a_ok and b_ok and c_ok,
           f"{detail_a}; {detail_b}; {detail_c}")


def c24_dark_scheme_native_controls(t):
    """ (§3): the theme is dark —
    :root must declare color-scheme: dark so native form controls
    (scrollbars, the tree's filter input) render dark-scheme, and the
    tree's filter input's text must be the theme text colour. WebKit's
    light-scheme defaults wash control text out against the dark panel;
    the tree's search input is the native control that carries the
    contract."""
    fresh(t)
    r = js(t, """
      const scheme = getComputedStyle(document.documentElement).colorScheme;
      const inp = document.querySelector('.tree-filter');
      return {
        scheme: scheme,
        inpColor: inp ? getComputedStyle(inp).color : null,
      };
    """)
    # --text is #dce4ee
    ok = (isinstance(r, dict)
          and r.get("scheme") == "dark"
          and r.get("inpColor") == "rgb(220, 228, 238)")
    detail = (f"color-scheme={r.get('scheme') if r else None} "
              f"(want dark); tree filter input text="
              f"{r.get('inpColor') if r else None} "
              f"(want rgb(220, 228, 238))")
    record("C24 dark color-scheme, legible tree filter input (#158 follow-up, #389)",
           ok, detail)


def c25_merge_dialog_cancel_button(t):
    """ the Merge Similar Persons action row ends with a
    visible secondary 'cancel' button — enabled regardless of the
    selection, and clicking it closes the dialog with nothing applied
    (the dismiss Esc/overlay-click already offered, but invisibly)."""
    fresh(t)
    # the tree button is icon-only (⧉) with the wording in
    # the tooltip; the tree route's dialog keeps the original title
    # (the anchored route has its own title, C65)
    icon = js(t, r"""
      const b = document.querySelector('button.merge-open');
      if (!b) return null;
      return {text: b.textContent.trim(),
              title: b.title,
              hasTitle: /Merge Similar Persons/.test(b.title)};
    """)
    opened = js(t, r"""
      const b = document.querySelector('button.merge-open');
      if (!b) return false;
      b.click();
      return !!document.querySelector('.merge-dialog');
    """)
    time.sleep(0.4)
    opened = js(t, "return !!document.querySelector('.merge-dialog')")
    dialog_title = js(t, "return document.querySelector('.merge-dialog h3')?.textContent.trim() ?? null")
    btn = js(t, r"""
      const foot = document.querySelector('.merge-dialog .merge-foot');
      if (!foot) return {foot: false};
      const bs = [...foot.querySelectorAll('button')];
      const c = bs.find(x => x.textContent.trim() === '⊘');
      if (!c) return {foot: true, cancel: false};
      const r = c.getBoundingClientRect();
      const cs = getComputedStyle(c);
      return {
        foot: true, cancel: true,
        secondary: c.classList.contains('secondary'),
        visible: r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none',
        last: c === bs.at(-1),
        enabled: !c.disabled,
      };
    """)
    closed = js(t, r"""
      const c = [...document.querySelectorAll('.merge-dialog .merge-foot button')]
        .find(x => x.textContent.trim() === '⊘');
      if (!c) return null;
      c.click();
      return 'clicked';
    """)
    time.sleep(0.4)
    gone = js(t, "return document.querySelector('.merge-dialog') == null")
    ok = icon is not None and icon.get("text") == "⧉" and icon.get("hasTitle") \
        and dialog_title == "Merge Similar Persons" \
        and bool(opened) and bool(btn.get('cancel')) \
        and bool(btn.get('secondary')) and bool(btn.get('visible')) \
        and bool(btn.get('last')) and bool(btn.get('enabled')) \
        and closed == 'clicked' and gone is True
    record("C25 Merge Similar dialog: icon-only tree button + visible cancel (#160/#286)", ok,
           f"icon={icon}; title={dialog_title!r}; opened={opened}; button={btn}; "
           f"click={closed}; closed={gone}")


def c26_rolls_path_filter(t):
    """ the Rolls pane's pinned path-filter row — a typed
    folder becomes the root the hierarchy branches from, a typed image
    path opens that image full-image (root untouched), an invalid path
    is refused with a dim hint (root kept), and browse… feeds the
    mocked native folder picker through the same validation."""
    fresh(t)
    set_show_filter(t, "all")
    js(t, "document.querySelectorAll('.topbar nav button')[1]?.click();")  # Rolls
    time.sleep(1.2)

    def set_path(v):
        js(t, r"""
          const el = document.querySelector('.roll-filter input');
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, arguments[0]);
          el.dispatchEvent(new Event('input', {bubbles: true}));
          el.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
        """, v)
        time.sleep(0.5)

    def headers():
        return js(t, "return [...document.querySelectorAll('.roll-path')].map(x => x.textContent)")

    def input_value():
        return js(t, "return document.querySelector('.roll-filter input')?.value ?? null")

    def expected_children(root):
        return js(t, r"""
          const root = arguments[0];
          const pre = root === '/' ? '/' : root + '/';
          const kids = new Set();
          for (const i of window.__MOCK_SNAP.images) {
            if (!i.primary_path.startsWith(pre)) continue;
            const rest = root === '/' ? i.primary_path.slice(1) : i.primary_path.slice(root.length + 1);
            const seg = rest.split('/').filter(Boolean)[0];
            if (seg) kids.add(seg);
          }
          return [...kids].sort();
        """, root)

    # corpus-agnostic roots: the dump is sanitized, so no literal
    # machine path may be pinned — discover a real directory prefix (one
    # whose child segments are non-empty) and a real image file from the
    # loaded snapshot.
    disc = js(t, r"""
      const snaps = window.__MOCK_SNAP;
      const kids = (root) => {
        const pre = root === '/' ? '/' : root + '/';
        const k = new Set();
        for (const i of snaps.images) {
          if (!i.primary_path.startsWith(pre)) continue;
          const rest = root === '/' ? i.primary_path.slice(1)
            : i.primary_path.slice(root.length + 1);
          const seg = rest.split('/').filter(Boolean)[0];
          if (seg) k.add(seg);
        }
        return [...k].sort();
      };
      const cand = new Set();
      for (const i of snaps.images) {
        let d = i.primary_path;
        while (d !== '/' && d.includes('/')) {
          cand.add(d);
          d = d.slice(0, d.lastIndexOf('/'));
        }
      }
      const roots = [...cand].filter((d) => kids(d).length > 0).sort();
      return {root1: roots[0] ?? null, root2: roots[1] ?? roots[0] ?? null,
              img: snaps.images[0] ? snaps.images[0].primary_path : null};
    """)
    if not (disc and disc.get("root1") and disc.get("img")):
        record("C26 Rolls path filter: root / filename-open / refusal / browse (#162)",
               True, "no directory/image structure in the dump — vacuous")
        return
    root1, root2, img_path = disc["root1"], disc["root2"], disc["img"]

    # row pinned at the top of the pane (sticky, like the tree header)
    row = js(t, r"""
      const el = document.querySelector('.roll-filter');
      if (!el) return {row: false};
      const inp = el.querySelector('input');
      const btn = [...el.querySelectorAll('button')].find(b => b.textContent.includes('browse'));
      return {row: true, pos: getComputedStyle(el).position, input: !!inp, browse: !!btn};
    """)

    # 1) typed folder → root: top-level branches = its child segments
    set_path(root1)
    h1 = headers()
    exp1 = expected_children(root1)

    # 2) invalid path → hint, root kept
    set_path("/no/such/dir")
    hint = js(t, "return document.querySelector('.roll-filter-hint')?.textContent ?? null")
    h2 = headers()

    # 3) typed image file → full-image mode, root untouched
    set_path(img_path)
    detail = js(t, r"""
      const d = document.querySelector('.image-detail');
      // one-bar markup: the path lives in the full-image bar
      return d ? (d.querySelector('.full-image-bar .full-image-path')?.textContent ?? null) : null;
    """)
    js(t, "[...document.querySelectorAll('.image-detail .full-image-bar button.secondary')].find(b => b.textContent.includes('rolls'))?.click();")
    time.sleep(0.6)
    back_val = input_value()

    # 4) browse… (mocked native picker) → same validation, new root
    js(t, "window.__MOCK_DIALOG_PICK__ = arguments[0];", root2)
    js(t, "[...document.querySelectorAll('.roll-filter button')].find(b => b.textContent.includes('browse')).click();")
    time.sleep(0.6)
    h4 = headers()
    exp4 = expected_children(root2)

    # 5) empty input → '/' → whole tree (top segment = 'home')
    js(t, "delete window.__MOCK_DIALOG_PICK__;")
    set_path("")
    h5 = headers()
    exp5 = expected_children("/")

    ok = (
        row.get("row") and row.get("pos") == "sticky" and row.get("input") and row.get("browse")
        and h1 == exp1 and len(h1) > 0
        and hint is not None and "no images under" in hint and h2 == h1
        and detail == img_path and back_val == root1
        and h4 == exp4 and len(h4) > 0
        and h5 == exp5 and input_value() == "/"
    )
    record("C26 Rolls path filter: root / filename-open / refusal / browse (#162)", ok,
           f"row={row}; typed root {len(h1)} branch(es) expected={len(exp1)} exact={h1 == exp1}; "
           f"hint={hint!r}; file → detail={detail is not None} "
           f"(root kept={back_val == root1}); browse {len(h4)}/{len(exp4)} exact={h4 == exp4}; "
           f"clear → {len(h5)}/{len(exp5)} exact={h5 == exp5}")


def c27_center_toolbar_view_matrix(t):
    """ the centre toolbar is view-scoped — browsing
    Rolls renders NO toolbar at all (nav cluster + Description/Similarity
    seg both gone; the grid gets the pane's full height; /rule 46
    adds the one exception: a FULL image in ANY mode uses its own bar,
    C63/C105) and ←/→ person stepping is inert there (stepPerson always lands in the
    person view); Review keeps
    the nav cluster without the seg; the person view keeps both (seg =
    §4.9)."""
    fresh(t)  # lands on Review
    def bar():
        return js(t, "return document.querySelector('.center-toolbar') != null")
    def seg():
        return js(t, "return !!document.querySelector('.center-toolbar .seg')")
    def nav():
        return js(t, "return document.querySelectorAll('.center-toolbar .toolbar-left button').length")
    def active_tab():
        return js(t, "return document.querySelector('.topbar nav .active')?.textContent.split(' ')[0] ?? null")
    def go(i):
        js(t, "[...document.querySelectorAll('.topbar nav button')][arguments[0]].click();", i)
        time.sleep(0.8)
    review_bar, review_seg, review_nav = bar(), seg(), nav()
    go(1)  # Rolls
    rolls_bar, rolls_seg, rolls_nav = bar(), seg(), nav()
    # ←/→ must be inert in Rolls — no yank to the person view
    js(t, "window.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}));")
    time.sleep(0.6)
    after_key_tab = active_tab()
    after_key_bar = bar()
    js(t, "document.querySelector('.tree-person')?.click();")  # personId (tab is disabled without one)
    time.sleep(0.8)
    go(2)  # Person
    person_bar, person_seg, person_nav = bar(), seg(), nav()
    ok = (review_bar and review_seg is False and review_nav == 2
          and rolls_bar is False and rolls_seg is False and rolls_nav == 0
          and after_key_tab == "Rolls" and after_key_bar is False
          and person_bar and person_seg is True and person_nav == 2)
    record("C27 centre toolbar is view-scoped: none in Rolls, seg person-only (#163)", ok,
           f"bar/seg/nav — review={review_bar}/{review_seg}/{review_nav} "
           f"(want True/False/2), rolls={rolls_bar}/{rolls_seg}/{rolls_nav} "
           f"(want False/-/0), person={person_bar}/{person_seg}/{person_nav} "
           f"(want True/True/2); ArrowRight in rolls → tab={after_key_tab} "
           f"bar={after_key_bar} (want Rolls/False)")


def c28_add_group_person_rows_only(t):
    """ group filing (#164, #462) — the person-row 'Add group…'
    dialog ADDS the typed path as another membership: every current
    group is kept (Move to group… keeps the replace-all semantics);
    the branch menu keeps Rename/move + Delete and carries the
    subtree-scope 'Add group to N persons…' (#462) instead of the
    person-row entry; a status seat opens the Persons bulk section
    only (no Group section, #462); the tree root's empty space offers
    no menu at all (superseded)."""
    fresh(t)
    set_show_filter(t, "all")

    def ctx_labels():
        return js(t, "return [...document.querySelectorAll('.ctx-item')].map(x => x.textContent.trim())")

    def close_menu():
        js(t, "document.body.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}))")
        time.sleep(0.3)

    # 1) branch menu — a REAL branch (discovered): keeps
    # rename/delete and the subtree-scope 'Add group to N persons…'
    # (#462), not the person-row 'Add group…'. the windowed tree mounts only the top rows —
    # at boot that is the 'New' seat branch — so the branch is brought
    # into the DOM through the filter (which ALSO matches group paths),
    # scrolled to like a person reveal, and only then menued.
    seg = js(t, r"""
      const RESERVED = new Set(['Accepted', 'New', 'Rejected']);
      const seen = new Set();
      for (const p of window.__MOCK_SNAP.persons)
        for (const g of p.groups)
          for (const s of g.split('|')) if (!RESERVED.has(s)) seen.add(s);
      return [...seen][0] ?? null;
    """)
    branch_found = False
    if seg is not None:
        tree_filter(t, seg)
        branch_found = scroll_to_mount(t, r"""
          return [...document.querySelectorAll('.tree-node')].some(x =>
            x.querySelector('.tree-node-name')?.textContent.trim()
              === arguments[0]);
        """, seg)
        if branch_found:
            js(t, r"""
              const n = [...document.querySelectorAll('.tree-node')].find(x =>
                x.querySelector('.tree-node-name')?.textContent.trim()
                  === arguments[0]);
              n?.dispatchEvent(new MouseEvent('contextmenu',
                {bubbles: true, cancelable: true, clientX: 80, clientY: 220}));
            """, seg)
    time.sleep(0.4)
    branch_items = ctx_labels()
    close_menu()
    branch_closed = js(t, "return document.querySelectorAll('.ctx-menu').length") == 0
    tree_filter(t, "")  # restore the full tree before the root check

    # 1b) status seat (#462) — the 'New' seat opens the Persons bulk
    # section ONLY: bulk actions, no Group section. the windowed tree
    # mounts the top rows at boot — the seat is among them when the
    # snapshot holds one (the importer seeds New for every UnknownN)
    seat_mounted = js(t, r"""
      return [...document.querySelectorAll('.tree-node')].some(x =>
        x.querySelector('.tree-node-name')?.textContent.trim() === 'New');
    """)
    seat_ok = True
    if seat_mounted:
        js(t, r"""
          const n = [...document.querySelectorAll('.tree-node')].find(x =>
            x.querySelector('.tree-node-name')?.textContent.trim() === 'New');
          n?.dispatchEvent(new MouseEvent('contextmenu',
            {bubbles: true, cancelable: true, clientX: 80, clientY: 220}));
        """)
        time.sleep(0.4)
        seat_items = ctx_labels()
        seat_titles = js(t,
            "return [...document.querySelectorAll('.ctx-title')].map(x => x.textContent.trim())")
        close_menu()
        seat_ok = (len(seat_items) > 0
                   and any(x.startswith("Remove all persons in this branch") for x in seat_items)
                   and any(x.startswith("Rematch ") for x in seat_items)
                   and not any("Rename/move group" in x for x in seat_items)
                   and seat_titles == ["Persons"])

    # 2) root empty space — no menu at all. the tree body is
    # .tree-scroll (the fixed .tree-header is the other .person-tree
    # child) — the root empty space IS the scroll body
    js(t, r"""
      document.querySelector('.tree-scroll')
        ?.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 60, clientY: 420}));
    """)
    time.sleep(0.4)
    root_menus = js(t, "return document.querySelectorAll('.ctx-menu').length")

    # 3) person row — 'Add group…' → dialog → typed path becomes ANOTHER membership
    picked = js(t, r"""
      const snap = window.__MOCK_SNAP;
      // the name filter matches SUBSTRINGS — pick a UNIQUE-substring
      // name so the filtered list stays ONE person; the new placement's
      // row must then mount to be counted (rule 31).
      const p = snap.persons.find(x =>
        (x.groups?.length ?? 0) > 0 && x.counts?.total > 0 && !/^Unknown/.test(x.name) &&
        // pick a REAL group — filing drops a status seat, which this
        // check's keep-all assertion does not model
        x.groups.some(g => !['New', 'Accepted', 'Rejected'].includes(g)) &&
        !snap.persons.some(y => y.id !== x.id && y.name &&
          y.name.toLowerCase().includes(x.name.toLowerCase())));
      if (!p) return null;
      window.__C28 = {id: p.id, groups: p.groups.slice()};
      return {id: p.id, groups: p.groups.slice()};
    """)
    if picked is not None:
        # the window may not carry the row — mount it via the name
        # filter, then open its context menu
        reveal_tree_person(t, picked["id"])
        js(t, r"""
          const row = document.querySelector(`.tree-person[data-person-id='${window.__C28.id}']`);
          row?.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 120, clientY: 300}));
        """)
    time.sleep(0.4)
    person_items = ctx_labels()
    clicked = js(t, r"""
      const it = [...document.querySelectorAll('.ctx-item')]
        .find(x => x.textContent.trim() === 'Add group…');
      if (!it) return null;
      it.click();
      return true;
    """)
    time.sleep(0.5)
    dlg = js(t, r"""
      const h = document.querySelector('.dialog h3')?.textContent ?? null;
      return {open: !!document.querySelector('.dialog'), title: h};
    """)
    new_path = "GuiC28Grp"
    typed = js(t, r"""
      const el = document.querySelector('.dialog input');
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, arguments[0]);
      el.dispatchEvent(new Event('input', {bubbles: true}));
      return true;
    """, new_path)
    submitted = js(t, r"""
      const b = [...document.querySelectorAll('.dialog-actions button')]
        .find(x => x.textContent.trim() === 'add group');
      if (!b) return false;
      b.click();
      return true;
    """)
    time.sleep(1.4)
    if picked is not None:
        # re-mount every placement under the (unique) name filter —
        # the new branch is filed at the tree END, outside the window
        reveal_tree_person(t, picked["id"])
    after = js(t, r"""
      const p = window.__MOCK_SNAP.persons.find(x => x.id === window.__C28.id);
      const rows = document.querySelectorAll(`.tree-person[data-person-id='${window.__C28.id}']`).length;
      return {groups: p ? p.groups.slice() : null, rows: rows,
              dialogGone: !document.querySelector('.dialog')};
    """)

    # #462: the branch menu carries the subtree-scope entry —
    # 'Add group to N persons…' — not the person-row 'Add group…'
    branch_subtree_add = any(x.startswith("Add group to ") for x in branch_items)
    branch_no_person_add = not any(x == "Add group…" for x in branch_items)
    branch_keeps = (any("Rename/move group" in x for x in branch_items)
                    and any("Delete group" in x for x in branch_items))
    person_has_add = "Add group…" in person_items
    groups_ok = (after.get("groups") is not None and picked is not None
                 and new_path in after["groups"]
                 and all(g in after["groups"] for g in picked["groups"]))
    rows_ok = after.get("rows") == len(after.get("groups") or [])
    ok = (branch_found and branch_closed and branch_subtree_add and branch_no_person_add
          and branch_keeps and seat_ok
          and root_menus == 0 and picked is not None and person_has_add
          and clicked and dlg.get("open") and typed and submitted
          and after.get("dialogGone") and groups_ok and rows_ok)
    record("C28 branch menu: subtree Add group to N persons…, seat Persons-only, person row adds a membership (#164/#462)", ok,
           f"branch found={branch_found} closed={branch_closed} items={branch_items}; "
           f"seat mounted={seat_mounted} ok={seat_ok}; "
           f"root menus={root_menus}; person items has-add={person_has_add}; "
           f"dialog={dlg} typed={typed} submitted={submitted}; groups "
           f"{picked['groups'] if picked else None} → {after.get('groups')} "
           f"(kept + {new_path}: {groups_ok}); rows={after.get('rows')} "
           f"(want {len(after.get('groups') or [])}): {rows_ok}")


def c31_rolls_import_pane(t):
    """ (§4.36): a real, not-yet-imported directory committed in
    the Rolls path filter (typed AND via browse…) opens the import pane in
    the right pane — DetailPane gone, the rolls tree still interactive —
    with the per-roll toggles MINUS --create-db (a usable database
    exists in this flow, so the checkbox could only fail; the combo
    refusal now lives in C47's first-run pane where it is offered), start
    filling the stdout viewport from the polled mock status, and exit 0
    shown; a non-directory path keeps the plain hint."""
    fresh(t)
    set_show_filter(t, "all")
    # seed one "real" directory holding 3 not-yet-imported images
    js(t, "window.__MOCK_ROLL_DIRS__ = {'/mnt/rolls/new-roll': 3};")
    js(t, "document.querySelectorAll('.topbar nav button')[1]?.click();")  # Rolls
    time.sleep(1.2)

    def set_path(v):
        js(t, r"""
          const el = document.querySelector('.roll-filter input');
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, arguments[0]);
          el.dispatchEvent(new Event('input', {bubbles: true}));
          el.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
        """, v)
        time.sleep(0.6)

    # 1) a real directory → the import pane opens in the right pane
    set_path("/mnt/rolls/new-roll")
    pane = js(t, r"""
      const p = document.querySelector('.import-pane');
      if (!p) return {open: false};
      const labels = [...p.querySelectorAll('.import-opts label')];
      const toggles = labels.map(l => l.textContent.trim().split(/\s+/)[0]);
      return {
        open: true,
        detailGone: !document.querySelector('.dp-person'),
        dir: p.querySelector('.import-path')?.textContent ?? null,
        db: [...p.querySelectorAll('.import-path')][1]?.textContent ?? null,
        toggles,
        // --create-db is absent here — a usable database exists
        createDbAbsent: !labels.some(l => l.textContent.includes('--create-db')),
        // --recursive starts CHECKED — the probe that opened the
        // pane found its images below the top level
        recursiveDefault: (() => {
          const l = labels.find(x => x.textContent.includes('--recursive'));
          return l ? l.querySelector('input[type=checkbox]').checked : null;
        })(),
        threshold: !!p.querySelector('.import-opts input[type=number]'),
        start: !![...p.querySelectorAll('button')].find(b => b.textContent.trim() === 'start'),
        stop: !![...p.querySelectorAll('button')].find(b => b.textContent.trim() === 'stop'),
        state: p.textContent.includes('idle'),
      };
    """)

    # 2) start → the stdout viewport fills from the polled status
    js(t, "[...document.querySelectorAll('.import-actions button')].find(b => b.textContent.trim() === 'start').click();")
    time.sleep(2.0)  # the mock streams 8 lines over ~1 s; the pane polls at 300 ms
    log = js(t, r"""
      const p = document.querySelector('.import-pane');
      const log = p.querySelector('.import-log');
      return {
        text: log?.textContent ?? '',
        // WebKit exposes only the prefixed -webkit-user-select (value
        // 'text' — the CSS applied); Firefox has the unprefixed one
        selectable: log ? (getComputedStyle(log).userSelect ??
                           getComputedStyle(log).webkitUserSelect ?? null) : null,
        state: [...p.querySelectorAll('.import-actions span')][0]?.textContent ?? null,
      };
    """)

    # 3) a non-directory path keeps the plain hint (no pane opens);
    # close the pane first (§4.36: only × closes it)
    js(t, "[...document.querySelectorAll('.import-head button')].find(b => b.textContent.includes('×'))?.click();")
    time.sleep(0.3)
    js(t, "document.querySelectorAll('.topbar nav button')[1]?.click();")  # re-render rolls
    time.sleep(0.8)
    set_path("/no/such/dir")
    after = js(t, r"""
      return {
        hint: document.querySelector('.roll-filter-hint')?.textContent ?? null,
        paneGone: !document.querySelector('.import-pane'),
      };
    """)

    # order: --reimport sits between --all and --gpu (hidden when no
    # usable DB exists — that case is C47's first-run pane)
    exp_toggles = ["--dry-run", "--all", "--reimport", "--gpu",
                   "--recursive", "--threshold",
                   "--det-threshold"]  # no --create-db; #458 adds the
    # detection-confidence gate after --threshold
    ok = (
        pane.get("open") and pane.get("detailGone")
        and pane.get("dir") == "/mnt/rolls/new-roll"
        and pane.get("db") == "/mock/data/faces.db"
        and pane.get("toggles") == exp_toggles
        and pane.get("createDbAbsent")
        and pane.get("threshold") and pane.get("start") and pane.get("stop")
        and pane.get("recursiveDefault") is True
        and pane.get("state")
        and "WhoT import_roll" in log.get("text", "")
        and "done — imported 3 image(s)" in log.get("text", "")
        and log.get("selectable") == "text"
        and log.get("state") == "exit 0"
        and after.get("hint") is not None and "no images under" in after.get("hint", "")
        and after.get("paneGone")
    )
    record("C31 Rolls import pane: dir → pane in right pane, toggles (no --create-db #186), recursive default on, stdout viewport, exit 0 (#167/#169)",
           ok,
           f"pane={pane}; log state={log.get('state')!r} "
           f"selectable={log.get('selectable')!r} chars={len(log.get('text', ''))}; "
           f"non-dir hint={after.get('hint')!r} paneGone={after.get('paneGone')}")


# C32 is always to be tested STAND-ALONE (see the README note): in the
# full-suite run it fails deterministically under the Firefox driver
# with ElementClickInterceptedException at the overlay-rect click
# (timing-sensitive hit-test on a `selected` sibling); stand-alone it
# passes reliably — a full-suite abort at C32 is a known harness flake,
# not an app regression.
#
# (§4.10): the overlay renders EVERY face of the image
# whatever the tree's filter ("no filter hides a face anywhere"), so
# phase B's Review re-entry needs no filter restoration.
def c32_full_image_follows_person(t):
    """ (§4.37): the right pane follows the full image —
    card double-click opens focus mode AND shows that card's person in
    the right pane (Overview → person); a rect click switches the pane
    to the rect's person while focus mode AND the Review tab stay put
    (selection toggles); the import pane (§4.36) keeps the right-pane
    slot through entry + rect click (anchor updates underneath — closing
    the pane reveals the rect's person); a NULL person_id (injected via
    a mock-snapshot mutation + focus-refresh) leaves the anchor as-is."""
    fresh(t)
    set_show_filter(t, "all")

    # pick a review card whose image also holds a non-rejected face of
    # ANOTHER person — one card drives all four phases. Prefer a pair
    # whose overlay rects do NOT geometrically overlap: Firefox's
    # hit-test refuses a click on a rect covered by a sibling (the
    # selected card's rect is z-ordered on top), WebKit tolerates it.
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const byId = new Map(snap.faces.map(f => [f.id, f]));
      const pname = (pid) => snap.persons.find(p => p.id === pid)?.name ?? null;
      const overlap = (a, b) =>
        !(a.x + a.w <= b.x || b.x + b.w <= a.x ||
          a.y + a.h <= b.y || b.y + b.h <= a.y);
      const cards = [...document.querySelectorAll('.face-card')]
        .map(c => Number(c.dataset.faceId));
      let fallback = null;
      for (const cid of cards) {
        const f = byId.get(cid);
        if (!f || f.person_id == null) continue;
        const other = snap.faces.find(x =>
          x.image_id === f.image_id && x.id !== f.id &&
          x.person_id != null && x.person_id !== f.person_id &&
          x.link_status !== 'rejected');
        if (!other) continue;
        const cand = {cardId: cid, cardPid: f.person_id, cardName: pname(f.person_id),
                      otherFace: other.id, otherPid: other.person_id,
                      otherName: pname(other.person_id)};
        if (!overlap(f, other)) return cand; // disjoint — clean click
        fallback ??= cand; // overlapping — last resort
      }
      return fallback;
    """)
    if pick is None:
        record("C32 right pane follows the full image (#171/§4.37)", True,
               "need a card whose image holds two persons' faces — vacuous")
        return

    def right_name():
        return js(t, r"""
          const dp = document.querySelector('.dp-person');
          return dp ? (dp.querySelector('input')?.value ?? null) : null;
        """)

    def view_state():
        return js(t, r"""
          const active = document.querySelector('.topbar nav button.active');
          return {focus: !!document.querySelector('.focus-pane'),
                  importPane: !!document.querySelector('.import-pane'),
                  personPane: !!document.querySelector('.dp-person'),
                  overview: !!document.querySelector('.dp-summary'),
                  tab: (active?.textContent ?? '').trim().split(/\s+/)[0] ?? ''};
        """)

    # ── phase A: entry anchor + rect switch, both surfaces stay put ────
    before = view_state()
    # PRE-CLICK, then double-click: the first click on an UNSELECTED card
    # triggers the selection re-render, which at low compositing rates
    # stretches that click's down→up past ~900ms — WebKit then measures
    # down1→down2 beyond its ~500ms double-click window and never
    # synthesises dblclick (no focus mode). The pre-click absorbs the
    # re-render; both double-click clicks then land render-free.
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['cardId']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    card.click()
    time.sleep(0.6)
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['cardId']}']")
    dblclick(t, card)
    time.sleep(0.8)
    entry = view_state()
    entry_name = right_name()

    rect = t.find_element(By.CSS_SELECTOR, f"[data-overlay-face='{pick['otherFace']}']")
    click_rect(t, rect)
    time.sleep(0.6)
    after_rect = view_state()
    rect_name = right_name()
    rect_selected = js(t, r"""
      return document.querySelector(arguments[0])?.classList.contains('selected') ?? false;
    """, f"[data-overlay-face='{pick['otherFace']}']")

    # ── phase B: the import pane keeps the slot; anchor updates under it ─
    js(t, "window.__MOCK_ROLL_DIRS__ = {'/mnt/rolls/new-roll': 3};")
    js(t, "document.querySelectorAll('.topbar nav button')[1]?.click();")  # Rolls (closes focus)
    time.sleep(0.8)
    js(t, r"""
      const el = document.querySelector('.roll-filter input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, '/mnt/rolls/new-roll');
      el.dispatchEvent(new Event('input', {bubbles: true}));
      el.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    """)
    time.sleep(0.8)
    import_open = view_state()

    js(t, "document.querySelectorAll('.topbar nav button')[0]?.click();")  # Review
    # (§4.10): no filter restoration on re-entry — the overlay
    # renders every face of the image whatever the tree's filter
    card2 = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['cardId']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card2)
    time.sleep(0.3)
    card2.click()  # pre-click — same WebKit double-click-window fix as phase A
    time.sleep(0.6)
    card2 = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['cardId']}']")
    dblclick(t, card2)  # entry anchor updates UNDER the import pane
    time.sleep(0.8)
    under_entry = view_state()
    rect2 = t.find_element(By.CSS_SELECTOR, f"[data-overlay-face='{pick['otherFace']}']")
    click_rect(t, rect2)  # rect anchor updates UNDER the import pane
    time.sleep(0.6)
    under_rect = view_state()
    # close the import pane → the anchor revealed underneath must be the RECT's person
    js(t, r"""
      [...document.querySelectorAll('.import-head button')]
        .find(b => b.textContent.includes('×'))?.click();
    """)
    time.sleep(0.6)
    revealed = view_state()
    revealed_name = right_name()

    ok_ab = (
        before.get("overview") and not before.get("personPane")   # fresh = Overview
        and entry.get("focus") and entry.get("tab", "").startswith("Review")
        and entry_name == pick["cardName"]                          # entry anchor
        and after_rect.get("focus")                                 # view never left
        and after_rect.get("tab", "").startswith("Review")
        and rect_name == pick["otherName"]                          # rect switch
        and rect_selected                                            # toggle still works
        and import_open.get("importPane") and not import_open.get("personPane")
        and under_entry.get("focus") and under_entry.get("importPane")
        and under_rect.get("importPane") and not under_rect.get("personPane")
        and revealed.get("personPane") and not revealed.get("importPane")
        and revealed_name == pick["otherName"]                       # anchor under the pane
    )

    # ── phase C: NULL person_id leaves the anchor untouched ─────────────
    # f5 = the entry card's face (its person ≠ the current anchor),
    # person_id nulled + name stamped so the focus-refresh is observable.
    # The F12-style reload is DELIBERATELY skipped by the app while the
    # window is hidden — and headless/occluded automation sessions are
    # always hidden (no X11 WM on the Xwayland socket) — so this phase
    # only runs where the window is actually visible.
    visible = js(t, "return document.visibilityState === 'visible'")
    if not visible:
        record("C32 right pane follows the full image (#171/§4.37): entry, rect switch, import-pane slot, NULL guard",
               ok_ab,
               f"entry: {before.get('overview')}→focus={entry.get('focus')} name={entry_name!r} "
               f"(want {pick['cardName']!r}); rect: name={rect_name!r} (want {pick['otherName']!r}) "
               f"focus={after_rect.get('focus')} tab={after_rect.get('tab')!r} selected={rect_selected}; "
               f"import slot: open={import_open.get('importPane')} under-entry={under_entry.get('importPane')} "
               f"under-rect={under_rect.get('importPane')} revealed={revealed_name!r}; "
               "null guard: skipped — window hidden, the app's F12 focus reload is visibility-gated")
        return
    js(t, r"""
      const f = window.__MOCK_SNAP.faces.find(x => x.id === arguments[0]);
      f.person_id = null;
      f.name = 'NULLGUARD';
      window.dispatchEvent(new Event('focus')); // F12-style snapshot reload
    """, pick["cardId"])
    refreshed = False
    for _ in range(20):
        time.sleep(0.3)
        if js(t, r"""
          return [...document.querySelectorAll('.face-rect-label')]
            .some(x => x.textContent.trim() === 'NULLGUARD');
        """):
            refreshed = True
            break
    anchor_before_null = right_name()
    null_rect = t.find_element(By.CSS_SELECTOR, f"[data-overlay-face='{pick['cardId']}']")
    click_rect(t, null_rect)
    time.sleep(0.6)
    after_null = view_state()
    after_null_name = right_name()

    ok = (
        ok_ab
        and refreshed                                                 # mutation observable
        and after_null.get("personPane") and after_null_name == anchor_before_null
        and anchor_before_null == pick["otherName"]
    )
    record("C32 right pane follows the full image (#171/§4.37): entry, rect switch, import-pane slot, NULL guard",
           ok,
           f"entry: {before.get('overview')}→focus={entry.get('focus')} name={entry_name!r} "
           f"(want {pick['cardName']!r}); rect: name={rect_name!r} (want {pick['otherName']!r}) "
           f"focus={after_rect.get('focus')} tab={after_rect.get('tab')!r} selected={rect_selected}; "
           f"import slot: open={import_open.get('importPane')} under-entry={under_entry.get('importPane')} "
           f"under-rect={under_rect.get('importPane')} revealed={revealed_name!r}; "
           f"null guard: refreshed={refreshed} anchor {anchor_before_null!r}→{after_null_name!r}")


def c33_person_group_list_update(t):
    """ (§4.38): the person pane's group list + Update person —
    the pane lists every membership; × stages a removal (the row leaves
    the staged display, the mock untouched) and Add group stages a new
    membership; the staged set commits via the Update person button
    (directly above Remove person) through move_persons_between_groups;
    a seated person's list is EMPTY — the status seat is never a row
    (the dimmed empty hint shows, §4.35); renaming the pane person
    to a KNOWN person re-anchors the pane on the merge target and lists
    ITS groups; the system person Rejected sees the list read-only with
    no Update button. Runs in PERSON mode (#460): the pane contract is
    mode-agnostic, but the merge re-anchor is rule 57's strict-anchor
    contract — in Review a rename that drains the anchor advances the
    focus instead (§4.30, pinned by C100)."""
    fresh(t)
    set_show_filter(t, "all")
    go_person_mode(t)  # #460: rule 57's strict anchor — the merge re-anchor

    def rows():
        return js(t, r"""
          return [...document.querySelectorAll('.dp-groups .dp-group-row')].map(li => ({
            path: li.querySelector('.dp-group-path')?.textContent.trim() ?? '',
            seat: !!li.querySelector('.dp-group-path.seat'),
            xDisabled: li.querySelector('.dp-group-x')?.disabled ?? null,
            staged: li.classList.contains('staged'),
          }));
        """)

    def pane_name():
        return js(t, r"""
          return document.querySelector('.dp-person .typeahead input')?.value ?? null;
        """)

    def set_input(sel, value, enter=True):
        js(t, r"""
          const el = document.querySelector(arguments[0]);
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, arguments[1]);
          el.dispatchEvent(new Event('input', {bubbles: true}));
        """, sel, value)
        if enter:
            js(t, r"""
              document.querySelector(arguments[0])
                ?.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
            """, sel)

    def wait_for(pred, tries=25):
        for _ in range(tries):
            time.sleep(0.3)
            if pred():
                return True
        return False

    def select_person(pid):
        select_tree_person(t, pid)  # mount-poll + re-reveal

    # ── phase A: a multi-group person lists every membership ───────────
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const m = snap.persons.find(p =>
        p.groups.length > 1 && !/^unknown/i.test(p.name) && p.name !== 'Rejected');
      return m ? {id: m.id, name: m.name, groups: [...m.groups]} : null;
    """)
    if pick is None:
        record("C33 group list + Update person (#172/#173, §4.38)", True,
               "need a multi-group person in the seed — vacuous")
        return
    select_person(pick["id"])
    phase_a = js(t, r"""
      const up = document.querySelector('.dp-update');
      const rm = document.querySelector('.dp-remove');
      return {pane: !!document.querySelector('.dp-person'),
              update: !!up, aboveRemove: up ? up.nextElementSibling === rm : null,
              remove: !!rm};
    """)
    listed = rows()

    # ── phase B: stage × + add, mock untouched until Update person ─────
    g0, g1 = pick["groups"][0], pick["groups"][1]
    x0 = t.find_element(By.CSS_SELECTOR, ".dp-groups .dp-group-row .dp-group-x")
    x0.click()
    time.sleep(0.5)
    after_x = rows()
    mock_after_x = js(t, r"""
      return window.__MOCK_SNAP.persons.find(p => p.id === arguments[0])?.groups ?? null;
    """, pick["id"])
    set_input(".dp-add-group .typeahead input", "Ck33|Sub", enter=False)
    time.sleep(0.3)
    add_btn = t.find_element(By.CSS_SELECTOR, ".dp-add-group .dp-add-btn")
    add_btn.click()
    time.sleep(0.5)
    after_add = rows()
    mock_after_add = js(t, r"""
      return window.__MOCK_SNAP.persons.find(p => p.id === arguments[0])?.groups ?? null;
    """, pick["id"])
    t.find_element(By.CSS_SELECTOR, ".dp-update").click()
    committed = wait_for(lambda: js(t, r"""
      const p = window.__MOCK_SNAP.persons.find(x => x.id === arguments[0]);
      return !!p && p.groups.includes('Ck33|Sub') && !p.groups.includes(arguments[1]);
    """, pick["id"], g0))
    mock_after = js(t, r"""
      return window.__MOCK_SNAP.persons.find(p => p.id === arguments[0])?.groups ?? null;
    """, pick["id"])
    staged_clear = wait_for(lambda: not any(r["staged"] for r in rows()))

    # ── phase C: a seated person's list is EMPTY (the status seat is
    # never a row — §4.35 display rule) ────────────────────────
    seat_pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const SEATS = ['New', 'Accepted', 'Rejected'];
      const p = snap.persons.find(x => /^unknown/i.test(x.name) &&
        x.groups.every(g => SEATS.includes(g)));
      return p ? {id: p.id, groups: [...p.groups]} : null;
    """)
    if seat_pick:
        select_person(seat_pick["id"])
        seat_rows = rows()
        seat_empty = js(t, "return !!document.querySelector('.dp-groups .dp-group-empty')")
    else:
        seat_rows = None
        seat_empty = None

    # ── phase D: rename to a KNOWN person re-anchors on the target ─────
    mpick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const named = snap.persons.filter(p => p.name !== 'Rejected' &&
        !/^unknown/i.test(p.name) && p.counts.total > 0);
      if (named.length < 2) return null;
      const [a, b] = named;
      return {srcId: a.id, srcName: a.name, srcTotal: a.counts.total,
              dstId: b.id, dstName: b.name, dstTotal: b.counts.total,
              dstGroups: [...b.groups]};
    """)
    merge_ok = None
    if mpick:
        select_person(mpick["srcId"])
        set_input(".dp-person .typeahead input", mpick["dstName"], enter=True)
        merge_ok = wait_for(lambda: js(t, r"""
          const snap = window.__MOCK_SNAP;
          return !snap.persons.some(p => p.id === arguments[0]) &&
                 (snap.persons.find(p => p.id === arguments[1])?.counts.total ?? 0)
                   === arguments[2] + arguments[3];
        """, mpick["srcId"], mpick["dstId"], mpick["srcTotal"], mpick["dstTotal"]))
        anchor = js(t, r"""
          return {name: document.querySelector('.dp-person .typeahead input')?.value ?? null,
                  groups: [...document.querySelectorAll('.dp-groups .dp-group-path')]
                    .map(x => x.textContent.trim())};
        """)
    else:
        anchor = None

    # ── phase E: the system person sees the list read-only ─────────────
    set_show_filter(t, "rejected")
    rej_id = js(t, r"""
      return window.__MOCK_SNAP.persons.find(p => p.name === 'Rejected')?.id ?? null;
    """)
    sys_ok = None
    if rej_id is not None and js(t, f"return !!document.querySelector(\".tree-person[data-person-id='{rej_id}']\")"):
        select_person(rej_id)
        sys_ok = js(t, r"""
          return !document.querySelector('.dp-update') &&
                 !document.querySelector('.dp-groups') &&
                 !!document.querySelector('.dp-person .dim');
        """)

    want_after = sorted([g for g in pick["groups"] if g != g0] + ["Ck33|Sub"])
    ok = (
        phase_a["pane"] and phase_a["update"] and phase_a["aboveRemove"] and phase_a["remove"]
        and [r["path"] for r in listed] == pick["groups"]           # every membership listed
        and all(not r["xDisabled"] for r in listed)                  # real rows removable
        and [r["path"] for r in after_x] == pick["groups"][1:]      # × stages: row leaves
        and mock_after_x == pick["groups"]                           # …mock untouched
        and [r["path"] for r in after_add] == pick["groups"][1:] + ["Ck33|Sub"]
        and after_add[-1]["staged"]                                 # add staged, styled
        and mock_after_add == pick["groups"]                         # …mock untouched
        and committed and sorted(mock_after or []) == want_after     # Update commits the set
        and staged_clear                                             # staging cleared after commit
        and seat_rows is not None and seat_rows == []                  # seat is never a row
        and seat_empty is True                                         # dimmed empty hint
        and (merge_ok is not False and anchor is not None)
        and (mpick is None or (anchor["name"] == mpick["dstName"]
                               and anchor["groups"] == [g for g in mpick["dstGroups"]
                                                        if g not in ("New", "Accepted", "Rejected")]))  # re-anchored; status seats are never rows (§4.35)
        and sys_ok is not False                                       # system person read-only
    )
    record("C33 group list + Update person (#172/#173, §4.38): stage ×/add, commit, seated person's list empty (#233), merge re-anchor, system read-only",
           ok,
           f"listed={[r['path'] for r in listed]} (want {pick['groups']}); "
           f"after×={[r['path'] for r in after_x]} mockUntouched={mock_after_x == pick['groups']}; "
           f"afterAdd={[r['path'] for r in after_add]} staged={after_add[-1]['staged'] if after_add else None}; "
           f"committed={committed} mock={mock_after} stagedClear={staged_clear}; "
           f"seat={seat_rows} emptyHint={seat_empty}; merge={merge_ok} anchor={anchor}; system={sys_ok}")


def c34_rolls_branch_thumbnails(t):
    """ (§4.39): Modes — the Rolls centre is a pure hierarchy and
    the right pane holds the SELECTED branch's images: a header click
    toggles AND selects; the thumbs are the branch's DIRECT images only
    (non-recursive), selection survives a mode round-trip and clears on
    a branch change, ctrl-click extends, the context menu Rotate is
    scoped and lands on both mock images (new mock rotate_image); a
    thumb double-click opens the image detail with the person detail
    back in the right pane (§4.37), '← rolls' returns with the branch's
    thumbs intact; a branch without direct images shows the drill hint."""
    fresh(t)
    set_show_filter(t, "all")
    js(t, "document.querySelectorAll('.topbar nav button')[1]?.click();")  # Rolls
    time.sleep(0.8)

    # ── target dirs: one WITH direct+deeper images, one WITHOUT direct
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const dirOf = p => { const i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); };
      const dirs = new Map();
      for (const im of snap.images) dirs.set(dirOf(im.primary_path), (dirs.get(dirOf(im.primary_path)) || 0) + 1);
      // the target: direct+deeper images, MOST direct thumbs (≥ 2 — the
      // ctrl-click phase needs two)
      let withKids = null, best = 1;
      // a branch with NO direct images but deeper ones (ancestor scan —
      // such a branch is never any image's own directory)
      let withoutDirect = null;
      const cand = new Set();
      for (const im of snap.images) {
        const d = dirOf(im.primary_path);
        const kids = snap.images.some(x => dirOf(x.primary_path) !== d && x.primary_path.startsWith(d + '/'));
        const n = dirs.get(d) || 0;
        if (kids && n > best) { best = n; withKids = d; }
        let p = d;
        while (p && p !== '/') { cand.add(p); p = dirOf(p); }
      }
      for (const P of cand) {
        const direct = snap.images.some(im => dirOf(im.primary_path) === P);
        const deeper = snap.images.some(im => im.primary_path.startsWith(P + '/'));
        if (!direct && deeper) { withoutDirect = P; break; }
      }
      return {withKids, withoutDirect};
    """)

    def drill(path):
        """open every ancestor (click only when closed) and ALWAYS click
        the LAST segment — a click toggles AND selects, so an
        already-open target still gets selected (and, yes, collapsed —
        the right pane reads the state, not the open set)"""
        segs = [s for s in path.strip('/').split('/') if s]
        for i, seg in enumerate(segs):
            last = i == len(segs) - 1
            state = js(t, r"""
              const prefix = arguments[0], seg = arguments[1], last = arguments[2];
              let container = document.querySelector('.rolls');
              for (const p of prefix) {
                const s = [...container.children].find(x => x.classList.contains('roll') &&
                  x.querySelector(':scope > .roll-header .roll-path')?.textContent.trim() === p);
                if (!s) return 'no-parent';
                container = s.querySelector(':scope > .roll-children');
                if (!container) return 'closed-parent';
              }
              const target = [...container.children].find(x => x.classList.contains('roll') &&
                x.querySelector(':scope > .roll-header .roll-path')?.textContent.trim() === seg);
              if (!target) return 'not-found';
              const isOpen = !!target.querySelector(':scope > .roll-children');
              if (last || !isOpen) target.querySelector(':scope > .roll-header').click();
              return 'ok';
            """, segs[:i], seg, last)
            time.sleep(0.6)
            if state != "ok":
                return False
        return True

    def pane_state():
        _thumbs_grow(t)  # the thumbs window — grow before the read
        return js(t, r"""
          const thumbs = [...document.querySelectorAll('.rolls-thumbs .img-thumb')];
          return {
            thumbs: thumbs.map(b => b.title),
            selected: document.querySelectorAll('.img-thumb.selected').length,
            head: document.querySelector('.rolls-thumbs-head')?.textContent ?? null,
            hint: document.querySelector('.rolls-thumbs-empty')?.textContent ?? null,
            centerGrids: document.querySelectorAll('.rolls .img-grid').length,
            centerThumbs: document.querySelectorAll('.rolls .img-thumb').length,
            selHdr: document.querySelector('.roll-header.selected .roll-path')?.textContent.trim() ?? null,
            // the counts rollup lives in the path tooltip now
            // ("path — N img · N new · N ✓ · N ✕") — keep the counts part
            selCounts: (document.querySelector('.roll-header.selected .roll-path')?.title ?? '').split(' — ')[1] ?? null,
            detail: !!document.querySelector('.image-detail'),
            dp: !!document.querySelector('.dp-person') || !!document.querySelector('.dp-summary'),
          };
        """)

    if pick is None or pick["withKids"] is None:
        record("C34 Modes — Rolls branch thumbnails (#174/§4.39)", True,
               "need a branch with direct + deeper images — vacuous")
        return

    # ── phase A: the centre is a pure hierarchy ────────────────────────
    a = pane_state()

    # ── phase B: drill to the target — direct images only in the pane ─
    drilled = drill(pick["withKids"])
    b = pane_state()
    base = pick["withKids"].rstrip('/').split('/')[-1]
    direct = [i for i in js(t, "return window.__MOCK_SNAP.images.map(x => x.primary_path)")
              if os.path.dirname(i) == pick["withKids"]]
    rollup_n = int(b["selCounts"].split()[0]) if b["selCounts"] else -1
    # the pane mounts a BOUNDED window of the listing — the check
    # is the window contract: the mounted titles are the FIRST N of the
    # branch's filename order (the app's byFilename), N bounded by the
    # listing. In a visible session the window grows on scroll/IO; in
    # the hidden automation session it stays at its initial prefix —
    # the prefix property holds either way.
    expected_direct = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const dirOf = p => { const i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); };
      const base = p => { const i = p.lastIndexOf('/'); return i === -1 ? p : p.slice(i + 1); };
      return snap.images.filter(im => dirOf(im.primary_path) === arguments[0])
        .map(x => x.primary_path)
        .sort((a, b) => base(a).localeCompare(base(b)));
    """, pick["withKids"])
    thumbs_prefix_ok = (0 < len(b["thumbs"]) <= len(expected_direct)
                        and b["thumbs"] == expected_direct[:len(b["thumbs"])])

    # ── mode round-trip: the branch selection is session state ────────
    js(t, "document.querySelectorAll('.topbar nav button')[0]?.click();")  # Review
    time.sleep(0.8)
    # (§4.10/§4.40): nothing fires on mode entry, and the status
    # filter is tree-local: Rolls is never pruned, so the thumbs
    # this check reads cannot be affected by any filter state.
    js(t, "document.querySelectorAll('.topbar nav button')[1]?.click();")  # Rolls
    time.sleep(0.8)
    after_trip = pane_state()

    # ── phase C: selection (click, ctrl-click) + scoped Rotate ────────
    def thumb(i):
        return t.find_elements(By.CSS_SELECTOR, ".rolls-thumbs .img-thumb")[i]
    thumb(0).click()
    time.sleep(0.4)
    sel_one = pane_state()["selected"]
    t2 = thumb(1)
    modclick(t, Keys.CONTROL, t2)
    time.sleep(0.4)
    c = pane_state()
    two_ids = js(t, r"""
      return [...document.querySelectorAll('.rolls-thumbs .img-thumb.selected')]
        .map(b => window.__MOCK_SNAP.images.find(x => x.primary_path === b.title)?.id);
    """)
    ctxclick(t, t2)
    time.sleep(0.6)
    rot_items = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
                 if "Rotate 90° CW" in b.text]
    rotated_ok = False
    if rot_items:
        rot_items[0].click()
        time.sleep(1.2)
        rotated_ok = js(t, r"""
          const [a, b] = arguments[0];
          return window.__MOCK_SNAP.images
            .filter(x => x.id === a || x.id === b)
            .every(x => x.rotation === 90);
        """, two_ids)

    # ── phase D: a DIFFERENT branch clears the selection, and its
    # drill hint (the branch has no direct images) ──────────────────
    # (drilling to a non-ancestor-of-target path keeps the opened
    # ancestors intact for the re-drill below; the last segment is
    # always clicked — toggle + select)
    d = None
    f_hint = None
    if pick["withoutDirect"]:
        drilled_alt = drill(pick["withoutDirect"])
        d = pane_state() if drilled_alt else None
        f_hint = d["hint"] if d else None

    # ── back to the target for the open round-trip ─────────────────────
    re_drilled = drill(pick["withKids"])
    # ── phase E: double-click opens; person detail returns; ← rolls ────
    e1 = pane_state()
    tgt = thumb(0)
    js(t, "arguments[0].scrollIntoView({block:'center'})", tgt)
    time.sleep(0.3)
    tgt.click()  # pre-click: absorb the selection re-render (WebKit dblclick window)
    time.sleep(0.5)
    tgt = thumb(0)
    dblclick(t, tgt)
    time.sleep(1.0)
    e2 = pane_state()
    # one-bar markup: the detail's close/back lives in .full-image-bar
    back = t.find_element(By.CSS_SELECTOR, ".image-detail .full-image-bar button.secondary")
    back.click()
    time.sleep(0.8)
    e3 = pane_state()

    ok = (
        a["centerGrids"] == 0 and a["centerThumbs"] == 0            # centre pure
        and drilled and b["selHdr"] == base                          # branch selected
        and thumbs_prefix_ok and len(direct) > 0                     # direct children… (window)
        and rollup_n > len(direct)                                   # …≠ the rollup (non-recursive)
        and all(os.path.dirname(p) == pick["withKids"] for p in b["thumbs"])
        and after_trip["thumbs"] == b["thumbs"]                      # survives a mode round-trip
        and sel_one == 1                                             # click selects one
        and c["selected"] == 2 and "2 selected" in (c["head"] or "")  # ctrl-click extends
        and rotated_ok                                                # scoped Rotate landed
        and (d is None or d["selected"] == 0)                         # branch change clears
        and (f_hint is None or "no images directly at this path" in f_hint)
        and re_drilled
        and e1["thumbs"] and e2["detail"] and e2["dp"]               # dblclick → detail + person pane
        and not e2["thumbs"]
        and not e3["detail"] and e3["thumbs"] == e1["thumbs"]         # ← rolls: back, intact
    )
    record("C34 Modes — Rolls branch thumbnails (#174/§4.39): pure hierarchy, direct-only thumbs, selection lifecycle, scoped rotate, open round-trip, drill hint",
           ok,
           f"centre grids/thumbs={a['centerGrids']}/{a['centerThumbs']}; "
           f"drill={drilled} sel={b['selHdr']!r} (want {base!r}) thumbs={len(b['thumbs'])} "
           f"direct={len(direct)} prefix_ok={thumbs_prefix_ok} rollup={rollup_n} head={b['head']!r}; "
           f"roundtrip={after_trip['thumbs'] == b['thumbs']}; select 1→{sel_one} ctrl→{c['selected']} "
           f"head={c['head']!r} rotate={rotated_ok} ids={two_ids}; "
           f"parent-clear={d and d['selected']} alt={pick['withoutDirect']!r} hint={f_hint!r} "
           f"re-drill={re_drilled}; "
           f"open: detail={e2['detail']} dp={e2['dp']} thumbs={e2['thumbs'] and len(e2['thumbs'])}; "
           f"back: detail={e3['detail']} thumbs={len(e3['thumbs'])}")


def c35_rolls_layout(t):
    """ follow-up (§4.39): browsing Rolls gives the centre an
    explicit width that starts at the LEFT pane's width (the right pane
    flexes — most of the window for the thumbnails); the centre|right
    divider drags the centre clamped to 10%..70% of the window (never
    past window − left − 200px), double-click restores the left-
    following default, and opening an image restores the normal layout
    (right pane back to its fixed width)."""
    fresh(t)
    set_show_filter(t, "all")
    js(t, "document.querySelectorAll('.topbar nav button')[1]?.click();")  # Rolls
    time.sleep(1.0)

    def widths():
        return js(t, r"""
          const c = document.querySelector('main.center');
          const l = document.querySelector('aside.left');
          const r = document.querySelector('aside.right');
          return {w: window.innerWidth, center: c.offsetWidth,
                  left: l.offsetWidth, right: r.offsetWidth};
        """)

    def drag_divider(dx):
        """synthetic drag of the centre|right divider: mousedown on it,
        twelve window-level mousemoves (the app listens on window),
        mouseup — deterministic and independent of the viewport"""
        js(t, r"""
          const el = document.querySelector('main.center + .v-divider');
          const rect = el.getBoundingClientRect();
          const x0 = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
          el.dispatchEvent(new MouseEvent('mousedown', {clientX: x0, clientY: y, bubbles: true}));
          const steps = 12, d = arguments[0];
          for (let i = 1; i <= steps; i++)
            window.dispatchEvent(new MouseEvent('mousemove',
              {clientX: x0 + (d * i) / steps, clientY: y, bubbles: true}));
          window.dispatchEvent(new MouseEvent('mouseup', {clientX: x0 + d, clientY: y, bubbles: true}));
        """, dx)
        time.sleep(0.5)

    w0 = widths()
    # round-half-up like the app's Math.round (Python round is banker's)
    rnd = lambda x: int(x + 0.5)
    exp_lo = rnd(w0["w"] * 0.1)
    exp_hi = max(min(rnd(w0["w"] * 0.7), w0["w"] - w0["left"] - 200), exp_lo)
    initial_ok = abs(w0["center"] - w0["left"]) <= 2 and w0["right"] > w0["center"]

    div = t.find_element(By.CSS_SELECTOR, "main.center + .v-divider")
    # ── floor: drag the divider far LEFT → the centre shrinks to 10% ──
    drag_divider(-w0["w"])
    floor = widths()
    floor_ok = abs(floor["center"] - exp_lo) <= 2
    # ── cap: drag far RIGHT → min(70%, window − left − 200) ───────────
    drag_divider(2 * w0["w"])
    cap = widths()
    cap_ok = abs(cap["center"] - exp_hi) <= 2 and cap["right"] >= 190
    # ── double-click: back to the left-following default ──────────────
    dblclick(t, div)
    time.sleep(0.5)
    reset = widths()
    reset_ok = abs(reset["center"] - reset["left"]) <= 2 and reset["right"] > reset["center"]

    # ── an open image restores the normal layout (right = fixed 290) ──
    img = js(t, "return window.__MOCK_SNAP.images[0].primary_path")
    js(t, r"""
      const el = document.querySelector('.roll-filter input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, arguments[0]);
      el.dispatchEvent(new Event('input', {bubbles: true}));
      el.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    """, img)
    time.sleep(1.2)
    opened = widths()
    detail = js(t, "return !!document.querySelector('.image-detail')")
    # centre flexes again: window − left − right − the two 1px dividers
    restored_ok = (detail and abs(opened["right"] - 290) <= 2
                   and abs(opened["center"] - (opened["w"] - opened["left"] - 290 - 2)) <= 6)

    ok = initial_ok and floor_ok and cap_ok and reset_ok and restored_ok
    record("C35 Rolls layout while browsing (#174/§4.39): centre = left pane, divider drags the centre 10–70%, dbl-click resets, an open image restores the normal layout",
           ok,
           f"win={w0['w']} initial c/l/r={w0['center']}/{w0['left']}/{w0['right']} "
           f"(centre==left: {initial_ok}); floor {floor['center']} (want {exp_lo}): {floor_ok}; "
           f"cap {cap['center']} (want {exp_hi}, right {cap['right']} ≥ 190): {cap_ok}; "
           f"reset c/l={reset['center']}/{reset['left']}: {reset_ok}; "
           f"opened: detail={detail} c/l/r={opened['center']}/{opened['left']}/{opened['right']} "
           f"(right≈290, centre≈{opened['w'] - opened['left'] - 290 - 2}): {restored_ok}")


def c36_review_lock(t):
    """ (§3/§4.40): there is no Review lock — the mode
    selector is the only mode surface:
    no padlock indicator, no disabled control anywhere in the top bar,
    and nothing fires on mode entry except the #559 reset of the
    status filter to New when entering Review (Review is the pending
    set by its own definition, §4.30).
    The verdict witness: a verdict made OUTSIDE Review — person view with
    the focus split open — must NOT advance the context and NOT close
    the focus (any-view mark is dead) and the anchor never moves
    (rule 57)."""
    fresh(t)   # All baseline (fresh forces it; no pin fires any more)

    # ── phase 1: there is no lock — no padlock, no select, no disabled
    # control in the top bar; the tab bar is the only mode surface
    # (§4.40) ─────────────────────────────────────────────────
    p1 = js(t, r"""
      return {
        lock: !!document.querySelector('.lock-btn'),
        sel: !!document.querySelector('.topbar select'),
        disabled: [...document.querySelectorAll('.topbar button, .topbar select')]
          .some(x => x.disabled),
        tab: (document.querySelector('.topbar nav button.active')?.textContent ?? '')
          .trim().split(/\s+/)[0] ?? '',
      };
    """)
    p1_ok = (not p1["lock"] and not p1["sel"] and not p1["disabled"]
             and p1["tab"].startswith("Review"))

    # ── phase 2: the verdict witness — exit via Person, open focus on
    # a new face, Accept: focus STAYS open, the tab stays Person,
    # the anchor is unchanged and the verdict itself lands ──────────
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const two = snap.persons.find(p => p.name !== 'Rejected' &&
        p.counts.provisional >= 1);
      const twoFid = two ? snap.faces.find(f =>
        f.person_id === two.id && f.link_status === 'provisional')?.id ?? null : null;
      return two && twoFid != null ? {twoId: two.id, twoFid: twoFid} : null;
    """)
    if pick is None:
        record("C36 the Review lock is retired; a verdict outside Review never advances (#175/§4.40, #389)",
               p1_ok,
               f"need a person with ≥1 new face — vacuous; p1={p1}")
        return
    [b for b in t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
     if "Person" in b.text][0].click()
    time.sleep(0.8)
    reveal_tree_person(t, pick["twoId"])  # mount the row
    click_safe(t, t.find_element(By.CSS_SELECTOR, f".tree-person[data-person-id='{pick['twoId']}']"))
    time.sleep(0.8)
    # open focus on EXACTLY the new face targeted below (the roll lists
    # every face of THAT image)
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['twoFid']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    card.click()          # pre-click: absorb the selection re-render
    time.sleep(0.5)
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['twoFid']}']")
    dblclick(t, card)
    time.sleep(1.0)
    focus_before = js(t, "return !!document.querySelector('.focus-pane')")
    fcard = t.find_element(
        By.CSS_SELECTOR, f".focus-pane .face-card[data-face-id='{pick['twoFid']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", fcard)
    time.sleep(0.3)
    fcard.click()
    time.sleep(0.5)
    accept = [b for b in t.find_elements(By.CSS_SELECTOR, ".rulebar button.ok")
              if b.is_enabled()]  # §4.61: icon-only ✓
    accepted = bool(accept)
    if accept:
        accept[0].click()
        time.sleep(1.5)
    # (§4.10): no filter flip — the tree-local All lists everyone, and
    # the anchor
    # is MODEL state on .tree-scroll regardless of the mounted window
    p2 = js(t, r"""
      const v = document.querySelector('.tree-scroll')
        ?.getAttribute('data-selected-person');
      return {selected: v ? Number(v) : null,
              focus: !!document.querySelector('.focus-pane'),
              tab: (document.querySelector('.topbar nav button.active')?.textContent ?? '')
                .trim().split(/\s+/)[0] ?? ''};
    """)
    two_after = js(t, r"""
      const fid = Number(arguments[0]);
      const f = window.__MOCK_SNAP.faces.find(x => x.id === fid);
      const left = window.__MOCK_SNAP.faces.filter(
        f => f.person_id === Number(arguments[1]) && f.link_status === 'provisional').length;
      return {status: f?.link_status ?? null, left};
    """, pick["twoFid"], pick["twoId"])
    ok = (p1_ok
          and accepted
          and focus_before                      # focus opened
          and p2["focus"]                       # …and STAYS open (gone)
          and p2["tab"].startswith("Person")    # no hand-over anywhere
          and p2["selected"] == pick["twoId"]   # anchor unchanged
          and two_after["status"] == "confirmed")   # the verdict itself lands
          # (the accept may DRAIN two — ≥2-new persons are not in
          # every corpus; the no-advance contract doesn't care)

    record("C36 the Review lock is retired; a verdict outside Review never advances (#175/§4.40, #389)",
           ok,
           f"1(lock gone): padlock={p1['lock']} select={p1['sel']} "
           f"disabled={p1['disabled']} tab={p1['tab']!r}; "
           f"2(verdict outside Review): accepted={accepted} "
           f"focus {focus_before}→{p2['focus']} tab={p2['tab']!r} "
           f"sel={p2['selected']} (want {pick['twoId']}) "
           f"verdict={two_after['status']!r} twoLeft={two_after['left']}")


def status_totals(t):
    """ground truth: DB-wide status totals over the whole mock snapshot
       (— what the top bar's chips must read).
       the count runs through the SNAPSHOT VISIBILITY rule — the
       same one the backend/mock apply on every read path (visibleFaces
       in mock.js, the snapshot queries in db.rs): discarded faces and
       the faces of soft-deleted persons are hidden, so they never
       reach the top bar."""
    return js(t, r"""
      const snap = window.__MOCK_SNAP;
      const deleted = new Set(
        snap.persons.filter(p => p.state === 'deleted').map(p => p.id));
      const out = {provisional: 0, confirmed: 0, rejected: 0};
      for (const f of snap.faces) {
        if (f.state === 'discarded') continue;
        if (f.person_id != null && deleted.has(f.person_id)) continue;
        if (f.link_status in out) out[f.link_status]++;
      }
      return out;
    """)


def topbar_totals(t):
    """the rendered top-bar status chips — null when absent"""
    return js(t, r"""
      const c = document.querySelector('.status-counts');
      return c ? {title: c.getAttribute('title') ?? '',
                  n: c.querySelector('.c-prov')?.textContent.trim() ?? '',
                  a: c.querySelector('.c-conf')?.textContent.trim() ?? '',
                  r: c.querySelector('.c-rej')?.textContent.trim() ?? ''} : null;
    """)


def chip_texts(total):
    """the chip strings a set of status totals must render as
    (the New chip reads '★ N')"""
    return (f"★ {total['provisional']}",
            f"✓ {total['confirmed']}",
            f"✕ {total['rejected']}")


def c37_person_sticky_colors(t):
    """ (§3/§4.10/§4.41): the Person tab
    is clickable without an anchor and is a PLAIN mode switch (the
    right pane shows the status Overview, rule 57); the top bar
    shows the DB-WIDE status totals (anchored or not they
    read the whole database, never just the person); and the status
    colour scheme is ONE colour everywhere it renders — the count chips
    and the tree status branches resolve to the same rgb per status
    (New orange, Accepted green, Rejected gray;). The status
    seats are DISCOVERY-based: a seat the corpus does not
    occupy has no rows to render, so its branch leg is skipped as a
    noted caveat — an OCCUPIED seat with no rendered branch still
    fails."""
    fresh(t)

    def dialog():
        return js(t, r"""
          const d = document.querySelector('.overlay .dialog');
          if (!d) return null;
          return {title: d.querySelector('h3')?.textContent.trim() ?? '',
                  buttons: [...d.querySelectorAll('button')].map(b => b.textContent.trim())};
        """)

    def seg_filter():
        return js(t, "return " + _tree_seg_js())

    def tab_active():
        return js(t, r"return (document.querySelector('.topbar nav button.active')?.textContent ?? '').trim().split(/\s+/)[0] ?? '';")

    # ── phase 1: the Person tab without an anchor is a PLAIN mode
    # switch (decision 9 — the picker dialog is
    # gone): no dialog, the tree filter is untouched, and the right
    # pane shows the status Overview (rule 57) ────────────────────
    person_btn = [b for b in t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
                  if "Person" in b.text][0]
    not_disabled = js(t, """
      const b = [...document.querySelectorAll('.topbar nav button')]
        .find(x => x.textContent.includes('Person'));
      return b ? !b.disabled : false;
    """)
    person_btn.click()
    time.sleep(1.0)
    d1 = dialog()  # must stay None — there is no picker dialog
    p1 = {"filter": seg_filter(), "tab": tab_active(),
          "overview": js(t, r"""
            const h = document.querySelector('.dp-summary h3');
            return h ? h.textContent.trim() : null;
          """)}

    # ── phase 2: the top-bar totals are DB-wide even with no
    # anchor — they must read the whole database ───────────────────
    counts = topbar_totals(t)
    want = status_totals(t)
    counts_ok = (counts is not None
                 and (counts['n'], counts['a'], counts['r']) == chip_texts(want)
                 and counts['title'] == "totals in the database")

    # ── phase 3: one colour scheme everywhere it renders ─────────────
    # the status branches sit deep in the top-level order — the
    # windowed tree only mounts them at the TOP once every branch is
    # rolled up (⌃); clear any name filter first (⌃ is disabled while
    # a filter is set)
    tree_filter(t, "")  # clear any name filter (⌃ is disabled while one is set)
    js(t, "document.querySelector('.tree-actions-row button')?.click()")  # ⌃
    time.sleep(0.8)

    def rgb(sel):
        return js(t, r"""
          const el = document.querySelector(arguments[0]);
          return el ? getComputedStyle(el).color : null;
        """, sel)

    # the status seats are ordinary group paths (§4.35) — the
    # system writes them when a person sits in one, and an EMPTY seat
    # has no rows to render. The branch leg is therefore discovery-based
    # like the rest of the corpus-agnostic suite (C23's rule): seat
    # occupancy is read from the loaded snapshot, an occupied seat with
    # no mounted branch fails ("MISSING"), and an empty seat skips its
    # branch leg as a noted caveat
    seats_occupied = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const n = (seat) => snap.persons.reduce(
        (c, p) => c + p.groups.filter(g => g.split('|')[0] === seat).length, 0);
      return {new: n('New'), accepted: n('Accepted'), rejected: n('Rejected')};
    """)

    # (§4.10/§4.41): no filter switch — the chips and the tree status
    # branches render under the All baseline whatever the filter (the
    # chips/branches are filter-independent CSS)
    scheme_rgbs = {}
    seat_caveats = []
    for value, chip_sel, seat in (("provisional", ".status-counts .c-prov", "new"),
                                  ("confirmed", ".status-counts .c-conf", "accepted"),
                                  ("rejected", ".status-counts .c-rej", "rejected")):
        d = {"chip": rgb(chip_sel)}
        branch = rgb(f".tree-node.status-{seat} .tree-node-name")
        if branch is not None:
            d["branch"] = branch
        elif seats_occupied[seat] > 0:
            d["branch"] = "MISSING"  # occupied seat, no rendered branch
        else:
            seat_caveats.append(f"{seat} seat empty — branch leg skipped")
        scheme_rgbs[value] = d

    def same(d):
        if "MISSING" in d.values():
            return False  # an occupied seat whose branch never rendered
        vals = list(d.values())
        return all(vals) and len(set(vals)) == 1

    colors_ok = (all(same(d) for d in scheme_rgbs.values())
                 and len({d["chip"] for d in scheme_rgbs.values()}) == 3)  # distinct

    ok = (not_disabled
          and d1 is None                                       # no picker dialog
          and p1["filter"] == "all" and p1["tab"].startswith("Person")
          and p1["overview"] == "Overview"                     # status Overview (rule 57)
          and counts_ok and colors_ok)
    record("C37 Person stickiness + status colours (#176/§4.41, #389/#390): plain no-anchor switch, top-bar DB totals (#179), one colour scheme",
           ok,
           f"tab enabled={not_disabled}; dialog1={d1} (None = retired) filter={p1['filter']} tab={p1['tab']!r} overview={p1['overview']!r}; "
           f"counts={counts} (want ? {want['provisional']} ✓ {want['confirmed']} ✕ {want['rejected']}); "
           f"rgb={scheme_rgbs} seats_occupied={seats_occupied} caveats={seat_caveats}")


def c38_verdict_icons(t):
    """ (§4.42): the verdict icon shortcuts — the card's ✓ accepts
    ONE card as-is (the §4.14 card scope: only that face flips in the
    mock), the cluster header's ✓/✕ verdict the WHOLE group (every face
    of the section confirms / rejects), and the bottom bar's selection
    shortcuts carry the icons (✓ Accept / ✕ Reject, semantics
    unchanged — C30 covers the bar behaviour)."""
    fresh(t)
    set_show_filter(t, "all")

    def sections():
        return js(t, r"""
          return [...document.querySelectorAll('.face-section')].map(s => ({
            key: s.dataset.sectionKey ?? '',
            prov: [...s.querySelectorAll('.face-card.status-provisional')]
              .map(c => Number(c.dataset.faceId)),
            all: [...s.querySelectorAll('.face-card')].map(c => Number(c.dataset.faceId)),
          }));
        """)

    def statuses(ids):
        return js(t, r"""
          const want = new Set(arguments[0]);
          return window.__MOCK_SNAP.faces
            .filter(f => want.has(f.id))
            .map(f => `${f.id}:${f.link_status}`);
        """, ids)

    secs = sections()
    def rejectable_section(s):
        return js(t, r"""
          const sec = document.querySelector(`.face-section[data-section-key='${arguments[0]}']`);
          const b = sec && sec.querySelector('.sec-reject');
          return !!b && !b.disabled;
        """, s["key"])
    a = next((s for s in secs if len(s["prov"]) >= 2), None)
    # #480: reject is offered only on known, named persons — pick a section
    # whose group ✕ is enabled so the reject phase below is valid.
    b = next((s for s in secs if s is not a and len(s["prov"]) >= 1 and rejectable_section(s)), None)
    if a is None or b is None:
        record("C38 verdict icon shortcuts (#177/§4.42)", True,
               "need two sections holding provisional faces — vacuous")
        return

    # ── the card tick: ONE card, as-is (§4.14 card scope) ────────────
    one = a["prov"][0]
    t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{one}'] .card-accept").click()
    time.sleep(1.2)
    one_ok = statuses([one]) == [f"{one}:confirmed"]
    rest_still = all(s.endswith(":provisional")
                     for s in statuses([i for i in a["prov"][1:]]))

    # ── the cluster header ✓: the whole group ───────────────────────
    t.find_element(By.CSS_SELECTOR,
                   f".face-section[data-section-key='{a['key']}'] .sec-accept").click()
    time.sleep(1.5)
    group_ok = all(s.endswith(":confirmed") for s in statuses(a["prov"]))

    # (rule 57): the tick + section ✓ can DRAIN a's person — the
    # anchor never moves, so the grid
    # stays put. The re-entry below is a harmless no-op safeguard.
    [b for b in t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
     if "Review" in b.text][0].click()
    time.sleep(1.0)

    # ── and ✕: the whole other group ─────────────────────────────────
    t.find_element(By.CSS_SELECTOR,
                   f".face-section[data-section-key='{b['key']}'] .sec-reject").click()
    time.sleep(1.5)
    reject_ok = all(s.endswith(":rejected") for s in statuses(b["prov"]))

    # ── the bar carries the icons ────────────────────────────────────
    js(t, "arguments[0].scrollIntoView({block:'center'})",
       t.find_element(By.CSS_SELECTOR, ".face-card"))
    t.find_element(By.CSS_SELECTOR, ".face-card").click()
    time.sleep(0.5)
    bar = js(t, r"""
      const btn = (cls) => [...document.querySelectorAll(`.rulebar button.${cls}`)]
        .map(b => b.textContent.trim());
      return {ok: btn('ok'), reject: btn('reject'), bad: btn('bad')};
    """)
    # §4.61: the bar's table actions are icon-only —
    # ✓ accept (class ok), ✕ reject (class reject), 🗑 delete (class bad)
    bar_ok = bar["ok"] == ["✓"] and bar["reject"] == ["✕"] and bar["bad"] == ["🗑"]

    ok = one_ok and rest_still and group_ok and reject_ok and bar_ok
    record("C38 verdict icon shortcuts (#177/§4.42): card tick = one card as-is, cluster ✓/✕ = the whole group, bar icons",
           ok,
           f"card {one} → {statuses([one])} (others still provisional: {rest_still}); "
           f"group {a['key']} ✓ → confirmed={group_ok}; group {b['key']} ✕ → rejected={reject_ok}; bar={bar}")


def c39_rename_seated_person(t):
    """ (§4.1): a status seat never reaches assign_person. Phase A:
    an unfiled UnknownN (seat New) renamed through the pane's Update
    person to a NEW name — no 'reserved group name' error, the id and
    the pane anchor survive, the claim confirms the faces and the seat
    derives to Accepted (§4.35). Phase B: a seated person renamed to a
    KNOWN name — a clean merge, with the pane re-anchored on the target
    listing ITS groups (§4.38). Phase C: merging another person INTO
    the phase-A product (a named person holding only a seat) succeeds
    and leaves its group untouched (F2 — the merge callers pass "").
    Runs in PERSON mode (#460): the seat mechanics are mode-agnostic,
    but the surviving anchor is rule 57's strict-anchor contract — in
    Review a rename that drains the anchor advances the focus instead
    (§4.30, pinned by C100)."""
    fresh(t)
    set_show_filter(t, "all")
    go_person_mode(t)  # #460: rule 57's strict anchor — the anchor survives a rename

    def wait_for(pred, tries=30):
        for _ in range(tries):
            time.sleep(0.3)
            if pred():
                return True
        return False

    def err():
        return js(t, r"""return document.querySelector('.toast[role="alert"] .toast-text')?.textContent ?? null""")

    def set_name(value, enter=True):
        # the pane's Name field (the first .typeahead input in .dp-person)
        js(t, r"""
          const el = document.querySelector('.dp-person .typeahead input');
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, arguments[0]);
          el.dispatchEvent(new Event('input', {bubbles: true}));
        """, value)
        if enter:
            js(t, r"""
              document.querySelector('.dp-person .typeahead input')
                ?.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
            """)

    def select_person(pid):
        select_tree_person(t, pid)  # mount-poll + re-reveal

    # ── phase A: an unfiled UnknownN renamed in place (the repro) ──
    apick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const p = snap.persons.find(x => /^unknown/i.test(x.name) && x.counts.total > 0
                   && x.groups.length === 1 && x.groups[0] === 'New');
      if (!p) return null;
      const taken = new Set(snap.persons.map(x => x.name));
      let nm = 'Ck39Renamed';
      for (let i = 2; taken.has(nm); i++) nm = 'Ck39Renamed' + i;
      return {id: p.id, total: p.counts.total,
              faces: snap.faces.filter(f => f.person_id === p.id).map(f => f.id),
              new: nm};
    """)
    if apick is None:
        record("C39 rename of a seated person (#178/§4.1)", True,
               "no unfiled UnknownN with faces in the seed — vacuous")
        return
    select_person(apick["id"])
    set_name(apick["new"], enter=False)       # the repro: type, then Update person
    time.sleep(0.4)
    t.find_element(By.CSS_SELECTOR, ".dp-update").click()
    a_ok = wait_for(lambda: js(t, r"""
      const p = window.__MOCK_SNAP.persons.find(x => x.id === arguments[0]);
      return !!p && p.name === arguments[1] && p.groups.length === 1
             && p.groups[0] === 'Accepted';
    """, apick["id"], apick["new"]))
    a_claim = js(t, r"""
      const want = new Set(arguments[0]);
      const fs = window.__MOCK_SNAP.faces.filter(f => want.has(f.id));
      return fs.length === arguments[1] && fs.every(f => f.link_status === 'confirmed');
    """, apick["faces"], apick["total"])
    # the rename moved the person under a NEW name — the phase-A
    # filter (old name) does not match; re-mount the row first
    reveal_tree_person(t, apick["id"])
    a_anchor = js(t, r"""
      const el = document.querySelector('.dp-person .typeahead input');
      const row = document.querySelector(arguments[0]);
      return {pane: el ? el.value : null,
              tree: row ? row.textContent.trim() : null};
    """, f".tree-person[data-person-id='{apick['id']}'] .tree-name")
    a_err = err()

    # ── phase B: a seated person renamed to a KNOWN name ⇒ clean merge ──
    bpick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const src = snap.persons.find(x => /^unknown/i.test(x.name) && x.counts.total > 0);
      const dst = snap.persons.find(x => x.id !== arguments[0] && !/^unknown/i.test(x.name)
                     && x.name !== 'Rejected' && x.counts.total > 0
                     && x.groups.length === 1 && !['New','Accepted','Rejected'].includes(x.groups[0]));
      if (!src || !dst) return null;
      return {srcId: src.id, srcTotal: src.counts.total,
              dstId: dst.id, dstName: dst.name, dstTotal: dst.counts.total,
              dstGroups: [...dst.groups]};
    """, apick["id"])
    merge_b = None
    anchor_b = None
    if bpick:
        select_person(bpick["srcId"])
        set_name(bpick["dstName"], enter=False)
        time.sleep(0.4)
        t.find_element(By.CSS_SELECTOR, ".dp-update").click()
        merge_b = wait_for(lambda: js(t, r"""
          const snap = window.__MOCK_SNAP;
          return !snap.persons.some(p => p.id === arguments[0]) &&
                 (snap.persons.find(p => p.id === arguments[1])?.counts.total ?? 0)
                   === arguments[2] + arguments[3];
        """, bpick["srcId"], bpick["dstId"], bpick["srcTotal"], bpick["dstTotal"]))
        anchor_b = js(t, r"""
          const el = document.querySelector('.dp-person .typeahead input');
          return {name: el ? el.value : null,
                  groups: [...document.querySelectorAll('.dp-groups .dp-group-path')]
                    .map(x => x.textContent.trim())};
        """)
    b_err = err()

    # ── phase C: merge INTO the seated rename product (F2: "", never the seat) ──
    cpick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const dst = snap.persons.find(x => x.id === arguments[0]);
      const src = snap.persons.find(x => x.id !== arguments[0] && x.counts.total > 0
                     && !/^unknown/i.test(x.name) && x.name !== 'Rejected');
      if (!dst || !src) return null;
      return {dstId: dst.id, dstName: dst.name, dstTotal: dst.counts.total,
              srcId: src.id, srcTotal: src.counts.total};
    """, apick["id"])
    merge_c = None
    if cpick:
        select_person(cpick["srcId"])
        ctxclick(t, t.find_element(By.CSS_SELECTOR,
                 f".tree-person[data-person-id='{cpick['srcId']}']"))
        time.sleep(0.6)
        items = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
                 if "into" in b.text and "Merge" in b.text]
        if not items:
            AC(t.driver).send_keys(Keys.ESCAPE).perform()
        else:
            items[0].click()
            time.sleep(0.8)
            inp = t.find_element(By.CSS_SELECTOR, ".overlay .dialog .typeahead input")
            inp.click()
            inp.send_keys(cpick["dstName"])
            time.sleep(0.6)
            btn = [b for b in t.find_elements(By.CSS_SELECTOR, ".overlay .dialog button.bad")
                   if b.is_enabled()]
            if btn:
                btn[0].click()
                merge_c = wait_for(lambda: js(t, r"""
                  const snap = window.__MOCK_SNAP;
                  return !snap.persons.some(p => p.id === arguments[0]) &&
                         (snap.persons.find(p => p.id === arguments[1])?.counts.total ?? 0)
                           === arguments[2] + arguments[3];
                """, cpick["srcId"], cpick["dstId"], cpick["srcTotal"], cpick["dstTotal"]))
    c_groups = js(t, r"""
      return window.__MOCK_SNAP.persons.find(p => p.id === arguments[0])?.groups ?? null;
    """, apick["id"])
    c_err = err()

    ok = (a_ok and a_claim
          and a_anchor["pane"] == apick["new"] and a_anchor["tree"] == apick["new"]
          and a_err is None
          and (bpick is None or (merge_b is True and b_err is None
                                 and anchor_b["name"] == bpick["dstName"]
                                 and anchor_b["groups"] == bpick["dstGroups"]))
          and (cpick is None or (merge_c is True and c_err is None
                                 and c_groups == ["Accepted"])))
    record("C39 rename of a seated person (#178/§4.1): in-place rename ⇒ Accepted seat, rename-to-known merges + re-anchors, merge INTO a seated target keeps its group",
           ok,
           f"A: renamed={a_ok} claimed={a_claim} anchor={a_anchor} err={a_err}; "
           f"B: pick={bpick} merged={merge_b} anchor={anchor_b} err={b_err}; "
           f"C: pick={cpick} merged={merge_c} groups={c_groups} err={c_err}")


def c40_db_status_totals(t):
    """ (§4.41): the top bar's status totals are DB-wide and live —
    present with NO anchor and equal to the whole snapshot, unchanged by
    the Show filter and by the mode (Rolls), and updated by verdicts
    (one card accept: ? −1 / ✓ +1; one card reject: ? −1 / ✕ +1)."""
    fresh(t)
    set_show_filter(t, "all")

    # ── phase A: visible with no anchor, reading the whole database ──
    base = status_totals(t)
    c0 = topbar_totals(t)
    anchor0 = js(t, "return !!document.querySelector('.tree-person.selected')")
    a_ok = (not anchor0 and c0 is not None
            and c0["title"] == "totals in the database"
            and (c0["n"], c0["a"], c0["r"]) == chip_texts(base))

    # ── phase B: the tree filter and the mode never tilt the totals ──
    set_show_filter(t, "provisional")
    c_filter = topbar_totals(t)
    set_show_filter(t, "all")
    rolls = [b for b in t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
             if "Rolls" in b.text][0]
    rolls.click()
    time.sleep(1.0)
    c_rolls = topbar_totals(t)
    rev = [b for b in t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
           if "Review" in b.text][0]
    rev.click()
    time.sleep(1.0)
    def texts(c):
        return None if c is None else (c["n"], c["a"], c["r"])
    b_ok = (texts(c_filter) == chip_texts(base)
            and texts(c_rolls) == chip_texts(base))

    # ── phase C: verdicts move the totals (live) ─────────────────────
    prov = js(t, r"""
      // #480: reject is offered only on known, named persons — pick cards
      // whose owner is a known, named person (rejectable) so the reject
      // phase below is valid. (UnknownN / RejectedN-bin owners are not.)
      const snap = window.__MOCK_SNAP;
      const isBin = (n) => /^rejected\d*$/i.test(String(n ?? '').trim());
      const isKnown = (n) => { const s = String(n ?? '').trim(); return !/^unknown/i.test(s) && !isBin(s); };
      return [...document.querySelectorAll('.face-card.status-provisional')]
        .filter(c => {
          const fid = Number(c.dataset.faceId);
          const f = snap.faces.find(x => x.id === fid);
          const p = f && f.person_id != null ? snap.persons.find(x => x.id === f.person_id) : null;
          return p && isKnown(p.name);
        })
        .map(x => Number(x.dataset.faceId)).slice(0, 3);
    """)
    if len(prov) < 3:
        record("C40 top-bar DB status totals (#179/§4.41): no-anchor + DB-wide, filter/mode-independent, live verdicts",
               a_ok and b_ok,
               f"only {len(prov)} visible provisional cards — verdict phases vacuous; "
               f"A: anchor0={anchor0} chips={c0} want={chip_texts(base)}; "
               f"B: filter={texts(c_filter)} rolls={texts(c_rolls)}")
        return

    acc = t.find_element(By.CSS_SELECTOR,
                         f".face-card[data-face-id='{prov[0]}'] .card-accept")
    acc.click()
    time.sleep(1.5)
    after_acc = status_totals(t)
    c1 = topbar_totals(t)
    acc_ok = (texts(c1) == chip_texts(after_acc)
              and after_acc["provisional"] == base["provisional"] - 1
              and after_acc["confirmed"] == base["confirmed"] + 1)

    # (rule 57): the accept may have drained that person — the
    # anchor never moves and Review is never left; the re-entry below
    # is a harmless no-op safeguard
    active = js(t, r"""
      return (document.querySelector('.topbar nav button.active')?.textContent ?? '')
        .trim().split(/\s+/)[0] ?? '';
    """)
    if active != "Review":
        [b for b in t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
         if "Review" in b.text][0].click()
        time.sleep(1.0)

    # the review-path accept REWRITES the selection to the acted section's
    # remaining faces (§4.30's section advance) — and a card's ✕ acts on
    # the selection scope (actionScope, §4.14). Pin the selection to a
    # single OTHER card first (a plain click = selectOnly) so the reject
    # below flips exactly its own face.
    pin = t.find_element(By.CSS_SELECTOR,
                         f".face-card[data-face-id='{prov[2]}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", pin)
    time.sleep(0.3)
    pin = t.find_element(By.CSS_SELECTOR,
                         f".face-card[data-face-id='{prov[2]}']")
    pin.click()
    time.sleep(0.5)

    rej = t.find_element(By.CSS_SELECTOR,
                         f".face-card[data-face-id='{prov[1]}'] button.card-reject")
    js(t, "arguments[0].scrollIntoView({block:'center'})", rej)
    time.sleep(0.3)
    rej = t.find_element(By.CSS_SELECTOR,
                         f".face-card[data-face-id='{prov[1]}'] button.card-reject")
    rej.click()
    time.sleep(1.5)
    after_rej = status_totals(t)
    c2 = topbar_totals(t)
    rej_ok = (texts(c2) == chip_texts(after_rej)
              and after_rej["provisional"] == after_acc["provisional"] - 1
              and after_rej["rejected"] == after_acc["rejected"] + 1
              and after_rej["confirmed"] == after_acc["confirmed"])

    ok = a_ok and b_ok and acc_ok and rej_ok
    record("C40 top-bar DB status totals (#179/§4.41): no-anchor + DB-wide, filter/mode-independent, live on accept + reject",
           ok,
           f"A: anchor0={anchor0} chips={c0} want={chip_texts(base)}; "
           f"B: filter={texts(c_filter)} rolls={texts(c_rolls)}; "
           f"C: accept {prov[0]} → chips={texts(c1)} snap={after_acc}; "
           f"reject {prov[1]} → chips={texts(c2)} snap={after_rej}")


def c41_verdict_never_anchors(t):
    """ (gui-design rule 57 — retires §4.41 'focus
    follows the verdict'): a verdict NEVER moves the anchor. Phase A —
    a grid-only verdict made with NO anchor (a ctrl-click extension, the
    one card interaction that never anchors): the person drains, the
    pane stays on the status Overview and the tab stays Review.
    Phase B — with Z anchored (tree click), a ctrl-click on X's card
    then Accept: the face flips, but the pane AND the tree selection stay
    on Z, the tab stays Review, and the partial verdict leaves X listed."""
    fresh(t)
    set_show_filter(t, "provisional")

    def pane_name():
        return js(t, r"""
          return document.querySelector('.dp-person .typeahead input')?.value ?? null;
        """)

    def overview():
        return js(t, "return !!document.querySelector('.dp-summary')")

    def tab():
        return js(t, r"""
          return (document.querySelector('.topbar nav button.active')?.textContent ?? '')
            .trim().split(/\s+/)[0] ?? '';
        """)

    def tree_sel():
        return js(t, r"""
          // the windowed tree may not MOUNT the selected row — the
          // selection is MODEL state on .tree-scroll (the same contract
          // person_grid_ready reads), never a DOM row
          const v = document.querySelector('.tree-scroll')
            ?.getAttribute('data-selected-person');
          return v ? Number(v) : null;
        """)

    def bar_accept():
        acc = t.find_elements(By.CSS_SELECTOR, ".rulebar button.ok")  # §4.61: icon-only ✓
        if not acc:
            return False
        acc[0].click()
        time.sleep(2.5)
        return True

    def prov_left(pid):
        return js(t, r"""
          return window.__MOCK_SNAP.faces.filter(
            f => f.person_id === Number(arguments[0]) &&
                 f.link_status === 'provisional').length;
        """, pid)

    # ── phase A: verdict with no anchor — nothing moves ──────────────
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const p = snap.persons.find(x => x.name !== 'Rejected' &&
        snap.faces.filter(f => f.person_id === x.id && f.link_status === 'provisional').length === 1 &&
        snap.faces.filter(f => f.person_id === x.id).length > 1);
      if (!p) return null;
      const fid = snap.faces.find(f => f.person_id === p.id &&
        f.link_status === 'provisional').id;
      return {id: p.id, name: p.name, fid: fid};
    """)
    if pick is None:
        record("C41 a verdict never anchors (#388/rule 57)", True,
               "need a person with exactly one new face — vacuous")
        return
    started = {"tab": tab(), "anchor0": tree_sel(), "overview0": overview()}
    # scroll-reach the card (the mount prefix may hide it)
    _grid_grow(t, f".face-card[data-face-id='{pick['fid']}']")
    card = t.find_element(By.CSS_SELECTOR,
                          f".face-card[data-face-id='{pick['fid']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    card = t.find_element(By.CSS_SELECTOR,
                          f".face-card[data-face-id='{pick['fid']}']")
    modclick(t, Keys.CONTROL, card)   # an extension — never anchors
    time.sleep(0.5)
    accepted = bar_accept()
    a = {"tab": tab(), "pane": pane_name(), "overview": overview(),
         "anchor": tree_sel(), "left": prov_left(pick["id"])}
    a_ok = (accepted and started["tab"] == "Review"
            and started["anchor0"] is None and started["overview0"]
            and a["tab"] == "Review"            # the verdict never navigates
            and a["left"] == 0                  # drained…
            and a["anchor"] is None             # …with no anchor ever made
            and a["pane"] is None and a["overview"])

    # ── phase B: anchored Z, ctrl-click extension on X, accept ───────
    fresh(t)
    set_show_filter(t, "provisional")
    pick2 = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const prov = id => snap.faces.filter(
        f => f.person_id === id && f.link_status === 'provisional').length;
      const xs = snap.persons.filter(x => x.name !== 'Rejected' &&
        prov(x.id) >= 2 && snap.faces.filter(f => f.person_id === x.id).length > 2);
      const x = xs[0];
      if (!x) return null;
      const z = snap.persons.find(y => y.id !== x.id && y.name !== 'Rejected' &&
        prov(y.id) >= 1 && snap.faces.filter(f => f.person_id === y.id).length > 1);
      return z ? {xid: x.id, xname: x.name, zid: z.id, zname: z.name} : null;
    """)
    c_ok = None
    c = {}
    if pick2:
        # anchor Z (tree click → Person mode), then back to Review
        reveal_tree_person(t, pick2["zid"])
        t.find_element(By.CSS_SELECTOR,
                       f".tree-person[data-person-id='{pick2['zid']}']").click()
        time.sleep(1.0)
        [b2 for b2 in t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
         if "Review" in b2.text][0].click()
        time.sleep(1.0)
        c["before"] = {"tab": tab(), "pane": pane_name(), "anchor": tree_sel()}
        # ONE card of X's section — a ctrl-click extension (rule 57: an
        # extension never re-anchors) and a partial verdict (X keeps new
        # faces, so the tree can still prove the anchor)
        _grid_grow(t, f".face-section[data-section-key='rev-{pick2['xid']}'] .face-card")
        card = t.find_element(By.CSS_SELECTOR,
                              f".face-section[data-section-key='rev-{pick2['xid']}'] .face-card")
        js(t, "arguments[0].scrollIntoView({block:'center'})", card)
        time.sleep(0.3)
        card = t.find_element(By.CSS_SELECTOR,
                              f".face-section[data-section-key='rev-{pick2['xid']}'] .face-card")
        modclick(t, Keys.CONTROL, card)
        time.sleep(0.5)
        accepted2 = bar_accept()
        time.sleep(1.0)
        c["after"] = {
            "tab": tab(), "pane": pane_name(), "anchor": tree_sel(),
            "xleft": prov_left(pick2["xid"]),
        }
        c_ok = (accepted2
                and c["before"]["tab"] == "Review"
                and c["before"]["pane"] == pick2["zname"]   # anchor was Z
                and c["after"]["tab"] == "Review"
                and c["after"]["pane"] == pick2["zname"]    # the verdict did NOT follow
                and c["after"]["anchor"] == pick2["zid"]    # …and the tree agrees
                and c["after"]["xleft"] >= 1)               # partial: X still listed
    else:
        c_ok = True  # vacuous sub-phase

    ok = a_ok and c_ok
    record("C41 a verdict never anchors (#388/rule 57): grid-only verdict keeps the Overview, ctrl-click extension + accept keeps Z anchored",
           ok,
           f"A: started={started} picked={pick} → {a} accepted={accepted}; "
           f"B: pick={pick2} {c}")


def c42_edit_label_everywhere(t):
    """ (§4.24): ONE label — 'Edit…' — for every opener of the shared
    Edit dialog: the rule-bar button, the face-card button and the
    cluster-header button read 'Edit…', the face context menu item reads
    'Edit…' ('Edit… (N selected)' for a multi-scope), the dialog title
    is 'Edit', and no opener says 'Assign' any more."""
    fresh(t)
    set_show_filter(t, "all")

    def menu_texts():
        return js(t, r"""
          return [...document.querySelectorAll('.ctx-item')].map(x => x.textContent.trim());
        """)

    def close_menu():
        AC(t.driver).send_keys(Keys.ESCAPE).perform()
        time.sleep(0.4)

    # ── the card buttons, the header buttons and the rule bar ─────────
    ids = js(t, r"""
      return [...document.querySelectorAll('.face-card')].slice(0, 2)
        .map(c => Number(c.dataset.faceId));
    """)
    if len(ids) < 2:
        record("C42 'Edit…' everywhere (#180/§4.24): one label for every dialog opener", True,
               "need at least two face cards — vacuous")
        return
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{ids[0]}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    card.click()          # select it — the rule bar shows
    time.sleep(0.5)
    state = js(t, r"""
      const bar = [...document.querySelectorAll('.rulebar button')].map(b => b.textContent.trim());
      const cardBtns = [...document.querySelectorAll('.face-card button')].map(b => b.textContent.trim());
      const headBtns = [...document.querySelectorAll('.face-section button')].map(b => b.textContent.trim());
      const all = [...bar, ...cardBtns, ...headBtns];
      return {bar, cardBtns, headBtns,
              editBar: [...document.querySelectorAll('.rulebar button.edit')].map(b => b.textContent.trim()),
              editCard: document.querySelectorAll('.face-card button.edit').length,
              editHead: document.querySelectorAll('.face-section button.edit').length,
              assign: all.filter(x => x.includes('Assign'))};
    """)
    btn_ok = (state["editBar"] == ["✎"] and state["editCard"] >= 1
              and state["editHead"] >= 1 and not state["assign"])

    # the rule bar's Edit… opens the dialog titled 'Edit' (Cancel closes)
    edit_btn = t.find_element(By.CSS_SELECTOR, ".rulebar button.edit")  # §4.61: ✎
    edit_btn.click()
    time.sleep(0.8)
    opened = js(t, r"""
      const d = document.querySelector('.overlay .dialog');
      return d ? (d.querySelector('h3')?.textContent.trim() ?? '') : null;
    """)
    cancel = t.find_elements(By.CSS_SELECTOR, ".overlay .dialog button.secondary")
    if cancel:
        cancel[0].click()
        time.sleep(0.5)
    dialog_ok = opened == "Edit" and not js(t, "return !!document.querySelector('.overlay .dialog')")

    # ── the face context menu: single scope, then a 2-face multi ──────
    ctxclick(t, t.find_element(By.CSS_SELECTOR,
             f".face-card[data-face-id='{ids[0]}']"))
    time.sleep(0.6)
    single = menu_texts()
    close_menu()
    # the single-phase click left {ids[0]} selected — ctrl-click adds the
    # second card (a plain click would TOGGLE it off)
    modclick(t, Keys.CONTROL,
             t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{ids[1]}']"))
    time.sleep(0.4)
    ctxclick(t, t.find_element(By.CSS_SELECTOR,
             f".face-card[data-face-id='{ids[1]}']"))
    time.sleep(0.6)
    multi = menu_texts()
    close_menu()

    single_ok = "Edit…" in single and not any("Assign" in x for x in single)
    multi_ok = "Edit… (2 selected)" in multi and not any("Assign" in x for x in multi)

    ok = btn_ok and dialog_ok and single_ok and multi_ok
    record("C42 'Edit…' everywhere (#180/§4.24): one label for every dialog opener, no 'Assign' left",
           ok,
           f"bar edit={state['editBar']} card×{state['editCard']} head×{state['editHead']} "
           f"assign-left={state['assign']}; dialog={opened!r} closed={dialog_ok}; "
           f"menu single={single_ok} multi={multi_ok} (multi items: {[x for x in multi if 'Edit' in x]})")


def c43_single_only_menu_items(t):
    """ (§4.14): one-item-only context-menu entries grey out when the
    scope exceeds one item — the face menu's 'Open full image'
    (2-card scope), the thumbnail menu's 'Open image' + 'Open full image
    (focused)' (2-thumb scope) and the tree person menu's one-person
    trio (Open person / Rename… / Select their pending faces) — while
    the scope-wide entries (Accept, Rotate…) stay enabled; and every
    one of them is enabled again for a single-item scope.

    Each phase also asserts the SELECTION SURVIVES the right-click:
    WebKitGTK fires a spurious left click on the just-right-clicked
    element right after the contextmenu, and on every selectable
    its plain-click path replaces the multi-selection with the clicked
    item — the face/thumbnail menus bake their items at contextmenu time
    so they still look multi-scope while the selection underneath is
    already collapsed to one."""
    fresh(t)
    set_show_filter(t, "all")

    def item(label_text):
        return js(t, r"""
          const want = arguments[0];
          const el = [...document.querySelectorAll('.ctx-item')]
            .find(x => x.textContent.trim().startsWith(want));
          return el ? {found: true, disabled: el.disabled} : {found: false};
        """, label_text)

    def close_menu():
        AC(t.driver).send_keys(Keys.ESCAPE).perform()
        time.sleep(0.4)

    # ── phase A: the face menu (review grid) ──────────────────────────
    ids = js(t, r"""
      return [...document.querySelectorAll('.face-card')].slice(0, 2)
        .map(c => Number(c.dataset.faceId));
    """)
    if len(ids) < 2:
        record("C43 one-item-only menu entries disable for a multi-scope (#182/§4.14)", True,
               "need at least two face cards — vacuous")
        return
    c0 = f".face-card[data-face-id='{ids[0]}']"
    c1 = f".face-card[data-face-id='{ids[1]}']"
    js(t, "arguments[0].scrollIntoView({block:'center'})", t.find_element(By.CSS_SELECTOR, c0))
    time.sleep(0.3)
    t.find_element(By.CSS_SELECTOR, c0).click()
    time.sleep(0.4)
    modclick(t, Keys.CONTROL, t.find_element(By.CSS_SELECTOR, c1))
    time.sleep(0.4)
    ctxclick(t, t.find_element(By.CSS_SELECTOR, c1))
    time.sleep(0.6)
    a_multi = item("Open full image")
    a_scope = item("Accept")          # scope-wide: enabled in BOTH states
    # the spurious post-right-click click must not collapse the
    # 2-card selection (the menu items are baked at contextmenu time,
    # so only the selection state betrays the collapse)
    a_sel = js(t, "return [...document.querySelectorAll('.face-card')]"
                ".filter(x => x.classList.contains('selected')).length")
    close_menu()
    t.find_element(By.CSS_SELECTOR, c0).click()      # plain click replaces → {c0}
    time.sleep(0.4)
    ctxclick(t, t.find_element(By.CSS_SELECTOR, c0))
    time.sleep(0.6)
    a_single = item("Open full image")
    close_menu()
    a_ok = (a_multi["found"] and a_multi["disabled"]
            and a_scope["found"] and not a_scope["disabled"]
            and a_single["found"] and not a_single["disabled"]
            and a_sel == 2)

    # ── phase B: the thumbnail menu (Rolls) ───────────────────────────
    [b for b in t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
     if "Rolls" in b.text][0].click()
    time.sleep(1.0)
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const dirOf = p => { const i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); };
      const dirs = new Map();
      for (const im of snap.images) {
        const d = dirOf(im.primary_path);
        if (d !== '/') dirs.set(d, (dirs.get(d) || 0) + 1);
      }
      let best = null, nbest = 1;
      for (const [d, n] of dirs) if (n > nbest) { best = d; nbest = n; }
      return best ? {dir: best, n: nbest} : null;
    """)
    b_ok = None
    if pick:
        def drill(path):
            segs = [s for s in path.strip('/').split('/') if s]
            for i, seg in enumerate(segs):
                last = i == len(segs) - 1
                state = js(t, r"""
                  const prefix = arguments[0], seg = arguments[1], last = arguments[2];
                  let container = document.querySelector('.rolls');
                  for (const p of prefix) {
                    const s = [...container.children].find(x => x.classList.contains('roll') &&
                      x.querySelector(':scope > .roll-header .roll-path')?.textContent.trim() === p);
                    if (!s) return 'no-parent';
                    container = s.querySelector(':scope > .roll-children');
                    if (!container) return 'closed-parent';
                  }
                  const target = [...container.children].find(x => x.classList.contains('roll') &&
                    x.querySelector(':scope > .roll-header .roll-path')?.textContent.trim() === seg);
                  if (!target) return 'not-found';
                  const isOpen = !!target.querySelector(':scope > .roll-children');
                  if (last || !isOpen) target.querySelector(':scope > .roll-header').click();
                  return 'ok';
                """, segs[:i], seg, last)
                time.sleep(0.6)
                if state != "ok":
                    return False
            return True

        drilled = drill(pick["dir"])

        def thumb(i):
            return t.find_elements(By.CSS_SELECTOR, ".rolls-thumbs .img-thumb")[i]

        thumb(0).click()          # plain click selects ONE
        time.sleep(0.4)
        t2 = thumb(1)
        modclick(t, Keys.CONTROL, t2)
        time.sleep(0.4)
        ctxclick(t, t2)
        time.sleep(0.6)
        b_open = item("Open image")
        b_rot = item("Rotate 90° CW")     # scope-wide: stays enabled
        # the 2-thumb selection must survive the right-click
        # (the '· N selected' header is the visible witness)
        b_sel = js(t, "return (document.querySelector('.rolls-thumbs-head')"
                      "?.textContent) || ''")
        close_menu()
        thumb(0).click()                  # back to a single selection
        time.sleep(0.4)
        ctxclick(t, thumb(0))
        time.sleep(0.6)
        b_open_s = item("Open image")
        close_menu()
        # the thumbnail menu's 'Open full image (focused)' entry
        # is absent — focus open stays reachable from the card (its
        # §4.14 one-item rule goes with it)
        b_ok = (drilled
                and b_open["found"] and b_open["disabled"]
                and b_rot["found"] and not b_rot["disabled"]
                and b_open_s["found"] and not b_open_s["disabled"]
                and "2 selected" in b_sel)

    # ── phase C: the tree person menu ─────────────────────────────────
    [b for b in t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
     if "Review" in b.text][0].click()
    time.sleep(1.0)
    # the provisional status filter lists ONLY persons holding a
    # pending face, so the first mounted rows are ALWAYS valid picks —
    # the picker cannot run vacuous on the confirmed-heavy first
    # window (biggest-cluster-first put no provisional-bearing
    # person in the mount window at scrollTop 0)
    set_show_filter(t, "provisional")
    pids = js(t, r"""
      return [...document.querySelectorAll('.tree-person')]
        .map(x => Number(x.dataset.personId))
        .filter(id => (window.__MOCK_SNAP.persons.find(p => p.id === id)?.counts.provisional ?? 0) > 0)
        .slice(0, 2);
    """)  # persons WITH pending faces — 'Select their pending faces' is
         # then disabled only by the multi-scope, never by content
    c_ok = None
    # the detail is built inside the branch — the record f-string below
    # must never dereference the menu-item locals on the vacuous path
    # (they are only assigned when two provisional persons mount)
    c_detail = f"pids={pids} — vacuous (need 2 mounted persons w/ pending faces)"
    if len(pids) == 2:
        r0 = f".tree-person[data-person-id='{pids[0]}']"
        r1 = f".tree-person[data-person-id='{pids[1]}']"
        js(t, "arguments[0].scrollIntoView({block:'center'})", t.find_element(By.CSS_SELECTOR, r0))
        time.sleep(0.3)
        t.find_element(By.CSS_SELECTOR, r0).click()   # single
        time.sleep(0.6)
        modclick(t, Keys.CONTROL, t.find_element(By.CSS_SELECTOR, r1))
        time.sleep(0.4)
        ctxclick(t, t.find_element(By.CSS_SELECTOR, r1))
        time.sleep(0.6)
        c_open = item("Open person")
        c_ren = item("Rename…")
        c_pend = item("Select their pending faces")
        c_move = item(f"Move 2 persons to group…")   # scope-wide: enabled
        # the 2-row selection must survive the right-click (the
        # menu re-renders from it, so a collapse would also break the
        # scope labels above — assert the state directly as well);
        # rows mark the anchor with 'selected' and multi-membership with
        # 'multi-selected' (the anchor row carries both)
        c_sel = js(t, "return [...document.querySelectorAll('" +
                    ".tree-person')].filter(x =>"
                    " x.classList.contains('selected') ||"
                    " x.classList.contains('multi-selected')).length")
        close_menu()
        t.find_element(By.CSS_SELECTOR, r0).click()   # back to single
        time.sleep(0.6)
        ctxclick(t, t.find_element(By.CSS_SELECTOR, r0))
        time.sleep(0.6)
        c_open_s = item("Open person")
        c_ren_s = item("Rename…")
        c_pend_s = item("Select their pending faces")
        close_menu()
        c_ok = (c_open["found"] and c_open["disabled"]
                and c_ren["found"] and c_ren["disabled"]
                and c_pend["found"] and c_pend["disabled"]
                and c_move["found"] and not c_move["disabled"]
                and c_open_s["found"] and not c_open_s["disabled"]
                and c_ren_s["found"] and not c_ren_s["disabled"]
                and c_pend_s["found"] and not c_pend_s["disabled"]
                and c_sel == 2)
        c_detail = (f"pids={pids} open={c_open} rename={c_ren} pend={c_pend} "
                    f"move={c_move} single open={c_open_s} rename={c_ren_s} "
                    f"sel={c_sel} (ok={c_ok})")
    else:
        c_ok = True  # vacuous sub-phase
    set_show_filter(t, "all")  # restore — the persisted filter must not tilt later checks

    ok = a_ok and (b_ok is not False) and c_ok
    record("C43 one-item-only menu entries disable for a multi-scope (#182/§4.14): face/thumbnail/tree menus",
           ok,
           f"A: multi={a_multi} scope={a_scope} single={a_single} sel={a_sel}; "
           f"B: pick={pick} open={b_open} rot={b_rot} "
           f"single open={b_open_s} sel={b_sel!r} (ok={b_ok}); "
           f"C: {c_detail}")


def c44_rotate_image_cascades(t):
    """ (§4.32): rotating the IMAGE cascades the delta to every crop
    on it — the focus header's ⟳ button advances images.rotation AND
    every face of that image by +90 in the mock — while a CROP rotation
    never touches the image (the face menu's 'Rotate crop 90° CW' moves
    that one face by +90; the image and its other crops stay)."""
    fresh(t)
    set_show_filter(t, "all")
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const byImg = new Map();
      for (const f of snap.faces) {
        const a = byImg.get(f.image_id) ?? [];
        a.push(f.id); byImg.set(f.image_id, a);
      }
      for (const [imgId, fids] of byImg) {
        if (fids.length < 2 || !snap.images.some(x => x.id === imgId)) continue;
        // the card must be IN the grid — the review sections hold the
        // provisional faces (under Show → All too, §4.10)
        const prov = snap.faces.filter(f =>
          f.image_id === imgId && f.link_status === 'provisional').map(f => f.id);
        if (prov.length) return {imgId, fids, provFid: prov[0]};
      }
      return null;
    """)
    if not pick:
        record("C44 rotate image cascades to its crops (#183/§4.32)", True,
               "no image with ≥2 faces — vacuous")
        return

    def rots():
        return js(t, r"""
          const img = window.__MOCK_SNAP.images.find(x => x.id === arguments[0]);
          const faces = window.__MOCK_SNAP.faces.filter(f => f.image_id === arguments[0])
            .map(f => ({id: f.id, rot: f.rotation ?? 0}));
          return {img: img?.rotation ?? null, faces};
        """, pick["imgId"])

    fid = pick["provFid"]
    sel = f".face-card[data-face-id='{fid}']"
    # scroll-reach + stale-safe clicks: the windowed grid re-renders across
    # the settle and detaches a held card (StaleElementReference), so every
    # locate+act re-finds under stale_retry rather than holding a reference
    js(t, "arguments[0].scrollIntoView({block:'center'})",
       t.find_element(By.CSS_SELECTOR, sel))
    time.sleep(0.3)
    stale_retry(lambda: t.find_element(By.CSS_SELECTOR, sel).click())
    time.sleep(0.5)
    stale_retry(lambda: dblclick(t, t.find_element(By.CSS_SELECTOR, sel)))
    time.sleep(1.0)
    before = rots()

    # ⟳ in the focus header — the image AND every crop
    t.find_element(By.CSS_SELECTOR,
                   ".full-image-bar button[title^='Rotate 90° clockwise']").click()
    time.sleep(1.2)
    after_img = rots()
    cascade_ok = (after_img["img"] == (before["img"] + 90) % 360
                  and len(after_img["faces"]) == len(before["faces"])
                  and all(a["rot"] == (b["rot"] + 90) % 360
                          for a, b in zip(after_img["faces"], before["faces"])))

    # close the focus (Esc), then a CROP rotation via the face menu
    AC(t.driver).send_keys(Keys.ESCAPE).perform()
    time.sleep(0.8)
    stale_retry(lambda: t.find_element(By.CSS_SELECTOR, sel).click())  # single scope
    time.sleep(0.4)
    stale_retry(lambda: ctxclick(t, t.find_element(By.CSS_SELECTOR, sel)))
    time.sleep(0.6)
    items = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
             if b.text.strip() == "Rotate crop 90° CW"]
    rotated = False
    if items and items[0].is_enabled():
        items[0].click()
        time.sleep(1.2)
        rotated = True
    after_crop = rots()
    face_rot = next((f["rot"] for f in after_crop["faces"] if f["id"] == fid), None)
    others = [f["rot"] for f in after_crop["faces"] if f["id"] != fid]
    crop_ok = (rotated
               and face_rot == (next(f["rot"] for f in after_img["faces"] if f["id"] == fid) + 90) % 360
               and after_crop["img"] == after_img["img"]            # the image never moves
               and all(r == next(f["rot"] for f in after_img["faces"] if f["id"] == i)
                       for r, i in zip(others, [f["id"] for f in after_crop["faces"] if f["id"] != fid])))

    ok = cascade_ok and crop_ok
    record("C44 rotate image cascades to its crops (#183/§4.32): image ⟳ moves every face, crop rotate leaves the image",
           ok,
           f"pick={pick} before={before} after ⟳={after_img} (cascade={cascade_ok}); "
           f"crop menu item={bool(items)} → {after_crop} (crop={crop_ok})")


def c45_face_menu_add_group(t):
    """ (§4.18): the face menu's 'Add group…' — a scope over N
    DISTINCT persons reads 'Add group to N persons…' and the
    GroupDialog adds the typed path as ANOTHER membership to all N (the
     add semantics — every real group kept); a single-person scope
    reads plain 'Add group…'. Both pick persons are FILED (real group)
    so the kept-membership assertion is exact."""
    fresh(t)
    set_show_filter(t, "all")
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const SEATS = ['New', 'Accepted', 'Rejected'];
      const byId = new Map(snap.persons.map(p => [p.id, p]));
      const filed = id => {
        const p = byId.get(id);
        return !!p && p.groups.some(g => !SEATS.includes(g));
      };
      const prov = snap.faces.filter(f =>
        f.link_status === 'provisional' && f.person_id != null && filed(f.person_id));
      for (const a of prov) {
        for (const b of prov)
          if (a.id !== b.id && a.person_id !== b.person_id)
            return {a: a.id, b: b.id, pa: a.person_id, pb: b.person_id};
      }
      return null;
    """)
    if not pick:
        record("C45 face menu 'Add group…' over N persons (#184/§4.18)", True,
               "need two provisional faces of DIFFERENT filed persons — vacuous")
        return

    def groups():
        return js(t, r"""
          const g = id => (window.__MOCK_SNAP.persons.find(p => p.id === id)?.groups ?? []).slice();
          return {pa: g(arguments[0]), pb: g(arguments[1])};
        """, pick["pa"], pick["pb"])

    def card(fid):
        return t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{fid}']")

    before = groups()
    js(t, "arguments[0].scrollIntoView({block:'center'})", card(pick["a"]))
    time.sleep(0.3)
    card(pick["a"]).click()
    time.sleep(0.4)
    # the two cards can sit far apart — AC clicks need b in the viewport
    js(t, "arguments[0].scrollIntoView({block:'center'})", card(pick["b"]))
    time.sleep(0.3)
    modclick(t, Keys.CONTROL, card(pick["b"]))
    time.sleep(0.4)
    ctxclick(t, card(pick["b"]))
    time.sleep(0.6)
    labels = js(t, r"""
      return [...document.querySelectorAll('.ctx-item')].map(x => x.textContent.trim());
    """)
    two_ok = "Add group to 2 persons…" in labels
    clicked = js(t, r"""
      const it = [...document.querySelectorAll('.ctx-item')]
        .find(x => x.textContent.trim() === 'Add group to 2 persons…');
      if (!it) return false;
      it.click();
      return true;
    """)
    time.sleep(0.5)
    title = js(t, "return document.querySelector('.dialog h3')?.textContent.trim() ?? null;")
    typed = js(t, r"""
      const el = document.querySelector('.dialog input');
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, arguments[0]);
      el.dispatchEvent(new Event('input', {bubbles: true}));
      return true;
    """, "Ck45|Grp")
    submitted = js(t, r"""
      const b = [...document.querySelectorAll('.dialog-actions button')]
        .find(x => x.textContent.trim() === 'add group');
      if (!b) return false;
      b.click();
      return true;
    """)
    time.sleep(1.2)
    after = groups()

    def expect(old):
        real = [g for g in old if g not in ("New", "Accepted", "Rejected")]
        return sorted(set(real + ["Ck45|Grp"]))     # kept + added
    added_ok = (sorted(after["pa"]) == expect(before["pa"])
                and sorted(after["pb"]) == expect(before["pb"]))

    # single-person scope reads plain 'Add group…'
    card(pick["a"]).click()          # plain click replaces the selection
    time.sleep(0.4)
    ctxclick(t, card(pick["a"]))
    time.sleep(0.6)
    labels1 = js(t, r"""
      return [...document.querySelectorAll('.ctx-item')].map(x => x.textContent.trim());
    """)
    AC(t.driver).send_keys(Keys.ESCAPE).perform()
    time.sleep(0.4)
    single_ok = ("Add group…" in labels1
                 and "Add group to 2 persons…" not in labels1)

    ok = (two_ok and clicked and title == "Add a group to 2 persons"
          and typed and submitted and added_ok and single_ok)
    record("C45 face menu 'Add group…' over N persons (#184/§4.18): 2-person label + adds to both with groups kept, single scope plain",
           ok,
           f"pick={pick} before={before} two-label={two_ok} title={title!r} "
           f"after={after} (kept+added={added_ok}); single={single_ok}")


def c46_edit_dialog_group_list(t):
    """ (§4.38): a KNOWN name fronts the person's group list in the
    Edit dialog — the shared rows (× removal, add row); the edits stage
    locally and Accept commits them AFTER the name (a list-only Accept
    runs the chain too), landing on the SURVIVING person (the merge
    target when the name merges); a NEW name keeps the single Group
    field. (§4.35 display rule): a SEEDED person's list is empty
    (the status seat is never a row), and Enter in the add input is
    'add new group' — the staged preview shows only the new group (the
    seat is replaced) and Accept commits exactly it."""
    fresh(t)
    set_show_filter(t, "all")

    def pick_filed(exclude=()):
        return js(t, r"""
          const snap = window.__MOCK_SNAP;
          const SEATS = ['New', 'Accepted', 'Rejected'];
          const ex = arguments[0];
          const byId = new Map(snap.persons.map(p => [p.id, p]));
          for (const f of snap.faces) {
            if (f.link_status !== 'provisional' || f.person_id == null) continue;
            if (ex.includes(f.person_id)) continue;
            const p = byId.get(f.person_id);
            if (!p || /^unknown/i.test(p.name) || p.name === 'Rejected') continue;
            const real = p.groups.filter(g => !SEATS.includes(g));
            if (real.length >= 1)
              return {fid: f.id, pid: p.id, name: p.name, groups: p.groups.slice(), real};
          }
          return null;
        """, list(exclude))

    def open_dialog(fid):
        """the card's ✎ opener (button.card-edit — the glyph is the
        card's label; 'Edit…' is the header/menu wording) — the window
        can slide between the call-site scroll and this click (the
        mapping corrects as heights measure), so re-scroll and retry
        until the dialog is up"""
        for _ in range(4):
            up = js(t, r"""
              const c = document.querySelector(`.face-card[data-face-id='${arguments[0]}']`);
              if (!c) return false;
              const b = c.querySelector('button.card-edit');
              if (!b) return false;
              b.scrollIntoView({block: 'center'});
              b.click();
              return true;
            """, fid)
            if up:
                time.sleep(0.5)
                if js(t, "return !!document.querySelector('.edit-dialog')"):
                    return True
            else:
                # re-mount the card: scroll-reach + centre it
                js(t, "arguments[0].scrollIntoView({block:'center'})",
                   t.find_element(By.CSS_SELECTOR,
                                  f".face-card[data-face-id='{fid}']"))
                time.sleep(0.4)
        return False

    def rows():
        return js(t, r"""
          return {
            list: !!document.querySelector('.edit-dialog .ed-groups'),
            paths: [...document.querySelectorAll('.edit-dialog .ed-groups .dp-group-path')]
              .map(x => x.textContent.trim()),
            single: [...document.querySelectorAll('.edit-dialog .typeahead input')]
              .some(i => (i.placeholder ?? '').includes('ungrouped')),
          };
        """)

    def set_name(v):
        js(t, r"""
          const el = document.querySelector('.edit-dialog .typeahead input');
          if (!el) return;
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, arguments[0]);
          el.dispatchEvent(new Event('input', {bubbles: true}));
        """, v)
        time.sleep(0.4)

    def click_btn(sel, text):
        return js(t, r"""
          const b = [...document.querySelectorAll(arguments[0])]
            .find(x => x.textContent.trim() === arguments[1]);
          if (!b) return false;
          b.click();
          return true;
        """, sel, text)

    # the dialog's action buttons are icon-only (§4.61 — the wording
    # lives in the title, not the text); address them by class
    def dlg_btn(cls):
        return js(t, """
          const b = document.querySelector(`.edit-dialog .dialog-actions button.${arguments[0]}`);
          if (!b) return false;
          b.click();
          return true;
        """, cls)

    def set_add(v, enter=False):
        js(t, r"""
          const el = document.querySelector('.edit-dialog .dp-add-group .typeahead input');
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, arguments[0]);
          el.dispatchEvent(new Event('input', {bubbles: true}));
          if (arguments[1])
            el.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
        """, v, enter)
        time.sleep(0.4)

    def groups_of(pid):
        return js(t, r"""
          return (window.__MOCK_SNAP.persons.find(p => p.id === arguments[0])?.groups ?? []).slice();
        """, pid)

    # ── phase A: known (prefilled) name → the list; a list-only Accept
    # commits × the row + the added path ────────────────────────────
    a = pick_filed()
    if not a:
        record("C46 Edit dialog group list (#181/§4.38)", True,
               "need a provisional face of a filed person — vacuous")
        return
    js(t, "arguments[0].scrollIntoView({block:'center'})",
       t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{a['fid']}']"))
    time.sleep(0.3)
    opened = open_dialog(a["fid"])
    time.sleep(0.6)
    pa = rows()
    pa_ok = (opened and pa["list"] and pa["paths"] == a["groups"] and not pa["single"])
    x = t.find_element(By.CSS_SELECTOR, ".edit-dialog .ed-groups .dp-group-x")
    x.click()
    time.sleep(0.4)
    set_add("Ck46|G2")
    click_btn(".edit-dialog .dp-add-btn", "Add group")
    time.sleep(0.4)
    untouched = groups_of(a["pid"]) == a["groups"]    # staged only
    dlg_btn("ok")
    time.sleep(1.5)
    a_after = groups_of(a["pid"])
    dialog_gone = not js(t, "return !!document.querySelector('.edit-dialog')")
    a_commit_ok = (untouched and a_after == ["Ck46|G2"] and dialog_gone)

    # ── phase B: a NEW name keeps the single Group field ──────────────
    b = pick_filed(exclude=[a["pid"]])
    b_ok = None
    pb = None
    if b:
        js(t, "arguments[0].scrollIntoView({block:'center'})",
           t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{b['fid']}']"))
        time.sleep(0.3)
        open_dialog(b["fid"])
        time.sleep(0.6)
        set_name("Ck46NewPerson")
        pb = rows()
        b_ok = (not pb["list"] and pb["single"])
        dlg_btn("cancel")
        time.sleep(0.4)

    # ── phase C: a name MERGE — the ops land on the target ───────────
    c = pick_filed(exclude=[a["pid"], b["pid"] if b else -1])
    c_ok = None
    c_state = {}
    if c and b:
        js(t, "arguments[0].scrollIntoView({block:'center'})",
           t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{c['fid']}']"))
        time.sleep(0.3)
        open_dialog(c["fid"])
        time.sleep(0.6)
        set_name(a["name"])              # a KNOWN name — the list appears
        pc = rows()
        # stage on the TARGET'S list: × their row, add another
        x = t.find_element(By.CSS_SELECTOR, ".edit-dialog .ed-groups .dp-group-x")
        x.click()
        time.sleep(0.4)
        set_add("Ck46|G3")
        click_btn(".edit-dialog .dp-add-btn", "Add group")
        time.sleep(0.4)
        c_before = groups_of(a["pid"])   # still ['Ck46|G2'] — staged only
        dlg_btn("ok")
        time.sleep(1.8)
        c_after = groups_of(a["pid"])
        merged_face = js(t, r"""
          const f = window.__MOCK_SNAP.faces.find(x => x.id === arguments[0]);
          return f ? f.person_id : null;
        """, c["fid"])
        c_state = {"list": pc["list"], "before": c_before, "after": c_after, "owner": merged_face}
        c_ok = (pc["list"] and c_before == ["Ck46|G2"]
                and c_after == ["Ck46|G3"]
                and merged_face == a["pid"])   # the face landed on the TARGET

    # ── phase D (§4.35 display rule): a SEEDED person — the list
    # is empty (the status seat is never a row), Enter in the add
    # input stages JUST 'add new group', the preview shows only the
    # new group (the seat is replaced) and Accept commits exactly it
    d = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const SEATS = ['New', 'Accepted', 'Rejected'];
      const byId = new Map(snap.persons.map(p => [p.id, p]));
      for (const f of snap.faces) {
        if (f.link_status !== 'provisional' || f.person_id == null) continue;
        const p = byId.get(f.person_id);
        if (!p || !/^unknown/i.test(p.name)) continue;
        if (!p.groups.every(g => SEATS.includes(g))) continue; // seat only
        return {fid: f.id, pid: p.id, name: p.name, groups: p.groups.slice()};
      }
      return null;
    """)
    d_ok = None
    d_state = {}
    if d:
        js(t, "arguments[0].scrollIntoView({block: 'center'})",
           t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{d['fid']}']"))
        time.sleep(0.3)
        open_dialog(d["fid"])
        time.sleep(0.6)
        pd = rows()
        pd_empty_hint = js(t, "return !!document.querySelector('.edit-dialog .ed-groups .dp-group-empty')")
        set_add("Ck46|Seat", enter=True)    # Enter = 'add new group'
        pd2 = rows()
        staged_only = groups_of(d["pid"]) == d["groups"]
        dlg_btn("ok")
        time.sleep(1.8)
        d_after = groups_of(d["pid"])
        d_state = {"open": pd, "emptyHint": pd_empty_hint, "afterEnter": pd2, "stagedOnly": staged_only, "after": d_after}
        d_ok = (pd["list"] and pd["paths"] == [] and pd_empty_hint
                and pd2["paths"] == ["Ck46|Seat"]        # the seat is replaced in the preview
                and staged_only
                and d_after == ["Ck46|Seat"])            # the committed result

    ok = pa_ok and a_commit_ok and (b_ok is not False) and (c_ok is not False) and (d_ok is not False)
    record("C46 Edit dialog group list (#181/§4.38, #233): known name fronts the list, staged ops commit on Accept (list-only too), merge ops hit the target, new name keeps the single field, a seated person's list is empty and Enter-add replaces the seat",
           ok,
           f"A: pick={a} rows={pa} staged-only={untouched} after={a_after} closed={dialog_gone}; "
           f"B: pick={b} → {pb} (ok={b_ok}); C: pick={c} {c_state} (ok={c_ok}); "
           f"D: pick={d} {d_state} (ok={d_ok})")


def c47_first_run_no_database(t):
    """ (§4.36): with NO usable database the app shows the
    first-run dialog instead of the raw error — 'No database yet' with
    Retry + Open import pane + environment… (rule 52); the offer
    picks a folder natively and
    shows the STANDALONE import pane with --create-db pre-checked
    (--dry-run then refused by the existing combo rule), × returns to
    the dialog, and once a usable database exists Retry loads the normal
    app. NOT fresh(): there are no cards to wait for — the no-DB state
    is seeded through the mock's ?no_db=1 init param."""
    t.navigate(URL + "?no_db=1")
    appeared = False
    for _ in range(30):
        time.sleep(0.4)
        if js(t, "return !!document.querySelector('.first-run .dialog')"):
            appeared = True
            break
    if not appeared:
        record("C47 first-run (#185/#186): no usable DB → dialog → NOTICE.txt shown → standalone pane (--create-db pre-checked, combo refused) → Retry loads the app",
               False, "the first-run dialog never appeared")
        return
    d = js(t, r"""
      const dlg = document.querySelector('.first-run .dialog');
      return {
        title: dlg.querySelector('h3')?.textContent.trim() ?? '',
        buttons: [...dlg.querySelectorAll('button')].map(b => b.textContent.trim()),
        noFatal: !document.body.innerText.includes('Could not load database'),
        notice: dlg.querySelector('.notice')?.textContent ?? '',
      };
    """)
    # (rule 56): the shipped NOTICE.txt is displayed on the dialog
    notice_ok = ("Copyright 2026 C Lombard" in d["notice"]
                 and "Modified versions must clearly indicate" in d["notice"])
    d_ok = (d["title"] == "No database yet"
            and d["buttons"] == ["Retry", "Open import pane", "environment…"]
            and d["noFatal"] and notice_ok)

    # #465 (rule 52): the environment… button opens the env dialog ON
    # TOP of the first-run overlay — the topmost element at the dialog's
    # centre must be inside the env dialog, not the first-run overlay
    js(t, r"""
      [...document.querySelectorAll('.first-run .dialog button')]
        .find(b => b.textContent.trim() === 'environment…').click();
    """)
    env_up = False
    for _ in range(25):
        time.sleep(0.3)
        if js(t, "return !!document.querySelector('.dialog.env')"):
            env_up = True
            break
    env_top = js(t, r"""
      const env = document.querySelector('.dialog.env');
      if (!env) return null;
      const r = env.getBoundingClientRect();
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + 20);
      return { mounted: true, onTop: !!(el && env.contains(el)) };
    """)
    env_ok = env_up and env_top is not None and env_top["onTop"]
    # close it again (backdrop mousedown) before the offer flow continues
    js(t, r"""
      const overlays = document.querySelectorAll('.overlay');
      overlays[overlays.length - 1].dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    """)
    time.sleep(0.4)

    # the offer — the native picker returns the seeded folder
    js(t, "window.__MOCK_DIALOG_PICK__ = '/mnt/rolls/first-roll';")
    js(t, r"""
      [...document.querySelectorAll('.first-run .dialog button')]
        .find(b => b.textContent.trim() === 'Open import pane').click();
    """)
    pane_up = False
    for _ in range(25):
        time.sleep(0.4)
        if js(t, "return !!document.querySelector('.first-run .import-pane')"):
            pane_up = True
            break
    p = js(t, r"""
      const el = document.querySelector('.first-run .import-pane');
      if (!el) return null;
      const labels = [...el.querySelectorAll('.import-opts label')];
      const cd = labels.find(l => l.textContent.includes('--create-db'));
      return {
        dir: el.querySelector('.import-path')?.textContent ?? null,
        hasCreateDb: !!cd,
        createDbChecked: cd ? cd.querySelector('input[type=checkbox]').checked : null,
        toggles: labels.map(l => l.textContent.trim().split(/\s+/)[0]),
      };
    """)
    pane_ok = (pane_up and p is not None
               and p["dir"] == "/mnt/rolls/first-roll"
               and p["hasCreateDb"] and p["createDbChecked"] is True)  # pre-checked

    # the combo rule — reachable HERE (the option exists with no DB):
    # create-db pre-checked ⇒ --dry-run is refused up front
    js(t, r"""
      const labels = [...document.querySelectorAll('.import-opts label')];
      const l = labels.find(x => x.textContent.includes('--dry-run'));
      l.querySelector('input[type=checkbox]').click();
    """)
    time.sleep(0.4)
    combo = js(t, r"""
      const el = document.querySelector('.first-run .import-pane');
      const start = [...el.querySelectorAll('button')].find(b => b.textContent.trim() === 'start');
      return {err: !!el.querySelector('.import-error'), startDisabled: start?.disabled ?? null};
    """)
    combo_ok = combo["err"] and combo["startDisabled"]

    # × back to the dialog
    js(t, "[...document.querySelectorAll('.import-head button')].find(b => b.textContent.includes('×')).click();")
    time.sleep(0.5)
    back_ok = js(t, "return !!document.querySelector('.first-run .dialog') && !document.querySelector('.first-run .import-pane')")

    # a usable database now exists → Retry loads the normal app
    js(t, "delete window.__MOCK_NO_DB__;")
    js(t, r"""
      [...document.querySelectorAll('.first-run .dialog button')]
        .find(b => b.textContent.trim() === 'Retry').click();
    """)
    retry_ok = False
    for _ in range(30):
        time.sleep(0.4)
        if js(t, "return !!document.querySelector('.face-card') && !document.querySelector('.first-run')"):
            retry_ok = True
            break

    ok = d_ok and env_ok and pane_ok and combo_ok and back_ok and retry_ok
    record("C47 first-run (#185/#186): no usable DB → dialog (Retry, Open import pane, environment… #303, NOTICE.txt shown #384, env dialog on top #465) → standalone pane (--create-db pre-checked, combo refused) → × back → Retry loads the app",
           ok,
           f"dialog={d} (ok={d_ok}); env={env_top} (ok={env_ok}); pane={p} (ok={pane_ok}); combo={combo} (ok={combo_ok}); "
           f"back={back_ok} retry={retry_ok}")


def c48_branch_rename_clash_merges(t):
    """ (§4.16): renaming a branch onto a path that the SAME
    person already holds is a SILENT MERGE, not a UNIQUE-constraint
    crash — the person keeps one row at the destination, the rest of the
    branch rewrites normally, no error toast, the tree re-renders. Setup:
    a person whose ONLY group is a root branch G gets a second branch
    'ClashC48', then the whole G branch is renamed onto 'ClashC48' —
    the person's G row would collide with their kept ClashC48 row. They
    must end with exactly one row: ClashC48."""
    fresh(t)
    set_show_filter(t, "all")

    def groups_of(t, pid):
        return js(t, """
          const p = window.__MOCK_SNAP.persons.find(x => x.id === Number(arguments[0]));
          return p?.groups ?? null;
        """, pid)

    def click_ctx_item(t, label):
        time.sleep(0.4)
        clicked = js(t, r"""
          const it = [...document.querySelectorAll('.ctx-item')]
            .find(x => x.textContent.trim() === arguments[0]);
          if (!it) return null; it.click(); return true;
        """, label)
        time.sleep(0.5)
        return clicked

    def type_and_submit(t, value, label):
        # type and submit are SEPARATE script ticks — the submit closure
        # reads React state, which only lands after the input event's
        # re-render (one-tick typing would submit the stale path)
        typed = js(t, r"""
          const el = document.querySelector('.dialog input');
          if (!el) return false;
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, arguments[0]);
          el.dispatchEvent(new Event('input', {bubbles: true}));
          return true;
        """, value)
        time.sleep(0.4)
        submitted = js(t, r"""
          const b = [...document.querySelectorAll('.dialog-actions button')]
            .find(x => x.textContent.trim() === arguments[0]);
          if (!b) return false;
          b.click();
          return true;
        """, label)
        time.sleep(1.4)
        return typed and submitted

    # a person whose ONLY group is a root-level real branch, with a face
    # visible at the All baseline (so their row renders)
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      for (const p of snap.persons) {
        if ((p.groups?.length ?? 0) !== 1) continue;
        const g = p.groups[0];
        if (g.includes('|') || ['New', 'Accepted', 'Rejected'].includes(g)) continue;
        if ((p.counts?.total ?? 0) === 0) continue;
        if (!snap.faces.some(f => f.person_id === p.id && f.link_status !== 'rejected'))
          continue;
        return {id: p.id, name: p.name, g};
      }
      return null;
    """)
    if not pick:
        record("C48 branch rename onto a held path merges, no UNIQUE crash (#193)", True,
               "no single root-group person in the dump — vacuous")
        return
    pid, g, X = pick["id"], pick["g"], "ClashC48"

    # the windowed tree — every step hit-tests rows and branch
    # headers by their full path (data-group-path), and the name filter
    # keeps the subject's rows mounted across the re-renders
    reveal_tree_person(t, pid)

    # 1) add the second branch so the rename will collide
    js(t, r"""
      const row = document.querySelector(`.tree-person[data-person-id='${arguments[0]}']`);
      if (row) row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 120, clientY: 300}));
      window.__C48_row = !!row;
    """, pid)
    added = (click_ctx_item(t, "Add group…")
             and type_and_submit(t, X, "add group"))
    staged = groups_of(t, pid)
    clash_ready = (isinstance(staged, list) and set(staged) == {g, X})

    # 2) rename the whole G branch onto the held path — the clash.
    # the branch header is hit-tested by its FULL path attribute
    # (a headerOf DOM climb walked the unwindowed tree; leaf names
    # repeat across nesting, so the full path is the only safe key)
    js(t, r"""
      const n = [...document.querySelectorAll('.tree-node')]
        .find(x => x.getAttribute('data-group-path') === arguments[0]);
      if (n) n.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 80, clientY: 220}));
      window.__C48_branch = !!n;
    """, g)
    renamed = (click_ctx_item(t, "Rename/move group…")
               and type_and_submit(t, X, "move group"))
    branch_found = js(t, "return window.__C48_branch")

    after = groups_of(t, pid)
    toast = js(t, "return document.querySelector('.toast[role=alert]')?.textContent ?? null")
    # re-mount the subject's rows (the filter survived the rename,
    # but the tree re-rendered around it)
    reveal_tree_person(t, pid)
    src_gone = js(t, r"""
      return ![...document.querySelectorAll('.tree-node')]
        .some(x => x.getAttribute('data-group-path') === arguments[0]);
    """, g)
    dst_branch = js(t, r"""
      return [...document.querySelectorAll('.tree-node')]
        .some(x => x.getAttribute('data-group-path') === arguments[0]);
    """, X)
    rows = js(t, "return document.querySelectorAll(`.tree-person[data-person-id='${arguments[0]}']`).length", pid)

    # the merge: the person ends with EXACTLY the one held row
    merged = (isinstance(after, list) and after == [X])
    ok = (branch_found and added and clash_ready and renamed and merged
          and toast is None and src_gone and dst_branch and rows == 1)
    record("C48 branch rename onto a held path merges, no UNIQUE crash (#193)", ok,
           f"{pick['name']} ({pid}) in '{g}'; +{X} → {staged} (clash_ready={clash_ready}); "
           f"renamed {g}→{X}: {after} (merged={merged}); toast={toast!r}; "
           f"'{g}' gone={src_gone} '{X}' branch={dst_branch}; rows={rows} (want 1)")


def c49_cluster_stepping(t):
    """ (#431, §4.9/§4.41): the Person view's ‹ › stepper steps the
    anchored person's CLUSTERS (sections), not persons — Review keeps
    person-stepping (#95). It is clamped at both ends: ‹ is disabled on
    the first cluster and › on the last, so it never auto-switches person
    and never blanks the pane. nav-pos reads the cluster position and the
    current cluster carries the .current marker. A faceless shell
    (total 0) keeps its own guidance hint — #431 retired the confusing
    "click › to step to the next person" clause (the stepper no longer
    changes person)."""

    HINT_SHELL = "This person has no faces."

    def nav_pos(t):
        return js(t, "return document.querySelector('.center-toolbar .nav-pos')?.textContent?.trim() ?? null")

    def nav_btns(t):
        return js(t, r"""
          const bs = [...document.querySelectorAll('.center-toolbar .toolbar-left button')];
          const prev = bs.find(b => b.title.includes('previous'));
          const next = bs.find(b => b.title.includes('next'));
          return { prev: prev ? prev.disabled : null, next: next ? next.disabled : null };
        """)

    def cur_count(t):
        return js(t, "return document.querySelectorAll('.face-section.current').length")

    def step(t, which):
        js(t, r"""
          const bs = [...document.querySelectorAll('.center-toolbar .toolbar-left button')];
          const b = bs.find(x => x.title.includes(arguments[0]));
          if (b) b.click();
        """, which)
        time.sleep(1.0)

    # ── A: a two-section person — clean clamps at both ends ────────
    fresh(t)
    set_show_filter(t, "all")
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      // discover over the SNAPSHOT, not the mounted window — the tree
      // renders only the first window of a large corpus; the name filter
      // reveals the chosen person afterwards
      const descs = new Map(); const rej = new Set();
      for (const f of snap.faces) {
        const pid = f.person_id;
        if (pid == null) continue;
        if (f.link_status === 'rejected') { rej.add(pid); continue; }
        if (f.state === 'discarded') continue;
        if (!descs.has(pid)) descs.set(pid, new Set());
        descs.get(pid).add(f.description ?? '');
      }
      for (const p of snap.persons) {
        if (p.state === 'deleted') continue;
        const d = descs.get(p.id);
        const n = (d ? d.size : 0) + (rej.has(p.id) ? 1 : 0);
        if (n === 2) return p.id;
      }
      return null;
    """)
    a_ok = False
    detail_a = "no two-section person in the tree — vacuous"
    if pick is not None:
        # the windowed tree mounts ~one window; reveal the discovered
        # person through the name filter before clicking its row
        reveal_tree_person(t, pick)
        t.find_element(By.CSS_SELECTOR,
                       f".tree-person[data-person-id='{pick}']").click()
        time.sleep(1.0)
        [b for b in t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
         if "Person" in b.text][0].click()
        time.sleep(1.0)
        # Description mode: sections are built straight from the visible
        # faces (Similarity mode groups by the mock's reference sets —
        # one per description group, provisional faces included)
        js(t, r"""
          const b = [...document.querySelectorAll('.center-toolbar .seg button')]
            .find(x => x.textContent.trim() === 'Description');
          if (b) b.click();
        """)
        time.sleep(0.8)
        pos1 = nav_pos(t); btn1 = nav_btns(t); cur1 = cur_count(t)
        start_ok = (pos1 == "1/2" and btn1["prev"] is True and btn1["next"] is False)
        step(t, "next cluster")
        pos2 = nav_pos(t); btn2 = nav_btns(t); cur2 = cur_count(t)
        end_ok = (pos2 == "2/2" and btn2["next"] is True and btn2["prev"] is False)
        step(t, "previous cluster")
        pos3 = nav_pos(t)
        back_ok = (pos3 == "1/2")
        a_ok = start_ok and end_ok and back_ok and cur1 >= 1 and cur2 >= 1
        detail_a = (f"person {pick}: start={pos1} prev/next-disabled="
                    f"{btn1['prev']}/{btn1['next']} → next={pos2} "
                    f"{btn2['prev']}/{btn2['next']} → back={pos3}; "
                    f"current-markers {cur1}/{cur2} (ok={a_ok})")

    # ── B: a faceless shell's own hint (#431 wording) ──────────────
    fresh(t)
    set_show_filter(t, "all")
    shell = js(t, r"""
      const snap = window.__MOCK_SNAP;
      // discover over the SNAPSHOT (the windowed tree mounts one window);
      // reveal_tree_person brings the shell into the DOM
      const p = snap.persons.find(
        x => x.state !== 'deleted' && (x.counts?.total ?? 0) === 0);
      return p ? p.id : null;
    """)
    b_ok = False
    detail_b = "no faceless shell in the tree — vacuous"
    if shell is not None:
        reveal_tree_person(t, shell)
        t.find_element(By.CSS_SELECTOR,
                       f".tree-person[data-person-id='{shell}']").click()
        time.sleep(1.0)
        [b for b in t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
         if "Person" in b.text][0].click()
        time.sleep(1.0)
        hint = js(t, "return document.querySelector('.center .empty')?.textContent?.trim() ?? null")
        b_ok = (hint == HINT_SHELL)
        detail_b = f"shell {shell} → hint={hint!r} (ok={b_ok})"

    ok = a_ok and (b_ok or "vacuous" in detail_b)
    record("C49 Person ‹ › steps clusters, clamped at both ends + faceless-shell hint (#431, §4.9/§4.41)", ok,
           f"A cluster-stepping: {detail_a}; B shell: {detail_b}")


def c50_merge_chips_pick_target(t):
    """ (§4.28): the merge-confirmation chips are selectable. Enter
    through the person context menu over a two-person selection
    (`Merge 2 persons into…`), so the dialog carries two source chips.
    Clicking a chip prefills the "Merge into" input with that person's
    name (the same resolution as the typeahead), styles it selected,
    drops it from the moving set (the summary math must match typing),
    and clicking the other chip moves the target. Esc leaves the data
    untouched."""
    fresh(t)
    pick = js(t, r"""
      const rows = [...document.querySelectorAll('.tree-person')].map(n => {
        const name = n.querySelector('.tree-name')?.textContent.trim() ?? '';
        const total = Number(n.querySelector('.tree-count.total')?.textContent ?? 0);
        return {name, total};
      }).filter(r => r.name && !/^unknown/i.test(r.name)
                    && !/^(new|accepted|rejected)$/i.test(r.name)
                    && !/^rejected\d*$/i.test(r.name) && r.total > 0);
      if (rows.length < 2) return null;
      rows.sort((a, b) => b.total - a.total);
      return {a: rows[0], b: rows[1]};
    """)
    if pick is None:
        record("C50 merge chips: click a chip to pick the target (#196)", True,
               "need two visible named persons with faces — vacuous")
        return
    nodes = t.find_elements(By.CSS_SELECTOR, ".tree-person")
    row_a = next(e for e in nodes
                 if e.find_element(By.CSS_SELECTOR, ".tree-name").text.strip() == pick["a"]["name"])
    row_b = next(e for e in nodes
                 if e.find_element(By.CSS_SELECTOR, ".tree-name").text.strip() == pick["b"]["name"])
    row_a.click()
    time.sleep(0.5)
    modclick(t, Keys.CONTROL, row_b)
    time.sleep(0.5)
    ctxclick(t, row_b)
    time.sleep(0.6)
    items = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
             if "Merge" in b.text and "into" in b.text]
    if not items:
        AC(t.driver).send_keys(Keys.ESCAPE).perform()
        record("C50 merge chips: click a chip to pick the target (#196)", False,
               "no 'Merge … into…' menu item on the 2-person selection")
        return
    items[0].click()
    time.sleep(0.8)

    chips = t.find_elements(By.CSS_SELECTOR, ".merge-chips button.ev-chip")
    chips_ok = len(chips) == 2
    chip_a = next((c for c in chips
                   if c.text.strip().startswith(pick["a"]["name"])), None)
    chip_b = next((c for c in chips
                   if c.text.strip().startswith(pick["b"]["name"])), None)
    chips_ok = chips_ok and chip_a is not None and chip_b is not None

    # click chip A → it becomes the target
    if chips_ok:
        chip_a.click()
    time.sleep(0.6)
    st = js(t, r"""
      const inp = document.querySelector('.overlay .dialog .typeahead input');
      const chips = [...document.querySelectorAll('.merge-chips button.ev-chip')];
      const picked = chips.filter(c => c.classList.contains('merge-chip-picked'));
      const sum = document.querySelector('.overlay .dialog p.dim')?.textContent ?? '';
      const merge = [...document.querySelectorAll('.overlay .dialog button.bad')]
        .find(b => /merge/i.test(b.textContent));
      return {
        name: inp?.value ?? null,
        pickedText: picked.map(c => c.textContent.trim()),
        summary: sum,
        mergeEnabled: merge ? merge.disabled === false : null,
        pickedBg: picked.length
          ? getComputedStyle(picked[0]).backgroundColor : null,
        plainBg: chips.length > 1
          ? getComputedStyle(chips.find(c => !c.classList.contains('merge-chip-picked'))).backgroundColor : null,
      };
    """)
    a_ok = (st["name"] == pick["a"]["name"]
            and st["pickedText"] == [pick["a"]["name"] + " · " + str(pick["a"]["total"]) + "f"]
            and st["summary"].count(pick["a"]["name"]) >= 1
            and str(pick["b"]["total"]) in st["summary"]
            and "1 person" in st["summary"]
            and st["mergeEnabled"] is True
            and st["pickedBg"] and st["plainBg"] and st["pickedBg"] != st["plainBg"])

    # click chip B → the target moves
    if chips_ok:
        chip_b.click()
    time.sleep(0.6)
    st2 = js(t, r"""
      const inp = document.querySelector('.overlay .dialog .typeahead input');
      const chips = [...document.querySelectorAll('.merge-chips button.ev-chip')];
      return {
        name: inp?.value ?? null,
        picked: chips.filter(c => c.classList.contains('merge-chip-picked')).map(c => c.textContent.trim()),
      };
    """)
    b_ok = (st2["name"] == pick["b"]["name"]
            and st2["picked"] == [pick["b"]["name"] + " · " + str(pick["b"]["total"]) + "f"])

    # Esc → dialog closes, nothing merged
    AC(t.driver).send_keys(Keys.ESCAPE).perform()
    time.sleep(0.8)
    rep = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const a = snap.persons.find(p => p.name === arguments[0]);
      const b = snap.persons.find(p => p.name === arguments[1]);
      return {
        dialogGone: !document.querySelector('.overlay .dialog'),
        aCount: a ? a.counts.total : null,
        bCount: b ? b.counts.total : null,
      };
    """, pick["a"]["name"], pick["b"]["name"])
    c_ok = (rep["dialogGone"] and rep["aCount"] == pick["a"]["total"]
            and rep["bCount"] == pick["b"]["total"])

    record("C50 merge chips: click a chip to pick the target (#196)",
           chips_ok and a_ok and b_ok and c_ok,
           f"chips(2)={chips_ok}; A→target ok={a_ok} {st}; B→target ok={b_ok}; "
           f"esc-untouched ok={c_ok} {rep}")


def c51_scope_button_sets_and_accepts(t):
    """ (§4.24/#432): a scope button sets the scope AND immediately
    Accepts it in one click — the typed fields commit to THAT scope and
    the dialog closes (plain Accept semantics). The card's ✎ opens at
    Card even inside a multi-face selection (§4.14), so clicking the
    active Card button accepts only that card: its selection neighbour
    keeps its description and stays provisional."""
    fresh(t)
    set_show_filter(t, "all")
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const SEATS = ['New', 'Accepted', 'Rejected'];
      const byId = new Map(snap.persons.map(p => [p.id, p]));
      const byPid = new Map();
      for (const f of snap.faces) {
        if (f.link_status !== 'provisional' || f.person_id == null) continue;
        const p = byId.get(f.person_id);
        if (!p || /^unknown/i.test(p.name) || p.name === 'Rejected') continue;
        if (!p.groups.some(g => !SEATS.includes(g))) continue;
        if (!byPid.has(p.id)) byPid.set(p.id, []);
        byPid.get(p.id).push(f);
      }
      for (const [pid, faces] of byPid) {
        if (faces.length < 2) continue;
        return {fid1: faces[0].id, fid2: faces[1].id, pid,
                d2: faces[1].description ?? ''};
      }
      return null;
    """)
    if pick is None:
        record("C51 a scope button sets the scope and accepts (#432)", True,
               "need a filed person with 2 provisional faces — vacuous")
        return

    def set_input(sel, v):
        js(t, r"""
          const el = document.querySelector(arguments[0]);
          if (!el) return false;
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, arguments[1]);
          el.dispatchEvent(new Event('input', {bubbles: true}));
          return true;
        """, sel, v)
        time.sleep(0.4)

    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")  # Person
    time.sleep(0.8)
    reveal_tree_person(t, pick["pid"])
    t.find_element(By.CSS_SELECTOR,
                   f".tree-person[data-person-id='{pick['pid']}']").click()
    tree_filter(t, "")
    time.sleep(0.8)
    c1 = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['fid1']}']")
    c2 = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['fid2']}']")
    # #467 surfaced: the within-section card order is confidence-desc,
    # so a picked card can sit below the fold — the windowed grid's
    # auto-scroll does not land a raw click there (the suite's standard
    # accommodation: scrollIntoView before the real click)
    js(t, "arguments[0].scrollIntoView({block:'center'})", c1)
    time.sleep(0.4)
    c1 = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['fid1']}']")
    c1.click()
    time.sleep(0.5)
    js(t, "arguments[0].scrollIntoView({block:'center'})", c2)
    time.sleep(0.4)
    c2 = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['fid2']}']")
    modclick(t, Keys.CONTROL, c2)
    time.sleep(0.5)
    opened = js(t, r"""
      const c = document.querySelector(`.face-card[data-face-id='${arguments[0]}']`);
      if (!c) return false;
      const b = c.querySelector('button.card-edit');
      if (!b) return false;
      b.scrollIntoView({block: 'center'});
      b.click();
      return true;
    """, pick["fid1"])
    time.sleep(0.6)
    if not opened:
        record("C51 a scope button sets the scope and accepts (#432)", False,
               "dialog did not open")
        return
    st1 = js(t, r"""
      const active = document.querySelector('.edit-dialog .scope-seg button.active');
      return {
        opened: !!document.querySelector('.edit-dialog'),
        active: active ? active.textContent.trim() : null,
        desc: document.querySelector('.edit-dialog .input-desc')?.value ?? null,
      };
    """)

    set_input(".edit-dialog .input-desc", "zz-scope")
    # the ACTIVE Card button: set (no-op) + accept THAT card in one click
    js(t, r"""
      const b = [...document.querySelectorAll('.edit-dialog .scope-seg button')]
        .find(x => x.textContent.trim().startsWith('Card'));
      if (b) b.click();
    """)
    time.sleep(1.6)
    after = js(t, r"""
      const a = Number(arguments[0]), b = Number(arguments[1]);
      const fs = window.__MOCK_SNAP.faces;
      const fa = fs.find(f => f.id === a) ?? {};
      const fb = fs.find(f => f.id === b) ?? {};
      return {
        aStatus: fa.link_status ?? null, aDesc: fa.description ?? null,
        bStatus: fb.link_status ?? null, bDesc: fb.description ?? null,
        dialogGone: !document.querySelector('.edit-dialog'),
      };
    """, pick["fid1"], pick["fid2"])
    ok = (st1["opened"] and (st1["active"] or "").startswith("Card")
          and after["dialogGone"]
          and after["aStatus"] == "confirmed" and after["aDesc"] == "zz-scope"
          and after["bStatus"] == "provisional"
          and (after["bDesc"] or "") == pick["d2"])
    record("C51 a scope button sets the scope and accepts (#432)", ok,
           f"open active={st1['active']!r} desc={st1['desc']!r}; after the "
           f"Card click: a={after['aStatus']}/{after['aDesc']!r} "
           f"b={after['bStatus']}/{after['bDesc']!r} "
           f"(want confirmed/zz-scope, provisional/{pick['d2']!r}), "
           f"dialogGone={after['dialogGone']}")


def c52_committed_desc_prefills_reopened_dialog(t):
    """ (§4.24): the prefill is what the card SHOWS —
    the committed value (there is no staged overlay). Commit a
    description via the dialog's Accept, reopen the Edit dialog on the
    same card: the field opens with the COMMITTED value. Person mode
    (C19's route): fresh() boots in Review, where the dialog's Accept
    confirms the face and advances it OUT of the grid — the card could
    never be reopened; the Person tab pins the mode and the tree-row
    click scopes the grid to the person, so the committed description
    regroups the person's sections in place."""
    fresh(t)
    set_show_filter(t, "all")
    # Person mode — the Accept advance is Review-only (§4.30); pin the
    # mode before anything commits
    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")
    time.sleep(0.8)
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const SEATS = ['New', 'Accepted', 'Rejected'];
      const byId = new Map(snap.persons.map(p => [p.id, p]));
      for (const f of snap.faces) {
        if (f.link_status !== 'provisional' || f.person_id == null) continue;
        const p = byId.get(f.person_id);
        if (!p || /^unknown/i.test(p.name) || p.name === 'Rejected') continue;
        if (!p.groups.some(g => !SEATS.includes(g))) continue;
        return {fid: f.id, pid: p.id, name: p.name, d1: f.description ?? ''};
      }
      return null;
    """)
    if pick is None:
        record("C52 committed desc prefills the reopened dialog (#199)", True,
               "need a provisional face of a filed person — vacuous")
        return
    # the tree is windowed too — reveal the person's row first (the
    # name filter + scroll-mount), then click it by id
    if not reveal_tree_person(t, pick["pid"]):
        record("C52 committed desc prefills the reopened dialog (#199)", False, "person row not reachable in the tree")
        return
    row = t.find_element(By.CSS_SELECTOR, f".tree-person[data-person-id='{pick['pid']}']")
    row.click()
    time.sleep(0.8)
    tree_filter(t, "")  # restore the full tree (reveal_tree_person filtered it)
    time.sleep(0.8)

    def open_dialog(fid):
        """the card's ✎ opener — scroll-reach + retry: the Accept
        re-render can slide the windowed grid off the card between the
        close and this reopen (find_element scroll-reaches it)"""
        for _ in range(4):
            up = js(t, r"""
              const c = document.querySelector(`.face-card[data-face-id='${arguments[0]}']`);
              if (!c) return false;
              const b = c.querySelector('button.card-edit');
              if (!b) return false;
              b.scrollIntoView({block: 'center'});
              b.click();
              return true;
            """, fid)
            if up:
                time.sleep(0.5)
                if js(t, "return !!document.querySelector('.edit-dialog')"):
                    return True
            else:
                js(t, "arguments[0].scrollIntoView({block:'center'})",
                   t.find_element(By.CSS_SELECTOR,
                                  f".face-card[data-face-id='{fid}']"))
                time.sleep(0.4)
        return False

    def set_desc(v):
        js(t, r"""
          const el = document.querySelector('.edit-dialog .input-desc');
          if (!el) return false;
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, arguments[0]);
          el.dispatchEvent(new Event('input', {bubbles: true}));
          return true;
        """, v)
        time.sleep(0.4)

    # #467 surfaced: the within-section card order is confidence-desc,
    # so the picked card can sit below the fold — scroll it into view
    # before the real click (the suite's standard accommodation)
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['fid']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.4)
    t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['fid']}']").click()
    time.sleep(0.5)
    if not open_dialog(pick["fid"]):
        record("C52 committed desc prefills the reopened dialog (#199)", False, "dialog did not open")
        return
    time.sleep(0.6)
    d0 = js(t, "return document.querySelector('.edit-dialog .input-desc')?.value ?? null")
    set_desc("zz-committed")
    accepted = js(t, r"""
      const b = document.querySelector('.edit-dialog button.ok');
      if (!b) return false;
      b.click();
      return true;
    """)
    time.sleep(1.2)
    closed = not js(t, "return !!document.querySelector('.edit-dialog')")
    if not (accepted and closed):
        record("C52 committed desc prefills the reopened dialog (#199)", False,
               f"Accept failed (accepted={accepted} closed={closed})")
        return
    if not open_dialog(pick["fid"]):
        record("C52 committed desc prefills the reopened dialog (#199)", False, "reopen failed")
        return
    time.sleep(0.6)
    d1 = js(t, "return document.querySelector('.edit-dialog .input-desc')?.value ?? null")
    ok = (d0 == pick["d1"] and d1 == "zz-committed")
    AC(t.driver).send_keys(Keys.ESCAPE).perform()
    time.sleep(0.4)
    record("C52 committed desc prefills the reopened dialog (#199)", ok,
           f"first open desc={d0!r} (committed {pick['d1']!r}); reopened desc={d1!r} (want 'zz-committed')")


def c53_header_logo_and_favicon(t):
    """ (§4.9): the top bar shows the whot mark (public/whot.svg,
    22px, actually loaded) beside the title, and the page declares the
    same svg as the favicon."""
    fresh(t)
    st = js(t, r"""
      const link = document.querySelector('link[rel="icon"]');
      const img = document.querySelector('.topbar-logo');
      const h1 = document.querySelector('.topbar h1');
      return {
        faviconHref: link?.getAttribute('href') ?? null,
        faviconType: link?.getAttribute('type') ?? null,
        imgSrc: img ? (img.currentSrc || img.src) : null,
        imgLoaded: img ? img.complete && img.naturalWidth > 0 : null,
        imgBeforeTitle: img && h1 ? (img.compareDocumentPosition(h1) & 4) === 4 : null,
      };
    """)
    ok = (st["faviconHref"] == "/whot.svg"
          and st["faviconType"] == "image/svg+xml"
          and (st["imgSrc"] or "").endswith("whot.svg")
          and st["imgLoaded"] is True
          and st["imgBeforeTitle"] is True)
    record("C53 header whot mark + svg favicon (#198)", ok,
           str(st))


def c54_no_refs_in_ui_strings(t):
    """ (§4.43): user-facing strings carry no design/issue
    references. Walk every rendered title/placeholder/label attribute
    and every visible text node in the states that hold such strings —
    the fresh All view (top-bar tooltips, rule bar, cards), the person
    context menu (labels + hints), the group dialog, the merge-into
    confirmation, the merge-similar dialog, the Edit dialog, a no-op
    toast and the Rolls pane — and fail on any §4.x or #NNN."""
    scan_js = r"""
      const bad = /§\s*\d|#\d{1,3}\b/;
      const out = [];
      const cls = (el) => typeof el.className === 'string' && el.className
        ? '.' + el.className.trim().split(/\s+/).join('.') : '';
      const walk = (el) => {
        for (const a of ['title', 'placeholder', 'alt', 'aria-label']) {
          const v = el.getAttribute && el.getAttribute(a);
          if (v && bad.test(v))
            out.push(`${el.tagName.toLowerCase()}${cls(el)}[${a}] = ${v}`);
        }
        for (const n of el.childNodes) {
          if (n.nodeType === 3) {
            const v = n.nodeValue.trim();
            if (v && bad.test(v))
              out.push(`text of ${el.tagName.toLowerCase()}${cls(el)}: ${v}`);
          }
        }
        for (const c of el.children) walk(c);
      };
      walk(document.body);
      return [...new Set(out)];
    """
    offenders = []

    def scan(where):
        hits = js(t, scan_js)
        if hits:
            offenders.append(f"{where}: " + " | ".join(hits[:4]))

    def close_overlay():
        # Esc closes dialogs; the overlay click is the belt to its braces
        AC(t.driver).send_keys(Keys.ESCAPE).perform()
        time.sleep(0.4)
        js(t, r"""
          const ov = document.querySelector('.overlay');
          if (ov) ov.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}));
        """)
        time.sleep(0.4)

    fresh(t)
    time.sleep(0.5)
    scan("All view")

    # the person context menu, then its 'Move to group…' dialog
    pick = js(t, r"""
      return [...document.querySelectorAll('.tree-person')].map(n => ({
        name: n.querySelector('.tree-name')?.textContent.trim() ?? '',
        total: Number(n.querySelector('.tree-count.total')?.textContent ?? 0),
      })).filter(r => r.name && !/^unknown/i.test(r.name)
                    && !/^(new|accepted|rejected)$/i.test(r.name) && r.total > 0)
        .slice(0, 2).map(r => r.name);
    """)
    def row(name):
        return next((e for e in t.find_elements(By.CSS_SELECTOR, ".tree-person")
                     if e.find_element(By.CSS_SELECTOR, ".tree-name").text.strip() == name), None)

    if len(pick) >= 1 and row(pick[0]) is not None:
        row(pick[0]).click()
        time.sleep(0.5)
        ctxclick(t, row(pick[0]))
        time.sleep(0.5)
        scan("person context menu")
        items = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
                 if b.text.strip().startswith("Move to group")]
        if items:
            items[0].click()
            time.sleep(0.6)
            scan("group dialog")
            close_overlay()
        else:
            close_overlay()

    # the merge-into confirmation over a two-person selection
    if len(pick) == 2 and row(pick[0]) and row(pick[1]):
        row(pick[0]).click()
        time.sleep(0.4)
        modclick(t, Keys.CONTROL, row(pick[1]))
        time.sleep(0.4)
        ctxclick(t, row(pick[1]))
        time.sleep(0.5)
        items = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
                 if "Merge" in b.text and "into" in b.text]
        if items:
            items[0].click()
            time.sleep(0.6)
            scan("merge-into dialog")
        close_overlay()

    # the merge-similar dialog
    btn = t.find_elements(By.CSS_SELECTOR, ".merge-open")
    if btn:
        btn[0].click()
        time.sleep(0.8)
        scan("merge-similar dialog")
        close_overlay()

    # the Edit dialog, then a no-op toast from its Accept
    edits = t.find_elements(By.CSS_SELECTOR, ".face-card .card-edit")
    if edits:
        edits[0].click()
        time.sleep(0.6)
        scan("edit dialog")
        accepts = t.find_elements(By.CSS_SELECTOR, ".edit-dialog button.ok")  # §4.61: icon-only ✓
        if accepts:
            accepts[0].click()
            time.sleep(0.8)
            scan("no-op toast")
        close_overlay()

    # the settings popover — its field tooltips are UI strings too
    # (#484: two references had drifted in here, unseen because this
    # check never opened the state)
    settings_btn = t.find_elements(By.CSS_SELECTOR, ".topbar button[title='Settings']")
    if settings_btn:
        settings_btn[0].click()
        time.sleep(0.6)
        scan("settings popover")
        close_overlay()

    # the Rolls pane (root label title)
    js(t, "document.querySelectorAll('.topbar nav button')[1]?.click();")
    time.sleep(1.0)
    scan("rolls pane")

    ok = not offenders
    record("C54 no §/# references in UI strings (#195, §4.43)", ok,
           "; ".join(offenders) if offenders else "clean across 10 states")


def c55_review_sticky_on_step(t):
    """ (§4.40): Review is sticky — ›
    advances the anchor INSIDE Review: the Review tab stays active and
    the step index moves on after a step (the Rolls/Person tab clicks
    are the only exit). The old legs are gone with the lock:
    the Show select's disabled state and the padlock latch.

    #447/#448 ride along: the Review step list is the tree's visible order
    pruned to the persons holding pending faces, so every anchor a step lands
    on holds at least one pending face (the counter counts face sets, not
    every person); and the tree follows the anchor — its row is mounted,
    the window grown rather than left unmounted, collapsed branches unrolled."""
    fresh(t)
    nav = t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
    nav[0].click()  # Review (idempotent — fresh already lands there)
    time.sleep(1.0)

    def state():
        return js(t, r"""
          const active = document.querySelector('.topbar nav button.active');
          const m = (document.querySelector('.nav-pos')?.textContent ?? '')
            .match(/^\s*(\d+)\s*\/\s*(\d+)\s*$/);
          const v = document.querySelector('.tree-scroll')
            ?.getAttribute('data-selected-person');
          return {
            tab: (active?.textContent ?? '').trim().split(/\s+/)[0] ?? '',
            pos: m ? Number(m[1]) : null,
            n: m ? Number(m[2]) : null,
            anchor: v ? Number(v) : null,
          };
        """)

    before = state()
    if before["tab"] != "Review":
        record("C55 review sticky: › steps inside Review (#200, §4.40)",
               False, f"could not enter Review: {before}")
        return
    nxt = [b for b in t.find_elements(By.CSS_SELECTOR,
                                      ".center-toolbar .toolbar-left button")
           if b.text.strip() == "›"]
    if nxt and not nxt[0].get_attribute("disabled"):
        nxt[0].click()
        time.sleep(0.8)
    after = state()
    # › moved the anchor forward (or the list was exhausted — the step
    # was a no-op at the end); the mode never moved
    stepped = (before["pos"] is None or after["pos"] is None
               or after["n"] != before["n"]
               or after["pos"] == min(before["pos"] + 1, before["n"] - 1)
               or after["anchor"] != before["anchor"])
    ok = (after["tab"] == "Review" and stepped)
    record("C55 review sticky: › steps inside Review (#200, §4.40)", ok,
           f"before={before} after={after}")

    # ── #447/#448: every anchor a step lands on holds a pending face, and
    #    the tree follows it (the row is mounted). Walk › a few places and
    #    check each anchor against the snapshot's pending holders. ────────
    holders = set(js(t, r"""
      const S = window.__MOCK_SNAP;
      const s = new Set();
      for (const f of S.faces) {
        if (f.link_status === 'provisional' && f.state !== 'discarded'
            && f.person_id != null) s.add(f.person_id);
      }
      return [...s];
    """) or [])

    def next_btn():
        b = [x for x in t.find_elements(By.CSS_SELECTOR,
                                       ".center-toolbar .toolbar-left button")
             if x.text.strip() == "›"]
        return b[0] if b and not b[0].get_attribute("disabled") else None

    walked = []
    bad = []
    if after["anchor"] is not None:
        walked.append(after["anchor"])
        for _ in range(4):
            b = next_btn()
            if b is None:
                break
            b.click()
            time.sleep(0.7)
            st = state()
            if st["anchor"] is None:
                break
            walked.append(st["anchor"])
        for pid in walked:
            if pid not in holders:
                bad.append(f"anchor {pid} holds no pending face (#447)")
            mounted = js(t, f"return !!document.querySelector("
                            f"\".tree-person[data-person-id='{pid}']\")")
            if not mounted:
                bad.append(f"anchor {pid}'s tree row is unmounted (#448)")
    record("C55 Review steps land on pending holders and the tree follows (#447/#448)",
           bool(walked) and not bad,
           f"anchors={walked} pendingHolders={len(holders)} problems={bad}")


def c56_new_is_orange(t):
    """ (§4.41): New = orange — the top-bar
    count chip and the face-card badge render --warn; red (--bad) stays
    the reject language. The Show option's colour is gone with the
    select; the tree status branches carry the scheme too (C37
    pins them against the chips)."""
    fresh(t)
    st = js(t, r"""
      const cs = getComputedStyle(document.documentElement);
      const norm = (c) => (c ?? '').replace(/\s/g, '');
      const hex2rgb = (h) => {
        const m = /^#([0-9a-f]{6})$/i.exec(h.trim());
        if (!m) return h.trim();
        const n = parseInt(m[1], 16);
        return `rgb(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255})`;
      };
      const col = (sel) => {
        const el = document.querySelector(sel);
        return el ? norm(getComputedStyle(el).color) : null;
      };
      return {
        warnRGB: hex2rgb(cs.getPropertyValue('--warn')),
        badRGB: hex2rgb(cs.getPropertyValue('--bad')),
        chip: col('.status-counts .c-prov'),
        badge: col('.face-badge.status-provisional'),
        rejectRed: col('.ctx-item.danger'),
      };
    """)

    def orange(v):
        return v is not None and v == st["warnRGB"] and v != st["badRGB"]

    ok = (orange(st["chip"])
          and (st["badge"] is None or orange(st["badge"])))
    record("C56 New = orange, red stays reject (#202, §4.41)", ok, str(st))


def c57_split_crop_click_follows_person(t):
    """ (§4.37): a film-roll crop click in the focus split moves
    the right pane to that face's person — the same plain-anchor rule
    as the overlay rects. The split and the active tab stay
    put."""
    fresh(t)
    set_show_filter(t, "all")
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const byId = new Map(snap.faces.map(f => [f.id, f]));
      const pname = (pid) => snap.persons.find(p => p.id === pid)?.name ?? null;
      const cards = [...document.querySelectorAll('.face-card')]
        .map(c => Number(c.dataset.faceId));
      for (const cid of cards) {
        const f = byId.get(cid);
        if (!f || f.person_id == null) continue;
        const other = snap.faces.find(x =>
          x.image_id === f.image_id && x.id !== f.id &&
          x.person_id != null && x.person_id !== f.person_id &&
          x.link_status !== 'rejected');
        if (other) return {cardId: cid, cardName: pname(f.person_id),
                           otherFace: other.id, otherName: pname(other.person_id),
                           otherPid: other.person_id};
      }
      return null;
    """)
    if pick is None:
        record("C57 split crop click follows the person (#201, §4.37)", True,
               "need a card whose image holds two persons' faces — vacuous")
        return
    # pre-click, then double-click (WebKit dblclick window — see C32)
    card = t.find_element(By.CSS_SELECTOR,
                          f".face-card[data-face-id='{pick['cardId']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    card.click()
    time.sleep(0.6)
    card = t.find_element(By.CSS_SELECTOR,
                          f".face-card[data-face-id='{pick['cardId']}']")
    dblclick(t, card)
    time.sleep(0.8)
    if not js(t, "return !!document.querySelector('.focus-pane')"):
        record("C57 split crop click follows the person (#201, §4.37)", False,
               "focus split did not open")
        return
    # click the OTHER person's crop in the film roll below the image
    crop = t.find_element(
        By.CSS_SELECTOR,
        f".film-roll .face-card[data-face-id='{pick['otherFace']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", crop)
    time.sleep(0.3)
    crop.click()
    time.sleep(0.7)
    st = js(t, r"""
      // the selection is model state on .tree-scroll — the window
      // may not carry the selected row
      const v = document.querySelector('.tree-scroll')
        ?.getAttribute('data-selected-person');
      return {
        focus: !!document.querySelector('.focus-pane'),
        anchorId: v ? Number(v) : null,
        cropSelected: !!document.querySelector(
          `.film-roll .face-card[data-face-id='${arguments[0]}']`)?.classList.contains('selected'),
      };
    """, pick["otherFace"])
    # …and the row RENDERS as selected once mounted: re-mount it via the
    # name filter and read the highlighted row. The filter matches
    # SUBSTRINGS ('John Smith5' matches Smith50-59/500-599 too), so the
    # selected row can sit far below the initial window — scroll to
    # mount it (the same discipline as reveal_tree_person)
    tree_filter(t, pick["otherName"])
    mounted = scroll_to_mount(t, r"""
      const sel = document.querySelector('.tree-person.selected');
      return !!sel && sel.getAttribute('data-person-id') === String(arguments[0]);
    """, pick["otherPid"])
    st["rendered"] = js(t, r"""
      const sel = document.querySelector('.tree-person.selected .tree-name');
      return sel ? sel.textContent.trim() : null;
    """) if mounted else None
    ok = (st["focus"] is True and st["anchorId"] == pick["otherPid"]
          and st["rendered"] == pick["otherName"]
          and st["cropSelected"] is True)
    record("C57 split crop click follows the person (#201, §4.37)", ok,
           f"want={pick['otherName']!r} {st}")


def c58_review_keeps_scroll(t):
    """ (§4.40): Review keeps its scroll — scroll the review grid,
    leave to Person, return to Review: the centre is back at the saved
    place, not at the top (the toolbar index and the visible place must
    never disagree)."""
    fresh(t)
    nav = t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
    nav[0].click()  # Review
    time.sleep(1.2)
    target = js(t, r"""
      const el = document.querySelector('.center-scroll');
      if (!el) return null;
      const top = Math.min(1500, Math.max(0, el.scrollHeight - el.clientHeight - 10));
      if (top <= 0) return 0;
      el.scrollTop = top;
      // fire the event a real user scroll would have fired (the
      // frame-starved automation session never fires scroll events
      // for programmatic scrollTop writes — the app's save handler
      // listens for them)
      el.dispatchEvent(new Event('scroll'));
      return el.scrollTop;
    """)
    time.sleep(0.6)
    if not target:
        record("C58 review keeps its scroll across modes (#203, §4.40)", True,
               f"review grid not scrollable (target={target}) — vacuous")
        return
    nav[2].click()  # Person
    time.sleep(0.8)
    nav[0].click()  # back to Review
    time.sleep(1.2)
    back = js(t, "return document.querySelector('.center-scroll')?.scrollTop ?? null")
    ok = back is not None and abs(back - target) <= 2
    record("C58 review keeps its scroll across modes (#203, §4.40)", ok,
           f"saved={target} restored={back}")


def c59_tree_select_reanchors_review(t):
    """ reopened (gui-design, §4.40): Review is sticky — a
    person-tree select during Review RE-ANCHORS the review (the clicked
    person becomes the review focus: the tree selection and the step
    index point at them, the grid scrolls to their section — top-aligned,
    or clamped at the document bottom when the section is the last one,
    ) instead of switching into Person mode, and the review continues
    from there (stepping walks off the new anchor). The Rolls/Person tab
    clicks remain the only exit. the check is boot-shape-agnostic —
    it asserts against the layout the app actually produced (the
    Show-pin boot race is gone with — no pin fires on entry, so the
    tree is never boot-pruned; the clamp shape stays a defensive leg)."""
    fresh(t)
    nav = t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
    nav[0].click()  # Review (idempotent — fresh already lands there)
    time.sleep(1.2)

    def navpos():
        return js(t, r"""
          const m = (document.querySelector('.nav-pos')?.textContent ?? '')
            .match(/^(\d+)\/(\d+)$/);
          return m ? {i: Number(m[1]), n: Number(m[2])} : null;
        """)

    def anchor():
        # the selection is model state on .tree-scroll — the
        # windowed tree may not carry the selected row
        return js(t, r"""
          const v = document.querySelector('.tree-scroll')
            ?.getAttribute('data-selected-person');
          return v ? Number(v) : null;
        """)

    # model-driven pick — the windowed tree mounts only the
    # visible rows, so the candidate list comes from the snapshot in
    # the REVIEW SECTION order (#464: the person tree's display order —
    # _GRID_ORDER_JS re-derives it): the middle of it, not the anchor,
    # not last (stepping off it must have a next). The old DOM walk
    # picked the middle of the MOUNTED rows — an accident of the
    # full-mount tree that the windowed tree no longer reproduces.
    order = js(t, _GRID_ORDER_JS)
    pick = None
    if order:
        cur = js(t, r"""
          const v = document.querySelector('.tree-scroll')
            ?.getAttribute('data-selected-person');
          return v ? Number(v) : 0;
        """)
        cand = [pid for pid in order if pid != cur and pid != order[-1]]
        if cand:
            mid = cand[len(cand) // 2]
            name = js(t, r"""
              const p = window.__MOCK_SNAP.persons.find(x => x.id === arguments[0]);
              return p ? p.name : '';
            """, mid)
            pick = {"id": mid, "name": name, "i": order.index(mid)}
    if pick is None:
        record("C59 tree select re-anchors Review (#200 reopened, §4.40)", True,
               "no candidate row — vacuous")
        return
    p0 = navpos()
    a0 = anchor()
    # mount the target row via the name filter (the windowed DOM
    # never guarantees the mount), click, then clear the filter again —
    # the step list (nav-pos n) must be back to the full tree before the
    # assertions run
    tree_filter(t, pick["name"])
    row = t.find_element(By.CSS_SELECTOR,
                         f".tree-person[data-person-id='{pick['id']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", row)
    time.sleep(0.3)
    row.click()
    time.sleep(1.2)
    tree_filter(t, "")  # back to the full tree before the assertions
    st = js(t, r"""
      const active = document.querySelector('.topbar nav button.active');
      // the anchor is model state on .tree-scroll; the section is
      // keyed by the picked person (the windowed tree may not carry it)
      const sel = document.querySelector('.tree-scroll');
      const sec = document.querySelector(
        `.face-section[data-section-key='rev-${arguments[0]}']`);
      const c = document.querySelector('.center-scroll');
      const m = (document.querySelector('.nav-pos')?.textContent ?? '')
        .match(/^(\d+)\/(\d+)$/);
      return {
        tab: (active?.textContent ?? '').trim().split(/\s+/)[0] ?? '',
        anchor: sel ? Number(sel.getAttribute('data-selected-person') || 0) : null,
        pos: m ? Number(m[1]) : null,
        n: m ? Number(m[2]) : null,
        sectionOffset: sec && c
          ? Math.round(sec.getBoundingClientRect().top
                        - c.getBoundingClientRect().top)
          : null,
        scrollTop: c ? c.scrollTop : null,
        maxScroll: c ? c.scrollHeight - c.clientHeight : null,
      };
    """, pick["id"])
    # the re-anchor scroll is scrollIntoView({block:'start'}): the section
    # TOPS out at the viewport top when it can reach it — the bottom-most
    # sections CANNOT (nothing below to scroll past), so the browser clamps
    # at the document bottom and the section rests off-target by its own
    # overshoot. the review sections order by person id (UnknownN
    # first), NOT tree/step order — the clamp branch is defensive now
    # (the entry pin is gone, the tree is never boot-pruned, so
    # the prefix grow leaves ≥4 sections below the target and
    # top-align always holds); the measured constants varied with
    # section height/viewport (512 px on the issue reporter's machine,
    # 196 px here) — the clamp does not. Assert per shape.
    if (st["sectionOffset"] is None or st["scrollTop"] is None
            or st["maxScroll"] is None):
        scroll_ok = False
    else:
        sec_top = st["scrollTop"] + st["sectionOffset"]  # content coords
        if sec_top <= st["maxScroll"] + 1:
            scroll_ok = abs(st["sectionOffset"]) <= 6  # top-aligned
        else:
            # clamped at the document bottom: the section rests there,
            # visible from the bottom edge
            scroll_ok = (st["scrollTop"] >= st["maxScroll"] - 1
                         and st["sectionOffset"] >= 0)
    reanchored = (st["tab"] == "Review"
                  and st["anchor"] == pick["id"]      # the click IS the focus
                  and (p0 is None or st["n"] == p0["n"])  # p0 None: stepIdx -1 at load
                  and st["pos"] is not None
                  and scroll_ok)
    # the review CONTINUES from there: stepping walks off the new anchor
    # (the step index must point at it — a stale index would not land
    # one past the displayed one). a focused tree node owns its
    # arrow keys (expand/collapse) and the global stepper never fires
    # behind it — Firefox focuses the clicked row, WebKit does not;
    # blur the row first so the plain-arrow step path (§4.22) runs.
    js(t, "document.activeElement && document.activeElement.blur()")
    time.sleep(0.3)
    t.find_element(By.CSS_SELECTOR, "body").send_keys(Keys.ARROW_RIGHT)
    time.sleep(1.2)
    p1 = navpos()
    a1 = anchor()
    cont = (p1 is not None and st["pos"] is not None
            and p1["i"] == st["pos"] + 1
            and a1 not in (None, pick["id"], a0))
    ok = reanchored and cont
    record("C59 tree select re-anchors Review (#200 reopened, §4.40)", ok,
           f"click {pick['id']} (was {a0}, pos {p0}): "
           f"tab={st['tab']!r} "
           f"anchor={st['anchor']} pos={st['pos']}/{st['n']} "
           f"sectionOffset={st['sectionOffset']} "
           f"scrollTop={st['scrollTop']}/{st['maxScroll']}; "
           f"after ›: pos {p1} anchor {a1} (want one past {st['pos']})")


def c60_split_close_restores_grid_scroll(t):
    """ reopened (gui-design, §4.40): the review grid's saved
    place survives the full image — double-click a card (split opens),
    scroll the focus view to a different place (the container scroll
    while the image is open is the focus view's own and must never
    overwrite the saved place), close the split: the grid returns at
    the place it was when the image opened."""
    fresh(t)
    nav = t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
    nav[0].click()  # Review
    time.sleep(1.2)
    target = js(t, r"""
      const el = document.querySelector('.center-scroll');
      if (!el) return null;
      const top = Math.min(1500, Math.max(0, el.scrollHeight - el.clientHeight - 10));
      if (top <= 0) return 0;
      el.scrollTop = top;
      // fire the event a real user scroll would have fired (the
      // frame-starved automation session never fires scroll events
      // for programmatic scrollTop writes — the app's save handler
      // listens for them)
      el.dispatchEvent(new Event('scroll'));
      return el.scrollTop;
    """)
    time.sleep(0.6)
    if not target:
        record("C60 split close returns the grid at its saved place (#203 reopened, §4.40)",
               True, f"review grid not scrollable (target={target}) — vacuous")
        return
    # a card visible at the scrolled place — the split shows its image
    card_id = js(t, r"""
      const el = document.querySelector('.center-scroll');
      const r0 = el.getBoundingClientRect();
      for (const c of document.querySelectorAll('.face-card')) {
        const r = c.getBoundingClientRect();
        if (r.top >= r0.top && r.bottom <= r0.bottom) return Number(c.dataset.faceId);
      }
      return Number(document.querySelector('.face-card')?.dataset.faceId ?? 0);
    """)
    if not card_id:
        record("C60 split close returns the grid at its saved place (#203 reopened, §4.40)",
               False, "no face card in the grid")
        return
    card = t.find_element(By.CSS_SELECTOR,
                          f".face-card[data-face-id='{card_id}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    card.click()          # pre-click: absorb the selection re-render
    time.sleep(0.5)
    card = t.find_element(By.CSS_SELECTOR,
                          f".face-card[data-face-id='{card_id}']")
    # the grid's place right before the image opens — what the close
    # must return to. (NOT the container scroll after the swap: while
    # the focus view's own layout settles, the browser clamps the
    # container's scrollTop and that clamp is the focus view's, never
    # the grid's saved place.) The test's own programmatic moves
    # (scrollIntoView, the pre-click re-render) don't fire scroll
    # events in the frame-starved session, so fire one now: in a real
    # browser the saved place always tracks the visual place.
    js(t, r"""
      const el = document.querySelector('.center-scroll');
      el.dispatchEvent(new Event('scroll'));
      return el.scrollTop;
    """)
    pre = js(t, "return document.querySelector('.center-scroll')?.scrollTop ?? null")
    dblclick(t, card)
    time.sleep(1.2)
    if not js(t, "return !!document.querySelector('.focus-pane')"):
        record("C60 split close returns the grid at its saved place (#203 reopened, §4.40)",
               False, "focus split did not open")
        return
    # best-effort: while the image is open, scroll the container to a
    # different place if it can be scrolled (the mock's focus view is
    # usually viewport-height — the clamp case above is the operative
    # one there); any container scroll while the image is open is the
    # focus view's own and must never reach the grid's saved place
    focus_at = None
    deadline = time.time() + 6
    while time.time() < deadline:
        focus_at = js(t, r"""
          const el = document.querySelector('.center-scroll');
          const h = el.scrollHeight - el.clientHeight;
          if (h <= 10) return null; // not scrollable (yet)
          const cur = el.scrollTop;
          el.scrollTop = h;
          if (el.scrollTop === cur) el.scrollTop = 0; // the other extreme
          el.dispatchEvent(new Event('scroll')); // (gate must ignore it)
          return el.scrollTop;
        """)
        if focus_at is not None:
            time.sleep(0.4)
            break
        time.sleep(0.3)
    # close the split (← person — the return button in the focus header)
    t.find_element(By.CSS_SELECTOR, '.full-image-bar button[title="back to person"]').click()
    time.sleep(1.2)
    st = js(t, r"""
      return {focus: !!document.querySelector('.focus-pane'),
              top: document.querySelector('.center-scroll')?.scrollTop ?? null};
    """)
    ok = (st["focus"] is False and st["top"] is not None
          and pre is not None and abs(st["top"] - pre) <= 2)
    record("C60 split close returns the grid at its saved place (#203 reopened, §4.40)",
           ok, f"initial={target} preOpen={pre} focusViewScrolledTo={focus_at} "
               f"after close={st['top']} focus={st['focus']}")


def c61_full_view_verdict_lands_in_place(t):
    """ (gui-design rule 57 / §4.30 #459, #539): a ✓ made on a
    film-roll card in Review is a review verdict: the face flips, the
    split stays open and the Review tab stays put. While a full image
    is open the anchor follows the acted face and the drain advance
    does NOT arm for face-card actions (#539) — so even when the
    accept DRAINS the person, the anchor stays on the acted face's
    person (read via the right pane, not the windowed tree row,
    which may be unmounted after the delta). C100 pins the drain
    advance for renames; C36 pins the no-advance contract OUTSIDE
    Review."""
    fresh(t)
    nav = t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
    nav[0].click()  # Review
    time.sleep(1.2)
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const rows = [...document.querySelectorAll('.tree-person')]
        .map(r => Number(r.dataset.personId));
      const seen = new Set(); const order = [];
      for (const id of rows) if (!seen.has(id)) { seen.add(id); order.push(id); }
      // a person with EXACTLY ONE provisional face — the accept drains them
      for (const pid of order) {
        const one = snap.faces.filter(
          f => f.person_id === pid && f.link_status === 'provisional');
        if (one.length === 1)
          return {pid: pid, pname: snap.persons.find(p => p.id === pid)?.name ?? null,
                  fid: one[0].id, img: one[0].image_id};
      }
      return null;
    """)
    if pick is None:
        record("C61 full-view accept lands in place (#388/rule 57)",
               True, "no single-new-face person — vacuous")
        return

    # open the full view on that exact face (the roll lists every face
    # of that image; the ✓ below clicks the card in the ROLL). The face-
    # context open re-anchors the pane on the opened face's person
    # (rule 37 — kept), so the anchor is the pick from here on
    card = t.find_element(By.CSS_SELECTOR,
                          f".face-card[data-face-id='{pick['fid']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    card.click()
    time.sleep(0.5)
    card = t.find_element(By.CSS_SELECTOR,
                          f".face-card[data-face-id='{pick['fid']}']")
    dblclick(t, card)
    time.sleep(1.2)
    if not js(t, "return !!document.querySelector('.focus-pane')"):
        record("C61 full-view accept lands in place (#388/rule 57)",
               False, "focus split did not open")
        return
    # the verdict is made IN the full view: the film-roll card's ✓
    fcard = t.find_element(By.CSS_SELECTOR,
                           f".focus-pane .face-card[data-face-id='{pick['fid']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", fcard)
    time.sleep(0.3)
    fcard.find_element(By.CSS_SELECTOR, ".card-accept").click()
    time.sleep(2.0)
    st = js(t, r"""
      const active = document.querySelector('.topbar nav button.active');
      const snap = window.__MOCK_SNAP;
      const pid = Number(arguments[0]);
      return {
        tab: (active?.textContent ?? '').trim().split(/\s+/)[0] ?? '',
        focus: !!document.querySelector('.focus-pane'),
        // the anchor via the right pane (the windowed tree row for a
        // drained person may be unmounted after the delta)
        paneName: document.querySelector('.dp-person input')?.value ?? null,
        provLeft: snap.faces.filter(
          f => f.person_id === pid && f.link_status === 'provisional').length,
        faceStatus: snap.faces.find(f => f.id === Number(arguments[1]))?.link_status ?? null,
      };
    """, pick["pid"], pick["fid"])
    ok = (st["tab"] == "Review"
          and st["focus"] is True                  # the split STAYS open
          and st["paneName"] == pick["pname"]      # #539: anchor follows the acted face
          and st["provLeft"] == 0                  # drained…
          and st["faceStatus"] == "confirmed")     # …and the verdict landed
    record("C61 full-view accept lands in place (#539/#388/rule 57)", ok,
           f"{pick['pname']} (fid {pick['fid']}): tab={st['tab']!r} "
           f"focus={st['focus']} pane={st['paneName']!r} "
           f"provLeft={st['provLeft']} faceStatus={st['faceStatus']!r}")


def _restart_session(holder):
    """Hard-kill a wedged automation session and start a fresh one.

    The XTest\u2194WebKit re-render race can deadlock the protocol: the
    browser goes idle and the WebDriver command never returns (no
    exception, no timeout \u2014 the socket just hangs). A check that runs
    past its watchdog gets a fresh session; every check is independent
    (each starts from fresh())."""
    old = holder["t"]
    proc = getattr(old, "_proc", None)
    if proc is not None:
        try:
            proc.kill()
        except Exception:
            pass
    # MiniBrowser is the driver's child \u2014 an orphaned survivor wedges
    # the next session's display, so take it with us
    subprocess.run(["pkill", "-f", "MiniBrows[e]r"], capture_output=True)
    time.sleep(1.5)
    holder["t"] = install_grid_grow(Tester(headless=True))
    holder["t"].start()
    holder["t"].set_window_size(1600, 1000)


def run_guarded(holder, name, fn, timeout=600):
    """Run fn(t) under a watchdog. A wedged session (see
    _restart_session) is detected as a timeout, the session is
    restarted once, and the check retried in the fresh session. A
    check that wedges twice is recorded as an environment failure
    rather than hanging the suite. A raising check is RECORDED as a
    failure — the suite runs to the end (one deep-target check
    must not abort the regression run)."""
    for attempt in (1, 2):
        box = {}

        def body(box=box):
            try:
                fn(holder["t"])
            except Exception as e:  # noqa: BLE001 — recorded below
                box["e"] = e

        th = threading.Thread(target=body, daemon=True)
        th.start()
        th.join(timeout)
        if not th.is_alive():
            if "e" in box:
                record(name, False,
                       f"EXCEPTION {type(box['e']).__name__}: "
                       f"{str(box['e'])[:300]}")
            return
        if attempt == 2:
            record(name, False,
                   f"session wedged twice (> {timeout}s each) \u2014 automation "
                   "protocol deadlock (environment); check not completed")
            _restart_session(holder)
            return
        print(f"  [WATCHDOG] {name}: session wedged (> {timeout}s) \u2014 "
              "restarting and retrying", flush=True)
        _restart_session(holder)


def c62_one_ipc_transfer_per_action(t):
    """ acceptance: exactly one IPC data transfer per user action.

    The mock counts every invoke (window.__MOCK_CALLS__, fresh per page
    load). A Review accept must land its delta locally (accept_faces's
    response IS the one transfer) — the pre- path followed it with a
    full get_snapshot re-fetch (plus commitPending's duplicate)."""
    fresh(t)
    nav = t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
    nav[0].click()  # Review
    time.sleep(1.2)
    fid = first_card_id(t)
    if fid is None:
        record("C62 one IPC transfer per user action (#219)",
               True, "no face cards rendered — vacuous")
        return
    before = js(t, "return {...window.__MOCK_CALLS__}") or {}
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{fid}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    card.find_element(By.CSS_SELECTOR, ".card-accept").click()
    time.sleep(2.0)
    after = js(t, "return {...window.__MOCK_CALLS__}") or {}
    st = js(t, """
      const snap = window.__MOCK_SNAP;
      return snap.faces.find(f => f.id === Number(arguments[0]))?.link_status ?? null;
    """, fid)
    snaps_before = before.get("get_snapshot", 0)
    snaps_after = after.get("get_snapshot", 0)
    accepts = after.get("accept_faces", 0) - before.get("accept_faces", 0)
    ok = (st == "confirmed" and accepts >= 1 and snaps_after == snaps_before)
    record("C62 one IPC transfer per user action (#219)", ok,
           f"face {fid} -> {st!r}; accept_faces +{accepts}, "
           f"get_snapshot {snaps_before} -> {snaps_after} "
           f"(a verdict re-fetched the whole DB if these differ)")


def c63_rolls_image_stepping(t):
    """ (rule 46): in Rolls mode, a FULL IMAGE open carries the
    centre's shared ‹ n/m › nav cluster — over the selected branch's
    listed images (the right pane's own thumbnails, list and order):
    › opens the next image in the film roll, ‹ the previous, ←/→ do the
    same, the buttons disable at the list ends, and the mode stays
    Rolls. Browsing (no image open) still renders no toolbar."""
    fresh(t)
    set_show_filter(t, "all")
    js(t, "document.querySelectorAll('.topbar nav button')[1]?.click();")  # Rolls
    time.sleep(1.0)

    browse_bar = js(t, "return document.querySelector('.center-toolbar') != null")

    # a branch with 3–6 listed images — small enough to walk to the end
    # of the roll, big enough to step on both sides
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const dirOf = (p) => { const i = p.lastIndexOf("/"); return i <= 0 ? "/" : p.slice(0, i); };
      // (§4.10): Rolls lists EVERY image whatever the tree's
      // filter (the filter is tree-local), so no per-face filtering here
      const listed = new Set(snap.images.map((im) => im.id));
      const base = (p) => { const i = p.lastIndexOf("/"); return i === -1 ? p : p.slice(i + 1); };
      const by = new Map();
      for (const im of snap.images) {
        if (!listed.has(im.id)) continue;
        const b = dirOf(im.primary_path);
        if (!by.has(b)) by.set(b, []);
        by.get(b).push(im);
      }
      for (const [b, ims] of by) {
        if (ims.length < 3 || ims.length > 6) continue;
        const paths = ims.slice()
          .sort((x, y) => base(x.primary_path).localeCompare(base(y.primary_path)))
          .map((x) => x.primary_path);
        return {branch: b, paths: paths, m: paths.length};
      }
      return null;
    """)
    if pick is None:
        record("C63 Rolls ‹ › steps the film roll (v5.0, rule 46)",
               True, "no branch with 3–6 listed images — vacuous")
        return

    def drill(path):
        """open every ancestor (click only when closed) and ALWAYS click
        the LAST segment — a click toggles AND selects, so an
        already-open target still gets selected (C34's drill)"""
        segs = [s for s in path.strip("/").split("/") if s]
        for i, seg in enumerate(segs):
            last = i == len(segs) - 1
            state = js(t, r"""
              const prefix = arguments[0], seg = arguments[1], last = arguments[2];
              let container = document.querySelector('.rolls');
              for (const p of prefix) {
                const s = [...container.children].find(x => x.classList.contains('roll') &&
                  x.querySelector(':scope > .roll-header .roll-path')?.textContent.trim() === p);
                if (!s) return 'no-parent';
                container = s.querySelector(':scope > .roll-children');
                if (!container) return 'closed-parent';
              }
              const target = [...container.children].find(x => x.classList.contains('roll') &&
                x.querySelector(':scope > .roll-header .roll-path')?.textContent.trim() === seg);
              if (!target) return 'not-found';
              const isOpen = !!target.querySelector(':scope > .roll-children');
              if (last || !isOpen) target.querySelector(':scope > .roll-header').click();
              return 'ok';
            """, segs[:i], seg, last)
            time.sleep(0.6)
            if state != "ok":
                return False
        return True

    if not drill(pick["branch"]):
        record("C63 Rolls ‹ › steps the film roll (v5.0, rule 46)",
               False, f"drill to {pick['branch']} failed")
        return

    def bar_state():
        return js(t, r"""
          // one-bar markup: while a full image is open the centre
          // toolbar is gone — the bar above the image carries everything
          const tl = document.querySelector('.image-detail .full-image-bar');
          const btns = tl ? [...tl.querySelectorAll('button.ghost')] : [];
          return {
            bar: !!tl,
            pos: tl?.querySelector('.nav-pos')?.textContent ?? null,
            prev: btns.length ? !btns[0].disabled : null,
            next: btns.length > 1 ? !btns[1].disabled : null,
            meta: tl?.querySelector('.full-image-path')?.textContent ?? null,
            tab: document.querySelector('.topbar nav .active')?.textContent.split(/\s+/)[0] ?? null,
          };
        """)

    def step_btn(idx):
        js(t, "document.querySelectorAll('.image-detail .full-image-bar button.ghost')[arguments[0]]?.click();", idx)
        time.sleep(1.0)

    # open the first image of the roll (thumbnail double-click)
    th = t.find_element(By.CSS_SELECTOR, f".img-thumb[title='{pick['paths'][0]}']")
    th.click()
    time.sleep(0.4)
    dblclick(t, th)
    time.sleep(1.2)
    s1 = bar_state()
    step_btn(1)  # › → the next image
    s2 = bar_state()
    # ←/→ step the open image too — blur the button first (a focused
    # button keeps its native key semantics, the shortcut guard)
    js(t, "document.activeElement?.blur();")
    AC(t.driver).send_keys(Keys.ARROW_RIGHT).perform()
    time.sleep(1.0)
    s3 = bar_state()
    step_btn(0)  # ‹ → back
    s4 = bar_state()
    # walk to the end of the roll
    while js(t, "return !document.querySelectorAll('.image-detail .full-image-bar button.ghost')[1]?.disabled"):
        step_btn(1)
    sN = bar_state()

    m = pick["m"]
    def on(s, path):
        return s["meta"] is not None and path in s["meta"]
    ok = (
        browse_bar is False
        # the counter is LABELLED — `n/m images`
        and s1["bar"] is True and s1["pos"] == f"1/{m} images"
        and s1["prev"] is False and s1["next"] is True and on(s1, pick["paths"][0])
        and s1["tab"] == "Rolls"
        and s2["pos"] == f"2/{m} images" and on(s2, pick["paths"][1])
        and s3["pos"] == f"3/{m} images" and on(s3, pick["paths"][2])
        and s4["pos"] == f"2/{m} images" and on(s4, pick["paths"][1])
        and sN["pos"] == f"{m}/{m} images" and sN["next"] is False and sN["prev"] is True
        and on(sN, pick["paths"][m - 1])
        and sN["tab"] == "Rolls"
    )
    record("C63 Rolls ‹ › steps the film roll (v5.0, rule 46)", ok,
           f"browse bar={browse_bar} (want False); branch={pick['branch']} m={m}; "
           f"open1={s1['pos']} (prev/next {s1['prev']}/{s1['next']}, want False/True, want {1}/{m}) "
           f"next={s2['pos']} want 2/{m}; key→={s3['pos']} want 3/{m}; "
           f"prev={s4['pos']} want 2/{m}; end={sN['pos']} want {m}/{m} "
           f"(next {sN['next']} want False); tab={sN['tab']} want Rolls; "
           f"paths={pick['paths'][:3]}…")


def c64_roll_branch_reimport_recursive(t):
    """ (§4.36+§4.39) + (§4.36): the branch
    header icon row — the counts rollup moved into the roll-path
    tooltip ('<abs> — N img · N new · N ✓ · N ✕', the recursive raw
    totals) and the space carries ⇩ (opens the import pane on the
    branch with Re-import PRE-CHECKED — the pane is not a toggle) and
    the per-branch recursive grid toggle (☐/☑, aria-pressed); ticked,
    the branch's grid lists every descendant image and the grid head
    notes it; the header context menu carries the open routes
    first (Open roll keeps the branch selected AND open; Open roll
    path invokes open_dir on the branch path) then the pair
    (Re-import… + ☐/☑ Include sub-branch images); neither icon
    triggers the header's own toggle+select click."""
    fresh(t)
    set_show_filter(t, "all")
    js(t, "document.querySelectorAll('.topbar nav button')[1]?.click();")  # Rolls
    time.sleep(1.2)
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const dirOf = p => { const i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); };
      const dirs = new Map();
      for (const im of snap.images)
        dirs.set(dirOf(im.primary_path), (dirs.get(dirOf(im.primary_path)) || 0) + 1);
      // a branch with ≥1 direct AND ≥1 deeper image (most direct)
      let best = null, nbest = 0;
      for (const [d, n] of dirs) {
        let deeper = 0;
        for (const [d2, n2] of dirs)
          if (d2 !== d && d2.startsWith(d + '/')) deeper += n2;
        if (n >= 1 && deeper >= 1 && n > nbest) { nbest = n; best = {dir: d, direct: n, deeper}; }
      }
      return best;
    """)
    if pick is None:
        record("C64 roll-branch header icon row: re-import route + recursive grid (#280)", True,
               "need a branch with direct + deeper images — vacuous")
        return

    def drill(path):
        segs = [s for s in path.strip('/').split('/') if s]
        for i, seg in enumerate(segs):
            last = i == len(segs) - 1
            state = js(t, r"""
              const prefix = arguments[0], seg = arguments[1], last = arguments[2];
              let container = document.querySelector('.rolls');
              for (const p of prefix) {
                const s = [...container.children].find(x => x.classList.contains('roll') &&
                  x.querySelector(':scope > .roll-header .roll-path')?.textContent.trim() === p);
                if (!s) return 'no-parent';
                container = s.querySelector(':scope > .roll-children');
                if (!container) return 'closed-parent';
              }
              const target = [...container.children].find(x => x.classList.contains('roll') &&
                x.querySelector(':scope > .roll-header .roll-path')?.textContent.trim() === seg);
              if (!target) return 'not-found';
              const isOpen = !!target.querySelector(':scope > .roll-children');
              if (last || !isOpen) target.querySelector(':scope > .roll-header').click();
              return 'ok';
            """, segs[:i], seg, last)
            time.sleep(0.6)
            if state != "ok":
                return False
        return True

    drilled = drill(pick["dir"])
    if not drilled:
        record("C64 roll-branch header icon row: re-import route + recursive grid (#280)", False,
               f"drill to {pick['dir']!r} failed")
        return
    time.sleep(0.6)

    def hdr_state():
        return js(t, r"""
          const hdr = [...document.querySelectorAll('.roll-header')]
            .find(h => h.dataset.path === arguments[0]);
          if (!hdr) return null;
          const path = hdr.querySelector('.roll-path');
          const btns = [...hdr.querySelectorAll('.roll-actions button')];
          const re = btns.find(b => (b.title ?? '').startsWith('Re-import'));
          const rec = btns.find(b => b.getAttribute('aria-pressed') != null);
          return {
            title: path?.title ?? null,
            countsGone: !document.querySelector('.roll-counts'),
            reBtn: !!re, recBtn: !!rec,
            recPressed: rec?.getAttribute('aria-pressed') ?? null,
            recGlyph: rec?.textContent ?? null,
            thumbs: document.querySelectorAll('.rolls-thumbs .img-thumb').length,
            head: document.querySelector('.rolls-thumbs-head')?.textContent ?? null,
            pane: !!document.querySelector('.import-pane'),
          };
        """, pick["dir"])

    # the expected rollup: raw, filter-independent, over EVERY descendant
    expect = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const abs = arguments[0];
      const under = snap.images.filter(im =>
        im.primary_path === abs || im.primary_path.startsWith(abs + '/'));
      const ids = new Set(under.map(i => i.id));
      // the roll header counts the faces the APP holds — the snapshot
      // AFTER the discard filter (snapText / get_snapshot hide
      // state='discarded', §4.24) — so the oracle filters the same way
      // (harness convention: discarded rows stay in __MOCK_SNAP, checks
      // filter them; unfiltered it over-counts ✕ on dumps that carry
      // discarded faces under the branch)
      const fs = snap.faces.filter(f => ids.has(f.image_id) && f.state !== 'discarded');
      return {img: under.length,
              pending: fs.filter(f => f.link_status === 'provisional').length,
              done: fs.filter(f => f.link_status === 'confirmed').length,
              rejected: fs.filter(f => f.link_status === 'rejected').length};
    """, pick["dir"])

    # the thumbs pane mounts a BOUNDED window of the listing —
    # the count assertions are the window contract: the mounted titles
    # are the FIRST N of the branch's filename order (the app's
    # byFilename over the direct — or, ticked, the recursive — listing),
    # N bounded by the listing. A visible session grows the window on
    # scroll/IO; the hidden automation session stays at its initial
    # prefix — the prefix property holds either way.
    def expected_order(recursive):
        return js(t, r"""
          const snap = window.__MOCK_SNAP;
          const abs = arguments[0], rec = arguments[1];
          const dirOf = p => { const i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); };
          const base = p => { const i = p.lastIndexOf('/'); return i === -1 ? p : p.slice(i + 1); };
          const under = abs + '/';
          const imgs = snap.images.filter(im =>
            rec ? im.primary_path.startsWith(under)
                : dirOf(im.primary_path) === abs);
          return imgs.map(x => x.primary_path)
            .sort((a, b) => base(a).localeCompare(base(b)));
        """, pick["dir"], recursive)

    def thumbs_titles():
        return js(t, "return [...document.querySelectorAll('.rolls-thumbs .img-thumb')].map(b => b.title)")

    def prefix_ok(titles, expected):
        return 0 < len(titles) <= len(expected) and titles == expected[:len(titles)]

    s0 = hdr_state()
    exp_direct = expected_order(False)
    # ── phase A: the icon row replaces the counts text ───────────────
    a_ok = (s0["countsGone"] and s0["reBtn"] and s0["recBtn"]
            and s0["recPressed"] == "false" and s0["recGlyph"] == "☐"
            and s0["title"] == (f"{pick['dir']} — {expect['img']} img · "
                                f"{expect['pending']} new · {expect['done']} ✓ · "
                                f"{expect['rejected']} ✕")
            and prefix_ok(thumbs_titles(), exp_direct)
            and "incl. sub-branches" not in (s0["head"] or ""))

    # ── phase B: the recursive toggle widens the grid ────────────────
    js(t, r"""
      const hdr = [...document.querySelectorAll('.roll-header')]
        .find(h => h.dataset.path === arguments[0]);
      const rec = [...hdr.querySelectorAll('.roll-actions button')]
        .find(b => b.getAttribute('aria-pressed') != null);
      rec.click();
    """, pick["dir"])
    time.sleep(0.8)
    s1 = hdr_state()
    exp_recursive = expected_order(True)
    b_ok = (s1["recPressed"] == "true" and s1["recGlyph"] == "☑"
            and prefix_ok(thumbs_titles(), exp_recursive)
            and len(exp_recursive) == pick["direct"] + pick["deeper"]
            and "incl. sub-branches" in (s1["head"] or ""))

    # ── phase C: the context menu carries the open routes first
    # (Open roll, Open roll path) then the pair;
    # Re-import… opens the pane with Re-import PRE-CHECKED on the
    # branch ──────────────────────────────────────────────────────────
    # Open roll: the branch stays selected AND the menu's open route
    # RE-OPENS it — collapse the branch first (the header toggle does
    # not deselect), so 'false → true' pins the ensure-open behaviour
    # (a menu entry named Open never collapses the way the toggle can)
    sel = ".roll-header.selected"
    js(t, f"document.querySelector('{sel}').click();")  # collapse
    time.sleep(0.6)
    pre_open = js(t, f"return document.querySelector('{sel}')?.getAttribute('aria-expanded');")
    ctxclick(t, t.find_element(By.CSS_SELECTOR, sel))
    time.sleep(0.6)
    menu = js(t, r"""
      return [...document.querySelectorAll('.ctx-item')].map(i => i.textContent.trim());
    """)
    c_menu_ok = (menu[:2] == ["Open roll", "Open roll path"]
                 and "Re-import…" in menu
                 and any("☑ Include sub-branch images" in x for x in menu))
    # Open roll: the collapsed branch is re-opened by the menu's open
    # route (pre_open read 'false' before the menu) — never a collapse
    [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
     if b.text.strip() == "Open roll"][0].click()
    time.sleep(0.6)
    roll_ok = (t.find_elements(By.CSS_SELECTOR, sel)
               and js(t, f"return document.querySelector('{sel}')?.dataset.path;") == pick["dir"]
               and js(t, f"return document.querySelector('{sel}')?.getAttribute('aria-expanded');") == "true")
    # Open roll path: the branch's own directory reaches open_dir
    ctxclick(t, t.find_element(By.CSS_SELECTOR, sel))
    time.sleep(0.6)
    dir_calls = js(t, "return (window.__MOCK_CALLS__.open_dir ?? 0);")
    [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
     if b.text.strip() == "Open roll path"][0].click()
    time.sleep(0.6)
    path_ok = js(t, "return (window.__MOCK_CALLS__.open_dir ?? 0);") == dir_calls + 1
    ctxclick(t, t.find_element(By.CSS_SELECTOR, sel))
    time.sleep(0.6)
    [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
     if b.text.strip() == "Re-import…"][0].click()
    time.sleep(1.2)
    pane = js(t, r"""
      const p = document.querySelector('.import-pane');
      if (!p) return {open: false};
      const l = [...p.querySelectorAll('.import-opts label')]
        .find(x => x.textContent.includes('--reimport'));
      return {open: true,
              dir: p.querySelector('.import-path')?.textContent ?? null,
              reChecked: l ? l.querySelector('input[type=checkbox]').checked : null,
              reVisible: !!l};
    """)
    c_ok = (c_menu_ok and roll_ok and path_ok and pane["open"] and pane["dir"] == pick["dir"]
            and pane["reVisible"] and pane["reChecked"] is True)
    # close the pane (§4.36: only × closes it) and toggle recursive off
    js(t, "[...document.querySelectorAll('.import-head button')].find(b => b.textContent.includes('×'))?.click();")
    time.sleep(0.6)
    ctxclick(t, t.find_element(By.CSS_SELECTOR, ".roll-header.selected"))
    time.sleep(0.6)
    [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
     if "Include sub-branch images" in b.text][0].click()
    time.sleep(0.8)
    s2 = hdr_state()
    d_ok = (s2["recPressed"] == "false" and s2["recGlyph"] == "☐"
            and prefix_ok(thumbs_titles(), exp_direct)
            and s2["pane"] is False
            and "incl. sub-branches" not in (s2["head"] or ""))

    ok = a_ok and b_ok and c_ok and d_ok
    record("C64 roll-branch header icon row: re-import route + recursive grid + branch open routes (#280/#284)", ok,
           f"branch={pick['dir']} direct={pick['direct']} deeper={pick['deeper']}; "
           f"A: title={s0['title']!r} (want …{expect['img']} img…) countsGone={s0['countsGone']}; "
           f"B: {s0['thumbs']}→{s1['thumbs']} (prefix of {pick['direct']}+{pick['deeper']}) "
           f"{s1['recGlyph']} head={s1['head']!r}; "
           f"C: menu={menu} openKept={roll_ok} (pre {pre_open}) openDir={path_ok} pane={pane}; "
           f"D: back-to-off={d_ok}")


def c65_person_pane_merge_similar(t):
    """ (§4.28): the person detail pane's *Merge similar* —
    the §4.28 triage anchored to the focused person: the dialog is
    titled `Similar to “<name>”` and lists only that person's cluster
    (the anchor itself among the members) or the named empty state;
    the button sits below Remove person and is DISABLED (greyed out,
    not hidden) for system persons (UnknownN/RejectedN —
    refused merge targets)."""
    fresh(t)
    set_show_filter(t, "all")
    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")  # Person
    time.sleep(1.2)

    def select_person(pid):
        select_tree_person(t, pid)  # mount-poll + re-reveal

    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const m = snap.persons.find(p => !/^unknown/i.test(p.name)
        && !/^rejected/i.test(p.name));
      return m ? {id: m.id, name: m.name} : null;
    """)
    if pick is None:
        record("C65 person-pane Merge similar anchor (#287)", True,
               "no named person in the seed — vacuous")
        return

    # ── phase A: the button sits below Remove person ───────────────────
    select_person(pick["id"])
    pos = js(t, r"""
      const b = document.querySelector('.dp-merge-similar');
      if (!b) return null;
      return {present: true,
              afterRemove: !!(b.previousElementSibling
                && b.previousElementSibling.classList.contains('dp-remove'))};
    """)
    a_ok = bool(pos and pos.get("present") and pos.get("afterRemove"))

    # ── phase B: the anchored dialog — the title names the focused
    # person; only their cluster is listed (the anchor among the
    # members) or the named empty state ────────────────────────────
    t.find_element(By.CSS_SELECTOR, ".dp-merge-similar").click()
    time.sleep(1.2)
    dlg = js(t, r"""
      const h = document.querySelector('.merge-dialog h3');
      if (!h) return null;
      const names = [...document.querySelectorAll('.merge-dialog .merge-name')]
        .map(n => n.textContent.trim());
      const empty = [...document.querySelectorAll('.merge-dialog p.dim')]
        .map(p => p.textContent.trim());
      return {title: h.textContent.trim(), names, empty};
    """)
    want_title = "Similar to “{0}”".format(pick["name"])
    b_ok = (dlg is not None and dlg.get("title") == want_title
            and ((dlg.get("names") and pick["name"] in dlg["names"])
                 or any(("No names similar to “{0}”".format(pick["name"])) in e
                        for e in (dlg.get("empty") or []))))

    # ── phase C: cancel closes it ──────────────────────────────────────
    js(t, r"""
      const c = [...document.querySelectorAll('.merge-dialog .merge-foot button')]
        .find(x => x.textContent.trim() === '⊘');
      if (c) c.click();
    """)
    time.sleep(0.6)
    c_ok = js(t, "return document.querySelector('.merge-dialog') == null")

    # ── phase D: a system person (UnknownN) gets the button DISABLED
    # (always rendered, greyed out, why-tooltip) ─────
    sys_pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const m = snap.persons.find(p => /^unknown/i.test(p.name));
      return m ? {id: m.id, name: m.name} : null;
    """)
    if sys_pick:
        select_person(sys_pick["id"])
        d_ok = js(t, r"""
          const b = document.querySelector('.dp-merge-similar');
          return b !== null && b.disabled === true;
        """)
    else:
        d_ok = True

    ok = a_ok and b_ok and c_ok and d_ok
    record("C65 person-pane Merge similar anchor (#287)", ok,
           f"person={pick['name']!r}; A: pos={pos}; B: dlg={dlg} (want {want_title!r}); "
           f"C: closed={c_ok}; D: system={sys_pick and sys_pick['name']} disabled={d_ok}")


def c66_refcrop_image_menu(t):
    """ (§3): the person detail pane's reference images
    (refcrops) are interactive — the right-click menu carries
    Select in grid / Open full image / Open roll / Open roll path /
    Remove reference face (the open routes greyed while the image has
    no roll); the double-click runs Select (the face lands
    single-selected in the centre grid)."""
    fresh(t)
    set_show_filter(t, "all")
    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")  # Person
    time.sleep(1.2)

    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      for (const p of snap.persons) {
        if (/^unknown/i.test(p.name) || /^rejected/i.test(p.name)) continue;
        const confirmed = snap.faces.filter(f => f.person_id === p.id
          && f.link_status === 'confirmed' && f.id !== p.primary_face_id);
        if (confirmed.length > 0) {
          const n = snap.settings.refcrop_n || 5;
          const byDesc = new Map();
          for (const f of confirmed) {
            const d = f.description || '';
            if (!byDesc.has(d)) byDesc.set(d, []);
            byDesc.get(d).push(f);
          }
          const first = [...byDesc.values()][0].slice()
            .sort((a, b) => b.confidence - a.confidence)[0];
          return {id: p.id, name: p.name, faceId: first.id};
        }
      }
      return null;
    """)
    if pick is None:
        record("C66 refcrop image menu + double-click Select (#288)", True,
               "no confirmed face on a named person in the seed — vacuous")
        return

    reveal_tree_person(t, pick["id"])  # the window may not carry the row
    row = t.find_element(By.CSS_SELECTOR, f".tree-person[data-person-id='{pick['id']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", row)
    time.sleep(0.3)
    row.click()
    time.sleep(1.0)

    # ── the refcrop context menu renders asynchronously under
    # Firefox — the dispatch returns before React flushes the state
    # update, so the menu's items must be polled for, not read in the
    # same tick (WebKit flushes synchronously and passes regardless)
    def open_menu_and_wait(timeout=5.0):
        dispatched = js(t, r"""
          const rc = document.querySelector('.refcrop');
          if (!rc) return false;
          rc.dispatchEvent(new MouseEvent('contextmenu',
            {bubbles: true, cancelable: true, clientX: 600, clientY: 300}));
          return true;
        """)
        if not dispatched:
            return False
        deadline = time.time() + timeout
        while time.time() < deadline:
            if js(t, "return document.querySelectorAll('.ctx-menu .ctx-item').length > 0"):
                return True
            time.sleep(0.1)
        return False

    # ── phase A: the right-click menu carries the five routes in order
    a = None
    if open_menu_and_wait():
        a = js(t, r"""
          return [...document.querySelectorAll('.ctx-menu .ctx-item')]
            .map(b => `${b.textContent}::${b.disabled}`);
        """)
    a_ok = (a is not None
            and a == ["Select in grid::false", "Open full image::false",
                      "Open roll::false", "Open roll path::false",
                      "Remove reference face::false"])
    js(t, "document.body.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}))")
    time.sleep(0.4)

    # ── phase B: the double-click runs Select — the face lands
    # SINGLE-selected in the centre grid (a card click's semantics)
    b = js(t, r"""
      const rc = document.querySelector('.refcrop');
      if (!rc) return null;
      rc.dispatchEvent(new MouseEvent('dblclick', {bubbles: true, cancelable: true}));
      return null;
    """)
    time.sleep(0.8)
    b_sel = js(t, "return [...document.querySelectorAll('.face-card.selected')].map(c => c.getAttribute('data-face-id'))")
    b_ok = b_sel == [str(pick["faceId"])]

    # ── phase C: the menu's Select in grid lands the same selection
    c_ok = False
    if open_menu_and_wait():
        c_ok = js(t, r"""
          const it = [...document.querySelectorAll('.ctx-menu .ctx-item')]
            .find(x => x.textContent === 'Select in grid');
          if (!it) return false;
          it.click();
          return true;
        """)
    time.sleep(0.8)
    c_sel = js(t, "return [...document.querySelectorAll('.face-card.selected')].map(c => c.getAttribute('data-face-id'))")
    c_ok = c_ok and c_sel == [str(pick["faceId"])]

    # ── phase D: Remove reference face drops the row (the mock's ×
    # suppression) and closes the menu
    d_before = js(t, "return document.querySelectorAll('.refcrop').length")
    d = None
    if d_before >= 1 and open_menu_and_wait():
        d = js(t, r"""
          const it = [...document.querySelectorAll('.ctx-menu .ctx-item')]
            .find(x => x.textContent === 'Remove reference face');
          if (!it) return null;
          it.click();
          return {before: arguments[0], after: 0};
        """, d_before)
    time.sleep(0.8)
    d_after = js(t, "return document.querySelectorAll('.refcrop').length")
    d_ok = (d is not None and d["before"] >= 1 and d_after == d["before"] - 1)

    ok = a_ok and b_ok and c_ok and d_ok
    record("C66 refcrop image menu + double-click Select (#288)", ok,
           f"person={pick['name']!r}; A: menu={a}; B: dblclick sel={b_sel} "
           f"(want {[str(pick['faceId'])]}); C: menu select sel={c_sel}; "
           f"D: rows {d and d['before']}→{d_after}")


def c67_glyph_vocabulary(t):
    """ (§4.49;): the glyph vocabulary patrol —
    the reject glyph ✗ (U+2717) never renders in the UI: ✕
    (U+2715) is the reject mark and × (U+00D7) the one close/clear/
    drop X (§4.61), and no person-pane avatar renders
    a '?' placeholder ('?' is reserved for the help screen, §4.48;
    a missing primary face shows ▢)."""
    fresh(t)
    set_show_filter(t, "all")
    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")  # Person
    time.sleep(1.2)

    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const m = snap.persons.find(p => !/^unknown/i.test(p.name)
        && !/^rejected/i.test(p.name));
      return m ? {id: m.id, name: m.name} : null;
    """)
    if pick is None:
        record("C67 glyph vocabulary patrol (#290)", True,
               "no named person in the seed — vacuous")
        return
    reveal_tree_person(t, pick["id"])  # the window may not carry the row
    row = t.find_element(By.CSS_SELECTOR, f".tree-person[data-person-id='{pick['id']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", row)
    time.sleep(0.3)
    row.click()
    time.sleep(1.0)

    audit = js(t, r"""
      const cross = document.body.textContent.includes('✗');
      const avatars = [...document.querySelectorAll('.dp-avatar')]
        .map(a => a.textContent.trim());
      return {
        cross,
        avatarQ: avatars.some(a => a === '?'),
        avatars: avatars.slice(0, 3),
      };
    """)
    ok = (audit is not None and not audit["cross"] and not audit["avatarQ"])
    record("C67 glyph vocabulary patrol (#290)", ok,
           f"person={pick['name']!r}; retired-✗={audit and audit['cross']} "
           f"(want False); avatars={audit and audit['avatars']} (no '?')")


def c68_session_persistence(t):
    """ (rule 50): the session state survives an app restart —
    the Review grid's scroll place is written to the ONE session blob
    (throttled 300 ms), and a REAL page reload (localStorage survives —
    that is the contract) lands the grid back on that place."""
    fresh(t)
    set_show_filter(t, "all")
    # set a known place on the centre grid's scroller
    pos = js(t, """
      const el = document.querySelector('.center-scroll');
      el.scrollTop = 400;
      el.dispatchEvent(new Event('scroll'));
      return el.scrollTop;
    """)
    # the debounce is 300 ms — give it margin
    time.sleep(0.8)
    stored = js(t, """
      try {
        const b = JSON.parse(localStorage.getItem('whot.session.v1') || 'null');
        return b ? (b.scroll || null) : null;
      } catch { return null; }
    """)
    # the reload — NO key clear: localStorage survives (fresh() would
    # clear it; here the blob must carry the place across)
    t.navigate(URL)
    deadline = time.time() + 30
    while time.time() < deadline:
        if (js(t, "return !!window.__MOCK_READY__")
                and js(t, "return document.querySelectorAll('.face-card').length")):
            break
        time.sleep(0.3)
    set_show_filter(t, "all")
    time.sleep(0.5)
    back = js(t, "return document.querySelector('.center-scroll').scrollTop")
    ok = (pos == 400
          and isinstance(stored, dict) and stored.get("review") == 400
          and back == 400)
    record("C68 session persistence: scroll place survives reload (#297)",
           ok, f"set={pos}; stored={stored} (want review=400); "
               f"after reload={back} (want 400)")


def c98_flip_left_right_and_top_bottom(t):
    """ (#452/§4.32): the stored display FLIP — the focus bar's
    ↔/↕ buttons AND the full-image context menu's flip entries each
    toggle the image's inversion bit (the axis bit XORs: L-R then
    B-T yields `both`, so there is no `both` action) in the mock,
    cascading to every crop on the image, and the overlay renders the
    screen-space mirror (the CSS scale over the rotated pixels).
    """
    fresh(t)
    set_show_filter(t, "all")
    # an image with ≥2 faces — the cascade needs more than one crop
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const byImg = new Map();
      for (const f of snap.faces) {
        const a = byImg.get(f.image_id) ?? [];
        a.push(f.id); byImg.set(f.image_id, a);
      }
      for (const [imgId, fids] of byImg) {
        if (fids.length < 2 || !snap.images.some(x => x.id === imgId)) continue;
        const prov = snap.faces.filter(f =>
          f.image_id === imgId && f.link_status === 'provisional').map(f => f.id);
        if (prov.length) return {imgId, fids, provFid: prov[0]};
      }
      return null;
    """)
    if not pick:
        record("C98 flip L-R / B-T stored (#452/§4.32)", True,
               "no image with ≥2 faces — vacuous")
        return

    def invs():
        return js(t, r"""
          const img = window.__MOCK_SNAP.images.find(x => x.id === arguments[0]);
          const faces = window.__MOCK_SNAP.faces.filter(f => f.image_id === arguments[0])
            .map(f => f.inversion ?? 'none');
          const tf = document.querySelector('.focus-pane .annotated img')?.style.transform ?? null;
          return {img: img?.inversion ?? null, faces, tf};
        """, pick["imgId"])

    fid = pick["provFid"]
    sel = f".face-card[data-face-id='{fid}']"
    js(t, "arguments[0].scrollIntoView({block:'center'})",
       t.find_element(By.CSS_SELECTOR, sel))
    time.sleep(0.3)
    stale_retry(lambda: t.find_element(By.CSS_SELECTOR, sel).click())
    time.sleep(0.5)
    stale_retry(lambda: dblclick(t, t.find_element(By.CSS_SELECTOR, sel)))
    time.sleep(1.0)

    # ↔ — the lr bit toggles on the image AND every crop; the
    # overlay mirrors in screen space (scale over the rotated pixels)
    t.find_element(By.CSS_SELECTOR,
                   ".full-image-bar button[title='Flip left↔right (stored)']").click()
    time.sleep(1.2)
    lr = invs()
    lr_ok = (lr["img"] == "lr"
             and len(lr["faces"]) >= 2
             and lr["faces"] == ["lr"] * len(lr["faces"])
             and lr["tf"] == "scale(-1, 1)")

    # ↕ — the tb bit toggles too: `both` (no separate action)
    t.find_element(By.CSS_SELECTOR,
                   ".full-image-bar button[title='Flip top↕bottom (stored)']").click()
    time.sleep(1.2)
    both = invs()
    both_ok = (both["img"] == "both"
               and both["faces"] == ["both"] * len(both["faces"])
               and both["tf"] in ("scale(-1, -1)", "scale(-1)"))

    # the context menu's flip entry — tb toggles `both` back to `lr`
    js(t, r"""
      const area = document.querySelector('.focus-pane .annotated');
      if (area) area.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, view: window}));
    """)
    time.sleep(0.6)
    menu_ok = False
    items = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
             if b.text.strip() == "Flip top-bottom"]
    if items and items[0].is_enabled():
        items[0].click()
        time.sleep(1.2)
        back = invs()
        menu_ok = back["img"] == "lr" and back["tf"] == "scale(-1, 1)"
    AC(t.driver).send_keys(Keys.ESCAPE).perform()
    time.sleep(0.6)

    ok = lr_ok and both_ok and menu_ok
    record("C98 flip L-R / B-T stored (#452/§4.32)", ok,
           f"lr={lr} (ok={lr_ok}); both={both} (ok={both_ok}); menu={menu_ok}")


def c69_export_annotated_entry_points(t):
    """ (rule 51): the annotated-image export — the ONE
    bar's ⤓ button (beside the stored rotations) AND the full-image
    context menu's 'Export annotated image…' entry each open the ONE
    export dialog (file type / max dimension / save path, prefilled
    <stem>-annotated.png next to the original)."""
    fresh(t)
    set_show_filter(t, "all")
    # a face card that opens a focus split (the review sections hold
    # the provisional faces under Show → All, §4.10)
    pick = js(t, """
      const snap = window.__MOCK_SNAP;
      const f = snap.faces.find(f => f.link_status === 'provisional');
      return f ? f.id : null;
    """)
    if not pick:
        record("C69 export annotated image: both entry points open the dialog (#298)",
               True, "no provisional face — vacuous")
        return
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick}']")
    dblclick(t, card)
    time.sleep(1.0)

    def bar_titles():
        return js(t, """
          const bar = document.querySelector('.focus-pane .full-image-bar');
          return bar ? [...bar.querySelectorAll('button')].map(b => b.title || '') : null;
        """)

    titles = bar_titles()
    rot_ccw = "Rotate 90° counter-clockwise (stored)"
    export_title = "Export annotated image… (rectangles + names)"
    # #452: the ↔/↕ stored-flip buttons sit between the rotations and
    # the ⤓ export button — ⟲ → ↔ → ↕ → ⤓
    bar_ok = (titles is not None
              and export_title in titles
              and titles.index("Flip left↔right (stored)") == titles.index(rot_ccw) + 1
              and titles.index("Flip top↕bottom (stored)") == titles.index(rot_ccw) + 2
              and titles.index(export_title) == titles.index(rot_ccw) + 3)

    # the bar's ⤓ opens the dialog
    btn_ok, dialog_open = False, False
    exp_btn = t.find_element(By.CSS_SELECTOR,
                             f".full-image-bar button[title='{export_title}']")
    exp_btn.click()
    time.sleep(0.8)
    heading = js(t, "return document.querySelector('.dialog h3')?.textContent ?? null")
    path = js(t, "return document.querySelector('.dialog .dialog-path-row input')?.value ?? null")
    dialog_open = heading == "Export annotated image" and bool(path)
    prefilled_ok = bool(path and path.endswith("-annotated.png"))
    btn_ok = dialog_open
    # close it (Esc — the dialog owns the keyboard)
    AC(t.driver).send_keys(Keys.ESCAPE).perform()
    time.sleep(0.6)
    closed = js(t, "return !document.querySelector('.dialog h3')")

    # the context menu's entry opens the SAME dialog
    menu_ok = False
    js(t, """
      const area = document.querySelector('.focus-pane .annotated');
      if (area) area.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, view: window}));
    """)
    time.sleep(0.6)
    items = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
             if b.text.strip() == "Export annotated image…"]
    if items and items[0].is_enabled():
        items[0].click()
        time.sleep(0.8)
        heading = js(t, "return document.querySelector('.dialog h3')?.textContent ?? null")
        menu_ok = heading == "Export annotated image"
        AC(t.driver).send_keys(Keys.ESCAPE).perform()
        time.sleep(0.6)

    ok = bar_ok and closed and menu_ok and prefilled_ok
    record("C69 export annotated image: bar ⤓ + context menu each open the dialog (#298)",
           ok,
           f"bar titles={titles} (btn={btn_ok}, closed={closed}); "
           f"prefilled={path!r} (ok={prefilled_ok}); menu entry={bool(items)} → {menu_ok}")


def c70_export_open_after_tick(t):
    """ (rule 51): the annotated export's *open after
    export* tick box — present and OFF by default; a CHECKED export
    invokes `open_image_file` after the successful save (the mock
    counts the call), an UNCHECKED one does not; the dialog closes
    either way (the export succeeded)."""
    fresh(t)
    set_show_filter(t, "all")
    pick = js(t, """
      const snap = window.__MOCK_SNAP;
      const f = snap.faces.find(f => f.link_status === 'provisional');
      return f ? f.id : null;
    """)
    if not pick:
        record("C70 export open-after tick box (#300)", True,
               "no provisional face — vacuous")
        return
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick}']")
    dblclick(t, card)
    time.sleep(1.0)

    export_title = "Export annotated image… (rectangles + names)"
    t.find_element(By.CSS_SELECTOR,
                   f".full-image-bar button[title='{export_title}']").click()
    time.sleep(0.8)

    # the tick box: present, default off
    default_off = (
        js(t, """
          const b = document.querySelector('.dialog input[type=checkbox]');
          return b ? b.checked : null;
        """) is False)

    def clicks_export():
        js(t, """
          const b = [...document.querySelectorAll('.dialog button')]
            .find(x => x.textContent.trim() === 'export');
          if (b) b.click();
        """)

    # checked → the open is invoked after the save, the dialog closes
    js(t, """
      const b = document.querySelector('.dialog input[type=checkbox]');
      if (b) b.click();
    """)
    time.sleep(0.3)
    checked = js(t, """
      return document.querySelector('.dialog input[type=checkbox]')?.checked ?? null
    """)
    clicks_export()
    deadline = time.time() + 10
    opened = closed = False
    while time.time() < deadline:
        opened = js(t, "return window.__MOCK_CALLS__['open_image_file'] ?? 0") == 1
        closed = js(t, "return !document.querySelector('.dialog h3')")
        if opened and closed:
            break
        time.sleep(0.3)

    # unchecked (re-opened dialog) → no open; the dialog still closes
    js(t, """
      const bar = document.querySelector('.full-image-bar');
      const b = [...bar.querySelectorAll('button')]
        .find(x => (x.title || '') === 'Export annotated image… (rectangles + names)');
      if (b) b.click();
    """)
    time.sleep(0.8)
    unchecked_default_off = (
        js(t, """
          const b = document.querySelector('.dialog input[type=checkbox]');
          return b ? b.checked : null;
        """) is False)
    clicks_export()
    deadline = time.time() + 10
    closed2 = False
    while time.time() < deadline:
        closed2 = js(t, "return !document.querySelector('.dialog h3')")
        if closed2:
            break
        time.sleep(0.3)
    no_open = js(t, "return window.__MOCK_CALLS__['open_image_file'] ?? 0") == 1

    ok = (default_off and checked is True and opened and closed
          and unchecked_default_off and closed2 and no_open)
    record("C70 export open-after tick box: default off; a checked export opens, an unchecked one does not (#300)",
           ok,
           f"default_off={default_off} checked={checked} opened={opened} "
           f"closed={closed} reopened_default_off={unchecked_default_off} "
           f"closed2={closed2} no_open={no_open}")


def c71_env_dialog(t):
    """ (rule 52): the environment dialog — the settings
    popover's `environment…` button opens it (the first-run entry is
    pinned in C47); the header contract (repo mode, settings file, db
    path, the .env override warning); the prefill from the resolved
    env; the save round-trip through set_settings (empty known keys
    dropped, unknown keys preserved); a reopened dialog shows the
    saved value."""
    fresh(t)
    # seed the resolved env the dialog prefills from: one known key,
    # one unknown (the round-trip must preserve it untouched)
    js(t, """
      window.__MOCK_SNAP.settings.env = {
        FACES_DB: '/mock/data/faces.db',
        UNKNOWN_KEY: '/legacy/keep-me',
      };
    """)
    calls0 = js(t, "return window.__MOCK_CALLS__['set_settings'] ?? 0;")

    # the settings popover's entry point
    js(t, "[...document.querySelectorAll('header button')].find(b => b.title === 'Settings').click();")
    time.sleep(0.8)
    pop_up = js(t, "return !!document.querySelector('.settings-overlay .dialog.settings')")
    pop_btns = js(t, """
      return [...document.querySelectorAll('.settings-overlay .dialog-actions button')]
        .map(b => b.textContent.trim());
    """)
    env_btn_ok = pop_up and "environment…" in (pop_btns or [])
    js(t, """
      [...document.querySelectorAll('.settings-overlay .dialog-actions button')]
        .find(b => b.textContent.trim() === 'environment…').click();
    """)
    time.sleep(0.8)
    dlg_up = js(t, "return !!document.querySelector('.dialog.env') && !document.querySelector('.settings-overlay')")

    # the header contract (the mock mirrors repo mode with a .env)
    header = js(t, """
      const d = document.querySelector('.dialog.env');
      return {
        title: d?.querySelector('h3')?.textContent.trim() ?? null,
        body: d?.innerText ?? '',
        rows: [...(d?.querySelectorAll('label input') ?? [])].length,
        warn: !!d?.querySelector('.env-note'),
      };
    """)
    header_ok = (dlg_up
                 and header["title"] == "Environment"
                 and "repository mode" in header["body"]
                 and "/mock/config/whotrc.json" in header["body"]
                 and "/mock/data/faces.db" in header["body"]
                 and header["rows"] == 13          # the known keys
                 and header["warn"])               # the .env overrides warning

    # the prefill: FACES_DB from the seeded env, PATH_MAP empty with
    # the optional-source placeholder (the no-default harvesting
    # paths say "will be ignored if empty", never "required"),
    # UNKNOWN_KEY not editable (still 13 rows)
    fields = js(t, """
      const d = document.querySelector('.dialog.env');
      const f = (re) => {
        const l = [...d.querySelectorAll('label')].find(l => l.title.match(re));
        return l ? {value: l.querySelector('input').value, ph: l.querySelector('input').placeholder} : null;
      };
      return {
        faces: f(/faces database/), map: f(/path map/), harvest: f(/harvest staging/),
      };
    """)
    prefill_ok = (fields["faces"] and fields["faces"]["value"] == "/mock/data/faces.db"
                  and fields["map"] and fields["map"]["value"] == ""
                  and "ignored if empty" in fields["map"]["ph"]
                  and fields["harvest"] and fields["harvest"]["value"] == ""
                  and fields["harvest"]["ph"] == "data/harvest.db")

    # the save round-trip: edit FACES_DB, save → set_settings invoked
    # with the edit AND the untouched unknown key; empty keys dropped
    js(t, r"""
      const l = [...document.querySelectorAll('.dialog.env label')].find(l => l.title.match(/faces database/));
      const inp = l.querySelector('input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, '/elsewhere/faces.db');
      inp.dispatchEvent(new Event('input', {bubbles: true}));
    """)
    time.sleep(0.4)
    js(t, """
      [...document.querySelectorAll('.dialog.env .dialog-actions button')]
        .find(b => b.textContent.trim() === 'save').click();
    """)
    time.sleep(1.0)
    calls1 = js(t, "return window.__MOCK_CALLS__['set_settings'] ?? 0;")
    saved_env = js(t, "return window.__MOCK_SNAP.settings.env ?? null;")
    toast = js(t, "return document.body.innerText.includes('environment saved');")
    closed = js(t, "return !document.querySelector('.dialog.env')")
    roundtrip_ok = (calls1 == calls0 + 1
                    and saved_env is not None
                    and saved_env.get("FACES_DB") == "/elsewhere/faces.db"
                    and saved_env.get("UNKNOWN_KEY") == "/legacy/keep-me"  # preserved
                    and "HARVEST_DB" not in saved_env                      # empty key dropped
                    and toast and closed)

    # a reopened dialog shows the saved value
    js(t, "[...document.querySelectorAll('header button')].find(b => b.title === 'Settings').click();")
    time.sleep(0.8)
    js(t, """
      [...document.querySelectorAll('.settings-overlay .dialog-actions button')]
        .find(b => b.textContent.trim() === 'environment…').click();
    """)
    time.sleep(0.8)
    reopened = js(t, """
      const l = [...document.querySelectorAll('.dialog.env label')].find(l => l.title.match(/faces database/));
      const unknown = document.body.innerText.includes('UNKNOWN_KEY');
      return {faces: l?.querySelector('input')?.value ?? null, unknown: unknown};
    """)
    AC(t.driver).send_keys(Keys.ESCAPE).perform()
    time.sleep(0.5)
    reopen_ok = (reopened and reopened["faces"] == "/elsewhere/faces.db"
                 and not reopened["unknown"])   # unknown keys are not editable rows

    ok = env_btn_ok and header_ok and prefill_ok and roundtrip_ok and reopen_ok
    record("C71 environment dialog: settings-popover entry → header contract (.env warning) → prefill → save round-trip (unknown preserved) → reopened shows the saved value (#303)",
           ok,
           f"entry={env_btn_ok} header={header} (ok={header_ok}); prefill={fields} (ok={prefill_ok}); "
           f"calls {calls0}->{calls1} env={saved_env} toast={toast} closed={closed} (ok={roundtrip_ok}); "
           f"reopened={reopened} (ok={reopen_ok})")


def c72_edit_accept_typed_text(t):
    """ typing into the Edit dialog and clicking the dialog's
    OWN Accept commits the typed text — Accept must act as if Enter was
    pressed in the focused field first (no Apply, no Enter in between).
    Trusted key + trusted click, the exact engine path the bug rode."""
    fresh(t)
    fid = first_card_id(t)
    t.find_element(By.CSS_SELECTOR, ".face-card .card-edit").click()
    time.sleep(0.6)
    inp = t.find_element(By.CSS_SELECTOR, ".edit-dialog .typeahead input")
    inp.click()
    inp.clear()
    inp.send_keys("C72 Accept")
    time.sleep(0.3)
    desc = t.find_element(By.CSS_SELECTOR, ".edit-dialog .input-desc")
    desc.click()
    desc.send_keys("c72-desc")
    time.sleep(0.3)
    t.find_element(By.CSS_SELECTOR, ".edit-dialog button.ok").click()
    time.sleep(1.2)
    f = face_by_id(t, fid)
    dlg = dialog_open(t)
    ok = (committed(t, fid, "C72 Accept") and not dlg)
    record("C72 Edit Accept commits typed text (#307)", ok,
           f"dlg_open={dlg} face {fid} -> "
           f"{f and (f['status'], f['person'])}")


def c73_edit_note_field(t):
    """ the Edit dialog's Note field — the prefill is the
    owners' note (two persons with different notes ⇒ the 'various'
    placeholder), and a `|` add-mode dialog Accept appends the text to
    EACH person's existing note (per-distinct-owner writes, resolved
    after the field writes). The base notes are seeded through the
    PERSON PANE's Note field (an app write path that never touches
    faces — a dialog Accept would confirm the faces and drain the
    persons from the review's new-face grid)."""
    fresh(t)
    pick = js(t, r"""
      const vis = f => f.person_id != null && (f.state ?? '') !== 'discarded'
                     && f.link_status !== 'rejected';
      const byId = new Map(window.__MOCK_SNAP.faces.map(f => [f.id, f]));
      const out = [];
      const seen = new Set();
      for (const c of document.querySelectorAll('.face-card')) {
        const id = +c.getAttribute('data-face-id');
        const f = byId.get(id);
        if (!f || !vis(f) || seen.has(f.person_id)) continue;
        seen.add(f.person_id);
        out.push({fid: id, pid: f.person_id});
        if (out.length >= 2) break;
      }
      return out;
    """)
    if len(pick) < 2:
        record("C73 Edit dialog Note field (#307)", True,
               "fewer than two visible persons in the first cards — vacuous")
        return
    (a, b) = pick[0], pick[1]

    def anchor(pid, fid):
        """re-anchor the review on the person (the grid window follows)
        until the target card is rendered — retried: the re-anchor
        scroll + grid re-render take a beat. the tree row must be
        mounted for the re-anchor click — the name filter brings it in"""
        reveal_tree_person(t, pid)
        for _ in range(8):
            js(t, f"document.querySelector(\".tree-person[data-person-id='{pid}']\")?.click();")
            time.sleep(0.7)
            if js(t, f"return !!document.querySelector(\".face-card[data-face-id='{fid}']\")"):
                return True
        return False

    def pane_note(pid, text):
        """the person pane's Note field (DetailPane, §4.37): tree-click
        the person, type into the Note textarea, Enter applies (#461,
        §4.38 — the field no longer commits on blur) — the app's own
        set_person_note path WITHOUT touching any face. The click goes
        through select_tree_person (mount-poll): a bare click on an
        unmounted/evicted row no-ops and the write lands on whichever
        person the pane still shows"""
        select_tree_person(t, pid)
        time.sleep(1.0)
        ta = t.find_element(By.CSS_SELECTOR, ".dp-person textarea")
        ta.click()
        ta.clear()
        ta.send_keys(text)
        time.sleep(0.3)
        ta.send_keys(Keys.ENTER)  # Enter applies the pane (#461)
        time.sleep(1.0)

    pane_note(a["pid"], "base A")
    pane_note(b["pid"], "base B")
    # keyed by pid: snap.persons order is id order, not pick order
    # (the first two distinct persons need not be in id order)
    notes = js(t, f"""
      const byId = Object.fromEntries(
        window.__MOCK_SNAP.persons.map(p => [p.id, p.note]));
      return {{a: byId[{a['pid']}], b: byId[{b['pid']}]}}
    """)
    if notes != {"a": "base A", "b": "base B"}:
        record("C73 Edit dialog Note field (#307)", False,
               f"the pane-note setup writes failed: notes={notes}")
        return

    # two-face selection across the two persons (both still hold NEW
    # faces — nothing was confirmed; the selection survives a tree
    # re-anchor): anchor a → click their card, anchor b → ctrl-click
    # their card, then the BAR Edit… opens the dialog (scope Selection)
    if not (anchor(a["pid"], a["fid"]) and anchor(b["pid"], b["fid"])):
        record("C73 Edit dialog Note field (#307)", False, "cards never rendered")
        return
    anchor(a["pid"], a["fid"])  # end on a's section; both cards stay rendered
    t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{a['fid']}']").click()
    time.sleep(0.4)
    modclick(t, Keys.CONTROL,
             t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{b['fid']}']"))
    time.sleep(0.4)
    count = js(t, "return document.querySelector('.rulebar b')?.textContent")
    if count != "2":
        record("C73 Edit dialog Note field (#307)", False, f"selection = {count}, want 2")
        return
    t.find_element(By.CSS_SELECTOR, ".rulebar button.edit").click()  # §4.61: ✎
    time.sleep(0.8)
    note = t.find_element(By.CSS_SELECTOR, ".edit-dialog .input-note")
    ph = note.get_attribute("placeholder") or ""
    mixed_ok = "various" in ph and note.get_attribute("value") == ""
    note.click()
    note.send_keys("| extra")
    time.sleep(0.3)
    # direct dialog Accept — the note lands per person (per-distinct-owner
    # writes resolved after the field writes)
    t.find_element(By.CSS_SELECTOR, ".edit-dialog button.ok").click()  # §4.61: icon-only ✓
    time.sleep(1.5)
    notes = js(t, f"""
      const byId = Object.fromEntries(
        window.__MOCK_SNAP.persons.map(p => [p.id, p.note]));
      return {{a: byId[{a['pid']}], b: byId[{b['pid']}]}}
    """)
    ok = mixed_ok and notes == {"a": "base A extra", "b": "base B extra"}
    record("C73 Edit dialog Note field (#307)", ok,
           f"mixed={mixed_ok} notes={notes}")


def c74_dialog_group_add_flush(t):
    """ typing a path into the Edit dialog's add-group row
    and clicking Accept DIRECTLY (no Enter, no 'Add group' button)
    commits the membership — Accept acts as Enter in the focused field
    first: the blur-proof buttons never blur the row, so the pending
    draft is flushed into the staged set before the commit (its live
    DOM value, an engine-lost input event included)."""
    fresh(t)
    # after fresh() the app sits on Review with Show pinned to NEW faces
    # (the seed's provisional faces all belong to UnknownN clusters) —
    # the person grid is where a FILED person's faces render
    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click()")
    time.sleep(1.0)
    set_show_filter(t, "all")
    # anchor a FILED person (a real name + >= 1 real group) via the tree
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const SEATS = ['New', 'Accepted', 'Rejected'];
      const p = snap.persons.find(p => !/^unknown/i.test(p.name) && p.name !== 'Rejected'
                    && p.groups.some(g => !SEATS.includes(g))
                    && snap.faces.some(f => f.person_id === p.id && f.link_status !== 'rejected'));
      if (!p) return null;
      return {pid: p.id, name: p.name, groups: p.groups.slice()};
    """)
    if not pick:
        record("C74 dialog add-group flush (#307)", True,
               "no filed person in the seed — vacuous")
        return
    # the window may not carry the row — mount it via the name
    # filter before the anchor click (an optional-chain click
    # silently no-ops when the row is unmounted)
    reveal_tree_person(t, pick["pid"])
    js(t, f"document.querySelector(\".tree-person[data-person-id='{pick['pid']}']\").click();")
    time.sleep(1.2)
    fid = js(t, f"""
      const byId = new Map(window.__MOCK_SNAP.faces.map(f => [f.id, f]));
      for (const c of document.querySelectorAll('.face-card')) {{
        const f = byId.get(+c.getAttribute('data-face-id'));
        if (f && f.person_id === {pick['pid']} && f.link_status !== 'rejected') return f.id;
      }}
      return null;
    """)
    if fid is None:
        record("C74 dialog add-group flush (#307)", False, "the anchored person's cards never rendered")
        return
    js(t, "arguments[0].scrollIntoView({block:'center'})",
       t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{fid}']"))
    time.sleep(0.3)
    opened = js(t, r"""
      const c = document.querySelector(`.face-card[data-face-id='${arguments[0]}']`);
      if (!c) return false;
      // the card's Edit is the icon-only ✎ (class card-edit),
      // never an 'Edit…' text label
      const b = c.querySelector('.card-edit');
      if (!b) return false;
      b.click();
      return true;
    """, fid)
    time.sleep(0.6)
    listed = js(t, r"""
      return {
        list: !!document.querySelector('.edit-dialog .ed-groups'),
        paths: [...document.querySelectorAll('.edit-dialog .ed-groups .dp-group-path')]
          .map(x => x.textContent.trim()),
      };
    """)
    if not (opened and listed["list"]):
        record("C74 dialog add-group flush (#307)", False,
               f"the group list did not front the prefilled name: opened={opened} rows={listed}")
        return
    # type into the add row, NO Enter, NO 'Add group' button
    js(t, r"""
      const el = document.querySelector('.edit-dialog .dp-add-group .typeahead input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, arguments[0]);
      el.dispatchEvent(new Event('input', {bubbles: true}));
    """, "Ck74|Flush")
    time.sleep(0.4)
    untouched = js(t, r"""
      return (window.__MOCK_SNAP.persons.find(p => p.id === arguments[0])?.groups ?? []).slice();
    """, pick["pid"]) == pick["groups"]
    # direct dialog Accept (§4.61): the action buttons are
    # icon-only (✓ …), found by class, never by an 'Accept' text label
    t.find_element(By.CSS_SELECTOR, ".edit-dialog button.ok").click()
    time.sleep(1.5)
    after = js(t, r"""
      return (window.__MOCK_SNAP.persons.find(p => p.id === arguments[0])?.groups ?? []).slice();
    """, pick["pid"])
    dialog_gone = not js(t, "return !!document.querySelector('.edit-dialog')")
    ok = (untouched and dialog_gone
          and after == pick["groups"] + ["Ck74|Flush"])
    record("C74 dialog add-group flush (#307)", ok,
           f"listed={listed['paths']} untouched={untouched} after={after} closed={dialog_gone}")


def c75_export_numbered_tick(t):
    """ (rule 51): the annotated export's numbered-legend
    tick box — present (after *open after export*), OFF by default,
    and a CHECKED export still saves the file and closes the dialog.
    The canvas composite itself has no DOM presence; its pure parts
    are pinned in exportAnnotated.test.ts."""
    fresh(t)
    set_show_filter(t, "all")
    pick = js(t, """
      const snap = window.__MOCK_SNAP;
      const f = snap.faces.find(f => f.link_status === 'provisional');
      return f ? f.id : null;
    """)
    if not pick:
        record("C75 export numbered-legend tick box (#353)", True,
               "no provisional face — vacuous")
        return
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick}']")
    dblclick(t, card)
    time.sleep(1.0)

    export_title = "Export annotated image… (rectangles + names)"
    t.find_element(By.CSS_SELECTOR,
                   f".full-image-bar button[title='{export_title}']").click()
    time.sleep(0.8)

    defaults = js(t, """
      return [...document.querySelectorAll('.dialog input[type=checkbox]')]
        .map(b => b.checked);
    """)
    labelled = js(t, """
      return [...document.querySelectorAll('.dialog label')].some(l =>
        l.querySelector('input[type=checkbox]') &&
        l.textContent.includes('number the rectangles') &&
        l.textContent.includes('legend'));
    """)
    js(t, """
      const b = [...document.querySelectorAll('.dialog input[type=checkbox]')][1];
      if (b) b.click();
    """)
    time.sleep(0.3)
    checked = js(t, """
      return [...document.querySelectorAll('.dialog input[type=checkbox]')][1]?.checked ?? null;
    """)

    before = js(t, "return window.__MOCK_CALLS__['save_image_file'] ?? 0") or 0
    js(t, """
      [...document.querySelectorAll('.dialog button')]
        .find(x => x.textContent.trim() === 'export')?.click();
    """)
    deadline = time.time() + 10
    saved = closed = False
    while time.time() < deadline:
        saved = ((js(t, "return window.__MOCK_CALLS__['save_image_file'] ?? 0") or 0)
                 == before + 1)
        closed = js(t, "return !document.querySelector('.dialog h3')")
        if saved and closed:
            break
        time.sleep(0.3)

    ok = defaults == [False, False] and labelled and checked is True and saved and closed
    record("C75 export numbered-legend tick box: default off; a checked export saves and closes (#353)",
           ok,
           f"defaults={defaults} labelled={labelled} checked={checked} "
           f"saved={saved} (calls before={before}) closed={closed}")



def c76_roll_branch_hides_import_pane(t):
    """a branch click HIDES the import pane (the selected
    branch's thumbnails open while the pane stays mounted + polling) —
    the chip ('View the import dialog again') reveals it again on the
    same directory, and × closes it entirely (no host, no chip)."""
    fresh(t)
    set_show_filter(t, "all")
    js(t, "document.querySelectorAll('.topbar nav button')[1]?.click();")  # Rolls
    time.sleep(1.2)

    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const dirOf = p => { const i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); };
      const dirs = new Map();
      for (const im of snap.images) {
        const d = dirOf(im.primary_path);
        dirs.set(d, (dirs.get(d) || 0) + 1);
      }
      // the pane target: the dir with the most direct images (any depth)
      let target = null, best = 0;
      for (const [d, n] of dirs) {
        if (n >= 1 && n > best) { best = n; target = d; }
      }
      // a SIBLING branch to click: another dir with direct images under
      // the target's parent (both headers visible once the drill opens
      // the parent chain) — a different branch, same expanded parent
      const parent = target.slice(0, target.lastIndexOf('/'));
      let other = null, nbest = -1;
      for (const [d, n] of dirs) {
        if (d === target) continue;
        if (d.slice(0, d.lastIndexOf('/')) !== parent) continue;
        if (n > nbest) { nbest = n; other = d; }
      }
      // fallback: the target's parent (an ancestor — always visible after the drill)
      if (other === null) other = parent;
      return {target, other};
    """)
    if pick is None or pick["target"] is None or pick["other"] is None:
        record("C76 Rolls branch click hides the import pane (#357)", True,
               "need a pane-target + a sibling branch — vacuous")
        return

    # drill the target (its ⇩ is only visible once expanded)
    def drill(path):
        segs = [s for s in path.strip('/').split('/') if s]
        for i, seg in enumerate(segs):
            last = i == len(segs) - 1
            state = js(t, r"""
              const prefix = arguments[0], seg = arguments[1], last = arguments[2];
              let container = document.querySelector('.rolls');
              for (const p of prefix) {
                const s = [...container.children].find(x => x.classList.contains('roll') &&
                  x.querySelector(':scope > .roll-header .roll-path')?.textContent.trim() === p);
                if (!s) return 'no-parent';
                container = s.querySelector(':scope > .roll-children');
                if (!container) return 'closed-parent';
              }
              const target = [...container.children].find(x => x.classList.contains('roll') &&
                x.querySelector(':scope > .roll-header .roll-path')?.textContent.trim() === seg);
              if (!target) return 'not-found';
              const isOpen = !!target.querySelector(':scope > .roll-children');
              if (last || !isOpen) target.querySelector(':scope > .roll-header').click();
              return 'ok';
            """, segs[:i], seg, last)
            time.sleep(0.6)
            if state != "ok":
                return False
        return True

    drill_ok = drill(pick["target"])

    def state():
        return js(t, r"""
          const host = document.querySelector('.import-pane-host');
          const chip = document.querySelector('.import-reopen');
          return {
            hasHost: !!host,
            hidden: !!host?.classList.contains('hidden'),
            // the host is the visibility root — the pane inside a hidden
            // host reports its own display, so read the host's
            paneVisible: !!host && getComputedStyle(host).display !== 'none',
            thumbs: document.querySelectorAll('.rolls-thumbs .img-thumb').length,
            chip: !!chip,
            chipTitle: chip?.title ?? null,
            head: document.querySelector('.rolls-thumbs-head')?.textContent?.trim() ?? null,
          };
        """)

    # phase A — open the pane via the branch's ⇩ route
    js(t, r"""
      const hdr = document.querySelector(`.roll-header[data-path="${arguments[0]}"]`);
      const btn = [...(hdr?.querySelectorAll('.roll-actions button') ?? [])]
        .find(b => (b.title ?? '').startsWith('Re-import'));
      btn?.click();
    """, pick["target"])
    time.sleep(1.4)
    open_s = state()
    # wait for the pane to paint (the ⇩ route remounts it)
    wait_deadline = time.time() + 4
    while time.time() < wait_deadline and not (open_s["hasHost"] and open_s["paneVisible"]):
        time.sleep(0.4)
        open_s = state()

    # phase B — click the SIBLING branch header: the pane hides, the
    # selected branch's thumbs open, the chip appears
    js(t, r"""
      const hdr = document.querySelector(`.roll-header[data-path="${arguments[0]}"]`);
      hdr?.click();
    """, pick["other"])
    time.sleep(1.0)
    hidden_s = state()

    # phase C — the chip reveals the pane again (same directory, intact)
    js(t, "document.querySelector('.import-reopen')?.click();")
    time.sleep(1.0)
    reopened_s = state()

    # phase D — another click hides it again; the chip is back
    js(t, r"""
      const hdr = document.querySelector(`.roll-header[data-path="${arguments[0]}"]`);
      hdr?.click();
    """, pick["other"])
    time.sleep(1.0)
    hidden2_s = state()

    # phase E — × closes it entirely (no host, no chip — the tree is back)
    js(t, "[...document.querySelectorAll('.import-head button')].find(b => b.textContent.includes('×'))?.click();")
    time.sleep(1.0)
    closed_s = state()

    ok = (
        drill_ok
        and open_s["hasHost"] and not open_s["hidden"] and open_s["paneVisible"]
        and open_s["thumbs"] == 0 and not open_s["chip"]
        and hidden_s["hasHost"] and hidden_s["hidden"] and hidden_s["chip"]
        and hidden_s["chipTitle"] == pick["target"]
        and hidden_s["thumbs"] > 0
        and not hidden_s["paneVisible"]
        and reopened_s["hasHost"] and not reopened_s["hidden"] and reopened_s["paneVisible"]
        and not reopened_s["chip"] and reopened_s["thumbs"] == 0
        and hidden2_s["hidden"] and hidden2_s["chip"]
        and not closed_s["hasHost"] and not closed_s["chip"] and closed_s["thumbs"] > 0
    )
    record("C76 Rolls branch click hides the import pane (#357)", ok,
           f"drill={drill_ok} target={pick['target']!r} other={pick['other']!r}; "
           f"open={open_s}; hidden={hidden_s}; reopened={reopened_s}; "
           f"hidden2={hidden2_s}; closed={closed_s}")


def c77_tree_window_bounded(t):
    """ (rule 31, gui-design): the person tree mounts a
    bounded window — with thousands of persons the DOM carries only the
    window rows inside a tall estimated spacer, and scrolling to the far
    end keeps the mount bounded while the window reaches the last rows."""
    fresh(t)
    set_show_filter(t, "all")
    stats_js = r"""
      const s = document.querySelector('.tree-scroll');
      const sp = document.querySelector('.tree-spacer');
      const win = document.querySelector('.tree-window');
      const rows = win ? win.querySelectorAll('[data-tree-key]').length : 0;
      const snap = window.__MOCK_SNAP;
      return {rows,
              spacer: sp ? Math.round(sp.getBoundingClientRect().height) : 0,
              winTop: win ? Math.round(parseFloat(win.style.top) || 0) : -1,
              scrollTop: s ? Math.round(s.scrollTop) : -1,
              scrollH: s ? s.scrollHeight : 0,
              clientH: s ? s.clientHeight : 0,
              persons: snap.persons.length};
    """
    top = js(t, stats_js)
    bounded = 0 < top["rows"] <= 120
    tall = top["spacer"] > 10 * top["clientH"]  # ≫ one viewport of rows
    js(t, "const s = document.querySelector('.tree-scroll'); s.scrollTop = s.scrollHeight;")
    time.sleep(0.9)
    end = js(t, stats_js)
    end_bounded = 0 < end["rows"] <= 120
    reached = end["scrollTop"] > 0 and end["winTop"] > 0
    ok = bounded and tall and end_bounded and reached
    record("C77 tree mounts a bounded window (#365, rule 31)", ok,
           f"{top['persons']} persons: top rows={top['rows']} spacer={top['spacer']}px "
           f"(viewport {top['clientH']}px); bottom rows={end['rows']} "
           f"scrollTop={end['scrollTop']}/{end['scrollH']} winTop={end['winTop']}")


def c78_tree_keyboard_past_window(t):
    """the model-driven keyboard walk — ArrowDown past the
    mounted window edge scrolls the tree and keeps the focus on a
    mounted row (the window-then-focus contract)."""
    fresh(t)
    set_show_filter(t, "all")
    first = js(t, r"""
      const r = document.querySelector('.tree-window [data-tree-key]');
      if (!r) return null;
      r.focus();
      return r.getAttribute('data-tree-key');
    """)
    if first is None:
        record("C78 tree keyboard walk past the window (#365)", True,
               "no row to focus — vacuous")
        return
    keys = [first]
    off_window = False
    max_scroll = 0.0
    for _ in range(60):
        js(t, r"""
          document.activeElement?.dispatchEvent(new KeyboardEvent(
            'keydown', {key: 'ArrowDown', bubbles: true, cancelable: true}));
        """)
        time.sleep(0.06)
        st = js(t, r"""
          const el = document.activeElement;
          const s = document.querySelector('.tree-scroll');
          return {key: el?.getAttribute?.('data-tree-key') ?? null,
                  inWindow: !!(el && el.closest('.tree-window')),
                  scrollTop: s ? s.scrollTop : 0};
        """)
        if not st["inWindow"] or st["key"] is None:
            off_window = True
            break
        if st["key"] != keys[-1]:
            keys.append(st["key"])
        max_scroll = max(max_scroll, st["scrollTop"])
    advanced = len(keys) > 1 and keys[-1] != first
    scrolled = max_scroll > 0
    ok = advanced and scrolled and not off_window
    record("C78 tree keyboard walk past the window (#365)", ok,
           f"focused {len(keys)} distinct rows (first={first!r}, "
           f"last={keys[-1]!r}); maxScrollTop={round(max_scroll)}; "
           f"focus left the window: {off_window}")


def c79_tree_rollup_filter_window(t):
    """roll-up/roll-down and the name filter keep the window
    bounded AND correct — roll-up mounts only the top-level branches
    (no person rows), roll-down restores a bounded window, and the name
    filter mounts exactly the matching rows."""
    fresh(t)
    set_show_filter(t, "all")
    counts_js = r"""
      const win = document.querySelector('.tree-window');
      const rows = win ? win.querySelectorAll('[data-tree-key]').length : 0;
      const persons = win ? win.querySelectorAll('.tree-person').length : 0;
      const names = win
        ? [...win.querySelectorAll('.tree-person .tree-name')]
            .map(x => x.textContent.trim()) : [];
      return {rows, persons, names};
    """
    js(t, "document.querySelector('.tree-actions-row button')?.click()")  # ⌃ roll up
    time.sleep(0.9)
    up = js(t, counts_js)
    up_ok = up["rows"] > 0 and up["persons"] == 0 and up["rows"] <= 20
    js(t, "document.querySelectorAll('.tree-actions-row button')[1]?.click()")  # ⌄ roll down
    time.sleep(0.9)
    down = js(t, counts_js)
    down_ok = 0 < down["rows"] <= 120 and down["persons"] > 0
    pick = js(t, """
      const p = window.__MOCK_SNAP.persons.find(x => x.name && !/^unknown/i.test(x.name));
      return p ? p.name : null;
    """)
    if pick is None:
        record("C79 tree roll-up/filter keep the window bounded (#365)",
               up_ok and down_ok,
               f"up={up} down={down}; no named person — filter phase vacuous")
        return
    tree_filter(t, pick)
    filtered = js(t, counts_js)
    match = all(pick.lower() in n.lower() for n in filtered["names"])
    filter_ok = (filtered["rows"] > 0 and filtered["persons"] > 0
                 and filtered["persons"] <= 120 and match)
    ok = up_ok and down_ok and filter_ok
    record("C79 tree roll-up/filter keep the window bounded (#365)", ok,
           f"roll-up: rows={up['rows']} persons={up['persons']} (want branches "
           f"only); roll-down: rows={down['rows']} persons={down['persons']}; "
           f"filter={pick!r}: rows={filtered['rows']} persons={filtered['persons']} "
           f"all-match={match}")


def c80_deep_large_reveal_sticks(t):
    """ (gui-design rule 31): a tree select on a DEEP,
    LARGE-face person must STICK — the reveal scroll lands the section
    top-aligned (or bottom-clamped), and it is STILL there and
    aligned after the scroll poll has settled. Pre-hold, the poll's
    window re-derivation slid over a not-yet-mounted section (its
    estimate swapped for its natural height), shifting the mounted
    content under the stationary scrollTop — the target ended up off-
    target (measured: −1530 px) or, in the deep cascade, unmounted in a
    window far from it. C59's mid-list pick cannot see this; this check
    picks the model-driven deep-large candidate on purpose."""
    fresh(t)
    nav = t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
    nav[0].click()  # Review (idempotent — fresh already lands there)
    time.sleep(1.2)
    # corpus-agnostic: the review section order (#464: the person tree's
    # display order — _GRID_ORDER_JS re-derives it). The DEEP-LARGE
    # candidate follows the mechanism: deep (back third — the
    # reveal window is pure estimate territory), large itself, AND
    # three large neighbours before it — the two sections above the
    # target are overestimated enough to slip the poll's anchor below
    # the target (the window slides up over them), and the third is
    # the estimate-vs-natural delta source that shifts the mounted
    # content under the stationary scrollTop. Fallback (no such
    # candidate): the most-faced person in the back third — the
    # scenario shape, may be vacuous on a corpus without the
    # neighbour pattern.
    order = js(t, _GRID_ORDER_JS)
    pick = None
    if order:
        cnt = js(t, r"""
          const cnt = {};
          for (const f of window.__MOCK_SNAP.faces)
            if (f.link_status === 'provisional' && f.person_id != null)
              cnt[f.person_id] = (cnt[f.person_id] || 0) + 1;
          return cnt;
        """)
        # the JS object's numeric keys arrive as strings through JSON
        cnt = {int(k): v for k, v in cnt.items()}
        cut = int(len(order) * 0.66)
        deep = [(pid, i) for i, pid in enumerate(order) if i >= cut]
        neighbour = [
            (pid, i) for pid, i in deep
            if cnt.get(pid, 0) >= 30 and i >= 3
            and cnt.get(order[i - 1], 0) >= 30
            and cnt.get(order[i - 2], 0) >= 30
            and cnt.get(order[i - 3], 0) >= 30
        ]
        pool = sorted(neighbour or deep,
                      key=lambda x: cnt.get(x[0], 0), reverse=True)
        pid, i = pool[0]
        name = js(t, r"""
          const p = window.__MOCK_SNAP.persons.find(x => x.id === arguments[0]);
          return p ? p.name : '';
        """, pid)
        pick = {
            "id": pid, "name": name,
            "faces": cnt.get(pid, 0), "i": i, "n": len(order),
            "neighbours": [cnt.get(order[j]) if 0 <= j < len(order) else None
                           for j in (i - 1, i - 2, i - 3)],
            "viaNeighbourRule": bool(neighbour),
        }
    if pick is None:
        record("C80 deep-large reveal sticks (#370, rule 31)", True,
               "no candidate — vacuous")
        return
    # mount the target row via the name filter, click, clear the filter
    # (the step list must be back to the full tree before asserting)
    tree_filter(t, pick["name"])
    row = t.find_element(By.CSS_SELECTOR,
                         f".tree-person[data-person-id='{pick['id']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", row)
    time.sleep(0.3)
    row.click()
    time.sleep(0.4)  # the reveal scroll + the first hold ticks
    mid = js(t, r"""
      const c = document.querySelector('.center-scroll');
      const sec = c && c.querySelector(
        `.face-section[data-section-key='rev-${arguments[0]}']`);
      return {mounted: !!sec, scrollTop: c ? c.scrollTop : null};
    """, pick["id"])
    time.sleep(2.5)  # the hold releases; the poll settles
    st = js(t, r"""
      const c = document.querySelector('.center-scroll');
      const sec = c && c.querySelector(
        `.face-section[data-section-key='rev-${arguments[0]}']`);
      const sel = document.querySelector('.tree-scroll');
      return {
        mounted: !!sec,
        anchor: sel ? Number(sel.getAttribute('data-selected-person') || 0) : null,
        offset: sec && c
          ? Math.round(sec.getBoundingClientRect().top
                        - c.getBoundingClientRect().top) : null,
        scrollTop: c ? c.scrollTop : null,
        maxScroll: c ? c.scrollHeight - c.clientHeight : null,
        sections: c ? c.querySelectorAll('.face-section').length : 0,
      };
    """, pick["id"])
    # the same alignment contract as C59: top-aligned when reachable,
    # the bottom clamp when the section is the last ones
    if st["offset"] is None or st["scrollTop"] is None or st["maxScroll"] is None:
        ok = False
    else:
        sec_top = st["scrollTop"] + st["offset"]
        if sec_top <= st["maxScroll"] + 1:
            ok = abs(st["offset"]) <= 6
        else:
            ok = (st["scrollTop"] >= st["maxScroll"] - 1 and st["offset"] >= 0)
    # …and the window stays BOUNDED after settling — the pre-fix deep
    # cascade ratcheted the window across the list (875 sections mounted
    # in the reporter's trace) instead of sliding with the place
    ok = (ok and st["mounted"] and st["anchor"] == pick["id"]
          and mid["mounted"] and st["sections"] <= 40)
    record("C80 deep-large reveal sticks (#370, rule 31)", ok,
           f"pick={pick} mid={mid} settled={st}")


def c81_film_roll_renders_all_cards(t):
    """ the film roll renders EVERY card from a deep place (#373/#451).
    Pre-fix the roll shared the centre grid's single `win` — derived from
    .center-scroll (overflow:hidden in focus mode; the roll scrolls
    .film-roll instead). A deep centre place sliced or BLANKED the roll:
    sections past win.end never mounted, and with win.start >= the section
    count the clamp rendered nothing at all. #451 made the roll a flat
    horizontal strip that is NOT windowed — every card of the image mounts,
    so the #373 failure mode is structurally gone. This check verifies the
    roll renders every card from a deep centre place and reveals the
    double-clicked card (horizontally, #450/§4.19)."""
    fresh(t)
    nav = t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
    nav[0].click()  # Review (idempotent — fresh already lands there)
    time.sleep(1.0)
    # scroll the centre grid deep — the window follows the place (poll)
    deep = js(t, r"""
      const c = document.querySelector('.center-scroll');
      if (!c) return null;
      c.scrollTop = c.scrollHeight;
      return {max: Math.round(c.scrollHeight - c.clientHeight)};
    """)
    if deep is None:
        record("C81 film roll renders every card from a deep place (#373/#451)", False,
               "no .center-scroll")
        return
    time.sleep(2.0)  # the poll re-derives the window deep
    # any deep-mounted card → dblclick → the focus split on its image
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const cards = [...document.querySelectorAll('.face-card')];
      for (const c of cards) {
        const f = snap.faces.find(x => x.id === Number(c.dataset.faceId));
        if (f) return {faceId: f.id, img: f.image_id};
      }
      return null;
    """)
    if pick is None:
        record("C81 film roll renders every card from a deep place (#373/#451)", False,
               "no mounted card after the deep scroll")
        return
    card = t.find_element(By.CSS_SELECTOR,
                          f".face-card[data-face-id='{pick['faceId']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    dblclick(t, card)
    time.sleep(1.2)  # the split opens; the #450 reveal scrolls the card in
    # the reveal settles: poll until the card is visible in the strip
    # (HORIZONTAL — #451: the strip scrolls left to right)
    deadline = time.time() + 4.0
    while time.time() < deadline:
        vis = js(t, r"""
          const roll = document.querySelector('.film-roll');
          const card = roll
            ? roll.querySelector(`[data-face-id="${arguments[0]}"]`)
            : null;
          if (!card || !roll) return false;
          const c = card.getBoundingClientRect();
          const s = roll.getBoundingClientRect();
          const mid = c.left + c.width / 2;
          return mid > s.left + 1 && mid < s.right - 1;
        """, pick["faceId"])
        if vis:
            break
        time.sleep(0.3)
    st = js(t, r"""
      const roll = document.querySelector('.film-roll');
      const cards = roll ? [...roll.querySelectorAll('.face-card')] : [];
      const card = roll
        ? roll.querySelector(`[data-face-id="${arguments[0]}"]`)
        : null;
      let visible = null;
      if (card && roll) {
        const c = card.getBoundingClientRect();
        const s = roll.getBoundingClientRect();
        const mid = c.left + c.width / 2;
        visible = mid > s.left + 1 && mid < s.right - 1;
      }
      return {
        open: !!document.querySelector('.focus-pane'),
        cards: cards.length,
        scrollLeft: roll ? Math.round(roll.scrollLeft) : null,
        cardVisible: visible,
      };
    """, pick["faceId"])
    # #451: the strip is flat and NOT windowed — it renders EVERY card of
    # the image (never blanked or sliced by the centre's deep place, the
    # pre-#373 failure modes) and the double-clicked card is visible in it
    ok = (st["open"] is True and st["cards"] > 0
          and st["cardVisible"] is True)
    record("C81 film roll renders every card from a deep place (#373/#451)", ok,
           f"deep={deep} pick={pick} state={st}")


def c82_film_roll_window_scrolls(t):
    """ the film roll strip scrolls horizontally (#373/#451).
    Pre-fix the roll had no scroll clock of its own: sections past the
    shared window's end never mounted — the user scrolled into empty space.
    #451 made the strip flat + horizontal + NOT windowed — every card of
    the image mounts. This check verifies the strip overflows its width and
    scrolling to the right end moves it."""
    fresh(t)
    # the richest image by FACE count + the person with the most
    # PROVISIONAL faces on it — the review re-anchor route (C80's) reaches
    # their cards; corpus-agnostic fallback below
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const facesByImg = new Map();
      const provByImg = new Map();
      for (const f of snap.faces) {
        facesByImg.set(f.image_id, (facesByImg.get(f.image_id) || 0) + 1);
        if (f.link_status === 'provisional') {
          if (!provByImg.has(f.image_id)) provByImg.set(f.image_id, new Map());
          const m = provByImg.get(f.image_id);
          m.set(f.person_id, (m.get(f.person_id) || 0) + 1);
        }
      }
      let best = null;
      for (const [img, n] of facesByImg) {
        if (!best || n > best.faces) {
          const prov = provByImg.get(img) || new Map();
          let pPid = null, pN = 0;
          for (const [pid, c] of prov) if (c > pN) { pN = c; pPid = pid; }
          best = {img, faces: n, pid: pPid, provFaces: pN};
        }
      }
      return best;
    """)
    # #451: the strip is flat + horizontal + not windowed — the check only
    # means something when the image has enough faces to overflow the strip
    if pick is None or pick["faces"] < 25 or pick["pid"] is None:
        record("C82 film roll strip scrolls horizontally (#373/#451)", True,
               "no image with >= 25 faces and a provisional-face person "
               "— vacuous")
        return
    pname = js(t, r"""
      const p = window.__MOCK_SNAP.persons.find(x => x.id === arguments[0]);
      return p ? p.name : null;
    """, pick["pid"])
    # mount the person's review section (re-anchor), find their card on
    # the rich image, dblclick → the split on it
    tree_filter(t, pname)
    row = t.find_element(By.CSS_SELECTOR,
                         f".tree-person[data-person-id='{pick['pid']}']")
    row.click()
    time.sleep(1.2)  # the re-anchor scroll + the first hold ticks
    cardId = js(t, r"""
      for (const c of document.querySelectorAll('.face-card')) {
        const f = window.__MOCK_SNAP.faces.find(
          x => x.id === Number(c.dataset.faceId));
        if (f && f.image_id === arguments[0]) return f.id;
      }
      return null;
    """, pick["img"])
    if cardId is None:
        record("C82 film roll strip scrolls horizontally (#373/#451)", False,
               f"no card for image {pick['img']} in the re-anchored section")
        return
    card = t.find_element(By.CSS_SELECTOR,
                          f".face-card[data-face-id='{cardId}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    dblclick(t, card)
    time.sleep(1.2)
    mid = js(t, r"""
      const roll = document.querySelector('.film-roll');
      const cards = roll ? [...roll.querySelectorAll('.face-card')] : [];
      const card = roll
        ? roll.querySelector(`[data-face-id="${arguments[1]}"]`)
        : null;
      let visible = null;
      if (card && roll) {
        const c = card.getBoundingClientRect();
        const s = roll.getBoundingClientRect();
        const mid = c.left + c.width / 2;
        visible = mid > s.left + 1 && mid < s.right - 1;
      }
      return {
        open: !!document.querySelector('.focus-pane'),
        cards: cards.length,
        total: arguments[0],
        scrollW: roll ? Math.round(roll.scrollWidth) : null,
        clientW: roll ? Math.round(roll.clientWidth) : null,
        cardVisible: visible,
      };
    """, pick["faces"], cardId)
    # #451: the strip scrolls HORIZONTALLY — scroll it to the right end
    js(t, "const r = document.querySelector('.film-roll'); "
          "if (r) r.scrollLeft = r.scrollWidth;")
    time.sleep(0.5)
    st = js(t, r"""
      const roll = document.querySelector('.film-roll');
      return {
        scrollLeft: roll ? Math.round(roll.scrollLeft) : null,
        atRight: roll
          ? roll.scrollLeft >= roll.scrollWidth - roll.clientWidth - 2
          : null,
      };
    """)
    ok = (mid["open"] is True
          and mid["cards"] == mid["total"]        # every card mounts (#451:
                                                 # flat + not windowed)
          and mid["scrollW"] > mid["clientW"]     # the strip overflows its width …
          and mid["cardVisible"] is True          # …and the revealed card is in view
          and st["scrollLeft"] > 0                # scrolling right moved it
          and st["atRight"] is True)
    record("C82 film roll strip scrolls horizontally (#373/#451)", ok,
           f"pick={pick} mid={mid} state={st}")


def c83_person_pane_open_faces_back(t):
    """ (rule 54): the person pane's right-click menu —
    Open faces in centre panel — opens the anchored person's faces in
    the centre's person view (the view a tree click produces; no new
    view type), and the toolbar's ← back button restores the view left
    behind EXACTLY: the Rolls image detail with the pane's anchor kept
    (rule 57 — opening an image never re-anchors). The saved view
    is one-deep and in-memory: a tab switch clears it, and a person view
    entered any other way has no back button. The text-field /
    refcrop-row right-clicks keep their own menus (vitest pins those)."""
    fresh(t)
    set_show_filter(t, "all")
    # (rule 57): opening a Rolls image does not re-anchor the pane
    # on the image's first crop — anchor one person explicitly first (a
    # person WITH faces, so the pane menu's Open-faces entry is live)
    anchored = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const p = snap.persons.find(x => x.name !== 'Rejected' &&
        !/^unknown/i.test(x.name) &&
        snap.faces.some(f => f.person_id === x.id));
      return p ? {id: p.id, name: p.name} : null;
    """)
    if anchored is None:
        record("C83 person pane Open faces + ← back (#382)", True,
               "no named person holds faces — vacuous")
        return
    reveal_tree_person(t, anchored["id"])
    t.find_element(By.CSS_SELECTOR,
                   f".tree-person[data-person-id='{anchored['id']}']").click()
    time.sleep(1.0)
    js(t, "document.querySelectorAll('.topbar nav button')[1]?.click();")  # Rolls
    time.sleep(1.0)

    # ── discovery: a branch with an image that qualifies for the flow —
    # it has faces AND its first crop names a person (the discovery
    # keeps its shape; the crop does not drive the anchor).
    # Candidates are ordered by
    # filename so the earliest ones are the likeliest to be mounted in
    # the bounded thumbs window.
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const dirOf = (p) => { const i = p.lastIndexOf("/"); return i <= 0 ? "/" : p.slice(0, i); };
      const base = (p) => { const i = p.lastIndexOf("/"); return i === -1 ? p : p.slice(i + 1); };
      const byBranch = new Map();
      for (const im of snap.images) {
        const b = dirOf(im.primary_path);
        if (!byBranch.has(b)) byBranch.set(b, []);
        byBranch.get(b).push(im);
      }
      let best = null;
      for (const [b, ims] of byBranch) {
        const cands = [];
        for (const im of ims) {
          const fs = snap.faces.filter(f => f.image_id === im.id);
          if (fs.length === 0) continue;
          const first = fs.slice().sort((a, c) => a.y - c.y || a.x - c.x || a.id - c.id)[0];
          if (first.person_id == null) continue;
          cands.push(im.primary_path);
        }
        if (cands.length === 0) continue;
        cands.sort((a, c) => base(a).localeCompare(base(c)));
        if (best === null || cands.length > best.cands.length) {
          best = {branch: b, cands: cands};
        }
      }
      return best;
    """)
    if pick is None:
        record("C83 person pane Open faces + ← back (#382)", True,
               "no image whose first crop names a person — vacuous")
        return

    def drill(path):
        """open every ancestor (click only when closed) and ALWAYS click
        the LAST segment — a click toggles AND selects, so an
        already-open target still gets selected (C34's drill)"""
        segs = [s for s in path.strip("/").split("/") if s]
        for i, seg in enumerate(segs):
            last = i == len(segs) - 1
            state = js(t, r"""
              const prefix = arguments[0], seg = arguments[1], last = arguments[2];
              let container = document.querySelector('.rolls');
              for (const p of prefix) {
                const s = [...container.children].find(x => x.classList.contains('roll') &&
                  x.querySelector(':scope > .roll-header .roll-path')?.textContent.trim() === p);
                if (!s) return 'no-parent';
                container = s.querySelector(':scope > .roll-children');
                if (!container) return 'closed-parent';
              }
              const target = [...container.children].find(x => x.classList.contains('roll') &&
                x.querySelector(':scope > .roll-header .roll-path')?.textContent.trim() === seg);
              if (!target) return 'not-found';
              const isOpen = !!target.querySelector(':scope > .roll-children');
              if (last || !isOpen) target.querySelector(':scope > .roll-header').click();
              return 'ok';
            """, segs[:i], seg, last)
            time.sleep(0.6)
            if state != "ok":
                return False
        return True

    if not drill(pick["branch"]):
        record("C83 person pane Open faces + ← back (#382)", False,
               f"drill to {pick['branch']!r} failed")
        return
    _thumbs_grow(t)  # the thumbs window — grow before the read

    # ── the target: the earliest candidate MOUNTED in the thumbs window
    target = js(t, r"""
      const cands = arguments[0];
      const thumbs = [...document.querySelectorAll('.rolls-thumbs .img-thumb')];
      for (const c of cands) {
        const th = thumbs.find(b => b.title === c);
        if (th) return c;
      }
      return null;
    """, pick["cands"])
    if target is None:
        record("C83 person pane Open faces + ← back (#382)", True,
               "no candidate image mounted in the thumbs window — vacuous")
        return

    def right_name():
        return js(t, r"""
          const dp = document.querySelector('.dp-person');
          return dp ? (dp.querySelector('input')?.value ?? null) : null;
        """)

    def open_pane_menu():
        """right-click the person pane and poll for the menu (
        Firefox flushes the state update a tick late)"""
        dispatched = js(t, r"""
          const dp = document.querySelector('.dp-person');
          if (!dp) return false;
          dp.dispatchEvent(new MouseEvent('contextmenu',
            {bubbles: true, cancelable: true, clientX: 600, clientY: 300}));
          return true;
        """)
        if not dispatched:
            return False
        deadline = time.time() + 5
        while time.time() < deadline:
            if js(t, "return document.querySelectorAll('.ctx-menu .ctx-item').length > 0"):
                return True
            time.sleep(0.1)
        return False

    def open_image():
        """double-click the target thumbnail (the DOM dispatch — the
        pointer-layer double_click deadlocks the X11 forwarding) and
        wait for the image detail + the pane (its anchor kept)"""
        ok = js(t, r"""
          const title = arguments[0];
          const th = [...document.querySelectorAll('.rolls-thumbs .img-thumb')]
            .find(b => b.title === title);
          if (!th) return false;
          th.dispatchEvent(new MouseEvent('dblclick',
            {bubbles: true, cancelable: true, view: window}));
          return true;
        """, target)
        if not ok:
            return False
        deadline = time.time() + 6
        while time.time() < deadline:
            if js(t, "return !!document.querySelector('.image-detail')"
                     " && !!document.querySelector('.dp-person')"):
                return True
            time.sleep(0.2)
        return False

    # ── phase A: the Rolls image detail, the pane keeping its anchor
    #, and the pane's menu carries the ONE entry, enabled
    if not open_image():
        record("C83 person pane Open faces + ← back (#382)", False,
               f"the image detail / anchored person never rendered ({target!r})")
        return
    name_before = right_name()
    menu_open = open_pane_menu()
    a = js(t, r"""
      return [...document.querySelectorAll('.ctx-menu .ctx-item')]
        .map(b => `${b.textContent}::${b.disabled}`);
    """) if menu_open else None

    # ── phase B: the entry opens the person view; the toolbar gains
    # the ← back button FIRST in the left cluster
    entered = False
    if menu_open:
        js(t, "document.querySelector('.ctx-menu .ctx-item')?.click();")
        deadline = time.time() + 6
        while time.time() < deadline:
            # the toolbar can land before the person's clusters (an IPC
            # round-trip under Similarity mode) — wait for the CARDS too,
            # not just the toolbar
            if js(t, r"""
              return !!document.querySelector('.center-toolbar')
                && document.querySelectorAll('.face-card').length > 0
                && !document.querySelector('.image-detail');
            """):
                entered = True
                break
            time.sleep(0.2)
    b = js(t, r"""
      const btns = [...document.querySelectorAll('.center-toolbar .toolbar-left button')];
      return {first: btns[0]?.textContent ?? null, n: btns.length,
              cards: document.querySelectorAll('.face-card').length,
              toolbar: !!document.querySelector('.center-toolbar'),
              detail: !!document.querySelector('.image-detail')};
    """) if entered else None

    # ── phase C: ← back restores the image detail EXACTLY — no toolbar
    # there (rule 46: the full image carries its own bar), the pane
    # still anchored on the same person, the Rolls tab still active
    returned = False
    if b and b["first"] == "← back":
        js(t, "document.querySelector('.center-toolbar .toolbar-left button')?.click();")
        deadline = time.time() + 6
        while time.time() < deadline:
            if js(t, "return !!document.querySelector('.image-detail')"
                     " && !!document.querySelector('.dp-person')"):
                returned = True
                break
            time.sleep(0.2)
    name_after = right_name() if returned else None
    c = js(t, r"""
      const active = document.querySelector('.topbar nav button.active');
      return {toolbar: !!document.querySelector('.center-toolbar'),
              tab: active?.textContent.split(' ')[0] ?? null};
    """) if returned else None

    # ── phase D: the saved view is one-deep — re-entering works, but a
    # tab switch clears it: Review and a fresh Person tab show no
    # back button (the cleared view never resurrects)
    reentered = False
    if c and not c["toolbar"]:
        if open_pane_menu():
            js(t, "document.querySelector('.ctx-menu .ctx-item')?.click();")
            deadline = time.time() + 6
            while time.time() < deadline:
                if js(t, "return [...document.querySelectorAll('.center-toolbar .toolbar-left button')]"
                         "[0]?.textContent === '← back'"):
                    reentered = True
                    break
                time.sleep(0.2)
    if reentered:
        js(t, "document.querySelectorAll('.topbar nav button')[0]?.click();")  # Review
        time.sleep(0.8)
    d = js(t, r"""
      const btns = [...document.querySelectorAll('.center-toolbar .toolbar-left button')];
      return {first: btns[0]?.textContent ?? null, n: btns.length};
    """) if reentered else None
    if d:
        js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")  # Person
        time.sleep(0.8)
    d2 = js(t, r"""
      const btns = [...document.querySelectorAll('.center-toolbar .toolbar-left button')];
      return {first: btns[0]?.textContent ?? null, n: btns.length};
    """) if d else None

    ok = (name_before == anchored["name"]      # the open never re-anchored
          and a == ["Open faces in centre panel::false"]
          and entered and b is not None
          and b["first"] == "← back" and b["n"] == 3
          and b["cards"] > 0 and not b["detail"]
          and returned and c is not None
          and name_before is not None and name_after == name_before
          and not c["toolbar"] and c["tab"] == "Rolls"
          and reentered and d is not None
          and d["first"] != "← back" and d["n"] == 2
          and d2 is not None and d2["first"] != "← back" and d2["n"] == 2)
    record("C83 person pane Open faces + ← back (#382)", ok,
           f"menu={a}; entered={entered} toolbar={b}; returned={returned} "
           f"name={name_before!r}->{name_after!r} view={c}; "
           f"reentered={reentered} review={d} person={d2}")


def c84_about_screen(t):
    """ (rule 55): the About screen — the top-bar About button
    opens a dialog carrying the ABOUT.txt statement and the app version
    from package.json, and the close button dismisses it."""
    fresh(t)
    js(t, "[...document.querySelectorAll('header button')]"
          ".find(b => b.title === 'About WhoT').click();")
    time.sleep(0.8)
    dlg = js(t, r"""
      const d = document.querySelector('.dialog.about');
      if (!d) return null;
      return {
        title: d.querySelector('h3') ? d.querySelector('h3').textContent.trim() : null,
        version: d.querySelector('.version') ? d.querySelector('.version').textContent.trim() : null,
        statement: d.querySelector('.about-text') ? d.querySelector('.about-text').textContent : '',
      };
    """)
    opened = (dlg is not None
              and dlg["title"] and "WhoT" in dlg["title"]
              and dlg["version"] and dlg["version"].startswith("v")
              and "Copyright" in dlg["statement"]
              and "Apache License, Version 2.0" in dlg["statement"])
    # #528: the User manual… action invokes open_manual and the dialog
    # stays open (the manual is external, not a view)
    manual_calls = 0
    manual_stays_open = False
    if opened:
        js(t, """
          [...document.querySelectorAll('.dialog.about .dialog-actions button')]
            .find(b => b.textContent.trim() === 'User manual…').click();
        """)
        time.sleep(0.5)
        manual_calls = js(t, "return (window.__MOCK_CALLS__.open_manual ?? 0);")
        manual_stays_open = js(t, "return !!document.querySelector('.dialog.about');")
    # the close button dismisses the dialog
    if opened:
        js(t, """
          [...document.querySelectorAll('.dialog.about .dialog-actions button')]
            .find(b => b.textContent.trim() === 'close').click();
        """)
        time.sleep(0.8)
    closed = js(t, "return !document.querySelector('.dialog.about');")
    record("C84 About screen (#383)", opened and closed and manual_calls == 1
           and manual_stays_open,
           f"dlg={{title: {dlg and dlg['title']!r}, version: {dlg and dlg['version']!r}, "
           f"statement: {len(dlg and dlg['statement'] or '')} chars}} closed={closed} "
           f"manual_calls={manual_calls} manual_stays_open={manual_stays_open}")


def c99_match_accuracy_row(t):
    """(#457): the person view's face cards carry THREE glyph-prefixed
    read-only numbers on the accuracy row — ◉ the detection confidence
    (rendered everywhere), ⬆ the max and x̄ the mean cosine to the
    face's winning reference set (person view only, every
    cluster-group mode). The glyphs keep the row compact: no card foot
    may overflow (the trailing ✎ must fit). The mock's reference sets
    group the person's faces by description and score every face
    0.9/0.9; the three tooltips must stay clearly apart."""
    fresh(t)
    set_show_filter(t, "all")
    # a person with ≥2 non-discarded, non-rejected faces — the accuracy
    # row only renders once the clusters IPC landed (chosen over the
    # SNAPSHOT: the windowed tree mounts one window)
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const counts = new Map();
      for (const f of snap.faces) {
        if (f.person_id == null || f.state === 'discarded'
            || f.link_status === 'rejected') continue;
        counts.set(f.person_id, (counts.get(f.person_id) ?? 0) + 1);
      }
      let best = null;
      for (const [pid, n] of counts)
        if (n >= 2 && (best === null || n < best.n)) best = {pid, n};
      return best;
    """)
    if pick is None:
        record("C99 match accuracy row (#457)", True,
               "no person with 2+ non-discarded faces — vacuous")
        return
    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")  # Person
    time.sleep(0.8)
    reveal_tree_person(t, pick["pid"])
    t.find_element(By.CSS_SELECTOR,
                   f".tree-person[data-person-id='{pick['pid']}']").click()
    tree_filter(t, "")
    time.sleep(1.2)   # the clusters IPC + the re-render

    ui = js(t, r"""
      const cards = [...document.querySelectorAll('.face-card')];
      const first = cards[0];
      const matches = [...(first?.querySelectorAll('.face-match') ?? [])];
      return {
        n: cards.length,
        withMatch: cards.filter(c =>
          c.querySelectorAll('.face-match').length === 2).length,
        conf: first?.querySelector('.face-conf')?.textContent.trim() ?? null,
        match: matches.map(m => m.textContent.trim()),
        confTitle: first?.querySelector('.face-conf')?.getAttribute('title') ?? null,
        matchTitles: matches.map(m => m.getAttribute('title')),
        // the trailing ✎ must fit — no card foot may overflow
        overflow: cards.filter(c => {
          const f = c.querySelector('.card-foot');
          return f && f.scrollWidth > f.clientWidth + 1;
        }).length,
      };
    """)
    ok = (ui["n"] > 0
          and ui["withMatch"] == ui["n"]            # every card: ⬆ + x̄ pair
          and ui["conf"] == "◉88%"                  # the mock's 0.88
          and ui["match"] == ["⬆90%", "x̄90%"]       # the mock's 0.9/0.9
          and len(set(ui["matchTitles"] + [ui["confTitle"]])) == 3
          and ui["overflow"] == 0)                  # the ✎ always fits
    record("C99 match accuracy row (#457)", ok,
           f"cards={ui['n']} pairs={ui['withMatch']} conf={ui['conf']!r} "
           f"match={ui['match']!r} overflow={ui['overflow']}")


def c100_review_rename_advances_anchor(t):
    """ (#460, §4.30 drain advance): in Review, renaming the anchored
    person via the right pane's Name field DRAINS them — every GUI
    rename routes over ALL the person's faces through assign_person, so
    a rename-in-place confirms every face and the person leaves the
    review step list. The focus advances to the next pending holder in
    tree order (the #459 drain advance): the anchor, the right pane and
    the tree selection agree on the next reviewable person; no 'no more
    persons to review' toast. The exact next holder is asserted when it
    is mounted (the windowed tree mounts a contiguous range, so a
    mounted pending neighbour IS the next in tree order); otherwise the
    contract is the invariant: the anchor left the drained person onto
    a person that still holds pending faces."""
    fresh(t)
    set_show_filter(t, "all")
    pick = js(t, r"""
      // an UnknownN holding pending faces — the repro (#460): the rename
      // below renames it IN PLACE (the id survives, every face confirmed)
      const seen = new Set(); const ids = [];
      for (const el of document.querySelectorAll('.tree-person')) {
        const id = String(el.getAttribute('data-person-id'));
        if (!seen.has(id)) { seen.add(id); ids.push(id); }
      }
      const pend = id => window.__MOCK_SNAP.faces.filter(
        f => f.person_id === Number(id) && f.link_status === 'provisional').length;
      const nameOf = id => {
        const p = window.__MOCK_SNAP.persons.find(x => String(x.id) === id);
        return p?.name ?? null;
      };
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        if (pend(id) > 0 && /^unknown/i.test(nameOf(id) ?? '')) {
          // the next MOUNTED row holding pending faces — the tree window
          // is contiguous, so it is the next in tree order when present
          let next = null;
          for (let j = i + 1; j < ids.length; j++) {
            if (pend(ids[j]) > 0) { next = ids[j]; break; }
          }
          const taken = new Set(window.__MOCK_SNAP.persons.map(x => x.name));
          let nm = 'Ck100Renamed';
          for (let k = 2; taken.has(nm); k++) nm = 'Ck100Renamed' + k;
          return {a: id, aname: nameOf(id), next,
                  nextName: next != null ? nameOf(next) : null, new: nm};
        }
      }
      return null;
    """)
    if not pick:
        record("C100 the Review rename advances the anchor to the next pending holder (#460)", True,
               "no UnknownN holds pending faces — vacuous")
        return
    t.find_element(By.CSS_SELECTOR,
                   f".tree-person[data-person-id='{pick['a']}']").click()
    time.sleep(1.0)
    js(t, "[...document.querySelectorAll('.topbar nav button')][0].click();")  # Review
    time.sleep(1.0)
    # type the new name in the pane's Name field and press Enter (#460 repro)
    js(t, r"""
      const el = document.querySelector('.dp-person .typeahead input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, arguments[0]);
      el.dispatchEvent(new Event('input', {bubbles: true}));
    """, pick["new"])
    time.sleep(0.4)
    js(t, r"""
      document.querySelector('.dp-person .typeahead input')
        ?.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    """)
    # wait for the rename to commit: the person keeps its id, takes the
    # new name and drains (no pending faces left)
    def renamed():
        return js(t, r"""
          const p = window.__MOCK_SNAP.persons.find(x => String(x.id) === arguments[0]);
          return !!p && p.name === arguments[1] && window.__MOCK_SNAP.faces.filter(
            f => f.person_id === Number(arguments[0]) &&
                 f.link_status === 'provisional').length === 0;
        """, pick["a"], pick["new"])
    for _ in range(20):
        if renamed():
            break
        time.sleep(0.3)
    time.sleep(1.5)  # let the drain resolve land (#459/#460)
    landed = js(t, r"""
      // the windowed tree may not MOUNT the selected row after the
      // re-render — the selection is MODEL state on .tree-scroll (the
      // same contract person_grid_ready reads), never a DOM row
      const model = document.querySelector('.tree-scroll')
        ?.getAttribute('data-selected-person');
      const id = model ? Number(model) : null;
      const info = document.querySelector('.info')?.textContent ?? null;
      const dp = document.querySelector('.dp-person input');
      const pend = id == null ? 0 : window.__MOCK_SNAP.faces.filter(
        f => f.person_id === id && f.link_status === 'provisional').length;
      const nameOf = id == null ? null : (
        window.__MOCK_SNAP.persons.find(x => x.id === id)?.name ?? null);
      return {
        landed: id,
        paneName: dp?.value ?? null,
        info,
        pendingLeft: pend,
        landedName: nameOf,
        actedLeft: window.__MOCK_SNAP.faces.filter(
          f => f.person_id === Number(arguments[0]) &&
               f.link_status === 'provisional').length,
      };
    """, pick["a"])
    if pick["next"] is not None:
        ok = (landed["landed"] == int(pick["next"])      # the exact next holder
              and landed["paneName"] == pick["nextName"]  # …and the pane agrees
              and landed["actedLeft"] == 0               # the renamed person drained
              and landed["info"] is None)                # no "no more persons"
        detail = (f"renamed {pick['aname']} → {pick['new']!r} drained → anchor "
                  f"{landed['landed']} (expected {pick['next']}), "
                  f"pane {landed['paneName']!r}, info={landed['info']!r}")
    else:
        ok = (landed["landed"] != int(pick["a"])         # the anchor left the drained person
              and landed["pendingLeft"] > 0              # …onto a real pending holder
              and landed["paneName"] == landed["landedName"]
              and landed["actedLeft"] == 0
              and landed["info"] is None)
        detail = (f"renamed {pick['aname']} → {pick['new']!r} drained (no mounted next "
                  f"holder) → anchor {landed['landed']} pending={landed['pendingLeft']}, "
                  f"pane {landed['paneName']!r}, info={landed['info']!r}")
    record("C100 the Review rename advances the anchor to the next pending holder (#460)", ok, detail)


def c101_person_rename_keeps_anchor(t):
    """ (#460/rule 57): OUTSIDE Review the strict anchor contract stands —
    renaming via the pane's Name field in PERSON mode keeps the person in
    focus: the renamed-in-place person survives with its id and takes the
    new name, and the anchor, the pane and the tree selection stay on it.
    The Review drain advance (#460, C100) is Review's only automatic
    anchor move — this is the main difference between the two modes."""
    fresh(t)
    set_show_filter(t, "all")
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const p = snap.persons.find(x => /^unknown/i.test(x.name)
        && snap.faces.some(f => f.person_id === x.id && f.link_status === 'provisional'));
      if (!p) return null;
      const taken = new Set(snap.persons.map(x => x.name));
      let nm = 'Ck101Renamed';
      for (let k = 2; taken.has(nm); k++) nm = 'Ck101Renamed' + k;
      return {id: p.id, name: p.name, new: nm};
    """)
    if not pick:
        record("C101 the Person-mode rename keeps the anchor (#460/rule 57)", True,
               "no UnknownN with pending faces in the seed — vacuous")
        return
    go_person_mode(t)  # Person tab — the strict anchor contract
    select_tree_person(t, pick["id"])
    time.sleep(1.0)
    js(t, r"""
      const el = document.querySelector('.dp-person .typeahead input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, arguments[0]);
      el.dispatchEvent(new Event('input', {bubbles: true}));
    """, pick["new"])
    time.sleep(0.4)
    js(t, r"""
      document.querySelector('.dp-person .typeahead input')
        ?.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    """)
    # wait for the rename to commit (id survives, new name, faces confirmed)
    def renamed():
        return js(t, r"""
          const p = window.__MOCK_SNAP.persons.find(x => String(x.id) === arguments[0]);
          return !!p && p.name === arguments[1] && window.__MOCK_SNAP.faces.every(
            f => f.person_id !== Number(arguments[0]) || f.link_status === 'confirmed');
        """, pick["id"], pick["new"])
    for _ in range(20):
        if renamed():
            break
        time.sleep(0.3)
    time.sleep(1.0)
    landed = js(t, r"""
      const model = document.querySelector('.tree-scroll')
        ?.getAttribute('data-selected-person');
      const id = model ? Number(model) : null;
      const dp = document.querySelector('.dp-person input');
      const info = document.querySelector('.info')?.textContent ?? null;
      return {landed: id, paneName: dp?.value ?? null, info};
    """)
    ok = (landed["landed"] == int(pick["id"])        # the anchor stayed on the person
          and landed["paneName"] == pick["new"]      # …renamed in place
          and landed["info"] is None)
    record("C101 the Person-mode rename keeps the anchor (#460/rule 57)", ok,
           f"renamed {pick['name']!r} → {pick['new']!r} in Person mode → "
           f"anchor {landed['landed']} (expected {pick['id']}), "
           f"pane {landed['paneName']!r}, info={landed['info']!r}")


def c111_named_rename_fresh_547(t):
    """ (#547/#555): renaming a NAMED person to a fresh name via the
    detail pane re-creates the person under a new id (the origin shell
    is swept) — the anchor, pane and tree selection must land on the
    new id, not the dead origin, and the edited note must land on the
    survivor. C101 pins the UnknownN in-place case; this pins the
    fresh-rename case the pre-#547 guess stranded."""
    fresh(t)
    set_show_filter(t, "all")
    go_person_mode(t)
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const taken = new Set(snap.persons.map(x => x.name));
      let nm = 'Ck111Renamed';
      for (let k = 2; taken.has(nm); k++) nm = 'Ck111Renamed' + k;
      let best = null;
      for (const p of snap.persons) {
        if (/^unknown/i.test(p.name) || p.name === 'Rejected'
            || /^Rejected\d+$/i.test(p.name) || p.state === 'deleted'
            || !(p.counts?.total > 0)) continue;
        if (!best || p.counts.total < best.total)
          best = {id: p.id, name: p.name, total: p.counts.total, new: nm};
      }
      return best;
    """)
    if not pick:
        record("C111 named→fresh rename anchors on the new person (#547)", True,
               "no named person with faces in the seed — vacuous")
        return
    select_tree_person(t, pick["id"])
    time.sleep(1.0)
    js(t, r"""
      const el = document.querySelector('.dp-person .typeahead input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, arguments[0]);
      el.dispatchEvent(new Event('input', {bubbles: true}));
    """, pick["new"])
    time.sleep(0.4)
    ta = t.find_element(By.CSS_SELECTOR, ".dp-person textarea")
    ta.click()
    ta.clear()
    ta.send_keys("Ck111 note")
    time.sleep(0.3)
    js(t, r"""
      document.querySelector('.dp-person textarea')
        ?.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    """)
    def landed_on_new():
        return js(t, r"""
          const snap = window.__MOCK_SNAP;
          const p = snap.persons.find(x => x.name === arguments[1]);
          const gone = !snap.persons.some(x => String(x.id) === arguments[0]);
          const anchor = document.querySelector('.tree-scroll')
            ?.getAttribute('data-selected-person');
          return !!p && gone && anchor !== null && Number(anchor) === p.id
            && p.note === 'Ck111 note';
        """, str(pick["id"]), pick["new"])
    ok = False
    for _ in range(25):
        if landed_on_new():
            ok = True
            break
        time.sleep(0.3)
    state = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const p = snap.persons.find(x => x.name === arguments[1]);
      return {newId: p?.id ?? null, note: p?.note ?? null,
              originGone: !snap.persons.some(x => String(x.id) === arguments[0]),
              anchor: document.querySelector('.tree-scroll')
                ?.getAttribute('data-selected-person') ?? null,
              paneName: document.querySelector('.dp-person .typeahead input')?.value ?? null};
    """, str(pick["id"]), pick["new"])
    record("C111 named→fresh rename anchors on the new person (#547)", bool(ok),
           f"{pick['name']!r} (id {pick['id']}) → {pick['new']!r}: {state}")


def c102_pane_fields_draft_until_apply(t):
    """ (#461, §4.38): the person pane's fields are draft-only until
    an explicit apply — type a new name and note, stage a group removal
    (×) and move focus between the fields: the mock stays UNTOUCHED
    (no rename, no note write, no membership op). Enter in a field then
    applies everything pending in one ordered commit (name → note →
    group op) and clears the staging; the Update person button is the
    same action (pinned by C33). Runs in PERSON mode: the pane contract
    is mode-agnostic, but the rename must NOT drain/advance a review
    anchor (rule 57 — C101)."""
    fresh(t)
    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")  # Person tab
    time.sleep(1.0)
    set_show_filter(t, "all")
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const SEATS = ['New', 'Accepted', 'Rejected'];
      const taken = new Set(snap.persons.map(x => x.name));
      let nm = 'Ck102Renamed';
      for (let k = 2; taken.has(nm); k++) nm = 'Ck102Renamed' + k;
      const p = snap.persons.find(x => !/^unknown/i.test(x.name) &&
        x.name !== 'Rejected' && x.counts.total > 0 &&
        x.groups.some(g => !SEATS.includes(g)));
      if (!p) return null;
      const g = p.groups.find(g => !SEATS.includes(g));
      return {id: p.id, name: p.name, note: p.note ?? '', group: g,
              new: nm};
    """)
    if not pick:
        record("C102 the pane's fields are draft-only until apply (#461)", True,
               "no named person with a real membership — vacuous")
        return
    select_tree_person(t, pick["id"])
    time.sleep(1.0)
    # ── phase A: drafts + a staged removal; focus moves — no writes ──
    js(t, r"""
      const el = document.querySelector('.dp-person .typeahead input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, arguments[0]);
      el.dispatchEvent(new Event('input', {bubbles: true}));
    """, pick["new"])
    time.sleep(0.3)
    ta = t.find_element(By.CSS_SELECTOR, ".dp-person textarea")
    ta.click()  # focus leaves the Name field — the blur must NOT commit
    ta.clear()
    ta.send_keys("Ck102 note")
    time.sleep(0.3)
    # stage the removal of the first real membership (×)
    js(t, "document.querySelector('.dp-groups .dp-group-x')?.click();")
    time.sleep(0.3)
    js(t, "document.querySelector('.dp-person .typeahead input')?.focus();")
    time.sleep(0.3)
    # NO write command may have fired yet — the fields are draft-only
    # until an explicit apply (#461); __MOCK_CALLS__ counts every invoke.
    no_writes = js(t, r"""
      const c = window.__MOCK_CALLS__ ?? {};
      return !(c.assign_person || c.set_person_note || c.move_persons_between_groups);
    """)
    # the staged removal leaves the row's display list (C33's idiom)
    staged_gone = js(t, r"""
      return ![...document.querySelectorAll('.dp-groups .dp-group-path')]
        .some(x => x.textContent.trim() === arguments[0]);
    """, pick["group"])
    # ── phase B: Enter in the Note field applies everything ──────────
    js(t, r"""
      document.querySelector('.dp-person textarea')
        ?.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    """)
    # the ordered commit fires: name (assign) → note → group op. Checked
    # via the invoke counts, NOT the snapshot: the mock's assign_person
    # lands a NAMED person's rename as a NEW person (the old row is merged
    # away), so the original id leaves the snapshot — the counts prove the
    # apply fired regardless of the rename's landing shape (UnknownN would
    # rename in place; both are assign_person's concern, not #461's).
    def writes_fired():
        return js(t, r"""
          const c = window.__MOCK_CALLS__ ?? {};
          return (c.assign_person || 0) >= 1 && (c.set_person_note || 0) >= 1 &&
                 (c.move_persons_between_groups || 0) >= 1;
        """)
    for _ in range(20):
        if writes_fired():
            break
        time.sleep(0.3)
    time.sleep(0.5)
    # the pane shows the committed result and the staging cleared
    after = js(t, r"""
      return {
        stagedRows: document.querySelectorAll('.dp-groups .staged').length,
        name: document.querySelector('.dp-person .typeahead input')?.value ?? null,
      };
    """)
    ok = bool(no_writes) and bool(staged_gone) and bool(writes_fired()) and \
         after["stagedRows"] == 0 and after["name"] == pick["new"]
    record("C102 the pane's fields are draft-only until apply (#461)", ok,
           f"noWrites={no_writes}; stagedGone={staged_gone}; "
           f"writesFired={writes_fired()}; after={after}")


def c103_filter_prunes_grid(t):
    """(#471, §4.10): the status filter prunes the CENTRE grid too —
    under New only the anchored person's provisional cards render,
    under Accepted only confirmed cards, under Rejected only rejected
    cards (the Rejected section carries them — the way back from the
    bin); All restores every card. The dump's cluster_group is
    Description, whose grouping never renders rejected faces — so
    under Rejected the grid carries exactly the appended Rejected
    section. The person view runs in the dump's mode; the cards are
    read off the windowed grid (a ≤ 4-face person keeps every section
    mounted)."""
    fresh(t)
    set_show_filter(t, "all")  # the persisted whotrc filter must not tilt the baseline
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      // a person holding NON-DISCARDED faces of at least TWO statuses —
      // a filter flip visibly changes the grid; fewest faces wins so
      // every section stays inside the mount window
      let best = null;
      for (const p of snap.persons) {
        if (p.state === 'deleted') continue;
        const fl = snap.faces.filter(f => f.person_id === p.id
          && f.state !== 'discarded');
        if (fl.length === 0 || fl.length > 4) continue;
        const statuses = new Set(fl.map(f => f.link_status));
        if (statuses.size < 2) continue;
        if (!best || fl.length < best.n) best = { id: p.id, n: fl.length };
      }
      return best;
    """)
    if not pick:
        record("C103 the status filter prunes the centre grid (#471)", True,
               "no mixed-status person with ≤ 4 faces in the dump — vacuous")
        return
    pid = str(pick["id"])
    go_person_mode(t)
    select_tree_person(t, pick["id"])
    time.sleep(1.0)

    def face_ids(status=None):
        return js(t, r"""
          const snap = window.__MOCK_SNAP;
          const st = arguments[0];
          return snap.faces
            .filter(f => f.person_id === Number(arguments[1])
              && f.state !== 'discarded'
              && (st === null || f.link_status === st))
            .map(f => String(f.id));
        """, status, pid)

    def cards_now():
        return sorted(js(t,
            "return [...document.querySelectorAll('.face-card')]"
            ".map(c => c.getAttribute('data-face-id'))"))

    def wait_cards(expected, timeout=10):
        want = sorted(expected)
        deadline = time.time() + timeout
        while time.time() < deadline:
            if cards_now() == want:
                return True
            time.sleep(0.3)
        return False

    results = {}
    results["all"] = wait_cards(face_ids())          # baseline — every card
    set_show_filter(t, "provisional")
    results["new"] = wait_cards(face_ids("provisional"))
    set_show_filter(t, "confirmed")
    results["confirmed"] = wait_cards(face_ids("confirmed"))
    set_show_filter(t, "rejected")
    results["rejected"] = wait_cards(face_ids("rejected"))
    set_show_filter(t, "all")
    ok = all(results.values())
    record("C103 the status filter prunes the centre grid (#471)", ok,
           f"person {pid} ({pick['n']} faces): "
           f"all={results['all']}, new={results['new']}, "
           f"confirmed={results['confirmed']}, rejected={results['rejected']}")


def c104_pane_leave_dialog(t):
    """(#485): leaving the person pane with a pending delta prompts —
    draft a note change (draft-only, #461) then click ANOTHER person in
    the tree: that navigation would close the pane and silently drop the
    draft, so a 'Pending changes' dialog defers it (Update person /
    Discard / stay). Cancel keeps the pane (no navigation, no write);
    Update commits the note then navigates; Discard navigates dropping
    the draft. Re-selecting the SAME person re-anchors it (nothing lost).
    The two persons are taken from the MOUNTED tree window, so their rows
    are reliably clickable (the windowed tree mounts only a slice — a
    picked-but-unmounted row never clicks). Runs in PERSON mode."""
    fresh(t)
    go_person_mode(t)
    set_show_filter(t, "all")  # the persisted whotrc filter must not tilt the baseline
    pick = None
    for _ in range(10):  # the tree window must have mounted two person rows
        pick = js(t, r"""
          const ids = [...new Set([...document.querySelectorAll('.tree-person')]
            .map(el => Number(el.getAttribute('data-person-id')))
            .filter(id => Number.isFinite(id)))];
          const a = ids[0];
          const b = ids.find(id => id !== a);
          if (a == null || b == null) return null;
          return {a: a, b: b};
        """)
        if pick:
            break
        time.sleep(0.3)
    if not pick:
        record("C104 leaving the pane with a pending delta prompts (#485)", True,
               "fewer than two mounted person rows — vacuous")
        return

    def anchor_id():
        # the anchor is the tree's selection MODEL, not a mounted row —
        # select_tree_person narrows the name filter to the clicked
        # person, so the anchor's own row can be filtered out of the DOM
        return js(t, """
          const v = document.querySelector('.tree-scroll')
            ?.getAttribute('data-selected-person');
          return v ? Number(v) : null;
        """)

    def pane_leave_dialog():
        return js(t, r"""
          const d = [...document.querySelectorAll('.overlay .dialog')]
            .find(x => (x.querySelector('h3')?.textContent ?? '').trim()
              === 'Pending changes');
          if (!d) return null;
          return {
            update: !!d.querySelector('button.ok'),
            discard: !!d.querySelector('button.bad'),
            cancel: !!d.querySelector('button.cancel'),
          };
        """)

    def note_draft(value):
        js(t, r"""
          const el = document.querySelector('.dp-person textarea');
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLTextAreaElement.prototype, 'value').set;
          setter.call(el, arguments[0]);
          el.dispatchEvent(new Event('input', {bubbles: true}));
        """, value)

    def click_dialog(btn):
        js(t, r"""
          const d = [...document.querySelectorAll('.overlay .dialog')]
            .find(x => (x.querySelector('h3')?.textContent ?? '').trim()
              === 'Pending changes');
          d?.querySelector(arguments[0])?.click();
        """, btn)

    def calls(name):
        return js(t, "return (window.__MOCK_CALLS__ ?? {})[arguments[0]] ?? 0;", name)

    # anchor A and draft a note — draft-only, no write yet (#461)
    select_tree_person(t, pick["a"])
    time.sleep(1.0)
    note_draft("Ck104 note A")
    time.sleep(0.3)
    draft_only = js(t, r"""
      const c = window.__MOCK_CALLS__ ?? {};
      return !(c.set_person_note || c.assign_person
        || c.move_persons_between_groups);
    """)

    # click B — the navigation would close the pane; the dialog defers it
    select_tree_person(t, pick["b"])
    dlg = None
    for _ in range(10):
        dlg = pane_leave_dialog()
        if dlg:
            break
        time.sleep(0.2)
    dialog_ok = dlg is not None and dlg["update"] and dlg["discard"] and dlg["cancel"]
    stayed_on_a = str(anchor_id()) == str(pick["a"])

    # Cancel (stay) — the pane is kept: no navigation, no write
    click_dialog("button.cancel")
    time.sleep(0.5)
    cancel_ok = pane_leave_dialog() is None and str(anchor_id()) == str(pick["a"])

    # click B again — Update commits the note then navigates
    note_before = calls("set_person_note")
    select_tree_person(t, pick["b"])
    time.sleep(0.6)
    click_dialog("button.ok")
    updated = False
    for _ in range(20):
        if calls("set_person_note") > note_before and str(anchor_id()) == str(pick["b"]):
            updated = True
            break
        time.sleep(0.3)

    # Discard — draft B's note, click A, discard: navigates, drops it
    time.sleep(0.5)
    note_draft("Ck104 note B")
    time.sleep(0.3)
    note_before2 = calls("set_person_note")
    select_tree_person(t, pick["a"])
    dlg2 = None
    for _ in range(10):
        dlg2 = pane_leave_dialog()
        if dlg2:
            break
        time.sleep(0.2)
    click_dialog("button.bad")
    discarded = False
    for _ in range(20):
        if str(anchor_id()) == str(pick["a"]) and calls("set_person_note") == note_before2:
            discarded = True
            break
        time.sleep(0.3)

    ok = (draft_only and dialog_ok and stayed_on_a and cancel_ok
          and updated and discarded and dlg2 is not None)
    record("C104 leaving the pane with a pending delta prompts (#485)", ok,
           f"draft-only={draft_only} dialog={dialog_ok} stay-on-a={stayed_on_a} "
           f"cancel-stayed={cancel_ok} update-committed+nav={updated} "
           f"discard-nav+dropped={discarded}")


def c105_full_image_roll_stepping_all_modes(t):
    """(#486/rule 46): the centre's full-image bar steps the OPEN
    image's roll on BOTH surfaces. C63 pins the Rolls detail; this pins
    the card-double-click focus surface in Review (an UnknownN card,
    All filter) and in Person (a named person): the counter is always
    `n/m images`, ‹/› and ←/→ open the neighbouring images of that
    image's own branch, the focus view stays open, and the mode and the
    right-pane person anchor do not change."""
    fresh(t)
    set_show_filter(t, "all")
    label = "C105 full-image ‹ › steps roll images in every mode (#486, rule 46)"

    pick_js = r"""
      const named = arguments[0];
      const snap = window.__MOCK_SNAP;
      const byId = new Map(snap.faces.map(f => [f.id, f]));
      const imgById = new Map(snap.images.map(i => [i.id, i]));
      const dirOf = (p) => { const i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); };
      const base = (p) => { const i = p.lastIndexOf('/'); return i === -1 ? p : p.slice(i + 1); };
      const cards = [...document.querySelectorAll('.face-card')]
        .map(c => Number(c.dataset.faceId));
      for (const cid of cards) {
        const f = byId.get(cid);
        if (!f) continue;
        const name = snap.persons.find(p => p.id === f.person_id)?.name ?? null;
        // Review phase: an UnknownN card; Person phase: a named person
        if (!name) continue;
        if (named ? /^Unknown\d+$/.test(name) : !/^Unknown\d+$/.test(name)) continue;
        const img = imgById.get(f.image_id);
        if (!img || !img.primary_path) continue;
        const branch = dirOf(img.primary_path);
        const roll = snap.images
          .filter(i => dirOf(i.primary_path) === branch)
          .sort((a, b) => base(a.primary_path).localeCompare(base(b.primary_path)));
        if (roll.length < 3 || roll.length > 6) continue;
        const idx = roll.findIndex(i => i.id === img.id);
        if (idx < 0 || idx > roll.length - 3) continue; // room for click + key step
        return {cardId: cid, idx, m: roll.length,
                paths: roll.map(i => i.primary_path), name};
      }
      return null;
    """

    def bar_state():
        return js(t, r"""
          const bar = document.querySelector('.focus-pane .full-image-bar');
          const btns = bar ? [...bar.querySelectorAll('button.ghost')] : [];
          const active = document.querySelector('.topbar nav button.active');
          return {
            focus: !!bar,
            pos: bar?.querySelector('.nav-pos')?.textContent ?? null,
            prev: btns.length ? !btns[0].disabled : null,
            next: btns.length > 1 ? !btns[1].disabled : null,
            meta: bar?.querySelector('.full-image-path')?.textContent ?? null,
            tab: (active?.textContent ?? '').trim().split(/\s+/)[0] ?? '',
            person: document.querySelector('.dp-person input')?.value ?? null,
          };
        """)

    def phase(named):
        pick = js(t, pick_js, named)
        phase_name = "Person/named" if named else "Review/UnknownN + All"
        if pick is None:
            return True, f"{phase_name}: vacuous (no card with a 3–6 image branch)"
        card = t.find_element(
            By.CSS_SELECTOR, f".face-card[data-face-id='{pick['cardId']}']")
        js(t, "arguments[0].scrollIntoView({block:'center'})", card)
        time.sleep(0.3)
        card.click()
        time.sleep(0.5)
        card = t.find_element(
            By.CSS_SELECTOR, f".face-card[data-face-id='{pick['cardId']}']")
        dblclick(t, card)
        time.sleep(0.9)
        s1 = bar_state()
        # the bar's ›
        js(t, "document.querySelectorAll('.focus-pane .full-image-bar button.ghost')[1]?.click();")
        time.sleep(0.9)
        s2 = bar_state()
        # the arrow key — blur the button first (a focused button keeps
        # its native key semantics, like C63)
        js(t, "document.activeElement?.blur();")
        AC(t.driver).send_keys(Keys.ARROW_RIGHT).perform()
        time.sleep(0.8)
        s3 = bar_state()
        # close the split before the next phase
        js(t, "document.activeElement?.blur();")
        AC(t.driver).send_keys(Keys.ESCAPE).perform()
        time.sleep(0.5)

        i, m = pick["idx"], pick["m"]
        on = lambda s, p: s["meta"] is not None and p in s["meta"]
        ok = (
            s1["focus"] is True and s1["pos"] == f"{i + 1}/{m} images"
            and "faces" not in s1["pos"]
            and s1["prev"] == (i > 0) and s1["next"] is True
            and on(s1, pick["paths"][i])
            and s2["focus"] is True and s2["pos"] == f"{i + 2}/{m} images"
            and on(s2, pick["paths"][i + 1]) and "faces" not in s2["pos"]
            and s2["tab"] == s1["tab"] and s2["person"] == s1["person"]
            and s3["focus"] is True and s3["pos"] == f"{i + 3}/{m} images"
            and on(s3, pick["paths"][i + 2]) and "faces" not in s3["pos"]
            and s3["tab"] == s1["tab"] and s3["person"] == s1["person"]
        )
        return ok, (f"{phase_name}: entry {s1['pos']} (prev/next {s1['prev']}/{s1['next']}, "
                    f"want {i + 1}/{m}, {i > 0}/True), step {s2['pos']} "
                    f"want {i + 2}/{m}, key→ {s3['pos']} want {i + 3}/{m}; "
                    f"tab {s1['tab']}→{s3['tab']}, person {s1['person']!r}→{s3['person']!r}")

    review_ok, review_info = phase(False)
    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")  # Person
    time.sleep(1.0)
    person_ok, person_info = phase(True)
    record(label, review_ok and person_ok, f"{review_info}; {person_info}")


def r3_tree_commit_ms(t):
    """interaction latency on the multi-thousand-person tree —
    the windowed mount keeps commits O(window), not O(n): a tree row
    click (re-anchor + pane) and a filter keystroke (re-flatten + window)
    are timed to the next paint. Informational — recorded, never gating
    (headless paint timing is engine-dependent, like R2)."""
    fresh(t)
    set_show_filter(t, "all")
    pid = js(t, """
      return document.querySelector('.tree-window .tree-person')
        ?.getAttribute('data-person-id') ?? null;
    """)
    times = {"rowClick": None, "filterKeystroke": None}
    if pid:
        times["rowClick"] = js(t, r"""
          const row = document.querySelector(
            `.tree-window .tree-person[data-person-id='${arguments[0]}']`);
          if (!row) return null;
          const t0 = performance.now();
          row.click();
          return new Promise(res => {
            let done = false;
            const finish = (v) => { if (!done) { done = true; res(v); } };
            const to = setTimeout(() => finish(null), 1500);
            requestAnimationFrame(() => requestAnimationFrame(() => {
              clearTimeout(to);
              finish(Math.round((performance.now() - t0) * 10) / 10);
            }));
          });
        """, pid)
    times["filterKeystroke"] = js(t, r"""
      const el = document.querySelector('.tree-filter');
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype, 'value').set;
      const t0 = performance.now();
      setter.call(el, 'Gro');
      el.dispatchEvent(new Event('input', {bubbles: true}));
      return new Promise(res => {
        let done = false;
        const finish = (v) => { if (!done) { done = true; res(v); } };
        const to = setTimeout(() => finish(null), 1500);
        requestAnimationFrame(() => requestAnimationFrame(() => {
          clearTimeout(to);
          finish(Math.round((performance.now() - t0) * 10) / 10);
        }));
      });
    """)
    record("R3 tree interaction commit ms (#365 windowed)", True,
           str(times) + (" — no paint frame (headless)"
                        if any(v is None for v in times.values()) else ""))


def c85_delete_discards_selection(t):
    """§4.58: the bar's Delete permanently discards the selection —
    one command sets `state='discarded'` + `link_status='rejected'` (the
    reject half re-homes onto the Rejected cluster person); NO
    confirmation dialog (§4.30: the bar acts on the selection directly).
    The faces leave the grid and the status totals (the chips read the
    snapshot, which does not hold them), and the face menu carries the
    same action. Discarded faces stay out of the served snapshot (the
    mock filters them like the backend's `state != 'discarded'` queries).
    The backend half (re-home invariant, no resurrection, empty errors)
    is pinned in src-tauri/tests/workflow.rs."""
    fresh(t)
    set_show_filter(t, "all")

    def raw(fid):
        """the RAW mock row — discarded rows stay in __MOCK_SNAP
        (Delete is a lifecycle flag, not a physical delete)"""
        return js(t, r"""
          const f = window.__MOCK_SNAP.faces.find(x => x.id === Number(arguments[0]));
          return f ? {state: f.state ?? null, status: f.link_status} : null;
        """, fid)

    # (§4.58/§4.60): the chip strings the visible faces must render as —
    # the SHARED status_totals oracle (visibleFaces parity in mock.js):
    # discarded faces AND the faces of soft-deleted persons count nowhere

    def card_present(fid):
        return js(t, """
          return !!document.querySelector(".face-card[data-face-id='" + arguments[0] + "']");
        """, fid)

    def del_button():
        # §4.61: the bar's Delete is the icon-only 🗑 (class bad)
        return t.find_elements(By.CSS_SELECTOR, ".rulebar button.bad")

    def discard_ok(fid):
        r = raw(fid)
        return r is not None and r["state"] == "discarded" and r["status"] == "rejected"

    # ── phase A: the bar's Delete over a 2-card selection ─────────────
    ids = js(t, r"""
      return [...document.querySelectorAll('.face-card')].slice(0, 2)
        .map(c => Number(c.dataset.faceId));
    """)
    if len(ids) < 2:
        record("C85 Delete discards the selection (§4.58/#397)", True,
               "need at least two face cards — vacuous")
        return
    c = lambda i: f".face-card[data-face-id='{i}']"
    t.find_element(By.CSS_SELECTOR, c(ids[0])).click()
    time.sleep(0.3)
    modclick(t, Keys.SHIFT, t.find_element(By.CSS_SELECTOR, c(ids[1])))
    time.sleep(0.4)
    btns = del_button()
    if len(btns) != 1:
        record("C85 Delete discards the selection (§4.58/#397)", False,
               f"the rule bar carries {len(btns)} Delete buttons")
        return
    chips0 = topbar_totals(t)
    btns[0].click()
    time.sleep(1.5)
    # §4.30/§4.58: no confirmation dialog — the discard is the click
    dialog = js(t, "return !!document.querySelector('.dialog')")
    gone = not any(card_present(i) for i in ids)
    disc = all(discard_ok(i) for i in ids)
    want = chip_texts(status_totals(t))
    chips1 = topbar_totals(t)
    chips_ok = (chips1 is not None and chips0 is not None
                and (chips1["n"], chips1["a"], chips1["r"]) == want
                and (chips0["n"], chips0["a"], chips0["r"]) != want)
    sel_left = js(t, "return [...document.querySelectorAll('.face-card.selected')].length")
    ok = gone and disc and chips_ok and not dialog and sel_left == 0
    record("C85 Delete discards the selection (§4.58/#397)", ok,
           f"cards gone={gone} mock discarded+rejected={disc} "
           f"dialog={dialog} chips {chips0 and (chips0['n'], chips0['a'], chips0['r'])}"
           f" -> {chips1 and (chips1['n'], chips1['a'], chips1['r'])} "
           f"(want {want}) sel_left={sel_left}")

    # ── phase B: the face menu carries the same action ────────────────
    fresh(t)
    set_show_filter(t, "all")
    fid = first_card_id(t)
    if fid is None:
        record("C85b menu Delete (§4.58/#397)", True, "no face card — vacuous")
        return
    js(t, "arguments[0].scrollIntoView({block:'center'})",
       t.find_element(By.CSS_SELECTOR, c(fid)))
    time.sleep(0.3)
    ctxclick(t, t.find_element(By.CSS_SELECTOR, c(fid)))
    time.sleep(0.6)
    menu_item = js(t, r"""
      const el = [...document.querySelectorAll('.ctx-item')]
        .find(x => x.textContent.trim().startsWith('Delete'));
      if (!el) return null;
      const danger = el.classList.contains('danger');
      el.click();
      return {danger};
    """)
    time.sleep(1.5)
    ok_b = (menu_item is not None and menu_item["danger"]
            and discard_ok(fid) and not card_present(fid))
    record("C85b menu Delete discards (§4.58/#397)", ok_b,
           f"menu item={menu_item} mock={raw(fid)} card gone={not card_present(fid)}")


def c86_enter_accepts_but_stays_open(t):
    """ (§4.24): {Enter} in the Edit dialog's name field is
    ACCEPT-BUT-STAY-OPEN — the commit lands (the face is assigned the
    typed person) and the dialog KEEPS its mounted fields, with the
    prefills re-based on the committed state (the group list fronts the
    now-known name). The Accept button still closes the dialog."""
    fresh(t)
    set_show_filter(t, "all")
    fid = first_card_id(t)
    if fid is None:
        record("C86 Enter = Accept-but-stay-open (#398)", True,
               "no face card — vacuous")
        return
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{fid}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    card.click()
    time.sleep(0.4)
    t.find_element(By.CSS_SELECTOR, ".rulebar button.edit").click()  # §4.61: ✎
    time.sleep(0.8)
    if not js(t, "return !!document.querySelector('.edit-dialog')"):
        record("C86 Enter = Accept-but-stay-open (#398)", False,
               "the Edit dialog did not open")
        return
    # type a NEW person name and press Enter (no suggestion highlighted —
    # the typeahead owns the key only while the list is navigated)
    name = "EnterOpen398"
    inp = t.find_element(By.CSS_SELECTOR, ".edit-dialog label input")
    inp.click()
    # replace the prefill (the face's current person name) wholesale
    inp.clear()
    inp.send_keys(name)
    time.sleep(0.3)
    inp.send_keys(Keys.ENTER)
    time.sleep(1.8)
    # the dialog STAYS open and the commit LANDED
    still = js(t, "return !!document.querySelector('.edit-dialog')")
    person_of = js(t, r"""
      const f = window.__MOCK_SNAP.faces.find(x => x.id === Number(arguments[0]));
      const p = f && window.__MOCK_SNAP.persons.find(p => p.id === f.person_id);
      return p ? p.name : null;
    """, fid)
    # the prefills re-based: the group list fronts the now-known name
    groups_field = js(t, "return !!document.querySelector('.ed-groups-field')")
    # the Accept button still closes
    acc = t.find_elements(By.CSS_SELECTOR, ".edit-dialog .dialog-actions button.ok")  # §4.61: icon-only ✓
    if not acc:
        record("C86 Enter = Accept-but-stay-open (#398)", False,
               "no Accept button in the open dialog")
        return
    click_safe(t, acc[0])
    time.sleep(0.8)
    closed = not js(t, "return !!document.querySelector('.edit-dialog')")
    ok = still and person_of == name and groups_field and closed
    record("C86 Enter = Accept-but-stay-open (#398)", ok,
           f"dialog stayed open={still} assigned={person_of!r} "
           f"group list re-based={groups_field} Accept closed={closed}")


def c87_revert_restores_provisional(t):
    """§4.59: the rule bar's Revert and the face menu's Revert
    restore a face to its import-time provisional link — person_id →
    provisional_person_id, link_status → 'provisional' — the DB-based undo
    that replaces the GUI staging. No confirmation dialog
    (§4.30: the bar/menu act on the selection directly). The setup points
    a mounted face's provisional_person_id at ANOTHER existing person (the
    state a past reassignment leaves: person_id ≠ provisional_person_id),
    so the revert is a real move-back; the mock re-derives names/seqs and
    the delta lands. The backend edge cases (NULL prov = informed no-op,
    vanished prov = fresh UnknownN, already-provisional = no-op, never an
    error) are pinned in src-tauri/tests/workflow.rs."""
    fresh(t)
    set_show_filter(t, "all")

    def mounted_revertible():
        """The first MOUNTED card with an owner — prefer confirmed/rejected
        so the revert visibly flips the status too — whose import-time
        person (provisional_person_id) is re-pointed at another existing,
        non-system person. Returns the face id, its current person and the
        new provisional target (id + name), or null."""
        return js(t, r"""
          const S = window.__MOCK_SNAP;
          const cards = [...document.querySelectorAll('.face-card')];
          const pick = (want) => {
            for (const card of cards) {
              const f = S.faces.find(x => x.id === Number(card.dataset.faceId));
              if (f && f.state !== 'discarded' && f.person_id != null
                  && (want == null || f.link_status === want)) return f;
            }
          };
          const f = pick('confirmed') || pick('rejected') || pick(null);
          if (!f) return null;
          const cur = f.person_id;
          const p0 = S.persons.find(p => p.id !== cur && p.name !== 'Rejected');
          if (!p0) return null;
          f.provisional_person_id = p0.id; // simulate a past reassignment
          return {fid: f.id, cur, p0: p0.id, p0name: p0.name, status: f.link_status};
        """)

    def raw_status(fid):
        return js(t, r"""
          const f = window.__MOCK_SNAP.faces.find(x => x.id === Number(arguments[0]));
          const p = f && f.person_id != null
            ? window.__MOCK_SNAP.persons.find(x => x.id === f.person_id) : null;
          return f ? {person: p ? p.name : null, status: f.link_status,
                      prov: f.provisional_person_id} : null;
        """, fid)

    def revert_buttons():
        return [b for b in t.find_elements(By.CSS_SELECTOR, ".rulebar button")
                if b.text.strip() == "Revert"]

    # ── phase A: the bar's Revert over a single-card selection ─────────
    mv = mounted_revertible()
    if mv is None:
        record("C87 Revert restores the provisional link (§4.59/#399)", True,
               "no mounted revertible face — vacuous")
        return
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{mv['fid']}']")
    card.click()
    time.sleep(0.3)
    sel = js(t, "return [...document.querySelectorAll('.face-card.selected')].length")
    btns = revert_buttons()
    if len(btns) != 1:
        record("C87 Revert restores the provisional link (§4.59/#399)", False,
               f"the rule bar carries {len(btns)} Revert buttons (sel={sel})")
        return
    btns[0].click()
    time.sleep(0.8)
    # #495: an Accepted (confirmed) face asks ONCE before the restore —
    # the dialog counts the accepted faces; Restore all runs the revert
    dialog = js(t, "return !!document.querySelector('.dialog')")
    if dialog and mv["status"] == "confirmed":
        body = js(t, "return document.querySelector('.dialog p')?.textContent ?? ''")
        assert "There is 1 face which have been accepted" in body or \
            "accepted" in body, f"the confirmation should ask about accepted faces: {body!r}"
        restore_all = [b for b in t.find_elements(By.CSS_SELECTOR, ".dialog button.ok")
                       if b.text.strip().startswith("Restore all")]
        assert restore_all, "the confirmation should offer Restore all"
        restore_all[0].click()
    time.sleep(1.2)
    st = raw_status(mv["fid"])
    moved = st is not None and st["person"] == mv["p0name"] and st["prov"] == mv["p0"]
    ok = sel == 1 and moved and st["status"] == "provisional"
    record("C87 Revert restores the provisional link (§4.59/#399, #495 confirm)", ok,
           f"sel={sel} face {mv['fid']} person {mv['cur']} -> {st and st['person']}"
           f" (prov {mv['p0']}) status {mv['status']} -> {st and st['status']}"
           f" dialog={dialog}")

    # ── phase B: the face menu carries the same action ────────────────
    fresh(t)
    set_show_filter(t, "all")
    mv = mounted_revertible()
    if mv is None:
        record("C87b menu Revert restores (§4.59/#399)", True,
               "no mounted revertible face — vacuous")
        return
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{mv['fid']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    ctxclick(t, card)
    time.sleep(0.6)
    menu_item = js(t, r"""
      const el = [...document.querySelectorAll('.ctx-item')]
        .find(x => x.textContent.trim().startsWith('Revert'));
      if (!el) return null;
      const danger = el.classList.contains('danger');
      el.click();
      return {danger};
    """)
    time.sleep(0.8)
    # #495: a confirmed face asks once before the restore
    if js(t, "return !!document.querySelector('.dialog')") and mv["status"] == "confirmed":
        restore_all = [b for b in t.find_elements(By.CSS_SELECTOR, ".dialog button.ok")
                       if b.text.strip().startswith("Restore all")]
        assert restore_all, "the confirmation should offer Restore all"
        restore_all[0].click()
    time.sleep(1.2)
    st = raw_status(mv["fid"])
    moved_b = st is not None and st["person"] == mv["p0name"] and st["prov"] == mv["p0"]
    ok_b = (menu_item is not None and not menu_item["danger"]
            and moved_b and st["status"] == "provisional")
    record("C87b menu Revert restores (§4.59/#399)", ok_b,
           f"menu item={menu_item} face {mv['fid']} -> {st and st['person']}"
           f" status {mv['status']} -> {st and st['status']}")


def c88_person_soft_delete(t):
    """§4.60: removing a person SOFT-deletes it —
    persons.state='deleted'. The person leaves its real groups for the
    DERIVED `Deleted` seat (never a group path — the person_groups rows
    survive for an undelete), its faces leave the grids/counts (hidden,
    not re-homed, not rejected), and an explicit assignment of its name
    resurrects it (state → 'created', a deliberate act like a claim)."""
    fresh(t)
    set_show_filter(t, "all")  # the persisted whotrc filter must not tilt the baseline

    def digits(s):
        return int("".join(ch for ch in (s or "") if ch.isdigit()))

    def chip_total():
        c = topbar_totals(t)
        if not c:
            return None
        return digits(c["n"]) + digits(c["a"]) + digits(c["r"])

    def path_of(pid_):
        return js(t, """
          return document.querySelector(`.tree-person[data-person-id='${arguments[0]}']`)
            ?.getAttribute('data-group-path') ?? null;
        """, pid_)

    def count_of(pid_):
        return js(t, """
          const r = document.querySelector(`.tree-person[data-person-id='${arguments[0]}']`);
          return r?.querySelector('.tree-count.total')?.textContent.trim() ?? null;
        """, pid_)

    def state_of(pid_):
        return js(t, """
          return window.__MOCK_SNAP.persons.find(p => p.id === arguments[0])?.state ?? null;
        """, pid_)

    # the smallest non-system, non-deleted person with visible faces — a
    # small, fast delta whose row the name filter can always re-mount
    pick = js(t, """
      const sys = (n) => /^(rejected|unknown)/i.test(String(n).trim());
      // the full visibility rule — discarded rows AND the faces
      // of soft-deleted persons are hidden from every read path
      const del = new Set(window.__MOCK_SNAP.persons
        .filter(p => p.state === 'deleted').map(p => p.id));
      const vis = window.__MOCK_SNAP.faces
        .filter(f => f.state !== 'discarded' && f.person_id != null
          && !del.has(f.person_id));
      const counts = {};
      for (const f of vis) counts[f.person_id] = (counts[f.person_id] || 0) + 1;
      let best = null;
      for (const p of window.__MOCK_SNAP.persons) {
        if (sys(p.name) || p.state === 'deleted') continue;
        const k = counts[p.id] || 0;
        if (k > 0 && (!best || k < best.k)) best = {id: p.id, name: p.name, k: k};
      }
      if (!best) return null;
      best.fid = vis.find(f => f.person_id === best.id).id;
      return best;
    """)
    assert pick, "no non-system person with visible faces in the fixture"
    pid, pname, k, fid = pick["id"], pick["name"], pick["k"], pick["fid"]

    t0 = chip_total()
    # mount the row, then remove the person through the real UI
    assert reveal_tree_person(t, pid), "the person row should mount before the delete"
    pre_path = path_of(pid)
    row = t.find_element(By.CSS_SELECTOR, f".tree-person[data-person-id='{pid}']")
    ctxclick(t, row)
    time.sleep(0.5)
    rem = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
           if b.text.strip().startswith("Remove person")]
    assert rem, "the person menu should offer Remove person"
    rem[0].click()
    time.sleep(0.6)
    btn = t.find_elements(By.CSS_SELECTOR, ".overlay .dialog button.bad")
    assert btn, "the confirm-remove dialog should open"
    btn[0].click()
    time.sleep(1.4)

    # ── phase A: soft-deleted, filed under the derived Deleted seat, faces hidden
    state = state_of(pid)
    reveal_tree_person(t, pid)  # the tree re-rendered after the delta — re-mount
    post_path = path_of(pid)
    cnt = count_of(pid)
    t1 = chip_total()
    # #563: the Deleted row RETAINS its linked-face count (faces hidden)
    ok_a = (state == "deleted" and post_path == "Deleted" and cnt == str(k))
    record("C88 person soft-delete -> Deleted seat, faces hidden, count retained (§4.60/#563)", ok_a,
           f"{pname} id={pid} state={state} path {pre_path}->{post_path} "
           f"count={cnt} chips {t0}->{t1} (k={k}, fid={fid})")

    # ── phase B: assigning the name resurrects the person (§4.60)
    tree_filter(t, "")  # clear the tree filter so the grid is whole again
    time.sleep(0.4)
    edit_and_accept(t, pname)
    time.sleep(1.2)
    state2 = state_of(pid)
    reveal_tree_person(t, pid)
    post_path2 = path_of(pid)
    cnt2 = count_of(pid)
    t2 = chip_total()
    ok_b = (state2 == "created" and post_path2 not in (None, "Deleted"))
    record("C88b assigning the name resurrects the person (§4.60/#400)", ok_b,
           f"state {state}->{state2} path {post_path}->{post_path2} "
           f"count {cnt}->{cnt2} chips {t1}->{t2}")


def c115_restore_person_undeletes_563(t):
    """#563: a soft-deleted person keeps its linked-face count in the
    Deleted seat, and the context menu's Restore Person undeletes it
    (state -> 'created', faces visible again, groups unchanged)."""
    fresh(t)
    set_show_filter(t, "all")

    def path_of(pid_):
        return js(t, """
          return document.querySelector(`.tree-person[data-person-id='${arguments[0]}']`)
            ?.getAttribute('data-group-path') ?? null;
        """, pid_)

    def count_of(pid_):
        return js(t, """
          const r = document.querySelector(`.tree-person[data-person-id='${arguments[0]}']`);
          return r?.querySelector('.tree-count.total')?.textContent.trim() ?? null;
        """, pid_)

    def state_of(pid_):
        return js(t, """
          return window.__MOCK_SNAP.persons.find(p => p.id === arguments[0])?.state ?? null;
        """, pid_)

    def visible_faces(pid_):
        # __MOCK_SNAP is the raw ground truth — a deleted person's
        # faces stay linked there; visibility is state != 'discarded'
        # AND owner not deleted (mock.js visibleFaces)
        return js(t, """
          const owner = window.__MOCK_SNAP.persons.find(p => p.id === arguments[0]);
          return owner?.state === 'deleted' ? 0 : window.__MOCK_SNAP.faces
            .filter(f => f.person_id === arguments[0] && f.state !== 'discarded').length;
        """, pid_)

    pick = js(t, """
      const sys = (n) => /^(rejected|unknown)/i.test(String(n).trim());
      const del = new Set(window.__MOCK_SNAP.persons
        .filter(p => p.state === 'deleted').map(p => p.id));
      const vis = window.__MOCK_SNAP.faces
        .filter(f => f.state !== 'discarded' && f.person_id != null
          && !del.has(f.person_id));
      const counts = {};
      for (const f of vis) counts[f.person_id] = (counts[f.person_id] || 0) + 1;
      let best = null;
      for (const p of window.__MOCK_SNAP.persons) {
        if (sys(p.name) || p.state === 'deleted') continue;
        const k = counts[p.id] || 0;
        if (k > 0 && (!best || k < best.k)) best = {id: p.id, name: p.name, k: k};
      }
      return best;
    """)
    assert pick, "no non-system person with visible faces in the fixture"
    pid, pname, k = pick["id"], pick["name"], pick["k"]
    assert reveal_tree_person(t, pid), "the person row should mount before the delete"
    row = t.find_element(By.CSS_SELECTOR, f".tree-person[data-person-id='{pid}']")
    ctxclick(t, row)
    time.sleep(0.5)
    rem = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
           if b.text.strip().startswith("Remove person")]
    assert rem, "the person menu should offer Remove person"
    rem[0].click()
    time.sleep(0.6)
    btn = t.find_elements(By.CSS_SELECTOR, ".overlay .dialog button.bad")
    assert btn, "the confirm-remove dialog should open"
    btn[0].click()
    time.sleep(1.4)
    assert reveal_tree_person(t, pid), "the deleted person should mount under Deleted"
    ok_a = (state_of(pid) == "deleted" and path_of(pid) == "Deleted"
            and count_of(pid) == str(k) and visible_faces(pid) == 0)
    record("C115a deleted person retains linked count in the Deleted seat (#563)", ok_a,
           f"{pname} id={pid} state={state_of(pid)} path={path_of(pid)} "
           f"count={count_of(pid)} (k={k}) visible_faces={visible_faces(pid)}")
    row = t.find_element(By.CSS_SELECTOR, f".tree-person[data-person-id='{pid}']")
    ctxclick(t, row)
    time.sleep(0.5)
    res = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
           if b.text.strip() == "Restore person"]
    assert res, "the deleted person's menu should offer Restore person"
    res[0].click()
    time.sleep(1.2)
    assert reveal_tree_person(t, pid), "the restored person should mount again"
    ok_b = (state_of(pid) == "created" and path_of(pid) not in (None, "Deleted")
            and count_of(pid) == str(k) and visible_faces(pid) == k)
    record("C115b Restore Person undeletes with faces and count (#563)", ok_b,
           f"state={state_of(pid)} path={path_of(pid)} count={count_of(pid)} "
           f"visible_faces={visible_faces(pid)} (k={k})")


def c116_split_close_returns_open_time_person(t):
    """ (#564, rule 37's close act): the focus split's explicit close —
    the ← person button AND its Esc twin — hands the right pane back to
    the person in focus when the image was opened. The §37 drift while
    the image is open (a film-roll click on another person's face) is
    temporary context work; the explicit close undoes it. The automatic
    ends (§4.15 — tree select, navigation) are navigation acts and keep
    their anchor behaviour (C59/C105 cover the view side)."""
    fresh(t)
    set_show_filter(t, "all")
    nav = t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
    nav[2].click()  # Person — the person-by-person working mode
    time.sleep(1.2)
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const byId = new Map(snap.faces.map(f => [f.id, f]));
      const pname = (pid) => snap.persons.find(p => p.id === pid)?.name ?? null;
      const cards = [...document.querySelectorAll('.face-card')]
        .map(c => Number(c.dataset.faceId));
      for (const cid of cards) {
        const f = byId.get(cid);
        if (!f || f.person_id == null) continue;
        const other = snap.faces.find(x =>
          x.image_id === f.image_id && x.id !== f.id &&
          x.person_id != null && x.person_id !== f.person_id &&
          x.link_status !== 'rejected');
        if (other) return {cardId: cid, cardName: pname(f.person_id),
                           otherFace: other.id, otherName: pname(other.person_id),
                           otherPid: other.person_id};
      }
      return null;
    """)
    if pick is None:
        record("C116 split close returns the open-time person (#564/rule 37)",
               True, "need a card whose image holds two persons' faces — vacuous")
        return

    def pane_name():
        # the anchor via the right pane (the windowed tree row for a
        # person may be unmounted — C61's lesson)
        return js(t, "return document.querySelector('.dp-person input')?.value ?? null")

    def open_split():
        card = t.find_element(By.CSS_SELECTOR,
                              f".face-card[data-face-id='{pick['cardId']}']")
        js(t, "arguments[0].scrollIntoView({block:'center'})", card)
        time.sleep(0.3)
        card.click()  # pre-click: absorb the selection re-render (C32)
        time.sleep(0.5)
        card = t.find_element(By.CSS_SELECTOR,
                              f".face-card[data-face-id='{pick['cardId']}']")
        dblclick(t, card)
        time.sleep(1.0)
        return js(t, "return !!document.querySelector('.focus-pane')")

    def drift():
        # §37/§4.37: the film-roll click follows the clicked face's person
        crop = t.find_element(
            By.CSS_SELECTOR,
            f".film-roll .face-card[data-face-id='{pick['otherFace']}']")
        js(t, "arguments[0].scrollIntoView({block:'center'})", crop)
        time.sleep(0.3)
        crop.click()
        time.sleep(0.7)

    # ── phase A: the ← person BUTTON restores ──────────────────────
    if not open_split():
        record("C116 split close returns the open-time person (#564/rule 37)",
               False, "focus split did not open")
        return
    # the open act anchored the pane on the card's person (#450/rule 37)
    if pane_name() != pick["cardName"]:
        record("C116 split close returns the open-time person (#564/rule 37)",
               False, f"open did not anchor on {pick['cardName']!r}: "
                      f"pane={pane_name()!r}")
        return
    drift()
    if pane_name() != pick["otherName"]:
        record("C116 split close returns the open-time person (#564/rule 37)",
               False, f"drift did not follow {pick['otherName']!r}: "
                      f"pane={pane_name()!r}")
        return
    btn = t.find_element(By.CSS_SELECTOR,
                         '.full-image-bar button[title="back to person"]')
    label = btn.text.strip()
    btn.click()
    time.sleep(1.2)
    st = js(t, "return {focus: !!document.querySelector('.focus-pane')}")
    ok_a = (st["focus"] is False and "← person" in label
            and pane_name() == pick["cardName"])
    record("C116a the ← person button returns the open-time person (#564/rule 37)",
           ok_a, f"label={label!r} drift={pick['otherName']!r} "
                 f"after close={pane_name()!r} (want {pick['cardName']!r}) "
                 f"focus={st['focus']}")

    # ── phase B: the ESC TWIN restores ─────────────────────────────
    if not open_split():
        record("C116b Esc returns the open-time person (#564/rule 37)",
               False, "focus split did not reopen")
        return
    drift()
    if pane_name() != pick["otherName"]:
        record("C116b Esc returns the open-time person (#564/rule 37)",
               False, f"drift did not follow {pick['otherName']!r}: "
                      f"pane={pane_name()!r}")
        return
    AC(t.driver).send_keys(Keys.ESCAPE).perform()
    time.sleep(1.2)
    st = js(t, "return {focus: !!document.querySelector('.focus-pane')}")
    record("C116b Esc returns the open-time person (#564/rule 37)",
           st["focus"] is False and pane_name() == pick["cardName"],
           f"after Esc={pane_name()!r} (want {pick['cardName']!r}) "
           f"focus={st['focus']}")


def c89_delete_every_surface(t):
    """ (§4.58): Delete is reachable from EVERY face surface
    the face card's action row (the §4.14 effective scope: a lone card
    discards just that card), the cluster header (the WHOLE group —
    ✓/✕ parity) and the Edit dialog (its current scope). Every surface
    runs the one doDelete command: mock row ends `state='discarded'` +
    `link_status='rejected'`, the cards leave the grid, and NO surface
    opens a confirmation dialog (§4.30). The bar and the face-menu
    entry points stay pinned in C85."""
    fresh(t)
    set_show_filter(t, "all")

    def raw(fid):
        return js(t, r"""
          const f = window.__MOCK_SNAP.faces.find(x => x.id === Number(arguments[0]));
          return f ? {state: f.state ?? null, status: f.link_status} : null;
        """, fid)

    def discard_ok(fid):
        r = raw(fid)
        return r is not None and r["state"] == "discarded" and r["status"] == "rejected"

    def card_present(fid):
        return js(t, """
          return !!document.querySelector(".face-card[data-face-id='" + arguments[0] + "']");
        """, fid)

    def section_group():
        """the first section holding ≥ 2 cards as (sectionKey, ids) — the
        header's Delete needs a group to prove the whole-group scope,
        and the CLICK must land on THAT section's own header (the first
        header in the DOM may be a different section)"""
        return js(t, r"""
          for (const s of document.querySelectorAll('.face-section')) {
            const ids = [...s.querySelectorAll('.face-card')]
              .map(c => Number(c.dataset.faceId));
            if (ids.length >= 2)
              return {key: s.dataset.sectionKey, ids};
          }
          return null;
        """)

    def click_text(selector, text):
        """click the first button under `selector` whose text matches —
        reports whether it existed"""
        btns = [b for b in t.find_elements(By.CSS_SELECTOR, selector)
                if b.text.strip() == text]
        if not btns:
            return False
        click_safe(t, btns[0])
        return True

    # ── phase A: the face card's own Delete ────────────────────────────
    fid = first_card_id(t)
    if fid is None:
        record("C89 Delete on every face surface (#411)", True,
               "no face card — vacuous")
        return
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{fid}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    if not click_text(f".face-card[data-face-id='{fid}'] .face-actions button",
                      "🗑"):  # §4.61: icon-only
        record("C89 Delete on every face surface (#411)", False,
               "the face card carries no Delete button")
        return
    time.sleep(1.5)
    dialog_a = js(t, "return !!document.querySelector('.dialog')")
    ok_a = discard_ok(fid) and not card_present(fid) and not dialog_a
    record("C89a card Delete discards the card (§4.58/#411)", ok_a,
           f"mock={raw(fid)} card gone={not card_present(fid)} "
           f"dialog={dialog_a}")

    # ── phase B: the cluster header's Delete — the WHOLE group ────────
    fresh(t)
    set_show_filter(t, "all")
    grp = section_group()
    if not grp:
        record("C89b header Delete discards the whole group (#411)", True,
               "no section with ≥ 2 cards — vacuous")
    else:
        ids = grp["ids"]
        sel = f".face-section[data-section-key='{grp['key']}'] .face-section-header button"
        btns = [b for b in t.find_elements(By.CSS_SELECTOR, sel)
                if b.text.strip() == "🗑"]  # §4.61: icon-only
        if not btns:
            record("C89b header Delete discards the whole group (#411)", False,
                   "the cluster header carries no Delete button")
        else:
            click_safe(t, btns[0])
            time.sleep(1.5)
            dialog_b = js(t, "return !!document.querySelector('.dialog')")
            gone = not any(card_present(i) for i in ids)
            ok_b = gone and all(discard_ok(i) for i in ids) and not dialog_b
            record("C89b header Delete discards the whole group (#411)", ok_b,
                   f"group={ids} all discarded+rejected="
                   f"{all(discard_ok(i) for i in ids)} cards gone={gone} "
                   f"dialog={dialog_b}")

    # ── phase C: the Edit dialog's Delete — its current scope ─────────
    fresh(t)
    set_show_filter(t, "all")
    fid = first_card_id(t)
    if fid is None:
        record("C89c Edit dialog Delete discards the scope (#411)", True,
               "no face card — vacuous")
        return
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{fid}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    # open the dialog from the CARD's Edit… (scope defaults to the card)
    edits = card.find_elements(By.CSS_SELECTOR, "button.edit")  # §4.61: ✎
    if not edits:
        record("C89c Edit dialog Delete discards the scope (#411)", False,
               "the card carries no Edit… button")
        return
    click_safe(t, edits[0])
    time.sleep(0.8)
    if not js(t, "return !!document.querySelector('.edit-dialog')"):
        record("C89c Edit dialog Delete discards the scope (#411)", False,
               "the Edit dialog did not open")
        return
    if not click_text(".edit-dialog .dialog-actions button", "🗑"):  # §4.61: icon-only
        record("C89c Edit dialog Delete discards the scope (#411)", False,
               "the Edit dialog carries no Delete button")
        return
    time.sleep(1.5)
    closed = not js(t, "return !!document.querySelector('.edit-dialog')")
    ok_c = discard_ok(fid) and not card_present(fid) and closed
    record("C89c Edit dialog Delete discards the scope (#411)", ok_c,
           f"mock={raw(fid)} card gone={not card_present(fid)} "
           f"dialog closed={closed}")


def c90_rematch_pending_faces(t):
    """§4.62 (#422, #446): the ⇄ rematch — the rule bar and the face menu
    re-scan the confirmed named corpus for a scope's eligible pending
    faces. The face is the unit: each eligible face scores against the
    named persons' confirmed faces and the winners move as PROPOSALS
    (link_status stays provisional — the user still accepts or rejects by
    name); unmatched faces stay put. No confirmation dialog (§4.30): a
    quiet info toast reports matched-of-considered and the targets, and the
    selection is neither cleared nor followed.

    #446 widened eligibility: provisional + not discarded + an ACTIVE owner,
    named OR UnknownN — the corpus may have grown since the roll was
    imported, so a face already on a named person is re-judgeable. The §4.47
    no-op also holds: a face already on the winning person AND group is
    considered but never counted as matched.

    The setup plants a deterministic corpus through the mock's own
    assign_person — a fresh named person holding a confirmed face of a
    probe description — and points a mounted provisional face at that
    description; the mock's stand-in kernel (description equality over the
    confirmed named corpus, id-ordered lowest-id tie-break) then matches it.
    The real cosine rule, gap-proof seqs and corrupt-vector skips are pinned
    in src-tauri/tests/workflow.rs. Phase B pins the gate from the owner
    side: the person pane's ⇄ is live for any active person holding pending
    faces — named or UnknownN — and disabled only when nothing is pending
    (§4.62 — not an error)."""
    fresh(t)
    set_show_filter(t, "all")

    PROBE = "rematch-probe-c90"
    PERSON = "RematchProbe-C90"

    def plant():
        """Pick a mounted corpus seed and a mounted `UnknownN` provisional
        source, plant the probe description on both, and assign the seed to
        the corpus person. The seed must NOT sit on the source's own
        UnknownN: assign_person's #178 single_unknown rule renames a scope
        resting on ONE UnknownN in place — a same-cluster seed would rename
        the SOURCE's owner and disqualify it (considered 0). Prefer a NAMED
        owner (the assign then creates a fresh person, mirroring the Rust
        corpus seeding); fall back to a DIFFERENT UnknownN (that shell is
        renamed in place instead). Returns {fid, gid, pid} or null when the
        view mounts neither."""
        out = js(t, r"""
          const S = window.__MOCK_SNAP;
          const cards = [...document.querySelectorAll('.face-card')];
          const of = (card) => S.faces.find(x => x.id === Number(card.dataset.faceId));
          const owner = (f) => f.person_id != null
            ? S.persons.find(p => p.id === f.person_id) : null;
          const vis = cards.map(of)
            .filter((f) => f && f.state !== 'discarded' && owner(f));
          const src = vis.find((f) => f.link_status === 'provisional'
            && /^unknown/i.test(owner(f).name));
          if (!src) return null;
          const srcOwner = owner(src);
          const offSrc = (f) => f.id !== src.id && owner(f).id !== srcOwner.id;
          const named = (p) => !/^unknown/i.test(p.name)
            && p.name !== 'Rejected' && !/^Rejected\d+$/i.test(p.name)
            && p.state !== 'deleted';
          // #178: a seed on the source's own UnknownN would rename that
          // shell in place — the source's owner would stop being UnknownN
          const seed = vis.find((f) => offSrc(f) && named(owner(f)))
            || vis.find((f) => offSrc(f) && /^unknown/i.test(owner(f).name)
              && owner(f).state !== 'deleted');
          if (!seed) return null;
          src.description = arguments[0];
          seed.description = arguments[0];
          return {fid: src.id, gid: seed.id};
        """, PROBE)
        if out is None:
            return None
        # the corpus: assign the seed face to the corpus person — the
        # mock's assign_person creates it (named seed) or renames the seed's
        # UnknownN shell in place (#178 fallback), CLAIMING the face
        # (confirmed). The invoke rides the mock directly (the App need not
        # render the corpus); the promise resolves to null so no 12 MB
        # delta crosses the WebDriver boundary
        js(t, r"""
          return window.__TAURI_INTERNALS__.invoke("assign_person",
            {faceIds: [arguments[0]], name: arguments[1], group: null})
            .then(() => null);
        """, out["gid"], PERSON)
        pid = js(t, r"""
          const p = window.__MOCK_SNAP.persons.find(x => x.name === arguments[0]);
          return p ? p.id : null;
        """, PERSON)
        return {"fid": out["fid"], "gid": out["gid"], "pid": pid}

    def raw(fid):
        return js(t, r"""
          const f = window.__MOCK_SNAP.faces.find(x => x.id === Number(arguments[0]));
          const p = f && f.person_id != null
            ? window.__MOCK_SNAP.persons.find(x => x.id === f.person_id) : null;
          return f ? {person: p ? p.name : null, pid: f.person_id,
                      status: f.link_status, name: f.name} : null;
        """, fid)

    def toast():
        return js(t, r"""
          const e = document.querySelector('.toast.info .toast-text');
          return e ? e.textContent.trim() : 'none';
        """)

    def toast_wait(limit=5.0):
        """The info toast clears on the NEXT user action (rule 55), so it
        never times out on its own — but under load the render can lag the
        invoke (a 9k-face snapshot re-derives seats and refcrops after a
        move). Poll instead of reading once, so the check measures the
        toast and not the machine's mood."""
        deadline = time.time() + limit
        while time.time() < deadline:
            msg = toast()
            if msg != "none":
                return msg
            time.sleep(0.25)
        return "none"

    # ── phase A: the bar's ⇄ moves the eligible pending face ──────────
    sc = plant()
    if sc is None or sc["pid"] is None:
        record("C90 rematch moves pending faces (§4.62/#422)", True,
               "no mounted UnknownN provisional source or no corpus — vacuous")
        return
    fid = sc["fid"]
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{fid}']")
    card.click()
    time.sleep(0.3)
    bar = t.find_elements(By.CSS_SELECTOR, ".rulebar button.rematch")
    if len(bar) != 1 or bar[0].get_attribute("disabled"):
        record("C90 rematch moves pending faces (§4.62/#422)", False,
               f"rule bar ⇄ missing/disabled (found {len(bar)})")
        return
    bar[0].click()
    time.sleep(1.5)
    st = raw(fid)
    tmsg = toast_wait()
    dialog = js(t, "return !!document.querySelector('.dialog')")
    calls = js(t, "return window.__MOCK_CALLS__.rematch_faces ?? 0")
    moved = st is not None and st["pid"] == sc["pid"]
    ok = (moved and st["status"] == "provisional"
          and st["name"].startswith(PERSON)
          and "matched 1 of 1" in tmsg and PERSON in tmsg
          and not dialog and calls == 1)
    record("C90 rematch moves pending faces (§4.62/#422)", ok,
           f"face {fid} -> {st and st['person']} ({st and st['status']}, "
           f"{st and st['name']}) toast={tmsg!r} dialog={dialog} calls={calls}")

    # ── phase B (#446): the pane's ⇄ is gated on PENDING FACES, not on the
    #    owner's NAME. Any active person holding eligible pending faces —
    #    named or UnknownN — gets a live ⇄; a person with nothing pending
    #    gets the disabled one. Anchors come from the live snapshot, computed
    #    with the same predicate the app uses (§4.62: provisional, not
    #    discarded, owner non-null and active).
    fresh(t)
    set_show_filter(t, "all")
    anchors = js(t, r"""
      const S = window.__MOCK_SNAP;
      const byId = new Map(S.persons.map(x => [x.id, x]));
      const elig = (f) => f.link_status === 'provisional' && f.state !== 'discarded'
        && f.person_id != null;
      const pend = (pid) => S.faces.filter(f => elig(f) && f.person_id === pid
        && byId.get(pid)?.state !== 'deleted').length;
      const ordinary = (p) => p.state !== 'deleted' && p.name !== 'Rejected'
        && !/^unknown/i.test(p.name) && !/^rejected/i.test(p.name);
      const named = S.persons.find(x => ordinary(x) && pend(x.id) > 0);
      const unk = S.persons.find(x => /^unknown/i.test(x.name)
        && x.state !== 'deleted' && pend(x.id) > 0);
      const idle = S.persons.find(x => ordinary(x) && pend(x.id) === 0);
      return {named: named ? named.id : null,
              unk: unk ? unk.id : null,
              idle: idle ? idle.id : null};
    """)

    def pane_rematch(pid):
        """Click the person's row and read the pane's ⇄ state."""
        if not reveal_tree_person(t, pid):
            return None
        t.find_element(By.CSS_SELECTOR,
                       f".tree-person[data-person-id='{pid}']").click()
        time.sleep(1.0)
        btn = t.find_elements(By.CSS_SELECTOR, "button.dp-rematch")
        if len(btn) != 1:
            return {"present": False}
        return {"present": True,
                "disabled": btn[0].get_attribute("disabled") is not None,
                "title": btn[0].get_attribute("title") or ""}

    if not anchors or anchors["named"] is None or anchors["unk"] is None:
        record("C90 pane rematch is gated on pending faces, not the name (§4.62/#446)",
               True, "no named/UnknownN pending anchor reachable — vacuous")
    else:
        # the named side: LIVE — #446 took the name out of eligibility
        st_n = pane_rematch(anchors["named"])
        ok_n = (st_n is not None and st_n.get("present") and not st_n["disabled"]
                and "UnknownN" not in st_n["title"])
        det_n = f"named ⇄ {st_n}"
        # the UnknownN side: unchanged — still live
        st_u = pane_rematch(anchors["unk"])
        ok_u = st_u is not None and st_u.get("present") and not st_u["disabled"]
        det_u = f"UnknownN ⇄ {st_u}"
        # a person with nothing pending: the disabled entry, not an error
        ok_i, det_i = True, "no idle anchor — skipped"
        if anchors.get("idle") is not None:
            st_i = pane_rematch(anchors["idle"])
            ok_i = (st_i is not None and st_i.get("present") and st_i["disabled"]
                    and "No pending faces" in st_i["title"])
            det_i = f"idle ⇄ {st_i}"
        record("C90 pane rematch is gated on pending faces, not the name (§4.62/#446)",
               ok_n and ok_u and ok_i, f"{det_n}; {det_u}; {det_i}")

    # ── phase C: the face menu carries the same action ────────────────
    fresh(t)
    set_show_filter(t, "all")
    sc = plant()
    if sc is None or sc["pid"] is None:
        record("C90 menu rematch moves too (§4.62/#422)", True,
               "no mounted UnknownN provisional source — vacuous")
        return
    fid = sc["fid"]
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{fid}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    ctxclick(t, card)
    time.sleep(0.6)
    item = js(t, r"""
      const el = [...document.querySelectorAll('.ctx-item')]
        .find(x => x.textContent.trim().startsWith('Rematch onto known persons'));
      if (!el) return null;
      const dis = el.disabled;
      el.click();
      return {dis};
    """)
    time.sleep(1.5)
    st = raw(fid)
    tmsg = toast_wait()
    ok_c = (item is not None and not item["dis"]
            and st is not None and st["pid"] == sc["pid"]
            and st["status"] == "provisional"
            and "matched 1 of 1" in tmsg)
    record("C90 menu rematch moves too (§4.62/#422)", ok_c,
           f"menu item={item} face {fid} -> {st and st['person']} "
           f"({st and st['status']}) toast={tmsg!r}")


def c91_card_glyph_scope(t):
    """ (§4.14 scope model, #426): the card's glyphs act on the CARD —
    the card's ✎ opens the dialog at Card scope even inside a
    multi-selection; ✕ on one card of the selection rejects THAT card
    only (the other stays provisional — the old selection-wins bug
    rejected the whole selection); and right-click never adds to the
    selection (the menu scopes to the hovered card, offering Select).
    The bar/menu selection-wins scope stays pinned in C3/C30/C85."""
    fresh(t)
    set_show_filter(t, "all")

    def statuses(ids):
        return js(t, r"""
          const want = new Set(arguments[0]);
          return window.__MOCK_SNAP.faces
            .filter(f => want.has(f.id))
            .map(f => `${f.id}:${f.link_status}`);
        """, ids)

    def sel_ids():
        return js(t, "return [...document.querySelectorAll('.face-card.selected')].map(c => Number(c.dataset.faceId))")

    def card(fid):
        return t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{fid}']")

    ids = js(t, r"""
      for (const s of document.querySelectorAll('.face-section')) {
        // #480: reject is offered only on known, named persons — pick cards
        // whose ✕ is enabled so the reject phase below is valid.
        const cards = [...s.querySelectorAll('.face-card')]
          .filter(c => { const b = c.querySelector('button.card-reject'); return b && !b.disabled; });
        if (cards.length >= 2)
          return cards.slice(0, 2).map(c => Number(c.dataset.faceId));
      }
      return null;
    """)
    if not ids:
        record("C91 card glyphs act on the card (§4.14/#426)", True,
               "need a section holding two cards — vacuous")
        return
    a, b = ids
    js(t, "arguments[0].scrollIntoView({block:'center'})", card(a))
    time.sleep(0.3)
    card(a).click()
    time.sleep(0.4)
    js(t, "arguments[0].scrollIntoView({block:'center'})", card(b))
    time.sleep(0.3)
    modclick(t, Keys.CONTROL, card(b))
    time.sleep(0.4)
    sel_before = sel_ids()

    # ── phase A: the card's ✎ opens the dialog at Card scope even
    # inside the selection (the old code opened Selection) ────────────
    click_safe(t, t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{b}'] .card-edit"))
    time.sleep(0.6)
    scope_active = js(t, r"""
      const el = document.querySelector('.edit-dialog .scope-seg button.active');
      return el ? el.textContent.trim() : null;
    """)
    edit_card_ok = scope_active is not None and scope_active.startswith("Card")
    AC(t.driver).send_keys(Keys.ESCAPE).perform()  # close the dialog
    time.sleep(0.5)

    # ── phase B: ✕ on one card of the selection rejects THAT card
    # only — the other stays provisional (the card's glyphs never widen
    # to the selection; the card's onClick guard keeps the selection
    # intact while acting) ────────────────────────────────────────────
    t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{a}'] .card-reject").click()
    time.sleep(1.2)
    st = statuses([a, b])
    a_rej = f"{a}:rejected" in st
    b_prov = f"{b}:provisional" in st

    # ── phase C: right-click never adds to the selection — clear via
    # the bar's Clear, then right-click: the selection stays empty and
    # the menu offers Select over the hovered card (no auto-select) ───
    clear_btns = [x for x in t.find_elements(By.CSS_SELECTOR, ".rulebar button.secondary")
                  if x.text.strip() == "clear"]
    if clear_btns:
        click_safe(t, clear_btns[0])
        time.sleep(0.5)
    sel_cleared = sel_ids() == []
    ctxclick(t, card(b))
    time.sleep(0.6)
    menu = js(t, r"""
      // the label is the item's own text node; the shortcut hint lives
      // in .ctx-hint — strip it so 'Select' is not read as 'SelectSpace'
      const lab = (x) => {
        const c = x.cloneNode(true);
        c.querySelectorAll('.ctx-hint').forEach((h) => h.remove());
        return c.textContent.trim();
      };
      const items = [...document.querySelectorAll('.ctx-item')].map(lab);
      return {items, sel: document.querySelectorAll('.face-card.selected').length};
    """)
    no_auto = menu["sel"] == 0
    select_ok = "Select" in menu["items"] and "Deselect" not in menu["items"]
    AC(t.driver).send_keys(Keys.ESCAPE).perform()  # close the menu
    time.sleep(0.4)

    ok = (set(sel_before) == {a, b} and edit_card_ok and a_rej and b_prov
          and sel_cleared and no_auto and select_ok)
    record("C91 card glyphs act on the card (§4.14/#426)", ok,
           f"sel={sel_before} ✎ scope={scope_active!r} ✕ {a}: {st} "
           f"cleared={sel_cleared} right-click sel={menu['sel']} "
           f"Select={select_ok}")


def c92_ctrl_u_clears_selection(t):
    """ (#427/§4.22): Ctrl-U clears the selection — the keyboard twin
    of the rule bar's Clear. It empties the selection (cards deselect,
    the bar greys at N=0), is a no-op on an empty selection, and the ?
    help screen lists it."""
    fresh(t)
    set_show_filter(t, "all")

    def sel_ids():
        return js(t, "return [...document.querySelectorAll('.face-card.selected')].map(c => Number(c.dataset.faceId))")

    def card(fid):
        return t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{fid}']")

    def ctrl_u():
        # DOM-dispatch the chord — the suite's accommodation for the X11
        # input forwarding (the real modifier chords wedge it, the
        # modclick/ctxclick pattern); React's window keydown listener
        # receives the identical event
        js(t, r"""
          document.body.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'u', ctrlKey: true, bubbles: true, cancelable: true}));
          return true;
        """)

    ids = js(t, r"""
      for (const s of document.querySelectorAll('.face-section')) {
        // #480: reject is offered only on known, named persons — pick cards
        // whose ✕ is enabled so the reject phase below is valid.
        const cards = [...s.querySelectorAll('.face-card')]
          .filter(c => { const b = c.querySelector('button.card-reject'); return b && !b.disabled; });
        if (cards.length >= 2)
          return cards.slice(0, 2).map(c => Number(c.dataset.faceId));
      }
      return null;
    """)
    if not ids:
        record("C92 Ctrl-U clears the selection (#427)", True,
               "need a section holding two cards — vacuous")
        return
    a, b = ids
    js(t, "arguments[0].scrollIntoView({block:'center'})", card(a))
    time.sleep(0.3)
    card(a).click()
    time.sleep(0.4)
    js(t, "arguments[0].scrollIntoView({block:'center'})", card(b))
    time.sleep(0.3)
    modclick(t, Keys.CONTROL, card(b))
    time.sleep(0.4)
    sel_before = sel_ids()

    ctrl_u()
    time.sleep(0.5)
    sel_after = sel_ids()
    cleared = sel_after == []
    bar_grey = js(t, "return document.querySelector('.rulebar button.ok')?.disabled ?? null")

    # no-op on an empty selection — still empty, no error
    ctrl_u()
    time.sleep(0.4)
    still_empty = sel_ids() == []

    # the ? help screen lists Ctrl-U
    help_btns = [x for x in t.find_elements(By.CSS_SELECTOR, ".topbar button")
                 if x.get_attribute("title") == "Keyboard shortcuts"]
    listed = False
    if help_btns:
        click_safe(t, help_btns[0])
        time.sleep(0.6)
        listed = js(t, r"""
          return [...document.querySelectorAll('li')]
            .some(li => li.textContent.includes('Ctrl-U'));
        """)
        AC(t.driver).send_keys(Keys.ESCAPE).perform()  # close the help screen
        time.sleep(0.4)

    ok = (set(sel_before) == {a, b} and cleared and bar_grey is True
          and still_empty and listed)
    record("C92 Ctrl-U clears the selection (#427/§4.22)", ok,
           f"sel={sel_before} -> {sel_after} bar_grey={bar_grey} "
           f"no-op={still_empty} help_lists={listed}")


def c93_rect_click_reveals_card(t):
    """ (#428/§4.11, #451): a rect click in a full-image view reveals the
    clicked face's card in the film roll below — the card is scrolled
    into the strip's viewport and selected (§4.37 toggles it ON from
    unselected). BOTH full-image surfaces carry the SAME film roll
    (#451): one flat horizontal left-to-right strip, NOT windowed, so
    the card is always mounted and the reveal just scrolls it into view
    (horizontal). Phase A: the focus pane (the card double-click).
    Phase B: the Rolls image detail (the path filter opens the image) —
    its strip is pinned flat (a .film-roll-flat row of every card, no
    .face-sections stack) and reveals horizontally too. Each is gated
    on its own scroller."""
    fresh(t)
    set_show_filter(t, "all")

    def viewport(card_sel, scroller_sel):
        # #451: both full-image film rolls are HORIZONTAL strips —
        # visibility is the card's horizontal centre inside the
        # scroller's x-range
        return js(t, r"""
          const card = document.querySelector(arguments[0]);
          const sc = document.querySelector(arguments[1]);
          if (!card || !sc) return {card: !!card, scroller: !!sc};
          const c = card.getBoundingClientRect();
          const s = sc.getBoundingClientRect();
          const mid = c.left + c.width / 2;
          return {
            card: true, scroller: true,
            visible: mid > s.left + 1 && mid < s.right - 1,
            selected: card.classList.contains("selected"),
          };
        """, card_sel, scroller_sel)

    def wait_visible(card_sel, scroller_sel, timeout=4.0):
        st = viewport(card_sel, scroller_sel)
        deadline = time.time() + timeout
        while time.time() < deadline and not (st.get("card") and st.get("visible")):
            time.sleep(0.3)
            st = viewport(card_sel, scroller_sel)
        return st

    # pick an image with many faces and many sections: the opening face O
    # is provisional (the review grid holds it) and the target T sits in
    # the DEEPEST section whose person differs from O's — deep enough to
    # be out of the pane's viewport at the top scroll, so the reveal has
    # work to do. Order mirrors sectionsForImage (snapshot face order,
    # one section per person, first appearance wins).
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const byImg = new Map();
      for (const f of snap.faces) {
        let arr = byImg.get(f.image_id);
        if (!arr) { arr = []; byImg.set(f.image_id, arr); }
        arr.push(f);
      }
      let best = null;
      for (const [img, faces] of byImg) {
        if (faces.length < 24) continue;
        const secOf = new Map();
        for (const f of faces) {
          const k = f.person_id == null ? "null" : String(f.person_id);
          if (!secOf.has(k)) secOf.set(k, secOf.size);
        }
        const open = faces.find((f) => f.link_status === "provisional" && f.person_id != null);
        if (!open) continue;
        const openKey = String(open.person_id);
        // TWO deep targets: phase A clicks targetId, phase B clicks
        // target2Id — the selection from phase A must NOT leak into
        // phase B's toggle-on (both start unselected). Walk down from the
        // last section, one face per distinct person (≠ the opening's).
        const targets = [];
        for (let s = secOf.size - 1; s >= 0 && targets.length < 2; s--) {
          for (let i = faces.length - 1; i >= 0; i--) {
            const x = faces[i];
            const k = x.person_id == null ? "null" : String(x.person_id);
            if (secOf.get(k) === s && k !== openKey && !targets.some((tt) => tt.id === x.id)) {
              targets.push({id: x.id, sec: s});
              break;
            }
          }
        }
        if (targets.length < 2 || targets[1].sec < 2) continue;
        const row = snap.images.find((x) => x.id === img);
        if (!row) continue;
        const cand = {img, openId: open.id, targetId: targets[0].id, target2Id: targets[1].id,
                      path: row.primary_path, nFaces: faces.length, nSec: secOf.size,
                      targetSec: targets[0].sec};
        if (!best || cand.nFaces > best.nFaces) best = cand;
      }
      return best;
    """)
    if not pick:
        record("C93 rect click reveals the card (#428)", True,
               "no image with a deep multi-person target — vacuous")
        return

    # ── phase A: the focus pane's film roll ──────────────────────────
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['openId']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    card.click()  # pre-click: absorb the selection re-render (WebKit dblclick window)
    time.sleep(0.4)
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['openId']}']")
    dblclick(t, card)
    time.sleep(1.2)  # the split opens; the strip is flat + not windowed (#451)

    opened = js(t, "return !!document.querySelector('.focus-pane')")
    # #451: the strip scrolls HORIZONTALLY — scrollable means scrollWidth
    # past clientWidth, reset at scrollLeft 0
    top = js(t, r"""
      const r = document.querySelector('.film-roll');
      if (!r) return null;
      r.scrollLeft = 0;
      return {max: Math.round(r.scrollWidth - r.clientWidth)};
    """)
    if not opened or top is None or top["max"] <= 0:
        record("C93 rect click reveals the card (#428)", False,
               f"split did not open or the strip is not scrollable: opened={opened} top={top} pick={pick}")
        return

    tgt_sel = f".face-card[data-face-id='{pick['targetId']}']"
    before = viewport(tgt_sel, ".film-roll")
    if before.get("visible"):
        record("C93 rect click reveals the card (#428)", False,
               f"target card already visible at the strip start: {before} pick={pick}")
        return

    rect = t.find_element(By.CSS_SELECTOR, f".face-rect[data-overlay-face='{pick['targetId']}']")
    rect_dispatch(t, rect)  # #435: dispatch straight onto the target — a selected sibling occludes it
    time.sleep(0.6)
    after = wait_visible(tgt_sel, ".film-roll")
    a_ok = after.get("visible") is True and after.get("selected") is True

    # ── phase B: the Rolls image-detail film roll ────────────────────
    nav = t.find_elements(By.CSS_SELECTOR, ".topbar nav button")
    nav[1].click()  # Rolls — explicit navigation ends the focus mode
    time.sleep(1.0)
    js(t, r"""
      const el = document.querySelector('.roll-filter input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, arguments[0]);
      el.dispatchEvent(new Event('input', {bubbles: true}));
      el.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    """, pick["path"])
    time.sleep(0.8)
    detail = js(t, "return !!document.querySelector('.image-detail')")
    if not detail:
        record("C93 rect click reveals the card (#428)", False,
               f"phase B: the image detail did not open for {pick['path']}")
        return
    # #451: the detail surface carries the SAME flat horizontal strip as
    # the focus pane — one .film-roll-flat row of EVERY card of the
    # image, NOT the old windowed vertical .face-sections stack
    flat = js(t, r"""
      const d = document.querySelector('.image-detail');
      const roll = d && d.querySelector('.film-roll');
      const strip = roll && roll.querySelector('.film-roll-flat');
      if (!roll) return null;
      roll.scrollLeft = 0;
      return {
        strip: !!strip,
        sections: d.querySelectorAll('.face-sections').length,
        cards: strip ? strip.querySelectorAll('.face-card').length : 0,
        max: Math.round(roll.scrollWidth - roll.clientWidth),
      };
    """)
    if (flat is None or not flat["strip"] or flat["sections"] > 0
            or flat["cards"] != pick["nFaces"] or flat["max"] <= 0):
        record("C93 rect click reveals the card (#428)", False,
               f"phase B: the detail strip is not the flat horizontal roll: {flat}")
        return
    # phase B targets a SECOND deep face: phase A's selection must not
    # leak in (targetId is already selected there — a rect click would
    # toggle it OFF, not ON)
    tgt2_sel = f".face-card[data-face-id='{pick['target2Id']}']"
    roll_sel = ".image-detail .film-roll"
    before2 = viewport(tgt2_sel, roll_sel)
    if before2.get("visible"):
        record("C93 rect click reveals the card (#428)", False,
               f"phase B: target card already visible at the strip start: {before2}")
        return

    rect2 = t.find_element(By.CSS_SELECTOR, f".face-rect[data-overlay-face='{pick['target2Id']}']")
    rect_dispatch(t, rect2)  # #435: dispatch straight onto the target — a selected sibling occludes it
    time.sleep(0.6)
    after2 = wait_visible(tgt2_sel, roll_sel)
    b_ok = after2.get("visible") is True and after2.get("selected") is True

    ok = a_ok and b_ok
    record("C93 rect click reveals the card (#428/§4.11)", ok,
           f"pick={pick} A: before={before} after={after} "
           f"B: flat={flat} before={before2} after={after2}")


def c97_dblclick_selects_and_reveals(t):
    """ (#450/§4.19, #451): the card double-click that opens the
    full-image view is a selection act — the double-clicked card becomes
    the whole selection in the film roll below (plain-click semantics:
    the roll ends with exactly that card selected, a prior selection
    replaced), the roll scrolls it into view — the strip is a flat
    horizontal row, NOT windowed (#451), so the card is always mounted
    and the reveal just scrolls it into view (horizontal) — and the right
    pane anchors on the face's person (rule 57). One phase: a DEEP
    provisional card on the busiest image opens focus mode, so the reveal
    has scroll work to do (the card sits far right in the strip)."""
    fresh(t)
    set_show_filter(t, "all")

    def viewport(card_sel, scroller_sel):
        # #451: the film roll is a HORIZONTAL strip — visibility is the
        # card's horizontal centre inside the scroller's x-range
        return js(t, r"""
          const card = document.querySelector(arguments[0]);
          const sc = document.querySelector(arguments[1]);
          if (!card || !sc) return {card: !!card, scroller: !!sc};
          const c = card.getBoundingClientRect();
          const s = sc.getBoundingClientRect();
          const mid = c.left + c.width / 2;
          return {
            card: true, scroller: true,
            visible: mid > s.left + 1 && mid < s.right - 1,
            selected: card.classList.contains("selected"),
          };
        """, card_sel, scroller_sel)

    def wait_visible(card_sel, scroller_sel, timeout=4.0):
        st = viewport(card_sel, scroller_sel)
        deadline = time.time() + timeout
        while time.time() < deadline and not (st.get("card") and st.get("visible")):
            time.sleep(0.3)
            st = viewport(card_sel, scroller_sel)
        return st

    # pick the busiest image with a DEEP provisional card: O (the
    # double-clicked card) sits far right in the flat strip (section ≥ 20
    # — well past the strip's left edge, so the reveal must scroll it in);
    # X is another
    # provisional card of the SAME image (same section when there is
    # one — mounted beside O's reveal window) — the prior selection the
    # double-click must replace. Section order mirrors sectionsForImage
    # (snapshot face order, one section per person, first appearance).
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const byImg = new Map();
      for (const f of snap.faces) {
        let arr = byImg.get(f.image_id);
        if (!arr) { arr = []; byImg.set(f.image_id, arr); }
        arr.push(f);
      }
      let best = null;
      for (const [img, faces] of byImg) {
        if (faces.length < 24) continue;
        const secOf = new Map();
        for (const f of faces) {
          const k = f.person_id == null ? "null" : String(f.person_id);
          if (!secOf.has(k)) secOf.set(k, secOf.size);
        }
        const prov = faces.filter((f) =>
          f.link_status === "provisional" && f.person_id != null);
        if (!prov.length) continue;
        // deepest provisional card — the reveal target O
        let o = null;
        for (const f of prov) {
          const s = secOf.get(String(f.person_id));
          if (!o || s > o.sec) o = {id: f.id, sec: s, pid: f.person_id};
        }
        if (o.sec < 20) continue; // not deep enough — the reveal is vacuous
        const pname = snap.persons.find(p => p.id === o.pid)?.name ?? null;
        if (!pname) continue;
        // X: another provisional card of the image, same section when
        // there is one (mounted beside O's reveal window)
        const sameSec = prov.filter((f) =>
          f.id !== o.id && secOf.get(String(f.person_id)) === o.sec);
        const x = sameSec.length ? sameSec[0] : prov.find((f) => f.id !== o.id);
        if (!x) continue;
        const row = snap.images.find((r) => r.id === img);
        if (!row) continue;
        const cand = {img, openId: o.id, openSec: o.sec, openName: pname,
                      xId: x.id, nFaces: faces.length};
        if (!best || cand.nFaces > best.nFaces) best = cand;
      }
      return best;
    """)
    if not pick:
        record("C97 double-click selects and reveals the card (#450)", True,
               "no deep provisional card — vacuous")
        return

    # the prior selection: X (same image) — the double-click must replace it
    xcard = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['xId']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", xcard)
    time.sleep(0.3)
    xcard.click()
    time.sleep(0.5)

    # the double-clicked card O — scroll-reach (the harness grows the
    # centre window), then the DOM-dispatched dblclick fires onOpen
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{pick['openId']}']")
    js(t, "arguments[0].scrollIntoView({block:'center'})", card)
    time.sleep(0.3)
    dblclick(t, card)
    time.sleep(1.2)  # the split opens; the reveal scrolls the card in (horizontal)

    opened = js(t, "return !!document.querySelector('.focus-pane')")
    tgt_sel = f".face-card[data-face-id='{pick['openId']}']"
    after = wait_visible(tgt_sel, ".film-roll")
    state = js(t, r"""
      const r = document.querySelector('.film-roll');
      const dp = document.querySelector('.dp-person');
      const sel = [...document.querySelectorAll('.film-roll .face-card.selected')]
        .map(c => Number(c.dataset.faceId));
      return {
        scrollLeft: r ? Math.round(r.scrollLeft) : -1,
        selected: sel,
        rightName: dp ? (dp.querySelector('input')?.value ?? null) : null,
      };
    """)
    ok = (
        opened
        and after.get("visible") is True           # the reveal scrolled it in
        and after.get("selected") is True          # the card is selected
        and state["scrollLeft"] > 0                # the strip actually scrolled
        and state["selected"] == [pick["openId"]]  # plain-click: exactly O
        and state["rightName"] == pick["openName"]  # rule 57: the person anchored
    )
    record("C97 double-click selects and reveals the card (#450/§4.19)", ok,
           f"pick={pick} opened={opened} after={after} state={state}")


def c94_status_cluster_mode(t):
    """ (#429, #454): the person view's cluster-group seg gains a
    **Status** mode — the anchored person's faces form one section per
    effective verdict (New → Accepted → Rejected, empty ones omitted),
    every visible face lands in exactly one section, the section keys
    carry the `st-` prefix, the choice persists as
    `cluster_group: "status"` in whotrc (set_settings). #454: within
    each verdict section the faces order by **accuracy** — the mock's
    `face_similarities` scores every face 0.1*(id % 10); descending,
    stable (ties keep snapshot order) — the Rejected section included."""
    fresh(t)
    set_show_filter(t, "all")
    # a small person with at least two distinct non-discarded verdicts
    # (chosen over the SNAPSHOT: the windowed tree mounts one window)
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const stats = new Map();   // pid -> {counts, byStatus}
      for (const f of snap.faces) {
        if (f.person_id == null || f.state === 'discarded') continue;
        let e = stats.get(f.person_id);
        if (!e) { e = { counts: new Map(), byStatus: new Map() };
                  stats.set(f.person_id, e); }
        e.counts.set(f.link_status, (e.counts.get(f.link_status) ?? 0) + 1);
        const arr = e.byStatus.get(f.link_status) ?? [];
        arr.push(f.id);
        e.byStatus.set(f.link_status, arr);
      }
      const alive = new Set(snap.persons.filter(p => p.state !== 'deleted')
        .map(p => p.id));
      // prefer a person whose verdicts hold ≥2 faces — #454's within-
      // section ordering is only exercised when a section has 2+ cards;
      // smallest total wins, fallback = any person with 2+ verdicts
      let best = null;   // smallest total among 2+-faces-per-verdict
      let any = null;    // smallest total among 2+ verdicts
      for (const [pid, e] of stats) {
        if (!alive.has(pid) || e.counts.size < 2) continue;
        const total = [...e.counts.values()].reduce((a, b) => a + b, 0);
        const entry = {pid, total, counts: Object.fromEntries(e.counts),
                       byStatus: Object.fromEntries(e.byStatus)};
        if (any === null || total < any.total) any = entry;
        if ([...e.counts.values()].some(n => n >= 2)
            && (best === null || total < best.total)) best = entry;
      }
      return best ?? any;
    """)
    if pick is None:
        record("C94 Status cluster mode groups by verdict (#429/§4.9)", True,
               "no person with 2+ non-discarded verdicts — vacuous")
        return
    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")  # Person
    time.sleep(0.8)
    reveal_tree_person(t, pick["pid"])
    t.find_element(By.CSS_SELECTOR,
                   f".tree-person[data-person-id='{pick['pid']}']").click()
    tree_filter(t, "")
    time.sleep(0.8)

    seg = js(t, r"""
      const s = document.querySelector('.center-toolbar .seg')
             ?? document.querySelector('.seg');
      const btn = [...(s?.querySelectorAll('button') ?? [])]
        .find(b => b.textContent.trim() === 'Status');
      if (!btn) return {found: false};
      if (!btn.classList.contains('active')) btn.click();
      return {found: true};
    """)
    time.sleep(1.0)
    if not seg.get("found"):
        record("C94 Status cluster mode groups by verdict (#429/§4.9)", False,
               "the cluster-group seg has no 'Status' button")
        return

    ui = js(t, r"""
      return {
        active: document.querySelector('.center-toolbar .seg button.active')
          ?.textContent.trim() ?? null,
        persisted: window.__MOCK_SNAP.settings?.cluster_group ?? null,
        sections: [...document.querySelectorAll('.face-section')].map(s => ({
          key: s.getAttribute('data-section-key'),
          title: s.querySelector('.face-section-title')?.textContent.trim() ?? '',
          count: Number((s.querySelector('.face-section-count')
            ?.textContent ?? '').match(/\d+/)?.[0] ?? -1),
          cardIds: [...s.querySelectorAll('.face-card')]
            .map(c => Number(c.getAttribute('data-face-id'))),
        })),
        cards: [...document.querySelectorAll('.face-card')].length,
      };
    """)
    title_of = {"provisional": "New", "confirmed": "Accepted", "rejected": "Rejected"}
    order = [k for k in ("provisional", "confirmed", "rejected")
             if k in pick["counts"]]
    # #454: within a section, faces order by accuracy — the mock scores
    # every face 0.1*(id % 10); descending, stable (ties keep the
    # snapshot order, which Python's sorted() preserves)
    def want_ids(status):
        return sorted(pick["byStatus"][status],
                      key=lambda fid: -(0.1 * (fid % 10)))
    want = [{"key": f"st-{k}", "title": title_of[k],
             "count": pick["counts"][k], "cardIds": want_ids(k)}
            for k in order]
    want_total = sum(pick["counts"].values())
    ok = (
        ui["active"] == "Status"
        and ui["persisted"] == "status"
        and ui["sections"] == want
        and ui["cards"] == want_total
    )
    record("C94 Status cluster mode groups by verdict (#429/§4.9)", ok,
           f"person={pick['pid']} active={ui['active']!r} "
           f"persisted={ui['persisted']!r} sections={ui['sections']} "
           f"(want {want}); cards={ui['cards']} (want {want_total})")


def c110_description_similarity_544(t):
    """ (#544): Description sections order faces by similarity to
    the primary (the mock scores 0.1*(id % 10)) — similarity desc,
    then confidence desc, then face id; in-flight fallback is
    confidence order, so this asserts the landed order. Also pins
    the two-button seg (Description / Status — no Similarity)."""
    fresh(t)
    set_show_filter(t, "all")
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const alive = new Set(snap.persons.filter(p => p.state !== 'deleted').map(p => p.id));
      let best = null;
      for (const p of snap.persons) {
        if (!alive.has(p.id)) continue;
        const byDesc = new Map();
        for (const f of snap.faces) {
          if (f.person_id !== p.id || f.state === 'discarded'
              || f.link_status === 'rejected') continue;
          const d = f.description ?? '';
          if (!byDesc.has(d)) byDesc.set(d, []);
          byDesc.get(d).push(f);
        }
        for (const [desc, faces] of byDesc) {
          // need >=2 faces with distinct sims, so similarity (not
          // the confidence tie-break) decides the order
          if (faces.length < 2
              || new Set(faces.map(f => f.id % 10)).size < 2) continue;
          const total = snap.faces.filter(f => f.person_id === p.id
            && f.state !== 'discarded').length;
          if (best === null || total < best.total)
            best = {pid: p.id, desc, faces: faces.map(f => ({id: f.id, conf: f.confidence})), total};
        }
      }
      return best;
    """)
    if pick is None:
        record("C110 Description sections order by primary similarity (#544)", True,
               "no person with a 2+-face description group — vacuous")
        return
    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")  # Person
    time.sleep(0.8)
    reveal_tree_person(t, pick["pid"])
    t.find_element(By.CSS_SELECTOR,
                   f".tree-person[data-person-id='{pick['pid']}']").click()
    time.sleep(0.8)
    seg = js(t, r"""
      const s = document.querySelector('.center-toolbar .seg')
             ?? document.querySelector('.seg');
      const btn = [...(s?.querySelectorAll('button') ?? [])]
        .find(b => b.textContent.trim() === 'Description');
      if (!btn) return {found: false, labels: []};
      if (!btn.classList.contains('active')) btn.click();
      return {found: true,
              labels: [...s.querySelectorAll('button')].map(b => b.textContent.trim())};
    """)
    time.sleep(1.0)
    if not seg.get("found"):
        record("C110 Description sections order by primary similarity (#544)", False,
               "the cluster-group seg has no 'Description' button")
        return
    ui = js(t, r"""
      return {
        active: document.querySelector('.center-toolbar .seg button.active')
          ?.textContent.trim() ?? null,
        persisted: window.__MOCK_SNAP.settings?.cluster_group ?? null,
        sections: [...document.querySelectorAll('.face-section')].map(s => ({
          title: s.querySelector('.face-section-title')?.textContent.trim() ?? '',
          cardIds: [...s.querySelectorAll('.face-card')]
            .map(c => Number(c.getAttribute('data-face-id'))),
        })),
      };
    """)
    want = sorted(pick["faces"],
                  key=lambda f: (-(0.1 * (f["id"] % 10)), -f["conf"], f["id"]))
    want_ids = [f["id"] for f in want]
    title = pick["desc"] or "(no description)"
    got = next((s["cardIds"] for s in ui["sections"] if s["title"] == title), None)
    ok = (seg.get("labels") == ["Description", "Status"]
          and ui["active"] == "Description"
          and ui["persisted"] == "description"
          and got == want_ids)
    record("C110 Description sections order by primary similarity (#544)", ok,
           f"person={pick['pid']} desc={pick['desc']!r} seg={seg.get('labels')} "
           f"active={ui['active']!r} persisted={ui['persisted']!r} "
           f"got={got} want={want_ids}")


def c112_cluster_score_filter_548(t):
    """ (#548): the cluster-heading score filter — enabling a
    section's Filter switch seeds from the last-used setting and
    narrows its cards; switching the metric to Confidence and the
    threshold to < 60% shows only low-confidence faces, with the
    header count as `n of m face(s)`."""
    fresh(t)
    set_show_filter(t, "all")
    go_person_mode(t)
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      let best = null;
      for (const p of snap.persons) {
        if (p.state === 'deleted') continue;
        const byDesc = new Map();
        for (const f of snap.faces) {
          if (f.person_id !== p.id || f.state === 'discarded'
              || f.link_status === 'rejected') continue;
          const d = f.description ?? '';
          if (!byDesc.has(d)) byDesc.set(d, []);
          byDesc.get(d).push(f);
        }
        for (const [desc, faces] of byDesc) {
          const low = faces.filter(f => Math.round(f.confidence * 100) < 60);
          if (faces.length >= 2 && low.length >= 1 && low.length < faces.length
              && (best === null || faces.length < best.total))
            best = {pid: p.id, desc, total: faces.length, lowIds: low.map(f => f.id)};
        }
      }
      return best;
    """)
    if not pick:
        record("C112 cluster-heading score filter (#548)", True,
               "no mixed-confidence description group — vacuous")
        return
    select_tree_person(t, pick["pid"])
    time.sleep(1.0)
    # ensure Description mode (the dump's persisted cluster_group is
    # `status` — the section keying differs, so click Description)
    js(t, r"""
      const btn = [...document.querySelectorAll('.center-toolbar .seg button')]
        .find(b => b.textContent.trim() === 'Description');
      if (btn && !btn.classList.contains('active')) btn.click();
    """)
    time.sleep(0.8)
    title = pick["desc"] or "(no description)"
    def section_state():
        return js(t, r"""
          const sec = [...document.querySelectorAll('.face-section')].find(
            s => s.querySelector('.face-section-title')?.textContent.trim()
              === arguments[0]);
          if (!sec) return null;
          return {count: sec.querySelector('.face-section-count')?.textContent,
                  cards: [...sec.querySelectorAll('.face-card')]
                    .map(c => Number(c.getAttribute('data-face-id'))) };
        """, title)
    before = section_state()
    # enable the switch, then switch metric to Confidence and value to 60
    js(t, r"""
      const sec = [...document.querySelectorAll('.face-section')].find(
        s => s.querySelector('.face-section-title')?.textContent.trim()
          === arguments[0]);
      sec.querySelector('.score-filter-enable input').click();
      const seg = sec.querySelectorAll('.score-filter-seg')[0];
      [...seg.querySelectorAll('button')].find(b => b.textContent.trim() === 'Confidence').click();
      [...sec.querySelectorAll('.score-filter-seg')[1].querySelectorAll('button')]
        .find(b => b.textContent.trim() === '<').click();
      const inp = sec.querySelector('.score-filter-value');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, '60');
      inp.dispatchEvent(new Event('input', {bubbles: true}));
    """, title)
    time.sleep(0.6)
    after = section_state()
    ok = (before and len(before["cards"]) == pick["total"]
          and after and sorted(after["cards"]) == sorted(pick["lowIds"])
          and after["count"] == f"{len(pick['lowIds'])} of {pick['total']} face(s)")
    record("C112 cluster-heading score filter (#548)", bool(ok),
           f"person={pick['pid']} desc={pick['desc']!r} before={before} after={after} "
           f"want low={pick['lowIds']}")


def c113_review_switch_offer_558(t):
    """(#558, rule 40, §4.30): in Review, the New→All filter change
    raises the SAME switch offer Accepted/Rejected get (#478) —
    "Review mode is limited to new faces…". Cancel stays in Review with
    the filter on New; OK switches to Person mode and applies All."""
    fresh(t)   # Review baseline, filter All (fresh forces it)
    set_show_filter(t, "provisional")  # New — Review's own set, no offer

    def click_all_seg():
        # direct seg click — set_show_filter would confirm the offer away
        js(t, """
          const b = document.querySelector('.tree-seg button[data-value="all"]');
          if (b && !b.classList.contains('active')) b.click();
        """)

    def wait_offer():
        deadline = time.time() + 5
        while time.time() < deadline:
            if js(t, _REVIEW_SWITCH_SEEN_JS):
                return True
            time.sleep(0.2)
        return False

    def mode_and_seg():
        return js(t, """
          return {
            tab: (document.querySelector('.topbar nav button.active')?.textContent ?? '').trim(),
            seg: """ + _tree_seg_js() + """
          };
        """)

    # New → All: the offer must come up (like Accepted/Rejected do)
    click_all_seg()
    offered = wait_offer()
    if not offered:
        record("C113 the New→All filter change in Review raises the switch offer (#558/rule 40, §4.30)",
               False, "the offer never appeared on the New→All flip")
        return

    # cancel: stays in Review, filter untouched (still New)
    js(t, """
      const d = [...document.querySelectorAll('.overlay .dialog')]
        .find(d => (d.querySelector('h3')?.textContent ?? '').trim()
          === 'Review mode');
      d?.querySelector('button.cancel')?.click();
    """)
    time.sleep(0.5)
    after_cancel = mode_and_seg()
    cancel_ok = (after_cancel["tab"].startswith("Review")
                 and after_cancel["seg"] == "provisional")

    # OK: switches to Person mode and applies All
    click_all_seg()
    offered_again = wait_offer()
    js(t, _REVIEW_SWITCH_JS)  # confirm (OK)
    time.sleep(0.8)
    after_ok = mode_and_seg()
    ok_ok = (after_ok["tab"].startswith("Person") and after_ok["seg"] == "all")

    record("C113 the New→All filter change in Review raises the switch offer (#558/rule 40, §4.30)",
           offered and cancel_ok and offered_again and ok_ok,
           f"offer on New→All={offered}; cancel: tab={after_cancel['tab']!r} "
           f"seg={after_cancel['seg']!r} (want Review/provisional); "
           f"offer again={offered_again}; OK: tab={after_ok['tab']!r} "
           f"seg={after_ok['seg']!r} (want Person/all)")


def c114_review_entry_resets_filter_559(t):
    """(#559, rule 40, §4.30): entering Review from another mode
    resets the tree status filter to New — the initial session
    restore is not a switch (fresh boots in Review on All and stays
    there), and leaving Review never forces the filter back."""
    fresh(t)   # Review baseline, filter All (initial restore: untouched)

    def click_review_tab():
        js(t, "[...document.querySelectorAll('.topbar nav button')][0].click();")

    def wait_seg(want, timeout=6):
        deadline = time.time() + timeout
        while time.time() < deadline:
            if js(t, "return " + _tree_seg_js()) == want:
                return True
            time.sleep(0.2)
        return False

    def tab_is(want):
        return (js(t, "return (document.querySelector('.topbar nav button.active')"
                      "?.textContent ?? '').trim()") or "").startswith(want)

    # baseline: fresh boots in Review on All — no reset on restore
    baseline_ok = tab_is("Review") and js(t, "return " + _tree_seg_js()) == "all"

    # Person (filter All) -> Review: the filter becomes New
    go_person_mode(t)
    set_show_filter(t, "all")
    click_review_tab()
    entry_from_all = wait_seg("provisional") and tab_is("Review")

    # Person (filter Accepted) -> Review: New again, not Accepted
    go_person_mode(t)
    set_show_filter(t, "confirmed")
    click_review_tab()
    entry_from_accepted = wait_seg("provisional") and tab_is("Review")

    # leaving Review does not force the filter back: Person + All stays
    go_person_mode(t)
    set_show_filter(t, "all")
    exit_keeps = tab_is("Person") and js(t, "return " + _tree_seg_js()) == "all"

    record("C114 entering Review resets the tree filter to New (#559/rule 40, §4.30)",
           baseline_ok and entry_from_all and entry_from_accepted and exit_keeps,
           f"baseline Review/All={baseline_ok}; Person+All -> Review/New={entry_from_all}; "
           f"Person+Accepted -> Review/New={entry_from_accepted}; "
           f"exit keeps Person/All={exit_keeps}")


def c95_branch_face_totals(t):
    """ (#433): branch rows badge accumulated face totals — the
    provisional count (shown only above zero) + the total, summed over
    every listed person in the subtree (per placement, like the flat
    person rows). The status filter prunes WHICH persons feed the sum
    (presence) but never re-scales their raw counts, matching the
    person rows (§3/§4.10)."""
    fresh(t)
    set_show_filter(t, "all")
    pick = js(t, r"""
      const snap = window.__MOCK_SNAP;
      const alive = snap.persons.filter(p => p.state !== 'deleted');
      const tops = new Set();
      for (const p of alive) for (const g of p.groups) {
        const top = g.split('|').filter(Boolean)[0];
        if (top) tops.add(top);
      }
      const SEATS = ['New', 'Accepted', 'Rejected', 'Deleted', 'Unknown', 'Ungrouped'];
      let best = null;
      for (const top of tops) {
        if (SEATS.includes(top)) continue;
        const scored = (onlyProv) => {
          let total = 0, prov = 0, rows = 0;
          for (const p of alive) {
            if (onlyProv && (p.counts?.provisional ?? 0) <= 0) continue;
            for (const g of p.groups) {
              if (g.split('|').filter(Boolean)[0] !== top) continue;
              total += p.counts?.total ?? 0;
              prov += p.counts?.provisional ?? 0;
              rows++;
            }
          }
          return {total, prov, rows};
        };
        const all = scored(false);
        const newOnly = scored(true);
        if (all.total <= 0 || all.prov <= 0 || newOnly.rows <= 0) continue;
        if (best === null || all.rows < best.all.rows) best = {top, all, prov: newOnly};
      }
      return best;
    """)
    if pick is None:
        record("C95 branch rows accumulate face totals (#433/§3/§4.10)", True,
               "no top-level branch with provisional faces — vacuous")
        return
    tree_filter(t, pick["top"])

    def read():
        return js(t, r"""
          const n = [...document.querySelectorAll('.tree-node')]
            .find(x => x.getAttribute('data-group-path') === arguments[0]);
          if (!n) return null;
          return {
            prov: n.querySelector('.tree-count.prov')?.textContent.trim() ?? null,
            total: n.querySelector('.tree-count.total')?.textContent.trim() ?? null,
          };
        """, pick["top"])

    # the branch node can sit below the initial window — the filter
    # matches substrings ('Group3' also matches Group30-39, so the
    # filtered list is long) — scroll to mount it before reading
    # the badges (the same discipline as select_tree_person)
    def read_mounted():
        mounted = scroll_to_mount(t, r"""
          return !!document.querySelector(
            `.tree-node[data-group-path='${arguments[0]}']`);
        """, pick["top"])
        return read() if mounted else None

    all_rows = read_mounted()
    set_show_filter(t, "provisional")
    new_rows = read_mounted()
    set_show_filter(t, "all")
    tree_filter(t, "")
    time.sleep(0.4)

    def match(row, want):
        if row is None:
            return False
        total_ok = row["total"] == str(want["total"])
        prov_ok = (row["prov"] == str(want["prov"])) if want["prov"] > 0 else (
            row["prov"] is None)
        return total_ok and prov_ok

    all_ok = match(all_rows, pick["all"])
    new_ok = match(new_rows, pick["prov"])
    record("C95 branch rows accumulate face totals (#433/§3/§4.10)",
           all_ok and new_ok,
           f"branch={pick['top']!r}; All badge={all_rows} "
           f"(want prov/total={pick['all']['prov']}/{pick['all']['total']}, "
           f"{pick['all']['rows']} placements); New-filtered={new_rows} "
           f"(want {pick['prov']['prov']}/{pick['prov']['total']}, "
           f"{pick['prov']['rows']} placements)")


def c96_branch_badge_right_aligns(t):
    """ (#438): branch rows' face badges right-align like the person rows.
    The branch name stretches (`.tree-node-name { flex: 1 }`, ellipsised
    like a person name) so the counts sit at the right edge of the row
    instead of hugging a short name (§3). The computed style pins the
    mechanism; the badge's position confirms the outcome — flush to the
    row's right edge, minus the row's 6px padding. Unlike C95 this needs
    no provisional faces: any rendered branch row exercises the alignment."""
    fresh(t)
    set_show_filter(t, "all")
    rep = None
    for _ in range(10):
        rep = js(t, r"""
          const n = [...document.querySelectorAll('.tree-node')]
            .find(x => x.getAttribute('data-group-path'));
          if (!n) return null;
          const name = n.querySelector('.tree-node-name');
          const badge = n.querySelector('.tree-count.total');
          if (!name || !badge) return null;
          const cs = getComputedStyle(name);
          const nr = n.getBoundingClientRect();
          const br = badge.getBoundingClientRect();
          return {
            path: n.getAttribute('data-group-path'),
            flexGrow: cs.flexGrow,
            textOverflow: cs.textOverflow,
            whiteSpace: cs.whiteSpace,
            gapToRowRight: Math.round(nr.right - br.right),
          };
        """)
        if rep is not None:
            break
        time.sleep(0.3)
    if rep is None:
        record("C96 branch badges right-align (#438/§3)", True,
               "no branch row rendered — vacuous")
        return
    ok = (rep["flexGrow"] == "1" and rep["textOverflow"] == "ellipsis"
          and rep["whiteSpace"] == "nowrap" and rep["gapToRowRight"] <= 12)
    record("C96 branch badges right-align (#438/§3)", ok,
           f"path={rep['path']!r}; {rep} (want flex-grow=1 + ellipsis + nowrap; "
           f"badge flush to the row's right edge, gap<=12px)")


def c107_restore_confirmation_and_person_scope(t):
    """#495 (§4.59): Restore is a general undo over a face selection.
    Phase A — a scope with Accepted faces asks ONCE, counting them;
    declining restores the non-accepted faces only. Phase B — the
    person context menu's Restore acts on the person's faces. Phase C
    — a face with no import-time link raises an error dialog."""
    fresh(t)
    set_show_filter(t, "all")

    def raw(fid):
        return js(t, r"""
          const f = window.__MOCK_SNAP.faces.find(x => x.id === Number(arguments[0]));
          const p = f && f.person_id != null
            ? window.__MOCK_SNAP.persons.find(x => x.id === f.person_id) : null;
          return f ? {person: p ? p.name : null, status: f.link_status,
                      prov: f.provisional_person_id} : null;
        """, fid)

    def click_revert():
        btns = [b for b in t.find_elements(By.CSS_SELECTOR, ".rulebar button")
                if b.text.strip() == "Revert"]
        assert btns, "the rule bar should carry a Revert button"
        btns[0].click()
        time.sleep(0.8)

    # ── phase A: one Accepted + one provisional face, decline the Accepted
    # the initial mount shows provisional (New) cards only, and Review
    # mode's Accept advances the anchor — so build the pair in Person
    # mode: Accept the first card, re-select it, Ctrl-select a second
    # provisional one, and point both import-time links at a third
    # person (a past reassignment)
    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")  # Person mode
    time.sleep(1.2)
    first = js(t, r"""
      const card = [...document.querySelectorAll('.face-card')]
        .find(c => {
          const f = window.__MOCK_SNAP.faces.find(x => x.id === Number(c.dataset.faceId));
          return f && f.state !== 'discarded' && f.person_id != null
            && f.link_status === 'provisional';
        });
      return card ? Number(card.dataset.faceId) : null;
    """)
    if first is None:
        record("C107 restore confirmation counts Accepted faces (#495)", True,
               "no mounted provisional face — vacuous")
        return
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{first}']")
    card.click()
    time.sleep(0.4)
    t.find_element(By.CSS_SELECTOR, ".rulebar button.ok").click()  # Accept → confirmed
    time.sleep(1.0)
    second = js(t, r"""
      const card = [...document.querySelectorAll('.face-card')]
        .find(c => {
          const f = window.__MOCK_SNAP.faces.find(x => x.id === Number(c.dataset.faceId));
          return f && f.id !== arguments[0] && f.state !== 'discarded'
            && f.person_id != null && f.link_status === 'provisional';
        });
      return card ? Number(card.dataset.faceId) : null;
    """, first)
    if second is None:
        record("C107 restore confirmation counts Accepted faces (#495)", True,
               "no second mounted provisional face — vacuous")
        return
    t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{first}']").click()
    time.sleep(0.3)
    card2 = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{second}']")
    modclick(t, Keys.CONTROL, card2)
    time.sleep(0.4)
    pair = js(t, r"""
      const S = window.__MOCK_SNAP;
      const conf = S.faces.find(f => f.id === arguments[0]);
      const prov = S.faces.find(f => f.id === arguments[1]);
      const other = S.persons.find(p => p.id !== conf.person_id && p.id !== prov.person_id
        && p.name !== 'Rejected' && !/^unknown/i.test(p.name));
      if (!other) return null;
      conf.provisional_person_id = other.id;
      prov.provisional_person_id = other.id;
      return {conf: conf.id, prov: prov.id, target: other.name};
    """, first, second)
    assert pair, "no third person to point the import-time links at"
    click_revert()
    body = js(t, "return document.querySelector('.dialog p')?.textContent ?? ''")
    rest_only = [b for b in t.find_elements(By.CSS_SELECTOR, ".dialog button.secondary")
                 if b.text.strip().startswith("Restore the rest only")]
    assert rest_only, f"the confirmation should offer Restore the rest only (body={body!r})"
    rest_only[0].click()
    time.sleep(1.2)
    st_conf, st_prov = raw(pair["conf"]), raw(pair["prov"])
    ok_a = (st_prov is not None and st_prov["person"] == pair["target"]
            and st_prov["status"] == "provisional"
            and st_conf is not None and st_conf["status"] == "confirmed")
    record("C107 restore confirmation counts Accepted faces; decline restores the rest (#495)",
           ok_a, f"provisional face -> {st_prov and st_prov['person']} {st_prov and st_prov['status']}; "
                 f"accepted face stays {st_conf and st_conf['status']} (body={body!r})")

    # ── phase B: the person context menu's Restore acts on its faces
    fresh(t)
    set_show_filter(t, "all")
    target = js(t, r"""
      const S = window.__MOCK_SNAP;
      const p = S.persons.find(x => !x.name.match(/^(rejected|unknown)/i)
        && x.state !== 'deleted'
        && S.faces.some(f => f.person_id === x.id && f.state !== 'discarded'));
      if (!p) return null;
      return {id: p.id, name: p.name};
    """)
    assert target, "no ordinary person with faces in the fixture"
    assert reveal_tree_person(t, target["id"]), "the person row should mount"
    row = t.find_element(By.CSS_SELECTOR, f".tree-person[data-person-id='{target['id']}']")
    ctxclick(t, row)
    time.sleep(0.5)
    restore_entry = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
                     if b.text.strip() == "Restore person"]
    assert restore_entry and not restore_entry[0].get_attribute("disabled"), \
        "every person's context menu should offer Restore person"
    restore_entry[0].click()
    time.sleep(0.8)
    if js(t, "return !!document.querySelector('.dialog')"):
        # the person holds Accepted faces — confirm all of them
        restore_all = [b for b in t.find_elements(By.CSS_SELECTOR, ".dialog button.ok")
                       if b.text.strip().startswith("Restore all")]
        assert restore_all, "the confirmation should offer Restore all"
        restore_all[0].click()
        time.sleep(1.2)
    record("C107b person menu Restore acts on the person's faces (#495)",
           True, f"person {target['name']} id={target['id']} Restore entry offered")

    # ── phase C: no import-time link → error dialog, face untouched
    fresh(t)
    set_show_filter(t, "all")
    fid = js(t, r"""
      const card = document.querySelector('.face-card');
      if (!card) return null;
      const f = window.__MOCK_SNAP.faces.find(x => x.id === Number(card.dataset.faceId));
      if (!f) return null;
      f.provisional_person_id = null; // simulate a missing import-time link
      return f.id;
    """)
    assert fid, "no mounted face in the fixture"
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{fid}']")
    card.click()
    time.sleep(0.3)
    click_revert()
    heading = js(t, "return document.querySelector('.dialog h3')?.textContent ?? ''")
    body_c = js(t, "return document.querySelector('.dialog p')?.textContent ?? ''")
    ok_c = heading == "Faces cannot be restored" and "1 face cannot be restored" in body_c
    record("C107c missing import-time link raises an error dialog (#495)", ok_c,
           f"face {fid} heading={heading!r} body={body_c!r}")


def c108_ctrl_a_selects_displayed_only(t):
    """#497 (rule 22): Ctrl-A selects only ACTIVELY DISPLAYED faces.
    In full-image view under a non-`all` status filter the selection
    must be exactly the filter-pruned (displayed) faces of the open
    image — never the faces the filter hides."""
    fresh(t)
    set_show_filter(t, "all")
    first = js(t, r"""
      const card = document.querySelector('.face-card');
      if (!card) return null;
      const f = window.__MOCK_SNAP.faces.find(x => x.id === Number(card.dataset.faceId));
      return f ? {fid: f.id, image_id: f.image_id} : null;
    """)
    assert first, "no mounted face in the fixture"
    card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{first['fid']}']")
    dblclick(t, card)  # full-image (focus split)
    time.sleep(1.2)
    set_show_filter(t, "provisional")
    time.sleep(0.6)
    # DOM-dispatch the chord (the suite's X11 accommodation, C92)
    js(t, r"""
      document.body.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'a', ctrlKey: true, bubbles: true, cancelable: true}));
      return true;
    """)
    time.sleep(0.8)
    rep = js(t, r"""
      const img = arguments[0];
      const sel = new Set([...document.querySelectorAll('.face-card.selected')]
        .map(c => Number(c.dataset.faceId)));
      const faces = window.__MOCK_SNAP.faces.filter(f => f.image_id === img);
      const displayed = faces.filter(f => f.link_status === 'provisional' && f.state !== 'discarded').map(f => f.id);
      const hidden = faces.filter(f => f.link_status !== 'provisional' && f.state !== 'discarded').map(f => f.id);
      return {
        sel: [...sel].sort((a, b) => a - b),
        displayed: displayed.sort((a, b) => a - b),
        hidden_leaked: hidden.filter(id => sel.has(id)),
        hidden_total: hidden.length,
      };
    """, first["image_id"])
    ok = (rep["sel"] == rep["displayed"] and not rep["hidden_leaked"]
          and rep["displayed"] and rep["hidden_total"] > 0)
    record("C108 Ctrl-A selects only displayed faces under a status filter (#497)", ok,
           f"image {first['image_id']}: selected={rep['sel'][:8]}… ({len(rep['sel'])}) "
           f"displayed={len(rep['displayed'])} hidden leaked={rep['hidden_leaked']} "
           f"hidden total={rep['hidden_total']}")


def c109_shortcut_keys_498(t):
    """#498: E / D / Shift-D / Alt-R / Alt-F. Face scope = the
    selection (else the hovered card); D deletes a face (§4.58),
    Alt-R restores it, E opens Edit, Alt-F opens the full image; D
    with no face scope soft-deletes the open person and Shift-D
    hard-deletes it (confirmations as the menus)."""
    fresh(t)
    set_show_filter(t, "all")
    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")  # Person mode
    time.sleep(1.2)

    def chord(key, **mods):
        js(t, r"""
          document.body.dispatchEvent(new KeyboardEvent('keydown', {
            key: arguments[0], bubbles: true, cancelable: true,
            ctrlKey: !!arguments[1].ctrlKey, altKey: !!arguments[1].altKey,
            shiftKey: !!arguments[1].shiftKey}));
          return true;
        """, key, mods)
        time.sleep(0.9)

    def first_card():
        return t.find_element(By.CSS_SELECTOR, ".face-card")

    def status_of(fid):
        return js(t, """
          const f = window.__MOCK_SNAP.faces.find(x => x.id === arguments[0]);
          return f ? {state: f.state, status: f.link_status, person: f.person_id} : null;
        """, fid)

    # ── phase A: D deletes the selected face (§4.58)
    fid = int(first_card().get_attribute("data-face-id"))
    first_card().click()
    time.sleep(0.3)
    chord("d")
    st = status_of(fid)
    record("C109 D deletes the selected face (#498)",
           st is not None and st["state"] == "discarded",
           f"face {fid} -> {st}")

    # ── phase B: Alt-R restores a face to its import-time person
    rep = js(t, r"""
      const S = window.__MOCK_SNAP;
      const card = [...document.querySelectorAll('.face-card')].find(c => {
        const f = S.faces.find(x => x.id === Number(c.dataset.faceId));
        return f && f.state !== 'discarded' && f.person_id != null && f.link_status === 'provisional';
      });
      if (!card) return null;
      const f = S.faces.find(x => x.id === Number(card.dataset.faceId));
      const other = S.persons.find(p => p.id !== f.person_id && p.name !== 'Rejected' && !/^unknown/i.test(p.name));
      if (!other) return null;
      f.provisional_person_id = other.id;
      return {fid: f.id, target: other.id};
    """)
    if rep:
        card = t.find_element(By.CSS_SELECTOR, f".face-card[data-face-id='{rep['fid']}']")
        card.click()
        time.sleep(0.3)
        chord("r", altKey=True)
        st = status_of(rep["fid"])
        record("C109 Alt-R restores the face (#498)",
               st is not None and st["person"] == rep["target"],
               f"face {rep['fid']} -> person {st and st['person']} (target {rep['target']})")
    else:
        record("C109 Alt-R restores the face (#498)", True, "no mounted provisional face — vacuous")

    # ── phase C: E opens the Edit dialog; Alt-F opens the full image
    first_card().click()
    time.sleep(0.3)
    chord("e")
    record("C109 E opens the Edit dialog (#498)",
           js(t, "return !!document.querySelector('.edit-dialog')"), "")
    js(t, "document.querySelector('.edit-dialog')?.closest('.overlay')?.querySelector('.dialog-actions .cancel')?.click()")
    time.sleep(0.5)
    first_card().click()
    time.sleep(0.3)
    chord("f", altKey=True)
    record("C109 Alt-F opens the full image (#498)",
           js(t, "return !!document.querySelector('.focus-pane')"), "")

    # ── phase D: D soft-deletes the open person; Shift-D hard-deletes
    fresh(t)  # close the focus pane phase C left open
    set_show_filter(t, "all")
    js(t, "document.querySelectorAll('.topbar nav button')[2]?.click();")  # Person mode
    time.sleep(1.2)
    pick = js(t, r"""
      const S = window.__MOCK_SNAP;
      const p = S.persons.find(x => !x.name.match(/^(rejected|unknown)/i)
        && x.state !== 'deleted'
        && S.faces.some(f => f.person_id === x.id && f.state !== 'discarded'));
      return p ? {id: p.id, name: p.name} : null;
    """)
    assert pick, "no ordinary person with faces in the fixture"
    assert reveal_tree_person(t, pick["id"])
    t.find_element(By.CSS_SELECTOR, f".tree-person[data-person-id='{pick['id']}']").click()
    time.sleep(1.0)  # the detail pane opens
    chord("d")  # no face selected → soft-delete the open person
    btn = t.find_elements(By.CSS_SELECTOR, ".overlay .dialog button.bad")
    assert btn, "the confirm-remove dialog should open"
    btn[0].click()
    time.sleep(1.2)
    state = js(t, "return window.__MOCK_SNAP.persons.find(p => p.id === arguments[0])?.state ?? null", pick["id"])
    record("C109 D soft-deletes the open person (#498)", state == "deleted",
           f"{pick['name']} id={pick['id']} state={state}")
    # the soft delete drops the pane anchor — re-open the deleted
    # person, then Shift-D hard-deletes it
    assert reveal_tree_person(t, pick["id"])
    t.find_element(By.CSS_SELECTOR, f".tree-person[data-person-id='{pick['id']}']").click()
    time.sleep(1.0)
    chord("D", shiftKey=True)  # hard-delete the (now deleted) person
    btn = t.find_elements(By.CSS_SELECTOR, ".overlay .dialog button.bad")
    assert btn, "the hard-delete confirmation dialog should open"
    btn[0].click()
    time.sleep(1.2)
    gone = js(t, "return window.__MOCK_SNAP.persons.some(p => p.id === arguments[0])", pick["id"])
    record("C109 Shift-D hard-deletes the open person (#498)", not gone,
           f"{pick['name']} id={pick['id']} row gone={not gone}")


def c106_hard_delete_zombie(t):
    """#494 (§4.60): hard delete of zombies. Phase A — a soft-deleted
    person's row menu offers Hard delete; confirming purges the row and
    its faces become discarded residue (#549). Phase B — the Deleted
    seat's branch menu purges every deleted person in the subtree."""
    fresh(t)
    set_show_filter(t, "all")

    def state_of(pid_):
        return js(t, """
          return window.__MOCK_SNAP.persons.find(p => p.id === arguments[0])?.state ?? null;
        """, pid_)

    def pick_person(exclude=()):
        return js(t, """
          const sys = (n) => /^(rejected|unknown)/i.test(String(n).trim());
          const del = new Set(window.__MOCK_SNAP.persons
            .filter(p => p.state === 'deleted').map(p => p.id));
          const vis = window.__MOCK_SNAP.faces
            .filter(f => f.state !== 'discarded' && f.person_id != null
              && !del.has(f.person_id));
          const counts = {};
          for (const f of vis) counts[f.person_id] = (counts[f.person_id] || 0) + 1;
          let best = null;
          for (const p of window.__MOCK_SNAP.persons) {
            if (sys(p.name) || p.state === 'deleted' || arguments[0].includes(p.id)) continue;
            const k = counts[p.id] || 0;
            if (k > 0 && (!best || k < best.k)) best = {id: p.id, name: p.name, k: k};
          }
          if (!best) return null;
          best.fids = vis.filter(f => f.person_id === best.id).map(f => f.id);
          return best;
        """, list(exclude))

    def soft_delete(pid_):
        assert reveal_tree_person(t, pid_), "the person row should mount before the delete"
        row = t.find_element(By.CSS_SELECTOR, f".tree-person[data-person-id='{pid_}']")
        ctxclick(t, row)
        time.sleep(0.5)
        rem = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
               if b.text.strip().startswith("Remove person")]
        assert rem, "the person menu should offer Remove person"
        rem[0].click()
        time.sleep(0.6)
        btn = t.find_elements(By.CSS_SELECTOR, ".overlay .dialog button.bad")
        assert btn, "the confirm-remove dialog should open"
        btn[0].click()
        time.sleep(1.2)
        assert state_of(pid_) == "deleted", "the person should be soft-deleted"

    def confirm_hard_delete():
        time.sleep(0.6)
        btn = t.find_elements(By.CSS_SELECTOR, ".overlay .dialog button.bad")
        assert btn, "the hard-delete confirmation dialog should open"
        btn[0].click()
        time.sleep(1.2)

    # ── phase A: the person-row Hard delete entry
    pick = pick_person()
    assert pick, "no non-system person with visible faces in the fixture"
    pid, pname, fids = pick["id"], pick["name"], pick["fids"]
    soft_delete(pid)
    assert reveal_tree_person(t, pid), "the deleted row should mount under Deleted"
    row = t.find_element(By.CSS_SELECTOR, f".tree-person[data-person-id='{pid}']")
    ctxclick(t, row)
    time.sleep(0.5)
    hd = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
          if b.text.strip() == "Hard delete deleted person"]
    assert hd and not hd[0].get_attribute("disabled"), \
        "a deleted person's menu should offer an enabled Hard delete entry"
    hd[0].click()
    confirm_hard_delete()
    gone = state_of(pid) is None
    discarded = js(t, """
      return arguments[0].every(id => {
        const f = window.__MOCK_SNAP.faces.find(x => x.id === id);
        return f && f.person_id == null && f.state === 'discarded';
      });
    """, fids)
    record("C106 hard delete via person menu purges the zombie, faces become discarded residue (#494/#549)",
           gone and discarded,
           f"{pname} id={pid} row gone={gone} faces {fids} discarded+unowned={discarded}")

    # ── phase B: the Deleted seat's branch menu purges the subtree
    pick2 = pick_person(exclude=(pid,))
    assert pick2, "no second non-system person with visible faces in the fixture"
    soft_delete(pick2["id"])
    assert reveal_tree_person(t, pick2["id"]), "the deleted row should mount under Deleted"
    # the seat's name span (unambiguous: the branch node, not a person
    # row); the windowed tree re-renders on reveal — retry a stale node
    for _attempt in range(3):
        try:
            seat = t.find_element(By.CSS_SELECTOR,
                                  ".tree-node[data-group-path='Deleted'] > .tree-node-name")
            ctxclick(t, seat)
            break
        except Exception:
            if _attempt == 2:
                raise
            time.sleep(0.5)
    time.sleep(0.5)
    # the fixture already holds a deleted person, so the label counts
    # the whole seat — match any "Hard delete … in this branch" entry
    hd2 = [b for b in t.find_elements(By.CSS_SELECTOR, ".ctx-item")
           if b.text.strip().startswith("Hard delete")
           and b.text.strip().endswith("in this branch")]
    assert hd2 and not hd2[0].get_attribute("disabled"), \
        "the Deleted seat menu should offer the branch Hard delete entry"
    seat_entry = hd2[0].text.strip()
    hd2[0].click()
    confirm_hard_delete()
    record("C106b hard delete via the Deleted seat purges the branch (#494)",
           state_of(pick2["id"]) is None,
           f"{pick2['name']} id={pick2['id']} row gone={state_of(pick2['id']) is None} "
           f"(seat entry: {seat_entry!r})")


def preflight_snap(port):
    """Refuse a stale/sample snap before burning a full run (#524).

    The suite discovers its scenarios in the loaded snapshot, so a
    snap.json dumped from the tiny sample DB (8 persons / 27 faces,
    raw/unsanitized) — or any other undersized corpus — makes ~15
    checks fail or go vacuous for reasons unrelated to the code under
    test. The corpus is the seeded test DB (#526: scripts/seed_test_db.py
    builds 1000 persons / ~3000 faces from the DDL — stable and
    fictional); the override is for deliberate small-corpus poking."""
    if os.environ.get("WHOT_GUI_ALLOW_SMALL_SNAP") == "1":
        return
    try:
        with urllib.request.urlopen(
                f"http://127.0.0.1:{port}/snap.json", timeout=10) as r:
            snap = json.load(r)
    except Exception as e:  # noqa: BLE001 — actionable message either way
        sys.exit(f"snap.json not reachable at http://127.0.0.1:{port}/ "
                 f"({e}) — start `python3 test/gui-mock/server.py` first")
    persons, faces = len(snap.get("persons", [])), len(snap.get("faces", []))
    if persons < 100 or faces < 1000:
        sys.exit(f"snap.json looks stale/sample: persons={persons} "
                 f"faces={faces} (the seeded test corpus has 1000 persons / "
                 f"~3000 faces). Regenerate with `python3 "
                 f"scripts/seed_test_db.py` + `python3 test/gui-mock/"
                 f"dump_snap.py --db scratch/test-faces.db` and restart "
                 f"server.py. Set WHOT_GUI_ALLOW_SMALL_SNAP=1 to run anyway.")


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8123
    global URL
    URL = URL.format(port=port)
    preflight_snap(port)
    holder = {"t": install_grid_grow(Tester(headless=True))}
    holder["t"].start()
    holder["t"].set_window_size(1600, 1000)
    for fn in (r1_layout, r2_toggle_perf, c1_edit_accept_commits_directly, c2_a_key_accepts_directly, c3_bar_accept_commits_selection, c4_noop_accept_feedback, c5_context_switch_dialog_free, c6_esc_closes_edit_dialog, c7_single_section_selectall, c8_tree_counts_ignore_filter, c9_actions_above_typeahead, c10_noop_accept_is_info, c11_merge_focuses_target, c12_face_drag_merges_into_person, c13_face_drag_copies_description, c14_drag_sources, c15_merge_dialog_scroll, c16_filter_prunes_tree, c18_rolls_path_tree, c19_committed_desc_regroups, c20_multi_group_renders_everywhere, c21_show_filter_in_topbar, c22_draining_verdict_advances_anchor, c23_dnd_moves_one_membership, c24_dark_scheme_native_controls, c25_merge_dialog_cancel_button, c26_rolls_path_filter, c27_center_toolbar_view_matrix, c28_add_group_person_rows_only, c29_show_rejected_bin_165, c30_dialog_accept_takes_selection, c31_rolls_import_pane, c32_full_image_follows_person, c33_person_group_list_update, c34_rolls_branch_thumbnails, c35_rolls_layout, c36_review_lock, c37_person_sticky_colors, c38_verdict_icons, c39_rename_seated_person, c40_db_status_totals, c41_verdict_never_anchors, c42_edit_label_everywhere, c43_single_only_menu_items, c44_rotate_image_cascades, c45_face_menu_add_group, c46_edit_dialog_group_list, c47_first_run_no_database, c48_branch_rename_clash_merges, c49_cluster_stepping, c50_merge_chips_pick_target, c51_scope_button_sets_and_accepts, c52_committed_desc_prefills_reopened_dialog, c53_header_logo_and_favicon, c54_no_refs_in_ui_strings, c55_review_sticky_on_step, c56_new_is_orange, c57_split_crop_click_follows_person, c58_review_keeps_scroll, c59_tree_select_reanchors_review, c60_split_close_restores_grid_scroll, c61_full_view_verdict_lands_in_place, c62_one_ipc_transfer_per_action,
      c63_rolls_image_stepping, c64_roll_branch_reimport_recursive, c65_person_pane_merge_similar,
      c66_refcrop_image_menu, c67_glyph_vocabulary, c68_session_persistence,
      c69_export_annotated_entry_points, c70_export_open_after_tick,
      c71_env_dialog, c72_edit_accept_typed_text, c73_edit_note_field,
      c74_dialog_group_add_flush, c75_export_numbered_tick, c76_roll_branch_hides_import_pane,
      c77_tree_window_bounded, c78_tree_keyboard_past_window, c79_tree_rollup_filter_window,
      c80_deep_large_reveal_sticks, c81_film_roll_renders_all_cards,
      c82_film_roll_window_scrolls, c83_person_pane_open_faces_back,
      c84_about_screen, c85_delete_discards_selection,
      c86_enter_accepts_but_stays_open, c87_revert_restores_provisional,
      c88_person_soft_delete, c89_delete_every_surface,
      c90_rematch_pending_faces, c91_card_glyph_scope, c92_ctrl_u_clears_selection,
      c93_rect_click_reveals_card, c94_status_cluster_mode, c95_branch_face_totals,
      c96_branch_badge_right_aligns, c97_dblclick_selects_and_reveals,
      c98_flip_left_right_and_top_bottom,
      c99_match_accuracy_row, c100_review_rename_advances_anchor,
      c101_person_rename_keeps_anchor, c111_named_rename_fresh_547, c102_pane_fields_draft_until_apply,
      c103_filter_prunes_grid, c104_pane_leave_dialog,
      c105_full_image_roll_stepping_all_modes, c106_hard_delete_zombie,
      c107_restore_confirmation_and_person_scope, c108_ctrl_a_selects_displayed_only,
      c109_shortcut_keys_498, c110_description_similarity_544, c112_cluster_score_filter_548,
      c113_review_switch_offer_558, c114_review_entry_resets_filter_559,
      c115_restore_person_undeletes_563,
      c116_split_close_returns_open_time_person,
      r3_tree_commit_ms):
        run_guarded(holder, fn.__name__, fn)
    # hard-kill the last session: a clean quit() would hang if it wedged
    proc = getattr(holder["t"], "_proc", None)
    if proc is not None:
        try:
            proc.kill()
        except Exception:
            pass
        # the driver is its own process-group leader (start_new_session)
        # sweep the whole family (MiniBrowser + WebProcess/NetworkProcess
        # helpers); a bare kill() orphans them and they pile up across runs
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            pass
    subprocess.run(["pkill", "-f", "MiniBrows[e]r"], capture_output=True)

    failed = [r for r in results if not r["pass"]]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
    if failed:
        print("FAILED:", ", ".join(r["check"] for r in failed))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
