/**
 * Say what a key just did, and which key (PLAN "Say what a key just did"):
 * one short line — "Sound off · M", "Volume 80 · +", "Subtitles 0.1 s later
 * · X" — for a press in the player that changed something. The text comes
 * from the player's state once the change has been made (mpv's answer, or the
 * amount applied), never from the key alone: a key that did nothing says so,
 * or says nothing. One line, replaced by the next press, gone after a moment;
 * never a control, so it never takes focus. Not for plain pause and seek,
 * which the bar already shows.
 */
import { useCallback, useEffect, useState } from 'react';

/** How long the line stays after the last press. */
export const KEY_LINE_MS = 1800;

/** Names for keys whose `key` value is not what a person would call them. */
const NAMED: Record<string, string> = {
  ' ': 'Space',
  '-': '−',
  '=': '+',
  '\\': '\\',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Home: 'Home',
  MediaPlayPause: 'Play/Pause',
  MediaPlay: 'Play',
  MediaPause: 'Pause',
  MediaStop: 'Stop',
  MediaFastForward: 'Fast forward',
  MediaRewind: 'Rewind',
  MediaTrackNext: 'Next',
  MediaTrackPrevious: 'Previous',
  AudioVolumeUp: 'Volume up',
  AudioVolumeDown: 'Volume down',
  AudioVolumeMute: 'Mute',
  Info: 'Info',
};

/**
 * The key as a person would name it: "M", "+", "Shift X", "Ctrl +". A
 * remote's buttons by their own names ("Fast forward"); a controller's
 * buttons arrive as these same keys (gamepad.ts), so they are named for what
 * they press.
 */
export function keyLabel(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'shiftKey'>): string {
  const { key } = e;
  let name = NAMED[key] ?? key;
  if (key.length === 1 && /[a-z]/i.test(key)) {
    name = key.toUpperCase();
    // A capital is Shift and the letter (Caps Lock aside, which is rare in a player).
    if (key !== key.toLowerCase()) name = `Shift ${name}`;
  }
  // AltGr is Ctrl+Alt on Windows: `[` on a Nordic keyboard is AltGr 8, and
  // is named by what it typed, not as "Ctrl" or "Alt".
  if (e.ctrlKey && !e.altKey) return `Ctrl ${name}`;
  if (e.altKey && !e.ctrlKey) return `Alt ${name}`;
  return name;
}

/**
 * The line: what happened, then the key. No key for a choice made in a panel
 * that the line is the only place to say (the sound device, useSoundDevice.ts).
 */
export const keyLineText = (what: string, key?: string) => (key ? `${what} · ${key}` : what);

/** The player's one key line: `say` puts it up (replacing the last), it goes by itself. */
export function useKeyLine() {
  const [line, setLine] = useState<{ text: string; at: number } | null>(null);
  const say = useCallback((what: string, key?: string) => {
    setLine({ text: keyLineText(what, key), at: performance.now() });
  }, []);
  useEffect(() => {
    if (!line) return;
    const id = window.setTimeout(() => setLine(null), KEY_LINE_MS);
    return () => window.clearTimeout(id);
  }, [line]);
  return { keyLine: line?.text ?? null, sayKey: say };
}
