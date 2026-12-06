/**
 * The page's side of a 3D output (stereoView.ts): the boxes that show the page
 * once per eye (stereoLayout.ts), and whether the page draws the subtitles —
 * text ones only; picture subtitles stay mpv's (StereoSubtitles.tsx).
 */
import { useEffect, useMemo, useState } from 'react';
import { setPageDrawsSubtitles, type Track } from './engine';
import { setPlayerHeightShare } from './playerSize';
import { eyeStyles } from './stereoLayout';
import { onStereoOutput, stereoOutputNow, stereoPlayerClosed } from './stereoView';
import { isPictureSubtitle } from './tracks';

export function useStereoPage(sid: number | null, subTracks: Track[]) {
  const [output, setOutput] = useState(stereoOutputNow);
  useEffect(() => {
    const off = onStereoOutput(setOutput);
    return () => {
      off();
      stereoPlayerClosed();
    };
  }, []);

  const styles = useMemo(() => eyeStyles(output), [output]);
  const track = subTracks.find((t) => t.id === sid);
  const pageSubs = styles !== null && !(track && isPictureSubtitle(track));

  useEffect(() => {
    void setPageDrawsSubtitles(pageSubs);
  }, [pageSubs]);
  useEffect(() => () => void setPageDrawsSubtitles(false), []);

  useEffect(() => {
    setPlayerHeightShare(styles?.heightShare ?? 1);
    return () => setPlayerHeightShare(1);
  }, [styles]);

  return { output, styles, pageSubs };
}
