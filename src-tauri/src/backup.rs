//! Putting a safety copy of the library back.
//!
//! The copies themselves are made in `db.rs`, before an upgrade and once a
//! week. This is the way back, written so that nobody has to swap database
//! files by hand: swapping `library.db` while its write-ahead log
//! (`library.db-wal`) is still beside it can apply the old file's last writes to
//! the new one and damage it, and the only symptom is a library that behaves
//! strangely afterwards.
//!
//! Restoring is two steps, because the running app holds the library open and
//! cannot replace it under itself. [`request_restore`] writes a note and Skrin
//! closes; [`apply_pending_restore`] runs at the next start, before anything
//! opens the library, and does the swap.
//!
//! [`swap_in`] changes nothing until it can change everything: the copy is made
//! under a temporary name first, and the old file's logs are moved aside and
//! not deleted, so that a refusal half way can be undone. Something holding a
//! log open (a backup tool, an antivirus) refuses at that point on Windows, and
//! the library is left as it was.

use crate::db::{self, BACKUP_DIR, SCHEMA_VERSION};
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// The note left for the next start: the name of the copy to put back.
const MARKER: &str = "restore-pending.txt";

/// The library as it was just before a restore replaced it, kept so that a
/// restore is never a one-way door.
const BEFORE_RESTORE_PREFIX: &str = "library-before-restore-";

/// The same for a library too damaged to be copied properly: the file as it was.
/// It cannot be put back, and it is the only copy with sign-ins in it.
const DAMAGED_PREFIX: &str = "library-damaged-";

/// How many of each of those two are kept.
const SET_ASIDE_KEPT: usize = 3;

/// What anyone who puts a copy back needs to know, an undone restore included.
pub const SIGN_IN_AGAIN: &str = "A safety copy holds no sign-ins or keys. If you use SIMKL, Trakt \
     or OpenSubtitles, or a TMDB or OMDb key of your own, connect them again in Settings.";

/// The copy being put back, until it takes the library's name.
const INCOMING: &str = "library.db.restoring";

/// The library's write-ahead log and shared-memory file, and where each waits
/// during a swap. Left beside the restored file they would be replayed onto it.
const LOGS: [(&str, &str); 2] = [
    ("library.db-wal", "library.db-wal.restoring"),
    ("library.db-shm", "library.db-shm.restoring"),
];

/// The one of those that holds committed changes, for saying where they are.
const WAITING_LOG: &str = "library.db-wal.restoring";

/// How often an undoing that is refused is tried at start-up, and the pause
/// between tries.
const ROLLBACK_TRIES: u32 = 4;
#[cfg(not(test))]
const ROLLBACK_PAUSE: std::time::Duration = std::time::Duration::from_millis(400);
#[cfg(test)]
const ROLLBACK_PAUSE: std::time::Duration = std::time::Duration::ZERO;

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct BackupCopy {
    /// The file name, which is also what [`request_restore`] takes.
    pub name: String,
    /// `weekly`, `before_upgrade`, `before_restore` or `damaged`.
    pub kind: String,
    /// When it was made, seconds since the epoch.
    pub made_at: u64,
    pub bytes: u64,
}

/// Which kind of copy a file is, and when it was made, from its name alone.
fn read_name(name: &str) -> Option<(&'static str, u64)> {
    if let Some(stamp) = db::auto_copy_stamp(name) {
        return Some(("weekly", stamp));
    }
    let stamp_after = |prefix: &str| -> Option<u64> {
        name.strip_prefix(prefix)?.strip_suffix(".db")?.rsplit('-').next()?.parse().ok()
    };
    if let Some(stamp) = stamp_after(BEFORE_RESTORE_PREFIX) {
        return Some(("before_restore", stamp));
    }
    if let Some(stamp) = stamp_after(DAMAGED_PREFIX) {
        return Some(("damaged", stamp));
    }
    // `library-v9-1790198863.db`: the number after the v is the schema the
    // copy was taken from, which nothing here needs.
    if name.starts_with("library-v") {
        return stamp_after("library-v").map(|stamp| ("before_upgrade", stamp));
    }
    None
}

/// Every copy in the folder, newest first.
pub fn list(data_dir: &Path) -> Vec<BackupCopy> {
    let Ok(entries) = std::fs::read_dir(data_dir.join(BACKUP_DIR)) else {
        return Vec::new();
    };
    let mut copies: Vec<BackupCopy> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let (kind, made_at) = read_name(&name)?;
            Some(BackupCopy {
                bytes: entry.metadata().ok()?.len(),
                name,
                kind: kind.to_string(),
                made_at,
            })
        })
        .collect();
    copies.sort_by_key(|copy| std::cmp::Reverse(copy.made_at));
    copies
}

/// Ask for a copy to be put back at the next start.
///
/// Only a name that [`list`] would show is accepted, so nothing here can be
/// pointed at a path outside the folder of copies.
pub fn request_restore(data_dir: &Path, name: &str) -> Result<(), String> {
    match list(data_dir).iter().find(|copy| copy.name == name) {
        None => return Err(format!("There is no safety copy called {name}.")),
        Some(copy) if copy.kind == "damaged" => {
            return Err(format!("{name} is a damaged library, kept for a rescue. It cannot be put back."));
        }
        Some(_) => {}
    }
    std::fs::write(data_dir.join(MARKER), name)
        .map_err(|e| format!("Skrin could not note the restore: {e}"))
}

/// What a restore did, for saying so.
#[derive(Debug, PartialEq)]
pub struct Restored {
    pub made_at: u64,
}

/// Carry out a requested restore, if there is one. Runs before the library is
/// opened.
///
/// The note is removed first: a restore that fails once must not fail again at
/// every start.
///
/// An interrupted swap is undone before anything else, and while that cannot be
/// finished this returns an error, leaves the note where it is and changes
/// nothing more: [`rollback_unfinished`] is then true, and the library must not
/// be opened, because it would be missing what its log held.
///
/// An error is the whole message for the person, and says what became of the
/// library.
pub fn apply_pending_restore(data_dir: &Path) -> Result<Option<Restored>, String> {
    // A lock on a log is usually a program that lets go in a moment.
    let mut tries = 0;
    while let Err(stuck) = finish_interrupted_swap(data_dir) {
        tries += 1;
        if tries >= ROLLBACK_TRIES {
            return Err(stuck);
        }
        std::thread::sleep(ROLLBACK_PAUSE);
    }

    let marker = data_dir.join(MARKER);
    let Ok(name) = std::fs::read_to_string(&marker) else {
        return Ok(None);
    };
    let _ = std::fs::remove_file(&marker);
    put_back(data_dir, name.trim()).map(Some)
}

/// Put one copy back, now. The library is not open.
///
/// The library that was there is copied into the folder of copies before
/// anything is replaced, and the copy being restored is checked first, so a bad
/// file changes nothing.
pub fn put_back(data_dir: &Path, name: &str) -> Result<Restored, String> {
    let not_changed = |reason: String| format!("Your library was not changed.\n\n{reason}");

    let (_, made_at) =
        read_name(name).ok_or_else(|| not_changed(format!("{name} is not a safety copy.")))?;
    let backups = data_dir.join(BACKUP_DIR);
    let source = backups.join(name);
    if !source.is_file() {
        return Err(not_changed(format!("The safety copy {name} is no longer there.")));
    }
    check_copy(&source).map_err(not_changed)?;
    // One made before 0.28.0 can hold the sign-ins of its day, and `tidy_copies`
    // may not have come to it: the person is told that they are not put back.
    if !matches!(db::may_hold_secrets(&source), Ok(false)) {
        if let Err(e) = db::clean_copy(&source) {
            crate::log!("backup: could not take the sign-ins out of {name}: {}", db_reason(&e));
        }
    }

    let library = data_dir.join("library.db");
    let aside = match library.exists() {
        true => Some(set_aside(&library, &backups).map_err(not_changed)?),
        false => None,
    };
    match swap_in(data_dir, &source) {
        Ok(()) => {
            let made = aside.as_deref().and_then(Path::file_name).and_then(|n| n.to_str());
            prune_set_aside(data_dir, Some(name), made);
            Ok(Restored { made_at })
        }
        Err(SwapFailed::Undone(reason)) => {
            // Nothing was replaced, so nothing needs keeping.
            if let Some(aside) = aside {
                remove_copy(&aside);
            }
            Err(not_changed(reason))
        }
        Err(SwapFailed::LogsLeftAside(reason)) => Err(unfinished_message(data_dir, &reason)),
    }
}

/// What to say when the library's logs are still waiting, and so the library is
/// not opened.
fn unfinished_message(data_dir: &Path, detail: &str) -> String {
    format!(
        "Skrin did not open your library.\n\nA restore was cut short, and Skrin could not \
         put the library's latest changes back in place: something else is using a file in \
         the library's folder, often a backup tool or antivirus. Opened now, the library \
         would be missing those changes.\n\nNothing has been deleted. The changes are kept \
         in {WAITING_LOG} in {}. Close any program that may be using it, or {}, \
         then start Skrin again. Do not move or delete files in that folder.\n\n\
         {detail}",
        data_dir.display(),
        crate::capabilities::on_this_system("restart the computer")
    )
}

/// Whether a swap was cut short and its logs are still waiting to go back. The
/// library is then the old file without them, so it must not be opened until
/// [`apply_pending_restore`] has finished the undoing.
///
/// This is the whole record of it, and it is on disk: the incoming copy is only
/// removed once every log is back, and never while one is still waiting.
pub fn rollback_unfinished(data_dir: &Path) -> bool {
    data_dir.join(INCOMING).exists()
        && LOGS.iter().any(|(_, waiting)| data_dir.join(waiting).exists())
}

/// How a swap failed, for saying so truthfully.
#[derive(Debug)]
enum SwapFailed {
    /// Everything is where it was.
    Undone(String),
    /// A log could not be moved back: the library is there, without it.
    LogsLeftAside(String),
}

/// Replace `library.db` with `source`, or leave things as they were.
fn swap_in(data_dir: &Path, source: &Path) -> Result<(), SwapFailed> {
    let incoming = data_dir.join(INCOMING);
    let fail = |reason: String| {
        let _ = std::fs::remove_file(&incoming);
        SwapFailed::Undone(reason)
    };
    std::fs::copy(source, &incoming)
        .map_err(|e| fail(format!("The safety copy could not be copied: {e}")))?;
    // Check the standalone bytes we will actually install, without any
    // write-ahead log beside the source.
    check_copy(&incoming).map_err(fail)?;
    // On disk before the old library is given up for it.
    std::fs::OpenOptions::new()
        .write(true)
        .open(&incoming)
        .and_then(|file| file.sync_all())
        .map_err(|e| fail(format!("The safety copy could not be copied: {e}")))?;

    let mut moved = Vec::new();
    for (log, waiting) in LOGS {
        let path = data_dir.join(log);
        if !path.exists() {
            continue;
        }
        if let Err(e) = std::fs::rename(&path, data_dir.join(waiting)) {
            let reason =
                format!("Another program is using {log}. Close it and try again.\n({e})");
            return Err(undo_logs(data_dir, &moved, &incoming, reason));
        }
        moved.push((log, waiting));
    }
    if let Err(e) = std::fs::rename(&incoming, data_dir.join("library.db")) {
        let reason =
            format!("Another program is using library.db. Close it and try again.\n({e})");
        return Err(undo_logs(data_dir, &moved, &incoming, reason));
    }

    // The swap is done. A log that will not go away now is harmless where it
    // is, under a name nothing reads, and goes at the next start.
    for (_, waiting) in moved {
        let _ = std::fs::remove_file(data_dir.join(waiting));
    }
    Ok(())
}

fn undo_logs(
    data_dir: &Path,
    moved: &[(&str, &str)],
    incoming: &Path,
    reason: String,
) -> SwapFailed {
    // The incoming copy is what says, at the next start, that the logs are
    // waiting to go back and are not left-overs. It goes only once every one is
    // back, never before: removed first, a refusal here read as "restore
    // finished" on the start after, and the waiting log was deleted.
    let mut stuck = Vec::new();
    for (log, waiting) in moved {
        if let Err(e) = std::fs::rename(data_dir.join(waiting), data_dir.join(log)) {
            crate::log!("backup: could not put {log} back: {e}");
            stuck.push(format!("{log}: {e}"));
        }
    }
    if stuck.is_empty() {
        let _ = std::fs::remove_file(incoming);
        SwapFailed::Undone(reason)
    } else {
        SwapFailed::LogsLeftAside(format!("{reason}\n({})", stuck.join("; ")))
    }
}

/// A swap cut short, by a power cut or by a refusal that could not be undone on
/// the spot. With the incoming copy still under its temporary name the library
/// was never replaced, and its logs go back; without it the swap had finished,
/// and they are left-overs.
///
/// A log that will not go back is an error, and everything is kept as it is
/// (the incoming copy above all, which is what tells the next start that this
/// is an undoing and not a finished swap) to be tried again.
fn finish_interrupted_swap(data_dir: &Path) -> Result<(), String> {
    let incoming = data_dir.join(INCOMING);
    let unfinished = incoming.exists();
    let mut stuck = Vec::new();
    for (log, waiting) in LOGS {
        let waiting = data_dir.join(waiting);
        if !waiting.exists() {
            continue;
        }
        if unfinished {
            if let Err(e) = std::fs::rename(&waiting, data_dir.join(log)) {
                crate::log!("backup: could not put {log} back: {e}");
                stuck.push(format!("{log}: {e}"));
            }
        } else if let Err(e) = std::fs::remove_file(&waiting) {
            // Harmless where it is, under a name nothing reads.
            crate::log!("backup: could not tidy {}: {e}", waiting.display());
        }
    }
    if !stuck.is_empty() {
        return Err(unfinished_message(data_dir, &stuck.join("; ")));
    }
    if unfinished {
        let _ = std::fs::remove_file(&incoming);
    }
    Ok(())
}

/// The newest copy that is whole and that this Skrin can read, for offering
/// when the library itself will not open.
pub fn newest_good_copy(data_dir: &Path) -> Option<BackupCopy> {
    let backups = data_dir.join(BACKUP_DIR);
    list(data_dir)
        .into_iter()
        .filter(|copy| copy.kind != "damaged")
        .find(|copy| check_copy(&backups.join(&copy.name)).is_ok())
}

/// A copy's date, for saying which one is meant.
pub fn date_of(copy: &BackupCopy) -> String {
    let (year, month, day) = crate::report::civil((copy.made_at / 86_400) as i64);
    format!("{year}-{month:02}-{day:02}")
}

/// A copy that could help with this failure to open the library, if there is one.
/// Putting one back is offered for damage and for a library from a newer Skrin,
/// and not for a locked file or a full disk.
pub fn copy_to_offer(data_dir: &Path, failure: &db::DbError) -> Option<BackupCopy> {
    let helps = failure.may_be_damaged() || matches!(failure, db::DbError::TooNew { .. });
    if helps {
        newest_good_copy(data_dir)
    } else {
        None
    }
}

/// What to tell someone whose library would not open, with `copy` from
/// [`copy_to_offer`]. With a copy this ends in a question, answered by the buttons.
///
/// Never to swap files by hand: a crash's `library.db-wal` beside the library is
/// replayed onto whatever takes its name, and damages that too (GOTCHAS,
/// "Swapping a WAL database's file leaves its log behind").
pub fn failed_open_message(
    library: &Path,
    failure: &db::DbError,
    copy: Option<&BackupCopy>,
    backups: &Path,
) -> String {
    let library = library.display();
    let keep = "The library as it is now is kept among the safety copies.";
    let copy_is = |copy: &BackupCopy| {
        let which = if copy.kind == "before_upgrade" {
            "the safety copy made before the upgrade"
        } else {
            "the newest good safety copy"
        };
        format!(
            "{which}, {}, from {}. Anything you watched or changed after that date is not in it, \
             and neither are your sign-ins.",
            copy.name,
            date_of(copy)
        )
    };
    if matches!(failure, db::DbError::TooNew { .. }) {
        return match copy {
            Some(copy) => format!(
                "{failure}\n\nTo use this version instead, Skrin can put back {} {keep}\n\n\
                 Put that copy back? Or close Skrin and install the newer version again.",
                copy_is(copy)
            ),
            None => format!(
                "{failure}\n\nInstall the newer version again. There is no safety copy this \
                 version can read."
            ),
        };
    }
    if !failure.may_be_damaged() {
        let what = if matches!(failure, db::DbError::Backup(_)) {
            String::new()
        } else {
            "\n\nThe file does not look damaged, and it was not changed. Usually something is \
             in the way: another program using it, a full disk, or no permission to write in \
             that folder. See to that, then start Skrin again."
                .to_string()
        };
        return format!("Skrin could not open its library.\n\n{library}\n\n{failure}{what}");
    }
    let opening = format!(
        "Skrin could not open its library. The file looks damaged.\n\n{library}\n\n{failure}"
    );
    match copy {
        Some(copy) => format!(
            "{opening}\n\nSkrin can put back {} {keep}\n\nPut that copy back?",
            copy_is(copy)
        ),
        None => format!(
            "{opening}\n\nThere is no good safety copy in {}.\n\nKeep that folder as it is, and \
             do not replace or delete library.db or the files beside it: a rescue may still be \
             possible from them. Skrin's page on GitHub is the place to ask.",
            backups.display()
        ),
    }
}

/// Refuse a copy that is damaged or too new for this Skrin, before it
/// replaces anything.
pub(crate) fn check_copy(path: &Path) -> Result<(), String> {
    examine(path).map_err(|fault| match fault {
        Fault::Damaged(why) | Fault::NotNow(why) => why,
    })
}

/// Whether a copy is certainly damaged: `Some(true)` for a file that is not a
/// database, fails its check or is not a whole Skrin library; `Some(false)`
/// for a good copy; `None` for one that is from a newer Skrin or could not be
/// read just now (in use, a disk error), which is no reason to delete it.
pub(crate) fn copy_is_damaged(path: &Path) -> Option<bool> {
    match examine(path) {
        Ok(()) => Some(false),
        Err(Fault::Damaged(_)) => Some(true),
        Err(Fault::NotNow(_)) => None,
    }
}

enum Fault {
    Damaged(String),
    NotNow(String),
}

fn examine(path: &Path) -> Result<(), Fault> {
    let failed = |what: &str| {
        let what = what.to_string();
        move |e: rusqlite::Error| {
            let why = format!("The safety copy could not be {what}: {e}");
            match e.sqlite_error_code() {
                Some(rusqlite::ErrorCode::NotADatabase | rusqlite::ErrorCode::DatabaseCorrupt) => {
                    Fault::Damaged(why)
                }
                _ => Fault::NotNow(why),
            }
        }
    };
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(failed("opened"))?;
    let verdict: String = conn
        .query_row("PRAGMA quick_check", [], |r| r.get(0))
        .map_err(failed("checked"))?;
    if verdict != "ok" {
        return Err(Fault::Damaged(format!("The safety copy is damaged ({verdict}).")));
    }
    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(failed("read"))?;
    if version > SCHEMA_VERSION {
        return Err(Fault::NotNow("The safety copy is from a newer Skrin than this one.".to_string()));
    }
    // Even a zero-byte file passes quick_check. Match the declared version
    // against Skrin's own migrations, without requiring any rows to exist.
    if version < 1 || !matches_schema(&conn, version as usize).map_err(failed("checked"))? {
        return Err(Fault::Damaged("The safety copy is not a complete Skrin library.".to_string()));
    }
    Ok(())
}

fn matches_schema(copy: &Connection, version: usize) -> rusqlite::Result<bool> {
    fn columns(conn: &Connection) -> rusqlite::Result<Vec<(String, String)>> {
        let mut stmt = conn.prepare(
            "SELECT t.name, c.name FROM sqlite_schema AS t, pragma_table_info(t.name) AS c
             WHERE t.type = 'table' AND t.name NOT GLOB 'sqlite_*' ORDER BY t.name, c.name",
        )?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect()
    }

    let expected = Connection::open_in_memory()?;
    for sql in &db::MIGRATIONS[..version] {
        expected.execute_batch(sql)?;
    }
    Ok(columns(copy)? == columns(&expected)?)
}

/// Keep the library that a restore is about to replace, among the copies, and
/// return the file.
///
/// Made as every other copy is: whole, without the sign-ins, and under its name
/// only once it is finished. If that fails because something is in the way (a
/// full disk, another program), the restore is refused: with no copy there would
/// be no way back. Only a damaged library is kept as the bare file, and called
/// that, since it may lack the newest changes and still has the sign-ins in it.
fn set_aside(library: &Path, backups: &Path) -> Result<PathBuf, String> {
    let refuse =
        |why: String| format!("Could not keep the current library before replacing it: {why}");
    let mut stamp = crate::util::now_secs();
    let names = |stamp: i64| {
        [BEFORE_RESTORE_PREFIX, DAMAGED_PREFIX].map(|p| backups.join(format!("{p}{stamp}.db")))
    };
    // Two restores within a second must not be one copy.
    while names(stamp).iter().any(|p| p.exists()) {
        stamp += 1;
    }
    let [whole, damaged] = names(stamp);

    let staged = Connection::open_with_flags(library, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(db::DbError::from)
        .and_then(|conn| db::stage_copy(&conn, &whole));
    match staged {
        Ok(staged) => {
            // What SQLite could write out and still finds fault with had the
            // fault already.
            let target = match has_fault(staged.path(), "quick_check") {
                Ok(false) => whole,
                Ok(true) => damaged,
                Err(e) => return Err(refuse(e.to_string())),
            };
            staged.settle(&target).map_err(|e| refuse(db_reason(&e)))?;
            Ok(target)
        }
        // Asked in full: a damaged index shows itself only so.
        Err(e) if is_damage(&e) || has_fault(library, "integrity_check").unwrap_or(false) => {
            crate::log!("backup: the library is damaged ({}); keeping the file as it is", db_reason(&e));
            keep_bare(library, &damaged).map_err(|e| refuse(e.to_string()))?;
            Ok(damaged)
        }
        Err(e) => Err(refuse(db_reason(&e))),
    }
}

/// [`db::DbError`]'s own words for a failed copy are about an upgrade.
fn db_reason(e: &db::DbError) -> String {
    match e {
        db::DbError::Backup(why) => why.clone(),
        other => other.to_string(),
    }
}

fn is_damage(e: &db::DbError) -> bool {
    use rusqlite::ErrorCode::{DatabaseCorrupt, NotADatabase};
    matches!(e, db::DbError::Sqlite(e)
        if matches!(e.sqlite_error_code(), Some(DatabaseCorrupt | NotADatabase)))
}

/// Whether SQLite's own `check` finds a fault in a file; an error where it could
/// not be read for a reason that is not the file's.
fn has_fault(file: &Path, check: &str) -> Result<bool, rusqlite::Error> {
    let verdict = Connection::open_with_flags(file, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .and_then(|conn| conn.query_row(&format!("PRAGMA {check}(1)"), [], |r| r.get::<_, String>(0)));
    match verdict {
        Ok(verdict) => Ok(verdict != "ok"),
        Err(e) => {
            let e = db::DbError::Sqlite(e);
            if e.may_be_damaged() {
                return Ok(true);
            }
            match e {
                db::DbError::Sqlite(e) => Err(e),
                _ => Ok(true),
            }
        }
    }
}

/// The damaged library's file as it is. SQLite has just looked at it, and so has
/// put in what it could read of the write-ahead log; a log still there goes along,
/// since the swap removes it and a rescue may need both.
fn keep_bare(library: &Path, target: &Path) -> std::io::Result<()> {
    let log = library.with_file_name(LOGS[0].0);
    if std::fs::metadata(&log).is_ok_and(|m| m.len() > 0) {
        std::fs::copy(&log, log_of(target))?;
    }
    let part = target.with_extension("part");
    let kept = std::fs::copy(library, &part)
        .and_then(|_| std::fs::OpenOptions::new().write(true).open(&part)?.sync_all())
        .and_then(|()| std::fs::rename(&part, target));
    if kept.is_err() {
        let _ = std::fs::remove_file(&part);
        let _ = std::fs::remove_file(log_of(target));
    }
    kept
}

fn log_of(copy: &Path) -> PathBuf {
    PathBuf::from(format!("{}-wal", copy.display()))
}

fn remove_copy(copy: &Path) {
    let _ = std::fs::remove_file(copy);
    let _ = std::fs::remove_file(log_of(copy));
}

/// Keep the newest [`SET_ASIDE_KEPT`] libraries a restore replaced, and as many
/// damaged ones. `spare` is the copy just put back, which stays whatever its age.
/// `made` is the library it replaced: the newest, whatever its name says, as the
/// clock can have been put right since the others.
/// One that cannot be read now, or is from a newer Skrin, is neither counted nor
/// removed.
fn prune_set_aside(data_dir: &Path, spare: Option<&str>, made: Option<&str>) {
    let backups = data_dir.join(BACKUP_DIR);
    let of = |kind: &str| -> Vec<PathBuf> {
        let mut names: Vec<String> = list(data_dir)
            .into_iter()
            .filter(|c| c.kind == kind && Some(c.name.as_str()) != spare)
            .map(|c| c.name)
            .collect();
        names.sort_by_key(|name| Some(name.as_str()) != made);
        names.into_iter().map(|name| backups.join(name)).collect()
    };
    let whole = of("before_restore");
    if whole.len() > SET_ASIDE_KEPT {
        for old in whole.iter().filter(|p| copy_is_damaged(p) == Some(false)).skip(SET_ASIDE_KEPT) {
            remove_copy(old);
        }
    }
    for old in of("damaged").iter().skip(SET_ASIDE_KEPT) {
        remove_copy(old);
    }
}

/// See to the copies that are there, once Home is up: those made before 0.28.0
/// can hold sign-ins and keys (a library kept before a restore had them all, and
/// in the others they could still be read from unused space), and nothing
/// limited how many were kept before a restore. `wait` is called before each.
///
/// Each is replaced in one step by a checked one, so being closed half way costs
/// nothing; one that cannot be seen to now is tried again at the next start. One
/// that is damaged cannot be cleaned: kept before a restore, it is called what it
/// is, else the next weekly copy removes it. One from a newer Skrin is left alone.
pub fn tidy_copies(data_dir: &Path, wait: impl Fn()) {
    prune_set_aside(data_dir, None, None);
    let backups = data_dir.join(BACKUP_DIR);
    for copy in list(data_dir).into_iter().filter(|c| c.kind != "damaged") {
        let path = backups.join(&copy.name);
        // Quick for one that has been seen to: nothing more is read.
        if matches!(db::may_hold_secrets(&path), Ok(false)) {
            continue;
        }
        wait();
        match copy_is_damaged(&path) {
            Some(false) => match db::clean_copy(&path) {
                Ok(()) => crate::log!("backup: {} written anew without sign-ins", copy.name),
                Err(e) => crate::log!("backup: could not take the sign-ins out of {}: {}", copy.name, db_reason(&e)),
            },
            Some(true) if copy.kind == "before_restore" => {
                let name = copy.name.replacen(BEFORE_RESTORE_PREFIX, DAMAGED_PREFIX, 1);
                if !backups.join(&name).exists() && std::fs::rename(&path, backups.join(&name)).is_ok() {
                    let _ = std::fs::rename(log_of(&path), log_of(&backups.join(&name)));
                    crate::log!("backup: {} is damaged; now called {name}", copy.name);
                }
            }
            _ => {}
        }
    }
}

// ---- Tauri commands --------------------------------------------------------

#[tauri::command]
pub fn list_backups(app: tauri::AppHandle) -> Result<Vec<BackupCopy>, String> {
    Ok(list(&crate::data_dir(&app)?))
}

/// Note the restore and close Skrin, which puts the copy back as it starts
/// again.
#[tauri::command]
pub fn restore_backup(app: tauri::AppHandle, name: String) -> Result<(), String> {
    request_restore(&crate::data_dir(&app)?, &name)?;
    crate::log!("backup: restoring {name}; closing");
    crate::startup::no_copy_at_close();
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pn-restore-{name}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join(BACKUP_DIR)).unwrap();
        dir
    }

    /// A real library file holding one resume point at `position`.
    fn library_at(path: &Path, position: f64) {
        let conn = Connection::open(path).unwrap();
        // One transaction: each statement on its own is a wait for the disk,
        // and these tests were most of the time all of them took.
        conn.execute_batch("BEGIN").unwrap();
        for (index, sql) in db::MIGRATIONS.iter().enumerate() {
            conn.execute_batch(sql).unwrap();
            conn.execute_batch(&format!("PRAGMA user_version={};", index + 1)).unwrap();
        }
        conn.execute_batch(&format!(
            "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'C:\\m', 'tv', 0);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                 size_bytes, modified_at, first_seen_at, last_seen_at)
                 VALUES (1, 1, 'C:\\m\\a.mkv', 'C:\\m', 'a.mkv', 'mkv', 1, 1, 1, 1);
             INSERT INTO playback_state (file_id, position_secs, completed, updated_at)
                 VALUES (1, {position}, 0, 1);"
        ))
        .unwrap();
        conn.execute_batch("COMMIT").unwrap();
    }

    fn position_in(path: &Path) -> f64 {
        Connection::open(path)
            .unwrap()
            .query_row("SELECT position_secs FROM playback_state WHERE file_id = 1", [], |r| {
                r.get(0)
            })
            .unwrap()
    }

    #[test]
    fn copies_are_named_and_listed_newest_first() {
        let dir = folder("list");
        for name in [
            "library-v9-100.db",
            "library-auto-v18-300.db",
            "library-before-restore-200.db",
            "notes.txt",
            "library-auto-v18-soon.db",
        ] {
            std::fs::write(dir.join(BACKUP_DIR).join(name), b"x").unwrap();
        }
        let listed: Vec<(String, String)> =
            list(&dir).into_iter().map(|c| (c.name, c.kind)).collect();
        assert_eq!(
            listed,
            vec![
                ("library-auto-v18-300.db".to_string(), "weekly".to_string()),
                ("library-before-restore-200.db".to_string(), "before_restore".to_string()),
                ("library-v9-100.db".to_string(), "before_upgrade".to_string()),
            ]
        );
    }

    /// A restore puts the copy in place, keeps what it replaced, and leaves no
    /// write-ahead log behind to be replayed onto the restored file.
    #[test]
    fn a_requested_restore_swaps_the_library_and_keeps_the_old_one() {
        let dir = folder("swap");
        library_at(&dir.join("library.db"), 900.0);
        library_at(&dir.join(BACKUP_DIR).join("library-auto-v18-500.db"), 10.0);
        std::fs::write(dir.join("library.db-wal"), b"stale log").unwrap();
        std::fs::write(dir.join("library.db-shm"), b"stale memory").unwrap();

        request_restore(&dir, "library-auto-v18-500.db").unwrap();
        let done = apply_pending_restore(&dir).unwrap();

        assert_eq!(done, Some(Restored { made_at: 500 }));
        assert_eq!(position_in(&dir.join("library.db")), 10.0);
        assert!(!dir.join("library.db-wal").exists());
        assert!(!dir.join("library.db-shm").exists());
        assert!(!dir.join(MARKER).exists(), "the note is used up");

        let kept: Vec<_> = list(&dir).into_iter().filter(|c| c.kind == "before_restore").collect();
        assert_eq!(kept.len(), 1, "what was replaced is kept");
        assert_eq!(position_in(&dir.join(BACKUP_DIR).join(&kept[0].name)), 900.0);
    }

    /// A file held open with no sharing, as a backup tool or antivirus holds
    /// one: Windows refuses to move or delete it.
    #[cfg(windows)]
    fn hold(path: &Path) -> std::fs::File {
        use std::os::windows::fs::OpenOptionsExt;
        std::fs::OpenOptions::new().read(true).write(true).share_mode(0).open(path).unwrap()
    }

    /// Review 2026-11, finding 3: the library used to be deleted first, and the
    /// refusal on its log then reported "not changed" over an empty folder.
    #[cfg(windows)]
    #[test]
    fn a_log_held_by_another_program_changes_nothing_and_says_so() {
        for log in ["library.db-wal", "library.db-shm"] {
            let dir = folder(&format!("held-{log}"));
            library_at(&dir.join("library.db"), 900.0);
            library_at(&dir.join(BACKUP_DIR).join("library-auto-v18-500.db"), 10.0);
            std::fs::write(dir.join("library.db-wal"), b"").unwrap();
            std::fs::write(dir.join("library.db-shm"), b"").unwrap();
            let held = hold(&dir.join(log));

            request_restore(&dir, "library-auto-v18-500.db").unwrap();
            let refused = apply_pending_restore(&dir).unwrap_err();
            drop(held);

            assert!(refused.starts_with("Your library was not changed."), "{refused}");
            assert!(refused.contains(log), "{refused}");
            assert_eq!(position_in(&dir.join("library.db")), 900.0);
            for (log, waiting) in LOGS {
                assert!(dir.join(log).exists(), "{log} is back where it was");
                assert!(!dir.join(waiting).exists());
            }
            assert!(!dir.join(INCOMING).exists());
            assert!(
                list(&dir).iter().all(|copy| copy.kind != "before_restore"),
                "nothing was replaced, so nothing is kept for it"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_library_held_by_another_program_changes_nothing_and_says_so() {
        let dir = folder("held-library");
        library_at(&dir.join("library.db"), 900.0);
        library_at(&dir.join(BACKUP_DIR).join("library-auto-v18-500.db"), 10.0);
        std::fs::write(dir.join("library.db-wal"), b"").unwrap();
        // Shared for reading only: the copy aside can still read it, and a
        // rename over it is refused.
        use std::os::windows::fs::OpenOptionsExt;
        let held =
            std::fs::OpenOptions::new().read(true).share_mode(1).open(dir.join("library.db")).unwrap();

        request_restore(&dir, "library-auto-v18-500.db").unwrap();
        let refused = apply_pending_restore(&dir).unwrap_err();
        drop(held);

        assert!(refused.starts_with("Your library was not changed."), "{refused}");
        assert_eq!(position_in(&dir.join("library.db")), 900.0);
        assert!(dir.join("library.db-wal").exists());
    }

    /// The copy cannot be made at all (a full disk): same thing.
    #[test]
    fn a_copy_that_cannot_be_made_changes_nothing() {
        let dir = folder("full");
        library_at(&dir.join("library.db"), 900.0);
        library_at(&dir.join(BACKUP_DIR).join("library-auto-v18-500.db"), 10.0);
        std::fs::write(dir.join("library.db-wal"), b"").unwrap();
        // A folder under the temporary name stands in for the failure.
        std::fs::create_dir(dir.join(INCOMING)).unwrap();

        request_restore(&dir, "library-auto-v18-500.db").unwrap();
        let refused = apply_pending_restore(&dir).unwrap_err();

        assert!(refused.starts_with("Your library was not changed."), "{refused}");
        assert_eq!(position_in(&dir.join("library.db")), 900.0);
        assert!(dir.join("library.db-wal").exists());
    }

    /// A power cut between the renames: the next start puts things back.
    #[test]
    fn a_swap_cut_short_is_undone_at_the_next_start() {
        let dir = folder("cut-short");
        library_at(&dir.join("library.db"), 900.0);
        std::fs::write(dir.join(INCOMING), b"half a copy").unwrap();
        std::fs::write(dir.join("library.db-wal.restoring"), b"the log").unwrap();

        assert_eq!(apply_pending_restore(&dir), Ok(None));

        assert_eq!(std::fs::read(dir.join("library.db-wal")).unwrap(), b"the log");
        assert!(!dir.join("library.db-wal.restoring").exists());
        assert!(!dir.join(INCOMING).exists());
    }

    /// A power cut just after the last rename: only left-overs to clear, and
    /// they must not be replayed onto the restored file.
    #[test]
    fn a_swap_that_had_finished_only_tidies_up() {
        let dir = folder("cut-after");
        library_at(&dir.join("library.db"), 10.0);
        std::fs::write(dir.join("library.db-wal.restoring"), b"the old log").unwrap();

        assert_eq!(apply_pending_restore(&dir), Ok(None));

        assert!(!dir.join("library.db-wal").exists());
        assert!(!dir.join("library.db-wal.restoring").exists());
    }

    /// What a restore cut short leaves after the old log was moved aside: the
    /// library file at its last checkpoint (position 10), the commit that only
    /// the log holds (position 92) waiting under its other name, and the
    /// incoming copy not yet in place.
    fn interrupted_swap_with_92_only_in_the_log(name: &str) -> PathBuf {
        let dir = folder(name);
        let running = folder(&format!("{name}-running"));
        library_at(&running.join("library.db"), 10.0);
        let conn = Connection::open(running.join("library.db")).unwrap();
        conn.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
             PRAGMA wal_checkpoint(TRUNCATE);
             UPDATE playback_state SET position_secs = 92 WHERE file_id = 1;",
        )
        .unwrap();
        // Copied while the connection is open, which is how a crash leaves them.
        std::fs::copy(running.join("library.db"), dir.join("library.db")).unwrap();
        std::fs::copy(running.join("library.db-wal"), dir.join(WAITING_LOG)).unwrap();
        drop(conn);
        library_at(&dir.join(INCOMING), 500.0);
        dir
    }

    /// Refuse the rename of the waiting log back, in a way that can be let go of.
    fn block_with_a_folder(dir: &Path) -> Box<dyn FnOnce()> {
        let in_the_way = dir.join("library.db-wal");
        std::fs::create_dir(&in_the_way).unwrap();
        std::fs::write(in_the_way.join("x"), b"x").unwrap();
        Box::new(move || std::fs::remove_dir_all(in_the_way).unwrap())
    }

    /// Review 0.26.0, finding 04. Recovery fails once, then succeeds.
    fn replay_a_failed_rollback(name: &str, block: fn(&Path) -> Box<dyn FnOnce()>) {
        let dir = interrupted_swap_with_92_only_in_the_log(name);
        let release = block(&dir);

        // The first start: refused, and it says so.
        let refused = apply_pending_restore(&dir).unwrap_err();
        assert!(refused.starts_with("Skrin did not open your library."), "{refused}");
        assert!(refused.contains(WAITING_LOG), "{refused}");
        assert!(rollback_unfinished(&dir), "the library must not be opened as it is");
        assert!(dir.join(WAITING_LOG).exists(), "the committed changes are kept");
        assert!(dir.join(INCOMING).exists(), "the undoing is remembered");

        // The start after that, still refused: not taken for a finished restore.
        apply_pending_restore(&dir).unwrap_err();
        assert!(rollback_unfinished(&dir));
        assert!(dir.join(WAITING_LOG).exists());

        release();
        assert_eq!(apply_pending_restore(&dir), Ok(None));
        assert!(!rollback_unfinished(&dir));
        assert!(!dir.join(INCOMING).exists());
        assert!(!dir.join(WAITING_LOG).exists());
        assert_eq!(position_in(&dir.join("library.db")), 92.0, "what was committed is there");
    }

    #[test]
    fn a_rollback_that_fails_is_kept_and_retried_not_taken_for_success() {
        replay_a_failed_rollback("rollback-folder", block_with_a_folder);
    }

    /// The same with a lock as a backup tool or antivirus takes it (Windows error 32).
    #[cfg(windows)]
    #[test]
    fn a_rollback_refused_by_a_file_lock_is_kept_and_retried() {
        replay_a_failed_rollback("rollback-locked", |dir| {
            let held = hold(&dir.join(WAITING_LOG));
            Box::new(move || drop(held))
        });
    }

    /// The undoing inside a swap that was refused follows the same rule: the
    /// incoming copy stays while any log waits, and a restore asked for meanwhile
    /// is not used up.
    #[test]
    fn an_undoing_that_cannot_finish_keeps_what_says_so() {
        let dir = folder("undo-stuck");
        library_at(&dir.join("library.db"), 900.0);
        library_at(&dir.join(BACKUP_DIR).join("library-auto-v18-500.db"), 10.0);
        std::fs::write(dir.join(INCOMING), b"copy").unwrap();
        std::fs::write(dir.join("library.db-wal.restoring"), b"the log").unwrap();
        std::fs::write(dir.join("library.db-shm.restoring"), b"memory").unwrap();
        let release = block_with_a_folder(&dir);

        let undone = undo_logs(&dir, &LOGS, &dir.join(INCOMING), "refused".to_string());

        assert!(matches!(undone, SwapFailed::LogsLeftAside(_)), "{undone:?}");
        assert!(dir.join(INCOMING).exists());
        assert!(dir.join(WAITING_LOG).exists());
        assert!(dir.join("library.db-shm").exists(), "the other log still went back");
        assert!(rollback_unfinished(&dir));

        request_restore(&dir, "library-auto-v18-500.db").unwrap();
        apply_pending_restore(&dir).unwrap_err();
        assert!(dir.join(MARKER).exists(), "the request waits for the undoing");
        // Not read here: on Linux SQLite refuses a library whose log's name is
        // the folder standing in the way.
        assert!(
            list(&dir).iter().all(|copy| copy.kind != "before_restore"),
            "the requested restore did not start"
        );

        release();
        assert!(apply_pending_restore(&dir).unwrap().is_some());
        assert!(!dir.join(MARKER).exists());
        assert_eq!(position_in(&dir.join("library.db")), 10.0);
    }

    /// The copy offered at start-up: the newest whole one this Skrin can read.
    #[test]
    fn the_newest_good_copy_skips_damaged_and_too_new_ones() {
        let dir = folder("newest");
        let backups = dir.join(BACKUP_DIR);
        assert_eq!(newest_good_copy(&dir), None);
        library_at(&backups.join("library-auto-v18-100.db"), 1.0);
        library_at(&backups.join("library-v17-200.db"), 2.0);
        std::fs::write(backups.join("library-auto-v18-300.db"), vec![7u8; 5000]).unwrap();
        library_at(&backups.join("library-auto-v99-400.db"), 4.0);
        Connection::open(backups.join("library-auto-v99-400.db"))
            .unwrap()
            .execute_batch(&format!("PRAGMA user_version={};", SCHEMA_VERSION + 1))
            .unwrap();

        let found = newest_good_copy(&dir).unwrap();
        assert_eq!(found.name, "library-v17-200.db");
        assert_eq!(date_of(&BackupCopy { made_at: 1_790_198_863, ..found }), "2026-09-23");
    }

    #[test]
    fn only_a_complete_library_can_be_offered_or_restored() {
        let dir = folder("incomplete");
        let backups = dir.join(BACKUP_DIR);
        let live = dir.join("library.db");
        library_at(&live, 900.0);
        let old = "library-v1-100.db";
        Connection::open(backups.join(old)).unwrap()
            .execute_batch(&format!("{} PRAGMA user_version=1;", db::MIGRATIONS[0])).unwrap();
        let bad = "library-auto-v42-200.db";
        let path = backups.join(bad);
        std::fs::write(&path, []).unwrap();
        for sql in [
            String::new(),
            "CREATE TABLE unrelated(x);".into(),
            "PRAGMA user_version=1;".into(),
            format!("{} PRAGMA user_version={SCHEMA_VERSION};", db::MIGRATIONS[0]),
        ] {
            Connection::open(&path).unwrap().execute_batch(&sql).unwrap();
            assert_eq!(newest_good_copy(&dir).unwrap().name, old);
            assert!(put_back(&dir, bad).is_err());
            assert_eq!(position_in(&live), 900.0);
            assert_eq!(list(&dir).len(), 2);
        }
        put_back(&dir, old).unwrap();
        db::open(&live).unwrap();
    }

    fn copy_named(name: &str, kind: &str) -> BackupCopy {
        BackupCopy { name: name.into(), kind: kind.into(), made_at: 1_790_198_863, bytes: 1 }
    }

    /// Review 2026-11, finding 2: this used to send people to swap the file by
    /// hand, which replays a crash's log onto the copy and damages that too.
    #[test]
    fn a_damaged_library_is_offered_the_copy_and_never_a_swap_by_hand() {
        let damaged = db::DbError::Sqlite(rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_NOTADB),
            None,
        ));
        assert!(damaged.may_be_damaged());
        let library = Path::new("data/library.db");
        let backups = Path::new("data/backups");

        let copy = copy_named("library-auto-v37-1790198863.db", "weekly");
        let offered = failed_open_message(library, &damaged, Some(&copy), backups);
        assert!(offered.contains(&copy.name) && offered.contains("2026-09-23"), "{offered}");
        assert!(offered.contains("Anything you watched or changed after"), "{offered}");
        assert!(offered.ends_with("Put that copy back?"), "{offered}");

        let none = failed_open_message(library, &damaged, None, backups);
        assert!(none.contains("do not replace or delete library.db"), "{none}");
        assert!(!none.contains("Put that copy back"), "{none}");
        for said in [offered, none] {
            assert!(!said.contains("renamed"), "{said}");
        }
    }

    /// Review 2026-11, finding 21: it promised "point it at a different library",
    /// which nothing in Skrin can do. The real way back is the copy made before
    /// the upgrade, and a copy too new for this version is not offered.
    #[test]
    fn a_library_from_a_newer_kinema_names_the_copy_made_before_the_upgrade() {
        let dir = folder("too-new");
        let backups = dir.join(BACKUP_DIR);
        library_at(&backups.join("library-v36-1790198863.db"), 1.0);
        library_at(&backups.join("library-auto-v99-1790300000.db"), 2.0);
        Connection::open(backups.join("library-auto-v99-1790300000.db"))
            .unwrap()
            .execute_batch(&format!("PRAGMA user_version={};", SCHEMA_VERSION + 1))
            .unwrap();
        let newer = db::DbError::TooNew { found: 99, supported: SCHEMA_VERSION };

        let copy = copy_to_offer(&dir, &newer).unwrap();
        assert_eq!(copy.name, "library-v36-1790198863.db");
        let said = failed_open_message(&dir.join("library.db"), &newer, Some(&copy), &backups);
        assert!(said.contains("the safety copy made before the upgrade"), "{said}");
        assert!(said.contains("library-v36-1790198863.db"), "{said}");
        assert!(said.contains("install the newer version again"), "{said}");
        assert!(!said.contains("different library"), "{said}");
    }

    /// Something in the way of a good library: a copy would meet it too, and
    /// offering one would throw away what is safe.
    #[test]
    fn a_locked_or_full_library_is_offered_nothing() {
        let dir = folder("locked");
        library_at(&dir.join(BACKUP_DIR).join("library-auto-v18-500.db"), 1.0);
        for code in [rusqlite::ffi::SQLITE_BUSY, rusqlite::ffi::SQLITE_FULL, rusqlite::ffi::SQLITE_CANTOPEN] {
            let locked = db::DbError::Sqlite(rusqlite::Error::SqliteFailure(
                rusqlite::ffi::Error::new(code),
                None,
            ));
            assert_eq!(copy_to_offer(&dir, &locked), None);
            let said = failed_open_message(&dir.join("library.db"), &locked, None, &dir);
            assert!(said.contains("does not look damaged"), "{said}");
        }
    }

    /// The way back a dialog offers: a damaged library with a crash's log beside
    /// it comes back as the copy, undamaged, with the damaged file kept.
    #[test]
    fn putting_back_over_a_damaged_library_and_a_crash_s_log_is_clean() {
        let dir = folder("damaged-library");
        std::fs::write(dir.join("library.db"), vec![9u8; 8192]).unwrap();
        std::fs::write(dir.join("library.db-wal"), vec![3u8; 4096]).unwrap();
        library_at(&dir.join(BACKUP_DIR).join("library-auto-v18-500.db"), 10.0);

        assert_eq!(put_back(&dir, "library-auto-v18-500.db"), Ok(Restored { made_at: 500 }));

        assert!(!dir.join("library.db-wal").exists());
        let conn = crate::db::open(&dir.join("library.db")).unwrap();
        let verdict: String = conn.query_row("PRAGMA quick_check", [], |r| r.get(0)).unwrap();
        assert_eq!(verdict, "ok");
        drop(conn);
        assert_eq!(position_in(&dir.join("library.db")), 10.0);
        let kept: Vec<_> = list(&dir).into_iter().filter(|copy| copy.kind != "weekly").collect();
        assert_eq!(kept.len(), 1, "what was there is kept");
        assert_eq!(kept[0].kind, "damaged", "and called what it is");
        let kept = dir.join(BACKUP_DIR).join(&kept[0].name);
        assert_eq!(std::fs::read(&kept).unwrap(), vec![9u8; 8192]);
    }

    #[test]
    fn nothing_pending_changes_nothing() {
        let dir = folder("none");
        library_at(&dir.join("library.db"), 900.0);
        assert_eq!(apply_pending_restore(&dir), Ok(None));
        assert_eq!(position_in(&dir.join("library.db")), 900.0);
    }

    /// A name that is not in the folder of copies is refused, whatever it is
    /// made to look like.
    #[test]
    fn only_a_listed_copy_can_be_requested() {
        let dir = folder("names");
        assert!(request_restore(&dir, "library-auto-v18-1.db").is_err());
        assert!(request_restore(&dir, "..\\library.db").is_err());
        assert!(!dir.join(MARKER).exists());
    }

    /// A damaged copy is refused, the library is left alone, and the note is
    /// gone so the next start does not try again.
    #[test]
    fn a_damaged_copy_changes_nothing() {
        let dir = folder("damaged");
        library_at(&dir.join("library.db"), 900.0);
        std::fs::write(dir.join(BACKUP_DIR).join("library-auto-v18-500.db"), vec![7u8; 5000])
            .unwrap();

        request_restore(&dir, "library-auto-v18-500.db").unwrap();
        assert!(apply_pending_restore(&dir).is_err());

        assert_eq!(position_in(&dir.join("library.db")), 900.0);
        assert!(!dir.join(MARKER).exists());
    }

    #[test]
    fn a_copy_from_a_newer_kinema_is_refused() {
        let dir = folder("newer");
        library_at(&dir.join("library.db"), 900.0);
        let copy = dir.join(BACKUP_DIR).join("library-auto-v99-500.db");
        library_at(&copy, 10.0);
        Connection::open(&copy)
            .unwrap()
            .execute_batch(&format!("PRAGMA user_version={};", SCHEMA_VERSION + 1))
            .unwrap();

        request_restore(&dir, "library-auto-v99-500.db").unwrap();
        let refused = apply_pending_restore(&dir).unwrap_err();

        assert!(refused.contains("newer Skrin"), "{refused}");
        assert_eq!(position_in(&dir.join("library.db")), 900.0);
    }

    // ---- no copy holds a sign-in (INBOX 68) ----

    /// Long enough not to be found by chance, and no real token.
    const TOKEN: &str = "made-up-sign-in-0123456789-abcdefghijklmnopqrstuvwxyz";

    /// `library_at`, signed in: every secret, for the household and a profile.
    fn signed_in_at(path: &Path, position: f64) {
        library_at(path, position);
        let conn = Connection::open(path).unwrap();
        conn.execute_batch("PRAGMA synchronous=OFF").unwrap();
        for key in db::SECRET_SETTINGS {
            conn.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)", [key, TOKEN]).unwrap();
            conn.execute(
                "INSERT OR REPLACE INTO profile_settings (profile_id, key, value) VALUES (1, ?1, ?2)",
                [key, TOKEN],
            )
            .unwrap();
        }
        conn.execute("INSERT OR REPLACE INTO settings (key, value) VALUES ('kept', 'this stays')", []).unwrap();
    }

    fn holds(path: &Path, text: &str) -> bool {
        std::fs::read(path).unwrap().windows(text.len()).any(|w| w == text.as_bytes())
    }

    fn of_kind(dir: &Path, kind: &str) -> Vec<PathBuf> {
        list(dir).into_iter().filter(|c| c.kind == kind).map(|c| dir.join(BACKUP_DIR).join(c.name)).collect()
    }

    #[test]
    fn what_a_restore_replaces_is_kept_whole_but_for_the_sign_ins() {
        let dir = folder("aside-clean");
        let library = dir.join("library.db");
        signed_in_at(&library, 900.0);
        library_at(&dir.join(BACKUP_DIR).join("library-auto-v18-500.db"), 10.0);
        // As a crash leaves it: the newest change is only in the log.
        let running = folder("aside-clean-running");
        std::fs::copy(&library, running.join("library.db")).unwrap();
        let conn = Connection::open(running.join("library.db")).unwrap();
        conn.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
             UPDATE playback_state SET position_secs = 901 WHERE file_id = 1;",
        )
        .unwrap();
        std::fs::copy(running.join("library.db"), &library).unwrap();
        std::fs::copy(running.join("library.db-wal"), dir.join("library.db-wal")).unwrap();
        drop(conn);

        put_back(&dir, "library-auto-v18-500.db").unwrap();

        let kept = of_kind(&dir, "before_restore");
        assert_eq!(kept.len(), 1);
        assert_eq!(position_in(&kept[0]), 901.0, "the newest change is in it");
        assert!(holds(&kept[0], "this stays"));
        assert!(!holds(&kept[0], TOKEN), "not even in the file's unused space");

        // And the way back works, signed out.
        let name = kept[0].file_name().unwrap().to_string_lossy().into_owned();
        put_back(&dir, &name).unwrap();
        assert_eq!(position_in(&library), 901.0);
        assert!(!holds(&library, TOKEN));
        db::open(&library).unwrap();
    }

    /// A full disk or a lock is no damage: with no whole copy of what is there,
    /// the restore does not happen. It used to go on with a bare file.
    #[test]
    fn a_library_that_cannot_be_kept_now_is_not_replaced() {
        let dir = folder("aside-refused");
        library_at(&dir.join("library.db"), 900.0);
        library_at(&dir.join(BACKUP_DIR).join("library-auto-v18-500.db"), 10.0);
        let other = Connection::open(dir.join("library.db")).unwrap();
        other.execute_batch("BEGIN EXCLUSIVE").unwrap();
        let refused = put_back(&dir, "library-auto-v18-500.db").unwrap_err();
        drop(other);
        assert!(refused.starts_with("Your library was not changed."), "{refused}");
        assert_eq!(position_in(&dir.join("library.db")), 900.0);
        assert_eq!(std::fs::read_dir(dir.join(BACKUP_DIR)).unwrap().count(), 1, "nothing half made is left");
    }

    /// Damaged in the middle: SQLite opens it and cannot copy it.
    #[test]
    fn a_partly_damaged_library_is_kept_as_the_file_it_is_and_called_damaged() {
        let dir = folder("aside-damaged");
        let library = dir.join("library.db");
        library_at(&library, 900.0);
        let mut bytes = std::fs::read(&library).unwrap();
        bytes[8192..].fill(0x5a);
        std::fs::write(&library, &bytes).unwrap();
        library_at(&dir.join(BACKUP_DIR).join("library-auto-v18-500.db"), 10.0);

        put_back(&dir, "library-auto-v18-500.db").unwrap();

        assert_eq!(position_in(&library), 10.0);
        assert!(of_kind(&dir, "before_restore").is_empty());
        let kept = of_kind(&dir, "damaged");
        assert_eq!(kept.len(), 1);
        assert_eq!(std::fs::read(&kept[0]).unwrap(), bytes);
        let name = kept[0].file_name().unwrap().to_string_lossy().into_owned();
        assert!(request_restore(&dir, &name).unwrap_err().contains("damaged"));
        assert!(!dir.join(MARKER).exists());
        assert_eq!(newest_good_copy(&dir).unwrap().kind, "weekly");
    }

    #[test]
    fn a_log_that_is_still_there_goes_with_the_bare_file() {
        let dir = folder("bare-log");
        std::fs::write(dir.join("library.db"), b"the file").unwrap();
        let kept = dir.join(BACKUP_DIR).join("library-damaged-5.db");
        keep_bare(&dir.join("library.db"), &kept).unwrap();
        assert!(!log_of(&kept).exists());
        std::fs::write(dir.join("library.db-wal"), b"the log").unwrap();
        keep_bare(&dir.join("library.db"), &kept).unwrap();
        assert_eq!(std::fs::read(&kept).unwrap(), b"the file");
        assert_eq!(std::fs::read(log_of(&kept)).unwrap(), b"the log");
        assert_eq!(list(&dir).len(), 1, "the log is not a copy of its own");
    }

    /// Going back to an older Skrin: what is replaced is too new to be checked
    /// against this one's tables, and is no less worth keeping.
    #[test]
    fn a_library_from_a_newer_skrin_is_kept_without_its_sign_ins() {
        let dir = folder("aside-newer");
        let library = dir.join("library.db");
        signed_in_at(&library, 900.0);
        Connection::open(&library)
            .unwrap()
            .execute_batch(&format!("CREATE TABLE later (x); PRAGMA user_version={};", SCHEMA_VERSION + 1))
            .unwrap();
        library_at(&dir.join(BACKUP_DIR).join("library-v36-500.db"), 10.0);
        put_back(&dir, "library-v36-500.db").unwrap();
        let kept = of_kind(&dir, "before_restore");
        assert_eq!(position_in(&kept[0]), 900.0);
        assert!(!holds(&kept[0], TOKEN));
    }

    #[test]
    fn the_newest_three_from_before_a_restore_are_kept_and_the_one_put_back() {
        let dir = folder("aside-few");
        let backups = dir.join(BACKUP_DIR);
        library_at(&dir.join("library.db"), 900.0);
        for n in 1..=5 {
            library_at(&backups.join(format!("library-before-restore-{n}.db")), n as f64);
            std::fs::write(backups.join(format!("library-damaged-{n}.db")), b"bytes").unwrap();
            std::fs::write(backups.join(format!("library-damaged-{n}.db-wal")), b"log").unwrap();
        }
        library_at(&backups.join("library-auto-v18-1.db"), 1.0);
        put_back(&dir, "library-before-restore-1.db").unwrap();
        let names: Vec<String> = list(&dir).into_iter().map(|c| c.name).collect();
        let count = |p: &str| names.iter().filter(|n| n.starts_with(p)).count();
        assert_eq!(count("library-before-restore-"), 4, "{names:?}");
        for n in [1, 4, 5] {
            assert!(names.contains(&format!("library-before-restore-{n}.db")), "{names:?}");
        }
        assert_eq!((count("library-damaged-"), count("library-auto-")), (3, 1), "{names:?}");
        assert!(!backups.join("library-damaged-2.db-wal").exists());
        assert!(backups.join("library-damaged-3.db-wal").exists());
    }

    /// Three copies dated by a clock that was years ahead, since put right.
    #[test]
    fn the_library_just_replaced_is_kept_whatever_the_clock_says() {
        let dir = folder("aside-clock");
        let backups = dir.join(BACKUP_DIR);
        library_at(&dir.join("library.db"), 900.0);
        for n in 1..=3 {
            library_at(&backups.join(format!("library-before-restore-900000000{n}.db")), n as f64);
        }
        library_at(&backups.join("library-auto-v18-1.db"), 1.0);
        put_back(&dir, "library-auto-v18-1.db").unwrap();
        assert!(of_kind(&dir, "before_restore").iter().any(|p| position_in(p) == 900.0));
    }

    /// Put back before `tidy_copies` has come to it.
    #[test]
    fn a_copy_from_before_0_28_is_put_back_without_its_sign_ins() {
        let dir = folder("old-signed-in");
        library_at(&dir.join("library.db"), 900.0);
        signed_in_at(&dir.join(BACKUP_DIR).join("library-before-restore-300.db"), 3.0);
        put_back(&dir, "library-before-restore-300.db").unwrap();
        let library = dir.join("library.db");
        assert_eq!(position_in(&library), 3.0);
        assert!(holds(&library, "this stays") && !holds(&library, TOKEN));
    }

    /// Every row of every table, to show that a copy written anew is the same.
    fn everything(path: &Path) -> Vec<String> {
        let conn = Connection::open(path).unwrap();
        let mut tables = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' ORDER BY name")
            .unwrap();
        let tables: Vec<String> = tables.query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
        let mut all = Vec::new();
        for table in tables {
            let mut stmt = conn.prepare(&format!("SELECT * FROM \"{table}\" ORDER BY rowid")).unwrap();
            let n = stmt.column_count();
            let mut rows = stmt.query([]).unwrap();
            while let Some(row) = rows.next().unwrap() {
                let cells: Vec<String> = (0..n).map(|i| format!("{:?}", row.get_ref(i).unwrap())).collect();
                if !db::SECRET_SETTINGS.iter().any(|key| cells.concat().contains(&format!("{:?}", rusqlite::types::ValueRef::Text(key.as_bytes())))) {
                    all.push(format!("{table}: {}", cells.join(" ")));
                }
            }
        }
        all
    }

    /// The copies already in people's folders: one kept before a restore, with
    /// every sign-in; a weekly one, whose sign-ins were deleted but are still in
    /// the file; one from before an upgrade, of a library with no profiles.
    #[test]
    fn copies_made_before_0_28_lose_their_sign_ins_and_nothing_else() {
        let dir = folder("tidy");
        let backups = dir.join(BACKUP_DIR);
        let before = backups.join("library-before-restore-300.db");
        signed_in_at(&before, 3.0);
        // The bare file an older Skrin fell back to is in WAL mode.
        let _: String =
            Connection::open(&before).unwrap().query_row("PRAGMA journal_mode=WAL", [], |r| r.get(0)).unwrap();
        let weekly = backups.join("library-auto-v47-200.db");
        signed_in_at(&weekly, 2.0);
        let conn = Connection::open(&weekly).unwrap();
        for key in db::SECRET_SETTINGS {
            conn.execute("DELETE FROM settings WHERE key = ?1", [key]).unwrap();
            conn.execute("DELETE FROM profile_settings WHERE key = ?1", [key]).unwrap();
        }
        drop(conn);
        assert!(holds(&weekly, TOKEN), "deleted is not gone: that is the trap");
        let upgrade = backups.join("library-v30-100.db");
        let conn = Connection::open(&upgrade).unwrap();
        for sql in &db::MIGRATIONS[..30] {
            conn.execute_batch(sql).unwrap();
        }
        conn.execute_batch("PRAGMA user_version=30").unwrap();
        conn.execute("INSERT INTO settings (key, value) VALUES ('omdb_api_key', ?1)", [TOKEN]).unwrap();
        drop(conn);
        let made = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);
        let all = [&before, &weekly, &upgrade];
        for copy in all {
            std::fs::File::options().write(true).open(copy).unwrap().set_modified(made).unwrap();
        }
        let were: Vec<_> = all.iter().map(|c| everything(c)).collect();

        let waits = std::cell::Cell::new(0);
        tidy_copies(&dir, || waits.set(waits.get() + 1));

        assert_eq!(waits.get(), 3);
        for (copy, was) in all.iter().zip(&were) {
            assert!(!holds(copy, TOKEN), "{}", copy.display());
            assert_eq!(&everything(copy), was, "{}", copy.display());
            assert_eq!(check_copy(copy), Ok(()));
            assert_eq!(std::fs::metadata(copy).unwrap().modified().unwrap(), made, "its time is what it is kept by");
        }
        assert_eq!(std::fs::read_dir(&backups).unwrap().count(), 3, "nothing is left beside them");

        // Done once: the next start reads next to nothing.
        tidy_copies(&dir, || panic!("nothing is left to do"));
    }

    /// What cannot be cleaned is not harmed: a damaged copy keeps its bytes and,
    /// from before a restore, gets its true name; one from a newer Skrin is left.
    #[test]
    fn copies_that_cannot_be_cleaned_keep_every_byte() {
        let dir = folder("tidy-not");
        let backups = dir.join(BACKUP_DIR);
        std::fs::write(backups.join("library-before-restore-300.db"), vec![9u8; 8192]).unwrap();
        std::fs::write(backups.join("library-auto-v47-200.db"), vec![8u8; 8192]).unwrap();
        let newer = backups.join("library-v99-100.db");
        signed_in_at(&newer, 1.0);
        Connection::open(&newer)
            .unwrap()
            .execute_batch(&format!("PRAGMA user_version={};", SCHEMA_VERSION + 1))
            .unwrap();
        let bytes = std::fs::read(&newer).unwrap();

        tidy_copies(&dir, || {});

        assert_eq!(std::fs::read(backups.join("library-damaged-300.db")).unwrap(), vec![9u8; 8192]);
        assert!(!backups.join("library-before-restore-300.db").exists());
        assert_eq!(std::fs::read(backups.join("library-auto-v47-200.db")).unwrap(), vec![8u8; 8192]);
        assert_eq!(std::fs::read(&newer).unwrap(), bytes);
    }

    /// Another program has the copy open: it stays as it is until the next start.
    #[test]
    fn a_copy_in_use_is_left_whole_and_tried_again() {
        let dir = folder("tidy-busy");
        let copy = dir.join(BACKUP_DIR).join("library-before-restore-300.db");
        signed_in_at(&copy, 3.0);
        let reader = Connection::open(&copy).unwrap();
        reader.execute_batch("PRAGMA journal_mode=WAL; UPDATE playback_state SET position_secs = 4;").unwrap();
        tidy_copies(&dir, || {});
        drop(reader);
        assert_eq!(position_in(&copy), 4.0);
        tidy_copies(&dir, || {});
        assert_eq!(position_in(&copy), 4.0);
        assert!(!holds(&copy, TOKEN));
    }
}
