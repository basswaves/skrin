//! OpenSubtitles — subtitles for a file that has none in the language wanted.
//!
//! Decided 2026-09-30 (notes, WORKLOG):
//!
//! - **Only when asked**, from the player's Audio & subtitles panel — one press
//!   takes the best match, and the rest are offered — **plus one automatic
//!   case, off by default: forced subtitles**, the few lines for what is said
//!   in another language, fetched when a file has none. OpenSubtitles marks
//!   those (`foreign_parts_only`), so they can be asked for directly.
//! - **The best match is one timed for this exact file.** OpenSubtitles'
//!   file hash — the size and the first and last 64 KiB — finds subtitles
//!   made from the same release. That reads file bytes, which the scanner never
//!   does; this happens only when a subtitle is asked for.
//! - **An account is optional.** Without one, 5 downloads a day per network;
//!   signed in, 20. A sign-in lasts about a day, so the password is kept to
//!   sign in again: encrypted to the Windows user with DPAPI on Windows, and in
//!   Skrin's own settings elsewhere, as Kodi and Jellyfin keep theirs.
//! - **Subtitles are saved in Skrin's app data**, never beside the video:
//!   media folders are read, never written. Each is fetched once per file, so a
//!   rewatch costs no download.
//!
//! The app key (`Api-Key`) is Skrin's own, built into releases from a
//! repository secret like the TMDB key.

use crate::library::Db;
use crate::settings::setting;
use crate::util::{now_secs, to_string_err};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::Manager;

const BUILTIN_API_KEY: Option<&str> = option_env!("KINEMA_OPENSUBTITLES_API_KEY");
/// Setting key: an app key of one's own, for a build without one.
pub const API_KEY_KEY: &str = "opensubtitles_api_key";

const USERNAME_KEY: &str = "opensubtitles_username";
const PASSWORD_KEY: &str = "opensubtitles_password";
const TOKEN_KEY: &str = "opensubtitles_token";
const TOKEN_AT_KEY: &str = "opensubtitles_token_at";
/// The host a sign-in says to use (VIP accounts get their own).
const HOST_KEY: &str = "opensubtitles_host";
const REMAINING_KEY: &str = "opensubtitles_remaining";
const RESET_KEY: &str = "opensubtitles_reset";
/// Setting key: `'on'` fetches forced subtitles by itself. Off by default.
pub const AUTO_FORCED_KEY: &str = "opensubtitles_forced";

const DEFAULT_HOST: &str = "api.opensubtitles.com";
/// A sign-in lasts about a day; renewed a little before.
const TOKEN_LIFETIME_SECS: i64 = 20 * 60 * 60;
/// How long "no forced subtitles exist for this file" is believed before
/// asking again — someone may have uploaded some since.
const NONE_FOUND_SECS: i64 = 30 * 24 * 60 * 60;
const TIMEOUT: Duration = Duration::from_secs(20);
/// What a download says when today's allowance is gone; a season's fetch
/// stops on it and lists the rest as waiting.
const USED_UP: &str = "Today's OpenSubtitles downloads are used up. More are allowed tomorrow — or sign in, in Settings → Language & subtitles, for 20 a day.";

fn user_agent() -> String {
    // The form OpenSubtitles asks for: an app name and version.
    format!("Skrin v{}", env!("CARGO_PKG_VERSION"))
}

fn api_key(conn: &Connection) -> Option<String> {
    setting(conn, API_KEY_KEY)
        .map(|k| k.trim().to_string())
        .or_else(|| BUILTIN_API_KEY.map(str::trim).filter(|k| !k.is_empty()).map(String::from))
}

fn store(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    crate::settings::store(conn, key, value)
}

fn clear(conn: &Connection, key: &str) -> Result<(), String> {
    conn.execute("DELETE FROM settings WHERE key = ?1", [key])
        .map(|_| ())
        .map_err(to_string_err)
}

// ---- the password -------------------------------------------------------------

/// Kept so Skrin can sign in again when the day's sign-in runs out. The
/// settings code locks it with the rest of the sign-ins and keys
/// (`secrets.rs`); the `plain:` marker is how an older Skrin wrote it and
/// still reads back.
fn protect(password: &str) -> String {
    format!("plain:{password}")
}

fn unprotect(stored: &str) -> Option<String> {
    Some(stored.strip_prefix("plain:").unwrap_or(stored).to_string())
}

// ---- the file's fingerprint -----------------------------------------------------

/// OpenSubtitles' file hash: the size, plus the first and the last 64 KiB read
/// as little-endian 64-bit numbers, all added up with wrap-around; sixteen hex
/// digits. It is how subtitles timed for this very release are found.
pub fn movie_hash(path: &Path) -> Option<String> {
    const CHUNK: u64 = 64 * 1024;
    let size = crate::files::metadata(path).ok()?.len;
    if size < CHUNK * 2 {
        return None;
    }
    let mut sum = size;
    for offset in [0, size - CHUNK] {
        let buffer = crate::files::read_at(path, offset, CHUNK as usize).ok()?;
        if buffer.len() != CHUNK as usize {
            return None;
        }
        for word in buffer.as_chunks::<8>().0 {
            sum = sum.wrapping_add(u64::from_le_bytes(*word));
        }
    }
    Some(format!("{sum:016x}"))
}

// ---- asking ---------------------------------------------------------------------

/// A language as OpenSubtitles spells it. Skrin's codes are two letters;
/// OpenSubtitles splits Portuguese and Chinese, so both halves are asked for.
fn os_languages(code: &str) -> String {
    match code.trim().to_ascii_lowercase().as_str() {
        "pt" => "pt-br,pt-pt".into(),
        "zh" => "zh-cn,zh-tw".into(),
        "nb" | "nn" => "no".into(),
        other => other.into(),
    }
}

fn http() -> Option<tauri_plugin_http::reqwest::Client> {
    crate::net::client(crate::net::Service::OpenSubtitles)
        .ok()?
        .timeout(TIMEOUT)
        .build()
        .ok()
}

fn percent(value: &str) -> String {
    value
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b',' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// A query string in the form OpenSubtitles asks for: names in alphabetical
/// order, values in lower case, and nothing that equals its default — or the
/// request is redirected first (checked against the live API, 2026-09-30).
fn query(pairs: &[(&str, String)]) -> String {
    let mut pairs: Vec<_> = pairs.iter().filter(|(_, v)| !v.is_empty()).collect();
    pairs.sort_by(|a, b| a.0.cmp(b.0));
    pairs
        .iter()
        .map(|(k, v)| format!("{k}={}", percent(&v.to_lowercase())))
        .collect::<Vec<_>>()
        .join("&")
}

/// What the library knows about a file, to ask by.
#[derive(Debug, Default, Clone)]
struct Wanted {
    is_film: bool,
    imdb_id: Option<String>,
    tmdb_id: Option<String>,
    season: Option<i64>,
    episode: Option<i64>,
}

fn wanted_for(conn: &Connection, media_file_id: i64) -> Option<Wanted> {
    conn.query_row(
        "SELECT t.kind, t.imdb_id, t.tmdb_id, m.parsed_season, m.parsed_episode
           FROM media_files m JOIN titles t ON t.id = m.title_id
          WHERE m.id = ?1",
        [media_file_id],
        |r| {
            Ok(Wanted {
                is_film: r.get::<_, String>(0)? == "movie",
                imdb_id: r.get(1)?,
                tmdb_id: r.get(2)?,
                season: r.get(3)?,
                episode: r.get(4)?,
            })
        },
    )
    .optional()
    .ok()
    .flatten()
}

/// The search, as query pairs. Asked by the title's ids and this file's hash
/// together: the hash finds the same release, the ids everything else.
fn search_pairs(wanted: &Wanted, hash: Option<&str>, languages: &str, forced_only: bool) -> Vec<(&'static str, String)> {
    let digits = |id: &Option<String>| {
        id.as_deref()
            .map(|s| s.trim().trim_start_matches("tt").trim_start_matches('0').to_string())
            .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
            .unwrap_or_default()
    };
    let mut pairs = vec![
        ("languages", os_languages(languages)),
        // Forced-only files are what the automatic case wants, and never what
        // someone asking for subtitles wants.
        ("foreign_parts_only", if forced_only { "only" } else { "exclude" }.into()),
        // Machine translations are left out by OpenSubtitles' own default.
        // Saying so anyway is not harmless: a value equal to the default is
        // answered with a redirect to the address without it.
        ("moviehash", hash.unwrap_or_default().into()),
    ];
    if wanted.is_film {
        pairs.push(("type", "movie".into()));
        pairs.push(("imdb_id", digits(&wanted.imdb_id)));
        if wanted.imdb_id.is_none() {
            pairs.push(("tmdb_id", digits(&wanted.tmdb_id)));
        }
    } else {
        pairs.push(("type", "episode".into()));
        pairs.push(("parent_imdb_id", digits(&wanted.imdb_id)));
        if wanted.imdb_id.is_none() {
            pairs.push(("parent_tmdb_id", digits(&wanted.tmdb_id)));
        }
        pairs.push(("season_number", wanted.season.map(|n| n.to_string()).unwrap_or_default()));
        pairs.push(("episode_number", wanted.episode.map(|n| n.to_string()).unwrap_or_default()));
    }
    pairs
}

/// One subtitle OpenSubtitles offers, as the panel shows it.
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Offer {
    /// The id to download it by.
    pub file_id: i64,
    pub language: String,
    /// The release it was made for, as its uploader named it.
    pub release: String,
    pub downloads: i64,
    /// Timed for this exact file (the hash matched).
    pub matches_file: bool,
    pub hearing_impaired: bool,
    pub forced: bool,
    /// Translated by a machine or an AI rather than a person.
    pub translated: bool,
    pub trusted: bool,
    /// The episode OpenSubtitles says it is for, when it says: a season's
    /// fetch takes only one that is for this very episode (`good_match`).
    #[serde(skip)]
    pub season: Option<i64>,
    #[serde(skip)]
    pub episode: Option<i64>,
}

/// `file_name` is this file's name, for `rank`.
fn parse_offers(body: &Value, file_name: &str) -> Vec<Offer> {
    let mut offers: Vec<Offer> = body["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let a = &item["attributes"];
            let file_id = a["files"].as_array()?.first()?["file_id"].as_i64()?;
            let flag = |k: &str| a[k].as_bool().unwrap_or(false);
            Some(Offer {
                file_id,
                language: a["language"].as_str().unwrap_or_default().to_string(),
                release: a["release"].as_str().unwrap_or_default().to_string(),
                downloads: a["download_count"].as_i64().unwrap_or(0),
                matches_file: flag("moviehash_match"),
                hearing_impaired: flag("hearing_impaired"),
                forced: flag("foreign_parts_only"),
                translated: flag("ai_translated") || flag("machine_translated"),
                trusted: flag("from_trusted"),
                season: a["feature_details"]["season_number"].as_i64(),
                episode: a["feature_details"]["episode_number"].as_i64(),
            })
        })
        .collect();
    rank(&mut offers, file_name);
    offers
}

/// The words of a release or file name, lower case: `Show.S01E01.1080p.BluRay.x265-GRP`
/// is `show s01e01 1080p bluray x265 grp`.
fn words(name: &str) -> std::collections::HashSet<String> {
    name.to_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| w.len() > 1)
        .map(String::from)
        .collect()
}

/// How many words a release name shares with this file's name. Subtitles
/// made from the same kind of release — the same source, resolution, group —
/// are far likelier to be in step with it.
fn likeness(release: &str, file: &std::collections::HashSet<String>) -> usize {
    words(release).intersection(file).count()
}

/// Best first: timed for this very file; then made by a person; then the
/// release most like this file's; then a trusted uploader; then the most
/// downloaded.
///
/// Likeness comes before trust after a real search (2026-09-30) put a
/// trusted uploader's whole-season subtitle for another source above one
/// named for exactly this kind of file.
fn rank(offers: &mut [Offer], file_name: &str) {
    let file = words(file_name);
    offers.sort_by(|a, b| {
        b.matches_file
            .cmp(&a.matches_file)
            .then(a.translated.cmp(&b.translated))
            .then(likeness(&b.release, &file).cmp(&likeness(&a.release, &file)))
            .then(b.trusted.cmp(&a.trusted))
            .then(b.downloads.cmp(&a.downloads))
    });
}

fn base(conn: &Connection) -> String {
    format!("https://{}/api/v1", setting(conn, HOST_KEY).unwrap_or_else(|| DEFAULT_HOST.into()))
}

fn request(
    method: tauri_plugin_http::reqwest::Method,
    url: &str,
    key: &str,
    token: Option<&str>,
) -> Option<tauri_plugin_http::reqwest::RequestBuilder> {
    let mut r = http()?
        .request(method, url)
        .header("Api-Key", key)
        .header("User-Agent", user_agent())
        .header("Content-Type", "application/json")
        .header("Accept", "application/json");
    if let Some(t) = token {
        r = r.header("Authorization", format!("Bearer {t}"));
    }
    Some(r)
}

async fn send(
    builder: Option<tauri_plugin_http::reqwest::RequestBuilder>,
) -> Result<(u16, Value), String> {
    let response = builder
        .ok_or("could not start a web request")?
        .send()
        .await
        .map_err(|e| format!("OpenSubtitles could not be reached: {e}"))?;
    let status = response.status().as_u16();
    let text = response.text().await.unwrap_or_default();
    Ok((status, serde_json::from_str(&text).unwrap_or(Value::Null)))
}

/// What a sign-in or a download needs: the app key, the host, and a sign-in
/// token if there is (or can be made) one.
struct Session {
    key: String,
    base: String,
    token: Option<String>,
}

/// The app key and, when an account is set, a current sign-in — renewed with
/// the kept password when the day's one has run out.
async fn session(app: &tauri::AppHandle) -> Result<Session, String> {
    let (key, base, token, token_at, username, password) = {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(to_string_err)?;
        let key = api_key(&conn).ok_or("This copy of Skrin has no OpenSubtitles app key.")?;
        (
            key,
            base(&conn),
            setting(&conn, TOKEN_KEY),
            setting(&conn, TOKEN_AT_KEY).and_then(|s| s.parse::<i64>().ok()).unwrap_or(0),
            setting(&conn, USERNAME_KEY),
            setting(&conn, PASSWORD_KEY).and_then(|p| unprotect(&p)),
        )
    };
    if token.is_some() && now_secs() - token_at < TOKEN_LIFETIME_SECS {
        return Ok(Session { key, base, token });
    }
    let (Some(username), Some(password)) = (username, password) else {
        return Ok(Session { key, base, token: None });
    };
    match log_in(app, &key, &username, &password).await {
        Ok(()) => {
            let db = app.state::<Db>();
            let conn = db.0.lock().map_err(to_string_err)?;
            Ok(Session { key, base: self::base(&conn), token: setting(&conn, TOKEN_KEY) })
        }
        // Signed out rather than stuck: the free allowance still works.
        Err(e) => {
            crate::log!("opensubtitles: could not sign in again ({e}); downloading without an account");
            Ok(Session { key, base, token: None })
        }
    }
}

async fn log_in(app: &tauri::AppHandle, key: &str, username: &str, password: &str) -> Result<(), String> {
    let url = format!("https://{DEFAULT_HOST}/api/v1/login");
    let body = json!({ "username": username, "password": password });
    let (status, answer) = send(
        request(tauri_plugin_http::reqwest::Method::POST, &url, key, None).map(|r| r.body(body.to_string())),
    )
    .await?;
    match status {
        200 => {
            let token = answer["token"].as_str().ok_or("no sign-in token in the answer")?;
            let db = app.state::<Db>();
            let conn = db.0.lock().map_err(to_string_err)?;
            store(&conn, TOKEN_KEY, token)?;
            store(&conn, TOKEN_AT_KEY, &now_secs().to_string())?;
            match answer["base_url"].as_str().map(str::trim).filter(|h| !h.is_empty()) {
                Some(host) => store(&conn, HOST_KEY, host.trim_start_matches("https://"))?,
                None => clear(&conn, HOST_KEY)?,
            }
            if let Some(n) = answer.pointer("/user/allowed_downloads").and_then(Value::as_i64) {
                store(&conn, REMAINING_KEY, &n.to_string())?;
            }
            Ok(())
        }
        400 => Err("OpenSubtitles wants the username here, not the email address.".into()),
        401 => Err("The OpenSubtitles username or password is wrong.".into()),
        429 => Err("OpenSubtitles is busy; try again in a moment.".into()),
        other => Err(format!("OpenSubtitles answered {other} to signing in.")),
    }
}

// ---- remembering what was fetched --------------------------------------------------

fn subtitles_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = crate::data_dir(app)?.join("subtitles");
    std::fs::create_dir_all(&dir).map_err(to_string_err)?;
    Ok(dir)
}

/// A subtitle already fetched for this file, still on disk: where it is, and
/// which of OpenSubtitles' files it was.
fn fetched_row(conn: &Connection, media_file_id: i64, language: &str, forced: bool) -> Option<(String, i64)> {
    let mut stmt = conn.prepare(
        "SELECT path, os_file_id FROM subtitle_files
          WHERE media_file_id = ?1 AND language = ?2 AND forced = ?3 AND path IS NOT NULL
          ORDER BY fetched_at DESC, id DESC",
    ).ok()?;
    let rows = stmt.query_map(params![media_file_id, language, forced as i64], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?.unwrap_or(0)))
    }).ok()?;
    let mut candidates = rows.flatten();
    candidates.find(|(path, _)| usable_cache(path))
}

fn fetched(conn: &Connection, media_file_id: i64, language: &str, forced: bool) -> Option<String> {
    fetched_row(conn, media_file_id, language, forced).map(|(p, _)| p)
}

/// Whether a recent search found no forced subtitles for this file.
fn recently_none(conn: &Connection, media_file_id: i64, language: &str) -> bool {
    conn.query_row(
        "SELECT COUNT(*) FROM subtitle_files
          WHERE media_file_id = ?1 AND language = ?2 AND forced = 1 AND path IS NULL
            AND fetched_at > ?3",
        params![media_file_id, language, now_secs() - NONE_FOUND_SECS],
        |r| r.get::<_, i64>(0),
    )
    .map(|n| n > 0)
    .unwrap_or(false)
}

fn remember(
    conn: &Connection,
    media_file_id: i64,
    language: &str,
    forced: bool,
    os_file_id: Option<i64>,
    path: Option<&str>,
) -> Result<(), String> {
    conn.execute(
        "INSERT INTO subtitle_files (media_file_id, language, forced, os_file_id, path, fetched_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![media_file_id, language, forced as i64, os_file_id, path, now_secs()],
    )
    .map(|_| ())
    .map_err(to_string_err)
}

// ---- the commands ----------------------------------------------------------------

#[derive(Serialize)]
pub struct SubtitleStatus {
    /// There is an app key, so searching is possible at all.
    pub available: bool,
    /// The OpenSubtitles account, when one is set.
    pub user: Option<String>,
    /// Downloads left today, as OpenSubtitles last said.
    pub remaining: Option<i64>,
    /// When the allowance starts again, as OpenSubtitles last said.
    pub reset: Option<String>,
    /// Fetch forced subtitles by itself.
    pub auto_forced: bool,
}

#[tauri::command]
pub fn opensubtitles_status(db: tauri::State<Db>) -> Result<SubtitleStatus, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    Ok(SubtitleStatus {
        // Unlike SIMKL and Trakt, a self-test may use OpenSubtitles: there is
        // no grant to cut off (a second sign-in is simply a second token), and
        // a copy of the library keeps what it fetches in its own folder. It is
        // how the real search and download are tested end to end.
        // "Find subtitles online" is not offered in Keep everything on this computer.
        available: api_key(&conn).is_some() && !crate::net::offline(),
        user: setting(&conn, USERNAME_KEY),
        remaining: setting(&conn, REMAINING_KEY).and_then(|s| s.parse().ok()),
        reset: setting(&conn, RESET_KEY),
        auto_forced: setting(&conn, AUTO_FORCED_KEY).as_deref() == Some("on"),
    })
}

/// Sign in with an OpenSubtitles account. The password is kept only if the
/// sign-in works — see `protect`.
#[tauri::command]
pub async fn opensubtitles_sign_in(
    app: tauri::AppHandle,
    username: String,
    password: String,
) -> Result<(), String> {
    let key = {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(to_string_err)?;
        api_key(&conn).ok_or("This copy of Skrin has no OpenSubtitles app key.")?
    };
    let username = username.trim().to_string();
    log_in(&app, &key, &username, &password).await?;
    let db = app.state::<Db>();
    let conn = db.0.lock().map_err(to_string_err)?;
    store(&conn, USERNAME_KEY, &username)?;
    store(&conn, PASSWORD_KEY, &protect(&password))?;
    crate::log!("opensubtitles: signed in");
    Ok(())
}

#[tauri::command]
pub async fn opensubtitles_sign_out(app: tauri::AppHandle) -> Result<(), String> {
    let (key, base, token) = {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(to_string_err)?;
        (api_key(&conn), base(&conn), setting(&conn, TOKEN_KEY))
    };
    if let (Some(key), Some(token)) = (key, token) {
        let url = format!("{base}/logout");
        let _ = send(request(tauri_plugin_http::reqwest::Method::DELETE, &url, &key, Some(&token))).await;
    }
    let db = app.state::<Db>();
    let conn = db.0.lock().map_err(to_string_err)?;
    for k in [USERNAME_KEY, PASSWORD_KEY, TOKEN_KEY, TOKEN_AT_KEY, HOST_KEY, REMAINING_KEY, RESET_KEY] {
        clear(&conn, k)?;
    }
    crate::log!("opensubtitles: signed out");
    Ok(())
}

async fn search(
    app: &tauri::AppHandle,
    media_file_id: i64,
    path: &str,
    language: &str,
    forced_only: bool,
) -> Result<Vec<Offer>, String> {
    let wanted = {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(to_string_err)?;
        wanted_for(&conn, media_file_id)
    }
    .ok_or("This file is not matched to a film or episode, so there is nothing to search by.")?;
    let file = PathBuf::from(path);
    let hash = tauri::async_runtime::spawn_blocking(move || movie_hash(&file))
        .await
        .ok()
        .flatten();
    let session = session(app).await?;
    let url = format!("{}/subtitles?{}", session.base, query(&search_pairs(&wanted, hash.as_deref(), language, forced_only)));
    let (status, body) = send(request(
        tauri_plugin_http::reqwest::Method::GET,
        &url,
        &session.key,
        session.token.as_deref(),
    ))
    .await?;
    match status {
        200 => {
            let name = Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned());
            Ok(parse_offers(&body, name.as_deref().unwrap_or_default()))
        }
        429 => Err("OpenSubtitles is busy; try again in a moment.".into()),
        other => {
            crate::log!("opensubtitles: search answered {other}: {body}");
            Err(format!("OpenSubtitles answered {other} to the search."))
        }
    }
}

const MAX_SRT: u64 = 8 * 1024 * 1024;
const PREFIX: u64 = 64 * 1024;

// Check for a timed cue with dialogue. Inspect just the start during
// playback lookup, and tolerate legacy single-byte text encodings.
fn has_cue(bytes: &[u8]) -> bool {
    let prefix = &bytes[..bytes.len().min(PREFIX as usize)];
    let text = match prefix {
        [0xff, 0xfe, rest @ ..] | [0xfe, 0xff, rest @ ..] => {
            let decode = if prefix[0] == 0xff { u16::from_le_bytes } else { u16::from_be_bytes };
            let units: Vec<_> = rest.as_chunks::<2>().0.iter().copied().map(decode).collect();
            std::borrow::Cow::Owned(String::from_utf16_lossy(&units))
        }
        _ => String::from_utf8_lossy(prefix),
    };
    let mut lines = text.lines().peekable();
    while let Some(line) = lines.next() {
        if !line.contains("-->") {
            continue;
        }
        if let Some(span) = crate::subtitle_files::span_of(line) {
            if span.first_secs >= 0.0 && span.last_secs.is_finite() && span.last_secs > span.first_secs
                && lines.peek().is_some_and(|next| !next.trim().is_empty() && !next.contains("-->"))
            {
                return true;
            }
        }
    }
    false
}

fn usable_cache(path: &str) -> bool {
    use std::io::Read;
    if !std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() <= MAX_SRT) {
        return false;
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path).and_then(|f| f.take(PREFIX).read_to_end(&mut bytes)).is_ok() && has_cue(&bytes)
}

async fn cache_response(
    mut response: tauri_plugin_http::reqwest::Response,
    dir: &Path,
    offer_file_id: i64,
    record: impl FnOnce(&str) -> Result<(), String>,
) -> Result<String, String> {
    use std::io::Write;
    let invalid = "OpenSubtitles did not return a usable subtitle. Try another release.";
    if response.status().as_u16() != 200 || response.content_length().is_some_and(|n| n > MAX_SRT) {
        return Err(invalid.into());
    }
    let mut text = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(to_string_err)? {
        if text.len() + chunk.len() > MAX_SRT as usize {
            return Err(invalid.into());
        }
        text.extend_from_slice(&chunk);
    }
    if !has_cue(&text) {
        return Err(invalid.into());
    }

    // Other media can still reference the previous download of this ID.
    // Only publish the new path once its complete contents are on disk.
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(to_string_err)?.as_nanos();
    let target = dir.join(format!("{offer_file_id}-{stamp}.srt"));
    let mut file = std::fs::File::create_new(&target).map_err(to_string_err)?;
    let written = file.write_all(&text).and_then(|_| file.sync_all());
    drop(file);
    let path = target.to_string_lossy().into_owned();
    if let Err(e) = written.map_err(to_string_err).and_then(|_| record(&path)) {
        let _ = std::fs::remove_file(target);
        return Err(e);
    }
    Ok(path)
}

/// Download one subtitle into Skrin's own folder, and remember it for this
/// file. Returns where it is.
async fn download(
    app: &tauri::AppHandle,
    media_file_id: i64,
    offer_file_id: i64,
    language: &str,
    forced: bool,
) -> Result<String, String> {
    let session = session(app).await?;
    let url = format!("{}/download", session.base);
    let body = json!({ "file_id": offer_file_id, "sub_format": "srt" });
    let (status, answer) = send(
        request(tauri_plugin_http::reqwest::Method::POST, &url, &session.key, session.token.as_deref())
            .map(|r| r.body(body.to_string())),
    )
    .await?;
    let note_allowance = |answer: &Value| -> Result<(), String> {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(to_string_err)?;
        if let Some(n) = answer["remaining"].as_i64() {
            store(&conn, REMAINING_KEY, &n.to_string())?;
        }
        // The UTC time, not `reset_time`, which is "13 hours and 16 minutes"
        // from whenever it was said.
        if let Some(r) = answer["reset_time_utc"].as_str() {
            store(&conn, RESET_KEY, r)?;
        }
        Ok(())
    };
    match status {
        200 => {}
        406 => {
            note_allowance(&answer)?;
            return Err(USED_UP.into());
        }
        401 => return Err("OpenSubtitles did not accept the sign-in. Sign in again in Settings → Language & subtitles.".into()),
        429 => return Err("OpenSubtitles is busy; try again in a moment.".into()),
        other => {
            crate::log!("opensubtitles: download answered {other}: {answer}");
            return Err(format!("OpenSubtitles answered {other} to the download."));
        }
    }
    note_allowance(&answer)?;
    let link = answer["link"].as_str().ok_or("OpenSubtitles gave no download link")?;
    let response = http()
        .ok_or("could not start a web request")?
        .get(link)
        .header("User-Agent", user_agent())
        .send()
        .await
        .map_err(|e| format!("the subtitle could not be fetched: {e}"))?;
    let target = cache_response(response, &subtitles_dir(app)?, offer_file_id, |path| {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(to_string_err)?;
        remember(&conn, media_file_id, language, forced, Some(offer_file_id), Some(path))
    }).await?;
    crate::log!("opensubtitles: fetched subtitle {offer_file_id} ({language}{}) for file {media_file_id}", if forced { ", forced" } else { "" });
    Ok(target)
}

/// What a search found, with the best one already fetched.
#[derive(Serialize)]
pub struct Found {
    /// Where the best subtitle is, to load into the player.
    pub path: String,
    /// The one fetched.
    pub chosen: Offer,
    /// Everything found, best first — "Choose another".
    pub offers: Vec<Offer>,
}

/// OpenSubtitles is off for a Videos folder's files (videos.rs): a home
/// recording has no subtitles anywhere to find.
fn is_video(app: &tauri::AppHandle, file_id: i64) -> Result<bool, String> {
    let db = app.state::<Db>();
    let conn = db.0.lock().map_err(to_string_err)?;
    Ok(crate::videos::is_video(&conn, file_id))
}

/// "Find subtitles online": search, fetch the best, and hand back the rest.
///
/// A subtitle already fetched for this file in this language is used again
/// rather than downloaded again — the search still runs, since searching is
/// free and "Choose another" needs the list.
#[tauri::command]
pub async fn find_subtitles(
    app: tauri::AppHandle,
    file_id: i64,
    path: String,
    language: String,
) -> Result<Option<Found>, String> {
    if is_video(&app, file_id)? {
        return Ok(None);
    }
    let offers = search(&app, file_id, &path, &language, false).await?;
    let earlier = {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(to_string_err)?;
        fetched_row(&conn, file_id, &language, false)
    };
    if let Some((path, os_file_id)) = earlier {
        let chosen = offers.iter().find(|o| o.file_id == os_file_id).or(offers.first()).cloned();
        if let Some(chosen) = chosen {
            return Ok(Some(Found { path, chosen, offers }));
        }
    }
    let Some(best) = offers.first().cloned() else { return Ok(None) };
    let path = download(&app, file_id, best.file_id, &language, false).await?;
    Ok(Some(Found { path, chosen: best, offers }))
}

/// "Choose another": fetch one particular subtitle from the list.
#[tauri::command]
pub async fn fetch_subtitle(
    app: tauri::AppHandle,
    file_id: i64,
    offer_file_id: i64,
    language: String,
) -> Result<String, String> {
    download(&app, file_id, offer_file_id, &language, false).await
}

/// The automatic case: forced subtitles in the spoken language for a file
/// that has none. Uses a download only the first time, and asks again about a
/// file with none only after a month. `None` when there are none.
#[tauri::command]
pub async fn forced_subtitle(
    app: tauri::AppHandle,
    file_id: i64,
    path: String,
    language: String,
) -> Result<Option<String>, String> {
    if is_video(&app, file_id)? {
        return Ok(None);
    }
    {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(to_string_err)?;
        if let Some(found) = fetched(&conn, file_id, &language, true) {
            return Ok(Some(found));
        }
        if setting(&conn, AUTO_FORCED_KEY).as_deref() != Some("on")
            || api_key(&conn).is_none()
            || recently_none(&conn, file_id, &language)
        {
            return Ok(None);
        }
    }
    let offers = search(&app, file_id, &path, &language, true).await?;
    // Only files OpenSubtitles marks as forced: a full subtitle would put
    // every line on screen for someone who asked for none.
    let Some(best) = offers.into_iter().find(|o| o.forced) else {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(to_string_err)?;
        remember(&conn, file_id, &language, true, None, None)?;
        crate::log!("opensubtitles: no forced {language} subtitles for file {file_id}");
        return Ok(None);
    };
    download(&app, file_id, best.file_id, &language, true).await.map(Some)
}

// ---- a whole season in one press ---------------------------------------------------
//
// Round 16 S (PLAN "Subtitles for a whole season in one press"): the show
// page asks which of a season's files already have subtitles in a language
// (`subtitles_here`), then fetches one episode at a time (`season_subtitle`),
// so it can say how far it got. One press is the asking; nothing runs in the
// background. The same host and the same requests as "Find subtitles online".

/// The full (not forced) subtitles fetched for a file that are still on disk:
/// language and path, newest first, one per language.
pub fn fetched_for_file(conn: &Connection, media_file_id: i64) -> Vec<(String, String)> {
    let Ok(mut statement) = conn.prepare(
        "SELECT language, path FROM subtitle_files
          WHERE media_file_id = ?1 AND forced = 0 AND path IS NOT NULL
          ORDER BY fetched_at DESC, id DESC",
    ) else {
        return Vec::new();
    };
    let rows = statement
        .query_map([media_file_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map(|rows| rows.flatten().collect::<Vec<_>>())
        .unwrap_or_default();
    let mut seen = std::collections::HashSet::new();
    rows.into_iter()
        .filter(|(language, path)| !seen.contains(language) && usable_cache(path) && seen.insert(language.clone()))
        .collect()
}

/// The same, for the library file at `path` — what the player loads with it
/// (subtitle_files.rs), so a subtitle fetched before plays without a press.
pub fn fetched_for_path(conn: &Connection, path: &str) -> Vec<(String, String)> {
    conn.query_row("SELECT id FROM media_files WHERE path = ?1", [path], |r| r.get::<_, i64>(0))
        .optional()
        .ok()
        .flatten()
        .map(|id| fetched_for_file(conn, id))
        .unwrap_or_default()
}

/// An episode can be searched for only by its show's ids and its numbers.
/// Without the ids the search would be by numbers alone — every show's
/// episode 3 — so such an episode is listed, never searched.
fn searchable(wanted: &Wanted) -> bool {
    !wanted.is_film
        && (wanted.imdb_id.is_some() || wanted.tmdb_id.is_some())
        && wanted.season.is_some()
        && wanted.episode.is_some()
}

/// The best offer that is surely this episode: timed for this very file, or
/// said by OpenSubtitles to be this season and episode. Forced-only files
/// never. `offers` is best first (`rank`); none is a "no good match", never
/// a guess.
fn good_match<'a>(offers: &'a [Offer], wanted: &Wanted) -> Option<&'a Offer> {
    offers.iter().find(|o| {
        !o.forced
            && (o.matches_file
                || (o.season.is_some() && o.season == wanted.season && o.episode == wanted.episode))
    })
}

/// What one file already has, by language, as its sources spell them; the
/// page compares them with the language wanted (`language.ts`).
#[derive(Serialize, Debug, PartialEq)]
pub struct FileSubtitles {
    pub file_id: i64,
    /// Inside the file (ffprobe's read, `probe.rs`); forced tracks left out.
    pub built_in: Vec<String>,
    /// Files beside it (`subtitle_files.rs`); forced ones left out.
    pub beside: Vec<String>,
    /// Fetched from OpenSubtitles before and still on disk.
    pub fetched: Vec<String>,
    /// Matched to an episode with its show's ids, so it can be searched for.
    pub searchable: bool,
}

fn file_subtitles(conn: &Connection, file_id: i64) -> Option<(String, FileSubtitles)> {
    let path: String = conn
        .query_row("SELECT path FROM media_files WHERE id = ?1", [file_id], |r| r.get(0))
        .ok()?;
    let built_in = crate::probe::details_for_file(conn, file_id)
        .map(|d| d.subtitles.into_iter().filter(|s| !s.forced).filter_map(|s| s.language).collect())
        .unwrap_or_default();
    Some((
        path,
        FileSubtitles {
            file_id,
            built_in,
            beside: Vec::new(),
            fetched: fetched_for_file(conn, file_id).into_iter().map(|(l, _)| l).collect(),
            searchable: wanted_for(conn, file_id).as_ref().is_some_and(searchable),
        },
    ))
}

/// Tauri command: what each of a season's files already has, for the show
/// page's "Subtitles for this season". Reads the database and each folder
/// once (a season usually shares one), never the network.
#[tauri::command]
pub async fn subtitles_here(app: tauri::AppHandle, file_ids: Vec<i64>) -> Result<Vec<FileSubtitles>, String> {
    let (found, tops): (Vec<(String, FileSubtitles)>, _) = {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(to_string_err)?;
        (file_ids.iter().filter_map(|&id| file_subtitles(&conn, id)).collect(), crate::subtitle_files::top_folders(&conn))
    };
    crate::jobs::off_main(move || {
        let mut read = crate::subtitle_files::patient_reader(true);
        Ok(found
            .into_iter()
            .map(|(path, mut here)| {
                here.beside = languages_beside(&path, &tops, &mut read);
                here
            })
            .collect())
    })
    .await
}

/// The languages of the subtitle files the player would load with the film at
/// `path`: one rule for both, or a season's fetch spends downloads on episodes
/// that have subtitles.
fn languages_beside(
    path: &str,
    tops: &[String],
    read: &mut dyn FnMut(&std::path::Path) -> Vec<(PathBuf, bool)>,
) -> Vec<String> {
    let found = crate::subtitle_files::find(std::path::Path::new(path), tops, read);
    crate::subtitle_files::with_inside(found).iter().flat_map(|f| f.languages()).collect()
}

/// How one episode of a season's fetch went.
#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "outcome", rename_all = "snake_case")]
pub enum SeasonFetch {
    /// Downloaded now: one of today's downloads used.
    Fetched { path: String, release: String },
    /// Fetched before; no download used.
    Had { path: String },
    /// OpenSubtitles has nothing that is surely this episode.
    NoMatch,
    /// Not matched to an episode with its show's ids: nothing to search by.
    NotSearchable,
    /// Today's downloads are used up: this one waits.
    UsedUp,
}

/// Tauri command: subtitles in `language` for one episode of a season, matched
/// as "Find subtitles online" matches (the file's hash, then the show's ids
/// and the episode's numbers), but only ever one that is surely this episode.
#[tauri::command]
pub async fn season_subtitle(
    app: tauri::AppHandle,
    file_id: i64,
    path: String,
    language: String,
) -> Result<SeasonFetch, String> {
    let wanted = {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(to_string_err)?;
        if let Some(path) = fetched(&conn, file_id, &language, false) {
            return Ok(SeasonFetch::Had { path });
        }
        wanted_for(&conn, file_id)
    };
    let Some(wanted) = wanted.filter(searchable) else { return Ok(SeasonFetch::NotSearchable) };
    if is_video(&app, file_id)? {
        return Ok(SeasonFetch::NotSearchable);
    }
    let offers = search(&app, file_id, &path, &language, false).await?;
    let Some(best) = good_match(&offers, &wanted).cloned() else {
        crate::log!("opensubtitles: no {language} subtitles surely for file {file_id} ({} offered)", offers.len());
        return Ok(SeasonFetch::NoMatch);
    };
    match download(&app, file_id, best.file_id, &language, false).await {
        Ok(path) => Ok(SeasonFetch::Fetched { path, release: best.release }),
        Err(e) if e == USED_UP => Ok(SeasonFetch::UsedUp),
        Err(e) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_episode_with_subtitles_in_a_folder_has_them() {
        let dir = PathBuf::from("/tv/Show/S1");
        let mut read = |asked: &std::path::Path| {
            let subs = dir.join("Subs");
            if asked == dir {
                vec![(dir.join("Show.S01E01.mkv"), false), (dir.join("Show.S01E02.mkv"), false), (subs, true)]
            } else if asked == subs {
                vec![(subs.join("Show.S01E01"), true)]
            } else if asked == subs.join("Show.S01E01") {
                vec![(asked.join("2_English.srt"), false), (asked.join("Norwegian.forced.srt"), false)]
            } else {
                Vec::new()
            }
        };
        let mut of = |name: &str| languages_beside(&dir.join(name).to_string_lossy(), &[], &mut read);
        assert_eq!(of("Show.S01E01.mkv"), ["en"]);
        assert!(of("Show.S01E02.mkv").is_empty());
    }

    /// The hash, worked by hand on a file of known bytes: the size plus the
    /// sum of every 8-byte word in the first and last 64 KiB.
    #[test]
    fn the_file_hash_is_opensubtitles_sum() {
        let dir = std::env::temp_dir().join("pn-os-hash");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("x.mkv");
        // 192 KiB: words of 1 in the first 64 KiB, 0 in the middle, 2 at the end.
        let mut bytes = Vec::new();
        for _ in 0..8192 {
            bytes.extend_from_slice(&1u64.to_le_bytes());
        }
        bytes.extend(std::iter::repeat_n(0u8, 64 * 1024));
        for _ in 0..8192 {
            bytes.extend_from_slice(&2u64.to_le_bytes());
        }
        std::fs::write(&path, &bytes).unwrap();
        let expected = (bytes.len() as u64) + 8192 + 8192 * 2;
        assert_eq!(movie_hash(&path), Some(format!("{expected:016x}")));
    }

    #[test]
    fn a_file_too_small_to_hash_has_none() {
        let dir = std::env::temp_dir().join("pn-os-hash-small");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("x.srt");
        std::fs::write(&path, b"tiny").unwrap();
        assert_eq!(movie_hash(&path), None);
    }

    /// Alphabetical, lower case, empty values left out.
    #[test]
    fn the_query_is_in_the_order_opensubtitles_wants() {
        let q = query(&[
            ("type", "Episode".into()),
            ("languages", "en".into()),
            ("moviehash", String::new()),
            ("episode_number", "3".into()),
        ]);
        assert_eq!(q, "episode_number=3&languages=en&type=episode");
    }

    #[test]
    fn an_episode_is_asked_by_its_show_and_numbers() {
        let wanted = Wanted {
            is_film: false,
            imdb_id: Some("tt0000206".into()),
            tmdb_id: Some("105".into()),
            season: Some(1),
            episode: Some(2),
        };
        let q = query(&search_pairs(&wanted, Some("8e245d9679d31e12"), "no", true));
        assert_eq!(
            q,
            "episode_number=2&foreign_parts_only=only&languages=no\
             &moviehash=8e245d9679d31e12&parent_imdb_id=206&season_number=1&type=episode"
        );
    }

    #[test]
    fn a_film_is_asked_by_its_tmdb_id_when_there_is_no_imdb_id() {
        let wanted = Wanted { is_film: true, tmdb_id: Some("1271".into()), ..Wanted::default() };
        let q = query(&search_pairs(&wanted, None, "pt", false));
        assert_eq!(
            q,
            "foreign_parts_only=exclude&languages=pt-br,pt-pt&tmdb_id=1271&type=movie"
        );
    }

    /// Timed for this file beats popular; a person beats a machine.
    #[test]
    fn offers_are_ranked_best_first() {
        let body = json!({ "data": [
            { "attributes": { "language": "en", "release": "popular", "download_count": 9000,
                "files": [{ "file_id": 1 }] } },
            { "attributes": { "language": "en", "release": "machine", "download_count": 99999,
                "moviehash_match": true, "ai_translated": true, "files": [{ "file_id": 2 }] } },
            { "attributes": { "language": "en", "release": "this file", "download_count": 3,
                "moviehash_match": true, "foreign_parts_only": true, "files": [{ "file_id": 3 }] } },
            { "attributes": { "language": "en", "release": "no files", "files": [] } }
        ]});
        let offers = parse_offers(&body, "");
        assert_eq!(offers.iter().map(|o| o.file_id).collect::<Vec<_>>(), vec![3, 2, 1]);
        assert!(offers[0].forced && offers[0].matches_file);
        assert!(offers[1].translated);
    }

    #[test]
    fn a_kept_password_reads_back() {
        // Locked or not is the settings code's business (`secrets.rs`).
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);").unwrap();
        store(&conn, PASSWORD_KEY, &protect("correct horse")).unwrap();
        let kept = setting(&conn, PASSWORD_KEY).unwrap();
        assert_eq!(unprotect(&kept).as_deref(), Some("correct horse"));
        // An older Skrin's plain value still reads back.
        conn.execute("UPDATE settings SET value = 'plain:old secret'", []).unwrap();
        let old = setting(&conn, PASSWORD_KEY).unwrap();
        assert_eq!(unprotect(&old).as_deref(), Some("old secret"));
    }

    #[test]
    fn languages_are_spelled_as_opensubtitles_does() {
        assert_eq!(os_languages("en"), "en");
        assert_eq!(os_languages("nb"), "no");
        assert_eq!(os_languages("zh"), "zh-cn,zh-tw");
    }

    const SRT: &str = "1\r\n00:00:01,000 --> 00:00:02,000\r\nHi\r\n";

    #[test]
    fn subtitle_cache_survives_bad_responses_and_failed_registration() {
        use std::io::{BufRead, Write};
        let dir = std::env::temp_dir().join(format!("skrin-srt-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let old = dir.join("42.srt");
        std::fs::write(&old, SRT).unwrap();
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        runtime.block_on(async {
            let client = tauri_plugin_http::reqwest::Client::builder().no_proxy().build().unwrap();
            for (status, body, extra, fail_db, ok) in [
                (403, SRT, 0, false, false),
                (200, "<html>expired</html>", 0, false, false),
                (206, SRT, 0, false, false),
                (200, "", 0, false, false),
                (200, "00:00:01,000 --> 00:00:02,000\n", 0, false, false),
                (200, SRT, 10, false, false),
                (200, SRT, 0, true, false),
                (200, SRT, 0, false, true),
            ] {
                let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
                let address = listener.local_addr().unwrap();
                let server = std::thread::spawn(move || {
                    let (mut stream, _) = listener.accept().unwrap();
                    for line in std::io::BufReader::new(&stream).lines() {
                        if line.unwrap().is_empty() {
                            break;
                        }
                    }
                    write!(stream, "HTTP/1.1 {status} Test\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len() + extra).unwrap();
                });
                let response = client.get(format!("http://{address}")).send().await.unwrap();
                let result = cache_response(response, &dir, 42, |_| {
                    if fail_db { Err("database full".into()) } else { Ok(()) }
                }).await;
                server.join().unwrap();
                assert_eq!(std::fs::read(&old).unwrap(), SRT.as_bytes());
                assert_eq!(result.is_ok(), ok);
                if ok {
                    assert_eq!(std::fs::read(result.unwrap()).unwrap(), SRT.as_bytes());
                } else {
                    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
                }
            }
        });
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn subtitle_cache_skips_broken_newer_entries() {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::migrate(&conn).unwrap();
        conn.execute_batch("PRAGMA foreign_keys=OFF;").unwrap();
        let dir = std::env::temp_dir().join(format!("skrin-cache-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let good = dir.join("good.srt").to_string_lossy().into_owned();
        let bad = dir.join("bad.srt").to_string_lossy().into_owned();
        std::fs::write(&good, SRT).unwrap();
        std::fs::write(&bad, "expired").unwrap();
        for forced in [true, false] {
            remember(&conn, 7, "en", forced, Some(1), Some(&good)).unwrap();
            remember(&conn, 7, "en", forced, Some(2), Some(&bad)).unwrap();
            conn.execute("UPDATE subtitle_files SET fetched_at=0 WHERE os_file_id=1", []).unwrap();
            assert_eq!(fetched_row(&conn, 7, "en", forced), Some((good.clone(), 1)));
        }
        assert_eq!(fetched_for_file(&conn, 7), vec![("en".into(), good)]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn subtitle_cache_accepts_legacy_and_unicode_cues() {
        let text = format!("\u{feff}{SRT}");
        assert!(has_cue(&text.encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<_>>()));
        assert!(has_cue(&text.encode_utf16().flat_map(u16::to_be_bytes).collect::<Vec<_>>()));
        assert!(has_cue(b"00:00:01,000 --> 00:00:02,000\nH\xe9\n"));
        assert!(!has_cue(b"00:00:02,000 --> 00:00:01,000\nHi\n"));
    }

    /// What was fetched is used again; a "none found" is believed for a month.
    #[test]
    fn fetched_subtitles_and_none_found_are_remembered() {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::migrate(&conn).unwrap();
        conn.execute_batch("PRAGMA foreign_keys=OFF;").unwrap();
        assert!(!recently_none(&conn, 7, "en"));
        remember(&conn, 7, "en", true, None, None).unwrap();
        assert!(recently_none(&conn, 7, "en"));
        assert!(!recently_none(&conn, 7, "no"));

        let file = std::env::temp_dir().join("pn-os-fetched.srt");
        std::fs::write(&file, b"1\n00:00:01,000 --> 00:00:02,000\nHi\n").unwrap();
        remember(&conn, 7, "en", false, Some(42), Some(&file.to_string_lossy())).unwrap();
        assert_eq!(fetched(&conn, 7, "en", false).as_deref(), Some(&*file.to_string_lossy()));
        assert_eq!(fetched(&conn, 7, "en", true), None, "a full subtitle is not a forced one");
        std::fs::remove_file(&file).unwrap();
        assert_eq!(fetched(&conn, 7, "en", false), None, "gone from disk, so not offered");
    }

    /// A release named like this file beats a more trusted, more downloaded
    /// one for another source — when neither is timed for the file itself.
    #[test]
    fn a_release_like_this_file_ranks_above_a_trusted_one_for_another() {
        let body = json!({ "data": [
            { "attributes": { "language": "en", "release": "Season 1 DVD pack", "download_count": 900,
                "from_trusted": true, "files": [{ "file_id": 1 }] } },
            { "attributes": { "language": "en", "release": "Show.S01E01.1080p.BluRay.x264-OTHER",
                "download_count": 17000, "files": [{ "file_id": 2 }] } },
            { "attributes": { "language": "en", "release": "Show.S01E01.720p.WEB", "download_count": 20000,
                "files": [{ "file_id": 3 }] } }
        ]});
        let offers = parse_offers(&body, "Show S01E01 1080p BluRay x265-GRP.mkv");
        assert_eq!(offers.iter().map(|o| o.file_id).collect::<Vec<_>>(), vec![2, 3, 1]);
    }

    fn offer(file_id: i64, matches_file: bool, forced: bool, se: Option<(i64, i64)>) -> Offer {
        Offer {
            file_id,
            language: "no".into(),
            release: String::new(),
            downloads: 0,
            matches_file,
            hearing_impaired: false,
            forced,
            translated: false,
            trusted: false,
            season: se.map(|x| x.0),
            episode: se.map(|x| x.1),
        }
    }

    fn episode(season: i64, episode: i64) -> Wanted {
        Wanted { is_film: false, imdb_id: Some("tt0903747".into()), tmdb_id: None, season: Some(season), episode: Some(episode) }
    }

    /// A season's fetch takes only an offer surely for this episode: timed
    /// for this file, or said to be this season and episode. A whole-season
    /// pack, another episode or one that says nothing is a guess, so none.
    #[test]
    fn a_season_takes_only_an_offer_surely_for_this_episode() {
        let wanted = episode(1, 3);
        let other = offer(1, false, false, Some((1, 4)));
        let silent = offer(2, false, false, None);
        let forced = offer(3, true, true, Some((1, 3)));
        assert_eq!(good_match(&[other.clone(), silent.clone(), forced.clone()], &wanted), None);
        let same = offer(4, false, false, Some((1, 3)));
        let hash = offer(5, true, false, None);
        assert_eq!(good_match(&[other.clone(), same.clone()], &wanted).map(|o| o.file_id), Some(4));
        assert_eq!(good_match(&[hash, same], &wanted).map(|o| o.file_id), Some(5), "the first good one, in rank order");
        assert_eq!(good_match(&[], &wanted), None);
    }

    /// The episode's numbers are read from what OpenSubtitles says it is.
    #[test]
    fn an_offer_says_which_episode_it_is_for() {
        let body = json!({ "data": [
            { "attributes": { "language": "no", "release": "x", "files": [{ "file_id": 9 }],
                "feature_details": { "season_number": 2, "episode_number": 5 } } },
            { "attributes": { "language": "no", "release": "y", "files": [{ "file_id": 8 }] } }
        ]});
        let offers = parse_offers(&body, "");
        let by_id = |id: i64| offers.iter().find(|o| o.file_id == id).unwrap();
        assert_eq!((by_id(9).season, by_id(9).episode), (Some(2), Some(5)));
        assert_eq!((by_id(8).season, by_id(8).episode), (None, None));
    }

    /// Without its show's ids, or its numbers, an episode is never searched:
    /// the search would be by numbers alone, across every show.
    #[test]
    fn only_an_episode_with_ids_and_numbers_is_searched_for() {
        assert!(searchable(&episode(1, 1)));
        assert!(searchable(&Wanted { imdb_id: None, tmdb_id: Some("1396".into()), ..episode(1, 1) }));
        assert!(!searchable(&Wanted { imdb_id: None, ..episode(1, 1) }));
        assert!(!searchable(&Wanted { episode: None, ..episode(1, 1) }));
        assert!(!searchable(&Wanted { is_film: true, ..episode(1, 1) }));
    }

    /// What a file has: forced tracks do not count, a fetched subtitle whose
    /// file has gone does not count, one row per language, and the player
    /// finds the same fetched ones by the video's path.
    #[test]
    fn what_a_file_already_has() {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::migrate(&conn).unwrap();
        conn.execute_batch(
            "PRAGMA foreign_keys=OFF;
             INSERT INTO titles (id, kind, provider, provider_id, title, imdb_id, fetched_at) VALUES (1, 'series', 'tmdb', '1', 'Show', 'tt1', 1);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension, size_bytes, modified_at,
                                      first_seen_at, last_seen_at, title_id, parsed_season, parsed_episode)
                  VALUES (7, 1, '/shows/Show/S01E01.mkv', '/shows/Show', 'S01E01.mkv', 'mkv', 1, 1, 1, 1, 1, 1, 1),
                         (8, 1, '/shows/Show/S01E02.mkv', '/shows/Show', 'S01E02.mkv', 'mkv', 1, 1, 1, 1, 1, 1, NULL);
             INSERT INTO media_probe (file_id, size_bytes, modified_at, probe_version, probed_at, details)
                  VALUES (7, 1, 1, 1, 1, '{\"audio\":[],\"subtitles\":[{\"codec\":\"subrip\",\"language\":\"eng\",\"title\":null,\"default\":false,\"forced\":false,\"hearing_impaired\":false},{\"codec\":\"subrip\",\"language\":\"nor\",\"title\":null,\"default\":false,\"forced\":true,\"hearing_impaired\":false}]}');",
        )
        .unwrap();
        let dir = std::env::temp_dir().join("pn-os-season-here");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let kept = dir.join("1.srt");
        std::fs::write(&kept, SRT).unwrap();
        remember(&conn, 7, "da", false, Some(1), Some(&kept.to_string_lossy())).unwrap();
        remember(&conn, 7, "da", false, Some(2), Some(&kept.to_string_lossy())).unwrap();
        remember(&conn, 7, "sv", false, Some(3), Some(&dir.join("gone.srt").to_string_lossy())).unwrap();
        remember(&conn, 7, "fi", true, Some(4), Some(&kept.to_string_lossy())).unwrap();

        let (path, here) = file_subtitles(&conn, 7).unwrap();
        assert_eq!(path, "/shows/Show/S01E01.mkv");
        assert_eq!(here.built_in, vec!["eng"], "the forced Norwegian track is not subtitles");
        assert_eq!(here.fetched, vec!["da"], "once per language; gone and forced left out");
        assert!(here.searchable);
        assert!(!file_subtitles(&conn, 8).unwrap().1.searchable, "no episode number");
        assert!(file_subtitles(&conn, 99).is_none());
        assert_eq!(fetched_for_path(&conn, "/shows/Show/S01E01.mkv"), vec![("da".to_string(), kept.to_string_lossy().into_owned())]);
        assert!(fetched_for_path(&conn, "/elsewhere.mkv").is_empty());
    }
}
