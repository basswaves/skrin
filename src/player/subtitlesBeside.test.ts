import { describe, expect, it } from 'vitest';
import type { Track } from './engine';
import { besideFilm, givenTitle, subAdd, withMarks, type SubtitleFile } from './subtitlesBeside';

const file = (path: string, extra: Partial<SubtitleFile> = {}): SubtitleFile => ({
  path,
  language: null,
  forced: false,
  hearing_impaired: false,
  ...extra,
});

const sub = (id: number, lang: string | undefined, extra: Partial<Track> = {}): Track => ({
  id,
  type: 'sub',
  lang,
  selected: false,
  forced: false,
  external: true,
  default: false,
  ...extra,
});

const any = () => true;

describe('subAdd', () => {
  it('says so when the language is not known, or mpv guesses one', () => {
    expect(subAdd(file('D:\\f\\No.Way.Out.srt'))).toEqual(['D:\\f\\No.Way.Out.srt', 'auto', 'No.Way.Out.srt', 'und']);
    expect(subAdd(file('/f/Film.en.srt', { language: 'en' }))[3]).toBe('en');
  });

  it('names a fetched file, and one told apart by its lines', () => {
    expect(givenTitle(file('/x/12.srt', { fetched: true, language: 'en' }))).toBe('OpenSubtitles');
    expect(subAdd(file('/f/Subs/2_English.srt', { language: 'en', lines: 1432 }))[2]).toBe('1432 lines');
    expect(givenTitle(file('/f/Film.srt'))).toBeNull();
  });
});

describe('withMarks', () => {
  it('puts back what mpv does not read from a file it is handed', () => {
    const tracks = [
      sub(1, 'en', { externalFilename: 'D:/f/film.en.forced.srt' }),
      sub(2, 'en', { externalFilename: 'D:\\f\\Film.en.sdh.srt' }),
      sub(3, 'en', { external: false }),
      sub(4, 'en', { externalFilename: 'D:\\f\\Other.srt', forced: true }),
    ];
    const marked = withMarks(tracks, [
      file('D:\\f\\Film.en.forced.srt', { forced: true }),
      file('D:\\f\\Film.en.sdh.srt', { hearing_impaired: true }),
    ]);
    expect(marked.map((t) => [t.forced, !!t.hearingImpaired])).toEqual([
      [true, false],
      [false, true],
      [false, false],
      [true, false],
    ]);
  });
});

describe('a file of several subtitles', () => {
  const inside = [{ language: 'en', forced: false }, { language: 'no', forced: true }];
  const langs = (files: SubtitleFile[], count = 2) =>
    withMarks(Array.from({ length: count }, (_, i) => sub(i + 1, 'und', { externalFilename: '/f/a.idx' })), files).map(
      (t) => [t.lang, t.forced]
    );

  it('keeps the languages it names itself, whatever its own name says', () => {
    expect(langs([file('/f/a.idx', { inside })])).toEqual([['en', false], ['no', true]]);
    expect(langs([file('/f/a.idx', { inside, language: 'da' })])).toEqual([['en', false], ['no', true]]);
  });

  it('goes by its name when it holds one', () => {
    expect(langs([file('/f/a.idx', { inside: [inside[0]], language: 'da' })], 1)).toEqual([['da', false]]);
    expect(langs([file('/f/a.idx', { inside: [inside[0]] })], 1)).toEqual([['en', false]]);
    expect(langs([file('/f/a.idx')], 1)).toEqual([['und', false]]);
  });
});

describe('besideFilm', () => {
  it('is the plain file first', () => {
    expect(besideFilm([sub(1, 'da'), sub(2, 'und'), sub(3, undefined)], any)?.id).toBe(2);
  });

  it('is the one language there, the way the person reads it', () => {
    const tracks = [sub(1, 'sv', { hearingImpaired: true }), sub(2, 'swe')];
    expect(besideFilm(tracks, (t) => !t.hearingImpaired)?.id).toBe(2);
    expect(besideFilm(tracks, (t) => !!t.hearingImpaired)?.id).toBe(1);
  });

  it('is none of several languages', () => {
    expect(besideFilm([sub(1, 'da'), sub(2, 'sv')], any)).toBeNull();
  });

  it('is never a forced file, a fetched one or one inside the film', () => {
    const tracks = [
      sub(1, undefined, { forced: true }),
      sub(2, 'en', { title: 'OpenSubtitles' }),
      sub(3, undefined, { external: false }),
    ];
    expect(besideFilm(tracks, any)).toBeNull();
  });
});
