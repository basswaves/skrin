/**
 * Jump by letter: a grid ordered by title with many entries has a strip of
 * letters on its right edge. By keys and a remote it is Right from the last
 * column, OK jumps, Left goes back; the mouse clicks it; a controller's
 * D-pad and A do as the keys. Other orders have none, and typing still
 * narrows the page.
 */
import { expect, test, type Page } from '@playwright/test';
import { open as openAs, pause, press, settled } from './kb';

/** The key of the control holding the ring. */
const ringKey = (page: Page) =>
  page.evaluate(() => document.querySelector('.focused')?.getAttribute('data-nav-key') ?? '');
const ringName = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector('.focused');
    return (el?.getAttribute('aria-label') ?? el?.textContent ?? '').trim();
  });
const rail = (page: Page) => page.locator('.letter-rail');
const scrolled = (page: Page) => page.evaluate(() => document.querySelector('.browse')?.scrollTop ?? 0);

/** Right along the row until the ring is on the letters. */
async function toRail(page: Page): Promise<void> {
  for (let i = 0; i < 20 && !(await ringKey(page)).startsWith('letter:'); i++) await press(page, 'ArrowRight');
  expect(await ringKey(page)).toMatch(/^letter:/);
}

/** Movies ordered A–Z, with 200 films spread over the alphabet. */
async function movies(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('kinemaMockTitles', '200');
    localStorage.setItem('kinemaMockLetters', '1');
  });
  await openAs(page, 'windows');
  await page.getByRole('button', { name: 'Movies', exact: true }).first().click();
  await expect(page.locator('.search .card').first()).toBeVisible();
}

test('by keys: only A–Z has letters, Right reaches them, OK jumps, Left goes back', async ({ page }) => {
  await movies(page);
  await expect(rail(page)).toHaveCount(0);
  await expect.poll(() => ringKey(page)).toMatch(/^grid:/);
  await press(page, 'ArrowUp');
  await press(page, 'ArrowRight'); // Recently added → A–Z
  await press(page, 'Enter');
  await expect(rail(page)).toBeVisible();
  await press(page, 'ArrowDown');
  const from = await ringKey(page);
  expect(from).toMatch(/^grid:/);

  await toRail(page);
  const left = await ringKey(page);
  const edge = await ringName(page);
  expect(edge).toMatch(/^Jump to /);
  // Left comes back to the row it was left from, at the last column.
  await press(page, 'ArrowLeft');
  expect(await ringKey(page)).toMatch(/^grid:/);
  await press(page, 'ArrowRight');
  expect(await ringKey(page)).toBe(left);

  // Down the letters to T, far below what is drawn.
  for (let i = 0; i < 40 && (await ringKey(page)) !== 'letter:T'; i++) await press(page, 'ArrowDown');
  expect(await scrolled(page)).toBeLessThan(50); // the page stays while on the letters
  await press(page, 'Enter');
  await expect.poll(() => ringName(page)).toMatch(/^T Extra Film/);
  await settled(page);
  expect(await scrolled(page)).toBeGreaterThan(500);
  await expect(page.locator('.card.focused')).toBeInViewport();
  // The grid goes on from there, and the letters are entered on the letter in hand.
  await toRail(page);
  expect(await ringKey(page)).toMatch(/^letter:[T-Z]$/);
});

test('by mouse: a click on a letter, also reversed; typing still narrows', async ({ page }) => {
  await movies(page);
  await page.getByRole('button', { name: /^A–Z/ }).click();
  await rail(page).getByRole('button', { name: 'Jump to M' }).click();
  await expect.poll(() => ringName(page)).toMatch(/^M Extra Film/);
  await expect(page.locator('.card.focused')).toBeInViewport();

  await page.getByRole('button', { name: /^A–Z/ }).click();
  await expect(rail(page).locator('button').first()).not.toHaveText('A');
  await rail(page).getByRole('button', { name: 'Jump to B' }).click();
  await expect.poll(() => ringName(page)).toMatch(/^B Extra Film/);

  // A letter key is the filter's, never a jump; a short list has no letters.
  await page.keyboard.type('m extra film 13');
  await expect(page.locator('.page-filter input')).toHaveValue('m extra film 13');
  await expect(rail(page)).toHaveCount(0);
});

test('a controller: D-pad to the letters and A jumps', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __pads: unknown[] };
    w.__pads = [];
    Object.defineProperty(navigator, 'getGamepads', { value: () => w.__pads, configurable: true });
  });
  await movies(page);
  await page.getByRole('button', { name: /^A–Z/ }).click();
  await press(page, 'ArrowDown');
  const tap = async (button: number) => {
    for (const down of [true, false]) {
      await page.evaluate(
        ([index, held]) => {
          const pad = {
            id: 'Stub pad', index: 0, connected: true, mapping: 'standard', axes: [0, 0],
            buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: held === 1 && i === index, value: 0 })),
          };
          const w = window as unknown as { __pads: unknown[] };
          const first = w.__pads.length === 0;
          w.__pads = [pad];
          if (first) window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: pad }));
        },
        [button, down ? 1 : 0]
      );
      await pause(page, 100, 'input pacing: the controller is read once a frame');
    }
  };
  for (let i = 0; i < 20 && !(await ringKey(page)).startsWith('letter:'); i++) await tap(15);
  expect(await ringKey(page)).toMatch(/^letter:/);
  await tap(13);
  await tap(0);
  await expect.poll(() => ringKey(page)).toMatch(/^grid:/);
});

test('a long Videos folder without subfolders has letters too', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('kinemaMockVideos', '80');
    localStorage.setItem('kinemaMockRootVideos', '1');
    localStorage.setItem('kinemaMockLetters', '1');
  });
  await openAs(page, 'windows');
  await page.getByRole('button', { name: 'Library', exact: true }).first().click();
  await page.getByRole('button', { name: 'Home videos' }).click();
  await expect(page.locator('.video-tile').first()).toBeVisible();
  await expect(rail(page)).toBeVisible();
  await expect.poll(() => ringKey(page)).toMatch(/^video:/);
  await toRail(page);
  await press(page, 'ArrowLeft');
  expect(await ringKey(page)).toMatch(/^video:/);
  await rail(page).getByRole('button', { name: 'Jump to T' }).click();
  await expect.poll(() => ringName(page)).toMatch(/^T clip/i);
  await expect(page.locator('.video-tile.focused')).toBeInViewport();
});
