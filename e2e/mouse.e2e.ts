/**
 * The player by mouse: everything a desk with a mouse does while watching —
 * moving to bring the controls up, clicking the film to pause, double
 * clicking for full screen, the buttons, dragging the seek bar, the wheel on
 * the volume, and Back.
 *
 * Kept apart from player.e2e.ts on purpose: there the mouse is never touched,
 * because one stray hover repairs focus and hides a remote's failure
 * (CONTRIBUTING, "Two failure modes"). Here it is the point.
 *
 * Against `dev:mock`'s fake mpv, so this is the page's side on Windows'
 * terms. On Linux the same page gets the mouse from mpv's own window
 * (pageMouse.ts); `scripts/headless-selftest.sh` checks that path with mpv's
 * own mouse commands in a windowless Sway (CONTRIBUTING).
 */
import { expect, test, type Page } from '@playwright/test';
import { pause } from './kb';

interface FakeMpv {
  paused: boolean;
  position: number;
  duration: number | null;
  volume: number;
  boostDb?: number | null;
}

function mpv(page: Page): Promise<FakeMpv> {
  return page.evaluate(() => {
    const f = (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv;
    const volume = f.boostDb == null ? f.volume : Math.round(f.volume * 10 ** (f.boostDb / 60));
    return { paused: f.paused, position: f.position, duration: f.duration, volume };
  });
}

function fullscreen(page: Page): Promise<boolean> {
  return page.evaluate(async (module) => {
    const engine = await import(/* @vite-ignore */ module);
    return (engine.isPictureFullscreen as () => Promise<boolean>)();
  }, '/src/player/engine.ts');
}

/** Open Home and start the hero's film with the keyboard, as player.e2e.ts does. */
async function play(page: Page): Promise<void> {
  // A day whose hero is a film (player.e2e.ts, DAYS).
  await page.clock.setFixedTime(new Date('2026-10-02T12:00:00'));
  await page.addInitScript(() => localStorage.removeItem('kinemaMockSystem'));
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => document.querySelector('.focused')?.textContent ?? '')).toContain('Play');
  await page.keyboard.press('Enter');
  await expect(page.locator('.player')).toBeAttached();
  await page.clock.setSystemTime(new Date('2026-10-02T12:00:00'));
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(0.5);
}

/** A point on the film, clear of every control. */
async function onTheFilm(page: Page): Promise<{ x: number; y: number }> {
  const size = page.viewportSize() ?? { width: 1280, height: 720 };
  return { x: size.width / 2, y: size.height * 0.4 };
}

test('the player by mouse: controls, pause, full screen, seek bar, volume and Back', async ({ page }) => {
  await play(page);
  const film = await onTheFilm(page);

  // Left alone, the controls step aside; moving the mouse brings them back.
  await expect(page.locator('.player.osd-hidden')).toBeAttached({ timeout: 10_000 });
  await page.mouse.move(film.x, film.y);
  await expect(page.locator('.player.osd-hidden')).toHaveCount(0);

  // A click on the film pauses (after a short wait for a second click, so
  // not at once), and another plays.
  await page.mouse.click(film.x, film.y);
  await expect.poll(async () => (await mpv(page)).paused).toBe(true);
  await page.mouse.click(film.x, film.y);
  await expect.poll(async () => (await mpv(page)).paused).toBe(false);

  // A double click on the film switches full screen, and back. Going full
  // screen pauses while the screen is matched to the film, which waits for
  // the picture's details: given here, as a real mpv has them.
  await page.evaluate(() => {
    const f = window as unknown as { __fakeMpv: { extra: Record<string, unknown> } };
    Object.assign(f.__fakeMpv.extra, {
      'video-params/gamma': 'bt.1886',
      'video-params/w': 3840,
      'video-params/h': 2160,
      'container-fps': 23.976,
    });
  });
  // GitHub #24: a double click only switches full screen, and never pauses,
  // not even for a moment. Sample the pause state through each double click
  // and past the single-click wait.
  const watchPause = () =>
    page.evaluate(() => {
      const f = (window as unknown as { __fakeMpv: { paused: boolean } }).__fakeMpv;
      const w = window as unknown as { __everPaused: boolean; __pauseWatch?: number };
      w.__everPaused = false;
      window.clearInterval(w.__pauseWatch);
      w.__pauseWatch = window.setInterval(() => {
        if (f.paused) w.__everPaused = true;
      }, 5);
    });
  const everPaused = () =>
    page.evaluate(() => (window as unknown as { __everPaused: boolean }).__everPaused);
  const before = await fullscreen(page);
  await watchPause();
  await page.mouse.dblclick(film.x, film.y);
  await expect.poll(() => fullscreen(page)).toBe(!before);
  await pause(page, 600, 'past the single-click wait');
  expect(await everPaused()).toBe(false);
  await watchPause();
  await page.mouse.dblclick(film.x, film.y);
  await expect.poll(() => fullscreen(page)).toBe(before);
  await pause(page, 600, 'past the single-click wait');
  expect(await everPaused()).toBe(false);
  expect((await mpv(page)).paused).toBe(false);

  // The Pause button, by its name.
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect.poll(async () => (await mpv(page)).paused).toBe(true);

  // Dragging the seek bar to three quarters seeks there when it is let go.
  const bar = await page.locator('.player-seek').boundingBox();
  if (!bar) throw new Error('no seek bar');
  const y = bar.y + bar.height / 2;
  await page.mouse.move(bar.x + 4, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(bar.x + 4 + ((bar.width * 0.75 - 4) * i) / 10, y);
  await page.mouse.up();
  const { duration } = await mpv(page);
  if (!duration) throw new Error('no duration');
  await expect.poll(async () => (await mpv(page)).position / duration).toBeGreaterThan(0.7);
  expect((await mpv(page)).position / duration).toBeLessThan(0.8);

  // The wheel over the volume turns it down, and up again.
  const volume = page.locator('.volume-control');
  await volume.hover();
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await mpv(page)).volume).toBeLessThan(100);
  const lower = (await mpv(page)).volume;
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await mpv(page)).volume).toBeGreaterThan(lower);

  // The wheel over the film is the volume too (GitHub #11): two notches down,
  // two steps, not one.
  const level = (await mpv(page)).volume;
  // Back at 100%, where the volume rests before going on (volume.ts stepVolume).
  await pause(page, 800, 'past the rest at 100%');
  await page.mouse.move(film.x, film.y);
  await page.mouse.wheel(0, 100);
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await mpv(page)).volume).toBe(level - 10);

  // Back leaves the player.
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('.player')).toHaveCount(0);
});

/** The screen's switches and restores so far (mockBackend.ts). */
const screenLog = (page: Page) =>
  page.evaluate(() => (window as unknown as { __kinemaMock: { screenLog: string[] } }).__kinemaMock.screenLog);

test('display switching on: a double click goes full screen and switches, another leaves and puts the screen back', async ({
  page,
}) => {
  // The owner: a double click did not leave full screen with switching on.
  // Outside TV mode nothing should differ from switching off.
  await play(page);
  await page.evaluate(() => {
    const m = window as unknown as {
      __kinemaMock: { settings: Map<string, string> };
      __fakeMpv: { extra: Record<string, unknown> };
    };
    m.__kinemaMock.settings.set('display_switch_refresh', 'on');
    Object.assign(m.__fakeMpv.extra, {
      'video-params/gamma': 'bt.1886',
      'video-params/w': 3840,
      'video-params/h': 2160,
      'container-fps': 23.976,
    });
  });
  const film = await onTheFilm(page);
  expect(await fullscreen(page)).toBe(false);

  await page.mouse.dblclick(film.x, film.y);
  await expect.poll(() => fullscreen(page)).toBe(true);
  await expect.poll(() => screenLog(page)).toEqual(['switch 3840x2160@23']);
  // Played on after the switch.
  await expect.poll(async () => (await mpv(page)).paused, { timeout: 10_000 }).toBe(false);

  await page.mouse.dblclick(film.x, film.y);
  await expect.poll(() => fullscreen(page)).toBe(false);
  await expect.poll(() => screenLog(page)).toEqual(['switch 3840x2160@23', 'restore']);
  await pause(page, 600, 'past the single-click wait');
  expect((await mpv(page)).paused).toBe(false);

  // And again, the same way: nothing about the first round sticks.
  await page.mouse.dblclick(film.x, film.y);
  await expect.poll(() => fullscreen(page)).toBe(true);
  await expect.poll(() => screenLog(page)).toHaveLength(3);
  await page.mouse.dblclick(film.x, film.y);
  await expect.poll(() => fullscreen(page)).toBe(false);
  await expect.poll(() => screenLog(page)).toHaveLength(4);

  // Out again before the switch is made: the screen is not left switched
  // under a window that is no longer full screen.
  await page.mouse.dblclick(film.x, film.y);
  await page.mouse.dblclick(film.x, film.y);
  await expect.poll(() => fullscreen(page)).toBe(false);
  await pause(page, 3000, 'time on purpose: past where a late switch would land');
  const log = await screenLog(page);
  expect(log[log.length - 1]).toBe('restore');
  expect(await fullscreen(page)).toBe(false);
});

for (const kind of ['resolution', 'HDR'] as const) {
  test(`display switching on (${kind}): a double click goes full screen and switches, another leaves and puts the screen back`, async ({
    page,
  }) => {
    await play(page);
    await page.evaluate((k) => {
      const m = window as unknown as {
        __kinemaMock: { settings: Map<string, string> };
        __fakeMpv: { extra: Record<string, unknown> };
      };
      // Resolution: a 1080p film on the 4K desktop, matched. HDR: a 4K HDR film
      // on the same mode with HDR off — the switch is HDR alone.
      if (k === 'resolution') m.__kinemaMock.settings.set('display_switch_resolution', 'match');
      else m.__kinemaMock.settings.set('display_switch_hdr', 'on');
      Object.assign(m.__fakeMpv.extra, {
        'video-params/gamma': k === 'HDR' ? 'pq' : 'bt.1886',
        'video-params/w': k === 'HDR' ? 3840 : 1920,
        'video-params/h': k === 'HDR' ? 2160 : 1080,
        'container-fps': 60,
      });
    }, kind);
    const film = await onTheFilm(page);
    const expected = kind === 'HDR' ? 'switch 3840x2160@60 hdr' : 'switch 1920x1080@60';

    for (let round = 0; round < 2; round++) {
      await page.mouse.dblclick(film.x, film.y);
      await expect.poll(() => fullscreen(page)).toBe(true);
      await expect.poll(async () => (await screenLog(page)).at(-1)).toBe(expected);
      await expect.poll(async () => (await mpv(page)).paused, { timeout: 10_000 }).toBe(false);
      await page.mouse.dblclick(film.x, film.y);
      await expect.poll(() => fullscreen(page)).toBe(false);
      await expect.poll(async () => (await screenLog(page)).at(-1)).toBe('restore');
    }
    expect(await screenLog(page)).toEqual([expected, 'restore', expected, 'restore']);
    await pause(page, 600, 'past the single-click wait');
    expect((await mpv(page)).paused).toBe(false);
  });
}

test('TV mode: a double click on the picture stays full screen and says so, briefly', async ({ page }) => {
  await play(page);
  await page.evaluate(async () => {
    const path = '/src/ui/tv.ts';
    const tv = await import(/* @vite-ignore */ path);
    await tv.setTvMode(true);
  });
  await expect.poll(() => fullscreen(page)).toBe(true);
  const film = await onTheFilm(page);
  await page.mouse.dblclick(film.x, film.y);
  const notice = page.locator('.player-notice', { hasText: 'Full screen in TV mode' });
  await expect(notice).toBeVisible();
  await pause(page, 600, 'past where leaving full screen would have landed');
  expect(await fullscreen(page)).toBe(true);
  // About two seconds, then gone on its own.
  await expect(notice).toHaveCount(0, { timeout: 4000 });
  expect(await fullscreen(page)).toBe(true);
});

test('Android: Skrin’s own folder browser by mouse', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 });
  await page.addInitScript(() => {
    localStorage.setItem('kinemaMockSystem', 'android');
    localStorage.setItem('kinemaMockEmpty', '1');
  });
  await page.goto('/');
  const browser = page.locator('.folder-browser');
  const where = page.locator('.folder-where');

  await page.getByRole('button', { name: 'Add TV folder' }).click();
  await expect(browser.locator('h2')).toHaveText('Choose your TV folder');
  await browser.getByRole('button', { name: /USB drive/ }).first().click();
  await browser.getByRole('button', { name: 'TV', exact: true }).click();
  await browser.getByRole('button', { name: 'Example Show' }).click();
  await expect(where).toHaveText('USB drive › TV › Example Show');
  // Up a folder is the mouse's Back.
  await browser.getByRole('button', { name: 'Up a folder' }).click();
  await expect(where).toHaveText('USB drive › TV');
  await browser.getByRole('button', { name: 'Use this folder' }).click();
  await expect(browser).toHaveCount(0);
  await expect(page.locator('.root-path')).toHaveText('/storage/1A2B-3C4D/TV');

  // Cancel, and a click beside the panel, both close without choosing.
  await page.getByRole('button', { name: 'Add movies folder' }).click();
  await browser.getByRole('button', { name: 'Cancel' }).click();
  await expect(browser).toHaveCount(0);
  await page.getByRole('button', { name: 'Add movies folder' }).click();
  await page.mouse.click(5, 5);
  await expect(browser).toHaveCount(0);
  await expect(page.locator('.first-run-roots li')).toHaveCount(1);
});

test('Android: a network drive by mouse, signed in to with clicks and typing', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 });
  await page.addInitScript(() => {
    localStorage.setItem('kinemaMockSystem', 'android');
    localStorage.setItem('kinemaMockEmpty', '1');
  });
  await page.goto('/');
  const browser = page.locator('.folder-browser');
  const where = page.locator('.folder-where');

  await page.getByRole('button', { name: 'Add movies folder' }).click();
  await browser.getByRole('button', { name: /Network drives/ }).click();
  await expect(where).toHaveText('Network drives');
  // Back, for a mouse, as Up a folder is among folders.
  await browser.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(browser.getByRole('button', { name: /Network drives/ })).toBeVisible();
  await browser.getByRole('button', { name: /Network drives/ }).click();
  await browser.getByRole('button', { name: /Living room NAS/ }).click();
  await browser.locator('input').first().click();
  await page.keyboard.type('films');
  await browser.locator('input[type=password]').click();
  await page.keyboard.type('secret');
  await browser.getByRole('button', { name: 'Connect' }).click();
  await browser.getByRole('button', { name: 'tv', exact: true }).click();
  await expect(where).toHaveText('tv on Living room NAS');
  await browser.getByRole('button', { name: 'Example Show' }).click();
  await browser.getByRole('button', { name: 'Use this folder' }).click();
  await expect(browser).toHaveCount(0);
  await expect(page.locator('.root-path')).toHaveText('smb://nas/tv/Example Show');
});

// LOCAL-MEDIA.md phase 3 by mouse: kept without a match, renamed, and sent
// back to Needs attention — clicks and typing only.
test('add without a match by mouse, rename it, and send it back', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem('kinemaMockSystem');
    localStorage.setItem('kinemaMockReview', 'items');
    localStorage.setItem('kinemaMockPick', '/home/someone/Pictures/wedding-day.png');
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await page.locator('.fixmatch-summary', { hasText: 'Fixture Movie' }).click();
  const row = page.locator('.fixmatch-row.open');
  await row.getByPlaceholder('Name').fill('The Wedding');
  await row.getByPlaceholder('Year').fill('2021');
  await row.getByRole('button', { name: 'Add without a match' }).click();
  await expect(page.getByText('Added “The Wedding” to Movies without a match.')).toBeVisible();

  await page.getByRole('button', { name: 'Movies', exact: true }).click();
  await page.locator('.card', { hasText: 'The Wedding' }).first().click();
  await expect(page.locator('.detail h1')).toHaveText('The Wedding');
  await expect(page.locator('.detail-meta')).toContainText('2021');

  await page.getByRole('button', { name: 'Edit details' }).click();
  // The form puts the ring in the Name box a frame after it opens; typing
  // before that lands the Year's text there (seen on a loaded CI runner).
  await expect(page.getByPlaceholder('Name')).toBeFocused();
  await page.getByPlaceholder('Year').fill('20x1');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('20x1 does not look like a year.')).toBeVisible();
  await page.getByPlaceholder('Name').fill('Our Wedding');
  await page.getByPlaceholder('Year').fill('');
  // A background of one's own (GitHub #36), shown at once.
  // Asked for at once (the mock has no such file: the request is the proof).
  const asked = page.waitForRequest((r) => r.url().includes('wedding-day'));
  await page.getByRole('button', { name: 'Choose a background…' }).click();
  await asked;
  await page.getByPlaceholder('Description').fill('The day itself.');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.detail h1')).toHaveText('Our Wedding');
  await expect(page.locator('.detail-overview')).toHaveText('The day itself.');

  await page.getByRole('button', { name: 'Find a match' }).click();
  await expect(page.locator('.fixmatch-title', { hasText: 'Fixture Movie' })).toHaveCount(1);
});

test('a name in an NFO beside the files is offered, and typing over it wins', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem('kinemaMockSystem');
    localStorage.setItem('kinemaMockReview', 'items');
    localStorage.setItem('kinemaMockNfo', 'Name From The NFO');
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await page.locator('.fixmatch-summary', { hasText: 'Fixture Movie' }).click();
  const row = page.locator('.fixmatch-row.open');
  await expect(row.getByPlaceholder('Name')).toHaveValue('Name From The NFO');
  await expect(row.getByPlaceholder('Year')).toHaveValue('1999');
  await row.getByPlaceholder('Name').fill('My Own');
  await row.getByRole('button', { name: 'Add without a match' }).click();
  await expect(page.getByText('Added “My Own” to Movies without a match.')).toBeVisible();
});

test('right-click: Copy on marked text, a text field keeps its own menu, nothing elsewhere', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem('kinemaMockSystem');
    const w = window as unknown as { __menus: boolean[]; __copied: string[]; __ctrlC: boolean[] };
    w.__menus = [];
    w.__copied = [];
    w.__ctrlC = [];
    // Last in line, so it sees what Skrin's own listener decided.
    window.addEventListener('contextmenu', (e) => w.__menus.push(e.defaultPrevented));
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.key === 'c') w.__ctrlC.push(e.defaultPrevented);
    });
    const exec = document.execCommand.bind(document);
    document.execCommand = (command: string, ...rest: [boolean?, string?]) => {
      if (command !== 'copy') return exec(command, ...rest);
      w.__copied.push(String(window.getSelection()));
      return true;
    };
  });
  const seen = (key: '__menus' | '__copied' | '__ctrlC') =>
    page.evaluate((k) => (window as unknown as Record<string, unknown[]>)[k], key);

  await page.goto('/');
  await page.getByRole('button', { name: 'Movies', exact: true }).click();
  await page.locator('.card').first().click();
  const title = page.locator('.detail h1');
  await expect(title).toBeVisible();

  // Right-click on a button: no browser menu, and no Skrin one either.
  await page.locator('.detail-actions button').first().click({ button: 'right' });
  await expect(page.locator('.text-menu')).toHaveCount(0);
  expect(await seen('__menus')).toEqual([true]);

  // Marked text: Skrin's menu, whose Copy copies it; Escape closes it and is not Back.
  await title.dblclick({ position: { x: 5, y: 10 } });
  const marked = await page.evaluate(() => String(window.getSelection()).trim());
  expect(marked.length).toBeGreaterThan(0);
  await page.keyboard.press('Control+c');
  expect(await seen('__ctrlC')).toEqual([false]);
  await title.click({ button: 'right', position: { x: 5, y: 10 } });
  await expect(page.locator('.text-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.text-menu')).toHaveCount(0);
  await expect(title).toBeVisible();
  await title.dblclick({ position: { x: 5, y: 10 } });
  await title.click({ button: 'right', position: { x: 5, y: 10 } });
  await page.locator('.text-menu').getByRole('menuitem', { name: 'Copy' }).click();
  await expect(page.locator('.text-menu')).toHaveCount(0);
  expect((await seen('__copied')).join('')).toContain(marked);

  // A text field: the webview's own Cut, Copy and Paste.
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const field = page.locator('input').first();
  await field.click({ button: 'right' });
  expect((await seen('__menus')).at(-1)).toBe(false);
});

test('rails by mouse: the edge arrows, and the heading opens the whole shelf (GitHub #12)', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem('kinemaMockSystem');
    localStorage.setItem('kinemaMockTitles', '60');
  });
  await page.goto('/');
  const rail = page.locator('.rail', { has: page.locator('.rail-heading-link') }).first();
  await rail.scrollIntoViewIfNeeded();
  const track = rail.locator('.rail-track');
  const scrolled = () => track.evaluate((el) => el.scrollLeft);
  expect(await scrolled()).toBe(0);
  await expect(rail.locator('.rail-edge-left')).toHaveCount(0);

  await rail.hover();
  await rail.locator('.rail-edge-right').click();
  await expect.poll(scrolled).toBeGreaterThan(100);
  await rail.locator('.rail-edge-left').click();
  await expect.poll(scrolled).toBe(0);

  const heading = await rail.locator('.rail-heading-link').innerText();
  await rail.locator('.rail-heading-link').click();
  await expect(page.locator('.rail')).toHaveCount(0);
  await expect(page.getByText(heading, { exact: false }).first()).toBeVisible();
});

test('a mouse side button and Alt+Left go Back like Escape', async ({ page }) => {
  await play(page);
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page.locator('.player')).toHaveCount(0);

  await page.keyboard.press('Enter');
  await expect(page.locator('.player')).toBeAttached();
  await page.evaluate(() =>
    window.dispatchEvent(new MouseEvent('mouseup', { button: 3, bubbles: true, cancelable: true }))
  );
  await expect(page.locator('.player')).toHaveCount(0);
});

test('a mouse forward button and Alt+Right open again the page Back left, never the player', async ({
  page,
}) => {
  const side = (button: number) =>
    page.evaluate(
      (b) => window.dispatchEvent(new MouseEvent('mouseup', { button: b, bubbles: true, cancelable: true })),
      button
    );
  await play(page);
  await side(3);
  await expect(page.locator('.player')).toHaveCount(0);
  // Forward does not start the film again: Home stays, and a card opens its page.
  await side(4);
  await page.locator('.home .rail .card').first().click();
  await expect(page.locator('.detail')).toBeVisible();
  await expect(page.locator('.player')).toHaveCount(0);
  await side(3);
  await expect(page.locator('.detail')).toHaveCount(0);
  await side(4);
  await expect(page.locator('.detail')).toBeVisible();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page.locator('.detail')).toHaveCount(0);
  await page.keyboard.press('Alt+ArrowRight');
  await expect(page.locator('.detail')).toBeVisible();
  // Nothing further ahead: Forward again stays put.
  await side(4);
  await expect(page.locator('.detail')).toBeVisible();
});
