/** Arr-style names (Radarr, Sonarr, Jellyfin, Plex): the id tokens are not part of the title. */
import { beforeAll, describe, expect, it } from 'vitest';
import { initParser, parseMediaFile } from './parse';
import type { MediaFile } from './api';

const ROOT = 'D:/Movies';
function parse(path: string, kind: 'movies' | 'tv' = 'movies', root = ROOT) {
  const cut = path.lastIndexOf('/');
  const file = {
    id: 1,
    path,
    parent_dir: path.slice(0, cut),
    file_name: path.slice(cut + 1),
  } as MediaFile;
  return parseMediaFile(file, kind, root);
}

describe('id tokens stay out of the title', () => {
  beforeAll(initParser);
  it.each([
    ['The Matrix (1999) {tmdb-603}/The Matrix (1999) {tmdb-603}.mkv', 'The Matrix', 1999],
    ['The Matrix (1999) [tmdbid-603]/The Matrix (1999) [tmdbid-603] [Bluray-1080p].mkv', 'The Matrix', 1999],
    ['The Matrix (1999) {imdb-tt0133093}/The Matrix (1999) {imdb-tt0133093}.mkv', 'The Matrix', 1999],
    ['The Matrix (1999)/The Matrix (1999) [imdbid-tt0133093].mkv', 'The Matrix', 1999],
    ['Matrix (1999) {tmdb-603} {edition-Director\'s Cut}/Matrix (1999) {tmdb-603}.mkv', 'Matrix', 1999],
    ['The Matrix {tmdb-603}/The Matrix {tmdb-603}.mkv', 'The Matrix', null],
  ])('%s', (name, title, year) => {
    expect(parse(`${ROOT}/${name}`)).toMatchObject({ title, year });
  });
  it('a show folder with a tvdb token', () => {
    const p = parse(
      'D:/TV/Breaking Bad (2008) {tvdb-81189}/Season 01/Breaking Bad - S01E01 - Pilot [WEBDL-1080p].mkv',
      'tv',
      'D:/TV'
    );
    expect(p).toMatchObject({ title: 'Breaking Bad', season: 1, episode: 1 });
  });
});
