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
use std::sync::atomic::{AtomicI64, Ordering};

/// The tables that hold one person's state: each has a `profile_id`.
/// `playlist_items` belongs to its playlist, and through it to a profile.
pub const TABLES: [&str; 12] = [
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
];

/// The last profile used, in the household settings.
pub const LAST_KEY: &str = "profiles_last";

static CURRENT: AtomicI64 = AtomicI64::new(1);

thread_local! {
    /// A profile for this thread only, set by [`with`]: lets Move or a test
    /// write into one profile while the app stays in another.
    static HERE: Cell<Option<i64>> = const { Cell::new(None) };
}

/// The profile every per-profile query is for.
pub fn current() -> i64 {
    HERE.with(|h| h.get()).unwrap_or_else(|| CURRENT.load(Ordering::Relaxed))
}

/// Run `f` with `profile` as the current one on this thread only.
#[allow(dead_code)] // Move FORMAT 2 (worker B) and the tests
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
    let last = crate::settings::setting(conn, LAST_KEY).and_then(|v| v.parse::<i64>().ok());
    let id = match last {
        Some(id) if exists(conn, id).unwrap_or(false) => id,
        _ => conn
            .query_row("SELECT MIN(id) FROM profiles", [], |r| r.get::<_, Option<i64>>(0))
            .ok()
            .flatten()
            .unwrap_or(1),
    };
    CURRENT.store(id, Ordering::Relaxed);
}

pub fn set_current(conn: &Connection, id: i64) -> Result<(), String> {
    if !exists(conn, id).map_err(to_string_err)? {
        return Err(format!("No profile {id}"));
    }
    CURRENT.store(id, Ordering::Relaxed);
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
    if current() == id {
        load(conn);
        let now = CURRENT.load(Ordering::Relaxed);
        crate::settings::store(conn, LAST_KEY, &now.to_string())?;
    }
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
        conn.execute("UPDATE profiles SET is_child = ?2 WHERE id = ?1", params![id, child as i64])
            .map_err(to_string_err)?;
    }
    Ok(())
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
