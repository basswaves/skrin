/**
 * Type to narrow the page you are on (owner's F1 + GitHub #34, round 14 D1
 * option A, 2026-12-04; S and L moved to Ctrl, 2026-12-05).
 *
 * On Movies, TV shows, a See-all shelf, the Library and a Videos folder,
 * typing narrows *that page* at once: the first letter opens a bar at the top
 * with what was typed and a ✕, and the box takes the rest. Back or Esc clears
 * it before it would leave the page. A remote gets a Filter button at the top
 * of the page that opens the same box, with Skrin's letters in the TV layout.
 * Search stays for "everything" (people, videos, all kinds); on Home, which
 * is not a list, typing opens Search (Browse.tsx). The same bar is where
 * later narrowing goes (#33's "Missing from disk", select many).
 *
 * Every letter is typing here: Play something and My list, once S and L, are
 * Ctrl+S and Ctrl+L. `?` stays the shortcuts list; a space is a space only
 * once something is typed (alone it is nothing to look for).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import FocusButton from './FocusButton';
import FocusGroup from './FocusGroup';
import FocusInput from './FocusInput';
import OnScreenKeyboard from './OnScreenKeyboard';
import { navFocus } from './focusStore';
import { fold } from './search';
import { useTvMode } from './tv';
import type { Title } from './api';

export const FILTER_INPUT_KEY = 'page-filter-input';
export const FILTER_BUTTON_KEY = 'page-filter-button';

export interface PageFilter {
  text: string;
  open: boolean;
  setText: (text: string) => void;
  /** Open the box empty, the ring in it (the Filter button). */
  start: () => void;
  /** Close and forget it, the ring back on the Filter button. */
  clear: () => void;
}

/** A key that types: one character, no Ctrl, Alt or Cmd. */
export function typesALetter(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey'>): boolean {
  return e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && e.key !== '?';
}

/** Whether keys pressed now belong to something else: a text box, a dialog. */
export function typingElsewhere(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return true;
  return document.querySelector('[role="dialog"]') !== null;
}

/** Whether `needle` is in `text`, case, accents and width aside (search.ts `fold`). */
export function matches(text: string | null | undefined, needle: string): boolean {
  const n = fold(needle.trim());
  return !n || fold(text ?? '').includes(n);
}

/** The titles the filter keeps, in the page's own order: by name, other-language name or year. */
export function filterTitles(titles: Title[], needle: string): Title[] {
  if (!needle.trim()) return titles;
  return titles.filter(
    (t) => matches(t.title, needle) || matches(t.english_title, needle) || String(t.year ?? '') === needle.trim()
  );
}

export function usePageFilter(): PageFilter {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  /** Where the ring goes once the bar is drawn (or gone). */
  const wanted = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (!wanted.current) return;
    navFocus(wanted.current);
    wanted.current = null;
  });

  const start = useCallback(() => {
    setOpen(true);
    wanted.current = FILTER_INPUT_KEY;
  }, []);
  const clear = useCallback(() => {
    setText('');
    setOpen(false);
    wanted.current = FILTER_BUTTON_KEY;
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const inBox = (e.target as HTMLElement | null)?.closest?.('.page-filter') !== null;
      if (open && (e.key === 'Escape' || e.key === 'BrowserBack' || (e.key === 'Backspace' && !inBox))) {
        // Before Browse's Back (capture): the filter goes first, the page stays.
        e.preventDefault();
        e.stopPropagation();
        clear();
        return;
      }
      if (open || !typesALetter(e) || e.key === ' ' || typingElsewhere(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      setText(e.key);
      start();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, start, clear]);

  return { text, open, setText, start, clear };
}

/** The button at the top of the page that opens the box: a remote's way in (and a mouse's). */
export function FilterButton({ filter }: { filter: PageFilter }) {
  if (filter.open) return null;
  return (
    <FocusButton
      focusKey={FILTER_BUTTON_KEY}
      className="btn-secondary page-filter-button"
      title="Or just start typing"
      onSelect={filter.start}
    >
      Filter
    </FocusButton>
  );
}

/** The bar: what was typed, a ✕, and in the TV layout Skrin's letters. */
export function FilterBar({ filter }: { filter: PageFilter }) {
  const tv = useTvMode();
  if (!filter.open) return null;
  return (
    <div className="page-filter" data-sticky-top="">
      <FocusGroup kind="row" className="page-filter-row">
        <FocusInput
          focusKey={FILTER_INPUT_KEY}
          className="search-input page-filter-input"
          value={filter.text}
          onChange={filter.setText}
          placeholder="Filter this page…"
        />
        <FocusButton className="btn-secondary page-filter-clear" label="Clear the filter" onSelect={filter.clear}>
          ✕
        </FocusButton>
      </FocusGroup>
      {tv && <OnScreenKeyboard value={filter.text} onChange={filter.setText} />}
    </div>
  );
}

/** Said where the filter leaves nothing. */
export function NothingMatches({ filter }: { filter: PageFilter }) {
  if (!filter.text.trim()) return null;
  return <p className="muted">Nothing here matches “{filter.text.trim()}”.</p>;
}
