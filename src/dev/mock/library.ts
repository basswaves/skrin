/** The mock backend's answers: Folders, files, playlists, versions, My list, profiles, previews (library.rs and its neighbours). */
import type { TitlePrefs } from '../../player/api';
import {
  FILM_ID,
  SAGA_ID,
  files,
  versionFiles,
  sagaVersionFiles,
  type MockProfile,
  mockProfiles,
  mockRootsOf,
  mockWatchUsed,
  mockWatchLeft,
  MOCK_PIN_WAIT,
  mockPinWait,
  myList,
  playback,
  prefs,
  dismissed,
  settings,
  KIDS_FOLDER,
  kidsRoot,
  VIDEOS_ROOT,
  mockVideos,
  EXTRA_VIDEOS,
  shownVideos,
  videoPrefs,
  mockFound,
  mockRemoved,
  videoItem,
  addedRoots,
  looseProgress,
  mockPreviewJobStatus,
  mockSeekPreview,
  flag,
  held,
  EMPTY,
  ON_ANDROID,
  emptyLibrary,
  mockRootKind,
  AWAY,
  awayRoot,
  SCAN_ERRORS,
  playlistsOf,
  playlistsNow,
  mockPlaylistAdd,
  mockPlaylistMake,
  mockEntry,
  mockSummary,
  playlistOf,
  playlistHolding,
  num,
  live,
} from './state';
import type { Handler } from './state';

/** The library's folders as `list_library_roots` answers them now. */
function rootsNow(): { id: number; kind: string }[] {
  return libraryHandlers.list_library_roots({}) as { id: number; kind: string }[];
}

/** A child's folders when made one: every film and show folder (profiles.rs `default_roots`). */
function childRoots(): number[] {
  return rootsNow()
    .filter((r) => r.kind !== 'videos')
    .map((r) => r.id)
    .sort((x, y) => x - y);
}

export const libraryHandlers: Record<string, Handler> = {
  // library
  // An empty library has no folder until one is added; its first scan then
  // finds the fixture, as a real first run would.
  list_library_roots: () =>
    emptyLibrary.hasRoot
      ? [
          { id: 1, path: emptyLibrary.path, kind: mockRootKind.kind, file_count: files.length },
          // `kinemaMockNoVideos=1`: no Videos folder, for the Library page's
          // empty state.
          // Not in an empty library's first run either: one folder added
          // there is one folder.
          ...(flag('kinemaMockNoVideos') === '1' || EMPTY
            ? []
            : [{ ...VIDEOS_ROOT, file_count: mockVideos.length }]),
          ...(AWAY ? [awayRoot] : []),
          ...(KIDS_FOLDER ? [kidsRoot] : []),
          ...addedRoots,
        ]
      : [],
  list_playlists: () => [...playlistsNow()].sort((a, b) => b.updated - a.updated).map(mockSummary),
  playlist_entries: (a) => playlistOf(num(a, 'playlistId'))?.items.map(mockEntry) ?? [],
  create_playlist: (a) => mockPlaylistMake(String(a.name).trim() || 'Playlist').id,
  rename_playlist: (a) => {
    const list = playlistOf(num(a, 'playlistId'));
    if (list) list.name = String(a.name).trim();
    return null;
  },
  delete_playlist: (a) => {
    const lists = playlistsNow();
    const at = lists.findIndex((p) => p.id === num(a, 'playlistId'));
    if (at >= 0) lists.splice(at, 1);
    return null;
  },
  add_to_playlist: (a) => {
    const list = playlistOf(num(a, 'playlistId'));
    return list
      ? mockPlaylistAdd(list, a.items as { path: string; file_id: number | null }[])
      : { added: 0, already: 0 };
  },
  remove_playlist_item: (a) => {
    const list = playlistHolding(num(a, 'itemId'));
    if (list) {
      list.items = list.items.filter((i) => i.item_id !== num(a, 'itemId'));
      if (list.current === num(a, 'itemId')) list.current = null;
    }
    return null;
  },
  move_playlist_item: (a) => {
    const list = playlistHolding(num(a, 'itemId'));
    if (!list) return null;
    const at = list.items.findIndex((i) => i.item_id === num(a, 'itemId'));
    const to = at + (a.up ? -1 : 1);
    if (to >= 0 && to < list.items.length) {
      [list.items[at], list.items[to]] = [list.items[to], list.items[at]];
    }
    return null;
  },
  set_playlist_current: (a) => {
    const list = playlistOf(num(a, 'playlistId'));
    if (list) {
      list.current = num(a, 'itemId');
      list.updated = ++live.playlistTick;
    }
    return null;
  },
  // Shuffled, the mock's round is the playlist backwards: known, for the
  // tests, and plainly not the playlist's own order.
  playlist_step: async (a) => {
    await held('playlist');
    const list = playlistOf(num(a, 'playlistId'));
    if (!list) return null;
    const order = list.shuffle ? [...list.items].reverse() : list.items;
    const at = order.findIndex((i) => i.item_id === num(a, 'itemId'));
    let next =
      at < 0
        ? list.shuffle && a.forward
          ? order[0]
          : undefined
        : order[at + (a.forward ? 1 : -1)];
    if (!next && at >= 0 && a.forward && list.repeat) {
      next =
        list.shuffle && order.length > 1 && order[0].item_id === num(a, 'itemId')
          ? order[1]
          : order[0];
    }
    return next ? mockEntry(next) : null;
  },
  set_playlist_mode: (a) => {
    const list = playlistOf(num(a, 'playlistId'));
    const mode = a.mode as { shuffle: boolean; repeat: boolean };
    if (list) Object.assign(list, mode);
    return null;
  },
  // Versions (versions.rs): the film twice under kinemaMockVersions.
  title_versions: (a) =>
    num(a, 'titleId') === FILM_ID
      ? versionFiles()
      : num(a, 'titleId') === SAGA_ID
        ? sagaVersionFiles()
        : [],
  version_choice: () => live.versionChoiceMock,
  choose_version: (a) => {
    live.versionChoiceMock = { path: String(a.path), key: String(a.key) };
    return null;
  },
  duplicate_titles: () =>
    versionFiles().length > 1
      ? [
          {
            title_id: FILM_ID,
            title: 'Example Film',
            year: 2017,
            season: null,
            episode: null,
            file_ids: versionFiles().map((f) => f.file_id),
            size_bytes: versionFiles().reduce((n, f) => n + f.size_bytes, 0),
          },
        ]
      : [],
  // My list (my_list.rs), newest first; kept for the mock's life.
  // Profiles (profiles.rs), as the Rust commands answer.
  // A test sets `kinemaMockSlowStart` (ms) for a library that answers late.
  list_profiles: async () => {
    const late = Number((typeof localStorage !== 'undefined' && localStorage.getItem('kinemaMockSlowStart')) || 0);
    if (late > 0) await new Promise((done) => setTimeout(done, late));
    return [...mockProfiles].sort((x, y) => x.sort - y.sort || x.id - y.id);
  },
  current_profile: () => live.mockProfile,
  // `kinemaMockProfileUnread`: the start could not read who was here last.
  profile_known: () => flag('kinemaMockProfileUnread') !== '1',
  set_current_profile: (a) => {
    const id = num(a, 'id');
    if (!mockProfiles.some((p) => p.id === id)) throw new Error(`No profile ${id}`);
    live.mockProfile = id;
    settings.set('profiles_last', String(id));
    return null;
  },
  add_profile: (a) => {
    const name = String(a.name ?? '').trim();
    if (!name) throw new Error('A profile needs a name');
    if (mockProfiles.some((p) => p.name.toLowerCase() === name.toLowerCase()))
      throw new Error(`There is already a profile called ${name}`);
    const profile: MockProfile = {
      id: Math.max(...mockProfiles.map((p) => p.id)) + 1,
      uid: `p${mockProfiles.length + 1}`,
      name,
      colour: a.colour == null ? null : Number(a.colour),
      is_child: a.isChild === true,
      rating_ceiling: null,
      daily_minutes: null,
      sort: Math.max(...mockProfiles.map((p) => p.sort)) + 1,
      created_at: Math.floor(Date.now() / 1000),
    };
    mockProfiles.push(profile);
    if (profile.is_child) mockRootsOf.set(profile.id, childRoots());
    return profile;
  },
  rename_profile: (a) => {
    const name = String(a.name ?? '').trim();
    const profile = mockProfiles.find((p) => p.id === num(a, 'id'));
    if (!name) throw new Error('A profile needs a name');
    if (!profile) throw new Error(`No profile ${num(a, 'id')}`);
    profile.name = name;
    return null;
  },
  delete_profile: (a) => {
    const id = num(a, 'id');
    const at = mockProfiles.findIndex((p) => p.id === id);
    if (at < 0) throw new Error(`No profile ${id}`);
    if (mockProfiles.length <= 1) throw new Error('The last profile cannot be deleted');
    mockProfiles.splice(at, 1);
    for (const store of [myList, playback, prefs, dismissed, videoPrefs, looseProgress, settings])
      store.forget(id);
    playlistsOf.delete(id);
    mockRootsOf.delete(id);
    mockWatchUsed.delete(id);
    if (live.mockProfile === id) {
      live.mockProfile = Math.min(...mockProfiles.map((p) => p.id));
      settings.set('profiles_last', String(live.mockProfile));
    }
    return null;
  },
  update_profile: (a) => {
    const profile = mockProfiles.find((p) => p.id === num(a, 'id'));
    if (!profile) throw new Error(`No profile ${num(a, 'id')}`);
    if (a.colour != null) profile.colour = Number(a.colour);
    const wasChild = profile.is_child;
    if (a.isChild != null) profile.is_child = a.isChild === true;
    // Made a child with no folders yet: the defaults, as when one is added.
    if (!wasChild && profile.is_child && !mockRootsOf.get(profile.id)?.length)
      mockRootsOf.set(profile.id, childRoots());
    return null;
  },
  profile_roots: (a) => {
    const id = num(a, 'id');
    // A fixture without a selection starts with the creation defaults, once.
    if (!mockRootsOf.has(id) && mockProfiles.some((p) => p.id === id && p.is_child))
      mockRootsOf.set(id, childRoots());
    return mockRootsOf.get(id) ?? [];
  },
  set_profile_roots: (a) => {
    const id = num(a, 'id');
    if (!mockProfiles.some((p) => p.id === id)) throw new Error(`No profile ${id}`);
    // Only folders the library has, once each, in order (profiles.rs `set_roots`).
    const real = new Set(rootsNow().map((r) => r.id));
    const roots = ((a.roots as number[]) ?? []).map(Number).filter((r) => real.has(r));
    mockRootsOf.set(id, [...new Set(roots)].sort((x, y) => x - y));
    return null;
  },
  set_child_rules: (a) => {
    const profile = mockProfiles.find((p) => p.id === num(a, 'id'));
    if (!profile) throw new Error(`No profile ${num(a, 'id')}`);
    profile.rating_ceiling = String(a.ratingCeiling ?? '').trim() || null;
    profile.daily_minutes = Number(a.dailyMinutes) > 0 ? Number(a.dailyMinutes) : null;
    return null;
  },
  // `kinemaMockHold` naming `watch` holds the answer back.
  watch_time_left: async () => {
    const left = mockWatchLeft(live.mockProfile);
    await held('watch');
    return left;
  },
  watch_time_add: (a) => {
    if (mockWatchLeft(live.mockProfile).limit_mins !== null && Number(a.secs) > 0) {
      mockWatchUsed.set(
        live.mockProfile,
        (mockWatchUsed.get(live.mockProfile) ?? 0) + Math.min(600, Number(a.secs) || 0)
      );
    }
    return mockWatchLeft(live.mockProfile);
  },
  watch_time_extend: () => {
    const left = mockWatchLeft(live.mockProfile);
    if (left.limit_mins !== null) {
      mockWatchUsed.set(live.mockProfile, left.limit_mins * 60 - (left.left_secs ?? 0) - 30 * 60);
    }
    return mockWatchLeft(live.mockProfile);
  },
  pin_status: () => ({
    set: live.mockPin !== null,
    wait_s: mockPinWait(),
    file: 'C:\\Users\\you\\AppData\\Roaming\\com.kinema.app\\household-pin',
  }),
  make_pin: (a) => {
    const pin = String(a.pin ?? '');
    if (!/^[0-9]{4}$/.test(pin)) throw new Error('A PIN is four digits');
    if (live.mockPin !== null) throw new Error('There is a PIN already');
    live.mockPin = pin;
    return null;
  },
  check_pin: (a) => {
    const wait = mockPinWait();
    if (wait > 0) return { ok: false, wait_s: wait, left: 0 };
    if (live.mockPinUntil !== 0) {
      live.mockPinUntil = 0;
      live.mockPinFails = 0;
    }
    if (live.mockPin !== null && String(a.pin) === live.mockPin) {
      live.mockPinFails = 0;
      return { ok: true, wait_s: 0, left: 5 };
    }
    live.mockPinFails += 1;
    if (live.mockPinFails >= 5) {
      live.mockPinFails = 0;
      live.mockPinUntil = Date.now() + MOCK_PIN_WAIT;
      return { ok: false, wait_s: mockPinWait(), left: 0 };
    }
    return { ok: false, wait_s: 0, left: 5 - live.mockPinFails };
  },
  my_list: () =>
    [...myList.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([title_id, added_at]) => ({ title_id, added_at })),
  set_in_my_list: (a) => {
    const id = num(a, 'titleId');
    if (a.on) {
      if (!myList.has(id)) myList.set(id, ++live.myListClock);
    } else myList.delete(id);
    return null;
  },
  export_playlist: (a) => playlistOf(num(a, 'playlistId'))?.items.length ?? 0,
  import_playlist: () => {
    const list = mockPlaylistMake('Imported');
    mockPlaylistAdd(list, [{ path: 'E:/Elsewhere/clip.mp4', file_id: null }]);
    return { id: list.id, name: list.name, library: 0, loose: 1, skipped: 1 };
  },
  // `kinemaMockRootVideos=1`: only the folder's own two files.
  list_videos: async () => {
    if (EXTRA_VIDEOS) await new Promise((r) => setTimeout(r, 400));
    return shownVideos().map(videoItem);
  },
  list_all_videos: () => shownVideos().map(videoItem),
  // A library file not there on Play (missing_file.rs). `kinemaMockGone`
  // names what the look finds for every library file: moved, not_found,
  // several or offline. A file found or picked is there from then on; what
  // was relinked or removed is in `window.__missingFile` for a test to read.
  // Without it the answer is unknown, as before there was one.
  // `kinemaMockHold` naming `file` holds the answer back (state.ts, `held`),
  // as a drive that has to wake up does.
  file_state: async (a) => {
    await held('file');
    // `kinemaMockFileState` answers for every file, as a look at it would.
    const said = localStorage.getItem('kinemaMockFileState');
    if (said) return said;
    const gone = localStorage.getItem('kinemaMockGone');
    return gone && !mockFound.has(String(a.path)) ? 'missing' : 'unknown';
  },
  locate_file: async () => {
    await new Promise((r) => setTimeout(r, 150));
    switch (localStorage.getItem('kinemaMockGone')) {
      case 'moved':
        return {
          state: 'moved',
          path: 'E:\\Sorted\\Films\\moved.mkv',
          folder: 'E:\\Sorted\\Films',
        };
      case 'offline':
        return { state: 'offline', place: 'F:\\Films' };
      case 'several':
        return { state: 'several', count: 2 };
      case 'not_found':
        return { state: 'not_found' };
      default:
        return { state: 'here' };
    }
  },
  relink_file: (a) => {
    const path = String(a.path);
    if (!/\.(mkv|mp4|m4v|avi|mov|m2ts|ts|webm)$/i.test(path)) {
      throw new Error("That is not a video file Skrin can play. Choose the film's own file.");
    }
    mockFound.add(path);
    (window as unknown as { __missingFile?: unknown }).__missingFile = {
      relinked: num(a, 'fileId'),
      path,
    };
    return null;
  },
  // Home's emptied-folder line, "Remove these from the library" (GitHub #33):
  // the folder asked for is in `window.__emptiedRemoved`, and three videos go.
  remove_emptied_folder: (a) => {
    const w = window as unknown as { __emptiedRemoved?: string[] };
    w.__emptiedRemoved = [...(w.__emptiedRemoved ?? []), String(a.folder)];
    return 3;
  },
  remove_missing_file: (a) => {
    mockRemoved.add(num(a, 'fileId'));
    (window as unknown as { __missingFile?: unknown }).__missingFile = {
      removed: num(a, 'fileId'),
    };
    return null;
  },
  // The Library page's folder tiles (GitHub #31): four files spread through
  // the folder, as videos.rs picks them. `kinemaMockFrames=N` gives the first
  // N of them a frame (a picture the mock cannot serve, so a test reads the
  // tile's layout, not the pixels).
  folder_pictures: () => {
    const framed = Number(localStorage.getItem('kinemaMockFrames') ?? 0) || 0;
    const ids = shownVideos()
      .map((v) => ({ id: v.id, path: `${v.dir}/${v.name}` }))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      .map((v) => v.id);
    const k = Math.min(4, ids.length);
    const picks = Array.from({ length: k }, (_, i) => ids[Math.floor((i * ids.length) / k)]);
    return [
      {
        root_id: VIDEOS_ROOT.id,
        pictures: picks.map((id, i) => ({
          file_id: id,
          frame: i < framed ? `C:/frames/frame-${id}.jpg` : null,
        })),
      },
    ];
  },
  // With many clips a frame takes a moment, and each ask is written down in
  // `window.__frameAsks` so a test can read the order (GitHub #28). A test
  // may hold every frame behind `window.__holdFrames` (a promise) until the
  // page is where it wants it.
  video_frame: async (a) => {
    if (!EXTRA_VIDEOS) return null;
    const w = window as unknown as { __frameAsks?: number[]; __holdFrames?: Promise<void> };
    (w.__frameAsks ??= []).push(num(a, 'fileId'));
    await w.__holdFrames;
    await new Promise((r) => setTimeout(r, 40));
    return null;
  },
  // Seek previews: a drawn picture saying its second, so a test can read it.
  seek_preview: (a) => mockSeekPreview(num(a, 'secs')),
  seek_preview_fill: () => null,
  seek_preview_close: () => null,
  // Android keeps them within a cap (seek_preview.rs `cap`); a computer has none.
  seek_preview_usage: () => ({
    files: live.mockPreviewFiles,
    bytes: live.mockPreviewFiles * 9800,
    limit: ON_ANDROID ? 64 * 1024 * 1024 : null,
  }),
  preview_job_status: () => mockPreviewJobStatus(),
  preview_job_set: (a) => {
    live.mockPreviewJobOn = !!a.enabled;
    live.mockPreviewJobFrom = 0;
    return mockPreviewJobStatus();
  },
  delete_seek_previews: () => {
    const removed = live.mockPreviewFiles;
    live.mockPreviewFiles = 0;
    live.mockPreviewJobOn = false;
    live.mockPreviewJobDone = 0;
    return removed;
  },
  get_video_prefs: (a) =>
    videoPrefs.get(String(mockVideos.find((v) => v.id === num(a, 'fileId'))?.dir)) ?? {
      audio_lang: null,
      sub_lang: null,
      sub_enabled: true,
      chosen: false,
    },
  set_video_prefs: (a) => {
    const dir = mockVideos.find((v) => v.id === num(a, 'fileId'))?.dir;
    if (dir) videoPrefs.set(dir, { ...(a.prefs as TitlePrefs), chosen: true });
    return null;
  },
  dismiss_continue_video: () => null,
  scan_library: () => {
    if (emptyLibrary.hasRoot) emptyLibrary.scanned = true;
    return {
      roots_scanned: 1,
      files_seen: files.length,
      files_added: 0,
      files_updated: 0,
      files_unchanged: files.length,
      files_missing: 0,
      errors: SCAN_ERRORS,
      duration_ms: 5,
    };
  },
  refresh_query_statistics: () => false,
  list_unparsed: () => [],
  folder_names: () => [],
  save_parse_results: () => 0,
  library_stats: () => ({
    total: EMPTY && !emptyLibrary.scanned ? 0 : files.length,
    unparsed: 0,
    parsed: 0,
    missing: 0,
    total_bytes: 0,
  }),
  add_library_root: (a) => {
    // A library that has its folder already gains another (Library → Folders).
    if (emptyLibrary.hasRoot) {
      const id = 20 + addedRoots.length;
      addedRoots.push({
        id,
        path: String(a.path),
        kind: String(a.kind),
        name: (a.name as string) ?? null,
        file_count: 0,
      });
      return id;
    }
    emptyLibrary.hasRoot = true;
    const before = emptyLibrary.path;
    emptyLibrary.path = String(a.path ?? emptyLibrary.path);
    // The scan writes each file's path from the folder's own, as it is written.
    for (const file of files) file.path = file.path.replace(before, () => emptyLibrary.path);
    mockRootKind.kind = String(a.kind ?? mockRootKind.kind) as typeof mockRootKind.kind;
    return 1;
  },
  // `kinemaMockMerge=1`: the picked folder holds two TV folders already added.
  library_roots_inside: (a) =>
    flag('kinemaMockMerge') === '1' && String(a.path ?? '')
      ? [
          { id: 11, path: String(a.path) + '/Shows A', kind: 'tv', file_count: 12 },
          { id: 12, path: String(a.path) + '/Shows B', kind: 'tv', file_count: 8 },
        ]
      : [],
  merge_library_roots: (a) => {
    emptyLibrary.hasRoot = true;
    emptyLibrary.path = String(a.path ?? emptyLibrary.path);
    return 13;
  },
  check_library_root_move: (a) =>
    AWAY && num(a, 'id') === awayRoot.id ? { found: 58, total: 60 } : { found: 0, total: 0 },
  move_library_root: (a) => {
    if (AWAY && num(a, 'id') === awayRoot.id) {
      awayRoot.path = String(a.path);
      SCAN_ERRORS.splice(
        0,
        SCAN_ERRORS.length,
        ...SCAN_ERRORS.filter((e) => !e.startsWith('root unavailable'))
      );
    }
    return { files: 60, replaced: 0 };
  },
  // Movies ↔ TV (GitHub #26): the mock's own folder changes kind; every file
  // is "read again".
  set_library_root_kind: (a) => {
    if (Number(a.id) === 1) mockRootKind.kind = String(a.kind) as 'movies' | 'tv';
    return files.length;
  },
  // In an empty library's first run, removing its one folder empties it again
  // (the Welcome page's Remove); elsewhere an added folder goes.
  remove_library_root: (a) => {
    const at = addedRoots.findIndex((r) => r.id === Number(a.id));
    if (at >= 0) addedRoots.splice(at, 1);
    else if (EMPTY && Number(a.id) === 1) emptyLibrary.hasRoot = false;
    return null;
  },
  list_media_files: () => [],
};
