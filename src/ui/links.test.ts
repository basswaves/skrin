import { beforeEach, describe, expect, it, vi } from 'vitest';

const opened: string[] = [];
const calls: string[] = [];
let system = 'Windows';
let television: boolean | 'error' = false;

vi.mock('@tauri-apps/plugin-opener', () => ({
  openUrl: vi.fn(async (url: string) => void opened.push(url)),
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    calls.push(cmd);
    if (cmd === 'plugin:media3|television') {
      if (television === 'error') throw new Error('no such command');
      return { television };
    }
    if (cmd === 'link_qr') return '<svg/>';
    return null;
  }),
}));
vi.mock('../capabilities', () => ({ capabilitiesNow: () => ({ system }) }));
vi.mock('../metadata/tracking', () => ({ qrSource: (svg: string | null) => (svg ? 'data:qr' : null) }));

async function fresh() {
  vi.resetModules();
  return import('./links');
}

describe('openLink', () => {
  beforeEach(() => {
    opened.length = 0;
    calls.length = 0;
  });

  it('opens the browser on a desktop, without asking about a TV', async () => {
    system = 'Windows';
    const links = await fresh();
    await links.openLink('https://skrin.org/');
    expect(opened).toEqual(['https://skrin.org/']);
    expect(calls).not.toContain('plugin:media3|television');
  });

  /** A browser on a TV is no use even where one exists: the address and its QR code. */
  it('shows the address and QR code on an Android TV device', async () => {
    system = 'Android';
    television = true;
    const links = await fresh();
    await links.openLink('https://skrin.org/file-names.html');
    expect(opened).toEqual([]);
    expect(links.shownLinkNow()).toEqual({ url: 'https://skrin.org/file-names.html', qr: 'data:qr' });
  });

  it('opens the browser on an Android phone', async () => {
    system = 'Android';
    television = false;
    const links = await fresh();
    await links.openLink('https://skrin.org/');
    expect(opened).toEqual(['https://skrin.org/']);
  });

  /** No answer (an older build) is not a TV: as before, the browser first. */
  it('opens the browser when Android gives no answer', async () => {
    system = 'Android';
    television = 'error';
    const links = await fresh();
    await links.openLink('https://skrin.org/');
    expect(opened).toEqual(['https://skrin.org/']);
  });
});
