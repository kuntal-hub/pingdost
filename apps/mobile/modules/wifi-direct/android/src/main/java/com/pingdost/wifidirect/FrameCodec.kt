package com.pingdost.wifidirect

import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.io.InputStream

/** A frame longer than the limit: the other side is broken or hostile, so the socket closes. */
class FrameTooLargeException(length: Long) : IOException("frame of $length bytes")

/**
 * Frames on a Wi-Fi Direct socket (pure, JVM-tested): each one is a 4-byte big-endian length
 * and that many bytes (a `DirectFrame`). JS writes batches already in this form; reads come
 * back to JS the same way, several whole frames per call, so the bridge is crossed once per
 * batch rather than once per frame.
 */
class FrameReader(input: InputStream) {
  companion object {
    /** Far above any DirectFrame (a chunk part is 32,776 bytes; hashes at most 32,000). */
    const val MAX_FRAME = 1 shl 20
    /** Bytes handed to JS per read at most (one frame can make it a little more). */
    const val MAX_BATCH = 1 shl 20
  }

  private val input = BufferedInputStream(input, 256 * 1024)

  /** The next frame, or null at a clean end of the stream (between frames). */
  fun readFrame(): ByteArray? {
    val first = input.read()
    if (first < 0) return null
    val length =
      (first.toLong() shl 24) or
        (readByte().toLong() shl 16) or
        (readByte().toLong() shl 8) or
        readByte().toLong()
    if (length > MAX_FRAME) throw FrameTooLargeException(length)
    val frame = ByteArray(length.toInt())
    var filled = 0
    while (filled < frame.size) {
      val read = input.read(frame, filled, frame.size - filled)
      if (read < 0) throw EOFException("the stream ended inside a frame")
      filled += read
    }
    return frame
  }

  /**
   * At least one whole frame (waiting for it), then more while their bytes are already here,
   * re-encoded with their lengths; null once the stream ended.
   */
  fun readBatch(): ByteArray? {
    val first = readFrame() ?: return null
    val out = ByteArrayOutputStream(first.size + 4)
    FrameCodec.writeFrame(out, first)
    while (out.size() < MAX_BATCH && input.available() >= 4) {
      val next = readFrame() ?: break
      FrameCodec.writeFrame(out, next)
    }
    return out.toByteArray()
  }

  private fun readByte(): Int {
    val value = input.read()
    if (value < 0) throw EOFException("the stream ended inside a length")
    return value
  }
}

object FrameCodec {
  fun writeFrame(out: ByteArrayOutputStream, frame: ByteArray) {
    val n = frame.size
    out.write((n ushr 24) and 0xFF)
    out.write((n ushr 16) and 0xFF)
    out.write((n ushr 8) and 0xFF)
    out.write(n and 0xFF)
    out.write(frame)
  }

  fun encode(frames: List<ByteArray>): ByteArray {
    val out = ByteArrayOutputStream()
    for (frame in frames) writeFrame(out, frame)
    return out.toByteArray()
  }
}
