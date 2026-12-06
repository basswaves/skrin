/**
 * Copy this library to another device (copying.rs, round 17 C): the devices
 * on this home network whose Receive a library screen is open, found by
 * themselves; or one typed by its address. Then the code shown there, on the
 * PIN pad's digits (remote, keyboard, controller and mouse alike).
 */
import { useCallback, useEffect, useState } from 'react';
import CopyDialog from './CopyDialog';
import FocusButton from './FocusButton';
import FocusInput from './FocusInput';
import PinPad from './PinPad';
import { userError } from './errors';
import { copyFind, copySend, watchedWords, type Found } from '../metadata/copying';

type Step = 'list' | 'address' | 'done';

export default function SendLibrary({ onClose }: { onClose: () => void }) {
  const [found, setFound] = useState<Found[] | null>(null);
  const [step, setStep] = useState<Step>('list');
  const [to, setTo] = useState<Found | null>(null);
  const [typed, setTyped] = useState('');
  const [end, setEnd] = useState<{ head: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const find = useCallback(() => {
    copyFind()
      .then(setFound)
      .catch((e: unknown) => {
        setFound([]);
        setError(userError(e));
      });
  }, []);
  useEffect(find, [find]);
  const look = () => {
    setFound(null);
    setError(null);
    find();
  };

  const onCode = useCallback(
    async (code: string): Promise<string | null> => {
      if (!to) return null;
      const r = await copySend(to.address, code);
      if (r.result === 'wrong') {
        return `That is not the code on ${to.name}. ${r.left} ${r.left === 1 ? 'try' : 'tries'} left.`;
      }
      setEnd(
        r.result === 'sent'
          ? {
              head: `Sent to ${to.name}`,
              text: `${watchedWords(r.history)}, ${r.profiles} ${r.profiles === 1 ? 'profile' : 'profiles'}. Finish on ${to.name}: it shows what came and asks before taking it in.`,
            }
          : r.result === 'locked'
            ? { head: `${to.name} stopped listening`, text: 'Three wrong codes were typed. Open Receive a library there again for a new code.' }
            : r.result === 'busy'
              ? { head: `${to.name} is busy`, text: 'It is already taking a copy in. Try again when it is done.' }
              : { head: `${to.name} has a newer Skrin`, text: 'Update Skrin here first, then send again.' }
      );
      setTo(null);
      setStep('done');
      return null;
    },
    [to]
  );

  const back = useCallback(() => {
    if (step === 'address') setStep('list');
    else onClose();
  }, [step, onClose]);

  const next = () => {
    if (typed.trim()) setTo({ name: 'the other device', address: typed.trim() });
  };

  const first =
    step === 'done'
      ? 'copy-done'
      : step === 'address'
        ? 'copy-address-field'
        : found && found.length > 0
          ? 'copy-to:0'
          : found
            ? 'copy-again'
            : 'copy-cancel';

  return (
    <>
      <CopyDialog label="Copy this library to another device" first={first} onBack={back} paused={to !== null}>
        {step === 'list' && (
          <>
            <h2>Copy this library to another device</h2>
            <p>
              On the other device, open Settings, Advanced and choose Receive a library. It shows a
              code to type here.
            </p>
            {found === null && <p className="copy-muted" role="status">Looking on this network…</p>}
            {found?.length === 0 && (
              <p className="copy-muted" role="status">
                No device is receiving on this network yet.
              </p>
            )}
            {error && <p className="copy-warn">{error}</p>}
            <div className="leave-choices">
              {found?.map((f, i) => (
                <FocusButton
                  key={f.address}
                  focusKey={`copy-to:${i}`}
                  className="leave-choice copy-found"
                  label={`${f.name}, ${f.address}`}
                  onSelect={() => setTo(f)}
                >
                  {f.name}
                  <span className="copy-found-address">{f.address}</span>
                </FocusButton>
              ))}
              <FocusButton focusKey="copy-again" className="leave-choice" disabled={found === null} onSelect={look}>
                Look again
              </FocusButton>
              <FocusButton focusKey="copy-address" className="leave-choice" onSelect={() => setStep('address')}>
                Type its address
              </FocusButton>
              <FocusButton focusKey="copy-cancel" className="leave-choice leave-cancel" onSelect={onClose}>
                Cancel
              </FocusButton>
            </div>
          </>
        )}
        {step === 'address' && (
          <>
            <h2>Type its address</h2>
            <p>Receive a library shows it under the code, such as 192.168.1.20:50000.</p>
            <FocusInput
              focusKey="copy-address-field"
              className="copy-address"
              value={typed}
              onChange={setTyped}
              onEnter={next}
              placeholder="Address"
            />
            <div className="leave-choices">
              <FocusButton focusKey="copy-address-next" className="leave-choice" disabled={!typed.trim()} onSelect={next}>
                Next
              </FocusButton>
              <FocusButton focusKey="copy-address-back" className="leave-choice leave-cancel" onSelect={() => setStep('list')}>
                Back
              </FocusButton>
            </div>
          </>
        )}
        {step === 'done' && end && (
          <>
            <h2>{end.head}</h2>
            <p role="status">{end.text}</p>
            <div className="leave-choices">
              <FocusButton focusKey="copy-done" className="leave-choice" onSelect={onClose}>
                Done
              </FocusButton>
            </div>
          </>
        )}
      </CopyDialog>
      {to && (
        <PinPad
          mode="code"
          length={6}
          title={`Copy to ${to.name}`}
          ask={`Type the code shown on ${to.name}`}
          onCode={onCode}
          onDone={() => undefined}
          onCancel={() => setTo(null)}
        />
      )}
    </>
  );
}
