/**
 * A child's daily watch time (PROFILES.md §3, owner's answer 3): counted
 * only while a film plays (paused, menus and trailers do not count), the day
 * changing at 04:00 local (profiles.rs `watch_day`). Ten minutes before the
 * end a quiet note in the player; at the end the film or episode playing
 * finishes and nothing new starts — Play shows "Time's up" instead, where the
 * household PIN gives 30 more minutes.
 */
import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { currentProfile, profilesNow, useProfiles } from './profiles';

export interface WatchLeft {
  limit_mins: number | null;
  left_secs: number | null;
}

/** Local time minus UTC, in minutes: the day is the page's own. */
const offsetMin = () => -new Date().getTimezoneOffset();

export const watchTimeLeft = () => invoke<WatchLeft>('watch_time_left', { offsetMin: offsetMin() });
export const addWatchTime = (secs: number) =>
  invoke<WatchLeft>('watch_time_add', { secs, offsetMin: offsetMin() });
export const extendWatchTime = () => invoke<WatchLeft>('watch_time_extend', { offsetMin: offsetMin() });

/** Whether nothing new may start now: a child's profile with its time used. */
export async function timeIsUp(): Promise<boolean> {
  if (!currentProfile(profilesNow())?.is_child) return false;
  const left = await watchTimeLeft().catch(() => null);
  return left?.left_secs != null && left.left_secs <= 0;
}

/** "40 min left today", or null where there is no limit. */
export function leftText(left: WatchLeft | null): string | null {
  if (left?.left_secs == null) return null;
  const mins = Math.ceil(left.left_secs / 60);
  return mins <= 0 ? 'No watch time left today' : `${mins} min left today`;
}

/** The quiet note: "1 minute", not "1 minutes"; used up reads as said. */
export function noteText(leftSecs: number): string {
  if (leftSecs <= 0) return "Today's watch time is used up. This one plays to the end.";
  const mins = Math.ceil(leftSecs / 60);
  return `${mins} ${mins === 1 ? 'minute' : 'minutes'} of watch time left today.`;
}

/** How often playing time is counted. */
const TICK_MS = 15_000;
/** The quiet note this long before the end. */
const NOTE_AT_SECS = 10 * 60;

/** Counts playing time on a child's profile; `say` gets the ten-minute note once. */
export function useWatchTimeCount(playing: boolean, say: (text: string) => void): void {
  const child = currentProfile(useProfiles())?.is_child ?? false;
  const noted = useRef(false);
  const sayRef = useRef(say);
  useEffect(() => {
    sayRef.current = say;
  }, [say]);
  useEffect(() => {
    if (!child || !playing) return;
    let last = Date.now();
    const count = () => {
      const now = Date.now();
      const secs = (now - last) / 1000;
      last = now;
      void addWatchTime(secs)
        .then((left) => {
          if (left.left_secs == null || noted.current) return;
          if (left.left_secs <= NOTE_AT_SECS) {
            noted.current = true;
            sayRef.current(noteText(left.left_secs));
          }
        })
        .catch((e) => console.warn('watch time:', e));
    };
    const id = window.setInterval(count, TICK_MS);
    return () => {
      window.clearInterval(id);
      count();
    };
  }, [child, playing]);
}

/** What is left today for the current profile, read again when `when` changes; null without a limit. */
export function useWatchLeft(when: unknown): WatchLeft | null {
  const s = useProfiles();
  const me = currentProfile(s);
  const [left, setLeft] = useState<WatchLeft | null>(null);
  const limited = !!me?.is_child && !!me.daily_minutes;
  useEffect(() => {
    if (!limited) return;
    let live = true;
    void watchTimeLeft()
      .then((l) => live && setLeft(l))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [limited, me?.id, me?.daily_minutes, when]);
  return limited ? left : null;
}
