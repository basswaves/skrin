/**
 * How sound leaves the app — step 3 of the native-output plan.
 *
 * Two ways, and which one is the user's choice (see docs/HISTORY.md → Native
 * output) — for every device that can take a film's sound untouched, for the
 * devices they listed, or for none (`devicePolicy.ts`):
 *
 *  - **Through Windows** (the default). mpv plays in shared mode and Windows
 *    mixes to whatever its speaker setup says. Nothing is passed through
 *    untouched; Atmos and DTS:X objects are lost; a stereo speaker setup folds
 *    7.1 down to two channels. Settings explains all of that rather than
 *    changing Windows behind the user's back.
 *  - **Straight to the receiver**. mpv takes the device exclusively for as long
 *    as a film plays — Windows' own spatial sound and speaker setup are out of
 *    the path, so games keep "Atmos for home theater" the rest of the time —
 *    and passes through every bitstream the device said yes to, as detected by
 *    `equipment.rs`, with a per-format override. Anything not passed through
 *    goes as multichannel PCM, up to what the device takes.
 *
 * On Linux the same two ways: through the sound server (PipeWire), or
 * straight to the receiver's HDMI device by its ALSA name, after the sound
 * server has been asked to let go of the card (`holdDevice`,
 * audio_reserve.rs) — the counterpart of WASAPI's exclusive mode.
 *
 * Only formats the device accepted *in their own right* go into
 * `--audio-spdif`: mpv relabels a refused bitstream as AC3 and retries, which
 * on a device that takes AC3 but not TrueHD means silence or noise at the
 * receiver (GOTCHAS → "mpv relabels a refused bitstream as AC3").
 */
import { getSetting, setSetting } from '../metadata/api';
import {
  formatFact,
  migrateLegacy,
  pcmFact,
  readCorrections,
  saveCorrections,
  type Corrections,
} from './corrections';
import { covers, readPolicy, type DevicePolicy } from './devicePolicy';
import { getEquipment, type AudioDevice, type Equipment } from './equipment';
import { chooseTrack, mpvCommand, mpvGet, readTracks } from './engine';
import { invoke } from '@tauri-apps/api/core';
import { capabilitiesNow } from '../capabilities';
import { spdifForSpeed } from './speed';

/** Setting keys. */
export const AUDIO_DIRECT_KEY = 'audio_direct';
export const AUDIO_DEVICE_KEY = 'audio_device';
export const bitstreamKey = (codec: string) => `audio_bitstream_${codec}`;

export type Override = 'auto' | 'on' | 'off';

export const BITSTREAM_CODECS = ['ac3', 'eac3', 'dts', 'dts-hd', 'truehd'] as const;

export interface AudioSettings {
  /** Straight to the receiver: for which devices. */
  direct: DevicePolicy;
  /** Endpoint id from the equipment check, or null for Windows' default. */
  deviceId: string | null;
  /**
   * The global per-format values of before 0.22 (`audio_bitstream_<codec>`).
   * Used only until `corrections` has taken them over (`migrated`).
   */
  overrides: Partial<Record<string, Override>>;
  /** Per device: formats and PCM channels the user corrected (corrections.ts). */
  corrections?: Corrections;
}

export interface AudioPlan {
  /** mpv's `audio-device`: `auto`, or `wasapi/{…}`. */
  device: string;
  exclusive: boolean;
  /** For `audio-spdif`; empty passes nothing through. */
  spdif: string[];
  /** For `audio-channels`. */
  channels: string;
}

/**
 * mpv names a WASAPI device by the part of the endpoint id after its first
 * dot: `{0.0.0.00000000}.{aaaaaaaa-…}` is `wasapi/{aaaaaaaa-…}` (both forms
 * are in the same mpv.log, "Monitoring changes in device" and "Selecting
 * device"). The Linux check already names each device as mpv does
 * (`alsa/hdmi:CARD=…,DEV=…`, equipment/linux.rs).
 */
export function mpvDeviceName(endpointId: string): string {
  if (endpointId.startsWith('alsa/')) return endpointId;
  const dot = endpointId.indexOf('}.');
  return `wasapi/${dot >= 0 ? endpointId.slice(dot + 2) : endpointId}`;
}

/**
 * The device the sound will go to: the chosen one if present, else the
 * system's default. Where the system names no default (Linux: the sound
 * server, not a sound device, is what programs play to), the one connected
 * device that takes any bitstream — the receiver — if there is exactly one.
 */
export function targetDevice(
  equipment: Equipment | null,
  deviceId: string | null
): AudioDevice | null {
  const connected = equipment?.audio.filter((a) => a.connected) ?? [];
  const receivers = connected.filter((a) => a.bitstream.some((b) => b.result === 'yes'));
  return (
    (deviceId ? connected.find((a) => a.id === deviceId) : undefined) ??
    connected.find((a) => a.is_default) ??
    (receivers.length === 1 ? receivers[0] : null)
  );
}

/**
 * Layouts to offer mpv when it talks to the device directly. Exclusive mode
 * has no Windows mixer to ask, and mpv's default `auto-safe` then forces
 * stereo — so without this, "straight to the receiver" would quietly be a
 * stereo downmix for everything not passed through.
 */
export function channelsFor(maxChannels: number | null): string {
  if (maxChannels !== null && maxChannels >= 8) return '7.1,5.1(side),5.1,stereo';
  if (maxChannels !== null && maxChannels >= 6) return '5.1(side),5.1,stereo';
  return 'stereo';
}

/**
 * The user's word on `codec` for `device`: its own correction, else (only
 * before the global values have moved to a device) the old global one.
 */
export function formatOverride(
  settings: AudioSettings,
  device: AudioDevice | null,
  codec: string
): Override {
  const corrected = settings.corrections && formatFact(settings.corrections, device, codec).corrected;
  if (corrected) return corrected;
  if (settings.corrections?.migrated) return 'auto';
  return settings.overrides[codec] ?? 'auto';
}

/** The formats `device` gets untouched when sound goes straight to it. */
function passthrough(settings: AudioSettings, device: AudioDevice | null): string[] {
  return BITSTREAM_CODECS.filter((codec) => {
    const override = formatOverride(settings, device, codec);
    if (override !== 'auto') return override === 'on';
    return device?.bitstream.some((b) => b.codec === codec && b.result === 'yes') ?? false;
  });
}

/**
 * Whether sound goes straight to `device`. "Every device that can" means one
 * that takes some of a film's own formats untouched: going straight to
 * laptop speakers would only silence the PC's other sounds for nothing. A
 * device listed by hand under "only these" gets it whatever it takes.
 */
export function goesDirect(settings: AudioSettings, device: AudioDevice | null): boolean {
  if (!covers(settings.direct, device?.id)) return false;
  return settings.direct.policy === 'these' || passthrough(settings, device).length > 0;
}

export function planAudio(settings: AudioSettings, device: AudioDevice | null): AudioPlan {
  const chosen = Boolean(settings.deviceId) && device?.id === settings.deviceId;
  const direct = goesDirect(settings, device);
  // Straight to a device that is not the system's default — on Linux, the
  // receiver found by targetDevice — has to be named: `auto` would be the
  // sound server.
  const name =
    device && (chosen || (direct && !device.is_default)) ? mpvDeviceName(device.id) : 'auto';
  if (!direct) {
    return { device: name, exclusive: false, spdif: [], channels: 'auto-safe' };
  }
  const spdif = passthrough(settings, device);
  return {
    device: name,
    exclusive: true,
    spdif,
    // The receiver's own answer, or the user's correction of it.
    channels: channelsFor(pcmFact(settings.corrections ?? { devices: {} }, device).used),
  };
}

// ---- applying it --------------------------------------------------------------

export async function readAudioSettings(): Promise<AudioSettings> {
  const [direct, deviceId, corrections, ...overrides] = await Promise.all([
    readPolicy(AUDIO_DIRECT_KEY),
    getSetting(AUDIO_DEVICE_KEY),
    readCorrections(),
    ...BITSTREAM_CODECS.map((codec) => getSetting(bitstreamKey(codec))),
  ]);
  const entries = BITSTREAM_CODECS.map((codec, i) => {
    const value = overrides[i];
    return [codec, value === 'on' || value === 'off' ? value : 'auto'] as const;
  });
  return {
    direct,
    deviceId: deviceId || null,
    overrides: Object.fromEntries(entries),
    corrections,
  };
}

/**
 * Before 0.22 each format's Auto/On/Off was one value for every device; now
 * it is per device. The first time a device is known, the old values move to
 * it (the one the sound goes to) and the global keys are emptied. Returns the
 * settings as they now stand; never throws (a failed save keeps the old
 * values applying, as before).
 */
export async function migrateAudioCorrections(
  settings: AudioSettings,
  device: AudioDevice | null
): Promise<AudioSettings> {
  const corrections = settings.corrections ?? { devices: {} };
  const next = migrateLegacy(corrections, settings.overrides, device?.id ?? null);
  if (!next) return settings;
  try {
    await saveCorrections(next);
    const moved = Object.entries(settings.overrides).filter(([, v]) => v === 'on' || v === 'off');
    await Promise.all(moved.map(([codec]) => setSetting(bitstreamKey(codec), '')));
    if (moved.length > 0) {
      console.log(
        `audio: the format corrections (${moved.map(([c, v]) => `${c} ${v}`).join(', ')}) now belong to the device the sound goes to`
      );
    }
    return { ...settings, corrections: next, overrides: {} };
  } catch (e) {
    console.warn('audio: could not move the format corrections to the device', e);
    return settings;
  }
}

async function setAll(plan: AudioPlan): Promise<void> {
  await mpvCommand('set', ['audio-device', plan.device]);
  await mpvCommand('set', ['audio-exclusive', plan.exclusive ? 'yes' : 'no']);
  // Not at 1×, the passthrough list waits until the speed is back (speed.ts).
  await mpvCommand('set', ['audio-spdif', spdifForSpeed(plan.spdif.join(','))]);
  await mpvCommand('set', ['audio-channels', plan.channels]);
}

export function describePlan(plan: AudioPlan): string {
  return plan.exclusive
    ? `straight to ${plan.device}, passthrough ${plan.spdif.join(',') || 'none'}, PCM ${plan.channels}`
    : `through ${capabilitiesNow()?.system ?? 'the system'} (${plan.device}), ${plan.channels}`;
}

let lastApplied = '';

/**
 * The device the sound is going to, as mpv names it and as a person would,
 * when Skrin knows it: the one named in the plan, or Windows' default when
 * the plan says `auto` there. Null where `auto` is a sound server that picks
 * for itself (Linux), and after a fallback. For soundWatch.ts.
 */
let soundDevice: SoundDevice | null = null;
export const currentSoundDevice = () => soundDevice;

/** A device the sound goes to: its endpoint id, mpv's name for it, a person's. */
export interface SoundDevice {
  id: string;
  mpv: string;
  name: string;
}

/** Which device `plan` sends the sound to, given the one it was made for. */
export function deviceInUse(plan: AudioPlan, device: AudioDevice | null): SoundDevice | null {
  if (!device) return null;
  if (plan.device === mpvDeviceName(device.id))
    return { id: device.id, mpv: plan.device, name: device.name };
  if (plan.device === 'auto' && device.is_default)
    return { id: device.id, mpv: mpvDeviceName(device.id), name: device.name };
  return null;
}

/**
 * The device the next file's sound will go to, worked out as
 * `applyAudioPlan` does — for Settings, which names it before anything plays.
 */
export async function soundDeviceNow(): Promise<SoundDevice | null> {
  const settings = await readAudioSettings();
  const equipment = await getEquipment().catch(() => null);
  const device = targetDevice(equipment, settings.deviceId);
  return deviceInUse(planAudio(settings, device), device);
}

/**
 * An ALSA device (Linux), straight to the receiver or not, is the card itself:
 * ask the sound server to let go of it first, or mpv finds it busy — always so
 * when the device is chosen mid-film, since the server has just been playing
 * there (audio_reserve.rs). Every file, not only when the plan changes —
 * leaving the player gives the card back. Anything else gives back a card still
 * held.
 */
async function holdDevice(plan: AudioPlan): Promise<void> {
  if (!plan.device.startsWith('alsa/')) {
    await releaseAudioDevice();
    return;
  }
  const said = await invoke<string>('reserve_audio_device', { device: plan.device }).catch(
    (e: unknown) => `${plan.device} not reserved (${String(e)}); mpv may find it busy`
  );
  if (!said.endsWith('already held')) console.log(`audio: ${said}`);
}

/** Give a reserved card back to the sound server; nothing when none is held. */
export async function releaseAudioDevice(): Promise<void> {
  const name = await invoke<string | null>('release_audio_device').catch(() => null);
  if (name) console.log(`audio: gave ${name} back`);
}

/**
 * Settings + equipment → mpv, before each file. Only when something changed,
 * so an evening of episodes logs one line, not forty.
 *
 * Never applied mid-file: mpv reads these when it opens the audio output,
 * which it does per file — leaving the player sends `stop`, which closes it.
 * The one exception is `force`, after the sound went away mid-film
 * (soundWatch.ts): applied again, then the track chosen again to reopen it.
 */
export async function applyAudioPlan(force = false): Promise<AudioPlan> {
  if (force) lastApplied = '';
  const equipment = await getEquipment().catch(() => null);
  const read = await readAudioSettings();
  const device = targetDevice(equipment, read.deviceId);
  const settings = await migrateAudioCorrections(read, device);
  const plan = planAudio(settings, device);
  soundDevice = deviceInUse(plan, device);
  await holdDevice(plan);
  const key = JSON.stringify(plan);
  if (key !== lastApplied) {
    await setAll(plan);
    lastApplied = key;
    console.log(`audio: ${describePlan(plan)}`);
  }
  return plan;
}

/**
 * The fallbacks, in order, for when the audio output fails to open — as it
 * did on the test TV with Windows' "Atmos for home theater" on: mpv carried on
 * with no audio at all and nothing on screen said so. First back to Windows'
 * default device through the Windows mixer, then stereo, which is the layout
 * least likely to be refused.
 */
export const FALLBACKS: AudioPlan[] = [
  { device: 'auto', exclusive: false, spdif: [], channels: 'auto-safe' },
  { device: 'auto', exclusive: false, spdif: [], channels: 'stereo' },
];

export async function applyFallback(step: number, trackId: number): Promise<boolean> {
  const plan = FALLBACKS[step];
  if (!plan) return false;
  // The ordinary path is the sound server's: it needs its card back.
  await releaseAudioDevice();
  await setAll(plan);
  // Forget what was applied, so the next file puts the real plan back.
  lastApplied = '';
  soundDevice = null;
  // Selecting the track again is what reopens the output with the new
  // settings; mpv dropped it when the first open failed.
  await chooseTrack('audio', trackId);
  console.warn(`audio: output failed to open; falling back to ${describePlan(plan)}`);
  return true;
}

/**
 * What the player says once fallback `step` has got the sound playing.
 * `system` is the operating system's name, from the capabilities.
 */
export function fallbackNotice(step: number, system: string): string {
  return FALLBACKS[step]?.channels === 'stereo'
    ? `${system} would not take surround sound, so this is playing in stereo.`
    : `The sound could not be sent the chosen way, so it is going through ${system} instead.`;
}

/** What the player says when no way of playing the sound would open. */
export function noSoundNotice(system: string): string {
  return system === 'Windows'
    ? 'No sound: Windows would not open the audio device. If Windows spatial sound ' +
        '(Atmos or DTS:X for home theater) is on, switch it off, or turn on ' +
        '"Send sound straight to the receiver" in Settings → Picture & sound.'
    : `No sound: ${system} would not open the audio device.`;
}

/**
 * The audio track to bring back when a file's sound failed to open, or null
 * when nothing is wrong. Asked a moment after playback (re)starts, since the
 * output opens as the file does.
 *
 * A failed open does not leave the track selected with nowhere to play: mpv
 * prints "Audio: no audio" and *deselects* the track. So the sign is a file
 * that has audio tracks with none selected — which the player never asks for
 * itself, having no "audio off" — or one selected with no output behind it.
 */
export async function silencedAudioTrack(preferred: number | null): Promise<number | null> {
  const audio = (await readTracks().catch(() => [])).filter((t) => t.type === 'audio');
  if (audio.length === 0) return null;
  const selected = audio.find((t) => t.selected);
  if (selected) {
    const ao = await mpvGet('current-ao', 'string').catch(() => null);
    return ao ? null : selected.id;
  }
  return (
    audio.find((t) => t.id === preferred) ??
    audio.find((t) => t.default) ??
    audio[0]
  ).id;
}

// ---- the one-time offer ---------------------------------------------------------

/**
 * Set by the one-time question that used to come before the first film. The
 * Home notice that replaced it reads it, so an answer already given stands
 * for the equipment it was given about (qualityNotice.ts).
 */
export const AUDIO_DIRECT_OFFERED_KEY = 'audio_direct_offered';
