import { describe, expect, it } from 'vitest';
import { noteText } from './watchTime';

describe('the watch-time note', () => {
  it('says 1 minute, not 1 minutes', () => {
    expect(noteText(30)).toBe('1 minute of watch time left today.');
    expect(noteText(60)).toBe('1 minute of watch time left today.');
    expect(noteText(61)).toBe('2 minutes of watch time left today.');
    expect(noteText(600)).toBe('10 minutes of watch time left today.');
  });
  it('says when it is used up', () => {
    expect(noteText(0)).toMatch(/used up/);
    expect(noteText(-5)).toMatch(/used up/);
  });
});
