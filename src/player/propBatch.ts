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
import { readProperty } from './engine';
import { formatOf, type MpvReadable, type ScalarFormat, type ValueOf } from './mpvProps';

export class PropBatch {
  /** What the last read asked for, in order. */
  private learned = new Set<MpvReadable>();
  private asked = new Set<MpvReadable>();
  private snapshot = new Map<MpvReadable, unknown>();
  private broken = false;

  constructor(
    private readonly fetchMany: (props: [string, ScalarFormat][]) => Promise<unknown[]>,
    private readonly readOne: <W extends MpvReadable>(name: W) => Promise<ValueOf<W> | null>
  ) {}

  /** Start a read: fetch everything the last one asked for. */
  async begin(): Promise<void> {
    this.asked = new Set();
    this.snapshot = new Map();
    if (this.broken || this.learned.size === 0) return;
    const names = [...this.learned];
    try {
      // Rust reads each in the format the catalogue gives it (mpvProps.ts).
      const values = await this.fetchMany(names.map((n) => [n, formatOf(n) as ScalarFormat]));
      names.forEach((name, i) => this.snapshot.set(name, values[i] ?? null));
    } catch {
      this.broken = true;
    }
  }

  /** End a read: what it asked for is the next batch. */
  end(): void {
    this.learned = this.asked;
    this.snapshot = new Map();
  }

  async read<W extends MpvReadable>(name: W): Promise<ValueOf<W> | null> {
    this.asked.add(name);
    if (this.snapshot.has(name)) return this.snapshot.get(name) as ValueOf<W> | null;
    return this.readOne(name);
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
