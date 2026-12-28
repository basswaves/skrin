// @vitest-environment node
/**
 * The parser as it is built into the app answers as the one these tests run.
 * Minified, it did not: guessit orders its rules by the names of their classes,
 * and in the app only, `S01E04 - The Name` gave the episode's name as the title.
 */
import { guessit } from 'guessit-js';
import { build, type Rollup } from 'vite';
import { expect, it } from 'vitest';

const NAMES = [
  '04 - The Quiet Harbour.mkv',
  'S01E04 - The Quiet Harbour.mkv',
  '1x04 - The Quiet Harbour.mkv',
  'E04 - The Quiet Harbour.mkv',
  'Episode 4 - The Quiet Harbour.mkv',
  'S01E04 The Quiet Harbour.mkv',
  'S01E04.The.Quiet.Harbour.1080p.WEB-DL.x264-GRP.mkv',
  '4. Two Bells 1080p.mkv',
  'Lantern Road - 12.mkv',
  'Lantern Road - S02E05 - The Lamp.mkv',
  'Lantern.Road.S01E01E02.1080p.WEB-DL.x264-GRP.mkv',
  'Lantern Road 2023-01-15.mkv',
  'Lantern Road - The Quiet Harbour.mkv',
  'The Quiet Harbour.mkv',
  'Pilot.mkv',
  'The.Quiet.Harbour.2013.2160p.UHD.BluRay.REMUX.HDR.DTS-HD.MA.5.1-GRP.mkv',
  'The Quiet Harbour (2013) [Directors Cut].mkv',
  '01 - The Quiet Harbour (1977).mkv',
  '[Grp] Lantern Road - 03 [1080p][ABCD1234].mkv',
  'Lantern Road Part 2.mkv',
  'Lantern Road (2005)',
  'Season 1',
];

it('reads names as the unminified one does', { timeout: 60_000 }, async () => {
  // With the app's own vite.config.ts, minified as `vite build` does.
  const built = (await build({
    logLevel: 'silent',
    build: {
      write: false,
      minify: 'esbuild',
      lib: { entry: 'node_modules/guessit-js/dist/guessit-js.js', formats: ['es'], fileName: 'g' },
    },
  })) as Rollup.RollupOutput[];
  const code = encodeURIComponent(built[0].output[0].code);
  const made = (await import(/* @vite-ignore */ `data:text/javascript,${code}`)) as { guessit: typeof guessit };
  const plain = (answer: unknown) => JSON.parse(JSON.stringify(answer)) as unknown;
  for (const name of NAMES) {
    for (const type of ['episode', 'movie'] as const) {
      expect(plain(made.guessit(name, { type })), `${type}: ${name}`).toEqual(plain(guessit(name, { type })));
    }
  }
});
