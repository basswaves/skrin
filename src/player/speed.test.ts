import { beforeEach, describe, expect, it, vi } from 'vitest';

/** mpv's properties as the fake engine below keeps them. */
const props: Record<string, string> = {};
const sets: string[] = [];
vi.mock('./engine', () => ({
  hasMpv: () => true,
  mpvCommand: async (name: string, args: string[]) => {
    if (name === 'set') {
      props[args[0]] = args[1];
      sets.push(`${args[0]}=${args[1]}`);
    }
  },
  readProperty: async (name: string) =>
    name in props ? (name === 'speed' ? Number(props[name]) : props[name]) : null,
}));

import {
  atNormal,
  resetSpeed,
  setSpeed,
  spdifForSpeed,
  spdifHeldForSpeed,
  speedLabel,
  SPEEDS,
  stepSpeed,
} from './speed';

beforeEach(async () => {
  await setSpeed(1);
  for (const k of Object.keys(props)) delete props[k];
  sets.length = 0;
});

describe('steps', () => {
  it('go 0.5× to 2× and stop at either end', () => {
    expect(SPEEDS[0]).toBe(0.5);
    expect(SPEEDS[SPEEDS.length - 1]).toBe(2);
    expect(stepSpeed(1, 1)).toBe(1.25);
    expect(stepSpeed(1, -1)).toBe(0.75);
    expect(stepSpeed(2, 1)).toBe(2);
    expect(stepSpeed(0.5, -1)).toBe(0.5);
    // A speed between steps goes to the next step its way.
    expect(stepSpeed(1.1, 1)).toBe(1.25);
    expect(stepSpeed(1.1, -1)).toBe(1);
  });

  it('are said as people write them', () => {
    expect(speedLabel(1.5)).toBe('1.5×');
    expect(speedLabel(0.75)).toBe('0.75×');
    expect(speedLabel(1)).toBe('1×');
    expect(atNormal(1.0000001)).toBe(true);
  });
});

describe('sound sent untouched', () => {
  it('is decoded while not at 1×, and goes untouched again at 1×', async () => {
    props['audio-spdif'] = 'ac3,eac3,truehd';
    expect(await setSpeed(1.5)).toBe(1.5);
    expect(props['audio-spdif']).toBe('');
    expect(spdifHeldForSpeed()).toBe('ac3,eac3,truehd');
    // A second step does not set aside the empty list it made.
    await setSpeed(2);
    expect(spdifHeldForSpeed()).toBe('ac3,eac3,truehd');
    expect(await setSpeed(1)).toBe(1);
    expect(props['audio-spdif']).toBe('ac3,eac3,truehd');
    expect(spdifHeldForSpeed()).toBeNull();
  });

  it('nothing to set aside where nothing passes through', async () => {
    props['audio-spdif'] = '';
    await setSpeed(0.5);
    expect(sets).toEqual(['speed=0.5']);
    await setSpeed(1);
    expect(sets).toEqual(['speed=0.5', 'speed=1']);
  });

  it('a plan applied again mid-film waits for 1× too', async () => {
    props['audio-spdif'] = 'ac3';
    await setSpeed(1.25);
    expect(spdifForSpeed('truehd')).toBe('');
    await setSpeed(1);
    expect(props['audio-spdif']).toBe('truehd');
    expect(spdifForSpeed('ac3')).toBe('ac3');
  });

  it('a new file is at 1× with its passthrough back', async () => {
    props['audio-spdif'] = 'eac3';
    await setSpeed(1.75);
    await resetSpeed();
    expect(props.speed).toBe('1');
    expect(props['audio-spdif']).toBe('eac3');
  });
});
