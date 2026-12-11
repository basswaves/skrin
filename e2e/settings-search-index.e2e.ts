/**
 * Settings' search list (settingsIndex.ts) against what each section really
 * shows, on every kind of system the mock can be: a setting on the screen
 * that search cannot find, a search result that lands nowhere, or a result
 * offered where the section leaves the setting out, fails here.
 *
 * The list is written by hand because only the open section is drawn (its
 * header says why); this is what keeps it true. Adding a setting: add its
 * row, then its entry in settingsIndex.ts. Text on the screen that is not a
 * setting of its own goes in NOT_SETTINGS below, with why.
 */
import { expect, test, type Page } from '@playwright/test';
import { press } from './kb';

/** On the screen but not searched for, each with why. Compared ignoring case. */
const NOT_SETTINGS: Record<string, string> = {
  // Headings over settings that search finds by their own names.
  Screen: 'heading over the screen-switching rows',
  Screens: 'heading over Your equipment’s screens',
  Sound: 'heading over the sound rows and Your equipment’s sound devices',
  Updates: 'heading over Look for new versions',
  Discord: 'heading over Show what I am watching on Discord',
  'How Skrin finds them': 'heading over the intro lookups',
  'Skrin listens for them': 'heading over Detect intros and credits',
  'Times shared by other viewers': 'heading over Look up TheIntroDB and Look up IntroDB',
  // Lists of what is there, not settings.
  'Seen before, not connected now': 'Your equipment’s list of devices',
  'Here more than once': 'the library’s duplicate files',
  // Parts of a setting search finds by its name.
  'OpenSubtitles username': 'OpenSubtitles’ login',
  Password: 'OpenSubtitles’ login',
  'From a server': 'part of Bring in what you watched elsewhere',
  'The server’s address': 'part of Bring in what you watched elsewhere',
  'API key': 'part of Bring in what you watched elsewhere',
  'Whose history': 'part of Bring in what you watched elsewhere',
  'Proxy address': 'part of Send Skrin’s lookups through a proxy',
  // Developer tools: made for a mouse, for working on Skrin itself.
  'SIMKL app ID': 'developer tools',
  'Trakt client ID': 'developer tools',
  'Trakt client secret': 'developer tools',
};

/**
 * Entries whose setting is drawn only once there is something to show, which
 * the mock's fresh library does not have.
 */
const DRAWN_WITH_DATA: Record<string, string> = {
  'Saved network logins': 'only once a network login is saved',
  'Continue where you stopped on another device': 'only while Trakt is connected',
};

const SYSTEMS = {
  windows: {},
  linux: { kinemaMockSystem: 'linux' },
  'linux that can switch the screen': { kinemaMockSystem: 'linux', kinemaMockLinuxSwitch: '1' },
  android: { kinemaMockSystem: 'android' },
};

function focused(page: Page): Promise<string | undefined> {
  return page.evaluate(() => document.querySelector('.focused')?.textContent?.trim());
}

/** What is wrong between the open section and the search list, as words. */
function problems(page: Page, section: string): Promise<string[]> {
  return page.evaluate(
    async ({ section, notSettings, withData }) => {
      const load = (p: string) => import(/* @vite-ignore */ p);
      const { SETTINGS_INDEX } = await load('/src/ui/settingsIndex.ts');
      const { SECTION_NAMES } = await load('/src/ui/settingsSections.ts');
      const { controlFor } = await load('/src/ui/settingsLanding.ts');
      const { capabilitiesNow } = await load('/src/capabilities.ts');
      type Entry = {
        section: string;
        label: string;
        find?: string;
        when?: (can: unknown) => boolean;
      };
      const squash = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase().replace('&', 'and');
      const can = capabilitiesNow();
      const root = document.querySelector('.settings-content');
      if (!root) return ['no section drawn'];
      const mine = (SETTINGS_INDEX as Entry[]).filter((e) => SECTION_NAMES[e.section] === section);
      const shown = mine.filter((e) => !e.when || e.when(can));
      const hidden = mine.filter((e) => e.when && !e.when(can));
      const out: string[] = [];
      for (const e of shown) {
        if (e.label in withData) continue;
        if (!controlFor(root, e.find ?? e.label))
          out.push(`search offers "${e.label}", not on the screen`);
      }
      // A left-out entry whose own text is drawn, unless a shown one lands there too.
      const landed = new Set(shown.map((e) => squash(e.find ?? e.label)));
      for (const e of hidden) {
        const text = e.find ?? e.label;
        if (!landed.has(squash(text)) && controlFor(root, text))
          out.push(`"${e.label}" is on the screen, search leaves it out here`);
      }
      // Every heading, row and field drawn: a setting's name, or said why not.
      // A setting's name may go on with a note, or with the device it is for.
      const settings = mine.flatMap((e) => [e.label, e.find ?? e.label]).map(squash);
      const others = [
        ...Object.keys(notSettings),
        ...Object.values(SECTION_NAMES as Record<string, string>),
      ].map(squash);
      const named = (text: string) =>
        settings.some((n) =>
          [n, `${n} (`, `${n}?`, `${n} for `].some(
            (s) => text.startsWith(s) && (s !== n || text === n)
          )
        ) || others.some((n) => text === n || text.startsWith(`${n} (`));
      for (const el of Array.from(
        root.querySelectorAll('h2, h3, .choice-label, .settings-field > span')
      )) {
        const text = squash(el.textContent ?? '');
        if (text && !named(text))
          out.push(`"${el.textContent?.trim()}" is on the screen, search cannot find it`);
      }
      return out;
    },
    { section, notSettings: NOT_SETTINGS, withData: DRAWN_WITH_DATA }
  );
}

for (const [system, flags] of Object.entries(SYSTEMS)) {
  test(`${system}: Settings search finds every setting a section shows, and nothing else`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.addInitScript(
      (f) => {
        localStorage.removeItem('kinemaMockSystem');
        localStorage.removeItem('kinemaMockLinuxSwitch');
        for (const [k, v] of Object.entries(f)) localStorage.setItem(k, v);
      },
      flags as Record<string, string>
    );
    await page.goto('/');
    await expect.poll(() => focused(page)).toBeTruthy();
    await press(page, 'ArrowUp', 2);
    for (let i = 0; i < 8 && (await focused(page)) !== 'Settings'; i++)
      await press(page, 'ArrowRight');
    await press(page, 'Enter');
    const nav = page.locator('.settings-nav button');
    await expect(nav.first()).toBeVisible();
    const sections = (await nav.allTextContents()).map((t) => t.trim()).filter(Boolean);
    expect(sections.length).toBeGreaterThan(5);
    for (const section of sections) {
      await nav.getByText(section, { exact: true }).click();
      await expect(page.locator('.settings-nav button.active')).toHaveText(section);
      // Sections that ask something first draw late: wait until it holds.
      await expect.poll(() => problems(page, section), { message: section }).toEqual([]);
    }
  });
}
