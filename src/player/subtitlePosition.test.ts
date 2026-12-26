import { beforeEach, describe, expect, it, vi } from 'vitest';

const stored = new Map<string, string>();
/** Writes asked for and not yet answered, in the order they arrived. */
const pending: { key: string; value: string; finish: () => void }[] = [];
let active = 0;
let peak = 0;
let unreadable = false;

vi.mock('../metadata/api', () => ({
  getSetting: async (key: string) => {
    if (unreadable) throw new Error('unreadable');
    return stored.get(key) ?? null;
  },
  setSetting: (key: string, value: string) =>
    new Promise<void>((resolve) => {
      active += 1;
      peak = Math.max(peak, active);
      pending.push({
        key,
        value,
        finish: () => {
          active -= 1;
          stored.set(key, value);
          resolve();
        },
      });
    }),
}));

import {
  clampSubtitlePosition,
  describeSubtitlePosition,
  isSubtitlePositionNotice,
  parseSubtitlePosition,
  positionLabel,
  readSubtitlePosition,
  saveSubtitlePosition,
  stepSubtitlePosition,
  SUB_POSITION_KEY,
  SUB_POSITION_MAX,
  SUB_POSITION_MIN,
  SUB_POSITION_STEP,
  subtitlePositionNotice,
} from './subtitlePosition';

beforeEach(() => {
  stored.clear();
  pending.length = 0;
  active = 0;
  peak = 0;
  unreadable = false;
});

describe('subtitle position', () => {
  it('steps in 2% and stays between 20% down and 80% up', () => {
    expect(SUB_POSITION_STEP).toBe(2);
    expect(SUB_POSITION_MIN).toBe(-20);
    expect(SUB_POSITION_MAX).toBe(80);
    expect(clampSubtitlePosition(0)).toBe(0);
    expect(clampSubtitlePosition(6)).toBe(6);
    expect(clampSubtitlePosition(3)).toBe(4);
    expect(clampSubtitlePosition(999)).toBe(80);
    expect(clampSubtitlePosition(-999)).toBe(-20);
    expect(clampSubtitlePosition(Number.NaN)).toBe(0);
    expect(clampSubtitlePosition(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampSubtitlePosition(-0)).toBe(0);
  });

  it('reads a stored offset, with anything missing or damaged as 0', () => {
    expect(parseSubtitlePosition(null)).toBe(0);
    expect(parseSubtitlePosition('')).toBe(0);
    expect(parseSubtitlePosition('   ')).toBe(0);
    expect(parseSubtitlePosition('not a number')).toBe(0);
    expect(parseSubtitlePosition('Infinity')).toBe(0);
    expect(parseSubtitlePosition('6')).toBe(6);
    expect(parseSubtitlePosition('-4')).toBe(-4);
    expect(parseSubtitlePosition('500')).toBe(80);
    expect(parseSubtitlePosition('-500')).toBe(-20);
  });

  it('moves one step, stops at the bounds, and resets to 0', () => {
    expect(stepSubtitlePosition(0, 2)).toBe(2);
    expect(stepSubtitlePosition(6, 2)).toBe(8);
    expect(stepSubtitlePosition(6, -2)).toBe(4);
    expect(stepSubtitlePosition(80, 2)).toBe(80);
    expect(stepSubtitlePosition(-20, -2)).toBe(-20);
    expect(stepSubtitlePosition(6, 2, true)).toBe(0);
    expect(stepSubtitlePosition(-20, -2, true)).toBe(0);
  });

  it('says the offset in the panel and in words', () => {
    expect(positionLabel(0)).toBe('Default');
    expect(positionLabel(6)).toBe('6% up');
    expect(positionLabel(-4)).toBe('4% down');
    expect(describeSubtitlePosition(0)).toBe('Subtitles at their default position');
    expect(describeSubtitlePosition(6)).toBe('Subtitles 6% up');
    expect(describeSubtitlePosition(-4)).toBe('Subtitles 4% down');
  });

  it('says a short notice for steps and for reset, and knows its own notices', () => {
    expect(subtitlePositionNotice(4)).toBe('Subtitles 4% up, for every film');
    expect(subtitlePositionNotice(0)).toBe('Subtitles at their default position, for every film');
    expect(isSubtitlePositionNotice('Subtitles 4% up, for every film')).toBe(true);
    expect(isSubtitlePositionNotice('Subtitles at their default position, for every film')).toBe(true);
    expect(isSubtitlePositionNotice('Subtitles 1 s later, for this file')).toBe(false);
    expect(isSubtitlePositionNotice('Sound delayed by 20 ms for this device')).toBe(false);
    expect(isSubtitlePositionNotice('Full screen in TV mode')).toBe(false);
  });
});

describe('keeping the offset', () => {
  it('reads the saved value, and 0 when the setting cannot be read', async () => {
    stored.set(SUB_POSITION_KEY, '6');
    expect(await readSubtitlePosition()).toBe(6);
    unreadable = true;
    expect(await readSubtitlePosition()).toBe(0);
  });

  it('saves a clamped plain number, one write at a time, last press kept', async () => {
    const first = saveSubtitlePosition(999);
    const second = saveSubtitlePosition(4);
    await Promise.resolve();
    await Promise.resolve();
    // The second waits for the first instead of racing it.
    expect(pending).toHaveLength(1);
    expect(pending[0].value).toBe('80');
    pending.shift()!.finish();
    await first;
    await Promise.resolve();
    await Promise.resolve();
    expect(pending).toHaveLength(1);
    expect(pending[0].value).toBe('4');
    pending.shift()!.finish();
    await second;
    expect(peak).toBe(1);
    expect(stored.get(SUB_POSITION_KEY)).toBe('4');
  });

  it('a read waits for a save already under way', async () => {
    const saved = saveSubtitlePosition(8);
    await Promise.resolve();
    await Promise.resolve();
    const read = readSubtitlePosition();
    let done = false;
    void read.then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(done).toBe(false);
    pending.shift()!.finish();
    await saved;
    expect(await read).toBe(8);
  });
});
