import { describe, expect, it } from 'vitest';
import { releaseSpeed } from './dragScroll';

describe('releaseSpeed', () => {
  it('is the speed of the last moments of a drag, in pixels per second', () => {
    const samples = [
      { t: 0, x: 500 },
      { t: 60, x: 440 },
      { t: 100, x: 400 },
    ];
    // The first sample is older than 80 ms at release: only the last two count.
    expect(releaseSpeed(samples, 100)).toBe(-1000);
  });

  it('is nothing when the pointer had stopped before it was let go', () => {
    expect(releaseSpeed([{ t: 0, x: 500 }, { t: 20, x: 400 }], 300)).toBe(0);
    expect(releaseSpeed([{ t: 100, x: 400 }], 100)).toBe(0);
  });
});
