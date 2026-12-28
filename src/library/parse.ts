/**
 * Filename → structured guess, using guessit-js.
 *
 * The hard case this exists to solve is files that do NOT follow
 * `Show - S01E01.mkv`. A very common real-world shape is a junk filename
 * inside a well-named folder:
 *
 *     Blade Runner 2049 (2017)/1080p.BluRay.x264-GROUP.mkv
 *
 * Parsing the filename alone yields no usable title there, while the parent
 * directory has everything. So we parse both and pick the better result,
 * rather than trusting either blindly.
 *
 * Nothing here talks to TMDB. This stage only extracts what the *file* claims
 * to be; deciding which real title that corresponds to is the matching stage
 * (Phase 2), and keeping them separate means matching can be re-run and
 * improved without touching the filesystem again.
 */
import type { LibraryKind, LibraryRoot, MediaFile, ParseResultPayload } from './api';
import { normaliseTitle } from '../metadata/score';
import {
  baseName,
  comparablePath,
  isSeasonFolder,
  numberedStart,
  parentInside,
  parentOf,
  rootForPath,
  seasonFolderOnly,
  seasonOfFolder,
} from './folderNames';
import type { ShowSign } from './showSigns';

export { isSeasonFolder };

/**
 * guessit-js, loaded on demand.
 *
 * It is ~390 kB of the bundle — the largest single thing in it — and it runs
 * only during a scan. Imported at module scope it was parsed at every launch,
 * on the startup path, for code that a browsing session may never touch.
 *
 * `parseMediaFile` stays **synchronous** so the batch `.map()` in `pipeline.ts`
 * does not have to become a sequence of awaits; callers load the module once up
 * front with `initParser`.
 */
type GuessitFn = typeof import('guessit-js').guessit;
let guessit: GuessitFn | null = null;

/**
 * Load the parser. Idempotent, and cheap after the first call — call it before
 * any batch rather than guarding every file.
 */
export async function initParser(): Promise<void> {
  if (guessit) return;
  guessit = (await import('guessit-js')).guessit;
}

/**
 * guessit's raw answer for one name, for reading its release tags (`source`,
 * `other`, `edition`…) rather than a title. `{}` when it throws — a name the
 * parser chokes on has no tags worth reading. Needs {@link initParser}.
 */
export function rawGuess(name: string): Record<string, unknown> {
  if (!guessit) {
    throw new Error('parser not loaded: call initParser() before rawGuess()');
  }
  try {
    return guessit(name, { type: 'movie' }) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Tokens that mean a "title" is really just release metadata. */
const TECHNICAL_TOKENS = new Set([
  'bluray',
  'blu-ray',
  'bdrip',
  'brrip',
  'dvdrip',
  'webrip',
  'web-dl',
  'webdl',
  'hdtv',
  'remux',
  'x264',
  'x265',
  'h264',
  'h265',
  'hevc',
  'avc',
  'xvid',
  'divx',
  '1080p',
  '720p',
  '2160p',
  '480p',
  '4k',
  'uhd',
  'hdr',
  'sdr',
  'dts',
  'ac3',
  'aac',
  'truehd',
  'atmos',
  'video',
  'movie',
  'film',
  'untitled',
  'main',
  'feature',
  'title',
]);

export interface Guess {
  title: string | null;
  year: number | null;
  season: number | null;
  episode: number | null;
  /**
   * The last episode a multi-episode file covers — `S01E01E02` is episodes 1
   * and 2 — or null for a file holding one. Only the first used to be kept,
   * so E02 showed as missing from a season that had it.
   */
  episodeLast: number | null;
  /**
   * `dated`: an episode known by its date (`Show 2023-01-15`) in a TV folder.
   * `named`: one with only its own name (`Show/The Long Name`), no number at all.
   * `numbered`: in a Movies folder, said to be a show's by a run of numbers and
   * nothing else. A film collection has those too, so its show's list must have
   * the name (`lifecycle/counting.rs`).
   */
  kind: 'movie' | 'episode' | 'dated' | 'named' | 'numbered' | null;
  raw: Record<string, unknown>;
}

/** What is known from a name that says nothing, or was not asked. */
const NO_GUESS: Guess = {
  title: null,
  year: null,
  season: null,
  episode: null,
  episodeLast: null,
  kind: null,
  raw: {},
};

/** The highest of several episode numbers, or null when there are not several. */
function lastOf(value: unknown): number | null {
  if (!Array.isArray(value)) return null;
  const numbers = value.filter((n): n is number => typeof n === 'number');
  return numbers.length > 1 ? Math.max(...numbers) : null;
}

function firstOf<T>(value: T | T[] | undefined | null): T | null {
  if (value === undefined || value === null) return null;
  return Array.isArray(value) ? (value.length > 0 ? value[0] : null) : value;
}

/** Last parser failure, surfaced in the UI instead of being swallowed. */
export let lastParseError: string | null = null;

export function clearParseError() {
  lastParseError = null;
}

/**
 * Note a failure that happened somewhere else — the parse worker's own copy of
 * this module is the one that saw it, and the page reports what it is told.
 */
export function recordParseError(message: string) {
  lastParseError = message;
}

/**
 * `Film 2017 (2017)`: guessit takes the bracketed year and leaves the bare one
 * in the title, which then matched nothing ("Film 2017" is not a film). A
 * title that is only that number ("1917", "2012") keeps it.
 */
function withoutYear(title: string, year: number | null): string {
  if (year === null) return title;
  const cut = title.replace(new RegExp(`[\\s.]+${year}$`), '').trim();
  return cut || title;
}

/**
 * A film's title, with the pieces guessit moves into fields of their own put
 * back. `Dune.Part.Two.2024` is `{title: "Dune", part: 2}` — searched as
 * "Dune" it matched "The Dune" (2025). `F1 (2025)` is `{film: 1}` with no title
 * at all. `Spider-Man - Across the Spider-Verse` is "Spider-Man" with the rest
 * as an `alternative_title`; the whole name is kept, and the matcher searches
 * the part before " - " as well. A number of a CD (`cd`) is not part of the
 * title and stays out.
 */
function filmTitle(input: string, raw: Record<string, unknown>): string | null {
  let title = firstOf(raw.title as string | string[] | undefined);
  if (typeof title !== 'string' || !title.trim()) {
    // `F1`, `F9`: the name starts with the film's own number. guessit also
    // reads `Film f01` as film 1, but there "Film" is the title and stays.
    const lead = /^f(\d{1,2})(?![a-z0-9])/i.exec(input);
    return typeof raw.film === 'number' && lead && Number(lead[1]) === raw.film
      ? `F${raw.film}`
      : null;
  }
  title = title.trim();
  const alt = firstOf(raw.alternative_title as string | string[] | undefined);
  if (typeof alt === 'string' && alt.trim()) {
    const words = (s: string) =>
      s
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
        .trim();
    if (words(input).includes(`${words(title)} ${words(alt)}`)) title = `${title} - ${alt.trim()}`;
  }
  const part = firstOf(raw.part as number | number[] | undefined);
  if (typeof part === 'number' && !/\bpart\b/i.test(title)) title = `${title} Part ${part}`;
  return title;
}

/**
 * `Spider-Man.2002.mkv`: guessit takes a word, a hyphen and the rest at the very
 * start of a name for a release group's prefix, and reads a film called "Man" by
 * a group called "Spider" (`Ant-Man`, `Iron-Man`, `Jean-Claude` the same). A
 * title with a hyphen is far more common there than a group in front, so the two
 * halves are put back together. A group at the end (`…BluRay-GROUP`), a
 * bracketed one in front (`[GROUP] Film`) and `-sample` are not touched. A
 * scene file named after its group (`grp-film.2010.mkv` in `Film.2010…-GRP`)
 * stays as guessit read it, because its folder names that group; with no such
 * folder it becomes `grp-film`, which matches nothing rather than the wrong film.
 */
function withHyphenedTitle(
  input: string,
  raw: Record<string, unknown>,
  folder: string | null
): Record<string, unknown> {
  const group = raw.release_group;
  const title = raw.title;
  if (typeof group !== 'string' || typeof title !== 'string' || !group || !title.trim()) {
    return raw;
  }
  const escaped = group.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (folder && new RegExp(`-${escaped}(?![\\p{L}\\p{N}])`, 'iu').test(folder)) return raw;
  const firstWord = title.trim().split(/\s+/)[0];
  const lead = input.slice(0, group.length + 1 + firstWord.length);
  if (lead.toLowerCase() !== `${group}-${firstWord}`.toLowerCase()) return raw;
  const fixed: Record<string, unknown> = { ...raw, title: `${lead.slice(0, group.length)}-${title.trim()}` };
  delete fixed.release_group;
  return fixed;
}

/** `folder`: the name of the folder a file is in, when `input` is the file's name. */
function runGuessit(input: string, kind: LibraryKind, folder: string | null = null): Guess {
  // A programming error, not a bad filename: some caller started parsing
  // without loading the parser. Thrown rather than folded into `lastParseError`
  // so it stops the run loudly instead of quietly recording every file as
  // unparseable, which looks identical to a library of unrecognisable names.
  if (!guessit) {
    throw new Error('parser not loaded: call initParser() before parseMediaFile()');
  }

  let raw: Record<string, unknown>;
  try {
    // The type hint matters: without it "Show 2019" is ambiguous between a
    // movie titled with a year and a series episode.
    raw = withHyphenedTitle(
      input,
      guessit(input, { type: kind === 'movies' ? 'movie' : 'episode' }) as Record<string, unknown>,
      folder
    );
  } catch (e) {
    // Never swallow this silently — a parser that throws on every file looks
    // exactly like a parser that works and finds nothing.
    lastParseError = `${input}: ${e instanceof Error ? e.message : String(e)}`;
    return NO_GUESS;
  }

  const type = raw.type as string | undefined;
  const year = typeof raw.year === 'number' ? raw.year : null;
  const title = kind === 'movies' ? filmTitle(input, raw) : firstOf(raw.title as string | string[]);

  return {
    title: typeof title === 'string' && title.trim() ? withoutYear(title.trim(), year) : null,
    year,
    season: typeof firstOf(raw.season) === 'number' ? (firstOf(raw.season) as number) : null,
    episode: typeof firstOf(raw.episode) === 'number' ? (firstOf(raw.episode) as number) : null,
    episodeLast: lastOf(raw.episode),
    kind: type === 'movie' || type === 'episode' ? type : null,
    raw,
  };
}

/**
 * How much do we trust this guess? Used only to choose between the filename
 * and the parent directory — not as a match confidence.
 */
function scoreGuess(guess: Guess, kind: LibraryKind): number {
  if (!guess.title) return 0;

  const normalised = guess.title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  if (!normalised) return 0;

  // A "title" that is really a codec or resolution is worse than nothing,
  // because it would silently poison the TMDB query later.
  if (TECHNICAL_TOKENS.has(guess.title.toLowerCase().replace(/\s+/g, ''))) return 0;
  // Only a number: a disc's `00001`, unless a year stands beside it. `1917 (2019)`
  // and `2012.2009` are films.
  if (/^\d+$/.test(normalised) && !guess.year) return 0;

  let score = 1;
  if (guess.title.length >= 3) score += 1;
  if (guess.year) score += 2;

  if (kind === 'tv') {
    if (guess.season !== null) score += 2;
    if (guess.episode !== null) score += 2;
  }

  return score;
}

/**
 * What a folder above a season folder says the show is called, if anything. A
 * name of only digits counts here (`24`, `1923`): the file is already known to
 * be an episode, and this folder holds its seasons, so it can only be the show.
 */
function folderName(name: string, kind: LibraryKind): { title: string; year: number | null } | null {
  const guess = runGuessit(name, kind);
  if (scoreGuess(guess, kind) > 0 && guess.title) return { title: guess.title, year: guess.year };
  return /^\d+$/.test(name.trim()) ? { title: name.trim(), year: null } : null;
}

/** A title's words without the spaces between them: `Blade Runner`, `bladerunner`. */
function squished(title: string): string {
  return normaliseTitle(title).replace(/\s+/g, '');
}

/**
 * Whether a file's title and its folder's speak of one thing: the same name, or
 * a file naming only part of the folder's (`Mission Impossible - Fallout (2018)/
 * Fallout.mkv`). Only then does the folder's year say anything about the file.
 * More words on the file's side is the other way round and does not fit:
 * `Back to the Future Part II` in `Back to the Future (1985)` is another film.
 */
function fitsFolder(fileTitle: string, folderTitle: string): boolean {
  if (squished(fileTitle) === squished(folderTitle)) return true;
  const folderWords = new Set(normaliseTitle(folderTitle).split(' '));
  return normaliseTitle(fileTitle)
    .split(' ')
    .every((word) => folderWords.has(word));
}

/**
 * A file name that only looks like a title, read inside a folder that has one:
 * a disc ripper's `title_t00`, `abc123`, a release group joined to the film's
 * name (`grp-inception`, `grp inception`). Written by tools, so all in lower
 * case and without spaces, or one word before the folder's own name. Getting
 * this wrong reads a file as its folder's film, as every file was before.
 */
function isReleaseJunk(title: string, folderTitle: string): boolean {
  const t = title.trim();
  if (t.length < 2 || /^title[ _-]?t?\d+$/i.test(t)) return true;
  if (/\p{Lu}/u.test(t)) return false;
  if (/^(?:\p{L}+\d+|\d+\p{L}+)$/u.test(t)) return true;
  const folder = normaliseTitle(folderTitle);
  if (!folder) return false;
  if (!/\s/.test(t)) {
    // Without "part 2": the file may write it `partii`, or `parttwo`.
    const stem = folder.replace(/\s+part \d+$/, '').replace(/\s+/g, '');
    return /[-_]/.test(t) && squished(t).includes(stem);
  }
  const words = normaliseTitle(t).split(' ');
  return words.length === folder.split(' ').length + 1 && words.slice(1).join(' ') === folder;
}

export interface ParsedFile extends Guess {
  from: 'file' | 'parent';
  /** True when neither source produced anything usable — needs attention. */
  needsAttention: boolean;
}

/** Folders of films kept among shows: what is in them is not an episode. */
const FILMS_FOLDER = /^(?:movies?|films?|filme[rn]?|pel[ií]culas?|film og kino)$/iu;
/** An id in the file's own name says what it is (`idsInName`, metadata/nfo.ts). */
const HAS_ID = /(?:^|[^a-z0-9])(?:imdb|tmdb)(?:id)?[-=](?:tt)?\d/i;

/** The nearest folder above a file that names something: not a season's, a disc's or `1080p`. */
function showAbove(dir: string, rootPath: string): { title: string; year: number | null } | null {
  let at: string | null = comparablePath(dir) === comparablePath(rootPath) ? null : dir;
  while (at !== null) {
    const named = isSeasonFolder(baseName(at)) ? null : folderName(baseName(at), 'tv');
    if (named) return named;
    at = parentInside(at, rootPath);
  }
  return null;
}

/** Whether any folder between the library's and the file is only for films. */
function amongFilms(dir: string, rootPath: string): boolean {
  if (comparablePath(dir) === comparablePath(rootPath)) return false;
  for (let at: string | null = dir; at !== null; at = parentInside(at, rootPath)) {
    if (FILMS_FOLDER.test(baseName(at).trim())) return true;
  }
  return false;
}

/**
 * A file in a TV folder whose name has no number: `Example Show/The Long Name.mkv`,
 * or the same below `Season 1`. It was searched for as a film, or a show, called
 * "The Long Name", and there is nearly always one. The show and the season are
 * its folders', and only the show's own list can say which episode it is
 * (`by_name` in `lifecycle/counting.rs`).
 *
 * Left as it is read otherwise, because it is a film more often than not: a year
 * or an id in the name, a folder of the film's own, or a folder of films.
 */
function byNameAlone(
  file: MediaFile,
  read: Guess,
  fromFile: Guess,
  rootPath: string,
  inSeason: boolean
): Guess {
  if (read.episode !== null || read.kind === 'dated' || fromFile.season !== null) return read;
  const show = showAbove(file.parent_dir, rootPath);
  if (!show) return read;
  const own = fromFile.title;
  const same = own !== null && squished(own) === squished(show.title);
  if (inSeason) {
    return same || !own ? read : { ...read, title: show.title, year: show.year };
  }
  if (read.season !== null || fromFile.year !== null || HAS_ID.test(file.file_name)) return read;
  if (amongFilms(file.parent_dir, rootPath)) return read;

  const stem = file.file_name.replace(/\.[^.]+$/, '');
  // `Example Show - The Movie`, in the show's folder.
  const words = ` ${normaliseTitle(stem)} `;
  if (/ (?:movie|film) /.test(words) && words.includes(` ${normaliseTitle(show.title)} `)) return read;

  const { alternative_title, episode_title, episode_details } = fromFile.raw;
  const more = firstOf((alternative_title ?? episode_title) as string | string[] | undefined);
  if (!own) {
    // `Pilot`, `Final` are read as what an episode is, and are its name here.
    // Anything else without a title (`1080p.mkv`) is its folder's film.
    if (!episode_details) return read;
  } else if (same) {
    // `Example Film/Example Film.mkv`, or with what the folder says too.
    const folder = ` ${normaliseTitle(baseName(file.parent_dir))} `;
    if (typeof more !== 'string' || folder.includes(` ${normaliseTitle(more)} `)) return read;
  } else if (
    show.year !== null &&
    (fitsFolder(own, show.title) || isReleaseJunk(own, show.title))
  ) {
    return read;
  }
  return { ...read, title: show.title, year: show.year, kind: 'named' };
}

/**
 * `rootPath` is the library folder the file was found under. It bounds the
 * climb to the show folder below: never to the library folder itself or above,
 * because "TV" or "Serier" is not a show.
 *
 * `sign`: what says that a file in a Movies folder is an episode of a show
 * (`showSigns.ts`). It is then read as it would be in a TV folder.
 */
export function parseMediaFile(
  file: MediaFile,
  libraryKind: LibraryKind,
  rootPath?: string,
  sign?: ShowSign
): ParsedFile {
  const kind = sign && libraryKind === 'movies' ? 'tv' : libraryKind;
  let fromFile = runGuessit(file.file_name, kind, baseName(file.parent_dir));
  const start = kind === 'tv' ? numberedStart(file.file_name) : null;
  if (kind !== libraryKind && start && (start.strong || start.digits.startsWith('0'))) {
    // The number that said it is an episode is the episode's: `02 - 100 Miles`
    // was season 1, episodes 2 to 2. Two written together keep both.
    const both = /^\d{1,3}[-&+]e?\d{1,3}(?![\p{L}\p{N}])/iu.test(file.file_name);
    if (!both || fromFile.episode !== start.number) {
      fromFile = { ...fromFile, season: null, episode: start.number, episodeLast: null };
    }
  }
  if (
    start &&
    fromFile.title !== null &&
    /^\d+$/.test(fromFile.title) &&
    Number(fromFile.title) === start.number &&
    fromFile.episode === start.number &&
    (sign !== undefined || seasonFolderOnly(baseName(file.parent_dir)))
  ) {
    // `Season 1/02 - The Long Name (2011)`: with a year beside it the number was
    // taken for the title ("02", of 2011). The year is when the episode aired.
    fromFile = { ...fromFile, title: null, year: null };
  }
  const fileScore = scoreGuess(fromFile, kind);

  // The library folder never names a file: `D:/Movies/1917 (2019).mkv` is not
  // a film called Movies, and the year on `Films 2019` says nothing either.
  const parentName = baseName(file.parent_dir);
  const parentIsRoot =
    rootPath !== undefined && comparablePath(file.parent_dir) === comparablePath(rootPath);
  // `Series 7 The Contenders (2001)` only begins like one, and is a film's own.
  const parentIsSeason =
    !parentIsRoot &&
    isSeasonFolder(parentName) &&
    (kind !== 'movies' || !seasonOfFolder(parentName) || seasonFolderOnly(parentName));
  const fromParent = parentIsRoot
    ? NO_GUESS
    : parentIsSeason
      ? { ...NO_GUESS, season: seasonOfFolder(parentName) }
      : runGuessit(parentName, kind);
  const parentScore = scoreGuess(fromParent, kind);

  // Prefer the filename on a tie: it is the more specific source, and for TV
  // it is usually the only thing carrying the episode number.
  //
  // A film's folder wins only when the file has no title of its own or fits it:
  // a year on the folder is not a better name, and all three parts of a trilogy
  // kept in the first film's folder were linked to the first film at full
  // confidence. Not for TV, where a file named only for its episode (`Pilot`)
  // does not name the show.
  const ownTitle =
    kind === 'movies' &&
    fileScore > 0 &&
    !!fromFile.title &&
    !!fromParent.title &&
    !fitsFolder(fromFile.title, fromParent.title) &&
    !isReleaseJunk(fromFile.title, fromParent.title);
  const useParent = parentScore > fileScore && !ownTitle;
  let chosen = useParent ? fromParent : fromFile;

  // `Show/Season 1/S01E01.mkv`: the file name has only numbering and so has
  // its folder, so neither yields a title — and an untitled file was saved,
  // matched against nothing, and shown nowhere. The show is named one folder
  // up. Only the title is taken from there; the numbering stays the file's.
  let fromGrandparent = false;
  if (!chosen.title || (parentIsSeason && fileScore === 0)) {
    let grandparent = parentOf(file.parent_dir);
    // `Show/Staffel 1/Disc 2/S01E05.mkv`
    while (grandparent !== null && isSeasonFolder(baseName(grandparent))) {
      grandparent = parentOf(grandparent);
    }
    const insideRoot: boolean =
      grandparent !== null &&
      (rootPath === undefined ||
        comparablePath(grandparent).startsWith(comparablePath(rootPath) + '/'));
    if (grandparent !== null && insideRoot) {
      const above = folderName(baseName(grandparent), kind);
      if (above) {
        chosen = { ...chosen, title: above.title, year: chosen.year ?? above.year };
        fromGrandparent = true;
      }
    }
    // `24/S01E01.mkv`: a show named only with a number, with nothing between it
    // and the library folder. Not `Show/2/S02E01.mkv`, where it is the season.
    if (
      !chosen.title &&
      !parentIsRoot &&
      kind === 'tv' &&
      /^\d+$/.test(parentName.trim()) &&
      Number(parentName) !== chosen.season &&
      (grandparent === null || !insideRoot)
    ) {
      chosen = { ...chosen, title: parentName.trim() };
      fromGrandparent = true;
    }
  }

  // The folder's year, only where it speaks of this file.
  const lendsYear =
    !chosen.title ||
    fromFile.title === null ||
    (fromParent.title !== null && fitsFolder(chosen.title, fromParent.title));

  // Episode numbers live in the filename even when the title lives in the
  // folder, so merge rather than discarding one side entirely.
  const numbered =
    (chosen.season ?? fromFile.season ?? fromParent.season) !== null ||
    (chosen.episode ?? fromFile.episode ?? fromParent.episode) !== null;
  let merged: Guess = {
    ...chosen,
    // Numbers are how a series is told from a film (`groupFiles`). A date in the
    // name of a file in a TV folder is the one other sign of an episode.
    kind: kind === 'tv' && !numbered && fromFile.raw.date ? 'dated' : chosen.kind,
    season: chosen.season ?? fromFile.season ?? fromParent.season,
    episode: chosen.episode ?? fromFile.episode ?? fromParent.episode,
    // From whichever side supplied the episode number, so the range and its
    // start never come from two different guesses.
    episodeLast:
      chosen.episode !== null
        ? chosen.episodeLast
        : fromFile.episode !== null
          ? fromFile.episodeLast
          : fromParent.episodeLast,
    year: chosen.year ?? fromFile.year ?? (lendsYear ? fromParent.year : null),
  };
  const asRead = merged;
  if (kind === 'tv' && rootPath !== undefined) {
    merged = byNameAlone(file, merged, fromFile, rootPath, fromParent.season !== null);
  }
  if (sign === 'run' && merged.episode !== null) merged = { ...merged, kind: 'numbered' };

  return {
    ...merged,
    from: useParent || fromGrandparent || merged.title !== asRead.title ? 'parent' : 'file',
    needsAttention: !merged.title,
  };
}

/**
 * Runs the parser against a known-good string in the *browser* environment.
 * guessit-js behaving correctly under Node proves nothing about WebView2.
 */
export async function selfTest(): Promise<string> {
  // Deliberately an awkward name: the season and episode appear twice, in two
  // different notations, with a release-group suffix on the end. A tidy
  // filename would pass even if guessit had not loaded at all.
  const sample = 'Example Show S01 - S01E01 - E01 GROUP.mp4';
  try {
    // Loading it is now part of what this tests: a dynamic import that fails in
    // WebView2 would look exactly like a parser that throws.
    await initParser();
    const raw = (guessit as GuessitFn)(sample, { type: 'episode' }) as Record<string, unknown>;
    return `OK: ${JSON.stringify(raw)}`;
  } catch (e) {
    return `THREW: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`;
  }
}

export function toPayload(file: MediaFile, parsed: ParsedFile): ParseResultPayload {
  return {
    id: file.id,
    title: parsed.title,
    year: parsed.year,
    season: parsed.season,
    episode: parsed.episode,
    episode_last: parsed.episodeLast,
    kind: parsed.kind,
    from: parsed.from,
    raw_json: JSON.stringify(parsed.raw),
  };
}

/**
 * Parse one file as the library it lives in: that library's kind decides
 * movie-or-episode, and its folder bounds how far up a title may be looked
 * for. Shared by the scan, the parse worker and the developer tools so the
 * three cannot differ. Needs {@link initParser}.
 */
export function parseForLibrary(
  file: MediaFile,
  roots: LibraryRoot[],
  sign?: ShowSign
): ParseResultPayload {
  const root = rootForPath(roots, file.path);
  const kind: LibraryKind = root?.kind ?? 'movies';
  return toPayload(file, parseMediaFile(file, kind, root?.path, sign));
}
