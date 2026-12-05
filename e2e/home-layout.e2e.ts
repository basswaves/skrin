/**
 * Settings → Home arranges Home's rows (owner's F5, round 14, D3 option A):
 * Move up, Move down, a Shown switch, "Put back as it was" — by remote keys
 * as well as by mouse — and Home follows.
 */
import { expect, test, type Page } from '@playwright/test';
import { focused, open, press } from './kb';

const railHeadings = (page: Page) =>
  page.locator('.home .rail:visible .rail-heading').evaluateAll((els) =>
    els.map((el) => (el.querySelector('.rail-heading-link') ?? el).textContent?.trim() ?? '')
  );

async function homeSection(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.settings-nav button', { hasText: /^Home$/ }).click();
  await expect(page.locator('.settings-content h2', { hasText: 'Home' })).toBeVisible();
}

const goHome = (page: Page) => page.locator('.top-nav button', { hasText: 'Home' }).first().click();

test('rows move and hide by mouse, and Put back restores Home', async ({ page }) => {
  await open(page, 'windows');
  const before = await railHeadings(page);
  expect(before.slice(0, 3)).toEqual(['Recently added', 'TV shows', 'Movies']);

  await homeSection(page);
  const row = (name: string) => page.locator('.home-layout-row', { hasText: name });
  await row('TV shows and Movies').getByRole('button', { name: /Move up/ }).click();
  await row('Recently added').getByRole('button', { name: /Shown/ }).click();
  await expect(row('Recently added').getByRole('button', { name: 'Hidden' })).toBeVisible();

  await goHome(page);
  await expect.poll(() => railHeadings(page)).toEqual(['TV shows', 'Movies']);

  await homeSection(page);
  await page.getByRole('button', { name: 'Put back as it was' }).click();
  await goHome(page);
  await expect.poll(() => railHeadings(page)).toEqual(before);
});

test('a remote moves a row with the ring following it, and the choice is kept', async ({ page }) => {
  await open(page, 'windows');
  await homeSection(page);
  // Into the section, down to Genres' Move up.
  const names = await page.locator('.home-layout-name').allTextContents();
  const genres = names.indexOf('Genres');
  await page.locator('.settings-nav button.active').click();
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toMatch(/Move up/);
  await press(page, 'ArrowDown', genres);
  await press(page, 'Enter', 2);
  await expect.poll(() => page.locator('.home-layout-name').allTextContents()).toEqual(
    [...names.slice(0, genres - 2), 'Genres', ...names.slice(genres - 2, genres), ...names.slice(genres + 1)]
  );
  // Still on Genres' row.
  expect(
    await page.evaluate(() => document.querySelector('.focused')?.closest('.home-layout-row')?.textContent)
  ).toContain('Genres');

  // Kept in the library's settings, as Home's next start reads it.
  const saved = await page.evaluate(async (module) => {
    const api = await import(/* @vite-ignore */ module);
    return (api.getSetting as (key: string) => Promise<string | null>)('home_layout');
  }, '/src/metadata/api.ts');
  const kinds = (JSON.parse(saved ?? '[]') as { kind: string }[]).map((r) => r.kind);
  expect(kinds.indexOf('genres')).toBe(genres - 2);
});
