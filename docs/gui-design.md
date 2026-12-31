# WhoT Face Manager — GUI Design

**Version: 36.1**

Revision history lives in the GitHub issues; the version above is bumped
with every change and referenced in the closing comment of the issue(s)
it implements.

This document is the primary design document — the app version in
`package.json` tracks it. The Tauri bundle version
(`src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`) must match
`package.json` exactly — the built installer reports the bundle version, so
drift there ships a wrong version to users.

This document describes the current designed behaviour only.

Tauri-based desktop app for reviewing, naming, accepting, rejecting and
annotating faces imported by `scripts/import_roll.py` into the faces DB
(`FACES_DB`, path from `.env`).

The script designs (§8/§9) live in `docs/scripts-design.md` *keeping their
section numbers*, the Tauri command reference and repository layout in
`README.md`, and the database and Rust backend designs in
`docs/schema-design.md` and `docs/backend-design.md` (§5 below lists every
document).

## 1. Goals

After a roll import, all faces are `provisional` and attached to `UnknownN`
persons (one per similarity cluster found by the importer). The GUI lets the
user:

- see the new faces in a grid, **split into the importer's similarity groups**;
- select a whole group or any subset of faces and **assign them a real person**
  (name + group) — this *accepts* the faces (`link_status = 'confirmed'`);
- **reject** faces (`link_status = 'rejected'`);
- **delete** faces (`state = 'discarded'`) when they are garbage rather than a
  recoverable mislink, and **revert** a face to its import-time/provisional
  link (`person_id = provisional_person_id`, `link_status = 'provisional'`);
- give a face a **description** (e.g. `beard|glasses`);
- pick each person's **primary face** (icon);
- browse persons in a **hierarchical tree by group**, with a name/group filter;
- browse **images by their filesystem path**, rooted at any
  chosen path;
- maintain each person's **reference faces** for future recognition.

All panes apply every mutation's delta (§4.8).

Non-goals: un-deleting a discarded face (§4.58 — Delete is permanent),
editing embeddings, a dedicated multi-group editor (memberships are
managed per person through *Add group…*, *Move to group…* and drag &
drop), i18n. (Moving faces between
persons by drag & drop is a feature — rule 34; persons *can* be
soft-deleted — §4.13/§4.60.)

## 2. Stack

| Layer | Choice | Why |
| --- | --- | --- |
| Shell | **Tauri 2** (Rust 2024 edition, webkit2gtk-4.1 on Linux) | user requirement, small native binary |
| Frontend | **React 19 + TypeScript + Vite** | user asked vue vs react; React chosen for the most mature Tauri templates and component ecosystem — both are fine, React is the lower-risk path |
| Styling | hand-rolled dark-theme CSS (custom properties, no UI library) | face-grid UIs look better hand-tuned; keeps bundle small |
| Backend | Rust + **rusqlite** (bundled SQLite) | all SQL in one trusted place |
| Embeddings | Rust float32 dot product on `face_embeddings.vector` (512-d, L2-normalised ⇒ cosine) | trivial cost up to ~10k faces |
| Images | served from DB **BLOBs** (`faces.preview`, `images.thumbnail/preview`) as raw bytes in the `WHOTIMG` batch, rendered from frontend Blob URLs, lazy + cached | GUI works even if source files move; no file-system access needed |
| Python | **none** at runtime | insightface only runs in the import and
  harvest scripts (scripts-design §8) |

App root = repository root (`package.json`, `src/`, `src-tauri/`).
DB path resolved like `import_roll.py`: parse `.env` (`FACES_DB`, whose
default is defined in `.env`), relative to project root. Image
`primary_path` values are resolved to an absolute path when served to
the GUI, so the Rolls path hierarchy (§4.39) mirrors the real filesystem
path even when the database stores a relative path. A repo-mode
relative path resolves against the project root; an installed-mode one
resolves against the per-user data home (`Paths.root`, backend-design
§2 — the same root a relative `FACES_DB` resolves against). An empty
recorded path is served unchanged — it is never joined to the root.

The database carries a single-row `schema_version` table (currently `'2.0'`).
The GUI (`db::connect`) and `import_roll.py` verify it on every connection
and **refuse a missing or mismatched version** with recreate instructions —
exact match, no migrations (AGENTS.md). `scripts/annotation_snapshot.py`
preserves manual annotations across a drop & recreate.
`scripts/fix_status_groups.py` is an optional data repair for a v1.6
database: it reaches v1.7 only, so the v2.0 database itself is rebuilt
from `database/schema.sql` and the annotations are restored.

GUI settings live in the file pointed to by `CONFIG_FILE` (default from
`.env`: `config/whotrc.json` in repo mode). In an installed setup the
file is `~/.config/whot/whotrc.json` — copied from the packaged default
(`/usr/share/whot/whotrc.json`, else the binary-embedded default) on
first use — and the machine's environment keys ride the same file's
`env` object (backend-design §2). The `Settings` IPC payload round-trips
`env` untouched; the environment dialog (rule 52) edits it:

```json
{ "cluster_threshold": 0.40, "det_threshold": 0.51, "refcrop_n": 5, "face_filter": "all", "cluster_group": "description", "merge_name_distance": 2, "merge_suffix_aliases": [], "image_viewer": "", "directory_viewer": "" }
```

`face_filter` is the **status filter** (§4.10): it prunes the
left pane's person list AND the centre face-card grid's cards (#471) —
no rectangle, no thumbnail strip and the selection are never filtered
by it.

`det_threshold` (default **0.51**, §4.12) is the **minimum detection
confidence** required before insightface's output counts as a face at
import/re-import time. It is a per-detection quality gate on
`faces.confidence` (the detector's `det_score`), not a similarity
threshold: `cluster_threshold` (default `0.40`) remains the identity
cut-off for matching/grouping/rematch. A detection scoring below
`det_threshold` is discarded before it can be stored, matched or
clustered into an `UnknownN`. It is configurable next to the match
threshold in the settings popover and the import pane (`--det-threshold`),
and applies only where detection happens: fresh import and `--reimport`.
Rematch scores already-stored faces, so it is not re-gated (§4.62).
Existing faces are never deleted or rewritten retroactively.

## 3. Layout

```
┌──────────────────────────────────────────────────────────────────────────┐
│ WhoT Face Manager                [Review] [Rolls]      ? help · settings ⚙ │
├──────────────┬───────────────────────────────────────────┬───────────────┤
│ filter       │ group header (select-all ▣ · N faces ·    │ person name   │
│ ┌──────────┐ │ name · group · desc · ✎; similarity       │ group path    │
│ │persons…  │ ├───────────────────────────────────────────┤ note          │
│ └──────────┘ │  ▣ face card  ▣ face card  ▣ face card    │ primary face  │
│ counts:      │ (name strip · image · group · desc ·      │ refcrops      │
│ prov/conf/rej│  accuracy + ✎…)                           │ (scrollable)  │
├──────────────┴───────────────────────────────────────────┴───────────────┤
│ rule bar: N sel · [✎][✓][✕][🗑][Revert][clear]                          │
└──────────────────────────────────────────────────────────────────────────┘
```

- **Left pane — person tree.** Hierarchy built from `person_groups.path`
  (segments split on `|`). **Group first**: a person with a group
  row renders under their path even when named `UnknownN` — the
  user may group an UnknownN they remember by face but not by name.
  **Multi-group persons render under every listed path**:
  the §9 harvest importer legally leaves several `person_groups` rows per
  person (§9.6 — additive shell groups). Each distinct row is one
  placement; the
  person is stepped (‹ › / arrows) **once**, at the first placement
  reached, and branch bulk operations (§4.13 subtree remove) dedupe the
  ids across placements. **Status branches** (§4.35) hold the
  rest: `New`, `Accepted` and `Rejected` are ordinary group paths that
  are system-written *status seats*, and a fourth **`Deleted`** branch
  is derived from `persons.state='deleted'` (§4.60) — every person
  always has ≥ 1 group row, so the virtual `Ungrouped`/`Unknown`
  branches and the `Unknown`
  group value are gone. The importer seeds `New` for every `UnknownN`
  it creates; accepting re-seats an unfiled person to `Accepted`; every
  rejected face lives on a `RejectedN` cluster person (seat `Rejected`) —
  one per similarity cluster, §4.35. A deleted person renders under
  `Deleted` instead of its real groups and keeps its rows for an
  undelete.
  The three status paths are reserved segments (§4.16) — no typed path,
  dialog or drop can produce them — and their branches are not drop
  targets and carry no *group* menu, but they DO open the persons
  bulk-action menu (#462 — below); the persons inside them are
  ordinary rows.
  Leaves = persons (avatar, name, counts: total / provisional / confirmed /
  rejected). The tree's header — the **left pane's top bar** — is
  **three rows**: the **first row is the person filter (search) input
  filling the row's width, with a Clear (×) button at its right end**;
  the **second row is the tree's status filter** — a compact
  `[All | New | Accepted | Rejected]` segmented control (§4.10:
  the filter prunes this pane's person list **and** the centre
  face-card grid's cards — #471); the **third row is the ⌃/⌄ roll up/down
  buttons and the *Merge
  Similar* button** (§4.28) — **icon-only** (the `⧉` glyph, like its
  ⌃/⌄ neighbours; the wording lives in the button's tooltip) — **pinned flush to the top of the pane**
  while the list scrolls (one sticky block whose panel background
  covers the full pane width and the pane's top padding, so no text
  can show through above or beside it). The left pane carries **no *Review* button**: the top bar's
  status totals (§4.41) already show the pending
  count, and Review is entered from the top-bar mode selector.
  When the status filter matches no person, the tree's scroll area shows
  a short dim line (*no persons match this filter*); when it leaves the
  centre grid without a card, the grid shows *No faces match this
  filter.* (#471) — the two empty states the filter has (§4.41's guard
  dialogs are gone with the global filter). The
  filter matches **person name and/or
  group path** (case-insensitive substring); tree stays hierarchical
  below the match. **Clearing** the filter is available as the ×
  button *and* as a *Clear* entry in the input's context menu.
  **Display order (#474)**: the branch rows order as — the **`New` seat
  first** (the snapshot files `Unknown*` persons first, so the review
  queue stays contiguous at the head of the tree and of the grid), then
  the **real branches A–Z by name at every level** (twigs included),
  then the archival seats trailing in lifecycle order **`Accepted`,
  `Rejected`, `Deleted`** (Deleted keeps §4.60's trailing convention).
  The fail-visible fallback buckets (`Unknown`/`Ungrouped`) sort as
  ordinary branches — a healthy tree never shows them. Within a branch,
  persons are ordered **A–Z by name** (ties by id — deterministic, no
  sort toggle), **except on the `New` branch**, where the seated
  `UnknownN` clusters keep **face count, most first** (ties by name,
  then id) — the review queue's triage order. The stepping shortcuts
  and the selection ranges follow this display order.
  Branches **roll up/down** by clicking their header (any branch holding
  persons or sub-branches, arrows reflect state) and all at once via
  the **⌃ roll-up / ⌄ roll-down** buttons at the left of the top bar.
  The collapsed set
  is display-only: filtering auto-expands matching paths while a filter is
  active without mutating it, and the previous roll-up state applies
  again when the filter is cleared (× button or *Clear* menu entry).
  **Branch rows carry the same face badges as the person rows** (#433):
  the branch's provisional count (shown only when above zero) and its
  face total, summed over every listed person in the subtree — raw
  per-person counts, so a person filed under several groups contributes
  to every branch that lists them. Rolled-up branch counts always
  include the hidden descendants; the plain person count is implicit in
  the rows below and no longer rendered. The badges are **right-adjusted
  on the row** — the branch name stretches (`.tree-node-name { flex: 1 }`,
  ellipsised like a person name) so the counts sit at the right edge,
  matching the person rows (#438).
- **Modes** (the top-bar selector): `Review · Rolls · Person` are
  proper **modes**, not tabs over one layout — the selector is the mode
  switch and each mode owns its centre panel and the default content of
  its right pane (Review/Person: the grid + the person detail /
  Overview; Rolls: the path hierarchy + the branch thumbnails, §4.39).
  A mode switch is an immediate view-context change (§4.24) and
  mode state (the Rolls root, the branch selection, the
  person anchor) is session state, surviving switches unless a rule
  below says otherwise.
- **Center pane — by mode**:
  - **Review** (default): all non-discarded faces of active persons that
    are `provisional` (i.e. still to be
    decided on), **grouped by their importer person** (`UnknownN` clusters).
    The pending faces **within each section order by detection
    confidence, descending** (rule 64, #467).
    **The section order is the person tree's display order** (#464,
    #473): the tree's walk (§3's display order — the `New` seat's
    UnknownN clusters biggest-first, real branches and named persons
    A–Z) pruned to the pending holders — the same sequence the ‹ › step
    list walks (#447) — so the next grid cluster is always the next
    pending person in the tree, **named persons and UnknownN alike**:
    when a cluster is given a group and re-seated, the next step lands
    on the next person in the tree walk, even in a different branch.
    The old UnknownN-first/id order is gone. The name filter
    stays tree-local (§4.10): it prunes only rows — it never re-orders
    them, so the grid's relative order still matches the tree's. The
    status filter prunes the grid's cards too (#471): under
    `New`/`All` every pending holder renders; under
    `Accepted`/`Rejected` the grid is empty and the ‹ › step list is
    pruned to the same emptiness (§4.10, §4.30).
    Each group section has: select-all checkbox, face count, the current
    `UnknownN` name, the verdict/delete buttons **✓ / ✕ / 🗑**
    (§4.42/§4.58 — the whole group) and one
    **✎** button — the shared Edit dialog, scope Group (§4.24, §4.61). The heading
    always sits on its own row above the card(s) — beside the card it left
    a tall black column next to a single card and rendered inconsistently
    between the review and person views.
  - **Rolls**: the images sorted into a **hierarchy mirroring their actual
    filesystem path** — each image's `primary_path` split into its
    path segments: every **directory** segment is an expandable branch
    and the images sit in their file's directory branch — the FILENAME
    is never a branch of its own, so there is a close connection
    between the filesystem and the pictures and the user can drill in to
    a smaller set. The view **does not show the import rolls** — the
    pane simply organises the pictures according to their paths. (The
    imports
    themselves stay in the DB and snapshot; the pane just ignores them.)
    A branch header shows the segment name, the branch's two icon
    buttons (⇩ re-import, the recursive toggle — §4.39's icon row) and its totals in the **path tooltip** —
    `{n} img · {n} new · {n} ✓ · {n} ✕` — counted over **every** image
    under the branch, filter-independent like the person tree's raw
    badges. Clicking a header expands/collapses **and selects** the
    branch (its direct images land in the right pane, every descendant
    while the header's recursive toggle is ticked); branches
    start collapsed, listed alphabetically by segment (images by
    filename). The **open state is session state** (like the root, the
    branch selection and the recursive toggles): opening a roll's grid unmounts the pane, and
    returning shows the tree the way it was. **The centre renders no thumbnails** (§4.39):
    clicking a branch header both toggles the branch **and selects it**,
    and the selected
    branch's images appear as thumbnails in the **right pane** (direct
    images of that path only, never the recursion); the image-tile
    menu lives on those right-pane thumbnails. Double-clicking a
    thumbnail opens that image's faces and its preview **annotated
    with its detected face rectangles** (see below); a
    single click only selects it. **Every image lists** — no status
    filter prunes the path tree (the status filter prunes the tree's
    person list and the centre grid's cards only, §4.10/#471;
    a `no-face` image lists like any other). An empty DB
    shows `no images yet`.
    **Path filter**: the pane is topped by a pinned (sticky)
    path-filter row — a text input plus a **browse…** button opening the
    native **folder picker** (tauri-plugin-dialog). The typed/picked path
    is validated against the snapshot (no fs IPC):
    - a path that **contains ≥ 1 image's `primary_path`** becomes the
      **root path** — the hierarchy branches from it (the branches are
      the root's immediate sub-directories; empty input = `/` = the
      whole tree);
    - a path **equal to an image's `primary_path`** opens **that one
      image in full-image mode** (the same immediate view-context change
      as a thumbnail double-click);
    - anything else is refused with a dim hint (`no images under …`) and
      the current root stays — **unless the path is a real, not-yet-imported
      directory**: it is then checked against the filesystem
      (`scan_import_dir`, §4.36) and a directory holding ≥ 1 image
      file opens the **import pane in the right pane** instead of the hint.
    The root lives for the session (it survives tab switches; not
    persisted to whotrc). The native picker is stubbed in the GUI-mock
    harness.
- **Top bar + cluster group** (§4.9): the top bar's far
  left carries the **whot mark** — the `public/whot.svg` logo (22px) beside
  the `WhoT Face Manager` title. The same svg is the **favicon**
  (`<link rel="icon" type="image/svg+xml" href="/whot.svg">` in
  index.html) and the **source of the bundle icon set**: every file
  under `src-tauri/icons/` (window/taskbar/dock icon, `.ico`, `.icns`,
  store logos) is generated from it via `npx tauri icon public/whot.svg`.
  The svg embeds a 594×594 raster, so the 32px variant is recognisable
  but slightly soft. The **top bar carries no status filter**:
  the `[All | New | Accepted | Rejected]` status filter lives in the
  **left pane's header** as the tree's own filter (§4.10) — the top bar
  keeps only the whot mark, the mode selector, the status totals and
  the help/settings buttons. The center pane's toolbar right side carries the
  persons-mode cluster-group toggle `[Description | Status]`, and
  **only in the person view**: `cluster_group` shapes only how

  the person view forms its sections (§4.9), so the seg is hidden in
  the Review and Rolls views, where it would change nothing. **Rolls
  while browsing renders no centre toolbar at all** (§4.38) — the grid
  gets the pane's full height; the one exception is rule 46: a full
  image open carries **no separate centre toolbar at all** — its own
  single header bar above the image carries the **same image-stepping
  cluster in every mode** (the open image's roll — rule 46; see
  *Full-image views* below). Review and Person grids
  keep the centre navigation cluster — and the person view opened from
  the right pane's context menu gains a **← back** button first in the
  cluster (rule 54). The
  toolbar is the center pane's **fixed header** (in the views that have
  one): the sections scroll
  beneath it in their own, shorter scroll area — nothing can scroll past
  above it. While a mutation is in flight the bar's
  right side shows an animated **busy roller** beside `working…` (the
  `busy` state; `prefers-reduced-motion` disables the spin).
- **Full-image views** (§4.11): every full-size image — the Rolls image
  detail and the card double-click split — always draws one **active,
  name-labelled rectangle** per visible face of that image, colour-coded by
  `link_status`; hover highlights the rectangle and its card (bidirectional);
  a rect click follows the grid's selection semantics (§4.17, #436) —
  **plain click focuses + anchors the selection on the face's person
  (§4.37), Ctrl/⌘-click toggles, Shift-click ranges** — and every click
  **reveals the face's card in the film roll below
  (#428)** — BOTH surfaces carry the SAME film roll: one flat
  horizontal left-to-right strip of every card of the image (#451 —
  the Rolls image detail shows the same strip as the focus pane,
  §4.19: no per-person sections or headers, NOT windowed), so the card
  is always mounted and the reveal just scrolls it into view
  (horizontal, `nearest`) on either surface — and
  opening **a face's** full image anchors the right pane on that face's
  person; an open **without face context** (the thumbnail double-click,
  the path-filter file entry, the *Open image* menu, a faceless open)
  **keeps the current pane** (§4.37).
  **The header shows where the original lives, in ONE bar**: both full-image surfaces — the focus mode's pinned header
  row (§4.19) and the Rolls image-detail header — are the **same single
  bar** directly above the image (no stacked second toolbar): the
  image's **full `primary_path`** (truncated to fit, full text in the
  hover tooltip alongside the W×H · state · rotated dim facts) with a
  **Copy** button (the §4.26 clipboard rule); the **‹ n/m images › nav
  cluster** with a labelled counter — on **both** surfaces a step walks
  the **images of the roll the open image is filed in** (the image's own
  parent-directory branch, filename order — rule 46), never the
  anchored person's faces and never a mode-, person- or filter-dependent
  list: `5/21 images` means the open image is number 5 of the 21 images
  in that roll, and `›`/`‹` open its next/previous image while the view
  stays in full-image mode. The arrows are inactive at the roll's
  first/last image, and the **← → arrow keys mirror them**. The counter
  and the step are identical in Rolls, Person and Review, for Known,
  UnknownN and RejectedN persons and under every status filter; the
  film roll below stays the open image's face cards and is not the step
  list (#486). The **⟳/⟲ stored-rotation buttons** and the **↔/↕ stored-flip buttons**
  (§4.32 — both surfaces), the **⤓ export-annotated button** (rule 51); and
  **close/back**
  (*← person*/Esc on the split — the return control that also hands
  the right pane back to the person the image was opened on (rule 37,
  #564); *← rolls* on the detail) — the only way back to the grid,
  which returns at its saved scroll place. The path is the
  original file's location — never the `/tmp` viewer-fallback copy
  (above). The Description/Status seg stays with the **Person
  grid** toolbar only — it does not move into the full-image bar.
- **Card double-click — full-image focus** (§4.19): double-clicking a
  face card opens the center pane's **focus mode**: the annotated full
  image spans the pane's full width (height-fitted, §4.11 overlay)
  and is **pinned at the top of the pane** — only the film roll
  below scrolls (§4.19). The **film roll** shows only that image's
  face cards as **ONE horizontal strip** — every card of the image in a
  single left-to-right row, scrolling **left to right** (#451). There
  are no per-person sections or headers: a person almost never holds two
  faces on one image, so the grouping bought nothing, and each card
  already carries its person's name, group, description and actions.
  The strip is **not windowed** — every card of the image mounts (an
  image holds at most a few hundred faces, far below the board scale
  windowing exists for), so the roll can never be blanked or sliced by
  the centre's place. All card operations keep working. The
  regular grid is hidden while the mode is active. Closable via the
  *← person* return button / Esc; the rest of the selection and the
  current view survive.
  **The double-click itself is a selection act (#450)**: the
  double-clicked card becomes the whole selection (the plain-click
  semantics of §4.17 — `selectOnly` replaces the selection with that
  card), the right pane anchors on the face's person (rule 57; a NULL
  person leaves the anchor as it was), and the film roll below scrolls
  the card into view — the #428 reveal, now **horizontal** (#451): the
  strip is not windowed, so the card is always mounted and the reveal
  just scrolls it into view (`nearest` on both axes); no separate hold
  is armed. The two clicks of the double-click fire first and churn the
  selection, but the plain-click act replaces it — the end state is
  deterministic: the double-clicked face is selected.
  Closing the split returns the grid **at its saved scroll place**
  (§4.40) — the centre is exactly where it was before the
  double-click, and the container's scroll while the image is open
  belongs to the focus view, never to the grid's saved place.
  **Lifecycle** (§4.15): the mode ends when a person is
  selected by a **tree row**, when a card/rectangle selection moves to
  a different image, when the user navigates explicitly (top-bar tabs,
  *Review*), or on close/back — the bar's ‹ › **image stepping does not
  end the mode** (it stays in the full image, moving between images of
  the open image's roll — #486); the
  face-rectangle menu hides *Open full image* while its image is the one
  already open.
- **Face vs person tiles**: face crops render as **rounded squares
  with a large corner radius**, so a face tile never reads as a person
  tile (whose avatar is a small circle) without cropping the face tight.
- **Face-card name label**: the card's name is a **label**
  (the strip inside the image frame), not an input — editing goes through
  the shared Edit dialog (§4.24); a name commit
  **assigns that person** — an existing person is merged into, a new one is
  created (`assign_person` semantics, never a collision error); the shared
  Edit dialog's scope selector is the disambiguation between face and
  group (§4.24). The full
  derived label stays in the tooltip; the detail pane's rename routes
  through the same rename-merge helper (§4.1).
- **Inline rename**: double-clicking a person row in the tree turns
  its name into an entry field (Enter/blur commits via the rename-merge
  helper, §4.1, Esc cancels — the detail-pane fields are draft-only
  until apply (#461, §4.38); the tree's single-field rename keeps the
  Enter/blur commit, nothing staged beside it; validation errors
  surface as toast).
  **The renaming row is never a `<button>` while renaming**:
  an entry field must not nest inside a button (invalid HTML; WebKit
  mis-handles it — clicks in the input bubble to the row's `onClick` and
  focus juggling fights the typeahead). While `renaming`, the row renders
  as a `<div>` carrying the same class/`data-person-id`/title (CSS class
  styling keeps the geometry identical), without the select/drag
  handlers: the rename input owns the interaction, blur (click-away)
  commits via `onLeave` exactly as documented above.
- **Section stepping**: ‹ › buttons in the center toolbar — and the
  `←`/`→` **shortcuts** — step through the anchored person's **clusters
  (sections)** in the **person view** (#431): each step reveals the
  next/previous cluster and marks it current, clamped at the ends (no
  automatic person switch, no blank pane), `n/m` cluster indicator in
  the toolbar. In **Review** the same controls step **persons** (#95):
  the list is the tree's current (filtered) display order **pruned to the
  persons that hold pending faces** (#447) — Review sections exist only
  for those (§4.30), so the counter describes what a step can actually
  reach and every step lands on a real face set. The grid's sections are
  in the **same order** (#464) — step list and grid cluster order never
  disagree about which person comes next. A **collapsed branch stays
  in the list** (it is visible in principle) and the tree **unrolls** it
  when a step lands inside (#448). Each step **reveals the stepped
  person's section in the centre grid** — grow-then-scroll through the
  grid's own windowing and hold it top-aligned, the same idiom as the tree
  re-anchor (§4.40) and #431 — so the toolbar index and the visible place
  never disagree; a stepped person whose pending faces are all decided has
  no section, and the step is an informed no-op, never a blank pane. The
  face **selection is untouched** by a step (a pure place change), and the
  left tree follows the anchor (#448). Not in the **browsing** Rolls view: no toolbar is rendered
  there and the shortcuts are inert — stepping can only land in the
  person view, so ‹/← have no target in Rolls. With **any full image
  open** (Rolls, Person or Review) the full-image bar owns ‹/› and the
  ←/→ keys: they step the open image's roll images instead (rule 46,
  #486).
  Shortcuts never fire while an input or dialog has focus; the current
  set is listed in the **? shortcuts help screen** (§4.48 — `Esc` closes
  overlays, `Enter` commits fields).
- **Context menus**: face cards, person rows and image thumbs show a
  right-click menu with grouped entries — *selection* (select/deselect/
  select-all/clear) and *actions* (accept/reject, primary, reference,
  edit…, open image …) — reusing the same commands and selection state.
  **Tree rows** additionally support **multi-select** (click sets the
  selection, ctrl/cmd-click toggles, shift-click extends over the tree's
  visible order; the anchor row stays the person shown) and offer
  **Remove person / Remove N persons** (§4.13) and
  ***Add group…*** beside *Move to group…* (the typed path becomes an
  **additional** membership; Move replaces) — the one-person-only
  entries (*Open person*, *Rename…*, *Select their pending faces*)
  grey out while the scope is a multi-selection (§4.14); **real group branches**
  have their own menu — a **Group** section (*rename/move group…* and
  *delete group*, §4.16) plus a **Persons** section: the person menu's
  multi-scope actions applied to **every person in the branch's subtree**
  (#462) — *Rematch N persons onto known persons* (§4.62's coarse
  gate), *Move N persons to group…*, *Add group to N persons…*
  (§4.18 — the subtree-scope additional-membership entry), *Merge N
  persons into…*, *Rename N persons to…* (rename-merge) and *remove all
  persons in this branch* (counts shown, confirm dialog required). The
  bulk entries grey out when ANY person of the scope is a soft-deleted
  person (§4.60 — the person menu's deleted gate); a reject-bin
  (`RejectedN`) person greys out **only** *Rename…* when it holds no
  visible faces (the rename route is the assign route, which needs
  faces; §4.35/#480) — *Move*, *Add group*, *Merge into…* (as
  source), *Rename N persons to…*, *Rematch* (§4.62) and *Remove*
  (§4.13/§4.60 — a soft-delete, faces stay linked and hidden) stay
  available for bins, as they are for `UnknownN` clusters; the one-person-only entries
  (*Open person*, *Rename…*, *Select their pending faces*) have no
  branch scope. Bin rows are draggable like ordinary rows (a drop
  re-homes a membership or merges into the target); soft-deleted rows
  stay read-only (no rename, no drag).
  the one-person-only entries (*Open person*, *Rename…*, *Select their
  pending faces*) have no branch scope. The **status branches**
  (`New`/`Accepted`/`Rejected`) open the same **Persons** section — no
  Group section, a status seat is not a group — so a whole seat can be
  re-matched or cleared in one go (#462); the **`Deleted`** seat
  opens it too (#494): its bulk section carries only **Hard delete**
  (every other entry is gated by the deleted gate) — the purge is
  confirmed (the dialog states how many faces will be discarded,
  #549), takes the deleted person rows out for good and discards
  their hidden faces — `state='discarded'` with `person_id` /
  `provisional_person_id` released, the §4.27/#542 discarded-residue
  pattern (`hard_delete_persons`; off-line parity:
  `check_consistency.py --purge-deleted`); the
  virtual `Unknown`/`Ungrouped` fallback branches stay menu-free
  (fail-visible fallback), and the root's empty-space menu goes with
  its only item. A deleted person's **row menu** offers the same
  Hard delete entry (its only mutating entry) — a mixed scope
  purges its deleted part only. Unknown cleanup needs **no button**: assigning a face's
  name (or moving it) takes it off its `UnknownN` — reject is not
  offered on `UnknownN` faces (§4.2/#480) — so a fully-decided
  `UnknownN` is already a zero-face shell that §4.27's stale-shell
  sweep deletes at the next write that can empty a person (the read
  path is pure — `scripts/check_consistency.py`, §11 of
  `docs/scripts-design.md`, is the user-runnable safety net for
  leftovers from external writers). The reference-set
  pane exposes **Remove person** as a button, and **Update person**
  directly above it (§4.38); the pane's action buttons render
  **icon + text** (*Update person* `✓`, *Remove person* `🗑`,
  *Merge similar* `⧉`, *Restore* `↩` — consistent with the glyph
  vocabulary of §4.49) and pair up in a **2-column grid** (#496:
  Update person spans both columns as the primary commit, the rest
  pair up; the DOM order is unchanged — Update above Remove, Merge
  similar after Remove — so the adjacency contracts hold).
  For the **`RejectedN` bin persons** the pane carries the **same
  person-editing affordances as an `UnknownN`** (#480): editable
  **Name** (rename-in-place via the assign route, giving a real name),
  **Groups** and **Note**, plus **Update person** and **Accept** — the
  bin → assign-back route is ordinary rename-in-place, so the #477
  **✎ Assign faces…** special action is retired. The §4.35 person-edit
  gates are lifted for editing; a bin person is still **not a merge
  target** (§4.28). *Remove* is available: it soft-deletes the bin
  (§4.13/§4.60), its rejected faces stay linked and hidden, and
  reject clustering never homes a face onto a soft-deleted bin.
- **Group management & drag-and-drop** (§4.16): real group branches
  (not the status branches) can be **renamed/moved**
  (a path dialog, prefilled; the whole subtree follows the prefix rewrite)
  and **deleted** (persons — incl. sub-branches — fall to their status
  seats, §4.35; faces
  untouched). Persons and multi-selections **move to a group** via the
  person context menu (path dialog) or by **dragging** rows onto a branch
  node (unfile = *Move to group…* with an empty input — §4.16); whole branches drag the same way (a drop onto
  the branch itself or into its own subtree is refused). Drops and dialog
  submits normalise the path like every other group write.
- **Add group…** (§4.18): the **person-row**
  context menu offers *add group…* (multi-select: *add group to N
  persons…*) — a path dialog whose submit adds the typed path as an
  **additional** membership: every current **user** group of the person(s)
  is kept — a status seat, if present, is dropped instead (filing
  replaces the seat, §4.35)
  (`move_persons_to_group`-replace stays with *Move to group…*; the add
  runs `move_persons_between_groups` with `from = ''`, §4.16), so the
  group can never be empty — the person is in it — and the entry is
  never disabled. The **branch menu** offers the same entry at subtree
  scope — *Add group to N persons…* applies the dialog to every person
  in the branch (#462; the former no-branch-entry ruling covered adding
  a group to the branch ITSELF — branches derive from person paths and
  cannot be filed) — while the **root menu** offers no entry: its
  empty-space menu goes with its only item.
- **Full images get their own context menu**: the webview default
  menu's entries ("open image in new window", …) are not functional inside
  Tauri, so image areas intercept `contextmenu` and offer a WhoT menu —
  the **open in system viewer** entry (the Rust `open_image` command
  opens the **first actual location** of the original image — never a
  temp copy while one is reachable — and hands that path to the opener
  plugin), the **open roll** entry (above *Open roll path*): a
  full view-context change that switches to **Rolls mode** with
  the path tree **opened and selected at the invoked image's own
  branch** (the directory of its `primary_path`) — the same end state
  as clicking *Rolls* and expanding the tree down to that branch, with
  the grid listing the image among its siblings; greyed out while the
  image was never imported, the same gating as *Open roll path*), the
  **open roll path** entry (the Rust `open_roll` command
  hands the **directory containing the image file** — the parent of
  `images.primary_path` — to the opener plugin, i.e. the system file
  manager; greyed out while the image was never imported). Roll imports
  may be **recursive**, so `imports.path` records only the roll
  *root* while the image can sit in a subdirectory — the entry opens the
  image's own directory, the full path to where the file can be found),
  the rotate entries and the **flip left-right / flip top-bottom** entries
  (§4.32), and the **export annotated image** entry (rule 51).
  **`open_image` opens the original, not a copy**: the command
  resolves the image's recorded locations — `images.primary_path` first,
  then the `image_paths` alias set (schema-design §3) — and opens the
  **first path that exists on disk** (a location can be stale: the alias
  set is append-only, §7.1). When **≥ 1 location is recorded but none
  exists on disk** (the original was moved/deleted, or the volume holding
  it is unmounted), the command **fails with an error** — the §4.26 error
  toast names the looked-at paths — and **no preview copy is opened**
  (a missing original must never masquerade as one that opened).
  The preview fallback applies **only to images with no recorded location
  at all** (BLOB-only import): it writes the preview BLOB to a temp file
  and hands it to the opener plugin, raising a quiet **info** toast. The `/tmp` temp path is never
  shown in the right pane — it is a viewer fallback, not a location of the
  original.
  **The `open_image` temp file (fallback only) is unique and magic-sniffed**:
  the name `whot-image-{image_id}-{pid}-{unix_nanos}.jpg` is unique per
  open — the same image opened twice never clobbers the first viewer's
  still-loading file, and the path cannot be pre-squatted by another
  local user — and the extension is derived from the pixel magic
  (JPEG default, PNG recognised), not hard-coded. The frontend handler
  routes a failure (no preview blob, viewer not found) through the
  standard error toast like every other mutation path.
  **Viewer overrides**: `whotrc.json` may pin the programs instead
  of the system defaults — `image_viewer` for the *Open in system
  viewer* entry and `directory_viewer` for *Open roll path* (gui-design
  §2); empty or absent keys fall back to the system default. A failure
  to launch the configured program reaches the error toast naming the
  program.
- **Resizable panes**: the two pane dividers (left|centre and
  centre|right) are draggable with clamps and double-click reset (session
  state);
  the face/image grids reflow via `auto-fill` and follow the pane
  sizes. In **Rolls mode while browsing** (§4.39) the centre|right
  divider resizes the **centre** instead — see §4.39's layout rule (the
  centre starts at the left pane's width, drags clamp 10%..70% of the
  window, double-click returns to the left-following default).
- **Person view**: clicking a person in the tree shows *that person's* faces
  in the center pane, **grouped by description or by verdict** — the
  `[Description | Status]` toggle (§4.9) picks the section key, and faces
  order by similarity to the primary within each section. **The status filter prunes the person's cards** (#471,
  §4.10): under `All` every face renders — rejected faces sit in the
  person's Rejected section (greyed); under `New`/`Accepted`/`Rejected`
  only the matching cards render and the Rejected section appears only
  under `Rejected`. Same selection/operations as Review.
- **Right pane — person detail** (when a person is selected — the pane is
  **strictly coupled** to the selection, rule 57): name (editable
  for known persons), group path (editable, `|`-separated; empty ⇒
  the person's status seat, §4.35 — and read-only for a `RejectedN`
  cluster person), note, primary-face picker, refcrops list.
  **The avatar click opens the primary face's image**: the large
  avatar *is* the primary face, and clicking it opens the **full-image
  focus mode** for that face's image (the same `setSplitImageId` path
  as the card double-click and the "Open full
  image" menu entries), with the tooltip/title saying so. A person
  with **no primary face** — a `RejectedN` bin, whose faces are all
  rejected and hence primary-ineligible (§4.5) — falls back to its
  **highest-confidence non-discarded face** for display and opening
  (#560): the fallback is display-only — it never writes
  `primary_face_id`, never enters the refcrops (§4.6) or the similarity
  reference (§4.9, which picks the same fallback); when the person
  holds no non-discarded face at all there is nothing to open and the
  click stays inert.
  (Primary-face *setting* is the refcrop list above, not the avatar.)
  **The reference images are interactive**: each refcrop's
  image carries a **context menu** (right-click) and a **double-click** —
  - *Select in grid* (the **double-click runs the same action**): the
    face is **selected** (single-select semantics, a card click) and
    **scrolled into view** in the centre grid (the virtualised grid
    mounts the window around the face first, as with the re-anchor/
    reveal scrolls) — a face whose status the tree's status filter
    excludes renders no card to scroll to (#471, §4.10; discarded
    faces and deleted persons' faces are the §4.58/§4.60 exceptions);
  - *Remove reference face*: the row's × button action;
  - *Open full image*: the face's image in focus mode (the same
    `setSplitImageId` path as the avatar click);
  - *Open roll* / *Open roll path*: the image's own routes (Rolls mode
    with the tree opened at the image's branch; the image's directory in
    the file manager) with the **same gating as the centre image's menu
    entries**: disabled while the image has no roll
    (`last_import_id` null), a stale directory reaches the error toast.

  **The pane itself carries a context menu** (rule 54):
  right-clicking anywhere on the person details — except the text
  fields (they keep their own webview menu) and the refcrop rows (they
  carry their own) — offers **Open faces in centre panel**: the
  person's faces open in the centre's person view (the tree-click view)
  and the toolbar's **← back** button returns to the view the pane was
  showing (typically the Rolls image detail or the full-image focus).
- **Right pane — branch thumbnails** (Rolls mode, §4.39): while
  the user browses the path hierarchy, the right pane holds the
  **selected branch's images** — the direct children of that path only
  (no recursion), filename order — as
  thumbnails: plain click selects (ctrl/⌘ toggle, shift range),
  **double-click opens the image** (the image detail), the
  context menu carries the image actions (§4.39). This thumbnails pane
  **replaces the person detail/Overview while browsing** (the person
  detail is Review/Person mode's pane); while the import pane (§4.36) is
  **open** it keeps the right pane, and a branch click hides that pane
  (the reopen facility keeps a view back) so the thumbnails render —
  **once an image is open the pane returns
  to the person detail** for face/person editing (§4.37/§4.39).
- **Rule bar (bottom)**: always visible when ≥1 face is selected, in any
  center-pane view: `N selected · [✎] [✓] [✕] [🗑] [Revert] [clear]`
  (§4.30, §4.61 — the table actions are icon-only buttons whose
  tooltip names the action) — `✎` opens the shared Edit dialog
  with scope preset to Selection (§4.24), `🗑` discards permanently
  (§4.58), `Revert` restores the provisional link (§4.59).

- **Face card**: top to bottom — the **name strip inside the image
  frame at the top** (label; edited via the card's **✎** — the Edit
  dialog, §4.24), the image, **group** and **description** as full-width
  label rows (descriptions are `|`-separated tags), the **accuracy row**
  — the detection confidence (◉) beside the **match accuracy** (⬆ max +
  x̄ mean against the winning reference set; person view only, §4.9) —
  then **✎**,
  then the action row — star (set as primary), status badge
  (provisional/confirmed/rejected), ✓ accept, ✕ reject and 🗑 Delete
  (§4.58 — the permanent discard; the card's glyphs act on the card
  itself, §4.14 scope model).
  An **empty** group or description label shows a **dimmed hint** instead of
  a bare dash — group: e.g. `Friends|School`, description: the neutral word
  **`description`** — so the row reads as “where this may go / what may be
  noted” rather than as a hole (the feature-example hint
  `glasses|beard` lives in the Edit dialog's placeholder
  `e.g. beard|glasses`). The section-heading rule labels use
  the same hints. The hint is dim; real values keep their normal
  colours. (The empty-state modifier class is `is-empty`, distinct from
  the app-level `.empty` no-results rule.)
  The **accuracy row** carries three distinct read-only numbers, each
  prefixed by its glyph, and the tooltips must keep them clearly apart
  (#457): the **detection confidence** — `◉ {n}%` (`faces.confidence` —
  how sure the face detector was that a face is in the crop; it also
  ranks the §4.6 refcrops) — then the **match accuracy** pair: `⬆ {n}%`
  the best (max) cosine against the face's winning `(person,
  description)` reference set, and `x̄ {m}%` the mean cosine over that
  set's reference vectors (§4.9). The glyph prefixes keep the row
  compact — the trailing **✎** must always fit. The match-accuracy
  glyphs render **only where the numbers exist** — the person view,
  every cluster-group mode (the App fetches `person_face_clusters` for
  the whole person view to feed it); elsewhere (e.g. the full-image
  strip, whose cards span persons) the card shows the detection
  confidence alone. Double-click opens the full-image focus mode (§3).
- **Accept/reject asymmetry**: *accepted* (`confirmed`) is the
  default status, so the card's reject **button** is the only styled
  action embellishment; acceptance is indicated by the status badge's
  `✓`. Tooltips on both states spell this out. More generally, every
  tooltip is user-facing prose: sentence-style capitalisation, no issue
  numbers, and cryptic-symbol buttons (`⌃`/`⌄`, `🗑`, `✎`, `⊘`, `×`) always name their
  action.
- **Input families** (§4.20): group-path inputs and face-description
  inputs carry different frames and backgrounds everywhere they appear —
  solid accent-tinted frame for group paths, dashed second-accent frame
  for descriptions — so *where a person lives* and *what a face looks
  like* are never confusable at a glance (frame style also carries the
  distinction for colour-blind users).

## 4. Behaviour rules (decided)

1. **Assign a person** (core operation — accept + name + group):
   - If all selected faces belong to *one* `UnknownN` and the user keeps/
     supplies a name for that person: **rename in place** — `persons.name`,
     replace `person_groups` with the given path (empty ⇒ the person's
     status seat, §4.35), all selected faces
     `link_status='confirmed'` — **claim rule (§4.35): this includes any
     `rejected` faces in the selection, which an assignment un-rejects**
     (§4.2). The
     `UnknownN` number is never reused (importer numbering
     is max-based over remaining names — safe).
   - If selected faces span multiple persons or the name is new: move the
     selected faces to that person (create if needed), `confirmed` (claim
     rule §4.35 — a `rejected` face in the selection is un-rejected by
     the move), `reassigned=1`. Faces **not**
     selected stay with their original person
     (e.g. `UnknownN`) for later assignment — or rejection when the
     face sits on a known, named person (§4.2/#480).
   - Assigning to a name that matches an **existing person merges** the
     selection into that person (names are not required to be unique for
     assign); the target person's group path and note are **left untouched**
     in that case. The group field only applies to the rename-in-place /
     new-person branches. The same holds for a **tree
     rename**: it is routed through `assign_person` over *all* the person's
     faces, so a misspelling corrected to an existing name merges instead
     of erroring. A person left with **zero faces** by an assignment is
     deleted (stale shell — §4.13 housekeeping). This applies to **every
     GUI rename** (tree, context menu, detail pane) via one rename-merge
     helper: the `set_person_name` collision error can never surface in
     the GUI; a *faceless* person renamed to an existing name merges by
     deletion, an empty input is a no-op, and a rename keeps the
     person's current **real** group path: a **status seat is never
     passed** into the assignment (`assign_person` validates the path up
     front — reserved segments are refused, §4.35). The seat derives by
     state instead: the claim confirms the person's faces, so an unfiled
     `UnknownN` renamed in place lands on **Accepted** automatically — a
     caller can never write `New`, and an empty path derives by state.
     In the **merge** case the
     group is never applied, so a rename-to-known simply
     re-anchors the pane on the target (§4.38) — no group error is
     possible. A **detail-pane rename-merge**
     re-anchors the right pane on the surviving person — the merge
     target when the name was taken (§4.38: the pane must keep
     showing the person the faces now belong to). **The survivor is
     resolved from the commit delta** (#547): the delta's person
     rows are the affected persons (old owners + target) as they
     stand after the write, swept shells absent — the survivor is
     the row now bearing the new name, whether that is the origin
     renamed in place, a fresh person the assignment created, or an
     existing person the name was taken by. The survivor is never
     guessed from pre-commit state: `assign_person` renames in
     place only for `Unknown*`/`RejectedN` single owners, so a
     named person renamed to a fresh name is re-created under a
     new id and the origin shell is swept — anchoring on the
     origin id would strand the tree selection and degrade the
     pane. A rename moves **all** of the person's faces, so the
     origin is invisible after the commit and the anchor shifts
     to the survivor in every mode except Review (the drain
     advance owns the anchor there, §4.30 — the next `New` in
     the queue; the pre-commit survivor guess is either correct
     or a swept id, which `drainLanding` falls through from).
     Moving only **some** faces is not a rename: the origin
     keeps faces, so the anchor stays with the origin (§4.30
     drain in Review, #532 strictness in Person mode). The same
     re-anchoring applies to a **faces-grid Edit commit** (§4.24): when
     the commit moves the anchored person's faces to a different
     person (assign to a known/new person, merge), the right pane
     follows the edited faces to their new owner — an in-place
     rename/group/note commit updates the pane through the delta
     alone (same id), and in Review the drain-advance owns the anchor
     (§4.30) instead. **Exception — Person mode (#532):** in Person
     mode, a face-card action that moves the card elsewhere never
     re-anchors — the user is working through the initially selected
     person's faces, so the anchor stays on that person and the moved
     faces simply leave the person's grid on the fresh snapshot
     (rule 57 — no fall-through, and if the anchored person shell
     itself is swept the pane degrades to the Overview as elsewhere).
     That covers the faces-grid Edit commit (Accept and stay-open/
     Enter commits alike), a face drag-merge confirmation (the
     drag-merge target is not opened), and the verdicts — accept,
     reject (the face re-homes to its `RejectedN` seat) and delete —
     plus revert/rematch: the drain-advance that moves the anchor on
     a drained person arms only in Review (§4.30), never in Person
     mode. Person-level navigation still opens its target — a
     person-person merge confirmation and a pane/tree rename-merge
     (§4.38) are person actions, not face-card actions — **except
     in Person mode**, where the strict rule above also holds for
     merge confirmations: the anchor stays on the person in focus
     and the merged faces simply leave its grid (§4.28). The user
     follows the moved faces by hand (tree / ‹ › stepping).
     **Full-image view (#539):** while a full image is open — the
     focus split or the Rolls image detail, in **Review and Rolls** —
     the person anchor follows the **acted face**, not the mode's
     rule: an Edit commit anchors on the face's post-commit owner,
     accept/reject anchor on the face's owner, and delete anchors on
     the person the face belonged to (the face leaves the strip and
     the selection clears, as §4.58). **Person mode stays strict
     even with a full image open** (#532): the follow applies only
     in Review and Rolls, and in Person mode the anchor never moves
     for a face-card action — the acted faces simply leave the
     anchored person's grid. The drain-advance does not arm
     for face-card actions while a full image is open, and closing
     the image does not retroactively advance — the anchor simply
     stays where the full-image actions left it, and the mode's rule
     resumes for grid actions afterwards. Pane/tree rename-merge is
     a person action and keeps its drain-advance survivor rule.
   - After any assignment the person enters the importer's *known corpus*
     automatically (name not `Unknown*` + confirmed faces); corpus entries
     are per `(person, description)` — see §4.12.
2. **Reject — known, named persons only** ⇒ `link_status='rejected'`
   **and the face moves onto its `RejectedN` cluster person** (§4.35):
   Reject is a decision about a **positive identity claim** — "the
   provisional link to this *known, named* person is wrong" — so it is
   offered **only** on a face whose current person is a known, named
   person. An `UnknownN` link carries no identity claim ("I don't know
   who this is"), so rejecting it is semantically void: an undecided
   face is already parked `New` until assigned, and splitting a wrong
   `UnknownN` cluster is already done by assignment (rule 1). A bin face
   is already postponed. The ✕ affordance is therefore hidden/greyed on
   `UnknownN`/`RejectedN` faces with product-language copy saying why;
   the backend `reject_faces` guards that the origin person is
   known-named (defence in depth), and `verdictFlip.ts` mirrors it.
   When offered, the assignment is deemed invalid, so the face leaves the
   person it was on; the face's embedding is matched (single-linkage,
   cosine ≥ `cluster_threshold`) against the existing `RejectedN` faces —
   faces rejected in the same batch cluster among themselves — and the
   face joins the matching `RejectedN` or starts a fresh one; `seq`/`name`
   re-derive against that person (§4.7) and the origin person is
   recomputed (primary/refcrops/seat, §4.5/§4.6/§4.35).
   Rejected faces: excluded from similarity grouping, primary-face
   eligibility, refcrops and importer corpora — **visible in every view**
   — except the centre grid under a status filter that does not match
   rejected (#471, §4.10). **Exits from `rejected` (#480):** an explicit
   assignment (assign, rename, merge, move, the Edit dialog committed
   with a name) claims the face onto its target; **plain Accept (✓)
   confirms a bin face** as belonging to its `RejectedN` person — "these
   faces are this unknown-to-me person" (rule 3, #480 D2); and **Revert**
   (§4.59) returns it to its provisional person. A rejected face is
   visible (and selectable) everywhere; every exit is a deliberate act.

   **Restore is the general undo (#495).** It is an action on a
   **selection of faces** — every face in scope goes back to its
   import-time provisional person (`person_id →
   provisional_person_id`, `link_status → 'provisional'`, one
   transaction). On a **selection of persons** (every person's context
   menu, branch bulk menus and the person detail pane's Restore
   button) the impact is merely to **select the faces associated with
   the persons**; the Restore then acts on that face scope. A scope
   holding **Accepted** faces asks **once**, counting them ("There are
   15 faces which have been accepted, must they also be restored?") —
   declining restores the non-accepted subset only; never a stack of
   dialogs. The backend reports the outcome: a face with **no
   import-time link** (NULL `provisional_person_id` — the restore
   prerequisite; the import run reference `detected_in_import_id` is
   not consulted by Revert) raises an **error dialog** ("Faces
   cannot be restored") instead of the old silent no-op, and a scope
   already on its provisional link reports the no-op as an info
   toast. A vanished or soft-deleted provisional person still mints a
   fresh `UnknownN`.
3. **Accept (without rename)** ⇒ selected faces `link_status='confirmed'`
   (stay with their current person; confirm an `UnknownN` or a
   `RejectedN` bin person **as-is** — "I accept that this person is
   unknown to me now", #480). Accept **confirms every face in the scope,
   rejected included** (#480 D2): a rejected face sits on its `RejectedN`
   bin person, and ✓ confirms the link to that bin person rather than
   skipping it — accept no longer "never un-rejects". An accepted
   `UnknownN`/`RejectedN` is then a **normal person** that can hold
   groups and a note; when the person holds no user-given group, the
   accept re-seats it **by state** (§4.35, #480 D1) — a bin person with
   all faces confirmed lands on `Accepted`.
4. **Description** ⇒ free text, spaces around `|` trimmed by the writer (a
   `|`-prefixed dialog value is the §4.24 add mode — append to each face's
   existing descriptors, no duplicates); the
   derived face label becomes `person.name-description-seq`. Editing a
   description **re-assigns the face's `seq`** to `MAX(others)+1` within its
   new `(person, description)` group (so §4.7 uniqueness survives the move)
   and re-runs the person's refcrop recompute — the face has changed
   appearance group.
5. **Primary face** ⇒ `persons.primary_face_id` + `primary_pinned=1` when set
   by the user. After any mutation, a person whose primary is missing or no
   longer belongs to them gets the machine rule of `import_roll.py`
   (`assign_missing_primaries`: highest `confidence`, non-discarded face,
   `primary_pinned=0`).
6. **Reference faces** ⇒ automatic: after any accept/reject/primary/
   description change, the person's `person_refcrops` are rebuilt **per
   appearance group** — for each distinct `COALESCE(faces.description,'')`
   of the person's confirmed faces, the **top `refcrop_n` (default 5) by
   confidence within that group**, excluding the primary face, `seq` 1..n
   inside the group (PK `(person_id, description, seq)`). Manual promotion
   of any confirmed face is possible; pinned rows carry `pinned=1`, are
   excluded from auto-selection and survive recomputation. `face_id` is
   UNIQUE per row (a face is a refcrop of at most one person). The rows
   are metadata (face, group, pin flag, seq) — the crop and the filename
   (`<face.name>-<seq>.jpg`) derive at read from the face, and a
   rebuild whose rows come out identical writes nothing.
7. **Face `name` derivation** ⇒ `person.name[-description]-seq`; `seq` is
   per (person, description) as in the importer, computed as `MAX(seq)+1`
   (gap-proof, so labels stay unique within a person even after faces are
   moved out and back in). On a move, a face gets the next free
   seq of its new person; renames only re-derive names, description edits
   re-derive names *and* re-assign seq within the new group (§4.4).
8. **Sync** ⇒ every mutation runs in one SQLite transaction; the command
   returns a `Delta` — the touched rows plus the new change stamp —
   and the frontend applies the diff locally (tree, grid, detail pane,
   rule bar and rolls re-render), with no full snapshot re-fetch. A
   drifted delta (an external write interleaved — the importer) falls
   back to a full `get_snapshot()`. A full snapshot is still used for
   cold load, the focus/visibility reload (`get_data_version` gate), and
   import completion. Image BLOBs are fetched lazily per card and cached by
   `face_id`/`image_id` (content never changes, cache never invalidated).
   External changes (a roll imported while the GUI is open) become visible
   via a **manual refresh button** in the top bar and an automatic re-fetch
   when the window regains focus/visibility; focus-refetch errors are
   ignored so they cannot stomp the current view.
9. **Reference-set scoring** (person view only) — the
   reference-set computation (#457) scores a person's faces against
   their **best-matching reference set**, feeding the face cards' match
   accuracy row only — the person view's sections are formed by the
   Description/Status toggle below, not by reference sets. A **reference set** is one
   `(person, description)` group's **top `refcrop_n` (default 5)
   clearly-detected faces** — ranked by the `faces.confidence`
   detection score, the #456 gate the importer's corpora (§4.12) and
   ⇄ rematch (§4.62) use — derived **on the fly** per call (no stored
   table, no schema change; the ranking is a window function over the
   person's faces). The pool: a **named** person's **confirmed**,
   non-discarded faces; an **`UnknownN`** person's non-rejected,
   non-discarded faces (no descriptions yet — a single group). A person
   with no eligible pool (e.g. a named person whose faces are all still
   New) has **no reference sets at all** — every face lands in the
   No-match section.
   The grouping is a display aid for impostors and mis-described faces;
   it does *not* re-cluster or reassign anything — the importer's
   grouping is authoritative, and no description or verdict edit changes
   a score. Each eligible face (non-discarded, non-rejected — rejected
   faces never enter a similarity section; the appended Rejected section
   carries them) is scored against **all** of the person's reference
   sets by **max cosine** — the nearest-neighbour rule of the importer's
   `associate` (§4.12) and rematch (§4.62), same default 0.40 threshold
   (`cluster_threshold`). The best set at or above the threshold
   **wins** — the face clusters under that set, its section titled by
   the winning description. A face that clears no set, or has no usable
   embedding (missing/empty/corrupt vector, non-finite cosine → `0.0`),
   has no winning set — its card shows no match accuracy for that set
   (the confidence alone, §Face card).
   The IPC `person_face_clusters(person_id, threshold)` returns one
   entry per winning reference set plus the no-match entry — each with
   its description (`null` for no-match), its faces ordered by **best
   similarity descending**, and per face its `sim` (the best cosine to
   the winning set) and `mean` (the mean cosine over that set's
   reference vectors — the card's second accuracy number, §Face card).
   Entries order best-matching-first by their top face's best
   similarity, **No-match last**. The pass is linear — every face
   against the (small) reference vectors — so the O(n²)-linkage LRU
   cluster cache and its #444 fingerprint are **gone**; nothing is
   cached because nothing expensive is recomputed, and an edited
   description changes no score.
   The grouping code must **degrade, not panic**, on corrupted
   embeddings: a non-finite cosine result (`NaN`/±inf) is treated
   exactly like the missing-embedding case — no similarity evidence,
   `0.0`, keeping every stored similarity finite — and no comparison
   site may `unwrap` a `partial_cmp` on non-finite data (orderings use
   `unwrap_or(Ordering::Equal)`).
   A **cluster-group toggle** sits in the Person view's centre toolbar —
   **only** there (hidden in Review and Rolls, where it changes
   nothing) — hugging its right edge. (The status filter prunes the
   person view's cards — §4.10/#471.) Its values:
   `Description` (default) groups the person's faces into **one section
   per distinct description** over the visible faces — the grouping is
   always the **committed** description: an Edit-dialog Accept writes
   the DB directly and the grid regroups on the refreshed snapshot (no
   staged preview). Sections are ordered by first appearance with the
   empty description last, titled `(no description)`. `Status` (#429) groups the person's
   faces by their **effective verdict** — one section each for **New**
   (`provisional`), **Accepted** (`confirmed`) and **Rejected**
   (`rejected`), in that fixed order; empty verdict groups are omitted,
   and discarded faces stay out of every view (§4.58). **Within each
   verdict section the faces are ordered by accuracy (#454) — similarity
   to the primary face, descending — primary-based, as `face_similarities`
   always was; the reference-set scores do not feed it. Description
   sections order the same way (#544)**: faces without similarity evidence
   (missing embedding, non-finite cosine → `0.0`) sort last within their
   section, and equal scores tie-break by detection confidence,
   descending (rule 64, #467), then face id. The
   similarities come from a dedicated read-only IPC
   `face_similarities(person_id)` — one row per **non-discarded** face
   of the person, **every link status included, rejected too** (a
   rejected face still carries its embedding and scores against the
   primary) — using the same reference selection (primary, else the
   highest-confidence face) and the same clean rules as
   `person_face_clusters`. It is uncached: one O(n) pass against the
   reference vector (the cluster cache exists for the O(n²) linkage),
   and no verdict or description edit changes a similarity value. Both
   Description and Status fetch it, and while the IPC is in flight the
   sections render in the rule-64 default order (confidence descending,
   ties by face id) and re-sort when the similarities land. Every visible
   face lands in exactly one section, and the section headers' ✓/✕/🗑 actions act on that verdict group.
   **Match accuracy on the cards** (#457): in the person view — in
   **every** cluster-group mode — the face cards
   carry the match accuracy (best + mean against the winning reference
   set, §Face card) beside the detection confidence, so the number on
   the card is the number that drove the grouping; the App therefore
   fetches `person_face_clusters` for the whole person view. The
   full-image card strip shows detection confidence only (its cards span
   persons; the IPC is per-person). The choice
   persists as `cluster_group` in `whotrc.json` (`description` default;
   accepted values `description` | `status`) — a legacy stored `accuracy`
   loads as `description` (serde alias, #544: no migration, no drop &
   recreate).
   **Cluster-heading score filter** (#548): every centre-grid section
   header carries a compact filter — an enable switch, a metric toggle
   (**Similarity** = the card's ⬆ match accuracy, `MatchAcc.sim`; **Confidence**
   = `face.confidence` ◉), an operator toggle (`>` / `<`, strict), and a
   percent threshold (`0–100`). The switch is **off by default** for every
   cluster: all faces render and the header acts on the whole section;
   the metric/operator/value controls are greyed out, showing the
   **last-used setting** as a preview. Enabling loads the last-used
   setting into that cluster and applies it immediately; editing an
   enabled cluster updates its filter live **and** saves it as the new
   last-used setting (rule 50, `localStorage`) — other already-enabled
   clusters keep the values they were enabled/edited with, and a
   re-enable pulls the latest last-used setting. Enabled state is
   per-cluster session UI state only (keyed by person/mode scope +
   section key, above `memo(FaceGridSection)`); after a restart every
   switch is off while the preview comes from the persisted last-used
   setting (default `{similarity, >, 0}`). While enabled, the header's
   select-all (with indeterminate state), ✓/✕/🗑/⇄/✎ and the
   `n of m face(s)` count act on the **visible (matching) subset** only
   (0 matches disables the group buttons and shows a dimmed *no faces
   match this filter* line); filtering never wipes the global selection.
   Comparison uses the same rounded integer percent the card displays
   (`Math.round(score * 100)`) so a card showing `50%` never satisfies
   `> 50%`. A face with **no score** for the metric passes (non-excluding)
   — e.g. rejected faces, which `person_face_clusters` excludes, and
   scores still loading. **Similarity** is available only in the person
   view (where `matchAcc` exists); elsewhere — or while scores load, or
   in a section with no scored faces — the Similarity option is disabled
   and enabling applies the stored operator/value as **Confidence**
   instead (the preview shows the Confidence fallback), so enabling
   never blanks a cluster for lack of scores. Confidence filtering
   works in every grid mode. No backend change: both scores are already
   on the snapshot/cards.
10. **Status filter — tree + centre grid** (`face_filter`) ⇒ the
    `[All | New | Accepted | Rejected]` segmented control in the
    **left pane's pinned header** (the tree's own filter):
    one setting (whotrc `face_filter`: `all` (default) | `provisional` —
    UI label **New**, the face-card badge's word — | `confirmed` —
    UI label **Accepted** — | `rejected`). A legacy `show_rejected` key
    in the config file is ignored on read.
    - **Scope (#471): the left pane's tree AND the centre face-card
      grid.** The filter decides **which persons the tree lists** and
      **which face cards the centre grid renders**: under
      `New`/`Accepted`/`Rejected`, the tree lists only persons holding
      ≥ 1 face of that status, and the centre grid renders only cards
      whose `link_status` matches — in **every mode the grid runs in**
      (Person §4.9, Review §4.30, the open image's detail and the film
      roll §4.24). Under `All`, every face renders as before (the two
      lifecycle exclusions stay: discarded faces §4.58, deleted
      persons' faces §4.60). In the Person view the appended Rejected
      section renders only under `All`/`Rejected`; in Status grouping
      the non-matching verdict sections drop out. Review is the
      provisional set by its own definition (§4.30): under `New`/`All`
      it is unchanged, under `Accepted`/`Rejected` the grid is empty —
      and the ‹ › step list is pruned to the same emptiness, so the
      counter and the grid never disagree (#447).
      **Deleted** persons (§4.60) are never listed in the normal
      branches: they appear only under the `Deleted` seat, which remains
      visible while it holds anyone — under every status filter — so a
      soft-deleted person stays recoverable.
    - **Everything else is untouched.** The badges of the listed
      persons carry their **raw totals**: the filter changes who is
      listed and which cards render, never any counter. Branch rows
      badge the same raw totals **accumulated up the branch** (#433).
      The full-image rectangles draw **every** face (§4.11); the Rolls
      path tree and the branch thumbnails list **every** image
      (`no-face` images included); the right-pane Overview and the
      person detail show the **raw DB totals**; the person-search
      (name) filter stays tree-local. **Switching the filter never drops
      faces from the selection** — hidden cards may stay selected and
      keep answering bulk actions; no selection surgery happens.
    - **The empty states**: when the filter matches no person, the
      tree's scroll area shows a dim *no persons match this filter*
      line; when the filter leaves the centre grid without a card, the
      grid shows *No faces match this filter.* (#471) — the Person
      view's faceless-shell hint still wins for a person with no faces
      at all (§4.41).
    - **The reject bin is a tree route**: `Rejected` in the tree filter
      lists the persons holding ≥ 1 rejected face — in practice the
      `RejectedN` bin persons whose faces are still rejected (§4.35;
      #480 D1 — an accepted bin person has re-seated to `Accepted` and
      left this branch) — and shows their cards in the centre grid;
      picking one shows its faces in the Person view to assign from or
      accept. There is **no dedicated reject-bin view** and the Review
      mode has **no status variants** — Review is always the provisional
      set.
    - `link_status` never changes: the filter is pure navigation. The
      anchored person survives the filter pruning them from the tree —
      the right pane keeps showing them (rule 57) and a filter switch
      never moves the anchor.
11. **Full-image annotation** ⇒ every full-size image draws one rectangle
    per visible face from `faces.x/y/w/h` against the canonical
    `images.width/height` coordinate space, percentage-scaled so it stays
    correct at any rendered size. Rectangles are active: hover highlights
    rectangle + card (shared hover state); a rect click follows the
    face-card grid's selection semantics (§4.17, #436) — **plain click
    focuses + anchors the selection on the face's person (§4.37), Ctrl/⌘-click
    toggles it, Shift-click selects the range from the anchor over the
    image's faces** — and every click reveals the face's card below (#428);
    colours
    follow `link_status` (warn/ok/bad). `no-face` images
    draw no rectangles — every face of every image draws one (no filter hides a face, §4.10), except discarded faces (§4.58) and
    the faces of soft-deleted persons (§4.60), which draw none.
12. **Import-time appearance inheritance** ⇒ before any of this,
    the detector-side gate applies: `Detector.detect()` discards every
    insightface result whose `det_score < det_threshold` (default
    **0.51**, §2) — it is not stored, matched or clustered, and a
    `no-face` verdict can result. The threshold is the detector's own
    confidence (insightface `det_score`, persisted as
    `faces.confidence`), **not** the identity cosine threshold; both are
    configurable side by side in settings (§4.48) and the import pane
    (§4.36, `--det-threshold`; the pane seeds the field from settings
    and honours the edited value at start, #522). `--reimport` re-detects under the same
    gate (§4.47); rematch scores existing faces and is not re-gated
    (§4.62). Existing faces are never deleted retroactively. High-scoring
    non-human/animal detections are a known limitation — confidence is a
    quality gate, not a species classifier.

    The importer's
    known/unknown corpora are keyed by `(person, COALESCE(description,''))` —
    a *partition* of the person's vectors, each group carrying only its
    **top `refcrop_n` (default 5) clearly-detected faces** — the #456
    quality gate: within each `(person, description)` group only the top
    faces by detection confidence (`faces.confidence` — the insightface
    detection score, the same ranking as the §4.6 refcrops) serve as
    reference vectors; **poorly defined faces never teach**. The gate
    runs in `import_roll.py` (import and re-import) and in
    `rematch_faces` (§4.62), and the same top-N ranking builds the §4.9
    display reference sets. Within a gated set the winning person and
    match/no-match are identical to pooled matching (max over a
    partition = max over the set; vector row order is fixed with
    `ORDER BY faces.id`, corpus wins ties over unknowns). The matched face
    **inherits the winning group's description** at insert time (`''` ⇒
    none), takes its `seq` from that `(person, description)` group, and its
    label derives accordingly — imported matches arrive already labelled
    with the appearance they matched. Faces with no match above threshold
    still cluster into new `UnknownN` persons. The same inheritance governs
    **re-import re-link** (§4.47) and **⇄ rematch** (§4.62): a re-linked or
    rematched face takes the winning group's description, unless it is
    **accepted (confirmed)** — an accepted face's description is never
    overwritten.
13. **Removing a person — soft delete** ⇒
    `remove_persons(person_ids)`, one transaction per call: each person
    becomes `persons.state='deleted'`. Its **faces remain linked** (not
    re-homed, not rejected, not discarded) and its `person_groups` and
    `person_refcrops` rows survive, so an undelete can restore the
    person exactly. Deleted persons are **out of every working view**:
    the snapshot excludes persons in state `deleted` from the normal
    person lists and excludes their faces from grids, Review,
    image rectangles and corpora (a face is visible only while its
    owner is active). The tree renders them under a single **`Deleted`**
    seat (§4.60) — never under their real groups — where they stay
    listed even though their faces are hidden, and their person rows
    retain the count of faces still linked to them (§4.60). **Restore
    Person** (undelete) and hard Remove live in the same context
    menu (§4.60). The `RejectedN` cluster persons **can be removed** like any
    other person — the removal is the same soft-delete, and reject
    clustering never homes a face onto a soft-deleted bin (§4.35).
    Available from the person-tile context menu (also for a
    multi-selection), the reference-set pane and — batched — from tree
    branch menus (§3). The soft-delete never discards faces — they
    are only ever rejected/claimed through the face actions
    (§4.2/§4.58); the hard delete (purge, rule 60 / #549) is the one
    removal path that discards them.
14. **The face-action scope model** ⇒ every face action has one
    *effective scope*, and the scope follows the **surface that invokes
    it** — never the selection alone:

    | Surface | Effective scope |
    |---|---|
    | Card glyph (✓ ✕ 🗑) | the card itself — immediate |
    | Card ★ / ◈ | one face — gated (disabled inside a multi-selection) |
    | Cluster header glyph (✓ ✕ 🗑 ⇄) | the whole cluster (sub-cluster) — or the score-filtered subset while that cluster's score filter is enabled (#548) |
    | Bottom bar (✓ ✕ 🗑 ✎ ⇄ Revert, clear) | the selection |
    | Face context menu | the whole selection when the card is part of it, else the card only |
    | Edit dialog | the scope its opener chose — the card's ✎ opens **Card** scope, the menu's *Edit…* keeps selection-wins (§4.24) |

    The card's glyphs are **immediate, card-scoped actions**: clicking
    ✕ on one card rejects that card even inside a ten-face selection —
    a card glyph never widens or narrows the selection, and right-click
    **never adds to the selection** (§4.25 keeps the menu's
    cursor-as-target scope without touching it). "Select the whole
    section → act" stays available through the bar and the context
    menu, which honour the selection. **One-item-only actions are
    greyed out (disabled) whenever their scope would exceed one item —
    never silently applied to a single one**: on the face side
    **★ set as primary**, **◈ add as reference**, **Rotate crop 90° …**
    and **Open full image** (focus mode shows one image); on the
    thumbnail side **Open image**; on
    the tree person menu **Open person**, **Rename…** (inline rename is
    single-person — the multi-scope has *Rename N persons to…*) and
    **Select their pending faces** (the move/add/merge/remove entries
    already speak N). Cards and headers carry labels, not inputs (§4.24).
15. **Split-pane lifecycle** ⇒ the double-click image
    split:
    - a **tree-row select** (plain, ctrl/cmd or shift) and **person
      stepping** (‹ › / ← →, the centre toolbar's cluster when no full
      image is open) **always** end it — selecting another person
      means the attention has shifted to them, whether or not they have
      a face on the open image; the full-image bar's ‹ › / ← → instead
      step roll images and keep the split open (#486, rule 46);
    - a **card/rectangle select** ends it when the new selection's
      `image_id` differs from `splitImageId` and it **stays open** when
      the new selection is a face **on the open image** (focus mode
      depends on this);
    - manual opens — card double-click, *Open beside (split)*, *Open
      full image* — always win; Esc/× keep their meaning. In the
      rectangle context menu the *Open full image* entry is hidden
      while `face.image_id` is already the open image.
16. **Group management** ⇒ membership-only operations in one
    transaction each; faces, names, statuses, primaries and refcrops are
    untouched:
    - `rename_group(old, new)` — rewrites the path prefix for every person
      inside the branch (the branch itself or any sub-branch). `new`
      empty ⇒ every person in the subtree **falls to their status seat**
      (§4.35 — group invariant: never zero rows). A branch cannot be
      moved inside itself (`new == old` or `new` prefixed by `old`).
      **A clash with an existing branch is a merge, never an error**:
      when a person is a member of both the source branch and the
      destination path (the `person_groups` key `(person_id, path)`), the
      rewrite must not surface the unique-constraint failure — the
      conflicting source rows are dropped (the person keeps the single
      destination row) and the remaining source rows are rewritten. The
      net effect: every source member now holds the destination group,
      the source group is removed from them, and the source branch is
      gone once emptied — the source is absorbed by the destination.
      A branch that is **entirely** absorbed still counts as a successful
      rename (the emptiness check is taken against the branch's rows
      BEFORE the rewrite, so an all-clashing branch does not read as
      “no persons in that group”).
    - `delete_group(path)` — deletes the `person_groups` rows of the whole
      subtree, then seats those persons by state (§4.35; structure below
      the branch is not preserved — re-group by move/rename).
    - `move_persons_to_group(person_ids, group)` — replaces each person's
      group path with the target (empty ⇒ the person **falls to their
      status seat**, §4.35 — this is the *unfile* gesture); works for
      any
      selection, wherever the persons live (incl. the status branches).
    All three normalise the path and reject the **reserved
    segments** `Ungrouped`, `New`, `Accepted`, `Rejected`, `Unknown` and
    `Deleted` (§4.35: status seats are system-written — no typed path,
    dialog or drop may produce them; `Ungrouped` is not a state — every
    person always has a group row; `Deleted` is the derived §4.60 seat,
    so no group row may spell it).
    **The status branches carry no branch menu and are not drop
    targets** (they are system furniture);
    the persons *inside* them are ordinary rows (select, drag out,
    remove).
    GUI entry points: branch menu (*rename/move…*, *delete group* with
    confirm dialog) — real branches only —, person menu (*move to group…*
    for the selection), and
    drag-and-drop of persons/selections/branches onto branch nodes
    (status branches are not draggable/renameable themselves; unfile via
    *Move to group…* with an empty input, which seats the person instead
    of leaving them groupless).
    **D&D move semantics**: a person drop
    re-homes **the dragged membership only** — the row's own group path
    (its placement) is removed from the person, the person is filed into
    the target branch (`move_persons_between_groups`; `INSERT OR IGNORE`
    dedupes when the target row already exists, e.g. dragging a person
    from a parent branch onto one of its child branches leaves exactly
    the child branch), and **all other memberships are kept** — a
    multi-group person stays multi-group. Dropping onto a branch the row
    already belongs to is a **no-op** (the person already renders there).
    The §4.16 dialog entry points (person menu *move to group…*, review
    bulk group apply) keep the replace-all meaning — they do not carry a
    placement context.

    **Display guarantees**: group paths are **case-significant**
    — `Family|Smiths` and `family|Smith` are distinct data and each
    renders its own branch (the builder is case-sensitive; do not fold).
    Under the tree filter's **All** and an empty text filter, **every
    person in the snapshot is findable in the tree** — including faceless
    named persons (their own branch, or their status seat when unfiled,
    §4.35). Under New/Accepted/Rejected the
    tree lists only persons holding ≥ 1 face of that status (§4.10) — a
    person with no matching face is not listed, so reach them
    by switching the tree's filter to All. The badges of the persons
    that stay listed always carry their raw totals; the filter changes
    who is listed — never whose faces exist or their counts — but it
    does prune which cards the centre grid renders (#471, §4.10). A person renders under **every**
    listed path (see §3); further groups stay visible in the row tooltip.
    A branch whose listed persons are all filtered out disappears with
    them; the `RejectedN` cluster persons are listed under the tree
    filter's `All` and `Rejected` (§4.35/§4.10), and only while they
    hold faces.
17. **Selection accelerators** ⇒ Ctrl/⌘-click on a face-card body
    toggles that card in the selection — the tree's idiom, mirrored
    on cards; plain click stays inert so double-click-to-open is
    unaffected. **Ctrl-G** toggles the whole section: the one holding the
    hovered card, else the one holding the most recently selected card
    (no-op when neither exists); all-selected ⇒ deselect, otherwise
    select all. Shortcuts obey the existing guards (never while an input
    or dialog has focus, `preventDefault` so webkit cannot steal Ctrl-G)
    and are listed in the **? shortcuts help screen** (§4.48).
18. **Add group…** ⇒ context menu of **person
    rows** (*add group…*; multi-select: *add group to N persons…*): a
    shared **`AddGroupDialog`** — one component for every host —
    over `GroupDialog` (empty prefill, §4.21 wholesale-select): the
    title/body/add semantics and the submit normalization
    (`normalizeGroupPath`) are defined in ONE place; the host closes the
    dialog and dispatches. The submit **adds** the typed path as another membership via
    `move_persons_between_groups(ids, '', path)` (§4.16 — `INSERT OR
    IGNORE`, every other membership kept; *Move to group…* keeps the
    replace-all semantics beside it). The group can never be empty (the
    person joins it), so the entry is never disabled. The **branch and
    root menus do not offer it** — with branches derived from person
    paths the branch entry could only move the selection (disabled
    without one) or, wrongly read, "create" something invisible — so the tree
    root's empty-space menu offers no group item there. The status
    branches still offer no group menu of their own (§4.35).

    **The same entry lives in the FACE context menu**: when the
    effective scope's faces belong to **N distinct persons** the menu
    offers *Add group…* / *Add group to N persons…*, opening the same
    shared `AddGroupDialog` with the add semantics over those
    persons — a set of
    photos (person cards, a cluster, a full image) can be filed under a
    branch straight from the face domain; unowned faces count for
    nothing and an all-unowned scope leaves the entry disabled.

    **Append mode does not exist**: no menu pre-fills a `|`-terminated
    path — every group dialog opens in *replace* mode: the structural
    path is selected wholesale on focus, and selecting an empty value is
    a no-op.
19. **Full-image focus mode** ⇒ opening a full image (card
    double-click or *Open full image*) turns the center pane into a
    focused workspace: the annotated image spans the pane's full width
    (height-fitted, §4.11) — **on entry the right pane follows
    the opening face's person (§4.37)** — with a **film roll** below — one
    horizontal, scrollable strip of that image's face cards (#451: a flat
    left-to-right row, not windowed — every card mounts; all card
    operations keep working; no other faces are shown). The image and its
    header row are **pinned at the top** of the pane while the film roll
    scrolls beneath it — the user works against the image, so it
    never scrolls out of sight; the pinned block gets a solid backdrop so
    cards pass behind it cleanly. The regular grid
    is hidden while the mode is active; it returns when the mode ends:
    × / **Esc**, a left-pane selection or person stepping (§4.15), or
    explicit navigation (top-bar tabs, *Review*). Selection and view
    state survive the mode; there is no side-by-side split (the
    regular grid returns when the mode ends).
20. **Input families** ⇒ group-path inputs (`family|smiths`) and
    face-description inputs (`beard|glasses`) are **visually distinct**
    everywhere they appear: group paths get a solid accent-tinted frame
    and slightly tinted background (structural, hierarchical value),
    descriptions a dashed frame in a second accent colour (free-form
    per-face tags) — the frame *style* carries the distinction for
    colour-blind users, the hues only reinforce it. Applied to the
    section rule bar's group field, the face-card desc input, the
    EditDialog/GroupDialog group fields and the detail pane's Group
    field (Name/Note keep the default look; `Editable` has a variant).
    The tints stay legible in the dark theme and clear of the
    warn/ok/bad status colours.
21. **Auto-filled fields & name typeahead** ⇒ two related input
    behaviours:
    - **Select-all for generated values**: when an input holds
      *auto-generated* text — today an `UnknownN` name — focusing it
      *or clicking into it* selects the whole value (for as long as it
      stays auto-generated), so the first keystroke replaces it
      wholesale. User-entered values keep normal caret behaviour.
      Applied everywhere such a value can appear: the §4.24 Edit
      dialog's pre-filled fields, the tree inline rename, the detail-pane
      Name field. **Group-path inputs** go further
      and always select all on focus, user-entered value or not — a
      group path is a structural value that is replaced wholesale,
      never edited in place — on focus and on click alike.
    - **Name typeahead**: the EditDialog and the detail-pane Name
      field suggest existing persons (substring match, max 8, `UnknownN`
      names excluded — the point is to reach a real name; each row shows
      the person's group because **picking a suggestion merges into that
      person**, assign-not-rename §3). Arrow keys + Enter navigate,
      Enter without a highlight submits the typed value, Esc closes the
      dropdown before it touches anything else. In the EditDialog a
      pick mirrors the target's group into the group field (unless the
      user already typed one).
    - **Every value field suggests**: the name
      typeahead (existing persons, `UnknownN` excluded, pick = merge
      target), the group-path suggestions (no `ungrouped` quick-pick
      — an empty input seats, §4.35 — and a status seat is never
      suggested as a path, §4.35) and the **description tag
      suggestions** live wherever a value is typed: **the §4.24 Edit
      dialog** (name, group and description), the detail-pane
      Name/Group, the tree inline rename, `GroupDialog` and the merge
      dialog's bulk-group field — the grid's own fields are labels.
      One shared widget backs all of it (options + label +
      hint — navigation/Enter/Esc behave identically everywhere); a
      pick never counts as leaving (mousedown keeps focus), and
      click-away still commits a field that owns its commit — today
      only the tree's inline rename (§3); the detail-pane fields are
      draft-only until apply (#461, §4.38). Leaving the pane with a
      pending delta prompts instead of dropping it silently: a navigation
      that **closes the pane** — a tree select onto another person, a step
      onto another person, the **Rolls** tab while browsing, opening another
      person's face, the **←** back button — asks whether to **Update person**
      (commit the pending name/note and the staged group changes, then
      navigate), **Discard** (navigate, dropping them) or **stay** in the pane
      (#485, §4.38); a failed commit keeps the pane. Actions that keep the pane
      open (full-image open/close/step) never prompt, and re-selecting the same
      person re-anchors it — nothing is lost. Free text
      stays plain: notes, the tree filter, the alias list, settings
      numbers.
    - **Description typeahead**: the Edit dialog's
      Description field suggests the **existing description tags** —
      the distinct tokens of the snapshot's face descriptions (split
      on `|`, trimmed, empties dropped), **most-used first, ties by
      name**, the usage count as the row hint (substring match, max 8
      — the shared widget's contract). Pure frontend over
      `get_snapshot`, no backend path. Matching runs over the
      **current token** — the text after the field value's **last**
      `|` (a value with no `|` is its own single token) — and a pick
      **replaces only that token**, keeping everything up to and
      including the last `|`: a compound builds incrementally
      (`b` → pick `beard` → `beard`; then `|s` → `beard|s`, pick
      `side` → `beard|side`), and the §4.24 **`|` add mode** falls
      out of the same rule (a leading `|` is the last `|`, so its
      prefix survives the pick — `|b` → pick `beard` → `|beard`).
      The field stays free text — suggestions assist, they never
      restrict.
22. **Keyboard shortcut set** ⇒ shortcuts act on the
    selection, or on the hovered/last-selected card when nothing is
    selected (the Ctrl-G rule): **Ctrl-G** toggles the section **under
    the mouse cursor** — no prior click or card hover required (cursor
    hit-test via the section's `data-section-key`) — falling back
    to the hovered/last-selected card's section; **Space** toggles
    the card itself, **Ctrl-A** selects
    all cards of the current view — in full-image view (the focus
    split or the Rolls image detail) that is the status-filter-pruned
    `sectionsForImage` scope of the open image (§4.10) — never faces
    hidden by the New/Accepted/Rejected filter; the image-area context
    menu's "Select all faces" keeps its unfiltered scope (#488, the
    rectangles draw every face), **Ctrl-U** clears the selection (the
    keyboard twin of the rule bar's Clear, §4.61 — the **Clear selection**
    context-menu entries carry it as their right-aligned hint, #437),
    **A**/**R** accept/reject the
    selection (the rule-bar buttons' scope); **E** opens Edit over the
    same scope; **D** / **Del** deletes the face scope (§4.58, like the
    RuleBar 🗑 — no confirmation, the §4.30 rule) and, with no face
    scope at all, soft-deletes the open person; **Shift-D** /
    **Shift-Del** hard-deletes the open person (#494 — deleted persons
    only, confirmation as the menu); **Alt-R** restores the face scope (§4.59/#495, including
    its Accepted-count confirmation); **Alt-F** opens the hovered /
    last-selected card's full image; ←/→ step persons (**not in
    browsing Rolls**; with a full image open in any mode they step the
    open image's roll images — rule 46, #486) and
    Esc closes split/dialog/menu (§4.19). Shortcuts are suppressed while
    typing in any input and while a menu or dialog is open. A focused
    button suppresses only `Enter`/`Space` (its native activation, #96) —
    every other shortcut, chords included, acts from a focused button
    (#488; #530 — e.g. `Ctrl-A` then `D` right after clicking `›`, which
    leaves focus on the step button). A focused selection checkbox
    suppresses only `Space` (its native toggle, #531) — text inputs,
    textareas, selects and contentEditable still own every key, so a
    selection made with the face strip's checkboxes stays
    shortcut-active. Context-menu
    items display their shortcut as a right-aligned dim hint
    (`MenuItem.hint`); the rule-bar tooltips and the **? shortcuts
    help screen** (§4.48) document the set. No shortcuts for destructive
    actions (remove person, delete group) — they keep confirm dialogs.
23. **Anchor + shift-click ranges** ⇒ a plain card click selects
    just that card and drops the *range anchor*; **Shift-click** selects
    the contiguous run of rendered cards from the anchor up to and
    including the clicked card, replacing the selection. Ranges are
    computed over the flat rendered order, so they may span section
    boundaries — the context menus, rule-bar buttons and A/R shortcuts
    then act on the whole set through the existing selection scope
    (§4.14). Ctrl/⌘-click keeps its toggle meaning and moves the
    anchor when it selects; Space follows the hovered card. A vanished
    anchor (filtered/removed card) degrades shift-click to a plain
    select. Double-click-to-open is unaffected.
24. **Grid editing: labels + one Edit dialog** ⇒
    - **Cards and cluster headers show labels, not inputs**: the three
      value fields — **name, group, description** (headers gain the
      description label; cards show all three) — are per-object,
      **live labels** (an empty group/description renders as the dimmed
      hint, §Face card) plus one **Edit…** button.
      The fields stay **visually
      distinct**: name plain, group accent-coloured, description in the
      tag colour. Card order top to bottom: the **name
      strip inside the image frame at the top**, the image, **group**
      and **description** as full-width rows, then the **accuracy row**
      (detection confidence + match accuracy — §4.9/#457) and **Edit…**
      (and the ★/◈/✓/✕/Delete action row). Labels are display only: the dialog
      commits **directly to the DB** (staged preview is
      gone), so a successful commit re-renders the affected cards from
      the fresh snapshot; there is no pending overlay and no bottom-bar
      `staged:` strip. Empty group/description render as the dimmed hints
      (§Face card: `Friends|School` / `description`).
      A commit with **no changed field** raises the "nothing to apply"
      toast; Accept with no changes still accepts the scope (§4.30).
      A directly-committed edit is undone by the DB-based **Revert**
      (§4.59), not by a stage.
    - **One shared dialog**: four labelled fields — name, group,
      description, **note** — the first three carrying the
      §4.21 suggestions (a picked name
      mirrors its group unless one was typed), plus a scope selector
      `Card | Group | Selection` with a live face count.
      **The field labels disambiguate the object level**:
      the group field reads **Person group** and the description field
      reads **Face description** (the scope selector keeps its plain
      `Group`; the pane's list header stays `Groups`).
      **Prefills are what the cards show**: the committed values of the
      chosen scope's faces (there is no staged overlay — every prior
      edit is already in the DB). When a field genuinely
      disagrees across the scope's faces the input stays **empty** with
      the placeholder `various — type to set all` (placeholder only —
      `various` must never become a committed value; an empty untouched
      field stays out of the commit). Opening
      it follows the selection rules: on an object **inside** the
      current selection the selection is kept; **outside**, the
      selection becomes that card (header → that cluster). The
      **scope default follows the invocation site**: Edit on a **card
      → `Card`** (even inside a multi-face selection — the card's glyphs
      act on the card, §4.14), Edit on a **header →
      `Group`**, bottom bar → **`Selection`** (greyed at N = 0).
      **The selector's buttons set the scope and immediately Accept it**
      (#432) in the same click: full Accept semantics — the touched
      fields commit to that scope's faceIds, the scope is accepted, the
      dialog closes and Review advances; the separate **✓** button does
      the same for the **currently selected scope**. The scope buttons
      are blur-proof like the action row (mousedown never takes the
      focus; the commit reads each field's LIVE DOM value).
      **Prefill retention**: a snapshot refresh re-basing the
      prefills keeps every field the user already touched in this
      dialog session — only untouched fields re-base on the new scope's
      prefill (the group mirroring the scope's person), so in-progress
      typing is never silently discarded. The **group prefill is the person's
      first real group** — a status seat never prefills (a seated
      person's group field opens **empty** = ungrouped, §4.35).
      The **note prefill is the owners' note**: the scope's
      faces resolve to their DISTINCT persons and the field opens with
      that note — uniform across the scope, else the `various` placeholder
      exactly like the other fields.
    - **Description add mode (`|` prefix)**: a description value
      starting with **|** is an *add*, not a replace — the tokens after
      the leading **|** (split on `|`, spaces trimmed as usual) are
      **appended to each scope face's own existing descriptors** in
      typed order, and a token already present on a face is skipped
      (**no duplicates**). `|` doubles as the add marker because it is
      already the tag separator (`+` has no special meaning). Order is
      per-face: existing descriptors first, new ones appended — a face
      that already carried a token is unchanged by it, and the per-face
      `seq` reassignment / refcrop recompute of §4 (Description) apply
      as for any description edit. A lone **|** (no tokens) applies
      nothing ("nothing to apply" path). The mode
      works in **every scope** (Card adds to that card's own value) and
      is the way to tag a scope without re-typing its prefill — in
      particular a `various` placeholder, which is empty by design.
    - **Note field**: the dialog exposes the person's
      **Note** — the same free text the person details pane edits
      (§4.37 `Editable label="Note"`, `person.note` via
      `set_person_note`) — as a fourth field: a plain multiline input
      (no suggestions; **Enter inserts a newline** there, Esc still
      cancels, the buttons commit). The value semantics mirror the
      description add-mode:
      - **plain text (no leading `|`)**: every person in scope gets the
        text as its note (a replace).
      - **`|` prefix = concat add**: the remainder after the leading
        `|` (trimmed, kept as ONE literal chunk — notes are free text,
        not `|`-separated tags) is **appended to each person's existing
        note** with a single space; a person without a note gets the
        text as the note. With several persons in scope the add lands
        on each one's OWN note — never one shared text.
      - **touched + empty**: each person's note is cleared (the same
        deliberate-clear semantics as group/description).
      The op applies per **DISTINCT owner** of the scope's faces,
      resolved AFTER the field writes (the same owner resolution
      the §4.38 group-list edits use) — so a name assignment in
      the same Accept lands the note on the surviving/created person,
      and a scope spanning several persons writes each one separately
      (looped `set_person_note` calls, deltas collected like the group
      ops). It commits with Accept like every field (the raw dialog
      value carries the add-mode marker; the expansion happens at
      commit), and the cards do NOT preview it (a note is person-level;
      the pane shows it).
    - **Buttons**: `Accept` = commit the touched fields, then accept the
      chosen scope (the shortcut — “Accept is what makes my changes
      permanent”), `Reject` = the scope’s verdict, `Delete` = the
      scope's permanent discard (§4.58 — the same `doDelete` command as
      every other Delete entry point: **no confirmation dialog**, the
      dialog closes with the discard and the selection clears),
      `Cancel`/Esc = discard the dialog. **Enter = Accept-but-stay-open**
      (commits the fields, keeps the dialog open and rebases the group
      prefill; the Accept button still closes), **Esc = Cancel** —
      inside the dialog only. This is the power-user loop: commit the
      current card/scope, then keep editing the next one without
      reopening the dialog.
      **The buttons are blur-proof**: clicking Accept acts
      as if **Enter had been pressed in the focused field
      first** — the buttons never take focus from the fields
      (`onMouseDown` preventDefault, the §4.38 "Update person" idiom),
      and the commit reads each field's **live DOM value** as the last
      word (a DOM value diverging from the dialog state — an
      engine-lost input event — counts as touched and is committed).
      Typed text is never lost to the click; the field staging is
      per-keystroke.
    - **Reject in the dialog**: acts on the chosen scope (Card →
      that face; Group → the cluster; Selection → the selected set),
      **commits immediately** (a verdict, not a field edit — the same
      path as the rule-bar Reject; §4.2) and closes the dialog — but
      only when the scope's person is a **known, named person**
      (§4.2/#480); on an `UnknownN`/`RejectedN` scope the Reject entry
      is hidden/greyed with the same copy. A fully-rejected scope makes
      the dialog an **assignment** (§4.35): with a name typed its Accept
      claims the scope (un-rejects + moves); without one its Accept
      **confirms the scope's rejected faces as-is** — they stay on their
      `RejectedN` bin person, which re-seats by state (#480 D2/D1). No
      dialog key for it — Enter/Esc keep their meaning.
    - **Scope**: every action targets the **selection**; bottom-bar
      buttons and plain keys never confirm, and the dialog's selector is
      the *only* object-vs-selection disambiguation, chosen before
      anything runs — no confirmation dialog is needed.
    - **No staged preview**: the dialog writes **directly
      to the DB** on Accept — there is no pending set, no `Apply`, no
      `Undo`, no `staged:` strip and no screen preview. The dialog opens
      with the committed prefill; a scope switch or a snapshot refresh
      re-bases the untouched fields in the open dialog only (retention stays). Selection and view-context changes never need a
      drop-or-accept dialog because there is nothing pending; an
      in-progress dialog is simply cancelled by Esc/click-away.
      **A failed commit** surfaces its error toast and leaves the dialog
      open with the typed values, so the user can retry (the field
      writes are idempotent). Undo is the DB-based **Revert** action
      (§4.59).
    - **No context-confirm registry**: there is no staged-set guard
      machinery and no pending set, so a context change is always
      immediate.
    - **Commit keeps the field routing** — a name change through
      `assign_person` (group applied on create/UnknownN-rename, later
      explicit groups via `set_person_group`), a group-only change
      through `set_person_group`, a description change through its own
      setter, and a note change through `set_person_note` **per distinct
      owner, after the field writes** (the expansion of
      the `|` add-mode and the per-person final note are computed at
      commit; an empty touched note clears) — an empty field counts as
      unchanged.
      **The ✓ accept confirms the scope's faces, rejected included
      (#480 D2):** committing a **name** additionally claims a rejected
      face onto the typed person (§4.35: the assignment un-rejects and
      re-homes it). The tree's status filter
      prunes the centre grid's cards but never rewrites a face
      (§4.10/#471).
    - The right-panel DetailPane and
      the tree inline rename **stay inline** (a single person, no
      scope ambiguity); the grid's cards, cluster headers and rule bar
      carry only labels plus the shared Edit dialog (no inline inputs, no
      per-object apply buttons, no auto-apply on focus).
    - **ONE name — `Edit…` — for every opener** (the
      buttons are icon-only `✎`, §4.61; the ONE wording lives in
      their tooltips — `Edit name/group/description — dialog, scope …`):
      the card button, the cluster-header button, the face context menu
      item (the scope suffix stays: `Edit… (N selected)`) and the
      rule-bar button all carry the `Edit…` name, and the dialog's
      title is *Edit* —
      “Edit” is the program-wide term for the function (assign a person
      / set name, group, description).
25. **Cursor-as-target rule** ⇒ with no explicit
    selection the mouse cursor decides the target: a face-card context
    menu opened on an **empty selection acts on that card** — the menu's
    scope falls back to the card under the cursor and right-click
    **never adds to the selection** (§4.14 scope model); **A**/**R**
    fall back to the hovered card instead of no-oping. Ctrl-G's cursor
    hit-test (§4.22) and Space's hovered-card scope are the same rule —
    the cursor is the implicit selection whenever there is no explicit
    one. **←/→**
    stepping honours it too: with no selected person the first
    step starts from the person under the cursor (tree rows expose
    `data-person-id`); when the cursor is over no person row (e.g. it is
    over the ‹ › buttons themselves) the step bases on the **last
    anchored person's position** in the current step list, clamped to the
    list's bounds — so stepping from an anchor that has just left
    the list (the tree's status filter does not list it — §4.10)
    continues where the user left off instead of jumping to the list's
    start/end and losing the place; only when no person was ever anchored
    does the step fall back to the list's start/end.
26. **Copyable errors** ⇒ every error surfaced by the app — the
    fatal `loadError` screen and the runtime error toast — must be
    cleanly copyable for filing issues:
    - error text is selectable (`user-select: text`) and **wraps/scrolls**
      instead of clipping at `max-width`;
    - the fatal screen's message renders with its hard line breaks
      **collapsed** — the text reads as flowing paragraphs that wrap to
      fit (#466); **Copy** still writes the full raw message (line
      breaks included), so a filed issue keeps the original shape;
    - a **Copy** button writes the full, untruncated message to the
      clipboard (one click; includes the operation that failed and the
      raw error string);
    - the toast does **not** dismiss on a plain click (clicks exist for
      selecting the text): dismissal is an explicit
      **×** button, or the toast
      stays until replaced/cleared; selecting text inside it never
      dismisses it.
    - **info vs error**: expected no-ops and guidance — “nothing to
      apply — change a field first”, “nothing to merge — the selected
      persons have no faces”, “no faces to rename — the selection has no
      faces”, “already merged — the drop target is the only selection”,
      "no more
      persons to review" — are **info, not error**: a quiet toast, **no
      Copy button, no ×**, and it **auto-goes-away on the next user
      action** (any click or keystroke that acts). Real errors (failed
      operations, backend exceptions) keep the copyable red toast with ×
      — the copyability rule above applies to them only.
27. **Stale-shell sweep** ⇒ every **writer that can empty a person** —
    the §4.1 assign/merge, the v2.0
    §4.58 Delete / §4.59 Revert, §4.62 rematch and §4.63
    `remove_images` — deletes
    persons matching `name LIKE 'Unknown%'` **or a `RejectedN`**
    (`^Rejected\d+$`) with **zero visible faces** (no face row with
    `state != 'discarded'`) in its transaction (leftovers
    from pre-v1.9 runs and external writers are swept by the next such
    write; `UnknownN`s emptied when §4.1 assign took their
    last face are swept immediately (reject is not offered on
    `UnknownN` faces, §4.2/#480), and a `RejectedN` fully **claimed** or
    reverted — every face assigned or Reverted away — is swept the same
    way; §4.35). A `RejectedN` whose only faces are discarded is a
    shell too: Delete's reject half re-homes discarded faces onto a
    bin, so the bin must be swept once its faces are all discarded
    (discarded face rows lose their `person_id` and
    `provisional_person_id` references before the delete, like the
    provisional release). The read path is pure: `get_snapshot()` never writes.
    Named persons are never swept: an empty *named* person is a
    legitimate future assignment target. **Soft-deleted persons
    (`state='deleted'`) are never swept either**: a deliberate Remove
    (§4.13/§4.60) is a soft-delete, not an emptying — including of a
    `RejectedN`/`UnknownN` bin, whose faces stay linked (the `Deleted`
    seat's zero is a *visible* count, §4.60). Only a writer that empties
    an *active* family person sweeps it; an emptied bin never lands in
    the `Deleted` seat. The sweep is one statement, cheap and
    idempotent. `scripts/check_consistency.py` (#491) reports and, with
    `--fix`, reclaims the same shells on demand.
28. **Merge Similar Persons** ⇒ a triage workflow for same-name
    duplicates (the importer's deliberate `X 2` generations, §9.4 of
    `docs/scripts-design.md`, plus case variants and misspellings):

    **Detection** (pure frontend over `get_snapshot`, no backend path):
    normalize names — `casefold`, collapse whitespace, strip trailing
    ` N` — then cluster by **Damerau-Levenshtein (OSA) distance ≤
    `merge_name_distance`** (whotrc, default **2**, range 1–3) with
    single-linkage. OSA, not plain Levenshtein: a transposition is one
    edit, so the commonest typo class counts as "1 diff". Optional
    **suffix aliases** (`merge_suffix_aliases`, whotrc, default off) —
    equivalence groups (`J,Jr,Junior`) stripped before comparing.
    **`Unknown*` and `RejectedN` persons are excluded from detection**
    (`Unknown7` vs `Unknown8` is distance 1; `RejectedN` are
    writer-owned cluster bins, §4.35) and refused as merge targets
    (§4.1 `validate_person_name` already enforces the latter
    server-side).
    Each cluster carries per-pair **link evidence** (same-after-fold /
    seq-suffix / distance-N / suffix-alias) because single-linkage
    chains (A~B, B~C ⇒ {A,B,C} even if A⊀C) must stay explainable.
    Zero-face members are listed but contribute no faces to a merge.

    **Three equivalent entry points**, all feeding one confirmation
    dialog:
    - *review dialog* (the left-pane top bar's *Merge Similar* icon
      button, §3's tree action row): cluster list with member
      facts (face counts, group paths, `state='imported'` badge,
      created_at), multi-select, `Merge into…` / bulk group / bulk
      rename;
    - *person detail panel* (the right pane's *Merge similar* button,
      icon `⧉`): the **same dialog scoped to the focused person** —
      only that person's own cluster is listed (detection unchanged,
      single-linkage — a typo chain still reaches beyond a direct
      match), titled `Similar to "<name>"`; the focused person is among
      the candidates and the natural merge target. The button
      **always renders** — below *Remove person*, above the Reference
      faces heading — and is **disabled (greyed out)** with a
      product-language tooltip (§4.43) for **system persons**
      (`RejectedN` bins and `UnknownN` clusters — refused as merge
      targets): a missing button in an otherwise-identical pane reads
      as a bug;
    - *person context menu*: `Merge into…` (typeahead), `Apply group to
      selection…`, `Rename selection to…` on a (multi-)selection;
    - *drag-and-drop*: dragging a selected set **onto a person row**
      merges into that person — a **second drop-target type**, beside
      the branch drops. Drop-target highlighting must
      distinguish person vs branch unambiguously.

    **Confirmation is mandatory for every merge path** — menu, dialog
    and especially DnD (an accidental drop must not silently destroy).
    There are TWO confirmations, one per merge scope (#540):
    - *per-group (the triage route)* — the review dialog's footer
      `Merge into…`, the cluster-header menu's `Merge all N into…` and
      the member-row menu's `Merge into…` all feed the **per-group
      confirmation**: one scrollable row per participating cluster (a
      cluster with ≥2 ticked members takes part; fewer ticks have
      nothing to move into and are left out, counted in the footer). A
      menu entry on ONE cluster or ONE person feeds the same dialog
      with a single row (the person's sources; candidates = that
      cluster's members). Each row carries the cluster label, its
      ticked members as **source chips**, and a **target picker
      restricted to that cluster's ticked members** — a merge can NEVER
      cross clusters, so dissimilar names never land in one merge
      (`John1` combines with `John2`, never with `Peter1`). The default
      target is the ticked member with the most faces (tie: the lowest
      id); clicking a source chip moves that row's target — the same
      resolution as the picker. The row spells `n face(s) → <target>`;
      a row whose movers hold no faces is skipped with a note.
      **Merge** confirms every row at once.
    - *single-target (the manual tree paths)* — the person context
      menu's `Merge into…` and the drag-onto-person-row drop keep the
      shared one-target dialog spelling `N person(s), M face(s) →
      <target>`: a deliberate manual merge of an arbitrary selection,
      pre-validated (no `UnknownN` target, no self-drop).
    Both spell sources emptied and deleted, **no undo** (faces
    themselves are never deleted; §4.13). Branch drops stay
    dialog-free — moving between groups is reversible. In the
    single-target dialog the chip row above the **Merge into** input is
    **selectable** — each source person is a chip *button* (hover +
    selected styling, distinct from the passive chip look): clicking a
    chip prefills the input with that person's name and takes the
    **same target resolution** as the typeahead (the summary line and
    the face math are identical to typing it), the resolved target's
    chip carries the **selected state**, and clicking another chip or
    typing another name moves the target. The row always lists
    **every** source — the target's chip stays, selected, and is not
    counted as a source.

    **Post-merge focus**: after a successful merge the centre pane
    opens the **merged target** person — the selection moves there, showing
    all the combined faces (sources are emptied/deleted server-side); a
    failed merge leaves the selection unchanged. **Except in Person
    mode**, where the anchor stays on the person in focus and the
    merged faces simply leave its grid (#532) — the target opens
    only from Review and Rolls.

    **Execution = existing §4 commands, zero new SQL paths**: the
    triage merge is one `assign_person` **per group** — each group's
    mover faces move to that group's target (§4.1 semantics: claim on
    rejected, emptied shells deleted, derived state recomputed). The
    calls run in plan order inside the shared `mutate`, which applies
    the deltas in order; up-front validation (every target exists, is a
    cluster member, is not a system person) keeps the failure window
    narrow, and a mid-plan failure reports how many groups merged
    before it. The manual paths remain one
    `assign_person(face_ids_of_all_sources, target.name, …)`. Bulk
    group is `move_persons_to_group` (§4.16); bulk rename is the
    rename-merge helper (§4.1) — identical resulting names merge.
    Self-merge is a no-op; `UnknownN` targets are refused (server-side
    and pre-validated in the UI, including on drop). Soft-deleted
    persons (§4.60) are out of sight and therefore never offered as
    merge targets: the typeahead, the drop targets and the context menu
    all exclude them. **Faceless sources are deleted with the merge**:
    a named source with 0 non-discarded faces named by a confirmed
    merge (per group, or in the single-target dialog) is deleted in
    the same transaction as its group's move — the move already
    deletes shells it empties, and a 0-face source is a shell the user
    merged away; without this, a ticked faceless member would linger
    as a 0-face person. A group whose movers hold no faces has
    nothing to move and is left alone. The `assign_person` call
    carries the explicit shell ids (verified in-transaction: still
    faceless, not the target, not a `RejectedN` bin); the deletion
    rides the same delta's `removed`.


    **Pane UX**: the dialog is **viewport-capped** — the member
    list scrolls, while the title/intro and the action row (`apply
    group`, `rename to…`, `Merge into…`) stay visible (action row
    pinned at the bottom); the per-group confirmation scrolls the same
    way (the group list can be long). The triage row ends with a
    visible **cancel** button (Esc and an overlay click close the
    dialog too — a visible escape is still required): same dismiss as
    Esc, the `⊘` cancel glyph (§4.61), styled like every other
    dialog's cancel (`secondary`). The intro states the contract: tick,
    **in each cluster**, the persons that are the same person — ticks
    may span clusters, but **a merge never crosses clusters**: every
    cluster with ≥2 ticked members is merged on its own, into its own
    target picked in the next step, so dissimilar names never combine.
    The selection is **pruned to the current clusters** — changing the
    distance/suffix aliases drops ticks that no longer belong to a
    listed cluster, so a stale tick can never ride along as an
    unrelated source (#540). Groups that have been **processed leave
    the triage list**: after a successful per-group merge, every
    cluster holding one of the merge targets (the target plus any
    unticked members that cluster with it) is dropped from the list
    and its ticks are pruned with it — the user works through the
    list top to bottom instead of re-scanning processed groups;
    opening the triage again shows the full list. Member rows carry an explicit checkbox in
    a plain row — never a label-wrapped checkbox (label activation on a
    right-button press is engine-dependent; a right-click that toggled
    a tick was reported) — and a right-click opens the row's menu
    WITHOUT toggling; typeahead suggestions pick on the primary button
    only. Affordances: a **cluster-header click toggles all its
    members**; the buttons stay visible (disabled + explanatory title)
    when nothing is selected; every member row and cluster header offers
    a **context menu** with the finalise actions (*Merge into…* — the
    row’s person, or the cluster’s members, as sources; *Rename…*,
    *Apply group…*) so right-clicking a person finds the exit without
    knowing the selection-first flow.

    **Dialog-cap contracts** (gui-mock C15): the cap must actually
    apply when the dialog is open — the served style sheet parses to its
    final rule (`.merge-spacer`) and the open dialog's computed
    `max-height` is the 86vh cap, not `none` (a truncated typeahead
    block desyncs the whole sheet: nothing after the
    typeahead section applies, this dialog included — C15 locks both).
    Also **`.merge-cluster` carries `flex-shrink: 0`** — `.merge-list`
    is a flex column, and without it a capped list does not scroll, it
    *shrinks every cluster item* down to its border height (the
    cluster's `overflow: hidden` then clips the rows away).

    **Settings**: `whotrc.json` carries `merge_name_distance` (default 2,
    clamped 1–3) and `merge_suffix_aliases` (default `[]`), with serde
    defaults so existing files keep loading; editable from the review
    dialog. The detection functions live in one pure TS module,
    unit-tested with **vitest** (the repo's only JS test runner —
    added as a devDependency; a Python mirror is explicitly rejected:
    two implementations of one rule is how they drift).
29. **import_roll decode & CLI contract** ⇒ one canonical
    decode space, full paths in the log, and honest database errors:

    **Decode chain** (`_decode`) — try decoders in order until one
    produces an image; if all fail, the file is a *per-file* failure and
    the batch continues:
    - **RAW** (`.pef/.dng/.cr2/.cr3/.nef/.arw/.rw2/.orf`): `rawpy` —
      use the embedded JPEG thumbnail when present, otherwise
      `postprocess(half_size=True, use_camera_wb=True)`. *Any*
      `rawpy.LibRawError` raised by the thumbnail step (missing **and**
      unsupported/bitmap thumbnails — merged Pano/HDR DNGs raise
      `LibRawUnsupportedThumbnailError`) falls through to the full
      decode instead of failing the file.
    - **everything else**: `cv2.imread` → **Pillow** (`Image.open` +
      `ImageOps.exif_transpose`, converted to RGB) → **tifffile**
      (`.tif/.tiff`, first page). Pillow covers OpenCV's TIFF blind
      spots (crashes on any TIFF carrying an EXIF Orientation tag;
      refuses 32-bit samples), tifffile the formats Pillow refuses.

    **EXIF orientation is applied by every branch** — OpenCV by default,
    LibRaw for the RAW output and the stored JPEG thumbnails, and the
    fallbacks explicitly — so `images.width/height`, `images.thumbnail`,
    `images.preview` and every face box describe the **displayed** image,
    never depending on which decoder won (scripts-design §9.2).

    **Sample normalisation to `uint8`** (tifffile path): `uint8`
    passes through; integers scale over their dtype range (`uint16` ⇒
    ÷257); floats with `max ≤ 1.5` are treated as **0..1 linear** and
    gamma-encoded to sRGB (so face detection sees JPEG-like tones for
    32-bit float TIFF exports of raw development), `≤ 255` are kept,
    larger values are treated as 16-bit; NaN/±inf ⇒ 0/255.

    **One full path per item**: the `[i/N] <full path>`
    progress line identifies every scanned, skipped, imported and failed
    file — a bare filename is useless across 36 k files in same-named
    roll folders — and identifies it **once**: the verdict lines that
    follow (`no faces`, `imported: N face(s), M person(s)`, `already in
    database — skipping`, `FAILED: …`) print the verdict only; repeating
    the path under its own progress line is clutter. Diagnostics that
    stand alone (the closing failure list, warnings about files outside
    a scan loop) keep the full path. `-q` still yields exactly header +
    summary (scripts-design §10), so path detail is quieted by `-q` and
    never by anything else.

    **Database handling**: a missing database file (`FACES_DB`, path from
    `.env`) is reported as `database not found: <path>` (+ how to create
    it) and exits 1 *before* connecting — `sqlite3.connect()` would
    otherwise create an empty file, which the schema gate then rejected
    with a bogus "wrong schema version" style message. The gate's
    empty-`schema_version`-table case gets its own message instead of
    `schema vempty schema_version table …`.

    **`--create-db`**: builds the database at the `FACES_DB` path (from
    `.env`) from `database/schema.sql`, creating missing parent
    directories. An existing **usable** database (any schema at all —
    `sqlite_master` non-empty) ⇒ warning on
    stderr, exit 1, nothing written; a **schema-less placeholder** —
    the stray **0-byte** file `sqlite3.connect()` leaves behind, or the
    **WAL-initialised** file the app's failed first load leaves behind —
    counts as absent and is replaced whatever its size.
    Unreadable non-SQLite bytes are kept as well. Combined with
    `--dry-run` ⇒ argparse error (creation is a write). `ROLL_DIR`
    becomes optional with it: omitted ⇒ create and exit 0; given ⇒
    create when needed, then continue with the import.

    **Detection threshold (`--det-threshold`)**: the parser accepts a
    detector-confidence cut-off in `[0,1]` (default `0.51`), refuses
    NaN/inf/out-of-range values in `validate_args`, reports it in the
    startup header next to `--threshold`, and `Detector.detect()`
    discards every insightface result below it before embedding,
    cropping, association or storage. Both fresh import and
    `--reimport` use the same filter; nothing is applied retroactively
    to faces already in the database. The flag maps to the saved
    `det_threshold` setting (§2, §4.48) and is deliberately separate
    from the `--threshold` cosine similarity cut-off.

    **Provider selection**: **CPU is the default** — MIGraphX over
    this machine's amdgpu wedges the GPU (ring timeout → MES unrecoverable
    → every reset fails → the session itself crashes), so the unsafe path
    must be requested: `--gpu` opts in to MIGraphX (keeping the
    existing automatic CPU fallback when the provider fails to initialise
    or probe), while `--cpu` stays accepted as a **deprecated no-op** —
    it *is* the default, so old invocations keep working. The
    startup header reports the selected provider (always printed, even
    under `-q`), so every run's log states which one executed.
    `build_parser()` / `validate_args()` are extracted from `main()` so
    the flag contract is unit-testable without a database or the face
    model.

30. **Review mode flow: accept** ⇒
    one commit level, and only
    Review mode moves context:
    - **Accept** (dialog `Accept`, bottom-bar `Accept`, `A`, global
      `Enter` — keys and the bar **never open a dialog**) —
      direct commit: the DB is written, the screen reorganises,
      **and in Review the context advances**: a partial accept keeps the
      acted-on section's remaining faces as the selection, a fully
      accepted section hands over to the **next pending holder in the
      #447 step list — the tree's display order** (#459) with all of its
      faces as the selection and its section revealed in the grid, and
      when no pending holder remains the selection clears — the hand-over
      walks the step list (the grid's sections follow the tree's display
      order too — #464 — but the step list is the filter-pruned sequence
      ‹ › and the drain advance reach), so the
      selection, the anchor, the reveal and the toolbar index always
      agree. The plan comes from the pre-accept sections
      (`acceptAdvancePlan`), which stay valid afterwards because
      accepting never changes another section's members.
    - **A verdict moves the anchor only by draining it, and only in
      Review** (#459): a verdict that decides the anchored person's last
      pending face advances the focus to the next pending holder in the
      step list (the drain advance below); a verdict that leaves pending
      faces never moves the anchor. Outside Review no verdict ever moves
      it (rule 57). A full image opened **from Review** keeps the review
      path for its selection (the §4.30 section rules) but the split's
      lifecycle is unchanged (§4.15) — a verdict there closes nothing
      and focuses nothing.
    - **Bottom bar**: `✎ · ✓ · ✕ · 🗑 · Revert · clear`
      (§4.61 — icon-only, tooltip-named; **clear** is **Ctrl-U**, §4.22) —
      every action scoped to
      the selection with no confirmation dialog; selection actions
      grey out at N = 0. `✎` opens the shared Edit dialog with scope
      preset to Selection; `🗑` is the permanent discard (§4.58);
      `Revert` restores the provisional link (§4.59).
    - **Key/bar Accept acts on the DISPLAYED scope** — the dialog's
      Accept takes its chosen scope, the bar's Accept and `A`/`Enter`
      take the selection (cursor-as-target when empty, §4.25).
      Global `Enter` accepts **in Review only** (`A` works in
      every view); the advance plan anchors at
      the **last-selected card**, else the hovered card, else the first
      accepted id. The rewrite runs **only on success**: a
      failed accept surfaces its error toast and leaves the selection —
      nothing about the selection or the advance plan changes on
      failure.
    - **The drain advance (#459/#460)**: in Review, whenever the anchored
      person's pending set empties — a verdict on their last pending
      face, the cluster header's 🗑 discarding the group (§4.58), a
      person Remove (§4.13 — the tree context menu, a branch batch or
      the multi-selection) deleting them, or a **rename/assign that
      confirms every face of the person** (§4.1 — every GUI rename
      routes over ALL the person's faces through `assign_person`, so a
      rename-in-place always drains the anchor) — the focus advances to
      the **next pending holder in the #447 step list (the tree's
      display order)**: the anchor lands on them and the toolbar index
      points at them, the centre grid reveals their section (the
      re-anchor idiom, §4.40) and the tree follows (#448). A batch act
      skips every drained or deleted person in one move — the target is
      the first SURVIVING pending holder after the anchor's old step
      position, which also makes the advance robust to seats moving in
      the tree (a reject re-homes the faces onto a `RejectedN` seat, an
      assign re-seats them onto a named person) — #473: the grid
      sequence and the step list are the tree's display order for named
      persons and UnknownN alike, so after a move the next focus is the
      next person in the tree walk, even across branches. A **rename that merges
      onto an existing person** (#460) re-anchors on the **survivor**
      while the survivor still holds pending faces — rule 57's
      unavoidable re-anchor; a drained survivor falls through to the
      walk like any drained anchor. The last pending
      holder drained leaves Review **without an anchor** — the grid
      shows its empty state (*No new faces to review*) and the right
      pane the status Overview (rule 57); moving on is then explicit
      (‹ ›, the tree, a card). A partial act that leaves pending faces
      keeps the anchor — the section stays and nothing moves. The
      advance runs **only in Review**; Person and Rolls keep the strict
      anchor contract (rule 57) untouched. While a full image is open,
      face-card actions do not arm it at all — the anchor follows the
      acted face instead (#539); pane/tree rename-merge still arms.
    - **An open modal owns the keyboard**: while any dialog, menu or
      settings layer is open, every other shortcut is suppressed.
      **One overlay registry instead of hand lists**: every modal
      component registers itself with the `OverlayProvider`
      (`src/overlays.tsx`) while it is mounted — all overlays are
      mounted exactly while they are open, so the mount lifetime is the
      open lifetime, covering App-owned *and* child-owned layers (tree
      menus, GroupDialog, the merge dialogs' row menus, SettingsPopover)
      — and App's both guards (Esc stack, letter/arrow shortcuts) derive
      from the single `useOverlayCount()`. One source of truth: adding a
      modal in the future means using the hook, not remembering state
      lists.
    - Accept confirms the scope's faces, rejected included (#480 D2;
      claiming is an assignment, §4.35). Esc closes layers in
      order: dropdown → menus and dialogs → cancel field
      edit → split. The dispatcher and the Esc stack live in the
      **`useAppKeys` hook** (`src/appKeys.ts`, co-tested):
      App binds it once where every input is in scope; the volatile
      render values ride the one `input` object (the former
      twice-written keyRef literal is gone), and every guard — the
      typing/focus bail, `data-owns-keys` and the overlay-count bail — is preserved exactly. **Every owning modal
      installs its own
      window-level Escape handler**: the field-level
      `onEscape` covers only its input, so a dialog without the listener
      leaves Esc dead once focus leaves the fields — ConfirmDialog,
      FaceMergeDialog, MergeIntoDialog, EditDialog, GroupDialog and
      SettingsPopover all carry it. The typeahead field declares its
      combobox role over the listbox (`role=combobox`, `aria-expanded`,
      `aria-controls`, `aria-activedescendant`) for the same sweep.
     - **Structural keyboard reach**: the three
       mouse-only controls now speak the WAI-ARIA tree/separator
       pattern so keyboard users can reach them:
       - The **person tree** (branch nodes *and* person rows) is a
         `role=tree` of `role=treeitem`s — branches carry
         `aria-expanded`, rows `aria-selected`, and a **roving
         tabindex** keeps exactly one item in the tab sequence.
         `Enter`/`Space` activate (toggle / select), `↑`/`↓` move focus
         among the visible items (DOM order == display order), `→`
         expands a branch, `←` collapses it or climbs to the parent.
       - The **Rolls branch headers** follow the same tree pattern
         (`role=tree` / `role=treeitem` / `aria-expanded` / roving
         tabindex); `Enter`/`Space` toggles *and* selects, `←` on a
         collapsed branch climbs to its parent.
       - The **pane dividers** are `role=separator` (vertical) with a
         keyboard resize: `←`/`→` step the same clamped range the mouse
         drag uses (`aria-valuetext` reports the live width).
       - Each of these marks itself **`data-owns-keys`**, and App's
         global arrow-step / letter guard bails out on a focused
         `data-owns-keys` element — so a focused tree node, roll header
         or divider never double-fires person-stepping behind it.
31. **Render-performance contract** ⇒ Review mode must stay
    interactive at board scale — the 2-10× target (today: 2690 persons
    / 8809 faces / ~2291 review sections / ~3494 cards in the grid;
    the target: tens of thousands of faces in one view, with the grid
    and every commit staying tens-of-ms cheap):
    - **Hover is not app state**: the pointer crossing cards must not
      re-render the tree — a `hoverRef` feeds the cursor-as-target
      shortcuts and the highlight is pure CSS
      (`.face-card:hover`, replacing the `.hovered` class path).
    - **Cards and handlers are stable**: `React.memo(FaceCard)` over
      `useCallback`/`useMemo` grid handlers — handler-identity churn
      would defeat the memo instantly.
    - **`sections` is computed once per input change** (`useMemo` over
      snapshot/view/person/focus inputs), never per render.
    - **A selection change re-renders only the sections it touches**:
      each section is a memo carrying its own selection
      signature (which of its face ids are selected) — a card toggle
      re-renders the one or two
      touched sections, not all ~1200. Measured on the 4116-face DB
      (gui-mock R2): a toggle's interactive cost is tens of ms
      (~16–50 ms), not a full-tree re-render.
    - **Virtualised centre grid** — the grid never mounts the
      full list: it mounts only the sections in and just beyond the
      viewport (a bounded window — estimated heights at first, measured
      heights as the window mounts), keeping the DOM and every commit
      bounded at any DB size. Today's unbounded prefix (the v21.x
      `mountLimit`) grew to the whole list on the first deep reveal —
      2291 sections / ~3494 cards mounted, never shrinking — and every
      commit reconciled it (measured on the real-data snapshot, ~0.9 s
      per commit, ~3 commits per tree click, ~6.5 s per verdict) — it
      is superseded at board scale. The grid module owns the window;
      the reveal paths (re-anchor, accept-&-next, refcrop *Select in
      grid*) mount the window around the target first, then scroll
      into view (grow-then-scroll → window-then-scroll); the sentinel
      goes away — the virtualiser owns the edge. **Reveal hold** — after a reveal has scrolled its
      target into view, the scroll poll does NOT blindly re-derive the
      window: a window slide over a not-yet-mounted section swaps its
      estimated height for its natural one and shifts the mounted
      content under a stationary `scrollTop`, so while the hold is
      active the poll instead keeps the target MOUNTED (re-applying
      the target window if it got unmounted) and IN PLACE, and releases
      after three consecutive aligned polls — or at a hard tick cap, so
      a hold can never outlive the reveal. **Every reveal path arms
      the hold**, in one of two modes: the re-anchor reveal
      holds in *start* mode — the target section stays TOP-ALIGNED (the
      poll re-scrolls to the section's live DOM position whenever the
      window slide or a measurement correction moved it; the
      bottom-clamp case (the last sections cannot top-align) counts as
      aligned); the accept-&-next and refcrop *Select in
      grid* reveals hold in *nearest* mode — the target FACE stays
      visible in the viewport, re-aligned with a nearest scroll when
      the churn moved it out, matching the block they scrolled with.
      **The cap is absolute**: it is checked before every other
      outcome, so a target that exists but never mounts still releases
      at the cap — the safety valve never lapses. **User input wins**:
      a wheel, pointerdown or keydown on the scroll surface
      releases the hold at once and the normal window derivation
      resumes from the user's place — the hold's own realign is
      programmatic and fires none of these, so only a deliberate user
      input cancels it. The hold owns the scroll place only while
      active; after release the normal window derivation resumes from
      the settled place. **Delivery, two
      stages**: (1) the interim bounded-window mount on the unchanged
      v1 session contract (`mountLimit` becomes the window end; a
      restored `scrollTop` mounts the window around its anchor and
      clamps), then (2) full virtualisation (measured heights correct
      the window mapping; the same contract). The person tree is not
      exempt — every commit walks its rows — and follows the same
      pattern (next). Estimated heights must be cheap and
      never wrong by enough to jump the scroll; nothing a section
      holds may be invented or guessed in place of what was mounted.
    - **Virtualised person tree** — the left pane's tree
      had the same unbounded render as the grid did: `renderNode`
      mounted every filter-matching branch node *and* person row (2339
      rows at boot) and every commit re-walked all of them (~0.9 s
      commit contribution). It follows the grid's window contract on the
      same clock, in a **single stage** (full virtualisation — the
      grid's pattern and measurement harness already exist, so the
      interim bounded-window stage is skipped). A PURE flatten pass
      (`treeWindow.ts`) turns the hierarchical tree into the linear
      **visible-row list** the `collapsed` set + filter actually show
      (replacing `renderNode`'s recursion); the pane mirrors `.center`
      — a fixed `.tree-header` (filter + roll controls) over a
      `.tree-scroll` body whose top/bottom spacer gives it the
      estimated total height while only the rows in and just beyond the
      viewport mount, absolutely positioned on the spacer. The
      row-height model is the grid's: a per-kind estimate (branch
      ≈23 px, person ≈28 px — the 22 px avatar makes person rows
      taller) corrected by a measured-height map keyed by row key once
      mounted. **Keyboard nav is model-driven** — the APG roving
      handler (`treeKeys.ts`) walks the flattened visible list, not the
      DOM, so an arrow past the window edge scrolls the target row into
      the mount first, then focuses it (window-then-focus); `↑`/`↓`
      reach any row at any tree size, and the DOM keeps
      `data-tree-key`/`data-person-id` for App's hit-tests. The gui
      suite hit-tests the windowed DOM the same way: placement
      and branch rows carry `data-group-path` (the full `|` path), and
      `.tree-scroll` carries `data-selected-person` — the selection is
      model state, so checks never depend on DOM order or a full mount
      (rows mount via the name filter; rule 31). **Row identity
      is membership-unique** — a multi-group person
      renders one row under EVERY path, so the person row key carries the
      group path (`p:<id>@<groupPath>`): the roving walk anchors on the
      FOCUSED membership (the bare `p:<id>` anchored and focused the first
      placement — ArrowUp from the second membership skipped the row
      directly above), `data-tree-key` is unambiguous in the windowed DOM,
      the React keys and the measured-heights map share the one identity,
      and the roving tabindex can never light two rows of one person at
      once. **The flat DOM keeps the hierarchy explicit** —
      the flatten replaced the nested `renderNode` wrappers, so without
      this assistive technology would see every row at the same level:
      every row carries `aria-level` (depth + 1) and
      `aria-setsize`/`aria-posinset` (its position among the parent's
      VISIBLE children — persons first, then sub-branches; the flatten
      knows the full visible order, so even a windowed AT experience
      knows the collection's size and the row's place in it), and the
      spacer/window wrappers are `role=none` so the treeitems sit
      directly under the tree. **Reveal-on-anchor** (#448) — when the
      anchor (`selectedId`) **changes** from outside the tree (a card
      click, Review ‹ › stepping, a review advance), the anchored person's
      row becomes visible: the collapsed branches hiding it are
      **expanded first** (a collapsed branch is visible in principle —
      `orderedVisiblePersonIdsFromTree` never consults the collapsed set,
      so the step list already counts those persons), then the row is
      windowed and scrolled into view with `block: "nearest"` and **DOM
      focus is NOT taken** (the grid keeps its keyboard state; the roving
      tabindex stays where the user left it). The first paint does not
      reveal — the tree boots at its saved scroll place. A selection
      extension that does not move the anchor never scrolls, and an anchor
      with no visible row (filtered away) is an informed no-op. A
      multi-group person reveals at its **first** visible placement.
      `stepPerson` stays model-driven (it walks
      `orderedVisiblePersonIdsFromTree`, not the DOM); in-tree keyboard
      focus still scrolls into view. **Rule 31 holds**
      — only window rows mount, spacers are estimates, measured heights
      correct the mapping, nothing a row holds is invented or guessed.
    - **Every windowed surface owns its window** — each independently
      scrolling surface derives its window from ITS scroller, never a
      shared one. **The two full-image film rolls are the exception
      (#451)** — the focus pane's roll (§4.19) and the Rolls image-detail
      roll are EACH not windowed: each renders every card of its image in
      one flat horizontal strip (no sections, no spacer, no window), so
      there is no window to own and neither can ever be blanked or sliced
      by the centre's place. **One shared poll clock**: the grid and the tree
      would each run an independent forever 120 ms timeout even while idle or
      hidden; one scheduler serves every surface — a FAST cadence
      (120 ms) for a burst after activity (a scroll, a window change, a
      reveal hold), an IDLE heartbeat (1.5 s) otherwise (the
      programmatic-scroll fallback the native scroll event never
      covered), paused while the document is hidden, and the chain stops
      with the last subscriber. **Viewport observation**: a size
      change (maximise, divider drag, zoom) fires no scroll event — a
      ResizeObserver on each scroll surface re-derives the window at the
      current place, so the viewport never sits over unmounted space.
    - **The window math stays cheap and exact** — three
      corrections to the rule-31 geometry, pinned by the module tests:
      the anchor search (`findSectionAt`/`treeRowAt`) is a binary search
      over the sorted prefix (O(log n) per tick — the linear scan touched
      every section at board scale); the hosts pass their memoised prefix
      into the window functions instead of rebuilding an O(n) array on
      every poll tick; and `windowForTarget`/`treeWindowForTarget` take a
      viewport term — the scroll logic is reused with the target's top as
      the scroll place, so the window covers the viewport + prefetch past
      the target and a window-then-focus reveal never shows blank space
      below it (the parameterless call sites keep the old target±margin
      window). The gap model: the gap lives BETWEEN sections (charging one
      after the last made the spacer a gap too tall — a scrollable empty
      strip at the document bottom) at the gap the surface actually
      renders with — the centre's 1rem (a single 14px constant let long
      grids accumulate drift, the model's tops overestimating the real
      ones); the two full-image film rolls no longer window (#451), so
      the gap model does not apply to them.
    - Snapshot payload thinning stays deferred: 2.06 MB JSON over IPC
      (faces ≈ 298 B/face, images 0.56 MB, persons 0.27 MB), **no
      BLOBs** (crops/thumbnails are lazily fetched per card, §2); the
      thinnable fields (`created_at`, `state`, derived `name` ≈ 200 KB
      total) are not worth a contract churn.
32. **Image & face-crop rotation and flip** (the import half lives in
    `docs/scripts-design.md`) ⇒ display rotation **and flip** are **server
    state**, one column per entity, applied on every load:
    - **`images.rotation`** (0/90/180/270, degrees clockwise, default 0):
      the full-image view (focus mode, §4.19) rotates the annotated
      image (overlay included — the whole annotated block rotates, so
      the rectangles stay aligned; no coordinate math for display).
      Controls: **⟲/⟳ buttons** on the focus mode's pinned header row
      and **context-menu entries** on the image (“Rotate 90°
      counter-clockwise / clockwise”) — these complete the image's WhoT
      context menu (§3: system viewer, roll path, rotate; not the
      webview default menu). Persisted by `rotate_image(image_id,
      ±90)`; the snapshot carries the angle and the renderer applies
      `transform: rotate(⟨angle⟩deg)` from it — rotate once, it sticks.
      **A rotation of the IMAGE cascades the same delta to every crop
      on it** (one transaction): each crop's orientation
      *relative to the image* is preserved (the crop pixels are fixed
      at creation, so the two display angles move together).
    - **`faces.rotation`** — display rotation of the **face crop**
      (0/90/180/270, default 0), **independent
      of the image rotation** in the converse direction only (crop
      pixels are fixed at creation; both rotations are pure
      display state — image 90° CW + crop 90° CCW is legal — and
      `rotate_face` stays the per-crop correction, never touching
      `images.rotation`; the IMAGE→crop cascade above runs one way).
      Same control pattern on the card: ⟲/⟳ buttons on the card
      action row + context-menu entries, persisted by
      `rotate_face(face_id, ±90)`.
    - **`images.inversion`** (none/lr/tb/both, default none): the display
      **flip** — `lr` mirrors left-right, `tb` mirrors top-bottom, `both`
      mirrors both. The **flip twin** of the rotation controls: **↔/↕
      buttons** on the focus mode's pinned header row, **context-menu
      entries** on the image (“Flip left-right / top-bottom”), and the same
      pair on the **Rolls thumbnail-grid menu** (batched over the selection
      scope, like the rotate entries). Persisted by `flip_image(image_id,
      axis)` / `flip_images(ids, axis)` where `axis ∈ {lr, tb}` **toggles
      that bit** (XOR) — toggling L-R then B-T yields `both`, so there is no
      separate `both` action. The renderer applies `transform: scale(±1,
      ±1)` from it — a flip never swaps the layout box, so it is pure CSS,
      no pixel computation — rotation first then flip (one order shared by
      the CSS thumbnails, the canvas full-image pixels and the rule-51
      export canvas). **A flip of the IMAGE cascades the
      same bit to every crop on it** (one transaction), so the crops render
      the flip.
    - **`faces.inversion`** — the **face crop's** flip, the cascade target
      of the image flip above. An **independent per-crop flip** (`flip_face`,
      the twin of `rotate_face`) is **deferred** — only applicable to crops
      for reflections, not now, maybe later — so the face-card menu keeps
      only the crop rotation; `faces.inversion` stays the foundation a
      later `flip_face` would adjust independently.
    - **Import interlock**: a legacy file's harvested EXIF
      rotation angle lands in `images.rotation` at import time, so a
      90°-rotated photo displays upright with zero user interaction;
      the GUI controls are the manual override. Schema/DDL details in
      `docs/schema-design.md`.
    - **Preview-cache invariant** (`src/hooks.ts`, #487/#492): the
      rotated-preview cache is keyed by `(image id, rotation)` and is
      only ever written from a base that belongs to that id. A base
      URL is therefore tagged with the id it was loaded for, and a
      stale base is dropped **synchronously** (render-phase) when the
      id changes — never in an effect, where a fast canvas encode
      could complete and cache the previous image's pixels under the
      new id's key before the superseding cleanup ran. The bar and
      the face rectangles always come from the snapshot row; only the
      pixels come from this cache, so a poisoned entry shows the
      wrong photo under the right name — the signature of #492.
33. **Dialog action rows above typeahead fields** ⇒ a typeahead's
    suggestion list opens **downward** from its input and covers whatever
    sits below it — so in dialogs containing a typeahead (the §4.24 Edit
    dialog, the §4.16 group dialog), the **action row goes to the top** of
    the dialog (under the title/body, above the fields), where suggestions
    can never obscure it. Buttons keep their order and behaviour.
34. **Face drag & drop** ⇒ the centre-pane face cards are
    drag sources with **two drop zones** — the person tree (merge) and the
    centre pane itself (description copy):
    - **Drag source (both features)**: dragging a card that is part of the
      current multi-selection drags the **whole selection**; dragging an
      unselected card drags just that card (the §4.16 person-drag rule,
      mirrored). The payload is App-level state — the drag starts in the
      centre pane and may land in the left pane — and `dragend` (drop
      outside, Esc, cancel) clears it with every highlight.
    - **Drop on a person row — merge into the person**: every
      person row is a valid target during a face drag (group branches and
      the status branches are not); the row shows the
      existing `merge-target` highlight. The drop is **confirmed like every
      merge path** (§4.28 — an accidental drop must not silently destroy):
      a face-level dialog spells `M face(s) → <target>`, lists the movers
      by owner (`N from X`) and notes that the drop **claims** any
      rejected movers (un-rejects + moves, §4.35) while source persons
      losing their last
      face are deleted (§4.1). The target is the dropped person — fixed,
      the drop already chose it; dropping onto an `UnknownN` row is
      refused. Faces already on the target are excluded; if nothing
      remains the drop is a no-op info toast. Execution is one
      `assign_person` (the same call the person-merge uses) and the
      centre pane opens the merged target.
    - **Drop on a face card — copy its description**: during a face
      drag, every centre-pane card **with a non-empty description** is a
      valid target (highlighted `desc-target`); dropping copies that card's
      description onto the **whole dragged payload** (the target card
      included — re-applying its own description is a no-op). The copy
      source is what the card **shows** — the committed value (there is
      no staged overlay). A card with an **empty
      description is not a target** (no-drop cursor, drop ignored): a drag
      onto it must never clear the payload's descriptions — text is never
      dropped silently. Execution is the existing per-face description
      setter, batched over the payload inside one `mutate`;
      `link_status` is untouched — a description write
      is a text edit, like every other description path in the app, and
      needs no confirmation.
    - No other drop targets (no branch, no image area, no section header)
      and no other drag sources (card drags only — section headers are not
      draggable).
    - **WebKit drag contracts**:
      1. **The face crop (and the tree avatar) are `draggable={false}`**.
         Without this, pressing on the image — most of a card's area —
         starts a **native image drag** (a `text/uri-list` URL drag with
         copy-only semantics) instead of the card's element drag; WebKit
         never delivers that drag back into the app as a droppable payload,
         so targets never highlight and drops never land. The card div /
         person row is the only drag source.
      2. **A plain mouse-down on an unselected card selects it first**
         (`selectOne`), so a press-drag started immediately carries exactly
         that card; the payload rule above then applies uniformly
         (selection-bearing card → whole selection, unselected card → the
         card just selected). Modifier presses (ctrl/shift) keep the
         existing click semantics.
      3. **Drop acceptance in the tree is ref-driven, not state-driven**
         (`faceDragRef`): a drag must never depend on a React re-render
         having landed mid-drag — the working person-drag path has always
         read its local `dragRef` at event time, and the face path now
         mirrors it. The `faceDragIds` prop remains for highlight/clear
         bookkeeping only.

35. **Status groups & the `RejectedN` cluster persons** ⇒ groups stay
    a plain organisational attribute — a dumb `person_groups.path` whose
    sole job is shaping the tree (§4.16). The review states carry
    *meaningful default values* **without making group stateful**:
    - **Status seats**: `New`, `Accepted`, `Rejected` are ordinary group
      paths, but **system-written only** — no typed path, dialog, merge or
      drop may produce them (§4.16 reserved segments: `Ungrouped`, the
      three seats, `Unknown`, and `Deleted`). The **`Deleted`** branch is
      not a group path at all: it is derived from `persons.state='deleted'`
      (§4.60), and its name is reserved (§4.16) so no person_group row can
      ever spell it. All four are
      system furniture (no branch menu, no drops, no rename) while the
      persons inside the first three are ordinary rows; a deleted
      person's row is read-only in the tree apart from the planned
      Undelete/Remove menu. Every person is grouped, so the
      tree is real branches plus the three seats and the derived
      `Deleted` branch — the renderer keeps the
      bucket names only as a **lazily-created, fail-visible fallback**
      (only an invariant breach could populate one, so a healthy tree
      never shows them and no writer can produce one).
    - **Display rule**: the seats are **never displayed as
      actual groups** — outside the left pane (where they organize the
      tree list as system branches) no surface shows them. The person
      group lists (§4.38 — details pane and Edit dialog) list **real
      memberships only**: a seated person's list is simply empty, and
      filing replaces the seat on commit (above — there is no staged
      preview). The group-path suggestions (§4.21) never
      offer a seat, the Edit dialog's group prefill (§4.24) never
      prefills one, and every other group display (face-card label,
      name-suggestion and merge hints/tooltips) shows the real groups
      only. A seated person therefore reads as *ungrouped* everywhere
      except where the tree/sections place them by status.
    - **Deleted persons leave the seat system**: `persons.state='deleted'`
      short-circuits the tree (`Deleted` branch, §4.60) and every working
      query (the snapshot hides their faces). Their `person_groups` rows
      stay untouched for an undelete; the seat derivation is not run for
      them while deleted.
    - **The group invariant**: every person has **≥ 1 group row** — the
      “no group” state does not exist. Everything that would leave a
      person groupless **seats** them instead: an empty assign or
      *Move to group…* input, `delete_group`, a `rename_group` to `""`.
      The empty input resolves to the person's status seat — `Accepted`
      or `Rejected` as the case may be (§4.1) — derived from the faces
      the operation leaves behind (seat derivation below). The invariant
      is **writer-owned**: both writers always write a seat and never
      delete a person's last row without replacing it (no stored trigger,
      by schema-design's no-trigger rule); `scripts/fix_status_groups.py`
      asserts it, the DDL documents it, and `schema_version` is `1.7` —
      a database predating the status seats is refused at the gate until
      `scripts/fix_status_groups.py` has upgraded it.
    - **Seat derivation** (re-evaluated for every seat-holder after each
      mutation of their faces): ≥ 1 `provisional` face ⇒ `New`; else ≥ 1
      `rejected` face ⇒ `Rejected`; else ⇒ `Accepted` (all faces
      confirmed — or none left). The rejected case is new (#480, D1): a
      `RejectedN` bin person's seat is **no longer fixed** — it derives
      like every other person, so an accepted bin person lands on
      `Accepted` and the `Rejected` branch holds only persons with
      rejected links. Transitions **only ever rewrite seats** — a
      user-given group is never touched.
      **Filing replaces the seat**: gaining any real group (assign with a
      path, *Move to group…*, *Add group…*, D&D) drops the seat, and
      losing the last real group re-derives it — a person renders under
      exactly their real groups *or* their one seat, never both. A mixed
      `UnknownN` (some confirmed, some provisional) therefore **stays
      `New`** until its last provisional face is decided, then flips to
      `Accepted`.
    - **Import**: every `UnknownN` the importer creates is seeded with
      `New`, and existing
      seat-holders that receive new provisional faces re-seat to `New`;
      the harvest importer seats its groupless persons by the same rule.
    - **Reject re-homes the face into a cluster** (§4.2): every path
      that writes `link_status='rejected'` — the Reject actions and
      `remove_persons` — moves the face onto its **`RejectedN` cluster
      person** in the same transaction (`seq`/`name` re-derived per
      §4.7, origin person recomputed), so **every non-discarded
      rejected face in the
      database lives on a `RejectedN`**, ordinary persons hold only
      `provisional`/`confirmed` faces, and no writer ever produces an
      unowned face (`faces.person_id` stays nullable in the DDL but is
      never `NULL` for a non-discarded face; a discarded face whose
      bin the §4.27 sweep reclaims loses its owner pointer instead).
    - **The `RejectedN` cluster persons**: one per similarity
      cluster of rejected faces — the insightface association that
      created the face's original cluster is preserved in the reject
      bin. **Cluster resolution at reject time** (no schema change):
      the face's `face_embeddings` vector is **single-linkage
      greedy-matched** (cosine ≥ `cluster_threshold`, whotrc, default
      0.4 — the importer's and the §4.9 grouping's same parameter)
      against the faces of the existing `RejectedN` persons, and faces
      rejected in the same batch cluster among themselves by the same
      rule; a face matching nothing — including one **with no
      embedding** (legacy) — starts a fresh `RejectedN`. Each
      person: state `created`, seat **derived by state** like every
      other person (#480 D1 — provisional ⇒ `New`, rejected ⇒ `Rejected`,
      else `Accepted`; no longer a fixed `Rejected` seat); listed in the
      tree under the tree filter's `All` and `Rejected`, and only while
      it holds faces (§4.10). The **names are reserved**
      in `validate_person_name` as the family `^Rejected\d+$`
      (the `Unknown*` analogue; the exact name `Rejected` stays
      reserved) and are numbered collision-free over the existing
      names, so a swept `RejectedN` number is never reused while its
      row exists and gaps are harmless. A `RejectedN` is
      **ordinary-editable like an `UnknownN`** (#480): its **Name** is
      rename-in-place via the assign route (giving a real name — the
      bin → assign-back route), its **Groups** and **Note** are
      editable, and its faces are **acceptable** (✓, rule 3) — but a
      rename may **not write into the family** (`^Rejected\d+$` stays
      reserved; rename *out* is allowed). It is still **not a merge
      target** (§4.28); *Remove* soft-deletes it like any other person
      (§4.13/§4.60 — faces stay linked and hidden, and reject
      clustering never homes a face onto a soft-deleted bin). While its faces are
      rejected they are excluded from primary/refcrop eligibility
      (§4.5/§4.6); once accepted they behave like any person's faces. A `RejectedN` emptied by **claims** is **swept**
      (§4.27 extends the stale-shell sweep to the family) — the faces
      came back, so the bin goes.
    - **Exits from `rejected` (#480)**: an assignment that includes
      rejected faces un-rejects them (`link_status='confirmed'`) and
      moves them to its target (the claim route); **plain Accept (✓)
      confirms a bin face** as belonging to its `RejectedN` person —
      “these faces are this unknown-to-me person” (rule 3, #480 D2), so
      the bin person re-seats by state (a fully-confirmed bin lands on
      `Accepted`); and **Revert** (§4.59) returns the face to its
      provisional person. The old “plain Accept never un-rejects /
      Accept is inert on a rejected-only scope” rule is retired. Every
      exit is still a deliberate act on a visible, selectable face.
    - **Data fixes**: `scripts/fix_status_groups.py` upgrades a v1.6
      database **in place** (backup first; verified; refuses anything
      but `1.6`): creates the reject home, moves every rejected face —
      owned and unowned — onto it, rewrites the `Unknown` rows to derived
      seats, seats any groupless person,
      recomputes the primaries/refcrops touched by the moves, asserts the
      invariant, and bumps `schema_version` to `1.7`. A fresh database
      built from `database/schema.sql` needs none of this. **Legacy
      split**: a one-shot, idempotent fix retires the single
      system person `Rejected` — its faces are split into `RejectedN`
      clusters by the same reject-time resolution (faces with no
      embedding each take a singleton cluster), then the person row is
      deleted; a database without it (fresh builds, dev drop-and-
      recreate) skips it.

36. **Rolls import pane** ⇒ importing a fresh roll must not
   require the terminal: the Rolls path filter (§3) doubles as the
   import entry point, and every branch of the path tree can be
   sent to the pane directly.
   - **Branch re-import routes**: the pane is unreachable
     through the trigger for a path that already matches snapshot
     images (below) — yet the `--reimport` flow needs exactly such
     rolls. Two routes therefore act on any **tree branch** (every
     branch holds ≥ 1 imported image by construction — the tree is
     built from the snapshot, so the routes always make sense):
     the header's **⇩ icon** and the branch context menu's
     **Re-import…** entry both open the import pane on that branch's
     path with **Re-import pre-checked** (the toggle stays editable —
     the §4.36 visibility/gating rules apply unchanged; an import of a
     mixed roll can un-tick it). The menu also carries the branch's
     **Include sub-branch images** check entry (the header recursive
     toggle's §4.39 mirror — same state, same wording).
   - **Branch open routes**: the same context menu
     carries two more entries, both acting on the branch itself and
     **unconditionally enabled** — a visible branch may hold no direct
     listing image (a sub-branch-only branch), but the actions target
     the branch, not its images:
     *Open roll* **selects the branch** (its grid lands in the right
     pane, §4.39 — the same end state as the header click) and adds it
     to the **open-set when closed** (an ancestors-visible branch has
     open ancestors by construction; a menu entry named *Open* never
     collapses an open branch the way the header's toggle can), and
     *Open roll path* opens the **branch's own directory** (its
     absolute path) in the system file manager — the new `open_dir`
     Rust command hands the path to the opener plugin through the
     `directory_viewer` setting, the same rejection behaviour
     as `open_roll`: a stale (moved/deleted) branch path reaches
     the error toast naming the path. Menu order: *Open roll*, *Open
     roll path*, *Re-import…*, *Include sub-branch images*.
     The committed-path trigger below is unchanged for fresh rolls.
   - **Trigger**: committing a path (typed + Enter, or the native folder
     picker) that matches no snapshot image **and** that
     `scan_import_dir(path)` confirms to be a real directory holding
     ≥ 1 image file **at any depth** (`IMAGE_SUFFIXES` of
     `import_roll.py`, walked **recursively** — real rolls are organised
     in sub-folders, so a one-level probe misreads them as empty; no fs
     walk happens for a path that already matches snapshot images).
     A path that is not such a directory keeps the dim refusal hint
     (`no images under …`) and the current root.
     The path is deliberately NOT confined to the project root: rolls live wherever the user keeps them, and the probe's
     root is the same directory `start_import` hands to
     `import_roll.py` moments later — the probe is strictly weaker
     than that primitive (read-only, depth 32, hidden dirs skipped,
     early-exit on the first hit), so confining it would add no
     protection. `open_dir` (Open roll path) is the same class: it
     hands the branch's own directory to the file manager — a
     designed user action, and its worst case is a file-manager
     window.
   - **The import pane** replaces the **right pane** (DetailPane's slot)
     while open; it is rolls-scoped UI state (session-only, like the
     Rolls root), closed by its own × button (DetailPane returns), and
     survives
     tab switches. It is a **pane, not a modal** — the tree, the rolls
     browser and the rule bar stay interactive; only one import pane can
     be open at a time.
   - **Branch click hides the pane**: clicking a branch
     header in the directory tree — the header click (toggle + select),
     its keyboard equivalent (Enter/Space), or the branch menu's
     *Open roll* entry — selects the branch **and hides the import pane**:
     the thumbnails view for the selected branch opens in the right
     pane. Hiding is **not** the × close: the pane stays mounted and keeps
     its poll chain alive (a clean exit still refreshes the snapshot),
     and a reopen facility — a small **View the import dialog again** chip
     at the top of the thumbnails view — reveals it again on the same
     directory, with its own state (captured log, scroll position,
     options) intact. The chip shows only while the pane is hidden in
     Rolls browsing, and never alongside an open image detail. Closing
     the pane never kills a running import (independent child process).
     *×* keeps its explicit semantics: the pane unmounts, the poll chain
     stops and the facility disappears.
     Only **one import at a time** (below): while one is running, the
     pane's *Start* stays refused with an error line — branching into
     Rolls never merges two runs.
   - **Options**: toggles for the `import_roll.py` CLI flags that make
     sense per roll — `--dry-run`, `--all`,
     `--reimport` (below), `--gpu` (CPU is the default,
     §4.29), `--recursive` (**on by default** — the probe that
     opened the pane already found images below the top level, so a
     default-off import would silently skip the very sub-folders that
     triggered it), `--threshold <f>` (default `0.40`, the
     script's `THRESHOLD_DEFAULT`, the identity/match cosine cut-off)
     and `--det-threshold <f>` (default `0.51`, the detector-confidence
     gate of §4.12 — **shown next to it** with a tooltip naming the two
     separately; the configured `det_threshold` setting wins over the
     pane default at start, as with `refcrop_n`); the **roll
     directory** and the resolved **database path** are shown read-only
     (the pane is opened with the directory pre-filled; re-picking goes
     through the path filter again). `--create-db` + `--dry-run` is
     refused up front (the script's `validate_args` — creation is a
     write).
   - **Re-import toggle (--reimport)**: the Options
     block gains a **Re-import** toggle (`--reimport`), **default
     off** — a committed-path trigger means "fresh roll", so the
     ordinary path must stay the ordinary path. The toggle is **always
     available** (the pane already shows which images are new via the
     snapshot match) and carries a hint that it re-detects and
     re-links the roll's already-imported images per §4.47 (accepted
     faces stay as-is; provisional/rejected faces are re-matched; each
     run records a new import). It is **hidden while no usable
     database exists** — the same probe answer the `--create-db`
     visibility uses (`get_import_info`'s
     `{ dbPath, dbExists }`), because a re-import against a
     freshly-created database has nothing to rework by definition; the
     backend refuses the combination up front as well
     (backend-design §7). The script-side IoU rework parameters stay
     script-side: `--min-overlap` is **not** a GUI control in this
     pass (the script's default 0.50 applies). `--reimport` +
     `--dry-run` is legal and stays (compute everything, write
     nothing).
   - **Option gating**: the pane offers only options that can
     apply — `--create-db` is **hidden while a usable database exists**
     (the script refuses an existing non-empty DB, so the checkbox
     could only fail; `get_import_info` now answers the probe with
     `{ dbPath, dbExists }`, where *usable* means the **schema is
     present**, not merely that a file exists: a failed first load can
     have created an empty file), and it is offered **pre-checked in
     the first-run flow**. The other flags apply to every in-app
     run and stay.
   - **First run — no database**: when the initial snapshot load
     fails and **no usable database exists** (the same schema probe),
     the app does not dead-end on the raw error: a dialog states it
     (*No database yet* — the configured path, built from
     `database/schema.sql`) with **Retry** (the DB may have appeared
     externally) and **Open import pane**. Opening picks a roll
     directory with the **native folder picker** and shows the import
     pane **standalone** — centred on the first-run screen, `--create-db`
     pre-checked (so `--dry-run` is refused by the existing combo rule)
     — so building the DB and importing the first roll happens in **one
     flow**; a clean exit (0) loads the snapshot and the normal app
     appears (× returns to the dialog, a failed retry falls back to the
     FatalError screen). Any other load failure keeps FatalError as
     today.
   - **Independent process**: *Start* asks the backend to spawn
     `python3 scripts/import_roll.py <roll_dir> [flags]` as a **separate
     child process** (`start_import`; the interpreter is overridable via
     `WHOT_IMPORT_PYTHON`) with the project root as cwd — the GUI process
     never blocks and never imports in-process (model load, GPU hangs
     §4.29 — a wedged import cannot wedge the GUI). One import at a time:
     *Start* is refused with an error line while one is running.
     *Stop* kills the child (`stop_import`).
   - **stdout monitoring viewport**: the pane polls
     `get_import_status(since)` and appends the child's combined
     stdout/stderr lines to a scrollable, selectable (`user-select:
     text`, §4.26 error rule) viewport that **auto-follows the tail**
     unless the user scrolled up (scroll-lock on manual scroll-up,
     re-engaged at the bottom). The pane shows the process state
     (`running` / `exit n` / `killed`) and the elapsed time while running.
     The child's log is capped (the newest `MAX_LINES` lines, oldest
     dropped); when a poll reports `dropped` past the pane's cursor — the
     pane fell behind the window, so some lines were lost to the cap —
     the pane inserts one visible gap line (`… N earlier line(s)
     dropped …`) before the newly appended lines, never silently
     skipping, and keeps the viewport rendering only the tail so the
     pane stays cheap on huge imports. The cursor is absolute
     (backend-design §7), so the poll chain never goes stale, the
     running → exit flip is always observed, and a clean exit still
     triggers the snapshot refresh.
   - **After the run**: a successful exit (code 0) triggers a snapshot
     refresh — the new faces appear in the rolls tree by the normal
     external-change rule; a non-zero exit or a kill leaves the captured
     output on screen for diagnosis (the error text rule §4.26 applies).
     The poll chain **survives App re-renders**: the
     `onImported` callback App hands the pane is stable (memoized), so
     any re-render while the pane is open cannot restart the poll and
     lose the `running → exit 0` observation. Closing the pane does not
     kill a running import (it is an
     independent process); Start/Stop stay reachable by reopening the
     pane on the same directory.

37. **The right pane and the full image** ⇒ the strict anchor
   contract (rule 57) governs every full-image interaction; the
   full-image surfaces add exactly two anchoring acts and one explicit
   non-act:
   - **On entry — a face context anchors**: opening the **focus split**
     (card double-click or *Open full image* on a face) re-anchors the
     right pane on **the person owning that face** — opening a face's
     image is a deliberate act on that face, so it counts as selecting
     it (rule 57). Opening the **Rolls image detail** from a face
     context anchors the same way. An entry **without** face context
     (the thumbnail double-click, the path-filter file entry, the
     *Open image* menu, a faceless open) **keeps the current pane** —
     an image the user did not open *through a face* never re-anchors
     the pane.
   - **On rectangle/crop click**: clicking a rect in either
     full-image surface — or a face card in the focus split's film
     roll below the image — switches the right pane to
     **the clicked face's person**, *in addition to* the §4.11
     selection toggle. The view never changes:
     the split/rolls detail stays open, no tab switch, no person-view
     navigation (a plain `setPersonId` — deliberately NOT the §4.15
     tree-row select, which yanks the centre pane), and the selection is
     untouched beyond the toggle itself.
   - **On close — the anchor returns (#564)**: an explicit close of
     the focus split (the *← person* return button or its `Esc` twin)
     hands the right pane back to **the person in focus when the image
     was opened** — the anchor at open time, after the open act's own
     anchoring above. The drift while the image is open (rectangle/crop
     clicks, the pane's edits) is temporary context work; the explicit
     close undoes it. The **automatic ends** (§4.15 — a tree select, an
     explicit navigation, a selection moving to another image) are
     navigation acts and keep their anchor behaviour — no return.
     **Staleness**: a recorded person merged or deleted away during the
     session is never restored (the anchor stays where it is — never a
     dangling person). The **image-roll step** (#486) does not re-open:
     the open-time anchor is the one recorded at the original open. The
     anchor move is guarded like any pane re-anchor (#485 — a pending
     pane delta prompts through the pane-leave dialog).
   - **Guards**: `face.person_id` may be `NULL` (the column stays
     nullable; no row writes it) —
     then the anchor is left as it was (never cleared, never `setPersonId(null)`).
     The **import pane (§4.36) keeps precedence**: while it occupies the
     right pane, neither entry nor rect-click anchoring steals the slot
     (the anchor may update underneath — the pane swaps back to the
     DetailPane on the import pane's close). The followed person's
     DetailPane edits (rename/group/note/refcrops) keep working — it is
     still `displayPerson`.

38. **The person pane's group list** and the **Update person
   button** ⇒ the right pane must show and edit *all* of a
   person's group memberships, not just the first:
   - **List**: the pane's single Group field is replaced by a list of
     every membership (`person_groups` rows — persons can belong to
     several groups; the tree already renders them under each branch,
     §4.16). Each row shows the path and an **×** button that removes
     that membership; removing the last real membership re-seats the
     person by state (§4.35 — the backend's `ensure_seat`).
   - **Status seats are not rows**: the list shows real
     memberships only — the person's status seat (`New`/`Accepted`/
     `Rejected`, §4.35) is never rendered as a group row. A person
     whose only membership is their seat shows an **empty list** (a
     dimmed hint; `Groups (0)`). Staging a real group onto such a
     person shows **only the new group** in the preview (filing
     replaces the seat, §4.35 — the preview matches the committed
     result, and the person re-lists under the new branch), and
     removing the last real membership leaves the list empty again
     (the backend re-seats the person, §4.35).
   - **Add group**: a path input below the list (path typeahead, §4.18
     options — never a status seat, §4.35) appends a **new**
     membership — every current group is kept and the status seat
     drops when a real group is filed (the §4.35 rules). Reserved
     segments are refused
     client-side before staging, exactly as the backend refuses them.
   - **Editable rows**: clicking a row's path edits it inline (path
     typeahead); a committed change re-homes **that one** membership
     (from = old path, to = new path — the §4.16 D&D semantics),
     staging the same way × and add do.
   - **Staged commit**: × / add / inline-edit edits are held locally
     (the list shows the staged result); **Enter in the add input or
     the Update person button commits them** — the name field first
     (the rename-merge helper, §4.1 — which may re-anchor the pane on
     the merge target; in Review a rename that drains the anchor
     advances the focus instead — §4.30, #460), then the membership
     ops applied **in order
     against the surviving person** (`move_persons_between_groups`,
     §4.16 — one call per op: `from=''` add, `to=''` remove, both
     non-empty re-home). A failed name commit aborts the ops.
   - **Draft-only until apply (#461)**: the Name and Note fields no
     longer commit on blur — focus may leave a field freely and the
     typed draft survives, so the user edits the pane's fields in any
     order (name, group, note — any sequence). **Apply** is one
     explicit action everywhere — **Enter in any pane field** (Name,
     Note, the add row, a row's inline edit) **or the Update person
     button** (the app's Enter-commits idiom — §4.48 documents
     `Enter` committing fields): the pending name first, then the
     pending note, then the staged group ops, in that order, against
     the surviving person — the same ordered commit the Update person
     button performs, and an informed no-op when nothing is pending.
     In the Note textarea a plain **Enter applies**; **Shift+Enter
     inserts a newline**. A row's inline-edit Enter stages the re-home
     AND applies the whole staged set (the dialog's add-row and
     row-edit Enter stage only — its Accept commits, §4.24); an Enter
     that stages nothing (empty or duplicate add, unchanged re-home)
     is an informed no-op. Staging and drafts are pane-local UI state:
     re-anchoring the pane (any §4.37 path, tree select) discards them.
     The tree's inline rename (§3) keeps its Enter/blur-commit idiom —
     a single-field edit with nothing staged beside it, deliberately
     not the pane's model.
   - **Update person**: a button directly above *Remove person*,
     styled like it — the person pane's action buttons all render
     **icon + text** (*Update person* `✓`, *Remove person*
     `🗑`, *Merge similar* `⧉`, matching the app's glyph
     vocabulary) — it performs the same action as the commit above
     and as Enter in any pane field (pending name first, then the
     pending note, then the staged group ops; with nothing staged and
     no pending name/note it is an informed no-op, never an error).
     A `RejectedN` cluster person sees the list **read-only**
     (no ×, no add, no inline edit — §4.35) and no Update button.
   - **The Edit dialog fronts the same list**: whenever the
     dialog's **Name field holds a known person's name** (typed or
     prefilled), the single Group field is replaced by that person's
     group LIST — the identical rows (× removal, inline re-home, add
     row — one shared `GroupListEditor`, so the pane and the dialog
     can never drift; no status-seat row, §4.35). The dialog's
     add-row **Enter stages just that add** (‘add new group’ — the
     pane's add-row Enter commits the staged set, above); the
     list edits stay **local in the dialog** (they preview in the list
     itself — an informed note says they commit with Accept); **Accept**
     commits them **after the name lands** — the membership ops replay
     in order against the **surviving person** (the merge target when
     the name was taken; re-derived from the fresh snapshot, so an
     in-place rename hits the renamed person). With an empty or new
     (unknown) name the dialog keeps its single Group field. Scope
     switches discard the staged ops (they are per-scope, like every
     other dialog field).

39. **Modes and the Rolls branch thumbnails** ⇒ the top-bar
   selector is the **mode switch** (§3): each mode owns its centre
   panel and its right pane's default content. Rolls mode changes:
   - **Branch selection**: clicking a path node in the centre
     hierarchy both toggles the branch's expansion **and** selects it. The selection is session state like the Rolls root —
     it survives mode switches, defaults to the **root itself**, and is
     re-validated when the root changes (a selection outside the new
     root falls back to the root).
   - **The right pane shows the selected branch's images — direct
     children by default**, ordered by filename — **every image of the
     path lists** (no filter prunes the Rolls pane, §4.10;
     branch counters stay raw, §4.16). The branch
     header carries a **recursive toggle**: per-branch
     **session state** (like the branch open-set), ticked via the
     header icon or the context menu's *Include sub-branch images*
     entry — while ticked the branch's grid lists **every descendant
     image** (paths under the branch, not just *at* it), and the grid
     head notes `incl. sub-branches`. A branch
     with no direct listing image shows a dim hint: `no images directly
     at this path — open a sub-branch` when it has sub-branches, else
     `nothing to show` (with the toggle on, the grid shows the
     descendants instead).
   - **The centre renders no thumbnails**: the hierarchy (headers with
     expand arrows + the per-branch icon row) is the
     centre's whole content; the Rolls path filter and
     the import entry (§4.36) apply as in §3.
   - **Branch header icon row**: the header's counts text
     is gone — its `{img} img · {new} new · {✓} ✓ · {✕} ✕` rollup moves
     into the roll-path tooltip (`path — N img · N new · N ✓ · N ✕`),
     and the space carries two icon buttons (neither triggers the
     header's toggle+select click): **⇩** opens the import pane on the
     branch with Re-import pre-checked (§4.36), and the **recursive
     toggle** (☐ unticked / ☑ ticked) carries the per-branch
     sub-branch-images state above.
   - **Thumbnail interactions** (right pane):
     - plain click **replaces** the image selection with that image;
       ctrl/⌘-click toggles; shift-click ranges over the branch's
       display order from the anchor (the §4.23 accelerator pattern,
       over images). The face selection is untouched; ids outside the
       current branch's list are dropped on render.
     - double-click opens the **image detail** (centre swaps to the
       annotated overlay + the image's flat horizontal face-card strip
       (#451 — the same film roll as the focus pane), *← rolls* returns
       to the hierarchy with the branch selection intact) — a
       view-context change (immediate).
     - **while an image is open the right pane shows the person
       detail** again (the §4.37 anchoring — the editing pane for the
       face work); the thumbnails hold the pane only while the user
       browses the hierarchy.
     - the context menu opens on a thumb; if the thumb is part
       of the selection the scope is the whole selection, otherwise
       just that thumb (the §4.14 scope rule). It carries `Open image`
       (the invoked thumb — greyed out for a multi-scope, §4.14),
       `Rotate 90° CW` / `Rotate 90° CCW`, `Open in system viewer` and
       `Open roll path` (all:
       applied to **each image of the scope**, one command per image in
       order — rotations batch into one refresh; roll path skips the
       never-imported images, opens each image's own directory (the
       recursive-import subdirectory when the roll walked into it) and
       counts the opened ones in its `(N)` suffix, greyed out when none
       have a roll), plus the existing
       faces-of-this-image entries (invoked thumb).
   - **Selection lifecycle**: the image selection clears when the
     branch selection changes (a different thumb set); it survives
     mode switches with the branch selection.
   - **Deferred** (later expansions): *remove the images from
     Whot* — deferred until its face/person semantics has
     backend-design and schema-design sections — and further bulk
     actions over the selection.
   - **Rolls layout while browsing**: while the centre
     shows the **hierarchy** (no image open, no focus split) the centre
     takes an **explicit width that starts at the left pane's width** —
     most of the window goes to the right pane, whose thumbnails flex
     to fill it. The centre|right divider then drags the **centre**
     between **10% and 70% of the window** (and never past
     `window − left − 200px`, keeping the right pane a usable floor);
     double-click restores the default (centre follows the left pane
     again). The choice is session state and survives mode switches.
     **Opening an image or the focus split restores the normal
     layout** — the centre flexes again and the right pane returns to
     its fixed 200–560px drag (the detail views need the width, and
     the right pane is the person detail again).
   - **Precedence**: the import pane (§4.36) keeps the right pane while
     open; it is hidden — not destroyed — by a branch click (the branch
     selection updates underneath, the reopen facility keeps a view
     back). The person
     detail keeps its Review/Person-mode home (§4.38).

40. **Review mode: sticky mode, kept scroll place** ⇒ the status
   filter prunes the tree's list and the grid's cards (§4.10/#471) and
   Review is the provisional set by its own definition (§4.30) — under
   `Accepted`/`Rejected` the Review grid is empty and its ‹ › step list
   is pruned to the same emptiness:
   - **The mode selector is the only mode surface**: no lock indicator,
     no pinning, no disabled control — `mode === "review"` drives the
     centre panel and nothing else.
   - **Exit is a mode switch**: the user selects **Rolls** or
     **Person** — the ordinary immediate switch; nothing else
     fires on exit (the right pane keeps its
     anchored person, rule 57, or shows the status Overview).
   - **Entry resets the filter to New (#559)**: switching into Review
     from another mode sets the status filter to **New** automatically
     (persisted like any other filter change) — Review's own set, so
     the tree and the grid agree on entry. The initial session restore
     is not a switch and leaves the filter as restored; re-clicking
     Review while already in Review leaves the filter alone, and
     leaving Review never forces the filter back.
   - **The switch offer (#478, #558)**: in Review mode, changing the
     status filter to **All**, **Accepted** or **Rejected** leaves the
     provisional set Review is limited to — Accepted/Rejected would
     empty the grid, All keeps it New-only with no route to the rest —
     so the app asks first — *"Review mode is limited to new faces. Do
     you want to switch to Person mode?"* with **OK** / cancel. **OK**
     switches to Person mode and applies the chosen filter; **cancel**
     stays in Review with the filter unchanged. Only **New** — Review's
     own set — applies directly and never prompts: every filter change
     away from New in Review mode raises the same offer (#558).
   - **Review is sticky**: neither stepping (‹ › / ← → — the anchor
     advances to the next reviewable person, the mode does not), a
     **person-tree selection**, nor a verdict ever leaves Review — a
     drain advance (§4.30, #459) moves the anchor inside Review exactly
     like stepping does; only the tab clicks above exit it. A tree select in Review
     **re-anchors the review**: the clicked person becomes the review
     focus — the step index points at them, the full image closes (the
     attention shifted, §4.15), the right pane anchors on them (rule
     57: a tree select is an explicit selection) and the centre grid
     scrolls to that person's section, so the index and the visible
     place never disagree — and the review then continues from there
     (stepping and verdicts run from the new anchor).
   - **The grid keeps its scroll place** across any leave-and-return
     — a mode switch **and** opening/closing the full image: the place
     is saved while the grid is on screen (the container's scroll while
     the full image is open is the focus view's own and never overwrites
     it) and restored whenever the grid returns, so the centre
     toolbar's index and the visible place never disagree.
   - **Actions**: no verdict or assignment rule is mode-dependent.

41. **Person mode: counts, status colours, the no-anchor state** ⇒
   the anchor is strict (rule 57) and a filter switch never re-anchors —
   it CAN empty the anchored person's view, so the grid's empty state
   carries guidance (#471, §4.10):
   - **The Person tab is always clickable**: a plain mode switch — the
     anchor survives mode switches (§3), so the person last worked on
     is still the one shown. **Without an anchor** the switch is plain
     too (dropped the *Please select a person* dialog): the
     centre shows the person view's no-anchor empty state and the
     right pane shows the **status Overview** (rule 57).
   - **The empty state says what to do next**: the anchored person
     with **no faces at all** (a faceless shell) gets guidance, not a
     bare *nothing to show*: *This person has no faces.* (#431 retired
     the old "click **›** to step to the next person" clause — the person
     view's ‹ › stepper steps clusters, not persons.) The **status
     filter** leaving the grid without a card gets its own guidance:
     *No faces match this filter.* (#471). The **Review** grid
     renders the pending set (§4.30) and is not person-scoped, so its
     empty state under `New`/`All` keeps its own guidance: *No new
     faces to review.* (#431) — under `Accepted`/`Rejected` it shows the
     filter's line instead (#471). Without an anchored person (and
     everywhere the pane has no person context — Rolls, image detail)
     the bare *nothing to show* stays.
   - **Verdicts never move the anchor** (rule 57): Accept/Reject acts
     on the selection; the right pane stays on the anchored person
     through the whole run of verdicts.
   - **Top-bar status totals**: the top bar **always** shows the
     **database's live face totals** as
     an overview — `★ N` (New), `✓ N` (Accepted), `✕ N` (Rejected) —
     **independent of mode and selection** (shown with no
     anchor at all) and re-derived from the refreshed snapshot on every
     mutation (accept, reject, assign/merge, delete). Same chips and
     the colours below; the tooltip reads `totals in the database` —
     never one person's faces. A person's own counts stay in the tree
     badges and the right pane.
   - **One status colour scheme**: **New = orange (the reject
     language is red — ✕ buttons and reject actions), Accepted =
     green, Rejected = gray, All/default = normal text** — everywhere
     status TEXT appears: the tree's status branches and group branch
     labels, the tree's status filter seg (its options **and** its
     selected value), the face-card status badges and the count chips
     (`c-prov`/`c-conf`/`c-rej`). The face-rectangle overlay palette
     (§4.11) is a separate mechanism.

42. **Accept/reject icon shortcuts** ⇒ one visual language for
   verdicts everywhere:
   - **Card tick**: the face card's action row gains **✓** beside ✕ —
     accept the card **as is**, with the bar's Accept semantics
     (the §4.30 advance in Review), scoped to **the card itself**
     (§4.14 scope model — the selection is untouched). It renders for every
     face the accept can address: **provisional** accepts; **rejected**
     (on its `RejectedN` bin person) the ✓ **confirms the link to that
     bin person** — “these faces are this unknown-to-me person”
     (§4.35/#480 D2; accept no longer skips rejected faces); a
     **confirmed** card shows no tick (its status badge already reads ✓)
     and keeps ✕ for re-reject. The **✕** is offered only on a face of
     a **known, named person** (§4.2/#480): on an `UnknownN`/`RejectedN`
     face it is hidden/greyed with copy saying reject applies only to a
     known-person link.
   - **Cluster header**: every section header carries **✓ and ✕**
     (and **🗑**, §4.58) beside **✎** — the verdict over the
     **whole group** (all its
     faceIds — select-all parity; §4.14 scope = the group).
   - **Bottom bar**: the selection shortcuts are the icons —
     **✓** and **✕** icon-only buttons, tooltip-named (§4.61;
     semantics unchanged, §4.30).
   - No other behaviour moves: the A/R shortcuts, the dialogs and the
     §4.30 flow stay as they are.

43. **No design/issue references in user-facing strings** ⇒ every
   rendered string — tooltips (`title=`), toasts/info messages, dialog
   labels and placeholders, context-menu hints, empty-state hints —
   says WHAT and WHY in **product language**; it never carries
   design-doc section numbers (`§4.x`) or issue numbers (`#NNN`),
   which the user has no way to resolve. Those references live in the
   adjacent **code comment**: the doc→app→test trail runs through
   code, docs and issues, not through the UI. gui-mock asserts the
   absence across tooltips, toasts, hints and labels (C54).

44. **Frontend decomposition: pure derivations leave App** ⇒ the centre pane's section derivations — the image detail
  grouping (§4.24), the person view (every cluster-group mode, §4.9),
  the rejected section (§4.35) and the review grouping (§4.30) — are
  PURE data mappings over the snapshot (no state ownership, no DOM
  access, no IPC): they live in a dedicated module with a co-located
  test suite as the single normative implementation. App composes them
  but owns none of their rules; behavioural corrections to the
  §4.9/§4.24/§4.30 grouping are implemented and regression-tested
  there. Every extraction preserves identity: section/
  callback stability stays App-owned via `sectionsRef` and the
  latest-value ref pattern — an extraction that churns the memoised
  grid identities is wrong even when its behaviour looks right.

  The decomposition of App (what stays vs what lives in dedicated
  co-tested modules):

  - **Pure derivations** (App keeps only `useMemo`/binding shells,
    churning at the old rates): the section grouping (`sections.ts` —
    `buildSections`/`sectionsForImage`, the entry anchor,
    `firstCropPerson`); the detail derivations (`detailView.ts` —
    `imageRowFor` (the §4.24 detail and the focus split),
    `stepIndexIn` (the browsing toolbar's `n` of `n/m`),
    `facesOfImage` (§4.10), `fullImageOpenFor` (one bar above
    the image), `imageRollStepFor` (rule 46's `‹ n/m images ›`
    composition over the open image's own branch, #486));
    the pane layout clamp (`paneState.ts`, §4.39) and the
    WebKitGTK click-pair decision (`clickPair.ts`); the menu
    builders (`menus.ts` — face/thumb/branch/image-area/refcrop;
    App keeps only the live-value wrappers); the commit engine's
    pure core (`commit.ts` — op routing, the whole-run
    plan, group-op owners, the accept routing); the delta maths (`deltas.ts` — `applyDeltaToSnapshot`/`deltaStale`).
  - **Hooks** (state + ref-driven handlers): the keyboard dispatcher
    + Esc stack (`appKeys.ts`); the rule 34 face-drag machine
    (`useFaceDrag.ts` with the ONE pure `faceDragLive`
    predicate in `faceDrop.ts`); the face-selection layer
    (`useSelectionState.ts` — the `sel` state + `selRef`/
    `lastSelRef`/`anchorRef` and the handler family, plus the
    tree's `selPersons` state; the view-context reactions
    (`closeSplitForFaces`, `followCrop` §4.37) are
    injected deps, and the tree-select LOGIC (context confirm,
    re-anchor, mode routing) stays in App's `handleTreeSelect`);
    the backend sync layer (`useSnapshotSync.ts` — the
    `snap`/`loadError`/`noDb` state, the change stamp, the
    delta transport, the focus probe and the first-run
    routing; self-contained over `./api`); the merge engine
    (`useMergeFlow.ts` — the merge triage, the §4.28 shared
    confirmation, the face-level path, the UnknownN refusals
    and designed no-ops, the one-transaction `assign_person`
    merges with the EMPTY group part (§4.1) and the
    success-only re-anchor). App-owned by design: `mutate` (the
    one IPC seam — binds `applyDeltas`/`refresh`, clears the
    selection on its clearSel path) and the verdict-flight
    `inFlight` (verdict machinery bound to the view-state refs), the
    §4.23 `imgSel`
    thumb selection (its branch reset lives in the root/branch
    state block) and the hover highlight (already
    imperative — `data-sync-hover`, no React state).
  - **Components**: the §4.36 first-run screen (`FirstRun.tsx`) and
    the confirm dialog surfaces (`ConfirmDialog.tsx`,
    `ConfirmRemoveDialog.tsx`) with their copy + button contracts
    co-tested (rule 43: product language). The mount/close
    decisions and action handlers stay App-side; the dialogs are
    mount-gated, so no persistent-tree callback crosses the
    boundary.
  - **Render subtrees**: the four independently
    renderable subtrees are components whose props ARE the existing
    values/callbacks, relocated — App stays the sole state owner and
    no behaviour changes: the top bar (`TopBar.tsx` — the mode tabs,
    the busy roller, the DB-wide
    status totals, ↻/?/⚙), the centre toolbar (`CenterToolbar.tsx` —
    the mode's ‹ n/m › stepper cluster + the person view's
    cluster-group seg), the dialog host (`DialogHost.tsx` — every
    overlay: the merge cluster, the export dialog, the shared Edit
    dialog, the chrome/guard dialogs, the context menu and the
    toasts) and PersonTree's dialog cluster (`TreeDialogs.tsx` — the
    §4.16 group dialogs, the shared AddGroupDialog and the
    delete-group confirmation). The bottom bar was already a
    component (`RuleBar.tsx`); its App-side wiring is 16 lines. The
    Identity stability is untouched: these are plain function
    components, not memoised — they re-render with App exactly as
    the inline JSX did.

  Each module's co-located test suite is its regression record; the
  extraction history lives in the GitHub issues (and their
  stage issues), not here.

**45. Optimistic verdict acknowledgement.**

A verdict (✓/✕ on a card, on a cluster header, from the selection
bar) is *optimistic*: the moment the click fires, the acted-upon
faces' `link_status` flips in the local snapshot — accept flips
non-rejected faces to `confirmed`, reject flips non-rejected faces to
`rejected` — **before** the backend round-trip begins. Only the
acted-upon face rows are replaced, so memoized cards elsewhere skip
re-render. The delta (§4.8) overwrites those rows with the
authoritative state on arrival. If the IPC fails, the pre-flip rows
are restored, and the error toast is shown. The rollback is **guarded**: a pre-flip row is restored only when the current
row
is still exactly this verdict's optimistic flip (field-equal) — an
authoritative row that landed mid-flight (a concurrent verdict's
applied delta, an import delta, a focus/visibility `refreshIfChanged`)
is never reverted, so a failed verdict cannot clobber another
verdict's outcome or leave the UI disagreeing with the DB until the
next full refresh.

While a verdict is in flight (click → delta landed, or failure), the
acted-upon cards' ✓/✕ and the cluster header's ✓/✕ are disabled and
dimmed, and the selection bar's Accept/Reject are disabled while any
selected face is in flight. The top-bar `working…` roller (rule 11)
is unchanged.

Nothing navigates on a verdict (rule 57: the anchor
never moves on a verdict) — so there
is no post-success advance or focus to gate on the authoritative
snapshot, and no advance-target prefetch to run in parallel with the
verdict IPC. The cluster and refcrop fetches are themselves **staleness-guarded**: each effect's cleanup revokes its in-flight IPC, so a
fetch of the previous person can never land after the switch, and a
failed refcrop fetch surfaces as an error like every other fetch
instead of rendering an empty strip.

**46. Full-image roll stepping — images, in every mode.**

Whenever a full image is open — focus split or Rolls image detail,
Person, Review or Rolls — the **one full-image bar** (§4.11) carries
`‹ n/m images ›` (#486). Its subject is the **roll the open image is
filed in**: that image's own parent-directory branch, with all images
of that branch in filename order (§4.39's direct-image listing, never
the recursive toggle or a status filter). `n` is the open image's
1-based position in that roll; `m` its length. **›** opens the next
image in the roll, **‹** the previous one; the buttons disable at the
ends (no wrap) and the roll never crosses branch boundaries. The
counter and the step do not depend on the selected Rolls branch, the
anchored person (Known, UnknownN or RejectedN) or the Review/All
filter — the film roll below remains that image's face cards and is
not the step list.

Every image in the snapshot is filed in its own branch, so an image
opened through the path filter still has its roll and can be stepped;
the `–/m` miss (and the `–` counter) survives only for a stale open id
with no image row in the snapshot. While **browsing** (no image open)
there is no full-image bar: the centre toolbar keeps its own mode's
stepper.

A step is a view-context change — immediate like opening a thumbnail
(§4.39). It keeps the mode and the full-image surface (a focus-split
step does **not** end focus mode — §4.15/#486), leaves the right
pane's person anchor, the face selection and the thumbnail
multi-selection untouched, and returns the centre scroll to the top
so the new image opens whole.

Keyboard: `←` / `→` mirror the bar's image step **whenever a full
image is open**, in every mode; while browsing they keep their
mode's existing binding (person/cluster stepping in Person/Review,
native scroll in Rolls — §4.22).

**47. Roll re-import — reworking already-imported images.**

`scripts/import_roll.py` gains `--reimport`: on scan, an image whose
`content_hash` is already in the database is **reworked** instead of
skipped. The hash stays the definitive image identity — new paths link
to the existing image, and `last_import_id` updates.
Motivation: an Unknown/rejected face may be recognizable now (its
person is in the DB) — the re-scan lets the user revise prior work,
**including his own rejections**. New images in the same roll import
as usual; `--dry-run` is unchanged (computes everything, writes
nothing).

Per-image processing (existing images only):

- **Re-detect** the faces with the current model (same decode path as a
  fresh import), under the same detector-confidence gate as a fresh
  import (`det_score >= det_threshold`, §4.12): a detection below the
  gate is discarded before IoU matching, never stored, and cannot
  re-link an existing face. Already-stored faces are not deleted; an
  orphaned face whose re-detection fell below the gate stays unchanged
  and is counted as orphaned.
- **IoU-match** the new detections against the image's existing face
  crops: IoU = |A∩B|/|A∪B| ≥ `--min-overlap` (new flag, default
  **0.50**, the import_harvested §9.3 rule), **1:1 greedy best-IoU
  assignment** (a new detection overlapping two old crops gives to the
  best; the other crop stays free).
- **Unmatched detections** take the normal new-detection pipeline
  (embed, associate, store; `detected_in_import_id` = this run).
- **Matched detections**: a `confirmed` face is unchanged; a
  `state='discarded'` face is unchanged (discarded faces take part in
  the IoU match, so a re-detection is *consumed*, never duplicated);
  a `provisional`/`rejected` face is **re-matched** — the existing
  association (known corpus + existing UnknownN clusters, §4.12) is run
  on the face's **stored embedding**, and the face takes the winning
  person at `link_status='provisional'` or joins an existing/new
  UnknownN cluster by the same rule. A `rejected` face re-links even
  when it re-matches the **same** person: the re-scan is the user's
  deliberate rework of the roll. Re-linking rewrites `person_id`, `link_status`, `seq` (next-in-group
  for the *new* person, MAX+1), `name` **and `description`** — the
  re-linked face takes the winning group's description (§4.12 inheritance:
  a face re-matching `Chris+baby` arrives prefilled `baby`); box, preview
  and confidence are **kept**, and the original geometry is never replaced
  by the new box. Only provisional/rejected faces are re-linked, so an
  **accepted (confirmed)** face's description is never touched.
  A face re-matching the person **and** appearance group it already has
  is a no-op (no seq churn); a re-match that lands on a different group
  of the same person moves the face there and rewrites its description.
  A person receiving a re-linked provisional face is re-seated
  to `New` exactly as in a fresh import (group invariant, §4.35). If a
  re-linked face was the source person's primary face, the source's
  primary is recomputed with the machine rule (best eligible remaining
  face, else none) and its pinned flag is cleared — the pick moved with
  the face.
- **Orphaned faces** (existing crops with no IoU match) are
  **unchanged and never auto-deleted**; they are counted in the report.

Consequences: repeat `--reimport` runs are **idempotent**
(deterministic detection and association, stable UnknownN numbering).
If the insightface model itself changed between imports, crops may stop
matching and unmatched detections create new rows beside the old ones
on the same image — recoverable, and visible in the report, which gains
the rework counts (images reworked, faces kept / re-linked / new /
orphaned). A `no-face` image gains faces if the model now detects them
(`images.state` flips to `scanned`). Each run records a new `imports`
row (new faces reference it; re-linked faces keep their original
detection). The GUI exposes the flag through the import pane's
**Re-import** toggle (§4.36).

**48. The ? shortcuts help screen — and the settings
popover's value fields.**

Three related changes to the top bar's right corner:

- **Help screen**: a ghost **`?`** button sits in the top bar beside the
  ⚙ settings button and opens a dedicated modal **Shortcuts** dialog —
  the keyboard/mouse idiom list (`←`/`→`, `Ctrl-G`, `Space`, `Ctrl-A`,
  `Ctrl-U`, `A`/`R`, `E`, `D`/`Del`, `Shift-D`/`Shift-Del`, `Alt-R`,
  `Alt-F`, click idioms, `Esc`, `Enter`, name-assign, double-click,
  right-click). The list moved **out of the settings popover**, which it
  crowded while the popover's job is value fields; the help screen owns
  that documentation now, and every other doc pointer to the "settings
  popover's Keyboard list" (§3 stepping bullet, §4.17, §4.22) points
  here. The dialog registers with the overlay registry and
  carries the window-level Escape handler, a visible
  **Close** button and click-away dismissal, like every dialog; no other
  behaviour changes. Like the About dialog (rule 55), it carries a
  **User manual…** button — the same `open_manual` action (#528) —
  so the bundled manual is reachable from both help entry points;
  the dialog stays open after the click, and a failure toasts.
- **Settings popover — detection threshold**: the popover's numeric
  fields gain **Minimum detection confidence** (`det_threshold`,
  default `0.51`) directly below the similarity threshold. The tooltip
  names the two cut-offs separately: this one is the detector's own
  `det_score` required before an insightface result counts as a face at
  import/re-import (§4.12), `0..1`, while the similarity threshold is
  the identity/cosine cut-off. Clamped to `[0,1]` on save like the
  similarity threshold; the import pane reads the saved value at start
  (§4.36). Settings written by older versions lack the key and load
  with the default via serde.
- **Settings popover — system viewers**: the popover gains the two
  viewer settings as text inputs beside its numeric fields —
  **Image viewer** (`image_viewer`, the *Open in system viewer* program)
  and **Directory viewer** (`directory_viewer`, the *Open roll path*
  program) — shown and **edited like the other entries**, saved with the
  popover's save. **Empty (default) means the system default**: the
  placeholder states it, so an emptied field is meaningful, never lost.
  The values are free text (a program path/command), no validation
  beyond the existing launch failure path (its error toast).
- **The New totals chip becomes a star**: `?` now opens help, so the
  top-bar status totals' New chip (§4.41) reads **`★ N`** — the glyphs
  `✓ N` (Accepted) and `✕ N` (Rejected) are untouched. The chip's title
  and colour scheme are unchanged.

**49. The glyph vocabulary — one glyph, one meaning.**

The interface is text-glyph based (no icon font); this table is the
CANONICAL vocabulary, and every rendered glyph must appear here. A
glyph that needs a new meaning gets a row first; a meaning with two
visual near-twins are a defect — with ONE sanctioned exception
(§4.61): `✕` (reject, red) and `×`
(close, gray) are distinct glyphs in distinct colours.

| Glyph | Meaning | Where |
| --- | --- | --- |
| `✓` | accept / commit | card & cluster verdicts, the bar/dialog **✓**, accepted counters, *✓ Update person* |
| `✕` | reject / failure (the bad verdict) | card & cluster verdicts, the bar/dialog **✕**, rejected counters, the toast's *✕ failed* |
| `×` | close / clear / drop a row (dismissal) — the ONE X | dialog & pane close, search clear, the group row's drop, the refcrop row's drop, the split close. `×` (U+00D7, `&times;`) is the close glyph per §4.61; `✕` (U+2715) belongs to reject (the `W×H` dimension separator stays — math, not an icon) |
| `🗑` | delete / discard (the permanent language) | the card/cluster/bar/dialog verdicts, *🗑 Remove person* (a named action, §4.38) |
| `✎` | edit | the card/cluster/bar edit openers (§4.24) — tooltips carry the `Edit…` name |
| `⇄` | rematch pending faces onto known persons | the face card menu, rule bar, cluster header, person row and detail pane (rematch action) |
| `⊘` | cancel | every dialog's cancel button (§4.61) |
| `?` | **help only** (the §4.48 shortcuts screen) | the top-bar `?` button. The person pane's no-primary-face avatar placeholder is **`▢`** (an empty image frame) so `?` never means "missing" |
| `★` | primary face (and the New chip, §4.48) | card badge, *★ set as primary*, `★ N` chip |
| `◈` | reference face | card action, *◈ add as reference* |
| `⧉` | merge similar | the tree's icon button, *⧉ Merge similar* |
| `⌃` / `⌄` | roll up / roll down | the tree's row-2 controls |
| `📌` | pinned refcrop row | the refcrop list |
| `☐` / `☑` | sub-branch images off/on | the branch menu & header |
| `‹` / `›` | previous / next | the nav clusters |
| `←` | back / return to where you were | the centre toolbar's *← back* (rule 54), *← rolls* on the Rolls image detail (rule 46) |
| `⤓` | export / save | the full-image bar's *⤓* button (rule 51) |

gui-mock patrols the vocabulary (C67): a stray `✗` (U+2717) and a
`?` avatar placeholder must not render anywhere.

**50. Session persistence — the place you left is the
place you find.** The session-state set (§3/§4.39: state that already
survives mode switches) additionally survives an **app restart**, via
`localStorage`. The implementation stays out of App (§4.44): the
pure (de)serialiser + validator live in a dedicated co-tested module
(`sessionState.ts`), the one restore effect + throttled saves in a
thin hook (`useSessionState.ts`); App keeps only setter bindings.

- **The persisted set** (restored once, after the first snapshot
  lands — never on the §4.36 first-run/no-DB path, ids validated
  against that snapshot before any setter runs): the `mode`; the
  person anchor; the Rolls detail's open image (cleared when its path
  does not sit under the restored branch — a boot-time branch check,
  not rule 46's step list); the focus split (restoring it
  reopens the view); the Rolls root, branch selection, open-set
  and recursive toggles (the §4.39 re-validation rules apply
  unchanged); the import pane's directory; the tree's text filter;
  the person tree's collapsed set (lifted to App — the component
  keeps its transient keyboard focus local); the last-used cluster
  score filter (#548: `{metric, op, value}` — the **enabled** state
  itself is not persisted; every cluster starts disabled after a
  restart); the centre grid's
  scroll place **per mode** together with the mount window (a
  restored `scrollTop` beyond the mounted window clamps — the window
  restores so the place is reachable; the window is a window, not a
  prefix — rule 31); the pane widths and the Rolls browse centre.
- **Not persisted**: the selections (`sel`, `imgSel`, `selPersons`),
  dialogs/menus/hover,
  the reveal/one-shot states, the cluster/refcrop caches
  (re-derived per person signature).
- **The contract**: ONE versioned blob under one key
  (`whot.session.v1`); corrupt/absent/mismatched schema is silently
  ignored (session state is an affordance, never an error screen).
  The restore is unguarded (no guard dialogs, no §4.40 position
  guard) — the restored anchor, mode and tree filter simply show
  (rule 57); the review continues from where it was.
  Identity: restore is setters only; saves read through
  refs in throttled listeners — no callback churn.
- **gui-mock determinism**: the harness clears the session key on
  every `fresh()` and reloads once, so every check boots from the
  same state; a dedicated check pins the contract itself (set a
  place → reload → it comes back).

**51. Export annotated
image — what you see is what you save.** A full image (both surfaces — the focus split and the
Rolls image detail) can be exported as ONE annotated image: the
full image with every visible face's rectangle and person-name
label baked into the pixels. Entry points: the ONE bar's (rule 46) **⤓ button** — beside the stored-rotation buttons — and the
full-image context menu's ***Export annotated image…*** entry; both
open the same dialog.

- **The dialog** requests: **file type** (PNG / JPEG / WebP),
  **size** (original, or a max dimension in px — blank = original)
  and the **save path** — prefilled with the original file's
  directory + `<stem>-annotated.<ext>`; a *browse* button opens the
  native save dialog (filtered to the chosen type). **Open after
  export**: a tick box (default off) — after a SUCCESSFUL
  save, the exported file opens in the image viewer (the
  `image_viewer` setting — the configured program, else the system
  default). An open failure does NOT fail the export — the file is
  already written; the failure reaches the error toast.
- **The render** is a canvas composite of the SAME
  `images.preview` BLOB pixels the viewer displays, the stored CW
  rotation applied to the pixels (the §4.32 math) and — #452 — the
  stored **flip** baked in the same rotation-first-then-flip order,
  so the exported image is exactly the on-screen image — one
  rectangle per **visible** face (the §4.10 pass) in **display
  space** (the flip mirrored inside the display frame) — the shared
  `rotatedRect`/`displayDims` math, so export
  and display can never diverge — status-coloured (the §4.11
  palette, rejected at its 0.6 opacity) with the **person name**
  (`persons.name`) label beneath the rectangle — NOT the face name
  (`faces.name` = `person.name[-description]-seq`): a face named
  `Charles Crosby-baard|sonbril-3` is labelled `Charles Crosby`.
  The on-screen viewer overlay keeps the face name, which disambiguates
  several appearances of one person. The **selection
  state is NOT exported** — selection is UI state, not annotation.
- **Label sizing**: the label scales with the exported width
  (~0.7 % of it — the viewer's look at a typical pane width),
  floored at 12 px.
- **Numbered rectangles + name legend**: a second tick
  box in the dialog (default off — the plain export is unchanged)
  replaces each on-image person-name chip with a sequential number
  and appends a **legend band beneath the photo**, mapping every
  number to the person's name (the same resolved name the default
  chips use; the viewer's disambiguating face name stays viewer-only).
  Numbers follow **display-space reading order**: rows by rectangle
  centre-Y with a half-average-height tolerance, left-to-right by
  centre-X within a row, numbered 1…N — rotation-aware because the
  overlay specs are already in display space. The legend keeps that
  order, draws a status-colour swatch per entry (rejected at its 0.6
  opacity), wraps into at most four columns sized from the export
  width, truncates long names with the label font's ellipsis rule,
  and **adds to the canvas height** — it never covers a face. The
  max-dimension cap still applies to the photo only; no backend,
  schema or IPC change is involved.
- **Saving** goes through a new Tauri command `save_image_file`
  (path + bytes — a dumb writer, no DB, no decode): the canvas
  encode (JPEG quality 0.92, matching the import re-encode) is written to
  the chosen path. A failure reaches the error toast; the
  *open after export* goes through `open_image_file`
  (path → the image viewer / system default — the `open_with`
  opener, like `open_image`).
  success is a quiet info toast naming the path.
  - **Server-side gates**: the webview is not a
    trusted boundary, so the "dumb writer" is confined to an
    annotated-export file before any write — the extension must be
    one of the export formats (`.png`/`.jpg`/`.jpeg`/`.webp` — the
    dialog's own filters), the payload ≤ 64 MiB (a real export is a
    few MB even at 4k), an EXISTING target must be a regular file
    (a symlink named `x.png` may not be followed into
    `authorized_keys`), and the parent directory must already exist
    (the writer never creates directories). Every violation reaches
    the error toast naming the path, like any other write failure.
  - **`open_image_file` gate**: likewise — the path
    must carry an image extension (the import scanner's exact
    `IMAGE_SUFFIXES` set) before it is handed to the viewer, so a
    compromised webview cannot hand arbitrary files to the image
    viewer through this command.
- **The label chip is measured in the label font**:
  `ctx.font` is set BEFORE `fitLabel`/`measureText` — `measureText`
  reads the canvas's CURRENT font, and the default (10px sans-serif)
  left the background chip ~1 character short of the rendered text;
  the chip width is the (ceiling of the) measured advance + the
  horizontal padding. A stub-context regression test pins the
  font-before-measure ordering and the chip geometry.
- **Implementation stays out of App (§4.44)**: the composite +
  encode live in a dedicated pure module (`exportAnnotated.ts`),
  the dialog in `components/AnnotatedExportDialog.tsx`, the menu
  entry in `menus.ts`, the bar button in `FullImageBar.tsx`; App
  keeps only the open/close binding.
- **gui-mock**: a dedicated check pins both entry points (the bar's
  ⤓ and the menu entry each open the dialog); the *open after
  export* tick box is pinned too (present, default off; a checked
  export invokes `open_image_file` with the exported path, an
  unchecked one does not); **C75** pins the numbered-legend tick
  box (present, default off).

**52. The environment dialog — the machine's
configuration in one place.** The environment keys in
whotrc.json's `env` object (backend-design §2) get a dedicated
dialog.

- **Entry points**: a **`environment…`** button in the settings
  popover (beside its action row) and one in the first-run dialog
  (the machine's paths are exactly what a first run may need to
  point at real storage before the first import). Both open the
  SAME dialog. On the first-run screen the dialog opens **on top of**
  the first-run overlay — the topmost overlay owns the screen (the env
  dialog renders above the first-run dialog, never beneath it; #465).
- **Header**: the resolved mode and file — `repo` (a checkout: the
  settings file is the `CONFIG_FILE` path from `.env`, default
  `config/whotrc.json`) or `installed` (`~/.config/whot/whotrc.json`) —
  the db path (`FACES_DB`), and where the environment comes from. A
  repo `.env` present is a warning line: **the `.env` overrides these
  values** (edits to whotrc's `env` are inert until the `.env` goes away
  — the `.env` precedence rule). A **malformed** settings file (it
  exists but does not parse) is a warning line too: **settings file is
  malformed (…reason…) — the default settings are in effect** — the
  `get_settings` fallback alone would silently replace the user's
  edits with the defaults, so `get_config_info` carries
  the parse error (`configError`) and the header shows it. A missing
  file (first run) is not an error. The header comes from the one-shot
  `get_config_info` IPC (backend-design §2).
- **The fields**: one row per KNOWN env key — `DATA_DIR`, `FACES_DB`,
  `HARVEST_DB`, `CONFIG_DIR`, `CONFIG_FILE`, `INSIGHTFACE_PATH`,
  `DEFAULT_IMAGES_DIR`, `ARCHIVE_DIR`, `DIGIKAM_DB`,
  `DIGIKAM_RECOGNITION_DB`, `LR_CATALOG`, `LR_SIDECARS_DIR`,
  `PATH_MAP` — free text, prefilled from the resolved env (a missing
  key shows the default in the placeholder); `${VAR}` references are
  shown and saved LITERALLY (expansion happens on read,
  backend-design §2). The keys are fixed — only values are editable;
  an empty value means the default / CLI-flag path applies (the keys with NO default — the harvesting input paths
  `ARCHIVE_DIR`, `DIGIKAM_DB`, `DIGIKAM_RECOGNITION_DB`, `LR_CATALOG`,
  `LR_SIDECARS_DIR`, `PATH_MAP` — are optional sources: their
  placeholder reads **"will be ignored if empty"**, never
  "required" — an empty value simply drops that source from the
  harvest). Unknown
  env keys are preserved untouched by the round-trip but are not
  editable rows (the vocabulary is the scripts' known keys).
- **Saving** goes through the EXISTING `set_settings` (the `env`
  object rides `Settings` — no new writer. The dialog
  closes on a successful save; the caller's quiet info toast carries
  the restart hint (paths are resolved at startup — path changes
  take effect after a restart). A save failure reaches the error
  toast and the dialog stays open.
- **Implementation stays out of App (§4.44)**: a dedicated component
  (`EnvDialog.tsx`) fetches its own `get_config_info` + settings
  prefill — the first-run surface has no snapshot yet, so the dialog
  must not depend on one; App keeps the open/close binding and the
  save callback.
- **gui-mock**: a dedicated check pins the settings-popover entry
  point (the button opens the dialog), the header contract
  (mode/config path/db path/env source + the `.env` override
  warning + the malformed-settings warning when `configError` is set), the prefill from the resolved env, and the save
  round-trip (`set_settings` invoked with the edited env; a reopened
  dialog shows the saved value). C47 gains the first-run
  `environment…` button (present; under `?no_db=1` it opens the same
  dialog).

**53. Every modal dialog is a real dialog — the shared
Dialog wrapper.** All modal overlays render through the ONE shared
wrapper (`src/components/Dialog.tsx`) instead of an unnamed
`div.overlay`, so assistive tech sees a dialog and Tab never cycles
into the app behind it.

- **The contract**: `role="dialog"` + `aria-modal="true"` +
  `aria-label` from the dialog's title — the name assistive tech
  announces. The visual chrome (`.overlay`/`.dialog`) and the
  per-dialog Esc handler and click-away dismissal are unchanged.
- **Focus lifecycle**: on open the initial focus moves INSIDE the
  dialog — a child that already grabbed it (React's `autoFocus` — the
  input-first dialogs: Edit, Group, Merge-into) keeps it, otherwise
  the first focusable element, otherwise the dialog box itself
  (`tabIndex=-1`). While open, Tab / Shift+Tab cycle inside the
  dialog (a focus trap). On close, focus returns to the element
  focused before the dialog opened (when it is still in the
  document). Stacked dialogs: only the topmost one — the one that
  grabbed focus on open — traps; a lower dialog's trap sees focus
  outside itself and stands down.
- **The modeless exception**: a modeless dialog is NOT a modal dialog — no
  `aria-modal`, no initial focus move, no trap — the background stays
  interactive. It still owns the keyboard while mounted.
- **Registration rides the wrapper**: the overlay registration
  (Q8: an open modal owns the keyboard) lives in the wrapper, so a
  dialog cannot forget to register.

**54. The right pane opens the person's faces — with a
one-deep back.** The person detail pane's right-click menu and the
centre toolbar's back button turn the pane into a jump-off point for
editing the anchored person's faces and returning to where the user
was — typically the Rolls image detail (rule 37 anchors the pane on
the image's person) or the full-image focus mode.

- **The entry**: right-clicking anywhere on the person details opens a
  context menu with one entry — **Open faces in centre panel**. Text
  fields (name/note/group inputs) keep their own (webview) menu, and
  the refcrop rows keep theirs (a row's menu wins over the
  pane's). The entry is **disabled while the centre already shows this
  person's faces** (the view is already there).
- **The navigation**: the entry opens the **person view** — the exact
  view a tree click on the person produces (§4.9 sections, the same
  grid; no new view type) — and it is an immediate view-context change
  like any other. The right pane does not move (it already
  shows the person).
- **The back button**: while the saved view is live, the centre
  toolbar's left cluster gains a **← back** button (first, before the
  ‹ n/m › stepper). Clicking it restores the saved view **exactly** —
  the mode, the open image / focus split and the right-pane anchor —
  validated against the live snapshot: an image re-imported away drops
  to rolls browsing (or the grid), never a dangling detail.
- **The saved view is one-deep and in-memory**: it lives only while the
  centre shows exactly the view it was saved for — the person view on
  the same anchor, nothing open over it. **Any** navigation away (a
  tree select, person stepping, opening an image or a full image, a
  tab switch) replaces it; the back button never resurrects a stale
  place. It is not session state (rule 50): a restart lands on the
  restored view without the back button.
- **Implementation (§4.44)**: the menu composition is the pure
  `personPaneMenuGroups` (menus.ts); the liveness and staleness rules
  are the pure `returnViewLive` / `validateReturnView` (returnView.ts,
  co-tested). App owns the one-deep state and the two callbacks
  (entry: save + navigate; back: validate + restore).
- **gui-mock**: C83 pins the full flow — the Rolls image detail → the
  pane menu → the person view with the back button → back restores the
  image detail and its anchor; the tree-selected person view has no
  back button; navigating away clears it.

**55. The About screen — the project's statement and the
app version.** A ghost **About** button sits in the top bar's right corner
beside the ? / ⚙ pair and opens a
dedicated modal **About** dialog. It carries THREE things: the contents
of `ABOUT.txt` (the project's public statement — copyright,
warranty disclaimer, Apache-2.0 grant), the app version, read from
`package.json` (the tracked version the Tauri bundle must match), and a
**User manual…** action (#528) that opens the bundled user manual's
front page in the system default application — the dialog stays open
after the click (the manual is an external document, not a view).

- **The surface**: a `.dialog.about` modal — title row with the app
  name (whoT Face Manager) and a `v<version>` line, the ABOUT text in a
  scrollable block rendered as **flowing paragraphs** — the file's hard
  wraps collapse and the text wraps to fit the dialog (#466; blank lines
  keep the paragraph separation) — under the same 86vh cap
  and scroll-under-the-chrome pattern as the environment dialog, and
  **User manual…** and **close** buttons. Esc and click-away dismiss,
  like every other dialog.
- **Sources**: `ABOUT.txt` is bundled via Vite's `?raw` import and the
  version via a `package.json` import — both are build-time constants,
  so the dialog can never drift from what the repo ships. The manual
  action is the one IPC the dialog adds (#528): `open_manual` resolves
  `manual/README.md` per mode — the checkout's `docs/manual/README.md`
  in repo mode, `<resource_dir>/manual/README.md` in installed mode
  (packaging-design §6; `docs/manual/` ships under `manual/` in the
  bundle) — and hands it to the opener plugin with the system default
  application (no configured viewer, unlike the image/directory
  viewers). A missing file is a rejection naming the path, surfaced as
  the usual error toast; a launch failure likewise. No new state
  beyond the boolean.
- **Implementation (§4.44)**: the dialog stays a component
  (`AboutDialog.tsx`); App owns `aboutOpen` and passes it down with the
  rest of the Chrome props. A co-tested pin covers the statement, the
  version and the dismissal paths (AboutDialog.test.tsx).
- **gui-mock**: C84 pins the top-bar About button opening the dialog
  (statement + version visible) and closing it.

**56. The first-run dialog shows the NOTICE.** The
first-start screen ("No database yet", §4.36) displays the project's
`NOTICE.txt` — the licence notice the repo ships — below the intro
paragraph and above the action row.

- **The surface**: a notice block in the dialog — the shipped text
  (copyright, distribution terms, the modified-versions clause) rendered
  as **flowing paragraphs**: the file's hard wraps collapse and the text
  wraps to fit the dialog (#466; blank lines keep the paragraph
  separation), in the panel's muted block (the same treatment the About
  dialog gives the statement, rule 55). The text is bundled at build
  time (`?raw` import of NOTICE.txt) so the screen cannot drift from
  the file the repo ships.
- **The flow is unchanged** — Retry / Open import pane /
   environment… stay as they are; the notice is an addition, never a gate.
- **gui-mock**: C47 pins the notice on the dialog (the two contract
  phrases: the copyright line and the modified-versions clause).

57. **The strict anchor contract** ⇒ the right pane's
   person is **one piece of state with one job**: it shows the person
   the user is working on, and it changes **only when the user
   selects a new person** — with two automatic exceptions: the drain
   advance in Review (§4.30, #459) and the explicit close of the
   full-image focus split, which returns the anchor to the person the
   image was opened on (§37, #564):
   - **Selection acts that anchor** — a **tree row select** (plain,
     ctrl/⌘ multi-select anchors on the first-selected person — the
     selection origin, §3), a **face-card click** in the centre grid
     (the selection origin again: a plain click anchors on that card's
     person; ctrl/⌘ and shift extensions do not move the anchor; bulk
     operations — select-all, the context menus' select entries —
     anchor on the first card in display order when the selection was
     empty and leave it alone otherwise), a **rectangle/crop click** in
     a full-image surface (§37), and opening **a face's** full image
     (§37). Everything else — verdicts, assignments, renames, group
     moves, description edits, re-seatings, refcrop changes, mode
     switches, the tree's status filter (#471 prunes the grid's cards
     but never re-anchors), snapshot refreshes — leaves
     the anchor **exactly where it is**, through every state change,
     in every mode — except in Review, where a verdict, a discard, a
     remove **or a rename/assign** that drains the anchor advances it
     to the next pending holder (§4.30, #459/#460).
   - **The unavoidable re-anchors** — a **rename-merge** that
     absorbs the displayed person re-anchors on the survivor (§4.1:
     the pane must keep showing the person the faces now belong to) —
     **in Review this holds while the survivor still holds pending
     faces; a drained survivor advances (§4.30, #460)**;
     **removing the displayed person** (§4.13) falls the pane back to
     the status Overview — **in Review the drain advance (§4.30, #459)
     takes precedence**: the anchor moves to the next pending holder in
     tree order and the Overview is the fallback when none remains. A
     person that merely loses faces **keeps the pane outside Review**;
     in Review a drained anchor advances (§4.30) — the drained state is
     never left on screen.
   - **No selection → the status Overview**: with no anchored person
     the right pane shows the **Overview** — the raw database totals
     (persons/named/images/rolls, `★/✓/✕` face counts) and a guidance
     line — the same panel the top-bar chips summarise (§4.41).
   - **Session state**: the anchor is persisted and restored like the
     rest of the session state (rule 50), and survives mode switches
     (§3). The tree's status filter is likewise session state — it
     prunes the tree's list and the centre grid's cards and can never
     drop or re-anchor anything (#471, §4.10).

58. **Delete — discard a face permanently** ⇒
    the `Delete` action sets `faces.state='discarded'` **and**
    `link_status='rejected'` for the selected faces, in one transaction.
    The reject half runs the ordinary reject path (§4.2/§4.35): the face
    is re-homed onto its `RejectedN` cluster person, so the "every
    rejected face lives on a `RejectedN`" invariant still holds. The
    discard half is the lifecycle axis: a `discarded` face is **garbage**
    and is excluded from every view, count, primary/refcrop eligibility,
    clustering, corpus, export and annotation pass. (= Reject is the
    recoverable bin; Delete is permanent.) It is the writer of the
    `discarded` state — so a **discarded-filter audit** is part of the
    rule: every face-selecting query filters `state != 'discarded'`.
    - **Permanent for this pass**: no un-discard action, and both
      importers keep their current behaviour — a discarded face consumes
      its re-detection and is never duplicated or resurrected
      (`import_roll.py --reimport`), and `import_harvested.py` never
      claims it. A future un-discard companion may revisit this.
    - **Scope and entry points**: `Delete` is reachable from **every
      face-action surface** — the rule bar (the selection), the
      **cluster header** (the whole group, ✓/✕ parity), the **face
      card's action row** (the card itself — §4.14 scope model), the
      **face context menu** (the selection when the card is part of it,
      else the card) and the **Edit
      dialog** (its current scope); every surface runs the one
      `doDelete(ids)` command with **no confirmation dialog**
      (§4.30 — the actions act on the selection directly), and the
      selection clears with the discard. Deleting a face that is
      already rejected simply flips its `state` to `discarded` (the
      reject path is a no-op re-home).
    - **Not the same as person removal** (§4.13): deleting a face never
      deletes a person; deleting a person never discards faces.
    - **Reject wording**: Reject re-homes the face's
      **link** onto a `RejectedN` cluster person — the face itself is
      never "rejected" (that is Delete's discard half). Every Reject
      affordance's tooltip says so: the rule bar, the card's ✕, the
      cluster header's ✕ and the Edit dialog all state that the link
      to the person is what gets rejected, in product language
      (§4.43 — reference-free).
    - **gui-mock/tests** pin that a deleted face disappears from grids,
      counts, Review and image rectangles, and stays gone across a
      re-import; the card/header/dialog entry points are pinned
      alongside the bar and the menu.

59. **Revert — restore the provisional (new) link** ⇒ the
    `Revert` action restores a face to its import-time state:
    `person_id = provisional_person_id` and
    `link_status = 'provisional'`, in one transaction. It is the DB-based
    undo, and it is
    **single-level** (no command stack): the column stores the one
    import-time person, set when the face is created and **never
    overwritten by `assign_person`** (a reassignment only changes
    `person_id`/`link_status`).
    - **Derived state re-derives**: both the old owner and the target are
      recomputed (names/seq in the target's description groups, primaries,
      refcrops, status seats — §4.4/§4.5/§4.6/§4.35), like any person
      move.
    - **Missing/deleted provisional person**: if
      `provisional_person_id` is `NULL` (a face that was never
      provisionally assigned) the action is an informed no-op; if the
      stored person row no longer exists (or is soft-deleted, §4.60), a
      fresh `UnknownN` is minted (importer numbering is max-based and
      safe) and the face moves there.
    - **Scope**: the selection (rule bar **Revert**, card/context menu).
      A face already on its provisional person with
      `link_status='provisional'` is a no-op for the whole scope (an
      informed toast, never an error).
    - **The way back from the bin (§4.35/#480)**: for a rejected face
      Revert is the route back when the provisional assignment was right
      after all — the face returns to its provisional person and becomes
      **New** (pending) again. The decisions stay distinct:
      **`UnknownN`** = the face is known but the name is unknown (it can
      be accepted as itself); **`RejectedN`** = the provisional link to
      a **known, named person** is wrong and the face is postponed onto
      the bin (reject is offered only on known-person faces, §4.2/#480) —
      the bin person is then an ordinary editable person that can be
      **accepted as-is** (✓, rule 3/#480 D2), **renamed/assigned** to a
      real person later, or **Reverted**; **Revert** = the provisional
      assignment was right after all.
    - **Not for discarded faces**: Delete is permanent (§4.58); discarded
      faces are out of view and cannot be selected for Revert.
    - **Rejected faces are revertible**: Revert is an explicit action
      that un-rejects (like a claim, §4.35), moving the face back to its
      provisional person — it is not a plain Accept (§4.3).

60. **Person soft-delete — `persons.state='deleted'`** ⇒
    person deletion is **soft**: `remove_persons` marks the rows
    `state='deleted'` (§4.13) instead of deleting them. The state is
    added to the `persons.state` CHECK (`imported`,`created`,`deleted`);
    the DDL adds an exclusion view **`v_persons_active`** (all persons
    with `state != 'deleted'`) used by the normal person queries.
    - **Faces stay linked, counts retained (#563)**: nothing re-homes,
      rejects or discards a deleted person's faces. The snapshot and
      deltas still hide those faces (`person_id` on an active person)
      so they leave every grid/Review/image-rectangle/corpus, but the
      person row's `counts` retain the number of non-discarded faces
      still linked to the person — the `Deleted` tree seat
      (§4.35/§4.10) shows that linked count on the row and rolls it
      up into the branch badge. An undelete brings them back
      unchanged.
    - **Deleted persons are out of sight everywhere else**: merge
      candidates, person stepping, the Edit dialog's name suggestions,
      the tree's normal branches and all working queries. Their
      `person_groups`/`person_refcrops` rows survive.
    - **Deliberate Remove vs emptied shell (#562)**: removing a
      `RejectedN`/`UnknownN` bin is the same soft-delete as any other
      person — faces stay linked and hidden, the bin files under
      `Deleted` and is restorable by name-assignment. An *emptied*
      bin is the opposite case: a writer that takes its last face
      sweeps the row outright (§4.27), so it never appears in
      `Deleted` at all.
    - **Deliberate resurrection**: an explicit assignment/rename to the
      name of a deleted person (`assign_person`, the rename-merge helper)
      flips it back to `created` and merges — reusing the reserved name
      is a deliberate user act, like the claim rule.
    - **Hard delete (purge)** — #494, semantics #549: the `Deleted`
      seat's bulk menu and a deleted person's row menu offer
      **Hard delete** (confirmed; the dialog states how many faces
      will be discarded, counted over the persons being purged).
      `hard_delete_persons` takes the `state='deleted'` rows out for
      good and **discards their hidden faces** — `state='discarded'`
      with `person_id` / `provisional_person_id` released before the
      delete (the §4.27/#542 discarded-residue pattern: historical
      `name`/`seq` labels kept invisibly); `person_groups` /
      `person_refcrops` go with the row. Off-line parity:
      `check_consistency.py --purge-deleted` (scripts-design §11).
      The purge makes the deletion final — no unowned visible debris
      is left behind, so the `personless-visible` audit (#542) no
      longer fires from a purge.
    - **Undelete — `Restore Person` (#563)**: the person-row and
      branch-bulk context menus offer **Restore Person** on a scope
      of *only* `state='deleted'` persons (the `Deleted` seat's
      bulk menu included). `restore_persons` flips those rows back
      to `created` in one transaction — `person_groups` and
      `person_refcrops` untouched, linked faces visible again with
      their original `person_id`/`link_status` — and the delta
      carries the restored person rows and their face rows. A
      mixed scope keeps the entry gated (the live part's Restore is
      the §4.59 face revert, a different action). Name-assignment
      resurrection above remains as the deliberate merge route.
    - **gui-mock/tests** pin: delete → the person appears under
      `Deleted` with its linked-face count retained, its faces
      vanish from grids/Review, the `v_persons_active` view excludes
      it, assigning its name restores it, and **Restore Person**
      undeletes it with faces, groups and refcrops intact.

61. **Icon & colour language** ⇒ the table below
    is the reference; the GUI follows it exactly:

    | Action | Icon | Entity | Dark-theme hex |
    | --- | --- | --- | --- |
    | Accept | `✓` | `&#10003;` | `#4ADE80` (Soft Emerald Green) |
    | Reject | `✕` | `&#10005;` | `#F87171` (Soft Coral Red) |
    | Delete | `🗑` | `&#128465;` | `#D9534F` (Muted Red, high alert) |
    | Edit | `✎` | `&#9998;` | `#60A5FA` (Sky Blue) |
    | Rematch | `⇄` | `&#8644;` | `#22D3EE` (Soft Cyan) |
    | Cancel | `⊘` | `&#8856;` | `#9CA3AF` (Neutral Cool Gray) |
    | Close | `×` | `&times;` | `#9CA3AF` (Neutral Cool Gray) |

    - **One action, one control**: the table's action glyphs render as
      **icon-only buttons with a descriptive tooltip** (§4.43 wording,
      reference-free) on EVERY surface where the action appears — face
      card, cluster header, rule bar, person tree and detail pane,
      dialog action rows, close/clear controls. The same action never
      renders as text on one surface and an icon on another. Context
      menus are the exception: a menu is a text list, its entries keep
      their words (*Accept*, *Reject*, *Delete*, *Edit…*, *Rematch onto
      known persons*).
    - **Named pane actions keep icon + text** — *✓ Update person* and
      *🗑 Remove person* (§4.38) are named actions, not table buttons;
      Remove person wears the 🗑 delete language (it is a removal —
      soft-deleted and recoverable, §4.60).
    - **Reject vs Delete colour**: Reject (`#F87171`) is the
      recoverable-link language; Delete (`#D9534F` — a muted red, toned
      down from the vivid `#EF4444` so it alerts without shouting)
      is the permanent discard — the two never share a tint (the old
      single danger red conflated them).
    - **Rematch colour**: `#22D3EE` is the proposal/re-scan language —
      the action moves faces but decides nothing, so it must not borrow
      a verdict tint (accept green, reject/delete red) or the edit blue.
      `⇄` (two arrows) reads "re-associate", and is distinct from the
      reload `↻` (top bar) and the stored rotation `⟳/⟲` (§4.32); those
      two are picture/library controls, never a match action.
    - **CSS tokens** (`src/styles.css`): `--ok: #4ADE80`,
      `--reject: #F87171`, `--bad: #D9534F` (the delete language),
      `--edit: #60A5FA`, `--rematch: #22D3EE`, `--cancel: #9CA3AF` —
      the action colours ride on these tokens; the status-colour scheme
      (§4.41) is separate and unchanged.
    - `✕` (reject) vs `×` (close) are visual near-twins BY DESIGN
      (§4.49) — distinct code points, distinct colours, distinct
      positions (verdict actions vs dismissal corners).

62. **Rematch pending faces onto the known persons** ⇒ the `⇄` action
    re-runs the importer's association for a **face scope** against the
    **confirmed corpus of named persons** — the "the reference set grew
    after a legacy harvest" path. Every **provisional or rejected**
    face is in scope, `UnknownN`, named or `RejectedN` (#446, and
    rejected faces since 32.13): the corpus may have grown since the
    roll was imported, so a face already on a named person — or already
    rejected onto a bin — is re-judgeable too. A matched rejected face
    moves onto its target as a **provisional proposal** (un-rejecting
    it); an unmatched rejected face stays rejected on its bin. It
    re-scans; it decides nothing.

    - **The unit is the face.** Each face is scored independently, so
      one `UnknownN` cluster may split across several known persons.
      Rematching a suspicious few without dragging their neighbours
      along is the point of the action.
    - **Eligible faces** (#446, rejected since 32.13): provisional **or
      rejected**, not discarded, owned by an **active** person —
      `UnknownN`, named **or `RejectedN`** — and carrying a usable
      embedding. The reference corpus may have grown since the roll was
      imported, so a face already sitting on a named person (or already
      rejected) is exactly the case worth re-judging; the
      reserved-prefix test is **not** part of eligibility (it stays a
      naming rule, §4.35). Ineligible faces in a mixed scope are
      skipped and never touched; a scope with no eligible face disables
      the entry (it is not an error). An invoke that still computes an
      empty eligible scope — the tree gate counts provisional **and**
      rejected faces, eligibility is judged at click time —
      reports the quiet info toast (*nothing to rematch*) instead of
      doing nothing silently.
    - **Corpus**: the confirmed, not-discarded faces of active named
      persons (`name NOT LIKE 'Unknown%'`) with a usable embedding on
      `MODEL_TAG`, filtered per `(person, description)` to the **top
      `refcrop_n` by detection confidence** (#456 — the importer's
      corpora gate, §4.12). `Unknown…` and Rejected persons are never
      targets, and pending faces never match pending faces.
    - **Detection-side gate — decision (#458)**: rematch does **not**
      apply `det_threshold` to the faces being judged. It has no
      detections: it scores embeddings of faces already stored, whose
      detection quality was gated at import/re-import (§4.12). Adding a
      second gate here would silently make an existing face unassignable
      without correcting any data, so the setting is deliberately
      import/re-import-only; no stored face is deleted or rewritten
      retroactively.
    - **Rule**: a face joins the person of its best-matching confirmed
      face by `cosine` similarity, and moves only at or above
      `settings.cluster_threshold` — the same nearest-neighbour rule
      and default 0.40 as the importer's `associate` (§4.12), the
      person view's clustering and reject re-homing. A missing or
      corrupt vector scores nothing: the face is considered, not
      matched. The settings/tooltip wording names rematch as one of the
      threshold's users, so the two are connected for the user.
    - **Moved faces**: they keep `link_status='provisional'` — the
      match is a proposal, not a verdict; the user still accepts or
      rejects by name. They take the **winning group's description**
      (§4.12 inheritance: a face rematched to `Chris+baby` is prefilled
      `baby`) and the §4.7 gap-proof `seq` in that description group on
      the target. Only provisional or rejected faces are eligible, so
      an accepted (confirmed) face's description is never overwritten.
      A moved rejected face is **un-rejected** by the move
      (`link_status` becomes `provisional`); a bin emptied of its last
      rejected face is swept (§4.27).
      Unmatched faces stay where they are; an emptied `UnknownN` is
      swept (§4.27) — the sweep only reclaims `UnknownN`/`RejectedN`
      shells, so a **named** person emptied of its provisional faces is
      never swept; it keeps its confirmed faces and re-derives its seat.
    - **The no-op** (#446, the §4.47 rule): a face whose best match is the
      person **and** appearance group it already has is already where it
      belongs — it is considered, never counted as `matched`, and its
      `seq`/description are untouched (the move UPDATE would otherwise
      re-number it off `MAX(seq)` — churn on a face nothing moves). A match
      on a *different* group of the same person **is** a real move: the
      face takes that group's description.
    - **Bookkeeping**: the source and target persons re-derive their
      primary face and refcrops, and their status seat (§4.35); the
      command returns the usual `Delta`.
    - **Feedback**: a quiet info toast reports `matched` of
      `considered` and the targets by name (for example *matched 7 of
      12 — Alice 5, Bob 2*), capped at three names then "P persons".
      The selection is neither cleared nor followed, so the page does
      not jump and a bad match stays where the user can act on it.
    - **Revert**: moved faces stay provisional, so Revert (§4.59)
      restores their import-time `UnknownN` link while that cluster
      still exists — the normal face-scoped case. When a whole-cluster
      rematch empties the cluster, the normal sweep applies and Revert
      falls back to a fresh `UnknownN`; exact-cluster undo after an
      emptied cluster is not part of this rule.
    - **Surfaces** (each expands to its own eligible face scope; the
      icon-only ones carry `⇄`, §4.61, context menus the text entry):
      the face card's context menu beside *Revert* (the §4.14
      effective action scope); the bottom rule bar (the selection); the
      cluster header (that sub-cluster only); the person tree row (single
      and multi selection — the pending faces of the selected persons,
      `UnknownN` or named; the entry is offered when **any** targeted
      person holds pending faces, so a mixed multi-selection is not wholly
      greyed out — the action rematches the eligible subset); and the
      person detail pane (a named action beside the person actions).
      The Edit dialog is excluded: its action row is verdicts, not a
      field. Tree branches and the whole `New` seat are deferred until
      the bulk wording and confirmation are settled; the eventual
      branch entry is generic to any branch, since unknown clusters may
      be filed in user groups.
    - **No confirmation dialog and no dry run** in this rule: the
      action is idempotent and reports its counts. It only fixes a face
      that is wrong by ownership; a face that is not a face, or that
      belongs to another unknown person, still needs assign/reject.
63. **Remove & Rematch on the Rolls surfaces** (#449) ⇒ the destructive
    pair shared by Rolls mode's three image surfaces — the path-tree
    branch-header menu (§4.36/§4.39), the right-pane branch thumbnails
    (§4.39) and the full-image view (the image-area menu,
    `imageAreaMenuGroups`, on both full-image surfaces):
    - **Remove — "as if never imported"** ⇒ `remove_images` hard-deletes
      the targeted image rows; `faces` and `image_paths` ride the schema's
      `ON DELETE CASCADE`, so **every** face on every targeted image —
      provisional, confirmed or rejected, detected or created — leaves the
      database. The image **files on disk are never touched**: Remove is a
      database operation, and re-importing the same file later starts
      fresh under the content-hash identity (§4.36). The `imports` run
      rows are kept — the run log is not image data.
    - **The confirmation carries counts** ⇒ Remove always confirms through
      the danger `ConfirmDialog` before the command runs: the exact image
      and face counts, and — explicitly — the number of **confirmed
      (accepted)** faces among them, because an accepted face is removed
      too. Cancelling changes nothing.
    - **Aftermath** ⇒ the usual derived-state machinery rides the write:
      every affected person re-derives its primary face, refcrops and
      seat; an `UnknownN`/`RejectedN` person emptied of its faces is swept
      (§4.27); a **named** person left faceless keeps its seat — the sweep
      is the only reclamation path. The delta carries the removed image
      ids and the cascaded `removedFaces`; the GUI drops those rows
      locally and prunes any selection that referenced them. When the
      removal covers the image the full-image view is showing (the open
      Rolls image or the focus split), the view returns to Rolls browsing
      through the existing return-view machinery (§4.19). A quiet toast
      reports the counts (e.g. *removed 12 images, 34 faces — 4
      accepted*).
    - **Scope — the path tree** ⇒ the branch-header menu gains **Remove…**
      (danger) and **⇄ Rematch**, generic to any branch at any depth. The
      scope is exactly the images the branch's grid lists (§4.39): the
      branch's own listing images, plus the sub-branch images when the
      branch's recursive flag (☑ "Include sub-branch images", §4.39) is
      ticked at event time.
    - **Scope — the thumbnail grid** ⇒ the image menu (`thumbMenuGroups`)
      gains the same two entries over the §4.14 selection scope it already
      uses (the invoked thumb's selection when it is part of it, else just
      that thumb). While browsing a branch, the grid's selection gains the
      keyboard twin of §4.22/#427: **Ctrl-A** selects every thumb the
      branch's grid lists (honouring the ☑ flag — the grid's listing) and
      **Ctrl-U** clears it; Ctrl-click toggles and Shift-click ranges as
      they already do (`imageSelect.ts`).
    - **Scope — the full image** ⇒ the image-area menu gains **Remove…**
      and **⇄ Rematch** for that single image, on both full-image surfaces.
    - **Rematch** ⇒ §4.62 semantics unchanged, scoped to the images in
      play: the eligible pending faces of the scoped images are matched
      against the known corpus at `cluster_threshold`. No confirmation —
      the action is idempotent and reports its counts (§4.62); the quiet
      info toast reports matched/considered. The entry greys out when the
      scope holds no eligible face, and the existing "nothing to rematch"
      toast covers the stale-gate path.

## 5. Related documents

| Document | Contents |
| --- | --- |
| `README.md` | user-facing setup & usage, **Tauri command reference**, **repository layout**, run/build |
| `docs/scripts-design.md` | Python tooling: **§8** legacy harvest (staging DB), **§9** harvest import (staging → copy of `faces.db`) — section numbers shared with this document's § numbering |
| `docs/schema-design.md` | `faces.db` DDL design: tables, identities, state-transition model (§7), version gate, drop & recreate |
| `docs/backend-design.md` | Rust backend architecture: `lib.rs` command surface, `db.rs` data layer, path/env resolution, derived-state maintenance |
| `AGENTS.md` | agent conventions: branching, versioning, testing |

64. **Default face-card order within a section (#467)** ⇒ the
    default order of face cards inside any section/cluster is
    **detection confidence (`faces.confidence`), highest first**, with a
    stable face-id-ascending tie-break (deterministic, no jitter across
    renders). It replaces the snapshot (id) order everywhere a section
    simply used it — the Review groups, the Description groups, the
    Rejected section, the image-detail / film-roll per-person groups and
    the full-image bar's Person-mode face list. Section/cluster order is
    **not** affected: Review keeps the tree display order (#464),
    Status keeps New → Accepted → Rejected (#429). Where a
    section already has an explicit secondary key — Description and
    Status (accuracy, #454) — that key keeps precedence and confidence is the
    deterministic **tie-break below it** (equal scores fall to
    confidence desc, then face id), so the #454 rules are preserved.

Behaviour rules (§4) are normative for every implementation of them —
`src-tauri/src/db.rs`, the scripts and the frontend all follow §4; the
backend and schema documents describe *structure*, not rules, and point
back here where a rule is needed.
