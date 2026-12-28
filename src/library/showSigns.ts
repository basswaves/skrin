/**
 * What says that a file in a folder added as Movies is an episode of a show:
 * a season folder, or files in one folder numbered in a run. Read as a film,
 * `Example Show/Season 1/02 - Quiet Harbour.mkv` was searched as "02 - Quiet
 * Harbour" and linked to any film called "Quiet Harbour".
 *
 * Names only, and nothing of Tauri: which files stand beside one is handed in
 * (`folder_names`), once for a whole batch. What it cannot tell apart is said by
 * the weaker sign, `run`: such a file goes to Needs attention unless the show's
 * own list has its name (`lifecycle/counting.rs`).
 */
import type { FolderNames, LibraryRoot, MediaFile } from './api';
import { normaliseTitle } from '../metadata/score';
import {
  baseName,
  isDiscFolder,
  isSeasonFolder,
  isSpecialsFolder,
  numberedStart,
  parentInside,
  rootForPath,
  SEASON_WORDS,
  seasonFolderOnly,
} from './folderNames';

/**
 * `season`: a season folder, which settles it. `run`: only numbers at the start
 * of the names, which a numbered collection of films has too.
 */
export type ShowSign = 'season' | 'run';

const YEAR = /(?<!\d)(?:19|20)\d{2}(?!\d)/;
/** Folders that say themselves that they hold films. */
const COLLECTION =
  /(?<!\p{L})(?:collections?|trilog(?:y|ie|ia|i)|quadrilogy|tetralogy|pentalogy|hexalogy|duology|saga|films?|movies?|filme[rn]?)(?!\p{L})/iu;
/** `Example Show S01`, `Example.Show.S01.1080p`; not `S01-S03`. */
const SHOW_AND_S = /^.*?[\p{L}\p{N}].*?[\s._([-]+s\d{1,2}(?![\p{L}\p{N}]|\s*[-–]\s*s?\d)/iu;
/** `Example Show Season 1`; `Open Season 2` is a film, so this alone says little. */
const SHOW_AND_SEASON = new RegExp(
  `^(.*?[\\p{L}\\p{N}].*?)[\\s._(\\[-]+(?:${SEASON_WORDS.join('|')})[\\s._-]*\\d{1,2}(?![\\p{L}\\p{N}])`,
  'iu'
);
/** What is left of `01 - Part 1` or `02 - CD2`: a film in pieces, no name. */
const PIECE = /^(?:cd|dis[ck]|dvd|part|pt|teil|del)?[\s._-]*[\p{N}ivx]*$/iu;

const stemOf = (fileName: string) => fileName.replace(/\.[^.]+$/, '');
/** A name without its year, brackets and what a release adds after them. */
const plain = (name: string) =>
  normaliseTitle(
    name
      .replace(/[[({][^\])}]*[\])}]/g, ' ')
      .replace(/[._]+/g, ' ')
      .replace(/\s(?:(?:19|20)\d{2}|\d{3,4}p|4k|uhd|blu-?ray|web|remux|hdtv|x26\d)(?![\p{L}\p{N}])[\s\S]*$/iu, '')
  );

/** Whether one of two names holds all the other's words, side by side. */
function speaksOf(name: string, folder: string): boolean {
  if (!name || !folder) return false;
  return ` ${name} `.includes(` ${folder} `) || ` ${folder} `.includes(` ${name} `);
}

/** Below its library folder, the first folder upwards that is not one of a disc. */
function pastDiscs(file: MediaFile, root: string): string | null {
  let dir = parentInside(file.path, root);
  while (dir !== null && isDiscFolder(baseName(dir))) dir = parentInside(dir, root);
  return dir;
}

/** What the numbers in one folder say, worked out once for all its files. */
interface Run {
  /** `01`, `02`: numbers written as a list's are, and as no title begins. */
  padded: boolean;
  /** Three or more different numbers, close together, on most of the files. */
  long: boolean;
}

function runIn(names: string[], folder: string): Run | null {
  const found = names.flatMap((name) => {
    const start = numberedStart(name);
    return start ? [start] : [];
  });
  if (found.length === 0 || COLLECTION.test(folder)) return null;
  const half = (n: number) => n * 2 >= found.length;
  // Only numbers, or the pieces of one film: `1.mkv`, `2.mkv` in the film's own
  // folder. Nobody cuts a film in five.
  if (half(found.filter((s) => PIECE.test(s.rest)).length) && found.length < 5) return null;
  if (half(found.filter((s) => YEAR.test(s.rest)).length)) return null;
  const called = plain(folder);
  if (half(found.filter((s) => speaksOf(plain(s.rest), called)).length)) return null;

  const numbers = new Set(found.map((s) => s.number));
  const span = Math.max(...numbers) - Math.min(...numbers) + 1;
  return {
    padded: found.some((s) => /^0\d$/.test(s.digits)),
    long: numbers.size >= 3 && numbers.size * 2 >= span && found.length * 2 >= names.length,
  };
}

/** The folders a batch needs to know the contents of, to be asked for at once. */
export function foldersToAsk(files: MediaFile[], roots: LibraryRoot[]): string[] {
  const ask = new Set<string>();
  for (const file of files) {
    const root = rootForPath(roots, file.path);
    if (!root || root.kind !== 'movies') continue;
    const dir = pastDiscs(file, root.path);
    if (dir === null) continue;
    if (isSpecialsFolder(baseName(dir))) {
      const above = parentInside(dir, root.path);
      if (above !== null) ask.add(above);
    } else if (numberedStart(file.file_name)) {
      ask.add(file.parent_dir);
    }
  }
  return [...ask];
}

/** The files of a batch that something says are episodes, by id. */
export function showSigns(
  files: MediaFile[],
  roots: LibraryRoot[],
  inside: FolderNames[]
): Map<number, ShowSign> {
  const folders = new Map(inside.map((f) => [f.dir, f]));
  const runs = new Map<string, Run | null>();
  const signs = new Map<number, ShowSign>();

  const signOf = (file: MediaFile): ShowSign | null => {
    const root = rootForPath(roots, file.path);
    if (!root || root.kind !== 'movies') return null;
    const dir = pastDiscs(file, root.path);
    if (dir === null) return null;
    const name = baseName(dir);
    const start = numberedStart(file.file_name);
    const stem = stemOf(file.file_name);

    if (isSpecialsFolder(name)) {
      // A film's own Specials hold its extras. A show's stand beside its seasons.
      const above = parentInside(dir, root.path);
      const beside = above === null ? [] : (folders.get(above)?.folders ?? []);
      return beside.some(seasonFolderOnly) ? 'season' : null;
    }
    if (seasonFolderOnly(name)) {
      // With no folder above it there is no show to name, only a number to
      // keep from being a film's.
      if (parentInside(dir, root.path) === null && !start) return null;
      // `Season 1/Disc 2/01 - …` may be the first of the disc, not the season.
      return start && dir !== file.parent_dir ? 'run' : 'season';
    }
    if (isSeasonFolder(name)) return null;

    if (SHOW_AND_S.test(name)) return 'season';
    const show = SHOW_AND_SEASON.exec(name);
    if (show && !speaksOf(plain(stem), plain(name)) && !speaksOf(plain(start?.rest ?? stem), plain(name))) {
      if (start && !YEAR.test(start.rest)) return 'season';
      if (!start && !YEAR.test(stem) && !YEAR.test(name) && /\p{Lu}/u.test(stem)) return 'season';
    }

    if (!start) return null;
    let run = runs.get(file.parent_dir);
    if (run === undefined) {
      const names = folders.get(file.parent_dir)?.files ?? [file.file_name];
      run = runIn(names, name);
      runs.set(file.parent_dir, run);
    }
    if (!run) return null;
    if (run.long && (start.strong || run.padded)) return 'run';
    return run.padded && /^0\d$/.test(start.digits) && !YEAR.test(start.rest) ? 'run' : null;
  };

  for (const file of files) {
    const sign = signOf(file);
    if (sign) signs.set(file.id, sign);
  }
  return signs;
}
