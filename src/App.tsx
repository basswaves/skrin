import { useCallback, useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import Browse from './ui/Browse';
import PageEndedNotice from './ui/PageEndedNotice';
import ErrorBoundary from './ui/ErrorBoundary';
import FolderBrowser from './ui/FolderBrowser';
import StereoEyes from './player/StereoEyes';
import LinkCard from './ui/LinkCard';
import { useShownLink } from './ui/links';
import TrailerOverlay from './ui/TrailerOverlay';
import { useShownTrailer } from './ui/trailer';
import { useFolderRequest } from './library/folders';
import Shortcuts from './ui/Shortcuts';
import { setShortcutsOpen, useShortcutsOpen } from './ui/shortcutsState';
import { loadLook } from './ui/lightLook';
import { loadMovement, watchMovement } from './ui/movement';
import { loadContrast } from './ui/contrast';
import { loadTvMode, setTvMode, useTvMode } from './ui/tv';
import ProfilePicker from './ui/ProfilePicker';
import PinPad from './ui/PinPad';
import LeaveDialog from './ui/LeaveDialog';
import { FocusScreen } from './ui/focusEngine';
import { launchRequest } from './library/opened';
import { selfTestPlan } from './selftest';
import { startAsks, startBehindHome, startDrawn, startStep } from './starting';
import { isTvMode } from './ui/tv';
import {
  currentProfile,
  loadProfiles,
  profileKnown,
  pinStatus,
  onSwitchRequest,
  onPick,
  profilesNow,
  setCurrentProfile,
  switchProfileTo,
  useProfiles,
  possessive,
} from './profiles/profiles';
import './App.css';

/**
 * Before Browse: "Who's watching?" at every start with more than one profile
 * (owner's answer 1), and never under a self-test. For a video Skrin was started
 * for (opened.ts) only when the library cannot say who was here last: the profile
 * would else be the first one, perhaps a grown-up's. `null` while it is being asked.
 */
async function pickerAtStart(): Promise<boolean> {
  startStep('Opening your library');
  const plan = await startAsks('the start', selfTestPlan());
  // A plan's `profile`: that person from the start (selftest.ts).
  if (plan?.profile !== undefined) {
    await switchProfileTo(plan.profile).catch((e) => console.warn('selftest: profile', e));
  }
  // First: it reads the last profile again where the start could not.
  const known = await startAsks('the profiles', profileKnown());
  const { list } = await startAsks('the profiles', loadProfiles());
  startStep('Reading your films and shows');
  if (list.length < 2 || (known && launchRequest())) return false;
  // A self-test skips it, unless its plan asks to see it (`picker`).
  return plan === null || plan.picker === true;
}

/**
 * Browse is the whole app now. Library management lives in its Settings screen,
 * with the stage-by-stage developer tools folded in behind a disclosure there.
 */
export default function App() {
  const tv = useTvMode();
  const showShortcuts = useShortcutsOpen();
  // Skrin's own folder browser, where the system has no picker (folders.ts).
  const folderRequest = useFolderRequest();
  // A web address the system could not open, shown instead (links.ts).
  const shownLink = useShownLink();
  const shownTrailer = useShownTrailer();

  // Profiles (PROFILES.md §3): the picker at start, and switching from Home.
  const profiles = useProfiles();
  const [picking, setPicking] = useState<boolean | null>(null);
  const [leaving, setLeaving] = useState(false);
  /** The picker is the one at start, before any Home (Back is then Home's Back). */
  const [atStart, setAtStart] = useState(true);
  /** Leaving a child's profile: the PIN first. */
  const [pinFirst, setPinFirst] = useState(false);
  /** Changed on each switch: Browse is drawn afresh for the new person. */
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    void pickerAtStart().then((show) => {
      setPicking(show);
      // No picker at start: any later one is a switch, and Back closes it.
      if (!show) setAtStart(false);
    });
  }, []);
  // Home's tile: the picker, after the PIN when leaving a child's profile.
  useEffect(
    () =>
      onSwitchRequest(() => {
        const now = profilesNow();
        if (!(currentProfile(now)?.is_child ?? false)) {
          setPicking(true);
          return;
        }
        // A PIN that was reset: nothing to ask, as Settings then makes a new one.
        void pinStatus()
          .then((s) => (s.set ? setPinFirst(true) : setPicking(true)))
          .catch(() => setPinFirst(true));
      }),
    []
  );
  const currentId = profiles.current;
  const pick = useCallback(
    (id: number) => {
      const same = id === currentId;
      void setCurrentProfile(id)
        .then(() => loadProfiles())
        .then(() => {
          setPicking(false);
          setAtStart(false);
          if (!same) {
            // The person's own look settings, before Home is drawn again.
            void loadContrast();
            setEpoch((n) => n + 1);
          }
        })
        .catch((e) => console.warn('profiles: could not switch', e));
    },
    [currentId]
  );
  // A switch by name from a self-test or the Kinema MCP: as a pick.
  useEffect(() => {
    onPick(async (id) => {
      const same = id === profilesNow().current;
      await setCurrentProfile(id);
      await loadProfiles();
      setPicking(false);
      setAtStart(false);
      if (!same) {
        void loadContrast();
        setEpoch((n) => n + 1);
      }
    });
    return () => onPick(null);
  }, []);
  const pickerBack = useCallback(() => {
    // At start, Back is Home's: the leave dialog in TV mode, else nothing.
    if (atStart) {
      if (isTvMode()) setLeaving(true);
      return;
    }
    setPicking(false);
  }, [atStart]);

  /**
   * Show the window once there is something to show.
   *
   * It is created hidden (`"visible": false` in tauri.conf.json). Shown at
   * once, a transparent window displayed WebView2's white and then — before
   * the page's first paint — whatever was behind the app, for about the first
   * second of every launch. By the time this effect runs React has committed
   * the first view, which paints an opaque background of its own.
   *
   * Not an animation frame: a hidden window may never get one. And `lib.rs`
   * shows the window by itself after a few seconds if this never runs, so a
   * failure here costs a slower start, never an invisible app.
   */
  useEffect(() => {
    void getCurrentWindow()
      .show()
      .catch((e) => console.warn('could not show the window', e));
  }, []);

  // Applied at the root so the scale reaches the player OSD too, not just the
  // browsing views — the controls are exactly what you need to read from the
  // sofa, and they live outside Browse.
  useEffect(() => {
    void loadTvMode();
  }, []);

  // The light look (lightLook.ts): decided once, a moment after Home appears.
  useEffect(() => {
    void loadLook();
  }, []);

  // Movement (movement.ts): the switch in Settings, the Light look and the
  // system's "reduce motion" decide whether anything moves.
  useEffect(() => {
    watchMovement();
    void loadMovement();
  }, []);

  // High contrast (contrast.ts), before anything is read on screen.
  useEffect(() => {
    void loadContrast();
  }, []);

  // Ctrl+Shift+T toggles the layout without a trip to the settings screen.
  // Comparing the layouts means switching back and forth repeatedly, and doing
  // that through two menus tells you nothing about how either one feels.
  // F11 does the same, because it is the key anyone reaches for to make a
  // program fill the screen, and the TV layout is Skrin's full-screen mode.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const toggle =
        (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 't') ||
        (e.key === 'F11' && !e.ctrlKey && !e.shiftKey && !e.altKey);
      if (toggle) {
        e.preventDefault();
        setTvMode(!tv);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tv]);

  /**
   * `?` opens the key list, Escape closes it.
   *
   * Registered in the **capture** phase, and it is the only listener here that
   * is. Browse turns Escape into "go home" and the player has a whole Escape
   * ladder, both on `window` in the bubble phase — so without capturing first,
   * dismissing this overlay would also navigate away behind it. Capturing at
   * `window` runs before either of them, and stopping propagation there means
   * neither ever sees the press.
   */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Typing a question mark into the search box is not a request for help.
      const target = e.target as HTMLElement | null;
      const typing = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';

      if (!showShortcuts && e.key === '?' && !typing) {
        e.preventDefault();
        e.stopPropagation();
        setShortcutsOpen(true);
      } else if (
        showShortcuts &&
        (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'BrowserBack' || e.key === '?')
      ) {
        e.preventDefault();
        e.stopPropagation();
        setShortcutsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [showShortcuts]);

  // "Who's watching?" is a whole view by itself; Home says when it has something
  // to show (Browse.tsx).
  useEffect(() => {
    if (picking === true) startDrawn();
    else if (picking === false) startBehindHome();
  }, [picking]);

  // Asking whether to show the picker: the start screen stays (index.html). It is
  // opaque, and says what it waits for should the answer take long.
  if (picking === null) return null;

  const picker = picking && (
    <ProfilePicker
      profiles={profiles.list}
      current={profiles.current}
      onPick={pick}
      onBack={pickerBack}
    />
  );

  if (picking && atStart) {
    return (
      <ErrorBoundary>
        <FocusScreen>{picker}</FocusScreen>
        {leaving && <LeaveDialog onClose={() => setLeaving(false)} />}
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <Browse key={epoch} />
      {picker}
      {pinFirst && (
        <PinPad
          mode="check"
          who={currentProfile(profiles) ?? undefined}
          title={`Leave ${possessive(currentProfile(profiles)?.name ?? '')} profile`}
          onDone={() => {
            setPinFirst(false);
            setPicking(true);
          }}
          onCancel={() => setPinFirst(false)}
        />
      )}
      <PageEndedNotice />
      {/* Over any screen: each is a dialog on the focus engine (focusStore.ts). */}
      {folderRequest && (
        <StereoEyes>
          <FolderBrowser request={folderRequest} />
        </StereoEyes>
      )}
      {shownTrailer && <TrailerOverlay trailer={shownTrailer} />}
      {shownLink && <LinkCard link={shownLink} />}
      {showShortcuts && <Shortcuts onClose={() => setShortcutsOpen(false)} />}
    </ErrorBoundary>
  );
}
