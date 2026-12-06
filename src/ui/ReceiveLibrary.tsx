/**
 * Receive a library (copying.rs, round 17 C): while this screen is open the
 * device listens on the home network and shows a code; closed, it stops. A
 * copy that comes is shown before it is taken in: a profile matching none
 * here is asked about, one screen each (add as new, into one here, skip;
 * PROFILES.md §5), and files and folders not found here for sure are listed,
 * never guessed. TV-sized: the TV is the usual receiver.
 */
import { useCallback, useEffect, useState } from 'react';
import CopyDialog from './CopyDialog';
import FocusButton from './FocusButton';
import { userError } from './errors';
import { useCapabilities } from '../capabilities';
import { nameOf } from '../profiles/profiles';
import { applyMovedMatches, moveWords } from '../metadata/moving';
import {
  copyReceiveApply,
  copyReceiveStart,
  copyReceiveStatus,
  copyReceiveStop,
  fileOf,
  spacedCode,
  type Choice,
  type Plan,
  type ReceiveStatus,
  watchedWords,
} from '../metadata/copying';

const SHOWN = 6;

function Listed({ items }: { items: string[] }) {
  return (
    <ul className="copy-list">
      {items.slice(0, SHOWN).map((t) => (
        <li key={t}>{t}</li>
      ))}
      {items.length > SHOWN && <li>and {items.length - SHOWN} more</li>}
    </ul>
  );
}

/** Where a sent profile goes, in words. */
function whereWords(plan: Plan, index: number, choice: Choice | undefined): string {
  const into = (id: number) => plan.here.find((h) => h.id === id);
  const p = plan.profiles[index];
  if (choice?.as === 'skip') return 'left out';
  const id = choice?.as === 'into' ? choice.id : p.into;
  const here = id !== null ? into(id) : undefined;
  return here ? `into ${nameOf(here)}` : 'as a new profile';
}

export default function ReceiveLibrary({ onClose }: { onClose: () => void }) {
  const can = useCapabilities();
  const [status, setStatus] = useState<ReceiveStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState<Choice[]>([]);
  const [taken, setTaken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const listen = useCallback(() => {
    copyReceiveStart()
      .then(setStatus)
      .catch((e: unknown) => setError(userError(e)));
  }, []);

  useEffect(() => {
    listen();
    return () => void copyReceiveStop().catch(() => undefined);
  }, [listen]);

  const start = () => {
    setError(null);
    setAsked([]);
    listen();
  };

  const state = status?.state;
  useEffect(() => {
    if (state !== 'listening') return;
    const id = window.setInterval(() => {
      void copyReceiveStatus()
        .then((s) => s && setStatus(s))
        .catch(() => undefined);
    }, 1000);
    return () => window.clearInterval(id);
  }, [state]);

  const plan = state === 'received' ? status?.plan ?? null : null;
  const asking = plan && asked.length < plan.questions.length ? plan.profiles[plan.questions[asked.length]] : null;

  const answer = (c: Choice) => setAsked((a) => [...a, c]);

  const back = useCallback(() => {
    if (plan && asked.length > 0 && !taken) setAsked((a) => a.slice(0, -1));
    else onClose();
  }, [plan, asked.length, taken, onClose]);

  const takeIn = () => {
    if (!plan) return;
    setBusy(true);
    setError(null);
    const choices = plan.questions.map((index, i) => ({ index, ...asked[i] }));
    copyReceiveApply(choices)
      .then(async (r) => {
        // Matches made by hand whose files are here: now; the rest after a scan.
        await applyMovedMatches().catch(() => 0);
        setTaken(moveWords(r));
      })
      .catch((e: unknown) => setError(userError(e)))
      .finally(() => setBusy(false));
  };

  const first = taken
    ? 'copy-done'
    : asking
      ? 'copy-q-new'
      : plan
        ? 'copy-take'
        : state === 'locked'
          ? 'copy-new-code'
          : 'copy-stop';

  return (
    <CopyDialog label="Receive a library" first={first} onBack={back}>
      {taken ? (
        <>
          <h2>Taken in</h2>
          <p role="status">{taken}</p>
          <div className="leave-choices">
            <FocusButton focusKey="copy-done" className="leave-choice" onSelect={onClose}>
              Done
            </FocusButton>
          </div>
        </>
      ) : asking && plan ? (
        <>
          <h2>
            {nameOf(asking)} from {plan.from}
          </h2>
          <p>
            No profile here is {nameOf(asking)}
            {asking.is_child ? ' (a child’s profile)' : ''}. Where should their{' '}
            {watchedWords(asking.history)} go?
          </p>
          <div className="leave-choices">
            <FocusButton focusKey="copy-q-new" className="leave-choice" onSelect={() => answer({ as: 'new' })}>
              Add as a new profile
            </FocusButton>
            {plan.here.map((h) => (
              <FocusButton
                key={h.id}
                focusKey={`copy-q-into:${h.id}`}
                className="leave-choice"
                onSelect={() => answer({ as: 'into', id: h.id })}
              >
                Into {nameOf(h)}
              </FocusButton>
            ))}
            <FocusButton focusKey="copy-q-skip" className="leave-choice leave-cancel" onSelect={() => answer({ as: 'skip' })}>
              Skip
            </FocusButton>
          </div>
        </>
      ) : plan ? (
        <>
          <h2>Take in the library from {plan.from}?</h2>
          <p>It is added to what is here: nothing is un-watched, and the newer resume point is kept.</p>
          <ul className="copy-list copy-profiles">
            {plan.profiles.map((p) => (
              <li key={p.index}>
                {nameOf(p)}: {watchedWords(p.history)},{' '}
                {whereWords(plan, p.index, asked[plan.questions.indexOf(p.index)])}
              </li>
            ))}
          </ul>
          {plan.unsure.length > 0 && (
            <>
              <p className="copy-muted">Not found here for sure, so left out of playlists and chosen versions:</p>
              <Listed items={plan.unsure.map((u) => fileOf(u.path))} />
            </>
          )}
          {plan.folders_missing.length > 0 && (
            <>
              <p className="copy-muted">Library folders on {plan.from} that are not here:</p>
              <Listed items={plan.folders_missing} />
              <p className="copy-muted">
                Add them in Settings, Library if you want them here; a share’s password is typed again.
              </p>
            </>
          )}
          {error && <p className="copy-warn">{error}</p>}
          <div className="leave-choices">
            <FocusButton focusKey="copy-take" className="leave-choice" disabled={busy} onSelect={takeIn}>
              {busy ? 'Taking it in…' : 'Take it in'}
            </FocusButton>
            <FocusButton focusKey="copy-not-now" className="leave-choice leave-cancel" disabled={busy} onSelect={onClose}>
              Not now
            </FocusButton>
          </div>
        </>
      ) : state === 'locked' ? (
        <>
          <h2>Stopped listening</h2>
          <p role="status">
            Three wrong codes were typed{status?.wrong_from ? ` on ${status.wrong_from}` : ''}, so this
            device stopped listening.
          </p>
          <div className="leave-choices">
            <FocusButton focusKey="copy-new-code" className="leave-choice" onSelect={start}>
              Listen again, with a new code
            </FocusButton>
            <FocusButton focusKey="copy-stop" className="leave-choice leave-cancel" onSelect={onClose}>
              Close
            </FocusButton>
          </div>
        </>
      ) : (
        <>
          <h2>Receive a library</h2>
          {status ? (
            <>
              <p className="copy-code" aria-label={`Code ${status.code.split('').join(' ')}`}>
                {spacedCode(status.code)}
              </p>
              <p>
                On the other device, open Settings, Advanced, choose Copy this library to another
                device, pick {status.name} and type this code.
              </p>
              <p className="copy-muted">
                This device: {status.name}
                {status.address ? ` · ${status.address}` : ''}
                {status.findable ? '' : ' (type this address there: it cannot be found by itself now)'}
              </p>
              {status.wrong > 0 && (
                <p className="copy-warn" role="status">
                  A wrong code was typed{status.wrong_from ? ` on ${status.wrong_from}` : ''}. {status.left}{' '}
                  {status.left === 1 ? 'try' : 'tries'} left.
                </p>
              )}
              <p className="copy-muted">
                Listening on this home network only while this screen is open. Nothing goes to the
                internet.
                {can?.system === 'Windows'
                  ? ' If Windows asks whether Skrin may use private networks, allow it, or the other device cannot reach this one.'
                  : ''}
              </p>
            </>
          ) : (
            !error && <p className="copy-muted">Starting…</p>
          )}
          {error && <p className="copy-warn">{error}</p>}
          <div className="leave-choices">
            <FocusButton focusKey="copy-stop" className="leave-choice leave-cancel" onSelect={onClose}>
              Stop
            </FocusButton>
          </div>
        </>
      )}
    </CopyDialog>
  );
}
