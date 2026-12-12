/**
 * The Dolby Vision tab's rows for the frame on screen (dvLive.ts), read
 * only while `active` (the tab is open): a few seconds of the film's
 * metadata at a time, the frame picked four times a second, and the rows
 * changed only when the frame's metadata does — a scene, mostly.
 */
import { useEffect, useRef, useState } from 'react';
import { openPath, readProperty } from './engine';
import { closeDvFrames, dvGroups, frameAt, needsRead, readDvFrames, type DvFrame, type DvWindow } from './dvLive';
import type { StatGroup } from './stats';

type State = 'reading' | 'ready' | 'cannot' | 'failed';

/** Same metadata, another moment: the rows stay as they are. */
const sameMeta = (a: DvFrame | null, b: DvFrame | null) =>
  a === b || (a !== null && b !== null && JSON.stringify({ ...a, t: 0 }) === JSON.stringify({ ...b, t: 0 }));

export function useDvLive(active: boolean): StatGroup[] {
  const [shown, setShown] = useState<{ state: State; win: DvWindow | null; frame: DvFrame | null }>({
    state: 'reading',
    win: null,
    frame: null,
  });
  const have = useRef<DvWindow | null>(null);

  useEffect(() => {
    if (!active) return;
    let gone = false;
    let reading = false;
    let givenUp: string | null = null;
    let readingFor: string | null = null;
    let last: DvFrame | null = null;

    const tick = async () => {
      const [path, t] = await Promise.all([
        // The film's own file or disc folder: a disc plays as `bd://` (#22's cause).
        openPath().catch(() => null),
        readProperty('time-pos'),
      ]);
      if (gone || t === null || !path) return;
      if (path !== readingFor) {
        have.current = null;
        last = null;
      }
      const win = have.current;
      if (win) {
        // HDR10+ may be sent only where it changes: until the next, the
        // last one read (from the stretch before) is still the one in force.
        const frame = frameAt(win.frames, t) ?? last;
        if (!sameMeta(frame, last)) {
          last = frame;
          setShown({ state: 'ready', win, frame });
        }
      }
      if (reading || path === givenUp || !needsRead(have.current, t)) return;
      reading = true;
      readingFor = path;
      try {
        const got = await readDvFrames(path, Math.max(0, t - 0.25));
        if (gone) return;
        // Nothing at all, or frames whose RPU could not be found: not
        // readable. No frames and none missed is a stretch where the file
        // sent no new metadata (HDR10+ sent only on change).
        if (!got || (got.frames.length === 0 && (got.missed > 0 || got.profile !== null))) {
          givenUp = path;
          setShown({ state: 'cannot', win: null, frame: null });
          return;
        }
        have.current = got;
      } catch {
        givenUp = path;
        if (!gone) setShown({ state: 'failed', win: null, frame: null });
      } finally {
        reading = false;
        if (gone) void closeDvFrames();
      }
    };

    void tick();
    const timer = window.setInterval(() => void tick(), 250);
    return () => {
      gone = true;
      window.clearInterval(timer);
      have.current = null;
      setShown({ state: 'reading', win: null, frame: null });
      void closeDvFrames();
    };
  }, [active]);

  return dvGroups(shown.win, shown.frame, shown.state);
}
