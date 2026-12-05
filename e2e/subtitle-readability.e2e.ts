/**
 * Subtitle colour, outline and shadow (round 14 D5, GitHub #38;
 * subtitleStyle.ts, SubtitlesSettings.tsx), by keys alone: chosen in
 * Settings, kept for this screen, and put on mpv as the next film starts.
 */
import { expect, test, type Page } from '@playwright/test';
import { mpv, press } from './kb';

function focused(page: Page): Promise<string | undefined> {
  return page.evaluate(() => {
    const el = document.querySelector('.focused');
    return el instanceof HTMLInputElement ? `[${el.placeholder}]` : el?.textContent?.trim();
  });
}

function sets(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    (
      window as unknown as { __fakeMpv: { commands: { name: string; args: string[] }[] } }
    ).__fakeMpv.commands
      .filter((c) => c.name === 'set')
      .map((c) => c.args.join('='))
  );
}

/** Settings' search box: type, then OK twice lands on the chosen value. */
async function findSetting(page: Page, words: string, row: string): Promise<void> {
  await press(page, 'ArrowUp');
  await expect.poll(() => focused(page)).toBe('[Search settings]');
  await page.keyboard.type(words);
  await expect(page.locator('.settings-search-result').first()).toContainText(row);
  await press(page, 'Enter');
  await press(page, 'Enter');
}

test('yellow, a strong outline and a shadow, chosen by keys, reach mpv on the next film', async ({
  page,
}) => {
  const day = new Date('2026-10-01T12:00:00');
  await page.clock.setFixedTime(day);
  await page.addInitScript(() => localStorage.removeItem('kinemaMockSystem'));
  await page.goto('/');
  await expect.poll(() => focused(page)).toContain('Play');
  await page.clock.setSystemTime(day);

  // Home → Settings, the ring on the section list.
  await press(page, 'ArrowUp', 2);
  for (let i = 0; i < 6 && (await focused(page)) !== 'Settings'; i++) await press(page, 'ArrowRight');
  await press(page, 'Enter');
  await press(page, 'ArrowDown');
  await expect.poll(() => focused(page)).toBe('Library');

  await findSetting(page, 'yellow', 'Subtitle colour');
  await expect.poll(() => focused(page)).toContain('White');
  await press(page, 'ArrowRight');
  await expect.poll(() => focused(page)).toContain('Yellow');
  await press(page, 'Enter');
  // Down to the outline and the shadow rows, each to its second choice.
  for (const want of ['Strong', 'On']) {
    await press(page, 'ArrowDown');
    await press(page, 'ArrowRight');
    await expect.poll(() => focused(page)).toContain(want);
    await press(page, 'Enter');
  }
  const stored = () =>
    page.evaluate(async (m) => {
      const api = await import(/* @vite-ignore */ m);
      return (await api.getSetting('subtitle_style')) as string | null;
    }, '/src/metadata/api.ts');
  await expect.poll(stored).toContain('"colour":"yellow","outline":"strong","shadow":true');

  // Back to Home (a reload would lose the mock's settings), and play: the
  // style is put on as the file starts.
  for (let i = 0; i < 4 && !(await page.locator('.hero').count()); i++) await press(page, 'Escape');
  for (let i = 0; i < 6 && !(await focused(page))?.includes('Play'); i++) await press(page, 'ArrowUp');
  await expect.poll(() => focused(page)).toContain('Play');
  await press(page, 'Enter');
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(0.5);
  await expect.poll(() => sets(page)).toContain('sub-color=#FFFF00');
  expect(await sets(page)).toContain('sub-border-size=5');
  expect(await sets(page)).toContain('sub-shadow-offset=2');
});
