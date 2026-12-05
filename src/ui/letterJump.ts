/**
 * The letters of a grid ordered by title, for jumping by letter
 * (LetterRail.tsx): each letter once, with the first entry filed under it,
 * in the grid's own order — so a reversed grid lists them Z to A.
 */

/** Fewer entries than this are no long grid: no letters. */
export const LETTERS_FROM = 30;

const base = new Intl.Collator(undefined, { sensitivity: 'base' });

/**
 * The letter a name files under. An accented letter the system's order files
 * with its plain one goes with it (É with E); one it sorts apart keeps its
 * own (Å in Norwegian). Digits, signs and other scripts are `#`.
 */
export function letterOf(name: string): string {
  const first = [...name.trim().normalize('NFC')][0] ?? '';
  const upper = first.toLocaleUpperCase();
  if (!/^\p{Script=Latin}$/u.test(upper)) return '#';
  const plain = upper.normalize('NFD')[0];
  return base.compare(upper, plain) === 0 ? plain : upper;
}

export interface Letter {
  letter: string;
  /** The first entry filed under it. */
  index: number;
}

export function lettersIn(names: readonly string[]): Letter[] {
  const seen = new Set<string>();
  const out: Letter[] = [];
  names.forEach((name, index) => {
    const letter = letterOf(name);
    if (seen.has(letter)) return;
    seen.add(letter);
    out.push({ letter, index });
  });
  return out;
}
