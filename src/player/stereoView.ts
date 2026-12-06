/**
 * A 3D film on screen: in real 3D where the screen takes it (phase 2), else in
 * 2D — the left eye, full size, at the film's own shape (phase 1). Which files
 * are 3D is `library/stereo.ts`'s to say; which output, and the layout drawn
 * for it, `stereoOutput.ts`'s (notes/3D.md).
 *
 * 2D: mpv cuts out one eye on the graphics card — `video-crop`, then
 * `video-aspect-override` for the shape the eye is meant to have, given as the
 * whole frame's shape, which mpv applies before the crop. Measured against the
 * filter way (`vf=lavfi=[stereo3d=sbsl:ml]`, a copy back to the processor):
 * HISTORY.md, "3D shown in 2D: a crop on the graphics card".
 *
 * 3D: no crop; a user shader on mpv's `MAIN` hook lays the eyes out (frame
 * packing, or a file stored one way for a screen that takes the other), and
 * `video-aspect-override` gives the laid-out frame's shape. The page over the
 * picture is drawn once per eye (`Player.tsx`, `.stereo-out`), and so are text
 * subtitles: mpv's own drawing of them would land once across the whole frame
 * — in one eye, or in the gap — so the page draws them instead
 * (`StereoSubtitles.tsx`). Picture subtitles (PGS, VobSub) have no text and
 * stay mpv's, drawn once; the details panel says so.
 *
 * All of these are runtime options mpv keeps from one file to the next, so
 * they are put on as every file starts, and again when the screen changes
 * (a switch to a frame-packing mode, full screen on or off).
 *
 * An mpv that refuses `video-crop` (before 0.37) plays the file as stored,
 * and the details panel says so — never "shown in 2D". MVC (3D Blu-ray) needs
 * nothing: mpv decodes only its base view, the left eye.
 */
import { invoke } from '@tauri-apps/api/core';
import { capabilitiesNow, loadCapabilities } from '../capabilities';
import { fileFacts } from '../ui/badges';
import { getSetting } from '../metadata/api';
import { leftEye, stereoLayoutLabel, stereoOf, type EyeView, type Stereo } from '../library/stereo';
import { isPictureFullscreen, mpvCommand, mpvGet } from './engine';
import { noteChosen } from './chosenOptions';
import {
  chooseOutput,
  isOffWhy,
  outputPlan,
  parseStereoSetting,
  STEREO_OUTPUT_KEY,
  type StereoOutput,
} from './stereoOutput';

/** What was done for the film playing now: null for a 2D film (or an unknown one). */
export interface StereoShown {
  stereo: Stereo;
  eye: EyeView | null;
  /** The left eye is what is on screen: cropped, or MVC's base view. */
  inTwoD: boolean;
  /** The output in use; `2d` for phase 1. */
  output: StereoOutput;
  /** Why that output, in words. */
  why: string | null;
}

let shown: StereoShown | null = null;
/** The film's facts, kept for a later look at the screen (refreshStereo). */
let film: { stereo: Stereo; eye: EyeView | null; video: { width: number; height: number } | null } | null =
  null;
/** The shader file mpv was given, to take off again. */
let shaderOn: string | null = null;

const listeners = new Set<(output: StereoOutput) => void>();
const TWO_D: StereoOutput = { kind: '2d' };

/** The film playing now, for the details panel. */
export const stereoShown = (): StereoShown | null => shown;

/** The output in use now, for the page laid over the picture. */
export const stereoOutputNow = (): StereoOutput => shown?.output ?? TWO_D;

/** Hear the output change, until the returned function is called. */
export function onStereoOutput(listener: (output: StereoOutput) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function tell(): void {
  const output = stereoOutputNow();
  for (const l of listeners) l(output);
}

/**
 * A screen mode for self-tests on a PC with no frame-packing mode
 * (selftest.ts `stereoScreen`): the layout drawn as if the screen were in it.
 * Never set by the app itself.
 */
let testScreen: { width: number; height: number } | null = null;
export function setStereoTestScreen(mode: { width: number; height: number } | null): void {
  testScreen = mode;
}

/** The current film is 3D with two eyes Skrin can lay out: worth a frame-packing mode. */
export const stereoWantsPacking = (): boolean => !!film?.eye && !!capabilitiesNow()?.stereo_output;

/** mpv's own values for "no crop" and "the file's own shape". */
const NO_CROP = '';
const OWN_SHAPE = 'no';

async function set(name: string, value: string): Promise<void> {
  await mpvCommand('set', [name, value]);
  noteChosen(name, value === '' ? '(none)' : value);
}

async function setShader(path: string | null): Promise<void> {
  if (shaderOn === path) return;
  if (shaderOn) {
    await mpvCommand('change-list', ['glsl-shaders', 'remove', shaderOn]).catch(() => undefined);
    shaderOn = null;
  }
  if (path) {
    await mpvCommand('change-list', ['glsl-shaders', 'append', path]);
    shaderOn = path;
  }
  noteChosen('glsl-shaders', path ?? '(none)');
}

async function screenMode(): Promise<{ width: number; height: number } | null> {
  if (testScreen) return testScreen;
  // The picture's screen: on Linux mpv's own window, by mpv's name for it.
  let name: string | null = null;
  if (capabilitiesNow()?.mpv_video.own_window) {
    const names = await mpvGet<string>('display-names', 'string').catch(() => null);
    name = names?.split(',')[0]?.trim() || null;
  }
  const s = await invoke<{ width: number; height: number }>('screen_now', { screen: name }).catch(
    () => null
  );
  return s && s.width > 0 && s.height > 0 ? { width: s.width, height: s.height } : null;
}

async function show2D(stereo: Stereo, eye: EyeView | null, why: string | null): Promise<void> {
  await setShader(null).catch(() => undefined);
  let inTwoD = stereo.layout === 'mvc';
  try {
    if (eye) {
      await set('video-crop', eye.crop);
      await set('video-aspect-override', eye.frameAspect.toFixed(6));
      inTwoD = true;
      console.log(`3D: ${stereo.layout} file, left eye ${eye.crop} at ${eye.aspect.toFixed(3)}`);
    } else {
      await set('video-crop', NO_CROP);
      await set('video-aspect-override', OWN_SHAPE);
    }
  } catch (e) {
    // An mpv without `video-crop`: shown as stored, and said so.
    console.warn('3D: this mpv cannot crop the picture; shown as stored', e);
    if (eye) {
      await mpvCommand('set', ['video-aspect-override', OWN_SHAPE]).catch(() => undefined);
      inTwoD = false;
    }
  }
  shown = { stereo, eye, inTwoD, output: TWO_D, why };
}

/** Choose and put on the output for the film kept in `film`. Never throws. */
async function applyOutput(): Promise<StereoShown | null> {
  if (!film) {
    await setShader(null).catch(() => undefined);
    await set('video-crop', NO_CROP).catch(() => undefined);
    await set('video-aspect-override', OWN_SHAPE).catch(() => undefined);
    shown = null;
    tell();
    return null;
  }
  const { stereo, eye, video } = film;
  // Not known is not offered: 2D plays everywhere.
  await loadCapabilities().catch(() => undefined);
  const system = capabilitiesNow();
  const off = system?.stereo_output ? null : (system?.system ?? 'this system');
  const [setting, screen, fullscreen] = await Promise.all([
    getSetting(STEREO_OUTPUT_KEY).then(parseStereoSetting).catch(() => parseStereoSetting(null)),
    eye ? screenMode() : Promise.resolve(null),
    eye ? isPictureFullscreen().catch(() => false) : Promise.resolve(false),
  ]);
  const choice = chooseOutput({ stereo, eye, setting, screen, fullscreen, off });
  const plan = choice && eye && video ? outputPlan(choice.output, stereo, eye, video) : null;
  if (!choice || !plan || !eye) {
    await show2D(stereo, eye, choice?.why ?? null);
    tell();
    return shown;
  }
  try {
    const path = plan.shader ? await invoke<string>('stereo_shader', { text: plan.shader }) : null;
    await set('video-crop', NO_CROP);
    await setShader(path);
    await set('video-aspect-override', plan.aspect.toFixed(6));
    shown = { stereo, eye, inTwoD: false, output: choice.output, why: choice.why };
    console.log(`3D: ${choice.output.kind} output (${choice.why})${path ? `, layout ${path}` : ''}`);
  } catch (e) {
    // Fails safe: the left eye in 2D, and said why.
    console.warn('3D: the 3D layout could not be put on; shown in 2D', e);
    await show2D(stereo, eye, 'the 3D layout could not be put on');
  }
  tell();
  return shown;
}

/**
 * Put the output on before `fileId` opens, or take the last film's off.
 * Never throws: a film is played whatever happens here.
 */
export async function applyStereo(fileId: number | null): Promise<StereoShown | null> {
  const facts = fileId === null ? null : await fileFacts(fileId).catch(() => null);
  const stereo = stereoOf(facts);
  const video = facts?.details?.video ?? null;
  const eye = stereo && video ? leftEye(stereo, video) : null;
  film = stereo
    ? { stereo, eye, video: video ? { width: video.width, height: video.height } : null }
    : null;
  return applyOutput();
}

/** Look at the screen again — after a switch, or full screen on or off. */
export async function refreshStereo(): Promise<void> {
  if (!film?.eye) return;
  await applyOutput();
}

/** The player closed: the page goes back to one picture. mpv's options stay for the next file. */
export function stereoPlayerClosed(): void {
  film = null;
  shown = null;
  tell();
}

/** The details panel's line: what the file is and how it is shown. */
export function describeStereo(s: StereoShown | null): { value: string; note?: string } | null {
  if (!s) return null;
  const fromName = s.stereo.from === 'name' ? 'read from the file’s name' : undefined;
  if (s.stereo.layout === 'mvc') {
    return { value: '3D Blu-ray, shown in 2D', note: 'the base view; the second view is not decoded' };
  }
  const layoutWords = stereoLayoutLabel(s.stereo, s.eye).toLowerCase();
  const out = s.output;
  if (out.kind !== '2d') {
    const value =
      out.kind === 'packed'
        ? `3D film, frame packed (${out.mode.width}×${out.mode.height})`
        : out.kind === 'sbs'
          ? '3D film, side by side to the screen'
          : '3D film, top and bottom to the screen';
    return {
      value,
      note: [s.why, layoutWords, fromName, 'text subtitles drawn in each eye; picture subtitles once']
        .filter(Boolean)
        .join(' · '),
    };
  }
  if (s.inTwoD) {
    // No 3D output on this system: said in the line itself, not on pointing.
    const off = s.why && isOffWhy(s.why) ? s.why : null;
    return {
      value: off ?? '3D film, shown in 2D (left eye)',
      note: [layoutWords, fromName, s.why && !off ? `not in 3D: ${s.why}` : undefined]
        .filter(Boolean)
        .join(' · ') || undefined,
    };
  }
  const layout = s.eye ? '' : ` (${layoutWords})`;
  return {
    value: `3D film${layout}, shown as stored`,
    note: [fromName, s.eye ? 'this mpv cannot cut out one eye' : 'no 2D view for this layout']
      .filter(Boolean)
      .join(' · '),
  };
}
