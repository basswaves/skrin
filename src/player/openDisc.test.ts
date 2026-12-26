/** Opening a disc takes two commands: what happens to the player between them. */
import { beforeEach, expect, it, vi } from 'vitest';

const { sent, held } = vi.hoisted(() => ({
  sent: [] as string[],
  /** Runs while mpv is being told which disc, before it answers. */
  held: { during: async () => undefined as void },
}));
vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<object>()),
  invoke: async (name: string) =>
    name === 'disc_source' ? { disc: true, languages: {}, log_mark: 0, other_size: false } : null,
}));
vi.mock('tauri-plugin-libmpv-api', () => ({
  listenEvents: vi.fn(),
  command: async (name: string, args: string[] = []) => {
    sent.push([name, ...args].join(' '));
    if (args[0] === 'bluray-device') await held.during();
  },
}));

import { openFile, stopPlayback } from './engine';

beforeEach(() => {
  sent.length = 0;
  held.during = async () => undefined;
});

it('a disc is named, then loaded', async () => {
  await openFile('D:\\Disc', 600);
  expect(sent).toEqual(['set bluray-device D:\\Disc', 'loadfile bd:// replace -1 start=600']);
});

it('the player closes between the two: the disc does not start behind Home', async () => {
  held.during = () => stopPlayback();
  await openFile('D:\\Disc', null);
  expect(sent).toEqual(['set bluray-device D:\\Disc', 'stop']);
});
