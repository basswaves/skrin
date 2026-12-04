/**
 * A YouTube trailer in Skrin (TrailerOverlay.tsx, trailer.ts): YouTube's
 * embed in the overlay, driven by keys alone — OK pauses, the arrows seek,
 * Down reaches the buttons, Back closes and the ring goes home — and any error
 * YouTube reports sends the trailer to the browser instead.
 * YouTube itself is stubbed: a page at the embed's address that answers the
 * IFrame API's messages as YouTube's player does and keeps what it was told.
 */
import { expect, test, type Frame, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { focused, press, tvMode } from './kb';

const KEY = 'M7lc1UVf-VE';
const WATCH = `https://www.youtube.com/watch?v=${KEY}`;

/** YouTube's player, as far as the overlay can tell: ready and playing at 30 s, or an error. */
function stub(error: number | null): string {
  // YouTube's full-screen button, as its player has one: full screen on a click.
  return `<!doctype html><body style="background:#123">
<button id="fs" style="position:fixed;right:0;bottom:0"
  onclick="document.documentElement.requestFullscreen().then(() => (window.full = 'yes'), (e) => (window.full = String(e)))">Full screen</button>
<script>
window.told = [];
window.started = false;
const post = (m) => parent.postMessage(JSON.stringify({ ...m, channel: 'widget', id: 1 }), '*');
addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.event === 'listening' && !window.started) {
    window.started = true;
    ${
      error === null
        ? `post({ event: 'onReady', info: null });
    post({ event: 'infoDelivery', info: { playerState: 1, currentTime: 30 } });`
        : `post({ event: 'onError', info: ${error} });`
    }
  } else if (m.event === 'command' && m.func !== 'addEventListener') {
    window.told.push(m.func + (m.args.length ? ' ' + m.args[0] : ''));
    if (m.func === 'pauseVideo') post({ event: 'onStateChange', info: 2 });
    if (m.func === 'playVideo') post({ event: 'onStateChange', info: 1 });
  }
});
</script></body>`;
}

async function open(page: Page, error: number | null): Promise<void> {
  await page.route('https://www.youtube-nocookie.com/embed/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: stub(error) })
  );
  await page.addInitScript(() => {
    localStorage.removeItem('kinemaMockSystem');
    localStorage.setItem('kinemaMockTrailer', '1');
  });
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await page.getByRole('button', { name: 'Movies' }).first().click();
  await page.locator('.search .card', { hasText: 'Example Film' }).click();
  await expect(page.locator('.detail h1')).toHaveText('Example Film');
  await expect.poll(() => focused(page)).toMatch(/Play/);
  for (let i = 0; i < 8 && (await focused(page)) !== '▶ Trailer'; i++) await press(page, 'ArrowRight');
  expect(await focused(page)).toBe('▶ Trailer');
  await press(page, 'Enter');
}

const opened = (page: Page) =>
  page.evaluate(() => (window as unknown as { __kinemaMock: { openedLinks: string[] } }).__kinemaMock.openedLinks);

/** Async, so a frame not attached yet is a rejection a poll can wait out, not a throw. */
async function player(page: Page): Promise<Frame> {
  const frame = page.frames().find((f) => f.url().startsWith('https://www.youtube-nocookie.com/embed/'));
  if (!frame) throw new Error('no embed frame');
  return frame;
}

const told = async (page: Page) => (await player(page)).evaluate(() => (window as unknown as { told: string[] }).told);

test('a trailer plays in the overlay, answers the remote, and Back closes it', async ({ page }) => {
  await open(page, null);
  const frame = page.locator('.trailer iframe');
  await expect(frame).toHaveAttribute('src', new RegExp(`^https://www\\.youtube-nocookie\\.com/embed/${KEY}\\?enablejsapi=1`));
  await expect(frame).toHaveAttribute('tabindex', '-1');
  await expect(page.locator('.trailer-screen')).toHaveClass(/focused/);

  // OK pauses and plays; the arrows seek ten seconds from where it is.
  // The frame drawn and its player started (it says it plays), told nothing
  // yet: an OK before that would be a play, not a pause.
  await expect
    .poll(() =>
      player(page)
        .then((f) => f.evaluate(() => (window as unknown as { started: boolean }).started))
        .catch(() => false)
    )
    .toBe(true);
  expect(await told(page)).toEqual([]);
  // Its messages cross from the frame's process: let the page take them in
  // (the overlay learns it plays) before the OK below.
  await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
  await press(page, 'Enter');
  await expect(page.locator('.trailer-keys')).toContainText('Paused');
  await press(page, 'Enter');
  await press(page, 'ArrowRight');
  await press(page, 'ArrowLeft');
  await press(page, 'ArrowLeft');
  await expect.poll(() => told(page)).toEqual(['pauseVideo', 'playVideo', 'seekTo 40', 'seekTo 30', 'seekTo 20']);
  await expect(page.locator('.trailer-keys')).not.toContainText('Paused');

  // Down to the buttons, Up back to the picture: the ring never enters YouTube's page.
  await press(page, 'ArrowDown');
  expect(await focused(page)).toMatch(/Open on YouTube|Close/);
  await press(page, 'ArrowUp');
  await expect(page.locator('.trailer-screen')).toHaveClass(/focused/);

  // Back closes; the ring is back on the button that opened it, nothing went to the browser.
  await press(page, 'Escape');
  await expect(page.locator('.trailer')).toHaveCount(0);
  await expect(page.locator('.detail h1')).toHaveText('Example Film');
  expect(await focused(page)).toBe('▶ Trailer');
  expect(await opened(page)).toEqual([]);
});

test('a click in YouTube’s player does not keep the keyboard', async ({ page }) => {
  await open(page, null);
  await expect(page.locator('.trailer-screen')).toHaveClass(/focused/);
  await page.locator('.trailer iframe').click();
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('IFRAME');
  await press(page, 'Escape');
  await expect(page.locator('.trailer')).toHaveCount(0);
});

test('YouTube’s full-screen button fills the screen, and Back leaves it before closing', async ({
  page,
}) => {
  // A tester: the button did nothing — the frame was never allowed full screen.
  await open(page, null);
  const inFrame = async () => (await player(page)).evaluate(() => (window as unknown as { full?: string }).full);
  const windowFull = () =>
    page.evaluate(() =>
      (
        window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string) => Promise<boolean> } }
      ).__TAURI_INTERNALS__.invoke('plugin:window|is_fullscreen')
    );
  await expect.poll(() => player(page).then(() => true).catch(() => false)).toBe(true);
  await (await player(page)).locator('#fs').click();
  await expect.poll(inFrame).toBe('yes');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.tagName)).toBe('IFRAME');
  // Skrin's window with it: a frame full screen fills only the window.
  await expect.poll(windowFull).toBe(true);

  // Back leaves full screen, window and all; the trailer stays.
  await press(page, 'Escape');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  await expect.poll(windowFull).toBe(false);
  await expect(page.locator('.trailer')).toHaveCount(1);
  await press(page, 'Escape');
  await expect(page.locator('.trailer')).toHaveCount(0);
});

/**
 * TV mode (owner, 2026-12-04): a page's full screen makes Tauri change the
 * window's, and on the way out it took a TV-mode window out of full screen
 * for a moment (docs/GOTCHAS.md). So in TV mode YouTube's own button is
 * hidden (fs=0, the frame not allowed full screen) and Skrin's own makes the
 * picture as large as the window: Full screen by remote, F, Back smaller
 * first, then closed — and the window full screen throughout. A film started
 * from a window knocked out of full screen fills the screen again.
 */
test('in TV mode a trailer has Skrin’s own full screen, and the window never leaves full screen', async ({
  page,
}) => {
  const invoke = (cmd: string, args?: Record<string, unknown>) =>
    page.evaluate(
      ([c, a]) =>
        (
          window as unknown as {
            __TAURI_INTERNALS__: { invoke: (c: string, a?: unknown) => Promise<unknown> };
          }
        ).__TAURI_INTERNALS__.invoke(c as string, a),
      [cmd, args] as const
    );
  // The trailer opened again once TV mode is on, as it would be on a TV.
  await open(page, null);
  await press(page, 'Escape');
  await expect(page.locator('.trailer')).toHaveCount(0);
  await tvMode(page);
  await expect.poll(() => invoke('plugin:window|is_fullscreen')).toBe(true);
  await expect.poll(() => focused(page)).toBe('▶ Trailer');
  await press(page, 'Enter');
  // Every change of the window's full screen, from here on.
  await page.evaluate(() => {
    const w = window as unknown as {
      __left?: number;
      __TAURI_INTERNALS__: { invoke: (c: string) => Promise<unknown> };
    };
    w.__left = 0;
    setInterval(() => {
      void w.__TAURI_INTERNALS__.invoke('plugin:window|is_fullscreen').then((f) => {
        if (f !== true) w.__left = (w.__left ?? 0) + 1;
      });
    }, 50);
  });
  const frame = page.locator('.trailer iframe');
  await expect(frame).toHaveAttribute('src', /[?&]fs=0/);
  expect(await frame.getAttribute('allow')).not.toContain('fullscreen');

  await press(page, 'ArrowDown');
  for (let i = 0; i < 4 && (await focused(page)) !== 'Full screen'; i++) await press(page, 'ArrowLeft');
  expect(await focused(page)).toBe('Full screen');
  await press(page, 'Enter');
  await expect(page.locator('.trailer.filled')).toHaveCount(1);
  const box = await page.locator('.trailer-screen').boundingBox();
  const view = page.viewportSize();
  expect(box && view && box.height / view.height).toBeGreaterThan(0.85);
  expect(await focused(page)).toBe('Smaller');

  // F, as in the player; Back makes it smaller before it closes.
  await press(page, 'f');
  await expect(page.locator('.trailer.filled')).toHaveCount(0);
  await press(page, 'f');
  await expect(page.locator('.trailer.filled')).toHaveCount(1);
  await press(page, 'Escape');
  await expect(page.locator('.trailer.filled')).toHaveCount(0);
  await expect(page.locator('.trailer')).toHaveCount(1);
  await press(page, 'Escape');
  await expect(page.locator('.trailer')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __left?: number }).__left)).toBe(0);

  // A film started from a window knocked out of full screen fills it again.
  await invoke('plugin:window|set_fullscreen', { value: false });
  for (let i = 0; i < 8 && !/Play/.test((await focused(page)) ?? ''); i++) await press(page, 'ArrowLeft');
  await press(page, 'Enter');
  await expect(page.locator('.player')).toHaveCount(1);
  await expect.poll(() => invoke('plugin:window|is_fullscreen')).toBe(true);
});

test('outside TV mode the trailer keeps YouTube’s own full screen and no button of Skrin’s', async ({ page }) => {
  await open(page, null);
  const frame = page.locator('.trailer iframe');
  await expect(frame).not.toHaveAttribute('src', /[?&]fs=0/);
  expect(await frame.getAttribute('allow')).toContain('fullscreen');
  await expect(page.locator('.trailer button', { hasText: 'Full screen' })).toHaveCount(0);
});

test('the mouse has the same: Close, and Open on YouTube', async ({ page }) => {
  await open(page, null);
  await page.locator('.trailer button', { hasText: 'Open on YouTube' }).click();
  await expect.poll(() => opened(page)).toEqual([WATCH]);
  await page.locator('.trailer button', { hasText: 'Close' }).click();
  await expect(page.locator('.trailer')).toHaveCount(0);
});

for (const code of [150, 153]) {
  test(`YouTube's error ${code} sends the trailer to the browser`, async ({ page }) => {
    await open(page, code);
    await expect(page.locator('.trailer')).toHaveCount(0);
    await expect.poll(() => opened(page)).toEqual([WATCH]);
    await expect(page.locator('.detail h1')).toHaveText('Example Film');
  });
}

// Linux: the page comes from `tauri://`, so the embed sits behind the small page
// the core serves on this computer (trailer_relay.rs, the real page is read from
// its source here). The overlay talks to that page, which passes messages on.
test.describe('behind the core’s own page (Linux)', () => {
  const RELAY = 'http://127.0.0.1:47124/';
  const relayPage = (): string => {
    const rust = readFileSync('src-tauri/src/trailer_relay.rs', 'utf8');
    const m = rust.match(/const PAGE: &str = r#"([\s\S]*?)"#;/);
    if (!m) throw new Error('trailer_relay.rs: no PAGE');
    return m[1];
  };

  async function openLinux(page: Page, error: number | null): Promise<void> {
    await page.route(`${RELAY}**`, (route) => route.fulfill({ contentType: 'text/html', body: relayPage() }));
    await page.addInitScript(() => localStorage.setItem('kinemaMockPageScheme', 'tauri:'));
    await open(page, error);
  }

  test('plays, answers the remote, and Back closes it', async ({ page }) => {
    await openLinux(page, null);
    await expect(page.locator('.trailer iframe')).toHaveAttribute('src', `${RELAY}?k=${KEY}`);
    await expect(page.locator('.trailer-screen')).toHaveClass(/focused/);
    await expect
      .poll(() => page.frames().some((f) => f.url().startsWith('https://www.youtube-nocookie.com/embed/')))
      .toBe(true);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
    await press(page, 'Enter');
    await expect(page.locator('.trailer-keys')).toContainText('Paused');
    await press(page, 'Enter');
    await expect.poll(() => told(page)).toEqual(['pauseVideo', 'playVideo']);
    await press(page, 'Escape');
    await expect(page.locator('.trailer')).toHaveCount(0);
    expect(await opened(page)).toEqual([]);
  });

  test('YouTube’s error 153 still sends the trailer to the browser', async ({ page }) => {
    await openLinux(page, 153);
    await expect(page.locator('.trailer')).toHaveCount(0);
    await expect.poll(() => opened(page)).toEqual([WATCH]);
  });

  test('a page that cannot start sends the trailer to the browser', async ({ page }) => {
    await page.route(`${RELAY}**`, (route) => route.abort());
    await page.addInitScript(() => localStorage.setItem('kinemaMockPageScheme', 'tauri:'));
    await open(page, null);
    await expect.poll(() => opened(page), { timeout: 15000 }).toEqual([WATCH]);
    await expect(page.locator('.trailer')).toHaveCount(0);
  });
});
