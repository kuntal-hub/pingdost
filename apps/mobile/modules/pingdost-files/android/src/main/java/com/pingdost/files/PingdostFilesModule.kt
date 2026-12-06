package com.pingdost.files

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.provider.OpenableColumns
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.FileInputStream
import java.io.IOException
import java.io.OutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.util.UUID

/** An open file read at any offset: a picked `content://` file's descriptor, or a local file. */
private class Reader(val channel: FileChannel, val closeable: AutoCloseable) {
  fun close() {
    try {
      channel.close()
      closeable.close()
    } catch (_: IOException) {
      // Already closed.
    }
  }
}

/** A file being saved to Downloads: its MediaStore row stays pending until it is complete. */
private class Download(val uri: Uri, val stream: OutputStream)

/**
 * Files for direct transfers (ADR 0056), with nothing logged about their contents or names:
 * - `readAt`: bytes of a picked file in place, so a big file is never copied before it is sent;
 * - `saveToDownloads` steps: a decrypted file written chunk by chunk into Downloads, or into the
 *   PingDost folder (`createSaved`: Settings → Storage → Save to this phone);
 * - the transfer foreground service (`TransferService`).
 */
class PingdostFilesModule : Module() {
  private val readers = LinkedHashMap<String, Reader>()
  private val downloads = mutableMapOf<String, Download>()

  private val context: Context
    get() = appContext.reactContext ?: throw CodedException("ERR_NO_CONTEXT", "No app context", null)

  private fun open(uri: String): Reader {
    readers[uri]?.let { return it }
    val parsed = Uri.parse(uri)
    val reader =
      try {
        if (parsed.scheme == "file" || parsed.scheme == null) {
          val file = RandomAccessFile(parsed.path ?: uri, "r")
          Reader(file.channel, file)
        } else {
          val descriptor: ParcelFileDescriptor =
            context.contentResolver.openFileDescriptor(parsed, "r")
              ?: throw CodedException("ERR_FILE_GONE", "The file cannot be opened", null)
          Reader(FileInputStream(descriptor.fileDescriptor).channel, descriptor)
        }
      } catch (error: CodedException) {
        throw error
      } catch (error: Exception) {
        // Moved, deleted, or the permission to read it ended.
        throw CodedException("ERR_FILE_GONE", "The file cannot be opened", error)
      }
    readers[uri] = reader
    // A few files are read at once at most (three pulls); close the oldest beyond that.
    while (readers.size > 8) {
      val oldest = readers.keys.first()
      readers.remove(oldest)?.close()
    }
    return reader
  }

  /**
   * A pending MediaStore row in the PingDost folder: photos and videos in `Pictures/PingDost`
   * (videos fall back to `Movies/PingDost`), anything else, or media a gallery collection
   * refuses, in `Download/PingDost`.
   */
  private fun insertSaved(name: String, mimeType: String, place: String): Uri {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      throw CodedException("ERR_UNSUPPORTED", "Saving needs Android 10 or newer", null)
    }
    val resolver = context.contentResolver
    val gallery = "${Environment.DIRECTORY_PICTURES}/PingDost"
    val targets = mutableListOf<Pair<Uri, String>>()
    if (place == "media" && mimeType.startsWith("image/")) {
      targets += MediaStore.Images.Media.EXTERNAL_CONTENT_URI to gallery
    } else if (place == "media" && mimeType.startsWith("video/")) {
      targets += MediaStore.Video.Media.EXTERNAL_CONTENT_URI to gallery
      targets += MediaStore.Video.Media.EXTERNAL_CONTENT_URI to "${Environment.DIRECTORY_MOVIES}/PingDost"
    }
    targets += MediaStore.Downloads.EXTERNAL_CONTENT_URI to "${Environment.DIRECTORY_DOWNLOADS}/PingDost"
    for ((collection, path) in targets) {
      val values = ContentValues().apply {
        put(MediaStore.MediaColumns.DISPLAY_NAME, name)
        put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
        put(MediaStore.MediaColumns.RELATIVE_PATH, path)
        put(MediaStore.MediaColumns.IS_PENDING, 1)
      }
      val uri =
        try {
          resolver.insert(collection, values)
        } catch (_: Exception) {
          // This collection refuses the type or the folder: try the next.
          null
        }
      if (uri != null) return uri
    }
    throw CodedException("ERR_SAVE", "Shared storage refused the file", null)
  }

  override fun definition() = ModuleDefinition {
    Name("PingdostFiles")

    Events("onServiceTimeout")

    OnCreate {
      TransferService.onTimedOut = { sendEvent("onServiceTimeout", mapOf<String, Any>()) }
    }

    OnDestroy {
      TransferService.onTimedOut = null
      synchronized(readers) {
        readers.values.forEach { it.close() }
        readers.clear()
      }
    }

    /** The file's size in bytes, or -1 when it cannot be read. */
    AsyncFunction("sizeOf") { uri: String ->
      try {
        synchronized(readers) { open(uri).channel.size().toDouble() }
      } catch (_: Exception) {
        val parsed = Uri.parse(uri)
        context.contentResolver.query(parsed, arrayOf(OpenableColumns.SIZE), null, null, null)
          ?.use { cursor -> if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getLong(0).toDouble() else -1.0 }
          ?: -1.0
      }
    }

    /**
     * `length` bytes at `offset` (fewer only at the end). Throws ERR_FILE_GONE when the file can
     * no longer be opened.
     */
    AsyncFunction("readAt") { uri: String, offset: Double, length: Int ->
      synchronized(readers) {
        val reader = open(uri)
        val buffer = ByteBuffer.allocate(length)
        var position = offset.toLong()
        try {
          while (buffer.hasRemaining()) {
            val read = reader.channel.read(buffer, position)
            if (read <= 0) break
            position += read
          }
        } catch (error: IOException) {
          readers.remove(uri)?.close()
          throw CodedException("ERR_FILE_GONE", "The file cannot be read", error)
        }
        val out = ByteArray(buffer.position())
        buffer.flip()
        buffer.get(out)
        out
      }
    }

    /** Lets go of a file `readAt` opened. */
    Function("closeReader") { uri: String ->
      synchronized(readers) { readers.remove(uri)?.close() }
    }

    /**
     * Keeps the right to read a picked file after a restart (Storage Access Framework). False
     * when the picker gave no persistable grant: the file can then be served only until the app
     * process ends.
     */
    Function("keepAccess") { uri: String ->
      try {
        context.contentResolver.takePersistableUriPermission(
          Uri.parse(uri),
          Intent.FLAG_GRANT_READ_URI_PERMISSION,
        )
        true
      } catch (_: Exception) {
        false
      }
    }

    Function("releaseAccess") { uri: String ->
      try {
        context.contentResolver.releasePersistableUriPermission(
          Uri.parse(uri),
          Intent.FLAG_GRANT_READ_URI_PERMISSION,
        )
      } catch (_: Exception) {
        // Not held.
      }
    }

    /** Starts a file in Downloads (Android 10+); returns a handle for the writes. */
    AsyncFunction("createDownload") { name: String, mimeType: String ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        throw CodedException("ERR_UNSUPPORTED", "Saving to Downloads needs Android 10 or newer", null)
      }
      val values = ContentValues().apply {
        put(MediaStore.Downloads.DISPLAY_NAME, name)
        put(MediaStore.Downloads.MIME_TYPE, mimeType)
        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
        put(MediaStore.Downloads.IS_PENDING, 1)
      }
      val resolver = context.contentResolver
      val uri =
        resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
          ?: throw CodedException("ERR_SAVE", "Downloads refused the file", null)
      val stream =
        try {
          resolver.openOutputStream(uri) ?: throw IOException("no stream")
        } catch (error: Exception) {
          resolver.delete(uri, null, null)
          throw CodedException("ERR_SAVE", "Downloads refused the file", error)
        }
      val id = UUID.randomUUID().toString()
      synchronized(downloads) { downloads[id] = Download(uri, stream) }
      id
    }

    /**
     * Starts a file in the PingDost folder of shared storage (Android 10+): photos and videos in
     * `Pictures/PingDost` (one album in gallery apps), anything else in `Download/PingDost`.
     * `place` is `media` or `files`. The writes and the finish are those of `createDownload`.
     */
    AsyncFunction("createSaved") { name: String, mimeType: String, place: String ->
      val resolver = context.contentResolver
      val uri = insertSaved(name, mimeType, place)
      val stream =
        try {
          resolver.openOutputStream(uri) ?: throw IOException("no stream")
        } catch (error: Exception) {
          resolver.delete(uri, null, null)
          throw CodedException("ERR_SAVE", "Shared storage refused the file", error)
        }
      val id = UUID.randomUUID().toString()
      synchronized(downloads) { downloads[id] = Download(uri, stream) }
      id
    }

    /**
     * Copies an already decrypted local file (the viewer's temporary copy) into the PingDost
     * folder, all in native code: no bytes cross into JS. Returns the saved file's URI.
     */
    AsyncFunction("copyToSaved") { fileUri: String, name: String, mimeType: String, place: String ->
      val resolver = context.contentResolver
      val path = Uri.parse(fileUri).path ?: throw CodedException("ERR_FILE_GONE", "No such file", null)
      val uri = insertSaved(name, mimeType, place)
      try {
        FileInputStream(path).use { input ->
          (resolver.openOutputStream(uri) ?: throw IOException("no stream")).use { output ->
            input.copyTo(output, 1 shl 20)
          }
        }
      } catch (error: Exception) {
        resolver.delete(uri, null, null)
        throw CodedException("ERR_SAVE", "Saving the file failed", error)
      }
      resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
      uri.toString()
    }
    AsyncFunction("writeDownload") { id: String, bytes: ByteArray ->
      val download = synchronized(downloads) { downloads[id] }
        ?: throw CodedException("ERR_SAVE", "The save was stopped", null)
      try {
        download.stream.write(bytes)
      } catch (error: IOException) {
        throw CodedException("ERR_SAVE", "Writing to Downloads failed", error)
      }
    }

    /** Completes the file: it appears in Downloads. Returns its URI. */
    AsyncFunction("finishDownload") { id: String ->
      val download = synchronized(downloads) { downloads.remove(id) }
        ?: throw CodedException("ERR_SAVE", "The save was stopped", null)
      download.stream.close()
      val values = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
      context.contentResolver.update(download.uri, values, null, null)
      download.uri.toString()
    }

    /** Drops a file that was not completed. */
    AsyncFunction("abortDownload") { id: String ->
      val download = synchronized(downloads) { downloads.remove(id) }
      if (download != null) {
        try {
          download.stream.close()
        } catch (_: IOException) {
          // Closing a broken stream.
        }
        context.contentResolver.delete(download.uri, null, null)
      }
    }

    Function("startService") { title: String, text: String ->
      TransferService.start(context, title, text)
    }

    Function("updateService") { title: String, text: String ->
      TransferService.update(context, title, text)
    }

    Function("stopService") {
      TransferService.stop(context)
    }
  }
}
