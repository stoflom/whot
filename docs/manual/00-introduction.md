# Chapter 0 — Concepts and first look

Status: current

*What you will learn: the handful of words WhoT uses, and where things live
in the window.*

## 0.1 What WhoT does

WhoT looks through folders of photographs, finds every face on every
picture, and groups the faces that look alike. You then give each group a
name — and from that moment, every picture a person appears in is one click
away. WhoT does not organise or edit your photographs; it remembers who is
in them, and shares that knowledge with the tools that do (Ch. 4).

## 0.2 The four words you need

- **Film roll** — a folder of photographs you bring into WhoT at one time.
- **Face** — one face WhoT has found on one picture.
- **Person** — a name in WhoT's list ("Aunt May"). One person can have many
  faces; a face belongs to exactly one person.
- **Group** — a folder-like home for persons, e.g. `family|Smith`. The `|`
  character separates the levels, so `family|Smith|Marianne` means
  *family → Smith → Marianne*. Groups can nest as deeply as you like.

  While a person is new, WhoT parks them under one of three **status
  branches** in the list: **New** (not yet reviewed), **Accepted**
  (reviewed, not yet filed into a real group) and **Rejected** (the bin —
  see the glossary). You never type these three names yourself; WhoT
  manages them.

  An `UnknownN` name is just WhoT's temporary name for a cluster of faces
  that look alike. An `UnknownN` is a normal person: you can leave it as
  is, give it a real group, accept its faces, or rename it later. The only
  special rule is that you may not give a person a name that starts with
  `Unknown`.

## 0.3 The window at a glance

![WhoT window with the five areas numbered: 1 Top bar, 2 Left pane, 3 Centre pane, 4 Right pane, 5 Rule bar](images/00-window-tour.png)

1. **Top bar** — switch between the three views (**Review**, **Rolls**,
   **Person**), see the database-wide face totals (`★` new, `✓` accepted,
   `✕` rejected), refresh, open the keyboard help (`?`) and the settings
   (⚙).
2. **Left pane** — the list of persons and groups, arranged like folders.
   Type in its filter box to find a person fast. The **All | New |
   Accepted | Rejected** control in its header narrows the person list and
   the face cards shown in the centre grid to that status. It does not
   change the full-size picture overlays or the roll thumbnails, and the
   totals/badges keep showing the real numbers.
3. **Centre pane** — the faces or pictures you are currently working on.
   What it shows depends on the view chosen in the top bar.
4. **Right pane** — everything about the one person you have selected:
   their name, groups, note, representative picture and reference faces.
5. **Rule bar** (bottom) — the buttons that act on whatever faces you have
   selected.

The two dividers between the panes can be dragged to resize them;
double-clicking a divider puts it back.

The panes stay together on the person you are working on: the right pane
describes them, the list on the left scrolls to their row — opening a
collapsed group if they sit inside one — and the centre scrolls to their
faces.

## 0.4 What happens to your photographs

WhoT never edits, moves or renames your picture files. It keeps its own
record of faces, names and groups, and always remembers where each picture
lives. You can open the original picture, or the folder it sits in, from
inside WhoT at any time (Ch. 1.5).

## 0.5 Glossary

- **accept** — mark a face as reviewed and correct ("yes, this is Aunt
  May"). Accepted faces turn their status badge green (✓). You can accept
  an `UnknownN` link as-is when the face is real but its name is not known
  yet — confirm it now and rename the person later. Plain accept also
  confirms a face that sits in the Rejected bin; it is not skipped.
- **assign** — send one or more faces to a person. Assigning a name is the
  same as accepting and naming at once.
- **description** — the short tag string on a face, e.g. `beard|sunglasses`
  (Ch. 1.3).
- **face** — one face WhoT has found on one picture.
- **group** — a folder-like home for persons (`family|Smith`).
- **pending face** — a face not yet accepted or rejected. Pending faces
  show an orange New badge.
- **person** — a named identity one or more faces belong to.
- **primary face** — the one picture that represents a person everywhere
  (star ★).
- **reject** — mark a face's link as rejected and move that face into the
  Rejected bin. Rejecting is offered on faces of a named person: the link
  to that person is set aside (postponed), not deleted, and not a
  judgement that the person is worthless or that the face can never be
  useful. (A face on an `UnknownN` cluster is not offered for rejection —
  it is simply left pending.) You can bring a rejected face back by
  accepting it as-is, assigning it to a person, or reverting it.
- **revert** — undo a rejection. Revert sends a rejected face back to its
  original provisional person and makes it pending (New) again — for when
  the rejection was a mistake and the provisional assignment was right
  after all. It is neither a delete nor an accept.
- **delete / discard** — remove a face as not worth keeping. Unlike
  reject, this is permanent and the face leaves the normal working set.
- **rematch** (`⇄`) — check pending faces again against everyone already
  confirmed, in case the reference set grew since the roll was imported
  (Ch. 1.2). It proposes; it never decides.
- **film roll** — a folder of photographs brought into WhoT at one time.
- **the Rejected bin** — where every rejected face goes. It appears as
  `Rejected…` cluster persons in the list (shown under the **Rejected**
  filter, or **All**). A `Rejected…` bin person is an ordinary person like
  any other — you can rename it, give it a real group, or accept its faces.
  The way out of the bin is to accept the face as-is, assign it to a
  person, or revert it.

---

[Contents](README.md) · [Next: Ch. 1 — A film roll: import, review, edit, export](01-film-roll.md)
