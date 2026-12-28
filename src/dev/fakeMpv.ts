/**
 * A stand-in for mpv, for running the UI without the native player.
 *
 * **Development only.** Loaded by `mockBackend.ts`, which is itself only
 * imported when `VITE_KINEMA_MOCK=1` in a dev server — a production build
 * contains none of this.
 *
 * It answers the same plugin commands the real one does (`init`, `command`,
 * `get_property`, `set_property`) and sends the same events on the same
 * channel (`mpv-event-main`): `file-loaded`, `playback-restart`,
 * `property-change` for the observed properties, and `end-file`. What it does
 * not do is decode anything — there is no picture, only a clock.
 *
 * The clock is the point. `window.__fakeMpv.speed = 20` plays an episode in a
 * minute and a half, which makes the timing paths in the player — Skip intro,
 * the credits offer, the end-of-file countdown — testable by driving the UI
 * rather than by watching television.
 */
import { emit } from '@tauri-apps/api/event';
import { typedAddress } from '../library/folders';
import { KEY_PROPERTY, MPV_KEYS } from '../player/mpvKeys';
import { PAD_PROPERTY } from '../player/mpvPad';
import { isCatalogued, MPV_PROPERTIES, topLevel } from '../player/mpvProps';

const CHANNEL = 'mpv-event-main';
const TICK_MS = 100;

export interface FakeMpvState {
  initialised: boolean;
  /** How many times mpv has been ended (engine.ts, `giveBackEngineSoon`). */
  destroyed: number;
  /** The open file, as it was asked for; the `path` property is `tidied`. */
  path: string | null;
  duration: number | null;
  position: number;
  paused: boolean;
  eof: boolean;
  /**
   * Where a half-copied file stops, though it says it is longer: playing on or
   * a jump beyond it ends here, and one opened beyond it stands at its whole
   * length with nothing played, as an MP4 does (docs/GOTCHAS.md).
   */
  cutAt: number | null;
  /** A keyframe every so many seconds, as x264 leaves by itself; null: everywhere. */
  keyframeEvery: number | null;
  /** Seconds of playback per real second: the tests' fast clock. */
  speed: number;
  /** mpv's own `speed` property (the player's playback speed), on top of `speed`. */
  playSpeed: number;
  /** A bitstream format set aside while `audio-spdif` is empty, put back when it is not. */
  spdifAside: string | null;
  /** Delay before `file-loaded`, in ms — a NAS is not instant. */
  loadDelayMs: number;
  /**
   * Set to a percentage to stand in for a share that ran dry: playback is
   * held for data (`paused-for-cache`) and refilling, until set back to null
   * through `__fakeMpvWait`.
   */
  cacheBuffering: number | null;
  /**
   * Seconds loaded ahead of the play head (`demuxer-cache-duration`), for the
   * seek bar's loaded band; null answers as a player that says nothing.
   */
  cacheAhead: number | null;
  /** How long a back step takes to land: mpv decodes forward from a keyframe. */
  frameBackMs: number;
  /** Every command received, newest last, for assertions. */
  commands: Array<{ name: string; args: unknown[] }>;
  volume: number;
  /**
   * The volume's boost on the filter chain, in dB (`af` with
   * `volume@boost`, changed in place by `af-command`); null without one.
   */
  boostDb: number | null;
  /** mpv's `af` as last set. */
  af: string;
  mute: boolean;
  subVisible: boolean;
  /** mpv's `sub-pos`: 100 is its own place, lower is higher on the screen. */
  subPos: number;
  /** Set to e.g. 'spdif-truehd' to stand in for sound going to a receiver. */
  audioOutFormat: string | null;
  /**
   * Set to mpv's words for a failure (e.g. 'no such file or directory') and
   * the next `loadfile` fails with them, as a file on a share that went away
   * does. Cleared once used.
   */
  failNextLoad: string | null;
  /**
   * Answer `loadfile` as mpv before 0.38 does: `<url> <flags> <options>`,
   * no playlist index. Each form is refused by the other's mpv.
   */
  oldLoadfile: boolean;
  /**
   * What `current-ao` answers while a file is open. Null stands in for a
   * sound output that would not open — mpv then plays the film mute — so the
   * player's fallbacks and their notices can be driven.
   */
  currentAo: string | null;
  /**
   * mpv's `audio-device-list`: the mock equipment's two devices, as mpv
   * names them on Windows and on Linux (each system's player matches only
   * its own), after mpv's `auto`. Answered with or without a file open.
   */
  audioDevices: { name: string; description: string }[];
  /** mpv's `audio-device`, as last set. */
  audioDevice: string;
  /**
   * mpv's own window is full screen (Linux, `own_window`: it starts so,
   * `fs=yes`). Unused where the page sits over the video.
   */
  fullscreen: boolean;
  /**
   * More answers by property name, for a check that needs mpv to describe
   * a picture — e.g. an HDR film tone mapped to SDR for the stats panel:
   * `{ 'video-params/gamma': 'pq', 'video-target-params/gamma': 'gamma2.2' }`.
   * Answered only while a file is open, as mpv does.
   */
  extra: Record<string, unknown>;
  /** `audio-delay`, in seconds, as set. */
  audioDelay: number;
  /**
   * The chapters every file opened from now on has (none by default, so the
   * player's ordinary screens stay as they are): set before Play.
   */
  chapters: { time: number; title: string | null }[];
  /** How often each property was asked for, for checks that something stops asking. */
  reads: Record<string, number>;
  /**
   * Names read or set that are not in mpvProps.ts. The real mpv answers a
   * name it lacks with nothing, so the app cannot see the mistake; the flows
   * read this instead (e2e/mpv-names.e2e.ts).
   */
  uncatalogued: string[];
}

/** How long each fixture file runs. Unknown paths get a TV-episode length. */
export type DurationLookup = (path: string) => number;

let lookupDuration: DurationLookup = () => 1500;

const state: FakeMpvState = {
  initialised: false,
  destroyed: 0,
  path: null,
  duration: null,
  position: 0,
  paused: false,
  eof: false,
  cutAt: null,
  keyframeEvery: null,
  cacheBuffering: null,
  cacheAhead: 60,
  speed: 1,
  playSpeed: 1,
  spdifAside: null,
  loadDelayMs: 300,
  frameBackMs: 250,
  commands: [],
  volume: 100,
  mute: false,
  subVisible: true,
  subPos: 100,
  audioOutFormat: 'float',
  failNextLoad: null,
  oldLoadfile: false,
  currentAo: 'wasapi',
  audioDevices: [
    { name: 'auto', description: 'Autoselect device' },
    { name: 'wasapi/mock-avr', description: 'Mock AV receiver (HDMI)' },
    { name: 'wasapi/mock-onboard', description: 'Mock onboard speakers' },
    { name: 'alsa/hdmi:CARD=Mock,DEV=0', description: 'Mock, HDMI 0' },
    { name: 'alsa/hdmi:CARD=Mock,DEV=1', description: 'Mock, HDMI 1' },
  ],
  audioDevice: 'auto',
  fullscreen: true,
  extra: {},
  boostDb: null,
  af: '',
  audioDelay: 0,
  chapters: [],
  reads: {},
  uncatalogued: [],
};

/** Refuse a name the catalogue does not have, and keep it for the flows. */
function catalogued(name: string): void {
  if (isCatalogued(name)) return;
  if (!state.uncatalogued.includes(name)) state.uncatalogued.push(name);
  throw new Error(`fake mpv: ${name} is not in mpvProps.ts`);
}

let ticker: number | undefined;

function send(payload: Record<string, unknown>): void {
  void emit(CHANNEL, payload);
}

function change(name: string, data: unknown): void {
  send({ event: 'property-change', name, data });
}

function startTicking(): void {
  window.clearInterval(ticker);
  ticker = window.setInterval(() => {
    if (state.paused || state.eof || state.path === null || state.duration === null) return;
    if (state.cacheBuffering !== null) return;
    const end = state.cutAt ?? state.duration;
    state.position = Math.min(end, state.position + (TICK_MS / 1000) * state.speed * state.playSpeed);
    change('time-pos', state.position);
    if (state.position >= end) reachEnd();
  }, TICK_MS);
}

/** keep-open=yes: no end-file at the natural end, only eof-reached. */
function reachEnd(): void {
  state.eof = true;
  change('eof-reached', true);
  // And pauses, as keep-open does — heard a moment after the end, as the
  // real player's was (round 12b: it held every Up next count).
  window.setTimeout(() => {
    if (!state.eof || state.paused) return;
    state.paused = true;
    eofPaused = true;
    change('pause', true);
  }, 400);
}

/** Paused by the end of the file itself, which a new file undoes (as the real one did). */
let eofPaused = false;

function seek(target: number): void {
  if (state.duration === null) throw new Error('seek: nothing loaded');
  const end = state.cutAt ?? state.duration;
  // The place asked for is reported first, whatever the file has there.
  if (target > end) change('time-pos', Math.min(state.duration, target));
  state.position = Math.max(0, Math.min(end, target));
  const wasEof = state.eof;
  state.eof = state.position >= end;
  change('time-pos', state.position);
  if (wasEof && !state.eof) change('eof-reached', false);
  if (!wasEof && state.eof) reachEnd();
  send({ event: 'playback-restart' });
}

/** A fixture film's frame: 23.976 frames a second. */
const FRAME_SECS = 1001 / 24000;

/**
 * mpv's `frame-step` and `frame-back-step`. Forward plays one frame and
 * pauses, so `pause` passes through false for a moment, as mpv's default
 * (`play`) step does. Back seeks to a keyframe and decodes forward, so it
 * lands late (`frameBackMs`). Nothing to step to — the first frame, or the
 * end — leaves the clock where it is.
 */
function frameStep(dir: 1 | -1): void {
  if (state.path === null || state.duration === null) throw new Error('frame-step: nothing loaded');
  const duration = state.duration;
  const land = () => {
    const to = Math.max(0, Math.min(duration, state.position + dir * FRAME_SECS));
    state.paused = true;
    change('pause', true);
    if (Math.abs(to - state.position) < 1e-9 || (dir > 0 && state.eof)) return;
    state.position = to;
    change('time-pos', state.position);
  };
  if (dir > 0) {
    if (state.paused) change('pause', false);
    window.setTimeout(land, 30);
  } else {
    window.setTimeout(land, state.frameBackMs);
  }
}

/**
 * Per-file options from `loadfile <path> <flags> <index> <options>` (mpv 0.38
 * on) or `loadfile <path> <flags> <options>` (before); the other form is
 * refused, as the real one refuses it.
 */
function startOption(args: unknown[]): number | null {
  if (args.length > 2) {
    const index = args[2];
    const isIndex = typeof index === 'string' && /^-?\d+$/.test(index);
    if (state.oldLoadfile ? args.length > 3 || isIndex : !isIndex) {
      throw new Error("Failed to execute command 'loadfile': invalid parameter");
    }
  }
  const options = String((state.oldLoadfile ? args[2] : args[3]) ?? '');
  const match = /(?:^|,)start=([\d.]+)/.exec(options);
  return match ? Number(match[1]) : null;
}

/** The load accepted last, and the one that plays: `playlist-playing-pos`. */
let lastLoad = 0;
let playingLoad = 0;

/**
 * A path as mpv gives it back (`path`), which is not always as it was given:
 * on Windows it is tidied, and one of 260 characters or more gets `\\?\` in
 * front inside Skrin's process (GitHub #85, #88).
 */
export function tidied(path: string): string {
  if (!/^(?:[a-z]:|\\\\)/i.test(path)) return path;
  const plain = typedAddress(path);
  if (plain.length < 260) return plain;
  return plain.startsWith('\\\\') ? `\\\\?\\UNC${plain.slice(1)}` : `\\\\?\\${plain}`;
}

function loadfile(args: unknown[]): void {
  const start = startOption(args);
  const path = String(args[0]);
  // The playlist is the new file alone from now on; the outgoing one plays
  // on, in no playlist.
  const load = ++lastLoad;

  // The outgoing file keeps reporting until the new one is open — the
  // behaviour that GOTCHAS "Clearing an observed property" is about.
  window.setTimeout(() => {
    if (state.failNextLoad !== null) {
      // mpv accepted the command; the failure only arrives as the file closes.
      send({ event: 'start-file', playlist_entry_id: 1 });
      send({ event: 'end-file', reason: 'error', error: -13, file_error: state.failNextLoad });
      state.failNextLoad = null;
      return;
    }
    playingLoad = load;
    state.path = path;
    state.duration = lookupDuration(path);
    state.position = start ?? 0;
    state.eof = false;
    if (eofPaused) {
      eofPaused = false;
      state.paused = false;
      change('pause', false);
    }
    send({ event: 'start-file', playlist_entry_id: 1 });
    send({ event: 'file-loaded' });
    change('duration', state.duration);
    change('time-pos', state.position);
    change('eof-reached', false);
    send({ event: 'playback-restart' });
    if (state.cutAt !== null && state.position > state.cutAt) {
      // It says so once the film is open, and the end itself later still: up to
      // half a second, in the real one.
      window.clearInterval(ticker);
      const later = (ms: number, then: () => void) =>
        window.setTimeout(() => playingLoad === load && then(), ms);
      later(50, () => {
        state.position = state.duration ?? state.position;
        change('time-pos', state.position);
      });
      later(450, () => {
        reachEnd();
        startTicking();
      });
      return;
    }
    startTicking();
  }, state.loadDelayMs);
}

/** `plugin:libmpv|command`. */
export function command(name: string, args: unknown[]): null {
  state.commands.push({ name, args });
  switch (name) {
    case 'loadfile':
      added.length = 0;
      loadfile(args);
      break;
    case 'seek': {
      const [amount, mode] = args as [number, string];
      const target = mode.startsWith('relative') ? state.position + Number(amount) : Number(amount);
      // The keyframe before for `absolute`, the one after for a step forward: as mpv does.
      const gap = mode.endsWith('+keyframes') ? state.keyframeEvery : null;
      const nearby = (x: number) => (mode.startsWith('relative') && Number(amount) > 0 ? Math.ceil(x) : Math.floor(x));
      seek(gap === null ? target : nearby(target / gap) * gap);
      break;
    }
    case 'set': {
      const [property, value] = args as [string, unknown];
      catalogued(property);
      if (property === 'af') {
        state.af = String(value);
        const db = /volume@boost=volume=(-?[\d.]+)dB/.exec(state.af);
        state.boostDb = db ? Number(db[1]) : null;
        break;
      }
      setProperty(property, value);
      break;
    }
    case 'af-command': {
      const [label, cmd, value, target] = args as string[];
      if (label !== 'skrinboost' || cmd !== 'volume' || target !== 'volume@boost' || state.boostDb === null) {
        throw new Error('af-command: error running command');
      }
      state.boostDb = Number.parseFloat(value);
      state.af = state.af.replace(/volume@boost=volume=-?[\d.]+dB/, `volume@boost=volume=${value}`);
      break;
    }
    case 'sub-add': {
      // A subtitle file loaded from outside the video, as OpenSubtitles'
      // are: a new track, selected when asked to be.
      const [path, flags, title, lang] = args as [string, string?, string?, string?];
      // Words that are no subtitles: mpv refuses the command.
      if (/broken/.test(path)) throw new Error('mpv error: Command failed');
      const id = Math.max(0, ...tracks().filter((t) => t.type === 'sub').map((t) => t.id)) + 1;
      added.push({ type: 'sub', id, lang: lang ?? null, codec: 'subrip', title: title ?? null, external: true, 'external-filename': path });
      if (flags === 'select') selectedTrack.sid = id;
      break;
    }
    case 'frame-step':
    case 'frame-back-step':
      frameStep(name === 'frame-step' ? 1 : -1);
      break;
    case 'stop':
      window.clearInterval(ticker);
      if (state.path !== null) send({ event: 'end-file', reason: 'stop', error: 0 });
      lastLoad += 1;
      state.path = null;
      state.duration = null;
      state.position = 0;
      send({ event: 'idle' });
      break;
  }
  return null;
}

/**
 * The tracks every fixture file has: what an English film with Norwegian
 * subtitles typically carries, so the track panel and the language defaults
 * can be driven. `selected` follows `aid` / `sid` as they are set.
 */
const TRACKS = [
  { type: 'video', id: 1, codec: 'hevc' },
  { type: 'audio', id: 1, lang: 'eng', codec: 'truehd', channels: 8, 'demux-channels': '7.1', profile: 'Dolby TrueHD + Dolby Atmos' },
  { type: 'audio', id: 2, lang: 'eng', codec: 'ac3', channels: 2, title: 'Commentary with the director' },
  // Audio description, marked by the file (round 6): left out unless asked for.
  { type: 'audio', id: 3, lang: 'eng', codec: 'eac3', channels: 6, 'demux-channels': '5.1(side)', title: 'English', 'visual-impaired': true },
  { type: 'sub', id: 1, lang: 'eng', codec: 'hdmv_pgs_subtitle', title: 'English SDH' },
  { type: 'sub', id: 2, lang: 'nor', codec: 'subrip' },
  { type: 'sub', id: 3, lang: 'nor', codec: 'subrip', forced: true },
  // A file beside the film that mpv found itself, named with a language it
  // does not read: no `lang`, its name as the title (round 5, T29).
  {
    type: 'sub',
    id: 4,
    codec: 'subrip',
    external: true,
    title: 'Example.Film.Danish.srt',
    'external-filename': 'C:/fixture/Example.Film.Danish.srt',
  },
] as const;

const selectedTrack = { aid: 1, sid: 1 };

/** Subtitles added with `sub-add` while a file is open; gone with the file. */
const added: Record<string, unknown>[] = [];

function tracks(): { type: string; id: number }[] {
  return [...TRACKS, ...added] as { type: string; id: number }[];
}

function trackField(name: string): unknown {
  const match = /^track-list\/(\d+)\/(.+)$/.exec(name);
  if (!match) return undefined;
  const track = tracks()[Number(match[1])] as Record<string, unknown> | undefined;
  if (!track) throw new Error(`property unavailable: ${name}`);
  switch (match[2]) {
    case 'selected':
      return (
        (track.type === 'audio' && track.id === selectedTrack.aid) ||
        (track.type === 'sub' && track.id === selectedTrack.sid) ||
        track.type === 'video'
      );
    case 'demux-channel-count':
      return track.channels ?? null;
    case 'codec-profile':
      return track.profile ?? null;
    case 'forced':
    case 'external':
    case 'default':
    case 'hearing-impaired':
    case 'visual-impaired':
      return Boolean(track[match[2]]);
    default:
      return track[match[2]] ?? null;
  }
}

/** `plugin:libmpv|set_property`, and `set` through `command`. */
export function setProperty(name: string, value: unknown): null {
  catalogued(name);
  if (name === 'pause') {
    // At the end of a file keep-open stays paused, whatever it is told (seen
    // on the real player, round 12b).
    const held = value === true || value === 'yes';
    state.paused = held || state.eof;
    // That pause is the end's own too, however soon it was told to play.
    if (state.eof) eofPaused = !held;
    change('pause', state.paused);
  }
  if (name === 'volume') state.volume = Number(value);
  if (name === 'speed') state.playSpeed = Number(value);
  // Passthrough off decodes the sound; on again, the bitstream returns (as a
  // real mpv reopens the sound when `audio-spdif` changes mid-file).
  // A test stands for a receiver with `audioOutFormat` and
  // `extra['audio-spdif']`; the mock's own sound plan passes nothing, so only
  // a change away from a bitstream that is playing counts.
  if (name === 'audio-spdif') {
    if (value === '' && state.audioOutFormat?.startsWith('spdif-')) {
      state.spdifAside = state.audioOutFormat;
      state.audioOutFormat = 'float';
      state.extra['audio-spdif'] = '';
    } else if (value !== '' && state.spdifAside) {
      state.audioOutFormat = state.spdifAside;
      state.spdifAside = null;
      state.extra['audio-spdif'] = String(value);
    }
  }
  if (name === 'audio-delay') state.audioDelay = Number(value);
  if (name === 'audio-device') state.audioDevice = String(value);
  if (name === 'chapter') {
    const chapter = state.chapters[Number(value)];
    if (chapter) seek(chapter.time);
  }
  if (name === 'aid' || name === 'sid') selectedTrack[name] = Number(value);
  if (name === 'sub-visibility') state.subVisible = value === true || value === 'yes';
  if (name === 'sub-pos') state.subPos = Number(value);
  if (name === 'mute') state.mute = value === true || value === 'yes';
  if (name === 'fullscreen') state.fullscreen = value === true || value === 'yes';
  return null;
}

/**
 * `plugin:libmpv|get_property`. Unknown properties throw, as the real one
 * does for a property that does not exist — callers are written to expect it.
 */
export function getProperty(name: string): unknown {
  catalogued(name);
  state.reads[name] = (state.reads[name] ?? 0) + 1;
  switch (name) {
    case 'property-list':
      // Every catalogued name: the fake has all that the real one is asked for.
      return [...new Set(Object.keys(MPV_PROPERTIES).map(topLevel))].join(',');
    case 'path':
      return state.path === null ? null : tidied(state.path);
    case 'playlist-playing-pos':
      return state.path !== null && playingLoad === lastLoad ? 0 : -1;
    case 'time-pos':
      return state.path === null ? null : state.position;
    case 'duration':
      return state.duration;
    case 'pause':
      return state.paused;
    case 'fullscreen':
      return state.fullscreen;
    case 'eof-reached':
      return state.eof;
    case 'speed':
      return state.playSpeed;
    case 'paused-for-cache':
      return state.cacheBuffering !== null;
    case 'cache-buffering-state':
      return state.cacheBuffering ?? 100;
    case 'demuxer-cache-duration':
      if (state.path === null || state.cacheAhead === null) throw new Error('property unavailable');
      return state.cacheAhead;
    case 'sub-visibility':
      return state.subVisible;
    case 'sub-pos':
      return state.subPos;
    case 'volume':
      return state.volume;
    case 'mute':
      return state.mute;
    // As a real mpv: no sound output, so no format, until a file is open.
    case 'audio-out-params/format':
      return state.path === null ? null : state.audioOutFormat;
    // Answered, or the player's never-silent check reads a playing file as mute.
    case 'current-ao':
      return state.path === null ? null : state.currentAo;
    case 'track-list/count':
      return state.path === null ? 0 : tracks().length;
    // The playing sound track's place among all tracks, and its codec (the
    // stats panel's Sound objects tab).
    // A disc (`bd://`) has no ff-index, as the real one: its tracks are
    // known by their PID (`src-id`), 0x1100 on for sound.
    case 'current-tracks/audio/src-id':
    case 'current-tracks/audio/ff-index':
    case 'audio-codec-name': {
      // A test's own codec first, as for any name with no case here.
      if (name === 'audio-codec-name' && state.path !== null && name in state.extra) return state.extra[name];
      const at = tracks().findIndex((t) => t.type === 'audio' && t.id === selectedTrack.aid);
      if (state.path === null || at < 0) throw new Error(`property unavailable: ${name}`);
      const disc = state.path.startsWith('bd://');
      if (name === 'current-tracks/audio/ff-index' && disc) throw new Error(`property unavailable: ${name}`);
      if (name === 'current-tracks/audio/src-id') return disc ? 0x1100 + at : at + 1;
      return name === 'audio-codec-name' ? (tracks()[at] as { codec?: string }).codec : at;
    }
    case 'audio-delay':
      return state.audioDelay;
    case 'audio-device':
      return state.audioDevice;
    case 'audio-device-list/count':
      return state.audioDevices.length;
    case 'idle-active':
      return state.path === null;
    case 'chapters':
      return state.path === null ? 0 : state.chapters.length;
    case 'chapter': {
      if (state.path === null || state.chapters.length === 0) return null;
      const before = state.chapters.filter((c) => c.time <= state.position).length;
      return before - 1;
    }
    default: {
      if (state.path !== null && name in state.extra) return state.extra[name];
      const chapter = /^chapter-list\/(\d+)\/(time|title)$/.exec(name);
      if (chapter && state.path !== null) {
        const c = state.chapters[Number(chapter[1])];
        // A chapter with no title answers as real mpv's does: "(unnamed)",
        // not nothing (docs/GOTCHAS.md).
        if (c) return chapter[2] === 'time' ? c.time : (c.title ?? '(unnamed)');
      }
      const device = /^audio-device-list\/(\d+)\/(name|description)$/.exec(name);
      if (device) {
        const d = state.audioDevices[Number(device[1])];
        if (d) return device[2] === 'name' ? d.name : d.description;
      }
      const field = trackField(name);
      if (field !== undefined) return field;
      throw new Error(`property unavailable: ${name}`);
    }
  }
}

/** `plugin:libmpv|init`. */
export function init(durations: DurationLookup): string {
  lookupDuration = durations;
  state.initialised = true;
  send({ event: 'idle' });
  return 'main';
}

/** `plugin:libmpv|destroy`. */
export function destroy(): void {
  state.initialised = false;
  state.destroyed += 1;
}

/** Handle on the fake, for driving it from DevTools or the browser pane. */
export function exposeFakeMpv(): FakeMpvState {
  (window as unknown as { __fakeMpv: FakeMpvState }).__fakeMpv = state;
  // Held for data at `percent`, or going again with null (the property push).
  (window as unknown as { __fakeMpvWait: (percent: number | null) => void }).__fakeMpvWait = (
    percent
  ) => {
    state.cacheBuffering = percent;
    change('paused-for-cache', percent !== null);
  };
  // A subtitle line on screen (`sub-text`), as mpv reports it whether or not
  // it draws it (the page draws it in a 3D output, StereoSubtitles.tsx).
  (window as unknown as { __fakeMpvSubText: (text: string) => void }).__fakeMpvSubText = (text) =>
    change('sub-text', text);
  // A key pressed on mpv's own window (Linux), as its bindings write it
  // (mpvKeys.ts): each press a change, the same key twice included.
  let side = 'b';
  (window as unknown as { __fakeMpvKey: (dom: string) => void }).__fakeMpvKey = (dom) => {
    side = side === 'a' ? 'b' : 'a';
    change(KEY_PROPERTY, `${MPV_KEYS.findIndex(([, key]) => key === dom)}${side}`);
  };
  // A controller mpv reads while its own window is in front (Linux), as
  // Skrin's script there writes it (mpvPad.ts).
  let padSeq = 0;
  const padLines: string[] = [];
  (window as unknown as { __fakeMpvPad: (control: string, state: 'down' | 'up') => void }).__fakeMpvPad = (
    control,
    padState
  ) => {
    padLines.push(`${++padSeq} ${control} ${padState}`);
    change(PAD_PROPERTY, JSON.stringify(padLines.slice(-16).join(';')));
  };
  return state;
}
