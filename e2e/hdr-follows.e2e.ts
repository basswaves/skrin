/**
 * HDR goes only to a screen that shows it, also when that changes under a
 * playing film (src/player/displayHdr.ts): Skrin turned Windows' HDR on for a
 * film in full screen, and F or Back puts the screen back while the film plays
 * on in the window. Then a switch made in Windows, which the page hears of.
 */
import { expect, test, type Page } from './test';
import { open, pause } from './kb';

type MockWindow = Window & {
  __kinemaMock: {
    settings: Map<string, string>;
    screenLog: string[];
    screenHdr: (hdr: 'on' | 'off' | 'unknown', tell?: boolean) => void;
  };
  __fakeMpv: {
    paused: boolean;
    extra: Record<string, unknown>;
    commands: { name: string; args: unknown[] }[];
  };
};

/** The hints given to mpv, in order. */
const hints = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as MockWindow).__fakeMpv.commands
      .filter((c) => c.name === 'set' && c.args[0] === 'target-colorspace-hint')
      .map((c) => String(c.args[1]))
  );
const screenLog = (page: Page) =>
  page.evaluate(() => (window as unknown as MockWindow).__kinemaMock.screenLog);
const screenHdr = (page: Page, hdr: 'on' | 'off' | 'unknown') =>
  page.evaluate((h) => (window as unknown as MockWindow).__kinemaMock.screenHdr(h), hdr);

/** An HDR film on a screen with HDR off, which Skrin may switch on. */
async function playHdrFilm(page: Page): Promise<void> {
  await open(page, 'windows');
  await page.evaluate(() => {
    const m = window as unknown as MockWindow;
    m.__kinemaMock.settings.set('display_switch_hdr', 'on');
    m.__kinemaMock.settings.set('start_fullscreen', 'on');
    m.__kinemaMock.screenHdr('off', false);
    Object.assign(m.__fakeMpv.extra, {
      'video-params/gamma': 'pq',
      'video-params/w': 3840,
      'video-params/h': 2160,
      'container-fps': 60,
    });
  });
  await page.keyboard.press('Enter');
  await expect(page.locator('.player')).toBeAttached();
  await expect.poll(() => screenLog(page), { timeout: 10_000 }).toHaveLength(1);
  expect((await screenLog(page))[0]).toContain('hdr');
  await expect.poll(() => hints(page), { timeout: 10_000 }).toEqual(['no', 'yes']);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as MockWindow).__fakeMpv.paused), { timeout: 10_000 })
    .toBe(false);
}

for (const key of ['f', 'Escape']) {
  test(`${key} leaves full screen mid-film: HDR is off again, and no longer sent`, async ({ page }) => {
    await playHdrFilm(page);
    await page.keyboard.press(key);
    await expect.poll(async () => (await screenLog(page)).at(-1)).toBe('restore');
    await expect.poll(() => hints(page)).toEqual(['no', 'yes', 'no']);
    await expect(page.locator('.player')).toBeAttached();
  });
}

test('a switch made in Windows is followed; a screen that does not say, or a closed film, changes nothing', async ({
  page,
}) => {
  await playHdrFilm(page);
  await screenHdr(page, 'off');
  await expect.poll(() => hints(page)).toEqual(['no', 'yes', 'no']);
  await screenHdr(page, 'on');
  await expect.poll(() => hints(page)).toEqual(['no', 'yes', 'no', 'yes']);
  await screenHdr(page, 'unknown');
  await pause(page, 800, 'a hint would have been given by now');
  expect(await hints(page)).toEqual(['no', 'yes', 'no', 'yes']);

  await page.evaluate(() =>
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'MediaStop', bubbles: true }))
  );
  await expect(page.locator('.player')).toHaveCount(0);
  await screenHdr(page, 'off');
  await pause(page, 800, 'a hint would have been given by now');
  expect(await hints(page)).toEqual(['no', 'yes', 'no', 'yes']);
});
