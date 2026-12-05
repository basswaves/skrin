/**
 * Audio & subtitles on a title's page, before Play (trackPick.ts): the
 * file's sound languages and subtitle languages, the ones it opens with
 * marked. A choice is kept for the title at once, as if made in the player,
 * and the dialog stays open for the other half; Back or Done closes it.
 *
 * A menu like the Version list: the ring starts on the sound (or the
 * subtitles) the file opens with and never leaves the dialog; it goes back
 * to the button that opened it on close (focusStore.ts).
 */
import { useEffect } from 'react';
import { useFocusGroup } from './focusGroups';
import { FocusProvider } from './FocusGroup';
import FocusButton from './FocusButton';
import type { TrackPick } from './trackPick';

const audioKey = (code: string) => `pick-audio-${code}`;
const subKey = (code: string) => `pick-sub-${code}`;

interface Props {
  what: string;
  /** For a show: the choice is kept for the whole show. */
  show: boolean;
  pick: TrackPick;
  onChoose: (choice: { audio: string } | { sub: string }) => void;
  onClose: () => void;
}

export default function TrackChoiceDialog({ what, show, pick, onChoose, onClose }: Props) {
  const start =
    pick.audio.length > 0
      ? audioKey(pick.audioNow ?? pick.audio[0].code)
      : subKey(pick.subNow ?? 'off');
  const { ref, focusKey } = useFocusGroup('menu', { current: start });
  const close = onClose;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'BrowserBack') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [close]);

  const option = (key: string, on: boolean, text: string, choose: () => void) => (
    <FocusButton
      key={key}
      focusKey={key}
      className={`leave-choice ${on ? 'version-current' : ''}`}
      label={on ? `${text}, chosen` : text}
      onSelect={choose}
    >
      {on ? `✓ ${text}` : text}
    </FocusButton>
  );

  return (
    <FocusProvider value={focusKey}>
      <div className="leave-backdrop" onClick={close}>
        <div
          className="leave versions track-choice"
          ref={ref}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-label="Audio & subtitles"
        >
          <h2>Audio &amp; subtitles</h2>
          <p className="muted">
            {what}: from what the file holds. Kept for {show ? 'this show' : 'this film'}, as if chosen
            while watching.
            {pick.chosen ? '' : ' Until you choose, Settings decide.'}
          </p>
          {pick.audio.length > 0 && (
            <>
              <h3 className="track-choice-head">Audio</h3>
              <div className="leave-choices">
                {pick.audio.map((l) =>
                  option(audioKey(l.code), pick.audioNow === l.code, l.name, () => onChoose({ audio: l.code }))
                )}
              </div>
            </>
          )}
          {pick.subs.length > 0 && (
            <>
              <h3 className="track-choice-head">Subtitles</h3>
              <div className="leave-choices">
                {option(subKey('off'), pick.subNow === 'off', 'Off', () => onChoose({ sub: 'off' }))}
                {pick.subs.map((l) =>
                  option(subKey(l.code), pick.subNow === l.code, l.name, () => onChoose({ sub: l.code }))
                )}
              </div>
            </>
          )}
          <div className="leave-choices">
            <FocusButton className="leave-choice track-choice-done" onSelect={close}>
              Done
            </FocusButton>
          </div>
        </div>
      </div>
    </FocusProvider>
  );
}
