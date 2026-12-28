/**
 * Game controllers on a computer: a standard pad (Xbox, PlayStation and the
 * like) drives Skrin through the browser's Gamepad API, pressed on the page
 * as the keys the keyboard and a remote already use, so every screen's own
 * handling takes it as is (as mpvKeys.ts does for mpv's own window).
 *
 *   D-pad / left stick  arrows; held, they repeat like a held key
 *   A                   Enter (choose)        never repeats
 *   B                   BrowserBack (Back)    never repeats
 *   Y                   MediaPlayPause
 *   LB / RB             the top bar's previous / next tab (`skrin-tab` event);
 *                       in the player a panel's tabs, or paused, a frame
 *                       back / on (useFrameStep.ts)
 *
 * Every connected pad with the standard layout counts; two pads pressing the
 * same button are one press. Only while Skrin's window has the focus: a
 * button held while it had not does nothing until it is let go.
 *
 * The Gamepad API has no events for buttons, only for a pad arriving and
 * leaving, so the pads are read once a frame — but only while a pad is
 * connected. With none, nothing runs (`gamepadPolling()`, e2e/gamepad.e2e.ts).
 *
 * On Linux a film is in mpv's own window, in front of Skrin's, and WebKit then
 * tells the page nothing of a pad. There mpv reads it and `padFromEngine`
 * presses the same keys (player/mpvPad.ts).
 *
 * Not on Android: a TV's pads already arrive there as keys, and reading them
 * here as well would press every button twice.
 */
import { capabilitiesNow, loadCapabilities } from '../capabilities';
import { newEvents } from '../player/mpvMouse';
import type { PadControl, PadEvent } from '../player/mpvPad';

/** A standard pad's button numbers (w3.org/TR/gamepad, "Standard Gamepad"). */
const BUTTON = { a: 0, b: 1, y: 3, lb: 4, rb: 5, up: 12, down: 13, left: 14, right: 15 };
/** How far a stick goes before it counts as a press. */
const STICK = 0.5;
/** A held direction repeats after this, then every `REPEAT_EVERY` ms. */
const REPEAT_AFTER = 400;
const REPEAT_EVERY = 110;

type Control = PadControl;

/** What each control presses, and whether holding it repeats. */
const ACTIONS: Record<Control, { key?: string; tab?: -1 | 1; repeats: boolean }> = {
  up: { key: 'ArrowUp', repeats: true },
  down: { key: 'ArrowDown', repeats: true },
  left: { key: 'ArrowLeft', repeats: true },
  right: { key: 'ArrowRight', repeats: true },
  a: { key: 'Enter', repeats: false },
  b: { key: 'BrowserBack', repeats: false },
  y: { key: 'MediaPlayPause', repeats: false },
  lb: { tab: -1, repeats: false },
  rb: { tab: 1, repeats: false },
};
const CONTROLS = Object.keys(ACTIONS) as Control[];

interface Held {
  /** When the next repeat is due; Infinity for a control that does not repeat. */
  next: number;
  /** Held since before the window had the focus: ignored until let go. */
  blocked: boolean;
}

/** The event the top bar listens for (Browse.tsx): `detail` is -1 or +1. */
export const TAB_EVENT = 'skrin-tab';

let frame: number | null = null;
const held = new Map<Control, Held>();

/** Whether the pads are being read now: only while one is connected. */
export function gamepadPolling(): boolean {
  return frame !== null;
}

function pads(): Gamepad[] {
  return [...navigator.getGamepads()].filter((p): p is Gamepad => !!p && p.connected);
}

/** The controls held down on any standard pad. */
function pressed(list: Gamepad[]): Set<Control> {
  const down = new Set<Control>();
  for (const pad of list) {
    if (pad.mapping !== 'standard') continue;
    const button = (i: number) => !!pad.buttons[i]?.pressed;
    for (const c of ['a', 'b', 'y', 'lb', 'rb', 'up', 'down', 'left', 'right'] as const) {
      if (button(BUTTON[c])) down.add(c);
    }
    // The left stick: its stronger axis only, so a diagonal is one direction.
    const [x = 0, y = 0] = pad.axes;
    if (Math.abs(x) >= STICK && Math.abs(x) >= Math.abs(y)) down.add(x < 0 ? 'left' : 'right');
    else if (Math.abs(y) >= STICK) down.add(y < 0 ? 'up' : 'down');
  }
  return down;
}

function press(control: Control, type: 'keydown' | 'keyup', repeat = false): void {
  // A pad is the input in use: its own button names show (the stats panel's
  // LB / RB), until a real key or the pointer (focusStore.ts).
  document.documentElement.dataset.pad = '';
  const action = ACTIONS[control];
  if (action.tab) {
    if (type === 'keydown') window.dispatchEvent(new CustomEvent(TAB_EVENT, { detail: action.tab }));
    return;
  }
  const target: EventTarget = document.activeElement ?? document.body;
  target.dispatchEvent(
    new KeyboardEvent(type, { key: action.key, bubbles: true, cancelable: true, repeat })
  );
}

/**
 * Controls pressed on mpv's window and not let go there, and when. The B that
 * closes the player is still down as Skrin's own window comes to the front,
 * where the page would read it as a second press.
 */
const engineHeld = new Map<Control, number>();
/** A release mpv never told of (it closes with the player) is not waited for longer. */
const ENGINE_HELD_MS = 5000;
/** The last event taken from mpv; more than one listener may offer them (pageMouse.ts). */
let lastEngineSeq = 0;

/**
 * The buttons mpv read while its window was in front, pressed on the page as a
 * key there is: once, and let go, however long it is held (mpvKeys.ts).
 */
export function padFromEngine(events: PadEvent[]): void {
  for (const { seq, control, down } of newEvents(events, lastEngineSeq)) {
    lastEngineSeq = seq;
    if (!down) {
      engineHeld.delete(control);
      continue;
    }
    engineHeld.set(control, performance.now());
    press(control, 'keydown');
    press(control, 'keyup');
  }
}

/** Whether `control`, just seen down, is a press mpv already handed over; asked once per press. */
function pressedInEngine(control: Control): boolean {
  const since = engineHeld.get(control);
  engineHeld.delete(control);
  return since !== undefined && performance.now() - since < ENGINE_HELD_MS;
}

function tick(now: number): void {
  const list = pads();
  if (list.length === 0) {
    stop();
    return;
  }
  frame = requestAnimationFrame(tick);
  const down = pressed(list);
  const focused = document.hasFocus();
  for (const control of CONTROLS) {
    const was = held.get(control);
    if (!down.has(control)) {
      if (was) {
        held.delete(control);
        if (!was.blocked) press(control, 'keyup');
      }
      continue;
    }
    if (!was) {
      const blocked = !focused || pressedInEngine(control);
      held.set(control, {
        next: ACTIONS[control].repeats ? now + REPEAT_AFTER : Infinity,
        blocked,
      });
      if (!blocked) press(control, 'keydown');
    } else if (!was.blocked && focused && now >= was.next) {
      was.next = now + REPEAT_EVERY;
      press(control, 'keydown', true);
    } else if (!focused && !was.blocked) {
      // The window lost the focus mid-hold: let go here, and wait for a release.
      was.blocked = true;
      press(control, 'keyup');
    }
  }
}

function start(): void {
  if (frame === null) frame = requestAnimationFrame(tick);
}

function stop(): void {
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  for (const [control, h] of held) if (!h.blocked) press(control, 'keyup');
  held.clear();
}

let installed = false;

export async function installGamepad(): Promise<void> {
  if (installed || typeof navigator.getGamepads !== 'function') return;
  installed = true;
  await loadCapabilities().catch(() => undefined);
  if (capabilitiesNow()?.system.toLowerCase() === 'android') return;
  window.addEventListener('gamepadconnected', start);
  // The next frame sees whether any pad is left, and stops if none is.
  window.addEventListener('gamepaddisconnected', start);
  if (pads().length > 0) start();
}
