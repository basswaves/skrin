//! Tauri commands exposing the library to the frontend.

use crate::util::{now_secs, to_string_err};
use crate::scanner::{self, ScanReport};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;

pub struct Db(pub Mutex<Connection>);

/// The scanner's own connection to the same database file.
///
/// Separate from `Db` because a scan is the one operation here that can run for
/// minutes — a NAS share, asleep or over a slow link — and it used to hold the
/// single lock for all of it. Every other command blocked behind it: the rails
/// would not load, a detail page would not open, and a resume point could not be
/// saved. WAL was already enabled but with one connection there was nothing for
/// it to do.
pub struct ScanDb(pub Mutex<Connection>);

#[derive(Serialize)]
pub struct LibraryRoot {
    pub id: i64,
    pub path: String,
    pub kind: String,
    pub file_count: i64,
    /// What a Videos folder is called on its tile (`videos.rs`); `None` for
    /// films and shows, which need none.
    pub name: Option<String>,
}

/// The library folder kinds: films, shows, and Videos folders (`videos.rs`).
fn check_kind(kind: &str) -> Result<(), String> {
    if kind == "movies" || kind == "tv" || kind == crate::videos::KIND {
        Ok(())
    } else {
        Err(format!("unknown library kind: {kind}"))
    }
}

/// A Videos folder's name: the one given, else the folder's own.
fn root_name(kind: &str, path: &str, given: Option<String>) -> Option<String> {
    if kind != crate::videos::KIND {
        return None;
    }
    let given = given.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    Some(given.unwrap_or_else(|| crate::videos::folder_name(path)))
}

#[derive(Serialize)]
pub struct MediaFile {
    pub id: i64,
    pub path: String,
    pub parent_dir: String,
    pub file_name: String,
    pub size_bytes: i64,
    pub missing: bool,
    pub match_status: String,
    pub parsed_title: Option<String>,
    pub parsed_year: Option<i64>,
    pub parsed_season: Option<i64>,
    pub parsed_episode: Option<i64>,
    pub parsed_kind: Option<String>,
    pub parsed_from: Option<String>,
    pub title_id: Option<i64>,
    pub match_confidence: Option<f64>,
    pub match_reason: Option<String>,
    /// Canonical title from the metadata provider, once matched.
    pub matched_title: Option<String>,
    /// Episode name for this file's season/episode, once fetched.
    pub episode_name: Option<String>,
}

/// A parse result produced by guessit-js in the frontend and written back.
#[derive(Deserialize)]
pub struct ParseResult {
    pub id: i64,
    pub title: Option<String>,
    pub year: Option<i64>,
    pub season: Option<i64>,
    pub episode: Option<i64>,
    /// The last episode a multi-episode file covers (`S01E01E02` → 2), or
    /// `None` for a file holding one. Defaults so an older frontend still works.
    #[serde(default)]
    pub episode_last: Option<i64>,
    pub kind: Option<String>,
    pub from: Option<String>,
    pub raw_json: Option<String>,
}

#[derive(Serialize)]
pub struct LibraryStats {
    pub total: i64,
    pub unparsed: i64,
    pub parsed: i64,
    pub missing: i64,
    pub total_bytes: i64,
}

/// A comparison key only. Keep the user's spelling in the database.
///
/// A single leading slash identifies a local POSIX path. Case and literal
/// backslashes can distinguish files there. Keep the existing case and
/// separator rules for Windows paths (including //server/share) and smb://.
/// Otherwise a Windows folder can be scanned twice under two spellings.
pub(crate) fn comparable(path: &str) -> String {
    if path.starts_with('/') && !path.starts_with("//") {
        return path.trim_end_matches('/').to_string();
    }
    let tidy = tidy_windows(path);
    tidy.as_deref().unwrap_or(path).replace('\\', "/").trim_end_matches('/').to_lowercase()
}

/// A Windows path as Windows itself reads it: one separator between names, no
/// `.` or `..`, no `\\?\` in front, and a drive's own separator, so that `D:`
/// is `D:\` and what is found in it `D:\Film.mkv`, not `D:Film.mkv`. `None`
/// for anything else (a POSIX path, `smb://`, a device).
///
/// Only the writing changes, never which folder it is. A name that ends in a
/// dot or a space is reached only through `\\?\`, so such a path keeps it.
fn tidy_windows(path: &str) -> Option<String> {
    let mut plain = path.replace('/', "\\");
    if let Some(rest) = plain.strip_prefix(r"\\?\") {
        if rest.split('\\').any(|name| name.ends_with(['.', ' '])) {
            return None;
        }
        if rest.get(..4).is_some_and(|p| p.eq_ignore_ascii_case(r"UNC\")) {
            plain = format!(r"\\{}", &rest[4..]);
        } else {
            plain = rest.to_string();
        }
    }
    let letter = plain.as_bytes();
    let drive = letter.len() >= 2 && letter[0].is_ascii_alphabetic() && letter[1] == b':';
    let share = plain.strip_prefix(r"\\").is_some_and(|r| !r.is_empty() && !r.starts_with(['\\', '?', '.']));
    if !drive && !share {
        return None;
    }
    let (front, rest, fixed) = if drive { (&plain[..2], &plain[2..], 0) } else { ("\\", &plain[2..], 2) };
    let mut names: Vec<&str> = Vec::new();
    for name in rest.split('\\') {
        match name {
            "" | "." => {}
            // Stops at the drive, or at the server and its share.
            ".." => names.truncate(names.len().saturating_sub(1).max(fixed)),
            name => names.push(name),
        }
    }
    Some(format!("{front}\\{}", names.join("\\")))
}

/// How a library folder is written down when it is added or moved. On Windows
/// tidied, so that every file found in it has a path that is written one way.
/// Rows already there keep theirs: a path is what a file's history hangs on.
fn as_stored(path: String) -> String {
    if cfg!(windows) { tidy_windows(&path).unwrap_or(path) } else { one_slash(&path).to_string() }
}

/// `//mnt/films` is `/mnt/films` on Linux; first start stored the first for a
/// folder chosen under "This computer" (0.26.0 and 0.27.0).
fn one_slash(path: &str) -> &str {
    if path.starts_with("//") { &path[path.len() - path.trim_start_matches('/').len() - 1..] } else { path }
}

/// [`comparable`] for a path of this computer's own. Only here is it known
/// that `//mnt/films` is no Windows share: a copied library (copying.rs) or a
/// moved one (moving.rs) may name another computer's folders.
pub(crate) fn comparable_here(path: &str) -> String {
    comparable(if cfg!(windows) { path } else { one_slash(path) })
}

/// The file's own name in a path of this computer's own, which is where two
/// writings of one path always agree but for case. `None` where a path is
/// written one way only: a share's or a document's address off Windows.
pub(crate) fn name_here(path: &str) -> Option<&str> {
    if !cfg!(windows) && !path.starts_with('/') {
        return None;
    }
    let ends: &[char] = if cfg!(windows) { &['\\', '/', ':'] } else { &['/'] };
    path.rsplit(ends).next().filter(|name| !name.is_empty())
}

/// Whether `inner` is `outer` or sits beneath it.
pub(crate) fn is_within(inner: &str, outer: &str) -> bool {
    inner == outer || inner.starts_with(&format!("{outer}/"))
}

/// Async only for the folder check, which may be the first thing to wake a
/// sleeping NAS; the database work after it is as quick as ever.
#[tauri::command]
pub async fn add_library_root(
    db: tauri::State<'_, Db>,
    path: String,
    kind: String,
    name: Option<String>,
) -> Result<i64, String> {
    check_kind(&kind)?;
    let path = as_stored(path);
    let probe = path.clone();
    if !crate::jobs::off_main(move || Ok(crate::files::is_dir(std::path::Path::new(&probe)))).await? {
        return Err(format!("not a directory: {path}"));
    }

    let conn = db.0.lock().map_err(to_string_err)?;

    // Reject a root that overlaps one already here, in either direction. A
    // folder inside an existing root scans the same files a second time; a
    // folder *containing* one does the same from the other end. Neither fails
    // loudly — you just get every title twice — so it has to be refused here.
    let existing: Vec<(i64, String)> = {
        let mut stmt = conn
            .prepare("SELECT id, path FROM library_roots")
            .map_err(to_string_err)?;
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get::<_, String>(1)?)))
            .map_err(to_string_err)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(to_string_err)?
    };

    let candidate = comparable_here(&path);
    for (id, other) in &existing {
        let known = comparable_here(other);
        if known == candidate {
            // Already here, possibly spelled differently. Hand back the
            // existing row rather than erroring: pressing Add twice on the same
            // folder is not a mistake worth a message.
            return Ok(*id);
        }
        if is_within(&candidate, &known) {
            return Err(format!(
                "That folder is already inside a library folder:\n{other}\n\n\
                 Adding it again would scan everything in it twice."
            ));
        }
        if is_within(&known, &candidate) {
            return Err(format!(
                "That folder contains a library folder you have already added:\n{other}\n\n\
                 Remove that one first, or pick a folder that does not contain it."
            ));
        }
    }

    conn.execute(
        "INSERT OR IGNORE INTO library_roots (path, kind, added_at, name) VALUES (?1, ?2, ?3, ?4)",
        params![&path, &kind, now_secs(), root_name(&kind, &path, name)],
    )
    .map_err(to_string_err)?;

    conn.query_row(
        "SELECT id FROM library_roots WHERE path = ?1",
        params![&path],
        |r| r.get(0),
    )
    .map_err(to_string_err)
}

/// Library folders already added that sit inside `path`. When there are some,
/// adding `path` is refused ([`add_library_root`]); the app then offers to
/// merge them into it ([`merge_library_roots`]) rather than leaving the person
/// to remove them one by one.
#[tauri::command]
pub fn library_roots_inside(db: tauri::State<Db>, path: String) -> Result<Vec<LibraryRoot>, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    roots_inside(&conn, &path)
}

fn roots_inside(conn: &rusqlite::Connection, path: &str) -> Result<Vec<LibraryRoot>, String> {
    let candidate = comparable_here(path);
    Ok(list_roots(conn)?
        .into_iter()
        .filter(|root| {
            let known = comparable_here(&root.path);
            known != candidate && is_within(&known, &candidate)
        })
        .collect())
}

/// Add `path` as a library folder and take over the folders already inside it.
///
/// Their files move to the new folder **as they are** - same rows, so matches,
/// watch history and resume points stay - and under the paths its scan writes
/// (`following::take_in`). Removing the folders and adding the
/// new one would not do that: a removed folder takes its files, and everything
/// recorded about them, with it. Only folders of the same kind merge (a movies
/// folder holding a TV folder is a different question), and the next scan picks
/// up whatever else the new folder holds.
#[tauri::command]
pub async fn merge_library_roots(
    db: tauri::State<'_, Db>,
    path: String,
    kind: String,
    name: Option<String>,
) -> Result<i64, String> {
    check_kind(&kind)?;
    let path = as_stored(path);
    let probe = path.clone();
    if !crate::jobs::off_main(move || Ok(crate::files::is_dir(std::path::Path::new(&probe)))).await? {
        return Err(format!("not a directory: {path}"));
    }
    let inside = {
        let conn = db.0.lock().map_err(to_string_err)?;
        roots_inside(&conn, &path)?
    };
    let around = path.clone();
    let on_disk = crate::jobs::off_main(move || {
        Ok(inside
            .into_iter()
            .map(|root| (root.id, spelled_on_disk(&around, names_below(&around, &root.path))))
            .collect::<HashMap<_, _>>())
    })
    .await?;
    let mut conn = db.0.lock().map_err(to_string_err)?;
    merge_roots_spelled(&mut conn, &path, &kind, name.as_deref(), &on_disk)
}

/// The folder names from `outer` down to `inner`, which is within it, as they
/// are spelled in `inner`: `Films` and `New` for `D:\` and `D:\/Films/New`.
fn names_below(outer: &str, inner: &str) -> Vec<String> {
    let names = |path: &str| -> Vec<String> {
        let path = if cfg!(windows) { path } else { one_slash(path) };
        if path.starts_with('/') && !path.starts_with("//") {
            return path.split('/').filter(|n| !n.is_empty() && *n != ".").map(str::to_string).collect();
        }
        let tidy = tidy_windows(path);
        tidy.as_deref().unwrap_or(path).split(['/', '\\']).filter(|n| !n.is_empty()).map(str::to_string).collect()
    };
    names(inner).split_off(names(outer).len().min(names(inner).len()))
}

/// `names` below `root` with the capitals they have on the disk, which is how a
/// scan writes them: `d:\films` typed by hand is `D:\Films\...` in a scan of
/// `D:\`. Only Windows takes the one for the other. A name that cannot be looked
/// up stays as it was typed.
fn spelled_on_disk(root: &str, mut names: Vec<String>) -> Vec<String> {
    if !cfg!(windows) {
        return names;
    }
    let mut folder = std::path::PathBuf::from(root);
    for name in &mut names {
        let there: Vec<String> = std::fs::read_dir(&folder)
            .map(|entries| entries.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect())
            .unwrap_or_default();
        if !there.contains(name) {
            let lower = name.to_lowercase();
            if let Some(one) = there.into_iter().find(|n| n.to_lowercase() == lower) {
                *name = one;
            }
        }
        folder.push(&*name);
    }
    names
}

/// [`merge_roots_spelled`] with every folder's name as it is stored.
#[cfg(test)]
pub(crate) fn merge_roots(conn: &mut Connection, path: &str, kind: &str, name: Option<&str>) -> Result<i64, String> {
    merge_roots_spelled(conn, path, kind, name, &HashMap::new())
}

/// The merge itself, in one transaction. `on_disk`: the names from `path` down
/// to each folder inside it ([`spelled_on_disk`]), by the folder's id.
fn merge_roots_spelled(
    conn: &mut Connection,
    path: &str,
    kind: &str,
    name: Option<&str>,
    on_disk: &HashMap<i64, Vec<String>>,
) -> Result<i64, String> {
    let candidate = comparable_here(path);
    let roots = list_roots(conn)?;
    for root in &roots {
        let known = comparable_here(&root.path);
        if known == candidate || is_within(&candidate, &known) {
            return Err(format!(
                "That folder is already in a library folder:\n{}",
                root.path
            ));
        }
    }
    let inside = roots_inside(conn, path)?;
    if inside.is_empty() {
        return Err("There is no library folder inside that folder to merge.".into());
    }
    if let Some(other) = inside.iter().find(|root| root.kind != kind) {
        return Err(format!(
            "That folder holds a {} library folder, so it cannot be merged into a {} one:\n{}",
            other.kind, kind, other.path
        ));
    }

    let tx = conn.transaction().map_err(to_string_err)?;
    tx.execute(
        "INSERT INTO library_roots (path, kind, added_at, name) VALUES (?1, ?2, ?3, ?4)",
        // A Videos folder keeps the name typed for it, else the first merged one's.
        params![
            path,
            kind,
            now_secs(),
            name.map(str::trim)
                .filter(|n| !n.is_empty())
                .map(str::to_string)
                .or_else(|| inside.iter().find_map(|r| r.name.clone()))
        ],
    )
    .map_err(to_string_err)?;
    let new_id = tx.last_insert_rowid();
    let sources: Vec<_> = inside.iter().map(|root| root.id).collect();
    crate::profiles::merge_roots(&tx, &sources, new_id)?;
    let folders: Vec<_> = inside
        .iter()
        .map(|root| crate::following::TakenIn {
            id: root.id,
            path: root.path.clone(),
            target: crate::following::beneath(
                path,
                &on_disk.get(&root.id).cloned().unwrap_or_else(|| names_below(path, &root.path)),
            ),
        })
        .collect();
    crate::following::take_in(&tx, &folders, new_id)?;
    for root in &inside {
        tx.execute("DELETE FROM library_roots WHERE id = ?1", params![root.id])
            .map_err(to_string_err)?;
    }
    tx.commit().map_err(to_string_err)?;
    Ok(new_id)
}

/// "58 of 60 files found there": how many of a library folder's files are at
/// the same place under `path` (`following::move_root`).
#[derive(Serialize)]
pub struct MoveCheck {
    pub found: usize,
    pub total: usize,
}

/// Async, and the looking off the main thread: a sleeping share can take
/// minutes to answer, and this asks once per file.
#[tauri::command]
pub async fn check_library_root_move(
    db: tauri::State<'_, Db>,
    id: i64,
    path: String,
) -> Result<MoveCheck, String> {
    let path = as_stored(path);
    let paths = {
        let conn = db.0.lock().map_err(to_string_err)?;
        crate::following::moved_paths(&conn, id, &path).map_err(to_string_err)?
    };
    crate::jobs::off_main(move || {
        let found = paths
            .iter()
            .filter(|p| crate::files::metadata(std::path::Path::new(p)).is_ok())
            .count();
        Ok(MoveCheck { found, total: paths.len() })
    })
    .await
}

/// "It moved…": the library folder `id` is now at `path`, with all its rows.
#[tauri::command]
pub async fn move_library_root(
    db: tauri::State<'_, Db>,
    jobs: tauri::State<'_, crate::jobs::Jobs>,
    id: i64,
    path: String,
) -> Result<crate::following::Moved, String> {
    let path = as_stored(path);
    let probe = path.clone();
    if !crate::jobs::off_main(move || Ok(crate::files::is_dir(std::path::Path::new(&probe)))).await? {
        return Err(format!("not a directory: {path}"));
    }
    move_when_idle(&db, &jobs, id, &path)
}

fn move_when_idle(
    db: &Db,
    jobs: &crate::jobs::Jobs,
    id: i64,
    path: &str,
) -> Result<crate::following::Moved, String> {
    // scan_all snapshots each root before walking it on a separate
    // connection. A move between batches would put the same ID under
    // a new path while the scanner still writes from the old one.
    let _running = jobs.try_start(crate::jobs::Job::Scan)
        .ok_or("A library scan or folder move is in progress. Try moving this folder again when it finishes.")?;
    let mut conn = db.0.lock().map_err(to_string_err)?;
    crate::following::move_root(&mut conn, id, path)
}

/// A Movies folder becomes a TV folder or the other way round (GitHub #26).
/// The kind is how its files' names are read where they could be either
/// (`parse.ts`), so what the machine read and matched is read again under the
/// new one — the same rows, so watched marks, resume points and every decision
/// a person made (a match by hand, a placement, "ignored") stay as they are.
/// Videos folders are not matched at all, so they are not part of this.
/// Returns how many files go back to be read; the next scan does it.
#[tauri::command]
pub fn set_library_root_kind(db: tauri::State<Db>, id: i64, kind: String) -> Result<usize, String> {
    let mut conn = db.0.lock().map_err(to_string_err)?;
    set_root_kind(&mut conn, id, &kind)
}

fn set_root_kind(conn: &mut Connection, id: i64, kind: &str) -> Result<usize, String> {
    if kind != "movies" && kind != "tv" {
        return Err(format!("a library folder can be changed to movies or tv, not {kind}"));
    }
    let tx = conn.transaction().map_err(to_string_err)?;
    let now: String = tx
        .query_row("SELECT kind FROM library_roots WHERE id = ?1", [id], |r| r.get(0))
        .map_err(|_| "That library folder is no longer there.".to_string())?;
    if now == crate::videos::KIND {
        return Err("A Videos folder cannot be changed to movies or TV: remove it and add the folder again.".into());
    }
    if now == kind {
        return Ok(0);
    }
    tx.execute("UPDATE library_roots SET kind = ?2 WHERE id = ?1", params![id, kind])
        .map_err(to_string_err)?;
    let again = tx
        .execute(
            &format!(
                "UPDATE media_files AS m
                    SET match_status = 'unparsed', parsed_at = NULL, parsed_title = NULL,
                        parsed_year = NULL, parsed_season = NULL, parsed_episode = NULL,
                        parsed_kind = NULL, parsed_from = NULL, parsed_json = NULL,
                        parsed_episode_last = NULL, title_id = NULL, match_confidence = NULL,
                        match_reason = NULL
                  WHERE m.root_id = ?1 AND m.match_status <> 'video'
                    AND NOT {}",
                crate::following::HAND_DECISION
            ),
            [id],
        )
        .map_err(to_string_err)?;
    tx.commit().map_err(to_string_err)?;
    Ok(again)
}

#[tauri::command]
pub fn remove_library_root(app: tauri::AppHandle, db: tauri::State<Db>, id: i64) -> Result<(), String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    conn.execute("DELETE FROM library_roots WHERE id = ?1", params![id])
        .map_err(to_string_err)?;
    drop(conn);
    // Its files' seek preview pictures go with it (seek_preview.rs).
    crate::seek_preview::sweep_soon(&app);
    Ok(())
}

#[tauri::command]
pub fn list_library_roots(db: tauri::State<Db>) -> Result<Vec<LibraryRoot>, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    list_roots(&conn)
}

fn list_roots(conn: &rusqlite::Connection) -> Result<Vec<LibraryRoot>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT r.id, r.path, r.kind,
                    (SELECT COUNT(*) FROM media_files m WHERE m.root_id = r.id AND m.missing = 0), r.name
             FROM library_roots r ORDER BY r.id",
        )
        .map_err(to_string_err)?;

    let rows = stmt
        .query_map([], |r| {
            Ok(LibraryRoot {
                id: r.get(0)?,
                path: r.get(1)?,
                kind: r.get(2)?,
                file_count: r.get(3)?,
                name: r.get(4)?,
            })
        })
        .map_err(to_string_err)?;

    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(to_string_err)
}

/// Walk every configured root. Uses `ScanDb`, never `Db` — see the note there.
///
/// **Async, and the walk itself on a blocking thread.** A Tauri command that is
/// not `async` runs on the main thread, the one that also serves every other
/// request from the UI. This was such a command, and it runs at every launch:
/// over a sleeping NAS the whole app waited behind it — the rails, a detail
/// page, and the player, which asks for the resume point before it can load
/// anything, with the window see-through the whole time.
#[tauri::command]
pub async fn scan_library(app: tauri::AppHandle) -> Result<ScanReport, String> {
    use tauri::Manager;
    // A second walk would wait for the first on `ScanDb` and then find the
    // same thing again. See `jobs::Jobs`.
    let running = app
        .state::<crate::jobs::Jobs>()
        .try_start(crate::jobs::Job::Scan)
        .ok_or("A scan is already running.")?;

    tauri::async_runtime::spawn_blocking(move || {
        let _running = running;
        let db = app.state::<ScanDb>();
        let mut conn = db.0.lock().map_err(to_string_err)?;
        // No planner statistics here: new files have no title yet, and
        // statistics taken now make Home read every file once per title
        // (`refresh_query_statistics`, after matching, takes them).
        let report = scanner::scan_all(&mut conn).map_err(to_string_err)?;
        Ok(report)
    })
    .await
    .map_err(to_string_err)?
}

/// After matching: refresh SQLite's planner statistics if they no longer
/// describe the library (`db::refresh_statistics_if_stale`), on the scanner's
/// connection, then have the window's connection read them again. Best effort:
/// a failure is logged and the library works as before.
#[tauri::command]
pub async fn refresh_query_statistics(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || {
        let started = std::time::Instant::now();
        let refreshed = {
            let scan = app.state::<ScanDb>();
            let conn = scan.0.lock().map_err(to_string_err)?;
            crate::db::refresh_statistics_if_stale(&conn)
        };
        match refreshed {
            Ok(false) => Ok(false),
            Ok(true) => {
                let db = app.state::<Db>();
                let conn = db.0.lock().map_err(to_string_err)?;
                if let Err(e) = crate::db::reload_statistics(&conn) {
                    crate::log!("library: statistics refreshed, the window could not reload them: {e}");
                }
                crate::log!("library: query statistics refreshed in {} ms", started.elapsed().as_millis());
                Ok(true)
            }
            Err(e) => {
                crate::log!("library: could not refresh query statistics: {e}");
                Ok(false)
            }
        }
    })
    .await
    .map_err(to_string_err)?
}

/// Files awaiting a parse pass. The frontend runs guessit-js over these and
/// writes the results back via `save_parse_results`.
#[tauri::command]
pub fn list_unparsed(db: tauri::State<Db>, limit: i64) -> Result<Vec<MediaFile>, String> {
    query_files(
        db,
        "WHERE m.match_status = 'unparsed' AND m.missing = 0 ORDER BY m.id LIMIT ?1",
        limit,
    )
}

/// What the library holds right inside one folder.
#[derive(Serialize, Debug, PartialEq)]
pub struct FolderNames {
    pub dir: String,
    /// The files in it.
    pub files: Vec<String>,
    /// The folders in it that hold files, at any depth.
    pub folders: Vec<String>,
}

/// The names beside some of the files being parsed: numbers say something about
/// a file only when its neighbours have them too (`showSigns.ts`). One read of
/// the library for a whole batch, however many folders are asked about.
#[tauri::command]
pub fn folder_names(db: tauri::State<Db>, dirs: Vec<String>) -> Result<Vec<FolderNames>, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    names_in(&conn, &dirs).map_err(to_string_err)
}

fn names_in(conn: &Connection, dirs: &[String]) -> rusqlite::Result<Vec<FolderNames>> {
    use std::collections::{BTreeSet, HashMap};
    const SEPARATORS: [char; 2] = ['/', '\\'];
    let mut asked: HashMap<&str, (Vec<String>, BTreeSet<String>)> =
        dirs.iter().map(|d| (d.trim_end_matches(SEPARATORS), Default::default())).collect();
    let mut stmt = conn.prepare_cached("SELECT parent_dir, file_name FROM media_files WHERE missing = 0")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let mut dir = row.get_ref(0)?.as_str()?.trim_end_matches(SEPARATORS);
        if let Some((files, _)) = asked.get_mut(dir) {
            files.push(row.get(1)?);
        }
        while let Some(cut) = dir.rfind(SEPARATORS) {
            let name = &dir[cut + 1..];
            dir = dir[..cut].trim_end_matches(SEPARATORS);
            if let Some((_, folders)) = asked.get_mut(dir) {
                if !folders.contains(name) {
                    folders.insert(name.to_string());
                }
            }
        }
    }
    Ok(dirs
        .iter()
        .filter_map(|dir| {
            let (files, folders) = asked.remove(dir.trim_end_matches(SEPARATORS))?;
            Some(FolderNames { dir: dir.clone(), files, folders: folders.into_iter().collect() })
        })
        .collect())
}

#[tauri::command]
pub fn list_media_files(db: tauri::State<Db>, limit: i64) -> Result<Vec<MediaFile>, String> {
    query_files(
        db,
        "WHERE m.missing = 0 ORDER BY m.parsed_title, m.parsed_season, m.parsed_episode LIMIT ?1",
        limit,
    )
}

fn query_files(
    db: tauri::State<Db>,
    where_clause: &str,
    limit: i64,
) -> Result<Vec<MediaFile>, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    query_files_on(&conn, where_clause, params![limit])
}

pub(crate) fn query_files_on(
    conn: &Connection,
    where_clause: &str,
    bindings: impl rusqlite::Params,
) -> Result<Vec<MediaFile>, String> {
    // Episodes join on the *parsed* season/episode, so a file shows the real
    // episode name only when its numbering actually exists in the fetched data
    // — a mismatch stays visible instead of being papered over.
    let sql = format!(
        "SELECT m.id, m.path, m.parent_dir, m.file_name, m.size_bytes, m.missing, m.match_status,
                m.parsed_title, m.parsed_year, m.parsed_season, m.parsed_episode, m.parsed_kind,
                m.parsed_from, m.title_id, m.match_confidence, m.match_reason,
                t.title AS matched_title, e.name AS episode_name
         FROM media_files m
         LEFT JOIN titles t ON t.id = m.title_id
         LEFT JOIN episodes e ON e.title_id = m.title_id
                             AND e.season  = m.parsed_season
                             AND e.episode = m.parsed_episode
         {where_clause}"
    );

    let mut stmt = conn.prepare(&sql).map_err(to_string_err)?;
    let rows = stmt
        .query_map(bindings, |r| {
            Ok(MediaFile {
                id: r.get(0)?,
                path: r.get(1)?,
                parent_dir: r.get(2)?,
                file_name: r.get(3)?,
                size_bytes: r.get(4)?,
                missing: r.get::<_, i64>(5)? != 0,
                match_status: r.get(6)?,
                parsed_title: r.get(7)?,
                parsed_year: r.get(8)?,
                parsed_season: r.get(9)?,
                parsed_episode: r.get(10)?,
                parsed_kind: r.get(11)?,
                parsed_from: r.get(12)?,
                title_id: r.get(13)?,
                match_confidence: r.get(14)?,
                match_reason: r.get(15)?,
                matched_title: r.get(16)?,
                episode_name: r.get(17)?,
            })
        })
        .map_err(to_string_err)?;

    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(to_string_err)
}

#[tauri::command]
pub fn save_parse_results(
    db: tauri::State<Db>,
    results: Vec<ParseResult>,
) -> Result<usize, String> {
    let mut conn = db.0.lock().map_err(to_string_err)?;
    let tx = conn.transaction().map_err(to_string_err)?;
    let now = now_secs();
    let mut written = 0usize;

    {
        let mut stmt = tx
            .prepare(
                "UPDATE media_files
                    SET parsed_at = ?2, parsed_title = ?3, parsed_year = ?4,
                        parsed_kind = ?7, parsed_from = ?8, parsed_json = ?9,
                        match_status = 'parsed',
                        -- A file placed by hand keeps the person's numbers
                        -- (placing.rs); only the name's reading is new.
                        parsed_season = CASE WHEN placed_from IS NULL THEN ?5 ELSE parsed_season END,
                        parsed_episode = CASE WHEN placed_from IS NULL THEN ?6 ELSE parsed_episode END,
                        parsed_episode_last = CASE WHEN placed_from IS NULL THEN ?10
                                                   ELSE parsed_episode_last END,
                        counted_from = NULL
                  WHERE id = ?1",
            )
            .map_err(to_string_err)?;

        for r in &results {
            stmt.execute(params![
                r.id, now, r.title, r.year, r.season, r.episode, r.kind, r.from, r.raw_json,
                r.episode_last
            ])
            .map_err(to_string_err)?;
            written += 1;
        }
    }

    let ids: Vec<i64> = results.iter().map(|r| r.id).collect();
    crate::placing::hold_beside_placed(&tx, &ids).map_err(to_string_err)?;
    tx.commit().map_err(to_string_err)?;
    Ok(written)
}

/// Clears every parse result so the parser can be re-run after a change to the
/// parsing rules. Scan data is untouched — this never re-reads the filesystem.
#[tauri::command]
pub fn reset_parse(db: tauri::State<Db>) -> Result<usize, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    // Match links must go too. Leaving title_id set while the file claims to
    // be unparsed is an inconsistent state, and it strands titles that nothing
    // points at any more.
    let n = crate::lifecycle::reset_parses(&conn).map_err(to_string_err)?;

    conn.execute(
        "DELETE FROM titles
          WHERE id NOT IN (SELECT title_id FROM media_files WHERE title_id IS NOT NULL)",
        [],
    )
    .map_err(to_string_err)?;

    Ok(n)
}

#[tauri::command]
pub fn library_stats(db: tauri::State<Db>) -> Result<LibraryStats, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    conn.query_row(
        "SELECT COUNT(*),
                SUM(CASE WHEN match_status = 'unparsed' THEN 1 ELSE 0 END),
                SUM(CASE WHEN match_status = 'parsed'   THEN 1 ELSE 0 END),
                SUM(CASE WHEN missing = 1 THEN 1 ELSE 0 END),
                COALESCE(SUM(size_bytes), 0)
         FROM media_files",
        [],
        |r| {
            Ok(LibraryStats {
                total: r.get(0)?,
                unparsed: r.get::<_, Option<i64>>(1)?.unwrap_or(0),
                parsed: r.get::<_, Option<i64>>(2)?.unwrap_or(0),
                missing: r.get::<_, Option<i64>>(3)?.unwrap_or(0),
                total_bytes: r.get(4)?,
            })
        },
    )
    .map_err(to_string_err)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An in-memory library with two TV folders and a film folder, one file
    /// each, and a watch position on the first file.
    fn library() -> rusqlite::Connection {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::migrate(&conn).unwrap();
        conn.execute_batch(
            "PRAGMA foreign_keys=ON;
             INSERT INTO library_roots (id, path, kind, added_at) VALUES
                 (1, 'D:\\Media\\Shows A', 'tv', 0),
                 (2, 'd:\\media\\Shows B\\', 'tv', 0),
                 (3, 'D:\\Media\\Films', 'movies', 0);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                 size_bytes, modified_at, first_seen_at, last_seen_at) VALUES
                 (1, 1, 'D:\\Media\\Shows A\\a.mkv', 'D:\\Media\\Shows A', 'a.mkv', 'mkv', 1, 1, 1, 1),
                 (2, 2, 'D:\\Media\\Shows B\\b.mkv', 'D:\\Media\\Shows B', 'b.mkv', 'mkv', 1, 1, 1, 1),
                 (3, 3, 'D:\\Media\\Films\\c.mkv', 'D:\\Media\\Films', 'c.mkv', 'mkv', 1, 1, 1, 1);
             INSERT INTO playback_state (file_id, position_secs, completed, updated_at)
                 VALUES (1, 812.5, 0, 1);",
        )
        .unwrap();
        conn
    }

    /// A file taken out of the library (missing) is not counted: the Library
    /// page's tile and Settings say how many videos are there to play.
    #[test]
    fn a_missing_file_is_not_counted() {
        let conn = library();
        conn.execute("UPDATE media_files SET missing = 1 WHERE id = 1", []).unwrap();
        let counts: Vec<(i64, i64)> = list_roots(&conn).unwrap().iter().map(|r| (r.id, r.file_count)).collect();
        assert_eq!(counts, vec![(1, 0), (2, 1), (3, 1)]);
    }

    #[test]
    fn the_names_beside_a_file_are_those_right_in_its_folder() {
        let conn = library();
        conn.execute("DELETE FROM media_files", []).unwrap();
        for (id, dir, name, missing) in [
            (1, "D:/Movies/Lantern Road/Season 1", "01.mkv", 0),
            (2, "D:/Movies/Lantern Road/Season 2/Disc 1", "01.mkv", 0),
            (3, "D:/Movies/Lantern Road", "Loose.mkv", 0),
            (4, "D:/Movies/Lantern Road", "Gone.mkv", 1),
            (5, "D:/Movies/Lantern Road Two", "Other.mkv", 0),
            (6, "\\\\NAS\\Films\\Show", "02.mkv", 0),
        ] {
            conn.execute(
                "INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension, size_bytes,
                        modified_at, first_seen_at, last_seen_at, missing)
                 VALUES (?1, 1, ?1, ?2, ?3, 'mkv', 1, 0, 0, 0, ?4)",
                params![id, dir, name, missing],
            )
            .unwrap();
        }
        let ask = ["D:/Movies/Lantern Road".to_string(), "\\\\NAS\\Films\\Show".into(), "D:/Nothing".into()];
        let found = names_in(&conn, &ask).unwrap();
        assert_eq!(found[0].files, ["Loose.mkv"]);
        assert_eq!(found[0].folders, ["Season 1", "Season 2"]);
        assert_eq!(found[1].files, ["02.mkv"]);
        assert!(found[2].files.is_empty() && found[2].folders.is_empty());
    }

    /// `cargo test --lib names_beside_ten_thousand -- --ignored --nocapture`
    #[test]
    #[ignore = "a measurement"]
    fn names_beside_ten_thousand() {
        let mut conn = library();
        let tx = conn.transaction().unwrap();
        for id in 1000..11_000i64 {
            tx.execute(
                "INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension, size_bytes,
                        modified_at, first_seen_at, last_seen_at, missing)
                 VALUES (?1, 1, ?1, ?2, ?3, 'mkv', 1, 0, 0, 0, 0)",
                params![id, format!("D:/Movies/Show {}", id / 10), format!("{:02} - Name.mkv", id % 10)],
            )
            .unwrap();
        }
        tx.commit().unwrap();
        let began = std::time::Instant::now();
        for batch in 0..20 {
            let ask: Vec<String> = (0..50).map(|i| format!("D:/Movies/Show {}", 100 + batch * 50 + i)).collect();
            assert!(names_in(&conn, &ask).unwrap().iter().all(|f| f.files.len() == 10));
        }
        println!("20 batches of 500 among 10,000 files: {:?}", began.elapsed());
    }

    fn root_ids_of_files(conn: &rusqlite::Connection) -> Vec<(i64, i64)> {
        let mut stmt = conn.prepare("SELECT id, root_id FROM media_files ORDER BY id").unwrap();
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        rows.map(|r| r.unwrap()).collect()
    }

    #[test]
    fn merging_preserves_unanimous_choices_and_refuses_mixed_permissions_atomically() {
        use crate::profiles::{add, roots, set_roots};
        let mut conn = library();
        conn.execute("DELETE FROM library_roots WHERE id = 3", []).unwrap();
        let all = add(&conn, "All", None, true).unwrap().id;
        let none = add(&conn, "None", None, true).unwrap().id;
        let mixed = add(&conn, "Mixed", None, true).unwrap().id;
        set_roots(&conn, none, &[]).unwrap();
        set_roots(&conn, mixed, &[1]).unwrap();
        let err = merge_roots(&mut conn, "D:/Media", "tv", None).unwrap_err();
        assert!(err.contains("Mixed"), "{err}");
        assert_eq!(roots(&conn, all).unwrap(), [1, 2]);
        assert_eq!(roots(&conn, mixed).unwrap(), [1]);
        assert_eq!(root_ids_of_files(&conn), [(1, 1), (2, 2)]);
        set_roots(&conn, mixed, &[1, 2]).unwrap();
        let merged = merge_roots(&mut conn, "D:/Media", "tv", None).unwrap();
        assert_eq!(roots(&conn, all).unwrap(), [merged]);
        assert_eq!(roots(&conn, mixed).unwrap(), [merged]);
        assert!(roots(&conn, none).unwrap().is_empty());
    }

    /// The point of merging rather than remove-and-add: the files keep their
    /// ids, so what is recorded about them (a resume point here) survives.
    #[test]
    fn merging_keeps_the_files_and_their_history() {
        let mut conn = library();
        let inside = roots_inside(&conn, r"D:\Media").unwrap();
        assert_eq!(inside.len(), 3);

        // The film folder is a different kind, so the whole merge is refused
        // and nothing changes.
        let refused = merge_roots(&mut conn, r"D:\Media", "tv", None).unwrap_err();
        assert!(refused.contains("movies library folder"), "got {refused}");
        assert_eq!(root_ids_of_files(&conn), vec![(1, 1), (2, 2), (3, 3)]);

        conn.execute("DELETE FROM library_roots WHERE id = 3", []).unwrap();
        // A typed name is kept through the merge (S5: it was lost).
        let id = merge_roots(&mut conn, r"D:\Media", "tv", Some(" Home videos ")).unwrap();
        assert_eq!(root_ids_of_files(&conn), vec![(1, id), (2, id)]);
        let name: Option<String> =
            conn.query_row("SELECT name FROM library_roots WHERE id = ?1", [id], |r| r.get(0)).unwrap();
        assert_eq!(name.as_deref(), Some("Home videos"));
        let roots: i64 = conn.query_row("SELECT COUNT(*) FROM library_roots", [], |r| r.get(0)).unwrap();
        assert_eq!(roots, 1);
        let position: f64 = conn
            .query_row("SELECT position_secs FROM playback_state WHERE file_id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(position, 812.5);
    }

    #[test]
    fn a_move_waits_for_the_scanners_root_snapshot_to_retire() {
        use crate::jobs::{Job, Jobs};
        use super::{Db, move_when_idle};

        let folder = std::env::temp_dir().join(format!("skrin-move-scan-{}", std::process::id()));
        std::fs::create_dir(&folder).unwrap();
        let old = folder.join("Old");
        let new = folder.join("New");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::create_dir_all(&new).unwrap();
        for root in [&old, &new] {
            std::fs::write(root.join("Film.mkv"), b"film").unwrap();
        }
        let path = folder.join("library.db");
        let conn = crate::db::open(&path).unwrap();
        conn.execute(
            "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, ?1, 'movies', 0)",
            [old.to_string_lossy().as_ref()],
        ).unwrap();
        let db = Db(std::sync::Mutex::new(conn));
        let mut scan = crate::db::open_secondary(&path).unwrap();
        crate::scanner::scan_all(&mut scan).unwrap();
        let snapshot = |conn: &rusqlite::Connection| {
            conn.query_row("SELECT path FROM library_roots WHERE id = 1", [], |r| r.get::<_, String>(0)).unwrap()
        };
        let jobs = Jobs::default();
        let running = jobs.try_start(Job::Scan).unwrap();
        let before = snapshot(&scan);
        let ids = root_ids_of_files(&scan);
        assert_eq!(ids.len(), 1);
        assert!(move_when_idle(&db, &jobs, 1, &new.to_string_lossy()).is_err());
        assert_eq!(snapshot(&scan), before);
        drop(running);

        move_when_idle(&db, &jobs, 1, &new.to_string_lossy()).unwrap();
        let _next = jobs.try_start(Job::Scan).unwrap();
        let report = crate::scanner::scan_all(&mut scan).unwrap();
        assert_eq!((report.files_added, report.files_missing), (0, 0));
        assert_eq!(root_ids_of_files(&scan), ids);
        assert_eq!(snapshot(&scan), new.to_string_lossy());
        drop(scan);
        drop(db);
        std::fs::remove_dir_all(folder).unwrap();
    }

    /// GitHub #26: a folder added as TV by mistake becomes Movies. What the
    /// machine decided is read again; a match by hand and the resume point stay.
    #[test]
    fn changing_a_folders_kind_reads_its_files_again_and_keeps_decisions() {
        let mut conn = library();
        conn.execute_batch(
            "INSERT INTO titles (id, kind, provider, provider_id, title, fetched_at)
                 VALUES (7, 'movie', 'tmdb', '7', 'A film', 0);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                 size_bytes, modified_at, first_seen_at, last_seen_at, match_status, title_id,
                 match_reason) VALUES
                 (4, 1, 'D:\\Media\\Shows A\\d.mkv', 'D:\\Media\\Shows A', 'd.mkv', 'mkv',
                  1, 1, 1, 1, 'matched', 7, 'manual: picked');
             UPDATE media_files SET match_status = 'matched', title_id = 7,
                 parsed_title = 'A film' WHERE id = 1;",
        )
        .unwrap();
        assert_eq!(set_root_kind(&mut conn, 1, "movies").unwrap(), 1);
        let kind: String =
            conn.query_row("SELECT kind FROM library_roots WHERE id = 1", [], |r| r.get(0)).unwrap();
        assert_eq!(kind, "movies");
        let state = |id: i64| -> (String, Option<i64>) {
            conn.query_row(
                "SELECT match_status, title_id FROM media_files WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        };
        assert_eq!(state(1), ("unparsed".into(), None));
        assert_eq!(state(4), ("matched".into(), Some(7)));
        // Another folder's files are not touched.
        assert_eq!(state(2).0, "unparsed");
        let position: f64 = conn
            .query_row("SELECT position_secs FROM playback_state WHERE file_id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(position, 812.5);
        // The same kind again does nothing; Videos is refused either way.
        assert_eq!(set_root_kind(&mut conn, 1, "movies").unwrap(), 0);
        assert!(set_root_kind(&mut conn, 1, "videos").is_err());
        conn.execute("UPDATE library_roots SET kind = 'videos' WHERE id = 2", []).unwrap();
        assert!(set_root_kind(&mut conn, 2, "tv").is_err());
    }

    /// Merging is for a folder that holds library folders, nothing else.
    #[test]
    fn merging_refuses_what_is_not_a_parent() {
        let mut conn = library();
        // Inside an existing folder, and the same folder: not parents.
        assert!(merge_roots(&mut conn, r"D:\Media\Shows A\Season 1", "tv", None).is_err());
        assert!(merge_roots(&mut conn, r"D:\Media\Shows A", "tv", None).is_err());
        // A sibling with a shared prefix holds nothing.
        assert!(merge_roots(&mut conn, r"D:\Media2", "tv", None).is_err());
        assert!(roots_inside(&conn, r"D:\Media2").unwrap().is_empty());
        assert_eq!(root_ids_of_files(&conn), vec![(1, 1), (2, 2), (3, 3)]);
    }

    #[test]
    fn a_posix_merge_keeps_case_and_literal_backslashes_distinct() {
        let mut conn = library();
        conn.execute_batch(
            "UPDATE library_roots SET path = CASE id
                WHEN 1 THEN '/Media/Shows'
                WHEN 2 THEN '/media/Shows'
                WHEN 3 THEN '/Media\\Films' END;
             UPDATE media_files SET parent_dir = (SELECT path FROM library_roots WHERE id = root_id);
             UPDATE media_files SET path = parent_dir || '/' || file_name;",
        ).unwrap();
        let id = merge_roots(&mut conn, "/Media/", "tv", None).unwrap();
        assert_eq!(root_ids_of_files(&conn), vec![(1, id), (2, 2), (3, 3)]);
        assert_ne!(comparable("/Media"), comparable("/media"));
        assert_ne!(comparable("/Media"), comparable(r"/Media\"));
        assert_eq!(comparable("/Media/"), comparable("/Media"));
    }

    #[test]
    fn unc_and_direct_share_roots_keep_their_existing_comparison() {
        assert_eq!(comparable(r"\\NAS\Films\"), comparable("//nas/films"));
        assert_eq!(comparable(r"smb://NAS/Films\Series"), comparable("smb://nas/films/series/"));
    }

    #[test]
    fn windows_paths_compare_case_insensitively() {
        assert_eq!(comparable(r"D:\Media"), comparable(r"d:\media"));
        assert_eq!(comparable(r"D:\Media\"), comparable(r"D:\Media"));
        assert_eq!(comparable(r"D:\Media"), comparable("D:/Media"));
    }

    /// However a folder was typed, it is stored one way: `D:` gave files such
    /// as `D:Film.mkv`, which the player names `D:\Film.mkv` (GitHub #88).
    #[test]
    fn a_windows_folder_is_written_one_way() {
        for (typed, stored) in [
            ("D:", r"D:\"),
            (r"D:\", r"D:\"),
            (r"d:Films", r"d:\Films"),
            (r"D:\\Films\.\New\", r"D:\Films\New"),
            (r"D:\Films\Old\..\New", r"D:\Films\New"),
            (r"D:\..\Films", r"D:\Films"),
            ("D:/Films/New", r"D:\Films\New"),
            (r"\\?\D:\Films", r"D:\Films"),
            (r"\\?\UNC\nas\films\New", r"\\nas\films\New"),
            (r"//nas/films//New/", r"\\nas\films\New"),
            (r"\\nas\films\..\..", r"\\nas\films"),
        ] {
            assert_eq!(tidy_windows(typed).as_deref(), Some(stored), "{typed}");
            assert_eq!(tidy_windows(stored).as_deref(), Some(stored), "tidy already: {stored}");
            assert_eq!(comparable(typed), comparable(stored), "one folder: {typed}");
        }
        // Not ours to rewrite: another system's path, a device, a name that
        // is reached no other way.
        for other in ["/mnt//films/.", "smb://nas/films", r"\\?\Volume{1}\Films", r"\\.\X:\a", r"\\?\D:\Vol. 2.\a", "Films", ""] {
            assert_eq!(tidy_windows(other), None, "{other}");
        }
        assert_ne!(comparable("/mnt//films"), comparable("/mnt/films"));
        // A folder in a drive typed bare is in that drive.
        assert!(is_within(&comparable(r"D:\Films"), &comparable("D:")));
    }

    /// First start stored `D:\/Films` and, on Linux, `//mnt/films` (GitHub #88).
    /// Both are the folder they look like, and neither is stored so again.
    #[test]
    fn a_folder_first_start_stored_with_a_separator_too_many_is_that_folder() {
        assert_eq!(comparable(r"D:\/Films"), comparable(r"D:\Films"));
        assert_eq!(comparable(r"D:\/Films\A film\a.mkv"), comparable(r"d:\films\A film\a.mkv"));
        assert_eq!(tidy_windows(r"D:\/Films/New").as_deref(), Some(r"D:\Films\New"));
        assert_eq!(comparable(r"C:\Users\me\Videos/Phone"), comparable(r"C:\Users\me\Videos\Phone"));
        if cfg!(windows) {
            assert_eq!(as_stored(r"D:\/Films".into()), r"D:\Films");
            assert_eq!(comparable_here("//nas/films"), comparable(r"\\nas\films"));
        } else {
            assert_eq!(as_stored("//mnt/Films".into()), "/mnt/Films");
            assert_eq!(as_stored("/mnt/Films".into()), "/mnt/Films");
            assert_eq!(as_stored("smb://nas/films".into()), "smb://nas/films");
            assert_eq!(as_stored("//".into()), "/");
            assert_eq!(comparable_here("//mnt/Films/"), comparable_here("/mnt/Films"));
            assert_ne!(comparable_here("//mnt/Films"), comparable_here("/mnt/films"));
            assert!(is_within(&comparable_here("//mnt/Films/New"), &comparable_here("/mnt/Films")));
        }
    }

    /// The same through the library's own look at its folders: inside a folder
    /// stored so nothing is added a second time, and the drive around it finds it.
    #[test]
    fn a_folder_stored_with_a_separator_too_many_is_seen_from_inside_and_out() {
        let (odd, plain, around) =
            if cfg!(windows) { (r"D:\/Films", r"D:\Films", r"D:\") } else { ("//mnt/films", "/mnt/films", "/mnt") };
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::migrate(&conn).unwrap();
        conn.execute("INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, ?1, 'movies', 0)", [odd]).unwrap();
        assert_eq!(roots_inside(&conn, around).unwrap().len(), 1);
        assert_eq!(roots_inside(&conn, plain).unwrap().len(), 0, "the folder itself");
        let refused = merge_roots(&mut conn, plain, "movies", None).unwrap_err();
        assert!(refused.contains("already in a library folder"), "{refused}");
        assert!(merge_roots(&mut conn, around, "movies", None).is_ok());
    }

    /// Where a merged folder's files go: below the new folder, as its scan
    /// writes them, however the old one was written.
    #[test]
    fn a_merged_folder_is_named_from_the_folder_around_it() {
        for (outer, inner, names) in [
            (r"D:\", r"D:\/Films", vec!["Films"]),
            (r"D:\", r"d:\films\New\", vec!["films", "New"]),
            (r"D:\Media", r"d:/media//TV Shows/.", vec!["TV Shows"]),
            (r"\\nas\films", "//NAS/films/Old/", vec!["Old"]),
            ("/mnt", "/mnt/films/", vec!["films"]),
            ("/mnt/", "/mnt//films/a b", vec!["films", "a b"]),
            ("/", r"/mnt/a\b", vec!["mnt", r"a\b"]),
            ("smb://nas/films", "smb://NAS/films/Old", vec!["Old"]),
            ("/mnt", "/mnt", vec![]),
        ] {
            // `//NAS/films` is a share on Windows only.
            if cfg!(windows) || !inner.starts_with("//") {
                assert_eq!(names_below(outer, inner), names, "{outer} {inner}");
            }
        }
        if !cfg!(windows) {
            assert_eq!(names_below("/mnt", "//mnt/Films"), ["Films"]);
        }
    }

    /// A folder typed in other letters than the disk's: a scan of the folder
    /// around it writes the disk's, so the merge does too.
    #[cfg(windows)]
    #[test]
    fn a_folder_typed_in_small_letters_gets_the_disks_own() {
        let dir = std::env::temp_dir().join(format!("kinema-merge-case-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("Films").join("New")).unwrap();
        let around = dir.to_string_lossy().into_owned();
        let spelled = |names: &[&str]| spelled_on_disk(&around, names.iter().map(|n| n.to_string()).collect());
        assert_eq!(spelled(&["films", "NEW"]), ["Films", "New"]);
        assert_eq!(spelled(&["Films", "New"]), ["Films", "New"]);
        assert_eq!(spelled(&["films", "gone", "x"]), ["Films", "gone", "x"]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_trailing_separator_does_not_make_a_different_root() {
        assert_eq!(comparable(r"\nas\share\tv\"), comparable(r"\nas\share\tv"));
    }

    #[test]
    fn nesting_is_detected_in_both_directions() {
        let outer = comparable(r"D:\Media");
        let inner = comparable(r"D:\Media\TV Shows");
        assert!(is_within(&inner, &outer));
        assert!(!is_within(&outer, &inner));
    }

    #[test]
    fn a_root_is_within_itself() {
        let one = comparable(r"D:\Media");
        assert!(is_within(&one, &one));
    }

    /// The bug a naive `starts_with` would introduce: these are siblings, and
    /// refusing the second would be worse than the duplicate it is preventing.
    #[test]
    fn a_sibling_with_a_shared_prefix_is_not_nested() {
        let media = comparable(r"D:\Media");
        let media2 = comparable(r"D:\Media2");
        assert!(!is_within(&media2, &media));
        assert!(!is_within(&media, &media2));
    }
}
