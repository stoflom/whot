# WhoT Sidecar Design — writing face knowledge to XMP sidecars

**Version: 1.5**

Revision history lives in the GitHub issues (tracked by #420; this revision
by #421); the version above is bumped with every change and referenced in
the closing comment of the issue(s) it implements.

This document describes the current designed behaviour only.

Covered here:

| Script | Section | What it does |
| --- | --- | --- |
| `scripts/write_sidecars.py` | §1–§11 | write WhoT's accepted face knowledge into the XMP sidecars that darktable, digiKam and Lightroom read |

The writer is a **sharing tool**: it moves knowledge WhoT already has
(persons, groups, face rectangles) *out* to the picture companion files. It
is the write-side mirror of the harvester (`scripts/harvest_legacy.py`,
scripts-design §8): same dialects, opposite direction. Nothing about WhoT
changes; the picture files themselves are never rewritten.

---

## §1 Scope and canonical vocabulary

- **Styles** — the three sidecar dialects the writer can target, named by
  their canonical lowercase names: `lightroom`, `darktable`, `digikam`.
  A run targets one or more styles (`--style`, mandatory, repeatable).
  "Style" fixes the field set and the sidecar file naming (§7).
- **Tag root** — the hierarchy root the person tags sit under, default
  `People`, configurable with `--tag-root` (§5.2).
- **Tools** — the writer is a standalone Python script that drives two
  external tools and never edits XML or image bytes itself:
  - **exiv2** (≥ 0.27, the same library darktable and digiKam use) does
    every sidecar write and every sidecar read-back (§8).
  - **b3sum** does the BLAKE3 content hashing (§4), the same tool and
    identifier format as `../darktable/add_content_hash.py` / HASH.md.
  Both are checked up front; a missing tool is a usage error (exit 2).
- **Loose coupling** — the script has no dependency on darktable, digiKam,
  Lightroom or any external workspace. It reads `faces.db` (read-only) and
  the picture tree, and writes only sidecar files.

## §2 Invariants

The writer's safety contract. Code, tests and comments cite these.

- **W1 — exiv2 does the writing.** The script never hand-edits XMP text and
  never serialises XML itself. It computes *what* to write and delegates
  every write to the exiv2 CLI (§8). No shortcuts: the same code path
  darktable and digiKam use writes the sidecars.
- **W2 — field whitelist.** The writer may modify only:
  `Xmp.lr.hierarchicalSubject`, `Xmp.mwg-rs.Regions` (and the namespace
  declarations they need), plus, for the `lightroom` style only,
  `Xmp.Iptc4xmpExt.PersonInImage` (§7). Everything else is
  protected: `darktable:history`, `darktable:colorlabels`, `acdsee:notes`
  (the hash line — read, never written), `dc.subject` (§8 finding: exiv2
  cannot write it reliably in sidecars), `crs:*`, IPTC, EXIF, GPS, and all
  other fields pass through untouched.
- **W3 — no write on tool failure.** If exiv2 reports failure for a file,
  that file counts as an error and nothing further is attempted for it.
- **W4 — backup before write, never clobber.** By default the existing
  sidecar is preserved immediately before the write (§9.2) as the first
  **free** name in `<sidecar>.orig`, `<sidecar>.orig1`, `<sidecar>.orig2`,
  … — an existing file is never overwritten. Rationale: a `.orig` may be a
  file the user saved themselves (e.g. an original Lightroom sidecar kept
  before opening the picture in darktable); clobbering it would be data
  loss. `--no-backup` opts out. Backups are only ever written, never read,
  and never deleted by WhoT.
- **W5 — idempotence.** Re-running changes nothing when a sidecar already
  holds exactly what the writer would write: counted `up-to-date`, no write,
  no backup, mtime preserved.
- **W6 — minimal skeleton with verified URIs.** When no sidecar exists, the
  script creates one containing only the fields it writes, using the
  namespace URIs verified in §7.4. This is the single case where the script
  itself writes text; the content is a fixed skeleton, never a synthesis of
  another app's output. (The skeleton in `scripts/legacy/update_sidecar.py`
  has fabricated URIs and must not be reused.)
- **W7 — verify-after-write, two tiers.** exiv2 can exit 0 even when it
  fails to encode (observed during the §8 tool gate), so exit codes are not
  trusted — every write is verified by reading the file back:
  - **always**: the file must re-parse as well-formed XML and the whitelisted
    fields must hold exactly what was written;
  - **`--verify`**: additionally, every non-whitelisted field must match the
    pre-write snapshot (semantic preservation). A failed verification is an
    error; the `.orig` backup is the user's fallback (the writer never
    auto-restores).

## §3 Inputs: path spec, styles, recursion

```
write_sidecars.py [OPTIONS] PATH [PATH ...]
```

- **PATH** may be:
  - a **directory** — processed non-recursively by default (its immediate
    children only); `--recursive` walks subdirectories. Non-recursive is the
    deliberate default: a mistyped path must not sweep a multi-TB tree. A
    directory with no candidates at its top level reports
    "nothing to do here — pass `--recursive` to descend" instead of failing.
  - an **image file** — its sidecar name is derived per the style rules (§7.2).
  - a **sidecar file** (`*.xmp`) — its companion image is resolved from the
    name: `<image.ext>.xmp` resolves exactly; a bare-stem `basename.xmp`
    resolves to the unique image file with that stem, and is skipped as
    `ambiguous` when several extensions match (e.g. `IMG_0001.jpg` and
    `IMG_0001.CR3`) or `missing` when none does.
- **`--style` is mandatory and repeatable** — at least one of
  `lightroom|darktable|digikam`; repeats allow several styles in one run.
  Writing the wrong dialect is the expensive mistake, so it is never
  defaulted. When styles disagree on sidecar naming (§7.2) and no sidecar
  exists yet, the **first style given on the command line** decides the
  naming.
- **`faces.db` is read-only** — opened `mode=ro`; the writer never touches
  WhoT's database. Picture files are never modified (hashing is a read).
  A directory that cannot be written (e.g. a read-only archive mount) is
  skipped with a report, never retried or forced.

## §4 Identity and the hash protocol

Image identity in WhoT is the **BLAKE3 content hash** (`images.content_hash`,
schema-design §2). The writer identifies images by content, not by path:

1. Every candidate image file is hashed with **b3sum** (batched, like
   `add_content_hash.py`).
2. The hash is looked up in `images` by `content_hash`. **No row ⇒ the image
   is not imported in WhoT ⇒ skipped** (`not-imported`). The picture's path
   is used only to locate the sidecar — never as identity.
3. If the sidecar carries a hash line — `hash:<hex>` on its own line inside
   `acdsee:notes` (the identifier format of HASH.md / `add_content_hash.py`,
   namespace `http://ns.acdsee.com/iptc/1.0/`) — it must equal WhoT's
   `content_hash`; a mismatch skips the file (`hash-mismatch`).
4. If the sidecar has no hash line, the computed hash *is* the identity check
   (step 1–2 already proved the file on disk matches the imported image).
5. The hash line is **read-only** for the writer (W2): it is never added,
   replaced or removed — stamping hashes is `add_content_hash.py`'s job.

Multiple paths with identical content (duplicates) each get their own
sidecar, all carrying the same face knowledge.

## §5 What travels: the Accepted gate, hierarchy, faces

### §5.1 The Accepted gate (critical)

**Only accepted faces travel** (manual Ch. 4 §4.1). A face is shared only if
all of:

- `faces.person_id` is non-NULL and `faces.link_status = 'confirmed'`
  (provisional links and rejected links never travel — even within an
  otherwise eligible image);
- `faces.state != 'discarded'`;
- its person is **not a placeholder**: the `Unknown*` prefix rule (schema
  §4.35) excludes `UnknownN`; the `Rejected` name and the `RejectedN` family
  are excluded — matched case-insensitively as `rejected` + all digits
  (the canonical family matcher, #504; a literal `RejectedN%` SQL pattern
  would miss `Rejected1`); the person's `state != 'deleted'`.

**Image gate (default):** an image is eligible when it carries at least one
face passing the face gate; its eligible faces are then written, and the
persons/groups behind those faces travel with them. A person with provisional
faces elsewhere still travels for their confirmed faces here.

**`--strict` (opt-in):** the person must additionally sit in the **Accepted
seat** — state-derived per schema §4.35 (the derivation `db.rs` uses: any
face with `person_id = <person>` and `link_status = 'provisional'` ⇒ `New`,
else `Accepted`) — and the image gate counts only faces passing both gates.
Use it when only fully-accepted persons may appear anywhere.

Placeholder names and the Rejected bin carry no real identity and never
appear in a sidecar in either mode.

### §5.2 Hierarchy placement

Each shared person is seated as one hierarchical tag path:

```
<tag-root>|<group path>|<person name>
```

- `<tag-root>` defaults to `People` (`--tag-root` overrides it). **Round-trip
  caveat:** `harvest_legacy.py` reads only `People|`-rooted paths
  (`sidecar_people_paths`, scripts-design §8) — a custom tag root is still
  perfectly readable by darktable, digiKam and Lightroom (the root is
  arbitrary in all three), but WhoT's own harvester will not pick it back
  up. The default keeps the write→harvest round-trip contract intact.
- `<group path>` is the person's **first group row by rowid** in
  `person_groups` (assignment order), used as stored — group paths sit above
  the person and do not contain the person's name (e.g. person
  "Albie Otte" in group path `Familie|Otte`). A leading `People|` on a
  stored path is stripped before composition so the root is never doubled.
- **System seat paths are excluded** from placement: `New`, `Accepted`,
  `Rejected`, the `RejectedN` family, `Ungrouped` and `Unknown` are
  writer-owned status seats (schema §4.35), never group placement.
- A person with no remaining group row is seated directly under the root:
  `<tag-root>|<person name>`.

### §5.3 Face rectangles

Every shared face becomes one MWG-RS region: `mwg-rs:Name` = person name,
`mwg-rs:Type` = `Face`, geometry per §6. The region set is the person's face
set on that image — one region per shared face, duplicates impossible
(face identity is the rectangle, schema §3).

## §6 Coordinate and rotation contract

WhoT decodes with EXIF orientation applied (`scripts/import_roll.py` §4.29),
so `images.width/height` and the face rectangles are in the **display**
space. The XMP ecosystem writes regions in the **stored** space: readers
(Lightroom, digiKam, PhotoPrism, jAlbum) re-apply the orientation themselves
— a region written in display space would be rotated twice. Therefore:

- `mwg-rs:AppliedToDimensions` (`stDim:w/h`, `stDim:unit=pixel`) carries the
  **stored** pixel dimensions, read from the file header.
- Each display rectangle is mapped back to stored space by the **inverse of
  the orientation mapping** in `import_roll.py` §4.29 (the same mapping as
  Pillow's `ImageOps.exif_transpose`, orientations 1–8 including the flip
  cases). An axis-aligned rectangle stays axis-aligned under all eight
  orientations; the mapping is exact, no approximation.
- `mwg-rs:Area` (`stArea:x/y/w/h`, `stArea:unit=normalized`) is **centre-based**
  per the MWG Regions spec: `x = (x' + w'/2) / W_stored`, likewise `y`;
  `w/h` divided by the stored dimensions.
- The orientation used for the mapping is the file's own EXIF Orientation
  tag (header read only, like the harvester's H3 gate — pixels are never
  decoded).

## §7 XMP dialect and per-style behaviour

### §7.1 Fields written

| Field | All styles | Content |
| --- | --- | --- |
| `Xmp.lr.hierarchicalSubject` | ✓ | the full `tag-root\|…\|person` paths (§5.2) |
| `Xmp.mwg-rs.Regions` | ✓ | one `Face` region per shared face (§5.3, §6) |
| `Xmp.Iptc4xmpExt.PersonInImage` | lightroom only | the person names (Lightroom's convention) |

`Xmp.dc.subject` is **not** written (§8 finding): exiv2 cannot write it
reliably in sidecars that already carry keywords, and readers treat it as
flat keywords — pipe-rooted paths would pollute darktable/digiKam keyword
lists. It is protected like the other non-whitelist fields.

Merge semantics: hierarchical paths are **merged** — existing entries outside
the tag root are kept, whot's paths are added without duplication
(W5 idempotence depends on this). Existing `mwg-rs` regions are left alone
unless `--force` (§9.1).

### §7.2 Sidecar naming per style

| Style | Naming | Example |
| --- | --- | --- |
| `lightroom` | bare stem | `IMG_0001.xmp` |
| `darktable` | full name + `.xmp` | `IMG_0001.CR3.xmp` |
| `digikam` | full name + `.xmp` (digiKam's default; its "compatible with commercial programs" setting switches to the bare stem — the manual documents matching them) | `IMG_0001.CR3.xmp` |

**Detection takes precedence:** if a sidecar already exists for the image
under either naming, it is used as-is. Creation naming follows the style
rules above (first `--style` on the command line when they disagree).

### §7.3 Lightroom honesty

Lightroom reads sidecars only at import or on an explicit
"Read Metadata from File" — it does not watch them live, and recent
Lightroom versions do not write XMP by default. The manual must state this;
the writer cannot make Lightroom pick names up any other way.

### §7.4 Skeleton namespace URIs (W6)

The created skeleton declares exactly:

| Prefix | URI |
| --- | --- |
| `x` | `adobe:ns:meta/` |
| `rdf` | `http://www.w3.org/1999/02/22-rdf-syntax-ns#` |
| `dc` | `http://purl.org/dc/elements/1.1/` |
| `lr` | `http://ns.adobe.com/lightroom/1.0/` |
| `mwg-rs`, `stArea`, `stDim` | `http://www.metadataworkinggroup.com/schemas/regions/` |
| `Iptc4xmpExt` | `http://iptc.org/std/Iptc4xmpExt/2008-02-29/` |

wrapped in the standard xpacket prolog (`id="W5M0MpCehiHzreSzNTczkc9d"`).
Every URI is pinned by a fixture test (§11) — the apps match by namespace
URI, not prefix, and a fabricated URI (as in the legacy sample) is
unreadable by all of them.

## §8 The writer tool: exiv2

- **Why exiv2:** it is the metadata library darktable (`find_package(Exiv2
  0.27.2 REQUIRED)`) and digiKam (its metadata engine *is* exiv2) use — the
  writer speaks the same dialect the apps themselves write.
- **Version floor:** exiv2 ≥ 0.27, checked up front; the version is printed
  in the run summary.
- **Known hazard, test-gated:** exiv2's XMP sidecar path has the long-open
  XMP↔EXIF/IPTC conversion bug (exiv2 bug #639, GitHub #2206 — same cause as
  #1998/#589: mapped properties cannot be edited reliably in sidecars).
  Our whitelisted fields are Adobe/MWG extensions outside the mapping table,
  so they are expected unaffected — but "expected" is not evidence. The
  tool-gate test suite (§11, T0) runs exiv2 writes against the real fixture
  corpus and asserts target fields set correctly and every other field
  survives. If the gate fails for a field, that field leaves the dialect or
  the write path changes for it — decided by test results, not opinion.
- **Fallback:** if the gate fails outright, the design revisits the tool
  choice (exiftool remains the documented alternative); exiv2 stays primary.
- **dc.subject finding (v1.3, real-file testing):** `Xmp.dc.subject` is
  mapped by exiv2 to `Iptc.Application2.Keywords`, and on any sidecar that
  already carries dc.subject keywords every indexed operation fails —
  `add <key>[i]` and `set <key>[i]` both raise *"XMP Toolkit error 102:
  Indexing applied to non-array"* (exiv2 exits 0 regardless — the W7
  hazard in the flesh). The IPTC-side alternatives are worse: `add
  Iptc.Application2.Keywords` is a silent no-op in sidecars, and del-based
  rebuilds drop unrelated keywords. dc.subject therefore **leaves the
  write set and joins the protected set** — exactly the §8 rule "decided by
  test results, not opinion". Nothing is lost: darktable reads
  `lr:hierarchicalSubject` natively, digiKam's face exchange is the MWG-RS
  regions, Lightroom reads `lr` + `PersonInImage`, and the round-trip
  harvester reads the `lr`/`darktable` hierarchical bags.
- **Struct writes — the proven recipe (tool gate + real-file testing,
  exiv2 0.28.9):**
  commands are passed via a modify command file (`exiv2 --modify cmds file.xmp`):
  - **Bags** (`lr:hierarchicalSubject`, `PersonInImage`): replace with
    `del <key>` (silent no-op when absent), create empty with
    `set <key> XmpBag ""`, then append members with indexed
    `add <key>[i] <value>`. Note: `set <key> XmpBag ""` is a **no-op on an
    existing bag** (it only creates one when absent), and a plain
    `add <key> <v>` replaces the whole bag — the `del` first is what makes
    replacement work on files that already carry the property.
  - **Structs** (`mwg-rs:Regions`, `AppliedToDimensions`, region `Area`):
    set a leaf path directly — `set Xmp.mwg-rs.Regions/mwg-rs:AppliedToDimensions/stDim:w XmpText <w>`
    — exiv2 auto-creates the intermediate structs.
  - **`RegionList`** is an `XmpBag` of region structs: create it empty
    (`set …/mwg-rs:RegionList XmpBag ""`), then set indexed struct members
    (`set …/mwg-rs:RegionList[1]/mwg-rs:Name XmpText …`).
  - **Replacement under `--force`**: `del` the property first
    (`del Xmp.mwg-rs.Regions`), then write fresh.
  - **Namespaces**: `lr`, `mwg-rs`, `stArea`, `stDim`, `acdsee`, `dc` are
    exiv2 built-ins; `iptcExt` needs `reg iptcExt
    http://iptc.org/std/Iptc4xmpExt/2008-02-29/` before use.
  - **Serialisation**: exiv2 emits regions as `rdf:Description` with
    `mwg-rs:Name`/`mwg-rs:Type` attributes plus an `mwg-rs:Area` child —
    valid RDF in the digiKam-style shape, which `harvest_legacy.py` parses
    (round-trip T4). `stArea`/`stDim` are declared under Adobe's sType URIs
    (exiv2's built-ins); readers normalise namespaces, and darktable/digiKam
    read them through exiv2 itself.
  - **Exit codes are not trusted** (exiv2 can exit 0 on an encode failure):
    every write is verified by reading the file back (W7).

## §9 Update policy

### §9.1 Skip-if-tagged, and `--force`

- **Default:** a sidecar that already carries face/person data — any
  `mwg-rs:Regions` entry or any tag-root-rooted hierarchical tag — is
  **skipped** (`skipped-tagged`) and reported. WhoT does not overwrite what
  the user already tagged elsewhere.
- **`--force`:** update anyway. Under force, whot replaces its own content:
  `mwg-rs:Regions` is replaced wholesale by whot's region set, and
  tag-root-rooted hierarchical entries are replaced by whot's paths.
  Everything else — other tags, other regions' namespaces, all non-whitelisted
  fields — is untouched (W2).

### §9.2 Backup

Default: the existing sidecar is preserved before the write as the first
**free** name in the sequence `<sidecar>.orig`, `<sidecar>.orig1`,
`<sidecar>.orig2`, … — a name is free when no file exists there, so an
existing file is **never overwritten** (W4). This matters because a `.orig`
may be one the user saved themselves (e.g. an original Lightroom sidecar
kept before opening the picture in darktable); the writer must never clobber
user data.

Consequences:

- Backups **accumulate** across writes — each changing write adds the next
  free numbered file (append-only history; there is no last-wins refresh).
- WhoT **never deletes** `.orig*` files — some may be user-saved originals,
  so there is no automatic pruning at any count.
- `--no-backup` writes in place with no backup.
- An `up-to-date` file is never backed up (nothing changes).

The first-free-name search takes the lowest unused number; a name is claimed
atomically (`O_CREAT|O_EXCL`) so two concurrent runs cannot collide.

## §10 CLI surface and reporting

### §10.1 Flags

| Flag | Meaning |
| --- | --- |
| `--style lightroom\|darktable\|digikam` | **mandatory**, repeatable — which dialects to write (§7) |
| `--tag-root ROOT` | hierarchy root (default `People`; §5.2 round-trip caveat) |
| `--recursive` | walk subdirectories (default: top level only, §3) |
| `--dry-run` | report what would change, write nothing (no backup, no verify) |
| `--force` | update sidecars that already carry face/person data (§9.1) |
| `--strict` | only Accepted-seat persons travel; the image gate counts both gates (§5.1) |
| `--no-backup` | skip the `.orig` backup (default: back up, §9.2) |
| `--check` | verify-only mode: check existing sidecars (hash line vs whot identity) without writing; exits 1 on mismatch or error, files without a hash line are reported `missing`, not failures (mirrors `add_content_hash.py`) |
| `--verify` | add the non-target preservation check (W7 tier 2); the well-formed + target-field re-read (tier 1) happens on every write regardless |
| `-q, --quiet` | only errors and the summary |

`--check` and `--dry-run` combine (check report only); `--verify` has no
effect under `--dry-run` (nothing is written).

### §10.2 Exit codes

`0` = ok (or dry-run/check passed) · `1` = errors or hash mismatches ·
`2` = usage (missing tool, bad flags, no candidates found) — the same
convention as `add_content_hash.py`.

### §10.3 Summary

One line per file (path + status), then a summary line counting:
`updated`, `would-update`, `up-to-date`, `skipped-tagged`,
`skipped-hash-mismatch`, `not-imported`, `ambiguous`, `missing`,
`verify-failed`, `error`. Under `--verify`, a file counts successful only
after its re-read passes; failures are reported with the mismatching field.

## §11 Testing

Extensive, fixture-driven; all of it runs in the repo-level pytest suite
(`test/`, wired into `run_tests.sh`, SPDX headers on every file).

- **T0 — tool gate (§8):** exiv2 writes against the real fixture corpus
  (darktable-, digiKam-, Lightroom-written sidecars, both mwg-rs
  serializations): target fields set correctly, every non-whitelisted field
  survives with its value, the #639/#2206 hazard cases behave, and the
  struct-write invocation is proven. The gate result is recorded in the
  design doc's revision history.
- **T1 — unit level:** hash protocol (present/absent/mismatched `hash:`
  line, hex case); tag composition (rowid placement, seat-path exclusion,
  root stripping, `--tag-root`, escaping); coordinate mapping (all eight
  orientations, centre-normalised output, stored dimensions); per-style
  field sets and naming.
- **T2 — invariant proofs (W1–W7):** fixture sidecars loaded with darktable
  history, masks, `acdsee:notes`, `crs:*`, IPTC — after a write, every
  non-whitelisted field matches the pre-write snapshot (semantic
  preservation, exiv2's re-serialisation allowed); idempotence (second run:
  zero change, mtime preserved); backup creation and the never-clobber rule
  (W4: existing `.orig` → `.orig1`, …, nothing overwritten, nothing deleted);
  verify catches a corrupted write; no-write-on-tool-failure.
- **T3 — fixture corpus (`test/fixtures/sidecars/`):** per-app samples plus
  synthetic edge cases (empty `RegionList`, missing `AppliedToDimensions`,
  non-face region types, oriented images, bare-stem vs full-name naming).
  Fixtures are read-only: every fixture run uses `--dry-run` or copies.
- **T4 — round-trip contract:** write → `harvest_legacy.py` → harvested
  faces/persons/groups match what was written (default tag root only —
  §5.2).
- **T5 — failure & resume matrix:** unimported image, hash mismatch,
  read-only directory, vanished companion, malformed existing sidecar,
  ambiguous bare-stem sidecar, mixed success/failure batches — each with
  expected status counts and exit code.
- **T6 — CLI contract:** every flag, mandatory `--style` enforcement,
  repeatable styles, path-spec forms, recursion on/off, `--check`/`--verify`
  interactions, exit codes.

## §12 Manual and documentation impact

- `docs/manual/04-sharing.md` §4.2 ships with the writer: what travels, the
  Accepted-only gate, the per-style naming table, the Lightroom read caveat
  (§7.3), the digiKam naming-setting note, backup/`.orig` behaviour, and
  `--dry-run`/`--check` as the "rehearse first" steps (mirroring §4.3's Lap
  pattern).
- `docs/manual-design.md`: §4.2 flips from *planned* to shipped when the
  writer ships (manual-design minor bump at that time).
- Application versioning per AGENTS.md: this is a new design document
  (1.0); the implementation issue carries the app version bump.

## References

- `../darktable/add_content_hash.py` and `../darktable/HASH.md` — the
  `hash:` notes-line identifier format, b3sum batching, dry-run/check/exit
  conventions this design mirrors.
- `scripts/legacy/update_sidecar.py` — prior art (Gemini-generated sample):
  its exiv2 key-path model, centre-based coordinates, append-only merge and
  per-style naming insight are lifted into this design; its XMP skeleton
  URIs are fabricated and explicitly **not** reused (§7.4), and its pyexiv2
  dependency is not used (§8: exiv2 CLI).
- exiv2 bug #639 (dev.exiv2.org) and GitHub issues #2206/#1998/#589 — the
  sidecar conversion hazard the tool gate covers (§8).
- darktable: `src/CMakeLists.txt` (exiv2 ≥ 0.27.2 dependency), FAQ
  ("exiv2 is used for reading metadata"), PR #12928 / issue #12589 (region
  pass-through and rotation on export).
- MWG Regions schema, namespace `http://www.metadataworkinggroup.com/schemas/regions/`
  (centre-based regions, `AppliedToDimensions`); PhotoPrism XMP face-region
  dialect documentation (MWG-RS/Microsoft/ACDSee readers, orientation
  mapping into the display frame); jAlbum `XmpFaceRegions` (mwg-rs preferred).
- digiKam manual (Metadata settings — "Face Tags (including face areas)"
  written to sidecars) and the KDE UserBase "Setup of digiKam for Windows
  compatibility" (digiKam's `People/…` hierarchy behaviour).
- Adobe Lightroom community (johnrellis): `lr:hierarchicalSubject` carries
  the hierarchy; person names also travel in IPTC/`PersonInImage`; the
  person attribute itself is catalog-only.