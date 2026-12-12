/**
 * Settings → Playback → Opening videos: offering Skrin to the system as a
 * video player (default_player.rs).
 *
 * Windows: a switch, "Offered to Windows as a video player" — on by default
 * for a copy the installer made, off for the ZIP — and beside it a button that
 * opens Skrin's page in Default apps. The switch never opens Windows'
 * settings, and Windows lets only the user choose the default, so the button
 * is where that happens.
 *
 * Linux: the packages offer themselves; the unpacked folder has a button for
 * the app menu. Either way "Make Skrin the default…" sets the default for its
 * video types with `xdg-mime`, on a press, and says what it did.
 */
import { useEffect, useState } from 'react';
import ChoiceRow from './ChoiceRow';
import ConfirmButton from './ConfirmButton';
import FocusButton from './FocusButton';
import FocusGroup from './FocusGroup';
import { userError } from './errors';
import {
  makeDefaultPlayer,
  offerAsPlayer,
  openDefaultApps,
  playerOffer,
  removeAsPlayer,
  type PlayerOffer,
} from './api';

export default function VideoPlayerSection({ linux }: { linux: boolean }) {
  const [state, setState] = useState<PlayerOffer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    playerOffer()
      .then((answer) => live && setState(answer))
      .catch((e: unknown) => live && setError(userError(e)));
    return () => {
      live = false;
    };
  }, []);

  const run = (action: () => Promise<unknown>) => {
    setError(null);
    setSaid(null);
    action()
      .then((result) => {
        if (typeof result === 'string') setSaid(result);
        return playerOffer();
      })
      .then(setState)
      .catch((e: unknown) => setError(userError(e)));
  };

  const offered = state?.offered ?? false;

  return (
    <section className="settings-section">
      <h2>Opening videos</h2>
      <p className="settings-intro">
        Skrin plays any video you open with it from {linux ? 'your file manager' : 'File Explorer'},
        or drop on its window, whether
        or not it is in your library. One in the library plays as itself; any other is remembered
        where you stopped. Started for a video, Skrin closes when the video is done.
      </p>
      {state === null && !error ? null : linux ? (
        <>
          {!state?.installed && (
            <FocusGroup kind="row" className="settings-row">
              {offered ? (
                <ConfirmButton
                  className="btn-secondary"
                  confirmLabel="Yes, take Skrin out"
                  onConfirm={() => run(removeAsPlayer)}
                >
                  Take Skrin out of the app menu
                </ConfirmButton>
              ) : (
                <FocusButton className="btn-secondary" onSelect={() => run(offerAsPlayer)}>
                  Add Skrin to the app menu
                </FocusButton>
              )}
            </FocusGroup>
          )}
          {/* Always there: where the system cannot do it, pressing says why. */}
          <FocusGroup kind="row" className="settings-row">
            <FocusButton className="btn-secondary" onSelect={() => run(makeDefaultPlayer)}>
              Make Skrin the default…
            </FocusButton>
          </FocusGroup>
          <p className="settings-hint">
            {state?.installed
              ? 'Skrin is in the app menu and in Open with for video files. '
              : offered
                ? 'Skrin is in the app menu and in Open with for video files, from this folder. '
                : 'Puts this folder’s Skrin in the app menu and in Open with for video files. '}
            {state?.can_make_default
              ? 'Make Skrin the default makes it open every kind of video it plays, for you only; you can change that back in your file manager.'
              : 'Your file manager is where you choose which program opens each kind of video.'}
          </p>
          {said && <p className="settings-hint">{said}</p>}
        </>
      ) : (
        <>
          <ChoiceRow
            label="Offered to Windows as a video player"
            choices={[
              { value: 'off', label: 'Off' },
              { value: 'on', label: 'On' },
            ]}
            value={offered ? 'on' : 'off'}
            onChange={(v) => run(v === 'on' ? offerAsPlayer : removeAsPlayer)}
            note={
              offered
                ? 'Skrin is in Open with for video files, and in Windows’ Default apps. Off takes it out of both again.'
                : 'On puts Skrin in Open with for video files and in Windows’ Default apps. Nothing else changes in Windows.'
            }
            hint={
              state?.installed
                ? undefined
                : 'This copy runs from a folder, so it is off until you switch it on; if you delete the folder, switch it off first.'
            }
          />
          {offered && (
            <FocusGroup kind="row" className="settings-row">
              <FocusButton className="btn-secondary" onSelect={() => run(openDefaultApps)}>
                Make Skrin the default…
              </FocusButton>
            </FocusGroup>
          )}
          <p className="settings-hint">
            Windows lets only you choose which program opens each kind of video; this opens
            Default apps on Skrin&rsquo;s page for it.
          </p>
        </>
      )}
      {error && <p className="settings-error">{error}</p>}
    </section>
  );
}
