/**
 * The episodes list in the player (EpisodePanel.tsx, seasonList.ts; round 15
 * C): an Episodes button on the bar only while a show's episode plays; the
 * season as a panel, the ring in on the episode playing and back on the
 * button as it closes; other seasons on the row at the top; choosing one
 * plays it the way Next does. Remote with the mouse untouched, mouse,
 * controller (LB / RB). The saga: seasons 1 and 2, two episodes each.
 */
import { expect, test, type Page } from '@playwright/test';
import { mpv, pause } from './kb';

/** The control with the ring, by the name a screen reader says (its label, else its text). */
function focused(page: Page): Promise<string | undefined> {
  return page.evaluate(() => {
    const el = document.querySelector('.focused');
    return el?.getAttribute('aria-label') ?? el?.textContent?.trim();
  });
}

async function press(page: Page, key: string, times = 1): Promise<void> {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key);
    await pause(page, 150, 'input pacing, as player.e2e.ts');
  }
}

/** Home on a day whose hero is `what` (player.e2e.ts, DAYS), Play pressed by key. */
async function play(page: Page, what: 'saga' | 'film', before?: () => Promise<void>): Promise<void> {
  const day = what === 'saga' ? '2026-10-03T12:00:00' : '2026-10-02T12:00:00';
  await page.clock.setFixedTime(new Date(day));
  await page.addInitScript(() => localStorage.removeItem('kinemaMockSystem'));
  await before?.();
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  await page.clock.setSystemTime(new Date(day));
}

async function toButton(page: Page, name: string): Promise<void> {
  // Drawn once the show's list is read for this file.
  await expect(page.getByRole('button', { name, exact: true })).toBeAttached();
  await press(page, 'ArrowDown');
  // The ring may be on the bar already (back on the button after a choice).
  for (let i = 0; i < 8 && (await focused(page)) !== name; i++) await press(page, 'ArrowRight');
  for (let i = 0; i < 8 && (await focused(page)) !== name; i++) await press(page, 'ArrowLeft');
  await expect.poll(() => focused(page)).toBe(name);
}

const panel = (page: Page) => page.locator('.episode-panel');
const rows = (page: Page) => panel(page).locator('.episode-option');

test('episodes by remote: in on the one playing, along the seasons, OK plays, Back to the button', async ({
  page,
}) => {
  await play(page, 'saga');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E01');
  await toButton(page, 'Episodes');
  await press(page, 'Enter');
  await expect(panel(page)).toBeVisible();

  // Season 1's two episodes, the one playing marked and holding the ring.
  await expect(rows(page)).toHaveCount(2);
  await expect(panel(page).locator('.episode-option.active')).toContainText('Episode 1');
  await expect(panel(page).locator('.episode-option.active')).toContainText('Playing');
  await expect.poll(() => focused(page)).toBe('1. Episode 1, playing');
  // Each row: number, name and length (the fixture's 50 minutes); no picture
  // is known, so the empty still stands where one would be.
  await expect(rows(page).nth(1)).toContainText('2Episode 250 min');
  await expect(rows(page).nth(1).locator('img')).toHaveCount(0);

  // Up to the seasons; Right along them; OK shows season 2, the ring on its switch.
  await press(page, 'ArrowUp');
  await expect.poll(() => focused(page)).toBe('Season 1');
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('Season 2');
  await expect(panel(page).locator('.track-tab.current')).toHaveText('1');
  await press(page, 'Enter');
  await expect(panel(page).locator('.track-tab.current')).toHaveText('2');
  await expect.poll(() => focused(page)).toBe('Season 2');
  await expect(rows(page).first()).toContainText('Episode 1');
  await expect(panel(page).locator('.episode-option.active')).toHaveCount(0);

  // Down into season 2; OK plays its second episode, the panel closes.
  await press(page, 'ArrowDown', 2);
  await expect.poll(() => focused(page)).toBe('2. Episode 2');
  await press(page, 'Enter');
  await expect(panel(page)).toHaveCount(0);
  await expect.poll(async () => (await mpv(page)).path).toContain('S02E02');
  await expect(page.locator('.player-label')).toContainText('S02E02');
  // The ring stays on the button through the change of file (it was lost to
  // Audio & subtitles while the list was re-read, found in the real app).
  await expect.poll(() => focused(page)).toBe('Episodes');
  await pause(page, 600, 'the new file settled');
  await expect.poll(() => focused(page)).toBe('Episodes');

  // Opened again: season 2 now, its episode 2 playing; Back gives the ring to the button.
  await toButton(page, 'Episodes');
  await press(page, 'Enter');
  await expect(panel(page).locator('.track-tab.current')).toHaveText('2');
  await expect.poll(() => focused(page)).toBe('2. Episode 2, playing');
  await press(page, 'Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect.poll(() => focused(page)).toBe('Episodes');
  await expect(page.locator('.player')).toBeAttached();
});

test('no Episodes button on a film', async ({ page }) => {
  await play(page, 'film');
  await press(page, 'ArrowDown');
  await expect(page.locator('.player-controls')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Audio & subtitles' })).toBeAttached();
  await expect(page.getByRole('button', { name: 'Episodes' })).toHaveCount(0);
});

test('episodes by mouse: open, another season, play one, close', async ({ page }) => {
  await play(page, 'saga');
  await page.mouse.move(400, 300);
  await page.getByRole('button', { name: 'Episodes' }).click();
  await expect(panel(page)).toBeVisible();
  await panel(page).locator('.track-tab', { hasText: '2' }).click();
  await expect(panel(page).locator('.track-tab.current')).toHaveText('2');
  await rows(page).first().click();
  await expect(panel(page)).toHaveCount(0);
  await expect.poll(async () => (await mpv(page)).path).toContain('S02E01');

  await page.getByRole('button', { name: 'Episodes' }).click();
  await expect(panel(page).locator('.episode-option.active')).toContainText('Episode 1');
  await panel(page).locator('.track-close').click();
  await expect(panel(page)).toHaveCount(0);
});

test('episodes by controller: LB / RB switch season from inside the list', async ({ page }) => {
  await play(page, 'saga', async () => {
    await page.addInitScript(() => {
      const w = window as unknown as { __pads: unknown[] };
      w.__pads = [];
      Object.defineProperty(navigator, 'getGamepads', { value: () => w.__pads, configurable: true });
    });
  }
  );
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
  const A = 0;
  const LB = 4;
  const RB = 5;

  await toButton(page, 'Episodes');
  await tap(A);
  await expect(panel(page)).toBeVisible();
  await expect.poll(() => focused(page)).toBe('1. Episode 1, playing');
  await tap(RB);
  await expect(panel(page).locator('.track-tab.current')).toHaveText('2');
  await tap(RB);
  await expect(panel(page).locator('.track-tab.current')).toHaveText('2');
  await tap(LB);
  await expect(panel(page).locator('.track-tab.current')).toHaveText('1');
  // Still in the player, the ring still in the panel: LB / RB moved no page.
  await expect(page.locator('.player')).toBeAttached();
  await expect(page.locator('.episode-panel .focused')).toHaveCount(1);
});
