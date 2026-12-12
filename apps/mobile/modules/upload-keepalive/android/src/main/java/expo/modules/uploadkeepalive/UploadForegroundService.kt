package expo.modules.uploadkeepalive

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/**
 * The upload foreground service (TESTING.md §8.4, A17): an ongoing notification while the
 * upload queue works, so Android does not freeze the process mid-transfer. The queue itself
 * stays durable in SQLite (`data/sqliteUploadQueue.ts`); this service only buys liveness.
 * Declared in the app manifest by `plugins/withUploadForegroundService.js` (config plugin),
 * typed `dataSync`, never exported.
 */
class UploadForegroundService : Service() {

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelf()
      return START_NOT_STICKY
    }
    val label = intent?.getStringExtra(EXTRA_LABEL) ?: "Uploading"
    val notification = buildNotification(label)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
    return START_STICKY
  }

  private fun buildNotification(label: String): Notification {
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_ID, "Uploads", NotificationManager.IMPORTANCE_LOW),
    )
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle("BerryDisco")
      .setContentText(label)
      .setSmallIcon(android.R.drawable.stat_sys_upload_done)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .build()
  }

  companion object {
    const val CHANNEL_ID = "berrydisco-uploads"
    const val NOTIFICATION_ID = 4201
    const val ACTION_STOP = "expo.modules.uploadkeepalive.STOP"
    const val EXTRA_LABEL = "label"

    fun startIntent(context: Context, label: String): Intent =
      Intent(context, UploadForegroundService::class.java)
        .setAction(Intent.ACTION_RUN)
        .putExtra(EXTRA_LABEL, label)

    fun stopIntent(context: Context): Intent =
      Intent(context, UploadForegroundService::class.java).setAction(ACTION_STOP)
  }
}
