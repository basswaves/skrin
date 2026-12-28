//! SQLite storage for the media library.
//!
//! The database lives in the app data directory, not next to the media, so
//! network shares stay read-only as far as this app is concerned.

use rusqlite::Connection;
use std::path::Path;

/// The schema this build understands. Bump it with every new `SCHEMA_V*`.
pub const SCHEMA_VERSION: i64 = 51;

/// What can go wrong opening the library.
///
/// A type of its own only because of the second variant: a database from a
/// newer build is not a SQLite error, it is a situation SQLite is perfectly
/// happy with and this program is not.
#[derive(Debug)]
pub enum DbError {
    Sqlite(rusqlite::Error),
    /// The file was written by a newer build than this one.
    TooNew { found: i64, supported: i64 },
    /// An upgrade was needed and the safety copy could not be made, so the
    /// upgrade was not attempted.
    Backup(String),
}

impl std::fmt::Display for DbError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DbError::Sqlite(e) => write!(f, "{e}"),
            DbError::TooNew { found, supported } => write!(
                f,
                "This library was last used by a newer version of Skrin \
                 (database version {found}; this version understands {supported}). \
                 It was not changed, and that newer version can still use it."
            ),
            DbError::Backup(reason) => write!(
                f,
                "This version of Skrin needs to upgrade your library, and it \
                 makes a safety copy first. The copy could not be made, so \
                 nothing was changed.\n\n{reason}"
            ),
        }
    }
}

impl DbError {
    /// Whether putting a safety copy back could help. A locked file, a full disk
    /// or a folder that cannot be written to is something in the way of a good
    /// library, and a copy would meet it too.
    pub fn may_be_damaged(&self) -> bool {
        use rusqlite::ErrorCode::{
            CannotOpen, DatabaseBusy, DatabaseLocked, DiskFull, PermissionDenied, ReadOnly,
            SystemIoFailure,
        };
        match self {
            DbError::TooNew { .. } | DbError::Backup(_) => false,
            DbError::Sqlite(e) => !matches!(
                e.sqlite_error_code(),
                Some(
                    CannotOpen | DatabaseBusy | DatabaseLocked | DiskFull | PermissionDenied
                        | ReadOnly | SystemIoFailure
                )
            ),
        }
    }
}

impl std::error::Error for DbError {}

impl From<rusqlite::Error> for DbError {
    fn from(e: rusqlite::Error) -> Self {
        DbError::Sqlite(e)
    }
}

/// Schema version 1. Kept as one batch so a fresh install and a migrated one
/// end up byte-identical.
const SCHEMA_V1: &str = r#"
CREATE TABLE library_roots (
    id        INTEGER PRIMARY KEY,
    path      TEXT    NOT NULL UNIQUE,
    kind      TEXT    NOT NULL,              -- 'movies' | 'tv'
    added_at  INTEGER NOT NULL
);

-- One row per video file on disk. This table is deliberately about *files*,
-- not about titles: matching a file to a movie or episode happens later and
-- can be redone without rescanning.
CREATE TABLE media_files (
    id            INTEGER PRIMARY KEY,
    root_id       INTEGER NOT NULL REFERENCES library_roots(id) ON DELETE CASCADE,

    path          TEXT    NOT NULL UNIQUE,
    parent_dir    TEXT    NOT NULL,          -- used as a parse fallback when
                                             -- the filename itself is junk
    file_name     TEXT    NOT NULL,
    extension     TEXT    NOT NULL,

    -- NAS-aware identity: never hash a whole file over SMB. Size + mtime is
    -- enough to detect a changed file, and costs one stat call.
    size_bytes    INTEGER NOT NULL,
    modified_at   INTEGER NOT NULL,

    first_seen_at INTEGER NOT NULL,
    last_seen_at  INTEGER NOT NULL,
    missing       INTEGER NOT NULL DEFAULT 0,

    -- Filled in by the parse pass (guessit-js runs in the frontend).
    parsed_at      INTEGER,
    parsed_title   TEXT,
    parsed_year    INTEGER,
    parsed_season  INTEGER,
    parsed_episode INTEGER,
    parsed_kind    TEXT,                     -- 'movie' | 'episode' | 'dated' | 'named' | 'numbered'
    parsed_from    TEXT,                     -- 'file' | 'parent'
    parsed_json    TEXT,

    -- unparsed -> parsed -> matched | unmatched | ignored
    match_status  TEXT    NOT NULL DEFAULT 'unparsed'
);

CREATE INDEX idx_media_files_root    ON media_files(root_id);
CREATE INDEX idx_media_files_status  ON media_files(match_status);
CREATE INDEX idx_media_files_missing ON media_files(missing);
CREATE INDEX idx_media_files_title   ON media_files(parsed_title);
"#;

/// Schema version 2: settings (API keys live here, in app data — never in the
/// repo) and cached metadata matches.
const SCHEMA_V2: &str = r#"
CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- One row per matched title. Files point at these; re-matching a file never
-- refetches metadata that is already here.
CREATE TABLE titles (
    id           INTEGER PRIMARY KEY,
    kind         TEXT    NOT NULL,          -- 'movie' | 'series'
    provider     TEXT    NOT NULL,          -- 'tmdb' | 'tvmaze' | 'omdb'
    provider_id  TEXT    NOT NULL,
    imdb_id      TEXT,
    tmdb_id      TEXT,

    title        TEXT    NOT NULL,
    year         INTEGER,
    overview     TEXT,
    genres       TEXT,                      -- JSON array
    runtime_mins INTEGER,
    rating       REAL,
    poster_url   TEXT,
    backdrop_url TEXT,

    fetched_at   INTEGER NOT NULL,
    UNIQUE(provider, provider_id)
);

CREATE TABLE episodes (
    id           INTEGER PRIMARY KEY,
    title_id     INTEGER NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
    season       INTEGER NOT NULL,
    episode      INTEGER NOT NULL,
    name         TEXT,
    overview     TEXT,
    air_date     TEXT,
    runtime_mins INTEGER,
    still_url    TEXT,
    UNIQUE(title_id, season, episode)
);

-- How a file was matched, kept separate from the file row so matching can be
-- re-run without touching scan data.
ALTER TABLE media_files ADD COLUMN title_id INTEGER REFERENCES titles(id);
ALTER TABLE media_files ADD COLUMN match_confidence REAL;
ALTER TABLE media_files ADD COLUMN match_reason TEXT;

CREATE INDEX idx_episodes_title ON episodes(title_id);
CREATE INDEX idx_media_title    ON media_files(title_id);
"#;

/// Schema version 3: resume points and per-title playback preferences.
const SCHEMA_V3: &str = r#"
CREATE TABLE playback_state (
    file_id       INTEGER PRIMARY KEY REFERENCES media_files(id) ON DELETE CASCADE,
    position_secs REAL    NOT NULL,
    duration_secs REAL,
    -- Set when playback reached the end, so a finished item leaves Continue
    -- Watching instead of sitting there at 99%.
    completed     INTEGER NOT NULL DEFAULT 0,
    updated_at    INTEGER NOT NULL
);

-- Track preferences are stored per *title*, not per file, and by language
-- rather than track index. Track numbering differs between releases of the
-- same show, so remembering "index 3" would select the wrong track on the next
-- episode; remembering "Danish" survives that.
CREATE TABLE title_prefs (
    title_id    INTEGER PRIMARY KEY REFERENCES titles(id) ON DELETE CASCADE,
    audio_lang  TEXT,
    sub_lang    TEXT,
    sub_enabled INTEGER NOT NULL DEFAULT 1,
    updated_at  INTEGER NOT NULL
);

CREATE INDEX idx_playback_updated ON playback_state(updated_at DESC);
"#;

/// Schema version 4: locally cached artwork.
///
/// Keyed by the remote URL rather than by title, so posters, backdrops and
/// episode stills all share one mechanism, and re-matching a title never
/// orphans a downloaded file — the same TMDB URL comes back and hits the cache.
///
/// `local_path` is relative to the app data directory, not absolute: the cache
/// and this database live in the same place, so a relative path survives that
/// directory moving. An **empty** `local_path` is a row whose download failed;
/// it stays so the URL is retried on the next pass rather than being silently
/// abandoned.
const SCHEMA_V4: &str = r#"
CREATE TABLE artwork_cache (
    url        TEXT PRIMARY KEY,
    local_path TEXT NOT NULL,
    bytes      INTEGER NOT NULL,
    fetched_at INTEGER NOT NULL
);
"#;

/// Schema version 5: cached intro/credits markers read from `.skiptro.json`
/// sidecars next to the video files.
///
/// **Superseded by V8**, which drops this table. Kept here because a fresh
/// install still runs every migration in order, and a V6 database in the wild
/// has to reach V8 by the same route.
///
/// Cached so playing an episode does not re-read a file over SMB every time.
/// The sidecar's own size and mtime are stored with it, which is what keeps the
/// cache honest: running the detector *after* a file has been played would
/// otherwise leave "no markers" cached forever.
const SCHEMA_V5: &str = r#"
CREATE TABLE skip_markers (
    file_id       INTEGER PRIMARY KEY REFERENCES media_files(id) ON DELETE CASCADE,

    sidecar_path  TEXT    NOT NULL,
    sidecar_size  INTEGER NOT NULL,
    sidecar_mtime INTEGER NOT NULL,

    intro_start   REAL,
    intro_end     REAL,
    credits_start REAL,
    credits_end   REAL,

    checked_at    INTEGER NOT NULL
);
"#;

/// Schema version 6: the provider's trailer video id, stored on the title.
///
/// Kept on the title row rather than fetched when the detail page opens: the
/// key arrives with the rest of the metadata during matching at no extra cost,
/// and browsing should not depend on a provider being reachable.
const SCHEMA_V6: &str = r#"
ALTER TABLE titles ADD COLUMN trailer_key  TEXT;
ALTER TABLE titles ADD COLUMN trailer_site TEXT;
"#;

/// Schema version 7: title logo artwork, and cast.
///
/// Both arrive on the *same* TMDB detail request the match already makes —
/// `append_to_response` grows by two words and costs no extra round trip — so
/// neither is a new provider or a new rate-limit concern.
///
/// `people` is deliberately denormalised and keyed by title. Cast is a property
/// of a title here, not an entity with a life of its own: nothing in this app
/// asks "what else were they in", and a shared `people` table plus a join table
/// would buy that at the cost of orphan cleanup on every re-match. Re-matching
/// replaces a title's rows wholesale, which a `title_id` cascade makes free.
const SCHEMA_V7: &str = r#"
ALTER TABLE titles ADD COLUMN logo_url TEXT;

CREATE TABLE people (
    id          INTEGER PRIMARY KEY,
    title_id    INTEGER NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
    name        TEXT    NOT NULL,
    character   TEXT,
    profile_url TEXT,
    -- Billing order as the provider gave it. The list is meaningless reordered:
    -- the first few names are the ones anyone recognises.
    ord         INTEGER NOT NULL,
    UNIQUE(title_id, ord)
);

CREATE INDEX idx_people_title ON people(title_id);
"#;

/// Schema version 8: skip markers stop being *the sidecar's* markers.
///
/// V5 keyed the cache on one sidecar's path, size and mtime, because a sidecar
/// was the only thing that could produce a marker. There are now three sources
/// — Skiptro's own database, a sidecar, and TheIntroDB — so the cache has to
/// record which one won each segment, and it needs two different notions of
/// staleness rather than one:
///
/// * `local_key` fingerprints whatever the **local** sources looked like when
///   this row was written. It changes when Skiptro rescans or a sidecar is
///   rewritten, which is what stops "no markers" being cached forever.
/// * `remote_at` is when the **network** source was last asked. Local sources
///   are free to re-read; a remote one must not be, so it is re-asked on a
///   schedule instead of on every play.
///
/// The old table is dropped rather than migrated. It is a cache with no
/// authority — every row in it can be rebuilt from the sources in one query —
/// and carrying three sidecar columns forward to describe data that no longer
/// comes from a sidecar would be a lie in the schema.
const SCHEMA_V8: &str = r#"
DROP TABLE IF EXISTS skip_markers;

CREATE TABLE skip_markers (
    file_id        INTEGER PRIMARY KEY REFERENCES media_files(id) ON DELETE CASCADE,

    intro_start    REAL,
    intro_end      REAL,
    intro_source   TEXT,

    credits_start  REAL,
    -- NULL means "to the end of the file". Credits run to the end by
    -- definition, and TheIntroDB says so with a null of its own; inventing a
    -- number here would be inventing data.
    credits_end    REAL,
    credits_source TEXT,

    local_key      TEXT    NOT NULL,
    remote_at      INTEGER,

    checked_at     INTEGER NOT NULL
);
"#;

/// Schema version 9: segments this app detected itself.
///
/// Kept in its own table rather than as more columns on `skip_markers`, because
/// the two have different lifetimes. `skip_markers` is a **cache** — every row
/// is rebuildable in one query and it is dropped wholesale when its shape
/// changes. This is the opposite: minutes of ffmpeg and fingerprinting per
/// season, and losing it means doing that again.
///
/// A row whose four segment columns are all NULL is meaningful: "analysed, and
/// there is no intro or credits here". Without it a show that genuinely has no
/// intro would be re-analysed on every run, forever.
///
/// `file_size` and `file_mtime` are copied from `media_files` at analysis time
/// so a replaced file is re-analysed rather than keeping markers measured
/// against bytes that are gone.
const SCHEMA_V9: &str = r#"
CREATE TABLE analysed_segments (
    file_id       INTEGER PRIMARY KEY REFERENCES media_files(id) ON DELETE CASCADE,

    intro_start   REAL,
    intro_end     REAL,
    credits_start REAL,
    credits_end   REAL,

    file_size     INTEGER NOT NULL,
    file_mtime    INTEGER NOT NULL,
    analysed_at   INTEGER NOT NULL
);
"#;

/// Schema version 10: titles taken out of Continue Watching by hand.
///
/// "Remove" used to delete the file's resume point. That did nothing at all
/// for a "Next episode" card — there is no resume row to delete, it is derived
/// from the last *finished* episode — and it turned a part-watched card into a
/// "Next episode" card for the same show. A show you gave up on could never
/// leave Home.
///
/// Recorded per title with a time, and honoured only against activity older
/// than it: watching the show again brings it back, which is the one moment
/// it should come back. The resume point itself is kept.
const SCHEMA_V10: &str = r#"
CREATE TABLE continue_dismissed (
    title_id     INTEGER PRIMARY KEY REFERENCES titles(id) ON DELETE CASCADE,
    dismissed_at INTEGER NOT NULL
);
"#;

/// Schema version 11: the last episode a file covers.
///
/// `Show.S01E01E02.mkv` parses to episodes 1 *and* 2, and only the first was
/// kept: E02 showed as "not in library", could not be marked watched, and
/// "next episode" from E01 went nowhere useful. NULL means the file holds one
/// episode — every existing single-episode row needs no change.
///
/// Backfilled from `parsed_json`, which already holds guessit's raw output, so
/// files parsed before this version gain their range without a re-parse.
const SCHEMA_V11: &str = r#"
ALTER TABLE media_files ADD COLUMN parsed_episode_last INTEGER;

UPDATE media_files
   SET parsed_episode_last =
       (SELECT MAX(CAST(value AS INTEGER)) FROM json_each(media_files.parsed_json, '$.episode'))
 WHERE json_valid(parsed_json)
   AND json_type(parsed_json, '$.episode') = 'array';
"#;

/// Schema version 12: files the automatic matcher must leave alone.
///
/// "Wrong? Unlink" put a wrongly matched file back into the review queue as
/// `parsed` — and the next launch's matcher took every `parsed` file, made the
/// same choice again, and quietly re-linked it. A hand-made decision lasted
/// until the app was restarted. `match_hold = 1` is that decision: the file
/// waits in Needs attention until someone picks the right title, and choosing
/// one clears it.
const SCHEMA_V12: &str = r#"
ALTER TABLE media_files ADD COLUMN match_hold INTEGER NOT NULL DEFAULT 0;
"#;

/// Schema version 13: watch history that belongs to the episode.
///
/// `playback_state` is keyed by file row, and a file row is a path — so a
/// moved, renamed, upgraded or re-added file started with no history, and a
/// removed folder took its history with it. `watch_history` names what was
/// watched by the providers' ids and season/episode, and references no row
/// that the library ever deletes. See `history.rs` for how the two tables are
/// kept in step.
///
/// Filled from the existing `playback_state` of every matched file: one row
/// per episode a file covers (a double-episode file covers two), and where two
/// copies of one episode both have state, the most recently touched wins.
const SCHEMA_V13: &str = r#"
CREATE TABLE watch_history (
    id            INTEGER PRIMARY KEY,
    kind          TEXT    NOT NULL,          -- 'movie' | 'series'
    provider      TEXT    NOT NULL,
    provider_id   TEXT    NOT NULL,
    imdb_id       TEXT,
    tmdb_id       TEXT,
    season        INTEGER,                   -- NULL for a film
    episode       INTEGER,
    -- "Example Show S04E05": for a person reading the table, never parsed.
    label         TEXT,
    position_secs REAL    NOT NULL,
    duration_secs REAL,
    completed     INTEGER NOT NULL DEFAULT 0,
    updated_at    INTEGER NOT NULL
);
CREATE INDEX idx_history_provider ON watch_history(provider, provider_id, season, episode);
CREATE INDEX idx_history_imdb ON watch_history(imdb_id, season, episode) WHERE imdb_id IS NOT NULL;
CREATE INDEX idx_history_tmdb ON watch_history(tmdb_id, season, episode) WHERE tmdb_id IS NOT NULL;

WITH RECURSIVE covered(file_id, season, episode, last) AS (
    SELECT m.id, m.parsed_season, m.parsed_episode,
           MAX(COALESCE(m.parsed_episode_last, m.parsed_episode), m.parsed_episode)
      FROM media_files m
      JOIN titles t ON t.id = m.title_id
     WHERE t.kind = 'series'
       AND m.parsed_season IS NOT NULL
       AND m.parsed_episode IS NOT NULL
    UNION ALL
    SELECT file_id, season, episode + 1, last FROM covered WHERE episode < last
),
items AS (
    SELECT t.kind, t.provider, t.provider_id, NULLIF(t.imdb_id, '') AS imdb_id,
           NULLIF(t.tmdb_id, '') AS tmdb_id, c.season, c.episode,
           t.title || printf(' S%02dE%02d', c.season, c.episode) AS label,
           p.position_secs, p.duration_secs, p.completed, p.updated_at
      FROM playback_state p
      JOIN covered c ON c.file_id = p.file_id
      JOIN media_files m ON m.id = p.file_id
      JOIN titles t ON t.id = m.title_id
    UNION ALL
    SELECT t.kind, t.provider, t.provider_id, NULLIF(t.imdb_id, ''), NULLIF(t.tmdb_id, ''),
           NULL, NULL, t.title,
           p.position_secs, p.duration_secs, p.completed, p.updated_at
      FROM playback_state p
      JOIN media_files m ON m.id = p.file_id
      JOIN titles t ON t.id = m.title_id
     WHERE t.kind <> 'series'
),
ranked AS (
    SELECT *, ROW_NUMBER() OVER (
                  PARTITION BY provider, provider_id, season, episode
                  ORDER BY updated_at DESC, completed DESC) AS n
      FROM items
)
INSERT INTO watch_history
    (kind, provider, provider_id, imdb_id, tmdb_id, season, episode, label,
     position_secs, duration_secs, completed, updated_at)
SELECT kind, provider, provider_id, imdb_id, tmdb_id, season, episode, label,
       position_secs, duration_secs, completed, updated_at
  FROM ranked
 WHERE n = 1;
"#;

/// Schema version 14: what is inside each file — picture, sound, subtitles.
///
/// Read with ffprobe (see `probe.rs`) once per file and kept here, because a
/// detail page cannot wait for a subprocess and a file on a sleeping NAS may
/// take seconds to answer. `size_bytes` and `modified_at` are the file as it
/// was read: when either differs from `media_files`, the file is read again.
/// `probe_version` does the same job for the reader itself — raising
/// `probe::MIN_VERSION` re-reads everything once.
///
/// `details` is NULL and `error` set when ffprobe could not read the file (a
/// disc image, a damaged file). That is kept too, so the file is not tried on
/// every scan; it is tried again when it changes.
const SCHEMA_V14: &str = r#"
CREATE TABLE media_probe (
    file_id       INTEGER PRIMARY KEY REFERENCES media_files(id) ON DELETE CASCADE,
    size_bytes    INTEGER NOT NULL,
    modified_at   INTEGER NOT NULL,
    probe_version INTEGER NOT NULL,
    probed_at     INTEGER NOT NULL,
    details       TEXT,                      -- JSON, probe::MediaDetails
    error         TEXT
);
"#;

/// Schema version 15: the picture's own shape, measured (see `aspect.rs`).
///
/// A remux keeps a 2.39:1 film's black bars inside a 16:9 frame, so the
/// file's own figure is 1.78:1. `picture_aspect` is what the picture measures
/// once the bars are taken off; `picture_aspect_alt` is a taller shape it
/// opens up to for part of its length (IMAX scenes), NULL for most films.
/// `picture_version` is `aspect::MEASURE_VERSION` when measured — with both
/// ratios NULL when the measurement found no answer — and NULL when not yet.
const SCHEMA_V15: &str = r#"
ALTER TABLE media_probe ADD COLUMN picture_version    INTEGER;
ALTER TABLE media_probe ADD COLUMN picture_aspect     REAL;
ALTER TABLE media_probe ADD COLUMN picture_aspect_alt REAL;
"#;

/// Schema version 16: the US age rating and the studios, from TMDB.
///
/// `certification` follows the TMDB-only convention of `logo_url`: NULL means
/// never asked, which is what makes the details pass fetch every existing
/// TMDB title once to fill it; an empty string means TMDB has none. The
/// studios — production companies for a film, networks for a series — come
/// in the same fetch and are replaced wholesale, like the cast.
const SCHEMA_V16: &str = r#"
ALTER TABLE titles ADD COLUMN certification TEXT;

CREATE TABLE studios (
    title_id  INTEGER NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
    ord       INTEGER NOT NULL,
    name      TEXT    NOT NULL,
    logo_url  TEXT,
    PRIMARY KEY (title_id, ord)
);
"#;

/// Schema version 17: IMDb's ratings for the library's titles (`imdb.rs`).
///
/// Keyed by IMDb id rather than by title row, so a title matched again keeps
/// its rating. Only the library's rows of IMDb's file are ever kept — its
/// terms allow no wider copy — and each fetch replaces them all. A library
/// title IMDb has no rating for gets a row with NULLs: looked up, none, so it
/// does not bring the file down again every week.
const SCHEMA_V17: &str = r#"
CREATE TABLE imdb_ratings (
    imdb_id  TEXT    PRIMARY KEY,
    rating   REAL,
    votes    INTEGER
);
"#;

/// Schema version 18: Rotten Tomatoes scores from OMDb (`omdb.rs`).
///
/// Only with the user's own OMDb key. By IMDb id, like `imdb_ratings`.
/// `tomatometer` NULL with a `fetched_at` means OMDb was asked and has none,
/// which waits a month like any other answer.
const SCHEMA_V18: &str = r#"
CREATE TABLE omdb_scores (
    imdb_id      TEXT    PRIMARY KEY,
    tomatometer  INTEGER,
    fetched_at   INTEGER NOT NULL
);
"#;

/// Schema version 19: recaps, a film's scene after the credits, and a second
/// community source (IntroDB.app, `introdb_app.rs`).
///
/// `skip_markers` gains the two new segments and loses `remote_at`. With two
/// network sources one timestamp could not say which of them was due, so each
/// source's answer now has a row of its own in `remote_skip_answers`, with the
/// time it was given. Both tables are caches — the first is rebuilt from the
/// sources in one call, the second expires after a month by the services'
/// terms — so the old table is dropped rather than migrated, as in V8. The cost
/// is that TheIntroDB is asked once more about each episode as it is next
/// played.
const SCHEMA_V19: &str = r#"
DROP TABLE IF EXISTS skip_markers;

CREATE TABLE skip_markers (
    file_id             INTEGER PRIMARY KEY REFERENCES media_files(id) ON DELETE CASCADE,

    intro_start         REAL,
    intro_end           REAL,
    intro_source        TEXT,

    recap_start         REAL,
    recap_end           REAL,
    recap_source        TEXT,

    credits_start       REAL,
    -- NULL means "to the end of the file", as in V8.
    credits_end         REAL,
    credits_source      TEXT,

    post_credits_start  REAL,
    post_credits_end    REAL,
    post_credits_source TEXT,

    local_key           TEXT    NOT NULL,
    checked_at          INTEGER NOT NULL
);

CREATE TABLE remote_skip_answers (
    file_id             INTEGER NOT NULL REFERENCES media_files(id) ON DELETE CASCADE,
    -- 'introdb' (TheIntroDB) or 'introdb-app' (IntroDB.app).
    source              TEXT    NOT NULL,

    intro_start         REAL,
    intro_end           REAL,
    recap_start         REAL,
    recap_end           REAL,
    credits_start       REAL,
    credits_end         REAL,
    post_credits_start  REAL,
    post_credits_end    REAL,

    -- When the service answered. A row with every segment NULL is an answer
    -- too: "nobody has timed this", which waits its month like any other.
    fetched_at          INTEGER NOT NULL,
    PRIMARY KEY (file_id, source)
);
"#;

/// Schema version 20: films and episodes finished while SIMKL is connected,
/// waiting to be sent (`simkl.rs`).
///
/// A queue rather than a send on the spot, so being offline loses nothing:
/// rows leave when SIMKL has accepted them. `key` makes one row per thing
/// watched, so the same episode finished twice before a send is one watch —
/// the first one kept. Nothing here refers to a file or a title row; like
/// `watch_history`, it is by the ids SIMKL finds titles by.
const SCHEMA_V20: &str = r#"
CREATE TABLE simkl_outbox (
    id          INTEGER PRIMARY KEY,
    key         TEXT    NOT NULL UNIQUE,
    kind        TEXT    NOT NULL,          -- 'movie' | 'episode'
    imdb_id     TEXT,
    tmdb_id     TEXT,
    season      INTEGER,
    episode     INTEGER,
    watched_at  INTEGER NOT NULL,
    queued_at   INTEGER NOT NULL
);
"#;

/// Schema version 21: one send queue for every watch-tracking service.
///
/// `simkl_outbox` becomes `watch_outbox` with a `service` column, so Trakt
/// (`trakt.rs`) queues beside SIMKL from the same place, and a finished episode
/// is one row per connected service. Rows waiting for SIMKL are carried over,
/// not dropped: they are watches SIMKL has not heard about yet.
const SCHEMA_V21: &str = r#"
CREATE TABLE watch_outbox (
    id          INTEGER PRIMARY KEY,
    service     TEXT    NOT NULL,          -- 'simkl' | 'trakt'
    key         TEXT    NOT NULL,
    kind        TEXT    NOT NULL,          -- 'movie' | 'episode'
    imdb_id     TEXT,
    tmdb_id     TEXT,
    season      INTEGER,
    episode     INTEGER,
    watched_at  INTEGER NOT NULL,
    queued_at   INTEGER NOT NULL,
    UNIQUE (service, key)
);

INSERT INTO watch_outbox
    (service, key, kind, imdb_id, tmdb_id, season, episode, watched_at, queued_at)
SELECT 'simkl', key, kind, imdb_id, tmdb_id, season, episode, watched_at, queued_at
  FROM simkl_outbox ORDER BY id;

DROP TABLE simkl_outbox;
"#;

/// Schema version 22: subtitles fetched from OpenSubtitles (`opensubtitles.rs`).
///
/// One row per subtitle fetched for a file, so a rewatch uses no download,
/// and one row with no `path` when an automatic search for forced subtitles
/// found none — believed for a month, so a file without them is not searched
/// for at every play. The files themselves are in app data, never beside the
/// video; a row whose file has gone is simply not offered.
const SCHEMA_V22: &str = r#"
CREATE TABLE subtitle_files (
    id             INTEGER PRIMARY KEY,
    media_file_id  INTEGER NOT NULL REFERENCES media_files(id) ON DELETE CASCADE,
    language       TEXT    NOT NULL,
    forced         INTEGER NOT NULL,
    os_file_id     INTEGER,
    path           TEXT,
    fetched_at     INTEGER NOT NULL
);
CREATE INDEX idx_subtitle_files ON subtitle_files(media_file_id, language, forced);
"#;

/// Schema version 23: resume points for videos that are not in the library.
///
/// A video opened from the file manager, the command line or dropped on the
/// window plays whether or not a library folder holds it (`opened.rs`). Those
/// have no `media_files` row to hang a `playback_state` on, so they are kept
/// here by path **and size**: a different file saved under the same name (a
/// better copy, a finished download) starts from the beginning rather than at
/// a position in some other file. Only the newest rows are kept
/// (`playback::LOOSE_KEEP`); nothing here is history anyone asked for.
const SCHEMA_V23: &str = r#"
CREATE TABLE loose_playback (
    path          TEXT    NOT NULL,
    size          INTEGER NOT NULL,
    position_secs REAL    NOT NULL,
    duration_secs REAL,
    completed     INTEGER NOT NULL DEFAULT 0,
    updated_at    INTEGER NOT NULL,
    PRIMARY KEY (path, size)
);
CREATE INDEX idx_loose_updated ON loose_playback(updated_at DESC);
"#;

/// Schema version 24: Videos folders (LOCAL-MEDIA.md phase 2, `videos.rs`).
///
/// A third kind of library folder, `videos`, holding what is neither a film
/// nor a show — home recordings, concerts, downloads. It is given a **name**
/// when added, because a folder called `Camera` says little on a tile. Its
/// files are never parsed or matched (`match_status = 'video'`), so they never
/// reach Needs attention.
///
/// Track choices for a video are kept per **folder** (`video_prefs`, keyed by
/// the file's own folder) where a film's are kept per title; and a video's
/// Continue Watching card is put away per folder (`video_dismissed`), as a
/// show's is per title.
const SCHEMA_V24: &str = r#"
ALTER TABLE library_roots ADD COLUMN name TEXT;
CREATE TABLE video_prefs (
    dir         TEXT    PRIMARY KEY,
    audio_lang  TEXT,
    sub_lang    TEXT,
    sub_enabled INTEGER NOT NULL DEFAULT 1,
    updated_at  INTEGER NOT NULL
);
CREATE TABLE video_dismissed (
    dir          TEXT    PRIMARY KEY,
    dismissed_at INTEGER NOT NULL
);
"#;

/// Schema version 25: a resume point known only as a share of the file.
///
/// Trakt keeps where a film was paused as a percentage (`trakt_resume.rs`).
/// A copy that has been played here knows its length and gets seconds; one
/// that has not — the usual case on a second device — keeps the percentage
/// here, and the player opens the file at that share of its own length. A
/// position saved here clears it.
const SCHEMA_V25: &str = r#"
ALTER TABLE playback_state ADD COLUMN fraction REAL;
"#;

/// Schema version 26: playlists (LOCAL-MEDIA.md phase 5, `playlists.rs`).
///
/// An item keeps its **path** as well as the library file it was: a file the
/// library no longer holds (its folder removed, or one that was never in it —
/// an imported `.m3u` keeps those as loose files) still plays by path, and a
/// file scanned in again is found by that path. `ON DELETE SET NULL` rather
/// than a cascade, so removing a library folder never empties a playlist.
/// `current_item` is the item last started, where Play carries on.
const SCHEMA_V26: &str = r#"
CREATE TABLE playlists (
    id           INTEGER PRIMARY KEY,
    name         TEXT    NOT NULL,
    current_item INTEGER,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL
);
CREATE TABLE playlist_items (
    id          INTEGER PRIMARY KEY,
    playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    position    INTEGER NOT NULL,
    file_id     INTEGER REFERENCES media_files(id) ON DELETE SET NULL,
    path        TEXT    NOT NULL
);
CREATE INDEX idx_playlist_items ON playlist_items(playlist_id, position);
"#;

/// A watched file's position is no longer where it finished or was marked
/// watched (0.13.1): a re-watch keeps the ✓ and its position is offered as a
/// resume (`resume.ts`). Rows written before then held the old meaning, so
/// they start from the beginning.
const SCHEMA_V27: &str = r#"
UPDATE playback_state SET position_secs = 0 WHERE completed = 1;
UPDATE watch_history SET position_secs = 0 WHERE completed = 1;
"#;

/// Pictures found beside the files — a `poster.jpg` or `<film>-fanart.jpg`
/// left by Kodi, Jellyfin or tinyMediaManager — and the frame taken for a
/// title kept without a match (`local_art.rs`). One per title and kind; the
/// copy in the artwork folder is what the page shows, the source is only read.
const SCHEMA_V28: &str = r#"
CREATE TABLE local_art (
    title_id   INTEGER NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
    kind       TEXT    NOT NULL,          -- 'poster' | 'backdrop'
    source     TEXT    NOT NULL,          -- the file beside the video, or 'frame'
    size       INTEGER NOT NULL,
    modified   INTEGER NOT NULL,
    local_path TEXT    NOT NULL,          -- 'artwork' + separator + name
    PRIMARY KEY (title_id, kind)
);
"#;

/// A second subtitle language shown at the top of the picture with the first
/// (mpv's `secondary-sid`), remembered per title and per Videos folder like
/// the first. NULL is none.
const SCHEMA_V29: &str = r#"
ALTER TABLE title_prefs ADD COLUMN sub2_lang TEXT;
ALTER TABLE video_prefs ADD COLUMN sub2_lang TEXT;
"#;

/// How a playlist plays, kept per playlist (playlists.rs): shuffled or in its
/// own order, and round again from the start at the end. `shuffle_order` is
/// the shuffled round as item ids, comma-separated; empty when not shuffled.
const SCHEMA_V30: &str = r#"
ALTER TABLE playlists ADD COLUMN shuffle INTEGER NOT NULL DEFAULT 0;
ALTER TABLE playlists ADD COLUMN repeat_all INTEGER NOT NULL DEFAULT 0;
ALTER TABLE playlists ADD COLUMN shuffle_order TEXT NOT NULL DEFAULT '';
"#;

/// My list (my_list.rs): titles kept handy, to watch or loved — one list, not
/// separate favourites and a watchlist (owner, 2026-10-24). Local only: never
/// sent to SIMKL or Trakt, which only ever receive history. Named by the
/// provider's ids, as watch_history is, not by `titles.id`: matching again
/// (a key added, a folder moved) makes new title rows, and the list must
/// outlive that.
const SCHEMA_V31: &str = r#"
CREATE TABLE my_list (
    id          INTEGER PRIMARY KEY,
    kind        TEXT    NOT NULL,
    provider    TEXT    NOT NULL,
    provider_id TEXT    NOT NULL,
    imdb_id     TEXT,
    tmdb_id     TEXT,
    added_at    INTEGER NOT NULL,
    UNIQUE (kind, provider, provider_id)
);
"#;

/// When a title matched through a fallback (Wikidata, OMDb, TVmaze) was last
/// looked for on TMDB without a confident answer (match.ts,
/// `upgradeFallbackTitles`), so the next scans ask about the others first and
/// the same title is asked about again only a month later. NULL is never.
const SCHEMA_V32: &str = r#"
ALTER TABLE titles ADD COLUMN upgrade_checked_at INTEGER;
"#;

/// The version of a film or show picked last time (versions.rs): the file's
/// path, and its words without the size, which carry a show's choice over to
/// its other episodes. By the provider's ids, as my_list, so it comes through
/// matching again.
const SCHEMA_V33: &str = r#"
CREATE TABLE version_choice (
    id          INTEGER PRIMARY KEY,
    kind        TEXT    NOT NULL,
    provider    TEXT    NOT NULL,
    provider_id TEXT    NOT NULL,
    imdb_id     TEXT,
    tmdb_id     TEXT,
    path        TEXT    NOT NULL,
    key         TEXT    NOT NULL,
    updated_at  INTEGER NOT NULL,
    UNIQUE (kind, provider, provider_id)
);
"#;

/// What a title's page says beyond the overview (TMDB's detail request,
/// nothing more asked): who directed and wrote a film or created a show, the
/// collection a film belongs to, and whether a show has ended or when its next
/// episode airs. NULL is never asked, so every TMDB title is fetched once more
/// (`titles_needing_detail`); an empty string is asked and TMDB has none.
/// Names are tab-separated, as the cast is for search.
const SCHEMA_V34: &str = r#"
ALTER TABLE titles ADD COLUMN directors TEXT;
ALTER TABLE titles ADD COLUMN writers TEXT;
ALTER TABLE titles ADD COLUMN collection_id TEXT;
ALTER TABLE titles ADD COLUMN collection_name TEXT;
ALTER TABLE titles ADD COLUMN show_status TEXT;
ALTER TABLE titles ADD COLUMN next_air_date TEXT;
ALTER TABLE titles ADD COLUMN next_air_season INTEGER;
ALTER TABLE titles ADD COLUMN next_air_episode INTEGER;
CREATE INDEX titles_collection ON titles(collection_id) WHERE collection_id IS NOT NULL AND collection_id <> '';
"#;

/// Actor pages (people.rs): TMDB's id for each cast member, so "in your
/// library" is that person and never another of the same name, and what
/// TMDB says of a person, fetched when their page opens and kept a month.
/// Credits are `movie:603` / `tv:1399`, tab-separated. Every TMDB title is
/// fetched once more for its cast's ids (`directors` back to never asked).
const SCHEMA_V35: &str = r#"
ALTER TABLE people ADD COLUMN person_id TEXT;
CREATE INDEX people_person ON people(person_id) WHERE person_id IS NOT NULL;
CREATE TABLE person_info (
    person_id   TEXT PRIMARY KEY,
    name        TEXT    NOT NULL,
    biography   TEXT,
    profile_url TEXT,
    imdb_id     TEXT,
    credits     TEXT    NOT NULL DEFAULT '',
    fetched_at  INTEGER NOT NULL
);
UPDATE titles SET directors = NULL WHERE tmdb_id IS NOT NULL AND tmdb_id <> '';
"#;

/// The poster chosen for a title (posters.rs, T20): a TMDB address, or ''
/// for the picture beside its files. By the provider's ids, as my_list, so
/// it comes through matching again.
const SCHEMA_V36: &str = r#"
CREATE TABLE poster_choice (
    id          INTEGER PRIMARY KEY,
    kind        TEXT    NOT NULL,
    provider    TEXT    NOT NULL,
    provider_id TEXT    NOT NULL,
    imdb_id     TEXT,
    tmdb_id     TEXT,
    url         TEXT    NOT NULL,
    updated_at  INTEGER NOT NULL,
    UNIQUE (kind, provider, provider_id)
);
"#;

/// Schema version 37: the length of the copy a tick was earned on, kept when the
/// file changes size, until the new copy's length says whether the old one was a
/// partial download (`history::file_changed_size`).
const SCHEMA_V37: &str = r#"
ALTER TABLE playback_state ADD COLUMN old_copy_secs REAL;
"#;

/// Schema version 38: "Worth a look" (`worth_a_look.rs`): the files to read
/// again under new matching rules, and what that found, for a person to decide.
/// Two new tables; nothing existing is touched.
const SCHEMA_V38: &str = r#"
CREATE TABLE worth_a_look_todo (
    file_id INTEGER PRIMARY KEY REFERENCES media_files(id) ON DELETE CASCADE
);
CREATE TABLE worth_a_look (
    file_id INTEGER PRIMARY KEY REFERENCES media_files(id) ON DELETE CASCADE,
    why     TEXT NOT NULL
);
"#;

/// Schema version 39: a file placed by hand on another season or episode
/// (`lifecycle::placed`, GitHub #14). `placed_from` holds what the name said,
/// as JSON; empty means the numbers are the name's. It is both the mark and
/// the undo. One nullable column; nothing existing is read or rewritten.
const SCHEMA_V39: &str = r#"
ALTER TABLE media_files ADD COLUMN placed_from TEXT;
"#;

/// Schema version 40: the details language (GitHub #18, #19). `title` is
/// what is shown, in the chosen language; `english_title` is TMDB's own,
/// for search and for Worth a look to compare file names with.
/// `details_language` is the language a title was fetched in: a title in
/// another language than the one chosen is fetched again
/// (`metadata::titles_in_other_language`). NULL is English, which is what
/// every title stored before this was.
const SCHEMA_V40: &str = r#"
ALTER TABLE titles ADD COLUMN english_title TEXT;
ALTER TABLE titles ADD COLUMN details_language TEXT;
"#;

/// Schema version 41: the details page's later items, all from TMDB's one
/// detail request. `certifications` is every country's age rating,
/// tab-separated `DK=15`, so the page shows the system's country and says
/// nothing when TMDB has none for it (the old `certification` stays the US
/// one). `similar_ids` is TMDB's recommendations (comma-separated TMDB ids):
/// only those the library holds are shown. `season_art` is each season's
/// poster. NULL is never asked, so every TMDB title is fetched once more.
const SCHEMA_V41: &str = r#"
ALTER TABLE titles ADD COLUMN certifications TEXT;
ALTER TABLE titles ADD COLUMN similar_ids TEXT;
CREATE TABLE season_art (
    title_id   INTEGER NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
    season     INTEGER NOT NULL,
    poster_url TEXT    NOT NULL,
    PRIMARY KEY (title_id, season)
);
"#;

/// Schema version 42: profiles (DESIGN.md "Profiles"). One shared library,
/// each person's own state on top. Every existing row becomes profile 1's,
/// and profile 1 has no name: one unnamed profile is today's Skrin.
///
/// Eight per-profile tables change their key to start with `profile_id`;
/// SQLite cannot alter a key, so each is rebuilt (new table, copy, drop,
/// rename, indexes again) inside this one migration's transaction. Nothing
/// refers to them, so dropping one cascades nowhere. `watch_history` and
/// `playlists` only gain the column: `playlist_items` refers to `playlists`,
/// and dropping it would empty every playlist through the cascade.
///
/// The per-person settings are moved, not copied, so nothing reads a stale
/// one; `settings::is_profile_key` is the same rule (a test holds them equal).
const SCHEMA_V42: &str = r#"
CREATE TABLE profiles (
    id             INTEGER PRIMARY KEY,
    uid            TEXT    UNIQUE,
    name           TEXT    NOT NULL DEFAULT '',
    colour         INTEGER,
    is_child       INTEGER NOT NULL DEFAULT 0,
    rating_ceiling TEXT,
    daily_minutes  INTEGER,
    sort           INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL DEFAULT 0
);
INSERT INTO profiles (id, uid, name, sort, created_at)
VALUES (1, lower(hex(randomblob(16))), '', 0, CAST(strftime('%s', 'now') AS INTEGER));

CREATE TABLE profile_roots (
    profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    root_id    INTEGER NOT NULL REFERENCES library_roots(id) ON DELETE CASCADE,
    PRIMARY KEY (profile_id, root_id)
);
CREATE TABLE profile_settings (
    profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    key        TEXT    NOT NULL,
    value      TEXT    NOT NULL,
    PRIMARY KEY (profile_id, key)
);
CREATE TABLE watch_time (
    profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    day        TEXT    NOT NULL,
    secs       REAL    NOT NULL DEFAULT 0,
    PRIMARY KEY (profile_id, day)
);

INSERT INTO profile_settings (profile_id, key, value)
SELECT 1, key, value FROM settings WHERE key IN (
    'lang_audio', 'lang_subs', 'subtitle_style', 'subtitles_sdh', 'forced_subs',
    'opensubtitles_forced', 'audio_description', 'dialogue_boost', 'sound_levelling',
    'sound_by_title', 'volume', 'theme_music', 'skip_mode', 'still_watching',
    'credits_tail_secs', 'home_layout', 'mini_player', 'high_contrast', 'discord_presence'
) OR ((key LIKE 'simkl\_%' ESCAPE '\' OR key LIKE 'trakt\_%' ESCAPE '\')
      AND key NOT IN ('simkl_client_id', 'trakt_client_id', 'trakt_client_secret'));
DELETE FROM settings WHERE key IN (
    'lang_audio', 'lang_subs', 'subtitle_style', 'subtitles_sdh', 'forced_subs',
    'opensubtitles_forced', 'audio_description', 'dialogue_boost', 'sound_levelling',
    'sound_by_title', 'volume', 'theme_music', 'skip_mode', 'still_watching',
    'credits_tail_secs', 'home_layout', 'mini_player', 'high_contrast', 'discord_presence'
) OR ((key LIKE 'simkl\_%' ESCAPE '\' OR key LIKE 'trakt\_%' ESCAPE '\')
      AND key NOT IN ('simkl_client_id', 'trakt_client_id', 'trakt_client_secret'));

CREATE TABLE playback_state_new (
    file_id       INTEGER NOT NULL REFERENCES media_files(id) ON DELETE CASCADE,
    position_secs REAL    NOT NULL,
    duration_secs REAL,
    completed     INTEGER NOT NULL DEFAULT 0,
    updated_at    INTEGER NOT NULL,
    fraction      REAL,
    old_copy_secs REAL,
    profile_id    INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
    PRIMARY KEY (profile_id, file_id)
);
INSERT INTO playback_state_new
    (file_id, position_secs, duration_secs, completed, updated_at, fraction, old_copy_secs, profile_id)
SELECT file_id, position_secs, duration_secs, completed, updated_at, fraction, old_copy_secs, 1
  FROM playback_state;
DROP TABLE playback_state;
ALTER TABLE playback_state_new RENAME TO playback_state;
CREATE INDEX idx_playback_updated ON playback_state(profile_id, updated_at DESC);
CREATE INDEX idx_playback_file ON playback_state(file_id);

CREATE TABLE title_prefs_new (
    title_id    INTEGER NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
    audio_lang  TEXT,
    sub_lang    TEXT,
    sub_enabled INTEGER NOT NULL DEFAULT 1,
    updated_at  INTEGER NOT NULL,
    sub2_lang   TEXT,
    profile_id  INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
    PRIMARY KEY (profile_id, title_id)
);
INSERT INTO title_prefs_new (title_id, audio_lang, sub_lang, sub_enabled, updated_at, sub2_lang, profile_id)
SELECT title_id, audio_lang, sub_lang, sub_enabled, updated_at, sub2_lang, 1 FROM title_prefs;
DROP TABLE title_prefs;
ALTER TABLE title_prefs_new RENAME TO title_prefs;
CREATE INDEX idx_title_prefs_title ON title_prefs(title_id);

CREATE TABLE continue_dismissed_new (
    title_id     INTEGER NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
    dismissed_at INTEGER NOT NULL,
    profile_id   INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
    PRIMARY KEY (profile_id, title_id)
);
INSERT INTO continue_dismissed_new (title_id, dismissed_at, profile_id)
SELECT title_id, dismissed_at, 1 FROM continue_dismissed;
DROP TABLE continue_dismissed;
ALTER TABLE continue_dismissed_new RENAME TO continue_dismissed;
CREATE INDEX idx_continue_dismissed_title ON continue_dismissed(title_id);

CREATE TABLE video_prefs_new (
    dir         TEXT    NOT NULL,
    audio_lang  TEXT,
    sub_lang    TEXT,
    sub_enabled INTEGER NOT NULL DEFAULT 1,
    updated_at  INTEGER NOT NULL,
    sub2_lang   TEXT,
    profile_id  INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
    PRIMARY KEY (profile_id, dir)
);
INSERT INTO video_prefs_new (dir, audio_lang, sub_lang, sub_enabled, updated_at, sub2_lang, profile_id)
SELECT dir, audio_lang, sub_lang, sub_enabled, updated_at, sub2_lang, 1 FROM video_prefs;
DROP TABLE video_prefs;
ALTER TABLE video_prefs_new RENAME TO video_prefs;

CREATE TABLE video_dismissed_new (
    dir          TEXT    NOT NULL,
    dismissed_at INTEGER NOT NULL,
    profile_id   INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
    PRIMARY KEY (profile_id, dir)
);
INSERT INTO video_dismissed_new (dir, dismissed_at, profile_id)
SELECT dir, dismissed_at, 1 FROM video_dismissed;
DROP TABLE video_dismissed;
ALTER TABLE video_dismissed_new RENAME TO video_dismissed;

CREATE TABLE my_list_new (
    id          INTEGER PRIMARY KEY,
    kind        TEXT    NOT NULL,
    provider    TEXT    NOT NULL,
    provider_id TEXT    NOT NULL,
    imdb_id     TEXT,
    tmdb_id     TEXT,
    added_at    INTEGER NOT NULL,
    profile_id  INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
    UNIQUE (profile_id, kind, provider, provider_id)
);
INSERT INTO my_list_new (id, kind, provider, provider_id, imdb_id, tmdb_id, added_at, profile_id)
SELECT id, kind, provider, provider_id, imdb_id, tmdb_id, added_at, 1 FROM my_list;
DROP TABLE my_list;
ALTER TABLE my_list_new RENAME TO my_list;

CREATE TABLE watch_outbox_new (
    id          INTEGER PRIMARY KEY,
    service     TEXT    NOT NULL,
    key         TEXT    NOT NULL,
    kind        TEXT    NOT NULL,
    imdb_id     TEXT,
    tmdb_id     TEXT,
    season      INTEGER,
    episode     INTEGER,
    watched_at  INTEGER NOT NULL,
    queued_at   INTEGER NOT NULL,
    profile_id  INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
    UNIQUE (profile_id, service, key)
);
INSERT INTO watch_outbox_new
    (id, service, key, kind, imdb_id, tmdb_id, season, episode, watched_at, queued_at, profile_id)
SELECT id, service, key, kind, imdb_id, tmdb_id, season, episode, watched_at, queued_at, 1
  FROM watch_outbox;
DROP TABLE watch_outbox;
ALTER TABLE watch_outbox_new RENAME TO watch_outbox;

CREATE TABLE loose_playback_new (
    path          TEXT    NOT NULL,
    size          INTEGER NOT NULL,
    position_secs REAL    NOT NULL,
    duration_secs REAL,
    completed     INTEGER NOT NULL DEFAULT 0,
    updated_at    INTEGER NOT NULL,
    profile_id    INTEGER NOT NULL DEFAULT 1 REFERENCES profiles(id) ON DELETE CASCADE,
    PRIMARY KEY (profile_id, path, size)
);
INSERT INTO loose_playback_new (path, size, position_secs, duration_secs, completed, updated_at, profile_id)
SELECT path, size, position_secs, duration_secs, completed, updated_at, 1 FROM loose_playback;
DROP TABLE loose_playback;
ALTER TABLE loose_playback_new RENAME TO loose_playback;
CREATE INDEX idx_loose_updated ON loose_playback(profile_id, updated_at DESC);

ALTER TABLE watch_history ADD COLUMN profile_id INTEGER NOT NULL DEFAULT 1;
CREATE INDEX idx_history_profile ON watch_history(profile_id, provider, provider_id, season, episode);
ALTER TABLE playlists ADD COLUMN profile_id INTEGER NOT NULL DEFAULT 1;
CREATE INDEX idx_playlists_profile ON playlists(profile_id);
"#;

/// The language a film or show was made in (TMDB's `original_language`), so
/// "original" sound is that and not whatever a file marks as default. NULL is
/// never asked, so every TMDB title is fetched once more
/// (`titles_needing_detail`); an empty string is asked and TMDB has none.
const SCHEMA_V43: &str = r#"
ALTER TABLE titles ADD COLUMN original_language TEXT;
"#;

/// An episode whose name gives no season, counted through the show's list
/// (`lifecycle/counting.rs`). `counted_from` holds what the name said, as
/// `placed_from` does for a placement by hand; empty means nothing was
/// counted. One nullable column; the next scan does the counting.
const SCHEMA_V44: &str = r#"
ALTER TABLE media_files ADD COLUMN counted_from TEXT;
"#;

/// The show a file waits for: refused because the show's list does not have
/// its episode (`lifecycle/counting.rs`), and placed when the list grows.
const SCHEMA_V45: &str = r#"
ALTER TABLE media_files ADD COLUMN waiting_for INTEGER REFERENCES titles(id) ON DELETE SET NULL;
CREATE INDEX idx_media_waiting_for ON media_files(waiting_for);
"#;

/// A title is its kind, provider and number together. TMDB numbers films and
/// shows separately, and with the kind left out film 77 and show 77 were one
/// row: whichever was matched second took the first one's place, files and all.
///
/// SQLite cannot change a UNIQUE rule in place, so the table is made again with
/// every row and id as it was. Eight tables point at it, most ON DELETE
/// CASCADE, and dropping it deletes its rows: [`migrate`] switches foreign keys
/// off for this step, or every episode would go with it.
const SCHEMA_V46: &str = r#"
CREATE TABLE titles_new (
    id           INTEGER PRIMARY KEY,
    kind         TEXT    NOT NULL,          -- 'movie' | 'series'
    provider     TEXT    NOT NULL,          -- 'tmdb' | 'tvmaze' | 'omdb' | 'wikidata' | 'imdb'
    provider_id  TEXT    NOT NULL,
    imdb_id      TEXT,
    tmdb_id      TEXT,
    title        TEXT    NOT NULL,
    year         INTEGER,
    overview     TEXT,
    genres       TEXT,                      -- JSON array
    runtime_mins INTEGER,
    rating       REAL,
    poster_url   TEXT,
    backdrop_url TEXT,
    fetched_at   INTEGER NOT NULL,
    trailer_key  TEXT,
    trailer_site TEXT,
    logo_url     TEXT,
    certification      TEXT,
    upgrade_checked_at INTEGER,
    directors          TEXT,
    writers            TEXT,
    collection_id      TEXT,
    collection_name    TEXT,
    show_status        TEXT,
    next_air_date      TEXT,
    next_air_season    INTEGER,
    next_air_episode   INTEGER,
    english_title      TEXT,
    details_language   TEXT,
    certifications     TEXT,
    similar_ids        TEXT,
    original_language  TEXT,
    UNIQUE(kind, provider, provider_id)
);
INSERT INTO titles_new
   (id, kind, provider, provider_id, imdb_id, tmdb_id, title, year, overview, genres,
    runtime_mins, rating, poster_url, backdrop_url, fetched_at, trailer_key, trailer_site,
    logo_url, certification, upgrade_checked_at, directors, writers, collection_id,
    collection_name, show_status, next_air_date, next_air_season, next_air_episode,
    english_title, details_language, certifications, similar_ids, original_language)
SELECT
    id, kind, provider, provider_id, imdb_id, tmdb_id, title, year, overview, genres,
    runtime_mins, rating, poster_url, backdrop_url, fetched_at, trailer_key, trailer_site,
    logo_url, certification, upgrade_checked_at, directors, writers, collection_id,
    collection_name, show_status, next_air_date, next_air_season, next_air_episode,
    english_title, details_language, certifications, similar_ids, original_language
  FROM titles;
DROP TABLE titles;
ALTER TABLE titles_new RENAME TO titles;
CREATE INDEX titles_collection ON titles(collection_id) WHERE collection_id IS NOT NULL AND collection_id <> '';
-- Its statistics went with the old table (`refresh_statistics_if_stale`).
ANALYZE titles;
"#;

/// A film and a show that shared a row before version 46 get a row each. The
/// first one matched had set the row's kind and the last one its name and text,
/// so a show was in the library under a film's name, or as a film with its
/// episodes as copies, and no scan put it right.
///
/// Whose text it is, TMDB's own fields say: only a show has a status, only a
/// film has writers or a collection. A title left without a text of its own is
/// called what its files are called until the next scan fetches it
/// (`fetched_at` 0), which is true with no network or key as well. The age
/// rating stays on both until then: a title with none is shown to a child
/// whose folder it is in, and nothing hidden before may come out by an update.
const SCHEMA_V47: &str = r#"
-- A show was saved on this film's row: TMDB always sends a show's status, and
-- nothing else writes one. `worn`: the text is the show's too. Only a film has
-- writers or a collection.
CREATE TEMP TABLE shared_films AS
SELECT t.id AS film,
       COALESCE(t.writers, '') = '' AND COALESCE(t.collection_id, '') = ''
         AND NOT EXISTS (SELECT 1 FROM media_files m
                          WHERE m.title_id = t.id AND lower(m.parsed_title) = lower(t.title)
                            AND m.parsed_season IS NULL AND m.parsed_episode IS NULL
                            AND COALESCE(m.parsed_kind, '') <> 'dated') AS worn,
       (SELECT m.parsed_title FROM media_files m
         WHERE m.title_id = t.id AND m.parsed_title IS NOT NULL
           AND (m.parsed_season IS NOT NULL OR m.parsed_episode IS NOT NULL OR m.parsed_kind = 'dated')
         ORDER BY m.missing, m.id LIMIT 1) AS show_name,
       (SELECT m.parsed_title FROM media_files m
         WHERE m.title_id = t.id AND m.parsed_title IS NOT NULL
           AND m.parsed_season IS NULL AND m.parsed_episode IS NULL
           AND COALESCE(m.parsed_kind, '') <> 'dated'
         ORDER BY m.missing, m.id LIMIT 1) AS film_name
  FROM titles t
 WHERE t.kind = 'movie' AND t.provider = 'tmdb' AND t.show_status IS NOT NULL;

-- The show gets a row of its own, with its text when the film was wearing it.
INSERT OR IGNORE INTO titles
   (kind, provider, provider_id, tmdb_id, fetched_at, title, year, overview, genres,
    runtime_mins, rating, poster_url, backdrop_url, logo_url, certification, certifications,
    directors, english_title, details_language, original_language,
    show_status, next_air_date, next_air_season, next_air_episode)
SELECT 'series', t.provider, t.provider_id, t.tmdb_id, 0,
       CASE WHEN s.worn THEN t.title ELSE s.show_name END,
       CASE WHEN s.worn THEN t.year END, CASE WHEN s.worn THEN t.overview END,
       CASE WHEN s.worn THEN t.genres END, CASE WHEN s.worn THEN t.runtime_mins END,
       CASE WHEN s.worn THEN t.rating END, CASE WHEN s.worn THEN t.poster_url END,
       CASE WHEN s.worn THEN t.backdrop_url END, CASE WHEN s.worn THEN t.logo_url END,
       t.certification, t.certifications,
       CASE WHEN s.worn THEN t.directors END, CASE WHEN s.worn THEN t.english_title END,
       CASE WHEN s.worn THEN t.details_language END, CASE WHEN s.worn THEN t.original_language END,
       t.show_status, t.next_air_date, t.next_air_season, t.next_air_episode
  FROM shared_films s JOIN titles t ON t.id = s.film
 WHERE s.show_name IS NOT NULL;

CREATE TEMP TABLE own_rows AS
SELECT s.film, s.worn, n.id AS show
  FROM shared_films s
  JOIN titles f ON f.id = s.film
  JOIN titles n ON n.kind = 'series' AND n.provider = f.provider AND n.provider_id = f.provider_id;

UPDATE media_files SET title_id = (SELECT show FROM own_rows WHERE film = title_id)
 WHERE title_id IN (SELECT film FROM own_rows)
   AND (parsed_season IS NOT NULL OR parsed_episode IS NOT NULL OR parsed_kind = 'dated');
UPDATE media_files SET waiting_for = (SELECT show FROM own_rows WHERE film = waiting_for)
 WHERE waiting_for IN (SELECT film FROM own_rows);
UPDATE OR IGNORE episodes SET title_id = (SELECT show FROM own_rows WHERE film = title_id)
 WHERE title_id IN (SELECT film FROM own_rows);
UPDATE OR IGNORE season_art SET title_id = (SELECT show FROM own_rows WHERE film = title_id)
 WHERE title_id IN (SELECT film FROM own_rows);
UPDATE OR IGNORE people SET title_id = (SELECT show FROM own_rows WHERE film = title_id)
 WHERE title_id IN (SELECT film FROM own_rows WHERE worn);
UPDATE OR IGNORE studios SET title_id = (SELECT show FROM own_rows WHERE film = title_id)
 WHERE title_id IN (SELECT film FROM own_rows WHERE worn);

-- What the film's row still has of the show's goes; its own text is fetched by
-- the next scan, and until then it is called what its file is called.
UPDATE titles SET show_status = NULL, next_air_date = NULL, next_air_season = NULL,
                  next_air_episode = NULL, fetched_at = 0
 WHERE id IN (SELECT film FROM shared_films);

-- The other way round: a show's row with a film's text.
CREATE TEMP TABLE worn_shows AS
SELECT t.id AS show,
       (SELECT m.parsed_title FROM media_files m
         WHERE m.title_id = t.id AND m.parsed_title IS NOT NULL
           AND (m.parsed_season IS NOT NULL OR m.parsed_episode IS NOT NULL OR m.parsed_kind = 'dated')
         ORDER BY m.missing, m.id LIMIT 1) AS show_name
  FROM titles t
 WHERE t.kind = 'series' AND t.provider = 'tmdb'
   AND (COALESCE(t.writers, '') <> '' OR COALESCE(t.collection_id, '') <> '');

CREATE TEMP TABLE renamed AS
SELECT film AS id, film_name AS name FROM shared_films WHERE worn AND film_name IS NOT NULL
UNION ALL
SELECT show, show_name FROM worn_shows WHERE show_name IS NOT NULL;

UPDATE titles
   SET title = (SELECT name FROM renamed WHERE renamed.id = titles.id),
       imdb_id = NULL, year = NULL, overview = NULL, genres = NULL, runtime_mins = NULL,
       rating = NULL, poster_url = NULL, backdrop_url = NULL, trailer_key = NULL,
       trailer_site = NULL, logo_url = NULL,
       directors = NULL, writers = NULL, collection_id = NULL, collection_name = NULL,
       english_title = NULL, details_language = NULL, similar_ids = NULL,
       original_language = NULL, fetched_at = 0
 WHERE id IN (SELECT id FROM renamed);
DELETE FROM people  WHERE title_id IN (SELECT id FROM renamed);
DELETE FROM studios WHERE title_id IN (SELECT id FROM renamed);

-- The film's file on the show's row was linked as a film. The matcher takes it
-- again; a choice made by a person is left for that person.
UPDATE media_files
   SET title_id = NULL, match_confidence = NULL, match_reason = NULL, match_status = 'parsed'
 WHERE match_status = 'matched' AND match_hold = 0 AND placed_from IS NULL AND counted_from IS NULL
   AND parsed_season IS NULL AND parsed_episode IS NULL AND parsed_kind = 'movie'
   AND COALESCE(match_reason, '') NOT LIKE 'manual:%'
   AND title_id IN (SELECT id FROM titles WHERE kind = 'series' AND provider = 'tmdb');

DROP TABLE renamed;
DROP TABLE worn_shows;
DROP TABLE own_rows;
DROP TABLE shared_films;
"#;

/// Subtitle files opened by hand for a film (`subtitle_by_hand.rs`), and who
/// chose something else after that. Two new tables; nothing that was there is
/// read or changed.
///
/// `media_file_id` is NULL for a film outside the library, known by
/// `film_path` and `film_size` as in `loose_playback`. The files are where the
/// person has them: only their paths are kept.
const SCHEMA_V48: &str = r#"
CREATE TABLE subtitle_by_hand (
    id            INTEGER PRIMARY KEY,
    media_file_id INTEGER REFERENCES media_files(id) ON DELETE CASCADE,
    film_path     TEXT    NOT NULL,
    film_size     INTEGER NOT NULL,
    path          TEXT    NOT NULL,
    opened_at     INTEGER NOT NULL
);
CREATE INDEX idx_subtitle_by_hand_file ON subtitle_by_hand(media_file_id);
CREATE INDEX idx_subtitle_by_hand_loose ON subtitle_by_hand(film_size) WHERE media_file_id IS NULL;
CREATE TABLE subtitle_passed_over (
    profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    hand_id    INTEGER NOT NULL REFERENCES subtitle_by_hand(id) ON DELETE CASCADE,
    instead    TEXT    NOT NULL,
    PRIMARY KEY (profile_id, hand_id)
);
CREATE INDEX idx_subtitle_passed_over_hand ON subtitle_passed_over(hand_id);
"#;

/// "Watched, and nobody knows when": an import can hold a watch with no date,
/// and `updated_at` has to be a time (`history.rs`, "Undated"). Only added:
/// what was there stays dated, since an old import with the day it was made
/// for a date cannot be told from a film watched that day.
const SCHEMA_V49: &str = r#"
ALTER TABLE watch_history ADD COLUMN undated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE watch_outbox  ADD COLUMN undated INTEGER NOT NULL DEFAULT 0;
"#;

/// When something was watched, apart from when its row last changed: a place
/// newer than the watch gave the watch its own date (`history.rs`, "Two dates").
/// Only added. Empty in every row there is, which means what it meant before:
/// `updated_at` is the watch's date as well.
const SCHEMA_V50: &str = r#"
ALTER TABLE watch_history ADD COLUMN watched_at INTEGER;
"#;

/// Which way of working out the segments a row comes from (`analyse::METHOD`).
/// Only added: every row there is stays in use as the first method's answer
/// until its season has been listened to again.
const SCHEMA_V51: &str = r#"
ALTER TABLE analysed_segments ADD COLUMN method INTEGER NOT NULL DEFAULT 1;
"#;

/// The step that makes `titles` again, and so runs without foreign keys.
const TITLES_REBUILT: i64 = 46;

/// How long a statement waits for the write lock before giving up.
///
/// Load-bearing from the moment there is more than one connection. SQLite
/// allows a single writer at a time, so while the scanner is committing a batch
/// any other write — `save_progress` fires every five seconds during playback —
/// fails *immediately* with `database is locked` unless it is willing to wait.
/// Five seconds is far longer than a batch takes and far shorter than a user
/// would tolerate as a hang.
const BUSY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);

/// SQLite's page cache per connection, in the unit its `cache_size` pragma
/// takes when negative (KiB). The default is about 2 MB, which a library of
/// thousands of films and episodes outgrows on every Home screen; but a box
/// with 2 GB or less also runs the film and the web view, so it gets a small
/// one. Decided by the memory the system reports, never by what device it is;
/// where that cannot be read, the small one.
fn cache_kib() -> i64 {
    static KIB: std::sync::OnceLock<i64> = std::sync::OnceLock::new();
    *KIB.get_or_init(|| {
        const TWO_GIB: u64 = 2 * 1024 * 1024 * 1024;
        let bytes = crate::capabilities::current().memory_bytes;
        if bytes == 0 || bytes <= TWO_GIB { -2000 } else { -8000 }
    })
}

pub(crate) fn configure(conn: &Connection) -> rusqlite::Result<()> {
    // WAL is what lets the UI keep reading while the scanner writes. PRAGMA
    // journal_mode returns a row, so it must be queried rather than executed.
    let _: String = conn.query_row("PRAGMA journal_mode=WAL", [], |r| r.get(0))?;
    // `temp_store`: sorting and grouping for a query (Home's rails) use
    // temporary space, by default a file on disk; memory is faster and, on an
    // SD card or a TV box's flash, spares it writes. `journal_size_limit`: the
    // write-ahead log is cut back to 4 MiB after it has been merged, instead
    // of staying as large as the biggest scan ever made it.
    conn.execute_batch(&format!(
        "PRAGMA foreign_keys=ON; PRAGMA synchronous=NORMAL;
         PRAGMA temp_store=MEMORY; PRAGMA cache_size={}; PRAGMA journal_size_limit=4194304;",
        cache_kib()
    ))?;
    conn.busy_timeout(BUSY_TIMEOUT)?;
    Ok(())
}

pub fn open(path: &Path) -> Result<Connection, DbError> {
    let conn = Connection::open(path)?;
    // SQLite quietly opens a file it may not write as read-only, and every later
    // save then fails; a library that keeps nothing is said at start (A5-04).
    if conn.is_readonly("main")? {
        return Err(DbError::Sqlite(rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_READONLY),
            Some(
                "The library file or its folder is read-only, so nothing watched or changed \
                 could be kept."
                    .to_string(),
            ),
        )));
    }
    configure(&conn)?;
    if let Some(dir) = path.parent() {
        backup_before_upgrade(&conn, &dir.join(BACKUP_DIR))?;
    }
    migrate(&conn)?;
    clamp_future_times(&conn, crate::util::now_secs())?;
    // Statistics an older Skrin took before matching keep Home slow until the
    // next scan; check them at every start too (two counts when they are fine).
    // Best effort: the library works without. A7-01, Linux test PC.
    let started = std::time::Instant::now();
    match refresh_statistics_if_stale(&conn) {
        Ok(true) => crate::log!(
            "library: query statistics refreshed at start in {} ms",
            started.elapsed().as_millis()
        ),
        Ok(false) => {}
        Err(e) => crate::log!("library: could not check the query statistics at start: {e}"),
    }
    let reasked = crate::lifecycle::reask_after_new_rules(&conn)?;
    if reasked > 0 {
        crate::log!("matching: new rules; {reasked} refused or untitled file(s) will be read again");
    }
    let mut conn = conn;
    let to_check = crate::worth_a_look::snapshot_after_new_rules(&mut conn)?;
    if to_check > 0 {
        crate::log!("matching: new rules; {to_check} matched file(s) to read again for Worth a look");
    }
    Ok(conn)
}

/// A time written while the clock ran ahead stays "newest" until real time
/// catches up: first in Continue watching, and no TMDB refresh for just as
/// long. Anything more than a day ahead of now is set to now (A5-05). A day's
/// slack leaves a time-zone slip alone; every time here is seconds since 1970.
fn clamp_future_times(conn: &Connection, now: i64) -> rusqlite::Result<usize> {
    let limit = now + 86_400;
    let mut n = 0;
    n += conn.execute("UPDATE playback_state /* every profile: a clock fix */ SET updated_at = ?1 WHERE updated_at > ?2", [now, limit])?;
    n += conn.execute("UPDATE loose_playback /* every profile: a clock fix */ SET updated_at = ?1 WHERE updated_at > ?2", [now, limit])?;
    n += conn.execute("UPDATE titles SET fetched_at = ?1 WHERE fetched_at > ?2", [now, limit])?;
    if n > 0 {
        crate::log!("library: {n} time(s) written while the clock ran ahead set back to now");
    }
    Ok(n)
}

/// Where the safety copies go, beside the database.
pub const BACKUP_DIR: &str = "backups";

/// How many safety copies to keep. Each is a whole library, so this is a
/// balance: enough to step back past a bad upgrade and the one after it,
/// few enough that years of updates do not quietly fill the disk.
const BACKUPS_KEPT: usize = 3;

/// Copy the library aside before an upgrade changes it.
///
/// Only when an upgrade is actually about to run, and only for a library that
/// has something in it — a fresh install at version 0 has nothing to protect.
/// The watch history, resume points and hand-made matches in this file exist
/// nowhere else, and a schema step is the one moment the whole file is
/// rewritten on purpose.
///
/// `VACUUM INTO` rather than copying the file. The database runs in WAL mode,
/// so recent writes live in `library.db-wal`; a plain file copy would miss
/// them and produce a backup that looks complete and is not. `VACUUM INTO`
/// writes a single consistent snapshot, WAL included.
///
/// A failed copy stops the upgrade. Starting on the previous schema is
/// impossible for this build, so the app refuses to start with a sentence that
/// says why — better than an upgrade with no way back.
fn backup_before_upgrade(conn: &Connection, dir: &Path) -> Result<Option<std::path::PathBuf>, DbError> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version == 0 || version >= SCHEMA_VERSION {
        return Ok(None);
    }

    std::fs::create_dir_all(dir)
        .map_err(|e| DbError::Backup(format!("{}: {e}", dir.display())))?;

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let target = dir.join(format!("library-v{version}-{stamp}.db"));

    publish_backup(conn, &target)?;
    prune_backups(dir);
    Ok(Some(target))
}

/// Settings that hold a sign-in or a key: a safety copy of the library does
/// not carry them, so a copy that is passed around or picked up by another
/// backup tool never carries a way into someone's accounts. The one exception is
/// the bare file of a damaged library (backup.rs `set_aside`). Restoring a copy
/// means connecting SIMKL and Trakt again and typing the OMDb key and the
/// OpenSubtitles password once more; the watch history is all there.
pub(crate) const SECRET_SETTINGS: [&str; 9] = [
    "simkl_access_token",
    "simkl_refresh_token",
    "trakt_access_token",
    "trakt_refresh_token",
    "trakt_client_secret",
    "tmdb_api_key",
    "omdb_api_key",
    "opensubtitles_password",
    "opensubtitles_token",
];

/// Only the final rename makes a snapshot visible to recovery and retention.
fn publish_backup(conn: &Connection, target: &Path) -> Result<(), DbError> {
    let publish = || {
        let staged = stage_copy(conn, target)?;
        crate::backup::check_copy(staged.path()).map_err(DbError::Backup)?;
        staged.settle(target)
    };
    publish().map_err(|e| match e {
        DbError::Backup(why) => DbError::Backup(why),
        other => DbError::Backup(format!("{}: {other}", target.display())),
    })
}

/// A copy under a temporary name, which goes with this unless it is settled.
pub(crate) struct StagedCopy(std::path::PathBuf);

impl StagedCopy {
    pub(crate) fn path(&self) -> &Path {
        &self.0
    }

    /// On disk, then under its own name in one step.
    pub(crate) fn settle(self, target: &Path) -> Result<(), DbError> {
        std::fs::OpenOptions::new()
            .write(true)
            .open(&self.0)
            .and_then(|file| file.sync_all())
            .and_then(|()| std::fs::rename(&self.0, target))
            .map_err(|e| DbError::Backup(format!("{}: {e}", target.display())))
    }
}

impl Drop for StagedCopy {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// The whole library in `conn`, its write-ahead log included and its sign-ins
/// and keys left out, beside `target`. Nothing reads it before it is settled. A
/// crash can leave it half made, so a temporary name is never used twice.
pub(crate) fn stage_copy(conn: &Connection, target: &Path) -> Result<StagedCopy, DbError> {
    let nonce: String = conn.query_row("SELECT hex(randomblob(16))", [], |r| r.get(0))?;
    let staged = StagedCopy(target.with_extension(format!("{nonce}.part")));
    conn.execute("VACUUM INTO ?1", [staged.0.to_string_lossy()])?;
    leave_secrets_out(&staged.0)?;
    Ok(staged)
}

/// The mark (`PRAGMA application_id`) of a copy [`leave_secrets_out`] has been
/// through. Copies made before 0.28.0 have none: a setting taken out of those is
/// still to be read in the file's unused space.
const SECRETS_OUT: i64 = 0x536b_7201;

/// Removes [`SECRET_SETTINGS`] from a fresh copy, and overwrites where they were.
fn leave_secrets_out(copy: &Path) -> rusqlite::Result<()> {
    let conn = Connection::open(copy)?;
    // One file, with no log beside it to be left behind.
    let _: String = conn.query_row("PRAGMA journal_mode=DELETE", [], |r| r.get(0))?;
    // Without this SQLite only forgets where a deleted value is.
    let _: i64 = conn.query_row("PRAGMA secure_delete=ON", [], |r| r.get(0))?;
    for key in SECRET_SETTINGS {
        // Settings first appeared in v2, a profile's own in v42.
        if has_table(&conn, "settings")? {
            conn.execute("DELETE FROM settings WHERE key = ?1", [key])?;
        }
        if has_table(&conn, "profile_settings")? {
            conn.execute(
                "DELETE FROM profile_settings /* every profile: no copy keeps a sign-in */ WHERE key = ?1",
                [key],
            )?;
        }
    }
    conn.execute_batch(&format!("PRAGMA application_id={SECRETS_OUT};"))
}

fn has_table(conn: &Connection, name: &str) -> rusqlite::Result<bool> {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)", [name], |r| r.get(0))
}

/// Whether a copy may still hold a sign-in: made before copies were marked, or
/// with one in it all the same.
pub(crate) fn may_hold_secrets(copy: &Path) -> rusqlite::Result<bool> {
    let conn = Connection::open_with_flags(copy, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    if conn.query_row("PRAGMA application_id", [], |r| r.get::<_, i64>(0))? != SECRETS_OUT {
        return Ok(true);
    }
    for table in ["settings", "profile_settings"] {
        if !has_table(&conn, table)? {
            continue;
        }
        let mut held =
            conn.prepare(&format!("SELECT EXISTS(SELECT 1 FROM {table} /* every profile: any sign-in */ WHERE key = ?1)"))?;
        for key in SECRET_SETTINGS {
            if held.query_row([key], |r| r.get::<_, bool>(0))? {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// Write a good copy anew without its sign-ins, in its own place and with its
/// own time (which is what the copies before an upgrade are kept by). Until the
/// new one is whole and checked the old one is there, untouched.
pub(crate) fn clean_copy(copy: &Path) -> Result<(), DbError> {
    let failed = |e: std::io::Error| DbError::Backup(format!("{}: {e}", copy.display()));
    let made = std::fs::metadata(copy).and_then(|m| m.modified()).map_err(failed)?;
    let staged = {
        // Not read-only: what a log beside it holds is part of the copy, and
        // closing this puts it in.
        let conn = Connection::open_with_flags(copy, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        stage_copy(&conn, copy)?
    };
    crate::backup::check_copy(staged.path()).map_err(DbError::Backup)?;
    // A log left beside the new file would be replayed onto it.
    for end in ["-wal", "-shm", "-journal"] {
        let beside = std::path::PathBuf::from(format!("{}{end}", copy.display()));
        if beside.exists() {
            if end != "-shm" && std::fs::metadata(&beside).map_err(failed)?.len() > 0 {
                return Err(DbError::Backup(format!("{} is in use", copy.display())));
            }
            std::fs::remove_file(&beside).map_err(failed)?;
        }
    }
    std::fs::OpenOptions::new()
        .write(true)
        .open(staged.path())
        .and_then(|file| file.set_modified(made))
        .map_err(failed)?;
    staged.settle(copy)
}

/// Keep the newest `keep` good copies of one series (`copies`, newest first;
/// `good` already published by the caller and not in the list). A damaged copy
/// goes once a good copy newer than it exists: until then it may be the only
/// material for a rescue. A copy from a newer Skrin, or one that could not be
/// read just now, is neither counted nor deleted. Best effort: a copy that
/// cannot be deleted costs disk space, not correctness.
fn prune_series(copies: impl IntoIterator<Item = std::path::PathBuf>, keep: usize, mut good: usize) {
    for path in copies {
        let drop = match crate::backup::copy_is_damaged(&path) {
            Some(false) => {
                good += 1;
                good > keep
            }
            Some(true) => good > 0,
            None => false,
        };
        if drop {
            let _ = std::fs::remove_file(&path);
        }
    }
}

/// Keep the newest [`BACKUPS_KEPT`] copies made before an upgrade.
fn prune_backups(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut copies: Vec<(std::time::SystemTime, std::path::PathBuf)> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("library-v") && n.ends_with(".db"))
        })
        .filter_map(|p| Some((std::fs::metadata(&p).ok()?.modified().ok()?, p)))
        .collect();

    copies.sort_by_key(|copy| std::cmp::Reverse(copy.0));
    prune_series(copies.into_iter().map(|(_, path)| path), BACKUPS_KEPT, 0);
}

/// The weekly copies, named `library-auto-v<schema>-<seconds>.db`. A separate
/// series from the pre-upgrade copies, so a run of quiet weeks can never push
/// out the copy that was made before a schema change.
const AUTO_PREFIX: &str = "library-auto-";

/// How many weekly copies to keep: a month of them.
const AUTO_KEPT: usize = 4;

/// A copy is due once the newest is this old.
const AUTO_EVERY_SECS: u64 = 7 * 24 * 60 * 60;

/// The moment a weekly copy was made, from its name. The name rather than the
/// file's modified time, which copying or restoring a file changes.
pub(crate) fn auto_copy_stamp(name: &str) -> Option<u64> {
    name.strip_prefix(AUTO_PREFIX)?
        .strip_suffix(".db")?
        .rsplit('-')
        .next()?
        .parse()
        .ok()
}

fn auto_copies(dir: &Path) -> Vec<(u64, std::path::PathBuf)> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    entries
        .flatten()
        .map(|e| e.path())
        .filter_map(|p| Some((auto_copy_stamp(p.file_name()?.to_str()?)?, p)))
        .collect()
}

/// Copy the library aside once a week, whatever the version.
///
/// The watch history, resume points, hand-made matches and settings exist
/// nowhere else: the rest of the library is rebuilt by scanning again, these
/// cannot be. A file can be damaged by a power cut, a failing disk or a mistake
/// made in Settings, and the only other copy is the one made before an upgrade.
/// The library is a few megabytes, so four whole copies cost little.
///
/// Best effort, unlike the copy before an upgrade: with nothing wrong on disk a
/// missed weekly copy is not a reason to refuse to start. A library with no
/// videos in it has nothing to protect and is not copied.
pub fn periodic_backup(conn: &Connection, dir: &Path) -> Result<Option<std::path::PathBuf>, DbError> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    drop_half_copies(dir);
    periodic_backup_at(conn, dir, now)
}

/// Whether the last weekly copy is a week old or more, by the names in `dir`
/// alone. For the moment Skrin closes ([`crate::startup::copy_at_close`]):
/// reading a copy through to see that it is sound is left to the look that
/// follows a start.
#[cfg_attr(mobile, allow(dead_code))]
pub fn weekly_copy_is_due(dir: &Path) -> bool {
    let now = crate::util::now_millis() / 1000;
    !auto_copies(dir).iter().any(|(stamp, _)| now.saturating_sub(*stamp) < AUTO_EVERY_SECS)
}

/// Copies Skrin was closed in the middle of, of any kind: the first moments of
/// one still hold the sign-ins. One Skrin at a time makes them, those before an
/// upgrade or a restore are done before this runs, so none is still being written.
fn drop_half_copies(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for path in entries.flatten().map(|e| e.path()) {
        let half = path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| {
                n.starts_with("library-")
                    && n.rsplit_once(".part").is_some_and(|(_, end)| matches!(end, "" | "-wal" | "-shm" | "-journal"))
            });
        if half {
            let _ = std::fs::remove_file(&path);
        }
    }
}

fn periodic_backup_at(
    conn: &Connection,
    dir: &Path,
    now: u64,
) -> Result<Option<std::path::PathBuf>, DbError> {
    let has_videos: bool =
        conn.query_row("SELECT EXISTS(SELECT 1 FROM media_files)", [], |r| r.get(0))?;
    if !has_videos {
        return Ok(None);
    }
    let mut copies = auto_copies(dir);
    copies.sort_by_key(|(stamp, _)| std::cmp::Reverse(*stamp));
    if copies.iter().take_while(|(stamp, _)| now.saturating_sub(*stamp) < AUTO_EVERY_SECS)
        .any(|(_, path)| crate::backup::check_copy(path).is_ok())
    {
        return Ok(None);
    }

    std::fs::create_dir_all(dir)
        .map_err(|e| DbError::Backup(format!("{}: {e}", dir.display())))?;
    let target = dir.join(format!("{AUTO_PREFIX}v{SCHEMA_VERSION}-{now}.db"));
    publish_backup(conn, &target)?;

    // The newly published copy takes one slot.
    prune_series(
        copies.into_iter().map(|(_, path)| path).filter(|path| path != &target),
        AUTO_KEPT,
        1,
    );
    Ok(Some(target))
}

/// A second connection to a database `open` has already migrated.
///
/// The scanner gets one of these so that walking a NAS share does not hold the
/// single lock every other command needs. It deliberately does **not** migrate:
/// the schema has one owner, and a second migrator racing the first is a
/// problem worth not having.
pub fn open_secondary(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    configure(&conn)?;
    Ok(conn)
}

/// Refresh the query planner's statistics if they no longer describe the
/// library. Returns whether it did. Call it once matching has ended.
///
/// SQLite picks an index by these statistics (`sqlite_stat1`). Taken at the
/// wrong moment they are worse than none: the scan used to take them right
/// after the file walk, when no file had a title yet, so the title index
/// (`idx_media_title`) was recorded as useless — every file the same "title".
/// Matching then linked the titles, and nothing took them again: `PRAGMA
/// optimize` only looks at a table whose row count has changed a lot, and
/// matching changes no counts. From then on the planner preferred
/// `idx_media_files_missing` (`missing = 0`, every file) for each title's
/// counts, so Home read every file once per title: 12–25 s at 5000 titles.
/// With statistics that know the titles: about 0.1 s.
///
/// Cheap when nothing changed (two counts over an index), so it can run after
/// every scan; that is also what repairs a library whose statistics were taken
/// by an older Skrin. `analysis_limit` keeps the refresh itself short on a
/// big library or a slow device: an estimate is all the planner needs.
///
/// The refreshed statistics reach only this connection. Another one keeps the
/// statistics it loaded until it reads them again — see [`reload_statistics`].
pub fn refresh_statistics_if_stale(conn: &Connection) -> rusqlite::Result<bool> {
    // Files, and how many files share one title (no title counts as one group,
    // the way ANALYZE counts it).
    let (files, linked, groups): (i64, i64, i64) = conn.query_row(
        "SELECT COUNT(*), COUNT(title_id),
                COUNT(DISTINCT title_id) + (COUNT(*) > COUNT(title_id))
           FROM media_files",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    // Statistics taken with no titles would only record that again.
    if linked == 0 {
        return Ok(false);
    }
    let has_table: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE name = 'sqlite_stat1')",
        [],
        |r| r.get(0),
    )?;
    let stored: Option<String> = if has_table {
        conn.query_row(
            "SELECT stat FROM sqlite_stat1 WHERE idx = 'idx_media_title'",
            [],
            |r| r.get(0),
        )
        .map(Some)
        .or_else(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => Ok(None),
            e => Err(e),
        })?
    } else {
        None
    };
    // "rows files-per-title"; anything unreadable is treated as missing.
    let parsed = stored.as_deref().and_then(|s| {
        let mut it = s.split_whitespace().map(|n| n.parse::<i64>().ok());
        Some((it.next()??, it.next()??))
    });
    let actual = (files + groups - 1) / groups.max(1);
    let stale = match parsed {
        None => true,
        Some((rows, per_title)) => {
            per_title > actual * 2 + 1 || rows > files * 2 || files > rows * 2
        }
    };
    if !stale {
        return Ok(false);
    }
    conn.execute_batch("PRAGMA analysis_limit=1000; ANALYZE; PRAGMA analysis_limit=0;")?;
    Ok(true)
}

/// Make this connection read the planner's statistics again, after another
/// connection refreshed them. Each connection loads them once, when it first
/// reads the schema, and an ANALYZE elsewhere does not tell it: without this
/// the window's connection would keep the old ones until Skrin restarts.
pub fn reload_statistics(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch("ANALYZE sqlite_schema")
}

/// Every migration, in order. The index is the version it produces.
pub(crate) const MIGRATIONS: [&str; SCHEMA_VERSION as usize] = [
    SCHEMA_V1, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4, SCHEMA_V5, SCHEMA_V6, SCHEMA_V7, SCHEMA_V8,
    SCHEMA_V9, SCHEMA_V10, SCHEMA_V11, SCHEMA_V12, SCHEMA_V13, SCHEMA_V14,
    SCHEMA_V15, SCHEMA_V16, SCHEMA_V17, SCHEMA_V18, SCHEMA_V19,
    SCHEMA_V20, SCHEMA_V21, SCHEMA_V22, SCHEMA_V23, SCHEMA_V24, SCHEMA_V25,
    SCHEMA_V26, SCHEMA_V27, SCHEMA_V28, SCHEMA_V29, SCHEMA_V30, SCHEMA_V31,
    SCHEMA_V32, SCHEMA_V33, SCHEMA_V34, SCHEMA_V35, SCHEMA_V36, SCHEMA_V37, SCHEMA_V38,
    SCHEMA_V39, SCHEMA_V40, SCHEMA_V41, SCHEMA_V42, SCHEMA_V43,
    SCHEMA_V44, SCHEMA_V45, SCHEMA_V46, SCHEMA_V47, SCHEMA_V48, SCHEMA_V49, SCHEMA_V50,
    SCHEMA_V51,
];

/// Bring the database up to [`SCHEMA_VERSION`].
///
/// **Each step and its version bump are one transaction.** They used to be two
/// statements, and the gap between them was a real hazard: a crash or a power
/// cut in between left the schema changed and the version still saying it was
/// not, so the next launch re-ran the step. V1 and V8 happen to be re-runnable;
/// V2, V6 and V7 are bare `ALTER TABLE ADD COLUMN`, which fails with "duplicate
/// column name" — and since this runs in `setup`, that failure took the whole
/// app down before a window existed. A migration that half-applies must undo
/// itself instead.
///
/// `PRAGMA user_version` lives in the database header and is written inside the
/// transaction like anything else, so a rollback takes it with the schema.
pub(crate) fn migrate(conn: &Connection) -> Result<(), DbError> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;

    // Refuse a database from a newer build rather than limping on. Without this
    // the mismatch surfaces later as "no such column" from whichever query
    // happens to run first, which says nothing about the actual problem.
    if version > SCHEMA_VERSION {
        return Err(DbError::TooNew {
            found: version,
            supported: SCHEMA_VERSION,
        });
    }

    for (index, sql) in MIGRATIONS.iter().enumerate() {
        let target = index as i64 + 1;
        if version >= target {
            continue;
        }
        // `unchecked_transaction` because the connection is behind a shared
        // reference here; nothing else can be using it during setup.
        let step = || -> rusqlite::Result<()> {
            let tx = conn.unchecked_transaction()?;
            tx.execute_batch(sql)?;
            tx.execute_batch(&format!("PRAGMA user_version={target};"))?;
            tx.commit()
        };
        if target == TITLES_REBUILT {
            // Only outside a transaction does this pragma do anything.
            conn.execute_batch("PRAGMA foreign_keys=OFF;")?;
            let done = step();
            conn.execute_batch("PRAGMA foreign_keys=ON;")?;
            done?;
        } else {
            step()?;
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A database migrated only as far as `version`, the way an older build
    /// would have left it.
    fn at_version(version: i64) -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory database");
        configure(&conn).expect("configure");
        for (index, sql) in MIGRATIONS.iter().enumerate().take(version as usize) {
            conn.execute_batch(sql).expect("schema step");
            conn.execute_batch(&format!("PRAGMA user_version={};", index + 1))
                .expect("version bump");
        }
        conn
    }

    /// Version 49 only adds: every watch and every waiting row stays as it was,
    /// dated, from 47 (the last one before this round) as from 48.
    #[test]
    fn v49_leaves_history_and_waiting_rows_as_they_were() {
        for from in [47, 48] {
            let conn = at_version(from);
            conn.execute_batch(
                "INSERT INTO watch_history (kind, provider, provider_id, tmdb_id, position_secs, completed, updated_at)
                      VALUES ('movie', 'tmdb', '1', '1', 0, 1, 1700000000), ('movie', 'tmdb', '2', '2', 600, 0, 1700000001);
                 INSERT INTO watch_outbox (service, key, kind, tmdb_id, watched_at, queued_at)
                      VALUES ('trakt', 'movie||1||', 'movie', '1', 1700000000, 1700000002);",
            )
            .unwrap();
            let rows = |table: &str, cols: &str| -> Vec<String> {
                let mut s = conn.prepare(&format!("SELECT concat_ws('|', {cols}) FROM {table} ORDER BY id")).unwrap();
                s.query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect()
            };
            let history = "id, kind, provider, provider_id, tmdb_id, position_secs, completed, updated_at, profile_id";
            let outbox = "id, service, key, kind, tmdb_id, watched_at, queued_at, profile_id";
            let before = (rows("watch_history", history), rows("watch_outbox", outbox));
            migrate(&conn).unwrap();
            assert_eq!(version_of(&conn), SCHEMA_VERSION);
            assert_eq!((rows("watch_history", history), rows("watch_outbox", outbox)), before, "from {from}");
            assert_eq!(rows("watch_history", "undated"), ["0", "0"]);
            let waiting = crate::tracking::waiting(&conn, crate::tracking::TRAKT, 9).unwrap();
            assert_eq!(waiting[0].watched_at, Some(1_700_000_000));
        }
    }

    /// Version 50 only adds: every watch has the date it had, from 49 and from
    /// before it, and an upgrade stopped halfway is made whole at the next start.
    #[test]
    fn v50_leaves_every_watch_with_the_date_it_had() {
        for from in [47, 49] {
            let conn = at_version(from);
            conn.execute_batch(
                "INSERT INTO watch_history (kind, provider, provider_id, tmdb_id, position_secs, completed, updated_at)
                      VALUES ('movie', 'tmdb', '1', '1', 0, 1, 1700000000), ('movie', 'tmdb', '2', '2', 600, 0, 1700000001);",
            )
            .unwrap();
            let rows = || -> Vec<String> {
                let cols = "id, kind, provider, provider_id, tmdb_id, position_secs, completed, updated_at, profile_id";
                let mut s = conn.prepare(&format!("SELECT concat_ws('|', {cols}) FROM watch_history ORDER BY id")).unwrap();
                s.query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect()
            };
            let before = rows();
            {
                // Stopped before the step was committed.
                let tx = conn.unchecked_transaction().unwrap();
                tx.execute_batch(MIGRATIONS[from as usize]).unwrap();
            }
            assert_eq!((version_of(&conn), rows()), (from, before.clone()));
            migrate(&conn).unwrap();
            assert_eq!((version_of(&conn), rows()), (SCHEMA_VERSION, before));
            let told: Vec<_> = crate::tracking::finished_history(&conn).unwrap().iter().map(|f| f.watched_at).collect();
            assert_eq!(told, [Some(1_700_000_000)]);
        }
    }

    /// Version 51 only adds: every stored intro and credits is the one it was,
    /// from 49 (0.28.0) and from 50, and is known as the first method's. An
    /// upgrade stopped halfway is made whole at the next start.
    #[test]
    fn v51_leaves_every_stored_segment_as_it_was() {
        for from in [49, 50] {
            let conn = at_version(from);
            conn.execute_batch(
                "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'C:/tv', 'tv', 0);
                 INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                         size_bytes, modified_at, first_seen_at, last_seen_at)
                     VALUES (1, 1, 'C:/tv/a.mkv', 'C:/tv', 'a.mkv', 'mkv', 7, 8, 0, 0),
                            (2, 1, 'C:/tv/b.mkv', 'C:/tv', 'b.mkv', 'mkv', 7, 8, 0, 0);
                 INSERT INTO analysed_segments VALUES (1, 1.5, 40.25, 1300.0, 1400.0, 7, 8, 1700000000),
                                                      (2, NULL, NULL, NULL, NULL, 7, 8, 1700000000);",
            )
            .unwrap();
            let rows = || -> Vec<String> {
                let mut s = conn
                    .prepare(
                        "SELECT concat_ws('|', file_id, ifnull(intro_start, '-'), ifnull(intro_end, '-'),
                                ifnull(credits_start, '-'), ifnull(credits_end, '-'), file_size, file_mtime,
                                analysed_at) FROM analysed_segments ORDER BY file_id",
                    )
                    .unwrap();
                s.query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect()
            };
            let before = rows();
            {
                let tx = conn.unchecked_transaction().unwrap();
                tx.execute_batch(MIGRATIONS[from as usize]).unwrap();
            }
            assert_eq!((version_of(&conn), rows()), (from, before.clone()));
            migrate(&conn).unwrap();
            assert_eq!((version_of(&conn), rows()), (SCHEMA_VERSION, before));
            let first: i64 = conn
                .query_row("SELECT COUNT(*) FROM analysed_segments WHERE method = 1", [], |r| r.get(0))
                .unwrap();
            assert_eq!(first, 2);
        }
    }

    /// `titles` is dropped and made again in version 46: every row that points
    /// at it stays, with its id, and foreign keys work again after.
    #[test]
    fn v46_keeps_everything_that_points_at_a_title() {
        let conn = at_version(45);
        conn.execute_batch(
            "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'C:/tv', 'tv', 0);
             INSERT INTO titles (id, kind, provider, provider_id, title, fetched_at, collection_id,
                                 original_language)
                 VALUES (5, 'series', 'tmdb', '77', 'Show', 9, 'c', 'da'),
                        (8, 'movie', 'tmdb', '78', 'Film', 9, NULL, NULL);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                     size_bytes, modified_at, first_seen_at, last_seen_at, match_status, title_id)
                 VALUES (1, 1, 'C:/tv/a.mkv', 'C:/tv', 'a.mkv', 'mkv', 1, 0, 0, 0, 'matched', 5);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                     size_bytes, modified_at, first_seen_at, last_seen_at, match_status, waiting_for)
                 VALUES (2, 1, 'C:/tv/b.mkv', 'C:/tv', 'b.mkv', 'mkv', 1, 0, 0, 0, 'unmatched', 5);
             INSERT INTO episodes (title_id, season, episode, name) VALUES (5, 1, 1, 'One');
             INSERT INTO people (title_id, name, ord) VALUES (5, 'A', 0);
             INSERT INTO studios (title_id, ord, name) VALUES (5, 0, 'S');
             INSERT INTO local_art (title_id, kind, source, size, modified, local_path)
                 VALUES (5, 'poster', 'p.jpg', 1, 1, 'artwork/p.jpg');
             INSERT INTO season_art (title_id, season, poster_url) VALUES (5, 1, 'u');
             INSERT INTO title_prefs (title_id, updated_at) VALUES (5, 1);
             INSERT INTO continue_dismissed (title_id, dismissed_at) VALUES (5, 1);",
        )
        .unwrap();
        migrate(&conn).unwrap();

        let one = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
        for table in [
            "episodes", "people", "studios", "local_art", "season_art", "title_prefs",
            "continue_dismissed",
        ] {
            assert_eq!(one(&format!("SELECT COUNT(*) FROM {table} WHERE title_id = 5")), 1, "{table}");
        }
        assert_eq!(one("SELECT title_id FROM media_files WHERE id = 1"), 5);
        assert_eq!(one("SELECT waiting_for FROM media_files WHERE id = 2"), 5);
        let kept: (String, i64, String, String) = conn
            .query_row(
                "SELECT title, fetched_at, collection_id, original_language FROM titles WHERE id = 5",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!(kept, ("Show".into(), 9, "c".into(), "da".into()));
        assert_eq!(one("SELECT COUNT(*) FROM pragma_foreign_key_check"), 0);
        // On again: a title still takes its episodes with it.
        assert_eq!(one("PRAGMA foreign_keys"), 1);
        conn.execute("UPDATE media_files SET title_id = NULL", []).unwrap();
        conn.execute("DELETE FROM titles WHERE id = 5", []).unwrap();
        assert_eq!(one("SELECT COUNT(*) FROM episodes"), 0);
    }

    /// Version 47: a film and a show that shared a row each get their own, with
    /// their own files and never the other's name; every other title is as it was.
    #[test]
    fn v47_gives_a_film_and_a_show_of_one_number_a_row_each() {
        let conn = at_version(46);
        conn.execute_batch(
            "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'C:/v', 'tv', 0);
             INSERT INTO titles (id, kind, provider, provider_id, tmdb_id, title, overview, fetched_at,
                                 show_status, writers, collection_id)
                 VALUES (1, 'movie',  'tmdb', '77', '77', 'Night Ferry', 'of the show', 9, 'Ended', '', ''),
                        (2, 'series', 'tmdb', '78', '78', 'Copper Lake', 'of the film', 9, 'Ended', 'W', ''),
                        (3, 'movie',  'tmdb', '79', '79', 'Third Film', 'of the film', 9, 'Ended', 'W', ''),
                        (4, 'movie',  'tmdb', '80', '80', 'Plain Film', 'its own', 9, NULL, 'W', '5'),
                        (5, 'series', 'tmdb', '81', '81', 'Plain Show', 'its own', 9, 'Ended', '', ''),
                        (6, 'movie',  'tmdb', '82', '82', 'No Writer', 'of the film', 9, 'Ended', '', '');",
        )
        .unwrap();
        let file = |id: i64, title: i64, name: &str, episode: Option<i64>, reason: &str| {
            conn.execute(
                "INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension, size_bytes,
                         modified_at, first_seen_at, last_seen_at, match_status, title_id, parsed_title,
                         parsed_season, parsed_episode, parsed_kind, match_reason)
                 VALUES (?1, 1, 'C:/v/' || ?1, 'C:/v', ?1, 'mkv', 1, 0, 0, 0, 'matched', ?2, ?3,
                         CASE WHEN ?4 IS NULL THEN NULL ELSE 1 END, ?4,
                         CASE WHEN ?4 IS NULL THEN 'movie' ELSE 'episode' END, ?5)",
                rusqlite::params![id, title, name, episode, reason],
            )
            .unwrap();
        };
        conn.execute("UPDATE titles SET certification = 'R', certifications = 'US=R'", []).unwrap();
        file(1, 1, "Harbour Lights", None, "name: tmdb:77");
        file(2, 1, "Night Ferry", Some(1), "name: tmdb:77");
        file(3, 1, "Night Ferry", Some(2), "manual: picked");
        file(4, 2, "Stone Bridge", Some(1), "name: tmdb:78");
        file(5, 2, "Copper Lake", None, "name: tmdb:78");
        file(6, 2, "Copper Lake", None, "manual: picked");
        file(7, 3, "Third Film", None, "title 100%");
        file(8, 3, "Third Show", Some(1), "title 100%");
        file(9, 4, "Plain Film", None, "title 100%");
        file(10, 5, "Plain Show", Some(1), "title 100%");
        file(11, 6, "No Writer", None, "title 100%");
        file(12, 6, "Sixth Show", Some(1), "title 100%");
        for title in [1, 2, 3, 5] {
            conn.execute("INSERT INTO episodes (title_id, season, episode, name) VALUES (?1, 1, 1, 'One')", [title])
                .unwrap();
            conn.execute("INSERT INTO people (title_id, name, ord) VALUES (?1, 'A', 0)", [title]).unwrap();
        }
        migrate(&conn).unwrap();

        // kind, number, name, text, and the files it has.
        let rows: Vec<String> = conn
            .prepare(
                "SELECT t.kind || ' ' || t.provider_id || ' ' || t.title || ' | ' || COALESCE(t.overview, '-')
                        || ' | ' || (t.fetched_at > 0) || ' | '
                        || COALESCE((SELECT group_concat(m.id) FROM media_files m WHERE m.title_id = t.id), '')
                   FROM titles t ORDER BY t.provider_id, t.kind",
            )
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert_eq!(
            rows,
            [
                "movie 77 Harbour Lights | - | 0 | 1",
                "series 77 Night Ferry | of the show | 0 | 2,3",
                "series 78 Stone Bridge | - | 0 | 4,6",
                "movie 79 Third Film | of the film | 0 | 7",
                "series 79 Third Show | - | 0 | 8",
                "movie 80 Plain Film | its own | 1 | 9",
                "series 81 Plain Show | its own | 1 | 10",
                "movie 82 No Writer | of the film | 0 | 11",
                "series 82 Sixth Show | - | 0 | 12",
            ]
        );
        let unrated: i64 = conn
            .query_row("SELECT COUNT(*) FROM titles WHERE certifications IS NOT 'US=R' OR certification IS NOT 'R'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(unrated, 0, "a child would see it now");
        let list = |sql: &str| -> String { conn.query_row(sql, [], |r| r.get(0)).unwrap() };
        let of = |table: &str| {
            list(&format!(
                "SELECT group_concat(x) FROM (SELECT t.kind || t.provider_id AS x FROM {table} e
                   JOIN titles t ON t.id = e.title_id ORDER BY x)"
            ))
        };
        assert_eq!(of("episodes"), "series77,series78,series79,series81");
        assert_eq!(of("people"), "movie79,series77,series81");
        // The film's own file goes back to the matcher; the one a person linked stays theirs.
        assert_eq!(list("SELECT match_status FROM media_files WHERE id = 5"), "parsed");
        assert_eq!(list("SELECT CAST(COUNT(*) AS TEXT) FROM pragma_foreign_key_check"), "0");
    }

    /// A failure inside version 46, after the old table is gone, puts it all
    /// back: version 45, every row, and foreign keys on.
    #[test]
    fn a_failure_inside_v46_leaves_version_45_whole() {
        let conn = at_version(45);
        conn.execute_batch(
            "INSERT INTO titles (id, kind, provider, provider_id, title, fetched_at)
                 VALUES (5, 'series', 'tmdb', '77', 'Show', 9);
             INSERT INTO episodes (title_id, season, episode, name) VALUES (5, 1, 1, 'One');
             -- The rename checks every view, and this one's table has just been dropped.
             CREATE VIEW in_the_way AS SELECT id FROM titles;",
        )
        .unwrap();
        let shape = |conn: &Connection| -> Vec<String> {
            conn.prepare("SELECT name || COALESCE(sql, '') FROM sqlite_master ORDER BY name")
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<rusqlite::Result<_>>()
                .unwrap()
        };
        let before = shape(&conn);
        let failed = migrate(&conn).unwrap_err().to_string();
        assert!(failed.contains("in_the_way"), "failed after the drop: {failed}");

        assert_eq!(version_of(&conn), 45);
        assert_eq!(shape(&conn), before);
        let one = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(one("SELECT COUNT(*) FROM titles"), 1);
        assert_eq!(one("SELECT COUNT(*) FROM episodes WHERE title_id = 5"), 1);
        assert_eq!(one("PRAGMA foreign_keys"), 1);

        // With the cause gone, the next start gets through.
        conn.execute_batch("DROP VIEW in_the_way").unwrap();
        migrate(&conn).unwrap();
        assert_eq!(version_of(&conn), SCHEMA_VERSION);
        assert_eq!(one("SELECT COUNT(*) FROM episodes WHERE title_id = 5"), 1);
    }

    /// The migration on a copy of a real library: `MIGRATE_LIBRARY`, a copy
    /// this may change. Prints counts and times, never a title or a path.
    #[test]
    #[ignore = "needs a library copy"]
    fn a_library_copy_reaches_the_current_version_whole() {
        let path = std::env::var("MIGRATE_LIBRARY").expect("MIGRATE_LIBRARY");
        let conn = Connection::open(path).unwrap();
        configure(&conn).unwrap();
        let counts = |conn: &Connection| -> std::collections::BTreeMap<String, i64> {
            let names: Vec<String> = conn
                .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<rusqlite::Result<_>>()
                .unwrap();
            names
                .into_iter()
                .map(|n| {
                    let sql = format!("SELECT COUNT(*) FROM \"{n}\"");
                    let rows = conn.query_row(&sql, [], |r| r.get(0)).unwrap();
                    (n, rows)
                })
                .collect()
        };
        let titles = |conn: &Connection| -> Vec<(i64, String, String, String, String)> {
            conn.prepare("SELECT id, kind, provider, provider_id, title FROM titles ORDER BY id")
                .unwrap()
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
                .unwrap()
                .collect::<rusqlite::Result<_>>()
                .unwrap()
        };
        let from = version_of(&conn);
        // Earlier steps add tables and rows of their own: compared from 45 on.
        for (index, sql) in MIGRATIONS.iter().enumerate().take(45).skip(from as usize) {
            conn.execute_batch(sql).unwrap();
            conn.execute_batch(&format!("PRAGMA user_version={};", index + 1)).unwrap();
        }
        let (rows, ids) = (counts(&conn), titles(&conn));
        let started = std::time::Instant::now();
        migrate(&conn).unwrap();
        let took = started.elapsed();
        assert_eq!(version_of(&conn), SCHEMA_VERSION);
        assert_eq!(counts(&conn), rows);
        assert!(titles(&conn) == ids, "a title changed");
        let broken: i64 = conn
            .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| r.get(0))
            .unwrap();
        let whole: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        println!("from {from} in {took:?}; foreign keys broken: {broken}; integrity: {whole}; {rows:?}");
        assert_eq!((broken, whole.as_str()), (0, "ok"));
    }

    /// Watches still waiting for SIMKL when schema 21 arrives are carried into
    /// the shared queue, not lost.
    #[test]
    fn v21_carries_waiting_simkl_rows_into_the_shared_queue() {
        let conn = at_version(20);
        conn.execute(
            "INSERT INTO simkl_outbox (key, kind, imdb_id, tmdb_id, season, episode, watched_at, queued_at)
             VALUES ('episode||105|1|2', 'episode', NULL, '105', 1, 2, 50, 60)",
            [],
        )
        .unwrap();
        migrate(&conn).unwrap();
        let row: (String, String, i64, i64) = conn
            .query_row(
                "SELECT service, tmdb_id, episode, watched_at FROM watch_outbox",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!(row, ("simkl".into(), "105".into(), 2, 50));
        let old: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE name = 'simkl_outbox'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(old, 0);
    }

    /// The upgrade test a schema change needs, on a copy of a real library:
    /// `KINEMA_UPGRADE_COPY=<copy of library.db> cargo test -- --ignored
    /// a_real_library_copy`. Never point it at the library itself.
    #[test]
    #[ignore]
    fn a_real_library_copy_upgrades_with_a_safety_copy_first() {
        let Ok(path) = std::env::var("KINEMA_UPGRADE_COPY") else { return };
        let path = std::path::PathBuf::from(path);
        let before: i64 = Connection::open(&path)
            .unwrap()
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        let conn = open(&path).unwrap();
        assert_eq!(version_of(&conn), SCHEMA_VERSION);
        let backups = path.parent().unwrap().join(BACKUP_DIR);
        let copies: Vec<_> = std::fs::read_dir(&backups).unwrap().flatten().collect();
        assert!(!copies.is_empty(), "a safety copy before the upgrade");
        let copy = Connection::open(copies[0].path()).unwrap();
        assert_eq!(version_of(&copy), before, "the safety copy is the library as it was");
        let files: i64 = conn.query_row("SELECT COUNT(*) FROM media_files", [], |r| r.get(0)).unwrap();
        let kept: i64 = copy.query_row("SELECT COUNT(*) FROM media_files", [], |r| r.get(0)).unwrap();
        assert_eq!(files, kept);
        println!("upgraded {before} -> {SCHEMA_VERSION}, {files} files kept, copy {:?}", copies[0].file_name());
    }

    /// A5-04: a library file that may not be written is refused at start, said
    /// as a start-up problem that does not call the file damaged.
    #[test]
    fn a_read_only_library_is_refused_not_opened_quietly() {
        let dir = std::env::temp_dir().join(format!("kinema-ro-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("library.db");
        drop(open(&path).unwrap());
        let mut perms = std::fs::metadata(&path).unwrap().permissions();
        perms.set_readonly(true);
        std::fs::set_permissions(&path, perms).unwrap();
        let writable = std::fs::OpenOptions::new().append(true).open(&path).is_ok();
        let result = open(&path);
        let mut perms = std::fs::metadata(&path).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        perms.set_readonly(false);
        std::fs::set_permissions(&path, perms).unwrap();
        if !writable {
            let err = result.expect_err("read-only library must not open quietly");
            assert!(!err.may_be_damaged());
            assert!(err.to_string().contains("read-only"));
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn version_of(conn: &Connection) -> i64 {
        conn.query_row("PRAGMA user_version", [], |r| r.get(0))
            .expect("user_version")
    }

    #[test]
    fn the_migration_list_matches_the_declared_version() {
        assert_eq!(MIGRATIONS.len() as i64, SCHEMA_VERSION);
    }

    #[test]
    fn a_fresh_database_lands_on_the_current_version() {
        let conn = at_version(0);
        migrate(&conn).expect("fresh migrate");
        assert_eq!(version_of(&conn), SCHEMA_VERSION);
    }

    /// The upgrade path every existing install will actually take. Each older
    /// version is walked all the way forward, which is the case that had no
    /// coverage at all while the schema grew to nine steps.
    #[test]
    fn every_older_version_reaches_the_current_one() {
        for start in 0..=SCHEMA_VERSION {
            let conn = at_version(start);
            migrate(&conn).unwrap_or_else(|e| panic!("migrating from v{start}: {e}"));
            assert_eq!(
                version_of(&conn),
                SCHEMA_VERSION,
                "starting from v{start}"
            );
        }
    }

    /// Whatever the starting point, the schema ends up the same. A fresh
    /// install and a migrated one being byte-identical is the property the
    /// one-batch-per-version arrangement exists to preserve.
    #[test]
    fn a_migrated_database_matches_a_fresh_one() {
        fn shape(conn: &Connection) -> Vec<String> {
            let mut stmt = conn
                .prepare(
                    "SELECT type || ' ' || name || ' ' || COALESCE(sql, '')
                     FROM sqlite_master
                     WHERE name NOT LIKE 'sqlite_%'
                     ORDER BY type, name",
                )
                .expect("prepare");
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .expect("query")
                .collect::<rusqlite::Result<Vec<_>>>()
                .expect("collect");
            rows
        }

        let fresh = at_version(0);
        migrate(&fresh).expect("fresh");

        for start in 1..SCHEMA_VERSION {
            let stepped = at_version(start);
            migrate(&stepped).expect("stepped");
            assert_eq!(shape(&stepped), shape(&fresh), "migrated from v{start}");
        }
    }

    #[test]
    fn migrating_twice_changes_nothing() {
        let conn = at_version(0);
        migrate(&conn).expect("first");
        migrate(&conn).expect("second");
        assert_eq!(version_of(&conn), SCHEMA_VERSION);
    }

    /// A library written by a newer build is refused with something a user can
    /// act on, rather than failing later on an unknown column.
    #[test]
    fn a_database_from_a_newer_build_is_refused() {
        let conn = at_version(0);
        migrate(&conn).expect("migrate");
        conn.execute_batch(&format!("PRAGMA user_version={};", SCHEMA_VERSION + 1))
            .expect("bump past");

        match migrate(&conn) {
            Err(DbError::TooNew { found, supported }) => {
                assert_eq!(found, SCHEMA_VERSION + 1);
                assert_eq!(supported, SCHEMA_VERSION);
            }
            other => panic!("expected TooNew, got {other:?}"),
        }
    }

    // ---- safety copy before an upgrade ----------------------------------

    /// A library on disk left at `version` by an older build, holding one
    /// resume point, with its connection still open so the rows can sit in the
    /// write-ahead log rather than the main file.
    fn library_on_disk(name: &str, version: i64) -> (std::path::PathBuf, Connection) {
        let dir = std::env::temp_dir().join(format!("pn-db-backup-{name}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("library.db");

        let conn = Connection::open(&path).unwrap();
        configure(&conn).unwrap();
        // Keep everything in the WAL: the case a plain file copy gets wrong.
        conn.execute_batch("PRAGMA wal_autocheckpoint=0;").unwrap();
        for (index, sql) in MIGRATIONS.iter().enumerate().take(version as usize) {
            conn.execute_batch(sql).unwrap();
            conn.execute_batch(&format!("PRAGMA user_version={};", index + 1)).unwrap();
        }
        conn.execute_batch(
            "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'C:\\m', 'tv', 0);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                 size_bytes, modified_at, first_seen_at, last_seen_at)
                 VALUES (1, 1, 'C:\\m\\a.mkv', 'C:\\m', 'a.mkv', 'mkv', 1, 1, 1, 1);
             INSERT INTO playback_state (file_id, position_secs, completed, updated_at)
                 VALUES (1, 812.5, 0, 1);
             INSERT INTO settings (key, value) VALUES ('simkl_access_token', 'x'), ('opensubtitles_password', 'y');",
        )
        .unwrap();
        (dir, conn)
    }

    /// A5-05: times a year ahead come back to now; honest ones stay.
    #[test]
    fn times_from_a_wrong_clock_are_set_back() {
        let (_dir, conn) = library_on_disk("clamp", 38);
        conn.execute("UPDATE playback_state SET updated_at = 5000000", []).unwrap();
        clamp_future_times(&conn, 1_000_000).unwrap();
        let at: i64 = conn.query_row("SELECT updated_at FROM playback_state", [], |r| r.get(0)).unwrap();
        assert_eq!(at, 1_000_000);
        conn.execute("UPDATE playback_state SET updated_at = 999000", []).unwrap();
        assert_eq!(clamp_future_times(&conn, 1_000_000).unwrap(), 0);
    }

    /// 0.15.2 (schema 38) to Identify / Edit metadata (39): every row and resume point
    /// kept, nothing marked as placed, and the numbers left as the names say.
    #[test]
    fn upgrading_from_0_15_2_loses_nothing() {
        let (_dir, conn) = library_on_disk("from-38", 38);
        conn.execute(
            "UPDATE media_files SET parsed_season = 1, parsed_episode = 2, match_status = 'parsed' WHERE id = 1",
            [],
        )
        .unwrap();
        migrate(&conn).unwrap();
        assert_eq!(version_of(&conn), SCHEMA_VERSION);
        let row: (i64, i64, Option<String>, f64) = conn
            .query_row(
                "SELECT m.parsed_season, m.parsed_episode, m.placed_from, p.position_secs
                   FROM media_files m JOIN playback_state p ON p.file_id = m.id WHERE m.id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!(row, (1, 2, None, 812.5));
    }

    fn backups_in(dir: &Path) -> Vec<std::path::PathBuf> {
        std::fs::read_dir(dir.join(BACKUP_DIR))
            .map(|entries| entries.flatten().map(|e| e.path()).collect())
            .unwrap_or_default()
    }

    /// The point of the whole feature: an upgrade leaves a copy of what was
    /// there before it, and that copy really contains the watch history —
    /// including rows that had not yet left the write-ahead log.
    #[test]
    fn an_upgrade_leaves_a_complete_copy_behind() {
        let (dir, writer) = library_on_disk("upgrade", 8);
        let upgraded = open(&dir.join("library.db")).expect("upgrade");
        assert_eq!(version_of(&upgraded), SCHEMA_VERSION);
        drop(writer);

        let copies = backups_in(&dir);
        assert_eq!(copies.len(), 1, "one safety copy");
        let copy = Connection::open(&copies[0]).unwrap();
        assert_eq!(version_of(&copy), 8, "the copy is the library *before* the upgrade");
        let position: f64 = copy
            .query_row("SELECT position_secs FROM playback_state WHERE file_id = 1", [], |r| {
                r.get(0)
            })
            .expect("the resume point survives in the copy");
        assert_eq!(position, 812.5);
    }

    /// An ordinary launch changes nothing and copies nothing.
    #[test]
    fn a_current_library_is_not_copied() {
        let (dir, writer) = library_on_disk("current", SCHEMA_VERSION);
        drop(writer);
        open(&dir.join("library.db")).expect("open");
        assert!(backups_in(&dir).is_empty());
    }

    /// A first run has nothing to protect.
    #[test]
    fn a_fresh_install_is_not_copied() {
        let dir = std::env::temp_dir().join("pn-db-backup-fresh");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        open(&dir.join("library.db")).expect("fresh");
        assert!(backups_in(&dir).is_empty());
    }

    /// Years of updates must not fill the disk with whole-library copies.
    #[test]
    fn only_the_newest_copies_are_kept() {
        let dir = std::env::temp_dir().join("pn-db-backup-prune");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let conn = at_version(1);
        for n in 0..5 {
            let path = dir.join(format!("library-v1-{n}.db"));
            conn.execute("VACUUM INTO ?1", [path.to_string_lossy()]).unwrap();
            // Distinct mtimes, so "newest" is well defined.
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        std::fs::write(dir.join("library-v1-5.db"), []).unwrap();
        std::fs::write(dir.join("unrelated.txt"), b"keep me").unwrap();

        prune_backups(&dir);

        let mut left: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        left.sort();
        assert_eq!(
            left,
            vec!["library-v1-2.db", "library-v1-3.db", "library-v1-4.db", "library-v1-5.db", "unrelated.txt"]
        );
    }

    /// Files parsed before v11 gain their episode range from the guessit output
    /// already stored beside them, so an existing S01E01E02 is fixed without a
    /// re-parse — and a single-episode file is left alone.
    #[test]
    fn the_v11_upgrade_backfills_multi_episode_files() {
        let conn = at_version(10);
        conn.execute_batch(
            r#"INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'C:/tv', 'tv', 0);
               INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                   size_bytes, modified_at, first_seen_at, last_seen_at, parsed_episode, parsed_json)
               VALUES (1, 1, 'a', 'C:/tv', 'a', 'mkv', 1, 0, 0, 0, 1, '{"season":1,"episode":[1,2]}'),
                      (2, 1, 'b', 'C:/tv', 'b', 'mkv', 1, 0, 0, 0, 3, '{"season":1,"episode":3}'),
                      (3, 1, 'c', 'C:/tv', 'c', 'mkv', 1, 0, 0, 0, NULL, 'not json');"#,
        )
        .unwrap();
        migrate(&conn).unwrap();
        let last = |id: i64| -> Option<i64> {
            conn.query_row("SELECT parsed_episode_last FROM media_files WHERE id = ?1", [id], |r| r.get(0))
                .unwrap()
        };
        assert_eq!(last(1), Some(2));
        assert_eq!(last(2), None);
        assert_eq!(last(3), None, "an unparsable parsed_json must not fail the upgrade");
    }

    /// A 0.11.0 library (schema 23) and an R3 one (25) both gain playlists,
    /// empty, and a playlist item outlives the library file it named.
    #[test]
    fn the_v26_upgrade_adds_empty_playlists_from_23_and_25() {
        for from in [23, 25] {
            let conn = at_version(from);
            conn.execute_batch(
                r#"INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'C:/m', 'movies', 0);
                   INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                       size_bytes, modified_at, first_seen_at, last_seen_at)
                   VALUES (1, 1, 'C:/m/a.mkv', 'C:/m', 'a.mkv', 'mkv', 1, 0, 0, 0);"#,
            )
            .unwrap();
            migrate(&conn).unwrap();
            assert_eq!(version_of(&conn), SCHEMA_VERSION);
            let lists: i64 = conn.query_row("SELECT COUNT(*) FROM playlists", [], |r| r.get(0)).unwrap();
            assert_eq!(lists, 0, "from {from}");
            conn.execute_batch(
                "INSERT INTO playlists (id, name, created_at, updated_at) VALUES (1, 'x', 0, 0);
                 INSERT INTO playlist_items (playlist_id, position, file_id, path) VALUES (1, 1, 1, 'C:/m/a.mkv');
                 DELETE FROM library_roots;",
            )
            .unwrap();
            let kept: (i64, Option<i64>) = conn
                .query_row("SELECT COUNT(*), MAX(file_id) FROM playlist_items", [], |r| Ok((r.get(0)?, r.get(1)?)))
                .unwrap();
            assert_eq!(kept, (1, None), "from {from}: kept by path, the file forgotten");
        }
    }

    /// A watched file's old position (where it finished, or was marked) is not
    /// offered as a re-watch to resume; an unfinished one stays.
    #[test]
    fn the_v27_upgrade_clears_watched_positions_only() {
        let conn = at_version(26);
        conn.execute_batch(
            r#"INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'C:/m', 'movies', 0);
               INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                   size_bytes, modified_at, first_seen_at, last_seen_at)
               VALUES (1, 1, 'a', 'C:/m', 'a', 'mkv', 1, 0, 0, 0),
                      (2, 1, 'b', 'C:/m', 'b', 'mkv', 1, 0, 0, 0);
               INSERT INTO playback_state (file_id, position_secs, duration_secs, completed, updated_at)
               VALUES (1, 2900, 7200, 1, 10), (2, 600, 7200, 0, 10);"#,
        )
        .unwrap();
        migrate(&conn).unwrap();
        let positions: Vec<f64> = conn
            .prepare("SELECT position_secs FROM playback_state ORDER BY file_id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(positions, vec![0.0, 600.0]);
    }

    /// Resume points from before Trakt's percentages stay as they were.
    #[test]
    fn the_v25_upgrade_keeps_resume_points_with_no_share() {
        let conn = at_version(24);
        conn.execute_batch(
            r#"INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'C:/m', 'movies', 0);
               INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                   size_bytes, modified_at, first_seen_at, last_seen_at)
               VALUES (1, 1, 'a', 'C:/m', 'a', 'mkv', 1, 0, 0, 0);
               INSERT INTO playback_state (file_id, position_secs, duration_secs, completed, updated_at)
               VALUES (1, 600, 7200, 0, 10);"#,
        )
        .unwrap();
        migrate(&conn).unwrap();
        let row: (f64, Option<f64>) = conn
            .query_row("SELECT position_secs, fraction FROM playback_state WHERE file_id = 1", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(row, (600.0, None));
    }

    /// Existing watch state becomes episode history: one row per episode a
    /// file covers, the most recent copy winning, films included, and nothing
    /// for a file that was never identified.
    #[test]
    fn the_v13_upgrade_fills_the_history_from_existing_watch_state() {
        let conn = at_version(12);
        conn.execute_batch(
            r#"INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'C:/tv', 'tv', 0);
               INSERT INTO titles (id, kind, provider, provider_id, imdb_id, tmdb_id, title, fetched_at)
               VALUES (4, 'series', 'tmdb', '9001', 'tt9000001', '9001', 'Example Show', 0),
                      (1, 'movie',  'tmdb', '1271', 'tt0416449', '', '300', 0);
               INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                   size_bytes, modified_at, first_seen_at, last_seen_at, title_id,
                   parsed_season, parsed_episode, parsed_episode_last)
               VALUES (1, 1, 'a', 'C:/tv', 'a', 'mkv', 1, 0, 0, 0, 4, 1, 1, 2),     -- S01E01E02
                      (2, 1, 'b', 'C:/tv', 'b', 'mkv', 1, 0, 0, 0, 4, 1, 3, NULL),  -- S01E03, old copy
                      (3, 1, 'c', 'C:/tv', 'c', 'mkv', 1, 0, 0, 0, 4, 1, 3, NULL),  -- S01E03, newer copy
                      (4, 1, 'd', 'C:/tv', 'd', 'mkv', 1, 0, 0, 0, 1, NULL, NULL, NULL), -- the film
                      (5, 1, 'e', 'C:/tv', 'e', 'mkv', 1, 0, 0, 0, NULL, 1, 9, NULL); -- unidentified
               INSERT INTO playback_state (file_id, position_secs, duration_secs, completed, updated_at)
               VALUES (1, 2900, 2950, 1, 10), (2, 1700, 1750, 1, 20), (3, 300, 1760, 0, 30),
                      (4, 3000, 7000, 0, 40), (5, 100, 1000, 0, 50);"#,
        )
        .unwrap();
        migrate(&conn).unwrap();

        type Row = (Option<i64>, Option<i64>, f64, i64, String, Option<String>);
        let rows: Vec<Row> = {
            let mut stmt = conn
                .prepare(
                    "SELECT season, episode, position_secs, completed, label, tmdb_id
                       FROM watch_history ORDER BY kind DESC, season, episode",
                )
                .unwrap();
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
                .unwrap()
                .flatten()
                .collect()
        };
        // Watched positions are cleared later, by v27.
        assert_eq!(
            rows,
            vec![
                (Some(1), Some(1), 0.0, 1, "Example Show S01E01".into(), Some("9001".into())),
                (Some(1), Some(2), 0.0, 1, "Example Show S01E02".into(), Some("9001".into())),
                (Some(1), Some(3), 300.0, 0, "Example Show S01E03".into(), Some("9001".into())),
                (None, None, 3000.0, 0, "300".into(), None),
            ]
        );
    }

    /// The reason each step is a transaction: a step that fails part-way must
    /// leave the version where it was, so the next launch retries cleanly
    /// rather than tripping over half its own work.
    #[test]
    fn a_failed_step_rolls_back_and_leaves_the_version_alone() {
        let conn = at_version(0);
        configure(&conn).expect("configure");

        let tx = conn.unchecked_transaction().expect("begin");
        tx.execute_batch("CREATE TABLE half_applied (id INTEGER PRIMARY KEY);")
            .expect("first statement");
        tx.execute_batch("PRAGMA user_version=1;").expect("bump");
        // Whatever goes wrong next, neither the table nor the version survives.
        drop(tx);

        assert_eq!(version_of(&conn), 0);
        let exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE name = 'half_applied'",
                [],
                |r| r.get(0),
            )
            .expect("count");
        assert_eq!(exists, 0);
    }

    // ---- the weekly copy -------------------------------------------------

    const WEEK: u64 = AUTO_EVERY_SECS;

    fn auto_names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = backups_in(dir)
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .filter(|n| n.starts_with(AUTO_PREFIX))
            .collect();
        names.sort();
        names
    }

    /// The copy is made, holds the watch history, and is not made again until
    /// a week has passed.
    #[test]
    fn a_weekly_copy_is_made_once_a_week() {
        let (dir, writer) = library_on_disk("weekly", SCHEMA_VERSION);
        let backups = dir.join(BACKUP_DIR);

        let first = periodic_backup_at(&writer, &backups, 1_000_000).unwrap().expect("first copy");
        let copy = Connection::open(&first).unwrap();
        let position: f64 = copy
            .query_row("SELECT position_secs FROM playback_state WHERE file_id = 1", [], |r| {
                r.get(0)
            })
            .expect("the resume point is in the copy");
        assert_eq!(position, 812.5);
        let secrets_in = |c: &Connection| -> i64 {
            c.query_row(
                "SELECT COUNT(*) FROM settings WHERE key IN ('simkl_access_token', 'opensubtitles_password')",
                [],
                |r| r.get(0),
            )
            .unwrap()
        };
        assert_eq!(secrets_in(&copy), 0, "sign-ins stay out of the copy");
        assert_eq!(secrets_in(&writer), 2, "and stay in the library itself");

        assert!(periodic_backup_at(&writer, &backups, 1_000_000 + WEEK - 1).unwrap().is_none());
        assert!(periodic_backup_at(&writer, &backups, 1_000_000 + WEEK).unwrap().is_some());
        assert_eq!(auto_names(&dir).len(), 2);
    }

    /// A library with nothing in it has nothing to protect.
    /// Skrin closed while a copy of any kind was being made: what is left has the
    /// sign-ins in it, and goes. Nothing else in the folder does.
    #[test]
    fn half_made_copies_of_every_kind_are_removed() {
        let dir = std::env::temp_dir().join(format!("pn-half-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let stay = ["library-auto-v47-1.db", "library-damaged-1.db-wal", "my.part", "library-notes.particular"];
        let go = [
            "library-auto-v47-1.AB.part",
            "library-v46-1.AB.part",
            "library-before-restore-1.AB.part",
            "library-before-restore-1.AB.part-wal",
            "library-damaged-1.part",
        ];
        for name in stay.iter().chain(&go) {
            std::fs::write(dir.join(name), b"x").unwrap();
        }
        drop_half_copies(&dir);
        for name in stay {
            assert!(dir.join(name).exists(), "{name}");
        }
        for name in go {
            assert!(!dir.join(name).exists(), "{name}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_empty_library_gets_no_weekly_copy() {
        let dir = std::env::temp_dir().join("pn-db-backup-weekly-empty");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let conn = open(&dir.join("library.db")).unwrap();
        assert!(periodic_backup_at(&conn, &dir.join(BACKUP_DIR), 1_000_000).unwrap().is_none());
        assert!(backups_in(&dir).is_empty());
    }

    #[test]
    fn invalid_weeklies_neither_delay_retries_nor_count_towards_retention() {
        let (dir, writer) = library_on_disk("weekly-retry", SCHEMA_VERSION);
        let backups = dir.join(BACKUP_DIR);
        for week in 1..=4 {
            periodic_backup_at(&writer, &backups, week * WEEK).unwrap().unwrap();
        }
        std::fs::write(backups.join(format!("library-auto-v42-{}.db", 5 * WEEK - 1)), []).unwrap();
        let copy = periodic_backup_at(&writer, &backups, 5 * WEEK).unwrap().unwrap();
        assert!(copy.is_file());
        assert!(backups.join(format!("library-auto-v{SCHEMA_VERSION}-{}", 2 * WEEK))
            .with_extension("db").exists());
    }

    #[test]
    fn a_failed_validation_publishes_nothing_and_can_retry_immediately() {
        let (dir, writer) = library_on_disk("weekly-invalid", SCHEMA_VERSION);
        let backups = dir.join(BACKUP_DIR);
        writer.execute_batch("PRAGMA user_version=0").unwrap();
        assert!(periodic_backup_at(&writer, &backups, WEEK).is_err());
        assert!(backups_in(&dir).is_empty());
        writer.execute_batch(&format!("PRAGMA user_version={SCHEMA_VERSION}")).unwrap();
        assert!(periodic_backup_at(&writer, &backups, WEEK).unwrap().is_some());
    }

    /// A month of weekly copies is kept, and the copies made before an upgrade
    /// are a separate series that this never touches.
    #[test]
    fn old_weekly_copies_go_and_upgrade_copies_stay() {
        let (dir, writer) = library_on_disk("weekly-prune", SCHEMA_VERSION);
        let backups = dir.join(BACKUP_DIR);
        std::fs::create_dir_all(&backups).unwrap();
        std::fs::write(backups.join("library-v9-5.db"), b"before an upgrade").unwrap();

        for week in 0..7 {
            periodic_backup_at(&writer, &backups, 1_000_000 + week * WEEK).unwrap();
        }

        let kept = auto_names(&dir);
        assert_eq!(kept.len(), AUTO_KEPT);
        assert!(kept[0].ends_with(&format!("-{}.db", 1_000_000 + 3 * WEEK)), "{kept:?}");
        assert!(backups.join("library-v9-5.db").exists());
    }

    /// R26-04: a damaged copy older than a good one is removed; one newer than
    /// every good copy, and one from a newer Skrin, are left alone.
    #[test]
    fn damaged_weekly_copies_go_once_a_good_copy_is_newer() {
        let (dir, writer) = library_on_disk("weekly-damaged", SCHEMA_VERSION);
        let backups = dir.join(BACKUP_DIR);
        for week in 1..=3 {
            periodic_backup_at(&writer, &backups, week * WEEK).unwrap().unwrap();
        }
        let zero = backups.join("library-auto-v43-1.db");
        std::fs::write(&zero, []).unwrap();
        let truncated = backups.join(format!("library-auto-v{SCHEMA_VERSION}-2.db"));
        let whole = std::fs::read(backups.join(format!("library-auto-v{SCHEMA_VERSION}-{WEEK}.db"))).unwrap();
        std::fs::write(&truncated, &whole[..whole.len() / 2]).unwrap();
        let newer_skrin = backups.join("library-auto-v999-3.db");
        std::fs::copy(backups.join(format!("library-auto-v{SCHEMA_VERSION}-{WEEK}.db")), &newer_skrin).unwrap();
        Connection::open(&newer_skrin).unwrap().execute_batch("PRAGMA user_version=999").unwrap();

        periodic_backup_at(&writer, &backups, 4 * WEEK).unwrap().unwrap();
        assert!(!zero.exists(), "a zero-byte copy is removed");
        assert!(!truncated.exists(), "a truncated copy is removed");
        assert!(newer_skrin.exists(), "a newer Skrin's copy is not this one's to delete");
        let good = auto_copies(&backups).into_iter()
            .filter(|(_, p)| crate::backup::check_copy(p).is_ok()).count();
        assert_eq!(good, AUTO_KEPT);

        // Damaged, and newer than every good copy: kept until a good one follows.
        let (dir2, writer2) = library_on_disk("weekly-only-damaged", SCHEMA_VERSION);
        let backups2 = dir2.join(BACKUP_DIR);
        std::fs::create_dir_all(&backups2).unwrap();
        let only = backups2.join(format!("library-v{SCHEMA_VERSION}-1.db"));
        std::fs::write(&only, b"not a database at all, but all there is").unwrap();
        prune_backups(&backups2);
        assert!(only.exists(), "the only copy is never deleted for being damaged");
        let fresh = backups2.join(format!("library-v{}-2.db", SCHEMA_VERSION - 1));
        publish_backup(&writer2, &fresh).unwrap();
        // Same second on a fast disk: make the order certain.
        let older = std::time::SystemTime::now() - std::time::Duration::from_secs(60);
        std::fs::File::options().write(true).open(&only).unwrap().set_modified(older).unwrap();
        prune_backups(&backups2);
        assert!(!only.exists() && fresh.exists());
    }

    #[test]
    fn a_weekly_copys_time_is_read_from_its_name() {
        assert_eq!(auto_copy_stamp("library-auto-v18-1790682921.db"), Some(1790682921));
        assert_eq!(auto_copy_stamp("library-v13-1790682921.db"), None);
        assert_eq!(auto_copy_stamp("library-auto-v18-soon.db"), None);
    }

    /// A library as a first scan leaves it: `files` films, none with a title.
    fn scanned_library(name: &str, files: i64) -> (std::path::PathBuf, Connection) {
        let dir = std::env::temp_dir().join(format!("pn-db-stats-{name}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("library.db");
        let conn = open(&path).unwrap();
        conn.execute_batch(
            "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, '/lib', 'movies', 0);",
        )
        .unwrap();
        let tx = conn.unchecked_transaction().unwrap();
        for i in 0..files {
            tx.execute(
                "INSERT INTO media_files (root_id, path, parent_dir, file_name, extension,
                     size_bytes, modified_at, first_seen_at, last_seen_at, match_status)
                 VALUES (1, ?1, '/lib', ?1, 'mkv', 1, 0, 0, 0, 'parsed')",
                [format!("/lib/Film {i}.mkv")],
            )
            .unwrap();
        }
        tx.commit().unwrap();
        (path, conn)
    }

    /// What matching does: a title for every file.
    fn match_all(conn: &Connection) {
        let tx = conn.unchecked_transaction().unwrap();
        let ids: Vec<i64> = tx
            .prepare("SELECT id FROM media_files")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        for id in ids {
            tx.execute(
                "INSERT INTO titles (kind, provider, provider_id, title, fetched_at)
                 VALUES ('movie', 'tmdb', ?1, ?1, 0)",
                [id.to_string()],
            )
            .unwrap();
            tx.execute(
                "UPDATE media_files SET title_id = last_insert_rowid(), match_status = 'matched'
                  WHERE id = ?1",
                [id],
            )
            .unwrap();
        }
        tx.commit().unwrap();
    }

    /// The indexes Home's list (`list_titles`) reads files by.
    fn home_plan(conn: &Connection) -> String {
        let mut stmt = conn
            .prepare(&format!("EXPLAIN QUERY PLAN {}", crate::metadata::TITLE_SELECT))
            .unwrap();
        let rows = stmt
            .query_map(rusqlite::named_params! { ":art": "", ":profile": 1 }, |r| r.get::<_, String>(3))
            .unwrap();
        rows.map(Result::unwrap).collect::<Vec<_>>().join("\n")
    }

    /// Whether Home's list reads every file once per title: a full pass over
    /// `media_files` (the bundled SQLite) or its `missing` index, which matches
    /// every file (a SQLite without STAT4 chooses that).
    fn reads_every_file(conn: &Connection) -> bool {
        home_plan(conn)
            .lines()
            .any(|l| l.trim() == "SCAN m" || l.contains("idx_media_files_missing"))
    }

    /// The trap behind a 12 s Home: statistics taken before any file had a
    /// title (what the scan used to do) make the planner read every file once
    /// per title. Refreshing once matching has ended puts the title index back.
    #[test]
    fn statistics_taken_before_matching_are_refreshed_after_it() {
        let (_, conn) = scanned_library("before-matching", 2000);
        conn.execute_batch("PRAGMA optimize").unwrap();
        match_all(&conn);
        // `PRAGMA optimize` again (a later scan) does not notice: no row
        // count changed. This is the state real libraries were left in.
        conn.execute_batch("PRAGMA optimize").unwrap();
        assert!(reads_every_file(&conn), "the trap should reproduce: {}", home_plan(&conn));

        assert!(refresh_statistics_if_stale(&conn).unwrap());
        assert!(!reads_every_file(&conn), "{}", home_plan(&conn));
        assert!(home_plan(&conn).contains("idx_media_title"));
        // Current now: the next scan's check does nothing.
        assert!(!refresh_statistics_if_stale(&conn).unwrap());
    }

    /// A library left with the old statistics by an older Skrin is repaired
    /// when it is opened, not only after the next scan (Linux test PC: Home
    /// took 11–15 s at 5000 titles until a scan ran).
    #[test]
    fn stale_statistics_are_refreshed_when_the_library_opens() {
        let (path, conn) = scanned_library("on-open", 2000);
        conn.execute_batch("PRAGMA optimize").unwrap();
        match_all(&conn);
        assert!(reads_every_file(&conn), "the trap should reproduce: {}", home_plan(&conn));
        drop(conn);
        let conn = open(&path).unwrap();
        assert!(!reads_every_file(&conn), "{}", home_plan(&conn));
        assert!(!refresh_statistics_if_stale(&conn).unwrap());
    }

    /// A fresh library has no statistics; the first matching that links any
    /// title takes them, and they record the titles.
    #[test]
    fn a_first_scan_ends_with_statistics_that_know_the_titles() {
        let (_, conn) = scanned_library("first-scan", 500);
        // Nothing linked yet (no network on the first run, say): nothing taken.
        assert!(!refresh_statistics_if_stale(&conn).unwrap());
        match_all(&conn);
        assert!(refresh_statistics_if_stale(&conn).unwrap());
        let stat: String = conn
            .query_row("SELECT stat FROM sqlite_stat1 WHERE idx = 'idx_media_title'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(stat.split_whitespace().nth(1), Some("1"), "{stat}");
        assert!(!reads_every_file(&conn), "{}", home_plan(&conn));
    }

    /// Timings for the review finding A7-01, in the bundled SQLite:
    /// `cargo test --lib home_list_timing -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn home_list_timing_before_and_after_the_refresh() {
        let files: i64 = std::env::var("KINEMA_A7_FILES").ok().and_then(|s| s.parse().ok()).unwrap_or(5000);
        let (_, conn) = scanned_library("timing", files);
        conn.execute_batch("PRAGMA optimize").unwrap();
        match_all(&conn);
        let time = |label: &str| {
            let start = std::time::Instant::now();
            let mut stmt = conn.prepare(crate::metadata::TITLE_SELECT).unwrap();
            let rows = stmt
                .query_map(rusqlite::named_params! { ":art": "", ":profile": 1 }, crate::metadata::map_title)
                .unwrap()
                .count();
            eprintln!("A7-01 {label}: {rows} titles, {} ms", start.elapsed().as_millis());
        };
        time("statistics from before matching");
        let start = std::time::Instant::now();
        assert!(refresh_statistics_if_stale(&conn).unwrap());
        eprintln!("A7-01 refresh: {} ms", start.elapsed().as_millis());
        time("after the refresh");
        let start = std::time::Instant::now();
        assert!(!refresh_statistics_if_stale(&conn).unwrap());
        eprintln!("A7-01 check with nothing to do: {} ms", start.elapsed().as_millis());
    }

    /// The scan refreshes on its own connection; the window's connection must
    /// be told, or it keeps the old statistics until Skrin restarts.
    #[test]
    fn the_other_connection_uses_refreshed_statistics_once_reloaded() {
        let (path, window) = scanned_library("two-connections", 2000);
        window.execute_batch("PRAGMA optimize").unwrap();
        match_all(&window);
        let scanner = open_secondary(&path).unwrap();
        assert!(reads_every_file(&window));

        assert!(refresh_statistics_if_stale(&scanner).unwrap());
        assert!(
            reads_every_file(&window),
            "an ANALYZE elsewhere is expected to reach this connection only on a reload"
        );
        reload_statistics(&window).unwrap();
        assert!(!reads_every_file(&window), "{}", home_plan(&window));
    }
}
