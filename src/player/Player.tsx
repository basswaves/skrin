/**
 * Playback view: the player's layout, and which of its parts feeds which.
 *
 * The work is in the parts, each in its own file:
 *  - usePlaybackSession: the file's life as one state machine (session.ts)
 *  - usePlaybackEngine: loading the file, mpv's events, the sound check, the
 *    end of the file, and stopping when the player closes
 *  - useProgressSave: the resume point, kept current
 *  - useTracks, useOnlineSubtitles: audio and subtitles, remembered per title
 *  - useNeighbours, useSkipMarkers, useUpNext: the episodes (or, outside the
 *    library, the files in the folder) either side,
 *    skipping the intro, a recap and the credits, and the next episode
 *  - useOsd, usePanels: the controls and who has the arrow keys; the track
 *    and stats panels
 *  - useScreen: matching the screen, full screen, and the way out
 *  - useScrub, useVolume, usePlayerKeys: seeking, the volume, every key
 *  - PlayerControls, SeekBar, ResumeToast, SkipButton, UpNextCard,
 *    TrackPanel, StatsPanel: what is drawn
 *
 * Hooks run their effects in the order they are called here; where that
 * order matters, it is said beside the call.
 *
 * The window is transparent and mpv renders behind the webview, so nothing here
 * may paint an opaque background **over a video frame**. The one opaque thing
 * is the cover shown *before* a file's first frame, which exists precisely
 * because a transparent window with no frame up shows the desktop.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type WheelEvent } from 'react';
import FocusButton from '../ui/FocusButton';
import Icon from '../ui/Icon';
import '../ui/player-panels.css';
import { FocusScreen, NavParent } from '../ui/focusEngine';
import { useLanding, useNavArea } from '../ui/focusStore';
import type { Arrow } from '../ui/focusModel';
import { endsAtLabel } from '../ui/format';
import { useTvMode } from '../ui/tv';
import { episodeRefName, setWatched, type EpisodeRef, type PlaybackTarget } from './api';
import { createClickPause } from './clickPause';
import { hasMpv, isPaused, seekTo, setPaused, skipBy, type Chapter } from './engine';
import { MINI_PLAY_KEY, PLAYER_PLAY_KEY, PLAYER_SHELL_KEY, STOPPED_TRY_KEY } from './focusKeys';
import PlayerControls from './PlayerControls';
import MiniControls from './MiniControls';
import { useMiniPlayer } from './useMiniPlayer';
import { navFocus } from '../ui/focusStore';
import ResumeToast from './ResumeToast';
import SkipButton from './SkipButton';
import { skipPromptFor } from './skip';
import StatsPanel from './StatsPanel';
import TrackPanel from './TrackPanel';
import ChapterPanel from './ChapterPanel';
import EpisodePanel from './EpisodePanel';
import { useEpisodeList } from './useEpisodeList';
import type { EpisodeRow } from './seasonList';
import { inChosenVersion } from './episodeVersion';
import UpNextCard from './UpNextCard';
import { useFolderNeighbours, useNeighbours, type Step, type Steps } from './useNeighbours';
import { useOnlineSubtitles } from './useOnlineSubtitles';
import { useOsd, useOsdIdleLeave } from './useOsd';
import { usePanels } from './usePanels';
import { usePlayerKeys } from './usePlayerKeys';
import { useKeyLine } from './keyLine';
import { useFrameStep } from './useFrameStep';
import { canStepFrames } from './frameStep';
import { useSpeed } from './useSpeed';
import { atNormal } from './speed';
import { usePlaybackEngine } from './usePlaybackEngine';
import { usePlaybackSession } from './usePlaybackSession';
import { useProgressSave } from './useProgressSave';
import StoppedCard from './StoppedCard';
import { useDiscordPresence } from './useDiscordPresence';
import { useWatchTimeCount } from '../profiles/watchTime';
import { TV_FULLSCREEN_NOTICE, useScreen } from './useScreen';
import { useScrub } from './useScrub';
import { useSkipMarkers } from './useSkipMarkers';
import { useSubtitleLift } from './subtitleLift';
import { isSubtitlePositionNotice, useSubtitlePosition } from './subtitlePosition';
import { useTracks } from './useTracks';
import { useAudioDelay } from './useAudioDelay';
import { useSoundDevice } from './useSoundDevice';
import { useSubDelay } from './useSubDelay';
import { useSubtitleByHand } from './useSubtitleByHand';
import { useSoundLevel } from './useSoundLevel';
import { useUpNext } from './useUpNext';
import { useBuffering } from './buffering';
import { useBufferedEnd } from './buffered';
import { useVolume } from './useVolume';
import { VOLUME_STEP, wheelVolumeSteps } from './volume';
import { nameOf, noteFirstFrame, targetFor } from '../library/opened';
import { isSoundLostNotice } from './soundWatch';
import { isNoPictureNotice } from './decodeCheck';
import { playerSizing } from './playerSize';
import StereoSubtitles from './StereoSubtitles';
import { useStereoPage } from './useStereoPage';

interface Props {
  target: PlaybackTarget;
  onExit: () => void;
  onPlayTarget: (target: PlaybackTarget) => void;
}

const SHELL = { kind: 'column', current: PLAYER_PLAY_KEY, hold: ['up', 'down', 'left', 'right'] as Arrow[] } as const;

/**
 * The ring arrives on Play/Pause (useLanding needs to be inside the screen).
 * Until the first press the landing claims the ring at every change, so while
 * the card for a file that stopped early is up, the card is the landing.
 */
function Landing({ stopped }: { stopped: boolean }) {
  useLanding(stopped ? STOPPED_TRY_KEY : PLAYER_PLAY_KEY);
  return null;
}

/** How long a notice about the sound stays on screen. */
const AUDIO_NOTICE_MS = 12000;
/** How long a passing word stays: "Full screen in TV mode", a position step. */
const SHORT_NOTICE_MS = 2000;

export default function Player({ target, onExit, onPlayTarget }: Props) {
  const tv = useTvMode();
  const { session, dispatch, sessionRef, fail } = usePlaybackSession(target.path);
  /** Waiting for data, said once it has lasted (buffering.ts). */
  const waitNote = useBuffering(session.waiting, session.frameShown, target.path);
  const { timePos, duration, paused, error } = session;
  /**
   * Something the viewer should know that is not an error: the screen being
   * matched to the film, or the sound not opening the way it was asked to (the
   * failure that started this was silent — with a half-configured Windows
   * spatial sound, mpv opened no audio at all and the film played mute).
   */
  const [notice, setNotice] = useState<string | null>(null);
  /** Bumped when the same position feedback is said again, to restart its timer. */
  const [noticeAgain, setNoticeAgain] = useState(0);
  const sayPosition = useCallback((text: string) => {
    setNotice(text);
    setNoticeAgain((n) => n + 1);
  }, []);
  // A child's daily watch time, counted only while the film plays (watchTime.ts).
  useWatchTimeCount(!paused && !error && duration !== null, setNotice);
  const {
    tracks,
    aid,
    sid,
    subVisible,
    wantedSubLang,
    lastAid,
    applyPrefs,
    showFetched,
    chooseTrack,
    refreshTracks,
    subStyle,
    changeSubStyle,
    sid2,
    chooseSecond,
    openFiles,
    ready,
  } = useTracks({ target, fail });

  // Every control in the player hangs off this column, top to bottom: Back,
  // Start over, the Up next card, the Skip prompt, the seek bar, the row of
  // buttons. It holds every arrow (NAV-MAP, agreed 2026-10-11): Up or Left
  // from Back used to send focus out of the player to nothing at all; now a
  // press with nothing that way stays put, and Left/Right stay in their row.
  const shellRef = useRef<HTMLDivElement>(null);
  useNavArea(PLAYER_SHELL_KEY, shellRef, { on: true, spec: SHELL });
  const { osdVisible, osdFocus, showOsd, holdForPointer, enterOsdFocus, leaveOsdFocus, revealOsd } =
    useOsd({ sessionRef, paused });

  const {
    showTracks,
    openTracks,
    closeTracks,
    showStats,
    statsFromTracks,
    openStatsFromTracks,
    closeStats,
    cycleStats,
    statsMode,
    statsTab,
    setStatsTab,
    statsTabByNumber,
    lastDropAgo,
    stats,
    graph,
    showChapters,
    openChapters,
    closeChapters,
    showEpisodes,
    openEpisodes,
    closeEpisodes,
  } = usePanels(target.fileId);
  const { delayMs, changeDelay } = useAudioDelay(setNotice);
  const { subDelayMs, changeTiming, autoTiming, quietCheck } = useSubDelay(setNotice, {
    video: target.path,
    tracks,
    sid,
    subVisible,
    aid,
    duration,
  });
  const { offset: subPosition, changePosition } = useSubtitlePosition(sayPosition);
  const changeSubPosition = useCallback(
    (delta: number, reset = false, report?: (what: string) => void) => {
      if (hasMpv()) changePosition(delta, reset, report);
    },
    [changePosition]
  );
  const { speed, changeSpeed, stepBy: stepSpeed } = useSpeed(String(session.seq));
  const sound = useSoundLevel({
    target,
    tracks,
    aid,
    say: setNotice,
    decodedForSpeed: !atNormal(speed),
  });

  const onlinePanel = useOnlineSubtitles({
    target,
    tracks,
    aid,
    wantedSubLang,
    showTracks,
    showFetched,
    duration,
    onFetched: quietCheck,
  });

  const { matchScreen, exit, toggleFullscreen, backOut } = useScreen({
    onExit,
    sessionRef,
    setNotice,
  });

  // ---- the mini-player: minimised while a film plays (useMiniPlayer.ts) ----
  const closeAllPanels = useRef<() => void>(() => undefined);
  const onMiniEnter = useCallback(() => closeAllPanels.current(), []);
  const { mini, restore } = useMiniPlayer({ onEnter: onMiniEnter });
  const onRestore = useCallback(() => void restore(), [restore]);
  // A subtitle file from the folder browser, or dropped on the film.
  const { row: openSubtitle, choosing } = useSubtitleByHand({
    target,
    ready,
    openFiles,
    say: setNotice,
    mini,
  });

  // ---- the episodes either side, skipping, and Up next ---------------------
  const reopen = useCallback(() => dispatch({ type: 'reopen' }), [dispatch]);
  const neighbours = useNeighbours(target.fileId, target.playlist, target.titleId);
  const {
    active,
    activeKey,
    activeKind,
    activeToScene,
    guessedCredits,
    autoSkip,
    upNextOn,
    dismissed,
    dismiss,
    performSkip,
    chapters,
    setChapters,
    countedCreditsStart,
  } = useSkipMarkers({ target, session, neighbours, showOsd, fail, dispatch });
  const {
    upNext,
    countdown,
    asking,
    held,
    playNow,
    leave,
    cancel,
    hold: holdUpNext,
    keepWatching,
    playNeighbour,
    handlePlaybackEnded,
  } = useUpNext({
      target,
      onPlayTarget,
      exit,
      sessionRef,
      neighbours,
      autoSkip,
      upNextOn,
      guessedCredits,
      activeKind,
      activeKey,
      activeToScene,
      dismissed,
      dismiss,
      paused: session.paused,
      timePos: session.timePos,
      duration: session.duration,
      scrubbing: session.scrubbing,
      reopen,
    });

  // The Skip button is never taken away by a timer (it would leave an intro
  // offered from 0:00 before the intro began). After ten seconds it shrinks to a
  // small mark instead and grows back on any input (SkipButton.tsx); a seek
  // past the segment is what removes it.

  // Previous/next: the episodes either side, or for a video outside the
  // library the files beside it in its folder (LOCAL-MEDIA.md phase 1).
  const folder = useFolderNeighbours(target.resumeByPath && !target.playlist ? target.path : null);
  const steps = useMemo<Steps>(() => {
    const episode = (e: EpisodeRef | null): Step | null =>
      e && { kind: 'episode', name: episodeRefName(e), play: () => playNeighbour(e) };
    const file = (path: string | null): Step | null =>
      path === null
        ? null
        : { kind: 'file', name: nameOf(path), play: () => void targetFor(path).then(onPlayTarget) };
    return {
      prev: episode(neighbours.prev) ?? file(folder.prev),
      next: episode(neighbours.next) ?? file(folder.next),
    };
  }, [neighbours, folder, playNeighbour, onPlayTarget]);
  // The season's episodes (EpisodePanel.tsx): the button only while one of
  // a show's episodes plays; choosing one goes the way Next goes.
  const { episodes, rereadEpisodes } = useEpisodeList(target);
  const onEpisodes = useCallback(() => {
    if (showEpisodes) {
      closeEpisodes();
      return;
    }
    rereadEpisodes();
    openEpisodes();
  }, [showEpisodes, closeEpisodes, openEpisodes, rereadEpisodes]);
  const playEpisode = useCallback(
    (row: EpisodeRow) => {
      closeEpisodes();
      const playing = episodes?.playing;
      if (playing && playing.season === row.season && playing.episode === row.episode) return;
      // In the show's chosen version, as Next is (useNeighbours.ts); then the
      // same path as Next, so the show's sound and subtitles carry over.
      const ref = {
        file_id: row.fileId,
        path: row.path,
        season: row.season,
        episode: row.episode,
        name: row.name,
        title: episodes?.show ?? target.label,
      };
      void inChosenVersion(ref, target.titleId).then((chosen) => playNeighbour(chosen ?? ref));
    },
    [closeEpisodes, episodes, target.label, target.titleId, playNeighbour]
  );
  const skipPrompt = skipPromptFor(active, {
    autoSkip,
    upNextShown: upNext !== null,
    dismissed,
    hasNext: neighbours.next !== null,
  });

  useDiscordPresence(target.fileId, sessionRef);

  // ---- the file itself ----------------------------------------------------
  // The progress save before the engine: leaving the player, the position is
  // read for saving before playback is stopped.
  useProgressSave({
    fileId: target.fileId,
    path: target.path,
    byPath: target.resumeByPath === true,
    sessionRef,
    countedCreditsStart,
    say: setNotice,
  });
  const [retry, setRetry] = useState<{ target: PlaybackTarget; at: number } | null>(null);
  const { reopenSound } = usePlaybackEngine({
    retry,
    countedCreditsStart,
    target,
    session,
    dispatch,
    sessionRef,
    fail,
    matchScreen,
    setNotice,
    revealOsd,
    lastAid,
    applyPrefs,
    setChapters,
    handlePlaybackEnded,
  });

  // What stood on the screen is in the log, or a report cannot tell what the viewer saw.
  useEffect(() => {
    if (error) console.warn('shown to the user:', error);
  }, [error]);
  useEffect(() => {
    if (notice) console.warn('shown to the user:', notice);
  }, [notice]);

  // A notice about the sound says its piece and goes; the film is playing.
  // Except the one saying the film paused because the sound went away: while
  // paused, it is the only thing that tells whoever comes back why. And the
  // one saying there is no picture: the screen stays black, so it stays.
  // Passing words — full screen in TV mode, a subtitle position step — go
  // in about two seconds; each new step restarts this timer (noticeAgain).
  useEffect(() => {
    if (!notice || (paused && isSoundLostNotice(notice)) || isNoPictureNotice(notice)) return;
    const ms =
      notice === TV_FULLSCREEN_NOTICE || isSubtitlePositionNotice(notice)
        ? SHORT_NOTICE_MS
        : AUDIO_NOTICE_MS;
    const id = window.setTimeout(() => setNotice(null), ms);
    return () => window.clearTimeout(id);
  }, [notice, noticeAgain, paused]);

  // ---- the file stopped before the film did (playedPlace.ts) ---------------
  const { stopped } = session;
  const stoppedShown = stopped !== null;
  const tryAgain = useCallback(() => {
    const place = sessionRef.current.stopped?.place;
    if (place === undefined) return;
    leaveOsdFocus();
    setRetry({ target, at: place });
  }, [sessionRef, target, leaveOsdFocus]);
  const markStopped = useCallback(async () => {
    if (target.fileId === null) return;
    dispatch({ type: 'stopped-marked' });
    try {
      await setWatched(target.fileId, true);
      await exit();
    } catch (e) {
      fail(e);
    }
  }, [target.fileId, dispatch, exit, fail]);
  // The card is a question, so the ring goes to it.
  // The controls have to take the arrows first: handed them, the ring lands on
  // Play by itself, so the card is aimed at once that is done, and only once.
  const aimAtCard = useRef(false);
  useEffect(() => {
    aimAtCard.current = stoppedShown;
    if (stoppedShown) enterOsdFocus();
  }, [stoppedShown, enterOsdFocus]);
  useEffect(() => {
    if (!stoppedShown || !osdFocus || !aimAtCard.current) return;
    aimAtCard.current = false;
    navFocus(STOPPED_TRY_KEY);
  }, [stoppedShown, osdFocus]);

  // ---- controls -----------------------------------------------------------
  /** Resolves to whether it is paused now, or null if mpv did not answer. */
  const togglePause = useCallback(async (): Promise<boolean | null> => {
    // Asked, not heard back: at the end of a file mpv stays paused whatever
    // it is told (keep-open), so the count could not tell (GitHub #29).
    holdUpNext();
    // Stopped early, the engine stays paused whatever it is told: play is Try again.
    if (sessionRef.current.stopped) {
      tryAgain();
      return false;
    }
    try {
      const current = await isPaused();
      await setPaused(!current);
      showOsd();
      return !current;
    } catch (e) {
      fail(e);
      return null;
    }
  }, [showOsd, fail, holdUpNext, sessionRef, tryAgain]);

  // A click on the picture pauses after a short wait for a second click; a
  // double click is full screen only (clickPause.ts, GitHub #24).
  const clickPause = useMemo(() => createClickPause(), []);
  useEffect(() => {
    clickPause.setAction(() => void togglePause());
  }, [clickPause, togglePause]);
  useEffect(() => () => clickPause.cancel(), [clickPause]);
  // Sized from the screen while open, not from the system's scaling (playerSize.ts).
  useEffect(() => playerSizing(), []);

  /**
   * Pause or play from a key or the remote. The ring stays where it is: Left
   * and Right go on seeking while paused, as in every other player, and OK
   * plays again either way (GitHub #25). It used to move onto Play/Pause, so
   * the arrows changed meaning the moment the film paused. Up or Down is
   * still the way onto the controls.
   */
  const togglePauseByKey = useCallback(async () => {
    await togglePause();
  }, [togglePause]);

  const seekRelative = useCallback(
    async (delta: number) => {
      await skipBy(delta).catch(fail);
      showOsd();
    },
    [showOsd, fail]
  );

  /** Back to 0:00, from the "Resumed from" notice. */
  const startOver = useCallback(() => {
    dispatch({ type: 'resume-shown' });
    void seekTo(0).catch(fail);
    showOsd();
  }, [dispatch, fail, showOsd]);

  // ---- seeking with Left/Right --------------------------------------------
  const { scrubBy, releaseScrub } = useScrub({ sessionRef, dispatch, fail, showOsd });

  // The handlers the controls are given, built once, so the bar can sit out
  // the position ticking over while it is hidden (PlayerControls.tsx).
  const onSeekBarEnter = useCallback(() => void togglePauseByKey(), [togglePauseByKey]);
  const onDragStart = useCallback(() => dispatch({ type: 'scrub-start' }), [dispatch]);
  const onDrag = useCallback(
    (seconds: number) => dispatch({ type: 'scrub', timePos: seconds }),
    [dispatch]
  );
  const onDragEnd = useCallback(
    (seconds: number | null) => {
      dispatch({ type: 'scrub-end' });
      if (seconds !== null) void seekTo(seconds);
    },
    [dispatch]
  );
  const onSeekBy = useCallback((seconds: number) => void seekRelative(seconds), [seekRelative]);
  const onTogglePause = useCallback(() => void togglePause(), [togglePause]);
  const onTracks = useCallback(() => {
    if (showTracks) {
      closeTracks();
      return;
    }
    openTracks();
    void refreshTracks();
  }, [showTracks, closeTracks, openTracks, refreshTracks]);
  const onChapters = useCallback(() => {
    if (showChapters) closeChapters();
    else openChapters();
  }, [showChapters, closeChapters, openChapters]);
  const jumpToChapter = useCallback(
    (chapter: Chapter) => {
      closeChapters();
      void seekTo(chapter.time);
    },
    [closeChapters]
  );
  const onFullscreen = useCallback(() => void toggleFullscreen(), [toggleFullscreen]);

  // The small window has room for its own controls only: the panels close
  // as it becomes the mini-player, and the ring goes to Play/Pause there.
  useEffect(() => {
    closeAllPanels.current = () => {
      closeEpisodes();
      closeChapters();
      closeTracks();
      closeStats();
      leaveOsdFocus();
    };
  }, [closeEpisodes, closeChapters, closeTracks, closeStats, leaveOsdFocus]);
  useEffect(() => {
    if (mini) navFocus(MINI_PLAY_KEY);
  }, [mini]);

  /**
   * The clock, for "Ends at". Ticked rather than read during render, which
   * would make the render impure; every 15 s is plenty for a minute display,
   * and the position changing re-renders it in between anyway.
   */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, []);

  // ---- volume -------------------------------------------------------------
  const {
    volume,
    max: volumeMax,
    muted,
    receiver,
    setVolumeLevel,
    changeVolume,
    toggleMute,
    volumeKey,
  } = useVolume({
    fail,
    showOsd,
    osdVisible,
    path: target.path,
    frameShown: session.frameShown,
  });
  // The wheel over the picture is the volume, as in VLC, mpv and MPC (GitHub
  // #11). Not over a panel or list, which scroll, nor over the volume control,
  // which has its own. With the sound going to a receiver it only brings up
  // the bar that says the receiver has the volume (volumeKey).
  const wheelCarried = useRef(0);
  const onWheel = (e: WheelEvent) => {
    if ((e.target as HTMLElement).closest('.volume-control, .track-panel, .up-next, .stats-panel')) {
      return;
    }
    const { steps, carried } = wheelVolumeSteps(wheelCarried.current, e.deltaY, e.deltaMode);
    wheelCarried.current = carried;
    if (steps !== 0) volumeKey(() => changeVolume(steps * VOLUME_STEP));
  };
  // How long a double-click took to become a picture, for the log (opened.ts).
  useEffect(() => {
    if (session.frameShown) noteFirstFrame(target.path);
  }, [session.frameShown, target.path]);

  // ---- keyboard -----------------------------------------------------------
  const { keyLine, sayKey } = useKeyLine();
  // The sound device, from the panel's Audio tab (useSoundDevice.ts): said on
  // the key line, though no key pressed it — it is what the line is for.
  const sayDevice = useCallback((what: string) => sayKey(what), [sayKey]);
  const soundDevice = useSoundDevice({ open: showTracks, reopen: reopenSound, say: sayDevice });
  const normalSpeed = useCallback(
    (report?: (what: string) => void) => changeSpeed(1, report),
    [changeSpeed]
  );
  const frameStep = useFrameStep({
    paused,
    panelOpen: showTracks || showStats || showChapters || showEpisodes,
    mini,
    sayKey,
  });
  usePlayerKeys({
    togglePauseByKey,
    tryAgain: stoppedShown ? tryAgain : null,
    paused,
    toggleFullscreen,
    backOut,
    exit,
    seekRelative,
    showOsd,
    skipPrompt: stoppedShown ? null : skipPrompt,
    performSkip,
    upNext: stoppedShown ? null : upNext,
    upNextAtEnd: countdown !== null || asking || held,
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
    resumedFrom: session.resumedFrom,
    startOver,
    playNow,
    changeDelay,
    changeTiming,
    changePosition: changeSubPosition,
    mini,
    choosing,
    restore: onRestore,
    sayKey,
    stepSpeed,
    normalSpeed,
    frameStep,
  });

  // The details panel closed under the pointer: nothing left to hold for.
  useEffect(() => {
    if (!showStats) holdForPointer(false);
  }, [showStats, holdForPointer]);
  // The controls step back out of the way on their own (useOsd.ts).
  useOsdIdleLeave({
    osdFocus,
    idle: !paused && !showTracks && !showStats && !showChapters && !showEpisodes && upNext === null && !stoppedShown,
    leaveOsdFocus,
  });

  // A control that goes from under the ring (the Skip prompt when the intro
  // ends, Up next dismissed, previous/next at the ends of a run) hands it to
  // its neighbour by itself: the focus engine's recovery (focusStore.ts).

  const endsAt = endsAtLabel(timePos, duration, now);
  const controlsShown = osdVisible || showTracks || osdFocus;
  /** How far the film is loaded, for the seek bar while it shows (buffered.ts). */
  const loadedTo = useBufferedEnd(controlsShown, target.path, timePos, duration);
  // Subtitles above the controls while they show (GitHub #32), and at the
  // person's own height above mpv's place (subtitlePosition.ts).
  useSubtitleLift(shellRef, controlsShown && !mini, duration !== null, subPosition);
  const subTracks = tracks.filter((t) => t.type === 'sub');
  // A 3D output: the page shown once per eye, and text subtitles drawn here
  // (stereoLayout.ts, StereoSubtitles.tsx).
  const stereo = useStereoPage(sid, subTracks);
  const audioTracks = tracks.filter((t) => t.type === 'audio');

  return (
    <FocusScreen keys={osdFocus || mini || choosing}>
    <Landing stopped={stoppedShown} />
    <NavParent value={PLAYER_SHELL_KEY}>
    <div
      className={`stereo-out stereo-out-${stereo.output.kind}`}
      style={stereo.styles?.outer}
    >
    <div className="stereo-eye" style={stereo.styles?.eye}>
    <div
      ref={shellRef}
      data-scroll="nearest"
      className={`player ${mini ? 'player-mini' : ''} ${osdFocus ? 'osd-focused' : ''} ${
        controlsShown ? '' : 'osd-hidden'
      }`}
      onMouseMove={(e) => {
        // Over the details panel the bar holds still (useOsd.ts).
        holdForPointer(showStats && !!(e.target as HTMLElement).closest('.stats-panel'));
        showOsd();
      }}
      onMouseLeave={() => holdForPointer(false)}
      onClick={(e) => {
        // The small window's picture moves the window (MiniControls.tsx).
        if (mini) return;
        if (
          (e.target as HTMLElement).closest(
            'button, input, .volume-control, .track-panel, .up-next, .stats-panel'
          )
        )
          return;
        clickPause.click(e.detail);
      }}
      onWheel={onWheel}
      onDoubleClick={(e) => {
        if (mini) return;
        if (
          (e.target as HTMLElement).closest(
            'button, input, .volume-control, .track-panel, .up-next, .stats-panel'
          )
        )
          return;
        clickPause.cancel();
        void toggleFullscreen();
      }}
    >
      {!session.frameShown && <div className="player-cover" aria-hidden="true" />}
      {stereo.pageSubs && !mini && <StereoSubtitles style={subStyle} lifted={controlsShown} />}

      <div className="player-top">
        <FocusButton className="back-button" label="Back" title="Back" onSelect={() => void exit()}>
          <Icon name="back" />
          Back
        </FocusButton>
        <span className="player-label">
          {target.label}
          {target.episodeName && <span className="player-episode">: {target.episodeName}</span>}
        </span>
        {endsAt && <span className="player-ends">Ends at {endsAt}</span>}
      </div>

      {/* Floating under the top bar, one above the other: in the player's
          own column they took the top slot and pushed Back and the title
          down to the middle of the screen. After Back in the markup, as
          they are on screen: Down from Back reaches Start over. */}
      <div className="player-messages">
        {/* What the last key changed, and which key (keyLine.ts): text only,
            never a control, so it can never take the ring. */}
        {keyLine && (
          <div className="player-keyline" role="status" aria-live="polite">
            {keyLine}
          </div>
        )}
        {error && <div className="player-error">{error}</div>}
        {notice && <div className="player-notice">{notice}</div>}
        {waitNote && (
          <div className="player-notice player-waiting" role="status">
            {waitNote}
          </div>
        )}

        {/* Resuming is automatic, so this is where starting over is offered —
            for as long as the notice shows, OK means "from the beginning". */}
        {session.resumedFrom !== null && (
          <ResumeToast
            resumedFrom={session.resumedFrom}
            onShown={() => dispatch({ type: 'resume-shown' })}
            onStartOver={startOver}
          />
        )}
      </div>

      {stopped && (
        <StoppedCard
          stopped={stopped}
          duration={duration}
          // Outside the library a place is kept by the file's size, which a drive
          // that is gone does not say (playback.rs `save_loose_progress`).
          placeKept={
            target.fileId !== null || (target.resumeByPath === true && stopped.why !== 'unreachable')
          }
          onTryAgain={tryAgain}
          onWatched={target.fileId !== null ? () => void markStopped() : null}
          next={steps.next}
          onLeave={() => void exit()}
        />
      )}

      {upNext && !stopped && (
        <UpNextCard
          episode={upNext}
          countdown={countdown}
          asking={asking}
          held={held}
          onPlay={playNow}
          onLeave={leave}
          onCancel={cancel}
          onKeepWatching={keepWatching}
        />
      )}

      {/* Out of the way while a panel is open: both sit in the same corner,
          and the button covered the panel's last rows and the ring on them
          (found on a box, round 7 F6). It is back when the panel closes. */}
      {skipPrompt && !stopped && !showTracks && !showChapters && !showEpisodes && (
        <SkipButton
          key={skipPrompt.key}
          prompt={skipPrompt}
          nextIsEpisode={!neighbours.next?.target && !neighbours.next?.video}
          onSkip={() => void performSkip()}
        />
      )}

      {/* Deliberately outside the OSD: the panel is for watching numbers move
          while the video plays, so hiding it with the idle timer would defeat
          the one thing it is for. */}
      {showStats && (
        <StatsPanel
          // Opened from Audio & subtitles while already open beside the film
          // (`i`), it must become a dialog the ring goes into: a new one.
          key={statsFromTracks ? 'dialog' : 'beside'}
          stats={stats}
          graph={hasMpv() ? graph : null}
          dialog={statsFromTracks}
          onClose={closeStats}
          wide={hasMpv()}
          mode={statsMode}
          tab={statsTab}
          onTab={setStatsTab}
          lastDropAgo={lastDropAgo}
        />
      )}

      {showEpisodes && episodes && (
        <EpisodePanel
          seasons={episodes.seasons}
          playing={episodes.playing}
          onPlay={playEpisode}
          onClose={closeEpisodes}
        />
      )}

      {showChapters && (
        <ChapterPanel
          chapters={chapters}
          timePos={timePos ?? 0}
          onJump={jumpToChapter}
          onClose={closeChapters}
        />
      )}

      {showTracks && (
        <TrackPanel
          audioTracks={audioTracks}
          subTracks={subTracks}
          aid={aid}
          sid={sid}
          subVisible={subVisible}
          onChoose={(kind, track) => void chooseTrack(kind, track)}
          online={onlinePanel}
          openSubtitle={openSubtitle}
          onClose={closeTracks}
          onDetails={openStatsFromTracks}
          subStyle={subStyle}
          subSizes={hasMpv()}
          onSubStyle={(style) => void changeSubStyle(style)}
          position={hasMpv() ? { offset: subPosition, onChange: changeSubPosition } : null}
          delay={hasMpv() ? { ms: delayMs, onChange: changeDelay } : null}
          device={soundDevice}
          timing={hasMpv() ? { ms: subDelayMs, onChange: changeTiming, auto: autoTiming } : null}
          level={hasMpv() && sound.level ? { ...sound, level: sound.level } : null}
          sid2={sid2}
          onSecond={hasMpv() ? (track) => void chooseSecond(track) : null}
          speed={hasMpv() ? { speed, onChange: changeSpeed } : null}
          playlistItem={
            target.fileId !== null || target.resumeByPath
              ? { path: target.path, file_id: target.fileId }
              : null
          }
        />
      )}

      {mini ? (
        <MiniControls
          paused={paused}
          volume={volume}
          volumeMax={volumeMax}
          muted={muted}
          receiver={receiver}
          onSeekBy={onSeekBy}
          onTogglePause={onTogglePause}
          onVolumeChange={changeVolume}
          onVolumeSet={setVolumeLevel}
          onToggleMute={toggleMute}
          onRestore={onRestore}
        />
      ) : (
      <PlayerControls
        visible={controlsShown}
        timePos={timePos}
        scrubbing={session.scrubbing}
        fileId={target.fileId}
        loadedTo={loadedTo}
        duration={duration}
        paused={paused}
        steps={steps}
        showTracks={showTracks}
        speed={speed}
        volume={volume}
        volumeMax={volumeMax}
        muted={muted}
        receiver={receiver}
        tv={tv}
        onScrub={scrubBy}
        onScrubRelease={releaseScrub}
        onSeekBarEnter={onSeekBarEnter}
        onDragStart={onDragStart}
        onDrag={onDrag}
        onDragEnd={onDragEnd}
        onSeekBy={onSeekBy}
        onTogglePause={onTogglePause}
        onTracks={onTracks}
        chapters={chapters}
        showChapters={showChapters}
        onChapters={onChapters}
        hasEpisodes={episodes !== null}
        showEpisodes={showEpisodes}
        onEpisodes={onEpisodes}
        onVolumeChange={changeVolume}
        onVolumeSet={setVolumeLevel}
        onToggleMute={toggleMute}
        onFullscreen={onFullscreen}
        onFrameStep={canStepFrames() ? frameStep : null}
      />
      )}
    </div>
    </div>
    </div>
    </NavParent>
    </FocusScreen>
  );
}
