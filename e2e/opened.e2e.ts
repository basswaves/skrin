/**
 * Videos opened from outside the app (opened.rs, LOCAL-MEDIA.md phase 1): a
 * file Skrin was started for, one a second Skrin passes on while this one
 * runs, and files dropped on the window. Keyboard only, as everywhere.
 */
import { expect, test, type Page } from '@playwright/test';
import { pause } from './kb';

/** Presses far enough apart that the app sees two (docs/GOTCHAS.md). */
async function press(page: Page, key: string, times = 1): Promise<void> {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key);
    await pause(page, 150, 'input pacing, as press()');
  }
}

interface Mock {
  openVideo: (path: string) => void;
  dropFiles: (paths: string[]) => void;
  looseProgress: Map<string, { position: number; duration?: number | null }>;
}

function mpv(page: Page): Promise<{ path: string | null; position: number }> {
  return page.evaluate(() => {
    const f = (window as unknown as { __fakeMpv: { path: string | null; position: number } })
      .__fakeMpv;
    return { path: f.path, position: f.position };
  });
}

async function playheadTo(page: Page, seconds: number): Promise<void> {
  await page.evaluate((s) => {
    (window as unknown as { __fakeMpv: { position: number } }).__fakeMpv.position = s;
  }, seconds);
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThanOrEqual(seconds);
  // The player hears of the new position on the fake mpv's next tick.
  await pause(page, 700, "the player hears of the new position on the fake mpv's next tick");
}

const powerActions = (page: Page) =>
  page.evaluate(() => (window as unknown as { __powerActions?: string[] }).__powerActions ?? []);

const HOLIDAY = 'D:\\Videos\\Holiday 2019.mkv';
const EPISODE = 'C:\\fixture\\Example Show\\Season 1\\Example.Show.S01E02.mkv';

/** Back out of the player: the first Back may only take the controls down. */
async function backOut(page: Page, done: () => Promise<boolean>): Promise<void> {
  await expect
    .poll(async () => {
      if (await done()) return true;
      await press(page, 'Escape');
      return done();
    })
    .toBe(true);
}

test('started for a video: the player first, and Skrin closes when Back is pressed', async ({
  page,
}) => {
  await page.addInitScript((path) => {
    localStorage.removeItem('kinemaMockSystem');
    localStorage.setItem('kinemaMockOpen', path);
  }, HOLIDAY);
  await page.goto('/');

  await expect(page.locator('.player')).toBeAttached();
  // Home was never drawn beneath it first.
  await expect(page.locator('.home')).toHaveCount(0);
  await expect.poll(async () => (await mpv(page)).path).toBe(HOLIDAY);
  await expect(page.locator('.player-label')).toContainText('Holiday 2019');
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(0.5);
  await playheadTo(page, 600);

  await backOut(page, async () => (await powerActions(page)).includes('close'));
  // Black while it closes, never Home; and where it was left is kept.
  await expect(page.locator('.home')).toHaveCount(0);
  const kept = await page.evaluate(
    (path) =>
      (window as unknown as { __kinemaMock: Mock }).__kinemaMock.looseProgress.get(path)?.position ??
      0,
    HOLIDAY
  );
  expect(kept).toBeGreaterThanOrEqual(600);
});

test('already running: a passed-on video plays over Home, resumes, and a dropped one takes its place', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.removeItem('kinemaMockSystem');
    localStorage.removeItem('kinemaMockOpen');
  });
  await page.goto('/');
  await expect(page.locator('.home')).toBeAttached();

  // A second Skrin, started for a video outside the library, passes it on.
  await page.evaluate(
    (path) => (window as unknown as { __kinemaMock: Mock }).__kinemaMock.openVideo(path),
    HOLIDAY
  );
  await expect(page.locator('.player')).toBeAttached();
  await expect.poll(async () => (await mpv(page)).path).toBe(HOLIDAY);
  await expect(page.locator('.player-label')).toContainText('Holiday 2019');
  await playheadTo(page, 600);

  // Back goes back to Home, as it was: Skrin was not started for this one.
  await backOut(page, async () => (await page.locator('.home').count()) > 0);
  expect(await powerActions(page)).not.toContain('close');

  // The same video again resumes where it was left.
  await page.evaluate(
    (path) => (window as unknown as { __kinemaMock: Mock }).__kinemaMock.openVideo(path),
    HOLIDAY
  );
  await expect(page.locator('.resume-toast')).toContainText('Resumed from 10:0');
  expect((await mpv(page)).position).toBeGreaterThanOrEqual(600);

  // Dropped on the window: what is not a video is passed over, and a library
  // episode plays as itself, in place of the one playing.
  await page.evaluate(
    (paths) => (window as unknown as { __kinemaMock: Mock }).__kinemaMock.dropFiles(paths),
    ['D:\\notes.txt', EPISODE]
  );
  await expect.poll(async () => (await mpv(page)).path).toBe(EPISODE);
  await expect(page.locator('.player-label')).toContainText('S01E02');
  await expect(page.getByRole('button', { name: /^Previous episode/ })).toBeAttached();

  // It took the other's place: one Back is Home.
  await backOut(page, async () => (await page.locator('.home').count()) > 0);
});

test('a video outside the library steps to the files beside it: keys, remote and mouse', async ({
  page,
}) => {
  await page.addInitScript((path) => {
    localStorage.removeItem('kinemaMockSystem');
    localStorage.setItem('kinemaMockOpen', path);
  }, HOLIDAY);
  await page.goto('/');
  await expect(page.locator('.player')).toBeAttached();
  await expect.poll(async () => (await mpv(page)).path).toBe(HOLIDAY);

  // Both neighbours in the folder are offered, by their own names.
  await expect(page.getByRole('button', { name: 'Previous file: Beach' })).toBeAttached();
  await expect(page.getByRole('button', { name: 'Next file: Holiday 2020' })).toBeAttached();

  // `n` on a keyboard: the next file, as a video of its own.
  await press(page, 'n');
  await expect.poll(async () => (await mpv(page)).path).toBe('D:\\Videos\\Holiday 2020.mkv');
  await expect(page.locator('.player-label')).toContainText('Holiday 2020');
  // The last in the folder: nothing after it.
  await expect(page.getByRole('button', { name: /^Previous file/ })).toBeAttached();
  await expect(page.getByRole('button', { name: /^Next file/ })).toHaveCount(0);

  // A remote's transport key goes back.
  await press(page, 'MediaTrackPrevious');
  await expect.poll(async () => (await mpv(page)).path).toBe(HOLIDAY);

  // D-pad: Down into the controls, then along to Previous file and OK.
  await press(page, 'ArrowDown');
  const previous = page.getByRole('button', { name: 'Previous file: Beach' });
  await expect
    .poll(async () => {
      if (await previous.evaluate((el) => el.classList.contains('focused'))) return true;
      await press(page, 'ArrowLeft');
      return previous.evaluate((el) => el.classList.contains('focused'));
    })
    .toBe(true);
  await press(page, 'Enter');
  await expect.poll(async () => (await mpv(page)).path).toBe('D:\\Videos\\Beach.mkv');
  await expect(page.getByRole('button', { name: /^Previous file/ })).toHaveCount(0);

  // A mouse on the Next button.
  await page.mouse.move(400, 300);
  await page.getByRole('button', { name: 'Next file: Holiday 2019' }).click();
  await expect.poll(async () => (await mpv(page)).path).toBe(HOLIDAY);
});

/*
 * First start stored `C:\\/…` in 0.26.0 and 0.27.0, and "Open with" did not know
 * those films as the library's: their places were kept by path. They are
 * the library's now, and are resumed there, from Play and from outside.
 */
test('a library film stopped through "Open with" before the library knew it goes on from there', async ({
  page,
}) => {
  const FILM = 'C:\\fixture\\Example Film (2017)';
  await page.addInitScript(() => {
    localStorage.removeItem('kinemaMockSystem');
    localStorage.removeItem('kinemaMockOpen');
    localStorage.setItem('kinemaMockWriting', 'first-start');
  });
  await page.goto('/');
  await expect(page.locator('.home')).toBeAttached();
  await page.evaluate(
    ([episode, film]) => {
      const { looseProgress } = (window as unknown as { __kinemaMock: Mock }).__kinemaMock;
      looseProgress.set(episode as string, { position: 600, duration: 1500 });
      looseProgress.set(film as string, { position: 2400, duration: 6000 });
    },
    [
      EPISODE,
      `${FILM}\\Example.Film.2017.IMAX.2160p.UHD.BluRay.REMUX.DV.HDR.HEVC.TrueHD.7.1.Atmos-GRP.mkv`,
    ]
  );

  // From outside: the library's episode, at the place kept by its path.
  await page.evaluate(
    (path) => (window as unknown as { __kinemaMock: Mock }).__kinemaMock.openVideo(path),
    EPISODE
  );
  await expect(page.locator('.resume-toast')).toContainText('Resumed from 10:0');
  await expect(page.locator('.player-label')).toContainText('S01E02');
  await backOut(page, async () => (await page.locator('.home').count()) > 0);

  // From the library: the page says so before Play does it.
  await page.getByRole('button', { name: 'Movies' }).first().click();
  await page.locator('.search .card', { hasText: 'Example Film' }).first().click();
  await expect(page.locator('.detail h1')).toHaveText('Example Film');
  await page.getByRole('button', { name: 'Resume from 40:00' }).click();
  await expect(page.locator('.resume-toast')).toContainText('Resumed from 40:0');
  await expect.poll(async () => (await mpv(page)).path).toContain('C:\\/fixture');
});

/*
 * The drive sleeps, and Play is pressed on the film's page before it answers.
 * The page must not be looking at the file then: Play's own look would be
 * turned away, and the film refused, or started over and its place lost.
 */
test('a sleeping drive: Play pressed before it answers opens the film at the place kept by its path', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.removeItem('kinemaMockSystem');
    localStorage.removeItem('kinemaMockOpen');
    localStorage.setItem('kinemaMockWriting', 'first-start');
    localStorage.setItem('kinemaMockDrive', 'asleep');
  });
  await page.goto('/');
  await expect(page.locator('.home')).toBeAttached();
  await page.evaluate(() => {
    const { looseProgress } = (window as unknown as { __kinemaMock: Mock }).__kinemaMock;
    looseProgress.set(
      'C:\\fixture\\Example Film (2017)\\Example.Film.2017.IMAX.2160p.UHD.BluRay.REMUX.DV.HDR.HEVC.TrueHD.7.1.Atmos-GRP.mkv',
      { position: 2400, duration: 6000 }
    );
  });
  await page.getByRole('button', { name: 'Movies' }).first().click();
  await page.locator('.search .card', { hasText: 'Example Film' }).first().click();
  await expect(page.locator('.detail h1')).toHaveText('Example Film');
  await pause(page, 700, 'the page asks what it needs before Play is pressed');
  await page.locator('.detail-play').click();
  await expect(page.locator('.player')).toBeAttached();
  await pause(page, 700, 'the drive is still asleep while the player asks');
  expect((await mpv(page)).path).toBeNull();

  await page.evaluate(() => (window as unknown as { __wakeDrive: () => void }).__wakeDrive());
  await expect(page.locator('.resume-toast')).toContainText('Resumed from 40:0');
  await expect.poll(async () => (await mpv(page)).path).toContain('C:\\/fixture');
  expect((await mpv(page)).position).toBeGreaterThanOrEqual(2400);
});

test('a film replaced since the library was scanned starts at the start, not at the place of the old one', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.removeItem('kinemaMockSystem');
    localStorage.removeItem('kinemaMockOpen');
    localStorage.setItem('kinemaMockReplaced', '1');
  });
  await page.goto('/');
  await expect(page.locator('.home')).toBeAttached();
  await page.evaluate((path) => {
    const mock = (window as unknown as { __kinemaMock: Mock }).__kinemaMock;
    mock.looseProgress.set(path, { position: 600, duration: 1500 });
    mock.openVideo(path);
  }, EPISODE);
  await expect.poll(async () => (await mpv(page)).path).toBe(EPISODE);
  await expect.poll(async () => (await mpv(page)).position).toBeGreaterThan(0.5);
  expect((await mpv(page)).position).toBeLessThan(60);
  await expect(page.locator('.resume-toast')).toHaveCount(0);
});
