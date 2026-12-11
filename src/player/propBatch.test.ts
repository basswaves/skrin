import { describe, expect, it, vi } from 'vitest';
import type { ScalarFormat } from './mpvProps';
import { PropBatch } from './propBatch';

function setup(fail = false) {
  const mpv: Record<string, unknown> = { 'video-codec': 'hevc', 'display-fps': 60, 'video-format': null };
  const fetchMany = vi.fn(async (props: [string, ScalarFormat][]) => {
    if (fail) throw new Error('no such command');
    return props.map(([n]) => mpv[n] ?? null);
  });
  const readOne = vi.fn(async (name: string) => (mpv[name] ?? null) as never);
  return { mpv, fetchMany, readOne, b: new PropBatch(fetchMany, readOne) };
}

describe('PropBatch', () => {
  it('reads one by one the first time, then all in one call', async () => {
    const { b, fetchMany, readOne, mpv } = setup();
    await b.begin();
    expect(await b.read('video-codec')).toBe('hevc');
    expect(await b.read('video-format')).toBeNull();
    b.end();
    expect(fetchMany).not.toHaveBeenCalled();
    expect(readOne).toHaveBeenCalledTimes(2);

    mpv['video-codec'] = 'av1';
    await b.begin();
    expect(fetchMany).toHaveBeenCalledTimes(1);
    expect(await b.read('video-codec')).toBe('av1');
    expect(await b.read('video-format')).toBeNull();
    // Something new this time: read on its own, batched next time.
    expect(await b.read('display-fps')).toBe(60);
    b.end();
    expect(readOne).toHaveBeenCalledTimes(3);

    await b.begin();
    expect(fetchMany.mock.calls[1][0]).toHaveLength(3);
    expect(b.batched).toBe(3);
  });

  it('asks for each in the format the catalogue gives it', async () => {
    const { b, fetchMany } = setup();
    await b.begin();
    await b.read('display-fps');
    await b.read('video-codec');
    b.end();
    await b.begin();
    expect(fetchMany.mock.calls[0][0]).toEqual([
      ['display-fps', 'double'],
      ['video-codec', 'string'],
    ]);
  });

  it('falls back to single reads for good where the batch fails', async () => {
    const { b, fetchMany, readOne } = setup(true);
    await b.begin();
    await b.read('video-codec');
    b.end();
    await b.begin();
    expect(await b.read('video-codec')).toBe('hevc');
    b.end();
    await b.begin();
    expect(fetchMany).toHaveBeenCalledTimes(1);
    expect(readOne).toHaveBeenCalledTimes(2);
  });
});
