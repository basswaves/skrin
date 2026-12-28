import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Turns } from './pictureTurns';

const GIVE_BACK_MS = 10_000;

function make() {
  const turns = new Turns(4, GIVE_BACK_MS);
  const went: string[] = [];
  /** How far each is from the screen; null is too far to be asked for. */
  const far: Record<string, number | null> = {};
  const ask = (name: string, distance: number | null = 0) => {
    far[name] = distance;
    return turns.join({ rank: () => far[name], go: () => went.push(name) });
  };
  return { turns, went, far, ask };
}

describe('pictures asked for four at a time', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('asks for four, and for one more as each is over', () => {
    const { went, ask } = make();
    const over = ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => ask(n));
    expect(went).toEqual(['a', 'b', 'c', 'd']);
    over[1]();
    expect(went).toEqual(['a', 'b', 'c', 'd', 'e']);
    // Over once, however often it is said (loaded, then taken off the screen).
    over[1]();
    expect(went).toHaveLength(5);
  });

  it('gives the place of one never answered to the next', () => {
    const { went, ask } = make();
    const over = ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => ask(n));
    vi.advanceTimersByTime(GIVE_BACK_MS - 1);
    expect(went).toHaveLength(4);
    vi.advanceTimersByTime(1);
    expect(went).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    // Answered after all: its place is not given back a second time.
    over[0]();
    const more = ['g', 'h', 'i'].map((n) => ask(n));
    expect(went).toHaveLength(8);
    more[0]();
    expect(went).toHaveLength(9);
  });

  it('forgets one taken off the screen while it waited', () => {
    const { went, ask } = make();
    const over = ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => ask(n));
    over[4]();
    over[0]();
    expect(went).toEqual(['a', 'b', 'c', 'd', 'f']);
  });

  it('takes what is on screen now before what was scrolled past', () => {
    const { turns, went, far, ask } = make();
    const over = ['a', 'b', 'c', 'd', 'past', 'gone', 'here'].map((n) => ask(n));
    Object.assign(far, { past: 900, gone: null });
    over[0]();
    expect(went[went.length - 1]).toBe('here');
    over[1]();
    expect(went[went.length - 1]).toBe('past');
    // Too far away: a free place is no reason to ask for it, until it is near again.
    over[2]();
    expect(went).toHaveLength(6);
    far.gone = 0;
    turns.next();
    expect(went[went.length - 1]).toBe('gone');
  });
});
