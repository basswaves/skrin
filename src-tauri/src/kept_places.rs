//! A place kept by path becomes the library file's own.
//!
//! A video played through "Open with" while no library folder held it is kept
//! by its path and size (`loose_playback`, playback.rs). Once the library has
//! that very file, the place is written down as the file's own
//! (`playback_state`), so every list, every tick and the next episode know it
//! without asking a second table. Reading it in one place only is how the
//! title page and the lists came to disagree (R271-08).
//!
//! **When:** as Skrin starts, after a scan, when files are matched (through
//! `history::restore`), and at a save by path of a file the library has.
//!
//! **What is taken:** the same path however it is written, the same size, the
//! same profile, and for a child only in a folder it may see. The later of the
//! two places wins; a tick is never taken away.
//!
//! **Never queued for SIMKL or Trakt.** It is written into the watch history in
//! the same step, since a tick on the file alone would be told to them as
//! watched at the next minute played (`history::remember`).
//!
//! The row by path stays: it is how a place is known to be for these bytes
//! (`playback::progress`). "Not watched" by hand deletes both.

use crate::history::TitlesById;
use crate::playback::{kept_for, short_of_runtime, store_progress, Kept, KeptPlaces, MIN_RESUME_SECS};
use crate::profiles::{current, folder_allowed};
use rusqlite::{named_params, params, Connection, OptionalExtension};
use std::collections::HashMap;

/// A file that may take a place, for `:profile`: what can show one (a matched
/// file, or one in a Videos folder), where the profile may see it.
const MAY_TAKE: &str = concat!(
    "(m.title_id IS NOT NULL
      OR EXISTS (SELECT 1 FROM library_roots r WHERE r.id = m.root_id AND r.kind = 'videos'))
     AND ",
    folder_allowed!(":profile")
);

/// Every library file with a later place kept by its path takes it, for every
/// profile. Returns how many did.
pub fn take_all(conn: &Connection) -> rusqlite::Result<usize> {
    let mut taken = 0;
    for profile in crate::profiles::ids(conn)? {
        taken += crate::profiles::with(profile, || take_later(conn, None))?;
    }
    Ok(taken)
}

/// [`take_all`] where a failure must not stop what it follows: it is tried
/// again at the next start and the next scan.
pub fn take_all_or_say(conn: &Connection) {
    match take_all(conn) {
        Ok(0) => {}
        Ok(n) => crate::log!("playback: {n} places kept through \"Open with\" are now the library's"),
        Err(e) => crate::log!("playback: could not take the places kept through \"Open with\": {e}"),
    }
}

/// The library's files at `path`, for the current profile: a place was just
/// saved by that path.
pub fn take_path(conn: &Connection, path: &str) -> rusqlite::Result<usize> {
    take_later(conn, Some(path))
}

/// The same size is what narrows it down; the path is then compared as the
/// system compares paths (`kept_for`).
fn take_later(conn: &Connection, path: Option<&str>) -> rusqlite::Result<usize> {
    if cfg!(target_os = "android") {
        return Ok(0);
    }
    // Sizes first, in one pass over the library: joined in SQL, every place was
    // held against every file, seconds for a large library.
    let sizes: HashMap<i64, i64> = {
        let mut stmt = conn.prepare_cached(
            "SELECT size, MAX(updated_at) FROM loose_playback
              WHERE profile_id = ?1 AND (?2 IS NULL OR path = ?2)
                AND (completed = 1 OR position_secs >= ?3)
              GROUP BY size",
        )?;
        let rows = stmt.query_map(params![current(), path, MIN_RESUME_SECS], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    if sizes.is_empty() {
        return Ok(0);
    }
    let same_size: Vec<(i64, i64)> = {
        let mut stmt = conn.prepare_cached("SELECT id, size_bytes FROM media_files")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.filter(|r| r.as_ref().map_or(true, |(_, size)| sizes.contains_key(size)))
            .collect::<rusqlite::Result<_>>()?
    };
    let mut own = conn.prepare_cached(
        "SELECT updated_at FROM playback_state WHERE file_id = ?1 AND profile_id = ?2",
    )?;
    let mut files = Vec::new();
    for (id, size) in same_size {
        let at: Option<i64> = own.query_row([id, current()], |r| r.get(0)).optional()?;
        if at.is_none_or(|at| at < sizes[&size]) {
            files.push(id);
        }
    }
    take(conn, &files)
}

/// From this many files on, places and titles are read once for all of them.
const MANY: usize = 20;

/// Each of `files` takes the later place kept by its path, if there is one, for
/// the current profile.
pub fn take(conn: &Connection, files: &[i64]) -> rusqlite::Result<usize> {
    if cfg!(target_os = "android") {
        return Ok(0);
    }
    // Most files have none, and are only looked at.
    let mut with_place = Vec::new();
    let all = if files.len() > MANY { Some(KeptPlaces::read(conn, None)?) } else { None };
    for &file_id in files {
        let kept = match &all {
            Some(all) => all.of_file(conn, file_id)?,
            None => kept_for(conn, file_id)?,
        };
        with_place.extend(kept.map(|kept| (file_id, kept)));
    }
    if with_place.is_empty() {
        return Ok(0);
    }
    // This runs before the first picture, too, so many at once must be quick:
    // the titles read once, and one write to the disk instead of one each.
    let titles = if with_place.len() > MANY { Some(TitlesById::read(conn)?) } else { None };
    let own = conn.is_autocommit();
    if own {
        conn.execute_batch("BEGIN IMMEDIATE")?;
    }
    let taken = take_each(conn, &with_place, titles.as_ref());
    if own {
        // What was taken before one failed is whole, and is kept.
        if let Err(e) = conn.execute_batch("COMMIT") {
            let _ = conn.execute_batch("ROLLBACK");
            return Err(e);
        }
    }
    taken
}

/// Each place and its history together, or neither.
fn take_each(conn: &Connection, files: &[(i64, Kept)], titles: Option<&TitlesById>) -> rusqlite::Result<usize> {
    let mut taken = 0;
    for (file_id, kept) in files {
        conn.execute_batch("SAVEPOINT kept_place")?;
        let done = take_one(conn, *file_id, kept, titles);
        conn.execute_batch(match done {
            Ok(_) => "RELEASE kept_place",
            Err(_) => "ROLLBACK TO kept_place; RELEASE kept_place",
        })?;
        taken += done? as usize;
    }
    Ok(taken)
}

/// `kept` as read a moment ago. Had a later one been saved by path since, that
/// save took it (`take_path`), and here the later of the two still wins.
fn take_one(
    conn: &Connection,
    file_id: i64,
    kept: &Kept,
    titles: Option<&TitlesById>,
) -> rusqlite::Result<bool> {
    let may: bool = conn.query_row(
        &format!("SELECT EXISTS (SELECT 1 FROM media_files m WHERE m.id = :file AND {MAY_TAKE})"),
        named_params! { ":file": file_id, ":profile": current() },
        |r| r.get(0),
    )?;
    if !may {
        return Ok(false);
    }
    // What the history knows first: the later of the two is then the file's own.
    crate::history::restore_here(conn, &[file_id])?;
    let own: Option<(i64, bool)> = conn
        .query_row(
            "SELECT updated_at, completed FROM playback_state WHERE file_id = ?1 AND profile_id = ?2",
            [file_id, current()],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    match own {
        Some((at, ticked)) if at >= kept.updated_at => {
            // Taken before, and the file is now another title's or has got its
            // number: the tick goes along, or it would be sent as news.
            if ticked && kept.completed {
                crate::history::keep_ticks_here(conn, &[file_id])?;
            }
            return Ok(false);
        }
        _ => {}
    }
    // As a save of the library's own: a cut recording is not a film seen.
    let short = short_of_runtime(conn, file_id, kept.duration_secs.unwrap_or(0.0))?.is_some();
    let completed = kept.completed && !short;
    // A video opened and closed again is no place, and must not replace one.
    if !completed && kept.position_secs < MIN_RESUME_SECS {
        return Ok(false);
    }
    store_progress(conn, file_id, kept.position_secs, kept.duration_secs, completed, kept.updated_at)?;
    crate::history::remember_quietly(conn, file_id, titles)?;
    Ok(true)
}

#[cfg(all(test, not(target_os = "android")))]
#[path = "kept_places_tests.rs"]
mod tests;
