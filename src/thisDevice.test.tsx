/**
 * On Android the machine Skrin runs on is "this device", never "this computer"
 * or "the PC" (INBOX 77): `onThisSystem` (capabilities.ts) and its Rust twin
 * `on_this_system` say which. Two checks: every such word in the sources goes
 * through one of them or is listed below with why it need not, and what
 * Android draws says device.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Capabilities } from './capabilities';

const android = {
  system: 'Android',
  engine: 'media3',
  mpv_video: { gpu_api: 'auto', hwdec: 'auto-safe', own_window: false },
  windowed: false,
  folder_picker: false,
  system_output: true,
  runs_programs: false,
  seek_previews: true,
  network_shares: true,
} as Capabilities;

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string) => (command === 'capabilities' ? android : null)),
  convertFileSrc: (path: string) => path,
}));

// The remote's focus needs a real page; only the words are looked at here.
vi.mock('./ui/ChoiceRow', () => ({
  default: ({ label, note }: { label: string; note?: string }) => `${label} ${note ?? ''} `,
  SetRow: ({ title, note }: { title: string; note?: string }) => `${title} ${note ?? ''} `,
}));

vi.mock('./profiles/profiles', async (actual) => ({
  ...(await actual<object>()),
  useProfiles: () => ({ list: [] }),
}));

import { loadCapabilities, onThisSystem } from './capabilities';
import { KeptOnDevice } from './net/offline';
import { noticeFor } from './player/pageRecovery';
import { searchSettings, SETTINGS_INDEX } from './ui/settingsIndex';
import KeepOnDeviceSection from './ui/KeepOnDeviceSection';
import WhatLeavesSection from './ui/WhatLeavesSection';

const COMPUTER = /\bcomputers?\b/i;
const PC = /\bPC\b/;
const says = (text: string) => COMPUTER.test(text) || PC.test(text);

/** Left as written: file → [part of the line, why]. `''` is the whole file. */
const LEFT: Record<string, [string, string][]> = {
  // The two that say the word.
  'src/capabilities.ts': [['.replace(', 'onThisSystem itself']],
  'src-tauri/src/capabilities.rs': [['.replace(', 'on_this_system itself']],
  // Put through `onThisSystem` where it is shown; the tests below look.
  'src/trust/whatLeaves.json': [['', 'also the website’s words, which speak to everyone']],
  'src/ui/settingsIndex.ts': [['', 'searchSettings says it as the system does']],
  'src/net/offline.ts': [['export const KEPT_HERE', 'KeptOnDevice']],
  'src-tauri/src/net.rs': [
    ['"Keep everything on this computer is on, so', 'KEPT_HERE, through on_this_system'],
    ['network:', 'log lines'],
  ],
  // Another machine.
  'src/ui/NetworkPlaces.tsx': [['', 'the computer or NAS the films are on']],
  'src/ui/FolderBrowser.tsx': [
    ['shared by a computer', 'another one'],
    ['This PC’s drives', 'desktop only'],
  ],
  'src/ui/FoldersPage.tsx': [['shared by a computer', 'another one']],
  'src/ui/errors.ts': [['from another computer', 'another one']],
  'src/ui/LinkCard.tsx': [['computer.', 'to read the address on']],
  'src/ui/useReportFetch.ts': [['type the address on a computer', 'another one']],
  'src-tauri/src/netshare.rs': [['NAS or computer is on', 'another one']],
  'src/ui/SubtitlesSettings.tsx': [['on computers only', 'true: not on this one']],
  'src/ui/SystemOutputSection.tsx': [['on computers only', 'true: not on this one']],
  'src/ui/PinPad.tsx': [['Forgotten the PIN?', 'not drawn on Android: nobody can reach the file there']],
  // Playback details where mpv plays; Android draws its own list (statsMedia3.ts).
  'src/player/stats.ts': [['', 'mpv']],
  'src/player/statsShown.ts': [["heading: 'This computer'", 'mpv']],
  'src/player/SoundObjects.tsx': [['on this computer', 'mpv']],
  'src/player/dvLive.ts': [['on this computer', 'mpv']],
  // Never shown on Android.
  'src/ui/FirstStart.tsx': [
    ['On a computer', 'asked only where there are windows'],
    ['from the PC', 'audio_direct'],
    ['from this PC', 'audio_direct'],
    ['computer: boolean', 'a name in the code'],
    ['computer ?', 'a name in the code'],
    ['[computer, setComputer]', 'a name in the code'],
    ['display_switching, computer)', 'a name in the code'],
  ],
  'src/ui/SoundSection.tsx': [['', 'audio_direct']],
  'src/ui/ScreenSection.tsx': [['', 'display_switching']],
  'src/ui/EquipmentSection.tsx': [['', 'equipment_detection']],
  'src/ui/LeaveDialog.tsx': [['the PC', 'sleep and shut_down']],
  'src/ui/ImportWatchedSection.tsx': [['Kodi on this computer', 'folder_picker']],
  'src/ui/MoveSection.tsx': [['', 'folder_picker']],
  'src/ui/ffmpegNotice.ts': [['on this computer', 'runs_programs']],
  'src/ui/DiscordSection.tsx': [['on this computer', 'not on media3']],
  'src/player/overlay.ts': [['on this computer', 'mpv’s own window']],
  'src-tauri/src/moving.rs': [['new computer', 'folder_picker']],
  'src-tauri/src/page_life.rs': [['may be short of memory', 'desktop only']],
  'src-tauri/src/places.rs': [['"This computer"', 'Linux only']],
  'src-tauri/src/display/win.rs': [['', 'Windows only']],
  'src-tauri/src/equipment.rs': [['connecting the PC', 'Windows and Linux only']],
};

const SOURCES = import.meta.glob<string>(
  ['/src/**/*.{ts,tsx,json}', '/src-tauri/src/**/*.rs', '!/src/dev/**', '!/src/**/*.test.{ts,tsx}'],
  { query: '?raw', import: 'default', eager: true }
);

/** The lines a person could read: no comments, Rust tests, or wrapped words. */
function shownLines(path: string, source: string): string[] {
  let text = source.replace(/\r\n/g, '\n');
  if (path.endsWith('.rs')) text = text.split(/\n#\[cfg\(test\)\]\nmod /)[0];
  text = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const call = /\b(onThisSystem|on_this_system)\(/;
  for (let at = call.exec(text); at; at = call.exec(text)) {
    let end = at.index + at[0].length;
    for (let depth = 1; depth > 0 && end < text.length; end++) {
      if (text[end] === '(') depth++;
      else if (text[end] === ')') depth--;
    }
    text = text.slice(0, at.index) + text.slice(end);
  }
  return text.split('\n').filter(says);
}

beforeAll(() => loadCapabilities());

describe('on Android, this device', () => {
  it('has no "computer" or "PC" in the sources that Android could show', () => {
    const found = Object.entries(SOURCES).flatMap(([file, source]) => {
      const path = file.slice(1);
      return shownLines(path, source)
        .filter((line) => !LEFT[path]?.some(([part]) => line.includes(part)))
        .map((line) => `${path}: ${line.trim()}`);
    });
    expect(found, 'wrap in onThisSystem, or list in LEFT with why').toEqual([]);
  });

  it('says so in the message after the page ended', () => {
    expect(noticeFor('memory', false)).toContain('this device may be short of memory');
    expect(says(noticeFor('memory', true))).toBe(false);
  });

  it('says so in Settings → Privacy', () => {
    const drawn = renderToStaticMarkup(
      <>
        <KeepOnDeviceSection onGo={() => undefined} />
        <WhatLeavesSection sectionNames={{}} onGo={() => undefined} />
      </>
    );
    expect(drawn).toContain('Keep everything on this device');
    expect(drawn).toContain('What leaves your device');
    expect(says(drawn)).toBe(false);
    expect(new KeptOnDevice().message).toMatch(/^Keep everything on this device is on/);
  });

  it('is found in Settings’ search by either word', () => {
    for (const query of ['keep everything on this device', 'computer']) {
      const [first] = searchSettings(query, android);
      expect(first?.entry.label, query).toBe('Keep everything on this device');
      expect(first.entry.find ?? first.entry.label).toBe('Keep everything on this device');
    }
    const every = SETTINGS_INDEX.filter((e) => !e.when || e.when(android));
    const shown = every.flatMap((e) => searchSettings(e.label, android).map((m) => m.entry.label));
    expect(shown.filter(says)).toEqual([]);
  });

  it('leaves every sentence as written where there are windows', () => {
    const text = 'Keep everything on this computer. The computer may be short of memory.';
    expect(onThisSystem(text, { ...android, windowed: true })).toBe(text);
    expect(onThisSystem(text, null)).toBe(text);
  });
});
