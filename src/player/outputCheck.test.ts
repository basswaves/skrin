import { describe, expect, it } from 'vitest';
import type { AudioDevice, DisplayMode } from './equipment';
import { DEFAULT_SWITCH_SETTINGS } from './displayMode';
import { checkHdr, checkSound, outputCheck, type Check, type OutputFacts } from './outputCheck';

const rateOf = (hz: number) => ([23, 59].includes(hz) ? ((hz + 1) * 1000) / 1001 : hz);
const mode = (width: number, height: number, hz: number): DisplayMode => ({
  width,
  height,
  hz,
  rate: rateOf(hz),
});
const tvModes = [3840, 1920].flatMap((w) =>
  [60, 50, 24, 23].map((hz) => mode(w, w === 3840 ? 2160 : 1080, hz))
);

const receiver: AudioDevice = {
  name: 'AV receiver',
  id: 'r',
  is_default: true,
  connection: 'HDMI',
  mix_channels: 8,
  mix_layout: '7.1',
  mix_rate: 48000,
  max_pcm_channels: 8,
  spatial_objects: null,
  bitstream: ['ac3', 'eac3', 'dts', 'dts-hd', 'truehd'].map((codec) => ({
    codec,
    label: codec,
    result: 'yes',
    detail: null,
    remembered: false,
  })),
  notes: [],
  connected: true,
  first_seen: 0,
  last_seen: 0,
  new: false,
};

/** A 4K HDR TV at 60 Hz, 8-bit, sound through Windows: the first-round setup. */
const base: OutputFacts = {
  fullscreen: true,
  source: { width: 3840, height: 1600 },
  drawn: { width: 3840, height: 1600 },
  screen: {
    width: 3840,
    height: 2160,
    hdr: 'on',
    linkBits: 8,
    linkEncoding: 'RGB',
    modes: tvModes,
  },
  fps: 24000 / 1001,
  displayHz: 60,
  hdrSource: true,
  hdrOut: 'passthrough',
  switches: DEFAULT_SWITCH_SETTINGS,
  audio: {
    codec: 'truehd',
    outFormat: 'float',
    inChannels: 8,
    outChannels: 8,
    direct: false,
    device: receiver,
  },
};

const byLabel = (checks: Check[]) => Object.fromEntries(checks.map((c) => [c.label, c]));

describe('outputCheck', () => {
  it('names everything that falls short on a 4K HDR TV at 60 Hz, and how to fix it', () => {
    const c = byLabel(outputCheck(base));
    expect(c['Picture size']?.verdict).toBe('native');
    expect(c.HDR?.verdict).toBe('native');
    expect(c.Motion).toMatchObject({ verdict: 'limited', value: 'judders, 23.976 fps on 60 Hz' });
    expect(c.Motion?.fix).toMatch(/Match the screen to the video/);
    expect(c['Colour depth']).toMatchObject({ verdict: 'limited', value: 'HDR squeezed to 8-bit RGB' });
    expect(c['Colour depth']?.why).toMatch(/cable cannot carry 10-bit/);
    expect(c['Colour depth']?.fix).toMatch(/23\.976 Hz the cable has room for 10-bit/);
    expect(c.Sound).toMatchObject({ verdict: 'limited' });
    expect(c.Sound?.fix).toMatch(/Original sound to the receiver/);
  });

  it('says matching waits for full screen while the film is in a window (GitHub #42)', () => {
    const inWindow = {
      ...base,
      fullscreen: false,
      switches: { ...DEFAULT_SWITCH_SETTINGS, refresh: true, hdr: true },
    };
    const c = byLabel(outputCheck(inWindow));
    expect(c.Motion?.fix).toMatch(/^Matching waits for full screen while the video plays in a window/);
    expect(c.Motion?.fix).toMatch(/Start videos in full screen/);
    const hdr = byLabel(
      outputCheck({ ...inWindow, hdrOut: 'sdr', screen: { ...base.screen!, hdr: 'off' } })
    ).HDR;
    expect(hdr?.fix).toMatch(/^HDR waits for full screen while the video plays in a window/);
  });

  it('is all native once the setup is right', () => {
    const facts: OutputFacts = {
      ...base,
      displayHz: 24000 / 1001,
      switches: { ...DEFAULT_SWITCH_SETTINGS, refresh: true },
      screen: { ...base.screen!, linkBits: 12, linkEncoding: 'YCbCr 4:2:2' },
      audio: { ...base.audio!, outFormat: 'spdif-truehd', direct: true },
    };
    const checks = outputCheck(facts);
    expect(checks.map((c) => c.verdict)).toEqual(['native', 'native', 'native', 'native', 'native']);
    expect(byLabel(checks).Sound?.value).toBe('untouched Dolby TrueHD → receiver');
  });

  it('calls a 1080p film on a 4K screen upscaled, and offers Match the video', () => {
    const c = byLabel(
      outputCheck({
        ...base,
        source: { width: 1920, height: 800 },
        drawn: { width: 3840, height: 1600 },
      })
    );
    expect(c['Picture size']).toMatchObject({ verdict: 'info' });
    expect(c['Picture size']?.value).toMatch(/1080p video scaled up ×2\.00/);
    expect(c['Picture size']?.fix).toMatch(/As the video/);
  });

  it('calls a 4K film on a 1080p desktop shrunk, and points at Auto', () => {
    const c = byLabel(
      outputCheck({
        ...base,
        drawn: { width: 1920, height: 800 },
        screen: { ...base.screen!, width: 1920, height: 1080 },
        switches: { ...DEFAULT_SWITCH_SETTINGS, resolution: 'off' },
      })
    );
    expect(c['Picture size']).toMatchObject({ verdict: 'limited' });
    expect(c['Picture size']?.fix).toMatch(/Resolution → Auto/);
  });

  it('says a full-screen window smaller than its screen is the window, not the desktop', () => {
    // A switch to 4K left the window at the 1080p desktop's size.
    const c = byLabel(
      outputCheck({
        ...base,
        drawn: { width: 1920, height: 1080 },
        screen: { ...base.screen!, width: 3840, height: 2160 },
      })
    );
    expect(c['Picture size']).toMatchObject({ verdict: 'limited' });
    expect(c['Picture size']?.value).toMatch(/to fit the window/);
    expect(c['Picture size']?.why).not.toMatch(/desktop is set lower/);
  });

  it('only notes the window size when not fullscreen', () => {
    const c = byLabel(outputCheck({ ...base, fullscreen: false, drawn: { width: 1280, height: 533 } }));
    expect(c['Picture size']).toMatchObject({ verdict: 'info' });
    expect(c['Picture size']?.fix).toMatch(/Fullscreen/);
  });

  it('separates an SDR screen (nothing to fix) from HDR switched off (fixable)', () => {
    const sdr = byLabel(
      outputCheck({ ...base, hdrOut: 'sdr', screen: { ...base.screen!, hdr: 'unsupported' } })
    );
    expect(sdr.HDR).toMatchObject({ verdict: 'info' });
    expect(sdr.HDR?.fix).toBeUndefined();
    expect(sdr.HDR?.why).toMatch(/cannot show HDR/);
    // An HDR TV on a desktop with no HDR is not called an SDR screen.
    const noHdrDesktop = byLabel(
      outputCheck({
        ...base,
        hdrOut: 'sdr',
        screen: { ...base.screen!, hdr: 'unsupported', screenHdr: true },
      })
    );
    expect(noHdrDesktop.HDR).toMatchObject({ verdict: 'info', value: 'HDR video tone mapped to SDR' });
    expect(noHdrDesktop.HDR?.why).toMatch(/desktop offers no HDR/);
    const off = byLabel(
      outputCheck({ ...base, hdrOut: 'sdr', screen: { ...base.screen!, hdr: 'off' } })
    );
    expect(off.HDR).toMatchObject({ verdict: 'limited' });
    expect(off.HDR?.fix).toMatch(/Automatic HDR/);
  });

  it('blames the graphics driver, not the screen, when HDR is on and the video still left as SDR', () => {
    // The test stick: GNOME and Plasma in HDR, NVIDIA's 580 driver offering
    // the player's window only SDR formats.
    const on = { ...base, hdrOut: 'sdr' as const, screen: { ...base.screen!, hdr: 'on' as const } };
    const linux = byLabel(outputCheck({ ...on, system: 'Linux' })).HDR;
    expect(linux).toMatchObject({ verdict: 'limited', value: 'HDR video shown in SDR' });
    expect(linux?.why).toMatch(/graphics driver offers the player no HDR output/);
    expect(linux?.why).not.toMatch(/cannot show HDR/);
    expect(linux?.fix).toMatch(/NVIDIA needs driver 595 or newer/);
    expect(linux?.fix).toMatch(/Mesa 25\.1 or newer/);
    const windows = byLabel(outputCheck({ ...on, system: 'Windows' })).HDR;
    expect(windows).toMatchObject({ verdict: 'limited' });
    expect(windows?.why).toMatch(/Windows has HDR on/);
    expect(windows?.fix).not.toMatch(/Mesa/);
  });

  it('does not call a screen SDR when the desktop does not say whether HDR is on', () => {
    // Hyprland: the TV's EDID says HDR, the desktop reports nothing.
    const c = byLabel(
      outputCheck({
        ...base,
        hdrOut: 'sdr',
        system: 'Linux',
        screen: { ...base.screen!, hdr: 'unknown' },
      })
    ).HDR;
    expect(c).toMatchObject({ verdict: 'limited', value: 'HDR video shown in SDR' });
    expect(c?.why).toMatch(/The screen can show HDR/);
    expect(c?.why).not.toMatch(/cannot show HDR/);
    expect(c?.fix).toMatch(/full-screen HDR video/);
  });

  it('does not ask for a resolution drop to fix motion', () => {
    const monitor: OutputFacts = {
      ...base,
      hdrSource: false,
      hdrOut: 'sdr',
      screen: {
        width: 2560,
        height: 1600,
        hdr: 'unsupported',
        linkBits: 10,
        linkEncoding: 'RGB',
        modes: [mode(2560, 1600, 60), mode(1920, 1080, 23)],
      },
    };
    const c = byLabel(outputCheck(monitor));
    expect(c.Motion).toMatchObject({ verdict: 'info' });
    expect(c.Motion?.why).toMatch(/only at 1920×1080/);
    expect(c.Motion?.fix).toBeUndefined();
  });

  it('calls a stereo fold-down through Windows fixable', () => {
    const c = byLabel(
      outputCheck({
        ...base,
        audio: { ...base.audio!, codec: 'aac', inChannels: 6, outChannels: 2 },
      })
    );
    expect(c.Sound).toMatchObject({ verdict: 'limited', value: 'folded from 6 to 2 channels' });
    expect(c.Sound?.fix).toMatch(/speaker setup/);
  });

  it('is content with lossless PCM when the device cannot take the format', () => {
    const tvOnly: AudioDevice = {
      ...receiver,
      name: 'TV',
      bitstream: receiver.bitstream.map((b) => ({
        ...b,
        result: b.codec === 'ac3' ? 'yes' : 'no',
      })),
    };
    const c = byLabel(
      outputCheck({ ...base, audio: { ...base.audio!, direct: true, outFormat: 's32', device: tvOnly } })
    );
    expect(c.Sound).toMatchObject({ verdict: 'native', value: 'decoded, all 8 channels kept' });
    expect(c.Sound?.why).toMatch(/does not take Dolby TrueHD untouched/);
  });
});

describe('outputCheck motion', () => {
  it('does not count a near-miss mode as even (72 Hz is not 3 × 23.976)', () => {
    const c = byLabel(
      outputCheck({
        ...base,
        hdrSource: false,
        hdrOut: 'sdr',
        screen: {
          width: 1920,
          height: 1080,
          hdr: 'unsupported',
          linkBits: 8,
          linkEncoding: 'RGB',
          modes: [mode(1920, 1080, 60), mode(800, 600, 72)],
        },
      })
    );
    expect(c.Motion?.why).toMatch(/no mode that fits the video/);
  });
});

describe('outputCheck picture', () => {
  it('calls a 4K film on a 1080p-only screen info, not a problem', () => {
    const c = byLabel(
      outputCheck({
        ...base,
        drawn: { width: 1920, height: 800 },
        screen: { ...base.screen!, width: 1920, height: 1080, modes: [mode(1920, 1080, 60)] },
      })
    );
    expect(c['Picture size']).toMatchObject({ verdict: 'info' });
    expect(c['Picture size']?.fix).toBeUndefined();
  });
});

describe('outputCheck Dolby Vision', () => {
  it('says a Dolby Vision film goes out as HDR10, and why, without calling it a fault', () => {
    const p7 = byLabel(outputCheck({ ...base, dolbyVision: 7 })).HDR;
    expect(p7).toMatchObject({ verdict: 'info', value: 'Dolby Vision profile 7, sent as HDR10' });
    expect(p7?.why).toMatch(/HDR10 layer is sent as mastered/);
    expect(p7?.fix).toBeUndefined();
    expect(byLabel(outputCheck({ ...base, dolbyVision: 5 })).HDR?.why).toMatch(/no HDR10 layer/);
    expect(byLabel(outputCheck({ ...base, dolbyVision: null })).HDR?.verdict).toBe('native');
  });
});

describe('outputCheck colour depth', () => {
  it('blames the driver setting, not the cable, for 8-bit HDR at 4K 23.976 Hz', () => {
    const c = byLabel(
      outputCheck({
        ...base,
        displayHz: 24000 / 1001,
        switches: { ...DEFAULT_SWITCH_SETTINGS, refresh: true },
      })
    );
    expect(c['Colour depth']).toMatchObject({ verdict: 'limited', value: 'HDR squeezed to 8-bit RGB' });
    expect(c['Colour depth']?.why).toMatch(/driver is set to send 8 bits/);
    expect(c['Colour depth']?.fix).toMatch(/10 or 12 bpc/);
    expect(c['Colour depth']?.fix).toMatch(/YCbCr 4:2:2 first/);
  });
});

describe('output check: HDR10 out to a screen showing no HDR', () => {
  // The Linux test PC's SDR monitor, when the desktop could not be asked and
  // mpv handed HDR10 to Plasma, which converted it (2026-11-28).
  const sdrScreen = { ...base.screen!, hdr: 'unsupported' as const };

  it('says the system converted it, not that the screen tone maps it', () => {
    const c = checkHdr({ ...base, system: 'Linux', screen: sdrScreen });
    expect(c.verdict).toBe('limited');
    expect(c.value).toBe('HDR10 handed to the desktop, which converts it for the SDR screen');
    expect(c.why).toMatch(/instead of Skrin’s own tone mapping/);
  });

  it('does not claim the screen tone maps when its HDR is not known', () => {
    const c = checkHdr({ ...base, system: 'Linux', screen: { ...sdrScreen, hdr: 'unknown' } });
    expect(c).toMatchObject({ verdict: 'info', value: 'HDR10 as mastered; whether the screen shows HDR is not known' });
  });

  it('keeps "as mastered" for a screen in HDR', () => {
    expect(checkHdr(base).value).toBe('HDR10 as mastered; the screen tone maps it');
  });
});

describe('output check: what is not known', () => {
  it('gives no SDR verdict before mpv has reported the source', () => {
    const c = checkHdr({ ...base, hdrSource: false, sourceKnown: false });
    expect(c).toMatchObject({ verdict: 'info', value: 'not known yet' });
  });

  /**
   * The Linux test PC (owner, 2026-12-04): a 7.1 film, mpv handing PipeWire
   * 8 channels, the only output a stereo HDMI screen. "All 8 channels kept"
   * was untrue: the sound server folds them to its output's 2.
   */
  it('says what the sound server folds to, not what mpv handed it (Linux)', () => {
    const a = { ...base.audio!, codec: 'dts', outFormat: 's32p', direct: false, device: null };
    const stereo = { name: 'Built-in Audio Digital Stereo (HDMI)', channels: 2 };
    const c = checkSound({ ...base, system: 'Linux', audio: { ...a, server: stereo } });
    expect(c).toMatchObject({ verdict: 'limited', value: 'folded from 8 to 2 channels' });
    expect(c?.why).toBe(
      'Linux’s sound server plays to Built-in Audio Digital Stereo (HDMI), which takes 2 channels, and folds the sound to that.'
    );
    // The panel's band says the same in → out.
    const band = outputCheck({ ...base, system: 'Linux', audio: { ...a, server: stereo } });
    expect(band.find((x) => x.label === 'Sound')?.value).toBe('folded from 8 to 2 channels');

    // An output that takes them all: kept, as before.
    const wide = checkSound({ ...base, system: 'Linux', audio: { ...a, server: { name: 'HDMI 7.1', channels: 8 } } });
    expect(wide).toMatchObject({ verdict: 'native', value: 'decoded, all 8 channels kept' });
  });

  it('does not claim every channel is kept when the sound server did not say (Linux)', () => {
    const a = { ...base.audio!, codec: 'dts', outFormat: 's32p', direct: false, device: null, server: null };
    const c = checkSound({ ...base, system: 'Linux', audio: a });
    expect(c).toMatchObject({ verdict: 'info', value: 'decoded, 8 channels to the sound server' });
    expect(c?.why).toMatch(/up to the sound server/);
  });

  it('says mono plainly', () => {
    const a = { ...base.audio!, inChannels: 1, outChannels: 2, codec: 'aac', outFormat: 'float', direct: false, device: null };
    expect(checkSound({ ...base, audio: a })?.value).toBe('decoded, mono on both speakers');
    expect(checkSound({ ...base, audio: { ...a, outChannels: 1 } })?.value).toBe(
      'decoded, mono kept'
    );
  });
});

// A TV PC (2026-11-14): desktop at 4K 30 Hz, 10-bit YCbCr 4:2:2; a 59.94 fps
// clip asked for 4K 59.94 Hz, which the link had room for only at 8-bit 4:2:0.
describe('outputCheck: what the switch asked for and got', () => {
  const sdr60: OutputFacts = {
    ...base,
    source: { width: 3840, height: 2160 },
    drawn: { width: 3840, height: 2160 },
    hdrSource: false,
    hdrOut: 'sdr',
    fps: 60000 / 1001,
    screen: {
      ...base.screen!,
      hdr: 'off',
      linkBits: 10,
      linkEncoding: 'YCbCr 4:2:2',
      modes: [...tvModes, mode(3840, 2160, 30)],
    },
  };
  const asked = { width: 3840, height: 2160, rate: 60000 / 1001 };

  it('a refused mode is said, with the frames left out and what stands in the way', () => {
    const c = byLabel(
      outputCheck({
        ...sdr60,
        displayHz: 30000 / 1001,
        switched: {
          asked,
          got: null,
          error: 'not supported',
          linkBefore: '10-bit YCbCr 4:2:2',
          linkAfter: null,
        },
      })
    );
    expect(c.Motion).toMatchObject({
      verdict: 'limited',
      value: '50 % of frames left out, 59.94 fps on 29.97 Hz',
    });
    expect(c.Motion?.why).toMatch(/asked the screen for 3840×2160 at 59.94 Hz.*refused it/);
    expect(c.Motion?.fix).toMatch(/18 Gbps/);
  });

  it('a mode kept at another rate is said as kept', () => {
    const c = byLabel(
      outputCheck({
        ...sdr60,
        displayHz: 30,
        switched: {
          asked,
          got: { width: 3840, height: 2160, rate: 30 },
          error: null,
          linkBefore: null,
          linkAfter: null,
        },
      })
    );
    expect(c.Motion?.why).toMatch(/kept 30 Hz/);
  });

  it('a link lowered to fit the rate is said under colour depth, and motion is even', () => {
    const c = byLabel(
      outputCheck({
        ...sdr60,
        displayHz: 60000 / 1001,
        screen: { ...sdr60.screen!, linkBits: 8, linkEncoding: 'YCbCr 4:2:0' },
        switched: {
          asked,
          got: asked,
          error: null,
          linkBefore: '10-bit YCbCr 4:2:2',
          linkAfter: '8-bit YCbCr 4:2:0',
        },
      })
    );
    expect(c.Motion).toMatchObject({ verdict: 'native', value: 'even, 59.94 fps on 59.94 Hz' });
    expect(c['Colour depth']).toMatchObject({
      verdict: 'info',
      value: '8-bit YCbCr 4:2:0 to the screen',
    });
    expect(c['Colour depth']?.why).toMatch(
      /lowered the link from 10-bit YCbCr 4:2:2 to 8-bit YCbCr 4:2:0 to fit 59.94 Hz/
    );
  });

  it('HDR on a lowered link says why it is 8 bits', () => {
    const c = byLabel(
      outputCheck({
        ...sdr60,
        hdrSource: true,
        hdrOut: 'passthrough',
        displayHz: 60000 / 1001,
        screen: { ...sdr60.screen!, hdr: 'on', linkBits: 8, linkEncoding: 'YCbCr 4:2:0' },
        switched: {
          asked,
          got: asked,
          error: null,
          linkBefore: '10-bit YCbCr 4:2:2',
          linkAfter: '8-bit YCbCr 4:2:0',
        },
      })
    );
    expect(c['Colour depth']).toMatchObject({
      verdict: 'limited',
      value: 'HDR squeezed to 8-bit YCbCr 4:2:0',
    });
    expect(c['Colour depth']?.why).toMatch(/lowered the link/);
  });
});

// TV PC (2026-11-14): "Original sound to the receiver" on, but Windows'
// exclusive control switched off for the receiver — the panel said nothing.
describe('outputCheck sound: Windows blocks exclusive control', () => {
  it('says the block and where to lift it, not that the device cannot take it', () => {
    const blockedReceiver: AudioDevice = {
      ...receiver,
      bitstream: receiver.bitstream.map((b) => ({ ...b, result: 'not_allowed' })),
    };
    const c = checkSound({
      ...base,
      audio: { ...base.audio!, direct: true, outFormat: 'floatp', device: blockedReceiver },
    });
    expect(c).toMatchObject({ verdict: 'limited', value: 'decoded by Skrin' });
    expect(c?.why).toMatch(/does not let programs take exclusive control of AV receiver/);
    expect(c?.why).not.toMatch(/does not take/);
    expect(c?.fix).toMatch(/More sound settings → Playback .* Advanced/);
  });

  // TV PC (2026-12-06, owner's finding #25): "straight" on Auto, so with the
  // block the sound went through Windows — and the check said, in green, that
  // the TV "does not take TrueHD untouched": not so, Windows forbade it.
  it('says the block when the sound went through Windows because of it', () => {
    const blockedReceiver: AudioDevice = {
      ...receiver,
      bitstream: receiver.bitstream.map((b) => ({ ...b, result: 'not_allowed' })),
    };
    const c = checkSound({
      ...base,
      audio: { ...base.audio!, direct: false, outFormat: 'float', device: blockedReceiver },
    });
    expect(c).toMatchObject({ verdict: 'limited', value: 'decoded by Skrin' });
    expect(c?.why).toMatch(/does not let programs take exclusive control of AV receiver/);
    expect(c?.why).not.toMatch(/does not take/);
    expect(c?.fix).toMatch(/More sound settings → Playback .* Advanced/);
  });
});


describe('brief: each check in a word and an in → out line, for the stats panel', () => {
  it('words a 4K HDR film on a 60 Hz TV, and one where everything is right', () => {
    const c = byLabel(outputCheck(base));
    expect(c['Picture size']).toMatchObject({ word: '1:1', io: '3840×1600, every pixel' });
    expect(c.HDR).toMatchObject({ word: 'As mastered', io: 'HDR10 → the screen' });
    expect(c.Motion).toMatchObject({ word: 'Judders', io: '23.976 fps → 60 Hz' });
    expect(c['Colour depth']).toMatchObject({ word: 'Squeezed', io: 'HDR at 8-bit RGB' });
    expect(c.Sound).toMatchObject({ word: 'Decoded' });
    const right = byLabel(
      outputCheck({
        ...base,
        displayHz: 24000 / 1001,
        screen: { ...base.screen!, linkBits: 12, linkEncoding: 'YCbCr 4:2:2' },
        audio: { ...base.audio!, outFormat: 'spdif-truehd', direct: true },
      })
    );
    expect(right.Motion).toMatchObject({ word: 'Even' });
    expect(right['Colour depth']).toMatchObject({ word: '12-bit', io: 'HDR, YCbCr 4:2:2' });
    expect(right.Sound).toMatchObject({ word: 'Untouched', io: 'Dolby TrueHD → receiver' });
  });

  // INBOX 48: these two fell through, and the whole sentence went into the box.
  it('words a film shrunk or scaled up, keeping by how much', () => {
    const word = (drawn: { width: number; height: number }) =>
      byLabel(outputCheck({ ...base, source: { width: 3840, height: 2160 }, drawn }))['Picture size']!.word;
    expect(word({ width: 1920, height: 1080 })).toBe('Shrunk ×0.50');
    expect(word({ width: 5760, height: 3240 })).toBe('Scaled up ×1.50');
  });

  it('words a window, an SDR screen and sound folded down', () => {
    const c = byLabel(
      outputCheck({
        ...base,
        fullscreen: false,
        drawn: { width: 1280, height: 533 },
        hdrOut: 'sdr',
        screen: { ...base.screen!, hdr: 'unsupported' },
        audio: { ...base.audio!, outChannels: 2, direct: true, device: { ...receiver, bitstream: [] } },
      })
    );
    expect(c['Picture size']).toMatchObject({ word: 'In a window', io: '3840×1600 → 1280×533' });
    expect(c.HDR).toMatchObject({ word: 'Tone mapped', io: 'HDR → SDR' });
    expect(c.Sound).toMatchObject({ word: 'Folded', io: '8 → 2 channels' });
  });
});
