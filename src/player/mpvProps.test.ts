import { describe, expect, it } from 'vitest';
import {
  asMpvText,
  entryName,
  formatOf,
  isCatalogued,
  missingFrom,
  MPV_PROPERTIES,
  partParents,
  partsNotSeen,
  topLevel,
} from './mpvProps';

describe('the mpv property catalogue', () => {
  it('knows a written name by its entry, indexes and all', () => {
    expect(entryName('track-list/3/lang')).toBe('track-list/N/lang');
    expect(formatOf('track-list/12/selected')).toBe('flag');
    expect(formatOf('video-params/w')).toBe('int64');
    expect(isCatalogued('target-params/gamma')).toBe(false);
    expect(formatOf('af')).toBeUndefined(); // set only
  });

  it('reads nothing in the format that takes the process down', () => {
    for (const entry of Object.values(MPV_PROPERTIES) as { read?: string }[]) {
      expect(entry.read).not.toBe('node');
    }
  });

  it('sets as mpv text', () => {
    expect(asMpvText(true)).toBe('yes');
    expect(asMpvText(false)).toBe('no');
    expect(asMpvText(23.976)).toBe('23.976');
    expect(asMpvText('auto')).toBe('auto');
  });

  it('finds the catalogued names an mpv lacks, by their top level', () => {
    const all = [...new Set(Object.keys(MPV_PROPERTIES).map(topLevel))];
    expect(missingFrom(all.join(','))).toEqual({ missing: [], olderMpv: [] });
    const without = all.filter((n) => n !== 'vo-passes' && n !== 'video-target-params').join(',');
    const { missing, olderMpv } = missingFrom(without);
    expect(missing).toEqual(['vo-passes']);
    // Newer than mpv 0.37, which Ubuntu 24.04 has: accepted missing.
    expect(olderMpv).toEqual(
      Object.keys(MPV_PROPERTIES).filter((n) => topLevel(n) === 'video-target-params')
    );
  });

  it('lists parts not in what mpv printed, lists and their counts included', () => {
    const printed: Record<string, string | null> = Object.fromEntries(
      partParents().map((p) => [p, null])
    );
    printed['track-list'] = JSON.stringify([
      { type: 'video', id: 1 },
      { type: 'audio', lang: 'en' },
    ]);
    printed['video-params'] = JSON.stringify({ w: 3840, h: 2160 });
    const notSeen = partsNotSeen(printed);
    expect(notSeen).not.toContain('track-list/count');
    expect(notSeen).not.toContain('track-list/N/lang');
    expect(notSeen).toContain('track-list/N/codec');
    expect(notSeen).not.toContain('video-params/w');
    expect(notSeen).toContain('video-params/max-pq-y');
    expect(notSeen).toContain('osd-dimensions/w'); // not read
  });
});
