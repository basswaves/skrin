//! The household PIN (PROFILES.md §3): four digits that guard Settings, and
//! leaving a child's profile, once a child's profile exists. Made when the
//! first child's profile is made; a house without children never sees one.
//!
//! Kept as a salted hash in a file of its own in the data folder, sealed by
//! `secrets.rs` where the system can seal (DPAPI, Android's key store). A
//! file, not a setting, so that a forgotten PIN is reset at the computer by
//! deleting it (owner's answer 5) and so Move and Copy never carry it.
//! Five wrong tries → a 30 s wait, kept here in the running Skrin so a page
//! that reloads does not start the count again.

use crate::util::to_string_err;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The file's name in the data folder.
pub const FILE: &str = "household-pin";
/// Wrong tries before the wait.
pub const TRIES: u32 = 5;
/// The wait after them.
pub const WAIT: Duration = Duration::from_secs(30);
/// Rounds of the hash: slow enough to matter, quick on a TV box.
const ROUNDS: u32 = 20_000;

/// A PIN is four digits, nothing else.
pub fn valid(pin: &str) -> bool {
    pin.len() == 4 && pin.bytes().all(|b| b.is_ascii_digit())
}

fn hash(salt: &str, pin: &str) -> String {
    let mut h: [u8; 32] = Sha256::digest(format!("{salt}:{pin}").as_bytes()).into();
    for _ in 0..ROUNDS {
        let mut next = Sha256::new();
        next.update(h);
        next.update(salt.as_bytes());
        h = next.finalize().into();
    }
    h.iter().map(|b| format!("{b:02x}")).collect()
}

/// The stored form: `v1:<salt>:<hash>`.
pub fn record(salt: &str, pin: &str) -> String {
    format!("v1:{salt}:{}", hash(salt, pin))
}

/// Does `pin` match a stored record?
pub fn matches(record: &str, pin: &str) -> bool {
    let mut parts = record.splitn(3, ':');
    match (parts.next(), parts.next(), parts.next()) {
        (Some("v1"), Some(salt), Some(want)) => hash(salt, pin) == want,
        _ => false,
    }
}

/// Wrong tries and the wait after five.
#[derive(Default)]
pub struct Tries {
    fails: u32,
    until: Option<Instant>,
}

impl Tries {
    /// Seconds still to wait at `now` (0 = may try).
    pub fn wait(&self, now: Instant) -> u64 {
        match self.until {
            Some(t) if t > now => (t - now).as_secs_f64().ceil() as u64,
            _ => 0,
        }
    }
    pub fn right(&mut self) {
        *self = Tries::default();
    }
    /// A wrong try at `now`: tries left before the wait (0 = waiting now).
    pub fn wrong(&mut self, now: Instant) -> u32 {
        if self.until.is_some_and(|t| t <= now) {
            *self = Tries::default();
        }
        self.fails += 1;
        if self.fails >= TRIES {
            self.until = Some(now + WAIT);
            self.fails = 0;
            return 0;
        }
        TRIES - self.fails
    }
}

static TRIED: Mutex<Option<Tries>> = Mutex::new(None);

fn file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(crate::data_dir(app)?.join(FILE))
}

fn read(path: &Path) -> Option<String> {
    let stored = std::fs::read_to_string(path).ok()?;
    crate::secrets::open(stored.trim())
}

#[derive(Serialize)]
pub struct PinStatus {
    /// A PIN has been made (the file is there).
    pub set: bool,
    /// Seconds to wait before the next try.
    pub wait_s: u64,
    /// Where it is kept: deleting it resets a forgotten PIN.
    pub file: String,
}

#[derive(Serialize)]
pub struct PinCheck {
    pub ok: bool,
    pub wait_s: u64,
    /// Tries left before the wait.
    pub left: u32,
}

#[tauri::command]
pub fn pin_status(app: tauri::AppHandle) -> Result<PinStatus, String> {
    let path = file(&app)?;
    let wait_s = TRIED.lock().map_err(to_string_err)?.get_or_insert_with(Tries::default).wait(Instant::now());
    Ok(PinStatus { set: path.exists(), wait_s, file: path.display().to_string() })
}

/// Make the PIN. Only where there is none: changing it goes through Settings,
/// which the PIN itself guards.
#[tauri::command]
pub fn make_pin(app: tauri::AppHandle, db: tauri::State<crate::library::Db>, pin: String) -> Result<(), String> {
    if !valid(&pin) {
        return Err("A PIN is four digits".into());
    }
    let path = file(&app)?;
    if path.exists() {
        return Err("There is a PIN already".into());
    }
    let salt: String = {
        let conn = db.0.lock().map_err(to_string_err)?;
        conn.query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))
            .map_err(to_string_err)?
    };
    let text = record(&salt, &pin);
    let stored = crate::secrets::seal(&text).unwrap_or_else(|| {
        crate::log!("pin: this system cannot seal the PIN; its salted hash is kept as it is");
        text
    });
    std::fs::write(&path, stored).map_err(to_string_err)?;
    crate::log!("pin: the household PIN was made");
    Ok(())
}

#[tauri::command]
pub fn check_pin(app: tauri::AppHandle, pin: String) -> Result<PinCheck, String> {
    let now = Instant::now();
    let mut guard = TRIED.lock().map_err(to_string_err)?;
    let tries = guard.get_or_insert_with(Tries::default);
    let wait_s = tries.wait(now);
    if wait_s > 0 {
        return Ok(PinCheck { ok: false, wait_s, left: 0 });
    }
    let path = file(&app)?;
    let ok = read(&path).is_some_and(|r| matches(&r, &pin));
    if ok {
        tries.right();
        return Ok(PinCheck { ok: true, wait_s: 0, left: TRIES });
    }
    let left = tries.wrong(now);
    if left == 0 {
        crate::log!("pin: five wrong tries, a 30 s wait");
    }
    Ok(PinCheck { ok: false, wait_s: tries.wait(now), left })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_record_matches_its_pin_only() {
        let r = record("00ff", "1234");
        assert!(r.starts_with("v1:00ff:"));
        assert!(!r.contains("1234"), "the PIN itself is never kept");
        assert!(matches(&r, "1234"));
        assert!(!matches(&r, "1235"));
        assert!(!matches("v0:00ff:abc", "1234"));
        assert_ne!(record("aa", "1234"), record("bb", "1234"), "salted");
    }

    #[test]
    fn four_digits_only() {
        assert!(valid("0000"));
        assert!(!valid("123"));
        assert!(!valid("12345"));
        assert!(!valid("12a4"));
    }

    #[test]
    fn five_wrong_then_thirty_seconds() {
        let t0 = Instant::now();
        let mut t = Tries::default();
        assert_eq!(t.wrong(t0), 4);
        assert_eq!(t.wrong(t0), 3);
        assert_eq!(t.wrong(t0), 2);
        assert_eq!(t.wrong(t0), 1);
        assert_eq!(t.wait(t0), 0);
        assert_eq!(t.wrong(t0), 0);
        assert_eq!(t.wait(t0), 30);
        assert_eq!(t.wait(t0 + Duration::from_secs(29)), 1);
        assert_eq!(t.wait(t0 + Duration::from_secs(30)), 0);
        // After the wait, five more tries.
        assert_eq!(t.wrong(t0 + Duration::from_secs(31)), 4);
        t.right();
        assert_eq!(t.wrong(t0), 4);
    }
}
