/**
 * A file that stops before the film does: half copied, or on a drive that went
 * away. The engine says it ended, as for a finished film, and the player used
 * to believe it: marked watched, on to the next, not a word (INBOX 45).
 */
import { expect, test, type Page } from './test';
import { focused, pause } from './kb';

interface Fake {
  path: string | null;
  position: number;
  paused: boolean;
  cutAt: number | null;
  failNextLoad: string | null;
  currentAo: string | null;
  commands: { name: string; args: unknown[] }[];
}

/** Presses as a person taps (player.e2e.ts). */
async function press(page: Page, key: string): Promise<void> {
  await page.keyboard.press(key);
  await pause(page, 150, 'input pacing (longer than one held-key step)');
}

function call<T>(page: Page, name: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(
    async ([n, a]) => {
      const mod = await import(/* @vite-ignore */ '/src/player/api.ts' as string);
      return mod[n as string](...(a as unknown[])) as T;
    },
    [name, args] as const
  );
}

const mpv = (page: Page) =>
  page.evaluate(() => {
    const f = (window as unknown as { __fakeMpv: Fake }).__fakeMpv;
    return { ...f, loads: f.commands.filter((c) => c.name === 'loadfile').map((c) => String(c.args[0])) };
  });
const set = (page: Page, change: Partial<Fake>) =>
  page.evaluate((c) => void Object.assign((window as unknown as { __fakeMpv: Fake }).__fakeMpv, c), change);

/** The series' first episode, 1500 s long; Home's hero plays it on this day (player.e2e.ts). */
const EPISODE = 101;
const DAY = new Date('2026-10-01T12:00:00');
const card = (page: Page) => page.locator('.stopped-card');
const progress = (page: Page) =>
  call<{ position_secs: number; completed: boolean } | null>(page, 'getProgress', EPISODE);

async function play(page: Page, o: { cutAt: number; from?: number; file: string; silent?: boolean }): Promise<void> {
  await page.clock.setFixedTime(DAY);
  await page.addInitScript((s) => {
    localStorage.removeItem('kinemaMockSystem');
    localStorage.setItem('kinemaMockFileState', s);
  }, o.file);
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await set(page, { cutAt: o.cutAt, ...(o.silent ? { currentAo: null } : {}) });
  if (o.from !== undefined) await call(page, 'saveProgress', EPISODE, o.from, 1500);
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  await page.clock.setSystemTime(DAY);
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E01');
}

/** Every button offered from now on, however briefly. */
const watchOffers = (page: Page) =>
  page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __offered: string[] }).__offered = seen;
    new MutationObserver(() => {
      const offer = document.querySelector('.skip-button, .up-next:not(.stopped-card), .resume-toast');
      if (offer) seen.push(offer.textContent ?? '');
    }).observe(document, { childList: true, subtree: true });
  });
const offered = (page: Page) =>
  page.evaluate(() => (window as unknown as { __offered: string[] }).__offered);

test('a half-copied file: said so, not watched, not on to the next, and the place is kept', async ({ page }) => {
  await play(page, { cutAt: 700, file: 'readable' });
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(0.5);
  await set(page, { position: 698 });
  await expect(card(page)).toContainText('The file stopped at 11:40 of 25:00. It may be only partly copied');
  await expect(card(page)).toContainText('Your place is kept');
  await expect.poll(() => focused(page)).toBe('Try again');
  await pause(page, 2500, 'time on purpose: nothing may follow by itself');
  await expect(page.locator('.up-next:not(.stopped-card)')).toHaveCount(0);
  expect((await mpv(page)).path).toContain('S01E01');

  // By remote to the way out.
  for (const to of ['Mark as watched', 'Play next', 'Back to library']) {
    await press(page, 'ArrowRight');
    await expect.poll(() => focused(page)).toBe(to);
  }
  await press(page, 'Enter');
  await expect(page.locator('.player')).toHaveCount(0);
  const kept = await progress(page);
  expect(kept?.completed).toBe(false);
  expect(kept?.position_secs).toBeCloseTo(700, 0);
});

test('resumed beyond the cut: the player stands at the whole length, and none of it is believed', async ({ page }) => {
  await watchOffers(page);
  // Nothing plays, so no sound opens either: not a fault to report.
  await play(page, { cutAt: 700, from: 1000, file: 'readable', silent: true });
  await expect(card(page)).toContainText('Nothing could be played from 16:40 of 25:00');
  expect(await offered(page)).toEqual([]);
  const notices: string[] = [];
  for (let i = 0; i < 11; i++) {
    await pause(page, 500, 'time on purpose: past the save every five seconds');
    notices.push(...(await page.locator('.player-notice').allTextContents()));
  }
  expect(notices.filter((n) => /sound/i.test(n))).toEqual([]);
  await expect.poll(() => progress(page)).toMatchObject({ completed: false, position_secs: 1000 });
  await card(page).getByRole('button', { name: 'Back to library' }).click();
  await expect(page.locator('.player')).toHaveCount(0);
  expect(await progress(page)).toMatchObject({ completed: false, position_secs: 1000 });
});

test('resumed beyond the cut inside an intro: no Skip button on the way to the card', async ({ page }) => {
  // INBOX 70: the place asked for stands on screen for half a second, and
  // what sits there was offered. The episode's intro runs to 0:45.
  await watchOffers(page);
  await play(page, { cutAt: 20, from: 40, file: 'readable', silent: true });
  await expect(card(page)).toContainText('Nothing could be played from 0:40 of 25:00');
  expect(await offered(page)).toEqual([]);
});

test('a drive that went away: Try again goes on from the place once it is back', async ({ page }) => {
  await play(page, { cutAt: 700, file: 'missing' });
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(0.5);
  await set(page, { position: 698 });
  await expect(card(page)).toContainText('may have stopped answering');
  // Still away: the file does not even open, and the card is there again with the place.
  await set(page, { failNextLoad: 'loading failed' });
  await press(page, 'Enter');
  await expect(card(page)).toContainText('Nothing could be played from 11:40');
  await expect(card(page)).toContainText('may have stopped answering');
  await expect.poll(() => focused(page)).toBe('Try again');
  // Space means the same as the button: at the end the engine itself will not play.
  await set(page, { cutAt: null });
  await press(page, ' ');
  await expect(card(page)).toHaveCount(0);
  await expect.poll(async () => (await mpv(page)).loads.length).toBe(3);
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(700.5);
  expect((await mpv(page)).paused).toBe(false);
  // And its real end is the end.
  await set(page, { position: 1499.9 });
  await expect(page.locator('.up-next')).toContainText('Play now');
  await expect.poll(() => progress(page)).toMatchObject({ completed: true });
});

test('going back from where it stopped plays on, and it is judged again at the next end', async ({ page }) => {
  await play(page, { cutAt: 700, file: 'readable' });
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(0.5);
  await set(page, { position: 698 });
  await expect(card(page)).toBeVisible();
  await press(page, 'Escape');
  await press(page, 'ArrowLeft');
  await expect(card(page)).toHaveCount(0);
  await expect.poll(async () => (await mpv(page)).position).toBeLessThan(695);
  if ((await mpv(page)).paused) await press(page, ' ');
  await set(page, { position: 699 });
  await expect(card(page)).toBeVisible();
});

test('a file that only claims to be longer: Mark as watched, by mouse, is kept', async ({ page }) => {
  await play(page, { cutAt: 1200, file: 'readable' });
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(0.5);
  await set(page, { position: 1198 });
  await card(page).getByRole('button', { name: 'Mark as watched' }).click();
  await expect(page.locator('.player')).toHaveCount(0);
  await expect.poll(() => progress(page)).toMatchObject({ completed: true, position_secs: 0 });
});
