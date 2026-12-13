/**
 * A child's profile (PROFILES.md §3): what it may see. Two rules, both
 * applied: the library folders chosen for the child (`profile_roots`;
 * default every film and show folder, no Videos folder), and a rating
 * ceiling in the system country's own steps (ageRating.ts). A title with no
 * rating known here is shown only because its folder is allowed for the
 * child (owner's answer 2: the folder is the yes) — never by a guess.
 *
 * Applied where the library reaches the page (Browse's title list, its
 * Continue rail and folders, a title page's "More like this" and collection,
 * an actor's page), so Home, rails, search and collections follow.
 */
import { useMemo } from 'react';
import { localRating, useSystemCountry } from '../ui/ageRating';
import { currentProfile, useProfiles, type Profile } from './profiles';

/** A country's steps, youngest first: what Settings offers as a ceiling. */
interface Steps {
  steps: string[];
  /** Every label TMDB uses there, with the age it allows from. */
  ages: Record<string, number>;
}

const table = (steps: [string, number][], more: [string, number][] = []): Steps => ({
  steps: steps.map(([label]) => label),
  ages: Object.fromEntries([...steps, ...more].map(([l, a]) => [l.toUpperCase(), a])),
});

const COUNTRIES: Record<string, Steps> = {
  US: table(
    [['G', 0], ['PG', 10], ['PG-13', 13], ['R', 17], ['NC-17', 18]],
    [['TV-Y', 0], ['TV-G', 0], ['TV-Y7', 7], ['TV-PG', 10], ['TV-14', 14], ['TV-MA', 17]]
  ),
  GB: table([['U', 0], ['PG', 8], ['12A', 12], ['15', 15], ['18', 18]], [['12', 12], ['R18', 18]]),
  IE: table([['G', 0], ['PG', 8], ['12A', 12], ['15A', 15], ['16', 16], ['18', 18]]),
  DK: table([['A', 0], ['7', 7], ['11', 11], ['15', 15]]),
  NO: table([['A', 0], ['6', 6], ['9', 9], ['12', 12], ['15', 15], ['18', 18]]),
  SE: table([['Btl', 0], ['7', 7], ['11', 11], ['15', 15]]),
  FI: table([['S', 0], ['K-7', 7], ['K-12', 12], ['K-16', 16], ['K-18', 18]], [['7', 7], ['12', 12], ['16', 16], ['18', 18]]),
  DE: table([['0', 0], ['6', 6], ['12', 12], ['16', 16], ['18', 18]]),
  FR: table([['U', 0], ['10', 10], ['12', 12], ['16', 16], ['18', 18]], [['TP', 0]]),
  NL: table([['AL', 0], ['6', 6], ['9', 9], ['12', 12], ['14', 14], ['16', 16], ['18', 18]]),
  ES: table([['APTA', 0], ['7', 7], ['12', 12], ['16', 16], ['18', 18]], [['A', 0]]),
  IT: table([['T', 0], ['6+', 6], ['14+', 14], ['18+', 18]], [['VM14', 14], ['VM18', 18]]),
  CA: table([['G', 0], ['PG', 8], ['14A', 14], ['18A', 18], ['R', 18]]),
  AU: table([['G', 0], ['PG', 8], ['M', 15], ['MA15+', 15], ['R18+', 18]], [['X18+', 18]]),
  NZ: table([['G', 0], ['PG', 8], ['M', 16], ['R13', 13], ['R16', 16], ['R18', 18]]),
};

/** Where the country is not in the table: ages, which most labels carry as digits. */
const BY_AGE = table([['7', 7], ['12', 12], ['15', 15], ['18', 18]]);

export function stepsFor(country: string | null): Steps {
  return (country && COUNTRIES[country]) || BY_AGE;
}

/** The age a label allows from, in that country; null when it cannot be told. */
export function ageOf(label: string | null | undefined, country: string | null): number | null {
  if (!label) return null;
  const known = stepsFor(country).ages[label.trim().toUpperCase()];
  if (known !== undefined) return known;
  const digits = /(\d{1,2})/.exec(label)?.[1];
  return digits ? Number(digits) : null;
}

/** What a child's profile allows, or null for a grown-up's. */
export interface ChildRules {
  ceiling: string | null;
  /** Library folders; empty is every film and show folder. */
  roots: number[];
}

export function rulesOf(p: Profile | undefined, roots: number[]): ChildRules | null {
  if (!p?.is_child) return null;
  return { ceiling: p.rating_ceiling, roots };
}

interface Rated {
  certifications?: string | null;
  root_ids?: number[];
}

/** Defaults are written when the profile is created. No rows means no folders. */
export function rootAllowed(rootId: number, rules: ChildRules): boolean {
  return rules.roots.includes(rootId);
}

/** A title the child may see: in one of its folders, and not over its ceiling. */
export function titleAllowed(
  t: Rated,
  rules: ChildRules | null,
  country: string | null
): boolean {
  if (!rules) return true;
  const roots = t.root_ids ?? [];
  if (!roots.some((r) => rootAllowed(r, rules))) return false;
  const ceiling = ageOf(rules.ceiling, country);
  if (ceiling === null) return true;
  const age = ageOf(localRating(t.certifications, country), country);
  // No rating known here: the folder said yes.
  return age === null || age <= ceiling;
}

/** The current profile's rules and the country, for filtering lists; null for a grown-up. */
export function useChildRules(): { rules: ChildRules; country: string | null } | null {
  const s = useProfiles();
  const country = useSystemCountry();
  const me = currentProfile(s);
  return useMemo(() => {
    const rules = rulesOf(me, s.roots);
    return rules ? { rules, country } : null;
  }, [me, s.roots, country]);
}

/** The current profile is a child's (hidden screens and actions, §3). */
export function useIsChild(): boolean {
  return currentProfile(useProfiles())?.is_child ?? false;
}

/** Whether a file's path is inside one of these folders (Videos, Continue). */
export function pathInRoots(path: string, roots: readonly { path: string }[]): boolean {
  // Only drive letters and UNC paths use Windows case and separator rules.
  const norm = (s: string) => /^[a-z]:[\\/]|^\\\\/i.test(s) ? s.replace(/\\/g, '/').toLowerCase() : s;
  const p = norm(path);
  if (p.split('/').includes('..')) return false;
  return roots.some((r) => p.startsWith(`${norm(r.path).replace(/\/+$/, '')}/`));
}

/** A title can span several folders. Check the actual file on every transition. */
export function childCanPlay(
  target: { path: string; titleId: number | null },
  folders: readonly { path: string }[],
  titles: readonly { id: number }[]
): boolean {
  return pathInRoots(target.path, folders) &&
    (target.titleId === null || titles.some((t) => t.id === target.titleId));
}
