import type { MediaFile } from '../library/api';
import { listUnmatched } from './api';
import { loadProviderKeys, matchFiles, type MatchOutcome, type MatchProgress } from './match';

// Bound the IPC payload while keeping most shows together for one lookup.
const MATCH_BATCH = 2000;

/** Each scan starts at the beginning so failed lookups get another chance.
 * Within a scan, move past every file tried, even if the whole page failed. */
export async function matchPending(onProgress: (progress: MatchProgress) => void): Promise<MatchOutcome> {
  const total: MatchOutcome = { matched: 0, unmatched: 0, errors: [] };
  let after: MediaFile | undefined;
  for (;;) {
    const pending = await listUnmatched(MATCH_BATCH, after);
    if (pending.length === 0) break;
    // A provider may have rejected the built-in key during the previous batch.
    const result = await matchFiles(pending, await loadProviderKeys(), onProgress);
    total.matched += result.matched;
    total.unmatched += result.unmatched;
    total.errors.push(...result.errors);
    if (pending.length < MATCH_BATCH) break;
    after = pending[pending.length - 1];
  }
  return total;
}
