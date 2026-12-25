/**
 * 3D films: which ones are, how their two eyes are stored, and how to show one
 * eye full size (notes/3D.md, phase 1).
 *
 * The file's own word first — the stream's stereo tag (Matroska `StereoMode`,
 * MP4 `st3d`) or an MVC stream, read by the probe (`probe.rs`, `Video::stereo`).
 * Only a file that says nothing falls back to its release name, the way the
 * source badge does: `HSBS`, `H-SBS`, `Half-SBS`, `FSBS`, `H-OU`, `HTAB`…
 * Marks that are also ordinary words or names (`SBS`, `HOU`, `FOU`, `OU`,
 * `TAB`, "Half Tab") count only with "3D" in the file's or a folder's name:
 * taken wrongly, a film loses half its picture. A bare "3D" is not enough
 * either: titles hold it ("… 3D"), and it does not say how the eyes are
 * stored, so nothing could be shown differently anyway.
 *
 * Half or full: a half side-by-side eye is squeezed to half its width (a
 * 1920×1080 file holds two 960×1080 eyes, each shown 16:9). A name may say
 * which; otherwise the eye's own shape does — no film is narrower than 4:3,
 * and a half side-by-side eye of even a 2.39 film is 1.2.
 *
 * Squeezed is a second question. A file can hold two whole 1920×1080 eyes and
 * still say its pixels are half as wide, so that the frame is 16:9: full
 * resolution, and each eye to be stretched all the same. Such files are named
 * "Half-SBS" (seen in a library), so the stored pixels say half or full, and a
 * name only settles a shape that could be either.
 */
import type { FileFacts, VideoDetails } from '../ui/badges';
import { releaseNames } from '../ui/badges';

/** `sbs`, `tab`, `mvc`, or ffprobe's own name for another layout. */
export type StereoLayout = 'sbs' | 'tab' | 'mvc' | (string & {});

export interface Stereo {
  layout: StereoLayout;
  /** The right eye comes first: left of, or above, the left eye. */
  inverted: boolean;
  /** Half or full resolution per eye, where a name says so; else measured (`leftEye`). */
  half: boolean | null;
  /** Where it was read: the file itself, or only its release name. */
  from: 'file' | 'name';
}

// Bounded by the separators release names use, so a word inside a title
// cannot match (as in release.ts).
const EDGE = String.raw`(?:^|[\s._\-\[\]()])`;
const END = String.raw`(?=$|[\s._\-\[\]()])`;
const word = (body: string) => new RegExp(`${EDGE}(?:${body})${END}`, 'i');

// No words: enough alone.
const HALF_SBS = word(String.raw`h-?sbs|half[\s._-]?sbs`);
const FULL_SBS = word(String.raw`f-?sbs|full[\s._-]?sbs`);
const HALF_TAB = word(String.raw`h-ou|h-?tab`);
const FULL_TAB = word(String.raw`f-ou|f-?tab`);
// Words and names too (a channel, a team, "fou"): only beside "3D".
const SBS = word('sbs');
const HALF_TAB_WORD = word(String.raw`hou|half[\s._-]?(?:ou|tab)`);
const FULL_TAB_WORD = word(String.raw`fou|full[\s._-]?(?:ou|tab)`);
const TAB = word('ou|tab');
const THREE_D = word('3d');

/** Whether a name says "3D"; "Auro-3D" is a sound format. */
const saysThreeD = (name: string) => THREE_D.test(name.replace(/auro[\s._-]?3d/gi, ' '));

/**
 * The layout a release name states, or null. `threeD`: it is already known to
 * be 3D, from a folder's name or from the file itself.
 */
export function stereoFromName(name: string, threeD = false): Stereo | null {
  const named = (layout: 'sbs' | 'tab', half: boolean | null): Stereo => ({
    layout,
    inverted: false,
    half,
    from: 'name',
  });
  if (HALF_SBS.test(name)) return named('sbs', true);
  if (FULL_SBS.test(name)) return named('sbs', false);
  if (HALF_TAB.test(name)) return named('tab', true);
  if (FULL_TAB.test(name)) return named('tab', false);
  if (!threeD && !saysThreeD(name)) return null;
  if (HALF_TAB_WORD.test(name)) return named('tab', true);
  if (FULL_TAB_WORD.test(name)) return named('tab', false);
  if (SBS.test(name)) return named('sbs', null);
  if (TAB.test(name)) return named('tab', null);
  return null;
}

/**
 * The file's 3D, or null for a 2D file — and for one that says nothing and
 * whose name says nothing either. Skrin never guesses.
 */
export function stereoOf(
  facts: Pick<FileFacts, 'details' | 'file_name' | 'parent_dir' | 'root_path' | 'folder_shared'> | null
): Stereo | null {
  if (!facts) return null;
  const stereo = facts.details?.video?.stereo ?? null;
  // The names (file, folder, the folder above) — the first that says anything.
  const names = releaseNames(facts);
  const threeD = stereo !== null || names.some(saysThreeD);
  const named = names.map((n) => stereoFromName(n, threeD)).find((s) => s !== null) ?? null;
  if (stereo) {
    // The file decides the layout; a name may still say half or full, if it
    // names the same layout.
    const half = named && named.layout === stereo.layout ? named.half : null;
    return { layout: stereo.layout, inverted: stereo.inverted, half, from: 'file' };
  }
  return named;
}

/** How to show the left eye alone: mpv's `video-crop` and the shape it is shown at. */
export interface EyeView {
  /** `WxH+X+Y`, mpv's `video-crop` form. */
  crop: string;
  /** Width over height the eye is shown at. */
  aspect: number;
  /**
   * mpv's `video-aspect-override` for it: the shape of the **whole** frame
   * that leaves the cut-out eye at `aspect`. mpv applies the override before
   * the crop (GOTCHAS, "`video-aspect-override` is the whole frame's shape").
   */
  frameAspect: number;
  /** Half resolution per eye — measured or named. */
  half: boolean;
}

/** An eye narrower than this, side by side, was squeezed to half its width. */
const HALF_SBS_BELOW = 1.3;
/** An eye wider than this, top and bottom, was squeezed to half its height. */
const HALF_TAB_ABOVE = 3.0;
/** Where a name says half, these: a 2.76 film's squeezed eye is 1.38, a 4:3 one's 2.67. */
const NAMED_HALF_SBS_BELOW = 1.5;
const NAMED_HALF_TAB_ABOVE = 2.6;

/** The left eye of a side-by-side or top-and-bottom file; null for any other layout. */
export function leftEye(
  stereo: Stereo,
  video: Pick<VideoDetails, 'width' | 'height' | 'aspect_ratio'>
): EyeView | null {
  const { width: w, height: h } = video;
  if (!(w > 1 && h > 1)) return null;
  // The pixel's own shape, from the stored figure (which includes it).
  const pixel = video.aspect_ratio ? video.aspect_ratio / (w / h) : 1;
  if (stereo.layout === 'sbs') {
    const eyeW = Math.floor(w / 2);
    const eye = (eyeW * pixel) / h;
    const below = stereo.half ? NAMED_HALF_SBS_BELOW : HALF_SBS_BELOW;
    const half = eyeW / h < below;
    const squeezed = eye < below;
    const x = stereo.inverted ? w - eyeW : 0;
    const aspect = squeezed ? eye * 2 : eye;
    return { crop: `${eyeW}x${h}+${x}+0`, aspect, frameAspect: (aspect * w) / eyeW, half };
  }
  if (stereo.layout === 'tab') {
    const eyeH = Math.floor(h / 2);
    const eye = (w * pixel) / eyeH;
    const above = stereo.half ? NAMED_HALF_TAB_ABOVE : HALF_TAB_ABOVE;
    const half = w / eyeH > above;
    const squeezed = eye > above;
    const y = stereo.inverted ? h - eyeH : 0;
    const aspect = squeezed ? eye / 2 : eye;
    return { crop: `${w}x${eyeH}+0+${y}`, aspect, frameAspect: (aspect * eyeH) / h, half };
  }
  return null;
}

/**
 * The picture's size for naming its resolution: the frame, but one eye of a
 * film that holds two whole ones. Two 1920×1080 eyes side by side are a 1080p
 * film in a 3840-wide frame, not a 4K one. A half-resolution film keeps its
 * frame's size, the format it was made to fit.
 */
export function pictureSize(
  facts: Parameters<typeof stereoOf>[0]
): { width: number; height: number } | null {
  const video = facts?.details?.video;
  if (!video || !(video.width > 0 && video.height > 0)) return null;
  const { width, height } = video;
  const stereo = stereoOf(facts);
  const eye = stereo && leftEye(stereo, video);
  if (!stereo || !eye || eye.half) return { width, height };
  return stereo.layout === 'sbs'
    ? { width: Math.floor(width / 2), height }
    : { width, height: Math.floor(height / 2) };
}

/** The layout in words: `Side by side · half`, `3D Blu-ray (MVC)`, `Frame alternate`. */
export function stereoLayoutLabel(stereo: Stereo, eye: EyeView | null): string {
  const half = eye?.half ?? stereo.half;
  const size = half === null ? '' : half ? ' · half' : ' · full';
  if (stereo.layout === 'sbs') return `Side by side${size}`;
  if (stereo.layout === 'tab') return `Top and bottom${size}`;
  if (stereo.layout === 'mvc') return '3D Blu-ray (MVC)';
  return stereo.layout.charAt(0).toUpperCase() + stereo.layout.slice(1);
}
