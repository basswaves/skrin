/**
 * "Start videos in full screen" (GitHub #42; src/player/startFullscreen.ts):
 * Settings → Playback, off by default, on Windows at a desk only. On, a film
 * starts full screen and the screen is matched at the start; leaving the
 * player puts the window back. The refresh-rate setting says that matching
 * waits for full screen while the film is in a window.
 */
import { expect, test, type Page } from '@playwright/test';
import { open, pause } from './kb';

type MockWindow = Window & {
  __kinemaMock: { settings: Map<string, string>; screenLog: string[] };
  __fakeMpv: { paused: boolean; position: number; extra: Record<string, unknown> };
};

const fullscreen = (page: Page) =>
  page.evaluate(async (module) => {
    const engine = await import(/* @vite-ignore */ module);
    return (engine.isPictureFullscreen as () => Promise<boolean>)();
  }, '/src/player/engine.ts');

const screenLog = (page: Page) => page.evaluate(() => (window as unknown as MockWindow).__kinemaMock.screenLog);
const setting = (page: Page, key: string) =>
  page.evaluate((k) => (window as unknown as MockWindow).__kinemaMock.settings.get(k) ?? null, key);

/** A 4K film at 23.976 frames a second, display switching for the refresh rate on, and the setting as given. */
async function playFilm(page: Page, startFullscreen: boolean): Promise<void> {
  await page.clock.setFixedTime(new Date('2026-10-02T12:00:00'));
  await open(page, 'windows');
  await page.evaluate((on) => {
    const m = window as unknown as MockWindow;
    m.__kinemaMock.settings.set('display_switch_refresh', 'on');
    if (on) m.__kinemaMock.settings.set('start_fullscreen', 'on');
    Object.assign(m.__fakeMpv.extra, {
      'video-params/gamma': 'bt.1886',
      'video-params/w': 3840,
      'video-params/h': 2160,
      'container-fps': 23.976,
    });
  }, startFullscreen);
  await page.keyboard.press('Enter');
  await expect(page.locator('.player')).toBeAttached();
  await page.clock.setSystemTime(new Date('2026-10-02T12:00:00'));
}

test('the setting: in Playback on Windows, off by default, chosen by remote and kept; not on Linux', async ({
  page,
}) => {
  await open(page, 'windows');
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.settings-nav button', { hasText: 'Playback' }).first().click();
  const row = page.locator('.choice-row', { hasText: 'Start videos in full screen' });
  await expect(row.locator('.choice.chosen')).toHaveText(/Off/);
  // By keys from the section's list: Right into the rows, Down to this one, Right to On.
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 12; i++) {
    const inRow = await row.evaluate((r) => !!r.querySelector('.focused'));
    if (inRow) break;
    await page.keyboard.press('ArrowDown');
    await pause(page, 120, 'input pacing');
  }
  await expect(row.locator('.focused')).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  await pause(page, 120, 'input pacing');
  await page.keyboard.press('Enter');
  await expect(row.locator('.choice.chosen')).toHaveText(/On/);
  await expect.poll(() => setting(page, 'start_fullscreen')).toBe('on');

  // The refresh-rate setting says matching waits for full screen in a window.
  await page.locator('.settings-nav button', { hasText: 'Picture' }).first().click();
  await expect(page.locator('.choice-row', { hasText: 'Match the refresh rate' })).toContainText(
    'matching waits until it goes full screen'
  );

  // Linux: mpv's own window opens full screen anyway, so there is no such setting.
  await open(page, 'linux');
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.settings-nav button', { hasText: 'Playback' }).first().click();
  await expect(page.locator('.choice-row', { hasText: 'Mini-player' })).toHaveCount(0);
  await expect(page.locator('.choice-row', { hasText: 'Still watching?' })).toBeVisible();
  await expect(page.locator('.choice-row', { hasText: 'Start videos in full screen' })).toHaveCount(0);
});

test('on: the film starts full screen, the screen is matched at the start, and Stop gives the window back', async ({
  page,
}) => {
  await playFilm(page, true);
  await expect.poll(() => fullscreen(page)).toBe(true);
  await expect.poll(() => screenLog(page), { timeout: 10_000 }).toEqual(['switch 3840x2160@23']);
  // Plays on after the switch.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as MockWindow).__fakeMpv.paused), { timeout: 10_000 })
    .toBe(false);

  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'MediaStop', bubbles: true })));
  await expect(page.locator('.player')).toHaveCount(0);
  await expect.poll(() => fullscreen(page)).toBe(false);
  await expect.poll(() => screenLog(page)).toEqual(['switch 3840x2160@23', 'restore']);
});

// The details panel's words for a film in a window are outputCheck.test.ts's:
// the mock reports no screen modes, so its Motion row has nothing to weigh.
test('off: the film starts in the window and nothing is switched', async ({
  page,
}) => {
  await playFilm(page, false);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as MockWindow).__fakeMpv.position))
    .toBeGreaterThan(0.5);
  expect(await fullscreen(page)).toBe(false);
  await pause(page, 1500, 'a switch at the start would be logged by now');
  expect(await screenLog(page)).toEqual([]);
});
