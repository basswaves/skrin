/**
 * The subtitle files beside the open film (subtitle_files.rs), on their way
 * to mpv and back.
 *
 * Skrin finds them and mpv does not look (`sub-auto=no`). Two things mpv's
 * own search used to do are done here instead: the marks a file's name gives
 * (forced, for the hard of hearing), which mpv reads only from the files it
 * found itself, and which file shows when no language decides.
 */
import type { Track } from './engine';
import { sameLanguage } from './language';
import { samePath } from './session';
import { trackLanguage } from './tracks';

/** A subtitle file beside the film, as the core finds them (subtitle_files.rs). */
export interface SubtitleFile {
  path: string;
  language: string | null;
  forced: boolean;
  hearing_impaired: boolean;
  /** How many lines, where that is all that tells it from another here. */
  lines?: number | null;
  /** Fetched from OpenSubtitles before, kept in app data. */
  fetched?: boolean;
  /** What an `.idx` or `.mks` says of each subtitle in it, in their order. */
  inside?: { language: string | null; forced: boolean }[];
}

/** What "Find subtitles online" calls its files (onlineSubtitles.ts). */
const FETCHED = 'OpenSubtitles';

/** The name a file is given in the track panel, when its own does not do. */
export function givenTitle(file: SubtitleFile): string | null {
  if (file.fetched) return FETCHED;
  return file.lines && file.language ? `${file.lines} lines` : null;
}

/**
 * `sub-add` for one file, not chosen. Without a language mpv guesses one from
 * the name (`No.Way.Out.srt` became "Out"), so it is told `und`: not known.
 */
export function subAdd(file: SubtitleFile): string[] {
  const title = givenTitle(file) ?? file.path.split(/[\\/]/).pop() ?? file.path;
  return [file.path, 'auto', title, file.language ?? 'und'];
}

/**
 * What mpv does not say of a file it was handed, put on the tracks it made of
 * it: the marks its name gave, and, for a file of several subtitles, the
 * languages it names itself (mpv 0.42 gives them all the one handed over).
 */
export function withMarks(tracks: Track[], files: SubtitleFile[]): Track[] {
  const seen = new Map<SubtitleFile, number>();
  return tracks.map((t) => {
    const path = t.external ? t.externalFilename : undefined;
    const file = path ? files.find((f) => samePath(path, f.path)) : undefined;
    if (!file) return t;
    const nth = seen.get(file) ?? 0;
    seen.set(file, nth + 1);
    const inside = file.inside?.[nth];
    const named = file.inside && file.inside.length > 1 ? null : file.language;
    return {
      ...t,
      lang: named ?? inside?.language ?? t.lang,
      forced: t.forced || file.forced || !!inside?.forced,
      hearingImpaired: t.hearingImpaired || file.hearing_impaired,
    };
  });
}

/**
 * The file that shows when no language decides, as a player that looks for
 * files itself would show it: a plain `Film.srt` is there to be read. Never a
 * forced one, nor one fetched for somebody else's language.
 */
export function besideFilm(tracks: Track[], prefer: (t: Track) => boolean): Track | null {
  const full = tracks.filter((t) => t.type === 'sub' && t.external && !t.forced && t.title !== FETCHED);
  const best = (some: Track[]) => some.find(prefer) ?? some[0] ?? null;
  return best(full.filter((t) => !sameLanguage(trackLanguage(t), trackLanguage(t)))) ?? best(inOneLanguage(full));
}

/**
 * All of them, when they are in one language: somebody put them there to be
 * read. Of several languages none is the wanted one, and showing whichever
 * comes first by name would be a guess: none.
 */
function inOneLanguage(files: Track[]): Track[] {
  return files.every((t) => sameLanguage(trackLanguage(t), trackLanguage(files[0]))) ? files : [];
}
