import { defineConfig, transformWithEsbuild, type Plugin } from "vite";
import { configDefaults } from "vitest/config";
import react from "@vitejs/plugin-react";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

/**
 * guessit's rules find each other by their classes' names, and minifying renames
 * the classes: the built app read `04 - The Name.mkv` as a title where every test,
 * on the unminified package, read an episode's own name. The names are written
 * into the classes here, for that package only, so both answer the same
 * (`src/library/builtParser.test.ts`).
 */
const guessitKeepsItsNames: Plugin = {
  name: "guessit-keeps-its-names",
  transform(code, id) {
    if (!/[\\/]guessit-js[\\/]dist[\\/]/.test(id)) return null;
    return transformWithEsbuild(code, id, { keepNames: true, loader: "js", target: "esnext" });
  },
};

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react(), guessitKeepsItsNames],

  // guessit-js reads process.env.DEBUG_* debug flags, which do not exist in a
  // webview — the bare reference throws "process is not defined" on the first
  // parse. It is only ever read for those flags (no other process usage in the
  // bundle), so an empty object is a complete substitute.
  //
  // Must be `{}` and not `({})`: esbuild requires a define value to be a JS
  // literal or an entity name and rejects the parenthesised form outright with
  // "Invalid define value". `vite dev` never validates it, so the parenthesised
  // version worked in development while `vite build` — and therefore
  // `tauri build` — could not produce a bundle at all.
  define: {
    'process.env': '{}',
  },

  // The parse worker (src/library/parse.worker.ts) is a module worker so it
  // can load guessit with a dynamic import. Vite's default worker format,
  // iife, cannot split code and fails the build on exactly that.
  worker: {
    format: 'es' as const,
    // A worker is built with its own plugins, not with those above.
    plugins: () => [guessitKeepsItsNames],
  },

  // Claude Code's worktrees live under .claude/ — whole copies of the
  // project, each with its own tests. Left in, `vitest run` ran every copy's
  // tests as well as these (over a thousand files instead of a few hundred).
  test: {
    // notes/ is a separate, private clone: its review scripts are not Skrin's tests.
    exclude: [...configDefaults.exclude, '.claude/**', 'notes/**'],
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`, and Claude Code's
      //    worktrees (whole copies of the project under .claude/)
      ignored: ["**/src-tauri/**", "**/.claude/**"],
    },
  },
}));
