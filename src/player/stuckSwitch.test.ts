import { describe, expect, it } from 'vitest';
import { bringSoundBack, freeStuckSwitch, SILENT_MS, soundAstray, type SoundLook } from './stuckSwitch';

/** A film that answers each look with the next of these; the last one stays. */
function film(looks: { held: boolean | null; at: number | null }[]) {
  let i = -1;
  const now = () => looks[Math.min(i, looks.length - 1)];
  const seen = { nudges: 0 };
  return {
    seen,
    held: async () => now().held,
    position: async () => now().at,
    nudge: async () => void seen.nudges++,
    wait: async () => void i++,
  };
}

describe('freeStuckSwitch', () => {
  it('frees a film held at the same moment twice running, once', async () => {
    const f = film([{ held: true, at: 2.79 }]);
    expect(await freeStuckSwitch(f)).toBe(true);
    expect(f.seen.nudges).toBe(1);
  });

  it('leaves a film alone that plays on', async () => {
    const f = film([1, 1.4, 1.8, 2.2, 2.6].map((at) => ({ held: false, at })));
    expect(await freeStuckSwitch(f)).toBe(false);
    expect(f.seen.nudges).toBe(0);
  });

  it('leaves a film alone that waited a moment and went on', async () => {
    const f = film([
      { held: true, at: 5 },
      { held: false, at: 5 },
      { held: true, at: 5.3 },
      { held: true, at: 5.6 },
      { held: false, at: 6 },
    ]);
    expect(await freeStuckSwitch(f)).toBe(false);
    expect(f.seen.nudges).toBe(0);
  });

  it('does nothing for a film the person paused, or one that cannot say', async () => {
    expect(await freeStuckSwitch(film([{ held: false, at: 7 }]))).toBe(false);
    expect(await freeStuckSwitch(film([{ held: null, at: null }]))).toBe(false);
  });
});

/**
 * A film playing on a clock of its own, silent after a change of track until
 * it is sought to with the read-ahead put aside.
 */
function silent(o: {
  /** Changes what mpv says at this moment (ms since the change). */
  says?: (ms: number, look: SoundLook) => Partial<SoundLook>;
  /** Another film, or another track, from this moment. */
  leftAt?: number;
  jumpAt?: number;
  setting?: string | null;
  /** The seek brings no sound. */
  hopeless?: boolean;
  seekFails?: boolean;
  /** mpv's reader sleeps: the first seek only wakes it. */
  asleep?: boolean;
} = {}) {
  let ms = 0;
  let soundFrom = Infinity;
  const did: string[] = [];
  const film = {
    still: () => ms < (o.leftAt ?? Infinity),
    jumps: () => (ms >= (o.jumpAt ?? Infinity) ? 1 : 0),
    look: async (): Promise<SoundLook> => {
      const position = 600 + ms / 1000;
      const sound = ms >= soundFrom ? position : null;
      const look = { running: true, position, sound, astray: soundFrom === Infinity, output: true };
      return { ...look, ...o.says?.(ms, look) };
    },
    canLineUp: async () => (o.setting === undefined ? 'auto' : o.setting) === 'auto',
    setReadAhead: async (use: boolean) => void did.push(use ? 'auto' : 'no'),
    seekTo: async (s: number) => {
      did.push(`seek ${s.toFixed(1)}`);
      if (o.seekFails) throw new Error('no');
      if (o.asleep) o.asleep = false;
      else if (!o.hopeless) soundFrom = ms + 1500;
    },
    wait: async (t: number) => {
      ms += t;
      // Nobody watches a film for ever.
      if (ms > 120_000) o.leftAt = 0;
    },
    now: () => ms,
  };
  return { film, did, at: () => ms };
}

describe('bringSoundBack', () => {
  it('lines the sound up once, from where the film is, and puts the setting back', async () => {
    const f = silent();
    expect(await bringSoundBack(f.film)).toBe(true);
    expect(f.did).toEqual(['no', 'seek 602.2', 'auto']);
    expect(f.at()).toBeLessThan(4000);
  });

  it('seeks once more when the film is read to its end and the reader slept', async () => {
    const f = silent({ asleep: true });
    expect(await bringSoundBack(f.film)).toBe(true);
    expect(f.did).toEqual(['no', 'seek 602.2', 'seek 602.6', 'auto']);
  });

  it('leaves an ordinary change alone, however slow the computer', async () => {
    for (const soundAt of [300, 1700, 3500]) {
      const f = silent({
        // The picture waits as well while a busy computer opens the track.
        says: (ms, l) => (ms < soundAt ? { position: 600 } : { sound: l.position }),
      });
      expect(await bringSoundBack(f.film)).toBe(false);
      expect(f.did).toEqual([]);
    }
  });

  it('is not fooled by the last word of the track before', async () => {
    const f = silent({ says: (ms) => (ms <= 200 ? { sound: 600 } : {}) });
    expect(await bringSoundBack(f.film)).toBe(true);
  });

  it.each<[string, (ms: number) => Partial<SoundLook>]>([
    ['paused, or waiting for data', () => ({ running: false })],
    ['no position', () => ({ position: null })],
    ['the picture stands still', () => ({ position: 600 })],
    ['the sound output failed, or is being opened another way', () => ({ output: false })],
    ['the sound ended before the film, or is about to come', () => ({ astray: false })],
  ])('does nothing: %s', async (_, says) => {
    const f = silent({ says });
    expect(await bringSoundBack(f.film)).toBe(false);
    expect(f.did).toEqual([]);
  });

  it('counts only a picture that runs: after a pause, from the start again', async () => {
    const f = silent({ says: (ms) => (ms > 1500 && ms < 9000 ? { running: false } : {}) });
    expect(await bringSoundBack(f.film)).toBe(true);
    const [, seek] = f.did;
    expect(Number(seek.slice(5))).toBeGreaterThan(600 + (9000 + SILENT_MS) / 1000);
  });

  it('a film that opens: never before the place to resume is reached', async () => {
    const f = silent({
      says: (ms) => (ms < 1000 ? { position: null } : ms < 5000 ? { position: 0 } : {}),
    });
    expect(await bringSoundBack(f.film)).toBe(true);
    expect(Number(f.did[1].slice(5))).toBeGreaterThanOrEqual(607);
  });

  it('a jump the person makes starts the count again', async () => {
    const f = silent({ jumpAt: 1900 });
    expect(await bringSoundBack(f.film)).toBe(true);
    expect(Number(f.did[1].slice(5))).toBeGreaterThan(603.8);
  });

  it('another film or another track within the two seconds: not touched', async () => {
    const f = silent({ leftAt: 1900 });
    expect(await bringSoundBack(f.film)).toBe(false);
    expect(f.did).toEqual([]);
  });

  it('left as it is about to seek: no seek, and the setting is put back', async () => {
    const f = silent();
    const { setReadAhead } = f.film;
    let left = false;
    f.film.still = () => !left;
    f.film.setReadAhead = async (use) => {
      left = true;
      return setReadAhead(use);
    };
    expect(await bringSoundBack(f.film)).toBe(false);
    expect(f.did).toEqual(['no', 'auto']);
  });

  it('puts the setting back when the film is left, the seek fails, or no sound comes', async () => {
    const left = silent({ leftAt: 2700 });
    expect(await bringSoundBack(left.film)).toBe(true);
    expect(left.did.slice(-1)[0]).toBe('auto');
    expect(left.at()).toBeLessThan(3000);

    const fails = silent({ seekFails: true });
    await expect(bringSoundBack(fails.film)).rejects.toThrow('no');
    expect(fails.did.slice(-1)[0]).toBe('auto');

    const hopeless = silent({ hopeless: true });
    await bringSoundBack(hopeless.film);
    expect(hopeless.did).toEqual(['no', 'seek 602.2', 'seek 602.6', 'auto']);
    expect(hopeless.at()).toBeLessThan(13_000);
  });

  it('leaves the film alone where mpv lacks the setting, or it is not as Skrin leaves it', async () => {
    for (const setting of [null, 'no', 'yes']) {
      const f = silent({ setting });
      expect(await bringSoundBack(f.film)).toBe(false);
      expect(f.did).toEqual([]);
    }
  });
});

describe('soundAstray', () => {
  const state = (streams: unknown, eof = false) => JSON.stringify({ eof, 'ts-per-stream': streams });
  const audio = (at: number) => [{ type: 'video', 'reader-pts': 618.9 }, { type: 'audio', 'reader-pts': at }];

  it('is when the next sound waits far ahead, not just ahead', () => {
    expect(soundAstray(state(audio(702.9)), 618, false)).toBe(true);
    expect(soundAstray(state(audio(618.4)), 618, true)).toBe(false);
    expect(soundAstray(state(audio(702.9)), null, true)).toBe(false);
  });

  it('with the film read to its end, only when sound is known to be there', () => {
    expect(soundAstray(state([], true), 618, true)).toBe(true);
    expect(soundAstray(state([], true), 618, false)).toBe(false);
    expect(soundAstray(state([]), 618, true)).toBe(false);
  });

  it('is not where mpv does not say', () => {
    for (const s of [null, '', 'no', 'null', '{}', '{"eof":true}', '{"ts-per-stream":3}', state([{ type: 'audio' }])]) {
      expect(soundAstray(s, 618, true)).toBe(false);
    }
  });
});
