/**
 * Four small pictures at a time, where Skrin is the whole screen (Android).
 *
 * The web view there answers about five requests at once, in the order asked, and
 * a library read is one of them: beside 60 new posters it waited up to 13 s
 * (GOTCHAS, "On Android a long answer waits behind a page of new pictures"). So a
 * picture is asked for when it has a turn, and the browser's own `loading="lazy"`
 * is done here too: a lazy picture that has a turn but is not asked for yet would
 * keep it for good.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { capabilitiesNow } from '../capabilities';

/** One fewer than the web view answers at once, so that a read finds a place. */
const AT_ONCE = 4;
/** Never answered for this long, its place goes to the next. It may still come. */
const GIVE_BACK_MS = 10_000;
/** How near the screen a picture is asked for, in px: about what Chromium takes for `lazy`. */
const NEAR_PX = 1250;

interface Asking {
  /** Lowest first, by where it is now; null: too far away to be asked for. */
  rank: () => number | null;
  go: () => void;
}

export class Turns {
  private waiting: Asking[] = [];
  private asked = new Map<Asking, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly atOnce: number,
    private readonly giveBackMs: number
  ) {}

  /** Wait for a turn. The answer ends it, waiting or not: loaded, failed or gone. */
  join(asking: Asking): () => void {
    this.waiting.push(asking);
    this.next();
    return () => {
      this.waiting = this.waiting.filter((w) => w !== asking);
      this.giveBack(asking);
    };
  }

  /** Fill the free places: called when one comes free, or something came nearer. */
  next(): void {
    while (this.asked.size < this.atOnce) {
      let best: Asking | null = null;
      let lowest = Infinity;
      for (const w of this.waiting) {
        const rank = w.rank();
        if (rank !== null && rank < lowest) [best, lowest] = [w, rank];
      }
      if (!best) return;
      const chosen = best;
      this.waiting = this.waiting.filter((w) => w !== chosen);
      this.asked.set(
        chosen,
        setTimeout(() => this.giveBack(chosen), this.giveBackMs)
      );
      chosen.go();
    }
  }

  private giveBack(asking: Asking): void {
    const timer = this.asked.get(asking);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.asked.delete(asking);
    this.next();
  }
}

const turns = new Turns(AT_ONCE, GIVE_BACK_MS);
/** Loaded once since Skrin started: made, and perhaps still in the browser's cache. Not waited for. */
const seen = new Set<string>();

const near = new WeakSet<Element>();
let watching: IntersectionObserver | null = null;
function watch(el: Element): void {
  watching ??= new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) near.add(e.target);
        else near.delete(e.target);
      }
      turns.next();
    },
    // `scrollMargin` is for a row that scrolls by itself; a web view that does not know it asks as a picture comes into view.
    { rootMargin: `${NEAR_PX}px`, scrollMargin: `${NEAR_PX}px` } as IntersectionObserverInit
  );
  watching.observe(el);
}

/** How far outside the window, 0 on the screen. */
function distance(el: Element): number {
  const r = el.getBoundingClientRect();
  const dx = Math.max(0, r.left - window.innerWidth, -r.right);
  const dy = Math.max(0, r.top - window.innerHeight, -r.bottom);
  return dx + dy;
}

/**
 * A turn for the small copy at `url`; null for any other picture. `waits`: turns are
 * taken here. `mine`: ask for it now. `over` when it has loaded or failed.
 */
export function useTurn(
  url: string | null,
  lazy: boolean
): { waits: boolean; mine: boolean; img: (el: HTMLImageElement | null) => void; over: (loaded: boolean) => void } {
  const waits = url !== null && capabilitiesNow()?.windowed === false;
  // The element as state: a picture can be drawn later than its card (net/proxy.ts).
  const [el, img] = useState<HTMLImageElement | null>(null);
  const [given, setGiven] = useState<string | null>(null);
  const leave = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    if (!waits || !el || seen.has(url)) return;
    if (lazy) watch(el);
    const left = turns.join({
      // One that is the point of its page goes first.
      rank: () => (!lazy ? -1 : near.has(el) ? distance(el) : null),
      go: () => setGiven(url),
    });
    leave.current = left;
    return () => {
      watching?.unobserve(el);
      near.delete(el);
      left();
    };
  }, [waits, el, url, lazy]);

  return {
    waits,
    mine: !waits || given === url || seen.has(url),
    img,
    over: (loaded) => {
      if (!waits) return;
      if (loaded) seen.add(url);
      else seen.delete(url);
      leave.current?.();
    },
  };
}
