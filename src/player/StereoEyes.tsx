/**
 * A dialog the app lays over the player, shown once per eye in a 3D output, as
 * the player's own page is (stereoLayout.ts). In 2D the two boxes are not
 * there for layout at all.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { eyeStyles } from './stereoLayout';
import { onStereoOutput, stereoOutputNow } from './stereoView';

export default function StereoEyes({ children }: { children: ReactNode }) {
  const [output, setOutput] = useState(stereoOutputNow);
  useEffect(() => onStereoOutput(setOutput), []);
  const styles = eyeStyles(output);
  return (
    <div className={`stereo-out stereo-out-${output.kind}`} style={styles?.outer}>
      <div className="stereo-eye" style={styles?.eye}>
        {children}
      </div>
    </div>
  );
}
