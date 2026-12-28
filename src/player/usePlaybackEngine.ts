/**
 * Playing the file: loading it (the resume point, the HDR hint, the sound's
 * route, the screen), turning what the engine says into session events,
 * checking that the sound opened, the end of the file, the black cover's time
 * limit, and stopping when the player closes. What each event *means* is
 * session.ts's to decide.
 */
import { fileFacts } from '../ui/badges';
import { applyAudioDelay } from './audioDelay';
import { applySubDelay } from './subDelay';
import { applyStereo } from './stereoView';
import { useCallback, useEffect, useLayoutEffect, useRef, type Dispatch, type RefObject } from 'react';
import { capabilitiesNow } from '../capabilities';
import { isTvMode, keepTvFullscreen } from '../ui/tv';
import { padFromEngine } from '../ui/gamepad';
import { readStartFullscreen, shouldStartFullscreen, startFullscreenOffered } from './startFullscreen';
import { getSetting } from '../metadata/api';
import { getLooseProgress, getProgress, shortRecording, type PlaybackTarget } from './api';
import {
  applyAudioPlan,
  applyFallback,
  currentSoundDevice,
  fallbackNotice,
  noSoundNotice,
  releaseAudioDevice,
  silencedAudioTrack,
} from './audioOutput';
import {
  cannotDecodeNotice,
  otherSoundPlays,
  readDecoders,
  readPictureVerdict,
  openFailedForDecoder,
  tracksFromProbe,
  readTrackFacts,
  soundGap,
  type Gap,
} from './decodeCheck';
import { followHdr, matchHdrToDisplay } from './displayHdr';
import { beginDisplayMatch, cancelDisplayMatch, mayswitch, restoreScreen } from './displaySwitch';
import {
  addSubtitlesBeside,
  chooseTrack,
  discFailure,
  fileState,
  fitWindowForPlayer,
  giveBackEngineSoon,
  hasMpv,
  hasReachedEnd,
  isPictureFullscreen,
  mpvSet,
  nowPlaying,
  onPlaybackEvent,
  openFile,
  readChapters,
  setPaused,
  setPictureFullscreen,
  startEngine,
  stopPlayback,
  type Chapter,
} from './engine';
import { VIDEO_SYNC_KEY, VIDEO_SYNC_MODES } from './mpvOptions';
import { startOverlay } from './overlay';
import { applyRememberedStepDown } from './stepDown';
import { useStepDown } from './useStepDown';
import { useSeekPreviewFill } from './seekPreview';
import { handMouseEventsToPage, startPointerFollowingControls } from './pageMouse';
import { readSound, soundLost, soundLostNotice, type SoundSnapshot } from './soundWatch';
import { audioFallbackNotice } from './systemOutput';
import {
  discFailedMessage,
  loadFailedMessage,
  samePath,
  type Event,
  type Session,
} from './session';
import { noteStart } from './startTime';
import {
  fileOpened,
  noPendingResume,
  startFilm,
  type FilmStartPlayer,
  type PendingResume,
} from './filmStart';
import { resetSpeed } from './speed';
import { earlyEnd, playedPlace } from './playedPlace';

/**
 * The longest the black cover may stay up waiting for a first frame. A file
 * with no video, or an mpv event that never comes, must not leave the picture
 * hidden: after this the cover goes regardless.
 */
const COVER_MAX_MS = 8000;
/** How long after playback starts to check that the sound actually opened. */
const AUDIO_CHECK_MS = 1500;
/**
 * How often, and for how long after the file opens, mpv is asked whether its
 * picture can be decoded (decodeCheck.ts). A decoder that turns out nothing
 * shows within a second or two; a working one shows its first frame sooner.
 */
const PICTURE_CHECK_MS = 1000;
const PICTURE_CHECKS = 12;
/**
 * How long a look at a file that stopped early may take. A share that has gone
 * silent can hold it for minutes, which is an answer in itself.
 */
const STOP_LOOK_MS = 4000;
/** How often the sound output is read while a film plays (soundWatch.ts). */
const SOUND_WATCH_MS = 2000;
/**
 * A closed output is read again after this, so a track change's reopen does
 * not count — exclusive mode reopening for another bitstream can take a
 * second or two.
 */
const SOUND_CONFIRM_MS = 3000;

/** "Start videos in full screen" (startFullscreen.ts): full screen now, if it is called for. */
async function startInFullscreen(): Promise<void> {
  const offered = startFullscreenOffered(capabilitiesNow());
  if (!offered || isTvMode()) return;
  const on = await readStartFullscreen();
  const fullscreen = on && (await isPictureFullscreen());
  if (!shouldStartFullscreen({ on, offered, tvMode: isTvMode(), fullscreen })) return;
  await setPictureFullscreen(true);
  console.log('player: started full screen (Start videos in full screen)');
}

/** usePlaybackEngine's `reopenSound`, out of the hook so the refs are read when it runs. */
async function reopenWith(
  lastAid: RefObject<number | null>,
  audioFallback: RefObject<number>,
  checkAudio: RefObject<(() => void) | null>
): Promise<void> {
  const track = lastAid.current;
  if (track !== null) await chooseTrack('audio', track).catch(() => undefined);
  audioFallback.current = 0;
  checkAudio.current?.();
}

/**
 * The tracks of the file that just failed to open: mpv's own list, and where
 * mpv has already unloaded the file (it has, after a failed open) the library
 * probe's.
 */
async function readOpenedTracks(fileId: number | null) {
  const tracks = await readTrackFacts();
  if (tracks.length > 0 || fileId === null) return tracks;
  return tracksFromProbe((await fileFacts(fileId).catch(() => null))?.details ?? null);
}

export function usePlaybackEngine({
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
  countedCreditsStart,
  retry,
  handlePlaybackEnded,
}: {
  target: PlaybackTarget;
  session: Session;
  dispatch: Dispatch<Event>;
  sessionRef: RefObject<Session>;
  fail: (e: unknown) => void;
  /** Switch the screen for the film (useScreen). */
  matchScreen: () => Promise<void>;
  setNotice: (notice: string | null) => void;
  /** Bring the controls up and keep them there (useOsd). */
  revealOsd: () => void;
  /** The last audio track that played, for the sound fallback (useTracks). */
  lastAid: RefObject<number | null>;
  /** Put the title's languages on a freshly opened file (useTracks). */
  applyPrefs: () => Promise<void>;
  /** The chapters of the open file, for the credits ladder (useSkipMarkers). */
  setChapters: (chapters: Chapter[]) => void;
  /** Where the credits start, when that counts as watched (useSkipMarkers). */
  countedCreditsStart: RefObject<number | null>;
  /** Try again after the file stopped early: the same film, opened anew at `at`. */
  retry: { target: PlaybackTarget; at: number } | null;
  /** The file ended: offer the next episode or leave (useUpNext). */
  handlePlaybackEnded: () => Promise<void>;
}) {
  /** How many of FALLBACKS have been tried for the file that is open. */
  const audioFallback = useRef(0);
  /** The resume point handed to the player with the load, until it opens. */
  const pending = useRef<PendingResume>(noPendingResume());
  /** The library file being opened, for what its probe knows when mpv has let the file go. */
  const openingFileId = useRef<number | null>(null);
  /**
   * Frame-timing mode, in a ref rather than state because it is applied inside
   * the mpv event listener — reading it from a closure would apply whatever the
   * setting was when that listener was registered.
   */
  const videoSync = useRef<string>(VIDEO_SYNC_MODES.audio);
  /** The sound check below, for the sound watch to run after it reopens the sound. */
  const checkAudio = useRef<(() => void) | null>(null);
  /**
   * What this system cannot decode in the open file (decodeCheck.ts): said in
   * one notice, since a film can lack both — HEVC with E-AC-3 is common.
   */
  const gaps = useRef<{ picture: Gap | null; sound: Gap | null; otherSound: boolean }>({
    picture: null,
    sound: null,
    otherSound: false,
  });
  const sayGaps = () => {
    const { picture, sound, otherSound } = gaps.current;
    const found = [picture, sound].filter((g): g is Gap => g !== null);
    const words = cannotDecodeNotice(found, capabilitiesNow()?.system ?? 'The system', otherSound);
    if (words) setNotice(words);
  };
  const sayGapsRef = useRef(sayGaps);
  useLayoutEffect(() => {
    sayGapsRef.current = sayGaps;
  });

  // Play → first picture (startTime.ts): logged once, kept for the details panel.
  useEffect(() => {
    noteStart(session.firstFrameMs, session.frameShown, target.path);
  }, [session.firstFrameMs, session.frameShown, target.path]);

  /**
   * The newest versions of the callbacks the mpv listeners call.
   *
   * The listeners are registered **once per player**, and read these through
   * a ref. They used to list the callbacks as dependencies, so they were torn
   * down and re-registered whenever those changed — which was whenever the
   * screen behind the player re-rendered, since `onExit` arrives as a fresh
   * inline function each time. Re-registering is an IPC round trip, and an
   * event arriving in that gap is lost: a lost `file-loaded` left the episode
   * with no Skip button, no Up next and a frozen clock. `app.log`'s "Couldn't
   * find callback id" warnings were the same churn, seen from Tauri's side.
   */
  const latestHandlers = useRef({ applyPrefs, handlePlaybackEnded });
  useLayoutEffect(() => {
    latestHandlers.current = { applyPrefs, handlePlaybackEnded };
  });

  const targetRef = useRef(target);
  useLayoutEffect(() => {
    targetRef.current = target;
  });

  /**
   * The real steps of starting a film (filmStart.ts). The same object for the
   * player's life — refs, dispatch and callbacks built from nothing that
   * changes — so neither effect that uses it is run again for it.
   */
  const steps = useCallback(
    (canMatch: () => boolean = () => true): FilmStartPlayer => ({
      startEngine,
      storedProgress: getProgress,
      storedLooseProgress: getLooseProgress,
      hintHdr: matchHdrToDisplay,
      resetSpeed,
      systemRoutesSound: () => capabilitiesNow()?.system_output === true,
      applySoundRoute: () => applyAudioPlan(),
      applySoundDelay: () => applyAudioDelay(currentSoundDevice()?.id ?? null),
      hasMpv,
      applySubtitleTiming: applySubDelay,
      applyStereo,
      keepTvFullscreen,
      startFullscreen: startInFullscreen,
      isPictureFullscreen,
      floatWindow: async () => void (await fitWindowForPlayer('float')),
      mayswitch,
      setPaused,
      openFile,
      matchScreen: () => canMatch() ? matchScreen() : Promise.resolve(),
      nowPlaying,
      opened: ({ resumeAt, timePos, ...info }) => {
        playedPlace.opened(resumeAt);
        dispatch({
          type: 'opened',
          ...info,
          timePos: timePos === null ? null : playedPlace.toShow(timePos),
        });
      },
      addSubtitlesBeside,
      // The film before can come this far after the next was chosen: choosing
      // then would call the next one ready before it is open.
      applyTitleLanguages: async (film) => {
        if (samePath(film, targetRef.current.path)) await latestHandlers.current.applyPrefs();
      },
      applyVideoSync: () => mpvSet('video-sync', videoSync.current),
      applyRememberedStepDown,
      readChapters,
      setChapters,
    }),
    [matchScreen, dispatch, setChapters]
  );

  /** Where Try again opened this file, while that is what is being opened. */
  const retriedAt = useRef<number | null>(null);

  /**
   * The engine says the file is over. Where it stands is asked for, not taken
   * from the last push: after a jump beyond the end of a half-copied file the
   * push still says the place that was asked for.
   */
  const atEnd = useCallback(async () => {
    const { seq, open, ended } = sessionRef.current;
    if (!open || ended) return;
    const now = await nowPlaying().catch(() => null);
    const s = sessionRef.current;
    if (s.seq !== seq || !s.open) return;
    const early = earlyEnd(
      { position: now?.position ?? null, shown: s.timePos, duration: now?.duration ?? s.duration },
      countedCreditsStart.current,
      playedPlace
    );
    dispatch({ type: 'eof', early });
  }, [sessionRef, dispatch, countedCreditsStart]);

  // ---- load, resume, and apply remembered tracks --------------------------
  useEffect(() => {
    let cancelled = false;

    /*
     * A new session: forget everything about the previous file. Until this
     * file is `open` (see session.ts), the position mpv keeps pushing is the
     * outgoing file's and is ignored — that, not the reset, is what stops the
     * credits logic concluding that an episode which has not started yet is
     * finishing.
     *
     * Runs after the progress-save cleanup — React runs every cleanup before
     * any effect — which has already written the outgoing file's position.
     */
    dispatch({ type: 'load', path: target.path, at: performance.now() });
    setNotice(null);
    audioFallback.current = 0;
    openingFileId.current = target.fileId;
    gaps.current = { picture: null, sound: null, otherSound: false };

    const again = retry?.target === target ? retry : null;
    // Everything up to the film playing, in its order (filmStart.ts).
    const film = {
      path: target.path,
      fileId: target.fileId,
      fromStart: target.fromStart,
      resumeByPath: target.resumeByPath,
      resumeAt: again ? again.at : target.resumeAt,
      startPaused: again ? false : target.startPaused,
    };
    // A restore during the open already retired this file's switch, even
    // if the player is still mounted as the desktop comes back.
    const player = steps(beginDisplayMatch());
    retriedAt.current = again?.at ?? null;
    startFilm(film, player, pending.current, () => !cancelled).catch((e) => {
      if (cancelled) return;
      if (again) dispatch({ type: 'still-stopped', place: again.at });
      else fail(e);
    });

    return () => {
      cancelled = true;
      cancelDisplayMatch();
    };
    // `target` itself only answers whose try again it is: a new object for
    // the film that plays must not open it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    target.path,
    target.fileId,
    target.fromStart,
    target.resumeByPath,
    target.resumeAt,
    target.startPaused,
    retry,
    fail,
    steps,
    dispatch,
    setNotice,
  ]);


  // ---- react to the engine ------------------------------------------------
  //
  // One subscription to the engine's events and one poll — each registered
  // once per player, each doing nothing but turning what the engine said into
  // a session event. What that event *means* is decided in `session.ts`, which
  // is where the rules about the outgoing file live.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    // A moment after playback (re)starts, make sure the sound opened; if it
    // did not, step through the fallbacks, checking again after each.
    const checkAudioSoon = () =>
      window.setTimeout(() => {
        void (async () => {
          if (disposed) return;
          const track = await silencedAudioTrack(lastAid.current);
          // Over with nothing played (playedPlace.ts), no output was ever needed.
          if (track === null || sessionRef.current.ended) return;
          // A track this system cannot decode is not an output that refused
          // it: no fallback would open it, so say what is wrong instead.
          const [tracks, decoders] = await Promise.all([readTrackFacts(), readDecoders()]);
          if (disposed) return;
          const gap = soundGap(tracks, track, decoders);
          if (gap) {
            console.warn(`audio: this system has no decoder for ${gap.codec}`);
            gaps.current.sound = gap;
            gaps.current.otherSound = otherSoundPlays(tracks, track, decoders);
            sayGapsRef.current();
            return;
          }
          const step = audioFallback.current++;
          const system = capabilitiesNow()?.system ?? 'The system';
          if (await applyFallback(step, track).catch(() => false)) {
            setNotice(fallbackNotice(step, system));
            checkAudioSoon();
          } else {
            console.error('audio: no output could be opened for this file');
            setNotice(noSoundNotice(system));
          }
        })();
      }, AUDIO_CHECK_MS);
    checkAudio.current = checkAudioSoon;

    onPlaybackEvent((event) => {
      if (event.type === 'restarted') {
        dispatch({ type: 'playback-restart', at: performance.now() });
        // mpv's way of failing to open the sound, and its fallbacks. Media3
        // falls back by itself and says so (`audio-fallback`).
        if (hasMpv()) checkAudioSoon();
      }

      if (event.type === 'loaded') {
        dispatch({ type: 'file-loaded' });
        // Which file opened, and the rest of its start (filmStart.ts).
        void fileOpened(sessionRef.current.path, steps(), pending.current);
      }

      // Still handled for completeness: this fires when keep-open is off, or
      // when a file ends for another reason. `other` is us tearing down or the
      // user leaving, which must not roll on to the next episode.
      if (event.type === 'ended') {
        if (event.reason === 'eof') void atEnd();
        // `openFile` resolves as soon as the engine *accepts* the file, so a
        // file that has been deleted, renamed or sits on a share that went
        // away fails here and nowhere else — without this, a black screen
        // reading `--:-- / --:--`, indistinguishable from a hang.
        // Broken off after it had played: not a file that would not open.
        if (event.reason === 'error' && sessionRef.current.open && playedPlace.hasPlayed()) {
          console.warn(`playback broke off: ${event.detail ?? 'no reason given'}`);
          void atEnd();
        } else if (event.reason === 'error' && retriedAt.current !== null) {
          console.warn(`tried again, and it would not open: ${event.detail ?? 'no reason given'}`);
          dispatch({ type: 'still-stopped', place: retriedAt.current });
        } else if (event.reason === 'error') {
          // A disc's reason is only in mpv's log (an encrypted one, most
          // often); the wait for it is short, and its answer is dropped if
          // another file was started meanwhile.
          const failed = sessionRef.current.path;
          const { detail } = event;
          void (async () => {
            const disc = await discFailure();
            const state = disc ? 'unknown' : await fileState(failed);
            // A picture this system cannot decode, and no sound to play
            // instead: said so, not "damaged" (round 18 B's finding).
            const cannot =
              disc || state !== 'readable'
                ? null
                : await Promise.all([readOpenedTracks(openingFileId.current), readDecoders()])
                    .then(([tracks, decoders]) => {
                      // The log line a failed open leaves: what the check had to go on.
                      console.warn(
                        `open failed: ${tracks.length} tracks (${tracks.map((t) => `${t.type}:${t.codec}`).join(', ')}), ` +
                          `${decoders ? decoders.size : 'no'} decoders read`
                      );
                      return openFailedForDecoder(tracks, decoders, capabilitiesNow()?.system ?? 'The system');
                    })
                    .catch((e) => {
                      console.warn(`open failed: the check could not read: ${e}`);
                      return null;
                    });
            if (sessionRef.current.path !== failed) return;
            const message = disc
              ? discFailedMessage(disc)
              : (cannot ?? loadFailedMessage(detail, state, failed));
            dispatch({ type: 'error', message });
          })();
          // Reveal the controls and leave them up: nothing is playing, so there
          // is nothing for them to cover, and Back is the way out.
          revealOsd();
        }
      }

      if (event.type === 'paused') dispatch({ type: 'pause', value: event.value });
      if (event.type === 'waiting') dispatch({ type: 'waiting', value: event.value });
      if (event.type === 'position') {
        const { value } = event;
        if (value !== null) playedPlace.position(value);
        dispatch({ type: 'time-pos', value: value === null ? null : playedPlace.toShow(value) });
        const from = playedPlace.resumed();
        if (from !== null) dispatch({ type: 'resumed', from });
      }
      if (event.type === 'duration') dispatch({ type: 'duration', value: event.value });
      // The real end-of-playback signal while keep-open holds the last frame.
      if (event.type === 'reached-end') void atEnd();
      // A key pressed on mpv's own window (Linux): pressed on this page the
      // way the self-test presses one, so every handler here takes it as is.
      if (event.type === 'key') {
        // Let go too: mpv says each press once and never a release (mpvKeys.ts).
        for (const type of ['keydown', 'keyup']) {
          window.dispatchEvent(new KeyboardEvent(type, { key: event.key, bubbles: true }));
        }
      }
      // The mouse on mpv's own window (Linux): done again on this page, as
      // real mouse input where the picture of the page shows that point.
      if (event.type === 'mouse') handMouseEventsToPage(event.events);
      // A game controller while mpv's window is in front (Linux).
      if (event.type === 'pad') padFromEngine(event.events);
      // The engine took another way for the sound (Media3): say which.
      if (event.type === 'audio-fallback') {
        const system = capabilitiesNow()?.system ?? 'The system';
        console.warn(`audio: fell back to step ${event.step} (${event.format || 'unknown format'})`);
        setNotice(audioFallbackNotice(event.step, event.format, event.chosen, system));
      }
    }).then((fn) => {
      // Torn down before registration finished: remove it now, or it leaks
      // and keeps receiving every event with a stale closure.
      if (disposed) fn();
      else unlisten = fn;
    });

    return () => {
      disposed = true;
      checkAudio.current = null;
      unlisten?.();
    };
    // Every one of these is the same object for the player's life — refs,
    // dispatch, state setters and callbacks built from nothing that changes —
    // so this is still registered once. Anything that does change belongs in
    // `latestHandlers` instead.
  }, [lastAid, steps, dispatch, sessionRef, setNotice, revealOsd, atEnd]);

  /**
   * End-of-file detection by polling as well, for mpv.
   *
   * `eof-reached` is also observed, but observed properties are registered when
   * mpv initialises — which happens once per window. Adding one later has no
   * effect until the app restarts, and that silent dependency already cost a
   * debugging round. Polling works regardless of when this code loads; the
   * session ignores the repeats.
   *
   * Not for Media3: it says so itself, with both `reached-end` and `ended`,
   * and each poll there is a call into the app for nothing.
   */
  useEffect(() => {
    if (!hasMpv()) return;
    const id = window.setInterval(async () => {
      if (sessionRef.current.ended) return;
      if (await hasReachedEnd()) await atEnd();
    }, 1000);
    return () => window.clearInterval(id);
  }, [sessionRef, atEnd]);

  /**
   * The sound output going away mid-film: pause and say so (soundWatch.ts).
   * Read only while a film plays; paused, there is nothing to stop. Play
   * after such a pause applies the sound plan again and chooses the track
   * again, which reopens the output — on the same device if it is back, and
   * through the sound check's fallbacks if it is not.
   */
  const soundGone = useRef(false);
  /**
   * Reopen the sound with the plan just applied: the track chosen again, and
   * the fallbacks from the start, since this is a new output. After the sound
   * went away, and after a sound device is chosen in the player
   * (useSoundDevice.ts).
   */
  const reopenSound = useCallback(
    () => reopenWith(lastAid, audioFallback, checkAudio),
    [lastAid]
  );
  // A new file opens its own sound: nothing to reopen for it.
  useEffect(() => {
    soundGone.current = false;
  }, [session.seq]);
  const playing = session.open && session.frameShown && !session.paused && !session.ended;
  useEffect(() => {
    if (!playing || !hasMpv() || capabilitiesNow()?.system_output) return;
    let live = true;
    let timer = 0;
    let before: SoundSnapshot | null = null;
    let seen = '';

    if (soundGone.current) {
      soundGone.current = false;
      setNotice(null);
      void (async () => {
        await applyAudioPlan(true).catch((e) => console.warn('audio: plan not applied', e));
        await reopenSound();
        console.log('audio: sound reopened after it went away');
      })();
    }

    const read = async () => {
      const now = await readSound().catch(() => null);
      if (!live || !now) return;
      // What mpv lists, once per film and at every change: app.log then shows
      // what a receiver going off did, whether or not it paused anything.
      const list = `${now.devices?.join(', ') ?? '(not readable)'}; output ${now.ao ?? 'none'}`;
      if (list !== seen) {
        console.log(`audio: devices ${list}`);
        seen = list;
      }
      let lost = before ? soundLost(currentSoundDevice()?.mpv ?? null, before, now) : null;
      if (lost === 'output') {
        await new Promise((done) => window.setTimeout(done, SOUND_CONFIRM_MS));
        if (!live) return;
        const again = await readSound().catch(() => null);
        if (!again || again.ao) lost = null;
      }
      if (lost) {
        const device = currentSoundDevice();
        console.warn(`audio: ${lost === 'device' ? `${device?.mpv} left the list` : 'the output closed'}; paused`);
        soundGone.current = true;
        await setPaused(true).catch(() => undefined);
        setNotice(soundLostNotice(lost === 'device' ? (device?.name ?? null) : null));
        revealOsd();
        return;
      }
      before = now;
      timer = window.setTimeout(() => void read(), SOUND_WATCH_MS);
    };
    timer = window.setTimeout(() => void read(), SOUND_WATCH_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [playing, session.seq, reopenSound, setNotice, revealOsd]);

  /**
   * The file ended — once per session, whichever of the three signals said so
   * first, or because its credits were skipped.
   */
  useEffect(() => {
    if (!session.ended) return;
    void (async () => {
      const { seq, duration, stopped } = sessionRef.current;
      const { path, fileId } = targetRef.current;
      const same = () => sessionRef.current.seq === seq && sessionRef.current.ended;
      if (stopped) {
        revealOsd();
        const state = await Promise.race([
          fileState(path),
          new Promise<'unknown'>((done) => window.setTimeout(() => done('unknown'), STOP_LOOK_MS)),
        ]);
        console.warn(
          `stopped early: at ${stopped.at?.toFixed(1) ?? 'nothing played'} of ${duration?.toFixed(1)} s, ` +
            `place kept ${stopped.place.toFixed(1)}; the file is ${state}`
        );
        // A share Skrin reads itself (smb://) is not looked at: `unknown`.
        if (same()) dispatch({ type: 'stopped-why', why: state === 'readable' ? 'cut' : 'unreachable' });
        return;
      }
      const expected =
        fileId !== null && duration ? await shortRecording(fileId, duration).catch(() => null) : null;
      if (!same()) return;
      if (expected !== null) {
        console.warn(`stopped early: a recording of ${duration} s, where about ${expected} s was expected`);
        revealOsd();
        dispatch({ type: 'stopped-why', why: 'short', expected });
        return;
      }
      await latestHandlers.current.handlePlaybackEnded();
    })();
  }, [session.ended, session.seq, sessionRef, dispatch, revealOsd]);

  // Frame timing, read at playback time rather than held in the shell, so
  // changing the setting takes effect on the next episode without a restart.
  useEffect(() => {
    void getSetting(VIDEO_SYNC_KEY)
      .then((mode) => {
        videoSync.current =
          mode === 'display' ? VIDEO_SYNC_MODES.display : VIDEO_SYNC_MODES.audio;
      })
      .catch((e) => console.warn('could not read video sync mode', e));
  }, []);

  // Dropped frames: step down, only if they come (stepDown.ts). Mpv only.
  useStepDown({
    sessionRef,
    seq: session.seq,
    watching: session.open && session.frameShown,
  });

  // Seek preview pictures filled in while watching, yielding to dropped frames.
  useSeekPreviewFill({
    fileId: target.fileId,
    sessionRef,
    watching: session.open && session.frameShown,
  });

  // A picture this system cannot decode: said, rather than a black window with
  // sound (decodeCheck.ts). Asked for a few seconds after the file opens,
  // until the first picture arrives or it is clear none will. Mpv only.
  useEffect(() => {
    if (!session.open || !hasMpv()) return;
    const path = session.path;
    let live = true;
    let timer = 0;
    let left = PICTURE_CHECKS;
    const check = async () => {
      const verdict = await readPictureVerdict(path).catch(() => null);
      if (!live) return;
      if (verdict?.state === 'shown') return;
      if (verdict?.state === 'none') {
        if (verdict.gap) {
          const g = verdict.gap;
          console.warn(
            `player: this system ${g.why === 'no-decoder' ? 'has no decoder for' : 'decodes no frames of'} ${g.codec}${g.profile ? ` (${g.profile})` : ''} video`
          );
          gaps.current.picture = g;
          sayGapsRef.current();
        }
        return;
      }
      if (--left > 0) timer = window.setTimeout(() => void check(), PICTURE_CHECK_MS);
    };
    timer = window.setTimeout(() => void check(), PICTURE_CHECK_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [session.open, session.seq, session.path]);

  // The cover never outstays its purpose: if no first frame is reported in
  // time — a file with no video, an event that never comes — it goes anyway.
  useEffect(() => {
    if (session.frameShown) return;
    const id = window.setTimeout(() => dispatch({ type: 'cover-timeout' }), COVER_MAX_MS);
    return () => window.clearTimeout(id);
  }, [session.frameShown, session.seq, dispatch]);

  // Stop playback when leaving, so audio does not continue behind the UI, and
  // give the screen its own mode back however the player was left.
  useEffect(() => {
    return () => {
      giveBackEngineSoon();
      // Stopped first, so mpv has let go of the receiver's card before the
      // sound server is given it back (audioOutput.ts → holdDevice).
      void stopPlayback()
        .catch(() => undefined)
        .then(() => releaseAudioDevice());
      void restoreScreen();
      void fitWindowForPlayer('close');
    };
  }, []);

  // The screen can start or stop showing HDR under the film (displayHdr.ts).
  useEffect(() => followHdr(), []);

  // Where mpv has a window of its own, this page reaches the screen only as
  // a picture mpv draws over the video (overlay.ts), for as long as the
  // player is open, and mpv's pointer shows only while the controls do
  // (pageMouse.ts).
  useEffect(() => {
    if (!capabilitiesNow()?.mpv_video.own_window) return;
    const stopOverlay = startOverlay();
    const stopPointer = startPointerFollowingControls();
    return () => {
      stopPointer();
      stopOverlay();
    };
  }, []);

  return { reopenSound };
}
