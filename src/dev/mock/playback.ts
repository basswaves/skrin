/** The mock backend's answers: Progress, resume, up next (playback.rs). */
import type { Progress, TitlePrefs } from '../../player/api';
import {
  files,
  playback,
  looseProgress,
  samePlace,
  traktResumeSync,
  prefs,
  dismissed,
  episodeRef,
  episodesOf,
  mockRemoved,
  adjacent,
  saveProgress,
  continueWatching,
  flag,
  num,
  live,
} from './state';
import type { Handler } from './state';

function progressOf(fileId: number): Progress | null {
  const row = playback.get(fileId);
  if (!row) {
    // As playback.rs `kept_for`: the place kept by its path, no drive asked.
    const path = files.find((f) => f.id === fileId)?.path ?? '';
    const at = [...looseProgress.keys()].find((kept) => samePlace(kept, path));
    const kept = at === undefined ? undefined : looseProgress.get(at);
    return kept
      ? { position_secs: kept.position, duration_secs: kept.duration, completed: false, kept_size: 1 }
      : null;
  }
  return row
    ? {
        position_secs: row.position,
        duration_secs: row.duration,
        completed: row.completed,
        fraction: row.fraction ?? null,
      }
    : null;
}

export const playbackHandlers: Record<string, Handler> = {
  // playback
  // `kinemaMockSlowProgress` (ms) answers late, as a busy database does.
  get_progress: (a) => {
    const answer = progressOf(num(a, 'fileId'));
    const slow = Number(flag('kinemaMockSlowProgress') ?? 0) || 0;
    return slow ? new Promise((resolve) => window.setTimeout(() => resolve(answer), slow)) : answer;
  },
  short_recording: () => null,
  trakt_resume_sync: () => traktResumeSync(),
  save_progress: (a) => {
    // A test can make saving fail, as a full disk does (e2e/save-fails).
    const failure = (window as unknown as { __mockSaveError?: string }).__mockSaveError;
    if (failure) throw failure;
    return saveProgress(
      num(a, 'fileId'),
      num(a, 'positionSecs'),
      (a.durationSecs as number | null) ?? null,
      (a.creditsStart as number | null) ?? null
    );
  },
  set_watched: (a) => {
    const id = num(a, 'fileId');
    // As playback.rs `mark_watched`: the length already known is kept.
    if (a.watched)
      playback.set(id, {
        position: 0,
        duration: playback.get(id)?.duration ?? null,
        completed: true,
        updated: ++live.clock,
      });
    else {
      playback.delete(id);
      // As playback.rs `forget_loose`: the place kept by its path goes too.
      const path = files.find((f) => f.id === id)?.path ?? '';
      for (const kept of [...looseProgress.keys()]) if (samePlace(kept, path)) looseProgress.delete(kept);
    }
    return null;
  },
  continue_watching: () => continueWatching(),
  dismiss_continue: (a) => {
    dismissed.set(num(a, 'titleId'), ++live.clock);
    return null;
  },
  next_episode: (a) => adjacent(num(a, 'fileId'), true),
  previous_episode: (a) => adjacent(num(a, 'fileId'), false),
  // `kinemaMockSlowNextUp` (ms) answers after the episode list, as a slow
  // box's database can.
  first_unwatched_episode: (a) => {
    const list = episodesOf(num(a, 'titleId')).filter((f) => !mockRemoved.has(f.id));
    const first = list.find((f) => !playback.get(f.id)?.completed) ?? list[0];
    const answer = first ? episodeRef(first) : null;
    const slow = Number(flag('kinemaMockSlowNextUp') ?? 0) || 0;
    return slow ? new Promise((resolve) => window.setTimeout(() => resolve(answer), slow)) : answer;
  },
  // The mock's titles say no original language: the file's choice stands.
  get_original_language: () => null,
  get_title_prefs: (a) =>
    prefs.get(num(a, 'titleId')) ?? {
      audio_lang: null,
      sub_lang: null,
      sub_enabled: true,
      sub2_lang: null,
      chosen: false,
    },
  set_title_prefs: (a) => {
    prefs.set(num(a, 'titleId'), { sub2_lang: null, ...(a.prefs as TitlePrefs), chosen: true });
    return null;
  },
  get_skip_markers: (a) => files.find((f) => f.path === a.path)?.markers ?? null,
  is_episode: (a) => (files.find((f) => f.path === a.path)?.episode ?? null) !== null,
};
