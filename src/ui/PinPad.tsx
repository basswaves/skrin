/**
 * The household PIN pad (PROFILES.md §3): four dots that fill in, digits
 * typed straight in (keyboard, a remote's number keys) or pressed on a 3×4
 * pad on the focus engine (D-pad, controller, mouse). The digits are never
 * shown. Five wrong tries → a 30 s wait, said on screen (pin.rs keeps the
 * count). Back, Escape or B cancels; Backspace takes a digit away, and on an
 * empty row cancels too.
 *
 * `make` asks twice and keeps the PIN; `check` asks once. `code` takes any
 * code of `length` digits, shown as typed (Copy a library, copying.rs).
 */
import { capabilitiesNow } from '../capabilities';
import { ProfileLetter } from './ProfilePicker';
import { colourOf, type Profile } from '../profiles/profiles';
import type { CSSProperties } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FocusProvider } from './FocusGroup';
import { useFocusGroup, useNavGroup } from './focusGroups';
import FocusButton from './FocusButton';
import { checkPin, makePin, pinStatus } from '../profiles/profiles';
import { userError } from './errors';

export const PIN_FIRST_KEY = 'pin-1';
const PAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'cancel', '0', 'back'] as const;

interface Props {
  /** Whose profile it is about: their letter over the question. */
  who?: Profile;
  /** `code`: any code of `length` digits, shown as typed, handed to `onCode`. */
  mode: 'make' | 'check' | 'code';
  /** What it is for: "Settings", "Leave Kid's profile". */
  title: string;
  onDone: () => void;
  onCancel: () => void;
  /** `code`: how many digits (else 4). */
  length?: number;
  /** `code`: the line above the digits. */
  ask?: string;
  /** `code`: answers a note to show (and the pad stays), or null when done. */
  onCode?: (code: string) => Promise<string | null>;
}

function Pad({ press }: { press: (k: (typeof PAD)[number]) => void }) {
  const { ref, focusKey } = useNavGroup<HTMLDivElement>(
    { kind: 'grid', columns: 3, current: PIN_FIRST_KEY },
    { focusKey: 'pin-pad' }
  );
  return (
    <FocusProvider value={focusKey}>
      <div className="pin-pad" ref={ref}>
        {PAD.map((k) => (
          <FocusButton
            key={k}
            focusKey={`pin-${k}`}
            className={`pin-key${k === 'cancel' || k === 'back' ? ' pin-key-word' : ''}`}
            label={k === 'back' ? 'Delete a digit' : undefined}
            onSelect={() => press(k)}
          >
            {k === 'cancel' ? 'Cancel' : k === 'back' ? '⌫' : k}
          </FocusButton>
        ))}
      </div>
    </FocusProvider>
  );
}

export default function PinPad({ mode, title, onDone, onCancel, who, length = 4, ask: askCode, onCode }: Props) {
  const { ref, focusKey } = useFocusGroup('menu', { current: PIN_FIRST_KEY, wrap: 'none' });
  const [digits, setDigitsState] = useState('');
  const typed = useRef('');
  const setDigits = useCallback((d: string) => {
    typed.current = d;
    setDigitsState(d);
  }, []);
  /** `make`: the first entry, while it is typed again. */
  const [first, setFirst] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const [file, setFile] = useState<string | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    if (mode === 'code') return;
    let live = true;
    void pinStatus()
      .then((s) => {
        if (!live) return;
        setFile(s.file);
        if (s.wait_s > 0) setWait(s.wait_s);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [mode]);

  // The wait, counted down on screen.
  useEffect(() => {
    if (wait <= 0) return;
    const id = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(id);
  }, [wait]);

  const finish = useCallback(
    (pin: string) => {
      busy.current = true;
      const done = () => {
        busy.current = false;
      };
      if (mode === 'code') {
        (onCode ? onCode(pin) : Promise.resolve(null))
          .then((n) => {
            if (n === null) return;
            setDigits('');
            setNote(n);
          })
          .catch((e: unknown) => {
            setDigits('');
            setNote(userError(e));
          })
          .finally(done);
        return;
      }
      if (mode === 'make') {
        if (first === null) {
          setFirst(pin);
          setDigits('');
          setNote(null);
          done();
          return;
        }
        if (pin !== first) {
          setFirst(null);
          setDigits('');
          setNote('The two did not match. Choose a PIN again.');
          done();
          return;
        }
        makePin(pin)
          .then(() => onDone())
          .catch((e: unknown) => {
            setDigits('');
            setFirst(null);
            setNote(userError(e));
          })
          .finally(done);
        return;
      }
      checkPin(pin)
        .then((r) => {
          if (r.ok) {
            onDone();
            return;
          }
          setDigits('');
          if (r.wait_s > 0) {
            setWait(r.wait_s);
            setNote(null);
          } else setNote(`Wrong PIN. ${r.left} ${r.left === 1 ? 'try' : 'tries'} left.`);
        })
        .catch((e: unknown) => {
          setDigits('');
          setNote(userError(e));
        })
        .finally(done);
    },
    [mode, first, onDone, onCode, setDigits]
  );

  const add = useCallback(
    (d: string) => {
      // Read from the ref: keys typed quickly come before the next render.
      if (busy.current || wait > 0 || typed.current.length >= length) return;
      const next = typed.current + d;
      typed.current = next;
      setDigits(next);
      // At once: a quick hand typing the PIN twice loses no digit.
      if (next.length === length) finish(next);
    },
    [finish, wait, setDigits, length]
  );

  const backspace = useCallback(() => {
    if (digits.length === 0) onCancel();
    else setDigits(typed.current.slice(0, -1));
  }, [digits, onCancel, setDigits]);

  const press = (k: (typeof PAD)[number]) => {
    if (k === 'cancel') onCancel();
    else if (k === 'back') backspace();
    else add(k);
  };

  // Capture phase, like the leave dialog: nothing behind sees these keys.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'BrowserBack') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        e.stopPropagation();
        backspace();
      } else if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        add(e.key);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [add, backspace, onCancel]);

  const ask =
    mode === 'code'
      ? (askCode ?? '')
      : mode === 'check'
      ? 'Type the household PIN'
      : first === null
        ? 'Choose a four-digit household PIN'
        : 'Type the same PIN again';

  return (
    <FocusProvider value={focusKey}>
      <div className="pin-backdrop">
        <span className="brand profile-brand">
          <img className="brand-icon" src="/icon.png" alt="" />
          Skrin
        </span>
        <div className="pin" ref={ref} role="dialog" aria-label={title}>
          {who && (
            <div className="pin-who" style={{ '--who': colourOf(who) } as CSSProperties}>
              <ProfileLetter profile={who} />
            </div>
          )}
          <h2>{title}</h2>
          <p className="pin-ask">{ask}</p>
          <div className="pin-dots" aria-label={`${digits.length} of ${length} digits`} data-filled={digits.length}>
            {Array.from({ length }, (_, i) =>
              mode === 'code' ? (
                <span key={i} className={`pin-digit${i < digits.length ? ' filled' : ''}`}>
                  {digits[i] ?? ''}
                </span>
              ) : (
                <span key={i} className={`pin-dot${i < digits.length ? ' filled' : ''}`} />
              )
            )}
          </div>
          <p className="pin-note" role="status">
            {wait > 0 ? `Five wrong tries. Try again in ${wait} s.` : (note ?? ' ')}
          </p>
          <Pad press={press} />
          {/* Only where a person can get at the file: on a TV nobody can. */}
          {mode === 'check' && file && capabilitiesNow()?.windowed !== false && (
            <p className="muted pin-forgot">
              Forgotten the PIN? At the computer, close Skrin and delete the file{' '}
              <span className="pin-file">{file}</span>. Skrin then asks for a new one.
            </p>
          )}
          {mode === 'make' && (
            <p className="muted pin-forgot">
              It guards Settings and leaving a child&apos;s profile. Grown-ups&apos; profiles stay
              open.
            </p>
          )}
        </div>
      </div>
    </FocusProvider>
  );
}
