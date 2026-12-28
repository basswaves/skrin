/**
 * Every mpv property Skrin reads or changes, with the format it is read in.
 * engine.ts takes names only from here, so a misspelt name does not compile:
 * mpv answers a name it does not have with nothing, exactly as it answers one
 * with no value yet (docs/GOTCHAS.md, "The stats panel's HDR row asked for a
 * property that does not exist"). The self-test checks this list against the
 * real mpv's `property-list`, and engine.ts notes in app.log once per run any
 * name this mpv lacks.
 *
 * `N` stands for a list index (`track-list/N/type` is `track-list/3/type`).
 * Scalar formats only: the `node` format takes the process down (GOTCHAS).
 * Every change goes through mpv's `set` command as text (engine.ts `mpvSet`),
 * which also works for the choice-style `sid` and `aid`.
 *
 * `olderMpv`: a property an older mpv (some Linux systems) may not have, and
 * why that is fine; the self-test accepts it missing.
 */

export type ScalarFormat = 'string' | 'int64' | 'double' | 'flag';

/** What mpv answers in each format: the format asked for decides the type. */
export interface ScalarValue {
  string: string;
  int64: number;
  double: number;
  flag: boolean;
}

interface Entry {
  /** Readable, in this format. */
  read?: ScalarFormat;
  /** Changed by Skrin. */
  set?: true;
  /** May be missing on an older mpv, and why that is fine. */
  olderMpv?: string;
}

export const MPV_PROPERTIES = {
  af: { set: true },
  /** Choice-style (auto / no / a number): never read; the track list's `selected` says which. */
  aid: { set: true },
  'audio-bitrate': { read: 'int64' },
  'audio-channels': { set: true },
  'audio-codec-name': { read: 'string' },
  'audio-delay': { read: 'double', set: true },
  'audio-device': { read: 'string', set: true },
  'audio-device-list/N/description': { read: 'string' },
  'audio-device-list/N/name': { read: 'string' },
  'audio-device-list/count': { read: 'int64' },
  'audio-exclusive': { read: 'flag', set: true },
  'audio-out-params/channel-count': { read: 'int64' },
  'audio-out-params/channels': { read: 'string' },
  'audio-out-params/format': { read: 'string' },
  'audio-out-params/samplerate': { read: 'int64' },
  'audio-params/channel-count': { read: 'int64' },
  'audio-params/channels': { read: 'string' },
  'audio-params/format': { read: 'string' },
  'audio-params/samplerate': { read: 'int64' },
  'audio-pts': { read: 'double' },
  'audio-spdif': { read: 'string', set: true },
  'audio-speed-correction': { read: 'double' },
  avsync: { read: 'double' },
  background: { set: true },
  'background-color': {
    set: true,
    olderMpv:
      'Newer than mpv 0.37; an older one keeps its own black, and the refused option is logged (engine.ts).',
  },
  'bluray-device': { set: true },
  'cache-buffering-state': { read: 'int64' },
  'cache-speed': { read: 'int64' },
  'chapter-list/N/time': { read: 'double' },
  'chapter-list/N/title': { read: 'string' },
  chapters: { read: 'int64' },
  'container-fps': { read: 'double' },
  'core-idle': { read: 'flag' },
  'correct-downscaling': { set: true },
  cscale: { read: 'string', set: true },
  'current-ao': { read: 'string' },
  'current-tracks/audio/ff-index': { read: 'int64' },
  'current-tracks/audio/src-id': { read: 'int64' },
  'current-tracks/video/dolby-vision-profile': { read: 'int64' },
  'current-vo': { read: 'string' },
  'cursor-autohide': { set: true },
  deband: { read: 'flag' },
  'decoder-frame-drop-count': { read: 'int64' },
  'decoder-list': { read: 'string' },
  deinterlace: { read: 'string', set: true },
  'deinterlace-active': {
    read: 'flag',
    olderMpv: 'Newer than mpv 0.37; the panel says not known.',
  },
  'demuxer-cache-duration': { read: 'double' },
  'demuxer-cache-state': { read: 'string' },
  /** no / yes / auto; off for the moment it takes to line up the sound (stuckSwitch.ts). */
  'demuxer-seekable-cache': { read: 'string', set: true },
  'display-fps': { read: 'double' },
  'display-fps-override': { read: 'double', set: true },
  'display-height': { read: 'int64' },
  'display-names': { read: 'string' },
  'display-width': { read: 'int64' },
  'dither-depth': { read: 'string' },
  dscale: { read: 'string' },
  duration: { read: 'double' },
  'eof-reached': { read: 'flag' },
  'estimated-display-fps': { read: 'double' },
  'estimated-vf-fps': { read: 'double' },
  filename: { read: 'string' },
  'frame-drop-count': { read: 'int64' },
  fullscreen: { read: 'flag', set: true },
  'gamut-mapping-mode': { set: true },
  'gpu-api': { read: 'string' },
  /** yes / no / auto, so read as text. */
  'hdr-compute-peak': { read: 'string', set: true },
  'hdr-peak-percentile': { set: true },
  'hwdec-current': { read: 'string' },
  'idle-active': { read: 'flag' },
  'linear-downscaling': { set: true },
  'mistimed-frame-count': { read: 'int64' },
  'mpv-version': { read: 'string' },
  mute: { set: true },
  'osd-dimensions/h': { read: 'int64' },
  'osd-dimensions/mb': { read: 'int64' },
  'osd-dimensions/ml': { read: 'int64' },
  'osd-dimensions/mr': { read: 'int64' },
  'osd-dimensions/mt': { read: 'int64' },
  'osd-dimensions/w': { read: 'int64' },
  'osd-height': { read: 'int64' },
  'osd-width': { read: 'int64' },
  path: { read: 'string' },
  pause: { read: 'flag', set: true },
  'paused-for-cache': { read: 'flag' },
  /** 0 when what plays is the load last sent, -1 when it is not (openedFile.ts). */
  'playlist-playing-pos': { read: 'int64' },
  /** Every top-level name this mpv has, comma-separated (startup check, self-test). */
  'property-list': { read: 'string' },
  scale: { read: 'string' },
  'scaler-resizes-only': { read: 'flag' },
  'secondary-sid': { set: true },
  'secondary-sub-text': { read: 'string' },
  'secondary-sub-visibility': { set: true },
  seeking: { read: 'flag' },
  /** Choice-style (auto / no / a number): never read; the track list's `selected` says which. */
  sid: { set: true },
  speed: { read: 'double', set: true },
  'sub-back-color': { read: 'string', set: true },
  'sub-border-color': { read: 'string', set: true },
  'sub-border-size': { read: 'string', set: true },
  'sub-border-style': {
    read: 'string',
    set: true,
    olderMpv:
      'Newer than mpv 0.37; the subtitle box is skipped there, said in app.log (subtitleStyle.ts).',
  },
  'sub-color': { read: 'string', set: true },
  'sub-delay': { set: true },
  'sub-pos': { read: 'double', set: true },
  'sub-scale': { set: true },
  'sub-shadow-offset': { read: 'string', set: true },
  'sub-speed': { set: true },
  'sub-text': { read: 'string' },
  'sub-visibility': { read: 'flag', set: true },
  'target-colorspace-hint': { read: 'string', set: true },
  'target-colorspace-hint-mode': {
    read: 'string',
    set: true,
    olderMpv: 'Newer than mpv 0.37; the refused option is logged and the hint keeps its default.',
  },
  /** Carries a key pressed on mpv's own window (mpvKeys.ts). */
  'term-status-msg': { read: 'string', set: true },
  'time-pos': { read: 'double' },
  'tone-mapping': { read: 'string', set: true },
  'track-list/N/codec': { read: 'string' },
  'track-list/N/albumart': { read: 'flag' },
  'track-list/N/codec-profile': { read: 'string' },
  'track-list/N/default': { read: 'flag' },
  'track-list/N/demux-channel-count': { read: 'int64' },
  'track-list/N/demux-channels': { read: 'string' },
  'track-list/N/external': { read: 'flag' },
  'track-list/N/external-filename': { read: 'string' },
  'track-list/N/forced': { read: 'flag' },
  'track-list/N/hearing-impaired': { read: 'flag' },
  'track-list/N/id': { read: 'int64' },
  'track-list/N/lang': { read: 'string' },
  'track-list/N/selected': { read: 'flag' },
  'track-list/N/src-id': { read: 'int64' },
  'track-list/N/title': { read: 'string' },
  'track-list/N/type': { read: 'string' },
  'track-list/N/visual-impaired': { read: 'flag' },
  'track-list/count': { read: 'int64' },
  'user-data/kinema/mouse': { read: 'string' },
  'user-data/kinema/pad': { read: 'string' },
  vf: { set: true },
  'video-aspect-override': { set: true },
  'video-bitrate': { read: 'int64' },
  'video-codec': { read: 'string' },
  'video-crop': { set: true },
  'video-format': { read: 'string' },
  'video-frame-info/interlaced': { read: 'flag' },
  'video-out-params/aspect': { read: 'double' },
  'video-out-params/avg-pq-y': { read: 'double' },
  'video-out-params/max-pq-y': { read: 'double' },
  'video-params/avg-pq-y': { read: 'double' },
  'video-params/chroma-location': { read: 'string' },
  'video-params/colorlevels': { read: 'string' },
  'video-params/colormatrix': { read: 'string' },
  'video-params/gamma': { read: 'string' },
  'video-params/h': { read: 'int64' },
  /** The frame format under hardware decode; read it with pixelFormatOf() (engine.ts). */
  'video-params/hw-pixelformat': { read: 'string' },
  'video-params/max-cll': { read: 'double' },
  'video-params/max-fall': { read: 'double' },
  /** Reads 0 on SDR rather than going absent: read it with peakOf() (engine.ts). */
  'video-params/max-luma': { read: 'double' },
  'video-params/max-pq-y': { read: 'double' },
  'video-params/min-luma': { read: 'double' },
  /** The surface type under hardware decode (d3d11); read it with pixelFormatOf() (engine.ts). */
  'video-params/pixelformat': { read: 'string' },
  'video-params/primaries': { read: 'string' },
  'video-params/scene-avg': { read: 'double' },
  'video-params/scene-max-b': { read: 'double' },
  'video-params/scene-max-g': { read: 'double' },
  'video-params/scene-max-r': { read: 'double' },
  /** Reads 0 on SDR rather than going absent: read it with peakOf() (engine.ts). */
  'video-params/sig-peak': { read: 'double' },
  'video-params/w': { read: 'int64' },
  'video-sync': { read: 'string', set: true },
  'video-target-params/gamma': {
    read: 'string',
    olderMpv: 'Newer than mpv 0.37; the HDR row says not known.',
  },
  /** Reads 0 when not known rather than going absent: read it with peakOf() (engine.ts). */
  'video-target-params/max-luma': {
    read: 'double',
    olderMpv: 'Newer than mpv 0.37; the HDR row says not known.',
  },
  'video-target-params/primaries': {
    read: 'string',
    olderMpv: 'Newer than mpv 0.37; the HDR row says not known.',
  },
  'vo-delayed-frame-count': { read: 'int64' },
  /** Whole only, as text (mpv prints its JSON); it has no sub-paths. */
  'vo-passes': { read: 'string' },
  volume: { set: true },
  'vsync-jitter': { read: 'double' },
  'window-dragging': { set: true },
  'window-maximized': { set: true },
} as const satisfies Record<string, Entry>;

type Catalogued = keyof typeof MPV_PROPERTIES;
type Spec<K extends Catalogued> = (typeof MPV_PROPERTIES)[K];

/** A catalogued name as it is written at a call: `N` becomes the index. */
type Written<K extends string> = K extends `${infer A}/N/${infer B}` ? `${A}/${number}/${B}` : K;
/** Back from a written name to its catalogue entry. */
type EntryOf<W extends string> = W extends `${infer A}/${number}/${infer B}`
  ? `${A}/N/${B}` & Catalogued
  : W & Catalogued;

/** A property Skrin may read. */
export type MpvReadable = {
  [K in Catalogued]: Spec<K> extends { read: ScalarFormat } ? Written<K> : never;
}[Catalogued];

/** A property Skrin may change. */
export type MpvSettable = {
  [K in Catalogued]: Spec<K> extends { set: true } ? Written<K> : never;
}[Catalogued];

/** The format a readable property is read in. */
export type FormatOf<W extends MpvReadable> =
  Spec<EntryOf<W>> extends { read: infer F extends ScalarFormat } ? F : never;

/** What reading a property gives, when mpv has a value. */
export type ValueOf<W extends MpvReadable> = ScalarValue[FormatOf<W>];

/** The catalogue entry's name for a written name: indexes back to `N`. */
export const entryName = (written: string): string => written.replace(/\/\d+\//g, '/N/');

/** The format to read a written name in; undefined when it is not catalogued as readable. */
export function formatOf(written: string): ScalarFormat | undefined {
  const entry = (MPV_PROPERTIES as Record<string, Entry>)[entryName(written)];
  return entry?.read;
}

/** Whether a name, as written at a call, is in the catalogue at all. */
export const isCatalogued = (written: string): boolean => entryName(written) in MPV_PROPERTIES;

/** The top-level name mpv's `property-list` carries for a catalogued one. */
export const topLevel = (name: string): string => name.split('/')[0];

/**
 * The catalogued names this mpv does not have, from its `property-list`
 * (comma-separated): the ones it may lack (`olderMpv`) apart from the rest.
 */
export function missingFrom(propertyList: string): { missing: string[]; olderMpv: string[] } {
  const has = new Set(propertyList.split(','));
  const missing: string[] = [];
  const olderMpv: string[] = [];
  for (const [name, entry] of Object.entries(MPV_PROPERTIES as Record<string, Entry>)) {
    if (has.has(topLevel(name))) continue;
    (entry.olderMpv ? olderMpv : missing).push(name);
  }
  return { missing, olderMpv };
}

/** mpv's text for a value Skrin sets: flags as yes/no, numbers as written. */
export const asMpvText = (value: string | number | boolean): string =>
  typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value);

/** The top-level properties with catalogued parts under them, for the self-test to read whole. */
export const partParents = (): string[] => [
  ...new Set(
    Object.keys(MPV_PROPERTIES)
      .filter((n) => n.includes('/'))
      .map(topLevel)
  ),
];

/**
 * The catalogued parts (`video-params/max-pq-y`, `track-list/N/lang`) not in
 * what mpv printed for their top-level property just now: each parent read
 * whole as text, which mpv prints as JSON (as `vo-passes` is read, GOTCHAS).
 * Which parts are there depends on the film (the HDR ones on HDR films), so
 * this is a list for the report, never a failure. An index stands for any
 * element of the list; `count` is mpv's own for every list.
 */
export function partsNotSeen(parents: Record<string, string | null>): string[] {
  const notSeen: string[] = [];
  for (const name of Object.keys(MPV_PROPERTIES)) {
    if (!name.includes('/')) continue;
    const [top, ...path] = name.split('/');
    let json: unknown;
    try {
      json = JSON.parse(parents[top] ?? 'null');
    } catch {
      json = null;
    }
    if (!has(json, path)) notSeen.push(name);
  }
  return notSeen;
}

function has(value: unknown, path: string[]): boolean {
  if (path.length === 0) return true;
  const [key, ...rest] = path;
  if (Array.isArray(value)) {
    if (key === 'count') return rest.length === 0;
    if (key === 'N') return value.some((v) => has(v, rest));
    return false;
  }
  if (value === null || typeof value !== 'object' || !(key in value)) return false;
  return has((value as Record<string, unknown>)[key], rest);
}
