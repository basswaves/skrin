/** An NFO and a name that name different titles: neither is picked. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { tmdbExists } from './providers';
import { matchFiles, resolveGroup, type FileGroup, type ProviderKeys } from './match';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('./providers', async (orig) => ({
  ...(await orig<typeof import('./providers')>()),
  tmdbExists: vi.fn(async () => true),
  tmdbGetTitle: vi.fn(),
}));

const movie = {
  source: 'D:/Films/Some Film/movie.nfo',
  kind: 'movie',
  title: null,
  year: null,
  ids: { tmdb: '603', imdb: null, tvdb: null },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === 'read_nfo' ? movie : null));
});

const group = (name: string): FileGroup =>
  ({
    key: 'k',
    title: 'Some Film',
    year: 2010,
    isSeries: false,
    files: [{
      id: 1,
      path: `D:/Films/Some Film/${name}`,
      parent_dir: 'D:/Films/Some Film',
      file_name: name,
      parsed_title: 'Some Film',
      parsed_kind: 'movie',
      parsed_year: 2010,
      parsed_season: null,
      parsed_episode: null,
    }],
    maxSeason: null,
  }) as unknown as FileGroup;
const keys: ProviderKeys = { tmdb: 'k', tmdbSource: 'own', omdb: null, offline: false };

describe('NFO versus name', () => {
  it('retries a failed NFO lookup, then records the conflict when both IDs resolve', async () => {
    const { files } = group('Some Film {tmdb-27205}.mkv');
    vi.mocked(tmdbExists).mockRejectedValueOnce(new Error('lookup timed out'));

    const first = await matchFiles(files, keys, () => undefined);
    expect(first).toMatchObject({ matched: 0, unmatched: 1 });
    expect(tmdbExists).toHaveBeenCalledExactlyOnceWith('k', '603', false);
    expect(invoke).toHaveBeenCalledWith('record_provider_failure', {
      fileIds: [1], reason: 'Some Film: lookup timed out',
    });
    expect(invoke).not.toHaveBeenCalledWith('record_refusal', expect.anything());

    const retry = await matchFiles(files, keys, () => undefined);
    expect(retry).toEqual({ matched: 0, unmatched: 1, errors: [] });
    expect(invoke).toHaveBeenCalledWith('record_refusal', {
      fileIds: [1], confidence: 0, reason: 'the name says tmdb:27205 but movie.nfo says tmdb:603',
    });
  });

  it('does not replace a failed offline IMDb lookup with the ID in the name', async () => {
    vi.mocked(invoke).mockResolvedValueOnce({ ...movie, ids: { imdb: 'tt0133093' } })
      .mockRejectedValueOnce(new Error('database busy'))
      .mockResolvedValueOnce({ imdbId: 'tt1375666', series: false });
    await expect(resolveGroup(group('Some Film {imdb-tt1375666}.mkv'), { ...keys, offline: true }))
      .rejects.toThrow('database busy');
  });

  it('still uses the name if the NFO ID is definitively unknown', async () => {
    vi.mocked(tmdbExists).mockResolvedValueOnce(false);
    const r = await resolveGroup(group('Some Film {tmdb-27205}.mkv'), keys);
    expect(r).toMatchObject({ matched: true, providerId: '27205' });
  });

  it('still uses the name without an NFO', async () => {
    vi.mocked(invoke).mockResolvedValueOnce(null);
    const r = await resolveGroup(group('Some Film {tmdb-27205}.mkv'), keys);
    expect(r).toMatchObject({ matched: true, providerId: '27205' });
  });

  it('disagreeing ids match nothing and the reason names both', async () => {
    const r = await resolveGroup(group('Some Film {tmdb-27205}.mkv'), keys);
    expect(r.matched).toBe(false);
    expect(r.providerId).toBeNull();
    expect(r.reason).toContain('tmdb:27205');
    expect(r.reason).toContain('movie.nfo');
    expect(r.reason).toContain('tmdb:603');
  });

  it('agreeing ids match, NFO named', async () => {
    const r = await resolveGroup(group('Some Film {tmdb-603}.mkv'), keys);
    expect(r).toMatchObject({ matched: true, providerId: '603' });
    expect(r.reason).toContain('nfo:');
  });

  it('the NFO alone matches', async () => {
    const r = await resolveGroup(group('Some Film.mkv'), keys);
    expect(r).toMatchObject({ matched: true, providerId: '603' });
  });
});
