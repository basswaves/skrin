/**
 * Shows in a folder added as Movies, and episodes with only their name in a TV
 * folder: what each file of a small library is read as. Every name is made up.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { FolderNames, LibraryKind, LibraryRoot, MediaFile } from './api';
import { MATCH_THRESHOLD, scoreCandidate } from '../metadata/score';
import { baseName, parentOf } from './folderNames';
import { initParser, parseForLibrary } from './parse';
import { foldersToAsk, showSigns } from './showSigns';

beforeAll(initParser);

/** What `folder_names` answers for these files. */
function inside(files: MediaFile[], dirs: string[]): FolderNames[] {
  return dirs.map((dir) => ({
    dir,
    files: files.filter((f) => f.parent_dir === dir).map((f) => f.file_name),
    folders: [
      ...new Set(files.map((f) => f.parent_dir).filter((d) => parentOf(d) === dir).map(baseName)),
    ],
  }));
}

/** Each file as `title (year) SxEy kind`, by its path below the library folder. */
function read(kind: LibraryKind, paths: string[]): Record<string, string> {
  const root = kind === 'tv' ? 'D:/TV' : 'D:/Movies';
  const roots: LibraryRoot[] = [{ id: 1, path: root, kind, file_count: 0 }];
  const files = paths.map((p, i) => {
    const path = `${root}/${p}`;
    return { id: i, path, parent_dir: parentOf(path), file_name: baseName(path) } as MediaFile;
  });
  const signs = showSigns(files, roots, inside(files, foldersToAsk(files, roots)));
  return Object.fromEntries(
    files.map((file, i) => {
      const p = parseForLibrary(file, roots, signs.get(file.id));
      const place = `${p.season === null ? '' : `S${p.season}`}${p.episode === null ? '' : `E${p.episode}`}`;
      return [
        paths[i],
        [p.title, p.year && `(${p.year})`, place, p.kind].filter(Boolean).join(' '),
      ];
    })
  );
}

/** Whether the matcher would look for it as a show (`isSeriesFile`, match.ts). */
const asShow = (reading: string) => / S?\d*(?:S\d+|E\d+)|(?:named|numbered|dated)$/.test(reading);

const one = (kind: LibraryKind, path: string) => read(kind, [path])[path];

describe('a show in a Movies folder', () => {
  it('is known by its season folder', () => {
    for (const [path, reading] of [
      ['Lantern Road/Season 1/02 - The Quiet Harbour.mkv', 'Lantern Road S1E2 episode'],
      ['Lantern Road/Season 1/02. The Quiet Harbour.mkv', 'Lantern Road S1E2 episode'],
      ['Lantern Road/Season 1/02 The Quiet Harbour.mkv', 'Lantern Road S1E2 episode'],
      ['Lantern Road/Season 1/02.mkv', 'Lantern Road S1E2 episode'],
      ['Lantern Road (2005)/Staffel 2/02 - The Quiet Harbour.mkv', 'Lantern Road (2005) S2E2 episode'],
      ['Lantern Road/S01/02 - The Quiet Harbour.mkv', 'Lantern Road S1E2 episode'],
      ['Lantern Road/Season 1/Disc 2/02 - The Quiet Harbour.mkv', 'Lantern Road E2 numbered'],
      ['Kids/Lantern Road/Season 1/02 - The Quiet Harbour.mkv', 'Lantern Road S1E2 episode'],
      ['Lantern Road/Season 1/Lantern Road S01E02.mkv', 'Lantern Road S1E2 episode'],
      ['Lantern Road Season 1/02 - The Quiet Harbour.mkv', 'Lantern Road S1E2 episode'],
      ['Lantern.Road.S01.1080p.BluRay/02 - The Quiet Harbour.mkv', 'Lantern Road S1E2 episode'],
      // The number is the episode's, whatever the name goes on with.
      ['Lantern Road/Season 1/02 - 100 Miles.mkv', 'Lantern Road S1E2 episode'],
      // The year an episode aired is not the show's.
      ['Lantern Road/Season 1/02 - The Quiet Harbour (2011).mkv', 'Lantern Road S1E2 episode'],
      // Only its name: the show's list says which.
      ['Lantern Road/Season 1/The Quiet Harbour.mkv', 'Lantern Road S1 episode'],
      ['Lantern Road Season 1/The Quiet Harbour.mkv', 'Lantern Road S1 episode'],
    ]) {
      expect(one('movies', path), path).toBe(reading);
    }
  });

  it('is known by numbers in a run, and that sign is marked as the weak one', () => {
    const names = ['The Quiet Harbour', 'Salt', 'Two Bells', 'The Long Way Down'];
    for (const written of [
      (n: number, name: string) => `0${n} - ${name}.mkv`,
      (n: number, name: string) => `0${n} ${name}.mkv`,
      (n: number, name: string) => `0${n}.${name.replace(/ /g, '.')}.mkv`,
      (n: number, name: string) => `${n} - ${name}.mkv`,
      (n: number, name: string) => `${n}. ${name}.mkv`,
    ]) {
      const paths = names.map((name, i) => `Lantern Road/${written(i + 1, name)}`);
      expect(Object.values(read('movies', paths)), paths[0]).toEqual(
        [1, 2, 3, 4].map((n) => `Lantern Road E${n} numbered`)
      );
    }
  });

  it('is asked about when one numbered file stands alone, not read as the film', () => {
    expect(one('movies', 'Lantern Road/02 - The Quiet Harbour.mkv')).toBe('Lantern Road E2 numbered');
  });

  it('keeps its Specials beside its seasons', () => {
    const special = 'Lantern Road/Specials/01 - Behind the Harbour.mkv';
    const both = read('movies', ['Lantern Road/Season 1/01 - Salt.mkv', special]);
    expect(both[special]).toBe('Lantern Road S0E1 episode');
  });

  it('has a show with no name go to Needs attention', () => {
    expect(one('movies', 'Season 1/02 - The Quiet Harbour.mkv')).toBe('S1E2 episode');
  });
});

describe('films in a Movies folder stay films', () => {
  /** Read as before there were signs: the parser alone. */
  function staysAsItWas(paths: string[]) {
    const root: LibraryRoot = { id: 1, path: 'D:/Movies', kind: 'movies', file_count: 0 };
    const now = read('movies', paths);
    for (const p of paths) {
      const path = `D:/Movies/${p}`;
      const file = { id: 1, path, parent_dir: parentOf(path), file_name: baseName(path) } as MediaFile;
      const plain = parseForLibrary(file, [root]);
      expect(plain.kind, p).toBe('movie');
      expect(asShow(now[p]), `${p}: ${now[p]}`).toBe(false);
      expect(now[p], p).toBe([plain.title, plain.year && `(${plain.year})`, 'movie'].filter(Boolean).join(' '));
    }
  }

  it('in a numbered collection with their years', () => {
    staysAsItWas([
      'Harbour Films/01 - First Harbour (1977).mkv',
      'Harbour Films/02 - Second Harbour (1980).mkv',
      'Harbour Films/03 - Third Harbour (1983).mkv',
    ]);
    staysAsItWas([
      'Captain Reed/01 - The Salt Coast (1977).mkv',
      'Captain Reed/02 - The Iron Coast (1980).mkv',
    ]);
    staysAsItWas(['Captain Reed/01. The Salt Coast 1977 1080p.mkv']);
  });

  it('in a numbered collection that says so, or whose films have its name', () => {
    staysAsItWas([
      'Captain Reed Collection/01 - The Salt Coast.mkv',
      'Captain Reed Collection/02 - The Iron Coast.mkv',
      'Captain Reed Collection/03 - The Glass Coast.mkv',
    ]);
    staysAsItWas([
      'Captain Reed/01 - Captain Reed.mkv',
      'Captain Reed/02 - Captain Reed and the Iron Coast.mkv',
      'Captain Reed/03 - The Glass Coast.mkv',
    ]);
  });

  it('of a trilogy in the first film’s folder', () => {
    staysAsItWas([
      'Captain Reed (1977)/Captain Reed.mkv',
      'Captain Reed (1977)/Captain Reed Part II.mkv',
      'Captain Reed (1977)/Captain Reed Part III.mkv',
    ]);
    staysAsItWas([
      'Captain Reed (1977)/1 - Captain Reed.mkv',
      'Captain Reed (1977)/2 - Captain Reed Returns.mkv',
      'Captain Reed (1977)/3 - Captain Reed Forever.mkv',
    ]);
  });

  it('whose names start with a number, or are one', () => {
    staysAsItWas([
      '12 Quiet Men/12 Quiet Men.mkv',
      'Drama/10 Things About Salt.mkv',
      'Drama/11 Harbours.mkv',
      'Drama/12 Quiet Men.mkv',
      'Drama/13 Bells.mkv',
      'Drama/1917.mkv',
      '9 (2009)/9.mkv',
      '9 (2009)/9.2009.1080p.mkv',
      '007 Harbour/007 Harbour.mkv',
      '12 Quiet Men.mkv',
    ]);
  });

  it('split over discs or parts', () => {
    staysAsItWas([
      'Captain Reed (1977)/CD1/Captain Reed.mkv',
      'Captain Reed (1977)/CD2/Captain Reed.mkv',
      'Captain Reed (1980)/Disc 1/Captain Reed.mkv',
      'Captain Reed (1980)/Disc 2/Captain Reed.mkv',
      'Captain Reed (1983)/CD1.mkv',
      'Captain Reed (1983)/CD2.mkv',
      'Captain Reed (1986)/1.mkv',
      'Captain Reed (1986)/2.mkv',
      'Captain Reed (1989)/01 - Part 1.mkv',
      'Captain Reed (1989)/02 - Part 2.mkv',
    ]);
  });

  it('with extras beside them', () => {
    staysAsItWas([
      'Captain Reed (1977)/Captain Reed (1977).mkv',
      'Captain Reed (1977)/Making the Salt Coast.mkv',
      'Captain Reed (1977)/Captain Reed (1977)-trailer.mkv',
    ]);
    // A film's own Specials: still never a show of the film's name.
    const extra = 'Captain Reed (1977)/Specials/01 - Making the Salt Coast.mkv';
    const all = read('movies', ['Captain Reed (1977)/Captain Reed (1977).mkv', extra]);
    expect(all[extra]).not.toMatch(/^Captain Reed/);
  });

  it('in folders that only begin like a season', () => {
    staysAsItWas([
      'Season of the Harbour/Season of the Harbour.mkv',
      'Season of the Harbour (2011)/Season of the Harbour (2011).mkv',
      'Open Season 2/Open Season 2.mkv',
      'Open Season 2 (2008)/Bears Again.mkv',
      'Open Season 3/03 - Open Season 3 (2010).mkv',
      'Series 7 The Harbours (2001)/Series 7 The Harbours.mkv',
    ]);
  });
});

describe('an episode with only its name in a TV folder', () => {
  it('is its folder’s show, never a film or a show of its own name', () => {
    for (const [path, reading] of [
      ['Lantern Road/The Quiet Harbour.mkv', 'Lantern Road named'],
      ['Lantern Road (2005)/The Quiet Harbour.mkv', 'Lantern Road (2005) named'],
      ['Lantern Road/Lantern Road - The Quiet Harbour.mkv', 'Lantern Road named'],
      ['Lantern Road/Pilot.mkv', 'Lantern Road named'],
      ['Lantern Road/Disc 1/The Quiet Harbour.mkv', 'Lantern Road named'],
      ['Lantern Road/Season 1/The Quiet Harbour.mkv', 'Lantern Road S1 episode'],
      ['Lantern Road (2005)/Season 1/The Quiet Harbour.mkv', 'Lantern Road (2005) S1 episode'],
      ['Lantern Road/Season 1/Lantern Road - The Quiet Harbour.mkv', 'Lantern Road S1 episode'],
      ['Lantern Road/Specials/The Quiet Harbour.mkv', 'Lantern Road S0 episode'],
      ['Lantern.Road.S01.1080p/The Quiet Harbour.mkv', 'Lantern Road S1 episode'],
      ['Lantern Road/Season 1/02 - The Quiet Harbour (2011).mkv', 'Lantern Road S1E2 episode'],
    ]) {
      expect(one('tv', path), path).toBe(reading);
    }
  });

  it('is not made of a film among the shows', () => {
    for (const [path, reading] of [
      ['Lantern Road/The Quiet Harbour (2013).mkv', 'The Quiet Harbour (2013) episode'],
      ['Lantern Road/The.Quiet.Harbour.2013.1080p.BluRay.mkv', 'The Quiet Harbour (2013) episode'],
      ['The Quiet Harbour/The Quiet Harbour.mkv', 'The Quiet Harbour episode'],
      ['The Quiet Harbour (2013)/The Quiet Harbour.mkv', 'The Quiet Harbour (2013) episode'],
      ['The Quiet Harbour (2013)/harbour.mkv', 'The Quiet Harbour (2013) episode'],
      ['The Quiet Harbour (2013)/1080p.mkv', 'The Quiet Harbour (2013) episode'],
      ['Lantern Road/Lantern Road The Movie.mkv', 'Lantern Road The Movie episode'],
      ['Movies/The Quiet Harbour.mkv', 'The Quiet Harbour episode'],
      ['The Quiet Harbour.mkv', 'The Quiet Harbour episode'],
      ['Lantern Road/The Quiet Harbour [tmdbid-12].mkv', 'The Quiet Harbour episode'],
    ]) {
      expect(asShow(reading)).toBe(false);
      expect(one('tv', path), path).toBe(reading);
    }
  });

  it('leaves names with a number or a date as they were read', () => {
    for (const [path, reading] of [
      ['Lantern Road/02 - The Quiet Harbour.mkv', 'Lantern Road E2 episode'],
      ['Lantern Road/Lantern Road S01E02.mkv', 'Lantern Road S1E2 episode'],
      ['Lantern Road/Lantern Road 2023-01-15.mkv', 'Lantern Road dated'],
      ['24/S01E01.mkv', '24 S1E1 episode'],
      // Not the show's: a numbered film collection kept among shows.
      ['Captain Reed/01 - The Salt Coast (1977).mkv', '01 (1977) E1 episode'],
    ]) {
      expect(one('tv', path), path).toBe(reading);
    }
  });
});

it('a number in front does not keep a name from its film, which is why the sign is needed', () => {
  const film = { providerId: '1', title: 'Quiet Harbour', year: 1999 };
  const { confidence } = scoreCandidate(film, { parsedTitle: '02 - Quiet Harbour', parsedYear: null });
  expect(confidence).toBeGreaterThanOrEqual(MATCH_THRESHOLD);
});

it('asks for the contents of no folder when nothing is in doubt', () => {
  const roots: LibraryRoot[] = [
    { id: 1, path: 'D:/Movies', kind: 'movies', file_count: 0 },
    { id: 2, path: 'D:/TV', kind: 'tv', file_count: 0 },
  ];
  const file = (path: string) =>
    ({ id: 1, path, parent_dir: parentOf(path), file_name: baseName(path) }) as MediaFile;
  expect(
    foldersToAsk(
      [file('D:/Movies/Captain Reed (1977)/Captain Reed.mkv'), file('D:/TV/Lantern Road/02 - Salt.mkv')],
      roots
    )
  ).toEqual([]);
  expect(foldersToAsk([file('D:/Movies/Lantern Road/02 - Salt.mkv')], roots)).toEqual([
    'D:/Movies/Lantern Road',
  ]);
});
