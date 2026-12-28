/**
 * Send HDR only to a screen that is showing HDR.
 *
 * mpv's own choice cannot be relied on here. With `target-colorspace-hint` at
 * `yes` *or* `auto` it tags the output HDR10 even on an SDR screen with
 * Windows HDR off (measured on the development monitor), and Windows
 * then converts it down itself — so the BT.2390 tone mapping this project
 * chose on purpose never ran for anyone with an SDR screen. The backend knows
 * whether the screen the window is on has HDR switched on, so it is asked
 * before every file: HDR can be switched in Windows at any moment.
 *
 *   HDR on        -> hint on; with the hint mode `source` the display gets the
 *                    film's own HDR10 metadata and tone maps it itself.
 *   HDR off / SDR -> hint off; mpv tone maps to SDR with TONE_MAPPING_OPTIONS.
 *   unknown       -> hint on, as before this existed: HDR stays possible.
 *
 * And again while the film plays (`followHdr`): the screen can stop or start
 * showing HDR under it, by Skrin putting the screen back as full screen is left,
 * by the window going to another screen, or by a switch made in Windows. mpv
 * notices none of these. There a screen that does not say changes nothing.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { HdrState } from './equipment';
import { mpvSet } from './engine';
import { capabilitiesNow } from '../capabilities';

interface WindowDisplay {
  gdi_name: string;
  hdr: HdrState;
}

export function hintFor(hdr: HdrState): 'yes' | 'no' {
  return hdr === 'off' || hdr === 'unsupported' ? 'no' : 'yes';
}

/** Sent when the window's screen changed mode or is another one (display.rs, Windows only). */
export const SCREEN_CHANGED = 'screen-changed';

/**
 * How long the screen is left to settle after the last word that it changed: a
 * switch is several changes in a row, and a window dragged across an edge can
 * go back and forth over it.
 */
export const HDR_SETTLE_MS = 400;

let lastLogged = '';

/** The hint mpv was last given, null when that is not known to hold (a new film, perhaps a new mpv). */
let given: 'yes' | 'no' | null = null;
/** Questions are numbered, and an answer older than the last one used is dropped. */
let asked = 0;
let used = 0;
/** One hint at a time, so that two cannot reach mpv in the wrong order. */
let giving: Promise<void> = Promise.resolve();

async function askAndGive(current: () => boolean, midFilm: boolean): Promise<void> {
  // mpv's hint; where the system shows HDR by itself there is no hint to give.
  if (capabilitiesNow()?.system_output) return;
  const mine = ++asked;
  let display: WindowDisplay;
  try {
    display = await invoke<WindowDisplay>('window_display');
  } catch (e) {
    console.warn('display: could not ask which screen the window is on', e);
    return;
  }
  if (midFilm && display.hdr === 'unknown') return;
  const hint = hintFor(display.hdr);
  const give = giving.then(async () => {
    if (mine < used || !current()) return;
    used = mine;
    if (midFilm && hint === given) return;
    given = null;
    await mpvSet('target-colorspace-hint', hint);
    given = hint;
    // Once per change, not per file: an evening of episodes would otherwise
    // repeat the same line forty times.
    const line = `display: ${display.gdi_name || 'unknown screen'} HDR ${display.hdr} → colour-space hint ${hint}`;
    if (line !== lastLogged) {
      lastLogged = line;
      console.log(line);
    }
  });
  giving = give.catch(() => undefined);
  await give;
}

/** Before a film, and after Skrin's own switch for one: the hint is always given. */
export function matchHdrToDisplay(current: () => boolean = () => true): Promise<void> {
  given = null;
  return askAndGive(current, false);
}

/** The player that is open, told that the screen may have changed. */
let changed: (() => void) | null = null;

/**
 * The screen may show HDR now where it did not, or the other way round. Asked
 * once it has settled, and mpv is told only of a change. Nothing without a
 * player open.
 */
export function screenMayHaveChanged(): void {
  changed?.();
}

/** Keep the hint right for as long as the player is open. Returns the end of it. */
export function followHdr(): () => void {
  if (capabilitiesNow()?.system_output) return () => undefined;
  let open = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const mine = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      void askAndGive(() => open, true).catch((e) =>
        console.warn('display: hint not changed for the screen', e)
      );
    }, HDR_SETTLE_MS);
  };
  changed = mine;
  const off = listen(SCREEN_CHANGED, () => {
    if (open) mine();
  });
  off.catch((e) => console.warn('display: screen changes not heard', e));
  return () => {
    open = false;
    clearTimeout(timer);
    if (changed === mine) changed = null;
    void off.then((stop) => stop()).catch(() => undefined);
  };
}
