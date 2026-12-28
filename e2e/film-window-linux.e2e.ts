/**
 * Linux: the film is in mpv's own window, which opens full screen. Leaving
 * full screen, it is maximised over Skrin's where the system says so
 * (display.rs `player_window`), and only once it has left: GNOME gives a window
 * asked before that the whole screen's size (engine.ts). Otherwise it shows in
 * the screen's corner with a second set of controls round it (GitHub #40).
 */
import { expect, test, type Page } from './test';
import { open } from './kb';

type Command = { name: string; args: unknown[] };

const windowCommands = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __fakeMpv: { commands: Command[] } }).__fakeMpv.commands
      .filter((c) => c.name === 'set' && ['fullscreen', 'window-maximized'].includes(String(c.args[0])))
      .map((c) => c.args.join(' '))
  );

test('leaving full screen maximises the film’s window, once it has left', async ({ page }) => {
  await open(page, 'linux');
  await page.keyboard.press('Enter');
  await expect(page.locator('.player')).toBeAttached();
  await page.keyboard.press('f');
  await expect.poll(() => windowCommands(page)).toEqual(['fullscreen no', 'window-maximized yes']);
  // Back to full screen: nothing about the window's size.
  await page.keyboard.press('f');
  await expect
    .poll(() => windowCommands(page))
    .toEqual(['fullscreen no', 'window-maximized yes', 'fullscreen yes']);
});
