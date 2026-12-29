// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

//! Integration tests over a self-built fixture DB (review).
//!
//! The database is created from `database/schema.sql` + deterministic seeded
//! rows — no local `data/faces.db` needed, so the suite runs on a fresh clone
//! and in CI.
//!
//! Fixture:
//! imports: 1 ('/tmp/roll1')
//! images: 1 'a.jpg', 2 'b.jpg', 3 'c.jpg'
//! persons: 1 Unknown1 (faces 1,2,6 — conf .90/.80/.60, 3 faces)
//! 2 Unknown2 (face 3 — conf .70, single face)
//! 3 Unknown3 (faces 4,5 — conf .95/.85)
//! embeddings (dim 4): cos(1,2)=.9, cos(1,6)=.8, cos(4,5)=.98, others 0

use rusqlite::{params, Connection};
use std::path::PathBuf;
use whotapp_lib::db::{self, Paths, Settings};

const SCHEMA: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../database/schema.sql");
const NOW: &str = "2026-10-15T00:00:00";

fn fixture_paths(name: &str) -> Paths {
    let root: PathBuf =
        std::env::temp_dir().join(format!("whot-test-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    let paths = Paths { root: root.clone(), db: root.join("faces.db"), config: root.join("whotrc.json"), mode: "repo", env_source: "dotenv" };
    let con = Connection::open(&paths.db).unwrap();
    con.execute_batch(&std::fs::read_to_string(SCHEMA).unwrap()).unwrap();
    seed(&con);
    paths
}

fn seed(con: &Connection) {
    con.execute(
        "INSERT INTO imports(id, path, started_at) VALUES (1, '/tmp/roll1', ?)",
        params![NOW],
    ).unwrap();
    for (id, name) in [(1, "a.jpg"), (2, "b.jpg"), (3, "c.jpg")] {
        con.execute(
            "INSERT INTO images(id, content_hash, width, height, primary_path, state,
                                orientation, type, created_at)
             VALUES (?, ?, 100, 100, ?, 'scanned', 'landscape', 'processed', ?)",
            params![id, format!("{id:0>64}"), name, NOW],
        ).unwrap();
    }
    for (id, name) in [(1, "Unknown1"), (2, "Unknown2"), (3, "Unknown3")] {
        con.execute(
            "INSERT INTO persons(id, name, state, created_at) VALUES (?, ?, 'created', ?)",
            params![id, name, NOW],
        ).unwrap();
        // §4.35: every fresh cluster is seated — all seed faces are
        // provisional, so the derived seat is `New`
        con.execute(
            "INSERT INTO person_groups(person_id, path) VALUES (?, 'New')",
            params![id],
        ).unwrap();
    }
    // (face id, image, person, seq, confidence, embedding)
    let faces: [(i64, i64, i64, i64, f64, [f32; 4]); 6] = [
        (1, 1, 1, 1, 0.90, [1.0, 0.0, 0.0, 0.0]),
        (2, 1, 1, 2, 0.80, [0.9, 0.43589, 0.0, 0.0]),
        (6, 1, 1, 3, 0.60, [0.8, 0.6, 0.0, 0.0]),
        (3, 2, 2, 1, 0.70, [0.0, 1.0, 0.0, 0.0]),
        (4, 3, 3, 1, 0.95, [0.0, 0.0, 1.0, 0.0]),
        (5, 3, 3, 2, 0.85, [0.0, 0.0, 0.98058, 0.19612]),
    ];
    for (fid, img, pid, seq, conf, vec) in faces {
        con.execute(
            "INSERT INTO faces(id, image_id, x, y, w, h, person_id, name, seq, confidence,
                               preview, detected_in_import_id, created_at)
             VALUES (?, ?, ?, 0, 10, 10, ?, ?, ?, ?, ?, 1, ?)",
            params![fid, img, (seq - 1) * 20, pid, format!("Unknown{pid}-{seq}"), seq,
                    conf, vec![0u8; 8], NOW],
        ).unwrap();
        con.execute(
            "INSERT INTO face_embeddings(face_id, model, dim, vector, created_at)
             VALUES (?, 'insightface:buffalo_l', 4, ?, ?)",
            params![fid, vec.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>(), NOW],
        ).unwrap();
    }
}

// ---------------------------------------------------------------- rematch helpers

/// Seed an extra named person with one confirmed face (a rematch target),
/// bypassing `assign_person` so the fixture's Unknown clusters stay intact.
fn add_named_person(con: &Connection, id: i64, name: &str, seat: &str) {
    con.execute(
        "INSERT INTO persons(id, name, state, created_at) VALUES (?, ?, 'created', ?)",
        params![id, name, NOW],
    ).unwrap();
    con.execute(
        "INSERT INTO person_groups(person_id, path) VALUES (?, ?)",
        params![id, seat],
    ).unwrap();
}

#[allow(clippy::too_many_arguments)]
fn add_face(
    con: &Connection,
    id: i64,
    image_id: i64,
    person_id: i64,
    x: i64,
    seq: i64,
    description: Option<&str>,
    link_status: &str,
    state: &str,
    vec: [f32; 4],
) {
    let key = description.unwrap_or("");
    con.execute(
        "INSERT INTO faces(id, image_id, x, y, w, h, person_id, name, seq, description,
                           description_key, link_status, state, preview,
                           detected_in_import_id, created_at)
         VALUES (?, ?, ?, 0, 10, 10, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)",
        params![
            id, image_id, x, person_id, format!("X-{seq}"), seq, description, key,
            link_status, state, vec![0u8; 8], NOW
        ],
    ).unwrap();
    con.execute(
        "INSERT INTO face_embeddings(face_id, model, dim, vector, created_at)
         VALUES (?, 'insightface:buffalo_l', 4, ?, ?)",
        params![
            id,
            vec.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>(),
            NOW
        ],
    ).unwrap();
}

// ---------------------------------------------------------------- baseline

#[test]
fn full_workflow() {
    let p = fixture_paths("full");

    // snapshot sanity
    let s = db::snapshot(&p).unwrap();
    assert_eq!(s.persons.len(), 3);
    assert_eq!(s.faces.len(), 6);
    assert_eq!(s.images.len(), 3);
    assert_eq!(s.imports.len(), 1);

    // 1) rename the whole Unknown3 cluster in place
    db::assign_person(&p, &[4, 5], "Carol", "family|test", &[]).unwrap();
    let s = db::snapshot(&p).unwrap();
    let carol = s.persons.iter().find(|x| x.name == "Carol").unwrap();
    assert_eq!(carol.groups, vec!["family|test".to_string()]);
    assert_eq!(carol.counts.confirmed, 2);
    let prim = carol.primary_face_id.expect("primary backfilled");
    assert!(prim == 4 || prim == 5);
    // refcrops: the other confirmed face, primary excluded (§4.6)
    let rc = db::get_refcrops(&p, carol.id).unwrap();
    assert_eq!(rc.len(), 1);
    assert_eq!(rc[0].face_id, if prim == 4 { 5 } else { 4 });

    // 2) description normalisation + derived name (§4.4)
    db::set_face_description(&p, 5, "  beard | glasses ").unwrap();
    let s = db::snapshot(&p).unwrap();
    let f5 = s.faces.iter().find(|f| f.id == 5).unwrap();
    assert_eq!(f5.description.as_deref(), Some("beard|glasses"));
    assert!(f5.name.starts_with("Carol-beard|glasses-"), "{}", f5.name);

    // 3) reject / claim roundtrip (§4.2/§4.3/§4.35/#480): reject re-homes
    // the face onto a RejectedN cluster person, plain accept confirms it
    // (#480 D2), an assignment claims it back
    db::set_link_status(&p, &[5], "rejected").unwrap();
    let s = db::snapshot(&p).unwrap();
    let f5 = s.faces.iter().find(|f| f.id == 5).unwrap();
    assert_eq!(f5.link_status, "rejected");
    let rej = s.persons.iter().find(|x| x.name == "Rejected1").unwrap();
    assert_eq!(f5.person_id, Some(rej.id), "reject re-homes onto a RejectedN cluster person");
    assert_eq!(rej.groups, vec!["Rejected".to_string()], "the cluster seat");
    assert!(s.persons.iter().find(|x| x.name == "Carol").unwrap().primary_face_id != Some(5));
    db::set_link_status(&p, &[5], "confirmed").unwrap();
    let s = db::snapshot(&p).unwrap();
    assert_eq!(
        s.faces.iter().find(|f| f.id == 5).unwrap().link_status,
        "confirmed",
        "plain accept confirms a bin face (#480 D2)"
    );
    db::assign_person(&p, &[5], "Carol", "family|test", &[]).unwrap(); // the claim
    let s = db::snapshot(&p).unwrap();
    assert_eq!(
        s.faces.iter().find(|f| f.id == 5).unwrap().link_status,
        "confirmed",
        "assignment claims (#165)"
    );

    // 4) #440: clustering ignores descriptions — Carol's faces 4+5 are
    // cos .85 apart (>= 0.5) so they cluster together despite face 5's
    // 'beard|glasses' description from step 2; one flat cluster list and
    // no appearance partition (#444)
    let cl = db::person_face_clusters(&p, carol.id, 0.5).unwrap();
    // #457: each confirmed face clusters under its own reference set
    // (the leave-one-out self-fallback returns 1.0), so Carol's two
    // description groups stay partitioned
    assert_eq!(cl.len(), 2, "one entry per description group (#457)");
    let all: Vec<i64> = cl.iter().flat_map(|c| &c.faces).map(|c| c.face_id).collect();
    assert!(all.contains(&4) && all.contains(&5), "both Carol faces clustered: {all:?}");
    for entry in &cl {
        assert_eq!(entry.faces.len(), 1, "each set holds its own face: {entry:?}");
    }

    // 5) name validation + no-op self rename
    assert!(db::assign_person(&p, &[3], "Unknown99", "", &[]).is_err());
    assert!(db::set_person_name(&p, carol.id, "Carol").is_ok());

    // 6) settings round-trip
    db::set_settings(&p, Settings { cluster_threshold: 0.5, refcrop_n: 3, ..Settings::default() }).unwrap();
    assert_eq!(db::get_settings(&p).unwrap().refcrop_n, 3);
    assert_eq!(db::get_settings(&p).unwrap().face_filter, db::FaceFilter::All);

    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

// ---------------------------------------------------------------- regressions

/// manual pins must survive refcrop recomputation (design §4.6).
/// The pinned face (conf .85) is *inside* the auto top-N, which is exactly
/// the case where INSERT OR REPLACE evicts the pin row.
#[test]
fn pin_survives_recompute() {
    let p = fixture_paths("pin");
    db::set_link_status(&p, &[4, 5], "confirmed").unwrap();
    db::set_primary_face(&p, 3, 4).unwrap();
    db::add_refcrop(&p, 3, 5).unwrap();
    // trigger two recomputes WITHOUT moving the pinned face — since a
    // reject re-homes the face and takes its refcrop rows with it
    db::set_face_description(&p, 4, "hat").unwrap();
    db::set_link_status(&p, &[4], "confirmed").unwrap();
    let rc = db::get_refcrops(&p, 3).unwrap();
    let pin = rc.iter().find(|r| r.face_id == 5)
        .expect("pinned face must survive recompute");
    assert!(pin.pinned, "pin flag lost");
    assert_eq!(pin.description, "", "pinned row must keep its appearance group");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// rejecting a person's primary face must trigger reassignment (§4.2).
#[test]
fn rejected_primary_reassigned() {
    let p = fixture_paths("rejprim");
    // #480: reject is offered only on a KNOWN, named person — assign the
    // cluster to a real name (confirms the faces and renames Unknown1 →
    // Alice in one step), so the reject below has a known origin
    db::assign_person(&p, &[1, 2, 6], "Alice", "", &[]).unwrap();
    let s = db::snapshot(&p).unwrap();
    let alice = s.persons.iter().find(|x| x.name == "Alice").unwrap();
    assert_eq!(alice.primary_face_id, Some(1), "highest confidence (.90) wins");
    db::set_link_status(&p, &[1], "rejected").unwrap();
    let s = db::snapshot(&p).unwrap();
    let alice = s.persons.iter().find(|x| x.name == "Alice").unwrap();
    assert_eq!(alice.primary_face_id, Some(2), "rejected face must not stay primary");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// merging into an existing person must keep that person's group (§4.1).
#[test]
fn assign_existing_keeps_group() {
    let p = fixture_paths("group");
    db::assign_person(&p, &[4, 5], "Alice", "family|test", &[]).unwrap();
    // merge Unknown2's face into Alice with an EMPTY group argument
    db::assign_person(&p, &[3], "Alice", "", &[]).unwrap();
    let s = db::snapshot(&p).unwrap();
    let alice = s.persons.iter().find(|x| x.name == "Alice").unwrap();
    assert_eq!(alice.groups, vec!["family|test".to_string()],
               "existing person's group path must not be clobbered");
    let f3 = s.faces.iter().find(|f| f.id == 3).unwrap();
    assert_eq!(f3.person_id, Some(alice.id));
    assert_eq!(f3.link_status, "confirmed");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// moving a middle-seq face out and another face in must not reuse a seq
/// (design §4.7: labels stay unique within a person).
#[test]
fn seq_unique_after_move_out_and_in() {
    let p = fixture_paths("seq");
    db::assign_person(&p, &[1, 2, 6], "Dave", "", &[]).unwrap();  // Unknown1 → Dave (seqs 1,2,3)
    let s = db::snapshot(&p).unwrap();
    let dave_id = s.persons.iter().find(|x| x.name == "Dave").unwrap().id;
    db::assign_person(&p, &[2], "Bob", "", &[]).unwrap();        // move seq-2 face out → gap {1,3}
    db::assign_person(&p, &[3], "Dave", "", &[]).unwrap();       // move Unknown2's face in
    let s = db::snapshot(&p).unwrap();
    let names: Vec<String> = s.faces.iter()
        .filter(|f| f.person_id == Some(dave_id))
        .map(|f| f.name.clone())
        .collect();
    assert_eq!(names.len(), 3); // f1 (seq 1), f6 (seq 3), f3 (must get seq 4)
    let mut uniq = names.clone();
    uniq.sort();
    uniq.dedup();
    assert_eq!(names.len(), uniq.len(), "duplicate face names within person: {names:?}");
    let f3 = s.faces.iter().find(|f| f.id == 3).unwrap();
    assert_eq!(f3.seq, 4, "incoming face must get MAX(seq)+1 = 4, got {}", f3.seq);
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// → renaming an UnknownN keeps the person's group rows —
/// memberships are never dropped by a rename (a legacy `Unknown`
/// seat value can only survive in old data; the fix script rewrites it
/// to a status seat, and the fixture carries the `New` seat).
#[test]
fn rename_unknown_keeps_group_rows() {
    let p = fixture_paths("rename");
    let s = db::snapshot(&p).unwrap();
    let u2 = s.persons.iter().find(|x| x.name == "Unknown2").unwrap();
    assert_eq!(u2.groups, vec!["New".to_string()]);
    db::set_person_name(&p, 2, "Erin").unwrap();
    let s = db::snapshot(&p).unwrap();
    let erin = s.persons.iter().find(|x| x.name == "Erin").unwrap();
    assert_eq!(erin.groups, vec!["New".to_string()], "rename keeps the rows (#165/#153)");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// duplicated ids are deduped, not an error.
#[test]
fn duplicate_face_ids_accepted() {
    let p = fixture_paths("dup");
    db::assign_person(&p, &[3, 3], "Alice", "", &[]).unwrap();
    let s = db::snapshot(&p).unwrap();
    assert!(s.persons.iter().any(|x| x.name == "Alice"));
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// the connection must set a busy timeout (importer runs concurrently).
#[test]
fn busy_timeout_set() {
    let p = fixture_paths("busy");
    let con = db::connect(&p).unwrap();
    let t: i64 = con
        .query_row("SELECT timeout FROM pragma_busy_timeout()", [], |r| r.get(0))
        .unwrap();
    assert!(t > 0, "busy_timeout not set");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// the pooled connection carries the 64 MiB page cache (#453) — SQLite's
/// 2 MiB default is ~0.03% of a multi-GB faces.db. cache_size is
/// per-connection and not persisted, so the open is the only place it
/// can be set (backend-design §3).
#[test]
fn cache_size_set() {
    let p = fixture_paths("cache");
    let con = db::connect(&p).unwrap();
    let n: i64 = con
        .query_row("SELECT * FROM pragma_cache_size()", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, -64000, "cache_size not set to -64000 KiB");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// ${VAR} falls back to the process environment; unknown refs literal.
#[test]
fn env_process_fallback() {
    let root = std::env::temp_dir().join(format!("whot-envtest-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(
        root.join(".env"),
        "A=${HOME}/pics\nB=${TOTALLY_UNSET_VAR_XYZ_123}/x\nC=${A}/deep\n",
    ).unwrap();
    let env = db::parse_env(&root.join(".env"));
    let home = std::env::var("HOME").expect("HOME set in test environment");
    assert_eq!(env["A"], format!("{home}/pics"), "process-env fallback must resolve $HOME");
    assert_eq!(env["B"], "${TOTALLY_UNSET_VAR_XYZ_123}/x", "unknown refs stay literal");
    assert_eq!(env["C"], format!("{home}/pics/deep"), "in-file refs still win");
    std::fs::remove_dir_all(&root).ok();
}

/// the viewer keys default to empty (system default) when
/// absent from whotrc.json and round-trip when set.
#[test]
fn settings_viewer_keys_default_and_roundtrip() {
    let p = fixture_paths("viewers");
    // legacy whotrc.json without the viewer keys
    std::fs::write(
        &p.config,
        r#"{ "cluster_threshold": 0.5, "refcrop_n": 3 }"#,
    )
    .unwrap();
    let mut s = db::get_settings(&p).unwrap();
    assert_eq!(s.image_viewer, "", "missing key = system default viewer");
    assert_eq!(s.directory_viewer, "", "missing key = system default manager");
    s.image_viewer = "eog".into();
    s.directory_viewer = "thunar".into();
    db::set_settings(&p, s).unwrap();
    let s2 = db::get_settings(&p).unwrap();
    assert_eq!(s2.image_viewer, "eog", "must round-trip");
    assert_eq!(s2.directory_viewer, "thunar", "must round-trip");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// face_filter defaults to all when the key is absent (an unknown
/// show_rejected key is ignored), both merge-similar keys round-trip,
/// and the UI's "accepted" vocabulary parses as Confirmed via serde alias.
#[test]
fn settings_face_filter_and_cluster_group_defaults_and_roundtrip() {
    let p = fixture_paths("settings");
    // legacy whotrc.json: no merge keys, legacy show_rejected present
    std::fs::write(
        &p.config,
        r#"{ "cluster_threshold": 0.5, "refcrop_n": 3, "show_rejected": false }"#,
    )
    .unwrap();
    let s = db::get_settings(&p).unwrap();
    assert_eq!(
        s.face_filter,
        db::FaceFilter::All,
        "missing key must default to all; the legacy key must be ignored"
    );
    assert_eq!(s.cluster_group, db::ClusterGroup::Description);
    assert_eq!(s.refcrop_n, 3, "unrelated keys keep loading");
    // #544: a legacy stored "accuracy" loads as Description (no migration)
    std::fs::write(&p.config, r#"{ "cluster_group": "accuracy" }"#).unwrap();
    assert_eq!(
        db::get_settings(&p).unwrap().cluster_group,
        db::ClusterGroup::Description,
        "legacy accuracy must alias to Description"
    );
    let mut s2 = s;
    s2.face_filter = db::FaceFilter::Confirmed;
    s2.cluster_group = db::ClusterGroup::Status;
    db::set_settings(&p, s2).unwrap();
    let s3 = db::get_settings(&p).unwrap();
    assert_eq!(s3.face_filter, db::FaceFilter::Confirmed, "must round-trip");
    assert_eq!(s3.cluster_group, db::ClusterGroup::Status, "must round-trip");
    // Description persists as "description" (the default group)
    let mut s4 = s3;
    s4.cluster_group = db::ClusterGroup::Description;
    db::set_settings(&p, s4).unwrap();
    assert_eq!(
        db::get_settings(&p).unwrap().cluster_group,
        db::ClusterGroup::Description,
        "description must round-trip"
    );
    // UI vocabulary alias: a hand-edited "accepted" parses as Confirmed
    std::fs::write(
        &p.config,
        r#"{ "cluster_threshold": 0.4, "refcrop_n": 5, "face_filter": "accepted" }"#,
    )
    .unwrap();
    assert_eq!(db::get_settings(&p).unwrap().face_filter, db::FaceFilter::Confirmed);
    // no whotrc.json at all
    std::fs::remove_file(&p.config).ok();
    assert_eq!(db::get_settings(&p).unwrap().face_filter, db::FaceFilter::All);
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #458 — the detection threshold defaults to 0.51 on legacy configs,
/// round-trips through set_settings/snapshot and clamps to [0,1] on
/// read (so the importer never receives a flag it would refuse).
#[test]
fn det_threshold_default_roundtrip_and_clamp() {
    let p = fixture_paths("det-threshold");
    std::fs::write(&p.config, r#"{ "cluster_threshold": 0.5, "refcrop_n": 3 }"#).unwrap();
    assert_eq!(db::get_settings(&p).unwrap().det_threshold, 0.51);
    let mut s = db::get_settings(&p).unwrap();
    s.det_threshold = 0.62;
    db::set_settings(&p, s).unwrap();
    assert_eq!(db::get_settings(&p).unwrap().det_threshold, 0.62);
    assert_eq!(db::snapshot(&p).unwrap().settings.det_threshold, 0.62);
    for (raw, want) in [("-1.0", 0.0), ("2.0", 1.0)] {
        std::fs::write(
            &p.config,
            format!(r#"{{ "cluster_threshold": 0.4, "det_threshold": {raw} }}"#),
        )
        .unwrap();
        assert_eq!(db::get_settings(&p).unwrap().det_threshold, want);
    }
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #518 — every numeric setting clamps on read (cluster_threshold
/// and refcrop_n included), set_settings clamps before writing and
/// writes atomically (no .tmp left behind).
#[test]
fn settings_clamp_all_numeric_and_atomic_write() {
    let p = fixture_paths("settings-clamp");
    std::fs::write(&p.config, r#"{ "cluster_threshold": 2.0, "det_threshold": -1.0, "refcrop_n": 0, "merge_name_distance": 99 }"#).unwrap();
    let s = db::get_settings(&p).unwrap();
    assert_eq!(s.cluster_threshold, 1.0);
    assert_eq!(s.det_threshold, 0.0);
    assert_eq!(s.refcrop_n, 1);
    assert_eq!(s.merge_name_distance, 3);
    // set_settings clamps an out-of-range caller-supplied value
    db::set_settings(&p, Settings { cluster_threshold: 5.0, det_threshold: -2.0, refcrop_n: -3, ..Settings::default() }).unwrap();
    let s2 = db::get_settings(&p).unwrap();
    assert_eq!((s2.cluster_threshold, s2.det_threshold, s2.refcrop_n), (1.0, 0.0, 1));
    assert!(!p.config.with_extension("json.tmp").exists(), "atomic write leaves no temp file");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.28 — Merge Similar Persons settings: legacy whotrc.json
/// files keep loading with serde defaults; distance clamps to 1..=3.
#[test]
fn merge_settings_defaults_and_clamp() {
    let p = fixture_paths("merge-settings");
    // legacy whotrc without the merge keys
    std::fs::write(&p.config, r#"{ "cluster_threshold": 0.5, "refcrop_n": 3 }"#).unwrap();
    let s = db::get_settings(&p).unwrap();
    assert_eq!(s.merge_name_distance, 2, "missing key must default to 2");
    assert!(s.merge_suffix_aliases.is_empty(), "aliases default off");
    // round-trip both fields
    let mut s2 = s.clone();
    s2.merge_name_distance = 1;
    s2.merge_suffix_aliases = vec![vec!["J".into(), "Jr".into(), "Junior".into()]];
    db::set_settings(&p, s2).unwrap();
    let s3 = db::get_settings(&p).unwrap();
    assert_eq!(s3.merge_name_distance, 1);
    assert_eq!(s3.merge_suffix_aliases[0], ["J", "Jr", "Junior"]);
    // hand-edited out-of-range values clamp on read
    std::fs::write(&p.config, r#"{ "cluster_threshold": 0.5, "refcrop_n": 3, "merge_name_distance": 99 }"#).unwrap();
    assert_eq!(db::get_settings(&p).unwrap().merge_name_distance, 3);
    std::fs::write(&p.config, r#"{ "cluster_threshold": 0.5, "refcrop_n": 3, "merge_name_distance": 0 }"#).unwrap();
    assert_eq!(db::get_settings(&p).unwrap().merge_name_distance, 1);
    // snapshot carries the settings through
    std::fs::write(&p.config, r#"{ "cluster_threshold": 0.5, "refcrop_n": 3 }"#).unwrap();
    assert_eq!(db::snapshot(&p).unwrap().settings.merge_name_distance, 2);
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// refcrops are rebuilt per appearance group: one top-N list per
/// distinct (person, description), seq 1..n inside each group (§4.6).
#[test]
fn refcrops_per_description_group() {
    let p = fixture_paths("refgroups");
    db::set_settings(&p, Settings { refcrop_n: 1, ..Settings::default() }).unwrap();
    db::set_link_status(&p, &[1, 2, 6], "confirmed").unwrap(); // Unknown1: .90/.80/.60
    db::set_face_description(&p, 1, "beard").unwrap();
    db::set_face_description(&p, 2, "beard").unwrap();
    // primary = face 1 (highest confidence), excluded from refcrops
    let rc = db::get_refcrops(&p, 1).unwrap();
    assert_eq!(rc.len(), 2, "one auto row per appearance group, got {rc:?}");
    let beard = rc.iter().find(|r| r.description == "beard").expect("beard group");
    let none = rc.iter().find(|r| r.description.is_empty()).expect("no-description group");
    assert_eq!(beard.face_id, 2, "beard group: best non-primary beard face");
    assert_eq!(beard.seq, 1, "seq restarts inside the group");
    assert_eq!(none.face_id, 6, "face 6 has no description -> own group");
    assert_eq!(none.seq, 1, "seq restarts inside the group");
    assert!(rc.iter().all(|r| !r.pinned));
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// pinning a face inside a group: survives recompute, occupies its
/// seq slot (auto rows of that group skip it), no duplicate rows.
#[test]
fn pin_occupies_group_seq_slot() {
    let p = fixture_paths("pinseat");
    db::set_settings(&p, Settings { refcrop_n: 2, ..Settings::default() }).unwrap();
    db::set_link_status(&p, &[1, 2, 6], "confirmed").unwrap(); // auto rows: f2=1, f6=2
    db::add_refcrop(&p, 1, 2).unwrap(); // upgrade f2's auto row -> pinned at seq 1
    // trigger a recompute WITHOUT moving an auto-row face (a reject
    // re-homes the face, which would take its refcrop rows along)
    db::set_face_description(&p, 1, "hat").unwrap();
    let rc = db::get_refcrops(&p, 1).unwrap();
    let f2: Vec<_> = rc.iter().filter(|r| r.face_id == 2).collect();
    assert_eq!(f2.len(), 1, "pinned face must not be duplicated: {rc:?}");
    assert!(f2[0].pinned);
    assert_eq!(f2[0].seq, 1, "upgrade keeps the row's seq slot");
    // face 1 is primary; face 2 is pinned at seq 1; the auto row for face 6
    // must skip that slot and take seq 2
    let f6 = rc.iter().find(|r| r.face_id == 6).expect("auto row for face 6");
    assert_eq!(f6.seq, 2, "auto row must skip the pinned seq slot");
    assert!(!f6.pinned);
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.4 — editing a description re-assigns seq within the new group
/// (unique labels) and rebuilds that person's refcrops into the groups.
#[test]
fn description_edit_reassigns_seq_and_regroups_refcrops() {
    let p = fixture_paths("descedit");
    db::set_link_status(&p, &[1, 2, 6], "confirmed").unwrap(); // seqs 1,2,3
    db::set_face_description(&p, 2, "beard").unwrap(); // -> group beard, seq 1
    db::set_face_description(&p, 1, "beard").unwrap(); // -> group beard, seq 2 (after face 2)
    let s = db::snapshot(&p).unwrap();
    let f1 = s.faces.iter().find(|f| f.id == 1).unwrap();
    let f2 = s.faces.iter().find(|f| f.id == 2).unwrap();
    assert_eq!((f1.person_id, f1.seq), (Some(1), 2));
    assert_eq!((f2.person_id, f2.seq), (Some(1), 1));
    assert_ne!(f1.name, f2.name, "labels must stay unique within the group");
    // refcrops must have followed the face into its new group
    let rc = db::get_refcrops(&p, 1).unwrap();
    let by = |g: &str| rc.iter().filter(|r| r.description == g).map(|r| r.face_id).collect::<Vec<_>>();
    assert_eq!(by("beard"), vec![2], "face 1 is primary, face 2 is the beard refcrop");
    assert_eq!(by(""), vec![6], "face 6 stays in the no-description group");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// schema_version compatibility gate: matching passes, mismatched
/// version and missing marker are both refused with a clear message.
#[test]
fn schema_version_compatibility_gate() {
    let p = fixture_paths("schemaver");
    db::connect(&p).unwrap(); // matching schema passes
    {
        let con = Connection::open(&p.db).unwrap();
        con.execute("UPDATE schema_version SET version = '1.4'", []).unwrap();
    }
    let err = db::connect(&p).unwrap_err();
    assert!(err.to_string().contains("does not match"), "{err}");

    let p2 = fixture_paths("schemaver2");
    {
        let con = Connection::open(&p2.db).unwrap();
        con.execute_batch("DROP TABLE schema_version").unwrap();
    }
    let err = db::connect(&p2).unwrap_err();
    assert!(err.to_string().contains("schema_version"), "{err}");

    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
    std::fs::remove_dir_all(p2.db.parent().unwrap()).ok();
}

/// the v1.6 remedy must say the fix script only reaches v1.7
/// and name the remaining steps, not promise the upgrade is done by it.
#[test]
fn schema_gate_v16_remedy_names_remaining_steps() {
    let p = fixture_paths("schemaver16");
    {
        let con = Connection::open(&p.db).unwrap();
        con.execute("UPDATE schema_version SET version = '1.6'", [])
            .unwrap();
    }
    let msg = db::connect(&p).unwrap_err().to_string();
    assert!(msg.contains("fix_status_groups.py"), "{msg}");
    assert!(
        msg.contains("only reaches v1.7"),
        "the script's ceiling must be stated: {msg}"
    );
    assert!(
        msg.contains("no in-place path"),
        "the v2.0 recreate requirement must be stated: {msg}"
    );
    assert!(
        msg.contains("database/schema.sql"),
        "the recreate command must be pointed to: {msg}"
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #430 — the GENERIC mismatch remedy must give the complete recipe:
/// export AND restore, so the annotations can come back after the
/// recreate (the v1.6 branch already did; the generic branch named only
/// export + recreate and left the user without the import step).
#[test]
fn schema_gate_generic_remedy_includes_restore_430() {
    let p = fixture_paths("schemaver430");
    {
        let con = Connection::open(&p.db).unwrap();
        con.execute("UPDATE schema_version SET version = '1.4'", [])
            .unwrap();
    }
    let msg = db::connect(&p).unwrap_err().to_string();
    assert!(msg.contains("annotation_snapshot.py export"), "{msg}");
    assert!(msg.contains("database/schema.sql"), "{msg}");
    assert!(
        msg.contains("annotation_snapshot.py restore"),
        "the remedy must name the restore step after the recreate: {msg}"
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #457 (supersedes #440 for the display clustering) — the person view
/// groups faces by best-matching reference set: hand-set "beard" refs
/// {1,2} and the "" ref {6}; each face lands under its best set
/// (leave-one-out), and a face's own set wins over a look-alike in
/// another set.
#[test]
fn clusters_group_by_best_matching_set_457() {
    let p = fixture_paths("appear");
    db::set_link_status(&p, &[1, 2, 6], "confirmed").unwrap(); // cos(1,2)=.9, cos(1,6)=.8
    db::set_face_description(&p, 1, "beard").unwrap();
    db::set_face_description(&p, 2, "beard").unwrap();
    let cl = db::person_face_clusters(&p, 1, 0.4).unwrap();
    // "" first: face 6's self-referential set returns 1.0, and face 2
    // joins it — cos(2,6)=.98 beats its beard peer cos(2,1)=.9 (best
    // set wins, #457). "beard" keeps face 1 (its LOO .9 beats "" .8)
    assert_eq!(cl.len(), 2, "one entry per reference set: {cl:?}");
    assert_eq!(cl[0].description.as_deref(), Some(""));
    assert_eq!(
        cl[0].faces.iter().map(|c| c.face_id).collect::<Vec<_>>(),
        vec![6, 2]
    );
    assert_eq!(cl[1].description.as_deref(), Some("beard"));
    let ids: Vec<i64> = cl[1].faces.iter().map(|c| c.face_id).collect();
    assert_eq!(ids, vec![1], "face 1's best set is beard");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.27 — the stale-shell sweep RIDES the writers (a
/// zero-face UnknownN is deleted by the next write, not the next
/// snapshot) and the read path is pure: a snapshot never writes. Named
/// empty persons are legitimate and never swept.
#[test]
fn writers_sweep_stale_unknown_shells_208() {
    let p = fixture_paths("sweep");
    {
        let con = rusqlite::Connection::open(&p.db).unwrap();
        con.execute(
            "INSERT INTO persons(id, name, state, created_at) VALUES (80, 'Unknown80', 'created', ?)",
            params![NOW],
        ).unwrap();
        con.execute(
            "INSERT INTO persons(id, name, state, created_at) VALUES (81, 'Keeper', 'created', ?)",
            params![NOW],
        ).unwrap();
        // Unknown80 has zero faces; Keeper too — but Keeper is named
        let n = con
            .query_row("SELECT COUNT(*) FROM persons", [], |r| r.get::<_, i64>(0))
            .unwrap();
        assert_eq!(n, 5, "seeded two zero-face persons");
    }
    // the read path is pure: the stamp does not move and nothing is swept
    let v0 = db::data_version(&p).unwrap();
    let s = db::snapshot(&p).unwrap();
    assert_eq!(db::data_version(&p).unwrap(), v0, "a snapshot must not write (#208)");
    assert!(s.persons.iter().any(|x| x.name == "Unknown80"),
            "the read path no longer sweeps: {:?}",
            s.persons.iter().map(|x| &x.name).collect::<Vec<_>>());
    // the next writer sweeps (§4.27)
    db::set_link_status(&p, &[1], "confirmed").unwrap();
    let s = db::snapshot(&p).unwrap();
    assert!(s.persons.iter().all(|x| x.name != "Unknown80"),
            "zero-face UnknownN must be swept by the write: {:?}",
            s.persons.iter().map(|x| &x.name).collect::<Vec<_>>());
    assert!(s.persons.iter().any(|x| x.name == "Keeper"),
            "a zero-face NAMED person must never be swept");
    // …and it actually deleted the row (not just hid it)
    {
        let con = rusqlite::Connection::open(&p.db).unwrap();
        let n = con
            .query_row("SELECT COUNT(*) FROM persons WHERE name='Unknown80'", [], |r| {
                r.get::<_, i64>(0)
            })
            .unwrap();
        assert_eq!(n, 0, "the sweep must DELETE, not filter");
        // a leftover from an EXTERNAL writer is swept by the next write too
        con.execute(
            "INSERT INTO persons(id, name, state, created_at) VALUES (82, 'Unknown82', 'created', ?)",
            params![NOW],
        ).unwrap();
    }
    db::assign_person(&p, &[3], "Zed", "", &[]).unwrap();
    let s = db::snapshot(&p).unwrap();
    assert!(s.persons.iter().all(|x| x.name != "Unknown82"),
            "assign/merge sweeps too (§4.27)");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #489 — the sweep reclaims shells whose faces are ALL discarded:
/// Delete's reject half re-homes discarded faces onto a `RejectedN`
/// bin, so a discarded-only bin is a shell even though a face row
/// still names it. Discarded face rows lose their owner (and
/// provisional) pointers before the delete; a named person holding
/// only discarded faces is never swept.
#[test]
fn sweep_reclaims_discarded_only_shells_489() {
    let p = fixture_paths("sweep489");
    {
        let con = Connection::open(&p.db).unwrap();
        for (id, name) in [(99, "Rejected99"), (98, "Unknown99"), (97, "Keeper2")] {
            con.execute(
                "INSERT INTO persons(id, name, state, created_at) VALUES (?, ?, 'created', ?)",
                params![id, name, NOW],
            ).unwrap();
            con.execute(
                "INSERT INTO person_groups(person_id, path) VALUES (?, 'Rejected')",
                params![id],
            ).unwrap();
        }
        add_face(&con, 90, 1, 99, 200, 1, None, "rejected", "discarded", [0.0, 1.0, 0.0, 0.0]);
        add_face(&con, 91, 1, 98, 240, 1, None, "rejected", "discarded", [0.0, 1.0, 0.0, 0.0]);
        add_face(&con, 92, 1, 97, 280, 1, None, "rejected", "discarded", [0.0, 1.0, 0.0, 0.0]);
        con.execute(
            "UPDATE faces SET provisional_person_id = 99 WHERE id = 90", [],
        ).unwrap();
    }
    db::set_link_status(&p, &[1], "confirmed").unwrap();
    let s = db::snapshot(&p).unwrap();
    let names: Vec<&str> = s.persons.iter().map(|x| x.name.as_str()).collect();
    assert!(!names.contains(&"Rejected99"), "discarded-only bin sweeps: {names:?}");
    assert!(!names.contains(&"Unknown99"), "discarded-only UnknownN sweeps: {names:?}");
    assert!(names.contains(&"Keeper2"), "a named person is never swept: {names:?}");
    let con = Connection::open(&p.db).unwrap();
    for fid in [90, 91] {
        let (person, prov): (Option<i64>, Option<i64>) = con
            .query_row("SELECT person_id, provisional_person_id FROM faces WHERE id = ?", params![fid], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!((person, prov), (None, None), "discarded face {fid} lost its pointers");
    }
    let keeper: i64 = con
        .query_row("SELECT person_id FROM faces WHERE id = 92", [], |r| r.get(0))
        .unwrap();
    assert_eq!(keeper, 97, "the named person's discarded face keeps its owner");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// ONE canonical `RejectedN` matcher across validation, sweep
/// and reject-bin resolution: `Rejected<digits>` in i64 range is
/// family (an empty shell sweeps — even past u32::MAX, which the old
/// u32-based validator let users create and the sweep GLOB then
/// silently deleted); a non-digit tail or an out-of-i64-range number
/// is an ordinary named person (creatable, never swept).
#[test]
fn sweep_uses_the_canonical_rejected_matcher_319() {
    let p = fixture_paths("sweep319");
    {
        let con = rusqlite::Connection::open(&p.db).unwrap();
        for (id, name) in [
            (90, "Rejected90"),
            (91, "Rejected4294967296"),
            (92, "Rejected123abc"),
            (93, "Rejected9223372036854775808"),
            (94, "rejected94"),       // lowercase family — canonical matcher is case-insensitive
            (95, "REJECTED123abc"),   // lowercase non-digit tail — ordinary person
        ] {
            con.execute(
                "INSERT INTO persons(id, name, state, created_at) VALUES (?, ?, 'created', ?)",
                params![id, name, NOW],
            )
            .unwrap();
        }
    }
    // the next writer sweeps (§4.27)
    db::set_link_status(&p, &[1], "confirmed").unwrap();
    let s = db::snapshot(&p).unwrap();
    let names: Vec<&str> = s.persons.iter().map(|x| x.name.as_str()).collect();
    assert!(
        !names.contains(&"Rejected90"),
        "an empty family shell sweeps: {names:?}"
    );
    assert!(
        !names.contains(&"Rejected4294967296"),
        "past u32::MAX is still family — i64 bounds (#319): {names:?}"
    );
    assert!(
        names.contains(&"Rejected123abc"),
        "a non-digit tail is an ordinary named person, never swept: {names:?}"
    );
    assert!(
        names.contains(&"Rejected9223372036854775808"),
        "an out-of-i64-range number is an ordinary named person, never swept: {names:?}"
    );
    assert!(
        !names.contains(&"rejected94"),
        "lowercase `rejected94` is family — the pre-filter is case-insensitive: {names:?}"
    );
    assert!(
        names.contains(&"REJECTED123abc"),
        "a lowercase non-digit tail is an ordinary named person, never swept: {names:?}"
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// refcrop rows are metadata: the filename derives at read
/// from the face (`faces.name + "-" + seq + ".jpg"`) and the crop pixels
/// load through the binary image pipeline (the rows carry no image);
/// a rename moves the filename without touching the rows, and a
/// recompute whose rows come out identical writes nothing.
#[test]
fn refcrops_derive_crop_and_filename_210() {
    let p = fixture_paths("rcderive");
    db::set_link_status(&p, &[1, 2, 6], "confirmed").unwrap();
    db::add_refcrop(&p, 1, 2).unwrap(); // manual pin on face 2 (seq 1)
    let rc = db::get_refcrops(&p, 1).unwrap();
    let r2 = rc.iter().find(|r| r.face_id == 2).unwrap();
    assert_eq!(r2.filename, "Unknown1-2-1.jpg", "<face name>-<pin seq>.jpg");
    // compare-and-skip — the same recompute over identical rows
    // leaves the rows untouched (their identity is stable)
    db::set_primary_face(&p, 1, 1).unwrap(); // derives the auto rows once
    let rowids = || -> Vec<i64> {
        let con = rusqlite::Connection::open(&p.db).unwrap();
        let mut st = con.prepare("SELECT rowid FROM person_refcrops ORDER BY rowid").unwrap();
        st.query_map([], |r| r.get::<_, i64>(0))
            .unwrap()
            .collect::<std::result::Result<Vec<_>, _>>()
            .unwrap()
    };
    let before = rowids();
    assert_eq!(before.len(), 2, "the pin + one auto row (face 6)");
    db::set_primary_face(&p, 1, 1).unwrap(); // same rows out ⇒ no write
    assert_eq!(rowids(), before, "#210: identical rows must not be rewritten");
    // a rename re-derives the face names — the filenames follow, the rows stay
    db::set_person_name(&p, 1, "Alice").unwrap();
    let rc = db::get_refcrops(&p, 1).unwrap();
    let r2 = rc.iter().find(|r| r.face_id == 2).unwrap();
    assert_eq!(r2.filename, "Alice-2-1.jpg", "derived at read, not rebuilt");
    assert_eq!(rowids(), before, "the rename touched no refcrop rows");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// persons.primary_face_id is nullable (freshly imported/harvested
/// person, or one whose faces are all rejected): the clustering must
/// not depend on it at all — the reference set is built from the
/// pool's detection confidences (#457), not from a primary face.
#[test]
fn clusters_tolerate_null_primary() {
    let p = fixture_paths("nullprim");
    // raw fixture: no person has a primary_face_id (all NULL)
    let cl = db::person_face_clusters(&p, 1, 0.4).unwrap();
    assert!(!cl.is_empty(), "faces still cluster without a primary");
    let ids: Vec<i64> = cl.iter().flat_map(|c| &c.faces).map(|c| c.face_id).collect();
    assert!(ids.contains(&1), "face 1 (conf .90) present: {ids:?}");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.9 (#454) — `face_similarities` covers EVERY non-discarded face
/// of the person — rejected included — scoring against the primary-
/// face reference with the clustering command's rules. This is what
/// lets the Status grouping's Rejected section sort on accuracy.
#[test]
fn face_similarities_cover_rejected_454() {
    let p = fixture_paths("sims454");
    db::set_link_status(&p, &[1, 2], "confirmed").unwrap();
    // the rejected-face case in the field is a RejectedN person's view:
    // the reject RE-HOMES faces onto their RejectedN (§4.13/§4.58), so
    // a person holding rejected faces looks exactly like this — face 6
    // sits on person 1 as rejected
    {
        let con = Connection::open(&p.db).unwrap();
        con.execute("UPDATE faces SET link_status = 'rejected' WHERE id = 6", [])
            .unwrap();
    }
    // no primary_face_id is set — the highest-confidence face (1,
    // .90) stands in as reference (the §4.9 fallback, as in the
    // clustering command)
    let sims = db::face_similarities(&p, 1).unwrap();
    let sim_of = |id: i64| sims.iter().find(|s| s.face_id == id).map(|s| s.sim);
    assert_eq!(sims.len(), 3, "every non-discarded face, rejected included: {sims:?}");
    assert_eq!(sim_of(1), Some(1.0), "the reference face scores 1.0");
    assert!((sim_of(2).unwrap() - 0.9).abs() < 1e-6, "cos(1,2)=.9: {sims:?}");
    assert!((sim_of(6).unwrap() - 0.8).abs() < 1e-6, "cos(1,6)=.8 for the rejected face: {sims:?}");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.9 (#454) — `face_similarities` rules: a face without an
/// embedding scores 0.0 (no evidence, degrade not panic) and a
/// discarded face stays out of the list.
#[test]
fn face_similarities_no_evidence_and_discarded_454() {
    let p = fixture_paths("sims454b");
    // face 7 on person 1 WITHOUT an embedding row (raw insert —
    // `add_face` always seeds one)
    {
        let con = Connection::open(&p.db).unwrap();
        con.execute(
            "INSERT INTO faces(id, image_id, x, y, w, h, person_id, name, seq, confidence,
                               preview, detected_in_import_id, created_at)
             VALUES (7, 1, 60, 0, 10, 10, 1, 'Unknown1-4', 4, 0.5, ?, 1, ?)",
            params![vec![0u8; 8], NOW],
        ).unwrap();
    }
    db::discard_faces(&p, &[2]).unwrap();
    let sims = db::face_similarities(&p, 1).unwrap();
    let ids: Vec<i64> = sims.iter().map(|s| s.face_id).collect();
    assert_eq!(ids, vec![1, 6, 7], "discarded face 2 stays out; {ids:?}");
    let sim7 = sims.iter().find(|s| s.face_id == 7).unwrap().sim;
    assert_eq!(sim7, 0.0, "no embedding ⇒ no evidence ⇒ 0.0");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.13/§4.60 — remove_persons is a SOFT delete: the person
/// row stays with `state='deleted'`, its faces keep their links but leave
/// the visible snapshot, its groups/refcrops survive for an undelete, and
/// other persons are untouched. Writer-owned bins are still refused.
#[test]
fn remove_persons_soft_deletes_400() {
    let p = fixture_paths("remove");
    db::set_link_status(&p, &[1, 2, 6], "confirmed").unwrap(); // person 1
    db::add_refcrop(&p, 1, 2).unwrap();                        // pin → survives for undelete
    db::set_link_status(&p, &[4, 5], "confirmed").unwrap();    // person 3 keeps its own
    let d = db::remove_persons(&p, &[1]).unwrap();
    let s = db::snapshot(&p).unwrap();
    let p1 = s.persons.iter().find(|x| x.id == 1).expect("person 1 row stays");
    assert_eq!(p1.state, "deleted", "soft-deleted");
    assert_eq!(p1.counts.total, 3, "#563: a deleted person retains its linked count");
    // its faces are hidden from every working view but keep their links
    assert!(s.faces.iter().all(|f| ![1, 2, 6].contains(&f.id)), "deleted person's faces are hidden");
    assert!(s.persons.iter().any(|x| x.id == 3), "other persons untouched");
    // the person row is kept (the tree's Deleted seat); its faces drop
    assert!(d.removed.is_empty(), "the person row is not dropped");
    let mut rf = d.removed_faces.clone();
    rf.sort_unstable();
    assert_eq!(rf, vec![1, 2, 6], "the hidden faces ride the delta");
    // refcrops survive (undelete is a follow-up, not a hard delete)
    assert!(!db::get_refcrops(&p, 1).unwrap().is_empty());
    // removing an empty selection errors; a batch marks every id deleted
    assert!(db::remove_persons(&p, &[]).is_err());
    db::remove_persons(&p, &[2, 3]).unwrap();
    let s = db::snapshot(&p).unwrap();
    assert_eq!(s.persons.iter().find(|x| x.id == 2).unwrap().state, "deleted");
    assert_eq!(s.persons.iter().find(|x| x.id == 3).unwrap().state, "deleted");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #494 (§4.60) — hard_delete_persons purges zombie rows: the
/// `state='deleted'` person is gone, its groups/refcrops go with it,
/// and its owned faces become discarded residue (#549):
/// `state='discarded'`, person_id and provisional_person_id released.
/// Only deleted persons purge — a live person is refused.
#[test]
fn hard_delete_persons_purges_zombies_494() {
    let p = fixture_paths("hard-delete");
    db::set_link_status(&p, &[1, 2, 6], "confirmed").unwrap(); // person 1
    db::add_refcrop(&p, 1, 2).unwrap();
    // #549: the confirmation count — the visible faces person 1 owns
    assert_eq!(db::count_person_faces(&p, &[1]).unwrap(), 3);
    db::remove_persons(&p, &[1]).unwrap(); // soft-delete first
    // #551: divergent provisional pointers — face 1 is owned by the
    // zombie but its provisional target is live person 3; face 4 is
    // owned by live person 3 but its provisional target is the zombie
    {
        let con = db::connect(&p).unwrap();
        con.execute("UPDATE faces SET provisional_person_id = 3 WHERE id = 1", []).unwrap();
        con.execute("UPDATE faces SET provisional_person_id = 1 WHERE id = 4", []).unwrap();
    }
    // a live person is refused, an empty selection is refused
    assert!(db::hard_delete_persons(&p, &[3]).is_err());
    assert!(db::hard_delete_persons(&p, &[]).is_err());
    let d = db::hard_delete_persons(&p, &[1]).unwrap();
    assert_eq!(d.removed, vec![1], "the purged row rides the delta");
    assert!(d.faces.is_none(), "discarded faces do not ride the delta as rows");
    let mut discarded: Vec<i64> = d.removed_faces.clone();
    discarded.sort_unstable();
    assert_eq!(discarded, vec![1, 2, 6], "the discarded faces leave the client");
    let s = db::snapshot(&p).unwrap();
    assert!(!s.persons.iter().any(|x| x.id == 1), "zombie row gone");
    assert!(s.persons.iter().any(|x| x.id == 3), "other persons untouched");
    assert!(!s.faces.iter().any(|f| f.id == 1 || f.id == 2 || f.id == 6),
        "the discarded faces leave the snapshot");
    // #549: after the purge person 1 owns nothing
    assert_eq!(db::count_person_faces(&p, &[1]).unwrap(), 0);
    let con = db::connect(&p).unwrap();
    assert_eq!(
        con.query_row("SELECT COUNT(*) FROM person_groups WHERE person_id = 1", [], |r| r.get::<_, i64>(0)).unwrap(),
        0, "groups go with the row");
    assert_eq!(
        con.query_row("SELECT COUNT(*) FROM person_refcrops WHERE person_id = 1", [], |r| r.get::<_, i64>(0)).unwrap(),
        0, "refcrops go with the row");
    let links: Vec<(Option<i64>, Option<i64>, String)> = con
        .prepare("SELECT person_id, provisional_person_id, state FROM faces WHERE id IN (1, 2, 6) ORDER BY id")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert_eq!(links, vec![(None, None, "discarded".to_string()); 3],
        "owner released, face discarded (#549)");
    // #551: the live-provisional pointer on the discarded face is
    // released too; the live-owned face keeps its owner and only
    // loses the zombie provisional pointer
    assert_eq!(
        con.query_row(
            "SELECT person_id, provisional_person_id, state FROM faces WHERE id = 4",
            [],
            |r| Ok((r.get::<_, Option<i64>>(0)?, r.get::<_, Option<i64>>(1)?, r.get::<_, String>(2)?)),
        ).unwrap(),
        (Some(3), None, "detected".to_string()),
        "live-owned face stays visible, zombie provisional released");
    drop(con); // the pooled DbConn holds the pool lock — release it
               // before the next connect-based call
    // a second purge of the same id finds nothing deleted
    assert!(db::hard_delete_persons(&p, &[1]).is_err());
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.58 — Delete discards permanently: the face is re-homed
/// onto its `RejectedN` cluster (the §4.35 invariant) with
/// `state='discarded'`, leaves the snapshot, and never comes back on accept.
/// #489: once the bin holds only discarded faces the §4.27 sweep
/// reclaims it in the same write and the discarded faces lose their
/// owner pointer (they are invisible to every read path).
#[test]
fn discard_faces_permanent_and_hidden_397() {
    let p = fixture_paths("discard397");
    db::set_link_status(&p, &[1, 2, 6], "confirmed").unwrap();
    let d = db::discard_faces(&p, &[1, 2]).unwrap();
    let mut rf = d.removed_faces.clone();
    rf.sort_unstable();
    assert_eq!(rf, vec![1, 2], "the discarded faces ride the delta");
    let s = db::snapshot(&p).unwrap();
    assert!(s.faces.iter().all(|f| f.id != 1 && f.id != 2), "discarded faces leave the view");
    assert!(s.faces.iter().any(|f| f.id == 6), "untouched face stays");
    assert!(
        s.persons.iter().all(|x| !x.name.starts_with("Rejected")),
        "the discarded-only bin was swept (#489): {:?}",
        s.persons.iter().map(|x| &x.name).collect::<Vec<_>>()
    );
    {
        let con = db::connect(&p).unwrap();
        for fid in [1, 2] {
            let (state, status, person): (String, String, Option<i64>) = con
                .query_row(
                    "SELECT state, link_status, person_id FROM faces WHERE id = ?",
                    params![fid],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .unwrap();
            assert_eq!(state, "discarded");
            assert_eq!(status, "rejected");
            assert_eq!(person, None, "discarded face {fid} lost its swept bin (#489)");
        }
    }
    // accept can never resurrect a discarded face
    db::set_link_status(&p, &[1], "confirmed").unwrap();
    let s = db::snapshot(&p).unwrap();
    assert!(s.faces.iter().all(|f| f.id != 1), "still gone after accept");
    // an empty selection errors
    assert!(db::discard_faces(&p, &[]).is_err());
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.59 — Revert restores `person_id=provisional_person_id`
/// and `link_status='provisional'` (single-level; the provisional is never
/// overwritten by a reassignment); a NULL is a no-op; a missing/deleted
/// provisional person mints a fresh `UnknownN`.
#[test]
fn revert_restores_provisional_link_399() {
    let p = fixture_paths("revert399");
    // face 1's import-time person is Unknown1 (id 1)
    {
        let con = db::connect(&p).unwrap();
        con.execute("UPDATE faces SET provisional_person_id = 1 WHERE id = 1", []).unwrap();
    }
    // reassign faces 1 + 3 to Alice → a real move (two owners ⇒ no
    // in-place Unknown rename), confirmed; the provisional stays
    db::assign_person(&p, &[1, 3], "Alice", "", &[]).unwrap();
    {
        let con = db::connect(&p).unwrap();
        let (pid, prov): (i64, Option<i64>) = con
            .query_row(
                "SELECT person_id, provisional_person_id FROM faces WHERE id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(prov, Some(1), "assign_person never overwrites the provisional");
        assert_ne!(pid, 1, "the face moved to Alice");
    }
    let d = db::revert_faces(&p, &[1]).unwrap();
    let s = db::snapshot(&p).unwrap();
    let f1 = s.faces.iter().find(|f| f.id == 1).unwrap();
    assert_eq!(f1.person_id, Some(1), "back on the import-time person");
    assert_eq!(f1.link_status, "provisional");
    assert!(d.delta.faces.as_ref().is_some_and(|f| f.iter().any(|x| x.id == 1)));
    assert_eq!(d.restored, 1);
    assert_eq!(d.unrestorable, 0);
    // NULL provisional → unrestorable (#495), stamp unchanged, no faces
    let d = db::revert_faces(&p, &[2]).unwrap();
    assert_eq!(d.delta.version, d.delta.base, "a no-op keeps the stamp");
    assert!(d.delta.faces.is_none());
    assert_eq!(d.restored, 0);
    assert_eq!(d.unrestorable, 1);
    // deleted provisional person → a fresh UnknownN
    {
        let con = db::connect(&p).unwrap();
        con.execute("UPDATE faces SET provisional_person_id = 3 WHERE id = 3", []).unwrap();
        con.execute("UPDATE persons SET state = 'deleted' WHERE id = 3", []).unwrap();
    }
    db::revert_faces(&p, &[3]).unwrap();
    let s = db::snapshot(&p).unwrap();
    let f3 = s.faces.iter().find(|f| f.id == 3).unwrap();
    let target = f3.person_id.unwrap();
    assert_ne!(target, 3, "the deleted provisional person is replaced");
    let newp = s.persons.iter().find(|x| x.id == target).unwrap();
    assert!(newp.name.starts_with("Unknown"), "minted UnknownN, got {}", newp.name);
    assert_eq!(f3.link_status, "provisional");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #495 — a mixed revert: the restorable face moves while the
/// NULL-provisional face is counted unrestorable, never silently
/// skipped; both counts ride the result.
#[test]
fn revert_reports_restored_and_unrestorable_495() {
    let p = fixture_paths("revert495");
    {
        let con = db::connect(&p).unwrap();
        con.execute("UPDATE faces SET provisional_person_id = 1 WHERE id = 1", []).unwrap();
        con.execute("UPDATE faces SET provisional_person_id = NULL WHERE id = 2", []).unwrap();
    }
    db::assign_person(&p, &[1], "Alice", "", &[]).unwrap(); // face 1 confirmed, off its provisional
    db::set_link_status(&p, &[2], "confirmed").unwrap();
    let d = db::revert_faces(&p, &[1, 2]).unwrap();
    assert_eq!(d.restored, 1);
    assert_eq!(d.unrestorable, 1);
    let s = db::snapshot(&p).unwrap();
    let f1 = s.faces.iter().find(|f| f.id == 1).unwrap();
    assert_eq!((f1.person_id, f1.link_status.as_str()), (Some(1), "provisional"));
    let f2 = s.faces.iter().find(|f| f.id == 2).unwrap();
    assert_eq!(f2.link_status, "confirmed", "the unrestorable face is untouched");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// a face without an embedding reports sim 0.0 (no evidence), never
/// 1.0, and lands in the trailing No-match entry (§4.9 #457).
#[test]
fn embeddingless_face_reports_zero_sim() {
    let p = fixture_paths("nosim");
    db::set_link_status(&p, &[1, 2, 6], "confirmed").unwrap(); // Unknown1: .90/.80/.60
    {
        let con = db::connect(&p).unwrap();
        con.execute("DELETE FROM face_embeddings WHERE face_id = 6", []).unwrap();
    }
    let cl = db::person_face_clusters(&p, 1, 0.5).unwrap();
    let all: Vec<&db::ClusterFace> = cl.iter().flat_map(|c| &c.faces).collect();
    let f6 = all.iter().find(|c| c.face_id == 6).copied().expect("face 6 must be shown");
    assert_eq!(f6.sim, 0.0, "no embedding ⇒ no similarity evidence, not 100%");
    assert_eq!(f6.mean, 0.0, "no reference set was ever measured");
    // the unknown's reference set (faces 1+2 — the provisional pool,
    // #457) still groups 1 and 2; face 6 sits alone in No-match
    let nomatch = cl.iter().find(|c| c.description.is_none()).expect("a No-match entry");
    assert_eq!(
        nomatch.faces.iter().map(|f| f.face_id).collect::<Vec<_>>(),
        vec![6]
    );
    let f1 = all.iter().find(|c| c.face_id == 1).copied().unwrap();
    assert!(
        (f1.sim - 0.9).abs() < 1e-6,
        "leave-one-out best against face 2, got {}",
        f1.sim
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// a corrupt embedding blob (length not a multiple of 4)
/// degrades to "no vector" (a diagnostic is logged) — it must never
/// bail the whole call. Before, a single corrupt row made
/// person_face_clusters error out for the person's WHOLE similarity
/// view, and failed every reject/re-home that included that face.
#[test]
fn corrupt_embedding_blob_degrades_not_bails_320() {
    let p = fixture_paths("corrupt");
    // #480: reject is offered only on a KNOWN, named person — give the
    // cluster a real name first (rename-in-place, which also confirms
    // the faces)
    db::assign_person(&p, &[1, 2, 6], "Dave", "", &[]).unwrap();
    {
        let con = db::connect(&p).unwrap();
        con.execute(
            "UPDATE face_embeddings SET vector = ? WHERE face_id = 6",
            params![vec![0u8; 10]], // 10 % 4 != 0
        )
        .unwrap();
    }
    // must return Ok — the corrupt face participates as "no vector"
    let cl = db::person_face_clusters(&p, 1, 0.5).unwrap();
    let all: Vec<&db::ClusterFace> = cl
        .iter()
        .flat_map(|c| &c.faces)
        .collect();
    let f6 = all
        .iter()
        .find(|c| c.face_id == 6)
        .copied()
        .expect("face 6 must be shown");
    assert_eq!(f6.sim, 0.0, "a corrupt blob is no similarity evidence");
    let nomatch = cl.iter().find(|c| c.description.is_none()).expect("a No-match entry");
    assert!(
        nomatch.faces.iter().any(|f| f.face_id == 6),
        "the corrupt face sits in No-match"
    );
    // and a reject/re-home INCLUDING the corrupt face succeeds: the
    // bin resolution skips the corrupt vector, the face starts a fresh
    // RejectedN (no match evidence)
    db::set_link_status(&p, &[6], "rejected").unwrap();
    let s = db::snapshot(&p).unwrap();
    let f6 = s.faces.iter().find(|f| f.id == 6).unwrap();
    assert_eq!(f6.link_status, "rejected");
    let rej = s
        .persons
        .iter()
        .find(|x| x.id == f6.person_id.unwrap())
        .expect("the corrupt face re-homed onto a cluster person");
    assert!(
        rej.name.to_ascii_lowercase().starts_with("rejected"),
        "re-homed onto a RejectedN cluster person: {}",
        rej.name
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// a length-valid blob that decodes to NaN components must degrade,
/// not panic: NaN is "no similarity evidence" (0.0, like) and the
/// ordering paths use unwrap_or(Ordering::Equal).
#[test]
fn nan_embedding_blob_degrades_not_panics() {
    let p = fixture_paths("nanblob");
    db::set_link_status(&p, &[1, 2, 6], "confirmed").unwrap();
    {
        let con = db::connect(&p).unwrap();
        let nan = f32::NAN.to_le_bytes();
        let mut v = Vec::new();
        for _ in 0..4 {
            v.extend_from_slice(&nan); // 16 bytes = 4 dims of NaN
        }
        con.execute(
            "UPDATE face_embeddings SET vector = ? WHERE face_id = 6",
            params![v],
        )
        .unwrap();
    }
    // must return Ok — the order sort below must not trip on this selection
    let cl = db::person_face_clusters(&p, 1, 0.5).unwrap();
    let all: Vec<&db::ClusterFace> = cl.iter().flat_map(|c| &c.faces).collect();
    let f6 = all.iter().find(|c| c.face_id == 6).copied().expect("face 6 must be shown");
    assert_eq!(f6.sim, 0.0, "NaN embedding ⇒ no similarity evidence, not 100%");
    // the NaN vector never panics the comparisons, and the face lands
    // in No-match (its cosine is 0.0 everywhere)
    let nomatch = cl.iter().find(|c| c.description.is_none()).expect("a No-match entry");
    assert!(
        nomatch.faces.iter().any(|f| f.face_id == 6),
        "face 6 sits in No-match"
    );
    let f1 = all.iter().find(|c| c.face_id == 1).copied().unwrap();
    assert!(
        (f1.sim - 0.9).abs() < 1e-6,
        "face 1's best is the clean cos against face 2, got {}",
        f1.sim
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

// ---------------------------------------------------------------- §4.9 (#457) reference-set clustering

/// an unknown's reference set is built from provisional faces too: an
/// unconfirmed UnknownN still groups its faces by similarity (§4.9).
#[test]
fn unknown_reference_set_from_provisional_faces() {
    let p = fixture_paths("unkref");
    // nothing is confirmed — Unknown1's pool is its non-rejected,
    // non-discarded faces (1, 2, 6), one "" group
    let cl = db::person_face_clusters(&p, 1, 0.5).unwrap();
    assert_eq!(cl.len(), 1, "one reference-set entry, got {cl:?}");
    let entry = &cl[0];
    assert_eq!(entry.description.as_deref(), Some(""));
    let ids: Vec<i64> = entry.faces.iter().map(|f| f.face_id).collect();
    // 2 and 6 tie at cos(2,6) ≈ 0.9815 (id order within ties), then 1
    // at cos(1,2) = 0.9 — leave-one-out, never self-similarity
    assert_eq!(ids, vec![2, 6, 1], "all three faces cluster under the set");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// a named person's faces cluster under their best-matching description
/// group; the confirmed reference faces themselves cluster via
/// leave-one-out; a face clearing no set lands in the trailing No-match
/// entry; entries order best-first, No-match last (§4.9 #457).
#[test]
fn reference_sets_cluster_by_best_matching_description() {
    let p = fixture_paths("refsets");
    {
        let con = db::connect(&p).unwrap();
        add_named_person(&con, 4, "Dave", "New");
        // confirmed reference sets: "" (face 12) and "beard" (10, 11)
        add_face(&con, 10, 1, 4, 100, 1, Some("beard"), "confirmed", "imported", [1.0, 0.0, 0.0, 0.0]);
        add_face(&con, 11, 1, 4, 120, 2, Some("beard"), "confirmed", "imported", [0.9, 0.43589, 0.0, 0.0]);
        add_face(&con, 12, 1, 4, 140, 3, None, "confirmed", "imported", [0.0, 1.0, 0.0, 0.0]);
        // provisional test faces
        add_face(&con, 13, 2, 4, 100, 4, None, "provisional", "detected", [0.99, 0.141, 0.0, 0.0]);
        add_face(&con, 14, 2, 4, 120, 5, None, "provisional", "detected", [0.0, 0.99999, 0.0141, 0.0]);
        add_face(&con, 15, 2, 4, 140, 6, None, "provisional", "detected", [0.0, 0.0, 1.0, 0.0]);
    }
    let cl = db::person_face_clusters(&p, 4, 0.5).unwrap();
    // entries: "" first (face 12's self-referential set returns 1.0),
    // then "beard" (face 13's 0.99), No-match last (face 15, 0.0)
    assert_eq!(cl.len(), 3);
    assert_eq!(cl[0].description.as_deref(), Some(""));
    let ids0: Vec<i64> = cl[0].faces.iter().map(|f| f.face_id).collect();
    assert_eq!(ids0, vec![12, 14], "the self-referential set (1.0) first, then 14");
    assert_eq!(cl[1].description.as_deref(), Some("beard"));
    let ids1: Vec<i64> = cl[1].faces.iter().map(|f| f.face_id).collect();
    assert_eq!(ids1, vec![13, 10, 11], "13 (0.99) first; the refs tie at 0.9 → id order");
    assert_eq!(cl[2].description, None, "No-match is last");
    let f15 = &cl[2].faces[0];
    assert_eq!(f15.face_id, 15);
    assert!(
        f15.sim >= 0.0 && f15.sim < 0.5,
        "the closest set's numbers, got {}",
        f15.sim
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #456 — the reference sets carry the top-N detection-confidence
/// gate: a face whose only look-alike reference sits outside the
/// top-N of its group matches nothing and lands in No-match. The
/// ranking is by confidence, not id — the gated-out refs here hold
/// the LOWER ids, so an id-ranked implementation would invert the
/// result.
#[test]
fn reference_sets_honour_the_topn_gate() {
    let p = fixture_paths("topngate");
    // refcrop_n = 2: only the two highest-confidence refs teach
    std::fs::write(&p.config, "{\"refcrop_n\": 2}").unwrap();
    {
        let con = db::connect(&p).unwrap();
        add_named_person(&con, 4, "Dave", "New");
        // one "x" group, four confirmed refs — 22/23 (top-2 by
        // confidence) teach; 20/21 (lower confidence) are gated out
        add_face(&con, 20, 1, 4, 100, 1, Some("x"), "confirmed", "imported", [0.0, 0.0, 1.0, 0.0]);
        add_face(&con, 21, 1, 4, 120, 2, Some("x"), "confirmed", "imported", [0.0, 0.0, 0.99, 0.141]);
        add_face(&con, 22, 1, 4, 140, 3, Some("x"), "confirmed", "imported", [1.0, 0.0, 0.0, 0.0]);
        add_face(&con, 23, 1, 4, 160, 4, Some("x"), "confirmed", "imported", [0.99, 0.141, 0.0, 0.0]);
        con.execute("UPDATE faces SET confidence = 0.4 WHERE id = 20", []).unwrap();
        con.execute("UPDATE faces SET confidence = 0.5 WHERE id = 21", []).unwrap();
        con.execute("UPDATE faces SET confidence = 0.95 WHERE id = 22", []).unwrap();
        con.execute("UPDATE faces SET confidence = 0.9 WHERE id = 23", []).unwrap();
        // face 24 looks only like the gated-out ref 21 → No-match;
        // face 25 looks like the top-2 ref 22 → matches "x"
        add_face(&con, 24, 2, 4, 100, 5, None, "provisional", "detected", [0.0, 0.0, 0.98, 0.198]);
        add_face(&con, 25, 2, 4, 120, 6, None, "provisional", "detected", [0.98, 0.198, 0.0, 0.0]);
    }
    let cl = db::person_face_clusters(&p, 4, 0.5).unwrap();
    let matched: Vec<&db::FaceCluster> = cl.iter().filter(|c| c.description.is_some()).collect();
    assert_eq!(matched.len(), 1, "one matched group, got {cl:?}");
    assert_eq!(matched[0].description.as_deref(), Some("x"));
    let ids: Vec<i64> = matched[0].faces.iter().map(|f| f.face_id).collect();
    // 25 (0.998) first; the teaching refs 22/23 tie at 0.99 → id order
    assert_eq!(ids, vec![25, 22, 23]);
    let nomatch = cl.iter().find(|c| c.description.is_none()).expect("a No-match entry");
    let nm_ids: Vec<i64> = nomatch.faces.iter().map(|f| f.face_id).collect();
    // the gated-out refs themselves (no top-2 peer) AND the face that
    // only resembles a gated-out ref — all 0.0, id order
    assert_eq!(nm_ids, vec![20, 21, 24]);
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// leave-one-out: a confirmed face never vouches for itself — an
/// impostor sitting in a description group surfaces in the group it
/// actually resembles (or No-match), never at 1.0 (§4.9 #457).
#[test]
fn confirmed_impostor_surfaces_without_self_match() {
    let p = fixture_paths("impostor");
    {
        let con = db::connect(&p).unwrap();
        add_named_person(&con, 4, "Dave", "New");
        // "beard" refs: 30 + 33 (genuine) and 32 (the impostor, which
        // looks like the "" group); 31 is the "" ref; 34 ("beard")
        // resembles nothing
        add_face(&con, 30, 1, 4, 100, 1, Some("beard"), "confirmed", "imported", [1.0, 0.0, 0.0, 0.0]);
        add_face(&con, 33, 1, 4, 120, 2, Some("beard"), "confirmed", "imported", [0.9, 0.43589, 0.0, 0.0]);
        add_face(&con, 31, 1, 4, 140, 3, None, "confirmed", "imported", [0.0, 1.0, 0.0, 0.0]);
        add_face(&con, 32, 1, 4, 160, 4, Some("beard"), "confirmed", "imported", [0.0, 0.98, 0.14, 0.0]);
        add_face(&con, 34, 1, 4, 180, 5, Some("beard"), "confirmed", "imported", [0.0, 0.0, 0.0, 1.0]);
    }
    let cl = db::person_face_clusters(&p, 4, 0.5).unwrap();
    // the impostor 32 surfaces in "" (its true look-alike, 0.98) —
    // never in "beard" at 1.0; 31's leave-one-out best is also 0.98
    // (the impostor is its peer), tie → id order
    assert_eq!(cl[0].description.as_deref(), Some(""), "{cl:?}");
    let ids0: Vec<i64> = cl[0].faces.iter().map(|f| f.face_id).collect();
    assert_eq!(ids0, vec![31, 32]);
    // the genuine beard pair still clusters via each other (0.9)
    assert_eq!(cl[1].description.as_deref(), Some("beard"), "{cl:?}");
    let ids1: Vec<i64> = cl[1].faces.iter().map(|f| f.face_id).collect();
    assert_eq!(ids1, vec![30, 33]);
    // the confirmed face that resembles nothing is No-match, 0.0
    assert_eq!(cl[2].description, None, "{cl:?}");
    let f34 = &cl[2].faces[0];
    assert_eq!(f34.face_id, 34);
    assert_eq!(f34.sim, 0.0);
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// a malformed whotrc.json falls back to the defaults (with a
/// visible warning) instead of vanishing silently; a missing file is a
/// first run and stays quiet.
#[test]
fn corrupt_settings_file_falls_back_to_defaults() {
    let p = fixture_paths("corruptcfg");
    std::fs::write(&p.config, "{ not json !").unwrap();
    assert_eq!(db::get_settings(&p).unwrap(), db::Settings::default());
    // a well-formed file still wins
    let s2 = db::Settings {
        refcrop_n: 7,
        ..db::Settings::default()
    };
    db::set_settings(&p, s2).unwrap();
    assert_eq!(db::get_settings(&p).unwrap().refcrop_n, 7);
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// the malformed-settings state is CARRIED, not just logged:
/// config_info reports it (the Env dialog's header warning) exactly
/// when get_settings would fall back to the defaults; a missing file
/// (first run) is not an error.
#[test]
fn config_info_reports_malformed_settings_322() {
    let p = fixture_paths("cfgerr322");
    // first run: no config file — not an error
    assert!(!p.config.exists());
    let info = db::config_info(&p).unwrap();
    assert!(
        info.config_error.is_none(),
        "a missing file is first run, not an error"
    );
    // malformed: reported, and get_settings falls back in the same state
    std::fs::write(&p.config, "{ not json !").unwrap();
    let info = db::config_info(&p).unwrap();
    assert!(
        info.config_error.is_some(),
        "the malformed state is carried"
    );
    assert_eq!(db::get_settings(&p).unwrap(), db::Settings::default());
    // re-read at call time: a repaired file clears the report
    db::set_settings(
        &p,
        db::Settings {
            refcrop_n: 7,
            ..db::Settings::default()
        },
    )
    .unwrap();
    let info = db::config_info(&p).unwrap();
    assert!(
        info.config_error.is_none(),
        "a well-formed file is not an error: {:?}",
        info.config_error
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// set_person_name rebuilds the refcrops, so filenames follow the
/// renamed face names (symmetric with assign_person).
#[test]
fn rename_updates_refcrop_filenames() {
    let p = fixture_paths("refnames");
    db::set_link_status(&p, &[1, 2, 6], "confirmed").unwrap(); // primary = face 1
    db::set_person_name(&p, 1, "Rita").unwrap();
    let rc = db::get_refcrops(&p, 1).unwrap();
    assert!(!rc.is_empty(), "refcrops must exist after the rename");
    for r in &rc {
        assert!(r.filename.starts_with("Rita-"), "stale filename: {}", r.filename);
    }
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// group paths are normalised on the write side: segments
/// trimmed, empties dropped, whitespace-only path ⇒ the person's status
/// seat (§4.35), and the five reserved segments are refused.
#[test]
fn group_paths_normalised_on_write() {
    let p = fixture_paths("groups");
    db::set_person_group(&p, 1, "  family |  test  ").unwrap();
    let s = db::snapshot(&p).unwrap();
    let u1 = s.persons.iter().find(|x| x.id == 1).unwrap();
    assert_eq!(u1.groups, vec!["family|test".to_string()]);
    // empties collapse; a whitespace-only path seats the person
    db::set_person_group(&p, 1, "a || b |  ").unwrap();
    let s = db::snapshot(&p).unwrap();
    assert_eq!(s.persons.iter().find(|x| x.id == 1).unwrap().groups, vec!["a|b".to_string()]);
    db::set_person_group(&p, 1, "   |  ").unwrap();
    let s = db::snapshot(&p).unwrap();
    // person 1 still holds its provisional seed faces ⇒ `New` (§4.35)
    assert_eq!(s.persons.iter().find(|x| x.id == 1).unwrap().groups, vec!["New".to_string()]);
    // the five reserved segments are refused on every group-writing path
    for bad in ["New", "Accepted", "Rejected", "Ungrouped", "Unknown"] {
        assert!(db::set_person_group(&p, 1, bad).is_err(), "{bad} must be reserved");
        assert!(db::set_person_group(&p, 1, &format!("x|{bad}")).is_err(), "{bad} must be reserved");
    }
    // #519: reserved segments are case-insensitive — a lowercase
    // 'new'/'rejected' must not slip past as a look-alike seat
    for bad in ["new", "ACCEPTED", "rejected", "ungrouped", "unknown", "deleted", "DELETED"] {
        assert!(db::set_person_group(&p, 1, bad).is_err(), "{bad} must be reserved");
        assert!(db::rename_group(&p, "family", &format!("x|{bad}")).is_err(), "{bad} must be reserved");
    }
    // the same normalisation applies through assign_person (new person)
    db::assign_person(&p, &[3], "Gina", " x |  y | ", &[]).unwrap();
    let s = db::snapshot(&p).unwrap();
    let gina = s.persons.iter().find(|x| x.name == "Gina").unwrap();
    assert_eq!(gina.groups, vec!["x|y".to_string()]);
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// a confirmed face with a NULL preview must not abort the refcrop
/// recompute (and therefore the mutation transaction); it is skipped.
#[test]
fn recompute_tolerates_null_preview() {
    let p = fixture_paths("nullprev");
    db::set_link_status(&p, &[1, 2, 6], "confirmed").unwrap(); // Unknown1: .90/.80/.60
    {
        let con = db::connect(&p).unwrap();
        con.execute("UPDATE faces SET preview = NULL WHERE id = 2", []).unwrap();
    }
    // a mutation that triggers person 1's recompute must not error —
    // without moving a face (reject re-homes it onto `Rejected`)
    db::set_face_description(&p, 1, "hat").unwrap();
    let rc = db::get_refcrops(&p, 1).unwrap();
    assert!(rc.iter().all(|r| r.face_id != 2), "crop-less face must be skipped");
    let f6 = rc.iter().find(|r| r.face_id == 6).expect("face 6 still a refcrop");
    assert_eq!(f6.seq, 2, "face 6 keeps its rank position (rn 2; the skip leaves a gap)");
    assert_eq!(rc.len(), 1);
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.2/§4.35/#480 — an assignment CLAIMS rejected faces (un-rejects
/// and moves them); plain accept confirms a bin face (#480 D2).
#[test]
fn rename_merge_claims_rejected() {
    let p = fixture_paths("claim");
    // #480: reject is offered only on a KNOWN, named person — give face 2
    // a known origin first (SQL surgery keeps the fixture's Unknown
    // clusters intact)
    {
        let con = db::connect(&p).unwrap();
        add_named_person(&con, 4, "Dave", "New");
        con.execute("UPDATE faces SET person_id = 4 WHERE id = 2", []).unwrap();
    }
    // Unknown1: confirm 1+6; Dave: reject 2 (the reject re-homes face 2)
    db::set_link_status(&p, &[1, 6], "confirmed").unwrap();
    db::set_link_status(&p, &[2], "rejected").unwrap();

    // 1) rename-in-place claims the rejected face from the selection
    db::assign_person(&p, &[1, 2, 6], "Alice", "", &[]).unwrap();
    let s = db::snapshot(&p).unwrap();
    let alice = s.persons.iter().find(|x| x.name == "Alice").unwrap();
    let f2 = s.faces.iter().find(|f| f.id == 2).unwrap();
    assert_eq!(f2.person_id, Some(alice.id), "claimed face follows the rename");
    assert_eq!(f2.link_status, "confirmed", "assignment claims (#165)");
    assert_eq!(s.faces.iter().find(|f| f.id == 1).unwrap().link_status, "confirmed");
    assert_eq!(s.faces.iter().find(|f| f.id == 6).unwrap().link_status, "confirmed");
    assert_eq!(alice.counts.rejected, 0);

    // 2) merge into an existing person: the claimed face follows
    db::assign_person(&p, &[3], "Carol", "", &[]).unwrap(); // Unknown2 → Carol (confirmed)
    db::assign_person(&p, &[1, 2, 6], "Carol", "", &[]).unwrap(); // Alice merged into Carol
    let s = db::snapshot(&p).unwrap();
    let carol = s.persons.iter().find(|x| x.name == "Carol").unwrap();
    assert!(s.persons.iter().all(|x| x.name != "Alice"), "emptied Alice shell deleted");
    let f2 = s.faces.iter().find(|f| f.id == 2).unwrap();
    assert_eq!(f2.person_id, Some(carol.id), "the face follows the merge");
    assert_eq!(f2.link_status, "confirmed");

    // 3) #480 D2: plain accept confirms a bin face — the bin person
    // re-seats by state (D1); an assignment is the other exit (the claim)
    db::set_link_status(&p, &[2], "rejected").unwrap(); // → bin person
    db::set_link_status(&p, &[2], "confirmed").unwrap();
    let s = db::snapshot(&p).unwrap();
    let f2 = s.faces.iter().find(|f| f.id == 2).unwrap();
    assert_eq!(f2.link_status, "confirmed", "plain accept confirms a bin face (#480 D2)");
    let bin = s.persons.iter().find(|x| Some(x.id) == f2.person_id).unwrap();
    assert_eq!(
        bin.groups,
        vec!["Accepted".to_string()],
        "the bin person re-seats by state (#480 D1)"
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.1 — a person left with zero faces by an assignment is
/// deleted: merges and whole-group renames leave no stale shell behind.
#[test]
fn stale_empty_persons_are_deleted() {
    let p = fixture_paths("shell");
    // Unknown2 (id 2) owns exactly one face (3): renaming it in place keeps
    // the person (now Alice) — no shell involved
    db::assign_person(&p, &[3], "Alice", "family|x", &[]).unwrap();
    let s = db::snapshot(&p).unwrap();
    let alice = s.persons.iter().find(|x| x.name == "Alice").unwrap();
    assert_eq!(alice.id, 2, "rename-in-place keeps the person row");
    assert_eq!(alice.groups, vec!["family|x".to_string()]);
    // merging other persons' faces into Alice empties those persons -> shells
    db::assign_person(&p, &[4, 5], "Alice", "", &[]).unwrap();
    let s = db::snapshot(&p).unwrap();
    assert!(s.persons.iter().all(|x| x.id != 3), "Unknown3 shell must be deleted");
    let alice = s.persons.iter().find(|x| x.name == "Alice").unwrap();
    assert_eq!(alice.counts.total, 3);
    assert_eq!(alice.groups, vec!["family|x".to_string()], "merge must not clobber the group");
    // renaming an UnknownN keeps its row (rename-in-place)…
    db::assign_person(&p, &[1, 2, 6], "Bob", "", &[]).unwrap();
    let s = db::snapshot(&p).unwrap();
    let bob = s.persons.iter().find(|x| x.name == "Bob").unwrap();
    assert_eq!(bob.id, 1, "Unknown1 renamed in place, not moved");
    // …but merging Bob's faces into an EXISTING person empties his row -> shell
    db::assign_person(&p, &[1, 2, 6], "Alice", "", &[]).unwrap();
    let s = db::snapshot(&p).unwrap();
    assert!(s.persons.iter().all(|x| x.id != 1), "emptied Bob must be deleted");
    let alice = s.persons.iter().find(|x| x.name == "Alice").unwrap();
    assert_eq!(alice.counts.total, 6);
    // tree-rename semantics: assign ALL of Alice's faces to a corrected name
    // (new name ⇒ move to a fresh person; the emptied Alice shell must go)
    let ids: Vec<i64> = s.faces.iter().filter(|f| f.person_id == Some(alice.id)).map(|f| f.id).collect();
    // #556: the commit delta itself must carry the survivor under
    // the new name and the origin in `removed` — the frontend's
    // renameSurvivorId resolves from exactly this
    let d = db::assign_person(&p, &ids, "Alicia", "family|x", &[]).unwrap();
    assert!(d.removed.contains(&alice.id), "origin rides removed: {:?}", d.removed);
    let survivor = d.persons.as_ref().unwrap().iter().find(|x| x.name == "Alicia");
    assert!(survivor.is_some(), "delta carries the survivor: {:?}", d.persons);
    assert_ne!(survivor.unwrap().id, alice.id, "fresh person, not the origin");
    let s = db::snapshot(&p).unwrap();
    assert!(s.persons.iter().all(|x| x.name != "Alice"), "old shell must be gone");
    let alicia = s.persons.iter().find(|x| x.name == "Alicia").unwrap();
    assert_eq!(alicia.counts.total, 6);
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.27 rule 27 — the sweep rides EVERY writer that can empty a
/// person: Delete (§4.58) discarding a shell's last face and Revert
/// (§4.59) moving one away must sweep the emptied UnknownN in the same
/// transaction and report it on the delta.
#[test]
fn delete_revert_ride_the_sweep_407() {
    let p = fixture_paths("sweep407");
    // discarding Unknown2's (id 2) ONLY face empties the shell
    let d = db::discard_faces(&p, &[3]).unwrap();
    assert!(
        d.removed.contains(&2),
        "the emptied shell rides the delta: {:?}",
        d.removed
    );
    let s = db::snapshot(&p).unwrap();
    assert!(
        s.persons.iter().all(|x| x.id != 2),
        "the Delete writer swept the shell"
    );
    assert!(
        s.faces.iter().all(|f| f.id != 3),
        "the discarded face left the snapshot"
    );
    // reverting Unknown3's (id 3) only faces back to their provisional
    // person (Unknown1) empties that shell too
    {
        let con = Connection::open(&p.db).unwrap();
        con.execute(
            "UPDATE faces SET provisional_person_id = 1 WHERE id IN (4, 5)",
            [],
        )
        .unwrap();
    }
    let d = db::revert_faces(&p, &[4, 5]).unwrap();
    assert_eq!(d.restored, 2);
    assert_eq!(d.unrestorable, 0);
    assert!(
        d.delta.removed.contains(&3),
        "the emptied shell rides the delta: {:?}",
        d.delta.removed
    );
    let s = db::snapshot(&p).unwrap();
    assert!(
        s.persons.iter().all(|x| x.id != 3),
        "the Revert writer swept the shell"
    );
    let moved: Vec<_> = s.faces.iter().filter(|f| f.id == 4 || f.id == 5).collect();
    assert_eq!(moved.len(), 2);
    assert!(
        moved
            .iter()
            .all(|f| f.person_id == Some(1) && f.link_status == "provisional"),
        "the faces rest on their provisional link"
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// The schema declares `faces.provisional_person_id`'s FK NO ACTION:
/// a person delete that leaves a face naming it as its Revert target
/// must release the reference first, or the sweeping writer aborts the
/// whole command with a FOREIGN KEY error.
#[test]
fn sweep_releases_provisional_refs_409() {
    let p = fixture_paths("provref409");
    {
        // faces 4 and 5 belong to Unknown3 (id 3) and name it as their
        // import-time Revert target
        let con = Connection::open(&p.db).unwrap();
        con.execute(
            "UPDATE faces SET provisional_person_id = 3 WHERE id IN (4, 5)",
            [],
        )
        .unwrap();
    }
    // Alice first comes to exist on ANOTHER person's face (assigning all
    // of Unknown3's faces to a fresh name would rename it in place);
    // then merging Unknown3's faces into her empties the shell — the
    // sweep rides this writer and must not trip the FK
    db::assign_person(&p, &[6], "Alice", "", &[]).unwrap();
    let d = db::assign_person(&p, &[4, 5], "Alice", "", &[]).unwrap();
    assert!(
        d.removed.contains(&3),
        "the delta reports the swept shell: {:?}",
        d.removed
    );
    let s = db::snapshot(&p).unwrap();
    assert!(
        s.persons.iter().all(|x| x.id != 3),
        "the emptied shell is swept despite the provisional refs"
    );
    let provs: Vec<Option<i64>> = {
        let con = Connection::open(&p.db).unwrap();
        let mut st = con
            .prepare("SELECT provisional_person_id FROM faces WHERE id IN (4, 5)")
            .unwrap();
        st.query_map([], |r| r.get(0))
            .unwrap()
            .collect::<std::result::Result<Vec<_>, _>>()
            .unwrap()
    };
    assert!(
        provs.iter().all(|v| v.is_none()),
        "the released faces carry no Revert target (informed no-op)"
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.16 — group management: rename/move a branch
/// (prefix rewrite incl. sub-branches), delete a branch (members fall to
/// their status seats, §4.35), move persons between groups; membership
/// only, faces and statuses untouched. Status branches are system
/// furniture: no rename/delete, reserved as paths.
#[test]
fn group_management() {
    let p = fixture_paths("groupmgmt");
    // seed groups: Carol family|test, Alice family|test|deep, Bob friends
    db::assign_person(&p, &[4, 5], "Carol", "family|test", &[]).unwrap();
    db::assign_person(&p, &[1, 2, 6], "Alice", "family|test|deep", &[]).unwrap();
    db::assign_person(&p, &[3], "Bob", "friends", &[]).unwrap();

    let groups_of = |name: &str| -> Vec<String> {
        let s = db::snapshot(&p).unwrap();
        s.persons.iter().find(|x| x.name == name).unwrap().groups.clone()
    };
    let status_of = |fid: i64| -> String {
        let s = db::snapshot(&p).unwrap();
        s.faces.iter().find(|f| f.id == fid).unwrap().link_status.clone()
    };
    let faces_of = |name: &str| -> usize {
        let s = db::snapshot(&p).unwrap();
        let pid = s.persons.iter().find(|x| x.name == name).unwrap().id;
        s.faces.iter().filter(|f| f.person_id == Some(pid)).count()
    };

    // 1) rename/move a branch — the prefix rewrite reaches sub-branches
    db::rename_group(&p, "family", "work").unwrap();
    assert_eq!(groups_of("Carol"), vec!["work|test".to_string()]);
    assert_eq!(groups_of("Alice"), vec!["work|test|deep".to_string()]);
    assert_eq!(groups_of("Bob"), vec!["friends".to_string()], "others untouched");

    // 2) guards: inside itself, empty old, reserved name, unknown branch,
    // status branches (§4.35 — system furniture, refused by path)
    assert!(db::rename_group(&p, "work", "work|inner").is_err());
    assert!(db::rename_group(&p, "work", "work").is_err());
    assert!(db::rename_group(&p, "", "x").is_err());
    assert!(db::rename_group(&p, "work", "x|Ungrouped").is_err());
    assert!(db::rename_group(&p, "nope", "x").is_err(), "empty branch is an error");
    assert!(db::rename_group(&p, "New", "x").is_err(), "status branches cannot be renamed (#165)");
    assert!(db::delete_group(&p, "Accepted").is_err(), "status branches cannot be deleted (#165)");

    // 3) move the branch under another one (frontend computes target|leaf)
    db::rename_group(&p, "work|test", "friends|test").unwrap();
    assert_eq!(groups_of("Carol"), vec!["friends|test".to_string()]);
    assert_eq!(groups_of("Alice"), vec!["friends|test|deep".to_string()]);

    // 4) move persons between groups (single + batch), incl. to the seat
    // (fixture ids: Alice=1, Bob=2, Carol=3)
    db::move_persons_to_group(&p, &[2, 1], "acme").unwrap();
    assert_eq!(groups_of("Bob"), vec!["acme".to_string()]);
    assert_eq!(groups_of("Alice"), vec!["acme".to_string()], "batch move replaces the path");
    db::move_persons_to_group(&p, &[1], "").unwrap();
    // person 1's faces are all confirmed ⇒ the derived seat is Accepted
    assert_eq!(groups_of("Alice"), vec!["Accepted".to_string()], "empty target = status seat (#165)");
    assert!(db::move_persons_to_group(&p, &[2], "a|Ungrouped").is_err());
    assert!(db::move_persons_to_group(&p, &[2], "New").is_err(), "reserved seat path (#165)");
    assert!(db::move_persons_to_group(&p, &[], "x").is_err());
    assert!(db::move_persons_to_group(&p, &[999], "x").is_err());

    // 5) delete a branch — its persons (incl. sub-branches) fall to their
    // status seats (§4.35; Carol's faces are confirmed → Accepted)
    db::delete_group(&p, "friends").unwrap();
    assert_eq!(groups_of("Carol"), vec!["Accepted".to_string()]);
    assert!(db::delete_group(&p, "friends").is_err(), "already gone");
    assert!(db::delete_group(&p, "").is_err());

    // 6) membership only: faces, statuses and person rows all survived
    assert_eq!(faces_of("Carol"), 2);
    assert_eq!(faces_of("Bob"), 1);
    assert_eq!(status_of(4), "confirmed");
    assert_eq!(status_of(3), "confirmed");
    let s = db::snapshot(&p).unwrap();
    assert_eq!(s.persons.len(), 3);
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.16 — rename/move CLASH = merge: a person in
/// both the source (branch or sub-branch) and the destination path must
/// not raise the unique-constraint failure — the clashing source row is
/// dropped (the person keeps the single destination row), the rest
/// rewrite, and the source branch is absorbed (gone once emptied). An
/// entirely-clashing branch still succeeds.
#[test]
fn rename_group_clash_merges_193() {
    let p = fixture_paths("groupclash193");
    // fixture ids: Unknown1=1 (faces 1,2,6), Unknown2=2 (face 3),
    // Unknown3=3 (faces 4,5)
    db::assign_person(&p, &[1, 2, 6], "Alice", "family", &[]).unwrap();
    db::assign_person(&p, &[3], "Bob", "friends", &[]).unwrap();
    db::assign_person(&p, &[4, 5], "Carol", "family", &[]).unwrap();
    // Carol in BOTH branches: the branch-level clash is set
    db::move_persons_between_groups(&p, &[3], "", "friends").unwrap();

    let groups_of = |name: &str| -> Vec<String> {
        let s = db::snapshot(&p).unwrap();
        s.persons.iter().find(|x| x.name == name).unwrap().groups.clone()
    };
    assert_eq!(
        groups_of("Carol"),
        vec!["family".to_string(), "friends".to_string()]
    );

    // 1) the clash is a merge, not a unique-constraint error
    db::rename_group(&p, "family", "friends").unwrap();
    assert_eq!(groups_of("Alice"), vec!["friends".to_string()], "non-clashing rows rewrite");
    assert_eq!(groups_of("Carol"), vec!["friends".to_string()], "clash drops the source row, keeps the destination");
    assert_eq!(groups_of("Bob"), vec!["friends".to_string()], "others untouched");
    assert!(db::rename_group(&p, "family", "x").is_err(), "the source branch is gone once emptied");

    // 2) sub-branch clash: Carol holds old|test AND friends|test, Dora
    // holds old|test only
    db::assign_person(&p, &[4], "Dora", "old|test", &[]).unwrap();
    db::move_persons_between_groups(&p, &[3], "", "old|test").unwrap();
    db::move_persons_between_groups(&p, &[3], "", "friends|test").unwrap();
    db::rename_group(&p, "old", "friends").unwrap();
    assert_eq!(groups_of("Dora"), vec!["friends|test".to_string()], "sub-branch row rewrites");
    assert_eq!(
        groups_of("Carol"),
        vec!["friends".to_string(), "friends|test".to_string()],
        "the clashing sub-branch row is dropped, the destination kept"
    );

    // 3) entire absorption: the branch's only row clashes — still success
    db::move_persons_between_groups(&p, &[3], "", "solo").unwrap();
    db::rename_group(&p, "solo", "friends").unwrap();
    assert_eq!(
        groups_of("Carol"),
        vec!["friends".to_string(), "friends|test".to_string()]
    );
    assert!(db::rename_group(&p, "solo", "x").is_err(), "the absorbed branch is gone");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.35 — reserved person names, the RejectedN guards, the
/// claim rule and the seat derivation in one pass.
#[test]
fn status_seats_and_system_person_guards_165() {
    let p = fixture_paths("guards165");
    // reserved person names (target side of every name-writing path)
    assert!(db::assign_person(&p, &[1, 2], "Rejected", "", &[]).is_err());
    assert!(db::set_person_name(&p, 1, "Rejected").is_err());
    assert!(
        db::set_person_name(&p, 1, "rejected").is_err(),
        "case-insensitive (#165)"
    );
    assert!(
        db::set_person_name(&p, 1, "Rejected1").is_err(),
        "the family is reserved (#266)"
    );
    assert!(
        db::assign_person(&p, &[1, 2], "Rejected7", "", &[]).is_err(),
        "the family is reserved (#266)"
    );
    assert!(
        db::set_person_name(&p, 1, "Rejected4294967296").is_err(),
        "the family is reserved past u32::MAX — i64 bounds (#319)"
    );
    // the non-family names that the GLOB alone would match
    // are ordinary persons — creatable (validation must not reserve them)
    db::set_person_name(&p, 1, "Rejected123abc")
        .expect("a non-digit tail is not family (#319)");

    // reject re-homes onto a RejectedN cluster person, created on demand
    db::set_link_status(&p, &[1], "rejected").unwrap();
    let s = db::snapshot(&p).unwrap();
    let rej = s.persons.iter().find(|x| x.name == "Rejected1").expect("cluster person");
    assert_eq!(rej.groups, vec!["Rejected".to_string()], "the seat derives by state (#480 D1)");
    assert_eq!(s.faces.iter().find(|f| f.id == 1).unwrap().person_id, Some(rej.id));

    // rename stays writer-owned (the way out is the assign route)
    assert!(db::set_person_name(&p, rej.id, "Nope").is_err());
    // #480 parity (#490): a bin person is groupable like any other
    // seat holder — the pane's group ops and the Edit dialog ride
    // move_persons_between_groups, and the bulk tree "Move to group…"
    // (move_persons_to_group) carries the same parity now
    assert!(db::set_person_group(&p, rej.id, "x").is_ok());
    assert!(db::move_persons_to_group(&p, &[rej.id], "x").is_ok());
    // the pane's group-op route (#480): a re-home replaces one
    // membership — the seat was already replaced by set_person_group
    assert!(db::move_persons_between_groups(&p, &[rej.id], "x", "y").is_ok());
    let s = db::snapshot(&p).unwrap();
    let rej2 = s.persons.iter().find(|x| x.id == rej.id).unwrap();
    assert_eq!(rej2.groups, vec!["y".to_string()], "re-home replaces one membership");
    // gui-design 32.13: a bin is removable like any other person —
    // pinned in remove_reject_bin_soft_deletes_490 below, where removing
    // it mid-pass would hide this pass's remaining faces from the snapshot

    // #480 D2: plain accept confirms a bin face; the assignment is the
    // other exit — here it claims the face onto Clara
    db::set_link_status(&p, &[1], "confirmed").unwrap();
    let s = db::snapshot(&p).unwrap();
    assert_eq!(s.faces.iter().find(|f| f.id == 1).unwrap().link_status, "confirmed");
    db::assign_person(&p, &[1], "Clara", "", &[]).unwrap();
    let s = db::snapshot(&p).unwrap();
    let clara = s.persons.iter().find(|x| x.name == "Clara").unwrap();
    let f1 = s.faces.iter().find(|f| f.id == 1).unwrap();
    assert_eq!(f1.person_id, Some(clara.id));
    assert_eq!(f1.link_status, "confirmed", "assignment claims (#165)");
    assert_eq!(clara.groups, vec!["Accepted".to_string()], "empty input seats (#165)");
    // emptied by claims ⇒ swept (the stale-shell sweep covers the family,
    // §4.27)
    assert!(
        !s.persons.iter().any(|x| x.name == "Rejected1"),
        "the emptied RejectedN is swept (§4.27/#266)"
    );
    db::set_link_status(&p, &[6], "rejected").unwrap();
    let s = db::snapshot(&p).unwrap();
    assert_eq!(
        s.persons.iter().filter(|x| x.name == "Rejected1").count(),
        1,
        "the number is reused once the old row is swept"
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

#[test]
fn rename_keeps_id_and_never_seats_the_caller_178() {
    let p = fixture_paths("rename178");
    let s = db::snapshot(&p).unwrap();
    let u1 = s.persons.iter().find(|x| x.name == "Unknown1").unwrap();
    assert_eq!(u1.groups, vec!["New".to_string()]);
    let same_id = u1.id;
    // The rename sends "" — a seat is never passed (up-front validation
    // rejects 'New' before the in-place branch)
    db::assign_person(&p, &[1, 2, 6], "Dave", "", &[]).unwrap();
    let s = db::snapshot(&p).unwrap();
    let dave = s.persons.iter().find(|x| x.name == "Dave").unwrap();
    assert_eq!(dave.id, same_id, "rename in place keeps the id");
    assert_eq!(dave.groups, vec!["Accepted".to_string()], "seat derives after the claim");
    assert_eq!(dave.counts.provisional, 0, "all claimed");
    // the caller contract, backend side: a seat still errors, so every
    // caller must send ""; a merge with "" never applies the group
    let err = db::assign_person(&p, &[3], "Dave", "Accepted", &[]).unwrap_err();
    assert!(err.to_string().contains("reserved group name"), "{err}");
    db::assign_person(&p, &[3], "Dave", "", &[]).unwrap();
    let s = db::snapshot(&p).unwrap();
    let dave = s.persons.iter().find(|x| x.name == "Dave").unwrap();
    assert_eq!(dave.counts.total, 4, "face 3 merged onto Dave");
    assert_eq!(dave.groups, vec!["Accepted".to_string()], "F2: the target's group untouched");
    assert!(
        !s.persons.iter().any(|x| x.name == "Unknown2"),
        "the emptied source shell is deleted"
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.32 — rotating an image cascades the same delta to every
/// crop on it; the converse (rotate_face) never touches the image.
#[test]
fn rotate_image_cascades_to_crops_183() {
    let p = fixture_paths("rot183");
    // image 1 holds faces 1, 2, 6; image 3 holds 4, 5
    assert_eq!(db::rotate_image(&p, 1, 90).unwrap().images.unwrap()[0].rotation, 90);
    let s = db::snapshot(&p).unwrap();
    assert_eq!(s.images.iter().find(|x| x.id == 1).unwrap().rotation, 90);
    for f in s.faces.iter().filter(|f| f.image_id == 1) {
        assert_eq!(f.rotation, 90, "face {} cascaded with the image", f.id);
    }
    assert_eq!(
        s.faces.iter().find(|f| f.id == 4).unwrap().rotation,
        0,
        "faces of OTHER images are untouched"
    );

    // the converse: a crop rotation never touches the image
    assert_eq!(db::rotate_face(&p, 1, -90).unwrap().faces.unwrap()[0].rotation, 0);
    let s = db::snapshot(&p).unwrap();
    assert_eq!(s.images.iter().find(|x| x.id == 1).unwrap().rotation, 90);
    assert_eq!(s.faces.iter().find(|f| f.id == 1).unwrap().rotation, 0);
    assert_eq!(s.faces.iter().find(|f| f.id == 2).unwrap().rotation, 90);

    // a second image rotation adds to the crop's own correction
    assert_eq!(db::rotate_image(&p, 1, 90).unwrap().images.unwrap()[0].rotation, 180);
    let s = db::snapshot(&p).unwrap();
    assert_eq!(s.images.iter().find(|x| x.id == 1).unwrap().rotation, 180);
    assert_eq!(s.faces.iter().find(|f| f.id == 1).unwrap().rotation, 90); // 0 + 90
    assert_eq!(s.faces.iter().find(|f| f.id == 2).unwrap().rotation, 180); // 90 + 90
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.36 — a USABLE database means the schema is present: the
/// missing file and the empty file a failed first load can leave behind
/// both report false, the fixture true.
#[test]
fn has_schema_probes_usable_database_185() {
    let p = fixture_paths("schema185");
    assert!(db::has_schema(&p), "the fixture is usable");
    std::fs::remove_file(&p.db).unwrap();
    assert!(!db::has_schema(&p), "a missing file is not a database");
    // the probe is read-only — it must NOT create the file as a
    // side effect (Connection::open would leave an empty faces.db behind)
    assert!(!p.db.exists(), "the probe must not create a missing database");
    // an empty file — Connection::open creates exactly this on a failed
    // first load, so file-existence alone must never gate the offer
    std::fs::write(&p.db, b"").unwrap();
    assert!(!db::has_schema(&p), "an empty file is not a usable database");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// the data_version probe is READ-ONLY (the has_schema
/// parity): it fires on every GUI focus/visibility event, so on a
/// fresh install (no database yet) it must report "cannot open"
/// instead of materialising the empty data/faces.db that the old
/// Connection::open left behind.
#[test]
fn data_version_probe_does_not_create_database_321() {
    // the fixture is usable — the probe caches a connection for this path
    let p = fixture_paths("probe321a");
    assert!(db::data_version(&p).is_ok(), "the fixture is usable");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
    // a fresh path the probe has never seen, whose file is removed:
    // an error, never a created file
    let q = fixture_paths("probe321b");
    std::fs::remove_file(&q.db).unwrap();
    assert!(!q.db.exists());
    assert!(
        db::data_version(&q).is_err(),
        "a missing database is an error, not a creation"
    );
    assert!(
        !q.db.exists(),
        "the probe must not create a missing database (#252 parity)"
    );
    std::fs::remove_dir_all(q.db.parent().unwrap()).ok();
}

// ------------------------------------------- session 1 performance (–)

/// batch image rotation: one call rotates every image and
/// cascades to the crops exactly like the single command (§4.32); a
/// repeated id rotates once; a missing image rolls the whole batch back
/// (a per-image loop would apply the prefix before failing).
#[test]
fn rotate_images_batch_cascades_209() {
    let p = fixture_paths("rotbatch");
    db::rotate_images(&p, &[1, 2], 90).unwrap();
    let s = db::snapshot(&p).unwrap();
    let rot_img = |id: i64| s.images.iter().find(|i| i.id == id).unwrap().rotation;
    let rot_face = |id: i64| s.faces.iter().find(|f| f.id == id).unwrap().rotation;
    assert_eq!((rot_img(1), rot_img(2), rot_img(3)), (90, 90, 0));
    assert_eq!(
        (rot_face(1), rot_face(2), rot_face(6), rot_face(3), rot_face(4)),
        (90, 90, 90, 90, 0),
        "each crop follows its image (§4.32 cascade)"
    );
    // a repeated id rotates once; negative deltas normalise
    db::rotate_images(&p, &[1, 1], -90).unwrap();
    let s = db::snapshot(&p).unwrap();
    assert_eq!(s.images.iter().find(|i| i.id == 1).unwrap().rotation, 0);
    assert_eq!(s.faces.iter().find(|f| f.id == 1).unwrap().rotation, 0);
    // a missing image aborts the whole batch — no prefix applied
    assert!(db::rotate_images(&p, &[2, 999], 90).is_err());
    let s = db::snapshot(&p).unwrap();
    assert_eq!(
        s.images.iter().find(|i| i.id == 2).unwrap().rotation, 90,
        "the failed batch rolled back"
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #452 (§4.32) — flipping an image toggles its `inversion` bit and
/// cascades the same bit to every crop on it; there is no `both`
/// action (toggling L-R then B-T yields `both`), and an invalid axis
/// is refused.
#[test]
fn flip_image_cascades_to_crops_452() {
    let p = fixture_paths("flip452");
    // image 1 holds faces 1, 2, 6; image 3 holds 4, 5
    let d = db::flip_image(&p, 1, "lr").unwrap();
    let s = db::snapshot(&p).unwrap();
    let inv_img = |id: i64| s.images.iter().find(|i| i.id == id).unwrap().inversion.clone();
    let inv_face = |id: i64| s.faces.iter().find(|f| f.id == id).unwrap().inversion.clone();
    assert_eq!(inv_img(1), "lr");
    // each crop follows its image (§4.32 cascade)
    assert_eq!(inv_face(1), "lr");
    assert_eq!(inv_face(2), "lr");
    assert_eq!(inv_face(6), "lr");
    assert_eq!(inv_img(3), "none", "an untouched image stays none");
    // the flip cascade reaches every face of the image, read in-tx
    let mut fids: Vec<i64> = d.faces.as_ref().unwrap().iter().map(|f| f.id).collect();
    fids.sort();
    assert_eq!(fids, vec![1, 2, 6], "the delta carries every flipped crop");
    assert!(d.persons.is_none(), "no person rows move on a flip");
    // toggling the OTHER axis yields `both` — no separate action
    // (the closures below re-bind per snapshot — they captured the
    // previous one by reference)
    db::flip_image(&p, 1, "tb").unwrap();
    let s = db::snapshot(&p).unwrap();
    let inv_img = |id: i64| s.images.iter().find(|i| i.id == id).unwrap().inversion.clone();
    let inv_face = |id: i64| s.faces.iter().find(|f| f.id == id).unwrap().inversion.clone();
    assert_eq!(inv_img(1), "both");
    assert_eq!(inv_face(6), "both", "the cascade carries the second bit too");
    // toggling the first axis again undoes it (both -> tb)
    db::flip_image(&p, 1, "lr").unwrap();
    let s = db::snapshot(&p).unwrap();
    let inv_img = |id: i64| s.images.iter().find(|i| i.id == id).unwrap().inversion.clone();
    let inv_face = |id: i64| s.faces.iter().find(|f| f.id == id).unwrap().inversion.clone();
    assert_eq!(inv_img(1), "tb");
    assert_eq!(inv_face(1), "tb");
    // an invalid axis is refused (the CASE match, never interpolated)
    assert!(db::flip_image(&p, 1, "xy").is_err());
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #452 — batch image flip: one call flips every image and
/// cascades to the crops exactly like the single command; a
/// repeated id flips once; a missing image rolls the whole batch back
/// (a per-image loop would apply the prefix before failing).
#[test]
fn flip_images_batch_cascades_452() {
    let p = fixture_paths("flipbatch");
    db::flip_images(&p, &[1, 2], "lr").unwrap();
    let s = db::snapshot(&p).unwrap();
    let inv_img = |id: i64| s.images.iter().find(|i| i.id == id).unwrap().inversion.clone();
    let inv_face = |id: i64| s.faces.iter().find(|f| f.id == id).unwrap().inversion.clone();
    assert_eq!(inv_img(1), "lr");
    assert_eq!(inv_img(2), "lr");
    assert_eq!(inv_img(3), "none");
    // each crop follows its image (§4.32 cascade)
    assert_eq!(inv_face(1), "lr");
    assert_eq!(inv_face(2), "lr");
    assert_eq!(inv_face(6), "lr");
    assert_eq!(inv_face(3), "lr");
    assert_eq!(inv_face(4), "none");
    // a repeated id flips once (the closures re-bind per snapshot —
    // they captured the previous one by reference)
    db::flip_images(&p, &[1, 1], "lr").unwrap();
    let s = db::snapshot(&p).unwrap();
    let inv_img = |id: i64| s.images.iter().find(|i| i.id == id).unwrap().inversion.clone();
    let inv_face = |id: i64| s.faces.iter().find(|f| f.id == id).unwrap().inversion.clone();
    assert_eq!(inv_img(1), "none");
    assert_eq!(inv_face(1), "none");
    // a missing image aborts the whole batch — no prefix applied
    assert!(db::flip_images(&p, &[2, 999], "lr").is_err());
    let s = db::snapshot(&p).unwrap();
    let inv_img = |id: i64| s.images.iter().find(|i| i.id == id).unwrap().inversion.clone();
    assert_eq!(inv_img(2), "lr", "the failed batch rolled back");
    // an empty selection is refused
    assert!(db::flip_images(&p, &[], "lr").is_err());
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #452 — `flip_images` is one set-based statement pair for the
/// whole batch (write-phase statement count constant in the image
/// count), like `rotate_images` (§281); the delta carries every face
/// of every flipped image (read inside the tx).
#[test]
fn flip_images_write_phase_is_constant_452() {
    let count = |name: &str, ids: &[i64]| -> (usize, db::Delta) {
        let p = fixture_paths(name);
        {
            let mut con = db::connect(&p).unwrap();
            con.trace(Some(counting_trace));
        }
        let d = db::flip_images(&p, ids, "lr").unwrap();
        let seen = STMT_SEEN.load(Ordering::SeqCst);
        {
            let mut con = db::connect(&p).unwrap();
            con.trace(None);
        }
        std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
        (seen, d)
    };
    let (one, _d1) = count("flip452a", &[1]);
    let (three, d3) = count("flip452b", &[1, 2, 3]);
    assert_eq!(one, three,
               "write phase is constant in the image count: {one} vs {three}");
    let mut ids: Vec<i64> = d3.faces.as_ref().unwrap().iter().map(|f| f.id).collect();
    ids.sort();
    assert_eq!(ids, vec![1, 2, 3, 4, 5, 6], "all faces of the 3 images");
    assert!(d3.persons.is_none(), "no person rows move on a flip");
}

/// batch description write: call order decides the shared new
/// group's seqs exactly as the sequential single calls did (§4.4/§4.7);
/// re-stating the same description never renumbers.
#[test]
fn set_face_descriptions_batch_seqs_in_call_order_209() {
    let p = fixture_paths("descbatch");
    db::set_face_descriptions(&p, &[1, 2], "smiling").unwrap();
    let s = db::snapshot(&p).unwrap();
    let f = |id: i64| s.faces.iter().find(|x| x.id == id).unwrap();
    assert_eq!((f(1).description.as_deref(), f(1).seq), (Some("smiling"), 1));
    assert_eq!((f(2).description.as_deref(), f(2).seq), (Some("smiling"), 2));
    assert_eq!(f(1).name, "Unknown1-smiling-1");
    assert_eq!(f(2).name, "Unknown1-smiling-2");
    assert_eq!((f(6).description.as_deref(), f(6).name.as_str()), (None, "Unknown1-3"));
    // no-op repeat: the same tags never renumber
    db::set_face_descriptions(&p, &[1, 2], "smiling").unwrap();
    let s = db::snapshot(&p).unwrap();
    let g = |id: i64| s.faces.iter().find(|x| x.id == id).unwrap().seq;
    assert_eq!((g(1), g(2)), (1, 2));
    // another person's group numbers independently
    db::set_face_descriptions(&p, &[3], "beard").unwrap();
    let s = db::snapshot(&p).unwrap();
    let f3 = s.faces.iter().find(|x| x.id == 3).unwrap();
    assert_eq!(
        (f3.description.as_deref(), f3.seq, f3.name.as_str()),
        (Some("beard"), 1, "Unknown2-beard-1")
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// the change stamp: moves only on real writes (from ANY
/// connection; zero-row writes never move it) and travels with the
/// snapshot, so the GUI can skip no-op focus reloads.
#[test]
fn data_version_tracks_real_changes_only_208() {
    let p = fixture_paths("dver");
    let v0 = db::data_version(&p).unwrap();
    let s = db::snapshot(&p).unwrap();
    assert_eq!(s.version, v0, "no write between the two reads");
    assert_eq!(db::data_version(&p).unwrap(), v0, "idle stays put");
    db::set_link_status(&p, &[1], "confirmed").unwrap();
    let v1 = db::data_version(&p).unwrap();
    assert_ne!(v1, v0, "a real write bumps the stamp");
    assert_eq!(
        db::snapshot(&p).unwrap().version, v1,
        "the next snapshot reports it"
    );
    // zero-row writes (the §4.27 sweep's steady state) never bump
    {
        let con = rusqlite::Connection::open(&p.db).unwrap();
        con.execute("DELETE FROM persons WHERE name = 'NoSuch'", []).unwrap();
    }
    assert_eq!(db::data_version(&p).unwrap(), v1);
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// parse the WHOTIMG frame (mirror of src/imageBatch.ts).
fn parse_image_batch(buf: &[u8]) -> Vec<(i64, Vec<u8>)> {
    assert_eq!(&buf[..8], b"WHOTIMG\x01", "frame magic");
    let count = u32::from_le_bytes(buf[8..12].try_into().unwrap()) as usize;
    let header = 12 + count * 16;
    let mut out = Vec::new();
    for i in 0..count {
        let at = 12 + i * 16;
        let id = i64::from_le_bytes(buf[at..at + 8].try_into().unwrap());
        let off = u32::from_le_bytes(buf[at + 8..at + 12].try_into().unwrap()) as usize;
        let len = u32::from_le_bytes(buf[at + 12..at + 16].try_into().unwrap()) as usize;
        out.push((id, buf[header + off..header + off + len].to_vec()));
    }
    out
}

/// the pooled connection serves successive calls and still
/// sees every committed write (incl. raw external connections); the
/// batch preview fetch returns id-ordered raw bytes for every face with
/// a preview and skips the rest.
#[test]
fn pooled_connect_and_batch_previews_207_212() {
    let p = fixture_paths("pool");
    let s1 = db::snapshot(&p).unwrap();
    assert_eq!(s1.faces.len(), 6);
    // an external write through a raw connection must be visible
    {
        let con = Connection::open(&p.db).unwrap();
        con.execute("UPDATE faces SET description = 'ext' WHERE id = 6", []).unwrap();
    }
    let s2 = db::snapshot(&p).unwrap();
    assert_eq!(
        s2.faces.iter().find(|f| f.id == 6).unwrap().description.as_deref(),
        Some("ext")
    );
    // one binary batch, deduped id-ordered entries for faces with
    // a preview (raw bytes — no base64)
    let rows =
        parse_image_batch(&db::image_batch_bytes(&p, "face", &[3, 1, 2, 2, 999]).unwrap());
    let ids: Vec<i64> = rows.iter().map(|(id, _)| *id).collect();
    assert_eq!(ids, vec![1, 2, 3], "deduped, id-ordered, unknown ids skipped");
    // identical bytes to the single-image path
    assert_eq!(rows[0].1, db::face_preview_bytes(&p, 1).unwrap().unwrap());
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// the image-batch frame round-trips and each kind resolves from
/// the right column; missing blobs are omitted and bad kinds refused.
#[test]
fn image_batch_framing_and_kinds_212() {
    let p = fixture_paths("imgbatch");
    // the frame carries exactly the single-path bytes
    let rows = parse_image_batch(&db::image_batch_bytes(&p, "face", &[1, 2, 3, 999]).unwrap());
    assert_eq!(
        rows.iter().map(|(id, _)| *id).collect::<Vec<_>>(),
        vec![1, 2, 3]
    );
    for (id, bytes) in &rows {
        assert_eq!(bytes, &db::face_preview_bytes(&p, *id).unwrap().unwrap());
    }
    // images: the seed has no thumbnails/previews until we write some
    assert!(parse_image_batch(&db::image_batch_bytes(&p, "thumb", &[1, 2]).unwrap()).is_empty());
    {
        let con = Connection::open(&p.db).unwrap();
        con.execute(
            "UPDATE images SET thumbnail = x'0102', preview = x'030405' WHERE id = 1",
            [],
        )
        .unwrap();
    }
    assert_eq!(
        parse_image_batch(&db::image_batch_bytes(&p, "thumb", &[1, 2]).unwrap()),
        vec![(1, vec![1, 2])],
        "thumb reads images.thumbnail; missing omitted"
    );
    assert_eq!(
        parse_image_batch(&db::image_batch_bytes(&p, "preview", &[1, 2]).unwrap()),
        vec![(1, vec![3, 4, 5])]
    );
    assert_eq!(
        db::image_thumb_bytes(&p, 1).unwrap().unwrap(),
        vec![1, 2],
        "the single-image path agrees"
    );
    // unknown kinds refuse; empty input frames empty
    assert!(db::image_batch_bytes(&p, "bogus", &[1]).is_err());
    assert!(parse_image_batch(&db::image_batch_bytes(&p, "face", &[]).unwrap()).is_empty());
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// a batch never exceeds its byte cap except a single oversized
/// image (always served alone); deferred ids are a strict id-prefix and
/// re-serve whole when requested alone — the api.ts re-request loop's
/// contract.
#[test]
fn image_batch_byte_cap_truncates_and_defers_227() {
    let p = fixture_paths("capbatch");
    // 3 preview blobs of 2048 bytes each: with cap 4096 exactly two fit
    let blob = |k: u8| vec![k; 2048];
    {
        let con = Connection::open(&p.db).unwrap();
        for (id, k) in [(1, 0x11u8), (2, 0x22), (3, 0x33)] {
            con.execute("UPDATE images SET preview = ? WHERE id = ?", params![blob(k), id]).unwrap();
        }
    }
    // a multi-id batch truncates at the cap: strict id-prefix [1, 2]
    let rows = parse_image_batch(&db::image_batch_bytes_capped(&p, "preview", &[3, 2, 1, 999], 4096).unwrap());
    assert_eq!(
        rows.iter().map(|(id, _)| *id).collect::<Vec<_>>(),
        vec![1, 2],
        "deferred at the cap; unsorted input deduped/ordered"
    );
    assert_eq!(rows[0].1, blob(0x11), "the prefix carries the right bytes");
    // the deferred id re-requested later: served whole (single-id ⇒
    // never truncatable)
    let rows = parse_image_batch(&db::image_batch_bytes_capped(&p, "preview", &[3], 4096).unwrap());
    assert_eq!(
        rows.iter().map(|(id, _)| *id).collect::<Vec<_>>(),
        vec![3]
    );
    // a single-id request is NEVER truncatable — one oversized image
    // (> the whole cap) is served in full
    let rows = parse_image_batch(&db::image_batch_bytes_capped(&p, "preview", &[1], 100).unwrap());
    assert_eq!(rows, vec![(1, blob(0x11))]);
    // a lone genuinely-missing id stays a miss (the frontend caches null)
    assert!(parse_image_batch(&db::image_batch_bytes_capped(&p, "preview", &[999], 8192).unwrap()).is_empty());
    // untruncated path unchanged: cap 32 MiB default via image_batch_bytes
    let rows = parse_image_batch(&db::image_batch_bytes(&p, "preview", &[1, 2, 3]).unwrap());
    assert_eq!(
        rows.iter().map(|(id, _)| *id).collect::<Vec<_>>(),
        vec![1, 2, 3],
        "small blobs are never truncated by the default cap"
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// the async command surface: concurrent readers and writers
/// contend on the same pooled connection from DIFFERENT threads and
/// stay serialised (no deadlock, no torn reads) — exactly the
/// multi-thread situation the async commands introduce.
#[test]
fn concurrent_readers_and_writers_serialised_218() {
    let p = fixture_paths("concur");
    let paths_for = |p: &Paths| Paths { root: p.root.clone(), db: p.db.clone(), config: p.config.clone(), mode: p.mode, env_source: p.env_source };
    let reader = std::thread::spawn({
        let paths = paths_for(&p);
        move || {
            for _ in 0..30 {
                let s = db::snapshot(&paths).unwrap();
                assert!(s.faces.len() >= 6, "torn read: faces vanished");
            }
        }
    });
    // writer thread: a note write loop with real transactions
    let writer = std::thread::spawn({
        let paths = paths_for(&p);
        move || {
            for i in 0..30 {
                db::set_person_note(&paths, 1, &format!("note {i}")).unwrap();
            }
        }
    });
    reader.join().unwrap();
    writer.join().unwrap();
    // the last write must be visible and the snapshot stays consistent
    let s = db::snapshot(&p).unwrap();
    assert_eq!(s.persons.iter().find(|x| x.id == 1).unwrap().note.as_deref(), Some("note 29"));
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// Every `#[tauri::command]` fn is `async fn` (off the UI main thread)
/// except the listed cheap ones (runner-mutex / config-file only). A
/// new command must be CONSCIOUSLY filed into one of the two lists —
/// this is the guard for that decision.
#[test]
fn commands_run_off_the_main_thread_218() {
    // runner-mutex / config-file only: no DB, no blobs, no fs walks
    // (get_data_version is async too — its first probe open is DB I/O
    // with a 5 s busy_timeout)
    const ALLOW_SYNC: [&str; 5] = [
        "get_settings",     // config file read
        "set_settings",     // config file write
        "start_import",     // runner mutex + one spawn + one fs is_file check
        "stop_import",      // runner mutex + one child wait
        "get_import_status", // runner mutex + bounded line slice
    ];
    let src = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs"));
    // Collect (name, is_async) for each #[tauri::command] fn
    let mut commands: Vec<(&str, bool)> = Vec::new();
    let bytes = src.as_bytes();
    let mut pos = 0;
    while let Some(at) = src[pos..].find("#[tauri::command]") {
        let start = pos + at + "#[tauri::command]".len();
        // the first non-comment, non-empty line after the attribute is
        // the fn head: "fn NAME(" or "async fn NAME("
        let mut line_start = start;
        loop {
            let line_end = bytes[line_start..]
                .iter()
                .position(|&b| b == b'\n')
                .map(|i| line_start + i)
                .unwrap_or(src.len());
            let line = src[line_start..line_end].trim();
            if !line.is_empty() && !line.starts_with("//") {
                let t = line.split_whitespace().collect::<Vec<_>>();
                // e.g. ["async", "fn", "NAME("...] | ["fn", "NAME("...]
                let is_async = t[0] == "async";
                let fn_at = if is_async { 1 } else { 0 };
                assert!(t[fn_at] == "fn", "unexpected line after #[tauri::command]: {line}");
                let name = t[fn_at + 1].split('(').next().unwrap();
                commands.push((name, is_async));
                break;
            }
            line_start = line_end + 1;
            if line_start >= src.len() {
                panic!("#[tauri::command] with no fn head");
            }
        }
        pos = pos + at + 1;
    }
    assert!(commands.len() >= 30, "command surface sanity: {}", commands.len());
    for (name, is_async) in &commands {
        if ALLOW_SYNC.contains(name) {
            assert!(!is_async, "{name} must stay in the sync allowlist shape");
        } else {
            assert!(is_async, "{name} is DB-backed and must be `async fn` (#218)");
        }
    }
    for name in ALLOW_SYNC {
        assert!(
            commands.iter().any(|(n, _)| *n == name),
            "allowlist entry {name} is no longer a command — drop it from the list"
        );
    }
}

/// every `async fn` command's body runs on the async runtime's
/// blocking pool (`run_blocking`): an `async fn` body executes on the
/// runtime's WORKER threads, where blocking DB/blob/fs work starves the
/// other tasks. Same source-scan guard as each `#[tauri::command]`
/// async fn's body must call `run_blocking` (the sync allowlist is
/// exempt — runner-mutex / config-file only).
#[test]
fn async_command_bodies_run_on_the_blocking_pool_343() {
    let src = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs"));
    // split at each #[tauri::command]; an async command's body spans to
    // the next attribute (or the end)
    let mut pos = 0;
    while let Some(at) = src[pos..].find("#[tauri::command]") {
        let start = pos + at;
        let next = src[start + 1..]
            .find("#[tauri::command]")
            .map(|i| start + 1 + i)
            .unwrap_or(src.len());
        let block = &src[start..next];
        // the fn head + body
        let head_at = src[start..].find("fn ").unwrap() + start;
        let head_line_end = src[head_at..]
            .find('\n')
            .map(|i| head_at + i)
            .unwrap_or(src.len());
        let head = src[head_at..head_line_end].trim_start();
        let is_async = head.starts_with("async ");
        let name = head
            .trim_start_matches("async ")
            .trim_start_matches("fn ")
            .split('(')
            .next()
            .unwrap()
            .to_owned();
        if is_async {
            assert!(
                block.contains("run_blocking"),
                "{name} is `async fn` but its body does not run via run_blocking (#343)"
            );
        }
        pos = start + "#[tauri::command]".len();
    }
}

// ---------------------------------------------------------------- delta protocol

/// a mutation's `Delta` carries ONLY the touched rows (the owner
/// person + the accepted face), the post-write stamp, and no images/
/// removed — so the GUI applies a diff instead of a full re-fetch.
#[test]
fn delta_carries_only_touched_rows_219() {
    let p = fixture_paths("delta219");
    // accept face 1 (owner: person 1, faces 1/2/6)
    let d = db::set_link_status(&p, &[1], "confirmed").unwrap();
    assert!(!d.drifted);
    assert_eq!(d.version, db::data_version(&p).unwrap(), "stamp is post-write");
    // only the touched face moved
    let faces = d.faces.as_ref().unwrap();
    assert_eq!(faces.iter().map(|f| f.id).collect::<Vec<_>>(), vec![1]);
    assert_eq!(faces[0].link_status, "confirmed");
    // only the owner person re-derived; untouched persons absent
    let persons = d.persons.as_ref().unwrap();
    let ids: Vec<i64> = persons.iter().map(|x| x.id).collect();
    assert!(ids.contains(&1), "owner person 1 in the delta: {ids:?}");
    assert!(!ids.contains(&2), "person 2 untouched");
    assert!(!ids.contains(&3), "person 3 untouched");
    // the owner's counts re-derived in the person row
    let p1 = persons.iter().find(|x| x.id == 1).unwrap();
    assert_eq!(p1.counts.total, 3);
    assert_eq!(p1.counts.confirmed, 1);
    // no images touched, nothing removed
    assert!(d.images.is_none());
    assert!(d.removed.is_empty());
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// `remove_persons` soft-deletes: the person row rides the
/// delta with `state='deleted'` (it is not in `removed`) and its faces
/// leave the visible snapshot via `removed_faces`.
#[test]
fn delta_remove_persons_soft_delete_400() {
    let p = fixture_paths("delta219rm");
    // person 2 owns face 3
    let d = db::remove_persons(&p, &[2]).unwrap();
    assert!(!d.drifted);
    assert_eq!(d.version, db::data_version(&p).unwrap());
    assert!(d.removed.is_empty(), "the person row is not dropped");
    let p2 = d
        .persons
        .as_ref()
        .unwrap()
        .iter()
        .find(|x| x.id == 2)
        .expect("the deleted person rides the delta");
    assert_eq!(p2.state, "deleted");
    assert_eq!(p2.counts.total, 1, "#563: the delta retains the linked count");
    assert_eq!(d.removed_faces, vec![3], "the hidden face is reported");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// the wire shape the GUI reads is `removedFaces` (camelCase), not
/// the Rust field's snake_case. Pins the serde rename that the struct-only
/// assertions above can never see.
#[test]
fn delta_removed_faces_is_camel_case_on_the_wire_401() {
    let p = fixture_paths("delta401wire");
    let d = db::discard_faces(&p, &[1]).unwrap();
    let json = serde_json::to_value(&d).unwrap();
    assert_eq!(
        json.get("removedFaces"),
        Some(&serde_json::json!([1])),
        "the GUI reads removedFaces"
    );
    assert!(
        json.get("removed_faces").is_none(),
        "the snake_case key must never ship"
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// the snapshot keeps legacy NULL-owner faces (the schema keeps
/// `faces.person_id` nullable) while still hiding a deleted person's faces.
#[test]
fn snapshot_keeps_null_person_faces_402() {
    let p = fixture_paths("snap402null");
    {
        let con = Connection::open(&p.db).unwrap();
        con.execute(
            "INSERT INTO faces(id, image_id, x, y, w, h, person_id, name, seq,
                               confidence, detected_in_import_id, created_at)
             VALUES (7, 1, 90, 0, 10, 10, NULL, 'legacy-1', 4, 0.5, 1, ?)",
            params![NOW],
        )
        .unwrap();
    }
    let s = db::snapshot(&p).unwrap();
    assert!(
        s.faces.iter().any(|f| f.id == 7 && f.person_id.is_none()),
        "legacy unowned faces stay readable"
    );
    db::remove_persons(&p, &[1]).unwrap();
    let s = db::snapshot(&p).unwrap();
    assert!(
        s.faces.iter().any(|f| f.id == 7),
        "the unowned face survives a soft-delete elsewhere"
    );
    assert!(
        s.faces.iter().all(|f| f.person_id != Some(1)),
        "a deleted person's faces stay hidden"
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// §4.35/§4.60 — `Deleted` is reserved: the derived seat is not a
/// group path, so every group writer refuses it.
#[test]
fn group_paths_reject_deleted_seat_404() {
    let p = fixture_paths("reserved404");
    let err = db::assign_person(&p, &[1], "Dave", "Deleted", &[]).unwrap_err();
    assert!(err.to_string().contains("reserved group name"), "{err}");
    let err = db::set_person_group(&p, 1, "a|Deleted|b").unwrap_err();
    assert!(err.to_string().contains("reserved group name"), "{err}");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// `assign_person` re-derives the target's face names (all their
/// faces re-fetched via person_face_ids) and reports no removals when a
/// cluster is renamed in place.
#[test]
fn delta_assign_rederives_names_219() {
    let p = fixture_paths("delta219assign");
    // rename Unknown3 (faces 4,5) in place to Carol
    let d = db::assign_person(&p, &[4, 5], "Carol", "family", &[]).unwrap();
    assert!(!d.drifted);
    assert_eq!(d.version, db::data_version(&p).unwrap());
    // the target person (renamed in place) is in the delta
    let persons = d.persons.as_ref().unwrap();
    assert!(persons.iter().any(|x| x.name == "Carol"));
    // all its faces re-named (person_face_ids = [target])
    let faces = d.faces.as_ref().unwrap();
    let f4 = faces.iter().find(|f| f.id == 4).unwrap();
    assert!(f4.name.starts_with("Carol-"), "name re-derived: {}", f4.name);
    // rename-in-place keeps the person — nothing removed
    assert!(d.removed.is_empty());
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// drift detection: `delta_after` flags a stale pre-write stamp
/// (v2 > v1 + 1 means an external write interleaved). The GUI then falls
/// back to a full refresh instead of applying an incomplete delta.
#[test]
fn delta_drift_flags_stale_prewrite_219() {
    let p = fixture_paths("delta219drift");
    let con = db::connect(&p).unwrap();
    let v_now = db::data_version(&p).unwrap();
    // a stale pre-read (external write moved the stamp by > 1) ⇒ drift
    let d = db::delta_after(&p, &con, v_now - 5, &[], &[], &[], &[], Vec::new()).unwrap();
    assert!(d.drifted, "v2 > v1 + 1 ⇒ drift");
    // a fresh pre-read (no external write) ⇒ no drift
    let d2 = db::delta_after(&p, &con, v_now, &[], &[], &[], &[], Vec::new()).unwrap();
    assert!(!d2.drifted, "no external write ⇒ no drift");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

// ----------------------------------------------------------------
// the delta protocol's coverage edges. The
// `base` stamp makes staleness exact (an external write BEFORE the
// command's pre-read is visible to the GUI), and every deletion the
// command performed rides `removed` (the §4.27 sweep, the legacy
// split) so swept shells leave the tree instead of lingering.

/// `base` is the command's pre-write stamp: the GUI compares it
/// against the stamp of the state it applied, so an external write that
/// landed before the pre-read (which `v2 > v1 + 1` cannot see) is
/// detectable. Pin that `base` is genuinely the pre-read, not a copy of
/// the post-commit `version`.
#[test]
fn delta_base_is_the_prewrite_stamp_281() {
    let p = fixture_paths("base281");
    let v0 = db::data_version(&p).unwrap();
    let d = db::set_link_status(&p, &[1], "confirmed").unwrap();
    assert_eq!(d.base, v0, "base = the stamp read before the write");
    assert_eq!(d.version, db::data_version(&p).unwrap(), "version = post-commit");
    assert!(d.version > d.base, "the write moved the stamp");
    // an external write lands BEFORE the next command's pre-read: `base`
    // reflects the (already moved) pre-read stamp — the GUI's own
    // comparison (`base` != its applied stamp) is what flags it, not
    // `drifted` (the count never moves by > 1 in-command)
    let ext = db::connect(&p).unwrap();
    ext.execute("UPDATE persons SET note = 'x' WHERE id = 2", []).unwrap();
    drop(ext);
    let v1 = db::data_version(&p).unwrap();
    let d2 = db::set_link_status(&p, &[1], "confirmed").unwrap();
    assert_eq!(d2.base, v1, "base tracks the pre-read, not the old state");
    assert!(!d2.drifted, "no in-command interleaving: drifted stays false");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// the §4.27 sweep's deletions ride `removed`: a discard whose reject
/// half empties an `UnknownN` (#480: ✕ reject is no longer offered on
/// UnknownN faces, so Delete's re-home half is the writer that can now
/// empty one) and a claim that empties a writer-owned `RejectedN` both
/// leave the GUI holding stale shell rows unless the swept ids are
/// reported.
#[test]
fn swept_shells_ride_removed_281() {
    let p = fixture_paths("sweep281");
    // discard face 3 — its reject half re-homes it onto Rejected1 and
    // empties its owner Unknown2, which the sweep reclaims in the same
    // write: the id must be reported
    let d = db::discard_faces(&p, &[3]).unwrap();
    assert!(d.removed.contains(&2), "swept Unknown2 reported: {:?}", d.removed);
    // the claim sweep: a known-origin reject homes face 4 onto its bin;
    // claiming it onto an EXISTING person moves it off the bin — the
    // emptied `RejectedN` is writer-owned (never deleted inline, only
    // swept): the swept id must be reported. (A claim of exactly the
    // bin's faces renames the bin in place instead — #480's assign-back
    // route — and empties nothing.)
    db::assign_person(&p, &[4, 5], "Bob", "", &[]).unwrap(); // Unknown3 → Bob (#480 known origin)
    db::set_link_status(&p, &[4], "rejected").unwrap(); // homes onto Rejected2
    db::assign_person(&p, &[1, 2, 6], "Carol", "", &[]).unwrap(); // Unknown1 → Carol (the claim target)
    // #489: the first discard's bin (discarded-only) was swept, so the
    // reject of face 4 created the NEXT free bin — find it by face 4's
    // owner, not by a hard-coded number
    let rej2: i64 = {
        let con = db::connect(&p).unwrap();
        con.query_row("SELECT person_id FROM faces WHERE id = 4", [], |r| r.get(0)).unwrap()
    };
    let d2 = db::assign_person(&p, &[4], "Carol", "", &[]).unwrap();
    assert!(d2.removed.contains(&rej2),
            "swept Rejected2 ({rej2}) reported: {:?}", d2.removed);
    // and the row itself is gone from the delta's persons — the GUI
    // drops it by id instead of upserting a shell
    let persons = d2.persons.as_ref().unwrap();
    assert!(!persons.iter().any(|x| x.id == rej2), "swept shell not upserted");
    // the claimed face landed confirmed on Carol
    let faces = d2.faces.as_ref().unwrap();
    let f4 = faces.iter().find(|f| f.id == 4).unwrap();
    assert_eq!(f4.link_status, "confirmed");
    assert!(f4.name.starts_with("Carol-"), "name re-derived: {}", f4.name);
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// the legacy split (a reject retires the old single
/// `Rejected` bin) is part of the reject write: the deleted legacy id
/// rides `removed`, the `RejectedN` targets that received its faces ride
/// the delta's persons, and the moved faces ride the delta's faces.
#[test]
fn split_legacy_rides_delta_281() {
    let p = fixture_paths("split281");
    // the legacy state: a single `Rejected` person holding two faces
    let legacy: i64 = {
        let con = db::connect(&p).unwrap();
        con.execute(
            "INSERT INTO persons(name, state, created_at) VALUES ('Rejected', 'created', ?)",
            rusqlite::params![NOW],
        ).unwrap();
        con.last_insert_rowid()
    };
    seed_faces(&p.db, legacy, 100, &["", ""]);
    // a reject on an unrelated face retires the legacy bin first
    let d = db::set_link_status(&p, &[1], "rejected").unwrap();
    // the legacy person is deleted and reported
    assert_eq!(d.removed, vec![legacy], "the retired bin rides removed");
    let persons = d.persons.as_ref().unwrap();
    let targets: Vec<&db::Person> = persons
        .iter()
        .filter(|x| x.name.starts_with("Rejected") && x.name != "Rejected")
        .collect();
    assert!(!targets.is_empty(), "the RejectedN targets ride persons");
    // both legacy faces moved onto a RejectedN target and are in the delta
    let faces = d.faces.as_ref().unwrap();
    for fid in [100i64, 101] {
        let f = faces.iter().find(|f| f.id == fid)
            .unwrap_or_else(|| panic!("legacy face {fid} in the delta"));
        assert_eq!(f.person_id, Some(targets[0].id), "re-homed onto the target");
        assert_eq!(f.link_status, "rejected");
    }
    // and the row is really gone
    let s = db::snapshot(&p).unwrap();
    assert!(!s.persons.iter().any(|x| x.name == "Rejected"));
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// `rotate_images` is one set-based statement pair for the
/// whole batch (a per-image loop would be 3 statements × N): the
/// write-phase statement count is constant in the image count. Also
/// pins the in-tx delta face read: every face of every rotated
/// image is in the delta.
#[test]
fn rotate_images_write_phase_is_constant_281() {
    let count = |name: &str, ids: &[i64]| -> (usize, db::Delta) {
        let p = fixture_paths(name);
        {
            let mut con = db::connect(&p).unwrap();
            con.trace(Some(counting_trace));
        }
        let d = db::rotate_images(&p, ids, 90).unwrap();
        let seen = STMT_SEEN.load(Ordering::SeqCst);
        {
            let mut con = db::connect(&p).unwrap();
            con.trace(None);
        }
        std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
        (seen, d)
    };
    let (one, d1) = count("rot281a", &[1]);
    let (three, d3) = count("rot281b", &[1, 2, 3]);
    assert_eq!(one, three,
               "write phase is constant in the image count: {one} vs {three}");
    // the delta carries every face on every rotated image (read
    // inside the tx) plus the image rows
    let mut ids: Vec<i64> = d3.faces.as_ref().unwrap().iter().map(|f| f.id).collect();
    ids.sort();
    assert_eq!(ids, vec![1, 2, 3, 4, 5, 6], "all faces of the 3 images");
    assert_eq!(
        d3.images.as_ref().unwrap().iter().map(|i| i.id).collect::<Vec<_>>(),
        vec![1, 2, 3]
    );
    assert!(d3.persons.is_none(), "no person rows move on a rotation");
    let _ = d1;
}

/// the §9 multi-row moves are set-based: the write phase is
/// constant in the selection size (a per-person loop would be 2–3
/// statements: DELETE from-membership + INSERT to + seat drop).
#[test]
fn move_persons_write_phase_is_constant_283() {
    let count = |name: &str, ids: &[i64]| -> usize {
        let p = fixture_paths(name);
        {
            let mut con = db::connect(&p).unwrap();
            con.trace(Some(counting_trace));
        }
        let _ =
            db::move_persons_between_groups(&p, ids, "New", "Group1|Group2").unwrap();
        let seen = STMT_SEEN.load(Ordering::SeqCst);
        {
            let mut con = db::connect(&p).unwrap();
            con.trace(None);
        }
        std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
        seen
    };
    let one = count("mv283a", &[1]);
    let three = count("mv283b", &[1, 2, 3]);
    assert_eq!(one, three,
               "write phase constant in the selection size: {one} vs {three}");
}

// ----------------------------------------------------------------
// write-path N+1. The acceptance line: a reject batch over F faces
// must not run more than 2·F statements (a per-face MAX+UPDATE loop
// would run exactly 2 per face, before even counting the per-person
// existence checks).

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

static STMT_ARMED: AtomicBool = AtomicBool::new(false);
static STMT_SEEN: AtomicUsize = AtomicUsize::new(0);

/// `Connection::trace` callback — counts every statement executed while
/// armed. Only the fixture's own pooled connection carries the trace, so
/// parallel tests on other fixtures never fire it.
/// Counts the statements of the WRITE PHASE only — from `BEGIN` to
/// `COMMIT`. That is the window a per-face MAX+UPDATE loop lives in;
/// the per-person name refresh after commit is a fixed cost per
/// person, not a per-face one.
fn counting_trace(sql: &str) {
    if sql.starts_with("BEGIN") {
        STMT_ARMED.store(true, Ordering::SeqCst);
        STMT_SEEN.store(0, Ordering::SeqCst);
        return;
    }
    if !STMT_ARMED.load(Ordering::SeqCst) {
        return;
    }
    if sql.starts_with("COMMIT") || sql.starts_with("ROLLBACK") {
        STMT_ARMED.store(false, Ordering::SeqCst);
        return;
    }
    STMT_SEEN.fetch_add(1, Ordering::SeqCst);
}

/// Seed F extra faces on `person_id` (image 1) with the given
/// descriptions, ids starting at `first_id` — through a SEPARATE
/// connection so the counting window below only sees the batch itself.
fn seed_faces(db_path: &std::path::Path, person_id: i64, first_id: i64, descs: &[&str]) {
    let con = Connection::open(db_path).unwrap();
    // the shared identity embedding [1.0, 0, 0, 0] — every seeded
    // face decodes to the same unit-length vector (matching face 1's
    // identity vector in the base fixture), so a reject batch over them
    // joins ONE RejectedN cluster bin (§4.35), keeping the per-(bin,
    // description) seq-group assertions face-count-independent
    let blob: Vec<u8> = [1.0f32, 0.0, 0.0, 0.0]
        .iter()
        .flat_map(|v| v.to_le_bytes())
        .collect();
    for (i, desc) in descs.iter().enumerate() {
        con.execute(
            "INSERT INTO faces(id, image_id, x, y, w, h, person_id, link_status, state, origin,
                               description, name, seq, confidence, detected_in_import_id,
                               created_at, description_key)
             VALUES (?, 1, ?, 0, 10, 10, ?, 'provisional', 'detected', 'insightface',
                     ?, ?, ?, 0.9, 1, '2026-10-15T00:00:00', ?)",
            rusqlite::params![
                first_id + i as i64,
                500 + i,                      // x unique per image
                person_id,
                *desc,
                format!("seed-{first_id}-{i}"),
                i as i64 + 1,
                desc,
            ],
        ).unwrap();
        con.execute(
            "INSERT INTO face_embeddings(face_id, model, dim, vector, created_at)
             VALUES (?, 'insightface:buffalo_l', 4, ?, '2026-10-15T00:00:00')",
            rusqlite::params![first_id + i as i64, blob.clone()],
        ).unwrap();
    }
}

/// Run a reject batch over `descs` faces (all on person 1, renamed to a
/// known name — #480 offers reject only on known-person faces) in a fresh
/// fixture and return the write-phase statement count (BEGIN..COMMIT).
fn reject_count_fixture(name: &str, first_id: i64, descs: &[&str]) -> usize {
    let p = fixture_paths(name);
    {
        // #480: give the fixture's Unknown1 a real name so the batch runs
        let con = Connection::open(&p.db).unwrap();
        con.execute("UPDATE persons SET name = 'Known1' WHERE id = 1", []).unwrap();
    }
    seed_faces(&p.db, 1, first_id, descs);
    let fids: Vec<i64> = (first_id..first_id + descs.len() as i64).collect();
    // arm the trace on the pooled connection, release the guard, then run
    // the batch (which re-checks the pool — no deadlock). The counter
    // itself opens at BEGIN and closes at COMMIT (see counting_trace).
    {
        let mut con = db::connect(&p).unwrap();
        con.trace(Some(counting_trace));
    }
    let _ = db::set_link_status(&p, &fids, "rejected").unwrap();
    let seen = STMT_SEEN.load(Ordering::SeqCst);
    {
        let mut con = db::connect(&p).unwrap();
        con.trace(None);
    }
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
    seen
}

/// a reject batch must not scale with its FACE count (statement-level
/// instrument): the same two description groups with 5 and with 15
/// faces may add at most one write-phase statement (a per-face
/// MAX+UPDATE loop adds exactly 2 per face — 20 here).
#[test]
fn reject_batch_no_per_face_scaling_220() {
    let small = reject_count_fixture("stmtsmall220", 101, &["", "", "", "glasses", "glasses"]);
    let large = reject_count_fixture(
        "stmtlarge220",
        101,
        &["", "", "", "", "", "", "", "", "", "", "glasses", "glasses", "glasses", "glasses", "glasses"],
    );
    let growth = large.saturating_sub(small);
    assert!(
        growth <= 1,
        "#220/B-M2: growing a two-group reject batch from 5 to 15 faces added \
         {growth} write-phase statements — the old per-face MAX+UPDATE loop \
         adds exactly 2 per face (20 here); the batch must not scale with \
         face count (docs/legacy/performance-review.md §3.2)",
    );
}

/// set-based seq assignment keeps the gap-proof semantics
/// across MULTIPLE description groups in one batch, per cluster bin:
/// each (RejectedN, key) group numbers from its own pre-batch MAX,
/// positions in id order, names per §4.7 — and groups/bins not in the
/// batch are untouched.
#[test]
fn reject_multigroup_seq_monotonic_220() {
    let p = fixture_paths("seqmono220");
    // #480: reject is offered only on a KNOWN, named person — give the
    // three clusters real names first (rename-in-place keeps the ids),
    // so the rejects below have known origins
    db::assign_person(&p, &[1, 2, 6], "Alice", "", &[]).unwrap(); // Unknown1 → Alice
    db::assign_person(&p, &[4, 5], "Bob", "", &[]).unwrap(); // Unknown3 → Bob
    db::assign_person(&p, &[3], "Carol", "", &[]).unwrap(); // Unknown2 → Carol
    // pre-state: faces 1 (Alice) and 4 (Bob) already rejected —
    // dissimilar embeddings (cos 0) ⇒ TWO separate cluster bins
    db::set_link_status(&p, &[1, 4], "rejected").unwrap();
    let rej1: i64 = {
        let con = db::connect(&p).unwrap();
        con.query_row("SELECT id FROM persons WHERE name = 'Rejected1'", [], |r| r.get(0)).unwrap()
    };
    let rej2: i64 = {
        let con = db::connect(&p).unwrap();
        con.query_row("SELECT id FROM persons WHERE name = 'Rejected2'", [], |r| r.get(0)).unwrap()
    };
    // Rejected1 already has an 'a'-group face (seq 1); Carol (person 2) has
    // three 'b' faces and one 'a' face whose embeddings match face 1 —
    // reject the four in ONE batch (they all join Rejected1)
    let con = Connection::open(&p.db).unwrap();
    con.execute(
        "INSERT INTO faces(id, image_id, x, y, w, h, person_id, link_status, state, origin,
                           description, name, seq, confidence, detected_in_import_id,
                           created_at, description_key)
         VALUES (201, 2, 500, 0, 10, 10, ?, 'rejected', 'detected', 'insightface',
                 'a', 'Rejected1-a-1', 1, 0.9, 1, '2026-10-15T00:00:00', 'a')",
        rusqlite::params![rej1],
    ).unwrap();
    seed_faces(&p.db, 2, 202, &["a", "b", "b", "b"]);
    db::set_link_status(&p, &[202, 203, 204, 205], "rejected").unwrap();
    // verify per group: seqs contiguous from the pre-batch MAX, id order,
    // §4.7 names, and the untouched '' group keeps its lone face
    let con = Connection::open(&p.db).unwrap();
    let mut st = con.prepare(
        "SELECT id, description_key, seq, name FROM faces
          WHERE person_id = ? ORDER BY description_key, id").unwrap();
    let rows: Vec<(i64, String, i64, String)> = st
        .query_map(rusqlite::params![rej1], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    let by_group = |key: &str| -> Vec<(i64, i64, String)> {
        rows.iter()
            .filter(|(_, k, _, _)| k == key)
            .map(|(id, _, seq, name)| (*id, *seq, name.clone()))
            .collect()
    };
    let empty = by_group("");
    assert_eq!(empty, vec![(1, 1, "Rejected1-1".into())],
               "group not in the batch is untouched: {empty:?}");
    let a = by_group("a");
    assert_eq!(a, vec![(201, 1, "Rejected1-a-1".into()), (202, 2, "Rejected1-a-2".into())],
               "'a' continues from the pre-batch MAX: {a:?}");
    let b = by_group("b");
    assert_eq!(b, vec![(203, 1, "Rejected1-b-1".into()), (204, 2, "Rejected1-b-2".into()),
                       (205, 3, "Rejected1-b-3".into())],
               "'b' numbers 1..n in id order: {b:?}");
    // the other bin is untouched by the batch
    let mut st2 = con.prepare(
        "SELECT id, description_key, seq, name FROM faces
          WHERE person_id = ? ORDER BY id").unwrap();
    let rows2: Vec<(i64, String, i64, String)> = st2
        .query_map(rusqlite::params![rej2], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert_eq!(rows2, vec![(4, String::new(), 1, "Rejected2-1".into())],
               "the other bin is untouched: {rows2:?}");
    let names: std::collections::HashSet<&str> =
        rows.iter().map(|(_, _, _, n)| n.as_str()).collect();
    assert_eq!(names.len(), rows.len(), "no duplicate names after the batch");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

// ---------------------------------------------------------------- rematch (§4.62)

#[test]
fn rematch_moves_eligible_faces_and_splits_a_cluster() {
    let p = fixture_paths("rematch");
    {
        let con = Connection::open(&p.db).unwrap();
        // confirmed corpus: Alice ~ [1,0,0,0], Bob ~ [0,1,0,0]
        add_named_person(&con, 10, "Alice", "Accepted");
        // the corpus face carries 'beard': the winning group's description
        // is inherited by every face rematched onto it (#441)
        add_face(&con, 100, 3, 10, 100, 1, Some("beard"), "confirmed", "detected",
                 [1.0, 0.0, 0.0, 0.0]);
        add_named_person(&con, 11, "Bob", "Accepted");
        add_face(&con, 101, 3, 11, 140, 1, None, "confirmed", "detected",
                 [0.0, 1.0, 0.0, 0.0]);
        // an extra Unknown3 face that matches nobody; stays put
        add_face(&con, 7, 3, 3, 40, 3, None, "provisional", "detected",
                 [0.0, 0.0, 0.0, 1.0]);
    }
    // appearances on the sources: 1+2 share "beard", 6 carries "hat"
    db::set_face_description(&p, 1, "beard").unwrap();
    db::set_face_description(&p, 2, "beard").unwrap();
    db::set_face_description(&p, 6, "hat").unwrap();

    // face 100 is confirmed (ineligible); faces 1,2,3,6,7 are eligible
    let r = db::rematch_faces(&p, &[1, 2, 3, 6, 7, 100]).unwrap();
    assert_eq!(r.considered, 5, "only provisional UnknownN faces count");
    assert_eq!(r.matched, 4, "face 7 matches nobody");
    assert_eq!(
        r.by_person.iter().map(|t| (t.name.as_str(), t.count)).collect::<Vec<_>>(),
        vec![("Alice", 3), ("Bob", 1)],
        "per-target counts, highest first"
    );

    let s = db::snapshot(&p).unwrap();
    let f = |id: i64| s.faces.iter().find(|x| x.id == id).unwrap();
    let alice = s.persons.iter().find(|x| x.name == "Alice").unwrap();
    let bob = s.persons.iter().find(|x| x.name == "Bob").unwrap();
    // moved faces keep their provisional proposal status and take the
    // winning group's description (#441)
    for (id, pid) in [(1, alice.id), (2, alice.id), (6, alice.id), (3, bob.id)] {
        assert_eq!(f(id).person_id, Some(pid), "face {id}");
        assert_eq!(f(id).link_status, "provisional", "face {id} stays a proposal");
    }
    assert_eq!(f(1).description.as_deref(), Some("beard"));
    assert_eq!(f(1).seq, 2, "the corpus face keeps seq 1, the first mover takes 2");
    assert_eq!(f(2).seq, 3);
    assert_eq!(f(1).name, "Alice-beard-2");
    assert_eq!(f(2).name, "Alice-beard-3");
    // #441: face 6 carried 'hat' but the winning group is Alice-beard —
    // the moved face takes the winning description, hat is overwritten
    assert_eq!(f(6).description.as_deref(), Some("beard"),
        "the winning group's description wins over the face's own (#441)");
    assert_eq!(f(6).seq, 4);
    assert_eq!(f(6).name, "Alice-beard-4");
    assert_eq!(f(3).name, "Bob-2", "the target's existing empty-appearance face keeps seq 1");
    // #442: the confirmed corpus face is ineligible — its description is
    // never overwritten by a rematch
    assert_eq!(f(100).description.as_deref(), Some("beard"),
        "a confirmed corpus face keeps its description");
    assert_eq!(f(100).link_status, "confirmed");
    // unmatched face stays with its Unknown cluster
    assert_eq!(f(7).person_id, Some(3));
    assert_eq!(f(7).link_status, "provisional");
    // emptied clusters are swept; Unknown3 (face 7) survives
    assert!(s.persons.iter().all(|x| x.name != "Unknown1" && x.name != "Unknown2"));
    assert!(s.persons.iter().any(|x| x.name == "Unknown3"));
    assert!(r.delta.removed.contains(&1) && r.delta.removed.contains(&2));
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

#[test]
fn rematch_skips_ineligible_and_unusable_faces() {
    let p = fixture_paths("rematch-noop");
    // a confirmed face is not eligible; considered = 0, not an error
    db::set_link_status(&p, &[4, 5], "confirmed").unwrap();
    let r = db::rematch_faces(&p, &[4, 5]).unwrap();
    assert_eq!((r.considered, r.matched), (0, 0));
    assert!(r.by_person.is_empty());
    assert!(r.delta.removed.is_empty());

    // a provisional UnknownN face with no embedding is considered, not matched
    {
        let con = Connection::open(&p.db).unwrap();
        con.execute("DELETE FROM face_embeddings WHERE face_id = 3", []).unwrap();
    }
    let r = db::rematch_faces(&p, &[3]).unwrap();
    assert_eq!((r.considered, r.matched), (1, 0));
    let s = db::snapshot(&p).unwrap();
    let f3 = s.faces.iter().find(|f| f.id == 3).unwrap();
    assert_eq!(f3.person_id, Some(2), "unmatched face stays put");
    assert_eq!(f3.link_status, "provisional");

    assert!(db::rematch_faces(&p, &[]).is_err(), "empty scope is a caller error");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

// #446: EVERY provisional face is re-matchable, not only the UnknownN ones —
// the reference corpus may have grown since the roll was imported, so a face
// already sitting on a named person is exactly the case worth re-judging.

#[test]
fn rematch_covers_a_provisional_face_on_a_named_person() {
    let p = fixture_paths("rematch-named");
    {
        let con = Connection::open(&p.db).unwrap();
        // the confirmed corpus: Alice ~ [1,0,0,0], Bob ~ [0,1,0,0]
        add_named_person(&con, 10, "Alice", "Accepted");
        add_face(&con, 100, 3, 10, 100, 1, None, "confirmed", "detected",
                 [1.0, 0.0, 0.0, 0.0]);
        add_named_person(&con, 11, "Bob", "Accepted");
        add_face(&con, 101, 3, 11, 140, 1, None, "confirmed", "detected",
                 [0.0, 1.0, 0.0, 0.0]);
        // Carol holds a PROVISIONAL face that scores against Bob — #446: a
        // named owner is eligible, the corpus may have grown since import
        add_named_person(&con, 12, "Carol", "New");
        add_face(&con, 102, 3, 12, 102, 1, None, "provisional", "detected",
                 [0.0, 1.0, 0.0, 0.0]);
    }
    let r = db::rematch_faces(&p, &[102]).unwrap();
    assert_eq!(r.considered, 1, "a provisional face on a NAMED person is eligible (#446)");
    assert_eq!(r.matched, 1);
    assert_eq!(
        r.by_person.iter().map(|t| (t.name.as_str(), t.count)).collect::<Vec<_>>(),
        vec![("Bob", 1)]
    );

    let s = db::snapshot(&p).unwrap();
    let f = s.faces.iter().find(|x| x.id == 102).unwrap();
    let bob = s.persons.iter().find(|x| x.name == "Bob").unwrap();
    assert_eq!(f.person_id, Some(bob.id), "the face moved onto its best match");
    assert_eq!(f.link_status, "provisional", "still a proposal, not a verdict");
    // #446: a named person emptied of its provisional faces is NEVER swept —
    // the sweep only reclaims UnknownN/RejectedN shells (§4.27)
    assert!(
        s.persons.iter().any(|x| x.name == "Carol"),
        "Carol survives the sweep — the sweep is UnknownN/RejectedN only"
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

#[test]
fn rematch_noop_when_the_face_is_already_on_the_winning_group() {
    let p = fixture_paths("rematch-noop-group");
    {
        let con = Connection::open(&p.db).unwrap();
        add_named_person(&con, 10, "Alice", "Accepted");
        // the confirmed corpus face: Alice ~ [1,0,0,0], group "beard"
        add_face(&con, 100, 3, 10, 100, 1, Some("beard"), "confirmed", "detected",
                 [1.0, 0.0, 0.0, 0.0]);
        // a PROVISIONAL face already on Alice in the SAME group — its best
        // match is its own person and group, so it is already where it belongs
        add_face(&con, 102, 3, 10, 102, 1, Some("beard"), "provisional", "detected",
                 [1.0, 0.0, 0.0, 0.0]);
    }
    let r = db::rematch_faces(&p, &[102]).unwrap();
    assert_eq!(r.considered, 1, "considered — it is eligible");
    assert_eq!(r.matched, 0, "already on the winning person AND group: a no-op (#446)");
    assert!(r.by_person.is_empty(), "nothing moved, so no target is reported");

    let s = db::snapshot(&p).unwrap();
    let f = s.faces.iter().find(|x| x.id == 102).unwrap();
    assert_eq!(f.seq, 1, "no seq churn on a face nothing moves");
    assert_eq!(f.description.as_deref(), Some("beard"));
    assert_eq!(f.link_status, "provisional");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

#[test]
fn rematch_moves_a_named_person_face_to_a_different_group_of_the_same_person() {
    let p = fixture_paths("rematch-same-person-group");
    {
        let con = Connection::open(&p.db).unwrap();
        add_named_person(&con, 10, "Alice", "Accepted");
        add_face(&con, 100, 3, 10, 100, 1, Some("beard"), "confirmed", "detected",
                 [1.0, 0.0, 0.0, 0.0]);
        // provisional on Alice but in the "hat" group — the winning group is
        // Alice-beard, a DIFFERENT group of the SAME person: a real move
        add_face(&con, 102, 3, 10, 102, 1, Some("hat"), "provisional", "detected",
                 [1.0, 0.0, 0.0, 0.0]);
    }
    let r = db::rematch_faces(&p, &[102]).unwrap();
    assert_eq!((r.considered, r.matched), (1, 1), "a different group is a real move");

    let s = db::snapshot(&p).unwrap();
    let f = s.faces.iter().find(|x| x.id == 102).unwrap();
    assert_eq!(f.description.as_deref(), Some("beard"), "the winning group's description wins");
    assert_eq!(f.seq, 2, "the corpus face keeps seq 1, the mover takes 2");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

// #443: an empty primary_path is served unchanged — never joined to the
// project root (which the Rolls hierarchy would treat as a directory
// image path).
#[test]
fn snapshot_keeps_an_empty_primary_path_443() {
    let p = fixture_paths("empty443-snapshot");
    {
        let con = Connection::open(&p.db).unwrap();
        con.execute("UPDATE images SET primary_path = '' WHERE id = 1", []).unwrap();
    }
    let s = db::snapshot(&p).unwrap();
    let img = s.images.iter().find(|i| i.id == 1).unwrap();
    assert_eq!(img.primary_path, "", "empty primary_path stays empty");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

// #439: snapshot resolves a relative primary_path against the project
// root, so the Rolls hierarchy gets absolute paths even when the DB was
// written from a relative FACES_DB cwd (the sample/ demo DB).
#[test]
fn snapshot_resolves_relative_primary_path_439() {
    let p = fixture_paths("rel439-snapshot");
    let s = db::snapshot(&p).unwrap();
    let img = s.images.iter().find(|i| i.id == 1).unwrap();
    assert_eq!(
        img.primary_path,
        p.root.join("a.jpg").to_string_lossy().into_owned(),
        "relative primary_path resolved against the project root"
    );
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

// ---------------------------------------------------------------- #449 Remove

// #449 (gui-design §4.63) — Remove is the hard delete: the image rows go
// "as if never imported", their faces ride the ON DELETE CASCADE, the
// emptied UnknownN shells are swept, and the imports run log is untouched.

#[test]
fn remove_images_cascades_and_sweeps_449() {
    let p = fixture_paths("remove449-cascade");
    // fixture: image 1 holds faces 1,2,6 (Unknown1); image 2 holds face 3
    // (Unknown2); image 3 holds faces 4,5 (Unknown3) — all provisional.
    let d = db::remove_images(&p, &[1]).unwrap();
    assert_eq!(d.removed_images, vec![1], "the deleted image rides removedImages");
    let mut faces = d.removed_faces.clone();
    faces.sort();
    assert_eq!(faces, vec![1, 2, 6], "every visible face of the image rides removedFaces");
    assert!(d.removed.contains(&1), "the emptied Unknown1 shell rides removed (sweep)");
    let s = db::snapshot(&p).unwrap();
    assert_eq!(s.images.len(), 2, "only the targeted image is gone");
    assert!(s.images.iter().all(|i| i.id != 1));
    assert_eq!(s.faces.len(), 3, "the cascade took every face of the image");
    assert_eq!(s.persons.len(), 2, "Unknown1 was swept");
    assert_eq!(s.imports.len(), 1, "the imports run log is untouched");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

#[test]
fn remove_images_named_person_rederives_449() {
    let p = fixture_paths("remove449-named");
    {
        let con = Connection::open(&p.db).unwrap();
        add_named_person(&con, 4, "Carol", "Accepted");
        // two confirmed faces on two different images — one rides the
        // removed image, one survives
        add_face(&con, 7, 2, 4, 40, 1, None, "confirmed", "detected", [0.0, 0.0, 0.0, 1.0]);
        add_face(&con, 8, 3, 4, 40, 2, None, "confirmed", "detected", [0.0, 0.0, 0.0, 1.0]);
    }
    // remove image 3 — Carol loses face 8, keeps face 7 on image 2;
    // Unknown3 (faces 4,5) empties and is swept
    let d = db::remove_images(&p, &[3]).unwrap();
    let mut faces = d.removed_faces.clone();
    faces.sort();
    assert_eq!(faces, vec![4, 5, 8], "every visible face of the image rides removedFaces");
    let s = db::snapshot(&p).unwrap();
    let carol = s.persons.iter().find(|x| x.name == "Carol").unwrap();
    assert_eq!(carol.counts.confirmed, 1, "the surviving confirmed face is counted");
    assert_eq!(carol.primary_face_id, Some(7), "the primary re-derives onto the survivor");
    assert_eq!(carol.groups, vec!["Accepted".to_string()], "the seat is untouched");
    assert!(s.persons.iter().all(|x| x.name != "Unknown3"), "the emptied shell is swept");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

#[test]
fn remove_images_faceless_named_person_keeps_seat_449() {
    let p = fixture_paths("remove449-faceless");
    {
        let con = Connection::open(&p.db).unwrap();
        add_named_person(&con, 4, "Carol", "Accepted");
        add_face(&con, 7, 1, 4, 60, 1, None, "confirmed", "detected", [1.0, 0.0, 0.0, 0.0]);
    }
    // remove image 1 — Carol's only face (and Unknown1's faces 1,2,6) go.
    // The sweep is the ONLY reclamation path: Carol stays, faceless.
    let d = db::remove_images(&p, &[1]).unwrap();
    assert!(d.removed.contains(&1), "Unknown1's shell is swept");
    let s = db::snapshot(&p).unwrap();
    assert!(s.persons.iter().all(|x| x.name != "Unknown1"), "the shell is swept");
    let carol = s.persons.iter().find(|x| x.name == "Carol").unwrap();
    assert_eq!(carol.counts.total, 0, "a named person left faceless keeps its seat");
    assert_eq!(carol.groups, vec!["Accepted".to_string()], "the seat row is untouched");
    assert_eq!(carol.primary_face_id, None, "the primary is cleared (SET NULL)");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

#[test]
fn remove_images_seat_flips_and_guards_449() {
    let p = fixture_paths("remove449-guards");
    assert!(db::remove_images(&p, &[]).is_err(), "an empty selection is an error");
    let e = db::remove_images(&p, &[999]).unwrap_err();
    assert!(e.to_string().contains("none of the selected images"), "{}", e);
    {
        let con = Connection::open(&p.db).unwrap();
        // Unknown2 gains a provisional AND a discarded face on image 2:
        // the discard rides the cascade but is NOT a visible removal;
        // losing the provisional face flips the New seat to Accepted.
        add_face(&con, 7, 2, 2, 40, 1, None, "provisional", "discarded", [0.0, 1.0, 0.0, 0.0]);
    }
    let d = db::remove_images(&p, &[2]).unwrap();
    assert_eq!(d.removed_faces, vec![3], "the discarded face rides the cascade, unseen");
    let s = db::snapshot(&p).unwrap();
    assert!(s.faces.iter().all(|f| f.id != 3 && f.id != 7), "both faces left the database");
    // Unknown2 is faceless afterwards — the sweep takes the shell
    assert!(s.persons.iter().all(|x| x.name != "Unknown2"), "the emptied shell is swept");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

#[test]
fn remove_images_seat_flips_when_faces_remain_449() {
    let p = fixture_paths("remove449-flip");
    {
        let con = Connection::open(&p.db).unwrap();
        // Unknown1 keeps a confirmed face on image 2 and loses ALL its
        // provisional faces (1,2,6) with image 1 — the New seat must flip
        // to Accepted (§4.35 re-derivation, reseat).
        add_face(&con, 7, 2, 1, 40, 1, None, "confirmed", "detected", [1.0, 0.0, 0.0, 0.0]);
    }
    let d = db::remove_images(&p, &[1]).unwrap();
    assert_eq!(d.removed_images, vec![1]);
    let s = db::snapshot(&p).unwrap();
    let u1 = s.persons.iter().find(|x| x.name == "Unknown1").unwrap();
    assert_eq!(u1.counts.provisional, 0, "image 1 took every provisional face");
    assert_eq!(u1.counts.confirmed, 1, "the confirmed face survived");
    assert!(u1.groups.contains(&"Accepted".to_string()), "no provisional faces left ⇒ the New seat re-derives to Accepted: {:?}", u1.groups);
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// gui-design 32.13 / #490 — a `RejectedN` bin is removable like any
/// other person (the same soft-delete), and reject clustering never
/// homes a face onto a deleted bin.
#[test]
fn remove_reject_bin_soft_deletes_and_is_not_reused_490() {
    let p = fixture_paths("removebin490");
    // reject is only offered on a known, named person (#480)
    db::set_person_name(&p, 1, "Clara").unwrap();
    db::set_link_status(&p, &[1], "rejected").unwrap();
    let s = db::snapshot(&p).unwrap();
    let bin_id = s.persons.iter().find(|x| x.name == "Rejected1").expect("cluster person").id;

    db::remove_persons(&p, &[bin_id]).expect("a bin is removable since 32.13");
    let s = db::snapshot(&p).unwrap();
    let deleted = s.persons.iter().find(|x| x.id == bin_id).expect("deleted persons stay listed");
    assert_eq!(deleted.state, "deleted", "the bin is soft-deleted");
    assert!(!s.faces.iter().any(|x| x.id == 1), "its face stays linked but hidden");

    // a later reject starts a FRESH bin — never homes onto the deleted one
    db::set_link_status(&p, &[2], "rejected").unwrap();
    let s = db::snapshot(&p).unwrap();
    let owner_id = s.faces.iter().find(|f| f.id == 2).expect("face 2 stays visible")
        .person_id.expect("a bin owner");
    let owner = s.persons.iter().find(|x| x.id == owner_id).expect("owner listed");
    assert!(owner.name.starts_with("Rejected"), "a fresh bin, not Clara");
    assert_eq!(owner.state, "created", "the fresh bin is active");
    assert_ne!(owner_id, bin_id, "clustering skips the soft-deleted bin");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #562 — the §4.27 sweep spares soft-deleted shells: a deliberate
/// Remove is a soft-delete, not an emptying. A deleted `RejectedN`
/// with only discarded faces and a deleted `UnknownN` with no faces
/// survive a sweep writer, while an *active* discarded-only bin is
/// still reclaimed.
#[test]
fn sweep_spares_soft_deleted_shells_562() {
    let p = fixture_paths("sweep562-deleted");
    {
        let con = Connection::open(&p.db).unwrap();
        for (id, name, state) in [
            (77, "Rejected77", "deleted"),
            (78, "Unknown77", "deleted"),
            (79, "Rejected78", "created"),
        ] {
            con.execute(
                "INSERT INTO persons(id, name, state, created_at) VALUES (?, ?, ?, ?)",
                params![id, name, state, NOW],
            ).unwrap();
            con.execute(
                "INSERT INTO person_groups(person_id, path) VALUES (?, 'Rejected')",
                params![id],
            ).unwrap();
        }
        add_face(&con, 90, 1, 77, 200, 1, None, "rejected", "discarded", [0.0, 1.0, 0.0, 0.0]);
        add_face(&con, 91, 1, 79, 240, 1, None, "rejected", "discarded", [0.0, 1.0, 0.0, 0.0]);
    }
    let d = db::set_link_status(&p, &[1], "confirmed").unwrap();
    assert!(d.removed.contains(&79), "active discarded-only bin sweeps: {:?}", d.removed);
    assert!(!d.removed.contains(&77) && !d.removed.contains(&78),
            "soft-deleted shells are spared: {:?}", d.removed);
    let s = db::snapshot(&p).unwrap();
    for id in [77, 78] {
        let row = s.persons.iter().find(|x| x.id == id).expect("deleted shell survives");
        assert_eq!(row.state, "deleted");
    }
    assert!(!s.persons.iter().any(|x| x.id == 79), "the active bin is gone");
    let con = Connection::open(&p.db).unwrap();
    let owner: i64 = con.query_row("SELECT person_id FROM faces WHERE id = 90", [], |r| r.get(0)).unwrap();
    assert_eq!(owner, 77, "the deleted bin keeps its discarded face's owner pointer");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #562 — rematch emptying a `RejectedN` bin sweeps it (§4.62/§4.27):
/// a rejected face that rematches onto a confirmed named corpus
/// un-rejects and moves, and the emptied bin rides the delta's
/// `removed`.
#[test]
fn rematch_emptying_a_rejected_bin_sweeps_it_562() {
    let p = fixture_paths("rematch-bin562");
    {
        let con = Connection::open(&p.db).unwrap();
        add_named_person(&con, 10, "Alice", "Accepted");
        add_face(&con, 100, 3, 10, 100, 1, None, "confirmed", "detected", [1.0, 0.0, 0.0, 0.0]);
        con.execute(
            "INSERT INTO persons(id, name, state, created_at) VALUES (99, 'Rejected1', 'created', ?)",
            params![NOW],
        ).unwrap();
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (99, 'Rejected')", []).unwrap();
        add_face(&con, 90, 3, 99, 200, 1, None, "rejected", "detected", [1.0, 0.0, 0.0, 0.0]);
    }
    let r = db::rematch_faces(&p, &[90]).unwrap();
    assert_eq!((r.considered, r.matched), (1, 1));
    assert!(r.delta.removed.contains(&99), "emptied bin rides removed: {:?}", r.delta.removed);
    let s = db::snapshot(&p).unwrap();
    assert!(!s.persons.iter().any(|x| x.id == 99), "the emptied bin is swept");
    let f = s.faces.iter().find(|x| x.id == 90).unwrap();
    assert_eq!(f.person_id, Some(10), "the face rematched onto Alice");
    assert_eq!(f.link_status, "provisional", "a rematch is a proposal, not a verdict");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #562 — reverting a bin's last face away sweeps the `RejectedN`
/// (§4.59/§4.27), like an `UnknownN` shell.
#[test]
fn revert_emptying_a_rejected_bin_sweeps_it_562() {
    let p = fixture_paths("revert-bin562");
    {
        let con = Connection::open(&p.db).unwrap();
        con.execute(
            "INSERT INTO persons(id, name, state, created_at) VALUES (99, 'Rejected1', 'created', ?)",
            params![NOW],
        ).unwrap();
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (99, 'Rejected')", []).unwrap();
        add_face(&con, 90, 3, 99, 200, 1, None, "rejected", "detected", [1.0, 0.0, 0.0, 0.0]);
        con.execute("UPDATE faces SET provisional_person_id = 1 WHERE id = 90", []).unwrap();
    }
    let r = db::revert_faces(&p, &[90]).unwrap();
    assert_eq!(r.restored, 1);
    assert!(r.delta.removed.contains(&99), "emptied bin rides removed: {:?}", r.delta.removed);
    let s = db::snapshot(&p).unwrap();
    assert!(!s.persons.iter().any(|x| x.id == 99), "the emptied bin is swept");
    let f = s.faces.iter().find(|x| x.id == 90).unwrap();
    assert_eq!((f.person_id, f.link_status.as_str()), (Some(1), "provisional"));
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #562 — `remove_images` emptying a `RejectedN` bin sweeps it
/// (§4.63/§4.27), like an `UnknownN` shell.
#[test]
fn remove_images_emptying_a_rejected_bin_sweeps_it_562() {
    let p = fixture_paths("remove-bin562");
    {
        let con = Connection::open(&p.db).unwrap();
        con.execute(
            "INSERT INTO persons(id, name, state, created_at) VALUES (99, 'Rejected1', 'created', ?)",
            params![NOW],
        ).unwrap();
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (99, 'Rejected')", []).unwrap();
        add_face(&con, 90, 2, 99, 200, 1, None, "rejected", "detected", [1.0, 0.0, 0.0, 0.0]);
    }
    let d = db::remove_images(&p, &[2]).unwrap();
    assert!(d.removed.contains(&99), "emptied bin rides removed: {:?}", d.removed);
    assert!(d.removed_faces.contains(&90) && d.removed_faces.contains(&3));
    let s = db::snapshot(&p).unwrap();
    assert!(!s.persons.iter().any(|x| x.id == 99), "the emptied bin is swept");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #562 — a faceless `RejectedN` named as a merge `shell_id` is
/// deleted by the sweep (the inline shell deletion excludes the
/// family, so only §4.27 can reclaim it).
#[test]
fn faceless_rejected_bin_in_shell_ids_is_swept_562() {
    let p = fixture_paths("shellids-bin562");
    {
        let con = Connection::open(&p.db).unwrap();
        con.execute(
            "INSERT INTO persons(id, name, state, created_at) VALUES (55, 'Rejected55', 'created', ?)",
            params![NOW],
        ).unwrap();
        con.execute("INSERT INTO person_groups(person_id, path) VALUES (55, 'Rejected')", []).unwrap();
    }
    let d = db::assign_person(&p, &[3], "Bob", "", &[55]).unwrap();
    assert!(d.removed.contains(&55), "faceless bin rides removed: {:?}", d.removed);
    let s = db::snapshot(&p).unwrap();
    assert!(!s.persons.iter().any(|x| x.id == 55), "the faceless bin is swept");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #563 — a soft-deleted person's counts retain its linked faces,
/// and Restore Person undeletes it with faces, groups and refcrops
/// intact (the delta carries the person and the restored faces).
#[test]
fn restore_persons_undeletes_with_counts_and_faces_563() {
    let p = fixture_paths("restore563");
    db::set_link_status(&p, &[1], "confirmed").unwrap();
    db::add_refcrop(&p, 1, 1).unwrap();
    let d = db::remove_persons(&p, &[1]).unwrap();
    let row = d.persons.as_ref().unwrap().iter().find(|x| x.id == 1).unwrap();
    assert_eq!(row.state, "deleted");
    assert_eq!(row.counts.total, 3, "the remove delta retains the linked count");
    let s = db::snapshot(&p).unwrap();
    let deleted = s.persons.iter().find(|x| x.id == 1).unwrap();
    assert_eq!((deleted.state.as_str(), deleted.counts.total), ("deleted", 3));
    assert!(!s.faces.iter().any(|f| f.person_id == Some(1)), "faces stay hidden");
    let d = db::restore_persons(&p, &[1]).unwrap();
    let row = d.persons.as_ref().unwrap().iter().find(|x| x.id == 1).unwrap();
    assert_eq!(row.state, "created");
    assert_eq!(row.counts.total, 3);
    let face_ids: Vec<i64> = d.faces.as_ref().unwrap().iter().map(|f| f.id).collect();
    assert!(face_ids.contains(&1) && face_ids.contains(&2) && face_ids.contains(&6),
            "restored faces ride the delta: {face_ids:?}");
    let s = db::snapshot(&p).unwrap();
    let back = s.persons.iter().find(|x| x.id == 1).unwrap();
    assert_eq!(back.state, "created");
    assert_eq!(back.groups, vec!["New".to_string()], "the seat group is unchanged");
    for (fid, status) in [(1, "confirmed"), (2, "provisional"), (6, "provisional")] {
        let f = s.faces.iter().find(|x| x.id == fid).expect("restored face visible");
        assert_eq!((f.person_id, f.link_status.as_str()), (Some(1), status));
    }
    let con = Connection::open(&p.db).unwrap();
    let (groups, refcrops): (i64, i64) = con.query_row(
        "SELECT (SELECT COUNT(*) FROM person_groups WHERE person_id = 1), (SELECT COUNT(*) FROM person_refcrops WHERE person_id = 1)",
        [],
        |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    assert_eq!((groups, refcrops), (1, 1), "groups and refcrops survive the round trip");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}

/// #563 — restore_persons refuses a live-only selection and restores
/// only the deleted part of a mixed one.
#[test]
fn restore_persons_refuses_live_and_mixed_restores_deleted_only_563() {
    let p = fixture_paths("restore563-mixed");
    assert!(db::restore_persons(&p, &[1]).is_err(), "a live person cannot be undeleted");
    db::remove_persons(&p, &[2]).unwrap();
    db::restore_persons(&p, &[1, 2]).unwrap();
    let s = db::snapshot(&p).unwrap();
    assert_eq!(s.persons.iter().find(|x| x.id == 2).unwrap().state, "created");
    assert!(s.faces.iter().any(|f| f.id == 3), "the restored face is visible again");
    std::fs::remove_dir_all(p.db.parent().unwrap()).ok();
}
