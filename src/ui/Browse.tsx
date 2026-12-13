/**
 * The browsing shell: home, search and detail, plus handoff to the player.
 *
 * Search filters the already-loaded titles rather than querying — a personal
 * library is small enough that instant local filtering beats a round trip, and
 * it keeps typing responsive on a TV remote.
 */
import { describeError, userError } from './errors';
import { scanBarWords } from '../library/scanWords';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Home, { HERO_PLAY_FOCUS_KEY } from './Home';
import { SCAN_IGNORE_KEY, SCAN_OK_KEY, SCAN_REMOVE_KEY } from './HomeNotices';
import TitleDetailView from './TitleDetail';
import CardGrid from './CardGrid';
import LetterRail from './LetterRail';
import { LETTERS_FROM, lettersIn } from './letterJump';
import FocusButton from './FocusButton';
import Settings, { type SettingsTarget } from './Settings';
import { SETUP_PAGES_KEY } from './SetupPages';
import { currentFocusKey, returnFocusTo } from './focus';
import { backKeeping, current, forward, navigate, open, replace, type Entry } from './history';
import { TAB_EVENT } from './gamepad';
import { useFocusGroup, useNavGroup } from './focusGroups';
import { FocusScreen } from './focusEngine';
import { navFocus, navFocused, useLanding } from './focusStore';
import FocusGroup, { FocusProvider } from './FocusGroup';
import FocusInput from './FocusInput';
import TileGrid from './TileGrid';
import { setShortcutsOpen } from './shortcutsState';
import Player from '../player/Player';
import {
  continueWatching,
  episodeLabel,
  firstUnwatchedEpisode,
  dismissContinue,
  traktResumeSync,
  type ContinueItem,
  type PlaybackTarget,
} from '../player/api';
import { cacheArtwork, getSetting, setSetting } from '../metadata/api';
import { refreshReviewCount, useReviewCount } from '../metadata/reviewCount';
import { applyUpgrades, dismissUpgrades, readUpgrades, type Upgrade } from './qualityNotice';
import { dismissFfmpegNotice, readFfmpegNotice } from './ffmpegNotice';
import { ffmpegInstalled, useFfmpegInstall } from './ffmpegInstallState';
import { needsOwnTmdbKey } from '../metadata/builtinKey';
import { availableUpdate } from './updates';
import {
  EMPTIED_IGNORED_KEY,
  emptiedErrors,
  emptiedFolder,
  lookupsUnreachable,
  parseIgnored,
  scanTrouble as describeScanTrouble,
  withoutIgnored,
  type ScanTrouble,
} from './scanTrouble';
import { removeEmptiedFolder } from '../library/missingFile';
import { runScanPipeline, useScanStatus } from '../library/pipeline';
import { setPlaybackActive } from '../library/playback';
import { getTitleDetail, listTitles, powerAction, type Title } from './api';
import { listLibraryRoots, type LibraryRoot } from '../library/api';
import {
  dismissContinueVideo,
  listAllVideos,
  searchVideos,
  videoName,
  videoTarget,
  type VideoItem,
} from '../library/videos';
import { LibraryPage, VideosPage, VideoTile } from './VideosPages';
import { PlaylistPage, PlaylistsPage } from './PlaylistsPages';
import FoldersPage, { type FolderSpot } from './FoldersPage';
import { launchRequest, listenForVideos, targetFor, type OpenRequest } from '../library/opened';
import { keepSame } from './keepSame';
import { searchTitles, type SearchHit } from './search';
import {
  arrangeGrid,
  sortName,
  formatGridSetting,
  GRID_SORTS,
  gridSettingKey,
  parseGridSetting,
  type GridArrangement,
} from './gridSort';
import OnScreenKeyboard from './OnScreenKeyboard';
import { FilterBar, FilterButton, NothingMatches, filterTitles, typesALetter, typingElsewhere, usePageFilter } from './pageFilter';
import { isTvMode, useTvMode } from './tv';
import LeaveDialog from './LeaveDialog';
import CardMenuHost from './CardMenu';
import CollectionPage from './CollectionPage';
import PersonPage from './PersonPage';
import PlaySomething from './PlaySomething';
import { isPlaySomethingKey, type Pool } from './somethingPick';
import { drawPick, readSomethingMode } from './somethingAtOnce';
import { registerSelfTestPlay, runSelfTest, selfTestPlan } from '../selftest';
import { fileState, startEngine } from '../player/engine';
import MissingFile, { type MissingTarget } from './MissingFile';
import { ProfileLetter } from './ProfilePicker';
import SettingsLock from './SettingsLock';
import {
  currentProfile,
  loadProfiles,
  nameOf,
  profilesNow,
  requestSwitch,
  settingsLocked,
  useProfiles,
} from '../profiles/profiles';
import { childCanPlay, pathInRoots, rootAllowed, rulesOf, titleAllowed } from '../profiles/child';
import { leftText, timeIsUp, useWatchLeft } from '../profiles/watchTime';
import { systemCountry } from './ageRating';
import TimesUp from './TimesUp';
import './ui.css';

/** The nav entries, in order. Detail and player are reached, not navigated to. */
type NavTarget = 'home' | 'movies' | 'tv' | 'library' | 'search' | 'settings';

/** The top bar, in order. Movies and TV shows open the whole shelf as a grid. */
const NAV_ITEMS: [NavTarget, string][] = [
  ['home', 'Home'],
  ['movies', 'Movies'],
  ['tv', 'TV shows'],
  // Everything else — Videos folders, and later Folders and Playlists — is a
  // tile on this page, so the bar never grows again (LOCAL-MEDIA.md, decision 1).
  ['library', 'Library'],
  ['search', 'Search'],
  ['settings', 'Settings'],
];

/** The three nav views carry no payload, which is exactly what makes them nav. */
type View =
  // `section` opens Settings on the review queue, or on the TMDB key field,
  // from the notices on Home.
  | { name: 'home' | 'library' | 'search' | 'settings'; section?: SettingsTarget }
  // One Videos folder, from a tile on the Library page.
  | { name: 'videos'; root: LibraryRoot }
  // Library → Playlists, and one playlist (PlaylistsPages.tsx).
  | { name: 'playlists' }
  | { name: 'playlist'; id: number }
  // Library → Folders, and where in it (FoldersPage.tsx).
  | { name: 'folders'; at: FolderSpot | null }
  | { name: 'detail'; title: Title }
  // Ids rather than the titles themselves, so the grid keeps showing current
  // rows after a reload rather than a snapshot taken when it was opened.
  // `kind` is a whole shelf from the top bar, read live from the library.
  | { name: 'grid'; heading: string; titleIds?: number[]; kind?: 'movie' | 'series' }
  // A smart collection (CollectionPage.tsx): a kept one by id, or a new one.
  | { name: 'collection'; id: string | null; kind?: 'movie' | 'series' }
  // An actor's page (PersonPage.tsx), from a title's cast: TMDB's id.
  | { name: 'person'; id: string; personName: string }
  | { name: 'player'; target: PlaybackTarget };


const NAV_FOCUS_KEY = 'top-nav';
const GRID_FOCUS_KEY = 'grid-view';

/** The ring is on one of the scan notice's buttons: it goes to Play when the notice does. */
const onScanNotice = () => [SCAN_OK_KEY, SCAN_IGNORE_KEY, SCAN_REMOVE_KEY].includes(navFocused() ?? '');

export default function Browse() {
  const [titles, setTitles] = useState<Title[]>([]);
  /**
   * Whether the library has been read at least once. Until it has, "no
   * titles" means "not asked yet", not "empty" — and Home must not show the
   * first-run panel for it. It did, for about a second at every launch, and
   * that panel's focus claim was what left the remote dead afterwards.
   */
  const [loaded, setLoaded] = useState(false);
  const [resumable, setResumable] = useState<ContinueItem[]>([]);
  /** The library folders; the Library page's tiles are the Videos ones. */
  const [roots, setRoots] = useState<LibraryRoot[]>([]);
  // Started for a video (opened.ts): the player first, Home only beneath it.
  // A child needs the allowed folders and titles before even a recovered file can play.
  const childAtLaunch = currentProfile(profilesNow())?.is_child;
  const pendingLaunch = useRef(childAtLaunch ? launchRequest() : null);
  const [stack, setStack] = useState<Entry<View>[]>(() => {
    const home: Entry<View> = { view: { name: 'home' }, returnFocus: null };
    const opened = childAtLaunch ? null : launchRequest();
    return opened ? [home, { view: { name: 'player', target: opened.target }, returnFocus: null }] : [home];
  });
  const view = current(stack);
  /**
   * Skrin was started to play a file: when it is done — it ends, or Back —
   * Skrin closes rather than showing Home (LOCAL-MEDIA.md, decision 2).
   * Already running when a file came, it goes back to where it was.
   */
  const closeWhenDone = useRef(!childAtLaunch && !!launchRequest()?.launched);
  const [closing, setClosing] = useState(false);

  /** Open a view on top of this one; Back returns here, to `from`. */
  const openView = useCallback((next: View, from: string | null = currentFocusKey()) => {
    const scrollTop = document.querySelector('.browse')?.scrollTop;
    setStack((s) => open(s, next, from, scrollTop));
  }, []);

  /**
   * Stable, so the memoised rails and cards (Rail.tsx, Card.tsx) are not drawn
   * again by every render of the shell for a callback that only looks new.
   */
  const openDetail = useCallback((title: Title) => openView({ name: 'detail', title }), [openView]);
  const openGrid = useCallback(
    (heading: string, list: Title[]) =>
      openView({ name: 'grid', heading, titleIds: list.map((t) => t.id) }),
    [openView]
  );

  /**
   * The steps Back left, for Forward (history.ts). Any other move — opening
   * something, a top-bar place — makes them stale, as a browser's are.
   */
  const ahead = useRef<Entry<View>[]>([]);
  /** The stack Back or Forward last set; a different one came another way. */
  const steppedTo = useRef<Entry<View>[] | null>(null);
  useEffect(() => {
    if (stack !== steppedTo.current) ahead.current = [];
  }, [stack]);

  const goBack = useCallback(() => {
    const moved = backKeeping(stack, ahead.current, (v) => v.name !== 'player');
    const next = moved.stack;
    if (next === stack) return;
    ahead.current = moved.ahead;
    steppedTo.current = next;
    setStack(next);
    // Home entered from the top bar has nothing remembered; the ring would
    // otherwise stay up on the nav button that was pressed to leave it.
    returnFocusTo(next[next.length - 1].returnFocus ?? HERO_PLAY_FOCUS_KEY, next[next.length - 1].scrollTop);
  }, [stack]);

  const goForward = useCallback(() => {
    const scrollTop = document.querySelector('.browse')?.scrollTop;
    const moved = forward(stack, ahead.current, currentFocusKey(), scrollTop);
    if (moved.stack === stack) return;
    ahead.current = moved.ahead;
    steppedTo.current = moved.stack;
    setStack(moved.stack);
  }, [stack]);
  /** The Close / Sleep / Shut down dialog, TV mode only (LeaveDialog.tsx). */
  const [leaving, setLeaving] = useState(false);
  /** Play something's answer is up, picking from this. */
  const [something, setSomething] = useState<Pool | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** The startup scan could not run at all. Not an error — see below. */
  const [scanFailed, setScanFailed] = useState<ScanTrouble | null>(null);
  /** The startup scan's problems, put into words as they stand (scanTrouble.ts). */
  const [scanErrors, setScanErrors] = useState<string[]>([]);
  /** Videos Skrin would not guess at, for the notice on Home and the badge. */
  const reviewCount = useReviewCount();
  const scanTrouble = scanFailed ?? describeScanTrouble(scanErrors, reviewCount > 0);
  const dismissScanTrouble = useCallback(() => {
    // OK by remote takes its own notice away, with the ring to Play rather
    // than the next notice's button. A click with the ring elsewhere leaves
    // it there.
    if (onScanNotice()) navFocus(HERO_PLAY_FOCUS_KEY);
    setScanFailed(null);
    setScanErrors([]);
  }, []);
  /** What the equipment could do that is switched off — see qualityNotice.ts. */
  const [upgrades, setUpgrades] = useState<Upgrade[]>([]);
  const [keyRejected, setKeyRejected] = useState(false);
  /** ffmpeg cannot be found and the notice has not been waved away. */
  const [ffmpegMissing, setFfmpegMissing] = useState(false);
  /** Installed with the notice's own button: the notice goes at once. */
  const ffmpegJustInstalled = ffmpegInstalled(useFfmpegInstall().report);
  /** A newer Skrin, for the dot on Settings. */
  const [hasUpdate, setHasUpdate] = useState(false);
  /** The setup pages are up on Home (SetupPages.tsx). */
  const [setupOpen, setSetupOpen] = useState(false);
  /** Whether a launch has looked for setup pages left unfinished. */
  const setupLooked = useRef(false);

  // Once per launch, and never under a self-test, which must not touch the
  // network for anything it was not asked to.
  useEffect(() => {
    let live = true;
    void selfTestPlan()
      .then((plan) => (plan || closeWhenDone.current ? null : availableUpdate()))
      .then((release) => live && setHasUpdate(release !== null));
    return () => {
      live = false;
    };
  }, []);

  /**
   * Every Play from the browsing views comes through here. It used to hold
   * the first film back for a one-time question about the sound; that is a
   * notice on Home now, and nothing stands between Play and the film.
   */
  /**
   * …except a library file that is not there: Skrin looks for it first
   * (MissingFile.tsx) — moved, offline, or gone. One look at the file on each
   * Play; an address, a share or a video from outside goes straight on.
   */
  const [missing, setMissing] = useState<MissingTarget | null>(null);
  /** Where the ring was when Play was pressed on a missing file: Back returns there. */
  const missingFrom = useRef<string | null>(null);
  /** A child's watch time is used: "Time's up" instead, with what was asked for. */
  const [timesUp, setTimesUp] = useState<PlaybackTarget | null>(null);
  // A stale card or playlist can still name a different copy of an allowed title.
  const canPlay = useCallback(
    (target: PlaybackTarget) => {
      const now = profilesNow();
      if (!currentProfile(now)?.is_child) return true;
      if (childCanPlay(target, roots.filter((r) => now.roots.includes(r.id)), titles)) return true;
      setError("This video isn't available on this profile.");
      return false;
    },
    [roots, titles]
  );
  const startNow = useCallback(
    (target: PlaybackTarget) => {
      if (!canPlay(target)) return;
      const from = currentFocusKey();
      const fileId = target.fileId;
      if (fileId === null || target.resumeByPath) {
        openView({ name: 'player', target }, from);
        return;
      }
      void fileState(target.path).then((state) => {
        if (state !== 'missing') {
          openView({ name: 'player', target }, from);
          return;
        }
        if (currentProfile(profilesNow())?.is_child) {
          setError("This video is missing. Ask a grown-up to find it in the library.");
          return;
        }
        missingFrom.current = from;
        setMissing({ ...target, fileId });
      });
    },
    [openView, canPlay]
  );
  const startPlayback = useCallback(
    (target: PlaybackTarget) => {
      // A child's profile: nothing new starts once today's time is used.
      if (currentProfile(profilesNow())?.is_child) {
        void timeIsUp().then((up) => (up ? setTimesUp(target) : startNow(target)));
        return;
      }
      startNow(target);
    },
    [startNow]
  );
  useEffect(() => {
    const request = pendingLaunch.current;
    if (!loaded || !request) return;
    pendingLaunch.current = null;
    if (!canPlay(request.target)) return;
    closeWhenDone.current = request.launched;
    startPlayback(request.target);
  }, [loaded, canPlay, startPlayback]);
  /** Put into words when a missing file is taken out of the library. */
  const [removedNote, setRemovedNote] = useState<string | null>(null);
  // A line, not a notice to answer: it goes by itself (and on a click).
  useEffect(() => {
    if (!removedNote) return;
    const id = window.setTimeout(() => setRemovedNote(null), 10_000);
    return () => window.clearTimeout(id);
  }, [removedNote]);

  /**
   * A video opened while Skrin runs — passed on by a second Skrin started
   * for it, or dropped on the window. It plays on top of whatever is open, and
   * Back returns there; over a film already playing, it takes its place.
   */
  useEffect(
    () =>
      listenForVideos(({ target }: OpenRequest) => {
        // Opening files from outside is not a child's (PROFILES.md §3).
        if (currentProfile(profilesNow())?.is_child) {
          console.warn("profiles: a video from outside is not opened on a child's profile");
          return;
        }
        const from = currentFocusKey();
        setStack((s) =>
          current(s).name === 'player'
            ? replace(s, { name: 'player', target })
            : open(s, { name: 'player', target }, from)
        );
      }),
    []
  );

  /**
   * The player moving on — Up next, Next, Previous — in place, without a step.
   * Once it has moved on to another episode of a show, Back goes to that
   * show's page rather than to wherever the first episode was started (Home's
   * Continue rail, say): the show is what is being watched now. A playlist or
   * a Videos folder keeps going back to where it was started.
   */
  const moveOn = useCallback(
    (target: PlaybackTarget) =>
      setStack((s) => {
        const next = replace<View>(s, { name: 'player', target });
        const show =
          target.titleId !== null && !target.playlist && !target.video
            ? titles.find((t) => t.id === target.titleId && t.kind === 'series')
            : undefined;
        const below = next.length > 1 ? next[next.length - 2].view : null;
        if (!show || (below?.name === 'detail' && below.title.id === show.id)) return next;
        return [
          ...next.slice(0, -1),
          { view: { name: 'detail', title: show }, returnFocus: null },
          next[next.length - 1],
        ];
      }),
    [titles]
  );
  const playOn = useCallback(
    (target: PlaybackTarget) => {
      if (!canPlay(target)) return;
      // A child's time used: what plays finishes, and nothing new starts.
      if (currentProfile(profilesNow())?.is_child) {
        void timeIsUp().then((up) => {
          if (!up) return moveOn(target);
          setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
          setTimesUp(target);
        });
        return;
      }
      moveOn(target);
    },
    [moveOn, canPlay]
  );

  /** Leaving the player: Back, or Skrin closes if it was started for the file. */
  const exitPlayer = useCallback(() => {
    if (closeWhenDone.current) setClosing(true);
    else goBack();
  }, [goBack]);

  // The player has gone by now, and with it the save of where the video was
  // left (useProgressSave's cleanup). A moment for that to be written, then
  // Skrin closes.
  useEffect(() => {
    if (!closing) return;
    const id = window.setTimeout(() => {
      void powerAction('close').catch((e) => console.warn('could not close Skrin', e));
    }, 300);
    return () => window.clearTimeout(id);
  }, [closing]);

  const shellRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      // Pages left half-way when the app was closed open again, read with the
      // first list so Home never shows the library for a moment before them.
      const setup = setupLooked.current ? null : getSetting(SETUP_PAGES_KEY).catch(() => null);
      setupLooked.current = true;
      const [list, resume, setupState, folders] = await Promise.all([
        listTitles(),
        continueWatching(20),
        setup,
        listLibraryRoots(),
      ]);
      // A child's profile sees its own folders and titles only (child.ts).
      // A merge replaces the selected folder IDs while Settings is open.
      const now = currentProfile(profilesNow())?.is_child ? await loadProfiles() : profilesNow();
      const rules = rulesOf(currentProfile(now), now.roots);
      const country = rules ? await systemCountry() : null;
      const ownFolders = rules ? folders.filter((r) => rootAllowed(r.id, rules)) : folders;
      setRoots((shown) => keepSame(shown, ownFolders, (r) => r.id));
      if (setupState === 'open') setSetupOpen(true);
      // A title with no files left is not watchable — unlinking a wrong match
      // leaves the cached title row behind, and it should not show up as a
      // card that plays nothing.
      // Each keeps the list already shown when the library has not changed
      // (keepSame.ts): Home is read every time it is shown, and drawing a
      // thousand identical cards again is the slowest thing a weak box does.
      const watchable = list.filter(
        (t) => t.file_count > 0 && titleAllowed(t, rules, country)
      );
      setTitles((shown) => keepSame(shown, watchable, (t) => t.id));
      const shownIds = new Set(watchable.map((t) => t.id));
      const inOwnFolder = (path: string) => pathInRoots(path, ownFolders);
      const ownResume = rules
        ? resume.filter((item) => inOwnFolder(item.path) && (item.kind === 'video' || shownIds.has(item.title_id)))
        : resume;
      // A video's card has no title (title_id 0): its file tells it apart.
      setResumable((shown) =>
        keepSame(shown, ownResume, (item) => (item.kind === 'video' ? -item.file_id : item.title_id))
      );
      // Neither is worth an error on screen if it cannot be read: the notices
      // are extras, and Home is complete without them.
      void refreshReviewCount().catch((e) => console.warn('review count:', e));
      void readUpgrades()
        .then((found) => setUpgrades((shown) => keepSame(shown, found)))
        .catch((e) => console.warn('equipment notice:', e));
      void needsOwnTmdbKey()
        .then(setKeyRejected)
        .catch((e) => console.warn('TMDB key notice:', e));
      void readFfmpegNotice()
        .then(setFfmpegMissing)
        .catch((e) => console.warn('ffmpeg notice:', e));
    } catch (e) {
      setError(userError(e));
    } finally {
      setLoaded(true);
    }
  }, []);

  /**
   * Bumped when a missing file is relinked or removed: a Videos folder page
   * lists its own files, so it reads them again rather than show the old tile.
   */
  const [filesChanged, setFilesChanged] = useState(0);
  /** A missing file found or picked: it plays, and the library is read again. */
  const playFound = useCallback(
    (target: PlaybackTarget) => {
      setMissing(null);
      setFilesChanged((n) => n + 1);
      openView({ name: 'player', target }, missingFrom.current);
      void load();
    },
    [openView, load]
  );
  const closeMissing = useCallback(() => setMissing(null), []);
  const removedMissing = useCallback(
    (message: string) => {
      const titleId = missing?.titleId ?? null;
      setMissing(null);
      setFilesChanged((n) => n + 1);
      setRemovedNote(message);
      void load();
      // The page of a title with nothing left to play has nothing to offer:
      // back to where it was opened from (GitHub #33).
      if (titleId !== null && view.name === 'detail' && view.title.id === titleId) {
        void listTitles()
          .then((list) => {
            if (!list.some((t) => t.id === titleId && t.file_count > 0)) goBack();
          })
          .catch((e: unknown) => console.warn('after removing a missing file:', e));
      }
    },
    [load, missing, view, goBack]
  );

  /**
   * Home's line about a folder emptied where it held videos (GitHub #33):
   * "Don't show again" keeps the scan's own words for it, so the line comes
   * back only if the folder changes; "Remove these from the library" takes
   * out what the library held there, while the folder stays empty.
   */
  const ignoreEmptied = useCallback(() => {
    const lines = emptiedErrors(scanErrors);
    if (onScanNotice()) navFocus(HERO_PLAY_FOCUS_KEY);
    setScanErrors((errors) => errors.filter((e) => !lines.includes(e)));
    void getSetting(EMPTIED_IGNORED_KEY)
      .catch(() => null)
      .then((value) =>
        setSetting(EMPTIED_IGNORED_KEY, JSON.stringify([...new Set([...parseIgnored(value), ...lines])]))
      )
      .catch((e: unknown) => console.warn('emptied folders:', e));
  }, [scanErrors]);
  const removeEmptied = useCallback(() => {
    const lines = emptiedErrors(scanErrors);
    void Promise.all(lines.map((line) => removeEmptiedFolder(emptiedFolder(line) ?? '')))
      .then((counts) => {
        const n = counts.reduce((a, b) => a + b, 0);
        if (onScanNotice()) navFocus(HERO_PLAY_FOCUS_KEY);
        setScanErrors((errors) => errors.filter((e) => !lines.includes(e)));
        setFilesChanged((c) => c + 1);
        setRemovedNote(
          `Removed ${n} ${n === 1 ? 'video' : 'videos'} from the library. If they come back, Skrin finds them again, with what you watched.`
        );
        void load();
      })
      .catch((e: unknown) => setError(userError(e)));
  }, [scanErrors, load]);

  const openSetup = useCallback(() => {
    setSetupOpen(true);
    void setSetting(SETUP_PAGES_KEY, 'open').catch((e) => console.warn('setup pages:', e));
  }, []);

  const closeSetup = useCallback(() => {
    setSetupOpen(false);
    void setSetting(SETUP_PAGES_KEY, 'done').catch((e) => console.warn('setup pages:', e));
  }, []);

  /**
   * The first-run panel's Scan: the setup pages go up at once and the scan
   * runs behind them. A failure is said the way a startup scan's is, since
   * the panel that asked has gone by the time it ends.
   */
  const firstScan = useCallback(() => {
    openSetup();
    void runScanPipeline()
      .then((outcome) => {
        if (outcome.status === 'failed') {
          setScanFailed({
            text: `Could not read your library folders: ${describeError(outcome.error)}`,
            note: null,
          });
        } else if (outcome.status === 'done' && lookupsUnreachable(outcome.summary.errors)) {
          setScanFailed({
            text: 'Skrin could not reach the services that name films and shows. Check the internet connection',
            note: 'Skrin asks again at the next scan and every time it starts',
            offline: true,
          });
        }
      })
      .catch((e) => console.warn('first scan:', e))
      .finally(() => void load());
  }, [load, openSetup]);

  /**
   * Re-read whenever Home is shown, not only when the shell mounts.
   *
   * Everything that changes what Home displays happens on some *other* view:
   * finishing an episode in the player, marking one watched on a detail page,
   * fixing a match in Settings. A load that ran once at startup left the rails
   * showing whatever was true when the app opened, and the failure is quiet —
   * Continue Watching goes on offering an episode you have just declared seen.
   *
   * Stating it as "Home reflects the database while Home is visible" is what
   * makes it hold for the next screen that writes something, too. A callback
   * per writer would have to be remembered each time.
   *
   * The same holds for the other screens built from the title list, now that
   * posters show what has been watched: a grid or search results reached back
   * from a film would otherwise still show it as unwatched.
   */
  useEffect(() => {
    if (
      view.name !== 'home' &&
      view.name !== 'grid' &&
      view.name !== 'search' &&
      view.name !== 'library'
    )
      return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [view.name, load]);

  // Home's Continue rail: where another device stopped, from Trakt (read at
  // most every two minutes, trakt_resume.rs). Read again only if it changed.
  useEffect(() => {
    if (view.name !== 'home') return;
    let cancelled = false;
    traktResumeSync()
      .then((changed) => {
        if (!cancelled && changed > 0) void load();
      })
      .catch((e) => console.warn('trakt: resume points not read', e));
    return () => {
      cancelled = true;
    };
  }, [view.name, load]);

  // Fill in any artwork that is not cached yet, then reload so the local copies
  // are actually used. Titles matched before this existed have no local copy,
  // and a fresh match adds more — so this runs on every mount rather than once.
  useEffect(() => {
    let cancelled = false;
    // A self-test works on a copy of the library and must not download
    // anything into it or spend time on it — see src/selftest.ts.
    // Nor when started for a video: Skrin closes once it is done.
    selfTestPlan()
      .then((plan) =>
        plan || closeWhenDone.current ? { stored: 0, failed: 0 } : cacheArtwork()
      )
      .then((result) => {
        if (result.failed > 0) console.warn(`artwork: ${result.failed} download(s) failed`);
        if (!cancelled && result.stored > 0) void load();
      })
      .catch((e) => console.warn('artwork cache:', e));
    return () => {
      cancelled = true;
    };
  }, [load]);

  /**
   * Bring the library up to date once per launch, in the background.
   *
   * Deliberately not awaited and deliberately not blocking: the shelves render
   * from the database immediately, and anything the scan turns up appears when
   * it appears. A first run on an empty library is the one case where the wait
   * is visible, and an empty screen that fills itself is a better answer than a
   * spinner in front of nothing.
   *
   * Problems are reported quietly rather than not at all. They used to be
   * logged and nothing else, on the reasoning that an unreachable share is
   * normal and the scanner skips that root anyway — which is true, and misses
   * what it looks like from the sofa. The skipped folder's films stay on the
   * shelves and simply refuse to play, with no way to tell that from a broken
   * app. A quiet line naming the folder is the difference between "this app
   * is broken" and "the NAS is asleep". Other problems (a rejected TMDB key,
   * failed artwork) get the same line, without the word about a folder —
   * scanTrouble.ts.
   *
   * Deliberately not the red error banner: nothing is broken, the shelves are
   * browsing perfectly well from cache, and this must not look like a failure.
   */
  useEffect(() => {
    let cancelled = false;
    // Never under a self-test: the scan would end by running Skiptro and
    // ffmpeg over the real media, which is the opposite of a harmless test.
    // Nor when started for a video: it would read every library folder for
    // a Skrin that closes as soon as the video is done.
    selfTestPlan()
      .then((plan) => (plan || closeWhenDone.current ? null : runScanPipeline()))
      .then((outcome) => {
        if (cancelled || outcome === null) return;
        if (outcome.status === 'failed') {
          console.warn('startup scan failed:', outcome.error);
          setScanFailed({
            text: `Could not check your library folders: ${describeError(outcome.error)}`,
            note: null,
          });
          return;
        }
        if (outcome.status !== 'done') return;
        const { filesAdded, matched, artworkStored, movedToTmdb, errors } = outcome.summary;
        if (errors.length > 0) console.warn('startup scan problems:', errors);
        // Less the emptied folders a person said not to show again; one that
        // this scan no longer reports is forgotten, so it is said again the
        // next time it empties (GitHub #33).
        void getSetting(EMPTIED_IGNORED_KEY)
          .catch(() => null)
          .then((value) => {
            const ignored = parseIgnored(value);
            const { shown, keep } = withoutIgnored(errors, ignored);
            if (keep.length !== ignored.length) {
              void setSetting(EMPTIED_IGNORED_KEY, JSON.stringify(keep)).catch(() => undefined);
            }
            if (!cancelled && shown.length > 0) setScanErrors(shown);
          });
        // Newly cached artwork counts too: without a reload, the shelves go on
        // showing the remote copies they loaded before the cache had them.
        const moved = movedToTmdb.films + movedToTmdb.shows;
        if (filesAdded > 0 || matched > 0 || artworkStored > 0 || moved > 0) void load();
      })
      .catch((e) => console.warn('startup scan:', e));
    return () => {
      cancelled = true;
    };
  }, [load]);

  /**
   * Start mpv now, while Home is on screen, rather than when Play is pressed.
   *
   * Starting it takes most of a second — loading the library, creating the
   * d3d11 device, making its window — and for all of that time the player
   * showed nothing, and a transparent window shows whatever is behind it.
   * Done here, its surface already exists behind this opaque view by the time
   * anything is played. Deferred a tick so it never delays the first paint.
   */
  useEffect(() => {
    const id = window.setTimeout(() => {
      void startEngine().catch((e) => console.warn('mpv: early start failed', e));
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  /**
   * Under a self-test, go straight to the player on the plan's file and let
   * the recorder take it from there. Outside one, this does nothing at all.
   */
  useEffect(() => {
    let cancelled = false;
    void selfTestPlan().then((plan) => {
      if (!plan || cancelled) return;
      // An interactive run (the Skrin MCP) names its own file on each `play`.
      const play = (target?: Partial<PlaybackTarget>) =>
        openView(
          {
            name: 'player',
            target: {
              path: target?.path ?? plan.path,
              label: target?.label ?? plan.label ?? 'Self-test',
              fileId: target?.fileId ?? plan.fileId,
              titleId: target?.titleId ?? plan.titleId,
              playlist: target?.playlist ?? plan.playlist,
            },
          },
          null
        );
      if (plan.interactive) {
        // Nothing opens by itself: the tester drives it.
      } else if (plan.openAfter) window.setTimeout(play, plan.openAfter * 1000);
      else play();
      // The same opening again for a plan's `play` action (leak runs).
      registerSelfTestPlay(play);
      void runSelfTest(plan).catch((e) => console.error('selftest failed', e));
    });
    return () => {
      cancelled = true;
      registerSelfTestPlay(null);
    };
  }, [openView]);

  /**
   * Play the most sensible file for a title without making the user choose:
   * where you left off, else the earliest episode you have not seen, else the
   * film itself.
   *
   * A series is asked about directly rather than being routed through
   * `getTitleDetail`, whose `movie_path` is the *largest file by size* for a
   * series — so Play used to start whichever episode happened to be biggest,
   * which on a season with a feature-length finale is the ending.
   */
  const playTitle = useCallback(
    async (title: Title) => {
      try {
        // Resume takes priority: pressing Play on a half-watched show should
        // continue it, not restart from episode one.
        const inProgress = resumable.find((item) => item.title_id === title.id);
        if (inProgress) {
          await startPlayback({
            path: inProgress.path,
            label: episodeLabel(title.title, inProgress.season, inProgress.episode),
            fileId: inProgress.file_id,
            episodeName: inProgress.episode_name,
            titleId: title.id,
          });
          return;
        }

        if (title.kind === 'series') {
          const next = await firstUnwatchedEpisode(title.id);
          if (next) {
            await startPlayback({
              path: next.path,
              label: episodeLabel(title.title, next.season, next.episode),
              fileId: next.file_id,
              episodeName: next.name,
              titleId: title.id,
            });
            return;
          }
          setError(`No playable episode for “${title.title}”.`);
          return;
        }

        const detail = await getTitleDetail(title.id);
        if (detail.movie_path) {
          await startPlayback({
            path: detail.movie_path,
            label: title.title,
            fileId: detail.movie_file_id,
            titleId: title.id,
          });
          return;
        }

        setError(`No playable file for “${title.title}”.`);
      } catch (e) {
        setError(userError(e));
      }
    },
    [resumable, startPlayback]
  );

  /**
   * Take an item out of Continue Watching.
   *
   * The rail is updated locally *and* reloaded: dropping the card immediately is
   * what makes the press feel like it did something, and the reload is what
   * keeps the list honest if anything else changed underneath.
   */
  const removeResumable = useCallback(
    async (item: ContinueItem) => {
      setResumable((current) =>
        current.filter((i) =>
          item.kind === 'video' ? i.file_id !== item.file_id : i.title_id !== item.title_id
        )
      );
      try {
        // A video's card is put away by its folder (videos.rs).
        if (item.kind === 'video') await dismissContinueVideo(item.file_id);
        else await dismissContinue(item.title_id);
      } catch (e) {
        setError(userError(e));
      }
      // The Remove button that was pressed goes with its card: the ring goes
      // to the card sliding into its place (focusModel.ts, `recover`).
      await load();
    },
    [load]
  );

  const results = useMemo(() => searchTitles(titles, query), [titles, query]);
  // Videos are not titles: Search reads them when it opens (videos.ts).
  const [allVideos, setAllVideos] = useState<VideoItem[]>([]);
  useEffect(() => {
    if (view.name !== 'search') return;
    let live = true;
    // A child's profile finds only what is in its own folders (`roots` is then its own).
    const child = currentProfile(profilesNow())?.is_child ?? false;
    void listAllVideos()
      .then((list) => live && setAllVideos(child ? list.filter((v) => pathInRoots(v.path, roots)) : list))
      .catch((e) => console.warn('search: videos unavailable', e));
    return () => {
      live = false;
    };
  }, [view.name, roots]);
  const videoResults = useMemo(() => searchVideos(allVideos, query), [allVideos, query]);

  /** Resolve a grid's stored ids, keeping the order the rail had them in. */
  const gridTitles = useMemo(() => {
    if (view.name !== 'grid') return [];
    if (view.kind) return titles.filter((t) => t.kind === view.kind);
    if (!view.titleIds) return [];
    const byId = new Map(titles.map((t) => [t.id, t]));
    return view.titleIds.map((id) => byId.get(id)).filter((t): t is Title => t !== undefined);
  }, [view, titles]);

  // Play something: on Home from the whole library, on a grid from what it
  // shows. S does the same as the button.
  const somethingPool = useMemo<Pool | null>(() => {
    if (view.name === 'home') return titles.length > 0 ? { titles, from: null } : null;
    if (view.name === 'grid') return { titles: gridTitles, from: view.heading };
    return null;
  }, [view, titles, gridTitles]);
  // Asked first, or played at once (Settings → Playback, #43): the same pick
  // either way. One press at a time while the setting is read.
  const somethingBusy = useRef(false);
  const openSomething = useCallback(
    (pool: Pool) => {
      if (somethingBusy.current) return;
      somethingBusy.current = true;
      void readSomethingMode()
        .then((mode) => {
          const picked = mode === 'now' ? drawPick(pool, resumable) : null;
          // Nothing left to pick: the dialog says so, as when asked first.
          if (picked) return playTitle(picked);
          setSomething(pool);
        })
        .finally(() => {
          somethingBusy.current = false;
        });
    },
    [resumable, playTitle]
  );
  useEffect(() => {
    if (!somethingPool || something || leaving || setupOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isPlaySomethingKey(e)) return;
      e.preventDefault();
      openSomething(somethingPool);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [somethingPool, something, leaving, setupOpen, openSomething]);

  // On Home, which is not a list, typing opens Search with the letters in it
  // (round 14 D1); a letter typed before the box has the ring goes in too.
  useEffect(() => {
    if (view.name !== 'home' && view.name !== 'search') return;
    if (setupOpen || something || leaving) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !typesALetter(e) || e.key === ' ' || typingElsewhere(e.target)) return;
      e.preventDefault();
      if (view.name === 'home') {
        setQuery(e.key);
        setStack(navigate<View>({ name: 'home' }, { name: 'search' }, false));
      } else {
        setQuery((q) => q + e.key);
        navFocus('search-input');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view.name, setupOpen, something, leaving]);

  // Back navigation, the way a remote expects it.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (view.name === 'player') return; // the player owns its own keys
      if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'BrowserBack') {
        // In a text box Backspace deletes, as it should — but Escape and a
        // remote's Back leave, or the search box was a place Back could not
        // get out of.
        const target = e.target as HTMLElement;
        if (target.tagName === 'INPUT') {
          if (e.key === 'Backspace') return;
          target.blur();
        }
        e.preventDefault();
        // Home with nowhere further back: in TV mode, the way out of the app.
        // At a desk the window's own close button is there, and Back here
        // does nothing, as before.
        if (view.name === 'home' && stack.length === 1 && isTvMode()) setLeaving(true);
        else goBack();
      } else if (e.key === 'BrowserForward') {
        // A mouse's forward button or Alt+Right (focusStore.ts): the page Back left.
        e.preventDefault();
        goForward();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view.name, goBack, goForward, stack.length]);

  // Settings behind the household PIN once a child's profile exists; open
  // until Settings is left (PROFILES.md §3).
  const profiles = useProfiles();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const inSettings = view.name === 'settings';
  const locked = settingsLocked(profiles);
  /** A child's profile: the review notice, edits and Needs attention are not shown (§3). */
  const child = currentProfile(profiles)?.is_child ?? false;
  const watchLeftLine = leftText(useWatchLeft(view.name));
  useEffect(() => {
    // Left: locked again. Entered while nothing locks it: stays open when a
    // child's profile is made inside it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!inSettings) setSettingsOpen(false);
    else if (!locked) setSettingsOpen(true);
  }, [inSettings, locked]);

  // The library's background work gives way while a film is open (playback.ts).
  const inPlayer = view.name === 'player';
  useEffect(() => {
    setPlaybackActive(inPlayer);
    return () => setPlaybackActive(false);
  }, [inPlayer]);

  // Black, as the player's own cover is, for the moment before Skrin closes.
  if (closing) return <div className="player-cover" />;

  if (view.name === 'player') {
    return (
      <Player
        target={view.target}
        onPlayTarget={playOn}
        // Back to the page Play was pressed on. Home re-reads the library
        // whenever it is shown, so what just played is reflected there too.
        // Started for the file, Skrin closes instead.
        onExit={exitPlayer}
      />
    );
  }

  // Where Home shows its notices: titles there, and no setup pages over them.
  const scanTroubleOnHome = view.name === 'home' && titles.length > 0 && !setupOpen;

  return (
    <div className="browse" ref={shellRef}>
        <TopNav
          active={
            view.name === 'grid' && view.kind
              ? view.kind === 'movie'
                ? 'movies'
                : 'tv'
              : ['videos', 'folders', 'playlists', 'playlist'].includes(view.name)
                ? 'library'
                : view.name
          }
          reviewCount={child ? 0 : reviewCount}
          hasUpdate={hasUpdate}
          showProfile={view.name === 'home'}
          onNavigate={(target) => {
            const next: View =
              target === 'movies'
                ? { name: 'grid', heading: 'Movies', kind: 'movie' }
                : target === 'tv'
                  ? { name: 'grid', heading: 'TV shows', kind: 'series' }
                  : { name: target };
            setStack(navigate<View>({ name: 'home' }, next, target === 'home'));
          }}
        />

        {error && (
          <div className="browse-error" onClick={() => setError(null)}>
            {error}
          </div>
        )}

        {removedNote && (
          <div className="browse-notice missing-file-removed" onClick={() => setRemovedNote(null)}>
            {removedNote}
          </div>
        )}

        {/* On Home with titles it is one of Home's notices, with an OK a
            remote can reach; elsewhere a line a click puts away. */}
        {scanTrouble && !scanTroubleOnHome && !scanTrouble.homeOnly && (
          <div
            className="browse-notice"
            onClick={dismissScanTrouble}
          >
            {scanTrouble.text}
            {scanTrouble.note && <span className="muted">. {scanTrouble.note}</span>}
          </div>
        )}

        {view.name === 'home' && watchLeftLine && <p className="watch-left">{watchLeftLine}</p>}

        {view.name === 'home' && (
          <Home
            titles={titles}
            loaded={loaded}
            resumable={resumable}
            onSelect={openDetail}
            onPlay={(title) => void playTitle(title)}
            onRemoveResumable={(item) => void removeResumable(item)}
            onFirstScan={firstScan}
            hasVideos={roots.some((r) => r.kind === 'videos' && r.file_count > 0)}
            folders={{
              count: roots.length,
              files: roots.reduce((sum, r) => sum + r.file_count, 0),
            }}
            onAddFolder={() => openView({ name: 'settings', section: 'folders' })}
            onOpenPlaylist={(id) => openView({ name: 'playlist', id })}
            onOpenCollection={(id) => openView({ name: 'collection', id })}
            setupOpen={setupOpen}
            onSetupClosed={closeSetup}
            reviewCount={child ? 0 : reviewCount}
            onReview={() => openView({ name: 'settings', section: 'review' })}
            keyRejected={keyRejected}
            onAddKey={() => openView({ name: 'settings', section: 'tmdb-key' })}
            upgrades={upgrades}
            onApplyUpgrades={() =>
              void applyUpgrades(upgrades)
                .then(() => setUpgrades([]))
                .catch((e) => setError(userError(e)))
            }
            onChooseUpgrades={() => openView({ name: 'settings', section: 'picture' })}
            onDismissUpgrades={() =>
              void dismissUpgrades(upgrades)
                .then(() => setUpgrades([]))
                .catch((e) => setError(userError(e)))
            }
            ffmpegMissing={ffmpegMissing && !ffmpegJustInstalled}
            scanTrouble={scanTrouble}
            onDismissScanTrouble={dismissScanTrouble}
            onIgnoreEmptied={ignoreEmptied}
            onRemoveEmptied={removeEmptied}
            onFfmpeg={() => openView({ name: 'settings', section: 'ffmpeg' })}
            onDismissFfmpeg={() =>
              void dismissFfmpegNotice()
                .then(() => setFfmpegMissing(false))
                .catch((e) => setError(userError(e)))
            }
            onSeeAll={openGrid}
            onPlaySomething={() => somethingPool && openSomething(somethingPool)}
            onResume={(item) =>
              void startPlayback(
                item.kind === 'video'
                  ? {
                      path: item.path,
                      label: videoName(item.episode_name ?? item.path),
                      fileId: item.file_id,
                      titleId: null,
                      video: true,
                    }
                  : {
                      path: item.path,
                      label: episodeLabel(item.title, item.season, item.episode),
                      fileId: item.file_id,
                      episodeName: item.episode_name,
                      titleId: item.title_id,
                    }
              )
            }
          />
        )}

        {view.name === 'library' && (
          <FocusScreen>
          <LibraryPage
            roots={roots}
            onOpen={(root) => openView({ name: 'videos', root })}
            onFolders={() => openView({ name: 'folders', at: null })}
            onPlaylists={() => openView({ name: 'playlists' })}
            onSettings={() => openView({ name: 'settings', section: 'videos' })}
            onLibraryChanged={() => void load()}
          />
          </FocusScreen>
        )}

        {view.name === 'folders' && (
          <FocusScreen>
          <FoldersPage
            at={view.at}
            roots={roots}
            onMove={(at) => setStack((s) => replace(s, { name: 'folders', at }))}
            onPlay={(path) => {
              const from = currentFocusKey();
              // Only if still on Folders when the library has answered.
              if (child) {
                void targetFor(path).then(startPlayback);
                return;
              }
              void targetFor(path).then((target) =>
                setStack((s) =>
                  current(s).name === 'folders' ? open(s, { name: 'player', target }, from) : s
                )
              );
            }}
            onBack={goBack}
            onLibraryChanged={() => void load()}
          />
          </FocusScreen>
        )}

        {view.name === 'playlists' && (
          <FocusScreen>
            <PlaylistsPage onOpen={(id) => openView({ name: 'playlist', id })} onBack={goBack} />
          </FocusScreen>
        )}

        {view.name === 'playlist' && (
          <FocusScreen key={`playlist:${view.id}`}>
            <PlaylistPage id={view.id} onPlay={(target) => void startPlayback(target)} onBack={goBack} />
          </FocusScreen>
        )}

        {view.name === 'videos' && (
          <FocusScreen key={`videos:${view.root.id}`}>
            <VideosPage root={view.root} filesChanged={filesChanged} onPlay={(target) => void startPlayback(target)} onBack={goBack} />
          </FocusScreen>
        )}

        {view.name === 'search' && (
          <FocusScreen>
          <SearchView
            query={query}
            onQueryChange={setQuery}
            results={results}
            videos={videoResults}
            onSelect={openDetail}
            onPlayVideo={(video) => void startPlayback(videoTarget(video))}
          />
          </FocusScreen>
        )}

        {view.name === 'grid' && (
          // On Skrin's own engine (focusEngine.tsx, round 7). Each shelf a
          // screen of its own: from Movies to TV shows lands again.
          <FocusScreen key={view.heading}>
          <GridView
            heading={view.heading}
            titles={gridTitles}
            // A whole shelf from the top bar has the bar for getting away;
            // a See-all grid was reached from a rail and goes back to it.
            showBack={!view.kind}
            onSelect={openDetail}
            onBack={goBack}
            onPlaySomething={() => somethingPool && openSomething(somethingPool)}
            onNewCollection={
              view.kind ? () => openView({ name: 'collection', id: null, kind: view.kind }) : undefined
            }
          />
          </FocusScreen>
        )}

        {/* On Skrin's own engine (focusEngine.tsx, round 7, F2), each a
            screen of its own: a page opened from another lands again. */}
        {view.name === 'collection' && (
          <FocusScreen key={`collection:${view.id ?? 'new'}`}>
          <CollectionPage
            key={view.id ?? 'new'}
            titles={titles}
            id={view.id}
            kind={view.kind}
            onSelect={openDetail}
            onBack={goBack}
            onSaved={(id) => setStack((s) => replace(s, { name: 'collection', id }))}
          />
          </FocusScreen>
        )}

        {view.name === 'settings' && locked && !settingsOpen && (
          <FocusScreen>
            <SettingsLock onOpen={() => setSettingsOpen(true)} onCancel={goBack} />
          </FocusScreen>
        )}

        {view.name === 'settings' && (!locked || settingsOpen) && (
          <FocusScreen>
          <Settings
            openSection={view.section}
            onRunSetup={() => {
              openSetup();
              setStack(navigate<View>({ name: 'home' }, { name: 'home' }, true));
            }}
          />
          </FocusScreen>
        )}

        {view.name === 'person' && (
          <FocusScreen key={`person:${view.id}`}>
          <PersonPage
            key={view.id}
            personId={view.id}
            name={view.personName}
            titles={titles}
            onSelect={openDetail}
            onBack={goBack}
          />
          </FocusScreen>
        )}

        {view.name === 'detail' && (
          <FocusScreen key={`detail:${view.title.id}`}>
          <TitleDetailView
            key={view.title.id}
            title={view.title}
            filesChanged={filesChanged}
            onBack={goBack}
            onOpenTitle={openDetail}
            onOpenPerson={(id, personName) => openView({ name: 'person', id, personName })}
            onPosterChosen={() => void load()}
            onFindMatch={() =>
              setStack((s) => replace(s, { name: 'settings', section: 'review' }))
            }
            onRelinked={child ? undefined : (id) =>
              // The page it was on is the wrong title's: the right one's in its
              // place, or, unlinked, the queue where the files now wait.
              void listTitles()
                .then((list) => {
                  const right = id === null ? undefined : list.find((t) => t.id === id);
                  setStack((s) =>
                    replace(
                      s,
                      right ? { name: 'detail', title: right } : { name: 'settings', section: 'review' }
                    )
                  );
                })
                .catch((e: unknown) => setError(userError(e)))
                .finally(() => void load())
            }
            onPlayFile={(request) =>
              void startPlayback({
                ...request,
                // Explicit null means "not on behalf of this title" — a trailer
                // must not adopt or overwrite the show's track preferences.
                titleId:
                  request.titleId === undefined
                    ? (view as { title: Title }).title.id
                    : request.titleId,
              })
            }
          />
          </FocusScreen>
        )}

        {leaving && <LeaveDialog onClose={() => setLeaving(false)} />}
        {timesUp && (
          <TimesUp
            onClose={() => {
              setTimesUp(null);
              setStack((s) => s.slice(0, 1));
              returnFocusTo(HERO_PLAY_FOCUS_KEY);
            }}
            onMore={() => {
              const target = timesUp;
              setTimesUp(null);
              startNow(target);
            }}
          />
        )}
        {missing && (
          <MissingFile
            key={missing.fileId}
            target={missing}
            onPlay={playFound}
            onRemoved={removedMissing}
            onClose={closeMissing}
          />
        )}
        {/* The menu on cards (cardMenuStore.ts), over whichever screen the card is on. */}
        <CardMenuHost
          onPlay={(title) => void playTitle(title)}
          onOpen={openDetail}
          onChanged={() => void load()}
        />

        {something && (
          <PlaySomething
            pool={something}
            resumable={resumable}
            onPlay={(title) => void playTitle(title)}
            onClose={() => setSomething(null)}
          />
        )}
    </div>
  );
}

const navKey = (name: string) => `nav:${name}`;

/**
 * The nav bar, as its own component: a row of its own at the top of the
 * focus engine's tree, above whichever screen is up.
 */
function TopNav({
  active,
  reviewCount,
  hasUpdate,
  showProfile,
  onNavigate,
}: {
  active: string;
  reviewCount: number;
  hasUpdate: boolean;
  /** Home's profile tile, with more than one profile (PROFILES.md §3). */
  showProfile: boolean;
  onNavigate: (target: NavTarget) => void;
}) {
  const profiles = useProfiles();
  const me = currentProfile(profiles);
  // A game controller's LB / RB (gamepad.ts): the tab before or after the
  // open one, stopping at the ends. From a page that is not a tab (a title's
  // page), counted from Home.
  useEffect(() => {
    const onTab = (e: Event) => {
      // Under the player, LB / RB are the stats panel's tabs (StatsPanel.tsx).
      if (document.querySelector('.player')) return;
      const step = (e as CustomEvent<number>).detail;
      const at = Math.max(0, NAV_ITEMS.findIndex(([name]) => name === active));
      const next = NAV_ITEMS[Math.min(NAV_ITEMS.length - 1, Math.max(0, at + step))][0];
      if (next !== active) onNavigate(next);
    };
    window.addEventListener(TAB_EVENT, onTab);
    return () => window.removeEventListener(TAB_EVENT, onTab);
  }, [active, onNavigate]);

  // A row landing on the open section (NAV-MAP, agreed 2026-10-11): Up from
  // Home's Play, from Settings' list or a section's first row is the section
  // you are in, not the button last used or the one nearest.
  const { ref, focusKey } = useFocusGroup<HTMLElement>('row', {
    focusKey: NAV_FOCUS_KEY,
    current: navKey(active),
    // The top of the page: the ring here brings the page back to it.
    pageTop: true,
  });

  // A scan is the only long-running thing the app does on its own, so it says
  // so at the end of the bar rather than interrupting anything. Otherwise that
  // spot is empty: a running title count told nobody anything they acted on.
  const scan = useScanStatus();

  return (
    <FocusProvider value={focusKey}>
      {/* `data-sticky-top`: what the one scroll rule keeps clear (focusScroll.ts). */}
      <nav className="top-nav" ref={ref} data-sticky-top="">
        {/* Clicked, the logo goes Home, as on most sites and apps (owner,
            2026-12-04). Mouse and touch only, on purpose: no ring, as the
            Home tab beside it already is the keyboard's and remote's way. */}
        <span className="brand" title="Home" onClick={() => onNavigate('home')}>
          <img className="brand-icon" src="/icon.png" alt="" />
          Skrin
        </span>
        {NAV_ITEMS.map(([name, label]) => (
          <FocusButton
            key={name}
            focusKey={navKey(name)}
            className={active === name ? 'active' : ''}
            onSelect={() => onNavigate(name)}
          >
            {label}
            {name === 'settings' && reviewCount > 0 && (
              <span className="nav-badge" aria-label={`${reviewCount} to review`}>
                {reviewCount}
              </span>
            )}
            {/* Beside a count too: a library with titles to review hid it for
                good, which read as "Android has no update notice" (owner,
                2026-10-24). */}
            {name === 'settings' && hasUpdate && (
              <span className="nav-dot" aria-label="A new version is available" />
            )}
          </FocusButton>
        ))}
        {/* The key list needs a control, not just the `?` key that opens it.
            A remote has no `?` to press, and a remote is the input this app is
            shaped around — so the one screen explaining how to drive it would
            otherwise be reachable only from the keyboard it is not about. */}
        <FocusButton
          className="nav-help"
          title="Keyboard and remote controls (?)"
          onSelect={() => setShortcutsOpen(true)}
        >
          ?
        </FocusButton>
        {showProfile && me && profiles.list.length > 1 && (
          <FocusButton
            // Its person's own key: after a switch Home lands on Play, not here.
            focusKey={`nav-profile:${me.id}`}
            className="nav-profile"
            title="Switch profile"
            label={`${nameOf(me)}: switch profile`}
            onSelect={() => requestSwitch()}
          >
            <ProfileLetter profile={me} small />
          </FocusButton>
        )}
        {scan && <span className="nav-count">{scanBarWords(scan)}</span>}
      </nav>
    </FocusProvider>
  );
}

/**
 * One rail's full contents.
 *
 * A container of its own for the same reason `SearchView` is one — the shell's
 * nav resolver treats its non-nav child as "the content", and cards parented
 * directly to the shell would make it fire on every vertical move inside the
 * grid.
 *
 * It claims focus rather than relying on the shell, because arriving here
 * always follows pressing "See all" on a card that is now unmounted, which is
 * the silent dead end in docs/GOTCHAS.md.
 */
function GridView({
  heading,
  titles,
  showBack,
  onSelect,
  onBack,
  onPlaySomething,
  onNewCollection,
}: {
  heading: string;
  titles: Title[];
  showBack: boolean;
  onSelect: (title: Title) => void;
  onBack: () => void;
  onPlaySomething: () => void;
  /** A whole shelf's: a smart collection made from it (CollectionPage.tsx). */
  onNewCollection?: () => void;
}) {
  // The page: its heading row, the order row and the cards, one above the other.
  const { ref, focusKey } = useNavGroup(
    { kind: 'column' },
    { focusKey: GRID_FOCUS_KEY }
  );

  const [arrangement, setArrangement] = useState<GridArrangement>({
    sort: 'added',
    unwatched: false,
    reversed: false,
  });
  useEffect(() => {
    let live = true;
    void getSetting(gridSettingKey(heading))
      .then((raw) => live && setArrangement(parseGridSetting(raw)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [heading]);
  const arrange = (next: GridArrangement) => {
    setArrangement(next);
    void setSetting(gridSettingKey(heading), formatGridSetting(next)).catch((e) => console.warn('grid: could not remember the order', e));
  };
  const shown = useMemo(
    () => arrangeGrid(titles, arrangement.sort, arrangement.unwatched, arrangement.reversed),
    [titles, arrangement]
  );
  // Typing narrows the page (pageFilter.ts, round 14 D1).
  const filter = usePageFilter();
  const kept = useMemo(() => filterTitles(shown, filter.text), [shown, filter.text]);
  const entries = useMemo(() => kept.map((title) => ({ title })), [kept]);

  // Jump by letter, where the order is by title and the grid is long.
  const letters = useMemo(
    () =>
      arrangement.sort === 'az' && kept.length >= LETTERS_FROM
        ? lettersIn(kept.map((t) => sortName(t.title)))
        : [],
    [arrangement.sort, kept]
  );
  const names = useMemo(() => new Map(kept.map((t) => [`grid:${t.id}`, sortName(t.title)])), [kept]);
  const nameOf = useCallback((key: string) => names.get(key), [names]);
  const [jump, setJump] = useState<{ index: number; n: number } | null>(null);
  const jumpTo = (index: number) => setJump((was) => ({ index, n: (was?.n ?? 0) + 1 }));

  // Land on the first title, not on Back or the sort buttons above it.
  const first = shown[0] ? `grid:${shown[0].id}` : GRID_FOCUS_KEY;
  useLanding(titles.length > 0 || shown.length === 0 ? first : null);

  return (
    <FocusProvider value={focusKey}>
      <div className={`search${letters.length > 1 ? ' has-letter-rail' : ''}`} ref={ref}>
        <FocusGroup kind="row" className="grid-head">
          {showBack && (
            <FocusButton className="back-button" onSelect={onBack}>
              ← Back
            </FocusButton>
          )}
          <h2 className="grid-heading">
            {heading} <span className="muted">{kept.length}</span>
          </h2>
          {titles.length > 0 && <FilterButton filter={filter} />}
          {/* Within what this page shows: a genre, a collection, a shelf. */}
          {titles.length > 0 && (
            <FocusButton
              focusKey="grid-play-something"
              className="btn-secondary grid-something"
              onSelect={onPlaySomething}
            >
              Play something
            </FocusButton>
          )}
          {onNewCollection && titles.length > 0 && (
            <FocusButton
              focusKey="grid-new-collection"
              className="btn-secondary"
              onSelect={onNewCollection}
            >
              New collection
            </FocusButton>
          )}
        </FocusGroup>
        <FilterBar filter={filter} />
        {/* A row landing on the order in use (NAV-MAP, agreed 2026-10-11):
            Up from the first row of films is the order you chose. */}
        <FocusGroup
          kind="row"
          current={`grid-sort:${arrangement.sort}`}
          className="grid-controls choice-options"
          role="group"
          aria-label="Order"
        >
          {GRID_SORTS.map((s) => (
            <FocusButton
              key={s.value}
              focusKey={`grid-sort:${s.value}`}
              className={`choice ${arrangement.sort === s.value ? 'chosen' : ''}`}
              title={arrangement.sort === s.value ? 'Press again to flip the order' : undefined}
              onSelect={() =>
                arrange({
                  ...arrangement,
                  sort: s.value,
                  reversed: arrangement.sort === s.value ? !arrangement.reversed : false,
                })
              }
            >
              {s.label}
              {arrangement.sort === s.value && (arrangement.reversed ? ' ↑' : ' ↓')}
            </FocusButton>
          ))}
          <FocusButton
            focusKey="grid-unwatched"
            className={`choice grid-filter ${arrangement.unwatched ? 'chosen' : ''}`}
            onSelect={() => arrange({ ...arrangement, unwatched: !arrangement.unwatched })}
          >
            {arrangement.unwatched ? '✓ ' : ''}Unwatched only
          </FocusButton>
        </FocusGroup>
        {titles.length === 0 && <p className="muted">Nothing here yet.</p>}
        {titles.length > 0 && shown.length === 0 && (
          <p className="muted">Everything here has been watched. Switch off “Unwatched only” to see it all.</p>
        )}
        {shown.length > 0 && kept.length === 0 && <NothingMatches filter={filter} />}
        {/* The cards and, beside them, the letters: Right from the last column. */}
        <FocusGroup kind="row">
          <CardGrid name="grid" entries={entries} onSelect={onSelect} fromAboveFirst jump={jump} />
          {letters.length > 1 && (
            <LetterRail letters={letters} gridKey="grid-cards" nameOf={nameOf} onJump={jumpTo} />
          )}
        </FocusGroup>
      </div>
    </FocusProvider>
  );
}

/**
 * The search view needs a container of its own so the shell has exactly two
 * children. Without it the grid cards become the shell's children directly, and
 * `resolveNavHop` — which cannot tell a card from a view — would fire on every
 * vertical move inside the grid.
 */
function SearchView({
  query,
  onQueryChange,
  results,
  videos,
  onSelect,
  onPlayVideo,
}: {
  query: string;
  onQueryChange: (v: string) => void;
  results: SearchHit[];
  videos: VideoItem[];
  onSelect: (title: Title) => void;
  onPlayVideo: (video: VideoItem) => void;
}) {
  const { ref, focusKey } = useNavGroup({ kind: 'column' }, { focusKey: 'search-view' });
  const tv = useTvMode();
  // Arriving from the top bar puts you in the box; coming Back from a result
  // puts you on that result instead (a pending return wins).
  useLanding('search-input');

  return (
    <FocusProvider value={focusKey}>
      <div className="search" ref={ref}>
        {/* Stays under the top bar while the results scroll by; `data-sticky-top`
            so the one scroll rule keeps the ring on a result clear of it. */}
        <div className="search-bar" data-sticky-top="">
          <FocusInput
            focusKey="search-input"
            className="search-input"
            value={query}
            onChange={onQueryChange}
            placeholder="Search your library…"
          />
        </div>
        {/* The TV layout gets letters a remote can reach; a desk has a keyboard. */}
        {tv && <OnScreenKeyboard value={query} onChange={onQueryChange} />}
        <p className="muted search-hint">Titles, actors, genres or a year.</p>
        <CardGrid name="search" entries={results} onSelect={onSelect} />
        {videos.length > 0 && (
          <>
            <h3 className="search-videos-heading">Videos</h3>
            <TileGrid className="videos-tiles" count={videos.length}>
              {videos.map((video) => (
                <VideoTile key={video.id} video={video} onPlay={() => onPlayVideo(video)} />
              ))}
            </TileGrid>
          </>
        )}
        {results.length === 0 && videos.length === 0 && (
          <p className="muted center">No matches.</p>
        )}
      </div>
    </FocusProvider>
  );
}
