import { beforeEach, describe, expect, it } from 'vitest';
import { newWish, openedFile, resetOpenedFile, sendLoad } from './openedFile';

/** mpv as far as this needs it: a load is accepted first and started later. */
function fakePlayer() {
  let entry = 0;
  let playing = 0;
  return {
    accept: async () => {
      entry += 1;
    },
    start: () => {
      playing = entry;
    },
    pos: async () => (playing > 0 && playing === entry ? 0 : -1),
  };
}

/** A load whose answer comes when the test says. */
function slow(then: () => Promise<void>): { load: () => Promise<void>; answer: () => void } {
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  return { load: () => then().then(() => held), answer };
}

const settled = () => new Promise((done) => setTimeout(done, 0));

describe('which file is open', () => {
  beforeEach(resetOpenedFile);

  it('is the one asked for, however mpv would write its path', async () => {
    const p = fakePlayer();
    for (const path of ['D:Film.mkv', `D:\\${'x'.repeat(300)}.mkv`, 'D:\\\\Films\\.\\a.mkv', '/srv//Films/a.mkv']) {
      await sendLoad(path, newWish(), p.accept);
      expect(await openedFile(p.pos)).toBeNull();
      p.start();
      expect(await openedFile(p.pos)).toBe(path);
    }
  });

  it('is not the new film while the last one still plays', async () => {
    const p = fakePlayer();
    await sendLoad('E01', newWish(), p.accept);
    p.start();
    await sendLoad('E02', newWish(), p.accept);
    expect(await openedFile(p.pos)).toBeNull();
    // Next pressed twice: E02 opens, late, when E03 has been asked for.
    p.start();
    await sendLoad('E03', newWish(), p.accept);
    expect(await openedFile(p.pos)).toBeNull();
    p.start();
    expect(await openedFile(p.pos)).toBe('E03');
  });

  it('waits for a load on its way: the file may open before mpv has answered', async () => {
    const p = fakePlayer();
    await sendLoad('E01', newWish(), p.accept);
    p.start();
    const { load, answer } = slow(p.accept);
    const sent = sendLoad('E02', newWish(), load);
    await settled();
    p.start();
    const asked = openedFile(p.pos);
    answer();
    await sent;
    expect(await asked).toBe('E02');
  });

  it('a load overtaken while its drive answered is never sent', async () => {
    const p = fakePlayer();
    const first = newWish();
    const second = newWish();
    await sendLoad('E03', second, p.accept);
    p.start();
    let sent = false;
    await sendLoad('E02', first, async () => {
      sent = true;
    });
    expect(sent).toBe(false);
    expect(await openedFile(p.pos)).toBe('E03');
  });

  it('a refused load leaves the film before as the open one', async () => {
    const p = fakePlayer();
    await sendLoad('E01', newWish(), p.accept);
    p.start();
    await expect(sendLoad('E02', newWish(), () => Promise.reject(new Error('no')))).rejects.toThrow('no');
    expect(await openedFile(p.pos)).toBe('E01');
  });

  it('a page that has sent no load says it does not know', async () => {
    expect(await openedFile(async () => 0)).toBeUndefined();
  });
});
