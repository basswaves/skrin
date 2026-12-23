/**
 * Keyboard flows (split from keyboard.e2e.ts, 2026-10-29): Settings → Playback and first start.
 * Keys only, in each engine `playwright.config.ts` lists. Nothing here touches
 * the mouse: one stray hover repairs focus and hides the failure
 * (CONTRIBUTING, "Two failure modes"). Shared helpers: kb.ts.
 */
import { expect, test, type Page } from '@playwright/test';
import { ON_A_TV, chooseFirstFolder, firstStartToScan, focused, open, pause, press } from './kb';

const setting = (page: Page, key: string) =>
  page.evaluate(async (k) => {
    const path = '/src/metadata/api.ts';
    const api = await import(/* @vite-ignore */ path);
    return api.getSetting(k) as Promise<string | null>;
  }, key);

test('Settings → Playback: Look is Auto, Full or Light, by remote, and Light drops the blur', async ({
  page,
}) => {
  await open(page, 'windows');
  await press(page, 'ArrowUp', 2);
  await press(page, 'ArrowRight', 5);
  await expect.poll(() => focused(page)).toBe('Settings');
  await press(page, 'Enter');
  await press(page, 'ArrowDown');
  for (let i = 0; i < 6 && (await focused(page)) !== 'Playback'; i++) await press(page, 'ArrowDown');
  await press(page, 'Enter');
  await expect(page.locator('.settings-section h2').first()).toHaveText('Playback');

  const row = page.locator('.choice-row', { has: page.locator('.choice-label', { hasText: /^Look$/ }) });
  await expect(row.locator('.choice')).toHaveText(['Auto', 'Full', 'Light']);
  // Reach the row with Down, as a remote would.
  const onLook = () =>
    page.evaluate(() => !!document.querySelector('.focused')?.closest('[aria-label="Look"]'));
  await press(page, 'ArrowRight');
  for (let i = 0; i < 12 && !(await onLook()); i++) await press(page, 'ArrowDown');
  expect(await onLook()).toBe(true);

  // Auto says what it chose; either way the page carries one of the two looks.
  await expect(row.locator('.choice-hint')).toContainText(/^Auto (chose (Full|Light): |is still looking)/);
  const look = () => page.evaluate(() => document.documentElement.dataset.look);
  await expect.poll(look).toMatch(/^(full|light)$/);
  const blur = () =>
    page.evaluate(() => getComputedStyle(document.querySelector('.top-nav')!).backdropFilter);

  // Move to Light: the chosen one is marked, the page is light, the blur is gone.
  const toward = async (label: string, key: string) => {
    for (let i = 0; i < 3 && (await focused(page)) !== label && (await focused(page)) !== label; i++) {
      await press(page, key);
    }
  };
  await toward('Light', 'ArrowRight');
  await press(page, 'Enter');
  await expect(row.locator('.choice.chosen')).toHaveText('Light');
  await expect.poll(look).toBe('light');
  await expect.poll(blur).toBe('none');
  await expect(row.locator('.choice-hint')).toHaveCount(0);
  // The ring is still on the control: focus stays clearly visible.
  await expect.poll(() => focused(page)).toBe('Light');

  await toward('Full', 'ArrowLeft');
  await press(page, 'Enter');
  await expect(row.locator('.choice.chosen')).toHaveText('Full');
  await expect.poll(look).toBe('full');
  await expect.poll(blur).not.toBe('none');

  await toward('Auto', 'ArrowLeft');
  await press(page, 'Enter');
  await expect(row.locator('.choice.chosen')).toHaveText('Auto');
  await expect(row.locator('.choice-hint')).toContainText('Auto');
});

test('first start: how it looks, two folders, scan and yes, all by remote', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kinemaMockEmpty', '1'));
  await page.goto('/');

  // Asked first, and nothing chosen for the person. No top bar to go Up into.
  await expect.poll(() => focused(page)).toBe(ON_A_TV);
  await expect(page.locator('.top-nav')).toBeHidden();
  await press(page, 'ArrowUp');
  await expect.poll(() => focused(page)).toBe(ON_A_TV);
  await press(page, 'Enter');
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.tv)).toBe('on');

  // Movies is being chosen as the page opens: a drive, a folder, use it.
  await expect.poll(() => focused(page)).toBe('Videos');
  await expect(page.locator('.folder-pane h2')).toHaveText('Choose your movies folder');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('Phone');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('Use “Phone”');
  // The top of the browser is the top of the page.
  await press(page, 'ArrowUp');
  await expect.poll(() => focused(page)).toBe('Use “Phone”');
  await press(page, 'Enter');

  // On to the next kind without a folder; choosing it is one more press.
  await expect.poll(() => focused(page)).toContain('TV shows');
  await press(page, 'Enter');
  await expect(page.locator('.folder-pane h2')).toHaveText('Choose your TV shows folder');
  await expect.poll(() => focused(page)).toBe('Videos');
  await press(page, 'ArrowUp');
  await press(page, 'Escape');
  // Back with the drives showing closes the browser, onto its kind.
  await expect(page.locator('.folder-pane')).toHaveCount(0);
  await expect.poll(() => focused(page)).toContain('TV shows');

  // Back from the page itself is the question before.
  await press(page, 'Escape');
  await expect.poll(() => focused(page)).toBe(ON_A_TV);
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('Scan my library');
  await press(page, 'Enter');

  // The last page: what was found, and the ring on Yes. Nothing set yet.
  await expect(page.locator('.first-start h1')).toHaveText('Skrin found your TV and receiver');
  await expect.poll(() => focused(page)).toBe('Yes, use them');
  await expect(page.locator('.fs-points li')).toHaveCount(3);
  expect(await setting(page, 'audio_direct')).toBeNull();
  expect(await setting(page, 'setup_pages')).toBe('open');
  await expect(page.locator('.fs-scanning')).toContainText('Your library is ready.');

  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toContain('Play');
  await expect.poll(() => setting(page, 'setup_pages')).toBe('done');
  for (const key of ['audio_direct', 'display_switch_refresh', 'display_switch_hdr']) {
    expect(await setting(page, key)).toBe('on');
  }
  // What is no longer asked keeps its default: a Skip button, not skipping.
  expect(await setting(page, 'skip_mode')).toBeNull();

  // Settings → Library → Run setup again: from the first page, and "Leave them
  // as they are" leaves what was answered.
  await press(page, 'ArrowUp', 2);
  await expect.poll(() => focused(page)).toBe('Home');
  await press(page, 'ArrowRight', 5);
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('Library');
  await press(page, 'ArrowRight');
  for (let i = 0; i < 30 && (await focused(page)) !== 'Run setup again'; i++) await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toBe('Run setup again');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe(ON_A_TV);
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('Scan my library');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('Yes, use them');
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('Leave them as they are');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toContain('Play');
  await expect.poll(() => setting(page, 'setup_pages')).toBe('done');
  expect(await setting(page, 'audio_direct')).toBe('on');
});

/*
 * A folder below a drive was stored as `C:\/fixture`: its films played with both
 * times `--:--` and could not be moved in (GitHub #85, #88).
 */
test('first start: a folder chosen on a drive is stored as Windows writes it, and its film has times', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('kinemaMockEmpty', '1'));
  await page.goto('/');
  await expect.poll(() => focused(page)).toBe(ON_A_TV);
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('Videos');
  await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toContain('Local disk (C:)');
  await press(page, 'Enter');
  // Two levels down and one up again: each is read, and named as it is.
  await expect.poll(() => focused(page)).toBe('fixture');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('Example Show');
  await press(page, 'Enter');
  await expect(page.locator('.folder-where')).toHaveText('Local disk (C:) › fixture › Example Show');
  await expect.poll(() => focused(page)).toBe('Season 1');
  await press(page, 'Escape');
  await expect.poll(() => focused(page)).toBe('Example Show');
  await press(page, 'ArrowUp');
  await expect.poll(() => focused(page)).toBe('Use “fixture”');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toContain('TV shows');
  const stored = () =>
    page.evaluate(async () => {
      const path = '/src/library/api.ts';
      const api = await import(/* @vite-ignore */ path);
      return ((await api.listLibraryRoots()) as { path: string }[]).map((r) => r.path);
    });
  expect(await stored()).toEqual(['C:\\fixture']);

  for (let i = 0; i < 4 && (await focused(page)) !== 'Scan my library'; i++) await press(page, 'ArrowDown');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('Yes, use them');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toContain('Play');
  await press(page, 'Enter');
  const times = page.locator('.player-time');
  await expect(times.last()).toHaveText(/^\d+:\d\d(:\d\d)?$/);
  await expect(times.first()).toHaveText(/^\d+:\d\d$/);
  const at = () =>
    page.evaluate(() => (window as unknown as { __fakeMpv: { position: number; path: string } }).__fakeMpv);
  expect((await at()).path).toMatch(/^C:\\fixture\\/);
  const before = (await at()).position;
  await press(page, 'ArrowRight');
  await expect.poll(async () => (await at()).position).toBeGreaterThan(before + 5);
});

test('first start: Leave them as they are sets what Off sets, Choose one by one opens the three', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('kinemaMockEmpty', '1'));
  await firstStartToScan(page, 'windows');
  await expect.poll(() => focused(page)).toBe('Yes, use them');
  await press(page, 'ArrowRight', 2);
  await expect.poll(() => focused(page)).toBe('Choose one by one');
  await press(page, 'Enter');
  await expect(page.locator('.first-start h1')).toHaveText('Choose one by one');
  await expect(page.locator('.fs-choices .choice-label')).toHaveText([
    'Original sound to the receiver',
    'Match the screen to the video',
    'Automatic HDR',
  ]);
  // Back returns to the question.
  await press(page, 'Escape');
  await expect.poll(() => focused(page)).toBe('Yes, use them');
  await press(page, 'ArrowRight');
  await press(page, 'Enter');
  await expect.poll(() => setting(page, 'setup_pages')).toBe('done');
  for (const key of ['audio_direct', 'display_switch_refresh', 'display_switch_hdr']) {
    expect(await setting(page, key)).toBe('off');
  }
});

test('first start: with nothing to ask there is only the scan and the way on', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('kinemaMockSystem', 'android');
    localStorage.setItem('kinemaMockEmpty', '1');
  });
  await firstStartToScan(page, 'android');
  await expect(page.locator('.fs-points')).toHaveCount(0);
  await expect(page.locator('.fs-acts button')).toHaveText(['Go to my library']);
  await expect.poll(() => focused(page)).toBe('Go to my library');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toContain('Play');
  await expect.poll(() => setting(page, 'setup_pages')).toBe('done');
});

for (const system of ['android', 'windows'] as const) {
  test(`${system}: a first scan ${
    system === 'android' ? 'keeps the screen on until it ends' : 'leaves the screen alone'
  }, and a later one does too`, async ({ page }) => {
    await page.addInitScript((s) => {
      if (s === 'android') localStorage.setItem('kinemaMockSystem', 'android');
      localStorage.setItem('kinemaMockEmpty', '1');
    }, system);
    await firstStartToScan(page, system);
    const asked = () =>
      page.evaluate(() => (window as unknown as { __screenHold?: boolean[] }).__screenHold ?? []);
    if (system === 'android') {
      await expect.poll(asked).toEqual([true, false]);
      await expect.poll(() => setting(page, 'first_scan')).toBe('');
    } else {
      await pause(page, 300, 'nothing should come; there is no event for that');
      expect(await asked()).toEqual([]);
      expect(await setting(page, 'first_scan')).toBeNull();
    }

    // The library has its files now: another scan asks nothing of the screen.
    const before = await asked();
    await page.evaluate(async () => {
      const path = '/src/library/pipeline.ts';
      const pipeline = await import(/* @vite-ignore */ path);
      await pipeline.runScanPipeline();
    });
    expect(await asked()).toEqual(before);
  });
}

test('Android: a folder on a USB drive, chosen in Skrin’s own browser', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 });
  await page.addInitScript(() => {
    localStorage.setItem('kinemaMockSystem', 'android');
    localStorage.setItem('kinemaMockEmpty', '1');
  });
  await page.goto('/');
  const storage = () =>
    page.evaluate(
      () => (window as unknown as { __kinemaMock: { storage: { read: string; asked: number } } })
        .__kinemaMock.storage
    );
  // Movies is being chosen: Android is asked once, then the drives.
  await expect(page.locator('.folder-pane h2')).toHaveText('Choose your movies folder');
  await expect.poll(() => focused(page)).toBe('USB driveUSB drive or card');
  expect(await storage()).toEqual(expect.objectContaining({ read: 'granted', asked: 1 }));
  // The subtitles' permission is offered, not required; once given, the
  // offer goes and the ring is back on the drives.
  await expect(page.locator('.folder-pane')).toContainText('All files access');
  // Past the drives and Network drives.
  await press(page, 'ArrowDown', 3);
  await expect.poll(() => focused(page)).toBe('Allow all files');
  await press(page, 'Enter');
  await expect(page.locator('.folder-pane')).not.toContainText('All files access');
  await expect.poll(() => focused(page)).toBe('USB driveUSB drive or card');

  // Into the drive, then Films; the ring lands on the first folder each time.
  await press(page, 'Enter');
  await expect(page.locator('.folder-where')).toHaveText('USB drive');
  await expect.poll(() => focused(page)).toBe('Films');
  await press(page, 'Enter');
  await expect(page.locator('.folder-where')).toHaveText('USB drive › Films');
  await expect.poll(() => focused(page)).toBe('A film (2001)');

  // Back goes up a level, onto the folder come out of.
  await press(page, 'Escape');
  await expect(page.locator('.folder-where')).toHaveText('USB drive');
  await expect.poll(() => focused(page)).toBe('Films');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('A film (2001)');

  // Use is one press up; the browser closes, the root is added and the ring
  // goes on to the next kind.
  await press(page, 'ArrowUp');
  await expect.poll(() => focused(page)).toBe('Use “Films”');
  await press(page, 'Enter');
  await expect(page.locator('.folder-pane')).toHaveCount(0);
  await expect.poll(() => focused(page)).toContain('TV shows');
  await expect(page.locator('.fs-slot').first()).toContainText('/storage/1A2B-3C4D/Films');

  // Opened again and left with Back from the drives: nothing chosen, and the
  // permission is not asked for again.
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('USB driveUSB drive or card');
  await press(page, 'Escape');
  await expect(page.locator('.folder-pane')).toHaveCount(0);
  await expect.poll(() => focused(page)).toContain('TV shows');
  expect((await storage()).asked).toBe(1);
});

test('Android: Picture & sound is one switch, on, and says what the system does', async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 540 });
  await page.addInitScript(() => localStorage.setItem('kinemaMockSystem', 'android'));
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await press(page, 'ArrowUp', 2);
  await press(page, 'ArrowRight', 5);
  await expect.poll(() => focused(page)).toBe('Settings');
  await press(page, 'Enter');
  await press(page, 'ArrowDown');
  for (let i = 0; i < 6 && (await focused(page)) !== 'Picture & sound'; i++) {
    await press(page, 'ArrowDown');
  }
  await press(page, 'Enter');
  const section = page.locator('.settings-section');
  await expect(section.locator('h2')).toHaveText(['Picture & sound']);
  // On before anyone chose: nothing stored, the tick on On.
  await expect(section.locator('button.chosen')).toHaveText(['On']);
  await expect(section).toContainText('HDR10 and HLG');
  // What the system reports, and what the player did with the last film.
  await expect(section).toContainText('Android reports that the TV or receiver takes');
  await expect(section).toContainText(
    'Last film: its DTS-HD 5.1 sound was turned into ordinary sound on this device.'
  );
  // Nothing of the desktop's per-device settings.
  await expect(section).not.toContainText('Every screen that can');

  // Off, by remote, is stored.
  await press(page, 'ArrowRight');
  for (let i = 0; i < 4 && (await focused(page)) !== 'Off'; i++) await press(page, 'ArrowLeft');
  await expect.poll(() => focused(page)).toBe('Off');
  await press(page, 'Enter');
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = '/src/metadata/api.ts';
        const api = await import(/* @vite-ignore */ path);
        return api.getSetting('display_match') as Promise<string | null>;
      })
    )
    .toBe('off');
});

test('Android: refused, the folder browser says where to allow it', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 });
  await page.addInitScript(() => {
    localStorage.setItem('kinemaMockSystem', 'android');
    localStorage.setItem('kinemaMockEmpty', '1');
    localStorage.setItem('kinemaMockStorageRefused', '1');
  });
  await page.goto('/');
  await expect(page.locator('.folder-pane')).toContainText('Apps → Skrin → Permissions');
  await expect.poll(() => focused(page)).toBe('Ask again');
  await press(page, 'Escape');
  await expect(page.locator('.folder-pane')).toHaveCount(0);
});

test('Android: always the TV layout, never asked how it looks', async ({ page }) => {
  // A TV's screen as Android's WebView gives it to the page: a 1080p TV at
  // twice the density, as on the emulated TV and on a real box.
  await page.setViewportSize({ width: 960, height: 540 });
  await page.addInitScript(() => {
    localStorage.setItem('kinemaMockSystem', 'android');
    localStorage.setItem('kinemaMockEmpty', '1');
  });
  await page.goto('/');
  const tv = () => page.evaluate(() => document.documentElement.dataset.tv);

  await expect.poll(() => focused(page)).toBe('USB driveUSB drive or card');
  await expect(page.locator('.fs-way li')).toHaveText(['Your movies and shows', 'Picture & sound']);
  expect(await tv()).toBe('on');
  // Where first start starts, so wholly on screen (it sat half off a TV).
  await expect
    .poll(() =>
      page.evaluate(() => {
        const box = document.querySelector('.focused')?.getBoundingClientRect();
        return box ? box.bottom <= window.innerHeight && box.top >= 0 : false;
      })
    )
    .toBe(true);
  // F11 and Ctrl+Shift+T switch a desktop's layout; here there is no desk.
  await press(page, 'F11');
  await press(page, 'Control+Shift+T');
  expect(await tv()).toBe('on');

  await chooseFirstFolder(page, 'android');
  for (let i = 0; i < 4 && (await focused(page)) !== 'Scan my library'; i++) await press(page, 'ArrowDown');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toBe('Go to my library');
  await press(page, 'Enter');
  await expect.poll(() => focused(page)).toContain('Play');

  // Settings → Playback has no desk-or-TV row, and the key list no F11.
  await press(page, 'ArrowUp', 2);
  await press(page, 'ArrowRight', 5);
  await expect.poll(() => focused(page)).toBe('Settings');
  await press(page, 'Enter');
  await press(page, 'ArrowDown');
  for (let i = 0; i < 6 && (await focused(page)) !== 'Playback'; i++) await press(page, 'ArrowDown');
  await press(page, 'Enter');
  await expect(page.locator('.settings-section h2').first()).toHaveText('Playback');
  await expect(page.locator('.settings-section')).not.toContainText('Where Skrin is used');
  await press(page, '?');
  await expect(page.locator('.shortcuts')).toBeVisible();
  await expect(page.locator('.shortcuts')).not.toContainText('F11');
  await expect(page.locator('.shortcuts')).not.toContainText('Fullscreen');
  // The remote's names for the keys, the keyboard's in one group under them.
  await expect(page.locator('.shortcuts h3')).toHaveText([
    'Getting around',
    'While something is playing',
    'With a keyboard',
  ]);
  await expect(page.locator('.shortcuts')).toContainText('OKChoose the highlighted thing');
  await expect(page.locator('.shortcuts')).toContainText('BackGo back');
  expect(await tv()).toBe('on');
});

test('first start: a first scan with the services unreachable says the internet, not the names (A2-01)', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('kinemaMockEmpty', '1');
    localStorage.setItem('kinemaMockNoMatch', '1');
    // The scanner's own words when the lookups got no connection (reach.ts).
    localStorage.setItem('kinemaMockScanErrors', JSON.stringify(['TMDB could not be reached']));
  });
  await firstStartToScan(page, 'windows');
  await expect.poll(() => focused(page)).toBe('Yes, use them');
  await press(page, 'Enter');
  await expect(page.locator('.first-start')).toHaveCount(0);

  await expect(page.locator('.browse-notice')).toContainText('could not reach the services');
  await expect(page.locator('.nothing-named h1')).toContainText('could not reach the internet to name');
  await expect(page.locator('.nothing-named')).toContainText('nothing needs renaming');
  await expect(page.locator('.nothing-named h1')).not.toContainText('could not name');
});

test('first start: a folder whose files all go unnamed ends on what was found, never Welcome again', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('kinemaMockEmpty', '1');
    localStorage.setItem('kinemaMockNoMatch', '1');
    localStorage.setItem('kinemaMockReview', 'items');
    // The count of files to review arrives after Home is up, as in the real
    // app: the ring still ends on Review them.
    localStorage.setItem('kinemaMockSlowReview', '6000');
  });
  await firstStartToScan(page, 'windows');
  await expect.poll(() => focused(page)).toBe('Yes, use them');
  await press(page, 'Enter');
  await expect(page.locator('.first-start')).toHaveCount(0);

  // Not the Welcome page and its setup again (INBOX #10): what was found.
  await expect(page.locator('.nothing-named h1')).toContainText('could not name them');
  await expect(page.locator('.first-start')).toHaveCount(0);
  await expect(page.locator('.nothing-named button', { hasText: 'Review them' })).toHaveCount(0);
  await expect.poll(() => focused(page)).toBe('Add another folder');
  await expect.poll(() => focused(page), { timeout: 15_000 }).toBe('Review them');
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toBe('Add another folder');

  // Review them opens Needs attention.
  await press(page, 'ArrowLeft');
  await press(page, 'Enter');
  await expect(page.locator('.fixmatch h1')).toHaveText('Needs attention');
});
