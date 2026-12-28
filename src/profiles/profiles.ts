/**
 * Profiles in the page (profiles.rs, PROFILES.md §3): the list, the one in
 * use, and the household PIN's state. One store, read by the picker, Home's
 * tile and Settings → Profiles; read again after every change.
 *
 * One profile with no name is today's Skrin: no picker, no tile.
 */
import { useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { askUntilAnswered } from '../askAgain';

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
  /** The file that holds it: deleting it resets a forgotten PIN (not on Android, where nobody can reach it). */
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
/** "Ben's", "Kids'": a name's own. */
export const possessive = (name: string) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);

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
  /** The current profile's folders when it is a child's (child.ts); else empty. */
  roots: number[];
}

let state: State = { list: [], current: 1, loaded: false, roots: [] };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** After a refusal, asked again this much later; twice as long each time, up to a minute. */
const AFTER_REFUSAL_MS = 2_000;
const AFTER_REFUSAL_AT_MOST_MS = 60_000;

async function readProfiles(): Promise<State> {
  const [list, current] = await Promise.all([
    askUntilAnswered('profiles: the list', () => invoke<Profile[]>('list_profiles')),
    askUntilAnswered('profiles: the current one', () => invoke<number>('current_profile')),
  ]);
  const child = list.find((p) => p.id === current)?.is_child ?? false;
  const roots = child ? await askUntilAnswered("profiles: a child's folders", () => profileRoots(current)) : [];
  return { list, current, loaded: true, roots };
}

let reads = 0;
let newest = 0;

/**
 * Read the list and the current profile again. Goes on only with an answer:
 * a lost one is asked for again, and so is a refused one. Without it nothing says
 * whether this is a child's profile, and a guess would open the whole library.
 */
export async function loadProfiles(): Promise<State> {
  const mine = ++reads;
  for (let wait = AFTER_REFUSAL_MS; ; wait = Math.min(wait * 2, AFTER_REFUSAL_AT_MOST_MS)) {
    try {
      const read = await readProfiles();
      // One held up by a lost answer must not undo what a later one has read.
      if (mine > newest) {
        newest = mine;
        state = read;
        emit();
      }
      return state;
    } catch (e) {
      console.warn(`profiles: could not be read, asked again in ${wait / 1000} s`, e);
      await new Promise((go) => setTimeout(go, wait));
    }
  }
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

/**
 * Whether the library could say who used Skrin last. A refusal is a no: then the
 * profile in use is only the first one, and the person is asked.
 */
export const profileKnown = () =>
  askUntilAnswered('profiles: who was here last', () => invoke<boolean>('profile_known')).catch((e) => {
    console.warn('profiles: who was here last could not be read', e);
    return false;
  });
export const setCurrentProfile = (id: number) => invoke<null>('set_current_profile', { id });
export const addProfile = (name: string, colour: number | null, isChild: boolean) =>
  invoke<Profile>('add_profile', { name, colour, isChild });
export const renameProfile = (id: number, name: string) => invoke<null>('rename_profile', { id, name });
export const updateProfile = (id: number, change: { colour?: number; isChild?: boolean }) =>
  invoke<null>('update_profile', { id, ...change });
export const deleteProfile = (id: number) => invoke<null>('delete_profile', { id });
/** A child's folders (library root ids). */
export const profileRoots = (id: number) => invoke<number[]>('profile_roots', { id });
export const setProfileRoots = (id: number, roots: number[]) =>
  invoke<null>('set_profile_roots', { id, roots });
/** A child's rating ceiling (the country's own label) and minutes a day; null is no limit. */
export const setChildRules = (id: number, ratingCeiling: string | null, dailyMinutes: number | null) =>
  invoke<null>('set_child_rules', { id, ratingCeiling, dailyMinutes });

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

// A switch by name or id, without the picker (self-test plan `profile`, the
// Kinema MCP's `profile`): App does it as a pick from the picker.
let pickHandler: ((id: number) => Promise<void>) | null = null;
export function onPick(handler: ((id: number) => Promise<void>) | null): void {
  pickHandler = handler;
}

/** The profile a plan names, by id or (case aside) name; "Me" is the unnamed one. */
export function findProfile(list: Profile[], which: string | number): Profile | undefined {
  const text = String(which).trim();
  return (
    list.find((p) => String(p.id) === text) ??
    list.find((p) => nameOf(p).toLowerCase() === text.toLowerCase())
  );
}

export async function switchProfileTo(which: string | number): Promise<number> {
  const { list } = await loadProfiles();
  const p = findProfile(list, which);
  if (!p) throw new Error(`No profile ${String(which)}`);
  if (pickHandler) await pickHandler(p.id);
  else {
    await setCurrentProfile(p.id);
    await loadProfiles();
  }
  return p.id;
}
