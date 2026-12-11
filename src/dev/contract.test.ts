import { describe, expect, it, vi } from 'vitest';
import library from './contract/library.json';
import profiles from './contract/profiles.json';
import watch from './contract/watch.json';

/**
 * The shared command cases (src/dev/contract/*.json) against the mock backend.
 * The real rules run the same steps (src-tauri/src/contract_tests.rs), so a
 * rule changed there changes a case's answer and fails here until the mock
 * follows. Each case gets a fresh mock, which starts with library.json in it.
 */

// The handlers read a few test hooks off `window`.
(globalThis as { window?: unknown }).window ??= globalThis;

type Step = { call: string; args?: Record<string, unknown>; answer?: unknown; error?: string };
type Case = { name: string; steps: Step[] };

async function freshMock() {
  vi.resetModules();
  return (await import('./mockBackend')).mockHandlersForTests;
}

/** Whether `got` holds `want`: an object's listed fields only, a list item by item and of the same length. */
function fits(want: unknown, got: unknown, at: string): string | null {
  if (Array.isArray(want)) {
    if (!Array.isArray(got) || got.length !== want.length)
      return `at ${at}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)}`;
    for (const [i, w] of want.entries()) {
      const p = fits(w, got[i], `${at}[${i}]`);
      if (p) return p;
    }
    return null;
  }
  if (want !== null && typeof want === 'object') {
    if (got === null || typeof got !== 'object')
      return `at ${at}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)}`;
    for (const [k, w] of Object.entries(want)) {
      const p = fits(w, (got as Record<string, unknown>)[k] ?? null, `${at}.${k}`);
      if (p) return p;
    }
    return null;
  }
  return want === got ? null : `at ${at}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)}`;
}

const files: [string, { cases: Case[] }][] = [
  ['profiles.json', profiles as { cases: Case[] }],
  ['watch.json', watch as { cases: Case[] }],
];

describe.each(files)('shared cases, %s, on the mock', (_file, doc) => {
  for (const c of doc.cases) {
    it(c.name, async () => {
      const h = await freshMock();
      for (const [i, step] of c.steps.entries()) {
        const where = `step ${i + 1} ${step.call}`;
        const handler = h[step.call];
        expect(handler, `${where}: the mock has no answer`).toBeDefined();
        let got: unknown = null;
        let failed: string | null = null;
        try {
          got = (await handler(step.args ?? {})) ?? null;
        } catch (e) {
          failed = e instanceof Error ? e.message : String(e);
        }
        if (step.error !== undefined) {
          expect(failed, where).toContain(step.error);
          continue;
        }
        expect(failed, where).toBeNull();
        if ('answer' in step) expect(fits(step.answer, got, 'answer'), where).toBeNull();
      }
      // A fresh mock is a fresh import of all of it: slow on a loaded machine.
    }, 30_000);
  }
});

it("the mock's fixture holds the library the shared cases start from", async () => {
  const h = await freshMock();
  const roots = h.list_library_roots({}) as { id: number; kind: string }[];
  for (const r of library.roots) {
    const kind = roots.find((x) => x.id === r.id)?.kind;
    // The mock's first folder is films or shows by a check's flag; both are "not Videos".
    expect(kind === 'videos', `folder ${r.id}`).toBe(r.kind === 'videos');
  }
  const { files: fixture, titleById } = await import('./mock/state');
  for (const t of library.titles) {
    expect(titleById(t.id), `title ${t.id}`).toMatchObject({ kind: t.kind, title: t.title });
  }
  for (const f of library.files) {
    expect(
      fixture.find((x) => x.id === f.id),
      `file ${f.id}`
    ).toMatchObject({ titleId: f.title, season: f.season, episode: f.episode });
  }
  expect(fixture.filter((x) => x.titleId === 1).map((x) => x.id)).toEqual(
    library.files.filter((f) => f.title === 1).map((f) => f.id)
  );
}, 30_000);
