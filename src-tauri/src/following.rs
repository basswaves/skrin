//! A file that was renamed or moved keeps its row (GitHub #14, review 2026-11
//! finding 4).
//!
//! Every record about a file hangs on its row, and the scanner finds a row by
//! its exact path. A renamed file used to come back as a new row, with nothing:
//! a match or season picked by hand, an "ignored", a title kept under its own
//! name, and the resume point of a file no provider knows all stayed on the old
//! row, now missing, which nothing looks at again.
//!
//! So after every library folder has been walked (a file can cross from one to
//! another, and a folder marks its missing only at its own end), each file new
//! in this scan is compared with the rows that are missing: the **same size and
//! time** is the same file, and failing that the **same size and name** (a copy
//! to another drive gets a new time). Only exactly one against exactly one: two
//! candidates either way and nothing is assumed, and the file is new, as before.
//! A wrong pairing would hand one film's history to another, which is worse
//! than losing it.
//!
//! The old row takes the new path and the new row goes. A decision made by
//! hand stays; anything the machine decided is read again from the new name,
//! so renaming a badly named file to fix a wrong match still works. A folder
//! that could not be reached is never marked missing (`scanner::scan_root`),
//! so nothing on it can be paired.
//!
//! Nothing here touches the disk: the scan already has the sizes and times.

use rusqlite::{params, Connection, OptionalExtension, Transaction};
use std::collections::{HashMap, HashSet};

/// One row, as much as pairing needs.
#[derive(Debug, Clone)]
struct Row {
    id: i64,
    root_id: i64,
    videos: bool,
    path: String,
    parent_dir: String,
    file_name: String,
    extension: String,
    size: i64,
    modified: i64,
}

const ROW: &str = "SELECT m.id, m.root_id, r.kind = 'videos', m.path, m.parent_dir, m.file_name,
                          m.extension, m.size_bytes, m.modified_at
                     FROM media_files m JOIN library_roots r ON r.id = m.root_id";

fn row(r: &rusqlite::Row) -> rusqlite::Result<Row> {
    Ok(Row {
        id: r.get(0)?,
        root_id: r.get(1)?,
        videos: r.get(2)?,
        path: r.get(3)?,
        parent_dir: r.get(4)?,
        file_name: r.get(5)?,
        extension: r.get(6)?,
        size: r.get(7)?,
        modified: r.get(8)?,
    })
}

/// What one pass compares on, besides the size and whether it is a Videos
/// folder's (a Videos folder's files are never parsed, so one never becomes
/// the other).
/// What two rows are compared on in one pass.
type Key = (bool, i64, String);

fn pairs(new: &[Row], gone: &[Row]) -> Vec<(usize, usize)> {
    let mut found = Vec::new();
    let mut new_used: HashSet<usize> = HashSet::new();
    let mut gone_used: HashSet<usize> = HashSet::new();
    let by_time = |r: &Row| (r.modified != 0).then(|| (r.videos, r.size, r.modified.to_string()));
    let by_name = |r: &Row| Some((r.videos, r.size, r.file_name.clone()));
    for key in [&by_time as &dyn Fn(&Row) -> Option<Key>, &by_name] {
        let mut groups: HashMap<Key, (Vec<usize>, Vec<usize>)> = HashMap::new();
        for (i, r) in new.iter().enumerate().filter(|(i, _)| !new_used.contains(i)) {
            if let Some(k) = key(r) {
                groups.entry(k).or_default().0.push(i);
            }
        }
        for (i, r) in gone.iter().enumerate().filter(|(i, _)| !gone_used.contains(i)) {
            if let Some(k) = key(r) {
                if let Some(group) = groups.get_mut(&k) {
                    group.1.push(i);
                }
            }
        }
        for (n, g) in groups.into_values() {
            if let ([n], [g]) = (n.as_slice(), g.as_slice()) {
                new_used.insert(*n);
                gone_used.insert(*g);
                found.push((*g, *n));
            }
        }
    }
    found.sort();
    found
}

/// Whether a row holds a decision a person made: a match, a hold, an
/// "ignored", a season or number placed by hand, a title kept under its own
/// name. Those survive a rename as they are.
pub(crate) const HAND_DECISION: &str = "(m.match_hold = 1 OR m.match_status = 'ignored'
     OR m.placed_from IS NOT NULL OR IFNULL(m.match_reason, '') LIKE 'manual:%'
     OR EXISTS (SELECT 1 FROM titles t WHERE t.id = m.title_id AND t.provider = 'local'))";

/// Pair the files `added` in this scan with missing rows, and move each pair
/// onto the old row. Returns the old rows' ids.
pub fn follow(conn: &mut Connection, added: &[i64]) -> rusqlite::Result<Vec<i64>> {
    // A first scan adds everything and has nothing missing: ask nothing more.
    let any_missing: bool =
        conn.query_row("SELECT EXISTS (SELECT 1 FROM media_files WHERE missing = 1)", [], |r| r.get(0))?;
    if added.is_empty() || !any_missing {
        return Ok(Vec::new());
    }
    let new: Vec<Row> = {
        let mut stmt = conn.prepare_cached(&format!("{ROW} WHERE m.id = ?1 AND m.missing = 0 AND m.size_bytes > 0"))?;
        let mut rows = Vec::new();
        for id in added {
            if let Ok(r) = stmt.query_row([id], row) {
                rows.push(r);
            }
        }
        rows
    };
    let sizes: HashSet<i64> = new.iter().map(|r| r.size).collect();
    if sizes.is_empty() {
        return Ok(Vec::new());
    }
    // The missing index covers the flag, not size. Asking once per
    // distinct size walks the same missing rows thousands of times.
    let gone: Vec<Row> = {
        let mut stmt = conn.prepare_cached(&format!("{ROW} WHERE m.missing = 1 ORDER BY m.id"))?;
        let mut cursor = stmt.query([])?;
        let mut rows = Vec::new();
        while let Some(candidate) = cursor.next()? {
            if sizes.contains(&candidate.get::<_, i64>(7)?) {
                rows.push(row(candidate)?);
            }
        }
        rows
    };
    if gone.is_empty() {
        return Ok(Vec::new());
    }
    let found = pairs(&new, &gone);
    if found.is_empty() {
        return Ok(Vec::new());
    }

    let now = crate::util::now_secs();
    let tx = conn.transaction()?;
    let mut followed = Vec::with_capacity(found.len());
    {
        let mut take = tx.prepare(
            "UPDATE media_files
                SET root_id = ?2, path = ?3, parent_dir = ?4, file_name = ?5, extension = ?6,
                    size_bytes = ?7, modified_at = ?8, last_seen_at = ?9, missing = 0
              WHERE id = ?1",
        )?;
        // What the machine decided is read again from the new name.
        let mut read_again = tx.prepare(&format!(
            "UPDATE media_files AS m
                SET match_status = 'unparsed', parsed_at = NULL, parsed_title = NULL,
                    parsed_year = NULL, parsed_season = NULL, parsed_episode = NULL,
                    parsed_kind = NULL, parsed_from = NULL, parsed_json = NULL,
                    parsed_episode_last = NULL, title_id = NULL, match_confidence = NULL,
                    match_reason = NULL
              WHERE m.id = ?1 AND m.match_status <> 'video' AND NOT {HAND_DECISION}"
        ))?;
        for (g, n) in found {
            let (old, new) = (&gone[g], &new[n]);
            absorb_file(&tx, old.id, new.id)?;
            let changed = take.execute(params![
                old.id,
                new.root_id,
                new.path,
                new.parent_dir,
                new.file_name,
                new.extension,
                new.size,
                new.modified,
                now
            ])?;
            if changed != 1 {
                return Err(rusqlite::Error::QueryReturnedNoRows);
            }
            read_again.execute([old.id])?;
            carry_paths(&tx, old.id, &old.path, &new.path, &old.parent_dir, &new.parent_dir)?;
            crate::log!("scan: followed a file renamed or moved, row {}", old.id);
            followed.push(old.id);
        }
    }
    tx.commit()?;
    Ok(followed)
}

/// A scan may already have indexed the destination. Only replace a row
/// belonging to the expected folder. Any other collision must abort the move.
pub(crate) fn absorb_destination(
    tx: &Transaction<'_>,
    keep: i64,
    root: i64,
    path: &str,
) -> rusqlite::Result<usize> {
    let other = tx
        .prepare_cached("SELECT id FROM media_files WHERE root_id = ?1 AND path = ?2 AND id <> ?3")?
        .query_row(params![root, path, keep], |r| r.get(0))
        .optional()?;
    match other {
        Some(id) => absorb_file(tx, keep, id),
        None => Ok(0),
    }
}

/// Every table tied to a file by id, and what happens to the duplicate's rows
/// when two rows become one (INVARIANTS 1.7). A test fails when a new table
/// references `media_files` without being listed here.
/// - `playback_state` (per profile): each person's newest resume point.
/// - `skip_markers`, `analysed_segments`, `media_probe` (one row per file,
///   about the same bytes): the newer row wins, the kept row on a tie.
/// - `remote_skip_answers` (one row per file and service): the newer answer
///   per service.
/// - `subtitle_files`: both kept; an identical row is not doubled.
/// - `worth_a_look`, `worth_a_look_todo`, `playlist_items`: both kept, the
///   kept row's own entry on a clash.
#[cfg(test)]
pub(crate) const PER_FILE_TABLES: &[&str] = &[
    "analysed_segments",
    "media_probe",
    "playback_state",
    "playlist_items",
    "remote_skip_answers",
    "skip_markers",
    "subtitle_files",
    "worth_a_look",
    "worth_a_look_todo",
];

/// Deleting the duplicate cascades to its rows, so everything it holds is
/// carried over first (`PER_FILE_TABLES`). Each person's newest resume point
/// (the original wins ties), keeping a watched mark through a rewatch just as
/// playback::store_progress does.
fn absorb_file(tx: &Transaction<'_>, keep: i64, other: i64) -> rusqlite::Result<usize> {
    tx.prepare_cached(
        "INSERT INTO playback_state
            (profile_id, file_id, position_secs, duration_secs, completed, updated_at, fraction, old_copy_secs)
         SELECT profile_id, ?1, position_secs, duration_secs, completed, updated_at, fraction, old_copy_secs
           FROM playback_state WHERE file_id = ?2
         ON CONFLICT(profile_id, file_id) DO UPDATE SET
            position_secs = CASE WHEN excluded.updated_at > updated_at THEN excluded.position_secs ELSE position_secs END,
            duration_secs = CASE WHEN excluded.updated_at > updated_at THEN excluded.duration_secs ELSE duration_secs END,
            fraction = CASE WHEN excluded.updated_at > updated_at THEN excluded.fraction ELSE fraction END,
            old_copy_secs = CASE WHEN excluded.completed AND (NOT completed OR excluded.updated_at > updated_at)
                                 THEN excluded.old_copy_secs ELSE old_copy_secs END,
            completed = MAX(completed, excluded.completed),
            updated_at = MAX(updated_at, excluded.updated_at)",
    )?
    .execute(params![keep, other])?;
    for (table, at) in [
        ("skip_markers", "checked_at"),
        ("analysed_segments", "analysed_at"),
        ("media_probe", "probed_at"),
    ] {
        tx.prepare_cached(&format!(
            "DELETE FROM {table} WHERE file_id = ?1 AND EXISTS
                (SELECT 1 FROM {table} AS o WHERE o.file_id = ?2 AND o.{at} > {table}.{at})"
        ))?
        .execute(params![keep, other])?;
    }
    tx.prepare_cached(
        "DELETE FROM remote_skip_answers WHERE file_id = ?1 AND EXISTS
            (SELECT 1 FROM remote_skip_answers AS o
              WHERE o.file_id = ?2 AND o.source = remote_skip_answers.source
                AND o.fetched_at > remote_skip_answers.fetched_at)",
    )?
    .execute(params![keep, other])?;
    for table in [
        "skip_markers",
        "analysed_segments",
        "media_probe",
        "remote_skip_answers",
        "worth_a_look",
        "worth_a_look_todo",
    ] {
        // A clash left behind goes with the duplicate.
        tx.prepare_cached(&format!("UPDATE OR IGNORE {table} SET file_id = ?1 WHERE file_id = ?2"))?
            .execute(params![keep, other])?;
    }
    tx.prepare_cached(
        "UPDATE subtitle_files SET media_file_id = ?1 WHERE media_file_id = ?2
            AND NOT EXISTS (SELECT 1 FROM subtitle_files AS k
                             WHERE k.media_file_id = ?1 AND k.language = subtitle_files.language
                               AND k.forced = subtitle_files.forced
                               AND k.os_file_id IS subtitle_files.os_file_id
                               AND k.path IS subtitle_files.path)",
    )?
    .execute(params![keep, other])?;
    tx.prepare_cached("UPDATE playlist_items SET file_id = ?1 WHERE file_id = ?2")?
        .execute(params![keep, other])?;
    tx.prepare_cached("DELETE FROM media_files WHERE id = ?1")?
        .execute([other])
}

/// The other places a file's path or folder is kept, moved with it: a chosen
/// version, a playlist entry, a Videos folder's track choices and its put-away
/// Continue Watching card (those by folder, and only once nothing is left in
/// the old folder).
pub(crate) fn carry_paths(
    conn: &Connection,
    id: i64,
    old_path: &str,
    new_path: &str,
    old_dir: &str,
    new_dir: &str,
) -> rusqlite::Result<()> {
    carry_file(conn, id, old_path, new_path)?;
    carry_dir(conn, old_dir, new_dir)
}

fn carry_file(conn: &Connection, id: i64, old_path: &str, new_path: &str) -> rusqlite::Result<()> {
    conn.execute("UPDATE version_choice SET path = ?2 WHERE path = ?1", params![old_path, new_path])?;
    conn.execute(
        "UPDATE playlist_items SET path = ?3, file_id = ?1 WHERE file_id = ?1 OR path = ?2",
        params![id, old_path, new_path],
    )?;
    Ok(())
}

fn carry_dir(conn: &Connection, old_dir: &str, new_dir: &str) -> rusqlite::Result<()> {
    if old_dir == new_dir {
        return Ok(());
    }
    for table in ["video_prefs", "video_dismissed"] {
        conn.execute(
            &format!(
                "UPDATE OR IGNORE {table} /* every profile: the folder moved for all */ SET dir = ?2 WHERE dir = ?1
                   AND NOT EXISTS (SELECT 1 FROM media_files
                                    WHERE parent_dir = ?1 AND missing = 0)"
            ),
            params![old_dir, new_dir],
        )?;
    }
    Ok(())
}

/// For a whole root, checking every old directory against every live file
/// and every profile's settings is quadratic. Read the live parents once,
/// then use the (profile_id, dir) keys for only the rows that need moving.
fn carry_dirs(conn: &Connection, mut dirs: HashMap<String, String>) -> rusqlite::Result<()> {
    if dirs.len() <= 1 {
        if let Some((old, new)) = dirs.into_iter().next() {
            carry_dir(conn, &old, &new)?;
        }
        return Ok(());
    }
    // A library without per-folder choices needs no pass over unrelated roots.
    let any_choices: bool = conn.query_row(
        "SELECT EXISTS (SELECT profile_id FROM video_prefs)
             OR EXISTS (SELECT profile_id FROM video_dismissed)",
        [],
        |row| row.get(0),
    )?;
    if !any_choices {
        return Ok(());
    }
    {
        let mut stmt = conn.prepare("SELECT parent_dir FROM media_files WHERE missing = 0")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            dirs.remove(&row.get::<_, String>(0)?);
        }
    }
    for table in ["video_prefs", "video_dismissed"] {
        let mut stmt = conn.prepare(&format!("SELECT profile_id, dir FROM {table}"))?;
        // Finish reading before changing any keys in this table.
        let mut moves = Vec::new();
        {
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let dir: String = row.get(1)?;
                if let Some((old, new)) = dirs.get_key_value(&dir) {
                    moves.push((row.get::<_, i64>(0)?, old, new));
                }
            }
        }
        let mut update = conn.prepare(&format!(
            "UPDATE OR IGNORE {table} SET dir = ?3 WHERE profile_id = ?1 AND dir = ?2"
        ))?;
        for (profile, old, new) in moves {
            update.execute(params![profile, old, new])?;
        }
    }
    Ok(())
}

// ---- "It moved": a library folder under another letter or mount (finding 5) ----
//
// A drive that comes back under another letter, or a disk mounted under a new
// name, left the old folder unreachable — never marked missing, so its rows
// stayed live and the page could offer the dead copy — and adding the new
// place made every file a second, empty row. Now the folder itself is told
// where it went, and every row under it takes the new path: the same rows,
// nothing lost, no dead copies.

/// Where `path`, under the library folder `old_root`, is under `new_root`. By
/// the path below the folder, so a share (`/`) and a Windows folder (`\`) can
/// stand for each other. `None` for a path not under `old_root`.
pub(crate) fn relocated(old_root: &str, new_root: &str, path: &str) -> Option<String> {
    let rest = path.strip_prefix(old_root)?;
    // A drive typed bare (`D:`) was stored so, and its files as `D:Film.mkv`.
    let bare_drive = old_root.len() == 2 && !old_root.starts_with('/') && old_root.ends_with(':');
    let boundary = bare_drive
        || old_root.ends_with(['/', '\\'])
        || rest.is_empty()
        || rest.starts_with('/')
        || (!old_root.starts_with('/') && rest.starts_with('\\'));
    if !boundary {
        return None;
    }
    // A Linux name may hold a backslash; only a Windows path splits on one.
    let parts: Vec<&str> = if old_root.starts_with('/') || crate::netshare::is_share_path(old_root) {
        rest.split('/').filter(|p| !p.is_empty()).collect()
    } else {
        rest.split(['/', '\\']).filter(|p| !p.is_empty()).collect()
    };
    Some(beneath(new_root, &parts))
}

/// The path `names` lead to from `root`, written as a scan of `root` writes it.
pub(crate) fn beneath<S: AsRef<str>>(root: &str, names: &[S]) -> String {
    if names.is_empty() {
        return root.to_string();
    }
    let names = names.iter().map(AsRef::as_ref);
    if crate::netshare::is_share_path(root) {
        return format!("{}/{}", root.trim_end_matches('/'), names.collect::<Vec<_>>().join("/"));
    }
    let mut joined = std::path::PathBuf::from(root);
    joined.extend(names);
    joined.to_string_lossy().into_owned()
}

/// Every file of a library folder, where it would be under `new_root`: what
/// "58 of 60 files found there" counts.
pub fn moved_paths(conn: &Connection, root_id: i64, new_root: &str) -> rusqlite::Result<Vec<String>> {
    let old_root: String =
        conn.query_row("SELECT path FROM library_roots WHERE id = ?1", [root_id], |r| r.get(0))?;
    let mut stmt = conn.prepare("SELECT path FROM media_files WHERE root_id = ?1")?;
    let paths = stmt.query_map([root_id], |r| r.get::<_, String>(0))?;
    let mut out = Vec::new();
    for path in paths {
        if let Some(p) = relocated(&old_root, new_root, &path?) {
            out.push(p);
        }
    }
    Ok(out)
}

/// What moving a library folder did.
#[derive(Debug, serde::Serialize, PartialEq)]
pub struct Moved {
    /// Rows that took the new path.
    pub files: usize,
    /// Duplicate rows at the new place whose progress went to the original.
    pub replaced: usize,
}

/// The library folder `root_id` is now at `new_root`. One transaction, as
/// `merge_roots`. A library folder already added at `new_root` (the person
/// added the new place before finding this) is taken in: where both have a
/// row for a file the older one stays. A place inside or around another
/// library folder is refused, as adding it would be.
pub fn move_root(conn: &mut Connection, root_id: i64, new_root: &str) -> Result<Moved, String> {
    use crate::util::to_string_err;
    let (old_root, kind): (String, String) = conn
        .query_row("SELECT path, kind FROM library_roots WHERE id = ?1", [root_id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .map_err(to_string_err)?;
    let others: Vec<(i64, String, String)> = {
        let mut stmt =
            conn.prepare("SELECT id, path, kind FROM library_roots WHERE id <> ?1").map_err(to_string_err)?;
        let rows = stmt.query_map([root_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(to_string_err)?;
        rows.collect::<rusqlite::Result<_>>().map_err(to_string_err)?
    };
    let wanted = crate::library::comparable_here(new_root);
    let source = crate::library::comparable_here(&old_root);
    if wanted != source
        && (crate::library::is_within(&wanted, &source) || crate::library::is_within(&source, &wanted))
    {
        return Err(format!("That folder overlaps the folder you are moving:\n{old_root}"));
    }
    let mut absorb: Option<(i64, String)> = None;
    for (id, path, other_kind) in others {
        let known = crate::library::comparable_here(&path);
        if known == wanted {
            if other_kind != kind {
                return Err(format!("That folder is already a library folder of another kind:\n{path}"));
            }
            absorb = Some((id, path));
        } else if crate::library::is_within(&wanted, &known) || crate::library::is_within(&known, &wanted) {
            return Err(format!(
                "That folder overlaps a library folder you have already added:\n{path}"
            ));
        }
    }
    // Spelled as the folder already added is, so its rows' paths compare.
    let target = absorb.as_ref().map_or(new_root.to_string(), |(_, p)| p.clone());

    let tx = conn.transaction().map_err(to_string_err)?;
    if let Some((other, _)) = &absorb {
        crate::profiles::merge_roots(&tx, &[root_id, *other], root_id)?;
    }
    let mut moved = Moved { files: 0, replaced: 0 };
    {
        let rows: Vec<(i64, String, String)> = {
            let mut stmt = tx
                .prepare("SELECT id, path, parent_dir FROM media_files WHERE root_id = ?1 ORDER BY id")
                .map_err(to_string_err)?;
            let rows = stmt.query_map([root_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(to_string_err)?;
            rows.collect::<rusqlite::Result<_>>().map_err(to_string_err)?
        };
        let mut dirs = HashMap::new();
        for (id, path, dir) in rows {
            let new_path = relocated(&old_root, &target, &path)
                .ok_or_else(|| format!("Cannot move a file outside its library folder:\n{path}"))?;
            let new_dir = relocated(&old_root, &target, &dir).unwrap_or_else(|| target.clone());
            if let Some((other, _)) = &absorb {
                moved.replaced += absorb_destination(&tx, id, *other, &new_path).map_err(to_string_err)?;
            }
            let changed = tx
                .execute(
                    "UPDATE media_files SET path = ?2, parent_dir = ?3 WHERE id = ?1",
                    params![id, new_path, new_dir],
                )
                .map_err(to_string_err)?;
            if changed != 1 {
                return Err(format!("The library file changed during the move:\n{path}"));
            }
            carry_file(&tx, id, &path, &new_path).map_err(to_string_err)?;
            if dir != new_dir {
                dirs.entry(dir).or_insert(new_dir);
            }
            moved.files += 1;
        }
        carry_dirs(&tx, dirs).map_err(to_string_err)?;
        if let Some((other, _)) = &absorb {
            tx.execute("UPDATE media_files SET root_id = ?1 WHERE root_id = ?2", params![root_id, other])
                .map_err(to_string_err)?;
            tx.execute("DELETE FROM library_roots WHERE id = ?1", [other]).map_err(to_string_err)?;
        }
        tx.execute("UPDATE library_roots SET path = ?2 WHERE id = ?1", params![root_id, target])
            .map_err(to_string_err)?;
    }
    tx.commit().map_err(to_string_err)?;
    crate::log!("library: folder moved, {} files, {} copies replaced", moved.files, moved.replaced);
    Ok(moved)
}

/// A library folder taken into the one around it (`library::merge_roots`).
pub(crate) struct TakenIn {
    pub id: i64,
    /// As it is stored, which its files' paths begin with.
    pub path: String,
    /// The same folder as a scan of the new one writes it.
    pub target: String,
}

/// Give the files of `folders` to the library folder `into`, under the paths
/// its scan will look for. A folder stored as `D:\/Films` or `//mnt/films` has
/// files whose paths no later scan writes again: left so, each became a new
/// file beside its old row, and only a whole scan with no two files alike
/// brought the history over (review 0.27.1, R271-03).
///
/// Most folders are written the way the new one writes them, and then not a
/// path changes. Two rows for one file (the folder was in the library in both
/// writings) become one, with what both had: the row a person decided about
/// stays, else the older. A path held by a file of any other folder stops the
/// merge. In the caller's transaction.
pub(crate) fn take_in(tx: &Transaction<'_>, folders: &[TakenIn], into: i64) -> Result<(), String> {
    use crate::util::to_string_err;
    let mut dirs = HashMap::new();
    let mut gone: HashSet<i64> = HashSet::new();
    let mut rewritten = 0;
    for folder in folders {
        let rows: Vec<(i64, String, String)> = {
            let mut stmt = tx
                .prepare("SELECT id, path, parent_dir FROM media_files WHERE root_id = ?1 ORDER BY id")
                .map_err(to_string_err)?;
            let rows = stmt.query_map([folder.id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(to_string_err)?;
            rows.collect::<rusqlite::Result<_>>().map_err(to_string_err)?
        };
        for (id, path, dir) in rows {
            if gone.contains(&id) {
                continue;
            }
            // Not written under its folder: nothing to go by, so it is left.
            let Some(new_path) = relocated(&folder.path, &folder.target, &path) else { continue };
            let new_dir = relocated(&folder.path, &folder.target, &dir).unwrap_or_else(|| folder.target.clone());
            if new_path == path && new_dir == dir {
                continue;
            }
            let taken: Option<(i64, i64)> = tx
                .prepare_cached("SELECT id, root_id FROM media_files WHERE path = ?1 AND id <> ?2")
                .and_then(|mut stmt| stmt.query_row(params![new_path, id], |r| Ok((r.get(0)?, r.get(1)?))).optional())
                .map_err(to_string_err)?;
            let mut keep = id;
            if let Some((other, root)) = taken {
                if root != into && !folders.iter().any(|f| f.id == root) {
                    return Err(format!("Another library folder already has this file:\n{new_path}"));
                }
                keep = one_of_two(tx, id, other).map_err(to_string_err)?;
                gone.insert(if keep == id { other } else { id });
            }
            tx.prepare_cached("UPDATE media_files SET path = ?2, parent_dir = ?3 WHERE id = ?1")
                .and_then(|mut stmt| stmt.execute(params![keep, new_path, new_dir]))
                .map_err(to_string_err)?;
            carry_file(tx, keep, &path, &new_path).map_err(to_string_err)?;
            if dir != new_dir {
                dirs.entry(dir).or_insert(new_dir);
            }
            rewritten += 1;
        }
        tx.execute("UPDATE media_files SET root_id = ?1 WHERE root_id = ?2", params![into, folder.id])
            .map_err(to_string_err)?;
    }
    carry_dirs(tx, dirs).map_err(to_string_err)?;
    if rewritten > 0 {
        crate::log!("library: folders merged, {rewritten} paths written anew, {} copies replaced", gone.len());
    }
    Ok(())
}

/// Two rows for one file become one, which is there if either was. Returns
/// the one that stays.
fn one_of_two(tx: &Transaction<'_>, a: i64, b: i64) -> rusqlite::Result<i64> {
    let decided = |id: i64| -> rusqlite::Result<bool> {
        tx.query_row(&format!("SELECT {HAND_DECISION} FROM media_files AS m WHERE m.id = ?1"), [id], |r| r.get(0))
    };
    let (older, newer) = (a.min(b), a.max(b));
    let (keep, other) = if decided(newer)? && !decided(older)? { (newer, older) } else { (older, newer) };
    tx.execute(
        "UPDATE media_files SET missing = 0
          WHERE id = ?1 AND EXISTS (SELECT 1 FROM media_files WHERE id = ?2 AND missing = 0)",
        params![keep, other],
    )?;
    absorb_file(tx, keep, other)?;
    Ok(keep)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "manual relocation benchmark"]
    fn bench_bulk_move() {
        for n in [1000, 2000, 4000, 8000] {
            for prefs in [false, true] {
                let mut conn = rusqlite::Connection::open_in_memory().unwrap();
                crate::db::migrate(&conn).unwrap();
                conn.execute_batch("PRAGMA foreign_keys=ON;
                    INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, '/old', 'videos', 0);").unwrap();
                conn.execute("WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i < ?1)
                    INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                        size_bytes, modified_at, first_seen_at, last_seen_at)
                    SELECT i, 1, '/old/'||i||'/film.mkv', '/old/'||i, 'film.mkv', 'mkv', 1,1,1,1 FROM seq", [n]).unwrap();
                if prefs {
                    conn.execute("INSERT INTO video_prefs(dir, updated_at) SELECT parent_dir, 1 FROM media_files", []).unwrap();
                }
                let start = std::time::Instant::now();
                let moved = move_root(&mut conn, 1, "/new").unwrap();
                println!("bulk: {n} prefs={prefs} {}ms", start.elapsed().as_millis());
                assert_eq!(moved.files, n as usize);
                if prefs {
                    let linked: i64 = conn.query_row("SELECT COUNT(*) FROM media_files f JOIN video_prefs p ON f.parent_dir=p.dir", [], |r| r.get(0)).unwrap();
                    assert_eq!(linked, n);
                }
            }
        }
    }

    #[test]
    fn bulk_moves_keep_each_profiles_choices_and_roll_back_together() {
        let mut lib = Lib::new(
            "bulk-prefs",
            &[("Shows/A/one.mkv", 1), ("Shows/A/two.mkv", 2), ("Shows/B/three.mkv", 3)],
        );
        let a = lib.path("Shows/A");
        let b = lib.path("Shows/B");
        let dest = lib.path("Moved");
        let new_a = lib.path("Moved/A");
        let new_b = lib.path("Moved/B");
        lib.conn.execute("INSERT INTO profiles (id, name) VALUES (2, 'Other')", []).unwrap();
        lib.conn.execute(
            "INSERT INTO video_prefs (profile_id, dir, audio_lang, updated_at)
             VALUES (1, ?1, 'eng', 0), (2, ?1, 'fra', 0), (2, ?2, 'dan', 0)",
            params![a, new_a],
        ).unwrap();
        lib.conn.execute(
            "INSERT INTO video_dismissed (profile_id, dir, dismissed_at) VALUES (2, ?1, 42)", [&b],
        ).unwrap();
        let choices = |conn: &Connection| {
            let mut stmt = conn.prepare(
                "SELECT profile_id, dir, audio_lang FROM video_prefs ORDER BY profile_id, audio_lang"
            ).unwrap();
            stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)))
                .unwrap().collect::<rusqlite::Result<Vec<_>>>().unwrap()
        };
        let before = choices(&lib.conn);
        // Still in use. Even a bulk map must leave these folders alone.
        carry_dirs(&lib.conn, HashMap::from([
            (a.clone(), new_a.clone()), (b.clone(), new_b.clone()),
        ])).unwrap();
        assert_eq!(choices(&lib.conn), before);
        lib.conn.execute_batch(
            "CREATE TEMP TRIGGER stop_move BEFORE UPDATE ON video_dismissed
             BEGIN SELECT RAISE(ABORT, 'test rollback'); END;"
        ).unwrap();
        assert!(move_root(&mut lib.conn, 1, &dest).is_err());
        assert_eq!(choices(&lib.conn), before);
        lib.conn.execute_batch("DROP TRIGGER stop_move").unwrap();

        assert_eq!(move_root(&mut lib.conn, 1, &dest).unwrap().files, 3);
        // Existing destination choices win, as in the single-folder move.
        assert_eq!(choices(&lib.conn), vec![
            (1, new_a.clone(), "eng".into()),
            (2, new_a, "dan".into()),
            (2, a, "fra".into()),
        ]);
        let dismissed: String = lib.conn.query_row(
            "SELECT dir FROM video_dismissed WHERE profile_id = 2 AND dismissed_at = 42", [], |r| r.get(0)
        ).unwrap();
        assert_eq!(dismissed, new_b);
    }

    fn r(id: i64, name: &str, size: i64, modified: i64) -> Row {
        Row {
            id,
            root_id: 1,
            videos: false,
            path: format!("/m/{name}"),
            parent_dir: "/m".into(),
            file_name: name.into(),
            extension: "mkv".into(),
            size,
            modified,
        }
    }

    #[test]
    fn large_batches_do_not_rescan_missing_files_per_size() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::migrate(&conn).unwrap();
        conn.execute_batch(
            "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, '/tv', 'tv', 0);
             WITH RECURSIVE files(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM files WHERE n<26000)
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                 size_bytes, modified_at, first_seen_at, last_seen_at, missing)
             SELECT n, 1, '/tv/Show'||(n/20)||'/E'||n||'.mkv', '/tv/Show'||(n/20), 'E'||n||'.mkv',
                    'mkv', 500000000+n, 1700000000+n, 1, 1, n<=3000 FROM files;"
        ).unwrap();
        // Three batches with one unambiguous rename apiece. Count VM
        // instructions so slow machines get the same budget as fast ones.
        let ticks = Arc::new(AtomicUsize::new(0));
        let seen = ticks.clone();
        conn.progress_handler(1000, Some(move || {
            seen.fetch_add(1, Ordering::Relaxed);
            false
        })).unwrap();
        let mut worst = 0;
        for batch in 0..3 {
            let start = 23001 + batch * 1000;
            let old = batch + 1;
            conn.execute(
                "UPDATE media_files SET size_bytes=500000000+?1, modified_at=1700000000+?1 WHERE id=?2",
                rusqlite::params![old, start],
            ).unwrap();
            let added: Vec<i64> = (start..start + 1000).collect();
            ticks.store(0, Ordering::Relaxed);
            let clock = std::time::Instant::now();
            assert_eq!(follow(&mut conn, &added).unwrap(), vec![old]);
            let work = ticks.load(Ordering::Relaxed);
            eprintln!("batch {batch}: {:?}, {work} thousand-step callbacks", clock.elapsed());
            worst = worst.max(work);
            assert!(follow(&mut conn, &[]).unwrap().is_empty());
            let path: String = conn.query_row("SELECT path FROM media_files WHERE id=?1 AND missing=0",
                [old], |r| r.get(0)).unwrap();
            assert!(path.ends_with(&format!("/E{start}.mkv")));
        }
        assert!(worst < 1000, "too much repeated lookup work: {worst} callbacks");
    }

    #[test]
    fn one_against_one_by_time_then_by_name() {
        // Renamed: same size and time. Copied: same name and size, new time.
        let new = [r(10, "b.mkv", 100, 5), r(11, "c.mkv", 200, 9)];
        let gone = [r(1, "a.mkv", 100, 5), r(2, "c.mkv", 200, 7)];
        assert_eq!(pairs(&new, &gone), vec![(0, 0), (1, 1)]);
    }

    #[test]
    fn two_candidates_either_way_is_nothing() {
        let new = [r(10, "x.mkv", 100, 5), r(11, "y.mkv", 100, 5)];
        let gone = [r(1, "a.mkv", 100, 5)];
        assert!(pairs(&new, &gone).is_empty());
        let new = [r(10, "x.mkv", 100, 5)];
        let gone = [r(1, "a.mkv", 100, 5), r(2, "b.mkv", 100, 5)];
        assert!(pairs(&new, &gone).is_empty());
    }

    #[test]
    fn a_new_size_or_a_videos_folder_is_never_the_same_file() {
        assert!(pairs(&[r(10, "a.mkv", 101, 5)], &[r(1, "a.mkv", 100, 5)]).is_empty());
        let mut video = r(10, "a.mkv", 100, 5);
        video.videos = true;
        assert!(pairs(&[video], &[r(1, "a.mkv", 100, 5)]).is_empty());
    }

    /// Ambiguous by time, told apart by name.
    #[test]
    fn a_tie_by_time_can_be_settled_by_name() {
        let new = [r(10, "a.mkv", 100, 5), r(11, "b.mkv", 100, 5)];
        let gone = [r(1, "b.mkv", 100, 5), r(2, "a.mkv", 100, 5)];
        assert_eq!(pairs(&new, &gone), vec![(0, 1), (1, 0)]);
    }

    // ---- with a real scan over real folders ----

    use crate::scanner::scan_all;
    use std::path::{Path, PathBuf};

    pub(crate) struct Lib {
        pub conn: Connection,
        pub dir: PathBuf,
    }

    impl Lib {
        /// Two library folders, `Shows` (tv) and `Other` (movies), and the
        /// files given, each as many bytes long as its number, so no two are
        /// the same file.
        pub fn new(name: &str, files: &[(&str, usize)]) -> Lib {
            let dir = std::env::temp_dir().join(format!("kinema-follow-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            for root in ["Shows", "Other"] {
                std::fs::create_dir_all(dir.join(root)).unwrap();
            }
            for (file, size) in files {
                let path = dir.join(file);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(path, vec![b'x'; *size]).unwrap();
            }
            let mut conn = crate::db::open(&dir.join("library.db")).unwrap();
            conn.execute(
                "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, ?1, 'tv', 0), (2, ?2, 'movies', 0)",
                params![dir.join("Shows").to_string_lossy(), dir.join("Other").to_string_lossy()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO titles (id, kind, provider, provider_id, title, fetched_at)
                     VALUES (7, 'series', 'tmdb', '46296', 'A Show', 0)",
                [],
            )
            .unwrap();
            scan_all(&mut conn).unwrap();
            Lib { conn, dir }
        }
        /// As the scan writes it: this system's separators.
        pub fn path(&self, file: &str) -> String {
            let mut path = self.dir.clone();
            path.extend(file.split('/'));
            path.to_string_lossy().into_owned()
        }
        pub fn id(&self, file: &str) -> i64 {
            self.conn
                .query_row("SELECT id FROM media_files WHERE path = ?1", [self.path(file)], |r| r.get(0))
                .unwrap()
        }
        pub fn rename(&self, from: &str, to: &str) {
            let to = self.dir.join(to);
            std::fs::create_dir_all(to.parent().unwrap()).unwrap();
            std::fs::rename(self.dir.join(from), to).unwrap();
        }
        pub fn rows(&self) -> i64 {
            self.conn.query_row("SELECT COUNT(*) FROM media_files", [], |r| r.get(0)).unwrap()
        }
        /// Every video's name, time and size, to show nothing was touched.
        pub fn on_disk(&self) -> Vec<(String, std::time::SystemTime, u64)> {
            let mut all: Vec<_> = walkdir::WalkDir::new(&self.dir)
                .into_iter()
                .flatten()
                .filter(|e| e.file_type().is_file())
                .filter(|e| e.path().extension().is_some_and(|x| x == "mkv"))
                .map(|e| {
                    let m = e.metadata().unwrap();
                    (e.path().to_string_lossy().into_owned(), m.modified().unwrap(), m.len())
                })
                .collect();
            all.sort();
            all
        }
    }

    impl Drop for Lib {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    type State = (String, Option<i64>, Option<String>, Option<i64>, bool);

    fn state(lib: &Lib, id: i64) -> State {
        lib.conn
            .query_row(
                "SELECT match_status, title_id, match_reason, parsed_season, missing FROM media_files WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .unwrap()
    }

    fn resume(lib: &Lib, id: i64) -> f64 {
        lib.conn
            .query_row("SELECT position_secs FROM playback_state WHERE file_id = ?1", [id], |r| r.get(0))
            .unwrap()
    }

    fn played(lib: &Lib, id: i64, at: f64) {
        lib.conn
            .execute(
                "INSERT INTO playback_state (file_id, position_secs, duration_secs, completed, updated_at)
                 VALUES (?1, ?2, 3000.0, 0, 0)",
                params![id, at],
            )
            .unwrap();
    }

    /// The reporter's case (GitHub #14): files linked and placed on Specials by
    /// hand, then the folder renamed. The same rows, with the link, the
    /// numbers, the placement's undo, the resume point and a chosen version.
    #[test]
    fn a_renamed_folder_keeps_what_was_decided_by_hand() {
        let names = ["Arena.S01E01.mkv", "Arena.S01E02.mkv", "Arena.S01E03.mkv"];
        let files: Vec<(String, usize)> =
            names.iter().enumerate().map(|(i, n)| (format!("Shows/Arena/{n}"), 10 + i)).collect();
        let files: Vec<(&str, usize)> = files.iter().map(|(f, s)| (f.as_str(), *s)).collect();
        let mut lib = Lib::new("hand", &files);
        let ids: Vec<i64> = files.iter().map(|(f, _)| lib.id(f)).collect();
        crate::lifecycle::matched(&mut lib.conn, &ids, 7, Some(1.0), Some("manual: “A Show” via tmdb")).unwrap();
        for (i, id) in ids.iter().enumerate() {
            lib.conn
                .execute(
                    "UPDATE media_files SET parsed_season = 1, parsed_episode = ?2 WHERE id = ?1",
                    params![id, i as i64 + 1],
                )
                .unwrap();
        }
        let places: Vec<crate::lifecycle::Placement> = ids
            .iter()
            .enumerate()
            .map(|(i, &file_id)| crate::lifecycle::Placement {
                file_id,
                season: Some(0),
                episode: Some(i as i64 + 1),
                episode_last: None,
            })
            .collect();
        crate::lifecycle::placed(&mut lib.conn, &places, Some("manual: placed")).unwrap();
        played(&lib, ids[0], 600.0);
        lib.conn
            .execute(
                "INSERT INTO version_choice (kind, provider, provider_id, path, key, updated_at)
                 VALUES ('series', 'tmdb', '46296', ?1, 'k', 1)",
                [lib.path(files[0].0)],
            )
            .unwrap();

        lib.rename("Shows/Arena", "Shows/Gods of the Arena");
        let before = lib.on_disk();
        let report = scan_all(&mut lib.conn).unwrap();
        assert_eq!(lib.on_disk(), before, "the scan touched nothing on disk");

        assert_eq!((report.files_followed, report.files_added, report.files_missing), (3, 0, 0));
        assert!(report.errors.is_empty(), "nothing said gone: {:?}", report.errors);
        assert_eq!(lib.rows(), 3);
        for (i, name) in names.iter().enumerate() {
            let now = format!("Shows/Gods of the Arena/{name}");
            assert_eq!(lib.id(&now), ids[i], "{name} kept its row");
            let (status, title, reason, season, missing) = state(&lib, ids[i]);
            assert_eq!((status.as_str(), title, season, missing), ("matched", Some(7), Some(0), false));
            assert!(reason.unwrap().starts_with("manual:"));
        }
        let (episode, undo): (i64, String) = lib
            .conn
            .query_row("SELECT parsed_episode, placed_from FROM media_files WHERE id = ?1", [ids[2]], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(episode, 3);
        assert!(undo.contains("\"season\":1"), "the undo still goes back to the name: {undo}");
        assert_eq!(resume(&lib, ids[0]), 600.0);
        let version: String = lib.conn.query_row("SELECT path FROM version_choice", [], |r| r.get(0)).unwrap();
        assert_eq!(version, lib.path("Shows/Gods of the Arena/Arena.S01E01.mkv"));

        // And the next scan finds nothing new.
        let again = scan_all(&mut lib.conn).unwrap();
        assert_eq!((again.files_followed, again.files_added, again.files_missing), (0, 0, 0));
    }

    /// Ignored, held (unlinked by hand) and kept under its own name: each
    /// stays. One is only a change of capitals, as Windows lets one do.
    #[test]
    fn ignored_held_and_own_title_survive_a_rename() {
        let mut lib =
            Lib::new("kinds", &[("Other/Extra Bit.mkv", 11), ("Other/Wrong.mkv", 12), ("Other/Home Film.mkv", 13)]);
        let (ignored, held, own) =
            (lib.id("Other/Extra Bit.mkv"), lib.id("Other/Wrong.mkv"), lib.id("Other/Home Film.mkv"));
        crate::lifecycle::ignored(&mut lib.conn, &[ignored]).unwrap();
        crate::lifecycle::unlinked(&mut lib.conn, &[held], "unlinked by hand").unwrap();
        lib.conn
            .execute(
                "INSERT INTO titles (id, kind, provider, provider_id, title, fetched_at)
                     VALUES (8, 'movie', 'local', 'l1', 'Home Film', 0)",
                [],
            )
            .unwrap();
        crate::lifecycle::matched(&mut lib.conn, &[own], 8, None, Some("kept under its own name")).unwrap();

        // Through a name of its own first: a change of capitals alone is the
        // same file on Windows and macOS.
        lib.rename("Other/Extra Bit.mkv", "Other/extra-x.mkv");
        lib.rename("Other/extra-x.mkv", "Other/EXTRA BIT.mkv");
        lib.rename("Other/Wrong.mkv", "Other/Wrong (1999).mkv");
        lib.rename("Other/Home Film.mkv", "Other/Sub/Home Film 2001.mkv");
        let report = scan_all(&mut lib.conn).unwrap();
        assert_eq!(report.files_followed, 3);
        assert_eq!(lib.id("Other/EXTRA BIT.mkv"), ignored);
        assert_eq!(state(&lib, ignored).0, "ignored");
        assert_eq!(state(&lib, held).0, "unmatched");
        let hold: bool =
            lib.conn.query_row("SELECT match_hold FROM media_files WHERE id = ?1", [held], |r| r.get(0)).unwrap();
        assert!(hold);
        assert_eq!(state(&lib, own).1, Some(8));
        assert_eq!(lib.id("Other/Sub/Home Film 2001.mkv"), own);
    }

    /// A file the machine matched is read again from its new name, so renaming
    /// it to fix a wrong match works; its resume point stays (by row).
    #[test]
    fn a_machine_match_is_read_again_and_keeps_its_resume_point() {
        let mut lib = Lib::new("machine", &[("Other/Wrong Name.mkv", 21)]);
        let id = lib.id("Other/Wrong Name.mkv");
        crate::lifecycle::matched(&mut lib.conn, &[id], 7, Some(0.9), Some("score 0.90")).unwrap();
        played(&lib, id, 42.0);
        lib.rename("Other/Wrong Name.mkv", "Other/Right Name (2001).mkv");
        let report = scan_all(&mut lib.conn).unwrap();
        assert_eq!(report.files_followed, 1);
        let (status, title, reason, _, _) = state(&lib, id);
        assert_eq!((status.as_str(), title, reason), ("unparsed", None, None));
        assert_eq!(resume(&lib, id), 42.0);
    }

    #[test]
    fn following_a_move_keeps_progress_saved_before_the_scan_finished() {
        let mut lib = Lib::new("in-flight", &[("Shows/Episode.mkv", 31), ("Other/Episode.mkv", 31)]);
        let old = lib.id("Shows/Episode.mkv");
        let new = lib.id("Other/Episode.mkv");
        lib.conn
            .execute("UPDATE media_files SET missing = 1 WHERE id = ?1", [old])
            .unwrap();
        played(&lib, new, 456.0);
        assert_eq!(follow(&mut lib.conn, &[new]).unwrap(), vec![old]);
        assert_eq!(lib.id("Other/Episode.mkv"), old);
        assert_eq!(resume(&lib, old), 456.0);
    }

    /// What the duplicate row holds besides progress, as R26-03 found it lost.
    fn give_per_file_rows(lib: &Lib, id: i64, subtitle: &str, at: i64) {
        lib.conn.execute_batch(&format!(
            "INSERT INTO subtitle_files (media_file_id, language, forced, os_file_id, path, fetched_at)
                 VALUES ({id}, 'dan', 0, 99, '{subtitle}', {at});
             INSERT INTO skip_markers (file_id, intro_start, intro_end, intro_source, local_key, checked_at)
                 VALUES ({id}, 61.0, 95.0, 'introdb', 'k{id}', {at});
             INSERT INTO remote_skip_answers (file_id, source, intro_start, intro_end, fetched_at)
                 VALUES ({id}, 'introdb', 61.0, 95.0, {at});
             INSERT INTO analysed_segments (file_id, intro_start, intro_end, file_size, file_mtime, analysed_at)
                 VALUES ({id}, 60.0, 94.0, 31, 0, {at});
             INSERT INTO media_probe (file_id, size_bytes, modified_at, probe_version, probed_at, details)
                 VALUES ({id}, 31, 0, 1, {at}, '{{\"from\":{id}}}');
             INSERT OR IGNORE INTO worth_a_look (file_id, why) VALUES ({id}, 'w{id}');"
        )).unwrap();
    }

    fn per_file_rows(lib: &Lib, id: i64) -> Vec<String> {
        let one = |sql: &str| -> Vec<String> {
            let mut stmt = lib.conn.prepare(sql).unwrap();
            stmt.query_map([id], |r| r.get::<_, String>(0)).unwrap().map(Result::unwrap).collect()
        };
        [
            "SELECT 'subtitle '||path FROM subtitle_files WHERE media_file_id = ?1 ORDER BY path",
            "SELECT 'marker '||local_key FROM skip_markers WHERE file_id = ?1",
            "SELECT 'answer '||fetched_at FROM remote_skip_answers WHERE file_id = ?1",
            "SELECT 'analysed '||analysed_at FROM analysed_segments WHERE file_id = ?1",
            "SELECT 'probe '||details FROM media_probe WHERE file_id = ?1",
            "SELECT 'look '||why FROM worth_a_look WHERE file_id = ?1",
            "SELECT 'playlist '||position FROM playlist_items WHERE file_id = ?1",
        ]
        .iter()
        .flat_map(|sql| one(sql))
        .collect()
    }

    /// R26-03: the new place was scanned first; someone downloaded a subtitle
    /// for the new row and its markers were fetched. Following the move keeps
    /// the old row and must carry all of that over, newest per table.
    #[test]
    fn following_a_move_carries_the_duplicates_subtitles_markers_and_probe() {
        let mut lib = Lib::new("per-file", &[("Shows/Episode.mkv", 31), ("Other/Episode.mkv", 31)]);
        let old = lib.id("Shows/Episode.mkv");
        let new = lib.id("Other/Episode.mkv");
        lib.conn.execute("UPDATE media_files SET missing = 1 WHERE id = ?1", [old]).unwrap();
        give_per_file_rows(&lib, old, "old.srt", 5);
        give_per_file_rows(&lib, new, "new.srt", 9);
        lib.conn.execute_batch(&format!(
            "INSERT INTO playlists (id, name, created_at, updated_at) VALUES (1, 'P', 0, 0);
             INSERT INTO playlist_items (playlist_id, position, file_id, path) VALUES (1, 3, {new}, 'x');
             INSERT INTO profiles (id, name) VALUES (2, 'Other');
             INSERT INTO playback_state (profile_id, file_id, position_secs, completed, updated_at)
                 VALUES (1, {old}, 10, 0, 5), (2, {new}, 20, 0, 9);"
        )).unwrap();

        assert_eq!(follow(&mut lib.conn, &[new]).unwrap(), vec![old]);
        assert_eq!(per_file_rows(&lib, old), vec![
            "subtitle new.srt".to_string(),
            "subtitle old.srt".into(),
            format!("marker k{new}"),
            "answer 9".into(),
            "analysed 9".into(),
            format!("probe {{\"from\":{new}}}"),
            format!("look w{old}"),
            "playlist 3".into(),
        ]);
        // Each person's progress stays theirs.
        let progress: Vec<(i64, f64)> = {
            let mut stmt = lib.conn.prepare(
                "SELECT profile_id, position_secs FROM playback_state WHERE file_id = ?1 ORDER BY profile_id",
            ).unwrap();
            stmt.query_map([old], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().map(Result::unwrap).collect()
        };
        assert_eq!(progress, vec![(1, 10.0), (2, 20.0)]);
    }

    /// INVARIANTS 1.7: a table tied to a file by id that `absorb_file` does not
    /// know about would be cascaded away without anyone deciding so.
    #[test]
    fn every_table_tied_to_a_file_has_a_rule_when_two_rows_become_one() {
        let lib = Lib::new("fk-list", &[]);
        let mut stmt = lib.conn.prepare(
            "SELECT DISTINCT m.name FROM sqlite_master AS m, pragma_foreign_key_list(m.name) AS f
              WHERE m.type = 'table' AND f.\"table\" = 'media_files' ORDER BY m.name",
        ).unwrap();
        let found: Vec<String> = stmt.query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect();
        assert_eq!(found, PER_FILE_TABLES);
    }

    /// A copy to another library folder gets a new time: the same name and
    /// size are enough, one against one. Two such files are not.
    #[test]
    fn a_copy_to_another_folder_by_name_and_size_but_never_a_guess() {
        // C stays, so Shows is not a folder left empty (which hides nothing).
        let mut lib = Lib::new("copy", &[("Shows/A.S01E01.mkv", 31), ("Shows/B.mkv", 32), ("Shows/C.mkv", 33)]);
        let a = lib.id("Shows/A.S01E01.mkv");
        let b = lib.id("Shows/B.mkv");
        crate::lifecycle::ignored(&mut lib.conn, &[a, b]).unwrap();

        // A: moved to the other library folder, with a new time.
        lib.rename("Shows/A.S01E01.mkv", "Other/A.S01E01.mkv");
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(3600);
        std::fs::File::options()
            .write(true)
            .open(lib.dir.join("Other/A.S01E01.mkv"))
            .unwrap()
            .set_modified(later)
            .unwrap();
        // B: two files of its size and name appear. Which is it? Neither is assumed.
        lib.rename("Shows/B.mkv", "Other/B.mkv");
        std::fs::create_dir_all(lib.dir.join("Other/Again")).unwrap();
        std::fs::copy(lib.dir.join("Other/B.mkv"), lib.dir.join("Other/Again/B.mkv")).unwrap();
        // The copy's time as well (a Linux copy gets a new one, and the moved
        // file would rightly be told apart by it): two files nothing separates.
        let time = std::fs::metadata(lib.dir.join("Other/B.mkv")).unwrap().modified().unwrap();
        std::fs::File::options()
            .write(true)
            .open(lib.dir.join("Other/Again/B.mkv"))
            .unwrap()
            .set_modified(time)
            .unwrap();

        let report = scan_all(&mut lib.conn).unwrap();
        assert_eq!(report.files_followed, 1);
        assert_eq!(lib.id("Other/A.S01E01.mkv"), a);
        let root: i64 =
            lib.conn.query_row("SELECT root_id FROM media_files WHERE id = ?1", [a], |r| r.get(0)).unwrap();
        assert_eq!(root, 2, "the row moved to the folder the file is in now");
        assert_ne!(lib.id("Other/B.mkv"), b);
        assert_ne!(lib.id("Other/Again/B.mkv"), b);
        assert!(state(&lib, b).4, "B's old row stays missing, with its decision");
        assert_eq!(report.files_added, 2);
    }

    /// A library whose folder first start stored with a separator too many
    /// (`D:\/Films`; `//mnt/films` on Linux; GitHub #88): scanned again, moved
    /// to where it already is, or taken into the folder around it, every file
    /// stays the one row it was, with its resume point.
    #[test]
    fn a_folder_stored_with_a_separator_too_many_keeps_its_files() {
        for moved in [false, true] {
            let mut lib = Lib::new(&format!("two-seps-{moved}"), &[("Shows/A/one.mkv", 41), ("Shows/two.mkv", 42)]);
            let plain = lib.path("Shows");
            let odd = if cfg!(windows) {
                format!(r"{}\/Shows", lib.dir.to_string_lossy())
            } else {
                format!("/{plain}")
            };
            lib.conn.execute("DELETE FROM media_files", []).unwrap();
            lib.conn.execute("UPDATE library_roots SET path = ?1 WHERE id = 1", [&odd]).unwrap();
            assert_eq!(scan_all(&mut lib.conn).unwrap().files_added, 2);
            let files = |lib: &Lib| -> Vec<(i64, String)> {
                let mut stmt = lib.conn.prepare("SELECT id, path FROM media_files WHERE missing = 0 ORDER BY id").unwrap();
                let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
                rows.collect::<rusqlite::Result<_>>().unwrap()
            };
            let before = files(&lib);
            assert!(before.iter().all(|(_, p)| p.starts_with(&odd)), "{before:?}");
            for (id, _) in &before {
                lib.conn
                    .execute("INSERT INTO playback_state (file_id, position_secs, completed, updated_at) VALUES (?1, 77, 0, 1)", [id])
                    .unwrap();
            }

            let again = scan_all(&mut lib.conn).unwrap();
            assert_eq!((again.files_added, lib.rows()), (0, 2));
            assert_eq!(files(&lib), before);

            if moved {
                let done = move_root(&mut lib.conn, 1, &plain).unwrap();
                assert_eq!((done.files, done.replaced), (2, 0));
            } else {
                // The folder around it, added in its place (library.rs `merge_roots`).
                lib.conn.execute("DELETE FROM library_roots WHERE id = 2", []).unwrap();
                lib.conn
                    .execute("UPDATE library_roots SET path = ?1 WHERE id = 1", [lib.dir.to_string_lossy()])
                    .unwrap();
            }
            scan_all(&mut lib.conn).unwrap();
            assert_eq!(lib.id("Shows/A/one.mkv"), before.iter().find(|(_, p)| p.ends_with("one.mkv")).unwrap().0);
            assert_eq!(lib.id("Shows/two.mkv"), before.iter().find(|(_, p)| p.ends_with("two.mkv")).unwrap().0);
            assert_eq!(lib.rows(), 2);
            let kept: i64 = lib
                .conn
                .query_row("SELECT COUNT(*) FROM playback_state WHERE position_secs = 77", [], |r| r.get(0))
                .unwrap();
            assert_eq!(kept, 2);
        }
    }

    /// `Shows` in the library as an older first start stored it, with its files
    /// scanned so, each with a resume point (its id); `Other` is not there.
    /// Returns the writing it is stored in.
    fn stored_oddly(lib: &mut Lib) -> String {
        let plain = lib.path("Shows");
        let odd = if cfg!(windows) { format!(r"{}\/Shows", lib.dir.to_string_lossy()) } else { format!("/{plain}") };
        lib.conn.execute_batch("DELETE FROM media_files; DELETE FROM library_roots WHERE id = 2;").unwrap();
        lib.conn.execute("UPDATE library_roots SET path = ?1 WHERE id = 1", [&odd]).unwrap();
        scan_all(&mut lib.conn).unwrap();
        lib.conn
            .execute(
                "INSERT INTO playback_state (file_id, position_secs, completed, updated_at)
                 SELECT id, id, 0, 1 FROM media_files",
                [],
            )
            .unwrap();
        odd
    }

    /// id, path, folder, resume point of every file that is there.
    fn live(lib: &Lib) -> Vec<(i64, String, String, Option<f64>)> {
        let mut stmt = lib
            .conn
            .prepare(
                "SELECT m.id, m.path, m.parent_dir, p.position_secs FROM media_files m
                   LEFT JOIN playback_state p ON p.file_id = m.id WHERE m.missing = 0 ORDER BY m.id",
            )
            .unwrap();
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).unwrap();
        rows.collect::<rusqlite::Result<_>>().unwrap()
    }

    fn merge(lib: &mut Lib) -> Result<i64, String> {
        let around = lib.dir.to_string_lossy().into_owned();
        crate::library::merge_roots(&mut lib.conn, &around, "tv", None)
    }

    /// Review 0.27.1, R271-03: Skrin closed in the middle of the first scan
    /// after the merge, which writes its files a batch at a time.
    #[test]
    fn a_merge_keeps_every_place_when_the_scan_after_it_is_stopped() {
        let mut lib = Lib::new("merge-stopped", &[("Shows/A/one.mkv", 41), ("Shows/B/two.mkv", 42), ("Shows/three.mkv", 43)]);
        stored_oddly(&mut lib);
        let ids: Vec<i64> = live(&lib).iter().map(|f| f.0).collect();
        let root = merge(&mut lib).unwrap();
        for f in ["Shows/A/one.mkv", "Shows/B/two.mkv", "Shows/three.mkv"] {
            assert!(ids.contains(&lib.id(f)), "{f} has the path the scan writes");
        }

        let around = lib.dir.to_string_lossy().into_owned();
        crate::scanner::scan_stopped_after(&mut lib.conn, root, &around, 1).unwrap();
        let report = scan_all(&mut lib.conn).unwrap();

        assert_eq!((report.files_added, report.files_missing, lib.rows()), (0, 0, 3));
        let kept = live(&lib);
        assert_eq!(kept.iter().map(|f| f.0).collect::<Vec<_>>(), ids);
        assert!(kept.iter().all(|f| f.3 == Some(f.0 as f64)), "{kept:?}");
    }

    /// The same review: two copies with one name and size are never paired by a
    /// scan, so only the merge can keep them apart.
    #[test]
    fn a_merge_keeps_two_copies_of_one_name_and_size_apart() {
        let mut lib = Lib::new("merge-twins", &[("Shows/A/film.mkv", 41), ("Shows/B/film.mkv", 41)]);
        stored_oddly(&mut lib);
        let time = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);
        for f in ["Shows/A/film.mkv", "Shows/B/film.mkv"] {
            std::fs::File::options().write(true).open(lib.dir.join(f)).unwrap().set_modified(time).unwrap();
        }
        scan_all(&mut lib.conn).unwrap();
        let before = live(&lib);
        merge(&mut lib).unwrap();
        scan_all(&mut lib.conn).unwrap();
        let after = live(&lib);
        assert_eq!((after.len(), lib.rows()), (2, 2));
        for (old, new) in before.iter().zip(&after) {
            assert_eq!((old.0, old.3), (new.0, new.3));
            assert_eq!(Path::new(&old.1).parent().unwrap().file_name(), Path::new(&new.1).parent().unwrap().file_name());
        }
    }

    /// The folder was added in both writings (0.27.0 on Linux let it), so each
    /// file has two rows: they become one, with the place from the one and the
    /// decision from the other, whichever is older.
    #[test]
    fn a_merge_makes_one_row_of_two_for_one_file() {
        let mut lib = Lib::new("merge-both", &[("Shows/one.mkv", 41), ("Shows/two.mkv", 42)]);
        let odd = stored_oddly(&mut lib);
        lib.conn
            .execute("INSERT INTO library_roots (id, path, kind, added_at) VALUES (5, ?1, 'tv', 0)", [lib.path("Shows")])
            .unwrap();
        scan_all(&mut lib.conn).unwrap();
        assert_eq!(lib.rows(), 4);
        let odd_id = |lib: &Lib, name: &str| -> i64 {
            let sql = "SELECT id FROM media_files WHERE root_id = 1 AND file_name = ?1";
            lib.conn.query_row(sql, [name], |r| r.get(0)).unwrap()
        };
        let (old_one, new_one) = (odd_id(&lib, "one.mkv"), lib.id("Shows/one.mkv"));
        let (old_two, new_two) = (odd_id(&lib, "two.mkv"), lib.id("Shows/two.mkv"));
        assert!(old_one < new_one && old_two < new_two);
        // One: decided on the newer row. Two: on neither, and the older is hidden.
        crate::lifecycle::matched(&mut lib.conn, &[new_one], 7, Some(1.0), Some("manual: picked")).unwrap();
        lib.conn.execute("UPDATE media_files SET missing = 1 WHERE id = ?1", [old_two]).unwrap();
        lib.conn
            .execute(
                "INSERT INTO version_choice (kind, provider, provider_id, path, key, updated_at) VALUES ('series', 'tmdb', '46296', ?1, '', 0)",
                [std::path::Path::new(&odd).join("one.mkv").to_string_lossy()],
            )
            .unwrap();

        merge(&mut lib).unwrap();

        assert_eq!(live(&lib).iter().map(|f| (f.0, f.3)).collect::<Vec<_>>(), vec![(old_two, Some(old_two as f64)), (new_one, Some(old_one as f64))]);
        assert_eq!(state(&lib, new_one).1, Some(7), "the match made by hand");
        assert_eq!((lib.id("Shows/one.mkv"), lib.id("Shows/two.mkv")), (new_one, old_two));
        let chosen: String = lib.conn.query_row("SELECT path FROM version_choice", [], |r| r.get(0)).unwrap();
        assert_eq!(chosen, lib.path("Shows/one.mkv"));
        let report = scan_all(&mut lib.conn).unwrap();
        assert_eq!((report.files_added, report.files_missing, lib.rows()), (0, 0, 2));
    }

    /// A path held by a file of a folder that is not part of the merge: nothing
    /// is guessed and nothing changes.
    #[test]
    fn a_merge_onto_another_folders_file_changes_nothing() {
        let mut lib = Lib::new("merge-taken", &[("Shows/one.mkv", 41), ("Shows/two.mkv", 42)]);
        stored_oddly(&mut lib);
        lib.conn.execute("INSERT INTO library_roots (id, path, kind, added_at) VALUES (9, '/elsewhere', 'tv', 0)", []).unwrap();
        lib.conn
            .execute(
                "INSERT INTO media_files (root_id, path, parent_dir, file_name, extension, size_bytes,
                     modified_at, first_seen_at, last_seen_at) VALUES (9, ?1, ?2, 'two.mkv', 'mkv', 42, 1, 1, 1)",
                [lib.path("Shows/two.mkv"), lib.path("Shows")],
            )
            .unwrap();
        let before = live(&lib);
        let refused = merge(&mut lib).unwrap_err();
        assert!(refused.contains("two.mkv"), "{refused}");
        assert_eq!(live(&lib), before);
        let roots: i64 = lib.conn.query_row("SELECT COUNT(*) FROM library_roots", [], |r| r.get(0)).unwrap();
        assert_eq!(roots, 2);
    }

    /// Everything else kept by a file's path or folder goes along: a playlist's
    /// entry, a Videos folder's sound choice for each person.
    #[test]
    fn a_merge_takes_playlists_and_folder_choices_along() {
        let mut lib = Lib::new("merge-choices", &[("Shows/A/one.mkv", 41), ("Shows/B/two.mkv", 42)]);
        stored_oddly(&mut lib);
        let (id, path, dir, _) = live(&lib).into_iter().find(|f| f.1.ends_with("one.mkv")).unwrap();
        lib.conn
            .execute_batch(
                "INSERT INTO profiles (id, name) VALUES (2, 'Other');
                 INSERT INTO playlists (id, name, created_at, updated_at) VALUES (1, 'P', 0, 0);",
            )
            .unwrap();
        lib.conn
            .execute("INSERT INTO playlist_items (playlist_id, position, file_id, path) VALUES (1, 0, ?1, ?2)", params![id, path])
            .unwrap();
        lib.conn.execute("INSERT INTO video_prefs (profile_id, dir, audio_lang, updated_at) VALUES (2, ?1, 'fra', 0)", [&dir]).unwrap();
        lib.conn.execute("INSERT INTO video_dismissed (profile_id, dir, dismissed_at) VALUES (1, ?1, 5)", [&dir]).unwrap();
        merge(&mut lib).unwrap();
        let one = |sql: &str| -> String { lib.conn.query_row(sql, [], |r| r.get(0)).unwrap() };
        assert_eq!(one("SELECT path FROM playlist_items"), lib.path("Shows/A/one.mkv"));
        assert_eq!(one("SELECT dir FROM video_prefs WHERE profile_id = 2"), lib.path("Shows/A"));
        assert_eq!(one("SELECT dir FROM video_dismissed WHERE profile_id = 1"), lib.path("Shows/A"));
    }

    /// An ordinary folder is written as the one around it writes it: not a byte
    /// of its files' rows changes but which folder they belong to.
    #[test]
    fn an_ordinary_folder_merges_with_nothing_rewritten() {
        let mut lib = Lib::new("merge-plain", &[("Shows/A/one.mkv", 41), ("Shows/two.mkv", 42)]);
        lib.conn.execute("DELETE FROM library_roots WHERE id = 2", []).unwrap();
        lib.conn
            .execute_batch(
                "CREATE TEMP TABLE touched (id INTEGER);
                 CREATE TEMP TRIGGER t AFTER UPDATE OF path, parent_dir ON media_files
                 BEGIN INSERT INTO touched VALUES (new.id); END;",
            )
            .unwrap();
        let before = live(&lib);
        merge(&mut lib).unwrap();
        assert_eq!(live(&lib), before);
        let touched: i64 = lib.conn.query_row("SELECT COUNT(*) FROM touched", [], |r| r.get(0)).unwrap();
        assert_eq!(touched, 0);
        let report = scan_all(&mut lib.conn).unwrap();
        assert_eq!((report.files_added, report.files_missing, report.files_unchanged), (0, 0, 2));
    }

    /// A folder renamed while another goes: only the one really gone is said.
    #[test]
    fn only_what_is_really_gone_is_said() {
        let mut lib = Lib::new(
            "said",
            &[
                ("Other/Old/One.mkv", 41),
                ("Other/Old/Two.mkv", 42),
                ("Other/Old/Three.mkv", 43),
                ("Other/Gone/Four.mkv", 44),
                ("Other/Gone/Five.mkv", 45),
                ("Other/Gone/Six.mkv", 46),
            ],
        );
        lib.rename("Other/Old", "Other/New");
        std::fs::remove_dir_all(lib.dir.join("Other/Gone")).unwrap();
        let report = scan_all(&mut lib.conn).unwrap();
        assert_eq!((report.files_followed, report.files_missing, report.files_added), (3, 3, 0));
        let gone = Path::new(&lib.path("Other/Gone")).display().to_string();
        assert_eq!(report.errors, vec![format!("videos gone: 3 :: {gone}")]);
    }

    // ---- It moved ----

    #[test]
    fn a_path_below_one_folder_is_the_same_below_another() {
        assert_eq!(
            relocated(r"E:\TV", r"F:\Shows", r"E:\TV\Show\Season 1\a.mkv"),
            Some(std::path::PathBuf::from(r"F:\Shows").join("Show").join("Season 1").join("a.mkv").to_string_lossy().into_owned())
        );
        assert_eq!(relocated(r"E:\TV", r"F:\Shows", r"E:\TV"), Some(r"F:\Shows".into()));
        assert_eq!(relocated(r"E:\TV", "F:", r"E:\TV2\a.mkv"), None, "TV2 is not under TV");
        assert_eq!(relocated("/media/old", "/media/new", "/media/old/A/b.mkv").map(|p| p.replace('\\', "/")), Some("/media/new/A/b.mkv".into()));
        assert_eq!(
            relocated(r"E:\TV", "smb://nas/tv/", r"E:\TV\Show\a.mkv"),
            Some("smb://nas/tv/Show/a.mkv".into())
        );
        assert_eq!(relocated("smb://nas/tv", "smb://nas2/tv", "smb://nas/tv/a.mkv"), Some("smb://nas2/tv/a.mkv".into()));
        // A Linux name may hold a backslash.
        if cfg!(unix) {
            assert_eq!(relocated("/m/a", "/m/b", r"/m/a/x\y.mkv"), Some(r"/m/b/x\y.mkv".into()));
        }
    }

    /// The setup for It moved: a library folder whose drive is now elsewhere
    /// (the folder renamed stands for a new letter), so the scan cannot reach it.
    fn moved_away(name: &str) -> (Lib, Vec<i64>) {
        let mut lib = Lib::new(
            name,
            &[("Shows/Show/S01E01.mkv", 51), ("Shows/Show/S01E02.mkv", 52), ("Shows/Show/S01E03.mkv", 53)],
        );
        let ids: Vec<i64> = ["S01E01", "S01E02", "S01E03"].iter().map(|e| lib.id(&format!("Shows/Show/{e}.mkv"))).collect();
        // As the parser reads those names: without both numbers a scan sends them to Needs attention.
        for (id, episode) in ids.iter().zip(1..) {
            lib.conn
                .execute("UPDATE media_files SET parsed_season = 1, parsed_episode = ?2 WHERE id = ?1", [*id, episode])
                .unwrap();
        }
        crate::lifecycle::matched(&mut lib.conn, &ids, 7, Some(1.0), Some("manual: “A Show” via tmdb")).unwrap();
        played(&lib, ids[1], 77.0);
        lib.conn
            .execute(
                "INSERT INTO playlists (id, name, created_at, updated_at) VALUES (1, 'P', 0, 0)",
                [],
            )
            .unwrap();
        lib.conn
            .execute(
                "INSERT INTO playlist_items (playlist_id, position, file_id, path) VALUES (1, 0, ?1, ?2)",
                params![ids[0], lib.path("Shows/Show/S01E01.mkv")],
            )
            .unwrap();
        std::fs::rename(lib.dir.join("Shows"), lib.dir.join("Moved")).unwrap();
        let report = scan_all(&mut lib.conn).unwrap();
        assert!(report.errors.iter().any(|e| e.starts_with("root unavailable")), "{:?}", report.errors);
        (lib, ids)
    }

    fn after_move(lib: &mut Lib, ids: &[i64]) {
        let report = scan_all(&mut lib.conn).unwrap();
        assert_eq!((report.files_added, report.files_missing, report.files_followed), (0, 0, 0));
        assert!(report.errors.is_empty(), "{:?}", report.errors);
        assert_eq!(lib.rows(), 3);
        for (i, e) in ["S01E01", "S01E02", "S01E03"].iter().enumerate() {
            assert_eq!(lib.id(&format!("Moved/Show/{e}.mkv")), ids[i]);
            assert_eq!(state(lib, ids[i]).1, Some(7));
        }
        assert_eq!(resume(lib, ids[1]), 77.0);
        let item: String = lib.conn.query_row("SELECT path FROM playlist_items", [], |r| r.get(0)).unwrap();
        assert_eq!(item, lib.path("Moved/Show/S01E01.mkv"));
        let roots: Vec<String> = {
            let mut stmt = lib.conn.prepare("SELECT path FROM library_roots ORDER BY id").unwrap();
            stmt.query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect()
        };
        assert_eq!(roots, vec![lib.path("Moved"), lib.path("Other")]);
    }

    #[test]
    fn it_moved_takes_every_row_to_the_new_place() {
        let (mut lib, ids) = moved_away("moved");
        let new_root = lib.path("Moved");
        let paths = moved_paths(&lib.conn, 1, &new_root).unwrap();
        let found = paths.iter().filter(|p| Path::new(p).exists()).count();
        assert_eq!((found, paths.len()), (3, 3), "3 of 3 files found there");

        let moved = move_root(&mut lib.conn, 1, &new_root).unwrap();
        assert_eq!(moved, Moved { files: 3, replaced: 0 });
        after_move(&mut lib, &ids);
    }

    /// The trap the review found: the new place added as a folder of its own
    /// and scanned, so each episode had two rows and the page offered the dead
    /// one. Moving the old folder there keeps the old rows and drops the copies.
    #[test]
    fn it_moved_onto_a_folder_added_since_keeps_the_older_rows() {
        let (mut lib, ids) = moved_away("trap");
        lib.conn
            .execute("INSERT INTO library_roots (id, path, kind, added_at) VALUES (3, ?1, 'tv', 0)", [lib.path("Moved")])
            .unwrap();
        let report = scan_all(&mut lib.conn).unwrap();
        assert_eq!(report.files_added, 3, "today's behaviour: three new rows");
        assert_eq!(lib.rows(), 6);

        // Someone watched the new copy before the two folders were reconciled.
        let duplicate = lib.id("Moved/Show/S01E01.mkv");
        lib.conn.execute("INSERT INTO profiles (id) VALUES (2)", []).unwrap();
        lib.conn
            .execute(
                "INSERT INTO playback_state (profile_id, file_id, position_secs, duration_secs, completed, updated_at)
                 VALUES (2, ?1, 321, 1800, 1, 42)",
                [duplicate],
            )
            .unwrap();
        let there = lib.path("Moved");
        let moved = move_root(&mut lib.conn, 1, &there).unwrap();
        assert_eq!(moved, Moved { files: 3, replaced: 3 });
        after_move(&mut lib, &ids);
        let kept: (i64, f64, f64, bool, i64) = lib.conn.query_row(
            "SELECT file_id, position_secs, duration_secs, completed, updated_at FROM playback_state WHERE profile_id = 2",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        ).unwrap();
        assert_eq!(kept, (ids[0], 321.0, 1800.0, true, 42));
    }

    /// R26-03 through Settings → Folders: the duplicate's subtitle and markers
    /// follow the kept row instead of being cascaded away.
    #[test]
    fn it_moved_onto_a_folder_added_since_keeps_the_copies_subtitles() {
        let (mut lib, ids) = moved_away("trap-subs");
        lib.conn
            .execute("INSERT INTO library_roots (id, path, kind, added_at) VALUES (3, ?1, 'tv', 0)", [lib.path("Moved")])
            .unwrap();
        scan_all(&mut lib.conn).unwrap();
        let duplicate = lib.id("Moved/Show/S01E01.mkv");
        give_per_file_rows(&lib, duplicate, "fetched.srt", 9);
        let there = lib.path("Moved");
        assert_eq!(move_root(&mut lib.conn, 1, &there).unwrap(), Moved { files: 3, replaced: 3 });
        let rows = per_file_rows(&lib, ids[0]);
        assert!(rows.contains(&"subtitle fetched.srt".to_string()), "{rows:?}");
        assert!(rows.contains(&format!("marker k{duplicate}")), "{rows:?}");
        assert!(rows.contains(&format!("look w{duplicate}")), "{rows:?}");
    }

    #[test]
    fn it_moved_refuses_both_directions_of_self_overlap_without_touching_either_file() {
        let mut lib = Lib::new("nested", &[("Shows/x.mkv", 11), ("Shows/sub/x.mkv", 12)]);
        lib.conn.execute("DELETE FROM library_roots WHERE id = 2", []).unwrap();
        let outer = lib.id("Shows/x.mkv");
        let inner = lib.id("Shows/sub/x.mkv");
        played(&lib, outer, 123.0);
        played(&lib, inner, 321.0);
        for target in [lib.path("Shows/sub"), lib.dir.to_string_lossy().into_owned()] {
            let err = move_root(&mut lib.conn, 1, &target).unwrap_err();
            assert!(err.contains("overlaps"), "{err}");
            assert_eq!(lib.id("Shows/x.mkv"), outer);
            assert_eq!(lib.id("Shows/sub/x.mkv"), inner);
            assert_eq!(resume(&lib, outer), 123.0);
            assert_eq!(resume(&lib, inner), 321.0);
        }
    }

    #[test]
    fn a_failed_move_rolls_back_the_destination_and_its_progress() {
        let (mut lib, ids) = moved_away("rollback");
        let there = lib.path("Moved");
        lib.conn
            .execute(
                "INSERT INTO library_roots (id, path, kind, added_at) VALUES (3, ?1, 'tv', 0)",
                [&there],
            )
            .unwrap();
        scan_all(&mut lib.conn).unwrap();
        let duplicate = lib.id("Moved/Show/S01E01.mkv");
        played(&lib, duplicate, 456.0);
        // Fail after the destination row was absorbed but before its path is taken.
        lib.conn
            .execute_batch(
                "CREATE TEMP TRIGGER stop_move BEFORE UPDATE OF path ON media_files
             BEGIN SELECT RAISE(ABORT, 'move interrupted'); END;",
            )
            .unwrap();
        assert!(move_root(&mut lib.conn, 1, &there)
            .unwrap_err()
            .contains("move interrupted"));
        assert_eq!(lib.rows(), 6);
        assert_eq!(lib.id("Shows/Show/S01E01.mkv"), ids[0]);
        assert_eq!(lib.id("Moved/Show/S01E01.mkv"), duplicate);
        assert_eq!(resume(&lib, duplicate), 456.0);
        assert_eq!(resume(&lib, ids[1]), 77.0);
    }

    #[test]
    fn it_moved_never_overlaps_another_folder_or_kind() {
        let (mut lib, _) = moved_away("overlap");
        let inside = lib.path("Other");
        let err = move_root(&mut lib.conn, 1, &format!("{inside}{}Sub", std::path::MAIN_SEPARATOR)).unwrap_err();
        assert!(err.contains("overlaps"), "{err}");
        let err = move_root(&mut lib.conn, 1, &inside).unwrap_err();
        assert!(err.contains("another kind"), "{err}");
        assert_eq!(lib.rows(), 3, "nothing changed");
    }
}
