/**
 * Video codec names, one table. ffprobe's codec name (what the probe keeps)
 * to the word on a badge and the word in a sentence ("This system cannot
 * decode VVC (H.266) video"). A codec not in the table is shown by its own
 * name in capitals, never guessed at (a wrong label is worse than none).
 * Kinema's own lettering, no logos.
 *
 * Sound has its own words (badges.ts `audioBadge`, decodeCheck.ts `NAMES`).
 */
const VIDEO: Record<string, { badge: string; plain?: string }> = {
  hevc: { badge: 'HEVC' },
  h264: { badge: 'AVC', plain: 'H.264' },
  vvc: { badge: 'VVC', plain: 'VVC (H.266)' },
  av1: { badge: 'AV1' },
  vp9: { badge: 'VP9' },
  vp8: { badge: 'VP8' },
  vc1: { badge: 'VC-1' },
  mpeg2video: { badge: 'MPEG-2' },
  mpeg4: { badge: 'MPEG-4' },
  prores: { badge: 'ProRes' },
  apv: { badge: 'APV' },
};

/** The word on a badge and in version names: `AVC`, `VVC`. */
export function badgeCodec(codec: string): string {
  return VIDEO[codec]?.badge ?? codec.toUpperCase();
}

/** The word in a sentence: `H.264`, `VVC (H.266)`. */
export function plainCodec(codec: string): string | null {
  const entry = VIDEO[codec];
  return entry ? (entry.plain ?? entry.badge) : null;
}

/**
 * `4:2:2` or `4:4:4`, as the file says. Nothing for 4:2:0 (what nearly every
 * film is, so it is not worth a word) and nothing where the chroma was not
 * read (an older probe, Android): never assumed.
 */
export function chromaLabel(chroma: string | null | undefined): string | null {
  return chroma === '4:2:2' || chroma === '4:4:4' ? chroma : null;
}
