/**
 * The player engine: the one file that talks to mpv.
 *
 * Everything else in Skrin reaches the player through here, in two layers.
 *
 * **Skrin's own terms** — open a file, pause, seek, stop, and the events that
 * say what happened. This is what any engine has to provide; the player's own
 * files (Player.tsx and its `use…` hooks) use nothing else, but for frame
 * timing, which is mpv's own setting and says so where it is set. On Android
 * the engine will be Media3, not mpv (see the porting notes), and this layer
 * is what it will implement.
 *
 * **mpv's terms** — `mpvCommand`, `mpvGet`, `mpvSet`, `readProperty`. For the
 * parts that are about this engine rather than about playing: the stats
 * panel, the output check, how sound is routed, the HDR hint, frame timing.
 * A different engine replaces those modules rather than imitating mpv, which
 * is why they say `mpv` in their names: a mistranslated property is exactly
 * the silent, error-free failure this codebase specialises in.
 *
 * The plugin (`tauri-plugin-libmpv-api`) is imported here and nowhere else, so
 * replacing it would touch one file.
 *
 * **On Android the engine is Media3** (`media3.ts`, capabilities `engine`).
 * Skrin's terms go to it instead; mpv's terms are not there to call.
 */
import {
  command,
  getProperty,
  init,
  listenEvents,
  observeProperties,
  type MpvConfig,
} from 'tauri-plugin-libmpv-api';
import {
  BASE_MPV_OPTIONS,
  IDLE_SURFACE_OPTIONS,
  TONE_MAPPING_OPTIONS,
  cacheOptions,
  shaderCacheOptions,
} from './mpvOptions';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { logPaths } from '../metadata/api';
import { askUntilAnswered } from '../askAgain';
import { capabilitiesNow, loadCapabilities } from '../capabilities';
import { keyCommand, keyFromValue, KEY_PROPERTY, MPV_KEYS } from './mpvKeys';
import type { KeptPlace } from './filmStart';
import { loadfile } from './loadfile';
import { newWish, openedFile, sendLoad } from './openedFile';
import { playedPlace } from './playedPlace';
import { quickSkip } from './quickSkip';
import { samePath } from './session';
import { subAdd, withMarks, type SubtitleFile } from './subtitlesBeside';
import { askByHand, fileName, NONE, withoutTwice, type ByHand, type OpenedHere } from './subtitleByHand';
import { samePlace } from '../library/folders';
import { noteChosen, noteChosenAll } from './chosenOptions';
import {
  asMpvText,
  formatOf,
  missingFrom,
  type MpvReadable,
  type MpvSettable,
  type ScalarFormat,
  type ValueOf,
} from './mpvProps';
import { MOUSE_PROPERTY, parseMouse, type MouseEvent } from './mpvMouse';
import { PAD_PROPERTY, parsePad, type PadEvent } from './mpvPad';
import { probeEnhancementLayer } from './dolbyVision';
import * as media3 from './media3';
import { VOLUME_MAX, VOLUME_NORMAL } from './volume';
import type { Film } from './displayMode';
import type { FileState } from './session';
import { bringSoundBack, freeStuckSwitch, LINE_UP_MS, soundAstray } from './stuckSwitch';

/** Whether this system plays through Media3 rather than mpv. */
export const isMedia3 = () => capabilitiesNow()?.engine === 'media3';

// ---- starting mpv ------------------------------------------------------------
//
// mpv must be initialised exactly once per window, ever. Calling init() twice
// against a live instance corrupts native state and takes the process down with
// STATUS_ACCESS_VIOLATION. Two things in development cause repeat calls: React
// StrictMode double-invoking effects, and HMR remounting components. Module
// scope is not enough of a guard — Vite replaces the module on HMR — so the
// promise is parked on `window`, which survives both.
//
// Every caller goes through here, so they can never race each other into a
// second init.

/**
 * The init options, with `log-file` made absolute.
 *
 * mpv opens a relative `log-file` against the current directory, which is
 * wherever the exe happened to be launched from — so the log was only where
 * the docs said when the app was started from its shortcut. The key already
 * exists in `BASE_MPV_OPTIONS`, so overriding it keeps it **first**, which is
 * load-bearing: a later rejected option must still be logged.
 */
async function initialOptions(): Promise<MpvConfig['initialOptions']> {
  // The graphics interface this system has (capabilities.rs). Without an
  // answer mpv chooses for itself, which is safe everywhere.
  await loadCapabilities();
  const video = capabilitiesNow()?.mpv_video;
  const graphics: Record<string, string> = video
    ? { 'gpu-api': video.gpu_api, hwdec: video.hwdec }
    : {};
  // A window of its own (capabilities.rs, `own_window`): full screen, and
  // only while something plays — no idle surface waiting over the library.
  // Its window is then the one with the keyboard, so mpv listens to it — for
  // the keys bound in `bindKeys` only; its own bindings stay off.
  if (video?.own_window) {
    Object.assign(graphics, { 'force-window': 'no', fs: 'yes', 'input-vo-keyboard': 'yes' });
    // Its window is also the one a game controller is for (mpvPad.ts). Read only
    // at mpv's start, and an option this mpv lacks would stop that start, so asked.
    if (await invoke<boolean>('mpv_reads_pads').catch(() => false)) graphics['input-gamepad'] = 'yes';
  }
  // Read-ahead sized to this computer's memory, for every file whatever it
  // is stored on (mpvOptions.ts `cacheOptions`).
  const cache = cacheOptions(capabilitiesNow()?.memory_bytes ?? 0);
  try {
    // The shader cache folder is absolute for the same reason as the log:
    // a relative one would follow the current directory.
    const { mpv_log, shader_cache } = await logPaths();
    return {
      ...BASE_MPV_OPTIONS,
      'log-file': mpv_log,
      ...cache,
      ...shaderCacheOptions(shader_cache),
      ...graphics,
    };
  } catch (e) {
    console.warn('mpv: could not resolve the log folder, logging beside the exe', e);
    return { ...BASE_MPV_OPTIONS, ...cache, ...graphics };
  }
}

/**
 * Registered with mpv at init, once per window: adding one later does nothing
 * until the app restarts (docs/GOTCHAS.md). Each becomes a `PlaybackEvent`.
 */
const OBSERVED = [
  ['pause', 'flag'],
  ['time-pos', 'double', 'none'],
  ['duration', 'double', 'none'],
  ['filename', 'string', 'none'],
  // `keep-open=yes` holds the last frame instead of closing the file, which
  // means mpv never emits `end-file` at the end of playback. `eof-reached` is
  // the signal that actually fires under that option.
  ['eof-reached', 'flag', 'none'],
  // Playback held because the cache ran dry: the film is waiting for data
  // (buffering.ts). Observed, so it needs a full restart to start arriving.
  ['paused-for-cache', 'flag', 'none'],
  // A key pressed on mpv's own window (mpvKeys.ts). Never changes where mpv
  // has no window of its own.
  [KEY_PROPERTY, 'string', 'none'],
  // The mouse on mpv's own window (mpvMouse.ts), written by Skrin's script
  // there. Never changes where mpv has no window of its own.
  [MOUSE_PROPERTY, 'string', 'none'],
  // A game controller while mpv's own window is in front (mpvPad.ts), by the same script.
  [PAD_PROPERTY, 'string', 'none'],
  // The subtitle lines on screen now, as text, for the page to draw in each
  // eye of a 3D output (StereoSubtitles.tsx). mpv gives them whether or not
  // it draws them itself.
  ['sub-text', 'string', 'none'],
  ['secondary-sub-text', 'string', 'none'],
] as const;

/** The subtitle text now: the main line and the second (`sid2`). */
export interface SubText {
  main: string;
  second: string;
}
const subText: SubText = { main: '', second: '' };
const subTextListeners = new Set<(text: SubText) => void>();

/** Hear the subtitle text change, until the returned function is called. */
export function onSubText(listener: (text: SubText) => void): () => void {
  subTextListeners.add(listener);
  listener({ ...subText });
  return () => subTextListeners.delete(listener);
}

function heardSubText(which: keyof SubText, value: unknown): void {
  const text = typeof value === 'string' ? value : '';
  if (subText[which] === text) return;
  subText[which] = text;
  for (const l of subTextListeners) l({ ...subText });
}

/**
 * The page draws the subtitles, not mpv (a 3D output: once per eye,
 * stereoView.ts). mpv's own drawing is off meanwhile; "subtitles off" is
 * then the page's to honour, and `showSubtitles` / `subtitlesShown` speak
 * for it so the track panel never knows the difference.
 */
let pageDrawsSubs = false;
let subWish = true;
const subWishListeners = new Set<(shown: boolean) => void>();

/** Hear whether subtitles are wanted while the page draws them. */
export function onSubtitlesWanted(listener: (shown: boolean) => void): () => void {
  subWishListeners.add(listener);
  listener(subWish);
  return () => subWishListeners.delete(listener);
}

export async function setPageDrawsSubtitles(on: boolean): Promise<void> {
  if (isMedia3() || on === pageDrawsSubs) return;
  if (on) {
    subWish = (await readProperty('sub-visibility').catch(() => null)) ?? true;
    pageDrawsSubs = true;
    await setText('sub-visibility', 'no').catch(() => undefined);
    await setText('secondary-sub-visibility', 'no').catch(() => undefined);
  } else {
    pageDrawsSubs = false;
    await setText('sub-visibility', subWish ? 'yes' : 'no').catch(() => undefined);
    await setText('secondary-sub-visibility', 'yes').catch(() => undefined);
  }
  for (const l of subWishListeners) l(subWish);
}

/** On `window` for the reason above; each is about the one mpv. */
const onWindow = () =>
  window as unknown as {
    __mpvInit?: Promise<string>;
    __mpvGiveBack?: number;
    __mpvGoing?: Promise<void>;
  };

/**
 * A self-test run (selftest.ts) is silent, film after film. mpv is ended a
 * while after each film and started again for the next (GIVE_BACK_MS), and a
 * new mpv starts with sound: so every mpv this page starts starts mute, not
 * only the one running when the test began.
 */
let muteEveryStart = false;

/** Mute now, and every engine started from here on (self-tests only). */
export async function muteEveryEngine(): Promise<void> {
  muteEveryStart = true;
  await startEngine();
  await setText('mute', 'yes');
}

/** Start the engine, or wait for the start already under way. */
export function startEngine(): Promise<string> {
  const host = onWindow();
  window.clearTimeout(host.__mpvGiveBack);

  if (!host.__mpvInit) {
    const going = host.__mpvGoing ?? Promise.resolve();
    host.__mpvInit = going
      .then(loadCapabilities)
      .then(() => {
        // Media3 starts with the first file; there is nothing to start here.
        if (isMedia3()) return null;
        // A build with no engine at all says so instead of failing inside
        // the plugin.
        if (capabilitiesNow()?.engine === 'none') {
          throw new Error('This version of Skrin cannot play films on this device yet.');
        }
        return initialOptions();
      })
      .then((options) => {
        if (options === null) return 'main';
        return startMpv(muteEveryStart ? { ...options, mute: 'yes' } : options);
      });
  }

  return host.__mpvInit;
}

async function startMpv(options: MpvConfig['initialOptions']): Promise<string> {
  // Already there means this page replaced one whose process ended, and mpv
  // has gone on (pageRecovery.ts). It is set up already: `init` changes nothing
  // and Skrin's mouse script must not be loaded into it twice.
  const already = await invoke<boolean>('mpv_started').catch(() => false);
  const label = await init({ initialOptions: options, observedProperties: OBSERVED });
  // Remembered for "Copy these facts" (rawFacts.ts), which lists what Skrin set.
  noteChosenAll(options ?? {});
  void noteMissingNames();
  if (already) return label;
  // Applied individually and after startup: if a build rejects one of these
  // option names, we lose that refinement rather than the whole player.
  // `tone-mapping-mode` is exactly such a case — this libplacebo build
  // returns M_PROPERTY_UNKNOWN for it, and as an init option it aborted
  // startup entirely.
  const optional = { ...TONE_MAPPING_OPTIONS, ...IDLE_SURFACE_OPTIONS };
  for (const [key, value] of Object.entries(optional) as [MpvSettable, string | boolean | number][]) {
    try {
      await setText(key, value);
      noteChosen(key, value);
    } catch {
      console.warn(`mpv rejected optional setting ${key}=${value}`);
    }
  }
  // Before any film: whether this mpv merges a Dolby Vision enhancement layer.
  await probeEnhancementLayer();
  if (capabilitiesNow()?.mpv_video.own_window) {
    await bindKeys();
    await watchMouse();
  }
  return label;
}

let namesChecked = false;

/**
 * Once per run: the catalogued properties (mpvProps.ts) this mpv does not
 * have, one line each in app.log. The player shows "not known" for them, as
 * for a value not there yet; the log says which it was. An older mpv on some
 * Linux systems lacks newer properties.
 */
async function noteMissingNames(): Promise<void> {
  if (namesChecked) return;
  namesChecked = true;
  const list = await readProperty('property-list');
  if (!list) return;
  const { missing, olderMpv } = missingFrom(list);
  for (const name of [...missing, ...olderMpv]) {
    console.warn(`mpv: this mpv has no ${name}; the player says "not known" where it would use it`);
  }
}

/**
 * Bind every key Skrin uses to a message back to Skrin (mpvKeys.ts). One
 * refused key — a name this mpv does not know — costs that key only.
 */
async function bindKeys(): Promise<void> {
  // A known starting value, so the first `cycle-values` has one to leave.
  await setText(KEY_PROPERTY, 'none');
  for (const [index, [mpvKey]] of MPV_KEYS.entries()) {
    try {
      await command('keybind', [mpvKey, keyCommand(index)]);
    } catch (e) {
      console.warn(`mpv: could not bind ${mpvKey}`, e);
    }
  }
}

/**
 * Load Skrin's mouse script into mpv (mpvMouse.ts), and keep mpv from
 * moving its window when the film is dragged on: a drag there is the seek
 * bar's. Either failing costs that part only, and says so in app.log.
 */
async function watchMouse(): Promise<void> {
  try {
    const script = await invoke<string>('pointer_script');
    await command('load-script', [script]);
  } catch (e) {
    console.warn('mpv: the mouse script did not load; the mouse will do nothing in the player', e);
  }
  await setText('window-dragging', 'no').catch((e) =>
    console.warn('mpv: window-dragging could not be switched off', e)
  );
}


// ---- Skrin's terms ----------------------------------------------------------

/** What the engine says happened. */
export type PlaybackEvent =
  /** A file is open and its tracks can be read. */
  | { type: 'loaded' }
  /** Playback (re)started after a load or a seek. */
  | { type: 'restarted' }
  /**
   * The file closed. `eof` is the end of the film; `error` a file that could
   * not be played (moved, deleted, a share that went away), with the engine's
   * own words when it gave any; `other` is a stop, a replacement, a quit.
   */
  | { type: 'ended'; reason: 'eof' | 'error' | 'other'; detail?: string }
  /** The last frame is on screen and held there. */
  | { type: 'reached-end' }
  | { type: 'paused'; value: boolean }
  /** Playback held for data, or going again (mpv's `paused-for-cache`). */
  | { type: 'waiting'; value: boolean }
  | { type: 'position'; value: number | null }
  | { type: 'duration'; value: number | null }
  /**
   * A key pressed on the engine's own window, by its DOM name — only where
   * the engine has one (capabilities `own_window`).
   */
  | { type: 'key'; key: string }
  /**
   * The mouse on the engine's own window: every event its script still lists
   * (mpvMouse.ts), at `x`, `y` in that window's pixels, `time` on the
   * engine's clock in milliseconds; the page takes the new ones
   * (pageMouse.ts). Only where the engine has one (capabilities `own_window`).
   */
  | { type: 'mouse'; events: MouseEvent[] }
  /**
   * A game controller while the engine's own window is in front (mpvPad.ts),
   * listed as the mouse's events are. Only where the engine has one.
   */
  | { type: 'pad'; events: PadEvent[] }
  /**
   * The sound would not play the way it was opened, and the engine took the
   * next way (Media3 only): `step` 1 decoded on the device — `chosen` is the
   * track playing now, another one when the film's own could not be decoded
   * — and 2 without sound.
   */
  | { type: 'audio-fallback'; step: number; format: string; chosen: string | null };

/**
 * Hear every `PlaybackEvent`, until the returned function is called.
 *
 * Two of mpv's channels feed it — its events and its observed properties —
 * and the caller no longer needs to know which says what.
 */
export async function onPlaybackEvent(handle: (event: PlaybackEvent) => void): Promise<() => void> {
  await loadCapabilities();
  if (isMedia3()) return media3.listen(handle);
  const offEvents = await listenEvents((event) => {
    switch (event.event) {
      case 'file-loaded':
        handle({ type: 'loaded' });
        break;
      case 'playback-restart':
        landed?.();
        handle({ type: 'restarted' });
        break;
      case 'end-file': {
        const { reason, file_error } = event as { reason?: string; file_error?: string };
        handle({
          type: 'ended',
          reason: reason === 'eof' ? 'eof' : reason === 'error' ? 'error' : 'other',
          detail: file_error,
        });
        break;
      }
    }
  });
  const offProperties = await observeProperties(OBSERVED, ({ name, data }) => {
    switch (name) {
      case 'pause':
        handle({ type: 'paused', value: data as boolean });
        break;
      case 'time-pos':
        handle({ type: 'position', value: data as number | null });
        break;
      case 'duration':
        handle({ type: 'duration', value: data as number | null });
        break;
      case 'paused-for-cache':
        handle({ type: 'waiting', value: data === true });
        break;
      case 'eof-reached':
        if (data === true) handle({ type: 'reached-end' });
        break;
      case 'sub-text':
        heardSubText('main', data);
        break;
      case 'secondary-sub-text':
        heardSubText('second', data);
        break;
      case KEY_PROPERTY: {
        const key = keyFromValue(data);
        if (key !== null) handle({ type: 'key', key });
        break;
      }
      case MOUSE_PROPERTY: {
        // Every event the script still lists, not only the new ones: which
        // are new is decided once, where they reach the page (pageMouse.ts),
        // because more than one listener can hear this property and a number
        // shared between them let the first take events the player's own
        // never saw (round 8, Part H build).
        const events = parseMouse(data);
        if (events.length) handle({ type: 'mouse', events });
        break;
      }
      case PAD_PROPERTY: {
        const events = parsePad(data);
        if (events.length) handle({ type: 'pad', events });
        break;
      }
    }
  });
  return () => {
    offEvents();
    offProperties();
  };
}

// ---- Blu-ray discs ------------------------------------------------------------
//
// A disc folder or image is opened as `bd://` with `bluray-device` set to it:
// mpv plays neither when given the path itself (disc.rs says what was
// measured). mpv's `path` is then `bd://`; `openPath` answers with the disc's own.

/** How a library entry is opened, from `disc_source` in disc.rs. */
interface DiscSource {
  disc: boolean;
  /** A loose Blu-ray clip's track languages by PID, from its disc's CLPI. */
  languages: Record<string, string>;
  /** For a disc: where mpv's log stood as it was opened. */
  log_mark: number | null;
  /** The file is not of the size asked about. */
  other_size: boolean;
}

/** Why a disc did not open, as mpv's log says (disc.rs). */
export interface DiscFailure {
  /** `AACS` or `BD+` when mpv said the disc is encrypted with it. */
  protection: string | null;
  /** mpv's own words. */
  said: string[];
}

/** The disc that is open, or being opened, as `bd://`; null for a file. */
let openDisc: string | null = null;
/** Where mpv's log stood as that disc was opened. */
let discLogMark = 0;
/** Languages for the open file's tracks where the file itself has none. */
let clipLanguages: Record<string, string> = {};

/**
 * Open `path`, replacing whatever was playing, at `start` seconds if given.
 *
 * Resolves as soon as the engine has *accepted* the file, not when it opened:
 * a file that cannot be played says so later, as an `ended` event with
 * reason `error`.
 */
/**
 * Open a file, at `start` seconds or else at `share` (0–1) of its length — a
 * resume point from Trakt on a copy whose length is not known here.
 */
export async function openFile(
  path: string,
  start: number | null,
  share: number | null = null,
  kept: KeptPlace | null = null
): Promise<void> {
  const wanted = newWish();
  if (isMedia3()) return media3.open(path, start, share, wanted);
  soundTurn += 1;
  forgetSkip();
  // The one error Skrin answers with is a drive that does not answer
  // (disc.rs): said as it is, rather than opening a file mpv cannot read.
  const source = await invoke<DiscSource>('disc_source', { path, size: kept?.size ?? null }).catch(
    (e): DiscSource => {
      if (String(e).includes('not answering')) throw e;
      console.warn('player: could not ask whether this is a disc', e);
      return { disc: false, languages: {}, log_mark: null, other_size: false };
    }
  );
  // Another film was chosen, or the player closed, while the drive answered.
  if (!wanted()) return;
  forgetSkip();
  openDisc = source.disc ? path : null;
  discLogMark = source.log_mark ?? 0;
  clipLanguages = source.languages;
  if (kept && source.other_size) {
    start = null;
    kept.onChanged();
  }
  // The per-file `start` option opens the file at the resume point; the form
  // of `loadfile` that carries it depends on the mpv (loadfile.ts).
  // mpv takes a share as a percentage of the file's own length.
  const at =
    start !== null
      ? `start=${start}`
      : share !== null
        ? `start=${(share * 100).toFixed(3)}%`
        : null;
  const run = (name: string, args: string[]) => command(name, args);
  await sendLoad(path, wanted, async () => {
    if (source.disc) {
      // Through `set`, a plain string: a path in the per-file options would
      // need quoting for every comma a folder name can hold.
      await setText('bluray-device', path);
      // Closed, or another film chosen, meanwhile: its stop has gone before
      // this, and the disc would play behind Home.
      if (!wanted()) return;
      await loadfile(run, 'bd://', at);
    } else {
      await loadfile(run, path, at);
    }
  });
}

/**
 * Why the disc just tried did not open, or null — also for a file that is
 * not a disc, whose reason mpv's end-file event already gives.
 */
export async function discFailure(): Promise<DiscFailure | null> {
  if (isMedia3() || openDisc === null) return null;
  return invoke<DiscFailure | null>('disc_failure', { from: discLogMark }).catch(() => null);
}

/**
 * What a file that failed to open turned out to be (there, empty, not allowed),
 * so the screen says the truth. `unknown` when the backend cannot say.
 */
export async function fileState(path: string): Promise<FileState> {
  return invoke<FileState>('file_state', { path }).catch(() => 'unknown' as const);
}

/**
 * After leaving a film, mpv holds on to about a gigabyte: its picture buffers
 * and decoders (seen after 4K: 1.3 GB and 1.09 GB of graphics memory on one
 * computer for as long as anyone watched, 500 MB on another). Stopping the film
 * does not free them; ending mpv does, within a second. It is started again for
 * the next film, which then opens about half a second later (GOTCHAS, HISTORY).
 * Not at once, so leaving a film to choose another costs nothing.
 */
export const GIVE_BACK_MS = 30000;

/**
 * The player closed: end mpv in a while, unless a film opens first. Called in
 * the same moment as the player closing, before the next can open: `startEngine`
 * takes it back.
 */
export function giveBackEngineSoon(): void {
  if (isMedia3()) return;
  const host = onWindow();
  window.clearTimeout(host.__mpvGiveBack);
  host.__mpvGiveBack = window.setTimeout(() => void giveBackEngine(), GIVE_BACK_MS);
}

async function giveBackEngine(): Promise<void> {
  const host = onWindow();
  // Something the timer did not hear of is playing: leave it.
  const idle = await readProperty('idle-active');
  if (idle !== true || !host.__mpvInit) return;
  host.__mpvInit = undefined;
  // Everything mpv's end could wait for is done by now, and the next start
  // waits for this: two of them on one window is the crash above.
  host.__mpvGoing = invoke<void>('mpv_give_back')
    .catch((e) => console.warn('mpv: could not be ended', e))
    .finally(() => {
      host.__mpvGoing = undefined;
    });
  console.info('mpv: ended until the next film, to give back its memory');
}

/** Close the file. Nothing plays afterwards; the engine stays up for a while. */
export async function stopPlayback(): Promise<void> {
  // A film still waiting for its drive is not wanted any more either.
  newWish();
  if (isMedia3()) return media3.stop();
  soundTurn += 1;
  forgetSkip();
  await command('stop');
}

export async function setPaused(paused: boolean): Promise<void> {
  if (isMedia3()) return media3.setPaused(paused);
  await setText('pause', paused);
}

/** Whether it is paused, as the engine says; throws if it cannot say. */
export async function isPaused(): Promise<boolean> {
  if (isMedia3()) return (await media3.state()).paused;
  return (await mpvGet('pause')) as boolean;
}

/** Seeks asked for so far: a skip in two steps stops when a newer one comes. */
let seeks = 0;
/** Resolved when mpv says playback goes on after a jump (`playback-restart`). */
let landed: (() => void) | null = null;
/** The longest a jump is waited for: a share can take seconds. */
const LANDING_MS = 8000;

/**
 * Another film, or none: a skip still waiting to land was the last film's. The
 * new film's own first `playback-restart` would answer it, and the skip's next
 * jump would then go to the new film.
 */
function forgetSkip(): void {
  seeks += 1;
  landed = null;
}

/** Exactly there: resume, the seek bar, chapters and marker jumps. */
export async function seekTo(seconds: number): Promise<void> {
  seeks += 1;
  playedPlace.asked();
  if (isMedia3()) return media3.seek(seconds, false);
  await command('seek', [seconds, 'absolute']);
}

/** One jump of a skip, and where the film stands after it; null when mpv does not say in time. */
async function jump(seconds: number, how: string): Promise<number | null> {
  let timer = 0;
  // Asked for before the jump is sent, or its answer could come first.
  const there = new Promise<boolean>((done) => {
    landed = () => done(true);
    timer = window.setTimeout(() => done(false), LANDING_MS);
  });
  // A skip's second jump is no more the film playing than its first.
  playedPlace.asked();
  try {
    await command('seek', [seconds, how]);
    return (await there) ? await mpvGet('time-pos') : null;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * A skip from `from` to `seconds`: quick, on a keyframe near it, because the
 * frames between a keyframe and the exact second are not decoded and thrown
 * away — on a 4K remux and a weak decoder, up to a second or two per skip.
 * Which keyframe is quickSkip.ts's rule; Media3 is told the same limits and
 * chooses itself (Media3Plugin.kt).
 */
export async function skipTo(seconds: number, from: number): Promise<void> {
  const mine = ++seeks;
  playedPlace.asked();
  if (isMedia3()) return media3.seek(seconds, false, true);
  await quickSkip(
    from,
    seconds,
    {
      keyframeBefore: (s) => jump(s, 'absolute+keyframes'),
      keyframeAfter: (s) => jump(s, 'relative+keyframes'),
      exactly: (s) => jump(s, 'absolute+exact'),
    },
    () => mine === seeks
  );
}

/** A skip from where the film is: the on-screen buttons and a remote's transport keys. */
export async function skipBy(seconds: number): Promise<void> {
  if (isMedia3()) {
    playedPlace.asked();
    return media3.seek(seconds, true, true);
  }
  const from = await mpvGet('time-pos');
  if (from === null) return;
  const duration = await mpvGet('duration');
  // A second short of the end, as the arrows stop: the film then ends by itself.
  const last = duration && duration > 1 ? duration - 1 : Number.POSITIVE_INFINITY;
  await skipTo(Math.min(Math.max(0, from + seconds), Math.max(from, last)), from);
}

/**
 * How many seconds of the film are loaded ahead of the play head, as the
 * player reports it: mpv's demuxer cache (`demuxer-cache-duration`, a scalar
 * read), Media3's buffered position. Null when the player says nothing.
 */
export async function bufferedAhead(): Promise<number | null> {
  if (isMedia3()) {
    const { position, buffered } = await media3.state();
    return position !== null && buffered != null ? Math.max(0, buffered - position) : null;
  }
  const ahead = await readProperty('demuxer-cache-duration');
  return typeof ahead === 'number' && Number.isFinite(ahead) ? Math.max(0, ahead) : null;
}

/**
 * The file that is open, by the path it was asked for with, or null: nothing
 * is open, or a new film has been asked for and the last one still plays.
 * Never mpv's own `path`, which is written its own way (openedFile.ts); only
 * a page that has asked for nothing itself has no better answer.
 */
export async function openPath(): Promise<string | null> {
  if (isMedia3()) return (await media3.state()).path;
  const ours = await openedFile(() => mpvGet('playlist-playing-pos'));
  return ours !== undefined ? ours : ((await mpvGet('path')) ?? null);
}

/**
 * What is open and where it is, asked for rather than waited for. The path is
 * null when nothing is, as `openPath` says it; a failure to read anything
 * throws.
 */
export async function nowPlaying(): Promise<{
  path: string | null;
  position: number | null;
  duration: number | null;
}> {
  if (isMedia3()) {
    const { path, position, duration } = await media3.state();
    return { path, position, duration };
  }
  const [path, position, duration] = await Promise.all([
    openPath(),
    mpvGet('time-pos'),
    mpvGet('duration'),
  ]);
  return { path, position, duration };
}

/**
 * The file mpv has open (its path as mpv writes it) and how far it is, without starting mpv: for a page
 * that has just replaced one whose process ended (pageRecovery.ts). Null when
 * mpv is not running or has nothing open, and for what a new page cannot open
 * by a path it can read back (a disc).
 */
export async function filmPlayingNow(): Promise<{
  path: string;
  position: number;
  paused: boolean;
} | null> {
  await loadCapabilities();
  if (isMedia3()) return null;
  // The start waits for these: a lost answer is asked for again.
  const started = await askUntilAnswered('mpv: started', () => invoke<boolean>('mpv_started')).catch(
    () => false
  );
  if (!started) return null;
  const [path, position, paused] = await askUntilAnswered('mpv: the film that plays', () =>
    Promise.all([mpvGet('path'), mpvGet('time-pos'), mpvGet('pause')])
  );
  if (!path || position === null || /^[a-z]+:\/\//.test(path)) return null;
  return { path, position, paused: paused === true };
}

/**
 * Whether the picture fills the screen. Where the engine has a window of its
 * own (Linux), that window is the picture and Skrin's is hidden behind it —
 * and may be full screen for reasons of its own (overlay.ts) — so the
 * engine's window is the one asked. Elsewhere the picture is in Skrin's.
 */
export async function isPictureFullscreen(): Promise<boolean> {
  // Android has no windows: the picture always fills the screen, and there is
  // no smaller size for Back to step down to first.
  if (isMedia3()) return false;
  if (capabilitiesNow()?.mpv_video.own_window) {
    // Unreadable counts as not fullscreen: Back asks this first, and an error
    // here would otherwise leave Back doing nothing at all.
    return (await mpvGet('fullscreen').catch(() => false)) === true;
  }
  return getCurrentWindow().isFullscreen();
}

export async function setPictureFullscreen(on: boolean): Promise<void> {
  if (isMedia3()) return;
  if (capabilitiesNow()?.mpv_video.own_window) {
    // Skrin's window floats only while the picture is full screen: over a
    // windowed film it would sit on top of it (seen in a nested Sway).
    const maximise = !on && (await fitWindowForPlayer('tile'));
    const before = maximise ? await windowSize() : '';
    await setText('fullscreen', on);
    if (maximise) await maximiseOnceOut(before);
    if (on) await fitWindowForPlayer('float');
    return;
  }
  await getCurrentWindow().setFullscreen(on);
}

const windowSize = async () =>
  `${await readProperty('osd-width').catch(() => null)}x${await readProperty('osd-height').catch(() => null)}`;

/** How long the desktop has to take the film's window out of full screen. */
const LEAVE_WAIT_MS = 1000;

/**
 * Maximise the film's window once the desktop has taken it out of full screen:
 * its size is no longer `before`. Asked while it still is, GNOME answers
 * "maximised, at a size of your own choosing" for a window that opened full
 * screen, and mpv keeps the whole screen's, its top under the top bar
 * (docs/GOTCHAS.md). A window whose own size is the screen's never changes;
 * by then it has had time enough.
 */
async function maximiseOnceOut(before: string): Promise<void> {
  try {
    const until = performance.now() + LEAVE_WAIT_MS;
    while ((await windowSize()) === before && performance.now() < until) {
      await new Promise((done) => setTimeout(done, 40));
    }
    // Back in full screen meanwhile (a second press): nothing to place.
    if ((await mpvGet('fullscreen')) === false) await setText('window-maximized', true);
  } catch (e) {
    console.warn('mpv: the film’s window could not be maximised', e);
  }
}

/**
 * Where mpv has a window of its own, keep Skrin's window the screen's size
 * while the picture is full screen — its photo is the player's controls — by
 * floating it on a tiling desktop (Sway, Hyprland), where it would otherwise
 * be squeezed beside the film's window (`display.rs` → `player_window`).
 * Nothing happens elsewhere; never throws.
 *
 * The answer to `tile`: whether the film's window is to be maximised as it
 * leaves full screen, so it covers Skrin's.
 */
export async function fitWindowForPlayer(how: 'float' | 'tile' | 'close'): Promise<boolean> {
  if (!capabilitiesNow()?.mpv_video.own_window) return false;
  return invoke<boolean>('player_window', { how }).catch((e) => {
    console.warn('display: Skrin’s window not fitted for the player', e);
    return false;
  });
}

// ---- the screen and the sound, where the system does them -------------------
//
// Media3 only (capabilities `system_output`): the screen's modes and the
// film's picture as Android has them, for `displaySwitch.ts` to choose from
// by the same rule as everywhere else, and what the TV and the receiver
// take, for Settings. mpv's systems answer these through `display.rs`.

/** The film's picture once the engine knows it, else null. */
export async function videoFacts(): Promise<Film | null> {
  return isMedia3() ? (await media3.state()).video : null;
}

export const systemScreen = () => media3.screen();
/**
 * What the engine says it is doing, for the details panel — Media3's own
 * facts (statsMedia3.ts); mpv's are read as its properties (stats.ts).
 */
export type PlayerFacts = media3.Facts;
export const playerFacts = () => media3.facts();
export const askScreenMode = (width: number, height: number, rate: number) =>
  media3.setMode(width, height, rate);
export const restoreScreenMode = () => media3.restoreMode();
export const systemOutput = () => media3.output();
/**
 * The highest bitrate Android says the device's video decoders are made for
 * (the notice under Play, `ui/heavyFile.ts`). Null off Android: mpv's
 * decoders are not limited this way, so nothing is said there.
 */
export const decoderLimits = () =>
  isMedia3() ? media3.decoderLimits() : Promise.resolve(null);

/** Whether the last frame has been reached; false while nothing is open. */
export async function hasReachedEnd(): Promise<boolean> {
  try {
    if (isMedia3()) return (await media3.state()).ended;
    return (await mpvGet('eof-reached')) === true;
  } catch {
    return false;
  }
}

// ---- tracks, subtitles, volume, chapters --------------------------------------
//
// Still Skrin's terms: what the track panel, the volume control and the
// credits ladder need, said the same way whichever engine plays. Formats are
// named as FFmpeg names them — `truehd`, `eac3`, "DTS-HD MA" — which is
// Skrin's own vocabulary for them already (ffprobe's badges speak it too),
// so an engine that says them otherwise translates into it.

/** One audio, subtitle or video track of the open file. */
export interface Track {
  /** The engine's number for it, good until the file is opened again. */
  id: number;
  type: 'video' | 'audio' | 'sub' | string;
  title?: string;
  lang?: string;
  /** FFmpeg's name for the format: `truehd`, `eac3`, `subrip`, `hdmv_pgs_subtitle`. */
  codec?: string;
  selected: boolean;
  forced: boolean;
  /** From a file of its own beside the film, or fetched, not inside the film. */
  external: boolean;
  default: boolean;
  /** Audio only: channels as the file carries them. */
  channels?: number;
  /** FFmpeg's profile name — where "DTS-HD MA" and "Atmos" are said. */
  profile?: string;
  /** Subtitles for the deaf and hard of hearing (SDH). */
  hearingImpaired?: boolean;
  /** Audio description: the file's own flag (mpv's `visual-impaired`). */
  visualImpaired?: boolean;
  /** Audio only: the channel layout as mpv names it (`5.1(side)`). */
  layout?: string;
  /** A separate file's path, as mpv opened it. */
  externalFilename?: string;
}

/**
 * Every track, read field by field as scalars — **all at once**. Never
 * `getProperty('track-list', 'node')`: the node format deserialises a
 * nested array-of-maps across the FFI boundary and reliably crashed the
 * process with STATUS_ACCESS_VIOLATION on file load. Each read is an IPC
 * round trip, and they used to be awaited one after another: nine per track,
 * so a release with twelve audio and subtitle tracks spent over a hundred
 * sequential round trips on it, twice per file. Order is kept by index.
 */
export async function readTracks(): Promise<Track[]> {
  if (isMedia3()) return media3.tracks();
  const count = (await readProperty('track-list/count')) ?? 0;
  // A loose Blu-ray clip's languages are in its disc's CLPI, keyed by PID —
  // which is mpv's `src-id` for a transport stream's track. Read only then.
  const languages = clipLanguages;
  const joinLanguages = Object.keys(languages).length > 0;

  const read = async (i: number): Promise<Track | null> => {
    const at = <F extends string>(field: F) => `track-list/${i}/${field}` as const;
    const [
      type,
      id,
      title,
      lang,
      codec,
      selected,
      forced,
      external,
      isDefault,
      channels,
      profile,
      hearingImpaired,
      sourceId,
      externalFilename,
      visualImpaired,
      layout,
    ] = await Promise.all([
      readProperty(at('type')),
      readProperty(at('id')),
      readProperty(at('title')),
      readProperty(at('lang')),
      readProperty(at('codec')),
      readProperty(at('selected')),
      readProperty(at('forced')),
      readProperty(at('external')),
      readProperty(at('default')),
      readProperty(at('demux-channel-count')),
      readProperty(at('codec-profile')),
      readProperty(at('hearing-impaired')),
      joinLanguages ? readProperty(at('src-id')) : null,
      readProperty(at('external-filename')),
      readProperty(at('visual-impaired')),
      readProperty(at('demux-channels')),
    ]);
    if (!type) return null;
    return {
      id: id ?? i,
      type,
      title: title ?? undefined,
      lang: lang ?? (sourceId !== null ? languages[String(sourceId)] : undefined),
      codec: codec ?? undefined,
      selected: selected ?? false,
      forced: forced ?? false,
      external: external ?? false,
      default: isDefault ?? false,
      channels: channels ?? undefined,
      profile: profile ?? undefined,
      hearingImpaired: hearingImpaired ?? false,
      externalFilename: externalFilename ?? undefined,
      visualImpaired: visualImpaired ?? false,
      layout: layout ?? undefined,
    };
  };

  const tracks = await Promise.all(Array.from({ length: count }, (_, i) => read(i)));
  return withMarks(tracks.filter((t): t is Track => t !== null), filesBeside);
}

/**
 * Play this audio track, or show this subtitle track. Through mpv's `set`
 * input command, not `setProperty`: the typed setter sends JS numbers as
 * MPV_FORMAT_DOUBLE, and sid/aid are choice-style properties ("auto" / "no"
 * / an integer) whose handlers do not implement that format — they return
 * M_PROPERTY_NOT_IMPLEMENTED.
 */
export async function chooseTrack(kind: 'audio' | 'sub', id: number): Promise<void> {
  if (isMedia3()) return media3.selectTrack(kind, id);
  if (kind === 'sub') return setText('sid', String(id));
  const mine = ++soundTurn;
  // Silent already because the last change went wrong counts as sound.
  soundRan = (watchingSound > 0 && soundRan) || (await readProperty('audio-pts')) !== null;
  await setText('aid', String(id));
  void watchSwitch();
  void watchSound(() => mine === soundTurn);
}

/** Films opened or closed and sound tracks chosen so far: a watch of the sound ends at the next. */
let soundTurn = 0;
/** There was sound before the track was changed: a track that had ended is no fault. */
let soundRan = false;
let watchingSound = 0;
/**
 * While the sound is lined up, and a while after, a film that stands still is
 * on its way and not stuck: `freeStuckSwitch`'s relative seek would jump back,
 * also when the next track is chosen meanwhile.
 */
let liningUpUntil = 0;
const pause = (ms: number) => new Promise<void>((done) => window.setTimeout(done, ms));

/** mpv can stand still for good after a change of sound track (stuckSwitch.ts). */
async function watchSwitch(): Promise<void> {
  const freed = await freeStuckSwitch({
    held: async () => (performance.now() < liningUpUntil ? null : readProperty('paused-for-cache')),
    position: () => readProperty('time-pos'),
    nudge: () => command('seek', [0, 'relative+exact']),
    wait: pause,
  }).catch(() => false);
  if (freed) console.warn('audio: the film stood still after the change of track; sought to where it was');
}

/** Or play on without sound until the read-ahead is used up (stuckSwitch.ts). */
async function watchSound(still: () => boolean): Promise<void> {
  watchingSound += 1;
  const linedUp = await bringSoundBack({
    still,
    jumps: () => seeks,
    look: async () => {
      const [paused, held, position, sound, cache, output, profile] = await Promise.all([
        readProperty('pause'),
        readProperty('paused-for-cache'),
        readProperty('time-pos'),
        readProperty('audio-pts'),
        readProperty('demuxer-cache-state'),
        readProperty('current-ao'),
        readProperty('current-tracks/video/dolby-vision-profile'),
      ]);
      return {
        running: paused === false && held === false,
        position,
        sound,
        // Two layers are what the fault needs (profile 7).
        astray: soundAstray(cache, position, soundRan && profile === 7),
        output: output !== null,
      };
    },
    canLineUp: async () => (await readProperty('demuxer-seekable-cache')) === 'auto',
    setReadAhead: async (use) => {
      liningUpUntil = performance.now() + LINE_UP_MS;
      await setText('demuxer-seekable-cache', use ? 'auto' : 'no');
    },
    seekTo: (seconds) => command('seek', [seconds, 'absolute+exact']),
    wait: pause,
    now: () => performance.now(),
  }).catch((e) => {
    console.warn('audio: the sound could not be lined up after the change of track', e);
    return false;
  });
  watchingSound -= 1;
  if (linedUp) console.warn('audio: no sound after the change of track; read again from where the film was');
}

/**
 * The second subtitles, drawn at the top (`secondary-sid`), or none. Set on
 * every file, `no` included: like `sid`, mpv keeps the number for the next
 * file, where it would pick whatever track has it. mpv only; Media3 shows
 * one text track.
 */
export async function chooseSecondTrack(id: number | null): Promise<void> {
  if (isMedia3()) return;
  await setText('secondary-sid', id === null ? 'no' : String(id));
}

/** Show or hide the subtitles, keeping the track chosen. */
/** The box behind Media3's captions (subtitleStyle.ts); mpv's has its own options. */
export async function setCaptionBox(box: boolean): Promise<void> {
  if (isMedia3()) return media3.setSubtitleBox(box);
}

/** Media3's subtitle layer moved up by a share of its height (subtitleLift.ts). */
export async function setSubtitleLiftMedia3(share: number): Promise<void> {
  if (isMedia3()) return media3.setSubtitleLift(share);
}

export async function showSubtitles(visible: boolean): Promise<void> {
  if (isMedia3()) return media3.showSubtitles(visible);
  if (pageDrawsSubs) {
    subWish = visible;
    for (const l of subWishListeners) l(subWish);
    return;
  }
  await setText('sub-visibility', visible ? 'yes' : 'no');
}

/** Whether subtitles are showing, as the engine says; showing when it cannot say. */
export async function subtitlesShown(): Promise<boolean> {
  if (isMedia3()) return (await media3.state()).subtitlesShown;
  if (pageDrawsSubs) return subWish;
  return (await readProperty('sub-visibility')) ?? true;
}

/** The files beside the open film, for the marks mpv does not read (subtitlesBeside.ts). */
let filesBeside: SubtitleFile[] = [];
/** What was opened by hand for it (subtitleByHand.ts). */
let byHand: OpenedHere | null = null;

/** Whether `path` is the open film: a slow drive can answer after another film
 * was chosen, and mpv adds to whatever is open. */
async function stillOpen(path: string): Promise<boolean> {
  const open = await openPath().catch(() => null);
  return open !== null && samePath(open, path);
}

/**
 * Hand mpv the subtitle files that belong to the open film (subtitle_files.rs
 * decides; mpv does not look, `sub-auto=no`), not chosen, with the language
 * their names give, so the remembered languages can choose among them as
 * among the rest. And those opened for it by hand, each file once: mpv does
 * not notice one it is handed twice. Media3 was handed the first as the film
 * opened. A folder that cannot be read adds none.
 */
export async function addSubtitlesBeside(path: string): Promise<void> {
  if (isMedia3()) return;
  filesBeside = [];
  byHand = null;
  const [found, hand] = await Promise.all([
    invoke<SubtitleFile[]>('subtitle_files', { path }).catch((e) => {
      console.warn('subtitle files beside the film not looked for', e);
      return [];
    }),
    askByHand(path, false),
  ]);
  if (!(await stillOpen(path))) return;
  byHand = { ...hand, film: path, beside: found.map((f) => f.path) };
  await addFiles(path, withoutTwice(found, hand.files));
}

async function addFiles(path: string, files: SubtitleFile[]): Promise<void> {
  filesBeside = [...filesBeside, ...files];
  for (const f of files) {
    if (!(await stillOpen(path))) return;
    await command('sub-add', subAdd(f)).catch((e) => console.warn(`could not add ${fileName(f.path)}`, e));
  }
}

/** What was opened by hand for the film at `path`, while it is the open one. */
export function openedByHand(path: string): OpenedHere | null {
  return byHand && samePath(byHand.film, path) ? byHand : null;
}

/**
 * Files on a drive that slept as the film started, now that it answered: not
 * chosen, as the others. False when the film is no longer open.
 */
export async function addLateSubtitles(path: string, hand: ByHand): Promise<boolean> {
  const here = openedByHand(path);
  if (isMedia3() || !here || !(await stillOpen(path))) return false;
  byHand = { ...here, ...hand };
  await addFiles(path, withoutTwice(filesBeside, hand.files).slice(filesBeside.length));
  return stillOpen(path);
}

/**
 * Give the open film at `path` a subtitle file somebody just opened, not
 * chosen, unless it has it. False when the film is no longer open; fails in
 * words when mpv cannot read the file.
 */
export async function addOpenedSubtitle(path: string, file: SubtitleFile): Promise<boolean> {
  if (isMedia3() || !(await stillOpen(path))) return false;
  if (!filesBeside.some((f) => samePlace(f.path, file.path))) {
    filesBeside = [...filesBeside, file];
    const added = await command('sub-add', subAdd(file)).then(
      () => true,
      (e) => {
        console.warn(`could not add ${fileName(file.path)}`, e);
        return false;
      }
    );
    if (!added) {
      filesBeside = filesBeside.filter((f) => f !== file);
      throw new Error(`Skrin could not read ${fileName(file.path)} as subtitles.`);
    }
  }
  const here = openedByHand(path) ?? { ...NONE, film: path, beside: [] };
  const others = here.files.filter((f) => !samePlace(f.path, file.path));
  byHand = {
    ...here,
    files: [{ ...file, chosen: true }, ...others.map((f) => ({ ...f, chosen: false }))],
  };
  return true;
}

/**
 * Add a subtitle file to the open film, choose it and show it. `title` is
 * the name the track panel gives it. Media3 opens the film again with it, at
 * the same moment: a short pause.
 */
export async function addSubtitle(path: string, language: string, title: string): Promise<void> {
  if (isMedia3()) return media3.addSubtitle(path, language, title);
  await command('sub-add', [path, 'select', title, language]);
  await showSubtitles(true);
}

/**
 * The top of the volume control here: VOLUME_MAX on mpv, where the part
 * above 100 is a gain and a limiter (soundLevel.ts `setBoost`); Media3's gain
 * stops at the film's own level, so on Android there is no boost (docs/DESIGN.md, "The volume goes to 200%").
 */
export function volumeMax(): number {
  return isMedia3() ? VOLUME_NORMAL : VOLUME_MAX;
}

/**
 * mpv's own volume, 0–100: the boost above it is a filter (soundLevel.ts
 * `setBoost`), so that a limiter can come after it. Through `set` rather than
 * `setProperty`: the command takes a string and lets mpv parse it, which
 * sidesteps the typed-number trouble some properties have with the plugin
 * (docs/GOTCHAS.md, `sid` / `aid`).
 */
export async function setVolume(level: number): Promise<void> {
  // Neither engine is handed more than 100.
  if (isMedia3()) return media3.setVolume(Math.min(level, VOLUME_NORMAL));
  await setText('volume', String(Math.min(level, VOLUME_NORMAL)));
}

export async function setMuted(muted: boolean): Promise<void> {
  if (isMedia3()) return media3.setMuted(muted);
  await setText('mute', muted ? 'yes' : 'no');
}

/**
 * Whether the sound is going to the receiver as an untouched bitstream, where
 * Skrin's volume does nothing — the receiver's own control is the one.
 */
export async function soundGoesUntouched(): Promise<boolean> {
  if (isMedia3()) return (await media3.state()).untouched;
  const format = await readProperty('audio-out-params/format');
  return format?.startsWith('spdif-') ?? false;
}

/** One chapter of the open file. */
export interface Chapter {
  /** Seconds from the start of the file. */
  time: number;
  title: string | null;
}

/** What mpv's `chapter-list/N/title` says for a chapter the file gives no title. */
const MPV_UNNAMED_CHAPTER = '(unnamed)';

/**
 * The file's chapters in order, or an empty list when it has none. Same rule
 * as `readTracks`: never `chapter-list` as a node, every field a flat
 * indexed scalar.
 *
 * Media3 reads no chapters from a file, so on Android there are none and
 * the credits ladder goes by its other rungs (skip.ts).
 */
export async function readChapters(): Promise<Chapter[]> {
  if (isMedia3()) return [];
  const count = (await readProperty('chapters')) ?? 0;

  // All at once, in index order — see `readTracks` for why.
  const read = async (i: number): Promise<Chapter | null> => {
    const [time, title] = await Promise.all([
      readProperty(`chapter-list/${i}/time`),
      readProperty(`chapter-list/${i}/title`),
    ]);
    // A chapter with no start time is not usable for anything here. Its title
    // may still be missing, which is ordinary — most remuxes number chapters
    // rather than naming them.
    if (time === null || Number.isNaN(time)) return null;
    // mpv answers a chapter with no title with its own placeholder, not with
    // nothing (docs/GOTCHAS.md): the name is ours to give ("Chapter 2").
    return { time, title: title === MPV_UNNAMED_CHAPTER ? null : title };
  };

  const chapters = await Promise.all(Array.from({ length: count }, (_, i) => read(i)));
  return chapters.filter((c): c is Chapter => c !== null);
}

// ---- mpv's terms -------------------------------------------------------------

export type { ScalarFormat, ScalarValue, MpvReadable, MpvSettable } from './mpvProps';

/** Whether mpv's terms are there to call at all: not where Media3 plays. */
export const hasMpv = () => !isMedia3();

/**
 * An mpv input command, as mpv's own `input.conf` would spell it. Not `set`:
 * a property is changed with `mpvSet`, which takes catalogued names only.
 */
export async function mpvCommand<C extends string>(
  name: C extends 'set' ? never : C,
  args: (string | number | boolean)[] = []
): Promise<void> {
  await command(name, args);
}

/** Read a catalogued mpv property (mpvProps.ts); throws where mpv refuses. See `readProperty`. */
export async function mpvGet<W extends MpvReadable>(name: W): Promise<ValueOf<W> | null> {
  const format = formatOf(name) as ScalarFormat;
  return ((await getProperty(name, format)) ?? null) as ValueOf<W> | null;
}

/**
 * Any mpv property as text, unchecked: for the self-test's and the MCP's
 * diagnostic reads, which name what mpv has rather than what Skrin uses.
 */
export async function mpvGetText(name: string): Promise<string | null> {
  return ((await getProperty(name, 'string')) ?? null) as string | null;
}

/** Any mpv property set as text, unchecked: for a self-test plan's own options only. */
export async function mpvSetText(name: string, value: string | number | boolean): Promise<void> {
  await command('set', [name, asMpvText(value)]);
}

/**
 * Change a catalogued mpv property, through mpv's `set` command as text. The
 * typed route sends numbers as doubles, which `sid` and `aid` refuse in both
 * directions (GOTCHAS); text works for every property.
 */
async function setText(name: MpvSettable, value: string | number | boolean): Promise<void> {
  await command('set', [name, asMpvText(value)]);
}

/** Change a catalogued mpv property, remembered for "Copy these facts" (rawFacts.ts). */
export async function mpvSet(name: MpvSettable, value: string | number | boolean): Promise<void> {
  await setText(name, value);
  noteChosen(name, value);
}

/**
 * Read one catalogued mpv property as a flat scalar, or null when it is
 * unavailable.
 *
 * Shared by the track list, the chapter list and the stats panel, which each
 * used to carry their own copy. Scalars only, on purpose: the `node` format is
 * the one that takes the process down (docs/GOTCHAS.md).
 */
export async function readProperty<W extends MpvReadable>(name: W): Promise<ValueOf<W> | null> {
  try {
    return await mpvGet(name);
  } catch {
    return null;
  }
}

/**
 * The picture's pixel format from mpv's two answers. Under hardware decode
 * `video-params/pixelformat` is the surface type (`d3d11`) and the frame's
 * format is `hw-pixelformat`; reading only the first loses the bit depth
 * (GOTCHAS). `surface` is set only when the two differ that way.
 */
export function pixelFormatOf(
  surface: string | null,
  frame: string | null
): { format: string | null; surface: string | null } {
  return { format: frame ?? surface, surface: frame ? surface : null };
}

/**
 * A peak-brightness answer (`max-luma`, `sig-peak`), or null when there is
 * none: mpv reads 0 on SDR rather than going absent (GOTCHAS).
 */
export function peakOf(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && value > 0 ? value : null;
}

/** mpv's own event stream, unfiltered — for the self-test's timeline only. */
export const listenMpvEvents = listenEvents;

/**
 * The picture's shape as shown, width over height (the mini-player's size,
 * useMiniPlayer.ts); null when mpv cannot say yet.
 */
export async function pictureAspect(): Promise<number | null> {
  if (isMedia3()) return null;
  const aspect = (await mpvGet('video-out-params/aspect').catch(() => null)) as
    | number
    | null;
  return typeof aspect === 'number' && aspect > 0 ? aspect : null;
}
