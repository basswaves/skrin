/**
 * Is this film reaching the screen and the speakers as it was made — and if
 * not, why, and what would fix it? Step 5 of the native-output plan.
 *
 * Five checks, each a plain verdict with the reason and the fix in words, for
 * the top of the stats panel:
 *
 *  - **Picture size** — 1:1, scaled up by Skrin, or shrunk.
 *  - **HDR** — sent as mastered, tone mapped for an SDR screen, or lost to a
 *    Windows setting.
 *  - **Motion** — the film's frame rate divides evenly into the screen's, or
 *    it judders.
 *  - **Colour depth** — HDR on the cable at 10 bits or more, or squeezed to 8
 *    by the link's bandwidth (4K + HDR + 60 Hz does not fit HDMI 2.0 at 10-bit;
 *    the same link carries it at 24 Hz).
 *  - **Sound** — untouched to the receiver, decoded with every channel, or
 *    folded down / stripped of Atmos and DTS:X.
 *
 * "Limited" is kept for something a person could change: a setting here, one
 * in Windows or the graphics driver, a cable. What cannot be changed — an SDR
 * screen, a TV with no 24 Hz mode — is "info", said once and not nagged about.
 *
 * Pure, so every verdict can be tested without a screen: the stats panel
 * gathers the facts, this only judges them.
 */
import type { AudioDevice, DisplayMode } from './equipment';
import { cadenceRank, type SwitchSettings } from './displayMode';
import { formatRate } from './equipment';
import { screenOwner } from '../capabilities';
import type { SwitchOutcome } from './displaySwitch';

export type Verdict = 'native' | 'limited' | 'info';

export interface Check {
  label: string;
  verdict: Verdict;
  value: string;
  why?: string;
  fix?: string;
  /** The verdict in a word or two, for the stats panel's band ("Tone mapped"). */
  word?: string;
  /** What came in and what went out, on one short line ("HDR → SDR screen"). */
  io?: string;
}

export interface OutputFacts {
  fullscreen: boolean;
  source: { width: number; height: number } | null;
  /** The film's rectangle on screen, margins excluded. */
  drawn: { width: number; height: number } | null;
  screen: {
    width: number;
    height: number;
    hdr: 'unknown' | 'unsupported' | 'off' | 'on';
    /** The screen itself offers HDR (equipment `screen_hdr`). */
    screenHdr?: boolean;
    linkBits: number | null;
    linkEncoding: string | null;
    modes: DisplayMode[];
  } | null;
  /** Frames per second reaching the display (after any deinterlacing). */
  fps: number | null;
  displayHz: number | null;
  hdrSource: boolean;
  /** mpv has reported the source's transfer. False: hdrSource is a guess. Absent counts as known. */
  sourceKnown?: boolean;
  /** From `describeHdr`: what happened to the dynamic range. */
  hdrOut: 'passthrough' | 'compressed' | 'sdr' | 'unknown';
  /** The track's Dolby Vision profile, or null. Always shown as HDR10. */
  dolbyVision?: number | null;
  switches: SwitchSettings;
  /** What the switch for this film asked of the screen and got (displaySwitch.ts). */
  switched?: SwitchOutcome | null;
  audio: {
    /** mpv's decoder name: truehd, dts, eac3, ac3, aac, … */
    codec: string | null;
    /** `audio-out-params/format`: `spdif-truehd` when passed through. */
    outFormat: string | null;
    inChannels: number | null;
    outChannels: number | null;
    direct: boolean;
    device: AudioDevice | null;
    /**
     * The user's corrections this sound used, both values in words
     * ("PCM channels: 8 — you said; the receiver says 2"). Said in the why,
     * so a correction is never read as the device's own answer.
     */
    corrections?: string[];
    /** The PCM channel count the user said the device takes, when corrected and sent straight to it. */
    pcmCorrected?: number | null;
    /**
     * Through a sound server Skrin asks (Linux, not sent straight): its
     * output, where the sound really ends up (soundServer.ts); null when it
     * did not say. Absent where mpv's own figures are the mixer's (Windows).
     */
    server?: { name: string; channels: number } | null;
  } | null;
  /** For the wording only (capabilities `system`). Windows unless said. */
  system?: string;
}

const res = (s: { width: number; height: number }) => `${s.width}×${s.height}`;

/** What a Linux graphics driver needs to offer the player HDR (docs/INSTALL.md, "HDR on Linux"). */
const LINUX_HDR_DRIVERS =
  'NVIDIA needs driver 595 or newer, which supports GeForce RTX 20 and GTX 16 cards and later — older cards cannot show HDR on Linux. AMD and Intel need Mesa 25.1 or newer.';

function sizeName(s: { width: number; height: number }): string {
  if (s.width >= 3800 || s.height >= 2000) return '4K';
  if (s.width >= 1900 || s.height >= 1000) return '1080p';
  if (s.width >= 1270 || s.height >= 700) return '720p';
  return 'SD';
}

export function checkPicture(f: OutputFacts): Check | null {
  if (!f.source || !f.drawn) return null;
  const label = 'Picture size';
  const film = sizeName(f.source);
  if (!f.fullscreen) {
    return {
      label,
      verdict: 'info',
      value: `in a window: ${res(f.source)} drawn at ${res(f.drawn)}`,
      fix: 'Fullscreen (f) shows it at the size of the screen.',
    };
  }
  // The limiting side decides: a scope film fills the width, not the height.
  const scale = Math.min(f.drawn.width / f.source.width, f.drawn.height / f.source.height);
  if (Math.abs(scale - 1) < 0.01) {
    return { label, verdict: 'native', value: `1:1, ${res(f.source)}, every pixel as encoded` };
  }
  if (scale > 1) {
    return {
      label,
      verdict: 'info',
      value: `${film} video scaled up ×${scale.toFixed(2)} by Skrin`,
      why: 'Classical resampling (spline36): no detail invented, none sharpened in.',
      fix:
        f.switches.resolution !== 'match'
          ? 'If your TV or video processor upscales better, Settings → Picture & sound → Screen → Screen resolution → As the video hands it the video at its own size.'
          : undefined,
    };
  }
  // Full screen, yet the picture smaller than the screen on both sides: the
  // window has not got the screen's size (it once kept a 1080p desktop's size
  // after a switch to 4K). Saying "the desktop is set lower" would be untrue.
  if (f.screen && f.drawn.width < f.screen.width - 2 && f.drawn.height < f.screen.height - 2) {
    return {
      label,
      verdict: 'limited',
      value: `${film} video shrunk ×${scale.toFixed(2)} to fit the window`,
      why: `The picture is drawn at ${res(f.drawn)} on a ${res(f.screen)} screen: the window has not taken the screen’s size.`,
      fix: 'Leave fullscreen and go back to it (f).',
    };
  }
  const canShow = f.screen?.modes.some(
    (m) => m.width >= f.source!.width && m.height >= f.source!.height
  );
  return {
    label,
    // Only a problem if something could change it.
    verdict: canShow ? 'limited' : 'info',
    value: `${film} video shrunk ×${scale.toFixed(2)} to fit the screen`,
    why: canShow
      ? `The desktop is set lower than the video, though the screen can show ${film}.`
      : `This screen cannot show ${film}.`,
    fix: canShow
      ? f.switches.resolution === 'off'
        ? 'Settings → Picture & sound → Screen → Resolution → Auto switches up for videos like this.'
        : `Set the desktop to the screen’s full resolution${
            screenOwner(f.system) === 'Windows' ? ' in Windows' : ''
          }.`
      : undefined,
  };
}

export function checkHdr(f: OutputFacts): Check {
  const label = 'HDR';
  const owner = screenOwner(f.system);
  if (f.sourceKnown === false) return { label, verdict: 'info', value: 'not known yet' };
  if (!f.hdrSource) return { label, verdict: 'native', value: 'SDR film, shown as SDR' };
  const dv = f.dolbyVision && f.dolbyVision > 0 ? f.dolbyVision : null;
  switch (f.hdrOut) {
    case 'passthrough':
      if (dv) {
        return {
          label,
          verdict: 'info',
          value: `Dolby Vision profile ${dv}, sent as HDR10`,
          why:
            // True on every system: no PC playback path sends a Dolby
            // Vision signal, mpv included.
            dv === 5
              ? 'Skrin cannot send a Dolby Vision signal, and this profile has no HDR10 layer, so it is converted to HDR10 with its own metadata.'
              : 'Skrin cannot send a Dolby Vision signal, so the video’s HDR10 layer is sent as mastered.',
        };
      }
      // HDR10 left Skrin, but the screen shows no HDR: the system in between
      // converted it, and Skrin's own tone mapping never ran. Seen on Plasma
      // when the desktop could not be asked (2026-11-28, an SDR monitor).
      if (f.screen?.hdr === 'unsupported' || f.screen?.hdr === 'off') {
        return {
          label,
          verdict: 'limited',
          value: `HDR10 handed to ${owner}, which converts it for the SDR screen`,
          why: `The screen shows no HDR, yet the video left Skrin as HDR10, so ${owner} converted it to SDR instead of Skrin’s own tone mapping. Copy facts and report it: this should not happen.`,
        };
      }
      if (f.screen?.hdr === 'unknown') {
        return {
          label,
          verdict: 'info',
          value: 'HDR10 as mastered; whether the screen shows HDR is not known',
          why: `${owner === 'Windows' ? 'Windows' : 'The desktop'} does not say whether the screen is in HDR, so the video is sent as HDR10 and the screen, or the system before it, shows it as it can.`,
        };
      }
      return { label, verdict: 'native', value: 'HDR10 as mastered; the screen tone maps it' };
    case 'compressed':
      return {
        label,
        verdict: 'limited',
        value: `HDR, compressed to the peak ${owner} reports`,
        why: 'The video is remapped before it reaches the screen.',
      };
    case 'sdr':
      if (f.screen?.hdr === 'off') {
        return {
          label,
          verdict: 'limited',
          value: 'HDR video shown in SDR',
          why: `The screen can show HDR, but ${owner} has it switched off.`,
          fix: f.switches.hdr
            ? 'HDR waits for full screen while the video plays in a window (f). Settings → Playback → Start videos in full screen turns it on as a video starts.'
            : `Settings → Picture & sound → Screen → Automatic HDR, or switch HDR on in ${
                owner === 'Windows' ? 'Windows' : "the desktop's display settings"
              }.`,
        };
      }
      if (f.screen?.hdr === 'on') {
        // The screen is in HDR and the film still left as SDR: the part in
        // between offered nothing better. On Linux that is the graphics
        // driver — it has to offer windows an HDR format, and older ones do
        // not (NVIDIA's 580 does not, measured on a test stick; 595 does).
        return owner === 'Windows'
          ? {
              label,
              verdict: 'limited',
              value: 'HDR video shown in SDR',
              why: 'Windows has HDR on, but the video still reached the screen as SDR.',
              fix: 'Update the graphics driver.',
            }
          : {
              label,
              verdict: 'limited',
              value: 'HDR video shown in SDR',
              why: 'The desktop has HDR on, but the graphics driver offers the player no HDR output, so the video is converted to SDR.',
              fix: LINUX_HDR_DRIVERS,
            };
      }
      if (f.screen?.hdr === 'unknown') {
        // The screen says it can (its EDID), the desktop does not say
        // whether HDR is on — Hyprland switches it by itself — so which part
        // kept it out is not known.
        return {
          label,
          verdict: 'limited',
          value: 'HDR video shown in SDR',
          why: `The screen can show HDR, but HDR did not reach it, and ${owner} does not say whether its HDR is on.`,
          fix:
            owner === 'Windows'
              ? 'Switch HDR on in Windows.'
              : `Switch HDR on in the desktop’s display settings, or let it switch for a full-screen HDR video if it can. ${LINUX_HDR_DRIVERS}`,
        };
      }
      if (f.screen?.screenHdr) {
        // An HDR TV on a desktop with no HDR at all (Cinnamon; GNOME on an
        // old driver): nothing in Skrin or its settings can change that.
        return {
          label,
          verdict: 'info',
          value: 'HDR video tone mapped to SDR',
          why: 'The screen can show HDR, but the desktop offers no HDR, so the video is converted to SDR, keeping its look as closely as SDR allows.',
        };
      }
      return {
        label,
        verdict: 'info',
        value: 'HDR video tone mapped for an SDR screen',
        why: 'This screen cannot show HDR; the conversion keeps the video’s look as closely as SDR allows.',
      };
    default:
      return { label, verdict: 'info', value: 'not known yet' };
  }
}

/**
 * The same rule the mode switch uses to choose a rate, so the check never
 * calls a mode "even" that the switch would not pick — a looser tolerance
 * here once named a monitor's 72 Hz mode (at 800×600) a fit for 23.976 fps.
 */
function evenCadence(fps: number, hz: number): boolean {
  return cadenceRank(hz, fps) !== null;
}

export function checkMotion(f: OutputFacts): Check | null {
  if (!f.fps || !f.displayHz) return null;
  const label = 'Motion';
  const pair = `${formatRate(f.fps)} fps on ${formatRate(f.displayHz)} Hz`;
  if (evenCadence(f.fps, f.displayHz)) {
    return { label, verdict: 'native', value: `even, ${pair}` };
  }
  const fps = f.fps;
  const hz = f.displayHz;
  // More frames than refreshes: some are left out, evenly or not.
  const value =
    fps > hz * 1.01
      ? `${Math.round((1 - hz / fps) * 100)} % of frames left out, ${pair}`
      : `judders, ${pair}`;
  const why =
    fps > hz * 1.01
      ? 'The video has more frames than the screen has refreshes, so some are never shown and motion is less smooth.'
      : 'The screen’s refresh rate does not divide evenly by the video’s, so pans judder.';
  // A fitting mode was asked for and not had: said, with what stood in the way.
  const s = f.switched;
  if (
    s &&
    evenCadence(fps, s.asked.rate) &&
    (s.error || (s.got && !evenCadence(fps, s.got.rate)))
  ) {
    const asked = `${s.asked.width}×${s.asked.height} at ${formatRate(s.asked.rate)} Hz`;
    const owner =
      screenOwner(f.system) === 'Windows' ? 'Windows or the graphics driver' : 'the desktop';
    return {
      label,
      verdict: 'limited',
      value,
      why:
        `${why} Skrin asked the screen for ${asked}, which fits the video, and ${owner} ` +
        (s.error ? 'refused it.' : `kept ${formatRate(s.got!.rate)} Hz.`) +
        ' Usually the connection has no room for that mode: every part of the chain — graphics card, cable, receiver, TV input — must carry it.',
      fix:
        'If they are all made for it, look for the TV input’s enhanced or deep colour HDMI setting, the receiver’s ' +
        '4K signal setting, and a cable rated 18 Gbps or more.',
    };
  }
  const fitting = (f.screen?.modes ?? [])
    .filter((m) => evenCadence(fps, m.rate))
    .sort((a, b) => b.width * b.height - a.width * a.height);
  const here = fitting.some(
    (m) => f.screen && m.width === f.screen.width && m.height === f.screen.height
  );
  if (here) {
    return {
      label,
      verdict: 'limited',
      value,
      why,
      fix: !f.switches.refresh
        ? 'Settings → Picture & sound → Screen → Match the screen to the video: this screen has an even mode at its current resolution.'
        : !f.fullscreen
          ? 'Matching waits for full screen while the video plays in a window (f): a new refresh rate changes the whole desktop. Settings → Playback → Start videos in full screen matches it as a video starts.'
          : undefined,
    };
  }
  if (fitting.length > 0) {
    const m = fitting[0]!;
    return {
      label,
      verdict: 'info',
      value,
      why: `${why} This screen offers an even rate only at ${m.width}×${m.height}, and Skrin will not lower the resolution to get it.`,
    };
  }
  return {
    label,
    verdict: 'info',
    value,
    why: `${why} This screen has no mode that fits the video.`,
  };
}

export function checkColourDepth(f: OutputFacts): Check | null {
  const bits = f.screen?.linkBits;
  if (!bits) return null;
  const label = 'Colour depth';
  const link = `${bits}-bit ${f.screen?.linkEncoding ?? ''}`.trim();
  const sw = f.switched;
  const lowered =
    sw?.got && sw.linkBefore && sw.linkAfter && sw.linkBefore !== sw.linkAfter
      ? `The graphics driver lowered the link from ${sw.linkBefore} to ${sw.linkAfter} to fit ` +
        `${formatRate(sw.got.rate)} Hz: the connection has no room for that rate at ${sw.linkBefore}. ` +
        'Smooth motion was put before colour depth; the desktop’s own format comes back after the film.'
      : undefined;
  if (f.hdrOut !== 'passthrough') {
    if (lowered) return { label, verdict: 'info', value: `${link} to the screen`, why: lowered };
    return { label, verdict: 'native', value: `${link} to the screen` };
  }
  if (lowered && bits < 10) {
    return {
      label,
      verdict: 'limited',
      value: `HDR squeezed to ${link}`,
      why: `HDR is made for 10 bits. ${lowered}`,
    };
  }
  if (bits >= 10) return { label, verdict: 'native', value: `HDR at ${link}` };
  // Whether the cable is the limit or the driver's setting. 10-bit RGB at 4K
  // does not fit HDMI 2.0 above 30 Hz; at 30 Hz and below it does, and an
  // 8-bit link there is the graphics driver's colour-depth setting — a test
  // TV at 4K 23.976 Hz stayed at 8-bit RGB with room to spare.
  const fourK = (f.screen?.width ?? 0) >= 3800;
  if (fourK && (f.displayHz ?? 0) > 31) {
    return {
      label,
      verdict: 'limited',
      value: `HDR squeezed to ${link}`,
      why:
        'HDR is made for 10 bits. At 4K above 30 Hz the cable cannot carry 10-bit RGB ' +
        '(more than HDMI 2.0 has), so the driver sends 8 bits with dithering.',
      fix: f.switches.refresh
        ? 'In the graphics driver’s settings, choose YCbCr 4:2:2 at 10 or 12 bits for this refresh rate.'
        : 'Settings → Picture & sound → Screen → Match the screen to the video: at 23.976 Hz the cable has room for 10-bit ' +
          '(then set 10 or 12 bpc in the graphics driver’s settings). Or choose YCbCr 4:2:2 at 10/12-bit.',
    };
  }
  return {
    label,
    verdict: 'limited',
    value: `HDR squeezed to ${link}`,
    why:
      'HDR is made for 10 bits, and at this refresh rate the cable has room for it. The graphics ' +
      'driver is set to send 8 bits.',
    // Seen on a test PC: at 4K the driver offered only 8 bpc while the output
    // colour format was RGB, and 10/12 bpc once it was set to YCbCr 4:2:2 —
    // after which this check read "HDR at 10-bit YCbCr 4:2:2".
    fix:
      'In the graphics driver’s settings, set the output colour depth to 10 or 12 bpc. If only 8 is ' +
      'offered, set the output colour format to YCbCr 4:2:2 first: some drivers offer more than ' +
      '8 bits at 4K only then. Skrin cannot change either: there is no way to do that which works ' +
      'the same on every make of graphics card.',
  };
}

/** mpv's decoder name → the bitstream the device would need to take it untouched. */
export function bitstreamFor(codec: string | null, device: AudioDevice | null): string | null {
  if (!codec) return null;
  const takes = (c: string) =>
    device?.bitstream.some((b) => b.codec === c && b.result === 'yes') ?? false;
  if (codec === 'truehd' || codec === 'eac3' || codec === 'ac3') return codec;
  // DTS in a file does not say whether it is core or HD MA; the device's HD
  // answer is what passthrough would use.
  if (codec === 'dts' || codec === 'dca') return takes('dts-hd') ? 'dts-hd' : 'dts';
  return null;
}

const CODEC_NAME: Record<string, string> = {
  truehd: 'Dolby TrueHD',
  eac3: 'Dolby Digital Plus',
  ac3: 'Dolby Digital',
  'dts-hd': 'DTS-HD',
  dts: 'DTS',
};

export function checkSound(f: OutputFacts): Check | null {
  const check = soundVerdict(f);
  const said = f.audio?.corrections?.filter(Boolean) ?? [];
  if (!check || said.length === 0) return check;
  const words = `Your correction: ${said.join('; ')}.`;
  return { ...check, why: check.why ? `${check.why} ${words}` : words };
}

/**
 * Why sound sent straight to a device was folded down. A corrected channel
 * count is the user's word, never the cause unless it is what was sent: a
 * device that took fewer than the user said is said as the device's doing.
 */
export function foldedWhy(name: string, out: number, corrected: number | null): string {
  if (corrected === null) return `${name[0].toUpperCase()}${name.slice(1)} takes only ${out} channels.`;
  if (out < corrected) {
    return `You said ${name} takes ${corrected} channels, but it took only ${out}, so the sound went as ${out}.`;
  }
  return `Sent as ${out} channels: what you said ${name} takes.`;
}

/**
 * The channels that reach the speakers: through a sound server, no more than
 * its output takes, whatever mpv handed it.
 */
function reaching(a: NonNullable<OutputFacts['audio']>): number | null {
  if (a.server && a.outChannels !== null) return Math.min(a.outChannels, a.server.channels);
  return a.outChannels;
}

function soundVerdict(f: OutputFacts): Check | null {
  const a = f.audio;
  if (!a || (!a.codec && !a.outFormat)) return null;
  const label = 'Sound';
  if (a.outFormat?.startsWith('spdif-')) {
    return {
      label,
      verdict: 'native',
      value: `untouched ${CODEC_NAME[bitstreamFor(a.codec, a.device) ?? ''] ?? a.codec} → receiver`,
      why: 'The receiver decodes it, Atmos and DTS:X included.',
    };
  }
  const system = f.system ?? 'Windows';
  const stream = bitstreamFor(a.codec, a.device);
  const couldPass =
    stream !== null &&
    (a.device?.bitstream.some((b) => b.codec === stream && b.result === 'yes') ?? false);
  const out = reaching(a);
  const folded = a.inChannels !== null && out !== null && out < a.inChannels;
  // The device takes it, but Windows will not let a program have the device
  // to itself, which passthrough needs: said, not passed off as the device's
  // own limit — also where the sound went through Windows because of it
  // (Auto cannot go straight to a blocked device; owner's finding #25).
  const blocked =
    stream !== null &&
    (a.device?.bitstream.some((b) => b.codec === stream && b.result === 'not_allowed') ?? false);
  if (blocked) {
    return {
      label,
      verdict: 'limited',
      value: `decoded by Skrin${folded ? `, folded from ${a.inChannels} to ${out} channels` : ''}`,
      why: `Windows does not let programs take exclusive control of ${a.device?.name ?? 'the device'}, which sending ${CODEC_NAME[stream!] ?? stream} untouched needs, so any Atmos or DTS:X height sound is lost.`,
      fix: `Windows Settings → System → Sound → More sound settings → Playback → this device → Properties → Advanced → tick “Allow applications to take exclusive control of this device”, then start the film again${a.direct ? '' : ', with Settings → Picture & sound → Sound → Original sound to the receiver on for this device'}.`,
    };
  }
  if (couldPass && !a.direct) {
    return {
      label,
      verdict: 'limited',
      value: `decoded by Skrin${folded ? `, folded from ${a.inChannels} to ${out} channels` : ''}`,
      why: `${a.device?.name ?? 'The device'} takes ${CODEC_NAME[stream!] ?? stream} untouched, but the sound goes through ${system}, so any Atmos or DTS:X height sound is lost.`,
      fix: 'Settings → Picture & sound → Sound → Original sound to the receiver.',
    };
  }
  if (folded) {
    return {
      label,
      verdict: 'limited',
      value: `folded from ${a.inChannels} to ${out} channels`,
      why: a.direct
        ? foldedWhy(a.device?.name ?? 'the device', out!, a.pcmCorrected ?? null)
        : a.server
          ? `${system}’s sound server plays to ${a.server.name}, which takes ${a.server.channels} channels, and folds the sound to that.`
          : `${system}’s speaker setup for this device has fewer channels than the soundtrack.`,
      fix: a.direct
        ? undefined
        : `Settings → Picture & sound → Sound → Original sound to the receiver, or set the speaker setup in ${system}.`,
    };
  }
  // Handed to a sound server that did not say what it plays to: what reaches
  // the speakers is not known, so not "all kept".
  if (a.server === null && !a.direct && out !== null && out > 2) {
    return {
      label,
      verdict: 'info',
      value: `decoded, ${out} channels to the sound server`,
      why: `How many reach the speakers is up to the sound server, which did not say what its output takes (Skrin asks it with pactl).`,
    };
  }
  return {
    label,
    verdict: 'native',
    value:
      a.inChannels === 1 && a.outChannels === 2
        ? 'decoded, mono on both speakers'
        : a.outChannels === 1
          ? 'decoded, mono kept'
          : `decoded, all ${a.outChannels ?? ''} channels kept`.replace('all  ', 'all '),
    why:
      stream && !couldPass
        ? `${a.device?.name ?? 'The device'} does not take ${CODEC_NAME[stream] ?? stream} untouched, so it gets lossless PCM instead.`
        : undefined,
  };
}

/** The first of `pairs` whose text starts `value`, its word; else the value itself. */
function wordFor(value: string, pairs: [string, string][]): string {
  const v = value.toLowerCase();
  return pairs.find(([start]) => v.startsWith(start.toLowerCase()))?.[1] ?? value;
}

/**
 * The check in a word and an in → out line, for the stats panel's band. Kept
 * beside the checks and worked out from each verdict's own value and facts,
 * so a check's wording is written once (its `value`), and a value this does
 * not know still shows, as itself.
 */
export function brief(c: Check, f: OutputFacts): Check {
  const s = f.source && f.drawn ? `${res(f.source)} → ${res(f.drawn)}` : undefined;
  switch (c.label) {
    case 'Picture size': {
      // These two sentences open with the film's size ("4K video shrunk ×0.50
      // to fit the screen"), too long for the box: the verb and the factor.
      const resized = /video (scaled up|shrunk) (×[\d.]+)/.exec(c.value);
      return {
        ...c,
        word: resized
          ? `${resized[1] === 'shrunk' ? 'Shrunk' : 'Scaled up'} ${resized[2]}`
          : wordFor(c.value, [
              ['in a window', 'In a window'],
              ['1:1', '1:1'],
            ]),
        io: c.value.startsWith('1:1') && f.source ? `${res(f.source)}, every pixel` : s,
      };
    }
    case 'HDR': {
      const dv = f.dolbyVision && f.dolbyVision > 0 ? `Dolby Vision profile\u00a0${f.dolbyVision}` : 'HDR';
      const word = wordFor(c.value, [
        ['not known', 'Not known yet'],
        ['SDR film', 'SDR'],
        ['Dolby Vision', 'Sent as HDR10'],
        ['HDR10 handed to', 'Converted by the system'],
        ['HDR10 as mastered; whether', 'Sent as HDR10'],
        ['HDR10 as mastered', 'As mastered'],
        ['HDR, compressed', 'Compressed'],
        ['HDR video shown', 'Shown in SDR'],
        ['HDR video tone mapped', 'Tone mapped'],
      ]);
      const io =
        word === 'SDR'
          ? 'SDR film, SDR screen'
          : word === 'Converted by the system'
            ? `${dv} → HDR10 → SDR`
          : word === 'Sent as HDR10'
            ? `${dv} → HDR10`
            : word === 'As mastered'
              ? 'HDR10 → the screen'
              : word === 'Compressed'
                ? `${dv} → the screen’s peak`
                : word === 'Shown in SDR' || word === 'Tone mapped'
                  ? `${dv} → SDR`
                  : undefined;
      return { ...c, word, io };
    }
    case 'Motion':
      return {
        ...c,
        word: wordFor(c.value, [
          ['even', 'Even'],
          ['judders', 'Judders'],
        ]).replace(/^\d+ % of frames left out.*/, 'Frames left out'),
        io:
          f.fps && f.displayHz
            ? `${formatRate(f.fps)} fps → ${formatRate(f.displayHz)} Hz`
            : undefined,
      };
    case 'Colour depth': {
      const bits = f.screen?.linkBits;
      const encoding = f.screen?.linkEncoding;
      const squeezed = c.value.startsWith('HDR squeezed');
      return {
        ...c,
        word: squeezed ? 'Squeezed' : bits ? `${bits}-bit` : c.value,
        // The word has the bits already; the line says how and to what.
        io: squeezed
          ? c.value.replace(/^HDR squeezed to /, 'HDR at ')
          : c.value.startsWith('HDR at')
            ? `HDR${encoding ? `, ${encoding}` : ''}`
            : `${encoding ? `${encoding} ` : ''}to the screen`,
      };
    }
    case 'Sound': {
      const a = f.audio;
      const reached = a ? reaching(a) : null;
      const ch = a?.inChannels && reached ? `${a.inChannels} → ${reached} channels` : undefined;
      const word = wordFor(c.value, [
        ['untouched', 'Untouched'],
        ['folded', 'Folded'],
        ['decoded by Skrin, folded', 'Decoded, folded'],
        ['decoded', 'Decoded'],
      ]);
      return {
        ...c,
        word,
        io: word === 'Untouched' ? c.value.replace(/^untouched /, '') : ch,
      };
    }
    default:
      return c;
  }
}

export function outputCheck(f: OutputFacts): Check[] {
  return [checkPicture(f), checkHdr(f), checkMotion(f), checkColourDepth(f), checkSound(f)]
    .filter((c): c is Check => c !== null)
    .map((c) => brief(c, f));
}
