import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STYLE,
  mpvStyleOptions,
  nextSize,
  parseStyles,
  styleFor,
  UNKNOWN_SCREEN,
} from './subtitleStyle';

const plain = {
  borderStyle: 'outline-and-shadow',
  backColor: '#00000000',
  borderColor: '#FF000000',
  color: '#FFFFFFFF',
  borderSize: '3',
  shadowOffset: '0',
};
const asMpvHad: [string, string][] = [
  ['sub-color', '#FFFFFFFF'],
  ['sub-border-size', '3'],
  ['sub-shadow-offset', '0'],
];

describe('subtitle size and box', () => {
  it('keeps one style per screen, and a screen never set is the default', () => {
    const styles = parseStyles(
      JSON.stringify({ tv: { size: 'larger', box: true }, [UNKNOWN_SCREEN]: { size: 'small' } })
    );
    expect(styleFor(styles, 'tv')).toEqual({ ...DEFAULT_STYLE, size: 'larger', box: true });
    expect(styleFor(styles, null)).toEqual({ ...DEFAULT_STYLE, size: 'small' });
    expect(styleFor(styles, 'desk')).toEqual(DEFAULT_STYLE);
  });

  it('reads a damaged value as the default, never as a guess', () => {
    expect(parseStyles('{not json')).toEqual({});
    expect(parseStyles('[1,2]')).toEqual({});
    expect(styleFor(parseStyles(JSON.stringify({ tv: { size: 'huge' } })), 'tv')).toEqual(
      DEFAULT_STYLE
    );
  });

  it('goes up a size, and from the largest back to the smallest', () => {
    expect(nextSize('normal')).toBe('large');
    expect(nextSize('larger')).toBe('small');
  });

  it("sets mpv's scale and box, and puts back what mpv had when the box goes", () => {
    const large = { ...DEFAULT_STYLE, size: 'large' as const, box: true };
    expect(mpvStyleOptions(large, plain)).toEqual([
      ['sub-scale', '1.3'],
      ['sub-border-style', 'background-box'],
      ['sub-back-color', '#C0000000'],
      ...asMpvHad,
    ]);
    expect(mpvStyleOptions(large, plain, true)).toEqual([
      ['sub-scale', '1.3'],
      ['sub-border-style', 'opaque-box'],
      ['sub-border-color', '#C0000000'],
      ...asMpvHad,
    ]);
    expect(mpvStyleOptions(DEFAULT_STYLE, plain)).toEqual([
      ['sub-scale', '1'],
      ['sub-border-style', 'outline-and-shadow'],
      ['sub-back-color', '#00000000'],
      ['sub-border-color', '#FF000000'],
      ...asMpvHad,
    ]);
  });

  it('draws yellow, a strong outline and a shadow, and white, normal and off put back what mpv had', () => {
    const readable = { ...DEFAULT_STYLE, colour: 'yellow' as const, outline: 'strong' as const, shadow: true };
    expect(mpvStyleOptions(readable, plain).slice(-3)).toEqual([
      ['sub-color', '#FFFF00'],
      ['sub-border-size', '5'],
      ['sub-shadow-offset', '2'],
    ]);
    const stored = parseStyles(JSON.stringify({ tv: readable, old: { size: 'large', box: false } }));
    expect(styleFor(stored, 'tv')).toEqual(readable);
    // A style kept before these existed reads as white, normal, no shadow.
    expect(styleFor(stored, 'old')).toEqual({ ...DEFAULT_STYLE, size: 'large' });
  });
});
