/**
 * "Start videos in full screen" (Settings → Playback; GitHub #42, round 18
 * A): at a desk, a film, an episode or an outside video goes straight to full
 * screen as it starts, so the screen is matched to it at the start (display
 * switching acts only in full screen — a mode change is a whole-desktop
 * change, displaySwitch.ts) instead of when someone presses F. Off by
 * default; leaving the player puts the window back (useScreen `exit`).
 *
 * Only where the picture is in Skrin's window (Windows). TV mode is always
 * full screen, and where mpv has a window of its own (Linux) that window
 * opens full screen already (engine.ts, `fs`), so there is nothing to choose.
 */
import type { Capabilities } from '../capabilities';
import { getSetting } from '../metadata/api';

export const START_FULLSCREEN_KEY = 'start_fullscreen';

/** Whether the setting means anything here: a window to leave, the picture in it. */
export const startFullscreenOffered = (can: Pick<Capabilities, 'windowed' | 'mpv_video'> | null) =>
  can?.windowed === true && can.mpv_video?.own_window !== true;

/** Off unless switched on. */
export async function readStartFullscreen(): Promise<boolean> {
  return (await getSetting(START_FULLSCREEN_KEY).catch(() => null)) === 'on';
}

/**
 * Whether a film starting now should go full screen first: the setting on,
 * offered here, at a desk, and not full screen already.
 */
export function shouldStartFullscreen(f: {
  on: boolean;
  offered: boolean;
  tvMode: boolean;
  fullscreen: boolean;
}): boolean {
  return f.on && f.offered && !f.tvMode && !f.fullscreen;
}
