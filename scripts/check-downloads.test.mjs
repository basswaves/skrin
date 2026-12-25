import { afterEach, expect, it, vi } from 'vitest';
import { bundlerPins, missing, repositoryPins } from './check-downloads.mjs';

afterEach(() => vi.unstubAllGlobals());

// A file that moved or a line that was reworded must show at the push, not
// on the night or, worse, as a pin no longer looked at.
it('finds every pin in the files that hold them', () => {
  const pins = repositoryPins();
  expect(pins.map((p) => p.name.replace(/ [\d.]+$/, ''))).toEqual([
    'libmpv (Windows)',
    'ffmpeg source',
    'dav1d source',
    'mpv wrapper source',
    'Gradle (Android)',
    'Android NDK',
    'Rust',
  ]);
  for (const p of pins) expect(p.url, p.name).toMatch(/^https:\/\/[^\s$\\]+$/);
});

it('reads the installer’s tools from the Tauri CLI, checksum text and all', () => {
  const at = 'https://github.com/tauri-apps';
  const program = `..${at}/binary-releases/releases/download/nsis-3.11/nsis-3.11.zipEF7FF7extracting ${at}/nsis-tauri-utils/releases/download/v1/nsis_tauri_utils.dll75197F`;
  expect(bundlerPins(program).map((p) => p.url)).toEqual([
    `${at}/binary-releases/releases/download/nsis-3.11/nsis-3.11.zip`,
    `${at}/nsis-tauri-utils/releases/download/v1/nsis_tauri_utils.dll`,
  ]);
  expect(() => bundlerPins('nothing here')).toThrow(/out of date/);
});

it('says a deleted file is gone, asking for its headers only', async () => {
  const fetch = vi.fn(async () => ({ ok: false, status: 404 }));
  vi.stubGlobal('fetch', fetch);
  expect(await missing({ url: 'https://example.invalid/a.zip' })).toBe('GONE (HTTP 404) https://example.invalid/a.zip');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][1].method).toBe('HEAD');
});
