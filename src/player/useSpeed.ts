import { useCallback, useRef, useState } from 'react';
import { atNormal, setSpeed, speedLabel, stepSpeed } from './speed';

/**
 * The player's side of playback speed (speed.ts): the speed mpv says it is
 * playing at, a step slower or faster, and back to 1×. Belongs to the file:
 * a new one is at 1× (usePlaybackEngine puts mpv back), and so is this.
 */
export function useSpeed(path: string) {
  // `path` is any key that changes with each file opened (Player passes the session's seq).
  const [state, setState] = useState<{ path: string; speed: number }>({ path, speed: 1 });
  const speed = state.path === path ? state.speed : 1;
  /** The speed as last set, ahead of the render that shows it: two quick presses are two steps. */
  const now = useRef({ path, speed: 1 });

  /** Go to `next`; `report` says the speed mpv took (keyLine.ts), for a key. */
  const changeSpeed = useCallback(
    (next: number, report?: (what: string) => void) => {
      now.current = { path, speed: next };
      void setSpeed(next)
        .then((actual) => {
          if (actual === null || now.current.path !== path) return;
          now.current = { path, speed: actual };
          setState({ path, speed: actual });
          report?.(atNormal(actual) ? 'Normal speed' : `Speed ${speedLabel(actual)}`);
        })
        .catch((e) => console.warn('speed: not changed', e));
    },
    [path]
  );

  const stepBy = useCallback(
    (dir: 1 | -1, report?: (what: string) => void) =>
      changeSpeed(stepSpeed(now.current.path === path ? now.current.speed : 1, dir), report),
    [changeSpeed, path]
  );

  return { speed, changeSpeed, stepBy };
}
