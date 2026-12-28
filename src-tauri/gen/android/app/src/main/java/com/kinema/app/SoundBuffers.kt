package com.kinema.app

import androidx.media3.exoplayer.audio.DefaultAudioTrackBufferSizeProvider

/**
 * How much sound Android is handed at a time: as Media3 has it, but for DTS-HD sent
 * untouched. Media3 makes that one four times larger, 2.25 MB, and Android plays nothing
 * until it is full: 4.7 s of an ordinary film, and one that reads little ahead never
 * fills it. A device may also refuse that much memory (seen on a box, 2026-10-10).
 */
val soundBuffers: DefaultAudioTrackBufferSizeProvider =
  DefaultAudioTrackBufferSizeProvider.Builder().setDtshdBufferMultiplicationFactor(1).build()
