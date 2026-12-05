/**
 * Playback speed (PLAN "Playback speed"; round 15 A): slower and faster in
 * fixed steps, 0.5× to 2×, back to 1× in one press. mpv's `speed` with its
 * default `audio-pitch-correction` (scaletempo), so voices keep their own
 * pitch. Frames are never invented: mpv shows the film's own frames sooner
 * or later, nothing else. Not remembered: every file opens at 1×.
 *
 * **Sound passed straight to a receiver** (`audio-spdif`) cannot be sped up —
 * nothing here has decoded it. Measured (2026-12-05, the bundled libmpv,
 * a generated AC-3 clip): at 1.5× mpv keeps the bitstream and puts its `drop`
 * filter in the chain, which throws whole bitstream frames away to keep up —
 * the receiver gets sound with holes in it, and no error anywhere. So while
 * not at 1× the sound is decoded (`audio-spdif` empty: Atmos becomes plain
 * surround), the details panel says why, and at 1× the passthrough list is
 * put back. Switching mid-file reopens only the sound (measured: spdif-ac3 →
 * float → spdif-ac3).
 */
import { hasMpv, mpvCommand, readProperty } from './engine';

/** The steps, slowest first. */
export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

/** The step after `now` in direction `dir`, or `now` at either end. */
export function stepSpeed(now: number, dir: 1 | -1): number {
  if (dir > 0) return SPEEDS.find((s) => s > now + 1e-6) ?? SPEEDS[SPEEDS.length - 1];
  return [...SPEEDS].reverse().find((s) => s < now - 1e-6) ?? SPEEDS[0];
}

/** "1.5×", "0.75×", "1×". */
export const speedLabel = (speed: number) => `${Number(speed.toFixed(2))}×`;

/** Whether `speed` is ordinary speed, allowing for a double's rounding. */
export const atNormal = (speed: number) => Math.abs(speed - 1) < 1e-3;

/**
 * The passthrough list set aside while not at 1×, or null at 1×. Kept here,
 * not read back, because the sound's own plan (audioOutput.ts `setAll`) may
 * be applied again mid-film (the sound came back after going away), and must
 * then go aside too (`spdifForSpeed`).
 */
let heldSpdif: string | null = null;

/** What the details panel needs: the list set aside, while it is. */
export const spdifHeldForSpeed = () => heldSpdif;

/**
 * The `audio-spdif` value to give mpv for a plan's `spdif`: the plan's own at
 * 1×, nothing while not (it is kept to put back). For audioOutput.ts.
 */
export function spdifForSpeed(planSpdif: string): string {
  if (heldSpdif === null) return planSpdif;
  heldSpdif = planSpdif;
  return '';
}

/**
 * Set the speed, and the sound's path with it. Resolves to the speed mpv now
 * plays at (its own answer), or null where it did not say.
 */
export async function setSpeed(speed: number): Promise<number | null> {
  if (!hasMpv()) return null;
  if (!atNormal(speed)) {
    if (heldSpdif === null) {
      const list = (await readProperty<string>('audio-spdif', 'string')) ?? '';
      heldSpdif = list;
      if (list) {
        await mpvCommand('set', ['audio-spdif', '']);
        console.log(`audio: decoded while at ${speedLabel(speed)} (passthrough ${list} set aside)`);
      }
    }
    await mpvCommand('set', ['speed', String(speed)]);
  } else {
    await mpvCommand('set', ['speed', '1']);
    const list = heldSpdif;
    heldSpdif = null;
    if (list) {
      await mpvCommand('set', ['audio-spdif', list]);
      console.log(`audio: back at 1×, passthrough ${list} again`);
    }
  }
  return readProperty<number>('speed', 'double');
}

/** A new file: 1×, and the sound's path as its plan has it. Never throws. */
export async function resetSpeed(): Promise<void> {
  if (!hasMpv()) return;
  if (heldSpdif === null) {
    // mpv keeps `speed` from file to file; it should already be 1.
    const now = await readProperty<number>('speed', 'double');
    if (now === null || atNormal(now)) return;
  }
  await setSpeed(1).catch((e) => console.warn('speed: not put back to 1×', e));
}
