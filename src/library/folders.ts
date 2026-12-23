/**
 * Choosing a library folder, on every system.
 *
 * Where the system has a folder picker of its own (Windows, Linux) that is
 * what opens. Where it has none — Android, whose TV boxes often lack one, and
 * whose picker would answer in its document system rather than with a folder
 * Skrin can read by path — Skrin shows the folders itself
 * (`FolderBrowser.tsx`): the drives Android has mounted, a USB drive or the
 * device's own storage, then the folders inside, chosen with a remote.
 *
 * Every caller asks the same way, `chooseFolder`, and gets a path or null.
 */
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { useSyncExternalStore } from 'react';
import { capabilitiesNow } from '../capabilities';

/** A drive Android has mounted (StoragePlugin.kt), or a share on a server. */
export interface Place {
  path: string;
  /** Android's own name for it: "SanDisk USB drive", "Internal shared storage". */
  name: string;
  /** A USB drive or a card, rather than the device's own storage. */
  removable: boolean;
  /** For a share Skrin opens itself (`smb://…`): the server it is on. */
  server?: Server;
}

/** What is in a folder (places.rs). */
export interface Listing {
  folders: string[];
  /** Videos directly inside it. */
  videos: number;
  /** Their names (Library → Folders plays them). */
  files: string[];
}

/** Where Library → Folders starts on a desktop (places.rs `folder_places`). */
export interface DesktopPlace {
  path: string;
  name: string;
  kind: 'drive' | 'removable' | 'disc' | 'network' | 'home';
}

export const folderPlaces = (): Promise<DesktopPlace[]> => invoke<DesktopPlace[]>('folder_places');

/**
 * The separator a path is written with: a Windows path's backslash, else `/`
 * (Linux, Android, `smb://`). Kept, so a file's path is the one the library
 * stored and Skrin knows it as that library file.
 */
export function separatorOf(path: string): '\\' | '/' {
  return /^[A-Za-z]:/.test(path) || path.startsWith('\\\\') ? '\\' : '/';
}

/** `base` and the names below it, as one path: `D:\` + `Films` → `D:\Films`. */
export function joinPath(base: string, names: string[]): string {
  const sep = separatorOf(base);
  return names.reduce((path, name) => (path.endsWith(sep) ? path + name : path + sep + name), base);
}

/**
 * A typed address as Windows reads it: `//nas/films` and `\\nas\films\` both
 * → `\\nas\films`, `d:` → `d:\`, `D:\\Films\.\` → `D:\Films`. The same as
 * the library writes it (library.rs, `tidy_windows`), so a folder opened here
 * and its library folder are one. Anything else as typed, less spaces around it.
 */
export function typedAddress(text: string): string {
  const trimmed = text.trim();
  // A name ending in a dot or a space is reached only through `\\\\?\\`.
  if (/^[\\/]{2}\?[\\/].*[. ](?:[\\/]|$)/.test(trimmed)) return trimmed;
  const plain = trimmed
    .replace(/\//g, '\\')
    .replace(/^\\\\\?\\UNC\\/i, '\\\\')
    .replace(/^\\\\\?\\(?=[a-z]:)/i, '');
  const drive = /^[a-z]:/i.test(plain);
  if (!drive && !/^\\\\[^\\?.]/.test(plain)) return trimmed;
  const parts: string[] = [];
  for (const part of (drive ? plain.slice(2) : plain).split('\\')) {
    // `..` stops at the drive, or at the server and its share.
    if (part === '..') parts.splice(Math.max(drive ? 0 : 2, parts.length - 1));
    else if (part !== '' && part !== '.') parts.push(part);
  }
  return drive ? `${plain.slice(0, 2)}\\${parts.join('\\')}` : `\\\\${parts.join('\\')}`;
}

/**
 * The library folder `path` is in, or is: a Windows path compared as
 * Windows compares names, without regard to case, however either is written.
 */
export function rootHolding<R extends { path: string }>(roots: R[], path: string): R | null {
  const sep = separatorOf(path);
  // Windows reads either slash, one or more, and does not mind the case. First
  // start stored `D:\/Films`, and on Linux `//mnt/films`, in 0.26.0 and 0.27.0.
  const fold = (p: string) => {
    const same = sep === '\\' ? typedAddress(p).toLowerCase() : p.replace(/^\/{2,}/, '/');
    return same.length > 1 && same.endsWith(sep) && !/^[a-z]:\\$/i.test(same) ? same.slice(0, -1) : same;
  };
  const target = fold(path);
  return (
    roots.find((r) => {
      const root = fold(r.path);
      return target === root || target.startsWith(root.endsWith(sep) ? root : root + sep);
    }) ?? null
  );
}

/**
 * What Skrin may read (StoragePlugin.kt). `read` covers the films;
 * `allFiles` the subtitles and .nfo files beside them, from Android 11 —
 * `off` where the device can grant it, `unavailable` where it cannot, and
 * `not-needed` where `read` already covers every file.
 */
export interface Access {
  read: 'granted' | 'prompt';
  allFiles: 'granted' | 'off' | 'unavailable' | 'not-needed';
}

export const storagePlaces = (): Promise<Place[]> =>
  invoke<{ places: Place[] }>('plugin:storage|places').then((r) => r.places);
export const storageAccess = (): Promise<Access> => invoke<Access>('plugin:storage|access');
export const requestStorageAccess = (): Promise<Access> =>
  invoke<Access>('plugin:storage|request_access');
export const allowAllFiles = (): Promise<Access> => invoke<Access>('plugin:storage|allow_all_files');
export const listFolders = (path: string): Promise<Listing> =>
  invoke<Listing>('list_folders', { path });

/** A question the folder browser is answering: what for, and who waits. */
export interface FolderRequest {
  /** What the folder is for, in the heading: "movies", "TV". */
  what: string;
  answer: (path: string | null) => void;
}

let request: FolderRequest | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/**
 * A folder, or null if none was chosen. Skrin's own browser only where the
 * system answers that it has no picker: a system that gave no answer keeps
 * the picker every desktop has always had.
 */
export async function chooseFolder(what: string): Promise<string | null> {
  if (capabilitiesNow()?.folder_picker !== false) {
    const selected = await open({
      directory: true,
      multiple: false,
      title: what === 'the library' ? 'Choose your folder' : `Choose your ${what} folder`,
    });
    return typeof selected === 'string' ? selected : null;
  }
  // A second request while one is open replaces it, answering the first
  // with nothing: one browser on screen, one caller waiting.
  request?.answer(null);
  return new Promise((resolve) => {
    request = {
      what,
      answer: (path) => {
        request = null;
        emit();
        resolve(path);
      },
    };
    emit();
  });
}

/** The open question, for the one place that shows the browser (App.tsx). */
export function useFolderRequest(): FolderRequest | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => request
  );
}

/** A network server Skrin keeps a sign-in for (share_logins.rs). */
export interface ShareLogin {
  server: string;
  user: string;
}

/**
 * Signs in to a network server Skrin opens itself (`nas`, or `nas:4450` off
 * SMB's own port) and keeps the sign-in if the server accepts it — locked
 * with the device's key store. Rejects with words for people when it does
 * not. `kept` is false where the sign-in could not be
 * locked, and lasts until Skrin closes.
 */
export const saveShareLogin = (server: string, user: string, password: string) =>
  invoke<{ kept: boolean }>('save_share_login', { server, user, password });
export const forgetShareLogin = (server: string) =>
  invoke<void>('forget_share_login', { server });
export const shareLogins = () => invoke<ShareLogin[]>('share_logins');

/** A file server that announced itself on the network (NetworkPlugin.kt). */
export interface Server {
  name: string;
  /** Its address, which is what Skrin connects to. */
  host: string;
}

/** The file servers that announce themselves; takes a few seconds. */
export const findServers = (): Promise<Server[]> =>
  invoke<{ servers: Server[] }>('plugin:network|find_servers').then((r) => r.servers);

/** Whether a file server answers at an address; rejects in words if not. */
export const checkServer = (server: string) => invoke<void>('check_server', { server });

/** A server's shares; rejects in words if it cannot say (netshare.rs). */
export const listShares = (server: string) => invoke<string[]>('list_shares', { server });
