/**
 * "Who's watching?" (PROFILES.md §3, owner's answer 1): a row of tiles over
 * the whole screen at every start with more than one profile, the last one
 * used focused. Also opened from Home's profile tile to switch.
 *
 * Remote and controller: Left/Right, OK or A picks. Keyboard: arrows and
 * Enter, and a name's first letter jumps to it. Mouse: click a tile. Back at
 * start is Home's Back (the leave dialog in TV mode); Back when switching
 * goes back to Home as it was.
 */
import { useEffect } from 'react';
import { FocusProvider } from './FocusGroup';
import { useFocusGroup } from './focusGroups';
import { navFocus, navFocused } from './focusStore';
import FocusButton from './FocusButton';
import { colourOf, letterOf, nameOf, pickerKey, type Profile } from '../profiles/profiles';

/** Skrin's own coloured letter tile: no photos, no stock pictures. */
export function ProfileLetter({ profile, small = false }: { profile: Profile; small?: boolean }) {
  return (
    <span
      className={`profile-letter${small ? ' small' : ''}`}
      style={{ background: colourOf(profile) }}
      aria-hidden="true"
    >
      {letterOf(profile)}
    </span>
  );
}

interface Props {
  profiles: Profile[];
  /** Focused on arrival: the last one used. */
  current: number;
  onPick: (id: number) => void;
  /** Back: at start, Home's Back (the leave dialog in TV mode); when switching, back to Home. */
  onBack: () => void;
}

export default function ProfilePicker({ profiles, current, onPick, onBack }: Props) {
  const first = profiles.some((p) => p.id === current) ? current : profiles[0]?.id;
  const { ref, focusKey } = useFocusGroup('menu', {
    axis: 'x',
    current: first === undefined ? undefined : pickerKey(first),
    wrap: 'none',
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'BrowserBack') {
        e.preventDefault();
        e.stopPropagation();
        onBack();
        return;
      }
      // A name's first letter jumps to it; again, to the next with that letter.
      if (e.key.length === 1 && /\p{L}|\p{N}/u.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey) {
        const letter = e.key.toUpperCase();
        const matching = profiles.filter((p) => letterOf(p) === letter);
        if (matching.length === 0) return;
        const at = matching.findIndex((p) => navFocused() === pickerKey(p.id));
        const next = matching[(at + 1) % matching.length];
        e.preventDefault();
        e.stopPropagation();
        navFocus(pickerKey(next.id));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [profiles, onBack]);

  return (
    <FocusProvider value={focusKey}>
      <div className="profile-picker">
        <h1>Who&apos;s watching?</h1>
        <div className="profile-picker-row" ref={ref} role="dialog" aria-label="Who's watching?">
          {profiles.map((p) => (
            <ProfilePickTile key={p.id} profile={p} onPick={onPick} />
          ))}
        </div>
      </div>
    </FocusProvider>
  );
}

function ProfilePickTile({ profile, onPick }: { profile: Profile; onPick: (id: number) => void }) {
  return (
    <FocusButton
      focusKey={pickerKey(profile.id)}
      className="profile-pick"
      label={nameOf(profile)}
      onSelect={() => onPick(profile.id)}
    >
      <span className="profile-pick-inner">
        <ProfileLetter profile={profile} />
        <span className="profile-pick-name">{nameOf(profile)}</span>
      </span>
    </FocusButton>
  );
}
