/**
 * Subtitles for a whole season in one press (round 16 S; useSeasonSubtitles.ts):
 * on the show page, beside "Mark season watched". The first press says how
 * many the season needs and how many downloads are left today; "Fetch N"
 * fetches what fits and says what was done, what had no good match and what
 * waits for the limit to reset — and the same press then picks those up.
 * Remote with the mouse untouched, mouse, controller.
 *
 * The mock's Example Show (mockBackend.ts `subtitles_here`): five episodes;
 * the second has subtitles inside, the third beside it, the fifth has no good
 * match on OpenSubtitles. So the season needs three: S01E01, S01E04, S01E05.
 */
import { expect, test, type Page } from '@playwright/test';
import { pause } from './kb';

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

const DAY = '2026-12-06T12:00:00';

/** Example Show's page, opened from the TV shows shelf; `left` downloads today. */
async function openShow(page: Page, left?: number): Promise<void> {
  await page.clock.setFixedTime(new Date(DAY));
  await page.addInitScript((left) => {
    localStorage.removeItem('kinemaMockSystem');
    if (left !== undefined) localStorage.setItem('kinemaMockOsLeft', String(left));
    else localStorage.removeItem('kinemaMockOsLeft');
  }, left);
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await page.getByRole('button', { name: 'TV shows' }).first().click();
  await page.locator('.search .card', { hasText: 'Example Show' }).click();
  await expect(page.locator('.detail h1')).toHaveText('Example Show');
  await expect.poll(() => focused(page)).toMatch(/Play/);
}

const button = (page: Page) => page.locator('.season-subs').first();
const note = (page: Page) => page.locator('.season-subs-note');
const fetches = (page: Page) =>
  page.evaluate(() => (window as unknown as { __seasonFetches?: number[] }).__seasonFetches ?? []);

test('by remote: count, Fetch, and what was done — the ring stays on the row', async ({ page }) => {
  await openShow(page);
  // One season: Down from Play passes over the row; Up from the first episode reaches it.
  await press(page, 'ArrowDown');
  await press(page, 'ArrowUp');
  await expect.poll(() => focused(page)).toBe('✓ Mark season watched');
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toMatch(/^Find English subtitles for season 1$/);

  await press(page, 'Enter');
  await expect(note(page)).toHaveText('Needs 3, 5 left today.');
  await expect.poll(() => focused(page)).toBe('Fetch 3');
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('Not now');
  await press(page, 'ArrowLeft');
  expect(await fetches(page)).toEqual([]);

  await press(page, 'Enter');
  await expect(note(page)).toHaveText(
    'Fetched English subtitles for 2 episodes. No good match on OpenSubtitles, so none guessed: S01E05.'
  );
  await expect.poll(() => focused(page)).toBe('Find English subtitles for season 1');
  expect((await fetches(page)).length).toBe(2);

  // Pressed again: only the one with no good match is left, and it is tried
  // again (searching costs no download), never filled with a guess.
  await press(page, 'Enter');
  await expect(note(page)).toHaveText('Needs 1, 3 left today.');
  await press(page, 'Enter');
  await expect(note(page)).toHaveText(
    'No English subtitles fetched. No good match on OpenSubtitles, so none guessed: S01E05.'
  );
  expect((await fetches(page)).length).toBe(2);
});

test('by mouse: the limit — fetch what fits, name the rest, the same press tomorrow picks them up', async ({
  page,
}) => {
  await openShow(page, 1);
  await button(page).click();
  await expect(note(page)).toHaveText(
    'Needs 3, 1 left today. Fetches 1 now; the other 2 wait for the next press after the limit resets.'
  );
  await page.getByRole('button', { name: 'Fetch 1', exact: true }).click();
  await expect(note(page)).toHaveText(
    /^Fetched English subtitles for 1 episode\. Still waiting: S01E04, S01E05\. Today's downloads are used up; more at .+ tomorrow\. The same press then picks them up\.$/
  );
  expect((await fetches(page)).length).toBe(1);

  // Still today: none left, so no Fetch is offered.
  await button(page).click();
  await expect(note(page)).toHaveText(/^Needs 2, none left today\. More at .+ tomorrow: press again then\.$/);
  await expect(page.getByRole('button', { name: /^Fetch/ })).toHaveCount(0);

  // The next day, past the reset: the same press picks them up.
  await page.clock.setFixedTime(new Date('2026-12-07T09:00:00'));
  await button(page).click();
  await expect(note(page)).toHaveText('Needs 2, 5 left today.');
  await page.getByRole('button', { name: 'Fetch 2', exact: true }).click();
  await expect(note(page)).toHaveText(
    'Fetched English subtitles for 1 episode. No good match on OpenSubtitles, so none guessed: S01E05.'
  );
  expect((await fetches(page)).length).toBe(2);

  // "Not now" says nothing more and fetches nothing.
  await button(page).click();
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
  await expect(note(page)).toHaveCount(0);
  expect((await fetches(page)).length).toBe(2);
});

test('by controller: A on the button, A on Fetch', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __pads: unknown[] };
    w.__pads = [];
    Object.defineProperty(navigator, 'getGamepads', { value: () => w.__pads, configurable: true });
  });
  await openShow(page);
  await press(page, 'ArrowDown');
  await press(page, 'ArrowUp');
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('Find English subtitles for season 1');
  const a = async (down: boolean) =>
    page.evaluate(async (down) => {
      const w = window as unknown as { __pads: unknown[] };
      const first = w.__pads.length === 0;
      const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: down && i === 0, value: 0 }));
      w.__pads = [{ id: 'stub', index: 0, connected: true, mapping: 'standard', buttons, axes: [0, 0, 0, 0] }];
      if (first) window.dispatchEvent(new Event('gamepadconnected'));
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, down);
  await a(true);
  await a(false);
  await expect(note(page)).toHaveText('Needs 3, 5 left today.');
  await expect.poll(() => focused(page)).toBe('Fetch 3');
  await a(true);
  await a(false);
  await expect(note(page)).toContainText('Fetched English subtitles for 2 episodes.');
});
