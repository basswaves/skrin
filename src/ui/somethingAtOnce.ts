/**
 * "Play something: ask first / play at once" (Settings → Playback; GitHub
 * #43). Ask first is what Play something always did — the pick, with Play,
 * Another and Not now. Play at once starts the pick straight away, chosen by
 * the same rules (somethingPick.ts); the player's title says what is playing,
 * and Back leaves it. Ask first unless switched.
 */
import { getSetting } from '../metadata/api';
import type { ContinueItem } from '../player/api';
import type { Title } from './api';
import { candidates, pick, remember, type Pool } from './somethingPick';

export const SOMETHING_MODE_KEY = 'play_something_mode';

export type SomethingMode = 'ask' | 'now';

/** Anything but a stored "now" is ask first. */
export function somethingMode(stored: string | null | undefined): SomethingMode {
  return stored === 'now' ? 'now' : 'ask';
}

export async function readSomethingMode(): Promise<SomethingMode> {
  return somethingMode(await getSetting(SOMETHING_MODE_KEY).catch(() => null));
}

/** One pick from the pool, remembered so Another / the next press chooses
 *  something else. Null when everything has been watched. */
export function drawPick(pool: Pool, resumable: readonly ContinueItem[]): Title | null {
  const resuming = new Set(
    resumable.filter((item) => item.kind !== 'video').map((item) => item.title_id)
  );
  const picked = pick(candidates(pool.titles, resuming));
  if (picked) remember(picked);
  return picked;
}
