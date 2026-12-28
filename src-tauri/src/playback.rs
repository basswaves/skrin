//! Resume points, Continue Watching, next-episode lookup and track memory.

use crate::util::{now_secs, to_string_err};
use crate::artwork::path_prefix;
use crate::library::Db;
use tauri::Manager;
use rusqlite::{named_params, params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

/// Below this many seconds in, there is nothing worth resuming.
pub(crate) const MIN_RESUME_SECS: f64 = 30.0;
/// Past this fraction, treat the file as finished rather than resumable.
const COMPLETE_FRACTION: f64 = 0.94;

#[derive(Serialize)]
pub struct Progress {
    pub position_secs: f64,
    pub duration_secs: Option<f64>,
    pub completed: bool,
    /// Where to resume as a share of the file (0–1), when that is all that is
    /// known: a resume point from Trakt on a copy never played here
    /// (`trakt_resume.rs`). The player opens the file at that share of its
    /// own length.
    pub fraction: Option<f64>,
    /// A library file's place that was kept by its path (`kept_for`): the
    /// size it was kept for, for the player to hand to `disc_source`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kept_size: Option<i64>,
}

#[derive(Serialize)]
pub struct ContinueItem {
    pub file_id: i64,
    pub path: String,
    pub title_id: i64,
    pub title: String,
    pub kind: String,
    pub season: Option<i64>,
    pub episode: Option<i64>,
    pub episode_name: Option<String>,
    pub position_secs: f64,
    pub duration_secs: Option<f64>,
    /// As [`Progress::fraction`]: the card's bar when the length is unknown.
    pub fraction: Option<f64>,
    pub image_url: Option<String>,
    pub image_path: Option<String>,
    pub updated_at: i64,
    /// True when this is the *next* episode to start rather than one already
    /// part-watched. The card has no progress to draw and must not claim any:
    /// a bar sitting at 0% reads as "something went wrong", not as "not started".
    pub is_next_up: bool,
    /// A video's own folder (`videos.rs`); `None` on a film's or a show's card.
    pub video_dir: Option<String>,
}

/// Enough to play a neighbouring episode and label it. Used in both directions
/// — the up-next card and the player's previous/next buttons.
#[derive(Serialize)]
pub struct EpisodeRef {
    pub file_id: i64,
    pub path: String,
    pub season: i64,
    pub episode: i64,
    pub name: Option<String>,
    pub title: String,
    /// A file in a Videos folder (`videos::adjacent`): `title` is its folder,
    /// `name` the file's name, `episode` its place in the folder.
    pub video: bool,
}

#[derive(Serialize, Deserialize, Default)]
pub struct TitlePrefs {
    pub audio_lang: Option<String>,
    pub sub_lang: Option<String>,
    pub sub_enabled: bool,
    /// A second subtitle language, drawn at the top (desktop only). Missing
    /// from an older caller means none.
    #[serde(default)]
    pub sub2_lang: Option<String>,
    /// Whether anything has been chosen for this title at all. Without a
    /// choice the default languages in Settings apply; with one, the title's
    /// own choice wins. Ignored when saving — saving is the choice.
    #[serde(default)]
    pub chosen: bool,
}

/// Whether a position counts as having finished the file.
///
/// Past [`COMPLETE_FRACTION`], or past the start of the credits when the player
/// knows where they are. The second half is the one that matters: on an
/// episode whose credits run longer than 6% of it — anime, most half-hour
/// comedy — skipping them or pressing "Play next" in them left the position
/// short of 94%, and the episode sat in Continue Watching as "2 min left".
///
/// A credits start in the first half of the file is not believed: that is a
/// marker problem, and trusting it would mark an episode watched halfway in.
pub fn is_complete(position: f64, duration: Option<f64>, credits_start: Option<f64>) -> bool {
    let Some(duration) = duration.filter(|d| *d > 0.0) else {
        return false;
    };
    if position / duration >= COMPLETE_FRACTION {
        return true;
    }
    credits_start
        .filter(|start| start.is_finite() && *start >= duration * 0.5 && *start < duration)
        .is_some_and(|start| position >= start)
}

/// A file written to this recently is treated as still arriving.
const STILL_ARRIVING_SECS: i64 = 120;

/// Whether a file looks like it is still being written.
///
/// The scanner already forgets "watched" when a file's **size** changes — a
/// partial download plays, ends early, and would otherwise stay marked
/// watched. That misses the common case where the file is created at its full
/// size and filled in (preallocation, and most torrent clients' sparse files):
/// the size never moves. What does move is the modification time, while the
/// data lands. A finished file stops changing, so asking "was this written in
/// the last two minutes" at the moment of completion cannot hold back an
/// episode that genuinely finished — it would have to have been modified
/// while it was being watched.
///
/// Stat-ed only when a save would mark the file watched, so a NAS sees one
/// extra metadata call per episode, not one every five seconds.
///
/// Waited for at most `wait` (`files::within`). A drive that does not answer
/// is not proof of a file still arriving, so the file counts as finished —
/// as one that cannot be found does.
fn still_being_written(path: &std::path::Path, now: i64, wait: std::time::Duration) -> bool {
    let owned = path.to_path_buf();
    crate::files::within(path, wait, move || written_lately(&owned, now)).unwrap_or(false)
}

/// `still_being_written`'s look itself, with no limit on the wait.
fn written_lately(path: &std::path::Path, now: i64) -> bool {
    crate::files::metadata(path).is_ok_and(|m| now - m.modified_secs() < STILL_ARRIVING_SECS)
}

/// Files that carry no length of their own: the player works it out from the
/// first and last times in them, so a half-copied one gives its cut length as
/// the whole and ends exactly where it says it should. Matroska and MP4 write
/// the length down. DVD's `.vob` and old `.mpg` are left out, being cut into
/// parts on purpose.
const LENGTH_AS_FOUND: [&str; 3] = ["ts", "m2ts", "mts"];

/// The length a transport stream should be about, when this one is under half
/// of it (`history::PARTIAL_OF_RUNTIME`). Between half and whole it cannot be
/// told from a shorter cut, so nothing is said.
pub(crate) fn short_of_runtime(conn: &rusqlite::Connection, file_id: i64, duration: f64) -> rusqlite::Result<Option<f64>> {
    let path: Option<String> = conn
        .query_row("SELECT path FROM media_files WHERE id = ?1", params![file_id], |r| r.get(0))
        .optional()?;
    let as_found = path.is_some_and(|p| {
        std::path::Path::new(&p)
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| LENGTH_AS_FOUND.iter().any(|x| e.eq_ignore_ascii_case(x)))
    });
    if !as_found || duration <= 0.0 {
        return Ok(None);
    }
    Ok(crate::history::runtime_secs(conn, file_id)?
        .filter(|expected| duration < expected * crate::history::PARTIAL_OF_RUNTIME))
}

/// [`short_of_runtime`] for the player, which says so instead of going on.
#[tauri::command]
pub fn short_recording(
    db: tauri::State<Db>,
    file_id: i64,
    duration_secs: f64,
) -> Result<Option<f64>, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    short_of_runtime(&conn, file_id, duration_secs).map_err(to_string_err)
}

/// How long `save_progress` waits for the film's drive. It runs on the
/// window's thread on purpose (its order with the Home reload that follows,
/// GOTCHAS "A command without `async`…"), so the wait is kept far below the
/// five seconds after which Windows calls a window "not responding".
const SAVE_LOOK_WAIT: std::time::Duration = std::time::Duration::from_millis(500);

/// Store a resume point. Completion is decided here rather than by the caller
/// so the rule stays in one place.
///
/// `credits_start` is where the player believes the credits begin, from a
/// measured marker or a named chapter — never from the `duration − N` guess,
/// which is inference and must not decide what counts as seen.
#[tauri::command]
pub fn save_progress(
    app: tauri::AppHandle,
    db: tauri::State<Db>,
    file_id: i64,
    position_secs: f64,
    duration_secs: Option<f64>,
    credits_start: Option<f64>,
    leaving: Option<bool>,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    // The episode's, and every other copy's — see `history`.
    if save(&conn, file_id, position_secs, duration_secs, credits_start, now_secs())? > 0 {
        crate::tracking::send_soon(&app);
    }
    // The player's last save as it leaves the file: Trakt hears where it
    // stopped, for another device to continue from.
    if leaving == Some(true) {
        crate::trakt_resume::left(&app, file_id);
    }
    Ok(())
}

/// [`save_progress`] without the app: the resume point and the watched mark,
/// and how many history rows changed (the caller tells the senders).
pub(crate) fn save(
    conn: &rusqlite::Connection,
    file_id: i64,
    position_secs: f64,
    duration_secs: Option<f64>,
    credits_start: Option<f64>,
    now: i64,
) -> Result<usize, String> {
    let mut completed = is_complete(position_secs, duration_secs, credits_start);

    if completed {
        let path: Option<String> = conn
            .query_row("SELECT path FROM media_files WHERE id = ?1", params![file_id], |r| {
                r.get(0)
            })
            .ok();
        if path.is_some_and(|p| {
            still_being_written(std::path::Path::new(&p), now_secs(), SAVE_LOOK_WAIT)
        }) {
            crate::log!(
                "playback: not marking file {file_id} watched — it was written to in the last \
                 {STILL_ARRIVING_SECS} s, so it is probably still arriving"
            );
            completed = false;
        }
        if let Some(expected) = short_of_runtime(conn, file_id, duration_secs.unwrap_or(0.0)).map_err(to_string_err)? {
            crate::log!(
                "playback: not marking file {file_id} watched — it is {:.0} s long, where about \
                 {expected:.0} s was expected",
                duration_secs.unwrap_or(0.0)
            );
            completed = false;
        }
    }
    store_progress(conn, file_id, position_secs, duration_secs, completed, now).map_err(to_string_err)?;
    let dated = if completed { crate::history::finished(conn, file_id, now).map_err(to_string_err)? } else { 0 };
    Ok(dated + crate::history::remember(conn, file_id).map_err(to_string_err)?)
}

/// Write a resume point. Watched stays watched: a re-watch moves the position
/// (so it can be resumed, `resume.ts`) but never takes the ✓ away — only
/// un-watching by hand does (owner, 2026-10-24; it used to go after seconds of
/// a re-watch).
pub(crate) fn store_progress(
    conn: &rusqlite::Connection,
    file_id: i64,
    position_secs: f64,
    duration_secs: Option<f64>,
    completed: bool,
    now: i64,
) -> rusqlite::Result<usize> {
    // Where a play finished is not a re-watch to resume: a file can finish at
    // its credits from half way (`is_complete`), below resume.ts's 80 %.
    let position_secs = if completed { 0.0 } else { position_secs };
    // The player knows this copy's length: a file that changed size may be
    // shown here to have replaced a partial one.
    if let Some(length) = duration_secs {
        crate::history::settle_old_copy(conn, file_id, length)?;
    }
    conn.execute(
        "INSERT INTO playback_state (file_id, position_secs, duration_secs, completed, updated_at, profile_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(profile_id, file_id) DO UPDATE SET
            position_secs = excluded.position_secs,
            duration_secs = excluded.duration_secs,
            completed     = MAX(playback_state.completed, excluded.completed),
            -- Finished on these bytes: nothing about an older copy matters now.
            old_copy_secs = CASE WHEN excluded.completed = 1 THEN NULL ELSE old_copy_secs END,
            updated_at    = excluded.updated_at,
            fraction      = NULL",
        params![file_id, position_secs, duration_secs, completed as i64, now, crate::profiles::current()],
    )
}

/// Mark a file watched, or clear it, by hand.
///
/// "Watched" is deliberately the *same* `completed` flag that playback sets when
/// a file reaches the end, not a second column beside it. Two notions of "seen"
/// would disagree the first time one was written without the other, and the
/// disagreement would be invisible — the row would show a tick while Continue
/// Watching still offered it.
///
/// Un-watching **deletes** the row rather than clearing the flag. "Not watched"
/// and "no history" are the same state, and leaving the position behind would
/// resume a file the user has just declared unseen.
#[tauri::command]
pub fn set_watched(
    app: tauri::AppHandle,
    db: tauri::State<Db>,
    file_id: i64,
    watched: bool,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    // Watched or not is a fact about the episode, not the copy.
    if mark_watched(&conn, file_id, watched, now_secs())? > 0 {
        crate::tracking::send_soon(&app);
    }
    Ok(())
}

/// [`set_watched`] without the app; how many history rows changed.
pub(crate) fn mark_watched(
    conn: &rusqlite::Connection,
    file_id: i64,
    watched: bool,
    now: i64,
) -> Result<usize, String> {
    if watched {
        conn.execute(
            "INSERT INTO playback_state
                (file_id, position_secs, duration_secs, completed, updated_at, profile_id)
             VALUES (?1, 0, NULL, 1, ?2, ?3)
             ON CONFLICT(profile_id, file_id) DO UPDATE SET
                completed  = 1,
                -- The person says so of these bytes.
                old_copy_secs = NULL,
                -- Where it was stopped is not a re-watch to resume.
                position_secs = 0,
                updated_at = excluded.updated_at,
                fraction   = NULL",
            params![file_id, now, crate::profiles::current()],
        )
    } else {
        conn.execute(
            "DELETE FROM playback_state WHERE file_id = ?1 AND profile_id = ?2",
            params![file_id, crate::profiles::current()],
        )
        .and_then(|_| forget_loose(conn, file_id))
    }
    .map_err(to_string_err)?;
    crate::history::remember(conn, file_id).map_err(to_string_err)
}

#[tauri::command]
pub fn get_progress(db: tauri::State<Db>, file_id: i64) -> Result<Option<Progress>, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    progress(&conn, file_id)
}

/// A file's resume point for the current profile, if it has one. Its own wins,
/// also one that says finished; without one, the place kept by its path
/// (`kept_places.rs` makes a later one the file's own).
pub(crate) fn progress(conn: &rusqlite::Connection, file_id: i64) -> Result<Option<Progress>, String> {
    let own = conn
        .query_row(
            "SELECT position_secs, duration_secs, completed, fraction, updated_at
               FROM playback_state WHERE file_id = ?1 AND profile_id = ?2",
            params![file_id, crate::profiles::current()],
            |r| {
                Ok((
                    Progress {
                        position_secs: r.get(0)?,
                        duration_secs: r.get(1)?,
                        completed: r.get::<_, i64>(2)? != 0,
                        fraction: r.get(3)?,
                        kept_size: None,
                    },
                    r.get::<_, i64>(4)?,
                ))
            },
        )
        .optional()
        .map_err(to_string_err)?;
    let kept = kept_for(conn, file_id).map_err(to_string_err)?;
    Ok(match (own, kept) {
        // Still the place kept by path, and so for those bytes only.
        (Some((own, at)), Some(kept)) if at == kept.updated_at && own.position_secs == kept.position_secs => {
            Some(Progress { kept_size: Some(kept.size), ..own })
        }
        (Some((own, _)), _) => Some(own),
        (None, kept) => kept.map(|k| Progress {
            position_secs: k.position_secs,
            duration_secs: k.duration_secs,
            completed: k.completed,
            fraction: None,
            kept_size: Some(k.size),
        }),
    })
}

/// How many resume points for videos outside the library are kept. Each is a
/// few dozen bytes; the cap is there so a folder of home videos opened one by
/// one over the years never becomes a table nobody can see or clear.
const LOOSE_KEEP: i64 = 1000;

/// The size that, with the path, names a video outside the library: the
/// file's, or for a Blu-ray folder every clip together (as the scan counts
/// it). `None` when it cannot be read — nothing is resumed or saved for a file
/// that is not there.
pub(crate) fn loose_size(path: &std::path::Path) -> Option<i64> {
    // A disc folder's size means listing its clips, perhaps over a network:
    // once per folder, not at every save while it plays.
    static LAST_DISC: std::sync::Mutex<Option<(std::path::PathBuf, i64)>> =
        std::sync::Mutex::new(None);
    let meta = crate::files::metadata(path).ok()?;
    if !meta.is_dir {
        return i64::try_from(meta.len).ok();
    }
    let mut last = LAST_DISC.lock().ok()?;
    if let Some((_, size)) = last.as_ref().filter(|(p, _)| p == path) {
        return Some(*size);
    }
    let size = i64::try_from(crate::disc::disc_folder(path).map_or(0, |d| d.size)).ok()?;
    *last = Some((path.to_path_buf(), size));
    Some(size)
}

/// `loose_size` and, for a save that would finish the video, whether it is
/// still arriving; looked at on a thread of their own and given up on after
/// `files::LOOK_WAIT` (`None`: nothing is resumed or saved). Called through
/// `jobs::off_main`: a share that has gone silent held the window's thread
/// for minutes here, every five seconds while a video played (A5-01).
fn loose_facts(path: &str, finishing: bool) -> Option<(i64, bool)> {
    let file = std::path::PathBuf::from(path);
    let look = file.clone();
    crate::files::within(&file, crate::files::LOOK_WAIT, move || {
        let size = loose_size(&look)?;
        // Inside the same look: a second one would only queue behind it.
        let arriving = finishing && written_lately(&look, now_secs());
        Some((size, arriving))
    })
    .flatten()
}

/// A lookup can outlast the player that started it. Keep the owner
/// across the wait, without holding the database lock while the drive wakes.
struct LooseRequest {
    path: String,
    profile: i64,
    uid: String,
}

impl LooseRequest {
    fn start(db: &Db, path: String) -> Result<Self, String> {
        let profile = crate::profiles::current();
        let conn = db.0.lock().map_err(to_string_err)?;
        if crate::profiles::current() != profile {
            return Err("The profile changed before playback progress could be accessed.".into());
        }
        let uid = conn
            .query_row("SELECT uid FROM profiles WHERE id = ?1", [profile], |r| r.get(0))
            .map_err(to_string_err)?;
        Ok(Self { path, profile, uid })
    }

    fn finish<T: Default>(
        &self,
        db: &Db,
        action: impl FnOnce(&rusqlite::Connection) -> rusqlite::Result<T>,
    ) -> Result<T, String> {
        let conn = db.0.lock().map_err(to_string_err)?;
        // SQLite may reuse a deleted profile's id. Ignore the late read
        // or save if the original person no longer owns that id.
        let exists: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM profiles WHERE id = ?1 AND uid = ?2)",
                params![self.profile, self.uid],
                |r| r.get(0),
            )
            .map_err(to_string_err)?;
        if !exists {
            return Ok(T::default());
        }
        crate::profiles::with(self.profile, || action(&conn)).map_err(to_string_err)
    }

    fn read(self, db: &Db, size: i64) -> Result<Option<Progress>, String> {
        self.finish(db, |conn| loose_progress(conn, &self.path, size))
    }

    fn save(
        self,
        db: &Db,
        size: i64,
        position: f64,
        duration: Option<f64>,
        completed: bool,
    ) -> Result<(), String> {
        self.finish(db, |conn| {
            store_loose(conn, &self.path, size, position, duration, completed, now_secs())?;
            // The library may have come to hold the file while it plays.
            crate::kept_places::take_path(conn, &self.path).map(|_| ())
        })
    }
}

/// The resume point of a video that is not in the library (schema 23).
#[tauri::command]
pub async fn get_loose_progress(
    app: tauri::AppHandle,
    path: String,
) -> Result<Option<Progress>, String> {
    let request = LooseRequest::start(&app.state::<Db>(), path)?;
    crate::jobs::off_main(move || {
        let Some((size, _)) = loose_facts(&request.path, false) else {
            return Ok(None);
        };
        request.read(&app.state::<Db>(), size)
    })
    .await
}

/// The current profile's rows for `path`, the newest first, however each was
/// written: the library may have `D:\/Films\a.mkv` (library.rs) where
/// "Open with" gave `D:\Films\a.mkv`.
fn loose_rows(conn: &rusqlite::Connection, path: &str) -> rusqlite::Result<Vec<i64>> {
    let name = crate::library::name_here(path);
    let wanted = crate::library::comparable_here(path);
    let mut stmt = conn.prepare_cached(
        "SELECT rowid, path FROM loose_playback
          WHERE profile_id = ?1
            AND (path = ?2 OR substr(path, -length(?3)) = ?3 COLLATE NOCASE)
          ORDER BY updated_at DESC, path = ?2 DESC, rowid DESC",
    )?;
    let kept = stmt.query_map(params![crate::profiles::current(), path, name], |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
    })?;
    let mut rows = Vec::new();
    for one in kept {
        let (row, written) = one?;
        if written == path || crate::library::comparable_here(&written) == wanted {
            rows.push(row);
        }
    }
    Ok(rows)
}

pub(crate) fn loose_progress(
    conn: &rusqlite::Connection,
    path: &str,
    size: i64,
) -> rusqlite::Result<Option<Progress>> {
    conn.query_row(
        "SELECT position_secs, duration_secs, completed FROM loose_playback
          WHERE path = ?1 AND size = ?2 AND profile_id = ?3",
        params![path, size, crate::profiles::current()],
        |r| {
            Ok(Progress {
                position_secs: r.get(0)?,
                duration_secs: r.get(1)?,
                completed: r.get::<_, i64>(2)? != 0,
                fraction: None,
                kept_size: None,
            })
        },
    )
    .map(Some)
    .or_else(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => Ok(None),
        other => Err(other),
    })
}

/// A place kept by path, for a library file's bytes ([`kept_for`]).
#[derive(Clone, Copy)]
pub(crate) struct Kept {
    pub position_secs: f64,
    pub duration_secs: Option<f64>,
    pub completed: bool,
    pub updated_at: i64,
    pub size: i64,
}

/// The place kept by its path for a library file: it was watched through "Open with" while the library did not know it as its
/// own (GitHub #88), or before its folder was added.
///
/// Only for the bytes the library knows, by the size the scan stored, which is
/// counted as `loose_size` counts it. The drive is not asked: a page that
/// waited for a sleeping one made Play's own look at the same file fail
/// (`files::within`), and the film was refused or started over (R271-07).
/// Whether the file has changed since the scan is seen as it is opened, in the
/// look that is made then (`disc::disc_source`). Android opens without one, so
/// there nothing is offered.
pub(crate) fn kept_for(conn: &rusqlite::Connection, file_id: i64) -> rusqlite::Result<Option<Kept>> {
    if cfg!(target_os = "android") {
        return Ok(None);
    }
    let Some((path, size)) = path_and_size(conn, file_id)? else { return Ok(None) };
    Ok(KeptPlaces::read(conn, Some(size))?.of(&path, size))
}

fn path_and_size(conn: &rusqlite::Connection, file_id: i64) -> rusqlite::Result<Option<(String, i64)>> {
    conn.prepare_cached("SELECT path, size_bytes FROM media_files WHERE id = ?1")?
        .query_row([file_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()
}

/// The current profile's places kept by path, read once: of one size, or all of
/// them where many files are looked at.
pub(crate) struct KeptPlaces(std::collections::HashMap<i64, Vec<(String, Kept)>>);

impl KeptPlaces {
    pub(crate) fn read(conn: &rusqlite::Connection, size: Option<i64>) -> rusqlite::Result<Self> {
        let mut stmt = conn.prepare_cached(
            "SELECT path, position_secs, duration_secs, completed, updated_at, size FROM loose_playback
              WHERE profile_id = ?1 AND (?2 IS NULL OR size = ?2)
              ORDER BY updated_at DESC, rowid DESC",
        )?;
        let mut rows = stmt.query(params![crate::profiles::current(), size])?;
        let mut by_size = std::collections::HashMap::<_, Vec<_>>::new();
        while let Some(r) = rows.next()? {
            let kept = Kept {
                position_secs: r.get(1)?,
                duration_secs: r.get(2)?,
                completed: r.get::<_, i64>(3)? != 0,
                updated_at: r.get(4)?,
                size: r.get(5)?,
            };
            by_size.entry(kept.size).or_default().push((r.get(0)?, kept));
        }
        Ok(Self(by_size))
    }

    /// [`kept_for`] for one of many files.
    pub(crate) fn of_file(&self, conn: &rusqlite::Connection, file_id: i64) -> rusqlite::Result<Option<Kept>> {
        Ok(path_and_size(conn, file_id)?.and_then(|(path, size)| self.of(&path, size)))
    }

    /// The place of the file at `path`, the latest first, however the path was
    /// written ([`loose_rows`]); of two as late, the one written the same.
    pub(crate) fn of(&self, path: &str, size: i64) -> Option<Kept> {
        let places = self.0.get(&size)?;
        // A share's address off Windows is written one way only.
        let wanted = crate::library::name_here(path).map(|_| crate::library::comparable_here(path));
        let first = places
            .iter()
            .position(|(p, _)| p == path || wanted.as_ref().is_some_and(|w| *w == crate::library::comparable_here(p)))?;
        let at = places[first].1.updated_at;
        let same = places.iter().position(|(p, k)| p == path && k.updated_at == at);
        Some(places[same.unwrap_or(first)].1)
    }
}

/// A library file was put back to "not watched": the place kept for it by its
/// path goes too, or the next play would resume there.
pub(crate) fn forget_loose(conn: &rusqlite::Connection, file_id: i64) -> rusqlite::Result<usize> {
    let path: Option<String> = conn
        .query_row("SELECT path FROM media_files WHERE id = ?1", [file_id], |r| r.get(0))
        .optional()?;
    let Some(path) = path else { return Ok(0) };
    let mut gone = 0;
    for row in loose_rows(conn, &path)? {
        gone += conn.execute(
            "DELETE FROM loose_playback WHERE rowid = ?1 AND profile_id = ?2",
            [row, crate::profiles::current()],
        )?;
    }
    Ok(gone)
}

/// Store the resume point of a video that is not in the library. Finished by
/// the same rule as a library file's; nothing is sent to SIMKL or Trakt, as
/// nothing says what the video is.
///
/// Off the window's thread (`loose_facts`). Its order with what follows does
/// not matter as a library save's does: Home shows these only for a file the
/// library took in while it played, and then at its next look.
#[tauri::command]
pub async fn save_loose_progress(
    app: tauri::AppHandle,
    path: String,
    position_secs: f64,
    duration_secs: Option<f64>,
) -> Result<(), String> {
    let request = LooseRequest::start(&app.state::<Db>(), path)?;
    crate::jobs::off_main(move || {
        let finishing = is_complete(position_secs, duration_secs, None);
        let Some((size, arriving)) = loose_facts(&request.path, finishing) else {
            return Ok(());
        };
        request.save(&app.state::<Db>(), size, position_secs, duration_secs, finishing && !arriving)
    })
    .await
}

pub(crate) fn store_loose(
    conn: &rusqlite::Connection,
    path: &str,
    size: i64,
    position_secs: f64,
    duration_secs: Option<f64>,
    completed: bool,
    now: i64,
) -> rusqlite::Result<()> {
    // Saved every few seconds while playing: only a new row can push the
    // table past its size, so only then is it pruned.
    let known = conn
        .query_row(
            "SELECT 1 FROM loose_playback WHERE path = ?1 AND size = ?2 AND profile_id = ?3",
            params![path, size, crate::profiles::current()],
            |_| Ok(()),
        )
        .optional()?
        .is_some();
    conn.execute(
        "INSERT INTO loose_playback (path, size, position_secs, duration_secs, completed, updated_at, profile_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(profile_id, path, size) DO UPDATE SET
            position_secs = excluded.position_secs,
            duration_secs = excluded.duration_secs,
            completed     = excluded.completed,
            updated_at    = excluded.updated_at",
        params![path, size, position_secs, duration_secs, completed as i64, now, crate::profiles::current()],
    )?;
    if known {
        return Ok(());
    }
    conn.execute(
        "DELETE FROM loose_playback WHERE profile_id = ?2 AND rowid NOT IN
            (SELECT rowid FROM loose_playback WHERE profile_id = ?2
              ORDER BY updated_at DESC, rowid DESC LIMIT ?1)",
        params![LOOSE_KEEP, crate::profiles::current()],
    )?;
    Ok(())
}

/// Shared projection for a Continue Watching card, so the two sources — a
/// part-watched file and the next episode to start — cannot drift into
/// describing the same card differently.
///
/// It starts at `media_files` and *left* joins `playback_state`, because a
/// next-up episode has no playback row at all. The cached image is looked up for
/// the same URL the COALESCE picked, not by a second COALESCE over the cache:
/// those could disagree and show the backdrop where the episode still belongs.
const CONTINUE_SELECT: &str = "
    SELECT m.id, m.path, t.id, t.title, t.kind,
           m.parsed_season, m.parsed_episode, e.name,
           COALESCE(p.position_secs, 0), p.duration_secs,
           COALESCE(e.still_url, t.backdrop_url, t.poster_url),
           COALESCE(p.updated_at, 0),
           COALESCE(
             (SELECT :art || a.local_path FROM artwork_cache a
               WHERE a.url = e.still_url AND a.local_path <> ''),
             -- With no still, the title's picture: one beside the files first.
             CASE WHEN e.still_url IS NULL THEN COALESCE(
               (SELECT :art || l.local_path FROM local_art l
                 WHERE l.title_id = t.id AND l.kind = 'backdrop'),
               (SELECT :art || a.local_path FROM artwork_cache a
                 WHERE a.url = t.backdrop_url AND a.local_path <> ''),
               (SELECT :art || l.local_path FROM local_art l
                 WHERE l.title_id = t.id AND l.kind = 'poster'),
               (SELECT :art || a.local_path FROM artwork_cache a
                 WHERE a.url = t.poster_url AND a.local_path <> '')) END),
           p.fraction
      FROM media_files m
      JOIN titles t ON t.id = m.title_id
      LEFT JOIN playback_state p ON p.file_id = m.id AND p.profile_id = :profile
      LEFT JOIN episodes e ON e.title_id = m.title_id
                          AND e.season  = m.parsed_season
                          AND e.episode = m.parsed_episode";

fn map_continue(r: &rusqlite::Row) -> rusqlite::Result<ContinueItem> {
    Ok(ContinueItem {
        file_id: r.get(0)?,
        path: r.get(1)?,
        title_id: r.get(2)?,
        title: r.get(3)?,
        kind: r.get(4)?,
        season: r.get(5)?,
        episode: r.get(6)?,
        episode_name: r.get(7)?,
        position_secs: r.get(8)?,
        duration_secs: r.get(9)?,
        image_url: r.get(10)?,
        updated_at: r.get(11)?,
        image_path: r.get(12)?,
        fraction: r.get(13)?,
        // Set by the caller: the projection cannot tell which branch asked.
        is_next_up: false,
        video_dir: None,
    })
}

/// Season and episode packed into one sortable integer.
///
/// SQLite has no lexicographic comparison over two columns, and the alternative
/// — `season > ? OR (season = ? AND episode > ?)` — cannot be wrapped in `MAX()`.
/// One encoder and one decoder, so the two halves cannot disagree about the
/// multiplier. No episode numbering comes anywhere near five digits.
const EPISODE_KEY_BASE: i64 = 100_000;

fn decode_episode_key(key: i64) -> (i64, i64) {
    (key / EPISODE_KEY_BASE, key % EPISODE_KEY_BASE)
}

#[cfg(test)]
fn encode_episode_key(season: i64, episode: i64) -> i64 {
    season * EPISODE_KEY_BASE + episode
}

/// The furthest-watched episode of every series with any watch history, and
/// when that series was last touched.
///
/// `MAX(updated_at)` is deliberately the most recent activity on the *show*
/// rather than the timestamp of the furthest episode. It is only used to order
/// the rail, and "what did I last watch" is the question the rail answers.
pub(crate) fn last_watched_per_series(conn: &rusqlite::Connection) -> Result<Vec<(i64, i64, i64)>, String> {
    let mut stmt = conn
        .prepare(
            concat!("SELECT m.title_id,
                    -- The last episode a file covers: after finishing S01E01E02,
                    -- the next episode is E03, not E02 again.
                    MAX(m.parsed_season * :base + COALESCE(m.parsed_episode_last, m.parsed_episode)),
                    MAX(p.updated_at)
               FROM playback_state p
               JOIN media_files m ON m.id = p.file_id
              WHERE p.profile_id = :profile
                AND ", crate::profiles::folder_allowed!(":profile"), "
                AND p.completed = 1
                AND m.missing = 0
                AND m.title_id IS NOT NULL
                AND m.parsed_season  IS NOT NULL
                AND m.parsed_episode IS NOT NULL
              GROUP BY m.title_id"),
        )
        .map_err(to_string_err)?;

    let rows = stmt
        .query_map(named_params! { ":base": EPISODE_KEY_BASE, ":profile": crate::profiles::current() }, |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .map_err(to_string_err)?;

    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(to_string_err)
}

/// What to watch next, most recent activity first.
///
/// Two sources, one card per show:
///
///  1. A file you are part-way through. Unchanged behaviour.
///  2. For a series you have finished an episode of and started nothing since,
///     the next episode the library actually holds.
///
/// Without (2) a show vanishes from Home the moment an episode finishes, which
/// is exactly the point at which you want it offered. The merge happens here
/// rather than in SQL: a single query covering both would be unreadable, and
/// (1) is the tested one.
#[tauri::command]
pub fn continue_watching(
    app: tauri::AppHandle,
    db: tauri::State<Db>,
    limit: i64,
) -> Result<Vec<ContinueItem>, String> {
    let art = path_prefix(&app)?;
    let conn = db.0.lock().map_err(to_string_err)?;
    continue_list(&conn, &art, limit)
}

/// [`continue_watching`] without the app: `art` is the artwork folder.
pub(crate) fn continue_list(
    conn: &rusqlite::Connection,
    art: &str,
    limit: i64,
) -> Result<Vec<ContinueItem>, String> {

    // ---- 1. part-watched files ------------------------------------------
    let mut items: Vec<ContinueItem> = {
        let allowed = crate::profiles::folder_allowed!(":profile");
        let sql = format!(
            "{CONTINUE_SELECT}
              WHERE p.profile_id = :profile
                AND p.completed = 0
                AND (p.position_secs >= :min OR p.fraction IS NOT NULL)
                AND {allowed}
                AND m.missing = 0
              -- Copies of one episode share a timestamp (see `history`); the
              -- one that was actually played knows its length, so it wins.
              ORDER BY p.updated_at DESC, (p.duration_secs IS NULL)"
        );
        let mut stmt = conn.prepare(&sql).map_err(to_string_err)?;
        let rows = stmt
            .query_map(
                named_params! { ":art": &art, ":min": MIN_RESUME_SECS, ":profile": crate::profiles::current() },
                map_continue,
            )
            .map_err(to_string_err)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(to_string_err)?
    };

    // One card per show. Starting three episodes of the same series produced
    // three cards for it, which pushed everything else off the rail.
    let mut seen: HashSet<i64> = HashSet::new();
    items.retain(|item| seen.insert(item.title_id));

    // ---- 2. the next episode of a show with nothing in progress ----------
    let mut hydrate = conn
        .prepare(&format!("{CONTINUE_SELECT} WHERE m.id = :file_id"))
        .map_err(to_string_err)?;

    for (title_id, last_key, last_at) in last_watched_per_series(conn)? {
        // A show already offering a part-watched file does not also need its
        // next episode — that is the same show twice.
        if seen.contains(&title_id) {
            continue;
        }

        let (season, episode) = decode_episode_key(last_key);
        // Anything already in progress belongs to branch 1 and was skipped
        // above, so in practice this returns an episode not yet started — but
        // the "not finished" rule also picks up one abandoned inside the first
        // 30 seconds, which branch 1 filters out and which is genuinely next.
        let Some(next) = adjacent_from(conn, title_id, season, episode, true, true)? else {
            continue;
        };

        let mut item = hydrate
            .query_row(
                named_params! { ":art": &art, ":file_id": next.file_id, ":profile": crate::profiles::current() },
                map_continue,
            )
            .map_err(to_string_err)?;

        item.is_next_up = true;
        // The file itself has never been played, so its own timestamp is zero.
        // The show's last activity is what this card should be ordered by.
        item.updated_at = last_at;
        seen.insert(title_id);
        items.push(item);
    }

    hide_dismissed(conn, &mut items)?;
    // Videos (`videos.rs`): part-watched ones, one card per folder.
    let frames = crate::videos::frames_in(std::path::Path::new(art));
    items.extend(crate::videos::continue_items(conn, &frames, MIN_RESUME_SECS)?);
    items.sort_by_key(|item| std::cmp::Reverse(item.updated_at));
    items.truncate(limit.max(0) as usize);
    Ok(items)
}

/// Drop the cards for titles taken out of Continue Watching by hand, unless
/// something has been watched since.
///
/// Compared against the card's own activity time, which for a "Next episode"
/// card is the show's latest activity — so playing any episode of the show
/// again brings it back, and nothing else does.
pub(crate) fn hide_dismissed(
    conn: &rusqlite::Connection,
    items: &mut Vec<ContinueItem>,
) -> Result<(), String> {
    let mut stmt = conn
        .prepare("SELECT dismissed_at FROM continue_dismissed WHERE title_id = ?1 AND profile_id = ?2")
        .map_err(to_string_err)?;
    let mut keep = Vec::with_capacity(items.len());
    for item in items.drain(..) {
        let dismissed: Option<i64> = stmt
            .query_row(params![item.title_id, crate::profiles::current()], |r| r.get(0))
            .map(Some)
            .or_else(|e| match e {
                rusqlite::Error::QueryReturnedNoRows => Ok(None),
                other => Err(to_string_err(other)),
            })?;
        if dismissed.is_none_or(|at| item.updated_at > at) {
            keep.push(item);
        }
    }
    *items = keep;
    Ok(())
}

/// Take a title out of Continue Watching until it is watched again.
///
/// Deliberately not the same as forgetting progress, which is what "Remove"
/// used to do: that could not remove a "Next episode" card at all, and turned a
/// part-watched card into one. The resume point is kept, so opening the episode
/// later still continues where it was.
#[tauri::command]
pub fn dismiss_continue(db: tauri::State<Db>, title_id: i64) -> Result<(), String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    dismiss(&conn, title_id, now_secs())
}

pub(crate) fn dismiss(conn: &rusqlite::Connection, title_id: i64, at: i64) -> Result<(), String> {
    conn.execute(
        "INSERT INTO continue_dismissed (title_id, dismissed_at, profile_id) VALUES (?1, ?2, ?3)
         ON CONFLICT(profile_id, title_id) DO UPDATE SET dismissed_at = excluded.dismissed_at",
        params![title_id, at, crate::profiles::current()],
    )
    .map_err(to_string_err)?;
    Ok(())
}

/// The episode either side of a given (season, episode) within one title.
///
/// Gaps in the library are skipped rather than stopping: if you own E01 and E03,
/// E03 is what follows E01. The two directions are one query with the comparison
/// and the sort flipped, so they can never disagree about the ordering — a
/// separate "previous" query would be the obvious place for them to drift.
///
/// This is the shared core: the player's previous/next buttons reach it through
/// `adjacent_episode` with a file id, and Continue Watching reaches it directly
/// with the furthest-watched position of a show. One ordering, three callers.
///
/// `unwatched_only` restricts the answer to an episode that has not been
/// finished. Deliberately "not completed" rather than "never started": an
/// episode you are ten minutes into is the next one to watch, and testing for
/// the absence of a playback row would skip straight past it to the one after.
fn adjacent_from(
    conn: &rusqlite::Connection,
    title_id: i64,
    season: i64,
    episode: i64,
    forward: bool,
    unwatched_only: bool,
) -> Result<Option<EpisodeRef>, String> {
    // Interpolated rather than bound because they are operators and sort
    // keywords, not values — all three come from the arguments, never from input.
    let (cmp, order) = if forward { (">", "ASC") } else { ("<", "DESC") };
    let allowed = crate::profiles::folder_allowed!("?4");
    let unwatched = if unwatched_only {
        "AND NOT EXISTS (SELECT 1 FROM playback_state ps
                          WHERE ps.file_id = m.id AND ps.profile_id = ?4 AND ps.completed = 1)"
    } else {
        ""
    };

    conn.query_row(
        &format!(
            "SELECT m.id, m.path, m.parsed_season, m.parsed_episode, e.name, t.title
               FROM media_files m
               JOIN titles t ON t.id = m.title_id
               LEFT JOIN episodes e ON e.title_id = m.title_id
                                   AND e.season  = m.parsed_season
                                   AND e.episode = m.parsed_episode
              WHERE m.title_id = ?1
                AND m.missing = 0
                AND (m.parsed_season {cmp} ?2
                     OR (m.parsed_season = ?2 AND m.parsed_episode {cmp} ?3))
                AND {allowed}
                {unwatched}
              ORDER BY m.parsed_season {order}, m.parsed_episode {order}
              LIMIT 1"
        ),
        params![title_id, season, episode, crate::profiles::current()],
        |r| {
            Ok(EpisodeRef {
                file_id: r.get(0)?,
                path: r.get(1)?,
                season: r.get(2)?,
                episode: r.get(3)?,
                name: r.get(4)?,
                title: r.get(5)?,
                video: false,
            })
        },
    )
    .map(Some)
    .or_else(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => Ok(None),
        other => Err(to_string_err(other)),
    })
}

/// The episode either side of the one backing `file_id`.
pub(crate) fn adjacent_episode(
    conn: &rusqlite::Connection,
    file_id: i64,
    forward: bool,
) -> Result<Option<EpisodeRef>, String> {
    // A video steps through its own folder (`videos.rs`), as an episode
    // through its season.
    if crate::videos::is_video(conn, file_id) {
        return crate::videos::adjacent(conn, file_id, forward);
    }
    let current: Option<(i64, i64, i64, i64)> = conn
        .query_row(
            "SELECT title_id, parsed_season, parsed_episode,
                    COALESCE(parsed_episode_last, parsed_episode)
               FROM media_files WHERE id = ?1",
            params![file_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .ok();

    let Some((title_id, season, first, last)) = current else {
        return Ok(None);
    };

    // A file holding E01–E02 is followed by E03 and preceded by E00: step from
    // the end of its range going forward, from the start going back.
    let episode = if forward { last } else { first };
    adjacent_from(conn, title_id, season, episode, forward, false)
}

/// The first episode of a series worth playing: where you left off, else the
/// earliest one not yet seen, else the very first the library holds.
///
/// Pressing Play on a show is a different question from opening it, and the
/// answer must never be "whichever file happens to be biggest" — which is what
/// falling through to the movie path used to give.
#[tauri::command]
pub fn first_unwatched_episode(
    db: tauri::State<Db>,
    title_id: i64,
) -> Result<Option<EpisodeRef>, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    first_unwatched(&conn, title_id)
}

/// [`first_unwatched_episode`] on a connection.
pub(crate) fn first_unwatched(conn: &rusqlite::Connection, title_id: i64) -> Result<Option<EpisodeRef>, String> {
    // Season 0 is Specials and sorts first, so anchor below every real value
    // rather than at zero — otherwise a show whose only unseen episode is a
    // special would look finished.
    if let Some(unwatched) = adjacent_from(conn, title_id, -1, -1, true, true)? {
        return Ok(Some(unwatched));
    }

    // Everything has been seen. Offering the first episode is a better answer
    // than offering nothing: re-watching from the start is a real intention,
    // and it is the one the Play button can serve without guessing.
    adjacent_from(conn, title_id, -1, -1, true, false)
}

#[tauri::command]
pub fn next_episode(db: tauri::State<Db>, file_id: i64) -> Result<Option<EpisodeRef>, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    adjacent_episode(&conn, file_id, true)
}

#[tauri::command]
pub fn previous_episode(db: tauri::State<Db>, file_id: i64) -> Result<Option<EpisodeRef>, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    adjacent_episode(&conn, file_id, false)
}

#[tauri::command]
pub fn get_title_prefs(db: tauri::State<Db>, title_id: i64) -> Result<TitlePrefs, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    title_prefs_of(&conn, title_id)
}

pub(crate) fn title_prefs_of(conn: &rusqlite::Connection, title_id: i64) -> Result<TitlePrefs, String> {
    conn.query_row(
        "SELECT audio_lang, sub_lang, sub_enabled, sub2_lang FROM title_prefs WHERE title_id = ?1 AND profile_id = ?2",
        params![title_id, crate::profiles::current()],
        |r| {
            Ok(TitlePrefs {
                audio_lang: r.get(0)?,
                sub_lang: r.get(1)?,
                sub_enabled: r.get::<_, i64>(2)? != 0,
                sub2_lang: r.get(3)?,
                chosen: true,
            })
        },
    )
    .or_else(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => Ok(TitlePrefs {
            audio_lang: None,
            sub_lang: None,
            sub_enabled: true,
            sub2_lang: None,
            chosen: false,
        }),
        other => Err(to_string_err(other)),
    })
}

#[tauri::command]
pub fn set_title_prefs(
    db: tauri::State<Db>,
    title_id: i64,
    prefs: TitlePrefs,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    store_title_prefs(&conn, title_id, &prefs)
}

pub(crate) fn store_title_prefs(conn: &rusqlite::Connection, title_id: i64, prefs: &TitlePrefs) -> Result<(), String> {
    conn.execute(
        "INSERT INTO title_prefs (title_id, audio_lang, sub_lang, sub_enabled, sub2_lang, updated_at, profile_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(profile_id, title_id) DO UPDATE SET
            audio_lang  = excluded.audio_lang,
            sub_lang    = excluded.sub_lang,
            sub_enabled = excluded.sub_enabled,
            sub2_lang   = excluded.sub2_lang,
            updated_at  = excluded.updated_at",
        params![
            title_id,
            prefs.audio_lang,
            prefs.sub_lang,
            prefs.sub_enabled as i64,
            prefs.sub2_lang,
            now_secs(),
            crate::profiles::current()
        ],
    )
    .map_err(to_string_err)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{decode_episode_key, dismiss, encode_episode_key, hide_dismissed, is_complete};
    use super::{last_watched_per_series, loose_progress, store_loose, store_progress, LOOSE_KEEP};

    /// An episode kept unmatched (no title) and watched to the end is no
    /// show to continue: its empty title once failed the whole rail as
    /// "Invalid column type Null" (2026-11-01).
    #[test]
    fn a_watched_episode_without_a_title_is_no_show_to_continue() {
        let conn = loose_library();
        conn.execute_batch(
            "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'D:/TV', 'tv', 0);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                                      size_bytes, modified_at, first_seen_at, last_seen_at,
                                      match_status, parsed_season, parsed_episode)
             VALUES (1, 1, 'D:/TV/a.mkv', 'D:/TV', 'a.mkv', 'mkv', 1, 0, 0, 0,
                     'unmatched', 1, 1);",
        )
        .unwrap();
        store_progress(&conn, 1, 1400.0, Some(1500.0), true, 1).unwrap();
        assert_eq!(last_watched_per_series(&conn).unwrap(), vec![]);
    }

    /// A half-copied transport stream gives its cut length as the whole, so
    /// playing it to its end is no proof the film was seen; a file that writes
    /// its length down, or one near the film's length, is taken at its word.
    #[test]
    fn a_recording_under_half_the_film_is_not_watched() {
        let conn = loose_library();
        conn.execute_batch(
            "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'D:/F', 'movies', 0);
             INSERT INTO titles (id, kind, title, provider, provider_id, runtime_mins, fetched_at)
             VALUES (1, 'movie', 'A Film', 'tmdb', '1', 100, 0);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                                      size_bytes, modified_at, first_seen_at, last_seen_at,
                                      match_status, title_id)
             VALUES (1, 1, 'D:/F/a.TS', 'D:/F', 'a.TS', 'ts', 1, 0, 0, 0, 'matched', 1),
                    (2, 1, 'D:/F/b.mkv', 'D:/F', 'b.mkv', 'mkv', 1, 0, 0, 0, 'matched', 1);",
        )
        .unwrap();
        let watched = |id: i64| -> bool {
            conn.query_row("SELECT completed FROM playback_state WHERE file_id = ?1", [id], |r| r.get(0)).unwrap()
        };
        assert_eq!(super::short_of_runtime(&conn, 1, 2500.0).unwrap(), Some(6000.0));
        super::save(&conn, 1, 2500.0, Some(2500.0), None, 1).unwrap();
        assert!(!watched(1));
        assert_eq!(super::short_of_runtime(&conn, 2, 2500.0).unwrap(), None);
        super::save(&conn, 2, 2500.0, Some(2500.0), None, 1).unwrap();
        assert!(watched(2));
        assert_eq!(super::short_of_runtime(&conn, 1, 5800.0).unwrap(), None);
        super::save(&conn, 1, 5800.0, Some(5800.0), None, 2).unwrap();
        assert!(watched(1));
    }

    /// A re-watch moves the position but keeps the ✓.
    #[test]
    fn a_rewatch_keeps_watched() {
        let conn = loose_library();
        conn.execute_batch(
            "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'D:/TV', 'tv', 0);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                                      size_bytes, modified_at, first_seen_at, last_seen_at)
             VALUES (1, 1, 'D:/TV/a.mkv', 'D:/TV', 'a.mkv', 'mkv', 1, 0, 0, 0);",
        )
        .unwrap();
        store_progress(&conn, 1, 1400.0, Some(1500.0), true, 1).unwrap();
        store_progress(&conn, 1, 16.0, Some(1500.0), false, 2).unwrap();
        let (position, completed): (f64, i64) = conn
            .query_row("SELECT position_secs, completed FROM playback_state WHERE file_id = 1", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!((position, completed), (16.0, 1));
    }

    /// The whole way through the player: a partial download ticked at its false
    /// end, the rest arrives, and the first save of the real file clears it. A
    /// better copy of the same length keeps it.
    #[test]
    fn playing_a_file_that_changed_size_decides_its_tick() {
        for (old, new, stays) in [(600.0, 5400.0, false), (5400.0, 5400.0, true)] {
            let conn = loose_library();
            conn.execute_batch(
                "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'D:/TV', 'tv', 0);
                 INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                                          size_bytes, modified_at, first_seen_at, last_seen_at)
                 VALUES (1, 1, 'D:/TV/a.mkv', 'D:/TV', 'a.mkv', 'mkv', 1, 0, 0, 0);",
            )
            .unwrap();
            store_progress(&conn, 1, old, Some(old), true, 1).unwrap();
            crate::history::file_changed_size(&conn, 1).unwrap();
            store_progress(&conn, 1, 30.0, Some(new), false, 2).unwrap();
            let completed: i64 = conn
                .query_row("SELECT completed FROM playback_state WHERE file_id = 1", [], |r| r.get(0))
                .unwrap();
            assert_eq!(completed == 1, stays, "{old} then {new}");
        }
    }

    fn loose_library() -> rusqlite::Connection {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::migrate(&conn).unwrap();
        conn
    }

    // Pause at the same boundary as a slow filesystem lookup: start the
    // request in one profile and finish it in another, without changing
    // the process-wide profile used by other tests.
    #[test]
    fn delayed_loose_read_and_save_belong_to_the_original_profile() {
        use crate::profiles::{add, with};
        let db = super::Db(std::sync::Mutex::new(loose_library()));
        let path = "Holiday.mkv";
        let a = {
            let conn = db.0.lock().unwrap();
            let a = add(&conn, "A", None, false).unwrap().id;
            with(a, || store_loose(&conn, path, 1000, 120.0, None, false, 1)).unwrap();
            with(1, || store_loose(&conn, path, 1000, 450.0, None, false, 1)).unwrap();
            a
        };
        let read = with(a, || super::LooseRequest::start(&db, path.into())).unwrap();
        let save = with(a, || super::LooseRequest::start(&db, path.into())).unwrap();
        let got = with(1, || read.read(&db, 1000)).unwrap().unwrap();
        with(1, || save.save(&db, 1000, 180.0, Some(900.0), false)).unwrap();
        let conn = db.0.lock().unwrap();
        let position = |id| with(id, || loose_progress(&conn, path, 1000).unwrap().unwrap().position_secs);
        assert_eq!((got.position_secs, position(a), position(1)), (120.0, 180.0, 450.0));
    }

    #[test]
    fn delayed_loose_saves_can_finish_in_reverse_order_across_profiles() {
        use crate::profiles::{add, with};
        let db = super::Db(std::sync::Mutex::new(loose_library()));
        let path = "Holiday.mkv";
        let a = add(&db.0.lock().unwrap(), "A", None, false).unwrap().id;
        let first = with(a, || super::LooseRequest::start(&db, path.into())).unwrap();
        let second = with(1, || super::LooseRequest::start(&db, path.into())).unwrap();
        with(1, || second.save(&db, 1000, 900.0, Some(900.0), true)).unwrap();
        with(1, || first.save(&db, 1000, 180.0, Some(900.0), false)).unwrap();
        let conn = db.0.lock().unwrap();
        let progress = |id| with(id, || loose_progress(&conn, path, 1000).unwrap().unwrap());
        assert_eq!(progress(a).position_secs, 180.0);
        assert!(progress(1).completed);
    }

    #[test]
    fn delayed_loose_requests_cannot_follow_a_reused_profile_id() {
        use crate::profiles::{add, delete_rows, with};
        let db = super::Db(std::sync::Mutex::new(loose_library()));
        let path = "Holiday.mkv";
        let a = add(&db.0.lock().unwrap(), "A", None, false).unwrap().id;
        let read = with(a, || super::LooseRequest::start(&db, path.into())).unwrap();
        let save = with(a, || super::LooseRequest::start(&db, path.into())).unwrap();
        {
            let conn = db.0.lock().unwrap();
            delete_rows(&conn, a).unwrap();
            let replacement = add(&conn, "B", None, false).unwrap().id;
            assert_eq!(a, replacement);
            with(replacement, || store_loose(&conn, path, 1000, 450.0, None, false, 1)).unwrap();
        }
        with(a, || {
            let got = read.read(&db, 1000).unwrap();
            save.save(&db, 1000, 180.0, None, false).unwrap();
            let conn = db.0.lock().unwrap();
            let kept = loose_progress(&conn, path, 1000).unwrap().unwrap();
            assert_eq!((got.map(|p| p.position_secs), kept.position_secs), (None, 450.0));
        });
    }

    /// A video outside the library resumes by path and size: the same name
    /// holding a different file starts again.
    #[test]
    fn a_loose_video_resumes_only_when_path_and_size_match() {
        let conn = loose_library();
        store_loose(&conn, "D:/Videos/Holiday.mkv", 1000, 600.0, Some(3600.0), false, 1).unwrap();
        let got = loose_progress(&conn, "D:/Videos/Holiday.mkv", 1000).unwrap().unwrap();
        assert_eq!(got.position_secs, 600.0);
        assert!(!got.completed);
        assert!(loose_progress(&conn, "D:/Videos/Holiday.mkv", 2000).unwrap().is_none());
        assert!(loose_progress(&conn, "D:/Videos/Other.mkv", 1000).unwrap().is_none());

        store_loose(&conn, "D:/Videos/Holiday.mkv", 1000, 3500.0, Some(3600.0), true, 2).unwrap();
        let got = loose_progress(&conn, "D:/Videos/Holiday.mkv", 1000).unwrap().unwrap();
        assert_eq!(got.position_secs, 3500.0);
        assert!(got.completed);
    }

    /// A library with one film, stored as `path`, of 1000 bytes.
    fn library_with(path: &str) -> rusqlite::Connection {
        let conn = loose_library();
        conn.execute_batch("INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'x', 'movies', 0);").unwrap();
        conn.execute(
            "INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                                      size_bytes, modified_at, first_seen_at, last_seen_at)
             VALUES (1, 1, ?1, 'x', 'a.mkv', 'mkv', 1000, 0, 0, 0)",
            [path],
        )
        .unwrap();
        conn
    }

    /// A film watched through "Open with" while the library did not know it by
    /// that path (GitHub #88): its place is found from the library's own
    /// writing, for the same bytes and the same profile only. No file is there
    /// to be looked at, and none is needed (R271-07).
    #[test]
    fn a_library_film_without_progress_has_the_place_kept_by_its_path() {
        for (stored, opened, elsewhere) in [
            (r"D:\/Films\A\a.mkv", r"D:\Films\A\a.mkv", r"D:\Films\B\a.mkv"),
            ("//mnt/films/A/a.mkv", "/mnt/films/A/a.mkv", "/mnt/Films/A/a.mkv"),
        ] {
            let conn = library_with(stored);
            store_loose(&conn, opened, 1000, 2400.0, Some(6000.0), false, 5).unwrap();
            store_loose(&conn, elsewhere, 1000, 60.0, Some(6000.0), false, 9).unwrap();
            let ours = cfg!(windows) != opened.starts_with('/');
            let at = |conn: &rusqlite::Connection| {
                super::progress(conn, 1).unwrap().map(|p| (p.position_secs, p.kept_size))
            };
            assert_eq!(at(&conn), ours.then_some((2400.0, Some(1000))), "{stored}");
            // Another profile's is not this one's, and other bytes are another film.
            let other = crate::profiles::add(&conn, "A", None, false).unwrap().id;
            assert_eq!(crate::profiles::with(other, || at(&conn)), None);
            conn.execute("UPDATE media_files SET size_bytes = 999", []).unwrap();
            assert_eq!(at(&conn), None);
            conn.execute("UPDATE media_files SET size_bytes = 1000", []).unwrap();
            // Nothing is written by reading it: no progress, nothing to send.
            for table in ["playback_state", "watch_history", "watch_outbox"] {
                let rows: i64 = conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0)).unwrap();
                assert_eq!(rows, 0, "{table}");
            }
            // Its own wins, also when it says finished.
            super::mark_watched(&conn, 1, true, 10).unwrap();
            let own = super::progress(&conn, 1).unwrap().unwrap();
            assert_eq!((own.position_secs, own.completed, own.kept_size), (0.0, true, None));
        }
    }

    /// Opened under two writings: the one watched last.
    #[test]
    fn the_newest_place_wins_between_two_writings() {
        let (one, two, stored) = if cfg!(windows) {
            (r"D:\Films\a.mkv", r"d:\films\a.mkv", r"D:\/Films\a.mkv")
        } else {
            ("/mnt/films/a.mkv", "///mnt/films/a.mkv", "//mnt/films/a.mkv")
        };
        for (first, then) in [(one, two), (two, one)] {
            let conn = library_with(stored);
            store_loose(&conn, first, 1000, 100.0, None, false, 5).unwrap();
            store_loose(&conn, then, 1000, 200.0, None, false, 6).unwrap();
            assert_eq!(super::progress(&conn, 1).unwrap().unwrap().position_secs, 200.0);
        }
    }

    /// Put back to "not watched", a library film starts at the start: the
    /// place kept by its path goes with its own. Other films keep theirs, and
    /// so do other profiles.
    #[test]
    fn unwatching_a_library_file_forgets_the_place_kept_by_its_path() {
        let (stored, opened) = if cfg!(windows) {
            (r"D:\/Films\a.mkv", r"D:\Films\a.mkv")
        } else {
            ("//mnt/films/a.mkv", "/mnt/films/a.mkv")
        };
        let conn = library_with(stored);
        let other = crate::profiles::add(&conn, "A", None, false).unwrap().id;
        store_loose(&conn, opened, 1000, 2400.0, None, false, 5).unwrap();
        store_loose(&conn, "D:/Videos/b.mkv", 1000, 300.0, None, false, 5).unwrap();
        crate::profiles::with(other, || store_loose(&conn, opened, 1000, 700.0, None, false, 5)).unwrap();

        super::mark_watched(&conn, 1, true, 10).unwrap();
        super::mark_watched(&conn, 1, false, 11).unwrap();
        assert!(super::progress(&conn, 1).unwrap().is_none());
        assert!(loose_progress(&conn, "D:/Videos/b.mkv", 1000).unwrap().is_some());
        let theirs = crate::profiles::with(other, || super::progress(&conn, 1)).unwrap();
        assert_eq!(theirs.unwrap().position_secs, 700.0);
    }

    /// Only the newest are kept, so the table cannot grow for ever.
    #[test]
    fn only_the_newest_loose_resume_points_are_kept() {
        let conn = loose_library();
        for i in 0..LOOSE_KEEP + 5 {
            store_loose(&conn, &format!("D:/V/{i}.mkv"), 1, 100.0, None, false, i).unwrap();
        }
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM loose_playback", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, LOOSE_KEEP);
        assert!(loose_progress(&conn, "D:/V/0.mkv", 1).unwrap().is_none());
        assert!(loose_progress(&conn, &format!("D:/V/{}.mkv", LOOSE_KEEP + 4), 1).unwrap().is_some());
    }
    use super::ContinueItem;

    fn card(title_id: i64, updated_at: i64, next_up: bool) -> ContinueItem {
        ContinueItem {
            file_id: title_id * 10,
            path: String::new(),
            title_id,
            title: String::new(),
            kind: "series".into(),
            season: Some(1),
            episode: Some(1),
            episode_name: None,
            position_secs: 0.0,
            duration_secs: None,
            fraction: None,
            image_url: None,
            image_path: None,
            updated_at,
            is_next_up: next_up,
            video_dir: None,
        }
    }

    fn library() -> rusqlite::Connection {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE continue_dismissed (title_id INTEGER NOT NULL, dismissed_at INTEGER NOT NULL,
                 profile_id INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (profile_id, title_id));",
        )
        .unwrap();
        conn
    }

    /// After a file holding E01–E02 comes E03, not E02 again; before E03 comes
    /// that same file.
    #[test]
    fn next_and_previous_step_over_a_double_episode_file() {
        let dir = std::env::temp_dir().join("pn-playback-double");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let conn = crate::db::open(&dir.join("library.db")).unwrap();
        conn.execute_batch(
            "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'C:/tv', 'tv', 0);
             INSERT INTO titles (id, kind, provider, provider_id, title, fetched_at)
                  VALUES (1, 'series', 'tmdb', '1', 'Show', 0);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                 size_bytes, modified_at, first_seen_at, last_seen_at, match_status, title_id,
                 parsed_season, parsed_episode, parsed_episode_last)
             VALUES (1, 1, 'e1e2', 'C:/tv', 'e1e2', 'mkv', 1, 0, 0, 0, 'matched', 1, 1, 1, 2),
                    (3, 1, 'e3',   'C:/tv', 'e3',   'mkv', 1, 0, 0, 0, 'matched', 1, 1, 3, NULL);",
        )
        .unwrap();
        let next = super::adjacent_episode(&conn, 1, true).unwrap().unwrap();
        assert_eq!(next.episode, 3);
        let prev = super::adjacent_episode(&conn, 3, false).unwrap().unwrap();
        assert_eq!(prev.file_id, 1);
    }

    /// The bug: Remove on a "Next episode" card came straight back, because
    /// there was no resume row for it to delete.
    #[test]
    fn a_removed_next_episode_card_stays_removed() {
        let conn = library();
        dismiss(&conn, 1, 500).unwrap();
        let mut items = vec![card(1, 400, true), card(2, 450, false)];
        hide_dismissed(&conn, &mut items).unwrap();
        assert_eq!(items.iter().map(|i| i.title_id).collect::<Vec<_>>(), vec![2]);
    }

    /// Watching the show again is what brings it back — and only that.
    #[test]
    fn watching_again_brings_it_back() {
        let conn = library();
        dismiss(&conn, 1, 500).unwrap();
        let mut items = vec![card(1, 501, false)];
        hide_dismissed(&conn, &mut items).unwrap();
        assert_eq!(items.len(), 1);
    }

    #[test]
    fn other_titles_are_untouched() {
        let conn = library();
        let mut items = vec![card(3, 10, false)];
        hide_dismissed(&conn, &mut items).unwrap();
        assert_eq!(items.len(), 1);
    }

    /// The case that was broken, with the mock fixture's numbers: a 24-minute
    /// episode whose credits start at 22:10 (92.4%). "Play next" at 22:15 used
    /// to leave it unwatched.
    #[test]
    fn inside_the_credits_counts_as_finished() {
        assert!(is_complete(1335.0, Some(1440.0), Some(1330.0)));
        assert!(!is_complete(1335.0, Some(1440.0), None), "without credits, 94% still rules");
    }

    #[test]
    fn before_the_credits_does_not() {
        assert!(!is_complete(1300.0, Some(1440.0), Some(1330.0)));
    }

    #[test]
    fn ninety_four_percent_still_counts_on_its_own() {
        assert!(is_complete(1360.0, Some(1440.0), None));
    }

    /// A preallocated download keeps its size and changes its mtime while it
    /// fills in; a finished file does neither.
    #[test]
    fn a_recently_written_file_counts_as_still_arriving() {
        let dir = std::env::temp_dir().join("pn-playback-arriving");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("episode.mkv");
        std::fs::write(&path, b"data").unwrap();
        let now = super::now_secs();
        let wait = std::time::Duration::from_secs(5);
        assert!(super::still_being_written(&path, now, wait), "written a moment ago");

        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
        std::fs::File::options().write(true).open(&path).unwrap().set_modified(old).unwrap();
        assert!(!super::still_being_written(&path, now, wait), "untouched for an hour");
    }

    /// Offline, or never there: nothing to hold back on.
    #[test]
    fn a_file_that_cannot_be_read_is_not_held_back() {
        let wait = std::time::Duration::from_secs(5);
        assert!(!super::still_being_written(std::path::Path::new(r"Z:\gone\x.mkv"), 0, wait));
    }

    /// A credits marker in the first half is a bad marker, not a short episode.
    #[test]
    fn an_implausibly_early_credits_start_is_ignored() {
        assert!(!is_complete(500.0, Some(1440.0), Some(400.0)));
    }

    #[test]
    fn nothing_counts_without_a_duration() {
        assert!(!is_complete(1335.0, None, Some(1330.0)));
        assert!(!is_complete(1335.0, Some(0.0), Some(1330.0)));
    }

    /// The encoder lives in SQL and the decoder in Rust, so the multiplier is
    /// written down twice and nothing but this test would notice them diverging.
    #[test]
    fn the_episode_key_survives_a_round_trip() {
        for (season, episode) in [(0, 1), (1, 1), (1, 24), (7, 9), (12, 100)] {
            assert_eq!(
                decode_episode_key(encode_episode_key(season, episode)),
                (season, episode)
            );
        }
    }

    /// Specials are season 0 and must sort before season 1, or a show whose
    /// only unseen episode is a special would look finished.
    #[test]
    fn specials_sort_before_the_first_season() {
        assert!(encode_episode_key(0, 99) < encode_episode_key(1, 1));
    }

    /// The whole point of packing: a later season always outranks an earlier
    /// one, however high the earlier season's episode numbers ran.
    #[test]
    fn a_later_season_always_outranks_a_high_episode_number() {
        assert!(encode_episode_key(2, 1) > encode_episode_key(1, 99));
    }
}
