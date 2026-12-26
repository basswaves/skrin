/**
 * A film's or a show's own page: its picture from the top right, what it is
 * and what can be done with it on a dark left side, what its file holds, and
 * for a show its episodes (EpisodeList.tsx). Five buttons at most: Play, the
 * sound and subtitles, My list, the trailer and More, which holds the rest
 * (MoreMenu.tsx). Layout and looks: detail.css.
 */
import { titleAllowed, useChildRules } from '../profiles/child';
import { userError } from './errors';
import { useCapabilities } from '../capabilities';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import './detail.css';
import { playTrailer } from './trailer';
import { useOffline } from '../net/offline';
import Art from './Art';
import DrawnPoster from './DrawnPoster';
import { drawnStyle } from './drawnColour';
import { sizedPoster } from './poster';
import FocusButton from './FocusButton';
import Icon, { type IconName } from './Icon';
import DiscButton from './DiscButton';
import TitleScores from './TitleScores';
import Dialog from './Dialog';
import EditDetails from './EditDetails';
import EpisodeList from './EpisodeList';
import MoreMenu, { type MoreItem } from './MoreMenu';
import { useTooDark } from './titleLogo';
import { findMatchForLocal } from '../metadata/api';
import FocusGroup, { FocusProvider } from './FocusGroup';
import { useNavGroup } from './focusGroups';
import { navFocus, useLanding } from './focusStore';
import { FactLine, TopMarks, leftOutRows, useFileRows } from './MediaBadges';
import HeavyFileNotice from './HeavyFileNotice';
import VersionDialog from './VersionDialog';
import TrackChoiceDialog from './TrackChoiceDialog';
import { pickedPrefs, pickShort, pickWords, trackPick, type TrackPick } from './trackPick';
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
import { count as countOf, endsAtLabel, formatTime } from './format';
import { creditLines, runtimeLabel, secondsLeft, showStatusLine, todayString } from './aboutTitle';
import { localRating, useSystemCountry } from './ageRating';
import { useThemeMusic } from './themeMusic';
import { useFileInfo } from './FileInfo';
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
import { useLeaveMovement } from './movement';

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
const DETAIL_TRACKS_KEY = 'detail-tracks';
const DETAIL_MORE_KEY = 'detail-more';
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
const DETAIL_SEASONS_KEY = 'detail-seasons';
const DETAIL_EPISODES_KEY = 'detail-episodes';
/** Under the episodes: the film's collection, the cast, the file's details. */
const DETAIL_COLLECTION_KEY = 'detail-collection';
const DETAIL_COLLECTION_ROW_KEY = 'detail-collection-row';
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
  /** The name and year as renamed on this page, until the list is read again. */
  const [named, setNamed] = useState<{
    title: string;
    year: number | null;
    overview: string | null;
  } | null>(null);
  const name = named?.title ?? title.title;
  const year = named ? named.year : title.year;
  const overview = named ? named.overview : title.overview;
  /** "Edit details" (EditDetails.tsx) is open. */
  const [editing, setEditing] = useState(false);
  /** Pictures chosen on this page (GitHub #36): shown at once, until the list is read again. */
  const [chosenArt, setChosenArt] = useState<{ poster?: string | null; backdrop?: string | null }>(
    {}
  );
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
  useLeaveMovement(ref, 'fade');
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
  const [tracksOf, setTracksOf] = useState<{
    fileId: number;
    pick: TrackPick | null;
    prefs: TitlePrefs;
  } | null>(null);
  const [tracksOpen, setTracksOpen] = useState(false);
  const [tracksRead, setTracksRead] = useState(0);
  const playFileId = primary?.fileId ?? null;
  const original = detail?.about.original_language ?? null;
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
        const pick = trackPick(facts?.details ?? null, prefs, defaults, original);
        if (live) setTracksOf({ fileId: playFileId, pick, prefs });
      })
      .catch((e) => console.warn('track choice not read', e));
    return () => {
      live = false;
    };
  }, [playFileId, title.id, tracksRead, original]);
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
   * An episode here more than once: the version with the words picked last
   * time, else the one that fits the screen. Null where there is one file.
   */
  const episodeVersion = useCallback(
    async (season: number, episode: number): Promise<Version | null> => {
      const files = versionsHere.groups.get(`${season}:${episode}`);
      if (!files) return null;
      return pickVersion(await readVersions(files), versionsHere.choice, versionsHere.screen);
    },
    [versionsHere]
  );
  /** An episode row's Play. */
  const playEpisode = useCallback(
    async (request: PlayRequest, season: number, episode: number) => {
      const v = await episodeVersion(season, episode);
      onPlayFile(v ? { ...request, path: v.path, fileId: v.file_id } : request);
    },
    [episodeVersion, onPlayFile]
  );

  /**
   * Where that would resume, by the player's own rule — so "Resume 1:02:14"
   * is what the player then does, and "Play from start" is only offered when
   * there is something to start over from.
   */
  const [resume, setResume] = useState<{
    /** The file it was asked for: the button may be another's by now. */
    fileId: number;
    at: number | null;
    share: number | null;
  } | null>(null);
  const primaryFileId = primary?.fileId ?? null;
  const known = resume !== null && resume.fileId === primaryFileId ? resume : null;
  const resumeAt = known?.at ?? null;
  /** Or the share of the file, when only Trakt's percentage is known here. */
  const resumeAtShare = known?.share ?? null;
  useEffect(() => {
    if (primaryFileId === null) return;
    let cancelled = false;
    const read = () =>
      getProgress(primaryFileId)
        .then((progress) => {
          if (cancelled) return;
          setResume({
            fileId: primaryFileId,
            at: resumePoint(progress),
            share: resumeShare(progress),
          });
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
      ? detail?.episodes.find(
          (e) => nextUp && e.season === nextUp.season && e.episode === nextUp.episode
        )?.runtime_mins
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
  const playlistEpisodes = useMemo(
    () => (title.kind === 'series' ? visibleEpisodes.filter((e) => e.file_id !== null && e.file_path) : []),
    [title.kind, visibleEpisodes]
  );
  /** The playlist dialog, open for these items: the page's, or one episode's. */
  const [playlistFor, setPlaylistFor] = useState<{ items: NewItem[]; what: string } | null>(null);
  const seasonWords = season === 0 ? 'specials' : `season ${season ?? ''}`;
  const [playlistNote, setPlaylistNote] = useState<string | null>(null);
  /** A playlist is a list of files: of one here more than once, the one Play uses. */
  const addEpisodes = useCallback(
    async (episodes: typeof visibleEpisodes, what: string) => {
      const items = await Promise.all(
        episodes.map(async (e): Promise<NewItem> => {
          const v = await episodeVersion(e.season, e.episode).catch(() => null);
          return v ? { path: v.path, file_id: v.file_id } : { path: e.file_path as string, file_id: e.file_id };
        })
      );
      setPlaylistFor({ items, what });
    },
    [episodeVersion]
  );

  /**
   * Look for a trailer file on disk, anchored on any video we hold for this
   * title — trailers live beside the media, so without a file there is nowhere
   * to look.
   */
  const anchorPath =
    detail?.movie_path ?? detail?.episodes.find((e) => e.file_path)?.file_path ?? null;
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
  const filmRows = useFileRows(title.kind === 'series' ? null : filmFileId, title.kind, studios);
  const factRows = title.kind === 'series' ? (seasonBadges?.rows ?? []) : filmRows;
  /** A show's is the episode Play would start. */
  const fileInfo = useFileInfo({
    focusKey: DETAIL_FILE_KEY,
    fileId: filmFileId,
    what: title.kind === 'series' ? 'episode' : 'film',
    passOver: title.kind === 'series' ? PASS_DOWN : undefined,
    more: leftOutRows(factRows),
  });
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

  // Artwork comes from the freshly fetched row once it arrives: the title in
  // props is a snapshot from the rail, and may predate the artwork cache
  // filling in.
  const shown = detail?.title ?? title;
  /** The system's own country's age rating, or nothing (ageRating.ts). */
  const country = useSystemCountry();
  const rating = localRating(detail?.about.certifications, country);
  const pictureChosen = useCallback(
    (kind: 'poster' | 'backdrop', path: string) =>
      setChosenArt((art) => ({ ...art, [kind]: path })),
    []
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

  /** The overview is cut to a few lines; More then offers all of it. */
  const overviewRef = useRef<HTMLParagraphElement>(null);
  const [overviewCut, setOverviewCut] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  useLayoutEffect(() => {
    const el = overviewRef.current;
    if (!el) return;
    const read = () => setOverviewCut(el.scrollHeight > el.clientHeight + 2);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [overview]);

  const logoDark = useTooDark(shown.logo_path, shown.logo_url);
  const [moreOpen, setMoreOpen] = useState(false);
  const desktop = useCapabilities()?.runs_programs ?? false;
  const resuming = resumeAt !== null || resumeAtShare !== null;
  const series = title.kind === 'series';
  /** More, always in this order (MoreMenu.tsx). */
  const moreItems: MoreItem[] = [];
  const more = (when: unknown, icon: IconName, words: string, run: () => void, detail?: string) => {
    if (when) moreItems.push({ icon, words, run, detail });
  };
  more(
    primary && resuming,
    'restart',
    'Play from start',
    () => primary && onPlayFile({ ...primary, fromStart: true })
  );
  // The same film or episode in more than one file: the one Play uses, and the list.
  more(
    primary && chosen && versions.length > 1 && !isChild,
    'files',
    'Version',
    () => setVersionsOpen(true),
    chosen?.key
  );
  // A show's episodes have a tick each; a film is one file, so this is how a
  // "watched" that is wrong gets put right.
  more(
    !series && primary?.fileId != null,
    'eye',
    detail?.movie_watched ? 'Mark as not watched' : 'Mark watched',
    () => void toggleWatched(primary?.fileId as number, !detail?.movie_watched)
  );
  more(
    series && ownedCount > 0,
    'eye',
    showWatched ? 'Mark show as not watched' : 'Mark show watched',
    () => void markShow(),
    countOf(ownedCount, 'episode')
  );
  more(
    series ? playlistEpisodes.length > 0 : primary !== null,
    'list',
    'Add to a playlist',
    () => {
      if (series) void addEpisodes(playlistEpisodes, season === 0 ? 'the specials' : seasonWords);
      else if (primary) setPlaylistFor({ items: [{ path: primary.path, file_id: primary.fileId ?? null }], what: 'the film' });
    },
    series ? (season === 0 ? 'Specials' : `Season ${season ?? ''}`) : undefined
  );
  more(overviewCut, 'text', 'Read the whole description', () => setOverviewOpen(true));
  // Kept without a match: the name is the person's to change, and the match
  // can still be found (LOCAL-MEDIA.md phase 3).
  more(isLocal, 'pencil', 'Edit details', () => setEditing(true));
  more(isLocal, 'search', 'Find a match', () => void sendToFindMatch());
  // As the menu on its cover does (desktop, one file: a show has none).
  more(desktop && !series && detail?.movie_path, 'folder', 'Show the file in its folder', () => {
    const path = chosen?.path ?? detail?.movie_path;
    if (path) void revealItemInDir(path).catch((e: unknown) => console.warn('show the file:', e));
  });
  // Its files folder by folder (GitHub #14), its poster (T20), and the search
  // for a title that is wrong altogether (T19). Last: the rarest errand here.
  more(onRelinked, 'tag', 'Identify / Edit metadata', () => setWrongOpen(true));

  const playWords =
    resumeAt !== null
      ? `Resume${primary?.what ?? ''} from ${formatTime(resumeAt)}`
      : resumeAtShare !== null
        ? `Resume${primary?.what ?? ''} at ${Math.round(resumeAtShare * 100)} %`
        : `Play${primary?.what ?? ''}`;
  /** What a show's marks speak for: the season chosen under them, not its number again. */
  const seasonOf = seasonBadges
    ? `${seasonBadges.season === 0 ? 'Specials' : `Season ${seasonBadges.season}`}, ${countOf(
        detail?.episodes.filter((e) => e.season === seasonBadges.season && e.file_path).length ?? 0,
        'episode'
      )}`
    : undefined;
  const trailer = trailerPath
    ? // fileId and titleId are both null on purpose. A trailer is ephemeral: no
      // resume point, no Continue Watching row, and its audio and subtitle
      // choice is never written into the title's remembered languages. A local
      // file always wins: no ads, no network.
      () =>
        onPlayFile({
          path: trailerPath,
          label: `${title.title} · Trailer`,
          fileId: null,
          titleId: null,
        })
    : // YouTube's own player: the YouTube app on Android, the embed in Skrin's
      // overlay on Windows, the browser elsewhere and whenever YouTube refuses
      // (trailer.ts).
      shown.trailer_key && !offline
      ? () => void playTrailer(shown.trailer_key as string, title.title)
      : null;
  const facts = [
    year,
    runtimeLabel(title.runtime_mins),
    // A show's is the episode's, said under Play where it belongs.
    endsAt && !series ? `Ends at ${endsAt}` : null,
    series ? countOf(ownedCount, 'episode') : null,
    series && watchedCount > 0 ? `${watchedCount} watched` : null,
    series && detail ? showStatusLine(detail.about, todayString()) : null,
  ].filter(Boolean);
  const genres = parseGenres(title.genres).join(', ');
  const widePicture = Boolean(chosenArt.backdrop ?? shown.backdrop_path ?? shown.backdrop_url);
  const filmCard = (film: Title, key: string, note: string | null = null) => (
    <Card
      key={film.id}
      title={film}
      focusKey={`${key}:${film.id}`}
      note={note}
      onSelect={(t) => (t.id === title.id ? undefined : onOpenTitle?.(t))}
    />
  );

  return (
    <FocusProvider value={focusKey}>
      <div className={widePicture ? 'detail' : 'detail no-picture'} ref={ref}>
        <div className="detail-picture">
          <Art
            className="detail-backdrop"
            screenRem="window"
            local={chosenArt.backdrop ?? shown.backdrop_path}
            remote={shown.backdrop_url}
            fallback={
              <div
                className="detail-backdrop drawn-backdrop"
                style={drawnStyle(shown.title, shown.year)}
              />
            }
          />
        </div>

        {/* What fades out under the bar and Back once the page has scrolled. */}
        <TopFade />
        {/* Sticky under the top bar while the page scrolls by (T25):
            `stickyTop` marks it for the one scroll rule to keep the ring
            clear of (focusScroll.ts), measured, never a constant. */}
        <FocusButton focusKey={DETAIL_BACK_KEY} className="back-button" stickyTop onSelect={onBack}>
          <Icon name="back" />
          Back
        </FocusButton>

        <div className="detail-body">
          <div className="detail-head">
            <Art
              className="detail-poster"
              screenRem={15}
              local={chosenArt.poster ?? shown.poster_path}
              remote={sizedPoster(shown.poster_url, 'w780')}
              fallback={
                <DrawnPoster className="detail-poster" title={shown.title} year={shown.year} />
              }
            />
            <div className="detail-info">
              {/* The film's own lettering, its name read out; written when
                  there is none, or it does not load. */}
              <h1 className="detail-title">
                <Art
                  className={logoDark ? 'detail-logo dark' : 'detail-logo'}
                  local={shown.logo_path}
                  remote={shown.logo_url}
                  alt={name}
                  fallback={name}
                />
              </h1>
              <div className="detail-meta">
                {/* The age rating boxed, as a disc case or a TV guide shows
                    it, so it reads as a rating rather than one more word. */}
                {rating && (
                  <span className="detail-cert" aria-label={`Rated ${rating}`}>
                    {rating}
                  </span>
                )}
                {facts.map((fact) => (
                  <span key={fact}>{fact}</span>
                ))}
                <TitleScores title={shown} />
              </div>
              {genres && <p className="detail-genres">{genres}</p>}
              <TopMarks best rows={factRows} label={seasonOf ? `Picture and sound, ${seasonOf}` : undefined} />
              {overview && (
                <p className="detail-overview" ref={overviewRef}>
                  {overview}
                </p>
              )}
              {/* Wikipedia's text is CC BY-SA, which asks for a credit where
                  it is used; the rest of a Wikidata title is CC0. */}
              {overview && title.provider === 'wikidata' && (
                <p className="detail-credit">From Wikipedia, CC BY-SA 4.0</p>
              )}
              {detail && creditLines(detail.about, title.kind).length > 0 && (
                <div className="detail-credits">
                  {creditLines(detail.about, title.kind).map((line) => (
                    <p className="detail-crew" key={line}>
                      {line}
                    </p>
                  ))}
                </div>
              )}

              <FocusGroup
                kind="row"
                focusKey={DETAIL_ACTIONS_KEY}
                current={primary ? DETAIL_PLAY_KEY : DETAIL_LIST_KEY}
                // The page as near its top as keeps the row in sight: the
                // title, its picture and its overview with it.
                pageTop
                className="detail-actions"
              >
                {/* `detail.movie_path` is the largest file by size, which for
                    a series is whichever episode happens to be biggest. Play
                    means "carry on with this show", and says which episode. */}
                {primary && (
                  <div className="detail-play-col">
                    <FocusButton
                      focusKey={DETAIL_PLAY_KEY}
                      className="btn-primary detail-play"
                      onSelect={() => onPlayFile(primary)}
                    >
                      <Icon name="play" />
                      {playWords}
                    </FocusButton>
                    {endsAt && series && <span className="detail-ends">Episode ends at {endsAt}</span>}
                  </div>
                )}
                {primary && tracks && (
                  <DiscButton
                    focusKey={DETAIL_TRACKS_KEY}
                    icon="subtitles"
                    label={`Audio & subtitles. ${pickWords(tracks.pick)}`}
                    note={pickShort(tracks.pick) === 'Audio & subtitles' ? undefined : pickShort(tracks.pick)}
                    onSelect={() => setTracksOpen(true)}
                  >
                    Audio & subtitles
                  </DiscButton>
                )}
                {/* Keeping it for later is decided on the same look as playing
                    it now. L does the same from anywhere on the page. */}
                <DiscButton
                  focusKey={DETAIL_LIST_KEY}
                  icon={listed ? 'check' : 'plus'}
                  on={listed}
                  className="mylist"
                  onSelect={() => void toggleMyList(title.id)}
                >
                  {listed ? 'On My list' : 'My list'}
                </DiscButton>
                {trailer && (
                  <DiscButton icon="film" onSelect={trailer}>
                    Trailer
                  </DiscButton>
                )}
                {moreItems.length > 0 && (
                  <DiscButton
                    focusKey={DETAIL_MORE_KEY}
                    icon="more"
                    onSelect={() => setMoreOpen(true)}
                  >
                    More
                  </DiscButton>
                )}
              </FocusGroup>
              {moreOpen && (
                <MoreMenu name={name} items={moreItems} onClose={() => setMoreOpen(false)} />
              )}
              {editing && (
                <EditDetails
                  titleId={title.id}
                  now={{ title: name, year: year ?? null, overview: overview ?? null }}
                  onSaved={setNamed}
                  onPicture={pictureChosen}
                  onClose={() => setEditing(false)}
                />
              )}
              {overviewOpen && (
                <Dialog
                  title={name}
                  size="medium"
                  onClose={() => setOverviewOpen(false)}
                  foot={
                    <FocusButton className="btn-secondary" onSelect={() => setOverviewOpen(false)}>
                      Close
                    </FocusButton>
                  }
                >
                  <p className="dialog-text">{overview}</p>
                </Dialog>
              )}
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
                  show={title.kind === 'series'}
                  titleId={title.id}
                  seasons={seasons}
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
            </div>
          </div>

          {error && <div className="detail-error">{error}</div>}

          {/* About the file, under the buttons: Play is where a remote lands.
              File details fold out under the line. A show's line speaks for
              the season chosen under it, and Down from Play passes it, so the
              seasons stay one press away; Up from them reaches it. */}
          {(!series ? filmFileId !== null : factRows.length > 0 || !!fileInfo.button) && (
            <section
              className="media-info"
              aria-label={seasonOf ? `Media info, ${seasonOf}` : 'Media info'}
            >
              <FactLine rows={factRows} fileAction={fileInfo.button} />
              {fileInfo.list}
            </section>
          )}

          {seasons.length > 0 && (
            <>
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
                  <FocusButton className="season-watched" onSelect={() => void markSeason()}>
                    <Icon name="check" />
                    {seasonWatched ? 'Mark season as not watched' : 'Mark season watched'}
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
                      <FocusButton
                        className="season-watched season-subs"
                        onSelect={seasonSubs.onCancel}
                      >
                        Not now
                      </FocusButton>
                    </>
                  ) : (
                    <FocusButton
                      focusKey={SEASON_SUBS_KEY}
                      className="season-watched season-subs"
                      label={seasonSubs.label}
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

              <EpisodeList
                episodes={visibleEpisodes}
                focusKey={DETAIL_EPISODES_KEY}
                firstKey={DETAIL_FIRST_EPISODE_KEY}
                differencesOf={(e) =>
                  e.file_id !== null ? seasonBadges?.exceptions.get(e.file_id) : undefined
                }
                onToggleWatched={(e) => void toggleWatched(e.file_id as number, !e.watched)}
                onAddToPlaylist={(e) =>
                  e.file_path &&
                  void addEpisodes(
                    [e],
                    season === 0 ? `special ${e.episode}` : `season ${season ?? ''}, episode ${e.episode}`
                  )
                }
                onPlay={(e) =>
                  e.file_path &&
                  void playEpisode(
                    {
                      path: e.file_path,
                      label: episodeLabel(name, e.season, e.episode),
                      fileId: e.file_id,
                      episodeName: e.name,
                    },
                    e.season,
                    e.episode
                  )
                }
              />
            </>
          )}

          {/* The collection's films the library holds, in order, and Play for
              the first one not watched yet (TMDB `belongs_to_collection`). */}
          {detail && shownCollection.length > 1 && (
            <section className="detail-collection">
              {/* Arriving lands on the covers; Play collection is one Up from them. */}
              <FocusGroup
                kind="panel"
                focusKey={DETAIL_COLLECTION_KEY}
                current={DETAIL_COLLECTION_ROW_KEY}
              >
                <div className="detail-collection-head">
                  <h2 className="cast-heading">{detail.about.collection_name}</h2>
                  {collectionNext && (
                    <FocusButton
                      className="btn-secondary detail-collection-play"
                      label={`Play collection, from ${collectionNext.title}`}
                      onSelect={() => void playCollection(collectionNext)}
                    >
                      <Icon name="play" />
                      Play collection
                    </FocusButton>
                  )}
                </div>
                <FocusGroup kind="row" focusKey={DETAIL_COLLECTION_ROW_KEY} className="rail-track">
                  {shownCollection.map((film) =>
                    filmCard(film, 'detail-collection', film.id === title.id ? 'This film' : null)
                  )}
                </FocusGroup>
              </FocusGroup>
            </section>
          )}

          {/* TMDB's recommendations that the library holds, in TMDB's order;
              nothing at all when there are none. */}
          {detail && shownSimilar.length > 0 && !offline && (
            <section className="detail-similar">
              <h2 className="cast-heading">More like this</h2>
              <FocusGroup kind="row" focusKey={DETAIL_SIMILAR_KEY} className="rail-track">
                {shownSimilar.map((film) => filmCard(film, 'detail-similar'))}
              </FocusGroup>
            </section>
          )}

          {/* Extras kept beside the files (Extras, Featurettes, -featurette
              …), played as the trailer is: for no title's progress. */}
          {extras.length > 0 && (
            <section className="detail-extras">
              <h2 className="cast-heading">Extras</h2>
              <FocusGroup
                kind="row"
                focusKey={DETAIL_EXTRAS_KEY}
                className="rail-track extras-track"
              >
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
                    <span className="extras-name">{extra.name}</span>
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
              <FocusGroup kind="row" focusKey={DETAIL_CAST_KEY} className="cast-track">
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
                  const who = person.character
                    ? `${person.name}, ${person.character}`
                    : person.name;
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
        </div>
      </div>
    </FocusProvider>
  );
}

/** Shown while the page is scrolled: see `.detail-fade`. */
function TopFade() {
  const top = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    if (!top.current) return;
    const watch = new IntersectionObserver(([seen]) => setScrolled(!seen.isIntersecting));
    watch.observe(top.current);
    return () => watch.disconnect();
  }, []);
  return (
    <>
      <div className="detail-top" ref={top} aria-hidden="true" />
      <div className={scrolled ? 'detail-fade on' : 'detail-fade'} aria-hidden="true" />
    </>
  );
}
