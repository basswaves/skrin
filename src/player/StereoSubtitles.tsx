/**
 * Subtitles drawn by the page, once in each eye of a 3D output (notes/3D.md,
 * phase 2; stereoView.ts). mpv draws subtitles once over the whole frame: in
 * a frame-packed picture they land in one eye or in the gap, side by side
 * they straddle the middle. The page is drawn once per eye already
 * (`.stereo-out`, stereoLayout.ts), so subtitles drawn here are too.
 *
 * Text only: mpv's `sub-text` (the line on screen now, after Skrin's timing
 * and delay), styled from the same readability choices as mpv's own drawing
 * (subtitleStyle.ts) at mpv's proportions — 38/720 of the picture's height,
 * a 3/720 outline. A file's own ASS styling (signs, placement) is not kept.
 * Picture subtitles stay mpv's (Player.tsx decides).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { onSubText, onSubtitlesWanted, type SubText } from './engine';
import { coveredShare } from './subtitleLift';
import { SUB_MARGIN, stereoSubStyle } from './stereoLayout';
import type { SubStyle } from './subtitleStyle';

export default function StereoSubtitles({ style, lifted }: { style: SubStyle; lifted: boolean }) {
  const [text, setText] = useState<SubText>({ main: '', second: '' });
  const [wanted, setWanted] = useState(true);
  const [lift, setLift] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => onSubText(setText), []);
  useEffect(() => onSubtitlesWanted(setWanted), []);
  // Above the controls while they show, as mpv's are (subtitleLift.ts).
  useLayoutEffect(() => {
    const player = ref.current?.closest('.player');
    const row = player?.querySelector('.player-controls .player-seek-row');
    if (!lifted || !player || !row) {
      setLift(0);
      return;
    }
    const box = player.getBoundingClientRect();
    setLift(coveredShare(row.getBoundingClientRect().top, box.bottom, box.height));
  }, [lifted]);

  const css = stereoSubStyle(style);
  const lines = (s: string) =>
    s.split('\n').map((line, i) => (
      <span key={i} className="stereo-sub-line" style={css}>
        {line}
      </span>
    ));
  return (
    <div className="stereo-subs" ref={ref} aria-hidden="true">
      {wanted && text.second && <div className="stereo-subs-second">{lines(text.second)}</div>}
      {wanted && text.main && (
        <div
          className="stereo-subs-main"
          style={{ bottom: `${(Math.max(SUB_MARGIN, lift) * 100).toFixed(2)}%` }}
        >
          {lines(text.main)}
        </div>
      )}
    </div>
  );
}
