/**
 * The Audio & subtitles panel's tab used last (round 15 B): Audio, Subtitles
 * or More. Kept in the settings, so a subtitle person lands on Subtitles in
 * the next film as well; read once as the player opens, so the panel draws
 * the right tab from its first frame.
 */
import { getSetting, setSetting } from '../metadata/api';

export type TrackTab = 'audio' | 'subs' | 'more';

export const TRACK_TABS: readonly { id: TrackTab; name: string }[] = [
  { id: 'audio', name: 'Audio' },
  { id: 'subs', name: 'Subtitles' },
  { id: 'more', name: 'More' },
];

export const TRACK_TAB_SETTING = 'player_track_tab';

const isTab = (v: unknown): v is TrackTab => v === 'audio' || v === 'subs' || v === 'more';

let last: TrackTab = 'audio';
let loading: Promise<void> | null = null;

/** The tab to open on: the one used last, Audio before any. */
export const lastTrackTab = (): TrackTab => last;

/** Read the stored tab, once per run (the player calls it as it opens). */
export function loadTrackTab(): Promise<void> {
  loading ??= getSetting(TRACK_TAB_SETTING)
    .then((v) => {
      if (isTab(v)) last = v;
    })
    .catch(() => {});
  return loading;
}

/** A tab chosen: kept for this run at once, and in the settings. */
export function rememberTrackTab(tab: TrackTab): void {
  if (tab === last) return;
  last = tab;
  void setSetting(TRACK_TAB_SETTING, tab).catch(() => {});
}

/** The tab a step away (LB / RB), stopping at the ends. */
export function stepTrackTab(tab: TrackTab, step: number): TrackTab {
  const at = TRACK_TABS.findIndex((t) => t.id === tab);
  return TRACK_TABS[Math.min(TRACK_TABS.length - 1, Math.max(0, at + step))].id;
}
