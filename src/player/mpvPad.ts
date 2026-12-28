/**
 * A game controller while a film plays in mpv's own window (Linux), handed on
 * to Skrin.
 *
 * WebKit tells its page about controllers only while the page's window is the
 * one in front. During a film mpv's is, so the page hears nothing of them
 * (`ui/gamepad.ts` reads what the page hears). mpv can read them itself
 * (`input-gamepad`, in an mpv built with it), and Skrin's script there
 * (`src-tauri/src/pointer/mouse.lua`) reports the buttons Skrin uses, and only
 * while mpv's window has the focus - mpv hears a pad behind any other window
 * too. So a press reaches Skrin by one of the two ways or, with another
 * program in front, by neither.
 *
 * Written as the mouse is (mpvMouse.ts): the last few events in one property,
 * numbered, because Skrin hears a property's latest value and not every value
 * it had.
 */
import { scriptText } from './mpvMouse';

/** The property the script writes (mouse.lua). */
export const PAD_PROPERTY = 'user-data/kinema/pad';

export const PAD_CONTROLS = ['up', 'down', 'left', 'right', 'a', 'b', 'y', 'lb', 'rb'] as const;
export type PadControl = (typeof PAD_CONTROLS)[number];

/** A control pressed (`down`) or let go on a pad mpv reads. */
export interface PadEvent {
  seq: number;
  control: PadControl;
  down: boolean;
}

/** The events in a value the script wrote; what is not one is skipped. */
export function parsePad(value: unknown): PadEvent[] {
  const events: PadEvent[] = [];
  for (const line of scriptText(value).split(';')) {
    const [seq, control, state] = line.trim().split(' ');
    if (!seq || !Number.isFinite(Number(seq)) || (state !== 'down' && state !== 'up')) continue;
    if (!(PAD_CONTROLS as readonly string[]).includes(control)) continue;
    events.push({ seq: Number(seq), control: control as PadControl, down: state === 'down' });
  }
  return events;
}
