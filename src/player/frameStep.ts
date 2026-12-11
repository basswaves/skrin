/**
 * One frame forward or back while paused (round 18 A): `.` and `,`, the two
 * buttons the bar shows while paused, a controller's RB and LB. mpv's own
 * `frame-step` and `frame-back-step`; a step while playing pauses first,
 * which mpv does by itself. Where mpv is (desktop); not on Android, where
 * Media3 plays (`hasMpv`).
 *
 * A back step is slow: mpv seeks to the keyframe before and decodes forward
 * to the frame before the one shown — on a 4K remux, up to a second or more.
 * So one step is in flight at a time and a press meanwhile is dropped, not
 * queued: a held key steps as fast as the frames land, and stops when let go
 * instead of running on through a backlog. A step has landed when mpv's
 * clock has moved and it is paused again; a clock that does not move in time
 * (the first frame, the last) is no step, and the line says so.
 */
import { hasMpv, mpvCommand, readProperty } from './engine';

export type FrameDir = 1 | -1;

/** Where a step left the picture: moved to `time`, or did not move. */
export type FrameResult = { moved: boolean; time: number | null };

/** What a step needs of mpv, so a test can stand in for it. */
export interface FrameIo {
  send(command: 'frame-step' | 'frame-back-step'): Promise<void>;
  time(): Promise<number | null>;
  paused(): Promise<boolean | null>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

/** How often the clock is asked while a step lands. */
const POLL_MS = 25;
/** How long a step may take before it counts as none: a back step decodes from a keyframe. */
const LANDS_WITHIN_MS: Record<FrameDir, number> = { 1: 2000, [-1]: 8000 };

/** "0:41:12.375": the frame's own time, to the millisecond, as the line gives it. */
export function frameTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${h}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`;
}

/** The key line's words for a step (keyLine.ts adds the key): "Frame +1 · 0:41:12.375". */
export function frameLine(dir: FrameDir, result: FrameResult): string {
  if (!result.moved || result.time === null) {
    return dir > 0 ? 'No frame after this one' : 'No frame before this one';
  }
  return `Frame ${dir > 0 ? '+1' : '−1'} · ${frameTime(result.time)}`;
}

/**
 * A stepper with one step in flight: resolves to where the step landed, or
 * to 'busy' at once for a press made while another is still landing.
 */
export function makeFrameStepper(io: FrameIo): (dir: FrameDir) => Promise<FrameResult | 'busy'> {
  let busy = false;
  return async (dir) => {
    if (busy) return 'busy';
    busy = true;
    try {
      const before = await io.time();
      try {
        await io.send(dir > 0 ? 'frame-step' : 'frame-back-step');
      } catch (e) {
        console.warn('frame step: not taken', e);
        return { moved: false, time: before };
      }
      const until = io.now() + LANDS_WITHIN_MS[dir];
      let time = before;
      while (io.now() < until) {
        await io.sleep(POLL_MS);
        time = await io.time();
        const moved = time !== null && (before === null || Math.abs(time - before) > 1e-6);
        // Landed once paused again: a step from playing passes through frames first.
        if (moved && (await io.paused()) !== false) return { moved: true, time: await io.time() };
      }
      return { moved: false, time };
    } finally {
      busy = false;
    }
  };
}

/** The real mpv's side. */
const mpvIo: FrameIo = {
  send: (command) => mpvCommand(command),
  time: () => readProperty('time-pos'),
  paused: () => readProperty('pause'),
  sleep: (ms) => new Promise((r) => window.setTimeout(r, ms)),
  now: () => performance.now(),
};

/** One stepper for the player: keys, buttons and a controller share the one step in flight. */
export const stepFrame = makeFrameStepper(mpvIo);

/** Whether frames can be stepped here: where mpv plays. */
export const canStepFrames = () => hasMpv();
