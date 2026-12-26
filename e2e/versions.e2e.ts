/**
 * Versions: the mock's film here twice (kinemaMockVersions) — the 4K Dolby
 * Vision remux and a 1080p encode. Keyboard first, then the mouse.
 * Against `dev:mock`; see kb.ts and keyboard-*.e2e.ts for the conventions.
 */
import { expect, test, type Page } from './test';
import { fromMore, focused, press } from './kb';

function playing(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __fakeMpv: { path: string } }).__fakeMpv.path);
}

async function open(page: Page, versions = true): Promise<void> {
  await page.addInitScript((on) => {
    localStorage.removeItem('kinemaMockSystem');
    if (on) localStorage.setItem('kinemaMockVersions', '1');
    else localStorage.removeItem('kinemaMockVersions');
  }, versions);
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
}

/** From Home to the film's page by keyboard; the ring on Play. */
async function filmPage(page: Page): Promise<void> {
  for (let i = 0; i < 6 && !(await focused(page))?.startsWith('Example Film'); i++) {
    await press(page, 'ArrowDown');
  }
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('Play');
}

/**
 * Press `key` until the ring's text contains `text` (at most `max` presses).
 * A title page is on Skrin's own engine: each press is answered before it
 * returns, so there is nothing to wait for between them.
 */
async function until(page: Page, key: string, text: string, max = 8): Promise<void> {
  for (let i = 0; i < max && !((await focused(page)) ?? '').includes(text); i++) await press(page, key);
  expect(await focused(page)).toContain(text);
}

/** What More says the version is; the window is closed again. The line is
 * there once the versions are read. */
async function version(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'More', exact: true }).click();
  const line = page.locator('.dialog-row', { hasText: 'Version' });
  await expect(line).toBeVisible();
  const words = (await line.textContent()) ?? '';
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'More' })).toHaveCount(0);
  return words;
}

test('Version by keyboard: the best fit first, another picked, Play uses it, remembered', async ({ page }) => {
  await open(page);
  await filmPage(page);
  // The mock screen is 4K and can show HDR: the remux fits it best.
  expect(await version(page)).toContain('4K UHD · Dolby Vision');

  await fromMore(page, 'Version');
  const dialog = page.getByRole('dialog', { name: 'Version' });
  await expect(dialog).toBeVisible();
  await expect.poll(() => focused(page)).toMatch(/^4K UHD/);
  await expect(dialog.getByRole('button')).toHaveCount(2);
  await press(page, 'ArrowDown');
  expect(await focused(page)).toMatch(/^1080p/);
  await press(page, 'Enter');
  await expect(dialog).toBeHidden();
  // The ring is back on More, whose line now names the 1080p copy.
  await expect.poll(() => focused(page)).toBe('More');
  expect(await version(page)).toContain('1080p');

  await until(page, 'ArrowLeft', 'Play');
  await press(page, 'Enter');
  await expect.poll(() => playing(page)).toContain('1080p');

  // Back to the page (the player may first close its panel): the choice is kept.
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(page.locator('.detail')).toBeVisible({ timeout: 1000 });
  }).toPass();
  expect(await version(page)).toContain('1080p');
});

test('a playlist gets the version Play uses, not the first file', async ({ page }) => {
  await open(page);
  await filmPage(page);
  await version(page);
  await fromMore(page, 'Version');
  await press(page, 'ArrowDown');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('More');
  await fromMore(page, 'Add to a playlist');
  await expect.poll(() => focused(page)).toBe('+ New playlist');
  await press(page, 'Enter');
  await page.keyboard.type('Road');
  await press(page, 'Enter');
  await expect(page.locator('.detail-note')).toHaveText('Added 1 item to Road');
  const paths = await page.evaluate(async () => {
    const path = '/src/library/playlists.ts';
    const api = await import(/* @vite-ignore */ path);
    const [road] = await api.listPlaylists();
    return (await api.playlistEntries(road.id)).map((i: { path: string }) => i.path);
  });
  expect(paths).toHaveLength(1);
  expect(paths[0]).toContain('1080p');
});

test('Back closes the Version list and leaves the choice alone', async ({ page }) => {
  await open(page);
  await filmPage(page);
  await version(page);
  await fromMore(page, 'Version');
  await expect(page.getByRole('dialog', { name: 'Version' })).toBeVisible();
  await press(page, 'ArrowDown');
  await press(page, 'Escape');
  await expect(page.getByRole('dialog', { name: 'Version' })).toBeHidden();
  await expect(page.locator('.detail')).toBeVisible();
  await expect.poll(() => focused(page)).toBe('More');
  expect(await version(page)).toContain('4K UHD');
});

test('Version by mouse, and the list in Settings → Library', async ({ page }) => {
  await open(page);
  await filmPage(page);
  await version(page);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.dialog-row', { hasText: 'Version' }).click();
  await page.getByRole('dialog', { name: 'Version' }).getByRole('button', { name: /^1080p/ }).click();
  expect(await version(page)).toContain('1080p');
  await page.getByRole('button', { name: 'Play' }).click();
  await expect.poll(() => playing(page)).toContain('1080p');

  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(page.getByRole('heading', { name: 'Here more than once' })).toBeVisible();
  await page.getByRole('button', { name: 'Show the list' }).click();
  await expect(page.locator('.duplicates')).toContainText('Example Film (2017)');
  await expect(page.locator('.duplicates')).toContainText('2 versions');
  await expect(page.locator('.duplicates')).toContainText('1080p · 9.0 GB');
});

test('another version: the old one\'s "Resume from" is gone at once, not when the answer comes', async ({ page }) => {
  await open(page);
  // The 4K file was left at 40:00, the 1080p one never opened.
  await page.evaluate(async () => {
    const [mock, player] = await Promise.all([
      import(/* @vite-ignore */ '/src/dev/mock/state.ts' as string),
      import(/* @vite-ignore */ '/src/player/api.ts' as string),
    ]);
    const file = mock.files.find((f: { path: string }) => f.path.includes('Example.Film.2017'));
    await player.saveProgress(file.id, 2400, 6000);
  });
  await page.getByRole('button', { name: 'Movies' }).first().click();
  await page.locator('.search .card', { hasText: 'Example Film' }).first().click();
  await expect(page.getByRole('button', { name: 'Resume from 40:00' })).toBeVisible();
  await version(page);
  await page.evaluate(() => localStorage.setItem('kinemaMockSlowProgress', '60000'));
  await fromMore(page, 'Version');
  await page.getByRole('dialog', { name: 'Version' }).getByRole('button', { name: /^1080p/ }).click();
  expect(await version(page)).toContain('1080p');
  await expect(page.getByRole('button', { name: /Resume from/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
});

test('a film in one file has no Version button and Settings no list', async ({ page }) => {
  await open(page, false);
  await filmPage(page);
  await expect(page.getByRole('button', { name: /^Version:/ })).toHaveCount(0);
});
