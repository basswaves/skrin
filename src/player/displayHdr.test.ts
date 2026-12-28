import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Answer = { gdi_name: string; hdr: string };
const backend = vi.hoisted(() => ({
  ask: vi.fn<() => Promise<{ gdi_name: string; hdr: string }>>(),
  set: vi.fn<(name: string, value: string) => Promise<void>>(),
  system: false,
  heard: null as null | (() => void),
  stopped: 0,
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: backend.ask }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (_: string, heard: () => void) => {
    backend.heard = heard;
    return () => void backend.stopped++;
  },
}));
vi.mock('../capabilities', () => ({ capabilitiesNow: () => ({ system_output: backend.system }) }));
vi.mock('./engine', () => ({ mpvSet: backend.set }));

import { followHdr, HDR_SETTLE_MS, hintFor, matchHdrToDisplay, screenMayHaveChanged } from './displayHdr';

const says = (hdr: string): Answer => ({ gdi_name: 'screen', hdr });
/** An answer that comes when the test lets it. */
function later() {
  let give!: (hdr: string) => void;
  const answer = new Promise<Answer>((done) => {
    give = (hdr) => done(says(hdr));
  });
  return { give, answer };
}
const given = () => backend.set.mock.calls.map(([, value]) => value);
const settle = () => vi.advanceTimersByTimeAsync(HDR_SETTLE_MS);

describe('hintFor', () => {
  it('sends HDR only to a screen showing HDR', () => {
    expect(hintFor('on')).toBe('yes');
    expect(hintFor('off')).toBe('no');
    expect(hintFor('unsupported')).toBe('no');
  });

  it('keeps HDR possible when the screen could not be asked', () => {
    expect(hintFor('unknown')).toBe('yes');
  });
});

describe('the hint follows the screen while a film plays', () => {
  let stop: () => void;
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    backend.system = false;
    backend.stopped = 0;
    backend.set.mockResolvedValue(undefined);
    backend.ask.mockResolvedValue(says('on'));
    stop = followHdr();
    await matchHdrToDisplay();
    expect(given()).toEqual(['yes']);
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  it('Skrin put the screen back: HDR is no longer sent', async () => {
    backend.ask.mockResolvedValue(says('off'));
    screenMayHaveChanged();
    await settle();
    expect(given()).toEqual(['yes', 'no']);
  });

  it('Windows says the screen changed: both ways, and only a change is given', async () => {
    for (const hdr of ['off', 'unsupported', 'on', 'on', 'off']) {
      backend.ask.mockResolvedValue(says(hdr));
      backend.heard!();
      await settle();
    }
    expect(given()).toEqual(['yes', 'no', 'yes', 'no']);
  });

  it('several changes in a row are one question, once they have settled', async () => {
    backend.ask.mockClear();
    for (let i = 0; i < 4; i++) {
      backend.heard!();
      await vi.advanceTimersByTimeAsync(HDR_SETTLE_MS - 1);
    }
    expect(backend.ask).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(backend.ask).toHaveBeenCalledTimes(1);
  });

  it('a slow answer from before never replaces a newer one', async () => {
    const slow = later();
    backend.ask.mockReturnValueOnce(slow.answer);
    backend.heard!();
    await settle();
    backend.ask.mockResolvedValue(says('off'));
    backend.heard!();
    await settle();
    slow.give('on');
    await settle();
    expect(given()).toEqual(['yes', 'no']);
  });

  it('nor does the slow answer from before the film', async () => {
    const slow = later();
    backend.ask.mockReturnValueOnce(slow.answer);
    const start = matchHdrToDisplay();
    backend.ask.mockResolvedValue(says('off'));
    backend.heard!();
    await settle();
    slow.give('on');
    await start;
    expect(given()).toEqual(['yes', 'no']);
  });

  it('two hints reach mpv in their order', async () => {
    const done: string[] = [];
    let first!: () => void;
    backend.set.mockImplementation(async (_, value) => {
      if (value === 'no') await new Promise<void>((go) => (first = go));
      done.push(value);
    });
    backend.ask.mockResolvedValue(says('off'));
    backend.heard!();
    await settle();
    backend.ask.mockResolvedValue(says('on'));
    backend.heard!();
    await settle();
    first();
    await settle();
    expect(done).toEqual(['no', 'yes']);
  });

  it('a screen that does not say changes nothing', async () => {
    backend.ask.mockResolvedValue(says('unknown'));
    backend.heard!();
    await settle();
    backend.ask.mockRejectedValue('no answer');
    backend.heard!();
    await settle();
    expect(given()).toEqual(['yes']);
  });

  it('a hint mpv refused is given again at the next change', async () => {
    backend.ask.mockResolvedValue(says('off'));
    backend.set.mockRejectedValueOnce('refused');
    backend.heard!();
    await settle();
    backend.heard!();
    await settle();
    expect(given()).toEqual(['yes', 'no', 'no']);
  });

  it('nothing after the player closed: not a wait, not an answer on its way', async () => {
    const slow = later();
    backend.ask.mockReturnValueOnce(slow.answer);
    backend.heard!();
    await settle();
    backend.heard!();
    stop();
    slow.give('off');
    await settle();
    backend.heard!();
    screenMayHaveChanged();
    await settle();
    expect(given()).toEqual(['yes']);
    expect(backend.ask).toHaveBeenCalledTimes(2);
    expect(backend.stopped).toBe(1);
  });

  it('the next film is always given it: mpv may be a new one', async () => {
    await matchHdrToDisplay();
    expect(given()).toEqual(['yes', 'yes']);
  });
});

it('where the system shows HDR itself (Android) nothing is asked', async () => {
  backend.system = true;
  backend.heard = null;
  const stop = followHdr();
  screenMayHaveChanged();
  await new Promise((done) => setTimeout(done, HDR_SETTLE_MS + 50));
  stop();
  expect(backend.heard).toBeNull();
  expect(backend.ask).not.toHaveBeenCalled();
});
