//! What Skrin was doing, and when, from its start to its first picture.
//!
//! A start that hangs is a black screen, and a log that says only "Skrin
//! started" does not tell which step it hung on (GitHub #86). Each step is
//! logged as it *begins*, so the last line of a start that never finished names
//! what it was waiting for.
//!
//! The log opens late: it needs the data folder, which on Android needs the main
//! thread. Steps before that are kept here and written once it opens. Android's
//! own steps come first of all and can be the ones that hang, so its side keeps
//! them in a small file (`StartNote.kt`): this start's are read here, and those
//! of an earlier start that never got as far as a picture are said too.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

/// Steps from before the log was open: when (ms since 1970), and what.
static WAITING: Mutex<Vec<(u64, String)>> = Mutex::new(Vec::new());
static LOG_OPEN: AtomicBool = AtomicBool::new(false);
static SHOWN: AtomicBool = AtomicBool::new(false);

/// This start's steps on Android's side, and an unfinished earlier start's.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
const NOTE: &str = "start-steps.txt";
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
const UNFINISHED: &str = "start-steps.unfinished.txt";
/// Why Android says Skrin ended before, newest first.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
const EXITS: &str = "last-exits.txt";
/// The step that ends a start; `StartNote.kt` looks for the same word.
const DRAWN: &str = "drawn";

/// `what` begins now.
pub fn step(what: &str) {
    let now = crate::util::now_millis();
    if LOG_OPEN.load(Ordering::Acquire) {
        write(now, what);
    } else {
        WAITING.lock().unwrap_or_else(|e| e.into_inner()).push((now, what.to_string()));
    }
}

fn write(at: u64, what: &str) {
    crate::log!("start: {} ms: {what}", at.saturating_sub(crate::opened::started_ms()));
}

/// The log is open: say what came before it. `own` is the app's own folder,
/// where Android's side keeps its note.
pub fn log_is_open(own: Option<&std::path::Path>) {
    #[cfg(target_os = "android")]
    if let Some(own) = own {
        if let Ok(text) = std::fs::read_to_string(own.join(UNFINISHED)) {
            let _ = std::fs::remove_file(own.join(UNFINISHED));
            crate::log!("start: an earlier start never got as far as a picture: {}", in_line(&text));
        }
        if let Ok(text) = std::fs::read_to_string(own.join(NOTE)) {
            crate::log!("start: Android's side: {}", in_line(&text));
        }
    }
    #[cfg(not(target_os = "android"))]
    let _ = own;
    LOG_OPEN.store(true, Ordering::Release);
    for (at, what) in std::mem::take(&mut *WAITING.lock().unwrap_or_else(|e| e.into_inner())) {
        write(at, &what);
    }
}

/// `StartNote.kt`'s lines (`<ms since 1970> <what>`) as one, each with its time
/// since the first.
#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
fn in_line(text: &str) -> String {
    let steps: Vec<(u64, &str)> = text
        .lines()
        .filter_map(|l| l.split_once(' '))
        .filter_map(|(at, what)| Some((at.parse().ok()?, what)))
        .collect();
    let first = steps.first().map_or(0, |s| s.0);
    steps
        .iter()
        .map(|(at, what)| format!("{} ms {what}", at.saturating_sub(first)))
        .collect::<Vec<_>>()
        .join("; ")
}

/// A step the page reaches. The first `drawn` ends the start.
#[tauri::command]
pub async fn start_step(app: tauri::AppHandle, what: String) {
    if what != DRAWN {
        step(&what);
        return;
    }
    if SHOWN.swap(true, Ordering::AcqRel) {
        return;
    }
    step(DRAWN);
    #[cfg(target_os = "android")]
    {
        use std::io::Write;
        use tauri::Manager;
        let Ok(own) = app.path().app_data_dir() else { return };
        if let Ok(mut note) = std::fs::OpenOptions::new().append(true).open(own.join(NOTE)) {
            let _ = writeln!(note, "{} {DRAWN}", crate::util::now_millis());
        }
        if let Ok(text) = std::fs::read_to_string(own.join(EXITS)) {
            for line in text.lines() {
                crate::log!("start: Android on how Skrin ended before: {line}");
            }
        }
    }
    #[cfg(not(target_os = "android"))]
    let _ = app;
}

/// One weekly copy at a time: Skrin can close while the one after the start is
/// being written.
static COPYING: Mutex<()> = Mutex::new(());

/// Make the weekly safety copy if one is due. Returns whether it was made.
fn weekly_copy(dir: &std::path::Path) -> bool {
    let _one = COPYING.lock().unwrap_or_else(|e| e.into_inner());
    let made = crate::db::open_secondary(&dir.join("library.db"))
        .map_err(crate::db::DbError::Sqlite)
        .and_then(|conn| crate::db::periodic_backup(&conn, &dir.join(crate::db::BACKUP_DIR)));
    match made {
        Ok(Some(copy)) => {
            crate::log!("library: weekly safety copy made: {}", copy.display());
            true
        }
        Ok(None) => false,
        Err(e) => {
            crate::log!("library: could not make the weekly safety copy: {e}");
            false
        }
    }
}

/// How long after the start the weekly safety copy is looked at.
const COPY_AFTER: std::time::Duration = std::time::Duration::from_secs(30);

/// The weekly safety copy, once Home is up and nothing is playing.
///
/// Never before the first picture: whether one is due means reading the whole
/// newest copy to see that it is sound, at every start, and making one writes a
/// whole library. On a slow device that was seconds of black screen. On a
/// connection of its own, so nothing the page asks waits for it either. The
/// copies that are there are seen to then too (`backup::tidy_copies`).
pub fn weekly_copy_soon(dir: std::path::PathBuf) {
    let started = std::thread::Builder::new().name("skrin-weekly-copy".into()).spawn(move || {
        std::thread::sleep(COPY_AFTER);
        crate::jobs::wait_for_turn();
        let _low = crate::jobs::background();
        weekly_copy(&dir);
        crate::backup::tidy_copies(&dir, crate::jobs::wait_for_turn);
    });
    if let Err(e) = started {
        crate::log!("library: no weekly safety copy this time: {e}");
    }
}

/// Set when Skrin closes to make room for something that waits on it.
#[cfg_attr(mobile, allow(dead_code))]
static IN_A_HURRY: AtomicBool = AtomicBool::new(false);

/// Skrin is closing for a restore, an installer or its own restart: no copy on
/// the way out. The next close, or the next start, makes it.
#[cfg_attr(mobile, allow(dead_code))]
pub fn no_copy_at_close() {
    IN_A_HURRY.store(true, Ordering::Release);
}

/// The longest closing waits for the copy. With the player's own wait
/// (`engine::EXIT_WAIT`) it stays under the limit on the whole exit. A copy cut
/// off is a `.part` file, removed at the next look; the older copies are
/// untouched until a new one is whole.
#[cfg(desktop)]
const COPY_AT_CLOSE: std::time::Duration = std::time::Duration::from_secs(4);

/// The weekly safety copy as Skrin closes, if the start's look never got its
/// turn. Someone who starts a film within half a minute and closes Skrin from
/// the player, as "Open with" does by itself, had no copy ever: the film was
/// always in the way. By now the player is gone, so no film is disturbed.
/// `hide` takes the window away first, so closing looks as quick as always.
/// Returns whether a copy was made.
#[cfg(desktop)]
pub fn copy_at_close(dir: &std::path::Path, hide: impl FnOnce()) -> bool {
    if IN_A_HURRY.load(Ordering::Acquire)
        || !crate::db::weekly_copy_is_due(&dir.join(crate::db::BACKUP_DIR))
    {
        return false;
    }
    hide();
    let dir = dir.to_owned();
    crate::engine::within(COPY_AT_CLOSE, move || weekly_copy(&dir)).unwrap_or_else(|| {
        crate::log!(
            "library: the weekly safety copy was not done within {} s of closing; left for next time",
            COPY_AT_CLOSE.as_secs()
        );
        false
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Closed from the player before the start's look had its turn: the copy is
    /// made then, once a week, and never when something waits on Skrin to end.
    #[cfg(desktop)]
    #[test]
    fn closing_makes_the_weekly_copy_the_start_never_got_to() {
        let dir = std::env::temp_dir().join(format!("skrin-copy-at-close-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let conn = crate::db::open(&dir.join("library.db")).unwrap();
        conn.execute_batch(
            "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, '/films', 'movie', 1);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                     size_bytes, modified_at, first_seen_at, last_seen_at, match_status)
                 VALUES (1, 1, '/films/a.mkv', '/films', 'a.mkv', 'mkv', 1, 0, 0, 0, 'unmatched');",
        )
        .unwrap();
        let copies = || {
            std::fs::read_dir(dir.join(crate::db::BACKUP_DIR))
                .map(|d| d.flatten().map(|e| e.file_name()).collect::<Vec<_>>())
                .unwrap_or_default()
        };
        let mut hidden = 0;

        no_copy_at_close();
        assert!(!copy_at_close(&dir, || hidden += 1), "an installer or a restore is waiting");
        IN_A_HURRY.store(false, Ordering::Release);
        assert_eq!((copies().len(), hidden), (0, 0));

        assert!(copy_at_close(&dir, || hidden += 1), "due, and nothing plays any more");
        assert_eq!((copies().len(), hidden), (1, 1));

        assert!(!copy_at_close(&dir, || hidden += 1), "not again the same week");
        assert_eq!((copies().len(), hidden), (1, 1));
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn androids_steps_read_as_one_line_from_the_first() {
        assert_eq!(
            in_line("1000 process started\n1250 window made\nrubbish\n9250 web engine asked for\n"),
            "0 ms process started; 250 ms window made; 8250 ms web engine asked for"
        );
        assert_eq!(in_line(""), "");
    }
}
