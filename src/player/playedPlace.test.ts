import { describe, expect, it } from 'vitest';
import { createPlayedPlace, earlyEnd, placeToSave } from './playedPlace';
import { initialSession, reduce, type Session } from './session';
import { stoppedText } from './stoppedText';

/** The engine's own reports, as measured on the hard clips (notes/tools/hard-files). */
function playing(start: number | null, ...positions: number[]) {
  const watch = createPlayedPlace();
  watch.opened(start);
  positions.forEach((p) => watch.position(p));
  return watch;
}

describe('whether the end is the film’s', () => {
  it('a film played to its end is over', () => {
    expect(earlyEnd({ position: 119.96, shown: 119.96, duration: 120.02 }, null, playing(null, 118, 119, 119.96))).toBeNull();
    expect(earlyEnd({ position: 5700, shown: 5700, duration: 6000 }, null, playing(null, 5699, 5700))).toBeNull();
  });

  it('a half-copied file stops early, and the place is where it stopped', () => {
    expect(earlyEnd({ position: 41.79, shown: 41.79, duration: 120 }, null, playing(null, 40, 41, 41.79))).toEqual({
      from: 41.79, at: 41.79, place: 41.79,
    });
  });

  it('known credits count as the end, but not ones in the first half', () => {
    const watch = playing(null, 1299, 1300);
    expect(earlyEnd({ position: 1300, shown: 1300, duration: 1500 }, 1290, watch)).toBeNull();
    expect(earlyEnd({ position: 1300, shown: 1300, duration: 1500 }, 1400, watch)).not.toBeNull();
    expect(earlyEnd({ position: 600, shown: 600, duration: 1500 }, 500, playing(null, 599, 600))).not.toBeNull();
  });

  it('an MP4 opened beyond the cut says it is at its whole length: nothing played, the place stays', () => {
    const watch = playing(60, 120);
    expect(earlyEnd({ position: 120, shown: 120, duration: 120 }, null, watch)).toEqual({ from: 120, at: null, place: 60 });
    // And the save every few seconds does not take that length for a place.
    expect(watch.toKeep(120)).toBe(60);
  });

  it('a file opened beyond the cut that goes back to the cut keeps the place too', () => {
    expect(earlyEnd({ position: 42, shown: 42, duration: 120 }, null, playing(60, 60, 42))?.place).toBe(60);
  });

  it('a jump beyond the cut keeps the place from before it', () => {
    const watch = playing(null, 9, 10);
    watch.asked();
    watch.position(119);
    expect(earlyEnd({ position: 41.79, shown: 41.79, duration: 120 }, null, watch)).toEqual({ from: 41.79, at: 41.79, place: 10 });
  });

  it('a jump to the very end of a whole film is still its end, straight after resuming too', () => {
    const watch = playing(60);
    watch.asked();
    watch.position(120);
    expect(earlyEnd({ position: 120, shown: 120, duration: 120 }, null, watch)).toBeNull();
  });

  it('a resumed film plays on from its place, or a keyframe before it', () => {
    const watch = playing(60, 52, 52.04, 52.5);
    expect(watch.toKeep(52.5)).toBe(52.5);
    expect(watch.hasPlayed()).toBe(true);
  });

  it('one that starts over instead of at its place keeps the place until it is there again', () => {
    const watch = playing(60, 0.5, 1, 1.5);
    expect(watch.hasPlayed()).toBe(true);
    expect(watch.toKeep(1.5)).toBe(60);
    // Stopping on the way there leaves the place too.
    expect(earlyEnd({ position: 42, shown: 42, duration: 120 }, null, playing(60, 0.5, 1, 41, 41.5))).toMatchObject({ place: 60 });
    for (let at = 2; at <= 61; at += 1) watch.position(at);
    expect(watch.toKeep(61)).toBe(61);
    // Start over is the person's own.
    const own = playing(60, 0.5, 1);
    own.asked();
    own.position(0);
    own.position(0.5);
    expect(own.toKeep(0.5)).toBe(0.5);
  });

  it('an engine that does not answer is judged by what has played, not by the place asked for', () => {
    // A jump into the missing part of a half-copied file: the page shows 5990.
    const watch = playing(null, 9, 10);
    watch.asked();
    watch.position(5990);
    const early = earlyEnd({ position: null, shown: 5990, duration: 6000 }, null, watch);
    expect(early).toEqual({ from: 5990, at: 10, place: 10 });
    // The film's own end is still its end.
    expect(earlyEnd({ position: null, shown: 6000, duration: 6000 }, null, playing(null, 5998, 5999))).toBeNull();
    // Opened at a resume point, and nothing played.
    expect(earlyEnd({ position: null, shown: 120, duration: 120 }, null, playing(60, 120))).toEqual({
      from: 120, at: null, place: 60,
    });
  });

  it('without a length nothing is claimed; a short clip ends near its end', () => {
    expect(earlyEnd({ position: 41, shown: 41, duration: null }, null, playing(null, 40, 41))).toBeNull();
    expect(earlyEnd({ position: 26, shown: 26, duration: 30 }, null, playing(null, 25, 26))).toBeNull();
  });
});

describe('the place to save', () => {
  const at = (shown: number, over = false) => ({ shown, duration: 6000, over });

  it('is the one before a jump to the last minutes, until something plays there', () => {
    // Half of the film is copied and the drive stalls: the engine says the
    // place asked for, once or for as long as it waits.
    const watch = playing(null, 1199, 1200);
    watch.asked();
    expect(placeToSave(at(5800), null, watch)).toBe(1200);
    watch.position(5800);
    watch.position(5800);
    expect(placeToSave(at(5800), null, watch)).toBe(1200);
    // A late report from before the jump proves nothing about where it went.
    const late = playing(null, 1199, 1200);
    late.asked();
    [1200.25, 1200.5, 5800].forEach((p) => late.position(p));
    expect(placeToSave(at(5800), null, late)).toBe(1200.5);
  });

  it('is in the credits once they play, by either rule', () => {
    const watch = playing(null, 1199, 1200);
    watch.asked();
    watch.position(5800);
    watch.position(5800.25);
    expect(placeToSave(at(5800.25), null, watch)).toBe(5800.25);
    // Known credits, before the last 6 %.
    const credits = playing(null, 1199, 1200);
    credits.asked();
    credits.position(5300);
    expect(placeToSave(at(5300), 5200, credits)).toBe(1200);
    credits.position(5300.25);
    expect(placeToSave(at(5300.25), 5200, credits)).toBe(5300.25);
  });

  it('is where a jump went in the rest of the film, as it can mark nothing', () => {
    const watch = playing(null, 1199, 1200);
    watch.asked();
    watch.position(3000);
    expect(placeToSave(at(3000), 5200, watch)).toBe(3000);
    // And without a length nothing can be marked either.
    expect(placeToSave({ shown: 5800, duration: null, over: false }, null, watch)).toBe(5800);
  });

  it('is the end at the film’s own end, also straight after a jump to it', () => {
    const watch = playing(null, 1199, 1200);
    watch.asked();
    watch.position(6000);
    expect(placeToSave(at(6000, true), null, watch)).toBe(6000);
    expect(placeToSave(at(5990), null, playing(null, 5989, 5990))).toBe(5990);
  });

  it('is the resume point while nothing has played from it', () => {
    expect(placeToSave(at(6000), null, playing(1200, 6000))).toBe(1200);
  });
});

describe('whether it resumed', () => {
  it('is said once, when the film plays from its place or a keyframe before it', () => {
    for (const first of [600, 588]) {
      const watch = playing(600, first);
      // The place it was asked for is not yet the place it plays from.
      expect(watch.resumed()).toBeNull();
      watch.position(first + 0.25);
      expect(watch.resumed()).toBe(600);
      watch.position(first + 0.5);
      expect(watch.resumed()).toBeNull();
    }
  });

  it('is never said of a film that started over, not even when it gets there', () => {
    const watch = playing(600, 600, 0, 0.25, 0.5);
    for (let at = 1; at <= 602; at += 1) watch.position(at);
    expect(watch.resumed()).toBeNull();
    // A place near the start is not the start.
    expect(playing(10, 0, 0.25).resumed()).toBeNull();
    expect(playing(null, 0, 0.25).resumed()).toBeNull();
  });

  it('is not said of a place the person jumped to first, or of the end of a cut file', () => {
    const watch = playing(600, 600);
    watch.asked();
    watch.position(900);
    watch.position(900.25);
    expect(watch.resumed()).toBeNull();
    expect(playing(600, 1500, 1500).resumed()).toBeNull();
  });
});

describe('the position to show', () => {
  it('is the place while the engine stands at an end with nothing played', () => {
    expect(playing(600).toShow(1500)).toBe(600);
    expect(playing(600, 1500).toShow(1500)).toBe(600);
  });

  it('is what the engine says in every other case', () => {
    expect(playing(600).toShow(600)).toBe(600);
    expect(playing(600, 0, 0.25).toShow(0.25)).toBe(0.25);
    expect(playing(null).toShow(1500)).toBe(1500);
    const jumped = playing(600);
    jumped.asked();
    expect(jumped.toShow(1500)).toBe(1500);
  });
});

describe('the session of a file that stopped early', () => {
  const open = (): Session => {
    let s = reduce(initialSession('a.mkv'), { type: 'file-loaded' });
    s = reduce(s, { type: 'opened', path: 'a.mkv', timePos: 0, duration: 120 });
    return s;
  };
  const early = { from: 41.8, at: 41.8, place: 10 };

  it('is over but stopped, and shows the person’s place', () => {
    const s = reduce(open(), { type: 'eof', early });
    expect(s).toMatchObject({ ended: true, timePos: 10, stopped: { place: 10, why: null } });
    // The engine's last words change nothing.
    expect(reduce(s, { type: 'time-pos', value: 42 })).toBe(s);
    expect(reduce(s, { type: 'eof' })).toBe(s);
  });

  it('plays again once gone back, so its next end is judged again', () => {
    const s = reduce(reduce(open(), { type: 'eof', early }), { type: 'time-pos', value: 30 });
    expect(s).toMatchObject({ ended: false, stopped: null, timePos: 30 });
  });

  it('a real end, and skipped credits, are not stopped', () => {
    expect(reduce(open(), { type: 'eof', early: null })).toMatchObject({ ended: true, stopped: null });
    expect(reduce(open(), { type: 'end-early' })).toMatchObject({ ended: true, stopped: null });
  });

  it('tried again and it would not open: stopped at the same place, and it can be tried once more', () => {
    const s = reduce(initialSession('a.mkv'), { type: 'still-stopped', place: 41.8 });
    expect(s).toMatchObject({ ended: true, error: null, timePos: 41.8, stopped: { place: 41.8, at: null } });
    expect(reduce(s, { type: 'stopped-why', why: 'unreachable' }).stopped).toMatchObject({ place: 41.8, why: 'unreachable' });
  });

  it('a new film forgets it', () => {
    const s = reduce(reduce(open(), { type: 'eof', early }), { type: 'load', path: 'b.mkv' });
    expect(s).toMatchObject({ ended: false, stopped: null });
  });
});

describe('what the card says', () => {
  const stopped = { from: 2520, at: 2520 as number | null, place: 2520, why: null, expected: null, marked: false };
  it('only what is known', () => {
    expect(stoppedText(stopped, 7200, true)).toBe('The file stopped at 42:00 of 2:00:00. Your place is kept.');
    expect(stoppedText({ ...stopped, why: 'cut' }, 7200, true)).toContain('only partly copied');
    expect(stoppedText({ ...stopped, why: 'unreachable' }, 7200, false)).toBe(
      'The file stopped at 42:00 of 2:00:00. Skrin cannot read it right now: the drive or share it is on may have stopped answering.'
    );
    expect(stoppedText({ ...stopped, at: null, why: 'cut' }, 7200, true)).toContain('Nothing could be played from 42:00');
    expect(stoppedText({ ...stopped, why: 'short', expected: 7200 }, 2520, true)).toContain('should be about 2:00:00');
  });
});

describe('waiting at a resume point', () => {
  it('waits until two reports show the film playing', () => {
    expect(playing(1000).waiting()).toBe(true);
    expect(playing(1000, 1000, 1000).waiting()).toBe(true);
    expect(playing(1000, 1000, 1000.2).waiting()).toBe(false);
  });

  it('does not wait from the start, nor after a jump of the person’s own', () => {
    expect(playing(null).waiting()).toBe(false);
    const watch = playing(1000);
    watch.asked();
    expect(watch.waiting()).toBe(false);
  });
});
