//! Moving to a new computer (PLAN.md phase 2): what exists nowhere else, as
//! one file, taken in by another Skrin.
//!
//! The file holds the watch history and resume points (by the providers'
//! ids, as `watch_history` keeps them), the matches and "not a film"
//! decisions made by hand (by file name and size, since the path changes),
//! My list, the chosen versions and posters, the playlists, and the settings
//! that describe the person rather than this computer.
//!
//! Subtitle files, downloaded or opened by hand, stay behind with what is
//! known of them: the files are on the old computer. One beside a film is
//! found on the new one by itself (`subtitle_files.rs`).
//!
//! **What it never holds**: a sign-in (SIMKL, Trakt, OpenSubtitles, a share's
//! login), a key or a password, this machine's devices and paths, and the
//! queue of watches waiting to be sent. On the new computer one signs in
//! again; SIMKL's and Trakt's at-connect rules then apply as they do to any
//! reconnect (SIMKL ignores a watch it has, Trakt is compared first), and
//! taking the file in queues nothing at all — what the old computer sent
//! stays sent. Taking it in never un-watches, and an older resume point never
//! replaces a newer one (`history::merge_skrin`), so a library that already has
//! history keeps it, and a later sync file can still win for what it covers.
//!
//! **FORMAT 2** (profiles, PROFILES.md §5): `profiles` lists each person
//! (uid, name, colour, child rules, a child's folders by path) with their own
//! history, My list, playlists and settings; the top-level fields then hold
//! the household's (hand-made matches, chosen versions and posters, shared
//! settings). Taken in, a profile is found by uid, then by name, else made.
//! A FORMAT 1 file is one person's and goes into the first profile. The
//! household PIN never travels (it is typed again, like a password).

use crate::history::{self, Carried};
use crate::library::Db;
use crate::settings::setting;
use crate::util::{now_secs, to_string_err};
use rusqlite::types::Value as Sql;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashMap;

pub const FORMAT: i64 = 2;

/// Hand-made matches whose files were not here yet, as JSON, applied when
/// they appear (`moved_matches_ready`).
const PENDING_KEY: &str = "moved_hand_matches";

#[derive(Debug, Serialize, Deserialize, Default)]
pub struct MoveFile {
    pub kinema_move: i64,
    pub made_at: i64,
    pub version: String,
    pub history: Vec<Value>,
    /// Table name → rows, for the tables named by the provider's ids.
    pub chosen: Map<String, Value>,
    pub hand: Vec<Hand>,
    pub playlists: Vec<Playlist>,
    pub settings: Map<String, Value>,
    /// FORMAT 2: each person's own (the fields above are then the household's).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub profiles: Vec<MovedProfile>,
}

/// One person in a FORMAT 2 file.
#[derive(Debug, Serialize, Deserialize, Default, Clone)]
pub struct MovedProfile {
    pub uid: String,
    /// '' for the unnamed first profile.
    pub name: String,
    pub colour: Option<i64>,
    pub is_child: bool,
    pub rating_ceiling: Option<String>,
    pub daily_minutes: Option<i64>,
    /// A child's library folders, by path.
    #[serde(default)]
    pub folders: Vec<String>,
    pub history: Vec<Value>,
    pub chosen: Map<String, Value>,
    pub playlists: Vec<Playlist>,
    pub settings: Map<String, Value>,
}

/// A decision made by hand about one file.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct Hand {
    pub file_name: String,
    pub size_bytes: i64,
    /// `match` or `ignore`.
    pub what: String,
    pub kind: Option<String>,
    pub provider: Option<String>,
    pub provider_id: Option<String>,
    pub reason: Option<String>,
    /// Where a person put the file on its show (Identify / Edit metadata, GitHub #14),
    /// when not where its name says. Absent in files made before 0.16.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placed: Option<Placed>,
}

/// A season and episode chosen by hand.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct Placed {
    pub season: Option<i64>,
    pub episode: Option<i64>,
    #[serde(default)]
    pub episode_last: Option<i64>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Playlist {
    pub name: String,
    pub shuffle: i64,
    pub repeat_all: i64,
    pub items: Vec<PlaylistItem>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PlaylistItem {
    pub path: String,
    pub file_name: String,
    pub size_bytes: Option<i64>,
}

#[derive(Debug, Serialize, Default, PartialEq)]
pub struct MoveReport {
    pub history: usize,
    pub chosen: usize,
    pub hand_applied: usize,
    pub hand_waiting: usize,
    pub playlists: usize,
    pub settings: usize,
    /// Profiles the file had and this library did not: made.
    pub profiles_added: usize,
    /// A child's folders in the file that are not here, exactly: left out of
    /// what the child may see, listed so a grown-up can add them by hand.
    pub folders_missing: Vec<String>,
}

/// Where the sending device's files and folders are on this one, found by
/// Copy a library (copying.rs) from share + path inside the library folder +
/// size. Given, it replaces the plain path match; what it lacks is left out
/// (and listed on the screen), never guessed.
#[derive(Debug, Default, Clone)]
pub struct PathMap {
    /// A library folder there → the same folder here.
    pub roots: HashMap<String, String>,
    /// A file there → the same file here.
    pub files: HashMap<String, String>,
}

/// A sent profile that matches none here, as the person chose (PROFILES.md §5).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "as", rename_all = "lowercase")]
pub enum Choice {
    New,
    Into { id: i64 },
    Skip,
}

/// Tables named by the provider's ids, and the columns carried.
const CHOSEN: [(&str, &[&str]); 3] = [
    ("my_list", &["kind", "provider", "provider_id", "imdb_id", "tmdb_id", "added_at"]),
    (
        "version_choice",
        &["kind", "provider", "provider_id", "imdb_id", "tmdb_id", "path", "key", "updated_at"],
    ),
    ("poster_choice", &["kind", "provider", "provider_id", "imdb_id", "tmdb_id", "url", "updated_at"]),
];

/// Whether one of [`CHOSEN`] is kept per profile.
fn is_per_profile(table: &str) -> bool {
    crate::profiles::TABLES.contains(&table)
}

/// Whether a setting goes with the person to a new computer. Sign-ins, keys
/// and passwords never do; nor does what describes this machine — its sound
/// and screen devices, its paths, what it was found to manage, its first run.
pub fn carried_setting(key: &str) -> bool {
    const MACHINE: [&str; 23] = [
        "simkl_", "trakt_", "share_login:", "tmdb_builtin", "tmdb_api_host", "omdb_scores",
        "imdb_ratings", "audio_device", "audio_direct", "audio_delay", "display_", "equipment",
        "player_step_down", "video_sync", "ffmpeg", "skiptro_", "setup_pages", "tv_mode", "look",
        "quality_notice", "moved_", "update_", "profiles_",
    ];
    const SECRET: [&str; 7] = ["token", "password", "secret", "api_key", "_path", "_args", "_devices"];
    if key == "opensubtitles_forced" {
        return true;
    }
    !(key.starts_with("opensubtitles_")
        || MACHINE.iter().any(|p| key.starts_with(p))
        || SECRET.iter().any(|s| key.contains(s)))
}

/// Subtitle size and box are stored per screen, by an id of this computer's
/// monitors, so a new computer would never find them. What goes in the file
/// is one entry for any screen (`*`), the style most screens had. Safe to
/// run again on its own output.
fn portable_subtitle_style(stored: &str) -> Option<String> {
    let parsed: Value = serde_json::from_str(stored).ok()?;
    let entries = parsed.as_object()?;
    let mut tally: Vec<(Value, usize)> = Vec::new();
    for v in entries.values().filter(|v| v.is_object()) {
        match tally.iter_mut().find(|(seen, _)| seen == v) {
            Some((_, n)) => *n += 1,
            None => tally.push((v.clone(), 1)),
        }
    }
    // The first of equals wins; max_by_key keeps the last, so take it by hand.
    let mut best: Option<&(Value, usize)> = None;
    for t in &tally {
        if best.is_none_or(|b| t.1 > b.1) {
            best = Some(t);
        }
    }
    let mut out = Map::new();
    let Some(best) = best else { return Some(stored.to_string()) };
    out.insert("*".into(), best.0.clone());
    Some(Value::Object(out).to_string())
}

fn json_of(v: Sql) -> Value {
    match v {
        Sql::Null => Value::Null,
        Sql::Integer(i) => i.into(),
        Sql::Real(f) => f.into(),
        Sql::Text(s) => s.into(),
        Sql::Blob(_) => Value::Null,
    }
}

fn sql_of(v: &Value) -> Sql {
    match v {
        Value::Null => Sql::Null,
        Value::Bool(b) => Sql::Integer(*b as i64),
        Value::Number(n) => n.as_i64().map(Sql::Integer).unwrap_or_else(|| Sql::Real(n.as_f64().unwrap_or(0.0))),
        Value::String(s) => Sql::Text(s.clone()),
        other => Sql::Text(other.to_string()),
    }
}

fn rows(conn: &Connection, sql: &str, cols: &[&str]) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = conn.prepare(sql)?;
    let out = stmt
        .query_map([], |r| {
            let mut m = Map::new();
            for (i, c) in cols.iter().enumerate() {
                m.insert((*c).to_string(), json_of(r.get::<_, Sql>(i)?));
            }
            Ok(Value::Object(m))
        })?
        .collect();
    out
}

const HISTORY_COLS: [&str; 14] = [
    "kind", "provider", "provider_id", "imdb_id", "tmdb_id", "season", "episode", "label",
    "position_secs", "duration_secs", "completed", "updated_at", "undated", "watched_at",
];

/// What is one person's: the current profile's history, its per-person
/// tables of [`CHOSEN`], playlists and own settings.
struct Person {
    history: Vec<Value>,
    chosen: Map<String, Value>,
    playlists: Vec<Playlist>,
    settings: Map<String, Value>,
}

/// A setting as the file carries it; `None` when it stays behind.
fn carried_value(key: &str, value: String) -> Option<String> {
    if !carried_setting(key) {
        return None;
    }
    if key == "subtitle_style" {
        return portable_subtitle_style(&value);
    }
    Some(value)
}

fn person(conn: &Connection) -> rusqlite::Result<Person> {
    let profile = crate::profiles::current();
    let history = rows(
        conn,
        &format!("SELECT {} FROM watch_history WHERE profile_id = {profile}", HISTORY_COLS.join(", ")),
        &HISTORY_COLS,
    )?;
    let mut chosen = Map::new();
    for (table, cols) in CHOSEN.iter().filter(|(t, _)| is_per_profile(t)) {
        chosen.insert(
            table.to_string(),
            Value::Array(rows(
                conn,
                &format!("SELECT {} FROM {table} WHERE profile_id = {profile}", cols.join(", ")),
                cols,
            )?),
        );
    }
    let mut playlists = Vec::new();
    let mut stmt =
        conn.prepare("SELECT id, name, shuffle, repeat_all FROM playlists WHERE profile_id = ?1 ORDER BY id")?;
    let lists = stmt
        .query_map([profile], |r| Ok((r.get::<_, i64>(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
        .collect::<rusqlite::Result<Vec<(i64, String, i64, i64)>>>()?;
    for (id, name, shuffle, repeat_all) in lists {
        let mut items = conn.prepare(
            "SELECT i.path, m.file_name, m.size_bytes FROM playlist_items i
               LEFT JOIN media_files m ON m.id = i.file_id
              WHERE i.playlist_id = ?1 ORDER BY i.position",
        )?;
        let items = items
            .query_map([id], |r| {
                let path: String = r.get(0)?;
                let name: Option<String> = r.get(1)?;
                Ok(PlaylistItem {
                    file_name: name.unwrap_or_else(|| file_name_of(&path)),
                    path,
                    size_bytes: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        playlists.push(Playlist { name, shuffle, repeat_all, items });
    }
    let mut settings = Map::new();
    // What this person sees: a person's key kept for the household, then
    // the profile's own over it (`settings.rs`).
    let mut stmt = conn.prepare(
        "SELECT key, value, 0 FROM settings
         UNION ALL
         SELECT key, value, 1 FROM profile_settings WHERE profile_id = ?1
         ORDER BY 3, key",
    )?;
    for row in stmt
        .query_map([profile], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
        .filter(|r| r.as_ref().map_or(true, |(k, _)| crate::settings::is_profile_key(k)))
    {
        let (k, v) = row?;
        if let Some(v) = carried_value(&k, v) {
            settings.insert(k, v.into());
        }
    }
    Ok(Person { history, chosen, playlists, settings })
}

/// A profile's folders by path.
fn folder_paths(conn: &Connection, profile: i64) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT r.path FROM profile_roots p JOIN library_roots r ON r.id = p.root_id
          WHERE p.profile_id = ?1 ORDER BY r.path",
    )?;
    let rows = stmt.query_map([profile], |r| r.get(0))?;
    rows.collect()
}

/// Everything that moves, read from this library: every profile's own, and
/// the household's (FORMAT 2).
pub fn export(conn: &Connection) -> rusqlite::Result<MoveFile> {
    let mut profiles = Vec::new();
    for p in crate::profiles::list(conn)? {
        let own = crate::profiles::with(p.id, || person(conn))?;
        profiles.push(MovedProfile {
            folders: if p.is_child { folder_paths(conn, p.id)? } else { Vec::new() },
            uid: p.uid,
            name: p.name,
            colour: p.colour,
            is_child: p.is_child,
            rating_ceiling: p.rating_ceiling,
            daily_minutes: p.daily_minutes,
            history: own.history,
            chosen: own.chosen,
            playlists: own.playlists,
            settings: own.settings,
        });
    }
    let mut chosen = Map::new();
    for (table, cols) in CHOSEN.iter().filter(|(t, _)| !is_per_profile(t)) {
        chosen.insert(
            table.to_string(),
            Value::Array(rows(conn, &format!("SELECT {} FROM {table}", cols.join(", ")), cols)?),
        );
    }
    let mut stmt = conn.prepare(
        "SELECT m.file_name, m.size_bytes,
                CASE WHEN m.match_reason = 'ignored by hand' THEN 'ignore' ELSE 'match' END,
                t.kind, t.provider, t.provider_id, m.match_reason,
                m.placed_from IS NOT NULL, m.parsed_season, m.parsed_episode, m.parsed_episode_last
           FROM media_files m LEFT JOIN titles t ON t.id = m.title_id
          WHERE (m.match_reason LIKE 'manual:%' AND t.id IS NOT NULL)
             OR m.match_reason = 'ignored by hand'",
    )?;
    let hand = stmt
        .query_map([], |r| {
            Ok(Hand {
                file_name: r.get(0)?,
                size_bytes: r.get(1)?,
                what: r.get(2)?,
                kind: r.get(3)?,
                provider: r.get(4)?,
                provider_id: r.get(5)?,
                reason: r.get(6)?,
                placed: if r.get::<_, bool>(7)? {
                    Some(Placed { season: r.get(8)?, episode: r.get(9)?, episode_last: r.get(10)? })
                } else {
                    None
                },
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    // The household's settings; each person's own are in their profile.
    let mut settings = Map::new();
    let mut stmt = conn.prepare("SELECT key, value FROM settings ORDER BY key")?;
    for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (k, v) = row?;
        if crate::settings::is_profile_key(&k) {
            continue;
        }
        if let Some(v) = carried_value(&k, v) {
            settings.insert(k, v.into());
        }
    }
    Ok(MoveFile {
        kinema_move: FORMAT,
        made_at: now_secs(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        history: Vec::new(),
        chosen,
        hand,
        playlists: Vec::new(),
        settings,
        profiles,
    })
}

fn file_name_of(path: &str) -> String {
    path.rsplit(['/', '\\']).next().unwrap_or(path).to_string()
}

fn text(v: &Value, k: &str) -> Option<String> {
    v[k].as_str().map(str::to_string)
}

/// The files here with this name and size, present ones first.
fn files_named(conn: &Connection, name: &str, size: Option<i64>) -> rusqlite::Result<Vec<(i64, String)>> {
    let mut stmt = conn.prepare_cached(
        "SELECT id, path FROM media_files WHERE file_name = ?1 AND (?2 IS NULL OR size_bytes = ?2)
          ORDER BY missing, id",
    )?;
    let out = stmt.query_map(params![name, size], |r| Ok((r.get(0)?, r.get(1)?)))?.collect();
    out
}

/// One person's part (or, FORMAT 2, the household's) into the current
/// profile: history by `history::merge_skrin`, the [`CHOSEN`] tables there are,
/// playlists not here yet by name, carried settings.
fn apply(
    tx: &Connection,
    history: &[Value],
    chosen: &Map<String, Value>,
    playlists: &[Playlist],
    settings: &Map<String, Value>,
    paths: Option<&PathMap>,
    report: &mut MoveReport,
) -> Result<(), String> {
    for h in history {
        let num = |k: &str| h[k].as_f64();
        // A missing position is not an explicit end to a rewatch.
        let Some(position_secs) = num("position_secs").filter(|p| *p >= 0.0) else { continue };
        let carried = Carried {
            kind: text(h, "kind").unwrap_or_default(),
            provider: text(h, "provider").unwrap_or_default(),
            provider_id: text(h, "provider_id").unwrap_or_default(),
            imdb_id: text(h, "imdb_id"),
            tmdb_id: text(h, "tmdb_id"),
            season: h["season"].as_i64(),
            episode: h["episode"].as_i64(),
            label: text(h, "label").unwrap_or_default(),
            position_secs,
            duration_secs: num("duration_secs"),
            completed: h["completed"].as_i64().unwrap_or(0) != 0,
            updated_at: h["updated_at"].as_i64().unwrap_or(0),
            // Not in a file from before library version 49.
            undated: h["undated"].as_i64().unwrap_or(0) != 0,
            // Nor this, before 50; and empty where the row's date is the watch's.
            watched_at: h["watched_at"].as_i64(),
        };
        if carried.kind.is_empty() || carried.provider.is_empty() {
            continue;
        }
        if history::merge_skrin(tx, &carried).map_err(to_string_err)? != history::Merged::Kept {
            report.history += 1;
        }
    }

    for (table, cols) in CHOSEN {
        // Into the current profile, where the table is a person's.
        let own = is_per_profile(table);
        let sql = format!(
            "INSERT OR IGNORE INTO {table} ({}{}) VALUES ({}{})",
            cols.join(", "),
            if own { ", profile_id" } else { "" },
            vec!["?"; cols.len()].join(", "),
            if own { ", ?" } else { "" },
        );
        for row in chosen.get(table).and_then(Value::as_array).into_iter().flatten() {
            let mut values: Vec<Sql> = cols.iter().map(|c| sql_of(&row[*c])).collect();
            // A version chosen by its path: that file here, or left out.
            if let (Some(map), Some(at), Some(there)) =
                (paths, cols.iter().position(|c| *c == "path"), row["path"].as_str())
            {
                match map.files.get(there) {
                    Some(here) => values[at] = Sql::Text(here.clone()),
                    None => continue,
                }
            }
            if own {
                values.push(Sql::Integer(crate::profiles::current()));
            }
            report.chosen += tx
                .execute(&sql, rusqlite::params_from_iter(values))
                .map_err(to_string_err)?;
        }
    }

    for list in playlists {
        let exists: bool = tx
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM playlists WHERE name = ?1 AND profile_id = ?2)",
                params![list.name, crate::profiles::current()],
                |r| r.get(0),
            )
            .map_err(to_string_err)?;
        if exists {
            continue;
        }
        let now = now_secs();
        tx.execute(
            "INSERT INTO playlists (name, shuffle, repeat_all, created_at, updated_at, profile_id)
             VALUES (?1, ?2, ?3, ?4, ?4, ?5)",
            params![list.name, list.shuffle, list.repeat_all, now, crate::profiles::current()],
        )
        .map_err(to_string_err)?;
        let id = tx.last_insert_rowid();
        for (position, item) in list.items.iter().enumerate() {
            let here = match paths.map(|m| m.files.get(&item.path)) {
                // Copied from another device: the file the path map found, or none.
                Some(Some(p)) => tx
                    .query_row("SELECT id FROM media_files WHERE path = ?1", [p], |r| r.get(0))
                    .optional()
                    .map_err(to_string_err)?
                    .map(|id: i64| vec![(id, p.clone())])
                    .unwrap_or_default(),
                Some(None) => Vec::new(),
                None => files_named(tx, &item.file_name, item.size_bytes).map_err(to_string_err)?,
            };
            let (file_id, path) = match here.into_iter().next() {
                Some((id, path)) => (Some(id), path),
                None => (None, item.path.clone()),
            };
            tx.execute(
                "INSERT INTO playlist_items (playlist_id, position, file_id, path) VALUES (?1, ?2, ?3, ?4)",
                params![id, position as i64, file_id, path],
            )
            .map_err(to_string_err)?;
        }
        report.playlists += 1;
    }

    for (k, v) in settings {
        if let (true, Some(v)) = (carried_setting(k), v.as_str()) {
            // A file from before the screens were left out still has them.
            let v = if k == "subtitle_style" {
                match portable_subtitle_style(v) {
                    Some(p) => p,
                    None => continue,
                }
            } else {
                v.to_string()
            };
            // A person's setting into the current profile (`settings.rs`).
            crate::settings::write_stored(tx, k, &v).map_err(to_string_err)?;
            report.settings += 1;
        }
    }
    Ok(())
}

/// The profile here that is this one in the file: by uid, then by name.
pub(crate) fn found_profile(conn: &Connection, p: &MovedProfile) -> Result<Option<i64>, String> {
    let by = |sql: &str, v: &str| -> Result<Option<i64>, String> {
        conn.query_row(sql, [v], |r| r.get(0)).optional().map_err(to_string_err)
    };
    if !p.uid.is_empty() {
        if let Some(id) = by("SELECT id FROM profiles WHERE uid = ?1", &p.uid)? {
            return Ok(Some(id));
        }
    }
    by("SELECT id FROM profiles WHERE name = ?1 COLLATE NOCASE ORDER BY id", &p.name)
}

/// The profile here for one in the file: found, else made. Whether it was made.
fn profile_for(
    conn: &Connection,
    p: &MovedProfile,
    paths: Option<&PathMap>,
    report: &mut MoveReport,
) -> Result<(i64, bool), String> {
    match found_profile(conn, p)? {
        Some(id) => Ok((id, false)),
        None => Ok((make_profile(conn, p, paths, report)?, true)),
    }
}

/// Off Windows, `//mnt/films` in a file is `/mnt/films` as an older first start
/// stored it, unless the file is from Windows, where it is a share, and nothing
/// in the file says which. So only where the folder itself is one of Linux's own
/// places, or another of `folders` can only be Linux' and none only Windows'. A
/// child is not given a folder on a guess.
fn doubtful(folder: &str, folders: &[String]) -> bool {
    let windows = |f: &String| f.starts_with('\\') || f.as_bytes().get(1) == Some(&b':');
    let linux = |f: &String| f.starts_with('/') && !f.starts_with("//");
    let own = ["//mnt/", "//run/media/"].iter().any(|p| folder.starts_with(p));
    !cfg!(windows)
        && folder.starts_with("//")
        && (folders.iter().any(windows) || !(own || folders.iter().any(linux)))
}

/// A new profile for one in the file, with its child rules (and a child's
/// folders: by the path map when copied, else by the same path, never by a
/// look-alike: a folder that is not here exactly is granted nothing and goes
/// to `report.folders_missing`). A name taken here gets a number.
fn make_profile(
    conn: &Connection,
    p: &MovedProfile,
    paths: Option<&PathMap>,
    report: &mut MoveReport,
) -> Result<i64, String> {
    let by = |sql: &str, v: &str| -> Result<Option<i64>, String> {
        conn.query_row(sql, [v], |r| r.get(0)).optional().map_err(to_string_err)
    };
    let base = if p.name.trim().is_empty() { "Me".to_string() } else { p.name.trim().to_string() };
    let mut made = None;
    for n in 1..100 {
        let name = if n == 1 { base.clone() } else { format!("{base} {n}") };
        if by("SELECT id FROM profiles WHERE name = ?1 COLLATE NOCASE", &name)?.is_none() {
            made = Some(crate::profiles::add(conn, &name, p.colour, p.is_child)?);
            break;
        }
    }
    let made = made.ok_or("No free name for a moved profile")?;
    let uid = (!p.uid.is_empty()).then_some(p.uid.as_str());
    conn.execute(
        "UPDATE profiles SET uid = COALESCE(?2, uid), rating_ceiling = ?3, daily_minutes = ?4 WHERE id = ?1",
        params![made.id, uid, p.rating_ceiling, p.daily_minutes],
    )
    .map_err(to_string_err)?;
    if p.is_child {
        let mut stmt = conn.prepare("SELECT id, path FROM library_roots").map_err(to_string_err)?;
        let here = stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
            .map_err(to_string_err)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(to_string_err)?;
        let mut found = Vec::new();
        for f in &p.folders {
            let id = match paths {
                Some(map) => map
                    .roots
                    .get(f)
                    .and_then(|to| here.iter().find(|(_, path)| path == to))
                    .map(|(id, _)| *id),
                // The library's own idea of one folder (`comparable_here`: case
                // follows the kind of path), not a folder of the same name.
                None if doubtful(f, &p.folders) => None,
                None => {
                    let want = crate::library::comparable_here(f);
                    here.iter().find(|(_, path)| crate::library::comparable_here(path) == want).map(|(id, _)| *id)
                }
            };
            match id {
                Some(id) => found.push(id),
                None if !report.folders_missing.contains(f) => report.folders_missing.push(f.clone()),
                None => {}
            }
        }
        // An empty or entirely unmapped selection must replace the defaults too.
        crate::profiles::set_roots(conn, made.id, &found)?;
    }
    Ok(made.id)
}

/// Take a moved library in. Queues nothing for SIMKL or Trakt.
pub fn import(conn: &mut Connection, file: &MoveFile) -> Result<MoveReport, String> {
    import_with(conn, file, None, &HashMap::new())
}

/// [`import`], with where the files are here (Copy a library) and what to do
/// with each sent profile the person was asked about, by its place in
/// `file.profiles`; one not in `choices` is found or made as by Move.
pub fn import_with(
    conn: &mut Connection,
    file: &MoveFile,
    paths: Option<&PathMap>,
    choices: &HashMap<usize, Choice>,
) -> Result<MoveReport, String> {
    if file.kinema_move < 1 || file.kinema_move > FORMAT {
        return Err(format!(
            "This file was made by a newer Skrin (format {}). Update Skrin here first.",
            file.kinema_move
        ));
    }
    let mut report = MoveReport::default();
    let tx = conn.transaction().map_err(to_string_err)?;

    if file.profiles.is_empty() {
        // FORMAT 1: one person's, into the first profile.
        let first = crate::profiles::ids(&tx).map_err(to_string_err)?.first().copied().unwrap_or(1);
        crate::profiles::with(first, || {
            apply(&tx, &file.history, &file.chosen, &file.playlists, &file.settings, paths, &mut report)
        })?;
    } else {
        apply(&tx, &file.history, &file.chosen, &file.playlists, &file.settings, paths, &mut report)?;
        let here = crate::profiles::ids(&tx).map_err(to_string_err)?;
        for (i, p) in file.profiles.iter().enumerate() {
            let (id, made) = match choices.get(&i) {
                Some(Choice::Skip) => continue,
                Some(Choice::Into { id }) if here.contains(id) => (*id, false),
                Some(Choice::Into { .. }) => return Err("That profile is no longer here.".into()),
                Some(Choice::New) => (make_profile(&tx, p, paths, &mut report)?, true),
                None => profile_for(&tx, p, paths, &mut report)?,
            };
            report.profiles_added += usize::from(made);
            crate::profiles::with(id, || {
                apply(&tx, &p.history, &p.chosen, &p.playlists, &p.settings, paths, &mut report)
            })?;
        }
    }

    // Hand-made decisions wait for their files; those here are applied now
    // (ignores) or by the matcher's next run (matches, `moved_matches_ready`).
    let mut pending: Vec<Hand> = setting(&tx, PENDING_KEY)
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    for h in &file.hand {
        if h.what == "ignore" {
            let ids: Vec<i64> = files_named(&tx, &h.file_name, Some(h.size_bytes))
                .map_err(to_string_err)?
                .into_iter()
                .map(|(id, _)| id)
                .collect();
            if !ids.is_empty() {
                // As lifecycle::ignored, inside this transaction.
                for id in ids {
                    tx.execute(
                        "UPDATE media_files
                            SET title_id = NULL, match_confidence = NULL,
                                match_reason = 'ignored by hand', match_status = 'ignored'
                          WHERE id = ?1",
                        [id],
                    )
                    .map_err(to_string_err)?;
                }
                report.hand_applied += 1;
                continue;
            }
        }
        if !pending.contains(h) {
            pending.push(h.clone());
        }
    }
    report.hand_waiting = pending.iter().filter(|h| h.what == "match").count();
    store_pending(&tx, &pending)?;

    tx.commit().map_err(to_string_err)?;
    Ok(report)
}

fn store_pending(conn: &Connection, pending: &[Hand]) -> Result<(), String> {
    if pending.is_empty() {
        conn.execute("DELETE FROM settings WHERE key = ?1", [PENDING_KEY]).map_err(to_string_err)?;
        return Ok(());
    }
    let json = serde_json::to_string(pending).map_err(to_string_err)?;
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![PENDING_KEY, json],
    )
    .map_err(to_string_err)?;
    Ok(())
}

/// A moved hand-made match whose file is here now.
#[derive(Debug, Serialize, PartialEq)]
pub struct ReadyMatch {
    pub file_ids: Vec<i64>,
    pub file_name: String,
    pub size_bytes: i64,
    pub kind: String,
    pub provider: String,
    pub provider_id: String,
    pub reason: String,
    /// Where the person put it on the other computer, applied with the match.
    pub placed: Option<Placed>,
}

/// The waiting matches whose files are here; ones already matched so are
/// dropped from the waiting list.
pub fn ready(conn: &Connection) -> Result<Vec<ReadyMatch>, String> {
    let pending: Vec<Hand> = setting(conn, PENDING_KEY)
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    let mut keep = Vec::new();
    let mut out = Vec::new();
    for h in pending {
        let (Some(kind), Some(provider), Some(provider_id)) = (&h.kind, &h.provider, &h.provider_id) else {
            continue;
        };
        if h.what != "match" {
            keep.push(h);
            continue;
        }
        let mut stmt = conn
            .prepare_cached(
                "SELECT m.id, t.provider = ?3 AND t.provider_id = ?4 AND t.kind = ?5 FROM media_files m
                   LEFT JOIN titles t ON t.id = m.title_id
                  WHERE m.file_name = ?1 AND m.size_bytes = ?2",
            )
            .map_err(to_string_err)?;
        let files = stmt
            .query_map(params![h.file_name, h.size_bytes, provider, provider_id, kind], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, Option<bool>>(1)?.unwrap_or(false)))
            })
            .map_err(to_string_err)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(to_string_err)?;
        let todo: Vec<i64> = files.iter().filter(|(_, done)| !done).map(|(id, _)| *id).collect();
        if files.is_empty() {
            keep.push(h);
        } else if !todo.is_empty() {
            out.push(ReadyMatch {
                file_ids: todo,
                file_name: h.file_name.clone(),
                size_bytes: h.size_bytes,
                kind: kind.clone(),
                provider: provider.clone(),
                provider_id: provider_id.clone(),
                reason: h.reason.clone().unwrap_or_else(|| "manual: moved".into()),
                placed: h.placed.clone(),
            });
            keep.push(h);
        }
    }
    store_pending(conn, &keep)?;
    Ok(out)
}

/// A waiting match was applied (or failed for good): it waits no longer.
pub fn done(conn: &Connection, file_name: &str, size_bytes: i64) -> Result<(), String> {
    let mut pending: Vec<Hand> = setting(conn, PENDING_KEY)
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    pending.retain(|h| !(h.file_name == file_name && h.size_bytes == size_bytes));
    store_pending(conn, &pending)
}

// ---- commands -------------------------------------------------------------------

#[tauri::command]
pub fn export_move(db: tauri::State<Db>, path: String) -> Result<usize, String> {
    let file = {
        let conn = db.0.lock().map_err(to_string_err)?;
        export(&conn).map_err(to_string_err)?
    };
    let json = serde_json::to_vec_pretty(&file).map_err(to_string_err)?;
    crate::util::write_export(&path, &json).map_err(|e| format!("The file could not be written: {e}"))?;
    let history = watched_rows(&file);
    crate::log!(
        "move: wrote {} history rows, {} profiles, {} hand-made decisions, {} playlists, {} settings",
        history, file.profiles.len(), file.hand.len(), file.playlists.len(), file.settings.len()
    );
    Ok(history)
}

/** Watched or begun rows in a file, every profile's (FORMAT 2 keeps them per profile). */
fn watched_rows(file: &MoveFile) -> usize {
    file.history.len() + file.profiles.iter().map(|p| p.history.len()).sum::<usize>()
}

#[tauri::command]
pub fn import_move(db: tauri::State<Db>, path: String) -> Result<MoveReport, String> {
    let bytes = std::fs::read(&path).map_err(|e| format!("The file could not be read: {e}"))?;
    let file: MoveFile = serde_json::from_slice(&bytes)
        .map_err(|_| "This is not a file made by Move to a new computer.".to_string())?;
    let mut conn = db.0.lock().map_err(to_string_err)?;
    let report = import(&mut conn, &file)?;
    crate::log!("move: took in {report:?}");
    Ok(report)
}

#[tauri::command]
pub fn moved_matches_ready(db: tauri::State<Db>) -> Result<Vec<ReadyMatch>, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    ready(&conn)
}

#[tauri::command]
pub fn moved_match_done(db: tauri::State<Db>, file_name: String, size_bytes: i64) -> Result<(), String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    done(&conn, &file_name, size_bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn library(tag: &str) -> Connection {
        static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = N.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("pn-move-{tag}-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let conn = crate::db::open(&dir.join("library.db")).unwrap();
        // The same films on both computers, under other folders.
        let root = if tag == "old" { "C:/films" } else { "/media/films" };
        conn.execute_batch(&format!(
            "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, '{root}', 'movies', 0);
             INSERT INTO titles (id, kind, provider, provider_id, imdb_id, tmdb_id, title, fetched_at) VALUES
                (1, 'movie', 'tmdb', '100', 'tt0000100', '100', 'Example Film', 0),
                (2, 'series', 'tmdb', '200', 'tt0000200', '200', 'Example Show', 0);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension, size_bytes,
                 modified_at, first_seen_at, last_seen_at, match_status, title_id, parsed_title,
                 parsed_season, parsed_episode) VALUES
                (1, 1, '{root}/a.mkv', '{root}', 'a.mkv', 'mkv', 11, 0, 0, 0, 'matched', 1, 'a', NULL, NULL),
                (2, 1, '{root}/s01e02.mkv', '{root}', 's01e02.mkv', 'mkv', 22, 0, 0, 0, 'matched', 2, 's', 1, 2),
                (3, 1, '{root}/sample.mkv', '{root}', 'sample.mkv', 'mkv', 33, 0, 0, 0, 'parsed', NULL, 'x', NULL, NULL),
                (4, 1, '{root}/odd.mkv', '{root}', 'odd.mkv', 'mkv', 44, 0, 0, 0, 'parsed', NULL, 'odd', NULL, NULL);"
        ))
        .unwrap();
        conn
    }

    fn watch(conn: &Connection, file: i64, pos: f64, done: bool, at: i64) {
        conn.execute(
            "INSERT INTO playback_state (file_id, position_secs, duration_secs, completed, updated_at)
             VALUES (?1, ?2, 3000, ?3, ?4)",
            params![file, pos, done as i64, at],
        )
        .unwrap();
        history::remember(conn, file).unwrap();
    }

    type Row = (String, Option<i64>, Option<i64>, f64, i64, i64);

    fn history_rows(conn: &Connection) -> Vec<Row> {
        let mut s = conn
            .prepare(
                "SELECT provider_id, season, episode, position_secs, completed, updated_at
                   FROM watch_history ORDER BY provider_id, season, episode",
            )
            .unwrap();
        s.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    }

    fn connect(conn: &Connection, service: &str) {
        crate::tracking::save_tokens(
            conn,
            service,
            &crate::tracking::Tokens { access: "a".into(), refresh: "r".into(), expires_at: i64::MAX },
        )
        .unwrap();
    }

    fn count(conn: &Connection, sql: &str) -> i64 {
        conn.query_row(sql, [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn a_library_moves_whole_and_nothing_is_sent_again() {
        let old = library("old");
        connect(&old, crate::tracking::SIMKL);
        watch(&old, 1, 2900.0, true, 1_000);
        watch(&old, 2, 600.0, false, 2_000);
        old.execute_batch(
            "INSERT INTO my_list (kind, provider, provider_id, imdb_id, tmdb_id, added_at)
                 VALUES ('movie', 'tmdb', '100', 'tt0000100', '100', 5);
             UPDATE media_files SET match_status = 'ignored', match_reason = 'ignored by hand' WHERE id = 3;
             INSERT INTO titles (id, kind, provider, provider_id, title, fetched_at)
                 VALUES (3, 'movie', 'tmdb', '777', 'Odd Film', 0);
             UPDATE media_files SET match_status = 'matched', title_id = 3, match_reason = 'manual: picked'
              WHERE id = 4;
             INSERT INTO playlists (id, name, created_at, updated_at) VALUES (1, 'Weekend', 0, 0);
             INSERT INTO playlist_items (playlist_id, position, file_id, path)
                 VALUES (1, 0, 1, 'C:/films/a.mkv');
             INSERT INTO settings (key, value) VALUES ('lang_audio', 'nor'), ('audio_device', 'wasapi/x'),
                 ('opensubtitles_password', 'p'), ('share_login:nas', 'u'), ('omdb_api_key', 'k'),
                 ('subtitle_style', '{}'), ('opensubtitles_forced', 'on');",
        )
        .unwrap();
        assert_eq!(count(&old, "SELECT COUNT(*) FROM watch_outbox"), 1, "the old one queued its watch");

        let file = export(&old).unwrap();
        let json = serde_json::to_string(&file).unwrap();
        for secret in ["access_token", "refresh_token", "opensubtitles_password", "share_login", "omdb_api_key", "wasapi"] {
            assert!(!json.contains(secret), "{secret} must not leave");
        }

        let mut new = library("new");
        // Signed in on the new computer before moving in: still nothing is queued.
        connect(&new, crate::tracking::SIMKL);
        connect(&new, crate::tracking::TRAKT);
        let back: MoveFile = serde_json::from_str(&json).unwrap();
        let report = import(&mut new, &back).unwrap();

        assert_eq!(history_rows(&new), history_rows(&old));
        assert_eq!(count(&new, "SELECT completed FROM playback_state WHERE file_id = 1"), 1);
        assert_eq!(count(&new, "SELECT CAST(position_secs AS INTEGER) FROM playback_state WHERE file_id = 2"), 600);
        assert_eq!(count(&new, "SELECT COUNT(*) FROM watch_outbox"), 0, "nothing sent again");
        assert!(setting(&new, crate::trakt::HISTORY_DUE_KEY).is_none());
        assert_eq!(count(&new, "SELECT COUNT(*) FROM my_list"), 1);
        assert_eq!(count(&new, "SELECT match_status = 'ignored' FROM media_files WHERE id = 3"), 1);
        assert_eq!(setting(&new, "lang_audio").as_deref(), Some("nor"));
        assert_eq!(setting(&new, "opensubtitles_forced").as_deref(), Some("on"));
        assert!(setting(&new, "audio_device").is_none());
        assert!(setting(&new, "omdb_api_key").is_none());
        assert_eq!(
            count(&new, "SELECT COUNT(*) FROM playlist_items WHERE file_id = 1 AND path = '/media/films/a.mkv'"),
            1,
            "the playlist points at the file here"
        );
        assert_eq!((report.playlists, report.hand_applied, report.hand_waiting), (1, 1, 1));

        // The hand-made match is offered to the matcher until it is done.
        let ready_now = ready(&new).unwrap();
        assert_eq!(ready_now.len(), 1);
        assert_eq!((ready_now[0].file_ids.clone(), ready_now[0].provider_id.as_str()), (vec![4], "777"));
        assert_eq!(ready_now[0].placed, None);
        done(&new, "odd.mkv", 44).unwrap();
        assert!(ready(&new).unwrap().is_empty());

        // Taken in twice: nothing doubles, nothing is sent.
        import(&mut new, &back).unwrap();
        assert_eq!(history_rows(&new), history_rows(&old));
        assert_eq!(count(&new, "SELECT COUNT(*) FROM playlists"), 1);
        assert_eq!(count(&new, "SELECT COUNT(*) FROM watch_outbox"), 0);
    }

    /// Identify / Edit metadata (GitHub #14): a file placed on Specials by hand is
    /// placed there on the new computer too, and a file from before has none.
    #[test]
    fn a_placement_by_hand_moves_with_its_match() {
        let mut old = library("old");
        old.execute_batch(
            "INSERT INTO titles (id, kind, provider, provider_id, title, fetched_at)
                 VALUES (9, 'series', 'tmdb', '46296', 'A Show', 0);
             UPDATE media_files SET title_id = 9, match_reason = 'manual: picked' WHERE id = 2;",
        )
        .unwrap();
        crate::lifecycle::placed(
            &mut old,
            &[crate::lifecycle::Placement { file_id: 2, season: Some(0), episode: Some(3), episode_last: None }],
            None,
        )
        .unwrap();
        let json = serde_json::to_string(&export(&old).unwrap()).unwrap();
        let mut new = library("new");
        new.execute("UPDATE media_files SET title_id = NULL, match_status = 'parsed' WHERE id = 2", []).unwrap();
        import(&mut new, &serde_json::from_str(&json).unwrap()).unwrap();
        let r = ready(&new).unwrap();
        let two = r.iter().find(|m| m.file_ids == vec![2]).expect("the placed file waits");
        assert_eq!(two.placed, Some(Placed { season: Some(0), episode: Some(3), episode_last: None }));

        // A file written before placements existed still reads.
        let before = r#"{"file_name":"x.mkv","size_bytes":1,"what":"match","kind":"series","provider":"tmdb","provider_id":"1","reason":null}"#;
        let h: Hand = serde_json::from_str(before).unwrap();
        assert_eq!(h.placed, None);
    }

    #[test]
    fn subtitle_style_goes_without_this_computers_screens() {
        let one = r#"{"A":{"size":"normal","box":true},"B":{"size":"large","box":true},"C":{"size":"large","box":true}}"#;
        let want = r#"{"*":{"box":true,"size":"large"}}"#;
        assert_eq!(portable_subtitle_style(one).unwrap(), want);
        assert_eq!(portable_subtitle_style(want).unwrap(), want);
        assert_eq!(portable_subtitle_style("{}").unwrap(), "{}");
        assert_eq!(portable_subtitle_style("not json"), None);
    }

    #[test]
    fn repeated_skrin_import_follows_rewatches_without_sending_again() {
        for copy in [false, true] {
            let source = library("old");
            let mut local = library("new");
            connect(&local, crate::tracking::SIMKL);
            connect(&local, crate::tracking::TRAKT);
            let transfer = |dest: &mut Connection| {
                if copy {
                    let file = crate::copying::build(&source, "Sender").unwrap();
                    crate::copying::take_in(dest, &file, &HashMap::new()).unwrap().history
                } else {
                    import(dest, &export(&source).unwrap()).unwrap().history
                }
            };
            let resume = |db: &Connection, position: i64, at: i64| {
                db.execute(
                    "UPDATE playback_state SET position_secs=?1, updated_at=?2 WHERE file_id=2",
                    params![position, at],
                ).unwrap();
                history::remember(db, 2).unwrap();
            };
            let check = |db: &Connection, position: i64, at: i64| {
                assert_eq!(history_rows(db), vec![("200".into(), Some(1), Some(2), position as f64, 1, at)]);
                assert_eq!(count(db, "SELECT CAST(position_secs AS INTEGER) FROM playback_state WHERE file_id=2"), position);
                assert_eq!(count(db, "SELECT completed FROM playback_state WHERE file_id=2"), 1);
                assert_eq!(count(db, "SELECT COUNT(*) FROM watch_outbox"), 0);
            };
            watch(&source, 2, 0.0, true, 100);
            assert_eq!(transfer(&mut local), 1);
            check(&local, 0, 100);
            resume(&source, 420, 200);
            assert_eq!(transfer(&mut local), 1);
            check(&local, 420, 200);
            assert_eq!(transfer(&mut local), 0);
            resume(&local, 80, 300);
            assert_eq!(transfer(&mut local), 0);
            resume(&source, 640, 300);
            assert_eq!(transfer(&mut local), 0);
            check(&local, 80, 300);
            resume(&source, 0, 400);
            assert_eq!(transfer(&mut local), 1);
            check(&local, 0, 400);
        }
    }

    #[test]
    fn repeated_skrin_import_preserves_a_newer_unfinished_position() {
        let source = library("old");
        watch(&source, 2, 420.0, true, 200);
        let mut local = library("new");
        watch(&local, 2, 900.0, false, 300);
        source.execute("UPDATE watch_history SET duration_secs=800", []).unwrap();
        let mut file = export(&source).unwrap();
        assert_eq!(import(&mut local, &file).unwrap().history, 1);
        assert_eq!(import(&mut local, &file).unwrap().history, 0);
        assert_eq!(count(&local, "SELECT CAST(duration_secs AS INTEGER) FROM watch_history"), 3000);
        assert_eq!(count(&local, "SELECT CAST(position_secs AS INTEGER) FROM playback_state"), 900);
        assert_eq!(count(&local, "SELECT completed FROM playback_state"), 1);
        let row = &mut file.profiles[0].history[0];
        row["position_secs"] = Value::Null;
        row["updated_at"] = Value::from(500);
        assert_eq!(import(&mut local, &file).unwrap().history, 0);
    }

    /// A watch nobody knows the date of is as undated on the new computer, and
    /// never replaces a date that is known there.
    #[test]
    fn a_watch_with_no_date_moves_without_one() {
        let undated = |c: &Connection| count(c, "SELECT undated * 10 + completed FROM watch_history");
        let source = library("old");
        watch(&source, 2, 0.0, true, 0);
        source.execute("UPDATE watch_history SET undated = 1", []).unwrap();
        let mut file = export(&source).unwrap();
        let mut local = library("new");
        assert_eq!(import(&mut local, &file).unwrap().history, 1);
        assert_eq!(undated(&local), 11);
        assert_eq!(count(&local, "SELECT completed FROM playback_state WHERE file_id = 2"), 1);

        // Half watched here: ticked, the place kept.
        let mut local = library("new");
        watch(&local, 2, 900.0, false, 300);
        import(&mut local, &file).unwrap();
        assert_eq!(undated(&local), 11);
        assert_eq!(count(&local, "SELECT CAST(position_secs AS INTEGER) FROM playback_state"), 900);

        // Watched here on a known day, begun again there since: a place, no less a date.
        let mut local = library("new");
        watch(&local, 2, 0.0, true, 300);
        let row = &mut file.profiles[0].history[0];
        row["updated_at"] = Value::from(500);
        row["position_secs"] = Value::from(420.0);
        import(&mut local, &file).unwrap();
        assert_eq!(undated(&local), 1);

        // A file from an older Skrin says nothing of it.
        file.profiles[0].history[0].as_object_mut().unwrap().remove("undated");
        let mut local = library("new");
        import(&mut local, &file).unwrap();
        assert_eq!(undated(&local), 1);
    }

    /// The day of a watch goes along when a rewatch has given the row a later
    /// one, and the later day of two watches is kept.
    #[test]
    fn a_watch_moves_with_its_own_date() {
        let dates = |c: &Connection| -> Vec<Option<i64>> {
            crate::tracking::finished_history(c).unwrap().iter().map(|f| f.watched_at).collect()
        };
        let source = library("old");
        watch(&source, 2, 0.0, true, 1_000);
        crate::playback::store_progress(&source, 2, 420.0, Some(3_000.0), false, 5_000).unwrap();
        history::remember(&source, 2).unwrap();
        assert_eq!(dates(&source), [Some(1_000)]);
        let mut file = export(&source).unwrap();
        for (here, then) in [(None, 1_000), (Some(300), 1_000), (Some(2_000), 2_000)] {
            let mut local = library("new");
            if let Some(at) = here {
                watch(&local, 2, 0.0, true, at);
            }
            import(&mut local, &file).unwrap();
            assert_eq!(dates(&local), [Some(then)], "{here:?}");
            assert_eq!(count(&local, "SELECT CAST(position_secs AS INTEGER) FROM watch_history"), 420);
        }
        // An older Skrin's file has one date for both: as it always read, but
        // never instead of a day that is known here.
        file.profiles[0].history[0].as_object_mut().unwrap().remove("watched_at");
        for (here, then) in [(None, 5_000), (Some(2_000), 2_000)] {
            let mut local = library("new");
            if let Some(at) = here {
                watch(&local, 2, 0.0, true, at);
            }
            import(&mut local, &file).unwrap();
            assert_eq!(dates(&local), [Some(then)], "{here:?}");
        }
    }

    #[test]
    fn newer_history_here_is_kept() {
        let old = library("old");
        watch(&old, 2, 600.0, false, 2_000);
        let file = export(&old).unwrap();
        let mut new = library("new");
        watch(&new, 2, 900.0, false, 3_000);
        watch(&new, 1, 2900.0, true, 500);
        import(&mut new, &file).unwrap();
        assert_eq!(count(&new, "SELECT CAST(position_secs AS INTEGER) FROM playback_state WHERE file_id = 2"), 900);
        assert_eq!(count(&new, "SELECT completed FROM playback_state WHERE file_id = 1"), 1);
    }

    #[test]
    fn secrets_and_this_machine_stay() {
        for k in [
            "simkl_access_token", "trakt_resume", "opensubtitles_username", "share_login:x", "tmdb_api_key",
            "ffmpeg_path", "audio_direct_devices", "display_match", "setup_pages", "tv_mode",
        ] {
            assert!(!carried_setting(k), "{k}");
        }
        for k in ["lang_audio", "lang_subs", "subtitle_style", "collections", "still_watching", "opensubtitles_forced", "volume"] {
            assert!(carried_setting(k), "{k}");
        }
    }

    /// A film watched by the current profile: its resume point and history.
    fn watch_as(conn: &Connection, file: i64, pos: f64, done: bool, at: i64) {
        conn.execute(
            "INSERT INTO playback_state (file_id, position_secs, duration_secs, completed, updated_at, profile_id)
             VALUES (?1, ?2, 3000, ?3, ?4, ?5)",
            params![file, pos, done as i64, at, crate::profiles::current()],
        )
        .unwrap();
        history::remember(conn, file).unwrap();
    }

    fn rows_of(conn: &Connection, profile: i64) -> Vec<(String, i64)> {
        let mut s = conn
            .prepare(
                "SELECT provider_id, completed FROM watch_history WHERE profile_id = ?1 ORDER BY provider_id",
            )
            .unwrap();
        s.query_map([profile], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().map(Result::unwrap).collect()
    }

    #[test]
    fn importing_a_child_with_no_matching_folders_does_not_grant_the_defaults() {
        let conn = library("child-empty");
        for (name, folders) in [("Empty", vec![]), ("Away", vec!["Z:/elsewhere".to_string()])] {
            let profile = MovedProfile {
                name: name.into(),
                is_child: true,
                folders,
                ..Default::default()
            };
            let mut report = MoveReport::default();
            let id = make_profile(&conn, &profile, None, &mut report).unwrap();
            assert!(crate::profiles::roots(&conn, id).unwrap().is_empty());
            assert_eq!(report.folders_missing, profile.folders);
        }
    }

    /// A device whose only film folder is `/adult/Movies` (id 9, one film no
    /// rating covers), and a Move file whose child may see `folders` only.
    fn child_import(folders: &[&str], here: &[(i64, &str)]) -> (Connection, MoveReport, i64) {
        let mut conn = library("child-folders");
        conn.execute_batch("DELETE FROM media_files; DELETE FROM library_roots;").unwrap();
        for (id, path) in here {
            conn.execute(
                "INSERT INTO library_roots (id, path, kind, added_at) VALUES (?1, ?2, 'movies', 0)",
                params![id, path],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension, size_bytes,
                     modified_at, first_seen_at, last_seen_at, match_status, parsed_title)
                 VALUES (?1, ?1, ?2, ?3, 'private.mkv', 'mkv', 5, 0, 0, 0, 'parsed', 'private')",
                params![id, format!("{path}/private.mkv"), path],
            )
            .unwrap();
        }
        let file = MoveFile {
            kinema_move: FORMAT,
            profiles: vec![MovedProfile {
                uid: "child-uid".into(),
                name: "Kid".into(),
                is_child: true,
                // No rating ceiling: only the folders limit this child.
                folders: folders.iter().map(|f| f.to_string()).collect(),
                ..Default::default()
            }],
            ..Default::default()
        };
        let report = import(&mut conn, &file).unwrap();
        let kid = crate::profiles::list(&conn).unwrap().into_iter().find(|p| p.name == "Kid").unwrap().id;
        (conn, report, kid)
    }

    fn visible_files(conn: &Connection, profile: i64) -> i64 {
        conn.query_row(
            concat!("SELECT COUNT(*) FROM media_files m WHERE ", crate::profiles::folder_allowed!("?1")),
            [profile],
            |r| r.get(0),
        )
        .unwrap()
    }

    #[test]
    fn a_child_is_never_granted_a_folder_that_only_shares_a_name() {
        // `/kids/Movies` there; only `/adult/Movies` here (the same last name).
        let (conn, report, kid) = child_import(&["/kids/Movies"], &[(9, "/adult/Movies")]);
        assert!(crate::profiles::roots(&conn, kid).unwrap().is_empty());
        assert_eq!(visible_files(&conn, kid), 0, "the adult folder's film is not theirs");
        assert_eq!(report.folders_missing, vec!["/kids/Movies".to_string()]);
    }

    #[test]
    fn a_child_is_granted_the_same_folder_and_not_one_that_differs_only_in_case_on_linux() {
        // Positive control: the very same path is the same folder.
        let (conn, report, kid) = child_import(&["/kids/Movies"], &[(9, "/adult/Movies"), (4, "/kids/Movies")]);
        assert_eq!(crate::profiles::roots(&conn, kid).unwrap(), vec![4]);
        assert_eq!(visible_files(&conn, kid), 1);
        assert!(report.folders_missing.is_empty(), "{report:?}");
        // A POSIX path keeps its case (the library tells two such roots apart).
        let (conn, report, kid) = child_import(&["/kids/Movies"], &[(4, "/Kids/Movies")]);
        assert!(crate::profiles::roots(&conn, kid).unwrap().is_empty());
        assert_eq!(report.folders_missing, vec!["/kids/Movies".to_string()]);
        // A Windows path is the same folder however its case or slashes are written.
        let (conn, report, kid) = child_import(&[r"D:\Kids\Movies"], &[(4, "d:/kids/movies/")]);
        assert_eq!(crate::profiles::roots(&conn, kid).unwrap(), vec![4]);
        assert!(report.folders_missing.is_empty(), "{report:?}");
    }

    /// INBOX 65: `//mnt/films`, as first start stored it on Linux until 0.27.1,
    /// is `/mnt/films` here, and still never a folder in other letters.
    #[cfg(not(windows))]
    #[test]
    fn a_childs_folder_from_an_older_linux_install_is_recognised() {
        for (there, here) in [("//mnt/kids", "/mnt/kids"), ("/mnt/kids", "//mnt/kids"), ("//mnt/kids", "//mnt/kids/")] {
            let (conn, report, kid) = child_import(&[there], &[(9, "/mnt/adult"), (4, here)]);
            assert_eq!(crate::profiles::roots(&conn, kid).unwrap(), vec![4], "{there} {here}");
            assert!(report.folders_missing.is_empty(), "{report:?}");
        }
        // Two folders on Linux; read as a Windows share they were one.
        for (there, here) in [("//mnt/kids", "//mnt/Kids"), ("//mnt/kids", "/mnt/Kids"), ("//mnt/kids", "/mnt/kids2")] {
            let (conn, report, kid) = child_import(&[there], &[(9, here)]);
            assert!(crate::profiles::roots(&conn, kid).unwrap().is_empty(), "{there} {here}");
            assert_eq!(visible_files(&conn, kid), 0);
            assert_eq!(report.folders_missing, vec![there.to_string()]);
        }
        // From Windows it is a share on another computer, not this folder.
        let (conn, report, kid) = child_import(&["//nas/kids", r"D:\Kids"], &[(9, "/nas/kids")]);
        assert!(crate::profiles::roots(&conn, kid).unwrap().is_empty());
        assert_eq!(report.folders_missing.len(), 2);
        // The same with nothing beside it that says so.
        let (conn, report, kid) = child_import(&["//nas/kids"], &[(9, "/nas/kids")]);
        assert!(crate::profiles::roots(&conn, kid).unwrap().is_empty());
        assert_eq!(report.folders_missing, vec!["//nas/kids".to_string()]);
    }

    /// The same for the separator too many of an older Windows install.
    #[test]
    fn a_childs_folder_from_an_older_windows_install_is_recognised() {
        let (conn, report, kid) = child_import(&[r"D:\/Kids"], &[(9, r"D:\Adult"), (4, r"D:\Kids")]);
        assert_eq!(crate::profiles::roots(&conn, kid).unwrap(), vec![4]);
        assert!(report.folders_missing.is_empty(), "{report:?}");
    }

    #[test]
    fn format_2_keeps_two_profiles_apart_and_carries_no_pin_or_sign_in() {
        let old = library("old");
        let kid = crate::profiles::add(&old, "Kid", Some(3), true).unwrap();
        crate::profiles::set_rules(&old, kid.id, Some("11"), Some(40)).unwrap();
        watch_as(&old, 1, 3000.0, true, 10);
        crate::profiles::with(kid.id, || {
            watch_as(&old, 2, 600.0, false, 20);
            connect(&old, "trakt");
            crate::tracking::save_user(&old, "trakt", Some("kid-account")).unwrap();
            crate::settings::write_stored(&old, "lang_audio", "da").unwrap();
            old.execute(
                "INSERT INTO my_list (kind, provider, provider_id, imdb_id, tmdb_id, added_at, profile_id)
                 VALUES ('series', 'tmdb', '200', 'tt0000200', '200', 5, ?1)",
                [kid.id],
            )
            .unwrap();
        });
        let file = export(&old).unwrap();
        assert_eq!(file.kinema_move, 2);
        assert_eq!(file.profiles.len(), 2);
        // "Saved, with 2 watched or begun…": every profile's rows, not only the household part.
        assert_eq!(watched_rows(&file), 2);
        let text = serde_json::to_string(&file).unwrap();
        assert!(!text.contains("kid-account") && !text.contains("access_token"), "no sign-in travels");
        assert!(!text.contains("household-pin") && !text.contains("profiles_last"));
        let sent_kid = file.profiles.iter().find(|p| p.name == "Kid").unwrap();
        assert_eq!(sent_kid.folders, vec!["C:/films".to_string()]);

        let mut new = library("new");
        let report = import(&mut new, &file).unwrap();
        assert_eq!(report.profiles_added, 1, "{report:?}");
        let here = crate::profiles::list(&new).unwrap();
        let kid_here = here.iter().find(|p| p.name == "Kid").unwrap();
        assert_eq!(kid_here.uid, kid.uid, "matched by uid next time");
        assert!(kid_here.is_child);
        assert_eq!(kid_here.rating_ceiling.as_deref(), Some("11"));
        assert_eq!(kid_here.daily_minutes, Some(40));
        // The child's folder is not here under that path (only one of the same
        // name is): granted nothing, and said.
        assert!(crate::profiles::roots(&new, kid_here.id).unwrap().is_empty());
        assert_eq!(report.folders_missing, vec!["C:/films".to_string()]);
        assert_eq!(rows_of(&new, 1), vec![("100".to_string(), 1)]);
        assert_eq!(rows_of(&new, kid_here.id), vec![("200".to_string(), 0)]);
        let kid_list: i64 = new
            .query_row("SELECT COUNT(*) FROM my_list WHERE profile_id = ?1", [kid_here.id], |r| r.get(0))
            .unwrap();
        assert_eq!(kid_list, 1);
        let mine: i64 = new.query_row("SELECT COUNT(*) FROM my_list WHERE profile_id = 1", [], |r| r.get(0)).unwrap();
        assert_eq!(mine, 0);
        assert_eq!(
            crate::profiles::with(kid_here.id, || crate::settings::setting(&new, "lang_audio")).as_deref(),
            Some("da")
        );
        assert!(crate::profiles::with(kid_here.id, || crate::tracking::read_tokens(&new, "trakt")).is_none());
        assert_eq!(count(&new, "SELECT COUNT(*) FROM watch_outbox"), 0, "nothing queued");

        // Again: the same profiles, nothing doubled.
        let again = import(&mut new, &file).unwrap();
        assert_eq!(again.profiles_added, 0);
        assert_eq!(crate::profiles::list(&new).unwrap().len(), 2);
        assert_eq!(rows_of(&new, kid_here.id).len(), 1);
    }

    #[test]
    fn a_format_1_file_goes_into_the_first_profile_of_a_profiled_library() {
        let old = library("old");
        watch_as(&old, 1, 3000.0, true, 10);
        let mut file = export(&old).unwrap();
        // As an older Skrin wrote it: one person's, at the top.
        let me = file.profiles.remove(0);
        file.kinema_move = 1;
        file.history = me.history;
        file.profiles.clear();

        let mut new = library("new");
        let second = crate::profiles::add(&new, "Second", None, false).unwrap();
        // `with`, not `set_current`: that one is the whole process's, and the tests
        // beside this one would write their rows into this profile.
        let report = crate::profiles::with(second.id, || import(&mut new, &file)).unwrap();
        assert_eq!(report.history, 1);
        assert_eq!(rows_of(&new, 1), vec![("100".to_string(), 1)]);
        assert!(rows_of(&new, second.id).is_empty());
    }

    #[test]
    fn a_file_from_a_newer_format_is_refused() {
        let mut new = library("new");
        let file = MoveFile { kinema_move: FORMAT + 1, ..Default::default() };
        assert!(import(&mut new, &file).unwrap_err().contains("newer Skrin"));
    }
}
