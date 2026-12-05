/**
 * The show's episodes for the player's Episodes list (seasonList.ts,
 * EpisodePanel.tsx): read once per file played, and again as the list opens,
 * so the watched marks are the database's of that moment. Nothing is read
 * for a film, a video outside the library or a file in a Videos folder: the
 * button is drawn only where the file is found among a show's episodes.
 */
import { useCallback, useEffect, useState } from 'react';
import { getTitleDetail } from '../ui/api';
import { titleVersions } from '../library/versions';
import type { PlaybackTarget } from './api';
import { playingOf, seasonsOf, type Playing, type Season } from './seasonList';

export interface EpisodeList {
  /** The show's name, as the next episode's label carries it. */
  show: string;
  seasons: Season[];
  playing: Playing;
}

export function useEpisodeList(target: PlaybackTarget) {
  /** The list, with the show it was read for: another show's list is never shown. */
  const [list, setList] = useState<(EpisodeList & { titleId: number }) | null>(null);
  const [asked, setAsked] = useState(0);
  const { titleId, fileId } = target;
  const library = titleId !== null && fileId !== null && !target.video && !target.resumeByPath;

  useEffect(() => {
    if (!library) {
      /* eslint-disable-next-line react-hooks/set-state-in-effect */
      setList(null);
      return;
    }
    let cancelled = false;
    void Promise.all([getTitleDetail(titleId), titleVersions(titleId).catch(() => [])])
      .then(([detail, files]) => {
        if (cancelled) return;
        const playing = detail.title.kind === 'series' ? playingOf(fileId, files, detail.episodes) : null;
        setList(
          playing ? { show: detail.title.title, seasons: seasonsOf(detail.episodes), playing, titleId } : null
        );
      })
      .catch((e) => {
        console.warn('episodes list unavailable', e);
        // Kept as it was on a re-read that failed: the list it had still plays.
        if (!cancelled && asked === 0) setList(null);
      });
    return () => {
      cancelled = true;
    };
    // `asked` re-reads; a failed re-read keeps what was there (above).
  }, [library, titleId, fileId, asked]);

  /** Read again: as the list opens, for the watched marks of now. */
  const reread = useCallback(() => setAsked((n) => n + 1), []);
  // Kept while the next file of the same show is read: the button stays where
  // the ring returns to after a choice (GOTCHAS, focus parked on an unmounted
  // component); the episode marked playing follows once the read is in.
  const episodes: EpisodeList | null = library && list && list.titleId === titleId ? list : null;
  return { episodes, rereadEpisodes: reread };
}
