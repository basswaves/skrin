/**
 * Keyboard flows (split from keyboard.e2e.ts, 2026-10-29): The library: Needs attention, add without a match, the startup scan, power and sections.
 * Keys only, in each engine `playwright.config.ts` lists. Nothing here touches
 * the mouse: one stray hover repairs focus and hides the failure
 * (CONTRIBUTING, "Two failure modes"). Shared helpers: kb.ts.
 */
import { expect, test, type Page } from './test';
import { fromMore, press, focused, tvMode, open, pause } from './kb';

/**
 * Whether the focused control is wholly on screen, below the top bar. Its own
 * box, without the zoom a focused control grows by (a few pixels past the
 * edge is the zoom, not the control).
 */
function focusedOnScreen(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const ring = document.querySelector<HTMLElement>('.focused');
    if (!ring) return false;
    const bar = document.querySelector('.top-nav')?.getBoundingClientRect().bottom ?? 0;
    const r = ring.getBoundingClientRect();
    const middle = (r.top + r.bottom) / 2;
    const top = middle - ring.offsetHeight / 2;
    const bottom = middle + ring.offsetHeight / 2;
    return top >= bar - 1 && bottom <= window.innerHeight + 1;
  });
}

/** From Home by remote: the Review notice, then the button, onto Needs attention. */
async function openReview(page: Page): Promise<void> {
  for (let i = 0; i < 4 && (await focused(page)) !== 'Review'; i++) await press(page, 'ArrowDown');
  expect(await focused(page)).toBe('Review');
  await press(page, 'Enter');
  await expect(page.locator('.fixmatch h1')).toHaveText('Needs attention');
}

/** Press `key` until the ring is on something containing `text`. */
async function ringTo(page: Page, key: string, text: string): Promise<void> {
  for (let i = 0; i < 8 && !(await focused(page))?.includes(text); i++) await press(page, key);
  await expect.poll(() => focused(page)).toContain(text);
}

// TV-FEEL N9 and N8, at a TV's layout: Home's notice opens Needs attention
// with the ring in sight, and what a press opens comes into sight with it.
test('needs attention by remote: the ring and what it opens are on screen, Back leaves', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('kinemaMockReview', 'items'));
  await open(page, 'windows');
  await tvMode(page);
  await openReview(page);
  await expect.poll(() => focused(page)).toContain('Fixture.Movie');
  await expect.poll(() => focusedOnScreen(page)).toBe(true);

  await press(page, 'ArrowRight');
  await ringTo(page, 'ArrowDown', 'Search for the right title');
  await press(page, 'Enter');
  await expect(page.locator('.fm-main .fixmatch-input')).toBeVisible();
  await press(page, 'ArrowDown');
  await expect.poll(() => focusedOnScreen(page)).toBe(true);

  // Back closes what was opened, then the page, onto the button it came from.
  await press(page, 'ArrowUp');
  await press(page, 'Escape');
  await expect(page.locator('.fm-main .fixmatch-input')).toHaveCount(0);
  await press(page, 'Escape');
  await expect.poll(() => focused(page)).toMatch(/^Review 3 items/);
});

// One press answers one file (round 19): the ring goes on to the next file's
// first cover, and an OK held down links nothing more.
test('needs attention: one press answers a file, and a held OK does not answer the next', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('kinemaMockReview', 'items');
    localStorage.setItem('kinemaMockTmdb', '1');
  });
  await open(page, 'windows');
  await openReview(page);
  await expect(page.locator('.fixmatch h2')).toContainText('Fixture.Movie');
  await expect(page.locator('.fm-cover-column b').first()).toHaveText('Example Film');
  await expect.poll(() => focused(page)).toContain('no poster');

  // Held: the key goes down once and repeats, as a remote's does.
  await page.keyboard.down('Enter');
  await expect(page.getByText('Linked 1 file to “Example Film”.')).toBeVisible();
  await expect(page.locator('.fixmatch h2')).toContainText('Sample Series');
  await expect.poll(() => focused(page)).toContain('no poster');
  for (let i = 0; i < 6; i++) {
    await pause(page, 60, 'a held key repeats about this often');
    await page.keyboard.down('Enter');
  }
  await page.keyboard.up('Enter');
  await expect(page.locator('.fixmatch h2')).toContainText('Sample Series');
  await expect(page.locator('.fm-row', { hasText: 'Sample Series' })).toHaveCount(1);
});

// INBOX 121: a search that failed said "Try again" with nothing to press, and
// the file was never asked about again.
test('needs attention: a failed search has a Try again that asks once more', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('kinemaMockReview', 'items');
    // A search that takes a while, so the ring is seen while it looks.
    localStorage.setItem('kinemaMockSlowSearch', '1');
  });
  await open(page, 'windows');
  await openReview(page);
  const failed = page.locator('.fm-main .fixmatch-error');
  await expect(failed).toBeVisible();
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('Try again');

  // Still no answer: the words come back, the ring has not moved.
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('Trying…');
  await expect.poll(() => focused(page)).toBe('Try again');
  await expect(failed).toBeVisible();

  // The service answers: the covers, with the ring on the first.
  await page.evaluate(() => localStorage.setItem('kinemaMockTmdb', '1'));
  await press(page, 'Enter');
  await expect(page.locator('.fm-cover-column b').first()).toHaveText('Example Film');
  await expect.poll(() => focused(page)).toContain('no poster');
  await expect(failed).toHaveCount(0);
});

// Round 8 L3: Worth a look. Matches an older version made that today's rules
// read differently wait at the top of Needs attention, each saying why;
// "Keep as it is" takes one off and the ring goes to the next, by keys alone.
test('worth a look: the reason is said, and Keep as it is takes an entry off', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kinemaMockWorth', '1'));
  await open(page, 'windows');
  await openReview(page);
  await expect(page.locator('.fixmatch-worth h3')).toHaveText('Worth a look');

  await expect.poll(() => focused(page)).toContain('Back to the Future (1985)');
  await expect.poll(() => focused(page)).toContain("The file's own name says Part 2");
  await press(page, 'Enter');
  // Open: its file, Keep as it is, then the search for what the name says now.
  await expect(page.locator('.fixmatch-row.open .fixmatch-files')).toHaveText(
    'Back to the Future Part II.mkv'
  );
  await expect(page.locator('.fixmatch-row.open .fixmatch-input')).toHaveValue(
    'Back to the Future Part 2'
  );
  await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toBe('Keep as it is');
  await press(page, 'Enter');
  await expect(page.getByText('Kept 1 file with “Back to the Future” (1985).')).toBeVisible();
  // The next entry has the ring; the kept one is gone.
  await expect.poll(() => focused(page)).toContain('says Part 3');
  await expect(page.locator('.fixmatch-worth .fixmatch-summary')).toHaveCount(2);

  await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toContain('Dune (2021)');
  await expect.poll(() => focused(page)).toContain('the file gives no year');
});

// A season whose episodes were each linked to something of their own name is one
// row, one search and one link, by keys alone.
test('worth a look: the episodes of one show are put right together', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('kinemaMockWorth', 'show');
    localStorage.setItem('kinemaMockTmdb', '1');
  });
  await open(page, 'windows');
  await openReview(page);
  await expect(page.locator('.fixmatch-worth .fixmatch-summary')).toHaveCount(1);
  await expect.poll(() => focused(page)).toContain('Lantern Road · 3 files · series');
  await expect
    .poll(() => focused(page))
    .toContain('They are linked to “Two Bells”, “Fog” and “The Quiet Harbour”.');

  await press(page, 'Enter');
  await expect(page.locator('.fixmatch-row.open .fixmatch-files li').first()).toHaveText(
    'S01E01 - Two Bells.mkv · linked to “Two Bells” (2001)'
  );
  await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toBe('Keep them as they are');
  await press(page, 'ArrowDown');
  await expect(page.locator('.fixmatch-row.open .fixmatch-input')).toHaveValue('Lantern Road');
  await press(page, 'Enter');
  await expect(page.locator('.fixmatch-results')).toBeVisible();
  await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toBe('Link 3 files');
  await press(page, 'Enter');
  await expect(page.getByText(/Linked 3 files to “/)).toBeVisible();
  await expect(page.locator('.fixmatch-worth')).toHaveCount(0);
});

// LOCAL-MEDIA.md phase 3: what no database lists is kept under its own name,
// renamed on its own page, and sent back to be matched after all — the whole
// way by remote.
test('add without a match, edit its details, and send it back to find a match', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('kinemaMockReview', 'items');
    // The picture the system's file picker answers with.
    localStorage.setItem('kinemaMockPick', 'D:\\Pictures\\summer-poster.jpg');
  });
  await open(page, 'windows');
  const placeholder = () =>
    page.evaluate(() => document.querySelector('.focused')?.getAttribute('placeholder'));
  await openReview(page);

  // The series' row, chosen; "Keep them under their own name", and the name it came with.
  await expect.poll(() => focused(page)).toContain('Fixture.Movie');
  await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toContain('Sample Series');
  await press(page, 'Enter');
  await press(page, 'ArrowRight');
  await ringTo(page, 'ArrowDown', 'Search for the right title');
  await ringTo(page, 'ArrowRight', 'Keep them under their own name');
  await press(page, 'Enter');
  for (let i = 0; i < 4 && (await placeholder()) !== 'Name'; i++) await press(page, 'ArrowDown');
  expect(await placeholder()).toBe('Name');
  await expect(page.locator('.fixmatch-local .fixmatch-input').first()).toHaveValue('Sample Series');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Our Holiday');
  await press(page, 'Enter');
  await expect(page.getByText('Added “Our Holiday” to TV shows without a match.')).toBeVisible();
  // Gone from the queue, and the ring on what is left rather than lost.
  await expect.poll(() => focused(page)).toContain('Fixture.Movie');
  await expect(page.locator('.fm-row', { hasText: 'Sample Series' })).toHaveCount(0);

  // In TV shows, newest first.
  for (let i = 0; i < 8 && !(await focused(page))?.startsWith('Settings'); i++) {
    await press(page, 'ArrowUp');
  }
  await press(page, 'ArrowLeft', 3);
  await expect.poll(() => focused(page)).toBe('TV shows');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toContain('Our Holiday');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('Play S02E03');

  // Renamed under More, beside My list.
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('My list');
  await fromMore(page, 'Edit details');
  await expect.poll(placeholder).toBe('Name');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Summer by the Sea');
  // A description and a poster of one's own (GitHub #36), by remote keys.
  await press(page, 'ArrowDown');
  await expect.poll(placeholder).toBe('Description');
  await page.keyboard.type('Two weeks at the coast, filmed on a phone.');
  await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toBe('Choose a poster…');
  // The page asks for the picked file at once (the mock has no such file, so
  // only the request proves it; the drawn poster then stands in).
  const asked = page.waitForRequest((r) => r.url().includes('summer-poster'));
  await press(page, 'Enter');
  await asked;
  await press(page, 'ArrowUp');
  await expect.poll(placeholder).toBe('Description');
  await press(page, 'Enter');
  await expect(page.locator('.detail h1')).toHaveText('Summer by the Sea');
  await expect(page.locator('.detail-overview')).toHaveText('Two weeks at the coast, filmed on a phone.');
  await expect.poll(() => focused(page)).toBe('More');

  // Find a match: back in the queue.
  await fromMore(page, 'Find a match');
  await expect(page.locator('.fixmatch h1')).toHaveText('Needs attention');
  await expect(page.locator('.fm-row', { hasText: 'Sample Series' })).toHaveCount(1);
});

// Matched by hand afterwards (or with a TMDB key added since), nothing waits
// any more, and Home stops saying that films do (owner, 2026-10-09).
test("the startup scan's notice: Wikipedia's line goes once nothing waits", async ({ page }) => {
  const busy = 'A film: Wikimedia is busy: Wikidata query: HTTP 503';
  await page.addInitScript((e) => {
    localStorage.setItem('kinemaMockScanErrors', e);
    if (!sessionStorage.getItem('reviewSet')) {
      localStorage.setItem('kinemaMockReview', '2');
      sessionStorage.setItem('reviewSet', '1');
    }
  }, JSON.stringify([busy]));
  await open(page, 'windows');
  const notice = page.locator('.home-notice-scan .home-notice-text');
  await expect(notice).toHaveText(
    'Wikipedia was busy, so some films wait to be matched until the next scan'
  );

  // Both matched in Settings; back on Home, the line is gone.
  await page.evaluate(() => localStorage.setItem('kinemaMockReview', '0'));
  // One Up: an empty Continue Watching once caught it, with this line
  // pushing Home down, and the ring vanished.
  await press(page, 'ArrowUp');
  await expect.poll(() => focused(page)).toBe('Home');
  await press(page, 'ArrowRight', 5);
  // With its badge: still 2 to review when Home was read.
  await expect.poll(() => focused(page)).toBe('Settings2');
  await press(page, 'Enter');
  await expect(page.locator('.settings-section').first()).toBeVisible();
  // Settings read the queue again, and the badge above it follows at once —
  // it used to keep its 2 until another tab was opened.
  await expect(page.locator('.top-nav .nav-badge')).toHaveCount(0);
  await press(page, 'Escape');
  await expect.poll(() => focused(page)).toContain('Play');
  await expect(notice).toHaveCount(0);
});

for (const [label, system, noPower, choices] of [
  ['windows', 'windows', false, ['Close Skrin', 'Put the PC to sleep', 'Shut down the PC', 'Cancel']],
  ['linux', 'linux', false, ['Close Skrin', 'Put the PC to sleep', 'Shut down the PC', 'Cancel']],
  // A system whose logind will not let Skrin, or has none (power.rs).
  ['linux without logind', 'linux', true, ['Close Skrin', 'Cancel']],
] as const) {
  test(`Leave offers what ${label} can do`, async ({ page }) => {
    if (noPower) await page.addInitScript(() => localStorage.setItem('kinemaMockNoPower', '1'));
    await open(page, system);
    await tvMode(page);
    await press(page, 'Escape');
    await expect(page.locator('.leave-skrin').getByRole('button')).toHaveText([...choices]);
    await expect.poll(() => focused(page)).toBe('Close Skrin');
    await press(page, 'ArrowDown', choices.length - 1);
    await expect.poll(() => focused(page)).toBe('Cancel');
  });
}

for (const [system, sections] of [
  ['windows', ['Screen', 'Sound', 'Your equipment']],
  // Linux: sound, what it cannot do yet, then the equipment it can see.
  ['linux', ['Sound', 'Picture & sound', 'Your equipment']],
] as const) {
  test(`Picture & sound shows what ${system} can do`, async ({ page }) => {
    await open(page, system);
    await press(page, 'ArrowUp', 2);
    await expect.poll(() => focused(page)).toBe('Home');
    await press(page, 'ArrowRight', 5);
    await expect.poll(() => focused(page)).toBe('Settings');
    await press(page, 'Enter');
    await expect.poll(() => focused(page)).toBe('Library');
    // A column down the left at this width (a row of tabs when narrower).
    // Past Home and Playback (Home since round 14, D3).
    await press(page, 'ArrowDown', 3);
    await expect.poll(() => focused(page)).toBe('Picture & sound');
    await press(page, 'Enter');
    await expect(page.locator('.settings-section h2')).toHaveText([...sections]);
    // Nothing about Windows' mixer where there is none.
    const equipment = page
      .locator('.settings-section')
      .filter({ has: page.locator('h2', { hasText: 'Your equipment' }) });
    await expect(equipment).toContainText(system === 'linux' ? 'What Linux reports' : 'What Windows reports');
    if (system === 'linux') await expect(equipment).not.toContainText('Windows');
  });
}

test('Identify / Edit metadata on the title page: its files and the queue’s search, by remote; Back closes it, Unlink all goes to the queue', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('kinemaMockVersions', '1'));
  // A window narrow enough that the row under the title wraps on every
  // engine: Right still reaches the button on the second line.
  await page.setViewportSize({ width: 1000, height: 720 });
  await open(page, 'windows');
  for (let i = 0; i < 6 && !(await focused(page))?.startsWith('Example Film'); i++) {
    await press(page, 'ArrowDown');
  }
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('Play');
  // Its sound and subtitles arrive a moment after the page; the row is whole then.
  const row = page.locator('.detail-actions button');
  await expect(row.filter({ hasText: 'subtitles' })).toBeVisible();
  // Right walks the row in reading order, over the line it wraps at, to the
  // last button; Left walks it back.
  const names = (await row.allTextContents()).map((t) => t.trim());
  expect(names.at(-1)).toBe('More');
  for (const name of names.slice(1)) {
    await press(page, 'ArrowRight');
    await expect.poll(() => focused(page)).toBe(name);
  }
  for (const name of names.slice(0, -1).reverse()) {
    await press(page, 'ArrowLeft');
    await expect.poll(() => focused(page)).toBe(name);
  }
  for (let i = 1; i < names.length; i++) await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('More');

  // Opens on the folder's row; under it the search, the title's name in it.
  await fromMore(page, 'Identify / Edit metadata');
  const dialog = page.locator('[role="dialog"][aria-label="Identify / Edit metadata"]');
  await expect(dialog).toContainText('linked to “Example Film” (2017)');
  await expect(dialog.locator('.fixmatch-input')).toHaveValue('Example Film');
  await expect.poll(() => focused(page)).toMatch(/^Example Film \(2017\)/);
  // The poster step between the files and the search (round 12b).
  await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toBe('Choose the poster…');
  await press(page, 'ArrowDown');
  await expect.poll(() => page.evaluate(() => document.activeElement?.className ?? '')).toContain('fixmatch-input');

  // Back closes it; the ring is back on the button.
  await press(page, 'Escape');
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => focused(page)).toBe('More');

  // Again, down to Unlink all: the files wait in Needs attention, which opens.
  await fromMore(page, 'Identify / Edit metadata');
  await expect(dialog).toHaveCount(1);
  // Down to the foot row (either of its two, by each engine's measure), then along it.
  for (let i = 0; i < 6 && !/^(Unlink all, decide later|Close)$/.test((await focused(page)) ?? ''); i++) {
    await press(page, 'ArrowDown');
  }
  for (let i = 0; i < 2 && (await focused(page)) !== 'Unlink all, decide later'; i++) await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('Unlink all, decide later');
  await press(page, 'Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.fixmatch h1')).toHaveText('Needs attention');
});
