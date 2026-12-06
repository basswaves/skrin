/**
 * Settings behind the household PIN, once a child's profile exists
 * (PROFILES.md §3, owner's answer 6). A PIN deleted at the computer (the
 * way to reset a forgotten one) is made again here.
 */
import { useEffect, useState } from 'react';
import PinPad from './PinPad';
import { pinStatus } from '../profiles/profiles';

export default function SettingsLock({ onOpen, onCancel }: { onOpen: () => void; onCancel: () => void }) {
  const [set, setSet] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void pinStatus()
      .then((s) => live && setSet(s.set))
      // Unknown: ask for the PIN rather than open.
      .catch(() => live && setSet(true));
    return () => {
      live = false;
    };
  }, []);
  if (set === null) return null;
  return (
    <PinPad
      mode={set ? 'check' : 'make'}
      title={set ? 'Settings' : 'Settings: make a new household PIN'}
      onDone={onOpen}
      onCancel={onCancel}
    />
  );
}
