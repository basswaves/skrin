import { describe, expect, it } from 'vitest';
import { pickedPrefs, pickWords, trackPick } from './trackPick';
import type { MediaDetails } from './badges';
import type { LanguageDefaults } from '../player/trackChoice';

const audio = (language: string | null, isDefault = false) => ({
  codec: 'eac3',
  profile: null,
  channels: 6,
  layout: '5.1',
  language,
  title: null,
  default: isDefault,
  commentary: false,
});
const sub = (language: string | null, forced = false) => ({
  codec: 'subrip',
  language,
  title: null,
  default: false,
  forced,
  hearing_impaired: false,
});
const file = (a: ReturnType<typeof audio>[], s: ReturnType<typeof sub>[]): MediaDetails => ({
  container: 'matroska',
  duration_secs: 100,
  bit_rate: null,
  video: null,
  audio: a,
  subtitles: s,
});
const foreignNor: LanguageDefaults = { audio: 'original', subs: 'foreign:nor', forced: true };
const none = { audio_lang: null, sub_lang: null, sub_enabled: true, chosen: false };

describe('trackPick', () => {
  it('offers nothing when the file was not read', () => {
    expect(trackPick(null, none, foreignNor)).toBeNull();
  });

  it('offers nothing with one sound language and no subtitles', () => {
    expect(trackPick(file([audio('eng'), audio('eng')], []), none, foreignNor)).toBeNull();
  });

  it('lists languages once each, forced-only subtitle languages left out', () => {
    const pick = trackPick(
      file([audio('eng', true), audio('ger'), audio('en')], [sub('nor'), sub('nob'), sub('swe', true)]),
      none,
      foreignNor
    );
    expect(pick?.audio.map((l) => l.code)).toEqual(['eng', 'ger']);
    expect(pick?.subs.map((l) => l.code)).toEqual(['nor']);
  });

  it('marks what Settings pick when nothing is chosen', () => {
    const pick = trackPick(file([audio('ger'), audio('eng', true)], [sub('nor'), sub('eng')]), none, foreignNor);
    expect(pick).toMatchObject({ audioNow: 'eng', subNow: 'nor', chosen: false });
    expect(pickWords(pick!)).toBe('Audio EN · Subtitles NO');
  });

  it('says off when Settings show no subtitles, forced lines alone included', () => {
    const off = trackPick(file([audio('nor')], [sub('eng'), sub('eng', true)]), none, foreignNor);
    expect(off?.subNow).toBe('off');
  });

  it('marks nothing it cannot tell', () => {
    // Untagged sound: whether subtitles show is not settled by these tracks.
    const pick = trackPick(file([audio(null)], [sub('nor')]), none, {
      audio: 'original',
      subs: 'foreign:dan',
      forced: true,
    });
    expect(pick?.subNow).toBeNull();
  });

  it('marks the stored choice, and a language the file lacks as nothing', () => {
    const prefs = { audio_lang: 'ger', sub_lang: 'fin', sub_enabled: true, chosen: true };
    const pick = trackPick(file([audio('eng'), audio('ger')], [sub('nor')]), prefs, foreignNor);
    expect(pick).toMatchObject({ audioNow: 'ger', subNow: null, chosen: true });
  });

  it('keeps the other half: stored, or what the file opens with now', () => {
    const details = file([audio('eng', true), audio('ger')], [sub('nor'), sub('eng')]);
    const fresh = trackPick(details, none, foreignNor)!;
    expect(pickedPrefs(fresh, none, { audio: 'ger' })).toEqual({
      audio_lang: 'ger',
      sub_lang: 'nor',
      sub_enabled: true,
      sub2_lang: null,
    });
    const stored = { audio_lang: 'ger', sub_lang: 'eng', sub_enabled: true, sub2_lang: 'nor', chosen: true };
    const pick = trackPick(details, stored, foreignNor)!;
    expect(pickedPrefs(pick, stored, { sub: 'off' })).toEqual({
      audio_lang: 'ger',
      sub_lang: 'eng',
      sub_enabled: false,
      sub2_lang: 'nor',
    });
    expect(pickedPrefs(pick, stored, { sub: 'nor' })).toMatchObject({ sub_lang: 'nor', sub_enabled: true });
  });
});
