/**
 * The settings that are a person's, kept per profile (schema v42,
 * `settings.rs` PROFILE_KEYS and APP_IDS: a Rust test holds the lists equal).
 *
 * The app reads every setting through `get_setting`, which already picks the
 * current profile's value first and the household's after it; this copy is
 * for the mock backend and for screens that need to say whose a setting is.
 */
export const PROFILE_KEYS: readonly string[] = [
  'lang_audio',
  'lang_subs',
  'subtitle_style',
  'subtitles_sdh',
  'forced_subs',
  'opensubtitles_forced',
  'audio_description',
  'dialogue_boost',
  'sound_levelling',
  'sound_by_title',
  'volume',
  'theme_music',
  'skip_mode',
  'still_watching',
  'credits_tail_secs',
  'home_layout',
  'mini_player',
  'high_contrast',
  'discord_presence',
];

/** Skrin's own ids at SIMKL and Trakt: the household's. */
export const APP_IDS: readonly string[] = ['simkl_client_id', 'trakt_client_id', 'trakt_client_secret'];

/** Whether a setting is kept per profile: the list, and every SIMKL or Trakt key but the app's ids. */
export function isProfileKey(key: string): boolean {
  return (
    PROFILE_KEYS.includes(key) ||
    ((key.startsWith('simkl_') || key.startsWith('trakt_')) && !APP_IDS.includes(key))
  );
}
