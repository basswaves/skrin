/**
 * The player's keys: a keyboard, a remote's buttons, and keys pressed on
 * mpv's own window (passed on by usePlaybackEngine). Arrows seek, playing or paused, until Up or
 * Down hands them to the controls; Back steps out one layer at a time; OK
 * takes whatever is on offer. The spatial system has its own handler, and
 * exactly one of the two acts on any press (docs/GOTCHAS.md).
 */
import { DELAY_STEP_MS } from './audioDelay';
import { SUB_BIG_STEP_MS, SUB_STEP_MS } from './subDelay';
import { SUB_POSITION_STEP } from './subtitlePosition';
import { useEffect } from 'react';
import type { EpisodeRef } from './api';
import type { Steps } from './useNeighbours';
import { setPaused } from './engine';
import type { ActiveSkip } from './skip';
import { VOLUME_STEP } from './volume';
import { keyLabel } from './keyLine';
import type { FrameDir } from './frameStep';

/**
 * How far a remote's fast-forward and rewind keys jump. Longer than the
 * arrows' 10 s: those are the fine control, these are for getting somewhere.
 */
const TRANSPORT_SKIP_SECS = 30;

type Report = (what: string) => void;

export function usePlayerKeys({
  togglePauseByKey,
  tryAgain,
  paused,
  toggleFullscreen,
  backOut,
  exit,
  seekRelative,
  showOsd,
  skipPrompt,
  performSkip,
  upNext,
  upNextAtEnd,
  steps,
  osdFocus,
  enterOsdFocus,
  leaveOsdFocus,
  showTracks,
  showStats,
  showChapters,
  closeChapters,
  showEpisodes,
  closeEpisodes,
  closeTracks,
  closeStats,
  cycleStats,
  statsTabByNumber,
  scrubBy,
  releaseScrub,
  volumeKey,
  toggleMute,
  changeVolume,
  resumedFrom,
  startOver,
  playNow,
  changeDelay,
  changeTiming,
  changePosition,
  mini,
  choosing,
  restore,
  sayKey,
  stepSpeed,
  normalSpeed,
  frameStep,
}: {
  /** Space, OK with nothing on offer, and the remote's play/pause. */
  togglePauseByKey: () => Promise<void>;
  /** The file stopped early (StoppedCard.tsx): play means open it again. */
  tryAgain: (() => void) | null;
  /** Paused, OK plays again before it takes any prompt (GitHub #25). */
  paused: boolean;
  toggleFullscreen: () => Promise<void>;
  /** The last rung of the Back ladder (useScreen). */
  backOut: () => Promise<void>;
  exit: () => Promise<void>;
  seekRelative: (delta: number) => Promise<void>;
  showOsd: () => void;
  /** The Skip button showing, which OK takes. */
  skipPrompt: ActiveSkip | null;
  performSkip: () => Promise<void>;
  /** The Up next card showing, which OK plays. */
  upNext: EpisodeRef | null;
  /** A countdown, held card or Still watching question after the file ends. */
  upNextAtEnd: boolean;
  /** Previous/next: episodes, or the files beside a video outside the library. */
  steps: Steps;
  /** The controls hold the arrows: then they, and OK, belong to the spatial system. */
  osdFocus: boolean;
  enterOsdFocus: () => void;
  leaveOsdFocus: () => void;
  showTracks: boolean;
  showStats: boolean;
  showChapters: boolean;
  closeChapters: () => void;
  showEpisodes: boolean;
  closeEpisodes: () => void;
  closeTracks: () => void;
  closeStats: () => void;
  /** `i`: open, the compact step where mpv plays, closed (usePanels.ts). */
  cycleStats: () => void;
  /** A number key with the panel open: its tab. False when there is none. */
  statsTabByNumber: (n: number) => boolean;
  scrubBy: (dir: 1 | -1, repeat: boolean) => void;
  releaseScrub: () => void;
  /** `report` says what the press did (keyLine.ts), from the state it left. */
  volumeKey: (act: () => void, report?: Report) => void;
  toggleMute: (report?: Report) => void;
  changeVolume: (delta: number, report?: Report) => void;
  /** The "Resumed from" notice is showing: OK starts over. */
  resumedFrom: number | null;
  startOver: () => void;
  playNow: () => void;
  /** Ctrl + / Ctrl − (mpv's keys) and Ctrl 0: the sound delay (audioDelay.ts). */
  changeDelay: (delta: number, reset?: boolean, report?: Report) => void;
  /** z / x, as mpv has them, and Shift for a bigger step: subtitle timing (subDelay.ts). */
  changeTiming: (delta: number, reset?: boolean, report?: Report) => void;
  /** Alt + Up/Down/Home: subtitle position (subtitlePosition.ts). */
  changePosition: (delta: number, reset?: boolean, report?: Report) => void;
  /** The window is the mini-player (useMiniPlayer.ts): its own few keys. */
  mini: boolean;
  /** Skrin's folder browser is over the player: every key is its own. */
  choosing: boolean;
  /** Out of the mini-player, the window as it was. */
  restore: () => void;
  /** The key line (keyLine.ts): what a press changed, and the key. */
  sayKey: (what: string, key: string) => void;
  /** `[` / `]`: a step slower or faster; `\`: back to 1× (speed.ts). */
  stepSpeed: (dir: 1 | -1, report?: Report) => void;
  normalSpeed: (report?: Report) => void;
  /** `.` / `,`: one frame on or back, said with its key (frameStep.ts). */
  frameStep: (dir: FrameDir, key?: string) => void;
}) {
  useEffect(() => {
    if (choosing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // What a press that changes something says, once it has: "Volume 80 · +".
      const report: Report = (what) => sayKey(what, keyLabel(e));
      // The mini-player: Back, Escape and F put the window back; Space and
      // the transport keys play and pause; the volume keys work. The arrows
      // and OK belong to the spatial system, along its row of buttons.
      if (mini) {
        showOsd();
        switch (e.key) {
          case 'Escape':
          case 'Backspace':
          case 'BrowserBack':
          case 'f':
            e.preventDefault();
            restore();
            break;
          case ' ':
          case 'MediaPlayPause':
            e.preventDefault();
            void togglePauseByKey();
            break;
          case 'MediaPlay':
            e.preventDefault();
            if (tryAgain) tryAgain();
            else void setPaused(false);
            break;
          case 'MediaPause':
            e.preventDefault();
            void setPaused(true);
            break;
          // Stop leaves the player from here too; the window goes back.
          case 'MediaStop':
            e.preventDefault();
            void exit();
            break;
          case 'm':
            volumeKey(() => toggleMute(report), report);
            break;
          case '-':
          case '9':
            volumeKey(() => changeVolume(-VOLUME_STEP, report), report);
            break;
          case '+':
          case '=':
          case '0':
            volumeKey(() => changeVolume(VOLUME_STEP, report), report);
            break;
        }
        return;
      }
      // Alt and the vertical arrows (and Home) move the subtitles, as in
      // PotPlayer: Alt + Left/Right stay with the focus store's Back/Forward,
      // and AltGr (Ctrl+Alt) is typing, not a shortcut.
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Home') {
          e.preventDefault();
          changePosition(
            e.key === 'ArrowUp' ? SUB_POSITION_STEP : e.key === 'ArrowDown' ? -SUB_POSITION_STEP : 0,
            e.key === 'Home',
            report
          );
          return;
        }
      }
      if (e.ctrlKey && !e.altKey && !e.metaKey) {
        const delta =
          e.key === '+' || e.key === '=' ? DELAY_STEP_MS : e.key === '-' ? -DELAY_STEP_MS : null;
        if (delta !== null || e.key === '0') {
          e.preventDefault();
          changeDelay(delta ?? 0, delta === null, report);
          return;
        }
      }
      switch (e.key) {
        case ' ':
          e.preventDefault();
          void togglePauseByKey();
          break;
        case 'f':
          void toggleFullscreen();
          break;
        // Back, one layer at a time: close whichever panel is open, then drop
        // out of OSD focus, then leave fullscreen, then leave the player.
        // Anything else would make the only way out of a panel a mouse click.
        //
        // Backspace is deliberately still the same key as Escape here: it is
        // what a remote's Back button sends, and two Back keys that stop at
        // different layers is the sort of split nobody remembers later.
        //
        // `BrowserBack` is what many remotes' Back button sends instead.
        case 'Escape':
        case 'Backspace':
        case 'BrowserBack':
          e.preventDefault();
          if (showEpisodes) {
            closeEpisodes();
          } else if (showChapters) {
            closeChapters();
          } else if (showTracks) {
            closeTracks();
          } else if (showStats) {
            closeStats();
          } else if (osdFocus) {
            leaveOsdFocus();
          } else {
            void backOut();
          }
          break;
        // Up or Down brings up the controls with the ring on them, as on any
        // streaming app. Once the OSD has the arrows, every one belongs to the
        // spatial system and this handler must not touch them —
        // `preventDefault` cannot stop the other listener, so acting on one
        // here would seek *and* move the focus ring on the same press.
        case 'ArrowUp':
        case 'ArrowDown':
          if (!osdFocus) {
            e.preventDefault();
            enterOsdFocus();
          }
          break;
        // Seek, faster the longer it is held — see scrub.ts.
        case 'ArrowLeft':
        case 'ArrowRight':
          if (osdFocus) break;
          e.preventDefault();
          scrubBy(e.key === 'ArrowLeft' ? -1 : 1, e.repeat);
          break;
        // Episode (or file) stepping. `n`/`p` for a keyboard; the media-key names are
        // what the transport buttons on a TV remote actually send, and a remote
        // has no letters to press instead.
        case 'n':
        case 'MediaTrackNext':
          if (steps.next) {
            e.preventDefault();
            steps.next.play();
          }
          break;
        case 'p':
        case 'MediaTrackPrevious':
          if (steps.prev) {
            e.preventDefault();
            steps.prev.play();
          }
          break;
        // The transport keys on a remote or a keyboard's media row. Handled in
        // both modes: they never move focus, so they cannot collide with the
        // spatial system the way the arrows would.
        case 'MediaPlayPause':
          e.preventDefault();
          void togglePauseByKey();
          break;
        case 'MediaPlay':
          e.preventDefault();
          if (tryAgain) tryAgain();
          else void setPaused(false).then(showOsd);
          break;
        case 'MediaPause':
          e.preventDefault();
          void setPaused(true).then(showOsd);
          break;
        // Stop means leave the player, the same way out as Back takes from
        // the top of its ladder — including out of fullscreen.
        case 'MediaStop':
          e.preventDefault();
          void exit();
          break;
        case 'MediaFastForward':
          e.preventDefault();
          void seekRelative(TRANSPORT_SKIP_SECS);
          break;
        case 'MediaRewind':
          e.preventDefault();
          void seekRelative(-TRANSPORT_SKIP_SECS);
          break;
        // Volume, on mpv's keys and the obvious ones. While the receiver has
        // the volume they do nothing but bring up the bar that says so.
        case 'm':
          volumeKey(() => toggleMute(report), report);
          break;
        // Subtitle timing: z earlier, x later, as mpv's own keys.
        case 'z':
        case 'Z':
        case 'x':
        case 'X': {
          const step = e.key === 'Z' || e.key === 'X' ? SUB_BIG_STEP_MS : SUB_STEP_MS;
          changeTiming(e.key.toLowerCase() === 'z' ? -step : step, false, report);
          break;
        }
        case '-':
        case '9':
          volumeKey(() => changeVolume(-VOLUME_STEP, report), report);
          break;
        case '+':
        case '=':
        case '0':
          volumeKey(() => changeVolume(VOLUME_STEP, report), report);
          break;
        // Playback speed: `[` and `]` as mpv has them. mpv's own key back to
        // 1× is Backspace, which here is Back (a remote's Back button sends
        // it), so `\`, beside `]` on most keyboards (round 15 A).
        case '[':
        case ']':
          e.preventDefault();
          stepSpeed(e.key === '[' ? -1 : 1, report);
          break;
        case '\\':
          e.preventDefault();
          normalSpeed(report);
          break;
        // One frame on or back, as mpv's own keys (round 18 A). A step from
        // playing pauses first; held, it steps as fast as frames land, one
        // in flight at a time (frameStep.ts).
        case '.':
        case ',':
          e.preventDefault();
          frameStep(e.key === '.' ? 1 : -1, keyLabel(e));
          break;
        // mpv's own key for its stats overlay, so the reflex transfers; and a
        // remote's Info key, where it has one (Android's WebView names it so).
        case 'i':
        case 'Info':
          e.preventDefault();
          cycleStats();
          break;
        // The stats panel's tabs, as stats.lua's pages: 1 is Overview. Only
        // while it is open; 9 and 0 stay the volume.
        case '1':
        case '2':
        case '3':
        case '4':
        case '5':
        case '6':
        case '7':
        case '8':
          if (showStats && statsTabByNumber(Number(e.key))) e.preventDefault();
          break;
        // OK on a remote. While the OSD holds focus this belongs entirely to
        // the spatial system, which activates whichever control the ring is on
        // — including the Skip and Up next buttons, which are focusable too.
        // Acting here as well would fire both handlers on one press.
        //
        // Otherwise it takes whichever prompt is showing, and with none it
        // pauses and resumes, which is what OK does on every streaming app.
        // It used to only reveal the controls, so pausing took Up, OK, Back.
        case 'Enter':
          if (osdFocus) break;
          e.preventDefault();
          // Paused, OK plays: pausing used to put the ring on Play, so this is
          // what OK did then, and a prompt still showing is not what someone
          // who paused is answering (GitHub #25). At the end, mpv itself
          // pauses. OK belongs to the card even when its timer is held
          // or it asks Still watching. The credits offer is different.
          if (upNext && upNextAtEnd) {
            playNow();
          } else if (paused) {
            void togglePauseByKey();
          } else if (resumedFrom !== null) {
            startOver();
          } else if (skipPrompt) {
            void performSkip();
          } else if (upNext) {
            playNow();
          } else {
            void togglePauseByKey();
          }
          break;
        // Modifier keys on their own are not commands: Alt belongs to the
        // subtitle position keys, AltGr to typing, and neither should bring
        // the controls back over the film.
        case 'Alt':
        case 'AltGraph':
          break;
        default:
          showOsd();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    togglePauseByKey,
    tryAgain,
    paused,
    toggleFullscreen,
    backOut,
    exit,
    seekRelative,
    showOsd,
    skipPrompt,
    performSkip,
    upNext,
    upNextAtEnd,
    steps,
    osdFocus,
    enterOsdFocus,
    leaveOsdFocus,
    showTracks,
    showStats,
    showChapters,
    closeChapters,
    showEpisodes,
    closeEpisodes,
    closeTracks,
    closeStats,
    cycleStats,
    statsTabByNumber,
    scrubBy,
    volumeKey,
    toggleMute,
    changeVolume,
    resumedFrom,
    startOver,
    playNow,
    changeDelay,
    changeTiming,
    changePosition,
    mini,
    choosing,
    restore,
    sayKey,
    stepSpeed,
    normalSpeed,
    frameStep,
  ]);

  /**
   * Letting go of Left/Right after holding it is what sends the seek (after
   * taps, the pause after the last one does: useScrub). Only in watching
   * mode: on the controls, the seek bar's own release handler does it.
   */
  useEffect(() => {
    const onKeyUp = (e: KeyboardEvent) => {
      if (!osdFocus && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) releaseScrub();
    };
    window.addEventListener('keyup', onKeyUp);
    return () => window.removeEventListener('keyup', onKeyUp);
  }, [osdFocus, releaseScrub]);
}
