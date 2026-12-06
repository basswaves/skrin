/**
 * Profiles in the page (profiles.rs, PROFILES.md §3): the list, the one in
 * use, and the household PIN's state. One store, read by the picker, Home's
 * tile and Settings → Profiles; read again after every change.
 *
 * One profile with no name is today's Skrin: no picker, no tile.
 */
import { useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';

export interface Profile {
  id: number;
  uid: string;
  /** '' for the unnamed first profile. */
  name: string;
  colour: number | null;
  is_child: boolean;
  rating_ceiling: string | null;
  daily_minutes: number | null;
  sort: number;
  created_at: number;
}

export interface PinStatus {
  set: boolean;
  wait_s: number;
  /** The file that holds it: deleting it resets a forgotten PIN. */
  file: string;
}

export interface PinCheck {
  ok: boolean;
  wait_s: number;
  left: number;
}

/** Skrin's own tile colours, by the number kept in `profiles.colour`. */
export const COLOURS: { name: string; css: string }[] = [
  { name: 'Blue', css: '#2f6fd6' },
  { name: 'Red', css: '#c8403a' },
  { name: 'Green', css: '#2f9a55' },
  { name: 'Orange', css: '#d9822b' },
  { name: 'Purple', css: '#7b4fc9' },
  { name: 'Teal', css: '#1f9294' },
  { name: 'Pink', css: '#c74a8b' },
  { name: 'Grey', css: '#66707c' },
];

export function colourOf(p: Pick<Profile, 'colour' | 'id'>): string {
  const i = p.colour ?? (p.id - 1) % COLOURS.length;
  return COLOURS[((i % COLOURS.length) + COLOURS.length) % COLOURS.length].css;
}

/** What a profile is called on screen: the unnamed first one is "Me". */
export function nameOf(p: Pick<Profile, 'name'>): string {
  return p.name || 'Me';
}

/** The letter on its tile. */
export function letterOf(p: Pick<Profile, 'name'>): string {
  return Array.from(nameOf(p))[0]?.toUpperCase() ?? '?';
}

interface State {
  list: Profile[];
  current: number;
  loaded: boolean;
}

let state: State = { list: [], current: 1, loaded: false };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Read the list and the current profile again. Never fails: today's Skrin on any error. */
export async function loadProfiles(): Promise<State> {
  try {
    const [list, current] = await Promise.all([
      invoke<Profile[]>('list_profiles'),
      invoke<number>('current_profile'),
    ]);
    state = { list, current, loaded: true };
  } catch (e) {
    console.warn('profiles: could not be read', e);
    state = { ...state, loaded: true };
  }
  emit();
  return state;
}

export function profilesNow(): State {
  return state;
}

export function useProfiles(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state
  );
}

/** A child's profile exists: Settings is behind the PIN. */
export function settingsLocked(s: State = state): boolean {
  return s.list.some((p) => p.is_child);
}

export function currentProfile(s: State = state): Profile | undefined {
  return s.list.find((p) => p.id === s.current);
}

export const setCurrentProfile = (id: number) => invoke<null>('set_current_profile', { id });
export const addProfile = (name: string, colour: number | null, isChild: boolean) =>
  invoke<Profile>('add_profile', { name, colour, isChild });
export const renameProfile = (id: number, name: string) => invoke<null>('rename_profile', { id, name });
export const updateProfile = (id: number, change: { colour?: number; isChild?: boolean }) =>
  invoke<null>('update_profile', { id, ...change });
export const deleteProfile = (id: number) => invoke<null>('delete_profile', { id });

export const pinStatus = () => invoke<PinStatus>('pin_status');
export const makePin = (pin: string) => invoke<null>('make_pin', { pin });
export const checkPin = (pin: string) => invoke<PinCheck>('check_pin', { pin });

// Home's profile tile asks App to switch (App.tsx shows the PIN, then the picker).
const switchHandlers = new Set<() => void>();
export function requestSwitch(): void {
  switchHandlers.forEach((h) => h());
}
export function onSwitchRequest(handler: () => void): () => void {
  switchHandlers.add(handler);
  return () => switchHandlers.delete(handler);
}

/** A tile's focus key in the picker. */
export const pickerKey = (id: number) => `profile-pick:${id}`;
