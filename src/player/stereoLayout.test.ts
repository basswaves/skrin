/**
 * The two-eye page's boxes. The app's WebKit on Linux (WebKitGTK, drawing on
 * the graphics card) neither lays a reflection's mask where Edge does nor
 * draws the second eye without a layer of its own, so the layout must need no
 * mask: the right-way copy lands on the second eye, every other copy off
 * screen.
 */
import { describe, expect, it } from 'vitest';
import { eyeStyles } from './stereoLayout';
import type { StereoOutput } from './stereoOutput';

const outputs: [StereoOutput, 'x' | 'y', number, number][] = [
  [{ kind: 'sbs' }, 'x', 0.5, 0.5],
  [{ kind: 'tab' }, 'y', 0.5, 0.5],
  [
    { kind: 'packed', mode: { width: 1920, height: 2205, eye: 1080, gap: 45 } },
    'y',
    1080 / 2205,
    1125 / 2205,
  ],
];

const number = (value: unknown) => parseFloat(String(value).replace(/^[a-z]+ /, ''));

describe('eyeStyles', () => {
  it.each(outputs)('%o: no mask, and only the right-way copy on screen', (output, axis, size, offset) => {
    const { outer, eye } = eyeStyles(output)!;
    const length = axis === 'x' ? 'width' : 'height';
    expect(String(outer.WebkitBoxReflect)).not.toContain('gradient');
    expect(eye.willChange).toBe('transform');

    // In screens (1 = 100vw or 100vh) along the axis.
    const box = number(outer[length]) / 100;
    const scale = output.kind === 'packed' ? 1 : size;
    const gap = (number(eye.WebkitBoxReflect) / 100) * scale;
    const o = number(outer.WebkitBoxReflect) / 100;
    expect(outer[axis === 'x' ? 'left' : 'top']).toBe(0);
    expect(eye[axis === 'x' ? 'left' : 'top']).toBe(0);
    const reflected = (x: number) => 2 * box + o - x;

    // The eye's mirror image, off screen; reflected again, on the second eye.
    const mirror = [size + gap, 2 * size + gap];
    expect(mirror[0]).toBeGreaterThanOrEqual(1);
    expect(reflected(mirror[1])).toBeCloseTo(offset, 3);
    expect(reflected(mirror[0])).toBeCloseTo(offset + size, 3);
    // The outer copy of the eye itself, mirrored: off screen.
    expect(reflected(size)).toBeGreaterThanOrEqual(1);
  });
});
