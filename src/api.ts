// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

import { invoke } from "@tauri-apps/api/core";
import { decodeImageBatch } from "./imageBatch";
import { LruCache, revokeUrlAfterGrace } from "./lruCache";

export interface PersonCounts {
  total: number;
  provisional: number;
  confirmed: number;
  rejected: number;
}
export interface Person {
  id: number;
  name: string;
  state: string;
  note: string | null;
  primary_face_id: number | null;
  primary_pinned: number;
  /** creation timestamp (UTC) — provenance for the triage view */
  created_at: string;
  groups: string[];
  counts: PersonCounts;
}
export interface Face {
  id: number;
  image_id: number;
  /** null never occurs — every writer homes its faces
      (§4.13 re-homes removed persons' faces into `RejectedN`
      cluster persons, §4.35/#266); kept nullable only for legacy rows */
  person_id: number | null;
  x: number;
  y: number;
  w: number;
  h: number;
  name: string;
  seq: number;
  description: string | null;
  confidence: number;
  link_status: string;
  state: string;
  /** display rotation of the face crop, CW (0/90/180/270) */
  rotation: number;
  /** display flip of the face crop (none/lr/tb/both) — the cascade
      target of the image flip; an independent per-crop flip is deferred */
  inversion: string;
  import_id: number | null;
  created_at: string;
}
export interface ImageRow {
  id: number;
  primary_path: string;
  width: number;
  height: number;
  orientation: string | null;
  /** / EXIF display rotation, CW (0/90/180/270) */
  rotation: number;
  /** display flip (none/lr/tb/both) — lr mirrors left-right, tb
      top-bottom, both both; the image flip cascades to every crop */
  inversion: string;
  rtype: string | null;
  state: string;
  first_import_id: number | null;
  last_import_id: number | null;
}
export interface ImportRow {
  id: number;
  path: string;
  started_at: string;
}
export interface Settings {
  cluster_threshold: number;
  /** #458 — minimum insightface detection confidence before a result
      counts as a face at import/re-import (distinct from the match
      similarity threshold above) */
  det_threshold: number;
  refcrop_n: number;
  /** (§4.10, #471): the status filter — it prunes the tree's person
      list and the centre grid's cards; replaces show_rejected */
  face_filter: "all" | "provisional" | "confirmed" | "rejected";
  /** (§4.9): persons-view cluster grouping — description (default)
      or status (#429); legacy "accuracy" loads as description (#544) */
  cluster_group: "description" | "status";
  /** Merge Similar Persons: max Damerau-Levenshtein distance, 1..3 */
  merge_name_distance: number;
  /** generational-suffix alias groups, e.g. [["J","Jr","Junior"]] */
  merge_suffix_aliases: string[][];
  /** the *Open in system viewer* program; "" = system default */
  image_viewer: string;
  /** the *Open roll path* program; "" = system default manager */
  directory_viewer: string;
  /** the machine's environment keys riding whotrc.json's `env`
      object (repo mode with a `.env` leaves it empty; round-tripped
      untouched — the setup dialog that edits it is #303) */
  env?: Record<string, string>;
}
export interface Snapshot {
  /** change stamp, read before the rows: equal on a probe ⇒
      nothing changed and the focus reload can skip */
  version: number;
  persons: Person[];
  faces: Face[];
  images: ImageRow[];
  imports: ImportRow[];
  settings: Settings;
}
/** the delta a mutation returns instead of a full snapshot: only
    the tables/rows the mutation touched, plus the new change stamp. */
export interface Delta {
  /** the new change stamp (matches `Snapshot.version`) */
  version: number;
  /** the stamp read BEFORE the write; the GUI compares it against
      the stamp of the state it has applied (`Snapshot.version` or the
      previous delta's `version` in a plan) — a mismatch means an
      external write landed before the pre-read and this delta cannot
      cover it: full refresh (see `deltas.ts` `deltaStale`) */
  base: number;
  /** an external write interleaved (importer) — full-refresh instead of
      applying the delta */
  drifted: boolean;
  /** touched person rows (counts + groups included); null = none */
  persons?: Person[] | null;
  /** touched face rows; null = none */
  faces?: Face[] | null;
  /** touched image rows; null = none */
  images?: ImageRow[] | null;
  /** removed person ids (faces are never physically deleted — they are
      re-homed, discarded or hidden behind a soft-deleted person) */
  removed: number[];
  /** face ids that left the visible snapshot (Delete
      or a person soft-delete); the GUI drops these rows */
  removedFaces: number[];
  /** image ids HARD-deleted by the Remove action (#449, §4.63) —
      the images left the database "as if never imported"; the GUI
      drops these rows (optional — fixtures and non-Remove deltas
      omit it) */
  removedImages?: number[];
}
export interface Refcrop {
  face_id: number;
  seq: number;
  description: string;
  pinned: boolean;
  filename: string;
}
export interface ClusterFace {
  face_id: number;
  /** best cosine to the winning reference set (§4.9 #457) */
  sim: number;
  /** mean cosine over the winning set's reference vectors */
  mean: number;
}
/** §4.9 (#457) — a face's match accuracy for the card's accuracy
    row: best + mean cosine against the winning reference set */
export interface MatchAcc {
  sim: number;
  mean: number;
}
/** §4.9 (#457) — one reference-set cluster: the winning
    `(person, description)` group (`""` = the empty-description group;
    `null` = the trailing No-match entry) and its faces, best
    similarity first. */
export interface FaceCluster {
  description: string | null;
  faces: ClusterFace[];
}
/** §4.9 (#454) — one face's similarity to the primary face, for
    the Description and Status groupings' within-section ordering.
    Every
    non-discarded face of the person is covered — rejected included. */
export interface FaceSim {
  face_id: number;
  sim: number;
}
/** §4.62 — one rematch target's share, for the info toast */
export interface RematchTarget {
  person_id: number;
  name: string;
  count: number;
}
/** §4.62 — the delta flattened beside the toast counts */
export interface RevertResult extends Delta {
  /** faces moved or re-stated onto their provisional person */
  restored: number;
  /** faces skipped: no import-time provisional link in the db
      (#495 — the frontend raises an error dialog for these) */
  unrestorable: number;
}

export interface RematchResult extends Delta {
  /** eligible faces in the scope (status/owner), embedding or not */
  considered: number;
  /** faces that scored at or above the threshold and moved */
  matched: number;
  /** per target person, highest count first then name */
  by_person: RematchTarget[];
}

// ---------------------------------------------------------------- commands

export const getSnapshot = () => invoke<Snapshot>("get_snapshot");
/** the cheap change stamp for the focus/visibility reload skip */
export const getDataVersion = () => invoke<number>("get_data_version");
export const assignPerson = (
  faceIds: number[],
  name: string,
  group: string,
  // §4.28/v34.1: faceless sources named by a confirmed merge —
  // deleted with the move (verified in-transaction)
  shellIds?: number[],
) =>
  invoke<Delta>(
    "assign_person",
    shellIds && shellIds.length > 0
      ? { faceIds, name, group, shellIds }
      : { faceIds, name, group },
  );
export const acceptFaces = (faceIds: number[]) =>
  invoke<Delta>("accept_faces", { faceIds });
export const rejectFaces = (faceIds: number[]) =>
  invoke<Delta>("reject_faces", { faceIds });
/** Delete: discard + reject, permanent (§4.58). */
export const discardFaces = (faceIds: number[]) =>
  invoke<Delta>("discard_faces", { faceIds });
/** Revert to the provisional/import-time link (§4.59). The delta
    rides beside the #495 restored/unrestorable counts. */
export const revertFaces = (faceIds: number[]) =>
  invoke<RevertResult>("revert_faces", { faceIds });
/** Rematch provisional or rejected faces of active persons (UnknownN,
    named or RejectedN) onto the confirmed named corpus (§4.62, 32.13);
    the delta rides beside the toast counts. */
export const rematchFaces = (faceIds: number[]) =>
  invoke<RematchResult>("rematch_faces", { faceIds });
/** rotate the full image ±90° (server state) */
export const rotateImage = (imageId: number, delta: number) =>
  invoke<Delta>("rotate_image", { imageId, delta });
/** batch twin of rotateImage — one call per user action */
export const rotateImages = (imageIds: number[], delta: number) =>
  invoke<Delta>("rotate_images", { imageIds, delta });
/** rotate the face crop ±90° (server state) */
export const rotateFace = (faceId: number, delta: number) =>
  invoke<Delta>("rotate_face", { faceId, delta });
/** flip the full image on one axis (stored; the axis bit TOGGLES —
    lr then tb yields both; the flip cascades to every crop) */
export const flipImage = (imageId: number, axis: "lr" | "tb") =>
  invoke<Delta>("flip_image", { imageId, axis });
/** batch twin of flipImage — one call per user action */
export const flipImages = (imageIds: number[], axis: "lr" | "tb") =>
  invoke<Delta>("flip_images", { imageIds, axis });
export const setFaceDescription = (faceId: number, description: string) =>
  invoke<Delta>("set_face_description", { faceId, description });
/** batch twin of setFaceDescription — one call per staged batch;
    the sequential per-face seq re-assignment (§4.4) happens inside its
    transaction, in call order */
export const setFaceDescriptions = (faceIds: number[], description: string) =>
  invoke<Delta>("set_face_descriptions", { faceIds, description });
export const setPrimaryFace = (personId: number, faceId: number) =>
  invoke<Delta>("set_primary_face", { personId, faceId });
export const setPersonName = (personId: number, name: string) =>
  invoke<Delta>("set_person_name", { personId, name });
export const setPersonGroup = (personId: number, group: string) =>
  invoke<Delta>("set_person_group", { personId, group });
export const setPersonNote = (personId: number, note: string) =>
  invoke<Delta>("set_person_note", { personId, note });
/** §4.16 — group membership: replace each person's group path
    (empty ⇒ Ungrouped); faces/statuses untouched */
export const movePersonsToGroup = (personIds: number[], group: string) =>
  invoke<Delta>("move_persons_to_group", { personIds, group });
/** §4.16 — tree D&D: re-home ONE membership per person
    (remove the dragged-from row when they have it, file into the target
    branch, INSERT OR IGNORE dedupes); other memberships are kept */
export const movePersonsBetweenGroups = (
  personIds: number[],
  fromGroup: string,
  toGroup: string
) => invoke<Delta>("move_persons_between_groups", { personIds, fromGroup, toGroup });
/** §4.16 — rename/move a branch: rewrite the path prefix of every
    person inside it (sub-branches follow); empty new ⇒ subtree to Ungrouped */
export const renameGroup = (oldPath: string, newPath: string) =>
  invoke<Delta>("rename_group", { oldPath, newPath });
/** §4.16 — delete a branch: members (incl. sub-branches) fall to their status seats (§4.35) */
export const deleteGroup = (path: string) => invoke<Delta>("delete_group", { path });
/** §4.13 — reject + re-home faces into their `RejectedN`
    cluster persons, delete the person(s); no undo */
export const removePersons = (personIds: number[]) =>
  invoke<Delta>("remove_persons", { personIds });
/** #494 (§4.60) — hard delete of zombies: purge `state='deleted'`
    person rows; their visible faces become discarded residue (#549).
    Irreversible. */
export const hardDeletePersons = (personIds: number[]) =>
  invoke<Delta>("hard_delete_persons", { personIds });
/** #563 (§4.60) — Undelete: flip `state='deleted'` persons back to
    `created`; faces, groups and refcrops return unchanged. */
export const restorePersons = (personIds: number[]) =>
  invoke<Delta>("restore_persons", { personIds });
/** #549 (§4.60) — the read-only count the hard-delete confirmation
    states: the visible faces owned by the given persons (the faces a
    purge would discard). Never mutates. */
export const countPersonFaces = (personIds: number[]) =>
  invoke<number>("count_person_faces", { personIds });
/** #449 (§4.63) — the hard delete behind Remove: the images leave the
    database "as if never imported", their faces riding the cascade;
    no undo */
export const removeImages = (imageIds: number[]) =>
  invoke<Delta>("remove_images", { imageIds });
export const addRefcrop = (personId: number, faceId: number) =>
  invoke<Delta>("add_refcrop", { personId, faceId });
export const removeRefcrop = (personId: number, faceId: number) =>
  invoke<Delta>("remove_refcrop", { personId, faceId });
export const getRefcrops = (personId: number) =>
  invoke<Refcrop[]>("get_refcrops", { personId });
/** open the image's original (first recorded location that
    exists) in the system viewer — the system viewer's title shows the
    REAL path, never a `/tmp` copy. Returns "" on success; a non-empty
    string is the fallback status (original not found → temp copy
    opened) for the caller's info toast. (#33 legacy: temp copy only) */
export const openImage = (imageId: number) => invoke<string>("open_image", { imageId });
/** 'Open roll path': the directory CONTAINING
    the image file (parent of primary_path — a recursive roll import may
    place it below the roll root) in the system file manager (a stale
    directory is a rejection for the error toast, #144) */
/** an arbitrary directory (the Rolls branch menu's *Open
    roll path* target — the branch's own absolute path) in the system
    file manager; a stale path is a rejection (the error toast) */
export const openDir = (path: string) => invoke<void>("open_dir", { path });

export const openRoll = (imageId: number) => invoke<void>("open_roll", { imageId });
/** gui-design rule 55 (#528): the About dialog's **User manual…** —
    the bundled manual's front page (repo: docs/manual/README.md;
    installed: <resource_dir>/manual/README.md) in the system default
    application; a missing file / launch failure is a rejection for
    the error toast */
export const openManual = () => invoke<void>("open_manual");

// gui-design rule 51 — the annotated-image export: the
// frontend's canvas-encoded bytes (PNG/JPEG/WebP) to the path the
// native save dialog chose. The Rust side is a dumb writer (no DB,
// no decode) — a failure names the path (the caller's error toast,
//).
export const saveImageFile = (path: string, data: Uint8Array) =>
  invoke<void>("save_image_file", { path, data });
/** gui-design rule 51 — the annotated export's *open
    after export*: the WRITTEN file in the image viewer (the #273
    `image_viewer` setting, else the system default); a stale path is
    a rejection (the caller's error toast, #144) — the export itself
    already succeeded */
export const openImageFile = (path: string) =>
  invoke<void>("open_image_file", { path });
export const personFaceClusters = (personId: number, threshold: number) =>
  invoke<FaceCluster[]>("person_face_clusters", { personId, threshold });
/** §4.9 (#454) — every non-discarded face's similarity to the primary
    face (rejected included): the Description and Status groupings'
    within-section ordering. Uncached backend, one O(n) pass. */
export const faceSimilarities = (personId: number) =>
  invoke<FaceSim[]>("face_similarities", { personId });
export const getSettings = () => invoke<Settings>("get_settings");
export const setSettings = (settings: Settings) => invoke("set_settings", { settings });
/** gui-design §4 rule 52 — the environment dialog's header: the
    startup resolution (backend-design §2). */
export interface ConfigInfo {
  mode: "repo" | "installed";
  configPath: string;
  dbPath: string;
  envSource: "dotenv" | "user-config" | "none";
  /** the settings file exists but does not parse: the defaults
      are in effect and the dialog's header says so (never silent). */
  configError: string | null;
}
export const getConfigInfo = () => invoke<ConfigInfo>("get_config_info");

// ------------------------------------------------------- import runner

/** per-roll CLI options, mapped 1:1 onto import_roll.py's flags (§4.36) */
export interface ImportOptions {
  rollDir: string;
  dryRun: boolean;
  all: boolean;
  /** rework already-imported images (re-detect, IoU-match,
      re-link provisional/rejected; §4.47) */
  reimport: boolean;
  gpu: boolean;
  threshold: number;
  /** #458 — minimum detection confidence (--det-threshold), distinct
      from `threshold` (the match similarity cut-off) */
  detThreshold: number;
  /** #456/#457 — the top-N clearly-detected refs per group that
      teach (the refcrop_n setting; the script's default 5) */
  refcropN: number;
  recursive: boolean;
  createDb: boolean;
}
export interface ImportStatus {
  running: boolean;
  killed: boolean;
  exitCode: number | null;
  /** seconds since the current/last run started */
  elapsed: number | null;
  /** absolute index one past the last line produced — the pane's cursor */
  nextSince: number;
  /** absolute index of the first line currently in the window — the
      number of lines dropped from the capped buffer since the run started */
  dropped: number;
  /** the window slice with absolute index >= max(since, dropped) */
  lines: string[];
}
/** fs probe: does the path hold ≥ 1 image at ANY depth (
    recursive + early-exit)? `true` + no snapshot match =
    "not yet imported" (§4.36) */
export const scanImportDir = (path: string) =>
  invoke<boolean>("scan_import_dir", { path });
/** spawn scripts/import_roll.py as an independent child process;
    refused while one is already running */
export const startImport = (options: ImportOptions) =>
  invoke<ImportStatus>("start_import", { options });
/** kill the running import child (if any) → whether one was killed */
export const stopImport = () => invoke<boolean>("stop_import");
/** the pane's stdout poll: lines [since..] + process state + elapsed */
export const getImportStatus = (since: number) =>
  invoke<ImportStatus>("get_import_status", { since });
/** the resolved DB path for the pane's read-only header */
export const getImportInfo = () =>
  invoke<{ dbPath: string; dbExists: boolean }>("get_import_info");

// ---------------------------------------------------------------- image delivery
//
// images cross the IPC as RAW BYTES (tauri::ipc::Response →
// ArrayBuffer) and render from Blob URLs: no base64 (~33% smaller
// transfers, no giant JS strings) and same-origin loads, so the
// canvas rotation never taints. Requests COALESCE — a mount wave (the
// grid, a thumb row, the refcrop strip) flushes ONE get_image_batch
// call per kind. BLOBs never change once written, so cached URLs stay
// valid for the session; the per-kind LRU caps bound the retained Blob
// URLs and revoke evicted ones (a revoked URL never breaks an
// already-loaded <img> — verified on WebKitGTK).

type ImageKind = "face" | "thumb" | "preview";

// (N7): revoke after the grace — an `<img>` mounted with the URL
// right before the eviction has begun loading by then (the
// contract: a begun load survives the revoke)
const revokeUrl = (_id: number, p: Promise<string | null>) =>
  void p.then((url) => {
    if (url) revokeUrlAfterGrace(url);
  });

const imageCaches: Record<ImageKind, LruCache<number, Promise<string | null>>> = {
  face: new LruCache(5000, revokeUrl),
  thumb: new LruCache(1000, revokeUrl),
  preview: new LruCache(500, revokeUrl),
};

function cached<K>(
  cache: LruCache<K, Promise<string | null>>,
  key: K,
  load: () => Promise<string | null>,
): Promise<string | null> {
  let p = cache.get(key);
  if (!p) {
    p = load().catch((e) => {
      cache.delete(key);
      console.error(e);
      return null;
    });
    cache.set(key, p);
  }
  return p;
}

interface Waiter {
  resolve: (url: string | null) => void;
  reject: (e: unknown) => void;
}

// one in-flight batch per kind — every hook of a render commit queues
// into the same map and the flush below covers them all in one IPC
const queued = new Map<ImageKind, Map<number, Waiter>>();
let flushQueued = false;

function scheduleFlush(): void {
  if (flushQueued) return;
  flushQueued = true;
  queueMicrotask(() => {
    flushQueued = false;
    void flushImages();
  });
}

function loadImage(kind: ImageKind, id: number): Promise<string | null> {
  return new Promise((resolve, reject) => {
    let waiters = queued.get(kind);
    if (!waiters) queued.set(kind, (waiters = new Map()));
    waiters.set(id, { resolve, reject });
    scheduleFlush();
  });
}

/**
 * which of a batch's requested ids did the response serve, and
 * what must happen to the rest?
 *
 * The backend never exceeds a per-response byte cap (`IMAGE_BATCH_MAX_BYTES`,
 * db.rs): a single oversized image is always served alone, the rest of
 * the batch is deferred. The wire format carries no truncation flag, so
 * truncation is distinguished from a genuine miss by construction:
 * - a cap hit always serves ≥ 1 entry (truncation ⇒ served > 0), and
 * - a single-id request can never be truncated by the cap, so its miss
 * is genuinely "no blob".
 *
 * Returns the ids to resolve with `null` (genuine misses — the callers
 * cache them) and the ids to re-request (deferred by the cap). The
 * deferred set strictly shrinks per round (a deferred multi-id re-request
 * serves ≥ 1 entry), so the loop below terminates.
 */
export function splitImageBatch(
  requested: number[],
  served: number[],
): { missing: number[]; deferred: number[] } {
  const asked = new Set(requested);
  const got = new Set(served);
  const missing = [...asked].filter((id) => !got.has(id));
  const truncatable = served.length > 0 && requested.length > 1;
  return truncatable ? { missing: [], deferred: missing } : { missing, deferred: [] };
}

async function flushImages(): Promise<void> {
  for (const [kind, waiters] of queued) {
    if (waiters.size === 0) continue;
    const batch = [...waiters];
    waiters.clear();
    try {
      const buf = await invoke<ArrayBuffer>("get_image_batch", {
        kind,
        ids: batch.map(([id]) => id),
      });
      const got = decodeImageBatch(buf);
      const served = [...got.entries()].filter(([, b]) => b.length > 0).map(([id]) => id);
      // deferred first: the same waiter objects go back into the queue
      // (a later flush call may have queued a concurrent request — keep it)
      const { missing, deferred } = splitImageBatch(
        batch.map(([id]) => id),
        served,
      );
      if (deferred.length > 0) {
        let again = queued.get(kind);
        if (!again) queued.set(kind, (again = new Map()));
        for (const id of deferred) {
          const waiter = batch.find(([wid]) => wid === id)![1];
          if (!again.has(id)) again.set(id, waiter);
        }
        scheduleFlush();
      }
      const missingSet = new Set(missing);
      for (const [id, waiter] of batch) {
        if (deferred.includes(id)) continue; // stays queued for the next round
        if (missingSet.has(id)) {
          waiter.resolve(null); // no such image — cache the miss
          continue;
        }
        const bytes = got.get(id);
        if (!bytes || bytes.length === 0) {
          waiter.resolve(null); // no such image — cache the miss
          continue;
        }
        waiter.resolve(
          // slice(): a fresh ArrayBuffer-backed copy (the decoded views
          // share the IPC buffer, which BlobPart typing will not take)
          URL.createObjectURL(new Blob([bytes.slice()], { type: "image/jpeg" })),
        );
      }
    } catch (e) {
      // cached() drops the failed entry and reports null — a later mount retries
      for (const [, waiter] of batch) waiter.reject(e);
    }
  }
}

export const facePreview = (id: number) =>
  cached(imageCaches.face, id, () => loadImage("face", id));
export const imageThumb = (id: number) =>
  cached(imageCaches.thumb, id, () => loadImage("thumb", id));
export const imagePreview = (id: number) =>
  cached(imageCaches.preview, id, () => loadImage("preview", id));
