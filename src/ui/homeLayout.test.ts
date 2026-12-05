import { describe, expect, it } from 'vitest';
import { DEFAULT_HOME_ROWS, formatHomeLayout, moveRow, parseHomeLayout, showRow } from './homeLayout';

describe('home layout', () => {
  it('is every row in the usual order, all shown, when nothing was chosen', () => {
    const rows = parseHomeLayout(null);
    expect(rows.map((r) => r.kind)).toEqual(DEFAULT_HOME_ROWS);
    expect(rows.every((r) => !r.hidden)).toBe(true);
  });

  it('round-trips an order and a hidden row', () => {
    let rows = parseHomeLayout(null);
    rows = moveRow(rows, 'genres', -1);
    rows = showRow(rows, 'playlists', false);
    const again = parseHomeLayout(formatHomeLayout(rows));
    expect(again).toEqual(rows);
    const genres = again.findIndex((r) => r.kind === 'genres');
    const ready = again.findIndex((r) => r.kind === 'readymade');
    expect(genres).toBeLessThan(ready);
    expect(again.find((r) => r.kind === 'playlists')?.hidden).toBe(true);
  });

  it('does not move past either end', () => {
    const rows = parseHomeLayout(null);
    expect(moveRow(rows, DEFAULT_HOME_ROWS[0], -1)).toEqual(rows);
    expect(moveRow(rows, DEFAULT_HOME_ROWS[DEFAULT_HOME_ROWS.length - 1], 1)).toEqual(rows);
  });

  it('keeps a row a newer Skrin adds, and drops one it no longer has', () => {
    const saved = JSON.stringify([
      { kind: 'genres', hidden: false },
      { kind: 'gone', hidden: true },
      { kind: 'continue', hidden: true },
    ]);
    const rows = parseHomeLayout(saved);
    expect(rows.slice(0, 2)).toEqual([
      { kind: 'genres', hidden: false },
      { kind: 'continue', hidden: true },
    ]);
    expect(rows.map((r) => r.kind).sort()).toEqual([...DEFAULT_HOME_ROWS].sort());
  });

  it('reads anything broken as the usual order', () => {
    expect(parseHomeLayout('not json').map((r) => r.kind)).toEqual(DEFAULT_HOME_ROWS);
    expect(parseHomeLayout('{"a":1}').map((r) => r.kind)).toEqual(DEFAULT_HOME_ROWS);
  });
});
