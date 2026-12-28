/**
 * Playwright's `test`, with a page that says what happened to it. Every flow
 * imports from here (eslint holds it to that).
 *
 * A flow that failed on its first wait used to leave "Received: ''" and
 * nothing to tell a page that never got its scripts from one that drew and
 * never set the ring (round 21, H). Now a failed one leaves in its folder
 * under test-results/:
 *   page-log.txt   console, page errors, navigations, requests that failed or
 *                  were refused, and those never answered, with times
 *   page.html      the document as it was at the end
 * Nothing is written for a flow that passes.
 *
 * A load that lost a request to a change of network is done again (loadAgain.ts).
 */
import { test as base, type Page, type Request } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { loadAgainAfterANetworkChange } from './loadAgain';

export * from '@playwright/test';

/** What the page itself can say, or why it cannot. */
async function askPage<T>(ask: Promise<T>): Promise<T | string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<string>((done) => {
    timer = setTimeout(() => done('(the page did not answer in 5 s)'), 5000);
  });
  try {
    return await Promise.race([ask, late]);
  } catch (e) {
    return `(the page could not be asked: ${e instanceof Error ? e.message : String(e)})`;
  } finally {
    clearTimeout(timer);
  }
}

/** Follow `page` from now on; the returned function gives the account so far. */
function follow(page: Page): () => string[] {
  const began = Date.now();
  const lines: string[] = [];
  const open = new Map<Request, number>();
  let answered = 0;
  const at = () => `${((Date.now() - began) / 1000).toFixed(3).padStart(8)}  `;
  const say = (what: string) => lines.push(at() + what);
  page.on('console', (m) => say(`console.${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => say(`page error: ${e.stack ?? e.message}`));
  page.on('crash', () => say('the page crashed'));
  page.on('framenavigated', (f) => f === page.mainFrame() && say(`navigated: ${f.url()}`));
  page.on('domcontentloaded', () => say('DOMContentLoaded'));
  page.on('load', () => say('load'));
  page.on('websocket', (ws) => {
    say(`websocket open: ${ws.url()}`);
    ws.on('framereceived', (f) => say(`websocket said: ${String(f.payload).slice(0, 300)}`));
    ws.on('close', () => say('websocket closed'));
  });
  page.on('request', (r) => open.set(r, Date.now()));
  page.on('requestfinished', (r) => {
    open.delete(r);
    answered++;
  });
  page.on('requestfailed', (r) => {
    open.delete(r);
    const why = r.failure()?.errorText ?? '';
    say(`request failed: ${r.url()} ${why}`);
    // Was the server there at that moment, for another program than the browser?
    if (why.includes('CONNECTION'))
      fetch(r.url()).then(
        (a) => say(`  the test asked for it too: answered ${a.status}`),
        (e: Error) => say(`  the test asked for it too: ${String(e.cause ?? e)}`)
      );
  });
  page.on('response', (r) => r.status() >= 400 && say(`answered ${r.status()}: ${r.url()}`));
  return () => [
    ...lines,
    `${at()}the test ended; ${answered} requests answered, ${open.size} not`,
    ...[...open].map(([r, since]) => `          never answered, asked at ${((since - began) / 1000).toFixed(3)}: ${r.url()}`),
  ];
}

export const test = base.extend({
  page: async ({ page }, run, testInfo) => {
    const account = follow(page);
    const again: string[] = [];
    loadAgainAfterANetworkChange(page, (text) => {
      again.push(text);
      console.warn(`${testInfo.titlePath.join(' > ')}: ${text}`);
    });
    await run(page);
    if (testInfo.status === testInfo.expectedStatus) return;
    const lines = [`began ${testInfo.titlePath.join(' > ')}`, ...account(), ...again];
    const html = await askPage(page.content());
    writeFileSync(testInfo.outputPath('page-log.txt'), lines.join('\n') + '\n');
    writeFileSync(testInfo.outputPath('page.html'), html);
  },
});
