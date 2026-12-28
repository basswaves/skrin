/**
 * The mock backend's shared state: the fixture library, the settings it keeps,
 * and the helpers the area files (library.ts, metadata.ts, …) answer from.
 * See mockBackend.ts for what the mock is for.
 */
import type { ContinueItem, EpisodeRef, SkipMarkers, TitlePrefs } from '../../player/api';
import type { About, CastMember, Episode, Studio, Title, TitleDetail } from '../../ui/api';
import { typedAddress } from '../../library/folders';
import { isProfileKey } from '../../settings/profileKeys';
/** What the handlers change as they run, kept here so every area file can. */
export const live = {
  /** `kinemaMockGrowing=1`: how many of the extra titles are named so far (growLibrary). */
  extraShown: (flag('kinemaMockGrowing') === '1' ? 0 : null) as number | null,
  versionChoiceMock: null as { path: string; key: string } | null,
  mockProfile: 1,
  mockPin: flag('kinemaMockPin') as string | null,
  mockPinFails: 0,
  mockPinUntil: 0,
  myListClock: 0,
  clock: 1000,
  /** The page told of the video "started for" (opened_at_launch). */
  openedBy: undefined as unknown,
  /** What page_recovery told, and which page. */
  pageEnded: undefined as { page: unknown; why: string } | undefined,
  // An installed copy (or package) offers itself; `kinemaMockZip` is the ZIP.
  playerOffered: flag('kinemaMockZip') !== '1' && flag('kinemaMockSystem') !== 'linux',
  defaultsMade: 0,
  mockPreviewFiles: 1440,
  mockPreviewJobOn: false,
  mockPreviewJobFrom: 0,
  mockPreviewJobDone: 0,
  defaultAppsOpened: 0,
  mockHttpBodySent: false,
  mockHttpUrl: '',
  ffmpegFound: ({ '1': 'own', path: 'path' } as Record<string, string>)[
    flag('kinemaMockFfmpegFound') ?? ''
  ] as 'own' | 'path' | undefined,
  screenSwitched: false,
  /** What the screen shows, once a check or a switch has said so. */
  screenHdr: null as 'on' | 'off' | 'unknown' | null,
  mockLastMatch: null as unknown,
  playlistTick: 0,
  mockFullscreen: false,
  mockMinimised: false,
  mockMiniBefore: null as boolean | null,
  copyTries: 3,
  copyRecv: null as { state: string; wrong: number } | null,
  /** The report handed out to a phone (report/serve.rs). */
  handing: null as { state: string; url: string; visited: boolean; fetched: boolean } | null,
};

// The setup this is ultimately for: a 4K HDR TV behind a receiver that takes
// everything, next to this dev machine's SDR monitor and onboard sound — plus a
// TV seen once and unplugged since. The receiver's answers are remembered, as
// they are when it is busy at launch; the monitor is new. Shaped exactly like
// equipment.rs's EquipmentView.
export const SEEN_BEFORE = {
  connected: true,
  first_seen: 1789000000,
  last_seen: 1790270000,
  new: false,
};
export const SEEN_NOW = { connected: true, first_seen: 1790270000, last_seen: 1790270000 };

export function mockEquipment() {
  return {
    gpus: ['Mock GPU'],
    displays: [
      {
        ...SEEN_BEFORE,
        connected: false,
        last_seen: 1789500000,
        id: 'mock-old-tv',
        name: 'Mock old TV',
        gdi_name: '',
        connection: 'HDMI',
        width: 1920,
        height: 1080,
        refresh_num: 60,
        refresh_den: 1,
        hdr: 'unsupported',
        peak_nits: null,
        full_frame_nits: null,
        min_nits: null,
        bits_per_color: 8,
        modes: [],
        notes: [],
      },
      {
        ...SEEN_BEFORE,
        id: 'mock-tv',
        name: 'Mock 4K HDR TV',
        gdi_name: String.raw`\\.\DISPLAY1`,
        connection: 'HDMI',
        width: 3840,
        height: 2160,
        refresh_num: 60,
        refresh_den: 1,
        hdr: 'off',
        peak_nits: 800,
        full_frame_nits: 350,
        min_nits: 0.05,
        bits_per_color: 10,
        modes: [
          { width: 3840, height: 2160, hz: 60, rate: 60 },
          { width: 3840, height: 2160, hz: 23, rate: 23.976 },
          { width: 3840, height: 2160, hz: 24, rate: 24 },
          ...(flag('kinemaMockPacked') ? [{ width: 1920, height: 2205, hz: 24, rate: 24 }] : []),
        ],
        notes: [
          'Supports HDR, but Windows has it switched off, so HDR videos are converted to SDR on this screen until it is on.',
          'Can show movies without judder: 23.976 / 24 Hz at 3840×2160.',
        ],
      },
      {
        ...SEEN_NOW,
        new: true,
        id: 'mock-monitor',
        name: 'Mock SDR monitor',
        gdi_name: String.raw`\\.\DISPLAY2`,
        connection: 'DisplayPort',
        width: 2560,
        height: 1600,
        refresh_num: 59972,
        refresh_den: 1000,
        hdr: 'unsupported',
        peak_nits: null,
        full_frame_nits: null,
        min_nits: null,
        bits_per_color: 10,
        modes: [{ width: 2560, height: 1600, hz: 60, rate: 60 }],
        notes: [
          'SDR screen: HDR videos are converted to SDR.',
          'No 24 Hz mode: movies play with 3:2 judder on this screen, whatever the setting.',
        ],
      },
    ],
    audio: [
      {
        ...SEEN_BEFORE,
        name: 'Mock AV receiver (HDMI)',
        id: 'mock-avr',
        is_default: true,
        connection: 'HDMI',
        mix_channels: 2,
        mix_layout: 'stereo',
        mix_rate: 48000,
        max_pcm_channels: 8,
        spatial_objects: null,
        bitstream: [
          { codec: 'ac3', label: 'Dolby Digital', result: 'yes', detail: null, remembered: true },
          {
            codec: 'eac3',
            label: 'Dolby Digital Plus (incl. Atmos)',
            result: 'yes',
            detail: null,
            remembered: true,
          },
          { codec: 'dts', label: 'DTS', result: 'yes', detail: null, remembered: true },
          {
            codec: 'dts-hd',
            label: 'DTS-HD Master Audio (incl. DTS:X)',
            result: 'yes',
            detail: null,
            remembered: true,
          },
          {
            codec: 'truehd',
            label: 'Dolby TrueHD (incl. Atmos)',
            result: 'yes',
            detail: null,
            remembered: true,
          },
        ],
        notes: [
          'Windows is set to stereo for this device, though it takes 8 channels directly. Anything mixed by Windows is folded down to stereo.',
        ],
      },
      {
        ...SEEN_BEFORE,
        name: 'Mock onboard speakers',
        id: 'mock-onboard',
        is_default: false,
        connection: 'speakers',
        mix_channels: 2,
        mix_layout: 'stereo',
        mix_rate: 48000,
        max_pcm_channels: 8,
        spatial_objects: null,
        bitstream: [
          ['ac3', 'Dolby Digital'],
          ['eac3', 'Dolby Digital Plus (incl. Atmos)'],
          ['dts', 'DTS'],
          ['dts-hd', 'DTS-HD Master Audio (incl. DTS:X)'],
          ['truehd', 'Dolby TrueHD (incl. Atmos)'],
        ].map(([codec, label]) => ({
          codec,
          label,
          result: 'no',
          detail: null,
          remembered: false,
        })),
        notes: ['Takes no compressed surround formats: everything has to be decoded.'],
      },
    ],
    problems: [],
    checked_at: 1790270000,
  };
}

/**
 * The same equipment as the Linux reader reports it (equipment/linux.rs):
 * there is no Windows mixer, so no mix layout, default or spatial sound, and
 * the notes about them are not made.
 */
export function mockEquipmentOnLinux() {
  const e = mockEquipment();
  return {
    ...e,
    displays: e.displays.map((d) => ({
      ...d,
      gdi_name: d.id === 'mock-tv' ? 'HDMI-1' : d.gdi_name ? 'DP-1' : '',
      notes: d.notes.map((n) => n.replace('Windows has', 'the desktop has')),
    })),
    audio: e.audio.map((a) => ({
      ...a,
      id: `alsa/hdmi:CARD=Mock,DEV=${a.id === 'mock-avr' ? 0 : 1}`,
      is_default: false,
      mix_channels: 0,
      mix_layout: '',
      mix_rate: 0,
      notes: a.notes.filter((n) => !n.startsWith('Windows')),
    })),
  };
}

// ---- the library -------------------------------------------------------

export interface FixtureFile {
  id: number;
  titleId: number;
  path: string;
  season: number | null;
  episode: number | null;
  duration: number;
  markers: SkipMarkers | null;
}

export const SERIES_ID = 1;
export const FILM_ID = 2;
/** A second show with two seasons and a special the library lacks. */
export const SAGA_ID = 3;

/** A title as stored; what watching has done to it is worked out per read. */
export type StoredTitle = Omit<
  Title,
  'episodes_owned' | 'episodes_watched' | 'watched' | 'progress' | 'cast'
>;

/**
 * A studio logo drawn here rather than fetched — a coloured word on
 * transparency, as TMDB's are — so the badge's white-out can be seen offline.
 */
export const logo = (text: string, colour: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${text.length * 34}" height="60"><text x="2" y="46" textLength="${text.length * 34 - 4}" lengthAdjust="spacingAndGlyphs" font-family="Georgia" font-size="46" font-weight="700" fill="${colour}">${text}</text></svg>`
  )}`;

/** White lettering on a solid plate, as some studios' logos are (logoCutOut.ts). */
export const plateLogo = (text: string, colour: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${text.length * 34 + 16}" height="60"><rect width="100%" height="60" fill="${colour}"/><text x="10" y="46" textLength="${text.length * 34 - 4}" lengthAdjust="spacingAndGlyphs" font-family="Georgia" font-size="46" font-weight="700" fill="#fff">${text}</text></svg>`
  )}`;

/**
 * Studios per fixture title: the film has two with logos and one without, as
 * TMDB's lists usually go; the saga has a network; the show has none.
 */
export const STUDIOS: Record<number, Studio[]> = {
  2: [
    { name: 'Example Pictures', logo_url: logo('EXAMPLE', '#1a4fb5'), logo_path: null },
    { name: 'Fixture Film Partnership', logo_url: null, logo_path: null },
    { name: 'Mock Bros.', logo_url: plateLogo('MOCK', '#b51a1a'), logo_path: null },
  ],
  3: [{ name: 'Example Network', logo_url: logo('XNET', '#2a8f3a'), logo_path: null }],
};

/** Billed cast per fixture title, for searching by actor. */
export const CAST: Record<number, string[]> = {
  1: ['Pat Fixture', 'Sam Example'],
  2: ['Ada Mock'],
};

export const titles: StoredTitle[] = [
  {
    id: SERIES_ID,
    kind: 'series',
    provider: 'tmdb',
    title: 'Example Show',
    year: 2001,
    overview: 'A fixture series: five episodes, each with a different kind of intro.',
    genres: JSON.stringify(['Comedy']),
    runtime_mins: 25,
    poster_url: null,
    backdrop_url: null,
    poster_path: null,
    backdrop_path: null,
    logo_url: null,
    logo_path: null,
    trailer_key: null,
    trailer_site: null,
    rating: 7.9,
    file_count: 5,
    added_at: 2,
  },
  {
    id: FILM_ID,
    kind: 'movie',
    // Found through Wikidata, the keyless fallback: its description carries
    // the Wikipedia credit on the detail page.
    provider: 'wikidata',
    title: 'Example Film',
    certification: 'R',
    imdb_rating: 7.4,
    imdb_votes: 81234,
    tomatometer: 88,
    year: 2017,
    overview: 'A fixture film.',
    genres: JSON.stringify(['Drama']),
    runtime_mins: 100,
    poster_url: null,
    backdrop_url: null,
    poster_path: null,
    backdrop_path: null,
    logo_url: null,
    logo_path: null,
    // `kinemaMockTrailer=1`: YouTube's own example video from its IFrame API
    // guide, one that may be embedded, for the trailer overlay
    // (TrailerOverlay.tsx, trailer.e2e.ts). Off by default, so the page's
    // buttons stay as the other flows and the nav map know them.
    trailer_key: flag('kinemaMockTrailer') === '1' ? 'M7lc1UVf-VE' : null,
    trailer_site: flag('kinemaMockTrailer') === '1' ? 'YouTube' : null,
    rating: 8.1,
    file_count: 1,
    added_at: 1,
  },
  {
    id: SAGA_ID,
    kind: 'series',
    provider: 'tmdb',
    title: 'Example Saga',
    certification: 'TV-MA',
    year: 2019,
    overview: 'A fixture series across two seasons, for the season list.',
    genres: JSON.stringify(['Drama']),
    runtime_mins: 50,
    poster_url: null,
    backdrop_url: null,
    poster_path: null,
    backdrop_path: null,
    logo_url: null,
    logo_path: null,
    trailer_key: null,
    trailer_site: null,
    rating: 8.4,
    file_count: 4,
    added_at: 0,
  },
];

/** Markers with every segment absent except those given. */
export const marked = (over: Partial<SkipMarkers>): SkipMarkers => ({
  intro: null,
  intro_source: null,
  recap: null,
  recap_source: null,
  credits: null,
  credits_source: null,
  post_credits: null,
  post_credits_source: null,
  ...over,
});

export const intro = (start: number, end: number, source: string) => ({
  intro: { start, end },
  intro_source: source,
});

/** Episodes chosen to cover the intro cases the player has to handle. */
export const files: FixtureFile[] = [
  // The ordinary case: the intro is the first thing in the file.
  {
    id: 101,
    titleId: SERIES_ID,
    path: 'C:\\fixture\\Example Show\\Season 1\\Example.Show.S01E01.mkv',
    season: 1,
    episode: 1,
    duration: 1500,
    markers: marked({
      ...intro(0.2, 45.6, 'skiptro-db'),
      credits: { start: 1430, end: null },
      credits_source: 'analysis',
    }),
  },
  // A cold open: ten seconds of story before the intro.
  {
    id: 102,
    titleId: SERIES_ID,
    path: 'C:\\fixture\\Example Show\\Season 1\\Example.Show.S01E02.mkv',
    season: 1,
    episode: 2,
    duration: 1500,
    markers: marked({
      ...intro(10.0, 46.0, 'analysis'),
      credits: { start: 1428, end: null },
      credits_source: 'analysis',
    }),
  },
  // Long credits: they start before the 94% "watched" line, and
  // there is a next episode to move on to.
  {
    id: 103,
    titleId: SERIES_ID,
    path: 'C:\\fixture\\Example Show\\Season 1\\Example.Show.S01E03.mkv',
    season: 1,
    episode: 3,
    duration: 1440,
    markers: marked({
      ...intro(0, 44, 'analysis'),
      credits: { start: 1330, end: null },
      credits_source: 'analysis',
    }),
  },
  // No markers from any source, with a next episode: the credits here can only
  // be the tail guess, which may offer but never decide.
  {
    id: 104,
    titleId: SERIES_ID,
    path: 'C:\\fixture\\Example Show\\Season 1\\Example.Show.S01E04.mkv',
    season: 1,
    episode: 4,
    duration: 1500,
    markers: null,
  },
  // Last in the season, so nothing follows it and no guess is made.
  {
    id: 105,
    titleId: SERIES_ID,
    path: 'C:\\fixture\\Example Show\\Season 1\\Example.Show.S01E05.mkv',
    season: 1,
    episode: 5,
    duration: 1500,
    // A late intro (community timing): offered only from just before it.
    markers: marked({ ...intro(652, 666, 'introdb-app') }),
  },
  {
    id: 201,
    titleId: FILM_ID,
    path: 'C:\\fixture\\Example Film (2017)\\Example.Film.2017.IMAX.2160p.UHD.BluRay.REMUX.DV.HDR.HEVC.TrueHD.7.1.Atmos-GRP.mkv',
    season: null,
    episode: null,
    duration: 6000,
    // Credits from TheIntroDB and a scene after them from IntroDB.app: the
    // credits skip becomes "Skip to the scene after the credits".
    markers: marked({
      credits: { start: 5600, end: null },
      credits_source: 'introdb',
      post_credits: { start: 5880, end: 5940 },
      post_credits_source: 'introdb-app',
    }),
  },
  ...[
    [1, 1],
    [1, 2],
    [2, 1],
    [2, 2],
  ].map(([season, episode], i) => ({
    id: 301 + i,
    titleId: SAGA_ID,
    // Season 1 a Netflix download, season 2 an Amazon one — a show whose
    // seasons differ, for the season badges.
    path: `C:\\fixture\\Example.Saga.S0${season}.1080p.${season === 1 ? 'NF.WEB-DL' : 'AMZN.WEBRip'}.DDP5.1.Atmos.H.265-GRP\\Season ${season}\\Example.Saga.S0${season}E0${episode}.mkv`,
    season,
    episode,
    duration: 3000,
    // The first episode opens on a recap and then the intro: two presses,
    // "Skip recap" and then "Skip intro".
    markers:
      i === 0
        ? marked({
            recap: { start: 0, end: 40 },
            recap_source: 'introdb',
            ...intro(40, 70, 'introdb-app'),
          })
        : null,
  })),
];

/** A fixture file's average bit rate, in bits a second. */
export function fileBitrate(file: FixtureFile): number {
  if (file.titleId === FILM_ID) return 88_000_000;
  if (file.titleId === SAGA_ID) return file.season === 2 ? 9_400_000 : 6_200_000;
  return 4_000_000;
}

/**
 * What the scan would have read from a fixture file (`probe.rs`, `aspect.rs`),
 * for the detail page's badges: the film as a 4K Dolby Vision profile 7 FEL
 * remux with IMAX scenes, the saga as 1080p web episodes, the show unread —
 * as a library without ffprobe would be.
 */
export function mockFileFacts(fileId: number) {
  // A saga episode's second copy (kinemaMockEpisodeVersions): a 720p encode.
  const episodeCopy = sagaCopies().find((c) => c.file_id === fileId);
  if (episodeCopy) {
    const original = filmFacts(episodeCopy.of);
    if (!original?.details?.video) return null;
    return {
      ...original,
      file_name: episodeCopy.path.slice(episodeCopy.path.lastIndexOf('\\') + 1),
      size_bytes: episodeCopy.size_bytes,
      details: {
        ...original.details,
        video: { ...original.details.video, width: 1280, height: 720 },
      },
    };
  }
  // The film's second copy (kinemaMockVersions): a 1080p SDR encode.
  const copy = versionFiles().find((f) => f.file_id === fileId && f.file_id !== 201);
  if (copy) {
    const film = filmFacts(201);
    if (!film?.details?.video) return null;
    return {
      ...film,
      file_name: copy.path.slice(copy.path.lastIndexOf('\\') + 1),
      size_bytes: copy.size_bytes,
      details: {
        ...film.details,
        bit_rate: 12_000_000,
        video: {
          ...film.details.video,
          codec: 'h264',
          bit_depth: 8,
          width: 1920,
          height: 1080,
          transfer: 'sdr',
          dolby_vision: null,
          mastering_peak_nits: null,
        },
      },
    };
  }
  const facts = filmFacts(fileId);
  // The film as a half side-by-side 3D file whose stream says so (3D phase 1)
  // when kinemaMock3D is set.
  if (flag('kinemaMock3D') === '1' && fileId === 201 && facts?.details?.video) {
    return {
      ...facts,
      details: {
        ...facts.details,
        video: {
          ...facts.details.video,
          codec: 'h264',
          bit_depth: 8,
          width: 1920,
          height: 1080,
          aspect_ratio: 16 / 9,
          transfer: 'sdr',
          dolby_vision: null,
          mastering_peak_nits: null,
          stereo: { layout: 'sbs', inverted: false },
        },
      },
    };
  }
  return facts;
}

/**
 * The film here twice (versions.rs) when kinemaMockVersions is set: the 4K
 * remux and a 1080p encode beside it. Otherwise nothing is here twice.
 */
export function versionFiles() {
  if (flag('kinemaMockVersions') !== '1') return [];
  return [
    { file_id: 201, path: files.find((f) => f.id === 201)?.path ?? '', size_bytes: 66_000_000_000 },
    {
      file_id: 202,
      path: 'C:\\fixture\\Example Film (2017)\\Example.Film.2017.1080p.BluRay.x264-GRP.mkv',
      size_bytes: 9_000_000_000,
    },
  ].map((f) => ({ ...f, season: null, episode: null, episode_last: null }));
}

/**
 * The saga's first two episodes here twice when kinemaMockEpisodeVersions is
 * set: the 1080p files and a 720p copy of each, for a show's chosen version
 * carrying to its next episode.
 */
export function sagaCopies() {
  if (flag('kinemaMockEpisodeVersions') !== '1') return [];
  return [301, 302].map((of, i) => {
    const original = files.find((f) => f.id === of);
    return {
      file_id: 351 + i,
      of,
      path: (original?.path ?? '').replace(/\.mkv$/, '.720p.mkv'),
      size_bytes: 700_000_000,
      season: 1,
      episode: i + 1,
      episode_last: null,
    };
  });
}

/** The saga's versions: each original beside its copy. */
export function sagaVersionFiles() {
  const copies = sagaCopies();
  if (copies.length === 0) return [];
  const originals = copies.map((c) => {
    const f = files.find((x) => x.id === c.of);
    return {
      file_id: c.of,
      path: f?.path ?? '',
      size_bytes: 2_400_000_000,
      season: c.season,
      episode: c.episode,
      episode_last: null,
    };
  });
  return [...originals, ...copies.map(({ of: _of, ...c }) => c)];
}

export function filmFacts(fileId: number) {
  const file = files.find((f) => f.id === fileId);
  if (!file) return null;
  const cut = file.path.lastIndexOf('\\');
  const names = {
    file_name: file.path.slice(cut + 1),
    parent_dir: file.path.slice(0, cut),
    extension: file.path.split('.').pop() ?? '',
    root_path: 'C:\\fixture',
    folder_shared: false,
    // The film is the heavy one (88 Mbit/s, past twice the 35 the fake box
    // reports for HEVC), for the notice under Play on Android; the saga's
    // episodes are not.
    size_bytes: Math.round((fileBitrate(file) * file.duration) / 8),
  };
  const audio = (codec: string, profile: string | null, layout: string, commentary = false) => ({
    codec,
    profile,
    channels: null,
    layout,
    language: 'eng',
    title: commentary ? 'Commentary' : null,
    default: !commentary,
    commentary,
  });
  const subtitle = (language: string, sdh = false) => ({
    codec: 'hdmv_pgs_subtitle',
    language,
    title: sdh ? 'SDH' : null,
    default: false,
    forced: false,
    hearing_impaired: sdh,
  });
  const video = {
    stream_index: 0,
    codec: 'hevc',
    profile: 'Main 10',
    bit_depth: 10,
    frame_rate: 24000 / 1001,
    interlaced: false,
    hdr10_plus: false,
    max_cll: null,
    max_fall: null,
  };

  if (file.titleId === FILM_ID) {
    return {
      ...names,
      details: {
        container: 'matroska,webm',
        duration_secs: file.duration,
        bit_rate: 88_000_000,
        video: {
          ...video,
          width: 3840,
          height: 2160,
          aspect_ratio: 16 / 9,
          transfer: 'pq',
          dolby_vision: {
            profile: 7,
            level: 6,
            compatibility: 6,
            enhancement_layer: 'FEL',
            // As dynamic_hdr.rs reads a real profile 7 FEL disc.
            metadata: {
              profile: 7,
              enhancement_layer: 'FEL',
              cm_version: '2.9',
              brightness: { peak_nits: 388.9, average_nits: 12.3, frames: 10 },
              mastering_peak_nits: 1000,
              max_cll: 794,
              max_fall: 385,
              l2_trims: true,
              l8_trims: false,
              points: 10,
              rpus: 10,
            },
          },
          mastering_peak_nits: 1000,
        },
        audio: [
          audio('truehd', 'Dolby TrueHD + Dolby Atmos', '7.1'),
          audio('dts', 'DTS-HD MA', '7.1'),
          audio('ac3', null, '5.1(side)', true),
        ],
        subtitles: [subtitle('eng', true), subtitle('eng'), subtitle('nor'), subtitle('swe')],
      },
      picture_aspect: 2.39,
      picture_aspect_alt: 1.9,
    };
  }
  if (file.titleId === SAGA_ID) {
    return {
      ...names,
      details: {
        container: 'matroska,webm',
        duration_secs: file.duration,
        bit_rate: file.season === 2 ? 9_400_000 : 6_200_000,
        video: {
          ...video,
          // S02E02 is the one 720p episode of its season.
          width: file.season === 2 && file.episode === 2 ? 1280 : 1920,
          height: file.season === 2 && file.episode === 2 ? 720 : 1080,
          aspect_ratio: 16 / 9,
          transfer: 'sdr',
          dolby_vision: null,
          mastering_peak_nits: null,
        },
        audio: [audio('eac3', 'Dolby Digital Plus + Dolby Atmos', '5.1(side)')],
        subtitles: [subtitle('eng')],
      },
      picture_aspect: 16 / 9,
      picture_aspect_alt: null,
    };
  }
  return { ...names, details: null, picture_aspect: null, picture_aspect_alt: null };
}

/** Episodes the provider lists that the library does not hold. */
export const MISSING = [{ titleId: SAGA_ID, season: 0, episode: 1, name: 'Behind the scenes' }];

// ---- profiles (profiles.rs) -----------------------------------------------------
// Each person's state is kept per profile, as the database keeps it by
// `profile_id`. One unnamed profile is today's Skrin.

export interface MockProfile {
  id: number;
  uid: string;
  name: string;
  colour: number | null;
  is_child: boolean;
  rating_ceiling: string | null;
  daily_minutes: number | null;
  sort: number;
  created_at: number;
}
export const mockProfiles: MockProfile[] = [
  {
    id: 1,
    uid: 'p1',
    name: '',
    colour: null,
    is_child: false,
    rating_ceiling: null,
    daily_minutes: null,
    sort: 0,
    created_at: 0,
  },
];
/** A child's folders (profile_roots); filled with the defaults when the child is made. */
export const mockRootsOf = new Map<number, number[]>();
/**
 * A child's watch time today (profiles.rs `watch_time`), in seconds by
 * profile: `kinemaMockWatchUsed` is what each child used before the check
 * started, the fake live.clock a time's-up check needs.
 */
export const mockWatchUsed = new Map<number, number>();
/**
 * A check's profiles, read once at load (they survive the reload a check
 * needs): `kinemaMockProfiles` is a JSON list of `{ name, colour?, child? }`
 * added after the first, which `kinemaMockFirstName` names;
 * `kinemaMockLastProfile` is the one used last (an id).
 */
{
  const first = flag('kinemaMockFirstName');
  if (first) mockProfiles[0].name = first;
  try {
    const more = JSON.parse(flag('kinemaMockProfiles') ?? '[]') as {
      name: string;
      colour?: number;
      child?: boolean;
      ceiling?: string;
      minutes?: number;
      roots?: number[];
    }[];
    for (const [i, p] of more.entries()) {
      mockProfiles.push({
        id: i + 2,
        uid: `p${i + 2}`,
        name: p.name,
        colour: p.colour ?? null,
        is_child: p.child === true,
        rating_ceiling: p.ceiling ?? null,
        daily_minutes: p.minutes ?? null,
        sort: i + 1,
        created_at: 0,
      });
      if (p.child && p.roots) mockRootsOf.set(i + 2, p.roots);
    }
  } catch {
    // No profiles asked for.
  }
  const last = Number(flag('kinemaMockLastProfile'));
  if (mockProfiles.some((p) => p.id === last)) live.mockProfile = last;
  const used = Number(flag('kinemaMockWatchUsed')) || 0;
  for (const p of mockProfiles) if (p.is_child && used) mockWatchUsed.set(p.id, used);
}
export function mockWatchLeft(id: number) {
  const p = mockProfiles.find((x) => x.id === id);
  const limit = p?.is_child && p.daily_minutes ? p.daily_minutes : null;
  if (limit === null) return { limit_mins: null, left_secs: null };
  return { limit_mins: limit, left_secs: Math.max(0, limit * 60 - (mockWatchUsed.get(id) ?? 0)) };
}
/**
 * The household PIN (pin.rs): `kinemaMockPin` sets one at load;
 * `kinemaMockPinWait` shortens the 30 s wait for a check (seconds).
 */
export const MOCK_PIN_WAIT = (Number(flag('kinemaMockPinWait')) || 30) * 1000;
export const mockPinWait = () => Math.max(0, Math.ceil((live.mockPinUntil - Date.now()) / 1000));

/**
 * A Map whose contents are the current profile's: every read and write goes
 * to `mockProfile`'s own, as every Rust query binds `profile_id`.
 */
export class PerProfile<K, V> extends Map<K, V> {
  private readonly own = new Map<number, Map<K, V>>();
  private mine(): Map<K, V> {
    let m = this.own.get(live.mockProfile);
    if (!m) this.own.set(live.mockProfile, (m = new Map<K, V>()));
    return m;
  }
  forget(profile: number) {
    this.own.delete(profile);
  }
  override get(k: K) {
    return this.mine().get(k);
  }
  override set(k: K, v: V) {
    this.mine().set(k, v);
    return this;
  }
  override has(k: K) {
    return this.mine().has(k);
  }
  override delete(k: K) {
    return this.mine().delete(k);
  }
  override clear() {
    this.mine().clear();
  }
  override get size() {
    return this.mine().size;
  }
  override entries() {
    return this.mine().entries();
  }
  override keys() {
    return this.mine().keys();
  }
  override values() {
    return this.mine().values();
  }
  override forEach(f: (v: V, k: K, m: Map<K, V>) => void) {
    this.mine().forEach(f);
  }
  override [Symbol.iterator]() {
    return this.mine().entries();
  }
}

/** Settings: a person's keys per profile, then the household's (settings.rs `stored`). */
export class ProfiledSettings extends Map<string, string> {
  private readonly people = new PerProfile<string, string>();
  forget(profile: number) {
    this.people.forget(profile);
  }
  override get(k: string) {
    return (isProfileKey(k) ? this.people.get(k) : undefined) ?? super.get(k);
  }
  override set(k: string, v: string) {
    if (isProfileKey(k)) this.people.set(k, v);
    else super.set(k, v);
    return this;
  }
  override has(k: string) {
    return this.get(k) !== undefined;
  }
  override delete(k: string) {
    return isProfileKey(k) ? this.people.delete(k) : super.delete(k);
  }
}

/** My list: title id → when it was added (a counter, so the order is exact). */
export const myList = new PerProfile<number, number>();

export const playback = new PerProfile<
  number,
  {
    position: number;
    duration: number | null;
    completed: boolean;
    updated: number;
    fraction?: number;
  }
>();

/** What the page told Discord's side (discord.rs), in order. */
export const discordSaid: unknown[] = [];

/**
 * The stand-in Trakt's one resume point (trakt_resume.rs): the film, paused
 * 40 % in on "another device", taken once Trakt is connected unless the film
 * has been played here since.
 */
export const traktPaused = { fraction: 0.4, taken: false };
export function traktResumeSync(): number {
  if (!accounts.trakt.connected || traktPaused.taken || settings.get('trakt_resume') === '0')
    return 0;
  traktPaused.taken = true;
  const film = files.find((f) => f.titleId === FILM_ID);
  if (!film || playback.has(film.id)) return 0;
  playback.set(film.id, {
    position: 0,
    duration: null,
    completed: false,
    updated: ++live.clock,
    fraction: traktPaused.fraction,
  });
  return 1;
}
export const prefs = new PerProfile<number, TitlePrefs>();
export const dismissed = new PerProfile<number, number>();
// `kinemaMockLook` ('full' | 'light'): the Look setting from the start, for the
// screenshot flows (e2e/screens.e2e.ts), which compare both looks.
export const settings = new ProfiledSettings([['tmdb_api_key', 'fixture']]);
{
  const look = typeof localStorage !== 'undefined' ? localStorage.getItem('kinemaMockLook') : null;
  if (look) settings.set('look', look);
  // Movement (movement.ts) is off in the mock unless a flow turns it on
  // (`kinemaMockMovement` = 'on', e2e/movement.e2e.ts): a fade or a lift mid-way
  // would be what the other flows measure and photograph.
  const movement = typeof localStorage !== 'undefined' ? localStorage.getItem('kinemaMockMovement') : null;
  settings.set('movement', movement === 'on' ? 'on' : 'off');
  // `kinemaMockStepDown`: a remembered step-down memory (player/stepDown.ts),
  // for the Settings reset (e2e/step-down-reset.e2e.ts).
  const steps =
    typeof localStorage !== 'undefined' ? localStorage.getItem('kinemaMockStepDown') : null;
  if (steps) settings.set('player_step_down', steps);
}

/**
 * `kinemaMockWriting`: the library's paths written in a way mpv does not give
 * back (fakeMpv.ts `tidied`): `long`, over 260 characters; `drive`, as a
 * folder typed as `C:` was stored; `first-start`, as one chosen on a drive at
 * first start was, in 0.26.0 and 0.27.0.
 */
const WRITING = flag('kinemaMockWriting');
if (WRITING) {
  const root =
    WRITING === 'long' ? `C:\\${'x'.repeat(130)}\\${'y'.repeat(130)}\\` : WRITING === 'drive' ? 'C:' : 'C:\\/';
  for (const file of files) file.path = file.path.replace('C:\\', root);
}

export const fileById = (id: number) => files.find((f) => f.id === id) ?? null;
export const titleById = (id: number) => titles.find((t) => t.id === id) ?? null;

/**
 * A child's filter needs ratings and folders on each title (TITLE_SELECT):
 * `kinemaMockCerts` is a JSON map of title → `DK=15`-style ratings;
 * `kinemaMockKidsFolder=1` adds a films folder `E:/Kids` (id 7) holding
 * Example Film, the others staying in folder 1.
 */
export const MOCK_CERTS = (() => {
  try {
    return JSON.parse(flag('kinemaMockCerts') ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
})();
export const KIDS_FOLDER = flag('kinemaMockKidsFolder') === '1';
export const kidsRoot = {
  id: 7,
  path: 'E:/Kids',
  kind: 'movies',
  name: null as string | null,
  file_count: 1,
};
if (KIDS_FOLDER) {
  for (const file of files.filter((f) => f.titleId === FILM_ID)) {
    file.path = file.path.replace('C:\\fixture', kidsRoot.path);
  }
}
export function withWatchState(title: StoredTitle): Title {
  return {
    ...watchStateOf(title),
    certifications: MOCK_CERTS[title.title] ?? title.certifications ?? null,
    root_ids: KIDS_FOLDER && title.title === 'Example Film' ? [kidsRoot.id] : [1],
  };
}

/** Same rules as TITLE_SELECT in metadata.rs. */
export function watchStateOf(title: StoredTitle): Title {
  const own = files.filter((f) => f.titleId === title.id);
  const done = own.filter((f) => playback.get(f.id)?.completed);
  if (title.kind === 'series') {
    const owned = own.filter((f) => f.season !== null).length;
    const watchedEps = done.filter((f) => f.season !== null).length;
    return {
      ...title,
      episodes_owned: owned,
      episodes_watched: watchedEps,
      watched: owned > 0 && watchedEps >= owned,
      progress: null,
      cast: CAST[title.id] ?? [],
    };
  }
  const started = own
    .map((f) => playback.get(f.id))
    .filter((row) => row && !row.completed && row.duration)
    .sort((a, b) => b!.updated - a!.updated)[0];
  return {
    ...title,
    episodes_owned: 0,
    episodes_watched: 0,
    watched: done.length > 0,
    progress: started ? started.position / (started.duration as number) : null,
    cast: CAST[title.id] ?? [],
  };
}

export function episodeRef(file: FixtureFile): EpisodeRef {
  return {
    file_id: file.id,
    path: file.path,
    season: file.season ?? 0,
    episode: file.episode ?? 0,
    name: `Episode ${file.episode}`,
    title: titleById(file.titleId)?.title ?? '',
  };
}

export function episodesOf(titleId: number): FixtureFile[] {
  return files
    .filter((f) => f.titleId === titleId && f.season !== null)
    .sort((a, b) => (a.season! - b.season!) * 1000 + (a.episode! - b.episode!));
}

// ---- a Videos folder (videos.rs) -------------------------------------------
// Root 2: two files of its own and a sub-folder of three, the last unnamed by a
// date so the file's own date shows. Ids from 9001, clear of the fixture's.
export const VIDEOS_ROOT = { id: 2, path: 'D:/Videos', kind: 'videos', name: 'Home videos' };
export const mockVideos = [
  { id: 9001, dir: 'D:/Videos', name: 'Birthday 2024-05-02.mp4' },
  { id: 9002, dir: 'D:/Videos', name: 'Garden.mov' },
  { id: 9003, dir: 'D:/Videos/Summer trip', name: 'clip 1.mp4' },
  { id: 9004, dir: 'D:/Videos/Summer trip', name: 'clip 2.mp4' },
  { id: 9005, dir: 'D:/Videos/Summer trip', name: 'clip 10.mp4' },
];
// `kinemaMockVideos=N`: N more clips in the folder's own files, read back after
// 400 ms as a real folder of that size is (GitHub #30: Back to a big folder).
export const EXTRA_VIDEOS = Math.min(5000, Number(flag('kinemaMockVideos') ?? 0) || 0);
for (let i = 1; i <= EXTRA_VIDEOS; i++) {
  mockVideos.push({
    id: 20000 + i,
    dir: 'D:/Videos',
    name: `${flag('kinemaMockLetters') === '1' ? `${String.fromCharCode(65 + (i % 26))} ` : ''}clip ${String(i).padStart(4, '0')}.mp4`,
  });
}
export function shownVideos() {
  const only =
    typeof localStorage !== 'undefined' && localStorage.getItem('kinemaMockRootVideos') === '1';
  // A file taken out of the library is not listed, as videos.rs (missing = 0).
  const listed = mockVideos.filter((v) => !mockRemoved.has(v.id));
  return only ? listed.filter((v) => v.dir === VIDEOS_ROOT.path) : listed;
}
export const videoPrefs = new PerProfile<string, TitlePrefs>();
/** Files found or picked for a missing one (`relink_file`): there from then on. */
export const mockFound = new Set<string>();
/** Library files taken out (`remove_missing_file`): no longer listed. */
export const mockRemoved = new Set<number>();
/**
 * A title counts only the files still in the library (metadata.rs
 * `TITLE_SELECT`): one whose files were all taken out ("Remove from library")
 * counts none, and the shelves leave it out (GitHub #33).
 */
export function withoutRemoved<T extends { id: number; file_count: number }>(title: T): T {
  const own = files.filter((f) => f.titleId === title.id);
  if (own.length === 0 || !own.some((f) => mockRemoved.has(f.id))) return title;
  return { ...title, file_count: own.filter((f) => !mockRemoved.has(f.id)).length };
}

export function videoItem(v: (typeof mockVideos)[number]) {
  const row = playback.get(v.id);
  return {
    id: v.id,
    path: `${v.dir}/${v.name}`,
    parent_dir: v.dir,
    file_name: v.name,
    // Noon, so the day is the same in every time zone a test runs in.
    modified_at: 1_699_963_200,
    position_secs: row?.position ?? 0,
    duration_secs: row?.duration ?? null,
    completed: row?.completed ?? false,
    frame: null,
  };
}

export function adjacentVideo(fileId: number, forward: boolean): EpisodeRef | null {
  const here = mockVideos.find((v) => v.id === fileId);
  if (!here) return null;
  const folder = mockVideos
    .filter((v) => v.dir === here.dir)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const index = folder.findIndex((v) => v.id === fileId) + (forward ? 1 : -1);
  const next = folder[index];
  return next
    ? {
        file_id: next.id,
        path: `${next.dir}/${next.name}`,
        season: 0,
        episode: index + 1,
        name: next.name,
        title: next.dir.split('/').pop() ?? next.dir,
        video: true,
      }
    : null;
}

export function adjacent(fileId: number, forward: boolean): EpisodeRef | null {
  if (fileId > 9000) return adjacentVideo(fileId, forward);
  const file = fileById(fileId);
  if (!file || file.season === null) return null;
  const list = episodesOf(file.titleId);
  const index = list.findIndex((f) => f.id === fileId);
  const next = list[index + (forward ? 1 : -1)];
  return next ? episodeRef(next) : null;
}

/** Same rule as `is_complete` in playback.rs: 94%, or inside known credits. */
export function saveProgress(
  fileId: number,
  position: number,
  duration: number | null,
  creditsStart: number | null
): null {
  const inCredits =
    duration !== null &&
    creditsStart !== null &&
    creditsStart >= duration * 0.5 &&
    creditsStart < duration &&
    position >= creditsStart;
  const completed = duration !== null && duration > 0 && (position / duration >= 0.94 || inCredits);
  // As playback.rs `store_progress`: a finished play is no resume point, and
  // watched stays watched through a re-watch.
  playback.set(fileId, {
    position: completed ? 0 : position,
    duration,
    completed: completed || playback.get(fileId)?.completed === true,
    updated: ++live.clock,
  });
  return null;
}

export function continueWatching(): ContinueItem[] {
  const item = (file: FixtureFile, nextUp: boolean, updated: number): ContinueItem => {
    const row = playback.get(file.id);
    return {
      file_id: file.id,
      path: file.path,
      title_id: file.titleId,
      title: titleById(file.titleId)?.title ?? '',
      kind: titleById(file.titleId)?.kind ?? 'movie',
      season: file.season,
      episode: file.episode,
      episode_name: file.episode === null ? null : `Episode ${file.episode}`,
      position_secs: nextUp ? 0 : (row?.position ?? 0),
      duration_secs: nextUp ? null : (row?.duration ?? null),
      fraction: nextUp ? null : (row?.fraction ?? null),
      image_url: null,
      image_path: null,
      updated_at: updated,
      is_next_up: nextUp,
    };
  };

  const items: ContinueItem[] = [];
  const seen = new Set<number>();
  const byRecent = [...playback.entries()].sort((a, b) => b[1].updated - a[1].updated);

  // 1. Part-watched files (a Trakt share counts), one card per show.
  for (const [fileId, row] of byRecent) {
    const file = fileById(fileId);
    if (!file || mockRemoved.has(fileId) || row.completed || seen.has(file.titleId)) continue;
    if (row.position < 30 && row.fraction == null) continue;
    seen.add(file.titleId);
    items.push(item(file, false, row.updated));
  }
  // 2. The episode after the furthest one watched (playback.rs
  // `last_watched_per_series`), ordered by the show's latest activity.
  const after = (f: FixtureFile, than: FixtureFile) =>
    f.season! > than.season! || (f.season === than.season && f.episode! > than.episode!);
  const furthest = new Map<number, { file: FixtureFile; updated: number }>();
  for (const [fileId, row] of byRecent) {
    const file = fileById(fileId);
    if (!file || mockRemoved.has(fileId) || !row.completed || file.season === null) continue;
    const was = furthest.get(file.titleId);
    furthest.set(file.titleId, {
      file: !was || after(file, was.file) ? file : was.file,
      updated: Math.max(row.updated, was?.updated ?? 0),
    });
  }
  for (const [titleId, last] of furthest) {
    if (seen.has(titleId)) continue;
    const next = episodesOf(titleId).find(
      (f) => !mockRemoved.has(f.id) && after(f, last.file) && !playback.get(f.id)?.completed
    );
    if (!next) continue;
    seen.add(titleId);
    items.push(item(next, true, last.updated));
  }
  return items
    .filter(
      (item) => !(dismissed.has(item.title_id) && item.updated_at <= dismissed.get(item.title_id)!)
    )
    .sort((a, b) => b.updated_at - a.updated_at);
}

export function titleDetail(titleId: number): TitleDetail {
  const title = titleById(titleId);
  if (!title) throw new Error(`no title ${titleId}`);
  const episodes: Episode[] = episodesOf(titleId).map((f) => ({
    id: f.id * 10,
    season: f.season!,
    episode: f.episode!,
    name: `Episode ${f.episode}`,
    overview: 'A fixture episode.',
    air_date: null,
    runtime_mins: Math.round(f.duration / 60),
    still_url: null,
    still_path: null,
    file_path: f.path,
    file_id: f.id,
    watched: playback.get(f.id)?.completed ?? false,
    position_secs: playback.get(f.id)?.position ?? null,
    duration_secs: playback.get(f.id)?.duration ?? null,
  }));
  for (const gap of MISSING.filter((m) => m.titleId === titleId)) {
    episodes.push({
      id: 9000 + gap.season * 100 + gap.episode,
      season: gap.season,
      episode: gap.episode,
      name: gap.name,
      overview: 'Listed by the provider, not in the library.',
      air_date: null,
      runtime_mins: 20,
      still_url: null,
      still_path: null,
      file_path: null,
      file_id: null,
      watched: false,
      position_secs: null,
      duration_secs: null,
    });
  }
  const movie =
    title.kind === 'movie'
      ? files.find((f) => f.titleId === titleId && !mockRemoved.has(f.id))
      : undefined;
  return {
    title: withWatchState(title),
    episodes,
    cast: castOf(titleId),
    studios: STUDIOS[titleId] ?? [],
    movie_path: movie?.path ?? null,
    movie_file_id: movie?.id ?? null,
    movie_watched: movie ? (playback.get(movie.id)?.completed ?? false) : false,
    about: aboutOf(titleId),
  };
}

// ---- events ---------------------------------------------------------------

/**
 * Event delivery, done here rather than by `mockIPC`'s `shouldMockEvents`.
 *
 * Tauri's own mock never removes a listener: `unlisten` sends `eventId`, and
 * the mock's removal looks for `id` (@tauri-apps/api 2.11, mocks.js). Every
 * listener ever registered therefore kept receiving events, each delivery to a
 * callback the page had already discarded printed "Couldn't find callback id",
 * and a test counting listeners or those warnings was measuring the mock.
 */
export const eventListeners = new Map<string, number[]>();

export type Internals = { runCallback: (id: number, data: unknown) => void };

export function listen(event: string, handler: number): number {
  const list = eventListeners.get(event) ?? [];
  list.push(handler);
  eventListeners.set(event, list);
  return handler;
}

export function unlisten(event: string, id: number): null {
  const list = eventListeners.get(event) ?? [];
  eventListeners.set(
    event,
    list.filter((handler) => handler !== id)
  );
  return null;
}

export function emitEvent(event: string, payload: unknown): null {
  const internals = (window as unknown as { __TAURI_INTERNALS__: Internals }).__TAURI_INTERNALS__;
  for (const handler of [...(eventListeners.get(event) ?? [])]) {
    internals.runCallback(handler, { event, id: handler, payload });
  }
  return null;
}

/** How many listeners each event has — for checking that nothing leaks. */
export function listenerCounts(): Record<string, number> {
  return Object.fromEntries([...eventListeners].map(([event, list]) => [event, list.length]));
}

// ---- switches for a check -------------------------------------------------

/**
 * Read once at load from `localStorage`, so they survive the reload a check
 * needs: `kinemaMockSlowMs` delays the library read (a real first read is not
 * instant), `kinemaMockEmpty` presents an empty library (a first run) until a
 * folder is added and scanned,
 * `kinemaMockSlowDetect` makes the scan's detection pass take 20 seconds,
 * `kinemaMockSystem=linux` answers `capabilities` and the equipment check as
 * the Linux build does on a typical desktop (the check, direct sound, sleep
 * and shut down, but no screen switching), `kinemaMockSystem=android` as the
 * Android build does (no window, none of the equipment features, and the
 * fake Media3 plays instead of the fake mpv, which is not there to ask),
 * `kinemaMockNoPower=1` is a system
 * that will not sleep or shut down from Skrin, `kinemaMockScreenHdr=on`
 * reports the screen in HDR (for the output check; the picture itself is the
 * fake mpv's `extra`), `kinemaMockSkiptro=1` has Skiptro's database on this PC,
 * and `kinemaMockScanErrors`, a JSON list of strings, is what the scan reports
 * as its problems. `kinemaMockTitles=N` adds N more films to the library, for
 * checking how the shelves and search behave on a big one.
 */
/** The videos in the folder an outside video is played from. */
export const LOOSE_FOLDER = [
  'D:\\Videos\\Beach.mkv',
  'D:\\Videos\\Holiday 2019.mkv',
  'D:\\Videos\\Holiday 2020.mkv',
];

/** Folders added from Library → Folders, after the fixture's own. */
export const addedRoots: {
  id: number;
  path: string;
  kind: string;
  name: string | null;
  file_count: number;
}[] = [];

/** The video "started for" has been taken (opened_at_launch). */
/** One path, however it is written, as library.rs `comparable_here`. */
export const samePlace = (a: string, b: string) =>
  a === b || typedAddress(a).toLowerCase() === typedAddress(b).toLowerCase();

/**
 * `kinemaMockDrive=asleep`: the films' drive does not answer until a test calls
 * `window.__wakeDrive()`. As files.rs `within`: a second look at a path that is
 * already being looked at is told at once that it does not.
 */
let drive = Promise.resolve();
if (flag('kinemaMockDrive') === 'asleep') {
  drive = new Promise((wake) => {
    (window as unknown as { __wakeDrive?: () => void }).__wakeDrive = wake;
  });
}
const looking = new Set<string>();
export async function driveAnswers(path: string): Promise<boolean> {
  if (looking.has(path)) return false;
  looking.add(path);
  await drive;
  looking.delete(path);
  return true;
}

/** Resume points of videos outside the library, by path. */
export const looseProgress = new PerProfile<
  string,
  { position: number; duration: number | null }
>();
/** Seek preview pictures "kept" (Settings → Advanced → Storage). */

/** The whole-library preview job's switch; it "makes" a file a second while on. */
export function mockPreviewJobStatus() {
  const total = 12;
  if (!live.mockPreviewJobOn) {
    // Off keeps what was made, as the files on disk do.
    return { enabled: false, state: 'off', done: live.mockPreviewJobDone, total, unreachable: 0 };
  }
  if (!live.mockPreviewJobFrom) live.mockPreviewJobFrom = Date.now();
  const done = Math.min(
    total,
    Math.max(live.mockPreviewJobDone, 1 + Math.floor((Date.now() - live.mockPreviewJobFrom) / 1000))
  );
  live.mockPreviewJobDone = done;
  return {
    enabled: true,
    state: done >= total ? 'finished' : 'running',
    done,
    total,
    unreachable: 0,
  };
}

/** A seek preview picture: a drawn frame saying its second (seek_preview.rs). */
export async function mockSeekPreview(secs: number): Promise<ArrayBuffer> {
  const at = Number.isFinite(secs) && secs > 0 ? Math.round(secs / 10) * 10 : 0;
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const g = canvas.getContext('2d');
  if (!g) return new ArrayBuffer(0);
  g.fillStyle = `hsl(${(at / 10) % 360} 40% 30%)`;
  g.fillRect(0, 0, 320, 180);
  g.fillStyle = '#fff';
  g.font = '28px sans-serif';
  g.fillText(`${at} s`, 20, 100);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  return blob ? blob.arrayBuffer() : new ArrayBuffer(0);
}

export function flag(name: string): string | null {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}
/**
 * Answers a flow holds back and gives when it wants, instead of a time that a
 * busy machine breaks. `kinemaMockHold` names the kinds (`file,watch`);
 * `window.__held` says how many wait and answers them.
 */
const waitingFor: { kind: string; answer: () => void }[] = [];
export function held(kind: string): Promise<void> | void {
  if (!flag('kinemaMockHold')?.split(',').includes(kind)) return;
  (window as unknown as { __held: unknown }).__held = {
    count: (k: string) => waitingFor.filter((w) => w.kind === k).length,
    answer: (k: string) => {
      const now = waitingFor.filter((w) => w.kind === k);
      waitingFor.splice(0, waitingFor.length, ...waitingFor.filter((w) => w.kind !== k));
      now.forEach((w) => w.answer());
    },
  };
  return new Promise((answer) => waitingFor.push({ kind, answer }));
}
export const SLOW_MS = Number(flag('kinemaMockSlowMs') ?? 0) || 0;
export const EMPTY = flag('kinemaMockEmpty') === '1';
export const EXTRA_TITLES = Math.min(5000, Number(flag('kinemaMockTitles') ?? 0) || 0);

/** `kinemaMockTitles`: films with nothing but a name, listed and nothing more. */
export const extraTitles: StoredTitle[] = Array.from({ length: EXTRA_TITLES }, (_, i) => ({
  ...titles[1],
  id: 10_000 + i,
  // `kinemaMockLetters=1`: their names spread over the alphabet.
  title: `${flag('kinemaMockLetters') === '1' ? `${String.fromCharCode(65 + (i % 26))} ` : ''}Extra Film ${i + 1}`,
  year: 1950 + (i % 70),
  // `kinemaMockGrowing=1`: the newest of all, as a title just named is.
  added_at: (flag('kinemaMockGrowing') === '1' ? 1_000_000_000 : 100) + i,
  genres: null,
  poster_url: null,
  // `kinemaMockSmallCopies=1`: each with a kept poster, asked of `thumb.localhost`,
  // where the test answers (e2e/picture-turns.e2e.ts).
  poster_path: flag('kinemaMockSmallCopies') === '1' ? `/data/artwork/extra-${i}.jpg` : null,
}));

/**
 * `kinemaMockPeople=1`: two films from TMDB in one collection, with credits,
 * an actor they share with Example Show — the title page's credits line,
 * collection row and cast, and an actor's page.
 */
export const PEOPLE = flag('kinemaMockPeople') === '1';
export const PART_ONE_ID = 21;
export const PART_TWO_ID = 22;
export const ABOUT_NONE: About = {
  directors: [],
  writers: [],
  collection_name: null,
  collection: [],
  show_status: null,
  next_air_date: null,
  next_air_season: null,
  next_air_episode: null,
  certifications: null,
  similar: [],
  season_posters: [],
};
/** What TMDB's detail request said, per title. `similar_ids`: library titles it recommends. */
export const ABOUT: Record<
  number,
  Partial<About> & { collection_id?: string; similar_ids?: number[] }
> = PEOPLE
  ? {
      [SERIES_ID]: {
        directors: ['Ida Creator'],
        show_status: 'Ended',
        certifications: 'GB=15	US=TV-MA',
        season_posters: [
          { season: 1, poster_url: 'https://image.example.test/s1.jpg', poster_path: null },
        ],
      },
      [PART_ONE_ID]: {
        directors: ['Dee Rector'],
        writers: ['Wren Writer', 'Ira Author'],
        collection_id: '900',
        collection_name: 'Example Collection',
        certifications: 'US=PG-13	DK=15',
      },
      [PART_TWO_ID]: {
        directors: ['Dee Rector'],
        collection_id: '900',
        collection_name: 'Example Collection',
        certifications: 'DK=15',
        similar_ids: [SERIES_ID, PART_ONE_ID],
      },
    }
  : {};
if (PEOPLE) {
  for (const [id, name, year] of [
    [PART_ONE_ID, 'Example Part One', 2011],
    [PART_TWO_ID, 'Example Part Two', 2014],
  ] as const) {
    titles.push({
      ...titles[1],
      id,
      provider: 'tmdb',
      title: name,
      year,
      added_at: 3 + id,
      certification: 'PG-13',
    });
    files.push({
      id: id * 10,
      titleId: id,
      path: `C:\\fixture\\${name} (${year})\\${name.replace(/ /g, '.')}.${year}.1080p.mkv`,
      season: null,
      episode: null,
      duration: 5400,
      markers: null,
    });
  }
}

/** The billed cast with TMDB's ids, per title: Pat Fixture is in three; Sam has none (known by name only, as from Wikidata) and a long role, so the faces' line is tested. */
export const PEOPLE_CAST: Record<number, [string, string, string][]> = PEOPLE
  ? {
      [SERIES_ID]: [
        ['501', 'Pat Fixture', 'The host'],
        ['', 'Sam Example', 'A guest who comes back in every season'],
      ],
      [PART_ONE_ID]: [
        ['501', 'Pat Fixture', 'The hero'],
        ['503', 'Lee Mock', 'The rival'],
      ],
      [PART_TWO_ID]: [['501', 'Pat Fixture', 'The hero']],
    }
  : {};

export function castOf(titleId: number): CastMember[] {
  return (PEOPLE_CAST[titleId] ?? []).map(([person_id, name, character]) => ({
    person_id: person_id || null,
    name,
    character,
    profile_url: null,
    profile_path: null,
  }));
}

/** get_person (people.rs): what the stored cast knows; "TMDB" adds a biography. */
export const fetchedPeople = new Set<string>();
export function personOf(personId: string) {
  const held = titles.filter((t) => PEOPLE_CAST[t.id]?.some(([id]) => id === personId));
  if (held.length === 0) return null;
  const name = PEOPLE_CAST[held[0].id].find(([id]) => id === personId)![1];
  const fetched = fetchedPeople.has(personId);
  return {
    person_id: personId,
    name,
    biography: fetched ? `${name} is a fixture actor.` : null,
    profile_url: null,
    profile_path: null,
    imdb_id: fetched ? 'nm0000001' : null,
    fresh: fetched,
    title_ids: [...held].sort((a, b) => (b.year ?? 0) - (a.year ?? 0)).map((t) => t.id),
  };
}

/**
 * Posters (posters.rs) for Example Part Two: TMDB's as fetched and a picture
 * beside its file; a choice is kept by title and put back after a refresh.
 */
/**
 * `kinemaMockTmdb=1`: TMDB knows one show, Example Saga, with Specials and
 * two seasons, so Needs attention's search, link and `Link as…` run without
 * a network (e2e/files-and-title.e2e.ts).
 */
export function mockTmdb(url: string): unknown {
  const show = {
    id: 3,
    name: 'Example Saga',
    first_air_date: '2019-03-01',
    overview: 'A fixture series.',
  };
  if (url.includes('/search/tv')) return { results: [show] };
  // Needs attention's covers: two films it could be.
  if (url.includes('/search/movie'))
    return {
      results: titles
        .filter((t) => t.kind === 'movie')
        .slice(0, 2)
        .map((t) => ({
          id: t.id,
          title: t.title,
          release_date: t.year ? `${t.year}-01-01` : '',
          overview: t.overview,
        })),
    };
  const own = /\/3\/(?:tv|movie)\/(\d+)\?/.exec(url);
  if (own && Number(own[1]) !== SAGA_ID) return mockTmdbDetail(Number(own[1]));
  const season = (n: number, names: string[]) => ({
    episodes: names.map((name, i) => ({ season_number: n, episode_number: i + 1, name })),
  });
  return {
    ...show,
    seasons: [{ season_number: 0 }, { season_number: 1 }, { season_number: 2 }],
    'season/0': season(0, ['The First Special', 'The Second Special']),
    'season/1': season(1, ['Saga One', 'Saga Two']),
    'season/2': season(2, ['Saga Three', 'Saga Four', 'Saga Five', 'Saga Six']),
  };
}
/**
 * The details language (detailsLanguage.ts): a fixture title's TMDB detail,
 * in English with TMDB's translations alongside. Example Show has a Polish
 * title and description; the others have none, so they keep their English.
 * The English is what the fixture started with, kept apart from what a save
 * writes over it.
 */
export const mockEnglish = new Map<number, { title: string; overview: string | null }>();
export const MOCK_TRANSLATIONS: Record<number, { title: string; overview: string }> = {
  1: { title: 'Przykładowy serial', overview: 'Serial testowy: pięć odcinków.' },
};
export function mockTmdbDetail(id: number): unknown {
  const t = [...titles, ...extraTitles].find((x) => x.id === id);
  if (!t) return { id };
  if (!mockEnglish.has(id)) mockEnglish.set(id, { title: t.title, overview: t.overview });
  const english = mockEnglish.get(id) as { title: string; overview: string | null };
  const pl = MOCK_TRANSLATIONS[id];
  const field = t.kind === 'series' ? 'name' : 'title';
  return {
    id,
    [field]: english.title,
    overview: english.overview ?? '',
    genres: [],
    vote_average: t.rating ?? 0,
    poster_path: null,
    backdrop_path: null,
    seasons: [],
    translations: {
      translations: pl
        ? [
            {
              iso_639_1: 'pl',
              iso_3166_1: 'PL',
              data: { [field]: pl.title, overview: pl.overview },
            },
          ]
        : [],
    },
  };
}
/** The language each fixture title was last saved in; none is English. */
export const mockDetailsLanguage = new Map<number, string>();

export const FETCHED_POSTER = 'https://image.tmdb.org/t/p/original/first.jpg';
export const LOCAL_POSTER = 'C:\\fixture\\Example Part Two (2014)\\poster.jpg';
export const posterChoice = new Map<number, string>();
export function posterOptions(titleId: number) {
  const title = titleById(titleId);
  return {
    kind: title?.kind ?? 'movie',
    tmdb_id: title?.provider === 'tmdb' ? String(titleId) : null,
    poster_url: posterChoice.get(titleId) || (titleId === PART_TWO_ID ? FETCHED_POSTER : null),
    local_path: titleId === PART_TWO_ID ? LOCAL_POSTER : null,
    chosen: posterChoice.get(titleId) ?? null,
  };
}
/** What the title shows, as TITLE_SELECT has it: 'local' for the picture beside the file. */
export function posterOf(titleId: number): string | null {
  const o = posterOptions(titleId);
  if (o.chosen) return o.chosen;
  return o.local_path ? 'local' : o.poster_url;
}

export function aboutOf(titleId: number): About {
  const about = ABOUT[titleId];
  if (!about) return ABOUT_NONE;
  const { collection_id: collectionId, similar_ids: similarIds, ...rest } = about;
  const similar = (similarIds ?? [])
    .map((id) => titles.find((t) => t.id === id))
    .filter((t): t is Title => Boolean(t))
    .map(withWatchState);
  const collection = collectionId
    ? titles
        .filter((t) => ABOUT[t.id]?.collection_id === collectionId)
        .sort((a, b) => (a.year ?? 0) - (b.year ?? 0))
        .map(withWatchState)
    : [];
  return { ...ABOUT_NONE, ...rest, collection, similar };
}

export const SLOW_DETECT = flag('kinemaMockSlowDetect') === '1';
export const ON_LINUX = flag('kinemaMockSystem') === 'linux';
export const ON_ANDROID = flag('kinemaMockSystem') === 'android';
export const SCREEN_HDR = flag('kinemaMockScreenHdr') === 'on';
export const NO_POWER = flag('kinemaMockNoPower') === '1';
/** `kinemaMockSkiptro=1`: Skiptro's database is on this PC. */
export const SKIPTRO = flag('kinemaMockSkiptro') === '1';
/**
 * `kinemaMockNoAccountApps=1`: built without SIMKL's and Trakt's apps and
 * without an OpenSubtitles key, as every build but a release is — so the
 * setup pages for watch history and subtitles have nothing to press.
 */
export const NO_ACCOUNT_APPS = flag('kinemaMockNoAccountApps') === '1';

/** What a stand-in import of watched history reports (import_watched.rs). */
export const IMPORT_REPORT = {
  read: 3,
  watched: 1,
  resume: 1,
  kept: 0,
  not_in_library: ['Some Film Not Here (1999)'],
  unclear: [],
  queued: 0,
  undated: 1,
};
/**
 * `kinemaMockSlowFfmpeg=1`: the ffmpeg check takes three seconds, as on a
 * computer busy with something else — longer than a setup page waits for its
 * first question.
 */
export const SLOW_FFMPEG = flag('kinemaMockSlowFfmpeg') === '1';
/**
 * Which ffmpeg the mock finds. None by default, so Home's notice and
 * Settings' warning stay in the checks; `kinemaMockFfmpegFound=1`: the one
 * that comes with Skrin; `=path`: a person's own, found by its path.
 */
export const MOCK_OWN_FFMPEG = 'C:\\Users\\you\\AppData\\Local\\Skrin\\ffmpeg.exe';
export const MOCK_FFMPEG_PATH = 'C:\\tools\\ffmpeg\\bin\\ffmpeg.exe';
/** Under `kinemaMockEmpty`: whether a folder has been added, then scanned,
 * and which (the picker's, or the one chosen in Skrin's own browser). */
export const emptyLibrary = { hasRoot: !EMPTY, scanned: false, path: 'C:\\fixture' };
/** The mock's own library folder's kind, which Settings can change (GitHub #26). */
export const mockRootKind: { kind: 'movies' | 'tv' | 'videos' } = { kind: 'tv' };

/**
 * Android's drives for Skrin's own folder browser (`kinemaMockSystem=android`):
 * a USB drive with films and a show, and the device's own storage. Android's
 * permission is not yet given, and is given when asked for, unless
 * `kinemaMockStorageRefused=1`; All files access is off until allowed.
 */
export const STORAGE_REFUSED = flag('kinemaMockStorageRefused') === '1';
export const storage = { read: 'prompt', allFiles: 'off', asked: 0 };
export const mockDrives: Record<
  string,
  { folders: string[]; videos: number; files?: string[]; subtitles?: string[] }
> = {
  // A desktop's drives, for Library → Folders (places.rs folder_places): the
  // fixture's own folder, a loose folder of videos, and one not in the library.
  'C:\\': { folders: ['fixture', 'Subtitles', 'Users'], videos: 0, files: [] },
  // Subtitle files to open by hand; `broken.srt` is one mpv cannot read.
  'C:\\Subtitles': { folders: [], videos: 0, files: [], subtitles: ['broken.srt', 'other.fr.srt'] },
  'C:\\Users': { folders: [], videos: 0, files: [] },
  'C:\\Users\\me\\Videos': { folders: ['Phone'], videos: 2, files: ['Birthday.mp4', 'Garden.mov'] },
  'C:\\Users\\me\\Videos\\Phone': { folders: [], videos: 0, files: [] },
  'C:\\fixture': { folders: ['Example Show'], videos: 0, files: [] },
  'C:\\fixture\\Example Show': { folders: ['Season 1'], videos: 0, files: [] },
  'C:\\fixture\\Example Show\\Season 1': {
    folders: [],
    videos: 5,
    files: [1, 2, 3, 4, 5].map((e) => `Example.Show.S01E0${e}.mkv`),
    subtitles: ['Example.Show.S01E01.nl.srt', 'words.fi.srt'],
  },
  'D:\\': { folders: ['Concerts', 'Videos'], videos: 0, files: [] },
  'D:\\Videos': {
    folders: [],
    videos: 3,
    files: ['Beach.mkv', 'Holiday 2019.mkv', 'Holiday 2020.mkv'],
  },
  'D:\\Concerts': { folders: [], videos: 2, files: ['Live 2019.mkv', 'Live 2021.mkv'] },
  // A share typed as an address, read with Windows' own sign-in.
  '\\\\nas\\films': { folders: ['A film (2001)'], videos: 0, files: [] },
  '\\\\nas\\films\\A film (2001)': { folders: [], videos: 1, files: ['A film (2001).mkv'] },
  '/storage/1A2B-3C4D': { folders: ['Films', 'Photos', 'TV'], videos: 0 },
  '/storage/1A2B-3C4D/Films': { folders: ['A film (2001)', 'Another film (2003)'], videos: 0 },
  '/storage/1A2B-3C4D/Films/A film (2001)': { folders: [], videos: 1 },
  '/storage/1A2B-3C4D/Films/Another film (2003)': { folders: [], videos: 1 },
  '/storage/1A2B-3C4D/Photos': { folders: [], videos: 0 },
  '/storage/1A2B-3C4D/TV': { folders: ['Example Show'], videos: 0 },
  '/storage/1A2B-3C4D/TV/Example Show': { folders: ['Season 1'], videos: 0 },
  '/storage/1A2B-3C4D/TV/Example Show/Season 1': { folders: [], videos: 3 },
  '/storage/emulated/0': { folders: ['Download', 'Movies'], videos: 0 },
  '/storage/emulated/0/Download': { folders: [], videos: 0 },
  '/storage/emulated/0/Movies': { folders: [], videos: 0 },
  // The mock NAS's shares (netshare.rs).
  'smb://nas/films': { folders: ['A film (2001)', 'Another film (2003)'], videos: 0 },
  'smb://nas/films/A film (2001)': { folders: [], videos: 1 },
  'smb://nas/films/Another film (2003)': { folders: [], videos: 1 },
  'smb://nas/tv': { folders: ['Example Show'], videos: 0 },
  'smb://nas/tv/Example Show': { folders: ['Season 1'], videos: 0 },
  'smb://nas/tv/Example Show/Season 1': { folders: [], videos: 3 },
};
/**
 * Network sign-ins kept for shares Skrin opens itself (share_logins.rs).
 * `kinemaMockShareLogin=1` starts with one; the server `nas` accepts the
 * password `secret`, any other server is not there.
 */
export const shareLogins: { server: string; user: string }[] =
  flag('kinemaMockShareLogin') === '1' ? [{ server: 'nas', user: 'films' }] : [];
/**
 * Android has no mpv: its plugin is not in the build, and every call to it
 * fails as a missing plugin does — so a check sees each one that still runs
 * there. Null elsewhere, where the fake mpv answers.
 */
export const mpvOnly =
  (handler: Handler): Handler =>
  (args) => {
    if (ON_ANDROID) throw new Error('plugin libmpv not found');
    return handler(args);
  };
/** Who listened for the system's Back button (`plugin:app|register_listener`). */
export const backListeners: string[] = [];
/** Addresses handed to the system's browser, in order. */
export const openedLinks: string[] = [];
/** The screen's switches and restores, in order (`switch_screen`, `restore_screen`). */
export const screenLog: string[] = [];
/**
 * `kinemaMockReview` pretends that many videos wait in the review queue.
 * Read at each count, so a test can match them "by hand" part-way through.
 */
export const reviewCount = (): number =>
  worthItems().length +
  (flag('kinemaMockReview') === 'items'
    ? reviewItems().length
    : Number(flag('kinemaMockReview') ?? 0) || 0);
export const mockNfo = (kind: string) => {
  const title = flag('kinemaMockNfo');
  const ids = { tmdb: null, imdb: null, tvdb: null };
  return title
    ? {
        kind,
        title,
        plot: null,
        year: 1999,
        season: null,
        episode: null,
        ids,
        source: 'D:/movie.nfo',
      }
    : null;
};

/** Review items kept as titles of their own (`add_without_match`). */
export const keptLocally = new Set<number>();
export const reviewItems = () =>
  REVIEW_ITEMS.filter((f) => !keptLocally.has(f.id)).map((f) =>
    // `kinemaMockReviewSeasonless=1`: the two episodes' names have no season,
    // and the show's list cannot say which they are (lifecycle/counting.rs).
    // `=episode`: they have the season and no number instead.
    flag('kinemaMockReviewSeasonless') === 'episode' && f.parsed_episode !== null
      ? {
          ...f,
          parsed_episode: null,
          file_name: `Sample Series - ${f.parsed_episode === 3 ? 'The Tide' : 'The Wall'}.mkv`,
          match_reason: 'episode not known: the name has no episode number, and is not the exact name of one episode of the season',
        }
      :
    flag('kinemaMockReviewSeasonless') === '1' && f.parsed_episode !== null
      ? {
          ...f,
          parsed_season: null,
          file_name: `Sample Series - 0${f.parsed_episode}.mkv`,
          match_reason: 'season not known: “Example Saga” has no episode 60 in its list',
        }
      :
    // `kinemaMockReviewStack=1`: the queue's two episodes are S02E01-02, which
    // Example Saga already has from a differently named folder (#14).
    flag('kinemaMockReviewStack') === '1' && f.parsed_episode !== null
      ? {
          ...f,
          parsed_episode: f.parsed_episode - 2,
          file_name: f.file_name.replace(/E0(\d)/, (_, d) => `E0${Number(d) - 2}`),
        }
      : f
  );
/** local_title.rs, in memory: the title row and its files, as the scan would have them. */
export function addWithoutMatch(
  fileIds: number[],
  isSeries: boolean,
  name: string,
  year: number | null
) {
  if (!name.trim()) throw new Error('A title needs a name.');
  const id = 20_000 + Math.min(...fileIds);
  titles.push({
    ...titles[1],
    id,
    kind: isSeries ? 'series' : 'movie',
    provider: 'local',
    title: name.trim(),
    year,
    overview: null,
    genres: null,
    certification: null,
    imdb_rating: null,
    imdb_votes: null,
    tomatometer: null,
    rating: null,
    runtime_mins: null,
    poster_url: null,
    poster_path: null,
    backdrop_url: null,
    backdrop_path: null,
    logo_url: null,
    logo_path: null,
    file_count: fileIds.length,
    added_at: 1000,
  });
  for (const item of REVIEW_ITEMS.filter((f) => fileIds.includes(f.id))) {
    keptLocally.add(item.id);
    files.push({
      id: item.id,
      titleId: id,
      path: item.path,
      season: isSeries ? item.parsed_season : null,
      episode: isSeries ? item.parsed_episode : null,
      duration: 1500,
      markers: null,
    });
  }
  return id;
}
/** Back to the review queue, and the title gone (local_title.rs `release`). */
export function releaseLocal(titleId: number): number {
  const at = titles.findIndex((t) => t.id === titleId && t.provider === 'local');
  if (at < 0) throw new Error('Only a title added without a match can be sent back.');
  titles.splice(at, 1);
  let n = 0;
  for (let i = files.length - 1; i >= 0; i--) {
    if (files[i].titleId !== titleId) continue;
    keptLocally.delete(files[i].id);
    files.splice(i, 1);
    n++;
  }
  return n;
}
/** The last link made, for a test to read (`window.__kinemaLastMatch`). */
if (typeof window !== 'undefined') {
  Object.defineProperty(window, '__kinemaLastMatch', {
    get: () => live.mockLastMatch,
    configurable: true,
  });
}
/** placing.rs in memory: what each placed file's name said. */
export const placedFrom = new Map<number, { season: number | null; episode: number | null }>();
export function placeMock(id: number, season: number | null, episode: number | null) {
  const f = files.find((x) => x.id === id);
  if (!f) return;
  if (!placedFrom.has(id)) placedFrom.set(id, { season: f.season, episode: f.episode });
  f.season = season;
  f.episode = episode;
  const was = placedFrom.get(id);
  if (was && was.season === season && was.episode === episode) placedFrom.delete(id);
}
export function unplaceMock(id: number): boolean {
  const f = files.find((x) => x.id === id);
  const was = placedFrom.get(id);
  if (!f || !was) return false;
  f.season = was.season;
  f.episode = was.episode;
  placedFrom.delete(id);
  return true;
}
export function titleFilesMock(titleId: number) {
  return files
    .filter((f) => f.titleId === titleId)
    .map((f) => {
      const was = placedFrom.get(f.id);
      const cut = f.path.lastIndexOf('\\');
      return {
        file_id: f.id,
        path: f.path,
        parent_dir: f.path.slice(0, cut),
        file_name: f.path.slice(cut + 1),
        root_path: 'C:\\fixture',
        missing: false,
        season: f.season,
        episode: f.episode,
        episode_last: null,
        name_season: was ? was.season : f.season,
        name_episode: was ? was.episode : f.episode,
        name_episode_last: null,
        placed: Boolean(was),
        parsed_title: titleById(f.titleId)?.title ?? null,
      };
    })
    .sort(
      (a, b) =>
        a.parent_dir.localeCompare(b.parent_dir) ||
        (a.season ?? 0) - (b.season ?? 0) ||
        (a.episode ?? 0) - (b.episode ?? 0)
    );
}

/**
 * `kinemaMockReview=items`: three plausible files wait in the queue, and
 * `list_needs_review` lists them (the navigation checker opens one). Only that
 * call: `list_unmatched` stays empty, since the scan's matching pass reads it.
 */
export const REVIEW_ITEMS = (
  [
    ['Fixture.Movie.1999.1080p.mkv', 'Fixture Movie', 1999, null, null, 'movie'],
    ['Sample Series S02E03 720p.mkv', 'Sample Series', null, 2, 3, 'episode'],
    ['Sample Series S02E04 720p.mkv', 'Sample Series', null, 2, 4, 'episode'],
  ] as const
).map(([name, title, year, season, episode, kind], i) => ({
  id: 9001 + i,
  path: `C:\\fixture\\unsorted\\${name}`,
  parent_dir: 'C:\\fixture\\unsorted',
  file_name: name,
  size_bytes: 1_500_000_000,
  missing: false,
  match_status: 'unmatched',
  parsed_title: title,
  parsed_year: year,
  parsed_season: season,
  parsed_episode: episode,
  parsed_kind: kind,
  parsed_from: 'filename',
  title_id: null,
  match_confidence: null,
  match_reason: 'Several close matches, none clearly best',
  matched_title: null,
  episode_name: null,
}));
/**
 * `kinemaMockWorth=1`: Worth a look (worth_a_look.rs) lists two parts of a
 * trilogy the old rules linked to the first film, and a tie with no year.
 * "Keep as it is" and a link take an entry off, as the backend does.
 * `kinemaMockWorth=show`: three episodes of one show, each linked to a title of
 * its own name.
 */
export const WORTH_ITEMS = [
  [
    9101,
    'Back to the Future Part II.mkv',
    501,
    'Back to the Future',
    1985,
    'movie',
    { kind: 'title', was: 'Back to the Future', now: 'Back to the Future Part 2' },
  ],
  [
    9102,
    'Back to the Future Part III.mkv',
    501,
    'Back to the Future',
    1985,
    'movie',
    { kind: 'title', was: 'Back to the Future', now: 'Back to the Future Part 3' },
  ],
  [9103, 'Dune.mkv', 502, 'Dune', 2021, 'movie', { kind: 'tie' }],
] as const;
const WORTH_SHOW = ['Two Bells', 'Fog', 'The Quiet Harbour'].map((name, i) => ({
  file_id: 9111 + i,
  path: `C:\\fixture\\tv\\Lantern Road\\Season 1\\S01E0${i + 1} - ${name}.mkv`,
  file_name: `S01E0${i + 1} - ${name}.mkv`,
  title_id: 511 + i,
  title: name,
  year: 2001 + i,
  kind: 'series',
  why: JSON.stringify({ kind: 'title', was: name, now: 'Lantern Road', show: 'Lantern Road' }),
}));
export const worthDecided = new Set<number>();
export const worthItems = () =>
  flag('kinemaMockWorth') === 'show'
    ? WORTH_SHOW.filter((f) => !worthDecided.has(f.file_id))
    : flag('kinemaMockWorth') === '1'
    ? WORTH_ITEMS.filter(([id]) => !worthDecided.has(id)).map(
        ([file_id, file_name, title_id, title, year, kind, why]) => ({
          file_id,
          path: `C:\\fixture\\films\\${file_name}`,
          file_name,
          title_id,
          title,
          year,
          kind,
          why: JSON.stringify(why),
        })
      )
    : [];
/**
 * `kinemaMockAway=1`: a second TV folder, on a drive now under another letter,
 * that the scan could not reach ("It moved…", following.rs). Its 60 files are
 * at the picked folder but 2.
 */
export const AWAY = flag('kinemaMockAway') === '1';
export const awayRoot = {
  id: 30,
  path: 'E:\\TV',
  kind: 'tv',
  name: null as string | null,
  file_count: 60,
};
/** `kinemaMockScanErrors`: the scan's problems, as the scanner words them. */
export const SCAN_ERRORS: string[] = (() => {
  try {
    const given = JSON.parse(flag('kinemaMockScanErrors') ?? '[]') as string[];
    return AWAY ? [...given, `root unavailable, skipped: ${awayRoot.path}`] : given;
  } catch {
    return [];
  }
})();
/** `kinemaMockUpdate` pretends that version is out on GitHub. */
export const UPDATE = flag('kinemaMockUpdate');
/**
 * `kinemaMockUpdateInstall` (setup, deb, rpm, apk) makes that copy able to
 * update itself; `kinemaMockUpdateFails` makes the press fail with that text.
 */
export const UPDATE_INSTALL = flag('kinemaMockUpdateInstall');
export const UPDATE_FAILS = flag('kinemaMockUpdateFails');
/**
 * `kinemaMockDetectSteps`, a JSON list of report steps, stands in for what the
 * scan's detection pass said — three TV folders with nothing new, say.
 */
export const DETECT_STEPS: unknown[] = (() => {
  try {
    return JSON.parse(flag('kinemaMockDetectSteps') ?? '[]') as unknown[];
  } catch {
    return [];
  }
})();

export const later = <T>(value: T): Promise<T> =>
  new Promise((resolve) => window.setTimeout(() => resolve(value), SLOW_MS));

/**
 * A detection that takes a while and can be stopped, so the Detect and Stop
 * buttons can be driven: one progress line a second for eight seconds.
 */
export const mockDetection = (() => {
  let finish: ((stopped: boolean) => void) | null = null;
  return {
    run(seconds = 8): Promise<{ ok: boolean; stopped: boolean; steps: [] }> {
      return new Promise((resolve) => {
        let n = 0;
        const timer = window.setInterval(() => {
          n += 1;
          emitEvent('skiptro-progress', { step: 'analyse', line: `reading ${n} of ${seconds}` });
          if (n >= seconds) finish?.(false);
        }, 1000);
        finish = (stopped) => {
          window.clearInterval(timer);
          finish = null;
          resolve({ ok: !stopped, stopped, steps: [] });
        };
      });
    },
    stop(): null {
      finish?.(true);
      return null;
    },
  };
})();

// ---- the command table ----------------------------------------------------

export type Args = Record<string, unknown>;
// ---- playlists (playlists.rs) -------------------------------------------------
// In memory. `kinemaMockPlaylists=1` starts with one: two episodes, the film
// and a video, so the page, Home's rail and the player's steps have something.
export interface MockPlaylist {
  id: number;
  name: string;
  current: number | null;
  updated: number;
  items: { item_id: number; path: string; file_id: number | null }[];
  shuffle?: boolean;
  repeat?: boolean;
}
/** Each profile's playlists (playlists.rs: per person, owner's answer 4). */
export const playlistsOf = new Map<number, MockPlaylist[]>();
export function playlistsNow(): MockPlaylist[] {
  let lists = playlistsOf.get(live.mockProfile);
  if (!lists) playlistsOf.set(live.mockProfile, (lists = []));
  return lists;
}
export let playlistSeq = 0;
export function mockPlaylistAdd(
  list: MockPlaylist,
  items: { path: string; file_id: number | null }[]
) {
  let added = 0;
  let already = 0;
  for (const item of items) {
    if (list.items.some((i) => i.path === item.path)) already++;
    else {
      list.items.push({ item_id: ++playlistSeq, path: item.path, file_id: item.file_id });
      added++;
    }
  }
  list.updated = ++live.playlistTick;
  return { added, already };
}
export function mockPlaylistMake(name: string): MockPlaylist {
  const list: MockPlaylist = {
    id: ++playlistSeq,
    name,
    current: null,
    updated: ++live.playlistTick,
    items: [],
  };
  playlistsNow().push(list);
  return list;
}
if (flag('kinemaMockPlaylists') === '1') {
  const list = mockPlaylistMake('Evening');
  const pick = (id: number) => {
    const f = fileById(id);
    return f ? [{ path: f.path, file_id: f.id }] : [];
  };
  const video = mockVideos[1];
  mockPlaylistAdd(list, [
    ...pick(102),
    ...pick(201),
    { path: `${video.dir}/${video.name}`, file_id: video.id },
    ...pick(101),
  ]);
}
export function mockEntry(item: MockPlaylist['items'][number]) {
  const base = {
    item_id: item.item_id,
    path: item.path,
    file_id: item.file_id,
    title_id: null as number | null,
    title: null as string | null,
    season: null as number | null,
    episode: null as number | null,
    episode_name: null as string | null,
    image_url: null,
    image_path: null,
    missing: false,
  };
  const row = item.file_id === null ? undefined : playback.get(item.file_id);
  const progress = {
    position_secs: row?.position ?? 0,
    duration_secs: row?.duration ?? null,
    completed: row?.completed ?? false,
    length_secs: row?.duration ?? null,
  };
  if (item.file_id === null) return { ...base, ...progress, kind: 'loose' };
  if (item.file_id > 9000) return { ...base, ...progress, kind: 'video' };
  const file = fileById(item.file_id);
  const title = file ? titleById(file.titleId) : null;
  if (!file || !title) return { ...base, ...progress, kind: 'file' };
  const episode = file.season !== null;
  return {
    ...base,
    ...progress,
    kind: episode ? 'episode' : 'film',
    title_id: title.id,
    title: title.title,
    season: file.season,
    episode: file.episode,
    episode_name: episode ? `Episode ${file.episode}` : null,
  };
}
export function mockSummary(list: MockPlaylist) {
  return {
    id: list.id,
    name: list.name,
    count: list.items.length,
    current_item: list.current,
    image_url: null,
    image_path: null,
    updated_at: list.updated,
    shuffle: list.shuffle ?? false,
    repeat: list.repeat ?? false,
  };
}
export const playlistOf = (id: number) => playlistsNow().find((p) => p.id === id);
export const playlistHolding = (itemId: number) =>
  playlistsNow().find((p) => p.items.some((i) => i.item_id === itemId));

export type Handler = (args: Args) => unknown;

/**
 * Stand-in SIMKL and Trakt: a sign-in is approved on the third poll, as if
 * someone had typed the code on their phone in between. Nothing leaves the
 * page.
 */
/** Who is signed in where: per profile, profile id → account (PROFILES.md §4). */
export const signedIn = { simkl: new Map<number, string>(), trakt: new Map<number, string>() };
export const accounts = {
  simkl: {
    get connected() {
      return signedIn.simkl.has(live.mockProfile);
    },
    polls: 0,
    pending: false,
    user: 'example-user',
    code: 'BDWP-HQPK',
    page: 'https://simkl.com/pin',
  },
  trakt: {
    get connected() {
      return signedIn.trakt.has(live.mockProfile);
    },
    polls: 0,
    pending: false,
    user: 'example-trakt',
    code: '5055CC52',
    page: 'https://trakt.tv/activate',
  },
};

/** The stand-in OpenSubtitles account: none, and the free allowance. */
export const openSubs: {
  user: string | null;
  remaining: number;
  reset: string | null;
  fetched: Set<string>;
} = {
  user: null,
  remaining: Number(flag('kinemaMockOsLeft') ?? 5),
  reset: null,
  fetched: new Set(),
};

/** A small checkerboard in place of a QR code; the layout is what is tested. */
export const MOCK_QR =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#fff"/>' +
  '<path d="M0 0h4v4H0zM4 4h4v4H4z"/></svg>';

export const num = (args: Args, key: string) => Number(args[key]);

/** Minimised (the title bar's button), until the mini-player takes it. */
/** Full screen before the mini-player, or null while it is not on. */
/** Minimising and the mini-player, in order, for a check to read. */
export const windowLog: string[] = [];

/**
 * Copy a library (copying.rs). Sender: one device found (`kinemaMockCopyNone`
 * finds none), code 482913, three wrong codes and it stops listening.
 * Receiver: code 482913; a test sets `window.__copyEvent` to 'wrong' or
 * 'arrive' and the next status poll takes it; what was chosen lands in
 * `window.__copyApplied`, each stop counts in `window.__copyStopped`.
 */
export const COPY_CODE = '482913';

export function copyStatus() {
  if (!live.copyRecv) return null;
  const w = window as unknown as { __copyEvent?: string };
  if (live.copyRecv.state === 'listening' && w.__copyEvent) {
    if (w.__copyEvent === 'wrong') {
      live.copyRecv.wrong += 1;
      if (live.copyRecv.wrong >= 3) live.copyRecv.state = 'locked';
    } else if (w.__copyEvent === 'arrive') live.copyRecv.state = 'received';
    w.__copyEvent = undefined;
  }
  return {
    state: live.copyRecv.state,
    code: COPY_CODE,
    name: 'Desk PC',
    address: '192.168.1.30:50200',
    findable: true,
    wrong: live.copyRecv.wrong,
    left: Math.max(0, 3 - live.copyRecv.wrong),
    wrong_from: live.copyRecv.wrong > 0 ? 'Laptop' : null,
    plan:
      live.copyRecv.state === 'received'
        ? {
            from: 'Laptop',
            history: 3,
            profiles: [
              { index: 0, name: 'Anna', is_child: false, history: 2, into: null },
              { index: 1, name: 'Kid', is_child: true, history: 1, into: null },
              { index: 2, name: '', is_child: false, history: 0, into: 1 },
            ],
            questions: [0, 1],
            here: [
              { id: 1, name: '' },
              { id: 2, name: 'Tom' },
            ],
            unsure: [{ path: 'Z:\\Films\\Odd\\odd.mkv', why: 'not-here' }],
            folders_missing: ['Z:\\Old films'],
          }
        : null,
  };
}
