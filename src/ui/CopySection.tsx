/**
 * Settings → Advanced → Copy to another device (copying.rs, round 17 C):
 * Move to a new computer's file, sent over the home network to another
 * Skrin and merged into its library. Shown on every system, TV boxes too:
 * no file picker is needed.
 */
import { useState } from 'react';
import FocusButton from './FocusButton';
import FocusGroup from './FocusGroup';
import SendLibrary from './SendLibrary';
import ReceiveLibrary from './ReceiveLibrary';

export default function CopySection() {
  const [open, setOpen] = useState<'send' | 'receive' | null>(null);
  return (
    <section className="settings-section">
      <h2>Copy to another device</h2>
      <p className="settings-intro">
        Copy what you watched and where you stopped, every profile, your playlists, My list, the
        matches you corrected by hand and your settings to another Skrin on this home network, such
        as the TV&rsquo;s. It is added to what is there: nothing is un-watched, and the newer resume
        point is kept.
      </p>
      <p className="settings-hint">
        Straight from device to device, on your home network only. No sign-in, key, password or the
        household PIN goes with it: type them again there.
      </p>
      <FocusGroup kind="row" className="settings-row">
        <FocusButton className="btn-secondary" focusKey="copy-send" onSelect={() => setOpen('send')}>
          Copy this library to another device…
        </FocusButton>
        <FocusButton className="btn-secondary" focusKey="copy-receive" onSelect={() => setOpen('receive')}>
          Receive a library…
        </FocusButton>
      </FocusGroup>
      {open === 'send' && <SendLibrary onClose={() => setOpen(null)} />}
      {open === 'receive' && <ReceiveLibrary onClose={() => setOpen(null)} />}
    </section>
  );
}
