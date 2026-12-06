//! Discord status ("Rich Presence", GitHub #37): what is playing, shown on the
//! user's own Discord profile.
//!
//! Skrin talks only to the Discord program on this computer, over its local
//! pipe (Windows) or socket (Linux); Discord passes it on. Off unless the
//! switch in Settings is on, never under "Keep everything on this computer",
//! and only for a film or episode the library has matched. Discord not running
//! is not an error: nothing happens, and it is tried again quietly.

use crate::library::Db;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::io::{self, Read, Write};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// The switch (Settings, Keep track of what I watch): 'on', else off.
pub const SETTING: &str = "discord_presence";
/// Skrin's Discord application. A public number, not a secret.
const CLIENT_ID: &str = "1578914355364241578";
/// The picture shown for a title with no TMDB poster: the name of an art asset
/// uploaded to that application (developer portal, Rich Presence).
const APP_ART: &str = "skrin";

const OP_HANDSHAKE: u32 = 0;
const OP_FRAME: u32 = 1;
const OP_CLOSE: u32 = 2;
/// Discord's frames are small; anything larger is not Discord.
const MAX_FRAME: u32 = 64 * 1024;

/// How often Discord is looked for while it is not there.
const RETRY: Duration = Duration::from_secs(15);
/// An unchanged status is said again this often, which is also how a Discord
/// that was restarted is noticed.
const AGAIN: Duration = Duration::from_secs(60);
/// The end time moves by a second or so between reports; only a seek or a
/// pause moves it further than this.
const SLACK_SECS: i64 = 3;

// ---- what is said ----------------------------------------------------------

/// What the library knows about a file that may be shown.
#[derive(Debug, Clone, PartialEq)]
struct Playing {
    title: String,
    /// "S1 E2 · name", for an episode.
    episode: Option<String>,
    poster: Option<String>,
}

/// `None` for everything that is never shown: a file outside the library or
/// unmatched, and a title that is only local (a home video, or a name given by
/// hand), which no provider knows.
fn lookup(conn: &Connection, file_id: i64) -> rusqlite::Result<Option<Playing>> {
    conn.query_row(
        "SELECT t.title, t.kind, t.poster_url, m.parsed_season, m.parsed_episode,
                (SELECT e.name FROM episodes e
                  WHERE e.title_id = t.id AND e.season = m.parsed_season
                    AND e.episode = m.parsed_episode)
           FROM media_files m JOIN titles t ON t.id = m.title_id
          WHERE m.id = ?1 AND m.match_status = 'matched' AND t.provider <> ?2",
        params![file_id, crate::local_title::PROVIDER],
        |r| {
            let series = r.get::<_, String>(1)? == "series";
            let numbers = (r.get::<_, Option<i64>>(3)?, r.get::<_, Option<i64>>(4)?);
            let name: Option<String> = r.get(5)?;
            let episode = match numbers {
                (Some(s), Some(e)) if series => Some(match name.filter(|n| !n.is_empty()) {
                    Some(name) => format!("S{s} E{e} · {name}"),
                    None => format!("S{s} E{e}"),
                }),
                _ => None,
            };
            Ok(Playing {
                title: r.get(0)?,
                episode,
                // Only TMDB's public pictures: never one from beside the files
                // or from the user's own server.
                poster: r
                    .get::<_, Option<String>>(2)?
                    .filter(|u| u.starts_with("https://image.tmdb.org/")),
            })
        },
    )
    .optional()
}

/// Discord refuses a line shorter than 2 or longer than 128 characters.
fn line(text: &str) -> String {
    let mut out: String = text.chars().take(128).collect();
    while out.chars().count() < 2 {
        out.push(' ');
    }
    out
}

/// Discord's "activity".
fn activity(p: &Playing, position: f64, duration: Option<f64>, paused: bool, now: i64) -> Value {
    // 3 is "Watching".
    let mut a = json!({ "type": 3, "details": line(&p.title) });
    let state = match (&p.episode, paused) {
        (Some(e), true) => Some(format!("{e} (paused)")),
        (Some(e), false) => Some(e.clone()),
        (None, true) => Some("Paused".to_string()),
        (None, false) => None,
    };
    if let Some(state) = state {
        a["state"] = json!(line(&state));
    }
    // The end time is what Discord counts down to; paused, nothing counts.
    if let Some(total) = duration.filter(|d| !paused && *d > position) {
        a["timestamps"] = json!({ "end": now + (total - position).round() as i64 });
    }
    let picture = p.poster.as_deref().unwrap_or(APP_ART);
    a["assets"] = json!({ "large_image": picture, "large_text": line(&p.title) });
    a
}

/// Whether Discord already shows `new`, near enough.
fn same(old: &Value, new: &Value) -> bool {
    let end = |v: &Value| v["timestamps"]["end"].as_i64();
    let near = match (end(old), end(new)) {
        (Some(a), Some(b)) => (a - b).abs() <= SLACK_SECS,
        (a, b) => a == b,
    };
    near && ["details", "state", "assets"].iter().all(|k| old[k] == new[k])
}

// ---- the local pipe --------------------------------------------------------

trait Pipe: Read + Write {}
impl<T: Read + Write> Pipe for T {}

fn write_frame(pipe: &mut dyn Pipe, op: u32, body: &Value) -> io::Result<()> {
    let body = body.to_string();
    let mut frame = Vec::with_capacity(8 + body.len());
    frame.extend_from_slice(&op.to_le_bytes());
    frame.extend_from_slice(&(body.len() as u32).to_le_bytes());
    frame.extend_from_slice(body.as_bytes());
    // In one write: Discord reads a frame as it arrives.
    pipe.write_all(&frame)?;
    pipe.flush()
}

fn read_frame(pipe: &mut dyn Pipe) -> io::Result<(u32, Value)> {
    let mut head = [0u8; 8];
    pipe.read_exact(&mut head)?;
    let op = u32::from_le_bytes([head[0], head[1], head[2], head[3]]);
    let len = u32::from_le_bytes([head[4], head[5], head[6], head[7]]);
    if len > MAX_FRAME {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "frame too large"));
    }
    let mut body = vec![0; len as usize];
    pipe.read_exact(&mut body)?;
    Ok((op, serde_json::from_slice(&body)?))
}

fn handshake(pipe: &mut dyn Pipe) -> io::Result<()> {
    write_frame(pipe, OP_HANDSHAKE, &json!({ "v": 1, "client_id": CLIENT_ID }))?;
    match read_frame(pipe)? {
        (OP_CLOSE, why) => Err(io::Error::other(why.to_string())),
        _ => Ok(()),
    }
}

/// `None` clears the status.
fn set_activity(pipe: &mut dyn Pipe, activity: Option<&Value>, nonce: u64) -> io::Result<()> {
    let mut args = json!({ "pid": std::process::id() });
    if let Some(a) = activity {
        args["activity"] = a.clone();
    }
    write_frame(
        pipe,
        OP_FRAME,
        &json!({ "cmd": "SET_ACTIVITY", "args": args, "nonce": nonce.to_string() }),
    )?;
    // Every request is answered; unread answers would fill the pipe.
    match read_frame(pipe)? {
        (OP_CLOSE, why) => Err(io::Error::other(why.to_string())),
        (_, answer) => {
            if answer["evt"] == "ERROR" {
                crate::log!("discord: refused the status: {}", answer["data"]["message"]);
            }
            Ok(())
        }
    }
}

#[cfg(windows)]
fn open_pipe() -> Option<Box<dyn Pipe>> {
    (0..10).find_map(|n| {
        std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(format!(r"\\.\pipe\discord-ipc-{n}"))
            .ok()
            .map(|f| Box::new(f) as Box<dyn Pipe>)
    })
}

/// Where Discord's socket may be: the runtime folder, and inside it the places
/// the Flatpak and Snap builds put theirs; `/tmp` where there is none.
#[cfg(any(target_os = "linux", test))]
fn socket_paths(runtime: Option<&str>) -> Vec<std::path::PathBuf> {
    let base = std::path::PathBuf::from(runtime.filter(|s| !s.is_empty()).unwrap_or("/tmp"));
    [
        "",
        "app/com.discordapp.Discord",
        "app/com.discordapp.DiscordCanary",
        "snap.discord",
        "snap.discord-canary",
    ]
    .iter()
    .flat_map(|dir| {
        let dir = base.join(dir);
        (0..10).map(move |n| dir.join(format!("discord-ipc-{n}")))
    })
    .collect()
}

#[cfg(target_os = "linux")]
fn open_pipe() -> Option<Box<dyn Pipe>> {
    let runtime = std::env::var("XDG_RUNTIME_DIR").ok();
    socket_paths(runtime.as_deref()).into_iter().find_map(|path| {
        let socket = std::os::unix::net::UnixStream::connect(path).ok()?;
        let limit = Some(Duration::from_secs(5));
        socket.set_read_timeout(limit).ok()?;
        socket.set_write_timeout(limit).ok()?;
        Some(Box::new(socket) as Box<dyn Pipe>)
    })
}

#[cfg(not(any(windows, target_os = "linux")))]
fn open_pipe() -> Option<Box<dyn Pipe>> {
    None
}

// ---- the thread that talks -------------------------------------------------

struct Link<F: FnMut() -> Option<Box<dyn Pipe>>> {
    open: F,
    pipe: Option<Box<dyn Pipe>>,
    wanted: Option<Value>,
    /// What Discord was last told, and when.
    told: Option<(Value, Instant)>,
    tried: Option<Instant>,
    nonce: u64,
}

impl<F: FnMut() -> Option<Box<dyn Pipe>>> Link<F> {
    fn new(open: F) -> Self {
        Link { open, pipe: None, wanted: None, told: None, tried: None, nonce: 0 }
    }

    fn drop_pipe(&mut self) {
        self.pipe = None;
        self.told = None;
    }

    /// Bring Discord in line with what is wanted.
    fn step(&mut self, now: Instant) {
        let Some(wanted) = self.wanted.clone() else {
            if let (Some(pipe), true) = (self.pipe.as_mut(), self.told.is_some()) {
                self.nonce += 1;
                let _ = set_activity(pipe.as_mut(), None, self.nonce);
            }
            // Nothing to show: no connection is kept.
            self.drop_pipe();
            self.tried = None;
            return;
        };
        if let Some((told, at)) = &self.told {
            if same(told, &wanted) && now.duration_since(*at) < AGAIN {
                return;
            }
        }
        // Twice at most: a Discord that was restarted is found again at once.
        for _ in 0..2 {
            if self.pipe.is_none() {
                if self.tried.is_some_and(|t| now.duration_since(t) < RETRY) {
                    return;
                }
                self.tried = Some(now);
                let Some(mut pipe) = (self.open)() else { return };
                if let Err(e) = handshake(pipe.as_mut()) {
                    crate::log!("discord: would not connect: {e}");
                    return;
                }
                self.pipe = Some(pipe);
            }
            let Some(pipe) = self.pipe.as_mut() else { return };
            self.nonce += 1;
            match set_activity(pipe.as_mut(), Some(&wanted), self.nonce) {
                Ok(()) => {
                    self.told = Some((wanted, now));
                    return;
                }
                Err(_) => {
                    self.drop_pipe();
                    self.tried = None;
                }
            }
        }
    }
}

fn run(rx: Receiver<Option<Value>>) {
    let mut link = Link::new(open_pipe);
    loop {
        match rx.recv_timeout(RETRY) {
            Ok(wanted) => {
                // Only the newest matters.
                link.wanted = rx.try_iter().last().unwrap_or(wanted);
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        link.step(Instant::now());
    }
}

static WORKER: OnceLock<Sender<Option<Value>>> = OnceLock::new();

fn say(wanted: Option<Value>) {
    // Nothing was ever shown: no thread is started just to clear nothing.
    if wanted.is_none() && WORKER.get().is_none() {
        return;
    }
    let tx = WORKER.get_or_init(|| {
        let (tx, rx) = mpsc::channel();
        if let Err(e) = std::thread::Builder::new().name("discord".into()).spawn(move || run(rx)) {
            crate::log!("discord: no thread: {e}");
        }
        tx
    });
    let _ = tx.send(wanted);
}

/// What should be shown for this report: `None` when nothing may be.
fn wanted(
    conn: &Connection,
    offline: bool,
    file_id: i64,
    position: f64,
    duration: Option<f64>,
    paused: bool,
) -> rusqlite::Result<Option<Value>> {
    let on = crate::settings::setting(conn, SETTING);
    if offline || on.as_deref() != Some("on") {
        return Ok(None);
    }
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64);
    Ok(lookup(conn, file_id)?.map(|p| activity(&p, position, duration, paused, now)))
}

/// The player, saying where it is in a library file.
#[tauri::command]
pub fn discord_presence(
    db: tauri::State<Db>,
    file_id: i64,
    position: f64,
    duration: Option<f64>,
    paused: bool,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let activity = wanted(&conn, crate::net::offline(), file_id, position, duration, paused)
        .map_err(|e| e.to_string())?;
    say(activity);
    Ok(())
}

/// Playback stopped, or the switch went off.
#[tauri::command]
pub fn discord_clear() {
    say(None);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
             CREATE TABLE profile_settings (profile_id INTEGER, key TEXT, value TEXT,
                                            PRIMARY KEY (profile_id, key));
             CREATE TABLE titles (id INTEGER PRIMARY KEY, kind TEXT, provider TEXT,
                                  title TEXT, poster_url TEXT);
             CREATE TABLE episodes (title_id INTEGER, season INTEGER, episode INTEGER, name TEXT);
             CREATE TABLE media_files (id INTEGER PRIMARY KEY, title_id INTEGER,
                 match_status TEXT, parsed_season INTEGER, parsed_episode INTEGER);
             INSERT INTO settings VALUES ('discord_presence', 'on');
             INSERT INTO titles VALUES
               (1, 'movie', 'tmdb', 'A Film', 'https://image.tmdb.org/t/p/w500/a.jpg'),
               (2, 'series', 'tmdb', 'A Show', 'http://192.168.1.10/poster.jpg'),
               (3, 'movie', 'local', 'Holiday', NULL);
             INSERT INTO episodes VALUES (2, 1, 2, 'The Second');
             INSERT INTO media_files VALUES
               (10, 1, 'matched', NULL, NULL),
               (20, 2, 'matched', 1, 2),
               (30, 3, 'matched', NULL, NULL),
               (40, NULL, 'unmatched', NULL, NULL);",
        )
        .unwrap();
        conn
    }

    #[test]
    fn a_film_has_its_title_poster_and_end_time() {
        let p = lookup(&db(), 10).unwrap().unwrap();
        assert_eq!(
            activity(&p, 600.0, Some(6000.0), false, 1000),
            json!({
                "type": 3,
                "details": "A Film",
                "timestamps": { "end": 6400 },
                "assets": { "large_image": "https://image.tmdb.org/t/p/w500/a.jpg",
                            "large_text": "A Film" },
            })
        );
    }

    #[test]
    fn an_episode_is_numbered_and_named_and_a_foreign_poster_is_not_sent() {
        let p = lookup(&db(), 20).unwrap().unwrap();
        assert_eq!(
            activity(&p, 0.0, Some(100.0), false, 0),
            json!({ "type": 3, "details": "A Show", "state": "S1 E2 · The Second",
                    "timestamps": { "end": 100 },
                    "assets": { "large_image": "skrin", "large_text": "A Show" } })
        );
    }

    #[test]
    fn paused_says_so_and_counts_nothing_down() {
        let conn = db();
        let episode = activity(&lookup(&conn, 20).unwrap().unwrap(), 5.0, Some(100.0), true, 0);
        assert_eq!(episode["state"], "S1 E2 · The Second (paused)");
        assert!(episode.get("timestamps").is_none());
        let film = activity(&lookup(&conn, 10).unwrap().unwrap(), 5.0, Some(100.0), true, 0);
        assert_eq!(film["state"], "Paused");
        assert!(film.get("timestamps").is_none());
    }

    #[test]
    fn nothing_for_home_videos_unmatched_files_the_switch_off_or_keep_on_this_computer() {
        let conn = db();
        let ask = |offline, id| wanted(&conn, offline, id, 1.0, Some(9.0), false).unwrap();
        assert!(ask(false, 10).is_some());
        assert_eq!(ask(false, 30), None, "a local title");
        assert_eq!(ask(false, 40), None, "unmatched");
        assert_eq!(ask(false, 99), None, "not in the library");
        assert_eq!(ask(true, 10), None, "keep everything on this computer");
        conn.execute("UPDATE settings SET value = 'off'", []).unwrap();
        assert_eq!(ask(false, 10), None, "switched off");
        conn.execute("DELETE FROM settings", []).unwrap();
        assert_eq!(ask(false, 10), None, "off by default");
    }

    #[test]
    fn a_small_drift_is_the_same_status_and_a_seek_or_pause_is_not() {
        let p = lookup(&db(), 10).unwrap().unwrap();
        let at = |position, paused| activity(&p, position, Some(6000.0), paused, 1000);
        assert!(same(&at(600.0, false), &at(602.0, false)));
        assert!(!same(&at(600.0, false), &at(900.0, false)));
        assert!(!same(&at(600.0, false), &at(600.0, true)));
    }

    #[test]
    fn lines_are_held_to_discords_lengths() {
        assert_eq!(line("X"), "X ");
        assert_eq!(line(&"é".repeat(200)).chars().count(), 128);
    }

    /// A stand-in Discord: records what is written, answers every frame.
    #[derive(Default)]
    struct Fake {
        sent: Vec<(u32, Value)>,
        answers: Vec<u8>,
        gone: bool,
    }

    struct End(Arc<Mutex<Fake>>);

    impl Write for End {
        fn write(&mut self, data: &[u8]) -> io::Result<usize> {
            let mut f = self.0.lock().unwrap();
            if f.gone {
                return Err(io::ErrorKind::BrokenPipe.into());
            }
            let op = u32::from_le_bytes(data[0..4].try_into().unwrap());
            let len = u32::from_le_bytes(data[4..8].try_into().unwrap()) as usize;
            assert_eq!(data.len(), 8 + len, "one frame, whole, in one write");
            f.sent.push((op, serde_json::from_slice(&data[8..]).unwrap()));
            let answer = br#"{"evt":null}"#;
            f.answers.extend_from_slice(&OP_FRAME.to_le_bytes());
            f.answers.extend_from_slice(&(answer.len() as u32).to_le_bytes());
            f.answers.extend_from_slice(answer);
            Ok(data.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    impl Read for End {
        fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
            let mut f = self.0.lock().unwrap();
            let n = out.len().min(f.answers.len());
            out[..n].copy_from_slice(&f.answers[..n]);
            f.answers.drain(..n);
            Ok(n)
        }
    }

    #[test]
    fn it_shakes_hands_sets_once_clears_and_survives_discord_going() {
        let fake = Arc::new(Mutex::new(Fake::default()));
        let running = Arc::new(Mutex::new(false));
        let (f, r) = (fake.clone(), running.clone());
        let mut link = Link::new(move || {
            r.lock().unwrap().then(|| Box::new(End(f.clone())) as Box<dyn Pipe>)
        });
        let start = Instant::now();
        let later = |secs| start + Duration::from_secs(secs);
        let count = || fake.lock().unwrap().sent.len();

        // Discord not running: nothing, and not asked again at once.
        link.wanted = Some(json!({ "details": "A Film" }));
        link.step(later(0));
        *running.lock().unwrap() = true;
        link.step(later(1));
        assert_eq!(count(), 0);

        // Found at the next try.
        link.step(later(20));
        {
            let sent = &fake.lock().unwrap().sent;
            assert_eq!(sent[0], (OP_HANDSHAKE, json!({ "v": 1, "client_id": CLIENT_ID })));
            assert_eq!(sent[1].0, OP_FRAME);
            assert_eq!(sent[1].1["cmd"], "SET_ACTIVITY");
            assert_eq!(sent[1].1["args"]["activity"]["details"], "A Film");
            assert_eq!(sent[1].1["args"]["pid"], std::process::id());
        }
        // Unchanged: not said again.
        link.step(later(25));
        assert_eq!(count(), 2);

        // Playback stopped: cleared, by a request with no activity.
        link.wanted = None;
        link.step(later(30));
        assert_eq!(count(), 3);
        assert!(fake.lock().unwrap().sent[2].1["args"].get("activity").is_none());

        // Discord gone mid-film: quietly nothing.
        link.wanted = Some(json!({ "details": "B" }));
        link.step(later(31));
        fake.lock().unwrap().gone = true;
        *running.lock().unwrap() = false;
        link.wanted = Some(json!({ "details": "C" }));
        link.step(later(32));
        assert!(link.pipe.is_none());
    }

    #[test]
    fn an_oversized_frame_is_refused() {
        let fake = Arc::new(Mutex::new(Fake::default()));
        let mut head = OP_FRAME.to_le_bytes().to_vec();
        head.extend_from_slice(&u32::MAX.to_le_bytes());
        fake.lock().unwrap().answers = head;
        assert!(read_frame(&mut End(fake)).is_err());
    }

    #[test]
    fn the_flatpak_and_snap_sockets_are_looked_for() {
        let paths: Vec<String> = socket_paths(Some("/run/user/1000"))
            .iter()
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .collect();
        assert_eq!(paths[0], "/run/user/1000/discord-ipc-0");
        assert!(paths.contains(&"/run/user/1000/app/com.discordapp.Discord/discord-ipc-0".into()));
        assert!(paths.contains(&"/run/user/1000/snap.discord/discord-ipc-9".into()));
        assert!(socket_paths(None)[0].starts_with("/tmp"));
    }
}
