/**
 * A stubbed game controller's presses (`navigator.getGamepads` replaced by the
 * flow's init script, `window.__pads`). Skrin reads the pads once a frame
 * (src/ui/gamepad.ts), so a press is timed in frames, never in milliseconds.
 */
import type { Page } from '@playwright/test';

/**
 * One press and release of a standard pad's button: down for exactly one read,
 * however slow the frames are, so it is never missed and never repeats.
 */
export async function padTap(page: Page, button: number): Promise<void> {
  await page.evaluate(async (button) => {
    const w = window as unknown as { __pads: unknown[] };
    const set = (down: boolean) => {
      const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: down && i === button, value: 0 }));
      w.__pads = [{ id: 'stub', index: 0, connected: true, mapping: 'standard', buttons, axes: [0, 0, 0, 0] }];
    };
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    const first = w.__pads.length === 0;
    set(true);
    if (first) window.dispatchEvent(new Event('gamepadconnected'));
    // Asked for after the reader's own frame, so it runs after that read; the
    // release is made here, in the page, with no round trip in between.
    await frame();
    set(false);
    await frame();
    await frame();
  }, button);
}
