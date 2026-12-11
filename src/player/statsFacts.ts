/**
 * What the stats panel reads, once a second while it is open: mpv's answers,
 * what the system says about the screen and the sound, and Skrin's own state
 * (the step-down rung, why these tracks, the levelling), gathered into one
 * plain snapshot.
 *
 * stats.ts turns a snapshot into the panel's rows and reads nothing itself,
 * so a whole panel can be rebuilt from a snapshot: the tests replay ones
 * recorded from the real player (fixtures/), and any situation — an HDR film
 * on an SDR screen at 60 Hz — is a snapshot away. The snapshot is JSON as it
 * stands: plain values, no functions.
 *
 * What it leaves out on purpose: the file's path (the sub-timing state keeps
 * one; only its milliseconds and speed come here). Device and screen names
 * do come here, as the panel shows them; a snapshot that leaves the computer
 * goes through rawFacts.ts's scrubbing first.
 */
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { mpvGet, readProperty as readDirect } from './engine';
import type { MpvReadable, ValueOf } from './mpvProps';
import { statsBatch } from './propBatch';
import { capabilitiesNow } from '../capabilities';
import {
  pictureScreen,
  readSwitchPolicies,
  screenIdOf,
  switchOutcome,
  switchSettingsFor,
  type SwitchOutcome,
} from './displaySwitch';
import type { SwitchSettings } from './displayMode';
import { clocksFor, type ClockReading } from './clocks';
import { goesDirect, readAudioSettings, targetDevice } from './audioOutput';
import { soundServerOutput, type ServerOutput } from './soundServer';
import { getEquipment, type AudioDevice, type Display, type DisplayMode } from './equipment';
import { NO_CORRECTIONS, type Corrections } from './corrections';
import { enhancementLayerSupported } from './dolbyVision';
import { currentStepDown, type StepState } from './stepDown';
import { trackReasons } from './trackChoice';
import { stereoShown, type StereoShown } from './stereoView';
import { appliedLevel } from './soundLevel';
import { appliedSubDelay } from './subDelay';
import { spdifHeldForSpeed } from './speed';
import { startState, type StartState } from './startTime';
import type { VideoDetails } from '../ui/badges';
import type { PageDrawing, SystemLoad } from './stats';

/** Every mpv property the panel reads, each once a refresh (one batched trip; propBatch.ts). */
export const STATS_READS = [
  // ---- source ----
  'video-codec',
  'video-format',
  'video-params/w',
  'video-params/h',
  'video-params/pixelformat',
  'video-params/hw-pixelformat',
  'container-fps',
  'estimated-vf-fps',
  'video-bitrate',
  'video-frame-info/interlaced',
  'deinterlace-active',
  'deinterlace',
  // ---- colour ----
  'video-params/colormatrix',
  'video-params/primaries',
  'video-params/gamma',
  'video-params/colorlevels',
  'video-params/chroma-location',
  'video-params/max-luma',
  'video-params/sig-peak',
  'video-params/min-luma',
  'video-params/max-cll',
  'video-params/max-fall',
  'current-tracks/video/dolby-vision-profile',
  'video-params/max-pq-y',
  'video-params/avg-pq-y',
  'video-params/scene-max-r',
  'video-params/scene-max-g',
  'video-params/scene-max-b',
  'video-params/scene-avg',
  // What the renderer had: the merge filter's L1, or a measured peak.
  'video-out-params/max-pq-y',
  'video-out-params/avg-pq-y',
  // What mpv rendered *for* (`video-target-params`; never `target-params`).
  'video-target-params/gamma',
  'video-target-params/primaries',
  'video-target-params/max-luma',
  // ---- rendering options, read live rather than assumed ----
  'current-vo',
  'gpu-api',
  'hwdec-current',
  'scale',
  'dscale',
  'cscale',
  'scaler-resizes-only',
  'deband',
  'dither-depth',
  'tone-mapping',
  'hdr-compute-peak',
  'target-colorspace-hint',
  'target-colorspace-hint-mode',
  'video-sync',
  // ---- output ----
  'display-width',
  'display-height',
  'osd-dimensions/w',
  'osd-dimensions/h',
  'osd-dimensions/ml',
  'osd-dimensions/mr',
  'osd-dimensions/mt',
  'osd-dimensions/mb',
  // Renamed upstream: the first that answers is used.
  'display-fps',
  'estimated-display-fps',
  'display-fps-override',
  'audio-speed-correction',
  'duration',
  'time-pos',
  // ---- audio ----
  'audio-codec-name',
  'audio-bitrate',
  'audio-params/channels',
  'audio-params/channel-count',
  'audio-params/samplerate',
  'audio-params/format',
  'audio-out-params/channels',
  'audio-out-params/channel-count',
  'audio-out-params/samplerate',
  'audio-out-params/format',
  'audio-exclusive',
  'audio-device',
  'current-ao',
  'audio-delay',
  // ---- health ----
  'frame-drop-count',
  'decoder-frame-drop-count',
  'avsync',
  'demuxer-cache-duration',
  'cache-speed',
  'paused-for-cache',
  'vo-delayed-frame-count',
  'mistimed-frame-count',
  'vsync-jitter',
] as const satisfies readonly MpvReadable[];

export type StatsRead = (typeof STATS_READS)[number];

/** mpv's answers by name; absent or null: no answer. */
export type MpvAnswers = { [K in StatsRead]?: ValueOf<K> | null };

/** `screen_now`: the screen the picture is on, as the system reports it. */
export interface ScreenNow {
  gdi_name: string;
  width: number;
  height: number;
  hdr: 'unknown' | 'unsupported' | 'off' | 'on';
  link_bits: number | null;
  link_encoding: string | null;
  modes: DisplayMode[];
  /** The current mode's rate as the exact fraction the system reports (24000/1001 → 23.976024). */
  exact_rate?: number;
  /** The signal on the cable — width, height, rate — where the system says (Windows). */
  signal?: [number, number, number] | null;
}

/** What the webview says of the screen it is drawn on: its scale, its size in its own pixels, HDR. */
export interface WebviewScreen {
  dpr: number;
  width: number;
  height: number;
  /**
   * Whether the *browser* believes the display can show high dynamic range.
   * The only HDR signal on this side, and it describes the panel rather than
   * what mpv chose to send it.
   */
  hdr: boolean;
}

export function webviewScreen(): WebviewScreen {
  return {
    dpr: window.devicePixelRatio,
    width: window.screen.width,
    height: window.screen.height,
    hdr: window.matchMedia?.('(dynamic-range: high)').matches ?? false,
  };
}

export interface StatsFacts {
  mpv: MpvAnswers;
  /** `vo-passes`, read whole as mpv's JSON text, and why it did not answer. */
  passes: { value: string | null; error: string | null };
  /** The screen's and the sound card's clocks, measured (clocks.ts). */
  clock: ClockReading | null;
  drawing: PageDrawing | null;
  load: SystemLoad | null;
  screen: ScreenNow | null;
  /** What the equipment detection says of that screen. */
  display: Display | null;
  /** The display-switch settings as they apply to that screen. */
  switches: SwitchSettings;
  switched: SwitchOutcome | null;
  fullscreen: boolean;
  /** The sound device the sound goes to, and whether it goes straight to it. */
  device: AudioDevice | null;
  direct: boolean;
  corrections: Corrections;
  /** Linux's sound server and what it plays to; absent where there is none or it was not asked. */
  server?: ServerOutput | null;
  /** The passthrough list set aside while the film plays at another speed (speed.ts). */
  spdifHeld: string | null;
  stepDown: StepState;
  elSupported: boolean | null;
  stereo: StereoShown | null;
  tracks: ReturnType<typeof trackReasons>;
  level: ReturnType<typeof appliedLevel>;
  subDelay: { ms: number; speed: number };
  start: StartState;
  system: string | null;
  /** What the file's probe found (badges.ts), where it has been probed. */
  file: VideoDetails | null;
  webview: WebviewScreen;
}

/** The panel's reads, answered from one batched call where they can be (propBatch.ts). */
const batched = <W extends MpvReadable>(name: W): Promise<ValueOf<W> | null> =>
  statsBatch.read(name);

/**
 * Like a plain read, but keeps the failure: where an absent value is itself
 * the finding — a property that never answers should say why.
 */
async function probe<W extends MpvReadable>(
  name: W
): Promise<{ value: ValueOf<W> | null; error: string | null }> {
  try {
    const value = await mpvGet(name);
    return { value: value ?? null, error: null };
  } catch (e) {
    return { value: null, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * One sample of the two clocks. The screen's waits for a refresh (up to one
 * frame), so it runs while the rest is read. The film's path picks the
 * film's clocks and goes no further.
 */
async function sampleClocks(): Promise<ClockReading | null> {
  const path = await batched('path');
  if (!path) return null;
  const clocks = clocksFor(path);
  const screen = await pictureScreen().catch(() => null);
  const vblank = invoke<{ t: number; count: number | null }>('vblank_sample', { screen }).catch(() => null);
  const before = performance.now();
  const pts = await readDirect('audio-pts');
  const after = performance.now();
  const idle = await batched('core-idle');
  const seeking = await batched('seeking');
  const speed = await batched('speed');
  const hz = await batched('display-fps');
  clocks.addSound((before + after) / 2000, pts, idle === false && seeking !== true && speed === 1);
  const v = await vblank;
  if (v) clocks.addScreen(v.t, v.count, hz);
  return clocks.reading();
}

/** Where mpv has a window of its own it is started full screen (engine.ts); Skrin's is not the one on show. */
function fullscreenNow(): Promise<boolean> {
  return capabilitiesNow()?.mpv_video.own_window
    ? Promise.resolve(true)
    : getCurrentWindow()
        .isFullscreen()
        .catch(() => false);
}

/** Read everything the panel shows. Call between `statsBatch.begin()` and `end()`. */
export async function readStatsFacts(file: VideoDetails | null | undefined): Promise<StatsFacts> {
  const clockRead = sampleClocks();
  const mpv: Record<string, unknown> = {};
  for (const name of STATS_READS) mpv[name] = await batched(name);
  const answers = mpv as MpvAnswers;
  const passes = await probe('vo-passes');
  const [drawing, load, screen, policies, audioSettings, equipment, fullscreen] = await Promise.all([
    invoke<PageDrawing>('webkit_drawing').catch(() => null),
    invoke<SystemLoad>('system_load').catch(() => null),
    invoke<ScreenNow>('screen_now').catch(() => null),
    readSwitchPolicies(),
    readAudioSettings(),
    getEquipment().catch(() => null),
    fullscreenNow(),
  ]);
  const device = targetDevice(equipment, audioSettings.deviceId);
  const direct = goesDirect(audioSettings, device);
  // Asked where either the panel's sound rows or the output check need it:
  // the sound is neither sent straight nor passed through.
  const passthrough = answers['audio-out-params/format']?.startsWith('spdif-') ?? false;
  const server =
    passthrough || (answers['audio-exclusive'] && direct) ? undefined : await soundServerOutput();
  const { ms, speed } = appliedSubDelay();
  return {
    mpv: answers,
    passes,
    clock: await clockRead,
    drawing,
    load,
    screen,
    display:
      (screen &&
        equipment?.displays.find((d) => d.connected && d.gdi_name === screen.gdi_name)) ||
      null,
    switches: switchSettingsFor(policies, screen && screenIdOf(equipment, screen.gdi_name)),
    switched: switchOutcome(),
    fullscreen,
    device,
    direct,
    corrections: audioSettings.corrections ?? NO_CORRECTIONS,
    ...(server === undefined ? {} : { server }),
    spdifHeld: spdifHeldForSpeed(),
    stepDown: currentStepDown(),
    elSupported: enhancementLayerSupported(),
    stereo: stereoShown(),
    tracks: trackReasons(),
    level: appliedLevel(),
    subDelay: { ms, speed },
    start: startState(),
    system: capabilitiesNow()?.system ?? null,
    file: file ?? null,
    webview: webviewScreen(),
  };
}

/**
 * A snapshot fit to leave the computer (a test fixture, a pasted report):
 * the screen's and the sound device's names and ids, the sound server's
 * output name and mpv's device id are replaced, and the file's path never
 * came in. What is left is what the panel shows a person anyway, less the
 * names. The render passes lose mpv's 256 timing samples each, which the
 * panel does not use, so a pasted snapshot stays short.
 */
export function shareableFacts(f: StatsFacts): StatsFacts {
  const device = f.mpv['audio-device'];
  return {
    ...f,
    passes: { ...f.passes, value: withoutSamples(f.passes.value) },
    mpv: {
      ...f.mpv,
      // `wasapi/{guid}`, `alsa/hdmi:CARD=…`: the output's kind, not the device.
      ...(device ? { 'audio-device': `${device.split('/')[0]}/<device>` } : {}),
    },
    display: f.display && { ...f.display, name: '<screen>', id: '<screen>' },
    device: f.device && { ...f.device, name: '<device>', id: '<device>' },
    ...(f.server ? { server: { ...f.server, name: '<device>' } } : {}),
  };
}

/** `vo-passes` without each pass's `samples`; as it was where it does not parse. */
function withoutSamples(json: string | null): string | null {
  if (!json) return json;
  try {
    const passes = JSON.parse(json) as Record<string, { samples?: unknown }[] | undefined>;
    for (const list of Object.values(passes)) for (const pass of list ?? []) delete pass.samples;
    return JSON.stringify(passes);
  } catch {
    return json;
  }
}
