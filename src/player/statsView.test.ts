import { describe, expect, it } from 'vitest';
import type { StatGroup, StatRow } from './stats';
import {
  DROP_RED_SECONDS,
  droppedSoFar,
  extrasOf,
  overviewColumns,
  panelView,
  speakersOf,
  tabsOf,
  verdictOf,
  whyOf,
} from './statsView';

const check = (label: string, state: StatRow['state']): StatRow => ({
  label,
  value: label,
  state,
  warn: state === 'warn',
});

/** The rows the real player read on a 4K HDR film on a 60 Hz SDR screen (2026-11-28). */
const groups: StatGroup[] = [
  {
    heading: 'Output check',
    rows: [
      check('Picture size', 'info'),
      check('HDR', 'info'),
      check('Motion', 'warn'),
      check('Colour depth', 'ok'),
      {
        ...check('Sound', 'warn'),
        speakers: { source: '7.1', out: 'stereo', untouched: false },
      },
    ],
  },
  {
    heading: 'Source',
    rows: [
      { label: 'Resolution', value: '3840 × 1600' },
      { label: 'Video codec', value: 'hevc' },
      { label: 'Frame rate', value: '23.976 fps' },
    ],
  },
  {
    heading: 'Display',
    rows: [
      { label: 'Refresh', value: '60.000 Hz' },
      { label: 'Cadence', value: '3:2 pulldown, uneven', warn: true, note: 'judders on pans' },
      { label: 'Frame drift', value: '1 frame repeated every 42 s', warn: true },
    ],
  },
  {
    heading: 'Rendering',
    rows: [
      { label: 'Path', value: 'gpu-next · d3d11' },
      { label: 'Luma scaling', value: 'downscale 0.333× · mitchell' },
    ],
  },
  {
    heading: 'Colour',
    rows: [
      { label: 'HDR pipeline', value: 'tone mapped to SDR', why: 'one curve for every film' },
      { label: 'Transfer', value: 'pq' },
      { label: 'Matrix', value: 'bt.2020-ncl' },
      { label: 'Mastering display', value: '0.005 – 4000 nits' },
    ],
  },
  {
    heading: 'Audio',
    rows: [
      { label: 'Sound track', value: 'English · 7.1 · Dolby TrueHD Atmos' },
      { label: 'Path', value: 'decoded · through the Windows mixer' },
    ],
  },
  {
    heading: 'Health',
    rows: [
      { label: 'Dropped frames', value: '0 output · 0 decoder' },
      { label: 'Demuxer cache', value: '344.0 s · reading 16.47 Mb/s' },
    ],
  },
];

describe('verdictOf', () => {
  it('counts what differs from how the film was made, amber when a person could change it', () => {
    const band = groups[0].rows;
    expect(verdictOf(band, 0, null)).toEqual({
      state: 'warn',
      text: 'No frames dropped.',
      detail: '4 things differ from how the film was made.',
    });
  });
  it('says smoothly only where the motion is right', () => {
    // Judder a person can mend, judder this screen cannot, and no motion row:
    // none of them is smooth, though no frame was dropped.
    for (const band of [[check('Motion', 'warn')], [check('Motion', 'info')], [check('HDR', 'info')]]) {
      expect(verdictOf(band, 0, null)).toMatchObject({
        text: 'No frames dropped.',
        detail: '1 thing differs from how the film was made.',
      });
    }
    expect(verdictOf([check('Motion', 'ok'), check('Sound', 'warn')], 0, null)).toMatchObject({
      state: 'warn',
      text: 'Playing smoothly.',
      detail: '1 thing differs from how the film was made.',
    });
  });
  it('is green and says so when every check is as made', () => {
    expect(verdictOf([check('HDR', 'ok'), check('Sound', 'ok')], 0, null)).toMatchObject({
      state: 'ok',
      text: 'Playing as the film was made.',
    });
    // Differences nobody here can change (an SDR screen) do not turn it amber.
    expect(verdictOf([check('HDR', 'info')], 0, null).state).toBe('ok');
  });
  it('goes red for a fresh drop, then stays counted in amber', () => {
    const band = [check('HDR', 'ok')];
    expect(verdictOf(band, 3, 2)).toMatchObject({ state: 'bad', text: 'Frames dropped 2 s ago.' });
    expect(verdictOf(band, 3, 2, 'seek').detail).toBe('Cause: seek.');
    expect(verdictOf(band, 3, DROP_RED_SECONDS + 1)).toMatchObject({
      state: 'warn',
      text: '3 frames dropped so far.',
    });
    expect(verdictOf(band, 1, null).text).toBe('1 frame dropped so far.');
  });
  it('says it is reading before the checks are in', () => {
    expect(verdictOf([], 0, null).text).toBe('Reading…');
  });
});

describe('droppedSoFar', () => {
  it('adds output and decoder drops', () => {
    expect(droppedSoFar([{ heading: 'Health', rows: [{ label: 'Dropped frames', value: '2 output · 3 decoder' }] }])).toBe(5);
    expect(droppedSoFar([])).toBe(0);
  });
});

describe('overviewColumns', () => {
  it('lays the facts people look at together side by side, HDR fourth on an HDR film', () => {
    const cols = overviewColumns(groups);
    expect(cols.map((c) => c.heading)).toEqual(['Picture', 'Sound', 'Screen & timing', 'HDR']);
    expect(cols[2].rows.map((r) => r.label)).toEqual(['Refresh', 'Cadence', 'Frame drift', 'Dropped frames']);
    // The sound column's Path is the sound's, not the renderer's.
    expect(cols[1].rows.find((r) => r.label === 'Path')?.value).toMatch(/Windows mixer/);
    expect(cols[3].rows.map((r) => r.label)).not.toContain('Matrix');
  });
  it('shows the rendering instead on an SDR film', () => {
    const sdr = groups.map((g) =>
      g.heading === 'Colour' ? { ...g, rows: [{ label: 'Transfer', value: 'bt.1886' }] } : g
    );
    expect(overviewColumns(sdr)[3].heading).toBe('Rendering');
  });
});

describe('tabsOf', () => {
  it('has tabs by question and keeps every group under All', () => {
    const tabs = tabsOf(groups);
    expect(tabs.map((t) => t.name)).toEqual(['Overview', 'Smoothness', 'Picture & HDR', 'Sound', 'Network', 'All']);
    expect(tabs.find((t) => t.id === 'all')!.groups).toHaveLength(groups.length);
    expect(tabs.find((t) => t.id === 'network')!.groups[0].rows[0].label).toBe('Demuxer cache');
  });
  it('leaves out a tab with nothing in it', () => {
    expect(tabsOf([]).map((t) => t.id)).toEqual(['overview']);
  });
});

describe('panelView', () => {
  it('takes the band and the speakers from the output check', () => {
    const v = panelView(groups, null);
    expect(v.band).toHaveLength(5);
    expect(v.speakers).toEqual({ source: '7.1', out: 'stereo', untouched: false });
  });
});

describe('whyOf', () => {
  it('reads the Why lines, and the notes of rows that could be better', () => {
    expect(whyOf(groups[2].rows)).toBe('Cadence: judders on pans');
    expect(whyOf(groups[4].rows)).toBe('HDR pipeline: one curve for every film');
    expect(whyOf([{ label: 'Refresh', value: '60 Hz', note: 'as the system reports it' }])).toBeNull();
  });
});

describe('speakersOf', () => {
  it("reads mpv's layout names and lists, and draws nothing it does not know", () => {
    expect(speakersOf('7.1')).toHaveLength(8);
    expect(speakersOf('5.1(side)')).toEqual(['FL', 'FR', 'C', 'LFE', 'SL', 'SR']);
    expect(speakersOf('stereo')).toEqual(['FL', 'FR']);
    expect(speakersOf('fl-fr-fc-lfe')).toEqual(['FL', 'FR', 'C', 'LFE']);
    expect(speakersOf('22.2')).toBeNull();
    expect(speakersOf(null)).toBeNull();
  });
});

describe('speakersOf: every position mpv names', () => {
  it('draws heights, wides and the voice of god where the layout has them', () => {
    expect(speakersOf('7.1.4')).toEqual(['FL', 'FR', 'C', 'LFE', 'BL', 'BR', 'SL', 'SR', 'TFL', 'TFR', 'TBL', 'TBR']);
    expect(speakersOf('9.1.6')).toHaveLength(16);
    // Auro-3D 13.1 decoded as an explicit list: the top centre is its voice of god.
    const auro = speakersOf('fl-fr-fc-lfe-bl-br-sl-sr-tfl-tfr-tbl-tbr-tc-tfc');
    expect(auro).toContain('TC');
    expect(auro).toHaveLength(14);
    expect(speakersOf('5.1')).toEqual(['FL', 'FR', 'C', 'LFE', 'BL', 'BR']);
  });
});

describe('extrasOf', () => {
  it('names Atmos and DTS:X objects, and Auro-3D only as a name', () => {
    expect(extrasOf('English · 7.1 · Dolby TrueHD Atmos')).toEqual({ objects: 'Atmos', auroByName: false });
    expect(extrasOf('English · 7.1 · DTS:X')).toEqual({ objects: 'DTS:X', auroByName: false });
    expect(extrasOf('English · 7.1 · DTS-HD MA · Auro-3D')).toEqual({ objects: null, auroByName: true });
    expect(extrasOf(null)).toEqual({ objects: null, auroByName: false });
  });
});
