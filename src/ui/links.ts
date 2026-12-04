/**
 * Web pages Skrin points to: a free TMDB key, a trailer, a sign-in page.
 *
 * On a desktop the system's browser opens them. A TV box may have nothing
 * that opens a web page at all — an operator's box had only what its owner
 * had installed — and then the button did nothing, silently. So when the
 * system cannot open the address, Skrin shows it instead, with a QR code to
 * open it on a phone (owner, 2026-10-04). The card is `LinkCard.tsx`, shown
 * once, at the top of the tree (App.tsx). On a TV device it is shown at once.
 */
import { invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { useSyncExternalStore } from 'react';
import { qrSource } from '../metadata/tracking';
import { capabilitiesNow } from '../capabilities';

/** An address the system could not open, and its QR code (a data URL). */
export interface ShownLink {
  url: string;
  qr: string | null;
}

let shown: ShownLink | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

let television: Promise<boolean> | null = null;

/**
 * A TV device, as Android says it (Media3Plugin.kt `television`). A browser
 * on a TV is no use even where one is installed — no keyboard, no reason to
 * read a web page across the room (owner, 2026-12-04) — so there the address
 * and its QR code are shown at once. No answer is not a TV.
 */
function onTelevision(): Promise<boolean> {
  if (capabilitiesNow()?.system !== 'Android') return Promise.resolve(false);
  television ??= invoke<{ television?: boolean }>('plugin:media3|television')
    .then((r) => r.television === true)
    .catch(() => false);
  return television;
}

async function show(url: string): Promise<void> {
  const svg = await invoke<string | null>('link_qr', { url }).catch(() => null);
  shown = { url, qr: qrSource(svg) };
  emit();
}

/** Open `url` in the system's browser, or show it where there is none or it is no use. */
export async function openLink(url: string): Promise<void> {
  if (await onTelevision()) return show(url);
  try {
    await openUrl(url);
  } catch (e) {
    console.warn('link: the system could not open it, so it is shown instead', e);
    await show(url);
  }
}

/** The address on show now (tests). */
export function shownLinkNow(): ShownLink | null {
  return shown;
}

export function closeLink(): void {
  shown = null;
  emit();
}

/** The address on show, for the one place that shows it (App.tsx). */
export function useShownLink(): ShownLink | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => shown
  );
}
