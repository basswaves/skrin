/**
 * The order of Home's rows, and which are hidden (owner's F5, round 14, D3
 * option A): Settings → Home lists every row with Move up, Move down and a
 * switch to show it, and "Put back as it was".
 *
 * By kind, not by row: collections and genres come and go with the library,
 * so "your collections" and "genres" each keep one place, whatever is in
 * them. The hero and the notices are not rows and always come first.
 *
 * One store for the interface (as My list's): Settings changes it and Home,
 * already drawn behind, follows at once. Kept in the library's settings.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { getSetting, setSetting } from '../metadata/api';

export type HomeRowKind =
  | 'continue'
  | 'mylist'
  | 'playlists'
  | 'collections'
  | 'recent'
  | 'shelves'
  | 'readymade'
  | 'genres';

export interface HomeRow {
  kind: HomeRowKind;
  hidden: boolean;
}

/** Home as it has always been. */
export const DEFAULT_HOME_ROWS: HomeRowKind[] = [
  'continue',
  'mylist',
  'playlists',
  'collections',
  'recent',
  'shelves',
  'readymade',
  'genres',
];

/** What each row is called in Settings. */
export const HOME_ROW_NAMES: Record<HomeRowKind, string> = {
  continue: 'Continue watching',
  mylist: 'My list',
  playlists: 'Playlists',
  collections: 'Your collections',
  recent: 'Recently added',
  shelves: 'TV shows and Movies',
  readymade: 'Picture and sound collections (4K, Dolby Vision…)',
  genres: 'Genres',
};

export const HOME_LAYOUT_KEY = 'home_layout';

const defaults = (): HomeRow[] => DEFAULT_HOME_ROWS.map((kind) => ({ kind, hidden: false }));

/**
 * The saved layout, made whole: a kind it does not know is dropped (an older
 * Skrin's), and a kind it lacks (a newer row) goes at the end, shown.
 */
export function parseHomeLayout(raw: string | null): HomeRow[] {
  if (!raw) return defaults();
  let saved: unknown;
  try {
    saved = JSON.parse(raw);
  } catch {
    return defaults();
  }
  if (!Array.isArray(saved)) return defaults();
  const rows: HomeRow[] = [];
  for (const entry of saved) {
    const kind = (entry as { kind?: unknown })?.kind;
    if (typeof kind !== 'string' || !DEFAULT_HOME_ROWS.includes(kind as HomeRowKind)) continue;
    if (rows.some((r) => r.kind === kind)) continue;
    rows.push({ kind: kind as HomeRowKind, hidden: (entry as { hidden?: unknown }).hidden === true });
  }
  for (const kind of DEFAULT_HOME_ROWS) {
    if (!rows.some((r) => r.kind === kind)) rows.push({ kind, hidden: false });
  }
  return rows;
}

export const formatHomeLayout = (rows: HomeRow[]) => JSON.stringify(rows);

/** One place up (-1) or down (1); at an end, unchanged. */
export function moveRow(rows: HomeRow[], kind: HomeRowKind, by: -1 | 1): HomeRow[] {
  const at = rows.findIndex((r) => r.kind === kind);
  const to = at + by;
  if (at < 0 || to < 0 || to >= rows.length) return rows;
  const next = [...rows];
  [next[at], next[to]] = [next[to], next[at]];
  return next;
}

export function showRow(rows: HomeRow[], kind: HomeRowKind, shown: boolean): HomeRow[] {
  return rows.map((r) => (r.kind === kind ? { ...r, hidden: !shown } : r));
}

export function isDefaultLayout(rows: HomeRow[]): boolean {
  return rows.every((r, i) => r.kind === DEFAULT_HOME_ROWS[i] && !r.hidden);
}

let layout: HomeRow[] = defaults();
let loaded = false;
let loading = false;
const listeners = new Set<() => void>();

function publish(next: HomeRow[]): void {
  layout = next;
  for (const listener of listeners) listener();
}

function load(): void {
  if (loaded || loading) return;
  loading = true;
  void getSetting(HOME_LAYOUT_KEY)
    .then((raw) => {
      loaded = true;
      publish(parseHomeLayout(raw));
    })
    .catch((e: unknown) => console.warn('home layout: could not be read', e))
    .finally(() => {
      loading = false;
    });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Home's rows in their order, hidden ones marked; read on first use. */
export function useHomeLayout(): HomeRow[] {
  useEffect(load, []);
  return useSyncExternalStore(subscribe, () => layout);
}

/** Change the layout: shown at once, written behind. */
export function setHomeLayout(next: HomeRow[]): Promise<void> {
  loaded = true;
  publish(next);
  return setSetting(HOME_LAYOUT_KEY, formatHomeLayout(next)).catch((e: unknown) =>
    console.warn('home layout: could not be kept', e)
  );
}
