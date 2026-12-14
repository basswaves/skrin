import { invoke } from '@tauri-apps/api/core';
import { beforeEach, expect, it, vi } from 'vitest';
import { loadProviderKeys, matchFiles } from './match';
import { matchPending } from './matchPending';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('./match', () => ({ loadProviderKeys: vi.fn(), matchFiles: vi.fn() }));

const failed = Array.from({ length: 2000 }, (_, i) => ({
  id: i + 1,
  parsed_title: 'Show',
  parsed_season: 0,
  parsed_episode: i + 1,
  match_status: 'failed',
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(loadProviderKeys).mockResolvedValue({ tmdb: null, tmdbSource: null, omdb: null });
});

it('gets past 2,000 failed lookups and retries them only on the next scan', async () => {
  const later = [{ id: 2001, parsed_title: 'Zoo', match_status: 'parsed' }];
  vi.mocked(invoke)
    .mockResolvedValueOnce(failed)
    .mockResolvedValueOnce(later)
    .mockResolvedValueOnce(failed)
    .mockResolvedValueOnce([]);
  vi.mocked(matchFiles)
    .mockResolvedValueOnce({ matched: 0, unmatched: 2000, errors: ['provider down'] })
    .mockResolvedValueOnce({ matched: 1, unmatched: 0, errors: [] })
    .mockResolvedValueOnce({ matched: 2000, unmatched: 0, errors: [] });

  const progress = vi.fn();
  expect(await matchPending(progress)).toEqual({ matched: 1, unmatched: 2000, errors: ['provider down'] });
  expect(invoke).toHaveBeenNthCalledWith(2, 'list_unmatched', {
    limit: 2000,
    after: { title: 'Show', season: 0, episode: 2000, id: 2000 },
  });
  expect(loadProviderKeys).toHaveBeenCalledTimes(2);
  expect(await matchPending(progress)).toEqual({ matched: 2000, unmatched: 0, errors: [] });
  expect(invoke).toHaveBeenNthCalledWith(3, 'list_unmatched', { limit: 2000, after: null });
  expect(vi.mocked(matchFiles).mock.calls.map(([batch]) => batch)).toEqual([failed, later, failed]);
});

it('does not ask a provider when there is nothing to match', async () => {
  vi.mocked(invoke).mockResolvedValueOnce([]);
  expect(await matchPending(vi.fn())).toEqual({ matched: 0, unmatched: 0, errors: [] });
  expect(loadProviderKeys).not.toHaveBeenCalled();
  expect(matchFiles).not.toHaveBeenCalled();
});
