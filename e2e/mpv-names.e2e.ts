/**
 * Every mpv property the player reads or sets is in the catalogue
 * (src/player/mpvProps.ts). The real mpv answers a name it does not have with
 * nothing, so a wrong name looks like "no value yet" and nothing fails; the
 * fake mpv refuses such a name and keeps it, and this flow reads what it kept
 * after a film has played with the details panel open, which reads the most.
 */
import { expect, test } from '@playwright/test';
import { focused, press } from './kb';
import { prepare } from './profiles';

interface Fake {
  reads: Record<string, number>;
  uncatalogued: string[];
}

test('the player asks mpv only for names in the catalogue', async ({ page }) => {
  await prepare(page, 'keyboard');
  await page.goto('/');
  await expect.poll(() => focused(page), { timeout: 30_000 }).toContain('Play');
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  await press(page, 'i');
  await expect(page.locator('.sw-tab').first()).toBeVisible();

  const fake = () => page.evaluate(() => (window as unknown as { __fakeMpv: Fake }).__fakeMpv);
  // The panel's second reading comes in one batch: wait for it.
  await expect
    .poll(async () => Object.keys((await fake()).reads).length, { timeout: 15_000 })
    .toBeGreaterThan(60);
  expect((await fake()).uncatalogued).toEqual([]);
});
