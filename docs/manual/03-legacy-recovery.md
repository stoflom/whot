# Chapter 3 — Recovering legacy data

Status: current

*What you will learn: how to collect the face names you already made in
other programs — digiKam, Lightroom or darktable — and bring them into
WhoT, without risking the work you have already done in WhoT.*

## 3.1 What "legacy data" means

You may already have spent hours tagging faces in another program.
Recovery collects those names and the face positions they mark, and
attaches them to the faces WhoT has found on the same pictures.

Two promises, kept by design:

- Recovery **only reads** the other programs' records — it never changes
  them, and never touches your picture files.
- It **never adds** pictures or faces to WhoT. A picture WhoT has not
  imported cannot receive a recovered name.

## 3.2 The safe two-step pattern

### Step 1 — Collect

WhoT reads the records of each program you point it at — digiKam's face
database, a Lightroom catalogue, darktable's sidecar files — and writes
everything it finds into a private, separate collection file of its own.

1. Open a terminal window (the plain window where commands are typed).
2. Run the collect step once per source, e.g.:

   ```sh
   python3 scripts/harvest_legacy.py --out faces-collected.db \
       --images "/path/to/pictures" \
       --digikam-db "/path/to/digikam4.db" \
       --recognition-db "/path/to/recognition.db"
   ```

   (run it from the WhoT project folder; each source you have — digiKam's
   face database `--digikam-db` and its name file `--recognition-db`,
   `--lightroom-catalog`, darktable sidecars along the `--images` trees —
   is a separate switch, and a switch you leave out simply means "this
   source does not apply to me" or that the standard location applies.)

   (Installed from a package rather than the sources? The tools live
   under `/usr/lib/whot/scripts/` with `.deb`/`.rpm` — run them from any
   folder with that full path. The AppImage carries them inside the
   image; for terminal use there, extract it or keep the sources as
   well — Ch. 6.)

3. **When pictures cannot be found**, write a small *path map* file — a
   plain text list that says where things were then versus where they are
   now, one rule per line:

   ```text
   # where it was then          = where it is now
   D:/images/PicFiles           = /media/usb/PicFiles
   ```

   and hand the file to the collect step with `--path-map yourmap.txt`.
   Old drive letters pointing at today's external drives are the normal
   case. Lines starting with `!` deliberately switch a whole subtree off.

4. Re-run the collect step as often as needed: a fresh run starts over —
   give it a new collection file, or remove the old one — while the
   resume switch (`--resume`, added to the same command) keeps the last
   collection and fills in only what it missed. If a large share of the
   pictures still cannot be found, the run ends with a loud warning
   naming the locations it could not map — extend the path map and go
   again.

### Step 2 — Try on a copy

The second step matches the collected names against WhoT's own faces — but
it works on a **copy** of WhoT's records. Your real records are never
written to.

1. **Rehearse first**, with a switch that shows what would happen:

   ```sh
   python3 scripts/import_harvested.py faces-collected.db --dry-run
   ```

   The summary tells you how much of the collection could actually be
   matched (`usable faces N/M (P%)`), with a sample of the pictures that
   could not be matched named on screen by their full path — the complete
   list is in the report file written beside the copy. Hunt down the
   stragglers, extend the path map, collect again.

2. **Run it for real** (same command without the rehearsal switch). It
   produces a new dated copy of WhoT's records with the old names
   attached, plus the matching log. Matching is strict: a face is claimed
   only when the recovered position clearly overlaps WhoT's own face on
   the same picture.

## 3.3 Looking at the result, and deciding

1. Point the app at the new copy (the manual for your setup explains the
   switch — or symlink the copy over the app's record file) and open WhoT.
2. The recovered names arrive **pending**, like any new work: spot-check
   the persons and confirm them in Review as usual.

   <!-- screenshot: the recovered persons arriving pending, to spot-check in Review — tracked by #419 -->

3. **Happy** → keep the copy: leave the app pointed at it (or move it into
   place after backing up the original).
4. **Not happy** → point the app back at the original and delete the copy.
   Nothing else remembers it.

## 3.4 Good to know

- **Repeating is normal and safe**: applying the same collection twice
  does not create duplicate people — the second run recognises its own
  earlier work and changes nothing.
- Where a recovered person is new, WhoT creates them; where the name
  matches someone already in WhoT, the faces join that person.
- Every recovered link arrives pending — nothing is ever confirmed behind
  your back.
- Before pointing the pattern at your whole archive, try it on a small
  practice set: WhoT ships a hand-picked sample folder with real legacy
  data for exactly this (ask the person who set up your copy, or see the
  project README's *archive fixture*).

---

[← Previous: Ch. 2 — Re-importing a film roll](02-reimport.md) · [Contents](README.md) · [Next: Ch. 4 — Sharing your data](04-sharing.md)
