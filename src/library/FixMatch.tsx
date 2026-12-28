/**
 * Manual fix-match: the safety net the strict matching threshold assumes exists.
 *
 * Refusing to guess is only defensible if correcting the refusal is easy, so
 * this is the other half of "a wrong match is worse than no match". Everything
 * the matcher declined to decide ends up here with the reason it gave, next to
 * the covers it could be, a search box for deciding it by hand, and the two
 * ways out (keep it under its own name, or ignore it). A page of its own:
 * what waits down the left, the one shown on the right.
 *
 * Works on *groups*, not files, for the same reason matching does: a season
 * fails as a unit, and fixing twelve episodes one at a time would be enough
 * friction that nobody would do it.
 *
 * Provider keys are never held in state here — they are read from the database
 * at the moment of each search and each link. See `loadProviderKeys`.
 */
import { count } from '../ui/format';
import { describeFailure } from '../metadata/reach';
import { userError, withoutQueries } from '../ui/errors';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import RemoteImg from '../ui/RemoteImg';
import FocusButton from '../ui/FocusButton';
import FocusInput from '../ui/FocusInput';
import FocusGroup from '../ui/FocusGroup';
import Icon from '../ui/Icon';
import { navFocus, navFocused } from '../ui/focusStore';
import { openLink } from '../ui/links';
import { nfoForGroup } from '../metadata/nfo';
import { kindOfId, OTHER_KIND } from '../metadata/idKind';
import { addWithoutMatch, findLocalPictures, listNeedsReview, recordMatch } from '../metadata/api';
import { readLocalName, shelfOf } from './localTitle';
import { plainReason } from './plainReason';
import type { MediaFile } from './api';
import {
  applyMatch,
  prepareTitle,
  groupFiles,
  groupName,
  ignoreFiles,
  loadProviderKeys,
  providerForKind,
  searchProvider,
  returnFilesToReview,
  searchableName,
  type FileGroup,
  type Provider,
} from '../metadata/match';
import type { Candidate } from '../metadata/score';
import { groupWorth, listWorthALook, worthRowKey, type WorthALookEntry } from './worthALook';
import { WorthALookSection } from './WorthALookSection';
import { PlaceDialog } from './PlaceChooser';
import {
  BESIDE_REASON,
  EPISODE_UNKNOWN,
  SEASON_UNKNOWN,
  apartBySeason,
  saysItsPlace,
  placeAsBeside,
  placedBeside,
  seasonLabel,
  titleFiles,
  wouldStack,
  type Beside,
  type PlaceFile,
  type Placement,
} from './placing';
import './fixmatch.css';

interface Props {
  /** Back from this page. */
  onBack: () => void;
  /**
   * Reload library data after anything is written, and report what happened.
   * Reporting upward rather than keeping a status line here means there is
   * exactly one message on screen — two independent ones drift apart and end
   * up contradicting each other.
   */
  onChanged: (message: string) => Promise<void>;
}

/**
 * Upper bound on the queue.
 *
 * A cap is unavoidable — the alternative is an unbounded IPC payload — but it
 * now applies to *review candidates* rather than to the file table as a whole,
 * so a library of any size has to have this many unresolved files before
 * anything is hidden.
 */
const QUEUE_LIMIT = 2000;

/**
 * The website's guide to the names Skrin understands. Most refusals are a
 * name the parser could not read, and renaming is often quicker than a search.
 */
const FILE_NAMES_GUIDE = 'https://skrin.org/file-names.html';

function GuideLink() {
  return (
    <FocusButton
      className="fixmatch-guide"
     
      onSelect={() => void openLink(FILE_NAMES_GUIDE)}
    >
      How Skrin reads file names ↗
    </FocusButton>
  );
}

/** A group's row in the list, and the first cover of what it could be. */
const rowKey = (group: FileGroup) => `fixmatch-row:${group.key}`;
const COVER_KEY = 'fixmatch-cover';
const RETRY_KEY = 'fixmatch-retry';
const WORTH = 'worth';
/** How many covers are offered before searching by hand. */
const COVERS = 3;

/** What the lookup for a group answered. */
type Found =
  | { at: 'looking'; again?: boolean }
  | { at: 'found'; provider: Provider; candidates: Candidate[] }
  | { at: 'failed'; words: string };

const nameOf = (group: FileGroup) =>
  group.files.length === 1 ? group.files[0].file_name : groupName(group);

export default function FixMatch({ onChanged, onBack }: Props) {
  const [files, setFiles] = useState<MediaFile[] | null>(null);
  const [worth, setWorth] = useState<WorthALookEntry[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [showIgnored, setShowIgnored] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<Record<string, Found>>({});
  /**
   * "Link as…", or a plain link that would stack on episodes another group
   * already has (#14): the show is fetched and stored, and the person says
   * where the files go before anything is linked.
   */
  const [placing, setPlacing] = useState<{
    group: FileGroup;
    titleId: number;
    show: string;
    provider: Provider;
    question?: string;
  } | null>(null);
  /** The show is being fetched for a link: a second press waits. */
  const preparing = useRef(false);

  // Loaded here rather than handed down, because this is the only screen that
  // wants these rows and it wants exactly them.
  const reload = useCallback(async () => {
    try {
      const [queue, toLook] = await Promise.all([listNeedsReview(QUEUE_LIMIT), listWorthALook()]);
      setFiles(queue);
      setWorth(toLook);
    } catch (e) {
      setFiles([]);
      setError(userError(e));
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  const pending = useMemo(
    () =>
      apartBySeason(
        groupFiles(
          // The queue's rows are exactly the work plus the ignored files — the
          // backend decides what counts as work (lifecycle::NEEDS_ATTENTION),
          // so this only separates the two.
          (files ?? []).filter((f) => f.match_status !== 'ignored'),
          { includeUntitled: true }
        ).map((g) => {
          const kind = kindOfId(g.files[0].match_reason);
          return kind ? { ...g, isSeries: kind === 'show' } : g;
        })
      ),
    [files]
  );

  const worthGroups = useMemo(() => groupWorth(worth), [worth]);

  const ignored = useMemo(
    () => groupFiles((files ?? []).filter((f) => f.match_status === 'ignored')),
    [files]
  );

  // Where the one shown stood, so that the next takes its place when it goes.
  const [place, setPlace] = useState(0);
  const at = pending.findIndex((g) => g.key === chosen);
  const group =
    chosen === WORTH && worthGroups.length > 0
      ? null
      : (pending[at] ?? pending[Math.min(place, pending.length - 1)] ?? null);
  const showWorth = !group && worthGroups.length > 0;
  const stands = group ? pending.indexOf(group) : -1;
  if (stands >= 0 && stands !== place) setPlace(stands);

  // The covers, looked up as a file is shown. Offered, never linked: the
  // person picks (a wrong match is worse than none). A name with no title in
  // it is not sent anywhere.
  const groupKey = group?.key;
  const shownGroup = useRef<FileGroup | null>(null);
  const asked = useRef(new Set<string>());
  /**
   * The ring onto a file's row, then onto its first cover when the covers are
   * there and nothing else has been done: one press answers one file, and a
   * press made while the covers were coming answers nothing.
   */
  const wanted = useRef<'row' | 'cover' | null>('row');
  useLayoutEffect(() => {
    shownGroup.current = group;
  });
  const ask = useCallback(async (g: FileGroup, again = false) => {
    let answer: Found;
    try {
      setFound((all) => ({ ...all, [g.key]: { at: 'looking', again } }));
      const keys = await loadProviderKeys();
      const provider = providerForKind(g.isSeries, keys);
      // No year, as a search by hand: the year is often what failed.
      const all = await searchProvider(provider, keys, groupName(g), null, g.isSeries);
      answer = { at: 'found', provider, candidates: all.slice(0, COVERS) };
    } catch (e) {
      answer = { at: 'failed', words: await describeFailure(e) };
    }
    // Try again goes with its answer: the ring back to the file's row, and
    // from there to the first cover, as for the first look.
    if (answer.at === 'found' && navFocused() === RETRY_KEY && shownGroup.current?.key === g.key) {
      navFocus(rowKey(g));
      wanted.current = 'cover';
    }
    setFound((all) => ({ ...all, [g.key]: answer }));
  }, []);
  useEffect(() => {
    const g = shownGroup.current;
    if (!g || g.untitled || asked.current.has(g.key)) return;
    asked.current.add(g.key);
    void ask(g);
  }, [groupKey, ask]);

  const answer = groupKey ? found[groupKey] : undefined;
  const covers = answer?.at === 'found' ? answer.candidates.length : 0;
  useLayoutEffect(() => {
    if (!files || wanted.current !== 'row') return;
    const g = shownGroup.current;
    if (g) navFocus(rowKey(g));
    else if (worthGroups.length > 0) navFocus(worthRowKey(worthGroups[0]));
    wanted.current = 'cover';
  }, [files, groupKey, worthGroups]);
  useLayoutEffect(() => {
    const g = shownGroup.current;
    if (wanted.current !== 'cover' || !g || covers === 0) return;
    wanted.current = null;
    if (navFocused() === rowKey(g)) navFocus(COVER_KEY);
  }, [covers, groupKey]);

  const run = useCallback(
    async (work: () => Promise<string>) => {
      setBusy(true);
      setError(null);
      try {
        const message = await work();
        // Re-read the queue here, then let Settings update the count and show
        // the message. Both have to happen: this component owns the list and
        // Settings owns the number beside the button that opens it.
        wanted.current = 'row';
        await reload();
        await onChanged(message);
      } catch (e) {
        // Nothing left the queue, or it is unknown what did: the ring stays.
        wanted.current = null;
        setError(await describeFailure(e));
      } finally {
        setBusy(false);
      }
    },
    [onChanged, reload]
  );

  const choose = (key: string) => {
    setChosen(key);
    // Looked up already: straight to its covers.
    if (key === groupKey && covers > 0) navFocus(COVER_KEY);
    else wanted.current = 'cover';
  };

  const linkPlaced = (
    to: NonNullable<typeof placing>,
    plan: Placement[] | null,
    where: string
  ) =>
    void run(async () => {
      const ids = to.group.files.map((f) => f.id);
      const linked = await recordMatch(ids, to.titleId, 1, `manual: “${to.show}” via ${to.provider}`, plan ?? undefined);
      setPlacing(null);
      return `Linked ${count(linked, 'file')} to “${to.show}”${plan ? `, ${where}` : ''}. File names are unchanged.`;
    });

  const link = async (to: FileGroup, provider: Provider, candidate: Candidate, isSeries: boolean) => {
    // A show first asks whether these would stack on episodes a differently
    // named group already has (#14); every other link is the one press it
    // always was.
    if (isSeries) {
      // Not `busy`: that disables the button under the ring, and the ring
      // would have nowhere to come back to from the question.
      if (preparing.current) return;
      preparing.current = true;
      setError(null);
      try {
        const titleId = await prepareTitle(provider, candidate.providerId, true, await loadProviderKeys());
        const stack = wouldStack(placeFilesOf(to), await titleFiles(titleId));
        if (stack.count > 0) {
          setPlacing({
            group: to,
            titleId,
            show: candidate.title,
            provider,
            question: `${stack.seasons.map(seasonLabel).join(' and ')} already ${
              stack.seasons.length === 1 ? 'has' : 'have'
            } ${stack.count === 1 ? 'this episode' : `these ${stack.count} episodes`}. Add as second copies, or choose where they go?`,
          });
          return;
        }
        // Names with no season are counted through the show's, and those with no
        // number are looked for among its episodes' names; what cannot be placed
        // for certain is not linked, and the person says where it goes.
        if (!placeFilesOf(to).every(saysItsPlace)) {
          const all = to.files.length;
          const linked = await recordMatch(
            to.files.map((f) => f.id),
            titleId,
            1,
            manualReason(candidate, provider)
          );
          if (linked === 0) {
            // The reason in the list is a new one.
            await reload();
            setPlacing({ group: to, titleId, show: candidate.title, provider });
            return;
          }
          const left = all - linked;
          await run(async () =>
            left === 0
              ? `Linked ${count(all, 'file')} to “${candidate.title}”.`
              : `Linked ${count(linked, 'file')} to “${candidate.title}”. ${count(left, 'file')} still ${left === 1 ? 'needs' : 'need'} a place from you.`
          );
          return;
        }
      } catch (e) {
        setError(await describeFailure(e));
        return;
      } finally {
        preparing.current = false;
      }
    }
    await run(async () => {
      await applyMatch(
        to.files,
        provider,
        candidate.providerId,
        isSeries,
        await loadProviderKeys(),
        // A hand-picked title is authoritative, so there is no score to
        // record. The reason keeps it auditable: a manual link stays
        // distinguishable from one the scorer made.
        1,
        manualReason(candidate, provider)
      );
      return `Linked ${count(to.files.length, 'file')} to “${candidate.title}”.`;
    });
  };

  const linkAs = async (to: FileGroup, provider: Provider, candidate: Candidate) => {
    if (preparing.current) return;
    preparing.current = true;
    setError(null);
    try {
      const titleId = await prepareTitle(provider, candidate.providerId, true, await loadProviderKeys());
      setPlacing({ group: to, titleId, show: candidate.title, provider });
    } catch (e) {
      setError(await describeFailure(e));
    } finally {
      preparing.current = false;
    }
  };

  // Back from the page. In a text box it first leaves the box; a window over
  // the page, and what "None of these?" opened, take it first.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Backspace' && e.key !== 'BrowserBack') return;
      if (e.defaultPrevented || document.querySelector('.leave-backdrop, .shortcuts')) return;
      // What "None of these?" opened closes first (Detail).
      if (document.querySelector('[data-fm-open]') && !(e.target instanceof HTMLInputElement)) return;
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT') {
        if (e.key === 'Backspace') return;
        e.preventDefault();
        e.stopPropagation();
        target.blur();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      onBack();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onBack]);

  const nothing = files && pending.length === 0 && ignored.length === 0 && worthGroups.length === 0;

  return (
    <FocusGroup kind="row" className="fixmatch">
      <FocusGroup kind="panel" className="fm-side">
        <h1>Needs attention</h1>
        {error && (
          <div className="fixmatch-error" onClick={() => setError(null)}>
            {error}
          </div>
        )}
        {pending.map((g) => (
          <FocusButton
            key={g.key}
            focusKey={rowKey(g)}
            className={`fm-row ${g.key === groupKey ? 'on' : ''}`.trim()}
            onSelect={() => choose(g.key)}
          >
            <b>{nameOf(g)}</b>
            <span>{rowWords(g, found[g.key])}</span>
          </FocusButton>
        ))}
        {worthGroups.length > 0 && pending.length > 0 && (
          <FocusButton
            className={`fm-row ${showWorth ? 'on' : ''}`.trim()}
            onSelect={() => setChosen(WORTH)}
          >
            <b>Worth a look</b>
            <span>{count(worthGroups.length, 'title')}</span>
          </FocusButton>
        )}
        {ignored.length > 0 && (
          <div className="fixmatch-ignored">
            <FocusButton className="fm-row" onSelect={() => setShowIgnored((v) => !v)}>
              <b>
                {showIgnored ? 'Hide' : 'Show'} ignored ({ignored.length})
              </b>
            </FocusButton>
            {showIgnored &&
              ignored.map((g) => (
                <div key={g.key} className="fixmatch-row ignored">
                  <div className="fixmatch-title">
                    {groupName(g)}
                    {g.year ? ` (${g.year})` : ''}
                    <span className="muted"> · {count(g.files.length, 'file')}</span>
                  </div>
                  <FocusButton
                    disabled={busy}
                    onSelect={() =>
                      void run(async () => {
                        await returnFilesToReview(g.files);
                        return `Restored ${count(g.files.length, 'file')} to Needs attention.`;
                      })
                    }
                  >
                    Un-ignore
                  </FocusButton>
                </div>
              ))}
          </div>
        )}
        <GuideLink />
      </FocusGroup>

      <FocusGroup kind="panel" className="fm-main">
        {nothing && (
          <p className="muted">
            Nothing needs attention: every file found has its title. Files Skrin will not guess at
            appear here, with the reason.
          </p>
        )}
        {showWorth && (
          <WorthALookSection groups={worthGroups} busy={busy} run={(work) => void run(work)} />
        )}
        {group && (
          <Detail
            key={group.key}
            group={group}
            found={found[group.key]}
            busy={busy}
            onRetry={() => {
              if (found[group.key]?.at === 'failed') void ask(group, true);
            }}
            onLink={(provider, candidate, isSeries) => void link(group, provider, candidate, isSeries)}
            onLinkAs={(provider, candidate) => void linkAs(group, provider, candidate)}
            onSameAgain={(to) =>
              void run(async () => {
                await placeAsBeside(group.files.map((f) => f.id));
                return `Linked ${count(group.files.length, 'file')} to “${to.title}”, ${seasonLabel(to.season)}, like the others in the folder.`;
              })
            }
            onIgnore={() =>
              void run(async () => {
                await ignoreFiles(group.files);
                return `Ignored ${count(group.files.length, 'file')}.`;
              })
            }
            onKeep={(name, year, isSeries) =>
              void run(async () => {
                await addWithoutMatch(
                  group.files.map((f) => f.id),
                  isSeries,
                  name,
                  year
                );
                // Its picture: one beside the files, else a frame from the file.
                // In the background; the next visit to the shelf shows it.
                void findLocalPictures().catch((e: unknown) => console.warn('local pictures:', e));
                return `Added “${name}” to ${shelfOf(isSeries)} without a match.`;
              })
            }
          />
        )}
      </FocusGroup>

      {placing && (
        <PlaceDialog
          titleId={placing.titleId}
          show={placing.show}
          files={placeFilesOf(placing.group)}
          busy={busy}
          question={placing.question}
          onClose={() => setPlacing(null)}
          onSecondCopies={() => linkPlaced(placing, null, '')}
          onPlace={(plan, where) => linkPlaced(placing, plan, where)}
        />
      )}
    </FocusGroup>
  );
}

/** The quiet line under a row in the list. */
function rowWords(group: FileGroup, found: Found | undefined): string {
  const fit = group.untitled
    ? 'No title in the name'
    : found?.at === 'found'
      ? found.candidates.length === 1
        ? '1 title fits'
        : `${found.candidates.length || 'No'} titles fit`
      : group.isSeries
        ? 'TV series'
        : 'Movie';
  return group.files.length > 1 ? `${group.files.length} files, ${fit}` : fit;
}

/**
 * One sentence saying what to do about a refusal.
 *
 * Matched on the scorer's own phrasing rather than on a status code, because
 * the reason is assembled from fragments in `score.ts` and `match.ts` and there
 * is no code to match on. That makes this a little fragile — a reworded
 * fragment falls through to the general case — but the general case is still
 * useful, and the alternative is a second vocabulary to keep in step with the
 * first.
 */
function adviceFor(reason: string, covers: number | null): string {
  // Covers on the page: nothing may say that nothing was found.
  const fallback =
    covers === null
      ? 'Skrin could not identify this.'
      : covers === 0
        ? 'Skrin could not identify this. Search for the right title below.'
        : covers === 1
          ? 'Skrin was not sure enough to link this by itself. Choose it if it is the right one.'
          : 'Skrin was not sure which one this is. Choose the right one below.';
  if (/^added without a match, then sent back/.test(reason)) {
    return 'You sent this back from its own title to find a match. Search for it below, or add it without one again.';
  }
  if (reason === BESIDE_REASON) {
    return 'The other files in this folder were placed on a show by hand, so this one waits for you instead of going where its name says.';
  }
  if (reason.startsWith(SEASON_UNKNOWN)) {
    return 'The file name gives no season, and Skrin will not guess where this goes. Press “Link as…” under the right show to choose its season and episode.';
  }
  if (reason.startsWith(EPISODE_UNKNOWN)) {
    return 'The file name gives no episode number, and Skrin will not guess where this goes. Press “Link as…” under the right show to choose its season and episode.';
  }
  if (reason.startsWith(OTHER_KIND)) {
    return 'The id in the name, or in the NFO beside it, does not belong to this kind of title, so Skrin did not use it. If this is part of a show, press “Link as…” under the right show to choose its season and episode.';
  }
  if (/^unlinked by hand/.test(reason)) {
    return 'You unlinked this from a wrong title. It waits here until you pick the right one below.';
  }
  // Refused by a version of Skrin that had nothing to look movies up with.
  if (/no provider available/.test(reason)) {
    return 'Skrin had no way to look this up when it was scanned. Search for it below.';
  }
  // A lookup that got no answer decided nothing: it is not "could not identify".
  if (/could not be reached|did not answer, but answers now|error sending request/.test(reason)) {
    return 'Skrin could not reach the service it looks titles up with when this was scanned. The next scan asks again, or search below.';
  }
  if (!covers && /no candidates (returned|scored)/.test(reason)) {
    return 'Nothing came back for this name. Search for it below using the real title.';
  }
  if (/ambiguous vs/.test(reason)) {
    return 'Two releases looked equally likely, so Skrin did not choose. Pick the right one below.';
  }
  if (/tie vs/.test(reason)) {
    return 'A close call between two titles. Check the choice below is the one you meant.';
  }
  if (/year off by/.test(reason)) {
    return 'The name matched but the year did not. Often a re-release or a wrong year in the filename.';
  }
  if (/no candidate year/.test(reason)) {
    return 'Found a likely title but no year to confirm it against. Pick it below if it looks right.';
  }
  if (/candidate has no episodes/.test(reason)) {
    return 'Matched a series with no episode list, so the episodes could not be placed.';
  }
  if (/^title \d+%/.test(reason)) {
    return 'The name was too different from anything found. Search below with the real title.';
  }
  return fallback;
}

/** One file (or folder of them) and every way to answer it. */
function Detail({
  group,
  found,
  busy,
  onRetry,
  onLink,
  onLinkAs,
  onSameAgain,
  onIgnore,
  onKeep,
}: {
  group: FileGroup;
  found: Found | undefined;
  busy: boolean;
  /** The search for the covers again, after it failed. */
  onRetry: () => void;
  onLink: (provider: Provider, candidate: Candidate, isSeries: boolean) => void;
  /** A show: choose the season and numbers before linking (#14). */
  onLinkAs: (provider: Provider, candidate: Candidate) => void;
  /** A new file beside hand-placed ones: where they went. */
  onSameAgain: (to: Beside) => void;
  onIgnore: () => void;
  /** Keep the group as a title of its own, under this name, year and kind. */
  onKeep: (name: string, year: number | null, isSeries: boolean) => void;
}) {
  const [isSeries, setIsSeries] = useState(group.isSeries);
  /** What "None of these?" has open. A name with no title starts on the search. */
  const [open, setOpen] = useState<'search' | 'keep' | null>(group.untitled ? 'search' : null);
  // Named from the file to start with (the parsed title, or the file name when
  // there was none) — editable, since a file name is rarely what anyone calls
  // a home video.
  const [localName, setLocalName] = useState(groupName(group));
  const [localYear, setLocalYear] = useState(group.year ? String(group.year) : '');
  const [localError, setLocalError] = useState<string | null>(null);
  // An NFO beside the files names it better than the file does; what was
  // typed meanwhile stays.
  useEffect(() => {
    let cancelled = false;
    nfoForGroup({ ...group, isSeries })
      .then((nfo) => {
        if (cancelled || !nfo?.title) return;
        const fromFile = groupName(group);
        const fileYear = group.year ? String(group.year) : '';
        setLocalName((now) => (now === fromFile ? nfo.title! : now));
        if (nfo.year) setLocalYear((now) => (now === fileYear ? String(nfo.year) : now));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [group, isSeries]);
  const besidePlaced = group.files.some((f) => f.match_reason === BESIDE_REASON);
  const [beside, setBeside] = useState<Beside | null>(null);
  useEffect(() => {
    if (!besidePlaced) return;
    let cancelled = false;
    placedBeside(group.files.map((f) => f.id))
      .then((b) => !cancelled && setBeside(b))
      .catch((e: unknown) => console.warn('placed beside:', e));
    return () => {
      cancelled = true;
    };
  }, [besidePlaced, group.files]);
  const keep = useCallback(() => {
    const read = readLocalName(localName, localYear);
    if (typeof read === 'string') {
      setLocalError(read);
      return;
    }
    setLocalError(null);
    onKeep(read.name, read.year, isSeries);
  }, [localName, localYear, isSeries, onKeep]);

  // Back closes what "None of these?" opened before it leaves the page.
  useEffect(() => {
    if (!open || group.untitled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Backspace' && e.key !== 'BrowserBack') return;
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.defaultPrevented || document.querySelector('.leave-backdrop, .shortcuts')) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(null);
      navFocus(`fm-none:${open}`);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, group.untitled]);

  // Reasons are genuinely diagnostic — "title 78%, year off by 2" tells you
  // exactly what happened. What they do not do is tell a first-time user what
  // to *do*, and the queue only works if people act on it. So each one gets a
  // plain sentence in front of it, and its facts underneath in plain words
  // (`plainReason`; the advice still matches on the scorer's own wording).
  const reason = group.untitled
    ? 'no title in the file name or its folders'
    : withoutQueries(group.files.find((f) => f.match_reason)?.match_reason ?? 'not matched yet');
  const advice = group.untitled
    ? 'Skrin could not read a title from this file or the folders around it. Search for what it is below.'
    : adviceFor(reason, found?.at === 'found' ? found.candidates.length : null);
  const many = group.files.length;
  /** Try again's words, while the search for the covers has failed. */
  const retry =
    found?.at === 'failed' ? 'Try again' : found?.at === 'looking' && found.again ? 'Trying…' : null;

  return (
    <>
      <h2>Which one is {nameOf(group)}?</h2>
      <p className="fm-advice">{advice}</p>
      <p className="fixmatch-reason">{plainReason(reason)}</p>
      {many > 1 && (
        <ul className="fixmatch-files">
          {group.files.slice(0, 8).map((file) => (
            <li key={file.id} title={file.path}>
              {file.file_name}
            </li>
          ))}
          {many > 8 && <li className="muted">…and {many - 8} more</li>}
        </ul>
      )}

      {/* New beside files placed by hand (#14): one press puts them where the
          others went, instead of where their names say. */}
      {beside && (
        <FocusGroup kind="row" className="fm-beside">
          <span>
            The others in this folder went to “{beside.title}”, {seasonLabel(beside.season)}. Same
            again?
          </span>
          <FocusButton className="primary" disabled={busy} onSelect={() => onSameAgain(beside)}>
            Same again
          </FocusButton>
        </FocusGroup>
      )}

      {found?.at === 'looking' && <p className="muted">Looking for the titles it could be…</p>}
      {found?.at === 'failed' && <div className="fixmatch-error">{found.words}</div>}
      {found?.at === 'found' && found.candidates.length === 0 && (
        <p className="muted">Nothing came back under this name.</p>
      )}
      {found?.at === 'found' && found.candidates.length > 0 && (
        <FocusGroup kind="row" className="fm-covers">
          {found.candidates.map((candidate, i) => (
            <FocusGroup kind="panel" className="fm-cover-column" key={candidate.providerId}>
              <FocusButton
                focusKey={i === 0 ? COVER_KEY : undefined}
                className="fm-cover"
                label={`${candidate.title}${candidate.year ? `, ${candidate.year}` : ''}`}
                onSelect={() => {
                  if (!busy) onLink(found.provider, candidate, group.isSeries);
                }}
              >
                {candidate.posterUrl ? (
                  <RemoteImg src={candidate.posterUrl} />
                ) : (
                  <span className="poster-placeholder">no poster</span>
                )}
              </FocusButton>
              <b>{candidate.title}</b>
              {candidate.year && <span className="muted">{candidate.year}</span>}
              {candidate.overview && <p>{candidate.overview}</p>}
              {group.isSeries && (
                <FocusButton
                  label={`Link as: choose the season for “${candidate.title}”`}
                  onSelect={() => onLinkAs(found.provider, candidate)}
                >
                  Link as…
                </FocusButton>
              )}
            </FocusGroup>
          ))}
        </FocusGroup>
      )}

      <FocusGroup kind="row" className="fm-none">
        {open && !group.untitled && <i data-fm-open hidden />}
        {!group.untitled && !retry && <span>None of these?</span>}
        {/* First in this row, not on a line of its own: under a lone button
            there is nothing, and Down from it went to the list of files. */}
        {retry && (
          <FocusButton focusKey={RETRY_KEY} onSelect={onRetry}>
            {retry}
          </FocusButton>
        )}
        <FocusButton
          focusKey="fm-none:search"
          pressed={open === 'search'}
          onSelect={() => setOpen('search')}
        >
          <Icon name="search" />
          Search for the right title
        </FocusButton>
        <FocusButton focusKey="fm-none:keep" pressed={open === 'keep'} onSelect={() => setOpen('keep')}>
          <Icon name="plus" />
          {many === 1 ? 'Keep it under its file name' : 'Keep them under their own name'}
        </FocusButton>
        <FocusButton
          onSelect={() => {
            if (!busy) onIgnore();
          }}
        >
          <Icon name="close" />
          {many === 1 ? 'Ignore this file' : `Ignore these ${many} files`}
        </FocusButton>
      </FocusGroup>

      {open === 'search' && (
        <MatchSearch
          initialQuery={group.untitled ? searchableName(group.title) : groupName(group)}
          isSeries={isSeries}
          onToggleSeries={() => setIsSeries((v) => !v)}
          busy={busy}
          linkLabel={`Link ${count(many, 'file')}`}
          onLink={onLink}
          onLinkAs={onLinkAs}
        />
      )}

      {/* For what no database will ever list — a home video, a fan edit.
          Nothing is looked up or guessed: the name is the person's, so the
          matching rule is untouched (LOCAL-MEDIA.md phase 3). */}
      {open === 'keep' && (
        <div className="fixmatch-local">
          <p className="muted">
            Not in any database? Keep it under its own name. A description and pictures come from
            files beside it (.nfo, poster, fanart), if there are any. Find a match stays on its page.
          </p>
          <FocusGroup kind="row" className="fixmatch-search">
            <FocusInput
              className="fixmatch-input"
              value={localName}
              onChange={setLocalName}
              onEnter={keep}
              placeholder="Name"
            />
            <FocusInput
              className="fixmatch-input fixmatch-year"
              value={localYear}
              onChange={setLocalYear}
              onEnter={keep}
              placeholder="Year"
            />
            <FocusButton onSelect={() => setIsSeries((v) => !v)}>
              {isSeries ? 'TV series' : 'Movie'}
            </FocusButton>
            <FocusButton className="primary" onSelect={keep}>
              Add without a match
            </FocusButton>
          </FocusGroup>
          {localError && <div className="fixmatch-error">{localError}</div>}
        </div>
      )}
    </>
  );
}

/**
 * The search half of fixing a match: a name, Movie or TV series, Search, and
 * what the provider answered, each with its own Link. Shared by Needs
 * attention and the title page's "Identify / Edit metadata" (FilesAndTitle.tsx), so both
 * follow the same rule: nothing is linked but the entry a person picks.
 */
/** The search box and its buttons: Right from the box is Movie / TV series, Down the results. */
function SearchRow({ children }: { children: ReactNode }) {
  return (
    <FocusGroup kind="row" className="fixmatch-search">
      {children}
    </FocusGroup>
  );
}

export function MatchSearch({
  initialQuery,
  isSeries,
  onToggleSeries,
  busy,
  linkLabel,
  onLink,
  extra,
  inputFocusKey,
  onLinkAs,
}: {
  initialQuery: string;
  isSeries: boolean;
  onToggleSeries: () => void;
  busy: boolean;
  linkLabel: string;
  onLink: (provider: Provider, candidate: Candidate, isSeries: boolean) => void;
  /** Needs attention: a show's result also offers `Link as…` (#14). */
  onLinkAs?: (provider: Provider, candidate: Candidate) => void;
  /** More controls at the end of the search row (Ignore these). */
  extra?: ReactNode;
  /** The search box's, for a dialog that opens on it. */
  inputFocusKey?: string;
}) {
  // An untitled group is named after its file; searched as it is, "F1 [2025]"
  // sent its brackets and year to the provider as words (T13).
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<Candidate[] | null>(null);
  /**
   * The provider and kind that produced `results`. A provider id is only
   * meaningful for the endpoint it came from, so linking must use these rather
   * than the live controls: toggling "TV series" after a search and then
   * linking would otherwise look up a TV id against the movie endpoint and
   * store whatever came back.
   */
  const [used, setUsed] = useState<{ provider: Provider; isSeries: boolean } | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // A second press while a search runs is ignored here, not by `disabled`: a
  // disabled button under the ring sends the ring to "Ignore these".
  const searchingRef = useRef(false);
  const search = useCallback(async () => {
    if (searchingRef.current) return;
    searchingRef.current = true;
    setSearching(true);
    setSearchError(null);
    try {
      const keys = await loadProviderKeys();
      const provider = providerForKind(isSeries, keys);
      // The year is deliberately not passed. The parsed year is often the very
      // thing that made the automatic match fail, so filtering by it here would
      // hide the entry being searched for.
      const found = await searchProvider(provider, keys, query.trim(), null, isSeries);
      setResults(found);
      setUsed({ provider, isSeries });
    } catch (e) {
      setSearchError(await describeFailure(e));
    } finally {
      searchingRef.current = false;
      setSearching(false);
    }
  }, [query, isSeries]);

  return (
    <>
      <SearchRow>
        <FocusInput
          focusKey={inputFocusKey}
          className="fixmatch-input"
          value={query}
          onChange={setQuery}
          onEnter={() => void search()}
          placeholder="Search for the right title…"
        />
        {/* A button showing its state rather than a checkbox: a checkbox is
            a poor target for a remote, and this screen has to work from
            one. */}
        <FocusButton onSelect={onToggleSeries}>
          {isSeries ? 'TV series' : 'Movie'}
        </FocusButton>
        <FocusButton
          className="primary"
         
          disabled={!query.trim()}
          onSelect={() => void search()}
        >
          {searching ? 'Searching…' : 'Search'}
        </FocusButton>
        {extra}
      </SearchRow>

      {searchError && <div className="fixmatch-error">{searchError}</div>}

      {results && results.length === 0 && (
        <p className="muted">No results. Try a shorter or differently spelled query.</p>
      )}

      {results && results.length > 0 && used && (
        <>
          {/* Which provider answered is load-bearing, not decoration: the
              same query against TMDB and TVmaze returns different entries,
              and it explains a missing backdrop or a thin plot. */}
          <div className="fixmatch-source">
            <span className="provider-pill on">{used.provider}</span>
            <span>
              {results.length} result{results.length === 1 ? '' : 's'}, searched as a{' '}
              {used.isSeries ? 'TV series' : 'movie'}
            </span>
          </div>
          <FocusGroup kind="panel" className="fixmatch-results">
            {results.map((candidate) => (
              <div key={candidate.providerId} className="fixmatch-candidate">
                {candidate.posterUrl ? (
                  <RemoteImg src={candidate.posterUrl} />
                ) : (
                  <div className="poster-placeholder">no poster</div>
                )}
                <div className="fixmatch-candidate-text">
                  <div className="fixmatch-candidate-name">
                    {candidate.title}
                    {candidate.year ? ` (${candidate.year})` : ''}
                  </div>
                  {candidate.overview && (
                    <p className="fixmatch-candidate-overview">{candidate.overview}</p>
                  )}
                </div>
                {onLinkAs && used.isSeries ? (
                  // Two buttons side by side are a row (GOTCHAS).
                  <FocusGroup kind="row" className="fixmatch-link-as">
                    <FocusButton
                      className="primary"
                      disabled={busy}
                      onSelect={() => onLink(used.provider, candidate, used.isSeries)}
                    >
                      {linkLabel}
                    </FocusButton>
                    <FocusButton
                      disabled={busy}
                      label={`Link as: choose the season for “${candidate.title}”`}
                      onSelect={() => onLinkAs(used.provider, candidate)}
                    >
                      Link as…
                    </FocusButton>
                  </FocusGroup>
                ) : (
                  <FocusButton
                    className="primary"
                    disabled={busy}
                    onSelect={() => onLink(used.provider, candidate, used.isSeries)}
                  >
                    {linkLabel}
                  </FocusButton>
                )}
              </div>
            ))}
          </FocusGroup>
        </>
      )}
    </>
  );
}

/** A queue group's files as "Where do these go?" reads them. */
function placeFilesOf(group: FileGroup): PlaceFile[] {
  return group.files.map((f) => ({
    id: f.id,
    file_name: f.file_name,
    season: f.parsed_season,
    episode: f.parsed_episode,
    parsed_title: f.parsed_title,
  }));
}

const manualReason = (candidate: Candidate, provider: Provider) =>
  `manual: “${candidate.title}”${candidate.year ? ` (${candidate.year})` : ''} via ${provider}`;
