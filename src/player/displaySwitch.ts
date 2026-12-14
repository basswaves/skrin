/**
 * When and how the screen is switched for a film — step 4 of the plan. What
 * mode to switch to is `displayMode.ts`; doing it is `display.rs`.
 *
 * Only while the window is fullscreen (2026-09-24, as MPC-HC and madVR do
 * it): a mode change is a whole-desktop change, and in a window the picture is
 * scaled to the window anyway. The film waits, paused, until the screen has
 * switched and the TV is showing a picture again — a TV re-syncing its HDMI
 * input is blank for a second or two, and starting on time into a black screen
 * loses the opening.
 *
 * Refresh matching and HDR each apply to every screen, to the screens listed,
 * or to none (`devicePolicy.ts`); the screen is known by the name the system
 * gives it now, matched to the stable id the equipment check found for it.
 *
 * Where the system does picture and sound itself (capabilities
 * `system_output`, Android) it is one switch instead, on unless switched off
 * (`systemOutput.ts`), the app is always the whole screen, and the mode is
 * asked of Android through the engine; the rule choosing it is the same.
 */
import { invoke } from '@tauri-apps/api/core';
import { getSetting } from '../metadata/api';
import { capabilitiesNow } from '../capabilities';
import {
  chooseTarget,
  DEFAULT_SWITCH_SETTINGS,
  type Film,
  type ResolutionMode,
  type Screen,
  type SwitchSettings,
  type Target,
} from './displayMode';
import { formatRate, getEquipment, type Equipment } from './equipment';
import { covers, readPolicy, type DevicePolicy } from './devicePolicy';
import {
  askScreenMode,
  isPictureFullscreen,
  mpvGet,
  mpvSet,
  restoreScreenMode,
  systemScreen,
  videoFacts,
} from './engine';
import { DISPLAY_MATCH_KEY, matchOn, switchSettings } from './systemOutput';
import { readPictureVerdict } from './decodeCheck';

/** Android's way (`systemOutput.ts`) rather than Skrin's own. */
const bySystem = () => capabilitiesNow()?.system_output === true;

export const SWITCH_REFRESH_KEY = 'display_switch_refresh';
export const SWITCH_RESOLUTION_KEY = 'display_switch_resolution';
export const SWITCH_HDR_KEY = 'display_switch_hdr';

/**
 * After the switch, how long the TV gets to show a picture again. HDMI re-sync
 * is typically one to two seconds; this errs long, because a film that starts
 * into a blank screen has lost its first moment.
 */
const SETTLE_MS = 2000;
/**
 * The longest to wait for the first frame's video parameters. The film is
 * held paused for the switch meanwhile, so waiting costs only a later start;
 * giving up costs the switch. 5 s was too short: a test machine whose mpv
 * first tried a graphics decoder for a card no longer in it took 5.05 s to its
 * first frame, and the film played in the wrong mode with nothing said.
 */
const PARAMS_WAIT_MS = 15000;

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

async function poll<T>(read: () => Promise<T | null>, ok: (value: T) => boolean, ms: number) {
  const until = Date.now() + ms;
  for (;;) {
    const value = await read().catch(() => null);
    if (value !== null && value !== undefined && ok(value)) return value;
    if (Date.now() > until) return null;
    await sleep(150);
  }
}

/** The screen settings as stored: two of them per screen. */
export interface SwitchPolicies {
  refresh: DevicePolicy;
  resolution: ResolutionMode;
  hdr: DevicePolicy;
}

export async function readSwitchPolicies(): Promise<SwitchPolicies> {
  const [refresh, resolution, hdr] = await Promise.all([
    readPolicy(SWITCH_REFRESH_KEY),
    getSetting(SWITCH_RESOLUTION_KEY),
    readPolicy(SWITCH_HDR_KEY),
  ]);
  const res: ResolutionMode =
    resolution === 'off' || resolution === 'match' || resolution === 'auto'
      ? resolution
      : DEFAULT_SWITCH_SETTINGS.resolution;
  return { refresh, resolution: res, hdr };
}

/** The settings for one screen, by its equipment id (null: not known). */
export function switchSettingsFor(p: SwitchPolicies, screenId: string | null): SwitchSettings {
  return {
    refresh: covers(p.refresh, screenId),
    resolution: p.resolution,
    hdr: covers(p.hdr, screenId),
  };
}

/**
 * The equipment id of the connected screen the system now calls `name`.
 * Null for a screen plugged in since the check: "only these" then leaves it
 * as it is, which is the safe way to be unsure.
 */
export function screenIdOf(equipment: Equipment | null, name: string): string | null {
  return equipment?.displays.find((d) => d.connected && d.gdi_name === name)?.id ?? null;
}

/** The settings for the screen the picture is on now. */
export async function switchSettingsHere(screen: { gdi_name: string }): Promise<SwitchSettings> {
  const [policies, equipment] = await Promise.all([
    readSwitchPolicies(),
    getEquipment().catch(() => null),
  ]);
  return switchSettingsFor(policies, screenIdOf(equipment, screen.gdi_name));
}

/**
 * The screen the picture is on now, by its stable id and the name the
 * equipment check gave it — for settings kept per screen (subtitle size).
 * Both null where it is not known, which those settings treat as one screen.
 */
export async function screenHere(): Promise<{ id: string | null; name: string | null }> {
  try {
    const screen = await invoke<Screen>('screen_now', { screen: await pictureScreen() });
    const equipment = await getEquipment().catch(() => null);
    const id = screenIdOf(equipment, screen.gdi_name);
    return { id, name: equipment?.displays.find((d) => d.id === id)?.name ?? null };
  } catch {
    return { id: null, name: null };
  }
}

/**
 * What the screen the picture is on can show: its biggest mode, and whether it
 * can show HDR (null where that is not known). Null where the screen is not
 * known at all, or the system shows the picture itself (Android) — which
 * version fits is then not decided by the screen (versions.ts).
 */
export async function screenCanShow(): Promise<{
  width: number;
  height: number;
  hdr: boolean | null;
} | null> {
  if (bySystem()) return null;
  try {
    const screen = await invoke<Screen>('screen_now', { screen: await pictureScreen() });
    let { width, height } = screen;
    for (const m of screen.modes) {
      if (m.width * m.height > width * height) ({ width, height } = m);
    }
    if (width <= 0 || height <= 0) return null;
    const hdr = screen.hdr === 'unknown' ? null : screen.hdr !== 'unsupported';
    return { width, height, hdr };
  } catch {
    return null;
  }
}

/** Whether a switch could happen at all right now — before a file is opened. */
export async function mayswitch(): Promise<boolean> {
  if (bySystem()) return matchOn(await getSetting(DISPLAY_MATCH_KEY));
  const s = await readSwitchPolicies();
  if (s.refresh.policy === 'off' && s.resolution === 'off' && s.hdr.policy === 'off') return false;
  // The picture's fullscreen, not necessarily this window's: on Linux the
  // picture is mpv's own window (engine.ts).
  return isPictureFullscreen().catch(() => false);
}

/**
 * The screen mpv's picture is on, where the picture is mpv's own window
 * (Linux): mpv's `display-names`, "HDMI-1". Null where the picture is in
 * Skrin's window, whose screen the backend finds itself.
 */
export async function pictureScreen(): Promise<string | null> {
  if (!capabilitiesNow()?.mpv_video.own_window) return null;
  const names = (await mpvGet('display-names').catch(() => null)) as string | null;
  return names?.split(',')[0]?.trim() || null;
}

/**
 * How often, while waiting for the first frame, mpv is asked whether a
 * picture can come at all (decodeCheck.ts): a dozen reads each time, so not
 * at every poll.
 */
const VERDICT_EVERY_MS = 500;

/**
 * Why `filmNow` found no film: no picture will come for this file — it has
 * none, or this system cannot decode it — or none came in time.
 */
export type NoFilm = 'no-picture' | 'timeout';

/**
 * The film as mpv decodes it. Waits for the first frame's parameters — but
 * not for a picture that cannot come (review A3-05, A3-01): a file with no
 * video track, or one this system cannot decode, used to hold its sound
 * paused for the whole wait. `path` is the file being waited for; without it
 * only the wait ends it.
 */
export async function filmNow(path?: string): Promise<Film | NoFilm> {
  if (bySystem()) {
    const facts = await poll(videoFacts, (v) => v.width > 0 && v.height > 0, PARAMS_WAIT_MS);
    return facts ?? 'timeout';
  }
  let gamma: string | null;
  const until = Date.now() + PARAMS_WAIT_MS;
  let askedAt = 0;
  for (;;) {
    gamma = ((await mpvGet('video-params/gamma').catch(() => null)) as string | null) || null;
    if (gamma) break;
    if (path && Date.now() - askedAt >= VERDICT_EVERY_MS) {
      askedAt = Date.now();
      const verdict = await readPictureVerdict(path).catch(() => null);
      if (verdict?.state === 'none') return 'no-picture';
    }
    if (Date.now() > until) return 'timeout';
    await sleep(150);
  }
  const [width, height, fps] = await Promise.all([
    mpvGet('video-params/w').catch(() => null),
    mpvGet('video-params/h').catch(() => null),
    mpvGet('container-fps').catch(() => null),
  ]);
  if (!width || !height) return 'timeout';
  return { width, height, fps: fps || null, hdr: gamma === 'pq' || gamma === 'hlg' };
}

/** The screen's link as the system reports it: "10-bit YCbCr 4:2:2", or null. */
type LinkOf = { link_bits?: number | null; link_encoding?: string | null };
const linkName = (s: LinkOf): string | null =>
  s.link_bits ? `${s.link_bits}-bit${s.link_encoding ? ` ${s.link_encoding}` : ''}` : null;

/**
 * What the last switch for the film on screen asked for and what it got, for
 * the details panel (outputCheck.ts): a mode the driver refused, or one it
 * could make only by lowering the link's colour format, is said there rather
 * than only in app.log. Null when nothing was asked of the screen.
 */
export interface SwitchOutcome {
  asked: { width: number; height: number; rate: number };
  /** The screen after, or null when the switch failed outright. */
  got: { width: number; height: number; rate: number } | null;
  error: string | null;
  linkBefore: string | null;
  linkAfter: string | null;
}
let outcome: SwitchOutcome | null = null;
export const switchOutcome = (): SwitchOutcome | null => outcome;

// A read can outlive its film. Invalidate it immediately, without making
// exit wait for slow frame detection, settings, or a monitor query.
let generation = 0;
export function cancelDisplayMatch(): void {
  generation++;
}
export function beginDisplayMatch(): () => boolean {
  const mine = ++generation;
  return () => mine === generation;
}

// Native writes cannot be cancelled. Order them, including the matching
// mpv override, so restore always runs after an already-issued switch (and
// a subsequent match reads the restored screen). A failure frees the turn.
let writes = Promise.resolve();
function writeDisplay<T>(run: () => Promise<T>): Promise<T> {
  const done = writes.then(run);
  writes = done.then(() => undefined, () => undefined);
  return done;
}

/**
 * Switch the screen for this film if the settings and the screen call for it.
 * Returns whether anything changed; the caller re-applies the colour-space
 * hint when it did, since HDR may now be on.
 */
export async function switchForFilm(
  film: Film,
  onSwitching?: () => void | Promise<void>,
  current = beginDisplayMatch()
): Promise<boolean> {
  await writes;
  if (!current()) return false;
  outcome = null;
  if (bySystem()) return switchBySystem(film, current, onSwitching);
  if (!(await isPictureFullscreen().catch(() => false)) || !current()) return false;
  const name = await pictureScreen();
  const screen = await invoke<Screen>('screen_now', { screen: name });
  if (!current()) return false;
  const settings = await switchSettingsHere(screen);
  const target = chooseTarget(screen, film, settings);
  if (!target || !current()) return false;
  await onSwitching?.();
  if (!current()) return false;
  console.log(
    `display: ${film.width}×${film.height} @ ${film.fps ? formatRate(film.fps) : '?'} fps${
      film.hdr ? ' HDR' : ''
    } → ${target.width}×${target.height}@${formatRate(target.rate)}${target.hdr ? ' + HDR on' : ''}`
  );
  // The desktop can have left fullscreen on its own since our first read.
  if (!(await isPictureFullscreen().catch(() => false))) return false;
  const changed = await writeDisplay(async () =>
    current() && applyMode(name, screen, target, current)
  );
  if (!changed || !current()) return false;
  await sleep(SETTLE_MS);
  return current();
}

async function applyMode(
  name: string | null,
  screen: Screen,
  target: Target,
  current: () => boolean
): Promise<boolean> {
  const asked = { width: target.width, height: target.height, rate: target.rate };
  const linkBefore = linkName(screen as Screen & LinkOf);
  let after: Screen & LinkOf & { exact_rate: number };
  try {
    after = await invoke<Screen & LinkOf & { exact_rate: number }>('switch_screen', {
      width: target.width,
      height: target.height,
      hz: target.hz,
      hdr: target.hdr,
      screen: name,
    });
  } catch (e) {
    if (!current()) return false;
    outcome = { asked, got: null, error: String(e), linkBefore, linkAfter: null };
    throw e;
  }
  if (!current()) return false;
  outcome = {
    asked,
    got: { width: after.width, height: after.height, rate: after.rate },
    error: null,
    linkBefore,
    linkAfter: linkName(after),
  };
  // mpv does not notice the change: its window is a child of ours, and it kept
  // reporting 59.972 Hz for a monitor switched to 23.976 (selftest, 2026-09-25).
  // Its display-timed frame pacing and the stats panel's cadence both depend
  // on the number, so it is told — the exact rate Windows reports, since mpv
  // warns that even a slightly wrong one spoils display-sync.
  await mpvSet('display-fps-override', after.exact_rate).catch((e) =>
    console.warn('display: could not tell mpv the new refresh rate', e)
  );
  return true;
}

/** The same, on a system whose app is the whole screen (Android). */
async function switchBySystem(
  film: Film,
  current: () => boolean,
  onSwitching?: () => void | Promise<void>
): Promise<boolean> {
  if (!matchOn(await getSetting(DISPLAY_MATCH_KEY))) return false;
  const screen = await systemScreen();
  const target = chooseTarget(screen, film, switchSettings(true));
  if (!target || !current()) return false;
  await onSwitching?.();
  if (!current()) return false;
  console.log(
    `display: ${film.width}×${film.height} @ ${film.fps ? formatRate(film.fps) : '?'} fps → ${
      target.width
    }×${target.height}@${formatRate(target.rate)}`
  );
  const after = await writeDisplay(async () =>
    current() ? askScreenMode(target.width, target.height, target.rate) : null
  );
  if (!after || !current()) return false;
  console.log(`display: now ${after.width}×${after.height}@${formatRate(after.rate)}`);
  await sleep(SETTLE_MS);
  return current();
}

/** Put the screen back as it was before the first switch. */
export function restoreScreen(): Promise<void> {
  cancelDisplayMatch();
  outcome = null;
  return writeDisplay(restoreMode);
}

async function restoreMode(): Promise<void> {
  if (bySystem()) {
    await restoreScreenMode().catch((e) => console.warn('display: restore failed', e));
    return;
  }
  const restored = await invoke<boolean>('restore_screen').catch((e) => {
    console.warn('display: restore failed', e);
    return false;
  });
  // Back to mpv's own detection, which never saw the switch and so still has
  // the desktop's rate.
  if (restored) await mpvSet('display-fps-override', 0).catch(() => undefined);
}
