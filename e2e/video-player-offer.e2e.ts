/**
 * Settings → Playback → Opening videos (round 18 D; default_player.rs).
 * Windows: a switch "Offered to Windows as a video player" — on for a copy the
 * installer made, off for the ZIP — that never opens Windows' settings, and a
 * separate "Make Skrin the default…" button that does. Linux: the same button
 * runs xdg-mime and says what it did. Mouse, keyboard, remote and controller.
 */
import { expect, test, type Page } from '@playwright/test';
import { focused, open, pause, press } from './kb';
import { padTap, stubPads } from './pad';

type MockWindow = Window & {
  __kinemaMock: { playerOffer: () => { offered: boolean; defaultAppsOpened: number; defaultsMade: number } };
};
const state = (page: Page) => page.evaluate(() => (window as unknown as MockWindow).__kinemaMock.playerOffer());

async function flags(page: Page, set: Record<string, string>): Promise<void> {
  await page.addInitScript((f) => {
    for (const [k, v] of Object.entries(f)) localStorage.setItem(k, v);
  }, set);
}

async function toSection(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.settings-nav button', { hasText: 'Playback' }).first().click();
  await expect(page.getByRole('heading', { name: 'Opening videos' })).toBeVisible();
}

const row = (page: Page) => page.locator('.choice-row', { hasText: 'Offered to Windows as a video player' });
const makeDefault = (page: Page) => page.getByRole('button', { name: 'Make Skrin the default…' });

/** From the section's list down to the switch, then along it to `choice`. */
async function reachSwitch(page: Page, choice: 'On' | 'Off', how: 'keys' | 'pad' = 'keys'): Promise<void> {
  const tap = (k: 'right' | 'down' | 'left') =>
    how === 'pad' ? padTap(page, k) : press(page, { right: 'ArrowRight', down: 'ArrowDown', left: 'ArrowLeft' }[k]);
  await tap('right');
  for (let i = 0; i < 40 && (await row(page).locator('.focused').count()) === 0; i++) {
    await tap('down');
    await pause(page, 80, 'input pacing');
  }
  await expect(row(page).locator('.focused')).toHaveCount(1);
  for (let i = 0; i < 3 && !(await focused(page))?.includes(choice); i++) {
    await tap(choice === 'On' ? 'right' : 'left');
    await pause(page, 80, 'input pacing');
  }
  expect(await focused(page)).toContain(choice);
}

/** From the section's list down to a button with this label. */
async function reach(page: Page, label: string): Promise<void> {
  await press(page, 'ArrowRight');
  for (let i = 0; i < 40 && !(await focused(page))?.includes(label); i++) {
    await press(page, 'ArrowDown');
    await pause(page, 80, 'input pacing');
  }
  expect(await focused(page)).toContain(label);
}

test('an installed copy: on by itself; Off removes the offer and never opens Windows; the button does', async ({ page }) => {
  await open(page, 'windows');
  await toSection(page);
  await expect(row(page).locator('.choice.chosen')).toHaveText(/On/);
  await expect(makeDefault(page)).toBeVisible();
  expect(await state(page)).toMatchObject({ offered: true, defaultAppsOpened: 0 });

  // By keys: Off, with the ring on the row. Windows' settings stay closed.
  await reachSwitch(page, 'Off');
  await press(page, 'Enter');
  await expect(row(page).locator('.choice.chosen')).toHaveText(/Off/);
  await expect(makeDefault(page)).toHaveCount(0);
  expect(await state(page)).toMatchObject({ offered: false, defaultAppsOpened: 0 });

  // On again, by mouse; still nothing opened.
  await row(page).locator('button.choice', { hasText: 'On' }).click();
  await expect(row(page).locator('.choice.chosen')).toHaveText(/On/);
  expect(await state(page)).toMatchObject({ offered: true, defaultAppsOpened: 0 });

  // The button opens Default apps, once, and changes nothing else.
  await reach(page, 'Make Skrin the default');
  await press(page, 'Enter');
  await expect.poll(() => state(page)).toMatchObject({ offered: true, defaultAppsOpened: 1 });
  await makeDefault(page).click();
  await expect.poll(() => state(page)).toMatchObject({ defaultAppsOpened: 2 });
});

test('the ZIP: off until switched on, by the controller', async ({ page }) => {
  await stubPads(page);
  await flags(page, { kinemaMockZip: '1' });
  await open(page, 'windows');
  await toSection(page);
  await expect(row(page).locator('.choice.chosen')).toHaveText(/Off/);
  await expect(makeDefault(page)).toHaveCount(0);
  await expect(row(page)).toContainText('runs from a folder');
  expect(await state(page)).toMatchObject({ offered: false });

  await reachSwitch(page, 'On', 'pad');
  await padTap(page, 'a');
  await expect(row(page).locator('.choice.chosen')).toHaveText(/On/);
  await expect(makeDefault(page)).toBeVisible();
  expect(await state(page)).toMatchObject({ offered: true, defaultAppsOpened: 0 });
});

test('Linux package: only the default button, which says what it did', async ({ page }) => {
  await flags(page, { kinemaMockPackaged: '1' });
  await open(page, 'linux');
  await toSection(page);
  await expect(page.getByRole('button', { name: 'Add Skrin to the app menu' })).toHaveCount(0);
  await reach(page, 'Make Skrin the default');
  await press(page, 'Enter');
  await expect(page.getByText('Skrin is now the default for 14 kinds of video.')).toBeVisible();
  expect((await state(page)).defaultsMade).toBe(1);
});

test('Linux folder: says to add it first, then sets the default; no xdg-mime says so', async ({ page }) => {
  await open(page, 'linux');
  await toSection(page);
  // Not in the app menu yet: the button is there and says what is missing.
  await makeDefault(page).click();
  await expect(page.getByText('Add it to the app menu first')).toBeVisible();
  await page.getByRole('button', { name: 'Add Skrin to the app menu' }).click();
  await makeDefault(page).click();
  await expect(page.getByText('kinds of video.')).toBeVisible();
  await expect(page.getByText('Add it to the app menu first')).toHaveCount(0);

  await flags(page, { kinemaMockNoXdg: '1' });
  await open(page, 'linux');
  await toSection(page);
  await page.getByRole('button', { name: 'Add Skrin to the app menu' }).click();
  await makeDefault(page).click();
  await expect(page.getByText('This system has no xdg-mime.')).toBeVisible();
  await expect(page.getByText('file manager is where you choose')).toBeVisible();
});
