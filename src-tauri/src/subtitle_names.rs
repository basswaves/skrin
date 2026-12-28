//! What a subtitle file's name says: whether it begins with a film's name,
//! which episode it is for, its language, and whether it is the forced lines
//! or for the deaf and hard of hearing. Names only, no disk; which files are
//! asked about is `subtitle_files.rs`.
//!
//! Guessing is the danger here: `No.Way.Out` is not Norwegian, `Film.vi` is
//! Vietnamese and `Film VI` another film. Where a name can be read two ways
//! it is read as saying nothing.

use std::collections::BTreeSet;

/// One word of a name, and the mark in front of it.
struct Word<'a> {
    text: &'a str,
    lower: String,
    before: Option<char>,
}

fn words(name: &str) -> Vec<Word<'_>> {
    let mut out = Vec::new();
    let mut start: Option<usize> = None;
    let mut mark = None;
    let mut push = |from: usize, to: usize, before| {
        out.push(Word { text: &name[from..to], lower: name[from..to].to_lowercase(), before });
    };
    for (at, c) in name.char_indices() {
        if c.is_alphanumeric() {
            start.get_or_insert(at);
            continue;
        }
        if let Some(from) = start.take() {
            push(from, at, mark);
        }
        mark = Some(c);
    }
    if let Some(from) = start {
        push(from, name.len(), mark);
    }
    out
}

/// Only the letters and digits of a name, in lower case: what two names are
/// compared by, so `7. 1` is `7.1`.
pub(crate) fn key(name: &str) -> String {
    name.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

/// Where in `name` its letters and digits have spelled out `film_key`, which
/// they begin with; None when they do not.
fn end_of(film_key: &str, name: &str) -> Option<usize> {
    let mut left = film_key;
    for (at, c) in name.char_indices().filter(|(_, c)| c.is_alphanumeric()) {
        for lower in c.to_lowercase() {
            left = left.strip_prefix(lower)?;
        }
        if left.is_empty() {
            return Some(at + c.len_utf8());
        }
    }
    None
}

/// What follows the film's name in a subtitle file's (`.en.forced`), or None
/// when the file is not named after the film. `Alien` does not begin `Aliens`,
/// nor `Show 1` `Show 10`; and what comes next must not make it another film
/// in a row: a number, a Roman numeral, "part".
pub(crate) fn after_film<'a>(film: &str, name: &'a str) -> Option<&'a str> {
    let film_key = key(film);
    if film_key.is_empty() {
        return None;
    }
    let rest = &name[end_of(&film_key, name)?..];
    let mut next = rest.chars();
    match next.next() {
        Some(c) if c.is_alphanumeric() => return None,
        // `Ocean` and `Ocean's Eleven`.
        Some('\'' | '\u{2019}') if next.next().is_some_and(char::is_alphanumeric) => return None,
        _ => {}
    }
    if names_a_sequel(film, &words(rest)) {
        return None;
    }
    // `Show` and `Show S01E02`.
    match (episode_in(rest), episode_in(film)) {
        (Some(theirs), own) if own.as_ref().is_none_or(|o| !o.same(&theirs)) => None,
        _ => Some(rest),
    }
}

fn is_number(word: &str) -> bool {
    !word.is_empty() && word.bytes().all(|b| b.is_ascii_digit())
}

/// One to thirty-nine, as films in a row are counted.
fn is_roman(word: &str) -> bool {
    let units = word.trim_start_matches('x');
    word.len() - units.len() <= 3
        && !word.is_empty()
        && ["", "i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix"].contains(&units)
}

fn names_a_sequel(film: &str, rest: &[Word]) -> bool {
    let Some(first) = rest.first() else { return false };
    let word = first.lower.as_str();
    // Vietnamese and six: the language only as a tag is written, and beside a
    // film whose own name shows that small letters are meant.
    if first.text == "vi"
        && matches!(first.before, Some('.' | '_'))
        && rest[1..].iter().all(|w| is_mark(&w.lower))
        && film.chars().any(|c| c.is_uppercase() || c.is_ascii_digit())
    {
        return false;
    }
    let counted = |w: &str| is_number(w) || is_roman(w);
    let glued = |start: &str| word.strip_prefix(start).is_some_and(is_number);
    counted(word)
        || word == "part"
        || ["e", "ep", "part", "pt", "vol"].into_iter().any(glued)
        || (["pt", "vol", "volume", "chapter", "episode"].contains(&word)
            && rest.get(1).is_some_and(|w| counted(&w.lower)))
}

// ---- episodes ----------------------------------------------------------------------

/// The episode or episodes a name is for: `S01E02`, `S01E01E02`, `1x02`.
#[derive(Debug, PartialEq)]
pub(crate) struct Episode {
    season: u32,
    /// Every number, a range filled in: a double episode's subtitles run
    /// through both, and fit neither alone.
    numbers: BTreeSet<u32>,
    /// The show, as the name writes it in front of the number.
    pub(crate) show: String,
    /// Where the number ends in the name.
    pub(crate) end: usize,
}

impl Episode {
    pub(crate) fn same(&self, other: &Episode) -> bool {
        self.season == other.season && self.numbers == other.numbers
    }
}

/// Reads digits at `at`: their value and where they end.
fn digits(b: &[u8], at: usize, most: usize) -> Option<(u32, usize)> {
    let count = b[at.min(b.len())..].iter().take_while(|c| c.is_ascii_digit()).count();
    if count == 0 || count > most {
        return None;
    }
    let value = std::str::from_utf8(&b[at..at + count]).ok()?.parse().ok()?;
    Some((value, at + count))
}

/// `at`, past one space or mark if there is one.
fn past_mark(b: &[u8], at: usize) -> usize {
    at + usize::from(matches!(b.get(at), Some(b' ' | b'.' | b'_' | b'-')))
}

/// `E02`, `ep02` at `at`.
fn e_number(b: &[u8], at: usize) -> Option<(u32, usize)> {
    if b.get(at) != Some(&b'e') {
        return None;
    }
    digits(b, at + 1 + usize::from(b.get(at + 1) == Some(&b'p')), 3)
}

pub(crate) fn episode_in(name: &str) -> Option<Episode> {
    // Same length as the name, so a place in one is a place in the other.
    let lower = name.to_ascii_lowercase();
    let b = lower.as_bytes();
    let starts_word = |at: usize| !name[..at].chars().next_back().is_some_and(char::is_alphanumeric);
    let ends_word = |at: usize| !name[at..].chars().next().is_some_and(char::is_alphanumeric);
    (0..b.len()).filter(|&at| name.is_char_boundary(at) && starts_word(at)).find_map(|start| {
        let (season, first, mut end, crossed) = if b[start] == b's' {
            let (season, at) = digits(b, start + 1, 2)?;
            let (first, end) = e_number(b, past_mark(b, at))?;
            (season, first, end, false)
        } else {
            let (season, at) = digits(b, start, 2)?;
            if b.get(at) != Some(&b'x') {
                return None;
            }
            let (first, end) = digits(b, at + 1, 3).filter(|&(_, end)| end - at > 2 && ends_word(end))?;
            (season, first, end, true)
        };
        let mut numbers = BTreeSet::from([first]);
        let mut last = first;
        loop {
            let dash = b.get(end) == Some(&b'-');
            let next = past_mark(b, end);
            // `E01E02`, `E01-E03`; `E01-03`, but not `E01-720p`; `1x01-1x02`.
            let found = if crossed {
                let bare = dash.then(|| digits(b, next, 3)).flatten();
                match bare {
                    Some((s, at)) if s == season && b.get(at) == Some(&b'x') => digits(b, at + 1, 3),
                    other => other,
                }
                .filter(|&(_, at)| ends_word(at))
            } else {
                e_number(b, next)
                    .or_else(|| if dash { digits(b, next, 3).filter(|&(_, at)| ends_word(at)) } else { None })
            };
            let Some((number, at)) = found.filter(|&(n, _)| n > last && n - last < 100) else { break };
            numbers.extend(if dash { last + 1..=number } else { number..=number });
            (last, end) = (number, at);
        }
        Some(Episode { season, numbers, show: key(&name[..start]), end })
    })
}

// ---- language and marks -------------------------------------------------------------

/// What a name says about the subtitles in the file.
#[derive(Debug, Default, PartialEq)]
pub(crate) struct Said {
    /// As written where it is a code (`eng`, `pt-br`); else its short code.
    pub(crate) language: Option<String>,
    pub(crate) forced: bool,
    /// "sdh", "cc", or "hi" after a language ("hi" alone is Hindi).
    pub(crate) hearing_impaired: bool,
}

/// The languages subtitles come in: the short code, then the long codes and
/// the names, in English and in the language itself.
const LANGUAGES: &[(&str, &str)] = &[
    ("af", "afr afrikaans"),
    ("ar", "ara arabic العربية"),
    ("az", "aze azerbaijani"),
    ("be", "bel belarusian беларуская"),
    ("bg", "bul bulgarian български"),
    ("bn", "ben bengali bangla"),
    ("bs", "bos bosnian bosanski"),
    ("ca", "cat catalan català"),
    ("cs", "cze ces czech čeština cestina česky cesky"),
    ("cy", "wel cym welsh cymraeg"),
    ("da", "dan danish dansk"),
    ("de", "ger deu german deutsch"),
    ("el", "gre ell greek ελληνικά"),
    ("en", "eng english"),
    ("es", "spa spanish español espanol castellano castilian"),
    ("et", "est estonian eesti"),
    ("eu", "baq eus basque euskara"),
    ("fa", "per fas persian farsi"),
    ("fi", "fin finnish suomi"),
    ("fr", "fre fra french français francais"),
    ("ga", "gle irish gaeilge"),
    ("gl", "glg galician galego"),
    ("gu", "guj gujarati"),
    ("he", "heb hebrew עברית"),
    ("hi", "hin hindi"),
    ("hr", "hrv croatian hrvatski"),
    ("hu", "hun hungarian magyar"),
    ("hy", "arm hye armenian"),
    ("id", "ind indonesian indonesia"),
    ("is", "ice isl icelandic íslenska islenska"),
    ("it", "ita italian italiano"),
    ("ja", "jpn japanese 日本語"),
    ("ka", "geo kat georgian"),
    ("kk", "kaz kazakh"),
    ("km", "khm khmer"),
    ("kn", "kan kannada"),
    ("ko", "kor korean 한국어"),
    ("lt", "lit lithuanian lietuvių"),
    ("lv", "lav latvian latviešu"),
    ("mk", "mac mkd macedonian македонски"),
    ("ml", "mal malayalam"),
    ("mn", "mon mongolian"),
    ("mr", "mar marathi"),
    ("ms", "may msa malay melayu"),
    ("my", "bur mya burmese"),
    ("nb", "nob bokmål bokmal"),
    ("ne", "nep nepali"),
    ("nl", "dut nld dutch nederlands flemish vlaams"),
    ("nn", "nno nynorsk"),
    ("no", "nor norwegian norsk"),
    ("pa", "pan punjabi"),
    ("pl", "pol polish polski"),
    ("pt", "por portuguese português portugues"),
    ("pt-BR", "pob brazilian brasileiro"),
    ("ro", "rum ron romanian română romana"),
    ("ru", "rus russian русский"),
    ("si", "sin sinhala sinhalese"),
    ("sk", "slo slk slovak slovenčina slovencina"),
    ("sl", "slv slovenian slovene slovenščina slovenscina"),
    ("sq", "alb sqi albanian shqip"),
    ("sr", "srp serbian srpski српски"),
    ("sv", "swe swedish svenska"),
    ("sw", "swa swahili"),
    ("ta", "tam tamil"),
    ("te", "tel telugu"),
    ("th", "tha thai ไทย"),
    ("tl", "tgl fil tagalog filipino"),
    ("tr", "tur turkish türkçe turkce"),
    ("uk", "ukr ukrainian українська"),
    ("ur", "urd urdu"),
    ("vi", "vie vietnamese"),
    ("zh", "chi zho chinese mandarin 中文"),
    ("zh-Hans", "chs 简体"),
    ("zh-Hant", "cht 繁體"),
];

/// Codes that are ordinary words, most of them English: `Do.It`, `Tin.Can`,
/// `No.Way`. At the end of a name they count as a language only where it is
/// plain that the title is over.
const ALSO_WORDS: &[&str] = &[
    "be", "ben", "cat", "da", "dan", "de", "el", "est", "fin", "he", "hi", "ice", "id", "is", "it",
    "kat", "la", "mac", "mal", "mar", "may", "mon", "my", "no", "pan", "per", "rum", "si", "sin",
    "slo", "ta", "tam", "tel", "te", "tur",
];

/// Words for a kind of the language: which country's, which script.
const REGIONS: &[&str] = &[
    "419", "america", "american", "au", "br", "brasil", "brazil", "brazilian", "british", "canada",
    "canadian", "castilian", "cn", "es", "euro", "europe", "european", "france", "gb", "hans", "hant",
    "hk", "iberian", "latam", "latin", "latino", "latinoamérica", "latinoamerica", "mexican", "mexico",
    "mx", "parisian", "portugal", "sim", "simplified", "spain", "tra", "trad", "traditional", "tw", "uk",
    "us", "usa",
];

fn is_mark(word: &str) -> bool {
    const MARKS: &[&str] = &[
        "forced", "foreign", "parts", "only", "sdh", "cc", "hearing", "impaired", "full", "default",
        "regular", "normal", "sub", "subs", "subtitle", "subtitles", "caption", "captions",
    ];
    MARKS.contains(&word)
}

#[derive(Clone, Copy, PartialEq)]
enum Spelled {
    Code,
    Name,
}

fn language_of(word: &str) -> Option<(&'static str, Spelled)> {
    LANGUAGES.iter().find_map(|&(code, more)| {
        if word == code || more.split(' ').any(|w| w == word) {
            let short = word.is_ascii() && word.len() <= 3;
            return Some((code, if short { Spelled::Code } else { Spelled::Name }));
        }
        None
    })
}

/// The language with its country or script, where one of the words says so.
fn with_region(code: &str, words: &[&Word]) -> String {
    let says = |any: &[&str]| words.iter().any(|w| any.contains(&w.lower.as_str()));
    match code {
        "pt" if says(&["br", "brasil", "brazil", "brazilian"]) => "pt-BR",
        "es" if says(&["419", "latam", "latin", "latino", "latinoamérica", "latinoamerica"]) => "es-419",
        "fr" if says(&["canada", "canadian"]) => "fr-CA",
        "zh" if says(&["simplified", "hans", "sim", "cn"]) => "zh-Hans",
        "zh" if says(&["traditional", "hant", "tra", "trad", "tw", "hk"]) => "zh-Hant",
        code => code,
    }
    .to_string()
}

/// `pt-br`, `es-419`, `pt_BR`: a code with its region, as the last two words.
fn code_and_region(words: &[&Word]) -> Option<String> {
    let [.., code, region] = words else { return None };
    let (_, Spelled::Code) = language_of(&code.lower)? else { return None };
    let r = region.lower.as_str();
    let two_letters = r.len() == 2 && r.bytes().all(|b| b.is_ascii_lowercase());
    let known = REGIONS.contains(&r);
    let joined = match region.before {
        Some('-') => two_letters || known,
        Some('_') => known || (two_letters && region.text != r && code.text == code.lower),
        _ => false,
    };
    joined.then(|| match r {
        _ if two_letters => format!("{}-{r}", code.lower),
        _ => with_region(language_of(&code.lower).map_or("", |l| l.0), &[region]),
    })
}

/// Whether a code at the end of `before` may be a word of a title instead.
fn may_be_a_word(code: &Word, before: &[&Word]) -> bool {
    if before.is_empty() || matches!(code.before, Some('[' | '(')) {
        return false;
    }
    let mut letters = code.text.chars();
    let titled = letters.next().is_some_and(char::is_uppercase) && letters.all(char::is_lowercase);
    // After `1080p` or `x264` no title goes on.
    let title_over = before.iter().any(|w| w.lower.bytes().any(|b| b.is_ascii_digit()));
    titled || (ALSO_WORDS.contains(&code.lower.as_str()) && !title_over)
}

fn language_in(all: &[&Word]) -> Option<String> {
    if let Some(tag) = code_and_region(all) {
        return Some(tag);
    }
    let regions = all
        .iter()
        .rev()
        .take_while(|w| REGIONS.contains(&w.lower.as_str()) && language_of(&w.lower).is_none())
        .count();
    let (last, before) = all[..all.len() - regions].split_last()?;
    match language_of(&last.lower) {
        Some((code, Spelled::Name)) => return Some(with_region(code, all)),
        Some((code, Spelled::Code)) if !may_be_a_word(last, before) => {
            let with = with_region(code, &all[all.len() - regions..]);
            return Some(if with == code { last.lower.clone() } else { with });
        }
        _ => {}
    }
    // A name spelled out further in (`English.GRP`), when it is the only one.
    let named: BTreeSet<&str> = all
        .iter()
        .filter_map(|w| language_of(&w.lower).filter(|l| l.1 == Spelled::Name).map(|l| l.0))
        .collect();
    match named.iter().collect::<Vec<_>>()[..] {
        [code] => Some(with_region(code, all)),
        _ => None,
    }
}

fn said_by(all: &[Word]) -> Said {
    let has = |any: &[&str]| all.iter().any(|w| any.contains(&w.lower.as_str()));
    let mut said = Said {
        language: None,
        forced: has(&["forced", "foreign"]),
        hearing_impaired: has(&["sdh", "cc", "hearing"]),
    };
    let mut rest: Vec<&Word> = all.iter().filter(|w| !is_mark(&w.lower) && !is_number(&w.lower) || w.lower == "419").collect();
    if let [.., before, last] = rest[..] {
        // `Film.en.hi`: for the hard of hearing, not Hindi.
        if last.lower == "hi" && language_of(&before.lower).is_some() {
            said.hearing_impaired = true;
            rest.pop();
        }
    }
    said.language = language_in(&rest);
    said
}

/// What the words after the film's name, or a whole name, say.
pub(crate) fn said(rest: &str) -> Said {
    said_by(&words(rest))
}

/// What a name says when nothing in it is the film's: a file a person opened by
/// hand. `da`, `de` and `el` are words too, but seldom a title's last one: after
/// a dot and in lower case at the end, each is the language.
pub(crate) fn said_alone(name: &str) -> Said {
    let mut found = said(name);
    if found.language.is_none() {
        found.language = words(name)
            .iter()
            .rev()
            .find(|w| !is_mark(&w.lower) && !is_number(&w.lower))
            .filter(|w| w.before == Some('.') && matches!(w.text, "da" | "de" | "el"))
            .map(|w| w.lower.clone());
    }
    found
}

/// A name that is only a language and what goes with it: `2_English`, `eng`,
/// `English [SDH]`, `Brazilian Portuguese`. Any other word: None, since the
/// file may be another film's. A name with no language in it (`2`, `forced`)
/// is answered with none.
pub(crate) fn only_a_language(name: &str) -> Option<Said> {
    let all = words(name);
    let fits = |w: &Word| {
        let l = w.lower.as_str();
        (is_number(l) && l.len() <= 3)
            || is_mark(l)
            || REGIONS.contains(&l)
            || language_of(l).is_some()
            || (w.before == Some('-') && l.len() == 2 && l.is_ascii())
    };
    if all.is_empty() || !all.iter().all(fits) {
        return None;
    }
    let said = said_by(&all);
    // Words of language and region, and none of them read as one: two
    // languages, or a word that only looked like one.
    let speaks = all.iter().any(|w| !is_mark(&w.lower) && !is_number(&w.lower));
    let names: BTreeSet<&str> = all
        .iter()
        .filter_map(|w| language_of(&w.lower).filter(|l| l.1 == Spelled::Name))
        .map(|l| if l.0 == "pt-BR" { "pt" } else { l.0 })
        .collect();
    (names.len() <= 1 && speaks == said.language.is_some()).then_some(said)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn language(rest: &str) -> Option<String> {
        said(rest).language
    }

    #[test]
    fn a_name_belongs_to_the_film_it_begins_with() {
        let yes = [
            ("Film", "Film", ""),
            ("Film", "film.en", ".en"),
            ("A Film 7.1-GRP", "A_Film_7. 1-GRP.no", ".no"),
            ("Blåbær", "Blå bær.nb", ".nb"),
            ("Film (2020)", "Film.2020.1080p.WEB.en", ".1080p.WEB.en"),
            ("Show 1", "Show 1 [eng]", " [eng]"),
            ("Show.S01E01", "Show.S01E01.Pilot.en", ".Pilot.en"),
        ];
        for (film, name, rest) in yes {
            assert_eq!(after_film(film, name), Some(rest), "{film} / {name}");
        }
        let no = [
            ("Show 1", "Show 10.en"),
            ("Alien", "Aliens.en"),
            ("Up", "Superman.en"),
            ("Up", "Upside.en"),
            ("Ocean", "Ocean's Eleven"),
            ("Film", "Film II.en"),
            ("Film", "Film.IX"),
            ("Film", "Film VI.en"),
            ("Film", "Film 2.en"),
            ("Film", "Film Part 2.en"),
            ("Film", "Film.Part.Two"),
            ("Film", "Film part2"),
            ("Film", "Film Vol. 2.en"),
            ("Film", "en_Film"),
            ("Show", "Show.S01E02.en"),
            ("Show.S01E01", "Show.S01E01E02.en"),
            ("Show.S01E01", "Show.S01E01-E02.en"),
            ("---", "Film"),
        ];
        for (film, name) in no {
            assert_eq!(after_film(film, name), None, "{film} / {name}");
        }
    }

    #[test]
    fn vietnamese_is_not_the_sixth_film() {
        assert!(after_film("Film", "Film.vi").is_some());
        assert!(after_film("film.2020", "film.2020.vi.forced").is_some());
        assert!(after_film("Film", "Film.VI").is_none());
        assert!(after_film("Film", "Film vi").is_none());
        assert!(after_film("film", "film.vi").is_none(), "cannot be told apart");
        assert!(after_film("Film", "Film.vi.the.return").is_none());
        assert_eq!(language(".vi").as_deref(), Some("vi"));
    }

    #[test]
    fn episodes_are_read_as_they_are_written() {
        let read = |name: &str| episode_in(name).map(|e| (e.season, e.numbers.into_iter().collect::<Vec<_>>()));
        assert_eq!(read("Show.S01E02.1080p"), Some((1, vec![2])));
        assert_eq!(read("show s1 e2"), Some((1, vec![2])));
        assert_eq!(read("Show - 1x02 - Name"), Some((1, vec![2])));
        assert_eq!(read("Show 1x01-1x02"), Some((1, vec![1, 2])));
        assert_eq!(read("Show 1x01-02"), Some((1, vec![1, 2])));
        assert_eq!(read("Show.S01E01E02"), Some((1, vec![1, 2])));
        assert_eq!(read("Show.S01E01-E03"), Some((1, vec![1, 2, 3])));
        assert_eq!(read("Show.S01E01-03.x"), Some((1, vec![1, 2, 3])));
        assert_eq!(read("Show.S01E05-720p"), Some((1, vec![5])));
        assert_eq!(read("Show.S01E05.10bit"), Some((1, vec![5])));
        assert_eq!(read("Film 1920x1080"), None);
        assert_eq!(read("Film 16x9"), None);
        assert_eq!(read("Film.2020.x264"), None);
        assert_eq!(read("Blåbær.S02E03"), Some((2, vec![3])));
        assert_eq!(episode_in("The Show.S01E02").unwrap().show, "theshow");
    }

    #[test]
    fn languages_are_read_from_the_end_and_names_before_codes() {
        let read = [
            (".en", "en"),
            (".eng.SDH", "eng"),
            (".pt-br", "pt-br"),
            (".pt_BR", "pt-br"),
            (".nb-NO", "nb-no"),
            (".English", "en"),
            (".Norsk", "no"),
            (".Brazilian.Portuguese", "pt-BR"),
            (".Spanish (Latin America)", "es-419"),
            (".chi_sim", "zh-Hans"),
            (".1080p.WEB.no", "no"),
            (".Pilot.en", "en"),
            (".English.GRP", "en"),
            (".en.2", "en"),
            ("[no]", "no"),
        ];
        for (rest, wanted) in read {
            assert_eq!(language(rest).as_deref(), Some(wanted), "{rest}");
        }
    }

    #[test]
    fn a_word_of_a_title_is_no_language() {
        for rest in ["", ".No.Way.Out", ".Do.It", ".do.it", ".x264-GRP", ".DTS", ".web", ".Tin.Can", ".Yes.And.No"] {
            assert_eq!(language(rest), None, "{rest}");
        }
    }

    #[test]
    fn the_marks_are_read() {
        let of = |rest: &str| {
            let s = said(rest);
            (s.language.unwrap_or_default(), s.forced, s.hearing_impaired)
        };
        assert_eq!(of(".en.forced"), ("en".into(), true, false));
        assert_eq!(of(".forced.en"), ("en".into(), true, false));
        assert_eq!(of(".en.hi"), ("en".into(), false, true));
        assert_eq!(of(".hi"), ("hi".into(), false, false));
        assert_eq!(of(".English [SDH]"), ("en".into(), false, true));
        assert_eq!(of(".en.cc"), ("en".into(), false, true));
    }

    #[test]
    fn only_a_language_and_what_goes_with_it() {
        let read = |name: &str| only_a_language(name).map(|s| s.language);
        for (name, wanted) in [
            ("2_English", "en"),
            ("eng", "eng"),
            ("English [SDH]", "en"),
            ("Brazilian Portuguese", "pt-BR"),
            ("Latin American Spanish", "es-419"),
            ("3_English,SDH", "en"),
            ("No", "no"),
            ("pt-br", "pt-br"),
            ("English (US)", "en"),
            ("Chinese (Traditional)", "zh-Hant"),
        ] {
            assert_eq!(read(name), Some(Some(wanted.into())), "{name}");
        }
        assert_eq!(read("2"), Some(None));
        assert_eq!(read("Forced"), Some(None));
        for name in ["No.Way.Out", "The English Patient", "English French", "1917", "us", "Film", "", "---"] {
            assert_eq!(read(name), None, "{name}");
        }
    }
}
