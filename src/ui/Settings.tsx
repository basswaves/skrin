/**
 * Settings — the user-facing half of what used to be the Library dev tab.
 *
 * The split is by audience, not by subject. Anything someone who just wants to
 * watch something might need is here: where the files are, whether the library
 * is current, the provider keys, the two playback switches, and the review
 * queue for matches that were refused. The stage-by-stage controls and the raw
 * file table are still available, one click away under Developer tools, because
 * re-parsing without re-scanning genuinely matters when iterating on rules
 * against a NAS — but they are no longer the front door.
 *
 * Every control here is a `FocusButton` or `FocusInput`. This screen has to be
 * operable from the sofa: it is where TV mode itself is turned on, and a
 * settings screen you can only reach with a mouse is the one screen guaranteed
 * to be needed when no mouse is present.
 */
import AddFolder from './AddFolder';
import { userError } from './errors';
import { scanTrouble, unreachableFolders } from './scanTrouble';
import { scanStageWords, scanWords } from '../library/scanWords';
import LanguageSection from './LanguageSection';
import DetailsLanguageRow from './DetailsLanguageRow';
import ChoiceRow, { SetRow } from './ChoiceRow';
import Icon from './Icon';
import { useActiveRow } from './activeRow';
import UpgradeList from './UpgradeList';
import { getVersion } from '@tauri-apps/api/app';
import { availableUpdate, UPDATE_CHECK_KEY, type Release } from './updates';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import {
  chooseFolder,
  forgetShareLogin,
  shareLogins,
  type ShareLogin,
} from '../library/folders';
import { openLink } from './links';
import DuplicatesSection from './DuplicatesSection';
import HomeLayoutSection from './HomeLayoutSection';
import ProfilesSection from './ProfilesSection';
import FocusButton from './FocusButton';
import UpdateNotice from './UpdateNotice';
import { FfmpegLacks } from './FfmpegLacks';
import { ffmpegFoundWords, ffmpegProblemWords } from './ffmpegNotice';
import { count, formatBytes } from './format';
import FocusInput from './FocusInput';
import ProxySection from './ProxySection';
import BackupSection from './BackupSection';
import ImportWatchedSection from './ImportWatchedSection';
import CopySection from './CopySection';
import MoveSection from './MoveSection';
import SeekPreviewSection from './SeekPreviewSection';
import StepDownSection from './StepDownSection';
import VideoPlayerSection from './VideoPlayerSection';
import AccountSection, { AccountAppFields } from './AccountSection';
import DiscordSection from './DiscordSection';
import {
  AccessibleTrackRows,
  ForcedSubtitleRows,
  OpenSubtitlesSection,
  SubtitleStyleRows,
} from './SubtitlesSettings';
import ConfirmButton from './ConfirmButton';
import MergeOffer, { type MergeOfferState } from './MergeOffer';
import MovedOffer, { type MovedOfferState } from './MovedOffer';
import EquipmentSection from './EquipmentSection';
import WhatLeavesSection from './WhatLeavesSection';
import KeepOnDeviceSection from './KeepOnDeviceSection';
import { useOffline } from '../net/offline';
import { openReportForm, reportWords, sendReport, showReport } from './report';
import ReportCard from './ReportFetch';
import SoundSection from './SoundSection';
import ScreenSection from './ScreenSection';
import { capabilitiesNow, onThisSystem, useCapabilities, type Capabilities } from '../capabilities';
import { focusTo } from './focus';
import { useNavGroup } from './focusGroups';
import { navFocus, useLanding } from './focusStore';
import { pageToTop } from './focusScroll';
import FocusGroup, { FocusProvider } from './FocusGroup';
import { setTvMode, useTvMode } from './tv';
import { setLook, useLook, type LookSetting } from './lightLook';
import { movementSetting, setMovement, type MovementSetting } from './movement';
import { highContrast, setContrast } from './contrast';
import {
  addLibraryRoot,
  mergeLibraryRoots,
  rootsToMerge,
  analysisBacklog,
  AUTO_ANALYSE_KEY,
  detectIntros,
  stopDetection,
  ffmpegStatus,
  checkLibraryRootMove,
  listLibraryRoots,
  moveLibraryRoot,
  removeLibraryRoot,
  setLibraryRootKind,
  DEFAULT_SKIPTRO_EXPORT_ARGS,
  DEFAULT_SKIPTRO_SCAN_ARGS,
  FFMPEG_PATH_KEY,
  INTRODB_APP_ENABLED_KEY,
  INTRODB_ENABLED_KEY,
  SKIPTRO_DB_PATH_KEY,
  SKIPTRO_EXPORT_ARGS_KEY,
  SKIPTRO_PATH_KEY,
  SKIPTRO_SCAN_ARGS_KEY,
  type DetectProgress,
  type FfmpegStatus,
  type LibraryKind,
  type LibraryRoot,
} from '../library/api';
import {
  getLastScanSummary,
  runScanPipeline,
  useScanStatus,
  type ScanSummary,
} from '../library/pipeline';
import {
  artworkStats,
  cacheArtwork,
  clearArtworkCache,
  openLogFolder,
  getSetting,
  setSetting,
  type ArtworkStats,
} from '../metadata/api';
import { BUILTIN_TMDB_KEY, builtinKeyRejected } from '../metadata/builtinKey';
import { refreshReviewCount, useReviewCount } from '../metadata/reviewCount';
import {
  CREDITS_TAIL_CHOICES,
  CREDITS_TAIL_KEY,
  DEFAULT_CREDITS_TAIL_SECS,
} from '../player/skip';
import { VIDEO_SYNC_KEY } from '../player/mpvOptions';
import { STILL_WATCHING_KEY, UP_NEXT_KEY } from '../player/stillWatching';
import { MINI_PLAYER_KEY } from '../player/useMiniPlayer';
import { SOMETHING_MODE_KEY, somethingMode, type SomethingMode } from './somethingAtOnce';
import { START_FULLSCREEN_KEY, startFullscreenOffered } from '../player/startFullscreen';
import { THEME_MUSIC_KEY } from './themeMusic';
import { buildNfoExports, writeNfo } from '../metadata/nfo';
import { detectLines } from '../library/detectReport';
import FixMatch from '../library/FixMatch';
import SystemOutputSection from './SystemOutputSection';
import { SECTIONS, SECTION_NAMES, type SectionId } from './settingsSections';
import type { SettingEntry } from './settingsIndex';
import { SearchBox, SearchResults } from './SettingsSearch';
import { useLandOn } from './settingsLanding';

// The developer tools are mouse-only and opened by choice; their code is
// fetched when they are.
const LibraryView = lazy(() => import('../library/LibraryView'));

const SETTINGS_FOCUS_KEY = 'settings-root';

/** Where TMDB hands out a free key. Linked rather than described. */
const TMDB_KEY_URL = 'https://www.themoviedb.org/settings/api';

/**
 * Skiptro's releases. The UI named this program in three places and never once
 * said what it was or where to get it, which is a fair description of how the
 * whole settings screen used to read.
 */
const SKIPTRO_URL = 'https://github.com/MikeSiLVO/skiptro-releases';

/**
 * How long the Skiptro command fields wait after the last keystroke before
 * saving themselves. Long enough not to write on every character, short enough
 * that reaching for Detect immediately afterwards is still safe — and Detect
 * flushes them first anyway, so this bound is a courtesy rather than a race.
 */
const SKIPTRO_SAVE_DEBOUNCE_MS = 600;

/** "12 films got pictures from TMDB", for titles a fallback had matched. */
function movedLine(moved: { films: number; shows: number } | undefined): string | null {
  if (!moved || moved.films + moved.shows === 0) return null;
  const what = [moved.films && count(moved.films, 'film'), moved.shows && count(moved.shows, 'show')]
    .filter(Boolean)
    .join(' and ');
  return `${what} got pictures from TMDB`;
}

/** A library folder's Remove, asked twice. */
function RemoveRoot({
  root,
  onRemoved,
  onError,
}: {
  root: LibraryRoot;
  onRemoved: () => Promise<void> | void;
  onError: (message: string) => void;
}) {
  return (
    <ConfirmButton
      className="settings-remove"
      confirmLabel="Remove it"
      onConfirm={() =>
        void removeLibraryRoot(root.id)
          .then(onRemoved)
          .catch((e) => onError(userError(e)))
      }
    >
      Remove
    </ConfirmButton>
  );
}

/**
 * A Movies folder becomes TV, or TV Movies (GitHub #26). No confirmation:
 * pressing it again changes it back, and nothing a person decided is lost.
 */
function ChangeKind({ root, onChange }: { root: LibraryRoot; onChange: (kind: 'movies' | 'tv') => void }) {
  const to = root.kind === 'tv' ? 'movies' : 'tv';
  return (
    <FocusButton className="settings-root-kind" onSelect={() => onChange(to)}>
      {to === 'tv' ? 'Make it TV' : 'Make it Movies'}
    </FocusButton>
  );
}

function summaryLine(s: ScanSummary): string {
  const parts = [
    `${count(s.filesAdded, 'new file')}`,
    `${s.matched} matched`,
    `${s.unmatched} in Needs attention`,
  ];
  if (s.filesFollowed) {
    parts.push(`${count(s.filesFollowed, 'file')} renamed or moved; what you decided came with them`);
  }
  if (s.artworkStored) parts.push(`${count(s.artworkStored, 'image')} cached`);
  if (s.detailsFilled) parts.push(`${count(s.detailsFilled, 'title')} enriched`);
  const moved = movedLine(s.movedToTmdb);
  if (moved) parts.push(moved);
  // The scan collected these all along and nothing ever rendered them, so an
  // unreachable share reported a perfectly cheerful "0 new files".
  if (s.errors.length) parts.push(count(s.errors.length, 'problem'));
  return parts.join(' · ');
}

/**
 * The non-fatal problems from a scan, as one line.
 *
 * Capped, because one unreachable root fails once per file it should have had
 * and a thousand identical lines say nothing the first three did not.
 */
/** Picture & sound, on a system that cannot do all of it yet: what is missing. */
function notYet(can: Capabilities): string {
  const { system } = can;
  if (!can.equipment_detection) {
    return `On ${system}, Skrin cannot yet look at your screen and sound equipment${
      can.display_switching ? '' : " or change the screen's mode"
    }, so films play with ${system}'s own picture and sound settings.`;
  }
  const missing = [
    can.audio_direct ? null : 'send sound straight to a receiver',
    can.display_switching ? null : "change the screen's refresh rate, resolution or HDR",
  ].filter(Boolean);
  const meaning = [
    can.audio_direct ? null : `sound goes through ${system}'s own sound settings`,
    can.display_switching ? null : 'the screen stays as it is set',
  ].filter(Boolean);
  return `On ${system}, Skrin can see your equipment but cannot yet ${missing.join(
    ', or '
  )}: ${meaning.join(', and ')}.`;
}

/** The scan's problems in the words Home uses (scanTrouble.ts); raw ones are in app.log. */
function problemLine(errors: string[]): string {
  const trouble = scanTrouble(errors);
  if (!trouble) return '';
  return trouble.note ? `${trouble.text}. ${trouble.note}` : trouble.text;
}

/** The Review button, where focus lands when Settings opens on the queue. */
const REVIEW_BUTTON_KEY = 'settings-review-button';
const TMDB_KEY_INPUT_KEY = 'settings-tmdb-key';
const FFMPEG_INPUT_KEY = 'settings-ffmpeg';

/** Where Home's notices can open Settings: the review queue, the TMDB key or ffmpeg. */
export type SettingsTarget = 'review' | 'tmdb-key' | 'ffmpeg' | 'picture' | 'videos' | 'folders';

/** Add a folder, where Home's and the Library page's buttons land. */
const ADD_FOLDER_KEY = 'settings:add-folder';

/** Coming back to Settings opens the section you were last in. */
let lastSection: SectionId = 'library';

export default function Settings({
  openSection,
  onRunSetup,
}: {
  openSection?: SettingsTarget;
  /** Back to Home, with first start up (FirstStart.tsx). */
  onRunSetup: () => void;
}) {
  const { ref, focusKey } = useNavGroup(
    { kind: 'column', remember: true },
    { focusKey: SETTINGS_FOCUS_KEY }
  );

  const [section, setSection] = useState<SectionId>(
    openSection === 'ffmpeg'
      ? 'intros'
      : openSection === 'picture'
        ? 'picture'
        : openSection === 'tmdb-key'
          ? 'ratings'
          : openSection
            ? 'library'
            : lastSection
  );
  // Another section opened starts at its top. Only then: Left to the list
  // and back leaves the open section where it was read to (owner,
  // 2026-11-01), and leaving Settings and coming back starts afresh anyway.
  const opened = useRef(section);
  useLayoutEffect(() => {
    if (opened.current === section) return;
    opened.current = section;
    const content = ref.current?.querySelector<HTMLElement>('.settings-content');
    if (content) pageToTop(content);
  }, [section, ref]);
  /** What is typed in the search box; while there is, its matches show instead of a section. */
  const [query, setQuery] = useState('');
  /** OK on the empty box in the TV layout: the letters, before anything is typed. */
  const [searchOpen, setSearchOpen] = useState(false);
  const chooseSection = useCallback((id: SectionId) => {
    lastSection = id;
    setSection(id);
    setQuery('');
    setSearchOpen(false);
  }, []);
  /** A match chosen: its section, then the ring on it once it is drawn. */
  const [landing, setLanding] = useState<{ entry: SettingEntry } | null>(null);
  const landed = useCallback(() => setLanding(null), []);
  useLandOn(landing, landed);
  const pick = useCallback(
    (entry: SettingEntry) => {
      chooseSection(entry.section);
      setLanding({ entry });
    },
    [chooseSection]
  );
  /** From the Privacy page to the setting that stops a service: into its section. */
  // A new object each time, so going to the same section twice moves focus twice.
  const [goneTo, setGoneTo] = useState<{ id: SectionId } | null>(null);
  const goToSection = useCallback(
    (id: SectionId) => {
      chooseSection(id);
      setGoneTo({ id });
    },
    [chooseSection]
  );
  useLayoutEffect(() => {
    if (!goneTo) return;
    // A section whose controls are still loading (Accounts asks each service
    // first) has nothing to land on yet: its entry in the list, then.
    const ready = document.querySelector('.settings-content button, .settings-content input');
    focusTo(ready ? 'settings-content' : `settings-nav:${goneTo.id}`);
  }, [goneTo]);

  // In a window too low for the whole list the list scrolls itself (the page
  // cannot move a sticky list); keep the chosen entry in view whichever way it
  // was chosen (a no-op wherever it already is). A10-07.
  useEffect(() => {
    // Scrolls the list itself and then the page (until the list sticks).
    const frame = requestAnimationFrame(() =>
      document.querySelector('.settings-nav button.active')?.scrollIntoView({ block: 'nearest' })
    );
    return () => cancelAnimationFrame(frame);
  }, [section]);

  // Land on the open section in the list — or, from Home's notice, straight
  // on the review queue.
  useLanding(
    // Not while a search match is being landed on: the list would take the
    // ring first, and a press in between would act on the list.
    // Opened from the top bar the ring goes to the open section (owner,
    // round 19); a page opened to a named place takes it there.
    // Needs attention puts the ring on its own page (FixMatch.tsx).
    landing !== null || openSection === 'review'
      ? null
      : openSection === 'tmdb-key'
        ? TMDB_KEY_INPUT_KEY
        : openSection === 'ffmpeg'
          ? FFMPEG_INPUT_KEY
          : openSection === 'videos' || openSection === 'folders'
            ? ADD_FOLDER_KEY
              : `settings-nav:${section}`
  );

  const [roots, setRoots] = useState<LibraryRoot[]>([]);
  // Sign-ins kept for network shares Skrin opens itself (Android).
  const [logins, setLogins] = useState<ShareLogin[]>([]);
  const needsReview = useReviewCount();
  const [art, setArt] = useState<ArtworkStats | null>(null);
  const [tmdbKey, setTmdbKey] = useState('');
  const [omdbKey, setOmdbKey] = useState('');
  /** TMDB has refused Skrin's own key, so one of the user's own is needed. */
  const [builtinRejected, setBuiltinRejected] = useState(false);
  const [autoSkip, setAutoSkip] = useState(false);
  const [creditsTail, setCreditsTail] = useState(DEFAULT_CREDITS_TAIL_SECS);
  const [displaySync, setDisplaySync] = useState(false);
  const [upNext, setUpNext] = useState(true);
  const [stillWatching, setStillWatching] = useState(true);
  const [miniPlayer, setMiniPlayer] = useState(true);
  const [startFullscreen, setStartFullscreen] = useState(false);
  const [somethingAt, setSomethingAt] = useState<SomethingMode>('ask');
  const [themeMusic, setThemeMusic] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<'none' | 'review' | 'developer'>(
    openSection === 'review' ? 'review' : 'none'
  );
  const [writingNfo, setWritingNfo] = useState(false);
  /** How the last Send a report went, said under its button. */
  const [report, setReport] = useState<{ text: string; failed: boolean; path?: string } | null>(
    null
  );
  /** The packed report a TV's card is handing out. */
  const [fetching, setFetching] = useState<string | null>(null);
  const packing = useRef(false);
  const makeReport = useCallback(async () => {
    if (packing.current) return;
    packing.current = true;
    setReport({ text: 'Packing the report…', failed: false });
    const folder = capabilitiesNow()?.opens_folders;
    try {
      const { made, text, fetch } = await sendReport();
      if (fetch) setFetching(made.path);
      setReport({ text, failed: false, path: folder ? made.path : undefined });
    } catch (e) {
      setReport({
        text:
          `The report could not be made: ${userError(e)} ` +
          (folder
            ? 'Open log folder has the logs; the report form can still be sent without them.'
            : 'The report form can still be sent without it.'),
        failed: true,
      });
    } finally {
      packing.current = false;
    }
  }, []);

  // Intro detection. `detecting` holds the root currently being worked on, so
  // one root's button can show progress while the others simply disable.
  const [skiptroPath, setSkiptroPath] = useState('');
  const [skiptroDbPath, setSkiptroDbPath] = useState('');
  const [ffmpegPath, setFfmpegPath] = useState('');
  const [scanArgs, setScanArgs] = useState(DEFAULT_SKIPTRO_SCAN_ARGS);
  const [exportArgs, setExportArgs] = useState(DEFAULT_SKIPTRO_EXPORT_ARGS);
  const [detecting, setDetecting] = useState<string | null>(null);
  /**
   * Episodes per TV root with no analysis yet, keyed by root id.
   *
   * Shown beside Detect because the failure it prevents is invisible: a season
   * added later falls back to the last-resort credits guess, and the only clue
   * is an Up next card arriving late.
   */
  const [backlog, setBacklog] = useState<Record<number, number>>({});
  const [detectLine, setDetectLine] = useState('');
  /**
   * How the last Detect ended for each folder, shown in that folder's own
   * line. It used to go to the banner under the page title, a screen and a
   * half above the button: the trap GOTCHAS describes, where a working button
   * reads as a dead one.
   */
  const [detectOutcomes, setDetectOutcomes] = useState<
    Record<string, { text: string; failed: boolean }>
  >({});
  /** Set by Stop, so the folders after the current one are not started. */
  const detectStopped = useRef(false);
  /**
   * Whether the Skiptro fields have finished loading from the database.
   *
   * They save themselves as they are edited (see below), and without this the
   * first render would write the hard-coded defaults back over the stored
   * values before the read that loads them had returned.
   */
  const [skiptroLoaded, setSkiptroLoaded] = useState(false);
  /** Whether the configured ffmpeg runs. Null until the first check answers. */
  const [ffmpeg, setFfmpeg] = useState<FfmpegStatus | null>(null);
  // An unreadable sealed key looks empty. Only a user's edit can replace it.
  const editedKeys = useRef(new Set<string>());
  const keyEdits = useRef(new Map<string, string>());
  const savingKeys = useRef<Promise<void>>(Promise.resolve());
  const [keyError, setKeyError] = useState<string | null>(null);
  const [keysSaved, setKeysSaved] = useState(false);
  // Unset means on. Only an explicit 'off' stops the lookups.
  const [introDb, setIntroDb] = useState(true);
  const [introDbApp, setIntroDbApp] = useState(true);
  // Likewise: the built-in analysis runs after a scan unless it is switched off.
  const [autoAnalyse, setAutoAnalyse] = useState(true);

  const tvMode = useTvMode();
  // The letters are the TV layout's: leaving it with the box empty leaves the search.
  const shown: SectionId | 'search' =
    query.trim() || (searchOpen && tvMode) ? 'search' : section;
  // The row holding the ring shows its words at the right.
  useActiveRow(ref, shown);
  const openSearch = useCallback(() => {
    if (!tvMode) return;
    setSearchOpen(true);
  }, [tvMode]);
  // Onto the letters as they are drawn.
  useLayoutEffect(() => {
    if (searchOpen && tvMode) focusTo('osk:a');
  }, [searchOpen, tvMode]);
  const look = useLook();
  const [moveSetting, setMoveSetting] = useState<MovementSetting>(movementSetting);
  const [contrast, setContrastState] = useState(highContrast);
  const can = useCapabilities();
  const scan = useScanStatus();

  /** A newer release, if one is out; and whether looking for one is on. */
  const [update, setUpdate] = useState<Release | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [checkUpdates, setCheckUpdates] = useState(true);
  const offline = useOffline() === true;
  useEffect(() => {
    let live = true;
    void availableUpdate().then((r) => live && setUpdate(r));
    void getVersion().then((v) => live && setVersion(v)).catch(() => {});
    void getSetting(UPDATE_CHECK_KEY).then((v) => live && setCheckUpdates(v !== 'off'));
    return () => {
      live = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      // A count, not the file table. This used to pull 2,000 rows of eighteen
      // columns across the IPC boundary so it could call `.length` on a filter
      // of them — and silently under-reported on any library larger than that.
      const [r, , a, pending] = await Promise.all([
        listLibraryRoots(),
        refreshReviewCount(),
        artworkStats(),
        analysisBacklog(),
      ]);
      setRoots(r);
      if (capabilitiesNow()?.network_shares) setLogins(await shareLogins());
      setArt(a);
      setBacklog(Object.fromEntries(pending));
    } catch (e) {
      setError(userError(e));
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  // Keys live in the database in app data, never in the repo.
  useEffect(() => {
    void (async () => {
      const tmdb = await getSetting('tmdb_api_key');
      if (!editedKeys.current.has('tmdb_api_key')) setTmdbKey(tmdb ?? '');
      const omdb = await getSetting('omdb_api_key');
      if (!editedKeys.current.has('omdb_api_key')) setOmdbKey(omdb ?? '');
      setBuiltinRejected(await builtinKeyRejected());
      setAutoSkip((await getSetting('skip_mode')) === 'auto');

      // Unset keeps the default; 0 is a real value meaning "never guess", so it
      // must not be mistaken for absent.
      const raw = await getSetting(CREDITS_TAIL_KEY);
      const secs = raw === null ? NaN : Number(raw);
      if (Number.isFinite(secs) && secs >= 0) setCreditsTail(secs);

      setDisplaySync((await getSetting(VIDEO_SYNC_KEY)) === 'display');
      setUpNext((await getSetting(UP_NEXT_KEY)) !== 'off');
      setStillWatching((await getSetting(STILL_WATCHING_KEY)) !== 'off');
      setMiniPlayer((await getSetting(MINI_PLAYER_KEY)) !== 'off');
      setStartFullscreen((await getSetting(START_FULLSCREEN_KEY)) === 'on');
      setSomethingAt(somethingMode(await getSetting(SOMETHING_MODE_KEY)));
      setThemeMusic((await getSetting(THEME_MUSIC_KEY)) === 'on');

      setSkiptroPath((await getSetting(SKIPTRO_PATH_KEY)) ?? '');
      setSkiptroDbPath((await getSetting(SKIPTRO_DB_PATH_KEY)) ?? '');
      setFfmpegPath((await getSetting(FFMPEG_PATH_KEY)) ?? '');
      setScanArgs((await getSetting(SKIPTRO_SCAN_ARGS_KEY)) || DEFAULT_SKIPTRO_SCAN_ARGS);
      // `??` not `||`: an empty export command is the default and means "do not
      // export". `||` would silently put the old sidecar-writing command back.
      setExportArgs((await getSetting(SKIPTRO_EXPORT_ARGS_KEY)) ?? DEFAULT_SKIPTRO_EXPORT_ARGS);
      setSkiptroLoaded(true);

      setIntroDb((await getSetting(INTRODB_ENABLED_KEY)) !== 'off');
      setIntroDbApp((await getSetting(INTRODB_APP_ENABLED_KEY)) !== 'off');
      setAutoAnalyse((await getSetting(AUTO_ANALYSE_KEY)) !== 'off');
    })();
  }, []);

  /**
   * Write the detection text fields as they are edited.
   *
   * Every other control on this page applies the moment it changes; these were
   * the exception, behind a **Save commands** button. That button was a trap in
   * both directions — typing a command and pressing Detect without saving ran
   * the *old* one, silently — and its confirmation rendered in the banner at
   * the top of a page far longer than a screen, so it read as doing nothing.
   *
   * Debounced rather than written per keystroke: these are four database
   * writes, and the values are only ever read when something else starts.
   */
  const saveSkiptroFields = useCallback(async () => {
    await setSetting(SKIPTRO_SCAN_ARGS_KEY, scanArgs.trim());
    await setSetting(SKIPTRO_EXPORT_ARGS_KEY, exportArgs.trim());
    await setSetting(SKIPTRO_DB_PATH_KEY, skiptroDbPath.trim());
    await setSetting(FFMPEG_PATH_KEY, ffmpegPath.trim());
  }, [scanArgs, exportArgs, skiptroDbPath, ffmpegPath]);

  /**
   * Saves still waiting out their debounce, run when Settings closes instead
   * of being dropped with their timer. Paste a key, press Back at once, and
   * the key used to be gone — which looks exactly like the key being wrong.
   */
  const pendingSaves = useRef(new Map<string, () => Promise<void>>());
  useEffect(() => {
    const pending = pendingSaves.current;
    return () => {
      for (const save of pending.values()) {
        void save().catch((e) => console.warn('settings: saving on the way out failed', e));
      }
      pending.clear();
    };
  }, []);

  useEffect(() => {
    if (!skiptroLoaded) return;
    const pending = pendingSaves.current;
    pending.set('skiptro', saveSkiptroFields);
    const id = window.setTimeout(() => {
      pending.delete('skiptro');
      void saveSkiptroFields().catch((e) => setError(userError(e)));
    }, SKIPTRO_SAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(id);
  }, [skiptroLoaded, saveSkiptroFields]);

  // Re-check ffmpeg whenever the field settles. One `-version` call, so the
  // debounce is about not running it per keystroke rather than about cost.
  useEffect(() => {
    if (!skiptroLoaded) return;
    // An answer is for the path it was asked about. A slower one for an
    // earlier path must not replace the newer path's (R26-08): when the field
    // changes, this effect's answers are dropped.
    let current = true;
    const id = window.setTimeout(() => {
      void ffmpegStatus(ffmpegPath.trim())
        .then((status) => current && setFfmpeg(status))
        .catch(() => current && setFfmpeg(null));
    }, SKIPTRO_SAVE_DEBOUNCE_MS);
    return () => {
      current = false;
      window.clearTimeout(id);
    };
  }, [skiptroLoaded, ffmpegPath]);

  // Keep the debounce and flush on Back. Only user edits enter this queue.
  const keyTimer = useRef<number | undefined>(undefined);
  function editKey(key: 'tmdb_api_key' | 'omdb_api_key', value: string) {
    editedKeys.current.add(key);
    if (key === 'tmdb_api_key') setTmdbKey(value);
    else setOmdbKey(value);
    setKeysSaved(false);

    const edits = keyEdits.current;
    edits.set(key, value.trim());
    const pending = pendingSaves.current;
    const save = async () => {
      window.clearTimeout(keyTimer.current);
      pending.delete('keys');
      // Finish earlier writes first. Keep failed or superseded edits for
      // the next save so a sibling edit cannot falsely report success.
      const batch = savingKeys.current.then(async () => {
        const results = await Promise.allSettled(Array.from(edits, async ([name, text]) => {
          await setSetting(name, text);
          if (edits.get(name) === text) edits.delete(name);
        }));
        for (const result of results) {
          if (result.status === 'rejected') throw result.reason;
        }
      });
      savingKeys.current = batch.catch(() => undefined);
      await batch;
    };
    pending.set('keys', save);
    window.clearTimeout(keyTimer.current);
    const id = window.setTimeout(() => {
      void save()
        .then(() => {
          if (keyTimer.current === id) {
            setKeyError(null);
            setKeysSaved(true);
          }
        })
        .catch((e) => setKeyError(userError(e)));
    }, SKIPTRO_SAVE_DEBOUNCE_MS);
    keyTimer.current = id;
  }

  /**
   * Skiptro's output, streamed a line at a time.
   *
   * A scan of a season runs for minutes, so a progress display that only
   * appeared at the end would be the same as no progress display.
   */
  useEffect(() => {
    const unlisten = listen<DetectProgress>('skiptro-progress', (event) => {
      setDetectLine(event.payload.line);
    });
    return () => {
      void unlisten.then((off) => off());
    };
  }, []);

  /**
   * Detect in every TV folder, one after another. It used to be one Detect
   * button per folder, which on a library of three folders was three buttons
   * with the same name and no way to tell why there were three.
   */
  const runDetect = useCallback(
    async (folders: LibraryRoot[]) => {
      setError(null);
      setNote(null);
      setDetectOutcomes({});
      detectStopped.current = false;
      try {
        // Flush the command fields before reading them in Rust. The debounce
        // above would almost always have fired by now, and "almost always" is
        // how you get a detect run that silently used the previous command.
        await saveSkiptroFields();
      } catch (e) {
        setError(userError(e));
        return;
      }
      for (const root of folders) {
        if (detectStopped.current) break;
        setDetectLine('');
        setDetecting(root.path);
        const outcome = (text: string, failed = false) =>
          setDetectOutcomes((o) => ({ ...o, [root.path]: { text, failed } }));
        try {
          const report = await detectIntros(root.path);
          if (report.stopped) {
            outcome('Stopped. Seasons it had finished are kept; the rest is picked up next time.');
            break;
          } else if (report.ok) {
            // No longer "sidecars written": the detections go into Skiptro's own
            // database and are read from there. Nothing is written beside the
            // videos unless an export command has been typed back in.
            outcome('Finished.');
          } else {
            // Name the step that actually failed, and name it *correctly*. This
            // used to take the last step and call it Skiptro, but this app's own
            // analysis is always pushed last, under the name `analyse`, so a
            // missing ffmpeg was reported as a Skiptro failure to users who had
            // never installed Skiptro.
            const failed =
              report.steps.find((s) => s.exit_code !== 0) ?? report.steps[report.steps.length - 1];
            const owner = failed?.step === 'analyse' ? 'Detection' : `Skiptro "${failed?.step}"`;
            const code =
              failed?.exit_code === null ? 'did not finish' : `stopped with code ${failed?.exit_code}`;
            const detail = failed?.tail.slice(-3).join(' · ') || 'no output';
            outcome(`${owner} ${code}: ${detail}`, true);
          }
        } catch (e) {
          outcome(userError(e), true);
        }
      }
      setDetecting(null);
      setDetectLine('');
      // The backlog is why the button was pressed; it has to be re-read, or
      // it would still claim the work is outstanding.
      void refresh();
    },
    [saveSkiptroFields, refresh]
  );

  const stopDetecting = useCallback(() => {
    detectStopped.current = true;
    void stopDetection();
  }, []);

  const scanNow = useCallback(async () => {
    setError(null);
    setNote(null);
    const outcome = await runScanPipeline();
    if (outcome.status === 'failed') setError(outcome.error);
    else if (outcome.status === 'skipped')
      setNote(
        outcome.reason === 'no-roots'
          ? 'Add a folder first. There is nothing to scan yet.'
          : 'A scan is already running.'
      );
    else {
      setNote(summaryLine(outcome.summary));
      if (outcome.summary.parseError) setError(`The file name reader failed: ${outcome.summary.parseError}`);
      else if (outcome.summary.errors.length) {
        console.warn('scan problems:', outcome.summary.errors);
        setError(problemLine(outcome.summary.errors));
      }
    }
    await refresh();
  }, [refresh]);

  /** A picked folder that holds folders already added: merge them, or not. */
  const [mergeOffer, setMergeOffer] = useState<MergeOfferState | null>(null);
  /** A folder picked and waiting to be told where it goes (AddFolder.tsx). */
  const [picked, setPicked] = useState<string | null>(null);
  /** A folder not found, told where it went, or a picked one that looks like it. */
  const [movedOffer, setMovedOffer] = useState<MovedOfferState | null>(null);
  const addPicked = useCallback(
    async (kind: LibraryKind, selected: string) => {
      setError(null);
      try {
        const inside = await rootsToMerge(selected, kind);
        if (inside.length > 0) {
          setMergeOffer({ path: selected, kind, inside });
          return;
        }
        await addLibraryRoot(selected, kind);
        await refresh();
        setNote(`Added ${selected}. Scan to pick up its files.`);
      } catch (e) {
        setError(userError(e));
      }
    },
    [refresh]
  );

  const pickFolder = useCallback(async () => {
    setError(null);
    try {
      const selected = await chooseFolder('video');
      if (selected) setPicked(selected);
    } catch (e) {
      setError(userError(e));
    }
  }, []);

  // Where a folder that is not found has its files, ask before adding a second
  // copy of each (following.rs, "It moved"). True once that is being asked.
  const movedInstead = useCallback(
    async (kind: LibraryKind, path: string) => {
      const away = unreachableFolders(getLastScanSummary()?.errors ?? []);
      for (const root of roots.filter((r) => r.kind === kind && away.includes(r.path))) {
        const check = await checkLibraryRootMove(root.id, path);
        if (check.found > 0) {
          setPicked(null);
          setMovedOffer({ root, path, ...check, adding: true });
          return true;
        }
      }
      return false;
    },
    [roots]
  );

  /** "It moved…" on a folder not found: where is it now? */
  const itMoved = useCallback(async (root: LibraryRoot) => {
    setError(null);
    try {
      const selected = await chooseFolder(
        root.kind === 'tv' ? 'TV' : root.kind === 'videos' ? 'videos' : 'movies'
      );
      if (!selected) return;
      const check = await checkLibraryRootMove(root.id, selected);
      setMovedOffer({ root, path: selected, ...check });
    } catch (e) {
      setError(userError(e));
    }
  }, []);

  const merge = useCallback(
    async (offer: MergeOfferState) => {
      setMergeOffer(null);
      setError(null);
      try {
        await mergeLibraryRoots(offer.path, offer.kind, offer.name);
        await refresh();
        setNote(`Merged into ${offer.path}. Scan to pick up what else it holds.`);
      } catch (e) {
        setError(userError(e));
      }
    },
    [refresh]
  );

  const moveRoot = useCallback(
    async (offer: MovedOfferState) => {
      setMovedOffer(null);
      setError(null);
      try {
        const moved = await moveLibraryRoot(offer.root.id, offer.path);
        await refresh();
        // A scan straight away: it sees what is really there now, and the
        // folder stops being "not found".
        await scanNow();
        setNote(
          `Moved to ${offer.path}: ${count(moved.files, 'file')}, with what you watched and decided.`
        );
      } catch (e) {
        setError(userError(e));
      }
    },
    [refresh, scanNow]
  );

  /**
   * Movies ↔ TV: the folder's files are read again under the new kind, with
   * everything watched and decided kept (library.rs, `set_library_root_kind`),
   * and the scan straight away does the reading.
   */
  const changeKind = useCallback(
    async (root: LibraryRoot, kind: 'movies' | 'tv') => {
      setError(null);
      try {
        const again = await setLibraryRootKind(root.id, kind);
        await refresh();
        await scanNow();
        const word = kind === 'tv' ? 'TV' : 'Movies';
        setNote((n) =>
          [`Now a ${word} folder: ${count(again, 'file')} read again, with what you watched and decided kept.`, n]
            .filter(Boolean)
            .join(' ')
        );
      } catch (e) {
        setError(userError(e));
      }
    },
    [refresh, scanNow]
  );

  const exportNfo = useCallback(async (overwrite: boolean) => {
    setError(null);
    setNote(null);
    setWritingNfo(true);
    try {
      const report = await writeNfo(await buildNfoExports(), overwrite);
      const parts = [`Wrote ${count(report.written, 'NFO file')}`];
      if (report.skipped) parts.push(`${report.skipped} already existed and were left alone`);
      if (report.errors.length) parts.push(`${report.errors.length} failed`);
      setNote(`${parts.join(' · ')}.`);
      // Only the first few: a read-only share fails once per file, and a
      // thousand identical lines say nothing the first three did not.
      if (report.errors.length) setError(report.errors.slice(0, 3).join(' · '));
    } catch (e) {
      setError(userError(e));
    } finally {
      setWritingNfo(false);
    }
  }, []);

  const last = getLastScanSummary();
  const away = unreachableFolders(last?.errors ?? []);
  const tvRoots = roots.filter((r) => r.kind === 'tv');

  return (
    <FocusProvider value={focusKey}>
      <div className="settings" ref={ref}>
        {panel !== 'review' && <h1 className="settings-title">Settings</h1>}

        {error && (
          <div className="settings-error" onClick={() => setError(null)}>
            {error}
          </div>
        )}
        {note && (
          <div className="settings-note" onClick={() => setNote(null)}>
            {note}
          </div>
        )}

        {/* Needs attention is a page of its own, over the section list. */}
        {panel === 'review' ? (
          <FixMatch
            onBack={() => {
              setPanel('none');
              setTimeout(() => void navFocus(REVIEW_BUTTON_KEY), 0);
            }}
            onChanged={async (message) => {
              try {
                await cacheArtwork();
              } catch (e) {
                console.warn('artwork cache after manual match:', e);
              }
              await refresh();
              setNote(message);
            }}
          />
        ) : (
        <FocusGroup kind="list" axis="x" panes current="settings-nav" className="settings-layout">
          {/* The sections, as a list down the side. OK opens one; Right goes
              into it and Left comes back. One section at a time, where there
              used to be one page of eight sections and two thousand words. */}
          <SectionList
            section={section}
            reviewCount={needsReview}
            hasUpdate={update !== null}
            version={version}
            onChoose={chooseSection}
            searching={shown === 'search'}
            search={<SearchBox query={query} onChange={setQuery} onOpen={openSearch} />}
          />

          <SectionContent
            section={shown}
            landing={shown === 'library' ? ADD_FOLDER_KEY : undefined}
          >
            {shown === 'search' && (
              <SearchResults query={query} onChange={setQuery} letters={tvMode} onPick={pick} />
            )}
            {shown === 'library' && (
              <>
                <section className="settings-section">
                  <h2>Folders</h2>
                  <p className="settings-intro">
                    Where Skrin finds your movies and TV shows. It checks them every time it
                    starts.
                  </p>
                  {roots.length === 0 ? (
                    <p className="muted">No folders yet. Add one and Skrin scans it straight away.</p>
                  ) : (
                    <ul className="settings-roots">
                      {roots.map((root) => (
                        <li key={root.id}>
                          <Icon
                            name={root.kind === 'tv' ? 'tv' : root.kind === 'videos' ? 'videos' : 'movies'}
                          />
                          <span className="root-what">
                            <span className={`root-kind ${root.kind}`}>
                              {root.kind === 'tv'
                                ? 'TV'
                                : root.kind === 'videos'
                                  ? root.name || 'Videos'
                                  : 'Movies'}
                            </span>
                            <span className="root-path">{root.path}</span>
                          </span>
                          <span className="muted root-count">{count(root.file_count, 'file')}</span>
                          {away.includes(root.path) ? (
                            // Two buttons in one row: a group, so a remote
                            // moves between them (GOTCHAS, "Two focusables").
                            <FocusGroup kind="row" className="root-moved">
                              <span className="root-missing">Not found</span>
                              <FocusButton
                                className="btn-secondary"
                                onSelect={() => void itMoved(root)}
                              >
                                It moved…
                              </FocusButton>
                              <RemoveRoot root={root} onRemoved={refresh} onError={setError} />
                            </FocusGroup>
                          ) : root.kind === 'videos' ? (
                            <RemoveRoot root={root} onRemoved={refresh} onError={setError} />
                          ) : (
                            <FocusGroup kind="row" className="root-actions">
                              <ChangeKind root={root} onChange={(kind) => void changeKind(root, kind)} />
                              <RemoveRoot root={root} onRemoved={refresh} onError={setError} />
                            </FocusGroup>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  {picked && (
                    <AddFolder
                      key={picked}
                      path={picked}
                      before={(kind) => movedInstead(kind, picked)}
                      onCancel={() => setPicked(null)}
                      onAdded={(name) => {
                        setPicked(null);
                        setNote(`Added ${name}. Scan to pick up its files.`);
                        void refresh();
                      }}
                    />
                  )}

                  {movedOffer && (
                    <MovedOffer
                      offer={movedOffer}
                      onMove={() => void moveRoot(movedOffer)}
                      onAddAsNew={() => {
                        setMovedOffer(null);
                        void addPicked(movedOffer.root.kind, movedOffer.path);
                      }}
                      onCancel={() => setMovedOffer(null)}
                    />
                  )}

                  {mergeOffer && (
                    <MergeOffer
                      offer={mergeOffer}
                      onMerge={() => void merge(mergeOffer)}
                      onCancel={() => setMergeOffer(null)}
                    />
                  )}

                  <SetRow
                    title="Scanning"
                    note="It looks through the folders every time it starts, so Scan now is only needed for files added while Skrin is open."
                    hint="A scan reads only file names, sizes and dates, so it is quick even over a network. A folder that is switched off or unplugged is left alone until it is back. New episodes are checked for intros and credits straight afterwards."
                  >
                    <FocusButton
                      focusKey={ADD_FOLDER_KEY}
                      className="btn-secondary"
                      onSelect={() => void pickFolder()}
                    >
                      <Icon name="plus" />
                      Add a folder
                    </FocusButton>
                    {/* During the scan's detection pass — minutes of work nobody
                        asked for by name — this same button stops it. The same
                        button, not a second one: a Stop that vanishes when
                        detection ends takes the remote's focus with it. */}
                    <FocusButton
                      className="btn-primary"
                      onSelect={() =>
                        void (scan?.stage === 'detecting' ? stopDetection() : scanNow())
                      }
                    >
                      {scan?.stage === 'detecting'
                        ? 'Stop detection'
                        : scan
                          ? scanStageWords(scan.stage)
                          : 'Scan now'}
                    </FocusButton>
                  </SetRow>

                  {scan && (
                    <p className="settings-progress">
                      {scanWords(scan)}
                    </p>
                  )}

                  {!scan && last && <p className="muted">Last scan: {summaryLine(last)}</p>}
                  {/* The report from the intro/credits pass at the end of the
                      scan, here rather than under Intros & credits because this
                      is where people look after a scan. Problems are always
                      shown: a Skiptro that is no longer where it was set up is
                      exactly the failure this exists to stop being silent. */}
                  {!scan &&
                    last &&
                    detectLines(last.detectNotes).map((line) => (
                      <p className="muted" key={line}>
                        {line}
                      </p>
                    ))}
                </section>

                {can?.network_shares && logins.length > 0 && (
                  <section className="settings-section">
                    <h2>Saved network logins</h2>
                    <p className="settings-intro">
                      The user names and passwords Skrin uses for your network drives, kept
                      locked on this device. Forget one and Skrin asks again the next time.
                    </p>
                    <ul className="settings-roots settings-logins">
                      {logins.map((login) => (
                        <li key={login.server}>
                          <span className="root-path">{login.server}</span>
                          <span className="muted">{login.user}</span>
                          <ConfirmButton
                           
                            className="settings-remove"
                            confirmLabel="Forget it"
                            onConfirm={() =>
                              void forgetShareLogin(login.server)
                                .then(refresh)
                                .catch((e) => setError(userError(e)))
                            }
                          >
                            Forget
                          </ConfirmButton>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Under the folders, because these two are the whole of what a
                    new library needs. */}
                <section className="settings-section">
                  <h2>Needs attention</h2>
                  <SetRow
                    title="Needs attention"
                    note="Videos Skrin could not identify for certain. It asks you instead of guessing, because a wrong title is harder to spot than a missing one."
                  >
                    <FocusButton
                      focusKey={REVIEW_BUTTON_KEY}
                      className={needsReview > 0 ? 'btn-primary' : 'btn-secondary'}
                      onSelect={() => setPanel('review')}
                    >
                      {needsReview > 0 ? `Review ${count(needsReview, 'item')}` : 'Nothing to review'}
                    </FocusButton>
                  </SetRow>
                </section>

                <DuplicatesSection />

                <section className="settings-section">
                  <h2>Setup</h2>
                  <SetRow
                    title="Setup"
                    note="The short pages from the first scan, one subject each: what your TV and receiver can do, and more. Every page can be skipped, and nothing changes unless you choose it."
                  >
                    <FocusButton className="btn-secondary" onSelect={onRunSetup}>
                      Run setup again
                    </FocusButton>
                  </SetRow>
                </section>
              </>
            )}

            {shown === 'home' && <HomeLayoutSection />}

            {shown === 'profiles' && <ProfilesSection />}

            {shown === 'playback' && (
              <>
              <section className="settings-section">
                <h2>Playback</h2>
                {/* Without a window there is no desk to choose (tv.ts). */}
                {can?.windowed !== false && (
                  <ChoiceRow
                    label="Where Skrin is used"
                    choices={[
                      { value: 'desk', label: 'At a desk' },
                      { value: 'tv', label: 'On a TV' },
                    ]}
                    value={tvMode ? 'tv' : 'desk'}
                    onChange={(v) => setTvMode(v === 'tv')}
                    note="On a TV, Skrin fills the whole screen, with bigger text and a margin that keeps clear of the edges some TVs cut off. At a desk it runs in a window."
                    hint={
                      <>
                        Switch between them any time with <kbd>F11</kbd>, or{' '}
                        <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>T</kbd>.
                      </>
                    }
                  />
                )}
                {/* A written exception to "no quality presets" (owner,
                    2026-10-10; lightLook.ts): whether this device keeps up
                    with the effects is hardware, and Auto says what it saw. */}
                <ChoiceRow<LookSetting>
                  label="Look"
                  choices={[
                    { value: 'auto', label: 'Auto' },
                    { value: 'full', label: 'Full' },
                    { value: 'light', label: 'Light' },
                  ]}
                  value={look.setting}
                  onChange={setLook}
                  note="Light turns off blurs, shadows and the zoom on the highlighted picture, and scrolls without gliding, so a slow device keeps up."
                  more="Everything stays where it is, and the outline round the highlighted picture stays. Auto picks Light on a device with two processor cores or fewer, 2 GB of memory or less, or a screen that drew slowly when Skrin opened."
                  hint={
                    look.setting !== 'auto'
                      ? undefined
                      : look.measuring
                        ? 'Auto is still looking at how this device draws.'
                        : `Auto chose ${look.reason}.`
                  }
                />
                {/* One switch for every movement (movement.ts); Light and the
                    system's "reduce motion" turn it off by themselves. */}
                <ChoiceRow<MovementSetting>
                  label="Movement"
                  choices={[
                    { value: 'on', label: 'On' },
                    { value: 'off', label: 'Off' },
                  ]}
                  value={moveSetting}
                  onChange={(v) => {
                    setMoveSetting(v);
                    setMovement(v);
                  }}
                  note="A short fade when a title's page or a panel opens and closes, and the picture lifting as you move along a row. Off, everything just appears."
                  hint={
                    look.light
                      ? 'The Light look keeps movement off.'
                      : undefined
                  }
                />
                <ChoiceRow
                  label="High contrast"
                  choices={[
                    { value: 'off', label: 'Off' },
                    { value: 'on', label: 'On' },
                  ]}
                  value={contrast ? 'on' : 'off'}
                  onChange={(v) => {
                    setContrastState(v === 'on');
                    setContrast(v === 'on');
                  }}
                  note="For eyes that need it: every quiet line of text at full strength, the player's panels on solid black instead of see-through, and a thicker outline round what is highlighted."
                />
                <ChoiceRow
                  label="Theme music"
                  choices={[
                    { value: 'off', label: 'Off' },
                    { value: 'on', label: 'On' },
                  ]}
                  value={themeMusic ? 'on' : 'off'}
                  onChange={(v) => {
                    setThemeMusic(v === 'on');
                    void setSetting(THEME_MUSIC_KEY, v).catch((e) => setError(userError(e)));
                  }}
                  note="Plays a show's or film's own tune, softly, while its page is open."
                  hint="Nothing is downloaded, and a title with no such file is silent."
                  more="The tune is a theme.mp3 kept in the title's folder (theme-music or backdrops folders work too)."
                />
                <ChoiceRow
                  label="Up next"
                  choices={[
                    { value: 'off', label: 'Off' },
                    { value: 'on', label: 'On' },
                  ]}
                  value={upNext ? 'on' : 'off'}
                  onChange={(v) => {
                    setUpNext(v === 'on');
                    void setSetting(UP_NEXT_KEY, v).catch((e) => setError(userError(e)));
                  }}
                  note="Offers the next episode when the end credits start, and plays it when the episode ends."
                  hint="Off: the credits play with nothing over them, then the player closes. The next episode button still works."
                  more="A playlist still goes on to its next item. A scene after a film's credits is still offered."
                />
                <ChoiceRow
                  label="Still watching?"
                  choices={[
                    { value: 'off', label: 'Off' },
                    { value: 'on', label: 'On' },
                  ]}
                  value={stillWatching ? 'on' : 'off'}
                  onChange={(v) => {
                    setStillWatching(v === 'on');
                    void setSetting(STILL_WATCHING_KEY, v).catch((e) => setError(userError(e)));
                  }}
                  note="After three episodes in a row that played on by themselves, with nothing pressed, Skrin asks before starting the next one."
                  hint="So a show does not run on to the end of the season for nobody."
                />
                <ChoiceRow<SomethingMode>
                  label="Play something"
                  choices={[
                    { value: 'ask', label: 'Ask first' },
                    { value: 'now', label: 'Play at once' },
                  ]}
                  value={somethingAt}
                  onChange={(v) => {
                    setSomethingAt(v);
                    void setSetting(SOMETHING_MODE_KEY, v).catch((e) => setError(userError(e)));
                  }}
                  note="Ask first shows what Skrin picked, with Play, Another and Not now. Play at once starts the pick straight away."
                  hint="For the Play something button (Ctrl+S on Home, a genre or a shelf)."
                />
                {/* Only where the picture is in Skrin's window (Windows):
                    TV mode is always full screen, and Linux's mpv window
                    opens full screen by itself (GitHub #42). */}
                {startFullscreenOffered(can) && (
                  <ChoiceRow
                    label="Start videos in full screen"
                    choices={[
                      { value: 'off', label: 'Off' },
                      { value: 'on', label: 'On' },
                    ]}
                    value={startFullscreen ? 'on' : 'off'}
                    onChange={(v) => {
                      setStartFullscreen(v === 'on');
                      void setSetting(START_FULLSCREEN_KEY, v).catch((e) => setError(userError(e)));
                    }}
                    note="At a desk, a video goes straight to full screen as it starts, so the screen's refresh rate and HDR are matched at once."
                    hint="Off: it starts in the window, and F or a double click makes it full screen."
                    more="Leaving the player puts the window back. TV mode is always full screen."
                  />
                )}
                {/* Only where the window can become one (capabilities
                    `mini_player`: Windows). TV mode is always full screen,
                    so there minimising stays a plain minimise. */}
                {can?.mini_player && (
                  <ChoiceRow
                    label="Mini-player"
                    choices={[
                      { value: 'off', label: 'Off' },
                      { value: 'on', label: 'On' },
                    ]}
                    value={miniPlayer ? 'on' : 'off'}
                    onChange={(v) => {
                      setMiniPlayer(v === 'on');
                      void setSetting(MINI_PLAYER_KEY, v).catch((e) => setError(userError(e)));
                    }}
                    note="Minimising Skrin while something plays keeps it playing in a small window in the corner, on top of other windows."
                    hint="Off: minimising sends Skrin to the taskbar."
                    more="Drag it to move it, pull its edges to resize it, and press Restore, Back or Esc to put it back as it was. Not in TV mode, which always fills the screen."
                  />
                )}
                {/* The one rendering switch in the app, and it exists only
                    because the right answer depends on hardware this code
                    cannot see. Everything else the app decides for itself. */}
                {/* Not on Android: Media3 times its own frames, and the choice
                    is applied only where mpv is (usePlaybackEngine.ts). */}
                {can?.engine !== 'media3' && (
                <ChoiceRow
                  label="Frame timing"
                  choices={[
                    { value: 'audio', label: 'Match the sound' },
                    { value: 'display', label: 'Match the screen' },
                  ]}
                  value={displaySync ? 'display' : 'audio'}
                  onChange={(v) => {
                    setDisplaySync(v === 'display');
                    void setSetting(VIDEO_SYNC_KEY, v).catch((e) => setError(userError(e)));
                  }}
                  note="Keep Match the sound unless playback stutters slightly every few seconds; then try Match the screen."
                  hint={
                    <>
                      Neither fixes the steady judder of a 24-frames-a-second film on a 60 Hz
                      screen; Match the screen to the video, in Picture &amp; sound, does. Press{' '}
                      <kbd>I</kbd> while something plays to see what you are getting.
                    </>
                  }
                />
                )}
              </section>
              {can?.offers_player && <VideoPlayerSection linux={can.system === 'Linux'} />}
              </>
            )}

            {shown === 'picture' && (
              <>
                <UpgradeList />
                {/* Each part only where Skrin can do it (capabilities.ts):
                    a control that does nothing is worse than none. */}
                {can?.display_switching && (
                  <ScreenSection
                    onError={setError}
                    system={can.system}
                    stereoOutput={can.stereo_output}
                    inWindow={startFullscreenOffered(can)}
                  />
                )}
                {can?.equipment_detection && can.audio_direct && (
                  <SoundSection onError={setError} system={can.system} />
                )}
                {/* Where the system does picture and sound itself (Android):
                    one switch, and what the system does, said. */}
                {can?.system_output && <SystemOutputSection onError={setError} system={can.system} />}
                {can &&
                  !can.system_output &&
                  !(can.display_switching && can.equipment_detection && can.audio_direct) && (
                  <section className="settings-section">
                    <h2>Picture &amp; sound</h2>
                    <p className="settings-intro">{notYet(can)}</p>
                  </section>
                )}
                {can?.equipment_detection && <EquipmentSection system={can.system} />}
              </>
            )}

            {shown === 'intros' && (
              <>
                <section className="settings-section">
                  <h2>Intros &amp; credits</h2>
                  <ChoiceRow
                    label="Intros and end credits"
                    choices={[
                      { value: 'button', label: 'Show a Skip button' },
                      { value: 'auto', label: 'Skip them' },
                    ]}
                    value={autoSkip ? 'auto' : 'button'}
                    onChange={(v) => {
                      setAutoSkip(v === 'auto');
                      void setSetting('skip_mode', v).catch((e) => setError(userError(e)));
                    }}
                    note="Show a Skip button lets you choose each time. Skip them jumps straight past intros and end credits."
                    hint="Works for episodes where Skrin knows where they are. How it finds out is below."
                  />
                  <ChoiceRow
                    label="Next episode, credits unknown"
                    choices={CREDITS_TAIL_CHOICES.map((n) => ({
                      value: String(n),
                      label: n === 0 ? 'At the end' : `${n}s before`,
                    }))}
                    value={String(creditsTail)}
                    onChange={(v) => {
                      const next = Number(v);
                      setCreditsTail(next);
                      void setSetting(CREDITS_TAIL_KEY, v).catch((e) => setError(userError(e)));
                    }}
                    note="Where nothing has found the end credits, Skrin offers the next episode this long before the end."
                    hint="Where the credits are known, from detection or a chapter named for them, that is used instead. Never for movies, or for the last episode you have."
                  />
                </section>
                {/* The sources to set up, in the order they are trusted: Skiptro and
                    this app's own analysis both measure the exact file on this
                    disk, but only the analysis finds credits; TheIntroDB and
                    IntroDB.app were timed by people against some copy of the
                    episode, answer without reading the file at all, and are
                    the only ones that know recaps and a film's scene after
                    the credits. */}
                <section className="settings-section">
                  <h2>How Skrin finds them</h2>
                  <p className="settings-intro">
                    Where intros, recaps and end credits are, for the Skip button and for offering
                    the next episode.
                    {!can?.runs_programs &&
                      ` On ${can?.system ?? 'this system'} Skrin cannot listen to the episodes itself, so it asks the two services below the first time an episode or film plays.`}
                  </p>

                  {/* ffmpeg's listening: only where Skrin can run a program (not Android). */}
                  {can?.runs_programs && (
                    <>
                    <h3>Skrin listens for them</h3>
                    <ChoiceRow
                      label="Detect intros and credits"
                      choices={[
                        { value: 'on', label: 'After each scan' },
                        { value: 'off', label: 'Only when I press Detect' },
                      ]}
                      value={autoAnalyse ? 'on' : 'off'}
                      onChange={(v) => {
                        setAutoAnalyse(v === 'on');
                        void setSetting(AUTO_ANALYSE_KEY, v).catch((e) => setError(userError(e)));
                      }}
                      note="Skrin listens to a season's episodes for the music they share: the theme tune near the start, the closing music near the end."
                      hint="It works by itself: new episodes are checked after every scan. It takes a few minutes per season, once. Needs ffmpeg (below). When more than one source knows an episode, the most reliable one is used."
                      more="The only source that measures end credits, and the only one that works on episodes Skrin could not identify. Turning it off keeps everything already found."
                    />
                    <SetRow
                      label="Where ffmpeg is"
                      sub="Leave empty to use the one that comes with Skrin"
                      note="ffmpeg is a free program for reading video and audio. Skrin comes with its own; a path typed here is used instead."
                      hint="It is also used once per file to read the resolution, HDR and sound format shown on a title’s page."
                    >
                      <FocusInput
                        focusKey={FFMPEG_INPUT_KEY}
                        className="settings-input"
                        value={ffmpegPath}
                        onChange={setFfmpegPath}
                        placeholder="Skrin’s own"
                      />
                    </SetRow>
                    {/* Answered here rather than discovered during a detection
                        run. A wrong path used to stay silent for minutes and then
                        surface as somebody else's failure. */}
                    {ffmpeg && (
                      <p
                        className={
                          ffmpeg.available && !ffmpegProblemWords(ffmpeg)
                            ? 'settings-ok'
                            : 'settings-warn'
                        }
                      >
                        {ffmpeg.available
                          ? [ffmpegFoundWords(ffmpeg.resolved, ffmpeg.bundled), ffmpegProblemWords(ffmpeg)]
                              .filter(Boolean)
                              .join(' ')
                          : `Could not find ffmpeg (looked for "${ffmpeg.resolved}"). ` +
                            (ffmpegPath.trim()
                              ? 'Check the path, or leave the field empty to use the one that comes with Skrin. '
                              : 'The one that comes with Skrin is missing: installing Skrin again brings it back, or type the full path to another ffmpeg here. ') +
                            `Without it, this detection and the picture and sound details on a ` +
                            `title's page are skipped. Everything else works normally.`}
                      </p>
                    )}
                    <FfmpegLacks resolved={ffmpeg?.available ? ffmpeg.resolved : null} />
                    </>
                  )}

                  <h3>Times shared by other viewers</h3>
                  <ChoiceRow
                    label="Look up TheIntroDB"
                    choices={[
                      { value: 'off', label: 'Off' },
                      { value: 'on', label: 'On' },
                    ]}
                    value={introDb ? 'on' : 'off'}
                    onChange={(v) => {
                      setIntroDb(v === 'on');
                      void setSetting(INTRODB_ENABLED_KEY, v).catch((e) => setError(userError(e)));
                    }}
                    note="Intro and credit times shared by other viewers, looked up the first time you play an episode."
                    hint="Skrin sends only which episode it is. No account or key."
                    more="It answers straight away, without reading your files. Popular shows are covered far better than rare ones. Each answer is kept for a month, and your whole library is never looked up at once."
                  />
                  {/* Attribution they request; it costs one line. */}
                  <p className="settings-hint">
                    Segment data from <strong>TheIntroDB</strong>, <code>https://theintrodb.org</code>.
                  </p>

                  <ChoiceRow
                    label="Look up IntroDB"
                    choices={[
                      { value: 'off', label: 'Off' },
                      { value: 'on', label: 'On' },
                    ]}
                    value={introDbApp ? 'on' : 'off'}
                    onChange={(v) => {
                      setIntroDbApp(v === 'on');
                      void setSetting(INTRODB_APP_ENABLED_KEY, v).catch((e) =>
                        setError(userError(e))
                      );
                    }}
                    note="A second, separate collection of times shared by viewers. It fills what TheIntroDB does not know."
                    hint="Skrin sends only which film or episode it is, by its IMDb number. No account or key."
                    more="It is the only source that knows where a film has a scene after its credits. Each answer is kept for a month, and your whole library is never looked up at once."
                  />
                  {/* The attribution they ask for, in their words. */}
                  <p className="settings-hint">
                    Intro data provided by <strong>IntroDB</strong> (<code>introdb.app</code>).
                  </p>

                  {/* Skiptro is a program, and detecting now runs ffmpeg and Skiptro: neither where programs cannot run. */}
                  {can?.runs_programs && (
                    <>
                    <h3>An optional program</h3>
                    <SetRow
                      title="Skiptro"
                      note="Skiptro is a separate free program that is very good at finding intros (not credits). Where it and the built-in detection disagree about an intro, Skiptro wins. If you have not heard of it, you can leave this alone."
                    >
                      <FocusButton
                        className="btn-secondary"
                        onSelect={() => void openLink(SKIPTRO_URL)}
                      >
                        Open the Skiptro page ↗
                      </FocusButton>
                      <FocusButton
                        className="btn-secondary"
                        onSelect={() =>
                          void (async () => {
                            try {
                              const chosen = await open({
                                multiple: false,
                                filters: [{ name: 'Skiptro', extensions: ['exe'] }],
                              });
                              if (typeof chosen !== 'string') return;
                              setSkiptroPath(chosen);
                              await setSetting(SKIPTRO_PATH_KEY, chosen);
                              setNote('Skiptro location saved.');
                            } catch (e) {
                              setError(userError(e));
                            }
                          })()
                        }
                      >
                        {skiptroPath ? 'Change Skiptro location' : 'Choose Skiptro'}
                      </FocusButton>
                    </SetRow>
                    <p className="settings-hint">
                      {skiptroPath ? (
                        <>
                          Using <code>{skiptroPath}</code>. Skrin does not include Skiptro: it runs
                          the copy you installed after every scan that finds new episodes, and says
                          so after the scan if it has gone missing.
                        </>
                      ) : (
                        <>
                          Not set. Choose <code>skiptro.exe</code>, the command-line one, not{' '}
                          <code>Skiptro-Desktop.exe</code>.
                        </>
                      )}
                    </p>
                    {/* Only once Skiptro is set up: until then none of these do
                        anything, and three fields about a program someone has
                        never heard of are the clutter this page was cut down to
                        get rid of. Text fields rather than hard-coded, so a
                        change to Skiptro's command line is an edit here and not a
                        new build. They save themselves. */}
                    {skiptroPath && (
                      <div className="settings-subgroup">
                        <SetRow
                          label="How to run it"
                          sub="Leave it as it is unless Skiptro changes"
                          note="{dir} stands for the folder."
                        >
                          <FocusInput
                            className="settings-input"
                            value={scanArgs}
                            onChange={setScanArgs}
                            placeholder={DEFAULT_SKIPTRO_SCAN_ARGS}
                          />
                        </SetRow>
                        <SetRow
                          label="How to export"
                          sub="Leave empty"
                          note="Exporting writes a small extra file next to every episode with what Skrin already reads from Skiptro’s database. Only worth it if another player should read the same results; type export {dir} to switch it on."
                        >
                          <FocusInput
                            className="settings-input"
                            value={exportArgs}
                            onChange={setExportArgs}
                            placeholder="not run"
                          />
                        </SetRow>
                        <SetRow label="Skiptro’s database" sub="Only if you moved it">
                          <FocusInput
                            className="settings-input"
                            value={skiptroDbPath}
                            onChange={setSkiptroDbPath}
                            placeholder="%APPDATA%\Skiptro\skiptro.db"
                          />
                        </SetRow>
                      </div>
                    )}

                    {/* One button for every TV folder, running every source that
                        is set up. TV folders only: the method is "what do these
                        episodes have in common", which a movies folder cannot
                        answer. */}
                    <h3>Detect now</h3>
                    {tvRoots.length === 0 ? (
                      <p className="choice-note">
                        Add a TV folder under Library to detect intros and credits in it.
                      </p>
                    ) : (
                      <>
                        {/* While detection runs, this same button stops it: a Stop
                            that appeared in its place would take the remote's
                            focus with it when detection ended. */}
                        <SetRow
                          title="Detect now"
                          note="Looks for intros and credits in all your TV folders now. Only needed after changing something above. Nothing is written next to your videos."
                        >
                          <FocusButton
                            className="btn-secondary"
                            disabled={detecting === null && scan?.stage === 'detecting'}
                            onSelect={() =>
                              detecting !== null ? stopDetecting() : void runDetect(tvRoots)
                            }
                          >
                            {detecting !== null ? 'Stop detecting' : 'Detect now'}
                          </FocusButton>
                        </SetRow>
                        <ul className="detect-folders">
                          {tvRoots.map((root) => {
                            const waiting = backlog[root.id] ?? 0;
                            const outcome = detectOutcomes[root.path];
                            return (
                              <li key={root.id}>
                                <code>{root.path}</code>
                                <span className="muted">
                                  {detecting === root.path
                                    ? ' · detecting'
                                    : waiting > 0
                                      ? ` · ${count(waiting, 'episode')} to analyse`
                                      : backlog[root.id] === 0
                                        ? ' · all analysed'
                                        : ''}
                                </span>
                                {detecting === root.path && detectLine && (
                                  <span className="settings-progress">{detectLine}</span>
                                )}
                                {detecting !== root.path && outcome && (
                                  <span
                                    className={outcome.failed ? 'detect-failed' : 'settings-progress'}
                                  >
                                    {outcome.text}
                                  </span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </>
                    )}
                    </>
                  )}

                </section>
              </>
            )}

            {shown === 'subtitles' && (
              <>
                <section className="settings-section">
                  <h2>Language</h2>
                  <LanguageSection onError={setError} />
                  <DetailsLanguageRow onError={setError} />
                  <ForcedSubtitleRows onError={setError} />
                  <AccessibleTrackRows onError={setError} />
                  <OpenSubtitlesSection />
                </section>
                <section className="settings-section">
                  <h2>How subtitles look</h2>
                  <SubtitleStyleRows onError={setError} />
                </section>
              </>
            )}

            {shown === 'tracking' && (
              <>
                <section className="settings-section">
                  <h2>Watch history</h2>
                  <p className="settings-intro">
                    Skrin can add what you finish to a watch history online, on SIMKL or Trakt.
                    Both are optional, free, and work without each other.
                  </p>
                </section>
                <AccountSection service="simkl" />
                <AccountSection service="trakt" />
                <ImportWatchedSection />
                {/* Needs the Discord program on this device. */}
                {can && can.engine !== 'media3' && <DiscordSection onError={setError} />}
              </>
            )}

            {shown === 'ratings' && (
              <>
                <section className="settings-section">
                  <h2>Posters &amp; ratings</h2>
                  <p className="settings-intro">
                    {!BUILTIN_TMDB_KEY
                      ? 'Without a TMDB key, movies are identified through Wikidata: details and ' +
                        'a description, but no posters. A free TMDB key adds posters, ' +
                        'backdrops and cast.'
                      : builtinRejected
                        ? 'TMDB no longer accepts the key Skrin came with. Until an update ' +
                          'brings a new one, new movies are identified through Wikidata, ' +
                          'without posters. A free key of your own brings them back.'
                        : 'Skrin looks up movies and TV shows on TMDB with a key of its own, ' +
                          'so there is nothing to set up. You can use your own free key instead.'}
                  </p>
                  <SetRow
                    title="Posters & ratings"
                    note="Keys save as you type. A new key is used for titles identified from now on; titles already in the library keep what they have until they are looked up again."
                  >
                    <FocusButton className="btn-secondary" onSelect={() => void openLink(TMDB_KEY_URL)}>
                      Get a free TMDB key ↗
                    </FocusButton>
                    {keysSaved && <span className="muted">Saved.</span>}
                  </SetRow>
                  {keyError && <div className="settings-error" role="alert">{keyError}</div>}
                  <SetRow
                    label={BUILTIN_TMDB_KEY ? 'Your own TMDB key' : 'TMDB key'}
                    sub={
                      BUILTIN_TMDB_KEY && !builtinRejected
                        ? 'Optional, used instead of Skrin’s'
                        : 'Posters, backdrops, cast and episode pictures'
                    }
                    note="Keys save as you type. A new key is used for titles identified from now on; titles already in the library keep what they have until they are looked up again."
                  >
                    {/* Masked. This screen is routinely on a television, and a
                        key on a 60-inch panel in a living room is not private. */}
                    <FocusInput
                      focusKey={TMDB_KEY_INPUT_KEY}
                      className="settings-input"
                      value={tmdbKey}
                      onChange={(v) => editKey('tmdb_api_key', v)}
                      type="password"
                      placeholder={
                        BUILTIN_TMDB_KEY && !builtinRejected ? 'Not needed' : 'Paste your TMDB key'
                      }
                    />
                  </SetRow>
                  <SetRow
                    label="OMDb key"
                    sub="Optional"
                    note="An OMDb key adds Rotten Tomatoes scores to a title’s page, and helps identify movies."
                    hint="A free key allows 1,000 lookups a day and Skrin uses at most 500, so a large library fills in over a few days."
                  >
                    <FocusInput
                      className="settings-input"
                      value={omdbKey}
                      onChange={(v) => editKey('omdb_api_key', v)}
                      type="password"
                      placeholder="Paste your OMDb key"
                    />
                  </SetRow>
                  {/* Attribution TMDB require wherever their data is shown, and
                      TVmaze's licence asks for. The logo is TMDB's own unmodified
                      SVG, served from the app rather than hotlinked. */}
                  <div className="settings-attribution">
                    <img src="/tmdb.svg" alt="TMDB" className="tmdb-logo" />
                    <p className="muted">
                      This product uses TMDB and the TMDB APIs but is not endorsed, certified,
                      or otherwise approved by TMDB. TV data also from <strong>TVmaze</strong>.
                      Movies found without a TMDB key: data from <strong>Wikidata</strong>, and
                      descriptions from <strong>Wikipedia</strong> under CC BY-SA 4.0.
                    </p>
                    {/* The exact statement IMDb's terms for its ratings file
                        require. */}
                    <p className="muted">
                      IMDb ratings: Information courtesy of IMDb (https://www.imdb.com). Used with
                      permission.
                    </p>
                    {/* OMDb's data is CC BY-NC 4.0, which asks for a credit. */}
                    <p className="muted">
                      Rotten Tomatoes scores from <strong>OMDb</strong>, with your own key, under
                      CC BY-NC 4.0.
                    </p>
                  </div>
                </section>

              </>
            )}

            {shown === 'privacy' && (
              <>
                <KeepOnDeviceSection onGo={(id) => goToSection(id as SectionId)} />
                <ProxySection />
                <WhatLeavesSection
                  sectionNames={SECTION_NAMES}
                  onGo={(id) => goToSection(id as SectionId)}
                />
              </>
            )}

            {shown === 'advanced' && (
              <>
                <section className="settings-section">
                  <h2>Updates</h2>
                  {version && <p className="settings-intro">This is Skrin {version} (formerly Kinema).</p>}
                  {update && !offline && <UpdateNotice update={update} />}
                  {offline ? (
                    <p className="settings-intro">
                      {onThisSystem(
                        'Look for new versions: Off: Keep everything on this computer is on (Settings, ' +
                          'Privacy). New versions are on skrin.org.'
                      )}
                    </p>
                  ) : (
                  <ChoiceRow
                    label="Look for new versions"
                    choices={[
                      { value: 'off', label: 'Off' },
                      { value: 'on', label: 'On' },
                    ]}
                    value={checkUpdates ? 'on' : 'off'}
                    onChange={(v) => {
                      setCheckUpdates(v === 'on');
                      void setSetting(UPDATE_CHECK_KEY, v).catch((e) => setError(userError(e)));
                    }}
                    note="When Skrin starts, it asks GitHub for the number of the latest version and says here if there is a newer one. Nothing is downloaded until you press Update."
                  />
                  )}
                </section>

                <section className="settings-section">
                  <h2>Storage</h2>
                  <SetRow
                    label="Posters and backgrounds"
                    sub={art ? `${count(art.files, 'image')}, ${formatBytes(art.bytes)}` : undefined}
                    note="Posters and backgrounds are kept on this device so browsing works offline. Clearing them is safe: they download again."
                  >
                    <FocusButton
                      className="btn-secondary"
                      onSelect={() =>
                        void (async () => {
                          try {
                            const removed = await clearArtworkCache();
                            await refresh();
                            setNote(`Removed ${count(removed, 'cached image')}.`);
                          } catch (e) {
                            setError(userError(e));
                          }
                        })()
                      }
                    >
                      Clear artwork cache
                    </FocusButton>
                  </SetRow>
                </section>

                <SeekPreviewSection />

                <section className="settings-section">
                  <h2>Sharing with other media apps</h2>
                  <SetRow
                    title="Sharing with other media apps"
                    note=".nfo files are small text files next to a video that say what it is. Kodi, MediaElch and tinyMediaManager read and write them. Skrin reads them and trusts them over its own guess, which makes one the quickest fix for a movie it keeps getting wrong. It can also write them for other apps to read."
                    hint="Writing leaves existing .nfo files alone unless you choose Replace every one, and skips folders it cannot write to."
                  >
                    <FocusButton
                      className="btn-secondary"
                      disabled={writingNfo}
                      onSelect={() => void exportNfo(false)}
                    >
                      {writingNfo ? 'Writing…' : 'Write the missing ones'}
                    </FocusButton>
                    <ConfirmButton
                      className="btn-secondary"
                      disabled={writingNfo}
                      confirmLabel="Yes, replace them all"
                      onConfirm={() => void exportNfo(true)}
                    >
                      Replace every one
                    </ConfirmButton>
                  </SetRow>
                </section>

                <StepDownSection />
                <MoveSection />
                <CopySection />
                <BackupSection />

                <section className="settings-section">
                  <h2>Developer tools</h2>
                  <SetRow
                    title="Developer tools"
                    note={
                      'For working on Skrin itself, and made for a mouse. For a bug report, Send a report puts what it needs in one file.'
                    }
                  >
                    <FocusButton
                      className="btn-secondary"
                      onSelect={() => setPanel((p) => (p === 'developer' ? 'none' : 'developer'))}
                    >
                      {panel === 'developer' ? 'Hide developer tools' : 'Show developer tools'}
                    </FocusButton>
                    {(can?.opens_folders || can?.shares_files) && (
                      <FocusButton className="btn-secondary" onSelect={() => void makeReport()}>
                        Send a report
                      </FocusButton>
                    )}
                    {can?.opens_folders && (
                      <FocusButton
                        className="btn-secondary"
                        onSelect={() => void openLogFolder().catch((e) => setError(userError(e)))}
                      >
                        Open log folder
                      </FocusButton>
                    )}
                  </SetRow>
                  {report && (
                    <FocusGroup kind="row" className="settings-row">
                      <FocusButton
                       
                        className="btn-secondary"
                        onSelect={() => void openReportForm().catch((e) => setError(userError(e)))}
                      >
                        Open the report form
                      </FocusButton>
                      {report.path && (
                        <FocusButton
                         
                          className="btn-secondary"
                          onSelect={() =>
                            void showReport(report.path as string).catch((e) => setError(userError(e)))
                          }
                        >
                          Show the file
                        </FocusButton>
                      )}
                    </FocusGroup>
                  )}
                  {(can?.opens_folders || can?.shares_files) && (
                    <p className={report?.failed ? 'settings-warn' : report ? 'settings-ok' : 'settings-hint'}>
                      {report?.text ?? reportWords(!can.opens_folders)}
                    </p>
                  )}
                  <AccountAppFields />
                  {fetching && <ReportCard path={fetching} onClose={() => setFetching(null)} />}
                </section>

                {panel === 'developer' && (
                  <div className="settings-developer">
                    <Suspense fallback={null}>
                      <LibraryView />
                    </Suspense>
                  </div>
                )}
              </>
            )}
          </SectionContent>
        </FocusGroup>
        )}
      </div>
    </FocusProvider>
  );
}

/**
 * The open section, as a focus container of its own, so Up and Down move
 * within it and only Left reaches the list.
 *
 * With the section's controls loose beside the list, Up compared the item
 * above with the list as a whole, and the list — sticky, so always level
 * with the top of the screen — won whenever the item above was further away
 * (a TV's height, Library's last item). Inside a container the item above is
 * found first; past the first item Up goes on to the bar at the top, as it
 * did. Right from the list comes back to where one was in the section.
 */
function SectionContent({
  section,
  landing,
  children,
}: {
  section: string;
  landing?: string;
  children: ReactNode;
}) {
  // A column of the section's controls and rows (round 7): Up and Down go
  // from one to the next in the order they are drawn, Right only along a row
  // (the owner's "neighbours only", NAV-MAP 2026-10-11). Left from the left
  // edge reaches the list, and Up from the top row the bar. Coming back from
  // the list lands on the control it left.
  const { ref, focusKey } = useNavGroup(
    { kind: 'column', remember: true, current: landing },
    { focusKey: 'settings-content' }
  );
  return (
    <FocusProvider value={focusKey}>
      <div className="settings-content" data-section={section} ref={ref}>
        {children}
      </div>
    </FocusProvider>
  );
}

/**
 * The section list, as a focus container of its own.
 *
 * Left from a setting used to go to whichever list entry happened to be
 * level with it — often not the open section. As one container, the list is
 * a single thing to arrive at, and arriving always lands on the open section.
 */
function SectionList({
  section,
  reviewCount,
  hasUpdate,
  version,
  onChoose,
  searching,
  search,
}: {
  section: SectionId;
  reviewCount: number;
  hasUpdate: boolean;
  /** Under the list, on every page of Settings (GitHub #27): it used to be
   * only under Advanced → Updates, where nobody looked for it. */
  version: string | null;
  onChoose: (id: SectionId) => void;
  /** Matches are shown, not a section: none is marked open. */
  searching: boolean;
  /** The search box, at the top of the list: Up from the first section. */
  search: ReactNode;
}) {
  const { ref, focusKey } = useNavGroup(
    { kind: 'column', current: `settings-nav:${section}` },
    { focusKey: 'settings-nav' }
  );

  return (
    <FocusProvider value={focusKey}>
      {/* Sticky beside the section, so on screen as it is: going to it moves
          the page only if the ring would be out of sight. It used to take the
          page to its top, and Right then scrolled all the way back down. */}
      <nav className="settings-nav" aria-label="Settings sections" ref={ref} data-scroll="nearest">
        {search}
        {SECTIONS.map(([id, label]) => (
          <FocusButton
            key={id}
            focusKey={`settings-nav:${id}`}
            className={section === id && !searching ? 'active' : ''}
           
            onSelect={() => onChoose(id)}
          >
            {label}
            {id === 'library' && reviewCount > 0 && <span className="nav-badge">{reviewCount}</span>}
            {id === 'advanced' && hasUpdate && <span className="nav-dot" />}
          </FocusButton>
        ))}
        {version && <p className="settings-version">Skrin {version}</p>}
      </nav>
    </FocusProvider>
  );
}

