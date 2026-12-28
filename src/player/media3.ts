/**
 * The player on Android: Media3, in Kotlin (`Media3Plugin.kt`), drawing on a
 * surface beneath this page.
 *
 * Only `engine.ts` imports this, and only for Skrin's own terms — open,
 * pause, seek, stop, volume, tracks, what is playing, and the `PlaybackEvent` stream, which
 * the plugin already sends in those terms. mpv's terms (the stats panel, the
 * output check, the track internals) have no Media3 counterpart here yet.
 */
import { addPluginListener, invoke } from '@tauri-apps/api/core';
import { askUntilAnswered, THIS_PAGE } from '../askAgain';
import type { PlaybackEvent, Track } from './engine';
import type { Film, Screen } from './displayMode';
import { givenTitle, type SubtitleFile } from './subtitlesBeside';
import type { SystemOutput } from './systemOutput';

/**
 * A refusal from the plugin, in its own words: it arrives as an object, which
 * the page would otherwise show as "[object Object]".
 */
function inWords(e: unknown): Error {
  if (e instanceof Error) return e;
  if (typeof e === 'string') return new Error(e);
  const message = (e as { message?: unknown } | null)?.message;
  return new Error(typeof message === 'string' ? message : JSON.stringify(e));
}

const call = <T = void>(command: string, args?: Record<string, unknown>) =>
  invoke<T>(`plugin:media3|${command}`, args).catch((e: unknown) => {
    throw inWords(e);
  });

/**
 * A command that may be asked twice, asked again until it is answered: an
 * answer can be lost on Android, and a film's start waits for each of these
 * (GOTCHAS, "One lost answer…").
 */
const sure = <T = void>(command: string, args?: Record<string, unknown>, firstWait?: number) =>
  askUntilAnswered(`media3: ${command}`, () => call<T>(command, args), firstWait);

/** Reading a folder on a drive that has gone to sleep takes this long by itself. */
const DRIVE_WAIT_MS = 6_000;
/** The plugin itself answers `set_mode` after six seconds at the latest. */
const MODE_WAIT_MS = 8_000;

/** The film asked for last, or none: a repeat never reaches into the next one. */
let film = 0;
/** What each of these was last set to: a repeat says that, not what it said first. */
const wishes = new Map<string, Record<string, unknown>>();

/** Something set for good or for the film that is open, sent again until it is answered. */
function set(command: string, args: Record<string, unknown>, name = command, ofFilm = false): Promise<void> {
  const mine = film;
  wishes.set(name, args);
  return askUntilAnswered(`media3: ${command}`, async () => {
    if (ofFilm && mine !== film) return;
    await call(command, wishes.get(name));
  });
}

/** Everyone listening now; the one plugin listener below hands each event to all of them. */
const handlers = new Set<(event: PlaybackEvent) => void>();
let attached: Promise<unknown> | null = null;

/**
 * The plugin listener is made once and kept for the life of the app. Tauri
 * never lets go of one: `unregister()` only tells the plugin to stop, while
 * the page's callback and the core's Channel stay registered for good, so a
 * listener per film would leave one more behind for every film played.
 *
 * Asked for again when no answer comes. If only the answer was lost, both
 * listeners are there and each hears everything, so the first one that hears
 * anything is the one listened to.
 */
function attach(): Promise<unknown> {
  let made = 0;
  let heard: number | null = null;
  attached ??= askUntilAnswered('media3: listening', () => {
    const mine = ++made;
    return addPluginListener<PlaybackEvent>('media3', 'playback', (event) => {
      heard ??= mine;
      if (heard === mine) for (const handle of [...handlers]) handle(event);
    });
  }).catch((e: unknown) => {
    attached = null; // not made; the next listen tries again
    throw e;
  });
  return attached;
}

export async function listen(handle: (event: PlaybackEvent) => void): Promise<() => void> {
  await attach();
  handlers.add(handle);
  return () => void handlers.delete(handle);
}

/**
 * A file on a network share Skrin opens itself (`smb://…`) is read through
 * the core (stream.rs), which hands back an address on this device for it.
 */
const isShare = (path: string) => /^smb:/i.test(path);
const readable = (path: string) =>
  isShare(path)
    ? askUntilAnswered('media3: stream_address', () => invoke<string>('stream_address', { path }))
    : Promise.resolve(path);

/**
 * Open a film, with the subtitle files beside it: Media3 takes them only as
 * a film opens, and does not look for them itself as mpv does. A folder that
 * cannot be read means none, never a film that will not open.
 *
 * Reading that folder on a sleeping share takes seconds. `wanted`
 * (openedFile.ts, `newWish`) turns false when the player closes or another
 * film is chosen meanwhile, and the film is then not opened: it would play
 * behind Home, or over the newer one. An `open` already sent needs no such
 * care: Tauri hands the plugin its calls one after another, so a `stop` sent
 * later closes it. One whose answer is lost is sent again only while it is
 * wanted, and the plugin knows it by `ask` if it had come through after all.
 *
 * The listener comes first: what Media3 says of a film nobody listened to
 * is not said again.
 */
export async function open(
  path: string,
  start: number | null,
  share: number | null,
  wanted: () => boolean
): Promise<void> {
  const ask = `${THIS_PAGE}-${++film}`;
  await attach().catch((e: unknown) => console.warn('media3: opened with nobody listening', e));
  if (!wanted()) return;
  const url = isShare(path) ? await readable(path) : null;
  if (!wanted()) return;
  const found = await askUntilAnswered(
    'media3: subtitle_files',
    () => invoke<SubtitleFile[]>('subtitle_files', { path }),
    DRIVE_WAIT_MS
  ).catch((e) => {
    console.warn('media3: subtitle files beside the film not looked for', e);
    return [];
  });
  if (!wanted()) return;
  const subtitles = await Promise.all(
    found.map(async (f) => ({
      uri: await readable(f.path),
      language: f.language,
      label: givenTitle(f),
      forced: f.forced,
      hearingImpaired: f.hearing_impaired,
    }))
  );
  if (!wanted()) return;
  return askUntilAnswered('media3: open', async () => {
    if (wanted()) await call('open', { path, start, startShare: share, url, subtitles, ask });
  });
}

/**
 * A subtitle file for the film that is open — the film is opened again with
 * it, at the same moment. Answers once it is chosen and showing.
 */
export const addSubtitle = (path: string, language: string, label: string) =>
  call('add_subtitle', { uri: path, language, label });
export function stop(): Promise<void> {
  film += 1;
  return set('stop', {}, 'stop', true);
}
export const setPaused = (paused: boolean) => set('set_paused', { paused });
export const seek = (seconds: number, relative: boolean, quick = false) =>
  call('seek', { seconds, relative, quick });
/** 0–100, on the same curve as mpv's; kept by the plugin across files. */
export const setVolume = (level: number) => set('set_volume', { level });
export const setMuted = (muted: boolean) => set('set_muted', { muted });

/** The open file's tracks, already in Skrin's terms (FFmpeg's format names). */
export const tracks = () => sure<{ tracks: Track[] }>('tracks').then((r) => r.tracks);
/** Answers once Media3 has made the choice, so tracks read after it say so. */
export const selectTrack = (kind: 'audio' | 'sub', id: number) =>
  set('select_track', { kind, id }, `select_track ${kind}`, true);
export const showSubtitles = (visible: boolean) => set('show_subtitles', { visible });
export const setSubtitleBox = (box: boolean) => set('set_subtitle_box', { box });
/** The subtitle layer moved up by this share of its height, 0–1 (GitHub #32). */
export const setSubtitleLift = (share: number) => set('set_subtitle_lift', { share });

export interface State {
  path: string | null;
  position: number | null;
  duration: number | null;
  /** How far Media3 has loaded (its buffered position, seconds); absent before 0.18. */
  buffered?: number | null;
  paused: boolean;
  ended: boolean;
  /** The film's picture, once Media3 has chosen its video track. */
  video: Film | null;
  /** The sound leaves untouched for the receiver, once it has opened. */
  untouched: boolean;
  /** Whether subtitles show (the chosen track stays chosen when they do not). */
  subtitlesShown: boolean;
}

export const state = () => sure<State>('state');

/** What Media3 says it is doing, for the details panel (statsMedia3.ts). */
export interface Facts {
  video?: {
    /** FFmpeg's name, as everywhere in Skrin. */
    codec: string | null;
    /** "HEVC, 3840×2160, 10-bit HDR". */
    described: string;
    /** The codec string the file gives ("hvc1.2.4.L153"). */
    codecs: string | null;
    width: number;
    height: number;
    fps: number | null;
    /**
     * The frame rate was worked out from the frames' times (FrameTiming.kt),
     * the file stating none Media3 reports — Matroska's, as a rule.
     */
    fpsMeasured?: boolean;
    bitrate: number | null;
    transfer: 'pq' | 'hlg' | 'sdr' | null;
    dolbyVision: boolean;
    /**
     * A Dolby Vision profile 7 film this device has no decoder for, played as
     * the HDR10 picture beneath it (DolbyVision.kt).
     */
    dolbyVisionBaseLayer?: boolean;
    /** The decoder Media3 opened, by its system name. */
    decoder: string | null;
    /** The device's own video hardware, rather than software. */
    hardware: boolean | null;
  };
  /** The video decoder's count of frames since the file opened. */
  frames?: { rendered: number; dropped: number; skipped: number };
  audio?: {
    /** "Dolby Digital Plus 5.1", as Media3Plugin.kt names it. */
    name: string;
    channels: number | null;
    sampleRate: number | null;
    way: 'untouched' | 'decoded';
    decoder: string | null;
  };
  bufferedSeconds?: number;
  /**
   * The picture as drawn: the film's size against the surface it is drawn
   * on and the screen-sized frame around it, the rest being bars (T30).
   */
  picture?: {
    videoWidth: number;
    videoHeight: number;
    pixelRatio: number;
    surfaceWidth: number | null;
    surfaceHeight: number | null;
    frameWidth: number | null;
    frameHeight: number | null;
  };
  /**
   * What the plugin itself holds (threads, listeners, players, memory), for
   * the self-test's leak runs; its names are the plugin's own.
   */
  perf?: Record<string, number | string | boolean | null>;
  /**
   * The screen's mode now, and the HDR kinds Android says it takes
   * ("HDR10", "HLG", "Dolby Vision", "HDR10+") — Android's word, not the TV's.
   */
  screen: {
    width: number;
    height: number;
    hz: number;
    rate: number;
    hdr?: string[];
    /** How many modes Android is given; with one, the device decides what the TV gets. */
    modes?: number;
  };
}

export const facts = () => sure<Facts>('facts');

/** The screen and the modes Android offers for it. */
export const screen = () => sure<Screen>('screen');
/** Ask Android for a mode; answers with the mode the screen is in after. */
export const setMode = (width: number, height: number, rate: number) =>
  sure<{ width: number; height: number; hz: number; rate: number }>(
    'set_mode',
    { width, height, rate },
    MODE_WAIT_MS
  );
export const restoreMode = () =>
  sure<{ restored: boolean }>('restore_mode').then((r) => r.restored);
/** What the TV and the receiver take, as Android reports it. */
export const output = () => sure<SystemOutput>('output');

/**
 * The highest bitrate Android says the device's own video decoders are made
 * for, in bits a second, per kind of video. Null for a kind with no hardware
 * decoder or no answer. Android's word, not a measure of what plays.
 */
export interface DecoderLimits {
  hevc: number | null;
  avc: number | null;
}

export const decoderLimits = () => sure<DecoderLimits>('decoder_limits');
