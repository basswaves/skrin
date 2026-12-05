/**
 * Audio & subtitles on a title's page, before Play (trackPick.ts,
 * TrackChoiceDialog.tsx; round 15 B): only from what the probe read in the
 * file Play starts, kept where the player keeps a choice made while
 * watching, and the file opens with it. The mock's film holds English sound
 * only and English, Norwegian and Swedish subtitles; the series' episodes
 * were never read, so they offer nothing. Keyboard (the mouse untouched),
 * then the mouse.
 */
import { expect, test, type Page } from '@playwright/test';
import { focused, press } from './kb';

interface FakeMpv {
  path: string | null;
  commands: { name: string; args: string[] }[];
}
const sets = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv.commands
      .filter((c) => c.name === 'set')
      .map((c) => c.args.join('='))
  );

async function open(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.removeItem('kinemaMockSystem'));
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
}

async function titlePage(page: Page, name: string): Promise<void> {
  for (let i = 0; i < 6 && !(await focused(page))?.startsWith(name); i++) await press(page, 'ArrowDown');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toMatch(/^▶ (Play|Resume)/);
}

async function until(page: Page, key: string, text: string, max = 8): Promise<void> {
  for (let i = 0; i < max && !((await focused(page)) ?? '').includes(text); i++) await press(page, key);
  expect(await focused(page)).toContain(text);
}

test('by keyboard: subtitles chosen before Play, the file opens with them, kept', async ({ page }) => {
  await open(page);
  await titlePage(page, 'Example Film');
  const button = page.locator('.detail-tracks');
  // One sound language: subtitles only. Settings show none for English sound here.
  await expect(button).toHaveText('Subtitles Off');
  await until(page, 'ArrowRight', 'Subtitles Off');
  await press(page, 'Enter');
  const dialog = page.getByRole('dialog', { name: 'Audio & subtitles' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.track-choice-head')).toHaveText(['Subtitles']);
  // The ring starts on what the file opens with.
  await expect.poll(() => focused(page)).toBe('✓ Off');
  await expect(dialog.locator('.leave-choice')).toHaveText(['✓ Off', 'English', 'Norwegian', 'Swedish', 'Done']);
  await until(page, 'ArrowDown', 'Norwegian');
  await press(page, 'Enter');
  await expect(dialog.locator('.version-current')).toHaveText('✓ Norwegian');
  await expect(button).toHaveText('Subtitles NO');
  // Back closes it, the ring on its button.
  await press(page, 'Escape');
  await expect(dialog).toBeHidden();
  await expect.poll(() => focused(page)).toBe('Subtitles NO');

  await until(page, 'ArrowLeft', '▶ Play');
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  // The fake's Norwegian full subtitles are track 2: put on, and shown.
  await expect.poll(() => sets(page)).toContain('sid=2');
  await expect.poll(() => sets(page)).toContain('sub-visibility=yes');
});

test('by mouse: Off again, kept, and a title never read offers nothing', async ({ page }) => {
  await open(page);
  await titlePage(page, 'Example Film');
  await page.mouse.move(10, 10);
  const button = page.locator('.detail-tracks');
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'Audio & subtitles' });
  await dialog.getByRole('button', { name: 'Swedish' }).click();
  await expect(button).toHaveText('Subtitles SV');
  await dialog.getByRole('button', { name: /^Off/ }).click();
  await expect(button).toHaveText('Subtitles Off');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();

  // The show's episodes have no probe facts in the mock: no button, never a guess.
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await titlePage(page, 'Example Show');
  await expect(page.locator('.detail-actions')).toBeVisible();
  await expect(page.locator('.detail-tracks')).toHaveCount(0);
});
