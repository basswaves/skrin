use super::*;
use crate::playback::{continue_list, mark_watched, progress, save, store_loose, store_progress};
use crate::profiles::{add, with};

const FILMS: &str = "D:/Films";
const SHOWS: &str = "D:/Shows";
const CLIPS: &str = "D:/Clips";

/// A film (file 1), a show's first two episodes (11, 12), a file nobody has
/// matched (20) and a video in a Videos folder (30), 1000 bytes each. SIMKL is
/// connected, so what would be sent is seen in the queue.
fn library() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    crate::db::migrate(&conn).unwrap();
    conn.execute_batch(
        "INSERT INTO library_roots (id, path, kind, added_at) VALUES
             (1, 'D:/Films', 'movies', 0), (2, 'D:/Shows', 'tv', 0), (3, 'D:/Clips', 'videos', 0);
         INSERT INTO titles (id, kind, title, provider, provider_id, imdb_id, runtime_mins, fetched_at) VALUES
             (1, 'movie', 'A Film', 'tmdb', '1', 'tt1', 100, 0),
             (2, 'series', 'A Show', 'tmdb', '2', 'tt2', NULL, 0),
             (3, 'movie', 'Another Film', 'tmdb', '3', 'tt3', 100, 0);",
    )
    .unwrap();
    for (id, root, dir, name, title, place, status) in [
        (1, 1, FILMS, "a.mkv", Some(1), None, "matched"),
        (11, 2, SHOWS, "s1e1.mkv", Some(2), Some(1), "matched"),
        (12, 2, SHOWS, "s1e2.mkv", Some(2), Some(2), "matched"),
        (20, 1, FILMS, "unknown.mkv", None, None, "unmatched"),
        (30, 3, CLIPS, "clip.mkv", None, None, "video"),
    ] {
        conn.execute(
            "INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension, size_bytes, modified_at,
                                      first_seen_at, last_seen_at, match_status, title_id, parsed_season, parsed_episode)
             VALUES (?1, ?2, ?3 || '/' || ?4, ?3, ?4, 'mkv', 1000, 0, 0, 0, ?5, ?6, CASE WHEN ?7 IS NULL THEN NULL ELSE 1 END, ?7)",
            rusqlite::params![id, root, dir, name, status, title, place],
        )
        .unwrap();
    }
    for name in ["simkl_access_token", "simkl_refresh_token"] {
        crate::settings::store(&conn, name, "x").unwrap();
    }
    conn
}

fn watched_by_path(conn: &Connection, path: &str, position: f64, completed: bool, at: i64) {
    store_loose(conn, path, 1000, position, Some(6000.0), completed, at).unwrap();
}

fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0)).unwrap()
}

/// The files Continue Watching shows, the latest first.
fn rail(conn: &Connection) -> Vec<(i64, f64, bool)> {
    let items = continue_list(conn, "x", 20).unwrap();
    items.iter().map(|i| (i.file_id, i.position_secs, i.is_next_up)).collect()
}

/// As a list has it: the place and the tick.
fn own(conn: &Connection, file: i64) -> Option<(f64, bool)> {
    conn.query_row(
        "SELECT position_secs, completed FROM playback_state WHERE file_id = ?1 AND profile_id = ?2",
        [file, current()],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
    .unwrap()
}

#[test]
fn a_place_kept_by_path_shows_in_every_list() {
    let conn = library();
    watched_by_path(&conn, "D:/Films/a.mkv", 2400.0, false, 50);
    watched_by_path(&conn, "D:/Shows/s1e1.mkv", 1200.0, false, 60);
    watched_by_path(&conn, "D:/Clips/clip.mkv", 300.0, false, 70);
    assert_eq!(take_all(&conn).unwrap(), 3);

    assert_eq!(rail(&conn), [(30, 300.0, false), (11, 1200.0, false), (1, 2400.0, false)]);
    let rows = crate::metadata::episodes_for(&conn, "x", 2).unwrap();
    assert_eq!(rows.iter().map(|e| e.position_secs).collect::<Vec<_>>(), [Some(1200.0), None]);
    let clips = crate::videos::videos_of(&conn, Some(3), std::path::Path::new("x")).unwrap();
    assert_eq!(clips[0].position_secs, 300.0);
    // Play and the lists agree, and Play still knows it is for these bytes only.
    let played = progress(&conn, 1).unwrap().unwrap();
    assert_eq!((played.position_secs, played.kept_size), (2400.0, Some(1000)));
    // Done once.
    assert_eq!(take_all(&conn).unwrap(), 0);
}

#[test]
fn finished_by_path_is_watched_and_is_no_news_to_the_services() {
    let conn = library();
    watched_by_path(&conn, "D:/Films/a.mkv", 5900.0, true, 50);
    watched_by_path(&conn, "D:/Shows/s1e1.mkv", 5900.0, true, 60);
    take_all(&conn).unwrap();
    assert_eq!(own(&conn, 1), Some((0.0, true)));
    assert_eq!(rail(&conn), [(12, 0.0, true)], "the next episode is offered");
    // Neither now nor when a minute of it is played again, nor when it is
    // played to its end.
    save(&conn, 1, 60.0, Some(6000.0), None, 100).unwrap();
    save(&conn, 1, 5990.0, Some(6000.0), None, 200).unwrap();
    assert_eq!(count(&conn, "watch_outbox"), 0);
    // A film half watched that way and finished here is news as ever.
    watched_by_path(&conn, "D:/Shows/s1e2.mkv", 1000.0, false, 70);
    take_all(&conn).unwrap();
    save(&conn, 12, 5990.0, Some(6000.0), None, 300).unwrap();
    assert_eq!(count(&conn, "watch_outbox"), 1);
}

/// Matched later, or matched to something else: still no news.
#[test]
fn a_file_matched_after_it_was_finished_by_path_is_no_news() {
    let conn = library();
    watched_by_path(&conn, "D:/Films/unknown.mkv", 5900.0, true, 50);
    assert_eq!(take_all(&conn).unwrap(), 0, "nothing shows a file without a title");
    for title in [1, 3] {
        conn.execute("UPDATE media_files SET title_id = ?1, match_status = 'matched' WHERE id = 20", [title]).unwrap();
        crate::history::restore(&conn, &[20]).unwrap();
        save(&conn, 20, 60.0, Some(6000.0), None, 100 + title).unwrap();
        assert_eq!(own(&conn, 20), Some((60.0, true)));
    }
    assert_eq!(count(&conn, "watch_outbox"), 0);
}

#[test]
fn the_later_of_the_two_places_wins() {
    let conn = library();
    store_progress(&conn, 1, 3000.0, Some(6000.0), false, 100).unwrap();
    watched_by_path(&conn, "D:/Films/a.mkv", 2400.0, false, 50);
    take_all(&conn).unwrap();
    assert_eq!(own(&conn, 1), Some((3000.0, false)));
    watched_by_path(&conn, "D:/Films/a.mkv", 4200.0, false, 150);
    take_all(&conn).unwrap();
    assert_eq!(own(&conn, 1), Some((4200.0, false)));
    // Opened and closed again: that is no place.
    watched_by_path(&conn, "D:/Films/a.mkv", 4.0, false, 160);
    take_all(&conn).unwrap();
    assert_eq!(own(&conn, 1), Some((4200.0, false)));
    // Seen again in part: the tick stays.
    mark_watched(&conn, 1, true, 200).unwrap();
    watched_by_path(&conn, "D:/Films/a.mkv", 900.0, false, 250);
    take_all(&conn).unwrap();
    assert_eq!(own(&conn, 1), Some((900.0, true)));
}

#[test]
fn only_the_same_bytes_the_same_path_and_the_same_person() {
    let conn = library();
    let other = add(&conn, "A", None, false).unwrap().id;
    store_loose(&conn, "D:/Films/a.mkv", 999, 2400.0, Some(6000.0), false, 50).unwrap();
    watched_by_path(&conn, "D:/Elsewhere/a.mkv", 2400.0, false, 50);
    with(other, || watched_by_path(&conn, "D:/Clips/clip.mkv", 300.0, false, 50));
    assert_eq!(take_all(&conn).unwrap(), 1);
    assert_eq!((own(&conn, 1), own(&conn, 30)), (None, None));
    assert_eq!(with(other, || own(&conn, 30)), Some((300.0, false)));
}

#[test]
fn a_child_gets_nothing_from_a_folder_it_may_not_see() {
    let conn = library();
    // Another copy of the film, in a folder the child may see.
    conn.execute_batch(
        "INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension, size_bytes, modified_at,
                                  first_seen_at, last_seen_at, match_status, title_id)
         VALUES (2, 3, 'D:/Clips/copy.mkv', 'D:/Clips', 'copy.mkv', 'mkv', 5, 0, 0, 0, 'matched', 1);",
    )
    .unwrap();
    let child = add(&conn, "C", None, true).unwrap().id;
    conn.execute("DELETE FROM profile_roots WHERE profile_id = ?1", [child]).unwrap();
    conn.execute("INSERT INTO profile_roots (profile_id, root_id) VALUES (?1, 3)", [child]).unwrap();
    with(child, || watched_by_path(&conn, "D:/Films/a.mkv", 2400.0, false, 50));
    assert_eq!(take_all(&conn).unwrap(), 0);
    crate::history::restore(&conn, &[1]).unwrap();
    assert_eq!(count(&conn, "playback_state"), 0);
    // Ticked by a grown-up later: it is there then.
    conn.execute("INSERT INTO profile_roots (profile_id, root_id) VALUES (?1, 1)", [child]).unwrap();
    assert_eq!(take_all(&conn).unwrap(), 1);
}

#[test]
fn not_watched_by_hand_stays_so() {
    let conn = library();
    watched_by_path(&conn, "D:/Films/a.mkv", 5900.0, true, 50);
    take_all(&conn).unwrap();
    mark_watched(&conn, 1, false, 100).unwrap();
    take_all(&conn).unwrap();
    crate::history::restore(&conn, &[1]).unwrap();
    assert_eq!(own(&conn, 1), None);
    assert_eq!(count(&conn, "watch_history"), 0);
}

/// A cut recording gives its cut length as the whole (`short_of_runtime`).
#[test]
fn a_cut_recording_finished_by_path_is_not_watched() {
    let conn = library();
    conn.execute("UPDATE media_files SET path = 'D:/Films/a.ts', file_name = 'a.ts' WHERE id = 1", []).unwrap();
    store_loose(&conn, "D:/Films/a.ts", 1000, 2000.0, Some(2000.0), true, 50).unwrap();
    take_all(&conn).unwrap();
    assert_eq!(own(&conn, 1), Some((2000.0, false)));
}

/// The library took the file in while it played: each save by path is taken.
#[test]
fn a_save_by_path_reaches_the_file_the_library_has() {
    let conn = library();
    watched_by_path(&conn, "D:/Films/a.mkv", 2400.0, false, 50);
    assert_eq!(take_path(&conn, "D:/Films/a.mkv").unwrap(), 1);
    assert_eq!((own(&conn, 1), own(&conn, 30)), (Some((2400.0, false)), None));
}

/// Run by hand: `cargo test --release ten_thousand -- --ignored --nocapture`.
#[test]
#[ignore = "a measurement"]
fn ten_thousand_files() {
    // On disk, as the start has it: every place is a write of its own.
    let dir = std::env::temp_dir().join(format!("skrin-kept-places-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    library().execute("VACUUM INTO ?1", [dir.join("library.db").to_str().unwrap()]).unwrap();
    let mut conn = crate::db::open(&dir.join("library.db")).unwrap();
    let tx = conn.transaction().unwrap();
    for i in 100..10_100_i64 {
        tx.execute(
            "INSERT INTO titles (id, kind, title, provider, provider_id, fetched_at) VALUES (?1, 'movie', 'F' || ?1, 'tmdb', 'x' || ?1, 0)",
            [i],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension, size_bytes, modified_at,
                                      first_seen_at, last_seen_at, match_status, title_id)
             VALUES (?1, 1, 'D:/Films/f' || ?1 || '.mkv', 'D:/Films', 'f' || ?1 || '.mkv', 'mkv', 1000000 + ?1, 0, 0, 0, 'matched', ?1)",
            [i],
        )
        .unwrap();
    }
    for i in 100..1_100_i64 {
        tx.execute(
            "INSERT INTO loose_playback (path, size, position_secs, duration_secs, completed, updated_at, profile_id)
             VALUES ('D:/Films/f' || ?1 || '.mkv', 1000000 + ?1, 600, 6000, ?1 % 2, ?1, 1)",
            [i],
        )
        .unwrap();
    }
    tx.commit().unwrap();
    let timed = |what: &str, f: &dyn Fn() -> usize| {
        let at = std::time::Instant::now();
        let n = f();
        println!("{what}: {n} in {:.1} ms", at.elapsed().as_secs_f64() * 1000.0);
    };
    timed("Continue Watching before", &|| continue_list(&conn, "x", 20).unwrap().len());
    timed("first take", &|| take_all(&conn).unwrap());
    timed("every take after", &|| take_all(&conn).unwrap());
    timed("a save by path", &|| take_path(&conn, "D:/Films/f200.mkv").unwrap());
    timed("restore of 1000 files", &|| crate::history::restore(&conn, &(5_000..6_000).collect::<Vec<_>>()).unwrap());
    timed("Continue Watching after", &|| continue_list(&conn, "x", 20).unwrap().len());
    drop(conn);
    let _ = std::fs::remove_dir_all(&dir);
}
