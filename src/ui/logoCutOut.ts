/**
 * Studio logos with their lettering cut out of a solid plate.
 *
 * The badges show every studio logo in white (`.media-badge-logo` in marks.css),
 * which turns every pixel that is not see-through white. That is right for
 * most logos — lettering or a mark on nothing — and wrong for a logo whose
 * name is light lettering on a solid plate: the plate and its lettering became
 * one white block, the name gone (owner, 2026-10-09). For those, the lettering
 * is cut out of the white instead, the way the logo itself reads.
 *
 * Deliberately narrow: only near-white lettering on a clearly darker plate,
 * the two clearly apart. A shaded mark has a range of greys rather than two
 * colours, and cutting its lighter half out broke it into pieces; anything not
 * plainly a plate keeps the plain white it had, so no logo looks worse.
 *
 * One more case, separate and safe: a logo with nothing see-through at all (a
 * dark rectangle with the name on it). Whitened it is a featureless white
 * block whatever its lettering, so nothing is lost by taking the plate away
 * instead: what differs from the plate shows in white, the plate itself
 * disappears (`plateBrightness`, `removePlate`).
 *
 * And one more: a light outline with a dark plate inside it, and the
 * lettering in the light colour too — the Warner Bros. shield, gold on blue.
 * Whitened, outline, plate and letters are one white shield. Here the light
 * part is the logo and the plate is only its ground, so the light part shows
 * in white and the plate goes see-through, as the logo's own one-colour
 * version does (`enclosedPlateSplit`, `keepLight`). What makes it safe is that
 * the plate is *enclosed*: it never touches the logo's see-through
 * surroundings. Dark lettering on nothing touches them everywhere, so a logo
 * whose dark part is its name can never lose it this way.
 *
 * Last, whatever was done: a logo whose white would fill (nearly) its whole
 * box is a picture, not a mark — a photograph, a gradient, a plate in many
 * colours that none of the above recognises. In white it is a blank square
 * (owner, 2026-11-25), so the studio's name is shown instead, in Skrin's own
 * lettering (`isBlock`).
 *
 * The same for a shape that is not a square: a shield of many colours, a disc
 * with the name in it, a round badge. Its box has empty corners, so it is no
 * block, but in white it is a blank shield: everything it said was inside
 * (`isBlankShape`).
 */
import { convertFileSrc } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { isRemote, proxyNow, remoteImage } from '../net/proxy';
import { offlineNow } from '../net/offline';

/** Bins for the brightness histogram. */
const BINS = 64;
/** A pixel at least this opaque is part of the logo. */
const SOLID = 128;
/** How cleanly the logo splits into two brightnesses (Otsu's measure, 0–1). */
const TWO_TONE = 0.85;
/** The lighter part must be near white: lettering, not a second colour. */
const LETTERING = 0.85;
/** And clearly brighter than the plate. */
const CONTRAST = 0.5;
/** The lettering is a part of the logo, not most of it or a speck. */
const SHARE_MIN = 0.05;
const SHARE_MAX = 0.7;
/** Softens the cut over this much brightness either side of the split. */
const FEATHER = 0.1;

const luminance = (r: number, g: number, b: number) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** How a logo's solid pixels split into two brightnesses (Otsu), or null. */
function twoTones(
  pixels: Uint8ClampedArray
): { separation: number; dark: number; light: number; share: number } | null {
  const hist = new Array<number>(BINS).fill(0);
  let n = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < SOLID) continue;
    const l = luminance(pixels[i], pixels[i + 1], pixels[i + 2]);
    hist[Math.min(BINS - 1, Math.floor(l * BINS))]++;
    n++;
  }
  if (n < 50) return null;

  const total = hist.reduce((sum, h, i) => sum + (i + 0.5) * h, 0);
  const mean = total / n;
  const variance = hist.reduce((sum, h, i) => sum + h * (i + 0.5 - mean) ** 2, 0) / n;
  if (variance === 0) return null;

  // Otsu: the split that leaves the two sides most apart.
  let best = { between: 0, dark: 0, light: 0, share: 0 };
  let below = 0;
  let belowSum = 0;
  for (let t = 0; t < BINS - 1; t++) {
    below += hist[t];
    belowSum += (t + 0.5) * hist[t];
    if (below === 0 || below === n) continue;
    const dark = belowSum / below;
    const light = (total - belowSum) / (n - below);
    const w = below / n;
    const between = w * (1 - w) * (dark - light) ** 2;
    if (between > best.between) {
      best = { between, dark: dark / BINS, light: light / BINS, share: 1 - w };
    }
  }
  const { between, dark, light, share } = best;
  return { separation: between / variance, dark, light, share };
}

/**
 * The brightness above which a pixel is lettering to cut out, or null when the
 * logo is not light lettering on a plate. `pixels` is RGBA, as a canvas gives.
 */
export function letteringSplit(pixels: Uint8ClampedArray): number | null {
  const tones = twoTones(pixels);
  if (!tones) return null;
  const { separation, dark, light, share } = tones;
  const plate =
    separation >= TWO_TONE &&
    light >= LETTERING &&
    light - dark >= CONTRAST &&
    share >= SHARE_MIN &&
    share <= SHARE_MAX;
  // Cut halfway between the two, not at the histogram's split, which can sit
  // right against the plate's colour when nothing lies between them.
  return plate ? (dark + light) / 2 : null;
}

/**
 * A logo this much of which is solid has nothing see-through to speak of.
 * 0.98 missed a white plate with black lettering at 0.978, its edge softened
 * to see-through (Weed Road Pictures); of the library's 443 studio logos,
 * none other lies between 0.962 and 0.98.
 */
const OPAQUE_SHARE = 0.97;
/** The plate is the biggest area of one brightness: at least this much. */
const PLATE_SHARE = 0.3;
/** A difference from the plate's brightness below this is still the plate… */
const PLATE_NOISE = 0.12;
/** …and from this much above it, the mark is shown in full. */
const PLATE_FULL = 0.37;

/**
 * The plate's brightness (0–1) for a logo that is solid all over and has one
 * plain colour behind its marks, or null for every other logo. `pixels` is RGBA.
 */
export function plateBrightness(pixels: Uint8ClampedArray): number | null {
  const hist = new Array<number>(BINS).fill(0);
  let n = 0;
  let solid = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    n++;
    if (pixels[i + 3] < 250) continue;
    solid++;
    const l = luminance(pixels[i], pixels[i + 1], pixels[i + 2]);
    hist[Math.min(BINS - 1, Math.floor(l * BINS))]++;
  }
  if (n < 50 || solid / n < OPAQUE_SHARE) return null;
  let mode = 0;
  for (let i = 1; i < BINS; i++) if (hist[i] > hist[mode]) mode = i;
  return hist[mode] / solid >= PLATE_SHARE ? (mode + 0.5) / BINS : null;
}

/** The logo in white with its plate see-through, in place. */
export function removePlate(pixels: Uint8ClampedArray, plate: number): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const l = luminance(pixels[i], pixels[i + 1], pixels[i + 2]);
    const shown = Math.min(1, Math.max(0, (Math.abs(l - plate) - PLATE_NOISE) / (PLATE_FULL - PLATE_NOISE)));
    pixels[i] = pixels[i + 1] = pixels[i + 2] = 255;
    pixels[i + 3] = Math.round(pixels[i + 3] * shown);
  }
}

/** The logo in white with its lettering see-through, in place. */
export function cutOut(pixels: Uint8ClampedArray, split: number): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const l = luminance(pixels[i], pixels[i + 1], pixels[i + 2]);
    const cut = Math.min(1, Math.max(0, (l - (split - FEATHER)) / (2 * FEATHER)));
    pixels[i] = pixels[i + 1] = pixels[i + 2] = 255;
    pixels[i + 3] = Math.round(pixels[i + 3] * (1 - cut));
  }
}

/**
 * The most of a plate's pixels that may touch the see-through surroundings
 * and still count as enclosed: anti-aliasing, not an open edge. The Warner
 * Bros. shield measures 0; of 40 other real studio logos, the lowest was 0.019.
 */
const ENCLOSED = 0.005;

/**
 * The brightness that splits a light outline from the dark plate it encloses,
 * or null for every other logo. `pixels` is RGBA, `width` the logo's width.
 */
export function enclosedPlateSplit(pixels: Uint8ClampedArray, width: number): number | null {
  const tones = twoTones(pixels);
  if (!tones) return null;
  const { separation, dark, light, share } = tones;
  if (
    separation < TWO_TONE ||
    light - dark < CONTRAST ||
    share < PLATE_SHARE ||
    share > 1 - PLATE_SHARE
  ) {
    return null;
  }
  const split = (dark + light) / 2;
  const height = Math.floor(pixels.length / 4 / width);
  const solidAt = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && pixels[(y * width + x) * 4 + 3] >= SOLID;
  let plate = 0;
  let touching = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (pixels[i + 3] < SOLID || luminance(pixels[i], pixels[i + 1], pixels[i + 2]) >= split) {
        continue;
      }
      plate++;
      if (!solidAt(x - 1, y) || !solidAt(x + 1, y) || !solidAt(x, y - 1) || !solidAt(x, y + 1)) {
        touching++;
      }
    }
  }
  return plate > 0 && touching / plate <= ENCLOSED ? split : null;
}

/** The logo's light part in white with the plate see-through, in place. */
export function keepLight(pixels: Uint8ClampedArray, split: number): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const l = luminance(pixels[i], pixels[i + 1], pixels[i + 2]);
    const kept = Math.min(1, Math.max(0, (l - (split - FEATHER)) / (2 * FEATHER)));
    pixels[i] = pixels[i + 1] = pixels[i + 2] = 255;
    pixels[i + 3] = Math.round(pixels[i + 3] * kept);
  }
}

/**
 * A logo whose shown part is at least this share of its own box is a block.
 * Of a library's 447 studio logos, the 8 that drew as blank white measured
 * 0.93–1; the next, a mark with its lettering cut out, 0.86.
 */
const BLOCK = 0.9;

/**
 * Whether the logo, drawn in white as `pixels` (RGBA) say, would be a block
 * with nothing to read in it: what shows fills its own box.
 */
export function isBlock(pixels: Uint8ClampedArray, width: number): boolean {
  const height = Math.floor(pixels.length / 4 / width);
  let top = height;
  let bottom = -1;
  let left = width;
  let right = -1;
  let shown = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixels[(y * width + x) * 4 + 3] < SOLID) continue;
      shown++;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      if (x < left) left = x;
      if (x > right) right = x;
    }
  }
  if (shown < 50) return false;
  return shown / ((bottom - top + 1) * (right - left + 1)) >= BLOCK;
}

/** A solid shape: at least this much of what is inside its outline shows. */
const SHAPE_FILL = 0.99;
/** It is the logo: a name beside or under it would still be readable. */
const SHAPE_WHOLE = 0.9;
/** A colour this far from the one two pixels on is a line inside the logo. */
const LINE = 70;
/**
 * The lines inside, for each pixel of outline left. Of a library's 480 studio
 * logos, the blank shapes measured 4.8–15.8; the most among the rest was 2.5.
 */
const LINES_LOST = 3.5;

/** The pixels joined to `from` that `take` accepts, each taken once (it says so in `done`). */
function joined(
  from: number[],
  width: number,
  done: Uint8Array,
  take: (i: number) => boolean
): number[] {
  const found: number[] = [];
  const add = (i: number) => {
    if (i < 0 || i >= done.length || done[i] || !take(i)) return;
    done[i] = 1;
    found.push(i);
  };
  from.forEach(add);
  for (let at = 0; at < found.length; at++) {
    const i = found[at];
    if (i % width > 0) add(i - 1);
    if (i % width < width - 1) add(i + 1);
    add(i - width);
    add(i + width);
  }
  return found;
}

/**
 * Whether the logo is one solid shape in white with what it said lost inside:
 * `drawn` (RGBA, `width` wide) is what would show, `original` the logo itself.
 */
export function isBlankShape(
  original: Uint8ClampedArray,
  drawn: Uint8ClampedArray,
  width: number
): boolean {
  const height = Math.floor(drawn.length / 4 / width);
  const n = width * height;
  const solid = (i: number) => drawn[i * 4 + 3] >= SOLID;

  // See-through reached from the picture's edge is outside every outline.
  const outside = new Uint8Array(n);
  const rim: number[] = [];
  for (let x = 0; x < width; x++) rim.push(x, n - width + x);
  for (let y = 0; y < height; y++) rim.push(y * width, y * width + width - 1);
  joined(rim, width, outside, (i) => !solid(i));

  // The biggest piece of what is left.
  const seen = outside.slice();
  let inside = 0;
  let shape: number[] = [];
  for (let i = 0; i < n; i++) {
    if (seen[i]) continue;
    const piece = joined([i], width, seen, () => true);
    inside += piece.length;
    if (piece.length > shape.length) shape = piece;
  }
  if (shape.length < 50 || shape.length / inside < SHAPE_WHOLE) return false;

  const outline = new Uint8Array(n);
  let outlines = 0;
  let shown = 0;
  for (const i of shape) {
    if (!solid(i)) continue;
    shown++;
    const x = i % width;
    if (
      x === 0 ||
      x === width - 1 ||
      i < width ||
      i >= n - width ||
      !solid(i - 1) ||
      !solid(i + 1) ||
      !solid(i - width) ||
      !solid(i + width)
    ) {
      outline[i] = 1;
      outlines++;
    }
  }
  if (shown / shape.length < SHAPE_FILL) return false;

  const apart = (i: number, j: number) =>
    Math.hypot(
      original[i * 4] - original[j * 4],
      original[i * 4 + 1] - original[j * 4 + 1],
      original[i * 4 + 2] - original[j * 4 + 2]
    ) > LINE;
  const within = (j: number) => solid(j) && !outline[j];
  const near = [0, -1, 1, -width, width, -2, 2, -2 * width, 2 * width, 3, 3 * width];
  let lines = 0;
  for (const i of shape) {
    const x = i % width;
    // Clear of the outline and its soft edge, which are not lines inside.
    if (x < 2 || x > width - 4 || i < 2 * width || i >= n - 3 * width) continue;
    if (!near.every((step) => within(i + step))) continue;
    if (apart(i, i + 2) || apart(i, i + 2 * width)) lines++;
  }
  return lines / Math.max(1, outlines) >= LINES_LOST;
}

/**
 * How a logo is shown, its `pixels` (RGBA, `width` wide) changed in place when
 * that is `changed`: `plain` white as it is, or the studio's `name` instead.
 */
export function drawLogo(pixels: Uint8ClampedArray, width: number): 'plain' | 'changed' | 'name' {
  const original = pixels.slice();
  const split = letteringSplit(pixels);
  const enclosed = split === null ? enclosedPlateSplit(pixels, width) : null;
  const plate = split === null && enclosed === null ? plateBrightness(pixels) : null;
  if (split !== null) cutOut(pixels, split);
  else if (enclosed !== null) keepLight(pixels, enclosed);
  else if (plate !== null) removePlate(pixels, plate);
  if (isBlock(pixels, width) || isBlankShape(original, pixels, width)) return 'name';
  return split === null && enclosed === null && plate === null ? 'plain' : 'changed';
}

/** What to show for a logo: a drawn version of it, or the studio's name. */
export type LogoLook = { image: string } | 'name';

/** One look per logo, for as long as Skrin runs. */
const looked = new Map<string, Promise<LogoLook | null>>();

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // Both the cached copy (Tauri's asset protocol) and TMDB's answer with
    // Access-Control-Allow-Origin, so the pixels can be read.
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`logo did not load: ${src}`));
    img.src = src;
  });
}

/** A logo's pixels, from the first source that loads; null when none does. */
export async function logoPixels(
  sources: string[]
): Promise<{ canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; data: ImageData } | null> {
  for (const src of sources) {
    try {
      // In Keep everything on this computer, never one from the internet.
      if (isRemote(src) && (await offlineNow())) continue;
      // With the proxy on, a logo from the internet is fetched through it.
      const shown = isRemote(src) && (await proxyNow()).enabled ? await remoteImage(src) : src;
      const img = await load(shown);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context || canvas.width === 0) return null;
      context.drawImage(img, 0, 0);
      return { canvas, context, data: context.getImageData(0, 0, canvas.width, canvas.height) };
    } catch (e) {
      // Not loaded, or not readable: the next source, then as it is.
      console.warn('logo:', e);
    }
  }
  return null;
}

async function lookAt(sources: string[]): Promise<LogoLook | null> {
  const found = await logoPixels(sources);
  if (!found) return null;
  const { canvas, context, data } = found;
  const drawn = drawLogo(data.data, canvas.width);
  // Nothing to change: plain white, as drawn by the page (marks.css).
  if (drawn !== 'changed') return drawn === 'name' ? 'name' : null;
  context.putImageData(data, 0, 0);
  return { image: canvas.toDataURL('image/png') };
}

/**
 * The logo with its lettering cut out, or `'name'` for a logo that would be a
 * blank block, once it has been looked at — or null while looking, and for
 * every other logo, which then stays as it was.
 */
export function useLetteringCutOut(local: string | null, remote: string | null): LogoLook | null {
  const [image, setImage] = useState<LogoLook | null>(null);
  useEffect(() => {
    const sources = [local ? convertFileSrc(local) : null, remote].filter(
      (s): s is string => Boolean(s)
    );
    if (sources.length === 0) return;
    const key = sources.join('\n');
    let answer = looked.get(key);
    if (!answer) {
      answer = lookAt(sources);
      looked.set(key, answer);
    }
    let current = true;
    void answer.then((url) => {
      if (current) setImage(url);
    });
    return () => {
      current = false;
    };
  }, [local, remote]);
  return image;
}
