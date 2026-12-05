/**
 * The season as a list in the player (round 15 C; PLAN "Episodes list in the
 * player"): beside the picture as the chapter list is, the episode playing
 * marked, watched ones ticked, each row its picture, number, name and length.
 * Other seasons are one step away on the row at the top. Choosing an episode
 * plays it the way Next does (Player.tsx), so the show's chosen version,
 * sound and subtitles carry over. A row whose picture is not known has the
 * title page's empty still — never a picture made up for it.
 */
import { useCallback, useEffect, useState } from 'react';
import Art from '../ui/Art';
import FocusButton from '../ui/FocusButton';
import { FocusProvider } from '../ui/FocusGroup';
import { useFocusGroup } from '../ui/focusGroups';
import { navFocus } from '../ui/focusStore';
import { TAB_EVENT } from '../ui/gamepad';
import {
  lengthLabel,
  seasonName,
  seasonSwitchLabel,
  type EpisodeRow,
  type Playing,
  type Season,
} from './seasonList';

/** The panel: a closed menu on the focus engine, which lands on the episode playing. */
export const EPISODE_PANEL_KEY = 'player-episode-panel';
const episodeKey = (season: number, episode: number) => `player-episode-${season}-${episode}`;
const seasonKey = (season: number) => `player-episode-season-${season}`;

/**
 * A component of its own for the reason TrackPanel is: `useFocusable` reads
 * the focus context of the component it is called in.
 */
export default function EpisodePanel({
  seasons,
  playing,
  onPlay,
  onClose,
}: {
  seasons: Season[];
  playing: Playing;
  onPlay: (row: EpisodeRow) => void;
  onClose: () => void;
}) {
  const [shown, setShown] = useState(playing.season);
  const season = seasons.find((s) => s.season === shown) ?? seasons[0];
  const landOn =
    season && season.season === playing.season
      ? episodeKey(playing.season, playing.episode)
      : season
        ? episodeKey(season.season, season.episodes[0]?.episode ?? 0)
        : undefined;
  // A closed menu, as the chapter list is (docs/GOTCHAS.md): the ring stays
  // in the list, Back closes it, and it opens on the episode playing.
  const { ref, focusKey } = useFocusGroup<HTMLElement>('menu', {
    focusKey: EPISODE_PANEL_KEY,
    current: landOn,
  });

  // Another season's rows replace these: the ring goes onto its switch first
  // (GOTCHAS, focus parked on an unmounted component).
  const switchSeason = useCallback((next: number) => {
    navFocus(seasonKey(next));
    setShown(next);
  }, []);
  // LB / RB on a game controller: the season before or after, as they switch
  // the Audio & subtitles panel's tabs (gamepad.ts).
  useEffect(() => {
    const onPad = (e: Event) => {
      const at = seasons.findIndex((s) => s.season === shown);
      const step = (e as CustomEvent<number>).detail;
      const next = seasons[Math.min(seasons.length - 1, Math.max(0, at + step))];
      if (next && next.season !== shown) switchSeason(next.season);
    };
    window.addEventListener(TAB_EVENT, onPad);
    return () => window.removeEventListener(TAB_EVENT, onPad);
  }, [seasons, shown, switchSeason]);

  return (
    <FocusProvider value={focusKey}>
      <aside className="track-panel episode-panel" ref={ref} aria-label="Episodes">
        <SeasonRow seasons={seasons} shown={season?.season ?? shown} onSeason={switchSeason} onClose={onClose} />
        <div className="track-body episode-list" role="list" aria-label={season ? seasonName(season.season) : ''}>
          {season?.episodes.map((row) => {
            const isPlaying = row.season === playing.season && row.episode === playing.episode;
            return (
              <FocusButton
                key={`${row.season}:${row.episode}`}
                focusKey={episodeKey(row.season, row.episode)}
                className={`episode-option ${isPlaying ? 'active' : ''} ${row.watched ? 'watched' : ''}`}
                label={`${row.episode}. ${row.name ?? `Episode ${row.episode}`}${isPlaying ? ', playing' : ''}${row.watched ? ', watched' : ''}`}
                onSelect={() => onPlay(row)}
              >
                <span className="episode-option-still">
                  <Art
                    local={row.stillPath}
                    remote={row.stillUrl}
                    lazy
                    fallback={<span className="episode-still-empty" />}
                  />
                  {row.watched && (
                    <span className="episode-option-watched" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </span>
                <span className="episode-option-text">
                  <span className="episode-option-name">
                    <span className="episode-option-number">{row.episode}</span>
                    {row.name ?? `Episode ${row.episode}`}
                  </span>
                  <span className="episode-option-meta">
                    {isPlaying ? <span className="episode-option-playing">Playing</span> : null}
                    {lengthLabel(row.lengthMins)}
                  </span>
                </span>
              </FocusButton>
            );
          })}
        </div>
      </aside>
    </FocusProvider>
  );
}

/**
 * The panel's top row: the seasons, then close. A row of its own inside the
 * menu, so Left and Right move along it (as the Audio & subtitles tabs do);
 * OK or a click shows a season. With one season, its name and close.
 */
function SeasonRow({
  seasons,
  shown,
  onSeason,
  onClose,
}: {
  seasons: Season[];
  shown: number;
  onSeason: (season: number) => void;
  onClose: () => void;
}) {
  const { ref, focusKey } = useFocusGroup<HTMLDivElement>('row', { current: seasonKey(shown) });
  const many = seasons.length > 1;
  return (
    <FocusProvider value={focusKey}>
      <div className="track-tabs episode-seasons" ref={ref} role={many ? 'tablist' : undefined}>
        {many ? (
          <>
            <span className="episode-seasons-label">Season</span>
            {seasons.map((s) => (
              <FocusButton
                key={s.season}
                focusKey={seasonKey(s.season)}
                className={`track-tab ${s.season === shown ? 'current' : ''}`}
                label={seasonName(s.season)}
                onSelect={() => onSeason(s.season)}
              >
                {seasonSwitchLabel(s.season)}
              </FocusButton>
            ))}
          </>
        ) : (
          <span className="episode-seasons-label">{seasonName(shown)}</span>
        )}
        <FocusButton className="track-close" onSelect={onClose}>
          close
        </FocusButton>
      </div>
    </FocusProvider>
  );
}
