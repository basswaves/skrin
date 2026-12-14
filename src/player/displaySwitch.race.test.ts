import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const backend = vi.hoisted(() => ({
  invoke: vi.fn(),
  set: vi.fn(),
  fullscreen: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: backend.invoke }));
vi.mock('../capabilities', () => ({ capabilitiesNow: () => null }));
vi.mock('../metadata/api', () => ({
  getSetting: async (key: string) => key === 'display_switch_refresh' ? 'on' : null,
}));
vi.mock('./equipment', () => ({ formatRate: String, getEquipment: async () => null }));
vi.mock('./engine', () => ({
  isPictureFullscreen: backend.fullscreen,
  mpvSet: backend.set,
}));

import { restoreScreen, switchForFilm, switchOutcome } from './displaySwitch';

const now = { width: 1920, height: 1080, rate: 60, hz: 60 };
const cinema = { ...now, rate: 24, hz: 24, exact_rate: 24 };
const screen = { ...now, gdi_name: 'screen', hdr: 'off', modes: [now, cinema] };
const film = { ...now, fps: 24, hdr: false };

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => { open = resolve; });
  return { open, wait };
}

describe('restoring the desktop while a match is pending', () => {
  const writes: string[] = [];
  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
    vi.useFakeTimers();
    writes.length = 0;
    backend.fullscreen.mockResolvedValue(true);
    backend.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'screen_now') return screen;
      writes.push(cmd);
      return cmd === 'switch_screen' ? cinema : true;
    });
    backend.set.mockImplementation(async (_: string, rate: number) => {
      writes.push('fps=' + rate);
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it.each(['fullscreen', 'screen', 'pause'])('retires a late %s response', async (stage) => {
    const pending = gate();
    if (stage === 'fullscreen') backend.fullscreen.mockReturnValueOnce(pending.wait.then(() => true));
    if (stage === 'screen') backend.invoke.mockReturnValueOnce(pending.wait.then(() => screen));
    const before = vi.fn(() => stage === 'pause' ? pending.wait : undefined);
    const match = switchForFilm(film, before);
    await vi.runAllTimersAsync();
    await restoreScreen();
    pending.open();
    await vi.runAllTimersAsync();
    expect(await match).toBe(false);
    expect(before).toHaveBeenCalledTimes(stage === 'pause' ? 1 : 0);
    expect(writes).toEqual(['restore_screen', 'fps=0']);
    expect(switchOutcome()).toBeNull();
  });

  it('restores after a native switch already in flight, without setting stale FPS', async () => {
    const pending = gate();
    backend.invoke.mockResolvedValueOnce(screen).mockImplementationOnce(async () => {
      await pending.wait;
      writes.push('switched');
      return cinema;
    });
    const match = switchForFilm(film);
    await vi.runAllTimersAsync();
    const restore = restoreScreen();
    await vi.runAllTimersAsync();
    pending.open();
    await vi.runAllTimersAsync();
    await Promise.all([match, restore]);
    expect(writes).toEqual(['switched', 'restore_screen', 'fps=0']);
    expect(switchOutcome()).toBeNull();
  });

  it('waits for an in-flight FPS write before clearing it and matching again', async () => {
    const pending = gate();
    backend.set.mockImplementationOnce(async () => {
      await pending.wait;
      writes.push('late fps=24');
    });
    const first = switchForFilm(film);
    await vi.runAllTimersAsync();
    const restore = restoreScreen();
    const next = switchForFilm(film);
    await vi.runAllTimersAsync();
    expect(writes).toEqual(['switch_screen']);
    pending.open();
    await vi.runAllTimersAsync();
    expect(await Promise.all([first, restore, next])).toEqual([false, undefined, true]);
    expect(writes).toEqual([
      'switch_screen', 'late fps=24', 'restore_screen', 'fps=0', 'switch_screen', 'fps=24',
    ]);
  });

  it('does not change modes when the desktop has already left fullscreen', async () => {
    backend.fullscreen.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const match = switchForFilm(film);
    await vi.runAllTimersAsync();
    expect(await match).toBe(false);
    expect(writes).toEqual([]);
  });

  it('matches again after a failed switch and restoration', async () => {
    backend.invoke.mockResolvedValueOnce(screen).mockRejectedValueOnce(new Error('driver'));
    await expect(switchForFilm(film)).rejects.toThrow('driver');
    await restoreScreen();
    const match = switchForFilm(film);
    await vi.runAllTimersAsync();
    expect(await match).toBe(true);
    expect(writes).toEqual(['restore_screen', 'fps=0', 'switch_screen', 'fps=24']);
  });
});
