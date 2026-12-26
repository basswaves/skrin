import { describe, expect, it } from 'vitest';
import { keyLabel, keyLineText } from './keyLine';

const key = (k: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) =>
  keyLabel({ key: k, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

describe('keyLabel', () => {
  it('names letters as printed on the key, a capital with Shift', () => {
    expect(key('m')).toBe('M');
    expect(key('Z', { shiftKey: true })).toBe('Shift Z');
  });

  it('names the volume keys as a person reads them', () => {
    expect(key('-')).toBe('−');
    expect(key('=')).toBe('+');
    expect(key('+')).toBe('+');
    expect(key('0')).toBe('0');
  });

  it('puts Ctrl or Alt in front, but not for AltGr (Ctrl+Alt on Windows)', () => {
    expect(key('-', { ctrlKey: true })).toBe('Ctrl −');
    expect(key('[', { ctrlKey: true, altKey: true })).toBe('[');
    expect(key('ArrowUp', { altKey: true })).toBe('Alt Up');
    expect(key('ArrowDown', { altKey: true })).toBe('Alt Down');
    expect(key('Home', { altKey: true })).toBe('Alt Home');
    expect(key('ArrowUp')).toBe('Up');
    expect(key('Home')).toBe('Home');
  });

  it("names a remote's buttons by their own names", () => {
    expect(key('MediaFastForward')).toBe('Fast forward');
    expect(key('MediaPlayPause')).toBe('Play/Pause');
  });
});

it('the line is what happened, then the key', () => {
  expect(keyLineText('Sound off', 'M')).toBe('Sound off · M');
});
