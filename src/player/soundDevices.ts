/**
 * Changing the sound device from the player (round 16 O; PLAN "Change the
 * sound output from the player"): speakers ↔ headphones without leaving the
 * film.
 *
 * The devices offered are the ones mpv reports (`audio-device-list`) that the
 * equipment check also knows, plus the system's default: the choice is stored
 * as Settings stores it (`audio_device`, an endpoint id — one truth, owner
 * 2026-12-05), and a device mpv lists that the equipment check does not know
 * has no id to store and no policy to apply. The current one is the one mpv
 * says it is playing to (`audio-device`).
 *
 * Choosing one applies **that device's own** settings — straight to the
 * receiver or not, its passthrough formats, its sound delay — through the
 * same `applyAudioPlan` every file uses, so headphones never get a bitstream.
 * Desktop only: on Android the system routes the sound.
 */
import { setSetting } from '../metadata/api';
import {
  applyAudioPlan,
  AUDIO_DEVICE_KEY,
  currentSoundDevice,
  mpvDeviceName,
  type AudioPlan,
} from './audioOutput';
import { applyAudioDelay, delayLabel } from './audioDelay';
import { readProperty } from './engine';
import type { Equipment } from './equipment';

/** One device as mpv lists it. */
export interface MpvDevice {
  name: string;
  description: string;
}

/** A button in the row: `id` is what Settings stores; null is the system's default. */
export interface DeviceChoice {
  id: string | null;
  label: string;
  /** mpv's name for it (`auto` for the default). */
  mpv: string;
}

/**
 * The row's choices: the system's default, then each connected device the
 * equipment check knows that mpv lists too, by the name Settings gives it.
 * `system` is the operating system's name ("Windows default").
 */
export function deviceChoices(
  listed: MpvDevice[],
  equipment: Equipment | null,
  system: string
): DeviceChoice[] {
  const names = new Set(listed.map((d) => d.name));
  const connected = equipment?.audio.filter((a) => a.connected) ?? [];
  const known = connected.filter((a) => names.has(mpvDeviceName(a.id)));
  return [
    { id: null, label: `${system} default`, mpv: 'auto' },
    ...known.map((a) => ({ id: a.id, label: a.name, mpv: mpvDeviceName(a.id) })),
  ];
}

/**
 * Which choice is playing, from mpv's `audio-device`. A device chosen in
 * Settings that has gone plays to the default (audioOutput.ts → targetDevice),
 * and mpv then says `auto`.
 */
export function currentChoice(choices: DeviceChoice[], mpvDevice: string | null): DeviceChoice | null {
  return choices.find((c) => c.mpv === mpvDevice) ?? null;
}

/** What the key line says once a device is chosen. */
export function describeSwitch(label: string, plan: AudioPlan, delayMs: number, system: string): string {
  const how = plan.exclusive
    ? plan.spdif.length > 0
      ? `straight, ${plan.spdif.length === 1 ? 'one format' : `${plan.spdif.length} formats`} untouched`
      : 'straight, decoded'
    : `through ${system}`;
  return `Sound to ${label}: ${how}${delayMs !== 0 ? `, delay ${delayLabel(delayMs)}` : ''}`;
}

/** mpv's sound devices and the one in use (scalar reads; never the node format). */
export async function readMpvDevices(): Promise<{ listed: MpvDevice[]; current: string | null }> {
  const [count, current] = await Promise.all([
    readProperty<number>('audio-device-list/count', 'int64'),
    readProperty<string>('audio-device', 'string'),
  ]);
  const listed = await Promise.all(
    Array.from({ length: count ?? 0 }, async (_, i) => {
      const [name, description] = await Promise.all([
        readProperty<string>(`audio-device-list/${i}/name`, 'string'),
        readProperty<string>(`audio-device-list/${i}/description`, 'string'),
      ]);
      return name ? { name, description: description ?? name } : null;
    })
  );
  return { listed: listed.filter((d): d is MpvDevice => d !== null), current };
}

/**
 * Make `id` the sound device — Settings' too — and apply its own plan and
 * delay. The output is reopened by the caller (the track chosen again), as
 * after the sound went away (usePlaybackEngine).
 */
export async function chooseSoundDevice(id: string | null): Promise<{ plan: AudioPlan; delayMs: number }> {
  await setSetting(AUDIO_DEVICE_KEY, id ?? '');
  const plan = await applyAudioPlan(true);
  const delayMs = await applyAudioDelay(currentSoundDevice()?.id ?? null);
  console.log(`audio: sound device chosen in the player: ${id ?? 'the default'}`);
  return { plan, delayMs };
}
