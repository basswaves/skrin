/**
 * The stats panel's mpv reads in one trip (STATS-PANEL.md, "Panel cost").
 * The panel reads ~70 properties once a second, each its own call across the
 * page's bridge; on the 2-core Linux test PC that alone was about half a core.
 *
 * A read learns which properties it asked for; the next read fetches all of
 * them at once (`mpv_get_many`, engine.rs) before it starts, and answers from
 * that snapshot. Anything not in it — the first read, a property only now
 * relevant — is read on its own as before, and joins the next batch. Where the
 * batch fails (an older backend, Android) every read is its own call again.
 *
 * Only for reads that describe the same moment; timing reads (clocks.ts's
 * `audio-pts`) stay direct.
 */
import { invoke } from '@tauri-apps/api/core';
import { readProperty, type ScalarFormat, type ScalarValue } from './engine';

type Key = string;
const keyOf = (name: string, format: ScalarFormat): Key => `${format}\u0000${name}`;

export class PropBatch {
  /** What the last read asked for, in order. */
  private learned = new Map<Key, [string, ScalarFormat]>();
  private asked = new Map<Key, [string, ScalarFormat]>();
  private snapshot = new Map<Key, unknown>();
  private broken = false;

  constructor(
    private readonly fetchMany: (props: [string, ScalarFormat][]) => Promise<unknown[]>,
    private readonly readOne: <F extends ScalarFormat>(name: string, format: F) => Promise<ScalarValue[F] | null>
  ) {}

  /** Start a read: fetch everything the last one asked for. */
  async begin(): Promise<void> {
    this.asked = new Map();
    this.snapshot = new Map();
    if (this.broken || this.learned.size === 0) return;
    const props = [...this.learned.values()];
    try {
      const values = await this.fetchMany(props);
      props.forEach(([name, format], i) => this.snapshot.set(keyOf(name, format), values[i] ?? null));
    } catch {
      this.broken = true;
    }
  }

  /** End a read: what it asked for is the next batch. */
  end(): void {
    this.learned = this.asked;
    this.snapshot = new Map();
  }

  async read<F extends ScalarFormat>(name: string, format: F): Promise<ScalarValue[F] | null> {
    const key = keyOf(name, format);
    this.asked.set(key, [name, format]);
    if (this.snapshot.has(key)) return this.snapshot.get(key) as ScalarValue[F] | null;
    return this.readOne(name, format);
  }

  /** How many of the last read's properties came in the batch, for tests. */
  get batched(): number {
    return this.snapshot.size;
  }
}

/** The panel's batch: one for the whole app (one panel reads at a time). */
export const statsBatch = new PropBatch(
  (props) => invoke<unknown[]>('mpv_get_many', { props }),
  readProperty
);
