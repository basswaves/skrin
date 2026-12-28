/**
 * The player's panels: Audio & subtitles (the track panel), the stats panel
 * (on `i`, a remote's Info key, or from Audio & subtitles), the chapter
 * list and the episodes list. Each is a dialog on the focus engine (focusStore.ts): the ring goes
 * in as it opens and back to the button that opened it as it closes, in the
 * same press — no setFocus to wait on, no restore 300 ms later to race. The
 * stats panel on `i` is the exception: it is for watching numbers move beside
 * the film, so it takes no ring; opened from Audio & subtitles, it does.
 * One panel at a time, the stats panel included: it is drawn over the others,
 * and the ring moved among rows nobody could see (INBOX 119).
 */
import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { hasMpv } from './engine';
import { readPlaybackStats, type StatGroup } from './stats';
import { readMedia3Stats } from './statsMedia3';
import { pushSample, type GraphSample } from './statsGraph';
import { droppedSoFar, STATS_PAGE_EVENT, tabsInView, type TabId } from './statsView';
import { OBJECTS_SIZE_EVENT } from './objectWindow';
import type { StatsMode } from './StatsPanel';
import { fileFacts, type VideoDetails } from '../ui/badges';
import { loadTrackTab } from './trackTab';

/** Stats refresh. Fast enough to watch a drop counter, slow enough to be free. */
const STATS_REFRESH_MS = 1000;

/** `fileId`: the library file playing, whose probed facts the stats panel adds. */
export function usePanels(fileId: number | null = null) {
  const [showTracks, setShowTracks] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [showChapters, setShowChapters] = useState(false);
  const [showEpisodes, setShowEpisodes] = useState(false);
  const [stats, setStats] = useState<StatGroup[]>([]);
  /** The graphs' samples, taken by the panel's own read while it is open (statsGraph.ts). */
  const [graph, setGraph] = useState<GraphSample[]>([]);
  /** Opened from Audio & subtitles: a dialog, with the ring in it until it closes. */
  const [statsFromTracks, setStatsFromTracks] = useState(false);
  /** Where mpv plays: the whole panel, or only its sentence and checks (`i` again). */
  const [statsMode, setStatsMode] = useState<StatsMode>('full');
  /** The tab open; kept between openings, as a reader comes back to the same question. */
  const [statsTab, setStatsTab] = useState<TabId>('overview');
  /** Seconds since the drop count last rose while open (the panel's sentence). */
  const [lastDropAgo, setLastDropAgo] = useState<number | null>(null);

  // Audio & subtitles opens on the tab used last, read before it first opens.
  useEffect(() => void loadTrackTab(), []);

  const openTracks = useCallback(() => {
    setShowChapters(false);
    setShowEpisodes(false);
    setShowStats(false);
    setShowTracks(true);
  }, []);
  const closeTracks = useCallback(() => setShowTracks(false), []);
  /** The chapter list (ChapterPanel). */
  const openChapters = useCallback(() => {
    setShowTracks(false);
    setShowEpisodes(false);
    setShowStats(false);
    setShowChapters(true);
  }, []);
  const closeChapters = useCallback(() => setShowChapters(false), []);
  /** The episodes list (EpisodePanel). */
  const openEpisodes = useCallback(() => {
    setShowTracks(false);
    setShowChapters(false);
    setShowStats(false);
    setShowEpisodes(true);
  }, []);
  const closeEpisodes = useCallback(() => setShowEpisodes(false), []);
  const openStats = useCallback(() => {
    setShowTracks(false);
    setShowChapters(false);
    setShowEpisodes(false);
    setGraph([]);
    setLastDropAgo(null);
    setStatsFromTracks(false);
    setStatsMode('full');
    setShowStats(true);
  }, []);
  const closeStats = useCallback(() => setShowStats(false), []);
  /**
   * `i`: closed → the whole panel → its sentence and checks only → closed.
   * The compact step is for watching or judging the picture with the facts
   * in sight; where Media3 plays (the list) and from Audio & subtitles, `i`
   * only opens and closes.
   */
  const cycleStats = useCallback(() => {
    if (!showStats) openStats();
    else if (hasMpv() && !statsFromTracks && statsMode === 'full') setStatsMode('compact');
    else setShowStats(false);
  }, [showStats, statsFromTracks, statsMode, openStats]);
  /** A number key while the panel is open: that tab (1 is Overview). */
  const statsTabByNumber = useCallback(
    (n: number) => {
      const tab = tabsInView(stats)[n - 1];
      if (!tab) return false;
      // Sound objects' number again: larger or smaller (SoundObjects.tsx).
      if (tab.id === 'objects' && statsTab === 'objects' && statsMode === 'full') {
        window.dispatchEvent(new Event(OBJECTS_SIZE_EVENT));
        return true;
      }
      // The open tab's number again: a page further down it.
      if (tab.id === statsTab && statsMode === 'full') {
        window.dispatchEvent(new Event(STATS_PAGE_EVENT));
        return true;
      }
      setStatsTab(tab.id);
      setStatsMode('full');
      return true;
    },
    [stats, statsTab, statsMode]
  );
  // The way in without a keyboard's `i`: the ring goes into the panel, and
  // back to Audio & subtitles after (the closed panel's own button).
  const openStatsFromTracks = useCallback(() => {
    setShowTracks(false);
    setShowChapters(false);
    setShowEpisodes(false);
    setGraph([]);
    setLastDropAgo(null);
    setStatsFromTracks(true);
    setShowStats(true);
  }, []);

  /**
   * Poll the pipeline while the stats panel is open, and only then.
   *
   * Polling rather than observing, for the reason in GOTCHAS: observed
   * properties are registered when mpv initialises, which happens once per
   * window — a panel that added its own would show nothing until the whole app
   * restarted, and would look exactly like a panel that was simply wrong.
   */
  useEffect(() => {
    if (!showStats) return;

    let cancelled = false;
    // What the probe read from the file (dynamic_hdr.rs): asked once per
    // opening, since it does not change while the film plays.
    let file: Promise<VideoDetails | null> = Promise.resolve(null);
    if (fileId !== null && hasMpv()) {
      file = fileFacts(fileId)
        .then((f) => f?.details?.video ?? null)
        .catch(() => null);
    }
    // The graphs' samples, from this same read: no observer and no timer of
    // their own, so nothing is sampled while the panel is closed. Desktop only.
    let samples: GraphSample[] = [];
    const t0 = performance.now();
    // When the drop count last rose, counted from this opening.
    let dropCount = -1;
    let dropAt: number | null = null;
    const sample = (s: Omit<GraphSample, 't'>) => {
      samples = pushSample(samples, { ...s, t: (performance.now() - t0) / 1000 });
    };
    // Each engine's own facts: mpv's properties, or what Media3 says.
    const readStats = hasMpv()
      ? () => file.then((video) => readPlaybackStats(video, sample))
      : readMedia3Stats;
    const read = () => {
      void readStats()
        .then((groups) => {
          if (cancelled) return;
          const now = performance.now();
          const dropped = droppedSoFar(groups);
          if (dropCount >= 0 && dropped > dropCount) dropAt = now;
          if (groups.length > 0) dropCount = dropped;
          setLastDropAgo(dropAt === null ? null : (now - dropAt) / 1000);
          setStats(groups);
          if (samples.length > 0) setGraph(samples);
        })
        .catch((e) => console.warn('stats read failed', e));
    };

    read();
    const id = window.setInterval(read, STATS_REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      // The system row's counter query is let go, so a closed panel holds nothing (sysload.rs).
      if (hasMpv()) void invoke('system_load_stop').catch(() => {});
    };
  }, [showStats, fileId]);

  return {
    showTracks,
    openTracks,
    closeTracks,
    showStats,
    statsFromTracks,
    openStats,
    openStatsFromTracks,
    closeStats,
    cycleStats,
    statsMode,
    statsTab,
    setStatsTab,
    statsTabByNumber,
    lastDropAgo,
    stats,
    graph,
    showChapters,
    openChapters,
    closeChapters,
    showEpisodes,
    openEpisodes,
    closeEpisodes,
  };
}
