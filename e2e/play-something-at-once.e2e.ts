/**
 * "Play something: ask first / play at once" (GitHub #43;
 * src/ui/somethingAtOnce.ts): Settings → Playback. Ask first (default) shows
 * the pick; play at once starts it, by the same rules, and the player's title
 * says what plays. Mouse, keyboard and remote reach both ways.
 */
import { expect, test, type Page } from '@playwright/test';
import { open, press, pause } from './kb';

type MockWindow = Window & { __kinemaMock: { settings: Map<string, string> } };

const setMode = (page: Page, mode: string | null) =>
  page.evaluate((m) => {
    const s = (window as unknown as MockWindow).__kinemaMock.settings;
    if (m) s.set('play_something_mode', m);
  }, mode);

test('ask first is the default: Ctrl+S shows the pick, nothing plays', async ({ page }) => {
  await open(page, 'windows');
  await press(page, 'Control+s');
  await expect(page.getByRole('dialog', { name: 'Play something' })).toBeVisible();
  await expect(page.locator('.player')).toHaveCount(0);
});

test('play at once: Ctrl+S starts a title straight away, no dialog', async ({ page }) => {
  await open(page, 'windows');
  await setMode(page, 'now');
  await press(page, 'Control+s');
  await expect(page.locator('.player')).toBeAttached();
  await expect(page.getByRole('dialog', { name: 'Play something' })).toHaveCount(0);
  await expect(page.locator('.player')).toContainText(/\S/);
});

test('play at once: the Home button too, by the mouse', async ({ page }) => {
  await open(page, 'windows');
  await setMode(page, 'now');
  await page.getByRole('button', { name: 'Play something' }).first().click();
  await expect(page.locator('.player')).toBeAttached();
});

test('the setting: in Playback, Ask first by default, chosen by keys and kept', async ({ page }) => {
  await open(page, 'windows');
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.settings-nav button', { hasText: 'Playback' }).first().click();
  const row = page.locator('.choice-row', { hasText: 'Play something' });
  await expect(row.locator('.choice.chosen')).toHaveText(/Ask first/);
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 12; i++) {
    if (await row.evaluate((r) => !!r.querySelector('.focused'))) break;
    await page.keyboard.press('ArrowDown');
    await pause(page, 120, 'input pacing');
  }
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(row.locator('.choice.chosen')).toHaveText(/Play at once/);
  expect(
    await page.evaluate(() => (window as unknown as MockWindow).__kinemaMock.settings.get('play_something_mode'))
  ).toBe('now');
});
