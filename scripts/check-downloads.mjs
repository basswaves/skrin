// Are the pinned downloads a clean release build fetches still there? A source
// that deletes an old file stops the release on release day, as happened with
// libmpv for 0.27.1. Run by the Nightly workflow and before a release:
//
//   node scripts/check-downloads.mjs
//
// Each address is read from the file that pins it, so a new version is checked
// without touching this. Only headers are asked for (the Android index apart),
// never a file whole: this says a file is there, the build's own SHA-256 checks
// say it is the right one. Tauri's bundler names its downloads inside its own
// program, so `npm ci` comes first, on Windows, where the installer is built.
//
// Not listed: crates.io, npm, Maven and rustup's own server keep what they
// have published, and the lock files name what is taken from the first three.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(root, path), 'utf8');

/** The first group of `pattern` in a file; a pin that moved is a failure, not a skip. */
function pin(path, pattern) {
  const found = pattern.exec(read(path));
  if (!found) throw new Error(`${path}: no ${pattern} in it. scripts/check-downloads.mjs is out of date.`);
  return found[1];
}

/** What the repository's own files pin: `{ name, url, holds? }`. */
export function repositoryPins() {
  const ffmpeg = pin('scripts/build-ffmpeg.sh', /^FFMPEG=(\S+)/m);
  const dav1d = pin('scripts/build-ffmpeg.sh', /^DAV1D=(\S+)/m);
  const wrapper = pin('scripts/build-mpv-wrapper.sh', /^REPO=(\S+?)(?:\.git)?$/m);
  const commit = pin('scripts/build-mpv-wrapper.sh', /^COMMIT=([0-9a-f]{40})/m);
  const ndk = pin('.github/workflows/release.yml', /NDK_VERSION: (\S+)/);
  return [
    { name: 'libmpv (Windows)', url: pin('.github/workflows/release.yml', /FROM_ZIP: (\S+)/) },
    { name: 'ffmpeg source', url: `https://ffmpeg.org/releases/ffmpeg-${ffmpeg}.tar.xz` },
    { name: 'dav1d source', url: `https://downloads.videolan.org/pub/videolan/dav1d/${dav1d}/dav1d-${dav1d}.tar.xz` },
    { name: 'mpv wrapper source', url: `${wrapper}/archive/${commit}.zip` },
    {
      name: 'Gradle (Android)',
      url: pin('src-tauri/gen/android/gradle/wrapper/gradle-wrapper.properties', /^distributionUrl=(\S+)/m).replaceAll('\\', ''),
    },
    // The NDK is installed by name, so Google's index is asked for the name.
    { name: `Android NDK ${ndk}`, url: 'https://dl.google.com/android/repository/repository2-3.xml', holds: `path="ndk;${ndk}"` },
    {
      name: 'Rust',
      url: `https://static.rust-lang.org/dist/channel-rust-${pin('rust-toolchain.toml', /^channel = "([^"]+)"/m)}.toml`,
    },
  ];
}

/** The installer's tools (NSIS), as the installed Tauri CLI names them. */
export function bundlerPins(program) {
  const found = program.match(/https:\/\/github\.com\/tauri-apps\/[\w-]+\/releases\/download\/[\w.-]+\/[\w.-]+?\.(?:zip|dll)/g);
  const urls = [...new Set(found ?? [])].filter((u) => /nsis/i.test(u));
  if (urls.length === 0) {
    throw new Error('No NSIS download named in the Tauri CLI. scripts/check-downloads.mjs is out of date.');
  }
  return urls.map((url) => ({ name: `Tauri bundler: ${url.split('/').pop()}`, url }));
}

function tauriCli() {
  const scope = join(root, 'node_modules', '@tauri-apps');
  const dir = readdirSync(scope).find((d) => d.startsWith('cli-'));
  const file = dir && readdirSync(join(scope, dir)).find((f) => f.endsWith('.node'));
  if (!file) throw new Error('The Tauri CLI is not installed: run npm ci first.');
  return readFileSync(join(scope, dir, file), 'latin1');
}

/** Null when it is there, else what was wrong. Tried three times: a mirror has bad minutes. */
export async function missing({ url, holds }) {
  let said;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const answer = await fetch(url, { method: holds ? 'GET' : 'HEAD', signal: AbortSignal.timeout(60_000) });
      if (answer.ok) {
        if (!holds || (await answer.text()).includes(holds)) return null;
        return `GONE (not listed in ${url})`;
      }
      said = `HTTP ${answer.status}`;
      if (answer.status === 404 || answer.status === 410) return `GONE (${said}) ${url}`;
    } catch (e) {
      said = e.cause?.code ?? e.name;
    }
    if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 5000));
  }
  return `NOT REACHED (${said}) ${url}`;
}

async function main() {
  const pins = [...repositoryPins(), ...bundlerPins(tauriCli())];
  const answers = await Promise.all(pins.map(missing));
  pins.forEach((p, i) => console.log(answers[i] ? `${p.name}: ${answers[i]}` : `${p.name}: there`));
  const bad = pins.filter((_, i) => answers[i]);
  if (bad.length > 0) {
    console.error(`\n${bad.length} of ${pins.length} pinned downloads failed: ${bad.map((p) => p.name).join(', ')}.`);
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
