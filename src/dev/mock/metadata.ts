/** The mock backend's answers: Matching, titles, artwork, NFO, extras, opened videos (metadata.rs and its neighbours). */
import type { Progress } from '../../player/api';
import {
  SERIES_ID,
  FILM_ID,
  SAGA_ID,
  titles,
  files,
  mockFileFacts,
  titleById,
  withWatchState,
  episodesOf,
  withoutRemoved,
  titleDetail,
  emitEvent,
  held,
  LOOSE_FOLDER,
  looseProgress,
  samePlace,
  driveAnswers,
  flag,
  EMPTY,
  extraTitles,
  PEOPLE,
  fetchedPeople,
  personOf,
  mockDetailsLanguage,
  posterChoice,
  posterOptions,
  emptyLibrary,
  reviewCount,
  mockNfo,
  keptLocally,
  reviewItems,
  addWithoutMatch,
  releaseLocal,
  placeMock,
  unplaceMock,
  titleFilesMock,
  worthDecided,
  worthItems,
  UPDATE,
  UPDATE_INSTALL,
  UPDATE_FAILS,
  later,
  num,
  live,
} from './state';
import type { Handler } from './state';
import { IS_SUBTITLE, subtitlesByHand } from './subtitlesByHand';

export const metadataHandlers: Record<string, Handler> = {
  // metadata
  // `kinemaMockNoMatch=1` with `kinemaMockEmpty`: the first scan finds the
  // files and names none of them (INBOX #10).
  // A test sets `kinemaMockSlowTitles` (ms) for a list that answers late, and
  // `kinemaMockLostTitles` (ms) for answers lost while the page is younger.
  list_titles: async () => {
    if (performance.now() < Number(flag('kinemaMockLostTitles') || 0)) return new Promise<never>(() => undefined);
    const late = Number(flag('kinemaMockSlowTitles') || 0);
    if (late > 0) await new Promise((done) => setTimeout(done, late));
    return later(
      EMPTY && (!emptyLibrary.scanned || flag('kinemaMockNoMatch') === '1')
        ? []
        : [...titles, ...extraTitles.slice(0, live.extraShown ?? undefined)]
            .map(withWatchState)
            .map(withoutRemoved)
    );
  },
  get_title_detail: (a) => {
    const answer = () => titleDetail(num(a, 'titleId'));
    const wait = held('title');
    return wait ? wait.then(answer) : answer();
  },
  get_person: (a) => personOf(String(a?.personId)),
  poster_options: (a) => posterOptions(num(a, 'titleId')),
  choose_poster: (a) => {
    posterChoice.set(num(a, 'titleId'), String(a.url));
  },
  save_person: (a) => {
    fetchedPeople.add(String((a?.person as { person_id: string }).person_id));
  },
  file_facts: (a) => mockFileFacts(num(a, 'fileId')),
  // Smart collections (collections.rs), when kinemaMockTraits is set: two
  // titles with Atmos and 4K, one with Dolby Vision — so Home has the Atmos
  // and 4K rails and no Dolby Vision one (a rail needs two).
  // `kinemaMockTraitsMs`: the answer comes late, as the real one does over
  // the bridge, so rails built from it appear after Home is first drawn.
  title_traits: () => {
    const rows =
      flag('kinemaMockTraits') === '1'
        ? [
            { title_id: FILM_ID, traits: ['4k', 'atmos', 'dv', 'dv:7', 'hdr'] },
            { title_id: SAGA_ID, traits: ['4k', 'atmos', 'hdr'] },
            { title_id: SERIES_ID, traits: ['hdr10plus'] },
          ]
        : [];
    const late = Number(flag('kinemaMockTraitsMs') ?? 0) || 0;
    return late ? new Promise((resolve) => window.setTimeout(() => resolve(rows), late)) : rows;
  },
  season_facts: (a) =>
    episodesOf(num(a, 'titleId'))
      .filter((f) => f.season === num(a, 'season'))
      .map((f) => ({ file_id: f.id, ...mockFileFacts(f.id) })),
  list_unmatched: () => [],
  // Identify / Edit metadata → Unlink: the files leave the title (they would wait in
  // Needs attention; the mock does not list them there).
  unlink_files: (a) => {
    for (const f of files) {
      if ((a.fileIds as number[]).includes(f.id)) {
        unplaceMock(f.id);
        f.titleId = 0;
      }
    }
    return (a.fileIds as number[]).length;
  },
  // A link from Needs attention (match.ts), against the mock TMDB above.
  // A fixture title fetched again in the details language is stored over itself.
  save_title: (a) => {
    const input = a.title as {
      provider_id?: string;
      title: string;
      overview: string | null;
      english_title?: string | null;
      details_language?: string;
    };
    if (input.provider_id === '3') return SAGA_ID;
    const own = [...titles, ...extraTitles].find((t) => String(t.id) === input.provider_id);
    if (own && input.details_language) {
      own.title = input.title;
      own.overview = input.overview;
      (own as { english_title?: string | null }).english_title = input.english_title ?? null;
      mockDetailsLanguage.set(own.id, input.details_language);
      return own.id;
    }
    return 4242;
  },
  save_episodes: (a) => (a.episodes as unknown[]).length,
  record_match: (a) => {
    live.mockLastMatch = a;
    // No season (or no number) in the names, and none chosen: nothing stays linked.
    if (flag('kinemaMockReviewSeasonless') && !a.placements) return 0;
    // Linked: off the review queue, as the database's status takes it.
    for (const id of a.fileIds as number[]) {
      keptLocally.add(id);
      worthDecided.add(id);
    }
    return (a.fileIds as number[]).length;
  },
  // What matching writes when it does not match (match.ts), counted as Rust does.
  record_refusal: (a) => (a.fileIds as number[]).length,
  record_provider_failure: (a) => (a.fileIds as number[]).length,
  ignore_files: (a) => (a.fileIds as number[]).length,
  return_to_review: (a) => (a.fileIds as number[]).length,
  // Library → start matching or reading names again (LibraryView.tsx).
  reset_matches: () => files.length,
  reset_parse: () => files.length,
  // NFO export (Settings): the mock's titles have nothing to write.
  nfo_targets: () => [],
  write_nfo: (a) => ({ written: (a.exports as unknown[]).length, skipped: 0, errors: [] }),
  // Identify / Edit metadata (placing.rs), in memory.
  title_files: (a) => titleFilesMock(num(a, 'titleId')),
  place_files: (a) => {
    const list = a.placements as {
      file_id: number;
      season: number | null;
      episode: number | null;
    }[];
    for (const p of list) placeMock(p.file_id, p.season, p.episode);
    return list.length;
  },
  unplace_files: (a) => (a.fileIds as number[]).filter((id) => unplaceMock(id)).length,
  placed_beside: () => null,
  place_as_beside: () => {
    throw new Error('The files beside these are no longer placed.');
  },
  list_needs_review: () => (flag('kinemaMockReview') === 'items' ? reviewItems() : []),
  worth_a_look_list: () => worthItems(),
  worth_a_look_keep: (a) => {
    for (const id of a.fileIds as number[]) worthDecided.add(id);
    return (a.fileIds as number[]).length;
  },
  worth_a_look_next: () => [],
  worth_a_look_save: () => 0,
  worth_a_look_reread: (a) => (a.results as unknown[]).length,
  // `kinemaMockNfo`: the title an NFO beside the files gives.
  read_nfo: () => mockNfo('movie'),
  read_show_nfo: () => mockNfo('tvshow'),
  add_without_match: (a) =>
    addWithoutMatch(
      a.fileIds as number[],
      Boolean(a.isSeries),
      String(a.name ?? ''),
      (a.year as number | null) ?? null
    ),
  rename_local_title: (a) => {
    const title = titles.find((t) => t.id === num(a, 'titleId') && t.provider === 'local');
    if (!title) throw new Error('Only a title added without a match can be renamed.');
    title.title = String(a.name);
    title.year = (a.year as number | null) ?? null;
    if (typeof a.overview === 'string') title.overview = a.overview.trim() || null;
    return null;
  },
  // A picture from disk for a local title (local_art.rs): the page shows the
  // picked file itself here, the real one a copy in the artwork folder.
  choose_local_picture: (a) => {
    const title = titles.find((t) => t.id === num(a, 'titleId') && t.provider === 'local');
    if (!title) throw new Error('Only a title added without a match takes a picture from disk.');
    const path = String(a.path ?? '') || null;
    if (a.kind === 'backdrop') title.backdrop_path = path;
    else title.poster_path = path;
    return path;
  },
  find_match_for_local: (a) => releaseLocal(num(a, 'titleId')),
  // `kinemaMockSlowReview` (ms): the count comes after Home is up, as on a
  // big library.
  count_needs_review: () => {
    const slow = Number(flag('kinemaMockSlowReview') ?? 0) || 0;
    const n = reviewCount();
    return slow ? new Promise((resolve) => window.setTimeout(() => resolve(n), slow)) : n;
  },
  latest_release: () =>
    UPDATE
      ? {
          version: UPDATE,
          url: 'https://github.com/basswaves/skrin/releases',
          install: UPDATE_INSTALL || null,
        }
      : null,
  // A 40 MB download in five steps, then what that kind of copy answers.
  install_update: async () => {
    const total = 40_000_000;
    for (let i = 1; i <= 5; i++) {
      await new Promise((r) => window.setTimeout(r, 60));
      emitEvent('update-progress', { done: (total / 5) * i, total });
    }
    if (UPDATE_FAILS) throw UPDATE_FAILS;
    const state = { setup: 'closing', deb: 'installed', rpm: 'installed', apk: 'opened' }[
      UPDATE_INSTALL ?? ''
    ];
    return { state: state ?? 'opened' };
  },
  restart_after_update: () => null,
  list_titles_needing_detail: () => [],
  list_stale_titles: () => [],
  // Only with `kinemaMockTmdb=1`, the one way the mock answers TMDB.
  list_titles_in_other_language: (a) =>
    flag('kinemaMockTmdb') !== '1'
      ? []
      : [...titles, ...extraTitles]
          .filter((t) => t.provider === 'tmdb' && t.id > num(a, 'after'))
          .filter((t) => (mockDetailsLanguage.get(t.id) ?? 'en') !== String(a.language))
          .sort((x, y) => x.id - y.id)
          .slice(0, num(a, 'limit'))
          .map((t) => ({ id: t.id, tmdb_id: String(t.id), kind: t.kind })),
  list_fallback_titles: () => [],
  mark_upgrade_checked: () => null,
  adopt_provider: () => false,
  cache_artwork: () => ({ stored: 0, failed: 0 }),
  find_local_pictures: () => ({ found: 0, frames: 0 }),
  artwork_stats: () => ({ files: 0, bytes: 0, failed: 0 }),
  find_local_trailer: () => null,
  // The system's country (region.rs): none unless `kinemaMockRegion` says one, so
  // the page falls back to the browser's language, as it does on Android.
  system_region: () => flag('kinemaMockRegion'),
  // Extras beside a film (extras.rs): Part Two has some under `kinemaMockPeople`.
  list_extras: (a) =>
    PEOPLE && String(a.videoPath).includes('Example.Part.Two')
      ? [
          { path: 'C:/fixture/Extras/Bloopers.mkv', name: 'Bloopers', kind: 'Extras' },
          { path: 'C:/fixture/Featurettes/The Look.mkv', name: 'The Look', kind: 'Featurettes' },
        ]
      : [],
  read_theme: () => new ArrayBuffer(0),

  // A video opened from outside (opened.rs). `kinemaMockOpen` is the path
  // Skrin was "started for", told to one page only, and to that one again, as the real one is.
  opened_at_launch: (a) => {
    const path = flag('kinemaMockOpen');
    if (!path || (live.openedBy ?? a.page) !== a.page) return null;
    live.openedBy = a.page;
    return { path, launched: true };
  },
  library_file: (a) => {
    const file = files.find((f) => samePlace(f.path, String(a.path)));
    if (!file) return null;
    const title = titleById(file.titleId);
    return {
      path: file.path,
      file_id: file.id,
      title_id: file.titleId,
      title: title?.title ?? null,
      season: file.season ?? null,
      episode: file.episode ?? null,
      episode_name: file.episode ? `Episode ${file.episode}` : null,
    };
  },
  dropped_files: (a) => ({
    video: (a.paths as string[]).find((p) => /\.(mkv|mp4|m2ts|iso|avi|webm)$/i.test(p)) ?? null,
    subtitles: (a.paths as string[]).filter((p) => IS_SUBTITLE.test(p)),
  }),
  ...subtitlesByHand,
  // A folder of videos outside the library, in file-manager order, for the
  // player's previous/next file (opened.rs folder_neighbours).
  folder_neighbours: (a) => {
    const at = LOOSE_FOLDER.indexOf(String(a.path));
    return {
      prev: at > 0 ? LOOSE_FOLDER[at - 1] : null,
      next: at >= 0 && at < LOOSE_FOLDER.length - 1 ? LOOSE_FOLDER[at + 1] : null,
    };
  },
  get_loose_progress: async (a): Promise<Progress | null> => {
    // It looks at the file's size on its drive.
    if (!(await driveAnswers(String(a.path)))) return null;
    const row = looseProgress.get(String(a.path));
    return row
      ? { position_secs: row.position, duration_secs: row.duration, completed: false }
      : null;
  },
  save_loose_progress: (a) => {
    looseProgress.set(String(a.path), {
      position: num(a, 'positionSecs'),
      duration: (a.durationSecs as number | null) ?? null,
    });
    return null;
  },
  // Offering Skrin to Windows (default_player.rs): a flag, and the presses.
  player_offer: () => {
    const linux = flag('kinemaMockSystem') === 'linux';
    // Linux: a package (offers itself) or the unpacked folder; Windows: setup or ZIP.
    const installed = linux ? flag('kinemaMockPackaged') === '1' : flag('kinemaMockZip') !== '1';
    return {
      offered: linux ? installed || live.playerOffered : live.playerOffered,
      installed,
      can_make_default: linux ? flag('kinemaMockNoXdg') !== '1' && (installed || live.playerOffered) : true,
    };
  },
  offer_as_player: () => {
    live.playerOffered = true;
    return null;
  },
  make_default_player: () => {
    const packaged = flag('kinemaMockPackaged') === '1';
    if (flag('kinemaMockNoXdg') === '1') throw new Error('This system has no xdg-mime.');
    if (!packaged && !live.playerOffered) throw new Error('Skrin has no desktop entry here to make the default. Add it to the app menu first.');
    live.defaultsMade += 1;
    return 'Skrin is now the default for 14 kinds of video.';
  },
  open_default_apps: () => {
    live.defaultAppsOpened += 1;
    return null;
  },
  remove_as_player: () => {
    live.playerOffered = false;
    return null;
  },
};
