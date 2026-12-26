/**
 * Vertical subtitle position (subtitlePosition.ts, subtitleLift.ts): Alt + Up
 * and Down step it 2%, Alt + Home resets it to mpv's own place, the Subtitles
 * tab shows and changes it, and it is kept for every film, not just this one.
 * It is added to the bar's lift while the controls show, and put back when the
 * player closes.
 */
import { expect, test, type Page } from './test';
import { pause, press } from './kb';

interface FakeMpv {
  position: number;
  subPos: number;
}

const fake = (page: Page) =>
  page.evaluate(() => {
    const f = (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv;
    return { position: f.position, subPos: f.subPos };
  });

const subPos = async (page: Page) => (await fake(page)).subPos;

const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector('.focused');
    return el?.getAttribute('aria-label') ?? el?.textContent?.trim() ?? '';
  });

function call<T>(page: Page, module: string, name: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(
    async ([m, n, a]) => {
      const mod = await import(/* @vite-ignore */ m as string);
      return mod[n as string](...(a as unknown[])) as T;
    },
    [module, name, args] as const
  );
}

/** Read a setting through the app's own API, as the page keeps it. */
const stored = (page: Page, key: string) =>
  call<string | null>(page, '/src/metadata/api.ts', 'getSetting', key);

async function play(page: Page, before?: () => Promise<void>): Promise<void> {
  await page.clock.setFixedTime(new Date('2026-10-01T12:00:00'));
  await page.addInitScript(() => localStorage.removeItem('kinemaMockSystem'));
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await before?.();
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  await page.clock.setSystemTime(new Date('2026-10-01T12:00:00'));
  await expect.poll(async () => (await fake(page)).position).toBeGreaterThan(0.5);
}

const keyLine = (page: Page) => page.locator('.player-keyline');

test('keys: Alt + Up/Down step 2%, Alt + Home resets, kept in the setting', async ({ page }) => {
  await play(page);
  // While the film plays and the controls are away, the offset alone moves them.
  await expect(page.locator('.player.osd-hidden')).toBeAttached({ timeout: 15_000 });
  await expect.poll(() => subPos(page)).toBe(100);

  await press(page, 'Alt+ArrowUp');
  // A position key does not bring the controls back.
  await expect(page.locator('.player.osd-hidden')).toBeAttached();
  await expect(keyLine(page)).toHaveText('Subtitles 2% up · Alt Up');
  await expect.poll(() => subPos(page)).toBe(98);
  await expect.poll(() => stored(page, 'subtitle_position')).toBe('2');

  await press(page, 'Alt+ArrowUp', 2);
  await expect(keyLine(page)).toHaveText('Subtitles 6% up · Alt Up');
  await expect.poll(() => subPos(page)).toBe(94);
  await expect.poll(() => stored(page, 'subtitle_position')).toBe('6');

  await press(page, 'Alt+ArrowDown');
  await expect(keyLine(page)).toHaveText('Subtitles 4% up · Alt Down');
  await expect.poll(() => subPos(page)).toBe(96);
  await expect.poll(() => stored(page, 'subtitle_position')).toBe('4');

  await press(page, 'Alt+Home');
  await expect(keyLine(page)).toHaveText('Subtitles at their default position · Alt Home');
  await expect.poll(() => subPos(page)).toBe(100);
  await expect.poll(() => stored(page, 'subtitle_position')).toBe('0');

  // Down moves the other way and is kept with its sign.
  await press(page, 'Alt+ArrowDown', 3);
  await expect(keyLine(page)).toHaveText('Subtitles 6% down · Alt Down');
  await expect.poll(() => subPos(page)).toBe(106);
  await expect.poll(() => stored(page, 'subtitle_position')).toBe('-6');
});

test('panel: a saved offset is shown and changed there, and leaving puts mpv back', async ({ page }) => {
  await play(page, async () => {
    await call(page, '/src/metadata/api.ts', 'setSetting', 'subtitle_position', '6');
  });

  await page.mouse.move(400, 300);
  await page.getByRole('button', { name: 'Audio & subtitles' }).click();
  const panel = page.locator('.track-panel');
  await panel.locator('.track-tab', { hasText: 'Subtitles' }).click();

  const label = panel.locator('.track-delay-label', { hasText: 'Position:' });
  await expect(label).toHaveText('Position: 6% up');
  await expect(panel.getByRole('button', { name: 'Subtitles 2% down' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Subtitles 2% up' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Subtitles at their default position' })).toBeVisible();

  // The row's buttons change it at once, and save each step.
  await panel.getByRole('button', { name: 'Subtitles 2% down' }).click();
  await expect(label).toHaveText('Position: 4% up');
  await expect.poll(() => stored(page, 'subtitle_position')).toBe('4');

  await panel.getByRole('button', { name: 'Subtitles 2% up' }).click();
  await expect(label).toHaveText('Position: 6% up');
  await expect.poll(() => stored(page, 'subtitle_position')).toBe('6');

  await panel.getByRole('button', { name: 'Subtitles at their default position' }).click();
  await expect(label).toHaveText('Position: Default');
  await expect.poll(() => stored(page, 'subtitle_position')).toBe('0');

  await panel.getByRole('button', { name: 'Subtitles 2% up' }).click();
  await expect(label).toHaveText('Position: 2% up');

  await panel.locator('.track-close').click();
  await expect(panel).toHaveCount(0);
  // Controls away: only the saved 2% is applied, then leaving restores mpv's 100.
  await expect(page.locator('.player.osd-hidden')).toBeAttached({ timeout: 15_000 });
  await expect.poll(() => subPos(page)).toBe(98);
  await press(page, 'Backspace');
  await expect(page.locator('.player')).toHaveCount(0);
  await expect.poll(() => subPos(page)).toBe(100);
});

test('panel: position feedback is brief, and another step restarts its timer', async ({ page }) => {
  await play(page);
  await page.mouse.move(400, 300);
  await page.getByRole('button', { name: 'Audio & subtitles' }).click();
  const panel = page.locator('.track-panel');
  await panel.locator('.track-tab', { hasText: 'Subtitles' }).click();
  const notice = page.locator('.player-notice', { hasText: 'for every film' });
  const up = panel.getByRole('button', { name: 'Subtitles 2% up' });
  const reset = panel.getByRole('button', { name: 'Subtitles at their default position' });

  await up.click();
  await expect(notice).toHaveText('Subtitles 2% up, for every film');
  // Another step after a second restarts the dismissal timer.
  await pause(page, 1000, 'let the first feedback age before the next step');
  await up.click();
  await expect(notice).toHaveText('Subtitles 4% up, for every film');
  await pause(page, 1200, 'past the first timer, still inside the second');
  await expect(notice).toHaveText('Subtitles 4% up, for every film');
  // Then it goes on its own, about two seconds after the last step.
  await expect(notice).toHaveCount(0, { timeout: 4000 });

  // Reset says the same kind of passing word, and goes too. Saying those same
  // words again still restarts its timer (Reset when already at the default).
  await reset.click();
  await expect(notice).toHaveText('Subtitles at their default position, for every film');
  await pause(page, 1000, 'let the reset feedback age');
  await reset.click();
  await pause(page, 1200, 'past the first reset timer, inside the second');
  await expect(notice).toHaveText('Subtitles at their default position, for every film');
  await expect(notice).toHaveCount(0, { timeout: 4000 });
});
