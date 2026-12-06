/**
 * The stats panel's Sound objects tab, the part without a screen: which films
 * have it, when to read the next stretch, and which moment to draw. Read by
 * `sound_objects` (sound_objects.rs) a few seconds ahead of the playhead, only
 * while the tab is open (notes: OBJECT-AUDIO.md, step B).
 */
import { invoke } from '@tauri-apps/api/core';

/** One object: x (-1 left … 1 right), y (-1 back … 1 front), z (0 … 1 up), gain in dB; null while silent. */
export type ObjectPos = [number, number, number, number] | null;

export interface Moment {
  t: number;
  p: ObjectPos[];
  /** Per bed channel (`bedChannels`): sounding now. */
  b?: boolean[];
}

/** A fixed bed channel: its name (L, C, LFE…) and its place in the room. */
export interface BedChannel {
  name: string;
  at: [number, number, number];
}

export interface ObjectWindow {
  from: number;
  to: number;
  objects: number;
  beds: number;
  bedChannels: BedChannel[];
  moments: Moment[];
  /** What the track is, read from it ("DTS:X 7.1.4 (DTS-HD MA)", "Auro-3D 11.1, carried in 7.1 PCM"); null for Dolby. */
  format?: string | null;
  /** DTS:X's alternate profiles: channel identities from harletty's corpus, not a published layout. */
  experimental?: boolean;
}

/** How much is read at once, and how close to its end the playhead gets before the next. */
export const WINDOW_SECONDS = 10;
export const REFILL_BEFORE = 4;

/** Whether the stretch in hand no longer covers the playhead well enough. */
export function needsRead(have: ObjectWindow | null, t: number): boolean {
  if (!have) return true;
  return t < have.from - 0.5 || t > have.to - REFILL_BEFORE;
}

/** The last moment at or before `t` (moments are in time order); null before the first. */
export function momentAt(moments: Moment[], t: number): Moment | null {
  let lo = 0;
  let hi = moments.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (moments[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo === 0 ? null : moments[lo - 1];
}

/**
 * Larger or smaller, asked from outside the tab: its number key pressed again
 * while it is open (usePanels.ts), so a keyboard or remote reaches it with
 * the panel beside the film, where arrows belong to the player.
 */
export const OBJECTS_SIZE_EVENT = 'skrin-objects-size';

/** The room's height against its width and depth (both 2): a home cinema's proportions. */
export const ROOM_HEIGHT = 0.9;

export interface Projected {
  /** On the drawing, 0..w across and 0..h down. */
  x: number;
  y: number;
  /** How near: 1 at the room's middle, larger nearer the eye. */
  scale: number;
  /** Distance from the eye, for drawing far things first. */
  depth: number;
}

/**
 * A point of the room (x -1 left … 1 right, y -1 back … 1 front, z 0 floor …
 * 1 ceiling) as seen by an eye behind and above the seat, a little to the
 * right, looking at the screen: a plain perspective projection onto a w × h
 * drawing. The same on every system; no 3D graphics needed.
 */
export function project(x: number, y: number, z: number, w: number, h: number): Projected {
  // World: X right, Y up, Z towards the screen.
  const p = [x, z * ROOM_HEIGHT, y];
  const eye = [0.85, 1.75, -3.3];
  const at = [0, 0.3, 0.15];
  const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i]);
  const norm = (a: number[]) => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return a.map((v) => v / l);
  };
  const cross = (a: number[], b: number[]) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const forward = norm(sub(at, eye));
  const right = norm(cross([0, 1, 0], forward));
  const up = cross(forward, right);
  const rel = sub(p, eye);
  const depth = dot(rel, forward);
  const middle = dot(sub([0, ROOM_HEIGHT / 2, 0], eye), forward);
  // Focal length chosen so the whole room fills the drawing's width.
  const focal = 1.55 * Math.min(w, h * 1.6);
  return {
    x: w / 2 + (dot(rel, right) * focal) / depth,
    y: h / 2 - (dot(rel, up) * focal) / depth,
    scale: middle / depth,
    depth,
  };
}

/** How far back an object must have stood still to be drawn as a ring. */
export const STILL_AFTER = 3;
/** How much of the past a trail shows, and how many points it keeps a second. */
export const TRAIL_SECONDS = 1;
const TRAIL_POINTS_PER_SECOND = 8;
/** A change smaller than this (a thousandth of the room) is no movement. */
const MOVED = 0.002;

export interface ObjectMotion {
  /** Moved at all in the last STILL_AFTER seconds. */
  moving: boolean;
  /** Where it was over the last TRAIL_SECONDS, oldest first, ending where it is; empty when still. */
  trail: [number, number, number][];
}

/**
 * A step this long between two updates (a quarter of the room) is a cut,
 * not movement: the mix moved the object at once, as a film cuts to
 * another angle. Real movement, even a fast flyby, goes in small steps —
 * updates come 13 to 31 times a second.
 */
const JUMP = 0.5;

/** The largest change along any axis between two places. */
function step(a: [number, number, number, number], b: [number, number, number, number]): number {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

/**
 * For each object of the moment at `index`, whether it moved lately and the
 * trail behind it — from the stretch already read, so no extra reading.
 * Walked back from now, update by update, it stops at a cut (a jump, or the
 * object silent): what came before belongs to another shot, so a trail never
 * draws a line across the room, and a jump alone is not movement. A silent
 * object, or one only just come in, counts as still (owner, 2026-11-28).
 */
export function motionAt(moments: Moment[], index: number): ObjectMotion[] {
  const now = moments[index];
  if (!now) return [];
  const t = now.t;
  return now.p.map((p, i) => {
    if (!p) return { moving: false, trail: [] };
    let moving = false;
    const back: [number, number, number][] = [[p[0], p[1], p[2]]];
    let next = t - 1 / TRAIL_POINTS_PER_SECOND;
    let later = p;
    for (let k = index - 1; k >= 0; k--) {
      const m = moments[k];
      const q = m.p[i];
      if (!q || m.t < t - Math.max(STILL_AFTER, TRAIL_SECONDS)) break;
      const d = step(q, later);
      if (d > JUMP) break;
      if (d > MOVED && m.t >= t - STILL_AFTER) moving = true;
      if (m.t >= t - TRAIL_SECONDS && m.t <= next) {
        back.push([q[0], q[1], q[2]]);
        next = m.t - 1 / TRAIL_POINTS_PER_SECOND;
      }
      later = q;
    }
    return { moving, trail: moving ? back.reverse() : [] };
  });
}

/**
 * A 7.1.4 room's speakers in the same space as the objects, for scale only:
 * the positions in the file are places in a room, not speakers, and Skrin
 * does not know which speakers anyone has. Front three on the front wall,
 * sides beside the seat, backs on the back wall, four above.
 */
export const REFERENCE_7_1_4: { name: string; at: [number, number, number] }[] = [
  { name: 'L', at: [-1, 1, 0] },
  { name: 'C', at: [0, 1, 0] },
  { name: 'R', at: [1, 1, 0] },
  { name: 'Ls', at: [-1, 0, 0] },
  { name: 'Rs', at: [1, 0, 0] },
  { name: 'Lrs', at: [-1, -1, 0] },
  { name: 'Rrs', at: [1, -1, 0] },
  { name: 'Ltf', at: [-0.5, 0.5, 1] },
  { name: 'Rtf', at: [0.5, 0.5, 1] },
  { name: 'Ltr', at: [-0.5, -0.5, 1] },
  { name: 'Rtr', at: [0.5, -0.5, 1] },
];

/**
 * Whether two moments draw the same picture: the same places, gains and
 * sounding bed channels, the same objects moving, and no trail (a trail
 * fades with time, so a moving object is always drawn again). Many mixes
 * hold their objects still for minutes — the file repeats the same
 * metadata (notes: OBJECT-AUDIO.md, 2026-11-29) — and redrawing those
 * changed nothing but cost a photographed overlay a photo each time.
 */
export function sameDrawing(
  a: { moment: Moment | null; motion: ObjectMotion[] },
  b: { moment: Moment | null; motion: ObjectMotion[] }
): boolean {
  if (a.moment === b.moment) return true;
  if (!a.moment || !b.moment) return false;
  if (a.motion.some((m) => m.moving) || b.motion.some((m) => m.moving)) return false;
  const pa = a.moment.p;
  const pb = b.moment.p;
  if (pa.length !== pb.length) return false;
  for (let i = 0; i < pa.length; i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === null || y === null ? x !== y : x.some((v, k) => v !== y[k])) return false;
  }
  const ba = a.moment.b ?? [];
  const bb = b.moment.b ?? [];
  return ba.length === bb.length && ba.every((v, i) => v === bb[i]);
}

/** A dot's radius from its gain: 0 dB full size, quieter smaller, never gone while it sounds. */
export function dotRadius(gainDb: number, full = 4): number {
  const linear = Math.min(1, Math.pow(10, gainDb / 20));
  return full * (0.35 + 0.65 * linear);
}

/** `stream`: the track's ff-index; `pid`: its `src-id`, for a disc played as `bd://`, which has no ff-index. */
export const readObjects = (
  path: string,
  stream: number | null,
  pid: number | null,
  from: number,
  seconds = WINDOW_SECONDS
) => invoke<ObjectWindow | null>('sound_objects', { path, stream, pid, from, seconds });

/** The tab is gone: the film's file is let go (Windows would keep it from being moved). */
export const closeObjects = () => invoke<void>('sound_objects_close').catch(() => {});

/**
 * What the tab says for a track with nothing to draw, from what the track
 * itself was read as: Dolby channels only, an Auro-3D carrier (its heights
 * folded into the channels, for an Auro-3D receiver to unfold), or DTS / PCM
 * with neither DTS:X nor Auro-3D in it.
 */
export function noObjectsWords(format: string | null): string {
  if (!format) return 'This track carries no sound objects here: it is channels only, not Atmos. Read from the track itself.';
  if (format.startsWith('Auro-3D')) {
    return `${format}. Its heights are folded into the carrier’s channels for an Auro-3D receiver to unfold, so there are no objects to draw. Read from the track’s own samples.`;
  }
  return `${format}: channels only, with no DTS:X or Auro-3D in this stretch of the track. Read from the track itself.`;
}
