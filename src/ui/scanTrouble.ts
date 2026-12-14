/**
 * Home's quiet line about the startup scan's problems.
 *
 * The scan's `errors` hold every kind of problem — an unreachable folder, a
 * rejected TMDB key, a failed artwork download — and the line used to end
 * every one of them with a sentence about a folder being away. Under a TMDB
 * error that was simply false. Only a folder that could not be reached gets a
 * word about what that means, and it is put first so "and 2 more" never hides
 * it behind a lesser problem.
 */

/**
 * What `scan_root` in scanner.rs reports for a folder that is not there — or
 * is there but empty where it used to hold films, the way an unmounted share
 * looks on Linux. Both are left as they were.
 */
const UNREACHABLE = /^root unavailable, skipped: (.+)$/;

/**
 * What `mark_missing` in scanner.rs says when part of a folder goes. The first
 * is known to be unknown, the other two cannot be told from someone deleting
 * things, so nothing here says deleted. The system's own words come in the
 * person's language, so they sit beside a sentence of ours.
 */
const UNREAD = /^could not read: (.+) :: (.*)$/s;
const EMPTIED = /^folder now empty: (\d+) :: (.+)$/;
const GONE = /^videos gone: (\d+) :: (.+)$/;
const UNREAD_NOTE = 'Nothing in it was hidden. Skrin tries again at the next scan.';
const EMPTIED_NOTE =
  'They stay in your library. If a disk belongs there, connect it. If you emptied it yourself, delete the folder.';
const GONE_NOTE =
  'They are hidden until they are back. A disk that was only disconnected brings them back by itself.';

/**
 * Wikidata still busy after waiting (wikidata.ts), once per film it held up:
 * one plain line for all of them, never Wikimedia's own sentence.
 */
const BUSY = /Wikimedia is busy/;
const BUSY_LINE = 'Wikipedia was busy, so some films wait to be matched until the next scan';

/**
 * The scan's last stages (pipeline.ts runProbe, runAutoDetect, runMeasure)
 * work on what is already in the library: one failing costs some badges or a
 * Skip button, never a film. It used to be said as the database's own words
 * ("measuring pictures: Invalid column type Null …", owner 2026-11-01), on
 * every tab. Now one plain line each, on Home only; the raw words stay in
 * app.log (Browse's "startup scan problems").
 */
const BACKGROUND: [RegExp, string][] = [
  [/^reading files: /, 'Skrin could not read the details of some files this time'],
  [/^intro detection: /, 'Skrin could not look for intros this time'],
  [/^measuring pictures: /, 'Skrin could not measure the pictures’ shape this time'],
];
const BACKGROUND_NOTE = 'Your library is fine; it tries again on the next scan.';

/**
 * Files ffprobe could not read (pipeline.ts runProbe): `files unread: <n> ::`
 * and the first of their paths, one a line. It used to say only "1 file
 * could not be read" — which file, and what to do, nowhere (owner,
 * 2026-12-04). Such a file is usually damaged or not fully copied.
 */
const UNREADABLE = /^files unread: (\d+) :: (.*)$/s;
export const UNREADABLE_NOTE =
  'It stays in your library and plays if it can; only its picture and sound details are missing. ' +
  'If it will not play either, the file is probably damaged or not fully copied: copy it again. ' +
  'Skrin reads it again when it changes';

/** A path's last part, whichever way its slashes lean. */
const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** The paths in an `UNREADABLE` line, one a line. */
const pathsOf = (list: string) => list.split('\n').filter(Boolean);

export interface ScanTrouble {
  /** The first problem, plus how many more there were. */
  text: string;
  /** What an unreachable folder means for the library; null for anything else. */
  note: string | null;
  /** Only background stages failed: said once on Home, not on every tab. */
  homeOnly?: true;
  /** The lookups failed for want of a connection: Home says so, not that the names are wrong. */
  offline?: true;
  /**
   * The line leads with a folder the scan found empty where it held videos:
   * those folders, for Home's "Don't show again" and "Remove these from the
   * library" (GitHub #33). Absent when the line is about something else first.
   */
  emptied?: string[];
  /** Files whose details could not be read, for "Show the file". */
  unreadable?: string[];
}

/** Where a person's "Don't show again" for an emptied folder is kept. */
export const EMPTIED_IGNORED_KEY = 'emptied_folders_ignored';

/** The scan's lines about emptied folders, as the scan wrote them. */
export const emptiedErrors = (errors: string[]): string[] => errors.filter((e) => EMPTIED.test(e));

/** The folder an emptied-folder line names. */
export const emptiedFolder = (error: string): string | null => EMPTIED.exec(error)?.[2] ?? null;

/**
 * The scan's errors less the emptied folders a person said not to show again.
 * Each is kept as the scan's own line, its count included, so a folder that
 * changes (files back, then emptied again) is said again; `keep` is the list
 * to store: only those this scan still reports, so one that filled up is
 * forgotten and said again the next time it empties.
 */
export function withoutIgnored(errors: string[], ignored: string[]): { shown: string[]; keep: string[] } {
  const now = new Set(errors);
  const keep = ignored.filter((e) => now.has(e));
  const hide = new Set(keep);
  return { shown: errors.filter((e) => !hide.has(e)), keep };
}

/** The stored list, anything damaged read as none. */
export function parseIgnored(value: string | null): string[] {
  try {
    const parsed: unknown = value ? JSON.parse(value) : [];
    return Array.isArray(parsed) ? parsed.filter((e): e is string => typeof e === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Whether the scan's errors say the services could not be reached (reach.ts,
 * match.ts): a first scan with no internet names nothing, and the page must
 * blame the connection, not the file names (A2-01).
 */
export function lookupsUnreachable(errors: string[]): boolean {
  return errors.some((e) => /could not be reached|did not answer in time/.test(e));
}

/**
 * `waiting` is whether anything is still left to match. The line about
 * Wikipedia is only true while something is: matched later — by hand, or
 * with a TMDB key added since — it went on saying films were waiting, on
 * Home, until the next start (owner, 2026-10-09).
 */
/** The library folders a scan could not reach: Settings offers "It moved…" on them. */
export function unreachableFolders(errors: string[]): string[] {
  return errors.flatMap((e) => UNREACHABLE.exec(e)?.[1] ?? []);
}

export function scanTrouble(errors: string[], waiting = true): ScanTrouble | null {
  const folders = errors.flatMap((e) => UNREACHABLE.exec(e)?.[1] ?? []);
  const lineFor = (pattern: RegExp, line: (first: string, second: string) => string) =>
    errors.flatMap((e) => {
      const found = pattern.exec(e);
      return found ? [line(found[1], found[2])] : [];
    });
  const unread = lineFor(UNREAD, (path, why) => `Could not read ${path} (${why})`);
  const emptied = lineFor(EMPTIED, (n, path) => `${path} is empty where it held ${n} ${n === '1' ? 'video' : 'videos'}`);
  const gone = lineFor(GONE, (n, path) => `${n} videos can no longer be found in ${path}`);
  const unreadablePaths = errors.flatMap((e) => {
    const found = UNREADABLE.exec(e);
    return found ? pathsOf(found[2]) : [];
  });
  const unreadable = lineFor(UNREADABLE, (n, paths) => {
    const names = pathsOf(paths).map(fileName);
    const total = Number(n);
    if (total === 1 && names.length === 1) return `Skrin could not read the details of ${names[0]}`;
    const shown = names.slice(0, 2);
    const rest = total - shown.length;
    const list = shown.length ? `: ${shown.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}` : '';
    return `Skrin could not read the details of ${total} files${list}`;
  });
  const busy = waiting && errors.some((e) => BUSY.test(e)) ? [BUSY_LINE] : [];
  const backgroundOf = (e: string) => BACKGROUND.find(([raw]) => raw.test(e))?.[1];
  const background = [...new Set(errors.flatMap((e) => backgroundOf(e) ?? []))];
  const others = errors.filter(
    (e) =>
      ![UNREACHABLE, UNREAD, EMPTIED, GONE, UNREADABLE, BUSY].some((pattern) => pattern.test(e)) &&
      !backgroundOf(e)
  );
  const lines = [
    ...folders.map((path) => `Could not reach ${path}`),
    ...unread,
    ...emptied,
    ...gone,
    ...unreadable,
    ...busy,
    ...others,
    ...background,
  ];
  if (lines.length === 0) return null;
  const text = lines.length === 1 ? lines[0] : `${lines[0]} · and ${lines.length - 1} more`;
  // The scanner leaves a missing folder's files as they were, so they stay on
  // the shelves; what does not work is playing them (scanner.rs,
  // an_unreachable_folder_hides_nothing, an_empty_folder_that_had_files_hides_nothing).
  const partNote = unread.length
    ? UNREAD_NOTE
    : emptied.length
      ? EMPTIED_NOTE
      : gone.length
        ? GONE_NOTE
        : unreadable.length
          ? UNREADABLE_NOTE
          : null;
  const note =
    folders.length === 0
      ? (partNote ?? (background.length === lines.length ? BACKGROUND_NOTE : null))
      : folders.length === 1
        ? 'Anything in that folder can’t be played until it is back.'
        : 'Anything in those folders can’t be played until they are back.';
  if (background.length === lines.length) return { text, note, homeOnly: true };
  const leadsEmptied = folders.length === 0 && unread.length === 0 && emptied.length > 0;
  if (leadsEmptied) return { text, note, emptied: errors.flatMap((e) => emptiedFolder(e) ?? []) };
  const leadsUnreadable = lines[0] === unreadable[0];
  return leadsUnreadable ? { text, note, unreadable: unreadablePaths } : { text, note };
}
