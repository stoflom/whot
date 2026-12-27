// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

//! #534 — the named-person merge delta: a named source person with
//! 2 provisional + 1 confirmed faces merged into another named
//! person (the Sandrivier report) must ride `removed=[source]`, only
//! the target's recomputed person row, and all faces moved and
//! confirmed — the frontend drops the source row from this alone.

use rusqlite::{params, Connection};
use std::path::PathBuf;
use whotapp_lib::db::{self, Paths};

const SCHEMA: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../database/schema.sql");
const NOW: &str = "2026-10-15T00:00:00";

fn paths_for(name: &str) -> Paths {
    let root: PathBuf =
        std::env::temp_dir().join(format!("whot-test-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    let paths = Paths { root: root.clone(), db: root.join("faces.db"), config: root.join("whotrc.json"), mode: "repo", env_source: "dotenv" };
    let con = Connection::open(&paths.db).unwrap();
    con.execute_batch(&std::fs::read_to_string(SCHEMA).unwrap()).unwrap();
    con.execute(
        "INSERT INTO imports(id, path, started_at) VALUES (1, '/tmp/roll1', ?)",
        params![NOW],
    ).unwrap();
    for (id, nm) in [(1, "a.jpg"), (2, "b.jpg"), (3, "c.jpg"), (4, "d.jpg")] {
        con.execute(
            "INSERT INTO images(id, content_hash, width, height, primary_path, state,
                                orientation, type, created_at)
             VALUES (?, ?, 100, 100, ?, 'scanned', 'landscape', 'processed', ?)",
            params![id, format!("{id:0>64}"), nm, NOW],
        ).unwrap();
    }
    for (id, name, seat) in [(10, "Johan (Sandrivier)", "Vriende|Sandrivier"), (20, "Johan vd Walt", "Vriende|Sandrivier")] {
        con.execute(
            "INSERT INTO persons(id, name, state, created_at) VALUES (?, ?, 'created', ?)",
            params![id, name, NOW],
        ).unwrap();
        con.execute(
            "INSERT INTO person_groups(person_id, path) VALUES (?, ?)",
            params![id, seat],
        ).unwrap();
    }
    // (face id, image, person, seq, link_status, embedding)
    type FaceSeed = (i64, i64, i64, i64, &'static str, [f32; 4]);
    let faces: [FaceSeed; 5] = [
        (100, 1, 10, 1, "provisional", [1.0, 0.0, 0.0, 0.0]),
        (101, 2, 10, 2, "provisional", [0.9, 0.43589, 0.0, 0.0]),
        (102, 3, 10, 3, "confirmed", [0.8, 0.6, 0.0, 0.0]),
        (200, 4, 20, 1, "confirmed", [0.0, 1.0, 0.0, 0.0]),
        (201, 4, 20, 2, "confirmed", [0.0, 0.98, 0.19612, 0.0]),
    ];
    for (fid, img, pid, seq, status, vec) in faces {
        con.execute(
            "INSERT INTO faces(id, image_id, x, y, w, h, person_id, name, seq, confidence,
                               preview, detected_in_import_id, created_at)
             VALUES (?, ?, ?, 0, 10, 10, ?, ?, ?, 0.9, ?, 1, ?)",
            params![fid, img, (seq - 1) * 20, pid, format!("p{pid}-{seq}"), seq, vec![0u8; 8], NOW],
        ).unwrap();
        con.execute(
            "UPDATE faces SET link_status = ?1 WHERE id = ?2",
            params![status, fid],
        ).unwrap();
        con.execute(
            "INSERT INTO face_embeddings(face_id, model, dim, vector, created_at)
             VALUES (?, 'insightface:buffalo_l', 4, ?, ?)",
            params![fid, vec.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>(), NOW],
        ).unwrap();
    }
    paths
}

#[test]
fn named_merge_delta_drops_source_and_moves_faces() {
    let p = paths_for("merge-delta");
    let pre = db::person_face_clusters(&p, 10, 0.4).unwrap();
    assert!(!pre.is_empty(), "pre-merge the source has clusters");

    let d = db::assign_person(&p, &[100, 101, 102], "Johan vd Walt", "", &[]).unwrap();
    assert_eq!(d.removed, vec![10], "the emptied source rides `removed`");
    let persons = d.persons.as_ref().expect("persons delta present");
    assert_eq!(persons.len(), 1);
    assert_eq!(persons[0].id, 20);
    assert_eq!(persons[0].counts.total, 5);
    assert_eq!(persons[0].counts.confirmed, 5);
    let faces = d.faces.as_ref().expect("faces delta present");
    assert_eq!(faces.len(), 5);
    for f in faces {
        assert_eq!(f.person_id, Some(20), "face {} moved to the target", f.id);
        assert_eq!(f.link_status, "confirmed");
    }
    // the deleted source has no clusters any more — the empty-grid
    // symptom of the stale-snapshot race
    assert!(db::person_face_clusters(&p, 10, 0.4).unwrap().is_empty());
    let _ = std::fs::remove_dir_all(&p.root);
}

#[test]
fn merge_drops_source_with_only_discarded_faces_left() {
    // #534 (re-opened): the GUI merges from the snapshot, which
    // excludes discarded faces — so a source whose remaining faces
    // are ALL discarded never enters the faceIds list, and the
    // shell-deletion COUNT(*) (which counts discarded rows) keeps
    // the person alive as a 0-face tree row. The merge must drop
    // the source (its discarded faces follow it to the target).
    let p = paths_for("discarded-src");
    {
        let con = Connection::open(&p.db).unwrap();
        con.execute("UPDATE faces SET state = 'discarded' WHERE id = 102", []).unwrap();
    }
    // confirmMerge sends only the visible faces (100, 101)
    let d = db::assign_person(&p, &[100, 101], "Johan vd Walt", "", &[]).unwrap();
    assert_eq!(d.removed, vec![10], "the source rides `removed` even with a discarded face left");
    let con = Connection::open(&p.db).unwrap();
    let owner: i64 = con
        .query_row("SELECT person_id FROM faces WHERE id = 102", [], |r| r.get(0))
        .unwrap();
    assert_eq!(owner, 20, "the discarded face follows the merge to the target");
    let n: i64 = con.query_row("SELECT COUNT(*) FROM persons WHERE id = 10", [], |r| r.get(0)).unwrap();
    assert_eq!(n, 0, "the source person row is gone");
    let _ = std::fs::remove_dir_all(&p.root);
}

#[test]
fn move_persons_between_groups_delta_carries_new_groups() {
    // #534 (re-opened): a branch drag must move the person in the
    // GUI tree — the delta's person row has to carry the NEW groups
    // (the frontend upserts touched persons only).
    let p = paths_for("move-delta");
    let d = db::move_persons_between_groups(&p, &[10], "Vriende|Sandrivier", "Family|Moved").unwrap();
    let persons = d.persons.as_ref().expect("person row delta present");
    assert_eq!(persons.len(), 1);
    assert_eq!(persons[0].id, 10);
    assert_eq!(persons[0].groups, vec!["Family|Moved".to_string()]);
    let _ = std::fs::remove_dir_all(&p.root);
}

#[test]
fn merge_deletes_named_faceless_shells_only() {
    // §4.28/v34.1: a confirmed merge deletes the 0-face sources named
    // in `shell_ids` (a ticked faceless member must not linger as a
    // 0-face person) — verified in-transaction: a still-faced person,
    // the target itself and a writer-owned RejectedN bin all survive.
    let p = paths_for("shells");
    let con = Connection::open(&p.db).unwrap();
    for (id, name, seat) in [
        (30, "Johan vd Walt 2", "Vriende|Sandrivier"),
        (40, "Rejected1", "Rejected"),
        (50, "Johan vd Walt 3", "Vriende|Sandrivier"),
    ] {
        con.execute(
            "INSERT INTO persons(id, name, state, created_at) VALUES (?, ?, 'created', ?)",
            params![id, name, NOW],
        ).unwrap();
        con.execute(
            "INSERT INTO person_groups(person_id, path) VALUES (?, ?)",
            params![id, seat],
        ).unwrap();
    }
    // person 50 still holds a non-discarded face — the guard keeps it
    con.execute(
        "INSERT INTO faces(id, image_id, x, y, w, h, person_id, name, seq, confidence,
                           detected_in_import_id, created_at)
         VALUES (300, 4, 500, 0, 10, 10, 50, 'Johan vd Walt 3-1', 1, 0.9, 1, ?)",
        params![NOW],
    ).unwrap();
    drop(con);

    // merge person 10 into person 20, naming 30/40/50 and the target
    // 20 as shells — only 30 is a faceless named shell; 40 (Rejected1)
    // is swept by §4.27 on ANY writer call, not by the shell path
    let d = db::assign_person(&p, &[100, 101, 102], "Johan vd Walt", "", &[30, 40, 50, 20]).unwrap();
    assert_eq!(d.removed, vec![10, 30, 40], "emptied source, faceless shell, swept bin ride `removed`");
    let con = Connection::open(&p.db).unwrap();
    let ids: Vec<i64> = con
        .prepare("SELECT id FROM persons ORDER BY id")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(ids, vec![20, 50], "the still-faced person and the target survive");
    let groups: Vec<i64> = con
        .prepare("SELECT person_id FROM person_groups ORDER BY person_id")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert!(!groups.contains(&30), "the shell's group rows go with it");
    let _ = std::fs::remove_dir_all(&p.root);
}
