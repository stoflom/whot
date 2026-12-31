# Chapter 1 — A film roll: import, review, edit, export

Status: current

*What you will learn: the full life of one film roll — bringing it in,
naming its faces, touching up your work, and taking results out.*

## 1.1 Importing a roll

A film roll is any folder of photographs — a camera card's worth, a year of
phone pictures, a scanned archive. WhoT looks at every picture in the
folder, finds the faces, and groups the ones that look alike.

1. Open the **Rolls** view in the top bar.
2. In the path box at the top of the centre pane, type the folder's path —
   or click **browse…** and pick the folder.
3. Because the folder is not in WhoT yet, the **import pane** opens on the
   right.
4. Look over the options (their defaults are sensible):
   - `--recursive` (ticked) — pictures in sub-folders are included too.
   - `--all` — also import pictures in which no face is found.
   - `--dry-run` — a rehearsal: WhoT reports what it *would* do and writes
     nothing.
   - `--threshold` — how alike two faces must look before WhoT calls them
     the same person. Leave it at the default unless a roll groups faces
     badly.
   - `--det-threshold` — how sure the face finder must be before it counts
     something as a face at all. Leave it at the default unless a roll
     picks up non-faces.
   - `--gpu` — run the face finder on the computer's graphics card instead
     of the processor. The processor is the safe default; leave it as is
     unless you have a reason to change it.
5. Click **start**. The pane shows the progress, picture by picture, and a
   final summary.

**Good to know**

- The import runs alongside the app: you can keep reviewing, close the
  pane (×) or even switch views — the import carries on, and one run at a
  time is the limit. **stop** cancels the run in progress.
- When the run finishes, the new faces appear in the rolls tree and under
  Review. If it fails, the captured output stays on screen — select and
  copy the text for filing a problem report.
- First time ever: WhoT shows a *No database yet* dialog. **Open import
  pane** lets you pick your first folder in the same flow — WhoT creates
  its record store and imports the roll in one go.
- Faces arrive grouped as `Unknown1`, `Unknown2`, … and are parked under
  the **New** branch, waiting for review.
- Import never writes to your picture files.

![The import roll pane mid-import, with the log filling in and the stop button available](images/01-import-pane-mid-import.png)

## 1.2 Reviewing the faces

Reviewing means deciding, face by face, one of three things: **accept**
("this link is correct"), **reject** ("this link is wrong / not this
person"), or **assign** ("this belongs to that person"). **Delete** is
separate: use it only when a face is not worth keeping.

Click **Review** in the top bar. WhoT shows the pending faces grouped by
their `Unknown…` groups, each with a select-all box and its face count.
Review always shows the **New** (pending) faces — that is what Review is.
Switching to Review also sets the status filter to **New** automatically.
The way out of Review is choosing **Rolls** or **Person** in the top bar;
picking **All**, **Accepted** or **Rejected** in the status filter asks
whether to switch to Person mode instead (Ch. 5.7).

**Naming a group** (the normal flow — this accepts and names in one step):

1. Tick the group's faces (or use the header's select-all box).
2. Click the **✎** edit button in the group header or the rule bar.
3. Type the person's name. WhoT suggests names you have used before —
   picking a suggestion sends the faces to that existing person.
4. Optionally type a **Person group** path, e.g. `family|Smith`.
5. Click **Accept** (the dialog's Accept commits what you typed and accepts
   the faces).

**Accepting without a name**: select faces and click the **✓** Accept button in the
rule bar (or press `A`). The faces become accepted but stay with the same
person (often an `UnknownN` cluster). WhoT does not rename that person and
does not move the faces to someone else. An `UnknownN` is a normal person:
you can give it a real group, accept some or all of its faces, or rename it
later. Plain accept also confirms a face that sits in the Rejected bin —
it is not skipped.

**Rematching against people you have named since**: if faces were imported
before you named someone (a legacy harvest, or a later naming round), their
pending faces can be checked again against everyone already confirmed —
including faces that already sit on a person you named, since the reference
set may have grown since the roll was imported. Right-click the person row or a face card, or select
faces and use the rule bar, the cluster header or the person pane, and
choose **Rematch pending faces onto known persons** (`⇄`). A face that
now clearly matches a named person moves there but stays pending, so you
still confirm it in Review; it also takes the description of the group it
matched into (a face rematched into a `beard` group arrives tagged
`beard`). Faces you already confirmed are never re-matched, so their
descriptions never change. A face that matches nobody — or that is not
really a face, or belongs to another unknown person — stays where it was.
A face that already sits on the very person and group it matched is left
untouched rather than re-numbered.

**Rejecting**: select faces and click the **✕** Reject button (or press `R`).
✕ is offered on faces of a named person — it sets that face-person link
aside (postponed), not deleted. A face on an `UnknownN` cluster is not
offered for rejection; it is simply left pending (New) by default. Rejected
faces move to the **Rejected bin**; the tree lists those `Rejected…`
cluster persons under **All** or the **Rejected** filter, and the `✕` total
in the top bar counts them. Rejecting does not mean the person is bad and
it does not mean the face is worthless. Rejecting is safe — it does not
delete the face.

**The way back from the bin.** Set the tree's status filter to **Rejected**
and select the faces. There are three ways back:

- **✓ Accept** confirms a rejected face as-is — it stays with its current
  person and becomes accepted. Use it when the link was actually fine.
- **Assign** moves the faces to a named person — a `Rejected…` bin person
  is an ordinary person you can rename, or use **Edit…** to assign the
  faces to someone. The faces move out of the bin to that person.
- **Revert** undoes the rejection: the face returns to its original
  provisional person and is pending (New) again, for when the rejection
  was a mistake.

**Deleting / discarding**: use **🗑** only when a face is not worth keeping.
Delete is permanent and is different from reject: reject keeps the face in
the Rejected bin so it can be brought back later (accepted, assigned, or
reverted).

**Good to know**

- Accepting a whole group by naming it is the same as reviewing each face
  by hand — only much faster.
- The tree's status filter (`All | New | Accepted | Rejected`) narrows
  the person list on the left and the face cards in the center grid —
  under `New`/`Accepted`/`Rejected` only cards of that status appear.
  It does not change full-size picture overlays or roll thumbnails.
  Set it back to `All` to show everyone and every face again.
- WhoT marks the moment your changes become visible on screen before the
  record is written; if a change fails, it is rolled back and an error
  toast appears.
- Keyboard: `A` accepts and `R` rejects the selection, `Space` ticks the
  card under the mouse, `Ctrl-A` selects all cards in the current view
  (in a full image it selects the faces shown by the current status
  filter), `Ctrl-U` clears the selection, `←`/`→` step between persons.
  The step follows the order of the person list on the left and skips
  anyone with nothing pending, so it always lands on a group of faces you
  can act on; the picture list scrolls to that group and the left list
  follows it, opening a collapsed group if the person sits inside one. The
  `?` button lists all shortcuts.

![Review view with a pending Unknown4 group: its select-all box, the face, and the Accept, reject and delete actions](images/01-review-pending-group.png)

## 1.3 Editing your work

**Renaming a person**: double-click the person's row in the left pane and
type the new name (Enter commits, Esc cancels), or edit the **Name** field
in the right pane. If the new name is already taken by another person, the
two are merged — the faces join the existing person.

**Moving a person to another group**: drag the person's row onto a group in
the left pane; or right-click the row and choose **Move to group…** (this
replaces their group). **Add group…** in the same menu adds an *additional*
group — a person may live under several.

**Describing a face** — a face can carry a short description made of
descriptors such as "beard" and "sunglasses":

> A face can have a description consisting of a string of descriptors like,
> "beard" and "sunglasses", separated by a `|`, e.g. "baby",
> "beard|sunglasses|cap". The `|` is reserved exclusively for this purpose
> and can therefore not be used as part of a descriptor.

1. Select the face(s) and open the **✎** edit button.
2. In **Face description**, type the tags separated by `|`. WhoT suggests
   tags you have used before and completes them.
3. **Apply** previews the change on the cards; **Accept** makes it
   permanent; **Undo** throws the preview away.

Tip: starting the field with `|` *adds* tags instead of replacing —
typing `|beard` on a face that already says `baby` makes it
`baby|beard`. WhoT never creates duplicates.

**Choosing a person's representative picture**: on a face card, click
**★ set as primary**. WhoT also keeps a small set of **reference faces**
per person and per appearance automatically; pin any face to the set with
**◈ add as reference**.

**Rotating and flipping**: use ⟲ / ⟳ on a card (correct one face crop)
or on a full image (turns the whole picture, together with its face
rectangles). ↔ / ↕ on a full image mirror it left-right / top-bottom —
every face crop mirrors with it, and pressing one of each mirrors both
ways. The rotation and the flip stick.

**Merging two persons who turned out to be the same**: select them in the
left pane (Ctrl-click), drag onto the person to keep, and confirm in the
dialog WhoT shows. Merging **cannot be undone** — the faces join the target
and the empty shells disappear — which is why WhoT always asks first.

**Removing images**: right-click a branch in the rolls tree, a thumbnail in
the right pane, or a picture in the full-size view and choose **Remove…**.
WhoT asks first and names the exact counts — the images, and every face
that leaves the database with them, accepted faces called out
explicitly. Removal is final: the images go "as if never imported" and
cannot be undone — only the picture files on your disk stay. To remove
several at once, select them first: click, Ctrl-click or Shift-click the
thumbnails; `Ctrl-A` selects all pictures of the branch, `Ctrl-U` clears
the selection. The same menus carry **⇄ Rematch onto known persons** —
the pending faces of the selection (or of a whole branch, sub-branches
included when its *Include sub-branch images* is ticked) are checked
again against everyone you have named since.

![The Edit dialog with Name, Groups, Face description and Note fields, the Card, Group and Selection scope choices, and the action buttons](images/01-edit-dialog.png)

## 1.4 Fixing groups

- **Create**: right-click a person row → **Add group…** and type a new
  path (e.g. `friends|college`). The group exists as soon as a person is
  in it.
- **Rename or move a group**: right-click the group branch →
  **Rename/move group…**. Every person inside moves with it.
- **Delete a group**: right-click the branch → **Delete group** (WhoT
  asks to confirm). The persons fall back to their status branch
  (New/Accepted) — nobody is lost, but they are no longer filed, so re-group
  them as needed.
- **Act on a whole branch**: right-click a branch — or a status branch
  like **New** — to act on **every person under it** at once:
  **Rematch N persons onto known persons**, **Move N persons to
  group…**, **Add group to N persons…**, **Merge N persons into…**,
  **Rename N persons to…** and **Remove all persons in this branch**
  (WhoT asks to confirm). The bulk entries grey out when the branch
  holds a person WhoT will not touch (the rejected-cluster family or
  deleted persons).
- **Tidy up near-identical names**: click the **⧉** button at the top of
  the left pane. WhoT lists sets of names that look alike (case
  variants, "Smith" vs "Smith 2", small typos), with the evidence for each.
  Tick the ones that are the same person and merge them into one — again
  with a confirmation, because merging cannot be undone.

## 1.5 Exporting what you made

**The annotated full-size view**: double-click any face card or thumbnail
and the full picture opens with a rectangle around every visible face,
labelled with the person's name. Double-clicking a face card also selects
that face — the horizontal strip of the image's face cards below the
picture scrolls to that card — and the right pane shows the person the
face belongs to. Hover a rectangle
to find its card; click a rectangle to select that face. Close with
**← person** or `Esc` — the right pane comes back to the person you were
working on when the image opened.

**Stepping through a roll**: with a full image open, the bar above it
shows `‹ n/m images ›` — the arrows (or the `←`/`→` keys) walk through
the pictures of the folder that picture belongs to. It works the same
way from a face card in Review or Person: the count always describes
pictures, never faces, and the person you are working on does not
change which pictures you step through.

**Saving an annotated picture**: click **⤓** (or right-click the image →
**Export annotated image…**). Choose file type (PNG/JPEG/WebP), size, and
where to save; the exported file is the picture exactly as you see it,
rectangles and names baked in. **open in the image viewer after export**
shows the result in your image viewer immediately.

**A numbered copy**: tick **number the rectangles and add a name legend at
the bottom** to number the faces 1…N instead of printing their names on
the picture — the numbers run in reading order, top to bottom, left to
right. A legend beneath the photo maps each number to the person's name,
with the rectangle's status colour as a swatch. The legend sits *below* the
picture — it never covers a face — and leaving the tick box off keeps the
export exactly as you see it in the viewer.

**Opening the original**: right-click a face card or image →
**Open in system viewer** opens the original picture; **Open roll path**
shows its folder in the file manager.

What you have built also travels outward — to darktable, digiKam or Lap —
without touching your photographs. That is Chapter 4.

![The Export annotated image dialog with "number the rectangles and add a name legend at the bottom" ticked, over the annotated full-size view](images/01-export-numbered-legend.png)

---

[← Previous: Ch. 0 — Concepts and first look](00-introduction.md) · [Contents](README.md) · [Next: Ch. 2 — Re-importing a film roll](02-reimport.md)
