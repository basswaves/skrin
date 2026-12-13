import { describe, expect, it } from 'vitest';
import { ageOf, childCanPlay, pathInRoots, rootAllowed, stepsFor, titleAllowed, type ChildRules } from './child';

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

  it('allows nothing after the last folder is deselected', () => {
    const none: ChildRules = { ceiling: null, roots: [] };
    expect(rootAllowed(1, none)).toBe(false);
    expect(titleAllowed(film(null, [1, 2]), none, 'DK')).toBe(false);
    expect(childCanPlay({ path: '/Shows/a.mkv', titleId: 7 }, [], [{ id: 7 }])).toBe(false);
  });

  it('checks the actual copy as well as the title on a resume or player transition', () => {
    const folders = [{ path: '/Shows' }];
    const play = (path: string, titleId: number | null) =>
      childCanPlay({ path, titleId }, folders, [{ id: 7 }]);
    expect(play('/Shows/one.mkv', 7)).toBe(true);
    expect(play('/Other/two.mkv', 7)).toBe(false);
    expect(play('/shows/two.mkv', 7)).toBe(false);
    expect(play('/Shows/../Other/two.mkv', 7)).toBe(false);
    expect(play('/Shows/one.mkv', 8)).toBe(false);
    expect(play('/Other/clip.mkv', null)).toBe(false);
    expect(play('/Shows/Extras/clip.mkv', null)).toBe(true);
  });

  it('knows a file in a folder, whatever the slashes', () => {
    expect(pathInRoots('D:\\Videos\\clip.mp4', [{ path: 'D:/Videos' }])).toBe(true);
    expect(pathInRoots('D:/Videos2/clip.mp4', [{ path: 'D:/Videos/' }])).toBe(false);
  });
});
