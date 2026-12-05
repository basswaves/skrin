import { describe, expect, it } from 'vitest';
import type { Episode } from '../ui/api';
import { lengthLabel, playingOf, seasonsOf, seasonSwitchLabel } from './seasonList';

const ep = (season: number, episode: number, more: Partial<Episode> = {}): Episode => ({
  id: season * 100 + episode,
  season,
  episode,
  name: `E${episode}`,
  overview: null,
  air_date: null,
  runtime_mins: 44,
  still_url: null,
  still_path: null,
  file_path: `S${season}E${episode}.mkv`,
  file_id: season * 100 + episode,
  watched: false,
  position_secs: null,
  duration_secs: null,
  ...more,
});

describe('seasonsOf', () => {
  it('orders seasons and episodes, Specials last, and leaves out episodes not held', () => {
    const seasons = seasonsOf([
      ep(2, 2),
      ep(0, 1),
      ep(1, 2),
      ep(1, 1),
      ep(2, 1),
      ep(1, 3, { file_id: null, file_path: null }),
    ]);
    expect(seasons.map((s) => s.season)).toEqual([1, 2, 0]);
    expect(seasons[0].episodes.map((e) => e.episode)).toEqual([1, 2]);
  });

  it('one row for an episode held twice: watched if either copy is', () => {
    const [s] = seasonsOf([ep(1, 1), ep(1, 1, { file_id: 999, file_path: 'copy.mkv', watched: true })]);
    expect(s.episodes).toHaveLength(1);
    expect(s.episodes[0]).toMatchObject({ fileId: 101, watched: true });
  });

  it("the file's own length where read, else the provider's, else none", () => {
    const [s] = seasonsOf([
      ep(1, 1, { duration_secs: 2590 }),
      ep(1, 2),
      ep(1, 3, { runtime_mins: null }),
    ]);
    expect(s.episodes.map((e) => lengthLabel(e.lengthMins))).toEqual(['43 min', '44 min', '']);
  });

  it('no made-up picture: a row without a still has none', () => {
    const [s] = seasonsOf([ep(1, 1)]);
    expect(s.episodes[0].stillPath).toBeNull();
    expect(s.episodes[0].stillUrl).toBeNull();
  });
});

describe('playingOf', () => {
  const files = [
    { file_id: 101, path: 'a', size_bytes: 1, season: 1, episode: 1, episode_last: null },
    { file_id: 555, path: 'b', size_bytes: 1, season: 1, episode: 2, episode_last: null },
  ];
  it('finds the episode by any copy of it', () => {
    expect(playingOf(555, files, [ep(1, 2)])).toEqual({ season: 1, episode: 2 });
  });
  it("falls back to the detail's rows, and is null for a file not among them", () => {
    expect(playingOf(202, [], [ep(2, 2)])).toEqual({ season: 2, episode: 2 });
    expect(playingOf(7, files, [ep(1, 1)])).toBeNull();
    expect(playingOf(null, files, [ep(1, 1)])).toBeNull();
  });
});

it('names a season on its switch', () => {
  expect(seasonSwitchLabel(0)).toBe('Specials');
  expect(seasonSwitchLabel(3)).toBe('3');
});
