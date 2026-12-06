/**
 * The player sizes itself from the screen, not from the system's scaling
 * (owner, 2026-11-28; notes/DECISIONS.md "The player sizes itself from the
 * screen").
 *
 * Every size is in `rem`, and the root font size is the knob (ui.css,
 * "Sizing"). At a desk that size has a 16 CSS-pixel floor, and a CSS pixel is
 * the system's scaling times a screen pixel — so at 200 % the controls and
 * the stats panel came out twice as large on the same screen, and a switch to
 * 4K for a film brought Windows' own 4K scaling (often 150 %) in the middle
 * of it. A film's controls should be the same share of the picture whatever
 * the resolution or the scaling, as subtitles are and as Kodi's and mpv's own
 * controls are.
 *
 * So while the player is open, `--screen-unit` is the screen's height in CSS
 * pixels over 1,080: 1 on a 1080p screen at 100 %, 0.5 at 200 %, 1.33 on a
 * 4K screen at 150 %, and ui.css scales the desk layout's sizes by it
 * (`:root[data-player='on']`). Everything else — Home, the library,
 * Settings — keeps following the system, for laptops and for anyone who sets
 * a larger scale to read better. TV mode already sizes from the window
 * alone, so it is unchanged. The browsing screens are not laid out while the
 * player is open (Browse.tsx renders only the player), so nothing behind it
 * reflows.
 */

/** The screen's height in CSS pixels over 1,080; 1 when the system does not say. */
export function screenUnit(screenHeight: number | undefined): number {
  return screenHeight && screenHeight > 0 ? Math.round((screenHeight / 1080) * 1000) / 1000 : 1;
}

/**
 * The share of the screen's height the page is laid out in: 1, except in a
 * frame-packed 3D output (stereoLayout.ts), where it is one eye — 1080 of a
 * 2205-line screen — and the controls are sized for that.
 */
let heightShare = 1;

function apply(): void {
  const h = window.screen?.height;
  document.documentElement.style.setProperty(
    '--screen-unit',
    String(screenUnit(h ? h * heightShare : h))
  );
}

/** Set by the 3D layout while the player is open; 1 puts it back. */
export function setPlayerHeightShare(share: number): void {
  heightShare = share > 0 && share <= 1 ? share : 1;
  if (document.documentElement.dataset.player === 'on') apply();
}

/**
 * Turned on when the player opens and off when it closes; the unit follows
 * the screen while open (a mode switch for the film, or the window moved to
 * another screen, both resize the window).
 */
export function playerSizing(): () => void {
  const root = document.documentElement;
  root.dataset.player = 'on';
  apply();
  window.addEventListener('resize', apply);
  return () => {
    window.removeEventListener('resize', apply);
    delete root.dataset.player;
    root.style.removeProperty('--screen-unit');
  };
}
