/**
 * Settings → Advanced → Safety copies: the copies of the library Skrin keeps,
 * and the way back to one.
 *
 * The copies are made without being asked (once a week, and before an upgrade),
 * so this is where their existence is made visible at all. Restoring closes
 * Skrin; the copy is put in place as it starts again (backup.rs).
 */
import { useEffect, useState } from 'react';
import ConfirmButton from './ConfirmButton';
import FocusButton from './FocusButton';
import { SetRow } from './ChoiceRow';
import { formatBytes } from './format';
import { userError } from './errors';
import { useCapabilities } from '../capabilities';
import { listBackups, openBackupFolder, restoreBackup, type BackupCopy } from '../metadata/api';

const KIND: Record<BackupCopy['kind'], string> = {
  weekly: 'Weekly copy',
  before_upgrade: 'Before an upgrade',
  before_restore: 'Before a restore',
  damaged: 'Damaged library, as it was',
};

const day = (secs: number) =>
  new Date(secs * 1000).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

export default function BackupSection() {
  const [copies, setCopies] = useState<BackupCopy[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const can = useCapabilities();

  useEffect(() => {
    let live = true;
    listBackups()
      .then((list) => live && setCopies(list))
      .catch((e: unknown) => live && setError(userError(e)));
    return () => {
      live = false;
    };
  }, []);

  const words =
    'Once a week, and before every upgrade, Skrin keeps a copy of your library: what you have watched, where you stopped and the matches you corrected by hand. Restoring one closes Skrin; start it again and the library is as the copy was. What it replaces is kept here too, the last three times, so a restore can be undone. No copy holds your sign-ins or keys: after a restore, and after undoing one, connect SIMKL, Trakt and OpenSubtitles again, and type your own TMDB or OMDb key again.';

  return (
    <section className="settings-section">
      <h2>Safety copies</h2>
      {error && <p className="settings-warn">{error}</p>}
      {copies !== null && copies.length === 0 && (
        <p className="settings-hint">No copy has been made yet. The first comes a week after the
          library has something in it.</p>
      )}
      {copies !== null && copies.length > 0 && (
        <p className="settings-hint">After a restore, or undoing one, you sign in again: no copy holds
          your sign-ins or keys.</p>
      )}
      {copies?.map((copy) => (
        <SetRow
          key={copy.name}
          className="backup-row"
          label={`${KIND[copy.kind] ?? copy.kind} · ${day(copy.made_at)}`}
          sub={
            copy.kind === 'damaged'
              ? `${formatBytes(copy.bytes)}. For a rescue only: it cannot be restored, and it may hold your sign-ins.`
              : formatBytes(copy.bytes)
          }
          title="Safety copies"
          note={words}
        >
          {copy.kind !== 'damaged' && (
            <ConfirmButton
              className="btn-secondary"
              confirmLabel="Close Skrin and restore this copy"
              onConfirm={() => void restoreBackup(copy.name).catch((e) => setError(userError(e)))}
            >
              Restore
            </ConfirmButton>
          )}
        </SetRow>
      ))}
      {/* Nothing to show a folder in on a TV box (capability `opens_folders`). */}
      {can?.opens_folders && (
        <SetRow title="Safety copies" note={words}>
          <FocusButton
            className="btn-secondary"
            onSelect={() => void openBackupFolder().catch((e) => setError(userError(e)))}
          >
            Open the folder of copies
          </FocusButton>
        </SetRow>
      )}
    </section>
  );
}
