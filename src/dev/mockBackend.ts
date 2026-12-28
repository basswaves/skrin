/**
 * A stand-in backend, so the whole UI runs in an ordinary browser.
 *
 * **Development only.** `main.tsx` imports this solely when the dev server is
 * started with `VITE_KINEMA_MOCK=1` (`npm run dev:mock`); the condition is a
 * compile-time constant in a production build, so none of it ships.
 *
 * Why it exists: nearly every bug in this codebase's history was invisible
 * until someone sat in front of the real app — above all the D-pad ones, which
 * only show with the mouse untouched. With this, the browsing UI and the
 * player's controls can be driven keyboard-only in an ordinary browser,
 * against a small fixed library, with `fakeMpv.ts` standing in for the player.
 *
 * It is a **fixture**, not a second implementation. The rules it answers with
 * are the simple, documented ones; the real rules are tested in Rust. If this
 * and `playback.rs` ever disagree on an edge case, Rust is right and this is
 * only as good as the check it is being used for.
 */
import * as fakeMedia3 from './fakeMedia3';
import * as fakeMpv from './fakeMpv';
import { mockConvertFileSrc, mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import {
  files,
  playback,
  discordSaid,
  settings,
  emitEvent,
  listenerCounts,
  looseProgress,
  posterOf,
  storage,
  backListeners,
  openedLinks,
  screenLog,
  type Args,
  type Handler,
  windowLog,
  live,
} from './mock/state';
import { libraryGrew } from '../library/growth';
import { libraryHandlers } from './mock/library';
import { metadataHandlers } from './mock/metadata';
import { playbackHandlers } from './mock/playback';
import { detectionHandlers, heldFfmpegStatus, releaseFfmpegStatus } from './mock/detection';
import { settingsHandlers } from './mock/settings';
import { pluginsHandlers } from './mock/plugins';
export { listenerCounts } from './mock/state';

const handlers: Record<string, Handler> = {
  ...libraryHandlers,
  ...metadataHandlers,
  ...playbackHandlers,
  ...detectionHandlers,
  ...settingsHandlers,
  ...pluginsHandlers,
};

/**
 * Install the mock. Must run before anything calls `invoke`, which in
 * practice means before the first render.
 */
/** The handlers themselves, for unit tests of the mock's own rules. */
export const mockHandlersForTests: Readonly<Record<string, Handler>> = handlers;

/**
 * `kinemaMockLose`, "question:list_profiles answer:page_recovery": the first of
 * each is lost, as Android can lose one (GOTCHAS, "One lost answer…"). A lost
 * question never reaches the handler; a lost answer has been given. A listener is
 * named with its event, `question:plugin:media3|register_listener#playback`.
 */
const toLose = ((typeof localStorage !== 'undefined' && localStorage.getItem('kinemaMockLose')) || '')
  .split(' ')
  .filter(Boolean);

function losing(cmd: string, payload: Args | undefined): 'question' | 'answer' | null {
  const named = [cmd, `${cmd}#${String(payload?.event)}`];
  const at = toLose.findIndex((l) => named.includes(l.slice(l.indexOf(':') + 1)));
  if (at < 0) return null;
  const [lost] = toLose.splice(at, 1);
  (window as unknown as { __mockLost?: string[] }).__mockLost = [
    ...((window as unknown as { __mockLost?: string[] }).__mockLost ?? []),
    lost,
  ];
  return lost.startsWith('question:') ? 'question' : 'answer';
}

export function installMockBackend(): void {
  mockWindows('main');
  mockIPC((cmd, payload) => {
    const handler = handlers[cmd];
    if (!handler) {
      // Loud, because a missing handler is exactly the kind of gap that
      // would otherwise look like the UI simply not doing anything.
      throw new Error(`mock backend: no handler for ${cmd}`);
    }
    const lost = losing(cmd, payload as Args | undefined);
    if (lost === 'question') return new Promise<never>(() => undefined);
    const answer = handler((payload ?? {}) as Args);
    return lost === 'answer' ? new Promise<never>(() => undefined) : answer;
  });
  // A picture beside a file (posters.rs) has a path, as on a real disk.
  mockConvertFileSrc('windows');
  fakeMpv.exposeFakeMpv();
  fakeMedia3.init((path) => files.find((f) => f.path === path)?.duration ?? 1500);
  fakeMedia3.exposeFakeMedia3();
  (window as unknown as { __kinemaMock: unknown }).__kinemaMock = {
    backListeners,
    windowLog,
    /** The window minimised, as the title bar's button does it. */
    minimise: () => {
      live.mockMinimised = true;
      windowLog.push('minimised');
      emitEvent('tauri://resize', { width: 0, height: 0 });
    },
    openedLinks,
    /**
     * `kinemaMockGrowing=1` with `kinemaMockTitles`: the scan names `n` more of
     * the extra titles, and says so as the pipeline does (growth.ts).
     */
    growLibrary: (n: number) => {
      live.extraShown = (live.extraShown ?? 0) + n;
      libraryGrew();
    },
    screenLog,
    /** The screen's HDR from now on, told as Windows' own switch is (display.rs). */
    screenHdr: (hdr: 'on' | 'off' | 'unknown', tell = true) => {
      live.screenHdr = hdr;
      if (tell) emitEvent('screen-changed', null);
    },
    playback,
    settings,
    files,
    listenerCounts,
    storage,
    looseProgress,
    discordSaid,
    /** A second Skrin passing a video on (opened.rs `EVENT`). */
    openVideo: (path: string) => emitEvent('open-video', { path, launched: false }),
    /** Files dropped on the window, as Tauri reports them. */
    dropFiles: (paths: string[]) =>
      emitEvent('tauri://drag-drop', { paths, position: { x: 10, y: 10 } }),
    playerOffer: () => ({
      offered: live.playerOffered,
      defaultAppsOpened: live.defaultAppsOpened,
      defaultsMade: live.defaultsMade,
    }),
    posterOf,
    heldFfmpegStatus,
    releaseFfmpegStatus,
  };
  document.title = 'Skrin (mock backend)';
}
