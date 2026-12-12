/**
 * "Stats for nerds": what the pipeline is actually doing, as the engine says
 * it (mpv's properties, or Media3's own facts).
 *
 * Where mpv plays it is the wide panel across the bottom (statsView.ts, notes
 * STATS-PANEL.md): a sentence, the five output checks as one band, and tabs
 * by question. `i` goes full → compact (the sentence and the band) → closed.
 * Where Media3 plays (Android) it is still the list down the side, group by
 * group, until Android work resumes.
 */
import { useEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import FocusButton from '../ui/FocusButton';
import { FocusProvider } from '../ui/FocusGroup';
import { ALL_ARROWS, useFocusGroup, useFocusLeaf } from '../ui/focusGroups';
import CopyFactsButton from '../ui/CopyFactsButton';
import { TAB_EVENT } from '../ui/gamepad';
import type { StatGroup, StatRow } from './stats';
import { timingEvents, type GraphSample } from './statsGraph';
import StatsGraphs from './StatsGraphs';
import SoundObjects from './SoundObjects';
import { useDvLive } from './useDvLive';
import {
  extrasOf,
  OVERHEAD,
  forgetShownTabs,
  panelView,
  rowWhy,
  speakersOf,
  STATS_PAGE_EVENT,
  whyOf,
  type Column,
  type TabId,
} from './statsView';

/** Its close button, where the ring lands when it opens from Audio & subtitles. */
export const STATS_CLOSE_KEY = 'player-stats-close';

export type StatsMode = 'full' | 'compact';

export default function StatsPanel(props: {
  stats: StatGroup[];
  /** The graphs' samples where mpv plays; null where it does not (Android). */
  graph?: GraphSample[] | null;
  /** Opened from Audio & subtitles: the ring goes in. On `i` it stays where it was. */
  dialog: boolean;
  onClose: () => void;
  /** The wide panel (mpv); the list where Media3 plays. */
  wide?: boolean;
  mode?: StatsMode;
  tab?: TabId;
  onTab?: (tab: TabId) => void;
  /** Seconds since the drop count last rose while open; null if it has not (usePanels.ts). */
  lastDropAgo?: number | null;
}) {
  return props.wide ? <WidePanel {...props} /> : <ListPanel {...props} />;
}

// ---- the wide panel ---------------------------------------------------------

function WidePanel({
  stats,
  graph = null,
  dialog,
  onClose,
  mode = 'full',
  tab = 'overview',
  onTab = () => {},
  lastDropAgo = null,
}: {
  stats: StatGroup[];
  graph?: GraphSample[] | null;
  dialog: boolean;
  onClose: () => void;
  mode?: StatsMode;
  tab?: TabId;
  onTab?: (tab: TabId) => void;
  lastDropAgo?: number | null;
}) {
  // Why the newest drop happened, for the verdict while it is fresh (only
  // the cause: the whole event line made the verdict too long for its line
  // on a 1080p screen; Smoothness's graph says the rest).
  const lastDrop = useMemo(() => {
    const drops = graph ? timingEvents(graph).filter((e) => e.kind === 'dropped') : [];
    return drops.length > 0 ? drops[drops.length - 1].why : null;
  }, [graph]);
  const view = useMemo(() => panelView(stats, lastDropAgo, lastDrop), [stats, lastDropAgo, lastDrop]);
  // Closed: the next panel opens in the usual order (statsView.ts, inShownOrder).
  useEffect(() => forgetShownTabs, []);
  const compact = mode === 'compact' && !dialog;
  const current = view.tabs.find((t) => t.id === tab) ?? view.tabs[0];
  // The Dolby Vision tab's rows, read from the file only while it is open.
  const dvGroups = useDvLive(!compact && current.id === 'dv');
  const bodyRef = useRef<HTMLDivElement>(null);
  const more = useMoreToScroll(bodyRef, current.id);
  const number = view.tabs.findIndex((t) => t.id === current.id) + 1;

  // LB / RB on a game controller: the tab before or after (gamepad.ts).
  useEffect(() => {
    if (compact) return;
    const onPad = (e: Event) => {
      // Audio & subtitles open beside it takes LB / RB for its own tabs.
      if (document.querySelector('.track-panel')) return;
      const step = (e as CustomEvent<number>).detail;
      const at = view.tabs.findIndex((t) => t.id === current.id);
      const next = view.tabs[Math.min(view.tabs.length - 1, Math.max(0, at + step))];
      if (next) onTab(next.id);
    };
    window.addEventListener(TAB_EVENT, onPad);
    return () => window.removeEventListener(TAB_EVENT, onPad);
  }, [compact, view.tabs, current.id, onTab]);

  // What the part with the ring or the pointer says, under the tab's body.
  const [why, setWhy] = useState<Why>(null);
  const note = setWhy;

  const { ref, focusKey } = useFocusGroup<HTMLElement>('menu', {
    current: STATS_CLOSE_KEY,
    modal: dialog,
    passOver: dialog ? undefined : ALL_ARROWS,
  });

  return (
    <FocusProvider value={focusKey}>
      <aside
        className={`stats-panel stats-wide ${compact ? 'compact' : ''} ${dialog ? 'dialog' : ''}`}
        ref={ref}
        aria-label="Stats for nerds"
      >
        <div className="sw-head">
          <span className={`sw-state ${view.verdict.state}`} aria-hidden="true" />
          <span className="sw-verdict">
            {view.verdict.text}
            {view.verdict.detail && <span> {view.verdict.detail}</span>}
          </span>
          {!compact && (
            <TabRow
              tabs={view.tabs.map((t) => ({ id: t.id, name: t.name }))}
              current={current.id}
              onTab={onTab}
              stats={stats}
              onClose={onClose}
            />
          )}
        </div>
        <Band rows={view.band} speakers={view.speakers} soundTrack={trackOf(stats)} note={note} />
        {!compact && (
          <>
            <div
              ref={bodyRef}
              className={`sw-body ${more.above ? 'more-above' : ''} ${more.below ? 'more-below' : ''}`}
              data-tab={current.id}
            >
              {current.id === 'overview' ? (
                <Columns columns={view.columns} note={note} />
              ) : current.id === 'objects' ? (
                <SoundObjects />
              ) : current.id === 'dv' ? (
                <Groups groups={dvGroups} note={note} graph={null} />
              ) : (
                <Groups groups={current.groups} note={note} graph={current.graph ? graph : null} only={current.graph} />
              )}
            </div>
            <div className="sw-why" aria-live="off">
              {why?.text ? why.text : <span className="sw-why-hint">{hint(dialog, more.below, number)}</span>}
            </div>
          </>
        )}
      </aside>
    </FocusProvider>
  );
}

/**
 * What the bottom line says when nothing is pointed at; first, when the tab
 * holds more than the body shows, that there is more and how to get to it.
 */
function hint(dialog: boolean, moreBelow = false, number = 0): string {
  if (dialog) {
    return `${moreBelow ? 'More below: Down goes on. ' : ''}Arrows move; the part with the ring says why here. Back closes.`;
  }
  return moreBelow
    ? `More below: scroll, or press ${number} again. Point at a part to read why here.`
    : 'Point at a part to read why here. Number keys change the tab.';
}

/**
 * Whether the tab's body holds more than it shows, above and below — for
 * the fade at that edge and the bottom line (owner's finding, round 17 F:
 * on All it was not plain that the body scrolls). Read on scrolling, on any
 * change of size (the rows are read again every second), and on a new tab;
 * the open tab's number again (STATS_PAGE_EVENT) moves a page down it.
 */
function useMoreToScroll(body: RefObject<HTMLDivElement | null>, tab: TabId) {
  const [more, setMore] = useState({ above: false, below: false });
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const read = () => {
      const above = el.scrollTop > 1;
      const below = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      setMore((m) => (m.above === above && m.below === below ? m : { above, below }));
    };
    read();
    el.addEventListener('scroll', read, { passive: true });
    const sized = new ResizeObserver(read);
    sized.observe(el);
    for (const child of Array.from(el.children)) sized.observe(child);
    // Instant, not smooth: a starved page stretches an animated scroll (GOTCHAS).
    const page = () => {
      // At the end — or within a pixel or two of it, where a press would not
      // move it — back to the top.
      const end = el.scrollHeight - el.clientHeight;
      el.scrollTop = el.scrollTop >= end - 2 ? 0 : Math.min(end, el.scrollTop + Math.round(el.clientHeight * 0.85));
    };
    window.addEventListener(STATS_PAGE_EVENT, page);
    return () => {
      el.removeEventListener('scroll', read);
      sized.disconnect();
      window.removeEventListener(STATS_PAGE_EVENT, page);
    };
  }, [body, tab]);
  return more;
}

type Why = { key: string; text: string | null } | null;
type Note = Dispatch<SetStateAction<Why>>;

/**
 * A part's why line, shown while it has the ring or the pointer: `show` and
 * `hide` for the pointer; the ring is followed here, and the text follows
 * the rows as they are read again.
 */
function useWhy(note: Note, key: string, text: string | null, focused: boolean) {
  useEffect(() => {
    if (focused) note({ key, text });
  }, [note, key, text, focused]);
  return {
    show: () => note({ key, text }),
    hide: () => note((w) => (w?.key === key ? null : w)),
  };
}

function trackOf(stats: StatGroup[]): string | null {
  for (const g of stats) {
    const r = g.rows.find((x) => x.label === 'Sound track');
    if (r) return r.value;
  }
  return null;
}

function TabRow({
  tabs,
  current,
  onTab,
  stats,
  onClose,
}: {
  tabs: { id: TabId; name: string }[];
  current: TabId;
  onTab: (t: TabId) => void;
  stats: StatGroup[];
  onClose: () => void;
}) {
  const { ref, focusKey } = useFocusGroup<HTMLDivElement>('row', { current: STATS_CLOSE_KEY });
  return (
    <FocusProvider value={focusKey}>
      <div className="sw-tabs" ref={ref} role="tablist">
        <kbd className="sw-pad">LB</kbd>
        {tabs.map((t, i) => (
          <FocusButton
            key={t.id}
            className={`sw-tab ${t.id === current ? 'current' : ''}`}
            onSelect={() => onTab(t.id)}
            label={`${t.name} (${i + 1})`}
          >
            <span className="sw-num">{i + 1}</span>
            {t.name}
          </FocusButton>
        ))}
        <kbd className="sw-pad">RB</kbd>
        <CopyFactsButton groups={stats} className="sw-copy" />
        <FocusButton focusKey={STATS_CLOSE_KEY} onSelect={onClose} className="sw-close">
          close
        </FocusButton>
      </div>
    </FocusProvider>
  );
}

const ICON: Record<string, string> = {
  ok: 'M4 12.5 9.5 18 20 6.5',
  warn: 'M12 4v10M12 19.4v.2',
  info: 'M6 12h12',
};

function Band({
  rows,
  speakers,
  soundTrack,
  note,
}: {
  rows: StatRow[];
  speakers: ReturnType<typeof panelView>['speakers'];
  soundTrack: string | null;
  note: Note;
}) {
  // Drawn from the first render, empty until the checks are read: an area
  // whose element came later was left out of the menu's order, and Down from
  // the tabs went past it to the columns (e2e, 2026-11-28).
  const { ref, focusKey } = useFocusGroup<HTMLDivElement>('row', { focusable: rows.length > 0 });
  return (
    <FocusProvider value={focusKey}>
      <div className={`sw-band ${rows.length === 0 ? 'empty' : ''}`} ref={ref}>
        {rows.map((r) => (
          <Check key={r.label} row={r} note={note} />
        ))}
        {speakers && <Speakers facts={speakers} track={soundTrack} />}
      </div>
    </FocusProvider>
  );
}

function Check({ row, note }: { row: StatRow; note: Note }) {
  const { ref, focused, navProps } = useFocusLeaf<HTMLDivElement>({});
  const n = useWhy(note, `check:${row.label}`, row.note ? `${row.label}: ${row.note}` : null, focused);
  const state = row.state ?? (row.warn ? 'warn' : 'info');
  return (
    <div
      ref={ref}
      {...navProps}
      className={`sw-check ${state} ${focused ? 'focused' : ''}`}
      onMouseEnter={n.show}
      onMouseLeave={n.hide}
      title={row.value}
    >
      <span className="sw-k">{row.label}</span>
      <svg className={`sw-i ${state}`} viewBox="0 0 24 24" aria-label={state === 'ok' ? 'as made' : state === 'warn' ? 'could be better' : 'a fact of this setup'}>
        <path d={ICON[state]} />
      </svg>
      <span className="sw-v">{row.word ?? row.value}</span>
      {row.io && <span className="sw-io">{row.io}</span>}
    </div>
  );
}

/**
 * Speakers on a plan of the room seen from above, the listener in the middle:
 * boxes on the floor, circles overhead (TC, the "voice of god", right above
 * the seat). Lit where sound reaches them; outlined when the sound goes
 * untouched to a receiver, which places it. Atmos and DTS:X objects are no
 * speakers: a dashed dome over the bed says they are there.
 */
const SPK: Record<string, [number, number]> = {
  FL: [52, 16], FLC: [66, 12], C: [80, 11], FRC: [94, 12], FR: [108, 16],
  LFE: [126, 10], LFE2: [34, 10],
  WL: [26, 26], WR: [134, 26], SL: [20, 46], SR: [140, 46],
  BL: [42, 72], BC: [80, 76], BR: [118, 72],
  TFL: [60, 30], TFC: [80, 27], TFR: [100, 30], TSL: [50, 46], TSR: [110, 46],
  TC: [80, 46], TBL: [60, 62], TBC: [80, 65], TBR: [100, 62],
};

function Speakers({
  facts,
  track,
}: {
  facts: NonNullable<ReturnType<typeof panelView>['speakers']>;
  track: string | null;
}) {
  const has = speakersOf(facts.source);
  if (!has) return null;
  const extras = extrasOf(track);
  const out = facts.untouched ? [] : (speakersOf(facts.out) ?? []);
  // A mono track comes out of whatever speakers there are: its one channel lit.
  const gets = has.length === 1 && out.length > 0 ? has : out;
  const kept = has.filter((x) => gets.includes(x)).length;
  const words = facts.untouched
    ? 'the receiver places each sound'
    : kept === has.length
      ? `all ${has.length} ${has.length === 1 ? 'channel gets' : 'get'} sound`
      : `${kept} of ${has.length} get sound`;
  const extra = extras.objects
    ? `${extras.objects} objects above`
    : extras.auroByName
      ? 'named Auro-3D: Sound objects reads the track itself'
      : null;
  const title = [`${facts.source ?? ''} → ${facts.untouched ? 'untouched' : (facts.out ?? '')}`, extra]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="sw-room" title={title}>
      <svg viewBox="0 0 160 100" role="img" aria-label={`Speakers: ${[words, extra].filter(Boolean).join('; ')}`}>
        <rect x="4" y="2" width="152" height="80" rx="9" className="sw-room-wall" />
        {extras.objects && <ellipse cx="80" cy="46" rx="44" ry="24" className="sw-objects" />}
        <circle cx="80" cy="46" r="3" className="sw-room-seat" />
        {has.map((name) => {
          const [x, y] = SPK[name] ?? [80, 46];
          const cls = `sw-spk ${facts.untouched ? 'untouched' : gets.includes(name) ? 'gets' : ''}`;
          if (OVERHEAD.has(name)) {
            return <circle key={name} cx={x} cy={y} r={name === 'TC' ? 5.5 : 4} className={`${cls} overhead`} />;
          }
          return name.startsWith('LFE') ? (
            <rect key={name} x={x - 5} y={y - 4} width="10" height="8" rx="2" className={cls} />
          ) : (
            <rect key={name} x={x - 4} y={y - 6} width="8" height="12" rx="2" className={cls} />
          );
        })}
        <text x="80" y="95" textAnchor="middle" className="sw-room-note">
          {/* 152 units wide: the short form when there is more to say. */}
          {extra && !facts.untouched
            ? extras.objects
              ? `${kept === has.length ? 'all' : `${kept} of ${has.length}`} · ${extras.objects} objects`
              : 'Auro-3D by name only'
            : words}
        </text>
      </svg>
    </div>
  );
}

function Columns({ columns, note }: { columns: Column[]; note: Note }) {
  const { ref, focusKey } = useFocusGroup<HTMLDivElement>('row', {});
  return (
    <FocusProvider value={focusKey}>
      <div className="sw-cols" ref={ref}>
        {columns.map((c) => (
          <FactColumn key={c.heading} heading={c.heading} rows={c.rows} note={note} />
        ))}
      </div>
    </FocusProvider>
  );
}

function FactColumn({ heading, rows, note }: { heading: string; rows: StatRow[]; note: Note }) {
  const { ref, focused, navProps } = useFocusLeaf<HTMLElement>({});
  const n = useWhy(note, `col:${heading}`, whyOf(rows), focused);
  return (
    <section
      ref={ref}
      {...navProps}
      className={`sw-col ${focused ? 'focused' : ''}`}
      onMouseEnter={n.show}
      onMouseLeave={n.hide}
    >
      <h3>{heading}</h3>
      <dl>
        {rows.map((r) => (
          <FactRow key={r.label} row={r} />
        ))}
      </dl>
    </section>
  );
}

/** A row's label and value, never cut (they wrap); its note is said elsewhere. */
function FactRow({ row }: { row: StatRow }) {
  return (
    <>
      <dt>{row.label}</dt>
      <dd className={row.warn ? 'warn' : ''} title={[row.value, row.note].filter(Boolean).join(' — ')}>
        {row.value}
        {row.fill !== undefined && (
          <span className="sw-bar" aria-hidden="true">
            <i style={{ width: `${Math.round(Math.max(0, Math.min(1, row.fill)) * 100)}%` }} />
          </span>
        )}
      </dd>
    </>
  );
}

function Groups({
  groups,
  note,
  graph,
  only,
}: {
  groups: StatGroup[];
  note: Note;
  graph: GraphSample[] | null;
  only?: 'bitrate' | 'brightness' | 'timing';
}) {
  const { ref, focusKey } = useFocusGroup<HTMLDivElement>('row', {});
  return (
    <FocusProvider value={focusKey}>
      <div className="sw-groups" ref={ref}>
        {groups.map((g) => (
          <GroupColumn key={g.heading} group={g} note={note} />
        ))}
        {graph && <StatsGraphs samples={graph} only={only} />}
      </div>
    </FocusProvider>
  );
}

/**
 * A tab's group: its rows flow on through the body's columns with the others
 * (ui.css, `.sw-groups`), so no column stands empty and a tab fits without
 * scrolling. Each row is a stop of its own — Up and Down within the group,
 * Left and Right to the next — and the one with the ring or the pointer has
 * its note in full on the line under the body (owner, 2026-11-28: notes in
 * the rows either were cut or made every tab scroll).
 */
function GroupColumn({ group, note }: { group: StatGroup; note: Note }) {
  const { ref, focusKey } = useFocusGroup<HTMLElement>('panel', {});
  return (
    <FocusProvider value={focusKey}>
      <section ref={ref} className={`sw-col sw-group ${group.wideLabels ? 'wide-labels' : ''}`}>
        <h3>{group.heading}</h3>
        <dl>
          {group.rows.map((r) => (
            <GroupRow key={r.label} group={group.heading} row={r} note={note} />
          ))}
        </dl>
      </section>
    </FocusProvider>
  );
}

function GroupRow({ group, row, note }: { group: string; row: StatRow; note: Note }) {
  const { ref, focused, navProps } = useFocusLeaf<HTMLDivElement>({});
  const n = useWhy(note, `row:${group}:${row.label}`, rowWhy(row), focused);
  return (
    <div
      ref={ref}
      {...navProps}
      className={`sw-row ${focused ? 'focused' : ''}`}
      onMouseEnter={n.show}
      onMouseLeave={n.hide}
    >
      <FactRow row={row} />
    </div>
  );
}

// ---- the list (Android, Media3) --------------------------------------------

function ListPanel({
  stats,
  graph = null,
  dialog,
  onClose,
}: {
  stats: StatGroup[];
  graph?: GraphSample[] | null;
  dialog: boolean;
  onClose: () => void;
}) {
  // A closed menu, like Audio & subtitles: Down from a group reaches the next
  // group, never the player's controls. Left open to them, the next group and
  // Pause were both "below", and while the panel was still scrolling the last
  // group into view Pause could be the nearer one (CI's WebKit, 2026-10-16).
  // On `i` it is beside the film, not a dialog, and arrows from the
  // controls pass it by.
  const { ref, focusKey } = useFocusGroup<HTMLElement>('menu', {
    current: STATS_CLOSE_KEY,
    modal: dialog,
    passOver: dialog ? undefined : ALL_ARROWS,
  });
  return (
    <FocusProvider value={focusKey}>
      <aside className="stats-panel" ref={ref}>
        <div className="stats-head">
          <span>Stats for nerds</span>
          <FocusButton focusKey={STATS_CLOSE_KEY} onSelect={onClose}>
            close
          </FocusButton>
        </div>
        {/* Under the head, not beside close: this is a menu, whose ring goes up and down. */}
        <div className="stats-copy">
          <CopyFactsButton groups={stats} />
        </div>
        {stats.length === 0 && <div className="stats-empty">reading…</div>}
        {stats.map((group) => (
          <Group key={group.heading} group={group} />
        ))}
        {/* Last, so no row above it moves as it fills (StatsGraphs.tsx). */}
        {graph && stats.length > 0 && <StatsGraphs samples={graph} />}
      </aside>
    </FocusProvider>
  );
}

/**
 * One group, a stop for a remote's ring. The panel is taller than a TV's
 * screen leaves it (the old box showed it cut off after Frames, 2026-10-05),
 * and with only the close button to land on a remote could not scroll to the
 * rest — so Down goes group by group, each brought into view (the player's
 * `nearest` scroll, focusScroll.ts). Nothing happens on OK: it is there to be
 * read. A mouse scrolls the panel as before. Each row's Why line (why Skrin
 * chose it) unfolds while the group has the ring or the pointer.
 */
function Group({ group }: { group: StatGroup }) {
  const { ref, focused, navProps } = useFocusLeaf<HTMLElement>({});
  return (
    <section
      ref={ref}
      {...navProps}
      className={`stats-group ${group.wideLabels ? 'wide-labels' : ''} ${focused ? 'focused' : ''}`}
    >
      <h3>{group.heading}</h3>
      {group.rows.map((row) => (
        <div key={row.label}>
          <div className={`stats-row ${row.warn ? 'warn' : ''}`}>
            <span className="stats-label">{row.label}</span>
            <span className="stats-value">
              {row.value}
              {row.note && <em className="stats-note">{row.note}</em>}
            </span>
          </div>
          {/* Folded until this group has the ring or the pointer (ui.css). */}
          {row.why && <div className="stats-why">Why: {row.why}</div>}
        </div>
      ))}
    </section>
  );
}
