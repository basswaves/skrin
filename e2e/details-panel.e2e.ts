/**
 * The details panel during playback (round 17 F, the owner's findings):
 *
 *  - #23: when a tab holds more than its body shows (All does), that is
 *    plain to see — the body's edge fades where there is more and the line
 *    under it says so — and every way in can get to the rest: the mouse by
 *    the wheel, a keyboard or remote by the tab's number again (the panel
 *    beside the film leaves the arrows to seeking), a controller (no number
 *    keys) by Down in the panel opened from Audio & subtitles.
 *  - #24: the pointer in the panel holds the play bar where it is, so the
 *    panel, which sits above the bar while it shows, stops jumping up and
 *    down each time the mouse rests and moves again. Keys are unchanged: the
 *    bar still steps back after a while.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { focused, pause, press } from './kb';
import { prepare, step, WAYS, type Way } from './profiles';

/** Into the player, the film playing. */
async function play(page: Page, way: Way): Promise<void> {
  await prepare(page, way);
  await page.goto('/');
  await expect.poll(() => focused(page), { timeout: 30_000 }).toContain('Play');
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
}

/** The `i` panel on its All tab, by its number key. */
async function allBesideTheFilm(page: Page): Promise<Locator> {
  await press(page, 'i');
  const tab = page.locator('.sw-tab', { hasText: /^\s*\d*\s*All/ });
  await expect(tab).toBeVisible();
  await expect(async () => {
    await press(page, await allNumber(page));
    await expect(tab).toHaveClass(/current/, { timeout: 1000 });
  }).toPass({ timeout: 15000 });
  const body = page.locator('.sw-body[data-tab="all"]');
  // The first readings still add rows: wait for the body's length to settle.
  let last = -1;
  await expect
    .poll(async () => {
      const now = await body.evaluate((b) => b.scrollHeight);
      const same = now === last;
      last = now;
      return same;
    }, { intervals: [1500] })
    .toBe(true);
  return body;
}

async function allNumber(page: Page): Promise<string> {
  const names = await page.locator('.sw-tab').allTextContents();
  return String(names.findIndex((n) => /All/.test(n)) + 1);
}

const scrolled = (body: Locator) => body.evaluate((b) => b.scrollTop);
const atEnd = (body: Locator) => body.evaluate((b) => b.scrollTop + b.clientHeight >= b.scrollHeight - 1);
const hint = (page: Page) => page.locator('.sw-why');

/** At the top: more below, said by the fade and the line under the body. */
async function saysMoreBelow(page: Page, body: Locator, how: RegExp): Promise<void> {
  await expect(body).toHaveClass(/more-below/);
  await expect(body).not.toHaveClass(/more-above/);
  await expect(hint(page)).toContainText(how);
  // The fade is drawn, not only named: the body's lower edge is masked.
  const mask = await body.evaluate((b) => {
    const s = getComputedStyle(b);
    return s.maskImage || s.getPropertyValue('-webkit-mask-image');
  });
  expect(mask).toContain('gradient');
}

for (const way of WAYS) {
  test(`#23 the All tab says it scrolls, and scrolls (${way})`, async ({ page }) => {
    await play(page, way);
    if (way === 'controller') {
      // No `i` on a pad: Audio & subtitles → More → Playback details, the
      // panel with the ring in it.
      await step(page, way, 'down');
      for (let i = 0; i < 8 && (await focused(page)) !== 'Audio & subtitles'; i++) await step(page, way, 'right');
      await step(page, way, 'ok');
      const panel = page.locator('.track-panel');
      await expect(panel).toBeVisible();
      for (let i = 0; i < 4 && !(await page.locator('.track-tab.current', { hasText: 'More' }).count()); i++) {
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('skrin-tab', { detail: 1 })));
        await pause(page, 150, 'the tab drawn');
      }
      const details = panel.locator('.track-option', { hasText: 'Playback details' });
      for (let i = 0; i < 20 && !(await details.evaluate((el) => el.classList.contains('focused'))); i++) {
        await step(page, way, 'down');
      }
      await step(page, way, 'ok');
      await expect(page.locator('.stats-panel.dialog')).toBeVisible();
      // LB / RB to All.
      for (let i = 0; i < 10 && !(await page.locator('.sw-tab.current', { hasText: 'All' }).count()); i++) {
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('skrin-tab', { detail: 1 })));
        await pause(page, 150, 'the tab drawn');
      }
      const body = page.locator('.sw-body[data-tab="all"]');
      await saysMoreBelow(page, body, /More below/);
      // Into the body, Right across to the last column (the groups flow
      // down the columns, so the end is at its foot), then Down it: the ring
      // brings each row into view, clear of the fade.
      const inBody = () => body.locator('.focused').count();
      const ring = () => body.evaluate((b) => b.querySelector('.focused')?.textContent?.slice(0, 20) ?? '');
      for (let i = 0; i < 6 && !(await inBody()); i++) await step(page, way, 'down');
      for (let i = 0; i < 10; i++) {
        const was = await ring();
        await step(page, way, 'right');
        if ((await ring()) === was || !(await inBody())) break;
      }
      // To the last row, not "until the end": the scroll glides, so one press
      // more could leave the body while it is still on its way. The last row
      // as the scroll rule finds it (focusScroll.ts, `nearest`).
      const onLast = () =>
        body.evaluate((b) => Array.from(b.querySelectorAll('[data-nav-key]')).pop()?.classList.contains('focused'));
      for (let i = 0; i < 40 && !(await onLast()); i++) await step(page, way, 'down');
      expect(await onLast()).toBe(true);
      await expect.poll(() => atEnd(body)).toBe(true);
      await expect(body).not.toHaveClass(/more-below/);
      await expect(body).toHaveClass(/more-above/);
      return;
    }
    const body = await allBesideTheFilm(page);
    if (way === 'mouse') {
      await saysMoreBelow(page, body, /More below/);
      await body.hover();
      for (let i = 0; i < 20 && !(await atEnd(body)); i++) await page.mouse.wheel(0, 200);
    } else {
      // The number read at each press: a tab that appears once the film's
      // sound is read (Sound objects) moves All along by one.
      await expect(body).toHaveClass(/more-below/);
      await expect(async () => {
        const n = await allNumber(page);
        await expect(hint(page)).toContainText(new RegExp(`More below.*${n} again`), { timeout: 1000 });
      }).toPass({ timeout: 10000 });
      await saysMoreBelow(page, body, /More below/);
      // Its number again: a page down each time (each press waited for, or a
      // press checked before it landed is followed by one that wraps to the top).
      for (let i = 0; i < 20 && !(await atEnd(body)); i++) {
        const was = await scrolled(body);
        await press(page, await allNumber(page));
        await expect.poll(() => scrolled(body)).not.toBe(was);
      }
    }
    expect(await atEnd(body)).toBe(true);
    await expect(body).not.toHaveClass(/more-below/);
    await expect(body).toHaveClass(/more-above/);
    if (way !== 'mouse') {
      await press(page, await allNumber(page));
      await expect.poll(() => scrolled(body)).toBe(0);
      await expect(body).toHaveClass(/more-below/);
    }
  });
}

test('#24 the pointer in the details panel holds the play bar and the panel still', async ({ page }) => {
  await play(page, 'mouse');
  const body = await allBesideTheFilm(page);
  const player = page.locator('.player');
  const panel = page.locator('.stats-panel');
  // Into the panel, then rest longer than the bar's 3.2 s.
  const box = (await body.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 10);
  await page.mouse.move(box.x + box.width / 2 + 5, box.y + 20, { steps: 3 });
  await expect(player).not.toHaveClass(/osd-hidden/);
  // Its bottom edge is what the bar moves (above the bar while it shows).
  const edge = async () => {
    const b = (await panel.boundingBox())!;
    return b.y + b.height;
  };
  await pause(page, 500, 'the bar and the panel finish sliding up (260 ms)');
  const bottom = await edge();
  await pause(page, 4200, 'longer than the bar takes to step back');
  await expect(player).not.toHaveClass(/osd-hidden/);
  // Scrolling and moving on inside it change nothing either.
  await page.mouse.wheel(0, 120);
  await page.mouse.move(box.x + box.width / 3, box.y + 30, { steps: 3 });
  await pause(page, 4200, 'resting again');
  await expect(player).not.toHaveClass(/osd-hidden/);
  expect(Math.abs((await edge()) - bottom)).toBeLessThan(2);
  // Out onto the film: the bar steps back as before.
  await page.mouse.move(box.x + box.width / 2, 40, { steps: 3 });
  await expect(player).toHaveClass(/osd-hidden/, { timeout: 6000 });
});

test('#24 keys with the panel open: the bar still steps back', async ({ page }) => {
  await play(page, 'keyboard');
  await allBesideTheFilm(page);
  await press(page, 'ArrowRight');
  await expect(page.locator('.player')).toHaveClass(/osd-hidden/, { timeout: 6000 });
});
