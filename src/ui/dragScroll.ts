/**
 * Grab and drag to scroll the sideways rows (owner's F3, round 14): Home's
 * rails and the detail page's rows (`.rail-track`, `.cast-track`), the same
 * everywhere, with a mouse.
 *
 * A press that moves more than a few pixels sideways is a drag: the row
 * follows the pointer and the click that would end it is swallowed, so the
 * card under the press does not open. A press that stays put is a click as
 * before. Let go while moving and the row coasts on a little, on the same
 * spring as every other scroll (focusScroll.ts `glide`); with "reduce motion"
 * or the light look it stops where it is let go.
 *
 * Mouse only: touch and pen already scroll a row natively, and those are left
 * alone. Rows only (D9, owner 2026-12-04): a page of cards does not scroll up
 * and down by dragging — there nearly every press is meant as a click.
 *
 * One listener for the whole page rather than one per row, so a row added
 * later (a detail page's, a playlist's) needs nothing to join in.
 */
import { glide, MOTION_MS, reducedMotion } from './focusScroll';

/** The rows that drag. */
const ROWS = '.rail-track, .cast-track';
/** How far a press must move, in CSS pixels, before it is a drag and not a click. */
export const DRAG_SLOP = 6;
/** How long a flick coasts on for, in seconds of its speed at release. */
const COAST_S = 0.18;
/** Only the last moments of a drag say how fast it was let go. */
const VELOCITY_WINDOW_MS = 80;

let installed = false;

/** Install the page's one drag listener (main.tsx). */
export function installDragScroll(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('pointerdown', onPointerDown, { capture: true });
  // A picture or link in a card would start the browser's own drag-and-drop,
  // which takes the pointer away mid-scroll.
  window.addEventListener(
    'dragstart',
    (event) => {
      if (event.target instanceof Element && event.target.closest(ROWS)) event.preventDefault();
    },
    { capture: true }
  );
}

function onPointerDown(event: PointerEvent): void {
  if (event.pointerType !== 'mouse' || event.button !== 0) return;
  if (!(event.target instanceof Element)) return;
  const row = event.target.closest<HTMLElement>(ROWS);
  if (!row || row.scrollWidth <= row.clientWidth + 1) return;
  track(row, event);
}

function track(row: HTMLElement, down: PointerEvent): void {
  const startX = down.clientX;
  const startY = down.clientY;
  const startLeft = row.scrollLeft;
  const id = down.pointerId;
  let dragging = false;
  let samples: { t: number; x: number }[] = [];

  const move = (event: PointerEvent) => {
    if (event.pointerId !== id) return;
    const dx = event.clientX - startX;
    if (!dragging) {
      // Mostly up or down: not ours. The press stays a click (or nothing).
      if (Math.abs(dx) < DRAG_SLOP || Math.abs(dx) < Math.abs(event.clientY - startY)) return;
      dragging = true;
      row.classList.add('row-dragging');
      try {
        row.setPointerCapture(id);
      } catch {
        // A pointer the page no longer has: the drag still works while over the row.
      }
      window.getSelection()?.removeAllRanges();
    }
    event.preventDefault();
    row.scrollLeft = startLeft - dx;
    const now = event.timeStamp || performance.now();
    samples.push({ t: now, x: event.clientX });
    samples = samples.filter((s) => now - s.t <= VELOCITY_WINDOW_MS);
  };

  const end = (event: PointerEvent) => {
    if (event.pointerId !== id) return;
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', end, true);
    window.removeEventListener('pointercancel', end, true);
    if (!dragging) return;
    row.classList.remove('row-dragging');
    if (event.type === 'pointerup') {
      swallowClick();
      coast(row, samples, event.timeStamp || performance.now());
    }
  };

  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
}

/** The click a drag ends with opens nothing. */
function swallowClick(): void {
  const swallow = (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
    window.removeEventListener('click', swallow, true);
  };
  window.addEventListener('click', swallow, true);
  // No click comes when press and release were on different elements.
  setTimeout(() => window.removeEventListener('click', swallow, true), 0);
}

/**
 * The speed of the drag at release, in pixels per second, from its last
 * moments; 0 when the pointer had stopped before it was let go.
 */
export function releaseSpeed(samples: { t: number; x: number }[], now: number): number {
  const recent = samples.filter((s) => now - s.t <= VELOCITY_WINDOW_MS);
  if (recent.length < 2) return 0;
  const first = recent[0];
  const last = recent[recent.length - 1];
  const dt = last.t - first.t;
  if (dt <= 0) return 0;
  return ((last.x - first.x) / dt) * 1000;
}

function coast(row: HTMLElement, samples: { t: number; x: number }[], now: number): void {
  if (reducedMotion()) return;
  const speed = releaseSpeed(samples, now);
  if (Math.abs(speed) < 100) return;
  // At most most of a row's width: a hard flick is a quick look along, not a throw to the end.
  const distance = Math.max(-row.clientWidth, Math.min(row.clientWidth, speed * COAST_S));
  glide(row, 'x', row.scrollLeft - distance, MOTION_MS * 2);
}
