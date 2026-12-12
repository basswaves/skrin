import { expect, it } from 'vitest';
import { counted } from './plural';

it('agrees with its number', () => {
  expect(counted(1, 'episode')).toBe('1 episode');
  expect(counted(0, 'episode')).toBe('0 episodes');
  expect(counted(2, 'file')).toBe('2 files');
  expect(counted(1, 'copy', 'copies')).toBe('1 copy');
});
