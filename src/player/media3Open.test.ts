/**
 * Which film Media3 is given when the share takes its time (Android): never
 * one whose player closed, or that another film replaced, while the files
 * beside it were looked for. And always the one that is wanted, also when a
 * question or its answer is lost on the way (GOTCHAS, "One lost answer…").
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const FILM = 'smb://nas/films/one.mkv';
const OTHER = 'smb://nas/films/two.mkv';

/** What the core and the plugin were asked, in order. */
let asked: string[] = [];
/** The film each `open` was for. */
let opened: unknown[] = [];
/** Questions held back, by command and path, until the test answers them. */
let held = new Map<string, () => void>();
let hold: (question: string) => boolean = () => false;
let beside: string[] = [];
/** The first of this command is lost, on the way there or on the way back. */
let lose: { command: string; what: 'question' | 'answer' } | null = null;
function loseNow(command: string, what: 'question' | 'answer'): boolean {
  if (lose?.command !== command || lose.what !== what) return false;
  lose = null;
  return true;
}
/** Every listener the plugin has, the `ask` of every open it got, and what it was told of pausing. */
let listening: ((event: unknown) => void)[] = [];
let asks: unknown[] = [];
let paused: unknown[] = [];

vi.mock('@tauri-apps/api/core', () => ({
  addPluginListener: vi.fn(async (_plugin: string, _event: string, hear: (event: unknown) => void) => {
    asked.push('listen');
    if (loseNow('listen', 'question')) await new Promise(() => undefined);
    listening.push(hear);
    if (loseNow('listen', 'answer')) await new Promise(() => undefined);
    return {};
  }),
  invoke: vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    if (command === 'capabilities') return { engine: 'media3' };
    const question = `${command} ${String(args.path ?? '')}`.trim();
    asked.push(question);
    if (loseNow(command, 'question')) return new Promise(() => undefined);
    if (command === 'plugin:media3|open') asks.push(args.ask);
    if (command === 'plugin:media3|set_paused') paused.push(args.paused);
    if (loseNow(command, 'answer')) return new Promise(() => undefined);
    if (hold(question)) await new Promise<void>((answer) => held.set(question, answer));
    if (command === 'stream_address') return `http://127.0.0.1/${String(args.path)}`;
    if (command === 'subtitle_files')
      return beside.map((path) => ({ path, language: 'nl', forced: false, hearing_impaired: false }));
    if (command === 'plugin:media3|open') opened.push(args.path);
    return null;
  }),
}));

async function player() {
  vi.resetModules();
  await (await import('../capabilities')).loadCapabilities();
  return import('./engine');
}
const settled = () => new Promise((done) => setTimeout(done, 0));
async function answer(question: string) {
  await vi.waitFor(() => expect(held.has(question)).toBe(true));
  held.get(question)!();
  await settled();
}

// The first load reads and translates the player's modules: 452 of the first
// test's 464 ms on an idle PC, 3 to 4 ms for each load after it. On a full PC it
// went past that test's own 5 s, and nothing about the film is measured by it.
beforeAll(async () => {
  await player();
}, 60_000);

beforeEach(() => {
  asked = [];
  opened = [];
  held = new Map();
  hold = () => false;
  beside = [];
  lose = null;
  listening = [];
  asks = [];
  paused = [];
});

describe('a film that is no longer wanted is never opened', () => {
  const waits = [
    ['its own address', `stream_address ${FILM}`],
    ['the files beside it', `subtitle_files ${FILM}`],
    ["a subtitle's address", 'stream_address smb://nas/films/one.nl.srt'],
  ];

  it.each(waits)('Back while waiting for %s', async (_, question) => {
    beside = ['smb://nas/films/one.nl.srt'];
    hold = (q) => q === question;
    const engine = await player();
    const opening = engine.openFile(FILM, null);
    await vi.waitFor(() => expect(held.has(question)).toBe(true));
    await engine.stopPlayback();
    await answer(question);
    await opening;
    expect(opened).toEqual([]);
    expect(asked).toContain('plugin:media3|stop');
  });

  it.each(waits)('another film chosen while waiting for %s', async (_, question) => {
    beside = ['smb://nas/films/one.nl.srt'];
    const engine = await player();
    let first = true;
    hold = (q) => q === question && first && !(first = false);
    const slow = engine.openFile(FILM, null);
    await vi.waitFor(() => expect(held.has(question)).toBe(true));
    await engine.openFile(OTHER, null);
    await answer(question);
    await slow;
    expect(opened).toEqual([OTHER]);
  });

  it('an open already sent is followed by the stop, which closes it', async () => {
    hold = (q) => q.startsWith('plugin:media3|open');
    const engine = await player();
    const opening = engine.openFile(FILM, null);
    await vi.waitFor(() => expect(held.has(`plugin:media3|open ${FILM}`)).toBe(true));
    await engine.stopPlayback();
    await answer(`plugin:media3|open ${FILM}`);
    await opening;
    expect(asked.slice(-2)).toEqual([`plugin:media3|open ${FILM}`, 'plugin:media3|stop']);
  });
});

describe('a film that is wanted always opens', () => {
  it('the first, the next, and one after a stop', async () => {
    const engine = await player();
    await engine.openFile(FILM, null);
    await engine.openFile(OTHER, 12);
    await engine.stopPlayback();
    await engine.openFile(FILM, null, 0.5);
    expect(opened).toEqual([FILM, OTHER, FILM]);
  });

  it('chosen again while a stop is still being answered', async () => {
    hold = (q) => q === 'plugin:media3|stop';
    const engine = await player();
    const stopping = engine.stopPlayback();
    await engine.openFile(FILM, null);
    await answer('plugin:media3|stop');
    await stopping;
    expect(opened).toEqual([FILM]);
  });

  it('a subtitle added or a track chosen while it waits does not take it away', async () => {
    hold = (q) => q === `subtitle_files ${FILM}`;
    const engine = await player();
    const opening = engine.openFile(FILM, null);
    await engine.addSubtitle('/cache/one.srt', 'nl', 'Dutch').catch(() => undefined);
    await engine.setPaused(true);
    await answer(`subtitle_files ${FILM}`);
    await opening;
    expect(opened).toEqual([FILM]);
  });
});

describe('a question or an answer lost on the way', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    return () => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    };
  });
  const later = () => vi.advanceTimersByTimeAsync(20_000);

  it.each(['question', 'answer'] as const)('the listener (%s): the film waits for it, and each event is heard once', async (what) => {
    const engine = await player();
    lose = { command: 'listen', what };
    const heard: unknown[] = [];
    void engine.onPlaybackEvent((event) => heard.push(event));
    const opening = engine.openFile(FILM, null);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(opened).toEqual([]);
    await later();
    await opening;
    expect(opened).toEqual([FILM]);
    expect(listening).toHaveLength(what === 'answer' ? 2 : 1);
    for (const hear of listening) hear({ type: 'loaded' });
    for (const hear of listening) hear({ type: 'restarted' });
    expect(heard).toEqual([{ type: 'loaded' }, { type: 'restarted' }]);
  });

  for (const command of ['stream_address', 'subtitle_files', 'plugin:media3|open'])
    it.each(['question', 'answer'] as const)(`${command} (%s): the film opens`, async (what) => {
      const engine = await player();
      lose = { command, what };
      const opening = engine.openFile(FILM, null);
      await later();
      await opening;
      expect(opened).toEqual([FILM]);
      // Twice from the page is one asking to the plugin, which knows it again.
      expect(new Set(asks).size).toBe(1);
    });

  it('an open that was lost is not sent again once the player has closed', async () => {
    const engine = await player();
    lose = { command: 'plugin:media3|open', what: 'question' };
    const opening = engine.openFile(FILM, null);
    await vi.advanceTimersByTimeAsync(500);
    await engine.stopPlayback();
    await later();
    await opening;
    expect(asks).toEqual([]);
  });

  it('a stop that was lost is sent again, but never into the next film', async () => {
    const engine = await player();
    await engine.openFile(FILM, null);
    lose = { command: 'plugin:media3|stop', what: 'question' };
    const stops = () => asked.filter((q) => q === 'plugin:media3|stop').length;
    void engine.stopPlayback();
    await later();
    expect(stops()).toBe(2);
    lose = { command: 'plugin:media3|stop', what: 'question' };
    void engine.stopPlayback();
    await engine.openFile(OTHER, null);
    await later();
    expect(stops()).toBe(3);
  });

  it('a pause that was lost says what is wanted by then', async () => {
    const engine = await player();
    lose = { command: 'plugin:media3|set_paused', what: 'question' };
    void engine.setPaused(true);
    await vi.advanceTimersByTimeAsync(500);
    await engine.setPaused(false);
    await later();
    expect(paused).toEqual([false, false]);
  });
});
