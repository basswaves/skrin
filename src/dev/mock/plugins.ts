/** The mock backend's answers: Tauri's and Skrin's plugins, windows, the player engine and Android (Media3). */
import * as fakeMedia3 from '../fakeMedia3';
import * as fakeMpv from '../fakeMpv';
import {
  files,
  listen,
  unlisten,
  emitEvent,
  flag,
  held,
  mockTmdb,
  ON_ANDROID,
  STORAGE_REFUSED,
  storage,
  mockDrives,
  shareLogins,
  mpvOnly,
  backListeners,
  openedLinks,
  MOCK_QR,
  windowLog,
  live,
} from './state';
import { typedAddress } from '../../library/folders';
import type { Handler } from './state';

export const pluginsHandlers: Record<string, Handler> = {
  // plugins
  'plugin:event|listen': (a) => listen(String(a.event), Number(a.handler)),
  // Android's Back button (backButton.ts): counted, so a check can see who
  // asked for it.
  // TMDB's poster list for the Poster dialog (e2e/posters.e2e.ts), when
  // kinemaMockPosters is set: eleven posters through the http plugin's calls.
  // Without it TMDB is unreachable, as before.
  'plugin:http|fetch': async (a) => {
    // `kinemaMockSlowSearch=1`: a search that takes a while, to press OK again in.
    if (flag('kinemaMockSlowSearch') === '1') await new Promise((r) => setTimeout(r, 600));
    live.mockHttpUrl = String((a.clientConfig as { url?: string } | undefined)?.url ?? '');
    if (
      flag('kinemaMockTmdb') === '1' &&
      /api\.themoviedb\.org\/3\/(search\/(tv|movie)|tv\/|movie\/)/.test(live.mockHttpUrl)
    )
      return 1;
    if (flag('kinemaMockPosters') !== '1') throw new Error('mock: no network');
    return 1;
  },
  'plugin:http|fetch_send': () => {
    live.mockHttpBodySent = false;
    return { status: 200, statusText: 'OK', url: '', headers: [], rid: 2 };
  },
  'plugin:http|fetch_read_body': () => {
    if (live.mockHttpBodySent) return new Uint8Array([1]).buffer;
    live.mockHttpBodySent = true;
    if (flag('kinemaMockTmdb') === '1' && live.mockHttpUrl.includes('themoviedb')) {
      return new Uint8Array([
        ...new TextEncoder().encode(JSON.stringify(mockTmdb(live.mockHttpUrl))),
        0,
      ]).buffer;
    }
    const body = JSON.stringify({
      posters: Array.from({ length: 11 }, (_, i) => ({
        file_path: `/p${i}.jpg`,
        iso_639_1: i % 2 ? 'en' : null,
        vote_average: 10 - i,
      })),
    });
    return new Uint8Array([...new TextEncoder().encode(body), 0]).buffer;
  },
  'plugin:http|fetch_cancel': () => null,
  'plugin:http|fetch_cancel_body': () => null,
  'plugin:app|version': () => '0.0.0-mock',
  'plugin:app|register_listener': (a) => {
    backListeners.push(String(a.event));
    return null;
  },
  'plugin:event|unlisten': (a) => unlisten(String(a.event), Number(a.eventId)),
  'plugin:event|emit': (a) => emitEvent(String(a.event), a.payload),
  'plugin:libmpv|init': mpvOnly(() =>
    fakeMpv.init((path) => files.find((f) => f.path === path)?.duration ?? 1500)
  ),
  'plugin:libmpv|command': mpvOnly((a) =>
    fakeMpv.command(String(a.name), (a.args as unknown[]) ?? [])
  ),
  'plugin:libmpv|get_property': mpvOnly((a) => fakeMpv.getProperty(String(a.name))),
  'plugin:libmpv|set_property': mpvOnly((a) => fakeMpv.setProperty(String(a.name), a.value)),
  // Media3, Android's player (Media3Plugin.kt).
  'plugin:media3|register_listener': (a) => fakeMedia3.registerListener(a),
  'plugin:media3|in_front': () => ({ inFront: true }),
  'plugin:media3|on_screen': () => ({ shows: 'a picture' }),
  // Recorded for the flows: what the page asked of the screen, in order.
  'plugin:media3|hold_screen': (a) => {
    const w = window as unknown as { __screenHold?: boolean[] };
    (w.__screenHold ??= []).push(Boolean(a.on));
    return null;
  },
  'plugin:media3|remove_listener': (a) => fakeMedia3.removeListener(a),
  'plugin:media3|open': (a) => fakeMedia3.open(a),
  'plugin:media3|stop': () => fakeMedia3.stop(),
  'plugin:media3|set_paused': (a) => fakeMedia3.setPaused(a),
  'plugin:media3|seek': (a) => fakeMedia3.seek(a),
  'plugin:media3|set_volume': (a) => fakeMedia3.setVolume(a),
  'plugin:media3|set_muted': (a) => fakeMedia3.setMuted(a),
  'plugin:media3|tracks': () => fakeMedia3.tracks(),
  'plugin:media3|select_track': (a) => fakeMedia3.selectTrack(a),
  'plugin:media3|show_subtitles': (a) => fakeMedia3.showSubtitles(a),
  'plugin:media3|set_subtitle_box': (a) => fakeMedia3.setSubtitleBox(a),
  'plugin:media3|set_subtitle_lift': (a) => fakeMedia3.setSubtitleLift(a),
  'plugin:media3|add_subtitle': (a) => fakeMedia3.addSubtitle(a),
  'plugin:media3|facts': () => fakeMedia3.facts(),
  'plugin:media3|decoder_limits': () => fakeMedia3.decoderLimits(),
  // A Dutch subtitle file beside every film (subtitle_files.rs), named as
  // the film is: both players are handed it. `kinemaMockHold` naming
  // `beside` holds the answer back, as a sleeping share does.
  subtitle_files: async (a) => {
    await held('beside');
    const path = String(a.path);
    return [
      {
        path: path.replace(/\.[^.\\/]+$/, '.nl.srt'),
        language: 'nl',
        forced: false,
        hearing_impaired: false,
        lines: null,
        inside: [],
      },
    ];
  },
  'plugin:media3|state': () => fakeMedia3.playerState(),
  'plugin:media3|screen': () => fakeMedia3.screen(),
  // The Android mock is a TV box (links.ts shows addresses as a QR code there).
  'plugin:media3|television': () => ({ television: true }),
  'plugin:media3|set_mode': (a) => fakeMedia3.setMode(a),
  'plugin:media3|restore_mode': () => fakeMedia3.restoreMode(),
  // A film on a share Skrin opens itself, read through the core (stream.rs).
  stream_address: () => 'http://127.0.0.1:47123/stream/1',
  // The page that lets YouTube's trailer play on Linux (trailer_relay.rs).
  trailer_page_address: () => 'http://127.0.0.1:47124/',
  // Remembered, so a check can ask whether TV mode really filled the screen.
  'plugin:window|is_fullscreen': () => live.mockFullscreen,
  'plugin:window|set_fullscreen': (a) => {
    live.mockFullscreen = Boolean(a.value);
    return null;
  },
  'plugin:window|show': () => null,
  // Minimised by `__kinemaMock.minimise()`, as Windows' title bar would.
  'plugin:window|is_minimized': () => live.mockMinimised,
  // The mini-player (mini_player.rs): what it was asked, in `windowLog`.
  mini_player_enter: () => {
    live.mockMiniBefore = live.mockFullscreen;
    live.mockFullscreen = false;
    live.mockMinimised = false;
    windowLog.push('mini on');
    return [480, 270];
  },
  mini_player_leave: (a) => {
    if (live.mockMiniBefore === null) return null;
    live.mockFullscreen = Boolean(a.fullscreen) && live.mockMiniBefore;
    windowLog.push(live.mockFullscreen ? 'mini off, full screen' : 'mini off');
    live.mockMiniBefore = null;
    return null;
  },
  // An Android box with nothing that opens web pages: the opener refuses,
  // as Android's does (links.ts shows the address instead).
  'plugin:opener|open_url': (a) => {
    if (ON_ANDROID) throw new Error('No Activity found to handle Intent');
    openedLinks.push(String(a.url));
    return null;
  },
  link_qr: () => MOCK_QR,
  // "Show the file": what would be shown in its folder, for the e2e flows.
  'plugin:opener|reveal_item_in_dir': (a) => {
    const w = window as unknown as { __revealed?: unknown[] };
    (w.__revealed ??= []).push(a.paths ?? a.path);
    return null;
  },
  'plugin:storage|share': () => {
    const w = window as unknown as { __shared?: number };
    w.__shared = (w.__shared ?? 0) + 1;
    return null;
  },
  'plugin:storage|home_addresses': () => ({ addresses: flag('kinemaMockNoNetwork') ? [] : ['192.168.1.30'] }),
  // The folder picker answers at once, with the fixture's folder, or the one
  // a test names (`kinemaMockPick`; empty is the window closed).
  'plugin:dialog|open': () => {
    const pick = localStorage.getItem('kinemaMockPick');
    return pick === null ? 'C:\\fixture' : pick || null;
  },
  // What an Android TV box says its TV and receiver take (Media3Plugin.kt
  // `output`): HDR10 and HLG, two surround formats, and a last film whose
  // sound the box decoded after all, as an operator box was found doing.
  'plugin:media3|output': () => ({
    hdr: ['HDR10', 'HLG'],
    sound: ['Dolby Digital', 'DTS'],
    modes: 4,
    lastSound: { format: 'DTS-HD 5.1', way: 'decoded' },
  }),
  // Skrin's own folder browser, on Android (places.rs, StoragePlugin.kt).
  'plugin:storage|places': () => ({
    places: [
      { path: '/storage/1A2B-3C4D', name: 'USB drive', removable: true },
      { path: '/storage/emulated/0', name: 'Internal shared storage', removable: false },
    ],
  }),
  'plugin:storage|access': () => ({ read: storage.read, allFiles: storage.allFiles }),
  'plugin:storage|request_access': () => {
    storage.asked += 1;
    if (!STORAGE_REFUSED) storage.read = 'granted';
    return { read: storage.read, allFiles: storage.allFiles };
  },
  'plugin:storage|allow_all_files': () => {
    storage.allFiles = 'granted';
    return { read: storage.read, allFiles: storage.allFiles };
  },
  share_logins: () => shareLogins,
  // One NAS announces itself; a typed `nas` is the same box. A typed `laptop`
  // answers and takes the same password, but shares no folder (a tester's
  // laptop, 2026-10-24).
  'plugin:network|find_servers': () => ({ servers: [{ name: 'Living room NAS', host: 'nas' }] }),
  check_server: (a) => {
    const server = String(a.server);
    if (server !== 'nas' && server !== 'laptop') {
      throw new Error(
        `Nothing answers as a network drive at ${server}. Check the address, and that the NAS or computer is on.`
      );
    }
    return null;
  },
  list_shares: (a) => {
    const server = String(a.server);
    if (!shareLogins.some((l) => l.server === server)) {
      throw new Error(`${server} needs a sign-in first: not allowed`);
    }
    return server === 'laptop' ? [] : ['films', 'tv'];
  },
  save_share_login: (a) => {
    const server = String(a.server);
    if (server !== 'nas' && server !== 'laptop')
      throw new Error(`Could not reach ${server}: no answer`);
    if (!a.user)
      throw new Error('Skrin cannot connect as a guest yet. Enter a user name and password.');
    if (a.password !== 'secret')
      throw new Error(
        `${server} refused the sign-in: Server returned an error message with status: Logon Failure (0xc000006d).`
      );
    const i = shareLogins.findIndex((l) => l.server === server);
    if (i >= 0) shareLogins.splice(i, 1);
    shareLogins.push({ server, user: String(a.user) });
    return { kept: true };
  },
  // The scan waits while a film plays and tells the native side so (playback.ts).
  set_playing: () => null,
  set_behind: () => null,
  mpv_started: () => false,
  mpv_give_back: () => fakeMpv.destroy(),
  // The stats panel's reads in one trip (propBatch.ts), from the fake mpv;
  // a property it does not know is null, as in engine.rs.
  mpv_get_many: (a) =>
    (a.props as [string, string][]).map(([name]) => {
      try {
        return fakeMpv.getProperty(name);
      } catch {
        return null;
      }
    }),
  // Where mpv has a window of its own (Linux, `kinemaMockLinux`): the page
  // cannot be photographed in a browser, so every photo comes back empty.
  overlay_frame: () => ({
    changed: true,
    empty: true,
    path: '',
    width: 0,
    height: 0,
    stride: 0,
    bands: [],
  }),
  overlay_reset: () => null,
  pointer_script: () => 'mock-pointer.lua',
  mpv_reads_pads: () => true,
  pointer_event: () => null,
  // Not known in the mock, as on a system without them.
  sound_server_output: () => null,
  vblank_sample: () => null,
  // A test sets `kinemaMockHomeTop` to stand in for home-top.txt (hero.ts).
  home_top: () => localStorage.getItem('kinemaMockHomeTop'),
  start_step: () => null,
  // A test sets `kinemaMockPageEnded` to play a page whose process ended.
  // Told once, and to the same page again (page_life.rs).
  page_recovery: (a) => {
    const why = localStorage.getItem('kinemaMockPageEnded');
    localStorage.removeItem('kinemaMockPageEnded');
    if (why) live.pageEnded = { page: a.page, why };
    return live.pageEnded?.page === a.page ? live.pageEnded?.why : null;
  },
  forget_share_login: (a) => {
    const i = shareLogins.findIndex((l) => l.server === String(a.server));
    if (i >= 0) shareLogins.splice(i, 1);
    return null;
  },
  list_folders: (a) => {
    const path = String(a.path);
    // A share on the mock NAS reads only once Skrin is signed in to it.
    if (
      path.startsWith('smb://') &&
      !shareLogins.some((l) => path.startsWith(`smb://${l.server}/`))
    ) {
      throw new Error(`not allowed to read ${path}`);
    }
    if (path.startsWith('smb://laptop/')) {
      throw new Error(
        `could not read ${path}: Server returned an error message with status: Bad Network Name (0xc00000cc).`
      );
    }
    // Read however it is written, as the system does.
    const listing = mockDrives[path] ?? mockDrives[typedAddress(path)];
    if (!listing) throw new Error(`could not read ${String(a.path)}`);
    if (a.subtitles) return { ...listing, files: listing.subtitles ?? [] };
    return {
      folders: listing.folders,
      videos: listing.videos,
      files:
        listing.files ?? Array.from({ length: listing.videos }, (_, i) => `Video ${i + 1}.mkv`),
    };
  },
  folder_places: () => [
    { path: 'C:\\Users\\me\\Videos', name: 'Videos', kind: 'home' },
    { path: 'C:\\', name: 'Local disk (C:)', kind: 'drive' },
    { path: 'D:\\', name: 'Media (D:)', kind: 'drive' },
  ],
};
