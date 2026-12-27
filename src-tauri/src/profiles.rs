//! Profiles: one shared library with each person's own state on top
//! (notes on the design: DESIGN.md "Profiles").
//!
//! The current profile is one value here, default 1. Every query on a
//! per-profile table ([`TABLES`]) binds it as `profile_id = ?` — explicitly,
//! never through a view (views break the UPSERTs these tables use). A test
//! (`sql_guard`) reads every SQL string in `src-tauri/src` and fails when one
//! naming a per-profile table leaves `profile_id` out.
//!
//! One profile with no name is today's Skrin: no picker, no avatar.

use crate::library::Db;
use crate::util::{now_secs, to_string_err};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::cell::Cell;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};

/// The tables that hold one person's state: each has a `profile_id`.
/// `playlist_items` belongs to its playlist, and through it to a profile.
pub const TABLES: [&str; 13] = [
    "playback_state",
    "watch_history",
    "loose_playback",
    "continue_dismissed",
    "video_dismissed",
    "title_prefs",
    "video_prefs",
    "my_list",
    "playlists",
    "watch_outbox",
    "profile_settings",
    "watch_time",
    "subtitle_passed_over",
];

/// The last profile used, in the household settings.
pub const LAST_KEY: &str = "profiles_last";

static CURRENT: AtomicI64 = AtomicI64::new(1);

/// The library could not say who used Skrin last: [`CURRENT`] is then only the
/// first profile, perhaps a grown-up's, and the page asks who is watching.
static UNSURE: AtomicBool = AtomicBool::new(false);

thread_local! {
    /// A profile for this thread only, set by [`with`]: lets Move or a test
    /// write into one profile while the app stays in another.
    static HERE: Cell<Option<i64>> = const { Cell::new(None) };
}

/// The profile every per-profile query is for.
pub fn current() -> i64 {
    HERE.with(|h| h.get())
        .or_else(|| TASK.try_with(|p| *p).ok())
        .unwrap_or_else(|| CURRENT.load(Ordering::Relaxed))
}

tokio::task_local! {
    /// A profile for one async task, set by [`scoped`]: the background
    /// senders send each profile's rows with that profile's token while
    /// another profile is on screen (PROFILES.md §4). A thread-local would
    /// not do: a task moves between threads at every `.await`.
    static TASK: i64;
}

/// Run the future `f` with `profile` as the current one, for that task only.
pub async fn scoped<F: std::future::Future>(profile: i64, f: F) -> F::Output {
    TASK.scope(profile, f).await
}

/// Run `f` with `profile` as the current one on this thread only.
pub fn with<R>(profile: i64, f: impl FnOnce() -> R) -> R {
    let before = HERE.with(|h| h.replace(Some(profile)));
    struct Restore(Option<i64>);
    impl Drop for Restore {
        fn drop(&mut self) {
            HERE.with(|h| h.set(self.0));
        }
    }
    let _restore = Restore(before);
    f()
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Profile {
    pub id: i64,
    pub uid: String,
    pub name: String,
    pub colour: Option<i64>,
    pub is_child: bool,
    pub rating_ceiling: Option<String>,
    pub daily_minutes: Option<i64>,
    pub sort: i64,
    pub created_at: i64,
}

pub fn list(conn: &Connection) -> rusqlite::Result<Vec<Profile>> {
    let mut stmt = conn.prepare(
        "SELECT id, uid, name, colour, is_child, rating_ceiling, daily_minutes, sort, created_at
           FROM profiles ORDER BY sort, id",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Profile {
            id: r.get(0)?,
            uid: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
            name: r.get(2)?,
            colour: r.get(3)?,
            is_child: r.get::<_, i64>(4)? != 0,
            rating_ceiling: r.get(5)?,
            daily_minutes: r.get(6)?,
            sort: r.get(7)?,
            created_at: r.get(8)?,
        })
    })?;
    rows.collect()
}

/// Every profile's id.
pub fn ids(conn: &Connection) -> rusqlite::Result<Vec<i64>> {
    let mut stmt = conn.prepare("SELECT id FROM profiles ORDER BY id")?;
    let rows = stmt.query_map([], |r| r.get(0))?;
    rows.collect()
}

fn exists(conn: &Connection, id: i64) -> rusqlite::Result<bool> {
    conn.query_row("SELECT 1 FROM profiles WHERE id = ?1", [id], |_| Ok(()))
        .optional()
        .map(|r| r.is_some())
}

/// At start: the last profile used, when it is still there; else the first.
pub fn load(conn: &Connection) {
    match pick(conn) {
        Ok(id) => CURRENT.store(id, Ordering::Relaxed),
        Err(e) => {
            crate::log!("profiles: the last one used could not be read, so it will be asked: {e}");
            CURRENT.store(first(conn).unwrap_or(1), Ordering::Relaxed);
            UNSURE.store(true, Ordering::Relaxed);
        }
    }
}

/// Whether [`current`] is known to be who used Skrin last. Where the start could
/// not read it, it is read once more: the library may answer by now.
fn known(conn: &Connection) -> bool {
    if UNSURE.load(Ordering::Relaxed) {
        let Ok(id) = pick(conn) else { return false };
        CURRENT.store(id, Ordering::Relaxed);
        UNSURE.store(false, Ordering::Relaxed);
    }
    true
}

/// The profile to start in: the last one used, when it is still there; else the
/// first. A read that fails is an error, never "no last one".
fn pick(conn: &Connection) -> rusqlite::Result<i64> {
    let last = crate::settings::stored(conn, LAST_KEY)?.and_then(|v| v.trim().parse::<i64>().ok());
    match last {
        Some(id) if exists(conn, id)? => Ok(id),
        _ => first(conn),
    }
}

fn first(conn: &Connection) -> rusqlite::Result<i64> {
    conn.query_row("SELECT MIN(id) FROM profiles", [], |r| r.get::<_, Option<i64>>(0))
        .map(|id| id.unwrap_or(1))
}

pub fn set_current(conn: &Connection, id: i64) -> Result<(), String> {
    choose(conn, id)?;
    CURRENT.store(id, Ordering::Relaxed);
    UNSURE.store(false, Ordering::Relaxed);
    Ok(())
}

/// [`set_current`]'s rule without the switch itself: the profile must exist,
/// and it is remembered as the last one used (the shared cases call this).
pub(crate) fn choose(conn: &Connection, id: i64) -> Result<(), String> {
    if !exists(conn, id).map_err(to_string_err)? {
        return Err(format!("No profile {id}"));
    }
    crate::settings::store(conn, LAST_KEY, &id.to_string())
}

/// A random id that names the profile on other devices (Copy, Sync).
fn new_uid(conn: &Connection) -> rusqlite::Result<String> {
    conn.query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))
}

pub fn add(conn: &Connection, name: &str, colour: Option<i64>, is_child: bool) -> Result<Profile, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("A profile needs a name".into());
    }
    let taken: bool = conn
        .query_row("SELECT 1 FROM profiles WHERE name = ?1 COLLATE NOCASE", [name], |_| Ok(()))
        .optional()
        .map_err(to_string_err)?
        .is_some();
    if taken {
        return Err(format!("There is already a profile called {name}"));
    }
    let uid = new_uid(conn).map_err(to_string_err)?;
    conn.execute(
        "INSERT INTO profiles (uid, name, colour, is_child, sort, created_at)
         VALUES (?1, ?2, ?3, ?4, (SELECT COALESCE(MAX(sort), 0) + 1 FROM profiles), ?5)",
        params![uid, name, colour, is_child as i64, now_secs()],
    )
    .map_err(to_string_err)?;
    let id = conn.last_insert_rowid();
    if is_child {
        default_roots(conn, id).map_err(to_string_err)?;
    }
    list(conn)
        .map_err(to_string_err)?
        .into_iter()
        .find(|p| p.id == id)
        .ok_or_else(|| "The profile was not kept".into())
}

pub fn rename(conn: &Connection, id: i64, name: &str) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("A profile needs a name".into());
    }
    let n = conn
        .execute("UPDATE profiles SET name = ?2 WHERE id = ?1", params![id, name])
        .map_err(to_string_err)?;
    if n == 0 {
        return Err(format!("No profile {id}"));
    }
    Ok(())
}

/// Deletes a profile and everything that is only its own. The last profile
/// stays. Done table by table rather than trusting a cascade: two tables got
/// their `profile_id` by `ALTER TABLE`, which SQLite allows no foreign key.
pub fn delete(conn: &Connection, id: i64) -> Result<(), String> {
    delete_rows(conn, id)?;
    if current() == id {
        let now = after_delete(conn)?;
        CURRENT.store(now, Ordering::Relaxed);
    }
    Ok(())
}

/// After the current profile is deleted: the one to go on in, remembered as
/// the last one used.
pub(crate) fn after_delete(conn: &Connection) -> Result<i64, String> {
    // Its rows are gone already, and a person is there: the first will do.
    let now = pick(conn).or_else(|_| first(conn)).unwrap_or(1);
    crate::settings::store(conn, LAST_KEY, &now.to_string())?;
    Ok(now)
}

/// [`delete`] without the switch away from it: the profile's own rows go.
pub(crate) fn delete_rows(conn: &Connection, id: i64) -> Result<(), String> {
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM profiles", [], |r| r.get(0))
        .map_err(to_string_err)?;
    if !exists(conn, id).map_err(to_string_err)? {
        return Err(format!("No profile {id}"));
    }
    if count <= 1 {
        return Err("The last profile cannot be deleted".into());
    }
    let tx = conn.unchecked_transaction().map_err(to_string_err)?;
    // Through its playlists first: items name a playlist, not a profile.
    tx.execute(
        "DELETE FROM playlist_items WHERE playlist_id IN (SELECT id FROM playlists WHERE profile_id = ?1)",
        [id],
    )
    .map_err(to_string_err)?;
    for table in TABLES {
        tx.execute(&format!("DELETE FROM {table} WHERE profile_id = ?1"), [id])
            .map_err(to_string_err)?;
    }
    tx.execute("DELETE FROM profile_roots WHERE profile_id = ?1", [id])
        .map_err(to_string_err)?;
    tx.execute("DELETE FROM profiles WHERE id = ?1", [id]).map_err(to_string_err)?;
    tx.commit().map_err(to_string_err)?;
    Ok(())
}

#[tauri::command]
pub fn list_profiles(db: tauri::State<Db>) -> Result<Vec<Profile>, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    list(&conn).map_err(to_string_err)
}

#[tauri::command]
pub fn current_profile() -> i64 {
    current()
}

/// Whether the current profile is known to be the last one used. `false`: the
/// page asks who is watching, for a video Skrin was started for too.
#[tauri::command]
pub fn profile_known(db: tauri::State<Db>) -> Result<bool, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    Ok(known(&conn))
}

#[tauri::command]
pub fn set_current_profile(db: tauri::State<Db>, id: i64) -> Result<(), String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    set_current(&conn, id)
}

#[tauri::command]
pub fn add_profile(
    db: tauri::State<Db>,
    name: String,
    colour: Option<i64>,
    is_child: Option<bool>,
) -> Result<Profile, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    add(&conn, &name, colour, is_child.unwrap_or(false))
}

#[tauri::command]
pub fn rename_profile(db: tauri::State<Db>, id: i64, name: String) -> Result<(), String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    rename(&conn, id, &name)
}

/// A profile's colour and whether it is a child's; each left as it is when `None`.
pub fn update(conn: &Connection, id: i64, colour: Option<i64>, is_child: Option<bool>) -> Result<(), String> {
    if !exists(conn, id).map_err(to_string_err)? {
        return Err(format!("No profile {id}"));
    }
    if let Some(c) = colour {
        conn.execute("UPDATE profiles SET colour = ?2 WHERE id = ?1", params![id, c])
            .map_err(to_string_err)?;
    }
    if let Some(child) = is_child {
        let changed = conn
            .execute("UPDATE profiles SET is_child = ?2 WHERE id = ?1 AND is_child <> ?2", params![id, child as i64])
            .map_err(to_string_err)?;
        if child && changed > 0 && roots(conn, id).map_err(to_string_err)?.is_empty() {
            default_roots(conn, id).map_err(to_string_err)?;
        }
    }
    Ok(())
}

// ---- a child's rules (PROFILES.md §3) ------------------------------------------

/// SQL for a media_files row aliased as m. Filter before choosing a copy,
/// ranking episodes or limiting Continue Watching. An empty child list grants
/// nothing. Adults need no rows in profile_roots.
macro_rules! folder_allowed {
    ($profile:literal) => {
        concat!(
            "((SELECT is_child FROM profiles WHERE id = ", $profile, ") = 0 OR
              m.root_id IN (SELECT root_id FROM profile_roots WHERE profile_id = ", $profile, "))"
        )
    };
}
pub(crate) use folder_allowed;

/// One folder can only have one setting per child. Never silently give a
/// child a previously excluded folder when combining roots.
pub(crate) fn merge_roots(conn: &Connection, sources: &[i64], target: i64) -> Result<(), String> {
    for child in list(conn).map_err(to_string_err)?.into_iter().filter(|p| p.is_child) {
        let allowed = roots(conn, child.id).map_err(to_string_err)?;
        let count = sources.iter().filter(|id| allowed.contains(id)).count();
        if count == 0 {
            continue;
        }
        if count != sources.len() {
            return Err(format!(
                "{} can see only some of these folders. Keep them separate or give them the same setting in Profiles before merging.",
                child.name
            ));
        }
        conn.execute(
            "INSERT OR IGNORE INTO profile_roots (profile_id, root_id) VALUES (?1, ?2)",
            [child.id, target],
        ).map_err(to_string_err)?;
    }
    Ok(())
}

/// A child's folders when the profile is made: every film and show folder,
/// no Videos folder (home videos have no age rating).
fn default_roots(conn: &Connection, id: i64) -> rusqlite::Result<usize> {
    conn.execute(
        "INSERT OR IGNORE INTO profile_roots (profile_id, root_id)
         SELECT ?1, id FROM library_roots WHERE kind <> 'videos'",
        [id],
    )
}

/// The library folders a profile may see. Empty for a grown-up: no rule.
pub fn roots(conn: &Connection, id: i64) -> rusqlite::Result<Vec<i64>> {
    let mut stmt = conn.prepare("SELECT root_id FROM profile_roots WHERE profile_id = ?1 ORDER BY root_id")?;
    let rows = stmt.query_map([id], |r| r.get(0))?;
    rows.collect()
}

pub fn set_roots(conn: &Connection, id: i64, roots: &[i64]) -> Result<(), String> {
    if !exists(conn, id).map_err(to_string_err)? {
        return Err(format!("No profile {id}"));
    }
    // No transaction of its own: Move calls this inside one.
    conn.execute("DELETE FROM profile_roots WHERE profile_id = ?1", [id]).map_err(to_string_err)?;
    for root in roots {
        conn.execute(
            "INSERT OR IGNORE INTO profile_roots (profile_id, root_id)
             SELECT ?1, id FROM library_roots WHERE id = ?2",
            params![id, root],
        )
        .map_err(to_string_err)?;
    }
    Ok(())
}

/// A child's rating ceiling (the country's own label, `ageRating.ts`) and
/// minutes a day; `None` is no limit.
pub fn set_rules(conn: &Connection, id: i64, ceiling: Option<&str>, minutes: Option<i64>) -> Result<(), String> {
    let ceiling = ceiling.map(str::trim).filter(|c| !c.is_empty());
    let minutes = minutes.filter(|m| *m > 0);
    let n = conn
        .execute(
            "UPDATE profiles SET rating_ceiling = ?2, daily_minutes = ?3 WHERE id = ?1",
            params![id, ceiling, minutes],
        )
        .map_err(to_string_err)?;
    if n == 0 {
        return Err(format!("No profile {id}"));
    }
    Ok(())
}

#[tauri::command]
pub fn profile_roots(db: tauri::State<Db>, id: i64) -> Result<Vec<i64>, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    roots(&conn, id).map_err(to_string_err)
}

#[tauri::command]
pub fn set_profile_roots(db: tauri::State<Db>, id: i64, roots: Vec<i64>) -> Result<(), String> {
    let mut conn = db.0.lock().map_err(to_string_err)?;
    let tx = conn.transaction().map_err(to_string_err)?;
    set_roots(&tx, id, &roots)?;
    tx.commit().map_err(to_string_err)
}

#[tauri::command]
pub fn set_child_rules(
    db: tauri::State<Db>,
    id: i64,
    rating_ceiling: Option<String>,
    daily_minutes: Option<i64>,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    set_rules(&conn, id, rating_ceiling.as_deref(), daily_minutes)
}

// ---- daily watch time ----------------------------------------------------------

/// When the day changes: 04:00 local, so a late film is not cut at midnight.
const DAY_STARTS_SECS: i64 = 4 * 3600;
/// What the PIN gives on a day whose time is used up.
pub const EXTRA_SECS: f64 = 30.0 * 60.0;

/// The watch-time day for a moment: its local date, starting at 04:00.
/// `offset_secs` is local time minus UTC (the page's own clock knows it).
pub fn watch_day(utc_secs: i64, offset_secs: i64) -> String {
    crate::tracking::iso8601(utc_secs + offset_secs - DAY_STARTS_SECS)[..10].to_string()
}

#[derive(Debug, Serialize, PartialEq)]
pub struct WatchLeft {
    /// The profile's minutes a day; `None` when it has no limit.
    pub limit_mins: Option<i64>,
    /// Seconds left today (never below 0); `None` when there is no limit.
    pub left_secs: Option<f64>,
}

/// Seconds counted on a day (less any time the PIN gave).
fn used(conn: &Connection, profile: i64, day: &str) -> rusqlite::Result<f64> {
    conn.query_row(
        "SELECT COALESCE((SELECT secs FROM watch_time WHERE profile_id = ?1 AND day = ?2), 0)",
        params![profile, day],
        |r| r.get(0),
    )
}

pub fn watch_left(conn: &Connection, profile: i64, day: &str) -> rusqlite::Result<WatchLeft> {
    let limit: Option<i64> = conn
        .query_row("SELECT daily_minutes FROM profiles WHERE id = ?1 AND is_child = 1", [profile], |r| r.get(0))
        .optional()?
        .flatten()
        .filter(|m: &i64| *m > 0);
    let Some(limit) = limit else { return Ok(WatchLeft { limit_mins: None, left_secs: None }) };
    let left = (limit as f64 * 60.0 - used(conn, profile, day)?).max(0.0);
    Ok(WatchLeft { limit_mins: Some(limit), left_secs: Some(left) })
}

/// Count `secs` of playing on `day` (only for a profile with a limit; the
/// page counts only while a film plays, never paused or in menus).
pub fn add_watch(conn: &Connection, profile: i64, day: &str, secs: f64) -> rusqlite::Result<WatchLeft> {
    let now = watch_left(conn, profile, day)?;
    if now.limit_mins.is_some() && secs > 0.0 {
        conn.execute(
            "INSERT INTO watch_time (profile_id, day, secs) VALUES (?1, ?2, ?3)
             ON CONFLICT(profile_id, day) DO UPDATE SET secs = secs + excluded.secs",
            params![profile, day, secs.min(600.0)],
        )?;
        return watch_left(conn, profile, day);
    }
    Ok(now)
}

/// Thirty more minutes today, after the PIN.
pub fn extend_watch(conn: &Connection, profile: i64, day: &str) -> rusqlite::Result<WatchLeft> {
    let left = watch_left(conn, profile, day)?;
    if left.limit_mins.is_some() {
        // Used time goes down, so the limit stays what was chosen.
        let limit_secs = left.limit_mins.unwrap_or(0) as f64 * 60.0;
        let to = limit_secs - left.left_secs.unwrap_or(0.0) - EXTRA_SECS;
        conn.execute(
            "INSERT INTO watch_time (profile_id, day, secs) VALUES (?1, ?2, ?3)
             ON CONFLICT(profile_id, day) DO UPDATE SET secs = excluded.secs",
            params![profile, day, to],
        )?;
    }
    watch_left(conn, profile, day)
}

fn today(offset_min: i64) -> String {
    watch_day(now_secs(), offset_min * 60)
}

#[tauri::command]
pub fn watch_time_left(db: tauri::State<Db>, offset_min: i64) -> Result<WatchLeft, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    watch_left(&conn, current(), &today(offset_min)).map_err(to_string_err)
}

#[tauri::command]
pub fn watch_time_add(db: tauri::State<Db>, secs: f64, offset_min: i64) -> Result<WatchLeft, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    add_watch(&conn, current(), &today(offset_min), secs).map_err(to_string_err)
}

#[tauri::command]
pub fn watch_time_extend(db: tauri::State<Db>, offset_min: i64) -> Result<WatchLeft, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    extend_watch(&conn, current(), &today(offset_min)).map_err(to_string_err)
}

#[tauri::command]
pub fn update_profile(
    db: tauri::State<Db>,
    id: i64,
    colour: Option<i64>,
    is_child: Option<bool>,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    update(&conn, id, colour, is_child)
}

#[tauri::command]
pub fn delete_profile(db: tauri::State<Db>, id: i64) -> Result<(), String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    delete(&conn, id)
}

#[cfg(test)]
#[path = "profiles_tests.rs"]
mod tests;
