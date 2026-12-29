// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

// Tauri mock backend for the WhoT GUI (test/gui-mock).
//
// In-memory emulation of the backend commands the Review flow uses, seeded
// from /snap.json (a real faces.db dump — see dump_snap.py). Loaded as a
// classic script BEFORE the app module (server.py rewrites index.html), so
// window.__TAURI_INTERNALS__ exists by the time the bundle imports
// "@tauri-apps/api/core".
//
// Fidelity notes:
//   - Image commands return small SVG placeholders (no BLOB reads): layout
//     and interaction checks only, never pixel checks. EXCEPTION —
//     capture mode (docs/screencapture-design.md §2.2): when the server
//     serves /snap_images.json (dump_snap.py --with-images) AND the page
//     URL carries ?images=1 (the capture script's navigations), the real
//     blob per (kind, id) is returned instead; contract runs never see
//     the sidecar, so the placeholder path is byte-identical to before.
//   - person_face_clusters (#457) returns ONE entry per description
//     group of the person's non-rejected faces (confirmed +
//     provisional, sim/mean 0.9) — no real embedding math: each face
//     "matches" its own group, the stand-in for db.rs §4.9's
//     max-cosine reference-set rule (which workflow.rs pins).
//   - face_similarities (#454) returns one row per NON-DISCARDED face
//     (every link status, rejected included) with synthetic scores
//     0.1*(id % 10) — no embedding math; the varying values let C94
//     pin the Status mode's and C110 the Description mode's
//     within-section similarity ordering.
//   - assign_person emulates §4.1/#165: rename-in-place when the whole
//     scope is one person with that name, otherwise move/create; the CLAIM
//     rule (an assignment always confirms what it touches, incl. rejected
//     faces); zero-face shells deleted; derived names re-derived.
//   - #165/#480/§4.2+§4.35: reject re-homes a rejectable face (owner is a
//     known, named person — not UnknownN, not a RejectedN/legacy Rejected
//     bin person, not personless) onto the system person `Rejected`;
//     UnknownN/bin/personless faces are skipped (mirrors the backend's
//     rejectable_face_ids guard). Plain accept confirms every face,
//     rejected included (D2 — #480 retires the "never un-rejects" rule).
//     Every person keeps >= 1 group row (an empty group input seats by
//     state: provisional ⇒ New, else Accepted).
//   - rematch_faces (§4.62) emulates the structural rules — eligibility,
//     the named-confirmed corpus, provisional preservation, the shell
//     sweep — with a description-equality stand-in kernel (no embedding
//     math; the real cosine rule is pinned in workflow.rs).
//
// window.__MOCK_SNAP exposes the live in-memory snapshot to test scripts.
// window.__MOCK_CALLS__ counts every invoked command (fresh per page
// load) — the #219 one-IPC-per-action regression (C62) reads it.

(() => {
  // #185 (§4.36): the no-usable-database case must exist BEFORE the
  // app's first get_snapshot — a query param survives into the mock's
  // init, a post-load window flag would not (the load has already run)
  if (new URLSearchParams(location.search).get("no_db") === "1")
    window.__MOCK_NO_DB__ = true;
  let SNAP = null;
  // capture mode (screencapture-design §2.2): real image blobs keyed
  // {kind: {id: base64}} from /snap_images.json; null = contract mode
  // (the placeholder JPEG below stands in for every blob)
  let IMG_BLOBS = null;
  // v14.0 (#288): manual × removals (personId:faceId) — the
  // mock's only durable refcrop state (rows are otherwise derived)
  const refcropRemoved = new Set();
  let nextPersonId = 1;
  // #208: the change stamp mirrors the backend probe's semantics — it
  // moves whenever the SNAP CONTENT changes, however that happens (a
  // command or a check's direct mutation of __MOCK_SNAP), just as any
  // committed external write moves the real PRAGMA data_version.
  // MONOTONIC: a plain FNV hash over the serialized state is not —
  // the new hash can be numerically smaller than the old one, and
  // refresh()'s stale guard (s.version < applied) then discards a
  // legitimate refresh (the tree status filter's set_settings path
  // and the focus-probe reload both hit it). So the stamp is a
  // counter that increments only when the serialized text differs
  // from the last stamped text: same text ⇒ same stamp, changed
  // text ⇒ strictly greater stamp, exactly like data_version.
  let lastStampText = null;
  let stampCounter = 0;
  const stampOf = (text) => {
    if (text !== lastStampText) {
      lastStampText = text;
      stampCounter++;
    }
    return stampCounter;
  };
  // §4.58 (#397): a discarded face leaves the VISIBLE snapshot — backend
  // parity: every face-selecting query filters `state != 'discarded'`.
  // The raw SNAP (window.__MOCK_SNAP) keeps the row (Delete is a
  // lifecycle flag, not a physical delete); every serialization the GUI
  // sees goes through snapText().
  // §4.60 (#400): a soft-deleted person's faces leave the working view
  // too — they stay linked in the DB (not re-homed/rejected/discarded)
  // but the snapshot hides them: a face is visible only while its owner
  // is active. An undelete (follow-up) brings them back unchanged.
  const visibleFaces = () => {
    const deleted = new Set(
      SNAP.persons.filter((p) => p.state === "deleted").map((p) => p.id),
    );
    return SNAP.faces.filter(
      (f) =>
        f.state !== "discarded" &&
        !(f.person_id != null && deleted.has(f.person_id)),
    );
  };
  const snapText = () => JSON.stringify({ ...SNAP, faces: visibleFaces() });

  // #407 (§4.27 rule 27) parity: the writer-owned family matcher and the
  // stale-shell sweep — db.rs sweep_stale_shells deletes UnknownN /
  // RejectedN persons with zero *visible* (non-discarded) faces, and
  // the sweep rides every writer that can empty a person — including
  // Delete (§4.58) and Revert (§4.59). #562: a soft-deleted shell is a
  // deliberate Remove, not an emptying — the sweep spares it.
  const isFamilyPerson = (p) =>
    /^unknown/i.test(p.name) || /^Rejected\d+$/i.test(p.name);
  const sweepShells = () => {
    SNAP.persons = SNAP.persons.filter(
      (p) =>
        !isFamilyPerson(p) || p.state === "deleted" ||
        SNAP.faces.some((f) => f.person_id === p.id && f.state !== "discarded"),
    );
  };
  // #167: the import slot (mirrors importer.rs: one child at a time,
  // append-only line buffer, killed/exit markers)
  const imp = { running: false, killed: false, exit: null, lines: [], started: 0, opts: null, timers: [] };
  const imp_status = (since) => {
    const s = Math.min(since, imp.lines.length);
    return {
      running: imp.running,
      killed: imp.killed,
      exitCode: imp.exit,
      elapsed: imp.started ? Math.floor((Date.now() - imp.started) / 1000) : null,
      nextSince: imp.lines.length,
      // #359: the mock never trims (its runs are tiny), so nothing is dropped
      dropped: 0,
      lines: imp.lines.slice(s),
    };
  };
  // every invoke waits for the seed load — the app's first getSnapshot
  // races the fetch otherwise (intermittent permanent "loading…")
  let ready = Promise.resolve();

  // #212: a tiny valid JPEG (13×16) standing in for the DB image blobs —
  // the checks are layout/interaction only, never pixel checks
  const JPEG_BYTES = Uint8Array.from(
    atob("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAQAA0DASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD55oooroMj/9k="),
    (c) => c.charCodeAt(0),
  );

  // capture mode (screencapture-design §2.2): the real blob for
  // (kind, id) from the sidecar, or the placeholder when absent
  const blobFor = (kind, id) => {
    const b64 = IMG_BLOBS && IMG_BLOBS[kind] && IMG_BLOBS[kind][String(id)];
    if (!b64) return JPEG_BYTES;
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  };

  // #212: mirror of db::encode_image_batch / src/imageBatch.ts — the
  // WHOTIMG frame: magic | u32 count | {i64 id, u32 off, u32 len} × | blobs
  const encodeImageBatch = (entries) => {
    const headerLen = 8 + 4 + entries.length * 16;
    let blobLen = 0;
    for (const [, bytes] of entries) blobLen += bytes.length;
    const out = new Uint8Array(headerLen + blobLen);
    out.set([0x57, 0x48, 0x4f, 0x54, 0x49, 0x4d, 0x47, 0x01]); // "WHOTIMG\x01"
    const head = new DataView(out.buffer);
    head.setUint32(8, entries.length, true);
    let off = 0;
    entries.forEach(([id, bytes], i) => {
      const at = 12 + i * 16;
      head.setBigInt64(at, BigInt(id), true);
      head.setUint32(at + 8, off, true);
      head.setUint32(at + 12, bytes.length, true);
      out.set(bytes, headerLen + off);
      off += bytes.length;
    });
    return out;
  };

  const rederiveNames = () => {
    const byPd = new Map();
    for (const f of SNAP.faces) {
      // §4.58 (#397): discarded faces leave the seq/name derivation —
      // the visible faces keep contiguous seqs (backend recompute parity)
      if (f.person_id == null || f.state === "discarded") continue;
      const k = f.person_id + "\u0000" + (f.description ?? "");
      if (!byPd.has(k)) byPd.set(k, []);
      byPd.get(k).push(f);
    }
    for (const [k, arr] of byPd) {
      const pid = k.slice(0, k.indexOf("\u0000"));
      const p = SNAP.persons.find((x) => x.id === parseInt(pid, 10));
      const desc = k.slice(k.indexOf("\u0000") + 1);
      arr.sort((a, b) => a.id - b.id).forEach((f, i) => {
        f.seq = i + 1;
        f.name = `${p.name}${desc ? `-${desc}` : ""}-${f.seq}`;
      });
    }
  };

  const recount = () => {
    for (const p of SNAP.persons) {
      // §4.58 (#397): a discarded face counts nowhere. #563 (§4.60): a
      // soft-deleted person's counts RETAIN its linked faces (the
      // faces stay hidden from working views — visibleFaces — but
      // the Deleted seat shows the linked count)
      const fs = SNAP.faces.filter(
        (f) => f.person_id === p.id && f.state !== "discarded"
      );
      p.counts = {
        total: fs.length,
        provisional: fs.filter((f) => f.link_status === "provisional").length,
        confirmed: fs.filter((f) => f.link_status === "confirmed").length,
        rejected: fs.filter((f) => f.link_status === "rejected").length,
      };
    }
  };

  const getPerson = (name) =>
    SNAP.persons.find((p) => p.name === name.trim()) ?? null;

  const makePerson = (name, group) => {
    const p = {
      id: nextPersonId++,
      name,
      state: "imported",
      note: null,
      primary_face_id: null,
      primary_pinned: 0,
      created_at: new Date().toISOString(),
      groups: group ? [group] : [],
      counts: { total: 0, provisional: 0, confirmed: 0, rejected: 0 },
    };
    SNAP.persons.push(p);
    return p;
  };

  // ---- #165/§4.35: status seats, reserved paths, the system person ----
  const SEATS = ["New", "Accepted", "Rejected"];
  // #404 (§4.16/§4.60): `Deleted` is reserved too — the derived seat is
  // not a group path, so the mock refuses it exactly like the backend.
  const RESERVED = ["Ungrouped", "New", "Accepted", "Rejected", "Unknown", "Deleted"];
  // seat derivation: any provisional face ⇒ New, else Accepted
  const seatFor = (pid) =>
    SNAP.faces.some((f) => f.person_id === pid && f.link_status === "provisional")
      ? "New"
      : "Accepted";
  const validatePath = (path) => {
    if (String(path ?? "").split("|").some((s) => RESERVED.includes(s)))
      throw new Error("reserved group name (#165)");
  };
  // invariant: >= 1 group row — groupless gets its seat; a seat-only
  // person re-derives; filed persons and the system seat are untouched
  const reseat = (p) => {
    if (p.name === "Rejected") return;
    // §4.60 (#400): a deleted person's group rows stay untouched for the
    // undelete — the derived `Deleted` seat is state-driven, not a group
    if (p.state === "deleted") return;
    if (!p.groups.length) p.groups = [seatFor(p.id)];
    else if (p.groups.every((g) => SEATS.includes(g))) p.groups = [seatFor(p.id)];
  };
  const reseatAll = () => SNAP.persons.forEach(reseat);
  // #480: rejects land on a RejectedN cluster person (writer-owned family),
  // not the legacy single `Rejected` system person. Simplified stand-in:
  // reuse/create one RejectedN bin (no embedding clustering) — enough for
  // contract checks that only need the guard/semantics.
  const ensureRejectedBin = () => {
    let p = SNAP.persons.find((x) => /^Rejected\d+$/i.test(x.name) && x.state !== "deleted");
    if (p) return p;
    let maxN = 0;
    for (const x of SNAP.persons) {
      const m = /^Rejected(\d+)$/i.exec(x.name || "");
      if (m) maxN = Math.max(maxN, parseInt(m[1], 10));
    }
    return makePerson(`Rejected${maxN + 1}`, "Rejected");
  };
  const assertNotSystem = (p) => {
    // #480: the legacy single `Rejected` system person is retired;
    // RejectedN bin persons are ordinary-editable (not system-locked).
    // Keep the guard only for the legacy exact name if it ever appears.
    if (p && p.name === "Rejected")
      throw new Error("'Rejected' is the system person (#165)");
  };

  const isRejectedBin = (name) => /^rejected\d*$/i.test(String(name ?? "").trim());
  // #480: reject is a decision about a positive identity claim — only the
  // faces of a KNOWN, named person are rejectable (mirrors backend
  // is_known_person_name + rejectable_face_ids). UnknownN carries no
  // identity claim; a RejectedN/bin face is already postponed; a
  // personless face carries no claim either.
  const isKnownPersonName = (name) => {
    const n = String(name ?? "").trim();
    return !/^unknown/i.test(n) && !isRejectedBin(n);
  };
  const isRejectableFace = (f) => {
    if (f.person_id == null) return false;
    const p = SNAP.persons.find((x) => x.id === f.person_id);
    return p != null && isKnownPersonName(p.name);
  };

  const fixPrimaries = () => {
    for (const p of SNAP.persons) {
      const fs = SNAP.faces.filter(
        (f) => f.person_id === p.id && f.link_status !== "rejected"
      );
      if (!fs.length) {
        p.primary_face_id = null;
        continue;
      }
      if (!p.primary_face_id || !fs.some((f) => f.id === p.primary_face_id)) {
        fs.sort((a, b) => b.confidence - a.confidence);
        p.primary_face_id = fs[0].id;
        p.primary_pinned = 0;
      }
    }
  };

  // §4.1/#165 assign: rename-in-place when the whole scope is one person
  // with that name; otherwise move/create. CLAIM rule: an assignment
  // always confirms what it touches (incl. rejected faces). Zero-face
  // shells deleted. Group applied on create / rename-in-place (F2) — an
  // empty group seats by state (§4.35). Derived names re-derived.
  const assignPerson = ({ faceIds, name, group, shellIds }) => {
    const name2 = String(name ?? "").trim();
    if (!name2) throw new Error("empty name");
    if (name2.toLowerCase() === "rejected")
      throw new Error("'Rejected' is reserved (#165)");
    if (group) validatePath(group);
    const scope = new Set(faceIds);
    const faces = SNAP.faces.filter((f) => scope.has(f.id));
    const pids = new Set(faces.map((f) => f.person_id).filter((x) => x != null));
    const target = getPerson(name2);
    if (target && /^unknown/i.test(target.name))
      throw new Error("cannot assign an UnknownN name");
    if (pids.size === 1) {
      const pid = [...pids][0];
      const p = SNAP.persons.find((x) => x.id === pid);
      if (p && p.name === name2) {
        // rename in place: claim first, then the group lands (or the seat)
        for (const f of faces) f.link_status = "confirmed";
        p.groups = group ? [group] : [seatFor(p.id)];
        recount(); fixPrimaries(); return;
      }
      // #178 — backend parity (db::assign_person's single_renamable):
      // the whole scope on ONE UnknownN or RejectedN bin with a name
      // that is NOT taken renames IN PLACE — same id (the pane/tree
      // anchor survives); claim first, then the real group lands or
      // the seat derives by state (⇒ Accepted once claimed)
      if (!target && p && (/^unknown/i.test(p.name) || /^rejected\d+$/i.test(p.name))) {
        for (const f of faces) f.link_status = "confirmed";
        p.name = name2;
        p.groups = group ? [group] : [seatFor(p.id)];
        rederiveNames(); recount(); fixPrimaries(); return;
      }
    }
    const dest = target ?? makePerson(name2, group); // F2: an existing target's group is never touched
    // v2.0 (#400/§4.60): an explicit assignment to a soft-deleted person's
    // name resurrects it (state → 'created', a deliberate act like a
    // claim); its hidden faces become visible again and these merge in.
    if (dest.state === "deleted") dest.state = "created";
    for (const f of faces) {
      f.person_id = dest.id;
      f.link_status = "confirmed";
    }
    // emptied owners and explicit faceless `shellIds` (§4.28/v34.1)
    // are deleted in-transaction (db.rs: inline for named/Unknown
    // shells, §4.27 sweep for RejectedN) — except soft-deleted rows
    // (§4.60) and the legacy bare `Rejected` (#562)
    const candidates = new Set([...pids, ...(shellIds ?? [])]);
    candidates.delete(dest.id);
    for (const pid of candidates) {
      const p = SNAP.persons.find((x) => x.id === pid);
      if (!p || p.state === "deleted" || p.name === "Rejected") continue;
      if (!SNAP.faces.some((f) => f.person_id === pid && f.state !== "discarded")) {
        for (const f of SNAP.faces)
          if (f.person_id === pid && f.state === "discarded") f.person_id = dest.id;
        SNAP.persons = SNAP.persons.filter((x) => x.id !== pid);
      }
    }
    reseat(dest);
    rederiveNames(); recount(); fixPrimaries();
  };

  const cmd = {
    get_snapshot: () => {
      // #185: the no-usable-database case — the load fails exactly like
      // the real backend (sqlite: no such table on an empty file)
      if (window.__MOCK_NO_DB__)
        throw new Error("no such table: images (sqlite)");
      // #208: the stamp travels with the snapshot (backend parity: read
      // before the data — one serialization serves both)
      // §4.58 (#397): snapText() — discarded faces leave the snapshot
      const text = snapText();
      return { version: stampOf(text), ...JSON.parse(text) };
    },
    // #208 — the focus/visibility reload's cheap probe
    // §4.58 (#397): the probe stamps the SAME serialization as the
    // snapshot (snapText) — a discarded face leaves the visible rows,
    // so the raw stamp would miss the change
    get_data_version: () => stampOf(snapText()),
    assign_person: assignPerson,
    accept_faces: ({ faceIds }) => {
      // #480 D2 / §4.3: plain ✓ confirms every face, rejected included.
      // A rejected face sits on its RejectedN bin person; confirming it
      // makes the bin person an ordinary accepted person (reseatAll
      // re-seats by state, §4.35/D1). Discarded rows are lifecycle-gone
      // and stay out of the visible snapshot; accepting them is a no-op
      // in practice but we keep the guard explicit.
      const scope = new Set(faceIds);
      for (const f of SNAP.faces)
        if (scope.has(f.id) && f.state !== "discarded")
          f.link_status = "confirmed";
      recount(); fixPrimaries(); reseatAll();
    },
    reject_faces: ({ faceIds }) => {
      // #480 / §4.2: reject only faces of a known, named person. An
      // UnknownN link carries no identity claim and a RejectedN/bin face
      // is already postponed, so those (and personless faces) are
      // skipped — mirrors backend rejectable_face_ids (defence in depth
      // for mixed selections). The mock re-homes to a RejectedN bin
      // person (simplified stand-in; the real backend clusters into
      // RejectedN per-face by embedding).
      const rej = ensureRejectedBin();
      const scope = new Set(faceIds);
      for (const f of SNAP.faces)
        if (scope.has(f.id) && f.state !== "discarded" && isRejectableFace(f)) {
          f.link_status = "rejected";
          f.person_id = rej.id;
        }
      rederiveNames(); recount(); fixPrimaries(); reseatAll();
    },
    discard_faces: ({ faceIds }) => {
      // §4.58 (#397): Delete is PERMANENT — the reject half first
      // (idempotent: an already-rejected face is not re-homed, the
      // re-home is a no-op), then the lifecycle flag, one batch. The
      // row stays in SNAP (ground truth); snapText() hides it from the
      // snapshot and the counts drop it (recount/rederiveNames skip
      // discarded faces, like the backend's recompute).
      // #480: discard routes through the reject-and-rehome path; the
      // simplified mock re-homes to a RejectedN bin person.
      const rej = ensureRejectedBin();
      const scope = new Set(faceIds);
      for (const f of SNAP.faces)
        if (scope.has(f.id)) {
          if (f.link_status !== "rejected") {
            f.link_status = "rejected";
            f.person_id = rej.id;
          }
          f.state = "discarded";
        }
      rederiveNames(); recount(); fixPrimaries(); reseatAll();
      sweepShells(); // #407: discarding a shell's last face sweeps it
    },
    revert_faces: ({ faceIds }) => {
      // §4.59 (#399): Revert restores the import-time link —
      // person_id → provisional_person_id, link_status → 'provisional',
      // single-level (the seed is never overwritten by a move). A NULL
      // provisional person is unrestorable (#495: the frontend raises
      // an error dialog for the count); a vanished/soft-deleted
      // provisional person mints a fresh UnknownN (max-based numbering,
      // backend create_unknown_person parity); a face already on its
      // provisional person with link_status='provisional' is skipped.
      // Both owners re-derive (names/seq/counts/primaries/seats) —
      // rederiveNames() reassigns the contiguous seqs, like a move.
      // Returns the #495 restored/unrestorable counts (merged onto the
      // delta by the wrapper, like RematchResult).
      const scope = new Set(faceIds);
      let restored = 0;
      let unrestorable = 0;
      const replacements = new Map(); // vanished prov → minted UnknownN
      const makeUnknown = () => {
        let maxN = 0;
        for (const p of SNAP.persons) {
          const m = /^Unknown(\d+)$/.exec(p.name);
          if (m) maxN = Math.max(maxN, parseInt(m[1], 10));
        }
        return makePerson(`Unknown${maxN + 1}`, "New");
      };
      for (const f of SNAP.faces) {
        if (!scope.has(f.id) || f.state === "discarded") continue;
        const prov = f.provisional_person_id;
        if (prov == null) { unrestorable++; continue; } // no import-time link
        let target = prov;
        const p = SNAP.persons.find((x) => x.id === prov);
        if (!p || p.state === "deleted") {
          if (replacements.has(prov)) target = replacements.get(prov);
          else {
            target = makeUnknown().id;
            replacements.set(prov, target);
          }
        }
        if (f.person_id === target && f.link_status === "provisional")
          continue; // already there — no-op
        f.person_id = target;
        f.link_status = "provisional";
        restored++;
      }
      rederiveNames(); recount(); fixPrimaries(); reseatAll();
      sweepShells(); // #407: reverting a shell's last face away sweeps it
      return { restored, unrestorable };
    },
    // §4.62 (#422): Rematch re-scans the confirmed NAMED corpus for the
    // scope's eligible provisional UnknownN faces — the face is the unit
    // (one cluster may split across several known persons). FIDELITY: the
    // mock has no embedding math — the stand-in kernel is description
    // equality (a source scores 1.0 against a named person holding a
    // confirmed face of the same description, else 0.0); the corpus scan
    // is id-ordered with a strict-greater comparison, mirroring the
    // backend's lowest-id tie-break. The real cosine rule, gap-proof seqs
    // and corrupt-vector skips are pinned in src-tauri/tests/workflow.rs.
    // The structural rules ARE emulated: eligibility (provisional OR
    // rejected, not discarded, ACTIVE owner — UnknownN, named OR
    // RejectedN, #446/32.13), the named-
    // confirmed corpus (Unknown… and the Rejected family never target), the
    // threshold, the §4.47 no-op (a face already on the winning person AND
    // group is considered, never counted as matched), the provisional
    // preservation (a proposal, not a verdict), derived names/seqs, seats
    // and the emptied-shell sweep (§4.27 — isFamilyPerson only, so a named
    // person emptied of its provisional faces is never swept).
    rematch_faces: ({ faceIds }) => {
      if (!faceIds || faceIds.length === 0) throw new Error("no faces selected");
      const scope = new Set(faceIds);
      const byId = new Map(SNAP.persons.map((p) => [p.id, p]));
      const isUnknown = (n) => /^unknown/i.test(n || "");
      // the corpus owner rule — named, active, never the Rejected family
      // (the bare legacy `Rejected` and the canonical RejectedN both out)
      const corpusOwner = (p) =>
        p != null && p.state !== "deleted" && !isUnknown(p.name) &&
        p.name !== "Rejected" && !/^Rejected\d+$/i.test(p.name);
      const corpus = SNAP.faces
        .filter((f) => f.link_status === "confirmed" && f.state !== "discarded" &&
                       corpusOwner(byId.get(f.person_id)))
        .sort((a, b) => a.id - b.id);
      const threshold = SNAP.settings?.cluster_threshold ?? 0.4;
      let considered = 0;
      let matched = 0;
      const counts = new Map();
      const sources = SNAP.faces
        .filter((f) => scope.has(f.id))
        .sort((a, b) => a.id - b.id);
      for (const f of sources) {
        const owner = byId.get(f.person_id);
        // ineligible faces are skipped, never touched (§4.62). #446: the
        // owner's NAME is not part of eligibility — a provisional face on a
        // NAMED person is re-judgeable too, since the corpus may have grown
        // since the roll was imported. Rejected faces are eligible too
        // (32.13): a matched one un-rejects as a provisional proposal.
        if (f.state === "discarded" ||
            (f.link_status !== "provisional" && f.link_status !== "rejected") ||
            owner == null || owner.state === "deleted")
          continue;
        considered += 1;
        let best = null;
        let bestSim = -1;
        let bestDesc = "";
        for (const c of corpus) {
          const sim = (c.description ?? "") === (f.description ?? "") ? 1 : 0;
          if (sim > bestSim) {
            bestSim = sim;
            best = byId.get(c.person_id);
            bestDesc = c.description ?? "";
          }
        }
        if (best == null || bestSim < threshold) continue; // no match — stays put
        // §4.47 no-op (#446): already on the winning person AND group —
        // considered, never counted as matched, nothing touched.
        if (best.id === f.person_id && bestDesc === (f.description ?? ""))
          continue;
        f.person_id = best.id;
        f.link_status = "provisional"; // a proposal, not a verdict
        matched += 1;
        counts.set(best.id, (counts.get(best.id) ?? 0) + 1);
      }
      rederiveNames(); recount(); fixPrimaries(); reseatAll();
      sweepShells(); // §4.27: an UnknownN emptied by the move is a stale shell
      const by_person = [...counts.entries()]
        .map(([person_id, count]) => ({
          person_id,
          name: byId.get(person_id)?.name ?? "",
          count,
        }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name) ||
                       a.person_id - b.person_id);
      return { considered, matched, by_person };
    },
    set_face_description: ({ faceId, description }) => {
      const f = SNAP.faces.find((x) => x.id === faceId);
      if (!f) throw new Error("no face");
      f.description = description || null;
      rederiveNames();
    },
    // #209: batch twins — the backend runs each in one transaction; the
    // mock replays its per-face handler in call order (db parity)
    set_face_descriptions: ({ faceIds, description }) => {
      for (const faceId of faceIds) cmd.set_face_description({ faceId, description });
    },
    set_primary_face: ({ personId, faceId }) => {
      const p = SNAP.persons.find((x) => x.id === personId);
      if (p) { p.primary_face_id = faceId; p.primary_pinned = 1; }
    },
    set_person_name: ({ personId, name }) => {
      const p = SNAP.persons.find((x) => x.id === personId);
      if (!p) throw new Error("no person");
      assertNotSystem(p); // #165: never rename the system person
      if (String(name).toLowerCase() === "rejected")
        throw new Error("'Rejected' is reserved (#165)");
      const other = getPerson(name);
      if (other && other.id !== personId)
        throw new Error("person already exists: " + name);
      p.name = name;
      rederiveNames();
    },
    set_person_group: ({ personId, group }) => {
      const p = SNAP.persons.find((x) => x.id === personId);
      if (!p) return;
      assertNotSystem(p); // #165
      if (group) validatePath(group);
      p.groups = group ? [group] : [seatFor(p.id)]; // empty ⇒ seat (§4.35)
    },
    set_person_note: ({ personId, note }) => {
      const p = SNAP.persons.find((x) => x.id === personId);
      if (p) p.note = note;
    },
    move_persons_to_group: ({ personIds, group }) => {
      if (group) validatePath(group);
      for (const pid of personIds) {
        const p = SNAP.persons.find((x) => x.id === pid);
        if (!p) continue;
        assertNotSystem(p); // #165
        p.groups = group ? [group] : [seatFor(p.id)]; // empty ⇒ seat (§4.35)
      }
    },
    // #157 (v3.59): tree D&D move — re-home ONE membership per person
    move_persons_between_groups: ({ personIds, fromGroup, toGroup }) => {
      if (toGroup) validatePath(toGroup);
      for (const pid of personIds) {
        const p = SNAP.persons.find((x) => x.id === pid);
        if (!p) continue;
        assertNotSystem(p); // #165
        if (fromGroup !== toGroup)
          p.groups = p.groups.filter((g) => g !== fromGroup);
        if (toGroup) {
          // #165/§4.35: filing replaces the status seat
          p.groups = p.groups.filter((g) => !SEATS.includes(g));
          if (!p.groups.includes(toGroup)) p.groups.push(toGroup);
        } else if (!p.groups.length) {
          p.groups = [seatFor(p.id)]; // last membership removed ⇒ seat
        }
      }
    },
    // #193 (§4.16): a branch/row clash is a SILENT MERGE — a person who
    // sits in both the source and destination branches keeps ONE row at the
    // destination (the source row is dropped, the destination's kept); the
    // rest of the branch rewrites normally. person_groups is
    // UNIQUE(person_id, path), so the rewrite must dedupe, not crash.
    rename_group: ({ oldPath, newPath }) => {
      if (SEATS.includes(oldPath))
        throw new Error("status branches are system furniture (#165)");
      validatePath(newPath || "\u0000"); // empty target is fine; reserved segments are not
      for (const p of SNAP.persons)
        if (p.groups.some((g) => g === oldPath || g.startsWith(oldPath + "|"))) {
          p.groups = [...new Set(p.groups
            .map((g) =>
              g === oldPath ? newPath :
              g.startsWith(oldPath + "|")
                ? newPath + (newPath ? "|" : "") + g.slice(oldPath.length + 1)
                : g)
            .filter(Boolean))];
          if (!p.groups.length) p.groups = [seatFor(p.id)]; // empty ⇒ seat
        }
    },
    delete_group: ({ path }) => {
      if (SEATS.includes(path))
        throw new Error("status branches are system furniture (#165)");
      for (const p of SNAP.persons) {
        p.groups = p.groups.filter(
          (g) => !(g === path || g.startsWith(path + "|")));
        if (!p.groups.length) p.groups = [seatFor(p.id)]; // §4.35
      }
    },
    remove_persons: ({ personIds }) => {
      // §4.60/§4.13 (#400): SOFT delete — the person row becomes
      // state='deleted'; its faces stay linked (not re-homed, not
      // rejected, not discarded) and its person_groups rows survive for
      // an undelete. The snapshot hides the faces (visibleFaces) while
      // the person's counts retain them (#563). gui-design 32.13: a
      // RejectedN bin is removable like any other person — ensureRejectedBin
      // already skips deleted bins, so reject clustering never homes a
      // face onto one (parity with the backend's remove_persons).
      for (const pid of personIds) {
        const p = SNAP.persons.find((x) => x.id === pid);
        if (!p) continue;
        p.state = "deleted";
      }
      recount(); // #563: counts retain the linked faces
    },
    restore_persons: ({ personIds }) => {
      // #563 (§4.60): Undelete — flip state='deleted' rows back to
      // 'created'; groups and linked faces return unchanged (the
      // delta wrapper re-serializes the now-visible faces).
      const restored = SNAP.persons.filter(
        (p) => p.state === "deleted" && personIds.includes(p.id),
      );
      if (restored.length === 0)
        throw new Error("none of the selected persons are deleted");
      for (const p of restored) p.state = "created";
      recount();
    },
    hard_delete_persons: ({ personIds }) => {
      // #494 (§4.60): hard delete of zombies — the `state='deleted'`
      // person rows go for good; their owned faces become discarded
      // residue (#549): state='discarded', person_id/provisional_person_id
      // released (like the Rust delete). Only deleted persons are
      // eligible.
      const gone = new Set(
        SNAP.persons
          .filter((p) => p.state === "deleted" && personIds.includes(p.id))
          .map((p) => p.id),
      );
      if (gone.size === 0) throw new Error("none of the selected persons are deleted");
      SNAP.persons = SNAP.persons.filter((p) => !gone.has(p.id));
      for (const f of SNAP.faces) {
        if (gone.has(f.person_id)) {
          f.state = "discarded";
          f.person_id = null;
        }
        if (gone.has(f.provisional_person_id)) f.provisional_person_id = null;
      }
      recount();
    },
    // #549 (§4.60): the read-only count the hard-delete confirmation
    // states — the visible faces owned by the given persons.
    count_person_faces: ({ personIds }) =>
      SNAP.faces.filter(
        (f) =>
          f.person_id != null &&
          (personIds ?? []).includes(f.person_id) &&
          f.state !== "discarded",
      ).length,
    // v14.0 (#288): the pane's reference faces — the §4.6 machine rule
    // derived live (the mock has no person_refcrops table): per
    // description group of the person's confirmed faces, the top
    // refcrop_n by confidence, excluding the primary, seq 1..n; the
    // filename derives from the face as in db (`<face.name>-<seq>.jpg`).
    // A manual × removal suppresses the derived row (the mock's only
    // durable refcrop state).
    get_refcrops: ({ personId }) => {
      const p = SNAP.persons.find((x) => x.id === personId);
      if (!p) return [];
      const n = (SNAP.settings && SNAP.settings.refcrop_n) || 5;
      const byDesc = new Map();
      for (const f of SNAP.faces)
        if (f.person_id === personId && f.link_status === "confirmed"
            && f.id !== p.primary_face_id) {
          const d = f.description || "";
          if (!byDesc.has(d)) byDesc.set(d, []);
          byDesc.get(d).push(f);
        }
      const rows = [];
      for (const [desc, faces] of byDesc) {
        faces.sort((a, b) => b.confidence - a.confidence);
        faces.slice(0, n).forEach((f, i) =>
          rows.push({
            face_id: f.id,
            seq: i + 1,
            description: desc,
            pinned: false,
            filename: `${f.name}-${i + 1}.jpg`,
          }));
      }
      return rows.filter(
        (r) => !refcropRemoved.has(personId + ":" + r.face_id));
    },
    add_refcrop: () => {}, // the confirmed face already surfaces
    remove_refcrop: ({ personId, faceId }) => {
      refcropRemoved.add(personId + ":" + faceId);
    },
    open_image: () => {},
    // #272/#284 — the system-opener commands: the mock has no desktop
    // session; a check only counts the calls (C64's Open roll path)
    open_roll: () => {},
    open_dir: () => {},
    // #528: About → User manual… — same no-op contract; C84 counts it
    open_manual: () => {},
    // #298/#300 — the annotated export: a dumb writer + the open-after
    // opener; the C70 check counts the open_image_file calls
    save_image_file: () => {},
    open_image_file: () => {},
    // #174/C34 — same contract as db::rotate_image: the delta
    // normalised to [0,360), added to the stored rotation mod 360;
    // #183: the delta CASCades to every crop on the image (db parity)
    rotate_image: ({ imageId, delta }) => {
      const img = SNAP.images.find((x) => x.id === imageId);
      if (!img) throw new Error("image not found");
      const d = ((delta % 360) + 360) % 360;
      img.rotation = ((img.rotation ?? 0) + d) % 360;
      for (const f of SNAP.faces)
        if (f.image_id === imageId)
          f.rotation = ((f.rotation ?? 0) + d) % 360;
      return img.rotation;
    },
    // #209: batch twin — one call for a whole thumbnail scope (db parity)
    rotate_images: ({ imageIds, delta }) => {
      for (const imageId of imageIds) cmd.rotate_image({ imageId, delta });
    },
    // #183 — same contract as db::rotate_face: the per-crop correction —
    // the image and the image's other crops never move
    rotate_face: ({ faceId, delta }) => {
      const f = SNAP.faces.find((x) => x.id === faceId);
      if (!f) throw new Error("face not found");
      const d = ((delta % 360) + 360) % 360;
      f.rotation = ((f.rotation ?? 0) + d) % 360;
      return f.rotation;
    },
    // #452 — same contract as db::flip_image: the axis bit TOGGLES
    // (lr: none↔lr, tb↔both; tb: none↔tb, lr↔both — there is no
    // `both` action); the flip CASCades the same bit to every crop on
    // the image (db parity), and an invalid axis is refused
    flip_image: ({ imageId, axis }) => {
      const img = SNAP.images.find((x) => x.id === imageId);
      if (!img) throw new Error("image not found");
      const toggle = (inv) => {
        if (axis === "lr")
          return inv === "none" ? "lr" : inv === "lr" ? "none"
               : inv === "tb" ? "both" : "tb";
        if (axis === "tb")
          return inv === "none" ? "tb" : inv === "tb" ? "none"
               : inv === "lr" ? "both" : "lr";
        throw new Error("mock: invalid flip axis " + axis);
      };
      img.inversion = toggle(img.inversion ?? "none");
      for (const f of SNAP.faces)
        if (f.image_id === imageId) f.inversion = toggle(f.inversion ?? "none");
    },
    // #452: batch twin — one call for a whole thumbnail scope (db
    // parity: a repeated id flips once, an empty selection is refused)
    flip_images: ({ imageIds, axis }) => {
      if (!imageIds || imageIds.length === 0) throw new Error("no images selected");
      for (const imageId of new Set(imageIds))
        cmd.flip_image({ imageId, axis });
    },
    person_face_clusters: ({ personId }) => {
      // mirrors db.rs §4.9 (#457): one entry per reference set — the
      // mock has no embeddings, so each non-rejected, non-discarded
      // face "matches" its own description group (the stand-in for
      // the max-cosine rule, pinned in workflow.rs). A confirmed-only
      // mock once rendered an empty centre for a provisional-only
      // person — the pool keeps provisional faces (an unknown's
      // reference set is built from them too).
      const fs = SNAP.faces.filter(
        (f) => f.person_id === personId && f.link_status !== "rejected"
        && f.state !== "discarded");
      if (fs.length === 0) return [];
      const groups = new Map();
      for (const f of fs) {
        const desc = f.description ?? "";
        if (!groups.has(desc)) groups.set(desc, []);
        groups.get(desc).push({ face_id: f.id, sim: 0.9, mean: 0.9 });
      }
      return [...groups.entries()].map(([description, faces]) => ({ description, faces }));
    },
    face_similarities: ({ personId }) => {
      // mirrors db.rs §4.9 (#454): one row per NON-DISCARDED face of the
      // person — every link status, rejected included — scoring against
      // the reference. Synthetic scores (0.1*(id % 10), deterministic):
      // the mock has no embeddings, and the varying values let the GUI
      // suite pin the Status mode's within-section accuracy ordering
      // (C94); ties keep snapshot order (stable sort, §4.9).
      return SNAP.faces
        .filter((f) => f.person_id === personId && f.state !== "discarded")
        .map((f) => ({ face_id: f.id, sim: 0.1 * (f.id % 10) }));
    },
    get_settings: () => JSON.parse(JSON.stringify(SNAP.settings)),
    set_settings: ({ settings }) => {
      SNAP.settings = settings;
    },
    // #303 (rule 52): the environment dialog's header — the mock
    // mirrors repo mode (a checkout with a .env), independent of the
    // no-DB probe (the settings file resolves even without a database)
    get_config_info: () => ({
      mode: "repo",
      configPath: "/mock/config/whotrc.json",
      dbPath: "/mock/data/faces.db",
      envSource: "dotenv",
      // #322: the malformed-settings report is absent in the mock
      configError: null,
    }),
    // #212: binary image delivery — ONE framed batch per call (the
    // WHOTIMG container of db::encode_image_batch / src/imageBatch.ts);
    // a real tiny JPEG stands in for the DB blobs (never pixel-checked).
    // Capture mode (screencapture-design §2.2): with the sidecar loaded,
    // the real blob per (kind, id) is returned; kinds mirror the backend
    // (face → faces.preview, thumb → images.thumbnail, preview →
    // images.preview); ids without a blob fall back to the placeholder
    get_image_batch: ({ kind, ids }) =>
      encodeImageBatch(ids.map((id) => [id, blobFor(kind, id)])),
    // #167: the import runner — scan_import_dir consults the seeded
    // window.__MOCK_ROLL_DIRS__ ({path: imageCount}) and answers the
    // #169 recursive boolean (≥ 1 anywhere ⇒ true); start_import
    // simulates the child: a scripted line stream over timers, then an
    // exit; stop_import "kills" it. window.__MOCK_IMPORT__ exposes the
    // live slot to test scripts.
    scan_import_dir: ({ path }) =>
      ((window.__MOCK_ROLL_DIRS__ ?? {})[path] ?? 0) > 0,
    // #185/#186 (§4.36): path + the USABLE-database probe (schema
    // present — gates the --create-db offer; the no-DB flow flips it)
    get_import_info: () => ({
      dbPath: "/mock/data/faces.db",
      dbExists: !window.__MOCK_NO_DB__,
    }),
    start_import: ({ options }) => {
      if (imp.running) throw new Error("an import is already running");
      if (options.createDb && options.dryRun)
        throw new Error("--create-db cannot be combined with --dry-run (creation is a write)");
      const lines = [
        `WhoT import_roll — ${options.dryRun ? "DRY RUN — no writes" : "import"}`,
        `roll dir  : ${options.rollDir}`,
        `recursive : ${options.recursive ? "yes" : "no"}`,
        `threshold : ${options.threshold}  (model insightface:buffalo_l)`,
        `provider  : ${options.gpu ? "gpu (MIGraphX, --gpu)" : "cpu (default, --gpu to opt in)"}`,
        `database  : /mock/data/faces.db`,
        `scanned 3 image(s)`,
        "done — imported 3 image(s), 3 face(s)",
      ];
      imp.running = true; imp.killed = false; imp.exit = null;
      imp.lines = []; imp.since = 0; imp.started = Date.now();
      imp.opts = options;
      // capture knob (screencapture-design §2.3): __MOCK_IMPORT_LINE_MS__
      // slows the scripted stream so a capture can photograph a run still
      // in progress (Stop available); the contract suite keeps 120 ms
      lines.forEach((l, i) => {
        imp.timers.push(setTimeout(() => {
          if (!imp.running) return;
          imp.lines.push(l);
          if (i === lines.length - 1) {
            imp.running = false; imp.exit = 0;
            window.__MOCK_IMPORT__ = imp;
          }
        }, (window.__MOCK_IMPORT_LINE_MS__ ?? 120) * (i + 1)));
      });
      window.__MOCK_IMPORT__ = imp;
      return imp_status(0);
    },
    stop_import: () => {
      if (!imp.running) return false;
      imp.timers.forEach(clearTimeout); imp.timers = [];
      imp.running = false; imp.killed = true; imp.exit = null;
      window.__MOCK_IMPORT__ = imp;
      return true;
    },
    get_import_status: ({ since }) => imp_status(since ?? 0),
    // #162: the native folder picker (tauri-plugin-dialog) — tests seed
    // window.__MOCK_DIALOG_PICK__ with the path to "select" (null = cancel)
    "plugin:dialog|open": () => Promise.resolve(window.__MOCK_DIALOG_PICK__ ?? null),
  };

  // #219 — the delta snapshot protocol: every mutating command returns a
  // `Delta` (the touched rows + the new stamp) instead of nothing, so the
  // GUI applies the diff locally instead of re-fetching the whole
  // snapshot. The mock returns the FULL current rows as the delta (a
  // mock simplification — touched-only optimisation is tested in Rust;
  // applyDelta's upsert/removed handling is what the mock exercises).
  // §4.60 (#400): `remove_persons` is a SOFT delete — the person row
  // rides the delta with state='deleted' and its faces leave via
  // removedFaces (they stay linked in the DB for an undelete).
  // #281: `base` is the stamp BEFORE the mutation (backend parity: the
  // command's pre-write read) — the GUI's staleness check compares it
  // against its applied stamp, so the mock must chain it exactly like
  // the backend or every delta would look stale and force a refresh.
  const delta = (removed = [], base, removedFaces = []) => {
    // §4.58 (#397): snapText() — the delta carries the VISIBLE rows;
    // removedFaces names the rows that left (the GUI drops them)
    const text = snapText();
    return {
      ...JSON.parse(text),
      version: stampOf(text),
      base: base ?? stampOf(text),
      drifted: false,
      removed,
      removedFaces,
    };
  };
  for (const name of [
    "assign_person", "accept_faces", "reject_faces", "set_face_description",
    "set_face_descriptions", "set_primary_face", "set_person_name",
    "set_person_group", "set_person_note", "move_persons_to_group",
    "move_persons_between_groups", "rename_group", "delete_group",
    "remove_persons", "hard_delete_persons", "discard_faces", "revert_faces", "rematch_faces",
    "add_refcrop", "remove_refcrop",
    "rotate_image", "rotate_images", "rotate_face",
    "flip_image", "flip_images",
  ]) {
    const orig = cmd[name];
    cmd[name] = (args) => {
      // §4.60 (#400): soft-delete — the person row RIDES the delta with
      // state='deleted' (it is not in `removed`); its faces leave the
      // working view via removedFaces (they stay linked in the DB).
      const removed = [];
      // §4.58 (#397): Delete returns the discarded ids as removedFaces
      const removedFaces =
        name === "discard_faces"
          ? [...(args?.faceIds ?? [])]
          : name === "remove_persons"
            ? SNAP.faces
                .filter(
                  (f) =>
                    (args?.personIds ?? []).includes(f.person_id) &&
                    f.state !== "discarded",
                )
                .map((f) => f.id)
            : name === "hard_delete_persons"
              ? SNAP.faces
                  .filter((f) => {
                    // #549: the purge discards the visible faces owned
                    // by the selected ZOMBIES — they leave via removedFaces
                    if (f.state === "discarded" || f.person_id == null) return false;
                    return (
                      (args?.personIds ?? []).includes(f.person_id) &&
                      SNAP.persons.some(
                        (p) => p.id === f.person_id && p.state === "deleted",
                      )
                    );
                  })
                  .map((f) => f.id)
              : [];
      const base = stampOf(snapText()); // #281: pre-write stamp
      // #407 (§4.27): Delete/Revert/Rematch sweep emptied family shells
      // in the same write — the swept ids ride `removed` so the GUI drops
      // the rows instead of keeping stale shells until a full refresh
      const preFam =
        name === "discard_faces" || name === "revert_faces" || name === "rematch_faces"
          ? new Set(SNAP.persons.filter(isFamilyPerson).map((p) => p.id))
          : null;
      // #494: hard-deleted zombie rows ride `removed` so the GUI drops
      // them (the handler itself deletes the rows)
      const preDeleted =
        name === "hard_delete_persons"
          ? new Set(SNAP.persons.filter((p) => p.state === "deleted").map((p) => p.id))
          : null;
      const preAssignPersons =
        name === "assign_person"
          ? new Set(SNAP.persons.map((p) => p.id))
          : null;
      const res = orig(args);
      if (preAssignPersons)
        for (const id of preAssignPersons)
          if (!SNAP.persons.some((p) => p.id === id)) removed.push(id);
      if (preFam)
        for (const id of preFam)
          if (!SNAP.persons.some((p) => p.id === id)) removed.push(id);
      if (preDeleted)
        for (const id of preDeleted)
          if (!SNAP.persons.some((p) => p.id === id)) removed.push(id);
      const d = delta(removed, base, removedFaces);
      // §4.62 (#422): RematchResult carries the toast counts beside the
      // delta — the handler's extra fields ride the delta (the other
      // handlers in this list return nothing)
      return res && typeof res === "object" ? { ...d, ...res } : d;
    };
  }

  // #219 acceptance — invocation counter for regression tests: C63
  // asserts a verdict applies its delta locally instead of re-fetching
  // the snapshot. Fresh per page load (the suite's clean-slate model).
  window.__MOCK_CALLS__ = {};
  window.__TAURI_INTERNALS__ = {
    invoke: (command, args) =>
      ready
        .then(() => {
          window.__MOCK_CALLS__[command] =
            (window.__MOCK_CALLS__[command] ?? 0) + 1;
          const fn = cmd[command];
          if (!fn) throw new Error("mock: unknown command " + command);
          return fn(args ?? {});
        })
        .catch((e) => {
          console.error("mock invoke failed:", command, e);
          throw e;
        }),
  };
  window.__TAURI__ = {
    event: { listen: () => Promise.resolve(() => {}), emit: () => Promise.resolve() },
    dialog: { message: (o) => alert(o.message) },
  };

  ready = fetch("/snap.json")
    .then((r) => {
      if (!r.ok) throw new Error("snap.json HTTP " + r.status);
      return r.json();
    })
    .then((s) => {
      SNAP = s;
      // v2.0 (#395/#399): provisional_person_id is an internal backend
      // column (the import-time link, never serialized to the frontend).
      // The mock seeds it from the fixture's person_id — the face's
      // current owner IS its import-time owner until a move rewrites
      // person_id. assign/reject/discard only touch person_id, so the
      // seed survives (backend: "never overwritten by assign_person").
      for (const f of SNAP.faces)
        if (f.provisional_person_id == null)
          f.provisional_person_id = f.person_id;
      nextPersonId = Math.max(0, ...SNAP.persons.map((p) => p.id)) + 1;
      window.__MOCK_SNAP = SNAP;
      // capture mode (screencapture-design §2.1/§2.2): the blob sidecar
      // is loaded ONLY when the page URL carries ?images=1 (the capture
      // script's navigations); contract runs never request it, so the
      // placeholder path stands byte-for-byte. A 404 also leaves
      // IMG_BLOBS null — the mock is ready either way
      const wantImages =
        new URLSearchParams(location.search).get("images") === "1";
      return wantImages
        ? fetch("/snap_images.json")
            .then((r) => (r.ok ? r.json() : null))
            .then((b) => { IMG_BLOBS = b; })
            .catch(() => { IMG_BLOBS = null; })
        : null;
    })
    .then(() => {
      window.__MOCK_READY__ = true;
    })
    .catch((e) => {
      window.__MOCK_ERROR__ = String(e);
      throw e;
    });
})();
