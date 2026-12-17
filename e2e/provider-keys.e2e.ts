import { expect, test, type Page } from '@playwright/test';
import { open } from './kb';

async function openKeys(page: Page, failFirst = false) {
  await open(page, 'windows');
  // A sealed key that cannot be opened reads as null, just like an unset one.
  // Record writes at the IPC boundary, including attempts to write a blank.
  const writes = await page.evaluateHandle((failFirst) => {
    type Invoke = (cmd: string, args?: { key?: string; value?: string }) => Promise<unknown>;
    const ipc = (window as unknown as { __TAURI_INTERNALS__: { invoke: Invoke } }).__TAURI_INTERNALS__;
    const invoke = ipc.invoke;
    const log: string[][] = [];
    ipc.invoke = (cmd, args) => {
      const key = args?.key;
      if (key === 'tmdb_api_key' || key === 'omdb_api_key') {
        if (cmd === 'get_setting') return Promise.resolve(key === 'tmdb_api_key' ? null : 'old');
        if (cmd === 'set_setting') {
          log.push([key, String(args?.value)]);
          if (failFirst && log.length === 1) return Promise.reject('Key write failed');
        }
      }
      return invoke(cmd, args);
    };
    return log;
  }, failFirst);
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.settings-nav button', { hasText: 'Posters & ratings' }).click();
  const omdb = page.getByPlaceholder('Paste your OMDb key');
  await expect(omdb).toHaveValue('old');
  const close = async () => {
    await page.getByRole('button', { name: 'Home' }).first().click();
    await expect(page.locator('.settings')).toHaveCount(0);
  };
  return { omdb, close, writes: () => writes.jsonValue() };
}

test('opening and leaving Settings never writes provider keys', async ({ page }) => {
  const { close, writes } = await openKeys(page);
  await close();
  expect(await writes()).toEqual([]);
});

test('a later edit retries a failed key before showing Saved', async ({ page }) => {
  const { omdb, writes } = await openKeys(page, true);
  await omdb.fill('new');
  await expect(page.locator('.settings-error')).toContainText('Key write failed');
  await page.getByPlaceholder(/^(Paste your TMDB key|Not needed)$/).fill('replacement');
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  await expect(page.locator('.settings-error')).toHaveCount(0);
  expect(await writes()).toEqual([
    ['omdb_api_key', 'new'],
    ['omdb_api_key', 'new'],
    ['tmdb_api_key', 'replacement'],
  ]);
});

test('editing and clearing OMDb leaves an unreadable TMDB key intact', async ({ page }) => {
  const { omdb, close, writes } = await openKeys(page);
  await omdb.fill(' new ');
  await expect.poll(writes).toEqual([['omdb_api_key', 'new']]);
  await omdb.fill('');
  await close();
  await expect.poll(writes).toEqual([['omdb_api_key', 'new'], ['omdb_api_key', '']]);
});
