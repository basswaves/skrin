import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  describeCable,
  describeCadence,
  describeDrift,
  describeLateFrames,
  describeDisplayMode,
  describeQueues,
  renderShareOf,
  describeSoundOut,
  describeLightLevels,
  describeRefresh,
  displayGroup,
  span,
  describeDrawing,
  describeAudioPath,
  describeHdr,
  hwdecNote,
  parseRenderPasses,
  describeSceneLight,
  systemGroup,
  type HdrFacts,
} from './stats';

const hdr10: HdrFacts = {
  sourceGamma: 'pq',
  targetGamma: 'pq',
  sourcePeak: 4000,
  targetPeak: 4000,
  toneMapping: 'bt.2390',
  computePeak: true,
};

describe('describeHdr', () => {
  it('calls HDR out at the source peak passthrough', () => {
    const row = describeHdr(hdr10);
    expect(row.value).toMatch(/^passthrough/);
    expect(row.warn).toBeFalsy();
  });

  it("calls HDR out at a lower peak what it is — the test TV, before hint mode source", () => {
    const row = describeHdr({ ...hdr10, targetPeak: 1499 });
    expect(row.value).toBe('HDR out, compressed · 4000 → 1499 nits');
    expect(row.warn).toBe(true);
  });

  it('calls SDR out tone mapping', () => {
    const row = describeHdr({ ...hdr10, targetGamma: 'srgb', targetPeak: 203 });
    expect(row.value).toMatch(/^tone mapped to SDR \(srgb\)/);
    expect(row.note).not.toMatch(/graphics driver/);
    // On Linux the driver is one more possible cause.
    const linux = describeHdr({ ...hdr10, targetGamma: 'gamma2.2', targetPeak: 203 }, 'Linux');
    expect(linux.note).toMatch(/graphics driver offers no HDR output/);
  });

  it('says it does not know rather than guessing, when mpv has not answered', () => {
    // The old bug: a missing answer was reported as "tone mapping".
    const row = describeHdr({ ...hdr10, targetGamma: null });
    expect(row.value).toMatch(/did not report/);
    expect(row.value).not.toMatch(/tone/);
  });

  it('treats an untagged peak as passthrough when the output is HDR', () => {
    expect(describeHdr({ ...hdr10, sourcePeak: 0, targetPeak: 1000 }).value).toMatch(
      /^passthrough/
    );
  });

  it('has nothing to say about an SDR source', () => {
    expect(describeHdr({ ...hdr10, sourceGamma: 'bt.1886' }).value).toMatch(/^SDR source/);
  });
});

describe('describeAudioPath', () => {
  it('says sound is decoded only because of the speed, when that is why (speed.ts)', () => {
    const row = describeAudioPath('float', true, 'Windows', true);
    expect(row.value).toBe('decoded while not at 1×');
    expect(row.note).toContain('until the speed is 1× again');
    // At 1× the bitstream is back, and nothing about speed is said.
    expect(describeAudioPath('spdif-truehd', true, 'Windows', false).value).toContain('untouched');
  });

  it('calls a bitstream untouched', () => {
    expect(describeAudioPath('spdif-truehd', true).value).toBe(
      'untouched bitstream (truehd) → receiver'
    );
  });
  it('tells direct PCM from the Windows mixer', () => {
    expect(describeAudioPath('s32', true).value).toBe('decoded · straight to the device');
    expect(describeAudioPath('float', false).value).toBe('decoded · through the Windows mixer');
  });
  it('names Linux’s sound server on Linux', () => {
    expect(describeAudioPath('float', false, 'Linux').value).toBe(
      'decoded · through the Linux sound server'
    );
    expect(describeAudioPath('s32', true, 'Linux').note).toBe('the Linux sound server bypassed');
  });

  // Owner's finding #25: the words stay; the cause is added where they mislead.
  const device = (spatial: number | null, truehd: string) =>
    ({ spatial_objects: spatial, bitstream: [{ codec: 'truehd', result: truehd }] }) as never;
  it('says Windows wraps the mix as Atmos when its spatial sound is on', () => {
    const row = describeAudioPath('float', false, 'Windows', false, device(20, 'yes'), 'truehd');
    expect(row.value).toBe('decoded · through the Windows mixer');
    expect(row.note).toBe(
      "mixed to Windows's speaker setup; Windows then wraps it as Dolby Atmos for the receiver, so the receiver may say Atmos — the film's own Atmos is not in it"
    );
    expect(describeAudioPath('float', false, 'Windows', false, device(null, 'yes'), 'truehd').note).toBe(
      "mixed to Windows's speaker setup; no Atmos or DTS:X"
    );
  });
  it('says when Windows will not let the track go untouched', () => {
    const row = describeAudioPath('float', false, 'Windows', false, device(null, 'not_allowed'), 'truehd');
    expect(row.note).toBe(
      "mixed to Windows's speaker setup; no Atmos or DTS:X; Windows does not allow sending it untouched to this device (see Sound above)"
    );
    // Bitstream and straight lines are unchanged.
    expect(describeAudioPath('spdif-truehd', true, 'Windows', false, device(20, 'not_allowed'), 'truehd').note).toBe(
      'passed through, not decoded: the receiver decodes it, Atmos and DTS:X included'
    );
    expect(describeAudioPath('s32', true, 'Windows', false, device(20, 'not_allowed'), 'truehd').note).toBe(
      'Windows mixer and spatial sound bypassed'
    );
  });
});

describe('hwdecNote', () => {
  it('calls no decoder, and no answer, software decoding', () => {
    expect(hwdecNote('no')).toBe('software decoding');
    expect(hwdecNote(null)).toBe('software decoding');
  });

  it('says a copy-back decoder copies frames back, and is still hardware', () => {
    expect(hwdecNote('d3d11va-copy')).toMatch(/graphics card.*copied back/);
    expect(hwdecNote('d3d11va-copy')).not.toMatch(/software/);
  });

  it('has nothing to add for a direct decoder', () => {
    expect(hwdecNote('d3d11va')).toBeUndefined();
    expect(hwdecNote('vaapi')).toBeUndefined();
  });
});

describe('parseRenderPasses', () => {
  /** The shape this build's libmpv answers `vo-passes` with, read as a string. */
  const pass = (desc: string, avg: number, peak: number) => ({
    desc,
    last: avg,
    avg,
    peak,
    count: 2,
    samples: [avg, avg],
  });

  it('lists the passes of the last fresh frame, not the redraws', () => {
    const json = JSON.stringify({
      fresh: [pass('color decoding', 8761, 14336), pass('upload frame', 2_500_000, 3_000_000)],
      redraw: [pass('frame mixing (1 frame)', 0, 0)],
    });
    const rows = parseRenderPasses(json);
    expect(rows.map((r) => r.label)).toEqual(['All passes', 'color decoding', 'upload frame']);
    expect(rows[1]).toEqual({ label: 'color decoding', value: '8.8 µs', note: 'last 8.8 µs · peak 14.3 µs · 0 %' });
    expect(rows[2]).toEqual({ label: 'upload frame', value: '2.50 ms', note: 'last 2.50 ms · peak 3.00 ms · 100 %' });
    expect(rows[0].value).toBe('2.51 ms');
  });

  it('weighs all passes against the time between screen refreshes', () => {
    const json = JSON.stringify({ fresh: [pass('a', 6_000_000, 7_000_000), pass('b', 8_000_000, 9_000_000)] });
    const at60 = parseRenderPasses(json, 60)[0];
    expect(at60.value).toBe('14.00 ms of 16.67 ms');
    expect(at60.note).toMatch(/^84 %/);
    expect(at60.warn).toBe(true);
    const at24 = parseRenderPasses(json, 24)[0];
    expect(at24.note).toMatch(/^34 %/);
    expect(at24.warn).toBe(false);
  });

  it('gives no total for a single pass', () => {
    const rows = parseRenderPasses(JSON.stringify({ fresh: [pass('only', 1000, 1000)] }), 60);
    expect(rows).toEqual([{ label: 'only', value: '1.0 µs', note: 'last 1.0 µs · peak 1.0 µs' }]);
  });

  it('caps a long chain and says how many more ran', () => {
    const fresh = Array.from({ length: 30 }, (_, i) => pass(`pass ${i}`, 1000, 1000));
    const rows = parseRenderPasses(JSON.stringify({ fresh, redraw: [] }));
    expect(rows).toHaveLength(26);
    expect(rows[25].label).toBe('… and 6 more');
  });

  it('gives nothing for no answer, no passes or something else', () => {
    expect(parseRenderPasses(null)).toEqual([]);
    expect(parseRenderPasses('')).toEqual([]);
    expect(parseRenderPasses('{"fresh":[],"redraw":[]}')).toEqual([]);
    expect(parseRenderPasses('- color decoding: last 8us')).toEqual([]);
  });
});

describe('describeDrawing', () => {
  const base = { since: null, value: null, stopped_now: false };
  it('says nothing where Skrin does not choose', () => {
    expect(describeDrawing(null)).toBeNull();
    expect(describeDrawing({ ...base, mode: 'none' })).toBeNull();
  });
  it('the card, and its photos stopping now', () => {
    expect(describeDrawing({ ...base, mode: 'card' })).toEqual({ label: 'Page drawn with', value: 'graphics card' });
    const stopped = describeDrawing({ ...base, mode: 'card', stopped_now: true });
    expect(stopped?.warn).toBe(true);
    expect(stopped?.note).toContain('from the next start');
  });
  it('the processor as the remembered fallback, and a setting from outside', () => {
    expect(describeDrawing({ ...base, mode: 'processor', since: 1762600000 })?.value).toBe('processor');
    expect(describeDrawing({ ...base, mode: 'processor' })?.note).toContain('tried again');
    expect(describeDrawing({ ...base, mode: 'given', value: '1' })?.note).toBe('WEBKIT_DISABLE_DMABUF_RENDERER=1');
  });
});

describe('describeCadence', () => {
  it('names a faster mode only when the screen lists it', () => {
    expect(describeCadence(24, 60).note).not.toMatch(/120/);
    expect(describeCadence(24, 60, [60, 50]).note).not.toMatch(/120/);
    expect(describeCadence(24, 60, [60, 120]).note).toMatch(/120 Hz mode/);
  });
});

describe('displayGroup monitor row', () => {
  afterEach(() => vi.unstubAllGlobals());
  // WebKitGTK at 125 % on a 1920 × 1080 screen: 1536 wide, scale rounded to 2.
  const monitor = (panel: { width: number; height: number } | null) => {
    vi.stubGlobal('window', { devicePixelRatio: 2, screen: { width: 1536, height: 864 } });
    return displayGroup(60, null, null, null, null, false, 24, null, {}, panel).rows.find((r) => r.label === 'Monitor')!;
  };

  it('takes the screen’s pixels from mpv, and the real scaling from them', () => {
    expect(monitor({ width: 1920, height: 1080 })).toMatchObject({ value: '1920 × 1080', note: '125 % scaling' });
  });

  it('falls back to the webview only when mpv does not say', () => {
    expect(monitor(null)).toMatchObject({ value: '3072 × 1728', note: '2× scaling reported by the webview' });
  });
});

describe('displayGroup refresh row', () => {
  afterEach(() => vi.unstubAllGlobals());
  const refreshRow = (hz: number | null) => {
    vi.stubGlobal('window', { devicePixelRatio: 1, screen: { width: 1920, height: 1080 } });
    return displayGroup(hz, null, null, null, null, false, 24, null).rows.find((r) => r.label === 'Refresh')!;
  };
  it('never calls the reported rate a measurement', () => {
    for (const none of [null, 0]) {
      const r = refreshRow(none);
      expect(r.value).toBe('not known yet');
      expect(r.note).not.toMatch(/measure/);
    }
    expect(refreshRow(23.976)).toMatchObject({
      value: '23.976 Hz',
      note: expect.stringMatching(/^as the system reports it/),
    });
  });
});

describe('describeRefresh', () => {
  it("prefers the system's exact fraction and names mpv's measurement when there is one", () => {
    expect(describeRefresh(60, 24000 / 1001, null).value).toBe('23.976 Hz');
    expect(describeRefresh(60, null, 59.951).note).toMatch(/mpv measures 59\.951 Hz/);
  });
});

describe('describeDrift', () => {
  const film = 24000 / 1001;
  it('forecasts the 24 Hz-for-23.976 repeat madVR shows, and the mode that removes it', () => {
    const r = describeDrift(film, 24, 'audio', 7200, null)!;
    expect(r).toMatchObject({ label: 'Frame drift', value: '1 frame repeated every 42 s', warn: true });
    expect(r.note).toMatch(/forecast/);
    expect(r.note).toMatch(/23\.976 Hz mode would remove it/);
  });
  it('works through 3:2 pulldown: 60 Hz is 0.1 % fast for 23.976', () => {
    expect(describeDrift(film, 60, 'audio', 7200, null)?.value).toBe('1 frame repeated every 42 s');
    expect(describeDrift(film, 60000 / 1001, 'audio', 7200, null)?.value).toBe(
      'none expected in this film'
    );
  });
  it('says dropped when the screen is the slower one', () => {
    expect(describeDrift(24, 24000 / 1001, 'audio', 7200, null)?.value).toBe(
      '1 frame dropped every 42 s'
    );
  });
  it('expects none when the drift is slower than the film is long', () => {
    // A 23.976 mode reported as 23976/1000: one frame in about 11.6 hours.
    expect(describeDrift(film, 23.976, 'audio', 7200, null)?.value).toBe('none expected in this film');
    expect(describeDrift(film, 23.976, 'audio', null, null)?.value).toBe('1 frame dropped every 11.6 h');
  });
  it('says nothing is repeated where frames follow the screen, and how much the sound moves', () => {
    const r = describeDrift(film, 24, 'display-resample', 7200, -0.001)!;
    expect(r.value).toBe('none: frames follow the screen');
    expect(r.note).toMatch(/0\.100 % slower/);
  });
  it('has nothing to forecast without both rates or without a steady pattern', () => {
    expect(describeDrift(null, 60, 'audio', 1, null)).toBeNull();
    expect(describeDrift(film, null, 'audio', 1, null)).toBeNull();
    expect(describeDrift(25, 60, 'audio', 1, null)).toBeNull();
  });
});

describe('queues, display mode and sound output in words', () => {
  it('says what mpv measures instead of queue depths, and why there are no bars', () => {
    const q = describeQueues(1.12);
    expect(q.value).toBe('GPU 112 %');
    expect(q.note).toMatch(/no bars/);
    expect(describeQueues(null).value).toBe('not measured yet');
    expect(renderShareOf([{ label: 'All passes', value: 'x', note: '112 % of the time between screen refreshes, on average' }])).toBe(1.12);
    expect(renderShareOf([])).toBeNull();
  });
  it('words the display mode and the sound output, null until mpv says', () => {
    expect(describeDisplayMode(3840, 2160, 23.976, 'pq')).toBe('3840 × 2160 at 23.98 Hz, HDR');
    expect(describeDisplayMode(1920, 1080, 60, null)).toBe('1920 × 1080 at 60.00 Hz');
    expect(describeDisplayMode(null, 1080, 60, 'srgb')).toBeNull();
    expect(describeSoundOut('5.1', 'floatp', 'wasapi')).toBe('5.1, PCM via wasapi');
    expect(describeSoundOut(null, 'spdif-eac3', 'wasapi')).toBe('E-AC-3 untouched via wasapi');
    expect(describeSoundOut(null, null, 'wasapi')).toBeNull();
  });
});

describe('describeLateFrames', () => {
  it('shows only what mpv answers in this mode', () => {
    expect(describeLateFrames(null, null, null)).toBeNull();
    expect(describeLateFrames(0, null, null)?.value).toBe('0 late');
    const r = describeLateFrames(2, 5, 0.012)!;
    expect(r.value).toBe('2 late · 5 mistimed');
    expect(r.note).toMatch(/jitter 1\.2 %/);
  });
});

describe('describeLightLevels', () => {
  it('reads the static set as the file states it', () => {
    const [display, light] = describeLightLevels(0.005, 4000, 1998, 414);
    expect(display.value).toBe('0.005 – 4000 nits');
    expect(light.value).toBe('MaxCLL 1998 · MaxFALL 414 nits');
  });
  it('treats 0 as untagged, never as a level', () => {
    const [display, light] = describeLightLevels(0, 1000, 0, 0);
    expect(display.value).toBe('1000 nits');
    expect(light.value).toMatch(/not tagged/);
    expect(describeLightLevels(null, null, null, null)[0].value).toMatch(/not tagged/);
  });
});

describe('span', () => {
  it('reads at a glance', () => {
    expect([span(41.7), span(600), span(41_760)]).toEqual(['42 s', '10 min', '11.6 h']);
  });
});

describe('describeSceneLight', () => {
  const none = { l1Max: null, l1Avg: null, sceneRgb: [null, null, null], sceneAvg: null, measuredMax: null, measuredAvg: null, measuring: null };
  it('says nothing for a film with no scene metadata and no measurement', () => {
    expect(describeSceneLight(none)).toEqual([]);
  });
  it('gives Dolby Vision L1 in nits and as a share of PQ', () => {
    const [row] = describeSceneLight({ ...none, l1Max: 0.75, l1Avg: 0.4 });
    expect(row.label).toBe('Scene light (DV L1)');
    expect(row.value).toMatch(/^peak \d+ nits \(75 % PQ\) · average \d+ nits \(40 % PQ\)$/);
  });
  it('gives HDR10+ per colour, with a dash for one mpv did not answer', () => {
    const [row] = describeSceneLight({ ...none, sceneRgb: [512, null, 430], sceneAvg: 120 });
    expect(row.value).toBe('max R 512 · G — · B 430 nits · average 120 nits');
  });
  it('says the picture is measured only when peak detection is on', () => {
    const [row] = describeSceneLight({ ...none, measuredMax: 0.6, measuring: true });
    expect(row.label).toBe('Picture now');
    expect(row.note).toMatch(/measured/);
    expect(describeSceneLight({ ...none, measuredMax: 0.6, measuring: false })[0].note).not.toMatch(/measured/);
  });
});

describe('systemGroup', () => {
  it('is absent where nothing answered (Android, the mock without it)', () => {
    expect(systemGroup(null)).toBeNull();
  });
  it('says when the system gives no GPU load, rather than a zero', () => {
    const g = systemGroup({ cpu_percent: 12.4, gpu_percent: null, decode_percent: null, gpu_source: null, read_ms: 0.31 })!;
    expect(g.rows.map((r) => [r.label, r.value])).toEqual([
      ['CPU', '12 %'],
      ['GPU', '— this system does not report it'],
      ['Reading these', '0.31 ms a second'],
    ]);
    expect(g.rows[0].fill).toBeCloseTo(0.124);
  });
  it('adds the video decoder where it is counted, and flags a GPU near full', () => {
    const g = systemGroup({ cpu_percent: null, gpu_percent: 93, decode_percent: 20, gpu_source: 'x', read_ms: 1 })!;
    expect(g.rows[0].value).toBe('reading…');
    expect(g.rows[1].warn).toBe(true);
    expect(g.rows[2].label).toBe('Video decoder');
  });
});

describe('the Cable row', () => {
  const tv = {
    width: 3840,
    height: 2160,
    hdr: 'on' as const,
    link_bits: 10,
    link_encoding: 'YCbCr 4:2:2',
    signal: [3840, 2160, 23.976024] as [number, number, number],
    exact_rate: 23.976024,
  };

  it('says the signal, its format and HDR10 as the system reports them', () => {
    expect(describeCable(tv, null)).toMatchObject({
      label: 'Cable',
      value: '3840 × 2160 at 23.976 Hz · 10-bit YCbCr 4:2:2 · HDR10',
      note: 'as the graphics driver set up the link',
    });
  });

  it('says a Dolby Vision film goes as HDR10', () => {
    expect(describeCable(tv, 8).note).toMatch(/no PC player sends a Dolby Vision signal/);
  });

  it('names a desktop scaled to the signal', () => {
    expect(describeCable({ ...tv, width: 1920, height: 1080 }, null).note).toMatch(
      /the desktop is 1920 × 1080, scaled to the signal/
    );
  });

  it('says what a system does not report instead of guessing (Linux)', () => {
    const c = describeCable(
      { width: 1920, height: 1080, hdr: 'unknown', link_bits: null, link_encoding: null, signal: null, exact_rate: 60 },
      null
    );
    expect(c.value).toBe('1920 × 1080 at 60.000 Hz');
    expect(c.note).toMatch(/does not report the signal itself/);
    expect(c.note).toMatch(/bits and colour format not reported/);
    expect(c.note).toMatch(/whether it is HDR is not reported/);
  });
});

describe('speakersRow', () => {
  it('says the sound server folds 7.1 to a stereo output', async () => {
    const { speakersRow } = await import('./stats');
    const row = speakersRow({ name: 'HDMI stereo', channels: 2 }, 8);
    expect(row.value).toBe('2 ch · HDMI stereo');
    expect(row.warn).toBe(true);
    expect(row.note).toContain('folds the 8 channels');
  });
  it('says nothing is folded when the output takes them all', async () => {
    const { speakersRow } = await import('./stats');
    expect(speakersRow({ name: '7.1', channels: 8 }, 8).warn).toBe(false);
  });
  it('says so when the server did not answer', async () => {
    const { speakersRow } = await import('./stats');
    const row = speakersRow(null, 8);
    expect(row.value).toBe('—');
    expect(row.note).toContain('did not say');
  });
});
