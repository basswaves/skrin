/**
 * A question the first view waits for can be lost on its way, or its answer on
 * the way back, and then neither answers nor fails (GOTCHAS, "One lost
 * answer…"). Each in turn, the first time it is asked: the start comes up all
 * the same, a video Skrin was started for plays, and a child's profile never
 * shows the whole library.
 */
import { expect, test, type Page } from './test';
import { homeReady, prepare, step } from './profiles';
import { focusKey } from './kb';

const HOLIDAY = 'D:\\Videos\\Holiday 2019.mkv';

for (const lost of ['question', 'answer']) {
  const start = async (page: Page, cmd: string, flags: Record<string, string> = {}) => {
    await prepare(page, 'keyboard', { ...flags, kinemaMockLose: `${lost}:${cmd}` });
    await page.goto('/');
  };
  /** It was asked, and lost: else the check proves nothing. */
  const wasLost = (page: Page, cmd: string) =>
    expect
      .poll(() => page.evaluate(() => (window as unknown as { __mockLost?: string[] }).__mockLost))
      .toEqual([`${lost}:${cmd}`]);

  for (const cmd of ['opened_at_launch', 'page_recovery', 'selftest_plan', 'list_profiles', 'current_profile', 'capabilities']) {
    test(`${lost} lost, ${cmd}: Home comes up`, async ({ page }) => {
      await start(page, cmd);
      await wasLost(page, cmd);
      await homeReady(page);
      await expect(page.locator('#starting')).toHaveCount(0);
    });
  }

  for (const cmd of ['opened_at_launch', 'library_file', 'page_recovery']) {
    test(`${lost} lost, ${cmd}: the video Skrin was started for plays, once`, async ({ page }) => {
      await page.addInitScript(() => {
        // Every player there has been, from the first line on.
        const w = window as unknown as { __players: number };
        w.__players = 0;
        new MutationObserver((all) => {
          for (const m of all)
            for (const n of Array.from(m.addedNodes))
              if (n instanceof HTMLElement && (n.matches('.player') || n.querySelector('.player'))) w.__players++;
        }).observe(document, { childList: true, subtree: true });
      });
      await start(page, cmd, { kinemaMockOpen: HOLIDAY });
      await wasLost(page, cmd);
      await expect(page.locator('.player-label')).toContainText('Holiday 2019');
      await expect(page.locator('.home')).toHaveCount(0);
      expect(await page.evaluate(() => (window as unknown as { __players: number }).__players)).toBe(1);
    });
  }

  // What is put away after a page that ended, and the question that starts it.
  for (const cmd of ['page_recovery', 'mpv_started', 'release_audio_device', 'restore_screen', 'set_playing']) {
    test(`${lost} lost, ${cmd}, after a page that ended: Home comes up and says so`, async ({ page }) => {
      await start(page, cmd, { kinemaMockPageEnded: 'ended' });
      await wasLost(page, cmd);
      await homeReady(page);
      await expect(page.getByRole('status').filter({ hasText: 'started again' })).toBeVisible();
    });
  }

  for (const cmd of ['list_profiles', 'current_profile', 'profile_roots', 'system_region']) {
    test(`${lost} lost, ${cmd}: a child still sees only its own titles`, async ({ page }) => {
      await page.addInitScript(() => {
        // Whatever Home shows, for however short a time.
        const w = window as unknown as { __everShown: string };
        w.__everShown = '';
        new MutationObserver(() => {
          const home = document.querySelector('.browse')?.textContent ?? '';
          if (!w.__everShown.endsWith(home)) w.__everShown += ` ${home}`;
        }).observe(document, { childList: true, subtree: true, characterData: true });
      });
      await start(page, cmd, {
        kinemaMockRegion: 'DK',
        kinemaMockFirstName: 'Ann',
        kinemaMockProfiles: JSON.stringify([{ name: 'Ben', child: true, ceiling: '7' }]),
        kinemaMockLastProfile: '2',
        kinemaMockPin: '1234',
        kinemaMockCerts: JSON.stringify({ 'Example Saga': 'DK=15', 'Example Show': 'DK=7' }),
      });
      await expect(page.locator('.profile-picker h1')).toBeVisible();
      await expect.poll(() => focusKey(page)).toBe('profile-pick:2');
      await step(page, 'keyboard', 'ok');
      await wasLost(page, cmd);
      await homeReady(page);
      const shown = () => page.evaluate(() => (window as unknown as { __everShown: string }).__everShown);
      await expect.poll(shown).toContain('Example Show');
      expect(await shown()).not.toContain('Example Saga');
    });
  }

  // Android's player: what a film's start waits for (media3.ts). The clock on the controls
  // moves only when the page hears the player, and the film is opened once.
  for (const cmd of [
    'get_progress',
    'subtitle_files',
    'plugin:media3|register_listener#playback',
    'plugin:media3|open',
    'plugin:media3|state',
    'plugin:media3|screen',
    'plugin:media3|set_mode',
    'plugin:media3|set_paused',
    'plugin:media3|tracks',
  ]) {
    test(`${lost} lost, ${cmd}: a film on Android plays, and the page hears it`, async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-10-02T12:00:00'));
      await start(page, cmd, { kinemaMockSystem: 'android' });
      await expect.poll(() => page.evaluate(() => document.querySelector('.focused')?.textContent ?? '')).toContain('Play');
      await page.clock.setSystemTime(new Date('2026-10-02T12:00:00'));
      await page.keyboard.press('Enter');
      await expect(page.locator('.player')).toBeAttached();
      await wasLost(page, cmd);
      // The clock stands still while the controls are away, so a key brings them back.
      await expect(async () => {
        await page.keyboard.press('ArrowDown');
        await expect(page.locator('.player-time').first()).toHaveText(/^0:(0[3-9]|[1-5])/, { timeout: 1_000 });
      }).toPass({ timeout: 25_000 });
      const fake = await page.evaluate(() => {
        const f = (window as unknown as { __fakeMedia3: { path: string | null; wantPlaying: boolean; commands: { name: string }[] } }).__fakeMedia3;
        return { path: f.path, playing: f.wantPlaying, opens: f.commands.filter((c) => c.name === 'open').length };
      });
      expect(fake).toEqual({ path: expect.stringContaining('Example Film') as unknown, playing: true, opens: 1 });
    });
  }
}
