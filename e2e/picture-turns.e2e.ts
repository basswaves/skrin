/**
 * On Android the web view answers few requests at a time, so a page of posters asks for
 * four small copies at once (src/ui/pictureTurns.ts). The pictures here are answered by
 * the test, which counts how many are open. A computer asks as it always did.
 */
import { expect, test, type Page, type Route } from './test';
import { pause } from './kb';
import { homeReady, prepare } from './profiles';

const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="3"/>';
const name = (route: Route) => new URL(route.request().url()).pathname.slice(1);

interface Asked {
  names: string[];
  open: Map<string, Route>;
  most: number;
}

async function movies(page: Page, system: string, answer?: (n: string, r: Route) => Promise<void> | null): Promise<Asked> {
  const asked: Asked = { names: [], open: new Map(), most: 0 };
  await page.route('http://thumb.localhost/**', async (route) => {
    const n = name(route);
    asked.names.push(n);
    const now = answer?.(n, route);
    if (now) return now;
    asked.open.set(n, route);
    asked.most = Math.max(asked.most, asked.open.size);
  });
  await prepare(page, 'keyboard', { kinemaMockSystem: system, kinemaMockTitles: '300', kinemaMockSmallCopies: '1' });
  await page.goto('/');
  await homeReady(page);
  await page.locator('nav button', { hasText: 'Movies' }).first().click();
  await expect(page.locator('.card').first()).toBeVisible();
  return asked;
}

async function answerAll(asked: Asked, how: 'load' | 'fail'): Promise<void> {
  const all = [...asked.open.values()];
  asked.open.clear();
  await Promise.all(all.map((r) => (how === 'load' ? r.fulfill({ contentType: 'image/svg+xml', body: PICTURE }) : r.fulfill({ status: 404, body: '' })).catch(() => undefined)));
}

/** Posters on the screen that are not there yet. */
const missing = (page: Page) =>
  page.evaluate(() => {
    const on = Array.from(document.querySelectorAll<HTMLImageElement>('.card img')).filter((i) => {
      const r = (i.closest('.card') as Element).getBoundingClientRect();
      return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    });
    return on.filter((i) => !(i.complete && i.naturalWidth > 0)).length;
  });

test('Android: four at a time, and all on the screen come', async ({ page }) => {
  const asked = await movies(page, 'android');
  await expect.poll(() => asked.open.size).toBe(4);
  await expect(async () => {
    await answerAll(asked, 'load');
    expect(await missing(page)).toBe(0);
  }).toPass({ timeout: 20_000, intervals: [50] });
  expect(asked.most).toBeLessThanOrEqual(4);
});

test('Android: pictures that fail, or are taken off the page, give their places back', async ({ page }) => {
  const asked = await movies(page, 'android');
  await expect.poll(() => asked.open.size).toBe(4);
  await answerAll(asked, 'fail');
  await expect.poll(() => asked.open.size).toBe(4);
  // These four are never answered. Typing takes them off the page, and others come.
  asked.open.clear();
  await page.keyboard.type('film 15');
  await expect(page.locator('.page-filter input')).toHaveValue('film 15');
  await expect(async () => {
    await answerAll(asked, 'load');
    expect(await missing(page)).toBe(0);
  }).toPass({ timeout: 8_000, intervals: [50] });
});

test('Android: one that is never answered holds its place for a while only', async ({ page }) => {
  const asked = await movies(page, 'android');
  await expect.poll(() => asked.open.size).toBe(4);
  const stuck = new Set(asked.open.keys());
  await expect.poll(() => asked.open.size, { timeout: 20_000 }).toBe(8);
  await expect(async () => {
    stuck.forEach((n) => asked.open.delete(n));
    await answerAll(asked, 'load');
    expect(await missing(page)).toBe(4);
  }).toPass({ timeout: 10_000, intervals: [50] });
});

test('Android: after a jump down the page, what is on the screen comes first', async ({ page }) => {
  const asked = await movies(page, 'android');
  await expect.poll(() => asked.open.size).toBe(4);
  await page.locator('.card').last().scrollIntoViewIfNeeded();
  await pause(page, 300, 'the page notices what came near a frame after the jump');
  const before = asked.names.length;
  await answerAll(asked, 'load');
  await expect.poll(() => asked.names.length).toBe(before + 4);
  const here = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLImageElement>('.card img'))
      .filter((i) => {
        const r = (i.closest('.card') as Element).getBoundingClientRect();
        return r.bottom > 0 && r.top < innerHeight;
      })
      .map((i) => i.getAttribute('src') ?? '')
  );
  for (const n of asked.names.slice(before)) expect(here.some((src) => src.includes(`/${n}?`)), n).toBe(true);
});

test('Android: a poster seen before is there at once, also while others are stuck', async ({ page }) => {
  let hold = false;
  const asked = await movies(page, 'android', (_n, r) => (hold ? null : r.fulfill({ contentType: 'image/svg+xml', body: PICTURE })));
  await expect.poll(() => missing(page)).toBe(0);
  const first = await page.locator('.card img').first().getAttribute('src');
  // Four further down take every place, and are never answered.
  hold = true;
  await page.locator('.card').last().scrollIntoViewIfNeeded();
  await expect.poll(() => asked.open.size).toBe(4);
  await page.locator('nav button', { hasText: 'Home' }).first().click();
  await page.locator('nav button', { hasText: 'Movies' }).first().click();
  await expect(page.locator('.card img').first()).toHaveAttribute('src', first ?? 'none', { timeout: 1000 });
});

test('a computer asks for them all, as before', async ({ page }) => {
  const asked = await movies(page, 'windows');
  await expect.poll(() => asked.open.size).toBeGreaterThan(4);
});
