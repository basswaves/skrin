/** The mock backend's answers: Equipment, screens, sound, power, discs, ffmpeg, stats (detect.rs, equipment.rs and their neighbours). */
import {
  mockEquipment,
  mockEquipmentOnLinux,
  settings,
  flag,
  SLOW_DETECT,
  ON_LINUX,
  ON_ANDROID,
  SCREEN_HDR,
  NO_POWER,
  SKIPTRO,
  SLOW_FFMPEG,
  MOCK_OWN_FFMPEG,
  MOCK_FFMPEG_PATH,
  screenLog,
  DETECT_STEPS,
  mockDetection,
  live,
  driveAnswers,
} from './state';
import type { Handler } from './state';

/** Answers of `ffmpeg_status` held back (`kinemaMockFfmpegHold`), each a way to let it go. */
export const heldFfmpegStatus: Array<() => void> = [];
export const releaseFfmpegStatus = (): void => {
  for (const release of heldFfmpegStatus.splice(0)) release();
};

export const detectionHandlers: Record<string, Handler> = {
  // detection
  // Instant unless `kinemaMockSlowDetect` is set, so the scan's own pass can
  // be caught running and stopped from the Scan button.
  auto_detect: () =>
    SLOW_DETECT
      ? mockDetection
          .run(20)
          .then((r) =>
            r.stopped
              ? {
                  steps: [
                    {
                      root_path: '',
                      step: 'detect',
                      ran: false,
                      note: 'you stopped detection; the rest is picked up by the next scan',
                    },
                  ],
                }
              : { steps: DETECT_STEPS }
          )
      : { steps: DETECT_STEPS },
  analysis_backlog: () => [[1, 0]],
  detect_intros: () => mockDetection.run(),
  stop_detection: () => mockDetection.stop(),

  // Windows' answers unless `kinemaMockSystem` is `linux`, which answers as
  // the Linux build does on a typical desktop: the equipment check, direct
  // sound, sleep and shut down (logind), and no screen switching — the mock
  // stands for a desktop Skrin cannot ask. `kinemaMockNoPower` is a system
  // whose logind will not, or is missing (capabilities.rs, power.rs).
  capabilities: () => {
    if (ON_ANDROID) {
      return {
        system: 'Android',
        engine: 'media3',
        mpv_video: { gpu_api: 'auto', hwdec: 'auto-safe', own_window: false },
        equipment_detection: false,
        audio_direct: false,
        display_switching: false,
        stereo_output: false,
        windowed: false,
        folder_picker: false,
        system_output: true,
        runs_programs: false,
        offers_player: false,
        mini_player: false,
        screen_keyboard: true,
        opens_folders: false,
        shares_files: true,
        network_shares: true,
        back_button: true,
        video_apps: true,
        seek_previews: true,
        memory_bytes: 4 * 1024 ** 3,
        sleep: false,
        shut_down: false,
      };
    }
    const full = !ON_LINUX;
    return {
      system: full ? 'Windows' : 'Linux',
      engine: 'mpv',
      mpv_video: full
        ? { gpu_api: 'd3d11', hwdec: 'd3d11va,d3d11va-copy', own_window: false }
        : { gpu_api: 'auto', hwdec: 'auto-safe', own_window: true },
      equipment_detection: true,
      audio_direct: true,
      // `kinemaMockLinuxSwitch`: a Linux desktop Skrin can ask (KDE, GNOME).
      display_switching: full || flag('kinemaMockLinuxSwitch') !== null,
      stereo_output: full,
      windowed: true,
      folder_picker: true,
      system_output: false,
      runs_programs: true,
      // Linux as the unpacked folder, which offers the app-menu entry.
      offers_player: true,
      // Windows only (mini_player.rs): mpv's own window cannot follow on Linux.
      mini_player: full,
      screen_keyboard: false,
      opens_folders: true,
      shares_files: false,
      network_shares: false,
      back_button: false,
      video_apps: false,
      seek_previews: true,
      memory_bytes: 16 * 1024 ** 3,
      sleep: !NO_POWER,
      shut_down: !NO_POWER,
    };
  },

  // Leaving from the sofa. Recorded, never done: `window.__powerActions` is
  // what a check reads, and `kinemaMockPowerFail` makes Windows refuse.
  power_action: (a) => {
    const w = window as unknown as { __powerActions?: unknown[] };
    (w.__powerActions ??= []).push(a.action);
    if (flag('kinemaMockPowerFail') === '1') throw new Error('Windows would not go to sleep');
    return null;
  },
  // No Blu-ray discs in the fake library: every file opens as itself.
  // `kinemaMockDisc`: every film plays as a Blu-ray disc folder would, as
  // `bd://` (e2e/sound-objects).
  disc_source: async (a) => {
    if (!(await driveAnswers(String(a.path)))) throw 'The drive this film is on is not answering.';
    return {
      disc: typeof localStorage !== 'undefined' && localStorage.getItem('kinemaMockDisc') === '1',
      languages: {},
      log_mark: null,
      // `kinemaMockReplaced`: every file changed since the library was scanned.
      other_size: typeof a.size === 'number' && flag('kinemaMockReplaced') === '1',
    };
  },
  disc_failure: () => null,
  // `kinemaMockFfmpegLacks=hevc,eac3`: an ffmpeg like Fedora's ffmpeg-free.
  ffmpeg_lacks: () => (flag('kinemaMockFfmpegLacks') ?? '').split(',').filter(Boolean),
  ffmpeg_status: (a) => {
    const configured = String(a.configured ?? '').trim();
    // `kinemaMockFfmpegMissing=<path>`: that one path does not run, whatever else is found.
    const status =
      configured && configured === flag('kinemaMockFfmpegMissing')
        ? { resolved: configured, available: false, bundled: false, problem: null, version: null, own_damaged: false }
        : live.ffmpegFound === 'own' && !configured
        ? { resolved: MOCK_OWN_FFMPEG, available: true, bundled: true, problem: null, version: '8.0', own_damaged: false }
        : live.ffmpegFound === 'path' || (live.ffmpegFound === 'own' && configured)
          ? {
              resolved: configured || MOCK_FFMPEG_PATH,
              available: true,
              bundled: false,
              // `kinemaMockFfmpegProblem=too_old|no_ffprobe`
              problem: (flag('kinemaMockFfmpegProblem') as 'too_old' | 'no_ffprobe' | null) || null,
              version: flag('kinemaMockFfmpegProblem') === 'too_old' ? '4.4' : '8.0',
              own_damaged: false,
            }
          : { resolved: configured || 'ffmpeg', available: false, bundled: false, problem: null, version: null, own_damaged: false };
    // `kinemaMockFfmpegHold=<path>`: the answer for that path waits until the
    // test lets it go (`__kinemaMock.releaseFfmpegStatus`), a slow check.
    if (configured && configured === flag('kinemaMockFfmpegHold')) {
      return new Promise((resolve) => heldFfmpegStatus.push(() => resolve(status)));
    }
    return SLOW_FFMPEG
      ? new Promise((resolve) => window.setTimeout(() => resolve(status), 3000))
      : status;
  },
  skiptro_found: () => SKIPTRO,
  probe_library: () => ({ read: 0, failed: 0, unavailable: true }),
  // Three objects circling the seat at different heights and one parked
  // overhead (drawn as a ring), 20 moments a second.
  sound_objects: (a) => {
    // As sound_objects.rs: an address (a disc's `bd://`) has no file to read.
    if (String(a.path).includes('://')) return null;
    // Neither the track's place nor its PID: nothing to read it by.
    if (a.stream == null && a.pid == null) return null;
    const from = Number(a.from);
    const to = from + Number(a.seconds);
    const moments = [];
    for (let t = Math.ceil(from * 20) / 20; t < to; t += 0.05) {
      moments.push({
        t,
        p: [0, 1, 2, 3].map((i) => {
          if (i === 3) return [0.5, 0.5, 1, -18];
          const angle = t * (0.6 + i * 0.25) + i * 1.6;
          return [Math.cos(angle) * 0.8, Math.sin(angle) * 0.8, i / 3, -i * 6];
        }),
      });
    }
    for (const m of moments) (m as { b?: boolean[] }).b = [true];
    return {
      from,
      to,
      objects: 4,
      beds: 1,
      bedChannels: [{ name: 'LFE', at: [-0.85, 0.85, 0] }],
      moments,
    };
  },
  sound_objects_close: () => null,
  // A Dolby Vision film's metadata a frame at a time (dv_live.rs): a new
  // scene every 2 s, with L2 trims for 100 and 600 nits and 2.40:1 bars.
  dv_frames: (a) => {
    // As dv_live.rs: an address (a disc's `bd://`) has no file to read.
    if (String(a.path).includes('://')) return null;
    const from = Number(a.from);
    const to = from + Number(a.seconds);
    const frames = [];
    for (let t = Math.ceil(from * 24) / 24; t < to; t += 1 / 24) {
      const scene = Math.floor(t / 2);
      const trim = (target: number, k: number) => ({
        target,
        slope: -0.05 * k,
        offset: 0.002,
        power: -0.08 * k,
        chroma: 0,
        saturation: -0.03 * k,
        msWeight: 0,
      });
      frames.push({
        t,
        l1: [0.0001, 8 + (scene % 5) * 6, 120 + (scene % 7) * 40],
        l2: [trim(100, 1), trim(600, 0.1)],
        l5: [0, 0, 140, 140],
      });
    }
    return { from, to, profile: 8, cm: '2.9', missed: 0, frames };
  },
  dv_frames_close: () => null,
  measure_pictures: () => ({ measured: 0, unavailable: true }),
  refresh_imdb_ratings: () => ({ fetched: false, rated: 0 }),
  // IMDb's list of titles (imdb_titles.rs): "built" at once when allowed, in the mode.
  refresh_imdb_titles: () => {
    if (settings.get('keep_on_device') !== '1' || settings.get('imdb_titles_allowed') !== '1')
      return { built: false, rows: 0, skipped: 'not allowed' };
    settings.set('mock_imdb_titles_built', String(Math.floor(Date.now() / 1000)));
    return { built: true, rows: 504143, skipped: null };
  },
  // Matching against the list: the mock's list holds no titles to find.
  imdb_titles_search: () => [],
  imdb_titles_get: () => null,
  imdb_file_minutes: () => null,
  imdb_titles_status: () => {
    const built = Number(settings.get('mock_imdb_titles_built') ?? 0) || null;
    return {
      allowed: settings.get('imdb_titles_allowed') === '1',
      present: built !== null,
      rows: built ? 504143 : 0,
      builtAt: built,
      bytes: built ? 76 * 1024 * 1024 : 0,
      progress: null,
    };
  },
  imdb_titles_remove: () => {
    const had = settings.get('mock_imdb_titles_built');
    settings.delete('mock_imdb_titles_built');
    return had ? 76 * 1024 * 1024 : 0;
  },
  remove_fetched_online: () => ({ titles: 12, pictures: 30, bytes: 4_200_000 }),
  list_titles_needing_scores: () => [],
  save_omdb_scores: () => null,
  // Asking the sound server to let go of a card (Linux, audio_reserve.rs):
  // recorded for a check to read, never more.
  reserve_audio_device: (a) => {
    const w = window as unknown as { __reserved?: unknown[] };
    (w.__reserved ??= []).push(a.device);
    return `${String(a.device)}: the card was free`;
  },
  release_audio_device: () => {
    const w = window as unknown as { __reserved?: unknown[] };
    (w.__reserved ??= []).push('released');
    return null;
  },
  get_equipment: () => (ON_LINUX ? mockEquipmentOnLinux() : mockEquipment()),
  // How WebKitGTK draws, and its screen's rate (webkit_drawing.rs): Linux only.
  webkit_drawing: () => ({
    mode: ON_LINUX ? 'card' : 'none',
    since: null,
    value: null,
    stopped_now: false,
  }),
  // How busy the computer is, for the stats panel's system row (sysload.rs).
  system_load: () => ({
    cpu_percent: 12,
    gpu_percent: 31,
    decode_percent: 18,
    gpu_source: 'a mock',
    read_ms: 0.4,
  }),
  system_load_stop: () => null,
  page_screen_hz: () => (ON_LINUX ? 60 : null),
  check_equipment: () => (ON_LINUX ? mockEquipmentOnLinux() : mockEquipment()),
  // Not known, unless a check says what the screen shows (`__kinemaMock.screenHdr`).
  window_display: () => ({ gdi_name: live.screenHdr ? String.raw`\\.\DISPLAY1` : '', hdr: live.screenHdr ?? 'unknown' }),
  // The mock TV, by the name its equipment entry carries: the screen the
  // picture is on, as "only these" looks it up.
  // `kinemaMockPacked`: 'now' — the screen is in a frame-packing mode
  // (1920×2205); 'offered' — it lists one (3D, stereoOutput.ts).
  screen_now: () => ({
    gdi_name: ON_LINUX ? 'HDMI-1' : String.raw`\\.\DISPLAY1`,
    width: flag('kinemaMockPacked') === 'now' ? 1920 : 3840,
    height: flag('kinemaMockPacked') === 'now' ? 2205 : 2160,
    hz: flag('kinemaMockPacked') === 'now' ? 24 : 60,
    rate: flag('kinemaMockPacked') === 'now' ? 24 : 60,
    hdr: live.screenHdr ?? (SCREEN_HDR ? 'on' : 'off'),
    modes: [
      { width: 3840, height: 2160, hz: 60, rate: 60 },
      { width: 3840, height: 2160, hz: 23, rate: 23.976 },
      { width: 1920, height: 1080, hz: 60, rate: 60 },
      ...(flag('kinemaMockPacked') ? [{ width: 1920, height: 2205, hz: 24, rate: 24 }] : []),
    ],
  }),
  stereo_shader: (a) => `C:/mock/shaders/stereo-${String(a.text).length}.glsl`,
  // A switch answered as Windows' is (display.rs): the screen as it is after,
  // and each switch and restore kept, so a check can see the screen go and
  // come back. The mode itself is not kept: screen_now stays the desktop's.
  switch_screen: (a) => {
    screenLog.push(`switch ${a.width}x${a.height}@${a.hz}${a.hdr ? ' hdr' : ''}`);
    live.screenSwitched = true;
    if (a.hdr) live.screenHdr = 'on';
    const rate = Number(a.hz) === 23 ? 23.976 : Number(a.hz);
    return {
      gdi_name: ON_LINUX ? 'HDMI-1' : String.raw`\\.\DISPLAY1`,
      width: a.width,
      height: a.height,
      hz: a.hz,
      rate,
      exact_rate: rate,
      hdr: live.screenHdr ?? (SCREEN_HDR ? 'on' : 'off'),
      modes: [],
    };
  },
  restore_screen: () => {
    const was = live.screenSwitched;
    live.screenSwitched = false;
    if (was) screenLog.push('restore');
    if (was && live.screenHdr === 'on') live.screenHdr = 'off';
    return was;
  },
  // As GNOME answers with Skrin's window filling the screen: the film's is maximised.
  player_window: (a) => ON_LINUX && a.how === 'tile',
};
