import { describe, expect, it } from 'vitest';
import { drawPick, somethingMode } from './somethingAtOnce';
import type { Title } from './api';

const film = (id: number, watched = false): Title =>
  ({ id, kind: 'movie', watched, progress: null, episodes_watched: 0 }) as unknown as Title;

describe('Play something mode (#43)', () => {
  it('asks first unless it says now', () => {
    expect(somethingMode(null)).toBe('ask');
    expect(somethingMode(undefined)).toBe('ask');
    expect(somethingMode('ask')).toBe('ask');
    expect(somethingMode('garbage')).toBe('ask');
    expect(somethingMode('now')).toBe('now');
  });

  it('picks only what may be picked, and nothing when all is watched', () => {
    const pool = { titles: [film(9001, true), film(9002)], from: null };
    expect(drawPick(pool, [])?.id).toBe(9002);
    expect(drawPick({ titles: [film(9003, true)], from: null }, [])).toBeNull();
  });
});
