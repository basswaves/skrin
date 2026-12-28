//! The report handed to a phone or a computer over the home network, for a TV:
//! nothing on it takes a file, so the report's card shows a QR code and the
//! phone fetches the zip from Skrin itself.
//!
//! It listens only while the card is open, [`OPEN_FOR`] at most, on the one
//! address the code shows and no other network of the TV's, and has two
//! things to give: a small page and the one zip `make_report` saved. Nothing is
//! received and no other path is read. The address ends in six digits, so the
//! one a phone scans is also short enough to type; [`TRIES`] different wrong
//! ones and it stops, as Copy a library does (copying.rs). It is plain HTTP: no
//! authority signs a certificate for a home address, and a browser warns harder
//! about an unsigned one. The names are out of the file already (hide.rs).
//!
//! Browsers open connections they never use, ask twice, and ask for an icon:
//! each connection has its own thread, any number of fetches is fine, and only
//! a path of six digits counts as a try.

use crate::util::to_string_err;
use serde::Serialize;
use std::collections::HashSet;
use std::fs::File;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, Shutdown, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// How long a card left open goes on handing the report out.
const OPEN_FOR: Duration = Duration::from_secs(10 * 60);
/// The card asks how it goes once a second. When nobody has for this long, there
/// is no card: its page was loaded anew, or Android put Skrin to sleep behind
/// another app.
const UNWATCHED: Duration = Duration::from_secs(20);
/// A zip on its way when the time is up may arrive, but not for ever.
const LAST_ONE: Duration = Duration::from_secs(2 * 60);
/// Different wrong codes before it stops.
const TRIES: usize = 3;
/// Connections at once; more are closed unanswered.
const AT_ONCE: usize = 16;
/// For a whole request to arrive, and for the other end to take some of an answer.
const ASK_WAIT: Duration = Duration::from_secs(10);
const TAKE_WAIT: Duration = Duration::from_secs(30);
/// `BUG_REPORT_FORM` in ui/report.ts; a test holds them together.
const FORM: &str = "https://github.com/basswaves/skrin/issues/new?template=bug_report.yml";

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Open,
    /// Too many wrong codes.
    Locked,
    /// Nobody closed the card in time.
    Expired,
    Stopped,
}

struct Shared {
    code: String,
    file: PathBuf,
    phase: Phase,
    wrong: HashSet<String>,
    /// The page was asked for with the right code.
    visited: bool,
    /// The whole zip went out, and the other end closed after it.
    fetched: bool,
    /// Zips on their way out now: the time running out waits for them.
    sending: usize,
    /// Nothing new is handed out after this.
    until: Instant,
    /// When the card last asked.
    watched: Instant,
}

struct Server {
    shared: Arc<Mutex<Shared>>,
    stop: Arc<AtomicBool>,
    port: u16,
}

impl Server {
    /// Listens on `ip` alone: the address in the code (a test's stays on this
    /// computer, as copying.rs's do).
    fn start(ip: Ipv4Addr, file: &Path, code: &str, open_for: Duration) -> std::io::Result<Server> {
        let listener = TcpListener::bind((ip, 0))?;
        listener.set_nonblocking(true)?;
        let port = listener.local_addr()?.port();
        let shared = Arc::new(Mutex::new(Shared {
            code: code.to_string(),
            file: file.to_path_buf(),
            phase: Phase::Open,
            wrong: HashSet::new(),
            visited: false,
            fetched: false,
            sending: 0,
            until: Instant::now() + open_for,
            watched: Instant::now(),
        }));
        let stop = Arc::new(AtomicBool::new(false));
        {
            let (shared, stop) = (shared.clone(), stop.clone());
            std::thread::spawn(move || accept(&listener, &shared, &stop));
        }
        Ok(Server { shared, stop, port })
    }

    fn close(&self) {
        self.stop.store(true, Ordering::SeqCst);
        end(&self.shared, Phase::Stopped);
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.close();
    }
}

/// Over, for the first reason there was.
fn end(shared: &Mutex<Shared>, why: Phase) {
    if let Ok(mut s) = shared.lock() {
        if s.phase == Phase::Open {
            s.phase = why;
        }
    }
}

fn accept(listener: &TcpListener, shared: &Arc<Mutex<Shared>>, stop: &Arc<AtomicBool>) {
    let busy = Arc::new(AtomicUsize::new(0));
    while !stop.load(Ordering::SeqCst) {
        let now = Instant::now();
        let over = match shared.lock() {
            Ok(s) if now >= s.watched + UNWATCHED => Some(Phase::Stopped),
            Ok(s) => (now >= s.until && (s.sending == 0 || now >= s.until + LAST_ONE)).then_some(Phase::Expired),
            Err(_) => Some(Phase::Stopped),
        };
        if let Some(why) = over {
            crate::log!("report: no longer handed out ({why:?})");
            end(shared, why);
            stop.store(true, Ordering::SeqCst);
            return;
        }
        let Ok((stream, _)) = listener.accept() else {
            std::thread::sleep(Duration::from_millis(50));
            continue;
        };
        if busy.fetch_add(1, Ordering::SeqCst) >= AT_ONCE {
            busy.fetch_sub(1, Ordering::SeqCst);
            continue;
        }
        let (shared, stop, busy) = (shared.clone(), stop.clone(), busy.clone());
        std::thread::spawn(move || {
            if let Err(e) = answer(stream, &shared, &stop) {
                // Browsers drop connections all the time; the log says it once each.
                crate::log!("report: a fetch ended early: {e}");
            }
            busy.fetch_sub(1, Ordering::SeqCst);
        });
    }
}

/// The request line's method and path; `None` for a connection that asked nothing.
fn asked(stream: &mut TcpStream) -> std::io::Result<Option<(String, String)>> {
    let until = Instant::now() + ASK_WAIT;
    let mut seen = Vec::new();
    let mut buf = [0u8; 2048];
    while !seen.windows(4).any(|w| w == b"\r\n\r\n") {
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() || seen.len() > 32 * 1024 {
            return Ok(None);
        }
        stream.set_read_timeout(Some(left))?;
        match stream.read(&mut buf) {
            Ok(0) => return Ok(None),
            Ok(n) => seen.extend_from_slice(&buf[..n]),
            Err(e) if matches!(e.kind(), std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock) => return Ok(None),
            Err(e) => return Err(e),
        }
    }
    let text = String::from_utf8_lossy(&seen);
    let mut words = text.lines().next().unwrap_or("").split(' ');
    let (Some(method), Some(target)) = (words.next(), words.next()) else { return Ok(None) };
    let path = target.split(['?', '#']).next().unwrap_or("").to_string();
    Ok(Some((method.to_string(), path)))
}

enum Give {
    Page,
    Zip,
    Nothing,
}

/// What `path` may have. A wrong code is counted here.
fn what(path: &str, name: &str, shared: &Mutex<Shared>, stop: &AtomicBool) -> Give {
    let mut parts = path.trim_start_matches('/').splitn(2, '/');
    let (code, rest) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    if code.len() != 6 || !code.bytes().all(|b| b.is_ascii_digit()) {
        return Give::Nothing;
    }
    let Ok(mut s) = shared.lock() else { return Give::Nothing };
    if s.phase != Phase::Open || Instant::now() >= s.until {
        return Give::Nothing;
    }
    if code != s.code {
        // The same wrong one again is a browser asking twice, not a guess.
        if s.wrong.insert(code.to_string()) {
            crate::log!("report: a wrong code, {} of {TRIES}", s.wrong.len());
        }
        if s.wrong.len() >= TRIES {
            s.phase = Phase::Locked;
            stop.store(true, Ordering::SeqCst);
        }
        return Give::Nothing;
    }
    match rest {
        "" => {
            s.visited = true;
            Give::Page
        }
        r if r == name => Give::Zip,
        _ => Give::Nothing,
    }
}

fn head(status: &str, kind: &str, length: u64, more: &str) -> String {
    format!(
        "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {length}\r\nCache-Control: no-store\r\n\
         X-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n\
         Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\n{more}Connection: close\r\n\r\n"
    )
}

fn answer(mut stream: TcpStream, shared: &Mutex<Shared>, stop: &AtomicBool) -> std::io::Result<()> {
    stream.set_nonblocking(false)?;
    let Some((method, path)) = asked(&mut stream)? else { return Ok(()) };
    stream.set_write_timeout(Some(TAKE_WAIT))?;
    let only_head = method == "HEAD";
    let (file, code) = match shared.lock() {
        Ok(s) => (s.file.clone(), s.code.clone()),
        Err(_) => return Ok(()),
    };
    let name = file.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let give = if only_head || method == "GET" { what(&path, &name, shared, stop) } else { Give::Nothing };
    let text = |stream: &mut TcpStream, status: &str, page: &str| {
        stream.write_all(head(status, "text/html; charset=utf-8", page.len() as u64, "").as_bytes())?;
        if !only_head {
            stream.write_all(page.as_bytes())?;
        }
        finish(stream).map(|_| ())
    };
    match give {
        Give::Nothing => text(&mut stream, "404 Not Found", &page(NOT_HERE)),
        Give::Page => {
            let size = std::fs::metadata(&file)?.len();
            text(&mut stream, "200 OK", &page(&steps(&code, &name, size)))
        }
        Give::Zip => {
            let mut zip = File::open(&file)?;
            let size = zip.metadata()?.len();
            let more = format!("Content-Disposition: attachment; filename=\"{name}\"\r\n");
            stream.write_all(head("200 OK", "application/zip", size, &more).as_bytes())?;
            if only_head {
                return finish(&mut stream).map(|_| ());
            }
            let _sending = Sending::new(shared);
            let mut buf = vec![0u8; 64 * 1024];
            loop {
                if stop.load(Ordering::SeqCst) {
                    return Err(std::io::Error::other("the card was closed"));
                }
                let n = zip.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                stream.write_all(&buf[..n])?;
            }
            // Written is not arrived: said only when the other end closed after it.
            if finish(&mut stream)? {
                if let Ok(mut s) = shared.lock() {
                    s.fetched = true;
                }
                crate::log!("report: fetched, {size} bytes");
            }
            Ok(())
        }
    }
}

/// One zip on its way out, counted however it ends.
struct Sending<'a>(&'a Mutex<Shared>);

impl<'a> Sending<'a> {
    fn new(shared: &'a Mutex<Shared>) -> Self {
        if let Ok(mut s) = shared.lock() {
            s.sending += 1;
        }
        Sending(shared)
    }
}

impl Drop for Sending<'_> {
    fn drop(&mut self) {
        if let Ok(mut s) = self.0.lock() {
            s.sending -= 1;
        }
    }
}

/// Nothing more to send; whether the other end then closed too. Closing at
/// once, with something of theirs unread, would cut off what is on its way.
fn finish(stream: &mut TcpStream) -> std::io::Result<bool> {
    stream.flush()?;
    stream.shutdown(Shutdown::Write)?;
    let until = Instant::now() + TAKE_WAIT;
    let mut buf = [0u8; 1024];
    loop {
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Ok(false);
        }
        stream.set_read_timeout(Some(left))?;
        match stream.read(&mut buf) {
            Ok(0) => return Ok(true),
            Ok(_) => {}
            Err(_) => return Ok(false),
        }
    }
}

const NOT_HERE: &str = "<h1>Nothing here</h1><p>Check the address on the TV: it ends in six digits, and works only while the report’s card is open there.</p>";

fn steps(code: &str, name: &str, size: u64) -> String {
    let size = if size < 1_000_000 { format!("{} KB", size.div_ceil(1000)) } else { format!("{:.1} MB", size as f64 / 1e6) };
    format!(
        "<h1>Skrin report</h1>\
         <p>Straight from your TV, over your home network. The names of your films, folders, servers and accounts are replaced in it.</p>\
         <h2>1. Save it on this device</h2>\
         <p><a class=\"b\" href=\"/{code}/{name}\" download>Save the report</a></p>\
         <p class=\"q\">{name}, {size}. The browser may say the download is not secure, because it comes from your TV and not from a website. Choose Keep.</p>\
         <h2>2. Attach it</h2>\
         <p><a class=\"b\" href=\"{FORM}\" target=\"_blank\" rel=\"noopener noreferrer\">Open the report form</a></p>\
         <p class=\"q\">Say what happened, and attach the file you saved. The form is on GitHub and needs an account there. If somebody asked you for the report, you can send them the file instead.</p>"
    )
}

fn page(body: &str) -> String {
    format!(
        "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
         <title>Skrin report</title><style>\
         body{{margin:0 auto;padding:1.5rem;max-width:32rem;background:#0f0f12;color:#f2f2f4;font:1.05rem/1.5 system-ui,sans-serif}}\
         h1{{font-size:1.6rem}}h2{{font-size:1.15rem;margin:2rem 0 .75rem}}.q{{color:#b4b4bc;font-size:.95rem;overflow-wrap:anywhere}}\
         .b{{display:inline-block;padding:.8rem 1.2rem;border-radius:.6rem;background:#f2f2f4;color:#0f0f12;font-weight:700;text-decoration:none}}\
         </style><body>{body}</body></html>"
    )
}

// ---- commands -------------------------------------------------------------------------

static SERVING: Mutex<Option<Server>> = Mutex::new(None);

#[derive(Debug, Serialize)]
pub struct Handing {
    pub state: Phase,
    /// What to scan or type.
    pub url: String,
    pub visited: bool,
    pub fetched: bool,
}

/// Of this device's addresses, as Android lists them (StoragePlugin.kt, no
/// VPN's among them), the one the others at home reach it by: where the default
/// route leaves from if that is one of them, else the first.
fn home_address(listed: &[String], route: Option<Ipv4Addr>) -> Option<Ipv4Addr> {
    let listed: Vec<Ipv4Addr> = listed.iter().filter_map(|a| a.parse().ok()).collect();
    route.filter(|r| listed.contains(r)).or(listed.first().copied())
}

/// Hand out the report `make_report` saved at `path`, with a new code. `None`
/// when this device is on no network.
#[tauri::command]
pub fn report_serve_start(path: String, addresses: Vec<String>) -> Result<Option<Handing>, String> {
    let mut slot = SERVING.lock().map_err(to_string_err)?;
    *slot = None;
    let path = super::saved_report(&path)?;
    let Some(ip) = home_address(&addresses, crate::copying::local_ipv4()) else {
        crate::log!("report: no home network to hand it out on");
        return Ok(None);
    };
    let code = format!("{:06}", crate::copying::random() % 1_000_000);
    let server = Server::start(ip, path, &code, OPEN_FOR).map_err(|e| format!("Skrin could not listen on this network: {e}"))?;
    crate::log!("report: handing it out on port {}", server.port);
    let out = handing(&server, ip)?;
    *slot = Some(server);
    *ADDRESS.lock().map_err(to_string_err)? = Some(ip);
    Ok(Some(out))
}

/// The address in the code shown now.
static ADDRESS: Mutex<Option<Ipv4Addr>> = Mutex::new(None);

fn handing(server: &Server, ip: Ipv4Addr) -> Result<Handing, String> {
    let s = server.shared.lock().map_err(to_string_err)?;
    Ok(Handing {
        state: s.phase,
        url: format!("http://{ip}:{}/{}", server.port, s.code),
        visited: s.visited,
        fetched: s.fetched,
    })
}

#[tauri::command]
pub fn report_serve_status() -> Result<Option<Handing>, String> {
    let slot = SERVING.lock().map_err(to_string_err)?;
    let ip = *ADDRESS.lock().map_err(to_string_err)?;
    match (slot.as_ref(), ip) {
        (Some(server), Some(ip)) => {
            server.shared.lock().map_err(to_string_err)?.watched = Instant::now();
            handing(server, ip).map(Some)
        }
        _ => Ok(None),
    }
}

/// The card closed: hand out nothing more.
#[tauri::command]
pub fn report_serve_stop() -> Result<(), String> {
    if SERVING.lock().map_err(to_string_err)?.take().is_some() {
        crate::log!("report: no longer handed out");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const CODE: &str = "482913";

    struct Made {
        server: Server,
        dir: PathBuf,
        bytes: Vec<u8>,
    }

    impl Drop for Made {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn made(tag: &str, size: usize, open_for: Duration) -> Made {
        let dir = std::env::temp_dir().join(format!("skrin-serve-{tag}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let bytes: Vec<u8> = (0..size).map(|i| (i % 251) as u8).collect();
        let file = dir.join("skrin-report-1.zip");
        std::fs::write(&file, &bytes).unwrap();
        Made { server: Server::start(Ipv4Addr::LOCALHOST, &file, CODE, open_for).unwrap(), dir, bytes }
    }

    fn connect(m: &Made) -> TcpStream {
        let s = TcpStream::connect((Ipv4Addr::LOCALHOST, m.server.port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
        s
    }

    fn ask(m: &Made, line: &str) -> (String, Vec<u8>) {
        let mut s = connect(m);
        s.write_all(format!("{line} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes()).unwrap();
        let mut all = Vec::new();
        s.read_to_end(&mut all).unwrap();
        let at = all.windows(4).position(|w| w == b"\r\n\r\n").unwrap() + 4;
        (String::from_utf8(all[..at].to_vec()).unwrap(), all[at..].to_vec())
    }

    /// Fetched or not, nothing new starts after the time, also while a zip is
    /// still on its way out.
    #[test]
    fn a_fetch_on_its_way_does_not_keep_the_door_open() {
        let m = made("after-the-time", 1000, Duration::from_secs(60));
        m.server.shared.lock().unwrap().sending = 1;
        assert!(ask(&m, &format!("GET /{CODE}")).0.starts_with("HTTP/1.1 200"));
        m.server.shared.lock().unwrap().until = Instant::now();
        assert!(ask(&m, &format!("GET /{CODE}/skrin-report-1.zip")).0.starts_with("HTTP/1.1 404"));
        assert_eq!(phase(&m), Phase::Open);
        m.server.shared.lock().unwrap().sending = 0;
        ends(&m, Phase::Expired);
    }

    #[test]
    fn with_no_card_that_asks_it_stops() {
        let m = made("unwatched", 1000, Duration::from_secs(60));
        let mut s = m.server.shared.lock().unwrap();
        s.watched = s.watched.checked_sub(UNWATCHED).unwrap();
        drop(s);
        ends(&m, Phase::Stopped);
    }

    fn ends(m: &Made, how: Phase) {
        for _ in 0..100 {
            if phase(m) != Phase::Open {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        assert_eq!(phase(m), how);
    }

    fn phase(m: &Made) -> Phase {
        m.server.shared.lock().unwrap().phase
    }

    fn until(what: impl Fn() -> bool) {
        let end = Instant::now() + Duration::from_secs(10);
        while !what() {
            assert!(Instant::now() < end, "it did not happen in 10 s");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    #[test]
    fn the_page_leads_to_the_whole_zip_as_often_as_asked() {
        let m = made("whole", 3_000_000, OPEN_FOR);
        let (head, page) = ask(&m, &format!("GET /{CODE}"));
        assert!(head.starts_with("HTTP/1.1 200"), "{head}");
        let page = String::from_utf8(page).unwrap();
        assert!(page.contains(&format!("href=\"/{CODE}/skrin-report-1.zip\"")) && page.contains(FORM), "{page}");
        let seen = |m: &Made| m.server.shared.lock().map(|s| (s.visited, s.fetched)).unwrap();
        assert_eq!(seen(&m), (true, false));

        // Asking what is there is not fetching it.
        let (head, body) = ask(&m, &format!("HEAD /{CODE}/skrin-report-1.zip"));
        assert!(head.contains("Content-Length: 3000000\r\n") && body.is_empty(), "{head}");
        assert_eq!(seen(&m), (true, false));
        for _ in 0..2 {
            let (head, zip) = ask(&m, &format!("GET /{CODE}/skrin-report-1.zip?x=1"));
            assert!(head.contains("attachment; filename=\"skrin-report-1.zip\""), "{head}");
            assert!(zip == m.bytes);
        }
        until(|| seen(&m).1);
    }

    #[test]
    fn three_different_wrong_codes_stop_it_and_nothing_else_counts() {
        let m = made("codes", 10, OPEN_FOR);
        for path in ["/", "/favicon.ico", "/48291", "/4829133", "/../library.db", "/111111", "/111111", "/111111/skrin-report-1.zip"] {
            assert!(ask(&m, &format!("GET {path}")).0.starts_with("HTTP/1.1 404"), "{path}");
        }
        assert!(ask(&m, &format!("POST /{CODE}")).0.starts_with("HTTP/1.1 404"));
        assert!(ask(&m, &format!("GET /{CODE}/../library.db")).0.starts_with("HTTP/1.1 404"));
        ask(&m, "GET /222222");
        assert_eq!(phase(&m), Phase::Open);
        ask(&m, "GET /333333");
        assert_eq!(phase(&m), Phase::Locked);
        until(|| TcpStream::connect((Ipv4Addr::LOCALHOST, m.server.port)).is_err());
    }

    #[test]
    fn silent_connections_do_not_hold_up_the_one_that_asks() {
        let m = made("silent", 1000, OPEN_FOR);
        let _silent: Vec<TcpStream> = (0..5).map(|_| connect(&m)).collect();
        let at = Instant::now();
        assert!(ask(&m, &format!("GET /{CODE}/skrin-report-1.zip")).1 == m.bytes);
        assert!(at.elapsed() < Duration::from_secs(5), "{:?}", at.elapsed());
    }

    #[test]
    fn a_fetch_cut_off_is_not_called_fetched_and_can_be_done_again() {
        let m = made("cut", 40_000_000, OPEN_FOR);
        let mut s = connect(&m);
        s.write_all(format!("GET /{CODE}/skrin-report-1.zip HTTP/1.1\r\n\r\n").as_bytes()).unwrap();
        s.read_exact(&mut [0u8; 1000]).unwrap();
        drop(s);
        until(|| m.server.shared.lock().unwrap().sending == 0);
        assert!(!m.server.shared.lock().unwrap().fetched);
        assert!(ask(&m, &format!("GET /{CODE}/skrin-report-1.zip")).1 == m.bytes);
    }

    #[test]
    fn closing_the_card_ends_a_fetch_and_the_listening() {
        let m = made("close", 40_000_000, OPEN_FOR);
        let mut s = connect(&m);
        s.write_all(format!("GET /{CODE}/skrin-report-1.zip HTTP/1.1\r\n\r\n").as_bytes()).unwrap();
        s.read_exact(&mut [0u8; 1000]).unwrap();
        m.server.close();
        let mut rest = Vec::new();
        let _ = s.read_to_end(&mut rest);
        assert!(rest.len() < m.bytes.len() - 1000);
        assert_eq!(phase(&m), Phase::Stopped);
        until(|| TcpStream::connect((Ipv4Addr::LOCALHOST, m.server.port)).is_err());
    }

    #[test]
    fn left_open_it_ends_by_itself_but_not_under_a_fetch() {
        let m = made("late", 40_000_000, Duration::from_millis(300));
        let mut s = connect(&m);
        s.write_all(format!("GET /{CODE}/skrin-report-1.zip HTTP/1.1\r\n\r\n").as_bytes()).unwrap();
        s.read_exact(&mut [0u8; 1000]).unwrap();
        std::thread::sleep(Duration::from_millis(600));
        assert_eq!(phase(&m), Phase::Open);
        let mut rest = Vec::new();
        s.read_to_end(&mut rest).unwrap();
        assert!(rest.ends_with(&m.bytes[m.bytes.len() - 1000..]));
        drop(s);
        until(|| phase(&m) == Phase::Expired);
    }

    /// Not on every network the device is on (INBOX 111). Another address of
    /// this computer's stands for another network.
    #[test]
    #[cfg(any(windows, target_os = "linux"))]
    fn it_listens_on_the_address_shown_and_no_other() {
        let m = made("one-address", 10, OPEN_FOR);
        let other = (Ipv4Addr::new(127, 0, 0, 2), m.server.port);
        assert!(TcpStream::connect_timeout(&other.into(), Duration::from_secs(5)).is_err());
        drop(connect(&m));
    }

    #[test]
    fn a_vpns_address_is_never_the_one_shown() {
        let home = ["192.168.1.30".to_string(), "10.0.0.4".to_string()];
        let ip = |a: &str| a.parse::<Ipv4Addr>().ok();
        assert_eq!(home_address(&home, ip("10.8.0.2")), ip("192.168.1.30"));
        assert_eq!(home_address(&home, ip("10.0.0.4")), ip("10.0.0.4"));
        assert_eq!(home_address(&home, None), ip("192.168.1.30"));
        assert_eq!(home_address(&[], ip("10.8.0.2")), None);
    }

    #[test]
    fn the_form_is_the_one_the_app_opens() {
        assert!(include_str!("../../../src/ui/report.ts").contains(&format!("'{FORM}'")));
    }
}
