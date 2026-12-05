import { beforeEach, describe, expect, it, vi } from 'vitest';

const sent: { kind: string }[] = [];
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn((_cmd: string, args: { kind: string }) => {
    sent.push(args);
    return Promise.resolve();
  }),
}));
vi.mock('./engine', () => ({ mpvSet: vi.fn(() => Promise.resolve()) }));
vi.mock('./overlay', () => ({ pageFromVideo: (x: number, y: number) => ({ x, y }) }));

import { handMouseEventsToPage, RELEASE_AFTER_PRESS_MS } from './pageMouse';
import type { MouseEvent } from './mpvMouse';

/** Events reach the page one after another, a release at least 30 ms after its press. */
const flush = () => new Promise((done) => setTimeout(done, 80));

const ev = (seq: number, kind: MouseEvent['kind'] = 'move'): MouseEvent => ({ seq, kind, x: seq, y: 0, time: seq });

describe('handMouseEventsToPage', () => {
  beforeEach(() => {
    sent.length = 0;
  });

  it('two listeners offering the same report: each event reaches the page once', async () => {
    const report = [ev(1), ev(2, 'down'), ev(3, 'up')];
    handMouseEventsToPage(report);
    handMouseEventsToPage(report);
    await flush();
    expect(sent.map((s) => s.kind)).toEqual(['move', 'down', 'up']);
  });

  it('a later report hands only what is new, whoever offers it first', async () => {
    handMouseEventsToPage([ev(2, 'down'), ev(3, 'up'), ev(4)]);
    handMouseEventsToPage([ev(3, 'up'), ev(4), ev(5, 'down')]);
    await flush();
    expect(sent.map((s) => s.kind)).toEqual(['move', 'down']);
  });

  it('a script started again (numbers below the last) is all new', async () => {
    handMouseEventsToPage([ev(1, 'down'), ev(2, 'up')]);
    await flush();
    expect(sent.map((s) => s.kind)).toEqual(['down', 'up']);
  });

  it('a release handed on with its press waits until 30 ms after it (GitHub #40)', async () => {
    // A touchpad tap reaches mpv as press and release together; handed on in
    // the same moment, WebKit dropped the whole click.
    vi.useFakeTimers();
    try {
      handMouseEventsToPage([ev(100, 'down'), ev(101, 'up'), ev(102)]);
      await vi.advanceTimersByTimeAsync(0);
      expect(sent.map((s) => s.kind)).toEqual(['down']);
      await vi.advanceTimersByTimeAsync(RELEASE_AFTER_PRESS_MS - 5);
      expect(sent.map((s) => s.kind)).toEqual(['down']);
      await vi.advanceTimersByTimeAsync(10);
      expect(sent.map((s) => s.kind)).toEqual(['down', 'up', 'move']);
    } finally {
      vi.useRealTimers();
    }
  });
});
