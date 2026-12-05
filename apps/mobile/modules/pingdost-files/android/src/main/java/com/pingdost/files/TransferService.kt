package com.pingdost.files

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log

/**
 * The foreground service of running direct-file transfers (ADR 0056). It keeps the process in
 * the foreground state, so a transfer goes on with the screen off or the app in the background,
 * and shows "Sending files" / "Receiving files" with the progress line the app passes.
 *
 * Type `dataSync`: a user-started transfer of data. Android 15+ allows it at most 6 hours in 24;
 * at the limit `onTimeout` stops it at once (the transfer goes on while the app is open, and the
 * app learns through [onTimedOut]). It is started only from the foreground (the user sent or
 * tapped a file, or a pull arrived while the app was open) and never restarted by the OS.
 *
 * It holds a partial wake lock and a Wi-Fi lock while it runs.
 */
class TransferService : Service() {
  companion object {
    private const val TAG = "PingdostFiles"
    private const val CHANNEL = "file_transfers"
    private const val NOTIFICATION_ID = 0x5044_4654 // "PDFT"
    private const val EXTRA_TITLE = "title"
    private const val EXTRA_TEXT = "text"
    /** A safety net: a lock never outlives a forgotten transfer by more than this. */
    private const val LOCK_TIMEOUT_MS = 6 * 60 * 60 * 1000L

    /** Called when Android stopped the service at its daily limit. */
    @Volatile var onTimedOut: (() -> Unit)? = null

    fun start(context: Context, title: String, text: String) {
      val intent = Intent(context, TransferService::class.java)
        .putExtra(EXTRA_TITLE, title)
        .putExtra(EXTRA_TEXT, text)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
      else context.startService(intent)
    }

    /** A running service's text; does nothing when it is not running. */
    fun update(context: Context, title: String, text: String) {
      context.getSystemService(NotificationManager::class.java)
        ?.notify(NOTIFICATION_ID, notification(context, title, text))
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, TransferService::class.java))
    }

    private fun icon(context: Context): Int {
      val id = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
      return if (id != 0) id else context.applicationInfo.icon
    }

    private fun notification(context: Context, title: String, text: String): Notification {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.getSystemService(NotificationManager::class.java)?.createNotificationChannel(
          NotificationChannel(CHANNEL, "File transfers", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Files you send or receive directly"
            setShowBadge(false)
          },
        )
      }
      val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
        PendingIntent.getActivity(
          context,
          0,
          it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
          PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
      }
      val builder =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(context, CHANNEL)
        else @Suppress("DEPRECATION") Notification.Builder(context)
      return builder
        .setSmallIcon(icon(context))
        .setContentTitle(title)
        .setContentText(text)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setCategory(Notification.CATEGORY_PROGRESS)
        .apply { if (open != null) setContentIntent(open) }
        .build()
    }
  }

  private var wakeLock: PowerManager.WakeLock? = null
  private var wifiLock: WifiManager.WifiLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  private fun holdLocks() {
    try {
      if (wakeLock == null) {
        wakeLock =
          getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "pingdost:files")
            .apply {
              setReferenceCounted(false)
              acquire(LOCK_TIMEOUT_MS)
            }
      }
      if (wifiLock == null) {
        val mode =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) WifiManager.WIFI_MODE_FULL_LOW_LATENCY
          else @Suppress("DEPRECATION") WifiManager.WIFI_MODE_FULL_HIGH_PERF
        wifiLock =
          (applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
            .createWifiLock(mode, "pingdost:files")
            .apply {
              setReferenceCounted(false)
              acquire()
            }
      }
    } catch (error: RuntimeException) {
      Log.w(TAG, "transfer locks not held: ${error.javaClass.simpleName}")
    }
  }

  private fun releaseLocks() {
    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
    wifiLock?.let { if (it.isHeld) it.release() }
    wifiLock = null
  }

  override fun onDestroy() {
    releaseLocks()
    super.onDestroy()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val title = intent?.getStringExtra(EXTRA_TITLE) ?: "PingDost"
    val text = intent?.getStringExtra(EXTRA_TEXT) ?: ""
    val shown = notification(this, title, text)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(NOTIFICATION_ID, shown, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
      } else {
        startForeground(NOTIFICATION_ID, shown)
      }
      holdLocks()
    } catch (error: Exception) {
      // E.g. started while the app was not in the foreground, or the daily limit is used up:
      // the transfer goes on while the app stays open.
      Log.w(TAG, "transfer service not started: ${error.javaClass.simpleName}")
      stopSelf()
    }
    return START_NOT_STICKY
  }

  /** Android 15+: the `dataSync` time for today is used up. Stop at once (else the app crashes). */
  override fun onTimeout(startId: Int, fgsType: Int) {
    Log.w(TAG, "transfer service reached its daily limit")
    releaseLocks()
    stopSelf()
    onTimedOut?.invoke()
  }
}
