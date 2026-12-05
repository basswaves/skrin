/**
 * The show page's "Find <language> subtitles for season N" (seasonSubtitles.ts):
 * one press counts what the season needs and what today allows and says so;
 * a second ("Fetch N") fetches what fits and says what was done, what had no
 * good match and what waits for the next press.
 */
import { useCallback, useEffect, useState } from 'react';
import { userError } from './errors';
import type { Episode } from './api';
import { languageName, systemLanguage, canonicalLang } from '../player/language';
import { readLanguageDefaults } from '../player/trackChoice';
import { subtitleStatus } from '../player/onlineSubtitles';
import {
  afterWords,
  beforeWords,
  fetchSeason,
  leftToday,
  planSeason,
  seasonSubtitle,
  subtitlesHere,
  type SeasonEpisode,
} from './seasonSubtitles';

type Phase =
  | { kind: 'idle' }
  | { kind: 'confirm'; needed: SeasonEpisode[]; fits: number }
  | { kind: 'fetching'; code: string };

/** The episodes as the messages name them. */
function seasonEpisodes(episodes: Episode[]): SeasonEpisode[] {
  return episodes
    .filter((e) => e.file_path && e.file_id !== null)
    .map((e) => ({
      fileId: e.file_id as number,
      path: e.file_path as string,
      code: `S${String(e.season).padStart(2, '0')}E${String(e.episode).padStart(2, '0')}`,
    }));
}

/** The first press: count, and say. Kept out of the hook (no try/catch there; GOTCHAS). */
async function count(episodes: SeasonEpisode[], language: string, name: string) {
  try {
    const [here, status] = await Promise.all([
      subtitlesHere(episodes.map((e) => e.fileId)),
      subtitleStatus(),
    ]);
    const plan = planSeason(episodes, here, language);
    const left = leftToday(status, Date.now());
    return {
      message: beforeWords(plan, left, name, status.reset, Date.now()),
      needed: plan.needed,
      fits: Math.min(left, plan.needed.length),
    };
  } catch (e) {
    return { message: userError(e), needed: [], fits: 0 };
  }
}

/** The second press: fetch what fits, then say how it went. */
async function fetchAll(
  needed: SeasonEpisode[],
  fits: number,
  language: string,
  name: string,
  progress: (episode: SeasonEpisode) => void
): Promise<string> {
  const result = await fetchSeason(
    needed,
    fits,
    (e) => seasonSubtitle(e.fileId, e.path, language),
    progress,
    userError
  );
  const status = await subtitleStatus().catch(() => null);
  return afterWords(result, name, status?.reset ?? null, Date.now());
}

export interface SeasonSubtitles {
  /** The button's words. */
  label: string;
  phase: Phase;
  message: string | null;
  onPress: () => void;
  onFetch: () => void;
  onCancel: () => void;
}

export function useSeasonSubtitles(episodes: Episode[], seasonKey: number | null, seasonWords: string): SeasonSubtitles | null {
  const [language, setLanguage] = useState<string | null>(null);
  const [available, setAvailable] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [message, setMessage] = useState<string | null>(null);

  // The language subtitles are wanted in, as the player picks it (useTracks):
  // Settings' choice, else the system's. Whether this copy can search at all.
  useEffect(() => {
    let live = true;
    void readLanguageDefaults().then((d) => {
      const [mode, lang] = d.subs.split(':');
      if (live) setLanguage(canonicalLang(mode !== 'off' && lang ? lang : systemLanguage()));
    });
    subtitleStatus()
      .then((s) => live && setAvailable(s.available))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  // What was said belongs to the season it was said about.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPhase({ kind: 'idle' });
    setMessage(null);
  }, [seasonKey]);

  const name = language ? (languageName(language) ?? language) : '';
  const onPress = useCallback(async () => {
    if (!language || phase.kind !== 'idle') return;
    const counted = await count(seasonEpisodes(episodes), language, name);
    setMessage(counted.message);
    if (counted.fits > 0) setPhase({ kind: 'confirm', needed: counted.needed, fits: counted.fits });
  }, [episodes, language, name, phase.kind]);

  const onFetch = useCallback(async () => {
    if (!language || phase.kind !== 'confirm') return;
    const { needed, fits } = phase;
    setPhase({ kind: 'fetching', code: needed[0]?.code ?? '' });
    const said = await fetchAll(needed, fits, language, name, (e) =>
      setPhase({ kind: 'fetching', code: e.code })
    );
    setMessage(said);
    setPhase({ kind: 'idle' });
  }, [language, name, phase]);

  const owned = episodes.some((e) => e.file_path && e.file_id !== null);
  if (!available || !language || !owned) return null;
  return {
    label:
      phase.kind === 'fetching'
        ? `Fetching ${name} subtitles… ${phase.code}`
        : `Find ${name} subtitles for ${seasonWords}`,
    phase,
    message,
    onPress: () => void onPress(),
    onFetch: () => void onFetch(),
    onCancel: () => {
      setPhase({ kind: 'idle' });
      setMessage(null);
    },
  };
}
