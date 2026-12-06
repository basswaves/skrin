/**
 * Linux: a device opened by its ALSA name is the sound card itself, whether or
 * not it goes "straight to the receiver" — so the sound server is asked to let
 * go of it. Without that, choosing the device mid-film finds it busy.
 */
import { describe, expect, it, vi } from 'vitest';

const ALSA = 'alsa/hdmi:CARD=PCH,DEV=0';
const calls: string[] = [];
let chosen = '';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (command: string) => {
    calls.push(command);
    return command === 'reserve_audio_device' ? 'free' : null;
  },
}));
vi.mock('../capabilities', () => ({ capabilitiesNow: () => ({ system: 'Linux' }) }));
vi.mock('../metadata/api', () => ({
  getSetting: async (key: string) => (key === 'audio_device' ? chosen : null),
  setSetting: async () => undefined,
}));
vi.mock('./engine', () => ({
  chooseTrack: async () => undefined,
  mpvCommand: async () => undefined,
  mpvGet: async () => null,
  readTracks: async () => [],
}));
vi.mock('./equipment', () => ({
  getEquipment: async () => ({
    audio: [{ id: ALSA, name: 'Screen', is_default: false, connected: true, bitstream: [] }],
  }),
}));

import { applyAudioPlan } from './audioOutput';

describe('holding a Linux sound card', () => {
  it('reserves a chosen ALSA device that is not straight to the receiver', async () => {
    chosen = ALSA;
    calls.length = 0;
    const plan = await applyAudioPlan(true);
    expect(plan).toMatchObject({ device: ALSA, exclusive: false });
    expect(calls).toContain('reserve_audio_device');
  });

  it('gives it back for the system default', async () => {
    chosen = '';
    calls.length = 0;
    expect((await applyAudioPlan(true)).device).toBe('auto');
    expect(calls).toEqual(['release_audio_device']);
  });
});
