use super::super::{matched, placed, unlinked, unplaced, Placement, NEEDS_ATTENTION};
use super::*;

/// Seasons 1, 2… of these lengths.
fn seasons(lengths: &[i64]) -> Vec<(i64, i64)> {
    (1..).zip(lengths).flat_map(|(s, &n)| (1..=n).map(move |e| (s, e))).collect()
}

#[test]
fn one_season_is_season_one() {
    let list = seasons(&[26]);
    assert_eq!(place(&list, 1), Some((1, 1)));
    assert_eq!(place(&list, 26), Some((1, 26)));
    assert_eq!(place(&list, 27), None);
}

#[test]
fn several_seasons_are_counted_in_order() {
    let list = seasons(&[24, 24]);
    assert_eq!(place(&list, 24), Some((1, 24)));
    assert_eq!(place(&list, 25), Some((2, 1)));
    assert_eq!(place(&list, 30), Some((2, 6)));
    assert_eq!(place(&list, 48), Some((2, 24)));
    assert_eq!(place(&list, 49), None);
    assert_eq!(place(&list, 0), None);
    assert_eq!(place(&[], 1), None);
}

#[test]
fn specials_are_not_counted() {
    let mut list = seasons(&[12, 12]);
    list.extend((1..=30).map(|e| (0, e)));
    assert_eq!(place(&list, 13), Some((2, 1)));
    assert_eq!(place(&list, 25), None);
}

#[test]
fn numbers_that_carry_on_over_the_seasons_are_the_shows_own() {
    let list: Vec<_> = (1..=24).map(|e| (1, e)).chain((25..=48).map(|e| (2, e))).collect();
    assert_eq!(place(&list, 30), Some((2, 30)));
    assert_eq!(place(&list, 49), None);
}

#[test]
fn a_list_with_holes_is_not_counted_past_them() {
    // Season 1 lacks episode 11: 12 is itself, but what 14 is nobody knows.
    let list: Vec<_> = seasons(&[13, 13]).into_iter().filter(|e| *e != (1, 11)).collect();
    assert_eq!(place(&list, 11), None);
    assert_eq!(place(&list, 12), Some((1, 12)));
    assert_eq!(place(&list, 14), None);
    // No season 2 in the list; no season 1 in it; seasons named by year.
    let gap: Vec<_> = seasons(&[12, 12, 12]).into_iter().filter(|e| e.0 != 2).collect();
    assert_eq!(place(&gap, 12), Some((1, 12)));
    assert_eq!(place(&gap, 13), None);
    assert_eq!(place(&[(2, 1), (2, 2)], 1), None);
    assert_eq!(place(&[(2019, 1), (2020, 1)], 1), None);
}

/// The doubt about `path` (below the library folder), as read by the parser.
fn doubted(path: &str, title: &str, episode: i64, last: Option<i64>) -> bool {
    let mut parts: Vec<&str> = path.split('/').collect();
    let file_name = parts.pop().unwrap();
    let names = Names { folders: parts, file_name, parsed_title: title, titles: vec!["Lantern Harbor"], episode, last };
    doubt(&names).is_some()
}

#[test]
fn ordinary_names_are_not_doubted() {
    for (path, episode) in [
        ("Lantern Harbor/Lantern Harbor - 12.mkv", 12),
        ("Lantern Harbor/[Grp] Lantern Harbor - 02 [1080p][ABCD1234].mkv", 2),
        ("Lantern Harbor/Lantern Harbor - 12v2.mkv", 12),
        ("Lantern Harbor/Lantern Harbor E07.mkv", 7),
        ("Lantern Harbor/Lantern Harbor - Episode 7.mkv", 7),
        ("Lantern Harbor/02.mkv", 2),
        ("Lantern Harbor (01-24) [1080p]/Lantern Harbor - 03.mkv", 3),
        ("Lantern Harbor 01-24/Lantern Harbor - 03.mkv", 3),
        ("Lantern Harbor S1-S3/Lantern Harbor - 03.mkv", 3),
        ("Lantern Harbor + OVA/Lantern Harbor - 03.mkv", 3),
        ("Lantern Harbor/Part 1/Lantern Harbor - 03.mkv", 3),
        ("3 Anime/Lantern Harbor/Lantern Harbor - 03.mkv", 3),
        // What follows the number is the episode's own name.
        ("Lantern Harbor/Lantern Harbor - 05 - The Storm Part 2.mkv", 5),
        ("Lantern Harbor/Lantern Harbor - 05 - A Special Movie.mkv", 5),
    ] {
        assert!(!doubted(path, "Lantern Harbor", episode, None), "{path}");
    }
    assert!(!doubted("Lantern Harbor/Lantern Harbor - 01-02.mkv", "Lantern Harbor", 1, Some(2)));
    assert!(!doubted("Lantern Harbor/Lantern Harbor E01E02.mkv", "Lantern Harbor", 1, Some(2)));
}

#[test]
fn names_that_point_two_ways_are_doubted() {
    for (path, title, episode, last) in [
        ("Lantern Harbor/Lantern Harbor 2nd Season/Lantern Harbor - 03.mkv", "Lantern Harbor", 3, None),
        ("Lantern Harbor/Lantern Harbor II/Lantern Harbor - 03.mkv", "Lantern Harbor", 3, None),
        ("Lantern Harbor/Lantern Harbor 2/Lantern Harbor - 03.mkv", "Lantern Harbor", 3, None),
        ("Lantern Harbor/Lantern Harbor Part 2/Lantern Harbor - 03.mkv", "Lantern Harbor", 3, None),
        ("Lantern Harbor/Lantern Harbor Final Season/Lantern Harbor - 03.mkv", "Lantern Harbor", 3, None),
        ("Lantern Harbor/Season 2/1080p/Lantern Harbor - 03.mkv", "Lantern Harbor", 3, None),
        ("Lantern Harbor/Cour 2/Lantern Harbor - 03.mkv", "Lantern Harbor", 3, None),
        ("Lantern Harbor/2/Lantern Harbor - 03.mkv", "Lantern Harbor", 3, None),
        ("Lantern Harbor/Lantern Harbor II - 03.mkv", "Lantern Harbor II", 3, None),
        // As the parser reads them: episodes 2 to 3.
        ("Lantern Harbor/Lantern Harbor 2nd Season - 03.mkv", "Lantern Harbor", 2, Some(3)),
        ("Lantern Harbor/Lantern Harbor 2 - 03.mkv", "Lantern Harbor", 2, Some(3)),
        ("Lantern Harbor/Lantern Harbor - 12.5.mkv", "Lantern Harbor", 12, Some(12)),
        ("Lantern Harbor/Lantern Harbor - OVA 1.mkv", "Lantern Harbor", 1, None),
        ("Lantern Harbor/Lantern Harbor OVA - 03.mkv", "Lantern Harbor", 3, None),
        ("Lantern Harbor/Lantern Harbor - NCOP1.mkv", "Lantern Harbor", 1, None),
        ("Lantern Harbor/OVA/Lantern Harbor - 01.mkv", "Lantern Harbor", 1, None),
        ("Lantern Harbor/Lantern Harbor Specials/Lantern Harbor - 03.mkv", "Lantern Harbor", 3, None),
        ("Lantern Harbor/Extras/Lantern Harbor - 03.mkv", "Lantern Harbor", 3, None),
    ] {
        assert!(doubted(path, title, episode, last), "{path}");
    }
}

/// A show whose own name ends in a number is not its second season.
#[test]
fn a_number_in_the_shows_name_is_no_season() {
    let names = Names {
        folders: vec!["Lantern Harbor 2"],
        file_name: "Lantern Harbor 2 - 05.mkv",
        parsed_title: "Lantern Harbor 2",
        titles: vec!["Lantern Harbor 2"],
        episode: 5,
        last: None,
    };
    assert_eq!(doubt(&names), None);
}

// ---- a library ---------------------------------------------------------------

/// A library with one show, title 7, and this episode list.
fn library(list: &[(i64, i64)]) -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
    crate::db::migrate(&conn).unwrap();
    conn.execute_batch(
        "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'D:/TV', 'tv', 0);
         INSERT INTO titles (id, kind, provider, provider_id, title, fetched_at)
              VALUES (7, 'series', 'tmdb', '1', 'Lantern Harbor', 0);",
    )
    .unwrap();
    for (s, e) in list {
        conn.execute("INSERT INTO episodes (title_id, season, episode) VALUES (7, ?1, ?2)", [s, e]).unwrap();
    }
    conn
}

/// A file as the old Skrin left it: linked, with or without a season.
fn file(conn: &Connection, id: i64, path: &str, season: Option<i64>, episode: i64, reason: &str) {
    let path = format!("D:/TV/{path}");
    let (dir, name) = path.rsplit_once('/').unwrap();
    conn.execute(
        "INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension, size_bytes,
                modified_at, first_seen_at, last_seen_at, missing, match_status, title_id,
                parsed_title, parsed_season, parsed_episode, parsed_kind, match_reason, match_confidence)
         VALUES (?1, 1, ?2, ?3, ?4, 'mkv', 1000, 0, 0, 0, 0, 'matched', 7,
                 'Lantern Harbor', ?5, ?6, 'episode', ?7, 0.95)",
        params![id, path, dir, name, season, episode, reason],
    )
    .unwrap();
}

fn at(conn: &Connection, id: i64) -> (Option<i64>, Option<i64>) {
    conn.query_row("SELECT parsed_season, parsed_episode FROM media_files WHERE id = ?1", [id], |r| {
        Ok((r.get(0)?, r.get(1)?))
    })
    .unwrap()
}

fn state(conn: &Connection, id: i64) -> (String, Option<i64>, i64, String) {
    conn.query_row(
        "SELECT match_status, title_id, match_hold, COALESCE(match_reason, '') FROM media_files WHERE id = ?1",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )
    .unwrap()
}

fn needs_attention(conn: &Connection) -> Vec<i64> {
    let sql = format!("SELECT m.id FROM media_files m WHERE {NEEDS_ATTENTION} ORDER BY m.id");
    let ids = conn.prepare(&sql).unwrap().query_map([], |r| r.get(0)).unwrap().flatten().collect();
    ids
}

/// The files the show's page lists.
fn on_the_page(conn: &Connection) -> Vec<(i64, i64)> {
    crate::metadata::episodes_for(conn, "", 7)
        .unwrap()
        .into_iter()
        .filter(|e| e.file_path.is_some())
        .map(|e| (e.season, e.episode))
        .collect()
}

#[test]
fn an_existing_library_is_repaired_by_a_scan() {
    let mut conn = library(&seasons(&[24, 24]));
    file(&conn, 1, "Lantern Harbor/Lantern Harbor - 03.mkv", None, 3, "title 100%");
    file(&conn, 2, "Lantern Harbor/Lantern Harbor - 30.mkv", None, 30, "title 100%");
    file(&conn, 3, "Lantern Harbor/Lantern Harbor - 60.mkv", None, 60, "title 100%");
    file(&conn, 4, "Lantern Harbor/Lantern Harbor S01E01.mkv", Some(1), 1, "title 100%");
    // The fault: linked, on no page, in no queue.
    assert_eq!(on_the_page(&conn), [(1, 1)]);
    assert!(needs_attention(&conn).is_empty());

    crate::scanner::scan_all(&mut conn).unwrap(); // the folder is not there: nothing else changes
    conn.execute("UPDATE media_files SET missing = 0", []).unwrap();
    assert_eq!(on_the_page(&conn), [(1, 1), (1, 3), (2, 6)]);
    // Asked about once more, with a list fetched now, before a person is.
    assert_eq!(state(&conn, 3).0, "failed");
    matched(&mut conn, &[3], 7, Some(0.95), Some("title 100%")).unwrap();
    assert_eq!(settle(&mut conn, Some(&[3]), When::Linked).unwrap().waiting, [3]);
    let (status, title, hold, reason) = state(&conn, 3);
    assert_eq!((status.as_str(), title, hold), ("unmatched", None, 0));
    assert!(reason.starts_with(SEASON_UNKNOWN), "{reason}");
    assert_eq!(needs_attention(&conn), [3]);

    // Settled: another scan changes nothing.
    assert_eq!(settle_after_scan(&mut conn).unwrap(), Settled::default());
}

#[test]
fn with_no_episode_list_nothing_is_guessed_and_the_next_scan_asks_again() {
    let mut conn = library(&[]);
    file(&conn, 1, "Lantern Harbor/Lantern Harbor - 03.mkv", None, 3, "title 100%");
    settle(&mut conn, None, When::Linked).unwrap();
    assert_eq!(at(&conn, 1), (None, Some(3)));
    assert_eq!(state(&conn, 1).0, "failed");
    assert_eq!(needs_attention(&conn), [1]);
}

#[test]
fn the_same_number_from_two_folders_waits_when_there_are_seasons() {
    for (lengths, waiting) in [(&[24, 24][..], vec![1, 2]), (&[24][..], vec![])] {
        let mut conn = library(&seasons(lengths));
        file(&conn, 1, "Lantern Harbor/Old/Lantern Harbor - 03.mkv", None, 3, "title 100%");
        file(&conn, 2, "Lantern Harbor/The Tide/Lantern Harbor - 03.mkv", None, 3, "title 100%");
        assert_eq!(settle(&mut conn, None, When::Linked).unwrap().waiting, waiting);
    }
    // Beside one that writes its season; two copies in one folder are copies.
    let mut conn = library(&seasons(&[24, 24]));
    file(&conn, 1, "Lantern Harbor/Lantern Harbor S01E03.mkv", Some(1), 3, "title 100%");
    file(&conn, 2, "Lantern Harbor/New/Lantern Harbor - 03.mkv", None, 3, "title 100%");
    file(&conn, 3, "Lantern Harbor/New/Lantern Harbor - 05.mkv", None, 5, "title 100%");
    file(&conn, 4, "Lantern Harbor/New/Lantern Harbor - 05 [720p].mkv", None, 5, "title 100%");
    let done = settle(&mut conn, None, When::Linked).unwrap();
    assert_eq!((done.placed, done.waiting), (vec![3, 4], vec![2]));
}

/// Linked by the old rules to a show it is not of, with no number read: the scan
/// takes it off, and it must not wait under what the old rules read.
#[test]
fn what_only_the_old_rules_read_is_read_again_when_a_scan_takes_it_off() {
    let mut conn = library(&seasons(&[24, 24]));
    for id in 1..=3 {
        file(&conn, id, &format!("Reed Lane/Season 1/0{id} - Fog.mkv"), Some(1), 0, "title 80%");
    }
    file(&conn, 4, "Reed Lane/Season 1/04 - Fog.mkv", Some(1), 0, "manual: “Lantern Harbor” via tmdb");
    conn.execute("UPDATE media_files SET parsed_episode = NULL", []).unwrap();
    // 1 and 2 are still to be read by the new rules, 3 has been; 4 is a person's.
    conn.execute("INSERT INTO worth_a_look_todo (file_id) VALUES (1), (2), (4)", []).unwrap();
    assert_eq!(settle_after_scan(&mut conn).unwrap().waiting, [1, 2, 3, 4]);
    let left: Vec<String> = (1..=4).map(|id| state(&conn, id).0).collect();
    assert_eq!(left[..2], ["unparsed", "unparsed"]);
    assert_ne!(left[2], "unparsed");
    assert_eq!(left[3], "unmatched");
}

#[test]
fn a_file_of_two_episodes_keeps_both_or_waits() {
    let mut conn = library(&seasons(&[24, 24]));
    file(&conn, 1, "Lantern Harbor/Lantern Harbor - 25-26.mkv", None, 25, "title 100%");
    file(&conn, 2, "Lantern Harbor/Lantern Harbor - 24-25.mkv", None, 24, "title 100%");
    conn.execute("UPDATE media_files SET parsed_episode_last = parsed_episode + 1", []).unwrap();
    // One at a time: together they also share an episode.
    settle(&mut conn, Some(&[1]), When::Linked).unwrap();
    let last: i64 =
        conn.query_row("SELECT parsed_episode_last FROM media_files WHERE id = 1", [], |r| r.get(0)).unwrap();
    assert_eq!((at(&conn, 1), last), ((Some(2), Some(1)), 2));
    assert_eq!(settle(&mut conn, Some(&[2]), When::Linked).unwrap().waiting, [2]);
}

#[test]
fn what_a_person_placed_is_never_touched_and_their_link_is_not_replaced() {
    let mut conn = library(&seasons(&[24, 24]));
    file(&conn, 1, "Lantern Harbor/Lantern Harbor - 03.mkv", None, 3, "manual: “Lantern Harbor” via tmdb");
    file(&conn, 2, "Lantern Harbor/Lantern Harbor - 60.mkv", None, 60, "manual: “Lantern Harbor” via tmdb");
    let by_hand = Placement { file_id: 1, season: Some(2), episode: Some(9), episode_last: None };
    placed(&mut conn, &[by_hand], Some("manual: placed")).unwrap();

    settle_after_scan(&mut conn).unwrap();
    assert_eq!(at(&conn, 1), (Some(2), Some(9)));
    // Held: the matcher must not choose another show than the person did.
    assert_eq!((state(&conn, 2).0.as_str(), state(&conn, 2).2), ("unmatched", 1));

    // "Back to what the names say" counts again rather than losing the file.
    unplaced(&mut conn, &[1]).unwrap();
    settle(&mut conn, Some(&[1]), When::Linked).unwrap();
    assert_eq!(at(&conn, 1), (Some(1), Some(3)));
}

#[test]
fn a_counted_file_goes_back_to_its_name_when_it_leaves_the_show() {
    let mut conn = library(&seasons(&[24, 24]));
    file(&conn, 1, "Lantern Harbor/Lantern Harbor - 30.mkv", None, 30, "title 100%");
    settle(&mut conn, None, When::Linked).unwrap();
    assert_eq!(at(&conn, 1), (Some(2), Some(6)));

    // Moved by hand and back: the name's number is still known.
    let by_hand = Placement { file_id: 1, season: Some(0), episode: Some(1), episode_last: None };
    placed(&mut conn, &[by_hand], None).unwrap();
    unplaced(&mut conn, &[1]).unwrap();
    assert_eq!(at(&conn, 1), (None, Some(30)));

    settle(&mut conn, None, When::Linked).unwrap();
    unlinked(&mut conn, &[1], "unlinked by hand").unwrap();
    assert_eq!(at(&conn, 1), (None, Some(30)));
}

#[test]
fn a_counted_file_is_not_a_persons_placement() {
    let mut conn = library(&seasons(&[24, 24]));
    file(&conn, 1, "Lantern Harbor/Lantern Harbor - 30.mkv", None, 30, "title 100%");
    settle(&mut conn, None, When::Linked).unwrap();
    let files = crate::placing::files_of(&conn, 7).unwrap();
    assert!(!files[0].placed);
    // So the next new file beside it is not held for "Same again?".
    file(&conn, 2, "Lantern Harbor/Lantern Harbor - 31.mkv", None, 31, "");
    conn.execute("UPDATE media_files SET match_status = 'parsed', title_id = NULL WHERE id = 2", []).unwrap();
    assert_eq!(crate::placing::hold_beside_placed(&conn, &[2]).unwrap(), 0);
}

#[test]
fn linked_to_another_show_it_is_counted_through_that_one() {
    let mut conn = library(&seasons(&[24, 24]));
    file(&conn, 1, "Lantern Harbor/Lantern Harbor - 30.mkv", None, 30, "title 100%");
    settle(&mut conn, None, When::Linked).unwrap();
    assert_eq!(at(&conn, 1), (Some(2), Some(6)));

    conn.execute_batch(
        "INSERT INTO titles (id, kind, provider, provider_id, title, fetched_at)
              VALUES (8, 'series', 'tmdb', '2', 'Lantern Harbor', 0);
         INSERT INTO episodes (title_id, season, episode)
              WITH RECURSIVE n(e) AS (SELECT 1 UNION ALL SELECT e + 1 FROM n WHERE e < 40)
              SELECT 8, 1, e FROM n;",
    )
    .unwrap();
    assert_eq!(uncount(&mut conn, &[1]).unwrap(), 1);
    matched(&mut conn, &[1], 8, None, Some("manual: “Lantern Harbor” via tmdb")).unwrap();
    settle(&mut conn, Some(&[1]), When::Linked).unwrap();
    assert_eq!(at(&conn, 1), (Some(1), Some(30)));
}

// ---- a bare number read as both ----------------------------------------------

/// As the parser reads `Lantern Harbor - {number}.mkv`.
fn split(conn: &Connection, id: i64, folder: &str, number: &str) {
    let n: i64 = number.parse().unwrap();
    file(conn, id, &format!("{folder}/Lantern Harbor - {number}.mkv"), Some(n / 100), n % 100, "title 100%");
}

/// Where these land in a show of these seasons: a place, or None for waiting.
fn landed(lengths: &[i64], numbers: &[&str]) -> Vec<Option<(i64, i64)>> {
    let mut conn = library(&seasons(lengths));
    for (id, number) in (1..).zip(numbers) {
        split(&conn, id, "Lantern Harbor", number);
    }
    settle(&mut conn, None, When::Linked).unwrap();
    (1..=numbers.len() as i64)
        .map(|id| {
            let (season, episode) = at(&conn, id);
            (state(&conn, id).0 == "matched").then(|| (season.unwrap(), episode.unwrap()))
        })
        .collect()
}

#[test]
fn a_split_number_the_show_does_not_have_is_counted_whole_or_waits() {
    // Five short seasons: no season 4 episode 0, and no 400th episode.
    assert_eq!(landed(&[7, 13, 13, 13, 16], &["400"]), [None]);
    assert_eq!(landed(&[500], &["400", "100"]), [Some((1, 400)), Some((1, 100))]);
    assert_eq!(landed(&[100, 200, 200], &["400"]), [Some((3, 100))]);
    // Season 10 episode 15 is not there; the 1015th is.
    assert_eq!(landed(&[1100], &["1015"]), [Some((1, 1015))]);
    // Never season 0: `005` is the fifth.
    assert_eq!(landed(&[500], &["005", "012"]), [Some((1, 5)), Some((1, 12))]);
}

#[test]
fn a_split_number_the_show_has_stays_split() {
    assert_eq!(landed(&[12, 12], &["105", "212"]), [Some((1, 5)), Some((2, 12))]);
    // Also in a show with a 105th episode: the guide says how 105 is read.
    assert_eq!(landed(&[500], &["105"]), [Some((1, 5))]);
    // Untouched, so not marked as counted either.
    let mut conn = library(&seasons(&[12, 12]));
    split(&conn, 1, "Lantern Harbor", "105");
    assert_eq!(settle_after_scan(&mut conn).unwrap(), Settled::default());
}

#[test]
fn a_split_number_waits_for_the_list_before_it_is_judged() {
    let mut conn = library(&[]);
    split(&conn, 1, "Lantern Harbor", "105");
    split(&conn, 2, "Lantern Harbor", "400");
    assert_eq!(settle_after_scan(&mut conn).unwrap(), Settled::default());
    assert_eq!((at(&conn, 1), at(&conn, 2)), ((Some(1), Some(5)), (Some(4), Some(0))));

    // The list has come: 105 is confirmed, 400 is counted.
    for e in 1..=500 {
        conn.execute("INSERT INTO episodes (title_id, season, episode) VALUES (7, 1, ?1)", [e]).unwrap();
    }
    assert_eq!(settle_after_scan(&mut conn).unwrap().placed, [2]);
    assert_eq!((at(&conn, 1), at(&conn, 2)), ((Some(1), Some(5)), (Some(1), Some(400))));
}

#[test]
fn an_episode_0_from_before_is_put_right_by_a_scan() {
    let mut conn = library(&seasons(&[13, 13, 13, 13]));
    split(&conn, 1, "Lantern Harbor", "400");
    split(&conn, 2, "Lantern Harbor", "414");
    assert_eq!(on_the_page(&conn), [(4, 0), (4, 14)]);
    assert_eq!(settle_after_scan(&mut conn).unwrap().waiting, [1, 2]);
    assert_eq!(on_the_page(&conn), []);
    // Asked about once more with a fresh list, as `link_files` does it.
    assert_eq!(state(&conn, 1).0, "failed");
    for id in [1, 2] {
        uncount(&mut conn, &[id]).unwrap();
        matched(&mut conn, &[id], 7, Some(0.95), Some("title 100%")).unwrap();
        settle(&mut conn, Some(&[id]), When::Linked).unwrap();
    }
    assert_eq!(needs_attention(&conn), [1, 2]);
    // It waits as number 400 of no season: 4 and 0 are not offered as its place.
    assert_eq!((at(&conn, 1), at(&conn, 2)), ((None, Some(400)), (None, Some(414))));
    assert!(state(&conn, 1).3.contains("has no episode 400 in its list"), "{}", state(&conn, 1).3);
    assert_eq!(settle_after_scan(&mut conn).unwrap(), Settled::default());

    // The season got its 14th episode: the split was right after all.
    conn.execute("INSERT INTO episodes (title_id, season, episode) VALUES (7, 4, 14)", []).unwrap();
    assert_eq!(settle_after_scan(&mut conn).unwrap().placed, [2]);
    assert_eq!(on_the_page(&conn), [(4, 14)]);
    assert_eq!(needs_attention(&conn), [1]);
    // Off the show, the name says again what it always said.
    unlinked(&mut conn, &[2], "unlinked by hand").unwrap();
    assert_eq!(at(&conn, 2), (Some(4), Some(14)));
}

#[test]
fn a_place_a_person_chose_or_the_name_writes_is_not_a_split_number() {
    let mut conn = library(&seasons(&[13, 13]));
    split(&conn, 1, "Lantern Harbor", "400");
    let by_hand = Placement { file_id: 1, season: Some(4), episode: Some(0), episode_last: None };
    placed(&mut conn, &[by_hand], Some("manual: placed")).unwrap();
    file(&conn, 2, "Lantern Harbor/Lantern Harbor S04E00.mkv", Some(4), 0, "title 100%");
    file(&conn, 3, "Lantern Harbor/Lantern Harbor 4x00.mkv", Some(4), 0, "title 100%");
    file(&conn, 4, "Lantern Harbor/Lantern Harbor S00E05.mkv", Some(0), 5, "title 100%");
    // Chosen after it had waited, at the place its number was split into.
    split(&conn, 7, "Lantern Harbor", "214");
    settle(&mut conn, Some(&[7]), When::Linked).unwrap();
    assert_eq!(at(&conn, 7), (None, Some(214)));
    uncount(&mut conn, &[7]).unwrap();
    matched(&mut conn, &[7], 7, None, Some("manual: “Lantern Harbor” via tmdb")).unwrap();
    let by_hand = Placement { file_id: 7, season: Some(2), episode: Some(14), episode_last: None };
    placed(&mut conn, &[by_hand], None).unwrap();
    assert_eq!(settle(&mut conn, Some(&[7]), When::Linked).unwrap(), Settled::default());
    // The folder says season 2 as well; its list is only behind.
    file(&conn, 5, "Lantern Harbor/Season 2/Lantern Harbor - 214.mkv", Some(2), 14, "title 100%");
    // A special by its folder.
    file(&conn, 6, "Lantern Harbor/Specials/Lantern Harbor - 001.mkv", Some(0), 1, "title 100%");
    assert_eq!(settle_after_scan(&mut conn).unwrap(), Settled::default());
}

#[test]
fn a_show_linked_by_hand_is_held_and_asks_only_for_the_season() {
    let mut conn = library(&seasons(&[13, 13]));
    file(&conn, 1, "Lantern Harbor/Lantern Harbor - 400.mkv", Some(4), 0, "manual: “Lantern Harbor” via tmdb");
    settle(&mut conn, Some(&[1]), When::Linked).unwrap();
    assert_eq!((state(&conn, 1).0.as_str(), state(&conn, 1).2), ("unmatched", 1));
    assert_eq!(at(&conn, 1), (None, Some(400)));
}

#[test]
fn the_number_that_was_split_is_found_in_the_name() {
    let show = ["Lantern Harbor", "Room 104"];
    for (name, season, episode, whole) in [
        ("Lantern Harbor - 400.mkv", 4, 0, Some(400)),
        ("Lantern.Harbor.400.720p.WEB.mkv", 4, 0, Some(400)),
        ("Lantern Harbor [400].mkv", 4, 0, Some(400)),
        ("400.mkv", 4, 0, Some(400)),
        ("Lantern Harbor - 0105.mkv", 1, 5, Some(105)),
        ("Room 104 - 105.mkv", 1, 5, Some(105)),
        ("Room 104 S01E04.mkv", 1, 4, None),
        ("Room 104 - 1x04.mkv", 1, 4, None),
        ("Lantern Harbor - S04E00.mkv", 4, 0, None),
        ("Lantern Harbor - S04E00 - 400.mkv", 4, 0, None),
        ("Lantern Harbor.mkv", 4, 0, None),
    ] {
        assert_eq!(split_number(name, &show, season, episode), whole, "{name}");
    }
}

// ---- a season and no number --------------------------------------------------

const SEASON_TWO: [(i64, &str); 9] = [
    (1, "The Tide"),
    (2, "The Wall"),
    (3, "The Wall, Part 2"),
    (4, "Keeper's Oath"),
    (5, "Lantern"),
    (6, "Twins"),
    (7, "Twins"),
    (8, "1984"),
    (9, "Extended"),
];

fn named(path: &str, title: &str, season: i64) -> Result<i64, &'static str> {
    let mut parts: Vec<&str> = path.split('/').collect();
    let file_name = parts.pop().unwrap();
    let names =
        Names { folders: parts, file_name, parsed_title: title, titles: vec!["Lantern Harbor"], episode: 0, last: None };
    let list: Vec<_> = SEASON_TWO.iter().map(|(n, name)| (*n, name.to_string())).collect();
    by_name(&names, season, &list)
}

#[test]
fn an_exact_episode_name_is_that_episode() {
    for (path, episode) in [
        ("Lantern Harbor/Season 2/Lantern Harbor - The Wall.mkv", 2),
        ("Lantern Harbor/Season 2/Lantern Harbor - the wall.mkv", 2),
        ("Lantern Harbor/Season 2/Lantern Harbor S02 The Wall.mkv", 2),
        ("Lantern Harbor/Season 2/Lantern Harbor - Season 2 - The Wall.mkv", 2),
        ("Lantern.Harbor.S02/Lantern.Harbor.S02.The.Wall.1080p.WEB.x264-GRP.mkv", 2),
        ("Lantern Harbor/Season 2/[Grp] Lantern Harbor - The Wall [1080p].mkv", 2),
        ("Lantern Harbor (2019)/Season 2/Lantern Harbor (2019) - The Wall.mkv", 2),
        ("Lantern Harbor/Season 2/Lantern Harbor - The Wall, Part 2.mkv", 3),
        ("Lantern Harbor/Season 2/Lantern Harbor - Keepers Oath.mkv", 4),
        ("Lantern Harbor/Season 2/Lantern Harbor - Lantern.mkv", 5),
    ] {
        assert_eq!(named(path, "Lantern Harbor", 2), Ok(episode), "{path}");
    }
    // Named after the episode alone, which the parser takes for the show.
    assert_eq!(named("Lantern Harbor/Season 2/The Wall.mkv", "The Wall", 2), Ok(2));
}

#[test]
fn anything_less_than_an_exact_name_is_not_an_episode() {
    for path in [
        "Lantern Harbor/Season 2/Lantern Harbor - The Walls.mkv",
        "Lantern Harbor/Season 2/Lantern Harbor - Wall.mkv",
        "Lantern Harbor/Season 2/Lantern Harbor - The Wall Part 1.mkv",
        "Lantern Harbor/Season 2/Lantern Harbor - The Wall (2).mkv",
        "Lantern Harbor/Season 2/Lantern Harbor - The Wall (Commentary).mkv",
        "Lantern Harbor/Season 2/Lantern Harbor - The Wall 1080p Commentary.mkv",
        "Lantern Harbor/Season 2/Lantern Harbor - The Tide & The Wall.mkv",
        // Two episodes of that name; a number; a word for a kind of file.
        "Lantern Harbor/Season 2/Lantern Harbor - Twins.mkv",
        "Lantern Harbor/Season 2/Lantern Harbor - 1984.mkv",
        "Lantern Harbor/Season 2/Lantern Harbor - Extended.mkv",
        // The whole season, or only the show's name.
        "Lantern Harbor/Season 2/Lantern Harbor S02 Complete.mkv",
        "Lantern Harbor/Season 2/Lantern Harbor.mkv",
        // Something else of that name, or another season's.
        "Lantern Harbor/Season 2 Extras/Lantern Harbor - The Wall.mkv",
        "Lantern Harbor/Season 3/Lantern Harbor S02 - The Wall.mkv",
        "Lantern Harbor/Season 2/Lantern Harbor S03 - The Wall.mkv",
    ] {
        assert!(named(path, "Lantern Harbor", 2).is_err(), "{path}");
    }
}

/// Linked to its show with no episode number, as the old Skrin left it.
fn unnumbered(conn: &Connection, id: i64, path: &str, season: Option<i64>) {
    file(conn, id, path, season, 1, "title 100%");
    conn.execute("UPDATE media_files SET parsed_episode = NULL WHERE id = ?1", [id]).unwrap();
}

fn library_with_names() -> Connection {
    let conn = library(&[]);
    for (episode, name) in SEASON_TWO {
        conn.execute("INSERT INTO episodes (title_id, season, episode, name) VALUES (7, 2, ?1, ?2)", params![episode, name])
            .unwrap();
    }
    conn
}

#[test]
fn a_scan_repairs_a_library_with_episodes_that_have_no_number() {
    let mut conn = library_with_names();
    unnumbered(&conn, 1, "Lantern Harbor/Season 2/Lantern Harbor - The Wall.mkv", Some(2));
    unnumbered(&conn, 2, "Lantern Harbor/Season 2/Lantern Harbor - The Storm.mkv", Some(2));
    unnumbered(&conn, 3, "Lantern Harbor/Lantern Harbor - The Wall.mkv", None);
    file(&conn, 4, "Lantern Harbor/Season 2/Lantern Harbor S02E01.mkv", Some(2), 1, "title 100%");
    // Placed by a person where the name says nothing.
    unnumbered(&conn, 5, "Lantern Harbor/Season 2/Lantern Harbor - The Tide.mkv", Some(2));
    let by_hand = Placement { file_id: 5, season: Some(2), episode: Some(4), episode_last: None };
    placed(&mut conn, &[by_hand], Some("manual: placed")).unwrap();
    assert_eq!(on_the_page(&conn).len(), 2);

    settle_after_scan(&mut conn).unwrap();
    assert_eq!(at(&conn, 1), (Some(2), Some(2)));
    assert_eq!(at(&conn, 5), (Some(2), Some(4)));
    assert_eq!(on_the_page(&conn).len(), 3);
    assert_eq!(needs_attention(&conn), [2, 3]);
    assert!(state(&conn, 2).3.starts_with("episode not known: "));
    // Asked about once more, with the list fetched again; then a person is.
    assert_eq!(state(&conn, 2).0, "failed");
    matched(&mut conn, &[2], 7, Some(0.95), Some("title 100%")).unwrap();
    settle(&mut conn, Some(&[2]), When::Linked).unwrap();
    assert_eq!(state(&conn, 2).0, "unmatched");

    // Off the show, the name's own numbers are back.
    unlinked(&mut conn, &[1], "unlinked by hand").unwrap();
    assert_eq!(at(&conn, 1), (Some(2), None));
}

// ---- a list that grows -------------------------------------------------------

#[test]
fn a_file_past_the_end_is_placed_when_the_list_grows() {
    let mut conn = library(&seasons(&[12]));
    file(&conn, 1, "Lantern Harbor/Lantern Harbor - 13.mkv", None, 13, "title 100%");
    file(&conn, 2, "Lantern Harbor/Lantern Harbor - 40.mkv", None, 40, "title 100%");
    file(&conn, 3, "Lantern Harbor/Lantern Harbor - 14.mkv", None, 14, "manual: chosen");
    unnumbered(&conn, 4, "Lantern Harbor/Season 1/Lantern Harbor - The Storm.mkv", Some(1));
    settle(&mut conn, None, When::Linked).unwrap();
    assert_eq!(needs_attention(&conn), [1, 2, 3, 4]);

    // The same list: nothing is asked again and nothing is written.
    assert_eq!(settle_after_scan(&mut conn).unwrap(), Settled::default());

    conn.execute_batch(
        "INSERT INTO episodes (title_id, season, episode, name)
              VALUES (7, 1, 13, 'The Storm'), (7, 1, 14, 'The Calm')",
    )
    .unwrap();
    assert_eq!(settle_after_scan(&mut conn).unwrap().placed, [1, 4]);
    assert_eq!(at(&conn, 1), (Some(1), Some(13)));
    assert_eq!(state(&conn, 1).0, "matched");
    // Still past the end; and one a person linked is held for that person.
    assert_eq!(needs_attention(&conn), [2, 3]);
}

/// A scan reads the files of every show first; what a person does to one of
/// them before that show is written stands.
#[test]
fn what_a_person_decides_while_a_scan_settles_is_kept() {
    let mut conn = library(&seasons(&[24, 24]));
    for id in 1..=5 {
        file(&conn, id, &format!("Lantern Harbor/Lantern Harbor - {}.mkv", 29 + id), None, 29 + id, "title 100%");
    }
    let read = waiting_files(&conn, None).unwrap();
    placed(&mut conn, &[Placement { file_id: 1, season: Some(1), episode: Some(4), episode_last: None }], None).unwrap();
    unlinked(&mut conn, &[2], "unlinked by hand").unwrap();
    super::super::ignored(&mut conn, &[3]).unwrap();
    conn.execute("DELETE FROM media_files WHERE id = 4", []).unwrap();
    // Watched in an older copy of it: that comes back with the place, not after.
    conn.execute(
        "INSERT INTO watch_history (kind, provider, provider_id, season, episode, label, position_secs, completed, updated_at, profile_id)
         SELECT kind, provider, provider_id, 2, 10, 'x', 0, 1, 5000, 1 FROM titles WHERE kind = 'series'",
        [],
    )
    .unwrap();
    let done = settle_files(&mut conn, read, When::Scan).unwrap();
    assert_eq!(done, Settled { placed: vec![5], waiting: vec![] });
    let watched: i64 = conn
        .query_row("SELECT completed FROM playback_state WHERE file_id = 5 AND profile_id = 1", [], |r| r.get(0))
        .unwrap();
    assert_eq!(watched, 1);
    assert_eq!(at(&conn, 1), (Some(1), Some(4)));
    assert_eq!(state(&conn, 2).3, "unlinked by hand");
    assert_eq!(state(&conn, 3).0, "ignored");
    assert_eq!(at(&conn, 5), (Some(2), Some(10)));
    assert!(conn.is_autocommit());
}

/// An episode watched while it stood nowhere: ticked, it is the episode's tick,
/// and playing it on tells SIMKL and Trakt nothing.
#[test]
fn a_tick_goes_along_to_the_place_that_was_counted() {
    let mut conn = library(&seasons(&[24, 24]));
    for (key, value) in [("simkl_access_token", "a"), ("simkl_refresh_token", "r")] {
        crate::settings::store(&conn, key, value).unwrap();
    }
    file(&conn, 1, "Lantern Harbor/Lantern Harbor - 30.mkv", None, 30, "title 100%");
    conn.execute("INSERT INTO playback_state (file_id, position_secs, completed, updated_at, profile_id) VALUES (1, 0, 1, 5000, 1)", [])
        .unwrap();
    settle_after_scan(&mut conn).unwrap();
    let kept: (i64, i64, i64, i64) = conn
        .query_row("SELECT season, episode, completed, updated_at FROM watch_history WHERE profile_id = 1", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })
        .unwrap();
    assert_eq!(kept, (2, 6, 1, 5000));
    conn.execute("UPDATE playback_state SET position_secs = 60, updated_at = 9000 WHERE profile_id = 1", []).unwrap();
    assert_eq!(crate::history::remember(&conn, 1).unwrap(), 0);
    assert_eq!(crate::tracking::waiting_count(&conn, crate::tracking::SIMKL), 0);
}

#[test]
fn a_file_that_waits_for_a_list_is_left_alone_once_a_person_has_decided() {
    let mut conn = library(&seasons(&[12]));
    for id in 1..=2 {
        file(&conn, id, &format!("Lantern Harbor/Lantern Harbor - 13 v{id}.mkv"), None, 13, "title 100%");
    }
    settle(&mut conn, None, When::Linked).unwrap();
    super::super::ignored(&mut conn, &[1]).unwrap();
    unlinked(&mut conn, &[2], "unlinked by hand").unwrap();
    conn.execute("INSERT INTO episodes (title_id, season, episode) VALUES (7, 1, 13)", []).unwrap();
    assert_eq!(settle_after_scan(&mut conn).unwrap(), Settled::default());
    // And a show that is gone takes the wait with it.
    conn.execute("DELETE FROM titles WHERE id = 7", []).unwrap();
    assert_eq!(settle_after_scan(&mut conn).unwrap(), Settled::default());
}

// ---- a show in a Movies folder, and a name alone -------------------------------

/// Two seasons with names, and a special.
fn library_of_names() -> Connection {
    let conn = library(&[]);
    for (season, names) in [
        (0, &["Behind the Harbor"][..]),
        (1, &["Salt", "The Quiet Pier", "Two Bells", "Farewell"][..]),
        (2, &["The Lamp", "Farewell"][..]),
    ] {
        for (episode, name) in (1i64..).zip(names) {
            conn.execute(
                "INSERT INTO episodes (title_id, season, episode, name) VALUES (7, ?1, ?2, ?3)",
                params![season, episode, name],
            )
            .unwrap();
        }
    }
    conn
}

/// Just linked by the matcher, read as `kind`: `named` has no number.
fn read_as(conn: &Connection, id: i64, path: &str, kind: &str, episode: Option<i64>) {
    file(conn, id, path, None, 1, "title 100%");
    conn.execute(
        "UPDATE media_files SET parsed_kind = ?2, parsed_episode = ?3 WHERE id = ?1",
        params![id, kind, episode],
    )
    .unwrap();
}

#[test]
fn a_name_alone_is_the_one_episode_of_the_show_called_that() {
    let mut conn = library_of_names();
    for (id, name) in [
        (1, "The Quiet Pier"),
        (2, "Lantern Harbor - the lamp 1080p WEB-DL"),
        (3, "Behind the Harbor"),
        // In two seasons, in none, and only nearly.
        (4, "Farewell"),
        (5, "The Long Night"),
        (6, "The Quiet Pier Again"),
    ] {
        read_as(&conn, id, &format!("Lantern Harbor/{name}.mkv"), "named", None);
    }
    settle(&mut conn, Some(&[1, 2, 3, 4, 5, 6]), When::Linked).unwrap();
    assert_eq!(at(&conn, 1), (Some(1), Some(2)));
    assert_eq!(at(&conn, 2), (Some(2), Some(1)));
    assert_eq!(at(&conn, 3), (Some(0), Some(1)));
    assert_eq!(needs_attention(&conn), [4, 5, 6]);
    assert!(state(&conn, 4).3.contains("more than one episode"));
    assert!(state(&conn, 5).3.starts_with(EPISODE_UNKNOWN));
}

#[test]
fn a_run_of_numbers_with_the_episodes_names_is_the_show() {
    let mut conn = library_of_names();
    for (id, name) in [(1, "01 - Salt"), (2, "02 - The Quiet Pier"), (3, "03 - 2 Bells"), (4, "04. Farewell 1080p")] {
        read_as(&conn, id, &format!("Lantern Harbor/{name}.mkv"), "numbered", Some(id));
    }
    settle(&mut conn, Some(&[1, 2, 3, 4]), When::Linked).unwrap();
    // One name written another way does not hold back the folder.
    assert_eq!((1..=4).map(|id| at(&conn, id)).collect::<Vec<_>>(), (1..=4).map(|e| (Some(1), Some(e))).collect::<Vec<_>>());

    // Next week's, whose name the list has not got yet, in the same folder.
    conn.execute("INSERT INTO episodes (title_id, season, episode, name) VALUES (7, 1, 5, 'Episode 5')", []).unwrap();
    read_as(&conn, 5, "Lantern Harbor/05 - The Fog.mkv", "numbered", Some(5));
    settle(&mut conn, Some(&[5]), When::Linked).unwrap();
    assert_eq!(at(&conn, 5), (Some(1), Some(5)));
}

#[test]
fn a_run_of_numbers_with_other_names_is_not_the_show_of_that_name() {
    let mut conn = library_of_names();
    // A numbered collection of films, in a folder that a show is called too.
    for (id, name) in [(1, "01 - Lantern Bay"), (2, "02 - Return to the Pier"), (3, "03 - Two Bells")] {
        read_as(&conn, id, &format!("Lantern Harbor/{name}.mkv"), "numbered", Some(id));
    }
    // Numbers and nothing else say no more.
    for id in 4..=6 {
        read_as(&conn, id, &format!("Other/Lantern Harbor/0{}.mkv", id - 3), "numbered", Some(id - 3));
    }
    settle(&mut conn, Some(&[1, 2, 3, 4, 5, 6]), When::Linked).unwrap();
    assert_eq!(needs_attention(&conn), [1, 2, 3, 4, 5, 6]);
    assert!(state(&conn, 1).3.contains("their names are not those of"));
    // Still so at the next scan: nothing is placed by being asked again.
    settle_after_scan(&mut conn).unwrap();
    assert_eq!(needs_attention(&conn), [1, 2, 3, 4, 5, 6]);
}

#[test]
fn a_run_of_numbers_on_a_show_chosen_by_hand_is_not_questioned() {
    let mut conn = library_of_names();
    read_as(&conn, 1, "Lantern Harbor/02 - Another Name.mkv", "numbered", Some(2));
    conn.execute("UPDATE media_files SET match_reason = 'manual: Lantern Harbor' WHERE id = 1", []).unwrap();
    settle(&mut conn, Some(&[1]), When::Linked).unwrap();
    assert_eq!(at(&conn, 1), (Some(1), Some(2)));
}
