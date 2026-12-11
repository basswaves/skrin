/** An NFO and a name that name different titles: neither is picked. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('./nfo', async (orig) => ({
  ...(await orig<typeof import('./nfo')>()),
  nfoForGroup: vi.fn(async () => ({
    source: 'D:/Films/Some Film/movie.nfo',
    kind: 'movie',
    title: null,
    year: null,
    ids: { tmdb: '603', imdb: null, tvdb: null },
  })),
  resolveNfoIds: vi.fn(async () => ({ provider: 'tmdb', providerId: '603', via: 'tmdb:603' })),
  resolveIds: vi.fn(async (ids: { tmdb: string | null }) => ({
    provider: 'tmdb',
    providerId: ids.tmdb,
    via: `tmdb:${ids.tmdb}`,
  })),
}));

import { resolveGroup, type FileGroup } from './match';

const group = (name: string): FileGroup =>
  ({
    key: 'k',
    title: 'Some Film',
    year: 2010,
    isSeries: false,
    files: [{ id: 1, path: `D:/Films/Some Film/${name}`, parent_dir: 'D:/Films/Some Film', file_name: name }],
    maxSeason: null,
  }) as unknown as FileGroup;
const keys = { tmdb: 'k', omdb: null, offline: false } as never;

describe('NFO versus name', () => {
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
