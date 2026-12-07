/**
 * Game controllers (src/ui/gamepad.ts) with a stubbed `navigator.getGamepads`:
 * a pad is read only while one is connected, D-pad and stick move and repeat
 * when held, A and B never repeat, Y plays and pauses, LB/RB switch the top
 * tabs, and nothing is pressed while the window does not have the focus.
 */
import { expect, test, type Page } from '@playwright/test';
import { pause } from './kb';
import { padTap } from './pad';

type Button = 'a' | 'b' | 'y' | 'lb' | 'rb' | 'up' | 'down' | 'left' | 'right';
const INDEX: Record<Button, number> = { a: 0, b: 1, y: 3, lb: 4, rb: 5, up: 12, down: 13, left: 14, right: 15 };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __pads: unknown[]; __keys: string[] };
    w.__pads = [];
    w.__keys = [];
    Object.defineProperty(navigator, 'getGamepads', { value: () => w.__pads, configurable: true });
    window.addEventListener('keydown', (e) => w.__keys.push(e.key + (e.repeat ? '*' : '')), true);
  });
  // A day whose hero is a film (player.e2e.ts, DAYS).
  await page.clock.setFixedTime(new Date('2026-10-02T12:00:00'));
  await page.addInitScript(() => localStorage.removeItem('kinemaMockSystem'));
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
});

function focused(page: Page): Promise<string> {
  return page.evaluate(() => document.querySelector('.focused')?.textContent ?? '');
}

function polling(page: Page): Promise<boolean> {
  return page.evaluate(async (module) => {
    const m = await import(/* @vite-ignore */ module);
    return (m.gamepadPolling as () => boolean)();
  }, '/src/ui/gamepad.ts');
}

/** One standard pad, these buttons down and the left stick at `stick`. */
async function pad(page: Page, down: Button[] = [], stick: [number, number] = [0, 0]): Promise<void> {
  const pressed = down.map((b) => INDEX[b]);
  // Two frames after, so the pads have been read: a press shorter than a frame is never seen.
  await page.evaluate(
    async ({ pressed, stick }) => {
      const w = window as unknown as { __pads: unknown[] };
      const first = w.__pads.length === 0;
      const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: 0 }));
      w.__pads = [{ id: 'stub', index: 0, connected: true, mapping: 'standard', buttons, axes: [...stick, 0, 0] }];
      if (first) window.dispatchEvent(new Event('gamepadconnected'));
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    },
    { pressed, stick }
  );
}

function keys(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __keys: string[] }).__keys.splice(0));
}

test('pads are read only while one is connected', async ({ page }) => {
  expect(await polling(page)).toBe(false);
  await pad(page);
  await expect.poll(() => polling(page)).toBe(true);
  await page.evaluate(() => {
    (window as unknown as { __pads: unknown[] }).__pads = [];
    window.dispatchEvent(new Event('gamepaddisconnected'));
  });
  await expect.poll(() => polling(page)).toBe(false);
});

test('D-pad and stick move, a held direction repeats', async ({ page }) => {
  await pad(page);
  await keys(page);
  const before = await focused(page);
  await padTap(page, INDEX.right);
  await expect.poll(() => focused(page)).not.toBe(before);
  expect(await keys(page)).toEqual(['ArrowRight']);

  await pad(page, [], [-0.9, 0.2]);
  await pause(page, 900, 'a held stick repeats after 400 ms, then every 110 ms');
  await pad(page);
  const held = await keys(page);
  expect(held[0]).toBe('ArrowLeft');
  expect(held.filter((k) => k === 'ArrowLeft*').length).toBeGreaterThanOrEqual(2);
  expect(held.every((k) => k.startsWith('ArrowLeft'))).toBe(true);
});

test('A chooses and B goes back, once each however long held; Y plays and pauses', async ({ page }) => {
  await pad(page);
  await keys(page);
  await pad(page, ['a']);
  await expect(page.locator('.player')).toBeAttached();
  await pause(page, 800, 'longer than a direction takes to repeat');
  await pad(page);
  expect((await keys(page)).filter((k) => k.startsWith('Enter'))).toEqual(['Enter']);

  await padTap(page, INDEX.y);
  expect(await keys(page)).toContain('MediaPlayPause');

  await pad(page, ['b']);
  await expect(page.locator('.player')).toHaveCount(0);
  await pause(page, 800, 'longer than a direction takes to repeat');
  await pad(page);
  expect((await keys(page)).filter((k) => k.startsWith('BrowserBack'))).toEqual(['BrowserBack']);
});

test('LB and RB switch the top tabs, stopping at the ends', async ({ page }) => {
  const active = () => page.locator('.top-nav .active').innerText();
  await pad(page);
  await padTap(page, INDEX.rb);
  await expect.poll(active).toBe('Movies');
  await padTap(page, INDEX.rb);
  await expect.poll(active).toBe('TV shows');
  await padTap(page, INDEX.lb);
  await expect.poll(active).toBe('Movies');
  await padTap(page, INDEX.lb);
  await expect.poll(active).toBe('Home');
  await padTap(page, INDEX.lb);
  await pause(page, 200, 'a few frames for a press that should do nothing');
  await expect.poll(active).toBe('Home');
});

test('nothing is pressed while the window does not have the focus', async ({ page }) => {
  await pad(page);
  await page.evaluate(() => {
    document.hasFocus = () => false;
  });
  await pad(page, ['a']);
  await pause(page, 300, 'a few frames for a press that should do nothing');
  // The button held from before the focus came back is not a press either.
  await page.evaluate(() => {
    document.hasFocus = () => true;
  });
  await pause(page, 300, 'a few frames for a press that should do nothing');
  expect(await keys(page)).toEqual([]);
  await expect(page.locator('.player')).toHaveCount(0);
  await pad(page);
  await pad(page, ['a']);
  await expect(page.locator('.player')).toBeAttached();
});
