/**
 * The Audio & subtitles panel's tabs (TrackPanel.tsx, trackTab.ts; round 15
 * B): Audio, Subtitles, More. The tab row is the panel's top row and the ring
 * goes in on the open tab; Left/Right moves along it; LB / RB switch from
 * anywhere in the panel; the panel keeps its height; Back gives the ring to
 * the bar's button; the tab used last is the one the next opening (and the
 * next film) starts on. Remote with the mouse untouched, mouse, controller.
 */
import { expect, test, type Page } from '@playwright/test';
import { openTrackTab, pause } from './kb';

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

function call<T>(page: Page, module: string, name: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(
    async ([m, n, a]) => {
      const mod = await import(/* @vite-ignore */ m as string);
      return mod[n as string](...(a as unknown[])) as T;
    },
    [module, name, args] as const
  );
}

/** Home on a day whose hero is the series (player.e2e.ts, DAYS), Play pressed by key. */
async function play(page: Page, before?: () => Promise<void>): Promise<void> {
  await page.clock.setFixedTime(new Date('2026-10-01T12:00:00'));
  await page.addInitScript(() => localStorage.removeItem('kinemaMockSystem'));
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await before?.();
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  await page.clock.setSystemTime(new Date('2026-10-01T12:00:00'));
}

async function openByRemote(page: Page) {
  await press(page, 'ArrowDown');
  for (let i = 0; i < 6 && (await focused(page)) !== 'Audio & subtitles'; i++) {
    await press(page, 'ArrowRight');
  }
  await expect.poll(() => focused(page)).toBe('Audio & subtitles');
  await press(page, 'Enter');
  const panel = page.locator('.track-panel');
  await expect(panel).toBeVisible();
  return panel;
}

const current = (page: Page) => page.locator('.track-tabs .track-tab.current');
const height = async (page: Page) => (await page.locator('.track-panel').boundingBox())?.height ?? 0;

test('tabs by remote: in on the open tab, along the row, rows of each tab, same height, Back, remembered', async ({
  page,
}) => {
  await play(page);
  const panel = await openByRemote(page);

  // The ring goes in on the open tab: Audio before any was chosen.
  await expect(current(page)).toHaveText('Audio');
  await expect(page.locator('.track-tabs .track-tab.focused')).toHaveText('Audio');
  await expect(panel.locator('.track-option', { hasText: 'English' }).first()).toBeVisible();
  await expect(panel.locator('.track-option', { hasText: 'Dark box behind' })).toHaveCount(0);
  const tall = await height(page);
  expect(tall).toBeGreaterThan(0);

  // Right moves along the row without changing the tab; OK opens it.
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('Subtitles');
  await expect(current(page)).toHaveText('Audio');
  await press(page, 'Enter');
  await expect(current(page)).toHaveText('Subtitles');
  await expect(panel.locator('.track-option', { hasText: /^Off$/ })).toBeVisible();
  await expect(panel.locator('.track-option', { hasText: 'Dark box behind' })).toBeVisible();
  expect(await height(page)).toBe(tall);

  // The timing steps are read whole (the Linux test PC showed "−…" "+…").
  const cut = await panel
    .locator('.track-delay .track-option')
    .evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent));
  await expect(panel.locator('.track-delay .track-option').first()).toBeVisible();
  expect(cut).toEqual([]);

  // Down goes into the tab's rows, Up back to the row.
  await press(page, 'ArrowDown');
  await expect(page.locator('.track-body .focused')).toHaveCount(1);
  for (let i = 0; i < 20 && (await page.locator('.track-tabs .focused').count()) === 0; i++) {
    await press(page, 'ArrowUp');
  }
  await expect(page.locator('.track-tabs .focused')).toHaveCount(1);

  // More: speed, playback details, add to a playlist.
  await openTrackTab(page, 'More');
  await expect(panel.locator('.track-speed')).toBeVisible();
  await expect(panel.locator('.track-option', { hasText: 'Playback details' })).toBeVisible();
  await expect(panel.locator('.track-option', { hasText: 'Add to a playlist' })).toBeVisible();
  expect(await height(page)).toBe(tall);

  // Along the row to close, at its end.
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('close');

  // Back: closed, the ring on the bar's button. Opened again: on More.
  await press(page, 'Escape');
  await expect(panel).toHaveCount(0);
  await expect.poll(() => focused(page)).toBe('Audio & subtitles');
  await press(page, 'Enter');
  await expect(current(page)).toHaveText('More');
  await expect(page.locator('.track-tabs .track-tab.focused')).toHaveText('More');

  // Kept in the settings, for the next film.
  await expect
    .poll(() => call<string | null>(page, '/src/metadata/api.ts', 'getSetting', 'player_track_tab'))
    .toBe('more');
});

test('the tab used last opens first in the next film', async ({ page }) => {
  await play(page, () =>
    call(page, '/src/metadata/api.ts', 'setSetting', 'player_track_tab', 'subs').then(() => {})
  );
  await openByRemote(page);
  await expect(current(page)).toHaveText('Subtitles');
  await expect(page.locator('.track-tabs .track-tab.focused')).toHaveText('Subtitles');
});

test('tabs by mouse', async ({ page }) => {
  await play(page);
  await page.mouse.move(400, 300);
  await page.getByRole('button', { name: 'Audio & subtitles' }).click();
  const panel = page.locator('.track-panel');
  await panel.locator('.track-tab', { hasText: 'Subtitles' }).click();
  await expect(current(page)).toHaveText('Subtitles');
  await panel.locator('.track-option', { hasText: 'Norwegian' }).first().click();
  await expect(panel.locator('.track-option.active', { hasText: 'Norwegian' })).toBeVisible();
  await panel.locator('.track-tab', { hasText: 'More' }).click();
  await expect(panel.locator('.track-speed')).toBeVisible();
  await panel.locator('.track-close').click();
  await expect(panel).toHaveCount(0);
});

test('tabs by controller: LB / RB from inside a tab, stopping at the ends', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __pads: unknown[] };
    w.__pads = [];
    Object.defineProperty(navigator, 'getGamepads', { value: () => w.__pads, configurable: true });
  });
  await play(page);
  const panel = await openByRemote(page);
  // A standard pad's button pressed for two frames, then let go (GOTCHAS).
  const pad = async (index: number | null) =>
    page.evaluate(async (index) => {
      const w = window as unknown as { __pads: unknown[] };
      const first = w.__pads.length === 0;
      const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: i === index, value: 0 }));
      w.__pads = [{ id: 'stub', index: 0, connected: true, mapping: 'standard', buttons, axes: [0, 0, 0, 0] }];
      if (first) window.dispatchEvent(new Event('gamepadconnected'));
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, index);
  const tap = async (index: number) => {
    await pad(index);
    await pad(null);
  };
  const LB = 4;
  const RB = 5;

  // The ring in Audio's rows, then RB: Subtitles, the ring on its tab.
  await press(page, 'ArrowDown');
  await expect(page.locator('.track-body .focused')).toHaveCount(1);
  await tap(RB);
  await expect(current(page)).toHaveText('Subtitles');
  await expect(page.locator('.track-tabs .track-tab.focused')).toHaveText('Subtitles');
  await expect(panel.locator('.track-option', { hasText: /^Off$/ })).toBeVisible();
  await tap(RB);
  await expect(current(page)).toHaveText('More');
  await tap(RB);
  await expect(current(page)).toHaveText('More');
  await tap(LB);
  await expect(current(page)).toHaveText('Subtitles');
  await tap(LB);
  await tap(LB);
  await expect(current(page)).toHaveText('Audio');
  // Still in the player, the ring still in the panel: LB / RB moved no page.
  await expect(page.locator('.player')).toBeAttached();
  await expect(page.locator('.track-panel .focused')).toHaveCount(1);
});
