/**
 * A network that changes while a page loads (a VPN that reconnects) makes Edge
 * drop every request under way, also to 127.0.0.1: the page is left without
 * some of its modules and no wait is long enough. It is loaded again, for this
 * one error and no other, and the run says so (docs/GOTCHAS.md).
 */
export const LOST_TO_THE_NETWORK = 'net::ERR_NETWORK_CHANGED';
/** Loads of one page at most; a network that goes on changing fails the flow. */
const TRIES = 3;

interface Lost {
  failure(): { errorText: string } | null;
}

export interface LoadingPage {
  on(event: 'requestfailed', heard: (request: Lost) => void): unknown;
  goto(url: string, options?: object): Promise<unknown>;
  reload(options?: object): Promise<unknown>;
}

/** A moment for the network to settle before the next load. */
const SETTLE_MS = 1000;

export function loadAgainAfterANetworkChange(
  page: LoadingPage,
  say: (text: string) => void,
  settleMs = SETTLE_MS
): void {
  let lost = 0;
  page.on('requestfailed', (r) => {
    if (r.failure()?.errorText === LOST_TO_THE_NETWORK) lost++;
  });
  const again = async (load: () => Promise<unknown>): Promise<unknown> => {
    for (let tries = 1; ; tries++) {
      const before = lost;
      let answer: unknown;
      let failed: unknown;
      try {
        answer = await load();
      } catch (e) {
        failed = e;
      }
      const dropped = lost > before || String(failed).includes(LOST_TO_THE_NETWORK);
      if (!dropped || tries >= TRIES) {
        if (failed !== undefined) throw failed;
        return answer;
      }
      say(`the page lost a request to ${LOST_TO_THE_NETWORK}: loading it again (load ${tries + 1})`);
      await new Promise((settled) => setTimeout(settled, settleMs));
    }
  };
  const goto = page.goto.bind(page);
  const reload = page.reload.bind(page);
  page.goto = (url, options) => again(() => goto(url, options));
  page.reload = (options) => again(() => reload(options));
}
