/**
 * A child's profile (PROFILES.md §3, round 17 B2): the rating ceiling hides
 * a title over it, the folder rule hides what is outside the child's
 * folders, a title with no rating shows only from an allowed folder, search
 * finds only what the child may see, and when today's watch time is used
 * nothing new starts ("Time's up"; the PIN gives 30 more minutes) — by
 * remote, keyboard, game controller and mouse; and a grown-up sets the
 * child's rules in Settings → Profiles. The mock's country is DK;
 * its clock is the watch time already used (`kinemaMockWatchUsed`).
 */
import { expect, test, type Page } from '@playwright/test';
import { focusKey } from './kb';
import { WAYS, enterPin, homeReady, prepare, settingsSection, step, stepTo, type Way } from './profiles';

function house(child: Record<string, unknown>, more: Record<string, string> = {}): Record<string, string> {
  return {
    kinemaMockRegion: 'DK',
    kinemaMockFirstName: 'Ann',
    kinemaMockProfiles: JSON.stringify([{ name: 'Ben', child: true, ...child }]),
    kinemaMockLastProfile: '2',
    kinemaMockPin: '1234',
    kinemaMockKidsFolder: '1',
    kinemaMockCerts: JSON.stringify({ 'Example Saga': 'DK=15', 'Example Show': 'DK=7' }),
    kinemaMockReview: '3',
    ...more,
  };
}

/** Past the picker at start, on Ben (the child, used last). */
async function startAsBen(page: Page, way: Way): Promise<void> {
  await page.goto('/');
  await expect(page.locator('.profile-picker h1')).toBeVisible();
  if (way === 'mouse') await page.locator('.profile-pick', { hasText: 'Ben' }).click();
  else {
    await expect.poll(() => focusKey(page)).toBe('profile-pick:2');
    await step(page, way, 'ok');
  }
  await homeReady(page);
}

/** From Home to Search, then `query` typed into the box. */
async function search(page: Page, way: Way, query: string): Promise<void> {
  if (way === 'mouse') {
    await page.locator('.top-nav button', { hasText: /^Search/ }).first().click();
    await page.locator('.search-input').click();
  } else {
    await step(page, way, 'up');
    await stepTo(page, way, 'right', 'nav:search');
    await step(page, way, 'ok');
    await expect.poll(() => focusKey(page)).toBe('search-input');
  }
  await page.keyboard.type(query);
}

/** Play on Home's hero, the way `way` presses it. */
async function pressPlay(page: Page, way: Way): Promise<void> {
  if (way === 'mouse') await page.locator('[data-focus-key="hero-play"], .hero .btn-primary').first().click();
  else {
    await expect.poll(() => focusKey(page)).toBe('hero-play');
    await step(page, way, 'ok');
  }
}

test('an explicitly empty selection grants no folders, including on the Library page', async ({ page }) => {
  await prepare(page, 'mouse', house({ roots: [] }));
  await page.goto('/');
  await page.locator('.profile-pick', { hasText: 'Ben' }).click();
  await expect(page.locator('.child-nothing')).toBeVisible();
  await page.locator('.top-nav button', { hasText: /^Library/ }).first().click();
  await page.locator('.library-actions button', { hasText: 'Folders' }).click();
  await expect(page.locator('.folders-page')).toBeVisible();
  await expect(page.locator('.folders-page .folder-item, .folders-page input')).toHaveCount(0);
});

test('a child can play a film from the sole allowed folder', async ({ page }) => {
  await prepare(page, 'mouse', house({ roots: [7] }));
  await startAsBen(page, 'mouse');
  await pressPlay(page, 'mouse');
  await expect(page.locator('.player')).toBeAttached();
});

for (const way of WAYS) {
  test(`${way}: over the ceiling is hidden, search finds only what the child may see`, async ({ page }) => {
    await prepare(page, way, house({ ceiling: '11', minutes: 40, roots: [1, 7] }));
    await startAsBen(page, way);
    await expect(page.locator('.watch-left')).toHaveText('40 min left today');
    // Needs attention is not a child's: no count on the top bar.
    await expect(page.locator('.nav-badge')).toHaveCount(0);

    await search(page, way, 'Example');
    const results = page.locator('.search');
    await expect(results).toContainText('Example Film');
    await expect(results).toContainText('Example Show');
    await expect(results).not.toContainText('Example Saga');
    // Home videos: a Videos folder is not the child's at first.
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Garden');
    await expect(page.locator('.search-hint')).toBeVisible();
    await expect(page.locator('.search-videos-heading')).toHaveCount(0);
  });

  test(`${way}: the folder rule, and a title with no rating only from an allowed folder`, async ({ page }) => {
    await prepare(page, way, house({ roots: [7] }));
    await startAsBen(page, way);
    await expect(page.locator('.watch-left')).toHaveCount(0);
    await search(page, way, 'Example');
    const results = page.locator('.search');
    // Example Film has no rating and sits in the allowed folder: shown.
    await expect(results).toContainText('Example Film');
    // Rated or not, outside the child's folders: hidden.
    await expect(results).not.toContainText('Example Show');
    await expect(results).not.toContainText('Example Saga');
  });

  test(`${way}: no folder allowed: Home says why, and where to change it`, async ({ page }) => {
    await prepare(page, way, house({ roots: [99] }));
    await page.goto('/');
    await expect(page.locator('.profile-picker h1')).toBeVisible();
    if (way === 'mouse') await page.locator('.profile-pick', { hasText: 'Ben' }).click();
    else {
      await expect.poll(() => focusKey(page)).toBe('profile-pick:2');
      await step(page, way, 'ok');
    }
    const note = page.locator('.child-nothing');
    await expect(note).toContainText('Nothing is chosen for this profile yet');
    await expect(note).toContainText('Settings → Profiles');
  });

  test(`${way}: time's up: nothing new starts, the PIN gives 30 minutes`, async ({ page }) => {
    await prepare(page, way, house({ minutes: 40, roots: [1, 7] }, { kinemaMockWatchUsed: '2400' }));
    await startAsBen(page, way);
    await expect(page.locator('.watch-left')).toHaveText('No watch time left today');

    await pressPlay(page, way);
    await expect(page.locator('.times-up h2')).toHaveText("Time's up for today");
    await expect(page.locator('.player')).toHaveCount(0);
    if (way !== 'mouse') await expect.poll(() => focusKey(page)).toBe('times-up-home');
    // OK: back to Home.
    if (way === 'mouse') await page.locator('.times-up button', { hasText: 'Back to Home' }).click();
    else await step(page, way, 'ok');
    await expect(page.locator('.times-up')).toHaveCount(0);
    await homeReady(page);

    // Again, and the household PIN: 30 more minutes, and the film starts.
    await pressPlay(page, way);
    await expect(page.locator('.times-up h2')).toBeVisible();
    if (way === 'mouse') await page.locator('.times-up button', { hasText: '30 more minutes' }).click();
    else {
      await stepTo(page, way, 'down', 'times-up-more');
      await step(page, way, 'ok');
    }
    await expect(page.locator('.pin h2')).toHaveText('30 more minutes today');
    await enterPin(page, way, '1234');
    await expect(page.locator('.player')).toBeAttached({ timeout: 10_000 });
    const left = await page.evaluate(async (module) => {
      const m = await import(/* @vite-ignore */ module);
      return (await (m.watchTimeLeft as () => Promise<{ left_secs: number | null }>)()).left_secs;
    }, '/src/profiles/watchTime.ts');
    expect(left).toBeGreaterThan(1700);
    expect(left).toBeLessThanOrEqual(1800);
  });
}

/** The mock's profiles, as the page reads them. */
function profilesOf(page: Page) {
  return page.evaluate(async (module) => {
    const m = await import(/* @vite-ignore */ module);
    const s = await (m.loadProfiles as () => Promise<{ list: { id: number; rating_ceiling: string | null; daily_minutes: number | null }[] }>)();
    return s.list;
  }, '/src/profiles/profiles.ts');
}

for (const way of WAYS) {
  test(`${way}: a grown-up sets the child's ceiling and daily time`, async ({ page }) => {
    await prepare(page, way, house({}, { kinemaMockLastProfile: '1' }));
    await page.goto('/');
    await expect(page.locator('.profile-picker h1')).toBeVisible();
    if (way === 'mouse') await page.locator('.profile-pick', { hasText: 'Ann' }).click();
    else {
      await expect.poll(() => focusKey(page)).toBe('profile-pick:1');
      await step(page, way, 'ok');
    }
    await homeReady(page);
    if (way === 'mouse') await page.locator('.top-nav button', { hasText: /^Settings/ }).first().click();
    else {
      await step(page, way, 'up');
      await stepTo(page, way, 'right', 'nav:settings');
      await step(page, way, 'ok');
    }
    await expect(page.locator('.pin h2')).toHaveText('Settings');
    await enterPin(page, way, '1234');
    await settingsSection(page, way, 'profiles', 'Profiles');

    const rating = page.locator('.profile-rules .choice-row', { hasText: 'Highest age rating (DK)' });
    const daily = page.locator('.profile-rules .choice-row', { hasText: 'Watch time a day' });
    if (way === 'mouse') {
      await page.locator('.profile-row', { hasText: 'Ben' }).getByRole('button', { name: 'What they see' }).click();
      await rating.getByRole('button', { name: '11', exact: true }).click();
      await daily.getByRole('button', { name: '1 hour' }).click();
    } else {
      await step(page, way, 'right');
      await stepTo(page, way, 'down', /^profile:2:/);
      await stepTo(page, way, 'right', 'profile:2:rules');
      await step(page, way, 'ok');
      await expect(rating).toBeVisible();
      await step(page, way, 'down');
      await stepTo(page, way, 'right', /^choice:.*:11$/);
      await step(page, way, 'ok');
      // Past the folders to the daily time.
      await stepTo(page, way, 'down', /^choice:.*:$/);
      await stepTo(page, way, 'right', /^choice:.*:60$/);
      await step(page, way, 'ok');
    }
    await expect
      .poll(async () => (await profilesOf(page)).find((p) => p.id === 2))
      .toMatchObject({ rating_ceiling: '11', daily_minutes: 60 });
    // The steps offered are the country's own.
    await expect(rating.locator('.choice')).toHaveText([/No limit/, /^✓?A$/, /^✓?7$/, /^✓?11$/, /^✓?15$/]);
  });
}
