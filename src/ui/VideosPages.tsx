/**
 * The Library tab and a Videos folder's page (LOCAL-MEDIA.md phase 2 and
 * decision 1).
 *
 * The Library page holds Playlists (PlaylistsPages.tsx) and Folders on top,
 * as a small row of plain buttons, then one tile per Videos folder with four
 * pictures from inside it (GitHub #31: the two were tiles among the folders,
 * and read as folders). The top bar never grows again. Folders
 * depends on the layout (owner, 2026-10-18): in the TV layout it is Skrin's
 * own browser (FoldersPage.tsx), as a sofa has no Explorer; at a desk it is
 * "Add a folder" — the system's folder window at once, then the same
 * questions (AddFolder.tsx) — as a mouse expects. A Videos folder's
 * page shows its files as they lie on disk: its own files first, then one group
 * per sub-folder, each with Play all, which plays through the group by the same
 * previous/next steps an episode uses (`videos::adjacent`).
 *
 * A folder tile's pictures are frames from four files spread through it
 * (`folder_pictures`), two by two; fewer shown as they are, none as the plain
 * tile with its name. Each tile's picture is a frame from the file (`videos.rs`), asked for one at
 * a time once the page is up, the tiles on screen first (`frameQueue.ts`); until then, and wherever none can be taken (on
 * Android always), a plain picture.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import AddFolder from './AddFolder';
import FocusButton from './FocusButton';
import { FilterBar, FilterButton, NothingMatches, matches, usePageFilter } from './pageFilter';
import Art from './Art';
import MediaBadges from './MediaBadges';
import FocusGroup, { FocusProvider } from './FocusGroup';
import { PlaylistDialog } from './PlaylistPicker';
import type { NewItem } from '../library/playlists';
import TileGrid from './TileGrid';
import LetterRail from './LetterRail';
import { LETTERS_FROM, lettersIn } from './letterJump';
import { navFocus, useLanding } from './focusStore';
import { useNavGroup } from './focusGroups';
import { userError } from './errors';
import { count } from './format';
import { useIsChild } from '../profiles/child';
import { useTvMode } from './tv';
import { chooseFolder } from '../library/folders';
import { framesOnScreen, onFrame, wantFrames } from '../library/frameQueue';
import { runScanPipeline } from '../library/pipeline';
import type { LibraryRoot } from '../library/api';
import type { PlaybackTarget } from '../player/api';
import {
  folderPictures,
  groupVideos,
  listVideos,
  playAllStart,
  videoDate,
  videoName,
  videosRoots,
  videoTarget,
  type FolderPicture,
  type VideoItem,
} from '../library/videos';

const LIBRARY_FOCUS_KEY = 'library-page';
const VIDEOS_FOCUS_KEY = 'videos-page';

export function LibraryPage({
  roots,
  onOpen,
  onFolders,
  onPlaylists,
  onSettings,
  onLibraryChanged,
}: {
  roots: LibraryRoot[];
  onOpen: (root: LibraryRoot) => void;
  onFolders: () => void;
  onPlaylists: () => void;
  onSettings: () => void;
  onLibraryChanged: () => void;
}) {
  const { ref, focusKey } = useNavGroup({ kind: 'column' }, { focusKey: LIBRARY_FOCUS_KEY });
  // Typing narrows the page (pageFilter.ts, round 14 D1).
  const filter = usePageFilter();
  const folders = videosRoots(roots).filter((root) => matches(root.name ?? root.path, filter.text));
  useLanding(folders[0] ? `library:${folders[0].id}` : 'library:folders');

  const child = useIsChild();
  const tv = useTvMode();
  /** The folder the system's window gave, while its questions are asked. */
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pick = () => {
    setNote(null);
    setError(null);
    chooseFolder('the library')
      .then((path) => path && setPicked(path))
      .catch((e: unknown) => setError(userError(e)));
  };

  // Back on the folder tile when the questions go away, as the page is
  // drawn without them (the tile is registered by then).
  const asking = picked !== null;
  const wasAsking = useRef(false);
  useLayoutEffect(() => {
    if (wasAsking.current && !asking) navFocus('library:folders');
    wasAsking.current = asking;
  }, [asking]);
  const cancel = () => setPicked(null);

  /** Each Videos folder's tile pictures, by folder; frames fill in as they are taken. */
  const [pictures, setPictures] = useState<Map<number, FolderPicture[]>>(() => new Map());
  const rootsKey = folders.map((r) => `${r.id}:${r.file_count}`).join(',');
  useEffect(() => {
    let live = true;
    folderPictures()
      .then((list) => {
        if (!live) return;
        setPictures(new Map(list.map((f) => [f.root_id, f.pictures])));
        wantFrames(list.flatMap((f) => f.pictures.filter((p) => p.frame === null).map((p) => p.file_id)));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [rootsKey]);
  useEffect(
    () =>
      onFrame((id, frame) =>
        setPictures((all) => {
          let changed = false;
          const next = new Map(
            [...all].map(([root, list]) => [
              root,
              list.map((p) => {
                if (p.file_id !== id) return p;
                changed = true;
                return { ...p, frame };
              }),
            ])
          );
          return changed ? next : all;
        })
      ),
    []
  );

  const added = (name: string) => {
    setPicked(null);
    setNote(`Added ${name} to the library. Scanning it now.`);
    onLibraryChanged();
    void runScanPipeline()
      .then((outcome) => {
        if (outcome.status === 'failed') setError(outcome.error);
        else if (outcome.status === 'skipped')
          setNote(`Added ${name}. A scan is already running; it is picked up by the next one.`);
        else setNote(`Added ${name} to the library and scanned it.`);
      })
      .catch((e: unknown) => setError(userError(e)))
      .finally(onLibraryChanged);
  };

  // Back while the questions are up only puts them away, as on Folders.
  // Capture phase, so Browse does not also leave the page; in a text box
  // Backspace deletes.
  useEffect(() => {
    if (!picked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Backspace' && e.key !== 'BrowserBack') return;
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement;
      e.stopPropagation();
      if (target.tagName === 'INPUT') {
        if (e.key === 'Backspace') return;
        e.preventDefault();
        target.blur();
        return;
      }
      e.preventDefault();
      setPicked(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [picked]);

  return (
    <FocusProvider value={focusKey}>
      <div className="search library-page" ref={ref}>
        <h2 className="grid-heading">Library</h2>
        <FocusGroup kind="row" className="library-actions">
          <FocusButton
            focusKey="library:playlists"
            className="btn-secondary library-action"
            title="Films, episodes and videos in your order"
            onSelect={onPlaylists}
          >
            Playlists
          </FocusButton>
          {tv || child ? (
            <FocusButton
              focusKey="library:folders"
              className="btn-secondary library-action"
              title={child ? "Library folders" : "Drives, network, anything to play"}
              onSelect={onFolders}
            >
              Folders
            </FocusButton>
          ) : (
            <FocusButton
              focusKey="library:folders"
              className="btn-secondary library-action"
              title="Movies, TV shows or videos"
              onSelect={pick}
            >
              Add a folder
            </FocusButton>
          )}
          {videosRoots(roots).length > 0 && <FilterButton filter={filter} />}
        </FocusGroup>
        <FilterBar filter={filter} />
        <TileGrid className="library-tiles" count={folders.length}>
          {folders.map((root) => {
            const shown = (pictures.get(root.id) ?? []).filter((p) => p.frame !== null);
            return (
              <FocusButton
                key={root.id}
                focusKey={`library:${root.id}`}
                label={root.name ?? root.path}
                className={`library-tile${shown.length ? ' library-tile-pictured' : ''}`}
                onSelect={() => onOpen(root)}
              >
                {shown.length > 0 && (
                  <span className={`library-tile-pics pics-${shown.length}`} aria-hidden>
                    {shown.map((p) => (
                      <Art
                        key={p.file_id}
                        local={p.frame}
                        remote={null}
                        lazy
                        fallback={<span className="library-tile-pic-plain" />}
                      />
                    ))}
                  </span>
                )}
                <span className="library-tile-name">{root.name ?? root.path}</span>
                <span className="library-tile-meta">{count(root.file_count, 'video')}</span>
              </FocusButton>
            );
          })}
        </TileGrid>
        {picked && <AddFolder key={picked} path={picked} onAdded={added} onCancel={cancel} />}
        {note && <p className="settings-note">{note}</p>}
        {error && <p className="leave-error">{error}</p>}
        {folders.length === 0 && filter.text.trim() !== '' && <NothingMatches filter={filter} />}
        {!child && folders.length === 0 && filter.text.trim() === '' && (
          <p className="muted library-empty">
            Home videos, concerts, anything that is not a film or a show: add a Videos folder in
            Settings → Library, and it appears here.
          </p>
        )}
        {!child && <FocusGroup kind="row" className="settings-row">
          <FocusButton focusKey="library:settings" className="btn-secondary" onSelect={onSettings}>
            {folders.length === 0 ? 'Add a Videos folder' : 'Library folders'}
          </FocusButton>
        </FocusGroup>}
      </div>
    </FocusProvider>
  );
}

export function VideosPage({
  root,
  filesChanged = 0,
  onPlay,
  onBack,
}: {
  root: LibraryRoot;
  /** Changes when a file was relinked or taken out (MissingFile.tsx): read the folder again. */
  filesChanged?: number;
  onPlay: (target: PlaybackTarget) => void;
  onBack: () => void;
}) {
  const { ref, focusKey } = useNavGroup({ kind: 'column' }, { focusKey: VIDEOS_FOCUS_KEY });
  const [videos, setVideos] = useState<VideoItem[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    listVideos(root.id)
      .then((list) => {
        if (!live) return;
        setVideos(list);
        const order = groupVideos(list, root.path).flatMap((g) => g.items);
        wantFrames(order.filter((v) => v.frame === null).map((v) => v.id));
      })
      .catch((e) => live && setFailed(String(e)));
    return () => {
      live = false;
    };
  }, [root.id, root.path, filesChanged]);

  // Frames arrive one at a time, the tiles on screen first (frameQueue.ts);
  // the rest go on after the page is left.
  useEffect(
    () =>
      onFrame((id, frame) =>
        setVideos((list) => list && list.map((v) => (v.id === id ? { ...v, frame } : v)))
      ),
    []
  );
  const tiles = videos?.length ?? 0;
  useEffect(() => {
    if (!tiles) return;
    const shown = new Set<number>();
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const id = Number((e.target as HTMLElement).dataset.video);
        if (e.isIntersecting) shown.add(id);
        else shown.delete(id);
      }
      framesOnScreen(new Set(shown));
    });
    document.querySelectorAll('.videos-page [data-video]').forEach((tile) => seen.observe(tile));
    return () => {
      seen.disconnect();
      framesOnScreen(new Set());
    };
  }, [tiles]);

  // Typing narrows the page (pageFilter.ts, round 14 D1): by the name shown.
  const filter = usePageFilter();
  const groups = useMemo(
    () =>
      groupVideos(
        (videos ?? []).filter((v) => matches(videoName(v.file_name), filter.text)),
        root.path
      ),
    [videos, root.path, filter.text]
  );
  // Jump by letter in a long folder with no subfolders: only then is the
  // whole page one order by name.
  const flat = groups.length === 1 && groups[0].items.length >= LETTERS_FROM ? groups[0].items : null;
  const letters = useMemo(() => (flat ? lettersIn(flat.map((v) => videoName(v.file_name))) : []), [flat]);
  const names = useMemo(() => new Map((flat ?? []).map((v) => [`video:${v.id}`, videoName(v.file_name)])), [flat]);
  const nameOf = useCallback((key: string) => names.get(key), [names]);
  /** A group being added to a playlist, and the sentence after. */
  const [adding, setAdding] = useState<{ what: string; items: NewItem[] } | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  /** The video in hand — focused or under the pointer — whose badges show. */
  const [shown, setShown] = useState<VideoItem | null>(null);
  const first = groups[0]?.items[0];
  useLanding(videos !== null && first ? `video:${first.id}` : 'videos:back');

  return (
    <FocusProvider value={focusKey}>
      <div className={`search videos-page${letters.length > 1 ? ' has-letter-rail' : ''}`} ref={ref}>
        <FocusGroup kind="row" className="grid-head">
          <FocusButton focusKey="videos:back" className="back-button" onSelect={onBack}>
            ← Back
          </FocusButton>
          <h2 className="grid-heading">
            {root.name ?? root.path} <span className="muted">{videos?.length ?? ''}</span>
          </h2>
          {(videos?.length ?? 0) > 0 && <FilterButton filter={filter} />}
        </FocusGroup>
        <FilterBar filter={filter} />
        {(videos?.length ?? 0) > 0 && groups.length === 0 && <NothingMatches filter={filter} />}
        {failed && <p className="muted">{failed}</p>}
        {added && <p className="muted videos-added">{added}</p>}
        {adding && (
          <PlaylistDialog
            items={adding.items}
            what={adding.what}
            onClose={(message) => {
              setAdding(null);
              setAdded(message);
            }}
          />
        )}
        {videos !== null && videos.length === 0 && (
          <p className="muted">No videos here yet. Skrin scans this folder every time it starts.</p>
        )}
        {groups.map((group) => (
          <section key={group.dir} className="videos-group">
            {/* The row is there even with no heading (a folder holding only
                its own videos), or its videos could be added to a playlist
                only from the player. A row that is arrived at on Play all,
                and left by its own box: + Playlist beside it lies between
                two tiles, and the engines disagreed on which was nearer. */}
            <FocusGroup kind="row" current={`video-group:${group.dir}`} className="videos-group-head">
              {(group.name || groups.length > 1) && <h3>{group.name || 'In this folder'}</h3>}
              <FocusButton
                focusKey={`video-group:${group.dir}`}
                className="btn-secondary"
                onSelect={() => {
                  const start = playAllStart(group);
                  if (start) onPlay(videoTarget(start));
                }}
              >
                ▶ Play all
              </FocusButton>
              <FocusButton
                className="btn-secondary"
                onSelect={() =>
                  setAdding({
                    what: group.name
                      ? `“${group.name}”`
                      : group.items.length === 1
                        ? `“${videoName(group.items[0].file_name)}”`
                        : 'these videos',
                    items: group.items.map((v) => ({ path: v.path, file_id: v.id })),
                  })
                }
              >
                + Playlist
              </FocusButton>
            </FocusGroup>
            <FocusGroup kind="row">
              <TileGrid className="videos-tiles" focusKey={`video-tiles:${group.dir}`} count={group.items.length}>
                {group.items.map((video) => (
                  <VideoTile
                    key={video.id}
                    video={video}
                    onPlay={onPlay}
                    onHighlight={() => setShown(video)}
                  />
                ))}
              </TileGrid>
              {letters.length > 1 && (
                <LetterRail
                  letters={letters}
                  gridKey={`video-tiles:${group.dir}`}
                  nameOf={nameOf}
                  onJump={(index) => navFocus(`video:${group.items[index].id}`)}
                />
              )}
            </FocusGroup>
          </section>
        ))}
        {shown && (
          // What the file holds, as a film's page shows it; kept in view at
          // the foot of the page, since the tile in hand may be far down.
          <div className="video-facts">
            <div className="video-facts-name">{videoName(shown.file_name)}</div>
            <MediaBadges fileId={shown.id} kind="video" studios={[]} />
          </div>
        )}
      </div>
    </FocusProvider>
  );
}

export function VideoTile({
  video,
  onPlay,
  onHighlight,
}: {
  video: VideoItem;
  onPlay: (t: PlaybackTarget) => void;
  /** The tile is focused or under the pointer. */
  onHighlight?: () => void;
}) {
  const percent =
    video.duration_secs && !video.completed
      ? Math.min(100, (video.position_secs / video.duration_secs) * 100)
      : 0;
  const date = videoDate(video.file_name, video.modified_at);
  return (
    <FocusButton
      focusKey={`video:${video.id}`}
      // Read out by its name; the date is drawn under it.
      label={videoName(video.file_name)}
      className="video-tile"
      onSelect={() => onPlay(videoTarget(video))}
      onHighlight={onHighlight}
    >
      <span className="video-tile-art" data-video={video.id}>
        <Art local={video.frame} remote={null} lazy fallback={<span className="video-tile-plain">▶</span>} />
        {percent > 0 && (
          <span className="continue-progress">
            <span className="continue-progress-fill" style={{ width: `${percent}%` }} />
          </span>
        )}
        {video.completed && <span className="video-tile-watched" aria-label="Watched">✓</span>}
      </span>
      <span className="video-tile-name">{videoName(video.file_name)}</span>
      {date && (
        <span className="video-tile-date">
          {/* As the other dates in Skrin are written (AccountSection). */}
          {date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
        </span>
      )}
    </FocusButton>
  );
}
