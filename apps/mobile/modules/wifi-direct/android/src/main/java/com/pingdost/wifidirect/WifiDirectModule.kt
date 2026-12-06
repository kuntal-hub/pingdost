package com.pingdost.wifidirect

import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.net.wifi.WifiManager
import android.net.wifi.p2p.WifiP2pConfig
import android.net.wifi.p2p.WifiP2pInfo
import android.net.wifi.p2p.WifiP2pManager
import android.os.Build
import android.os.Looper
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.BufferedOutputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

/** One TCP connection inside the group: frames in (`FrameReader`), raw framed batches out. */
private class Connection(val socket: Socket) {
  val reader = FrameReader(socket.getInputStream())
  val out = BufferedOutputStream(socket.getOutputStream(), 256 * 1024)

  fun close() {
    try {
      socket.close()
    } catch (_: IOException) {
      // Already closed.
    }
  }
}

/**
 * Wi-Fi Direct for nearby sharing (ADR 0056 §8). Error codes: ERR_UNSUPPORTED (Android < 10 or
 * no Wi-Fi Direct), ERR_WIFI_OFF, ERR_BUSY, ERR_PERMISSION, ERR_JOIN (the group was not found
 * or not joined in time), ERR_SOCKET. Nothing about files, names or passphrases is logged.
 */
class WifiDirectModule : Module() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val connections = ConcurrentHashMap<String, Connection>()
  private var manager: WifiP2pManager? = null
  private var channel: WifiP2pManager.Channel? = null
  @Volatile private var server: ServerSocket? = null

  private val context: Context
    get() = appContext.reactContext ?: throw CodedException("ERR_NO_CONTEXT", "No app context", null)

  private fun supported(): Boolean =
    GroupConfig.supported(Build.VERSION.SDK_INT) &&
      context.packageManager.hasSystemFeature(PackageManager.FEATURE_WIFI_DIRECT)

  private fun ready(): Pair<WifiP2pManager, WifiP2pManager.Channel> {
    if (!supported()) throw CodedException("ERR_UNSUPPORTED", "Wi-Fi Direct needs Android 10 or newer", null)
    val missing = GroupConfig.permissionsFor(Build.VERSION.SDK_INT).filter {
      context.checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED
    }
    if (missing.isNotEmpty()) throw CodedException("ERR_PERMISSION", "Nearby Wi-Fi permission is missing", null)
    val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager?
    if (wifi?.isWifiEnabled == false) throw CodedException("ERR_WIFI_OFF", "Wi-Fi is off", null)
    val p2p = manager ?: (context.getSystemService(Context.WIFI_P2P_SERVICE) as WifiP2pManager?)
      ?: throw CodedException("ERR_UNSUPPORTED", "No Wi-Fi Direct on this phone", null)
    manager = p2p
    val ch = channel ?: p2p.initialize(context, Looper.getMainLooper()) { channel = null }
    channel = ch
    return p2p to ch
  }

  private fun failure(reason: Int): CodedException =
    when (reason) {
      WifiP2pManager.P2P_UNSUPPORTED -> CodedException("ERR_UNSUPPORTED", "No Wi-Fi Direct on this phone", null)
      WifiP2pManager.BUSY -> CodedException("ERR_BUSY", "Wi-Fi Direct is busy", null)
      4 /* NO_PERMISSION */ -> CodedException("ERR_PERMISSION", "Nearby Wi-Fi permission is missing", null)
      else -> CodedException("ERR_BUSY", "Wi-Fi Direct refused ($reason)", null)
    }

  private suspend fun action(call: (WifiP2pManager.ActionListener) -> Unit) =
    suspendCancellableCoroutine { cont ->
      try {
        call(object : WifiP2pManager.ActionListener {
          override fun onSuccess() {
            if (cont.isActive) cont.resume(Unit)
          }

          override fun onFailure(reason: Int) {
            if (cont.isActive) cont.resumeWithException(failure(reason))
          }
        })
      } catch (error: SecurityException) {
        cont.resumeWithException(CodedException("ERR_PERMISSION", "Nearby Wi-Fi permission is missing", error))
      }
    }

  @SuppressLint("MissingPermission")
  private suspend fun connectionInfo(p2p: WifiP2pManager, ch: WifiP2pManager.Channel): WifiP2pInfo? =
    suspendCancellableCoroutine { cont -> p2p.requestConnectionInfo(ch) { info -> if (cont.isActive) cont.resume(info) } }

  private suspend fun removeGroup() {
    val p2p = manager ?: return
    val ch = channel ?: return
    try {
      action { p2p.removeGroup(ch, it) }
    } catch (_: Exception) {
      // No group, or already gone.
    }
  }

  private fun register(socket: Socket): String {
    socket.tcpNoDelay = true
    val id = UUID.randomUUID().toString()
    connections[id] = Connection(socket)
    return id
  }

  private fun connection(id: String): Connection =
    connections[id] ?: throw CodedException("ERR_SOCKET", "The connection is closed", null)

  private fun closeServer() {
    try {
      server?.close()
    } catch (_: IOException) {
      // Closing.
    }
    server = null
  }

  override fun definition() = ModuleDefinition {
    Name("PingdostWifiDirect")

    Events("onSocket")

    OnDestroy {
      closeServer()
      connections.values.forEach { it.close() }
      connections.clear()
      scope.cancel()
    }

    /** Android 10+ with Wi-Fi Direct hardware. */
    Function("isSupported") { supported() }

    /** The runtime permissions to ask for first (NEARBY_WIFI_DEVICES on 13+, else location). */
    Function("requiredPermissions") { GroupConfig.permissionsFor(Build.VERSION.SDK_INT) }

    /**
     * Forms this phone's group (it becomes the group owner) with a new random name and
     * passphrase, and listens on a free TCP port. Each accepted connection is an `onSocket`
     * event with its id. Any earlier group of this app is removed first.
     */
    @SuppressLint("MissingPermission")
    AsyncFunction("createGroup") Coroutine { ->
      val (p2p, ch) = ready()
      closeServer()
      removeGroup()
      val name = GroupConfig.networkName()
      val passphrase = GroupConfig.passphrase()
      val config = WifiP2pConfig.Builder().setNetworkName(name).setPassphrase(passphrase).build()
      action { p2p.createGroup(ch, config, it) }
      val listening = withContext(Dispatchers.IO) { ServerSocket(0) }
      server = listening
      scope.launch {
        while (!listening.isClosed) {
          val socket =
            try {
              listening.accept()
            } catch (_: IOException) {
              break
            }
          val id = register(socket)
          sendEvent("onSocket", mapOf("socketId" to id))
        }
      }
      mapOf("networkName" to name, "passphrase" to passphrase, "port" to listening.localPort)
    }

    /** Stops listening, closes every connection and removes the group. */
    AsyncFunction("closeGroup") Coroutine { ->
      closeServer()
      connections.values.forEach { it.close() }
      connections.clear()
      removeGroup()
    }

    /**
     * Joins the group named in a NEARBY_OFFER and returns the group owner's address once the
     * group has formed (up to 30 s).
     */
    @SuppressLint("MissingPermission")
    AsyncFunction("joinGroup") Coroutine { networkName: String, passphrase: String ->
      if (!GroupConfig.isValidName(networkName) || !GroupConfig.isValidPassphrase(passphrase)) {
        throw CodedException("ERR_JOIN", "Not a Wi-Fi Direct group", null)
      }
      val (p2p, ch) = ready()
      val config = WifiP2pConfig.Builder().setNetworkName(networkName).setPassphrase(passphrase).build()
      action { p2p.connect(ch, config, it) }
      repeat(60) {
        val info = connectionInfo(p2p, ch)
        val owner = info?.groupOwnerAddress
        if (info != null && info.groupFormed && !info.isGroupOwner && owner != null) {
          return@Coroutine owner.hostAddress
        }
        delay(500)
      }
      removeGroup()
      throw CodedException("ERR_JOIN", "The group was not joined in time", null)
    }

    /** Leaves the group this phone joined. */
    AsyncFunction("leaveGroup") Coroutine { -> removeGroup() }

    /** A TCP connection to the group owner; returns its id. */
    AsyncFunction("connect") Coroutine { host: String, port: Int ->
      withContext(Dispatchers.IO) {
        val socket = Socket()
        try {
          socket.connect(InetSocketAddress(host, port), 10_000)
        } catch (error: IOException) {
          socket.close()
          throw CodedException("ERR_SOCKET", "Could not connect", error)
        }
        register(socket)
      }
    }

    /**
     * The next whole frames (each with its 4-byte length), waiting for at least one; null once
     * the connection closed. A broken stream closes the connection.
     */
    AsyncFunction("read") Coroutine { id: String ->
      val conn = connections[id] ?: return@Coroutine null
      withContext(Dispatchers.IO) {
        try {
          conn.reader.readBatch() ?: run {
            connections.remove(id)?.close()
            null
          }
        } catch (_: IOException) {
          connections.remove(id)?.close()
          null
        }
      }
    }

    /** Writes framed bytes (JS adds the lengths); resolves once the OS took them. */
    AsyncFunction("write") Coroutine { id: String, bytes: ByteArray ->
      val conn = connection(id)
      withContext(Dispatchers.IO) {
        try {
          synchronized(conn.out) {
            conn.out.write(bytes)
            conn.out.flush()
          }
        } catch (error: IOException) {
          connections.remove(id)?.close()
          throw CodedException("ERR_SOCKET", "The connection broke", error)
        }
      }
    }

    Function("closeSocket") { id: String -> connections.remove(id)?.close() }
  }
}
