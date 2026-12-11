import { describe, expect, it } from 'vitest';
import { shouldStartFullscreen, startFullscreenOffered } from './startFullscreen';

const can = (windowed: boolean, ownWindow: boolean) => ({
  windowed,
  mpv_video: { gpu_api: 'd3d11', hwdec: 'auto', own_window: ownWindow },
});

describe('Start videos in full screen (GitHub #42)', () => {
  it('is offered only where the picture is in Skrin’s window', () => {
    expect(startFullscreenOffered(can(true, false))).toBe(true); // Windows
    expect(startFullscreenOffered(can(true, true))).toBe(false); // Linux: mpv opens full screen itself
    expect(startFullscreenOffered(can(false, false))).toBe(false); // Android: no window
    expect(startFullscreenOffered(null)).toBe(false);
  });

  it('goes full screen only when on, at a desk, and not full screen already', () => {
    const base = { on: true, offered: true, tvMode: false, fullscreen: false };
    expect(shouldStartFullscreen(base)).toBe(true);
    expect(shouldStartFullscreen({ ...base, on: false })).toBe(false);
    expect(shouldStartFullscreen({ ...base, tvMode: true })).toBe(false);
    expect(shouldStartFullscreen({ ...base, fullscreen: true })).toBe(false);
    expect(shouldStartFullscreen({ ...base, offered: false })).toBe(false);
  });
});
