/**
 * The screen and the way out: matching the screen to the film, F for full
 * screen, Back out of full screen, and leaving the player.
 */
import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { capabilitiesNow } from '../capabilities';
import { isTvMode } from '../ui/tv';
import { matchHdrToDisplay, screenMayHaveChanged } from './displayHdr';
import { beginDisplayMatch, filmNow, mayswitch, restoreScreen, switchForFilm } from './displaySwitch';
import { isPictureFullscreen, setPaused, setPictureFullscreen } from './engine';
import type { Session } from './session';
import { refreshStereo, stereoWantsPacking } from './stereoView';

// Said with it: a screen changing mode goes black for a moment, and someone
// who has not met a player that switches takes that for a fault (GitHub #21).
const MATCHING = 'Matching the screen to the video. It may go black for a moment.';

/**
 * Said when F or a double click asks for full screen to change in TV mode,
 * where it does not (toggleFullscreen): without a word, a double click that
 * does nothing looks broken (owner, 2026-11-25). Shown briefly (Player.tsx).
 */
export const TV_FULLSCREEN_NOTICE = 'Full screen in TV mode';

export function useScreen({
  onExit,
  sessionRef,
  setNotice,
}: {
  /** Back to the screen the player was opened from (Browse.tsx). */
  onExit: () => void;
  sessionRef: RefObject<Session>;
  /** A word on screen while the screen is being switched. */
  setNotice: Dispatch<SetStateAction<string | null>>;
}) {
  /**
   * Switch the screen for the file that is open, if the settings call for it,
   * with a word on screen while it happens. Never throws: a screen that will not
   * switch is a film that plays in the mode it is in. `beforeSwitch` runs only
   * once a switch is certain, just before it (F pauses the film there, so a
   * film whose screen already fits is not paused at all).
   */
  const matchScreen = useCallback(async (beforeSwitch?: () => Promise<void>) => {
    const current = beginDisplayMatch();
    const film = await filmNow(sessionRef.current.path).catch(() => 'timeout' as const);
    if (!current()) return;
    /** The word the matching one stood in front of, put back after. */
    let covered: string | null = null;
    if (film === 'no-picture') {
      // Nothing to match: no video track, or none this system can decode
      // (decodeCheck.ts says which, on screen).
      console.log('display: this file has no picture to match the screen to');
      return;
    }
    if (film === 'timeout') {
      // Said, because the film then plays in whatever mode the screen is in.
      console.warn('display: the first frame did not arrive in time; the screen is left as it is');
      return;
    }
    try {
      // Said only once there is something to change: a screen already in
      // the film's mode, or one that offers no other (many TV boxes), is
      // not being matched to anything.
      // A 3D film whose eyes can be laid out takes a frame-packing mode the
      // screen offers (displayMode.ts), under the same rules.
      const switched = await switchForFilm({ ...film, packed: stereoWantsPacking() }, async () => {
        setNotice((n) => {
          covered = n;
          return MATCHING;
        });
        await beforeSwitch?.();
      }, current);
      if (switched && current()) await matchHdrToDisplay(current);
    } catch (e) {
      console.warn('display: switch failed', e);
    }
    // Only its own word goes, and what it covered comes back: the film's
    // sound cannot play, say, known from the same tracks just before.
    setNotice((n) => (n === MATCHING ? covered : n));
    if (!current()) return;
    // The screen may now be in a frame-packing mode (stereoView.ts).
    await refreshStereo();
  }, [setNotice, sessionRef]);

  /**
   * The only way out of the player, and the only place that gives the desktop
   * back. Nothing in the browsing views can leave fullscreen, so landing on a
   * fullscreen Home is a state with no way out of it except starting another
   * video — which is why every exit path goes through here, including the ones
   * nobody pressed a key for.
   */
  // An automatic exit can itself outlive its file while the desktop
  // responds. Manual exits belong to the viewer, regardless of the file.
  const exit = useCallback(async (current: () => boolean = () => true) => {
    // TV mode keeps the whole app fullscreen; the library goes on filling the
    // screen after the film, as a TV app would. Where the picture is mpv's own
    // window it closes with the film, so it is left full screen: the screen
    // goes back under a window that simply follows it (leaveFullscreen).
    if (!isTvMode() && !pictureHasOwnWindow() && (await isPictureFullscreen())) {
      if (!current()) return;
      await setPictureFullscreen(false);
    }
    if (!current()) return;
    await restoreScreen();
    if (current()) onExit();
  }, [onExit]);

  const toggleFullscreen = useCallback(async () => {
    // In TV mode the window is always fullscreen and has no other state to
    // toggle to — see tv.ts. So F and a double click on the picture do
    // nothing there, on purpose, with display switching on or off: switching
    // only acts in full screen, and a TV-mode window that left it would turn
    // every switch off until someone found the way back (docs/HISTORY.md,
    // "TV mode means fullscreen"). Back leaves the player instead. Outside TV
    // mode switching changes nothing here (e2e/mouse.e2e.ts). It says so,
    // briefly, rather than seem not to have heard — but never over a notice
    // that is up for its own reason (no picture, the sound gone): this one
    // clears itself, and would take that one with it.
    if (isTvMode()) {
      setNotice((n) => n ?? TV_FULLSCREEN_NOTICE);
      return;
    }
    const current = beginDisplayMatch();
    const { seq } = sessionRef.current;
    const entering = !(await isPictureFullscreen());
    if (!current()) return;
    if (!entering) {
      await leaveFullscreen();
      // 3D is full screen only (stereoOutput.ts).
      await refreshStereo();
      return;
    }
    await setPictureFullscreen(true);
    await refreshStereo();
    // Going fullscreen mid-film: switch, and carry on as it was. The film is
    // paused only when the screen is really about to change mode, not for the
    // look at a screen that already fits (it was, ~40 ms, with the default
    // settings: resolution "auto" makes mayswitch true on every screen).
    if (!(await mayswitch().catch(() => false))) return;
    if (!current() || sessionRef.current.seq !== seq) return;
    const wasPaused = sessionRef.current.paused;
    let pausedByUs = false;
    try {
      await matchScreen(async () => {
        if (wasPaused) return;
        await setPaused(true);
        pausedByUs = true;
      });
    } finally {
      if (pausedByUs && sessionRef.current.seq === seq) await setPaused(false);
    }
  }, [matchScreen, sessionRef, setNotice]);

  /**
   * The last rung of the Back ladder. Fullscreen is a layer in exactly the way
   * the panels are — something a key press put you into — so Back has to undo
   * it before it is allowed to mean anything else. Leaving the player from
   * fullscreen is then two presses, which is what every other video player on
   * this machine does.
   *
   * The window is asked rather than a `useState` mirror because fullscreen can
   * also change from outside this component — the title bar, Windows itself —
   * and a mirror would quietly disagree the first time it did.
   */
  const backOut = useCallback(async () => {
    if (!isTvMode() && (await isPictureFullscreen())) {
      await leaveFullscreen();
      await refreshStereo();
      return;
    }
    // Through exit, not straight out: in TV mode the film may have switched
    // the screen's mode while fullscreen, and exit is what puts it back.
    await exit();
  }, [exit]);

  return { matchScreen, exit, toggleFullscreen, backOut };
}

/** Where the picture is mpv's own window (Linux) rather than in Skrin's. */
function pictureHasOwnWindow(): boolean {
  return capabilitiesNow()?.mpv_video.own_window === true;
}

/**
 * Out of full screen, with the screen put back as it was before the film.
 *
 * Where the picture is mpv's own window, the screen goes back first, while
 * that window is still full screen and simply follows the screen's new size.
 * The other way round, the desktop is asked to change the screen under a
 * window that is just leaving full screen, and nested GNOME answered that
 * with a window of 1×1 pixels. mpv then redraws a paused film's frame into
 * it, and shrinking a whole frame to one pixel is a scaling filter thousands
 * of samples wide: its shader took close to a minute to build, and mpv
 * answered nothing else meanwhile — not even the next film (2026-10-03).
 * Skrin's own window (Windows) leaves full screen first, as it always has.
 *
 * The film plays on, on a screen whose HDR may just have been switched back.
 */
async function leaveFullscreen(): Promise<void> {
  if (pictureHasOwnWindow()) {
    await restoreScreen();
    await setPictureFullscreen(false);
  } else {
    await setPictureFullscreen(false);
    await restoreScreen();
  }
  screenMayHaveChanged();
}
