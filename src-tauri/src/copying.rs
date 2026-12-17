//! Copy a library to another device over the home network (PLAN.md phase 5,
//! round 17 C): Move to a new computer's file (moving.rs, FORMAT 2, every
//! profile and the household's part), sent straight to another Skrin instead
//! of carried on a stick.
//!
//! **The receiver** listens only while its "Receive a library" screen is open:
//! a TCP port the system picks, and UDP [`DISCOVERY_PORT`] so a sender can
//! find it by itself (a broadcast on the local network; nothing is routed
//! further). It shows a six-digit code. **The sender** asks the network who is
//! receiving, the person picks one and types the code. The code itself never
//! travels: the sender answers a fresh random challenge with a hash of
//! challenge + code. Three wrong codes and the receiver stops listening.
//! What travels is not encrypted — on the home network only, and it holds no
//! sign-in, key, password or PIN (moving.rs never puts them in the file).
//!
//! **Paths differ per device** (`Z:\Films` there, `smb://nas/media/Films`
//! here). Every file the copy names (a chosen version, a playlist's items) and
//! a few of each library folder's files go with their share, their path
//! inside the library folder and their size; the receiver finds each file by
//! those ([`map_paths`]) and passes the result into Move's import. A file
//! found twice or not at all, and a folder not found, is listed for the
//! person and left out — never guessed.
//!
//! **Merging** is Move's (never un-watch, a newer resume point wins; profiles
//! by uid, then name). A sent profile that matches none here, on a device
//! with profiles of its own, is asked about: add as new, into one here, or
//! skip ([`questions`], PROFILES.md §5).

use crate::library::Db;
use crate::moving::{self, Choice, MoveFile, MoveReport, PathMap};
use crate::util::to_string_err;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Where a receiver answers "who is receiving?".
pub const DISCOVERY_PORT: u16 = 47631;
const FIND_ASK: &[u8] = b"SKRIN-COPY-FIND 1";
/// What this Skrin sends and takes; a newer sender is refused with a word.
const PROTOCOL: i64 = 1;
/// Wrong codes before the receiver stops listening.
pub const CODE_TRIES: u32 = 3;
/// A library's file is a few MB; this only stops a stranger filling memory.
const MAX_PAYLOAD: u64 = 512 * 1024 * 1024;
/// Files of each library folder sent to recognise the folder by.
const SAMPLES: i64 = 20;

// ---- what travels ------------------------------------------------------------------

/// One copy: the Move file and where its files are on the sending device.
#[derive(Debug, Serialize, Deserialize)]
pub struct CopyFile {
    pub skrin_copy: i64,
    /// The sending device's name, as it is shown.
    pub from: String,
    pub library: MoveFile,
    /// The sending device's library folders; never a share's login.
    pub roots: Vec<SentRoot>,
    pub files: Vec<SentFile>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SentRoot {
    pub path: String,
    pub kind: String,
    /// `share/inner` of the folder, without the server ([`share_key`]).
    pub share: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SentFile {
    /// Its library folder, by place in `roots`.
    pub root: Option<usize>,
    /// The full path there, as the Move file names it.
    pub path: String,
    /// Inside its library folder, `/`-separated.
    pub rel: String,
    pub size: Option<i64>,
    /// Sent only to recognise its folder by: not listed when not found.
    #[serde(default)]
    pub sample: bool,
}

// ---- paths -------------------------------------------------------------------------

/// A path as compared: `/`-separated, no outer `/`, lower case (a NAS's names
/// are not case-sensitive; the size keeps two different files apart).
fn norm(p: &str) -> String {
    p.replace('\\', "/").trim_matches('/').to_lowercase()
}

fn rel_of(root: &str, path: &str) -> Option<String> {
    let (r, p) = (norm(root), norm(path));
    p.strip_prefix(&r)?.strip_prefix('/').map(str::to_string)
}

fn join_share(share: &str, inner: &str) -> String {
    let (s, i) = (norm(share), norm(inner));
    if i.is_empty() {
        s
    } else {
        format!("{s}/{i}")
    }
}

/// A folder on a share as `share/inner`, lower case, without the server: the
/// same NAS folder reached as `Z:\Films` (a mapped drive), `\\nas\media\Films`,
/// `smb://192.168.1.5/media/Films` or a Linux mount of it gives the same
/// answer. `None` for a folder on this device's own disks.
pub fn share_key(path: &str) -> Option<String> {
    if let Some(a) = crate::netshare::Address::parse(path) {
        return Some(join_share(&a.share, &a.inner));
    }
    let p = path.replace('\\', "/");
    if let Some(rest) = p.strip_prefix("//") {
        let mut parts = rest.split('/').filter(|s| !s.is_empty());
        let _server = parts.next()?;
        let share = parts.next()?;
        return Some(join_share(share, &parts.collect::<Vec<_>>().join("/")));
    }
    system_share(path)
}

/// A mapped drive letter, as Windows knows it.
#[cfg(windows)]
fn system_share(path: &str) -> Option<String> {
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::NetworkManagement::WNet::WNetGetConnectionW;
    let b = path.as_bytes();
    if b.len() < 2 || b[1] != b':' || !b[0].is_ascii_alphabetic() {
        return None;
    }
    let local: Vec<u16> = path[..2].encode_utf16().chain(Some(0)).collect();
    let mut buf = [0u16; 1024];
    let mut len = buf.len() as u32;
    // SAFETY: both buffers live through the call; `len` is the second's size.
    let r = unsafe { WNetGetConnectionW(PCWSTR(local.as_ptr()), Some(PWSTR(buf.as_mut_ptr())), &mut len) };
    if r.0 != 0 {
        return None;
    }
    let n = buf.iter().position(|&c| c == 0)?;
    let unc = String::from_utf16_lossy(&buf[..n]);
    if !unc.starts_with("\\\\") {
        return None;
    }
    share_key(&format!("{unc}{}", &path[2..]))
}

/// A share mounted by the system (`mount -t cifs`, or KDE's / GNOME's own).
#[cfg(target_os = "linux")]
fn system_share(path: &str) -> Option<String> {
    gvfs_share(path).or_else(|| mount_share(&std::fs::read_to_string("/proc/mounts").ok()?, path))
}

#[cfg(not(any(windows, target_os = "linux")))]
fn system_share(_path: &str) -> Option<String> {
    None
}

/// GNOME's `…/gvfs/smb-share:server=nas,share=media/Films`.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn gvfs_share(path: &str) -> Option<String> {
    let at = path.find("/gvfs/smb-share:")? + "/gvfs/smb-share:".len();
    let rest = &path[at..];
    let (spec, inner) = rest.split_once('/').unwrap_or((rest, ""));
    let share = spec.split(',').find_map(|kv| kv.strip_prefix("share="))?;
    Some(join_share(share, inner))
}

/// A path under a cifs/smb3 line of `/proc/mounts`, the longest mount first.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn mount_share(mounts: &str, path: &str) -> Option<String> {
    let mut best: Option<(usize, String)> = None;
    for line in mounts.lines() {
        let f: Vec<&str> = line.split_whitespace().collect();
        let [source, point, kind, ..] = f[..] else { continue };
        if !(kind.starts_with("cifs") || kind.starts_with("smb")) || !source.starts_with("//") {
            continue;
        }
        let point = point.replace("\\040", " ").replace("\\011", "\t");
        let point = point.trim_end_matches('/');
        let rest = if path == point {
            ""
        } else if let Some(r) = path.strip_prefix(point).and_then(|r| r.strip_prefix('/')) {
            r
        } else {
            continue;
        };
        if best.as_ref().is_none_or(|(n, _)| point.len() > *n) {
            best = Some((point.len(), format!("{}/{rest}", source.replace("\\040", " "))));
        }
    }
    share_key(&best?.1)
}

/// What the receiver has: its library folders and files.
pub struct HereRoot {
    pub id: i64,
    pub path: String,
}

pub struct HereFile {
    pub root_id: i64,
    pub path: String,
    pub size: Option<i64>,
}

/// Something sent that has no sure place here: listed, left out.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Unsure {
    pub path: String,
    /// `not-here`, `several` (more than one file here fits) or `no-size`.
    pub why: &'static str,
}

/// Where each sent file and folder is here. A file: the one here with the
/// same path inside its library folder and the same size (narrowed to the
/// same share when more than one fits). A folder: the one here on the same
/// share folder, else the one its files were all found in, else the same
/// path. Returns the map, the files listed, and the folders not found here.
pub fn map_paths(
    sent_roots: &[SentRoot],
    sent_files: &[SentFile],
    here_roots: &[HereRoot],
    here_files: &[HereFile],
) -> (PathMap, Vec<Unsure>, Vec<String>) {
    let key_of: HashMap<i64, Option<String>> = here_roots.iter().map(|r| (r.id, share_key(&r.path))).collect();
    let root_path: HashMap<i64, &str> = here_roots.iter().map(|r| (r.id, r.path.as_str())).collect();
    let mut by_rel: HashMap<(String, i64), Vec<&HereFile>> = HashMap::new();
    for f in here_files {
        let rel = root_path.get(&f.root_id).and_then(|r| rel_of(r, &f.path));
        if let (Some(rel), Some(size)) = (rel, f.size) {
            by_rel.entry((rel, size)).or_default().push(f);
        }
    }
    let mut map = PathMap::default();
    let mut unsure = Vec::new();
    let mut landed: HashMap<usize, HashSet<i64>> = HashMap::new();
    for f in sent_files {
        let listed = |why| Unsure { path: f.path.clone(), why };
        let Some(size) = f.size else {
            if !f.sample {
                unsure.push(listed("no-size"));
            }
            continue;
        };
        let mut found: Vec<&HereFile> = by_rel.get(&(norm(&f.rel), size)).cloned().unwrap_or_default();
        let sent_key = f.root.and_then(|i| sent_roots.get(i)).and_then(|r| r.share.clone());
        if found.len() > 1 && sent_key.is_some() {
            found.retain(|h| key_of.get(&h.root_id).cloned().flatten() == sent_key);
        }
        match found[..] {
            [h] => {
                map.files.insert(f.path.clone(), h.path.clone());
                if let Some(i) = f.root {
                    landed.entry(i).or_default().insert(h.root_id);
                }
            }
            [] if !f.sample => unsure.push(listed("not-here")),
            [_, _, ..] if !f.sample => unsure.push(listed("several")),
            _ => {}
        }
    }
    let mut missing = Vec::new();
    for (i, r) in sent_roots.iter().enumerate() {
        let one = |v: Vec<&HereRoot>| if v.len() == 1 { Some(v[0].path.clone()) } else { None };
        let by_share = r.share.as_ref().and_then(|k| {
            one(here_roots.iter().filter(|h| key_of.get(&h.id).cloned().flatten().as_ref() == Some(k)).collect())
        });
        let by_files = || match landed.get(&i) {
            Some(ids) if ids.len() == 1 => ids.iter().next().and_then(|id| root_path.get(id)).map(|p| p.to_string()),
            _ => None,
        };
        let by_path = || one(here_roots.iter().filter(|h| norm(&h.path) == norm(&r.path)).collect());
        match by_share.or_else(by_files).or_else(by_path) {
            Some(here) => {
                map.roots.insert(r.path.clone(), here);
            }
            None => missing.push(r.path.clone()),
        }
    }
    (map, unsure, missing)
}

// ---- the sender's side --------------------------------------------------------------

/// Every path the Move file names: chosen versions and playlists' items.
fn named_paths(lib: &MoveFile) -> Vec<String> {
    let mut out = Vec::new();
    let chosen = std::iter::once(&lib.chosen).chain(lib.profiles.iter().map(|p| &p.chosen));
    for c in chosen {
        for row in c.get("version_choice").and_then(|v| v.as_array()).into_iter().flatten() {
            if let Some(p) = row["path"].as_str() {
                out.push(p.to_string());
            }
        }
    }
    let lists = lib.playlists.iter().chain(lib.profiles.iter().flat_map(|p| p.playlists.iter()));
    out.extend(lists.flat_map(|l| l.items.iter().map(|i| i.path.clone())));
    out
}

/// The copy of this library, as it is sent.
pub fn build(conn: &Connection, from: &str) -> rusqlite::Result<CopyFile> {
    let library = moving::export(conn)?;
    let mut stmt = conn.prepare("SELECT id, path, kind FROM library_roots ORDER BY id")?;
    let roots = stmt
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let place: HashMap<i64, usize> = roots.iter().enumerate().map(|(i, r)| (r.0, i)).collect();
    let mut files = Vec::new();
    let mut seen = HashSet::new();
    for path in named_paths(&library) {
        if !seen.insert(path.clone()) {
            continue;
        }
        let row: Option<(i64, Option<i64>)> = conn
            .query_row("SELECT root_id, size_bytes FROM media_files WHERE path = ?1", [&path], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        let (root, size) = match row {
            Some((id, size)) => (place.get(&id).copied(), size),
            None => (roots.iter().position(|r| rel_of(&r.1, &path).is_some()), None),
        };
        let rel = root.and_then(|i| rel_of(&roots[i].1, &path)).unwrap_or_else(|| norm(&path));
        files.push(SentFile { root, path, rel, size, sample: false });
    }
    let mut sample = conn.prepare(
        "SELECT path, size_bytes FROM media_files WHERE root_id = ?1 AND missing = 0 ORDER BY id LIMIT ?2",
    )?;
    for (i, (id, root, _)) in roots.iter().enumerate() {
        let rows = sample
            .query_map(params![id, SAMPLES], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (path, size) in rows {
            if seen.insert(path.clone()) {
                let rel = rel_of(root, &path).unwrap_or_default();
                files.push(SentFile { root: Some(i), path, rel, size, sample: true });
            }
        }
    }
    Ok(CopyFile {
        skrin_copy: PROTOCOL,
        from: from.to_string(),
        library,
        roots: roots.iter().map(|(_, p, k)| SentRoot { path: p.clone(), kind: k.clone(), share: share_key(p) }).collect(),
        files,
    })
}

/// A receiver found on the network.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Found {
    pub name: String,
    /// `ip:port`, for [`send`].
    pub address: String,
}

/// This device's address on the home network: the one its default route
/// leaves from (a UDP "connect" sends nothing).
fn local_ipv4() -> Option<Ipv4Addr> {
    let s = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    s.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    match s.local_addr().ok()?.ip() {
        IpAddr::V4(v) if !v.is_unspecified() && !v.is_loopback() => Some(v),
        _ => None,
    }
}

/// Ask the local network who is receiving, and wait `wait` for answers: the
/// broadcast address, this network's own (a /24, as nearly every home
/// network is; Windows sends the first only from one network card), and
/// this device.
pub fn find(wait: Duration) -> Vec<Found> {
    let mut to = vec![Ipv4Addr::BROADCAST, Ipv4Addr::LOCALHOST];
    if let Some(ip) = local_ipv4() {
        let [a, b, c, _] = ip.octets();
        to.push(Ipv4Addr::new(a, b, c, 255));
    }
    let to: Vec<SocketAddr> = to.into_iter().map(|ip| SocketAddr::from((ip, DISCOVERY_PORT))).collect();
    ask(&to, wait)
}

/// [`find`]'s question, sent to `to`.
fn ask(to: &[SocketAddr], wait: Duration) -> Vec<Found> {
    let Ok(s) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)) else { return Vec::new() };
    let _ = s.set_broadcast(true);
    for at in to {
        let _ = s.send_to(FIND_ASK, at);
    }
    let end = std::time::Instant::now() + wait;
    let mut out: Vec<Found> = Vec::new();
    let mut buf = [0u8; 1024];
    while let Some(left) = end.checked_duration_since(std::time::Instant::now()) {
        let _ = s.set_read_timeout(Some(left.max(Duration::from_millis(1))));
        let (n, from) = match s.recv_from(&mut buf) {
            Ok(got) => got,
            Err(e) if matches!(e.kind(), std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock) => break,
            // Windows hands a send's "port unreachable" (this device, when it
            // is not receiving) to the next read as a reset: read on.
            Err(_) => continue,
        };
        let Ok(v) = serde_json::from_slice::<serde_json::Value>(&buf[..n]) else { continue };
        let (Some(name), Some(port)) = (v["name"].as_str(), v["port"].as_u64()) else { continue };
        let ip = from.ip();
        let address = format!("{ip}:{port}");
        // The same receiver by loopback and by its own address: the latter.
        match out.iter_mut().find(|f| f.name == name && f.address.ends_with(&format!(":{port}"))) {
            Some(f) if f.address.starts_with("127.") => f.address = address,
            Some(_) => {}
            None => out.push(Found { name: name.to_string(), address }),
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// How a send ended.
#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "result", rename_all = "lowercase")]
pub enum Outcome {
    Sent { history: usize, profiles: usize },
    /// The code was not the one shown; `left` tries before it stops listening.
    Wrong { left: u32 },
    /// It stopped listening after too many wrong codes.
    Locked,
    /// It is already taking a copy in.
    Busy,
    /// It is a newer Skrin's.
    Newer,
}

fn proof(nonce: &str, code: &str) -> String {
    let mut h = Sha256::new();
    h.update(b"skrin-copy:");
    h.update(nonce.as_bytes());
    h.update(b":");
    h.update(code.as_bytes());
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn line(r: &mut impl BufRead) -> std::io::Result<serde_json::Value> {
    let mut s = String::new();
    // A line is a short JSON object; a stranger's endless one stops here.
    r.take(64 * 1024).read_line(&mut s)?;
    serde_json::from_str(&s).map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))
}

fn say(w: &mut impl Write, v: serde_json::Value) -> std::io::Result<()> {
    w.write_all(format!("{v}\n").as_bytes())?;
    w.flush()
}

/// Send a copy to `address` (`ip:port`) with the code typed.
pub fn send(address: &str, code: &str, copy: &CopyFile) -> Result<Outcome, String> {
    let to: SocketAddr = address
        .trim()
        .parse()
        .map_err(|_| "That is not an address like 192.168.1.20:50000.".to_string())?;
    let unreachable = |_| "The other device did not answer. Is its Receive a library screen still open?".to_string();
    let stream = TcpStream::connect_timeout(&to, Duration::from_secs(5)).map_err(unreachable)?;
    stream.set_read_timeout(Some(Duration::from_secs(30))).map_err(to_string_err)?;
    let mut w = stream.try_clone().map_err(to_string_err)?;
    let mut r = BufReader::new(stream);
    let lost = |e: std::io::Error| format!("The connection was lost: {e}");
    say(&mut w, serde_json::json!({ "skrin_copy": PROTOCOL, "from": copy.from })).map_err(lost)?;
    let hello = line(&mut r).map_err(lost)?;
    match hello["refused"].as_str() {
        Some("busy") => return Ok(Outcome::Busy),
        Some("newer") => return Ok(Outcome::Newer),
        _ => {}
    }
    let nonce = hello["nonce"].as_str().ok_or("The other device answered something else.")?;
    let body = serde_json::to_vec(copy).map_err(to_string_err)?;
    say(&mut w, serde_json::json!({ "proof": proof(nonce, code.trim()), "size": body.len() })).map_err(lost)?;
    let answer = line(&mut r).map_err(lost)?;
    if answer["locked"].as_bool() == Some(true) {
        return Ok(Outcome::Locked);
    }
    if let Some(left) = answer["wrong"].as_u64() {
        return Ok(Outcome::Wrong { left: left as u32 });
    }
    if answer["ok"].as_bool() != Some(true) {
        return Err("The other device answered something else.".into());
    }
    w.write_all(&body).map_err(lost)?;
    w.flush().map_err(lost)?;
    let done = line(&mut r).map_err(lost)?;
    if done["received"].as_bool() != Some(true) {
        return Err("The other device could not read the copy.".into());
    }
    let history = copy.library.history.len() + copy.library.profiles.iter().map(|p| p.history.len()).sum::<usize>();
    Ok(Outcome::Sent { history, profiles: copy.library.profiles.len() })
}

// ---- the receiver's side ------------------------------------------------------------

fn random() -> u64 {
    // Seeded from the system's randomness, as every `RandomState` is (stream.rs).
    std::collections::hash_map::RandomState::new().build_hasher().finish()
}

/// This device's name, as a sender shows it.
pub fn device_name() -> String {
    #[cfg(windows)]
    let name = std::env::var("COMPUTERNAME").ok();
    #[cfg(not(windows))]
    let name = std::fs::read_to_string("/proc/sys/kernel/hostname")
        .ok()
        .filter(|n| !matches!(n.trim(), "" | "localhost"));
    name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty()).unwrap_or_else(|| "Skrin".into())
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Listening,
    /// A copy came; it waits for the person's yes.
    Received,
    /// Too many wrong codes: it stopped listening.
    Locked,
    /// It was taken in.
    Taken,
    Stopped,
}

struct Shared {
    code: String,
    phase: Phase,
    wrong: u32,
    /// Who typed the last wrong code.
    wrong_from: Option<String>,
    copy: Option<CopyFile>,
}

/// One "Receive a library" screen's listening: dropped or stopped, it stops.
pub struct Receiver {
    shared: Arc<Mutex<Shared>>,
    stop: Arc<AtomicBool>,
    pub port: u16,
    /// Whether senders can find it by themselves (the discovery port was free).
    pub findable: bool,
    pub name: String,
}

impl Receiver {
    /// Listen with a new random code.
    pub fn start(name: &str) -> std::io::Result<Receiver> {
        Receiver::start_with(name, &format!("{:06}", random() % 1_000_000), DISCOVERY_PORT)
    }

    pub fn start_with(name: &str, code: &str, discovery: u16) -> std::io::Result<Receiver> {
        let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0))?;
        listener.set_nonblocking(true)?;
        let port = listener.local_addr()?.port();
        let shared = Arc::new(Mutex::new(Shared {
            code: code.to_string(),
            phase: Phase::Listening,
            wrong: 0,
            wrong_from: None,
            copy: None,
        }));
        let stop = Arc::new(AtomicBool::new(false));
        let udp = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, discovery)).ok();
        let findable = udp.is_some();
        if let Some(udp) = udp {
            let (stop, name) = (stop.clone(), name.to_string());
            std::thread::spawn(move || answer_finders(udp, &name, port, &stop));
        }
        {
            let (stop, shared) = (stop.clone(), shared.clone());
            std::thread::spawn(move || accept(listener, &shared, &stop));
        }
        Ok(Receiver { shared, stop, port, findable, name: name.to_string() })
    }

    pub fn phase(&self) -> Phase {
        self.shared.lock().map(|s| s.phase).unwrap_or(Phase::Stopped)
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Ok(mut s) = self.shared.lock() {
            if s.phase == Phase::Listening {
                s.phase = Phase::Stopped;
            }
        }
    }

    /// The copy that came, taken out (it is taken in once).
    pub fn take(&self) -> Option<CopyFile> {
        let mut s = self.shared.lock().ok()?;
        s.phase = Phase::Taken;
        s.copy.take()
    }
}

impl Drop for Receiver {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

fn answer_finders(udp: UdpSocket, name: &str, port: u16, stop: &AtomicBool) {
    let _ = udp.set_read_timeout(Some(Duration::from_millis(250)));
    let mut buf = [0u8; 64];
    let reply = serde_json::json!({ "skrin_copy": PROTOCOL, "name": name, "port": port }).to_string();
    while !stop.load(Ordering::SeqCst) {
        if let Ok((n, from)) = udp.recv_from(&mut buf) {
            if &buf[..n] == FIND_ASK {
                let _ = udp.send_to(reply.as_bytes(), from);
            }
        }
    }
}

fn accept(listener: TcpListener, shared: &Mutex<Shared>, stop: &AtomicBool) {
    while !stop.load(Ordering::SeqCst) {
        match listener.accept() {
            Ok((stream, from)) => {
                if let Err(e) = one_sender(stream, shared, stop) {
                    crate::log!("copy: a sender from {} failed: {e}", from.ip());
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(100)),
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    }
}

fn one_sender(stream: TcpStream, shared: &Mutex<Shared>, stop: &AtomicBool) -> std::io::Result<()> {
    stream.set_nonblocking(false)?;
    stream.set_read_timeout(Some(Duration::from_secs(30)))?;
    let mut w = stream.try_clone()?;
    let mut r = BufReader::new(stream);
    let hello = line(&mut r)?;
    let from = hello["from"].as_str().unwrap_or("another device").chars().take(80).collect::<String>();
    if hello["skrin_copy"].as_i64().unwrap_or(0) > PROTOCOL {
        return say(&mut w, serde_json::json!({ "refused": "newer" }));
    }
    let phase = shared.lock().map(|s| s.phase).unwrap_or(Phase::Stopped);
    if phase != Phase::Listening {
        return say(&mut w, serde_json::json!({ "refused": "busy" }));
    }
    let nonce = format!("{:016x}{:016x}", random(), random());
    say(&mut w, serde_json::json!({ "nonce": nonce }))?;
    let asked = line(&mut r)?;
    let size = asked["size"].as_u64().unwrap_or(u64::MAX);
    {
        let mut s = shared.lock().map_err(|_| std::io::Error::other("poisoned"))?;
        if s.phase != Phase::Listening {
            return say(&mut w, serde_json::json!({ "refused": "busy" }));
        }
        if asked["proof"].as_str() != Some(proof(&nonce, &s.code).as_str()) {
            s.wrong += 1;
            s.wrong_from = Some(from.clone());
            let left = CODE_TRIES.saturating_sub(s.wrong);
            crate::log!("copy: a wrong code from {from}, {left} tries left");
            if left == 0 {
                s.phase = Phase::Locked;
                stop.store(true, Ordering::SeqCst);
                return say(&mut w, serde_json::json!({ "locked": true }));
            }
            return say(&mut w, serde_json::json!({ "wrong": left }));
        }
    }
    if size > MAX_PAYLOAD {
        return say(&mut w, serde_json::json!({ "refused": "size" }));
    }
    say(&mut w, serde_json::json!({ "ok": true }))?;
    let mut body = Vec::with_capacity(size as usize);
    r.take(size).read_to_end(&mut body)?;
    if body.len() as u64 != size {
        return say(&mut w, serde_json::json!({ "received": false }));
    }
    let copy: CopyFile = match serde_json::from_slice(&body) {
        Ok(c) => c,
        Err(e) => {
            say(&mut w, serde_json::json!({ "received": false }))?;
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, e));
        }
    };
    // Closing the receive screen while the body was in flight wins
    // unless the complete copy was already handed to the screen.
    {
        let mut s = shared.lock().map_err(|_| std::io::Error::other("poisoned"))?;
        if s.phase != Phase::Listening || stop.load(Ordering::SeqCst) {
            drop(s);
            return say(&mut w, serde_json::json!({ "received": false }));
        }
        s.copy = Some(copy);
        s.phase = Phase::Received;
    }
    crate::log!("copy: received a library from {from} ({} bytes)", body.len());
    // One copy per screen: it listens no more.
    stop.store(true, Ordering::SeqCst);
    say(&mut w, serde_json::json!({ "received": true }))
}

// ---- before taking it in ------------------------------------------------------------

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct SentProfile {
    /// Its place in the copy, for [`Choice`].
    pub index: usize,
    pub name: String,
    pub is_child: bool,
    pub history: usize,
    /// The profile here it goes into without asking, if any.
    pub into: Option<i64>,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct HereProfile {
    pub id: i64,
    pub name: String,
}

/// What a copy holds and what will happen to it, for the screen.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Plan {
    pub from: String,
    pub history: usize,
    pub profiles: Vec<SentProfile>,
    /// The sent profiles to ask about (index into `profiles`), in order.
    pub questions: Vec<usize>,
    pub here: Vec<HereProfile>,
    /// Files with no sure place here: left out.
    pub unsure: Vec<Unsure>,
    /// The sending device's library folders not found here: add them here
    /// (a share's password is typed again).
    pub folders_missing: Vec<String>,
}

fn here_paths(conn: &Connection) -> rusqlite::Result<(Vec<HereRoot>, Vec<HereFile>)> {
    let mut s = conn.prepare("SELECT id, path FROM library_roots ORDER BY id")?;
    let roots = s
        .query_map([], |r| Ok(HereRoot { id: r.get(0)?, path: r.get(1)? }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut s = conn.prepare("SELECT root_id, path, size_bytes FROM media_files")?;
    let files = s
        .query_map([], |r| Ok(HereFile { root_id: r.get(0)?, path: r.get(1)?, size: r.get(2)? }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok((roots, files))
}

/// What taking `copy` in here would do, and what to ask first: a sent profile
/// that matches none here is asked about when this device has a profile of
/// its own that no sent one matches (else it is simply made).
pub fn plan(conn: &Connection, copy: &CopyFile) -> Result<Plan, String> {
    let here = crate::profiles::list(conn).map_err(to_string_err)?;
    let mut profiles = Vec::new();
    for (index, p) in copy.library.profiles.iter().enumerate() {
        profiles.push(SentProfile {
            index,
            name: p.name.clone(),
            is_child: p.is_child,
            history: p.history.len(),
            into: moving::found_profile(conn, p)?,
        });
    }
    let matched: HashSet<i64> = profiles.iter().filter_map(|p| p.into).collect();
    let own = here.iter().any(|h| !matched.contains(&h.id));
    let questions = if own { profiles.iter().filter(|p| p.into.is_none()).map(|p| p.index).collect() } else { Vec::new() };
    let (roots, files) = here_paths(conn).map_err(to_string_err)?;
    let (_, unsure, folders_missing) = map_paths(&copy.roots, &copy.files, &roots, &files);
    Ok(Plan {
        from: copy.from.clone(),
        history: copy.library.history.len() + profiles.iter().map(|p| p.history).sum::<usize>(),
        profiles,
        questions,
        here: here.into_iter().map(|h| HereProfile { id: h.id, name: h.name }).collect(),
        unsure,
        folders_missing,
    })
}

/// Take a copy in: Move's import with the path map and the person's choices.
pub fn take_in(conn: &mut Connection, copy: &CopyFile, choices: &HashMap<usize, Choice>) -> Result<MoveReport, String> {
    let (roots, files) = here_paths(conn).map_err(to_string_err)?;
    let (map, _, _) = map_paths(&copy.roots, &copy.files, &roots, &files);
    moving::import_with(conn, &copy.library, Some(&map), choices)
}

// ---- commands -------------------------------------------------------------------------

static RECEIVING: Mutex<Option<Receiver>> = Mutex::new(None);

#[derive(Debug, Serialize)]
pub struct ReceiveStatus {
    pub state: Phase,
    pub code: String,
    pub name: String,
    /// `ip:port` to type on the sender if it does not find this one.
    pub address: Option<String>,
    pub findable: bool,
    pub wrong: u32,
    pub left: u32,
    pub wrong_from: Option<String>,
    pub plan: Option<Plan>,
}

fn status(conn: &Connection, r: &Receiver) -> Result<ReceiveStatus, String> {
    let s = r.shared.lock().map_err(to_string_err)?;
    let plan = match (&s.copy, s.phase) {
        (Some(c), Phase::Received) => Some(plan(conn, c)?),
        _ => None,
    };
    Ok(ReceiveStatus {
        state: s.phase,
        code: s.code.clone(),
        name: r.name.clone(),
        address: local_ipv4().map(|ip| format!("{ip}:{}", r.port)),
        findable: r.findable,
        wrong: s.wrong,
        left: CODE_TRIES.saturating_sub(s.wrong),
        wrong_from: s.wrong_from.clone(),
        plan,
    })
}

/// Open the "Receive a library" screen: listen, with a new code.
#[tauri::command]
pub fn copy_receive_start(db: tauri::State<Db>) -> Result<ReceiveStatus, String> {
    let mut slot = RECEIVING.lock().map_err(to_string_err)?;
    if let Some(old) = slot.take() {
        old.stop();
    }
    let r = Receiver::start(&device_name()).map_err(|e| format!("Skrin could not listen on this network: {e}"))?;
    crate::log!("copy: listening on port {} (found by itself: {})", r.port, r.findable);
    let conn = db.0.lock().map_err(to_string_err)?;
    let out = status(&conn, &r);
    *slot = Some(r);
    out
}

#[tauri::command]
pub fn copy_receive_status(db: tauri::State<Db>) -> Result<Option<ReceiveStatus>, String> {
    let slot = RECEIVING.lock().map_err(to_string_err)?;
    let Some(r) = slot.as_ref() else { return Ok(None) };
    let conn = db.0.lock().map_err(to_string_err)?;
    status(&conn, r).map(Some)
}

/// The screen closed: listen no more, and forget a copy not taken in.
#[tauri::command]
pub fn copy_receive_stop() -> Result<(), String> {
    if let Some(r) = RECEIVING.lock().map_err(to_string_err)?.take() {
        r.stop();
        crate::log!("copy: stopped listening");
    }
    Ok(())
}

#[derive(Debug, Deserialize)]
pub struct Chosen {
    pub index: usize,
    #[serde(flatten)]
    pub choice: Choice,
}

#[tauri::command]
pub fn copy_receive_apply(db: tauri::State<Db>, choices: Vec<Chosen>) -> Result<MoveReport, String> {
    let copy = {
        let slot = RECEIVING.lock().map_err(to_string_err)?;
        let r = slot.as_ref().ok_or("Nothing was received.")?;
        if r.phase() != Phase::Received {
            return Err("Nothing was received.".into());
        }
        r.take().ok_or("Nothing was received.")?
    };
    let choices: HashMap<usize, Choice> = choices.into_iter().map(|c| (c.index, c.choice)).collect();
    let mut conn = db.0.lock().map_err(to_string_err)?;
    let report = take_in(&mut conn, &copy, &choices)?;
    crate::log!("copy: took in {report:?} from {}", copy.from);
    Ok(report)
}

#[tauri::command]
pub async fn copy_find() -> Result<Vec<Found>, String> {
    tauri::async_runtime::spawn_blocking(|| find(Duration::from_millis(1500))).await.map_err(to_string_err)
}

#[tauri::command]
pub async fn copy_send(db: tauri::State<'_, Db>, address: String, code: String) -> Result<Outcome, String> {
    let copy = {
        let conn = db.0.lock().map_err(to_string_err)?;
        build(&conn, &device_name()).map_err(to_string_err)?
    };
    let result = tauri::async_runtime::spawn_blocking(move || send(&address, &code, &copy))
        .await
        .map_err(to_string_err)??;
    crate::log!("copy: sent, {result:?}");
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profiles;

    fn library(tag: &str) -> Connection {
        static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = N.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("pn-copy-{tag}-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        crate::db::open(&dir.join("library.db")).unwrap()
    }

    fn root(conn: &Connection, id: i64, path: &str) {
        conn.execute("INSERT INTO library_roots (id, path, kind, added_at) VALUES (?1, ?2, 'movies', 0)", params![id, path])
            .unwrap();
    }

    fn file(conn: &Connection, id: i64, root: i64, path: &str, size: i64, title: Option<i64>) {
        let name = path.rsplit(['/', '\\']).next().unwrap();
        conn.execute(
            "INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension, size_bytes,
                 modified_at, first_seen_at, last_seen_at, match_status, title_id, parsed_title)
             VALUES (?1, ?2, ?3, '', ?4, 'mkv', ?5, 0, 0, 0, 'matched', ?6, 'x')",
            params![id, root, path, name, size, title],
        )
        .unwrap();
    }

    fn sent_root(path: &str, share: Option<&str>) -> SentRoot {
        SentRoot { path: path.into(), kind: "movies".into(), share: share.map(str::to_string) }
    }

    fn sent(root: usize, path: &str, rel: &str, size: i64, sample: bool) -> SentFile {
        SentFile { root: Some(root), path: path.into(), rel: rel.into(), size: Some(size), sample }
    }

    #[test]
    fn interrupted_copy_never_acknowledges_a_closed_screen_or_short_frame() {
        let copy = build(&sender(), "Sender").unwrap();
        let body = serde_json::to_vec(&copy).unwrap();
        for cancelled in [true, false] {
            let receiver = Receiver::start_with("Here", "123456", 0).unwrap();
            let address = format!("127.0.0.1:{}", receiver.port);
            let mut w = TcpStream::connect(&address).unwrap();
            w.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut r = BufReader::new(w.try_clone().unwrap());
            say(&mut w, serde_json::json!({"skrin_copy": PROTOCOL})).unwrap();
            let challenge = line(&mut r).unwrap();
            let proof = proof(challenge["nonce"].as_str().unwrap(), "123456");
            let size = body.len() + usize::from(!cancelled);
            say(&mut w, serde_json::json!({"proof": proof, "size": size})).unwrap();
            assert_eq!(line(&mut r).unwrap()["ok"], true);
            w.write_all(&body[..1]).unwrap();
            if cancelled {
                receiver.stop();
            }
            w.write_all(&body[1..]).unwrap();
            w.shutdown(std::net::Shutdown::Write).unwrap();
            assert_eq!(line(&mut r).unwrap()["received"], false);
            assert!(receiver.shared.lock().unwrap().copy.is_none());
            if cancelled {
                assert_eq!(receiver.phase(), Phase::Stopped);
            } else {
                assert_eq!(receiver.phase(), Phase::Listening);
                assert!(matches!(send(&address, "123456", &copy), Ok(Outcome::Sent { .. })));
                assert_eq!(receiver.phase(), Phase::Received);
            }
        }
    }

    #[test]
    fn a_share_is_the_same_folder_however_it_is_reached() {
        assert_eq!(share_key("smb://nas/Media/Films").as_deref(), Some("media/films"));
        assert_eq!(share_key("smb://192.168.1.5:445/media/films/").as_deref(), Some("media/films"));
        assert_eq!(share_key(r"\\NAS\Media\Films").as_deref(), Some("media/films"));
        assert_eq!(share_key("//nas/media").as_deref(), Some("media"));
        let mounts = "/dev/sda1 / ext4 rw 0 0\n//nas/media /mnt/nas cifs rw 0 0\n//nas/media/Films /mnt/nas\\040films cifs rw 0 0\n";
        assert_eq!(mount_share(mounts, "/mnt/nas/Shows").as_deref(), Some("media/shows"));
        assert_eq!(mount_share(mounts, "/mnt/nas films/A").as_deref(), Some("media/films/a"));
        assert_eq!(mount_share(mounts, "/home/films"), None);
        assert_eq!(
            gvfs_share("/run/user/1000/gvfs/smb-share:server=nas,share=media/Films").as_deref(),
            Some("media/films")
        );
        // A local folder has none (on any system; a drive letter is not mapped here).
        assert_eq!(share_key("/home/me/films"), None);
    }

    #[test]
    fn paths_are_matched_by_share_inner_path_and_size_and_the_unsure_listed() {
        // There: a NAS folder as a mapped drive, a local folder, a folder not here.
        let roots = vec![
            sent_root(r"Z:\Films", Some("media/films")),
            sent_root(r"D:\Clips", None),
            sent_root(r"E:\Old", None),
        ];
        let files = vec![
            sent(0, r"Z:\Films\A (2020)\a.mkv", "A (2020)/a.mkv", 100, false),
            // Same name, other size: not this file.
            sent(0, r"Z:\Films\B\b.mkv", "B/b.mkv", 200, false),
            // In two folders here, neither on the same share: not guessed.
            sent(1, r"D:\Clips\c.mkv", "c.mkv", 300, false),
            sent(1, r"D:\Clips\d.mkv", "d.mkv", 400, true),
            sent(2, r"E:\Old\e.mkv", "e.mkv", 500, true),
        ];
        let here_roots = vec![
            HereRoot { id: 1, path: "smb://nas/media/Films".into() },
            HereRoot { id: 2, path: "/home/tv/clips".into() },
            HereRoot { id: 3, path: "/home/tv/more".into() },
        ];
        let f = |root_id, path: &str, size| HereFile { root_id, path: path.into(), size: Some(size) };
        let here_files = vec![
            f(1, "smb://nas/media/Films/A (2020)/a.mkv", 100),
            f(1, "smb://nas/media/Films/B/b.mkv", 201),
            f(2, "/home/tv/clips/c.mkv", 300),
            f(3, "/home/tv/more/c.mkv", 300),
            f(2, "/home/tv/clips/d.mkv", 400),
        ];
        let (map, unsure, missing) = map_paths(&roots, &files, &here_roots, &here_files);
        assert_eq!(map.files.get(r"Z:\Films\A (2020)\a.mkv").map(String::as_str), Some("smb://nas/media/Films/A (2020)/a.mkv"));
        assert_eq!(map.files.get(r"D:\Clips\d.mkv").map(String::as_str), Some("/home/tv/clips/d.mkv"));
        assert_eq!(map.files.len(), 2);
        assert_eq!(
            unsure,
            vec![
                Unsure { path: r"Z:\Films\B\b.mkv".into(), why: "not-here" },
                Unsure { path: r"D:\Clips\c.mkv".into(), why: "several" },
            ]
        );
        // The NAS folder by its share, the local one by where its files are.
        assert_eq!(map.roots.get(r"Z:\Films").map(String::as_str), Some("smb://nas/media/Films"));
        assert_eq!(map.roots.get(r"D:\Clips").map(String::as_str), Some("/home/tv/clips"));
        assert_eq!(missing, vec![r"E:\Old".to_string()]);

        // Two here fit, one on the same share: that one.
        let roots = vec![sent_root("Z:/Films", Some("media/films"))];
        let files = vec![sent(0, "Z:/Films/x.mkv", "x.mkv", 9, false)];
        let here_roots = vec![
            HereRoot { id: 1, path: "/mnt/backup".into() },
            HereRoot { id: 2, path: "smb://10.0.0.2/media/films".into() },
        ];
        let here_files = vec![f(1, "/mnt/backup/x.mkv", 9), f(2, "smb://10.0.0.2/media/films/x.mkv", 9)];
        let (map, unsure, _) = map_paths(&roots, &files, &here_roots, &here_files);
        assert_eq!(map.files.get("Z:/Films/x.mkv").map(String::as_str), Some("smb://10.0.0.2/media/films/x.mkv"));
        assert!(unsure.is_empty());
    }

    /// A library with two profiles and one watched film each, a playlist and a
    /// chosen version naming its file, and sign-ins and passwords that must
    /// stay behind.
    fn sender() -> Connection {
        let conn = library("send");
        root(&conn, 1, r"Z:\Films");
        conn.execute_batch(
            "INSERT INTO titles (id, kind, provider, provider_id, imdb_id, tmdb_id, title, fetched_at) VALUES
                (1, 'movie', 'tmdb', '100', 'tt0000100', '100', 'Example Film', 0),
                (2, 'movie', 'tmdb', '200', 'tt0000200', '200', 'Other Film', 0);",
        )
        .unwrap();
        file(&conn, 1, 1, r"Z:\Films\A\a.mkv", 111, Some(1));
        file(&conn, 2, 1, r"Z:\Films\B\b.mkv", 222, Some(2));
        let kid = profiles::add(&conn, "Kid", None, true).unwrap();
        profiles::set_roots(&conn, kid.id, &[1]).unwrap();
        conn.execute_batch(&format!(
            "UPDATE profiles SET name = 'Anna' WHERE id = 1;
             INSERT INTO watch_history (kind, provider, provider_id, label, position_secs, duration_secs, completed, updated_at, profile_id)
                VALUES ('movie', 'tmdb', '100', 'Example Film', 3000, 3000, 1, 50, 1),
                       ('movie', 'tmdb', '200', 'Other Film', 600, 3000, 0, 60, {kid});
             INSERT INTO playlists (id, name, created_at, updated_at, profile_id) VALUES (1, 'Weekend', 0, 0, 1);
             INSERT INTO playlist_items (playlist_id, position, file_id, path) VALUES (1, 0, 2, 'Z:\\Films\\B\\b.mkv');
             INSERT INTO version_choice (kind, provider, provider_id, path, key, updated_at)
                VALUES ('movie', 'tmdb', '100', 'Z:\\Films\\A\\a.mkv', 'k', 1);
             INSERT INTO settings (key, value) VALUES ('simkl_access_token', 'TOKEN-S'), ('trakt_refresh_token', 'TOKEN-T'),
                 ('share_login:smb://nas/media', 'LOGIN-U'), ('opensubtitles_password', 'PASS-O'), ('omdb_api_key', 'KEY-O');
             INSERT INTO profile_settings (profile_id, key, value) VALUES ({kid}, 'trakt_access_token', 'TOKEN-K');",
            kid = kid.id
        ))
        .unwrap();
        conn
    }

    #[test]
    fn nothing_secret_travels() {
        let conn = sender();
        let copy = build(&conn, "Desk").unwrap();
        let json = serde_json::to_string(&copy).unwrap();
        for secret in ["TOKEN-S", "TOKEN-T", "TOKEN-K", "LOGIN-U", "PASS-O", "KEY-O", "share_login", "access_token", "household_pin", "pin_hash"] {
            assert!(!json.to_lowercase().contains(&secret.to_lowercase()), "{secret} must not travel");
        }
        // What it does carry: both profiles, the folder, the named files with their sizes.
        assert_eq!(copy.library.profiles.len(), 2);
        assert_eq!(copy.roots[0].path, r"Z:\Films");
        let b = copy.files.iter().find(|f| f.path.ends_with("b.mkv")).unwrap();
        assert_eq!((b.rel.as_str(), b.size, b.sample), ("b/b.mkv", Some(222), false));
    }

    /// The receiver: its own profiles "Me" (unnamed) and "Tom", the same films
    /// under another path, and one film of its own already watched by Tom.
    fn receiver() -> Connection {
        let conn = library("recv");
        root(&conn, 7, "smb://nas/media/Films");
        conn.execute_batch(
            "INSERT INTO titles (id, kind, provider, provider_id, imdb_id, tmdb_id, title, fetched_at) VALUES
                (1, 'movie', 'tmdb', '100', 'tt0000100', '100', 'Example Film', 0),
                (2, 'movie', 'tmdb', '200', 'tt0000200', '200', 'Other Film', 0);",
        )
        .unwrap();
        file(&conn, 21, 7, "smb://nas/media/Films/A/a.mkv", 111, Some(1));
        file(&conn, 22, 7, "smb://nas/media/Films/B/b.mkv", 222, Some(2));
        profiles::add(&conn, "Tom", None, false).unwrap();
        conn
    }

    fn rows(conn: &Connection, profile: i64) -> Vec<(String, i64)> {
        let mut s = conn
            .prepare("SELECT provider_id, completed FROM watch_history WHERE profile_id = ?1 ORDER BY provider_id")
            .unwrap();
        s.query_map([profile], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().map(Result::unwrap).collect()
    }

    fn id_of(conn: &Connection, name: &str) -> Option<i64> {
        conn.query_row("SELECT id FROM profiles WHERE name = ?1", [name], |r| r.get(0)).optional().unwrap()
    }

    #[test]
    fn merging_into_a_receiver_with_its_own_profiles_asks_and_does_each_choice() {
        let copy = build(&sender(), "Desk").unwrap();
        let copy: CopyFile = serde_json::from_str(&serde_json::to_string(&copy).unwrap()).unwrap();
        let tom = id_of(&receiver(), "Tom").unwrap();

        // Neither Anna nor Kid is here, and "Me" and Tom are this device's own: both asked.
        let conn = receiver();
        let p = plan(&conn, &copy).unwrap();
        assert_eq!(p.questions, vec![0, 1]);
        assert_eq!(p.history, 2);
        assert!(p.unsure.is_empty() && p.folders_missing.is_empty(), "{p:?}");
        assert_eq!(p.here.iter().map(|h| h.name.as_str()).collect::<Vec<_>>(), ["", "Tom"]);

        // Anna as new, Kid into Tom.
        let mut conn = receiver();
        let choices = HashMap::from([(0, Choice::New), (1, Choice::Into { id: tom })]);
        let report = take_in(&mut conn, &copy, &choices).unwrap();
        assert_eq!(report.profiles_added, 1);
        let anna = id_of(&conn, "Anna").unwrap();
        assert_eq!(rows(&conn, anna), vec![("100".to_string(), 1)]);
        assert_eq!(rows(&conn, tom), vec![("200".to_string(), 0)]);
        assert_eq!(rows(&conn, 1), vec![], "the unnamed profile here is left alone");
        // The playlist's item and the chosen version point at this device's file.
        let item: (Option<i64>, String) = conn
            .query_row("SELECT file_id, path FROM playlist_items", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!(item, (Some(22), "smb://nas/media/Films/B/b.mkv".to_string()));
        let chosen: String = conn.query_row("SELECT path FROM version_choice", [], |r| r.get(0)).unwrap();
        assert_eq!(chosen, "smb://nas/media/Films/A/a.mkv");
        // No secret arrived.
        let secrets: i64 = conn
            .query_row(
                "SELECT (SELECT COUNT(*) FROM settings WHERE key LIKE '%token%' OR key LIKE 'share_login%' OR key LIKE '%password%')
                      + (SELECT COUNT(*) FROM profile_settings WHERE key LIKE '%token%')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(secrets, 0);

        // Skip both: nothing of theirs arrives, no profile is made.
        let mut conn = receiver();
        let skip = HashMap::from([(0, Choice::Skip), (1, Choice::Skip)]);
        take_in(&mut conn, &copy, &skip).unwrap();
        assert_eq!(id_of(&conn, "Anna"), None);
        assert_eq!(conn.query_row("SELECT COUNT(*) FROM watch_history", [], |r| r.get::<_, i64>(0)).unwrap(), 0);

        // Kid as new: made a child, its folder by the path map (not its last name).
        let mut conn = receiver();
        take_in(&mut conn, &copy, &HashMap::from([(0, Choice::Skip), (1, Choice::New)])).unwrap();
        let kid = id_of(&conn, "Kid").unwrap();
        assert_eq!(profiles::roots(&conn, kid).unwrap(), vec![7]);
        assert_eq!(rows(&conn, kid), vec![("200".to_string(), 0)]);

        // A receiver whose only profile matches a sent one by name asks nothing.
        let conn = library("recv-anna");
        conn.execute("UPDATE profiles SET name = 'Anna' WHERE id = 1", []).unwrap();
        let p = plan(&conn, &copy).unwrap();
        assert!(p.questions.is_empty());
        assert_eq!(p.profiles[0].into, Some(1));
        assert_eq!(p.folders_missing, vec![r"Z:\Films".to_string()]);
        assert_eq!(p.unsure.len(), 2, "both named files are listed: no folder here");
    }

    #[test]
    fn the_code_guards_the_copy_and_three_wrong_ones_stop_it() {
        let copy = build(&sender(), "Desk").unwrap();
        // A discovery port of its own, so other tests' receivers do not answer.
        let r = Receiver::start_with("Living room", "123456", 47_691).unwrap();
        let found = find_on(47_691);
        assert_eq!(found.len(), 1, "{found:?}");
        assert_eq!(found[0].name, "Living room");
        let address = format!("127.0.0.1:{}", r.port);

        assert_eq!(send(&address, "000000", &copy).unwrap(), Outcome::Wrong { left: 2 });
        assert_eq!(send(&address, "111111", &copy).unwrap(), Outcome::Wrong { left: 1 });
        assert_eq!(r.phase(), Phase::Listening);
        assert_eq!(send(&address, "222222", &copy).unwrap(), Outcome::Locked);
        assert_eq!(r.phase(), Phase::Locked);
        // It no longer listens: even the right code finds nobody.
        std::thread::sleep(Duration::from_millis(300));
        assert!(send(&address, "123456", &copy).is_err());
        assert!(r.take().is_none());

        // The right code: the copy arrives, once.
        let r = Receiver::start_with("Living room", "654321", 47_692).unwrap();
        let address = format!("127.0.0.1:{}", r.port);
        assert_eq!(send(&address, " 654321 ", &copy).unwrap(), Outcome::Sent { history: 2, profiles: 2 });
        assert_eq!(r.phase(), Phase::Received);
        assert_eq!(send(&address, "654321", &copy).ok(), None, "it stopped listening after one");
        let got = r.take().unwrap();
        assert_eq!(got.from, "Desk");
        assert_eq!(got.library.profiles.len(), 2);
    }

    /// [`find`] on a test's own port: first a port nobody listens on (on
    /// Windows its "unreachable" came back as a reset on the next read, and
    /// the search stopped there, finding nothing on a real network), then it.
    fn find_on(port: u16) -> Vec<Found> {
        let closed = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).unwrap().local_addr().unwrap();
        ask(&[closed, SocketAddr::from((Ipv4Addr::LOCALHOST, port))], Duration::from_millis(800))
    }
}
