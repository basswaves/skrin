/** The mock backend's answers: Settings, logs, network, subtitles, Discord, SIMKL and Trakt. */
import {
  files,
  mockProfiles,
  discordSaid,
  settings,
  flag,
  NO_ACCOUNT_APPS,
  IMPORT_REPORT,
  type Handler,
  signedIn,
  accounts,
  openSubs,
  MOCK_QR,
  num,
  COPY_CODE,
  copyStatus,
  live,
} from './state';

export const settingsHandlers: Record<string, Handler> = {
  // settings and logs
  get_setting: (a) => settings.get(String(a.key)) ?? null,
  set_setting: (a) => {
    settings.set(String(a.key), String(a.value));
    return null;
  },
  // Keep everything on this computer (net.rs): the gate's state, from the settings.
  offline_current: () => ({
    offline: settings.get('keep_on_device') === '1',
    imdbRatings: settings.get('imdb_ratings_allowed') !== '0',
    imdbTitles: settings.get('imdb_titles_allowed') === '1',
  }),
  // The proxy setting (net.rs): the same words, a fixed answer for "Check".
  proxy_current: () => ({
    enabled: settings.get('proxy_enabled') === 'on',
    address: settings.get('proxy_address') ?? '',
    noProxy: 'localhost',
  }),
  proxy_normalise: (a) => {
    const text = String(a.address).trim();
    if (!text)
      throw new Error(
        "Type the proxy's address first, such as 127.0.0.1:9050 or socks5://127.0.0.1:9050."
      );
    if (!/:\d+$/.test(text))
      throw new Error("The proxy's address needs a host and a port, such as 127.0.0.1:8080.");
    return /^[a-z0-9]+:\/\//i.test(text) ? text : `http://${text}`;
  },
  check_proxy: (a) => {
    if (!/:\d+$/.test(String(a.address).trim()))
      throw new Error("The proxy's address needs a host and a port, such as 127.0.0.1:8080.");
    if (String(a.address).includes('dead'))
      throw new Error(
        'The proxy did not accept the connection. Is it running, at that address and port?'
      );
    return 'The proxy works: TMDB answered through it.';
  },
  fetch_remote_image: () => new Uint8Array([137, 80, 78, 71]).buffer,
  // reach.ts: every host answers in the mock.
  check_reach: () => ({ reached: true, status: 200, cause: '' }),
  clear_artwork_cache: () => 0,
  // Deliberately silent: devlog forwards console.* here, so logging from this
  // handler would recurse.
  append_log: () => null,
  log_paths: () => ({
    dir: 'C:\\fixture\\logs',
    mpv_log: 'C:\\fixture\\logs\\mpv.log',
    shader_cache: 'C:\\fixture\\shadercache',
  }),
  open_log_folder: () => null,
  show_report: () => null,
  make_report: () => ({
    path: 'C:\\Users\\you\\Downloads\\skrin-report-2026-10-23-1405.zip',
    files: ['app.log', 'app.previous.log', 'mpv.log', 'equipment.txt'],
  }),
  open_backup_folder: () => null,
  list_backups: () => [
    { name: 'library-auto-v18-1790600000.db', kind: 'weekly', made_at: 1790600000, bytes: 4200000 },
    {
      name: 'library-v13-1790000000.db',
      kind: 'before_upgrade',
      made_at: 1790000000,
      bytes: 327680,
    },
    { name: 'library-damaged-1789000000.db', kind: 'damaged', made_at: 1789000000, bytes: 4100000 },
  ],
  restore_backup: () => null,
  copy_find: () =>
    flag('kinemaMockCopyNone') ? [] : [{ name: 'Living room', address: '192.168.1.20:50123' }],
  copy_send: (a) => {
    const { address, code } = a as { address: string; code: string };
    if (!/^[\d.]+:\d+$/.test(address))
      throw new Error('That is not an address like 192.168.1.20:50000.');
    if (live.copyTries === 0)
      throw new Error(
        'The other device did not answer. Is its Receive a library screen still open?'
      );
    if (code === COPY_CODE) return { result: 'sent', history: 3, profiles: 2 };
    live.copyTries -= 1;
    return live.copyTries === 0 ? { result: 'locked' } : { result: 'wrong', left: live.copyTries };
  },
  copy_receive_start: () => {
    live.copyRecv = { state: 'listening', wrong: 0 };
    return copyStatus();
  },
  copy_receive_status: () => copyStatus(),
  copy_receive_stop: () => {
    live.copyRecv = null;
    const w = window as unknown as { __copyStopped?: number };
    w.__copyStopped = (w.__copyStopped ?? 0) + 1;
    return null;
  },
  copy_receive_apply: (a) => {
    (window as unknown as { __copyApplied?: unknown }).__copyApplied = (
      a as { choices: unknown }
    ).choices;
    if (live.copyRecv) live.copyRecv.state = 'taken';
    return {
      history: 3,
      chosen: 1,
      hand_applied: 0,
      hand_waiting: 0,
      playlists: 1,
      settings: 5,
      profiles_added: 1,
    };
  },
  kodi_database: () => null,
  export_move: () => 2,
  import_move: () => ({
    history: 2,
    chosen: 1,
    hand_applied: 0,
    hand_waiting: 1,
    playlists: 1,
    settings: 12,
  }),
  moved_matches_ready: () => [],
  moved_match_done: () => null,
  import_watched_file: () => IMPORT_REPORT,
  import_watched_server: () => IMPORT_REPORT,
  selftest_plan: () => null,

  // OpenSubtitles (opensubtitles.rs): a stand-in that finds English and
  // Norwegian subtitles for anything, and nothing forced.
  opensubtitles_status: () => ({
    available: !NO_ACCOUNT_APPS,
    user: openSubs.user,
    remaining: openSubs.remaining,
    reset: openSubs.reset,
    auto_forced: settings.get('opensubtitles_forced') === 'on',
  }),
  opensubtitles_sign_in: (a) => {
    if (String(a.password) !== 'test')
      throw new Error('The OpenSubtitles username or password is wrong.');
    openSubs.user = String(a.username);
    openSubs.remaining = 20;
    return null;
  },
  opensubtitles_sign_out: () => {
    openSubs.user = null;
    openSubs.remaining = 5;
    return null;
  },
  find_subtitles: (a) => {
    const lang = String(a.language);
    if (lang !== 'en' && lang !== 'no') return null;
    openSubs.remaining -= 1;
    const offers = [1, 2, 3].map((n) => ({
      file_id: n * 10 + (lang === 'no' ? 1 : 0),
      language: lang,
      release: `Example.Release.${n}.1080p.WEB-DL`,
      downloads: 1000 - n,
      matches_file: n === 1,
      hearing_impaired: n === 3,
      forced: false,
      translated: false,
      trusted: n === 1,
    }));
    return { path: `C:\\fixture\\subs\\${offers[0].file_id}.srt`, chosen: offers[0], offers };
  },
  fetch_subtitle: (a) => {
    openSubs.remaining -= 1;
    return `C:\\fixture\\subs\\${String(a.offerFileId)}.srt`;
  },
  forced_subtitle: () => null,
  // A season's subtitles in one press (opensubtitles.rs `subtitles_here`,
  // `season_subtitle`): the second episode of a season has English and
  // Norwegian inside, the third a file of each beside it, the fifth has no good
  // match, and nothing else has any. `kinemaMockOsLeft` sets today's downloads;
  // the limit resets at 01:00 the next day.
  subtitles_here: (a) =>
    (a.fileIds as number[]).map((id) => {
      const ep = files.find((f) => f.id === id)?.episode ?? 0;
      return {
        file_id: id,
        built_in: ep === 2 ? ['eng', 'nor'] : [],
        beside: ep === 3 ? ['en', 'no'] : [],
        fetched: [...openSubs.fetched]
          .filter((k) => k.startsWith(`${id}:`))
          .map((k) => k.split(':')[1]),
        searchable: true,
      };
    }),
  season_subtitle: async (a) => {
    await new Promise((done) => setTimeout(done, 150));
    const id = num(a, 'fileId');
    const lang = String(a.language);
    const path = `C:\\fixture\\subs\\${id}.srt`;
    if (openSubs.fetched.has(`${id}:${lang}`)) return { outcome: 'had', path };
    if (files.find((f) => f.id === id)?.episode === 5) return { outcome: 'no_match' };
    if (openSubs.reset && Date.now() >= Date.parse(openSubs.reset)) {
      openSubs.remaining = openSubs.user ? 20 : 5;
      openSubs.reset = null;
    }
    if (openSubs.remaining <= 0) return { outcome: 'used_up' };
    openSubs.remaining -= 1;
    if (openSubs.remaining === 0) {
      const at = new Date(Date.now() + 86_400_000);
      at.setHours(1, 0, 0, 0);
      openSubs.reset = at.toISOString();
    }
    openSubs.fetched.add(`${id}:${lang}`);
    const w = window as unknown as { __seasonFetches?: number[] };
    (w.__seasonFetches ??= []).push(id);
    return { outcome: 'fetched', path, release: 'Example.Release' };
  },
  // Automatic subtitle timing (sub_timing.rs): `kinemaMockSubTiming` picks
  // the answer — 'unsure', 'drift' (25 fps on 23.976) or 'in_time'; by
  // default 2.34 s late. Each check is kept in `__subTimingChecks`.
  sub_timing_check: async (a) => {
    const w = window as unknown as { __subTimingChecks?: unknown[] };
    (w.__subTimingChecks ??= []).push(a);
    await new Promise((done) => setTimeout(done, 300));
    const kind = flag('kinemaMockSubTiming');
    const base = { agree: 7, usable: 7, checks: 8, reference: 'speech', millis: 300 };
    if (kind === 'unsure')
      return {
        ...base,
        outcome: 'unsure',
        delay_secs: 0,
        speed: 1,
        from_fps: 1,
        to_fps: 1,
        agree: 2,
      };
    if (kind === 'in_time')
      return { ...base, outcome: 'in_time', delay_secs: 0, speed: 1, from_fps: 1, to_fps: 1 };
    if (kind === 'drift')
      return {
        ...base,
        outcome: 'fixed',
        delay_secs: 1.2,
        speed: 25 / 23.976,
        from_fps: 25,
        to_fps: 23.976,
      };
    return { ...base, outcome: 'fixed', delay_secs: -2.34, speed: 1, from_fps: 1, to_fps: 1 };
  },
  // What a fetched subtitle covers (subtitle_files.rs): the second of the
  // fixture's offers stops at a quarter of an hour, made for another cut.
  subtitle_span: (a) =>
    String(a.path).endsWith('20.srt') ? { cues: 200, first_secs: 30, last_secs: 900 } : null,

  // The Discord status (discord.rs): what was said is kept for the tests.
  discord_presence: (a) => {
    discordSaid.push(a);
    return null;
  },
  discord_clear: () => {
    discordSaid.push('clear');
    return null;
  },

  // SIMKL and Trakt (simkl.rs, trakt.rs), with the stand-ins above
  ...Object.fromEntries(
    (['simkl', 'trakt'] as const).flatMap((service) => {
      const a = accounts[service];
      return [
        [
          `${service}_status`,
          () => ({
            available: !NO_ACCOUNT_APPS,
            connected: a.connected,
            needs_reconnect: false,
            user: a.connected ? a.user : null,
            waiting: 0,
            last_sent_at: a.connected ? 1790700000 : null,
          }),
        ],
        [
          `${service}_start_connect`,
          () => {
            a.polls = 0;
            a.pending = true;
            return {
              user_code: a.code,
              verification_uri: a.page,
              verification_uri_complete: a.page,
              expires_in: 900,
              qr_svg: MOCK_QR,
            };
          },
        ],
        [
          `${service}_poll_connect`,
          () => {
            if (!a.pending) return 'expired';
            a.polls += 1;
            if (a.polls < 3) return 'waiting';
            a.pending = false;
            // One account on two profiles is refused (tracking.rs `account_elsewhere`).
            const other = [...signedIn[service]].find(
              ([id, user]) => id !== live.mockProfile && user === a.user
            );
            if (other) {
              const name = mockProfiles.find((p) => p.id === other[0])?.name || 'Me';
              return { taken: name };
            }
            signedIn[service].set(live.mockProfile, a.user);
            return 'connected';
          },
        ],
        [
          `${service}_cancel_connect`,
          () => {
            a.pending = false;
            return null;
          },
        ],
        [
          `${service}_disconnect`,
          () => {
            signedIn[service].delete(live.mockProfile);
            return null;
          },
        ],
      ] as [string, Handler][];
    })
  ),
};
