/**
 * Grab and drag to scroll the sideways rows (owner's F3, round 14): Home's
 * rails and the detail page's rows. A press that moved more than a few
 * pixels is a drag and does not open the card; one that stayed put is a
 * click as before; a flick coasts on a little after the button is let go.
 * Rows only (D9): a page of cards does not scroll up and down by dragging.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { open, pause } from './kb';

/** The first Home rail whose cards go past the window's edge. */
async function wideRail(page: Page): Promise<Locator> {
  const tracks = page.locator('.rail .rail-track');
  await expect(tracks.first()).toBeVisible();
  const index = await tracks.evaluateAll((els) =>
    els.findIndex((el) => el.scrollWidth > el.clientWidth + 200)
  );
  expect(index).toBeGreaterThanOrEqual(0);
  return tracks.nth(index);
}

const scrollLeft = (track: Locator) => track.evaluate((el) => el.scrollLeft);

/** Press on the track's second card, move by `dx` in `steps`, let go. */
async function drag(page: Page, track: Locator, dx: number, steps: number, dy = 0): Promise<void> {
  const box = await track.locator('.card').nth(1).boundingBox();
  if (!box) throw new Error('no card');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps });
  await page.mouse.up();
}

/** Home on a library big enough that its rails run past the window's edge. */
async function bigHome(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('kinemaMockTitles', '60'));
  await page.setViewportSize({ width: 1000, height: 800 });
  await open(page, 'windows');
}

test('dragging a Home rail scrolls it and opens nothing', async ({ page }) => {
  await bigHome(page);
  const track = await wideRail(page);
  await track.scrollIntoViewIfNeeded();
  expect(await scrollLeft(track)).toBe(0);
  await drag(page, track, -300, 20);
  await expect.poll(() => scrollLeft(track)).toBeGreaterThan(250);
  // Still Home: the card under the press was not opened.
  await pause(page, 300, 'a click would open the card within this');
  await expect(page.locator('.detail')).toHaveCount(0);
  await expect(page.locator('.top-nav button.active')).toHaveText('Home');
});

test('a press that barely moved is still a click', async ({ page }) => {
  await bigHome(page);
  const track = await wideRail(page);
  await track.scrollIntoViewIfNeeded();
  await drag(page, track, -2, 2);
  await expect(page.locator('.detail')).toHaveCount(1);
});

test('a flick coasts on after the button is let go', async ({ page }) => {
  await bigHome(page);
  const track = await wideRail(page);
  await track.scrollIntoViewIfNeeded();
  // The speed at release is read from the pointer events' own time stamps,
  // over the last 80 ms. Playwright's mouse sends each move as its own
  // round trip, and a machine under load spaces those out past 80 ms, which
  // reads as a held drag and rightly does not coast (round 18 P: the flake).
  // So the whole gesture is dispatched inside one task, with a few
  // milliseconds between events, which no load can stretch.
  const box = await track.locator('.card').nth(1).boundingBox();
  if (!box) throw new Error('no card');
  const released = await track.evaluate(
    async (row, at) => {
    const card = row.querySelectorAll('.card')[1] as HTMLElement;
    const fire = (type: string, x: number) =>
      card.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: 7,
          pointerType: 'mouse',
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX: x,
          clientY: at.y,
        })
      );
    const wait = (ms: number) => {
      const end = performance.now() + ms;
      while (performance.now() < end);
    };
    fire('pointerdown', at.x);
    for (let i = 1; i <= 4; i++) {
      wait(8);
      fire('pointermove', at.x - i * 40);
    }
    wait(4);
    fire('pointerup', at.x - 160);
    return row.scrollLeft;
    },
    { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  );
  await expect.poll(() => scrollLeft(track), { timeout: 3000 }).toBeGreaterThan(released + 40);
  await expect(page.locator('.detail')).toHaveCount(0);
});

test('an up-and-down drag on a page of cards scrolls nothing (rows only)', async ({ page }) => {
  await bigHome(page);
  await page.locator('.top-nav button', { hasText: 'Movies' }).click();
  const first = page.locator('.card').first();
  await expect(first).toBeVisible();
  const top = await page.evaluate(() => document.scrollingElement?.scrollTop ?? 0);
  const box = await first.boundingBox();
  if (!box) throw new Error('no card');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 100, { steps: 10 });
  await page.mouse.up();
  const pages = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('*')).filter((el) => el.scrollTop > 0).length
  );
  expect(pages).toBe(top > 0 ? 1 : 0);
});

test('a detail page’s row drags the same way', async ({ page }) => {
  // The fixture film with a cast and a collection, in a window narrow enough
  // that its rows run past the edge.
  await page.addInitScript(() => localStorage.setItem('kinemaMockPeople', '1'));
  await open(page, 'windows');
  await page.getByRole('button', { name: 'Movies' }).first().click();
  await page.locator('.search .card', { hasText: 'Example Part Two' }).click();
  await expect(page.locator('.detail h1')).toHaveText('Example Part Two');
  await page.setViewportSize({ width: 360, height: 800 });
  const rows = page.locator('.detail .rail-track, .detail .cast-track');
  await expect(rows.first()).toBeAttached();
  const index = await rows.evaluateAll((els) =>
    els.findIndex((el) => el.scrollWidth > el.clientWidth + 60)
  );
  expect(index).toBeGreaterThanOrEqual(0);
  const row = rows.nth(index);
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox();
  if (!box) throw new Error('no row');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 60, y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => scrollLeft(row)).toBeGreaterThan(40);
  await pause(page, 300, 'a click would open the cast member within this');
  await expect(page.locator('.detail h1')).toHaveText('Example Part Two');
  await expect(page.locator('.person-page')).toHaveCount(0);
});
