import { describe, expect, it } from 'vitest';
import { isRemote } from './proxy';

describe('a picture from the internet', () => {
  it('is not one of Skrin’s own files, as Windows and Android address them (INBOX 122)', () => {
    for (const own of [
      'http://thumb.localhost/poster-1.jpg?w=360',
      'http://asset.localhost/C%3A%5Cdata%5Cartwork%5Cposter-1.jpg',
      'thumb://localhost/poster-1.jpg?w=360',
      'asset://localhost/data/artwork/poster-1.jpg',
      'blob:http://tauri.localhost/1',
      'data:image/png;base64,AA',
    ])
      expect(isRemote(own), own).toBe(false);
  });

  it('is anything else at a web address, however like ours it looks', () => {
    for (const web of [
      'https://image.example/p.jpg',
      'HTTP://image.example/p.jpg',
      'http://asset.localhost.example/p.jpg',
      'http://asset.localhost@image.example/p.jpg',
      'http://thumb.localhost:8080/p.jpg',
      'http://other.localhost/p.jpg',
    ])
      expect(isRemote(web), web).toBe(true);
  });
});
