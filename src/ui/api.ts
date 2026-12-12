/** Browsing data for the UI. */
import { invoke } from '@tauri-apps/api/core';

export interface Title {
  id: number;
  kind: 'movie' | 'series' | string;
  provider: string;
  title: string;
  year: number | null;
  overview: string | null;
  genres: string | null;
  runtime_mins: number | null;
  poster_url: string | null;
  backdrop_url: string | null;
  /** Cached copy in app data, when one has been downloaded. */
  poster_path: string | null;
  backdrop_path: string | null;
  /**
   * The title treatment — the name as designed, on transparency — for drawing
   * over the hero instead of setting the title in the UI font. TMDB only.
   */
  logo_url: string | null;
  logo_path: string | null;
  /** YouTube video id, empty string once checked and none exists. */
  trailer_key: string | null;
  trailer_site: string | null;
  rating: number | null;
  file_count: number;
  added_at: number | null;
  /** Episodes held, counted once however many copies. */
  episodes_owned: number;
  episodes_watched: number;
  /** A film watched to the end, or a series with every held episode watched. */
  watched: boolean;
  /** The US age rating (`R`, `TV-MA`); empty or absent when there is none. */
  certification?: string | null;
  /** IMDb's rating out of 10 and its vote count, from IMDb's own file. */
  imdb_rating?: number | null;
  imdb_votes?: number | null;
  /** Rotten Tomatoes' Tomatometer, 0–100, through the user's OMDb key. */
  tomatometer?: number | null;
  /** 0–1, for a film started and not finished. */
  progress: number | null;
  /** Billed cast, in order — for search. */
  cast: string[];
  /**
   * TMDB's English title when `title` is in the details language — for
   * search. Absent, null or the same as `title` otherwise.
   */
  english_title?: string | null;
  /** Every country's age rating, tab-separated `DK=15` (a child's ceiling, child.ts). */
  certifications?: string | null;
  /** The library folders its files are in (a child's folders). */
  root_ids?: number[];
}

export interface Episode {
  id: number;
  season: number;
  episode: number;
  name: string | null;
  overview: string | null;
  air_date: string | null;
  runtime_mins: number | null;
  still_url: string | null;
  still_path: string | null;
  file_path: string | null;
  file_id: number | null;
  /** Played to the end, or marked watched by hand — the same flag either way. */
  watched: boolean;
  /** Resume point. Both null until the file has actually been played. */
  position_secs: number | null;
  duration_secs: number | null;
}

export interface CastMember {
  /** TMDB's id: the cast member's page opens from it. Null for a name only. */
  person_id: string | null;
  name: string;
  character: string | null;
  profile_url: string | null;
  profile_path: string | null;
}

export interface Studio {
  name: string;
  logo_url: string | null;
  /** Cached copy in app data, when one has been downloaded. */
  logo_path: string | null;
}

export interface TitleDetail {
  title: Title;
  episodes: Episode[];
  /** Billed cast in provider order, capped at ten. Empty for non-TMDB titles. */
  cast: CastMember[];
  /** Production companies (a film) or networks (a series), in TMDB's order. */
  studios: Studio[];
  movie_path: string | null;
  movie_file_id: number | null;
  movie_watched: boolean;
  about: About;
}

/** What the page says beyond the overview; TMDB's, empty for other providers. */
export interface About {
  directors: string[];
  writers: string[];
  collection_name: string | null;
  /** The collection's films the library holds, oldest first; this one too. */
  collection: Title[];
  show_status: string | null;
  next_air_date: string | null;
  next_air_season: number | null;
  next_air_episode: number | null;
  /** Every country's age rating, tab-separated `DK=15` (ageRating.ts picks one). */
  certifications: string | null;
  /** TMDB's recommendations the library holds, in TMDB's order; empty says nothing. */
  similar: Title[];
  /** A series' season posters, for the seasons TMDB has one for. */
  season_posters: Array<{ season: number; poster_url: string; poster_path: string | null }>;
}

export const listTitles = () => invoke<Title[]>('list_titles');

export type PowerAction = 'close' | 'sleep' | 'shutdown';
/** Close Skrin, or put the PC to sleep or shut it down (power.rs). */
export const powerAction = (action: PowerAction) => invoke<void>('power_action', { action });

/**
 * Skrin offered to the system as a video player (default_player.rs).
 * `installed`: made by an installer or package, which offers itself;
 * `can_make_default`: the "Make Skrin the default…" button has something to do.
 */
export interface PlayerOffer {
  offered: boolean;
  installed: boolean;
  can_make_default: boolean;
}
export const playerOffer = () => invoke<PlayerOffer>('player_offer');
/** Offer Skrin to Windows (the switch on); Linux: put the folder in the app menu. */
export const offerAsPlayer = () => invoke<void>('offer_as_player');
/** Windows: Skrin's page in Default apps. */
export const openDefaultApps = () => invoke<void>('open_default_apps');
/** Linux: make Skrin the default for its video types; says what it did. */
export const makeDefaultPlayer = () => invoke<string>('make_default_player');
/** Take back everything the offer wrote. */
export const removeAsPlayer = () => invoke<void>('remove_as_player');

export const getTitleDetail = (titleId: number) =>
  invoke<TitleDetail>('get_title_detail', { titleId });

/** Path of a trailer file sitting next to the video, or null. */
export const findLocalTrailer = (videoPath: string) =>
  invoke<string | null>('find_local_trailer', { videoPath });

/** An extra kept beside a film or show (extras.rs): a featurette, deleted scenes… */
export interface Extra {
  path: string;
  name: string;
  /** The group it is shown under. */
  kind: string;
}

/** The extras beside a video's files, read from disk, never written. */
export const listExtras = (videoPath: string) => invoke<Extra[]>('list_extras', { videoPath });

/** Genres arrive as a JSON array string, or null. */
export function parseGenres(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((g): g is string => typeof g === 'string') : [];
  } catch {
    return [];
  }
}
