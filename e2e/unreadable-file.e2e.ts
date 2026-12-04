/**
 * Home's line about a file whose details the scan could not read (owner,
 * 2026-12-04; scanTrouble.ts UNREADABLE): it names the file, says what that
 * costs and what to do, and "Show the file" opens its folder — by remote and
 * by mouse. It used to say only "1 file could not be read".
 */
import { expect, test, type Page } from '@playwright/test';
import { focused, open, press } from './kb';

const PATH = 'D:/Media/Films/A Film (2020)/A Film.mkv';
const LINE = `files unread: 1 :: ${PATH}`;

async function home(page: Page): Promise<void> {
  await page.addInitScript((e) => localStorage.setItem('kinemaMockScanErrors', e), JSON.stringify([LINE]));
  await open(page, 'windows');
  const text = page.locator('.home-notice-scan .home-notice-text');
  await expect(text).toContainText('Skrin could not read the details of A Film.mkv');
  await expect(text).toContainText('plays if it can');
}

const revealed = (page: Page) =>
  page.evaluate(() => JSON.stringify((window as unknown as { __revealed?: unknown[] }).__revealed ?? []));

test('Show the file: by remote, the file in its folder', async ({ page }) => {
  await home(page);
  await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toBe('Show the file');
  await press(page, 'Enter');
  await expect.poll(() => revealed(page)).toContain('A Film.mkv');
});

test('Show the file is the mouse’s too, and OK puts the line away', async ({ page }) => {
  await home(page);
  const notice = page.locator('.home-notice-scan');
  await notice.getByRole('button', { name: 'Show the file' }).click();
  await expect.poll(() => revealed(page)).toContain('A Film.mkv');
  await notice.getByRole('button', { name: 'OK' }).click();
  await expect(notice).toHaveCount(0);
});
