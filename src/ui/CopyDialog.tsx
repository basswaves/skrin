/**
 * The frame of Copy a library's two screens (SendLibrary, ReceiveLibrary):
 * the leave dialog's look, wider, one focus group (a menu: it gives the ring
 * back to the button that opened it). Each step names its first control;
 * the ring goes there when the step changes. Back, Escape, B and Backspace
 * (outside a text field) go back a step.
 */
import { useEffect, type ReactNode } from 'react';
import { FocusProvider } from './FocusGroup';
import { useFocusGroup } from './focusGroups';
import { focusTo } from './focus';

interface Props {
  label: string;
  /** The step's first control, by focus key. */
  first: string;
  onBack: () => void;
  /** While a pad is open over it, its keys are the pad's. */
  paused?: boolean;
  children: ReactNode;
}

export default function CopyDialog({ label, first, onBack, paused = false, children }: Props) {
  const { ref, focusKey } = useFocusGroup('menu', { current: first });

  useEffect(() => {
    if (!paused) focusTo(first);
  }, [first, paused]);

  useEffect(() => {
    if (paused) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement;
      if (e.key === 'Escape' || e.key === 'BrowserBack' || (e.key === 'Backspace' && !typing)) {
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [paused, onBack]);

  return (
    <FocusProvider value={focusKey}>
      <div className="leave-backdrop">
        <div className="leave copy-dialog" ref={ref} role="dialog" aria-label={label}>
          {children}
        </div>
      </div>
    </FocusProvider>
  );
}
