/**
 * Subtitles above the player's controls while they show (GitHub #32), and
 * where the person asked them to sit vertically (subtitlePosition.ts).
 *
 * The bar along the bottom is drawn by the page over the film, so mpv (or
 * Media3) knows nothing of it and drew the lines underneath. While the bar
 * shows, the lines move up by the height the bar really takes — measured from
 * its seek row, not its gradient, which is see-through — and go back when it
 * hides. The person's own offset moves them from mpv's place all the time,
 * and the bar's lift is added to it. Text and picture subtitles both follow:
 *  - mpv: `sub-pos` (percent of the window's height, 100 = mpv's place),
 *    which moves text and picture subtitles alike. It is worked out *from* the
 *    value mpv had, read once per run, so a person's own `sub-pos`
 *    (mpv.conf) is added to, not replaced. Size and box (subtitleStyle.ts) are
 *    other options and stay as they are.
 *  - Android: the subtitle layer is moved up by the same share of its height
 *    (Media3Plugin.kt `setSubtitleLift`); the desktop position setting does
 *    not reach Media3.
 * Subtitles a film places itself (typeset ASS with a position) stay where the
 * film put them, as mpv does for `sub-pos`.
 */
import { useEffect } from 'react';
import { hasMpv, readProperty, setSubtitleLiftMedia3, mpvSet } from './engine';

/** A little air between the last line and the bar, in page pixels. */
export const LIFT_GAP_PX = 8;

/**
 * The share of the screen's height the bar covers, 0–1: from the top of its
 * seek row to the bottom of the player, plus a little air. Nothing measured
 * (no bar, no height) is 0: subtitles stay where they are.
 */
export function coveredShare(rowTop: number, playerBottom: number, playerHeight: number): number {
  if (!(playerHeight > 0) || !(rowTop < playerBottom)) return 0;
  const covered = playerBottom - rowTop + LIFT_GAP_PX;
  return Math.min(0.5, Math.max(0, covered / playerHeight));
}

/** mpv's `sub-pos` for a share covered and a person's offset (positive = up), from the value mpv had before. */
export function liftedSubPos(base: number, share: number, position = 0): number {
  return Math.max(0, Math.min(150, Math.round(base - position - share * 100)));
}

/** mpv's own `sub-pos` before Skrin moved it, read once per run. */
let basePos: number | null = null;
/** The last value asked for, so a repeat costs no trip to mpv. */
let lastAsked: number | null = null;

async function subPosBase(): Promise<number> {
  if (basePos === null) {
    const read = await readProperty('sub-pos').catch(() => null);
    basePos = typeof read === 'number' && Number.isFinite(read) ? read : 100;
  }
  return basePos;
}

/**
 * Move subtitles up by `share` of the screen's height (0 = no bar lift) on
 * top of `position` (percentage points above mpv's place, 0 = its own).
 * A repeat of the last value is skipped unless `again`: each film gets an mpv
 * of its own, which starts from mpv's place, so a film's start asks again.
 */
export async function liftSubtitles(share: number, position = 0, again = false): Promise<void> {
  if (again) lastAsked = null;
  if (!hasMpv()) {
    if (lastAsked === share) return;
    lastAsked = share;
    return setSubtitleLiftMedia3(share);
  }
  const pos = liftedSubPos(await subPosBase(), share, position);
  if (lastAsked === pos) return;
  lastAsked = pos;
  try {
    await mpvSet('sub-pos', String(pos));
  } catch (e) {
    lastAsked = null;
    console.warn(`subtitles: mpv refused sub-pos=${pos}`, e);
  }
}

/** For tests: forget what was read and asked. */
export function resetSubtitleLift(): void {
  basePos = null;
  lastAsked = null;
}

/**
 * While `shown`, subtitles sit above the controls in `shell` (measured again
 * when the window changes size); otherwise in their own place. `position` is
 * the person's vertical offset from mpv's place, always added. `playing` is
 * whether the film is open in the engine yet: asked again once it is, since
 * a value sent before is lost with the mpv that was there.
 */
export function useSubtitleLift(
  shell: { current: HTMLElement | null },
  shown: boolean,
  playing: boolean,
  position = 0
): void {
  useEffect(() => {
    const measure = () => {
      const el = shell.current;
      const row = el?.querySelector('.player-controls .player-seek-row');
      if (!el || !row || !shown) return 0;
      const box = el.getBoundingClientRect();
      return coveredShare(row.getBoundingClientRect().top, box.bottom, box.height);
    };
    const apply = () => void liftSubtitles(measure(), position);
    void liftSubtitles(measure(), position, true);
    if (!shown) return;
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, [shell, shown, playing, position]);
  // Leaving the player puts them back for whatever plays next.
  useEffect(() => () => void liftSubtitles(0, 0), []);
}
