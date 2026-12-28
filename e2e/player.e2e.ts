/**
 * The player, by keyboard alone: every way of watching that a sofa uses —
 * the controls and their focus ring, seeking, pausing, the skip prompts, Up
 * next, the episodes either side, the track panel, the volume, the stats
 * panel, resuming, and the notice when the sound will not open.
 *
 * Written as the safety net for splitting Player.tsx into its parts: each
 * flow passed against the player as one file before any of it moved. Nothing
 * here touches the mouse (CONTRIBUTING, "Two failure modes").
 */
import { expect, test, type Page } from './test';
import { pause, openTrackTab } from './kb';

/**
 * Presses as a person taps: further apart than a held key's steps
 * (scrub.ts, `HOLD_GAP_MS`), so two Rights seek as two taps. Not a wait for
 * the ring — the focus engine answers each press in the same event.
 */
async function press(page: Page, key: string, times = 1): Promise<void> {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key);
    await pause(page, 150, 'input pacing (F4: longer than one held-key step)');
  }
}

/**
 * A key a remote's transport row sends, which a desktop keyboard has no
 * button for: dispatched on the page the way mpv's own window passes one on
 * (engine.ts, the `key` event).
 */
async function remoteKey(page: Page, key: string): Promise<void> {
  await page.evaluate((k) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  }, key);
  await pause(page, 150, 'input pacing, as press()');
}

/** The control the focus ring is on: its spoken name, else its text. */
function focused(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.querySelector('.focused');
    return el?.getAttribute('aria-label') ?? el?.textContent?.trim() ?? '';
  });
}

interface FakeMpv {
  path: string | null;
  paused: boolean;
  position: number;
  volume: number;
  /** mpv's own volume, 100 at most; `volume` from mpv() is the level heard. */
  ownVolume: number;
  boostDb: number | null;
  af: string;
  mute: boolean;
  currentAo: string | null;
  commands: { name: string; args: unknown[] }[];
}

function mpv(page: Page): Promise<Omit<FakeMpv, 'commands'>> {
  return page.evaluate(() => {
    const f = (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv;
    return {
      path: f.path,
      paused: f.paused,
      position: f.position,
      // The level heard: mpv's own volume (100 at most), and the boost on top.
      volume: f.boostDb === null ? f.volume : Math.round(f.volume * 10 ** (f.boostDb / 60)),
      ownVolume: f.volume,
      boostDb: f.boostDb,
      af: f.af,
      mute: f.mute,
      currentAo: f.currentAo,
    };
  });
}

/** Move the fake film's clock, as time passing would. */
async function playheadTo(page: Page, seconds: number): Promise<void> {
  await page.evaluate((s) => {
    (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv.position = s;
  }, seconds);
}

/** Every `set` mpv was sent, as `name=value`. */
function sets(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv.commands
      .filter((c) => c.name === 'set')
      .map((c) => c.args.join('='))
  );
}

/** One of the app's own modules, called as the app would. */
function call<T>(page: Page, module: string, name: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(
    async ([m, n, a]) => {
      const mod = await import(/* @vite-ignore */ m as string);
      return mod[n as string](...(a as unknown[])) as T;
    },
    [module, name, args] as const
  );
}

/**
 * Home's hero is a different title each calendar day (hero.ts), so the day
 * picks what its Play button starts: the series' first episode, the film, or
 * the saga's first episode (a recap, then the intro).
 */
const DAYS = {
  series: '2026-10-01T12:00:00',
  film: '2026-10-02T12:00:00',
  saga: '2026-10-03T12:00:00',
} as const;

/** Open Home on the given day and press the hero's Play. */
async function play(
  page: Page,
  what: keyof typeof DAYS,
  before?: (page: Page) => Promise<void>
): Promise<void> {
  await page.clock.setFixedTime(new Date(DAYS[what]));
  await page.addInitScript(() => localStorage.removeItem('kinemaMockSystem'));
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  if (before) await before(page);
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  // Then let the clock run again from that day: with time standing still,
  // the spatial library's throttle (Browse.tsx) takes every press after the
  // first for a repeat, and the ring on the controls would never move.
  await page.clock.setSystemTime(new Date(DAYS[what]));
  // Playing: the file is open and its clock is running.
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(0.5);
}

/** Wait for the controls to step out of the way by themselves. */
async function controlsHidden(page: Page): Promise<void> {
  await expect(page.locator('.player.osd-hidden')).toBeAttached({ timeout: 10_000 });
}

const osdFocused = (page: Page) => page.locator('.player.osd-focused');

/**
 * A person reads a prompt before answering it. Pressed in the instant it
 * appears, OK can reach the key handler from the moment before, which did
 * not know about the prompt yet and pauses instead (one run in two, in
 * WebKit) — the same as the keyboard flows (keyboard-*.e2e.ts).
 */
const readIt = (page: Page) => pause(page, 500, 'a person reads a prompt before answering it');

test('the controls by remote: the ring, the seek bar, Back, and handing the arrows back', async ({
  page,
}) => {
  await play(page, 'series');

  // Down brings the controls up with the ring on Pause.
  await press(page, 'ArrowDown');
  await expect(osdFocused(page)).toBeAttached();
  await expect.poll(() => focused(page)).toBe('Pause');

  // Forward 10 seconds, by the button.
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('Forward 10 seconds');
  let before = (await mpv(page)).position;
  await press(page, 'Enter');
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(before + 9);

  // Up to the seek bar: Left steers a seek, sent when the key is let go.
  await press(page, 'ArrowLeft');
  await press(page, 'ArrowUp');
  await expect.poll(() => focused(page)).toBe('Position');
  before = (await mpv(page)).position;
  await press(page, 'ArrowLeft');
  await expect.poll(async () => (await mpv(page)).position).toBeLessThan(before - 5);
  // The ring stayed on the bar: one handler per press.
  expect(await focused(page)).toBe('Position');

  // Down from the bar lands on Play/Pause, under its middle.
  await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toBe('Pause');

  // Back hands the arrows back to seeking.
  await press(page, 'Escape');
  await expect(osdFocused(page)).toHaveCount(0);
  await expect(page.locator('.player')).toBeAttached();
  before = (await mpv(page)).position;
  await press(page, 'ArrowRight');
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(before + 5);

  // Left alone on the controls, they hand the arrows back by themselves.
  await press(page, 'ArrowUp');
  await expect(osdFocused(page)).toBeAttached();
  await expect(osdFocused(page)).toHaveCount(0, { timeout: 10_000 });
});

test('a run of quick skips is one seek, and a held key seeks when let go', async ({ page }) => {
  // The page's timers on a clock this test can stop: real time between taps
  // includes a round trip to the browser, which on a busy machine passed the
  // half second that ends a run, and the seek went out after the third tap.
  await page.clock.install({ time: new Date(DAYS.series) });
  await play(page, 'series');
  const seeks = () =>
    page.evaluate(
      () =>
        (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv.commands.filter(
          (c) => c.name === 'seek'
        ).length
    );
  await playheadTo(page, 100);
  // The player hears of the new position on the fake mpv's next tick.
  await pause(page, 600, "the player hears of the new position on the fake mpv's next tick");

  // Six taps, as quick as a person taps — a press and a release each. One
  // seek, after they stop, to where all six lead.
  // Time stands still while each key goes in, and moves exactly 250 ms
  // between them, however slow the machine.
  let before = await seeks();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('ArrowRight');
    await page.clock.runFor(250);
  }
  expect(await seeks()).toBe(before);
  await page.clock.runFor(400);
  expect(await seeks()).toBe(before + 1);
  await page.clock.runFor(800);
  expect(await seeks()).toBe(before + 1);
  // 10 s a tap for four, then 30 s: two minutes on, not ten seconds.
  expect((await mpv(page)).position).toBeGreaterThan(195);
  await page.clock.resume();

  // Held, with the key's own repeats: sent a moment after it is let go
  // (sooner than after taps), in case the release was one step of a hold.
  before = await seeks();
  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 10; i++) {
    await pause(page, 40, 'input pacing: a held-key repeat');
    await page.keyboard.down('ArrowLeft');
  }
  await page.keyboard.up('ArrowLeft');
  await expect.poll(seeks, { timeout: 400, intervals: [50] }).toBe(before + 1);

  // On the seek bar, the same.
  await press(page, 'ArrowDown');
  await press(page, 'ArrowUp');
  await expect.poll(() => focused(page)).toBe('Position');
  await pause(page, 700, "the player hears of the new position on the fake mpv's next tick");
  before = await seeks();
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('ArrowLeft');
    await pause(page, 250, 'input pacing: taps apart');
  }
  await expect.poll(seeks).toBe(before + 1);
  await pause(page, 800, 'time on purpose: no second seek may follow');
  expect(await seeks()).toBe(before + 1);
});

test('a held key is a hold however the remote sends it', async ({ page }) => {
  await play(page, 'series');
  const seeks = () =>
    page.evaluate(
      () =>
        (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv.commands.filter(
          (c) => c.name === 'seek'
        ).length
    );
  /**
   * A remote's key events at the gaps it sends them, timed by the page's own
   * clock in one call: Playwright's round trips between events are as long as
   * the machine is busy, and the app tells a hold from taps by the gap.
   */
  const sendKeys = async (steps: [type: 'keydown' | 'keyup', delayAfter: number][]) => {
    const took = await page.evaluate(async (list) => {
      const t0 = performance.now();
      for (const [type, delayAfter] of list) {
        window.dispatchEvent(new KeyboardEvent(type, { key: 'ArrowRight', bubbles: true }));
        await new Promise((r) => setTimeout(r, delayAfter));
      }
      return performance.now() - t0;
    }, steps);
    // A hold seeks by how long it lasted: on a starved page the same keys
    // take longer, and the bound on how far it goes grows with them.
    const nominal = steps.reduce((sum, [, d]) => sum + d, 0);
    return Math.max(1, took / nominal);
  };
  const position = async () => (await mpv(page)).position;

  // Android's WebView: one press, and while it is held a press every 50 ms
  // — none of them marked as a repeat — and a release at the end (measured
  // on a box). A second and a half held is about forty seconds on, as
  // anywhere else, not the end of the episode.
  await playheadTo(page, 100);
  await pause(page, 600, "the player hears of the new position on the fake mpv's next tick");
  let before = await seeks();
  let from = await position();
  const slack1 = await sendKeys([
    ['keydown', 450], // a remote's first press, then its repeats
    ...Array.from({ length: 20 }, (): ['keydown', number] => ['keydown', 50]),
    ['keyup', 0],
  ]);
  await expect.poll(seeks).toBe(before + 1);
  await pause(page, 800, 'time on purpose: no second seek may follow');
  expect(await seeks()).toBe(before + 1);
  expect(await position()).toBeGreaterThan(from + 25);
  expect(await position()).toBeLessThan(from + 80 * slack1);

  // A remote that sends a press and a release for every step of a hold,
  // about every 110 ms: the same hold, one seek, as far.
  await playheadTo(page, 100);
  await pause(page, 600, "the player hears of the new position on the fake mpv's next tick");
  before = await seeks();
  from = await position();
  const slack2 = await sendKeys(
    Array.from({ length: 18 }, (): ['keydown' | 'keyup', number][] => [['keydown', 20], ['keyup', 60]]).flat()
  );
  await expect.poll(seeks).toBe(before + 1);
  await pause(page, 800, 'time on purpose: no second seek may follow');
  expect(await seeks()).toBe(before + 1);
  expect(await position()).toBeGreaterThan(from + 25);
  expect(await position()).toBeLessThan(from + 80 * slack2);
});

test('watching keys: seeking, pausing, volume, stats and the transport row', async ({ page }) => {
  await play(page, 'series');

  // Right and Left seek ten seconds while the controls do not have the ring.
  let before = (await mpv(page)).position;
  await press(page, 'ArrowRight');
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(before + 9);
  before = (await mpv(page)).position;
  await press(page, 'ArrowLeft');
  await expect.poll(async () => (await mpv(page)).position).toBeLessThan(before - 5);

  // Space pauses and leaves the arrows seeking (GitHub #25): no ring on the
  // controls, and Right still jumps ahead while paused.
  await press(page, 'Space');
  await expect.poll(async () => (await mpv(page)).paused).toBe(true);
  await expect(osdFocused(page)).toHaveCount(0);
  before = (await mpv(page)).position;
  await press(page, 'ArrowRight');
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(before + 9);
  expect((await mpv(page)).paused).toBe(true);
  await expect(osdFocused(page)).toHaveCount(0);
  // Paused, the controls stay up.
  await pause(page, 4000, 'time on purpose: paused, the controls must stay up past the hide delay');
  await expect(page.locator('.player.osd-hidden')).toHaveCount(0);
  // OK plays again without the ring on Play, even with the intro's Skip showing.
  await press(page, 'Enter');
  await expect.poll(async () => (await mpv(page)).paused).toBe(false);
  // Up still hands the arrows to the controls, with the ring on Pause.
  await press(page, 'ArrowUp');
  await expect(osdFocused(page)).toBeAttached();
  await expect.poll(() => focused(page)).toBe('Pause');
  await press(page, 'Escape');
  await expect(osdFocused(page)).toHaveCount(0);

  // Volume, on mpv's keys.
  await press(page, '-');
  await expect.poll(async () => (await mpv(page)).volume).toBe(95);
  await press(page, '0');
  await expect.poll(async () => (await mpv(page)).volume).toBe(100);
  await press(page, 'm');
  await expect.poll(async () => (await mpv(page)).mute).toBe(true);
  await expect(page.locator('.volume-control')).toBeAttached();
  await press(page, 'm');
  await expect.poll(async () => (await mpv(page)).mute).toBe(false);
  // Each said in one line with its key, replaced by the next, never focused
  // (keyLine.ts): the last press is the one on screen.
  await expect(page.locator('.player-keyline')).toHaveText('Sound on · M');
  await expect(page.locator('.player-keyline')).toHaveCount(1);
  await expect(page.locator('.player-keyline')).toHaveCount(0, { timeout: 5000 });
  // Remembered for the next film.
  await expect.poll(() => call(page, '/src/metadata/api.ts', 'getSetting', 'volume')).toBe('100');

  // `i` opens the stats panel, then makes it compact (the sentence and the
  // checks), then closes it; Back closes it too, and only it.
  await press(page, 'i');
  await expect(page.locator('.stats-panel')).toBeVisible();
  await expect(page.locator('.stats-panel .sw-body')).toBeVisible();
  await press(page, 'i');
  await expect(page.locator('.stats-panel.compact')).toBeVisible();
  await expect(page.locator('.stats-panel .sw-body')).toHaveCount(0);
  await press(page, 'i');
  await expect(page.locator('.stats-panel')).toHaveCount(0);
  await press(page, 'i');
  await expect(page.locator('.stats-panel')).toBeVisible();
  await press(page, 'Escape');
  await expect(page.locator('.stats-panel')).toHaveCount(0);
  await expect(page.locator('.player')).toBeAttached();

  // The transport row of a remote.
  before = (await mpv(page)).position;
  await remoteKey(page, 'MediaFastForward');
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(before + 25);
  before = (await mpv(page)).position;
  await remoteKey(page, 'MediaRewind');
  await expect.poll(async () => (await mpv(page)).position).toBeLessThan(before - 25);
  await remoteKey(page, 'MediaPause');
  await expect.poll(async () => (await mpv(page)).paused).toBe(true);
  await expect(osdFocused(page)).toHaveCount(0);
  await remoteKey(page, 'MediaPlay');
  await expect.poll(async () => (await mpv(page)).paused).toBe(false);
  await remoteKey(page, 'MediaPlayPause');
  await expect.poll(async () => (await mpv(page)).paused).toBe(true);
  await remoteKey(page, 'MediaPlayPause');
  await expect.poll(async () => (await mpv(page)).paused).toBe(false);

  // Stop leaves the player, back to where it was opened from.
  await remoteKey(page, 'MediaStop');
  await expect(page.locator('.player')).toHaveCount(0);
  await expect.poll(() => focused(page)).toContain('Play');
});

test('Skip intro, then the episodes either side, and resuming with Start over', async ({ page }) => {
  await play(page, 'series');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E01');

  // The intro is offered from the start; OK with the controls hidden takes it.
  await expect(page.locator('.skip-button')).toHaveText('Skip intro');
  await controlsHidden(page);
  await press(page, 'Enter');
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThanOrEqual(45.6);
  await expect(page.locator('.skip-button')).toHaveCount(0);

  // The first episode has a next and no previous, and the buttons say so.
  await expect(page.getByRole('button', { name: /^Next episode/ })).toBeAttached();
  await expect(page.getByRole('button', { name: /^Previous episode/ })).toHaveCount(0);

  // Somewhere worth resuming, then on to the next episode with `n`.
  await playheadTo(page, 600);
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(600);
  await press(page, 'n');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E02');
  await expect(page.locator('.player-label')).toContainText('S01E02');
  await expect(page.getByRole('button', { name: /^Previous episode/ })).toBeAttached();
  // A cold open: the intro is offered through it, from 0:00.
  await expect(page.locator('.skip-button')).toHaveText('Skip intro');

  // Back with `p`: the first episode opens where it was left.
  await press(page, 'p');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E01');
  await expect(page.locator('.resume-toast')).toContainText('Resumed from 10:0');
  expect((await mpv(page)).position).toBeGreaterThanOrEqual(600);
  // While the notice shows, OK means "from the beginning".
  await readIt(page);
  await press(page, 'Enter');
  await expect.poll(async () => (await mpv(page)).position).toBeLessThan(10);
  await expect(page.locator('.resume-toast')).toHaveCount(0);

  // The remote's episode keys do the same as `n` and `p`.
  await remoteKey(page, 'MediaTrackNext');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E02');
  await remoteKey(page, 'MediaTrackPrevious');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E01');
});

test('the volume boost: to 200% by key and bar, kept across episodes, none for a receiver', async ({
  page,
}) => {
  await play(page, 'series');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E01');
  const control = page.locator('.volume-control');

  // Up past the film's own level is a boost, and the control says so.
  await press(page, '0');
  await expect.poll(async () => (await mpv(page)).volume).toBe(105);
  await expect(page.locator('.volume-control.boosted')).toBeAttached();
  await expect(control).toHaveAttribute('title', /held below clipping/);
  // It stops at 200, however long the key is pressed.
  await press(page, '0', 22);
  await expect.poll(async () => (await mpv(page)).volume).toBe(200);
  // The boost is a gain and a limiter after it, changed in place; mpv's own
  // volume stays at 100.
  const at200 = await mpv(page);
  expect(at200.ownVolume).toBe(100);
  expect(at200.boostDb).toBe(18.06);
  expect(at200.af).toMatch(/volume@boost=volume=18\.06dB,alimiter=limit=0\.944:level=0/);
  const rebuilt = await page.evaluate(() =>
    (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv.commands.filter(
      (c) => c.name === 'set' && c.args[0] === 'af'
    ).length
  );
  expect(rebuilt).toBe(1);
  await press(page, '-', 10);
  await expect.poll(async () => (await mpv(page)).volume).toBe(150);
  // The key line says the level mpv was given, with the key.
  await expect(page.locator('.player-keyline')).toHaveText('Volume 150 · −');
  await expect.poll(() => call(page, '/src/metadata/api.ts', 'getSetting', 'volume')).toBe('150');

  // The next episode plays at the same level.
  await press(page, 'n');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E02');
  await expect.poll(async () => (await mpv(page)).volume).toBe(150);

  // The bar is 0 at the bottom to 200 at the top: its middle is 100%.
  await control.hover();
  const hit = page.locator('.volume-hit');
  await expect(hit).toBeVisible();
  const box = await hit.boundingBox();
  if (!box) throw new Error('no volume bar');
  // Skip intro is up at this point of the episode: the pop-up is over it.
  await expect(page.locator('.skip-button')).toBeVisible();
  await expect(page.locator('.player-keyline')).toHaveCount(0, { timeout: 5000 });
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(async () => (await mpv(page)).volume).toBe(100);
  // A click is not a key: the bar shows the level, and no key line is put up.
  await pause(page, 300, 'the line would be up by now if a click put one up');
  await expect(page.locator('.player-keyline')).toHaveCount(0);
  await expect(page.locator('.volume-control.boosted')).toHaveCount(0);
  // At 100% there is no filter at all.
  expect((await mpv(page)).af).not.toContain('alimiter');
  // The very top: the bar is short (the player is sized from the screen),
  // and a pixel below it is already 195%.
  await page.mouse.click(box.x + box.width / 2, box.y + 0.1);
  await expect.poll(async () => (await mpv(page)).volume).toBe(200);
  await expect.poll(() => call(page, '/src/metadata/api.ts', 'getSetting', 'volume')).toBe('200');

  // Sound bitstreamed to a receiver: no boost is claimed, the keys leave it be.
  await page.evaluate(() => {
    const f = window as unknown as { __fakeMpv: { audioOutFormat: string } };
    f.__fakeMpv.audioOutFormat = 'spdif-truehd';
  });
  await press(page, '-');
  await expect(page.locator('.volume-control.receiver')).toBeAttached();
  // Nothing happened, and the line says so rather than naming a level.
  await expect(page.locator('.player-keyline')).toHaveText(
    'Nothing changed: the receiver has the volume · −'
  );
  await expect(page.locator('.volume-control.boosted')).toHaveCount(0);
  expect((await mpv(page)).volume).toBe(200);
});

test('resuming on mpv before 0.38, whose loadfile takes no playlist index', async ({ page }) => {
  await play(page, 'series');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E01');
  await page.evaluate(() => {
    (window as unknown as { __fakeMpv: { oldLoadfile: boolean } }).__fakeMpv.oldLoadfile = true;
  });
  await playheadTo(page, 600);
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(600);
  await press(page, 'n');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E02');
  await press(page, 'p');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E01');
  await expect(page.locator('.resume-toast')).toContainText('Resumed from 10:0');
  expect((await mpv(page)).position).toBeGreaterThanOrEqual(600);
  await expect(page.locator('.player-error')).toHaveCount(0);
});

test('Skip intro steps aside while Audio & subtitles is open, never over its rows', async ({ page }) => {
  // Both sit in the same corner: the button covered the panel's last rows and
  // the ring on them (found on a box).
  await play(page, 'series');
  await expect(page.locator('.skip-button')).toHaveText('Skip intro');
  await press(page, 'ArrowDown');
  for (let i = 0; i < 6 && (await focused(page)) !== 'Audio & subtitles'; i++) {
    await press(page, 'ArrowRight');
  }
  await expect.poll(() => focused(page)).toBe('Audio & subtitles');
  await press(page, 'Enter');
  await expect(page.locator('.track-panel')).toBeVisible();
  await expect(page.locator('.skip-button')).toHaveCount(0);
  await press(page, 'Escape');
  await expect(page.locator('.track-panel')).toHaveCount(0);
  await expect(page.locator('.skip-button')).toHaveText('Skip intro');
});

test('one panel at a time: playback details never lies over another', async ({ page }) => {
  // INBOX 119: with details open (`i`), Audio & subtitles opened behind them
  // and the ring moved among rows nobody could see.
  await play(page, 'series');
  const stats = page.locator('.stats-panel');
  await press(page, 'ArrowDown');
  for (const [button, panel] of [
    ['Audio & subtitles', '.track-panel'],
    ['Episodes', '.episode-panel'],
  ]) {
    await press(page, 'i');
    await expect(stats).toBeVisible();
    for (let i = 0; i < 8 && (await focused(page)) !== button; i++) await press(page, 'ArrowLeft');
    for (let i = 0; i < 8 && (await focused(page)) !== button; i++) await press(page, 'ArrowRight');
    await expect.poll(() => focused(page)).toBe(button);
    await press(page, 'Enter');
    await expect(page.locator(panel)).toBeVisible();
    await expect(stats).toHaveCount(0);
    // And the other way round: `i` over an open panel takes its place.
    await press(page, 'i');
    await expect(stats).toBeVisible();
    await expect(page.locator(panel)).toHaveCount(0);
    await press(page, 'Escape');
    await expect(stats).toHaveCount(0);
    await expect.poll(() => focused(page)).toBe(button);
  }
});

test('the credits: Up next is offered, Finish this episode declines it, the end counts down', async ({
  page,
}) => {
  await play(page, 'series');
  await controlsHidden(page);

  // Into the measured credits: the card offers, with no countdown.
  await playheadTo(page, 1431);
  const card = page.locator('.up-next');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Play next');
  await expect(card).toContainText('Finish this episode');
  // The small credits prompt stays away while the card is up.
  await expect(page.locator('.skip-button')).toHaveCount(0);

  // Finish this episode, by remote: Up brings the ring, which goes up to the card.
  await press(page, 'ArrowUp');
  await expect(osdFocused(page)).toBeAttached();
  for (let i = 0; i < 4 && (await focused(page)) !== 'Finish this episode'; i++) {
    await press(page, (await focused(page))?.includes('Play next') ? 'ArrowRight' : 'ArrowUp');
  }
  await expect.poll(() => focused(page)).toBe('Finish this episode');
  await press(page, 'Enter');
  await expect(card).toHaveCount(0);
  // Declined for the rest of this file: no credits prompt in its place.
  await pause(page, 1500, 'time on purpose: no credits prompt may come back');
  await expect(page.locator('.skip-button')).toHaveCount(0);
  await expect(card).toHaveCount(0);
  // And the ring is still somewhere, not on the button that went.
  await expect.poll(() => focused(page)).toBeTruthy();
  await press(page, 'Escape');
  await expect(osdFocused(page)).toHaveCount(0);

  // The real end: the card comes back counting down, and rolls on by itself.
  await playheadTo(page, 1499.9);
  await expect(card).toContainText('Play now');
  await expect(card).toContainText('Back to library');
  await expect.poll(async () => (await mpv(page)).path, { timeout: 20_000 }).toContain('S01E02');
  await expect(card).toHaveCount(0);
  // The first episode counts as watched.
  await expect
    .poll(() => call<{ completed: boolean }>(page, '/src/player/api.ts', 'getProgress', 101))
    .toMatchObject({ completed: true });
});

// Hold the final save or the next-episode query until a different session
// has begun. That can even be the same file playing again.
for (const delay of ['save', 'next', 'error', 'none']) {
  test(`Up next ignores a late ${delay} from the previous session`, async ({ page }) => {
    await play(page, 'series');
    await controlsHidden(page);
    const gate = await page.evaluateHandle((delay) => {
      type Args = { fileId?: number; positionSecs?: number; durationSecs?: number };
      type Ipc = { invoke: (cmd: string, args?: Args) => Promise<unknown> };
      const ipc = (window as unknown as { __TAURI_INTERNALS__: Ipc }).__TAURI_INTERNALS__;
      const invoke = ipc.invoke.bind(ipc);
      let release!: () => void;
      const waiting = new Promise<void>((resolve) => { release = resolve; });
      let blocked = false;
      ipc.invoke = async (cmd, args) => {
        const result = await invoke(cmd, args);
        if (args?.fileId !== 101 || blocked) return result;
        const finalSave = cmd === 'save_progress' && args.positionSecs === args.durationSecs;
        if (delay === 'save' ? finalSave : cmd === 'next_episode') {
          blocked = true;
          await waiting;
          if (delay === 'error') throw new Error('late lookup error');
          if (delay === 'none') return null;
        }
        return result;
      };
      return { blocked: () => blocked, release };
    }, delay);
    await playheadTo(page, 1499.9);
    await expect.poll(() => gate.evaluate((g) => g.blocked())).toBe(true);
    await remoteKey(page, 'MediaTrackNext');
    await expect.poll(async () => (await mpv(page)).path).toContain('S01E02');
    if (delay === 'next') {
      await expect(page.getByRole('button', { name: /^Previous episode/ })).toBeAttached();
      await remoteKey(page, 'MediaTrackPrevious');
      await expect.poll(async () => (await mpv(page)).path).toContain('S01E01');
    }
    await expect(page.locator('.skip-button')).toHaveText('Skip intro');
    await gate.evaluate((g) => g.release());
    await readIt(page);
    await expect(page.locator('.player')).toBeAttached();
    expect(await page.locator('.up-next').count()).toBe(0);
    expect((await mpv(page)).path).toContain(delay === 'next' ? 'S01E01' : 'S01E02');
    await expect
      .poll(() => call<{ completed: boolean }>(page, '/src/player/api.ts', 'getProgress', 101))
      .toMatchObject({ completed: true });
  });
}

test('Up next counting down: a pause holds it, going back takes it down, Cancel by remote stays', async ({
  page,
}) => {
  // GitHub #29: the count ran on whatever the player did.
  await play(page, 'series');
  await controlsHidden(page);
  const card = page.locator('.up-next');
  const onFirst = async () => expect((await mpv(page)).path).toContain('S01E01');

  // The end: counting down, with a way out.
  await playheadTo(page, 1499.9);
  await expect(card).toContainText('Play now');
  await expect(card).toContainText('Cancel');
  // mpv pauses at the end by itself, a moment later (keep-open): that is not
  // the viewer's pause, and the count goes on.
  await expect.poll(async () => (await mpv(page)).paused).toBe(true);
  const counted = await card.textContent();
  await expect(card).not.toHaveText(counted ?? '');
  await expect(card).toContainText('Play now');

  // The viewer's pause key holds it, though mpv at the end stays paused and
  // says nothing changed: the card stays, counting nothing, and nothing comes.
  await press(page, ' ');
  await expect(card).toContainText('Play next');
  await expect(card).not.toContainText('Play now');
  await expect(card).toContainText('Back to library');
  await pause(page, 2500, 'time on purpose: a held count must not go on');
  await expect(card).toContainText('Play next');
  await onFirst();

  // Going back takes the count down: the file is not over. Still in the
  // credits, so what is left is the offer they always make, counting nothing.
  await press(page, 'ArrowLeft');
  await expect(card).toContainText('Finish this episode');
  await expect(card).not.toContainText('Play now');
  await expect.poll(async () => (await mpv(page)).position).toBeLessThan(1495);
  if ((await mpv(page)).paused) await press(page, ' ');
  await expect.poll(async () => (await mpv(page)).paused).toBe(false);

  // So its next end counts down again, and Cancel by remote stays in the player.
  await playheadTo(page, 1499.9);
  await expect(card).toContainText('Play now');
  await press(page, 'ArrowUp');
  await expect(osdFocused(page)).toBeAttached();
  for (let i = 0; i < 6 && (await focused(page)) !== 'Cancel'; i++) {
    await press(page, (await focused(page))?.includes('Play now') ? 'ArrowRight' : 'ArrowUp');
  }
  await expect.poll(() => focused(page)).toBe('Cancel');
  await press(page, 'Enter');
  await expect(card).toHaveCount(0);
  await expect(page.locator('.player')).toBeAttached();
  await pause(page, 2500, 'time on purpose: a cancelled count must not come back');
  await expect(card).toHaveCount(0);
  await onFirst();
});

test('Up next off: nothing over the credits, not even skipped by itself, and the end closes the player', async ({
  page,
}) => {
  // GitHub #84. Automatic skipping on as well: it must leave the credits alone.
  await play(page, 'series', async (p) => {
    await call(p, '/src/metadata/api.ts', 'setSetting', 'up_next', 'off');
    await call(p, '/src/metadata/api.ts', 'setSetting', 'skip_mode', 'auto');
  });
  await controlsHidden(page);
  await playheadTo(page, 1480);
  await pause(page, 2500, 'time on purpose: a card that must not come');
  await expect(page.locator('.up-next')).toHaveCount(0);
  await expect(page.locator('.skip-button')).toHaveCount(0);
  expect((await mpv(page)).path).toContain('S01E01');
  expect((await mpv(page)).position).toBeGreaterThan(1480);

  // The next episode is still a press away.
  await press(page, 'n');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E02');
  await expect(page.locator('.player')).toBeAttached();

  // The end: no countdown, the player closes and the episode is watched.
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(0.5);
  await page.evaluate(() => {
    const f = (window as unknown as { __fakeMpv: { position: number; duration: number } }).__fakeMpv;
    f.position = f.duration - 0.1;
  });
  await expect(page.locator('.player')).toHaveCount(0, { timeout: 10_000 });
  await expect
    .poll(() => call<{ completed: boolean }>(page, '/src/player/api.ts', 'getProgress', 102))
    .toMatchObject({ completed: true });
  await expect.poll(() => focused(page)).toBeTruthy();
});

test('Up next off, and its setting still not read at the end: no countdown', async ({ page }) => {
  await play(page, 'series', async (p) => {
    await call(p, '/src/metadata/api.ts', 'setSetting', 'up_next', 'off');
    await p.evaluate(() => localStorage.setItem('kinemaMockHold', 'up_next'));
  });
  await controlsHidden(page);
  await playheadTo(page, 1499.9);
  await pause(page, 2500, 'time on purpose: a card that must not come');
  await expect(page.locator('.up-next')).toHaveCount(0);
  await page.evaluate(() => {
    localStorage.removeItem('kinemaMockHold');
    (window as unknown as { __held: { answer(kind: string): void } }).__held.answer('up_next');
  });
  await expect(page.locator('.player')).toHaveCount(0, { timeout: 10_000 });
});

test('OK plays the next episode directly when the countdown is held at the end', async ({ page }) => {
  await play(page, 'series');
  await controlsHidden(page);
  await playheadTo(page, 1499.9);
  const card = page.locator('.up-next');
  await expect(card).toContainText('Play now');
  await expect.poll(async () => (await mpv(page)).paused).toBe(true);
  await press(page, ' ');
  await expect(card).toContainText('Back to library');
  await expect(card).toContainText('Play next');
  await expect(osdFocused(page)).not.toBeAttached();
  await press(page, 'Enter');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E02');
  await expect(card).toHaveCount(0);
});

test('the film: the scene after the credits is offered, and the end goes back to the library', async ({
  page,
}) => {
  await play(page, 'film');
  await expect.poll(async () => (await mpv(page)).path).toContain('Example.Film');
  // A film has no episodes either side.
  await expect(page.getByRole('button', { name: /episode/ })).toHaveCount(0);
  await controlsHidden(page);

  // Credits with a scene after them: the skip goes to the scene, not the end.
  await playheadTo(page, 5610);
  await expect(page.locator('.skip-button')).toHaveText('Skip to the scene after the credits');
  await expect(page.locator('.up-next')).toHaveCount(0);
  await readIt(page);
  await press(page, 'Enter');
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThanOrEqual(5880);
  await expect(page.locator('.player')).toBeAttached();

  // The end of a film with nothing after it is the way back.
  await playheadTo(page, 5999.9);
  await expect(page.locator('.player')).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(() => focused(page)).toBeTruthy();
});

test('a late intro: no button at the start, one just before it, small after ten seconds, full on input', async ({ page }) => {
  await play(page, 'series');
  // On to the last episode, whose intro is community-timed at 10:52-11:06.
  for (const n of ['S01E02', 'S01E03', 'S01E04', 'S01E05']) {
    await press(page, 'n');
    await expect.poll(async () => (await mpv(page)).path).toContain(n);
  }
  const button = page.locator('.skip-button');
  await pause(page, 1500, 'time on purpose: a button that is not due must not appear late');
  await expect(button).toHaveCount(0);

  // Eight seconds before the intro: the button, full size.
  await playheadTo(page, 645);
  await expect(button).toHaveText('Skip intro');
  await expect(button).not.toHaveClass(/compact/);

  // Ten seconds on, a small mark; a key press makes it full again, a mouse
  // move does too.
  await expect(button).toHaveClass(/compact/, { timeout: 15_000 });
  await press(page, 'Shift');
  await expect(button).not.toHaveClass(/compact/);
  await playheadTo(page, 645); // the fake film runs on; keep it inside the offer
  await expect(button).toHaveClass(/compact/, { timeout: 15_000 });
  await page.mouse.move(40, 40);
  await expect(button).not.toHaveClass(/compact/);
  await playheadTo(page, 645);
  await expect(button).toHaveClass(/compact/, { timeout: 15_000 });

  // Small, it still works with its key.
  await press(page, 'Enter');
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThanOrEqual(666);
  await expect(button).toHaveCount(0);
});

test('a recap and then an intro: two prompts, one after the other', async ({ page }) => {
  await play(page, 'saga');
  await expect.poll(async () => (await mpv(page)).path).toContain('Example.Saga.S01E01');
  await expect(page.locator('.skip-button')).toHaveText('Skip recap');
  await controlsHidden(page);
  await press(page, 'Enter');
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThanOrEqual(40);
  await expect(page.locator('.skip-button')).toHaveText('Skip intro');
  await readIt(page);
  await press(page, 'Enter');
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThanOrEqual(70);
  await expect(page.locator('.skip-button')).toHaveCount(0);
});

test('an intro named by a chapter is offered where nothing measured has one', async ({ page }) => {
  await play(page, 'series', (p) =>
    p.evaluate(() => {
      (window as unknown as { __fakeMpv: { chapters: { time: number; title: string }[] } }).__fakeMpv.chapters = [
        { time: 0, title: 'Prologue' },
        { time: 30, title: 'Opening' },
        { time: 95, title: 'Part A' },
      ];
    })
  );
  const button = page.locator('.skip-button');
  // This one was measured: its own end, not the chapter's.
  await expect(button).toHaveText('Skip intro');
  await controlsHidden(page);
  await press(page, 'Enter');
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThanOrEqual(45.6);
  expect((await mpv(page)).position).toBeLessThan(90);

  // The fourth episode has no markers at all.
  for (const n of ['S01E02', 'S01E03', 'S01E04']) {
    await press(page, 'n');
    await expect.poll(async () => (await mpv(page)).path).toContain(n);
  }
  await expect(button).toHaveText('Skip intro');
  await controlsHidden(page);
  await press(page, 'Enter');
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThanOrEqual(95);
  await expect(button).toHaveCount(0);
});

test('a film never skips an intro named by a chapter by itself, only when asked', async ({ page }) => {
  await play(page, 'film', async (p) => {
    await call(p, '/src/metadata/api.ts', 'setSetting', 'skip_mode', 'auto');
    await p.evaluate(() => {
      (window as unknown as { __fakeMpv: { chapters: { time: number; title: string }[] } }).__fakeMpv.chapters = [
        { time: 0, title: 'Prologue' },
        { time: 30, title: 'Main Titles' },
        { time: 95, title: 'Part A' },
      ];
    });
  });
  await playheadTo(page, 40);
  const button = page.locator('.skip-button');
  await expect(button).toHaveText('Skip intro');
  await pause(page, 2500, 'time on purpose: a skip that must not come');
  expect((await mpv(page)).position).toBeLessThan(60);
  await controlsHidden(page);
  await press(page, 'Enter');
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThanOrEqual(95);
});

test('automatic skipping takes the intro once, by itself', async ({ page }) => {
  await play(page, 'series', (p) => call(p, '/src/metadata/api.ts', 'setSetting', 'skip_mode', 'auto'));
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThanOrEqual(45.6);
  // No button for what was done without asking.
  await expect(page.locator('.skip-button')).toHaveCount(0);
  // Once only: back into the intro, and it plays.
  await playheadTo(page, 20);
  await pause(page, 2000, 'time on purpose: the intro plays on, no second skip');
  const position = (await mpv(page)).position;
  expect(position).toBeGreaterThan(20);
  expect(position).toBeLessThan(45);
});

test('the track panel by remote: choose, find online, and Back to its button', async ({ page }) => {
  await play(page, 'series');

  await press(page, 'ArrowDown');
  for (let i = 0; i < 6 && (await focused(page)) !== 'Audio & subtitles'; i++) {
    await press(page, 'ArrowRight');
  }
  await expect.poll(() => focused(page)).toBe('Audio & subtitles');
  await press(page, 'Enter');
  const panel = page.locator('.track-panel');
  await expect(panel).toBeVisible();
  // The ring follows the panel when it opens.
  await expect.poll(() => page.evaluate(() => !!document.querySelector('.track-panel .focused'))).toBe(true);

  // A Norwegian subtitle track, chosen by remote, is put on and remembered.
  await openTrackTab(page, 'Subtitles');
  const target = panel.locator('.track-option', { hasText: 'Norwegian' }).first();
  await expect(target).toBeVisible();
  for (let i = 0; i < 10 && !(await target.evaluate((el) => el.classList.contains('focused'))); i++) {
    await press(page, 'ArrowDown');
  }
  await press(page, 'Enter');
  await expect.poll(() => sets(page)).toContain('sid=2');
  await expect(target).toHaveClass(/active/);
  await expect
    .poll(() => call<{ sub_lang: string | null }>(page, '/src/player/api.ts', 'getTitlePrefs', 1))
    .toMatchObject({ sub_lang: 'nor', sub_enabled: true });

  // Find subtitles online: the best is put on, and the rest offered.
  const find = panel.locator('.track-online');
  await expect(find).toBeVisible();
  for (let i = 0; i < 12 && !(await find.evaluate((el) => el.classList.contains('focused'))); i++) {
    await press(page, 'ArrowDown');
  }
  await press(page, 'Enter');
  await expect(panel.locator('.track-note', { hasText: 'Showing' })).toContainText(
    'subtitles timed for this file'
  );
  await expect.poll(() =>
    page.evaluate(() =>
      (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv.commands.some((c) => c.name === 'sub-add')
    )
  ).toBe(true);

  // Another one, read once fetched: it stops far short of this file, and
  // the panel says so (VENTIC.md, candidates read).
  const other = panel.locator('.track-offer', { hasText: 'Example.Release.2' });
  for (let i = 0; i < 12 && !(await other.evaluate((el) => el.classList.contains('focused'))); i++) {
    await press(page, 'ArrowDown');
  }
  await press(page, 'Enter');
  await expect(panel.locator('.track-note', { hasText: 'Showing: Example.Release.2' })).toContainText(
    "They end at 15:00 of this file's 25:00: likely made for another cut"
  );
  await press(page, 'Escape');
  await expect(panel).toHaveCount(0);
  await press(page, 'ArrowDown');
  for (let i = 0; i < 6 && (await focused(page)) !== 'Audio & subtitles'; i++) {
    await press(page, 'ArrowRight');
  }
  await press(page, 'Enter');
  await expect(panel).toBeVisible();

  // Back closes the panel with the ring on the button that opened it.
  await press(page, 'Escape');
  await expect(panel).toHaveCount(0);
  await expect.poll(() => focused(page)).toBe('Audio & subtitles');
  await press(page, 'Escape');
  await expect(osdFocused(page)).toHaveCount(0);
  await expect(page.locator('.player')).toBeAttached();
});

/** Open the Audio & subtitles panel by remote. */
async function openTrackPanel(page: Page) {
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

/** Walk the ring down the panel to `target` and press it. */
async function pressInPanel(page: Page, target: ReturnType<Page['locator']>) {
  await expect(target).toBeVisible();
  for (let i = 0; i < 20 && !(await target.evaluate((el) => el.classList.contains('focused'))); i++) {
    await press(page, 'ArrowDown');
  }
  await press(page, 'Enter');
}

test('copy facts in the details panel, by remote: plain text, nothing personal', async ({ page }) => {
  // The webview's clipboard is stubbed: what the button writes is what is checked.
  await page.addInitScript(() => {
    const w = window as unknown as { __copied?: string };
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: (t: string) => ((w.__copied = t), Promise.resolve()) },
      configurable: true,
    });
  });
  await play(page, 'series');
  const panel = await openTrackPanel(page);
  await openTrackTab(page, 'More');
  await pressInPanel(page, panel.locator('.track-option', { hasText: 'Playback details' }));
  const stats = page.locator('.stats-panel');
  await expect(stats).toBeVisible();
  await expect(stats.locator('.sw-check').first()).toBeVisible();

  // The ring is in the panel (opened from Audio & subtitles), on close: Copy
  // is beside it in the tab row.
  const copy = stats.locator('.sw-copy');
  for (let i = 0; i < 6 && !(await copy.evaluate((el) => el.classList.contains('focused'))); i++) {
    await press(page, 'ArrowLeft');
  }
  await expect(copy).toHaveClass(/focused/);
  await press(page, 'Enter');
  await expect(copy).toHaveText('copied');

  const text = await page.evaluate(() => (window as unknown as { __copied?: string }).__copied ?? '');
  expect(text).toContain('Left out on purpose');
  expect(text).toContain('== What ');
  expect(text).toContain('== mpv options Skrin set');
  expect(text).toContain('== What the player is doing now');
  expect(text).toContain('[Source]');
  // The readings behind the rows, one line of JSON that rebuilds the panel.
  expect(text).toContain('== The readings behind the panel');
  const pasted = await call<{ engine: string; facts: { mpv: Record<string, unknown> } } | null>(
    page,
    '/src/player/rawFacts.ts',
    'snapshotFromText',
    text
  );
  expect(pasted?.engine).toBe('mpv');
  expect(Object.keys(pasted?.facts.mpv ?? {}).length).toBeGreaterThan(60);
  // Names and ids of the devices stay out (the mock's screens carry both).
  const eq = await call<{ displays: { name: string; id: string }[]; audio: { name: string; id: string }[] }>(
    page,
    '/src/player/equipment.ts',
    'getEquipment'
  );
  for (const d of [...eq.displays, ...eq.audio]) {
    expect(text).not.toContain(d.name);
    if (d.id) expect(text).not.toContain(d.id);
  }
  expect(text).not.toMatch(/[A-Za-z]:[\\/]|\/home\/|\/Users\//);
  // Copying left the ring where it was.
  await expect(copy).toHaveClass(/focused/);
});

test('why lines in the details panel, by remote: folded until the group has the ring', async ({
  page,
}) => {
  await play(page, 'series');
  const panel = await openTrackPanel(page);
  await openTrackTab(page, 'More');
  await pressInPanel(page, panel.locator('.track-option', { hasText: 'Playback details' }));
  const stats = page.locator('.stats-panel');
  await expect(stats.locator('.sw-col').first()).toBeVisible();

  const sound = stats.locator('.sw-col', { has: page.locator('h3', { hasText: /^Sound$/ }) });
  const why = stats.locator('.sw-why');
  // The line under the body says how to read it while the ring is elsewhere;
  // it keeps its height, so the panel never moves.
  await expect(why).toContainText('the part with the ring says why here');
  const height = await why.evaluate((el) => el.getBoundingClientRect().height);
  // Down from the tabs reaches the checks, then the columns.
  for (let i = 0; i < 4 && !(await page.locator('.sw-col.focused').count()); i++) {
    await press(page, 'ArrowDown');
  }
  for (let i = 0; i < 4 && !(await sound.evaluate((el) => el.classList.contains('focused'))); i++) {
    await press(page, 'ArrowRight');
  }
  await expect(sound).toHaveClass(/focused/);
  await expect(sound.locator('dt', { hasText: 'Sound track' })).toBeVisible();
  await expect(why).toContainText('Sound track: ');
  expect(await why.evaluate((el) => el.getBoundingClientRect().height)).toBe(height);
  // A check says its reason and fix when the ring is on it.
  await press(page, 'ArrowUp');
  await expect(stats.locator('.sw-check.focused')).toHaveCount(1);
});

test('subtitle size and a dark box, by remote, kept for this screen', async ({ page }) => {
  await play(page, 'series');
  // The screen's size is put on as the file starts: Normal by default.
  await expect.poll(() => sets(page)).toContain('sub-scale=1');

  const panel = await openTrackPanel(page);
  await openTrackTab(page, 'Subtitles');
  await pressInPanel(page, panel.locator('.track-option', { hasText: 'Size: Normal' }));
  await expect.poll(() => sets(page)).toContain('sub-scale=1.3');
  await expect(panel.locator('.track-option', { hasText: 'Size: Large' })).toBeVisible();

  await pressInPanel(page, panel.locator('.track-option', { hasText: 'Dark box behind: Off' }));
  await expect.poll(() => sets(page)).toContain('sub-border-style=background-box');
  await expect(panel.locator('.track-option', { hasText: 'Dark box behind: On' })).toBeVisible();

  await expect
    .poll(() => call<string | null>(page, '/src/metadata/api.ts', 'getSetting', 'subtitle_style'))
    .toContain('"size":"large","box":true');
});

test('changing only audio keeps subtitles off on the next episode', async ({ page }) => {
  await play(page, 'series', async (p) => {
    await call(p, '/src/metadata/api.ts', 'setSetting', 'lang_subs', 'off');
    await call(p, '/src/metadata/api.ts', 'setSetting', 'forced_subs', 'off');
  });
  const visibility = async () => (await sets(page)).filter((s) => s.startsWith('sub-visibility='));
  await expect.poll(visibility).toContain('sub-visibility=no');
  const panel = await openTrackPanel(page);
  await pressInPanel(page, panel.locator('.track-option', { hasText: 'Commentary with the director' }));
  await expect.poll(() => sets(page)).toContain('aid=2');
  const prefs = () => call<{ audio_lang: string }>(page, '/src/player/api.ts', 'getTitlePrefs', 1);
  await expect.poll(prefs).toMatchObject({ audio_lang: 'eng' });
  await press(page, 'Escape');
  const before = (await visibility()).length;
  await remoteKey(page, 'MediaTrackNext');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E02');
  await expect.poll(async () => (await visibility()).length).toBeGreaterThan(before);
  expect((await visibility()).at(-1)).toBe('sub-visibility=no');
  expect(await prefs()).toMatchObject({ sub_enabled: false });
});

test('second subtitles at the top, by remote, remembered for the show and cleared', async ({ page }) => {
  await play(page, 'series');
  // None remembered: mpv is told so, or it would keep the last file's number.
  await expect.poll(() => sets(page)).toContain('secondary-sid=no');

  const panel = await openTrackPanel(page);
  await openTrackTab(page, 'Subtitles');
  await pressInPanel(page, panel.locator('.track-option', { hasText: 'Second subtitles, at the top: None' }));
  await pressInPanel(page, panel.locator('.track-second', { hasText: 'Norwegian' }).first());
  await expect.poll(() => sets(page)).toContain('secondary-sid=2');
  // The choice closes the list and hands the ring back to its button, so a
  // stray OK does not pick again.
  await expect(panel.locator('.track-second')).toHaveCount(0);
  await expect.poll(() => focused(page)).toContain('at the top: Norwegian');
  await expect
    .poll(() => call<{ sub2_lang?: string | null }>(page, '/src/player/api.ts', 'getTitlePrefs', 1))
    .toMatchObject({ sub2_lang: 'nor' });

  await press(page, 'Enter');
  await pressInPanel(page, panel.locator('.track-second', { hasText: 'None' }));
  await expect
    .poll(async () => (await sets(page)).filter((s) => s.startsWith('secondary-sid=')).at(-1))
    .toBe('secondary-sid=no');
  await expect
    .poll(() => call<{ sub2_lang?: string | null }>(page, '/src/player/api.ts', 'getTitlePrefs', 1))
    .toMatchObject({ sub2_lang: null });
});

test('a sound delay for this device, by remote and keys, said and kept', async ({ page }) => {
  await play(page, 'series');
  // Put on as each file starts, none by default.
  await expect.poll(() => sets(page)).toContain('audio-delay=0.000');

  const panel = await openTrackPanel(page);
  const later = panel.getByRole('button', { name: 'Sound 10 ms later' });
  for (let i = 0; i < 20 && (await panel.locator('.track-delay .focused').count()) === 0; i++) {
    await press(page, 'ArrowDown');
  }
  for (let i = 0; i < 3 && !(await later.evaluate((el) => el.classList.contains('focused'))); i++) {
    await press(page, 'ArrowRight');
  }
  await press(page, 'Enter', 2);
  await expect.poll(() => sets(page)).toContain('audio-delay=0.020');
  await expect(panel.locator('.track-delay-label', { hasText: 'Sound' })).toHaveText(
    'Sound delay: +20 ms'
  );
  await expect(page.locator('.player-notice')).toHaveText('Sound delayed by 20 ms for this device');
  await expect
    .poll(() => call<string | null>(page, '/src/metadata/api.ts', 'getSetting', 'audio_delay'))
    .toMatch(/":20\}$/);

  // mpv's own keys on a keyboard: Ctrl − earlier, Ctrl 0 back to none.
  await press(page, 'Control+-', 3);
  await expect.poll(() => sets(page)).toContain('audio-delay=-0.010');
  // A key says it in the key line, with the key (keyLine.ts).
  await expect(page.locator('.player-keyline')).toHaveText('Sound 10 ms earlier · Ctrl −');
  await press(page, 'Control+0');
  await expect
    .poll(async () => (await sets(page)).filter((s) => s.startsWith('audio-delay=')).at(-1))
    .toBe('audio-delay=0.000');
  await expect
    .poll(() => call<string | null>(page, '/src/metadata/api.ts', 'getSetting', 'audio_delay'))
    .toBe('{}');
});

test('levelling and the dialogue lift by remote, kept for the title', async ({ page }) => {
  await play(page, 'series');
  const panel = await openTrackPanel(page);
  const more = panel.getByRole('button', { name: 'Even out the volume: More' });
  await expect(more).toBeVisible();
  for (let i = 0; i < 25 && (await panel.locator('.track-level .focused').count()) === 0; i++) {
    await press(page, 'ArrowDown');
  }
  for (let i = 0; i < 4 && !(await more.evaluate((el) => el.classList.contains('focused'))); i++) {
    await press(page, 'ArrowRight');
  }
  await press(page, 'Enter');
  await expect
    .poll(() => sets(page))
    .toContain('af=@kinema:lavfi=[dynaudnorm=f=250:g=21:p=0.9:m=6]');
  await expect(page.locator('.player-notice')).toHaveText(
    'Speech as mixed, volume evened out more, for this title'
  );

  // The fixture's track is 7.1: the centre channel can be lifted.
  await pressInPanel(page, panel.getByRole('button', { name: 'Clearer speech: off' }));
  await expect.poll(async () => (await sets(page)).at(-1)).toMatch(/^af=.*pan=7\.1\|.*FC=1\.413\*FC.*dynaudnorm/);
  await expect
    .poll(() => call<string | null>(page, '/src/metadata/api.ts', 'getSetting', 'sound_by_title'))
    .toMatch(/"levelling":"more","dialogue":true/);
});

test('the four levelling steps are read whole, in both contrasts', async ({ page }) => {
  await play(page, 'series');
  const panel = await openTrackPanel(page);
  for (const high of [false, true]) {
    await page.evaluate(async (on) => {
      const path = '/src/ui/contrast.ts';
      (await import(/* @vite-ignore */ path)).setContrast(on);
    }, high);
    const cut = await panel.locator('.track-level-steps .track-option').evaluateAll((els) =>
      els.map((el) => ({ text: el.textContent, cut: el.scrollWidth > el.clientWidth }))
    );
    expect(cut.map((c) => c.text)).toEqual(['Off', 'A little', 'More', 'Most']);
    expect(cut.filter((c) => c.cut), `cut labels, high contrast ${high}`).toEqual([]);
  }
});

test('audio description and SDH subtitles when the person asks for them', async ({ page }) => {
  await play(page, 'series', async (p) => {
    await call(p, '/src/metadata/api.ts', 'setSetting', 'audio_description', 'on');
    await call(p, '/src/metadata/api.ts', 'setSetting', 'lang_subs', 'always:en');
    await call(p, '/src/metadata/api.ts', 'setSetting', 'subtitles_sdh', 'on');
  });
  // The fixture's third audio track is flagged audio description.
  await expect.poll(() => sets(page)).toContain('aid=3');
  const panel = await openTrackPanel(page);
  await expect(panel.locator('.track-option.active', { hasText: 'Audio description' })).toBeVisible();
  await openTrackTab(page, 'Subtitles');
  await expect(panel.locator('.track-option.active', { hasText: 'SDH' })).toBeVisible();
});

test('no audio description unless asked', async ({ page }) => {
  await play(page, 'series');
  const panel = await openTrackPanel(page);
  await expect(panel.locator('.track-option', { hasText: 'Audio description' })).toBeVisible();
  expect(await sets(page)).not.toContain('aid=3');
});

test('the volume rests at 100% on its way up, then goes on after a pause', async ({
  page,
}) => {
  await play(page, 'series');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E01');
  await press(page, '-');
  await expect.poll(async () => (await mpv(page)).volume).toBe(95);
  // Keys that keep coming stop at the film's own level...
  await press(page, '0', 4);
  await expect.poll(async () => (await mpv(page)).volume).toBe(100);
  // ...and after a pause the next one goes on into the boost.
  await pause(page, 800, 'the rest at 100% lets the next step on after a pause');
  await press(page, '0');
  await expect.poll(async () => (await mpv(page)).volume).toBe(105);
});

test('the boost goes after volume levelling, with the limiter last', async ({ page }) => {
  await play(page, 'series', async (p) => {
    await call(p, '/src/metadata/api.ts', 'setSetting', 'sound_levelling', 'more');
    await call(p, '/src/metadata/api.ts', 'setSetting', 'volume', '150');
  });
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E01');
  await expect.poll(async () => (await mpv(page)).volume).toBe(150);
  const { af } = await mpv(page);
  expect(af).toMatch(/^@kinema:lavfi=\[dynaudnorm[^\]]*\],@skrinboost:lavfi=\[volume@boost=volume=[\d.]+dB,alimiter/);
  // Turned up with levelling on: the gain changes in place, levelling stays.
  await pause(page, 800, 'one step on its own');
  await press(page, '0');
  await expect.poll(async () => (await mpv(page)).volume).toBe(155);
  expect((await mpv(page)).af).toContain('dynaudnorm');
});

test('no levelling on a track that goes to the receiver untouched, and the panel says why', async ({
  page,
}) => {
  await play(page, 'series', async (p) => {
    await call(p, '/src/metadata/api.ts', 'setSetting', 'sound_levelling', 'most');
    await p.evaluate(() => {
      const f = window as unknown as { __fakeMpv: { extra: Record<string, unknown> } };
      // A receiver that takes it, held against the start's own sound plan.
      // Unsaid, the check three seconds in finds decoded sound and levels it,
      // before a slow machine has looked.
      const takes = (on: object, name: string, value: string) =>
        Object.defineProperty(on, name, { get: () => value, set: () => undefined, enumerable: true });
      takes(f.__fakeMpv, 'audioOutFormat', 'spdif-truehd');
      takes(f.__fakeMpv.extra, 'audio-spdif', 'ac3,eac3,truehd');
    });
  });
  const panel = await openTrackPanel(page);
  await expect(panel.locator('.track-level-off')).toContainText('goes to the receiver untouched');
  // Past that check, too.
  await pause(page, 4000, 'the check of the passthrough, three seconds after the start');
  await expect(panel.locator('.track-level-off')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Even out the volume: Most' })).toHaveCount(0);
  expect((await sets(page)).filter((s) => s.startsWith('af=@kinema'))).toEqual([]);
});

test('subtitle lines and timing: formats, the separate file by language, earlier and later', async ({
  page,
}) => {
  await play(page, 'series');
  // Put on as each file starts, none by default: mpv keeps the last file's.
  await expect.poll(() => sets(page)).toContain('sub-delay=0.000');

  const panel = await openTrackPanel(page);
  await openTrackTab(page, 'Subtitles');
  // Each line ends on its format (T28); the separate file says the language
  // its name tags, where mpv gave none (T29).
  await expect(panel.locator('.track-option', { hasText: /English\s*SDH, PGS/ })).toBeVisible();
  await expect(panel.locator('.track-option', { hasText: /Norwegian\s*Forced, SRT/ })).toBeVisible();
  await expect(panel.locator('.track-option', { hasText: /Danish\s*separate file, SRT/ })).toBeVisible();
  // The English track is pictures: no box goes behind it, and the panel says so (T27).
  await expect(panel.locator('.track-note', { hasText: 'No box on picture subtitles' })).toHaveCount(0);
  await pressInPanel(page, panel.locator('.track-option', { hasText: /English\s*SDH, PGS/ }));
  await expect.poll(() => sets(page)).toContain('sid=1');
  await expect(panel.locator('.track-note', { hasText: 'No box on picture subtitles' })).toBeVisible();

  const later = panel.getByRole('button', { name: 'Subtitles 0.5 s later' });
  for (let i = 0; i < 25 && !(await panel.locator('.track-delay .focused').count()); i++) {
    await press(page, 'ArrowDown');
  }
  // The sound delay's row comes first; the subtitles' is the one under it.
  if (!(await later.evaluate((el) => !!el.closest('.track-delay')?.querySelector('.focused')))) {
    await press(page, 'ArrowDown');
  }
  for (let i = 0; i < 5 && !(await later.evaluate((el) => el.classList.contains('focused'))); i++) {
    await press(page, 'ArrowRight');
  }
  await press(page, 'Enter', 2);
  await expect.poll(() => sets(page)).toContain('sub-delay=1.000');
  await expect(panel.locator('.track-delay-label', { hasText: 'Timing:' })).toHaveText('Timing: +1 s');
  await expect(page.locator('.player-notice')).toHaveText('Subtitles 1 s later, for this file');
  await expect
    .poll(() => call<string | null>(page, '/src/metadata/api.ts', 'getSetting', 'subtitle_delay'))
    .toMatch(/":1000\}$/);

  // mpv's own keys: z a step earlier, Z a big one.
  await press(page, 'z', 3);
  await expect.poll(() => sets(page)).toContain('sub-delay=0.700');
  await press(page, 'Shift+Z');
  await expect.poll(() => sets(page)).toContain('sub-delay=0.200');
  await expect(page.locator('.player-keyline')).toHaveText('Subtitles 0.2 s later · Shift Z');

  // 0 puts them back, and the file is forgotten.
  const reset = panel.getByRole('button', { name: 'Subtitles at their own timing' });
  for (let i = 0; i < 6 && !(await reset.evaluate((el) => el.classList.contains('focused'))); i++) {
    await press(page, 'ArrowRight');
  }
  await press(page, 'Enter');
  await expect
    .poll(async () => (await sets(page)).filter((s) => s.startsWith('sub-delay=')).at(-1))
    .toBe('sub-delay=0.000');
  await expect
    .poll(() => call<string | null>(page, '/src/metadata/api.ts', 'getSetting', 'subtitle_delay'))
    .toBe('{}');
});

/** The timing checks the page asked for (mockBackend's sub_timing_check). */
const timingChecks = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __subTimingChecks?: Record<string, unknown>[] }).__subTimingChecks ?? []
  );

test('fix subtitle timing automatically, by remote: said with how many agree, Undo, kept per file', async ({
  page,
}) => {
  await play(page, 'series');
  const panel = await openTrackPanel(page);
  await openTrackTab(page, 'Subtitles');
  // A subtitle inside the film: the panel says the check is for files.
  await pressInPanel(page, panel.locator('.track-option', { hasText: /English\s*SDH, PGS/ }));
  await expect(panel.locator('.track-note', { hasText: 'Automatic timing works on subtitle files' })).toBeVisible();
  await expect(panel.locator('.track-timing-fix')).toHaveCount(0);

  // The separate file: the button is there, and OK runs the check.
  await pressInPanel(page, panel.locator('.track-option', { hasText: /Danish\s*separate file, SRT/ }));
  const fix = panel.locator('.track-timing-fix');
  await pressInPanel(page, fix);
  await expect(panel.locator('.track-timing-line')).toHaveText(
    'Subtitles 2.34 s earlier — 7 of 8 checks agree, against the speech.'
  );
  await expect.poll(() => sets(page)).toContain('sub-delay=-2.340');
  const [asked] = await timingChecks(page);
  expect(asked).toMatchObject({ subtitle: 'C:/fixture/Example.Film.Danish.srt', duration: 1500 });
  await expect(panel.locator('.track-delay-label', { hasText: 'Timing:' })).toHaveText('Timing: −2.34 s');
  await expect
    .poll(() => call<string | null>(page, '/src/metadata/api.ts', 'getSetting', 'subtitle_delay'))
    .toMatch(/":-2340\}$/);

  // Undo puts back what was there, and the ring lands on the button again.
  const undo = panel.locator('.track-timing-undo');
  await pressInPanel(page, undo);
  await expect
    .poll(async () => (await sets(page)).filter((x) => x.startsWith('sub-delay=')).at(-1))
    .toBe('sub-delay=0.000');
  await expect(undo).toHaveCount(0);
  await expect(panel.locator('.track-timing-line')).toHaveText('Undone: the timing is as it was.');
  await expect.poll(() => focused(page)).toBe('Fix timing automatically');
});

test('fix subtitle timing: a 25 fps subtitle is slowed, Reset clears it; unsure moves nothing', async ({
  page,
}) => {
  await play(page, 'series', (p) => p.evaluate(() => localStorage.setItem('kinemaMockSubTiming', 'drift')));
  let panel = await openTrackPanel(page);
  await openTrackTab(page, 'Subtitles');
  await pressInPanel(page, panel.locator('.track-option', { hasText: /Danish\s*separate file, SRT/ }));
  await pressInPanel(page, panel.locator('.track-timing-fix'));
  await expect(panel.locator('.track-timing-line')).toContainText(
    'Subtitles 1.2 s later, and slowed to match the film (made for 25 fps; the film is 23.976)'
  );
  await expect.poll(() => sets(page)).toContain('sub-speed=1.042709');
  await expect
    .poll(() => call<string | null>(page, '/src/metadata/api.ts', 'getSetting', 'subtitle_speed'))
    .toMatch(/":1\.04270/);
  // 0 puts both back.
  const reset = panel.getByRole('button', { name: 'Subtitles at their own timing' });
  const inRow = () => reset.evaluate((el) => !!el.closest('.track-delay')?.querySelector('.focused'));
  for (let i = 0; i < 25 && !(await inRow()); i++) await press(page, 'ArrowUp');
  for (let i = 0; i < 6 && !(await reset.evaluate((el) => el.classList.contains('focused'))); i++) {
    await press(page, 'ArrowRight');
  }
  await press(page, 'Enter');
  await expect
    .poll(async () => (await sets(page)).filter((x) => x.startsWith('sub-speed=')).at(-1))
    .toBe('sub-speed=1.000000');
  await expect
    .poll(() => call<string | null>(page, '/src/metadata/api.ts', 'getSetting', 'subtitle_speed'))
    .toBe('{}');

  // Unsure: nothing moves, and it says so.
  await page.evaluate(() => localStorage.setItem('kinemaMockSubTiming', 'unsure'));
  await press(page, 'Escape');
  panel = await openTrackPanel(page);
  const before = (await sets(page)).length;
  await pressInPanel(page, panel.locator('.track-timing-fix'));
  await expect(panel.locator('.track-timing-line')).toHaveText(
    'Could not tell the timing for sure — nothing changed. Earlier and later still work.'
  );
  expect((await sets(page)).slice(before).filter((x) => x.startsWith('sub-'))).toEqual([]);
  await expect(panel.locator('.track-timing-undo')).toHaveCount(0);
});

test('after a download not made for this file, a quiet check offers a fix and moves nothing until OK', async ({
  page,
}) => {
  await play(page, 'series');
  const panel = await openTrackPanel(page);
  await openTrackTab(page, 'Subtitles');
  await pressInPanel(page, panel.locator('.track-online'));
  await expect(panel.locator('.track-note', { hasText: 'Showing' })).toContainText('timed for this file');
  // Made for this exact file: no check at all.
  await pause(page, 600, 'a check would have answered by now');
  expect(await timingChecks(page)).toEqual([]);

  // Another one: checked quietly, offered, nothing moved yet.
  await pressInPanel(page, panel.locator('.track-offer', { hasText: 'Example.Release.2' }));
  const offer = panel.locator('.track-timing-offer');
  await expect(offer).toHaveText('These subtitles look 2.3 s late. Fix the timing');
  await expect(page.locator('.player-notice')).toHaveText(
    'These subtitles look 2.3 s late. The subtitle menu can fix it.'
  );
  expect((await sets(page)).filter((x) => x.startsWith('sub-delay=')).at(-1)).toBe('sub-delay=0.000');
  await pressInPanel(page, offer);
  await expect.poll(() => sets(page)).toContain('sub-delay=-2.340');
  await expect(offer).toHaveCount(0);
  await expect(panel.locator('.track-timing-undo')).toBeVisible();
});

test('the chapter list by remote: the one playing marked, OK jumps there', async ({ page }) => {
  await play(page, 'series', (p) =>
    p.evaluate(() => {
      (window as unknown as { __fakeMpv: { chapters: unknown[] } }).__fakeMpv.chapters = [
        { time: 0, title: 'Opening' },
        { time: 120, title: null },
        { time: 240, title: 'Last part' },
      ];
    })
  );
  await press(page, 'ArrowDown');
  for (let i = 0; i < 6 && (await focused(page)) !== 'Chapters'; i++) {
    await press(page, 'ArrowRight');
  }
  await expect.poll(() => focused(page)).toBe('Chapters');
  await press(page, 'Enter');
  const panel = page.locator('.chapter-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.chapter-option.active')).toContainText('Opening');
  // The ring opens on the chapter playing.
  await expect.poll(() => focused(page)).toContain('Opening');

  await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toContain('Chapter 2');
  await press(page, 'Enter');
  await expect(panel).toBeHidden();
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThanOrEqual(120);
  await expect.poll(() => focused(page)).toBe('Chapters');

  await press(page, 'Enter');
  await expect(panel.locator('.chapter-option.active')).toContainText('Chapter 2');
  await press(page, 'Escape');
  await expect(panel).toBeHidden();
});

test('no chapter list for a file without chapters', async ({ page }) => {
  await play(page, 'series');
  await press(page, 'ArrowDown');
  await expect(page.locator('.player-controls')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Chapters' })).toHaveCount(0);
  // Nor marks on the bar, nor a chapter's name while seeking.
  await expect(page.locator('.seek-chapter-mark')).toHaveCount(0);
  await press(page, 'ArrowUp');
  await expect.poll(() => page.evaluate(() => document.querySelector('.focused')?.getAttribute('aria-label'))).toBe(
    'Position'
  );
  await press(page, 'ArrowRight');
  await expect(page.locator('.seek-preview')).toBeVisible();
  await expect(page.locator('.seek-preview-chapter')).toHaveCount(0);
});

test('chapter marks on the seek bar, and the chapter’s name while seeking by keys and by mouse', async ({
  page,
}) => {
  await play(page, 'series', (p) =>
    p.evaluate(() => {
      (window as unknown as { __fakeMpv: { chapters: unknown[] } }).__fakeMpv.chapters = [
        { time: 0, title: 'Opening' },
        { time: 90, title: null },
        { time: 600, title: 'Last part' },
      ];
    })
  );
  const duration = await page.evaluate(
    () => (window as unknown as { __fakeMpv: { duration: number | null } }).__fakeMpv.duration ?? 0
  );
  expect(duration).toBeGreaterThan(900);

  // A mark where each chapter after the first starts; none at the very start.
  await press(page, 'ArrowDown');
  const marks = page.locator('.seek-chapter-mark');
  await expect(marks).toHaveCount(2);
  const left = async (i: number) => {
    const bar = await page.locator('.player-seek').boundingBox();
    const mark = await marks.nth(i).boundingBox();
    return bar && mark ? (mark.x + mark.width / 2 - bar.x) / bar.width : -1;
  };
  expect(Math.abs((await left(0)) - 90 / duration)).toBeLessThan(0.02);
  expect(Math.abs((await left(1)) - 600 / duration)).toBeLessThan(0.02);

  // Keys on the bar: the name of the chapter the seek will land in.
  await playheadTo(page, 20);
  await press(page, 'ArrowUp');
  await expect.poll(() => page.evaluate(() => document.querySelector('.focused')?.getAttribute('aria-label'))).toBe(
    'Position'
  );
  await press(page, 'ArrowRight');
  const name = page.locator('.seek-preview .seek-preview-chapter');
  await expect(name).toHaveText('Opening');
  // On, into the second chapter, which has no title of its own.
  for (let i = 0; i < 12 && (await name.textContent()) !== 'Chapter 2'; i++) {
    await press(page, 'ArrowRight');
  }
  await expect(name).toHaveText('Chapter 2');

  // The mouse over the bar: the chapter under the pointer.
  // The seek is sent, and the name goes with the picture.
  await expect(page.locator('.seek-preview')).toHaveCount(0);
  const bar = await page.locator('.player-seek').boundingBox();
  if (!bar) throw new Error('no seek bar');
  const over = (duration + 600) / 2 / duration;
  await page.mouse.move(bar.x + bar.width * over, bar.y + bar.height / 2, { steps: 4 });
  await expect(name).toHaveText('Last part');
  await page.mouse.move(bar.x + bar.width * (45 / duration), bar.y + bar.height / 2, { steps: 4 });
  await expect(name).toHaveText('Opening');
});

test('sound that will not open falls back, and says so', async ({ page }) => {
  await play(page, 'series', (p) =>
    p.evaluate(() => {
      (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv.currentAo = null;
    })
  );
  // Every fallback refused too: no sound, and what to do about it.
  await expect(page.locator('.player-notice')).toContainText('No sound', { timeout: 10_000 });
  // It floats under the top bar: Back and the title stay at the top (in the
  // player's column it pushed them down to the middle of the screen).
  expect(
    await page.locator('.player-top').evaluate((el) => el.getBoundingClientRect().top)
  ).toBeLessThan(2);

  // Next time a fallback works: it plays, through the system, and says so.
  await press(page, 'n');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E02');
  await page.evaluate(() => {
    const f = (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv;
    // The first fallback reopens the output, and then it works.
    const original = f.commands.length;
    const timer = window.setInterval(() => {
      if (f.commands.slice(original).some((c) => c.name === 'set' && c.args[0] === 'aid')) {
        f.currentAo = 'wasapi';
        window.clearInterval(timer);
      }
    }, 20);
  });
  await expect(page.locator('.player-notice')).toContainText('going through Windows instead', {
    timeout: 10_000,
  });
});

test('Back steps out of full screen before it leaves the player', async ({ page }) => {
  await play(page, 'series');
  const fullscreen = () => call<boolean>(page, '/src/player/engine.ts', 'isPictureFullscreen');
  if (await fullscreen()) {
    await press(page, 'f');
    await expect.poll(fullscreen).toBe(false);
  }
  await press(page, 'f');
  await expect.poll(fullscreen).toBe(true);
  await press(page, 'Escape');
  await expect.poll(fullscreen).toBe(false);
  await expect(page.locator('.player')).toBeAttached();
  await press(page, 'Escape');
  await expect(page.locator('.player')).toHaveCount(0);
  await expect.poll(() => focused(page)).toContain('Play');
});

test('waiting for data is said only when it lasts, and in words for what it waits on', async ({
  page,
}) => {
  await play(page, 'series');
  const wait = (percent: number | null) =>
    page.evaluate(
      (p) => (window as unknown as { __fakeMpvWait: (p: number | null) => void }).__fakeMpvWait(p),
      percent
    );
  const note = page.locator('.player-waiting');

  // A short refill, as after a seek: nothing said.
  await wait(60);
  await pause(page, 800, 'time on purpose: a short refill says nothing');
  await wait(null);
  await pause(page, 1200, 'time on purpose: a short refill says nothing');
  await expect(note).toHaveCount(0);

  // A real wait: said, with how far the refill is, and gone when it plays on.
  await wait(40);
  await expect(note).toHaveText('Waiting for the drive to read more of the film — 40 %');
  await wait(null);
  await expect(note).toHaveCount(0);
});

test('Still watching? after three episodes rolled on untouched, answered by remote', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await play(page, 'series');
  const card = page.locator('.up-next');
  const toEnd = () =>
    page.evaluate(() => {
      const f = (window as unknown as { __fakeMpv: { position: number; duration: number } })
        .__fakeMpv;
      f.position = f.duration - 0.1;
    });

  // Three episodes roll on by themselves, nobody pressing anything.
  for (const next of ['S01E02', 'S01E03', 'S01E04']) {
    await toEnd();
    await expect(card).toContainText('Play now');
    await expect.poll(async () => (await mpv(page)).path, { timeout: 20_000 }).toContain(next);
    await expect(card).toHaveCount(0);
  }

  // The fourth end asks, and counts nothing down.
  await toEnd();
  await expect(card).toContainText('Still watching?');
  await expect(card).toContainText('Back to library');
  await expect(card).not.toContainText('Play now');
  await pause(page, 3000, 'time on purpose: the card asks and counts nothing down');
  expect((await mpv(page)).path).toContain('S01E04');
  // The one that finished counts as watched; the next one is untouched.
  await expect
    .poll(() => call<{ completed: boolean }>(page, '/src/player/api.ts', 'getProgress', 104))
    .toMatchObject({ completed: true });

  // Answered by remote: Up brings the ring to the card, OK on Play next.
  await readIt(page);
  await press(page, 'ArrowUp');
  for (let i = 0; i < 4 && !(await focused(page))?.includes('Play next'); i++) {
    await press(page, (await focused(page)) === 'Back to library' ? 'ArrowLeft' : 'ArrowUp');
  }
  await expect.poll(() => focused(page)).toContain('Play next');
  await press(page, 'Enter');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E05');
  await expect(card).toHaveCount(0);
});

test('a show’s chosen version carries to its next episode', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kinemaMockEpisodeVersions', '1'));
  // The 720p copy chosen for the saga (title 3), as its Version list does.
  const choose = async (p: Page) => {
    const key = await p.evaluate(async (m) => {
      const v = await import(/* @vite-ignore */ m);
      const first = (await v.titleVersions(3)).filter(
        (f: { episode: number | null }) => f.episode === 1
      );
      const named = await v.readVersions(first);
      const small = named.find((n: { height: number }) => n.height === 720);
      await v.chooseVersion(3, small.path, small.key);
      return small.key as string;
    }, '/src/library/versions.ts');
    expect(key).toContain('720p');
  };
  await play(page, 'saga', choose);

  // Next episode, by key: the 720p copy of S01E02, not the file listed first.
  await press(page, 'n');
  await expect.poll(async () => (await mpv(page)).path).toContain('S01E02.720p');
});

test('the seek bar shows what is loaded ahead, steadily, and only what the player says', async ({
  page,
}) => {
  await play(page, 'film');
  const bar = page.locator('input.player-seek');
  const read = () =>
    bar.evaluate((el) => ({
      played: parseFloat((el as HTMLElement).style.getPropertyValue('--played')),
      loaded: parseFloat((el as HTMLElement).style.getPropertyValue('--loaded')),
      said: el.getAttribute('data-loaded'),
      duration: (window as unknown as { __fakeMpv: { duration: number } }).__fakeMpv.duration,
      position: (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv.position,
    }));

  await press(page, 'ArrowDown');
  await expect(osdFocused(page)).toBeAttached();
  // A minute ahead (the fake player's demuxer cache), drawn past the play head.
  await expect.poll(async () => (await read()).said).not.toBeNull();
  const first = await read();
  expect(first.loaded).toBeGreaterThan(first.played);
  expect(first.loaded).toBeCloseTo(((first.position + 60) / first.duration) * 100, 0);

  // A local file that loads at once: the band never blinks off between reads.
  for (let i = 0; i < 15; i++) {
    const r = await read();
    expect(r.said).not.toBeNull();
    expect(r.loaded).toBeGreaterThan(r.played);
    await pause(page, 200, 'sampling across several one-second reads');
  }

  // Loaded to the end: the band reaches the end of the bar.
  await page.evaluate(() => {
    (window as unknown as { __fakeMpv: { cacheAhead: number } }).__fakeMpv.cacheAhead = 1e6;
  });
  await expect.poll(async () => (await read()).loaded).toBe(100);
});

test('a player that says nothing about loading draws no loaded band', async ({ page }) => {
  await play(page, 'film', async (p) => {
    await p.evaluate(() => {
      (window as unknown as { __fakeMpv: { cacheAhead: number | null } }).__fakeMpv.cacheAhead = null;
    });
  });
  await press(page, 'ArrowDown');
  await expect(osdFocused(page)).toBeAttached();
  await pause(page, 2500, 'two reads of the loaded part');
  const r = await page.locator('input.player-seek').evaluate((el) => ({
    played: (el as HTMLElement).style.getPropertyValue('--played'),
    loaded: (el as HTMLElement).style.getPropertyValue('--loaded'),
    said: el.getAttribute('data-loaded'),
  }));
  expect(r.said).toBeNull();
  expect(r.loaded).toBe(r.played);
});

test('the stats panel graphs bitrate and HDR brightness while open, and asks mpv nothing once closed', async ({
  page,
}) => {
  // An HDR10 film tone mapped, as mpv describes one: a bitrate, sound, and the
  // picture's measured peak and average (video-out-params, PQ).
  await play(page, 'film', async (p) => {
    await p.evaluate(() => {
      (window as unknown as { __fakeMpv: { extra: Record<string, unknown> } }).__fakeMpv.extra = {
        'video-params/gamma': 'pq',
        'video-target-params/gamma': 'gamma2.2',
        // As the real mpv reads it: text, since it can also be `auto`.
        'hdr-compute-peak': 'yes',
        'video-bitrate': 24_000_000,
        'audio-bitrate': 640_000,
        'video-out-params/max-pq-y': 0.75,
        'video-out-params/avg-pq-y': 0.5,
      };
    });
  });
  await press(page, 'i');
  // The bitrate is on the Network tab (its number moves: a TrueHD film has
  // Sound objects before it), the brightness on Picture & HDR (3), once the
  // first read has made the tabs.
  const network = page.locator('.sw-tab', { hasText: 'Network' });
  await expect(network).toBeVisible();
  await press(page, ((await network.textContent()) ?? '').replace(/\D/g, ''));
  const graphs = page.locator('.stats-panel .stats-graphs');
  await expect(graphs).toBeVisible();
  const bitrate = graphs.locator('[data-graph="bitrate"]');
  await expect(bitrate.locator('path.line-video')).toHaveAttribute('d', /^M/);
  await expect(bitrate.locator('path.line-total')).toHaveAttribute('d', /^M/);
  await expect(bitrate).toContainText('Video 24.00 Mb/s');
  await expect(bitrate).toContainText('Video + sound 24.64 Mb/s');
  await press(page, '3');
  const brightness = graphs.locator('[data-graph="brightness"]');
  await expect(brightness.locator('path.line-peak')).toHaveAttribute('d', /^M/);
  await expect(brightness).toContainText(/Picture peak \d+ nits/);
  await expect(brightness).toContainText('measured from the picture by mpv');
  // Against the screen's peak, as the equipment check read it (the mock's TV: 800 nits).
  await expect(brightness.locator('path.stats-graph-ref')).toHaveAttribute('d', /^M/);
  await expect(brightness).toContainText('Screen’s peak 800 nits');
  // No scene metadata in this film: no Dolby Vision or HDR10+ line.
  await expect(brightness.locator('path.line-dv, path.line-hdr10plus')).toHaveCount(0);

  // Closed: nothing samples. The count of reads stands still.
  await press(page, 'i');
  await press(page, 'i');
  await expect(page.locator('.stats-panel')).toHaveCount(0);
  const reads = () =>
    page.evaluate(
      () =>
        (window as unknown as { __fakeMpv: { reads: Record<string, number> } }).__fakeMpv.reads[
          'video-out-params/max-pq-y'
        ] ?? 0
    );
  const before = await reads();
  expect(before).toBeGreaterThan(0);
  await pause(page, 2500, 'two of the panel’s refreshes, had it still been reading');
  expect(await reads()).toBe(before);

  // An SDR film: no brightness graph, and the panel says why.
  await page.evaluate(() => {
    const f = (window as unknown as { __fakeMpv: { extra: Record<string, unknown> } }).__fakeMpv;
    f.extra = { ...f.extra, 'video-params/gamma': 'bt.1886' };
  });
  await press(page, 'i');
  await expect(graphs.locator('[data-graph="brightness"]')).toContainText('this film is SDR');
  await expect(graphs.locator('[data-graph="brightness"] svg')).toHaveCount(0);
  // Left compact (`i` once more): Playback details still takes the ring in.
  await press(page, 'i');
  await expect(page.locator('.stats-panel.compact')).toBeVisible();

  // Opened from Audio & subtitles the ring is in the panel: Down reaches the
  // tab's groups, and the graphs are the last of them, to the right.
  const panel = await openTrackPanel(page);
  await openTrackTab(page, 'More');
  await pressInPanel(page, panel.locator('.track-option', { hasText: 'Playback details' }));
  await expect(graphs).toBeVisible();
  for (let i = 0; i < 20 && !(await graphs.evaluate((el) => el.classList.contains('focused'))); i++) {
    const inBody = await page.locator('.sw-body .focused').count();
    await press(page, inBody ? 'ArrowRight' : 'ArrowDown');
  }
  await expect(graphs).toHaveClass(/focused/);
});

/*
 * mpv writes a path its own way: one of 260 characters or more with `\\?\` in
 * front, `C:Film.mkv` and `C:\/Film.mkv` as `C:\Film.mkv`. The film played, but Skrin did not know
 * it as its own: both times `--:--`, no seeking (GitHub #85, #88).
 */
for (const writing of ['long', 'drive', 'first-start']) {
  test(`times and seeking, whatever way the library's path is written (${writing})`, async ({ page }) => {
    await page.addInitScript((w) => localStorage.setItem('kinemaMockWriting', w), writing);
    await play(page, 'series');
    await expect.poll(async () => (await mpv(page)).path).toContain('S01E01');
    const times = page.locator('.player-time');
    await expect(times.last()).toHaveText('25:00');
    await expect(times.first()).toHaveText(/^0:\d\d$/);

    // The seek bar by mouse, and a skip by key.
    await page.mouse.move(400, 300);
    await page.locator('.player input[type="range"]').click();
    await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(600);
    await expect(times.first()).toHaveText(/^1\d:\d\d$/);
    const before = (await mpv(page)).position;
    await press(page, 'ArrowLeft');
    await expect.poll(async () => (await mpv(page)).position).toBeLessThan(before);

    // Next twice at once: the times are the third episode's, not the second's.
    await page.keyboard.press('n');
    await page.keyboard.press('n');
    await expect.poll(async () => (await mpv(page)).path).toContain('S01E03');
    await expect(times.first()).toHaveText(/^0:\d\d$/);
    await expect(times.last()).toHaveText('24:00');
  });
}
