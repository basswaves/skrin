/**
 * The commands the app can send to Rust are listed in three places that
 * nothing else keeps in step: Rust's `generate_handler!` in lib.rs, the mock
 * backend the browser tests run against, and the `invoke` calls across the
 * app. These checks make Rust the source of truth and fail when the other two
 * drift from it: a command the mock neither answers nor lists in NOT_MOCKED
 * (notMocked.ts) with a reason, a mock answer for a command Rust does not
 * have, and a call to a command Rust does not have.
 *
 * Plugin commands (`plugin:…|…`) belong to Tauri's plugins and to our Kotlin
 * plugins on Android, not to lib.rs, and are left out.
 */
import { describe, expect, it } from 'vitest';
import { mockHandlersForTests } from './mockBackend';
import { NOT_MOCKED } from './notMocked';

// The handlers read a few test hooks off `window`.
(globalThis as { window?: unknown }).window ??= globalThis;

// Vite wants the options written out in each call.
const LIB_RS = Object.values(
  import.meta.glob('/src-tauri/src/lib.rs', { query: '?raw', import: 'default', eager: true })
)[0] as string;
const APP_CODE = import.meta.glob(
  ['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}', '!/src/dev/**'],
  { query: '?raw', import: 'default', eager: true }
) as Record<string, string>;

const isPlugin = (cmd: string) => cmd.startsWith('plugin:');

/** The command names in `generate_handler![…]`: the last part of each path. */
function rustCommands(): Set<string> {
  const start = LIB_RS.indexOf('generate_handler![');
  expect(start, 'generate_handler![ not found in lib.rs').toBeGreaterThan(-1);
  const end = LIB_RS.indexOf(']', start);
  const body = LIB_RS.slice(start + 'generate_handler!['.length, end)
    .replace(/\/\/.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  return new Set(
    body
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((path) => path.split('::').pop() as string)
  );
}

interface Call {
  file: string;
  line: number;
  /** The command name, or a pattern when it is built with `${…}`. */
  name: string | RegExp;
  /** As written, for plugin commands built with `${…}`. */
  raw: string;
}

/**
 * Every `invoke(…)` / `invoke<…>(…)` call in the app. One whose command name
 * is not a string literal is returned as `unread`, so a call nobody can check
 * is a failure too rather than a silent pass.
 */
function appCalls(): { calls: Call[]; unread: string[] } {
  const calls: Call[] = [];
  const unread: string[] = [];
  const anyCall = /\binvoke\s*(?:<[^()]*?>)?\s*\(/g;
  const literal = /^\s*(['"`])((?:(?!\1)[^\\])+)\1/;
  for (const [file, text] of Object.entries(APP_CODE)) {
    for (const m of text.matchAll(anyCall)) {
      const at = (m.index ?? 0) + m[0].length;
      const line = text.slice(0, at).split('\n').length;
      const lit = literal.exec(text.slice(at, at + 200));
      if (!lit) {
        unread.push(`${file}:${line}`);
        continue;
      }
      const raw = lit[2];
      const name =
        lit[1] === '`' && raw.includes('${')
          ? new RegExp(
              '^' +
                raw
                  .split(/\$\{[^}]*\}/)
                  .map((part) => part.replace(/[.*+?^$()|[\]\\]/g, '\\$&'))
                  .join('[a-z0-9_]+') +
                '$'
            )
          : raw;
      calls.push({ file, line, name, raw });
    }
  }
  return { calls, unread };
}

const sorted = (xs: Iterable<string>) => [...xs].sort();

describe('commands: Rust, the mock and the app agree', () => {
  const rust = rustCommands();
  const mocked = new Set(Object.keys(mockHandlersForTests).filter((c) => !isPlugin(c)));

  it('reads a plausible number of commands', () => {
    expect(rust.size).toBeGreaterThan(200);
    expect(mocked.size).toBeGreaterThan(200);
  });

  it('every Rust command is answered by the mock or listed, with why, in NOT_MOCKED', () => {
    expect(sorted([...rust].filter((c) => !mocked.has(c) && !(c in NOT_MOCKED)))).toEqual([]);
  });

  it('NOT_MOCKED lists only Rust commands the mock does not answer', () => {
    expect(sorted(Object.keys(NOT_MOCKED).filter((c) => !rust.has(c)))).toEqual([]);
    expect(sorted(Object.keys(NOT_MOCKED).filter((c) => mocked.has(c)))).toEqual([]);
    for (const [cmd, why] of Object.entries(NOT_MOCKED)) {
      expect(why.trim().length, `NOT_MOCKED.${cmd} needs a reason`).toBeGreaterThan(10);
    }
  });

  it('the mock answers no command Rust does not have', () => {
    expect(sorted([...mocked].filter((c) => !rust.has(c)))).toEqual([]);
  });

  it('every call in the app names a command Rust has', () => {
    const { calls, unread } = appCalls();
    expect(calls.length).toBeGreaterThan(200);
    expect(unread, 'invoke calls whose command name is not a string literal').toEqual([]);
    const unknown = calls
      .filter(({ raw }) => !isPlugin(raw))
      .filter(({ name }) =>
        typeof name === 'string'
          ? !rust.has(name)
          : ![...rust].some((c) => name.test(c))
      )
      .map(({ file, line, name }) => `${file}:${line} ${String(name)}`);
    expect(unknown).toEqual([]);
  });
});
