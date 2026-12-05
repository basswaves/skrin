/**
 * The sound device from the player (round 16 O; soundDevices.ts): a row on
 * the Audio tab of Audio & subtitles lists the devices mpv reports that
 * Settings knows, the one playing marked. Choosing one switches mpv at once,
 * becomes Settings' device, applies that device's own policy — the receiver
 * gets its bitstreams, the speakers never do — and the key line says so. By
 * remote and keyboard, mouse and controller; on Linux by the ALSA name;
 * absent on Android.
 */
import { expect, test, type Page } from '@playwright/test';
import { openTrackTab, pause } from './kb';

interface FakeMpv {
  path: string | null;
  position: number;
  audioDevice: string;
  commands: { name: string; args: unknown[] }[];
}

const fake = <T>(page: Page, read: (f: FakeMpv) => T) =>
  page.evaluate(
    (src) => (new Function('f', `return (${src})(f)`) as (f: FakeMpv) => T)(
      (window as unknown as { __fakeMpv: FakeMpv }).__fakeMpv
    ),
    read.toString()
  );

/** The last value each mpv option was `set` to. */
const lastSet = (page: Page, name: string) =>
  fake(page, (f) => f.commands.filter((c) => c.name === 'set').map((c) => c.args.join('='))).then(
    (all) => all.filter((s) => s.startsWith(`${name}=`)).at(-1)
  );

const setting = (page: Page, key: string) =>
  page.evaluate(async (k) => {
    const path = '/src/metadata/api.ts';
    const api = await import(/* @vite-ignore */ path);
    return (await api.getSetting(k)) as string | null;
  }, key);

async function press(page: Page, key: string, times = 1): Promise<void> {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key);
    await pause(page, 150, 'input pacing, as player.e2e.ts');
  }
}

function focused(page: Page): Promise<string | undefined> {
  return page.evaluate(() => {
    const el = document.querySelector('.focused');
    return el?.getAttribute('aria-label') ?? el?.textContent?.trim();
  });
}

/**
 * Home on the day whose hero is a series, as `system`, sound straight to any
 * device that can take it (so the receiver's passthrough is in play), Play.
 */
async function play(page: Page, system: 'windows' | 'linux' = 'windows'): Promise<void> {
  await page.clock.setFixedTime(new Date('2026-10-01T12:00:00'));
  await page.addInitScript((s) => {
    if (s === 'linux') localStorage.setItem('kinemaMockSystem', 'linux');
    else localStorage.removeItem('kinemaMockSystem');
  }, system);
  await page.goto('/');
  await expect.poll(() => focused(page), { timeout: 30_000 }).toContain('Play');
  await page.evaluate(async () => {
    const path = '/src/metadata/api.ts';
    const api = await import(/* @vite-ignore */ path);
    await api.setSetting('audio_direct', 'on');
  });
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  await page.clock.setSystemTime(new Date('2026-10-01T12:00:00'));
  await expect.poll(() => fake(page, (f) => f.position)).toBeGreaterThan(0.5);
}

/** Audio & subtitles by remote, on its Audio tab. */
async function openAudioTab(page: Page) {
  await press(page, 'ArrowDown');
  for (let i = 0; i < 6 && (await focused(page)) !== 'Audio & subtitles'; i++) {
    await press(page, 'ArrowRight');
  }
  await press(page, 'Enter');
  const panel = page.locator('.track-panel');
  await expect(panel).toBeVisible();
  await openTrackTab(page, 'Audio');
  return panel;
}

/** Down the panel until the ring is on `label`. */
async function downTo(page: Page, label: string): Promise<void> {
  for (let i = 0; i < 30 && (await focused(page)) !== label; i++) await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toBe(label);
}

const line = (page: Page) => page.locator('.player-keyline');
const row = (page: Page) => page.locator('.track-panel .track-device');

test('by remote and keyboard: the devices, the one playing marked; speakers get no bitstream, the receiver its own', async ({
  page,
}) => {
  await play(page);
  // The mock's receiver is the system's default and takes everything.
  await expect.poll(() => lastSet(page, 'audio-spdif')).toBe('audio-spdif=ac3,eac3,dts,dts-hd,truehd');
  await openAudioTab(page);
  await expect(row(page).locator('.track-option')).toHaveText([
    'Windows default',
    'Mock AV receiver (HDMI)',
    'Mock onboard speakers',
  ]);
  // Nothing chosen yet: mpv plays to the default (the receiver), so that is
  // marked, and the ring enters the row on it.
  await expect(row(page).locator('.track-option.active')).toHaveText('Windows default');
  await downTo(page, 'Sound to Windows default');
  await press(page, 'ArrowRight', 2);
  await expect.poll(() => focused(page)).toBe('Sound to Mock onboard speakers');
  await press(page, 'Enter');
  await expect.poll(() => fake(page, (f) => f.audioDevice)).toBe('wasapi/mock-onboard');
  expect(await lastSet(page, 'audio-exclusive')).toBe('audio-exclusive=no');
  expect(await lastSet(page, 'audio-spdif')).toBe('audio-spdif=');
  await expect(line(page)).toHaveText('Sound to Mock onboard speakers: through Windows');
  await expect(row(page).locator('.track-option.active')).toHaveText('Mock onboard speakers');
  expect(await setting(page, 'audio_device')).toBe('mock-onboard');
  // The track chosen again, which reopens the output (GOTCHAS).
  expect(await fake(page, (f) => f.commands.filter((c) => c.name === 'set' && c.args[0] === 'aid').length)).toBeGreaterThan(0);
  // The ring stays on the row.
  await expect.poll(() => focused(page)).toBe('Sound to Mock onboard speakers');

  // Back to the receiver: its bitstreams come back.
  await press(page, 'ArrowLeft');
  await press(page, 'Enter');
  await expect.poll(() => fake(page, (f) => f.audioDevice)).toBe('wasapi/mock-avr');
  expect(await lastSet(page, 'audio-exclusive')).toBe('audio-exclusive=yes');
  expect(await lastSet(page, 'audio-spdif')).toBe('audio-spdif=ac3,eac3,dts,dts-hd,truehd');
  await expect(line(page)).toHaveText('Sound to Mock AV receiver (HDMI): straight, 5 formats untouched');
  expect(await setting(page, 'audio_device')).toBe('mock-avr');

  // The system's default: stored as Settings stores it, empty.
  await press(page, 'ArrowLeft');
  await expect.poll(() => focused(page)).toBe('Sound to Windows default');
  await press(page, 'Enter');
  await expect.poll(() => setting(page, 'audio_device')).toBe('');
  await expect(line(page)).toContainText('Sound to Windows default');
});

test('by mouse: a click on a device switches it', async ({ page }) => {
  await play(page);
  await page.mouse.move(400, 300);
  await page.getByRole('button', { name: 'Audio & subtitles' }).click();
  const panel = page.locator('.track-panel');
  await panel.locator('.track-tab', { hasText: 'Audio' }).click();
  await panel.getByRole('button', { name: 'Sound to Mock onboard speakers' }).click();
  await expect.poll(() => fake(page, (f) => f.audioDevice)).toBe('wasapi/mock-onboard');
  await expect(line(page)).toHaveText('Sound to Mock onboard speakers: through Windows');
  expect(await setting(page, 'audio_device')).toBe('mock-onboard');
});

test('by controller: A on a device', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __pads: unknown[] };
    w.__pads = [];
    Object.defineProperty(navigator, 'getGamepads', { value: () => w.__pads, configurable: true });
  });
  await play(page);
  await openAudioTab(page);
  await downTo(page, 'Sound to Windows default');
  await press(page, 'ArrowRight', 2);
  const button = async (down: boolean) =>
    page.evaluate(async (down) => {
      const w = window as unknown as { __pads: unknown[] };
      const first = w.__pads.length === 0;
      const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: down && i === 0, value: 0 }));
      w.__pads = [{ id: 'stub', index: 0, connected: true, mapping: 'standard', buttons, axes: [0, 0, 0, 0] }];
      if (first) window.dispatchEvent(new Event('gamepadconnected'));
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, down);
  await expect.poll(() => focused(page)).toBe('Sound to Mock onboard speakers');
  await button(true);
  await button(false);
  await expect.poll(() => fake(page, (f) => f.audioDevice)).toBe('wasapi/mock-onboard');
});

test('Linux: the devices by their ALSA names', async ({ page }) => {
  await play(page, 'linux');
  await openAudioTab(page);
  const options = row(page).locator('.track-option');
  await expect(options.first()).toHaveText('Linux default');
  await expect(options).toHaveCount(3);
  await options.nth(2).click();
  await expect.poll(() => fake(page, (f) => f.audioDevice)).toBe('alsa/hdmi:CARD=Mock,DEV=1');
  expect(await setting(page, 'audio_device')).toBe('alsa/hdmi:CARD=Mock,DEV=1');
});

test('Android: no device row — the system routes the sound', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-02T12:00:00'));
  await page.addInitScript(() => localStorage.setItem('kinemaMockSystem', 'android'));
  await page.goto('/');
  await expect.poll(() => focused(page), { timeout: 30_000 }).toContain('Play');
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  await press(page, 'ArrowDown');
  for (let i = 0; i < 6 && (await focused(page)) !== 'Audio & subtitles'; i++) {
    await press(page, 'ArrowRight');
  }
  await press(page, 'Enter');
  await expect(page.locator('.track-panel')).toBeVisible();
  await openTrackTab(page, 'Audio');
  await expect(row(page)).toHaveCount(0);
});
