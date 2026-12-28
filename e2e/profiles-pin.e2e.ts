/**
 * The household PIN (PROFILES.md §3, round 17 B1): made with the first
 * child's profile; then Settings asks for it; a wrong PIN says how many
 * tries are left, five wrong mean a wait said on screen, and leaving a
 * child's profile asks for it too — by remote (number keys), keyboard
 * (digits), game controller (the on-screen pad) and mouse (the pad).
 * The mock's wait is 10 s instead of 30 (`kinemaMockPinWait`), 20 for the
 * controller, which types the PIN in many more steps: the wait is real time,
 * and typing the right PIN into it must finish inside it, however loaded the
 * machine (round 18 E; it ended first at 8 frames a second). pin.rs's own
 * test holds the 30.
 */
import { expect, test, type Page } from './test';
import { focusKey } from './kb';
import { WAYS, dots, enterPin, homeReady, prepare, profilesNow, step, stepTo, toProfiles, type Way } from './profiles';

const HOUSE = {
  kinemaMockFirstName: 'Ann',
  kinemaMockProfiles: JSON.stringify([{ name: 'Ben', child: true }]),
  kinemaMockPin: '1234',
};

/** The wait after five wrong tries, in seconds, for how long typing takes. */
const waitFor = (way: Way) => (way === 'controller' ? 20 : 10);

/** Past the picker at start, on the profile `name`. */
async function pickAtStart(page: Page, way: Way, name: 'Ann' | 'Ben'): Promise<void> {
  await expect(page.locator('.profile-picker h1')).toBeVisible();
  if (way === 'mouse') await page.locator('.profile-pick', { hasText: name }).click();
  else {
    await stepTo(page, way, name === 'Ann' ? 'left' : 'right', name === 'Ann' ? 'profile-pick:1' : 'profile-pick:2');
    await step(page, way, 'ok');
  }
  await homeReady(page);
}

/** Back at Home from Settings: the ring where it was left, on Settings. */
async function atHome(page: Page, way: Way): Promise<void> {
  await expect(page.locator('.home')).toBeAttached();
  await expect(page.locator('.pin')).toHaveCount(0);
  if (way !== 'mouse') await expect.poll(() => focusKey(page)).toMatch(/^(nav:settings|hero-play)$/);
}

/** From Home (Play, or the top row) to the Settings button, pressed. */
async function pressSettings(page: Page, way: Way): Promise<void> {
  if (way === 'mouse') await page.locator('.top-nav button', { hasText: /^Settings/ }).first().click();
  else {
    await step(page, way, 'up');
    await stepTo(page, way, 'right', 'nav:settings');
    await step(page, way, 'ok');
  }
}

test('Android: the PIN names no file that nobody can reach', async ({ page }) => {
  await prepare(page, 'remote', { ...HOUSE, kinemaMockSystem: 'android' });
  await page.goto('/');
  await pickAtStart(page, 'remote', 'Ann');
  await pressSettings(page, 'remote');
  await expect(page.locator('.pin h2')).toHaveText('Settings');
  await expect(page.locator('.pin-dot')).toHaveCount(4);
  await expect(page.locator('.pin')).not.toContainText(/forgotten|household-pin/i);
});

for (const way of WAYS) {
  test(`${way}: Settings locked, wrong PIN, the wait, then open`, async ({ page }) => {
    await prepare(page, way, { ...HOUSE, kinemaMockPinWait: String(waitFor(way)) });
    await page.goto('/');
    await pickAtStart(page, way, 'Ann');

    await pressSettings(page, way);
    await expect(page.locator('.pin h2')).toHaveText('Settings');
    await expect(page.locator('.settings-nav')).toHaveCount(0);
    await expect(page.locator('.pin-forgot')).toContainText('household-pin');
    if (way !== 'mouse') await expect.poll(() => focusKey(page)).toBe('pin-1');

    // Back (or Cancel) leaves it shut, back at Home, the ring on Settings.
    if (way === 'mouse') await page.locator('.pin-key', { hasText: 'Cancel' }).click();
    else await step(page, way, 'back');
    await atHome(page, way);
    await pressSettings(page, way);
    await expect(page.locator('.pin h2')).toHaveText('Settings');

    for (let left = 4; left >= 1; left--) {
      await enterPin(page, way, '0000');
      await expect(page.locator('.pin-note')).toHaveText(`Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left.`);
      expect(await dots(page)).toBe(0);
    }
    await enterPin(page, way, '0000');
    await expect(page.locator('.pin-note')).toContainText('Five wrong tries. Try again in');
    // The right PIN does nothing while it waits.
    await enterPin(page, way, '1234');
    await expect(page.locator('.pin-note')).toContainText('Five wrong tries');
    await expect(page.locator('.settings-nav')).toHaveCount(0);
    await expect(page.locator('.pin-note')).not.toContainText('Five wrong tries', { timeout: (waitFor(way) + 6) * 1000 });

    await enterPin(page, way, '1234');
    await expect(page.locator('.settings-nav')).toBeVisible();
    await expect(page.locator('.pin')).toHaveCount(0);

    // Left and come back: locked again.
    if (way === 'mouse') await page.locator('.top-nav button', { hasText: 'Home' }).first().click();
    else await step(page, way, 'back');
    await atHome(page, way);
    await pressSettings(page, way);
    await expect(page.locator('.pin h2')).toHaveText('Settings');
  });

  test(`${way}: leaving a child's profile asks for the PIN`, async ({ page }) => {
    await prepare(page, way, HOUSE);
    await page.goto('/');
    await pickAtStart(page, way, 'Ben');
    if (way === 'mouse') await page.locator('.nav-profile').click();
    else {
      await step(page, way, 'up');
      await stepTo(page, way, 'right', 'nav-profile:2');
      await step(page, way, 'ok');
    }
    await expect(page.locator('.pin h2')).toHaveText("Leave Ben's profile");
    await expect(page.locator('.profile-picker')).toHaveCount(0);
    await enterPin(page, way, '1234');
    await expect(page.locator('.profile-picker h1')).toBeVisible();
    if (way === 'mouse') await page.locator('.profile-pick', { hasText: 'Ann' }).click();
    else {
      await stepTo(page, way, 'left', 'profile-pick:1');
      await step(page, way, 'ok');
    }
    await homeReady(page);
    expect((await profilesNow(page)).current).toBe(1);
  });

  test(`${way}: the first child's profile makes the PIN`, async ({ page }) => {
    await prepare(page, way, { kinemaMockFirstName: 'Ann' });
    await page.goto('/');
    await homeReady(page);
    await toProfiles(page, way);
    if (way === 'mouse') {
      await page.getByRole('button', { name: '+ Add a profile' }).click();
      await page.locator('.profile-field', { hasText: 'new profile' }).locator('input').fill('Ben');
      await page.getByRole('button', { name: 'A child' }).click();
      await page.getByRole('button', { name: 'Add', exact: true }).click();
    } else {
      await step(page, way, 'right');
      await stepTo(page, way, 'down', 'profiles-add');
      await step(page, way, 'ok');
      await expect.poll(() => focusKey(page)).toBe('profile-add-name');
      await page.keyboard.type('Ben');
      // Down past the colours to "Whose profile", Right to "A child", OK.
      await stepTo(page, way, 'down', /^choice:.*:grown$/);
      await step(page, way, 'right');
      await step(page, way, 'ok');
      await stepTo(page, way, 'down', 'profile-add-make');
      await step(page, way, 'ok');
    }
    await expect(page.locator('.pin h2')).toHaveText('The household PIN');
    await expect(page.locator('.pin-ask')).toHaveText('Choose a four-digit household PIN');
    await enterPin(page, way, '1357');
    await expect(page.locator('.pin-ask')).toHaveText('Type the same PIN again');
    await enterPin(page, way, '2468');
    await expect(page.locator('.pin-note')).toHaveText('The two did not match. Choose a PIN again.');
    await enterPin(page, way, '1357');
    await enterPin(page, way, '1357');
    await expect(page.locator('.pin')).toHaveCount(0);
    await expect.poll(async () => (await profilesNow(page)).list.map((p) => `${p.name}${p.is_child ? '*' : ''}`)).toEqual(['Ann', 'Ben*']);
    // Settings stays open where it was made…
    await expect(page.locator('.settings-section h2', { hasText: 'Profiles' })).toBeVisible();
    // …and is locked from now on.
    if (way === 'mouse') await page.locator('.top-nav button', { hasText: 'Home' }).first().click();
    else {
      // The ring is back in the section after the pad: Back leaves Settings.
      await step(page, way, 'back');
    }
    await atHome(page, way);
    await pressSettings(page, way);
    await expect(page.locator('.pin h2')).toHaveText('Settings');
    await enterPin(page, way, '1357');
    await expect(page.locator('.settings-nav')).toBeVisible();
  });
}
