/**
 * The wide stats panel's layout (notes: STATS-PANEL.md), worked out from the
 * rows `readPlaybackStats` returns, so the facts are read once and laid out
 * here: a sentence anyone can read, the five output checks as one band, four
 * columns of the facts people look at together, and tabs by question ("why
 * does it stutter?") with every group under All. Pure, so it is tested
 * without a player.
 */
import type { SpeakerFacts, StatGroup, StatRow } from './stats';
import { whyName } from './statsShown';

/**
 * The open tab's number pressed again where the tab scrolls (All): a page
 * down, and from the end back to the top (StatsPanel.tsx). Beside the film
 * the arrows seek, so this is a keyboard's and a remote's way down the tab.
 */
export const STATS_PAGE_EVENT = 'skrin-stats-page';

export type TabId = 'overview' | 'smooth' | 'picture' | 'dv' | 'sound' | 'objects' | 'network' | 'all';

export interface Tab {
  id: TabId;
  name: string;
  /** The groups it shows; Overview has columns instead. */
  groups: StatGroup[];
  /** Which of the panel's graphs it shows under them. */
  graph?: 'bitrate' | 'brightness' | 'timing';
}

export interface Column {
  heading: string;
  rows: StatRow[];
}

export interface Verdict {
  state: 'ok' | 'warn' | 'bad';
  text: string;
  detail: string | null;
}

export interface PanelView {
  verdict: Verdict;
  band: StatRow[];
  speakers: SpeakerFacts | null;
  columns: Column[];
  tabs: Tab[];
}

/** How long a fresh drop keeps the light red. */
export const DROP_RED_SECONDS = 10;

const find = (groups: StatGroup[], heading: string) => groups.find((g) => g.heading === heading);

/** The first row with this label in any group. */
function row(groups: StatGroup[], label: string): StatRow | undefined {
  for (const g of groups) {
    const r = g.rows.find((x) => x.label === label);
    if (r) return r;
  }
  return undefined;
}

function pick(groups: StatGroup[], labels: string[], max = 6): StatRow[] {
  return labels
    .map((l) => row(groups, l))
    .filter((r): r is StatRow => r !== undefined)
    .slice(0, max);
}

/** Frames dropped so far, output and decoder, from the Health row ("3 output · 1 decoder"). */
export function droppedSoFar(groups: StatGroup[]): number {
  const value = row(groups, 'Dropped frames')?.value ?? '';
  return [...value.matchAll(/(\d+)/g)].reduce((sum, m) => sum + Number(m[1]), 0);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * One sentence for someone who has never read a stats panel: does it play
 * without drops and smoothly, and how many things differ from how the film was made. A fresh
 * drop turns it red and says when; older drops stay counted in amber.
 */
export function verdictOf(
  band: StatRow[],
  dropped: number,
  /** Seconds since the drop count last rose; null if it has not this opening. */
  lastDropAgo: number | null,
  /** Why the newest drop happened, if anything was seen ("seek"); statsGraph.ts `causeOf`. */
  lastDrop: string | null = null
): Verdict {
  if (band.length === 0) return { state: 'ok', text: 'Reading…', detail: null };
  const differ = band.filter((r) => r.state && r.state !== 'ok').length;
  const changeable = band.some((r) => r.state === 'warn');
  const differs =
    differ === 0
      ? null
      : `${plural(differ, 'thing differs', 'things differ')} from how the film was made.`;
  if (lastDropAgo !== null && lastDropAgo < DROP_RED_SECONDS) {
    return {
      state: 'bad',
      text: `Frames dropped ${Math.max(0, Math.round(lastDropAgo))} s ago.`,
      detail: lastDrop
        ? `Cause: ${lastDrop}.`
        : `${plural(dropped, 'frame', 'frames')} so far. Smoothness says more.`,
    };
  }
  if (dropped > 0) {
    return {
      state: 'warn',
      text: `${plural(dropped, 'frame', 'frames')} dropped so far.`,
      detail: differs,
    };
  }
  if (differ === 0) return { state: 'ok', text: 'Playing as the film was made.', detail: null };
  // Smooth is a claim about motion, which no dropped frame does not prove: a
  // screen whose rate does not fit the video judders without dropping one.
  const smooth = band.find((r) => r.label === 'Motion')?.state === 'ok';
  return {
    state: changeable ? 'warn' : 'ok',
    text: smooth ? 'Playing smoothly.' : 'No frames dropped.',
    detail: differs,
  };
}

const isHdr = (groups: StatGroup[]) => /^(pq|hlg|st2084|arib-std-b67)$/i.test(row(groups, 'Transfer')?.value ?? '');

/** The four columns of the Overview: what people look at together. */
export function overviewColumns(groups: StatGroup[]): Column[] {
  const columns: Column[] = [
    {
      heading: 'Picture',
      rows: pick(groups, ['Resolution', '3D', 'Video codec', 'Pixel format', 'Frame rate', 'Video bitrate', 'Hardware decode']),
    },
    {
      heading: 'Sound',
      rows: pick(groups, ['Sound track', 'Codec', 'Source', 'To device', 'Speakers get', 'Path', 'Bitrate']),
    },
    {
      heading: 'Screen & timing',
      rows: pick(groups, ['Refresh', 'Cadence', 'Frame drift', 'Dropped frames', 'Late frames', 'A/V sync']),
    },
  ];
  const colour = find(groups, 'Colour');
  if (isHdr(groups) && colour) {
    const skip = new Set(['Matrix', 'Levels', 'Chroma siting', 'Colour-space hint', 'Target']);
    // The frame's own light levels come and go with the scene: on the
    // Picture & HDR tab, so the Overview's column never changes length.
    const scene = (label: string) => label.startsWith('Scene light') || label === 'Picture now';
    columns.push({
      heading: 'HDR',
      rows: colour.rows.filter((r) => !skip.has(r.label) && !scene(r.label)).slice(0, 6),
    });
  } else {
    columns.push({
      heading: 'Rendering',
      rows: pick(groups, ['Luma scaling', 'Chroma upscaling', 'Debanding', 'Dither', 'Transfer', 'Primaries']),
    });
  }
  // Two rows of the Audio group share the label Path with Rendering's: the
  // sound column wants the sound's own.
  const audio = find(groups, 'Audio');
  const soundPath = audio?.rows.find((r) => r.label === 'Path');
  if (soundPath) {
    columns[1].rows = columns[1].rows.map((r) => (r.label === 'Path' ? soundPath : r));
  }
  return columns.filter((c) => c.rows.length > 0);
}

/** The tabs, by question. A group no tab names is still under All. */
export function tabsOf(groups: StatGroup[]): Tab[] {
  const g = (...headings: string[]) =>
    headings.map((h) => find(groups, h)).filter((x): x is StatGroup => x !== undefined);
  const network: StatRow[] = pick(groups, ['Demuxer cache', 'Video bitrate', 'Bitrate', 'Start'], 4);
  const tabs: Tab[] = [
    { id: 'overview', name: 'Overview', groups: [] },
    // The render-pass list (a sentence a pass) is under All only: on
    // Smoothness it alone made the tab scroll (2026-11-28).
    { id: 'smooth', name: 'Smoothness', groups: g('Display', 'Health', 'System', 'Rendering'), graph: 'timing' },
    { id: 'picture', name: 'Picture & HDR', groups: g('Source', 'Colour'), graph: 'brightness' },
    // Read from the file while open (useDvLive.ts): there only on a Dolby
    // Vision or HDR10+ film, named for the first of the two it has.
    ...(hasDolbyVision(groups) || hasHdr10Plus(groups)
      ? [{ id: 'dv' as const, name: hasDolbyVision(groups) ? 'Dolby Vision' : 'HDR10+', groups: [] }]
      : []),
    { id: 'sound', name: 'Sound', groups: g('Audio') },
    // Drawn, not rows (SoundObjects.tsx): there only where they can be read.
    ...(hasSoundObjects(groups) ? [{ id: 'objects' as const, name: 'Sound objects', groups: [] }] : []),
    {
      id: 'network',
      name: 'Network',
      groups: network.length > 0 ? [{ heading: 'Reading the file', rows: network }] : [],
      graph: 'bitrate',
    },
    { id: 'all', name: 'All', groups },
  ];
  return tabs.filter((t) => t.id === 'overview' || t.id === 'objects' || t.id === 'dv' || t.groups.length > 0);
}

/**
 * The tabs in the order they were first shown while the panel is open: a tab
 * that appears later (Sound objects, once the sound is read; Dolby Vision)
 * goes last, so the numbers a person has learned or is about to press do not
 * move under them (round 17 Found). Pure: `seen` is what was shown before.
 */
export function inShownOrder(tabs: Tab[], seen: readonly TabId[]): Tab[] {
  const known = seen.filter((id) => tabs.some((t) => t.id === id));
  const rank = (t: Tab) => {
    const at = known.indexOf(t.id);
    return at >= 0 ? at : known.length;
  };
  // Sorting is stable: the newcomers keep their usual order among themselves.
  return tabs.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i).map((x) => x.t);
}

/** The order shown since the panel opened (see inShownOrder); empty while closed. */
let shownTabs: TabId[] = [];

/** `tabsOf`, in the order already shown to the person. */
export function tabsInView(groups: StatGroup[]): Tab[] {
  const tabs = inShownOrder(tabsOf(groups), shownTabs);
  shownTabs = tabs.map((t) => t.id);
  return tabs;
}

/** The panel closed: the next one opens in the usual order. */
export function forgetShownTabs(): void {
  shownTabs = [];
}

/** Whether the film has HDR10+, as the file's probe says (dolbyVision.ts, `describeFileMetadata`). */
export function hasHdr10Plus(groups: StatGroup[]): boolean {
  return row(groups, 'HDR10+ brightness') !== undefined;
}

/** Whether the film is Dolby Vision, as the Colour group's row says (dolbyVision.ts). */
export function hasDolbyVision(groups: StatGroup[]): boolean {
  return /^profile \d/.test(row(groups, 'Dolby Vision')?.value ?? '');
}

/**
 * Whether the playing track could carry objects or heights Skrin can read:
 * Dolby TrueHD or Dolby Digital Plus (Atmos), DTS (DTS:X, and Auro-3D in
 * DTS-HD MA), or 24-bit PCM (Auro-3D) — the formats sound_objects.rs and
 * dts_audio.rs read. Any such track, not only one named so: mpv often does
 * not say Atmos (a UHD remux, 2026-11-28), so the file itself answers, in the tab.
 */
export function hasSoundObjects(groups: StatGroup[]): boolean {
  return /^(truehd|eac3|dts|pcm_s24le|pcm_s24be|pcm_s32le|pcm_bluray)$/i.test(row(groups, 'Codec')?.value ?? '');
}

export function panelView(
  groups: StatGroup[],
  lastDropAgo: number | null,
  lastDrop: string | null = null
): PanelView {
  const band = find(groups, 'Output check')?.rows ?? [];
  return {
    verdict: verdictOf(band, droppedSoFar(groups), lastDropAgo, lastDrop),
    band,
    speakers: band.find((r) => r.speakers)?.speakers ?? null,
    columns: overviewColumns(groups),
    tabs: tabsInView(groups),
  };
}

/**
 * What a focused or pointed-at part of the panel says underneath: a check's
 * reason and fix, or the Why lines and warnings of a column's rows.
 */
export function whyOf(rows: StatRow[], group?: string): string | null {
  const lines = rows
    .map((r) => {
      const said = r.why ?? (r.warn ? r.note : undefined);
      return said ? `${whyName(r, group)}: ${said}` : null;
    })
    .filter((x): x is string => x !== null);
  return lines.length > 0 ? lines.join(' · ') : null;
}

/** What the line under a tab's body says for one row: its note, then why. */
export function rowWhy(row: StatRow, group?: string): string | null {
  const parts = [row.note, row.why].filter((x): x is string => Boolean(x));
  return parts.length > 0 ? `${whyName(row, group)}: ${parts.join('. ')}` : null;
}

/**
 * mpv's named channel layouts as speaker positions (mpv's chmap names; the
 * ones with heights since FFmpeg 6). The names are FFmpeg's: FLC/FRC between
 * the front three, WL/WR wide, T… above the listener, TC straight overhead
 * (Auro-3D's "voice of god").
 */
export const SPEAKER_LAYOUTS: Record<string, string[]> = {
  mono: ['C'],
  stereo: ['FL', 'FR'],
  '2.1': ['FL', 'FR', 'LFE'],
  '3.0': ['FL', 'FR', 'C'],
  '3.0(back)': ['FL', 'FR', 'BC'],
  '3.1': ['FL', 'FR', 'C', 'LFE'],
  '4.0': ['FL', 'FR', 'C', 'BC'],
  quad: ['FL', 'FR', 'BL', 'BR'],
  'quad(side)': ['FL', 'FR', 'SL', 'SR'],
  '4.1': ['FL', 'FR', 'C', 'LFE', 'BC'],
  '5.0': ['FL', 'FR', 'C', 'BL', 'BR'],
  '5.0(side)': ['FL', 'FR', 'C', 'SL', 'SR'],
  '5.1': ['FL', 'FR', 'C', 'LFE', 'BL', 'BR'],
  '5.1(side)': ['FL', 'FR', 'C', 'LFE', 'SL', 'SR'],
  '6.0': ['FL', 'FR', 'C', 'BC', 'SL', 'SR'],
  hexagonal: ['FL', 'FR', 'C', 'BL', 'BR', 'BC'],
  '6.1': ['FL', 'FR', 'C', 'LFE', 'BC', 'SL', 'SR'],
  '6.1(back)': ['FL', 'FR', 'C', 'LFE', 'BL', 'BR', 'BC'],
  '7.0': ['FL', 'FR', 'C', 'BL', 'BR', 'SL', 'SR'],
  '7.1': ['FL', 'FR', 'C', 'LFE', 'BL', 'BR', 'SL', 'SR'],
  '7.1(wide)': ['FL', 'FR', 'C', 'LFE', 'BL', 'BR', 'FLC', 'FRC'],
  '7.1(wide-side)': ['FL', 'FR', 'C', 'LFE', 'FLC', 'FRC', 'SL', 'SR'],
  octagonal: ['FL', 'FR', 'C', 'BL', 'BR', 'BC', 'SL', 'SR'],
  '5.1.2': ['FL', 'FR', 'C', 'LFE', 'SL', 'SR', 'TFL', 'TFR'],
  '5.1.4': ['FL', 'FR', 'C', 'LFE', 'SL', 'SR', 'TFL', 'TFR', 'TBL', 'TBR'],
  '7.1.2': ['FL', 'FR', 'C', 'LFE', 'BL', 'BR', 'SL', 'SR', 'TFL', 'TFR'],
  '7.1.4': ['FL', 'FR', 'C', 'LFE', 'BL', 'BR', 'SL', 'SR', 'TFL', 'TFR', 'TBL', 'TBR'],
  '9.1.4': ['FL', 'FR', 'C', 'LFE', 'BL', 'BR', 'SL', 'SR', 'WL', 'WR', 'TFL', 'TFR', 'TBL', 'TBR'],
  '9.1.6': ['FL', 'FR', 'C', 'LFE', 'BL', 'BR', 'SL', 'SR', 'WL', 'WR', 'TFL', 'TFR', 'TBL', 'TBR', 'TSL', 'TSR'],
};

/** mpv's speaker ids (its explicit lists, "fl-fr-fc-lfe-tc") to FFmpeg's position names. */
const SPEAKER_IDS: Record<string, string> = {
  fl: 'FL', fr: 'FR', fc: 'C', lfe: 'LFE', bl: 'BL', br: 'BR', flc: 'FLC', frc: 'FRC',
  bc: 'BC', sl: 'SL', sr: 'SR', tc: 'TC', tfl: 'TFL', tfc: 'TFC', tfr: 'TFR', tbl: 'TBL',
  tbc: 'TBC', tbr: 'TBR', wl: 'WL', wr: 'WR', lfe2: 'LFE2', tsl: 'TSL', tsr: 'TSR',
  sdl: 'SL', sdr: 'SR', bfc: 'C', bfl: 'FL', bfr: 'FR',
};

/** Positions above the listener: drawn as circles, not boxes on the floor. */
export const OVERHEAD = new Set(['TC', 'TFL', 'TFC', 'TFR', 'TBL', 'TBC', 'TBR', 'TSL', 'TSR']);

/**
 * Speaker positions from mpv's layout name ("7.1", "5.1(side)", "7.1.4") or
 * its explicit list ("fl-fr-fc-lfe-tc"). Null for a layout it does not know,
 * so nothing is drawn that is not so.
 */
export function speakersOf(layout: string | null): string[] | null {
  if (!layout) return null;
  const name = layout.trim().toLowerCase();
  if (SPEAKER_LAYOUTS[name]) return SPEAKER_LAYOUTS[name];
  if (name.includes('-')) {
    const parts = name.split('-').map((p) => SPEAKER_IDS[p]);
    return parts.length > 0 && parts.every(Boolean) ? [...new Set(parts as string[])] : null;
  }
  return null;
}

/**
 * What the track carries beyond its channels, from what is known of it:
 * Atmos and DTS:X objects (FFmpeg finds them in the stream itself), and
 * Auro-3D by the track's name; the Sound objects tab reads Auro-3D from
 * the track's own samples (dts_audio.rs).
 */
export function extrasOf(track: string | null): { objects: 'Atmos' | 'DTS:X' | null; auroByName: boolean } {
  const t = track ?? '';
  return {
    objects: /atmos/i.test(t) ? 'Atmos' : /dts:x/i.test(t) ? 'DTS:X' : null,
    auroByName: /auro[-\s]?3d|auro-?max/i.test(t),
  };
}
