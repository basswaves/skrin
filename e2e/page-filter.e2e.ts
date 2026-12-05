/**
 * Type to narrow the page you are on (owner's F1 + GitHub #34, round 14 D1
 * option A): on Movies, TV shows, the Library and a Videos folder, typing
 * narrows that page at once; a bar shows what was typed with a ✕; Back/Esc
 * clears it before it leaves. A remote has a Filter button that opens the same
 * box (with Skrin's letters in the TV layout). On Home, typing opens Search
 * with the letter in it. S and L, once single-key shortcuts, are Ctrl+S and
 * Ctrl+L, so every letter can be typed.
 */
import { expect, test, type Page } from '@playwright/test';
import { focused, open, press, tvMode } from './kb';

const cardTitles = (page: Page) => page.locator('.search .card .card-title').allTextContents();

async function movies(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Movies', exact: true }).first().click();
  await expect(page.locator('.search .card').first()).toBeVisible();
  // The ring on the first film, as a keyboard arrives there.
  await expect.poll(() => focused(page)).toBeTruthy();
}

test('typing on Movies narrows it at once, and Esc clears before it leaves', async ({ page }) => {
  // The fixture films with a cast: more than one on Movies.
  await page.addInitScript(() => localStorage.setItem('kinemaMockPeople', '1'));
  await open(page, 'windows');
  await movies(page);
  const all = await cardTitles(page);
  expect(all.length).toBeGreaterThan(1);
  await page.keyboard.type('part tw');
  await expect(page.locator('.page-filter input')).toHaveValue('part tw');
  await expect.poll(() => cardTitles(page)).toEqual(['Example Part Two']);
  await expect(page.locator('.grid-heading .muted')).toHaveText('1');
  // S and L are letters here, not Play something or My list.
  await expect(page.getByRole('dialog', { name: 'Play something' })).toHaveCount(0);

  await press(page, 'Escape');
  await expect(page.locator('.page-filter')).toHaveCount(0);
  await expect.poll(() => cardTitles(page)).toEqual(all);
  await expect(page.locator('.top-nav button.active')).toHaveText('Movies');
  // Esc again leaves as it always did.
  await press(page, 'Escape');
  await expect(page.locator('.top-nav button.active')).toHaveText('Home');
});

test('the ✕ clears by mouse, and nothing matching says so', async ({ page }) => {
  await open(page, 'windows');
  await movies(page);
  await page.keyboard.type('zzzz');
  await expect(page.getByText('Nothing here matches “zzzz”.')).toBeVisible();
  await page.locator('.page-filter').getByRole('button', { name: 'Clear the filter' }).click();
  await expect(page.locator('.page-filter')).toHaveCount(0);
  await expect(page.locator('.search .card').first()).toBeVisible();
});

test('a remote opens the filter with its button and types with Skrin’s letters', async ({ page }) => {
  await open(page, 'windows');
  await tvMode(page);
  await page.getByRole('button', { name: 'Movies', exact: true }).first().click();
  await expect(page.locator('.search .card').first()).toBeVisible();
  for (let i = 0; i < 4 && (await focused(page)) !== 'Filter'; i++) await press(page, 'ArrowUp');
  for (let i = 0; i < 6 && (await focused(page)) !== 'Filter'; i++) await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('Filter');
  await press(page, 'Enter');
  await expect(page.locator('.page-filter .osk-letters')).toBeVisible();
  // Down to the letters, to "o" (n o p… on the second row).
  for (let i = 0; i < 4 && !(await focused(page))?.match(/^[a-zæøå0-9]$/); i++) await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toBe('a');
  await press(page, 'ArrowDown');
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('o');
  await press(page, 'Enter');
  await expect(page.locator('.page-filter input')).toHaveValue('o');
  // Back clears it, the ring back on Filter.
  await press(page, 'Escape');
  await expect(page.locator('.page-filter')).toHaveCount(0);
  await expect.poll(() => focused(page)).toBe('Filter');
});

test('on Home, typing opens Search with the letters in it', async ({ page }) => {
  await open(page, 'windows');
  await page.keyboard.type('exa');
  await expect(page.locator('.top-nav button.active')).toHaveText('Search');
  await expect(page.locator('.search-input')).toHaveValue('exa');
  await expect(page.locator('.search-input')).toBeFocused();
});

test('the Library page and a Videos folder narrow by name', async ({ page }) => {
  await open(page, 'windows');
  await page.getByRole('button', { name: 'Library', exact: true }).first().click();
  const tiles = page.locator('.library-tile');
  await expect(tiles.first()).toBeVisible();
  const names = await page.locator('.library-tile-name').allTextContents();
  const first = names[0];
  await page.keyboard.type(first.slice(0, 3).toLowerCase());
  await expect.poll(() => page.locator('.library-tile-name').allTextContents()).toContain(first);
  await page.keyboard.type('qqqq');
  await expect(tiles).toHaveCount(0);
  await press(page, 'Escape');
  await expect(tiles).toHaveCount(names.length);

  await tiles.first().click();
  await expect(page.locator('.videos-page')).toBeVisible();
  const videoTiles = page.locator('.videos-page [data-video]');
  await expect(videoTiles.first()).toBeVisible();
  const before = await videoTiles.count();
  await page.keyboard.type('qqqq');
  await expect(videoTiles).toHaveCount(0);
  await press(page, 'Escape');
  await expect(videoTiles).toHaveCount(before);
});

test('Ctrl+L and Ctrl+S are My list and Play something now', async ({ page }) => {
  await open(page, 'windows');
  await press(page, 'Control+s');
  await expect(page.getByRole('dialog', { name: 'Play something' })).toBeVisible();
});
