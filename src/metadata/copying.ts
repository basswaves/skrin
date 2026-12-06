/**
 * Copy a library to another device over the home network — the typed side of
 * `src-tauri/src/copying.rs`. The receiver shows a code and listens only while
 * its screen is open; the sender finds it on the local network and sends Move
 * to a new computer's file, with where its files are, for the receiver to
 * find them under its own paths. No sign-in, key, password or PIN travels.
 */
import { invoke } from '@tauri-apps/api/core';
import type { MoveReport } from './moving';

export interface Found {
  name: string;
  /** `ip:port`. */
  address: string;
}

export type SendResult =
  | { result: 'sent'; history: number; profiles: number }
  | { result: 'wrong'; left: number }
  | { result: 'locked' }
  | { result: 'busy' }
  | { result: 'newer' };

export interface Unsure {
  path: string;
  why: 'not-here' | 'several' | 'no-size';
}

export interface SentProfile {
  index: number;
  name: string;
  is_child: boolean;
  history: number;
  /** The profile here it goes into without asking. */
  into: number | null;
}

export interface Plan {
  from: string;
  history: number;
  profiles: SentProfile[];
  /** Sent profiles to ask about, by index. */
  questions: number[];
  here: { id: number; name: string }[];
  unsure: Unsure[];
  folders_missing: string[];
}

export interface ReceiveStatus {
  state: 'listening' | 'received' | 'locked' | 'taken' | 'stopped';
  code: string;
  name: string;
  address: string | null;
  findable: boolean;
  wrong: number;
  left: number;
  wrong_from: string | null;
  plan: Plan | null;
}

export type Choice = { as: 'new' } | { as: 'into'; id: number } | { as: 'skip' };

export const copyFind = () => invoke<Found[]>('copy_find');
export const copySend = (address: string, code: string) => invoke<SendResult>('copy_send', { address, code });
export const copyReceiveStart = () => invoke<ReceiveStatus>('copy_receive_start');
export const copyReceiveStatus = () => invoke<ReceiveStatus | null>('copy_receive_status');
export const copyReceiveStop = () => invoke<void>('copy_receive_stop');
export const copyReceiveApply = (choices: ({ index: number } & Choice)[]) =>
  invoke<MoveReport>('copy_receive_apply', { choices });

/** "482 913": the code as it is read out and typed. */
export const spacedCode = (code: string) => (code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code);

/** A file's name, from a path of either system. */
export const fileOf = (path: string) => path.split(/[/\\]/).filter(Boolean).pop() ?? path;

export const watchedWords = (n: number) => `${n} watched or begun ${n === 1 ? 'film or episode' : 'films and episodes'}`;
