/**
 * Home's line about a folder the scan found empty where it held videos
 * (GitHub #33, scanTrouble.ts): "Remove these from the library" and "Don't
 * show again", by remote, each taking the line away with the ring back on
 * Play. That the line stays away at the next start is withoutIgnored's unit
 * test and a real-app `kinema_run` (round 13 F); the removal is
 * missing_file.rs `an_emptied_folder_is_taken_out_only_while_it_is_empty`.
 */
import { expect, test, type Page } from './test';
import { focused, open, press } from './kb';

const LINE = 'folder now empty: 41 :: D:/Blu-Ray/Series';

async function home(page: Page, lines = [LINE]): Promise<void> {
  await page.addInitScript((e) => localStorage.setItem('kinemaMockScanErrors', e), JSON.stringify(lines));
  await open(page, 'windows');
  await expect(page.locator('.home-notice-scan .home-notice-text')).toContainText(
    'D:/Blu-Ray/Series is empty where it held 41 videos'
  );
}

const notice = (page: Page) => page.locator('.home-notice-scan');

test('a failed removal keeps only its warning and the other folder refreshes Home', async ({ page }) => {
  await home(page, [LINE, 'folder now empty: 2 :: E:/Films']);
  await page.evaluate(() => {
    const api = (window as unknown as {
      __TAURI_INTERNALS__: { invoke: (cmd: string, ...args: unknown[]) => Promise<unknown> };
    }).__TAURI_INTERNALS__;
    const invoke = api.invoke;
    let fail = true;
    api.invoke = async (cmd, ...args) => {
      if (cmd === 'remove_emptied_folder' && (args[0] as { folder: string }).folder === 'E:/Films' && fail) {
        fail = false;
        throw new Error('Could not check this folder.');
      }
      if (cmd === 'list_titles' && !fail) document.body.dataset.reloaded = 'yes';
      return invoke(cmd, ...args);
    };
  });
  await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toBe('Remove these from the library');
  await press(page, 'Enter');
  await expect(notice(page)).toContainText('E:/Films is empty');
  await expect(notice(page)).not.toContainText('D:/Blu-Ray/Series');
  await expect(page.locator('.missing-file-removed')).toContainText('Removed 3 videos');
  await expect(page.getByText('Could not check this folder.', { exact: false })).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-reloaded', 'yes');
  await expect.poll(() => focused(page)).toBe('Remove these from the library');

  await press(page, 'Enter');
  await expect(notice(page)).toHaveCount(0);
  await expect.poll(() => focused(page)).toContain('Play');
  await expect(page.getByText('Could not check this folder.', { exact: false })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __emptiedRemoved?: string[] }).__emptiedRemoved))
    .toEqual(['D:/Blu-Ray/Series', 'E:/Films']);
});

test('Remove these from the library: by remote, the folder taken out and the line gone', async ({ page }) => {
  await home(page);
  await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toBe('Remove these from the library');
  await press(page, 'Enter');
  await expect(notice(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __emptiedRemoved?: string[] }).__emptiedRemoved)).toEqual([
    'D:/Blu-Ray/Series',
  ]);
  await expect(page.locator('.missing-file-removed')).toContainText('Removed 3 videos from the library');
  await expect.poll(() => focused(page)).toContain('Play');
});

test('Don’t show again: by remote, the line gone and the folder remembered', async ({ page }) => {
  await home(page);
  await press(page, 'ArrowDown');
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('Don’t show again');
  await press(page, 'Enter');
  await expect(notice(page)).toHaveCount(0);
  await expect.poll(() => focused(page)).toContain('Play');
  const stored = await page.evaluate(() =>
    (window as unknown as { __kinemaMock: { settings: Map<string, string> } }).__kinemaMock.settings.get(
      'emptied_folders_ignored'
    )
  );
  expect(JSON.parse(stored ?? '[]')).toEqual([LINE]);
});

test('the buttons are the mouse’s too', async ({ page }) => {
  await home(page);
  await notice(page).getByRole('button', { name: 'Don’t show again' }).click();
  await expect(notice(page)).toHaveCount(0);
});

// INBOX 120: off Home both lines closed for a mouse only.
test('off Home, the scan line and the removed line have an OK a remote reaches', async ({ page }) => {
  await home(page);
  // The line about what was removed comes with the removal, on Home.
  await press(page, 'ArrowDown');
  await press(page, 'Enter');
  const removed = page.locator('.missing-file-removed');
  await expect(removed).toBeVisible();
  await expect.poll(() => focused(page)).toContain('Play');
  for (let i = 0; i < 4 && (await focused(page)) !== 'OK'; i++) await press(page, 'ArrowUp');
  await expect.poll(() => focused(page)).toBe('OK');
  await press(page, 'Enter');
  await expect(removed).toHaveCount(0);
  await expect.poll(() => focused(page)).toContain('Play');

  // A new start, on another page: the scan's line is there, and takes no ring.
  await page.goto('/');
  await expect(notice(page)).toBeVisible();
  for (let i = 0; i < 6 && (await focused(page)) !== 'Movies'; i++) {
    await press(page, i === 0 ? 'ArrowUp' : 'ArrowRight');
  }
  await press(page, 'Enter');
  const line = page.locator('.browse-notice');
  await expect(line).toContainText('D:/Blu-Ray/Series');
  // The ring goes to the page's own first card, not up to the line's OK.
  await expect.poll(() => focused(page)).toContain('Example');
  for (let i = 0; i < 6 && (await focused(page)) !== 'OK'; i++) await press(page, 'ArrowUp');
  await expect.poll(() => focused(page)).toBe('OK');
  await press(page, 'Enter');
  await expect(line).toHaveCount(0);
  // The ring is somewhere a person sees it.
  await expect(page.locator('.focused:visible')).toHaveCount(1);
});
