/**
 * What a path and a folder's name say by themselves: which folder holds a
 * season, a disc or a number, and where a file stands below its library.
 * Shared by the parser and by what tells shows from films (`showSigns.ts`).
 */
import type { LibraryRoot } from './api';

/** Words a season's folder is called by, followed by its number. */
export const SEASON_WORDS = [
  'seasons',
  'season',
  'saisons',
  'saison',
  'staffel',
  'sæson',
  'saeson',
  'sesong',
  'säsong',
  'sasong',
  'series',
  'serie',
  'temporadas',
  'temporada',
  'stagione',
  'сезон',
  'sezon',
  'sezona',
  'seizoen',
  'kausi',
  'évad',
  'evad',
  '시즌',
  'シーズン',
];
/** Folders of one disc of a season or a film: the same layout, but no season number. */
const DISC_WORDS = ['disc', 'disk', 'dvd', 'bd'];
const SPECIALS = new Set([
  'specials',
  'special',
  'spezial',
  'specialer',
  'speciale',
  'speciali',
  'especiales',
  'spéciaux',
  'speciaux',
]);

/** The number after a word from `words`, as long as no letter joins on to it. */
function numberAfterWord(lower: string, words: string[]): number | null {
  for (const word of words) {
    if (!lower.startsWith(word)) continue;
    const found = /^[ ._-]*(\d{1,4})(?![\p{L}\p{N}])/u.exec(lower.slice(word.length));
    if (found) return Number(found[1]);
  }
  return null;
}

/**
 * Whether a folder's name says it holds a season or a disc, and so never names
 * a show: `Staffel 1`, `Specials`, `S01`, `第1季`. The same rule, and the same
 * list of test names, as `util::is_season_folder` in Rust.
 */
export function isSeasonFolder(name: string): boolean {
  const lower = name.trim().toLowerCase();
  if (SPECIALS.has(lower) || /^s\d+$/.test(lower) || /^第.+季$/.test(lower)) return true;
  return numberAfterWord(lower, [...SEASON_WORDS, ...DISC_WORDS]) !== null;
}

/** The season a season folder holds: 0 for Specials, null for a disc. */
export function seasonOfFolder(name: string): number | null {
  const lower = name.trim().toLowerCase();
  if (SPECIALS.has(lower)) return 0;
  const short = /^s(\d+)$/.exec(lower) ?? /^第(\d+)季$/.exec(lower);
  return short ? Number(short[1]) : numberAfterWord(lower, SEASON_WORDS);
}

/** Directory name only, from a full path (handles Windows and UNC paths). */
export function baseName(dir: string): string {
  const parts = dir.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : dir;
}

/**
 * The directory above `dir`, or null at the top. Cut from the string rather
 * than rebuilt from its parts, which lost a leading `\\` or `/` and so put
 * every show folder on a network share or on Linux outside its library.
 */
export function parentOf(dir: string): string | null {
  const trimmed = dir.replace(/[\\/]+$/, '');
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  const parent = cut > 0 ? trimmed.slice(0, cut).replace(/[\\/]+$/, '') : '';
  return parent.replace(/[\\/]/g, '') === '' ? null : parent;
}

/** Comparable form of a path: separators unified, case folded, no trailing slash. */
export function comparablePath(path: string): string {
  return path
    .replace(/[\\/]+/g, '/')
    .replace(/\/$/, '')
    .toLowerCase();
}

/** The library folder a file was found under; the longest match wins. */
export function rootForPath(roots: LibraryRoot[], path: string): LibraryRoot | null {
  let best: LibraryRoot | null = null;
  for (const root of roots) {
    if (path.startsWith(root.path) && (!best || root.path.length > best.path.length)) {
      best = root;
    }
  }
  return best;
}

/** The folder above a file or folder, as long as it is below its library's own. */
export function parentInside(path: string, root: string | undefined): string | null {
  const parent = parentOf(path);
  if (parent === null || root === undefined) return parent;
  return comparablePath(parent).startsWith(comparablePath(root) + '/') ? parent : null;
}

export function isSpecialsFolder(name: string): boolean {
  return SPECIALS.has(name.trim().toLowerCase());
}

/** `Disc 1`, `DVD 2`: says nothing of a season. */
export function isDiscFolder(name: string): boolean {
  return isSeasonFolder(name) && seasonOfFolder(name) === null;
}

/**
 * Whether a folder holds a numbered season and is not a title that begins like
 * one: `Season 1`, `Season 1 (2019)`, `S01`, `Staffel 2 - Im Norden`, but not
 * `Series 7 The Contenders (2001)`, which is a film. Not Specials either: a
 * film has those too.
 */
export function seasonFolderOnly(name: string): boolean {
  if (!isSeasonFolder(name) || isDiscFolder(name) || isSpecialsFolder(name)) return false;
  const lower = name.trim().toLowerCase();
  const word = SEASON_WORDS.find((w) => lower.startsWith(w));
  if (!word) return true;
  const rest = lower.slice(word.length).replace(/^[ ._-]*\d{1,4}/, '');
  if (/^[\s._-]*(?:$|[[(]|\d{3,4}[pi]|4k|uhd|web|blu-?ray|bd|dvd|hdtv|remux|complete|[xh]\.?26\d|hevc)/.test(rest)) {
    return true;
  }
  return /^\s*[-–:]/.test(rest) && !/(?:19|20)\d{2}/.test(rest);
}

/** A number a file's name starts with, as in a list: `02 - The Long Name`. */
export interface NumberedStart {
  number: number;
  /** As written, `02`. */
  digits: string;
  /** What follows it, without the extension. */
  rest: string;
  /**
   * Set apart as a list's number is (`2 - `, `2. `, `2)`), or alone. `12 Name`
   * is as often the title itself.
   */
  strong: boolean;
}

export function numberedStart(fileName: string): NumberedStart | null {
  const stem = fileName.replace(/\.[^.]+$/, '').trim();
  const found = /^(\d{1,3})(?:(\s+[-–—]\s+|\s*\)\s*|\.\s+|[-–—]\s+|$)|[\s._-]+)(.*)$/u.exec(stem);
  if (!found) return null;
  return {
    number: Number(found[1]),
    digits: found[1],
    rest: found[3].trim(),
    strong: found[2] !== undefined,
  };
}
