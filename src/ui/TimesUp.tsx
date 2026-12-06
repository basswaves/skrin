/**
 * "Time's up" (PROFILES.md §3, input table): a child's daily watch time is
 * used, so nothing new starts. OK goes back to Home; the household PIN gives
 * 30 more minutes today (profiles.rs `extend_watch`). One screen, the same by
 * remote, controller, keyboard and mouse.
 */
import { useCallback, useEffect, useState } from 'react';
import { FocusProvider } from './FocusGroup';
import { useFocusGroup } from './focusGroups';
import FocusButton from './FocusButton';
import PinPad from './PinPad';
import { userError } from './errors';
import { extendWatchTime } from '../profiles/watchTime';

export const TIMES_UP_KEY = 'times-up-home';

export default function TimesUp({ onClose, onMore }: { onClose: () => void; onMore: () => void }) {
  const { ref, focusKey } = useFocusGroup('menu', { current: TIMES_UP_KEY });
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (asking) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'BrowserBack') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [asking, onClose]);

  const more = useCallback(() => {
    setAsking(false);
    extendWatchTime()
      .then(onMore)
      .catch((e: unknown) => setError(userError(e)));
  }, [onMore]);

  if (asking) {
    return <PinPad mode="check" title="30 more minutes today" onDone={more} onCancel={() => setAsking(false)} />;
  }
  return (
    <FocusProvider value={focusKey}>
      <div className="leave-backdrop" onClick={onClose}>
        <div
          className="leave times-up"
          ref={ref}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-label="Time's up"
        >
          <h2>Time&apos;s up for today</h2>
          <p>Today&apos;s watch time is used. It starts again tomorrow morning.</p>
          <div className="leave-choices">
            <FocusButton focusKey={TIMES_UP_KEY} className="leave-choice" onSelect={onClose}>
              Back to Home
            </FocusButton>
            <FocusButton focusKey="times-up-more" className="leave-choice" onSelect={() => setAsking(true)}>
              30 more minutes (household PIN)
            </FocusButton>
          </div>
          {error && <p className="leave-error">{error}</p>}
        </div>
      </div>
    </FocusProvider>
  );
}
