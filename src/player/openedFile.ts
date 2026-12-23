/**
 * Which file the player has open, known by the load and not by its path.
 *
 * mpv does not give a path back as it was given. It tidies it: `D:Films\a.mkv`
 * comes back as `D:\Films\a.mkv`, a doubled separator as one, and inside
 * Skrin's process every path of 260 characters or more comes back with `\\?\`
 * in front. So "is mpv's `path` the one I asked for" said no for a film that
 * was open and playing, and both times stayed at `--:--` with no seeking
 * (GitHub #85, #88).
 *
 * mpv's playlist answers without comparing any text. Every load Skrin sends
 * replaces the whole playlist with one entry, so `playlist-playing-pos` is 0
 * when what plays is the load last sent, and -1 from the moment a load is
 * accepted until its file is started: what plays then is the outgoing film,
 * which is in no playlist any more. The same on mpv 0.37 and 0.42.
 *
 * Plain code with no mpv in it, so a test can drive the order of things.
 */

/** Whether the load last sent is what plays, as mpv's playlist says. */
export type PlayingPos = () => Promise<number | null>;

/** The path of the load mpv accepted last, as Skrin wrote it. */
let asked: string | null = null;
/** The loads sent so far, one after another; never rejects. */
let sent: Promise<void> = Promise.resolve();
let newest = 0;

/**
 * A new wish for the player: a file to open, or nothing (stop). The answer
 * says whether it is still the newest one. Asking a slow drive what a file is
 * can take long enough for another film to be chosen, and the older one must
 * not then be loaded on top of it.
 */
export function newWish(): () => boolean {
  const mine = ++newest;
  return () => mine === newest;
}

/**
 * Send a load for `path`, after any still being sent; left out if a newer
 * wish came while it waited. Rejects as `load` does.
 */
export function sendLoad(path: string, wanted: () => boolean, load: () => Promise<void>): Promise<void> {
  const mine = sent.then(async () => {
    if (!wanted()) return;
    await load();
    asked = path;
  });
  sent = mine.catch(() => undefined);
  return mine;
}

/**
 * The file that is open, by the path Skrin asked for it with; null while
 * nothing of the last load plays (the outgoing film still does, or nothing).
 * `undefined` when this page has sent no load, so only mpv's own path can say:
 * a page started again while a film plays.
 */
export async function openedFile(playingPos: PlayingPos): Promise<string | null | undefined> {
  // A load on its way: mpv may have taken it already, with the answer still
  // to come. Judged by the one before, its film would be turned away for good.
  await sent;
  if (asked === null) return undefined;
  const path = asked;
  const pos = await playingPos();
  return pos !== null && pos >= 0 ? path : null;
}

/** For tests: as a page that has just started. */
export function resetOpenedFile(): void {
  asked = null;
  sent = Promise.resolve();
  newest = 0;
}
