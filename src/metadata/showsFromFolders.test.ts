/**
 * Files read as a show's from where they stand (`named`, `numbered`): grouped as
 * the show, unless an NFO of the file's own says it is a film.
 */
import { expect, it, vi } from 'vitest';
import type { MediaFile } from '../library/api';

const asked: string[] = [];
vi.mock('../net/offline', () => ({ refuseOffline: async () => undefined }));
vi.mock('@tauri-apps/plugin-http', () => ({
  fetch: vi.fn(async (url: string) => {
    asked.push(new URL(url).pathname + new URL(url).search.replace(/api_key=[^&]*&?/, ''));
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ results: [] }) };
  }),
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string, args: Record<string, unknown> = {}) =>
    command === 'read_nfo' && String(args.path).includes('Salt Coast')
      ? { kind: 'movie', source: 'x.nfo', title: 'The Salt Coast', year: 1977, ids: { tmdb: null, imdb: null, tvdb: null } }
      : null
  ),
}));

const { groupFiles, matchFiles } = await import('./match');

const file = (id: number, name: string, kind: string, episode: number | null) =>
  ({
    id,
    path: `D:/Movies/Lantern Road/${name}.mkv`,
    parent_dir: 'D:/Movies/Lantern Road',
    file_name: `${name}.mkv`,
    parsed_title: 'Lantern Road',
    parsed_year: null,
    parsed_season: null,
    parsed_episode: episode,
    parsed_kind: kind,
  }) as MediaFile;

it('looks for the show, once, for names alone and for a run of numbers', async () => {
  const files = [file(1, 'The Quiet Harbour', 'named', null), file(2, '02 - Two Bells', 'numbered', 2)];
  expect(groupFiles(files).map((g) => [g.title, g.isSeries, g.files.length])).toEqual([['Lantern Road', true, 2]]);
  asked.length = 0;
  await matchFiles(files, { tmdb: 'k', tmdbSource: 'own', omdb: null }, () => undefined);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.every((url) => url.startsWith('/3/search/tv'))).toBe(true);
});

it('takes a film’s own NFO over the folder it stands in', async () => {
  asked.length = 0;
  const film = file(3, '01 - The Salt Coast', 'numbered', 1);
  await matchFiles([film], { tmdb: 'k', tmdbSource: 'own', omdb: null }, () => undefined);
  expect(asked[0]).toMatch(/^\/3\/search\/movie\?.*The(\+|%20)Salt(\+|%20)Coast/);
  expect(asked.some((url) => url.includes('/search/tv'))).toBe(false);
});
