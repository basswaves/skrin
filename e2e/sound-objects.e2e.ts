/**
 * The stats panel's Sound objects tab (notes/OBJECT-AUDIO.md, step B): there
 * for a TrueHD Atmos track, reached by its number key like the other tabs,
 * a dot per sounding object in both views, and the dots move as the film
 * plays. Against `dev:mock`, whose `sound_objects` circles four objects
 * (mockBackend.ts). Keys only.
 */
import { expect, test } from '@playwright/test';
import { focused, press } from './kb';

test('a TrueHD Atmos film shows its objects moving', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('kinemaMockSystem'));
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();

  await press(page, 'i');
  const tab = page.locator('.sw-tab', { hasText: 'Sound objects' });
  await expect(tab).toBeVisible();
  // Its place in the row is its number key.
  // Again if the first press came before the panel's first reading was in
  // (a cold WebKit run).
  await expect(async () => {
    const names = await page.locator('.sw-tab').allTextContents();
    await press(page, String(names.findIndex((n) => n.includes('Sound objects')) + 1));
    await expect(tab).toHaveClass(/current/, { timeout: 1000 });
  }).toPass({ timeout: 15000 });

  const body = page.locator('.sw-body[data-tab="objects"]');
  await expect(body).toContainText('4 objects and 1 fixed channel (LFE)');
  // The fixed channel lit where it plays, with its name.
  await expect(body.locator('.sw-objects-3d .sw-bed.on')).toHaveCount(1);
  await expect(body.locator('.sw-objects-3d .sw-bed text')).toHaveText('LFE');
  // The room in perspective: a dot per sounding object.
  const dots = body.locator('.sw-object-dot');
  await expect(dots).toHaveCount(4);

  const moving = body.locator('.sw-objects-3d .sw-object-dot:not(.still)');
  const where = () => moving.first().evaluate((d) => `${d.getAttribute('cx')},${d.getAttribute('cy')}`);
  const before = await where();
  await expect.poll(where, { timeout: 5000 }).not.toBe(before);

  // The parked one is a ring; the moving ones leave trails; the 7.1.4
  // reference has its eleven speakers.
  await expect(body.locator('.sw-objects-3d .sw-object-dot.still')).toHaveCount(1);
  await expect.poll(() => body.locator('.sw-objects-3d .sw-object-trail').count()).toBeGreaterThan(6);
  await expect(body.locator('.sw-speaker-ref')).toHaveCount(11);
  await expect(body).toContainText('3 moving');

  // Larger by its number again (keyboard and remote): the tab grows and the
  // flat views join; the same number puts it back. Then the pointer's way.
  const small = await body.evaluate((b) => b.getBoundingClientRect().height);
  const number = ((await tab.textContent()) ?? '').replace(/\D/g, '');
  await press(page, number);
  await expect(dots).toHaveCount(12);
  expect(await body.evaluate((b) => b.getBoundingClientRect().height)).toBeGreaterThan(small * 1.5);
  await press(page, number);
  await expect(dots).toHaveCount(4);
  await body.getByRole('button', { name: /Larger/ }).click();
  await expect(dots).toHaveCount(12);
  await body.getByRole('button', { name: /Smaller/ }).click();
  await expect(dots).toHaveCount(4);
});

// A Blu-ray disc folder plays as `bd://` (GOTCHAS): the tab reads the disc's
// own folder, not the address (owner's finding, round 17 F).
test('a film on a disc folder shows its objects too', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem('kinemaMockSystem');
    localStorage.setItem('kinemaMockDisc', '1');
  });
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  await press(page, 'i');
  const tab = page.locator('.sw-tab', { hasText: 'Sound objects' });
  await expect(tab).toBeVisible();
  await expect(async () => {
    const names = await page.locator('.sw-tab').allTextContents();
    await press(page, String(names.findIndex((n) => n.includes('Sound objects')) + 1));
    await expect(tab).toHaveClass(/current/, { timeout: 1000 });
  }).toPass({ timeout: 15000 });
  const body = page.locator('.sw-body[data-tab="objects"]');
  await expect(body).toContainText('4 objects and 1 fixed channel (LFE)');
  await expect(body.locator('.sw-object-dot')).toHaveCount(4);
});

// The Dolby Vision tab reads the same way (round 18 E): a disc folder's own
// path, not `bd://`, which has no file to read.
test('a Dolby Vision film on a disc folder shows its tab rows too', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem('kinemaMockSystem');
    localStorage.setItem('kinemaMockDisc', '1');
  });
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  await page.evaluate(() => {
    const f = (window as unknown as { __fakeMpv: { extra: Record<string, unknown> } }).__fakeMpv;
    f.extra = { ...f.extra, 'current-tracks/video/dolby-vision-profile': 8 };
  });
  await press(page, 'i');
  const tab = page.locator('.sw-tab', { hasText: 'Dolby Vision' });
  await expect(tab).toBeVisible();
  await expect(async () => {
    const names = await page.locator('.sw-tab').allTextContents();
    await press(page, String(names.findIndex((n) => n.includes('Dolby Vision')) + 1));
    await expect(tab).toHaveClass(/current/, { timeout: 1000 });
  }).toPass({ timeout: 15000 });
  const body = page.locator('.sw-body[data-tab="dv"]');
  await expect(body).not.toContainText(/cannot|could not/i);
  await expect(body).toContainText(/L1|brightness/i);
});

// A tab that appears while the panel is open goes last, so no number moves
// under a press (round 17 Found).
test('Sound objects appearing late does not move the other tabs’ numbers', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('kinemaMockSystem'));
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await page.evaluate(() => {
    const f = (window as unknown as { __fakeMpv: { extra: Record<string, unknown> } }).__fakeMpv;
    f.extra = { ...f.extra, 'audio-codec-name': 'aac' };
  });
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  await press(page, 'i');
  const names = () => page.locator('.sw-tab').allTextContents();
  await expect.poll(async () => (await names()).length).toBeGreaterThan(3);
  // The codec decides whether the tab is there, so not before it has been read.
  await expect(page.locator('.sw-body')).toContainText('AAC');
  const before = await names();
  expect(before.some((n) => n.includes('Sound objects'))).toBe(false);
  await page.evaluate(() => {
    const f = (window as unknown as { __fakeMpv: { extra: Record<string, unknown> } }).__fakeMpv;
    f.extra = { ...f.extra, 'audio-codec-name': 'truehd' };
  });
  await expect.poll(async () => (await names()).some((n) => n.includes('Sound objects')), { timeout: 15000 }).toBe(true);
  const after = await names();
  // Every tab that was there keeps its place; the newcomer is last.
  expect(after.slice(0, before.length)).toEqual(before);
  expect(after[after.length - 1]).toContain('Sound objects');
});
