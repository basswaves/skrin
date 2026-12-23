/**
 * The stats panel's Sound objects tab: where each Atmos object is, the room
 * seen from above and from the side, a dot per object sized by its loudness.
 * Read from the film's own metadata a few seconds ahead (objectWindow.ts);
 * drawn at the playhead, between mpv's answers by the clock. Nothing in it
 * takes the ring: the tab row is the only stop, as in the other tabs.
 *
 * Where the page is photographed for mpv (Linux), mpv draws the room itself
 * (objectsAss.ts) into a hole the page leaves for it: drawn in the page, each
 * move cost a photo of the panel.
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import FocusButton from '../ui/FocusButton';
import { isLightLook } from '../ui/lightLook';
import { capabilitiesNow } from '../capabilities';
import { mpvCommand, openPath, readProperty } from './engine';
import { flatScene, over, parseColour, room3dScene, sceneToAss, type Palette } from './objectsAss';
import { OBJECTS_OVERLAY_ID, overlayArea, setOverlayHoles } from './overlay';
import {
  closeObjects,
  dotRadius,
  project,
  momentAt,
  motionAt,
  REFERENCE_7_1_4,
  STILL_AFTER,
  noObjectsWords,
  needsRead,
  OBJECTS_SIZE_EVENT,
  readObjects,
  sameDrawing,
  type BedChannel,
  type Moment,
  type ObjectMotion,
  type ObjectWindow,
} from './objectWindow';

type State =
  | { kind: 'reading' }
  | { kind: 'cannot' }
  | { kind: 'failed'; error: string }
  | { kind: 'ready'; window: ObjectWindow };

/** How often mpv is asked where the playhead is; the clock fills in between. */
const ASK_EVERY_MS = 500;

export default function SoundObjects() {
  const [state, setState] = useState<State>({ kind: 'reading' });
  // The moment drawn, with each object's motion: picked together in the loop.
  const [{ moment, motion }, setShown] = useState<{ moment: Moment | null; motion: ObjectMotion[] }>({
    moment: null,
    motion: [],
  });
  // "n sounding now, m moving": changed at most once a second, as a line of
  // text that changed with every move cost a photo of the panel on Linux.
  const [counts, setCounts] = useState({ sounding: 0, moving: 0 });
  // Larger: the tab grows up over the picture, with the flat views beside.
  const [big, setBig] = useState(false);
  useEffect(() => {
    const flip = () => setBig((b) => !b);
    window.addEventListener(OBJECTS_SIZE_EVENT, flip);
    return () => window.removeEventListener(OBJECTS_SIZE_EVENT, flip);
  }, []);
  const have = useRef<ObjectWindow | null>(null);
  // mpv draws the room where the page is photographed for it (Linux).
  const [mpvDraws] = useState(() => capabilitiesNow()?.mpv_video.own_window === true);
  const tab = useRef<HTMLDivElement>(null);
  const roomBeds = state.kind === 'ready' ? state.window.bedChannels : null;
  useMpvRoom(mpvDraws, tab, moment, motion, roomBeds, big);

  useEffect(() => {
    let gone = false;
    let reading = false;
    // Once a film's track cannot be read, it is not asked again (another
    // track or film is).
    let givenUp: string | null = null;
    let readingFor: string | null = null;
    let clock = { t: 0, at: performance.now(), paused: true };

    const ask = async () => {
      const [path, stream, pid, t, paused] = await Promise.all([
        // A disc plays as `bd://`; the disc's own folder is what can be read.
        openPath(),
        readProperty('current-tracks/audio/ff-index'),
        // A disc (`bd://`) has no ff-index; its track is named by its PID.
        readProperty('current-tracks/audio/src-id'),
        readProperty('time-pos'),
        readProperty('pause'),
      ]);
      // No path: the next film has been asked for, and this one is going.
      if (gone || t === null || path === null) return;
      clock = { t, at: performance.now(), paused: paused ?? false };
      const which = `${path}|${stream}|${pid}`;
      if (which !== readingFor) have.current = null;
      if (reading || which === givenUp || !needsRead(have.current, t)) return;
      if (stream === null && pid === null) {
        givenUp = which;
        setState({ kind: 'cannot' });
        return;
      }
      reading = true;
      readingFor = which;
      try {
        // The PID only where there is no place to name it by: a file's
        // src-id is not a PID in every container.
        const got = await readObjects(path, stream, stream === null ? pid : null, Math.max(0, t - 0.5));
        if (gone) return;
        if (!got) {
          givenUp = which;
          setState({ kind: 'cannot' });
          return;
        }
        have.current = got;
        setState({ kind: 'ready', window: got });
      } catch (e) {
        givenUp = which;
        if (!gone) setState({ kind: 'failed', error: String(e) });
      } finally {
        reading = false;
        // Closed while it read: the read opened the file again.
        if (gone) void closeObjects();
      }
    };

    // Redrawn at most this often: the film's positions change up to ~31
    // times a second, and drawing each cost a 2-core Linux PC 1.2 cores
    // (2026-11-28). Movement still reads at 20, and at 10 in the light look.
    // Where the page is photographed for mpv to draw (Linux), ten photos a
    // second is all the overlay takes: drawing faster cost without showing.
    const every = 1000 / (isLightLook() || capabilitiesNow()?.mpv_video.own_window ? 10 : 20);
    let drawnAt = 0;
    let countedAt = 0;
    let lastMoment: Moment | null = null;
    // A timer at the redraw rate, not every animation frame: the loop used
    // to wake 60-144 times a second to skip most of them.
    const draw = () => {
      const now = performance.now();
      if (now - drawnAt < every * 0.5) return;
      drawnAt = now;
      const t = clock.paused ? clock.t : clock.t + (now - clock.at) / 1000;
      const w = have.current;
      const m = w ? momentAt(w.moments, t) : null;
      if (m === lastMoment) return;
      lastMoment = m;
      const next = { moment: m, motion: w && m ? motionAt(w.moments, w.moments.indexOf(m)) : [] };
      // Still objects in the same places: the same picture, kept (no redraw, no photo).
      setShown((old) => (sameDrawing(old, next) ? old : next));
      if (now - countedAt >= 1000) {
        countedAt = now;
        const sounding = next.moment?.p.filter((p) => p !== null).length ?? 0;
        const moving = next.motion.filter((x) => x.moving).length;
        setCounts((c) => (c.sounding === sounding && c.moving === moving ? c : { sounding, moving }));
      }
    };

    void ask();
    const timer = window.setInterval(() => void ask(), ASK_EVERY_MS);
    const frame = window.setInterval(draw, every);
    return () => {
      gone = true;
      window.clearInterval(timer);
      window.clearInterval(frame);
      void closeObjects();
    };
  }, []);

  if (state.kind !== 'ready') {
    return (
      <div className="sw-objects-tab">
        <p className="sw-objects-say">
          {state.kind === 'reading'
            ? 'Reading where the sound objects are…'
            : state.kind === 'cannot'
              ? 'Skrin reads sound objects from Dolby TrueHD, Dolby Digital Plus, DTS or 24-bit PCM in an MKV, MP4 or Blu-ray (M2TS) file, or a Blu-ray disc folder, on this computer, a mapped drive or a network share. This film is not one of those, so they cannot be shown.'
              : `The sound objects could not be read: ${state.error}`}
        </p>
      </div>
    );
  }

  const { objects, beds, bedChannels, format, experimental } = state.window;
  const named = bedChannels.map((c) => c.name).join(', ');
  const { sounding, moving } = counts;
  // DTS:X 7.1.4 has heights but no objects: still a room worth drawing, its
  // twelve channels lit where they sound.
  const dtsx = !!format?.startsWith('DTS:X');
  if (objects === 0 && !(dtsx && beds > 0)) {
    return (
      <div className="sw-objects-tab">
        <p className="sw-objects-say">{noObjectsWords(format ?? null)}</p>
      </div>
    );
  }
  return (
    <div className={`sw-objects-tab ${big ? 'big' : ''}`} ref={tab}>
      {mpvDraws ? (
        <figure className="sw-objects-room sw-objects-3d">
          <svg viewBox={staticRoom().frame} data-room="3d" role="img" aria-label="Sound objects in the room" />
        </figure>
      ) : (
        <Room3D moment={moment} motion={motion} beds={bedChannels} />
      )}
      {big && (
        <div className="sw-objects-flat">
          {mpvDraws ? (
            (['above', 'side'] as const).map((view) => (
              <figure key={view} className="sw-objects-room">
                <svg viewBox="0 0 100 64" data-room={view} role="img" aria-label={`Sound objects from ${view === 'above' ? 'above' : 'the side'}`} />
                <figcaption>{view === 'above' ? 'From above' : 'From the side'}</figcaption>
              </figure>
            ))
          ) : (
            <>
              <Room view="above" moment={moment} motion={motion} />
              <Room view="side" moment={moment} motion={motion} />
            </>
          )}
        </div>
      )}
      <div className="sw-objects-say">
        <p>
          {format ? `${format}: ` : ''}
          {objects} {objects === 1 ? 'object' : 'objects'}
          {beds > 0 ? ` and ${beds} fixed ${beds === 1 ? 'channel' : 'channels'}${named ? ` (${named})` : ''}` : ''};{' '}
          {sounding} sounding now,{' '}
          {moving} moving.
          {experimental ? ' This DTS:X layout is read from harletty’s study of real discs, not a published one.' : ''}
        </p>
        <p className="sw-objects-dim">
          The room from behind your seat, the screen ahead. A dot is an object, larger when louder, with a short trail
          when it moves; a ring has not moved for {STILL_AFTER} s. Its line drops to the floor beneath it. The small
          squares are a 7.1.4 room's speakers, for scale only; a fixed channel is lit where it plays, with its name. Read from the film's own sound, a few seconds ahead,
          only while this tab is open.
        </p>
        <FocusButton className="sw-objects-size" onSelect={() => setBig((b) => !b)}>
          {big ? 'Smaller (or its number again)' : 'Larger, with the room from above and the side (or its number again)'}
        </FocusButton>
      </div>
    </div>
  );
}

/**
 * mpv's drawing of the room (objectsAss.ts), kept on the places the page
 * leaves for it: sent when the moment, the size or the place changes (the
 * panel moves up while the controls show), checked five times a second, and
 * taken away with the tab. The page's photo gets holes there.
 */
function useMpvRoom(
  on: boolean,
  tab: React.RefObject<HTMLDivElement | null>,
  moment: Moment | null,
  motion: ObjectMotion[],
  beds: BedChannel[] | null,
  big: boolean
) {
  const latest = useRef({ moment, motion, beds });
  const sent = useRef('');
  const palette = useRef<Palette | null>(null);
  const paint = useRef<() => void>(() => {});

  useEffect(() => {
    if (!on) return;
    paint.current = () => {
      const el = tab.current;
      const area = overlayArea();
      const { moment: m, motion: mo, beds: b } = latest.current;
      if (!el || !area || !b) return;
      if (!palette.current) palette.current = readPalette(el);
      const pal = palette.current;
      if (!pal) return;
      const svgs = [...el.querySelectorAll<SVGSVGElement>('svg[data-room]')];
      const rects = svgs.map((svg) => {
        const r = svg.getBoundingClientRect();
        return [r.left, r.top, r.width, r.height] as [number, number, number, number];
      });
      const key = `${area.width}x${area.height}|${rects.map((r) => r.map(Math.round).join(',')).join(';')}`;
      const events = svgs.flatMap((svg, i) => {
        const view = svg.dataset.room;
        const scene = view === '3d' ? room3dScene(m, mo, b, pal) : flatScene(view === 'side' ? 'side' : 'above', m, mo, pal);
        return sceneToAss(scene, rects[i], pal.backdrop);
      });
      const data = events.join(String.fromCharCode(10));
      if (key + data === sent.current) return;
      sent.current = key + data;
      void mpvCommand('osd-overlay', [OBJECTS_OVERLAY_ID, 'ass-events', data, Math.round(area.width), Math.round(area.height), 0, 'no', 'no']).catch(
        () => undefined
      );
      setOverlayHoles(rects);
    };
    const timer = window.setInterval(() => paint.current(), 200);
    return () => {
      window.clearInterval(timer);
      paint.current = () => {};
      sent.current = '';
      setOverlayHoles([]);
      void mpvCommand('osd-overlay', [OBJECTS_OVERLAY_ID, 'none', '']).catch(() => undefined);
    };
  }, [on, tab]);

  // Each new moment at once, not at the next check.
  useEffect(() => {
    latest.current = { moment, motion, beds };
    paint.current();
  }, [moment, motion, beds, big]);
}

/** The panel's colours where the room is (ui.css), read once. */
function readPalette(el: HTMLElement): Palette | null {
  const panel = el.closest<HTMLElement>('.stats-panel');
  const card = el.querySelector<HTMLElement>('.sw-objects-room');
  if (!panel || !card) return null;
  const style = getComputedStyle(panel);
  const ok = parseColour(style.getPropertyValue('--sw-ok'));
  const warn = parseColour(style.getPropertyValue('--sw-warn'));
  const dim = parseColour(style.getPropertyValue('--sw-dim'));
  const panelBg = parseColour(style.backgroundColor);
  const cardBg = parseColour(getComputedStyle(card).backgroundColor);
  if (!ok || !warn || !dim || !panelBg || !cardBg) return null;
  return { ok, warn, dim, backdrop: over(cardBg, panelBg) };
}

/**
 * The room in perspective (objectWindow.ts `project`): floor, walls and
 * ceiling as lines, the screen on the front wall, and each object as a dot
 * with a line down to its shadow on the floor, so where it is in height and
 * in depth both read at a glance. Far ones are drawn first.
 */
const W3 = 160;
const H3 = 100;
const at3 = (x: number, y: number, z: number) => project(x, y, z, W3, H3);

/**
 * What never moves in the 3D room — its lines, the screen, the seat, the
 * reference speakers — and the drawing's frame, made once: redrawn 20 times
 * a second they were most of the tab's cost on a 2-core PC, and the same
 * element handed to React again is not compared again.
 */
let roomStatic: { frame: string; still: ReactElement } | null = null;
function staticRoom(): { frame: string; still: ReactElement } {
  if (roomStatic) return roomStatic;
  const at = at3;
  const line = (a: [number, number, number], b: [number, number, number], cls: string, key: string) => {
    const p = at(...a);
    const q = at(...b);
    return <line key={key} x1={p.x} y1={p.y} x2={q.x} y2={q.y} className={cls} />;
  };
  const corners: [number, number][] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const edges = corners.flatMap(([x, y], i) => {
    const [nx, ny] = corners[(i + 1) % 4];
    return [
      line([x, y, 0], [nx, ny, 0], 'sw-room-floor', `f${i}`),
      line([x, y, 1], [nx, ny, 1], 'sw-room-ceiling', `c${i}`),
      line([x, y, 0], [x, y, 1], 'sw-room-wall', `v${i}`),
    ];
  });
  // The floor's grid, faint, so a shadow's place can be read.
  const grid = [-0.5, 0, 0.5].flatMap((v) => [
    line([v, -1, 0], [v, 1, 0], 'sw-room-grid', `gx${v}`),
    line([-1, v, 0], [1, v, 0], 'sw-room-grid', `gy${v}`),
  ]);
  const screen = [at(-0.6, 1, 0.2), at(0.6, 1, 0.2), at(0.6, 1, 0.75), at(-0.6, 1, 0.75)];
  const seat = at(0, 0, 0);
  // The drawing fits the room's eight corners, whatever the angle.
  const box = corners.flatMap(([x, y]) => [at(x, y, 0), at(x, y, 1)]);
  // Room for the largest dot at the nearest corner, so it is never cut.
  const pad = 1 + dotRadius(0, 4.2) * Math.max(...box.map((b) => b.scale));
  const left = Math.min(...box.map((b) => b.x)) - pad;
  const top = Math.min(...box.map((b) => b.y)) - pad;
  const width = Math.max(...box.map((b) => b.x)) + pad - left;
  const height = Math.max(...box.map((b) => b.y)) + pad - top;
  roomStatic = {
    frame: `${left} ${top} ${width} ${height}`,
    still: (
      <g>
        {grid}
        {edges}
        <polygon points={screen.map((s) => `${s.x},${s.y}`).join(' ')} className="sw-objects-screen-3d" />
        <ellipse cx={seat.x} cy={seat.y} rx={3 * seat.scale} ry={1.4 * seat.scale} className="sw-room-seat" />
        {REFERENCE_7_1_4.map((s) => {
          const q = at(...s.at);
          const half = 1.3 * q.scale;
          return <rect key={s.name} x={q.x - half} y={q.y - half} width={half * 2} height={half * 2} className="sw-speaker-ref" />;
        })}
      </g>
    ),
  };
  return roomStatic;
}

function Room3D({ moment, motion, beds }: { moment: Moment | null; motion: ObjectMotion[]; beds: BedChannel[] }) {
  const at = at3;
  const { frame, still: room } = staticRoom();
  const dots = (moment?.p ?? [])
    .map((p, i) => (p ? { i, p, top: at(p[0], p[1], Math.max(0, p[2])), floor: at(p[0], p[1], 0) } : null))
    .filter((d) => d !== null)
    .sort((a, b) => b.top.depth - a.top.depth);
  return (
    <figure className="sw-objects-room sw-objects-3d">
      <svg viewBox={frame} role="img" aria-label="Sound objects in the room">
        {room}
        {beds.map((c, k) => {
          const q = at(...c.at);
          const half = 1.7 * q.scale;
          const on = moment?.b?.[k] ?? false;
          return (
            <g key={`bed${k}`} className={`sw-bed ${on ? 'on' : ''}`}>
              <rect x={q.x - half} y={q.y - half} width={half * 2} height={half * 2} rx={0.4 * q.scale} />
              <text x={q.x + half + 1} y={q.y + half * 0.5} fontSize={3.2 * q.scale}>
                {c.name}
              </text>
            </g>
          );
        })}
        {dots.map(({ i, p, top, floor }) => {
          const still = !motion[i]?.moving;
          return (
            <g key={i}>
              <ellipse cx={floor.x} cy={floor.y} rx={1.6 * floor.scale} ry={0.7 * floor.scale} className="sw-object-shadow" />
              <line x1={floor.x} y1={floor.y} x2={top.x} y2={top.y} className="sw-object-drop" />
              <Trail points={(motion[i]?.trail ?? []).map(([x, y, z]) => at(x, y, Math.max(0, z)))} width={0.9 * top.scale} />
              <circle
                cx={top.x}
                cy={top.y}
                r={dotRadius(p[3], 4.2) * top.scale}
                className={`sw-object-dot ${p[2] > 0.5 ? 'high' : ''} ${still ? 'still' : ''}`}
              />
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

/**
 * The path an object came by over the last second, fading towards its
 * oldest end: a segment each, so each can have its own strength.
 */
function Trail({ points, width }: { points: { x: number; y: number }[]; width: number }) {
  if (points.length < 2) return null;
  return (
    <>
      {points.slice(1).map((q, k) => {
        const p = points[k];
        return (
          <line
            key={k}
            x1={p.x}
            y1={p.y}
            x2={q.x}
            y2={q.y}
            className="sw-object-trail"
            strokeWidth={width}
            strokeOpacity={(0.6 * (k + 1)) / (points.length - 1)}
          />
        );
      })}
    </>
  );
}

/** The room: from above (left–right, front–back) or from the side (front–back, floor–ceiling). */
function Room({ view, moment, motion }: { view: 'above' | 'side'; moment: Moment | null; motion: ObjectMotion[] }) {
  // 0..100 across, 0..64 down; front at the top (above) or on the left (side).
  const W = 100;
  const H = 64;
  const pad = 6;
  const place = (p: NonNullable<Moment['p'][number]>): [number, number] => {
    const [x, y, z] = p;
    if (view === 'above') return [pad + ((x + 1) / 2) * (W - 2 * pad), pad + ((1 - y) / 2) * (H - 2 * pad)];
    return [pad + ((1 - y) / 2) * (W - 2 * pad), H - pad - Math.max(0, z) * (H - 2 * pad)];
  };
  return (
    <figure className="sw-objects-room">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={view === 'above' ? 'Sound objects from above' : 'Sound objects from the side'}>
        <rect x={pad / 2} y={pad / 2} width={W - pad} height={H - pad} rx="5" className="sw-room-wall" />
        {view === 'above' ? (
          <>
            <line x1={W * 0.3} y1={pad / 2} x2={W * 0.7} y2={pad / 2} className="sw-objects-screen" />
            <circle cx={W / 2} cy={H / 2} r="2.2" className="sw-room-seat" />
          </>
        ) : (
          <>
            <line x1={pad / 2} y1={H * 0.3} x2={pad / 2} y2={H - pad} className="sw-objects-screen" />
            <circle cx={W / 2} cy={H - pad - 4} r="2.2" className="sw-room-seat" />
          </>
        )}
        {moment?.p.map((p, i) => {
          if (!p) return null;
          const [cx, cy] = place(p);
          const trail = (motion[i]?.trail ?? []).map(([x, y, z]) => {
            const [tx, ty] = place([x, y, z, 0]);
            return { x: tx, y: ty };
          });
          return (
            <g key={i}>
              <Trail points={trail} width={0.9} />
              <circle cx={cx} cy={cy} r={dotRadius(p[3])} className={`sw-object-dot ${motion[i]?.moving ? '' : 'still'}`} />
            </g>
          );
        })}
      </svg>
      <figcaption>{view === 'above' ? 'From above' : 'From the side'}</figcaption>
    </figure>
  );
}
