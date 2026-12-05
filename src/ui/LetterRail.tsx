/**
 * Jump by letter in a long grid ordered by title: a strip of letters on the
 * window's right edge. OK or a click puts the ring on the first title under
 * that letter. By keys, a remote or a controller it is Right from the grid's
 * last column; Left goes back to the grid. Typing is untouched: letters on a
 * keyboard narrow the page (pageFilter.tsx).
 *
 * Fixed to the window, so the page never scrolls for it
 * (`data-edge-rail`, focusStore.ts).
 */
import { useEffect, useState } from 'react';
import FocusButton from './FocusButton';
import { FocusProvider } from './FocusGroup';
import { useNavGroup } from './focusGroups';
import { navFocused, navWatch } from './focusStore';
import { letterOf, type Letter } from './letterJump';

export default function LetterRail({
  letters,
  gridKey,
  nameOf,
  onJump,
}: {
  letters: Letter[];
  /** The grid's focus area: the rail is entered on the letter of the card in hand. */
  gridKey: string;
  /** The name of the entry holding the focus key, if it is one of the grid's. */
  nameOf: (focusKey: string) => string | undefined;
  onJump: (index: number) => void;
}) {
  const [here, setHere] = useState<string | null>(null);
  useEffect(
    () =>
      navWatch(gridKey, () => {
        const key = navFocused();
        const name = key === null ? undefined : nameOf(key);
        if (name !== undefined) setHere(letterOf(name));
      }),
    [gridKey, nameOf]
  );
  const current = letters.find((l) => l.letter === here) ?? letters[0];
  const { ref, focusKey } = useNavGroup<HTMLElement>(
    { kind: 'column', current: current ? `letter:${current.letter}` : null },
    { focusKey: 'letter-rail' }
  );
  return (
    <FocusProvider value={focusKey}>
      <nav className="letter-rail" aria-label="Jump to a letter" data-edge-rail="" ref={ref}>
        {letters.map((l) => (
          <FocusButton
            key={l.letter}
            focusKey={`letter:${l.letter}`}
            className={`letter-rail-letter${l.letter === here ? ' here' : ''}`}
            label={l.letter === '#' ? 'Jump to numbers and others' : `Jump to ${l.letter}`}
            onSelect={() => onJump(l.index)}
          >
            {l.letter}
          </FocusButton>
        ))}
      </nav>
    </FocusProvider>
  );
}
