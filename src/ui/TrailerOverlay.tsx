/**
 * A YouTube trailer playing inside Skrin (trailer.ts says when): YouTube's
 * embedded player in a frame, driven from Skrin's own keys. OK pauses, the
 * arrows seek ten seconds, Back or Esc closes, and Down reaches the buttons.
 * Any error YouTube reports, or no answer in a few seconds, closes it and
 * opens the trailer in the browser instead.
 *
 * The frame is another site's page: once it holds the keyboard, keys go to it
 * and never come back. So it is kept out of the tab order, and when a click
 * hands it the keyboard anyway, Skrin takes it straight back — the click
 * itself still reaches YouTube's own controls.
 *
 * In TV mode the trailer has Skrin's own full screen (a button and F), and
 * YouTube's is hidden: a page's full screen makes Tauri change the window's,
 * and on the way out it took a TV-mode window out of full screen for a
 * moment (owner, 2026-12-04; docs/GOTCHAS.md). Skrin's just makes the picture
 * as large as the window, which TV mode already holds full screen.
 */
import { getCurrentWindow } from '@tauri-apps/api/window';
import { keepTvFullscreen, useTvMode } from './tv';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import FocusButton from './FocusButton';
import FocusGroup, { FocusProvider } from './FocusGroup';
import { ALL_ARROWS, useNavGroup } from './focusGroups';
import { useNavLeaf } from './focusStore';
import { openLink } from './links';
import {
  closeTrailer,
  errorText,
  frameSource,
  readNews,
  watchUrl,
  type ShownTrailer,
} from './trailer';

const SCREEN_KEY = 'trailer-screen';
const CLOSE_KEY = 'trailer-close';
/** How long YouTube's player has to say it is ready before the browser gets it. */
const READY_MS = 8000;
const SEEK_S = 10;
/** How long Tauri's own change to the window's full screen may take to land. */
const TAURI_SETTLE_MS = 500;
/** YouTube's player states: 1 playing, 2 paused. */
const PLAYING = 1;

export default function TrailerOverlay({ trailer }: { trailer: ShownTrailer }) {
  // A dialog: the ring on the picture as it opens, and back where it was on
  // the way out (focusStore.ts).
  const { ref, focusKey } = useNavGroup({ kind: 'column', current: SCREEN_KEY, hold: ALL_ARROWS, modal: true });
  const frame = useRef<HTMLIFrameElement>(null);
  const tv = useTvMode();
  const { src, origin: frameOrigin } = frameSource(trailer, window.location.origin, tv);
  // Skrin's own full screen (TV mode): the picture as large as the window.
  const [filled, setFilled] = useState(false);
  const player = useRef({ state: -1, time: 0, ready: false });
  const [paused, setPaused] = useState(false);

  const send = useCallback((func: string, args: unknown[] = []) => {
    frame.current?.contentWindow?.postMessage(
      JSON.stringify({ event: 'command', func, args, id: 1, channel: 'widget' }),
      frameOrigin
    );
  }, [frameOrigin]);

  const toggle = useCallback(() => {
    send(player.current.state === PLAYING ? 'pauseVideo' : 'playVideo');
  }, [send]);

  const seek = useCallback(
    (by: number) => {
      const to = Math.max(0, player.current.time + by);
      player.current.time = to;
      send('seekTo', [to, true]);
    },
    [send]
  );

  const close = useCallback((why?: string) => closeTrailer(why), []);

  // What YouTube's frame says: ready, playing or paused, where it is, errors.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== frameOrigin || e.source !== frame.current?.contentWindow) return;
      const news = readNews(e.data);
      if (!news) return;
      const info = news.info as Record<string, unknown> | number | undefined;
      if (news.event === 'onReady') player.current.ready = true;
      else if (news.event === 'onError') close(errorText(info));
      else if (news.event === 'onStateChange' && typeof info === 'number') {
        player.current.state = info;
        setPaused(info === 2);
      } else if (news.event === 'infoDelivery' && info && typeof info === 'object') {
        if (typeof info.currentTime === 'number') player.current.time = info.currentTime;
        if (typeof info.playerState === 'number') {
          player.current.state = info.playerState;
          setPaused(info.playerState === 2);
        }
      }
    };
    window.addEventListener('message', onMessage);
    const timer = window.setTimeout(() => {
      if (!player.current.ready) close('YouTube did not answer in time');
    }, READY_MS);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
    };
  }, [close, frameOrigin]);

  // Once the frame has loaded, ask it for news until it answers, as YouTube's
  // own API does: the player inside may not be listening yet.
  const onLoad = useCallback(() => {
    const hello = () => {
      if (player.current.ready) return;
      frame.current?.contentWindow?.postMessage(
        JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }),
        frameOrigin
      );
      for (const name of ['onReady', 'onStateChange', 'onError']) send('addEventListener', [name]);
    };
    hello();
    const ping = window.setInterval(() => {
      if (player.current.ready) window.clearInterval(ping);
      else hello();
    }, 250);
    window.setTimeout(() => window.clearInterval(ping), READY_MS);
  }, [send, frameOrigin]);

  // Capture phase, like the key list: the page behind must never see Back.
  // Space and the play key pause too, wherever the ring is.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'BrowserBack') {
        e.preventDefault();
        e.stopPropagation();
        // Full screen is a layer, as in the player: Back leaves it first.
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
        else if (filled) setFilled(false);
        else close();
      } else if (e.key === ' ' || e.key === 'MediaPlayPause') {
        e.preventDefault();
        e.stopPropagation();
        toggle();
      } else if (tv && (e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.altKey && !e.metaKey) {
        // F, as in the player.
        e.preventDefault();
        e.stopPropagation();
        setFilled((f) => !f);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [close, filled, toggle, tv]);

  // A click in the frame gives it the keyboard; take it back at once.
  useEffect(() => {
    const onBlur = () =>
      window.setTimeout(() => {
        if (document.activeElement === frame.current) {
          frame.current?.blur();
          window.focus();
          frame.current?.parentElement?.focus();
        }
      }, 0);
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, []);

  // YouTube's own full-screen button (a tester: it did nothing — the frame was
  // never allowed full screen). Allowed, it fills only Skrin's window, so the
  // window goes full screen with it, and back when it leaves, unless it was
  // already (TV mode, or a person who made it so).
  //
  // Tauri does the same by itself on Windows (tauri-runtime-wry: WebView2's
  // ContainsFullScreenElementChanged → the window's SetFullscreen), and on
  // the way out it takes the window out of full screen whatever it was
  // before — in TV mode too, which left films playing in a window with no
  // display switching (owner, 2026-12-04, caught by a recorder in the test
  // app; docs/GOTCHAS.md). So TV mode puts full screen back after the
  // trailer's ends: at once, and again once Tauri's own change has surely
  // landed, as it comes through Tauri's event queue in its own time.
  useEffect(() => {
    let ours = false;
    // Harmless after the overlay has gone: it only ever puts full screen back.
    const keepTv = () => {
      void keepTvFullscreen();
      window.setTimeout(() => void keepTvFullscreen(), TAURI_SETTLE_MS);
    };
    const onChange = () => {
      const win = getCurrentWindow();
      if (document.fullscreenElement === frame.current) {
        void win
          .isFullscreen()
          .then((already) => {
            if (already) return;
            ours = true;
            return win.setFullscreen(true);
          })
          .catch(() => undefined);
      } else if (ours) {
        ours = false;
        void win.setFullscreen(false).catch(() => undefined);
      } else {
        keepTv();
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      // Closed while full screen (an error from YouTube, say): give it all back.
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      if (ours) void getCurrentWindow().setFullscreen(false).catch(() => undefined);
      else keepTv();
    };
  }, []);


  return (
    <FocusProvider value={focusKey}>
      <div
        className={`shortcuts-backdrop trailer-backdrop${filled ? ' filled' : ''}`}
        onClick={() => close()}
      >
        <div
          className={`trailer${filled ? ' filled' : ''}`}
          ref={ref}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-label={`${trailer.title} · Trailer`}
        >
          <Screen onToggle={toggle} onSeek={seek}>
            <iframe
              ref={frame}
              src={src}
              title={`${trailer.title} · Trailer`}
              tabIndex={-1}
              allow={`autoplay; encrypted-media; picture-in-picture${tv ? '' : '; fullscreen'}`}
              allowFullScreen={!tv}
              referrerPolicy="strict-origin-when-cross-origin"
              onLoad={onLoad}
            />
          </Screen>
          <FocusGroup kind="row" current={CLOSE_KEY} className="trailer-bar">
            <p className="muted trailer-keys">
              {paused ? 'Paused · ' : ''}OK pauses · ← → {SEEK_S} seconds ·{' '}
              {filled ? 'Back: smaller' : 'Back closes'}
            </p>
            {tv && (
              <FocusButton className="btn-secondary" onSelect={() => setFilled((f) => !f)}>
                {filled ? 'Smaller' : 'Full screen'}
              </FocusButton>
            )}
            <FocusButton className="btn-secondary" onSelect={() => void openLink(watchUrl(trailer.key))}>
              Open on YouTube ↗
            </FocusButton>
            <FocusButton focusKey={CLOSE_KEY} className="btn-primary" onSelect={() => close()}>
              Close
            </FocusButton>
          </FocusGroup>
        </div>
      </div>
    </FocusProvider>
  );
}

/**
 * The picture, as one place the ring can be: OK and the arrows go to YouTube's
 * player from here, and Down leaves for the buttons. A component of its own so
 * it registers inside the overlay (docs/GOTCHAS.md, "A control's place in the
 * engine's tree is where its hook runs").
 */
function Screen({
  onToggle,
  onSeek,
  children,
}: {
  onToggle: () => void;
  onSeek: (by: number) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { focused, props } = useNavLeaf(SCREEN_KEY, ref, {
    on: true,
    onSelect: onToggle,
    // Left and Right seek, Up stays; Down leaves for the buttons.
    onArrow: (arrow) => {
      if (arrow === 'left' || arrow === 'right') onSeek(arrow === 'left' ? -SEEK_S : SEEK_S);
      return arrow !== 'down';
    },
  });
  return (
    <div
      ref={ref}
      {...props}
      className={`trailer-screen ${focused ? 'focused' : ''}`.trim()}
    >
      {children}
    </div>
  );
}
