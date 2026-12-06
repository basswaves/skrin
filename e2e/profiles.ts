/**
 * Shared by the profile flows (profiles-picker.e2e.ts, profiles-pin.e2e.ts):
 * the four ways in — a remote (arrows, OK, Back, number keys), a keyboard
 * (arrows, Enter, Escape, typing), a game controller (a stubbed pad: D-pad,
 * A, B) and the mouse — and the mock's profile switches.
 */
import { expect, type Page } from '@playwright/test';
import { afterPress, focusKey, focused } from './kb';

export type Way = 'remote' | 'keyboard' | 'controller' | 'mouse';
export const WAYS: Way[] = ['remote', 'keyboard', 'controller', 'mouse'];
export type Move = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back';

const KEY: Record<Exclude<Way, 'mouse' | 'controller'>, Record<Move, string>> = {
  remote: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', ok: 'Enter', back: 'BrowserBack' },
  keyboard: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', ok: 'Enter', back: 'Escape' },
};
/** The standard pad's buttons (gamepad.ts). */
const PAD: Record<Move, number> = { ok: 0, back: 1, up: 12, down: 13, left: 14, right: 15 };

/** Before `goto`: a stub pad for the controller, and the mock's switches. */
export async function prepare(page: Page, way: Way, flags: Record<string, string> = {}): Promise<void> {
  await page.addInitScript(
    ({ flags, pad }) => {
      localStorage.removeItem('kinemaMockSystem');
      for (const [k, v] of Object.entries(flags)) localStorage.setItem(k, v);
      if (pad) {
        const w = window as unknown as { __pads: unknown[] };
        w.__pads = [];
        Object.defineProperty(navigator, 'getGamepads', { value: () => w.__pads, configurable: true });
      }
    },
    { flags, pad: way === 'controller' }
  );
}

async function padPress(page: Page, button: number): Promise<void> {
  for (const down of [true, false]) {
    await page.evaluate(
      async ({ button, down }) => {
        const w = window as unknown as { __pads: unknown[] };
        const first = w.__pads.length === 0;
        const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: down && i === button, value: 0 }));
        w.__pads = [{ id: 'stub', index: 0, connected: true, mapping: 'standard', buttons, axes: [0, 0, 0, 0] }];
        if (first) window.dispatchEvent(new Event('gamepadconnected'));
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      },
      { button, down }
    );
  }
}

/** One press of `move` the way `way` makes it (not the mouse). */
export async function step(page: Page, way: Way, move: Move, times = 1): Promise<void> {
  for (let i = 0; i < times; i++) {
    if (way === 'controller') await padPress(page, PAD[move]);
    else if (way === 'mouse') throw new Error('the mouse clicks');
    else if (KEY[way][move] === 'BrowserBack') {
      // A remote's Back: no key a desktop keyboard has, sent as the system sends it.
      await page.evaluate(() => {
        const at = document.activeElement ?? document.body;
        for (const type of ['keydown', 'keyup'])
          at.dispatchEvent(new KeyboardEvent(type, { key: 'BrowserBack', bubbles: true, cancelable: true }));
      });
    } else await page.keyboard.press(KEY[way][move]);
    await afterPress(page);
  }
}

/** Press `move` until the ring is on `key` (at most `max` presses). */
export async function stepTo(page: Page, way: Way, move: Move, key: string | RegExp, max = 12): Promise<void> {
  const at = async () => {
    const k = (await focusKey(page)) ?? '';
    return typeof key === 'string' ? k === key : key.test(k);
  };
  for (let i = 0; i < max && !(await at()); i++) await step(page, way, move);
  await expect.poll(async () => `${await focusKey(page)}`, { message: `ring on ${key}` }).toMatch(
    typeof key === 'string' ? new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : key
  );
}

/** Home is up, the ring on Play. */
export async function homeReady(page: Page): Promise<void> {
  await expect.poll(() => focused(page), { timeout: 30_000 }).toContain('Play');
}

/** From Home's Play to Settings → Profiles, the way `way` gets there. */
export async function toProfiles(page: Page, way: Way): Promise<void> {
  if (way === 'mouse') {
    await page.locator('.top-nav button', { hasText: /^Settings/ }).first().click();
  } else {
    await step(page, way, 'up');
    await stepTo(page, way, 'right', 'nav:settings');
    await step(page, way, 'ok');
  }
  await settingsSection(page, way, 'profiles', 'Profiles');
}

/** In Settings (open), to a section of the list. */
export async function settingsSection(page: Page, way: Way, id: string, label: string): Promise<void> {
  if (way === 'mouse') {
    await page.locator('.settings-nav button', { hasText: new RegExp(`^${label}$`) }).click();
  } else {
    await expect.poll(() => focusKey(page)).toMatch(/^settings-nav:|^settings-content|^choice:|^nav/);
    if (!((await focusKey(page)) ?? '').startsWith('settings-nav:')) await step(page, way, 'left');
    await stepTo(page, way, 'down', `settings-nav:${id}`);
    await step(page, way, 'ok');
  }
  await expect(page.locator('.settings-section h2', { hasText: label })).toBeVisible();
}

/** The mock's profiles and the one in use. */
export function profilesNow(page: Page): Promise<{ list: { id: number; name: string; is_child: boolean }[]; current: number }> {
  return page.evaluate(async (module) => {
    const m = await import(/* @vite-ignore */ module);
    const s = await (m.loadProfiles as () => Promise<{ list: { id: number; name: string; is_child: boolean }[]; current: number }>)();
    return { list: s.list, current: s.current };
  }, '/src/profiles/profiles.ts');
}

/** Type digits the way `way` enters a PIN: typed, or on the on-screen pad. */
export async function enterPin(page: Page, way: Way, pin: string): Promise<void> {
  if (way === 'mouse') {
    for (const d of pin) await page.locator('.pin-key', { hasText: new RegExp(`^${d}$`) }).click();
    return;
  }
  if (way === 'controller') {
    // The 3×4 pad by D-pad from where the ring is, A on each digit.
    const at = (d: string) => (d === '0' ? [3, 1] : [Math.floor((Number(d) - 1) / 3), (Number(d) - 1) % 3]);
    for (const d of pin) {
      const k = ((await focusKey(page)) ?? '').replace('pin-', '');
      const [r0, c0] = /^[0-9]$/.test(k) ? at(k) : k === 'cancel' ? [3, 0] : k === 'back' ? [3, 2] : [0, 0];
      const [r1, c1] = at(d);
      if (r1 !== r0) await step(page, way, r1 > r0 ? 'down' : 'up', Math.abs(r1 - r0));
      if (c1 !== c0) await step(page, way, c1 > c0 ? 'right' : 'left', Math.abs(c1 - c0));
      await expect.poll(() => focusKey(page)).toBe(`pin-${d}`);
      await step(page, way, 'ok');
    }
    return;
  }
  for (const d of pin) {
    await page.keyboard.press(d);
    await afterPress(page);
  }
}

/** The dots filled. */
export const dots = (page: Page) => page.locator('.pin-dot.filled').count();
