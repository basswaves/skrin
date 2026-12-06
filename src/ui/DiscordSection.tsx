/**
 * Settings → Keep track of what I watch: the Discord status switch
 * (discord.rs). Off unless chosen. Not on Android, where there is no local
 * Discord to talk to (Settings leaves it out).
 */
import { useEffect, useState } from 'react';
import ChoiceRow from './ChoiceRow';
import { getSetting, setSetting } from '../metadata/api';
import { DISCORD_KEY, discordClear } from '../player/useDiscordPresence';
import { userError } from './errors';
import { useIsChild } from '../profiles/child';

export default function DiscordSection({ onError }: { onError: (message: string) => void }) {
  // Never offered on a child's profile (PROFILES.md §4).
  const child = useIsChild();
  const [on, setOn] = useState(false);
  useEffect(() => {
    getSetting(DISCORD_KEY)
      .then((v) => setOn(v === 'on'))
      .catch((e: unknown) => onError(userError(e)));
  }, [onError]);

  if (child) return null;
  return (
    <section className="settings-section">
      <h2>Discord</h2>
      <ChoiceRow
        label="Show what I am watching on Discord"
        choices={[
          { value: 'on', label: 'On' },
          { value: 'off', label: 'Off' },
        ]}
        value={on ? 'on' : 'off'}
        onChange={(v) => {
          setOn(v === 'on');
          void setSetting(DISCORD_KEY, v)
            .then(() => (v === 'on' ? undefined : discordClear()))
            .catch((e: unknown) => onError(userError(e)));
        }}
        note="While a film or episode plays, your Discord profile shows its title, the episode, the time left and the poster. Only for films and shows Skrin has matched, never for your own videos. The Discord program has to be running on this computer."
      />
    </section>
  );
}
