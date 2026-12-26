/**
 * Where subtitles sit vertically, relative to mpv's own `sub-pos`.
 *
 * A positive offset moves them up the screen, a negative one down. The offset
 * is kept on this computer for every film, not per file or per screen: it is
 * an adjustment to the player's picture, like mpv's own `sub-pos`, and a
 * person's `mpv.conf` value stays the base that `0` and Reset return to.
 *
 * It is combined with `subtitleLift.ts`, never written to mpv on its own:
 * the control bar's lift is added to the person's offset.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getSetting, setSetting } from '../metadata/api';

/** Where the offset lives: one signed integer, in percentage points of height. */
export const SUB_POSITION_KEY = 'subtitle_position';
/** PotPlayer's shift per press, and the fine step this offset moves in. */
export const SUB_POSITION_STEP = 2;
/** As far below mpv's own place as the controls let subtitles go. */
export const SUB_POSITION_MIN = -20;
/** As far above it: past the top would take the lines off the picture. */
export const SUB_POSITION_MAX = 80;

/** To the nearest 2-point step, `0` for anything not a number, inside the bounds. */
export function clampSubtitlePosition(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const stepped = Math.round(value / SUB_POSITION_STEP) * SUB_POSITION_STEP;
  const inside = Math.max(SUB_POSITION_MIN, Math.min(SUB_POSITION_MAX, stepped));
  return inside === 0 ? 0 : inside;
}

/** The stored offset; missing or damaged is `0`, mpv's own position. */
export function parseSubtitlePosition(value: string | null): number {
  if (value === null || value.trim() === '') return 0;
  return clampSubtitlePosition(Number(value));
}

/** One step, or back to `0` with `reset`, inside the bounds. */
export function stepSubtitlePosition(current: number, delta: number, reset = false): number {
  return clampSubtitlePosition(reset ? 0 : current + delta);
}

/** As the panel shows it: "Default", "6% up", "4% down". */
export function positionLabel(offset: number): string {
  const at = clampSubtitlePosition(offset);
  if (at === 0) return 'Default';
  return `${Math.abs(at)}% ${at > 0 ? 'up' : 'down'}`;
}

/** In words, for the key line and a notice. */
export function describeSubtitlePosition(offset: number): string {
  const at = clampSubtitlePosition(offset);
  if (at === 0) return 'Subtitles at their default position';
  return `Subtitles ${Math.abs(at)}% ${at > 0 ? 'up' : 'down'}`;
}

/** The tail of a panel notice: the offset is kept for every film. */
const POSITION_NOTICE_TAIL = ', for every film';

/** What the panel says, e.g. "Subtitles 4% up, for every film". */
export function subtitlePositionNotice(offset: number): string {
  return `${describeSubtitlePosition(offset)}${POSITION_NOTICE_TAIL}`;
}

/** Whether a player notice is subtitle-position feedback (shown briefly, Player.tsx). */
export const isSubtitlePositionNotice = (notice: string): boolean =>
  notice.startsWith('Subtitles ') && notice.endsWith(POSITION_NOTICE_TAIL);

/** Saves one after another, so the last press is the one kept. */
let saving: Promise<unknown> = Promise.resolve();

export async function readSubtitlePosition(): Promise<number> {
  await saving.catch(() => undefined);
  return parseSubtitlePosition(await getSetting(SUB_POSITION_KEY).catch(() => null));
}

export function saveSubtitlePosition(offset: number): Promise<void> {
  const next = clampSubtitlePosition(offset);
  const saved = saving.then(() => setSetting(SUB_POSITION_KEY, String(next)));
  saving = saved.catch(() => undefined);
  return saved;
}

/**
 * The player's side of the setting: read once on opening, keep the latest
 * value in a ref so held keys add up before React renders, and say what a
 * press changed.
 */
export function useSubtitlePosition(say: (text: string) => void) {
  const [offset, setOffset] = useState(0);
  const current = useRef(0);
  /** A press before the stored value arrived wins over it. */
  const touched = useRef(false);

  useEffect(() => {
    let alive = true;
    void readSubtitlePosition().then((saved) => {
      if (!alive || touched.current) return;
      current.current = saved;
      setOffset(saved);
    });
    return () => {
      alive = false;
    };
  }, []);

  const changePosition = useCallback(
    (delta: number, reset = false, report?: (what: string) => void) => {
      touched.current = true;
      const next = stepSubtitlePosition(current.current, delta, reset);
      current.current = next;
      setOffset(next);
      const said = describeSubtitlePosition(next);
      // A key says it in its own line (keyLine.ts); the panel in a short notice.
      if (report) report(said);
      else say(subtitlePositionNotice(next));
      void saveSubtitlePosition(next).catch((e) => console.warn('subtitles: position not kept', e));
    },
    [say]
  );

  return { offset, changePosition };
}
