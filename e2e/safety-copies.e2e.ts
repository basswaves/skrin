/**
 * Settings → Advanced → Safety copies says that a restore means signing in
 * again, and never offers to restore the file of a damaged library.
 */
import { expect, test } from './test';
import { open } from './kb';

test('a restore says it means signing in again, and a damaged library is not offered', async ({ page }) => {
  await open(page, 'windows');
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.settings-nav button', { hasText: 'Advanced' }).first().click();
  const section = page.locator('.settings-section', { has: page.getByRole('heading', { name: 'Safety copies' }) });
  await expect(section).toContainText('you sign in again');
  const weekly = section.locator('.backup-row', { hasText: 'Weekly copy' });
  await expect(weekly.getByRole('button')).toHaveCount(1);
  const damaged = section.locator('.backup-row', { hasText: 'Damaged library, as it was' });
  await expect(damaged).toContainText('it cannot be restored');
  await expect(damaged.getByRole('button')).toHaveCount(0);
});
