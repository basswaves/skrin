/**
 * Choosing the sound and subtitles on a title's page, before Play (round 15
 * B; PLAN "Choose sound and subtitles on the details page"). Only from what
 * the probe read in the file Play will start (badges.ts `MediaDetails`):
 * nothing read, nothing offered. A choice is stored where the player keeps
 * one made while watching (`TitlePrefs`, by language), so the file opens
 * with it as if chosen in the player (trackChoice.ts). Pure, so tested
 * without a page.
 */
import type { TitlePrefs } from '../player/api';
import type { Track } from '../player/engine';
import { chooseTracks, type LanguageDefaults } from '../player/trackChoice';
import { canonicalLang, languageBadge, languageName, sameLanguage } from '../player/language';
import type { MediaDetails } from './badges';

/** One language to choose: the code as the file spells it, and its name. */
export interface PickLang {
  code: string;
  name: string;
  badge: string;
}

export interface TrackPick {
  /** The file's sound languages; empty when it has fewer than two (nothing to choose). */
  audio: PickLang[];
  /** The file's subtitle languages (full ones, not only forced); empty when none. */
  subs: PickLang[];
  /** The sound language the file will open with, or null when it cannot be told. */
  audioNow: string | null;
  /** `'off'`, a subtitle language, or null when it cannot be told. */
  subNow: string | null;
  /** A choice for this title is stored (made here or while watching). */
  chosen: boolean;
}

function langs(codes: (string | null)[]): PickLang[] {
  const out: PickLang[] = [];
  for (const code of codes) {
    if (!code || !canonicalLang(code) || out.some((l) => sameLanguage(l.code, code))) continue;
    out.push({ code, name: languageName(code) ?? code, badge: languageBadge(code) ?? code });
  }
  return out;
}

/**
 * The probe's tracks in the player's shape, numbered as mpv numbers them
 * (from 1, per kind, in file order). The audio mpv starts on is the one the
 * file marks default, else the first — what chooseTracks reads as the file's
 * own choice.
 */
export function probeTracks(details: MediaDetails): Track[] {
  const own = Math.max(0, details.audio.findIndex((a) => a.default));
  return [
    ...details.audio.map(
      (a, i): Track => ({
        id: i + 1,
        type: 'audio',
        lang: a.language ?? undefined,
        title: a.title ?? undefined,
        codec: a.codec,
        selected: i === own,
        forced: false,
        external: false,
        default: a.default,
        channels: a.channels ?? undefined,
        profile: a.profile ?? undefined,
      })
    ),
    ...details.subtitles.map(
      (s, i): Track => ({
        id: i + 1,
        type: 'sub',
        lang: s.language ?? undefined,
        title: s.title ?? undefined,
        codec: s.codec,
        selected: false,
        forced: s.forced,
        external: false,
        default: s.default,
      })
    ),
  ];
}

/** What can be chosen on the page, and what the file opens with now. */
export function trackPick(
  details: MediaDetails | null,
  prefs: TitlePrefs | null,
  defaults: LanguageDefaults
): TrackPick | null {
  if (!details) return null;
  const audio = langs(details.audio.map((a) => a.language));
  const subs = langs(details.subtitles.filter((s) => !s.forced).map((s) => s.language));
  if (audio.length < 2 && subs.length === 0) return null;
  const known = (code: string | null | undefined, among: PickLang[]) =>
    among.find((l) => sameLanguage(l.code, code ?? null))?.code ?? null;

  if (prefs?.chosen) {
    return {
      audio: audio.length < 2 ? [] : audio,
      subs,
      audioNow: known(prefs.audio_lang, audio),
      subNow: prefs.sub_enabled ? known(prefs.sub_lang, subs) : 'off',
      chosen: true,
    };
  }
  // Nothing stored: what the defaults in Settings pick from these tracks.
  // Subtitles beside the file are not read here, so a choice the file's
  // tracks alone do not settle is not marked (never a guess).
  const tracks = probeTracks(details);
  const pick = chooseTracks(tracks, null, defaults);
  const audioTrack =
    tracks.find((t) => t.type === 'audio' && t.id === pick.aid) ??
    tracks.find((t) => t.type === 'audio' && t.selected);
  const subTrack = tracks.find((t) => t.type === 'sub' && t.id === pick.sid);
  // Forced lines alone are subtitles off: off has never meant missing them.
  const subNow =
    pick.subVisible === false
      ? 'off'
      : pick.subVisible === true
        ? subTrack?.forced
          ? 'off'
          : known(subTrack?.lang, subs)
        : null;
  return {
    audio: audio.length < 2 ? [] : audio,
    subs,
    audioNow: known(audioTrack?.lang, audio),
    subNow,
    chosen: false,
  };
}

/**
 * The prefs to store for a choice made on the page. The other half keeps
 * what is stored, or — nothing stored yet — what the file opens with now,
 * as the player's second-subtitles choice does (useTracks.ts).
 */
export function pickedPrefs(
  pick: TrackPick,
  prefs: TitlePrefs | null,
  choice: { audio: string } | { sub: string }
): TitlePrefs {
  const base: TitlePrefs = prefs?.chosen
    ? prefs
    : {
        audio_lang: pick.audioNow,
        sub_lang: pick.subNow && pick.subNow !== 'off' ? pick.subNow : null,
        sub_enabled: pick.subNow !== 'off',
      };
  const next: TitlePrefs =
    'audio' in choice
      ? { ...base, audio_lang: choice.audio }
      : choice.sub === 'off'
        ? { ...base, sub_enabled: false }
        : { ...base, sub_lang: choice.sub, sub_enabled: true };
  return {
    audio_lang: next.audio_lang,
    sub_lang: next.sub_lang,
    sub_enabled: next.sub_enabled,
    sub2_lang: prefs?.sub2_lang ?? null,
  };
}

/** The button's words: the sound and the subtitles the file opens with. */
export function pickWords(pick: TrackPick): string {
  const name = (code: string | null, among: PickLang[]) =>
    among.find((l) => l.code === code)?.badge ?? null;
  const audio = pick.audio.length > 0 ? name(pick.audioNow, pick.audio) : null;
  const sub = pick.subNow === 'off' ? 'Off' : name(pick.subNow, pick.subs);
  const parts = [audio && `Audio ${audio}`, pick.subs.length > 0 && sub && `Subtitles ${sub}`].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'Audio & subtitles';
}
