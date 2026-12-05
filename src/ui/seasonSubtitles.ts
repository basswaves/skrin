/**
 * Subtitles for a whole season in one press (round 16 S; PLAN item of that
 * name): which of a season's episodes need subtitles in a language, how many
 * of today's OpenSubtitles downloads that takes, and what to say before and
 * after. The fetching itself is `season_subtitle` in opensubtitles.rs, one
 * episode at a time; the page's side is `useSeasonSubtitles.ts`.
 */
import { invoke } from '@tauri-apps/api/core';
import { canonicalLang } from '../player/language';
import type { SubtitleStatus } from '../player/onlineSubtitles';

/** What one file already has, by language, as its sources spell them. */
export interface FileSubtitles {
  file_id: number;
  built_in: string[];
  beside: string[];
  fetched: string[];
  /** Matched to an episode with its show's ids: it can be searched for. */
  searchable: boolean;
}

export type SeasonFetch =
  | { outcome: 'fetched'; path: string; release: string }
  | { outcome: 'had'; path: string }
  | { outcome: 'no_match' }
  | { outcome: 'not_searchable' }
  | { outcome: 'used_up' };

export const subtitlesHere = (fileIds: number[]) =>
  invoke<FileSubtitles[]>('subtitles_here', { fileIds });
export const seasonSubtitle = (fileId: number, path: string, language: string) =>
  invoke<SeasonFetch>('season_subtitle', { fileId, path, language });

/** One episode of the season on screen that is here. */
export interface SeasonEpisode {
  fileId: number;
  path: string;
  /** `S01E03`, as the messages name it. */
  code: string;
}

export interface SeasonPlan {
  /** Without subtitles in the language, and searchable: in order. */
  needed: SeasonEpisode[];
  /** Without them, but not matched to an episode with the show's ids. */
  unsearchable: SeasonEpisode[];
  /** Already have them: in the file, beside it, or fetched before. */
  have: number;
}

/** Whether any of `codes` is `language`, however each source spells it ("nor", "no", "nb"). */
export function hasLanguage(codes: string[], language: string): boolean {
  const wanted = canonicalLang(language);
  return !!wanted && codes.some((c) => canonicalLang(c) === wanted);
}

/** The skip rules: an episode with the language anywhere is skipped. */
export function planSeason(
  episodes: SeasonEpisode[],
  here: FileSubtitles[],
  language: string
): SeasonPlan {
  const plan: SeasonPlan = { needed: [], unsearchable: [], have: 0 };
  for (const episode of episodes) {
    const h = here.find((x) => x.file_id === episode.fileId);
    if (h && hasLanguage([...h.built_in, ...h.beside, ...h.fetched], language)) plan.have++;
    else if (h && !h.searchable) plan.unsearchable.push(episode);
    else plan.needed.push(episode);
  }
  return plan;
}

/** OpenSubtitles' daily allowance: 5 without an account, 20 signed in. */
export function allowance(status: Pick<SubtitleStatus, 'user'>): number {
  return status.user ? 20 : 5;
}

/**
 * Downloads left today: what OpenSubtitles last said, unless its reset time
 * has passed since (then the whole allowance), or it has said nothing yet.
 */
export function leftToday(
  status: Pick<SubtitleStatus, 'user' | 'remaining' | 'reset'>,
  now: number
): number {
  const resetAt = status.reset ? Date.parse(status.reset) : NaN;
  if (status.remaining === null || (!Number.isNaN(resetAt) && resetAt <= now)) {
    return allowance(status);
  }
  return Math.max(0, status.remaining);
}

/** "at 01:00 tomorrow", from OpenSubtitles' reset time; "tomorrow" when it gave none. */
export function resetWords(reset: string | null, now: number): string {
  const at = reset ? new Date(Date.parse(reset)) : null;
  if (!at || Number.isNaN(at.getTime())) return 'tomorrow';
  const time = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const day = new Date(now).toDateString() === at.toDateString() ? 'today' : 'tomorrow';
  return `at ${time} ${day}`;
}

const list = (episodes: SeasonEpisode[]) => episodes.map((e) => e.code).join(', ');

/** Said before starting: how many it needs and how many are left today. */
export function beforeWords(plan: SeasonPlan, left: number, name: string, reset: string | null, now: number): string {
  const parts: string[] = [];
  const need = plan.needed.length;
  if (need === 0) {
    parts.push(`Every episode here that can be searched for has ${name} subtitles — in the file, beside it, or fetched before.`);
  } else if (left === 0) {
    parts.push(`Needs ${need}, none left today. More ${resetWords(reset, now)}: press again then.`);
  } else {
    parts.push(`Needs ${need}, ${left} left today.`);
    if (need > left) {
      const rest = need - left;
      parts.push(
        `Fetches ${left} now; ${rest === 1 ? 'the other one waits' : `the other ${rest} wait`} for the next press after the limit resets.`
      );
    }
  }
  if (plan.unsearchable.length > 0) {
    parts.push(`Not matched to an episode, so not searched for: ${list(plan.unsearchable)}.`);
  }
  return parts.join(' ');
}

/** How a season's fetch went. */
export interface SeasonResult {
  fetched: SeasonEpisode[];
  noMatch: SeasonEpisode[];
  /** Not tried, or stopped by the limit: the next press picks them up. */
  waiting: SeasonEpisode[];
  /** Why it stopped early, when something went wrong (not the limit). */
  error: string | null;
  usedUp: boolean;
}

/**
 * Fetch what fits: episode by episode, until today's downloads are gone.
 * An episode with no good match uses none, so the next one is tried.
 */
export async function fetchSeason(
  needed: SeasonEpisode[],
  left: number,
  fetchOne: (episode: SeasonEpisode) => Promise<SeasonFetch>,
  progress?: (episode: SeasonEpisode) => void,
  explain: (e: unknown) => string = String
): Promise<SeasonResult> {
  const result: SeasonResult = { fetched: [], noMatch: [], waiting: [], error: null, usedUp: false };
  let downloads = 0;
  for (const episode of needed) {
    if (downloads >= left || result.usedUp || result.error) {
      result.waiting.push(episode);
      continue;
    }
    progress?.(episode);
    try {
      const got = await fetchOne(episode);
      if (got.outcome === 'fetched') {
        downloads++;
        result.fetched.push(episode);
      } else if (got.outcome === 'had') result.fetched.push(episode);
      else if (got.outcome === 'used_up') {
        result.usedUp = true;
        result.waiting.push(episode);
      } else result.noMatch.push(episode);
    } catch (e) {
      result.error = explain(e);
      result.waiting.push(episode);
    }
  }
  if (downloads >= left && result.waiting.length > 0) result.usedUp = true;
  return result;
}

/** Said after: what was fetched, what had no good match, what waits and until when. */
export function afterWords(result: SeasonResult, name: string, reset: string | null, now: number): string {
  const parts: string[] = [];
  const n = result.fetched.length;
  parts.push(n === 0 ? `No ${name} subtitles fetched.` : `Fetched ${name} subtitles for ${n} episode${n === 1 ? '' : 's'}.`);
  if (result.noMatch.length > 0) {
    parts.push(`No good match on OpenSubtitles, so none guessed: ${list(result.noMatch)}.`);
  }
  if (result.waiting.length > 0) {
    if (result.error) {
      parts.push(`${result.error} Still waiting: ${list(result.waiting)}. Press again to try them.`);
    } else {
      parts.push(
        `Still waiting: ${list(result.waiting)}. Today's downloads are used up; more ${resetWords(reset, now)}. The same press then picks them up.`
      );
    }
  }
  return parts.join(' ');
}
