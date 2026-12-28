use super::*;
use std::sync::Mutex;

/// A library with one film in it (row 1, 100 bytes) and one outside, on a
/// real disk: `dir/lib/Film/Film.mkv` and `dir/loose/Other.mkv`.
struct Home {
    dir: PathBuf,
    db: Db,
}

impl Home {
    fn new(name: &str) -> Home {
        let dir = std::env::temp_dir().join(format!("skrin-by-hand-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let conn = Connection::open_in_memory().unwrap();
        crate::db::migrate(&conn).unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON; INSERT INTO profiles (id, name) VALUES (2, 'Other');").unwrap();
        let home = Home { dir, db: Db(Mutex::new(conn)) };
        home.write("lib/Film/Film.mkv", &[0; 100]);
        home.write("loose/Other.mkv", &[0; 50]);
        home.sql("INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, ?1, 'movies', 0)", &[&home.at("lib")]);
        home.add_file(1, "lib/Film/Film.mkv");
        home
    }

    fn at(&self, name: &str) -> String {
        name.split('/').fold(self.dir.clone(), |p, n| p.join(n)).to_string_lossy().into_owned()
    }

    fn write(&self, name: &str, bytes: &[u8]) -> String {
        let path = self.at(name);
        std::fs::create_dir_all(Path::new(&path).parent().unwrap()).unwrap();
        std::fs::write(&path, bytes).unwrap();
        path
    }

    fn sql(&self, sql: &str, args: &[&str]) {
        self.db.0.lock().unwrap().execute(sql, rusqlite::params_from_iter(args)).unwrap();
    }

    fn add_file(&self, id: i64, name: &str) {
        let path = self.at(name);
        let dir = folder_of(&path).unwrap();
        self.sql(
            &format!(
                "INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension, size_bytes,
                        modified_at, first_seen_at, last_seen_at)
                 VALUES ({id}, 1, ?1, ?2, ?3, 'mkv', 100, 0, 0, 0)"
            ),
            &[&path, &dir, file_name(&path)],
        );
    }

    /// As the player does: opened, shown, remembered.
    fn open(&self, film: &str, subtitle: &str) {
        let film = film_at(&self.db, &self.at(film), true).unwrap().unwrap();
        remember(&mut self.db.0.lock().unwrap(), &film, &self.at(subtitle), 1000).unwrap();
    }

    fn pick(&self, profile: i64, film: &str, picked: Option<&str>, instead: &str) {
        let film = film_at(&self.db, &self.at(film), false).unwrap().unwrap();
        let picked = picked.map(|p| self.at(p));
        crate::profiles::with(profile, || {
            choose(&mut self.db.0.lock().unwrap(), &film, picked.as_deref(), instead).unwrap()
        });
    }

    fn seen(&self, profile: i64, film: &str) -> ByHand {
        by_hand(&self.db, &self.at(film), Duration::from_secs(5), profile).unwrap()
    }

    /// The names listed, the chosen one marked.
    fn names(&self, profile: i64, film: &str) -> Vec<String> {
        let mark = |f: &HandFile| format!("{}{}", if f.chosen { "*" } else { "" }, file_name(&f.file.path));
        self.seen(profile, film).files.iter().map(mark).collect()
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

#[test]
fn a_file_opened_by_hand_is_there_next_time_for_everybody() {
    let home = Home::new("kept");
    home.write("elsewhere/words.fr.srt", b"x");
    assert_eq!(home.seen(1, "lib/Film/Film.mkv"), ByHand::default());
    home.open("lib/Film/Film.mkv", "elsewhere/words.fr.srt");
    assert_eq!(home.names(1, "lib/Film/Film.mkv"), ["*words.fr.srt"]);
    assert_eq!(home.names(2, "lib/Film/Film.mkv"), ["*words.fr.srt"]);
    assert_eq!(home.seen(1, "lib/Film/Film.mkv").files[0].file.language.as_deref(), Some("fr"));
    // Nobody else's film.
    assert_eq!(home.seen(1, "loose/Other.mkv"), ByHand::default());
}

#[test]
fn the_last_choice_wins_for_the_one_who_made_it() {
    let home = Home::new("last");
    home.write("a.srt", b"x");
    home.write("b.srt", b"x");
    let film = "lib/Film/Film.mkv";
    home.open(film, "a.srt");
    home.open(film, "b.srt");
    assert_eq!(home.names(1, film), ["*b.srt", "a.srt"]);

    // Off, or another track: theirs, and nobody else's.
    home.pick(2, film, None, "off");
    assert_eq!(home.names(2, film), ["b.srt", "a.srt"]);
    assert_eq!(home.seen(2, film).instead.as_deref(), Some("off"));
    assert_eq!(home.names(1, film), ["*b.srt", "a.srt"]);

    // The earlier one picked in the panel.
    home.pick(1, film, Some("a.srt"), "");
    assert_eq!(home.names(1, film), ["b.srt", "*a.srt"]);
    assert_eq!(home.seen(1, film).instead, None);

    // Opened by hand again: for everybody, and not listed twice.
    home.open(film, "b.srt");
    assert_eq!(home.names(1, film), ["*b.srt", "a.srt"]);
    assert_eq!(home.names(2, film), ["*b.srt", "a.srt"]);
}

#[test]
fn a_file_that_is_gone_is_left_out_and_no_older_one_steps_in() {
    let home = Home::new("gone");
    home.write("a.srt", b"x");
    let b = home.write("b.srt", b"x");
    let film = "lib/Film/Film.mkv";
    home.open(film, "a.srt");
    home.open(film, "b.srt");
    std::fs::rename(&b, home.at("c.srt")).unwrap();
    let seen = home.seen(1, film);
    assert!(!seen.late);
    assert_eq!(home.names(1, film), ["a.srt"]);
    // Back again, as a drive plugged in: remembered all the while.
    std::fs::rename(home.at("c.srt"), &b).unwrap();
    assert_eq!(home.names(1, film), ["*b.srt", "a.srt"]);
}

#[test]
fn a_drive_that_does_not_answer_is_not_waited_for() {
    let home = Home::new("asleep");
    let there = home.write("a.srt", b"x");
    let film = home.at("lib/Film/Film.mkv");
    let kept = |id, path: &str| Kept { id, film_path: film.clone(), path: path.into(), passed: false, instead: None };
    // A look at that path which does not come back, as on a silent share.
    let asleep = home.at("asleep.srt");
    let (release, held) = std::sync::mpsc::channel::<()>();
    let path = PathBuf::from(&asleep);
    let held = std::sync::Arc::new(Mutex::new(held));
    let stuck = std::thread::spawn(move || {
        patient(&path, Duration::from_millis(50), move || held.lock().unwrap().recv().is_ok())
    });
    stuck.join().unwrap();
    let started = std::time::Instant::now();
    let looks = look(&film, &[kept(1, &asleep), kept(2, &there)], Duration::from_millis(300));
    assert!(started.elapsed() < Duration::from_secs(3), "{:?}", started.elapsed());
    assert!(looks[0].is_none(), "not answered");
    assert_eq!(looks[1].as_ref().unwrap().as_ref().unwrap().path, there);
    release.send(()).unwrap();
}

#[test]
fn a_film_outside_the_library_is_known_by_path_and_size() {
    let home = Home::new("loose");
    home.write("a.srt", b"x");
    let film = "loose/Other.mkv";
    home.open(film, "a.srt");
    assert_eq!(home.names(1, film), ["*a.srt"]);
    home.pick(1, film, None, "always:dan");
    assert_eq!(home.seen(1, film).instead.as_deref(), Some("always:dan"));
    assert_eq!(home.names(2, film), ["*a.srt"]);
    // Another film under the same name.
    home.write(film, &[0; 51]);
    assert_eq!(home.seen(2, film), ByHand::default());
    home.write(film, &[0; 50]);
    // Its folder is added: the library's film has it, and keeps it by its row.
    home.sql(
        "INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension, size_bytes,
                modified_at, first_seen_at, last_seen_at) VALUES (7, 1, ?1, 'x', 'Other.mkv', 'mkv', 50, 0, 0, 0)",
        &[&home.at(film)],
    );
    assert_eq!(home.names(2, film), ["*a.srt"]);
    let row: i64 =
        home.db.0.lock().unwrap().query_row("SELECT media_file_id FROM subtitle_by_hand", [], |r| r.get(0)).unwrap();
    assert_eq!(row, 7);
}

#[test]
fn what_is_kept_has_an_end() {
    let home = Home::new("ends");
    let film = "lib/Film/Film.mkv";
    for n in 0..PER_FILM + 5 {
        home.open(film, &format!("{n}.srt"));
    }
    let count = |sql: &str| -> i64 { home.db.0.lock().unwrap().query_row(sql, [], |r| r.get(0)).unwrap() };
    assert_eq!(count("SELECT COUNT(*) FROM subtitle_by_hand"), PER_FILM + 1);
    // Taken out of the library: with the film's own row.
    home.pick(1, film, None, "off");
    home.sql("DELETE FROM media_files", &[]);
    assert_eq!(count("SELECT COUNT(*) FROM subtitle_by_hand"), 0);
    assert_eq!(count("SELECT COUNT(profile_id) FROM subtitle_passed_over"), 0, "every profile");
}

#[test]
fn a_moved_library_folder_takes_its_subtitle_files_along() {
    let home = Home::new("moved");
    home.write("lib/Words/far.srt", b"x");
    let outside = home.write("outside.srt", b"x");
    let film = "lib/Film/Film.mkv";
    home.open(film, "outside.srt");
    home.open(film, "lib/Words/far.srt");
    std::fs::rename(home.at("lib"), home.at("new")).unwrap();
    crate::following::move_root(&mut home.db.0.lock().unwrap(), 1, &home.at("new")).unwrap();
    let seen = home.seen(1, "new/Film/Film.mkv");
    let paths: Vec<&str> = seen.files.iter().map(|f| f.file.path.as_str()).collect();
    assert_eq!(paths, [home.at("new/Words/far.srt").as_str(), outside.as_str()]);
    assert!(seen.files[0].chosen);
}

#[test]
fn a_film_moved_with_its_subtitles_finds_them_and_two_rows_become_one() {
    let home = Home::new("followed");
    home.write("lib/Film/near.srt", b"x");
    home.write("shared.srt", b"x");
    let old = "lib/Film/Film.mkv";
    home.open(old, "shared.srt");
    home.open(old, "near.srt");
    home.open(old, "lib/Film/near.srt");
    home.pick(2, old, None, "off");
    std::fs::rename(home.at("lib/Film"), home.at("lib/Better")).unwrap();
    // The scan made a new row, and a file was opened for it before the two met.
    home.add_file(2, "lib/Better/Film.mkv");
    home.open("lib/Better/Film.mkv", "shared.srt");
    home.sql("UPDATE media_files SET missing = 1 WHERE id = 1", &[]);
    assert_eq!(crate::following::follow(&mut home.db.0.lock().unwrap(), &[2]).unwrap(), [1]);

    let names = home.names(1, "lib/Better/Film.mkv");
    assert_eq!(names.len(), 2, "{names:?}");
    assert!(names.iter().any(|n| n.ends_with("near.srt")) && names.iter().any(|n| n.ends_with("shared.srt")));
}

#[test]
fn chosen_on_the_titles_page_afterwards_is_the_later_choice() {
    let home = Home::new("page");
    home.write("a.srt", b"x");
    let film = "lib/Film/Film.mkv";
    home.open(film, "a.srt");
    {
        let conn = home.db.0.lock().unwrap();
        conn.execute_batch(
            "INSERT INTO titles (id, kind, provider, provider_id, title, fetched_at) VALUES (5, 'movie', 'tmdb', '1', 'Film', 0);
             UPDATE media_files SET title_id = 5;",
        )
        .unwrap();
        pass_over_title(&conn, 5).unwrap();
    }
    assert_eq!(home.names(1, film), ["a.srt"]);
    assert_eq!(home.names(2, film), ["*a.srt"]);
}

#[test]
fn what_is_opened_is_looked_at_first() {
    let home = Home::new("look");
    let film = home.at("lib/Film/Film.mkv");
    let look = |path: &str| look_at(path, &film);
    home.write("pair.sub", b"x");
    let index = home.write("pair.idx", b"id: en, index: 0\nid: fr, index: 1\n");
    let pair = look(&home.at("pair.sub")).unwrap();
    assert_eq!(pair.path, index);
    assert_eq!(pair.inside.len(), 2);
    // The `.idx` itself, as the folder browser and a drop of both hand it over.
    let started = std::time::Instant::now();
    assert_eq!(look(&index).unwrap().inside.len(), 2);
    assert!(started.elapsed() < Duration::from_millis(1500), "it waited for itself: {:?}", started.elapsed());
    let picture = home.write("photo.jpg", b"x");
    assert_eq!(look(&picture).unwrap_err(), "photo.jpg is not a subtitle file Skrin can open.");
    assert_eq!(look(&home.at("never.srt")).unwrap_err(), "never.srt is not there any more.");
}

#[test]
fn the_language_is_what_the_name_says() {
    let said = |film: &str, name: &str| {
        let file = as_opened(name, film);
        (file.language, file.forced)
    };
    assert_eq!(said("Film.mkv", "Film.da.forced.srt"), (Some("da".into()), true));
    assert_eq!(said("Show.S01E02.mkv", "other.s01e02.english.srt"), (Some("en".into()), false));
    assert_eq!(said("Film.mkv", "2_English.srt"), (Some("en".into()), false));
    assert_eq!(said("Film.mkv", "words.srt"), (None, false));
    // Named quite unlike the film, `da` is still where the language stands.
    assert_eq!(said("Clip.mkv", "words.da.srt"), (Some("da".into()), false));
    assert_eq!(said("Clip.mkv", "some.words.de.forced.srt"), (Some("de".into()), true));
    for title in ["do.it.srt", "way.to.go.no.srt", "Yes.Da.srt", "yes da.srt"] {
        assert_eq!(said("Clip.mkv", title), (None, false), "{title}");
    }
    // The title's own word is no language.
    assert_eq!(said("Italian Job.mkv", "the.italian.job.srt"), (None, false));
}

#[test]
fn a_path_moves_with_the_folder_it_is_in() {
    #[cfg(windows)]
    let cases = [
        (r"D:\Films", r"E:\Films", r"D:\Films\Subs\a.srt", Some(r"E:\Films\Subs\a.srt")),
        // As first start stored a folder, and in other capitals.
        (r"D:\/films", r"E:\F", r"D:\Films\a.srt", Some(r"E:\F\a.srt")),
        (r"D:\", r"E:\", r"D:\a.srt", Some(r"E:\a.srt")),
        (r"D:\Films", r"E:\Films", r"D:\Films 2\a.srt", None),
    ];
    #[cfg(not(windows))]
    let cases = [
        ("/mnt/films", "/media/films", "/mnt/films/Subs/a.srt", Some("/media/films/Subs/a.srt")),
        ("//mnt/films", "/media/films", "/mnt/films/a.srt", Some("/media/films/a.srt")),
        ("/mnt/films", "/media/films", "/mnt/films2/a.srt", None),
    ];
    for (was, now, path, want) in cases {
        assert_eq!(moved_with(was, now, path).as_deref(), want, "{path}");
    }
}

/// Version 48 adds its two tables and changes nothing that was there; stopped
/// halfway it leaves version 47, whole, and the next start does it.
#[test]
fn a_library_of_version_47_gains_two_tables_or_nothing() {
    let conn = Connection::open_in_memory().unwrap();
    for (index, sql) in crate::db::MIGRATIONS.iter().enumerate().take(47) {
        conn.execute_batch(sql).unwrap();
        conn.execute_batch(&format!("PRAGMA user_version={};", index + 1)).unwrap();
    }
    conn.execute_batch(
        "PRAGMA foreign_keys=ON;
         INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, '/m', 'movies', 0);
         INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension, size_bytes, modified_at,
                first_seen_at, last_seen_at) VALUES (1, 1, '/m/a.mkv', '/m', 'a.mkv', 'mkv', 1, 0, 0, 0);
         INSERT INTO subtitle_files (media_file_id, language, forced, path, fetched_at) VALUES (1, 'dan', 0, 's', 1);",
    )
    .unwrap();
    let schema = || -> Vec<String> {
        let mut stmt = conn.prepare("SELECT IFNULL(sql, name) FROM sqlite_master ORDER BY name").unwrap();
        let rows = stmt.query_map([], |r| r.get(0)).unwrap().collect::<rusqlite::Result<_>>().unwrap();
        rows
    };
    let before = schema();
    {
        let tx = conn.unchecked_transaction().unwrap();
        let half = crate::db::MIGRATIONS[47].split("CREATE TABLE subtitle_passed_over").next().unwrap();
        tx.execute_batch(half).unwrap();
    }
    assert_eq!(schema(), before);
    // This step alone: later ones may add columns to the tables above.
    conn.execute_batch(crate::db::MIGRATIONS[47]).unwrap();
    let after = schema();
    assert!(before.iter().all(|s| after.contains(s)), "nothing that was there changed");
    let new: Vec<&String> = after.iter().filter(|s| !before.contains(s)).collect();
    assert!(new.iter().all(|s| s.contains("subtitle_by_hand") || s.contains("subtitle_passed_over")), "{new:?}");
    let kept: i64 = conn.query_row("SELECT COUNT(*) FROM subtitle_files", [], |r| r.get(0)).unwrap();
    assert_eq!(kept, 1);
}
