/**
 * A stubbed game controller: `stubPads` replaces `navigator.getGamepads` with
 * one standard pad that `padHold` and `padTap` set. Skrin reads the pads once
 * a frame (src/ui/gamepad.ts), so a press is timed in frames, never in
 * milliseconds.
 */
import type { Page } from '@playwright/test';

/** The standard pad's buttons, by the index the Gamepad API gives them. */
export const BUTTON = {
  a: 0,
  b: 1,
  y: 3,
  lb: 4,
  rb: 5,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const;
export type Button = keyof typeof BUTTON;

/** In the page: what the pad answers, set by button index. */
type PadWindow = Window & {
  __padSet: (pressed: number[], stick?: number[]) => void;
  __padUnplug: () => void;
};

/** Before `goto`: no pad connected until the first press or hold, which connects one. */
export async function stubPads(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let pads: unknown[] = [];
    Object.defineProperty(navigator, 'getGamepads', { value: () => pads, configurable: true });
    (window as unknown as PadWindow).__padSet = (pressed, stick = [0, 0]) => {
      const first = pads.length === 0;
      const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: 0 }));
      pads = [{ id: 'stub', index: 0, connected: true, mapping: 'standard', buttons, axes: [...stick, 0, 0] }];
      if (first) window.dispatchEvent(new Event('gamepadconnected'));
    };
    (window as unknown as PadWindow).__padUnplug = () => {
      pads = [];
      window.dispatchEvent(new Event('gamepaddisconnected'));
    };
  });
}

/** The pad taken away: none connected until the next press or hold. */
export async function padUnplug(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as PadWindow).__padUnplug());
}

/**
 * These buttons held and the left stick at `stick` (none: all let go), until
 * the next call. Returns two frames later, so the pads have been read.
 */
export async function padHold(
  page: Page,
  held: Button[] = [],
  stick: [number, number] = [0, 0]
): Promise<void> {
  await page.evaluate(
    async ({ pressed, stick }) => {
      (window as unknown as PadWindow).__padSet(pressed, stick);
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    },
    { pressed: held.map((b) => BUTTON[b]), stick }
  );
}

/**
 * One press and release: down for exactly one read, however slow the frames
 * are, so it is never missed and never repeats.
 */
export async function padTap(page: Page, button: Button): Promise<void> {
  await page.evaluate(async (index) => {
    const set = (window as unknown as PadWindow).__padSet;
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    set([index]);
    // Asked for after the reader's own frame, so it runs after that read; the
    // release is made here, in the page, with no round trip in between.
    await frame();
    set([]);
    await frame();
    await frame();
  }, BUTTON[button]);
}
