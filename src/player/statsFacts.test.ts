/**
 * The stats panel rebuilt from snapshots recorded on the real player
 * (fixtures/*.facts.json, names taken out by `shareableFacts`). Each panel's
 * whole text is kept beside its snapshot (*.panel.txt): a change to the
 * panel's wording shows up there as a diff to read, not as a guess.
 *
 * To record another: open the panel in the test build, then
 * `kinema_call statsFacts` (selftest.ts) and save the answer here.
 */
import { describe, expect, it } from 'vitest';
import { describeStats, type StatGroup } from './stats';
import { shareableFacts, type StatsFacts } from './statsFacts';

const fixtures = import.meta.glob<StatsFacts>('./fixtures/*.facts.json', {
  eager: true,
  import: 'default',
});

const named = (path: string) => path.replace('./fixtures/', '').replace('.facts.json', '');

function panelText(groups: StatGroup[]): string {
  return groups
    .map((g) =>
      [
        `## ${g.heading}`,
        ...g.rows.map((r) =>
          [
            `${r.warn ? '! ' : ''}${r.label}: ${r.value}`,
            r.note ? `    ${r.note}` : null,
            r.why ? `    why: ${r.why}` : null,
          ]
            .filter(Boolean)
            .join('\n')
        ),
      ].join('\n')
    )
    .join('\n\n');
}

function row(groups: StatGroup[], heading: string, label: string) {
  return groups.find((g) => g.heading === heading)?.rows.find((r) => r.label === label);
}

describe('the stats panel from a recorded snapshot', () => {
  it('has fixtures to replay', () => {
    expect(Object.keys(fixtures).length).toBeGreaterThanOrEqual(3);
  });

  for (const [path, facts] of Object.entries(fixtures)) {
    it(`rebuilds the panel recorded as ${named(path)}`, async () => {
      const { groups, sample } = describeStats(facts);
      await expect(`${panelText(groups)}\n\n## Graph sample\n${JSON.stringify(sample, null, 1)}\n`).toMatchFileSnapshot(
        `./fixtures/${named(path)}.panel.txt`
      );
    });

    it(`keeps names and paths out of ${named(path)}`, () => {
      const text = JSON.stringify(facts);
      expect(text).not.toMatch(/[A-Za-z]:\\\\|\/home\/|\/Users\//);
      expect(facts.display?.name ?? '<screen>').toBe('<screen>');
      expect(facts.device?.name ?? '<device>').toBe('<device>');
      expect(JSON.stringify(shareableFacts(facts))).toBe(text);
    });
  }
});

describe('a situation is a snapshot away', () => {
  const hdr = Object.entries(fixtures).find(([p]) => p.includes('windows-hdr'))?.[1];

  it('an HDR film tone mapped for an SDR screen says so, and what was made', () => {
    const { groups } = describeStats(hdr!);
    expect(row(groups, 'Output check', 'HDR')?.value).toMatch(/tone mapped for an SDR screen/);
    expect(row(groups, 'Colour', 'HDR pipeline')?.value).toMatch(/^tone mapped to SDR/);
  });

  it('the same film on an HDR screen goes as its HDR10 layer, said as a fact of the chain', () => {
    const facts: StatsFacts = {
      ...hdr!,
      screen: hdr!.screen && { ...hdr!.screen, hdr: 'on', link_bits: 10 },
      display: hdr!.display && { ...hdr!.display, screen_hdr: true },
      mpv: {
        ...hdr!.mpv,
        'video-target-params/gamma': 'pq',
        'video-target-params/primaries': 'bt.2020',
        'video-target-params/max-luma': 1000,
      },
    };
    const { groups } = describeStats(facts);
    expect(row(groups, 'Output check', 'HDR')).toMatchObject({
      state: 'info',
      value: 'Dolby Vision profile 8, sent as HDR10',
    });
  });

  it('a screen at 24 Hz plays a 24 fps film without judder', () => {
    const facts: StatsFacts = {
      ...hdr!,
      mpv: { ...hdr!.mpv, 'display-fps': 24, 'estimated-display-fps': null },
      screen: hdr!.screen && { ...hdr!.screen, exact_rate: 24 },
    };
    const { groups } = describeStats(facts);
    expect(row(groups, 'Output check', 'Motion')).toMatchObject({ state: 'ok', value: '✓ even, 24 fps on 24 Hz' });
    expect(row(groups, 'Display', 'Cadence')?.value).toMatch(/^1:1/);
  });
});

describe('shareableFacts', () => {
  it('takes out the screen, the sound device and the sound server by name, and mpv’s device id', () => {
    const facts = Object.values(fixtures)[0];
    const named: StatsFacts = {
      ...facts,
      mpv: { ...facts.mpv, 'audio-device': 'wasapi/{0.0.0.00000000}.{1234}' },
      display: facts.display && { ...facts.display, name: 'A Living Room TV', id: 'MONITOR\\ABC1234' },
      device: facts.device && { ...facts.device, name: 'Receiver (HDMI)', id: '{0.0.0.00000000}.{1234}' },
      server: { name: 'alsa_output.pci-0000_00_1f.3.hdmi-stereo', channels: 2 },
    };
    const text = JSON.stringify(shareableFacts(named));
    for (const name of ['Living Room', 'ABC1234', 'Receiver', '{1234}', 'alsa_output']) {
      expect(text).not.toContain(name);
    }
    expect(text).toContain('"audio-device":"wasapi/<device>"');
  });
});
