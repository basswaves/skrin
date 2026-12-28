/**
 * Worth a look: what today's parser reads differently from what the old rules
 * stored, with the real guessit-js, and the sentence each entry says.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initParser, parseForLibrary } from './parse';
import type { LibraryRoot } from './api';
import { showSigns } from './showSigns';
import {
  compareParse,
  groupWords,
  groupWorth,
  whyWords,
  type Why,
  type WorthALookEntry,
  type WorthTodo,
} from './worthALook';

const roots: LibraryRoot[] = [{ id: 1, path: 'D:/Movies', kind: 'movies' } as LibraryRoot];

/** A file as an older version left it: matched by score, with what it read then. */
function matched(
  path: string,
  stored: { title: string; year: number | null },
  reason = 'title 100%, year exact',
  linked: { title: string; year: number | null } = { title: 'Back to the Future', year: 1985 }
): WorthTodo {
  const cut = path.lastIndexOf('/');
  return {
    id: 1,
    path,
    parent_dir: path.slice(0, cut),
    file_name: path.slice(cut + 1),
    size_bytes: 1,
    missing: false,
    match_status: 'matched',
    parsed_title: stored.title,
    parsed_year: stored.year,
    parsed_season: null,
    parsed_episode: null,
    parsed_kind: 'movie',
    parsed_from: 'parent',
    title_id: 1,
    match_confidence: 1,
    match_reason: reason,
    matched_title: linked.title,
    episode_name: null,
    title_year: linked.year,
  };
}

const check = (file: WorthTodo) => {
  if (file.parsed_title === 'Dune') file.matched_title = 'Dune';
  return compareParse(file, parseForLibrary(file, roots));
};

beforeAll(async () => {
  await initParser();
});

describe('reading a matched file again', () => {
  it('lists the trilogy parts the old rules read as the first film', () => {
    const old = { title: 'Back to the Future', year: 1985 };
    const dir = 'D:/Movies/Back to the Future (1985)';
    const two = check(matched(`${dir}/Back to the Future Part II.mkv`, old));
    const three = check(matched(`${dir}/Back to the Future Part III.mkv`, old));
    expect(two).toMatchObject({ kind: 'title', was: 'Back to the Future' });
    expect(three).toMatchObject({ kind: 'title', was: 'Back to the Future' });
    expect(whyWords(JSON.stringify(two), 'Back to the Future')).toBe(
      'The file\'s own name says Part 2, which Skrin did not read before. It is linked to “Back to the Future”.'
    );
    // The first film itself reads as it did: not listed.
    expect(check(matched(`${dir}/Back to the Future (1985).mkv`, old))).toBeNull();
  });

  it('lists an episode linked to a film of its name, and no film that is right', () => {
    const film = { title: 'The Quiet Harbour', year: 1999 };
    const again = (path: string, stored: string, linked = film) => {
      const file = matched(path, { title: stored, year: null }, 'title 75%', linked);
      const names = { dir: file.parent_dir, files: [file.file_name], folders: [] };
      const sign = showSigns([file], roots, [names]).get(file.id);
      return compareParse(file, parseForLibrary(file, roots, sign));
    };
    const episode = '02 - The Quiet Harbour';
    for (const dir of ['Lantern Road/Season 1', 'Lantern Road']) {
      const why = again(`D:/Movies/${dir}/${episode}.mkv`, episode);
      expect(why).toEqual({ kind: 'type', now: 'episode', show: 'Lantern Road' });
      expect(whyWords(JSON.stringify(why), film.title)).toMatch(/episode of a series, not a film/);
    }
    // The show it already is, read as a film's file before.
    const show = { title: 'Lantern Road', year: 2005 };
    expect(again('D:/Movies/Lantern Road/Season 1/S01E02.mkv', 'Lantern Road', show)).toBeNull();
    // A numbered collection that says it is one.
    expect(again(`D:/Movies/Reed Collection/${episode}.mkv`, episode)).toBeNull();
    expect(again('D:/Movies/The Quiet Harbour/01 - The Quiet Harbour.mkv', '01 - The Quiet Harbour')).toBeNull();
  });

  it('lists a tie settled by popularity with no year, and not one with a year', () => {
    const tie = 'title 100%, no candidate year; tie vs "Dune" broken by popularity';
    const dune = check(matched('D:/Movies/Dune.mkv', { title: 'Dune', year: null }, tie));
    expect(dune).toEqual({ kind: 'tie' });
    expect(whyWords(JSON.stringify(dune), 'Dune')).toMatch(/gives no year.*“Dune”, which is not always/);
    // Settled under rules that settle ties as today's do: nothing new to ask.
    const settled = matched('D:/Movies/Dune.mkv', { title: 'Dune', year: null }, tie);
    expect(check({ ...settled, ask_tie: false })).toBeNull();
    // Against a title of another name the new rule settles it the same way.
    const other = 'title 100%; tie vs "Dune: Part One" broken by popularity';
    expect(check(matched('D:/Movies/Dune.mkv', { title: 'Dune', year: null }, other))).toBeNull();
    expect(
      check(matched('D:/Movies/Dune (2021).mkv', { title: 'Dune', year: 2021 }, tie))
    ).toBeNull();
    // Votes with a year still settle a tie under the new rules.
    expect(
      check(matched('D:/Movies/Dune.mkv', { title: 'Dune', year: null }, 'title 100%; tie vs "Dune" broken by votes'))
    ).toBeNull();
  });

  it('does not list a file an older parser read another way that is still linked right', () => {
    const name = 'The.Godfather.Part.II.1974.1080p.BluRay.x264-GRP.mkv';
    const file = matched(
      `D:/Movies/${name}`,
      { title: 'The Godfather', year: 1974 },
      'title 100%, year exact',
      { title: 'The Godfather Part II', year: 1974 }
    );
    expect(check(file)).toBeNull();
    // Linked to the first part, the same reading is worth a look.
    file.matched_title = 'The Godfather';
    file.title_year = 1972;
    expect(check(file)).toMatchObject({ kind: 'title' });
  });

  it('lists a hyphenated title an older parser cut in two and linked to the second half', () => {
    // 0.15.1 read `Spider-Man.2002.mkv` as "Man" by a release group "Spider".
    const wrong = matched(
      'D:/Movies/Spider-Man.2002.mkv',
      { title: 'Man', year: 2002 },
      'title 100%, year exact',
      { title: 'Man', year: 2002 }
    );
    const why = check(wrong);
    expect(why).toMatchObject({ kind: 'title', was: 'Man' });
    expect(whyWords(JSON.stringify(why), 'Man')).toContain('Spider-Man');
    // Linked to the right film all along: nothing to look at.
    const right = matched(
      'D:/Movies/Spider-Man.2002.mkv',
      { title: 'Man', year: 2002 },
      'title 100%, year exact',
      { title: 'Spider-Man', year: 2002 }
    );
    expect(check(right)).toBeNull();
  });

  it('does not list a name that only differs in spelling', () => {
    expect(check(matched('D:/Movies/Heat (1995)/Heat.1995.mkv', { title: 'heat', year: 1995 }))).toBeNull();
  });

  it('says a year read differently', () => {
    const why: Why = { kind: 'year', was: 1985, now: null };
    expect(whyWords(JSON.stringify(why), 'X')).toBe('Read again, the file gives no year; it was read as 1985.');
    expect(whyWords(JSON.stringify({ kind: 'year', was: 1985, now: 1989 }), 'X')).toBe(
      "Read again, the file's name says 1989, not 1985."
    );
  });
});

describe('the rows', () => {
  let id = 0;
  const entry = (path: string, title: string, why: Why): WorthALookEntry => {
    id += 1;
    return {
      file_id: id,
      path,
      file_name: path.slice(path.lastIndexOf('/') + 1),
      title_id: 100 + title.length,
      title,
      year: 2001,
      kind: 'series',
      why: JSON.stringify(why),
    };
  };
  const episode = (path: string, title: string, show = 'Lantern Road') =>
    entry(path, title, { kind: 'title', was: title, now: show, show });
  const road = 'D:/TV/Lantern Road';

  it('are one for a show, over its seasons and whatever each file is linked to', () => {
    const groups = groupWorth([
      episode(`${road}/Season 1/S01E01 - Two Bells.mkv`, 'Two Bells'),
      episode(`${road}/Season 1/Disc 2/S01E02 - Fog.mkv`, 'Fog'),
      episode(`${road}/Season 2/S02E01 - The Quiet Harbour.mkv`, 'The Quiet Harbour'),
      // A film's file read as an episode now is the show's as well.
      entry(`${road}/Specials/The Lamp.mkv`, 'The Lamp Film', { kind: 'type', now: 'episode', show: 'Lantern Road' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ show: 'Lantern Road', isSeries: true });
    expect(groups[0].files).toHaveLength(4);
    expect(groupWords(groups[0])).toBe(
      'Read again, these look like episodes of “Lantern Road”. They are linked to “Two Bells”, “Fog”, “The Quiet Harbour” and 1 other title.'
    );
  });

  it('are apart for two folders of one name, for another show, and for films', () => {
    const film = (title: string, now: string) =>
      entry(`D:/TV/Lantern Road/${title}.mkv`, 'Two Bells', { kind: 'title', was: 'Two Bells', now });
    const groups = groupWorth([
      episode(`${road}/Season 1/S01E01 - Fog.mkv`, 'Fog'),
      episode('D:/TV/Old/Lantern Road/Season 1/S01E01 - Fog.mkv', 'Fog'),
      episode('D:/TV/Reed Lane/S01E01 - Fog.mkv', 'Fog', 'Reed Lane'),
      film('Two Bells II', 'Two Bells 2'),
      film('Two Bells III', 'Two Bells 3'),
    ]);
    expect(groups.map((g) => [g.show, g.files.length])).toEqual([
      ['Lantern Road', 1],
      ['Lantern Road', 1],
      ['Reed Lane', 1],
      [null, 1],
      [null, 1],
    ]);
    expect(groupWords(groups[0])).toBe(
      'Read again, this looks like an episode of “Lantern Road”. It is linked to “Fog”.'
    );
    expect(groupWords(groups[3])).toContain('It is linked to “Two Bells”.');
  });
});
