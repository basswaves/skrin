import { describe, expect, it } from 'vitest';
import { letterOf, lettersIn } from './letterJump';

describe('letters of a title-ordered grid', () => {
  it('files accents with their letter, and digits, signs and other scripts under #', () => {
    expect(letterOf('éclair')).toBe('E');
    expect(letterOf('  banana')).toBe('B');
    expect(letterOf('2001')).toBe('#');
    expect(letterOf('(untitled)')).toBe('#');
    expect(letterOf('東京')).toBe('#');
    expect(letterOf('')).toBe('#');
  });

  it('lists each letter once, in the order of the grid', () => {
    expect(lettersIn(['9', 'Apple', 'Avocado', 'Cherry'])).toEqual([
      { letter: '#', index: 0 },
      { letter: 'A', index: 1 },
      { letter: 'C', index: 3 },
    ]);
    expect(lettersIn(['Cherry', 'Apple']).map((l) => l.letter)).toEqual(['C', 'A']);
  });
});
