/**
 * The player's side of the frame step (frameStep.ts): a step from a key, a
 * bar button or a controller, said on the key line with the frame's time.
 * A controller's LB / RB step back / on while paused with no panel open —
 * the panels take them for their tabs (StatsPanel, TrackPanel, EpisodePanel),
 * and Browse never switches tabs under the player.
 */
import { useCallback, useEffect } from 'react';
import { TAB_EVENT } from '../ui/gamepad';
import { canStepFrames, frameLine, stepFrame, type FrameDir } from './frameStep';

export function useFrameStep({
  paused,
  panelOpen,
  mini,
  sayKey,
}: {
  paused: boolean;
  /** A panel is open: LB / RB are its tabs. */
  panelOpen: boolean;
  /** The mini-player has its own few keys. */
  mini: boolean;
  sayKey: (what: string, key?: string) => void;
}) {
  /** One step; `key` names what pressed it, none for a bar button. */
  const step = useCallback(
    (dir: FrameDir, key?: string) => {
      if (!canStepFrames()) return;
      void stepFrame(dir).then((result) => {
        if (result !== 'busy') sayKey(frameLine(dir, result), key);
      });
    },
    [sayKey]
  );

  useEffect(() => {
    if (!canStepFrames()) return;
    const onPad = (e: Event) => {
      if (!paused || panelOpen || mini) return;
      const dir = (e as CustomEvent<number>).detail > 0 ? 1 : -1;
      step(dir, dir > 0 ? 'RB' : 'LB');
    };
    window.addEventListener(TAB_EVENT, onPad);
    return () => window.removeEventListener(TAB_EVENT, onPad);
  }, [paused, panelOpen, mini, step]);

  return step;
}
