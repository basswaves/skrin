import { describe, expect, it } from 'vitest';
import {
  afterWords,
  beforeWords,
  fetchSeason,
  hasLanguage,
  leftToday,
  planSeason,
  resetWords,
  type FileSubtitles,
  type SeasonEpisode,
  type SeasonFetch,
} from './seasonSubtitles';

const ep = (n: number): SeasonEpisode => ({ fileId: n, path: `/s/E${n}.mkv`, code: `S01E0${n}` });
const here = (n: number, h: Partial<FileSubtitles> = {}): FileSubtitles => ({
  file_id: n,
  built_in: [],
  beside: [],
  fetched: [],
  searchable: true,
  ...h,
});
const NOW = Date.parse('2026-12-06T12:00:00Z');

describe('skip rules', () => {
  it('reads a language however each source spells it', () => {
    expect(hasLanguage(['nor'], 'no')).toBe(true);
    expect(hasLanguage(['nb'], 'no')).toBe(true);
    expect(hasLanguage(['eng'], 'en')).toBe(true);
    expect(hasLanguage(['en', 'sv'], 'no')).toBe(false);
    expect(hasLanguage(['und'], 'en')).toBe(false);
  });

  it('skips an episode with the language inside, beside or fetched before; lists the unsearchable apart', () => {
    const plan = planSeason(
      [1, 2, 3, 4, 5, 6].map(ep),
      [
        here(1),
        here(2, { built_in: ['nor'] }),
        here(3, { beside: ['no'] }),
        here(4, { fetched: ['no'] }),
        here(5, { searchable: false }),
        here(6, { built_in: ['eng'] }),
      ],
      'no'
    );
    expect(plan.have).toBe(3);
    expect(plan.needed.map((e) => e.fileId)).toEqual([1, 6]);
    expect(plan.unsearchable.map((e) => e.fileId)).toEqual([5]);
  });

  it('an unsearchable episode that has the language is simply had', () => {
    const plan = planSeason([ep(1)], [here(1, { searchable: false, beside: ['no'] })], 'no');
    expect(plan).toEqual({ needed: [], unsearchable: [], have: 1 });
  });
});

describe('limit arithmetic', () => {
  it('what OpenSubtitles last said, until its reset time passes', () => {
    const later = '2026-12-07T01:00:00Z';
    expect(leftToday({ user: null, remaining: 2, reset: later }, NOW)).toBe(2);
    expect(leftToday({ user: null, remaining: 0, reset: later }, NOW)).toBe(0);
    expect(leftToday({ user: null, remaining: 0, reset: later }, Date.parse(later))).toBe(5);
    expect(leftToday({ user: 'me', remaining: 0, reset: '2026-12-05T01:00:00Z' }, NOW)).toBe(20);
  });

  it('the whole allowance when nothing has been said yet', () => {
    expect(leftToday({ user: null, remaining: null, reset: null }, NOW)).toBe(5);
    expect(leftToday({ user: 'me', remaining: null, reset: null }, NOW)).toBe(20);
    expect(leftToday({ user: null, remaining: -1, reset: null }, NOW)).toBe(0);
  });

  it('says the reset as a time, tomorrow or today', () => {
    expect(resetWords(null, NOW)).toBe('tomorrow');
    expect(resetWords('not a time', NOW)).toBe('tomorrow');
    expect(resetWords(new Date(NOW + 86_400_000).toISOString(), NOW)).toMatch(/^at .+ tomorrow$/);
    expect(resetWords(new Date(NOW + 60_000).toISOString(), NOW)).toMatch(/today$/);
  });

  it('"needs 8, 5 left today" before starting', () => {
    const plan = { needed: [1, 2, 3, 4, 5, 6, 7, 8].map(ep), unsearchable: [], have: 0 };
    expect(beforeWords(plan, 5, 'Norwegian', null, NOW)).toBe(
      'Needs 8, 5 left today. Fetches 5 now; the other 3 wait for the next press after the limit resets.'
    );
    expect(beforeWords(plan, 20, 'Norwegian', null, NOW)).toBe('Needs 8, 20 left today.');
    expect(beforeWords(plan, 7, 'Norwegian', null, NOW)).toBe(
      'Needs 8, 7 left today. Fetches 7 now; the other one waits for the next press after the limit resets.'
    );
    expect(beforeWords(plan, 0, 'Norwegian', null, NOW)).toBe(
      'Needs 8, none left today. More tomorrow: press again then.'
    );
    expect(beforeWords({ needed: [], unsearchable: [ep(4)], have: 3 }, 5, 'Norwegian', null, NOW)).toBe(
      'Every episode here that can be searched for has Norwegian subtitles — in the file, beside it, or fetched before. Not matched to an episode, so not searched for: S01E04.'
    );
  });
});

describe('fetching what fits', () => {
  const answers =
    (by: Record<number, SeasonFetch['outcome']>) =>
    async (e: SeasonEpisode): Promise<SeasonFetch> => {
      const outcome = by[e.fileId] ?? 'fetched';
      if (outcome === 'fetched') return { outcome, path: 'x', release: 'r' };
      if (outcome === 'had') return { outcome, path: 'x' };
      return { outcome } as SeasonFetch;
    };

  it('stops at what is left; a no-match uses no download, so the next is tried', async () => {
    const tried: number[] = [];
    const result = await fetchSeason([1, 2, 3, 4, 5].map(ep), 2, async (e) => {
      tried.push(e.fileId);
      return answers({ 2: 'no_match' })(e);
    });
    expect(tried).toEqual([1, 2, 3]);
    expect(result.fetched.map((e) => e.fileId)).toEqual([1, 3]);
    expect(result.noMatch.map((e) => e.fileId)).toEqual([2]);
    expect(result.waiting.map((e) => e.fileId)).toEqual([4, 5]);
    expect(result.usedUp).toBe(true);
  });

  it('OpenSubtitles saying "used up" stops it; the rest wait', async () => {
    const result = await fetchSeason([1, 2, 3].map(ep), 5, answers({ 2: 'used_up' }));
    expect(result.fetched.map((e) => e.fileId)).toEqual([1]);
    expect(result.waiting.map((e) => e.fileId)).toEqual([2, 3]);
    expect(result.usedUp).toBe(true);
  });

  it('an error stops it and says so; nothing is guessed', async () => {
    const result = await fetchSeason(
      [1, 2].map(ep),
      5,
      async () => {
        throw new Error('offline');
      },
      undefined,
      (e) => (e as Error).message
    );
    expect(result.error).toBe('offline');
    expect(result.waiting.map((e) => e.fileId)).toEqual([1, 2]);
    expect(result.usedUp).toBe(false);
  });

  it('says what was fetched, what had no good match, and what waits until when', () => {
    const words = afterWords(
      { fetched: [ep(1), ep(3)], noMatch: [ep(2)], waiting: [ep(4)], error: null, usedUp: true },
      'Norwegian',
      null,
      NOW
    );
    expect(words).toBe(
      'Fetched Norwegian subtitles for 2 episodes. No good match on OpenSubtitles, so none guessed: S01E02. Still waiting: S01E04. Today\'s downloads are used up; more tomorrow. The same press then picks them up.'
    );
    expect(
      afterWords({ fetched: [], noMatch: [], waiting: [ep(1)], error: 'Offline.', usedUp: false }, 'Norwegian', null, NOW)
    ).toBe('No Norwegian subtitles fetched. Offline. Still waiting: S01E01. Press again to try them.');
  });
});
