/**
 * The details panel during playback (round 17 F, the owner's finding #24):
 * the pointer in the panel holds the play bar where it is, so the panel,
 * which sits above the bar while it shows, stops jumping up and down each
 * time the mouse rests and moves again. Keys are unchanged: the bar still
 * steps back after a while.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { focused, pause, press } from './kb';
import { prepare, type Way } from './profiles';

/** Into the player, the film playing. */
async function play(page: Page, way: Way): Promise<void> {
  await prepare(page, way);
  await page.goto('/');
  await expect.poll(() => focused(page), { timeout: 30_000 }).toContain('Play');
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
}

/** The `i` panel on its All tab, by its number key. */
async function allBesideTheFilm(page: Page): Promise<Locator> {
  await press(page, 'i');
  const tab = page.locator('.sw-tab', { hasText: /^\s*\d*\s*All/ });
  await expect(tab).toBeVisible();
  await expect(async () => {
    await press(page, await allNumber(page));
    await expect(tab).toHaveClass(/current/, { timeout: 1000 });
  }).toPass({ timeout: 15000 });
  return page.locator('.sw-body[data-tab="all"]');
}

async function allNumber(page: Page): Promise<string> {
  const names = await page.locator('.sw-tab').allTextContents();
  return String(names.findIndex((n) => /All/.test(n)) + 1);
}

test('#24 the pointer in the details panel holds the play bar and the panel still', async ({ page }) => {
  await play(page, 'mouse');
  const body = await allBesideTheFilm(page);
  const player = page.locator('.player');
  const panel = page.locator('.stats-panel');
  // Into the panel, then rest longer than the bar's 3.2 s.
  const box = (await body.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 10);
  await page.mouse.move(box.x + box.width / 2 + 5, box.y + 20, { steps: 3 });
  await expect(player).not.toHaveClass(/osd-hidden/);
  const top = (await panel.boundingBox())!.y;
  await pause(page, 4200, 'longer than the bar takes to step back');
  await expect(player).not.toHaveClass(/osd-hidden/);
  // Scrolling and moving on inside it change nothing either.
  await page.mouse.wheel(0, 120);
  await page.mouse.move(box.x + box.width / 3, box.y + 30, { steps: 3 });
  await pause(page, 4200, 'resting again');
  await expect(player).not.toHaveClass(/osd-hidden/);
  expect(Math.abs((await panel.boundingBox())!.y - top)).toBeLessThan(2);
  // Out onto the film: the bar steps back as before.
  await page.mouse.move(box.x + box.width / 2, 40, { steps: 3 });
  await expect(player).toHaveClass(/osd-hidden/, { timeout: 6000 });
});

test('#24 keys with the panel open: the bar still steps back', async ({ page }) => {
  await play(page, 'keyboard');
  await allBesideTheFilm(page);
  await press(page, 'ArrowRight');
  await expect(page.locator('.player')).toHaveClass(/osd-hidden/, { timeout: 6000 });
});
