import { describe, expect, it } from 'vitest';
import { leftEye, pictureSize, stereoFromName, stereoLayoutLabel, stereoOf, type Stereo } from './stereo';
import type { FileFacts, VideoDetails } from '../ui/badges';

function video(width: number, height: number, stereo: VideoDetails['stereo'] = null): VideoDetails {
  return {
    stream_index: 0,
    codec: 'h264',
    profile: 'High',
    width,
    height,
    bit_depth: 8,
    frame_rate: 24,
    interlaced: false,
    aspect_ratio: width / height,
    transfer: 'sdr',
    hdr10_plus: false,
    dolby_vision: null,
    mastering_peak_nits: null,
    max_cll: null,
    max_fall: null,
    stereo,
  };
}

function facts(v: VideoDetails | null, fileName = 'Film (2010).mkv'): FileFacts {
  return {
    details: v
      ? { container: 'matroska,webm', duration_secs: 60, bit_rate: null, video: v, audio: [], subtitles: [] }
      : null,
    picture_aspect: null,
    picture_aspect_alt: null,
    file_name: fileName,
    parent_dir: 'D:\\Movies',
    extension: 'mkv',
    root_path: 'D:\\Movies',
  };
}

const sbs = (half: boolean | null = null, inverted = false): Stereo => ({
  layout: 'sbs',
  inverted,
  half,
  from: 'file',
});

describe('stereoFromName', () => {
  it('reads the layouts release names use', () => {
    const read = (n: string) => {
      const s = stereoFromName(n);
      return s && [s.layout, s.half];
    };
    expect(read('Film.2010.1080p.BluRay.HSBS.x264')).toEqual(['sbs', true]);
    expect(read('Film 2010 3D H-SBS 1080p')).toEqual(['sbs', true]);
    expect(read('Film.2010.3D.Half-SBS.mkv')).toEqual(['sbs', true]);
    expect(read('Film.2010.FSBS.mkv')).toEqual(['sbs', false]);
    expect(read('Film.2010.3D.HOU.mkv')).toEqual(['tab', true]);
    expect(read('Film.2010.3D.H-TAB.mkv')).toEqual(['tab', true]);
    expect(read('Film.2010.3D.Full-OU.mkv')).toEqual(['tab', false]);
    expect(read('Film.2010.3D.SBS.mkv')).toEqual(['sbs', null]);
    expect(read('Film.2010.3D.OU.mkv')).toEqual(['tab', null]);
  });

  // Marks that are no words are enough alone: without them a real 3D film
  // would show two squashed pictures.
  it.each([
    ['HSBS', 'sbs', true],
    ['H-SBS', 'sbs', true],
    ['Half-SBS', 'sbs', true],
    ['FSBS', 'sbs', false],
    ['F-SBS', 'sbs', false],
    ['Full-SBS', 'sbs', false],
    ['H-OU', 'tab', true],
    ['F-OU', 'tab', false],
    ['HTAB', 'tab', true],
    ['FTAB', 'tab', false],
  ])('takes %s alone', (mark, layout, half) => {
    expect(stereoFromName(`Film.2010.${mark}.mkv`)).toMatchObject({ layout, half });
  });

  // INBOX 50: each of these also names a channel, a team or a word.
  it.each([
    ['SBS', 'sbs', null],
    ['HOU', 'tab', true],
    ['FOU', 'tab', false],
    ['OU', 'tab', null],
    ['TAB', 'tab', null],
    ['Half-OU', 'tab', true],
    ['Half Tab', 'tab', true],
    ['Full-OU', 'tab', false],
    ['Full.Tab', 'tab', false],
  ])('takes %s only beside 3D', (mark, layout, half) => {
    expect(stereoFromName(`Film.2010.${mark}.mkv`)).toBeNull();
    expect(stereoFromName(`Film.2010.Auro-3D.${mark}.mkv`)).toBeNull();
    expect(stereoFromName(`Film.2010.3D.${mark}.mkv`)).toMatchObject({ layout, half });
  });

  it('leaves ordinary films and recordings whole', () => {
    for (const name of ['Pierrot le Fou (1965).mkv', 'Half Tab 2011.mkv', 'Match.vs.HOU.2024.ts', 'News SBS 2019.ts']) {
      expect(stereoFromName(name), name).toBeNull();
    }
  });

  it('takes nothing from a bare 3D, an OU without 3D, or a word that only contains a tag', () => {
    expect(stereoFromName('Step Up 3D (2010).mkv')).toBeNull();
    expect(stereoFromName('Ou est passé.2010.mkv')).toBeNull();
    expect(stereoFromName('Tabsbsx.2010.mkv')).toBeNull();
    expect(stereoFromName('Film.2010.Auro-3D.mkv')).toBeNull();
  });
});

describe('stereoOf', () => {
  it('trusts the file’s own tag first', () => {
    const s = stereoOf(facts(video(1920, 1080, { layout: 'sbs', inverted: false })));
    expect(s).toEqual({ layout: 'sbs', inverted: false, half: null, from: 'file' });
  });

  it('takes the 3D beside a mark from a folder’s name, never from Auro-3D', () => {
    const inFolder = (dir: string) =>
      stereoOf({ ...facts(video(1920, 1080), 'Film.2010.HOU.mkv'), parent_dir: `D:\\Movies\\${dir}` });
    expect(inFolder('Film (2010) 3D')).toMatchObject({ layout: 'tab', half: true, from: 'name' });
    expect(inFolder('3D\\Film (2010)')).toMatchObject({ layout: 'tab' });
    expect(inFolder('Film (2010) Auro-3D')).toBeNull();
    expect(inFolder('Film (2010)')).toBeNull();
  });

  it('needs no 3D beside a mark where the file itself says it is 3D', () => {
    const tagged = video(1920, 1080, { layout: 'tab', inverted: false });
    expect(stereoOf(facts(tagged, 'Film.2010.HOU.mkv'))).toMatchObject({ layout: 'tab', half: true, from: 'file' });
  });

  it('takes half or full from the name only when it names the file’s own layout', () => {
    const tagged = video(1920, 1080, { layout: 'sbs', inverted: false });
    expect(stereoOf(facts(tagged, 'Film.2010.FSBS.mkv'))?.half).toBe(false);
    expect(stereoOf(facts(tagged, 'Film.2010.HOU.mkv'))).toMatchObject({ layout: 'sbs', half: null });
  });

  it('falls back to the name only when the file says nothing', () => {
    expect(stereoOf(facts(video(1920, 1080), 'Film.2010.HSBS.mkv'))).toMatchObject({
      layout: 'sbs',
      from: 'name',
    });
    // Not read at all (no ffprobe): the name is all there is.
    expect(stereoOf(facts(null, 'Film.2010.HSBS.mkv'))?.from).toBe('name');
  });

  it('says nothing for a 2D file with a plain name', () => {
    expect(stereoOf(facts(video(1920, 1080), 'Step Up 3D (2010).mkv'))).toBeNull();
    expect(stereoOf(null)).toBeNull();
  });
});

describe('leftEye', () => {
  it('shows a half side-by-side eye at the film’s own shape', () => {
    expect(leftEye(sbs(), video(1920, 1080))).toEqual({
      crop: '960x1080+0+0',
      aspect: (960 * 2) / 1080,
      // mpv applies the override to the whole frame, before the crop: twice as wide.
      frameAspect: (2 * 1920) / 1080,
      half: true,
    });
    // A scope film: 960×800 per eye is 2.4 once stretched back.
    expect(leftEye(sbs(), video(1920, 800))?.aspect).toBeCloseTo(2.4);
  });

  it('keeps a full side-by-side eye as it is', () => {
    expect(leftEye(sbs(), video(3840, 1080))).toEqual({
      crop: '1920x1080+0+0',
      aspect: 1920 / 1080,
      frameAspect: 3840 / 1080,
      half: false,
    });
  });

  it('finds the left eye on the right when the right eye comes first', () => {
    expect(leftEye(sbs(null, true), video(1920, 1080))?.crop).toBe('960x1080+960+0');
  });

  it('crops top and bottom, half and full', () => {
    const tab = (half: boolean | null = null): Stereo => ({ layout: 'tab', inverted: false, half, from: 'file' });
    expect(leftEye(tab(), video(1920, 1080))).toEqual({
      crop: '1920x540+0+0',
      aspect: 1920 / 540 / 2,
      frameAspect: 1920 / 540 / 4,
      half: true,
    });
    expect(leftEye(tab(), video(1920, 2160))).toEqual({
      crop: '1920x1080+0+0',
      aspect: 1920 / 1080,
      frameAspect: 1920 / 2160,
      half: false,
    });
    expect(leftEye({ ...tab(), inverted: true }, video(1920, 2160))?.crop).toBe('1920x1080+0+1080');
  });

  it('lets a name settle a shape the measure would read the other way', () => {
    // A 2.76 film, half side by side: its eye is 1.38, which reads as full.
    expect(leftEye(sbs(), video(1920, 696))?.half).toBe(false);
    expect(leftEye(sbs(true), video(1920, 696))?.aspect).toBeCloseTo(2.76, 1);
  });

  it('stretches a full-resolution eye whose pixels the file calls half as wide', () => {
    // 3840×1080 marked 16:9: two whole 1080p eyes, squeezed on screen, whatever
    // its name says (Half-SBS on the one seen).
    const marked = { ...video(3840, 1080), aspect_ratio: 16 / 9 };
    for (const half of [true, false, null]) {
      const eye = leftEye(sbs(half), marked);
      expect(eye).toMatchObject({ crop: '1920x1080+0+0', half: false });
      expect(eye?.aspect).toBeCloseTo(16 / 9);
      expect(eye?.frameAspect).toBeCloseTo(32 / 9);
    }
    // And a half one already marked with its true shape is not stretched again.
    const wide = { ...video(1920, 1080), aspect_ratio: 32 / 9 };
    expect(leftEye(sbs(true), wide)?.aspect).toBeCloseTo(16 / 9);
  });

  it('has nothing to crop for MVC or another layout', () => {
    expect(leftEye({ layout: 'mvc', inverted: false, half: null, from: 'file' }, video(1920, 1080))).toBeNull();
    expect(
      leftEye({ layout: 'frame alternate', inverted: false, half: null, from: 'file' }, video(1920, 1080))
    ).toBeNull();
  });
});

describe('pictureSize', () => {
  const size = (w: number, h: number, name: string) => {
    const s = pictureSize(facts(video(w, h), name));
    return s && [s.width, s.height];
  };
  it('is one eye of a film holding two whole ones, and the frame of any other', () => {
    expect(size(3840, 1080, 'Film.2010.3D.FSBS.mkv')).toEqual([1920, 1080]);
    expect(size(3840, 1080, 'Film (2010) 3D-Half-SBS.mkv')).toEqual([1920, 1080]);
    expect(size(1920, 696, 'Film.2010.3D.HSBS.mkv')).toEqual([1920, 696]);
    expect(size(1920, 2160, 'Film.2010.3D.FOU.mkv')).toEqual([1920, 1080]);
    expect(size(1920, 1080, 'Film.2010.3D.HSBS.mkv')).toEqual([1920, 1080]);
    expect(size(3840, 2160, 'Film.2010.3D.HOU.mkv')).toEqual([3840, 2160]);
    expect(size(3840, 1600, 'Film.2010.mkv')).toEqual([3840, 1600]);
    expect(pictureSize(facts(null, 'Film.2010.FSBS.mkv'))).toBeNull();
  });
});

describe('stereoLayoutLabel', () => {
  it('names the layout and, where known, half or full', () => {
    expect(stereoLayoutLabel(sbs(), leftEye(sbs(), video(1920, 1080)))).toBe('Side by side · half');
    expect(stereoLayoutLabel({ ...sbs(), layout: 'tab' }, null)).toBe('Top and bottom');
    expect(stereoLayoutLabel({ ...sbs(), layout: 'mvc' }, null)).toBe('3D Blu-ray (MVC)');
    expect(stereoLayoutLabel({ ...sbs(), layout: 'frame alternate' }, null)).toBe('Frame alternate');
  });
});
