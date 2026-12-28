/**
 * Which film Media3 is given when the share takes its time (Android): never
 * one whose player closed, or that another film replaced, while the files
 * beside it were looked for. And always the one that is wanted.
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

vi.mock('@tauri-apps/api/core', () => ({
  addPluginListener: vi.fn(async () => ({})),
  invoke: vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    if (command === 'capabilities') return { engine: 'media3' };
    const question = `${command} ${String(args.path ?? '')}`.trim();
    asked.push(question);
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
