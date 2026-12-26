//! Random and damaged input for the parsers' property tests (`mkv_audio.rs`,
//! `mp4_audio.rs`, `ts_audio.rs`, `nfo.rs`). Test builds only.
//!
//! The cases are the same on every run, so a failure is never a matter of
//! luck; its number is in the message. A longer hunt, in PowerShell:
//! `$env:SKRIN_CASES=100000; $env:SKRIN_SEED=7; cargo test damaged`

use fastrand::Rng;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

/// A single case takes milliseconds; one still going after this hangs.
const HANGS: Duration = Duration::from_secs(20);

fn from_env(name: &str) -> Option<u64> {
    std::env::var(name).ok()?.parse().ok()
}

/// Runs `case` for `count` seeds (or `SKRIN_CASES`), and fails naming the
/// seed if one panics or never ends.
pub fn cases(count: u64, case: impl Fn(&mut Rng) + Send + 'static) {
    let count = from_env("SKRIN_CASES").unwrap_or(count);
    let first = from_env("SKRIN_SEED").unwrap_or(0);
    let (tx, rx) = channel();
    let worker = std::thread::spawn(move || {
        for seed in first..first + count {
            let _ = tx.send(seed);
            case(&mut Rng::with_seed(seed));
        }
    });
    let mut at = first;
    loop {
        match rx.recv_timeout(HANGS) {
            Ok(seed) => at = seed,
            Err(RecvTimeoutError::Timeout) => panic!("case {at} hangs (SKRIN_SEED={at} SKRIN_CASES=1)"),
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }
    assert!(worker.join().is_ok(), "case {at} failed (SKRIN_SEED={at} SKRIN_CASES=1); its panic is above");
}

/// `bytes` with one to four places damaged, the ways files are: bytes
/// changed, a stretch zeroed (an unfinished download), a number at its
/// extreme, a piece missing or there twice, the end cut off.
pub fn damaged(bytes: &[u8], rng: &mut Rng) -> Vec<u8> {
    let mut v = bytes.to_vec();
    for _ in 0..rng.usize(1..=4) {
        if v.is_empty() {
            break;
        }
        let at = rng.usize(..v.len());
        let end = (at + rng.usize(1..=16)).min(v.len());
        match rng.u8(..7) {
            0 => v[at] = rng.u8(..),
            1 => v[at] ^= 1 << rng.u8(..8),
            2 => v[at..end].fill(0),
            3 => {
                let end = (at + [1, 2, 4, 8][rng.usize(..4)]).min(v.len());
                v[at..end].fill(0xFF);
            }
            4 => {
                v.drain(at..end);
            }
            5 => {
                let piece = v[at..end].to_vec();
                v.splice(at..at, piece);
            }
            _ => v.truncate(at),
        }
    }
    v
}

/// What [`MemoryFile`]s hold, by path.
static IN_MEMORY: Mutex<BTreeMap<PathBuf, Vec<u8>>> = Mutex::new(BTreeMap::new());

fn held() -> MutexGuard<'static, BTreeMap<PathBuf, Vec<u8>>> {
    IN_MEMORY.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The bytes of the [`MemoryFile`] at `path`, if there is one.
pub fn in_memory(path: &Path) -> Option<Vec<u8>> {
    held().get(path).cloned()
}

/// A file that is only in memory, gone when dropped: `files::Film::open` finds
/// it by its path, nothing else does. Three thousand real files a test took
/// most of the time these tests ran (antivirus reads each one). A case that
/// takes the whole process down (memory) leaves nothing to look at: find it
/// with `SKRIN_SEED` and `SKRIN_CASES`, the cases are the same on every run.
pub struct MemoryFile(PathBuf);

impl MemoryFile {
    /// `name` must be the test's own: tests run side by side.
    pub fn new(name: &str, bytes: &[u8]) -> MemoryFile {
        let path = Path::new("in-memory").join(name);
        held().insert(path.clone(), bytes.to_vec());
        MemoryFile(path)
    }

    pub fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for MemoryFile {
    fn drop(&mut self) {
        held().remove(&self.0);
    }
}
