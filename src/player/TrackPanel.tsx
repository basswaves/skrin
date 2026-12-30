/**
 * The audio and subtitle panel in the player, in three tabs (round 15 B):
 * Audio, Subtitles and More, opening on the one used last (trackTab.ts).
 */
import { useCallback, useEffect, useState } from 'react';
import { TAB_EVENT } from '../ui/gamepad';
import { lastTrackTab, rememberTrackTab, stepTrackTab, TRACK_TABS, type TrackTab } from './trackTab';
import { PlaylistChoices } from '../ui/PlaylistPicker';
import type { NewItem } from '../library/playlists';
import { useFocusGroup } from '../ui/focusGroups';
import FocusButton from '../ui/FocusButton';
import Icon from '../ui/Icon';
import FocusGroup, { FocusProvider } from '../ui/FocusGroup';
import { navFocus } from '../ui/focusStore';
import type { Track } from './engine';
import { describeTracks, isPictureSubtitle, secondChoices, type TrackWords } from './tracks';
import { languageName } from './language';
import { describeOffer, type Offer } from './onlineSubtitles';
import { DELAY_STEP_MS, delayLabel } from './audioDelay';
import type { SoundDeviceRow } from './useSoundDevice';
import { LEVELLINGS, type NotApplied, type SoundLevel } from './soundLevel';
import { SUB_BIG_STEP_MS, SUB_STEP_MS, subDelayLabel } from './subDelay';
import type { AutoTiming } from './useSubDelay';
import { nextSize, sizeLabel, type SubStyle } from './subtitleStyle';
import { positionLabel, SUB_POSITION_STEP } from './subtitlePosition';
import { atNormal, speedLabel, spdifHeldForSpeed, stepSpeed } from './speed';
import { useLeaveMovement } from '../ui/movement';
import { useFolderRequest } from '../library/folders';
import type { OpenSubtitle } from './useSubtitleByHand';

/**
 * "Find subtitles online" — present only when this copy of Skrin has an
 * OpenSubtitles key and the file is in the library. The player does the
 * work; this only shows it.
 */
export interface OnlineSubtitles {
  /** The language to search in, two letters. */
  language: string;
  /** More than one language to choose from: show the switch. */
  canChangeLanguage: boolean;
  onChangeLanguage: () => void;
  onFind: () => void;
  finding: boolean;
  /** What happened last, in a sentence. */
  message: string | null;
  /** The rest of what was found, for "Choose another". */
  offers: Offer[];
  onOffer: (offer: Offer) => void;
}

/** A track's row: its language's short code, then the line describing it. */
function TrackText({ words }: { words: TrackWords | undefined }) {
  return (
    <span className="track-words">
      <span>{words?.name}</span>
      {words?.detail && <span className="track-detail">{words.detail}</span>}
    </span>
  );
}

/** How many of the others to list; a remote scrolls a short list. */
const MAX_OFFERS = 8;

/** The panel: a dialog on the focus engine, so the ring goes in as it opens. */
export const TRACK_PANEL_KEY = 'player-track-panel';
const ADD_KEY = 'player-track-panel:playlist';
const SECOND_KEY = 'player-track-panel:second';

/**
 * Audio and subtitle selection.
 *
 * A component of its own because `useFocusable` reads the focus context of the
 * component it is *called in*: declaring this container up in `Player` would
 * read `Player`'s own context — the root — and make the panel a **sibling** of
 * the player shell rather than a child of it. The markup would look nested and
 * the focus tree would be flat, which is the trap in docs/GOTCHAS.md that cost a
 * debugging round in the browsing UI.
 *
 * This is the panel that most justifies the whole focus mode: on a library with
 * mixed audio and subtitle languages it is the control reached most often, and
 * until now a remote could not reach it at all.
 */
const levelKey = (id: string) => `player-track-panel:level:${id}`;
const deviceKey = (id: string | null) => `player-track-panel:device:${id ?? 'default'}`;

/**
 * The sound device (round 16 O, soundDevices.ts): the system's default and
 * each device mpv lists, the one playing marked. Choosing one switches at once
 * and is kept as Settings' device.
 */
function DeviceRow({ choices, current, choose }: SoundDeviceRow) {
  return (
    <>
      <FocusGroup
        kind="panel"
        className="track-device"
        current={deviceKey(current?.id ?? null)}
      >
        <h3 className="track-heading">Play sound on</h3>
        {choices.map((c) => (
          <FocusButton
            key={c.mpv}
            focusKey={deviceKey(c.id)}
            className={`track-option ${current?.mpv === c.mpv ? 'active' : ''}`}
            label={`Sound to ${c.label}`}
            onSelect={() => choose(c)}
          >
            {c.label}
            {current?.mpv === c.mpv && <Icon name="check" />}
          </FocusButton>
        ))}
      </FocusGroup>
      <p className="track-note">
        Each device keeps its own settings: passthrough, sound delay. Also the device in Settings.
      </p>
    </>
  );
}

/**
 * Levelling in four steps and the dialogue lift, for this title. Not offered
 * for a track that goes to the receiver untouched, and said why: Skrin
 * never alters the film's own bitstream.
 */
function LevelRows({
  level,
  notApplied,
  canLift,
  changeLevel,
}: {
  level: SoundLevel;
  notApplied: NotApplied;
  canLift: boolean;
  changeLevel: (next: SoundLevel) => void;
}) {
  if (notApplied === 'passthrough') {
    return (
      <p className="track-note track-level-off">
        Even out the volume and Clearer speech are off for this track: it goes to the receiver untouched,
        and they work only on sound Skrin decodes.
      </p>
    );
  }
  return (
    <>
      <FocusGroup kind="row" className="track-delay track-level track-level-steps" current={levelKey(level.levelling)}>
        <span className="track-delay-label">Even volume</span>
        {LEVELLINGS.map((l) => (
          <FocusButton
            key={l.id}
            focusKey={levelKey(l.id)}
            className={`track-option ${level.levelling === l.id ? 'active' : ''}`}
            label={`Even out the volume: ${l.label}`}
            onSelect={() => changeLevel({ ...level, levelling: l.id })}
          >
            {level.levelling === l.id && <Icon name="check" />}
            {l.label}
          </FocusButton>
        ))}
      </FocusGroup>
      {canLift && (
        <div className="track-delay track-level">
          <span className="track-delay-label">Clearer speech</span>
          <FocusButton
            className={`track-option ${level.dialogue ? 'active' : ''}`}
            label={level.dialogue ? 'Clearer speech: on' : 'Clearer speech: off'}
            onSelect={() => changeLevel({ ...level, dialogue: !level.dialogue })}
          >
            {level.dialogue && <Icon name="check" />}
            {level.dialogue ? 'On' : 'Off'}
          </FocusButton>
        </div>
      )}
      <p className="track-note">
        Even volume brings quiet scenes up and loud ones down
        {canLift ? '; clearer speech raises the centre channel, where the speech is' : ''}.
        Kept for this title.
      </p>
    </>
  );
}

export default function TrackPanel({
  audioTracks,
  subTracks,
  aid,
  sid,
  subVisible,
  onChoose,
  onClose,
  onDetails,
  online,
  openSubtitle,
  playlistItem,
  subStyle,
  onSubStyle,
  subSizes = true,
  position,
  delay,
  device,
  level,
  timing,
  sid2,
  onSecond,
  speed,
}: {
  audioTracks: Track[];
  subTracks: Track[];
  aid: number | null;
  sid: number | null;
  subVisible: boolean;
  onChoose: (kind: 'audio' | 'sub', track: Track | null) => void;
  onClose: () => void;
  /**
   * The details panel ("Stats for nerds"): here, off the bar (owner, UX
   * pass), so a remote, a mouse or a finger reaches it without a keyboard's `i`.
   */
  onDetails: () => void;
  online?: OnlineSubtitles | null;
  /** A subtitle file opened by hand (useSubtitleByHand.ts). None on Android. */
  openSubtitle?: OpenSubtitle | null;
  /**
   * What is playing, to add to a playlist (LOCAL-MEDIA.md phase 5): here, as
   * Playback details is, so the bar does not grow. None for a trailer.
   */
  playlistItem?: NewItem | null;
  /**
   * How big the subtitles are drawn on this screen, and the box behind them
   * (subtitleStyle.ts). Where Media3 draws them (Android) the box alone:
   * `subSizes` is false.
   */
  subStyle?: SubStyle | null;
  subSizes?: boolean;
  onSubStyle?: (style: SubStyle) => void;
  /**
   * Vertical subtitle position, relative to mpv's own place (subtitlePosition.ts):
   * positive is higher. None where Media3 draws the subtitles (Android).
   */
  position?: {
    offset: number;
    onChange: (delta: number, reset?: boolean) => void;
  } | null;
  /**
   * The sound delay kept for the device the sound goes to (audioDelay.ts),
   * and a step of it. None where Media3 plays the sound (Android).
   */
  delay?: { ms: number; onChange: (delta: number, reset?: boolean) => void } | null;
  /** The sound device (useSoundDevice.ts). None on Android, or with one to choose. */
  device?: SoundDeviceRow | null;
  /**
   * Levelling and the dialogue lift kept for this title (soundLevel.ts);
   * `notApplied` when the track goes to the receiver untouched.
   */
  level?: {
    level: SoundLevel;
    notApplied: NotApplied;
    canLift: boolean;
    changeLevel: (next: SoundLevel) => void;
  } | null;
  /**
   * The subtitle timing kept for this file (subDelay.ts), and a step of it.
   * None where Media3 plays: it has no subtitle offset.
   */
  timing?: {
    ms: number;
    onChange: (delta: number, reset?: boolean) => void;
    /** "Fix timing automatically" (useSubDelay.ts, subTiming.ts); none on Android. */
    auto?: AutoTiming | null;
  } | null;
  /**
   * The second subtitles, drawn at the top (mpv's `secondary-sid`), and
   * choosing them. None where Media3 plays: it shows one text track.
   */
  sid2?: number | null;
  onSecond?: ((track: Track | null) => void) | null;
  /**
   * Playback speed (speed.ts), on the More tab. None where Media3 plays
   * (Android).
   */
  speed?: { speed: number; onChange: (next: number) => void } | null;
}) {
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const [secondOpen, setSecondOpen] = useState(false);
  const [tab, setTab] = useState<TrackTab>(lastTrackTab);

  // A closed menu (NAV-MAP N1, agreed 2026-10-11): focus never walks out to
  // the controls behind it; Up on the top goes round to the bottom and back;
  // Back closes it (Player.tsx). The ring goes in on the open tab.
  const { ref, focusKey } = useFocusGroup<HTMLElement>('menu', {
    focusKey: TRACK_PANEL_KEY,
    current: tabKey(tab),
  });
  useLeaveMovement(ref, 'slide');
  // A tab's rows go as another tab opens: the ring is put on the new tab
  // first (GOTCHAS, focus parked on an unmounted component). Lists opened
  // under a button close with their tab.
  const switchTab = useCallback((next: TrackTab) => {
    navFocus(tabKey(next));
    setSecondOpen(false);
    setAdding(false);
    setTab(next);
    rememberTrackTab(next);
  }, []);
  // LB / RB on a game controller: the tab before or after, from anywhere in
  // the panel (gamepad.ts). The stats panel stands aside while this is open.
  // Not under Skrin's folder browser, whose row the ring comes back to.
  const covered = useFolderRequest() !== null;
  useEffect(() => {
    if (covered) return;
    const onPad = (e: Event) => {
      const next = stepTrackTab(tab, (e as CustomEvent<number>).detail);
      if (next !== tab) switchTab(next);
    };
    window.addEventListener(TAB_EVENT, onPad);
    return () => window.removeEventListener(TAB_EVENT, onPad);
  }, [tab, switchTab, covered]);
  const audioLines = describeTracks(audioTracks);
  const subLines = describeTracks(subTracks);
  const seconds = onSecond ? secondChoices(subTracks, subVisible ? sid : null) : [];
  const secondNow = subTracks.find((t) => t.id === sid2) ?? null;
  // Picture subtitles are drawn as they were made: no box goes behind them
  // (round 5, T27: the switch read "On" with nothing drawn, and the general
  // hint below it was missed).
  const shown = subVisible ? subTracks.find((t) => t.id === sid) : undefined;
  const pictureShown = shown !== undefined && isPictureSubtitle(shown);
  // A choice closes the list and gives the ring back to its button, as Add to
  // a playlist does: left open, a stray OK picked again (round 5, D).
  const pickSecond = (track: Track | null) => {
    navFocus(SECOND_KEY);
    setSecondOpen(false);
    onSecond?.(track);
  };

  return (
    <FocusProvider value={focusKey}>
      <aside className="track-panel" ref={ref} aria-label="Audio & subtitles">
        <TabRow tab={tab} onTab={switchTab} onClose={onClose} />
        <div className="track-body" role="tabpanel" data-tab={tab}>
        {tab === 'audio' && (
          <>
        {audioTracks.length === 0 && <div className="track-empty">no audio tracks</div>}
        {audioTracks.map((track) => (
          <FocusButton
            key={track.id}
            className={`track-option ${aid === track.id ? 'active' : ''}`}
            onSelect={() => onChoose('audio', track)}
          >
            <TrackText words={audioLines.get(track.id)} />
            {aid === track.id && <Icon name="check" />}
          </FocusButton>
        ))}
        {device && <DeviceRow {...device} />}
        {delay && (
          <>
            <FocusGroup kind="row" className="track-delay">
              <span className="track-delay-label">Sound delay: {delayLabel(delay.ms)}</span>
              <FocusButton
                className="track-option"
                label={`Sound ${DELAY_STEP_MS} ms earlier`}
                onSelect={() => delay.onChange(-DELAY_STEP_MS)}
              >
                −{DELAY_STEP_MS}&nbsp;ms
              </FocusButton>
              <FocusButton
                className="track-option"
                label={`Sound ${DELAY_STEP_MS} ms later`}
                onSelect={() => delay.onChange(DELAY_STEP_MS)}
              >
                +{DELAY_STEP_MS}&nbsp;ms
              </FocusButton>
              <FocusButton
                className="track-option"
                label="No sound delay"
                onSelect={() => delay.onChange(0, true)}
              >
                Reset
              </FocusButton>
            </FocusGroup>
            <p className="track-note">For this device: + plays the sound later, − earlier.</p>
          </>
        )}
        {level && <LevelRows {...level} />}
          </>
        )}

        {tab === 'subs' && (
          <>
        <FocusButton
          className={`track-option ${!subVisible ? 'active' : ''}`}
          onSelect={() => onChoose('sub', null)}
        >
          Off
          {!subVisible && <Icon name="check" />}
        </FocusButton>
        {subTracks.map((track) => (
          <FocusButton
            key={track.id}
            className={`track-option ${subVisible && sid === track.id ? 'active' : ''}`}
            onSelect={() => onChoose('sub', track)}
          >
            <TrackText words={subLines.get(track.id)} />
            {subVisible && sid === track.id && <Icon name="check" />}
          </FocusButton>
        ))}
        {openSubtitle && (
          <>
            <FocusButton className="track-option track-open-file" onSelect={openSubtitle.onOpen}>
              Open a subtitle file ›
            </FocusButton>
            {openSubtitle.message && (
              <p className="track-note" role="status">
                {openSubtitle.message}
              </p>
            )}
          </>
        )}
        {online && (
          <>
            <FocusButton
              className="track-option track-online"
              disabled={online.finding}
              onSelect={online.onFind}
            >
              {online.finding
                ? 'Looking on OpenSubtitles…'
                : `Find ${languageName(online.language) ?? online.language} subtitles online`}
            </FocusButton>
            {online.canChangeLanguage && !online.finding && (
              <FocusButton
                className="track-option"
                onSelect={online.onChangeLanguage}
              >
                Another language ›
              </FocusButton>
            )}
            {online.message && <p className="track-note">{online.message}</p>}
            {online.offers.length > 0 && (
              <>
                <h3 className="track-heading">Choose another</h3>
                {online.offers.slice(0, MAX_OFFERS).map((offer) => (
                  <FocusButton
                    key={offer.file_id}
                    className="track-option track-offer"
                    disabled={online.finding}
                    onSelect={() => online.onOffer(offer)}
                  >
                    {describeOffer(offer)}
                  </FocusButton>
                ))}
              </>
            )}
          </>
        )}
        {seconds.length > 0 && onSecond && (
          <>
            <FocusButton
              focusKey={SECOND_KEY}
              className="track-option"
              onSelect={() => setSecondOpen((open) => !open)}
            >
              {`Second subtitles, at the top: ${
                secondNow ? (languageName(secondNow.lang) ?? subLines.get(secondNow.id)) : 'None'
              } ${secondOpen ? '⌄' : '›'}`}
            </FocusButton>
            {secondOpen && (
              <>
                <FocusButton
                  className={`track-option track-second ${sid2 == null ? 'active' : ''}`}
                  onSelect={() => pickSecond(null)}
                >
                  None
                </FocusButton>
                {seconds.map((track) => (
                  <FocusButton
                    key={track.id}
                    className={`track-option track-second ${sid2 === track.id ? 'active' : ''}`}
                    onSelect={() => pickSecond(track)}
                  >
                    <TrackText words={subLines.get(track.id)} />
                  </FocusButton>
                ))}
                <p className="track-note">Text subtitles only.</p>
              </>
            )}
          </>
        )}
        <p className="track-note">Remembered for this show.</p>
        {timing && subTracks.length > 0 && (
          <>
            <FocusGroup kind="row" className="track-delay track-level-steps">
              <span className="track-delay-label">Timing: {subDelayLabel(timing.ms)}</span>
              {[-SUB_BIG_STEP_MS, -SUB_STEP_MS, SUB_STEP_MS, SUB_BIG_STEP_MS].map((step) => (
                <FocusButton
                  key={step}
                  className="track-option"
                  label={`Subtitles ${Math.abs(step) / 1000} s ${step < 0 ? 'earlier' : 'later'}`}
                  onSelect={() => timing.onChange(step)}
                >
                  {step < 0 ? '−' : '+'}
                  {Math.abs(step) / 1000}
                </FocusButton>
              ))}
              <FocusButton
                className="track-option"
                label="Subtitles at their own timing"
                onSelect={() => timing.onChange(0, true)}
              >
                0
              </FocusButton>
            </FocusGroup>
            <p className="track-note">
              For this file: earlier if the words come after they are said, later if before.
            </p>
            {timing.auto && <AutoTimingRows auto={timing.auto} subVisible={subVisible} />}
          </>
        )}
        {subStyle && onSubStyle && (
          <>
            <h3 className="track-heading">Reading them</h3>
            {subSizes && (
              <FocusButton
                className="track-option"
                onSelect={() => onSubStyle({ ...subStyle, size: nextSize(subStyle.size) })}
              >
                Size: {sizeLabel(subStyle.size)}
              </FocusButton>
            )}
            <FocusButton
              className={`track-option ${subStyle.box ? 'active' : ''}`}
              onSelect={() => onSubStyle({ ...subStyle, box: !subStyle.box })}
            >
              Dark box behind: {subStyle.box ? 'On' : 'Off'}
            </FocusButton>
            <p className="track-note">
              {!subSizes
                ? 'No box on picture subtitles (Blu-ray, DVD): they are drawn as made.'
                : pictureShown
                  ? 'No box on picture subtitles: they are drawn as made, and only change size.'
                  : 'For this screen. Picture subtitles (Blu-ray, DVD) only change size.'}
            </p>
          </>
        )}
        {position && (
          <>
            <FocusGroup kind="row" className="track-delay track-level-steps">
              <span className="track-delay-label">Position: {positionLabel(position.offset)}</span>
              <FocusButton
                className="track-option"
                label={`Subtitles ${SUB_POSITION_STEP}% down`}
                onSelect={() => position.onChange(-SUB_POSITION_STEP)}
              >
                Down {SUB_POSITION_STEP}%
              </FocusButton>
              <FocusButton
                className="track-option"
                label={`Subtitles ${SUB_POSITION_STEP}% up`}
                onSelect={() => position.onChange(SUB_POSITION_STEP)}
              >
                Up {SUB_POSITION_STEP}%
              </FocusButton>
              <FocusButton
                className="track-option"
                label="Subtitles at their default position"
                onSelect={() => position.onChange(0, true)}
              >
                Reset
              </FocusButton>
            </FocusGroup>
            <p className="track-note">
              For every film on this computer. Subtitles a film places itself stay where the film put them.
            </p>
          </>
        )}
          </>
        )}

        {tab === 'more' && (
          <>
        {speed && <SpeedRows {...speed} />}
        <FocusButton className="track-option" onSelect={onDetails}>
          Playback details ›
        </FocusButton>
        {/* The playlists open under the button rather than in place of the
            panel, so the ring is moved back onto it before they go
            (docs/GOTCHAS.md, focus parked on an unmounted component). A new
            playlist made here is named for itself: the player's keys rule
            out typing. */}
        {playlistItem && (
          <FocusButton
            focusKey={ADD_KEY}
            className="track-option"
            onSelect={() => setAdding((open) => !open)}
          >
            {adding ? 'Add to a playlist ⌄' : 'Add to a playlist ›'}
          </FocusButton>
        )}
        {adding && playlistItem && (
          <PlaylistChoices
            items={[playlistItem]}
            typing={false}
            buttonClass="track-option track-playlist"
            onDone={(message) => {
              navFocus(ADD_KEY);
              setAdding(false);
              setAdded(message);
            }}
          />
        )}
        {added && <p className="track-note">{added}</p>}
          </>
        )}
        </div>
      </aside>
    </FocusProvider>
  );
}

const tabKey = (tab: TrackTab) => `player-track-panel:tab:${tab}`;

/**
 * The panel's top row: the three tabs, then close. A row of its own inside
 * the menu, so Left and Right move along it (the menu itself moves up and
 * down only — GOTCHAS, a button beside "close" in the stats panel). OK or a
 * click opens a tab; LB / RB, shown beside them once a pad is used, do too.
 */
function TabRow({
  tab,
  onTab,
  onClose,
}: {
  tab: TrackTab;
  onTab: (tab: TrackTab) => void;
  onClose: () => void;
}) {
  const { ref, focusKey } = useFocusGroup<HTMLDivElement>('row', { current: tabKey(tab) });
  return (
    <FocusProvider value={focusKey}>
      <div className="track-tabs" ref={ref} role="tablist">
        <kbd className="sw-pad">LB</kbd>
        {TRACK_TABS.map((t) => (
          <FocusButton
            key={t.id}
            focusKey={tabKey(t.id)}
            className={`track-tab ${t.id === tab ? 'current' : ''}`}
            onSelect={() => onTab(t.id)}
          >
            {t.name}
          </FocusButton>
        ))}
        <kbd className="sw-pad">RB</kbd>
        <FocusButton className="track-close" onSelect={onClose}>
          close
        </FocusButton>
      </div>
    </FocusProvider>
  );
}

/**
 * "Fix timing automatically" under Earlier / Later (round 10): the button, a
 * line while it checks, what it found with Undo, and the offer after a
 * download. Every one a FocusButton: the remote and keyboard reach them.
 */
const FIX_TIMING_KEY = 'player-track-panel:fix-timing';

function AutoTimingRows({ auto, subVisible }: { auto: AutoTiming; subVisible: boolean }) {
  // The offer and Undo go once pressed: the ring is moved onto the button
  // first (GOTCHAS, focus parked on an unmounted component).
  const andBack = (act: () => void) => () => {
    navFocus(FIX_TIMING_KEY);
    act();
  };
  return (
    <>
      {auto.offer && (
        <FocusButton
          className="track-option track-timing-offer"
          onSelect={andBack(auto.onAcceptOffer)}
        >
          {`${auto.offer} Fix the timing`}
        </FocusButton>
      )}
      {auto.canCheck ? (
        <FocusButton
          focusKey={FIX_TIMING_KEY}
          className="track-option track-timing-fix"
          onSelect={auto.onFix}
          label="Fix timing automatically"
        >
          {auto.checking ? 'Checking the timing…' : 'Fix timing automatically'}
        </FocusButton>
      ) : (
        subVisible && (
          <p className="track-note">
            Automatic timing works on subtitle files, not on subtitles built into the film.
          </p>
        )
      )}
      {auto.checking && (
        <p className="track-note track-timing-line" role="status">
          Reading a few short stretches of the film — seconds, up to half a minute for a big file.
        </p>
      )}
      {auto.line && (
        <p className="track-note track-timing-line" role="status">
          {auto.line}
        </p>
      )}
      {auto.canUndo && (
        <FocusButton className="track-option track-timing-undo" onSelect={andBack(auto.onUndo)}>
          Undo
        </FocusButton>
      )}
    </>
  );
}

/**
 * Playback speed: slower, faster, 1× (speed.ts). The keys are `[`, `]` and
 * `\`; the bar shows the speed while it is not 1×.
 */
function SpeedRows({ speed, onChange }: { speed: number; onChange: (next: number) => void }) {
  const decoding = !atNormal(speed) && !!spdifHeldForSpeed();
  return (
    <>
      <FocusGroup kind="row" className="track-delay track-speed">
        <span className="track-delay-label">Speed: {speedLabel(speed)}</span>
        <FocusButton
          className="track-option"
          label="Slower"
          onSelect={() => onChange(stepSpeed(speed, -1))}
        >
          Slower
        </FocusButton>
        <FocusButton
          className="track-option"
          label="Faster"
          onSelect={() => onChange(stepSpeed(speed, 1))}
        >
          Faster
        </FocusButton>
        <FocusButton
          className={`track-option ${atNormal(speed) ? 'active' : ''}`}
          label="Normal speed"
          onSelect={() => onChange(1)}
        >
          1×
        </FocusButton>
      </FocusGroup>
      <p className="track-note">
        {decoding
          ? 'Not at 1×, the sound is decoded here rather than sent to the receiver untouched (Atmos plays as plain surround). At 1× it goes untouched again.'
          : 'Voices keep their own pitch. For this film only.'}
      </p>
    </>
  );
}
