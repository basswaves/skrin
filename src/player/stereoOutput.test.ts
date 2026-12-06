import { describe, expect, it } from 'vitest';
import { leftEye, type Stereo } from '../library/stereo';
import { chooseTarget, DEFAULT_SWITCH_SETTINGS, type Screen } from './displayMode';
import {
  chooseOutput,
  layoutShader,
  outputPlan,
  packedMode,
  packedModeOffered,
  parseStereoSetting,
  PACKED_MODES,
  screens3DRead,
  type StereoOutput,
} from './stereoOutput';
import { eyeStyles, stereoSubStyle } from './stereoLayout';

const HSBS: Stereo = { layout: 'sbs', inverted: false, half: null, from: 'file' };
const FSBS: Stereo = { ...HSBS };
const HTAB: Stereo = { layout: 'tab', inverted: false, half: null, from: 'file' };
const video = (width: number, height: number) => ({ width, height, aspect_ratio: width / height });
const eyeOf = (s: Stereo, w: number, h: number) => leftEye(s, video(w, h))!;
const FP = PACKED_MODES[0];

describe('frame-packing modes', () => {
  it('reads 1920×2205 and 1280×1470, nothing else', () => {
    expect(packedMode(1920, 2205)).toEqual({ width: 1920, height: 2205, eye: 1080, gap: 45 });
    expect(packedMode(1280, 1470)).toEqual({ width: 1280, height: 1470, eye: 720, gap: 30 });
    // AMD's rounding: the screen refuses it, so it is not frame packing.
    expect(packedMode(1920, 2206)).toBeNull();
    expect(packedMode(1920, 1080)).toBeNull();
  });

  it('finds an offered mode, 1080p first', () => {
    expect(packedModeOffered([{ width: 1280, height: 1470 }, { width: 1920, height: 2205 }])).toBe(FP);
    expect(packedModeOffered([{ width: 3840, height: 2160 }])).toBeNull();
  });

  it('reads the setting, Auto for anything else', () => {
    expect(parseStereoSetting('sbs')).toBe('sbs');
    expect(parseStereoSetting('tab')).toBe('tab');
    expect(parseStereoSetting(null)).toBe('auto');
    expect(parseStereoSetting('3d')).toBe('auto');
  });
});

describe('chooseOutput', () => {
  const base = {
    stereo: HSBS,
    eye: eyeOf(HSBS, 1920, 1080),
    setting: 'auto' as const,
    screen: { width: 1920, height: 1080 },
    fullscreen: true,
  };

  it('is 2D where the system cannot draw the page per eye, whatever is chosen', () => {
    for (const setting of ['auto', 'sbs', 'tab'] as const) {
      const c = chooseOutput({ ...base, setting, screen: { width: 1920, height: 2205 }, off: 'Linux' });
      expect(c?.output).toEqual({ kind: '2d' });
      expect(c?.why).toBe('3D output: off on Linux for now — plays in 2D');
    }
    expect(chooseOutput({ ...base, setting: 'sbs', off: null })?.output).toEqual({ kind: 'sbs' });
  });

  it('is null for a 2D film', () => {
    expect(chooseOutput({ ...base, stereo: null, eye: null })).toBeNull();
  });

  it('frame packs on a 2205 screen without asking', () => {
    const c = chooseOutput({ ...base, screen: { width: 1920, height: 2205 } });
    expect(c?.output).toEqual({ kind: 'packed', mode: FP });
    expect(c?.why).toContain('1920×2205');
  });

  it('frame packing wins over the side-by-side setting', () => {
    const c = chooseOutput({ ...base, setting: 'sbs', screen: { width: 1280, height: 1470 } });
    expect(c?.output.kind).toBe('packed');
  });

  it('passes side by side / top and bottom through only when Settings says so', () => {
    expect(chooseOutput({ ...base, setting: 'sbs' })?.output).toEqual({ kind: 'sbs' });
    expect(chooseOutput({ ...base, setting: 'tab' })?.output).toEqual({ kind: 'tab' });
    const auto = chooseOutput(base);
    expect(auto?.output).toEqual({ kind: '2d' });
    expect(auto?.why).toContain('not a frame-packing mode');
  });

  it('fails safe to 2D: in a window, an unknown screen, MVC', () => {
    expect(chooseOutput({ ...base, setting: 'sbs', fullscreen: false })?.why).toContain('full screen');
    expect(
      chooseOutput({ ...base, screen: { width: 1920, height: 2205 }, fullscreen: false })?.output.kind
    ).toBe('2d');
    expect(chooseOutput({ ...base, screen: null })?.output.kind).toBe('2d');
    const mvc = chooseOutput({ ...base, stereo: { ...HSBS, layout: 'mvc' }, eye: null });
    expect(mvc?.output.kind).toBe('2d');
  });
});

describe('outputPlan', () => {
  it('frame packing: a shader to the 2205 frame, shown at its own shape', () => {
    const plan = outputPlan({ kind: 'packed', mode: FP }, HSBS, eyeOf(HSBS, 1920, 1080), { width: 1920, height: 1080 });
    expect(plan?.aspect).toBeCloseTo(1920 / 2205, 6);
    expect(plan?.shader).toContain('//!WIDTH 1920');
    expect(plan?.shader).toContain('//!HEIGHT 2205');
    // The pass's own size, not mpv's target_size (the size drawn on screen).
    expect(plan?.shader).toContain('HOOKED_pos * vec2(1920.0, 2205.0)');
    // Half side by side: each 960-wide eye stretched to 1920, the right eye 45 lines below.
    expect(plan?.shader).toContain('SRC_L = vec4(0.0, 0.0, 960.0, 1080.0)');
    expect(plan?.shader).toContain('SRC_R = vec4(960.0, 0.0, 960.0, 1080.0)');
    expect(plan?.shader).toContain('OUT_L = vec4(0.0, 0.0, 1920.0, 1080.0)');
    expect(plan?.shader).toContain('OUT_R = vec4(0.0, 1125.0, 1920.0, 1080.0)');
  });

  it('full side by side frame packs each eye 1:1', () => {
    const shader = layoutShader({ kind: 'packed', mode: FP }, FSBS, 3840, 1080);
    expect(shader).toContain('SRC_L = vec4(0.0, 0.0, 1920.0, 1080.0)');
    expect(shader).toContain('SRC_R = vec4(1920.0, 0.0, 1920.0, 1080.0)');
  });

  it('top and bottom, right eye first, frame packed', () => {
    const inv: Stereo = { ...HTAB, inverted: true };
    const shader = layoutShader({ kind: 'packed', mode: FP }, inv, 1920, 2160);
    expect(shader).toContain('SRC_L = vec4(0.0, 1080.0, 1920.0, 1080.0)');
    expect(shader).toContain('SRC_R = vec4(0.0, 0.0, 1920.0, 1080.0)');
  });

  it('a file stored as the screen takes it needs no shader, only the eye’s shape', () => {
    const half = outputPlan({ kind: 'sbs' }, HSBS, eyeOf(HSBS, 1920, 1080), { width: 1920, height: 1080 });
    expect(half).toEqual({ shader: null, aspect: 16 / 9 });
    // Full side by side: the frame squeezed to one eye's shape; the screen stretches it back.
    const full = outputPlan({ kind: 'sbs' }, FSBS, eyeOf(FSBS, 3840, 1080), { width: 3840, height: 1080 });
    expect(full?.shader).toBeNull();
    expect(full?.aspect).toBeCloseTo(16 / 9, 6);
  });

  it('rearranges a file stored the other way, or right eye first', () => {
    const tabToSbs = outputPlan({ kind: 'sbs' }, HTAB, eyeOf(HTAB, 1920, 1080), { width: 1920, height: 1080 });
    expect(tabToSbs?.shader).toContain('OUT_R = vec4(960.0, 0.0, 960.0, 1080.0)');
    expect(tabToSbs?.shader).toContain('SRC_R = vec4(0.0, 540.0, 1920.0, 540.0)');
    const inv = outputPlan({ kind: 'sbs' }, { ...HSBS, inverted: true }, eyeOf(HSBS, 1920, 1080), { width: 1920, height: 1080 });
    expect(inv?.shader).toContain('SRC_L = vec4(960.0, 0.0, 960.0, 1080.0)');
  });

  it('nothing for 2D', () => {
    expect(outputPlan({ kind: '2d' }, HSBS, eyeOf(HSBS, 1920, 1080), { width: 1920, height: 1080 })).toBeNull();
  });
});

describe('switching to a frame-packing mode', () => {
  const screen: Screen = {
    gdi_name: 'D1',
    width: 1920,
    height: 1080,
    hz: 60,
    rate: 60,
    hdr: 'off',
    modes: [
      { width: 1920, height: 1080, hz: 60, rate: 60 },
      { width: 1920, height: 2205, hz: 24, rate: 24 },
    ],
  };
  const film = { width: 1920, height: 1080, fps: 23.976, hdr: false };

  it('takes the offered mode for a 3D film', () => {
    expect(chooseTarget(screen, { ...film, packed: true }, DEFAULT_SWITCH_SETTINGS)).toMatchObject({
      width: 1920,
      height: 2205,
      hz: 24,
    });
  });

  it('not for a 2D film, and not with Resolution set to Never', () => {
    expect(chooseTarget(screen, film, DEFAULT_SWITCH_SETTINGS)).toBeNull();
    expect(
      chooseTarget(screen, { ...film, packed: true }, { ...DEFAULT_SWITCH_SETTINGS, resolution: 'off' })
    ).toBeNull();
  });
});

describe('the page once per eye', () => {
  it('none for 2D', () => {
    expect(eyeStyles({ kind: '2d' })).toBeNull();
  });

  it('frame packing: the eye is the top 1080 of 2205 lines, the copy 45 lines below', () => {
    const s = eyeStyles({ kind: 'packed', mode: FP } as StereoOutput)!;
    const eye = 1080 / 2205;
    expect(s.heightShare).toBeCloseTo(eye, 6);
    expect(s.eye.height).toBe(`${Number((eye * 100).toFixed(4))}vh`);
    expect(s.eye.transform).toBe('translate(0, 0)');
    // The copy lands at 1125/2205: offset = 1125/2205 − 2 × 1080/2205.
    const off = Number((((1125 - 2160) / 2205) * 100).toFixed(4));
    expect(s.outer.WebkitBoxReflect).toBe(
      `below ${off}vh linear-gradient(to bottom, #000 50%, transparent 50%)`
    );
  });

  it('side by side: the whole page squeezed into the left half, copied to the right', () => {
    const s = eyeStyles({ kind: 'sbs' })!;
    expect(s.eye.transform).toBe('scaleX(0.5)');
    expect(s.eye.width).toBe('100vw');
    expect(s.outer.left).toBe('-50vw');
    expect(s.outer.WebkitBoxReflect).toBe('right -50vw linear-gradient(to right, #000 50%, transparent 50%)');
    expect(s.heightShare).toBe(1);
  });
});

describe('Settings says what it read', () => {
  it('names each screen’s frame-packing state', () => {
    const lines = screens3DRead([
      { name: 'Projector', width: 1920, height: 2205, modes: [] },
      { name: 'TV', width: 3840, height: 2160, modes: [{ width: 1920, height: 2205 }] },
      { name: 'Monitor', width: 2560, height: 1440, modes: [{ width: 2560, height: 1440 }] },
    ]);
    expect(lines[0]).toContain('is in 1920×2205');
    expect(lines[1]).toContain('offers 1920×2205');
    expect(lines[2]).toContain('no frame-packing mode');
  });
});

describe('subtitles drawn by the page', () => {
  it('at mpv’s proportions and the reader’s choices', () => {
    const plain = stereoSubStyle({ size: 'normal', box: false, colour: 'white', outline: 'normal', shadow: false });
    expect(plain.fontSize).toBe('5.278cqh');
    expect(plain.color).toBe('#ffffff');
    expect(plain.WebkitTextStroke).toBe('0.833cqh #000');
    const boxed = stereoSubStyle({ size: 'larger', box: true, colour: 'yellow', outline: 'strong', shadow: true });
    expect(boxed.fontSize).toBe('8.444cqh');
    expect(boxed.color).toBe('#ffff00');
    expect(boxed.background).toBe('rgba(0, 0, 0, 0.75)');
    expect(boxed.textShadow).toContain('rgba(0, 0, 0, 0.5)');
  });
});
