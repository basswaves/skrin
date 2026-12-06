/**
 * The Discord status (discord.rs): while the switch is on, the player says
 * where it is in a library file. What may be shown is decided in Rust; with
 * the switch off, nothing is called at all.
 */
import { useEffect, type RefObject } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getSetting } from '../metadata/api';
import type { Session } from './session';
import { currentProfile, profilesNow } from '../profiles/profiles';

export const DISCORD_KEY = 'discord_presence';

/** Often enough that a pause or a seek is seen at once. */
const REPORT_MS = 2000;

export const discordClear = () => invoke('discord_clear');

export function useDiscordPresence(fileId: number | null, sessionRef: RefObject<Session>) {
  useEffect(() => {
    // Never on a child's profile (PROFILES.md §4).
    if (fileId === null || currentProfile(profilesNow())?.is_child) return;
    let left = false;
    let timer: number | undefined;
    const quiet = (e: unknown) => console.warn('discord status', e);

    const report = () => {
      const { open, ended, timePos, duration, paused } = sessionRef.current;
      if (!open || ended) return void discordClear().catch(quiet);
      invoke('discord_presence', { fileId, position: timePos ?? 0, duration, paused }).catch(quiet);
    };

    void getSetting(DISCORD_KEY)
      .then((v) => {
        if (left || v !== 'on') return;
        report();
        timer = window.setInterval(report, REPORT_MS);
      })
      .catch(quiet);

    return () => {
      left = true;
      if (timer === undefined) return;
      window.clearInterval(timer);
      void discordClear().catch(quiet);
    };
  }, [fileId, sessionRef]);
}
