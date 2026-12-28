//! The tests that keep one person's state out of another's: the SQL guard,
//! the v42 migration, and two profiles written through every writer.

use super::*;
use rusqlite::Connection;

// ---- the SQL guard -------------------------------------------------------------

/// Statements that may name a per-profile table without `profile_id`, each
/// marked in its SQL with `/* every profile: <reason> */`. A new one must be
/// added here, with its file, so it is never one by accident.
///
/// Out of the guard's sight: SQL built around a table name in a variable
/// (`following::carry_dir`, every profile by intent; `moving.rs` CHOSEN, which
/// adds `profile_id` for per-profile tables; `profiles::delete`). The
/// isolation tests below go through Move's and the deleting paths.
const EXCEPTIONS: [(&str, &str); 10] = [
    ("db.rs", "a clock fix"),
    ("db.rs", "a clock fix"),
    ("db.rs", "no copy keeps a sign-in"),
    ("history.rs", "the file changed, for everyone's tick"),
    ("history.rs", "lists them"),
    ("metadata.rs", "a title matched again is matched for all"),
    ("metadata.rs", "a title matched again is matched for all"),
    ("metadata.rs", "a title matched again is matched for all"),
    ("metadata.rs", "a title matched again is matched for all"),
    ("report.rs", "a report hides them all"),
];

/// Every string literal in `src`, raw or not, in order.
fn literals(src: &str) -> Vec<String> {
    literals_at(src).into_iter().map(|(_, s)| s).collect()
}

/// [`literals`] with where each starts.
fn literals_at(src: &str) -> Vec<(usize, String)> {
    let b = src.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'/' if b.get(i + 1) == Some(&b'/') => {
                while i < b.len() && b[i] != b'\n' {
                    i += 1;
                }
            }
            b'/' if b.get(i + 1) == Some(&b'*') => {
                i += 2;
                while i + 1 < b.len() && !(b[i] == b'*' && b[i + 1] == b'/') {
                    i += 1;
                }
                i += 2;
            }
            b'\'' => {
                // A char literal ('x', '\n', '"') or a lifetime ('a).
                if b.get(i + 1) == Some(&b'\\') {
                    i += 2;
                    while i < b.len() && b[i] != b'\'' {
                        i += 1;
                    }
                    i += 1;
                } else if b.get(i + 2) == Some(&b'\'') {
                    i += 3;
                } else {
                    i += 1;
                }
            }
            b'r' if (b.get(i + 1) == Some(&b'#') || b.get(i + 1) == Some(&b'"'))
                && (i == 0 || !(b[i - 1].is_ascii_alphanumeric() || b[i - 1] == b'_')) =>
            {
                let mut j = i + 1;
                let mut hashes = 0;
                while b.get(j) == Some(&b'#') {
                    hashes += 1;
                    j += 1;
                }
                if b.get(j) != Some(&b'"') {
                    i += 1;
                    continue;
                }
                let close = format!("\"{}", "#".repeat(hashes));
                let start = j + 1;
                let end = src[start..].find(&close).map_or(b.len(), |k| start + k);
                out.push((i, src[start..end].to_string()));
                i = end + close.len();
            }
            b'"' => {
                let start = i + 1;
                let mut j = start;
                while j < b.len() && b[j] != b'"' {
                    if b[j] == b'\\' {
                        j += 1;
                    }
                    j += 1;
                }
                out.push((i, src[start..j.min(b.len())].to_string()));
                i = j + 1;
            }
            _ => i += 1,
        }
    }
    out
}

fn names_word(text: &str, word: &str) -> bool {
    text.match_indices(word).any(|(at, _)| {
        let before = text[..at].chars().next_back();
        let after = text[at + word.len()..].chars().next();
        // A name in quotes ('profile_settings') is a value, not the table.
        let edge = |c: Option<char>| c.is_none_or(|c| !(c.is_ascii_alphanumeric() || c == '_' || c == '\''));
        edge(before) && edge(after)
    })
}

fn is_sql(text: &str) -> bool {
    let up = text.to_ascii_uppercase();
    ["SELECT ", "INSERT ", "UPDATE ", "DELETE ", " JOIN ", " FROM "].iter().any(|k| up.contains(k))
}

/// The source without its test module: fixtures there may leave the
/// column to its default (profile 1).
fn without_tests(src: &str) -> &str {
    let mut at = 0;
    while let Some(k) = src[at..].find("#[cfg(test)]") {
        let pos = at + k;
        let rest = src[pos + "#[cfg(test)]".len()..].trim_start();
        if rest.starts_with("mod ") {
            return &src[..pos];
        }
        at = pos + 1;
    }
    src
}

#[test]
fn every_query_on_a_per_profile_table_names_its_profile() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = Vec::new();
    let mut stack = vec![dir.clone()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).unwrap() {
            let p = e.unwrap().path();
            if p.is_dir() {
                stack.push(p);
            } else if p.extension().is_some_and(|x| x == "rs") {
                files.push(p);
            }
        }
    }
    files.sort();
    let mut missing = Vec::new();
    let mut excepted: Vec<(String, String)> = Vec::new();
    let mut seen = 0;
    for path in &files {
        let name = path.strip_prefix(&dir).unwrap().to_string_lossy().replace('\\', "/");
        if name == "profiles_tests.rs" {
            continue;
        }
        let src = std::fs::read_to_string(path).unwrap();
        let src = without_tests(&src);
        for (at, lit) in literals_at(src) {
            // The schema's own steps (`const SCHEMA_Vn`) ran long before profiles.
            if name == "db.rs" && src[at.saturating_sub(40)..at].contains("const SCHEMA_V") {
                continue;
            }
            if !is_sql(&lit) || !TABLES.iter().any(|t| names_word(&lit, t)) {
                continue;
            }
            seen += 1;
            if let Some(at) = lit.find("/* every profile: ") {
                let reason = &lit[at + 18..];
                let reason = reason[..reason.find(" */").unwrap_or(reason.len())].to_string();
                excepted.push((name.clone(), reason));
            } else if !names_word(&lit, "profile_id") {
                missing.push(format!("{name}: {}", lit.split_whitespace().collect::<Vec<_>>().join(" ")));
            }
        }
    }
    assert!(seen >= 60, "the guard found only {seen} statements; is it reading the sources?");
    assert!(missing.is_empty(), "queries on a per-profile table without profile_id:\n{}", missing.join("\n"));
    let mut listed: Vec<(String, String)> = EXCEPTIONS
        .iter()
        .map(|(f, r)| (f.to_string(), r.to_string()))
        .collect();
    listed.sort();
    excepted.sort();
    assert_eq!(excepted, listed, "every-profile statements and EXCEPTIONS disagree");
}

#[test]
fn the_guard_reads_strings_as_rust_does() {
    let src = "let a = \"SELECT 1 FROM my_list\"; // \"not this\"\nlet c = '\"'; let r = r#\"x \"y\" z\"#;";
    assert_eq!(literals(src), vec!["SELECT 1 FROM my_list", "x \"y\" z"]);
    assert!(names_word("FROM my_list e", "my_list"));
    assert!(!names_word("FROM my_list_new", "my_list"));
}

// ---- fixtures ------------------------------------------------------------------

/// A library at the current schema with a film, two episodes of a show and a
/// video, and a second profile.
fn library() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
    crate::db::migrate(&conn).unwrap();
    conn.execute_batch(
        "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'C:/m', 'movies', 0), (2, 'C:/v', 'videos', 0);
         INSERT INTO titles (id, kind, provider, provider_id, imdb_id, tmdb_id, title, fetched_at)
              VALUES (1, 'movie', 'tmdb', '603', 'tt0000603', '603', 'Example Film', 0),
                     (2, 'series', 'tmdb', '9001', 'tt9000001', '9001', 'Example Show', 0);
         INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                 size_bytes, modified_at, first_seen_at, last_seen_at, match_status,
                 title_id, parsed_title, parsed_season, parsed_episode)
              VALUES (1, 1, 'C:/m/film.mkv', 'C:/m', 'film.mkv', 'mkv', 1, 0, 0, 0, 'matched', 1, 'Example Film', NULL, NULL),
                     (2, 1, 'C:/m/s01e01.mkv', 'C:/m', 's01e01.mkv', 'mkv', 1, 0, 0, 0, 'matched', 2, 'Example Show', 1, 1),
                     (3, 1, 'C:/m/s01e02.mkv', 'C:/m', 's01e02.mkv', 'mkv', 1, 0, 0, 0, 'matched', 2, 'Example Show', 1, 2),
                     (4, 2, 'C:/v/clip.mkv', 'C:/v', 'clip.mkv', 'mkv', 1, 0, 0, 0, 'video', NULL, NULL, NULL, NULL);",
    )
    .unwrap();
    add(&conn, "Second", None, false).unwrap();
    conn
}

fn count(conn: &Connection, table: &str, profile: i64) -> i64 {
    conn.query_row(&format!("SELECT COUNT(*) FROM {table} WHERE profile_id = ?1"), [profile], |r| r.get(0))
        .unwrap()
}

fn prefs(lang: &str) -> crate::playback::TitlePrefs {
    crate::playback::TitlePrefs {
        audio_lang: Some(lang.into()),
        sub_lang: Some(lang.into()),
        sub_enabled: true,
        sub2_lang: None,
        chosen: true,
    }
}

/// Everything a person does, through the writers the commands use.
fn live_a_little(conn: &Connection) {
    use crate::playback as pb;
    // SIMKL connected on this profile, so finishing queues a send.
    crate::settings::store(conn, "simkl_access_token", "a").unwrap();
    crate::settings::store(conn, "simkl_refresh_token", "r").unwrap();
    crate::settings::store(conn, "lang_audio", "dan").unwrap();
    pb::store_progress(conn, 1, 600.0, Some(6000.0), false, 100).unwrap();
    crate::history::remember(conn, 1).unwrap();
    pb::store_progress(conn, 2, 1500.0, Some(1500.0), true, 110).unwrap();
    crate::history::remember(conn, 2).unwrap();
    pb::store_progress(conn, 4, 90.0, Some(900.0), false, 120).unwrap();
    pb::store_loose(conn, "D:/elsewhere.mkv", 5, 60.0, Some(600.0), false, 130).unwrap();
    pb::dismiss(conn, 2, 140).unwrap();
    crate::videos::dismiss_dir(conn, 4).unwrap();
    pb::store_title_prefs(conn, 1, &prefs("dan")).unwrap();
    crate::videos::store_prefs(conn, 4, &prefs("dan")).unwrap();
    crate::my_list::set(conn, 1, true, 150).unwrap();
    // The file opened by hand is the house's; not wanting it is one's own.
    conn.execute(
        "INSERT INTO subtitle_by_hand (media_file_id, film_path, film_size, path, opened_at)
         VALUES (1, 'C:/m/film.mkv', 1, 'C:/s/a.srt', 1)",
        [],
    )
    .unwrap();
    crate::subtitle_by_hand::pass_over_title(conn, 1).unwrap();
    let list = crate::playlists::create(conn, "Evening").unwrap();
    crate::playlists::add(
        conn,
        list,
        &[crate::playlists::NewItem { path: "C:/m/film.mkv".into(), file_id: Some(1) }],
    )
    .unwrap();
}

/// What a person sees, through the readers the commands use.
fn seen(conn: &Connection) -> Vec<String> {
    use crate::playback as pb;
    let mut out = Vec::new();
    for f in 1..=4 {
        let own: Option<(f64, i64)> = conn
            .query_row(
                "SELECT position_secs, completed FROM playback_state WHERE file_id = ?1 AND profile_id = ?2",
                [f, current()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .unwrap();
        if let Some(s) = own {
            out.push(format!("progress {f}: {s:?}"));
        }
    }
    for s in pb::last_watched_per_series(conn).unwrap() {
        out.push(format!("next up from {s:?}"));
    }
    if let Some(p) = pb::loose_progress(conn, "D:/elsewhere.mkv", 5).unwrap() {
        out.push(format!("loose {}", p.position_secs));
    }
    if pb::title_prefs_of(conn, 1).unwrap().chosen {
        out.push("title prefs".into());
    }
    if crate::videos::prefs_for(conn, 4).unwrap().chosen {
        out.push("video prefs".into());
    }
    let frames = std::path::Path::new("");
    for v in crate::videos::continue_items(conn, frames, 0.0).unwrap() {
        out.push(format!("video card {}", v.file_id));
    }
    for e in crate::my_list::read(conn).unwrap() {
        out.push(format!("my list {}", e.title_id));
    }
    for p in crate::playlists::summaries(conn, "", frames).unwrap() {
        out.push(format!("playlist {}", p.name));
    }
    out.extend(crate::playlists::entries(conn, 1, "", frames).unwrap().iter().map(|_| "an entry".to_string()));
    for w in crate::tracking::waiting(conn, "simkl", 100).unwrap() {
        out.push(format!("outbox {w:?}"));
    }
    for f in crate::tracking::finished_history(conn).unwrap() {
        out.push(format!("history {f:?}"));
    }
    for key in ["lang_audio", "simkl_access_token"] {
        if let Some(v) = crate::settings::setting(conn, key) {
            out.push(format!("{key}={v}"));
        }
    }
    out
}

// ---- two profiles --------------------------------------------------------------

#[test]
fn what_one_profile_does_the_other_never_sees() {
    let conn = library();
    with(2, || live_a_little(&conn));

    // Every per-profile table got rows, all of them profile 2's.
    for table in TABLES {
        if table == "watch_time" {
            continue; // a child's with a limit only: its own test below
        }
        assert!(count(&conn, table, 2) > 0, "{table}: nothing written for profile 2");
        assert_eq!(count(&conn, table, 1), 0, "{table}: profile 2's write landed in profile 1");
    }
    let seen_by_2 = with(2, || seen(&conn));
    assert!(seen_by_2.len() >= 12, "profile 2 should see its own state: {seen_by_2:?}");
    assert_eq!(with(1, || seen(&conn)), Vec::<String>::new());
    // Move's file keeps each person's apart (FORMAT 2).
    let moved = crate::moving::export(&conn).unwrap();
    let mine = moved.profiles.iter().find(|p| p.name.is_empty()).unwrap();
    assert!(mine.history.is_empty() && mine.playlists.is_empty());
    assert!(mine.chosen["my_list"].as_array().unwrap().is_empty());
    assert!(!mine.settings.contains_key("lang_audio"));
    let theirs = moved.profiles.iter().find(|p| p.name == "Second").unwrap();
    assert!(!theirs.history.is_empty() && theirs.playlists.len() == 1);
    assert_eq!(theirs.settings["lang_audio"], "dan");
    assert!(moved.history.is_empty() && !moved.chosen.contains_key("my_list"));

    // And the other way round: profile 1's life leaves profile 2's as it was.
    with(1, || live_a_little(&conn));
    assert_eq!(with(2, || seen(&conn)), seen_by_2);
}

#[test]
fn a_playlist_item_of_another_profile_cannot_be_touched() {
    let conn = library();
    let list = with(2, || crate::playlists::create(&conn, "Theirs").unwrap());
    with(2, || {
        crate::playlists::add(&conn, list, &[crate::playlists::NewItem { path: "C:/x.mkv".into(), file_id: None }])
            .unwrap()
    });
    let item: i64 = conn.query_row("SELECT id FROM playlist_items", [], |r| r.get(0)).unwrap();
    with(1, || {
        assert!(crate::playlists::add(&conn, list, &[]).is_err());
        crate::playlists::remove(&conn, item).unwrap();
        crate::playlists::shift(&conn, item, true).unwrap();
        assert!(crate::playlists::entries(&conn, list, "", std::path::Path::new("")).unwrap().is_empty());
    });
    let left: i64 = conn.query_row("SELECT COUNT(*) FROM playlist_items", [], |r| r.get(0)).unwrap();
    assert_eq!(left, 1);
}

#[test]
fn matching_again_restores_every_profiles_history() {
    let conn = library();
    with(2, || {
        crate::playback::store_progress(&conn, 1, 700.0, Some(6000.0), false, 100).unwrap();
        crate::history::remember(&conn, 1).unwrap();
    });
    // The file is scanned again under a new row and matched while profile 1
    // is the current one: profile 2's history still comes back to it.
    conn.execute_batch(
        "INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                 size_bytes, modified_at, first_seen_at, last_seen_at, match_status, title_id)
              VALUES (9, 1, 'C:/m/film.copy.mkv', 'C:/m', 'film.copy.mkv', 'mkv', 1, 0, 0, 0, 'matched', 1);",
    )
    .unwrap();
    with(1, || crate::history::restore(&conn, &[9]).unwrap());
    assert_eq!(count(&conn, "playback_state", 1), 0);
    let pos: f64 = conn
        .query_row("SELECT position_secs FROM playback_state WHERE file_id = 9 AND profile_id = 2", [], |r| r.get(0))
        .unwrap();
    assert_eq!(pos, 700.0);
}

#[test]
fn deleting_a_profile_takes_only_its_own() {
    let conn = library();
    with(2, || live_a_little(&conn));
    with(1, || live_a_little(&conn));
    let before: Vec<i64> = TABLES.iter().map(|t| count(&conn, t, 1)).collect();
    delete(&conn, 2).unwrap();
    for t in TABLES {
        assert_eq!(count(&conn, t, 2), 0, "{t} kept a deleted profile's rows");
    }
    assert_eq!(TABLES.iter().map(|t| count(&conn, t, 1)).collect::<Vec<_>>(), before);
    let items: i64 = conn.query_row("SELECT COUNT(*) FROM playlist_items", [], |r| r.get(0)).unwrap();
    assert_eq!(items, 1, "only profile 1's playlist item stays");
    assert_eq!(delete(&conn, 1).unwrap_err(), "The last profile cannot be deleted");
}

#[test]
fn profiles_are_added_renamed_and_chosen() {
    let conn = library();
    assert!(add(&conn, "second", None, false).is_err(), "a name is not taken twice");
    assert!(add(&conn, "  ", None, false).is_err());
    let kid = add(&conn, "Kid", Some(3), true).unwrap();
    assert!(kid.is_child && kid.uid.len() == 32 && kid.sort == 2);
    rename(&conn, 1, "Grown-up").unwrap();
    let names: Vec<String> = list(&conn).unwrap().into_iter().map(|p| p.name).collect();
    assert_eq!(names, ["Grown-up", "Second", "Kid"]);
    assert!(set_current(&conn, 99).is_err());
}

// ---- settings ------------------------------------------------------------------

#[test]
fn a_persons_setting_is_theirs_and_falls_back_to_the_households() {
    let conn = library();
    // A household value written before profiles (or by hand) is read by all
    // until a profile has its own.
    conn.execute("INSERT INTO settings (key, value) VALUES ('lang_subs', 'eng')", []).unwrap();
    with(2, || crate::settings::store(&conn, "lang_subs", "dan").unwrap());
    assert_eq!(with(1, || crate::settings::setting(&conn, "lang_subs")).as_deref(), Some("eng"));
    assert_eq!(with(2, || crate::settings::setting(&conn, "lang_subs")).as_deref(), Some("dan"));
    with(2, || crate::settings::clear(&conn, "lang_subs").unwrap());
    assert_eq!(with(2, || crate::settings::setting(&conn, "lang_subs")).as_deref(), Some("eng"));
    // The household's stay the household's.
    with(2, || crate::settings::store(&conn, "look", "light").unwrap());
    assert_eq!(with(1, || crate::settings::setting(&conn, "look")).as_deref(), Some("light"));
    assert!(crate::settings::is_profile_key("trakt_access_expires_at"));
    assert!(!crate::settings::is_profile_key("trakt_client_id"));
}

#[test]
fn the_frontends_list_of_a_persons_settings_is_the_same() {
    let ts = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/settings/profileKeys.ts"),
    )
    .unwrap();
    // Only the code: its comments have apostrophes.
    let code: Vec<&str> = ts.lines().filter(|l| !l.trim_start().starts_with(['/', '*'])).collect();
    let mut found: Vec<String> = literals(&code.join("\n").replace('\'', "\""))
        .into_iter()
        .filter(|l| !l.is_empty() && l.chars().all(|c| c.is_ascii_lowercase() || c == '_') && !l.ends_with('_'))
        .collect();
    found.sort();
    let mut want: Vec<String> =
        crate::settings::PROFILE_KEYS.iter().chain(crate::settings::APP_IDS.iter()).map(|k| k.to_string()).collect();
    want.sort();
    assert_eq!(found, want);
}

// ---- the migration -------------------------------------------------------------

/// A library as v41 left it, with rows in every table that has a state.
fn v41_library(dir: &std::path::Path) -> std::path::PathBuf {
    let path = dir.join("library.db");
    let conn = Connection::open(&path).unwrap();
    conn.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
    for (index, sql) in crate::db::MIGRATIONS.iter().enumerate().take(41) {
        conn.execute_batch(sql).unwrap();
        conn.execute_batch(&format!("PRAGMA user_version={};", index + 1)).unwrap();
    }
    conn.execute_batch(
        "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'C:/m', 'movies', 0);
         INSERT INTO titles (id, kind, provider, provider_id, imdb_id, tmdb_id, title, fetched_at)
              VALUES (1, 'movie', 'tmdb', '603', 'tt0000603', '603', 'Example Film', 0);
         INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                 size_bytes, modified_at, first_seen_at, last_seen_at, match_status, title_id)
              VALUES (1, 1, 'C:/m/film.mkv', 'C:/m', 'film.mkv', 'mkv', 1, 0, 0, 0, 'matched', 1),
                     (2, 1, 'C:/m/other.mkv', 'C:/m', 'other.mkv', 'mkv', 1, 0, 0, 0, 'matched', 1);
         INSERT INTO playback_state (file_id, position_secs, duration_secs, completed, updated_at, fraction, old_copy_secs)
              VALUES (1, 10, 100, 0, 5, 0.1, NULL), (2, 0, 90, 1, 6, NULL, 88);
         INSERT INTO watch_history (kind, provider, provider_id, position_secs, completed, updated_at)
              VALUES ('movie', 'tmdb', '603', 10, 0, 5);
         INSERT INTO loose_playback (path, size, position_secs, completed, updated_at) VALUES ('D:/a.mkv', 1, 3, 0, 1);
         INSERT INTO continue_dismissed (title_id, dismissed_at) VALUES (1, 7);
         INSERT INTO video_dismissed (dir, dismissed_at) VALUES ('C:/v', 7);
         INSERT INTO title_prefs (title_id, audio_lang, updated_at, sub2_lang) VALUES (1, 'dan', 1, 'eng');
         INSERT INTO video_prefs (dir, audio_lang, updated_at) VALUES ('C:/v', 'dan', 1);
         INSERT INTO my_list (kind, provider, provider_id, added_at) VALUES ('movie', 'tmdb', '603', 2);
         INSERT INTO playlists (id, name, created_at, updated_at, shuffle) VALUES (1, 'P', 0, 0, 1);
         INSERT INTO playlist_items (playlist_id, position, file_id, path) VALUES (1, 0, 1, 'C:/m/film.mkv');
         INSERT INTO watch_outbox (service, key, kind, watched_at, queued_at) VALUES ('simkl', 'k', 'movie', 1, 1);
         INSERT INTO settings (key, value) VALUES
              ('lang_audio', 'dan'), ('volume', '80'), ('simkl_access_token', 'a'),
              ('simkl_access_expires_at', '9'), ('trakt_user', 'u'), ('simkl_client_id', 'app'),
              ('look', 'light'), ('audio_device', 'x');",
    )
    .unwrap();
    path
}

const COUNTED: [&str; 12] = [
    "playback_state", "watch_history", "loose_playback", "continue_dismissed", "video_dismissed",
    "title_prefs", "video_prefs", "my_list", "playlists", "playlist_items", "watch_outbox", "media_files",
];

fn counts(conn: &Connection) -> Vec<i64> {
    COUNTED
        .iter()
        .map(|t| conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0)).unwrap())
        .collect()
}

#[test]
fn v41_becomes_v42_with_every_row_in_profile_one() {
    let dir = std::env::temp_dir().join(format!("skrin-v42-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = v41_library(&dir);
    let before = counts(&Connection::open(&path).unwrap());
    assert!(before.iter().all(|n| *n > 0), "the fixture fills every table: {before:?}");
    let snapshot: (f64, Option<f64>, Option<f64>) = Connection::open(&path)
        .unwrap()
        .query_row("SELECT position_secs, fraction, old_copy_secs FROM playback_state WHERE file_id = 1", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .unwrap();

    let conn = crate::db::open(&path).unwrap();
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
    assert_eq!(version, crate::db::SCHEMA_VERSION);
    assert_eq!(counts(&conn), before, "row counts changed");
    for t in TABLES.iter().filter(|t| !t.starts_with("profile_") && **t != "watch_time") {
        let other: i64 =
            conn.query_row(&format!("SELECT COUNT(*) FROM {t} WHERE profile_id <> 1"), [], |r| r.get(0)).unwrap();
        assert_eq!(other, 0, "{t}");
    }
    let after: (f64, Option<f64>, Option<f64>) = conn
        .query_row(
            "SELECT position_secs, fraction, old_copy_secs FROM playback_state WHERE file_id = 1 AND profile_id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!(after, snapshot);
    let shuffle: i64 = conn.query_row("SELECT shuffle FROM playlists WHERE id = 1", [], |r| r.get(0)).unwrap();
    assert_eq!(shuffle, 1);

    // One unnamed profile, current.
    let profiles = list(&conn).unwrap();
    assert_eq!(profiles.len(), 1);
    assert_eq!((profiles[0].id, profiles[0].name.as_str()), (1, ""));
    assert_eq!(profiles[0].uid.len(), 32);

    // A person's settings moved; the household's and the computer's stayed.
    let moved: Vec<String> = {
        let mut s = conn.prepare("SELECT key FROM profile_settings WHERE profile_id = 1 ORDER BY key").unwrap();
        s.query_map([], |r| r.get(0)).unwrap().collect::<rusqlite::Result<_>>().unwrap()
    };
    assert_eq!(moved, ["lang_audio", "simkl_access_expires_at", "simkl_access_token", "trakt_user", "volume"]);
    let kept: Vec<String> = {
        let mut s = conn.prepare("SELECT key FROM settings ORDER BY key").unwrap();
        s.query_map([], |r| r.get(0)).unwrap().collect::<rusqlite::Result<_>>().unwrap()
    };
    for k in ["audio_device", "look", "simkl_client_id"] {
        assert!(kept.iter().any(|x| x == k), "{k} should stay the household's");
    }
    with(1, || assert_eq!(crate::settings::setting(&conn, "volume").as_deref(), Some("80")));
    // The migration's rule and the code's are the same rule.
    for k in &moved {
        assert!(crate::settings::is_profile_key(k), "{k}");
    }
    for k in &kept {
        assert!(!crate::settings::is_profile_key(k), "{k}");
    }

    // The safety copy was made, from v41.
    let backups: Vec<_> = std::fs::read_dir(dir.join(crate::db::BACKUP_DIR)).unwrap().collect();
    assert_eq!(backups.len(), 1);
    let copy = Connection::open(backups[0].as_ref().unwrap().path()).unwrap();
    let copy_version: i64 = copy.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
    assert_eq!(copy_version, 41);

    // A second open is a no-op: nothing migrates, nothing is copied again.
    drop(conn);
    let schema = |c: &Connection| -> Vec<String> {
        let mut s = c.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name").unwrap();
        s.query_map([], |r| r.get(0)).unwrap().collect::<rusqlite::Result<_>>().unwrap()
    };
    let first = schema(&Connection::open(&path).unwrap());
    let again = crate::db::open(&path).unwrap();
    assert_eq!(schema(&again), first);
    assert_eq!(counts(&again), before);
    let profiles_again: i64 = again.query_row("SELECT COUNT(*) FROM profiles", [], |r| r.get(0)).unwrap();
    assert_eq!(profiles_again, 1);
    assert_eq!(std::fs::read_dir(dir.join(crate::db::BACKUP_DIR)).unwrap().count(), 1);
    drop(again);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_v41_build_refuses_a_v42_library() {
    // What a v41 build does with this file is today's downgrade rule: it
    // sees a newer version and changes nothing (db.rs `TooNew`). Shown with
    // this build's own check one version up, as the v41 build's is the same
    // code with 41.
    let conn = Connection::open_in_memory().unwrap();
    crate::db::migrate(&conn).unwrap();
    conn.execute_batch(&format!("PRAGMA user_version={};", crate::db::SCHEMA_VERSION + 1)).unwrap();
    assert!(matches!(crate::db::migrate(&conn), Err(crate::db::DbError::TooNew { .. })));
}

#[test]
fn update_changes_colour_and_child_only_where_asked() {
    let conn = library();
    let p = crate::profiles::add(&conn, "Kid", Some(2), false).unwrap();
    crate::profiles::update(&conn, p.id, Some(5), None).unwrap();
    let got = crate::profiles::list(&conn).unwrap().into_iter().find(|x| x.id == p.id).unwrap();
    assert_eq!((got.colour, got.is_child), (Some(5), false));
    crate::profiles::update(&conn, p.id, None, Some(true)).unwrap();
    let got = crate::profiles::list(&conn).unwrap().into_iter().find(|x| x.id == p.id).unwrap();
    assert_eq!((got.colour, got.is_child), (Some(5), true));
    assert!(crate::profiles::update(&conn, 999, Some(1), None).is_err());
}

// ---- a child's rules, watch time, accounts (round 17 B2) -----------------------

#[test]
fn the_watch_day_changes_at_four_in_the_morning_local() {
    // 2026-12-06 00:00 UTC, as seen one hour east of UTC.
    let midnight_utc = 1_796_515_200;
    let east = 3600;
    // 03:59 local on the 6th: still the 5th's day.
    assert_eq!(watch_day(midnight_utc + 3600 * 2 + 59 * 60, east), "2026-12-05");
    // 04:00 local on the 6th: the 6th.
    assert_eq!(watch_day(midnight_utc + 3600 * 3, east), "2026-12-06");
    // Late on the 6th, past local midnight: still the 6th.
    assert_eq!(watch_day(midnight_utc + 3600 * 24 + 1800, east), "2026-12-06");
    // West of UTC, the other way.
    assert_eq!(watch_day(midnight_utc + 3600 * 8, -5 * 3600), "2026-12-05");
    assert_eq!(watch_day(midnight_utc + 3600 * 9, -5 * 3600), "2026-12-06");
}

#[test]
fn watch_time_counts_for_a_child_with_a_limit_and_the_pin_gives_thirty_minutes() {
    let conn = library();
    let kid = add(&conn, "Kid", None, true).unwrap();
    let day = "2026-12-06";
    // No limit: nothing counted, nothing to say.
    assert_eq!(add_watch(&conn, kid.id, day, 60.0).unwrap(), WatchLeft { limit_mins: None, left_secs: None });
    set_rules(&conn, kid.id, None, Some(40)).unwrap();
    assert_eq!(watch_left(&conn, kid.id, day).unwrap().left_secs, Some(2400.0));
    for _ in 0..4 {
        add_watch(&conn, kid.id, day, 600.0).unwrap();
    }
    assert_eq!(watch_left(&conn, kid.id, day).unwrap().left_secs, Some(0.0));
    // The next day starts again.
    assert_eq!(watch_left(&conn, kid.id, "2026-12-07").unwrap().left_secs, Some(2400.0));
    // The PIN: thirty more minutes today.
    assert_eq!(extend_watch(&conn, kid.id, day).unwrap().left_secs, Some(1800.0));
    // A grown-up never has a limit, even with minutes kept.
    conn.execute("UPDATE profiles SET daily_minutes = 10 WHERE id = 1", []).unwrap();
    assert_eq!(watch_left(&conn, 1, day).unwrap().limit_mins, None);
    // One report never counts more than ten minutes (a clock jump).
    let other = add(&conn, "Other", None, true).unwrap();
    set_rules(&conn, other.id, None, Some(60)).unwrap();
    assert_eq!(add_watch(&conn, other.id, day, 99_999.0).unwrap().left_secs, Some(3000.0));
}

#[test]
fn a_child_starts_with_every_film_and_show_folder_and_no_videos_folder() {
    let conn = library();
    let kid = add(&conn, "Kid", None, true).unwrap();
    assert_eq!(roots(&conn, kid.id).unwrap(), vec![1]);
    assert!(roots(&conn, 1).unwrap().is_empty(), "a grown-up has no folder rule");
    set_roots(&conn, kid.id, &[1, 2, 99]).unwrap();
    assert_eq!(roots(&conn, kid.id).unwrap(), vec![1, 2], "a folder not in the library is left out");
    set_rules(&conn, kid.id, Some(" 11 "), Some(0)).unwrap();
    let k = list(&conn).unwrap().into_iter().find(|p| p.id == kid.id).unwrap();
    assert_eq!((k.rating_ceiling.as_deref(), k.daily_minutes), (Some("11"), None));
}

#[test]
fn no_folders_stays_empty_after_an_update_and_a_new_root() {
    let conn = library();
    let kid = add(&conn, "Kid", None, true).unwrap().id;
    set_roots(&conn, kid, &[]).unwrap();
    conn.execute("INSERT INTO library_roots (path, kind, added_at) VALUES ('C:/new', 'movies', 0)", []).unwrap();
    update(&conn, kid, Some(2), Some(true)).unwrap();
    assert!(roots(&conn, kid).unwrap().is_empty());
    with(kid, || {
        assert!(crate::playback::first_unwatched(&conn, 2).unwrap().is_none());
        assert!(crate::metadata::episodes_for(&conn, "", 2).unwrap().is_empty());
    });
    with(1, || assert!(crate::playback::first_unwatched(&conn, 2).unwrap().is_some()));
}

#[test]
fn a_split_show_uses_allowed_files_before_ranking_and_stepping() {
    use crate::playback::{adjacent_episode, continue_list, first_unwatched};
    let conn = library();
    let kid = add(&conn, "Kid", None, true).unwrap().id;
    // Episode two and a larger copy of episode one are in a newly added folder.
    conn.execute_batch(
        "INSERT INTO library_roots (id, path, kind, added_at) VALUES (3, 'C:/other', 'tv', 0);
         UPDATE media_files SET root_id = 3, path = 'C:/other/2.mkv', parent_dir = 'C:/other' WHERE id = 3;
         INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension, size_bytes,
             modified_at, first_seen_at, last_seen_at, match_status, title_id, parsed_season, parsed_episode)
         VALUES (5, 1, 'C:/m/3.mkv', 'C:/m', '3.mkv', 'mkv', 1, 0, 0, 0, 'matched', 2, 1, 3),
                (6, 3, 'C:/other/1.mkv', 'C:/other', '1.mkv', 'mkv', 100, 0, 0, 0, 'matched', 2, 1, 1);"
    ).unwrap();
    conn.execute(
        "INSERT INTO playback_state (profile_id, file_id, position_secs, duration_secs, completed, updated_at)
         VALUES (?1, 2, 0, 900, 1, 10), (?1, 3, 500, 900, 0, 20), (?1, 6, 100, 900, 0, 30),
                (?1, 4, 300, 900, 0, 40)",
        [kid],
    ).unwrap();
    with(kid, || {
        let episodes = crate::metadata::episodes_for(&conn, "", 2).unwrap();
        assert_eq!(episodes.iter().map(|e| e.file_id).collect::<Vec<_>>(), [Some(2), Some(5)]);
        let show = conn.query_row(
            &format!("{} WHERE t.id = 2", crate::metadata::TITLE_SELECT),
            rusqlite::named_params! { ":art": "", ":profile": kid }, crate::metadata::map_title,
        ).unwrap();
        assert_eq!((show.file_count, show.episodes_owned, show.root_ids), (2, 2, vec![1]));
        assert_eq!(first_unwatched(&conn, 2).unwrap().unwrap().file_id, 5);
        assert_eq!(adjacent_episode(&conn, 2, true).unwrap().unwrap().file_id, 5);
        assert_eq!(adjacent_episode(&conn, 5, false).unwrap().unwrap().file_id, 2);
        let cards = continue_list(&conn, "", 1).unwrap();
        assert_eq!(cards.len(), 1);
        assert!(cards[0].is_next_up);
        assert_eq!(cards[0].file_id, 5);
        set_roots(&conn, kid, &[2]).unwrap();
        assert_eq!(continue_list(&conn, "", 1).unwrap()[0].file_id, 4);
        set_roots(&conn, kid, &[]).unwrap();
        assert!(continue_list(&conn, "", 20).unwrap().is_empty());
    });
    with(1, || assert_eq!(adjacent_episode(&conn, 2, true).unwrap().unwrap().file_id, 3));
}

#[test]
fn the_title_list_carries_ratings_and_folders() {
    let conn = library();
    conn.execute("UPDATE titles SET certifications = 'DK=11' WHERE id = 1", []).unwrap();
    let mut stmt = conn.prepare(crate::metadata::TITLE_SELECT).unwrap();
    let titles: Vec<crate::metadata::Title> = stmt
        .query_map(rusqlite::named_params! { ":art": "", ":profile": 1 }, crate::metadata::map_title)
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let film = titles.iter().find(|t| t.id == 1).unwrap();
    assert_eq!(film.certifications.as_deref(), Some("DK=11"));
    assert_eq!(film.root_ids, vec![1]);
}

#[test]
fn the_senders_send_every_signed_in_profile_with_its_own_token() {
    let conn = library();
    let tokens = |a: &str| crate::tracking::Tokens { access: a.into(), refresh: "r".into(), expires_at: i64::MAX };
    crate::tracking::save_tokens(&conn, "trakt", &tokens("one")).unwrap();
    crate::tracking::save_tokens(&conn, "simkl", &tokens("one-simkl")).unwrap();
    with(2, || crate::tracking::save_tokens(&conn, "trakt", &tokens("two"))).unwrap();
    let finished = |provider_id: &str| crate::tracking::Finished {
        kind: "movie".into(),
        imdb_id: None,
        tmdb_id: Some(provider_id.into()),
        season: None,
        episode: None,
        watched_at: Some(1),
    };
    crate::tracking::queue_all(&conn, "trakt", &[finished("1")]).unwrap();
    with(2, || crate::tracking::queue_all(&conn, "trakt", &[finished("2"), finished("3")])).unwrap();

    // Profile 1 is on screen; both are sent.
    assert_eq!(current(), 1);
    assert_eq!(crate::tracking::signed_in_profiles(&conn, "trakt").unwrap(), vec![1, 2]);
    assert_eq!(crate::tracking::signed_in_profiles(&conn, "simkl").unwrap(), vec![1]);
    // What the sender reads inside each profile's task: its own rows and token.
    let seen = tauri::async_runtime::block_on(async {
        let mut out = Vec::new();
        for id in [1, 2] {
            out.push(
                scoped(id, async {
                    tokio::task::yield_now().await;
                    let rows = crate::tracking::waiting(&conn, "trakt", 10).unwrap().len();
                    let token = crate::tracking::read_tokens(&conn, "trakt").unwrap().access;
                    (rows, token)
                })
                .await,
            );
        }
        out
    });
    assert_eq!(seen, vec![(1, "one".to_string()), (2, "two".to_string())]);
    assert_eq!(current(), 1, "the screen's profile is untouched");
}

#[test]
fn one_account_on_two_profiles_is_refused() {
    let conn = library();
    crate::tracking::save_user(&conn, "trakt", Some("someone")).unwrap();
    // On profile 2, the same account is taken by profile 1 (unnamed: "Me").
    let taken = with(2, || crate::tracking::account_elsewhere(&conn, "trakt", "Someone")).unwrap();
    assert_eq!(taken.as_deref(), Some("Me"));
    // Another account, or the same profile signing in again, is fine.
    assert_eq!(with(2, || crate::tracking::account_elsewhere(&conn, "trakt", "other")).unwrap(), None);
    assert_eq!(crate::tracking::account_elsewhere(&conn, "trakt", "someone").unwrap(), None);
    // SIMKL is its own.
    assert_eq!(with(2, || crate::tracking::account_elsewhere(&conn, "simkl", "someone")).unwrap(), None);
}

/// A read that fails is not "nobody was here": the start must not go on in the
/// first profile, perhaps a grown-up's.
#[test]
fn a_last_profile_that_cannot_be_read_is_not_the_first() {
    let conn = Connection::open_in_memory().unwrap();
    crate::db::migrate(&conn).unwrap();
    let child = add(&conn, "C", None, true).unwrap().id;
    // A first start, and one after the last profile used was deleted.
    assert_eq!(pick(&conn).unwrap(), 1);
    crate::settings::store(&conn, LAST_KEY, "99").unwrap();
    assert_eq!(pick(&conn).unwrap(), 1);
    crate::settings::store(&conn, LAST_KEY, &child.to_string()).unwrap();
    assert_eq!(pick(&conn).unwrap(), child);
    for table in ["settings", "profiles"] {
        conn.execute_batch(&format!("ALTER TABLE {table} RENAME TO away")).unwrap();
        assert!(pick(&conn).is_err(), "{table}");
        conn.execute_batch(&format!("ALTER TABLE away RENAME TO {table}")).unwrap();
    }
    assert_eq!(pick(&conn).unwrap(), child, "it answers again");
}
