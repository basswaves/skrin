/**
 * 3D in real 3D (notes/3D.md, phase 2; stereoOutput.ts, stereoView.ts):
 * Settings → Picture & sound → Screen → 3D, by keys and by mouse, says what
 * it read of each screen; a half side-by-side film on a screen in 1920×2205
 * is frame packed by a layout shader, the page and a subtitle shown once in
 * each eye; with "Side by side" chosen it is passed through as stored; in a
 * window it stays 2D. Against `dev:mock` with `kinemaMock3D` (the film as a
 * half side-by-side file) and `kinemaMockPacked` (mockBackend.ts).
 */
import { expect, test, type Page } from './test';
import { focused, focusKey, mpv, open, openTrackTab, pause, press } from './kb';
import { decodePng, meanDifference, spread } from './png';

declare const process: { platform: string };

const stored = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __kinemaMock: { settings: Map<string, string> } }).__kinemaMock.settings.get(
        'stereo_output'
      ) ?? null
  );

/** The mpv commands named `name`, their arguments joined. */
const commands = (page: Page, name: string) =>
  page.evaluate((n) => {
    const f = (window as unknown as { __fakeMpv: { commands: { name: string; args: unknown[] }[] } })
      .__fakeMpv;
    return f.commands.filter((c) => c.name === n).map((c) => c.args.map(String).join(' '));
  }, name);

async function screenSection(page: Page) {
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.settings-nav button', { hasText: 'Picture & sound' }).first().click();
  await expect.poll(() => focusKey(page)).toMatch(/^settings-nav:/);
  return page.locator('.settings-section', { hasText: 'Match the screen to the video' }).locator('.choice-row', {
    has: page.locator('.choice-label', { hasText: /^3D$/ }),
  });
}

test('the 3D row: Auto by default, chosen by keys alone, says what it read', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kinemaMockPacked', 'offered'));
  await open(page, 'windows');
  const row = await screenSection(page);
  await expect(row).toBeVisible();
  await expect(row.locator('.set-explain')).toContainText('offers 1920×2205');
  expect(await stored(page)).toBeNull();

  await press(page, 'ArrowRight');
  for (let i = 0; i < 40 && (await row.locator('.focused').count()) === 0; i++) {
    await press(page, 'ArrowDown');
  }
  await expect(row.locator('.focused')).toHaveCount(1);
  await expect.poll(() => focused(page)).toContain('Auto');
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toContain('Side by side');
  await press(page, 'Enter');
  await expect.poll(() => stored(page)).toBe('sbs');
  await press(page, 'ArrowRight');
  await press(page, 'Enter');
  await expect.poll(() => stored(page)).toBe('tab');
});

test('the 3D row by mouse', async ({ page }) => {
  await open(page, 'windows');
  const row = await screenSection(page);
  await expect(row.locator('.set-explain')).toContainText('no frame-packing mode');
  await row.getByRole('button', { name: 'Top and bottom' }).click();
  await expect.poll(() => stored(page)).toBe('tab');
  await row.getByRole('button', { name: 'Auto' }).click();
  await expect.poll(() => stored(page)).toBe('auto');
});

/** The 3D film, playing full screen. */
async function play3D(
  page: Page,
  packed: 'now' | null,
  setting: string | null,
  system: 'windows' | 'linux' = 'windows'
) {
  await page.clock.setFixedTime(new Date('2026-10-02T12:00:00'));
  await page.addInitScript(
    ([p, s]) => {
      localStorage.setItem('kinemaMock3D', '1');
      if (p) localStorage.setItem('kinemaMockPacked', p);
      else localStorage.removeItem('kinemaMockPacked');
      (window as unknown as { __stereoSetting?: string | null }).__stereoSetting = s;
    },
    [packed, setting] as const
  );
  await open(page, system);
  if (setting) {
    await page.evaluate(async (v) => {
      const path = '/src/metadata/api.ts';
      const api = await import(/* @vite-ignore */ path);
      await api.setSetting('stereo_output', v);
    }, setting);
  }
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  await page.clock.setSystemTime(new Date('2026-10-02T12:00:00'));
  await expect.poll(async () => (await commands(page, 'set')).some((c) => c.startsWith('video-crop'))).toBe(true);
  // On Linux mpv's own window starts full screen; 'f' would leave it.
  if (system === 'linux') return;
  await press(page, 'f');
  await chooseSubtitles(page, 'Norwegian');
}

/** A subtitle track chosen in Audio & subtitles by keys, the panel closed again. */
async function chooseSubtitles(page: Page, name: string) {
  await press(page, 'ArrowDown');
  for (let i = 0; i < 8 && (await focused(page)) !== 'Audio & subtitles'; i++) {
    await press(page, 'ArrowRight');
  }
  await expect.poll(() => focused(page)).toBe('Audio & subtitles');
  await press(page, 'Enter');
  const panel = page.locator('.track-panel');
  await expect(panel).toBeVisible();
  await openTrackTab(page, 'Subtitles');
  const target = panel.locator('.track-option', { hasText: name }).first();
  for (let i = 0; i < 12 && !(await target.evaluate((el) => el.classList.contains('focused'))); i++) {
    await press(page, 'ArrowDown');
  }
  await press(page, 'Enter');
  await expect(target).toHaveClass(/active/);
  await press(page, 'Escape');
  await expect(panel).toHaveCount(0);
}

/**
 * The second eye shows what the first does: the same pixels, give or take the
 * engine's resampling of a reflection (WebKit's differs by a shade at text
 * edges), and not an empty region.
 */
function expectSame([first, second]: Uint8Array[]) {
  const a = decodePng(first);
  const b = decodePng(second);
  expect(spread(b)).toBeGreaterThan(5);
  expect(meanDifference(a, b)).toBeLessThan(1);
}

/**
 * Two regions of the page, as PNG bytes: the same pixels give the same bytes.
 * Paused first, so nothing moves between the two pictures. Null where the
 * engine draws no reflections at all: Playwright's WebKit on Windows (its
 * WinCairo port); the Linux WebKit the app uses there is checked on Linux.
 */
async function regions(page: Page, a: { x: number; y: number; width: number; height: number }, b: typeof a, pausing = true) {
  if (test.info().project.name === 'webkit' && process.platform === 'win32') return null;
  // With a dialog open Space is the dialog's: paused before it was opened.
  if (pausing) await press(page, 'Space');
  await expect.poll(async () => (await mpv(page)).paused).toBe(true);
  await pause(page, 500, 'the seek bar and the controls settle');
  return [await page.screenshot({ clip: a }), await page.screenshot({ clip: b })];
}

test('frame packed on a 2205 screen: layout shader, the page and a subtitle in each eye', async ({ page }) => {
  // 640 × 735 is a 1920 × 2205 screen at a third: an eye 360 high, the gap 15.
  await page.setViewportSize({ width: 640, height: 735 });
  await play3D(page, 'now', null);
  await expect(page.locator('.stereo-out-packed')).toBeAttached();
  await expect.poll(() => commands(page, 'change-list')).toContainEqual(
    expect.stringMatching(/^glsl-shaders append .*stereo-\d+\.glsl$/)
  );
  const sets = await commands(page, 'set');
  expect(sets).toContain(`video-aspect-override ${(1920 / 2205).toFixed(6)}`);
  expect(sets.at(-1 - [...sets].reverse().findIndex((c) => c.startsWith('video-crop')))).toBe('video-crop ');
  // mpv's own subtitle drawing is off; the page draws the line.
  expect(sets).toContain('sub-visibility no');
  await page.evaluate(() =>
    (window as unknown as { __fakeMpvSubText: (t: string) => void }).__fakeMpvSubText('Hello, both eyes')
  );
  await expect(page.locator('.stereo-sub-line')).toHaveText('Hello, both eyes');
  // The line sits in the eye's picture, not across the gap.
  const line = await page.locator('.stereo-sub-line').boundingBox();
  expect(line!.y + line!.height).toBeLessThanOrEqual(360);

  // The second eye is the first, pixel for pixel, 375 lines down.
  const shots = await regions(
    page,
    { x: 0, y: 0, width: 640, height: 360 },
    { x: 0, y: 375, width: 640, height: 360 }
  );
  if (shots) expectSame(shots);

  await press(page, 'i');
  await expect(page.locator('.stats-panel')).toContainText('3D film, frame packed (1920×2205)');
});

test('side by side when Settings says so: as stored, the page in each half', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await play3D(page, null, 'sbs');
  await expect(page.locator('.stereo-out-sbs')).toBeAttached();
  // A half side-by-side file is already as the screen takes it: no shader.
  await expect.poll(() => commands(page, 'set')).toContain(`video-aspect-override ${(16 / 9).toFixed(6)}`);
  expect(await commands(page, 'change-list')).toEqual([]);
  await page.evaluate(() =>
    (window as unknown as { __fakeMpvSubText: (t: string) => void }).__fakeMpvSubText('Side by side')
  );
  await expect(page.locator('.stereo-sub-line')).toHaveText('Side by side');
  const line = await page.locator('.stereo-sub-line').boundingBox();
  expect(line!.x + line!.width).toBeLessThanOrEqual(640);
  const halves = await regions(
    page,
    { x: 0, y: 0, width: 640, height: 720 },
    { x: 640, y: 0, width: 640, height: 720 }
  );
  if (halves) expectSame(halves);
  // Picture subtitles have no text: mpv draws them, once.
  await chooseSubtitles(page, 'English');
  await expect(page.locator('.stereo-subs')).toHaveCount(0);
  await expect.poll(async () => (await commands(page, 'set')).filter((c) => c.startsWith('sub-visibility')).at(-1)).toBe(
    'sub-visibility yes'
  );
  // Leaving full screen: 2D, the left eye.
  await press(page, 'f');
  await expect(page.locator('.stereo-out-2d')).toBeAttached();
  await expect.poll(async () => (await commands(page, 'set')).at(-1)).toMatch(/^video-aspect-override /);
  expect(await commands(page, 'set')).toContain('video-crop 960x1080+0+0');
});

test('side by side: the file browser for a subtitle is in each half too', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await play3D(page, null, 'sbs');
  await expect(page.locator('.stereo-out-sbs')).toBeAttached();
  await press(page, 'Space');
  await press(page, 'ArrowDown');
  for (let i = 0; i < 8 && (await focused(page)) !== 'Audio & subtitles'; i++) {
    await press(page, 'ArrowRight');
  }
  await press(page, 'Enter');
  await openTrackTab(page, 'Subtitles');
  const row = page.locator('.track-panel').getByRole('button', { name: 'Open a subtitle file ›' });
  for (let i = 0; i < 16 && !(await row.evaluate((el) => el.classList.contains('focused'))); i++) {
    await press(page, 'ArrowDown');
  }
  await press(page, 'Enter');
  const dialog = page.getByRole('dialog', { name: 'Open a subtitle file' });
  await expect(dialog).toBeVisible();
  // In the first half, where an eye looks, and not across the middle.
  const box = await page.locator('.folder-browser').boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(640);
  const shots = await regions(
    page,
    { x: 0, y: 0, width: 640, height: 720 },
    { x: 640, y: 0, width: 640, height: 720 },
    false
  );
  if (shots) expectSame(shots);
});

test('Auto on an ordinary screen: 2D, and the panel says why', async ({ page }) => {
  await play3D(page, null, null);
  await expect(page.locator('.stereo-out-2d')).toBeAttached();
  await press(page, 'i');
  await expect(page.locator('.stats-panel')).toContainText('3D film, shown in 2D (left eye)');
});

test('Linux: side by side chosen still plays 2D, and the panel says why', async ({ page }) => {
  await play3D(page, 'now', 'sbs', 'linux');
  await expect.poll(() => commands(page, 'set')).toContain('video-crop 960x1080+0+0');
  await expect(page.locator('.stereo-out-2d')).toBeAttached();
  expect(await commands(page, 'change-list')).toEqual([]);
  await press(page, 'i');
  await expect(page.locator('.stats-panel')).toContainText('3D output: off on Linux for now — plays in 2D');
});

test('Linux: the 3D row says why and offers no choices', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kinemaMockLinuxSwitch', '1'));
  await open(page, 'linux');
  const row = await screenSection(page);
  await expect(row).toContainText('Not yet on Linux: 3D files play in 2D');
  await expect(row.getByRole('button')).toHaveCount(0);
});
