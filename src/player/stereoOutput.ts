/**
 * A 3D film in real 3D (notes/3D.md, phase 2): which output the screen takes,
 * and the layout drawn for it. Pure — what is done with it is `stereoView.ts`.
 *
 * Three outputs, and 2D (phase 1, the left eye) whenever none applies:
 *
 *  - **Frame packing.** The screen is in a 1920×2205 (or 1280×1470) mode — one
 *    a person made once in the graphics card's panel or with CRU; Skrin never
 *    makes one. The left eye on top, 45 (30) blank lines, the right eye below,
 *    each at 1:1 — many projectors and TVs switch to 3D on that mode by
 *    themselves. Read from the screen, so it needs no setting.
 *  - **Side by side / top and bottom**, passed through: for a screen set to
 *    show 3D that way (its 3D format chosen in its menu, or a VR headset
 *    showing the desktop in 3D). Only when Settings says so; off by default.
 *
 * Where the system cannot draw the page once per eye (`stereo_output`,
 * capabilities.ts: Linux, for now) every 3D film is 2D.
 *
 * All three only while the picture is full screen: they are layouts of the
 * whole screen, and in a window they would be a layout of part of it.
 *
 * The layout is a GPU pass — a libplacebo user shader on mpv's `MAIN` hook,
 * before mpv's own scaling — never a CPU filter. Each eye is sampled inside
 * its own half (no bleed across), with a Catmull-Rom kernel that gives the
 * stored pixel exactly where an eye is shown 1:1 (a full side-by-side or
 * top-and-bottom file in frame packing).
 */
import type { EyeView, Stereo } from '../library/stereo';

/** Settings → Screen → 3D. */
export type StereoSetting = 'auto' | 'sbs' | 'tab';
export const STEREO_OUTPUT_KEY = 'stereo_output';
export const DEFAULT_STEREO_SETTING: StereoSetting = 'auto';

export function parseStereoSetting(value: string | null | undefined): StereoSetting {
  return value === 'sbs' || value === 'tab' ? value : 'auto';
}

/** A frame-packing mode: the whole frame, one eye's height, the blank lines between. */
export interface PackedMode {
  width: number;
  height: number;
  eye: number;
  gap: number;
}

/** HDMI 1.4's frame-packing layouts, as a screen mode — 1080p first. */
export const PACKED_MODES: PackedMode[] = [
  { width: 1920, height: 2205, eye: 1080, gap: 45 },
  { width: 1280, height: 1470, eye: 720, gap: 30 },
];

/**
 * The frame-packing mode a screen is in, or null. AMD's panel is reported to
 * round 2205 to 2206 (3D.md); the screen refuses that, so it is not one.
 */
export function packedMode(width: number, height: number): PackedMode | null {
  return PACKED_MODES.find((m) => m.width === width && m.height === height) ?? null;
}

/** The best frame-packing mode a screen offers, for switching to; null if none. */
export function packedModeOffered(modes: { width: number; height: number }[]): PackedMode | null {
  return PACKED_MODES.find((p) => modes.some((m) => m.width === p.width && m.height === p.height)) ?? null;
}

export type StereoOutput =
  | { kind: '2d' }
  | { kind: 'packed'; mode: PackedMode }
  | { kind: 'sbs' }
  | { kind: 'tab' };

export interface OutputChoice {
  output: StereoOutput;
  /** Why, in words for the details panel. */
  why: string;
}

export interface OutputInput {
  stereo: Stereo | null;
  /** The left eye could be found (a side-by-side or top-and-bottom file of known size). */
  eye: EyeView | null;
  setting: StereoSetting;
  /** The mode the picture's screen is in now; null where it is not known. */
  screen: { width: number; height: number } | null;
  fullscreen: boolean;
  /** The system's name where it has no 3D output; null or absent where it has. */
  off?: string | null;
}

/** Why a system has no 3D output; the details panel shows it as it is. */
const offWhy = (system: string) => `3D output: off on ${system} for now — plays in 2D`;
export const isOffWhy = (why: string) => why.startsWith('3D output: off on ');

/** Which output a 3D film gets. Never 3D for a 2D film, and never on a guess. */
export function chooseOutput(input: OutputInput): OutputChoice | null {
  const { stereo, eye, setting, screen, fullscreen } = input;
  if (!stereo) return null;
  const twoD = (why: string): OutputChoice => ({ output: { kind: '2d' }, why });
  if (stereo.layout === 'mvc') return twoD('the second view of a 3D Blu-ray is not decoded');
  if (!eye) return twoD('no 3D output for this layout');
  if (input.off) return twoD(offWhy(input.off));
  const mode = screen ? packedMode(screen.width, screen.height) : null;
  if (mode || setting !== 'auto') {
    if (!fullscreen) return twoD('3D is shown full screen only');
  }
  if (mode) {
    return {
      output: { kind: 'packed', mode },
      why: `frame packing: the screen is in ${mode.width}×${mode.height}`,
    };
  }
  if (setting === 'sbs') {
    return { output: { kind: 'sbs' }, why: 'side by side: Settings says this screen shows 3D that way' };
  }
  if (setting === 'tab') {
    return {
      output: { kind: 'tab' },
      why: 'top and bottom: Settings says this screen shows 3D that way',
    };
  }
  return twoD(
    screen
      ? `the screen is in ${screen.width}×${screen.height}, not a frame-packing mode, and Settings does not say it shows 3D`
      : 'the screen’s mode is not known, and Settings does not say it shows 3D'
  );
}

/** A rectangle in pixels. */
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What mpv is told for an output: the shader (null: none needed) and the frame's shape. */
export interface OutputPlan {
  shader: string | null;
  /** `video-aspect-override` — the shape the (whole) frame is shown at. */
  aspect: number;
}

/** Where each eye is stored in the file: left eye first. */
function sourceEyes(stereo: Stereo, w: number, h: number): [Rect, Rect] {
  let a: Rect;
  let b: Rect;
  if (stereo.layout === 'sbs') {
    const ew = Math.floor(w / 2);
    a = { x: 0, y: 0, w: ew, h };
    b = { x: w - ew, y: 0, w: ew, h };
  } else {
    const eh = Math.floor(h / 2);
    a = { x: 0, y: 0, w, h: eh };
    b = { x: 0, y: h - eh, w, h: eh };
  }
  return stereo.inverted ? [b, a] : [a, b];
}

/** Where each eye goes in the output frame, and the frame's size. */
function outputEyes(output: StereoOutput, w: number, h: number): { size: [number, number]; eyes: [Rect, Rect] } {
  if (output.kind === 'packed') {
    const m = output.mode;
    return {
      size: [m.width, m.height],
      eyes: [
        { x: 0, y: 0, w: m.width, h: m.eye },
        { x: 0, y: m.eye + m.gap, w: m.width, h: m.eye },
      ],
    };
  }
  if (output.kind === 'sbs') {
    const ew = Math.floor(w / 2);
    return {
      size: [w, h],
      eyes: [
        { x: 0, y: 0, w: ew, h },
        { x: ew, y: 0, w: w - ew, h },
      ],
    };
  }
  const eh = Math.floor(h / 2);
  return {
    size: [w, h],
    eyes: [
      { x: 0, y: 0, w, h: eh },
      { x: 0, y: eh, w, h: h - eh },
    ],
  };
}

const f = (n: number) => (Number.isInteger(n) ? `${n}.0` : String(n));
const vec4 = (r: Rect) => `vec4(${f(r.x)}, ${f(r.y)}, ${f(r.w)}, ${f(r.h)})`;

/**
 * mpv's plan for a 3D output, or null for 2D. `video` is the file's stored
 * size. A file already stored the way the screen takes it needs no shader:
 * only its shape (a full side-by-side file squeezed to one eye's shape, as the
 * screen stretches each half back).
 */
export function outputPlan(
  output: StereoOutput,
  stereo: Stereo,
  eye: EyeView,
  video: { width: number; height: number }
): OutputPlan | null {
  if (output.kind === '2d') return null;
  const { width: w, height: h } = video;
  if (output.kind === 'packed') {
    return { shader: layoutShader(output, stereo, w, h), aspect: output.mode.width / output.mode.height };
  }
  const asStored = output.kind === stereo.layout && !stereo.inverted;
  return { shader: asStored ? null : layoutShader(output, stereo, w, h), aspect: eye.aspect };
}

/** The user shader that lays the two eyes out for `output`. */
export function layoutShader(output: StereoOutput, stereo: Stereo, w: number, h: number): string {
  const [srcL, srcR] = sourceEyes(stereo, w, h);
  const { size, eyes } = outputEyes(output, w, h);
  const [outL, outR] = eyes;
  return `//!HOOK MAIN
//!BIND HOOKED
//!DESC Skrin 3D layout (${output.kind}, ${stereo.layout}${stereo.inverted ? ', right eye first' : ''})
//!WIDTH ${size[0]}
//!HEIGHT ${size[1]}

// Each eye: where it is stored (x, y, w, h in the file's pixels) and where it
// goes (in this pass's output pixels). Generated by stereoOutput.ts.
const vec4 SRC_L = ${vec4(srcL)};
const vec4 SRC_R = ${vec4(srcR)};
const vec4 OUT_L = ${vec4(outL)};
const vec4 OUT_R = ${vec4(outR)};

// One stored pixel, clamped inside its own eye so the other eye never bleeds in.
vec4 tap(vec2 t, vec4 eye) {
    t = clamp(t, eye.xy, eye.xy + eye.zw - 1.0);
    return HOOKED_tex((t + 0.5) / HOOKED_size);
}

// Catmull-Rom: the stored pixel itself at a pixel's centre, so an eye shown
// at 1:1 is copied exactly.
vec4 sampleEye(vec2 p, vec4 eye) {
    vec2 c = p - 0.5;
    vec2 i = floor(c);
    vec2 x = c - i;
    vec2 w0 = x * (-0.5 + x * (1.0 - 0.5 * x));
    vec2 w1 = 1.0 + x * x * (-2.5 + 1.5 * x);
    vec2 w2 = x * (0.5 + x * (2.0 - 1.5 * x));
    vec2 w3 = x * x * (-0.5 + 0.5 * x);
    vec4 r[4];
    for (int k = 0; k < 4; k++) {
        float y = i.y - 1.0 + float(k);
        r[k] = tap(vec2(i.x - 1.0, y), eye) * w0.x + tap(vec2(i.x, y), eye) * w1.x
             + tap(vec2(i.x + 1.0, y), eye) * w2.x + tap(vec2(i.x + 2.0, y), eye) * w3.x;
    }
    return r[0] * w0.y + r[1] * w1.y + r[2] * w2.y + r[3] * w3.y;
}

bool inside(vec2 o, vec4 r) {
    return o.x >= r.x && o.y >= r.y && o.x < r.x + r.z && o.y < r.y + r.w;
}

vec4 hook() {
    // This pass's own size, written out: mpv's target size is the size the
    // picture is finally drawn at on screen, not this pass's (GOTCHAS).
    vec2 o = HOOKED_pos * vec2(${f(size[0])}, ${f(size[1])});
    if (inside(o, OUT_L)) return sampleEye(SRC_L.xy + (o - OUT_L.xy) * SRC_L.zw / OUT_L.zw, SRC_L);
    if (inside(o, OUT_R)) return sampleEye(SRC_R.xy + (o - OUT_R.xy) * SRC_R.zw / OUT_R.zw, SRC_R);
    return vec4(0.0, 0.0, 0.0, 1.0);
}
`;
}

/** The share of the window one eye's picture takes, for the page laid over it. */
export function eyeBoxes(output: StereoOutput): { second: 'x' | 'y'; size: number; offset: number } | null {
  switch (output.kind) {
    case 'packed':
      return {
        second: 'y',
        size: output.mode.eye / output.mode.height,
        offset: (output.mode.eye + output.mode.gap) / output.mode.height,
      };
    case 'sbs':
      return { second: 'x', size: 0.5, offset: 0.5 };
    case 'tab':
      return { second: 'y', size: 0.5, offset: 0.5 };
    default:
      return null;
  }
}

/** What Settings says it read of each connected screen, for 3D. */
export function screens3DRead(
  displays: { name: string; width: number; height: number; modes: { width: number; height: number }[] }[]
): string[] {
  return displays.map((d) => {
    const now = packedMode(d.width, d.height);
    if (now) return `${d.name} is in ${now.width}×${now.height}: 3D films are frame packed.`;
    const offered = packedModeOffered(d.modes);
    if (offered) {
      return `${d.name} offers ${offered.width}×${offered.height}: Skrin switches to it for a 3D film played full screen, unless Resolution is set to Never change it.`;
    }
    return `${d.name} has no frame-packing mode (1920×2205 or 1280×1470).`;
  });
}
