import { describe, expect, it, vi } from 'vitest';
import type { Progress } from './api';
import {
  fileOpened,
  noPendingResume,
  startFilm,
  type FilmStartPlayer,
  type FilmToStart,
} from './filmStart';

// A stand-in player that writes down every step it is asked for, in order.
// `as` says which system it stands for: a PC with mpv, or Android, where
// the system routes the sound and mpv's own settings are not there.
interface Options {
  as?: 'mpv' | 'android';
  stored?: Progress | null;
  mayswitch?: boolean;
  fullscreen?: boolean;
  open?: { path: string | null; position: number | null; duration: number | null };
  fails?: Partial<Record<keyof FilmStartPlayer, unknown>>;
  /** Runs when a step is asked for, before it answers. */
  during?: Partial<Record<keyof FilmStartPlayer, () => void>>;
}

function standIn(o: Options = {}) {
  const calls: string[] = [];
  const opened: unknown[] = [];
  const chapters: unknown[] = [];
  const mpv = (o.as ?? 'mpv') === 'mpv';
  const step =
    <T>(name: keyof FilmStartPlayer, answer: T, said?: string) =>
    async () => {
      calls.push(said ?? name);
      o.during?.[name]?.();
      if (o.fails && name in o.fails) throw o.fails[name];
      return answer;
    };
  const player: FilmStartPlayer = {
    startEngine: step('startEngine', 'mpv'),
    storedProgress: (id) => step('storedProgress', o.stored ?? null, `storedProgress ${id}`)(),
    storedLooseProgress: (p) =>
      step('storedLooseProgress', o.stored ?? null, `storedLooseProgress ${p}`)(),
    hintHdr: step('hintHdr', undefined),
    resetSpeed: step('resetSpeed', undefined),
    systemRoutesSound: () => !mpv,
    applySoundRoute: step('applySoundRoute', undefined),
    applySoundDelay: step('applySoundDelay', undefined),
    hasMpv: () => mpv,
    applySubtitleTiming: (p) => step('applySubtitleTiming', undefined, `applySubtitleTiming ${p}`)(),
    applyStereo: step('applyStereo', null),
    keepTvFullscreen: step('keepTvFullscreen', undefined),
    startFullscreen: step('startFullscreen', undefined),
    isPictureFullscreen: step('isPictureFullscreen', o.fullscreen ?? false),
    floatWindow: step('floatWindow', undefined),
    mayswitch: step('mayswitch', o.mayswitch ?? false),
    setPaused: (p) => step('setPaused', undefined, `setPaused ${p}`)(),
    openFile: (p, start, share) =>
      step('openFile', undefined, `openFile ${p} start=${start} share=${share}`)(),
    matchScreen: step('matchScreen', undefined),
    nowPlaying: step('nowPlaying', o.open ?? { path: null, position: null, duration: null }),
    opened: (info) => {
      calls.push('opened');
      opened.push(info);
    },
    addSubtitlesBeside: (p) => step('addSubtitlesBeside', undefined, `addSubtitlesBeside ${p}`)(),
    applyTitleLanguages: step('applyTitleLanguages', undefined),
    applyVideoSync: step('applyVideoSync', undefined),
    applyRememberedStepDown: step('applyRememberedStepDown', undefined),
    readChapters: step('readChapters', [{ time: 0, title: 'One' }]),
    setChapters: (c) => {
      calls.push('setChapters');
      chapters.push(c);
    },
  };
  return { player, calls, opened, chapters };
}

const film = (more: Partial<FilmToStart> = {}): FilmToStart => ({
  path: 'C:\\films\\a.mkv',
  fileId: 7,
  ...more,
});
const progress = (position: number, duration = 1400, more: Partial<Progress> = {}): Progress =>
  ({ position_secs: position, duration_secs: duration, completed: false, ...more });
const always = () => true;
const quiet = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined);

describe('starting a film on a PC with mpv', () => {
  it('takes every step before the file, in order, then plays', async () => {
    const s = standIn();
    await startFilm(film(), s.player, noPendingResume(), always);
    expect(s.calls).toEqual([
      'startEngine',
      'storedProgress 7',
      'hintHdr',
      'resetSpeed',
      'applySoundRoute',
      'applySoundDelay',
      'applySubtitleTiming C:\\films\\a.mkv',
      'applyStereo',
      'keepTvFullscreen',
      'startFullscreen',
      'isPictureFullscreen',
      'mayswitch',
      'openFile C:\\films\\a.mkv start=null share=null',
      'setPaused false',
    ]);
  });

  it('"Start videos in full screen" goes full screen before the switch is weighed (GitHub #42)', async () => {
    const s = standIn({ mayswitch: true, fullscreen: true });
    await startFilm(film(), s.player, noPendingResume(), always);
    const at = (c: string) => s.calls.indexOf(c);
    expect(at('startFullscreen')).toBeGreaterThan(at('keepTvFullscreen'));
    expect(at('startFullscreen')).toBeLessThan(at('isPictureFullscreen'));
    expect(at('startFullscreen')).toBeLessThan(at('mayswitch'));
    expect(s.calls).toContain('matchScreen');
  });

  it('pauses before opening when the screen may switch, and plays only after the switch', async () => {
    const s = standIn({ mayswitch: true, fullscreen: true });
    await startFilm(film(), s.player, noPendingResume(), always);
    expect(s.calls.slice(s.calls.indexOf('isPictureFullscreen'))).toEqual([
      'isPictureFullscreen',
      'floatWindow',
      'mayswitch',
      'setPaused true',
      'openFile C:\\films\\a.mkv start=null share=null',
      'matchScreen',
      'setPaused false',
    ]);
  });

  it('stays paused after the switch when the film is to start paused', async () => {
    const s = standIn({ mayswitch: true });
    await startFilm(film({ startPaused: true }), s.player, noPendingResume(), always);
    expect(s.calls.slice(-2)).toEqual(['matchScreen', 'setPaused true']);
  });

  it('opens at the resume point, never opened and then seeked', async () => {
    const s = standIn({ stored: progress(311) });
    const pending = noPendingResume();
    await startFilm(film(), s.player, pending, always);
    expect(s.calls).toContain('openFile C:\\films\\a.mkv start=311 share=null');
    expect(pending).toEqual({ seek: 311, share: null });
  });

  it('opens at a share of the file when only the share is known', async () => {
    const s = standIn({ stored: progress(0, 0, { fraction: 0.4 }) });
    await startFilm(film(), s.player, noPendingResume(), always);
    expect(s.calls).toContain('openFile C:\\films\\a.mkv start=null share=0.4');
  });

  it('a resume point given with the film wins, and the stored one is not read', async () => {
    const s = standIn({ stored: progress(311) });
    await startFilm(film({ resumeAt: 50 }), s.player, noPendingResume(), always);
    expect(s.calls).not.toContain('storedProgress 7');
    expect(s.calls).toContain('openFile C:\\films\\a.mkv start=50 share=null');
  });

  it('"Play from start" reads no stored position', async () => {
    const s = standIn({ stored: progress(311) });
    await startFilm(film({ fromStart: true }), s.player, noPendingResume(), always);
    expect(s.calls).not.toContain('storedProgress 7');
    expect(s.calls).toContain('openFile C:\\films\\a.mkv start=null share=null');
  });

  it('a video from outside the library resumes by its path', async () => {
    const s = standIn({ stored: progress(120) });
    await startFilm(film({ fileId: null, resumeByPath: true }), s.player, noPendingResume(), always);
    expect(s.calls).toContain('storedLooseProgress C:\\films\\a.mkv');
    expect(s.calls).toContain('openFile C:\\films\\a.mkv start=120 share=null');
  });

  it('a place kept by path is opened at, unless the file is another one now', async () => {
    const stored = progress(600, 1400, { kept_size: 1000 });
    for (const changed of [false, true]) {
      const s = standIn({ stored });
      const pending = noPendingResume();
      let size: number | undefined;
      s.player.openFile = async (_path, start, _share, kept) => {
        expect(start).toBe(600);
        size = kept?.size;
        if (changed) kept?.onChanged();
      };
      await startFilm(film(), s.player, pending, always);
      expect(size).toBe(1000);
      expect(pending.seek).toBe(changed ? null : 600);
    }
  });

  it('a late answer about the film before leaves the next film its place', async () => {
    const pending = noPendingResume();
    let answer = () => undefined as void;
    let wanted = true;
    const before = standIn({ stored: progress(600, 1400, { kept_size: 1000 }) });
    before.player.openFile = (_path, _start, _share, kept) =>
      new Promise((done) => {
        answer = () => {
          kept?.onChanged();
          done();
        };
      });
    const first = startFilm(film(), before.player, pending, () => wanted);
    await vi.waitFor(() => expect(pending.seek).toBe(600));
    await new Promise((done) => setTimeout(done));

    wanted = false;
    await startFilm(film({ fileId: 8 }), standIn({ stored: progress(900) }).player, pending, always);
    answer();
    await first;
    expect(pending.seek).toBe(900);
  });

  it('a step that never stops playback fails, and the film still opens', async () => {
    const warn = quiet();
    const s = standIn({
      fails: {
        hintHdr: new Error('no'),
        applySoundRoute: new Error('no'),
        applySoundDelay: new Error('no'),
        applySubtitleTiming: new Error('no'),
        keepTvFullscreen: new Error('no'),
        startFullscreen: new Error('no'),
        isPictureFullscreen: new Error('no'),
        mayswitch: new Error('no'),
      },
    });
    await startFilm(film(), s.player, noPendingResume(), always);
    expect(s.calls.slice(-2)).toEqual([
      'openFile C:\\films\\a.mkv start=null share=null',
      'setPaused false',
    ]);
    warn.mockRestore();
  });

  it('a failed open is thrown, for the player to say', async () => {
    const s = standIn({ fails: { openFile: new Error('gone') } });
    await expect(startFilm(film(), s.player, noPendingResume(), always)).rejects.toThrow('gone');
    expect(s.calls).not.toContain('setPaused false');
  });

  it('another film chosen meanwhile: the start stops before opening', async () => {
    let wanted = true;
    const s = standIn({ during: { keepTvFullscreen: () => (wanted = false) } });
    await startFilm(film(), s.player, noPendingResume(), () => wanted);
    expect(s.calls[s.calls.length - 1]).toBe('keepTvFullscreen');
    expect(s.calls.some((c) => c.startsWith('openFile'))).toBe(false);
  });

  it.each(['mayswitch', 'setPaused', 'openFile'])('cancelling during %s cannot start a late switch', async (step) => {
    let wanted = true;
    const s = standIn({ mayswitch: true, during: { [step]: () => (wanted = false) } });
    await startFilm(film(), s.player, noPendingResume(), () => wanted);
    expect(s.calls).not.toContain('matchScreen');
    expect(s.calls).not.toContain('setPaused false');
  });

  it('another film chosen during the screen switch: this one is not unpaused', async () => {
    let wanted = true;
    const s = standIn({ mayswitch: true, during: { matchScreen: () => (wanted = false) } });
    await startFilm(film(), s.player, noPendingResume(), () => wanted);
    expect(s.calls[s.calls.length - 1]).toBe('matchScreen');
  });
});

describe('starting a film on Android', () => {
  it('leaves the sound to the system and skips mpv-only steps', async () => {
    const s = standIn({ as: 'android', stored: progress(311) });
    await startFilm(film(), s.player, noPendingResume(), always);
    expect(s.calls).toEqual([
      'startEngine',
      'storedProgress 7',
      'hintHdr',
      'resetSpeed',
      'keepTvFullscreen',
      // Asked, and says no: Android has no window (startFullscreen.ts).
      'startFullscreen',
      'isPictureFullscreen',
      'mayswitch',
      'openFile C:\\films\\a.mkv start=311 share=null',
      'setPaused false',
    ]);
  });

  it('once open: no frame timing or step-down, the rest as on mpv', async () => {
    const s = standIn({ as: 'android', open: { path: 'C:\\films\\a.mkv', position: 0, duration: 1400 } });
    await fileOpened('C:\\films\\a.mkv', s.player, noPendingResume());
    expect(s.calls).toEqual([
      'nowPlaying',
      'opened',
      'addSubtitlesBeside C:\\films\\a.mkv',
      'applyTitleLanguages',
      'readChapters',
      'setChapters',
    ]);
  });
});

describe('the file is open', () => {
  it('marks it open first, then subtitles beside it, languages, timing, chapters', async () => {
    const s = standIn({ open: { path: 'C:\\films\\a.mkv', position: 311, duration: 1400 } });
    const pending = { seek: 311, share: null };
    await fileOpened('C:\\films\\a.mkv', s.player, pending);
    expect(s.calls).toEqual([
      'nowPlaying',
      'opened',
      'addSubtitlesBeside C:\\films\\a.mkv',
      'applyTitleLanguages',
      'applyVideoSync',
      'applyRememberedStepDown',
      'readChapters',
      'setChapters',
    ]);
    expect(s.opened).toEqual([
      { path: 'C:\\films\\a.mkv', timePos: 311, duration: 1400, resumeAt: 311 },
    ]);
    expect(pending).toEqual({ seek: null, share: null });
    expect(s.chapters).toEqual([[{ time: 0, title: 'One' }]]);
  });

  it('opened at a share: the resume point is that share of its length', async () => {
    const s = standIn({ open: { path: 'C:/films/A.MKV', position: 560, duration: 1400 } });
    await fileOpened('C:\\films\\a.mkv', s.player, { seek: null, share: 0.4 });
    expect(s.opened).toEqual([
      { path: 'C:/films/A.MKV', timePos: 560, duration: 1400, resumeAt: 560 },
    ]);
  });

  it('a share is a place in the film, wherever the player says it stands', async () => {
    const share = { seek: null, share: 0.4 };
    for (const position of [0, 1400, null]) {
      const s = standIn({ open: { path: 'C:\\films\\a.mkv', position, duration: 1400 } });
      await fileOpened('C:\\films\\a.mkv', s.player, { ...share });
      expect(s.opened).toMatchObject([{ resumeAt: 560 }]);
    }
    // No length, no place.
    const s = standIn({ open: { path: 'C:\\films\\a.mkv', position: 0, duration: null } });
    await fileOpened('C:\\films\\a.mkv', s.player, { ...share });
    expect(s.opened).toMatchObject([{ resumeAt: null }]);
  });

  it("the last episode's file-loaded is left alone", async () => {
    const warn = quiet();
    const s = standIn({ open: { path: 'C:\\show\\E03.mkv', position: 1390, duration: 1400 } });
    const pending = { seek: 311, share: null };
    await fileOpened('C:\\show\\E04.mkv', s.player, pending);
    expect(s.calls).toEqual(['nowPlaying']);
    expect(pending).toEqual({ seek: 311, share: null });
    warn.mockRestore();
  });

  it('nothing of this load open yet: left alone, for its own event to come', async () => {
    const warn = quiet();
    const s = standIn({ open: { path: null, position: 1390, duration: 1400 } });
    await fileOpened('C:\\show\\E04.mkv', s.player, noPendingResume());
    expect(s.calls).toEqual(['nowPlaying']);
    warn.mockRestore();
  });

  it('a failure after it is open still leaves it open', async () => {
    const s = standIn({
      open: { path: 'C:\\films\\a.mkv', position: 0, duration: 1400 },
      fails: { addSubtitlesBeside: new Error('no') },
    });
    await expect(fileOpened('C:\\films\\a.mkv', s.player, noPendingResume())).rejects.toThrow();
    expect(s.calls).toEqual(['nowPlaying', 'opened', 'addSubtitlesBeside C:\\films\\a.mkv']);
  });

  it('a path that cannot be read is let through, so the file can still open', async () => {
    const warn = quiet();
    const s = standIn({ fails: { nowPlaying: new Error('no') } });
    await fileOpened('C:\\films\\a.mkv', s.player, noPendingResume());
    expect(s.opened).toEqual([{ path: null, timePos: null, duration: null, resumeAt: null }]);
    warn.mockRestore();
  });
});
