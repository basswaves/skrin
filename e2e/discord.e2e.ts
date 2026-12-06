/**
 * The Discord status switch (GitHub #37; discord.rs): off unless chosen, in
 * Settings → Keep track of what I watch, by keys and mouse. While it is on the
 * player says where it is in a library file, again on pause, and clears it on
 * the way out; off, nothing is said at all. Not on Android.
 */
import { expect, test, type Page } from '@playwright/test';
import { focused, focusKey, mpv, onFixtureDay, open, press } from './kb';

type Said = 'clear' | { fileId: number; paused: boolean };

const said = (page: Page) =>
  page.evaluate(() => (window as unknown as { __kinemaMock: { discordSaid: Said[] } }).__kinemaMock.discordSaid);

const stored = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __kinemaMock: { settings: Map<string, string> } }).__kinemaMock.settings.get(
        'discord_presence'
      ) ?? null
  );

async function tracking(page: Page) {
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.settings-nav button', { hasText: 'Keep track of what I watch' }).first().click();
  await expect.poll(() => focusKey(page)).toMatch(/^settings-nav:/);
  return page.locator('.settings-section', { hasText: 'Show what I am watching on Discord' });
}

test('off by default; switched on and off by keys alone', async ({ page }) => {
  await open(page, 'windows');
  const section = await tracking(page);
  await expect(section).toBeVisible();
  expect(await stored(page)).toBeNull();

  await press(page, 'ArrowRight');
  for (let i = 0; i < 30 && (await focused(page)) !== 'Off'; i++) await press(page, 'ArrowDown');
  // The last row of choices on the page is this one.
  for (let i = 0; i < 30; i++) {
    const here = await section.locator('.focused').count();
    if (here) break;
    await press(page, 'ArrowDown');
  }
  await expect(section.locator('.focused')).toHaveCount(1);
  if ((await focused(page)) !== 'On') await press(page, 'ArrowLeft');
  await expect.poll(() => focused(page)).toBe('On');
  await press(page, 'Enter');
  await expect.poll(() => stored(page)).toBe('on');
  await press(page, 'ArrowRight');
  await press(page, 'Enter');
  await expect.poll(() => stored(page)).toBe('off');
  // Switching off takes the status down.
  expect(await said(page)).toEqual(['clear']);
});

test('by mouse', async ({ page }) => {
  await open(page, 'windows');
  const section = await tracking(page);
  await section.getByRole('button', { name: 'On', exact: false }).first().click();
  await expect.poll(() => stored(page)).toBe('on');
  await section.getByRole('button', { name: 'Off', exact: false }).first().click();
  await expect.poll(() => stored(page)).toBe('off');
  expect(await said(page)).toEqual(['clear']);
});

test('on: a film is said, its pause too, and cleared on leaving', async ({ page }) => {
  await onFixtureDay(page);
  await open(page, 'windows');
  await page.evaluate(async () => {
    const path = '/src/metadata/api.ts';
    const api = await import(/* @vite-ignore */ path);
    await api.setSetting('discord_presence', 'on');
  });
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  const last = async () => (await said(page)).at(-1);
  await expect.poll(async () => (await said(page)).some((s) => s !== 'clear' && !s.paused)).toBe(true);
  await press(page, 'Space');
  await expect.poll(async () => (await mpv(page)).paused).toBe(true);
  await expect
    .poll(async () => {
      const now = await last();
      return now !== 'clear' && now?.paused;
    })
    .toBe(true);
  for (let i = 0; i < 4 && (await page.locator('.player').count()); i++) await press(page, 'Escape');
  await expect(page.locator('.player')).toHaveCount(0);
  await expect.poll(last).toBe('clear');
});

test('switched off, playing says nothing', async ({ page }) => {
  await onFixtureDay(page);
  await open(page, 'windows');
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(2.5);
  expect(await said(page)).toEqual([]);
});

test('Linux has the switch too', async ({ page }) => {
  await open(page, 'linux');
  await expect(await tracking(page)).toBeVisible();
});

test('Android: no switch', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kinemaMockSystem', 'android'));
  await page.goto('/');
  await expect.poll(() => focused(page), { timeout: 30_000 }).toContain('Play');
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.settings-nav button', { hasText: 'Keep track of what I watch' }).first().click();
  await expect(page.locator('.settings-section', { hasText: 'Bring in what you watched' }).first()).toBeVisible();
  await expect(page.getByText('Show what I am watching on Discord')).toHaveCount(0);
});
