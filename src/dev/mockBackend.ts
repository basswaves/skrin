/**
 * A stand-in backend, so the whole UI runs in an ordinary browser.
 *
 * **Development only.** `main.tsx` imports this solely when the dev server is
 * started with `VITE_KINEMA_MOCK=1` (`npm run dev:mock`); the condition is a
 * compile-time constant in a production build, so none of it ships.
 *
 * Why it exists: nearly every bug in this codebase's history was invisible
 * until someone sat in front of the real app — above all the D-pad ones, which
 * only show with the mouse untouched. With this, the browsing UI and the
 * player's controls can be driven keyboard-only in an ordinary browser,
 * against a small fixed library, with `fakeMpv.ts` standing in for the player.
 *
 * It is a **fixture**, not a second implementation. The rules it answers with
 * are the simple, documented ones; the real rules are tested in Rust. If this
 * and `playback.rs` ever disagree on an edge case, Rust is right and this is
 * only as good as the check it is being used for.
 */
import { mockConvertFileSrc, mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import * as fakeMedia3 from './fakeMedia3';
import * as fakeMpv from './fakeMpv';
import type { ContinueItem, EpisodeRef, Progress, SkipMarkers, TitlePrefs } from '../player/api';
import type { About, CastMember, Episode, Studio, Title, TitleDetail } from '../ui/api';
import { isProfileKey } from '../settings/profileKeys';

// The setup this is ultimately for: a 4K HDR TV behind a receiver that takes
// everything, next to this dev machine's SDR monitor and onboard sound — plus a
// TV seen once and unplugged since. The receiver's answers are remembered, as
// they are when it is busy at launch; the monitor is new. Shaped exactly like
// equipment.rs's EquipmentView.
const SEEN_BEFORE = { connected: true, first_seen: 1789000000, last_seen: 1790270000, new: false };
const SEEN_NOW = { connected: true, first_seen: 1790270000, last_seen: 1790270000 };

function mockEquipment() {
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
          { codec: 'eac3', label: 'Dolby Digital Plus (incl. Atmos)', result: 'yes', detail: null, remembered: true },
          { codec: 'dts', label: 'DTS', result: 'yes', detail: null, remembered: true },
          { codec: 'dts-hd', label: 'DTS-HD Master Audio (incl. DTS:X)', result: 'yes', detail: null, remembered: true },
          { codec: 'truehd', label: 'Dolby TrueHD (incl. Atmos)', result: 'yes', detail: null, remembered: true },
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
        ].map(([codec, label]) => ({ codec, label, result: 'no', detail: null, remembered: false })),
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
function mockEquipmentOnLinux() {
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

interface FixtureFile {
  id: number;
  titleId: number;
  path: string;
  season: number | null;
  episode: number | null;
  duration: number;
  markers: SkipMarkers | null;
}

const SERIES_ID = 1;
const FILM_ID = 2;
/** A second show with two seasons and a special the library lacks. */
const SAGA_ID = 3;

/** A title as stored; what watching has done to it is worked out per read. */
type StoredTitle = Omit<Title, 'episodes_owned' | 'episodes_watched' | 'watched' | 'progress' | 'cast'>;

/**
 * A studio logo drawn here rather than fetched — a coloured word on
 * transparency, as TMDB's are — so the badge's white-out can be seen offline.
 */
const logo = (text: string, colour: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${text.length * 34}" height="60"><text x="2" y="46" textLength="${text.length * 34 - 4}" lengthAdjust="spacingAndGlyphs" font-family="Georgia" font-size="46" font-weight="700" fill="${colour}">${text}</text></svg>`
  )}`;

/** White lettering on a solid plate, as some studios' logos are (logoCutOut.ts). */
const plateLogo = (text: string, colour: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${text.length * 34 + 16}" height="60"><rect width="100%" height="60" fill="${colour}"/><text x="10" y="46" textLength="${text.length * 34 - 4}" lengthAdjust="spacingAndGlyphs" font-family="Georgia" font-size="46" font-weight="700" fill="#fff">${text}</text></svg>`
  )}`;

/**
 * Studios per fixture title: the film has two with logos and one without, as
 * TMDB's lists usually go; the saga has a network; the show has none.
 */
const STUDIOS: Record<number, Studio[]> = {
  2: [
    { name: 'Example Pictures', logo_url: logo('EXAMPLE', '#1a4fb5'), logo_path: null },
    { name: 'Fixture Film Partnership', logo_url: null, logo_path: null },
    { name: 'Mock Bros.', logo_url: plateLogo('MOCK', '#b51a1a'), logo_path: null },
  ],
  3: [{ name: 'Example Network', logo_url: logo('XNET', '#2a8f3a'), logo_path: null }],
};

/** Billed cast per fixture title, for searching by actor. */
const CAST: Record<number, string[]> = { 1: ['Pat Fixture', 'Sam Example'], 2: ['Ada Mock'] };

const titles: StoredTitle[] = [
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
const marked = (over: Partial<SkipMarkers>): SkipMarkers => ({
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

const intro = (start: number, end: number, source: string) => ({
  intro: { start, end },
  intro_source: source,
});

/** Episodes chosen to cover the intro cases the player has to handle. */
const files: FixtureFile[] = [
  // The ordinary case: the intro is the first thing in the file.
  {
    id: 101,
    titleId: SERIES_ID,
    path: 'C:\\fixture\\Example Show\\Season 1\\Example.Show.S01E01.mkv',
    season: 1,
    episode: 1,
    duration: 1500,
    markers: marked({ ...intro(0.2, 45.6, 'skiptro-db'), credits: { start: 1430, end: null }, credits_source: 'analysis' }),
  },
  // A cold open: ten seconds of story before the intro.
  {
    id: 102,
    titleId: SERIES_ID,
    path: 'C:\\fixture\\Example Show\\Season 1\\Example.Show.S01E02.mkv',
    season: 1,
    episode: 2,
    duration: 1500,
    markers: marked({ ...intro(10.0, 46.0, 'analysis'), credits: { start: 1428, end: null }, credits_source: 'analysis' }),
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
    markers: marked({ ...intro(0, 44, 'analysis'), credits: { start: 1330, end: null }, credits_source: 'analysis' }),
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
function fileBitrate(file: FixtureFile): number {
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
function mockFileFacts(fileId: number) {
  // A saga episode's second copy (kinemaMockEpisodeVersions): a 720p encode.
  const episodeCopy = sagaCopies().find((c) => c.file_id === fileId);
  if (episodeCopy) {
    const original = filmFacts(episodeCopy.of);
    if (!original?.details?.video) return null;
    return {
      ...original,
      file_name: episodeCopy.path.slice(episodeCopy.path.lastIndexOf('\\') + 1),
      size_bytes: episodeCopy.size_bytes,
      details: { ...original.details, video: { ...original.details.video, width: 1280, height: 720 } },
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
function versionFiles() {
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
let versionChoiceMock: { path: string; key: string } | null = null;

/**
 * The saga's first two episodes here twice when kinemaMockEpisodeVersions is
 * set: the 1080p files and a 720p copy of each, for a show's chosen version
 * carrying to its next episode.
 */
function sagaCopies() {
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
function sagaVersionFiles() {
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

function filmFacts(fileId: number) {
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
const MISSING = [{ titleId: SAGA_ID, season: 0, episode: 1, name: 'Behind the scenes' }];

// ---- profiles (profiles.rs) -----------------------------------------------------
// Each person's state is kept per profile, as the database keeps it by
// `profile_id`. One unnamed profile is today's Skrin.

interface MockProfile {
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
const mockProfiles: MockProfile[] = [
  { id: 1, uid: 'p1', name: '', colour: null, is_child: false, rating_ceiling: null, daily_minutes: null, sort: 0, created_at: 0 },
];
let mockProfile = 1;
/** A child's folders (profile_roots); filled with the defaults when the child is made. */
const mockRootsOf = new Map<number, number[]>();
/**
 * A child's watch time today (profiles.rs `watch_time`), in seconds by
 * profile: `kinemaMockWatchUsed` is what each child used before the check
 * started, the fake clock a time's-up check needs.
 */
const mockWatchUsed = new Map<number, number>();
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
      name: string; colour?: number; child?: boolean; ceiling?: string; minutes?: number; roots?: number[];
    }[];
    for (const [i, p] of more.entries()) {
      mockProfiles.push({
        id: i + 2, uid: `p${i + 2}`, name: p.name, colour: p.colour ?? null, is_child: p.child === true,
        rating_ceiling: p.ceiling ?? null, daily_minutes: p.minutes ?? null, sort: i + 1, created_at: 0,
      });
      if (p.child) mockRootsOf.set(i + 2, p.roots ?? []);
    }
  } catch {
    // No profiles asked for.
  }
  const last = Number(flag('kinemaMockLastProfile'));
  if (mockProfiles.some((p) => p.id === last)) mockProfile = last;
  const used = Number(flag('kinemaMockWatchUsed')) || 0;
  for (const p of mockProfiles) if (p.is_child && used) mockWatchUsed.set(p.id, used);
}
function mockWatchLeft(id: number) {
  const p = mockProfiles.find((x) => x.id === id);
  const limit = p?.is_child && p.daily_minutes ? p.daily_minutes : null;
  if (limit === null) return { limit_mins: null, left_secs: null };
  return { limit_mins: limit, left_secs: Math.max(0, limit * 60 - (mockWatchUsed.get(id) ?? 0)) };
}
/**
 * The household PIN (pin.rs): `kinemaMockPin` sets one at load;
 * `kinemaMockPinWait` shortens the 30 s wait for a check (seconds).
 */
let mockPin: string | null = flag('kinemaMockPin');
let mockPinFails = 0;
let mockPinUntil = 0;
const MOCK_PIN_WAIT = (Number(flag('kinemaMockPinWait')) || 30) * 1000;
const mockPinWait = () => Math.max(0, Math.ceil((mockPinUntil - Date.now()) / 1000));

/**
 * A Map whose contents are the current profile's: every read and write goes
 * to `mockProfile`'s own, as every Rust query binds `profile_id`.
 */
class PerProfile<K, V> extends Map<K, V> {
  private readonly own = new Map<number, Map<K, V>>();
  private mine(): Map<K, V> {
    let m = this.own.get(mockProfile);
    if (!m) this.own.set(mockProfile, (m = new Map<K, V>()));
    return m;
  }
  forget(profile: number) {
    this.own.delete(profile);
  }
  override get(k: K) { return this.mine().get(k); }
  override set(k: K, v: V) { this.mine().set(k, v); return this; }
  override has(k: K) { return this.mine().has(k); }
  override delete(k: K) { return this.mine().delete(k); }
  override clear() { this.mine().clear(); }
  override get size() { return this.mine().size; }
  override entries() { return this.mine().entries(); }
  override keys() { return this.mine().keys(); }
  override values() { return this.mine().values(); }
  override forEach(f: (v: V, k: K, m: Map<K, V>) => void) { this.mine().forEach(f); }
  override [Symbol.iterator]() { return this.mine().entries(); }
}

/** Settings: a person's keys per profile, then the household's (settings.rs `stored`). */
class ProfiledSettings extends Map<string, string> {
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
  override has(k: string) { return this.get(k) !== undefined; }
  override delete(k: string) { return isProfileKey(k) ? this.people.delete(k) : super.delete(k); }
}

/** My list: title id → when it was added (a counter, so the order is exact). */
const myList = new PerProfile<number, number>();
let myListClock = 0;

const playback = new PerProfile<
  number,
  { position: number; duration: number | null; completed: boolean; updated: number; fraction?: number }
>();

/** What the page told Discord's side (discord.rs), in order. */
const discordSaid: unknown[] = [];

/**
 * The stand-in Trakt's one resume point (trakt_resume.rs): the film, paused
 * 40 % in on "another device", taken once Trakt is connected unless the film
 * has been played here since.
 */
const traktPaused = { fraction: 0.4, taken: false };
function traktResumeSync(): number {
  if (!accounts.trakt.connected || traktPaused.taken || settings.get('trakt_resume') === '0') return 0;
  traktPaused.taken = true;
  const film = files.find((f) => f.titleId === FILM_ID);
  if (!film || playback.has(film.id)) return 0;
  playback.set(film.id, {
    position: 0,
    duration: null,
    completed: false,
    updated: ++clock,
    fraction: traktPaused.fraction,
  });
  return 1;
}
const prefs = new PerProfile<number, TitlePrefs>();
const dismissed = new PerProfile<number, number>();
// `kinemaMockLook` ('full' | 'light'): the Look setting from the start, for the
// screenshot flows (e2e/screens.e2e.ts), which compare both looks.
const settings = new ProfiledSettings([['tmdb_api_key', 'fixture']]);
{
  const look = typeof localStorage !== 'undefined' ? localStorage.getItem('kinemaMockLook') : null;
  if (look) settings.set('look', look);
  // `kinemaMockStepDown`: a remembered step-down memory (player/stepDown.ts),
  // for the Settings reset (e2e/step-down-reset.e2e.ts).
  const steps = typeof localStorage !== 'undefined' ? localStorage.getItem('kinemaMockStepDown') : null;
  if (steps) settings.set('player_step_down', steps);
}
let clock = 1000;

const fileById = (id: number) => files.find((f) => f.id === id) ?? null;
const titleById = (id: number) => titles.find((t) => t.id === id) ?? null;

/**
 * A child's filter needs ratings and folders on each title (TITLE_SELECT):
 * `kinemaMockCerts` is a JSON map of title → `DK=15`-style ratings;
 * `kinemaMockKidsFolder=1` adds a films folder `E:/Kids` (id 7) holding
 * Example Film, the others staying in folder 1.
 */
const MOCK_CERTS = (() => {
  try {
    return JSON.parse(flag('kinemaMockCerts') ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
})();
const KIDS_FOLDER = flag('kinemaMockKidsFolder') === '1';
const kidsRoot = { id: 7, path: 'E:/Kids', kind: 'movies', name: null as string | null, file_count: 1 };
function withWatchState(title: StoredTitle): Title {
  return {
    ...watchStateOf(title),
    certifications: MOCK_CERTS[title.title] ?? title.certifications ?? null,
    root_ids: KIDS_FOLDER && title.title === 'Example Film' ? [kidsRoot.id] : [1],
  };
}

/** Same rules as TITLE_SELECT in metadata.rs. */
function watchStateOf(title: StoredTitle): Title {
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

function episodeRef(file: FixtureFile): EpisodeRef {
  return {
    file_id: file.id,
    path: file.path,
    season: file.season ?? 0,
    episode: file.episode ?? 0,
    name: `Episode ${file.episode}`,
    title: titleById(file.titleId)?.title ?? '',
  };
}

function episodesOf(titleId: number): FixtureFile[] {
  return files
    .filter((f) => f.titleId === titleId && f.season !== null)
    .sort((a, b) => (a.season! - b.season!) * 1000 + (a.episode! - b.episode!));
}

// ---- a Videos folder (videos.rs) -------------------------------------------
// Root 2: two files of its own and a sub-folder of three, the last unnamed by a
// date so the file's own date shows. Ids from 9001, clear of the fixture's.
const VIDEOS_ROOT = { id: 2, path: 'D:/Videos', kind: 'videos', name: 'Home videos' };
const mockVideos = [
  { id: 9001, dir: 'D:/Videos', name: 'Birthday 2024-05-02.mp4' },
  { id: 9002, dir: 'D:/Videos', name: 'Garden.mov' },
  { id: 9003, dir: 'D:/Videos/Summer trip', name: 'clip 1.mp4' },
  { id: 9004, dir: 'D:/Videos/Summer trip', name: 'clip 2.mp4' },
  { id: 9005, dir: 'D:/Videos/Summer trip', name: 'clip 10.mp4' },
];
// `kinemaMockVideos=N`: N more clips in the folder's own files, read back after
// 400 ms as a real folder of that size is (GitHub #30: Back to a big folder).
const EXTRA_VIDEOS = Math.min(5000, Number(flag('kinemaMockVideos') ?? 0) || 0);
for (let i = 1; i <= EXTRA_VIDEOS; i++) {
  mockVideos.push({ id: 20000 + i, dir: 'D:/Videos', name: `${flag('kinemaMockLetters') === '1' ? `${String.fromCharCode(65 + (i % 26))} ` : ''}clip ${String(i).padStart(4, '0')}.mp4` });
}
function shownVideos() {
  const only = typeof localStorage !== 'undefined' && localStorage.getItem('kinemaMockRootVideos') === '1';
  // A file taken out of the library is not listed, as videos.rs (missing = 0).
  const listed = mockVideos.filter((v) => !mockRemoved.has(v.id));
  return only ? listed.filter((v) => v.dir === VIDEOS_ROOT.path) : listed;
}
const videoPrefs = new PerProfile<string, TitlePrefs>();
/** Files found or picked for a missing one (`relink_file`): there from then on. */
const mockFound = new Set<string>();
/** Library files taken out (`remove_missing_file`): no longer listed. */
const mockRemoved = new Set<number>();
/**
 * A title counts only the files still in the library (metadata.rs
 * `TITLE_SELECT`): one whose files were all taken out ("Remove from library")
 * counts none, and the shelves leave it out (GitHub #33).
 */
function withoutRemoved<T extends { id: number; file_count: number }>(title: T): T {
  const own = files.filter((f) => f.titleId === title.id);
  if (own.length === 0 || !own.some((f) => mockRemoved.has(f.id))) return title;
  return { ...title, file_count: own.filter((f) => !mockRemoved.has(f.id)).length };
}

function videoItem(v: (typeof mockVideos)[number]) {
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

function adjacentVideo(fileId: number, forward: boolean): EpisodeRef | null {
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

function adjacent(fileId: number, forward: boolean): EpisodeRef | null {
  if (fileId > 9000) return adjacentVideo(fileId, forward);
  const file = fileById(fileId);
  if (!file || file.season === null) return null;
  const list = episodesOf(file.titleId);
  const index = list.findIndex((f) => f.id === fileId);
  const next = list[index + (forward ? 1 : -1)];
  return next ? episodeRef(next) : null;
}

/** Same rule as `is_complete` in playback.rs: 94%, or inside known credits. */
function saveProgress(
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
  const completed =
    duration !== null && duration > 0 && (position / duration >= 0.94 || inCredits);
  playback.set(fileId, { position, duration, completed, updated: ++clock });
  return null;
}

function continueWatching(): ContinueItem[] {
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
      image_url: null,
      image_path: null,
      updated_at: updated,
      is_next_up: nextUp,
    };
  };

  const items: ContinueItem[] = [];
  const seen = new Set<number>();
  const byRecent = [...playback.entries()].sort((a, b) => b[1].updated - a[1].updated);

  for (const [fileId, row] of byRecent) {
    const file = fileById(fileId);
    if (!file || row.completed || row.position < 30 || seen.has(file.titleId)) continue;
    seen.add(file.titleId);
    items.push(item(file, false, row.updated));
  }
  for (const [fileId, row] of byRecent) {
    const file = fileById(fileId);
    if (!file || !row.completed || file.season === null || seen.has(file.titleId)) continue;
    const next = episodesOf(file.titleId).find(
      (f) => (f.season! > file.season! || (f.season === file.season && f.episode! > file.episode!)) &&
        !playback.get(f.id)?.completed
    );
    if (!next) continue;
    seen.add(file.titleId);
    items.push(item(next, true, row.updated));
  }
  return items
    .filter((item) => !(dismissed.has(item.title_id) && item.updated_at <= dismissed.get(item.title_id)!))
    .sort((a, b) => b.updated_at - a.updated_at);
}

function titleDetail(titleId: number): TitleDetail {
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
    title.kind === 'movie' ? files.find((f) => f.titleId === titleId && !mockRemoved.has(f.id)) : undefined;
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
const eventListeners = new Map<string, number[]>();

type Internals = { runCallback: (id: number, data: unknown) => void };

function listen(event: string, handler: number): number {
  const list = eventListeners.get(event) ?? [];
  list.push(handler);
  eventListeners.set(event, list);
  return handler;
}

function unlisten(event: string, id: number): null {
  const list = eventListeners.get(event) ?? [];
  eventListeners.set(
    event,
    list.filter((handler) => handler !== id)
  );
  return null;
}

function emitEvent(event: string, payload: unknown): null {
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
const LOOSE_FOLDER = [
  'D:\\Videos\\Beach.mkv',
  'D:\\Videos\\Holiday 2019.mkv',
  'D:\\Videos\\Holiday 2020.mkv',
];

/** Folders added from Library → Folders, after the fixture's own. */
const addedRoots: { id: number; path: string; kind: string; name: string | null; file_count: number }[] = [];

/** The video "started for" has been taken (opened_at_launch). */
let openedTaken = false;
/** Resume points of videos outside the library, by path. */
const looseProgress = new PerProfile<string, { position: number; duration: number | null }>();
let playerOffered = false;
/** Seek preview pictures "kept" (Settings → Advanced → Storage). */
let mockPreviewFiles = 1440;

/** The whole-library preview job's switch; it "makes" a file a second while on. */
let mockPreviewJobOn = false;
let mockPreviewJobFrom = 0;
let mockPreviewJobDone = 0;
function mockPreviewJobStatus() {
  const total = 12;
  if (!mockPreviewJobOn) {
    // Off keeps what was made, as the files on disk do.
    return { enabled: false, state: 'off', done: mockPreviewJobDone, total, unreachable: 0 };
  }
  if (!mockPreviewJobFrom) mockPreviewJobFrom = Date.now();
  const done = Math.min(total, Math.max(mockPreviewJobDone, 1 + Math.floor((Date.now() - mockPreviewJobFrom) / 1000)));
  mockPreviewJobDone = done;
  return { enabled: true, state: done >= total ? 'finished' : 'running', done, total, unreachable: 0 };
}

/** A seek preview picture: a drawn frame saying its second (seek_preview.rs). */
async function mockSeekPreview(secs: number): Promise<ArrayBuffer> {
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
let defaultAppsOpened = 0;

function flag(name: string): string | null {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}
const SLOW_MS = Number(flag('kinemaMockSlowMs') ?? 0) || 0;
const EMPTY = flag('kinemaMockEmpty') === '1';
const EXTRA_TITLES = Math.min(5000, Number(flag('kinemaMockTitles') ?? 0) || 0);

/** `kinemaMockTitles`: films with nothing but a name, listed and nothing more. */
const extraTitles: StoredTitle[] = Array.from({ length: EXTRA_TITLES }, (_, i) => ({
  ...titles[1],
  id: 10_000 + i,
  // `kinemaMockLetters=1`: their names spread over the alphabet.
  title: `${flag('kinemaMockLetters') === '1' ? `${String.fromCharCode(65 + (i % 26))} ` : ''}Extra Film ${i + 1}`,
  year: 1950 + (i % 70),
  added_at: 100 + i,
  genres: null,
  poster_url: null,
  poster_path: null,
}));

/**
 * `kinemaMockPeople=1`: two films from TMDB in one collection, with credits,
 * an actor they share with Example Show — the title page's credits line,
 * collection row and cast, and an actor's page.
 */
const PEOPLE = flag('kinemaMockPeople') === '1';
const PART_ONE_ID = 21;
const PART_TWO_ID = 22;
const ABOUT_NONE: About = {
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
const ABOUT: Record<number, Partial<About> & { collection_id?: string; similar_ids?: number[] }> = PEOPLE
  ? {
      [SERIES_ID]: {
        directors: ['Ida Creator'],
        show_status: 'Ended',
        certifications: 'GB=15	US=TV-MA',
        season_posters: [{ season: 1, poster_url: 'https://image.example.test/s1.jpg', poster_path: null }],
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
    titles.push({ ...titles[1], id, provider: 'tmdb', title: name, year, added_at: 3 + id, certification: 'PG-13' });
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
const PEOPLE_CAST: Record<number, [string, string, string][]> = PEOPLE
  ? {
      [SERIES_ID]: [['501', 'Pat Fixture', 'The host'], ['', 'Sam Example', 'A guest who comes back in every season']],
      [PART_ONE_ID]: [['501', 'Pat Fixture', 'The hero'], ['503', 'Lee Mock', 'The rival']],
      [PART_TWO_ID]: [['501', 'Pat Fixture', 'The hero']],
    }
  : {};

function castOf(titleId: number): CastMember[] {
  return (PEOPLE_CAST[titleId] ?? []).map(([person_id, name, character]) => ({
    person_id: person_id || null,
    name,
    character,
    profile_url: null,
    profile_path: null,
  }));
}

/** get_person (people.rs): what the stored cast knows; "TMDB" adds a biography. */
const fetchedPeople = new Set<string>();
function personOf(personId: string) {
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
let mockHttpBodySent = false;
let mockHttpUrl = '';
/**
 * `kinemaMockTmdb=1`: TMDB knows one show, Example Saga, with Specials and
 * two seasons, so Needs attention's search, link and `Link as…` run without
 * a network (e2e/files-and-title.e2e.ts).
 */
function mockTmdb(url: string): unknown {
  const show = { id: 3, name: 'Example Saga', first_air_date: '2019-03-01', overview: 'A fixture series.' };
  if (url.includes('/search/tv')) return { results: [show] };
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
const mockEnglish = new Map<number, { title: string; overview: string | null }>();
const MOCK_TRANSLATIONS: Record<number, { title: string; overview: string }> = {
  1: { title: 'Przykładowy serial', overview: 'Serial testowy: pięć odcinków.' },
};
function mockTmdbDetail(id: number): unknown {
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
        ? [{ iso_639_1: 'pl', iso_3166_1: 'PL', data: { [field]: pl.title, overview: pl.overview } }]
        : [],
    },
  };
}
/** The language each fixture title was last saved in; none is English. */
const mockDetailsLanguage = new Map<number, string>();

const FETCHED_POSTER = 'https://image.tmdb.org/t/p/original/first.jpg';
const LOCAL_POSTER = 'C:\\fixture\\Example Part Two (2014)\\poster.jpg';
const posterChoice = new Map<number, string>();
function posterOptions(titleId: number) {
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
function posterOf(titleId: number): string | null {
  const o = posterOptions(titleId);
  if (o.chosen) return o.chosen;
  return o.local_path ? 'local' : o.poster_url;
}

function aboutOf(titleId: number): About {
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

const SLOW_DETECT = flag('kinemaMockSlowDetect') === '1';
const ON_LINUX = flag('kinemaMockSystem') === 'linux';
const ON_ANDROID = flag('kinemaMockSystem') === 'android';
const SCREEN_HDR = flag('kinemaMockScreenHdr') === 'on';
const NO_POWER = flag('kinemaMockNoPower') === '1';
/** `kinemaMockSkiptro=1`: Skiptro's database is on this PC. */
const SKIPTRO = flag('kinemaMockSkiptro') === '1';
/**
 * `kinemaMockNoAccountApps=1`: built without SIMKL's and Trakt's apps and
 * without an OpenSubtitles key, as every build but a release is — so the
 * setup pages for watch history and subtitles have nothing to press.
 */
const NO_ACCOUNT_APPS = flag('kinemaMockNoAccountApps') === '1';

/** What a stand-in import of watched history reports (import_watched.rs). */
const IMPORT_REPORT = {
  read: 3,
  watched: 1,
  resume: 1,
  kept: 0,
  not_in_library: ['Some Film Not Here (1999)'],
  unclear: [],
  queued: 0,
};
/**
 * `kinemaMockSlowFfmpeg=1`: the ffmpeg check takes three seconds, as on a
 * computer busy with something else — longer than a setup page waits for its
 * first question.
 */
const SLOW_FFMPEG = flag('kinemaMockSlowFfmpeg') === '1';
/**
 * The one-press ffmpeg install (Windows): `kinemaMockWinget` is `missing` for
 * a Windows without winget, `fail` for an install that fails; otherwise it
 * installs, in about two seconds, after which ffmpeg is found.
 * `kinemaMockFfmpegFound=1`: ffmpeg is there from the start.
 */
const WINGET = flag('kinemaMockWinget');
let ffmpegInstalled = flag('kinemaMockFfmpegFound') === '1';
const MOCK_FFMPEG_PATH = 'C:\\Users\\you\\AppData\\Local\\Microsoft\\WinGet\\Links\\ffmpeg.exe';
/** Under `kinemaMockEmpty`: whether a folder has been added, then scanned,
 * and which (the picker's, or the one chosen in Skrin's own browser). */
const emptyLibrary = { hasRoot: !EMPTY, scanned: false, path: 'C:\\fixture' };
/** The mock's own library folder's kind, which Settings can change (GitHub #26). */
const mockRootKind: { kind: 'movies' | 'tv' } = { kind: 'tv' };

/**
 * Android's drives for Skrin's own folder browser (`kinemaMockSystem=android`):
 * a USB drive with films and a show, and the device's own storage. Android's
 * permission is not yet given, and is given when asked for, unless
 * `kinemaMockStorageRefused=1`; All files access is off until allowed.
 */
const STORAGE_REFUSED = flag('kinemaMockStorageRefused') === '1';
const storage = { read: 'prompt', allFiles: 'off', asked: 0 };
const mockDrives: Record<string, { folders: string[]; videos: number; files?: string[] }> = {
  // A desktop's drives, for Library → Folders (places.rs folder_places): the
  // fixture's own folder, a loose folder of videos, and one not in the library.
  'C:\\': { folders: ['fixture', 'Users'], videos: 0, files: [] },
  'C:\\Users': { folders: [], videos: 0, files: [] },
  'C:\\Users\\me\\Videos': { folders: ['Phone'], videos: 2, files: ['Birthday.mp4', 'Garden.mov'] },
  'C:\\Users\\me\\Videos\\Phone': { folders: [], videos: 0, files: [] },
  'C:\\fixture': { folders: ['Example Show'], videos: 0, files: [] },
  'C:\\fixture\\Example Show': { folders: ['Season 1'], videos: 0, files: [] },
  'C:\\fixture\\Example Show\\Season 1': {
    folders: [],
    videos: 5,
    files: [1, 2, 3, 4, 5].map((e) => `Example.Show.S01E0${e}.mkv`),
  },
  'D:\\': { folders: ['Concerts', 'Videos'], videos: 0, files: [] },
  'D:\\Videos': { folders: [], videos: 3, files: ['Beach.mkv', 'Holiday 2019.mkv', 'Holiday 2020.mkv'] },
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
const shareLogins: { server: string; user: string }[] =
  flag('kinemaMockShareLogin') === '1' ? [{ server: 'nas', user: 'films' }] : [];
/**
 * Android has no mpv: its plugin is not in the build, and every call to it
 * fails as a missing plugin does — so a check sees each one that still runs
 * there. Null elsewhere, where the fake mpv answers.
 */
const mpvOnly =
  (handler: Handler): Handler =>
  (args) => {
    if (ON_ANDROID) throw new Error('plugin libmpv not found');
    return handler(args);
  };
/** Who listened for the system's Back button (`plugin:app|register_listener`). */
const backListeners: string[] = [];
/** Addresses handed to the system's browser, in order. */
const openedLinks: string[] = [];
/** The screen's switches and restores, in order (`switch_screen`, `restore_screen`). */
const screenLog: string[] = [];
let screenSwitched = false;
/**
 * `kinemaMockReview` pretends that many videos wait in the review queue.
 * Read at each count, so a test can match them "by hand" part-way through.
 */
const reviewCount = (): number =>
  worthItems().length +
  (flag('kinemaMockReview') === 'items'
    ? reviewItems().length
    : Number(flag('kinemaMockReview') ?? 0) || 0);
const mockNfo = (kind: string) => {
  const title = flag('kinemaMockNfo');
  const ids = { tmdb: null, imdb: null, tvdb: null };
  return title
    ? { kind, title, plot: null, year: 1999, season: null, episode: null, ids, source: 'D:/movie.nfo' }
    : null;
};

/** Review items kept as titles of their own (`add_without_match`). */
const keptLocally = new Set<number>();
const reviewItems = () =>
  REVIEW_ITEMS.filter((f) => !keptLocally.has(f.id)).map((f) =>
    // `kinemaMockReviewStack=1`: the queue's two episodes are S02E01-02, which
    // Example Saga already has from a differently named folder (#14).
    flag('kinemaMockReviewStack') === '1' && f.parsed_episode !== null
      ? { ...f, parsed_episode: f.parsed_episode - 2, file_name: f.file_name.replace(/E0(\d)/, (_, d) => `E0${Number(d) - 2}`) }
      : f
  );
/** local_title.rs, in memory: the title row and its files, as the scan would have them. */
function addWithoutMatch(fileIds: number[], isSeries: boolean, name: string, year: number | null) {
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
function releaseLocal(titleId: number): number {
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
let mockLastMatch: unknown = null;
if (typeof window !== 'undefined') {
  Object.defineProperty(window, '__kinemaLastMatch', { get: () => mockLastMatch, configurable: true });
}
/** placing.rs in memory: what each placed file's name said. */
const placedFrom = new Map<number, { season: number | null; episode: number | null }>();
function placeMock(id: number, season: number | null, episode: number | null) {
  const f = files.find((x) => x.id === id);
  if (!f) return;
  if (!placedFrom.has(id)) placedFrom.set(id, { season: f.season, episode: f.episode });
  f.season = season;
  f.episode = episode;
  const was = placedFrom.get(id);
  if (was && was.season === season && was.episode === episode) placedFrom.delete(id);
}
function unplaceMock(id: number): boolean {
  const f = files.find((x) => x.id === id);
  const was = placedFrom.get(id);
  if (!f || !was) return false;
  f.season = was.season;
  f.episode = was.episode;
  placedFrom.delete(id);
  return true;
}
function titleFilesMock(titleId: number) {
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
    .sort((a, b) => a.parent_dir.localeCompare(b.parent_dir) || (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0));
}

/**
 * `kinemaMockReview=items`: three plausible files wait in the queue, and
 * `list_needs_review` lists them (the navigation checker opens one). Only that
 * call: `list_unmatched` stays empty, since the scan's matching pass reads it.
 */
const REVIEW_ITEMS = (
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
 */
const WORTH_ITEMS = [
  [9101, 'Back to the Future Part II.mkv', 501, 'Back to the Future', 1985, 'movie', { kind: 'title', was: 'Back to the Future', now: 'Back to the Future Part 2' }],
  [9102, 'Back to the Future Part III.mkv', 501, 'Back to the Future', 1985, 'movie', { kind: 'title', was: 'Back to the Future', now: 'Back to the Future Part 3' }],
  [9103, 'Dune.mkv', 502, 'Dune', 2021, 'movie', { kind: 'tie' }],
] as const;
const worthDecided = new Set<number>();
const worthItems = () =>
  flag('kinemaMockWorth') === '1'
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
const AWAY = flag('kinemaMockAway') === '1';
const awayRoot = { id: 30, path: 'E:\\TV', kind: 'tv', name: null as string | null, file_count: 60 };
/** `kinemaMockScanErrors`: the scan's problems, as the scanner words them. */
const SCAN_ERRORS: string[] = (() => {
  try {
    const given = JSON.parse(flag('kinemaMockScanErrors') ?? '[]') as string[];
    return AWAY ? [...given, `root unavailable, skipped: ${awayRoot.path}`] : given;
  } catch {
    return [];
  }
})();
/** `kinemaMockUpdate` pretends that version is out on GitHub. */
const UPDATE = flag('kinemaMockUpdate');
/**
 * `kinemaMockUpdateInstall` (setup, deb, rpm, apk) makes that copy able to
 * update itself; `kinemaMockUpdateFails` makes the press fail with that text.
 */
const UPDATE_INSTALL = flag('kinemaMockUpdateInstall');
const UPDATE_FAILS = flag('kinemaMockUpdateFails');
/**
 * `kinemaMockDetectSteps`, a JSON list of report steps, stands in for what the
 * scan's detection pass said — three TV folders with nothing new, say.
 */
const DETECT_STEPS: unknown[] = (() => {
  try {
    return JSON.parse(flag('kinemaMockDetectSteps') ?? '[]') as unknown[];
  } catch {
    return [];
  }
})();

const later = <T,>(value: T): Promise<T> =>
  new Promise((resolve) => window.setTimeout(() => resolve(value), SLOW_MS));

/**
 * A detection that takes a while and can be stopped, so the Detect and Stop
 * buttons can be driven: one progress line a second for eight seconds.
 */
const mockDetection = (() => {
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

type Args = Record<string, unknown>;
// ---- playlists (playlists.rs) -------------------------------------------------
// In memory. `kinemaMockPlaylists=1` starts with one: two episodes, the film
// and a video, so the page, Home's rail and the player's steps have something.
interface MockPlaylist {
  id: number;
  name: string;
  current: number | null;
  updated: number;
  items: { item_id: number; path: string; file_id: number | null }[];
  shuffle?: boolean;
  repeat?: boolean;
}
/** Each profile's playlists (playlists.rs: per person, owner's answer 4). */
const playlistsOf = new Map<number, MockPlaylist[]>();
function playlistsNow(): MockPlaylist[] {
  let lists = playlistsOf.get(mockProfile);
  if (!lists) playlistsOf.set(mockProfile, (lists = []));
  return lists;
}
let playlistSeq = 0;
let playlistTick = 0;
function mockPlaylistAdd(list: MockPlaylist, items: { path: string; file_id: number | null }[]) {
  let added = 0;
  let already = 0;
  for (const item of items) {
    if (list.items.some((i) => i.path === item.path)) already++;
    else {
      list.items.push({ item_id: ++playlistSeq, path: item.path, file_id: item.file_id });
      added++;
    }
  }
  list.updated = ++playlistTick;
  return { added, already };
}
function mockPlaylistMake(name: string): MockPlaylist {
  const list: MockPlaylist = { id: ++playlistSeq, name, current: null, updated: ++playlistTick, items: [] };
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
function mockEntry(item: MockPlaylist['items'][number]) {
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
function mockSummary(list: MockPlaylist) {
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
const playlistOf = (id: number) => playlistsNow().find((p) => p.id === id);
const playlistHolding = (itemId: number) =>
  playlistsNow().find((p) => p.items.some((i) => i.item_id === itemId));

type Handler = (args: Args) => unknown;

/**
 * Stand-in SIMKL and Trakt: a sign-in is approved on the third poll, as if
 * someone had typed the code on their phone in between. Nothing leaves the
 * page.
 */
/** Who is signed in where: per profile, profile id → account (PROFILES.md §4). */
const signedIn = { simkl: new Map<number, string>(), trakt: new Map<number, string>() };
const accounts = {
  simkl: {
    get connected() { return signedIn.simkl.has(mockProfile); },
    polls: 0, pending: false, user: 'example-user', code: 'BDWP-HQPK', page: 'https://simkl.com/pin',
  },
  trakt: {
    get connected() { return signedIn.trakt.has(mockProfile); },
    polls: 0, pending: false, user: 'example-trakt', code: '5055CC52', page: 'https://trakt.tv/activate',
  },
};

/** The stand-in OpenSubtitles account: none, and the free allowance. */
const openSubs: { user: string | null; remaining: number; reset: string | null; fetched: Set<string> } = {
  user: null,
  remaining: Number(flag('kinemaMockOsLeft') ?? 5),
  reset: null,
  fetched: new Set(),
};

/** A small checkerboard in place of a QR code; the layout is what is tested. */
const MOCK_QR =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#fff"/>' +
  '<path d="M0 0h4v4H0zM4 4h4v4H4z"/></svg>';

const num = (args: Args, key: string) => Number(args[key]);

let mockFullscreen = false;
/** Minimised (the title bar's button), until the mini-player takes it. */
let mockMinimised = false;
/** Full screen before the mini-player, or null while it is not on. */
let mockMiniBefore: boolean | null = null;
/** Minimising and the mini-player, in order, for a check to read. */
const windowLog: string[] = [];

/**
 * Copy a library (copying.rs). Sender: one device found (`kinemaMockCopyNone`
 * finds none), code 482913, three wrong codes and it stops listening.
 * Receiver: code 482913; a test sets `window.__copyEvent` to 'wrong' or
 * 'arrive' and the next status poll takes it; what was chosen lands in
 * `window.__copyApplied`, each stop counts in `window.__copyStopped`.
 */
const COPY_CODE = '482913';
let copyTries = 3;
let copyRecv: { state: string; wrong: number } | null = null;

function copyStatus() {
  if (!copyRecv) return null;
  const w = window as unknown as { __copyEvent?: string };
  if (copyRecv.state === 'listening' && w.__copyEvent) {
    if (w.__copyEvent === 'wrong') {
      copyRecv.wrong += 1;
      if (copyRecv.wrong >= 3) copyRecv.state = 'locked';
    } else if (w.__copyEvent === 'arrive') copyRecv.state = 'received';
    w.__copyEvent = undefined;
  }
  return {
    state: copyRecv.state,
    code: COPY_CODE,
    name: 'Desk PC',
    address: '192.168.1.30:50200',
    findable: true,
    wrong: copyRecv.wrong,
    left: Math.max(0, 3 - copyRecv.wrong),
    wrong_from: copyRecv.wrong > 0 ? 'Laptop' : null,
    plan:
      copyRecv.state === 'received'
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

const handlers: Record<string, Handler> = {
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
      list.updated = ++playlistTick;
    }
    return null;
  },
  // Shuffled, the mock's round is the playlist backwards: known, for the
  // tests, and plainly not the playlist's own order.
  playlist_step: (a) => {
    const list = playlistOf(num(a, 'playlistId'));
    if (!list) return null;
    const order = list.shuffle ? [...list.items].reverse() : list.items;
    const at = order.findIndex((i) => i.item_id === num(a, 'itemId'));
    let next = at < 0 ? (list.shuffle && a.forward ? order[0] : undefined) : order[at + (a.forward ? 1 : -1)];
    if (!next && at >= 0 && a.forward && list.repeat) {
      next = list.shuffle && order.length > 1 && order[0].item_id === num(a, 'itemId') ? order[1] : order[0];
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
  version_choice: () => versionChoiceMock,
  choose_version: (a) => {
    versionChoiceMock = { path: String(a.path), key: String(a.key) };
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
  list_profiles: () => [...mockProfiles].sort((x, y) => x.sort - y.sort || x.id - y.id),
  current_profile: () => mockProfile,
  set_current_profile: (a) => {
    const id = num(a, 'id');
    if (!mockProfiles.some((p) => p.id === id)) throw new Error(`No profile ${id}`);
    mockProfile = id;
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
    // A child's folders: every film and show folder (profiles.rs `default_roots`).
    if (profile.is_child) mockRootsOf.set(profile.id, [1, ...(KIDS_FOLDER ? [kidsRoot.id] : [])]);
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
    for (const store of [myList, playback, prefs, dismissed, videoPrefs, looseProgress, settings]) store.forget(id);
    playlistsOf.delete(id);
    if (mockProfile === id) mockProfile = Math.min(...mockProfiles.map((p) => p.id));
    return null;
  },
  update_profile: (a) => {
    const profile = mockProfiles.find((p) => p.id === num(a, 'id'));
    if (!profile) throw new Error(`No profile ${num(a, 'id')}`);
    if (a.colour != null) profile.colour = Number(a.colour);
    if (a.isChild != null) profile.is_child = a.isChild === true;
    return null;
  },
  profile_roots: (a) => mockRootsOf.get(num(a, 'id')) ?? [],
  set_profile_roots: (a) => {
    mockRootsOf.set(num(a, 'id'), ((a.roots as number[]) ?? []).map(Number));
    return null;
  },
  set_child_rules: (a) => {
    const profile = mockProfiles.find((p) => p.id === num(a, 'id'));
    if (!profile) throw new Error(`No profile ${num(a, 'id')}`);
    profile.rating_ceiling = (a.ratingCeiling as string | null) || null;
    profile.daily_minutes = Number(a.dailyMinutes) > 0 ? Number(a.dailyMinutes) : null;
    return null;
  },
  watch_time_left: () => mockWatchLeft(mockProfile),
  watch_time_add: (a) => {
    if (mockWatchLeft(mockProfile).limit_mins !== null) {
      mockWatchUsed.set(mockProfile, (mockWatchUsed.get(mockProfile) ?? 0) + Math.min(600, Number(a.secs) || 0));
    }
    return mockWatchLeft(mockProfile);
  },
  watch_time_extend: () => {
    const left = mockWatchLeft(mockProfile);
    if (left.limit_mins !== null) {
      mockWatchUsed.set(mockProfile, left.limit_mins * 60 - (left.left_secs ?? 0) - 30 * 60);
    }
    return mockWatchLeft(mockProfile);
  },
  pin_status: () => ({
    set: mockPin !== null,
    wait_s: mockPinWait(),
    file: 'C:\\Users\\you\\AppData\\Roaming\\com.kinema.app\\household-pin',
  }),
  make_pin: (a) => {
    const pin = String(a.pin ?? '');
    if (!/^[0-9]{4}$/.test(pin)) throw new Error('A PIN is four digits');
    if (mockPin !== null) throw new Error('There is a PIN already');
    mockPin = pin;
    return null;
  },
  check_pin: (a) => {
    const wait = mockPinWait();
    if (wait > 0) return { ok: false, wait_s: wait, left: 0 };
    if (mockPinUntil !== 0) {
      mockPinUntil = 0;
      mockPinFails = 0;
    }
    if (mockPin !== null && String(a.pin) === mockPin) {
      mockPinFails = 0;
      return { ok: true, wait_s: 0, left: 5 };
    }
    mockPinFails += 1;
    if (mockPinFails >= 5) {
      mockPinFails = 0;
      mockPinUntil = Date.now() + MOCK_PIN_WAIT;
      return { ok: false, wait_s: mockPinWait(), left: 0 };
    }
    return { ok: false, wait_s: 0, left: 5 - mockPinFails };
  },
  my_list: () => [...myList.entries()].sort((a, b) => b[1] - a[1]).map(([title_id, added_at]) => ({ title_id, added_at })),
  set_in_my_list: (a) => {
    const id = num(a, 'titleId');
    if (a.on) {
      if (!myList.has(id)) myList.set(id, ++myListClock);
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
  file_state: (a) => {
    const gone = localStorage.getItem('kinemaMockGone');
    return gone && !mockFound.has(String(a.path)) ? 'missing' : 'unknown';
  },
  locate_file: async () => {
    await new Promise((r) => setTimeout(r, 150));
    switch (localStorage.getItem('kinemaMockGone')) {
      case 'moved':
        return { state: 'moved', path: 'E:\\Sorted\\Films\\moved.mkv', folder: 'E:\\Sorted\\Films' };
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
    (window as unknown as { __missingFile?: unknown }).__missingFile = { relinked: num(a, 'fileId'), path };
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
    (window as unknown as { __missingFile?: unknown }).__missingFile = { removed: num(a, 'fileId') };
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
        pictures: picks.map((id, i) => ({ file_id: id, frame: i < framed ? `C:/frames/frame-${id}.jpg` : null })),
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
    files: mockPreviewFiles,
    bytes: mockPreviewFiles * 9800,
    limit: ON_ANDROID ? 64 * 1024 * 1024 : null,
  }),
  preview_job_status: () => mockPreviewJobStatus(),
  preview_job_set: (a) => {
    mockPreviewJobOn = !!a.enabled;
    mockPreviewJobFrom = 0;
    return mockPreviewJobStatus();
  },
  delete_seek_previews: () => {
    const removed = mockPreviewFiles;
    mockPreviewFiles = 0;
    mockPreviewJobOn = false;
    mockPreviewJobDone = 0;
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
      roots_scanned: 1, files_seen: files.length, files_added: 0, files_updated: 0,
      files_unchanged: files.length, files_missing: 0, errors: SCAN_ERRORS, duration_ms: 5,
    };
  },
  refresh_query_statistics: () => false,
  list_unparsed: () => [],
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
    if (emptyLibrary.hasRoot && !EMPTY) {
      const id = 20 + addedRoots.length;
      addedRoots.push({ id, path: String(a.path), kind: String(a.kind), name: (a.name as string) ?? null, file_count: 0 });
      return id;
    }
    emptyLibrary.hasRoot = true;
    emptyLibrary.path = String(a.path ?? emptyLibrary.path);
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
      SCAN_ERRORS.splice(0, SCAN_ERRORS.length, ...SCAN_ERRORS.filter((e) => !e.startsWith('root unavailable')));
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

  // metadata
  // `kinemaMockNoMatch=1` with `kinemaMockEmpty`: the first scan finds the
  // files and names none of them (INBOX #10).
  list_titles: () =>
    later(
      EMPTY && (!emptyLibrary.scanned || flag('kinemaMockNoMatch') === '1')
        ? []
        : [...titles, ...extraTitles].map(withWatchState).map(withoutRemoved)
    ),
  get_title_detail: (a) => titleDetail(num(a, 'titleId')),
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
    mockLastMatch = a;
    return (a.fileIds as number[]).length;
  },
  // Identify / Edit metadata (placing.rs), in memory.
  title_files: (a) => titleFilesMock(num(a, 'titleId')),
  place_files: (a) => {
    const list = a.placements as { file_id: number; season: number | null; episode: number | null }[];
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
  // Skrin was "started for", answered once per page load as the real one is.
  opened_at_launch: () => {
    const path = flag('kinemaMockOpen');
    if (!path || openedTaken) return null;
    openedTaken = true;
    return { path, launched: true };
  },
  library_file: (a) => {
    const file = files.find((f) => f.path === a.path);
    if (!file) return null;
    const title = titleById(file.titleId);
    return {
      file_id: file.id,
      title_id: file.titleId,
      title: title?.title ?? null,
      season: file.season ?? null,
      episode: file.episode ?? null,
      episode_name: file.episode ? `Episode ${file.episode}` : null,
    };
  },
  playable_path: (a) =>
    (a.paths as string[]).find((p) => /\.(mkv|mp4|m2ts|iso|avi|webm)$/i.test(p)) ?? null,
  // A folder of videos outside the library, in file-manager order, for the
  // player's previous/next file (opened.rs folder_neighbours).
  folder_neighbours: (a) => {
    const at = LOOSE_FOLDER.indexOf(String(a.path));
    return {
      prev: at > 0 ? LOOSE_FOLDER[at - 1] : null,
      next: at >= 0 && at < LOOSE_FOLDER.length - 1 ? LOOSE_FOLDER[at + 1] : null,
    };
  },
  get_loose_progress: (a): Progress | null => {
    const row = looseProgress.get(String(a.path));
    return row ? { position_secs: row.position, duration_secs: row.duration, completed: false } : null;
  },
  save_loose_progress: (a) => {
    looseProgress.set(String(a.path), {
      position: num(a, 'positionSecs'),
      duration: (a.durationSecs as number | null) ?? null,
    });
    return null;
  },
  // Offering Skrin to Windows (default_player.rs): a flag, and the presses.
  player_offer: () => ({ offered: playerOffered }),
  offer_as_player: () => {
    playerOffered = true;
    defaultAppsOpened += 1;
    return null;
  },
  open_default_apps: () => {
    defaultAppsOpened += 1;
    return null;
  },
  remove_as_player: () => {
    playerOffered = false;
    return null;
  },

  // playback
  get_progress: (a): Progress | null => {
    const row = playback.get(num(a, 'fileId'));
    return row
      ? {
          position_secs: row.position,
          duration_secs: row.duration,
          completed: row.completed,
          fraction: row.fraction ?? null,
        }
      : null;
  },
  trakt_resume_sync: () => traktResumeSync(),
  save_progress: (a) => {
    // A test can make saving fail, as a full disk does (e2e/save-fails).
    const failure = (window as unknown as { __mockSaveError?: string }).__mockSaveError;
    if (failure) throw failure;
    return saveProgress(
      num(a, 'fileId'),
      num(a, 'positionSecs'),
      (a.durationSecs as number | null) ?? null,
      (a.creditsStart as number | null) ?? null
    );
  },
  set_watched: (a) => {
    const id = num(a, 'fileId');
    if (a.watched) playback.set(id, { position: 0, duration: null, completed: true, updated: ++clock });
    else playback.delete(id);
    return null;
  },
  continue_watching: () => continueWatching(),
  dismiss_continue: (a) => {
    dismissed.set(num(a, 'titleId'), ++clock);
    return null;
  },
  next_episode: (a) => adjacent(num(a, 'fileId'), true),
  previous_episode: (a) => adjacent(num(a, 'fileId'), false),
  // `kinemaMockSlowNextUp` (ms) answers after the episode list, as a slow
  // box's database can.
  first_unwatched_episode: (a) => {
    const list = episodesOf(num(a, 'titleId')).filter((f) => !mockRemoved.has(f.id));
    const first = list.find((f) => !playback.get(f.id)?.completed) ?? list[0];
    const answer = first ? episodeRef(first) : null;
    const slow = Number(flag('kinemaMockSlowNextUp') ?? 0) || 0;
    return slow ? new Promise((resolve) => window.setTimeout(() => resolve(answer), slow)) : answer;
  },
  get_title_prefs: (a) =>
    prefs.get(num(a, 'titleId')) ?? { audio_lang: null, sub_lang: null, sub_enabled: true, chosen: false },
  set_title_prefs: (a) => {
    prefs.set(num(a, 'titleId'), { ...(a.prefs as TitlePrefs), chosen: true });
    return null;
  },
  get_skip_markers: (a) => files.find((f) => f.path === a.path)?.markers ?? null,

  // detection
  // Instant unless `kinemaMockSlowDetect` is set, so the scan's own pass can
  // be caught running and stopped from the Scan button.
  auto_detect: () =>
    SLOW_DETECT
      ? mockDetection.run(20).then((r) =>
          r.stopped
            ? { steps: [{ root_path: '', step: 'detect', ran: false, note: 'you stopped detection; the rest is picked up by the next scan' }] }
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
        installs_ffmpeg: false,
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
      installs_ffmpeg: full,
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
  install_ffmpeg: async () => {
    const say = (line: string) => emitEvent('ffmpeg-install-progress', { line });
    const pause = () => new Promise((resolve) => window.setTimeout(resolve, 400));
    const missing = { resolved: 'ffmpeg', available: false };
    if (WINGET === 'missing') {
      return { outcome: 'no_winget', reason: null, exit_code: null, tail: [], ffmpeg: missing };
    }
    say('Found ffmpeg in Windows’ app installer');
    await pause();
    say('Downloading ffmpeg: 55.5 MB of 111 MB');
    await pause();
    if (WINGET === 'fail') {
      return {
        outcome: 'failed',
        reason: 'The download failed. Check the internet connection and try again.',
        exit_code: 0x8a150008 | 0,
        tail: ['Downloading https://example.invalid/ffmpeg.zip', 'Installer failed to download'],
        ffmpeg: missing,
      };
    }
    say('Unpacking ffmpeg');
    await pause();
    say('Installed');
    ffmpegInstalled = true;
    return {
      outcome: 'installed',
      reason: null,
      exit_code: 0,
      tail: ['Successfully installed'],
      ffmpeg: { resolved: MOCK_FFMPEG_PATH, available: true },
    };
  },
  // No Blu-ray discs in the fake library: every file opens as itself.
  // `kinemaMockDisc`: every film plays as a Blu-ray disc folder would, as
  // `bd://` (e2e/sound-objects).
  disc_source: () => ({
    disc: typeof localStorage !== 'undefined' && localStorage.getItem('kinemaMockDisc') === '1',
    languages: {},
    log_mark: null,
  }),
  disc_failure: () => null,
  // `kinemaMockFfmpegLacks=hevc,eac3`: an ffmpeg like Fedora's ffmpeg-free.
  ffmpeg_lacks: () => (flag('kinemaMockFfmpegLacks') ?? '').split(',').filter(Boolean),
  ffmpeg_status: () => {
    const status = ffmpegInstalled
      ? { resolved: MOCK_FFMPEG_PATH, available: true }
      : { resolved: 'ffmpeg', available: false };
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
    return { from, to, objects: 4, beds: 1, bedChannels: [{ name: 'LFE', at: [-0.85, 0.85, 0] }], moments };
  },
  sound_objects_close: () => null,
  // A Dolby Vision film's metadata a frame at a time (dv_live.rs): a new
  // scene every 2 s, with L2 trims for 100 and 600 nits and 2.40:1 bars.
  dv_frames: (a) => {
    const from = Number(a.from);
    const to = from + Number(a.seconds);
    const frames = [];
    for (let t = Math.ceil(from * 24) / 24; t < to; t += 1 / 24) {
      const scene = Math.floor(t / 2);
      const trim = (target: number, k: number) => ({
        target, slope: -0.05 * k, offset: 0.002, power: -0.08 * k, chroma: 0, saturation: -0.03 * k, msWeight: 0,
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
  webkit_drawing: () => ({ mode: ON_LINUX ? 'card' : 'none', since: null, value: null, stopped_now: false }),
  // How busy the computer is, for the stats panel's system row (sysload.rs).
  system_load: () => ({ cpu_percent: 12, gpu_percent: 31, decode_percent: 18, gpu_source: 'a mock', read_ms: 0.4 }),
  system_load_stop: () => null,
  page_screen_hz: () => (ON_LINUX ? 60 : null),
  check_equipment: () => (ON_LINUX ? mockEquipmentOnLinux() : mockEquipment()),
  window_display: () => ({ gdi_name: '', hdr: 'unknown' }),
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
    hdr: SCREEN_HDR ? 'on' : 'off',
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
    screenSwitched = true;
    const rate = Number(a.hz) === 23 ? 23.976 : Number(a.hz);
    return {
      gdi_name: ON_LINUX ? 'HDMI-1' : String.raw`\\.\DISPLAY1`,
      width: a.width,
      height: a.height,
      hz: a.hz,
      rate,
      exact_rate: rate,
      hdr: SCREEN_HDR ? 'on' : 'off',
      modes: [],
    };
  },
  restore_screen: () => {
    const was = screenSwitched;
    screenSwitched = false;
    if (was) screenLog.push('restore');
    return was;
  },
  player_window: () => null,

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
    if (!text) throw new Error("Type the proxy's address first, such as 127.0.0.1:9050 or socks5://127.0.0.1:9050.");
    if (!/:\d+$/.test(text)) throw new Error("The proxy's address needs a host and a port, such as 127.0.0.1:8080.");
    return /^[a-z0-9]+:\/\//i.test(text) ? text : `http://${text}`;
  },
  check_proxy: (a) => {
    if (!/:\d+$/.test(String(a.address).trim())) throw new Error("The proxy's address needs a host and a port, such as 127.0.0.1:8080.");
    if (String(a.address).includes('dead')) throw new Error('The proxy did not accept the connection. Is it running, at that address and port?');
    return 'The proxy works: TMDB answered through it.';
  },
  fetch_remote_image: () => new Uint8Array([137, 80, 78, 71]).buffer,
  provider_status: () => [['tvmaze', true], ['omdb', false], ['tmdb', true]],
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
    { name: 'library-v13-1790000000.db', kind: 'before_upgrade', made_at: 1790000000, bytes: 327680 },
  ],
  restore_backup: () => null,
  copy_find: () =>
    flag('kinemaMockCopyNone') ? [] : [{ name: 'Living room', address: '192.168.1.20:50123' }],
  copy_send: (a) => {
    const { address, code } = a as { address: string; code: string };
    if (!/^[\d.]+:\d+$/.test(address)) throw new Error('That is not an address like 192.168.1.20:50000.');
    if (copyTries === 0) throw new Error('The other device did not answer. Is its Receive a library screen still open?');
    if (code === COPY_CODE) return { result: 'sent', history: 3, profiles: 2 };
    copyTries -= 1;
    return copyTries === 0 ? { result: 'locked' } : { result: 'wrong', left: copyTries };
  },
  copy_receive_start: () => {
    copyRecv = { state: 'listening', wrong: 0 };
    return copyStatus();
  },
  copy_receive_status: () => copyStatus(),
  copy_receive_stop: () => {
    copyRecv = null;
    const w = window as unknown as { __copyStopped?: number };
    w.__copyStopped = (w.__copyStopped ?? 0) + 1;
    return null;
  },
  copy_receive_apply: (a) => {
    (window as unknown as { __copyApplied?: unknown }).__copyApplied = (a as { choices: unknown }).choices;
    if (copyRecv) copyRecv.state = 'taken';
    return { history: 3, chosen: 1, hand_applied: 0, hand_waiting: 0, playlists: 1, settings: 5, profiles_added: 1 };
  },
  kodi_database: () => null,
  export_move: () => 2,
  import_move: () => ({ history: 2, chosen: 1, hand_applied: 0, hand_waiting: 1, playlists: 1, settings: 12 }),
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
    if (String(a.password) !== 'test') throw new Error('The OpenSubtitles username or password is wrong.');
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
        fetched: [...openSubs.fetched].filter((k) => k.startsWith(`${id}:`)).map((k) => k.split(':')[1]),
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
      return { ...base, outcome: 'unsure', delay_secs: 0, speed: 1, from_fps: 1, to_fps: 1, agree: 2 };
    if (kind === 'in_time')
      return { ...base, outcome: 'in_time', delay_secs: 0, speed: 1, from_fps: 1, to_fps: 1 };
    if (kind === 'drift')
      return { ...base, outcome: 'fixed', delay_secs: 1.2, speed: 25 / 23.976, from_fps: 25, to_fps: 23.976 };
    return { ...base, outcome: 'fixed', delay_secs: -2.34, speed: 1, from_fps: 1, to_fps: 1 };
  },
  // What a fetched subtitle covers (subtitle_files.rs): the second of the
  // fixture's offers stops at a quarter of an hour, made for another cut.
  subtitle_span: (a) =>
    String(a.path).endsWith('20.srt')
      ? { cues: 200, first_secs: 30, last_secs: 900 }
      : null,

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
            const other = [...signedIn[service]].find(([id, user]) => id !== mockProfile && user === a.user);
            if (other) {
              const name = mockProfiles.find((p) => p.id === other[0])?.name || 'Me';
              return { taken: name };
            }
            signedIn[service].set(mockProfile, a.user);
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
            signedIn[service].delete(mockProfile);
            return null;
          },
        ],
      ] as [string, Handler][];
    })
  ),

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
    mockHttpUrl = String((a.clientConfig as { url?: string } | undefined)?.url ?? '');
    if (flag('kinemaMockTmdb') === '1' && /api\.themoviedb\.org\/3\/(search\/tv|tv\/|movie\/)/.test(mockHttpUrl)) return 1;
    if (flag('kinemaMockPosters') !== '1') throw new Error('mock: no network');
    return 1;
  },
  'plugin:http|fetch_send': () => {
    mockHttpBodySent = false;
    return { status: 200, statusText: 'OK', url: '', headers: [], rid: 2 };
  },
  'plugin:http|fetch_read_body': () => {
    if (mockHttpBodySent) return new Uint8Array([1]).buffer;
    mockHttpBodySent = true;
    if (flag('kinemaMockTmdb') === '1' && mockHttpUrl.includes('themoviedb')) {
      return new Uint8Array([...new TextEncoder().encode(JSON.stringify(mockTmdb(mockHttpUrl))), 0]).buffer;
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
  // the film is: Media3 is handed it, mpv finds it itself.
  subtitle_files: (a) => {
    const path = String(a.path);
    return [
      {
        path: path.replace(/\.[^.\\/]+$/, '.nl.srt'),
        language: 'nl',
        forced: false,
        hearing_impaired: false,
        exact_name: true,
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
  'plugin:window|is_fullscreen': () => mockFullscreen,
  'plugin:window|set_fullscreen': (a) => {
    mockFullscreen = Boolean(a.value);
    return null;
  },
  'plugin:window|show': () => null,
  // Minimised by `__kinemaMock.minimise()`, as Windows' title bar would.
  'plugin:window|is_minimized': () => mockMinimised,
  // The mini-player (mini_player.rs): what it was asked, in `windowLog`.
  mini_player_enter: () => {
    mockMiniBefore = mockFullscreen;
    mockFullscreen = false;
    mockMinimised = false;
    windowLog.push('mini on');
    return [480, 270];
  },
  mini_player_leave: (a) => {
    if (mockMiniBefore === null) return null;
    mockFullscreen = Boolean(a.fullscreen) && mockMiniBefore;
    windowLog.push(mockFullscreen ? 'mini off, full screen' : 'mini off');
    mockMiniBefore = null;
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
  'plugin:storage|share': () => null,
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
      throw new Error(`Nothing answers as a network drive at ${server}. Check the address, and that the NAS or computer is on.`);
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
    if (server !== 'nas' && server !== 'laptop') throw new Error(`Could not reach ${server}: no answer`);
    if (!a.user) throw new Error('Skrin cannot connect as a guest yet. Enter a user name and password.');
    if (a.password !== 'secret') throw new Error(`${server} did not accept that user name and password.`);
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
  // A test sets `kinemaMockHomeTop` to stand in for home-top.txt (hero.ts).
  home_top: () => localStorage.getItem('kinemaMockHomeTop'),
  // A test sets `kinemaMockPageEnded` to play a page whose process ended.
  page_recovery: () => {
    const why = localStorage.getItem('kinemaMockPageEnded');
    localStorage.removeItem('kinemaMockPageEnded');
    return why;
  },
  forget_share_login: (a) => {
    const i = shareLogins.findIndex((l) => l.server === String(a.server));
    if (i >= 0) shareLogins.splice(i, 1);
    return null;
  },
  list_folders: (a) => {
    const path = String(a.path);
    // A share on the mock NAS reads only once Skrin is signed in to it.
    if (path.startsWith('smb://') && !shareLogins.some((l) => path.startsWith(`smb://${l.server}/`))) {
      throw new Error(`not allowed to read ${path}`);
    }
    if (path.startsWith('smb://laptop/')) {
      throw new Error(
        `could not read ${path}: Server returned an error message with status: Bad Network Name (0xc00000cc).`
      );
    }
    const listing = mockDrives[path];
    if (!listing) throw new Error(`could not read ${String(a.path)}`);
    return {
      ...listing,
      files: listing.files ?? Array.from({ length: listing.videos }, (_, i) => `Video ${i + 1}.mkv`),
    };
  },
  folder_places: () => [
    { path: 'C:\\Users\\me\\Videos', name: 'Videos', kind: 'home' },
    { path: 'C:\\', name: 'Local disk (C:)', kind: 'drive' },
    { path: 'D:\\', name: 'Media (D:)', kind: 'drive' },
  ],
};

/**
 * Install the mock. Must run before anything calls `invoke`, which in
 * practice means before the first render.
 */
/** The handlers themselves, for unit tests of the mock's own rules. */
export const mockHandlersForTests: Readonly<Record<string, Handler>> = handlers;

export function installMockBackend(): void {
  mockWindows('main');
  mockIPC(
    (cmd, payload) => {
      const handler = handlers[cmd];
      if (!handler) {
        // Loud, because a missing handler is exactly the kind of gap that
        // would otherwise look like the UI simply not doing anything.
        throw new Error(`mock backend: no handler for ${cmd}`);
      }
      return handler((payload ?? {}) as Args);
    },
  );
  // A picture beside a file (posters.rs) has a path, as on a real disk.
  mockConvertFileSrc('windows');
  fakeMpv.exposeFakeMpv();
  fakeMedia3.init((path) => files.find((f) => f.path === path)?.duration ?? 1500);
  fakeMedia3.exposeFakeMedia3();
  (window as unknown as { __kinemaMock: unknown }).__kinemaMock = {
    backListeners,
    windowLog,
    /** The window minimised, as the title bar's button does it. */
    minimise: () => {
      mockMinimised = true;
      windowLog.push('minimised');
      emitEvent('tauri://resize', { width: 0, height: 0 });
    },
    openedLinks,
    screenLog,
    playback,
    settings,
    files,
    listenerCounts,
    storage,
    looseProgress,
    discordSaid,
    /** A second Skrin passing a video on (opened.rs `EVENT`). */
    openVideo: (path: string) => emitEvent('open-video', { path, launched: false }),
    /** Files dropped on the window, as Tauri reports them. */
    dropFiles: (paths: string[]) =>
      emitEvent('tauri://drag-drop', { paths, position: { x: 10, y: 10 } }),
    playerOffer: () => ({ offered: playerOffered, defaultAppsOpened }),
    posterOf,
  };
  document.title = 'Skrin (mock backend)';
}
