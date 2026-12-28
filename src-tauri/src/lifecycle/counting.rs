//! A place for an episode whose name gives only half of it: a number and no
//! season (`Show - 12.mkv`, common for anime), or a season and no number
//! (`Season 2/Show - The Wall.mkv`).
//!
//! Every screen lists an episode by its season and number, so a file matched
//! to its show without both was on no screen, and not in Needs attention
//! either: it was matched. Now each such file is settled as it is matched, and
//! at the end of every scan for libraries that already hold some:
//!
//! * **Placed**, by counting through the show's own episode list ([`place`]):
//!   season 1 when that is the only season, otherwise episode 30 of a show
//!   with 24 + 24 is season 2 episode 6. Specials are never counted.
//! * **Placed**, by its own name ([`by_name`]), when it has a season and no
//!   number and what follows the show's name is exactly one episode of that
//!   season; or has neither, stands in the show's folder, and is exactly one
//!   episode of the whole show ([`by_name_in_show`]).
//! * **Or sent to Needs attention**, with the reason. Past the end of the
//!   list, with no list, or when the evidence points two ways ([`doubt`]): a
//!   wrong place is worse than none.
//!
//! A bare number of three or four digits is read as both halves: `Show - 105` is
//! season 1 episode 5 ([`split_number`]). That holds while the show has such an
//! episode. When it has not (`Show - 400`: season 4 has no episode 0), the
//! whole number is counted like any other, or the file waits.
//!
//! A file in a Movies folder that only a run of numbers calls an episode
//! (`numbered`, `showSigns.ts`) may as well be one of a collection of films. It
//! is placed only when the names in its folder are the episodes' ([`bears_out`]).
//!
//! What the name said is kept in `counted_from`, so a file that leaves the
//! show goes back to it. That is not `placed_from`: a person's placement is
//! never touched here, and a counted one is not a person's.

use super::{failed, matched, refused, unlinked, update, NAME_NUMBERS_BACK};
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::BTreeMap;

/// How every reason given here starts. `FixMatch.tsx` matches on it.
pub const SEASON_UNKNOWN: &str = "season not known";
/// The same, for a name with no episode number.
pub const EPISODE_UNKNOWN: &str = "episode not known";

/// The season and episode of the `n`th episode, or None when the list does not
/// say for certain. `list` is every (season, episode) of the show.
///
/// Counts only through seasons 1, 2, 3… that hold every number from their
/// first to their last: past a hole nobody can say how many came before. A
/// season whose numbers carry on from the one before (…24, then 25…) keeps
/// its own numbers.
pub fn place(list: &[(i64, i64)], n: i64) -> Option<(i64, i64)> {
    let mut seasons: BTreeMap<i64, Vec<i64>> = BTreeMap::new();
    for &(season, episode) in list {
        if season > 0 && episode > 0 {
            seasons.entry(season).or_default().push(episode);
        }
    }
    let mut end = 0;
    for (expected, (season, mut episodes)) in (1..).zip(seasons) {
        episodes.sort_unstable();
        episodes.dedup();
        let (first, last) = (episodes[0], episodes[episodes.len() - 1]);
        let before = if first == 1 {
            end
        } else if first == end + 1 {
            0
        } else {
            return None;
        };
        if season != expected {
            return None;
        }
        if n > end && n <= before + last {
            let episode = n - before;
            return episodes.binary_search(&episode).ok().map(|_| (season, episode));
        }
        if episodes.len() as i64 != last - first + 1 {
            return None;
        }
        end = before + last;
    }
    None
}

// ---- what the names say ------------------------------------------------------

/// The words of a name: lower case, split at everything that is not a letter
/// or a number, without what stands in brackets (release tags).
fn words(name: &str) -> Vec<String> {
    split(name, true)
}

/// The same, with what stands in brackets: `The Wall (2)` is not `The Wall`.
fn all_words(name: &str) -> Vec<String> {
    split(name, false)
}

fn split(name: &str, no_brackets: bool) -> Vec<String> {
    let mut depth = 0u32;
    let mut out = vec![String::new()];
    for c in name.chars() {
        match c {
            '[' | '(' | '{' if no_brackets => depth += 1,
            ']' | ')' | '}' if no_brackets => depth = depth.saturating_sub(1),
            // "Hero's" is one word, as a title writes it with or without.
            '\'' | '\u{2019}' => continue,
            _ if depth == 0 && c.is_alphanumeric() => {
                out.last_mut().expect("never empty").extend(c.to_lowercase());
                continue;
            }
            _ => {}
        }
        if !out.last().expect("never empty").is_empty() {
            out.push(String::new());
        }
    }
    out.retain(|w| !w.is_empty());
    out
}

/// What is left of a name after the show's own, which may itself end in a
/// number. The longest of its names that the name starts with; None when it
/// starts with none of them.
fn after_title<'a>(name: &'a [String], titles: &[Vec<String>]) -> Option<&'a [String]> {
    titles
        .iter()
        .filter(|t| !t.is_empty() && name.starts_with(t))
        .map(Vec::len)
        .max()
        .map(|n| &name[n..])
}

/// `2`, `02`, `ii`: a number that can be a season's. Not a year or a height.
fn small_number(word: &str) -> Option<i64> {
    const ROMAN: [&str; 9] = ["ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"];
    if let Some(i) = ROMAN.iter().position(|r| *r == word) {
        return Some(i as i64 + 2);
    }
    if word.is_empty() || !word.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    word.parse().ok().filter(|n| (1..=30).contains(n))
}

/// `2nd`, `second`.
fn ordinal(word: &str) -> Option<i64> {
    const NAMED: [&str; 6] = ["first", "second", "third", "fourth", "fifth", "sixth"];
    if let Some(i) = NAMED.iter().position(|w| *w == word) {
        return Some(i as i64 + 1);
    }
    ["st", "nd", "rd", "th"].iter().find_map(|end| small_number(word.strip_suffix(end)?))
}

const PARTS: [&str; 4] = ["season", "cour", "part", "saison"];

/// Whether these words name a later season or part than the first: `Season 2`,
/// `2nd Season`, `S2`, `Part II`, `Final Season`.
fn names_later_season(words: &[String]) -> bool {
    words.iter().enumerate().any(|(i, word)| {
        let next = words.get(i + 1).map(String::as_str);
        let part_next = next.is_some_and(|w| PARTS.contains(&w));
        if PARTS.contains(&word.as_str()) {
            return next.and_then(small_number).is_some_and(|n| n > 1);
        }
        let glued = word
            .strip_prefix('s')
            .filter(|d| d.len() <= 2 && d.starts_with(|c: char| c.is_ascii_digit()))
            .and_then(small_number);
        glued.is_some_and(|n| n > 1)
            || (part_next && (word == "final" || ordinal(word).is_some_and(|n| n > 1)))
    })
}

/// Words for what is not one of the show's numbered episodes.
fn is_special(word: &str) -> bool {
    const WHOLE: [&str; 19] = [
        "ova", "ovas", "oav", "oad", "oads", "special", "specials", "sp", "extra", "extras",
        "bonus", "movie", "movies", "ncop", "nced", "omake", "pv", "trailer", "trailers",
    ];
    WHOLE.contains(&word)
        || ["ova", "oad", "sp", "ncop", "nced", "op", "ed", "pv"].iter().any(|w| {
            word.strip_prefix(w).is_some_and(|rest| {
                rest.starts_with(|c: char| c.is_ascii_digit())
                    && rest.chars().all(|c| c.is_ascii_digit())
            })
        })
}

/// The numbers on either side of a dash or `~`, where nothing but `s`, `e` or
/// `ep` stands between: `01-24`, `S1-S3`. `spaced` allows `1 - 24` too.
fn ranges(name: &str, spaced: bool) -> Vec<(i64, i64)> {
    let trim = |s: &str| if spaced { s.trim().to_string() } else { s.to_string() };
    name.char_indices()
        .filter(|(_, c)| matches!(c, '-' | '~' | '+' | '&' | 'e' | 'E'))
        .filter_map(|(i, c)| {
            let before = trim(&name[..i]);
            let start = before.trim_end_matches(|c: char| c.is_ascii_digit()).len();
            let after = trim(&name[i + c.len_utf8()..]);
            let after = after.trim_start_matches(['s', 'S', 'e', 'E', 'p', 'P']);
            let end = after.chars().take_while(char::is_ascii_digit).count();
            // `2 - 10bit` is no range.
            if after[end..].starts_with(char::is_alphabetic) {
                return None;
            }
            Some((before[start..].parse().ok()?, after[..end].parse().ok()?))
        })
        .collect()
}

/// A folder that holds several things at once (`Show S1-S3`, `Show 01-24`,
/// `Show + OVA`) says nothing about one file in it.
fn is_collection(folder: &str) -> bool {
    folder.contains(['+', '&']) || ranges(folder, true).iter().any(|(a, b)| a < b && *b < 1000)
}

/// What one file is read from.
struct Names<'a> {
    /// The folders between the library's and the file, outermost first.
    folders: Vec<&'a str>,
    file_name: &'a str,
    parsed_title: &'a str,
    /// The show's names: as linked, and in English.
    titles: Vec<&'a str>,
    episode: i64,
    last: Option<i64>,
}

const SPECIAL: &str = "it looks like a special or an extra, not a numbered episode";

/// Why the number in a name may not be what it looks like, or None when
/// nothing speaks against it.
fn doubt(names: &Names) -> Option<&'static str> {
    const LATER: &str = "the name or its folder points to a later season";
    const NUMBER: &str = "the episode number in the name can be read more than one way";

    let shows: Vec<Vec<String>> = names.titles.iter().map(|t| words(t)).collect();
    let parsed = words(names.parsed_title);
    // Read as "Show II" and linked to "Show": the show's own second season.
    let later_title = match after_title(&parsed, &shows) {
        Some(rest) => {
            rest.first().and_then(|w| small_number(w)).is_some_and(|n| n > 1)
                || names_later_season(rest)
        }
        // Linked by another of its names: only the end can be compared.
        None => parsed.last().and_then(|w| small_number(w)).is_some_and(|n| {
            n > 1 && !shows.iter().any(|s| s.last().and_then(|w| small_number(w)) == Some(n))
        }),
    };
    if later_title {
        return Some(LATER);
    }

    // Folders may be named as the file is as well as by the show's own names.
    let mut known = shows;
    known.push(parsed);
    for folder in &names.folders {
        if is_collection(folder) {
            continue;
        }
        let all = words(folder);
        let own = after_title(&all, &known);
        let rest = own.unwrap_or(&all);
        let first = rest.first().map(String::as_str).unwrap_or_default();
        // `Show 2`, `Show II`; a folder called only `2`. Not `3 Anime`.
        let numbered = (own.is_some() || all.len() == 1)
            && small_number(first).is_some_and(|n| n > 1);
        if numbered || names_later_season(rest) {
            return Some(LATER);
        }
        if is_special(first) {
            return Some(SPECIAL);
        }
    }

    let stem = names.file_name.rsplit_once('.').map_or(names.file_name, |(s, _)| s);
    let all = words(stem);
    let rest = after_title(&all, &known).unwrap_or(&all);
    let says = |word: &String, n: i64| {
        let digits = word.trim_start_matches(|c: char| c.is_alphabetic());
        // `12v2` is episode 12, its second version.
        let digits = digits.split_once('v').map_or(digits, |(d, _)| d);
        digits.parse() == Ok(n)
    };
    // What stands before the number says what it counts; after it comes the
    // episode's own name, which may say anything ("Part 2").
    let at = rest.iter().position(|w| says(w, names.episode)).unwrap_or(rest.len());
    if rest[..at].iter().chain(rest.get(at)).any(|w| is_special(w))
        || rest.iter().skip(at).any(|w| w == "ova" || w == "oad")
    {
        return Some(SPECIAL);
    }
    if names_later_season(&rest[..at]) {
        return Some(LATER);
    }

    // `Show - 12.5` is a recap between two episodes, read as 12.
    let half = format!("{}.", names.episode);
    if stem.match_indices(&half).any(|(i, m)| {
        let after = &stem[i + m.len()..];
        let digits = after.chars().take_while(char::is_ascii_digit).count();
        digits == 1 && !stem[..i].ends_with(|c: char| c.is_ascii_digit() && c != '0')
    }) {
        return Some(NUMBER);
    }
    // Two episodes are written together (`01-02`). `Show 2 - 03` and `2nd
    // Season - 03` are read as episodes 2 to 3 as well, and are not.
    if let Some(last) = names.last.filter(|l| *l != names.episode) {
        let joined = ranges(stem, false).contains(&(names.episode, last));
        if !joined {
            return Some(NUMBER);
        }
    }
    None
}

/// The season a name or a folder says: `Season 2`, `S02`, `2nd Season`.
fn season_said(words: &[String]) -> Option<i64> {
    words.iter().enumerate().find_map(|(i, word)| {
        let next = words.get(i + 1).map(String::as_str);
        if SEASONS.contains(&word.as_str()) {
            return next.and_then(small_number);
        }
        if let Some(n) = ordinal(word).filter(|_| next.is_some_and(|w| SEASONS.contains(&w))) {
            return Some(n);
        }
        word.strip_prefix('s').filter(|d| d.len() <= 2).and_then(digits)
    })
}

const SEASONS: [&str; 3] = ["season", "saison", "staffel"];

fn digits(word: &str) -> Option<i64> {
    word.bytes().all(|b| b.is_ascii_digit()).then(|| word.parse().ok())?
}

/// Whether a release's own words start here: `1080p`, `WEB-DL`, `x264`. What
/// comes after an episode's name in a file's, and is no part of it.
fn is_release(word: &str) -> bool {
    const TAGS: [&str; 21] = [
        "4k", "uhd", "web", "webrip", "webdl", "bluray", "bdrip", "brrip", "bdremux", "dvd",
        "dvdrip", "hdtv", "hdrip", "remux", "x264", "x265", "h264", "h265", "hevc", "av1", "xvid",
    ];
    TAGS.contains(&word)
        || word
            .strip_suffix(['p', 'i'])
            .is_some_and(|d| (3..=4).contains(&d.len()) && digits(d).is_some())
}

/// Words that name no episode of their own: `Episode 5`, `Extended`, `Bonus`.
/// An episode called only that is not known from them.
fn says_little(word: &str) -> bool {
    const PLAIN: [&str; 19] = [
        "episode", "folge", "part", "chapter", "teil", "the", "a", "tba", "tbd", "untitled",
        "complete", "final", "finale", "extended", "uncut", "recap", "commentary", "interview",
        "sample",
    ];
    PLAIN.contains(&word) || is_special(word) || digits(word).is_some()
}

const SEVERAL: &str = "more than one episode of the season has this name";

/// The one episode of this season that the file is named after, or why it is
/// not known. `season` is every (number, name) of the season.
///
/// The whole of what is left of the name must be the episode's, letter for
/// letter but for case and punctuation; only a release's own words may follow.
/// Nearly alike is not enough: "The Wall" beside "The Wall, Part 2" is a wrong
/// place that nobody would notice.
fn by_name(names: &Names, season: i64, episodes: &[(i64, String)]) -> Result<i64, &'static str> {
    const SPECIAL: &str = "it looks like a special or an extra, not an episode of the season";
    const TWO: &str = "the name and its folder say different seasons";
    const NONE: &str = "the name has no episode number, and is not the exact name of one episode of the season";

    let shows: Vec<Vec<String>> = names.titles.iter().map(|t| all_words(t)).collect();
    let mut known = shows.clone();
    known.push(all_words(names.parsed_title));
    for folder in names.folders.iter().filter(|f| !is_collection(f)) {
        let all = words(folder);
        let rest = after_title(&all, &known).unwrap_or(&all);
        if season > 0 && rest.iter().any(|w| is_special(w)) {
            return Err(SPECIAL);
        }
        if season_said(rest).is_some_and(|n| n != season) {
            return Err(TWO);
        }
    }

    let stem = names.file_name.rsplit_once('.').map_or(names.file_name, |(s, _)| s);
    // `[Group] Show - The Wall`: who released it.
    let stem = match stem.strip_prefix('[').and_then(|s| s.split_once(']')) {
        Some((_, after)) => after,
        None => stem,
    };
    let all = all_words(stem);
    // What may be the episode's name: all of it, and what follows the show's.
    // Both, since an episode's name may begin as the show's does.
    let mut starts: Vec<&[String]> = vec![&all];
    if let Some(rest) = after_title(&all, &shows) {
        if rest.is_empty() {
            return Err(NONE);
        }
        starts.push(rest);
    } else if let Some(rest) = after_title(&all, &known) {
        starts.push(rest);
    }
    for i in 0..starts.len() {
        // `Show (2019) - The Wall`.
        let year = starts[i].first().and_then(|w| digits(w)).is_some_and(|n| (1900..2100).contains(&n));
        if year {
            starts.push(&starts[i][1..]);
        }
    }
    for i in 0..starts.len() {
        // `S02 - The Wall`, `Season 2 - The Wall`.
        let marker = match starts[i] {
            [word, ..] if word.starts_with('s') && season_said(std::slice::from_ref(word)).is_some() => 1,
            [a, b, ..] if season_said(&[a.clone(), b.clone()]).is_some() => 2,
            _ => continue,
        };
        if season_said(&starts[i][..marker]) != Some(season) {
            return Err(TWO);
        }
        starts.push(&starts[i][marker..]);
    }

    let mut found: Vec<i64> = Vec::new();
    for (number, name) in episodes {
        let name = all_words(name);
        if name.iter().all(|w| says_little(w)) {
            continue;
        }
        let same = starts.iter().any(|start| {
            start.strip_prefix(name.as_slice()).is_some_and(|rest| {
                rest.first().is_none_or(|w| is_release(w))
                    && !rest.iter().any(|w| is_special(w) || w == "commentary" || w == "sample")
            })
        });
        if same {
            found.push(*number);
        }
    }
    match found[..] {
        [one] => Ok(one),
        [] => Err(NONE),
        _ => Err(SEVERAL),
    }
}

/// The one episode of the whole show that the file is named after, for a name
/// that gives no season either: `Show/The Wall.mkv`.
fn by_name_in_show(names: &Names, called: &BTreeMap<i64, Vec<(i64, String)>>) -> Result<(i64, i64), &'static str> {
    const NONE: &str = "the name has no season and no episode number, and is not the exact name of one episode of the show";
    const SEVERAL_IN_SHOW: &str = "more than one episode of the show has this name";
    let mut found: Vec<(i64, i64)> = Vec::new();
    for (season, episodes) in called {
        match by_name(names, *season, episodes) {
            Ok(episode) => found.push((*season, episode)),
            Err(why) if why == SEVERAL => return Err(SEVERAL_IN_SHOW),
            Err(_) => {}
        }
    }
    match found[..] {
        [one] => Ok(one),
        [] => Err(NONE),
        _ => Err(SEVERAL_IN_SHOW),
    }
}

/// What follows the number a name starts with: `02 - The Wall` is "the wall".
fn after_number(file_name: &str) -> Vec<String> {
    let stem = file_name.rsplit_once('.').map_or(file_name, |(s, _)| s);
    all_words(stem.trim_start().trim_start_matches(|c: char| c.is_ascii_digit()))
}

/// Whether the names of one folder's numbered files are the episodes' they would
/// be placed as: at least half of those that have a name, and one at the least.
/// Not every one, since a list writes a name another way now and then. `places`
/// is each file's name with its season and episode.
fn bears_out(places: &[(&str, i64, i64)], called: &BTreeMap<i64, Vec<(i64, String)>>) -> bool {
    let (mut with_name, mut same) = (0, 0);
    for (file_name, season, episode) in places {
        let own = after_number(file_name);
        if own.iter().all(|w| digits(w).is_some()) {
            continue;
        }
        with_name += 1;
        let is_it = called.get(season).into_iter().flatten().any(|(number, name)| {
            let name = all_words(name);
            number == episode
                && !name.is_empty()
                && own.strip_prefix(name.as_slice()).is_some_and(|rest| rest.first().is_none_or(|w| is_release(w)))
        });
        same += usize::from(is_it);
    }
    same > 0 && same * 2 >= with_name
}

/// The bare number in the name that was read as this season and episode: 400
/// for season 4 episode 0. None when the name writes them apart (`S04E00`,
/// `4x00`), or when it is not from the name at all.
fn split_number(file_name: &str, titles: &[&str], season: i64, episode: i64) -> Option<i64> {
    let stem = file_name.rsplit_once('.').map_or(file_name, |(s, _)| s);
    let all = all_words(stem);
    let known: Vec<Vec<String>> = titles.iter().map(|t| all_words(t)).collect();
    let rest = after_title(&all, &known).unwrap_or(&all);
    // `s04e00`, `4x00`: a season's own digits, and more after the letter.
    let apart = |word: &String| {
        let (word, letter) = word.strip_prefix('s').map_or((word.as_str(), 'x'), |w| (w, 'e'));
        word.split_once(letter).is_some_and(|(a, b)| {
            (1..=2).contains(&a.len())
                && digits(a).is_some()
                && b.starts_with(|c: char| c.is_ascii_digit())
        })
    };
    if rest.iter().any(apart) {
        return None;
    }
    rest.iter()
        .filter(|w| (3..=4).contains(&w.len()))
        .filter_map(|w| digits(w))
        .find(|n| *n == season * 100 + episode)
}

// ---- the files ---------------------------------------------------------------

/// When the files are settled.
#[derive(Clone, Copy, PartialEq)]
pub enum When {
    /// Just linked, against the episode list as it was fetched for that.
    Linked,
    /// The end of a scan. The stored list may be months old, or was never
    /// fetched, so what it cannot place is asked about once more by the
    /// matcher, which fetches it again, before a person is.
    Scan,
}

#[derive(Debug, Default, PartialEq)]
pub struct Settled {
    /// Files given a season and number.
    pub placed: Vec<i64>,
    /// Files that no longer hold their link: they wait in Needs attention.
    pub waiting: Vec<i64>,
}

struct File {
    id: i64,
    title_id: i64,
    parent_dir: String,
    file_name: String,
    root: String,
    parsed_title: String,
    season: Option<i64>,
    episode: Option<i64>,
    last: Option<i64>,
    by_hand: bool,
    /// Its name is all it has (`named`), as the parser read it.
    named: bool,
    /// Only a run of numbers calls it an episode (`numbered`).
    numbered: bool,
    confidence: Option<f64>,
    /// The season and episode its bare number was split into. `season` and
    /// `episode` are then none and the whole number.
    split: Option<(i64, i64)>,
    /// Refused before because the show's list did not have it. It holds no
    /// link, and gets one back only when the list now does.
    refused: bool,
    /// [`DECIDED`] as it was read.
    decided: String,
}

/// What a person, or the matcher for them, can change about a file while its
/// show is being worked out: read again before anything is written.
const DECIDED: &str = "json_array(m.title_id, m.match_status, m.match_hold, m.waiting_for, m.match_reason,
                                  m.placed_from, m.parsed_season, m.parsed_episode)";

/// Matched to a show, without both numbers, and not placed by a person; or
/// refused earlier for want of a longer list (`waiting_for`, the show); or with
/// both, at a place the show's list does not have ([`split_number`] says which
/// of those are looked at). Season 0 is one a split number never means.
/// Not a title kept under its own name: it has no list to count through, and
/// it takes no file without a season (`local_title::check_kind`).
const UNPLACED: &str = "
      FROM media_files m
      JOIN titles t ON t.id = COALESCE(m.title_id, m.waiting_for)
      LEFT JOIN library_roots r ON r.id = m.root_id
     WHERE t.kind = 'series' AND t.provider <> 'local'
       AND (m.match_status = 'matched'
            OR (m.match_status = 'unmatched' AND m.match_hold = 0 AND m.waiting_for IS NOT NULL
                AND (m.match_reason LIKE 'season not known:%'
                     OR m.match_reason LIKE 'episode not known:%')))
       AND (m.parsed_season IS NULL OR m.parsed_episode IS NULL
            OR (m.match_status = 'matched' AND m.counted_from IS NULL
                AND EXISTS (SELECT 1 FROM episodes e WHERE e.title_id = t.id AND e.season > 0)
                AND (m.parsed_season = 0
                     OR NOT EXISTS (SELECT 1 FROM episodes e
                                     WHERE e.title_id = t.id AND e.season = m.parsed_season
                                       AND e.episode = m.parsed_episode))))
       AND m.placed_from IS NULL";

/// Another file of the show, where it is.
struct Holder {
    id: i64,
    parent_dir: String,
    season: i64,
    first: i64,
    last: i64,
    /// Its place was counted from a number alone, as these are.
    counted: bool,
}

/// Give every file without both numbers its place, or send it to Needs attention.
/// `ids` limits it to those files; without it, the whole library.
pub fn settle(conn: &mut Connection, ids: Option<&[i64]>, when: When) -> rusqlite::Result<Settled> {
    let by_title = waiting_files(conn, ids)?;
    settle_files(conn, by_title, when)
}

/// The files to settle, by show.
fn waiting_files(conn: &Connection, ids: Option<&[i64]>) -> rusqlite::Result<BTreeMap<i64, Vec<File>>> {
    let mut by_title: BTreeMap<i64, Vec<File>> = BTreeMap::new();
    {
        let mut stmt = conn.prepare(&format!(
            "SELECT m.id, t.id, m.parent_dir, m.file_name, COALESCE(r.path, ''),
                    COALESCE(m.parsed_title, ''), m.parsed_episode, m.parsed_episode_last,
                    COALESCE(m.match_reason, '') LIKE 'manual:%', m.match_confidence,
                    m.parsed_season, m.match_status <> 'matched',
                    json_extract(m.counted_from, '$.season'), json_extract(m.counted_from, '$.episode'),
                    t.title, COALESCE(t.english_title, ''), {DECIDED}, COALESCE(m.parsed_kind, '')
             {UNPLACED} {} ORDER BY m.id",
            if ids.is_some() { "AND m.id IN (SELECT value FROM json_each(?1))" } else { "AND ?1 IS NULL" }
        ))?;
        let wanted = ids.map(|ids| serde_json::json!(ids).to_string());
        let rows = stmt.query_map([wanted], |r| {
            let mut file = File {
                id: r.get(0)?,
                title_id: r.get(1)?,
                parent_dir: r.get(2)?,
                file_name: r.get(3)?,
                root: r.get(4)?,
                parsed_title: r.get(5)?,
                episode: r.get(6)?,
                last: r.get(7)?,
                by_hand: r.get(8)?,
                confidence: r.get(9)?,
                season: r.get(10)?,
                refused: r.get(11)?,
                // Waiting since an earlier scan: what its number was split into.
                split: r.get::<_, Option<i64>>(12)?.zip(r.get(13)?),
                decided: r.get(16)?,
                named: r.get::<_, String>(17)? == "named",
                numbered: r.get::<_, String>(17)? == "numbered",
            };
            if let Some((season, episode)) = file.season.zip(file.episode) {
                let (title, english): (String, String) = (r.get(14)?, r.get(15)?);
                let titles = [title.as_str(), english.as_str(), file.parsed_title.as_str()];
                let Some(whole) = split_number(&file.file_name, &titles, season, episode) else {
                    return Ok(None);
                };
                file.split = Some((season, episode));
                file.season = None;
                file.episode = Some(whole);
            }
            Ok(Some(file))
        })?;
        for file in rows {
            let Some(file) = file? else { continue };
            by_title.entry(file.title_id).or_default().push(file);
        }
    }
    Ok(by_title)
}

fn settle_files(conn: &mut Connection, by_title: BTreeMap<i64, Vec<File>>, when: When) -> rusqlite::Result<Settled> {
    let mut done = Settled::default();
    for (title_id, files) in by_title {
        // One show, one transaction that nobody else can write into: a scan
        // reads the whole library first, and a person may place, unlink or
        // ignore one of these files meanwhile. Theirs is then left alone.
        conn.execute_batch("BEGIN IMMEDIATE")?;
        let mut of_show = Settled::default();
        let written = still_undecided(conn, files)
            .and_then(|files| settle_show(conn, title_id, &files, when, &mut of_show))
            // With the place, or never: the next scan does not look at a file
            // that has one.
            .and_then(|()| match when {
                When::Scan => crate::history::restore(conn, &of_show.placed)
                    .and_then(|_| crate::history::keep_ticks(conn, &of_show.placed)),
                _ => Ok(()),
            })
            .and_then(|()| conn.execute_batch("COMMIT"));
        if let Err(e) = written {
            let _ = conn.execute_batch("ROLLBACK");
            return Err(e);
        }
        done.placed.append(&mut of_show.placed);
        done.waiting.append(&mut of_show.waiting);
    }
    Ok(done)
}

/// Those of `files` nobody has decided about since they were read.
fn still_undecided(conn: &Connection, files: Vec<File>) -> rusqlite::Result<Vec<File>> {
    let mut stmt = conn.prepare_cached(&format!("SELECT {DECIDED} = ?2 FROM media_files m WHERE m.id = ?1"))?;
    let mut left = Vec::with_capacity(files.len());
    for file in files {
        if stmt.query_row(params![file.id, file.decided], |r| r.get(0)).optional()? == Some(true) {
            left.push(file);
        }
    }
    Ok(left)
}

/// Season, first and last episode; or why not, and whether a newer list could say.
type Counted = Result<(i64, i64, i64), (String, bool)>;

/// Within a transaction of [`settle_files`]'s.
fn settle_show(
    conn: &mut Connection,
    title_id: i64,
    files: &[File],
    when: When,
    done: &mut Settled,
) -> rusqlite::Result<()> {
    let (title, english): (String, Option<String>) = conn.query_row(
        "SELECT title, english_title FROM titles WHERE id = ?1",
        [title_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let list: Vec<(i64, i64)> = conn
        .prepare("SELECT season, episode FROM episodes WHERE title_id = ?1 AND season > 0")?
        .query_map([title_id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let mut called: BTreeMap<i64, Vec<(i64, String)>> = BTreeMap::new();
    if files.iter().any(|f| f.episode.is_none() || f.numbered) {
        let mut stmt = conn.prepare(
            "SELECT season, episode, name FROM episodes WHERE title_id = ?1 AND name IS NOT NULL",
        )?;
        let rows = stmt.query_map([title_id], |r| Ok((r.get::<_, i64>(0)?, (r.get(1)?, r.get(2)?))))?;
        for row in rows {
            let (season, episode) = row?;
            called.entry(season).or_default().push(episode);
        }
    }
    let seasons = list.iter().map(|e| e.0).collect::<std::collections::BTreeSet<_>>().len();

    // Where each would go, or why not and whether a newer list could say.
    let mut found: Vec<(&File, Counted)> = Vec::new();
    for file in files {
        let names = Names {
            folders: folders_below(&file.parent_dir, &file.root),
            file_name: &file.file_name,
            parsed_title: &file.parsed_title,
            titles: std::iter::once(title.as_str()).chain(english.as_deref()).collect(),
            episode: file.episode.unwrap_or(0),
            last: file.last,
        };
        let Some(episode) = file.episode else {
            let to = match file.season {
                None if !file.named => Err(("the name has no season and no episode number".to_string(), false)),
                _ if list.is_empty() && called.is_empty() => {
                    Err((format!("there is no episode list for “{title}” yet"), true))
                }
                None => by_name_in_show(&names, &called)
                    .map(|(season, episode)| (season, episode, episode))
                    .map_err(|why| (why.to_string(), true)),
                Some(season) => {
                    let of_season = called.get(&season).map_or(&[][..], Vec::as_slice);
                    by_name(&names, season, of_season)
                        .map(|episode| (season, episode, episode))
                        .map_err(|why| (why.to_string(), true))
                }
            };
            found.push((file, to));
            continue;
        };
        let last = file.last.unwrap_or(episode).max(episode);
        let doubted = doubt(&names);
        let to = if let Some((season, episode)) = file.split.filter(|place| list.contains(place)) {
            Ok((season, episode, episode))
        } else if let Some(why) = doubted {
            Err((why.to_string(), false))
        } else if list.is_empty() {
            Err((format!("there is no episode list for “{title}” yet"), true))
        } else {
            match (place(&list, episode), place(&list, last)) {
                (Some(a), Some(b)) if a.0 == b.0 => Ok((a.0, a.1, b.1)),
                (Some(_), Some(_)) => Err(("its episodes are in two seasons".to_string(), false)),
                _ => Err((format!("“{title}” has no episode {last} in its list"), true)),
            }
        };
        // The folder says the same season (or that it is a special), so this is
        // where it goes: the list is only behind. There is no episode 0 to wait for.
        if let (Some((season, episode)), Err(_), false) = (file.split, &to, file.refused) {
            let folder = names.folders.iter().rev().find_map(|f| season_said(&words(f)));
            if (episode > 0 && folder == Some(season) && season > 0)
                || (season == 0 && doubted == Some(SPECIAL))
            {
                continue;
            }
        }
        found.push((file, to));
    }
    let unlike = not_borne_out(conn, title_id, &found, &called)?;
    for (file, to) in &mut found {
        if unlike.contains(&file.id) {
            *to = Err((
                format!("the files are numbered like episodes, but their names are not those of “{title}”"),
                true,
            ));
        }
    }

    // With more than one season, a number that is already there from another
    // folder, or with its season written out, may be a later season counted
    // from 1 again. Neither is then sure. With one season it is a second copy.
    if seasons > 1 {
        let mut holders: Vec<Holder> = conn
            .prepare(
                "SELECT id, parent_dir, parsed_season, parsed_episode,
                        COALESCE(parsed_episode_last, parsed_episode),
                        counted_from IS NOT NULL AND json_extract(counted_from, '$.episode') IS NOT NULL
                   FROM media_files
                  WHERE title_id = ?1 AND missing = 0
                    AND parsed_season IS NOT NULL AND parsed_episode IS NOT NULL",
            )?
            .query_map([title_id], |r| {
                Ok(Holder {
                    id: r.get(0)?,
                    parent_dir: r.get(1)?,
                    season: r.get(2)?,
                    first: r.get(3)?,
                    last: r.get(4)?,
                    counted: r.get(5)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        for (file, to) in &found {
            if let Ok((season, first, last)) = *to {
                let parent_dir = file.parent_dir.clone();
                let counted = file.season.is_none();
                holders.push(Holder { id: file.id, parent_dir, season, first, last, counted });
            }
        }
        for (file, to) in &mut found {
            let Ok((season, first, last)) = *to else { continue };
            // Its season is written and its name is the episode's: a second copy.
            // So is a split number the list now has.
            if file.season.is_some() || file.episode.is_none() || file.split == Some((season, first)) {
                continue;
            }
            let taken = holders.iter().any(|h| {
                h.id != file.id
                    && h.season == season
                    && h.first <= last
                    && first <= h.last
                    && !(h.counted && h.parent_dir == file.parent_dir)
            });
            if taken {
                *to = Err((
                    format!("another file is already season {season} episode {first}, so this may be a later season"),
                    false,
                ));
            }
        }
    }

    // Refused for want of a longer list, which has come: the show's again.
    for (file, _) in found.iter().filter(|(file, to)| file.refused && to.is_ok()) {
        matched(conn, &[file.id], title_id, file.confidence, Some("placed when the show's list grew"))?;
    }
    for (file, to) in &found {
        if let Ok((season, first, last)) = *to {
            conn.prepare_cached(
                "UPDATE media_files
                    SET counted_from = COALESCE(counted_from,
                            json_object('season', parsed_season, 'episode', parsed_episode,
                                        'episode_last', parsed_episode_last)),
                        parsed_season = ?2, parsed_episode = ?3, parsed_episode_last = ?4
                  WHERE id = ?1",
            )?
            .execute(params![file.id, season, first, (last > first).then_some(last)])?;
            done.placed.push(file.id);
        }
    }
    for (file, to) in &found {
        let Err((why, newer_list)) = to else { continue };
        // Still refused, for the same reason: nothing to write.
        if file.refused {
            continue;
        }
        let what = if file.episode.is_some() { SEASON_UNKNOWN } else { EPISODE_UNKNOWN };
        let reason = format!("{what}: {why}");
        if file.by_hand {
            // The person chose the show; held, so the matcher does not choose
            // another. Only the season is asked for.
            unlinked(conn, &[file.id], &reason)?;
        } else if list.is_empty() || (*newer_list && when == When::Scan) {
            failed(conn, &[file.id], &reason)?;
        } else {
            refused(conn, &[file.id], file.confidence, &reason)?;
            if *newer_list {
                conn.execute(
                    "UPDATE media_files SET waiting_for = ?2 WHERE id = ?1",
                    [file.id, title_id],
                )?;
            }
        }
        // It waits as the number it is, with no season: what it was split into is
        // no place, and must not be offered as one. Kept, for a longer list.
        if let Some((season, episode)) = file.split {
            conn.execute(
                "UPDATE media_files
                    SET counted_from = json_object('season', ?2, 'episode', ?3, 'episode_last', ?4),
                        parsed_season = NULL, parsed_episode = ?5, parsed_episode_last = NULL
                  WHERE id = ?1",
                params![file.id, season, episode, file.last, file.episode],
            )?;
        }
        done.waiting.push(file.id);
    }
    Ok(())
}

/// Those of `found` that only a run of numbers calls episodes, in a folder where
/// the names do not bear it out ([`bears_out`]). Not where a person chose the
/// show, nor where files of the folder have their places on it already.
fn not_borne_out(
    conn: &Connection,
    title_id: i64,
    found: &[(&File, Counted)],
    called: &BTreeMap<i64, Vec<(i64, String)>>,
) -> rusqlite::Result<Vec<i64>> {
    let mut folders: BTreeMap<&str, Vec<(&File, i64, i64)>> = BTreeMap::new();
    for (file, to) in found {
        if let (true, false, Ok((season, first, _))) = (file.numbered, file.by_hand, to) {
            folders.entry(&file.parent_dir).or_default().push((file, *season, *first));
        }
    }
    let mut unlike = Vec::new();
    for (dir, files) in folders {
        let places: Vec<_> = files.iter().map(|(f, s, e)| (f.file_name.as_str(), *s, *e)).collect();
        if bears_out(&places, called) {
            continue;
        }
        let settled: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM media_files
                             WHERE title_id = ?1 AND parent_dir = ?2 AND match_status = 'matched'
                               AND parsed_season IS NOT NULL AND parsed_episode IS NOT NULL)",
            params![title_id, dir],
            |r| r.get(0),
        )?;
        if !settled {
            unlike.extend(files.iter().map(|(f, ..)| f.id));
        }
    }
    Ok(unlike)
}

/// Whether the place this file has now is only its bare number split in two,
/// and not one the show's list has: what [`settle`] would not leave there.
pub fn only_a_split(conn: &Connection, id: i64) -> rusqlite::Result<bool> {
    let mut stmt = conn.prepare_cached(
        "SELECT m.file_name, COALESCE(m.parsed_title, ''), COALESCE(t.title, ''),
                COALESCE(t.english_title, ''), m.parsed_season, m.parsed_episode,
                m.parsed_season > 0 AND EXISTS (SELECT 1 FROM episodes e
                    WHERE e.title_id = t.id AND e.season = m.parsed_season
                      AND e.episode = m.parsed_episode)
           FROM media_files m LEFT JOIN titles t ON t.id = m.title_id
          WHERE m.id = ?1 AND m.parsed_season IS NOT NULL AND m.parsed_episode IS NOT NULL",
    )?;
    let mut rows = stmt.query([id])?;
    let Some(r) = rows.next()? else { return Ok(false) };
    let text = |i| r.get::<_, String>(i);
    let titles = [text(1)?, text(2)?, text(3)?];
    let split = split_number(&text(0)?, &titles.each_ref().map(String::as_str), r.get(4)?, r.get(5)?);
    Ok(split.is_some() && !r.get::<_, bool>(6)?)
}

/// The names' own numbers back, for files counted here: they are about to be
/// linked, perhaps to a show with other seasons.
pub fn uncount(conn: &mut Connection, ids: &[i64]) -> rusqlite::Result<usize> {
    update(
        conn,
        &format!("UPDATE media_files SET {NAME_NUMBERS_BACK} WHERE id = ?1 AND counted_from IS NOT NULL"),
        ids,
        |id| vec![Box::new(id)],
    )
}

/// The names of the folders between the library's own and the file.
fn folders_below<'a>(dir: &'a str, root: &str) -> Vec<&'a str> {
    let split = |p: &'a str| p.split(['/', '\\']).filter(|s| !s.is_empty()).collect::<Vec<_>>();
    let above = root.split(['/', '\\']).filter(|s| !s.is_empty()).count();
    split(dir).into_iter().skip(above).collect()
}

/// [`settle`] at the end of a scan: libraries from before this rule, and files
/// whose show got its episode list since. What was watched comes back with the
/// place ([`settle_files`]).
pub fn settle_after_scan(conn: &mut Connection) -> rusqlite::Result<Settled> {
    let done = settle(conn, None, When::Scan)?;
    if done != Settled::default() {
        crate::log!(
            "scan: files with no season or no episode in their name: {} placed, {} not",
            done.placed.len(),
            done.waiting.len()
        );
    }
    let again = super::reask_what_old_rules_read(conn, &done.waiting)?;
    if again > 0 {
        crate::log!("scan: {again} of them read again by the new rules");
    }
    Ok(done)
}

#[cfg(test)]
#[path = "counting_tests.rs"]
mod tests;
