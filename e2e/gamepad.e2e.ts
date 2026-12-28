/**
 * Game controllers (src/ui/gamepad.ts) with a stubbed `navigator.getGamepads`:
 * a pad is read only while one is connected, D-pad and stick move and repeat
 * when held, A and B never repeat, Y plays and pauses, LB/RB switch the top
 * tabs, and nothing is pressed while the window does not have the focus.
 */
import { expect, test, type Page } from './test';
import { pause } from './kb';
import { padHold, padTap, padUnplug, stubPads } from './pad';

test.beforeEach(async ({ page }) => {
  await stubPads(page);
  await page.addInitScript(() => {
    const w = window as unknown as { __keys: string[] };
    w.__keys = [];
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

function keys(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __keys: string[] }).__keys.splice(0));
}

test('pads are read only while one is connected', async ({ page }) => {
  expect(await polling(page)).toBe(false);
  await padHold(page);
  await expect.poll(() => polling(page)).toBe(true);
  await padUnplug(page);
  await expect.poll(() => polling(page)).toBe(false);
});

test('D-pad and stick move, a held direction repeats', async ({ page }) => {
  await padHold(page);
  await keys(page);
  const before = await focused(page);
  await padTap(page, 'right');
  await expect.poll(() => focused(page)).not.toBe(before);
  expect(await keys(page)).toEqual(['ArrowRight']);

  await padHold(page, [], [-0.9, 0.2]);
  await pause(page, 900, 'a held stick repeats after 400 ms, then every 110 ms');
  await padHold(page);
  const held = await keys(page);
  expect(held[0]).toBe('ArrowLeft');
  expect(held.filter((k) => k === 'ArrowLeft*').length).toBeGreaterThanOrEqual(2);
  expect(held.every((k) => k.startsWith('ArrowLeft'))).toBe(true);
});

test('A chooses and B goes back, once each however long held; Y plays and pauses', async ({ page }) => {
  await padHold(page);
  await keys(page);
  await padHold(page, ['a']);
  await expect(page.locator('.player')).toBeAttached();
  await pause(page, 800, 'longer than a direction takes to repeat');
  await padHold(page);
  expect((await keys(page)).filter((k) => k.startsWith('Enter'))).toEqual(['Enter']);

  await padTap(page, 'y');
  expect(await keys(page)).toContain('MediaPlayPause');

  await padHold(page, ['b']);
  await expect(page.locator('.player')).toHaveCount(0);
  await pause(page, 800, 'longer than a direction takes to repeat');
  await padHold(page);
  expect((await keys(page)).filter((k) => k.startsWith('BrowserBack'))).toEqual(['BrowserBack']);
});

test('LB and RB switch the top tabs, stopping at the ends', async ({ page }) => {
  const active = () => page.locator('.top-nav .active').innerText();
  await padHold(page);
  await padTap(page, 'rb');
  await expect.poll(active).toBe('Movies');
  await padTap(page, 'rb');
  await expect.poll(active).toBe('TV shows');
  await padTap(page, 'lb');
  await expect.poll(active).toBe('Movies');
  await padTap(page, 'lb');
  await expect.poll(active).toBe('Home');
  await padTap(page, 'lb');
  await pause(page, 200, 'a few frames for a press that should do nothing');
  await expect.poll(active).toBe('Home');
});

test('nothing is pressed while the window does not have the focus', async ({ page }) => {
  await padHold(page);
  await page.evaluate(() => {
    document.hasFocus = () => false;
  });
  await padHold(page, ['a']);
  await pause(page, 300, 'a few frames for a press that should do nothing');
  // The button held from before the focus came back is not a press either.
  await page.evaluate(() => {
    document.hasFocus = () => true;
  });
  await pause(page, 300, 'a few frames for a press that should do nothing');
  expect(await keys(page)).toEqual([]);
  await expect(page.locator('.player')).toHaveCount(0);
  await padHold(page);
  await padHold(page, ['a']);
  await expect(page.locator('.player')).toBeAttached();
});

// Linux: the film is in mpv's own window, in front, where the page has neither
// the focus nor a pad to read; mpv reads it and says what was pressed (mpvPad.ts).
test('in front of a film in mpv’s own window, a press mpv read counts, and once', async ({ page }) => {
  const inMpv = (control: string, state: 'down' | 'up') =>
    page.evaluate(([c, s]) => {
      (window as unknown as { __fakeMpvPad: (c: string, s: string) => void }).__fakeMpvPad(c, s);
    }, [control, state]);
  const focus = (on: boolean) =>
    page.evaluate((has) => {
      document.hasFocus = () => has;
    }, on);
  await page.addInitScript(() => localStorage.setItem('kinemaMockSystem', 'linux'));
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await padTap(page, 'a');
  await expect(page.locator('.player')).toBeAttached();
  await focus(false);
  await keys(page);

  await inMpv('y', 'down');
  await expect.poll(() => keys(page)).toEqual(['MediaPlayPause']);
  await inMpv('y', 'up');
  await inMpv('right', 'down');
  await expect.poll(() => keys(page)).toEqual(['ArrowRight']);
  await inMpv('right', 'up');

  // The first Back leaves full screen, the second the player. Held as Skrin's
  // own window comes to the front, it is not pressed again there.
  await inMpv('b', 'down');
  await inMpv('b', 'up');
  await expect.poll(() => keys(page)).toEqual(['BrowserBack']);
  await inMpv('b', 'down');
  await expect(page.locator('.player')).toHaveCount(0);
  expect(await keys(page)).toEqual(['BrowserBack']);
  await focus(true);
  await padHold(page, ['b']);
  await pause(page, 300, 'a few frames for a press that should do nothing');
  expect(await keys(page)).toEqual([]);
  // Let go and pressed again, it counts.
  await padHold(page);
  await padHold(page, ['right']);
  expect(await keys(page)).toEqual(['ArrowRight']);
});
