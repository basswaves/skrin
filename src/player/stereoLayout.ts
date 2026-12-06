/**
 * The player's page, once per eye, for a 3D output (notes/3D.md, phase 2).
 *
 * The controls, panels and subtitles must be seen by both eyes: drawn once
 * over a frame-packed or side-by-side picture they land in one eye, or across
 * the middle. The page is not rendered twice — two copies of every control
 * would be two focus trees for a remote — but shown twice, by the browser's
 * own reflection (`-webkit-box-reflect`, in Chromium and WebKit alike), which
 * copies pixels only: the second eye cannot be clicked or focused, and always
 * shows exactly what the first does, the focus ring included.
 *
 * A reflection is a mirror image, so the copy is a reflection of a
 * reflection: the eye's box (`.stereo-eye`) reflects itself a whole screen
 * further on; the box round both (`.stereo-out`) reflects that pair back, so
 * the right-way copy lands on the second eye and everything else off screen.
 * No mask: WebKitGTK lays one elsewhere than Edge does (GOTCHAS).
 *
 *  - Frame packing: the eye is the top 1080 (720) lines of the 2205 (1470),
 *    laid out at that size, unscaled; the copy starts 45 (30) lines below it.
 *  - Side by side / top and bottom: the page is laid out for the whole screen
 *    and squeezed into its half, as the screen stretches each half back.
 */
import type { CSSProperties } from 'react';
import { SUB_SIZES, type SubStyle } from './subtitleStyle';
import { eyeBoxes, type StereoOutput } from './stereoOutput';

export interface EyeStyles {
  outer: CSSProperties;
  eye: CSSProperties;
  /** The eye's share of the screen's height, for sizing the page (playerSize.ts). */
  heightShare: number;
}

const pc = (share: number) => Number((share * 100).toFixed(4));

/** The two boxes' styles for an output; null for 2D (the boxes then do nothing). */
export function eyeStyles(output: StereoOutput): EyeStyles | null {
  const boxes = eyeBoxes(output);
  if (!boxes) return null;
  const { second, size, offset } = boxes;
  // The page laid out at the eye's size (frame packing), or at the screen's
  // and squeezed into the eye (side by side, top and bottom).
  const squeezed = output.kind !== 'packed';
  const unit = second === 'x' ? 'vw' : 'vh';
  const along = second === 'x' ? { start: 'left', length: 'width' } : { start: 'top', length: 'height' };
  const across = second === 'x' ? { start: 'top', length: 'height' } : { start: 'left', length: 'width' };
  // A whole screen between the eye and its mirror image, and the pair
  // reflected back so that image's image starts where the second eye does.
  const reflectOffset = `${pc(offset - 2 * size - 1)}${unit}`;
  // The inner offset is measured before the squeeze.
  const innerOffset = `${pc(squeezed ? 1 / size : 1)}${unit}`;
  const outer: CSSProperties = {
    position: 'fixed',
    [along.start]: 0,
    [along.length]: `${pc(2 * size + 1)}${unit}`,
    [across.start]: 0,
    [across.length]: second === 'x' ? '100vh' : '100vw',
    WebkitBoxReflect: `${second === 'x' ? 'right' : 'below'} ${reflectOffset}`,
    pointerEvents: 'none',
  };
  const eye: CSSProperties = {
    position: 'absolute',
    [along.start]: 0,
    [along.length]: squeezed ? `100${unit}` : `${pc(size)}${unit}`,
    [across.start]: 0,
    [across.length]: '100%',
    transformOrigin: '0 0',
    // Also what makes the page's fixed and absolute boxes the eye's own.
    transform: squeezed ? `scale${second === 'x' ? 'X' : 'Y'}(${size})` : 'translate(0, 0)',
    WebkitBoxReflect: `${second === 'x' ? 'right' : 'below'} ${innerOffset}`,
    // A layer of its own: without one WebKitGTK leaves the second eye empty.
    willChange: 'transform',
    pointerEvents: 'auto',
    // Never `overflow: hidden` here: WebKit then clips the eye's own
    // reflection away, and the second eye is empty (GOTCHAS).
  };
  return { outer, eye, heightShare: !squeezed ? size : 1 };
}

/** mpv's defaults, as a share of the picture's height (its 720-line units). */
const FONT = 38 / 720;
const BORDER = 3 / 720;
const STRONG = 5 / 720;
const SHADOW = 2 / 720;
/** mpv's bottom margin under the last line, as a share of the height. */
export const SUB_MARGIN = 22 / 720;

/** Subtitles drawn by the page (StereoSubtitles.tsx): the CSS for a style, sizes in `cqh`, the height of the eye's picture. */
export function stereoSubStyle(style: SubStyle): CSSProperties {
  const scale = SUB_SIZES.find((s) => s.id === style.size)?.scale ?? 1;
  const pct = (share: number) => `${(share * 100 * scale).toFixed(3)}cqh`;
  const border = style.outline === 'strong' ? STRONG : BORDER;
  return {
    fontSize: pct(FONT),
    color: style.colour === 'yellow' ? '#ffff00' : '#ffffff',
    // Drawn under the fill, so the full width shows outside the letters, as mpv's.
    WebkitTextStroke: style.box ? undefined : `${pct(border * 2)} #000`,
    paintOrder: 'stroke fill',
    textShadow: style.shadow ? `${pct(SHADOW)} ${pct(SHADOW)} 0 rgba(0, 0, 0, 0.5)` : undefined,
    background: style.box ? 'rgba(0, 0, 0, 0.75)' : undefined,
  };
}
