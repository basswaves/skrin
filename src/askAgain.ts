/**
 * A question that must be answered, asked again until it is.
 *
 * An `invoke` can be lost on Android and then neither answers nor fails
 * (docs/GOTCHAS.md, "One lost answer…"), so whatever waits for it waits for
 * good. Only for what may be asked twice: a plain read, or a command that gives
 * the same page the same answer again (`THIS_PAGE`).
 */

/** Unanswered for this long, it is asked for again; each wait is twice the last, up to a minute.
 * What may take longer by itself (a drive waking up, a screen changing mode) brings its own. */
const FIRST_WAIT_MS = 2_000;
const LONGEST_WAIT_MS = 60_000;

/**
 * This page, as Rust knows it from the one before or after it. What is told
 * once only is told again to the page it was told to (`page_life.rs`).
 */
export const THIS_PAGE = `${Date.now()}-${Math.random()}`;

/** The first answer to come, or the first refusal. `what` is for the log. */
export function askUntilAnswered<T>(
  what: string,
  ask: () => Promise<T>,
  firstWait = FIRST_WAIT_MS
): Promise<T> {
  return new Promise((answer, refuse) => {
    let timer: ReturnType<typeof setTimeout>;
    const over = () => clearTimeout(timer);
    const askFor = (wait: number) => {
      ask().then(
        (value) => {
          over();
          answer(value);
        },
        (e) => {
          over();
          refuse(e);
        }
      );
      timer = setTimeout(() => {
        console.warn(`${what}: nothing heard for ${wait / 1000} s, asked again`);
        askFor(Math.min(wait * 2, LONGEST_WAIT_MS));
      }, wait);
    };
    askFor(firstWait);
  });
}

/** Waits for `done` this long at most: for what should be over first but must not hold up a start. */
export async function atMost(ms: number, what: string, done: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((go) => {
    timer = setTimeout(() => {
      console.warn(`${what}: nothing heard for ${ms / 1000} s; going on without it`);
      go();
    }, ms);
  });
  try {
    await Promise.race([done, late]);
  } finally {
    clearTimeout(timer);
  }
}
