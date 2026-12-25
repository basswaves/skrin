/**
 * No text in Playback details is cut off (INBOX 48): "4K video shrunk ×0.50 to
 * fit the screen" lost its end in the band's two lines. Checked at six screen
 * sizes, on the Overview, on another tab and in the compact panel, with a 4K
 * film shrunk to a smaller screen, and then with every word the band can show.
 */
import { expect, test, type Page } from './test';
import { focused, press } from './kb';

const SIZES = [
  [1280, 720],
  [1440, 900],
  [1536, 864],
  [1707, 1067],
  [1920, 1080],
  [2560, 1440],
] as const;

/** Every word outputCheck.ts `brief` can put in a box, factors at their widest. */
const WORDS = [
  'In a window', '1:1', 'Scaled up ×10.00', 'Shrunk ×0.50',
  'Not known yet', 'SDR', 'Sent as HDR10', 'Converted by the system', 'As mastered',
  'Compressed', 'Shown in SDR', 'Tone mapped',
  'Even', 'Judders', 'Frames left out',
  'Squeezed', '12-bit',
  'Untouched', 'Folded', 'Decoded, folded', 'Decoded',
];

/**
 * The panel's texts that lose a part: clipped in their own box, or past the
 * panel's side. With `words`, each in turn is put in all the band's boxes
 * first; one trip to the page for all of them, which keeps the test short.
 */
function cutText(page: Page, words: string[] | null = null): Promise<string[]> {
  return page.locator('.stats-panel').evaluate((panel, words) => {
    const find = () => {
      const side = panel.getBoundingClientRect();
      const cut: string[] = [];
      for (const el of Array.from(panel.querySelectorAll('*'))) {
        const text = el.textContent?.trim();
        if (!(el instanceof HTMLElement) || !text || !el.checkVisibility()) continue;
        const style = getComputedStyle(el);
        const clips = style.overflowX !== 'visible' || style.overflowY !== 'visible';
        // Half a line: a big font's tails reach a few pixels past a tight
        // line box, which loses no word. The tab's body scrolls on purpose,
        // and says so (details-panel.e2e.ts).
        const half = parseFloat(style.fontSize) / 2;
        const lost =
          clips &&
          !el.classList.contains('sw-body') &&
          (el.scrollHeight > el.clientHeight + half || el.scrollWidth > el.clientWidth + 1);
        const at = el.getBoundingClientRect();
        if (lost || at.right > side.right + 1 || at.left < side.left - 1) cut.push(text);
      }
      return cut;
    };
    if (!words) return find();
    const boxes = panel.querySelectorAll('.sw-v > span');
    return words.flatMap((word) => {
      boxes.forEach((box) => (box.textContent = word));
      return find();
    });
  }, words);
}

async function atEverySize(page: Page, what: string, words: string[] | null = null): Promise<void> {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => cutText(page, words), { message: `${what} at ${width}×${height}` }).toEqual([]);
  }
}

test('no text in Playback details is cut, at the sizes people have', async ({ page }) => {
  await page.goto('/');
  await expect.poll(() => focused(page), { timeout: 30_000 }).toContain('Play');
  // A 4K film drawn on a 1080p screen.
  await page.evaluate(() => {
    const f = window as unknown as { __fakeMpv: { extra: Record<string, unknown> } };
    Object.assign(f.__fakeMpv.extra, {
      'video-params/w': 3840,
      'video-params/h': 2160,
      'osd-dimensions/w': 1920,
      'osd-dimensions/h': 1080,
    });
  });
  await press(page, 'Enter');
  await expect(page.locator('.player')).toBeAttached();
  await press(page, 'f');
  await press(page, 'i');
  const picture = page.locator('.sw-check', { hasText: 'Picture size' }).locator('.sw-v > span');
  await expect(picture).toContainText('Shrunk', { ignoreCase: true });
  await atEverySize(page, 'Overview');

  await press(page, '3');
  await expect(page.locator('.sw-body[data-tab="picture"]')).toBeVisible();
  await atEverySize(page, 'Picture & HDR');

  // Every word the band can show, on both of its layouts. The words stay in the
  // boxes, so each layout's own texts are looked at first.
  await press(page, 'i');
  await expect(page.locator('.stats-panel.compact')).toBeVisible();
  await atEverySize(page, 'compact');
  await atEverySize(page, 'compact, every word', WORDS);

  await press(page, 'i');
  await expect(page.locator('.stats-panel')).toHaveCount(0);
  await press(page, 'i');
  await press(page, '1');
  await expect(page.locator('.sw-body[data-tab="overview"]')).toBeVisible();
  await atEverySize(page, 'Overview, every word', WORDS);
});
