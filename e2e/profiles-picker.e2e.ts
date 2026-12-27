/**
 * Profiles: adding a second one, "Who's watching?" at start, and switching
 * from Home's tile (PROFILES.md §3, round 17 B1) — by remote, keyboard,
 * game controller and mouse alike. One profile is today's Skrin: no picker,
 * no tile (the navigation map proves the rest).
 */
import { expect, test } from './test';
import { drawn, focusKey } from './kb';
import { WAYS, homeReady, prepare, profilesNow, step, stepTo, toProfiles } from './profiles';

const TWO = { kinemaMockFirstName: 'Ann', kinemaMockProfiles: JSON.stringify([{ name: 'Ben', colour: 2 }]) };

for (const way of WAYS) {
  test(`${way}: add a second profile, then switch from Home`, async ({ page }) => {
    await prepare(page, way);
    await page.goto('/');
    await homeReady(page);
    // Today's Skrin: no tile on Home.
    await expect(page.locator('.nav-profile')).toHaveCount(0);

    await toProfiles(page, way);
    if (way === 'mouse') {
      await page.getByRole('button', { name: '+ Add a profile' }).click();
      await page.locator('.profile-field', { hasText: 'in use now' }).locator('input').fill('Ann');
      await page.locator('.profile-field', { hasText: 'new profile' }).locator('input').fill('Ben');
      await page.getByRole('button', { name: 'Add', exact: true }).click();
    } else {
      await step(page, way, 'right');
      await stepTo(page, way, 'down', 'profiles-add');
      await step(page, way, 'ok');
      // The second asks the first for a name, in the box the ring lands on.
      await expect.poll(() => focusKey(page)).toBe('profile-add-mine');
      await page.keyboard.type('Ann');
      await step(page, way, 'down');
      await expect.poll(() => focusKey(page)).toBe('profile-add-name');
      await page.keyboard.type('Ben');
      await stepTo(page, way, 'down', 'profile-add-make');
      await step(page, way, 'ok');
    }
    await expect.poll(async () => (await profilesNow(page)).list.map((p) => p.name)).toEqual(['Ann', 'Ben']);
    await expect(page.locator('.profile-row-name')).toHaveText(['Ann', 'Ben']);
    expect((await profilesNow(page)).current).toBe(1);

    // Home, and its tile.
    if (way === 'mouse') await page.locator('.top-nav button', { hasText: 'Home' }).first().click();
    else await step(page, way, 'back');
    await homeReady(page);
    await expect(page.locator('.nav-profile')).toHaveCount(1);
    if (way === 'mouse') {
      await page.locator('.nav-profile').click();
    } else {
      // ↑ from Home to the top row, along to the tile.
      await step(page, way, 'up');
      await stepTo(page, way, 'right', 'nav-profile:1');
      await step(page, way, 'ok');
      await expect.poll(() => focusKey(page)).toBe('profile-pick:1');
      // Back: Home as it was, the ring on the tile.
      await step(page, way, 'back');
      await expect(page.locator('.profile-picker')).toHaveCount(0);
      await expect.poll(() => focusKey(page)).toBe('nav-profile:1');
      await step(page, way, 'ok');
    }
    await expect(page.locator('.profile-picker h1')).toHaveText("Who's watching?");
    if (way === 'mouse') await page.locator('.profile-pick', { hasText: 'Ben' }).click();
    else {
      await step(page, way, 'right');
      await expect.poll(() => focusKey(page)).toBe('profile-pick:2');
      await step(page, way, 'ok');
    }
    await homeReady(page);
    expect((await profilesNow(page)).current).toBe(2);
    await expect(page.locator('.nav-profile')).toHaveAttribute('aria-label', 'Ben: switch profile');
  });

  test(`${way}: the picker at start, the last one used focused`, async ({ page }) => {
    await prepare(page, way, { ...TWO, kinemaMockLastProfile: '2' });
    await page.goto('/');
    await expect(page.locator('.profile-picker h1')).toHaveText("Who's watching?");
    await expect(page.locator('.home')).toHaveCount(0);
    await expect.poll(() => focusKey(page)).toBe('profile-pick:2');
    if (way === 'mouse') await page.locator('.profile-pick', { hasText: 'Ann' }).click();
    else if (way === 'keyboard') {
      // A first letter jumps to that name.
      await page.keyboard.press('a');
      await expect.poll(() => focusKey(page)).toBe('profile-pick:1');
      await step(page, way, 'ok');
    } else {
      await step(page, way, 'left');
      await expect.poll(() => focusKey(page)).toBe('profile-pick:1');
      await step(page, way, 'ok');
    }
    await homeReady(page);
    expect((await profilesNow(page)).current).toBe(1);
  });
}

test('a video opened from outside skips the picker', async ({ page }) => {
  await prepare(page, 'keyboard', { ...TWO, kinemaMockOpen: 'D:/Videos/Holiday 2019.mkv' });
  await page.goto('/');
  await expect(page.locator('.player')).toBeAttached();
  await expect(page.locator('.profile-picker')).toHaveCount(0);
});

test('a video opened from outside waits for "Who’s watching?" when nobody knows who was here last', async ({ page }) => {
  await prepare(page, 'keyboard', {
    ...TWO,
    kinemaMockOpen: 'D:/Videos/Holiday 2019.mkv',
    kinemaMockProfileUnread: '1',
  });
  await page.goto('/');
  await expect(page.locator('.profile-picker h1')).toHaveText("Who's watching?");
  await expect(page.locator('.player')).toHaveCount(0);
  // The engine names the ring's place a moment before the picker is drawn and
  // listens for letters.
  await expect.poll(() => focusKey(page)).toBe('profile-pick:1');
  await drawn(page);
  await page.keyboard.press('b');
  await expect.poll(() => focusKey(page)).toBe('profile-pick:2');
  await step(page, 'keyboard', 'ok');
  // Then the video, as that person.
  await expect(page.locator('.player')).toBeAttached();
  expect((await profilesNow(page)).current).toBe(2);
});

test('Back on the picker at start is Home’s Back: the leave dialog in TV mode', async ({ page }) => {
  await prepare(page, 'remote', TWO);
  await page.goto('/');
  await expect(page.locator('.profile-picker h1')).toBeVisible();
  await expect.poll(() => focusKey(page)).toBe('profile-pick:1');
  await page.evaluate(async () => {
    const path = '/src/ui/tv.ts';
    const tv = await import(/* @vite-ignore */ path);
    await tv.setTvMode(true);
  });
  await step(page, 'remote', 'back');
  await expect.poll(() => focusKey(page)).toBe('leave-close');
  await step(page, 'remote', 'back');
  await expect.poll(() => focusKey(page)).toBe('profile-pick:1');
});
