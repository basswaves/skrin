/**
 * How far the open film has really played, and whether its end is the film's.
 *
 * A half-copied file, or a drive that goes away, ends in the engine exactly as
 * a finished film does: mpv says `eof-reached`, Media3 "ended". Only the
 * position tells them apart, and it cannot be taken as it comes. Opened at a
 * place beyond the cut, mpv answers in one of two ways (docs/GOTCHAS.md): where
 * the file stops, or for an MP4 the film's whole length, with nothing played.
 * Neither is where the person was, so neither may be kept as their place.
 * Media3 has a third: a Matroska file whose index was in the missing part
 * cannot be opened at a place at all, and starts from the beginning. The old
 * place is then kept until the film gets there again.
 *
 * Plain code with no engine in it, so a test can drive the order of things.
 */

/** As playback.rs `COMPLETE_FRACTION`: from here on, the film is seen. */
const COMPLETE_FRACTION = 0.94;
/** Credits that start before this share of the film are a marker problem, not its end (`is_complete`). */
const CREDITS_FROM = 0.5;
/** This near the end is the end, whatever share of a short clip it is. */
const NEAR_END_SECS = 5;
/** Two reports in a row this close are the film playing, not a jump. */
const PLAYED_STEP_SECS = 5;
/** A film opened at its place plays from there, or a keyframe before it; further back, it did not take the place. */
const RESUMED_NEAR_SECS = 15;
/** Or a little past it, where the place was a share of a length; further on, it stands at the end. */
const RESUMED_PAST_SECS = 30;

export interface PlayedPlace {
  /** A film opened, at a resume point or from the start. */
  opened(start: number | null): void;
  /** The person asked for another place: what is reported from now on is theirs. */
  asked(): void;
  position(value: number): void;
  /** The last place the film reached by playing; the resume point until it has. */
  place(): number;
  /** Whether anything has played since it opened. */
  hasPlayed(): boolean;
  /**
   * Opened at a resume point, and nothing has played yet: the position is the
   * place asked for, not a place reached, so nothing there is to be offered.
   */
  waiting(): boolean;
  /** What to keep as the place, for the position on screen. */
  toKeep(shown: number): number;
  /**
   * The resume point, once: when the film is found to play from there. Null
   * while that is not known, and for good when it plays from elsewhere.
   */
  resumed(): number | null;
  /** The position to show: an end the engine stands at with nothing played is not one. */
  toShow(value: number): number;
}

export function createPlayedPlace(): PlayedPlace {
  let place = 0;
  let last: number | null = null;
  let played = false;
  /** Opened at a resume point that nothing has yet played from. */
  let unproven = false;
  /** It started over by itself instead: the resume point stays until it is reached. */
  let behind = false;
  /** The resume point it plays from, until it has been said. */
  let from: number | null = null;
  return {
    opened(start) {
      place = start ?? 0;
      last = null;
      played = false;
      unproven = start !== null && start > 0;
      behind = false;
      from = null;
    },
    asked() {
      unproven = false;
      last = null;
    },
    position(value) {
      if (last !== null && value > last && value - last < PLAYED_STEP_SECS) {
        if (unproven && !played) {
          behind = value < place - RESUMED_NEAR_SECS;
          // Half of a place near the start: the start itself is not near it.
          const near = value >= place - Math.min(RESUMED_NEAR_SECS, place / 2);
          if (near && value <= place + RESUMED_PAST_SECS) from = place;
        }
        played = true;
        if (!unproven || !behind || value >= place) {
          place = value;
          unproven = false;
        }
      }
      last = value;
    },
    place: () => place,
    hasPlayed: () => played,
    waiting: () => unproven && !played,
    toKeep: (shown) => (unproven ? place : shown),
    resumed() {
      const said = from;
      from = null;
      return said;
    },
    toShow: (value) => (unproven && !played && value > place + RESUMED_PAST_SECS ? place : value),
  };
}

/** The player's own; there is one player. */
export const playedPlace = createPlayedPlace();

/**
 * As playback.rs `is_complete`: whether a save at this place marks the film as
 * watched. `creditsStart` is where known credits begin, never the guess.
 */
function countsAsSeen(position: number, duration: number, creditsStart: number | null): boolean {
  return (
    position >= duration * COMPLETE_FRACTION ||
    (creditsStart !== null && creditsStart >= duration * CREDITS_FROM && position >= creditsStart)
  );
}

/**
 * The place to save. After a jump the engine gives the place asked for until
 * the picture is there, and in the missing part of a half-copied file, or with
 * a drive that stalls, it never is. The tick a save sets is not taken back, so
 * only what has played may set it: until then the place from before the jump
 * stands. At the film's own end (`earlyEnd`) the engine was asked, and is right.
 */
export function placeToSave(
  now: { shown: number; duration: number | null; over: boolean },
  creditsStart: number | null,
  watch: PlayedPlace
): number {
  const place = watch.toKeep(now.shown);
  const { duration, over } = now;
  if (over || !duration || duration <= 0 || !countsAsSeen(place, duration, creditsStart)) return place;
  return place - watch.place() < PLAYED_STEP_SECS ? place : watch.place();
}

/** A film that stopped before its end. */
export interface EarlyEnd {
  /** Where the engine is standing now: going back from here is not the end any more. */
  from: number;
  /** Where the file stops; null when nothing could be played from the resume point. */
  at: number | null;
  /** The person's place, which is kept. */
  place: number;
}

/**
 * What the engine's "end" was: null for the film's own end, else where it
 * stopped. `creditsStart` is where known credits begin (never the guess),
 * which counts as seen here as it does when the place is saved. Without a
 * length there is nothing to hold the position against.
 *
 * `position` is the engine's answer, null when it gave none. `shown` is what is
 * on screen, which after a jump is the place asked for: it says where the
 * player stands, never how far the film got (that is what has played).
 */
export function earlyEnd(
  now: { position: number | null; shown: number | null; duration: number | null },
  creditsStart: number | null,
  watch: PlayedPlace
): EarlyEnd | null {
  const { position, shown, duration } = now;
  const stands = position ?? shown;
  if (stands === null || !duration || duration <= 0) return null;
  const reached = position === null ? watch.place() : watch.toKeep(position);
  const nothingPlayed = position === null ? !watch.hasPlayed() : reached !== position;
  const seen =
    countsAsSeen(reached, duration, creditsStart) || duration - reached <= NEAR_END_SECS;
  if (seen) return null;
  return { from: stands, at: nothingPlayed ? null : reached, place: watch.place() };
}

/** Why it stopped, as far as a look at the file can tell. */
export type StopReason =
  /** The file is there and can be read: its contents stop. */
  | 'cut'
  /** The file cannot be read now. */
  | 'unreachable'
  /** A recording whose length is under half of what the film should be. */
  | 'short';
