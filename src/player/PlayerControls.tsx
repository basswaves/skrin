/**
 * The bar along the bottom of the player: the position and the seek bar, and
 * under them the buttons. It draws and reports; what each control does is the
 * player's (Player.tsx), passed in.
 */
import { memo, useEffect, useState, type CSSProperties } from 'react';
import FocusButton from '../ui/FocusButton';
import FocusGroup from '../ui/FocusGroup';
import { formatTime } from '../ui/format';
import { setShortcutsOpen } from '../ui/shortcutsState';
import type { Steps } from './useNeighbours';
import type { Chapter } from './engine';
import { chapterAt, chapterName } from './chapters';
import { PLAYER_CHAPTERS_KEY, PLAYER_EPISODES_KEY, PLAYER_PLAY_KEY, PLAYER_TRACKS_KEY } from './focusKeys';
import {
  BackTenIcon,
  ChaptersIcon,
  EpisodesIcon,
  FrameBackIcon,
  FrameForwardIcon,
  ForwardTenIcon,
  FullscreenIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PreviousIcon,
  SubtitlesIcon,
} from './icons';
import SeekBar from './SeekBar';
import SeekPreviewPicture from './SeekPreviewPicture';
import VolumeControl from './VolumeControl';
import { atNormal, speedLabel } from './speed';
import type { FrameDir } from './frameStep';

interface Props {
  /**
   * Whether the bar is showing. While it is not, a change of position is not
   * drawn: the bar has faded out, and the film ticking over would re-render
   * every button under it for nothing.
   */
  visible: boolean;
  timePos: number | null;
  /** The bar is being steered (keys, a remote, a drag): `timePos` is the target. */
  scrubbing: boolean;
  /** The library file playing, for its seek preview pictures; null outside the library. */
  fileId: number | null;
  /** Where the part loaded ahead of the play head ends (seconds), as the player reports it. */
  loadedTo: number | null;
  duration: number | null;
  paused: boolean;
  /**
   * The episodes either side, or for a video outside the library the files
   * beside it; a button is drawn only for one that exists.
   */
  steps: Steps;
  showTracks: boolean;
  /** Playback speed (speed.ts): said after the time while it is not 1×. */
  speed: number;
  /**
   * The file's chapters. Two or more: the Chapters button shows, the bar marks
   * where each starts, and a seek names the chapter it lands in.
   */
  chapters: Chapter[];
  showChapters: boolean;
  /** An episode of a show plays: the Episodes button shows (EpisodePanel.tsx). */
  hasEpisodes: boolean;
  showEpisodes: boolean;
  volume: number;
  /** The top of the volume: 200 where the sound can be boosted, else 100. */
  volumeMax: number;
  muted: boolean;
  /** Sound bitstreamed to a receiver: the volume here would do nothing. */
  receiver: boolean;
  /** TV mode: the window is always full screen, so there is no button for it. */
  tv: boolean;
  /** Left/Right on the seek bar steer the seek; letting go sends it. */
  onScrub: (dir: 1 | -1, repeat: boolean) => void;
  onScrubRelease: () => void;
  /** OK on the seek bar. */
  onSeekBarEnter: () => void;
  /** A mouse dragging the bar: pressed, moved to a time, let go at one. */
  onDragStart: () => void;
  onDrag: (seconds: number) => void;
  onDragEnd: (seconds: number | null) => void;
  onSeekBy: (seconds: number) => void;
  onTogglePause: () => void;
  /** Audio & subtitles: opens the track panel, or closes it. */
  onTracks: () => void;
  /** Chapters: opens the chapter list, or closes it. */
  onChapters: () => void;
  /** Episodes: opens the season's list, or closes it. */
  onEpisodes: () => void;
  onVolumeChange: (delta: number) => void;
  onVolumeSet: (level: number, save: boolean) => void;
  onToggleMute: () => void;
  onFullscreen: () => void;
  /**
   * One frame back or on (frameStep.ts), from the two buttons shown while
   * paused; null where frames cannot be stepped (Android).
   */
  onFrameStep: ((dir: FrameDir) => void) | null;
}

/**
 * How long the film must be playing before the frame buttons go. A step
 * itself may pass through playing for a frame (mpv's `frame-step` plays one
 * frame, then pauses): the buttons, and the ring on one, must stay put.
 */
const FRAMES_LINGER_MS = 400;

/** The frame buttons show while paused, and stay through a step's moment of play. */
function useFramesShown(paused: boolean): boolean {
  /** Played on for longer than a step's moment since last paused. */
  const [gone, setGone] = useState(!paused);
  const [was, setWas] = useState(paused);
  if (was !== paused) {
    setWas(paused);
    if (paused) setGone(false);
  }
  useEffect(() => {
    if (paused) return;
    const id = window.setTimeout(() => setGone(true), FRAMES_LINGER_MS);
    return () => window.clearTimeout(id);
  }, [paused]);
  return paused || !gone;
}

function PlayerControls({
  timePos,
  scrubbing,
  fileId,
  loadedTo,
  duration,
  paused,
  steps,
  showTracks,
  speed,
  chapters,
  showChapters,
  hasEpisodes,
  showEpisodes,
  volume,
  volumeMax,
  muted,
  receiver,
  tv,
  onScrub,
  onScrubRelease,
  onSeekBarEnter,
  onDragStart,
  onDrag,
  onDragEnd,
  onSeekBy,
  onTogglePause,
  onTracks,
  onChapters,
  onEpisodes,
  onVolumeChange,
  onVolumeSet,
  onToggleMute,
  onFullscreen,
  onFrameStep,
  visible,
}: Props) {
  const framesShown = useFramesShown(paused) && onFrameStep !== null;
  const progress = duration && timePos !== null ? (timePos / duration) * 100 : 0;
  // The loaded band runs from the play head to here (ui.css, .player-seek).
  const loaded = duration && loadedTo !== null ? Math.min(100, (loadedTo / duration) * 100) : progress;
  /** Where the mouse is over the bar, in seconds; null when it is not. */
  const [hoverAt, setHoverAt] = useState<number | null>(null);
  // A seek being steered (keys, a remote, a drag) shows its target; else the
  // mouse's point, while the bar can be seen — a pointer left resting on it
  // when the bar faded is not a point any more.
  const previewAt = scrubbing ? timePos : visible ? hoverAt : null;
  const hasChapters = chapters.length >= 2;
  // The chapter the seek lands in, or the pointer is over: before the first
  // chapter starts there is none to name.
  const previewChapter = hasChapters && previewAt !== null ? chapterAt(chapters, previewAt) : -1;
  const pointAt = (e: { clientX: number; currentTarget: HTMLElement }) => {
    if (!duration) return;
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    setHoverAt(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * duration);
  };

  return (
    <div className="player-controls">
      <div className="player-seek-row">
        <span className="player-time">{formatTime(timePos)}</span>
        <SeekBar
          progress={progress}
          onScrub={onScrub}
          onRelease={onScrubRelease}
          onEnter={onSeekBarEnter}
        >
          <SeekPreviewPicture
            fileId={fileId}
            at={previewAt}
            duration={duration}
            chapter={previewChapter >= 0 ? chapterName(chapters[previewChapter], previewChapter) : null}
          />
          {/* Where each chapter after the first starts (a mark at 0:00 says
              nothing). Drawn under the slider, never taking the mouse. */}
          {hasChapters && duration ? (
            <div className="seek-chapter-marks" aria-hidden="true">
              {chapters.map((c, i) =>
                c.time > 0.5 && c.time < duration ? (
                  <span
                    key={i}
                    className="seek-chapter-mark"
                    style={{ '--at': `${(c.time / duration) * 100}%` } as CSSProperties}
                  />
                ) : null
              )}
            </div>
          ) : null}
          <input
            className="player-seek"
            type="range"
            min={0}
            max={100}
            step={0.05}
            value={progress}
            style={
              { '--played': `${progress}%`, '--loaded': `${Math.max(progress, loaded)}%` } as CSSProperties
            }
            data-loaded={loadedTo === null ? undefined : Math.round(loaded * 10) / 10}
            tabIndex={-1}
            onMouseMove={pointAt}
            onMouseLeave={() => setHoverAt(null)}
            onMouseDown={onDragStart}
            onChange={(e) => {
              const pct = Number(e.target.value);
              if (duration) onDrag((pct / 100) * duration);
            }}
            onMouseUp={(e) => {
              const input = e.target as HTMLInputElement;
              const pct = Number(input.value);
              onDragEnd(duration ? (pct / 100) * duration : null);
              // Keep the browser's own arrow-key handling off the slider, or
              // the next Left would move it *and* seek.
              input.blur();
            }}
          />
        </SeekBar>
        <span className="player-time">{formatTime(duration)}</span>
        {/* Words, not a control: the panel and the keys change it. */}
        {!atNormal(speed) && (
          <span className="player-speed" title="Playback speed">
            {speedLabel(speed)}
          </span>
        )}
      </div>

      {/* Three groups: help at the left, the transport in the middle where the
          eye goes, and the settings of the moment at the right. Icons rather
          than words for the transport, as on every player; each carries its
          name for a screen reader and a tooltip for the mouse. Stats is not
          here any more — it is a diagnostic, on `i` and in the key list, not
          something to walk past on the way to the subtitles. */}
      {/* One row on the focus engine: Left and Right along it, Up to the bar,
          arriving on Play/Pause. */}
      <FocusGroup kind="row" className="player-buttons" current={PLAYER_PLAY_KEY}>
        <div className="player-group player-group-left">
          <FocusButton
            className="icon-button"
            label="Keyboard and remote controls"
            title="Keyboard and remote controls (?)"
            onSelect={() => setShortcutsOpen(true)}
          >
            <span className="help-glyph">?</span>
          </FocusButton>
        </div>
        <div className="player-group player-group-centre">
          {/* Rendered only where there genuinely is a neighbour, so these
              never appear on a film or at the ends of a run or a folder. */}
          {steps.prev && (
            <FocusButton
              className="icon-button"
              label={`Previous ${steps.prev.kind}: ${steps.prev.name}`}
              title={`Previous: ${steps.prev.name} (P)`}
              onSelect={steps.prev.play}
            >
              <PreviousIcon />
            </FocusButton>
          )}
          <FocusButton
            className="icon-button"
            label="Back 10 seconds"
            title="Back 10 seconds (←)"
            onSelect={() => onSeekBy(-10)}
          >
            <BackTenIcon />
          </FocusButton>
          {/* Only while paused (round 18 A): stepping is for a still picture.
              A step from playing (the keys) pauses first, as mpv does. */}
          {framesShown && (
            <FocusButton
              className="icon-button frame-button"
              label="Back one frame"
              title="Back one frame (,)"
              onSelect={() => onFrameStep?.(-1)}
            >
              <FrameBackIcon />
            </FocusButton>
          )}
          <FocusButton
            focusKey={PLAYER_PLAY_KEY}
            className="icon-button play-button"
            label={paused ? 'Play' : 'Pause'}
            title={paused ? 'Play (OK / Space)' : 'Pause (OK / Space)'}
            onSelect={onTogglePause}
          >
            {paused ? <PlayIcon /> : <PauseIcon />}
          </FocusButton>
          {framesShown && (
            <FocusButton
              className="icon-button frame-button"
              label="Forward one frame"
              title="Forward one frame (.)"
              onSelect={() => onFrameStep?.(1)}
            >
              <FrameForwardIcon />
            </FocusButton>
          )}
          <FocusButton
            className="icon-button"
            label="Forward 10 seconds"
            title="Forward 10 seconds (→)"
            onSelect={() => onSeekBy(10)}
          >
            <ForwardTenIcon />
          </FocusButton>
          {steps.next && (
            <FocusButton
              className="icon-button"
              label={`Next ${steps.next.kind}: ${steps.next.name}`}
              title={`Next: ${steps.next.name} (N)`}
              onSelect={steps.next.play}
            >
              <NextIcon />
            </FocusButton>
          )}
        </div>
        <div className="player-group player-group-right">
          {hasEpisodes && (
            <FocusButton
              focusKey={PLAYER_EPISODES_KEY}
              className={`labelled-button ${showEpisodes ? 'active' : ''}`}
              onSelect={onEpisodes}
            >
              <EpisodesIcon />
              <span>Episodes</span>
            </FocusButton>
          )}
          {hasChapters && (
            <FocusButton
              focusKey={PLAYER_CHAPTERS_KEY}
              className={`labelled-button ${showChapters ? 'active' : ''}`}
              onSelect={onChapters}
            >
              <ChaptersIcon />
              <span>Chapters</span>
            </FocusButton>
          )}
          <FocusButton
            focusKey={PLAYER_TRACKS_KEY}
            className={`labelled-button ${showTracks ? 'active' : ''}`}
            onSelect={onTracks}
          >
            <SubtitlesIcon />
            <span>Audio &amp; subtitles</span>
          </FocusButton>
          <VolumeControl
            level={volume}
            max={volumeMax}
            muted={muted}
            receiver={receiver}
            onChange={onVolumeChange}
            onSet={onVolumeSet}
            onToggleMute={onToggleMute}
          />
          {!tv && (
            <FocusButton
              className="icon-button"
              label="Fullscreen"
              title="Fullscreen (F)"
              onSelect={onFullscreen}
            >
              <FullscreenIcon />
            </FocusButton>
          )}
        </div>
      </FocusGroup>
    </div>
  );
}

/**
 * Re-drawn when anything but the position changes, and when the position
 * changes while the bar can be seen. Coming back into view changes `visible`,
 * so it is always drawn at the current position before it can be seen.
 */
export default memo(PlayerControls, (prev, next) =>
  (Object.keys(next) as (keyof Props)[]).every(
    (key) => (key === 'timePos' && !next.visible) || Object.is(prev[key], next[key])
  )
);
