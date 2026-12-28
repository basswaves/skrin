//! Which subtitle files belong to a film, for both players. Skrin looks and
//! the players do not: mpv runs with `sub-auto=no` (mpvOptions.ts) and Media3
//! never looks. mpv's own search takes every file whose name holds the
//! film's, so "Show 1" got "Show 10.en.srt", and it never looks in a `Subs`
//! folder.
//!
//! A wrong match is worse than none, so a file is taken by one of four rules
//! and by nothing else:
//!
//!  * **a.** Its name begins with the film's, and what follows does not make
//!    it another film's (`subtitle_names::after_film`); nor does another video
//!    in the folder fit it better.
//!  * **b.** It is in `Subs/<the film's name>/`.
//!  * **c.** It says the same season and episode as the film's, itself or by
//!    its folder, and every video in the film's folder is of one show.
//!  * **d.** The folder is the film's own (one video, and not a library's top
//!    folder) and the name is only a language: `2_English`, `eng`.
//!
//! Looked in are the film's folder and the folders for subtitles in it
//! (`SUBTITLE_FOLDERS`). A sample, a trailer or an extra gets rule a only.

use crate::subtitle_names::{after_film, episode_in, key, only_a_language, said, said_alone, Episode, Said};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// What a folder holds, as `files::read_dir` says it.
type Entries = Vec<(PathBuf, bool)>;

/// What mpv 0.42's own search takes (`sub-auto-exts`): it plays them all. An
/// older mpv says no to one it does not know, and the film plays on.
#[cfg(not(target_os = "android"))]
const KINDS: &[&str] = &[
    "ass", "idx", "lrc", "mks", "pgs", "rt", "sbv", "scc", "smi", "srt", "srv3", "ssa", "sub", "sup", "utf",
    "utf-8", "utf8", "vtt", "ytt",
];
/// The kinds Media3 can read from a file of their own. Image subtitles
/// (`.sup`, `.sub` with `.idx`) are only read inside a film.
#[cfg(target_os = "android")]
const KINDS: &[&str] = TEXT_KINDS;

/// The kinds whose lines can be counted (`cues_of`).
const TEXT_KINDS: &[&str] = &["srt", "ass", "ssa", "vtt"];

/// The folders beside a film that hold its subtitles, in any capitals.
const SUBTITLE_FOLDERS: &[&str] = &["subs", "sub", "subtitles", "subtitle", "vobsub", "vobsubs"];

/// How long the folders for subtitles, and the files in them, are waited for
/// together, once the film's own folder has answered: a film never waits long
/// for its subtitles.
const REST_WAIT: Duration = Duration::from_secs(3);

/// Rule by rule, the surest first: among several files in one language the
/// first is chosen.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Rule {
    Named,
    Folder,
    Episode,
    OwnFolder,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct SubtitleFile {
    pub path: String,
    /// The language its name gives, as written there ("no", "eng"); the page
    /// reads either. None when the name does not say.
    pub language: Option<String>,
    pub forced: bool,
    /// For the deaf and hard of hearing.
    pub hearing_impaired: bool,
    /// How many lines it has, where another file here says it is the same:
    /// all there is to tell the two apart by.
    pub lines: Option<usize>,
    /// Fetched from OpenSubtitles for this file before (opensubtitles.rs),
    /// kept in app data: loaded with the rest, so a rewatch — or a season
    /// fetched in one press — plays it without asking again.
    pub fetched: bool,
    /// What an `.idx` or `.mks` says of each subtitle in it, in their order:
    /// mpv 0.42 forgets it for a file it is handed (docs/GOTCHAS.md).
    pub inside: Vec<Inside>,
    #[serde(skip)]
    rule: Rule,
}

/// One of the subtitles in a file that holds several.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Inside {
    pub language: Option<String>,
    pub forced: bool,
}

/// The library's own top folders, as `find` compares them.
pub(crate) fn top_folders(conn: &rusqlite::Connection) -> Vec<String> {
    let Ok(mut statement) = conn.prepare("SELECT path FROM library_roots") else { return Vec::new() };
    statement
        .query_map([], |r| r.get::<_, String>(0))
        .map(|rows| rows.flatten().map(|p| crate::library::comparable_here(&p)).collect())
        .unwrap_or_default()
}

/// The subtitle files that belong to the film at `path`, the surest first. A
/// folder that cannot be read, or does not answer, adds none: the film plays
/// without them.
#[tauri::command]
pub async fn subtitle_files(app: tauri::AppHandle, path: String) -> Result<Vec<SubtitleFile>, String> {
    let (fetched, tops) = {
        use tauri::Manager;
        let db = app.state::<crate::library::Db>();
        let conn = db.0.lock().map_err(crate::util::to_string_err)?;
        let fetched: Vec<SubtitleFile> = crate::opensubtitles::fetched_for_path(&conn, &path)
            .into_iter()
            .map(|(language, path)| SubtitleFile {
                path,
                language: Some(language),
                forced: false,
                hearing_impaired: false,
                lines: None,
                fetched: true,
                inside: Vec::new(),
                rule: Rule::Named,
            })
            .collect();
        (fetched, top_folders(&conn))
    };
    let mut found = crate::jobs::off_main(move || {
        let mut read = patient_reader(false);
        let found = with_inside(find(Path::new(&path), &tops, &mut read));
        Ok(told_apart(found, |files| {
            let files: Vec<PathBuf> = files.iter().map(PathBuf::from).collect();
            let first = files[0].clone();
            patient(&first, REST_WAIT, move || count_lines(&files)).unwrap_or_default()
        }))
    })
    .await?;
    found.extend(fetched);
    Ok(found)
}

/// Reads folders for `find`, each once. The first may be what wakes the drive;
/// for one film, about to play, the rest share `REST_WAIT`. For a season
/// (`many`) nobody waits to watch and there are many folders, so each may take
/// its time, until one has not answered.
pub(crate) fn patient_reader(many: bool) -> impl FnMut(&Path) -> Entries {
    let mut seen: std::collections::HashMap<PathBuf, Entries> = Default::default();
    let mut left: Option<Duration> = None;
    move |dir| {
        if let Some(entries) = seen.get(dir) {
            return entries.clone();
        }
        let wait = left.unwrap_or(crate::files::LOOK_WAIT);
        let started = Instant::now();
        let path = dir.to_path_buf();
        let entries = patient(dir, wait, move || crate::files::read_dir(&path).unwrap_or_default());
        if !many || entries.is_none() {
            left = Some(left.map_or(REST_WAIT, |l| l.saturating_sub(started.elapsed())));
        }
        if entries.is_none() {
            crate::log!("subtitles: a folder did not answer within {} s, left out", wait.as_secs());
        }
        let entries = entries.unwrap_or_default();
        seen.insert(dir.to_path_buf(), entries.clone());
        entries
    }
}

/// `files::within`, but where an earlier look at the same place is still
/// going, wait for that one to end within the same time: a film stopped and
/// played again at once must not lose its subtitles.
pub(crate) fn patient<T: Send + 'static>(
    path: &Path,
    wait: Duration,
    look: impl Fn() -> T + Send + Clone + 'static,
) -> Option<T> {
    // A key of its own, so no other look at the folder is in the way.
    let mut name = path.as_os_str().to_owned();
    name.push("|subtitles");
    let until = Instant::now() + wait;
    loop {
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return None;
        }
        if let Some(answer) = crate::files::within(Path::new(&name), left, look.clone()) {
            return Some(answer);
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn name_of(path: &Path) -> Option<&str> {
    path.file_name()?.to_str()
}

fn stem_of(path: &Path) -> Option<&str> {
    path.file_stem()?.to_str()
}

/// The film, and what its folder says about it.
struct Film<'a> {
    /// Its name as subtitle files repeat it.
    name: &'a str,
    /// The other videos in its folder, named the same way.
    others: Vec<String>,
    /// Rule b may be used: no sample, trailer or extra.
    whole: bool,
    /// Its episode, when every video in the folder is of its show (rule c).
    episode: Option<Episode>,
    /// The folder is its own (rule d).
    own_folder: bool,
}

/// The subtitle files of `film`, by the rules at the top of this file. `tops`
/// is `top_folders`; `read` lists a folder, and an unreadable one is empty.
pub(crate) fn find(film: &Path, tops: &[String], read: &mut dyn FnMut(&Path) -> Entries) -> Vec<SubtitleFile> {
    let Some(dir) = film.parent() else { return Vec::new() };
    let is_top = |dir: &Path| tops.contains(&crate::library::comparable_here(&dir.to_string_lossy()));
    let entries = read(dir);
    let mut found = Vec::new();

    // A Blu-ray folder is itself the film: subtitles stand beside it or in it.
    if !crate::scanner::has_video_extension(film) {
        let Some(name) = name_of(film) else { return Vec::new() };
        let others = entries
            .iter()
            .filter(|(p, is_dir)| p != film && (*is_dir || crate::scanner::has_video_extension(p)))
            .filter_map(|(p, is_dir)| if *is_dir { name_of(p) } else { stem_of(p) })
            .map(String::from)
            .collect();
        let beside = Film { name, others, whole: true, episode: None, own_folder: false };
        look_in(&beside, &entries, read, &mut found);
        let inside = read(film);
        let loose = inside.iter().any(|(p, is_dir)| !is_dir && crate::scanner::is_video(p));
        let within = Film { name, others: Vec::new(), whole: true, episode: None, own_folder: !loose && !is_top(film) };
        look_in(&within, &inside, read, &mut found);
        return finished(found);
    }

    let Some(name) = stem_of(film) else { return Vec::new() };
    let whole = crate::scanner::is_video(film) && !name_of(dir).is_some_and(crate::scanner::is_extras_name);
    let videos: Vec<&PathBuf> = entries.iter().filter(|(_, is_dir)| !is_dir).map(|(p, _)| p).collect();
    let others = videos
        .iter()
        .filter(|p| p.as_path() != film && crate::scanner::has_video_extension(p))
        .filter_map(|p| stem_of(p).map(String::from))
        .collect();
    let features: Vec<&str> =
        videos.iter().filter(|p| crate::scanner::is_video(p)).filter_map(|p| stem_of(p)).collect();
    let episode = episode_in(name)
        .filter(|own| whole && features.iter().all(|f| episode_in(f).is_some_and(|e| e.show == own.show)));
    let own_folder = whole && features.len() == 1 && !is_top(dir);
    look_in(&Film { name, others, whole, episode, own_folder }, &entries, read, &mut found);
    finished(found)
}

/// The subtitle files among `entries`, and in the folders for subtitles there.
fn look_in(film: &Film, entries: &Entries, read: &mut dyn FnMut(&Path) -> Entries, found: &mut Vec<SubtitleFile>) {
    let take = |entries: &Entries, found: &mut Vec<SubtitleFile>, rule: &dyn Fn(&str) -> Option<(Rule, Said)>| {
        for (path, _) in entries.iter().filter(|(p, is_dir)| !is_dir && is_subtitle(p)) {
            let Some((rule, said)) = stem_of(path).and_then(rule) else { continue };
            found.push(SubtitleFile {
                path: path.to_string_lossy().into_owned(),
                language: said.language,
                forced: said.forced,
                hearing_impaired: said.hearing_impaired,
                lines: None,
                fetched: false,
                inside: Vec::new(),
                rule,
            });
        }
    };
    take(entries, found, &|name| film.takes(name));
    let folders = entries.iter().filter(|(p, is_dir)| {
        *is_dir && name_of(p).is_some_and(|n| SUBTITLE_FOLDERS.contains(&n.to_lowercase().as_str()))
    });
    for (folder, _) in folders {
        let inside = read(folder);
        take(&inside, found, &|name| film.takes(name));
        if !film.whole {
            continue;
        }
        for (dir, _) in inside.iter().filter(|(_, is_dir)| *is_dir) {
            let Some(dir_name) = name_of(dir) else { continue };
            if key(dir_name) == key(film.name) && !key(film.name).is_empty() {
                take(&read(dir), found, &|name| Some((Rule::Folder, film.read(name))));
            } else if film.is_episode(dir_name) {
                // A file in it that says another episode is that one's.
                take(&read(dir), found, &|name| {
                    (episode_in(name).is_none() || film.is_episode(name)).then(|| (Rule::Episode, film.read(name)))
                });
            }
        }
    }
}

impl Film<'_> {
    /// Which rule makes a file with this name the film's, and what it says.
    fn takes(&self, name: &str) -> Option<(Rule, Said)> {
        // Named after another video here, with more of that one's name.
        let own = key(self.name).len();
        let anothers = self.others.iter().any(|o| {
            let theirs = key(o).len();
            let mine = after_film(self.name, name).is_some();
            after_film(o, name).is_some() && if mine { theirs > own } else { true }
        });
        if anothers {
            return None;
        }
        if let Some(rest) = after_film(self.name, name) {
            return Some((Rule::Named, said(rest)));
        }
        if self.is_episode(name) {
            return Some((Rule::Episode, self.read(name)));
        }
        // With nothing but a number it is taken nowhere: `9` may be a film.
        only_a_language(name)
            .filter(|s| self.own_folder && (s.language.is_some() || s.forced || s.hearing_impaired))
            .map(|s| (Rule::OwnFolder, s))
    }

    fn is_episode(&self, name: &str) -> bool {
        self.episode.as_ref().is_some_and(|own| episode_in(name).is_some_and(|e| e.same(own)))
    }

    /// What a name says that need not begin with the film's.
    fn read(&self, name: &str) -> Said {
        match (after_film(self.name, name), episode_in(name)) {
            (Some(rest), _) => said(rest),
            (None, Some(episode)) => said(&name[episode.end..]),
            (None, None) => only_a_language(name).unwrap_or_else(|| said_alone(name)),
        }
    }
}

/// `found`, with what the files that hold several subtitles say of each.
pub(crate) fn with_inside(mut found: Vec<SubtitleFile>) -> Vec<SubtitleFile> {
    for file in &mut found {
        let path = PathBuf::from(&file.path);
        let Some(read) = reader_of_inside(&path) else { continue };
        let place = path.clone();
        file.inside = patient(&place, REST_WAIT, move || read(&path)).unwrap_or_default();
    }
    found
}

/// The same for one file, by somebody who is waiting for that file already: a
/// second [`patient`] for it would wait for the first, which waits for this.
pub(crate) fn read_with_inside(mut file: SubtitleFile) -> SubtitleFile {
    let path = PathBuf::from(&file.path);
    if let Some(read) = reader_of_inside(&path) {
        file.inside = read(&path);
    }
    file
}

fn reader_of_inside(path: &Path) -> Option<fn(&Path) -> Vec<Inside>> {
    match kind_of(path).as_deref() {
        Some("idx") => Some(inside_idx),
        Some("mks") => Some(inside_mks),
        _ => None,
    }
}

/// A `.idx` is text with a line for each of its subtitles: `id: en, index: 0`.
fn inside_idx(path: &Path) -> Vec<Inside> {
    let text = crate::files::read(path).unwrap_or_default();
    idx_languages(&String::from_utf8_lossy(&text))
}

fn idx_languages(text: &str) -> Vec<Inside> {
    text.lines()
        .filter_map(|line| line.trim().strip_prefix("id:"))
        .map(|rest| {
            let code = rest.split(',').next().unwrap_or_default().trim().to_lowercase();
            let known = (2..=3).contains(&code.len()) && code.bytes().all(|b| b.is_ascii_lowercase());
            Inside { language: known.then_some(code), forced: false }
        })
        .collect()
}

#[cfg(not(target_os = "android"))]
fn inside_mks(path: &Path) -> Vec<Inside> {
    crate::probe::probe(&crate::ffmpeg::resolve(None), path)
        .map(|d| d.subtitles.into_iter().map(|s| Inside { language: s.language, forced: s.forced }).collect())
        .unwrap_or_default()
}

/// Never asked: Media3 is handed text files only.
#[cfg(target_os = "android")]
fn inside_mks(_: &Path) -> Vec<Inside> {
    Vec::new()
}

impl SubtitleFile {
    /// The languages it has full subtitles in.
    pub(crate) fn languages(&self) -> Vec<String> {
        if self.inside.len() > 1 || self.language.is_none() {
            return self.inside.iter().filter(|i| !i.forced).filter_map(|i| i.language.clone()).collect();
        }
        self.language.iter().filter(|_| !self.forced).cloned().collect()
    }
}

fn kind_of(path: &Path) -> Option<String> {
    Some(path.extension()?.to_str()?.to_lowercase())
}

pub(crate) fn is_subtitle(path: &Path) -> bool {
    // `._Film.srt` is what macOS leaves beside `Film.srt` on a share: no subtitle.
    if name_of(path).is_none_or(|n| n.starts_with("._")) {
        return false;
    }
    kind_of(path).is_some_and(|k| KINDS.contains(&k.as_str()))
}

/// The file at `path`, opened by hand for `film`: whatever it is called, with
/// what its name says beyond the film's. In a name that has nothing to do
/// with the film's, a word they share is the title and no language.
pub(crate) fn as_opened(path: &str, film: &str) -> SubtitleFile {
    let film = Path::new(film);
    let name = if crate::scanner::has_video_extension(film) { stem_of(film) } else { name_of(film) };
    let film = Film { name: name.unwrap_or_default(), others: Vec::new(), whole: true, episode: None, own_folder: false };
    let stem = stem_of(Path::new(path)).unwrap_or_default();
    let said = if after_film(film.name, stem).is_some() || episode_in(stem).is_some() {
        film.read(stem)
    } else {
        let of = |s: &str| -> Vec<String> {
            s.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_lowercase).collect()
        };
        let (title, words) = (of(film.name), of(stem));
        let own: Vec<&str> = words
            .iter()
            .enumerate()
            .filter(|(i, w)| i + 1 == words.len() || !title.contains(w))
            .map(|(_, w)| w.as_str())
            .collect();
        if own.len() == words.len() { film.read(stem) } else { film.read(&own.join(".")) }
    };
    SubtitleFile {
        path: path.to_string(),
        language: said.language,
        forced: said.forced,
        hearing_impaired: said.hearing_impaired,
        lines: None,
        fetched: false,
        inside: Vec::new(),
        rule: Rule::Named,
    }
}

/// Without each `.sub` whose `.idx` is there too: they are one subtitle.
pub(crate) fn without_paired(mut paths: Vec<String>) -> Vec<String> {
    let without_kind = |p: &String| Path::new(p).with_extension("").to_string_lossy().to_lowercase();
    let kind_is = |p: &String, kind: &str| kind_of(Path::new(p)).is_some_and(|k| k == kind);
    let indexed: Vec<String> = paths.iter().filter(|p| kind_is(p, "idx")).map(without_kind).collect();
    paths.retain(|p| !kind_is(p, "sub") || !indexed.contains(&without_kind(p)));
    paths
}

/// In order, no file twice (mpv does not notice), and a `.sub` with its
/// `.idx` as the one subtitle they are.
fn finished(mut found: Vec<SubtitleFile>) -> Vec<SubtitleFile> {
    let paths = without_paired(found.iter().map(|f| f.path.clone()).collect());
    found.retain(|f| paths.contains(&f.path));
    found.sort_by(|a, b| (a.rule, &a.path).cmp(&(b.rule, &b.path)));
    let mut seen = std::collections::HashSet::new();
    found.retain(|f| seen.insert(f.path.clone()));
    found
}

/// Files not named after the film that say the same language and nothing more
/// (`2_English`, `3_English`) get their number of lines, and the one with
/// fewer goes first: the other is as a rule for the hard of hearing. Unless it
/// has under a quarter of the most: then it is the forced lines, or a part.
fn told_apart(mut found: Vec<SubtitleFile>, count: impl Fn(&[&str]) -> Vec<Option<usize>>) -> Vec<SubtitleFile> {
    let alike = |a: &SubtitleFile, b: &SubtitleFile| {
        let plain = |f: &SubtitleFile| {
            f.rule != Rule::Named
                && !f.forced
                && !f.hearing_impaired
                && f.language.is_some()
                && kind_of(Path::new(&f.path)).is_some_and(|k| TEXT_KINDS.contains(&k.as_str()))
        };
        plain(a) && plain(b) && a.language == b.language
    };
    let to_count: Vec<usize> = (0..found.len())
        .filter(|&i| (0..found.len()).any(|j| i != j && alike(&found[i], &found[j])))
        .collect();
    if to_count.is_empty() {
        return found;
    }
    let counts = count(&to_count.iter().map(|&i| found[i].path.as_str()).collect::<Vec<_>>());
    for (&i, lines) in to_count.iter().zip(counts) {
        found[i].lines = lines;
    }
    let mut left = to_count;
    while let Some(&first) = left.first() {
        let (group, rest): (Vec<usize>, Vec<usize>) =
            left.iter().partition(|&&i| i == first || alike(&found[first], &found[i]));
        left = rest;
        let mut files: Vec<SubtitleFile> = group.iter().map(|&i| found[i].clone()).collect();
        let most = files.iter().filter_map(|f| f.lines).max().unwrap_or(0);
        // One that could not be counted says nothing: the order stays.
        if files.iter().all(|f| f.lines.is_some()) {
            files.sort_by_key(|f| (f.lines.unwrap_or(0) * 4 < most, f.lines));
        }
        for (&i, file) in group.iter().zip(files) {
            found[i] = file;
        }
    }
    found
}

/// The lines in each of `files`, a few read at a time.
fn count_lines(files: &[PathBuf]) -> Vec<Option<usize>> {
    let lines = |path: &PathBuf| {
        let text = crate::files::read(path).ok()?;
        Some(cues_of(&String::from_utf8_lossy(&text)).len()).filter(|&n| n > 0)
    };
    files
        .chunks(8)
        .flat_map(|some| {
            std::thread::scope(|s| {
                let reads: Vec<_> = some.iter().map(|p| s.spawn(move || lines(p))).collect();
                reads.into_iter().map(|r| r.join().ok().flatten()).collect::<Vec<_>>()
            })
        })
        .collect()
}

/// What a subtitle file covers, read from its own cue times: how many cues,
/// and when the first starts and the last ends. "Subtitle candidates read
/// before offering" (VENTIC.md), for the one already fetched: a file that
/// stops far short of the film, or runs past its end, was made for another
/// cut, and the panel says so rather than leaving it to be found out.
#[derive(Serialize, Debug, PartialEq)]
pub struct SubtitleSpan {
    pub cues: usize,
    pub first_secs: f64,
    pub last_secs: f64,
}

/// `01:02:03,456` (SRT), `01:02:03.456` and `02:03.456` (WebVTT).
fn cue_time(text: &str) -> Option<f64> {
    let stamp = text.split_whitespace().next()?.replace(',', ".");
    let parts: Vec<&str> = stamp.split(':').collect();
    if parts.len() < 2 || parts.len() > 3 {
        return None;
    }
    let mut secs = 0.0;
    for part in &parts {
        secs = secs * 60.0 + part.parse::<f64>().ok()?;
    }
    Some(secs)
}

/// The span of a text subtitle's cues (SRT, WebVTT), or None when it has none.
pub fn span_of(text: &str) -> Option<SubtitleSpan> {
    let mut span: Option<SubtitleSpan> = None;
    for line in text.lines() {
        let Some((start, end)) = line.split_once("-->") else { continue };
        let (Some(start), Some(end)) = (cue_time(start), cue_time(end)) else { continue };
        let s = span.get_or_insert(SubtitleSpan { cues: 0, first_secs: start, last_secs: end });
        s.cues += 1;
        s.first_secs = s.first_secs.min(start);
        s.last_secs = s.last_secs.max(end);
    }
    span
}

/// Every cue's start and end in seconds, in the file's order: SRT and WebVTT
/// (`… --> …` lines) and ASS/SSA (`Dialogue:` lines, whose second and third
/// fields are the times). Only the times are read — never the text, never
/// written back (sidecars are read, never written). For automatic timing
/// (sub_timing.rs), and for counting lines.
pub fn cues_of(text: &str) -> Vec<(f64, f64)> {
    let mut cues = Vec::new();
    for line in text.lines() {
        let times = if let Some((start, end)) = line.split_once("-->") {
            cue_time(start).zip(cue_time(end))
        } else if let Some(rest) = line.trim_start().strip_prefix("Dialogue:") {
            let mut fields = rest.split(',').skip(1);
            fields.next().and_then(cue_time).zip(fields.next().and_then(cue_time))
        } else {
            None
        };
        if let Some((start, end)) = times.filter(|(s, e)| e > s && *s >= 0.0) {
            cues.push((start, end));
        }
    }
    cues
}

/// The span of the subtitle file at `path`; None when it cannot be read or
/// holds no cues Skrin can read, which says nothing either way.
#[tauri::command]
pub async fn subtitle_span(path: String) -> Result<Option<SubtitleSpan>, String> {
    crate::jobs::off_main(move || {
        Ok(std::fs::read(&path).ok().and_then(|bytes| span_of(&String::from_utf8_lossy(&bytes))))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A disk made of file paths; every folder on the way is there.
    fn disk(files: &[&str]) -> impl FnMut(&Path) -> Entries {
        let files: Vec<PathBuf> = files.iter().map(PathBuf::from).collect();
        move |dir| {
            let mut entries: Entries = Vec::new();
            for file in &files {
                let mut at = file.as_path();
                while let Some(parent) = at.parent() {
                    if parent == dir && !entries.iter().any(|(p, _)| p == at) {
                        entries.push((at.to_path_buf(), at != file.as_path()));
                    }
                    at = parent;
                }
            }
            entries
        }
    }

    fn all(film: &str, files: &[&str]) -> Vec<SubtitleFile> {
        let mut everything = files.to_vec();
        everything.push(film);
        find(Path::new(film), &[crate::library::comparable_here("/films")], &mut disk(&everything))
    }

    /// The names found, without the film's folder.
    fn found(film: &str, files: &[&str]) -> Vec<String> {
        let dir = format!("{}/", film.rsplit_once('/').unwrap().0);
        all(film, files).into_iter().map(|f| f.path.replace('\\', "/").replace(&dir, "")).collect()
    }

    const FILM: &str = "/films/A/A.Film.2017.mkv";
    const SHOW: &str = "/tv/Show/S1/Show.S01E01.mkv";

    #[test]
    fn finds_the_films_own_subtitles_and_reads_their_names() {
        let said: Vec<_> = all(
            FILM,
            &[
                "/films/A/A.Film.2017.no.srt",
                "/films/A/A.Film.2017.en.forced.srt",
                "/films/A/A.Film.2017.eng.SDH.srt",
                "/films/A/A.Film.2017.srt",
                "/films/A/A.Film.2017.nfo",
                "/films/A/Another.Film.2003.en.srt",
                "/films/A/._A.Film.2017.no.srt",
            ],
        )
        .into_iter()
        .map(|f| (f.path.rsplit('/').next().unwrap().to_string(), f.language, f.forced, f.hearing_impaired))
        .collect();
        assert_eq!(
            said,
            vec![
                ("A.Film.2017.en.forced.srt".into(), Some("en".into()), true, false),
                ("A.Film.2017.eng.SDH.srt".into(), Some("eng".into()), false, true),
                ("A.Film.2017.no.srt".into(), Some("no".into()), false, false),
                ("A.Film.2017.srt".into(), None, false, false),
            ]
        );
    }

    /// Fault B: the name of one film held in another's.
    #[test]
    fn another_films_subtitles_are_left_alone_even_when_it_is_gone() {
        assert!(found("/films/Show 1.mkv", &["/films/Show 10.en.srt"]).is_empty());
        assert!(found("/films/Film.mkv", &["/films/Film II.en.srt", "/films/Film Part 2.srt"]).is_empty());
        assert!(found("/films/Up.mkv", &["/films/Superman.en.srt", "/films/Up/x.srt"]).is_empty());
    }

    #[test]
    fn a_file_goes_to_the_video_that_fits_it_best() {
        let files = ["/films/Film.mkv", "/films/Film Returns.mkv", "/films/Film Returns.en.srt", "/films/Film.en.srt"];
        assert_eq!(found("/films/Film.mkv", &files), ["Film.en.srt"]);
        assert_eq!(found("/films/Film Returns.mkv", &files), ["Film Returns.en.srt"]);
        // A trailer's stays the trailer's, and the film's never becomes it.
        let files = ["/films/A/Film.mkv", "/films/A/Film-trailer.mkv", "/films/A/Film-trailer.srt", "/films/A/en.srt"];
        assert_eq!(found("/films/A/Film.mkv", &files), ["en.srt"]);
        assert_eq!(found("/films/A/Film-trailer.mkv", &files), ["Film-trailer.srt"]);
    }

    /// Fault A: a folder for subtitles, in any capitals.
    #[test]
    fn a_folder_for_subtitles_is_searched() {
        for folder in ["Subs", "subtitles", "SUB", "Subtitle", "VobSub", "vobsubs"] {
            let inside = format!("{folder}/A.Film.2017.en.srt");
            assert_eq!(found(FILM, &[&format!("/films/A/{inside}")]), [inside]);
        }
        assert!(found(FILM, &["/films/A/Other/A.Film.2017.en.srt"]).is_empty());
        // In the library's top folder too, by name.
        assert_eq!(found("/films/Film.mkv", &["/films/Subs/Film.srt", "/films/Subs/2_English.srt"]), ["Subs/Film.srt"]);
    }

    #[test]
    fn a_folder_with_the_films_name_is_all_the_films() {
        let files = [
            "/tv/Show/S1/Show.S01E02.mkv",
            "/tv/Show/S1/Subs/Show.S01E01/2_English.srt",
            "/tv/Show/S1/Subs/Show.S01E01/Whatever.srt",
            "/tv/Show/S1/Subs/Show.S01E02/2_English.srt",
            "/tv/Show/S1/Subs/Show.S01E01/deeper/no.srt",
        ];
        assert_eq!(found(SHOW, &files), ["Subs/Show.S01E01/2_English.srt", "Subs/Show.S01E01/Whatever.srt"]);
        // Films side by side in one folder.
        let files = ["/films/Other.mkv", "/films/Subs/Film/English.srt", "/films/Subs/Other/English.srt"];
        assert_eq!(found("/films/Film.mkv", &files), ["Subs/Film/English.srt"]);
    }

    #[test]
    fn the_same_episode_named_another_way() {
        let files = [
            "/tv/Show/S1/Show.S01E02.mkv",
            "/tv/Show/S1/show.1x01.en.srt",
            "/tv/Show/S1/show.1x02.en.srt",
            "/tv/Show/S1/show.1x01-02.en.srt",
            "/tv/Show/S1/Subs/S01E01/3_English.srt",
            "/tv/Show/S1/Subs/S01E01/S01E02.srt",
        ];
        assert_eq!(found(SHOW, &files), ["Subs/S01E01/3_English.srt", "show.1x01.en.srt"]);
        // Two shows in one folder, or a video that does not say: refused.
        for other in ["/tv/Show/S1/Another.S01E01.mkv", "/tv/Show/S1/Bonus.mkv"] {
            assert!(found(SHOW, &[other, "/tv/Show/S1/show.1x01.en.srt"]).is_empty(), "{other}");
        }
        // A double episode needs both numbers.
        let double = "/tv/Show/S1/Show.S01E01E02.mkv";
        let files = ["/tv/Show/S1/x.S01E01.en.srt", "/tv/Show/S1/x.S01E01-E02.en.srt"];
        assert_eq!(found(double, &files), ["x.S01E01-E02.en.srt"]);
    }

    #[test]
    fn a_name_that_is_only_a_language_counts_in_the_films_own_folder() {
        let files = [
            "/films/A/Subs/2_English.srt",
            "/films/A/Subs/No.Way.Out.srt",
            "/films/A/Subs/1917.srt",
            "/films/A/Subs/9.srt",
            "/films/A/eng.srt",
            "/films/A/A.Film.2017-sample.mkv",
            "/films/A/A.Film.2017-trailer.mkv",
        ];
        assert_eq!(found(FILM, &files), ["Subs/2_English.srt", "eng.srt"]);
        assert_eq!(all(FILM, &files)[0].language.as_deref(), Some("en"));
        // Two films there: whose is it?
        assert!(found(FILM, &["/films/A/B.mkv", "/films/A/Subs/2_English.srt", "/films/A/eng.srt"]).is_empty());
        // The library's top folder is nobody's own.
        assert!(found("/films/Film.mkv", &["/films/Subs/2_English.srt", "/films/eng.srt"]).is_empty());
    }

    #[test]
    fn a_sample_a_trailer_or_an_extra_gets_only_what_is_named_after_it() {
        let files = ["/films/A/Subs/2_English.srt", "/films/A/Subs/Film-sample/2_English.srt", "/films/A/Film-sample.en.srt"];
        assert_eq!(found("/films/A/Film-sample.mkv", &files), ["Film-sample.en.srt"]);
        let files = ["/films/A/Extras/Subs/2_English.srt", "/films/A/Extras/Making of.srt"];
        assert_eq!(found("/films/A/Extras/Making of.mkv", &files), ["Making of.srt"]);
    }

    #[test]
    fn a_disc_folder_has_its_subtitles_beside_it_or_in_it() {
        let film = "/films/A Film.2017.BluRay";
        let disc = "/films/A Film.2017.BluRay/BDMV/index.bdmv";
        let files = [
            disc,
            "/films/A Film.2017.BluRay.en.srt",
            "/films/A Film.2017.no.srt",
            "/films/2_English.srt",
            "/films/A Film.2017.BluRay/Subs/2_Norwegian.srt",
            "/films/A Film.2017.BluRay/eng.srt",
            "/films/B/BDMV/index.bdmv",
        ];
        let names: Vec<String> = find(Path::new(film), &["/films".into()], &mut disk(&files))
            .into_iter()
            .map(|f| f.path.replace('\\', "/").replace("/films/", ""))
            .collect();
        assert_eq!(
            names,
            ["A Film.2017.BluRay.en.srt", "A Film.2017.BluRay/Subs/2_Norwegian.srt", "A Film.2017.BluRay/eng.srt"]
        );
    }

    #[test]
    #[cfg(not(target_os = "android"))]
    fn every_kind_mpv_plays_and_a_sub_with_its_idx_once() {
        for kind in ["sup", "idx", "sub", "mks", "smi", "lrc", "SRT", "ass"] {
            assert_eq!(found(FILM, &[&format!("/films/A/A.Film.2017.{kind}")]).len(), 1, "{kind}");
        }
        assert_eq!(found(FILM, &["/films/A/A.Film.2017.sub", "/films/A/A.Film.2017.IDX"]), ["A.Film.2017.IDX"]);
        assert_eq!(found(FILM, &["/films/A/Subs/en.sub", "/films/A/Subs/no.idx"]).len(), 2);
    }

    #[test]
    fn a_file_of_several_subtitles_says_their_languages() {
        let idx = "# VobSub index file, v7\nlangidx: 0\n\nid: en, index: 0\ntimestamp: 00:00:01:000, filepos: 000000000\n\nid: no, index: 1\nid: --, index: 2\n";
        let said: Vec<_> = idx_languages(idx).into_iter().map(|i| i.language).collect();
        assert_eq!(said, [Some("en".into()), Some("no".into()), None]);
        let mut file = all(FILM, &["/films/A/Subs/A.Film.2017.idx"]).remove(0);
        assert!(file.languages().is_empty());
        file.inside = idx_languages(idx);
        assert_eq!(file.languages(), ["en", "no"]);
    }

    #[test]
    fn on_a_share_too() {
        let film = "smb://nas/films/A film (2001)/A film.mkv";
        let files = ["smb://nas/films/A film (2001)/A film.nl.srt", "smb://nas/films/A film (2001)/Subs/2_Dutch.srt"];
        let paths: Vec<_> = all(film, &files).into_iter().map(|f| f.path).collect();
        assert_eq!(paths, files);
    }

    #[test]
    fn a_folder_that_cannot_be_read_adds_nothing() {
        let mut disk = disk(&[FILM, "/films/A/A.Film.2017.en.srt", "/films/A/Subs/2_English.srt"]);
        let found = find(Path::new(FILM), &[], &mut |dir| if dir.ends_with("Subs") { Vec::new() } else { disk(dir) });
        assert_eq!(found.len(), 1);
        assert!(find(Path::new(FILM), &[], &mut |_| Vec::new()).is_empty());
    }

    #[test]
    fn a_look_still_going_is_waited_for_and_a_stuck_one_is_not() {
        let place = Path::new("skrin-test-slow-folder");
        let slow = || std::thread::sleep(Duration::from_millis(300));
        assert_eq!(patient(place, Duration::from_millis(50), slow), None);
        // The first is still going: the second waits for it, then looks.
        assert_eq!(patient(place, Duration::from_secs(10), || 7), Some(7));
    }

    #[test]
    fn two_of_one_language_are_told_apart_by_their_lines() {
        let files = ["/films/A/Subs/2_English.srt", "/films/A/Subs/3_English.srt", "/films/A/Subs/4_English.srt", "/films/A/Subs/5_French.srt"];
        let order = |counts: [Option<usize>; 3]| -> Vec<(char, Option<usize>)> {
            told_apart(all(FILM, &files), |asked| {
                assert_eq!(asked.len(), 3, "a language alone is not counted");
                counts.to_vec()
            })
            .into_iter()
            .map(|f| (f.path.rsplit('/').next().unwrap().chars().next().unwrap(), f.lines))
            .collect()
        };
        // For the hard of hearing, the plain one, the forced lines.
        assert_eq!(
            order([Some(1500), Some(1200), Some(40)]),
            [('3', Some(1200)), ('2', Some(1500)), ('4', Some(40)), ('5', None)]
        );
        // One that could not be read: the order stays.
        assert_eq!(order([Some(1500), None, Some(40)])[0].0, '2');
        // Marked files are told apart already.
        let marked = all(FILM, &["/films/A/Subs/English.srt", "/films/A/Subs/English [SDH].srt"]);
        told_apart(marked, |_| panic!("counted"));
    }

    #[test]
    fn a_film_named_only_in_marks_claims_nothing() {
        assert!(found("/films/---.mkv", &["/films/A film.srt", "/films/Subs/+++/a.srt"]).is_empty());
    }

    #[test]
    fn a_subtitle_s_span_is_read_from_its_cue_times() {
        let srt = ["1", "00:01:02,500 --> 00:01:04,000", "Hello", "", "2", "01:58:00,000 --> 01:58:03,250", "Bye", ""].join("\n");
        assert_eq!(span_of(&srt), Some(SubtitleSpan { cues: 2, first_secs: 62.5, last_secs: 7083.25 }));
        let vtt = ["WEBVTT", "", "00:05.000 --> 00:07.000 line:90%", "Hi"].join("\n");
        assert_eq!(span_of(&vtt), Some(SubtitleSpan { cues: 1, first_secs: 5.0, last_secs: 7.0 }));
        assert_eq!(span_of("no cues here"), None);
        assert_eq!(span_of("1 --> x"), None);
    }

    #[test]
    fn cue_times_are_read_from_srt_vtt_and_ass() {
        let srt = "1\r\n00:00:01,500 --> 00:00:03,000\r\nHi\r\n\r\n2\r\n00:01:00,000 --> 00:01:02,250\r\nThere\r\n";
        assert_eq!(cues_of(srt), vec![(1.5, 3.0), (60.0, 62.25)]);
        let vtt = "WEBVTT\n\n00:05.000 --> 00:07.000 line:0\nHi\n";
        assert_eq!(cues_of(vtt), vec![(5.0, 7.0)]);
        let ass = "[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:01:02.34,0:01:05.00,Default,,0,0,0,,Hi, there\nComment: 0,0:00:01.00,0:00:02.00,x\n";
        assert_eq!(cues_of(ass), vec![(62.34, 65.0)]);
        assert!(cues_of("00:00:05,000 --> 00:00:04,000\n").is_empty());
    }
}
