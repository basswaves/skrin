// A page lookup that never answers, or a 429 asking for a day's wait, must not
// hold the one-at-a-time queue (review A6-01, A6-06).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Fake = { status: number; retryAfter?: string; body?: unknown } | 'never' | 'stall';
let script: Fake[] = [];
let calls = 0;
vi.mock('@tauri-apps/plugin-http', () => ({
  fetch: vi.fn(() => {
    calls++;
    const next = script.shift() ?? { status: 200, body: { results: [] } };
    if (next === 'never') return new Promise(() => undefined);
    const stalls = next === 'stall';
    const spec = stalls ? { status: 200, retryAfter: undefined, body: undefined } : next;
    return Promise.resolve({
      ok: spec.status < 300,
      status: spec.status,
      headers: { get: (n: string) => (n === 'retry-after' ? (spec.retryAfter ?? null) : null) },
      json: () => (stalls ? new Promise(() => undefined) : Promise.resolve(spec.body)),
    });
  }),
}));
vi.mock('../db', () => ({ getSetting: async () => null, setSetting: async () => undefined }));
const online = { offline: false, imdbRatings: true, imdbTitles: false };
const readMode = vi.fn<() => Promise<unknown>>();
vi.mock('@tauri-apps/api/core', () => ({ invoke: () => readMode() }));
vi.mock('../net/proxy', () => ({ proxyFetchOptions: async () => ({}) }));
const { offlineChanged, offlineState, KEPT_HERE } = await import('../net/offline');
const P = await import('./providers');

beforeEach(() => {
  vi.useFakeTimers();
  script = [];
  calls = 0;
  readMode.mockReset().mockResolvedValue(online);
  offlineChanged();
});
afterEach(() => vi.useRealTimers());

const settle = (p: Promise<unknown>) => p.then(() => 'ok', (e: Error) => e.message);

describe('page lookup limits', () => {
  it.each(['failed', 'malformed'])('blocks a %s privacy lookup and recovers on the next request', async (kind) => {
    if (kind === 'failed') readMode.mockRejectedValueOnce(new Error('IPC unavailable'));
    else readMode.mockResolvedValueOnce({ offline: 'false' });
    expect(await settle(P.fetchPolitely('https://example.test', 'test'))).toBe(KEPT_HERE);
    expect(calls).toBe(0);
    await P.fetchPolitely('https://example.test', 'test');
    expect(calls).toBe(1);
  });

  it('ignores an online answer superseded by a switch during IPC', async () => {
    let finish!: (value: unknown) => void;
    readMode.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const pending = offlineState();
    await Promise.resolve();
    readMode.mockResolvedValue({ ...online, offline: true });
    offlineChanged();
    finish(online);
    expect((await pending).offline).toBe(true);
  });

  it('stops a pending retry when the viewer switches to offline mode', async () => {
    script = [{ status: 429, retryAfter: '5' }];
    const result = settle(P.fetchPolitely('https://example.test', 'test'));
    await vi.advanceTimersByTimeAsync(100);
    expect(calls).toBe(1);
    readMode.mockResolvedValue({ ...online, offline: true });
    offlineChanged();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe(KEPT_HERE);
    expect(calls).toBe(1);
  });

  it('a TVmaze request that never answers fails after the limit and the next one runs', async () => {
    script = ['never', { status: 200, body: [] }];
    const a = settle(P.tvmazeSearch('A'));
    const b = settle(P.tvmazeSearch('B'));
    await vi.advanceTimersByTimeAsync(P.REQUEST_TIMEOUT_MS + 1_000);
    expect(await a).toMatch(/no answer/);
    expect(await b).toBe('ok');
    expect(calls).toBe(2);
  });

  it('headers that arrive and a body that then stalls fail after the limit too', async () => {
    script = ['stall', { status: 200, body: [] }];
    const a = settle(P.tvmazeSearch('A'));
    const b = settle(P.tvmazeSearch('B'));
    await vi.advanceTimersByTimeAsync(P.REQUEST_TIMEOUT_MS + 1_000);
    expect(await a).toMatch(/no answer/);
    expect(await b).toBe('ok');
  });

  it('a 429 asking for a day fails at once with a plain message', async () => {
    script = [{ status: 429, retryAfter: '86400' }];
    const r = settle(P.tvmazeSearch('A'));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await r).toMatch(/asked for a wait of 86400 s/);
    expect(calls).toBe(1);
  });

  it('a short Retry-After is still waited out', async () => {
    script = [{ status: 429, retryAfter: '5' }, { status: 200, body: [] }];
    const r = settle(P.tvmazeSearch('A'));
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await r).toBe('ok');
    expect(calls).toBe(2);
  });

  it('OMDb with a long wait fails plainly, not with an undefined read', async () => {
    script = [{ status: 429, retryAfter: '3600' }];
    const r = settle(P.omdbTomatometer('k', 'tt1'));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await r).toMatch(/asked for a wait/);
  });

  it('OMDb with an empty body does not read undefined', async () => {
    script = [{ status: 500 }];
    const r = settle(P.omdbTomatometer('k', 'tt1'));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await r).toBe('OMDb: HTTP 500');
  });
});
