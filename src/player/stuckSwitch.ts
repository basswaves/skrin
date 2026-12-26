/**
 * mpv can stop for good on a change of sound track: it goes to fetch the new
 * track from where the film is, waits for that data (`paused-for-cache`), and
 * the reader never fetches it. The picture stands still until something seeks.
 * With mpv 0.37 (Ubuntu 24.04's) a few changes in a hundred, whether
 * the person chose the track or Skrin did when the sound output would not open;
 * not seen with the mpv Skrin ships for Windows (0.42).
 *
 * mpv says the same in this state as when it waits for a slow drive, so the
 * sign is the time: held, and not moved, from one look to the next. The cure is
 * a seek to where the film already is, once per change: harmless to a drive
 * that is only slow.
 */

/** Between two looks. A change that goes well is over long before the first. */
export const LOOK_EVERY_MS = 400;
/** Looks after a change; the stop comes within the first half second. */
const LOOKS = 5;

export interface Film {
  /** Held for data? */
  held(): Promise<boolean | null>;
  position(): Promise<number | null>;
  /** Seek to where the film is. */
  nudge(): Promise<void>;
  wait(ms: number): Promise<void>;
}

/** Watch the film after a change of sound track; true when it had to be freed. */
export async function freeStuckSwitch(film: Film): Promise<boolean> {
  let stoodAt: number | null = null;
  for (let i = 0; i < LOOKS; i++) {
    await film.wait(LOOK_EVERY_MS);
    const at = (await film.held()) === true ? await film.position() : null;
    if (at !== null && at === stoodAt) {
      await film.nudge();
      return true;
    }
    stoodAt = at;
  }
  return false;
}

/**
 * The other way a change of sound track goes wrong: the picture runs on, and
 * the sound stays away until everything read ahead has played, up to minutes.
 * mpv goes back in the file for the new track's packets, but in a film with two
 * Dolby Vision layers (profile 7) it cannot ("can't issue refresh seek", mpv
 * issue 18869), so it takes them from where it had read to. Its cache says so:
 * the next sound packet waits far ahead of the picture. A sound track that has
 * ended, or an output that would not open, has no packet waiting.
 *
 * The cure is a seek to where the film is, with the read-ahead thrown away.
 * It must be an absolute one: a relative seek then jumped back 80 s. It acts on
 * that silence only, so it is idle once mpv mends this itself.
 */

/** Between two looks at the sound. */
export const SOUND_LOOK_MS = 200;
/** And while the film stands still: a pause can last all evening. */
const SOUND_LOOK_STILL_MS = 1000;
/** The picture has run this long with no sound: an ordinary change is long done. */
export const SILENT_MS = 2000;
/** A packet no further ahead than this comes sooner by itself than by a seek. */
const WAITS_AHEAD_SECS = 2;
/** The read-ahead was still there this long after the seek: once more. */
const SEEK_AGAIN_MS = 400;
/** The read-ahead is allowed again after this, sound or no sound. */
export const LINE_UP_MS = 10_000;

export interface SoundLook {
  /** Not paused, not waiting for data. */
  running: boolean;
  position: number | null;
  /** The time of the sound being played; null when none is. */
  sound: number | null;
  /** Its packets are lost in the read-ahead (`soundAstray`). */
  astray: boolean;
  /** A sound output is open. */
  output: boolean;
}

export interface SoundFilm {
  /** Still the same film, with no sound track chosen since. Known without asking mpv. */
  still(): boolean;
  /** Jumps the person has asked for so far. */
  jumps(): number;
  look(): Promise<SoundLook>;
  /** mpv has the setting, and it stands as Skrin leaves it. */
  canLineUp(): Promise<boolean>;
  /** Whether a seek may use what is read ahead (`demuxer-seekable-cache`). */
  setReadAhead(use: boolean): Promise<void>;
  /** To this second exactly, from the start of the film. */
  seekTo(seconds: number): Promise<void>;
  wait(ms: number): Promise<void>;
  now(): number;
}

/**
 * Whether the sound is lost in the read-ahead, from mpv's `demuxer-cache-state`:
 * the next packet waits far ahead of the picture. With the film read to its end
 * mpv lists no sound at all, as for a track that is over; `sure` is then what
 * the caller knows besides. False where mpv does not say.
 */
export function soundAstray(cacheState: string | null, position: number | null, sure: boolean): boolean {
  let state: { eof?: unknown; 'ts-per-stream'?: unknown } | null;
  try {
    state = JSON.parse(cacheState ?? 'null');
  } catch {
    return false;
  }
  const streams = state?.['ts-per-stream'];
  if (position === null || !Array.isArray(streams)) return false;
  const audio = (streams as { type?: unknown; 'reader-pts'?: unknown }[]).find((s) => s?.type === 'audio');
  if (!audio) return state?.eof === true && sure;
  const next = audio['reader-pts'];
  return typeof next === 'number' && next - position >= WAITS_AHEAD_SECS;
}

/** Watch the sound after a change of track; true when it had to be lined up. */
export async function bringSoundBack(film: SoundFilm): Promise<boolean> {
  /** Since when the picture has run on in silence. */
  let since: number | null = null;
  let last: { at: number; position: number; jumps: number } | null = null;
  let heard = 0;
  let pace = SOUND_LOOK_MS;
  for (;;) {
    await film.wait(pace);
    if (!film.still()) return false;
    const at = film.now();
    const look = await film.look();
    if (!film.still()) return false;
    pace = look.running ? SOUND_LOOK_MS : SOUND_LOOK_STILL_MS;
    if (look.sound !== null) {
      // Twice: the first can be the old track's last word.
      if (++heard === 2) return false;
      since = last = null;
      continue;
    }
    heard = 0;
    const jumps = film.jumps();
    if (!look.running || look.position === null) {
      since = last = null;
      continue;
    }
    // A film that opens, or a jump, moves the position without playing.
    const played =
      last !== null &&
      last.jumps === jumps &&
      look.position > last.position &&
      look.position - last.position < 5;
    since = played ? (since ?? last?.at ?? at) : null;
    last = { at, position: look.position, jumps };
    if (since === null || at - since < SILENT_MS) continue;
    if (!look.output || !look.astray) return false;
    return lineUp(film, jumps);
  }
}

async function lineUp(film: SoundFilm, jumps: number): Promise<boolean> {
  if (!(await film.canLineUp()) || !film.still()) return false;
  try {
    await film.setReadAhead(false);
    // Read last, so the film goes back by no more than the way to mpv.
    const { running, position } = await film.look();
    if (!running || position === null || !film.still() || film.jumps() !== jumps) return false;
    await film.seekTo(position);
    const sought = film.now();
    let again = false;
    while (film.still() && film.now() - sought < LINE_UP_MS) {
      await film.wait(SOUND_LOOK_MS);
      if (!film.still()) break;
      const look = await film.look();
      if (look.sound !== null) break;
      // With nothing left to read mpv's reader sleeps, and the first seek only
      // wakes it: it was answered from the read-ahead, and the next will not be.
      if (again || !look.astray || !look.running || look.position === null) continue;
      if (film.now() - sought < SEEK_AGAIN_MS) continue;
      if (!film.still() || film.jumps() !== jumps) break;
      again = true;
      await film.seekTo(look.position);
    }
    return true;
  } finally {
    // Left off, the next film would have no quick skips back.
    await film.setReadAhead(true);
  }
}
