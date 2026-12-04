/**
 * The sound server's own output (Linux): where sound that is not sent
 * straight to a device really ends up, and in how many channels.
 *
 * mpv's `audio-out-params` say what mpv hands the server — 7.1 for a 7.1
 * film — and PipeWire takes it and folds it to its output's layout. The
 * panel took the first for the second and said "all 8 channels kept" on a PC
 * whose only output was a stereo screen (owner, 2026-12-04). sound_server.rs
 * asks the server; null is "not known", never a guess.
 */
import { invoke } from '@tauri-apps/api/core';
import { capabilitiesNow } from '../capabilities';

export interface ServerOutput {
  /** The server's own name for its default output. */
  name: string;
  /** Channels it takes: what anything played through it ends up as. */
  channels: number;
}

/** The panel reads every second; the server is asked at most this often. */
const FRESH_MS = 10_000;
let asked: { at: number; value: Promise<ServerOutput | null> } | null = null;

/**
 * The default output, or null when it is not known. Undefined where sound
 * goes through no server Skrin asks (Windows: mpv's own figures are the
 * mixer's; Android).
 */
export function soundServerOutput(): Promise<ServerOutput | null> | undefined {
  if (capabilitiesNow()?.system !== 'Linux') return undefined;
  const now = performance.now();
  if (!asked || now - asked.at > FRESH_MS) {
    asked = {
      at: now,
      value: invoke<ServerOutput | null>('sound_server_output').catch(() => null),
    };
  }
  return asked.value;
}
