import { describe, expect, it } from 'vitest';
import { newEvents } from './mpvMouse';
import { parsePad } from './mpvPad';

describe('a controller read by mpv (mouse.lua)', () => {
  it('reads presses and releases, as text or as user-data gives it back', () => {
    const events = [
      { seq: 4, control: 'y', down: true },
      { seq: 5, control: 'y', down: false },
    ];
    expect(parsePad('4 y down;5 y up')).toEqual(events);
    expect(parsePad('"4 y down;5 y up"')).toEqual(events);
    expect(newEvents(parsePad('4 y down;5 y up'), 4)).toEqual([events[1]]);
  });

  it('skips what it does not know', () => {
    expect(parsePad('1 x down;2 a held;b down;')).toEqual([]);
    expect(parsePad(null)).toEqual([]);
    expect(parsePad('"half')).toEqual([]);
  });
});
