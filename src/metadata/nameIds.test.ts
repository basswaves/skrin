/** Ids from names reach TMDB through resolveIds: exact, or nothing — never a guess. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const p = vi.hoisted(() => ({
  tmdbExists: vi.fn(),
  tmdbFindByImdb: vi.fn(),
  tmdbFindByTvdb: vi.fn(),
  tvmazeLookupByImdb: vi.fn(),
  tvmazeLookupByTvdb: vi.fn(),
}));
vi.mock('./providers', () => p);
vi.mock('./wikidata', () => ({ wikidataFindByImdb: vi.fn(), wikidataFindByTmdb: vi.fn() }));
vi.mock('./imdbOffline', () => ({ imdbGet: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

import { resolveIds } from './nfo';

const keys = { tmdb: 'k', omdb: null, offline: false } as never;
const ids = (o: Partial<{ tmdb: string; imdb: string; tvdb: string }>) => ({
  tmdb: null,
  imdb: null,
  tvdb: null,
  ...o,
});

beforeEach(() => {
  Object.values(p).forEach((f) => f.mockReset());
  p.tmdbFindByImdb.mockResolvedValue(null);
  p.tmdbFindByTvdb.mockResolvedValue(null);
  p.tvmazeLookupByImdb.mockResolvedValue(null);
  p.tvmazeLookupByTvdb.mockResolvedValue(null);
});

describe('resolveIds with name ids', () => {
  it('takes a TMDB id TMDB knows', async () => {
    p.tmdbExists.mockResolvedValue(true);
    expect(await resolveIds(ids({ tmdb: '603' }), false, keys)).toMatchObject({
      provider: 'tmdb',
      providerId: '603',
    });
    expect(p.tmdbExists).toHaveBeenCalledWith('k', '603', false);
  });

  it('an unknown TMDB id is no answer (normal matching follows)', async () => {
    p.tmdbExists.mockResolvedValue(false);
    expect(await resolveIds(ids({ tmdb: '999999999' }), false, keys)).toBeNull();
  });

  it('an unknown TMDB id falls to the IMDb id beside it', async () => {
    p.tmdbExists.mockResolvedValue(false);
    p.tmdbFindByImdb.mockResolvedValue('603');
    expect(await resolveIds(ids({ tmdb: '1', imdb: 'tt0133093' }), false, keys)).toMatchObject({
      providerId: '603',
      via: 'imdb:tt0133093',
    });
  });

  it('a show’s tvdb id is looked up on TMDB', async () => {
    p.tmdbFindByTvdb.mockResolvedValue('1396');
    expect(await resolveIds(ids({ tvdb: '81189' }), true, keys)).toMatchObject({
      provider: 'tmdb',
      providerId: '1396',
      via: 'tvdb:81189',
    });
    expect(p.tmdbFindByTvdb).toHaveBeenCalledWith('k', '81189', true);
  });

  it('a tvdb id on a film is not looked up', async () => {
    expect(await resolveIds(ids({ tvdb: '81189' }), false, keys)).toBeNull();
    expect(p.tmdbFindByTvdb).not.toHaveBeenCalled();
  });
});
