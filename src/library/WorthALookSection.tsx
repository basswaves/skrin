/**
 * "Worth a look" in Needs attention (round 8 L3, worthALook.ts): matches made
 * under older rules that today's rules read differently. Each says why in one
 * sentence and offers the two choices a person has: keep it as it is, or find
 * the right match with the same search as the rest of the queue. Either is a
 * hand decision; until one is made the file stays linked as it was.
 */
import { useLayoutEffect, useMemo, useState } from 'react';
import FocusButton from '../ui/FocusButton';
import FocusGroup from '../ui/FocusGroup';
import { useFocusLeaf } from '../ui/focusGroups';
import { lineUp, MOTION_MS } from '../ui/focusScroll';
import { count } from '../ui/format';
import { recordMatch } from '../metadata/api';
import { loadProviderKeys, prepareTitle } from '../metadata/match';
import { listLibraryRoots, type MediaFile } from './api';
import { MatchSearch } from './FixMatch';
import { parentOf } from './folderNames';
import { parseBatchForLibrary } from './pipeline';
import {
  groupWords,
  keepAsItIs,
  linkedTitles,
  worthALookReread,
  worthRowKey,
  type Why,
  type WorthGroup,
} from './worthALook';

/** What to search for at first: what the name says now, else the linked title. */
function firstQuery(group: WorthGroup): string {
  if (group.show) return group.show;
  try {
    const why = JSON.parse(group.why) as Why;
    if (why.kind === 'title' && why.now) return why.now;
  } catch {
    // An unreadable reason searches for the title it is linked to.
  }
  return group.title;
}

const titleWithYear = (title: string, year: number | null) =>
  year ? `“${title}” (${year})` : `“${title}”`;

/** What a group is linked to now, for a message: its title, or how many. */
const linkedTo = (group: WorthGroup) => {
  const titles = linkedTitles(group);
  return titles.length > 1 ? `the ${titles.length} titles they had` : titleWithYear(group.title, group.year);
};

/**
 * What the names say now, stored before the link: an episode that was read as a
 * film has no season or number yet, and would wait for a place it does say.
 */
async function rereadNames(group: WorthGroup): Promise<void> {
  const files = group.files.map(
    (f) => ({ id: f.file_id, path: f.path, parent_dir: parentOf(f.path) ?? '', file_name: f.file_name }) as MediaFile
  );
  await worthALookReread(await parseBatchForLibrary(files, await listLibraryRoots()));
}

export function WorthALookSection({
  groups,
  busy,
  run,
}: {
  groups: WorthGroup[];
  busy: boolean;
  /** FixMatch's own: does the work, re-reads the queue, says what happened. */
  run: (work: () => Promise<string>) => void;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const files = useMemo(() => groups.reduce((n, g) => n + g.files.length, 0), [groups]);

  return (
    <FocusGroup kind="panel" className="fixmatch-worth">
      <header className="fixmatch-head">
        <h3>Worth a look</h3>
        <span className="muted">
          {count(files, 'file')} Skrin matched by itself before an update, which the new rules
          would look at again. Nothing changes until you choose.
        </span>
      </header>
      {groups.map((group) => (
        <WorthRow
          key={group.key}
          group={group}
          busy={busy}
          open={openKey === group.key}
          onToggle={() => setOpenKey(openKey === group.key ? null : group.key)}
          onKeep={() =>
            run(async () => {
              await keepAsItIs(group.files.map((f) => f.file_id));
              setOpenKey(null);
              return `Kept ${count(group.files.length, 'file')} with ${linkedTo(group)}.`;
            })
          }
          onLink={(provider, candidate, isSeries) =>
            run(async () => {
              const titleId = await prepareTitle(
                provider,
                candidate.providerId,
                isSeries,
                await loadProviderKeys()
              );
              if (group.show) await rereadNames(group);
              const was = linkedTitles(group);
              const linked = await recordMatch(
                group.files.map((f) => f.file_id),
                titleId,
                1,
                `manual: “${candidate.title}”${candidate.year ? ` (${candidate.year})` : ''} via ${provider}, was ${
                  was.length > 1 ? `${was.length} other titles` : `“${group.title}”`
                }`
              );
              setOpenKey(null);
              const left = group.files.length - linked;
              const said = `Linked ${count(linked, 'file')} to “${candidate.title}”.`;
              return left === 0
                ? said
                : `${said} ${count(left, 'file')} still ${left === 1 ? 'needs' : 'need'} a place from you.`;
            })
          }
        />
      ))}
    </FocusGroup>
  );
}

function WorthRow({
  group,
  busy,
  open,
  onToggle,
  onKeep,
  onLink,
}: {
  group: WorthGroup;
  busy: boolean;
  open: boolean;
  onToggle: () => void;
  onKeep: () => void;
  onLink: Parameters<typeof MatchSearch>[0]['onLink'];
}) {
  const [isSeries, setIsSeries] = useState(group.isSeries);
  return (
    <FocusGroup kind="panel" className={`fixmatch-row ${open ? 'open' : ''}`}>
      <WorthSummary group={group} open={open} onToggle={onToggle} />
      {open && (
        <div className="fixmatch-panel">
          <ul className="fixmatch-files">
            {group.files.slice(0, 8).map((file) => (
              <li key={file.file_id} title={file.path}>
                {file.file_name}
                {group.show && <span className="muted"> · linked to {titleWithYear(file.title, file.year)}</span>}
              </li>
            ))}
            {group.files.length > 8 && (
              <li className="muted">…and {group.files.length - 8} more</li>
            )}
          </ul>
          <FocusGroup kind="row" className="fixmatch-search">
            <FocusButton className="primary" disabled={busy} onSelect={onKeep}>
              {group.files.length > 1 ? 'Keep them as they are' : 'Keep as it is'}
            </FocusButton>
          </FocusGroup>
          <p className="muted">Or find the right match:</p>
          <MatchSearch
            initialQuery={firstQuery(group)}
            isSeries={isSeries}
            onToggleSeries={() => setIsSeries((v) => !v)}
            busy={busy}
            linkLabel={`Link ${group.files.length} file${group.files.length === 1 ? '' : 's'}`}
            onLink={onLink}
          />
        </div>
      )}
    </FocusGroup>
  );
}

/** The row's summary is its own control, as in the rest of the queue. */
function WorthSummary({
  group,
  open,
  onToggle,
}: {
  group: WorthGroup;
  open: boolean;
  onToggle: () => void;
}) {
  const { ref, focused, navProps } = useFocusLeaf<HTMLDivElement>({
    focusKey: worthRowKey(group),
    onSelect: onToggle,
  });
  useLayoutEffect(() => {
    const summary = ref.current;
    const row = summary?.parentElement;
    if (open && summary && row) lineUp(row, summary, MOTION_MS);
  }, [open, ref]);
  return (
    <div
      ref={ref}
      className={`fixmatch-summary ${focused ? 'focused' : ''}`}
      onClick={onToggle}
      role="button"
      {...navProps}
      tabIndex={0}
    >
      <div className="fixmatch-title">
        {group.show ?? group.title}
        {!group.show && group.year ? ` (${group.year})` : ''}
        <span className="muted">
          {' '}
          · {count(group.files.length, 'file')} · {group.isSeries ? 'series' : 'movie'}
        </span>
      </div>
      <div className="fixmatch-advice">{groupWords(group)}</div>
    </div>
  );
}
