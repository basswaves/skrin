import { describe, expect, it } from 'vitest';
import { mockHandlersForTests as h } from './mockBackend';

// The handlers read a few test hooks off `window`.
(globalThis as { window?: unknown }).window ??= globalThis;

const call = (cmd: string, args: Record<string, unknown> = {}) => h[cmd](args);

/** The mock keeps each person's state apart, as profile_id does in Rust. */
describe('mock backend profiles', () => {
  it('what one profile does the other never sees', () => {
    const second = call('add_profile', { name: 'Second' }) as { id: number };
    const film = { id: 2 }; // the fixture's film (FILM_ID)
    const seen = () => ({
      progress: call('get_progress', { fileId: 1 }),
      prefs: (call('get_title_prefs', { titleId: film.id }) as { chosen: boolean }).chosen,
      myList: call('my_list'),
      playlists: (call('list_playlists') as unknown[]).length,
      loose: call('get_loose_progress', { path: 'D:/x.mkv' }),
      lang: call('get_setting', { key: 'lang_audio' }),
      look: call('get_setting', { key: 'look' }),
    });
    const before = seen();

    call('set_current_profile', { id: second.id });
    call('save_progress', { fileId: 1, positionSecs: 300, durationSecs: 6000 });
    call('set_title_prefs', { titleId: film.id, prefs: { audio_lang: 'dan', sub_lang: null, sub_enabled: false } });
    call('set_in_my_list', { titleId: film.id, on: true });
    call('create_playlist', { name: 'Theirs' });
    call('save_loose_progress', { path: 'D:/x.mkv', positionSecs: 60, durationSecs: 600 });
    call('set_setting', { key: 'lang_audio', value: 'dan' });
    call('set_setting', { key: 'look', value: 'light' });
    const theirs = seen();
    expect(theirs.progress).not.toBeNull();
    expect(theirs.prefs).toBe(true);
    expect(theirs.playlists).toBe(1);
    expect(theirs.lang).toBe('dan');

    call('set_current_profile', { id: 1 });
    // The household's setting (look) is everyone's; the rest stayed with profile 2.
    expect(seen()).toEqual({ ...before, look: 'light' });

    call('delete_profile', { id: second.id });
    expect(call('current_profile')).toBe(1);
    expect(() => call('delete_profile', { id: 1 })).toThrow('The last profile cannot be deleted');
  });
});
