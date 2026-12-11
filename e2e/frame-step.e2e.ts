/**
 * The frame step (src/player/frameStep.ts; round 18 A): `.` and `,` step one
 * frame on and back, a step from playing pauses first, a held key keeps one
 * step in flight; the two bar buttons show only while paused and take the
 * ring like the bar's other buttons, also through a step's moment of play;
 * a controller's RB and LB step while paused with no panel open; each step
 * says the frame's time on the key line, with the key that pressed it.
 */
import { expect, test, type Page } from '@playwright/test';
import { openTrackTab, pause } from './kb';
import { padTap, stubPads } from './pad';

interface FakeMpv {
  position: number;
  paused: boolean;
  frameBackMs: number;
  commands: { name: string; args: unknown[] }[];
}

const fake = <T>(page: Page, read: (f: FakeMpv) => T) =>
  page.evaluate(
    (src) => (new Function('f', `return (${src})(f)`) as (f: FakeMpv) => T)(
      (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv
    ),
    read.toString()
  );

/** The fake film's frame (fakeMpv.ts): 23.976 frames a second. */
const FRAME = 1001 / 24000;

const steps = (page: Page) =>
  fake(page, (f) => f.commands.filter((c) => c.name === 'frame-step' || c.name === 'frame-back-step').length);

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

/** Paused, and the clock read once it holds still. */
async function pauseAt(page: Page): Promise<number> {
  await press(page, ' ');
  await expect.poll(() => fake(page, (f) => f.paused)).toBe(true);
  return fake(page, (f) => f.position);
}

const line = (page: Page) => page.locator('.player-keyline');
const back = (page: Page) => page.getByRole('button', { name: 'Back one frame' });
const forward = (page: Page) => page.getByRole('button', { name: 'Forward one frame' });

test('frame step by keys: one frame each way, said with its time and key; held, one in flight', async ({
  page,
}) => {
  await play(page);
  // Playing: no frame buttons on the bar.
  await press(page, 'ArrowDown');
  await expect(forward(page)).toHaveCount(0);
  await press(page, 'Escape');

  const at = await pauseAt(page);
  await press(page, '.');
  await expect.poll(() => fake(page, (f) => f.position)).toBeCloseTo(at + FRAME, 5);
  await expect(line(page)).toHaveText(/^Frame \+1 · 0:00:\d\d\.\d{3} · \.$/);
  // The time said is the frame's own, to the millisecond.
  const said = (await line(page).textContent())!.match(/0:00:(\d\d\.\d{3})/)![1];
  expect(Number(said)).toBeCloseTo(at + FRAME, 2);
  expect(await fake(page, (f) => f.paused)).toBe(true);

  await press(page, ',');
  await expect.poll(() => fake(page, (f) => f.position)).toBeCloseTo(at, 5);
  await expect(line(page)).toHaveText(/^Frame −1 · 0:00:\d\d\.\d{3} · ,$/);

  // Held: presses while a slow back step lands are dropped, not queued.
  await fake(page, (f) => (f.frameBackMs = 600));
  const before = await steps(page);
  await page.evaluate(() => {
    for (let i = 0; i < 6; i++) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', bubbles: true, repeat: i > 0 }));
    }
  });
  await expect.poll(() => fake(page, (f) => f.position)).toBeCloseTo(at - FRAME, 5);
  await pause(page, 300, 'a queued step would have been sent by now');
  expect((await steps(page)) - before).toBe(1);
  await expect.poll(() => fake(page, (f) => f.position)).toBeCloseTo(at - FRAME, 5);
});

test('a step while playing pauses first', async ({ page }) => {
  await play(page);
  await press(page, '.');
  await expect.poll(() => fake(page, (f) => f.paused)).toBe(true);
  await expect(line(page)).toHaveText(/^Frame \+1 · .* · \.$/);
});

test('frame buttons by remote: beside Play while paused, the ring stays on them, and goes to Play after', async ({
  page,
}) => {
  await play(page);
  const at = await pauseAt(page);
  await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toBe('Play');
  await press(page, 'ArrowLeft');
  await expect.poll(() => focused(page)).toBe('Back one frame');
  await press(page, 'Enter');
  await expect.poll(() => fake(page, (f) => f.position)).toBeCloseTo(at - FRAME, 5);
  // A bar button is not a key: the line has the frame's time and no key.
  await expect(line(page)).toHaveText(/^Frame −1 · 0:00:\d\d\.\d{3}$/);
  await press(page, 'ArrowRight', 2);
  await expect.poll(() => focused(page)).toBe('Forward one frame');
  await press(page, 'Enter', 2);
  await expect.poll(() => fake(page, (f) => f.position)).toBeCloseTo(at + FRAME, 5);
  // A forward step plays one frame: the buttons and the ring stayed through it.
  await pause(page, 600, 'longer than the buttons linger after playing');
  expect(await focused(page)).toBe('Forward one frame');

  // Playing again: the buttons go, and the ring lands on a neighbour, never on nothing.
  await press(page, ' ');
  await expect(forward(page)).toHaveCount(0);
  await expect(back(page)).toHaveCount(0);
  await expect.poll(() => focused(page)).toBeTruthy();
  await press(page, 'ArrowLeft');
  await expect.poll(() => focused(page)).toBeTruthy();
});

test('frame buttons by mouse', async ({ page }) => {
  await play(page);
  const at = await pauseAt(page);
  await page.mouse.move(400, 300);
  await forward(page).click();
  await expect.poll(() => fake(page, (f) => f.position)).toBeCloseTo(at + FRAME, 5);
  await back(page).click();
  await expect.poll(() => fake(page, (f) => f.position)).toBeCloseTo(at, 5);
  await expect(line(page)).toHaveText(/^Frame −1 · 0:00:\d\d\.\d{3}$/);
});

test('frame step by controller: RB and LB while paused, said by their names; panels keep them for tabs', async ({
  page,
}) => {
  await stubPads(page);
  await play(page);
  // Playing: LB / RB step nothing, and switch no tab under the player.
  await padTap(page, 'rb');
  await pause(page, 300, 'a step would have been sent by now');
  expect(await steps(page)).toBe(0);
  await expect(page.locator('.player')).toBeAttached();

  const at = await pauseAt(page);
  await padTap(page, 'rb');
  await expect.poll(() => fake(page, (f) => f.position)).toBeCloseTo(at + FRAME, 5);
  await expect(line(page)).toHaveText(/^Frame \+1 · 0:00:\d\d\.\d{3} · RB$/);
  await padTap(page, 'lb');
  await expect.poll(() => fake(page, (f) => f.position)).toBeCloseTo(at, 5);
  await expect(line(page)).toHaveText(/ · LB$/);

  // Audio & subtitles open: LB / RB are its tabs, not frames.
  await press(page, 'ArrowDown');
  for (let i = 0; i < 8 && (await focused(page)) !== 'Audio & subtitles'; i++) {
    await press(page, 'ArrowRight');
  }
  await press(page, 'Enter');
  await expect(page.locator('.track-panel')).toBeVisible();
  await openTrackTab(page, 'Audio');
  const sent = await steps(page);
  await padTap(page, 'rb');
  await expect(page.locator('.track-panel .track-tab.current')).toHaveText('Subtitles');
  expect(await steps(page)).toBe(sent);
});
