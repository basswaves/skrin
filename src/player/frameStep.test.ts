import { describe, expect, it } from 'vitest';
import { frameLine, frameTime, makeFrameStepper, type FrameIo } from './frameStep';

describe('frameTime', () => {
  it('gives hours, minutes, seconds and milliseconds', () => {
    expect(frameTime(2472.375)).toBe('0:41:12.375');
    expect(frameTime(3725.0417)).toBe('1:02:05.042');
    expect(frameTime(0)).toBe('0:00:00.000');
  });

  it('carries a rounded-up millisecond into the second', () => {
    expect(frameTime(59.9996)).toBe('0:01:00.000');
  });
});

describe('frameLine', () => {
  it('says the step and the time of the frame now on screen', () => {
    expect(frameLine(1, { moved: true, time: 2472.375 })).toBe('Frame +1 · 0:41:12.375');
    expect(frameLine(-1, { moved: true, time: 2472.333 })).toBe('Frame −1 · 0:41:12.333');
  });

  it('says so when there was no frame to step to, never a step that did not happen', () => {
    expect(frameLine(1, { moved: false, time: 1500 })).toBe('No frame after this one');
    expect(frameLine(-1, { moved: false, time: 0 })).toBe('No frame before this one');
  });
});

/** A stand-in mpv: a step takes `takes` reads to land, then the clock is at `to`. */
function fakeIo(from: number, to: number | null, takes = 2) {
  let time = from;
  let reads = 0;
  let stepping = false;
  const sent: string[] = [];
  const io: FrameIo = {
    send: async (cmd) => {
      sent.push(cmd);
      stepping = true;
      reads = 0;
    },
    time: async () => {
      if (stepping && ++reads >= takes && to !== null) time = to;
      return time;
    },
    paused: async () => true,
    sleep: async () => undefined,
    now: (() => {
      let t = 0;
      return () => (t += 10);
    })(),
  };
  return { io, sent };
}

describe('makeFrameStepper', () => {
  it('sends mpv its own commands and answers with the time it landed on', async () => {
    const fwd = fakeIo(10, 10.042);
    expect(await makeFrameStepper(fwd.io)(1)).toEqual({ moved: true, time: 10.042 });
    expect(fwd.sent).toEqual(['frame-step']);
    const back = fakeIo(10, 9.958);
    expect(await makeFrameStepper(back.io)(-1)).toEqual({ moved: true, time: 9.958 });
    expect(back.sent).toEqual(['frame-back-step']);
  });

  it('keeps one step in flight: a press while one is landing is dropped, not queued', async () => {
    const { io, sent } = fakeIo(10, 9.958, 5);
    const step = makeFrameStepper(io);
    const first = step(-1);
    expect(await step(-1)).toBe('busy');
    expect(await step(1)).toBe('busy');
    expect(await first).toEqual({ moved: true, time: 9.958 });
    expect(sent).toEqual(['frame-back-step']);
    // Landed: the next press steps again.
    expect(await step(-1)).not.toBe('busy');
    expect(sent).toHaveLength(2);
  });

  it('says it did not move when the clock stays put (the first or last frame)', async () => {
    const { io } = fakeIo(1500, null);
    expect(await makeFrameStepper(io)(1)).toEqual({ moved: false, time: 1500 });
  });

  it('a refused command is no step, and frees the next press', async () => {
    const { io } = fakeIo(10, 10.042);
    const step = makeFrameStepper({ ...io, send: async () => Promise.reject(new Error('no file')) });
    expect(await step(1)).toEqual({ moved: false, time: 10 });
    expect(await step(1)).not.toBe('busy');
  });
});
