//! A file that is not there when Play is pressed (round 12b, a tester's
//! proposal): Skrin looks for it before saying anything.
//!
//! The library learns of a move only at the next scan (`following.rs` pairs
//! it then). Pressed before that, Play used to open the player on nothing and
//! say "it may have been moved or deleted". Now the page asks first
//! ([`locate`]):
//!
//! - **Here**: nothing to say, the film plays.
//! - **Offline**: the drive or share its library folder is on cannot be
//!   reached (gone, or an empty mount point, as `scanner::scan_root` treats
//!   it). That is not a deletion, so nothing is offered that would forget it.
//! - **Moved**: exactly one file of the same name and size in the library
//!   folders. Same size *and* name, never a name alone: "a wrong match is
//!   worse than none" — handing one file's watched state to another is worse
//!   than asking. Two or more is **Several**, and Skrin does not pick.
//! - **NotFound**: the page offers Find it… (the system's file picker), Remove
//!   from library, Cancel.
//!
//! [`relink`] moves the row onto the file found or picked, so watched state,
//! the resume point, the match and track choices stay with it, as a scan's
//! pairing would. [`remove`] does now what the next scan would: the row is
//! marked missing, and comes back with its history if the file does. Nothing
//! here writes to the media folders.

use crate::library::{comparable_here, is_within, Db};
use crate::scanner::{seen_file, videos_under};
use crate::util::{now_secs, to_string_err};
use rusqlite::{params, Connection};
use serde::Serialize;
use std::path::Path;
use tauri::Manager;

/// Where a library file is, as far as a look at the disk can tell.
#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Whereabouts {
    Here,
    /// The one file of the same name and size elsewhere in the library folders.
    Moved { path: String, folder: String },
    /// The drive or share of its library folder cannot be reached.
    Offline { place: String },
    /// More than one file of its name and size: none is picked.
    Several { count: usize },
    NotFound,
}

/// What the search needs, read from the library with the lock held briefly.
#[derive(Debug, Clone)]
pub struct Facts {
    path: String,
    file_name: String,
    size: i64,
    root: String,
    roots: Vec<String>,
}

pub fn facts(conn: &Connection, file_id: i64) -> Result<Facts, String> {
    let (path, file_name, size, root): (String, String, i64, String) = conn
        .query_row(
            "SELECT m.path, m.file_name, m.size_bytes, r.path
               FROM media_files m JOIN library_roots r ON r.id = m.root_id
              WHERE m.id = ?1",
            [file_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .map_err(|_| "That file is no longer in the library.".to_string())?;
    let mut stmt = conn.prepare("SELECT path FROM library_roots ORDER BY id").map_err(to_string_err)?;
    let roots = stmt
        .query_map([], |r| r.get(0))
        .map_err(to_string_err)?
        .collect::<rusqlite::Result<_>>()
        .map_err(to_string_err)?;
    Ok(Facts { path, file_name, size, root, roots })
}

/// Whether a library folder can be reached: listed, and not empty. An empty
/// folder where a disk or share is mounted is what it looks like unmounted.
fn reachable(root: &str) -> bool {
    if crate::netshare::is_share_path(root) {
        return !videos_under(root).is_empty();
    }
    std::fs::read_dir(root).is_ok_and(|mut entries| entries.next().is_some())
}

/// Look for the file. Reads the disk only; may take a while over a big
/// library or a share, so never with the database lock held.
pub fn locate(facts: &Facts) -> Whereabouts {
    // A share Skrin opens itself is not a path the system can look at: the
    // player tries it, as before.
    if crate::netshare::is_share_path(&facts.path) || Path::new(&facts.path).is_file() {
        return Whereabouts::Here;
    }
    if !reachable(&facts.root) {
        return Whereabouts::Offline { place: facts.root.clone() };
    }
    if facts.size <= 0 {
        return Whereabouts::NotFound;
    }
    let mut found: Vec<(String, String)> = Vec::new();
    for root in &facts.roots {
        if *root != facts.root && !reachable(root) {
            continue;
        }
        for file in videos_under(root) {
            if file.size == facts.size
                && file.file_name.to_lowercase() == facts.file_name.to_lowercase()
                && file.path != facts.path
                && !found.iter().any(|(p, _)| *p == file.path)
            {
                found.push((file.path, file.parent_dir));
            }
        }
    }
    match found.len() {
        0 => Whereabouts::NotFound,
        1 => {
            let (path, folder) = found.remove(0);
            Whereabouts::Moved { path, folder }
        }
        count => Whereabouts::Several { count },
    }
}

/// The library file `file_id` is now `new_path`: its row takes the new path,
/// with everything that hangs on it. If a scan already indexed the new path,
/// take its playback state for each profile before removing that duplicate.
pub fn relink(conn: &mut Connection, file_id: i64, new_path: &str) -> Result<(), String> {
    let new = seen_file(Path::new(new_path))
        .ok_or_else(|| "That is not a video file Skrin can play. Choose the film's own file.".to_string())?;
    if new.size == 0 {
        return Err("That file is empty (0 bytes).".into());
    }
    let (old_path, old_dir, old_kind): (String, String, String) = conn
        .query_row(
            "SELECT m.path, m.parent_dir, r.kind FROM media_files m
               JOIN library_roots r ON r.id = m.root_id WHERE m.id = ?1",
            [file_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| "That file is no longer in the library.".to_string())?;
    let roots: Vec<(i64, String, String)> = {
        let mut stmt = conn.prepare("SELECT id, path, kind FROM library_roots").map_err(to_string_err)?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(to_string_err)?;
        rows.collect::<rusqlite::Result<_>>().map_err(to_string_err)?
    };
    let wanted = comparable_here(&new.path);
    let (root_id, _, kind) = roots
        .into_iter()
        .find(|(_, path, _)| is_within(&wanted, &comparable_here(path)))
        .ok_or_else(|| {
            "That file is not in one of your library folders. Add its folder to the library first, \
             then play the film again."
                .to_string()
        })?;
    if (kind == crate::videos::KIND) != (old_kind == crate::videos::KIND) {
        return Err("That file is in a Videos folder, and this one is a film or an episode (or the \
                    other way round). Choose a file in a folder of the same kind."
            .into());
    }
    let tx = conn.transaction().map_err(to_string_err)?;
    crate::following::absorb_destination(&tx, file_id, root_id, &new.path).map_err(to_string_err)?;
    let changed = tx.execute(
        "UPDATE media_files
            SET root_id = ?2, path = ?3, parent_dir = ?4, file_name = ?5, extension = ?6,
                size_bytes = ?7, modified_at = ?8, last_seen_at = ?9, missing = 0
          WHERE id = ?1",
        params![
            file_id,
            root_id,
            new.path,
            new.parent_dir,
            new.file_name,
            new.extension,
            new.size,
            new.modified,
            now_secs()
        ],
    )
    .map_err(to_string_err)?;
    if changed != 1 {
        return Err("That file is no longer in the library.".into());
    }
    crate::following::carry_paths(&tx, file_id, &old_path, &new.path, &old_dir, &new.parent_dir)
        .map_err(to_string_err)?;
    tx.commit().map_err(to_string_err)?;
    crate::log!("missing file: row {file_id} relinked to the file found or picked");
    Ok(())
}

/// Check the same file the dialog named. A disconnected disk, a failed
/// lookup or a dangling link is not enough evidence to hide it. Direct SMB
/// paths bypass the missing-file dialog in locate() and cannot be statted
/// with the system's filesystem API.
fn still_missing(root: &str, path: &str) -> Result<(), String> {
    if crate::netshare::is_share_path(path)
        || crate::netshare::is_share_path(root)
        || !std::fs::read_dir(root).is_ok_and(|mut entries| matches!(entries.next(), Some(Ok(_))))
    {
        return Err("Skrin cannot reach the library folder now. Nothing was removed.".into());
    }
    match std::fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Skrin cannot check the file now ({e}). Nothing was removed.")),
        Ok(_) => Err("The file is there after all. Play it again.".into()),
    }
}

/// Take a missing file out of the library, keeping its history. A scan or
/// relink can change the row before the click or during the disk check.
fn remove(
    db: &Db,
    file_id: i64,
    path: &str,
    check: impl FnOnce(&str, &str) -> Result<(), String>,
) -> Result<(), String> {
    const CHANGED: &str = "The library changed. Play the title again.";
    let (root, seen, sightings): (String, i64, u64) = {
        let conn = db.0.lock().map_err(to_string_err)?;
        let (root, seen): (String, i64) = conn
            .query_row(
                "SELECT r.path, m.last_seen_at FROM media_files m
                   JOIN library_roots r ON r.id = m.root_id
                  WHERE m.id = ?1 AND m.path = ?2",
                params![file_id, path],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|_| CHANGED.to_string())?;
        let sightings = crate::scanner::sightings(&root);
        (root, seen, sightings)
    };
    check(&root, path)?;
    let mut conn = db.0.lock().map_err(to_string_err)?;
    // The write lock first: a scan writing now finishes before this reads its
    // count, or finds the row hidden after and shows it again.
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(to_string_err)?;
    // A scan that saw the folder's files since the disk check may have seen
    // this one come back, without changing its row (`scanner::sightings`).
    if crate::scanner::sightings(&root) != sightings {
        return Err(CHANGED.into());
    }
    let changed = tx
        .execute(
            "UPDATE media_files SET missing = 1
              WHERE id = ?1 AND path = ?2 AND last_seen_at = ?3
                AND root_id IN (SELECT id FROM library_roots WHERE path = ?4)",
            params![file_id, path, seen, root],
        )
        .map_err(to_string_err)?;
    if changed == 0 {
        return Err(CHANGED.into());
    }
    tx.commit().map_err(to_string_err)?;
    crate::log!("missing file: row {file_id} removed from the library");
    Ok(())
}

/// One complete directory listing also covers every descendant. Do not
/// probe thousands of absent files over SMB, or mistake a failed listing
/// for an empty one. Local read_dir must not skip inaccessible entries.
fn still_empty(folder: &str, roots: &std::collections::HashMap<i64, String>) -> Result<(), String> {
    let empty = if crate::netshare::is_share_path(folder) {
        crate::netshare::list(folder).map(|entries| entries.is_empty())
    } else {
        match std::fs::read_dir(folder) {
            Ok(mut entries) => entries.next().transpose().map(|entry| entry.is_none()),
            // A pending notice can outlive its drive. Only accept a deleted
            // subfolder if each owning root still yields a readable entry.
            // An explicitly listed empty folder needs no such inference.
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                for root in roots.values() {
                    if crate::netshare::is_share_path(root)
                        || !std::fs::read_dir(root).is_ok_and(|mut entries| matches!(entries.next(), Some(Ok(_))))
                    {
                        return Err(format!("Skrin cannot reach {root} now. Nothing was removed."));
                    }
                }
                Ok(true)
            }
            Err(e) => Err(e),
        }
    };
    match empty {
        Ok(true) => Ok(()),
        Ok(false) => Err(
            "That folder has files in it again, so nothing was removed. They are \
                          back in your library at the next scan."
                .into(),
        ),
        Err(e) => Err(format!(
            "Skrin cannot read {folder} now ({e}). Nothing was removed."
        )),
    }
}

/// Take out only the rows that still belong to the emptied folder (#33).
/// A scan or relink can change them while the share answers. Leave those
/// alone, and keep the history of every file we do hide.
fn remove_emptied(db: &Db, folder: &str) -> Result<usize, String> {
    remove_after_check(db, folder, still_empty)
}

fn remove_after_check(
    db: &Db,
    folder: &str,
    check: impl FnOnce(&str, &std::collections::HashMap<i64, String>) -> Result<(), String>,
) -> Result<usize, String> {
    if folder.is_empty() {
        return Err("Choose a folder first.".into());
    }
    let dir = Path::new(folder);
    let (candidates, roots) = {
        let conn = db.0.lock().map_err(to_string_err)?;
        let mut stmt = conn
            .prepare(
                "SELECT m.id, m.path, m.last_seen_at, m.root_id, r.path
                   FROM media_files m JOIN library_roots r ON r.id = m.root_id
                  WHERE m.missing = 0",
            )
            .map_err(to_string_err)?;
        let mut rows = stmt.query([]).map_err(to_string_err)?;
        let mut candidates = Vec::new();
        let mut roots = std::collections::HashMap::new();
        while let Some(row) = rows.next().map_err(to_string_err)? {
            let path: String = row.get(1).map_err(to_string_err)?;
            if Path::new(&path).starts_with(dir) {
                let id: i64 = row.get(0).map_err(to_string_err)?;
                let seen: i64 = row.get(2).map_err(to_string_err)?;
                let root_id: i64 = row.get(3).map_err(to_string_err)?;
                if let std::collections::hash_map::Entry::Vacant(entry) = roots.entry(root_id) {
                    entry.insert(row.get::<_, String>(4).map_err(to_string_err)?);
                }
                candidates.push((id, path, seen, root_id));
            }
        }
        (candidates, roots)
    };
    let sightings: Vec<(String, u64)> =
        roots.values().map(|root| (root.clone(), crate::scanner::sightings(root))).collect();

    check(folder, &roots)?;

    let mut conn = db.0.lock().map_err(to_string_err)?;
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(to_string_err)?;
    // As in `remove`: a scan of these folders since the check may have found
    // the files again without changing their rows.
    if sightings.iter().any(|(root, count)| crate::scanner::sightings(root) != *count) {
        return Err("The library changed while the folder was checked. Nothing was removed; \
                    try again."
            .into());
    }
    let mut count = 0;
    {
        let mut mark = tx
            .prepare(
                "UPDATE media_files SET missing = 1
             WHERE id = ?1 AND path = ?2 AND last_seen_at = ?3 AND missing = 0
               AND root_id = ?4 AND EXISTS (SELECT 1 FROM library_roots WHERE id = ?4 AND path = ?5)",
            )
            .map_err(to_string_err)?;
        for (id, path, seen, root_id) in candidates {
            count += mark
                .execute(params![id, path, seen, root_id, roots[&root_id]])
                .map_err(to_string_err)?;
        }
    }
    tx.commit().map_err(to_string_err)?;
    crate::log!("missing file: {count} rows under an emptied folder removed from the library");
    Ok(count)
}

#[tauri::command]
pub async fn remove_emptied_folder(app: tauri::AppHandle, folder: String) -> Result<usize, String> {
    crate::jobs::off_main(move || remove_emptied(&app.state::<Db>(), &folder)).await
}

#[tauri::command]
pub async fn locate_file(app: tauri::AppHandle, file_id: i64) -> Result<Whereabouts, String> {
    let facts = {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(to_string_err)?;
        facts(&conn, file_id)?
    };
    tauri::async_runtime::spawn_blocking(move || locate(&facts)).await.map_err(to_string_err)
}

#[tauri::command]
pub fn relink_file(db: tauri::State<Db>, file_id: i64, path: String) -> Result<(), String> {
    let mut conn = db.0.lock().map_err(to_string_err)?;
    relink(&mut conn, file_id, &path)
}

#[tauri::command]
pub async fn remove_missing_file(app: tauri::AppHandle, file_id: i64, path: String) -> Result<(), String> {
    crate::jobs::off_main(move || remove(&app.state::<Db>(), file_id, &path, still_missing)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    struct Lib {
        conn: Connection,
        dir: PathBuf,
    }

    impl Lib {
        /// Library folders `Films` (movies), `More` (movies) and `Clips`
        /// (videos), the files given, each as many bytes long as its number,
        /// then a scan.
        fn new(name: &str, files: &[(&str, usize)]) -> Lib {
            let dir = std::env::temp_dir().join(format!("kinema-missing-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            for root in ["Films", "More", "Clips"] {
                std::fs::create_dir_all(dir.join(root)).unwrap();
            }
            let lib = Lib { conn: crate::db::open(&dir.join("library.db")).unwrap(), dir };
            for (file, size) in files {
                lib.write(file, *size);
            }
            lib.conn
                .execute(
                    "INSERT INTO library_roots (id, path, kind, added_at) VALUES
                       (1, ?1, 'movies', 0), (2, ?2, 'movies', 0), (3, ?3, 'videos', 0)",
                    params![lib.path("Films"), lib.path("More"), lib.path("Clips")],
                )
                .unwrap();
            let mut lib = lib;
            crate::scanner::scan_all(&mut lib.conn).unwrap();
            lib
        }
        /// As the scan writes it: this system's separators.
        fn path(&self, file: &str) -> String {
            let mut path = self.dir.clone();
            path.extend(file.split('/'));
            path.to_string_lossy().into_owned()
        }
        fn write(&self, file: &str, size: usize) {
            let path = self.dir.join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, vec![b'x'; size]).unwrap();
        }
        fn mv(&self, from: &str, to: &str) {
            let to_path = self.dir.join(to);
            std::fs::create_dir_all(to_path.parent().unwrap()).unwrap();
            std::fs::rename(self.dir.join(from), to_path).unwrap();
        }
        fn id(&self, file: &str) -> i64 {
            self.conn
                .query_row("SELECT id FROM media_files WHERE path = ?1", [self.path(file)], |r| r.get(0))
                .unwrap()
        }
        fn locate(&self, id: i64) -> Whereabouts {
            locate(&facts(&self.conn, id).unwrap())
        }
    }

    impl Drop for Lib {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    #[test]
    fn a_file_moved_to_another_library_folder_is_found_by_name_and_size() {
        let lib = Lib::new("moved", &[("Films/A Film (2001).mkv", 11), ("Films/Other.mkv", 12)]);
        let id = lib.id("Films/A Film (2001).mkv");
        assert_eq!(lib.locate(id), Whereabouts::Here);
        lib.mv("Films/A Film (2001).mkv", "More/Sorted/A Film (2001).mkv");
        assert_eq!(
            lib.locate(id),
            Whereabouts::Moved {
                path: lib.path("More/Sorted/A Film (2001).mkv"),
                folder: lib.path("More/Sorted"),
            }
        );
    }

    #[test]
    fn a_name_alone_or_a_size_alone_is_never_the_same_file() {
        let lib = Lib::new("name-only", &[("Films/A Film (2001).mkv", 11), ("Films/Keep.mkv", 3)]);
        let id = lib.id("Films/A Film (2001).mkv");
        std::fs::remove_file(lib.dir.join("Films/A Film (2001).mkv")).unwrap();
        lib.write("More/A Film (2001).mkv", 12); // same name, another size
        lib.write("More/Something else.mkv", 11); // same size, another name
        assert_eq!(lib.locate(id), Whereabouts::NotFound);
    }

    #[test]
    fn two_candidates_and_none_is_picked() {
        let lib = Lib::new("several", &[("Films/A Film (2001).mkv", 11), ("Films/Keep.mkv", 3)]);
        let id = lib.id("Films/A Film (2001).mkv");
        lib.mv("Films/A Film (2001).mkv", "More/x/A Film (2001).mkv");
        lib.write("More/y/A Film (2001).mkv", 11);
        assert_eq!(lib.locate(id), Whereabouts::Several { count: 2 });
    }

    #[test]
    fn a_library_folder_out_of_reach_is_offline_not_gone() {
        let lib = Lib::new("offline", &[("Films/A Film (2001).mkv", 11)]);
        let id = lib.id("Films/A Film (2001).mkv");
        // An empty mount point: the folder is there, with nothing in it.
        std::fs::remove_file(lib.dir.join("Films/A Film (2001).mkv")).unwrap();
        assert_eq!(lib.locate(id), Whereabouts::Offline { place: lib.path("Films") });
        // The folder itself gone, as a drive letter that is not there.
        std::fs::remove_dir_all(lib.dir.join("Films")).unwrap();
        assert_eq!(lib.locate(id), Whereabouts::Offline { place: lib.path("Films") });
    }

    #[test]
    fn relinking_keeps_what_was_watched_and_decided() {
        let mut lib = Lib::new("relink", &[("Films/A Film (2001).mkv", 11), ("Films/Keep.mkv", 3)]);
        let id = lib.id("Films/A Film (2001).mkv");
        lib.conn
            .execute_batch(&format!(
                "INSERT INTO titles (id, kind, provider, provider_id, title, fetched_at)
                     VALUES (7, 'movie', 'tmdb', '1', 'A Film', 0);
                 UPDATE media_files SET title_id = 7, match_status = 'matched',
                        match_reason = 'manual: picked' WHERE id = {id};
                 INSERT INTO playback_state (file_id, position_secs, duration_secs, completed, updated_at)
                     VALUES ({id}, 1234, 6000, 0, 0);"
            ))
            .unwrap();
        lib.mv("Films/A Film (2001).mkv", "More/A Film (2001).mkv");
        // A scan meanwhile made its own row for the new place; it goes.
        lib.conn
            .execute(
                "INSERT INTO media_files (root_id, path, parent_dir, file_name, extension, size_bytes,
                     modified_at, first_seen_at, last_seen_at)
                 VALUES (2, ?1, ?2, 'A Film (2001).mkv', 'mkv', 11, 0, 0, 0)",
                params![lib.path("More/A Film (2001).mkv"), lib.path("More")],
            )
            .unwrap();
        let new_path = lib.path("More/A Film (2001).mkv");
        relink(&mut lib.conn, id, &new_path).unwrap();
        let (path, root, title, missing): (String, i64, i64, i64) = lib
            .conn
            .query_row(
                "SELECT path, root_id, title_id, missing FROM media_files WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!((path, root, title, missing), (lib.path("More/A Film (2001).mkv"), 2, 7, 0));
        let position: f64 = lib
            .conn
            .query_row("SELECT position_secs FROM playback_state WHERE file_id = ?1", [id], |r| r.get(0))
            .unwrap();
        assert_eq!(position, 1234.0);
        let rows: i64 = lib
            .conn
            .query_row("SELECT COUNT(*) FROM media_files WHERE path = ?1", [lib.path("More/A Film (2001).mkv")], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(rows, 1, "one row for the file, the old one");
    }

    #[test]
    fn relinking_merges_each_profiles_resume_point_and_watched_mark() {
        let mut lib = Lib::new("profiles", &[("Films/Old.mkv", 11), ("More/New.mkv", 11)]);
        let old = lib.id("Films/Old.mkv");
        let new = lib.id("More/New.mkv");
        std::fs::remove_file(lib.path("Films/Old.mkv")).unwrap();
        lib.conn
            .execute_batch(&format!(
                "INSERT INTO profiles (id) VALUES (2), (3), (4), (5);
             INSERT INTO playback_state
                 (profile_id, file_id, position_secs, duration_secs, completed, updated_at, fraction, old_copy_secs)
             VALUES
                 (1, {old}, 100, 1000, 1, 10, NULL, 900),
                 (1, {new}, 250, 1100, 0, 20, NULL, NULL),
                 (2, {old}, 400, 1200, 0, 30, NULL, NULL),
                 (2, {new},   0, 1100, 1, 20, NULL, 800),
                 (3, {old}, 300, 1000, 0, 10, NULL, NULL),
                 (3, {new}, 500, 1000, 0, 10, NULL, NULL),
                 (4, {old}, 600, 1200, 0, 40, NULL, NULL),
                 (5, {new},   0, NULL, 0, 50, 0.75, NULL);"
            ))
            .unwrap();
        let path = lib.path("More/New.mkv");
        relink(&mut lib.conn, old, &path).unwrap();
        assert_eq!(lib.id("More/New.mkv"), old);
        let mut stmt = lib
            .conn
            .prepare(
                "SELECT profile_id, position_secs, duration_secs, completed, updated_at, fraction, old_copy_secs
               FROM playback_state WHERE file_id = ?1 ORDER BY profile_id",
            )
            .unwrap();
        let states = stmt
            .query_map([old], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, f64>(1)?,
                    r.get::<_, Option<f64>>(2)?,
                    r.get::<_, bool>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, Option<f64>>(5)?,
                    r.get::<_, Option<f64>>(6)?,
                ))
            })
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        assert_eq!(
            states,
            vec![
                (1, 250.0, Some(1100.0), true, 20, None, Some(900.0)),
                (2, 400.0, Some(1200.0), true, 30, None, Some(800.0)),
                (3, 300.0, Some(1000.0), false, 10, None, None),
                (4, 600.0, Some(1200.0), false, 40, None, None),
                (5, 0.0, None, false, 50, Some(0.75), None),
            ]
        );
    }

    #[test]
    fn a_picked_file_must_be_a_video_in_a_library_folder_of_the_same_kind() {
        let mut lib = Lib::new("refuse", &[("Films/A Film (2001).mkv", 11), ("Films/Keep.mkv", 3)]);
        let id = lib.id("Films/A Film (2001).mkv");
        lib.write("More/notes.txt", 11);
        lib.write("Elsewhere/A Film (2001).mkv", 11);
        lib.write("Clips/A Film (2001).mkv", 11);
        for wrong in ["More/notes.txt", "Elsewhere/A Film (2001).mkv", "Clips/A Film (2001).mkv", "More/none.mkv"] {
            let path = lib.path(wrong);
            assert!(relink(&mut lib.conn, id, &path).is_err(), "{wrong} refused");
        }
        let path: String =
            lib.conn.query_row("SELECT path FROM media_files WHERE id = ?1", [id], |r| r.get(0)).unwrap();
        assert_eq!(path, lib.path("Films/A Film (2001).mkv"), "nothing changed");
    }

    #[test]
    fn an_unreadable_share_is_not_an_empty_folder() {
        let lib = Lib::new("share-check", &[("Films/A.mkv", 3)]);
        // Invalid port keeps this test offline. Local Path::exists would
        // silently skip checking the share and hide this row.
        let folder = "smb://nas:invalid/films";
        let db = Db(std::sync::Mutex::new(
            Connection::open(lib.dir.join("library.db")).unwrap(),
        ));
        lib.conn
            .execute(
                "UPDATE media_files SET path = ?1",
                [format!("{folder}/A.mkv")],
            )
            .unwrap();
        assert!(remove_emptied(&db, folder).is_err());
        assert_eq!(
            lib.conn
                .query_row("SELECT missing FROM media_files", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    #[test]
    fn a_relink_during_the_share_check_is_left_alone() {
        let lib = Lib::new("share-relink", &[("Films/A.mkv", 3), ("Films/B.mkv", 4)]);
        let folder = "smb://nas/films";
        let db = Db(std::sync::Mutex::new(
            Connection::open(lib.dir.join("library.db")).unwrap(),
        ));
        let a = lib.id("Films/A.mkv");
        let b = lib.id("Films/B.mkv");
        for id in [a, b] {
            lib.conn
                .execute(
                    "UPDATE media_files SET path = ?1 WHERE id = ?2",
                    params![format!("{folder}/{id}.mkv"), id],
                )
                .unwrap();
        }
        let count = remove_after_check(&db, folder, |_, _| {
            db.0.try_lock()
                .unwrap()
                .execute(
                    "UPDATE media_files SET path = 'elsewhere' WHERE id = ?1",
                    [a],
                )
                .unwrap();
            Ok(())
        })
        .unwrap();
        assert_eq!(count, 1);
        assert_eq!(
            lib.conn
                .query_row("SELECT id FROM media_files WHERE missing = 1", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            b
        );
    }

    #[test]
    fn a_pending_empty_folder_notice_cannot_hide_files_on_an_offline_root() {
        let mut lib = Lib::new(
            "pending-empty",
            &[
                ("Films/Gone/A.mkv", 3),
                ("Films/Gone/B.mkv", 4),
                ("Films/Gone/C.mkv", 5),
                ("Films/Keep.mkv", 6),
            ],
        );
        let folder = lib.path("Films/Gone");
        std::fs::remove_dir_all(&folder).unwrap();
        std::fs::create_dir(&folder).unwrap();
        let report = crate::scanner::scan_all(&mut lib.conn).unwrap();
        assert_eq!(report.errors, vec![format!("folder now empty: 3 :: {folder}")]);

        let db = Db(std::sync::Mutex::new(Connection::open(lib.dir.join("library.db")).unwrap()));
        let root = lib.path("Films");
        let offline = lib.path("Disconnected");
        std::fs::rename(&root, &offline).unwrap();
        let result = remove_emptied(&db, &folder);
        let hidden = || {
            lib.conn
                .query_row("SELECT COUNT(*) FROM media_files WHERE missing = 1", [], |r| r.get::<_, i64>(0))
                .unwrap()
        };
        assert_eq!(hidden(), 0);
        assert!(result.is_err());

        // A disconnected mount can also leave an empty directory behind.
        std::fs::create_dir(&root).unwrap();
        assert!(remove_emptied(&db, &folder).is_err());
        assert_eq!(hidden(), 0);
        std::fs::remove_dir(&root).unwrap();

        // Once the root is back, deleting the empty folder is intentional.
        std::fs::rename(&offline, &root).unwrap();
        std::fs::remove_dir(&folder).unwrap();
        assert_eq!(remove_emptied(&db, &folder).unwrap(), 3);
        assert_eq!(hidden(), 3);
    }

    /// GitHub #33: the folder the scan says is empty, taken out in one press,
    /// and only while it is empty; files elsewhere are not touched.
    #[test]
    fn an_emptied_folder_is_taken_out_only_while_it_is_empty() {
        let lib = Lib::new(
            "emptied",
            &[("Films/Gone/A (2001).mkv", 3), ("Films/Gone/Sub/B (2002).mkv", 4), ("Films/Keep (2003).mkv", 5)],
        );
        let missing = |file: &str| -> i64 {
            lib.conn
                .query_row("SELECT missing FROM media_files WHERE id = ?1", [lib.id(file)], |r| r.get(0))
                .unwrap()
        };
        let gone = lib.path("Films/Gone");
        let db = Db(std::sync::Mutex::new(Connection::open(lib.dir.join("library.db")).unwrap()));
        assert!(remove_emptied(&db, &gone).is_err(), "it still has files");
        assert_eq!(missing("Films/Gone/A (2001).mkv"), 0);
        std::fs::remove_dir_all(lib.dir.join("Films/Gone")).unwrap();
        std::fs::create_dir(lib.dir.join("Films/Gone")).unwrap();
        assert_eq!(remove_emptied(&db, &gone).unwrap(), 2);
        assert_eq!(missing("Films/Gone/A (2001).mkv"), 1);
        assert_eq!(missing("Films/Gone/Sub/B (2002).mkv"), 1);
        assert_eq!(missing("Films/Keep (2003).mkv"), 0);
    }

    fn removal_db(lib: &Lib) -> Db {
        Db(std::sync::Mutex::new(Connection::open(lib.dir.join("library.db")).unwrap()))
    }

    #[test]
    fn removal_rechecks_the_drive_when_the_dialog_is_still_open() {
        let lib = Lib::new("disconnect", &[("Films/Gone.mkv", 11), ("Films/Keep.mkv", 3)]);
        let id = lib.id("Films/Gone.mkv");
        let path = lib.path("Films/Gone.mkv");
        std::fs::remove_file(&path).unwrap();
        assert_eq!(lib.locate(id), Whereabouts::NotFound);
        let db = removal_db(&lib);
        lib.mv("Films", "Disconnected");
        assert!(remove(&db, id, &path, still_missing).is_err());
        std::fs::create_dir(lib.dir.join("Films")).unwrap();
        assert!(remove(&db, id, &path, still_missing).is_err(), "empty mount point");
        assert_eq!(
            lib.conn.query_row("SELECT missing FROM media_files WHERE id = ?1", [id], |r| r.get::<_, i64>(0)).unwrap(),
            0
        );
    }

    #[test]
    fn a_stale_dialog_cannot_remove_a_relinked_row_or_a_fresh_scan() {
        let lib = Lib::new("stale-remove", &[("Films/Gone.mkv", 11), ("Films/Keep.mkv", 3)]);
        let db = removal_db(&lib);
        let id = lib.id("Films/Gone.mkv");
        let path = lib.path("Films/Gone.mkv");
        std::fs::remove_file(&path).unwrap();
        let new = lib.path("More/New.mkv");
        assert!(remove(&db, id, &path, |root, file| {
            still_missing(root, file)?;
            let conn = db.0.try_lock().unwrap();
            conn.execute("UPDATE media_files SET last_seen_at = last_seen_at + 1 WHERE id = ?1", [id]).unwrap();
            Ok(())
        }).is_err());
        lib.write("More/New.mkv", 11);
        relink(&mut db.0.lock().unwrap(), id, &new).unwrap();
        std::fs::remove_file(&new).unwrap();
        lib.write("More/Sibling.mkv", 3);
        assert!(remove(&db, id, &path, still_missing).is_err());
        assert_eq!(
            lib.conn.query_row("SELECT missing FROM media_files WHERE id = ?1", [id], |r| r.get::<_, i64>(0)).unwrap(),
            0
        );
    }

    #[test]
    fn remove_takes_out_only_a_file_that_is_not_there() {
        let lib = Lib::new("remove", &[("Films/A Film (2001).mkv", 11), ("Films/Keep.mkv", 3)]);
        let id = lib.id("Films/A Film (2001).mkv");
        let db = removal_db(&lib);
        let path = lib.path("Films/A Film (2001).mkv");
        assert!(remove(&db, id, &path, still_missing).is_err(), "the file is there");
        std::fs::remove_file(lib.dir.join("Films/A Film (2001).mkv")).unwrap();
        remove(&db, id, &path, still_missing).unwrap();
        let missing: i64 =
            lib.conn.query_row("SELECT missing FROM media_files WHERE id = ?1", [id], |r| r.get(0)).unwrap();
        assert_eq!(missing, 1);
    }
    /// Review 0.26.0, finding 07: the file comes back, unchanged, after the
    /// disk check said it was gone, and a scan sees it before the removal
    /// writes. Its row is left exactly as it was, so the removal must learn
    /// of the scan another way, and leave the file in the library.
    #[test]
    fn a_file_a_scan_finds_again_during_the_check_is_not_removed() {
        let mut lib = Lib::new("found-again", &[("Films/Back.mkv", 11), ("Films/Keep.mkv", 3)]);
        let db = removal_db(&lib);
        let id = lib.id("Films/Back.mkv");
        let path = lib.path("Films/Back.mkv");
        lib.mv("Films/Back.mkv", "Aside.mkv");
        let result = remove(&db, id, &path, |root, file| {
            still_missing(root, file)?;
            lib.mv("Aside.mkv", "Films/Back.mkv");
            let report = crate::scanner::scan_all(&mut lib.conn).unwrap();
            assert_eq!((report.files_unchanged, report.files_missing), (2, 0));
            Ok(())
        });
        assert!(result.is_err(), "the removal says the library changed");
        let missing: i64 =
            lib.conn.query_row("SELECT missing FROM media_files WHERE id = ?1", [id], |r| r.get(0)).unwrap();
        assert_eq!(missing, 0);
    }

    /// The same for a folder taken out as emptied (#33).
    #[test]
    fn files_a_scan_finds_again_during_the_folder_check_are_not_removed() {
        let mut lib = Lib::new("folder-found-again", &[("Films/Gone/A.mkv", 3), ("Films/Keep.mkv", 4)]);
        let db = removal_db(&lib);
        let folder = lib.path("Films/Gone");
        lib.mv("Films/Gone/A.mkv", "Aside.mkv");
        let result = remove_after_check(&db, &folder, |folder, roots| {
            still_empty(folder, roots)?;
            lib.mv("Aside.mkv", "Films/Gone/A.mkv");
            crate::scanner::scan_all(&mut lib.conn).unwrap();
            Ok(())
        });
        assert!(result.is_err());
        let missing: i64 =
            lib.conn.query_row("SELECT COUNT(*) FROM media_files WHERE missing = 1", [], |r| r.get(0)).unwrap();
        assert_eq!(missing, 0);
    }
}
