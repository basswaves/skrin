import { describe, expect, it } from 'vitest';
import { badgeCodec, chromaLabel, plainCodec } from './codecNames';

describe('video codec names', () => {
  it('names the newer formats by what they are', () => {
    expect(badgeCodec('vvc')).toBe('VVC');
    expect(badgeCodec('av1')).toBe('AV1');
    expect(badgeCodec('vp9')).toBe('VP9');
    expect(badgeCodec('prores')).toBe('ProRes');
    expect(badgeCodec('apv')).toBe('APV');
  });
  it('keeps the badge and sentence forms apart where they always were', () => {
    expect(badgeCodec('h264')).toBe('AVC');
    expect(plainCodec('h264')).toBe('H.264');
    expect(plainCodec('vvc')).toBe('VVC (H.266)');
  });
  it('shows an unknown codec by its own name, upper case, never a guess', () => {
    expect(badgeCodec('jpegxs')).toBe('JPEGXS');
    expect(plainCodec('jpegxs')).toBeNull(); // the caller's own fallback applies
  });
});

describe('chromaLabel', () => {
  it('says nothing for the usual 4:2:0 and for facts not read', () => {
    expect(chromaLabel('4:2:0')).toBeNull();
    expect(chromaLabel(null)).toBeNull();
    expect(chromaLabel(undefined)).toBeNull();
  });
  it('says 4:2:2 and 4:4:4', () => {
    expect(chromaLabel('4:2:2')).toBe('4:2:2');
    expect(chromaLabel('4:4:4')).toBe('4:4:4');
  });
});
