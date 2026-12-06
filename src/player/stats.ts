/**
 * "Stats for nerds" — a read-only snapshot of what the playback pipeline is
 * actually doing.
 *
 * The point is confirmation, not configuration. This project decides the
 * rendering settings itself and offers no quality selector, which makes the
 * question "is it doing what it claims?" the only one left worth asking — and
 * the one thing there was previously no way to answer without reading
 * `mpv.log` line by line.
 *
 * Modelled on madVR's OSD, which gets two things right that a plain property
 * dump does not:
 *
 *  - **It reports the cadence, not just the two frame rates.** 23.976p on a
 *    60Hz panel is the largest visible departure from creator's intent in a
 *    typical setup, it is invisible in any scaler discussion, and it cannot be
 *    inferred at a glance from "23.976" and "59.97" sitting in separate rows.
 *  - **It lists the render passes that actually ran**, rather than the settings
 *    that were requested. Those are different claims, and only the first one
 *    answers "is anything touching my image?".
 *
 * Two rules, both learned the hard way:
 *
 *  - **Scalars only.** Never `mpvGet(x, 'node')`. The node format
 *    deserialises nested maps across the FFI boundary and takes the whole
 *    process down with STATUS_ACCESS_VIOLATION, silently, from JS. Every value
 *    here is a flat scalar or an indexed sub-key, exactly as `tracks.ts` reads
 *    the track list — except `vo-passes`, which has no sub-keys and is read
 *    as a string, mpv's JSON of the node.
 *  - **Every read may fail.** Property names move between mpv and libplacebo
 *    versions, and reading one in a format its handler does not implement
 *    throws rather than returning null (the `sid`/`aid` lesson). `safeGet`
 *    swallows both, so an unavailable field shows as `—` instead of emptying
 *    the panel.
 *
 * The display half comes from the webview rather than from mpv: the panel can
 * measure the actual screen, which mpv only knows about indirectly.
 */
import { pqNits, type GraphSample, type ScreenPeak } from './statsGraph';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { readProperty as readDirect, type ScalarFormat, mpvGet } from './engine';
import { statsBatch } from './propBatch';

/** The panel's reads, answered from one batched call where they can be (propBatch.ts). */
const readProperty = <T>(name: string, format: ScalarFormat): Promise<T | null> =>
  statsBatch.read<T>(name, format);
import { outputCheck, type OutputFacts } from './outputCheck';
import {
  pictureScreen,
  readSwitchPolicies,
  screenIdOf,
  switchOutcome,
  switchSettingsFor,
} from './displaySwitch';
import { clocksFor, measuredDrift, type ClockReading } from './clocks';
import { describeDelay } from './audioDelay';
import { appliedSubDelay, describeSubDelay } from './subDelay';
import { appliedLevel, describeLevel, passesThrough } from './soundLevel';
import { spdifHeldForSpeed } from './speed';
import { startRow } from './startTime';
import { goesDirect, readAudioSettings, targetDevice } from './audioOutput';
import { soundServerOutput, type ServerOutput } from './soundServer';
import { getEquipment, type DisplayMode } from './equipment';
import { capabilitiesNow, screenOwner } from '../capabilities';
import {
  describeDolbyVision,
  dolbyVisionProfile,
  describeDynamicToneMapping,
  describeFileMetadata,
  enhancementLayerSupported,
  mergedEnhancementLayer,
  pqToNits,
  toneMapInput,
} from './dolbyVision';
import type { VideoDetails } from '../ui/badges';
import { CLEAN_FILMS, currentStepDown, stepsInForce, type StepState } from './stepDown';
import { trackReasons } from './trackChoice';
import { describeStereo, stereoShown } from './stereoView';
import { bitstreamFor } from './outputCheck';
import {
  bothValues,
  formatBothValues,
  formatFact,
  NO_CORRECTIONS,
  pcmFact,
  peakFact,
  type Corrections,
} from './corrections';
import type { AudioDevice, Display } from './equipment';

export interface StatRow {
  label: string;
  value: string;
  /** Why the value is what it is, where that is not self-evident. */
  note?: string;
  /** Draws attention: something here is costing quality. */
  warn?: boolean;
  /**
   * Why Skrin chose this, in a person's words (Expert drawer): folded under
   * the row until its group is focused or pointed at, so the panel does not
   * grow. Copy facts writes it out.
   */
  why?: string;
  /** An output check's verdict (outputCheck.ts): as made, could be better, or a fact of the setup. */
  state?: 'ok' | 'warn' | 'info';
  /** An output check in a word, and what came in and went out (`brief`). */
  word?: string;
  io?: string;
  /** The Sound check's channels, for the panel's drawing of the speakers. */
  speakers?: SpeakerFacts;
  /** Something that fills (load, a share of a budget), 0–1: drawn as a bar beside the value. */
  fill?: number;
}

/** What the speaker drawing needs: mpv's layouts in and out, and whether the sound went untouched. */
export interface SpeakerFacts {
  /** `audio-params/channels`: "7.1", "5.1(side)", "stereo"… */
  source: string | null;
  /** `audio-out-params/channels`. */
  out: string | null;
  /** Sent untouched to a receiver: it places the sound, so nothing is known of its speakers. */
  untouched: boolean;
}

export interface StatGroup {
  heading: string;
  rows: StatRow[];
  /**
   * Give the label column more room. Only the render-pass list needs it —
   * libplacebo describes its passes in full sentences, not field names.
   */
  wideLabels?: boolean;
}

/**
 * Like `safeGet`, but keeps the failure. Only worth the extra plumbing where an
 * absent value is itself the finding — a property that never answers should say
 * why rather than leaving a hole the reader has to guess at.
 */
async function probe<T>(
  name: string,
  format: ScalarFormat
): Promise<{ value: T | null; error: string | null }> {
  try {
    const value = await mpvGet(name, format);
    return { value: (value ?? null) as T | null, error: null };
  } catch (e) {
    return { value: null, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The first of these properties that exists, for names that moved upstream. */
async function firstOf<T>(names: string[], format: ScalarFormat): Promise<T | null> {
  for (const name of names) {
    const value = await readProperty<T>(name, format);
    if (value !== null) return value;
  }
  return null;
}

const DASH = '—';

function text(value: string | null | undefined): string {
  return value && value.length > 0 ? value : DASH;
}

export function num(value: number | null, digits = 0, suffix = ''): string {
  if (value === null || Number.isNaN(value)) return DASH;
  return `${value.toFixed(digits)}${suffix}`;
}

export function bitrate(bitsPerSecond: number | null): string {
  if (!bitsPerSecond) return DASH;
  const mbit = bitsPerSecond / 1_000_000;
  return mbit >= 1 ? `${mbit.toFixed(2)} Mb/s` : `${(bitsPerSecond / 1000).toFixed(0)} kb/s`;
}

export function resolution(w: number | null, h: number | null): string {
  return w && h ? `${w} × ${h}` : DASH;
}

/**
 * Render-pass timings. Documented as nanoseconds, but scaled by magnitude
 * rather than by that assumption — a unit that changed upstream would otherwise
 * turn into three orders of magnitude of silent nonsense.
 */
function elapsed(value: number | null): string {
  if (value === null || Number.isNaN(value)) return DASH;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)} ms`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)} µs`;
  return `${value.toFixed(0)} ns`;
}

/**
 * A friendly name for a resolution, since "3840 × 2160" and "is this the 4K
 * one?" are the same question asked twice.
 */
export function resolutionClass(w: number | null, h: number | null): string | undefined {
  if (!w || !h) return undefined;
  if (h >= 2000 || w >= 3800) return '4K / UHD';
  if (h >= 1400 || w >= 2500) return '1440p';
  if (h >= 1000 || w >= 1900) return '1080p';
  if (h >= 700) return '720p';
  return 'SD';
}

/** Bit depth read off the pixel format name, which is where it actually lives. */
function bitDepth(pixelFormat: string | null): string | undefined {
  if (!pixelFormat) return undefined;
  if (/p010|p10|10le|10be/i.test(pixelFormat)) return '10-bit';
  if (/p016|p16|12le|12be/i.test(pixelFormat)) return '12-bit';
  if (/yuv4\d\d[ps]?$|nv12|yuvj/i.test(pixelFormat)) return '8-bit';
  return undefined;
}

/**
 * What to say about `hwdec-current`. `no` and an absent value are software
 * decoding. A `-copy` decoder (`d3d11va-copy`, `nvdec-copy`, `vaapi-copy`)
 * decodes on the graphics card but copies every frame back to system memory
 * before drawing it: still hardware decoding, but not the direct path, and the
 * panel says so rather than showing a name that reads as the same thing.
 */
export function hwdecNote(hwdec: string | null): string | undefined {
  if (hwdec === null || hwdec === 'no') return 'software decoding';
  if (hwdec.endsWith('-copy')) return 'decoded on the graphics card, frames copied back to memory';
  return undefined;
}

/** Transfer functions that carry more range than an SDR display can show. */
const HDR_TRANSFERS = new Set(['pq', 'hlg', 'st2084', 'arib-std-b67']);

export function isHdr(gamma: string | null): boolean {
  return gamma !== null && HDR_TRANSFERS.has(gamma.toLowerCase());
}

/** Two rates agree if they are within this fraction of each other. */
const CADENCE_TOLERANCE = 0.005;

function near(value: number, target: number): boolean {
  return Math.abs(value - target) / target < CADENCE_TOLERANCE;
}

/**
 * How each source frame lands on the display's refresh cycle.
 *
 * This is the headline number and the reason the panel exists in this form. A
 * whole-number ratio means every frame is held for the same time and motion is
 * as even as the master. 2.5 is 3:2 pulldown — frames alternating between three
 * refreshes and two — which is the standard 24p-on-60Hz judder, visible on any
 * slow pan, and not something the player can fix: no frame-timing strategy
 * makes an uneven division even, and interpolating the difference away would
 * invent frames nobody shot.
 */
export function describeCadence(
  sourceFps: number | null,
  displayHz: number | null,
  /** Refresh rates the screen lists. A faster mode is only named when it is in here. */
  modeRates: number[] = []
): StatRow {
  if (!sourceFps || !displayHz) {
    return { label: 'Cadence', value: DASH };
  }

  const ratio = displayHz / sourceFps;
  const whole = Math.round(ratio);

  if (whole >= 1 && near(ratio, whole)) {
    return {
      label: 'Cadence',
      value: `${whole}:${whole}, even`,
      note: 'every frame held for the same number of refreshes; motion is as shot',
    };
  }

  if (near(ratio, 2.5)) {
    return {
      label: 'Cadence',
      value: '3:2 pulldown, uneven',
      note: `frames alternate between 3 and 2 refreshes; judders on pans${
        modeRates.some((r) => near(r, sourceFps * 5))
          ? `. The screen's ${(sourceFps * 5).toFixed(0)} Hz mode would give an even 5:5`
          : ''
      }`,
      warn: true,
    };
  }

  return {
    label: 'Cadence',
    value: `${ratio.toFixed(3)} refreshes per frame, uneven`,
    note: 'frames are held for differing numbers of refreshes; motion will judder',
    warn: true,
  };
}

/** A span of time in words a person reads at a glance: 42 s, 8 min, 3.2 h. */
export function span(seconds: number): string {
  if (seconds < 90) return `${seconds.toFixed(0)} s`;
  if (seconds < 90 * 60) return `${(seconds / 60).toFixed(0)} min`;
  return `${(seconds / 3600).toFixed(1)} h`;
}

/**
 * The screen's refresh rate, and whose word it is. The rate comes from the
 * system (the exact fraction Windows or the display server reports, or mpv's
 * `display-fps`, which is the same report); mpv *measures* the real rate
 * (`estimated-display-fps`) only while frames follow the display clock. The
 * panel used to call the reported rate "measured by mpv" — it never was.
 */
export function describeRefresh(
  reported: number | null,
  /** `screen_now`'s exact fraction (24000/1001 → 23.976024). */
  exact: number | null,
  /** `estimated-display-fps`; null while frames follow the audio clock. */
  measured: number | null,
  /** The screen's refresh as clocks.ts measured it from its vertical blanks. */
  clock: { hz: number; error: number | null } | null = null
): StatRow {
  const hz = exact || reported;
  if (!hz) {
    return { label: 'Refresh', value: 'not known yet', note: 'neither the system nor mpv has said' };
  }
  return {
    label: 'Refresh',
    value: num(hz, 3, ' Hz'),
    note: measured
      ? `as the system reports it; mpv measures ${num(measured, 3, ' Hz')}`
      : clock
        ? `as the system reports it; measured ${num(clock.hz, hzDigits(clock.error), ' Hz')} from the screen's own refreshes`
        : 'as the system reports it; mpv measures the real rate only while frames follow the display clock',
  };
}

/**
 * madVR's best line: how often a frame has to be repeated or dropped because
 * the screen's rate and the film's do not divide exactly (24 Hz for a
 * 23.976 fps film: one repeat every 42 s). Worked out from the rates, so it is
 * a forecast and says so; the sound card's clock, which frames follow by
 * default, moves it a little either way, and mpv measures nothing here in that
 * mode. Where frames follow the display clock, nothing is repeated: the sound
 * is stretched instead, by the share mpv reports.
 *
 * Null where the cadence has no steady pattern to drift from (the Cadence row
 * already says uneven).
 */
export function describeDrift(
  filmFps: number | null,
  displayHz: number | null,
  videoSync: string | null,
  /** The film's length: a drift slower than this never shows. */
  duration: number | null,
  /** `audio-speed-correction`, a fraction (0.001 = 0.1 % faster). */
  audioSpeed: number | null,
  /** The screen's and the sound card's clocks as measured (clocks.ts). */
  clock: ClockReading | null = null
): StatRow | null {
  if (videoSync?.startsWith('display')) {
    return {
      label: 'Frame drift',
      value: 'none: frames follow the screen',
      note:
        audioSpeed !== null
          ? `the sound is played ${(Math.abs(audioSpeed) * 100).toFixed(3)} % ${
              audioSpeed < 0 ? 'slower' : 'faster'
            } to keep step`
          : 'the sound is stretched a fraction to keep step',
    };
  }
  if (!filmFps || !displayHz) return null;
  const ratio = displayHz / filmFps;
  // Whole or half refreshes per frame (2.5 is 3:2 pulldown).
  const step = Math.round(ratio * 2) / 2;
  if (step < 1 || !near(ratio, step)) return null;
  const measuredRow = clock ? describeMeasuredDrift(clock, filmFps, step) : null;
  if (measuredRow) return measuredRow;
  const perSecond = displayHz / step - filmFps;
  const every = 1 / Math.abs(perSecond);
  const forecast = `forecast from the ${num(displayHz, 3, ' Hz')} the system reports and the film's ${num(
    filmFps,
    3,
    ' fps'
  )}; the sound card's clock moves it a little${
    clock ? `; measuring both clocks (${Math.floor(clock.seconds)} s of ${MEASURE_SECONDS})` : ''
  }`;
  if (!Number.isFinite(every) || (duration && every > duration)) {
    return { label: 'Frame drift', value: 'none expected in this film', note: forecast };
  }
  return {
    label: 'Frame drift',
    value: `1 frame ${perSecond > 0 ? 'repeated' : 'dropped'} every ${span(every)}`,
    note: `${forecast}. A ${num(filmFps * step, 3, ' Hz')} mode would remove it`,
    warn: true,
  };
}

/** Seconds both clocks are measured before the panel shows a measured drift. */
export const MEASURE_SECONDS = 30;

/** Decimals that show a measured rate to its precision: 3 to 6. */
export function hzDigits(error: number | null): number {
  if (!error || !Number.isFinite(error) || error <= 0) return 3;
  return Math.min(6, Math.max(3, Math.ceil(-Math.log10(error * 2))));
}

/**
 * The drift from the measured clocks: how often a frame is repeated or
 * dropped, said only to the precision the measurement has. Where the drift
 * cannot yet be told from zero (within two standard errors), it says how slow
 * it is at most. Null until both clocks are measured long enough.
 */
export function describeMeasuredDrift(
  clock: ClockReading,
  filmFps: number,
  step: number
): StatRow | null {
  const m = measuredDrift(clock, filmFps, step, MEASURE_SECONDS);
  if (!m) return null;
  const sound = m.soundOffset * 100;
  const how = `measured over ${span(m.seconds)}: the screen at ${num(
    m.screenHz,
    hzDigits(clock.screenError),
    ' Hz'
  )}, the sound card's clock ${Math.abs(sound).toFixed(4)} % ${sound < 0 ? 'slow' : 'fast'}`;
  const mode = `A ${num(filmFps * step, 3, ' Hz')} mode would remove it`;
  if (Math.abs(m.perSecond) <= 2 * m.error) {
    return {
      label: 'Frame drift',
      value: `under 1 frame every ${span(1 / (2 * m.error))}`,
      note: `${how}; slower drift needs a longer measurement`,
    };
  }
  const every = 1 / Math.abs(m.perSecond);
  return {
    label: 'Frame drift',
    value: `1 frame ${m.perSecond > 0 ? 'repeated' : 'dropped'} every ${span(every)}`,
    // The mode is the cure only where the screen's rate itself is off; at the
    // film's own rate what is left is the two clocks' difference.
    note: Math.abs(m.screenHz / step - filmFps) > filmFps * 0.0002 ? `${how}. ${mode}` : how,
    warn: every < 3600,
  };
}

/**
 * Frames shown later than their time, and, where frames follow the display
 * clock, the ones mpv had to time by hand and how steady the screen's
 * refresh is. `vo-delayed-frame-count` answers in every mode; the other two
 * only exist in display-sync modes (on Windows, mpv 0.42), and are left out
 * rather than shown empty.
 */
export function describeLateFrames(
  delayed: number | null,
  mistimed: number | null,
  /** `vsync-jitter`: how far refreshes stray from even, as a fraction of one. */
  jitter: number | null
): StatRow | null {
  if (delayed === null && mistimed === null) return null;
  const parts = [`${delayed ?? 0} late`];
  if (mistimed !== null) parts.push(`${mistimed} mistimed`);
  return {
    label: 'Late frames',
    value: parts.join(' · '),
    note: [
      'shown after their time; a few around a seek or a pause are normal',
      jitter !== null ? `refresh jitter ${(jitter * 100).toFixed(1)} %` : null,
    ]
      .filter(Boolean)
      .join('; '),
  };
}

/**
 * Why there are no queue bars (madVR's decoder / render / present queues):
 * mpv reports no queue depths, only the three things that stand in for them
 * — how far the file is read ahead, the GPU's time against a refresh, and
 * frames shown late. One line with those, and the reason in the note.
 */
export function describeQueues(
  /** All render passes as a share of the time between refreshes (1 = a whole refresh; may be over). */
  renderShare: number | null
): StatRow {
  // One short value, so the row stays on one line: on a 1080p screen of the
  // Linux test PC anything longer wrapped and Smoothness scrolled
  // (2026-11-30). Read ahead is the Demuxer cache row and late frames the
  // Late frames row, both beside it; the note says they stand in too.
  return {
    label: 'Queues',
    value: renderShare === null ? 'not measured yet' : `GPU ${Math.round(renderShare * 100)} %`,
    note: 'no bars: mpv does not report decoder or present queue depths; the GPU’s share of a refresh, the demuxer cache and late frames stand in',
    why: 'Players that draw queue bars read how many frames wait to be decoded, drawn and shown. mpv does not report those numbers, so Skrin draws no bars rather than guess. What it does measure stands in for them: how far the file is read ahead (the source and decoder side), the GPU’s time for a frame against the time between refreshes (the drawing side), and frames shown late (the presenting side).',
  };
}

/**
 * All render passes against the time between refreshes, uncapped (the
 * row's bar stops at full; this does not), from the row's own note.
 */
export function renderShareOf(rows: StatRow[]): number | null {
  const m = /^(\d+) %/.exec(rows.find((r) => r.label === 'All passes')?.note ?? '');
  return m ? Number(m[1]) / 100 : null;
}

/** A light level in nits: whole numbers above 10, otherwise as precise as the file is. */
function nits(value: number): string {
  return value >= 10 ? value.toFixed(0) : String(Number(value.toPrecision(3)));
}

/**
 * The HDR film's static light levels, as the file states them: the mastering
 * display's range and MaxCLL / MaxFALL (the brightest pixel and the brightest
 * frame average in the whole film). 0 is the file saying nothing, never a
 * level, so it is "not tagged" — as the stats panel's other metadata rows.
 */
export function describeLightLevels(
  minLuma: number | null,
  maxLuma: number | null,
  maxCll: number | null,
  maxFall: number | null
): StatRow[] {
  const display: StatRow = maxLuma
    ? {
        label: 'Mastering display',
        value: `${minLuma ? `${nits(minLuma)} – ` : ''}${nits(maxLuma)} nits`,
        note: 'the range of the screen the film was graded on',
      }
    : { label: 'Mastering display', value: `${DASH} not tagged in the file` };
  const light: StatRow =
    maxCll || maxFall
      ? {
          label: 'Content light',
          value: `MaxCLL ${maxCll ? nits(maxCll) : DASH} · MaxFALL ${maxFall ? nits(maxFall) : DASH} nits`,
          note: 'the brightest pixel, and the brightest frame on average, in the whole film',
        }
      : { label: 'Content light', value: `${DASH} not tagged in the file` };
  return [display, light];
}

/** A PQ signal value (0–1) as nits and its share of the PQ range, "845 nits (77 % PQ)". */
function pqWords(pq: number): string {
  return `${nits(pqToNits(pq))} nits (${Math.round(pq * 100)} % PQ)`;
}

/**
 * The frame's own light levels: the scene metadata the film carries (Dolby
 * Vision L1, HDR10+), and what mpv measured from the picture — mpv
 * stats.lua's HDR lines, in nits and as a share of the PQ range. Each part
 * only where mpv answered it; nothing at all on a film with none.
 */
export function describeSceneLight(f: {
  l1Max: number | null;
  l1Avg: number | null;
  sceneRgb: (number | null)[];
  sceneAvg: number | null;
  measuredMax: number | null;
  measuredAvg: number | null;
  measuring: boolean | null;
}): StatRow[] {
  const pq = (v: number | null) => (v !== null && v > 0 && v <= 1 ? v : null);
  const pos = (v: number | null) => (v !== null && v > 0 ? v : null);
  const rows: StatRow[] = [];
  const l1Max = pq(f.l1Max);
  if (l1Max !== null) {
    const l1Avg = pq(f.l1Avg);
    rows.push({
      label: 'Scene light (DV L1)',
      value: `peak ${pqWords(l1Max)}${l1Avg === null ? '' : ` · average ${pqWords(l1Avg)}`}`,
      note: 'this scene’s own Dolby Vision metadata, as mpv passes it on',
    });
  }
  const rgb = f.sceneRgb.map(pos);
  if (rgb.some((v) => v !== null)) {
    const avg = pos(f.sceneAvg);
    rows.push({
      label: 'Scene light (HDR10+)',
      value: `max ${rgb.map((v, i) => `${'RGB'[i]} ${v === null ? DASH : nits(v)}`).join(' · ')} nits${
        avg === null ? '' : ` · average ${nits(avg)} nits`
      }`,
      note: 'this scene’s own HDR10+ metadata, as mpv passes it on',
    });
  }
  const mMax = pq(f.measuredMax);
  if (mMax !== null) {
    const mAvg = pq(f.measuredAvg);
    rows.push({
      label: 'Picture now',
      value: `peak ${pqWords(mMax)}${mAvg === null ? '' : ` · average ${pqWords(mAvg)}`}`,
      // Measured only where nothing else says it: with scene metadata in the
      // frame, libplacebo may use that instead (the values differ, seen on a
      // DV P8 film: L1 average 10 nits, this one 3.7), so no claim either way.
      note:
        f.measuring === true && rows.length === 0
          ? 'what mpv’s renderer works from, measured from the picture'
          : 'what mpv’s renderer works from',
    });
  }
  return rows;
}

/** What `system_load` answers (sysload.rs). */
export interface SystemLoad {
  cpu_percent: number | null;
  gpu_percent: number | null;
  decode_percent: number | null;
  gpu_source: string | null;
  read_ms: number;
}

/**
 * How busy the computer is: the whole system's CPU and the GPU's busiest
 * engine, as the system itself counts them. Nothing where the system gives
 * no answer (many Linux drivers count no GPU load), and the read's own cost
 * stated, so the row is seen to cost nothing that matters.
 */
export function systemGroup(load: SystemLoad | null): StatGroup | null {
  if (!load) return null;
  const pct = (v: number) => `${Math.round(v)} %`;
  const rows: StatRow[] = [
    load.cpu_percent === null
      ? { label: 'CPU', value: 'reading…' }
      : {
          label: 'CPU',
          value: pct(load.cpu_percent),
          fill: load.cpu_percent / 100,
          note: 'the whole computer, not only Skrin',
        },
    load.gpu_percent === null
      ? { label: 'GPU', value: `${DASH} this system does not report it` }
      : {
          label: 'GPU',
          value: pct(load.gpu_percent),
          fill: load.gpu_percent / 100,
          note: `the busiest part of the GPU, from ${load.gpu_source ?? 'the system'}`,
          warn: load.gpu_percent >= 90,
        },
  ];
  if (load.decode_percent !== null) {
    rows.push({
      label: 'Video decoder',
      value: pct(load.decode_percent),
      fill: load.decode_percent / 100,
      note: 'the GPU’s decoding unit, apart from its shaders',
    });
  }
  rows.push({
    label: 'Reading these',
    value: `${load.read_ms.toFixed(2)} ms a second`,
    note: 'only while this panel is open',
  });
  return { heading: 'System', rows };
}

/**
 * What the scaler is doing, and why.
 *
 * `scaler-resizes-only` is the whole reason this is worth showing: when the
 * frame is already at output size, no scaler runs at all, and "none" is the
 * correct and desirable answer rather than a missing value.
 */
function describeScaling(
  sourceW: number | null,
  sourceH: number | null,
  videoW: number | null,
  videoH: number | null,
  scale: string | null,
  dscale: string | null,
  resizesOnly: boolean | null
): StatRow {
  if (!sourceW || !sourceH || !videoW || !videoH) {
    return { label: 'Luma scaling', value: DASH };
  }

  // Within a pixel either way is 1:1. The video rectangle is derived by
  // subtracting integer margins, so an exact match is not guaranteed even when
  // nothing is being resized.
  if (Math.abs(sourceW - videoW) <= 1 && Math.abs(sourceH - videoH) <= 1) {
    return {
      label: 'Luma scaling',
      value: 'none, 1:1',
      note: resizesOnly
        ? 'scaler-resizes-only keeps every scaler out of the path at native size'
        : 'frame is already at output size',
    };
  }

  const up = videoW * videoH > sourceW * sourceH;
  const factor = (videoH / sourceH).toFixed(3);

  return up
    ? {
        label: 'Luma scaling',
        value: `upscale ${factor}× · ${text(scale)}`,
        note: 'classical resampling in sigmoidised light; no ML, nothing invented',
      }
    : {
        label: 'Luma scaling',
        value: `downscale ${factor}× · ${text(dscale)}`,
        note: 'correct- and linear-downscaling: resampled in linear light',
      };
}

/**
 * What happened to the dynamic range, in one line.
 *
 * This is the field the whole panel exists for: HDR passthrough is the one
 * thing about this pipeline that cannot be confirmed on an SDR panel, and
 * guessing from the picture is exactly how you end up believing something that
 * is not true.
 */
/**
 * Whether the sound reached the device as the film carries it. `spdif-*` is
 * mpv's name for a bitstream wrapped for HDMI/S/PDIF and not decoded — the one
 * case where the receiver gets exactly what is on the disc.
 */
/**
 * Which processing steps Skrin gave up to keep up, and why — only when one is
 * in force for this film (stepDown.ts). The rows around it show the values mpv
 * is using; this says they are not the ones Skrin chose, and who changed them.
 * A step that cannot show in an SDR film's picture is not listed for it.
 */
export function describeStepDown(state: StepState, hdrSource: boolean, el = false): StatRow | null {
  const steps = stepsInForce(state.level, hdrSource, el);
  if (steps.length === 0) return null;
  const why =
    state.percent === null
      ? 'dropped to keep up on an earlier film: the graphics card fell behind'
      : `dropped to keep up: the graphics card fell behind (${state.percent.toFixed(
          state.percent < 10 ? 1 : 0
        )}% frames dropped)`;
  return {
    label: 'Dropped to keep up',
    value: steps.map((s) => s.label).join(' · '),
    note: `${why}. Remembered for this graphics card; after ${CLEAN_FILMS} films that play clean, one step is tried back, and Settings → Advanced can forget it. The picture is otherwise as set.`,
    warn: true,
    why: stepDownCause(state),
  };
}

/**
 * D6's cause, for the Why line: what the graphics card missed, and when.
 * Levels remembered before the cause was kept (before 0.22) say so.
 */
export function stepDownCause(state: StepState): string {
  const cheapest = 'each step is the cheapest loss left, and only frames the graphics card missed count';
  if (!state.cause) {
    return `The graphics card fell behind on an earlier film (when was not recorded); ${cheapest}.`;
  }
  const pct = state.cause.percent.toFixed(state.cause.percent < 10 ? 1 : 0);
  const when = new Date(state.cause.at * 1000).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return `The graphics card missed ${pct} % of frames on ${when}; ${cheapest}.`;
}

/** Why the tone mapping is what it is: one curve, the film's look, nothing invented. */
export const TONE_MAP_WHY =
  "Skrin's one curve for every film (BT.2390): it fits the film's light into what the screen shows, keeps the film's look and invents nothing. There is no setting to change it, on purpose.";

/** Why HDR goes out as mastered: the screen knows itself best. */
export const PASSTHROUGH_WHY =
  'Sent as mastered: the screen knows its own light best and does its own tone mapping; Skrin changes nothing on the way.';

/**
 * What the sound server plays to (Linux, soundServer.ts): the speakers get
 * its output's layout, whatever Skrin handed it. Not known is said so.
 */
export function speakersRow(server: ServerOutput | null, handed: number | null): StatRow {
  if (!server) {
    return {
      label: 'Speakers get',
      value: DASH,
      note: 'the sound server did not say what its output takes (Skrin asks it with pactl)',
    };
  }
  const folded = handed !== null && server.channels < handed;
  return {
    label: 'Speakers get',
    value: `${server.channels} ch · ${server.name}`,
    note: folded
      ? `the sound server folds the ${handed} channels to its output's ${server.channels}`
      : "the sound server's own output",
    warn: folded,
  };
}

/**
 * `system` names the ordinary path: "the Windows mixer", "the Linux sound
 * server". `forSpeed`: the track would go to the receiver untouched, and is
 * decoded only because playback is not at 1× (speed.ts). `device` and `codec`
 * add the cause where the words alone mislead (owner's finding #25): Windows
 * spatial sound re-wraps the mix as Dolby Atmos, so a receiver can say Atmos
 * for decoded sound; and Windows may forbid the exclusive control that
 * sending the track untouched needs.
 */
export function describeAudioPath(
  format: string | null,
  exclusive: boolean | null,
  system = 'Windows',
  forSpeed = false,
  device: AudioDevice | null = null,
  codec: string | null = null
): StatRow {
  const mixer = system === 'Windows' ? 'the Windows mixer' : `the ${system} sound server`;
  if (format?.startsWith('spdif-')) {
    return {
      label: 'Path',
      value: `untouched bitstream (${format.slice('spdif-'.length)}) → receiver`,
      note: 'passed through, not decoded: the receiver decodes it, Atmos and DTS:X included',
    };
  }
  if (!format) return { label: 'Path', value: DASH };
  if (forSpeed) {
    return {
      label: 'Path',
      value: 'decoded while not at 1×',
      note: 'sound sent untouched cannot be played faster or slower, so it is decoded here until the speed is 1× again (Atmos and DTS:X play as plain surround meanwhile)',
      warn: true,
    };
  }
  return exclusive
    ? {
        label: 'Path',
        value: 'decoded · straight to the device',
        note:
          system === 'Windows' ? 'Windows mixer and spatial sound bypassed' : `${mixer} bypassed`,
      }
    : {
        label: 'Path',
        value: `decoded · through ${mixer}`,
        note: throughMixerNote(system, device, codec),
      };
}

function throughMixerNote(system: string, device: AudioDevice | null, codec: string | null): string {
  const spatial = system === 'Windows' && (device?.spatial_objects ?? 0) > 0;
  const stream = bitstreamFor(codec, device);
  const blocked =
    stream !== null &&
    (device?.bitstream.some((b) => b.codec === stream && b.result === 'not_allowed') ?? false);
  return [
    spatial
      ? `mixed to ${system}'s speaker setup; Windows then wraps it as Dolby Atmos for the receiver, so the receiver may say Atmos — the film's own Atmos is not in it`
      : `mixed to ${system}'s speaker setup; no Atmos or DTS:X`,
    ...(blocked ? ['Windows does not allow sending it untouched to this device (see Sound above)'] : []),
  ].join('; ');
}

/** Levelling and the dialogue lift (soundLevel.ts): what mpv's `af` holds now. */
function levellingRow(): StatRow {
  const { af, level, layout, notApplied } = appliedLevel();
  if (notApplied === 'passthrough' && (level.levelling !== 'off' || level.dialogue)) {
    return {
      label: 'Levelling',
      value: 'off for this track',
      note: 'the sound goes to the receiver untouched; levelling works only on sound Skrin decodes',
    };
  }
  return {
    label: 'Levelling',
    value: af ? describeLevel(level, layout ?? null) : 'none',
    note: af ? 'on the decoded sound, before it leaves Skrin' : undefined,
  };
}

export interface HdrFacts {
  sourceGamma: string | null;
  /** From `video-target-params` — what mpv actually rendered for. */
  targetGamma: string | null;
  /** Nits; 0 or null when not tagged. */
  sourcePeak: number | null;
  targetPeak: number | null;
  toneMapping: string | null;
  computePeak: boolean | null;
}

/**
 * HDR out is not the same as HDR untouched. With the colour-space hint in
 * `target` mode, mpv sends HDR10 but first compresses it to the peak Windows
 * reports for the screen — the test TV received exactly that, and this row used to
 * call it "tone mapping" only by accident: it read `target-params`, which does
 * not exist, and treated no answer as tone mapping. The property is
 * `video-target-params`; no answer now says so rather than guessing.
 */
/** What happened to the dynamic range, as one word — shared with the output check. */
export function hdrOutcome(f: HdrFacts): OutputFacts['hdrOut'] {
  if (!isHdr(f.sourceGamma)) return 'sdr';
  if (!f.targetGamma) return 'unknown';
  if (!isHdr(f.targetGamma)) return 'sdr';
  const source = f.sourcePeak ?? 0;
  const target = f.targetPeak ?? 0;
  return source > 0 && target > 0 && target < source - 1 ? 'compressed' : 'passthrough';
}

/** `system` is for the wording: who reports the screen's peak, and owns HDR. */
export function describeHdr(f: HdrFacts, system?: string | null): StatRow {
  const owner = screenOwner(system);
  if (!isHdr(f.sourceGamma)) {
    return {
      label: 'HDR pipeline',
      value: 'SDR source, nothing to map',
      note: `transfer ${text(f.sourceGamma)}`,
    };
  }

  if (!f.targetGamma) {
    return {
      label: 'HDR pipeline',
      value: `${DASH} mpv did not report its output`,
      note: 'video-target-params is empty until the first frame is drawn',
    };
  }

  if (isHdr(f.targetGamma)) {
    const source = f.sourcePeak ?? 0;
    const target = f.targetPeak ?? 0;
    // A nit either way is rounding in the metadata, not a tone curve.
    if (source > 0 && target > 0 && target < source - 1) {
      return {
        label: 'HDR pipeline',
        value: `HDR out, compressed · ${source.toFixed(0)} → ${target.toFixed(0)} nits`,
        note: `adapted to the peak ${owner} reports for the screen, not sent as mastered`,
        warn: true,
        why: TONE_MAP_WHY,
      };
    }
    return {
      label: 'HDR pipeline',
      value: `passthrough, ${f.sourceGamma} in, ${f.targetGamma} out`,
      note: "sent with the video's own HDR metadata; the display does its own tone mapping",
      why: PASSTHROUGH_WHY,
    };
  }

  return {
    label: 'HDR pipeline',
    value: `tone mapped to SDR (${f.targetGamma}) · ${text(f.toneMapping)}`,
    note: `this screen is SDR, or HDR is off in ${owner}${
      // A Linux graphics driver may also offer windows no HDR format at all
      // (the output check above says which, from the screen's own state).
      owner === 'Windows' ? '' : ', or the graphics driver offers no HDR output'
    }${f.computePeak ? '; measured frame peak' : ''}`,
    why: TONE_MAP_WHY,
  };
}

/** Enough to cover a full chain without turning the panel into a wall. */
const MAX_PASSES = 24;

/**
 * The render passes libplacebo actually executed on the last fresh frame,
 * from `vo-passes` read whole as a string — which mpv answers with the
 * property's JSON. Its sub-paths (`vo-passes/fresh/count` and the like) are
 * refused on every mpv build: the property only answers a whole read
 * (GOTCHAS, "vo-passes has no sub-properties"). Times are in nanoseconds.
 */
export function parseRenderPasses(json: string | null, refreshHz: number | null = null): StatRow[] {
  let fresh: unknown;
  try {
    fresh = (JSON.parse(json ?? '') as { fresh?: unknown }).fresh;
  } catch {
    return [];
  }
  if (!Array.isArray(fresh)) return [];

  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const passes = (fresh as Array<Record<string, unknown>>).filter(
    (p) => typeof p?.desc === 'string' && p.desc !== ''
  );
  const total = passes.reduce((sum, p) => sum + (num(p.avg) ?? 0), 0);
  const rows: StatRow[] = [];
  for (const pass of passes.slice(0, MAX_PASSES)) {
    const avg = num(pass.avg);
    const last = num(pass.last);
    const peak = num(pass.peak);
    const share = avg !== null && total > 0 ? Math.round((avg / total) * 100) : null;
    const note = [
      last === null ? null : `last ${elapsed(last)}`,
      peak === null ? null : `peak ${elapsed(peak)}`,
      share === null || passes.length < 2 ? null : `${share} %`,
    ].filter(Boolean);
    rows.push({
      label: pass.desc as string,
      value: elapsed(avg),
      note: note.length > 0 ? note.join(' · ') : undefined,
    });
  }
  if (rows.length > 0 && passes.length > MAX_PASSES) {
    rows.push({ label: `… and ${passes.length - MAX_PASSES} more`, value: '' });
  }
  if (rows.length > 1 && total > 0) rows.unshift(renderTotal(total, refreshHz));
  return rows;
}

/**
 * Every pass together: the GPU's work for one new frame (libplacebo's own
 * timers), against the time the screen leaves between refreshes. Close to
 * that, frames come late; far under it, the GPU has room. The share is of
 * the average, so one slow frame does not turn it amber.
 */
function renderTotal(totalNs: number, refreshHz: number | null): StatRow {
  if (refreshHz === null || !(refreshHz > 0)) {
    return { label: 'All passes', value: elapsed(totalNs), note: 'GPU time for one new frame, on average' };
  }
  const budgetNs = 1e9 / refreshHz;
  const share = Math.round((totalNs / budgetNs) * 100);
  return {
    label: 'All passes',
    fill: Math.min(1, share / 100),
    value: `${elapsed(totalNs)} of ${elapsed(budgetNs)}`,
    note: `${share} % of the time between screen refreshes, on average`,
    warn: share >= 80,
    why: 'The GPU time libplacebo measured for each pass, added up, against how long the screen waits between refreshes. Near 100 %, a frame can miss its refresh and come late or be dropped; then the passes taking the largest share are the ones to make cheaper.',
  };
}

/**
 * madVR's most useful panel, and the only honest answer to "is anything
 * touching my image?" — every other row here reports what was *requested*.
 * Read as a string, never as the `vo-passes` node.
 */
/**
 * What the event line (statsGraph `timingEvents`) compares from one read to
 * the next: the screen's mode, the sound output, the step-down level, and
 * the two likeliest causes of a drop besides those — the file not read
 * ahead, and the GPU near a whole refresh. Read only for the samples.
 */
async function eventFacts(f: {
  panelW: number | null;
  panelH: number | null;
  displayFps: number | null;
  targetGamma: string | null;
  ao: string | null;
  outChannels: string | null;
  outFormat: string | null;
  level: number;
  stepLabel: string;
  cache: number | null;
  renderShare: number | null;
}): Promise<Pick<GraphSample, 'display' | 'sound' | 'soundDevice' | 'step' | 'cacheS' | 'buffering' | 'renderShare'>> {
  const [device, buffering] = await Promise.all([
    readProperty<string>('audio-device', 'string'),
    readProperty<boolean>('paused-for-cache', 'flag'),
  ]);
  return {
    display: describeDisplayMode(f.panelW, f.panelH, f.displayFps, f.targetGamma),
    sound: describeSoundOut(f.outChannels, f.outFormat, f.ao),
    soundDevice: device,
    step: { level: f.level, label: f.stepLabel },
    cacheS: f.cache,
    buffering,
    renderShare: f.renderShare,
  };
}

/** The screen's mode in words: "3840 × 2160 at 23.98 Hz, HDR"; null until mpv says size and rate. */
export function describeDisplayMode(
  w: number | null,
  h: number | null,
  hz: number | null,
  targetGamma: string | null
): string | null {
  if (!w || !h || hz === null || !(hz > 0)) return null;
  // Two decimals: a mode change is 60 → 23.98, and a third decimal would
  // turn the estimate's wobble into events.
  const range = targetGamma === null ? '' : isHdr(targetGamma) ? ', HDR' : ', SDR';
  return `${w} × ${h} at ${hz.toFixed(2)} Hz${range}`;
}

const SPDIF_NAMES: Record<string, string> = { eac3: 'E-AC-3', ac3: 'AC-3', truehd: 'TrueHD', dts: 'DTS', dtshd: 'DTS-HD' };

/** The sound output in words: "5.1, PCM via wasapi" or "E-AC-3 untouched via wasapi". */
export function describeSoundOut(
  channels: string | null,
  format: string | null,
  ao: string | null
): string | null {
  if (format === null && channels === null) return null;
  const via = ao ? ` via ${ao}` : '';
  if (format?.startsWith('spdif-')) {
    const codec = format.slice('spdif-'.length);
    return `${SPDIF_NAMES[codec] ?? codec.toUpperCase()} untouched${via}`;
  }
  return `${channels ?? 'unknown layout'}, PCM${via}`;
}

async function readRenderPasses(refreshHz: number | null): Promise<{
  rows: StatRow[];
  unavailable: string | null;
  mergedEl: boolean;
  toneMapFrom: number | null;
}> {
  const { value, error } = await probe<string>('vo-passes', 'string');
  const rows = parseRenderPasses(value, refreshHz);
  const mergedEl = mergedEnhancementLayer(value);
  const toneMapFrom = toneMapInput(value);
  if (rows.length > 0) return { rows, unavailable: null, mergedEl, toneMapFrom };
  return { rows: [], unavailable: error ?? 'no passes reported', mergedEl, toneMapFrom };
}

/** Everything the webview can say about the panel it is being drawn on. */
export function displayGroup(
  refreshHz: number | null,
  outW: number | null,
  outH: number | null,
  videoW: number | null,
  videoH: number | null,
  letterboxed: boolean,
  sourceFps: number | null,
  videoSync: string | null,
  timing: {
    /** `screen_now`'s exact rate. */
    exact?: number | null;
    /** `estimated-display-fps`. */
    measured?: number | null;
    duration?: number | null;
    audioSpeed?: number | null;
    /** The screen's and the sound card's clocks, measured (clocks.ts). */
    clock?: ClockReading | null;
  } = {},
  /** mpv's `display-width` / `display-height`: the screen's own pixels. */
  panel: { width: number; height: number } | null = null
): StatGroup {
  const hz = timing.exact || refreshHz;
  const drift = describeDrift(
    sourceFps,
    hz,
    videoSync,
    timing.duration ?? null,
    timing.audioSpeed ?? null,
    timing.clock ?? null
  );
  const screenClock =
    timing.clock?.screenHz != null ? { hz: timing.clock.screenHz, error: timing.clock.screenError } : null;
  const dpr = window.devicePixelRatio || 1;
  // The screen's pixels as mpv has them; the webview's figure only without.
  // Linux's WebKitGTK rounds a fractional scale up (125 % reads as 2×), so
  // its width × scale made a 1920 × 1080 screen "3072 × 1728" (2026-11-28).
  const screenW = panel?.width ?? Math.round(window.screen.width * dpr);
  const screenH = panel?.height ?? Math.round(window.screen.height * dpr);
  const scale = panel && window.screen.width > 0 ? Math.round((panel.width / window.screen.width) * 100) / 100 : dpr;

  // Chromium exposes whether the *browser* believes the display can show high
  // dynamic range. It is the only HDR signal available on this side, and it
  // describes the panel rather than what mpv chose to send it.
  const hdrCapable = window.matchMedia?.('(dynamic-range: high)').matches ?? false;

  return {
    heading: 'Display',
    rows: [
      {
        label: 'Monitor',
        value: resolution(screenW, screenH),
        note:
          scale === 1
            ? undefined
            : panel
              ? `${Math.round(scale * 100)} % scaling`
              : `${dpr}× scaling reported by the webview`,
      },
      describeRefresh(refreshHz, timing.exact ?? null, timing.measured ?? null, screenClock),
      { label: 'Output surface', value: resolution(outW, outH) },
      {
        label: 'Video rectangle',
        value: resolution(videoW, videoH),
        note: letterboxed
          ? 'letterboxed inside the surface; this, not the window, is what the frame is scaled to'
          : undefined,
      },
      describeCadence(sourceFps, hz),
      ...(drift ? [drift] : []),
      {
        label: 'Frame timing',
        value: text(videoSync),
        note:
          videoSync === 'audio'
            ? 'timed to the audio clock; the only mode compatible with bitstream passthrough'
            : 'timed to the display clock, audio resampled to match',
      },
      {
        label: 'Reported range',
        value: hdrCapable ? 'high (HDR)' : 'standard (SDR)',
        note: 'what the webview thinks the panel can show',
      },
    ],
  };
}

interface ScreenNowRaw {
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

/**
 * What goes down the cable, in one row (STATS-PANEL.md step 5): the signal's
 * size and exact rate, bits per colour and colour format, HDR10 or SDR — as
 * the system reports the link, never assumed. Where a part is not reported
 * (Linux desktops give no link format) the row says so. A PC sends no Dolby
 * Vision signal (no player does), so a Dolby Vision film is said to go as
 * HDR10.
 */
export function describeCable(
  screen: Pick<ScreenNowRaw, 'width' | 'height' | 'hdr' | 'link_bits' | 'link_encoding' | 'signal' | 'exact_rate'>,
  dolbyVision: number | null
): StatRow {
  const [w, h, rate] = screen.signal ?? [screen.width, screen.height, screen.exact_rate ?? 0];
  const size = `${w} × ${h}${rate > 0 ? ` at ${rate.toFixed(3)} Hz` : ''}`;
  const format =
    screen.link_bits && screen.link_encoding ? `${screen.link_bits}-bit ${screen.link_encoding}` : null;
  const range = screen.hdr === 'on' ? 'HDR10' : screen.hdr === 'off' || screen.hdr === 'unsupported' ? 'SDR' : null;
  const notes: string[] = [];
  if (!screen.signal) notes.push('the desktop’s mode: this system does not report the signal itself');
  else if (w !== screen.width || h !== screen.height)
    notes.push(`the desktop is ${screen.width} × ${screen.height}, scaled to the signal by the graphics card`);
  if (!format) notes.push('bits and colour format not reported here');
  if (!range) notes.push('whether it is HDR is not reported');
  if (dolbyVision && dolbyVision > 0 && range === 'HDR10')
    notes.push('a Dolby Vision film goes as HDR10: no PC player sends a Dolby Vision signal');
  return {
    label: 'Cable',
    value: [size, format, range].filter(Boolean).join(' · '),
    note: notes.length ? notes.join('; ') : 'as the graphics driver set up the link',
  };
}

/** What the output check learns on the way that other rows want. */
interface OutputExtra {
  screenPeak?: ScreenPeak | null;
  exactRate?: number | null;
  /** The Colour group's Cable row (`describeCable`). */
  cable?: StatRow | null;
}

/**
 * The output check (step 5 of the native-output plan): a verdict per part of
 * the chain, with the reason and the fix, at the top of the panel. The facts
 * mpv knows come in from the caller; the rest — fullscreen, the screen and its
 * link, the settings, the sound device — are gathered here. Any of them
 * failing leaves that check out rather than the panel empty.
 */
async function readOutputCheck(from: {
  source: OutputFacts['source'];
  drawn: OutputFacts['drawn'];
  fps: number | null;
  displayHz: number | null;
  hdrSource: boolean;
  sourceKnown: boolean;
  hdrOut: OutputFacts['hdrOut'];
  dolbyVision: number | null;
  codec: string | null;
  outFormat: string | null;
  /** mpv's channel layouts in and out, for the speaker drawing. */
  layouts?: { source: string | null; out: string | null };
}, out?: OutputExtra): Promise<StatGroup | null> {
  const [fullscreen, screen, policies, audioSettings, equipment, inCount, outCount] =
    await Promise.all([
      // Where mpv has a window of its own it is started full screen (engine.ts);
      // Skrin's own window is not the one on show.
      capabilitiesNow()?.mpv_video.own_window
        ? Promise.resolve(true)
        : getCurrentWindow()
            .isFullscreen()
            .catch(() => false),
      invoke<ScreenNowRaw>('screen_now').catch(() => null),
      readSwitchPolicies(),
      readAudioSettings(),
      getEquipment().catch(() => null),
      readProperty<number>('audio-params/channel-count', 'int64'),
      readProperty<number>('audio-out-params/channel-count', 'int64'),
    ]);
  // The settings as they apply to this screen and this sound device.
  const switches = switchSettingsFor(policies, screen && screenIdOf(equipment, screen.gdi_name));
  const device = targetDevice(equipment, audioSettings.deviceId);
  const direct = goesDirect(audioSettings, device);
  // Through a sound server (Linux): where the sound really ends up.
  const server =
    direct || from.outFormat?.startsWith('spdif-') ? undefined : await soundServerOutput();
  const corrections = audioSettings.corrections ?? NO_CORRECTIONS;
  const display =
    (screen && equipment?.displays.find((d) => d.connected && d.gdi_name === screen.gdi_name)) ||
    null;
  const checks = outputCheck({
    fullscreen,
    source: from.source,
    drawn: from.drawn,
    screen: screen && {
      width: screen.width,
      height: screen.height,
      hdr: screen.hdr,
      screenHdr:
        equipment?.displays.find((d) => d.connected && d.gdi_name === screen.gdi_name)
          ?.screen_hdr === true,
      linkBits: screen.link_bits,
      linkEncoding: screen.link_encoding,
      modes: screen.modes,
    },
    fps: from.fps,
    displayHz: from.displayHz,
    hdrSource: from.hdrSource,
    sourceKnown: from.sourceKnown,
    hdrOut: from.hdrOut,
    dolbyVision: from.dolbyVision,
    switches,
    switched: switchOutcome(),
    audio: {
      codec: from.codec,
      outFormat: from.outFormat,
      inChannels: inCount,
      outChannels: outCount,
      direct,
      device,
      corrections: soundCorrections(corrections, device, from.codec, direct),
      pcmCorrected: direct ? pcmFact(corrections, device).corrected : null,
      server,
    },
    system: capabilitiesNow()?.system,
  });
  if (out) {
    // For the brightness graph (statsGraph.ts): the peak Skrin works with.
    const f = peakFact(corrections, display);
    out.screenPeak =
      f.used === null ? null : { nits: f.used, corrected: f.corrected !== null, reported: f.device };
    // For the Display group's refresh and drift rows: the system's exact fraction.
    out.exactRate = screen?.exact_rate || null;
    out.cable = screen ? describeCable(screen, from.dolbyVision) : null;
  }
  if (checks.length === 0) return null;
  const peak = from.hdrSource ? peakWords(corrections, display) : null;
  return {
    heading: 'Output check',
    rows: checks.map((c) => ({
      label: c.label,
      value: c.verdict === 'native' ? `✓ ${c.value}` : c.value,
      note: [c.why, c.fix && `Fix: ${c.fix}`].filter(Boolean).join(' ') || undefined,
      warn: c.verdict === 'limited',
      state: c.verdict === 'native' ? 'ok' : c.verdict === 'limited' ? 'warn' : 'info',
      word: c.word,
      io: c.io,
      ...(c.label === 'HDR' && peak ? { why: peak } : {}),
      ...(c.label === 'Sound' && from.layouts
        ? {
            speakers: {
              ...from.layouts,
              untouched: from.outFormat?.startsWith('spdif-') ?? false,
            },
          }
        : {}),
    })),
  };
}

/** The sound's corrections in words, both values each (outputCheck's Sound why). */
export function soundCorrections(
  c: Corrections,
  device: AudioDevice | null,
  codec: string | null,
  direct: boolean
): string[] {
  const out: string[] = [];
  if (direct) {
    const ch = bothValues(pcmFact(c, device), 'the receiver', String);
    if (ch) out.push(`PCM channels ${ch}`);
  }
  const stream = bitstreamFor(codec, device);
  if (stream && direct) {
    const f = formatBothValues(formatFact(c, device, stream), 'the receiver');
    if (f) out.push(`${device?.bitstream.find((b) => b.codec === stream)?.label ?? stream} untouched: ${f}`);
  }
  return out;
}

/**
 * A corrected screen peak, said (owner, 2026-11-22: words only). It changes
 * nothing: Skrin sends HDR as mastered and the screen tone maps.
 */
export function peakWords(c: Corrections, display: Display | null): string | null {
  const both = bothValues(peakFact(c, display), 'the screen', (n) => `${n} nits`);
  return both
    ? `Peak ${both}. Said only: Skrin sends HDR as mastered and the screen does its own tone mapping, so the picture is the same either way.`
    : null;
}

/**
 * One snapshot of the whole pipeline. Read sequentially rather than in
 * parallel: this crosses an FFI boundary that has already proved willing to
 * take the process down, and a panel that refreshes once a second has no need
 * of the concurrency.
 */
/** How WebKitGTK draws the page this start (webkit_drawing.rs). */
export interface PageDrawing {
  mode: string;
  since: number | null;
  value: string | null;
  stopped_now: boolean;
}

/**
 * The row saying how the page (and so the controls over the film) is drawn,
 * where Skrin chooses that (Linux). Null elsewhere, or when unknown.
 */
export function describeDrawing(d: PageDrawing | null): StatRow | null {
  if (!d) return null;
  const label = 'Page drawn with';
  if (d.mode === 'card') {
    return d.stopped_now
      ? {
          label,
          value: 'graphics card',
          note: "the controls' photos stopped while the film covered the page; the processor draws it from the next start",
          warn: true,
        }
      : { label, value: 'graphics card' };
  }
  if (d.mode === 'processor') {
    const when = d.since ? ` on ${new Date(d.since * 1000).toLocaleDateString()}` : '';
    return {
      label,
      value: 'processor',
      note: `the controls' photos stopped here with the graphics card${when}; it is tried again when WebKitGTK or the graphics change`,
    };
  }
  if (d.mode === 'given') {
    return {
      label,
      value: 'set outside Skrin',
      note: `WEBKIT_DISABLE_DMABUF_RENDERER=${d.value ?? ''}`,
    };
  }
  return null;
}

/**
 * The panel's groups, from mpv — plus, for the file in the library, what the
 * probe read from the file itself (`file`, its video details), which mpv
 * does not know.
 */
/**
 * One sample of each clock for the measured frame drift (clocks.ts): the
 * screen's next refresh (vblank.rs) and mpv's `audio-pts`, timed by the page's
 * clock either side of the read. A paused, seeking or buffering film, or a
 * speed other than 1, starts the sound's line again.
 */
async function sampleClocks(): Promise<ClockReading | null> {
  const path = await readProperty<string>('path', 'string');
  if (!path) return null;
  const clocks = clocksFor(path);
  const screen = await pictureScreen().catch(() => null);
  const vblank = invoke<{ t: number; count: number | null }>('vblank_sample', { screen }).catch(() => null);
  const before = performance.now();
  const pts = await readDirect<number>('audio-pts', 'double');
  const after = performance.now();
  const idle = await readProperty<boolean>('core-idle', 'flag');
  const seeking = await readProperty<boolean>('seeking', 'flag');
  const speed = await readProperty<number>('speed', 'double');
  const hz = await readProperty<number>('display-fps', 'double');
  clocks.addSound((before + after) / 2000, pts, idle === false && seeking !== true && speed === 1);
  const v = await vblank;
  if (v) clocks.addScreen(v.t, v.count, hz);
  return clocks.reading();
}

export async function readPlaybackStats(
  file?: VideoDetails | null,
  /** Given the graphs' sample from this same read (usePanels.ts); nothing extra is asked of mpv when absent. */
  sample?: (s: Omit<GraphSample, 't'>) => void
): Promise<StatGroup[]> {
  await statsBatch.begin();
  try {
    return await readAll(file, sample);
  } finally {
    statsBatch.end();
  }
}

async function readAll(
  file: VideoDetails | null | undefined,
  sample: ((s: Omit<GraphSample, 't'>) => void) | undefined
): Promise<StatGroup[]> {
  // The two clocks first: the screen's sample waits for a refresh (up to one
  // frame), so it runs while the rest is read.
  const clockRead = sampleClocks();
  // ---- source ----
  const videoCodec = await readProperty<string>('video-codec', 'string');
  const videoFormat = await readProperty<string>('video-format', 'string');
  const sourceW = await readProperty<number>('video-params/w', 'int64');
  const sourceH = await readProperty<number>('video-params/h', 'int64');
  // Under hardware decode `pixelformat` reports the *surface* type — "d3d11" —
  // and the real format lives in `hw-pixelformat`. Reading only the first one
  // loses the bit depth and makes every subsampled source look like it is not.
  const surfaceFormat = await readProperty<string>('video-params/pixelformat', 'string');
  const hwFormat = await readProperty<string>('video-params/hw-pixelformat', 'string');
  const pixelFormat = hwFormat ?? surfaceFormat;
  const containerFps = await readProperty<number>('container-fps', 'double');
  const actualFps = await readProperty<number>('estimated-vf-fps', 'double');
  const videoBitrate = await readProperty<number>('video-bitrate', 'int64');
  const interlaced = await readProperty<boolean>('video-frame-info/interlaced', 'flag');
  const deinterlaceActive = await readProperty<boolean>('deinterlace-active', 'flag');
  const deinterlace = await readProperty<string>('deinterlace', 'string');
  // A 3D film: what it is and which eye is shown (stereoView.ts).
  const stereo = describeStereo(stereoShown());

  // ---- colour ----
  const colormatrix = await readProperty<string>('video-params/colormatrix', 'string');
  const primaries = await readProperty<string>('video-params/primaries', 'string');
  const gamma = await readProperty<string>('video-params/gamma', 'string');
  const levels = await readProperty<string>('video-params/colorlevels', 'string');
  const chromaLocation = await readProperty<string>('video-params/chroma-location', 'string');
  // `max-luma` is the newer name and is in nits; `sig-peak` is the older one and
  // is relative to SDR reference white. Neither exists on every build.
  const maxLuma = await readProperty<number>('video-params/max-luma', 'double');
  // The video track's own word; `dolbyVisionProfile` below adds the probe and
  // the merge pass for a file whose enhancement layer is a stream of its own.
  const trackDolbyVision = await readProperty<number>(
    'current-tracks/video/dolby-vision-profile',
    'int64'
  );
  const sigPeak = await readProperty<number>('video-params/sig-peak', 'double');
  // The rest of the file's static HDR metadata (nits; 0 when untagged).
  const minLuma = await readProperty<number>('video-params/min-luma', 'double');
  const maxCll = await readProperty<number>('video-params/max-cll', 'double');
  const maxFall = await readProperty<number>('video-params/max-fall', 'double');
  // The frame's own dynamic metadata as mpv passes it to libplacebo:
  // Dolby Vision L1 (PQ) and HDR10+ scene peaks (nits). Absent without.
  // A Blu-ray-style file's L1 is joined to the frame only by the merge
  // filter, so `video-params` (the base layer) has none; the renderer's
  // input does, and with peak detection off that is the L1 itself (with it
  // on, a measured peak — so not used then). Seen 2026-12-05 on an M2TS.
  const maxPqY =
    (await readProperty<number>('video-params/max-pq-y', 'double')) ??
    ((await readProperty<string>('hdr-compute-peak', 'string')) === 'no'
      ? await readProperty<number>('video-out-params/max-pq-y', 'double')
      : null);
  const sceneMaxRgb = await Promise.all(
    ['r', 'g', 'b'].map((c) => readProperty<number>(`video-params/scene-max-${c}`, 'double'))
  );
  const sceneMax = sceneMaxRgb.some((v) => v !== null)
    ? Math.max(...sceneMaxRgb.map((v) => v ?? 0))
    : null;
  const avgPqY = await readProperty<number>('video-params/avg-pq-y', 'double');
  const sceneAvg = await readProperty<number>('video-params/scene-avg', 'double');
  // What mpv rendered *for*. The property is `video-target-params`; this read
  // `target-params` for months, which does not exist — see describeHdr.
  const targetGamma = await readProperty<string>('video-target-params/gamma', 'string');
  const targetPrimaries = await readProperty<string>('video-target-params/primaries', 'string');
  const targetPeak = await readProperty<number>('video-target-params/max-luma', 'double');

  // ---- rendering options, read live rather than assumed ----
  const vo = await readProperty<string>('current-vo', 'string');
  const gpuApi = await readProperty<string>('gpu-api', 'string');
  const hwdec = await readProperty<string>('hwdec-current', 'string');
  const scale = await readProperty<string>('scale', 'string');
  const dscale = await readProperty<string>('dscale', 'string');
  const cscale = await readProperty<string>('cscale', 'string');
  const resizesOnly = await readProperty<boolean>('scaler-resizes-only', 'flag');
  const deband = await readProperty<boolean>('deband', 'flag');
  const dither = await readProperty<string>('dither-depth', 'string');
  const toneMapping = await readProperty<string>('tone-mapping', 'string');
  const computePeak = await readProperty<boolean>('hdr-compute-peak', 'flag');
  const colorspaceHint = await readProperty<string>('target-colorspace-hint', 'string');
  const colorspaceHintMode = await readProperty<string>('target-colorspace-hint-mode', 'string');
  const videoSync = await readProperty<string>('video-sync', 'string');

  // ---- output ----
  // `osd-dimensions` is the whole output surface, margins included. A 2.40:1
  // film in a 16:10 window is letterboxed, so comparing the source against the
  // *window* reports a scale factor for an image that size was never drawn at —
  // a 3840×1600 scope master in a 2560×1600 window came out as "downscale
  // 1.000×", which is both wrong and self-contradictory. Subtract the margins.
  // The screen's own size as mpv's window system reports it (not everywhere).
  const panelW = await readProperty<number>('display-width', 'int64');
  const panelH = await readProperty<number>('display-height', 'int64');
  const outW = await readProperty<number>('osd-dimensions/w', 'int64');
  const outH = await readProperty<number>('osd-dimensions/h', 'int64');
  const marginL = (await readProperty<number>('osd-dimensions/ml', 'int64')) ?? 0;
  const marginR = (await readProperty<number>('osd-dimensions/mr', 'int64')) ?? 0;
  const marginT = (await readProperty<number>('osd-dimensions/mt', 'int64')) ?? 0;
  const marginB = (await readProperty<number>('osd-dimensions/mb', 'int64')) ?? 0;
  const videoW = outW === null ? null : outW - marginL - marginR;
  const videoH = outH === null ? null : outH - marginT - marginB;
  const letterboxed = marginL + marginR + marginT + marginB > 2;
  // Renamed upstream; try both rather than showing nothing on one of them.
  const displayFps = await firstOf<number>(
    ['display-fps', 'estimated-display-fps', 'display-fps-override'],
    'double'
  );
  // mpv's own measurement of the refresh; answers only while frames follow
  // the display clock (checked on Windows, mpv 0.42: null under `audio`).
  const measuredFps = await readProperty<number>('estimated-display-fps', 'double');
  const audioSpeed = await readProperty<number>('audio-speed-correction', 'double');
  const duration = await readProperty<number>('duration', 'double');

  const drawingRow = describeDrawing(await invoke<PageDrawing>('webkit_drawing').catch(() => null));
  const system = systemGroup(await invoke<SystemLoad>('system_load').catch(() => null));

  // ---- audio ----
  const audioCodec = await readProperty<string>('audio-codec-name', 'string');
  const audioBitrate = await readProperty<number>('audio-bitrate', 'int64');
  const inChannels = await readProperty<string>('audio-params/channels', 'string');
  const inRate = await readProperty<number>('audio-params/samplerate', 'int64');
  const inFormat = await readProperty<string>('audio-params/format', 'string');
  const outChannels = await readProperty<string>('audio-out-params/channels', 'string');
  const outRate = await readProperty<number>('audio-out-params/samplerate', 'int64');
  const outFormat = await readProperty<string>('audio-out-params/format', 'string');
  const exclusive = await readProperty<boolean>('audio-exclusive', 'flag');
  // The device the sound goes to, for the cause behind the Path line (#25).
  const audioDevice = await Promise.all([getEquipment().catch(() => null), readAudioSettings()])
    .then(([equipment, settings]) => targetDevice(equipment, settings.deviceId))
    .catch(() => null);
  const ao = await readProperty<string>('current-ao', 'string');
  // What mpv is doing, not what was asked: the panel says only what is known.
  const audioDelay = await readProperty<number>('audio-delay', 'double');

  // ---- health ----
  const dropped = await readProperty<number>('frame-drop-count', 'int64');
  const decoderDropped = await readProperty<number>('decoder-frame-drop-count', 'int64');
  const avsync = await readProperty<number>('avsync', 'double');
  const cache = await readProperty<number>('demuxer-cache-duration', 'double');
  // Bytes a second the cache is being filled at: a share's real speed.
  const cacheSpeed = await readProperty<number>('cache-speed', 'int64');
  const delayed = await readProperty<number>('vo-delayed-frame-count', 'int64');
  const mistimed = await readProperty<number>('mistimed-frame-count', 'int64');
  const jitter = await readProperty<number>('vsync-jitter', 'double');
  const lateRow = describeLateFrames(delayed, mistimed, jitter);

  const passes = await readRenderPasses(displayFps);
  const dolbyVision = dolbyVisionProfile(
    trackDolbyVision,
    file?.dolby_vision?.profile,
    passes.mergedEl
  );

  /**
   * The rate frames actually reach the display.
   *
   * Deinterlacing changes it — one interlaced frame becomes two progressive
   * ones — so the container rate is the wrong input for the cadence on exactly
   * the old content the deinterlacer exists for. `estimated-vf-fps` is what
   * comes out of the filter chain.
   */
  const displayedFps =
    deinterlaceActive === true ? (actualFps ?? containerFps) : (containerFps ?? actualFps);

  // Both peak properties report 0 on SDR content rather than going absent, and
  // "0.00× SDR white" is worse than saying there is nothing to report.
  const hdrSource = isHdr(gamma);
  // A profile 7 film whose enhancement layer this mpv can merge: the one
  // kind of film the step-down ladder's first rung is for (stepDown.ts).
  const elFilm = dolbyVision === 7 && enhancementLayerSupported() !== false;
  const elSteppedDown = stepsInForce(currentStepDown().level, hdrSource, elFilm).some(
    (s) => s.elOnly
  );
  const peak = !hdrSource
    ? 'n/a, SDR source'
    : maxLuma !== null && maxLuma > 0
      ? `${maxLuma.toFixed(0)} nits`
      : sigPeak !== null && sigPeak > 0
        ? `${sigPeak.toFixed(2)}× SDR white`
        : `${DASH} not tagged in the file`;

  // Chroma is subsampled in essentially every consumer encode, so this scaler
  // runs on every file whatever the resolution. Worth stating plainly: it is
  // the reason "no processing" is never literally true, and `scaler-resizes-
  // only` neither does nor can suppress it.
  const chromaRow: StatRow = {
    label: 'Chroma upscaling',
    value: text(cscale),
    note:
      pixelFormat && /4?4[42]0|nv12|p010|yuv42/i.test(pixelFormat)
        ? 'subsampled source, so this runs on every frame regardless of resolution'
        : 'source is not subsampled',
  };

  const downmixed = Boolean(inChannels && outChannels && inChannels !== outChannels);
  // Not sent straight and not passed through: the sound server's (Linux).
  const viaServer = !exclusive && !outFormat?.startsWith('spdif-') ? soundServerOutput() : undefined;
  const serverOut = viaServer === undefined ? undefined : await viaServer;
  const outCount =
    serverOut === undefined
      ? null
      : await readProperty<number>('audio-out-params/channel-count', 'int64');

  const outExtra: OutputExtra = {};
  const check = await readOutputCheck({
    source: sourceW && sourceH ? { width: sourceW, height: sourceH } : null,
    drawn: videoW && videoH ? { width: videoW, height: videoH } : null,
    fps: displayedFps,
    displayHz: displayFps,
    hdrSource,
    sourceKnown: gamma !== null,
    dolbyVision,
    hdrOut: hdrOutcome({
      sourceGamma: gamma,
      targetGamma,
      sourcePeak: maxLuma,
      targetPeak,
      toneMapping,
      computePeak,
    }),
    codec: audioCodec,
    outFormat,
    layouts: { source: inChannels, out: outChannels },
  }, outExtra);

  // The picture's peak and average as mpv's renderer had them: measured, with
  // peak detection on, where the frame carries no scene metadata of its own.
  // Read only for the graphs, and only on HDR.
  const measured = hdrSource
    ? await Promise.all([
        readProperty<number>('video-out-params/max-pq-y', 'double'),
        readProperty<number>('video-out-params/avg-pq-y', 'double'),
      ])
    : [null, null];
  if (sample) {
    sample({
      videoBps: videoBitrate !== null && videoBitrate > 0 ? videoBitrate : null,
      audioBps: audioBitrate !== null && audioBitrate > 0 ? audioBitrate : null,
      hdr: gamma === null ? null : hdrSource,
      peakNits: pqNits(measured[0]),
      averageNits: pqNits(measured[1]),
      dvPeakNits: hdrSource ? pqNits(maxPqY) : null,
      hdr10PlusPeakNits: hdrSource && sceneMax !== null && sceneMax > 0 ? sceneMax : null,
      measuring: computePeak,
      screenPeak: outExtra.screenPeak ?? null,
      avsyncMs: avsync === null ? null : avsync * 1000,
      dropped: dropped === null && decoderDropped === null ? null : (dropped ?? 0) + (decoderDropped ?? 0),
      late: delayed === null && mistimed === null ? null : (delayed ?? 0) + (mistimed ?? 0),
      pos: await readProperty<number>('time-pos', 'double'),
      ...(await eventFacts({
        panelW,
        panelH,
        displayFps,
        targetGamma,
        ao,
        outChannels,
        outFormat,
        level: currentStepDown().level,
        stepLabel:
          stepsInForce(currentStepDown().level, hdrSource, elFilm).slice(-1)[0]?.label ?? '',
        cache,
        renderShare: renderShareOf(passes.rows),
      })),
    });
  }

  const groups: StatGroup[] = [
    ...(check ? [check] : []),
    {
      heading: 'Source',
      rows: [
        {
          label: 'Resolution',
          value: resolution(sourceW, sourceH),
          note: resolutionClass(sourceW, sourceH),
        },
        ...(stereo ? [{ label: '3D', ...stereo }] : []),
        {
          label: 'Video codec',
          value: text(videoFormat ?? videoCodec),
          note: videoCodec ?? undefined,
        },
        {
          label: 'Pixel format',
          value: text(pixelFormat),
          note: [
            bitDepth(pixelFormat),
            hwFormat && surfaceFormat ? `in a ${surfaceFormat} surface` : undefined,
          ]
            .filter(Boolean)
            .join(' · '),
        },
        {
          label: 'Frame rate',
          value: num(containerFps, 3, ' fps'),
          note:
            deinterlaceActive === true && actualFps !== null
              ? `${actualFps.toFixed(3)} fps reaching the display after deinterlacing`
              : actualFps === null
                ? undefined
                : `${actualFps.toFixed(3)} fps measured`,
        },
        { label: 'Video bitrate', value: bitrate(videoBitrate) },
        {
          label: 'Scan',
          value:
            interlaced === true
              ? deinterlaceActive === true
                ? 'interlaced, deinterlacing'
                : 'interlaced, NOT deinterlaced'
              : 'progressive',
          note:
            interlaced === true
              ? `deinterlace=${text(deinterlace)}`
              : 'nothing to weave; the deinterlacer never runs',
          warn: interlaced === true && deinterlaceActive !== true,
        },
      ],
    },
    displayGroup(
      displayFps,
      outW,
      outH,
      videoW,
      videoH,
      letterboxed,
      displayedFps,
      videoSync,
      {
        exact: outExtra.exactRate,
        measured: measuredFps,
        duration,
        audioSpeed,
        clock: await clockRead,
      },
      panelW && panelH ? { width: panelW, height: panelH } : null
    ),
    {
      heading: 'Rendering',
      rows: [
        {
          label: 'Path',
          value: `${text(vo)} · ${text(gpuApi)}`,
          note: 'vendor-neutral: identical on NVIDIA, AMD and Intel',
        },
        {
          label: 'Hardware decode',
          value: text(hwdec),
          note: hwdecNote(hwdec),
          warn: hwdec === 'no',
        },
        describeScaling(sourceW, sourceH, videoW, videoH, scale, dscale, resizesOnly),
        chromaRow,
        ...[describeStepDown(currentStepDown(), hdrSource, elFilm)].filter(
          (r): r is StatRow => r !== null
        ),
        // An absent value is itself the finding here, so it says so rather than
        // leaving a hole: "no section" and "no passes ran" look identical.
        ...(passes.unavailable
          ? [
              {
                label: 'Render passes',
                value: 'not reported by this VO',
                note: `${passes.unavailable}; the settings above are what was requested, not what ran`,
              },
            ]
          : []),
        {
          label: 'Debanding',
          value: deband ? 'on' : 'off',
          note: deband
            ? 'adds dithered noise across the frame, not in the master'
            : 'off on purpose: debanding alters the image to hide a source artifact',
          warn: deband === true,
        },
        { label: 'Dither', value: text(dither) },
      ],
    },
    {
      heading: 'Colour',
      rows: [
        ...(outExtra.cable ? [outExtra.cable] : []),
        describeHdr(
          {
            sourceGamma: gamma,
            targetGamma,
            sourcePeak: maxLuma,
            targetPeak,
            toneMapping,
            computePeak,
          },
          capabilitiesNow()?.system
        ),
        // A file labelled Dolby Vision with no RPU in it: the row below
        // ("none in the file") says what it is; this one would say its
        // metadata was applied.
        ...[
          file?.dolby_vision?.metadata?.rpus === 0
            ? null
            : describeDolbyVision(dolbyVision, {
                merged: passes.mergedEl,
                supported: enhancementLayerSupported(),
                steppedDown: elSteppedDown,
              }),
        ].filter((r): r is StatRow => r !== null),
        ...describeFileMetadata(file),
        ...[describeDynamicToneMapping(passes.toneMapFrom, maxPqY, sceneMax)].filter(
          (r): r is StatRow => r !== null
        ),
        ...(hdrSource
          ? describeSceneLight({
              l1Max: maxPqY,
              l1Avg: avgPqY,
              sceneRgb: sceneMaxRgb,
              sceneAvg,
              measuredMax: measured[0],
              measuredAvg: measured[1],
              measuring: computePeak,
            })
          : []),
        { label: 'Transfer', value: text(gamma) },
        {
          label: 'Primaries',
          value: text(primaries),
          note:
            primaries && targetPrimaries && primaries !== targetPrimaries
              ? `converted to ${targetPrimaries} for the display`
              : undefined,
        },
        { label: 'Matrix', value: text(colormatrix) },
        { label: 'Levels', value: text(levels) },
        { label: 'Chroma siting', value: text(chromaLocation) },
        // On HDR, the whole static set (range, MaxCLL, MaxFALL); the peak
        // alone where only `sig-peak` answers or the film is SDR.
        ...(hdrSource && (maxLuma ?? 0) > 0
          ? describeLightLevels(minLuma, maxLuma, maxCll, maxFall)
          : [{ label: 'Mastering peak', value: peak }]),
        {
          label: 'Target',
          value:
            targetGamma || targetPrimaries
              ? `${text(targetPrimaries)} · ${text(targetGamma)}${
                  isHdr(targetGamma) && targetPeak ? ` · ${targetPeak.toFixed(0)} nits` : ''
                }`
              : DASH,
          note: targetGamma || targetPrimaries ? undefined : 'mpv has not reported its output yet',
        },
        {
          label: 'Colour-space hint',
          value: `${text(colorspaceHint)} · ${text(colorspaceHintMode)}`,
          note:
            colorspaceHintMode === 'source'
              ? "an HDR display gets the video's own metadata"
              : colorspaceHintMode === 'target'
                ? `HDR is adapted to the peak ${screenOwner(capabilitiesNow()?.system)} reports before it is sent`
                : undefined,
        },
      ],
    },
    {
      heading: 'Audio',
      rows: [
        ...trackRows(),
        { label: 'Codec', value: text(audioCodec) },
        { label: 'Bitrate', value: bitrate(audioBitrate) },
        {
          label: 'Source',
          value: `${text(inChannels)} · ${num(inRate, 0, ' Hz')} · ${text(inFormat)}`,
        },
        {
          label: 'To device',
          value: `${text(outChannels)} · ${num(outRate, 0, ' Hz')} · ${text(outFormat)}`,
          note:
            serverOut !== undefined
              ? 'what Skrin hands the sound server; it plays it to its own output (below)'
              : downmixed
                ? 'channels differ from the source: the layout is being remapped or downmixed'
                : 'matches the source layout',
          warn: downmixed,
        },
        ...(serverOut === undefined ? [] : [speakersRow(serverOut, outCount)]),
        describeAudioPath(
          outFormat,
          exclusive,
          capabilitiesNow()?.system,
          passesThrough(audioCodec, spdifHeldForSpeed() ?? ''),
          audioDevice,
          audioCodec
        ),
        { label: 'Output', value: text(ao) },
        {
          label: 'Delay',
          value:
            audioDelay === null
              ? '—'
              : `${describeDelay(Math.round(audioDelay * 1000))}${
                  audioDelay !== 0 ? ' for this device' : ''
                }`,
        },
        levellingRow(),
        subTimingRow(),
      ],
    },
    {
      heading: 'Health',
      rows: [
        startRow(),
        ...(drawingRow ? [drawingRow] : []),
        {
          label: 'Dropped frames',
          value: `${dropped ?? 0} output · ${decoderDropped ?? 0} decoder`,
          note:
            (dropped ?? 0) + (decoderDropped ?? 0) > 0
              ? 'anything above zero is worth chasing'
              : undefined,
          warn: (dropped ?? 0) + (decoderDropped ?? 0) > 0,
        },
        ...(lateRow ? [lateRow] : []),
        describeQueues(renderShareOf(passes.rows)),
        { label: 'A/V sync', value: num(avsync, 3, ' s') },
        {
          label: 'Demuxer cache',
          value: cacheSpeed
            ? `${num(cache, 1, ' s')} · reading ${bitrate(cacheSpeed * 8)}`
            : num(cache, 1, ' s'),
          note: 'how far ahead the file is read; low values over SMB mean the share is the limit',
        },
      ],
    },
  ];

  // Last, because it is the longest section and the one you scroll to
  // deliberately. Absent entirely on a build that does not expose it, rather
  // than present and empty.
  if (system) groups.push(system);
  if (passes.rows.length > 0) {
    groups.push({ heading: 'Render passes (last frame)', rows: passes.rows, wideLabels: true });
  }

  return groups;
}

/** The tracks playing, and why they are the ones (trackChoice.ts). */
export function trackRows(): StatRow[] {
  const { audio, sub } = trackReasons();
  const rows: StatRow[] = [];
  if (audio) rows.push({ label: 'Sound track', value: audio.track, why: audio.why });
  if (sub) rows.push({ label: 'Subtitles', value: sub.track, why: sub.why });
  return rows;
}

/**
 * The subtitle timing kept for this file (subDelay.ts), and its speed where
 * "Fix timing automatically" found one — a speed is only ever found, never
 * set by hand.
 */
function subTimingRow(): StatRow {
  const { ms, speed } = appliedSubDelay();
  const speedNote =
    speed === 1
      ? ''
      : ` · ${speed > 1 ? 'slowed' : 'sped up'} ×${speed.toFixed(4)} (found automatically)`;
  return { label: 'Subtitle timing', value: `${describeSubDelay(ms)}${speedNote}` };
}
