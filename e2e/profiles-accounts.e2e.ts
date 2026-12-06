/**
 * Accounts per profile (PROFILES.md §4, round 17 B2): SIMKL signed in on one
 * profile leaves the other signed out, and the same account on a second
 * profile is refused — by remote, keyboard, game controller and mouse. The
 * mock's SIMKL approves on the third poll; nothing leaves the page.
 */
import { expect, test, type Page } from '@playwright/test';
import { focusKey } from './kb';
import { WAYS, homeReady, prepare, settingsSection, step, stepTo, type Way } from './profiles';

const TWO = {
  kinemaMockFirstName: 'Ann',
  kinemaMockProfiles: JSON.stringify([{ name: 'Ben' }]),
  kinemaMockLastProfile: '1',
};

const focusedText = (page: Page) =>
  page.evaluate(() => document.querySelector('.focused')?.textContent?.trim() ?? '');

/** Settings → Keep track of what I watch; Settings may open there again, where it was left. */
async function openTracking(page: Page, way: Way): Promise<void> {
  const heading = page.locator('.settings-section h2', { hasText: 'Keep track of what I watch' });
  await expect(page.locator('.settings-nav')).toBeVisible();
  if (await heading.count()) return;
  await settingsSection(page, way, 'tracking', 'Keep track of what I watch');
}

/** From Home to Settings → Keep track of what I watch, then onto Connect SIMKL. */
async function toConnect(page: Page, way: Way): Promise<void> {
  if (way === 'mouse') await page.locator('.top-nav button', { hasText: /^Settings/ }).first().click();
  else {
    await step(page, way, 'up');
    await stepTo(page, way, 'right', 'nav:settings');
    await step(page, way, 'ok');
  }
  await openTracking(page, way);
  const connect = page.getByRole('button', { name: 'Connect SIMKL' });
  await expect(connect).toBeVisible();
  if (way === 'mouse') return connect.click();
  const at = (await focusKey(page)) ?? '';
  if (at.startsWith('settings-nav:')) await step(page, way, 'right');
  else if (at.startsWith('nav:')) await step(page, way, 'down');
  // Settings may put the ring back below the button, where it was left.
  for (let i = 0; i < 25 && (await focusedText(page)) !== 'Connect SIMKL'; i++) await step(page, way, 'down');
  for (let i = 0; i < 25 && (await focusedText(page)) !== 'Connect SIMKL'; i++) await step(page, way, 'up');
  expect(await focusedText(page)).toBe('Connect SIMKL');
  await step(page, way, 'ok');
}

/** Settings → Home → the tile → the picker → `name`. */
async function switchTo(page: Page, way: Way, name: 'Ann' | 'Ben'): Promise<void> {
  if (way === 'mouse') {
    await page.locator('.top-nav button', { hasText: 'Home' }).first().click();
    await homeReady(page);
    await page.locator('.nav-profile').click();
    await page.locator('.profile-pick', { hasText: name }).click();
  } else {
    for (let i = 0; i < 6 && !(await page.locator('.home').count()); i++) await step(page, way, 'back');
    await homeReady(page);
    await step(page, way, 'up');
    await stepTo(page, way, 'right', /^nav-profile:/);
    await step(page, way, 'ok');
    await stepTo(page, way, name === 'Ann' ? 'left' : 'right', name === 'Ann' ? 'profile-pick:1' : 'profile-pick:2');
    await step(page, way, 'ok');
  }
  await homeReady(page);
}

for (const way of WAYS) {
  test(`${way}: signed in on one profile, the other stays out; the same account refused`, async ({ page }) => {
    await prepare(page, way, TWO);
    await page.goto('/');
    await expect(page.locator('.profile-picker h1')).toBeVisible();
    if (way === 'mouse') await page.locator('.profile-pick', { hasText: 'Ann' }).click();
    else {
      await expect.poll(() => focusKey(page)).toBe('profile-pick:1');
      await step(page, way, 'ok');
    }
    await homeReady(page);

    await toConnect(page, way);
    await expect(page.getByText('Connected as example-user')).toBeVisible({ timeout: 20_000 });

    await switchTo(page, way, 'Ben');
    await toConnect(page, way);
    await expect(page.getByText("This SIMKL account is already on Ann's profile")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Connected as example-user')).toHaveCount(0);

    // Ann's sign-in is still Ann's.
    await switchTo(page, way, 'Ann');
    if (way === 'mouse') await page.locator('.top-nav button', { hasText: /^Settings/ }).first().click();
    else {
      await step(page, way, 'up');
      await stepTo(page, way, 'right', 'nav:settings');
      await step(page, way, 'ok');
    }
    await openTracking(page, way);
    await expect(page.getByText('Connected as example-user')).toBeVisible();
  });
}
