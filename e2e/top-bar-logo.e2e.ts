/**
 * Two small layout wishes (owner, 2026-12-04): the Skrin logo in the top bar
 * goes Home when clicked (mouse only: no ring, the Home tab is the keyboard's
 * way), and Settings' version sits at the foot of the section list, not just
 * under the last section.
 */
import { expect, test } from '@playwright/test';
import { focusTree, open } from './kb';

test('the logo goes Home when clicked, and is not in the focus tree', async ({ page }) => {
  await open(page, 'windows');
  await page.locator('.top-nav button', { hasText: 'Movies' }).click();
  await expect(page.locator('.top-nav button.active')).toHaveText('Movies');
  await page.locator('.top-nav .brand').click();
  await expect(page.locator('.top-nav button.active')).toHaveText('Home');
  const names = JSON.stringify(await focusTree(page));
  expect(names).not.toContain('brand');
});

test('Settings’ version sits at the foot of the section list', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, 'windows');
  await page.locator('.top-nav button', { hasText: 'Settings' }).click();
  const nav = page.locator('.settings-nav');
  const version = nav.locator('.settings-version');
  await expect(version).toBeVisible();
  const [navBox, versionBox, lastButton] = await Promise.all([
    nav.boundingBox(),
    version.boundingBox(),
    nav.locator('button').last().boundingBox(),
  ]);
  if (!navBox || !versionBox || !lastButton) throw new Error('no layout');
  // At the bottom of the column (its padding aside)…
  expect(navBox.y + navBox.height - (versionBox.y + versionBox.height)).toBeLessThan(8);
  // …and well apart from the last section, not right under it.
  expect(versionBox.y - (lastButton.y + lastButton.height)).toBeGreaterThan(40);
});
