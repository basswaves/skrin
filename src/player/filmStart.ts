/**
 * Starting a film: every step from choosing it to the film playing, in the
 * order that matters, and the steps once the player says the file is open.
 *
 * Plain code, with no React in it, so a test can run the whole start against
 * a stand-in player and check the order (filmStart.test.ts): paused before the
 * screen switches, opened at the resume point rather than opened and then
 * seeked, a start left for another film stopping before it opens, and the
 * last episode's "file opened" left alone.
 *
 * What each step does lives in its own file; `FilmStartPlayer` is the list of
 * them, and `usePlaybackEngine` hands in the real ones. A step marked "never
 * stops playback" is caught and logged here: the film plays without it.
 */
import type { PlaybackTarget, Progress } from './api';
import type { Chapter } from './engine';
import { resumePoint, resumeShare } from './resume';
import { samePath } from './session';

/** Everything the start of a film may ask of the player and the system. */
export interface FilmStartPlayer {
  // ---- before the file ----
  startEngine(): Promise<unknown>;
  storedProgress(fileId: number): Promise<Progress | null>;
  /** A video from outside the library, by its path and size. */
  storedLooseProgress(path: string): Promise<Progress | null>;
  /** The HDR hint, for the screen as it is now (displayHdr.ts). Never stops playback. */
  hintHdr(): Promise<void>;
  /** Every file opens at 1× (speed.ts). */
  resetSpeed(): Promise<void>;
  /** The system routes the sound itself (Android): the sound plan is not ours. */
  systemRoutesSound(): boolean;
  /** Through Windows, or straight to the receiver (audioOutput.ts). Never stops playback. */
  applySoundRoute(): Promise<unknown>;
  /** The delay kept for the sound device (audioDelay.ts). Never stops playback. */
  applySoundDelay(): Promise<unknown>;
  hasMpv(): boolean;
  /** This file's subtitle timing, or none (subDelay.ts). Never stops playback. */
  applySubtitleTiming(path: string): Promise<unknown>;
  /** A 3D film's left eye, or the last film's crop taken off (stereoView.ts). */
  applyStereo(fileId: number | null): Promise<unknown>;
  /** TV mode means full screen (tv.ts). Never stops playback. */
  keepTvFullscreen(): Promise<void>;
  /**
   * "Start videos in full screen", at a desk (startFullscreen.ts): full
   * screen now, so the screen is matched at the start. Never stops playback.
   */
  startFullscreen(): Promise<void>;
  isPictureFullscreen(): Promise<boolean>;
  /** On a tiling desktop, float Skrin's window over the film's (displaySwitch.ts). */
  floatWindow(): Promise<void>;
  /** Display switching is on and the picture is full screen (displaySwitch.ts). */
  mayswitch(): Promise<boolean>;
  setPaused(paused: boolean): Promise<void>;
  /**
   * Opened at `start` seconds, or at `share` of the file, or from the start.
   * With `kept`, from the start if the file is no longer of that size.
   */
  openFile(
    path: string,
    start: number | null,
    share: number | null,
    kept?: KeptPlace | null
  ): Promise<void>;
  /** Switch the screen for the film (useScreen). */
  matchScreen(): Promise<void>;

  // ---- once the file is open ----
  /**
   * Which file is open, by the path it was asked for with (null: the film
   * before still plays, or none), and where. Asked, never waited for.
   */
  nowPlaying(): Promise<{ path: string | null; position: number | null; duration: number | null }>;
  /** The session's `opened` (session.ts). */
  opened(info: {
    path: string | null;
    timePos: number | null;
    duration: number | null;
    /** Where it was asked to open. Whether it stands there, only playing shows (playedPlace.ts). */
    resumeAt: number | null;
  }): void;
  addSubtitlesBeside(path: string): Promise<void>;
  /** The title's remembered languages (useTracks). */
  applyTitleLanguages(): Promise<void>;
  /** Frame timing, as set now. mpv only. Never stops playback. */
  applyVideoSync(): Promise<void>;
  /** The steps this graphics card needed before (stepDown.ts). mpv only; never throws. */
  applyRememberedStepDown(): Promise<void>;
  readChapters(): Promise<Chapter[]>;
  setChapters(chapters: Chapter[]): void;
}

/** A place kept by path goes with the film (`Progress.kept_size`). */
export interface KeptPlace {
  size: number;
  /** The file is another one now: told before it is loaded, from the start. */
  onChanged: () => void;
}

/** What `startFilm` needs to know of the film. */
export type FilmToStart = Pick<
  PlaybackTarget,
  'path' | 'fileId' | 'fromStart' | 'resumeByPath' | 'resumeAt' | 'startPaused'
>;

/**
 * The resume point handed to the player with the load, kept until the file
 * opens. One per player; `startFilm` fills it, `fileOpened`
 * reads and empties it.
 */
export interface PendingResume {
  seek: number | null;
  /** Or, when only that is known, the share of the file (resumeShare). */
  share: number | null;
}

export function noPendingResume(): PendingResume {
  return { seek: null, share: null };
}

/**
 * Everything up to the film playing. `stillWanted` turns false when another
 * film was chosen meanwhile; the start then stops before going further.
 * Throws what a step that must succeed threw.
 */
export async function startFilm(
  target: FilmToStart,
  player: FilmStartPlayer,
  pending: PendingResume,
  stillWanted: () => boolean
): Promise<void> {
  await player.startEngine();
  if (!stillWanted()) return;

  pending.seek = null;
  pending.share = null;
  let kept: KeptPlace | null = null;

  // Decide the resume point *before* loading, and hand it to the player as
  // part of the load. It used to be applied as a seek once `file-loaded`
  // arrived — seeking straight after loadfile fails, since nothing is open
  // yet — which meant every resumed episode first played its opening frame
  // and sound, then jumped. `mpv.log` showed each one restarting at 0.000 and
  // again at the resume point.
  //
  // "Play from start" skips it; the stored position is overwritten as soon
  // as this playback saves its own.
  if (target.resumeAt != null) {
    pending.seek = target.resumeAt;
  } else if (!target.fromStart && (target.fileId !== null || target.resumeByPath)) {
    const stored =
      target.fileId !== null
        ? await player.storedProgress(target.fileId)
        : await player.storedLooseProgress(target.path).catch(() => null);
    pending.seek = resumePoint(stored);
    pending.share = resumeShare(stored);
    if (stored?.kept_size !== undefined && pending.seek !== null) {
      kept = {
        size: stored.kept_size,
        // A slow drive can answer after the next film was chosen: `pending` is that one's then.
        onChanged: () => {
          if (stillWanted()) pending.seek = null;
        },
      };
    }
  }

  // Before the file, so its first frame is already rendered for the screen
  // as it is now — see displayHdr.ts. The hint just stays as it was.
  await player.hintHdr().catch((e) => console.warn('display: hint not applied', e));
  if (!stillWanted()) return;
  // Likewise the sound: through Windows, or straight to the receiver with
  // whatever it takes passed through untouched. Where the system routes the
  // sound itself (Android), it is not ours. Every file opens at 1×: the speed
  // is not remembered, and mpv would otherwise keep it.
  await player.resetSpeed();
  if (!player.systemRoutesSound()) {
    await player.applySoundRoute().catch((e) => console.warn('audio: plan not applied', e));
    await player.applySoundDelay().catch((e) => console.warn('audio: delay not applied', e));
  }
  // The subtitle timing kept for this file, or none: mpv keeps the last
  // file's otherwise.
  if (player.hasMpv()) {
    await player
      .applySubtitleTiming(target.path)
      .catch((e) => console.warn('subtitles: timing not applied', e));
    await player.applyStereo(target.fileId);
  }
  if (!stillWanted()) return;

  // TV mode means full screen, and display switching acts only there: put it
  // back if anything took it away.
  await player.keepTvFullscreen().catch(() => undefined);
  if (!stillWanted()) return;
  // At a desk with "Start videos in full screen" on (GitHub #42): full screen
  // before anything asks whether it is, so the screen switch below happens
  // at the start, as in TV mode, instead of waiting for F.
  await player
    .startFullscreen()
    .catch((e) => console.warn('player: could not start full screen', e));
  if (!stillWanted()) return;

  // On a tiling desktop Skrin's window would be squeezed beside the film's,
  // and the controls drawn from it with it.
  if (await player.isPictureFullscreen().catch(() => false)) await player.floatWindow();
  if (!stillWanted()) return;

  // With display switching on and the picture full screen, the film opens
  // paused and waits for the screen — see displaySwitch.ts.
  const hold = await player.mayswitch().catch(() => false);
  if (!stillWanted()) return;
  if (hold) await player.setPaused(true);
  if (!stillWanted()) return;
  await player.openFile(target.path, pending.seek, pending.share, kept);
  if (!stillWanted()) return;
  if (hold) {
    await player.matchScreen();
    if (!stillWanted()) return;
  }
  await player.setPaused(target.startPaused === true);
}

/**
 * The player said a file is open (after the session's `file-loaded`).
 * `wanted` is the path the session is waiting for.
 */
export async function fileOpened(
  wanted: string,
  player: FilmStartPlayer,
  pending: PendingResume
): Promise<void> {
  /*
   * Take the position and duration by asking, rather than waiting to be told:
   * pushes keep arriving while this runs, and `duration` may only be pushed
   * once per file. And ask which file is open — a `file-loaded` from the
   * outgoing episode can land just after the new one's reset, and taking its
   * position as the new episode's is the bug GOTCHAS describes at length.
   * The path is the one that was asked for, never mpv's own (openedFile.ts).
   */
  const now = await player.nowPlaying().catch((e: unknown) => {
    // Not knowing is no reason to leave a film that plays without its times.
    console.warn('could not read position after load', e);
    return null;
  });
  if (now && (now.path === null || !samePath(now.path, wanted))) {
    console.warn(`file-loaded for ${now.path ?? 'the film before'}, not ${wanted}: left alone`);
    return;
  }
  const open = now?.path ?? null;
  const pos = now?.position ?? null;
  // The resume point went with the load, by the second or as a share of the
  // file. Not taken from the position: Media3 says the place it was asked for
  // before it has been there, and mpv the end of a file that stops before it.
  const shareAt = pending.share !== null && now?.duration ? pending.share * now.duration : null;
  const resumeAt = pending.seek ?? shareAt;
  pending.seek = null;
  pending.share = null;
  // Open *before* the rest, not after. Everything below is per-file polish —
  // track languages, frame timing, chapters — and any one of them throwing
  // must not leave the file unable to offer a Skip button.
  player.opened({ path: open, timePos: pos, duration: now?.duration ?? null, resumeAt });

  // Before the remembered languages choose: they choose among these too.
  if (open) await player.addSubtitlesBeside(open);
  await player.applyTitleLanguages();

  // Applied per file rather than once at init, so changing it in Settings
  // takes effect on the next thing played. mpv's own setting: another engine
  // times frames its own way.
  if (player.hasMpv()) {
    await player.applyVideoSync().catch((e) => console.warn('could not set video-sync', e));
    await player.applyRememberedStepDown();
  }

  // Chapters only exist once a file is open, and they are one of the sources
  // a credits marker can come from.
  player.setChapters(await player.readChapters());
}
