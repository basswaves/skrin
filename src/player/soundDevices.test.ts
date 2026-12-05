import { describe, expect, it } from 'vitest';
import type { AudioDevice, Equipment } from './equipment';
import { planAudio, targetDevice, type AudioSettings } from './audioOutput';
import { currentChoice, describeSwitch, deviceChoices } from './soundDevices';
import { keyLineText } from './keyLine';

const CODECS = ['ac3', 'eac3', 'dts', 'dts-hd', 'truehd'];

function device(id: string, name: string, takes: boolean, extra: Partial<AudioDevice> = {}): AudioDevice {
  return {
    name,
    id,
    is_default: false,
    connection: takes ? 'HDMI' : 'headphones',
    mix_channels: 2,
    mix_layout: 'stereo',
    mix_rate: 48000,
    max_pcm_channels: takes ? 8 : 2,
    spatial_objects: null,
    bitstream: CODECS.map((codec) => ({
      codec,
      label: codec,
      result: takes ? 'yes' : 'no',
      detail: null,
      remembered: false,
    })),
    notes: [],
    connected: true,
    first_seen: 0,
    last_seen: 0,
    new: false,
    ...extra,
  };
}

const RECEIVER = device('{0.0.0.00000000}.{aaaa}', 'AV receiver', true, { is_default: true });
const HEADPHONES = device('{0.0.0.00000000}.{bbbb}', 'Headphones', false);
const GONE = device('{0.0.0.00000000}.{cccc}', 'Old USB headset', false, { connected: false });
const UNLISTED = device('{0.0.0.00000000}.{dddd}', 'Not in mpv', false);
const equipment = { audio: [RECEIVER, HEADPHONES, GONE, UNLISTED] } as unknown as Equipment;

const LISTED = [
  { name: 'auto', description: 'Autoselect device' },
  { name: 'wasapi/{aaaa}', description: 'AV receiver' },
  { name: 'wasapi/{bbbb}', description: 'Headphones' },
  { name: 'wasapi/{cccc}', description: 'Old USB headset' },
  { name: 'wasapi/{eeee}', description: 'Unknown to the equipment check' },
];

describe('deviceChoices', () => {
  it('the default first, then each connected device mpv lists that Settings can store', () => {
    expect(deviceChoices(LISTED, equipment, 'Windows')).toEqual([
      { id: null, label: 'Windows default', mpv: 'auto' },
      { id: RECEIVER.id, label: 'AV receiver', mpv: 'wasapi/{aaaa}' },
      { id: HEADPHONES.id, label: 'Headphones', mpv: 'wasapi/{bbbb}' },
    ]);
  });

  it('Linux: matched by the ALSA name the check gives', () => {
    const hdmi = device('alsa/hdmi:CARD=X,DEV=0', 'X, HDMI 0', true);
    const out = deviceChoices(
      [{ name: 'alsa/hdmi:CARD=X,DEV=0', description: 'HDMI' }],
      { audio: [hdmi] } as unknown as Equipment,
      'Linux'
    );
    expect(out.map((c) => c.mpv)).toEqual(['auto', 'alsa/hdmi:CARD=X,DEV=0']);
  });

  it('no equipment: the default alone (the row then hides)', () => {
    expect(deviceChoices(LISTED, null, 'Windows')).toHaveLength(1);
  });
});

describe('currentChoice', () => {
  const choices = deviceChoices(LISTED, equipment, 'Windows');
  it('is the one mpv says it plays to', () => {
    expect(currentChoice(choices, 'wasapi/{bbbb}')?.label).toBe('Headphones');
    expect(currentChoice(choices, 'auto')?.id).toBeNull();
  });
  it('is none for a device the row does not show', () => {
    expect(currentChoice(choices, 'wasapi/{eeee}')).toBeNull();
    expect(currentChoice(choices, null)).toBeNull();
  });
});

describe("a device's own policy", () => {
  const every: AudioSettings = { direct: { policy: 'all', devices: [] }, deviceId: null, overrides: {} };

  it('headphones never get a bitstream, though the receiver does', () => {
    const toHeadphones = { ...every, deviceId: HEADPHONES.id };
    const plan = planAudio(toHeadphones, targetDevice(equipment, HEADPHONES.id));
    expect(plan).toEqual({ device: 'wasapi/{bbbb}', exclusive: false, spdif: [], channels: 'auto-safe' });
    const toReceiver = { ...every, deviceId: RECEIVER.id };
    const back = planAudio(toReceiver, targetDevice(equipment, RECEIVER.id));
    expect(back.exclusive).toBe(true);
    expect(back.spdif).toEqual(CODECS);
  });

  it('"only these" covers the listed device alone', () => {
    const these: AudioSettings = { ...every, direct: { policy: 'these', devices: [RECEIVER.id] } };
    expect(planAudio({ ...these, deviceId: HEADPHONES.id }, HEADPHONES).exclusive).toBe(false);
    expect(planAudio({ ...these, deviceId: RECEIVER.id }, RECEIVER).exclusive).toBe(true);
  });
});

describe('describeSwitch', () => {
  it('says where the sound goes and how', () => {
    expect(
      describeSwitch('Headphones', { device: 'x', exclusive: false, spdif: [], channels: 'auto-safe' }, 0, 'Windows')
    ).toBe('Sound to Headphones: through Windows');
    expect(
      describeSwitch('AV receiver', { device: 'x', exclusive: true, spdif: CODECS, channels: '7.1' }, 40, 'Windows')
    ).toBe('Sound to AV receiver: straight, 5 formats untouched, delay +40 ms');
    expect(
      describeSwitch('DAC', { device: 'x', exclusive: true, spdif: [], channels: 'stereo' }, -20, 'Linux')
    ).toBe('Sound to DAC: straight, decoded, delay −20 ms');
  });

  it('goes on the key line without a key', () => {
    expect(keyLineText('Sound to Headphones: through Windows')).toBe('Sound to Headphones: through Windows');
    expect(keyLineText('Speed 2×', ']')).toBe('Speed 2× · ]');
  });
});
