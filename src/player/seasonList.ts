/**
 * The episodes list in the player (round 15 C; EpisodePanel.tsx): the show's
 * episodes held in the library, by season, worked out from the title page's
 * own detail (`get_title_detail`) and the show's files (`title_versions`).
 * Pure, so the rules are unit-tested: an episode here more than once is one
 * row; an episode the provider lists but the library lacks is not a row (it
 * cannot be played); the episode playing is found by its file, whichever
 * copy of it plays.
 */
import type { Episode } from '../ui/api';
import type { VersionFile } from '../library/versions';
import { seasonLabel } from '../library/placing';

export interface EpisodeRow {
  season: number;
  episode: number;
  name: string | null;
  /** One of the files holding it; Play goes through the show's chosen version (episodeVersion.ts). */
  fileId: number;
  path: string;
  watched: boolean;
  stillPath: string | null;
  stillUrl: string | null;
  /** The file's own length where it has been read, else the provider's; null where neither says. */
  lengthMins: number | null;
}

export interface Season {
  season: number;
  episodes: EpisodeRow[];
}

/** The episode playing, by season and number. */
export interface Playing {
  season: number;
  episode: number;
}

/** The library's episodes of a show, season by season, in order. */
export function seasonsOf(episodes: Episode[]): Season[] {
  const rows = new Map<string, EpisodeRow>();
  for (const e of episodes) {
    if (e.file_id === null || e.file_path === null) continue;
    const key = `${e.season}:${e.episode}`;
    const length =
      e.duration_secs !== null && e.duration_secs > 0
        ? Math.max(1, Math.round(e.duration_secs / 60))
        : e.runtime_mins;
    const had = rows.get(key);
    if (had) {
      // Another copy of the same episode: watched if either is; the first
      // copy's picture, name and length stand unless it lacked them.
      had.watched ||= e.watched;
      had.stillPath ??= e.still_path;
      had.stillUrl ??= e.still_url;
      had.name ??= e.name;
      had.lengthMins ??= length;
      continue;
    }
    rows.set(key, {
      season: e.season,
      episode: e.episode,
      name: e.name,
      fileId: e.file_id,
      path: e.file_path,
      watched: e.watched,
      stillPath: e.still_path,
      stillUrl: e.still_url,
      lengthMins: length,
    });
  }
  const seasons = new Map<number, EpisodeRow[]>();
  for (const row of rows.values()) seasons.set(row.season, [...(seasons.get(row.season) ?? []), row]);
  return [...seasons.entries()]
    // Specials (season 0) after the numbered seasons, as the title page has them.
    .sort(([a], [b]) => (a === 0 ? 1e6 : a) - (b === 0 ? 1e6 : b))
    .map(([season, list]) => ({ season, episodes: list.sort((a, b) => a.episode - b.episode) }));
}

/**
 * Which episode a file is: by the show's files first (every copy of every
 * episode is there), then by the detail's own rows. Null where the file is
 * not one of the show's episodes — a film, or a file since moved away.
 */
export function playingOf(
  fileId: number | null,
  files: VersionFile[],
  episodes: Episode[]
): Playing | null {
  if (fileId === null) return null;
  const file = files.find((f) => f.file_id === fileId);
  if (file && file.season !== null && file.episode !== null) {
    return { season: file.season, episode: file.episode };
  }
  const row = episodes.find((e) => e.file_id === fileId);
  return row ? { season: row.season, episode: row.episode } : null;
}

/** A season's name on its switch: the number alone, "Specials" for season 0. */
export const seasonSwitchLabel = (season: number) => (season === 0 ? 'Specials' : String(season));

/** The season's full name, for the panel's head and a screen reader. */
export const seasonName = (season: number) => seasonLabel(season);

/** "45 min", or nothing where the length is not known. */
export const lengthLabel = (mins: number | null) => (mins === null ? '' : `${mins} min`);
