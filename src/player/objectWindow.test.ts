import { describe, expect, it } from 'vitest';
import { dotRadius, momentAt, noObjectsWords, motionAt, needsRead, project, REFILL_BEFORE, sameDrawing, type Moment, type ObjectPos, type ObjectWindow } from './objectWindow';
import { hasSoundObjects, tabsOf } from './statsView';
import type { StatGroup } from './stats';

const win = (from: number, to: number): ObjectWindow => ({
  from,
  to,
  objects: 1,
  beds: 0,
  bedChannels: [],
  moments: [0, 1, 2].map((i) => ({ t: from + i, p: [[i, 0, 0, 0]] })),
});

describe('the Sound objects window', () => {
  it('reads when there is nothing, near the end, or after a seek back', () => {
    expect(needsRead(null, 5)).toBe(true);
    expect(needsRead(win(10, 20), 12)).toBe(false);
    expect(needsRead(win(10, 20), 20 - REFILL_BEFORE + 0.1)).toBe(true);
    expect(needsRead(win(10, 20), 3)).toBe(true);
    expect(needsRead(win(10, 20), 300)).toBe(true);
  });

  it('draws the last moment at or before the playhead', () => {
    const m = win(10, 20).moments;
    expect(momentAt(m, 9.9)).toBeNull();
    expect(momentAt(m, 10)?.t).toBe(10);
    expect(momentAt(m, 11.5)?.t).toBe(11);
    expect(momentAt(m, 99)?.t).toBe(12);
    expect(momentAt([], 5)).toBeNull();
  });

  it('sizes a dot by its loudness, never to nothing', () => {
    expect(dotRadius(0)).toBeCloseTo(4);
    expect(dotRadius(-20)).toBeLessThan(dotRadius(-6));
    expect(dotRadius(-120)).toBeGreaterThan(1);
    expect(dotRadius(6)).toBeCloseTo(4);
  });
});

describe('the Sound objects tab', () => {
  const groups = (track: string, codec: string): StatGroup[] => [
    { heading: 'Audio', rows: [{ label: 'Codec', value: codec }] },
    { heading: 'Tracks', rows: [{ label: 'Sound track', value: track }] },
  ];

  it('is there for TrueHD, Dolby Digital Plus, DTS and 24-bit PCM, named so or not (the file answers)', () => {
    expect(hasSoundObjects(groups('English · Dolby TrueHD + Dolby Atmos 7.1', 'truehd'))).toBe(true);
    expect(hasSoundObjects(groups('English · 7.1 · TrueHD', 'truehd'))).toBe(true);
    expect(hasSoundObjects(groups('English · Dolby Digital Plus + Dolby Atmos', 'eac3'))).toBe(true);
    expect(hasSoundObjects(groups('English · 5.1 · Dolby Digital', 'ac3'))).toBe(false);
    expect(hasSoundObjects(groups('English · DTS:X', 'dts'))).toBe(true);
    expect(hasSoundObjects(groups('English · 7.1 · LPCM', 'pcm_bluray'))).toBe(true);
    expect(hasSoundObjects(groups('English · stereo', 'pcm_s16le'))).toBe(false);
  });

  it('comes after Sound, though it has no rows', () => {
    const ids = tabsOf(groups('English · Dolby TrueHD + Dolby Atmos 7.1', 'truehd')).map((t) => t.id);
    expect(ids.indexOf('objects')).toBe(ids.indexOf('sound') + 1);
    expect(tabsOf(groups('English · AAC', 'aac')).map((t) => t.id)).not.toContain('objects');
  });
});

describe('the room in perspective', () => {
  const at = (x: number, y: number, z: number) => project(x, y, z, 160, 100);

  it('puts left on the left, the ceiling above the floor, and the screen further away', () => {
    expect(at(-1, 0, 0).x).toBeLessThan(at(1, 0, 0).x);
    expect(at(0, 0, 1).y).toBeLessThan(at(0, 0, 0).y);
    expect(at(0, 1, 0).depth).toBeGreaterThan(at(0, -1, 0).depth);
    expect(at(0, 1, 0).scale).toBeLessThan(at(0, -1, 0).scale);
  });

  it('draws the front floor edge higher than the back one, as seen from behind', () => {
    expect(at(0, 1, 0).y).toBeLessThan(at(0, -1, 0).y);
  });
});

describe('motion behind each object', () => {
  // Object 0 moves right a little every 0.1 s; object 1 stands still; object 2 is silent.
  const moments = Array.from({ length: 51 }, (_, k) => ({
    t: k * 0.1,
    p: [[-1 + k * 0.02, 0, 0, 0], [0.5, 0.5, 1, 0], null] as ObjectPos[],
  }));

  it('tells a moving object from a still and a silent one', () => {
    const m = motionAt(moments, 50);
    expect(m.map((o) => o.moving)).toEqual([true, false, false]);
    expect(m[1].trail).toEqual([]);
  });

  it('keeps about a second of trail, oldest first, ending where the object is', () => {
    const trail = motionAt(moments, 50)[0].trail;
    // Moments every 0.1 s, kept at most eight a second: every other one.
    expect(trail.length).toBeGreaterThanOrEqual(5);
    expect(trail.length).toBeLessThanOrEqual(7);
    expect(trail[trail.length - 1][0]).toBeCloseTo(0, 5);
    // It starts where the object was a second ago.
    expect(trail[0][0]).toBeCloseTo(-0.2, 1);
  });

  it('counts an object as still once it has not moved for three seconds', () => {
    const parked = moments.map((m, k) => (k < 10 ? m : { ...m, p: [moments[10].p[0], m.p[1], null] }));
    expect(motionAt(parked, 50)[0].moving).toBe(false);
    expect(motionAt(parked, 30)[0].moving).toBe(true);
  });
});

describe('a cut is not movement', () => {
  it('starts the trail over after a jump, and a jump alone leaves the object still', () => {
    // Object 0 moves slowly, jumps across the room at 3.0 s, then moves on
    // slowly from there. Object 1 jumps once at 3.0 s and then stands.
    const moments = Array.from({ length: 41 }, (_, k) => {
      const t = k * 0.1;
      const x = t < 3 ? -0.8 + t * 0.02 : 0.8 + (t - 3) * 0.02;
      return { t, p: [[x, 0, 0, 0], [t < 3 ? -1 : 1, 1, 0, 0]] as ObjectPos[] };
    });
    const m = motionAt(moments, 40);
    expect(m[0].moving).toBe(true);
    // Only the part after the jump: every point on the right of the room.
    expect(m[0].trail.every(([x]) => x > 0.7)).toBe(true);
    expect(m[1].moving).toBe(false);
    expect(m[1].trail).toEqual([]);
  });
});

describe('the same drawing', () => {
  const still = { moving: false, trail: [] };
  const at = (t: number, x: number, b = [true]): Moment => ({ t, p: [[x, 0.5, 0, 0], null], b });
  it('keeps the picture while still objects stand where they were', () => {
    expect(sameDrawing({ moment: at(1, 0.2), motion: [still, still] }, { moment: at(1.03, 0.2), motion: [still, still] })).toBe(true);
  });
  it('draws again when one moves, moved, or a bed channel changes', () => {
    expect(sameDrawing({ moment: at(1, 0.2), motion: [still, still] }, { moment: at(1.03, 0.3), motion: [still, still] })).toBe(false);
    const moving = { moving: true, trail: [] as [number, number, number][] };
    expect(sameDrawing({ moment: at(1, 0.2), motion: [moving, still] }, { moment: at(1.03, 0.2), motion: [moving, still] })).toBe(false);
    expect(sameDrawing({ moment: at(1, 0.2), motion: [still, still] }, { moment: at(1.03, 0.2, [false]), motion: [still, still] })).toBe(false);
    expect(sameDrawing({ moment: null, motion: [] }, { moment: at(1, 0.2), motion: [still, still] })).toBe(false);
  });
});

describe('a track with nothing to draw', () => {
  it('says what the track was read as', () => {
    expect(noObjectsWords(null)).toMatch(/not Atmos/);
    expect(noObjectsWords('Auro-3D 11.1, carried in 7.1 PCM')).toMatch(/^Auro-3D 11.1, carried in 7.1 PCM\. Its heights/);
    expect(noObjectsWords('DTS-HD MA')).toBe('DTS-HD MA: channels only, with no DTS:X or Auro-3D in this stretch of the track. Read from the track itself.');
  });
});

describe('tabs keep their numbers while the panel is open', () => {
  it('a tab that appears later goes last', async () => {
    const { inShownOrder } = await import('./statsView');
    const t = (id: string) => ({ id, name: id, groups: [] }) as never;
    const first = ['overview', 'smooth', 'sound', 'network', 'all'].map(t);
    const later = ['overview', 'smooth', 'sound', 'objects', 'network', 'all'].map(t);
    const shown = (first as { id: string }[]).map((x) => x.id) as never[];
    const ids = (inShownOrder(later as never, shown) as { id: string }[]).map((x) => x.id);
    expect(ids).toEqual(['overview', 'smooth', 'sound', 'network', 'all', 'objects']);
    // Nothing shown yet: the usual order.
    expect((inShownOrder(later as never, []) as { id: string }[]).map((x) => x.id)).toEqual(
      ['overview', 'smooth', 'sound', 'objects', 'network', 'all']
    );
  });
});
