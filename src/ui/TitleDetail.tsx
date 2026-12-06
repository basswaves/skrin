/**
 * Detail page: backdrop hero, metadata, and for series the full episode list.
 *
 * Episodes the provider knows about but the library does not hold are shown
 * greyed out rather than hidden — a season with gaps should look like a season
 * with gaps, not like a shorter season.
 */
import { titleAllowed, useChildRules } from '../profiles/child';
import { userError } from './errors';
import { useCapabilities } from '../capabilities';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { playTrailer } from './trailer';
import { useOffline } from '../net/offline';
import Art from './Art';
import DrawnPoster from './DrawnPoster';
import { drawnStyle } from './drawnColour';
import { sizedPoster } from './poster';
import FocusButton from './FocusButton';
import FocusInput from './FocusInput';
import { chooseLocalPicture, findMatchForLocal, renameLocalTitle } from '../metadata/api';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { readLocalName } from '../library/localTitle';
import FocusGroup, { FocusProvider } from './FocusGroup';
import { useFocusLeaf, useNavGroup } from './focusGroups';
import { navFocus, useLanding } from './focusStore';
import MediaBadges, { BadgeRows } from './MediaBadges';
import HeavyFileNotice from './HeavyFileNotice';
import VersionDialog from './VersionDialog';
import TrackChoiceDialog from './TrackChoiceDialog';
import { pickedPrefs, pickWords, trackPick, type TrackPick } from './trackPick';
import { fileFacts } from './badges';
import { getTitlePrefs, setTitlePrefs, type TitlePrefs } from '../player/api';
import { readLanguageDefaults } from '../player/trackChoice';
import FilesAndTitle from '../library/FilesAndTitle';
import { useChosenVersion, useTitleVersions } from './useVersions';
import { chooseVersion, pickVersion, readVersions, type Version } from '../library/versions';
import { PlaylistDialog } from './PlaylistPicker';
import type { NewItem } from '../library/playlists';
import { useSeasonBadges } from './seasonBadges';
import { useSeasonSubtitles } from './useSeasonSubtitles';
import {
  episodeLabel,
  firstUnwatchedEpisode,
  getProgress,
  setWatched,
  traktResumeSync,
  type EpisodeRef,
} from '../player/api';
import { resumePoint, resumeShare } from '../player/resume';
import { endsAtLabel, formatTime } from './format';
import { creditLines, secondsLeft, showStatusLine, todayString } from './aboutTitle';
import { localRating, useSystemCountry } from './ageRating';
import { useThemeMusic } from './themeMusic';
import FileInfo from './FileInfo';
import Card from './Card';
import { isMyListKey, toggleMyList, useOnMyList } from '../library/myList';
import {
  findLocalTrailer,
  getTitleDetail,
  listExtras,
  type Extra,
  parseGenres,
  type Episode,
  type Studio,
  type Title,
  type TitleDetail,
} from './api';

/** What a Play press on this page asks for. */
export interface PlayRequest {
  path: string;
  label: string;
  fileId: number | null;
  /** Omitted means this title; null means on behalf of no title (a trailer). */
  titleId?: number | null;
  episodeName?: string | null;
  fromStart?: boolean;
}

interface Props {
  title: Title;
  onPlayFile: (request: PlayRequest) => void;
  onBack: () => void;
  /**
   * A title kept without a match was sent back to Needs attention; the page
   * it was on no longer exists. Opens the review queue in its place.
   */
  onFindMatch?: () => void;
  /** "Identify / Edit metadata" linked the files to another title (its id) or unlinked them all (null). */
  onRelinked?: (titleId: number | null) => void;
  /**
   * Changes when a file was relinked or taken out (MissingFile.tsx): the page
   * reads itself again, so Play names what is there now (GitHub #33).
   */
  filesChanged?: number;
  /** Another title's page: a film of the same collection. */
  onOpenTitle?: (title: Title) => void;
  /** A cast member's page, by TMDB's id. */
  onOpenPerson?: (personId: string, name: string) => void;
  /** A poster was chosen: the library's cards show it too. */
  onPosterChosen?: () => void;
}

/**
 * Stable keys, so the ring can be aimed at this page and land somewhere useful.
 *
 * `DETAIL_FIRST_EPISODE_KEY` names the episode **row**, an area of three
 * controls: arriving lands on its play area. It must stay on a row the library
 * holds — a missing episode has nothing to land on — which is why
 * `firstOwnedId` below picks a playable one.
 */
const DETAIL_FOCUS_KEY = 'detail-root';
const DETAIL_PLAY_KEY = 'detail-play';
const DETAIL_LIST_KEY = 'detail-my-list';
const DETAIL_VERSION_KEY = 'detail-version';
const DETAIL_TRACKS_KEY = 'detail-tracks';
const DETAIL_FIRST_EPISODE_KEY = 'detail-first-episode';

/**
 * The page is a column of areas, top to bottom, on Skrin's own engine
 * (focusModel.ts, round 7): Back, the buttons under the title (a row landing
 * on Play), the season row (landing on the season shown, with "Mark season
 * watched" at its end), the episode list (each episode a row of three), the
 * collection, the cast and the file's details. Up and Down go from area to
 * area in that order, never to whatever is nearest (NAV-MAP, agreed
 * 2026-10-11): Down from Back is Play, Up from the first episode the season
 * shown. With one season the row holds only "Mark season watched": Down from
 * Play passes over it to the episodes, and Up from the first one reaches it.
 * Left and Right leave no area.
 */
const DETAIL_BACK_KEY = 'detail-back';
const DETAIL_ACTIONS_KEY = 'detail-actions';
const RENAME_INPUT_KEY = 'detail-rename-input';
const RENAME_BUTTON_KEY = 'detail-rename-button';
const DETAIL_SEASONS_KEY = 'detail-seasons';
const DETAIL_EPISODES_KEY = 'detail-episodes';
/** Under the episodes: the film's collection, the cast, the file's details. */
const DETAIL_COLLECTION_KEY = 'detail-collection';
const DETAIL_CAST_KEY = 'detail-cast';
const DETAIL_SIMILAR_KEY = 'detail-similar';
const DETAIL_EXTRAS_KEY = 'detail-extras';
const DETAIL_FILE_KEY = 'detail-file';
const seasonKey = (s: number) => `detail-season:${s}`;
/** "Find … subtitles for season N", and its "Fetch N" once counted. */
const SEASON_SUBS_KEY = 'detail-season-subs';
const SEASON_SUBS_GO_KEY = 'detail-season-subs-go';

/** One season: Down from Play passes over its row (see above). */
const PASS_DOWN: 'down'[] = ['down'];

/** No episodes: a film's page has no season to fetch subtitles for. */
const NO_EPISODES: Episode[] = [];

/** Stable while the detail loads, so the badges do not rebuild for nothing. */
const NO_STUDIOS: Studio[] = [];

function runtimeLabel(mins: number | null): string {
  if (!mins) return '';
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

/**
 * How far into an episode the resume point sits, as a percentage — or null when
 * there is nothing worth drawing.
 *
 * A watched episode never shows a bar: the tick already says so, and a finished
 * file can hold any position at all (marking one watched by hand leaves whatever
 * position it had). Under 1% is a stray press rather than progress.
 */
function progressPercent(episode: Episode): number | null {
  if (episode.watched) return null;
  const { position_secs: position, duration_secs: total } = episode;
  if (!position || !total || total <= 0) return null;
  const pct = (position / total) * 100;
  return pct >= 1 ? Math.min(pct, 100) : null;
}

export default function TitleDetailView({
  title,
  onPlayFile,
  onBack,
  onFindMatch,
  onRelinked,
  filesChanged = 0,
  onOpenTitle,
  onOpenPerson,
  onPosterChosen,
}: Props) {
  /**
   * A title kept without a match (`provider = 'local'`, local_title.rs): its
   * name and year are the person's, so they can change them here, and send it
   * back to Needs attention to be matched after all.
   */
  const isLocal = title.provider === 'local';
  const can = useCapabilities();
  /** The name and year as renamed on this page, until the list is read again. */
  const [named, setNamed] = useState<{ title: string; year: number | null; overview: string | null } | null>(null);
  const name = named?.title ?? title.title;
  const year = named ? named.year : title.year;
  const overview = named ? named.overview : title.overview;
  const [renaming, setRenaming] = useState<{ name: string; year: string; overview: string } | null>(null);
  /** Pictures chosen on this page (GitHub #36): shown at once, until the list is read again. */
  const [chosenArt, setChosenArt] = useState<{ poster?: string | null; backdrop?: string | null }>({});
  const [renameError, setRenameError] = useState<string | null>(null);
  const [detail, setDetail] = useState<TitleDetail | null>(null);
  // A child's profile: only what it may see, in "More like this" and the collection (child.ts).
  const childView = useChildRules();
  const isChild = childView !== null;
  const shownCollection = useMemo(
    () =>
      (detail?.about.collection ?? []).filter((t) =>
        titleAllowed(t, childView?.rules ?? null, childView?.country ?? null)
      ),
    [detail, childView]
  );
  const shownSimilar = useMemo(
    () =>
      (detail?.about.similar ?? []).filter((t) =>
        titleAllowed(t, childView?.rules ?? null, childView?.country ?? null)
      ),
    [detail, childView]
  );
  const [error, setError] = useState<string | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  const [trailerPath, setTrailerPath] = useState<string | null>(null);
  /** Extras kept beside the files (extras.rs), read from disk. */
  const [extras, setExtras] = useState<Extra[]>([]);
  /** A YouTube trailer plays in Skrin (or the YouTube app), not the browser. */
  /** For a series: the episode the Play button will actually start. */
  const [nextUp, setNextUp] = useState<EpisodeRef | null>(null);
  /** For a series: whether that has been asked yet — see the landing below. */
  const [nextUpAsked, setNextUpAsked] = useState(false);

  // Land on the primary action. That is Play for a film, and Play for a series
  // too now that it names the episode it will start; only a series with nothing
  // to continue falls back to the episode list. Landing on Back instead — the
  // first control in the markup — would be technically navigable and useless.
  //
  // The old test was `detail?.movie_path`, which is set for a *series* as well
  // (it is the largest file), so the series branch was unreachable.
  const oneSeason = new Set(detail?.episodes.map((e) => e.season)).size <= 1;
  const { ref, focusKey } = useNavGroup({ kind: 'column' }, { focusKey: DETAIL_FOCUS_KEY });
  // Keep everything on this computer: nothing here reaches YouTube, and
  // TMDB's "More like this" is not shown.
  const offline = useOffline() !== false;

  // Back until the page is read, then Play — again for as long as the person
  // has not pressed anything (focusStore.ts `useLanding`). For a series it
  // waits for the next episode too: Play only exists once that is known, and
  // on a slow box it came after the episode list, so the page had already
  // landed on the first episode (owner, 2026-10-09). A series with nothing to
  // continue lands on its episodes.
  const ready = Boolean(detail) && (title.kind !== 'series' || nextUpAsked);
  useLanding(
    !ready
      ? DETAIL_BACK_KEY
      : title.kind === 'series' && !nextUp
        ? DETAIL_EPISODES_KEY
        : DETAIL_ACTIONS_KEY
  );

  /** Raised when Identify / Edit metadata moved some files: the page reads itself again. */
  const [reread, setReread] = useState(0);
  useEffect(() => {
    let cancelled = false;
    getTitleDetail(title.id)
      .then((result) => {
        if (cancelled) return;
        setDetail(result);
        // Default to the first season that actually has files.
        const owned = result.episodes.filter((e) => e.file_path);
        setSeason((owned[0] ?? result.episodes[0])?.season ?? null);
      })
      .catch((e) => !cancelled && setError(userError(e)));
    return () => {
      cancelled = true;
    };
  }, [title.id, reread, filesChanged]);

  /**
   * Which episode Play means, for a series.
   *
   * Asked of the database rather than derived from `detail.episodes`, because
   * that list comes from the metadata provider: a title matched with no episode
   * data would leave it empty while the files sit on disk perfectly playable.
   * Re-read after a watched toggle, since marking an episode seen changes the
   * answer.
   */
  useEffect(() => {
    if (title.kind !== 'series') return;
    let cancelled = false;
    firstUnwatchedEpisode(title.id)
      .then((found) => !cancelled && setNextUp(found))
      .catch((e) => console.warn('next episode lookup failed', e))
      // Failed or not, the page lands: on the episode list if there is no Play.
      .finally(() => !cancelled && setNextUpAsked(true));
    return () => {
      cancelled = true;
    };
  }, [title.id, title.kind, detail]);

  /**
   * What Play starts: the next episode for a series, the file for a film. The
   * label names the episode so a press is never a surprise.
   */
  const versionsHere = useTitleVersions(title.id, detail);
  const { versions, chosen } = useChosenVersion(
    title.kind === 'series'
      ? nextUp
        ? versionsHere.groups.get(`${nextUp.season}:${nextUp.episode}`)
        : undefined
      : versionsHere.groups.get('film'),
    versionsHere.choice,
    versionsHere.screen
  );
  const [versionsOpen, setVersionsOpen] = useState(false);
  /** "Identify / Edit metadata" is up (FilesAndTitle.tsx), the poster choice in it. */
  const [wrongOpen, setWrongOpen] = useState(false);
  const posterChosen = useCallback(async () => {
    try {
      setDetail(await getTitleDetail(title.id));
    } catch (e) {
      setError(userError(e));
    }
    onPosterChosen?.();
  }, [title.id, onPosterChosen]);
  const { setChoice } = versionsHere;
  const pickedVersion = useCallback(
    (v: Version) => {
      setChoice({ path: v.path, key: v.key });
      void chooseVersion(title.id, v.path, v.key).catch((e) =>
        console.warn('version choice not kept', e)
      );
    },
    [title.id, setChoice]
  );

  const primary = useMemo((): (PlayRequest & { what: string }) | null => {
    // A film or episode here more than once: the version picked (versions.ts).
    const file = chosen ? { path: chosen.path, fileId: chosen.file_id } : null;
    if (title.kind === 'series') {
      if (!nextUp) return null;
      const code = `S${String(nextUp.season).padStart(2, '0')}E${String(nextUp.episode).padStart(2, '0')}`;
      return {
        path: file?.path ?? nextUp.path,
        label: episodeLabel(name, nextUp.season, nextUp.episode),
        fileId: file?.fileId ?? nextUp.file_id,
        episodeName: nextUp.name,
        what: ` ${code}`,
      };
    }
    if (!detail?.movie_path) return null;
    return {
      path: file?.path ?? detail.movie_path,
      label: name,
      fileId: file?.fileId ?? detail.movie_file_id,
      what: '',
    };
  }, [title.kind, name, nextUp, detail, chosen]);
  // Audio & subtitles before Play (trackPick.ts): from what the probe read
  // in the file Play starts — for a show, the episode it starts — kept where
  // the player keeps a choice made while watching. Nothing read: no button.
  const [tracksOf, setTracksOf] = useState<{ fileId: number; pick: TrackPick | null; prefs: TitlePrefs } | null>(
    null
  );
  const [tracksOpen, setTracksOpen] = useState(false);
  const [tracksRead, setTracksRead] = useState(0);
  const playFileId = primary?.fileId ?? null;
  // Another file (a version, the next episode): nothing shown until it is read.
  const tracks = useMemo(
    () =>
      tracksOf && tracksOf.fileId === playFileId && tracksOf.pick
        ? { pick: tracksOf.pick, prefs: tracksOf.prefs }
        : null,
    [tracksOf, playFileId]
  );
  useEffect(() => {
    if (playFileId === null) return;
    let live = true;
    void Promise.all([fileFacts(playFileId), getTitlePrefs(title.id), readLanguageDefaults()])
      .then(([facts, prefs, defaults]) => {
        const pick = trackPick(facts?.details ?? null, prefs, defaults);
        if (live) setTracksOf({ fileId: playFileId, pick, prefs });
      })
      .catch((e) => console.warn('track choice not read', e));
    return () => {
      live = false;
    };
  }, [playFileId, title.id, tracksRead]);
  const pickedTrack = useCallback(
    (choice: { audio: string } | { sub: string }) => {
      if (!tracks) return;
      void setTitlePrefs(title.id, pickedPrefs(tracks.pick, tracks.prefs, choice))
        .then(() => setTracksRead((n) => n + 1))
        .catch((e) => console.warn('track choice not kept', e));
    },
    [tracks, title.id]
  );
  /** The file a film's Media info describes: the version Play would start. */
  const filmFileId = primary?.fileId ?? detail?.movie_file_id ?? null;

  /**
   * An episode row's Play: where that episode is here more than once, the
   * version with the words picked last time, else the one that fits the screen.
   */
  const playEpisode = useCallback(
    async (request: PlayRequest, season: number, episode: number) => {
      const files = versionsHere.groups.get(`${season}:${episode}`);
      if (files) {
        const v = pickVersion(await readVersions(files), versionsHere.choice, versionsHere.screen);
        if (v) {
          onPlayFile({ ...request, path: v.path, fileId: v.file_id });
          return;
        }
      }
      onPlayFile(request);
    },
    [versionsHere, onPlayFile]
  );

  /**
   * Where that would resume, by the player's own rule — so "Resume 1:02:14"
   * is what the player then does, and "Play from start" is only offered when
   * there is something to start over from.
   */
  const [resumeAt, setResumeAt] = useState<number | null>(null);
  /** Or the share of the file, when only Trakt's percentage is known here. */
  const [resumeAtShare, setResumeAtShare] = useState<number | null>(null);
  const primaryFileId = primary?.fileId ?? null;
  useEffect(() => {
    if (primaryFileId === null) return;
    let cancelled = false;
    const read = () =>
      getProgress(primaryFileId)
        .then((progress) => {
          if (cancelled) return;
          setResumeAt(resumePoint(progress));
          setResumeAtShare(resumeShare(progress));
        })
        .catch((e) => console.warn('resume lookup failed', e));
    void read();
    // Where another device stopped, from Trakt — read again if it changed.
    traktResumeSync()
      .then((changed) => {
        if (changed > 0) void read();
      })
      .catch((e) => console.warn('trakt: resume points not read', e));
    return () => {
      cancelled = true;
    };
  }, [primaryFileId]);

  /**
   * "Ends at 22:47": when what Play starts would finish if started now, from
   * where it would resume. Moved on each minute while the page is open.
   */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const playMins =
    (title.kind === 'series'
      ? detail?.episodes.find((e) => nextUp && e.season === nextUp.season && e.episode === nextUp.episode)
          ?.runtime_mins
      : null) ?? title.runtime_mins;
  const left = primary ? secondsLeft(playMins, resumeAt, resumeAtShare) : null;
  const endsAt = left !== null ? endsAtLabel(0, left, now) : null;

  const seasons = useMemo(() => {
    if (!detail) return [];
    // Specials (season 0) last: they are extras, and first in the row they
    // were the first thing a remote landed on.
    return [...new Set(detail.episodes.map((e) => e.season))].sort(
      (a, b) => Number(a === 0) - Number(b === 0) || a - b
    );
  }, [detail]);

  /**
   * Open on the season Play would continue in. The list used to open on the
   * first season whatever you were watching, so Play said S04E05 above a list
   * of season one. Only on arrival: marking a season watched moves the next
   * episode on, and the list must not jump to another season under the
   * remote because of it — nor after a season tab has been pressed.
   */
  const seasonPicked = useRef(false);
  const nextUpSeason = nextUp?.season ?? null;
  useEffect(() => {
    if (nextUpSeason === null || seasonPicked.current) return;
    seasonPicked.current = true;
    setSeason(nextUpSeason);
  }, [nextUpSeason]);

  const visibleEpisodes = useMemo(
    () => detail?.episodes.filter((e) => e.season === season) ?? [],
    [detail, season]
  );

  /**
   * What + Playlist adds (LOCAL-MEDIA.md phase 5): the film, or the episodes
   * of the season shown that are here, in order. A single episode is added
   * by the "+" on its row, or from the player.
   */
  const playlistItems = useMemo((): NewItem[] => {
    if (title.kind === 'series') {
      return visibleEpisodes.flatMap((e) =>
        e.file_id !== null && e.file_path ? [{ path: e.file_path, file_id: e.file_id }] : []
      );
    }
    return detail?.movie_path ? [{ path: detail.movie_path, file_id: detail.movie_file_id }] : [];
  }, [title.kind, visibleEpisodes, detail]);
  /** The playlist dialog, open for these items: the page's, or one episode's. */
  const [playlistFor, setPlaylistFor] = useState<{ items: NewItem[]; what: string } | null>(null);
  const seasonWords = season === 0 ? 'specials' : `season ${season ?? ''}`;
  const [playlistNote, setPlaylistNote] = useState<string | null>(null);

  /**
   * Look for a trailer file on disk, anchored on any video we hold for this
   * title — trailers live beside the media, so without a file there is nowhere
   * to look.
   */
  const anchorPath = detail?.movie_path ?? detail?.episodes.find((e) => e.file_path)?.file_path ?? null;
  useEffect(() => {
    if (!anchorPath) return;

    let cancelled = false;
    findLocalTrailer(anchorPath)
      .then((found) => !cancelled && setTrailerPath(found))
      .catch((e) => console.warn('local trailer lookup failed', e));
    listExtras(anchorPath)
      .then((found) => !cancelled && setExtras(found))
      .catch((e) => console.warn('extras lookup failed', e));

    return () => {
      cancelled = true;
    };
  }, [anchorPath]);

  // The show's or film's tune, when Settings → Playback → Theme music is on.
  useThemeMusic(anchorPath);

  /**
   * Flip the watched flag, then re-read the whole detail rather than patching
   * the row in place. One file can back both an episode row and the movie
   * entry, so a local patch would update one of them and leave the other
   * disagreeing with the database.
   */
  const toggleWatched = useCallback(
    async (fileId: number, watched: boolean) => {
      try {
        await setWatched(fileId, watched);
        const fresh = await getTitleDetail(title.id);
        setDetail(fresh);
        // Home re-reads Continue Watching whenever it is shown, so there is
        // nothing to notify here — see the effect in Browse.tsx.
      } catch (e) {
        setError(userError(e));
      }
    },
    [title.id]
  );

  /**
   * Mark every episode of the season on screen, one way or the other. A
   * season caught up on elsewhere used to take a press per episode.
   */
  const ownedInSeason = visibleEpisodes.filter((e) => e.file_path && e.file_id !== null);
  const seasonWatched = ownedInSeason.length > 0 && ownedInSeason.every((e) => e.watched);
  const markSeason = useCallback(async () => {
    try {
      for (const episode of ownedInSeason) {
        if (episode.watched !== !seasonWatched) {
          await setWatched(episode.file_id as number, !seasonWatched);
        }
      }
      setDetail(await getTitleDetail(title.id));
    } catch (e) {
      setError(userError(e));
    }
  }, [ownedInSeason, seasonWatched, title.id]);

  // Subtitles for the whole season in one press (useSeasonSubtitles.ts). The
  // ring goes to "Fetch N" once counted, and back to the button after.
  const seasonSubs = useSeasonSubtitles(
    title.kind === 'series' ? visibleEpisodes : NO_EPISODES,
    season,
    seasonWords
  );
  const subsPhase = seasonSubs?.phase.kind ?? 'idle';
  const lastSubsPhase = useRef(subsPhase);
  useEffect(() => {
    if (subsPhase === lastSubsPhase.current) return;
    lastSubsPhase.current = subsPhase;
    if (subsPhase === 'confirm') navFocus(SEASON_SUBS_GO_KEY);
    else navFocus(SEASON_SUBS_KEY);
  }, [subsPhase]);

  // A film's badges describe its file; a series' describe the season on
  // screen, which opens on the one Play continues in (see seasonBadges.ts).
  const studios = detail?.studios ?? NO_STUDIOS;
  const seasonBadges = useSeasonBadges(title.id, title.kind === 'series' ? season : null, studios);
  const seasonHeading = (() => {
    if (!seasonBadges || !detail) return undefined;
    const owned = detail.episodes.filter(
      (e) => e.season === seasonBadges.season && e.file_path
    ).length;
    const name = seasonBadges.season === 0 ? 'Specials' : `Season ${seasonBadges.season}`;
    return `${name} · ${owned === 1 ? '1 episode' : `${owned} episodes`}`;
  })();

  const ownedCount = detail?.episodes.filter((e) => e.file_path).length ?? 0;
  const watchedCount = detail?.episodes.filter((e) => e.file_path && e.watched).length ?? 0;

  /**
   * Every episode of the show, one way or the other. Each one goes through
   * set_watched like a single press; what SIMKL and Trakt are told queues in
   * the outbox and leaves as one batch a moment later (send_soon).
   */
  const showWatched = ownedCount > 0 && watchedCount === ownedCount;
  const markShow = useCallback(async () => {
    try {
      for (const episode of detail?.episodes ?? []) {
        if (episode.file_path && episode.file_id !== null && episode.watched !== !showWatched) {
          await setWatched(episode.file_id, !showWatched);
        }
      }
      setDetail(await getTitleDetail(title.id));
    } catch (e) {
      setError(userError(e));
    }
  }, [detail, showWatched, title.id]);

  /** The collection's first film not watched yet, and Play for it. */
  const collectionNext = shownCollection.find((t) => !t.watched) ?? null;
  const playCollection = useCallback(
    async (film: Title) => {
      try {
        const other = await getTitleDetail(film.id);
        if (!other.movie_path) return;
        onPlayFile({
          path: other.movie_path,
          label: film.title,
          fileId: other.movie_file_id,
          titleId: film.id,
        });
      } catch (e) {
        setError(userError(e));
      }
    },
    [onPlayFile]
  );

  // The landing spot for a series: the first episode in the visible season that
  // is actually playable. Missing episodes are rendered but not focusable, so
  // aiming at one would leave focus nowhere.
  const firstOwnedId = visibleEpisodes.find((e) => e.file_path)?.id ?? null;

  // Artwork comes from the freshly fetched row once it arrives: the title in
  // props is a snapshot from the rail, and may predate the artwork cache
  // filling in.
  const shown = detail?.title ?? title;
  /** The system's own country's age rating, or nothing (ageRating.ts). */
  const country = useSystemCountry();
  const rating = localRating(detail?.about.certifications, country);
  /** The poster of the season on screen, when TMDB has one. */
  const seasonPoster =
    title.kind === 'series' && season !== null
      ? detail?.about.season_posters.find((p) => p.season === season)
      : undefined;

  const startRename = useCallback(() => {
    setRenameError(null);
    setRenaming({ name, year: year ? String(year) : '', overview: overview ?? '' });
  }, [name, year, overview]);
  // Into the name field once it is drawn, the way a remote would expect.
  // Only when the form opens, not at every keystroke in it.
  // Back on Rename when it closes. Both as the change is drawn: the field
  // and the button are registered by then (focusStore.ts).
  const renamingOpen = renaming !== null;
  const wasRenaming = useRef(false);
  useLayoutEffect(() => {
    if (renamingOpen) navFocus(RENAME_INPUT_KEY);
    else if (wasRenaming.current) navFocus(RENAME_BUTTON_KEY);
    wasRenaming.current = renamingOpen;
  }, [renamingOpen]);
  const endRename = useCallback(() => {
    setRenaming(null);
    setRenameError(null);
  }, []);
  const saveRename = useCallback(async () => {
    if (!renaming) return;
    const read = readLocalName(renaming.name, renaming.year);
    if (typeof read === 'string') {
      setRenameError(read);
      return;
    }
    try {
      await renameLocalTitle(title.id, read.name, read.year, renaming.overview);
      setNamed({ title: read.name, year: read.year, overview: renaming.overview.trim() || null });
      endRename();
    } catch (e) {
      setRenameError(userError(e));
    }
  }, [renaming, title.id, endRename]);
  /** Edit details → a picture from anywhere on disk (the system's own file picker). */
  const choosePicture = useCallback(
    async (kind: 'poster' | 'backdrop') => {
      try {
        const path = await openFileDialog({
          multiple: false,
          directory: false,
          filters: [{ name: 'Pictures', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
        });
        if (typeof path !== 'string') return;
        const shownAt = await chooseLocalPicture(title.id, kind, path);
        setChosenArt((art) => ({ ...art, [kind]: shownAt }));
        setRenameError(null);
      } catch (e) {
        setRenameError(userError(e));
      }
    },
    [title.id]
  );
  const sendToFindMatch = useCallback(async () => {
    try {
      await findMatchForLocal(title.id);
      onFindMatch?.();
    } catch (e) {
      setError(userError(e));
    }
  }, [title.id, onFindMatch]);

  // The row under the title always has My list, so it always has somewhere
  // to land; Play is the current item once it exists.
  const listed = useOnMyList(title.id);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isMyListKey(e)) return;
      e.preventDefault();
      void toggleMyList(title.id);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [title.id]);

  return (
    <FocusProvider value={focusKey}>
      <div className="detail" ref={ref}>
        <Art
          className="detail-backdrop"
          screenRem="window"
          local={chosenArt.backdrop ?? shown.backdrop_path}
          remote={shown.backdrop_url}
          fallback={<div className="detail-backdrop drawn-backdrop" style={drawnStyle(shown.title, shown.year)} />}
        />
        <div className="detail-scrim" />

        {/* Sticky under the top bar while the page scrolls by (T25):
            `stickyTop` marks it for the one scroll rule to keep the ring
            clear of (focusScroll.ts), measured, never a constant. */}
        <FocusButton focusKey={DETAIL_BACK_KEY} className="back-button" stickyTop onSelect={onBack}>
          ← Back
        </FocusButton>

        <div className="detail-body">
          <div className="detail-head">
            <Art
              className="detail-poster"
              screenRem={11.875}
              local={chosenArt.poster ?? shown.poster_path}
              remote={sizedPoster(shown.poster_url, 'w780')}
              fallback={<DrawnPoster className="detail-poster" title={shown.title} year={shown.year} />}
            />
            <div className="detail-info">
              <h1>{name}</h1>
              <div className="detail-meta">
                {/* The age rating boxed, as a disc case or a TV guide shows
                    it, so it reads as a rating rather than one more word. */}
                {rating && (
                  <span className="detail-cert" aria-label={`Rated ${rating}`}>
                    {rating}
                  </span>
                )}
                {[
                  year,
                  runtimeLabel(title.runtime_mins),
                  endsAt ? `Ends at ${endsAt}` : null,
                  title.kind === 'series' ? `${ownedCount} episodes in library` : null,
                  title.kind === 'series' && watchedCount > 0
                    ? `${watchedCount} watched`
                    : null,
                  parseGenres(title.genres).join(', ') || null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                {/* Scores, each named by where it comes from: IMDb's from
                    its own ratings file, TMDB's from its users. */}
                {shown.imdb_rating ? (
                  <span className="detail-score">
                    <span className="detail-score-source imdb">IMDb</span>
                    {shown.imdb_rating.toFixed(1)}
                  </span>
                ) : null}
                {shown.tomatometer !== null && shown.tomatometer !== undefined ? (
                  <span className="detail-score">
                    <span className="detail-score-source rt">Rotten Tomatoes</span>
                    {shown.tomatometer}%
                  </span>
                ) : null}
                {title.rating ? (
                  <span className="detail-score">
                    <span className="detail-score-source tmdb">TMDB</span>
                    {title.rating.toFixed(1)}
                  </span>
                ) : null}
              </div>
              {overview && <p className="detail-overview">{overview}</p>}
              {/* Wikipedia's text is CC BY-SA, which asks for a credit where
                  it is used; the rest of a Wikidata title is CC0. */}
              {overview && title.provider === 'wikidata' && (
                <p className="detail-credit muted">From Wikipedia · CC BY-SA 4.0</p>
              )}
              {detail &&
                [
                  ...creditLines(detail.about, title.kind),
                  ...(title.kind === 'series' ? [showStatusLine(detail.about, todayString())] : []),
                ]
                  .filter(Boolean)
                  .map((line) => (
                    <p className="detail-crew" key={line}>
                      {line}
                    </p>
                  ))}

              <FocusGroup
                kind="row"
                focusKey={DETAIL_ACTIONS_KEY}
                current={primary ? DETAIL_PLAY_KEY : DETAIL_LIST_KEY}
                // The page as near its top as keeps the row in sight: the
                // title, its picture and its overview with it.
                pageTop
                className="detail-actions"
              >
                {renaming ? (
                  <>
                    <FocusInput
                      focusKey={RENAME_INPUT_KEY}
                      className="detail-rename-input"
                      value={renaming.name}
                      onChange={(v) => setRenaming({ ...renaming, name: v })}
                      onEnter={() => void saveRename()}
                      placeholder="Name"
                    />
                    <FocusInput
                      className="detail-rename-input detail-rename-year"
                      value={renaming.year}
                      onChange={(v) => setRenaming({ ...renaming, year: v })}
                      onEnter={() => void saveRename()}
                      placeholder="Year"
                    />
                    <FocusButton
                      className="btn-primary"
                      onSelect={() => void saveRename()}
                    >
                      Save
                    </FocusButton>
                    <FocusButton className="btn-secondary" onSelect={endRename}>
                      Cancel
                    </FocusButton>
                  </>
                ) : (
                  <>
                {/* A series and a film need different questions asked.
                    `detail.movie_path` is the largest file by size, which for a
                    series is whichever episode happens to be biggest — often a
                    feature-length finale. Play has to mean "carry on with this
                    show", and it says which episode so a press is never a
                    surprise. */}
                {primary && (
                  <FocusButton
                    focusKey={DETAIL_PLAY_KEY}
                    className="btn-primary"
                    onSelect={() => onPlayFile(primary)}
                  >
                    {resumeAt !== null
                      ? `▶ Resume${primary.what} from ${formatTime(resumeAt)}`
                      : resumeAtShare !== null
                        ? `▶ Resume${primary.what} at ${Math.round(resumeAtShare * 100)} %`
                        : `▶ Play${primary.what}`}
                  </FocusButton>
                )}
                {primary && (resumeAt !== null || resumeAtShare !== null) && (
                  <FocusButton
                    className="btn-secondary"
                    onSelect={() => onPlayFile({ ...primary, fromStart: true })}
                  >
                    Play from start
                  </FocusButton>
                )}
                {/* The same film or episode in more than one file: which one
                    Play uses, by its words, and the list to pick another. */}
                {primary && chosen && versions.length > 1 && !isChild && (
                  <FocusButton
                    focusKey={DETAIL_VERSION_KEY}
                    className="btn-secondary"
                    label={`Version: ${chosen.words}. Choose another`}
                    onSelect={() => setVersionsOpen(true)}
                  >
                    Version · {chosen.key}
                  </FocusButton>
                )}
                {primary && tracks && (
                  <FocusButton
                    focusKey={DETAIL_TRACKS_KEY}
                    className="btn-secondary detail-tracks"
                    label={`${pickWords(tracks.pick)}. Choose audio and subtitles`}
                    onSelect={() => setTracksOpen(true)}
                  >
                    {pickWords(tracks.pick)}
                  </FocusButton>
                )}

                {/* Beside Play: keeping it for later is decided on the same
                    look as playing it now. L does the same from anywhere on
                    the page. */}
                <FocusButton
                  focusKey={DETAIL_LIST_KEY}
                  className={`btn-secondary ${listed ? 'on-list' : ''}`}
                  title="My list: to watch later, on Home"
                  onSelect={() => void toggleMyList(title.id)}
                >
                  {listed ? '✓ On My list' : '+ My list'}
                </FocusButton>

                {/* Series get their watched toggle per episode, on the rows.
                    A film is a single file, so this is the only place it can
                    go — and it is what makes "watched" correctable when a
                    stopped playback never reached the completion threshold. */}
                {title.kind !== 'series' && primary?.fileId != null && (
                  <FocusButton
                    className={`btn-secondary ${detail?.movie_watched ? 'watched-on' : ''}`}
                    onSelect={() =>
                      void toggleWatched(primary.fileId as number, !detail?.movie_watched)
                    }
                  >
                    {detail?.movie_watched ? '✓ Watched' : 'Mark watched'}
                  </FocusButton>
                )}

                {title.kind === 'series' && ownedCount > 0 && (
                  <FocusButton
                    className={`btn-secondary ${showWatched ? 'watched-on' : ''}`}
                    onSelect={() => void markShow()}
                  >
                    {showWatched ? '✓ Show watched' : 'Mark show watched'}
                  </FocusButton>
                )}

                {/* A local file always wins: no ads, no network, and it plays
                    through the same mpv pipeline as everything else. */}
                {trailerPath && (
                  <FocusButton
                    className="btn-secondary"
                    onSelect={() =>
                      // fileId and titleId are both null on purpose. A trailer
                      // is ephemeral: no resume point, no Continue Watching
                      // row, and no writing this file's audio/subtitle choice
                      // into the show's remembered languages.
                      onPlayFile({ path: trailerPath, label: `${title.title} · Trailer`, fileId: null, titleId: null })
                    }
                  >
                    ▶ Trailer
                  </FocusButton>
                )}

                {/* YouTube's own player: the YouTube app on Android, the
                    embed in Skrin's overlay on Windows, the browser elsewhere
                    and whenever YouTube refuses (trailer.ts). */}
                {!trailerPath && shown.trailer_key && !offline && (
                  <FocusButton
                    className="btn-secondary"
                    onSelect={() => void playTrailer(shown.trailer_key as string, title.title)}
                  >
                    ▶ Trailer
                  </FocusButton>
                )}

                {/* Kept without a match: the name is the person's to change,
                    and the match can still be found (LOCAL-MEDIA.md phase 3). */}
                {isLocal && (
                  <FocusButton
                    focusKey={RENAME_BUTTON_KEY}
                    className="btn-secondary"
                    onSelect={startRename}
                  >
                    Edit details
                  </FocusButton>
                )}
                {isLocal && (
                  <FocusButton
                    className="btn-secondary"
                    onSelect={() => void sendToFindMatch()}
                  >
                    Find a match
                  </FocusButton>
                )}

                {playlistItems.length > 0 && (
                  <FocusButton
                    className="btn-secondary"
                    onSelect={() =>
                      setPlaylistFor({
                        items: playlistItems,
                        what:
                          title.kind !== 'series'
                            ? 'the film'
                            : season === 0
                              ? 'the specials'
                              : seasonWords,
                      })
                    }
                  >
                    {title.kind !== 'series'
                      ? '+ Playlist'
                      : `+ Playlist (${seasonWords})`}
                  </FocusButton>
                )}

                {/* The files this title holds, folder by folder (GitHub #14):
                    one moved to another season, made its own title or
                    unlinked alone; the poster it shows (T20, a Poster button
                    of its own until round 12b); and the same search as Needs
                    attention for a title that is wrong altogether (T19).
                    Titles kept under their own name have it too. Last in the
                    row: the rarest thing anyone comes to a title's page for. */}
                {onRelinked && (
                  <FocusButton
                    className="btn-secondary"
                    onSelect={() => setWrongOpen(true)}
                  >
                    Identify / Edit metadata
                  </FocusButton>
                )}
                  </>
                )}
              </FocusGroup>
              {/* Edit details, the rest (GitHub #36): a description and
                  pictures of the person's own, kept in the library only. */}
              {renaming && (
                <FocusGroup kind="row" className="detail-rename-more">
                  <FocusInput
                    className="detail-rename-input detail-rename-overview"
                    value={renaming.overview}
                    onChange={(v) => setRenaming({ ...renaming, overview: v })}
                    onEnter={() => void saveRename()}
                    placeholder="Description"
                  />
                  {can?.folder_picker && (
                    <FocusButton className="btn-secondary" onSelect={() => void choosePicture('poster')}>
                      Choose a poster…
                    </FocusButton>
                  )}
                  {can?.folder_picker && (
                    <FocusButton className="btn-secondary" onSelect={() => void choosePicture('backdrop')}>
                      Choose a background…
                    </FocusButton>
                  )}
                </FocusGroup>
              )}
              {renameError && <div className="detail-error">{renameError}</div>}
              {playlistNote && <div className="detail-note">{playlistNote}</div>}
              {wrongOpen && onRelinked && (
                <FilesAndTitle
                  titleId={title.id}
                  name={name}
                  year={year ?? null}
                  isSeries={title.kind === 'series'}
                  isLocal={isLocal}
                  onClose={() => setWrongOpen(false)}
                  onDone={onRelinked}
                  onChanged={() => setReread((n) => n + 1)}
                  onPosterChosen={() => void posterChosen()}
                />
              )}
              {versionsOpen && chosen && (
                <VersionDialog
                  what={primary?.what ? `${name}${primary.what}` : name}
                  versions={versions}
                  current={chosen.file_id}
                  onChoose={pickedVersion}
                  // The ring goes back to the Version button by itself: a
                  // dialog gives it back to what opened it (focusStore.ts).
                  onClose={() => setVersionsOpen(false)}
                />
              )}
              {tracksOpen && tracks && (
                <TrackChoiceDialog
                  what={primary?.what ? `${name}${primary.what}` : name}
                  show={title.kind === 'series'}
                  pick={tracks.pick}
                  onChoose={pickedTrack}
                  onClose={() => setTracksOpen(false)}
                />
              )}
              {playlistFor && (
                <PlaylistDialog
                  items={playlistFor.items}
                  what={playlistFor.what}
                  onClose={(message) => {
                    setPlaylistFor(null);
                    setPlaylistNote(message);
                  }}
                />
              )}
              {/* Under Play, about the file it would play; only on Android, and
                  only when that file is far above what Android says the
                  device's video chip is made for (heavyFile.ts). */}
              <HeavyFileNotice
                fileId={primary?.fileId ?? detail?.movie_file_id ?? null}
                runtimeMins={
                  (title.kind === 'series'
                    ? detail?.episodes.find((e) => e.file_id === primary?.fileId)?.runtime_mins
                    : null) ?? title.runtime_mins
                }
                what={title.kind === 'series' ? 'episode' : 'film'}
              />
              {/* Below the buttons, not above them: three rows of tiles above
                  Play pushed it off a TV screen under a long description, and
                  Play is where a remote lands. One headed section, like Cast
                  (round 12b, a tester's "Media info"): a film's file details
                  fold out under its tiles. A show's stay at the page's foot —
                  they describe one episode, the tiles the whole season, and
                  Down from Play to the seasons stays one press. */}
              {title.kind === 'series' ? (
                seasonBadges && (
                  <section className="media-info">
                    <h2 className="cast-heading">Media info</h2>
                    <BadgeRows rows={seasonBadges.rows} heading={seasonHeading} />
                  </section>
                )
              ) : (
                filmFileId !== null && (
                  <section className="media-info">
                    <h2 className="cast-heading">Media info</h2>
                    <MediaBadges fileId={filmFileId} kind={title.kind} studios={studios} />
                    <FileInfo focusKey={DETAIL_FILE_KEY} fileId={filmFileId} what="film" />
                  </section>
                )
              )}
            </div>
          </div>

          {error && <div className="detail-error">{error}</div>}

          {seasons.length > 0 && (
            <>
              {seasonPoster && (
                <div className="season-picture">
                  <Art
                    className="season-poster"
                    screenRem={5}
                    local={seasonPoster.poster_path}
                    remote={seasonPoster.poster_url}
                    lazy
                    fallback={<div className="season-poster" />}
                  />
                  <span>{season === 0 ? 'Specials' : `Season ${season}`}</span>
                </div>
              )}
              <FocusGroup
                kind="row"
                focusKey={DETAIL_SEASONS_KEY}
                current={seasons.length > 1 && season !== null ? seasonKey(season) : undefined}
                focusable={seasons.length > 1 || ownedInSeason.length > 1 || !!seasonSubs}
                passOver={oneSeason ? PASS_DOWN : undefined}
                className="season-bar"
              >
              {seasons.length > 1 && (
                <div className="season-tabs">
                  {seasons.map((s) => (
                    <FocusButton
                      key={s}
                      focusKey={seasonKey(s)}
                      className={season === s ? 'active' : ''}
                      onSelect={() => {
                        seasonPicked.current = true;
                        setSeason(s);
                      }}
                    >
                      {s === 0 ? 'Specials' : `Season ${s}`}
                    </FocusButton>
                  ))}
                </div>
              )}
              {ownedInSeason.length > 1 && (
                <FocusButton
                  className="season-watched"
                  onSelect={() => void markSeason()}
                >
                  {seasonWatched ? 'Mark season as not watched' : '✓ Mark season watched'}
                </FocusButton>
              )}
              {seasonSubs &&
                (seasonSubs.phase.kind === 'confirm' ? (
                  <>
                    <FocusButton
                      focusKey={SEASON_SUBS_GO_KEY}
                      className="season-watched season-subs"
                      onSelect={seasonSubs.onFetch}
                    >
                      {`Fetch ${seasonSubs.phase.fits}`}
                    </FocusButton>
                    <FocusButton className="season-watched season-subs" onSelect={seasonSubs.onCancel}>
                      Not now
                    </FocusButton>
                  </>
                ) : (
                  <FocusButton
                    focusKey={SEASON_SUBS_KEY}
                    className="season-watched season-subs"
                    onSelect={seasonSubs.onPress}
                  >
                    {seasonSubs.label}
                  </FocusButton>
                ))}
              </FocusGroup>
              {seasonSubs?.message && (
                <p className="season-subs-note" role="status">
                  {seasonSubs.message}
                </p>
              )}

              <FocusGroup
                kind="list"
                focusKey={DETAIL_EPISODES_KEY}
                current={firstOwnedId !== null ? DETAIL_FIRST_EPISODE_KEY : undefined}
                focusable={firstOwnedId !== null}
                className="episode-list"
              >
                {visibleEpisodes.map((episode) => (
                  <EpisodeRow
                    key={episode.id}
                    episode={episode}
                    differences={
                      episode.file_id !== null
                        ? seasonBadges?.exceptions.get(episode.file_id)
                        : undefined
                    }
                    focusKey={episode.id === firstOwnedId ? DETAIL_FIRST_EPISODE_KEY : undefined}
                    onToggleWatched={() =>
                      void toggleWatched(episode.file_id as number, !episode.watched)
                    }
                    onAddToPlaylist={() =>
                      episode.file_path &&
                      setPlaylistFor({
                        items: [{ path: episode.file_path, file_id: episode.file_id }],
                        what:
                          season === 0
                            ? `special ${episode.episode}`
                            : `season ${season ?? ''}, episode ${episode.episode}`,
                      })
                    }
                    onPlay={() =>
                      episode.file_path &&
                      void playEpisode(
                        {
                          path: episode.file_path,
                          label: episodeLabel(name, episode.season, episode.episode),
                          fileId: episode.file_id,
                          episodeName: episode.name,
                        },
                        episode.season,
                        episode.episode
                      )
                    }
                  />
                ))}
              </FocusGroup>
            </>
          )}

          {/* The collection's films the library holds, in order, and Play for
              the first one not watched yet (TMDB `belongs_to_collection`). */}
          {detail && shownCollection.length > 1 && (
            <section className="detail-collection">
              <h2 className="cast-heading">Part of {detail.about.collection_name}</h2>
              <FocusGroup kind="row" focusKey={DETAIL_COLLECTION_KEY} className="rail-track">
                {collectionNext && (
                  <FocusButton
                    className="btn-secondary detail-collection-play"
                    onSelect={() => void playCollection(collectionNext)}
                  >
                    ▶ Play the series from {collectionNext.title}
                  </FocusButton>
                )}
                {shownCollection.map((film) => (
                  <Card
                    key={film.id}
                    title={film}
                    focusKey={`detail-collection:${film.id}`}
                    note={film.id === title.id ? 'This film' : null}
                    onSelect={(t) => (t.id === title.id ? undefined : onOpenTitle?.(t))}
                  />
                ))}
              </FocusGroup>
            </section>
          )}

          {/* TMDB's recommendations that the library holds, in TMDB's order;
              nothing at all when there are none. */}
          {detail && shownSimilar.length > 0 && !offline && (
            <section className="detail-similar">
              <h2 className="cast-heading">More like this</h2>
              <FocusGroup kind="row" focusKey={DETAIL_SIMILAR_KEY} className="rail-track">
                {shownSimilar.map((film) => (
                  <Card
                    key={film.id}
                    title={film}
                    focusKey={`detail-similar:${film.id}`}
                    onSelect={(t) => onOpenTitle?.(t)}
                  />
                ))}
              </FocusGroup>
            </section>
          )}

          {/* Extras kept beside the files (Extras, Featurettes, -featurette
              …), played as the trailer is: for no title's progress. */}
          {extras.length > 0 && (
            <section className="detail-extras">
              <h2 className="cast-heading">Extras</h2>
              <FocusGroup kind="row" focusKey={DETAIL_EXTRAS_KEY} className="rail-track extras-track">
                {extras.map((extra) => (
                  <FocusButton
                    key={extra.path}
                    focusKey={`detail-extra:${extra.path}`}
                    className="btn-secondary extras-item"
                    label={`${extra.name}, ${extra.kind}`}
                    onSelect={() =>
                      onPlayFile({
                        path: extra.path,
                        label: `${title.title} · ${extra.name}`,
                        fileId: null,
                        titleId: null,
                      })
                    }
                  >
                    <span className="extras-name">▶ {extra.name}</span>
                    <span className="extras-kind">{extra.kind}</span>
                  </FocusButton>
                ))}
              </FocusGroup>
            </section>
          )}

          {/* Each one with TMDB's id opens their page (PersonPage.tsx): what
              of the library they are in. Under the episodes and the
              collection, so the cast is never in the way of Play. */}
          {detail && detail.cast.length > 0 && (
            <section className="cast">
              <h2 className="cast-heading">Cast</h2>
              <FocusGroup
                kind="row"
                focusKey={DETAIL_CAST_KEY}
                className="cast-track"
              >
                {detail.cast.map((person) => {
                  const face = (
                    <>
                      <div className="cast-photo">
                        <Art
                          local={person.profile_path}
                          remote={person.profile_url}
                          lazy
                          fallback={
                            <div className="cast-photo-empty">
                              {person.name.slice(0, 1).toUpperCase()}
                            </div>
                          }
                        />
                      </div>
                      <div className="cast-name">{person.name}</div>
                      {person.character && <div className="cast-role">{person.character}</div>}
                    </>
                  );
                  // Every face can hold the ring, or a remote could never scroll
                  // a long cast into view: a cast known only by name (a title
                  // matched through Wikidata) was skipped on the box (owner,
                  // 2026-11-01). Only one with TMDB's id has a page to open.
                  const page = person.person_id && onOpenPerson ? person.person_id : null;
                  const who = person.character ? `${person.name}, ${person.character}` : person.name;
                  return (
                    <FocusButton
                      key={`${person.name}-${person.character ?? ''}`}
                      focusKey={`detail-cast:${person.person_id ?? person.name}`}
                      className="cast-member"
                      label={page ? who : `${who}, no page to open`}
                      onSelect={() => page && onOpenPerson?.(page, person.name)}
                    >
                      {face}
                    </FocusButton>
                  );
                })}
              </FocusGroup>
            </section>
          )}

          {title.kind === 'series' && (
            <FileInfo
              focusKey={DETAIL_FILE_KEY}
              fileId={primary?.fileId ?? detail?.movie_file_id ?? null}
              what="episode"
            />
          )}
        </div>
      </div>
    </FocusProvider>
  );
}

interface EpisodeRowProps {
  episode: Episode;
  /** What this episode has that its season mostly does not: `720p`, `SDR`. */
  differences?: string[];
  onPlay: () => void;
  onToggleWatched: () => void;
  onAddToPlaylist: () => void;
  focusKey?: string;
}

function EpisodeRow(props: EpisodeRowProps) {
  // An episode the library does not hold has nothing to play and nothing to
  // mark, so it is not a focus container at all — only a rendered gap. Giving
  // it one would put a landing spot in the focus tree with no reachable child
  // inside it: focus arrives and every further press does nothing, which is the
  // same silent dead end as focus parked on an unmounted component.
  return props.episode.file_path ? (
    <PlayableEpisodeRow {...props} />
  ) : (
    <MissingEpisodeRow episode={props.episode} />
  );
}

/**
 * A row the library actually holds.
 *
 * The row is an area of three controls, not one control: Left and Right move
 * between playing the episode, marking it watched and adding it to a
 * playlist; Up and Down move between rows. Its children are declared in
 * components of their own, under the row's provider, so they register in the
 * row and not in the episode list.
 */
function PlayableEpisodeRow({
  episode,
  differences,
  onPlay,
  onToggleWatched,
  onAddToPlaylist,
  focusKey,
}: EpisodeRowProps) {
  // A row of three, coming back to the one last held, as the list does.
  const { ref, focusKey: rowKey, hasFocusedChild } = useNavGroup(
    { kind: 'row', remember: true },
    { focusKey }
  );

  return (
    <FocusProvider value={rowKey}>
      <div
        ref={ref}
        className={`episode-row ${hasFocusedChild ? 'row-active' : ''} ${
          episode.watched ? 'watched' : ''
        }`}
      >
        <EpisodePlayArea episode={episode} differences={differences} onPlay={onPlay} />
        {/* A tick that stays out of the way until its row has the ring or
            the pointer — ten identical bright buttons down a season competed
            with the episodes themselves. The word appears with the ring. */}
        <FocusButton
          className={`watched-toggle ${episode.watched ? 'on' : ''}`}
          label={episode.watched ? 'Watched. Press to mark as not watched' : 'Mark watched'}
          title={episode.watched ? 'Watched. Press to mark as not watched' : 'Mark watched'}
          onSelect={onToggleWatched}
        >
          <span className="watched-tick" aria-hidden="true">
            ✓
          </span>
          <span className="watched-text">{episode.watched ? 'Watched' : 'Mark watched'}</span>
        </FocusButton>
        {/* Just this episode into a playlist (owner, 2026-10-18): a "+" only,
            as words on every row would look busy, and as quiet as the tick. */}
        <FocusButton
          className="episode-add"
          label="Add to a playlist"
          title="Add to a playlist"
          onSelect={onAddToPlaylist}
        >
          +
        </FocusButton>
      </div>
    </FocusProvider>
  );
}

/** The part of the row that plays the episode: still, title, overview, runtime. */
function EpisodePlayArea({
  episode,
  differences,
  onPlay,
}: {
  episode: Episode;
  differences?: string[];
  onPlay: () => void;
}) {
  // A season runs off the bottom of the screen: the one scroll rule keeps
  // the row holding the ring in sight (focusScroll.ts).
  const { ref, focused, navProps } = useFocusLeaf<HTMLDivElement>({
    focusKey: `episode:${episode.id}`,
    onSelect: onPlay,
  });

  const percent = progressPercent(episode);

  return (
    <div
      ref={ref}
      className={`episode-main ${focused ? 'focused' : ''}`}
      onClick={onPlay}
      {...navProps}
    >
      <div className="episode-still">
        <Art
          local={episode.still_path}
          remote={episode.still_url}
          lazy
          fallback={<div className="episode-still-empty" />}
        />
        <span className="episode-number">{episode.episode}</span>
        {episode.watched && (
          <span className="episode-watched-badge" aria-label="watched">
            ✓
          </span>
        )}
        {percent !== null && (
          <span className="episode-progress">
            <span className="episode-progress-fill" style={{ width: `${percent}%` }} />
          </span>
        )}
      </div>
      <div className="episode-text">
        <div className="episode-name">
          {episode.name ?? `Episode ${episode.episode}`}
          {/* Only where this episode is not like its season; a season all
              alike shows none. */}
          {differences?.map((difference) => (
            <span className="episode-difference" key={difference}>
              {difference}
            </span>
          ))}
        </div>
        {episode.overview && <p className="episode-overview">{episode.overview}</p>}
      </div>
      <div className="episode-runtime">{runtimeLabel(episode.runtime_mins)}</div>
    </div>
  );
}

/** A gap in the season: shown, greyed, and out of the focus tree entirely. */
function MissingEpisodeRow({ episode }: { episode: Episode }) {
  return (
    <div className="episode-row missing">
      <div className="episode-main">
        <div className="episode-still">
          <Art
            local={episode.still_path}
            remote={episode.still_url}
            lazy
            fallback={<div className="episode-still-empty" />}
          />
          <span className="episode-number">{episode.episode}</span>
        </div>
        <div className="episode-text">
          <div className="episode-name">
            {episode.name ?? `Episode ${episode.episode}`}
            <span className="episode-missing-tag">not in library</span>
          </div>
          {episode.overview && <p className="episode-overview">{episode.overview}</p>}
        </div>
        <div className="episode-runtime">{runtimeLabel(episode.runtime_mins)}</div>
      </div>
    </div>
  );
}
