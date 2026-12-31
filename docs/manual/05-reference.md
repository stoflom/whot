# Chapter 5 — Reference: modes, panes and dialogs

Status: current

*A field guide to every control in the window. Entries are short by design;
each says what it is for and where to read more. Arranged by screen area,
matching Ch. 0.3's tour.*

![The whole WhoT window: Top bar, Left pane, Centre pane, Right pane and Rule bar](images/05-reference-window.png)

## 5.1 Top bar

- **`Review` / `Rolls` / `Person`** — the three views. **Review** works
  through the pending faces (Ch. 1.2); **Rolls** shows your picture folders
  as they are on disk and is the import entry (Ch. 1.1); **Person** focuses
  on one person from the list.
- **`★ N` · `✓ N` · `✕ N`** — the database's live face totals: new,
  accepted, rejected. Always whole-database, whatever you have selected.
- **`↻`** — re-read everything now. Normally WhoT keeps itself up to date
  on its own (including when a window regains focus); use `↻` after a
  change made outside the window.
- **`?`** — the keyboard and mouse shortcut list (the authoritative list;
  the notes below only mention a few).
- **About** — the About dialog: the project's statement (licence, warranty
  disclaimer), the app version (Ch. 0) and a **User manual…** button
  that opens this manual's front page in your system's default reader.
- **⚙** — the settings popover: the image and directory viewer programs,
  the similarity threshold used for grouping, the minimum detection
  confidence required for a new face, the number of reference faces kept
  per person, and **environment…**, the dialog that shows where
  WhoT keeps its records and what paths it was given (Ch. 3's path setup
  lives there; changes take effect after a restart).

## 5.2 Left pane — the person list

- **Filter box** — finds a person by name or group; × clears it.
- **`All | New | Accepted | Rejected`** — the status filter, a
  control in the pane's header: it narrows the list to persons holding a
  face of that status (Ch. 1.2), and narrows the center face-card grid to
  the cards of that status. Switching to Review sets it to **New**
  automatically. The count badges always show true totals;
  everything outside the tree and the grid (rectangles, roll thumbnails,
  the detail pane) keeps showing every face.
- **`⌃` / `⌄`** — roll every group up / down.
- **`⧉`** — merge similar persons (Ch. 1.4): lists sets of
  near-identical names with the evidence, then merge / rename / regroup in
  bulk — always with a confirmation, because merging cannot be undone.
- **`New` / `Accepted` / `Rejected` branches** — the three status branches
  WhoT manages (Ch. 0.2). They carry no menu and are not drop targets; the
  persons inside them are ordinary rows. An `UnknownN` inside `New` (or
  `Accepted`, once its faces are accepted) is a normal person: it can be
  given a real group or renamed. A `Rejected…` bin person is the same — an
  ordinary person you can rename, regroup or accept; it is not locked.
- **Ordering** — the `New` branch sits at the top and its `Unknown…`
  clusters are listed most-faces-first; the real groups and the persons
  under them are listed A–Z by name, and the `Accepted`, `Rejected` and
  `Deleted` branches trail the real ones.
- **Count badges** — each person's row shows total / pending / accepted /
  rejected face counts, always the true numbers.
- **Click / Ctrl-click / Shift-click** — select, add to selection, select a
  range. **Double-click a row** to rename it in place.
- **Keyboard** — `Tab` reaches the tree (one stop, on the row already
  focused); `↑` / `↓` move focus to the previous / next visible row —
  person rows and group branches alike. `Enter` / `Space` activate the
  focused row: a person row selects that person, a branch toggles its
  expand/collapse. `→` expands a collapsed branch; `←` collapses an
  expanded branch, otherwise moves to its parent group. While a tree
  row (or a Rolls branch header, or a pane divider) has keyboard focus,
  those keys belong to that control — the global shortcuts below do not
  fire behind it.
- **Following the focus** — when the person you are working on changes (a
  card click, the `‹ ›` step, an accept-and-next), this list scrolls to
  their row and opens a collapsed group if they sit inside one. It never
  takes the keyboard focus away from the grid.
- **Drag a row onto a group** — moves that one membership of the person to
  the group; their other groups (if any) stay. **Drag a selection onto a
  person** — merges the selection into that person (confirmed first).
- **Right-click menus** — person rows: rename, move/add group, open,
  select their pending faces, rematch their pending faces onto known
  persons, merge into…, remove. Group branches: rename
  or move the group, delete the group, remove everyone in the branch.
  Removing a person **cannot be undone** — the person is removed from the
  normal working list and listed under `Deleted`; their faces stay linked
  in the database but are hidden from the normal grids/counts (they are not
  rejected or moved to the Rejected bin). A deleted person can be
  permanently hard-deleted from the `Deleted` branch (or with `Shift-D`
  when that deleted person is open); hard delete removes the person row but
  leaves their faces in the database, unowned. Note: this is different from
  deleting a face (`🗑`), which discards the face permanently.

## 5.3 Centre pane — the three views

**Review** — pending faces grouped by their `Unknown…` groups. Each group
header: select-all box, face count, name/group/description labels and one
**✎** edit button, and **⇄** to re-check the group's pending faces against
the known persons. The toolbar's `‹ n/m ›` steps through the persons in the
left list's order, skipping anyone with nothing pending, and scrolls the
group into view — the counter and what you see always agree. Accepting/naming
a group hands over to the next group automatically; when nothing is left,
WhoT says so.

**Rolls** — your picture folders mirrored as an expandable tree of
branches. A branch header expands/collapses **and selects** the branch; the
selected branch's pictures appear as thumbnails in the right pane. Each
header carries **⇩** (open the import pane on this branch, Ch. 2.2) and the
☐/☑ **include sub-branch pictures** toggle. The path box on top doubles as
the import entry: typing or browsing to a folder WhoT does not know yet
opens the import pane. Branch totals live in the header's tooltip and
count every picture under the branch, whatever the person tree's status
filter shows.

**Person** — one person's faces, split into sections so impostors and
mis-described faces stand out. The toolbar's `Description | Similarity | Status`
switch chooses how sections are formed: **Similarity** (the default) groups
faces by the reference set they match best — a description's clearly
detected confirmed faces, up to five (an unknown's pending faces included);
faces that match no reference set land in the trailing **No-match** section,
ready to be cleared in one go; **Description** gives one section per
description tag; **Status** gives one section each for **New** (pending),
**Accepted** and **Rejected** faces. Within a section the faces are ordered
by the other axis: Similarity sections list new faces before accepted ones;
Status sections list the most accurate faces first — closest to the primary
face — rejected faces included. Every face card carries read-only
numbers, each prefixed by its glyph: the **detection confidence** (◉ —
how sure the detector was that a face is in the crop) and, in the person
view, the **match accuracy** — ⬆ the best (max) and x̄ the mean
similarity to the winning reference set. Same selection and actions
as Review, minus the automatic hand-over. The toolbar's `‹ n/m ›` steps
through that person's sections and scrolls each into view.

**Filtering a cluster by score.** Every cluster heading has a small
filter: an on/off switch, a choice of **Similarity** (the ⬆ match
accuracy) or **Confidence** (the ◉ detection confidence), a `>` or `<`
choice, and a percentage. Turn it on and the cluster shows only the
faces on one side of the threshold — for example **Similarity > 50%**
to work through the faces that match well, or **Confidence < 30%** to
find shaky detections. The heading's ✓/✕/🗑/⇄/✎ and Select-all then
act on just the faces shown, so you can accept a whole run of strong
matches in one go, or discard the weak ones without touching the rest
of the cluster. The switch is off by default (the whole cluster shows
and the heading acts on all of it); the last setting you used is
remembered and offered in every cluster — turning one on applies the
setting you last used, and editing one saves it for the next. Turning
a cluster's filter off shows all its faces again. Similarity filtering
needs the person view's match scores; in Review and the other views
the Confidence filter works the same way.

**Double-click** a face card or thumbnail anywhere to open the annotated
full-size view. Double-clicking a face card also selects that face — the
horizontal strip of face cards below the picture scrolls to its card —
and shows that person in the right pane.

## 5.4 The full-size view

One bar above the picture holds everything:

- the picture's **full path**, with a **Copy** button;
- **`‹ n/m images ›`** — step through the pictures of the folder the
  open picture belongs to — the same in Rolls, Person and Review, and
  for every person; `←`/`→` do the same. The centre toolbar's own
  `‹ n/m ›` still steps persons or clusters while no full-size image is
  open;
- **⟲ / ⟳** — turn the picture (its face rectangles turn with it);
- **↔ / ↕** — mirror the picture left-right / top-bottom (its face
  rectangles mirror with it; one press of each mirrors both ways);
- **⤓** — export the annotated picture (Ch. 1.5);
- **← person / ← rolls** — return to where you were; closing the
  full-size view also hands the right pane back to the person the
  picture was opened on.

A rectangle is drawn around every visible face, colour-coded by status:
accepted green, pending orange, rejected red and dimmed. Clicking a
rectangle selects that face and shows its person on the right. Below the
picture sits a single horizontal strip of that image's face cards — one
card per face, scrolling left to right. Right-clicking the
picture opens its actions — the open routes, the rotations and the
flips, face selection, **Remove…** and **⇄ Rematch onto known persons**.

## 5.5 Right pane

- **Person detail** (Review/Person) — the person's name, their **group
  list** (each row removable ×, plus an add field; commits with
  **✓ Update person**), note, representative picture (click it to open the
  picture), reference faces, and the **⧉ Merge similar**, **⇄ Rematch
  pending faces**, **↩ Restore** and **🗑 Remove person** actions.
  **Restore** returns this person's faces to their import-time provisional
  persons (a general undo for reassignments; it asks once before touching
  accepted faces). **Right-click** anywhere on it (except a
  text field or a reference image, which have their own menus) for
  **Open faces in centre panel**: the person's faces open in the centre's
  Person view, and the toolbar's **← back** button returns you to where
  you were — e.g. the Rolls picture you came from.
- **Rolls thumbnails** — the selected branch's pictures; click to select,
  double-click to open, right-click for actions — including **Remove…**
  and **⇄ Rematch onto known persons** over the current selection.
- **Import pane** — the roll import (Ch. 1.1 / Ch. 2.2). It takes over the
  right pane while open and survives view switches; × closes it (a running
  import keeps going).

## 5.6 Rule bar (bottom)

Appears whenever faces are selected:
`N selected · [✎] [✓] [✕] [🗑] [⇄] [Revert] [clear]` — the action buttons
are icon-only, their tooltips naming them. **✎** opens the shared Edit
dialog on the selection, **✓** accepts the faces (plain accept does not
rename or move an `UnknownN`, and it confirms a rejected face as-is), **✕**
rejects the links of faces on named persons and moves them to the Rejected
bin (recoverable by accepting, assigning, or reverting them), **🗑**
deletes/discards the faces permanently (not worth keeping, no undo), **⇄**
rematches the selection's pending faces — `Unknown…` or named — onto known
persons (Ch. 1.2), **Revert** sends a rejected face back to its original
provisional person, pending (New) again — for when the rejection was a
mistake, **clear** empties the selection (`Ctrl-U` does the same from the
keyboard). In Review, `A` and `Enter` accept the selection, `R` rejects it.

## 5.7 Dialogs

- **Edit** — the one dialog for names, groups, descriptions and notes,
  with a scope selector (`Card | Group | Selection`) and suggestions
  throughout (Ch. 1.2–1.3). **✓** commits, **⊘** cancels (as does `Esc`).
- **Export annotated image** — the ⤓ dialog (Ch. 1.5): file type
  (PNG/JPEG/WebP), max dimension, save path, open in the image viewer
  after export, and the numbered-rectangles option with its name legend.
- **Group dialogs** — type a group path for the selection (replace with
  *Move to group…*, add with *Add group…*).
- **Merge dialogs** — *Merge similar*, *Merge into…* and the drop-on-person
  confirmation. Merging always asks; it cannot be undone.
- **Confirmations** — the "are you sure" dialogs guarding deletes and
  branch-wide removals.
- **Environment** — where WhoT keeps its records and which paths it was
  given (⚙ → environment…, also offered on first run). Read-only header,
  editable values; empty means the built-in default applies.
- **No database yet** — first-run dialog offering to build the record
  store and import the first roll in one flow (Ch. 1.1); it also shows
  the project's licence notice.
- **Review mode** — appears when, in Review, you pick **All**, **Accepted** or **Rejected** in the status filter: "Review mode is limited to new faces. Do you want to switch to Person mode?" **OK** switches to the Person view and applies the filter you picked; **⊘** stays in Review with the filter unchanged. Only **New** — Review's own set — applies directly.
- **Shortcuts** — the `?` dialog listing every keyboard and mouse idiom, plus a **User manual…** button that opens this manual's front page.
- **About** — the About dialog: the project's statement and the app version
  (the version WhoT reports in its window and its package), plus a
  **User manual…** button that opens this manual's front page.

## 5.8 Messages

- **Quiet hints** (info) — "nothing to apply", "nothing to rematch", "no
  more persons to review", "assign a person to bring it back". They go
  away on the next action.
- **Errors** — red, stay until dismissed, always with a **Copy** button
  that captures the full message for a problem report.
- **Reserved character reminder** — descriptors may not contain the `|`
  character: a face can have a description consisting of descriptors like
  "beard" and "sunglasses", separated by a `|`, e.g. "beard|sunglasses|cap".
  The `|` is reserved exclusively for this purpose and can therefore not be
  used as part of a descriptor.

## 5.9 The glyphs, in one table

| Glyph | Meaning |
| --- | --- |
| `✓` | accept / commit |
| `✕` | reject / failure (the bad verdict) |
| `×` | close or clear (never a rejection) |
| `🗑` | delete / discard (permanent) — and remove person |
| `✎` | edit (name/group/description) |
| `⊘` | cancel |
| `★` | set as primary face (and the new-faces total) |
| `◈` | add as reference face |
| `⧉` | merge similar |
| `⇄` | rematch pending faces onto the known persons |
| `⌃` / `⌄` | roll groups up / down |
| `⤓` | export the annotated picture |
| `‹` / `›` | previous / next (image in the full-size view; person in Review, cluster in Person in the centre toolbar) |
| `←` | back (return to where you were) |
| `↻` | refresh — re-read the database |
| `⇩` | open the import pane on this branch |
| `☐` / `☑` | include sub-branch pictures off / on |
| `?` | help |

---

[← Previous: Ch. 4 — Sharing your data](04-sharing.md) · [Contents](README.md) · [Next: Ch. 6 — Installation](06-installation.md)
