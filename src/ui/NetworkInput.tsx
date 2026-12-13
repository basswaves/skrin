/**
 * Some TV WebViews never raise the system keyboard on OK (#45). Even a
 * visible keyboard cannot be detected on every box (typing.ts). Keep OK as
 * it is and offer a separate button that needs only arrows and OK.
 */
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import FocusButton from './FocusButton';
import FocusGroup, { FocusProvider } from './FocusGroup';
import FocusInput from './FocusInput';
import { ALL_ARROWS, useNavGroup } from './focusGroups';

const LETTERS = '.abcdefghijklmnopqrstuvwxyz-_@';
const SYMBOLS = '!"#$%&\'()*+,/:;<=>?[\\]^`{|}~.-';

type Field = ComponentProps<typeof FocusInput> & { label: string };

function Characters({ characters, add }: { characters: string; add: (ch: string) => void }) {
  const { ref, focusKey } = useNavGroup({ kind: 'grid', columns: 10, remember: true });
  return (
    <FocusProvider value={focusKey}>
      <div ref={ref} className="net-keys">
        {[...characters].map((ch, i) => (
          <FocusButton key={i} className="osk-key" onSelect={() => add(ch)}>
            {ch}
          </FocusButton>
        ))}
      </div>
    </FocusProvider>
  );
}

function Keyboard({ label, value, onChange, type, done }: Field & { done: () => void }) {
  const [upper, setUpper] = useState(false);
  const [symbols, setSymbols] = useState(false);
  const { ref, focusKey } = useNavGroup({ kind: 'column', hold: ALL_ARROWS, modal: true });
  const letters = upper ? LETTERS.toUpperCase() : LETTERS;
  const characters = '1234567890' + (symbols ? SYMBOLS : letters);

  useEffect(() => {
    const back = (event: KeyboardEvent) => {
      if (!['Escape', 'Backspace', 'BrowserBack'].includes(event.key)) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      done();
    };
    window.addEventListener('keydown', back, true);
    return () => window.removeEventListener('keydown', back, true);
  }, [done]);

  return createPortal(
    <FocusProvider value={focusKey}>
      <div className="leave-backdrop" onClick={(e) => { e.stopPropagation(); done(); }}>
        <div
          ref={ref}
          className="leave net-keyboard"
          role="dialog"
          aria-label={label}
          onClick={(e) => e.stopPropagation()}
        >
          <strong>{label}</strong>
          <div className="net-preview">
            <span>{type === 'password' ? '•'.repeat([...value].length) : value}</span>
          </div>
          <Characters characters={characters} add={(ch) => onChange(value + ch)} />
          <FocusGroup kind="row" className="osk-row">
            <FocusButton className="osk-key" onSelect={() => { setUpper(!upper); setSymbols(false); }}>
              {upper ? 'abc' : 'ABC'}
            </FocusButton>
            <FocusButton className="osk-key" onSelect={() => setSymbols(!symbols)}>
              {symbols ? 'Letters' : '#+='}
            </FocusButton>
            <FocusButton className="osk-key" onSelect={() => onChange(value + ' ')}>Space</FocusButton>
            <FocusButton className="osk-key" onSelect={() => onChange([...value].slice(0, -1).join(''))}>
              Delete
            </FocusButton>
            <FocusButton className="osk-key" onSelect={done}>Done</FocusButton>
          </FocusGroup>
        </div>
      </div>
    </FocusProvider>,
    document.body
  );
}

export default function NetworkInput({ label, children, ...field }: Field & { children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="settings-field">
      <span>{label}</span>
      <FocusGroup kind="row" className={children ? 'folder-password' : 'folder-input'} current={field.focusKey}>
        <FocusInput {...field} label={label} className="settings-input" />
        {children}
        <FocusButton className="btn-secondary" onSelect={() => setOpen(true)}>Keyboard</FocusButton>
      </FocusGroup>
      {open && <Keyboard {...field} label={label} done={() => setOpen(false)} />}
    </div>
  );
}
