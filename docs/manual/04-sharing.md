# Chapter 4 — Sharing your data: darktable, digiKam, Lightroom and Lap

Status: current (§4.3 preliminary — the `lap` scripts live in a separate
workspace).

*What you will learn: how the face knowledge you built in WhoT travels to
the applications you use for managing your picture collection.*

## 4.1 What is shared, and what is not

- What travels: the persons you have named, the groups they live in, and
  the faces they own (descriptions included — see Ch. 1.3).
- What never travels: nothing is removed or changed in WhoT, and your
  picture files are never rewritten. Sharing only *adds* information
  somewhere else for another application to read.
- General rule: each sharing step produces its own output, and running it
  again is safe — it updates what was written before instead of duplicating
  it.
- Placeholder names (`Unknown1`, …) and the Rejected bin never travel:
  they carry no real identity yet.

## 4.2 Sharing with darktable, digiKam and Lightroom

Many picture programs keep extra facts about a photograph in a small
companion file beside the picture — its **sidecar file** — and that file
travels with the photo. WhoT writes its face knowledge into those
companion files, so darktable, digiKam and Lightroom pick the names up as
if you had tagged the faces there yourself. Your picture files themselves
are never touched, and WhoT's own records are only ever read.

**What arrives in the sidecar files:**

- The person names, organised the same way as in WhoT — under a `People`
  branch that mirrors your groups, e.g. `People|family|Smith|John Smith`.
  `--tag-root` renames that top branch; keep the default `People`, because
  the recovery described in Ch. 3 only looks under `People`.
- The face rectangles, so the app knows where each person is in the
  picture.
- Only faces you have accepted travel, and only under a real person's
  name: placeholder names (`Unknown1`, …) and the Rejected bin never leave
  WhoT, and a picture with no accepted named face is skipped and reported.
- `--strict` narrows it further: only persons with no undecided faces left
  travel at all, so a person you are still reviewing stays out entirely.

**Rehearse first** — from the WhoT folder, this reports exactly what would
change and writes nothing:

```sh
python3 scripts/write_sidecars.py --style darktable --dry-run ~/Pictures/2026
```

Then run it for real (the same command without `--dry-run`). Point it at a
folder, a single picture, or an existing sidecar file; add `--recursive` to
walk subfolders. If you use more than one of these programs, repeat
`--style` in the same command (e.g. `--style darktable --style lightroom`)
to write both dialects in one run.

(Installed from a package rather than the sources? The writer lives under
`/usr/lib/whot/scripts/` with `.deb`/`.rpm` — run it from any folder with
that full path. The AppImage carries it inside the image; for terminal
use there, extract it or keep the sources as well — Ch. 6.)

**Sidecar file names per app:**

| App | Name it creates | Example |
| --- | --- | --- |
| Lightroom | bare stem | `IMG_0001.xmp` |
| darktable | full name + `.xmp` | `IMG_0001.CR3.xmp` |
| digiKam | full name + `.xmp` | `IMG_0001.CR3.xmp` |

`--style` must be given (`lightroom`, `darktable` or `digikam`) and is
never guessed, because writing the wrong dialect is the expensive mistake.
If a sidecar already exists under either name, that file is used as-is.
digiKam has a setting ("compatible with commercial programs") that switches
its sidecar naming to the bare stem — if you use that setting, choose
`--style lightroom` so the names match.

**What is protected:**

- Your picture files are never modified; the sidecar file is the only
  thing written.
- Everything already in the sidecar that is not WhoT's face data — your
  other tags, ratings, camera data, notes — is left exactly as it was.
- A sidecar that already carries face data is skipped, not overwritten;
  `--force` updates it anyway.
- Before an existing sidecar is written, a copy is kept beside it as
  `<sidecar>.orig`. If that name is already taken — for instance by an
  original sidecar you saved yourself — the next free name (`.orig1`,
  `.orig2`, …) is used, so nothing you already have is ever overwritten.
  `--no-backup` skips this.
- Running it again is safe: unchanged pictures are reported `up-to-date`
  and nothing is rewritten.

**Checking the result:**

- `--check` verifies existing sidecars against WhoT's records without
  writing anything:

  ```sh
  python3 scripts/write_sidecars.py --style darktable --check ~/Pictures/2026
  ```

- Add `--verify` to a real run for an extra guarantee that nothing outside
  the face data changed.

**Good to know:**

- **Lightroom reads sidecars only when you ask it to** — import, or
  *Metadata → Read Metadata from File*. It does not watch files live, and
  recent Lightroom versions do not write sidecar files by default.
- darktable and digiKam read the sidecar when they load the picture.
- A picture is only written if it is imported in WhoT and its content
  still matches WhoT's record — a sidecar carrying a different photo's
  identity line is skipped and reported.
- The writer needs two small standard tools, `exiv2` and `b3sum`; if one
  is missing it stops before writing anything and says which one.

![Terminal report from write_sidecars.py --check: one "ok" line per picture, then "summary: ok=14"](images/04-sidecar-report.png)

## 4.3 Sharing with Lap
*(preliminary — the scripts live in the separate `lap` workspace, and the
steps below should be re-checked once they are finalised)*

Lap keeps a library file of its own. WhoT never writes into Lap's original
file — instead it makes a **dated copy** of Lap's library (e.g.
`lap-20261116-103000.db`) and brings your face knowledge into that copy.

1. Open a terminal window and go to the folder where the Lap tools live
   (`lap/scripts`).
2. **Rehearse first** — this shows exactly what would change and writes
   nothing at all:

   ```sh
   python3 import_person_faces.py --dry-run
   ```

3. Run it for real (same command without `--dry-run`). It reads WhoT's
   records strictly read-only, makes the dated copy, and fills it in.

**What arrives in Lap:**

- Every person you have named who actually appears on a picture Lap knows
  about, matched to Lap's pictures **by the pictures' content, not by
  their file names** — a file that merely has the right name is skipped
  and reported, never filled with the wrong face.
- The person's groups arrive as tags under Lap's People group, e.g.
  `People|family|Smith`. A person filed nowhere gets a plain
  `People|<name>` tag.
- The face positions arrive with the pictures, so Lap shows the same face
  rectangles WhoT showed you.

**What is protected:**

- WhoT's own records are only ever read.
- Lap's original library file is never written; the copy is a new file
  beside it (or wherever the tools are configured to put it).
- Persons already present in Lap (matched by name, ignoring
  capitalisation) are updated, not duplicated.

**Good to know:**

- Where a picture cannot be matched in Lap at all, neither it nor any
  person seen only on it is imported — nothing half-fills.
- Each run produces a fresh dated copy, so experimenting is free: point
  Lap at the newest copy, and delete the ones you no longer want.
- For Lap to match pictures by content, Lap's own duplicate scan should
  have run once (that is what populates its content list).

<!-- screenshot: pointing Lap at the shared dated copy — tracked by #419 -->

---

[← Previous: Ch. 3 — Recovering legacy data](03-legacy-recovery.md) · [Contents](README.md) · [Next: Ch. 5 — Reference](05-reference.md)
