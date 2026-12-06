import { describe, expect, it } from 'vitest';
import { ageOf, pathInRoots, rootAllowed, stepsFor, titleAllowed, type ChildRules } from './child';

describe('a child\u2019s rating ceiling', () => {
  it('uses the country\u2019s own steps', () => {
    expect(stepsFor('DK').steps).toEqual(['A', '7', '11', '15']);
    expect(stepsFor('US').steps).toEqual(['G', 'PG', 'PG-13', 'R', 'NC-17']);
    // A country not in the table: ages.
    expect(stepsFor('XX').steps).toEqual(['7', '12', '15', '18']);
    expect(stepsFor(null).steps).toEqual(['7', '12', '15', '18']);
  });

  it('reads a label as an age, TV labels too', () => {
    expect(ageOf('A', 'DK')).toBe(0);
    expect(ageOf('TV-14', 'US')).toBe(14);
    expect(ageOf('PG-13', 'US')).toBe(13);
    expect(ageOf('MA15+', 'AU')).toBe(15);
    expect(ageOf('K-12', 'FI')).toBe(12);
    // Elsewhere, the digits a label carries; none, no age.
    expect(ageOf('12A', 'XX')).toBe(12);
    expect(ageOf('U', 'XX')).toBeNull();
    expect(ageOf(null, 'DK')).toBeNull();
  });

  const rules: ChildRules = { ceiling: '11', roots: [1, 7] };
  const film = (certifications: string | null, root_ids = [1]) => ({ certifications, root_ids });

  it('hides a title over the ceiling and keeps one under it', () => {
    expect(titleAllowed(film('DK=15\tUS=R'), rules, 'DK')).toBe(false);
    expect(titleAllowed(film('DK=11'), rules, 'DK')).toBe(true);
    expect(titleAllowed(film('DK=7'), rules, 'DK')).toBe(true);
  });

  it('shows a title with no rating here only from an allowed folder', () => {
    // Another country's rating is not this one's.
    expect(titleAllowed(film('US=R'), rules, 'DK')).toBe(true);
    expect(titleAllowed(film(null, [7]), rules, 'DK')).toBe(true);
    expect(titleAllowed(film(null, [3]), rules, 'DK')).toBe(false);
    expect(titleAllowed(film('DK=7', [3]), rules, 'DK')).toBe(false);
  });

  it('leaves a grown-up\u2019s list alone', () => {
    expect(titleAllowed(film('DK=15', [3]), null, 'DK')).toBe(true);
  });

  it('with no folder list, every film and show folder and no Videos folder', () => {
    const none: ChildRules = { ceiling: null, roots: [] };
    const videos = new Set([2]);
    expect(rootAllowed(1, none, videos)).toBe(true);
    expect(rootAllowed(2, none, videos)).toBe(false);
  });

  it('knows a file in a folder, whatever the slashes', () => {
    expect(pathInRoots('D:\\Videos\\clip.mp4', [{ path: 'D:/Videos' }])).toBe(true);
    expect(pathInRoots('D:/Videos2/clip.mp4', [{ path: 'D:/Videos/' }])).toBe(false);
  });
});
