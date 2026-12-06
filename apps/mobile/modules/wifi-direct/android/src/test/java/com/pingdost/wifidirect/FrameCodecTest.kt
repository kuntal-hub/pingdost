package com.pingdost.wifidirect

import java.io.ByteArrayInputStream
import java.io.EOFException
import java.io.InputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.fail
import org.junit.Test

class FrameCodecTest {
  private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }

  @Test
  fun encodesLikeTheJsSide() {
    // The same vector is in apps/mobile/src/nearby/wifi-frames.test.ts.
    val encoded = FrameCodec.encode(listOf(byteArrayOf(1, 2, 3), byteArrayOf(), byteArrayOf(-1)))
    assertEquals("00000003010203" + "00000000" + "00000001ff", hex(encoded))
  }

  @Test
  fun readsFramesBackAndEndsCleanly() {
    val frames = listOf(ByteArray(5) { it.toByte() }, ByteArray(70_000) { 7 }, ByteArray(0))
    val reader = FrameReader(ByteArrayInputStream(FrameCodec.encode(frames)))
    for (frame in frames) assertArrayEquals(frame, reader.readFrame())
    assertNull(reader.readFrame())
  }

  @Test
  fun batchesTheFramesAlreadyHere() {
    val frames = List(10) { i -> ByteArray(1_000) { i.toByte() } }
    val reader = FrameReader(ByteArrayInputStream(FrameCodec.encode(frames)))
    val batch = reader.readBatch()!!
    assertArrayEquals(FrameCodec.encode(frames), batch)
    assertNull(reader.readBatch())
  }

  @Test
  fun waitsForTheRestOfAFrameSentInPieces() {
    val bytes = FrameCodec.encode(listOf(ByteArray(10_000) { 3 }))
    // A stream that hands over 7 bytes at a time, as a slow socket would.
    val slow = object : InputStream() {
      var position = 0

      override fun read(): Int = if (position < bytes.size) bytes[position++].toInt() and 0xFF else -1

      override fun read(b: ByteArray, off: Int, len: Int): Int {
        if (position >= bytes.size) return -1
        val n = minOf(7, len, bytes.size - position)
        System.arraycopy(bytes, position, b, off, n)
        position += n
        return n
      }
    }
    assertArrayEquals(ByteArray(10_000) { 3 }, FrameReader(slow).readFrame())
  }

  @Test
  fun refusesAFrameOverTheLimit() {
    val length = FrameReader.MAX_FRAME + 1
    val header = byteArrayOf((length ushr 24).toByte(), (length ushr 16).toByte(), (length ushr 8).toByte(), length.toByte())
    try {
      FrameReader(ByteArrayInputStream(header)).readFrame()
      fail("expected FrameTooLargeException")
    } catch (_: FrameTooLargeException) {
      // The socket is closed by the caller.
    }
  }

  @Test
  fun failsWhenTheStreamEndsInsideAFrame() {
    val bytes = FrameCodec.encode(listOf(ByteArray(100)))
    try {
      FrameReader(ByteArrayInputStream(bytes.copyOf(50))).readFrame()
      fail("expected EOFException")
    } catch (_: EOFException) {
      // Truncated.
    }
  }
}
