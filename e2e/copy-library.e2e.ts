/**
 * Copy a library to another device (copying.rs, round 17 C), both screens
 * against the mock, by remote, keyboard, game controller and mouse:
 *
 * - the sender finds a receiver by itself, a wrong code says how many tries
 *   are left, the right one sends and says to finish on the other device;
 *   three wrong codes and the receiver stops listening (keyboard, mouse), a
 *   typed address that is not one is said so;
 * - the receiver shows its code, a wrong code typed elsewhere is said, three
 *   stop it and a new code is offered; a copy that comes asks about each
 *   profile matching none here (add as new / into one here / skip, Back to
 *   change an answer), lists files and folders not found here, and takes it
 *   in with the answers given; closing stops listening.
 *
 * The mock's receiver takes `window.__copyEvent` ('wrong', 'arrive') at its
 * next status poll (mockBackend.ts).
 */
import { expect, test, type Page } from '@playwright/test';
import { focusKey } from './kb';
import { WAYS, enterPin, homeReady, prepare, step, stepTo, type Way } from './profiles';

/** From Home to Settings → Advanced, then the button `key` (`copy-send`, `copy-receive`), pressed. */
async function open(page: Page, way: Way, key: 'copy-send' | 'copy-receive'): Promise<void> {
  await page.goto('/');
  await homeReady(page);
  if (way === 'mouse') await page.locator('.top-nav button', { hasText: /^Settings/ }).first().click();
  else {
    await step(page, way, 'up');
    await stepTo(page, way, 'right', 'nav:settings');
    await step(page, way, 'ok');
  }
  // Advanced has no heading of its own: its sections have.
  if (way === 'mouse') await page.locator('.settings-nav button', { hasText: /^Advanced$/ }).click();
  else {
    await expect.poll(() => focusKey(page)).toMatch(/^settings-nav:|^settings-content|^choice:|^nav/);
    if (!((await focusKey(page)) ?? '').startsWith('settings-nav:')) await step(page, way, 'left');
    await stepTo(page, way, 'down', 'settings-nav:advanced');
    await step(page, way, 'ok');
  }
  await expect(page.locator('.settings-section h2', { hasText: 'Copy to another device' })).toBeVisible();
  if (way === 'mouse') {
    await page
      .getByRole('button', { name: key === 'copy-send' ? 'Copy this library to another device…' : 'Receive a library…' })
      .click();
    return;
  }
  await step(page, way, 'right');
  await stepTo(page, way, 'down', /^copy-(send|receive)$/, 80);
  if (key === 'copy-receive') await stepTo(page, way, 'right', 'copy-receive');
  await step(page, way, 'ok');
}

/** Press a dialog button: the mouse by its words, the rest by moving the ring to `key`. */
async function press(page: Page, way: Way, key: string, words: string | RegExp, move: 'down' | 'up' = 'down'): Promise<void> {
  if (way === 'mouse') await page.locator('.copy-dialog button', { hasText: words }).first().click();
  else {
    await stepTo(page, way, move, key);
    await step(page, way, 'ok');
  }
}

const ring = (page: Page, way: Way, key: string) =>
  way === 'mouse' ? Promise.resolve() : expect.poll(() => focusKey(page)).toBe(key);

const dialog = (page: Page) => page.locator('.copy-dialog');

test('retrying a failed import keeps the transfer and profile choices', async ({ page }) => {
  await prepare(page, 'mouse');
  await open(page, 'mouse', 'copy-receive');
  await expect(dialog(page).locator('.copy-code')).toHaveText('482 913');
  const attempts = await page.evaluateHandle(() => {
    type Invoke = (cmd: string, args?: { choices?: unknown }) => Promise<unknown>;
    const client = window as unknown as { __copyEvent: string; __TAURI_INTERNALS__: { invoke: Invoke } };
    const invoke = client.__TAURI_INTERNALS__.invoke;
    const log: unknown[] = [];
    client.__TAURI_INTERNALS__.invoke = (cmd, args) => {
      if (cmd === 'copy_receive_apply') {
        log.push(args?.choices);
        if (log.length === 1) return Promise.reject('Import interrupted');
      }
      return invoke(cmd, args);
    };
    client.__copyEvent = 'arrive';
    return log;
  });
  await press(page, 'mouse', 'copy-q-new', 'Add as a new profile');
  await press(page, 'mouse', 'copy-q-into:2', 'Into Tom');
  await press(page, 'mouse', 'copy-take', 'Take it in');
  await expect(dialog(page).locator('.copy-warn')).toContainText('Import interrupted');
  await press(page, 'mouse', 'copy-take', 'Take it in');
  await expect(dialog(page).locator('h2')).toHaveText('Taken in');
  const choices = [{ index: 0, as: 'new' }, { index: 1, as: 'into', id: 2 }];
  expect(await attempts.jsonValue()).toEqual([choices, choices]);
});

for (const way of WAYS) {
  test(`${way}: send — found by itself, a wrong code, then the right one`, async ({ page }) => {
    await prepare(page, way);
    await open(page, way, 'copy-send');
    await expect(dialog(page).locator('h2')).toHaveText('Copy this library to another device');
    await expect(dialog(page).locator('.copy-found')).toContainText('Living room');
    await ring(page, way, 'copy-to:0');
    await press(page, way, 'copy-to:0', 'Living room');

    await expect(page.locator('.pin h2')).toHaveText('Copy to Living room');
    await expect(page.locator('.pin-ask')).toHaveText('Type the code shown on Living room');
    await enterPin(page, way, '000000');
    await expect(page.locator('.pin-note')).toHaveText('That is not the code on Living room. 2 tries left.');
    await expect(page.locator('.pin-digit.filled')).toHaveCount(0);
    await enterPin(page, way, '482913');
    await expect(page.locator('.pin')).toHaveCount(0);
    await expect(dialog(page).locator('h2')).toHaveText('Sent to Living room');
    await expect(dialog(page)).toContainText('3 watched or begun films and episodes, 2 profiles. Finish on Living room');
    await ring(page, way, 'copy-done');
    await press(page, way, 'copy-done', 'Done');
    await expect(dialog(page)).toHaveCount(0);
    // The ring is given back to the button that opened it.
    await ring(page, way, 'copy-send');
  });

  test(`${way}: receive — the code, wrong codes, a new code, the questions, taken in`, async ({ page }) => {
    await prepare(page, way);
    await open(page, way, 'copy-receive');
    await expect(dialog(page).locator('h2')).toHaveText('Receive a library');
    await expect(dialog(page).locator('.copy-code')).toHaveText('482 913');
    await expect(dialog(page)).toContainText('This device: Desk PC · 192.168.1.30:50200');
    await ring(page, way, 'copy-stop');

    const event = (e: 'wrong' | 'arrive') =>
      page.evaluate((e) => ((window as unknown as { __copyEvent?: string }).__copyEvent = e), e);
    await event('wrong');
    await expect(dialog(page).locator('.copy-warn')).toHaveText('A wrong code was typed on Laptop. 2 tries left.');
    for (let i = 0; i < 2; i++) {
      await event('wrong');
      await expect.poll(() => page.locator('.copy-dialog').textContent(), { timeout: 5000 }).toMatch(/1 try left|Stopped/);
    }
    await expect(dialog(page).locator('h2')).toHaveText('Stopped listening');
    await expect(dialog(page)).toContainText('Three wrong codes were typed on Laptop');
    await ring(page, way, 'copy-new-code');
    await press(page, way, 'copy-new-code', 'Listen again', 'up');
    await expect(dialog(page).locator('.copy-code')).toHaveText('482 913');
    await expect(dialog(page).locator('.copy-warn')).toHaveCount(0);

    await event('arrive');
    await expect(dialog(page).locator('h2')).toHaveText('Anna from Laptop');
    await expect(dialog(page)).toContainText('No profile here is Anna. Where should their 2 watched or begun films and episodes go?');
    await ring(page, way, 'copy-q-new');
    await press(page, way, 'copy-q-new', 'Add as a new profile');

    await expect(dialog(page).locator('h2')).toHaveText('Kid from Laptop');
    await expect(dialog(page)).toContainText('(a child’s profile)');
    await press(page, way, 'copy-q-into:2', 'Into Tom');
    await expect(dialog(page).locator('h2')).toHaveText('Take in the library from Laptop?');
    const profiles = dialog(page).locator('.copy-profiles li');
    await expect(profiles).toHaveText([
      'Anna: 2 watched or begun films and episodes, as a new profile',
      'Kid: 1 watched or begun film or episode, into Tom',
      'Me: 0 watched or begun films and episodes, into Me',
    ]);
    await expect(dialog(page)).toContainText('odd.mkv');
    await expect(dialog(page)).toContainText('Z:\\Old films');

    // Back changes the last answer: Kid skipped instead.
    if (way === 'mouse') await page.keyboard.press('Escape');
    else await step(page, way, 'back');
    await expect(dialog(page).locator('h2')).toHaveText('Kid from Laptop');
    await press(page, way, 'copy-q-skip', 'Skip');
    await expect(profiles.nth(1)).toHaveText('Kid: 1 watched or begun film or episode, left out');

    await ring(page, way, 'copy-take');
    await press(page, way, 'copy-take', 'Take it in', 'up');
    await expect(dialog(page).locator('h2')).toHaveText('Taken in');
    await expect(dialog(page)).toContainText('Taken in: 3 watched or begun films and episodes');
    expect(await page.evaluate(() => (window as unknown as { __copyApplied?: unknown }).__copyApplied)).toEqual([
      { index: 0, as: 'new' },
      { index: 1, as: 'skip' },
    ]);
    await press(page, way, 'copy-done', 'Done');
    await expect(dialog(page)).toHaveCount(0);
    await ring(page, way, 'copy-receive');
    expect(await page.evaluate(() => (window as unknown as { __copyStopped?: number }).__copyStopped)).toBeGreaterThan(0);
  });
}

for (const way of ['keyboard', 'mouse'] as const) {
  test(`${way}: send — three wrong codes stop the receiver; a typed address`, async ({ page }) => {
    await prepare(page, way);
    await open(page, way, 'copy-send');
    await expect(dialog(page).locator('.copy-found')).toContainText('Living room');
    await press(page, way, 'copy-to:0', 'Living room');
    await enterPin(page, way, '111111');
    await expect(page.locator('.pin-note')).toHaveText('That is not the code on Living room. 2 tries left.');
    await enterPin(page, way, '222222');
    await expect(page.locator('.pin-note')).toHaveText('That is not the code on Living room. 1 try left.');
    await enterPin(page, way, '333333');
    await expect(dialog(page).locator('h2')).toHaveText('Living room stopped listening');
    await press(page, way, 'copy-done', 'Done');
    await expect(dialog(page)).toHaveCount(0);

    // Not found by itself: the address typed instead; one that is not an address is said so.
    await (way === 'mouse'
      ? page.getByRole('button', { name: 'Copy this library to another device…' }).click()
      : step(page, way, 'ok'));
    await expect(dialog(page).locator('.copy-found')).toContainText('Living room');
    await press(page, way, 'copy-address', 'Type its address');
    await expect(dialog(page).locator('h2')).toHaveText('Type its address');
    await ring(page, way, 'copy-address-field');
    if (way === 'mouse') await dialog(page).locator('input').fill('nas');
    else await page.keyboard.type('nas');
    if (way === 'mouse') await press(page, way, 'copy-address-next', 'Next');
    else await page.keyboard.press('Enter');
    await expect(page.locator('.pin h2')).toHaveText('Copy to the other device');
    await enterPin(page, way, '482913');
    await expect(page.locator('.pin-note')).toHaveText('That is not an address like 192.168.1.20:50000.');
    if (way === 'mouse') await page.locator('.pin-key', { hasText: 'Cancel' }).click();
    else await page.keyboard.press('Escape');
    await expect(page.locator('.pin')).toHaveCount(0);
    await expect(dialog(page).locator('h2')).toHaveText('Type its address');
  });
}
