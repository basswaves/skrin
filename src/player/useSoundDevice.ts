import { useCallback, useEffect, useState } from 'react';
import { capabilitiesNow } from '../capabilities';
import { hasMpv } from './engine';
import { getEquipment } from './equipment';
import {
  chooseSoundDevice,
  currentChoice,
  deviceChoices,
  describeSwitch,
  readMpvDevices,
  type DeviceChoice,
} from './soundDevices';

export interface SoundDeviceRow {
  choices: DeviceChoice[];
  current: DeviceChoice | null;
  choose: (choice: DeviceChoice) => void;
}

/**
 * The player's side of soundDevices.ts: the devices, read as the Audio &
 * subtitles panel opens, and a choice applied, the sound reopened (`reopen`,
 * usePlaybackEngine) and said on the key line. Null where mpv does not play
 * the sound (Android), or with nothing to choose between.
 */
export function useSoundDevice({
  open,
  reopen,
  say,
}: {
  /** The panel is open: read the devices again. */
  open: boolean;
  reopen: () => Promise<void>;
  say: (what: string) => void;
}): SoundDeviceRow | null {
  const [found, setFound] = useState<{ choices: DeviceChoice[]; current: string | null } | null>(
    null
  );
  const usable = hasMpv() && !capabilitiesNow()?.system_output;
  const system = capabilitiesNow()?.system ?? 'System';

  const read = useCallback(async () => {
    const [{ listed, current }, equipment] = await Promise.all([
      readMpvDevices(),
      getEquipment().catch(() => null),
    ]);
    setFound({ choices: deviceChoices(listed, equipment, system), current });
  }, [system]);

  useEffect(() => {
    if (!open || !usable) return;
    // Set when mpv has answered, not synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    read().catch((e) => console.warn('audio: sound devices not read', e));
  }, [open, usable, read]);

  const choose = useCallback(
    (choice: DeviceChoice) => {
      void (async () => {
        const { plan, delayMs } = await chooseSoundDevice(choice.id);
        await reopen();
        say(describeSwitch(choice.label, plan, delayMs, system));
        await read();
      })().catch((e) => {
        console.warn('audio: sound device not changed', e);
        say('Sound device not changed');
      });
    },
    [reopen, say, read, system]
  );

  if (!usable || !found || found.choices.length < 2) return null;
  return { choices: found.choices, current: currentChoice(found.choices, found.current), choose };
}
