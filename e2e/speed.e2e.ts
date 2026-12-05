/**
 * Playback speed (src/player/speed.ts; round 15 A): `[` and `]` step it,
 * `\` puts it back to 1×, the panel's row does the same by remote, mouse and
 * controller. The bar says the speed while it is not 1×, the key line names
 * the key, and sound sent untouched to a receiver is decoded while not at 1×
 * and goes untouched again at 1×. A new file is at 1×.
 */
import { expect, test, type Page } from '@playwright/test';
import { openTrackTab, pause } from './kb';

interface FakeMpv {
  path: string | null;
  position: number;
  playSpeed: number;
  audioOutFormat: string | null;
  extra: Record<string, unknown>;
  commands: { name: string; args: unknown[] }[];
}

const fake = <T>(page: Page, read: (f: FakeMpv) => T) =>
  page.evaluate(
    (src) => (new Function('f', `return (${src})(f)`) as (f: FakeMpv) => T)(
      (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv
    ),
    read.toString()
  );

/** Every `set` mpv was sent, as `name=value`. */
const sets = (page: Page) =>
  fake(page, (f) => f.commands.filter((c) => c.name === 'set').map((c) => c.args.join('=')));

async function press(page: Page, key: string, times = 1): Promise<void> {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key);
    await pause(page, 150, 'input pacing, as player.e2e.ts');
  }
}

function focused(page: Page): Promise<string | undefined> {
  return page.evaluate(() => {
    const el = document.querySelector('.focused');
    return el?.getAttribute('aria-label') ?? el?.textContent?.trim();
  });
}

/** Home on a day whose hero is a series (player.e2e.ts, DAYS), Play pressed by key. */
async function play(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date('2026-10-01T12:00:00'));
  await page.addInitScript(() => localStorage.removeItem('kinemaMockSystem'));
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  await page.clock.setSystemTime(new Date('2026-10-01T12:00:00'));
  await expect.poll(() => fake(page, (f) => f.position)).toBeGreaterThan(0.5);
}

/** A receiver that takes the film's sound untouched, from here on. */
const receiver = (page: Page) =>
  page.evaluate(() => {
    const f = (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv;
    f.audioOutFormat = 'spdif-truehd';
    f.extra['audio-spdif'] = 'ac3,eac3,truehd';
  });

const line = (page: Page) => page.locator('.player-keyline');
const onBar = (page: Page) => page.locator('.player-speed');

test('speed by keys: steps, the bar, the key line, sound decoded while not 1×, a new file at 1×', async ({
  page,
}) => {
  await play(page);
  await receiver(page);

  await press(page, ']');
  await expect.poll(() => fake(page, (f) => f.playSpeed)).toBe(1.25);
  await expect(line(page)).toHaveText('Speed 1.25× · ]');
  await expect(onBar(page)).toHaveText('1.25×');
  // The bitstream cannot be sped up: decoded, and the list kept to put back.
  await expect.poll(() => fake(page, (f) => f.audioOutFormat)).toBe('float');
  expect(await sets(page)).toContain('audio-spdif=');

  // The details panel says why the sound is decoded.
  await press(page, 'i');
  await expect(page.locator('.stats-panel')).toContainText('decoded while not at 1×');
  await press(page, 'Escape');

  // Up to 2× and no further; the line says what it is, the same key again.
  await press(page, ']', 4);
  await expect.poll(() => fake(page, (f) => f.playSpeed)).toBe(2);
  await expect(line(page)).toHaveText('Speed 2× · ]');
  await press(page, '[');
  await expect.poll(() => fake(page, (f) => f.playSpeed)).toBe(1.75);
  await expect(onBar(page)).toHaveText('1.75×');

  // Back to 1×: the bitstream returns, the bar says nothing.
  await press(page, '\\');
  await expect.poll(() => fake(page, (f) => f.playSpeed)).toBe(1);
  await expect(line(page)).toHaveText('Normal speed · \\');
  await expect(onBar(page)).toHaveCount(0);
  await expect.poll(() => fake(page, (f) => f.audioOutFormat)).toBe('spdif-truehd');
  expect((await sets(page)).filter((s) => s.startsWith('audio-spdif=')).at(-1)).toBe(
    'audio-spdif=ac3,eac3,truehd'
  );

  // Not remembered: the next episode opens at 1×, its passthrough back.
  await press(page, '[', 2);
  await expect.poll(() => fake(page, (f) => f.playSpeed)).toBe(0.5);
  await press(page, 'n');
  await expect.poll(() => fake(page, (f) => f.path)).toContain('S01E02');
  await expect.poll(() => fake(page, (f) => f.playSpeed)).toBe(1);
  await expect(onBar(page)).toHaveCount(0);
  await expect.poll(() => fake(page, (f) => f.audioOutFormat)).toBe('spdif-truehd');
  // Backspace is still Back, not 1×: it leaves the player.
  await press(page, 'Backspace');
  await expect(page.locator('.player')).toHaveCount(0);
});

test('speed by remote in Audio & subtitles: Slower, Faster, 1×, and the ring stays in the row', async ({
  page,
}) => {
  await play(page);
  await press(page, 'ArrowDown');
  for (let i = 0; i < 6 && (await focused(page)) !== 'Audio & subtitles'; i++) {
    await press(page, 'ArrowRight');
  }
  await press(page, 'Enter');
  const panel = page.locator('.track-panel');
  await expect(panel).toBeVisible();
  await openTrackTab(page, 'More');
  const slower = panel.getByRole('button', { name: 'Slower' });
  for (let i = 0; i < 40 && !(await slower.evaluate((el) => el.classList.contains('focused'))); i++) {
    await press(page, 'ArrowDown');
  }
  await press(page, 'Enter');
  await expect.poll(() => fake(page, (f) => f.playSpeed)).toBe(0.75);
  await expect(panel.locator('.track-speed .track-delay-label')).toHaveText('Speed: 0.75×');
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('Faster');
  await press(page, 'Enter', 3);
  await expect.poll(() => fake(page, (f) => f.playSpeed)).toBe(1.5);
  await expect(onBar(page)).toHaveText('1.5×');
  // The panel is not a key: no key line for it.
  await expect(line(page)).toHaveCount(0);
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('Normal speed');
  await press(page, 'Enter');
  await expect.poll(() => fake(page, (f) => f.playSpeed)).toBe(1);
  await expect(onBar(page)).toHaveCount(0);
});

test('speed by mouse in Audio & subtitles', async ({ page }) => {
  await play(page);
  await page.mouse.move(400, 300);
  await page.getByRole('button', { name: 'Audio & subtitles' }).click();
  const panel = page.locator('.track-panel');
  await panel.locator('.track-tab', { hasText: 'More' }).click();
  await panel.getByRole('button', { name: 'Faster' }).click();
  await expect.poll(() => fake(page, (f) => f.playSpeed)).toBe(1.25);
  await expect(onBar(page)).toHaveText('1.25×');
  await panel.getByRole('button', { name: 'Normal speed' }).click();
  await expect.poll(() => fake(page, (f) => f.playSpeed)).toBe(1);
  await expect(line(page)).toHaveCount(0);
});

test('speed by controller: A on Faster in the panel', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __pads: unknown[] };
    w.__pads = [];
    Object.defineProperty(navigator, 'getGamepads', { value: () => w.__pads, configurable: true });
  });
  await play(page);
  await page.keyboard.press('ArrowDown');
  for (let i = 0; i < 6 && (await focused(page)) !== 'Audio & subtitles'; i++) {
    await press(page, 'ArrowRight');
  }
  await press(page, 'Enter');
  // On More, Down reaches the row on its first button; Right along it.
  await openTrackTab(page, 'More');
  const slower = page.locator('.track-panel').getByRole('button', { name: 'Slower' });
  for (let i = 0; i < 40 && !(await slower.evaluate((el) => el.classList.contains('focused'))); i++) {
    await press(page, 'ArrowDown');
  }
  await press(page, 'ArrowRight');
  // A on a standard pad: pressed for two frames, then let go.
  const button = async (down: boolean) =>
    page.evaluate(async (down) => {
      const w = window as unknown as { __pads: unknown[] };
      const first = w.__pads.length === 0;
      const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: down && i === 0, value: 0 }));
      w.__pads = [{ id: 'stub', index: 0, connected: true, mapping: 'standard', buttons, axes: [0, 0, 0, 0] }];
      if (first) window.dispatchEvent(new Event('gamepadconnected'));
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, down);
  await expect.poll(() => focused(page)).toBe('Faster');
  await button(true);
  await button(false);
  await expect.poll(() => fake(page, (f) => f.playSpeed)).toBe(1.25);
});
