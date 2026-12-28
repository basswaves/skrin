package com.kinema.app

import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.DefaultAudioTrackBufferSizeProvider
import org.junit.Assert.assertEquals
import org.junit.Test

/** Only untouched DTS-HD gets another buffer than Media3's own (SoundBuffers.kt). */
class SoundBuffersTest {
  private val media3 = DefaultAudioTrackBufferSizeProvider.Builder().build()

  private fun size(of: DefaultAudioTrackBufferSizeProvider, encoding: Int, mode: Int, frame: Int) =
    of.getBufferSizeInBytes(4096, encoding, mode, frame, 48_000, Format.NO_VALUE, 1.0)

  @Test fun dtsHdStartsAfterAQuarter() {
    val at = DefaultAudioSink.OUTPUT_MODE_PASSTHROUGH
    assertEquals(2_250_000, size(media3, C.ENCODING_DTS_HD, at, 1))
    assertEquals(562_500, size(soundBuffers, C.ENCODING_DTS_HD, at, 1))
  }

  @Test fun everyOtherSoundIsAsMedia3HasIt() {
    for (encoding in listOf(
      C.ENCODING_AC3, C.ENCODING_E_AC3, C.ENCODING_E_AC3_JOC, C.ENCODING_AC4,
      C.ENCODING_DTS, C.ENCODING_DTS_UHD_P2, C.ENCODING_DOLBY_TRUEHD,
    )) {
      val at = DefaultAudioSink.OUTPUT_MODE_PASSTHROUGH
      assertEquals(size(media3, encoding, at, 1), size(soundBuffers, encoding, at, 1))
    }
    val at = DefaultAudioSink.OUTPUT_MODE_PCM
    assertEquals(size(media3, C.ENCODING_PCM_16BIT, at, 12), size(soundBuffers, C.ENCODING_PCM_16BIT, at, 12))
  }
}
