package com.hongguo.downloader.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.hongguo.downloader.MainActivity
import com.hongguo.downloader.model.TaskStatus
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

class DownloadForegroundService : Service() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var monitorJob: Job? = null

    override fun onCreate() {
        super.onCreate()
        createChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val initial = buildNotification("កំពុងដំណើរការទាញយក...", 0, 100)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                initial,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(NOTIFICATION_ID, initial)
        }

        monitorJob?.cancel()
        monitorJob = serviceScope.launch {
            DownloadQueueManager.tasks.collectLatest { tasks ->
                val active = tasks.filter {
                    it.status == TaskStatus.PENDING ||
                        it.status == TaskStatus.DOWNLOADING ||
                        it.status == TaskStatus.WAITING_CONVERT ||
                        it.status == TaskStatus.CONVERTING ||
                        it.status == TaskStatus.SAVING
                }
                val completed = tasks.count { it.status == TaskStatus.COMPLETED }

                if (active.isEmpty()) {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                    return@collectLatest
                }

                val current = active.firstOrNull {
                    it.status == TaskStatus.CONVERTING || it.status == TaskStatus.DOWNLOADING
                } ?: active.first()

                val statusText = when (current.status) {
                    TaskStatus.CONVERTING -> "បំប្លែង GPU H.264 · ភាគ ${current.episodeNumber} (${current.progress}%)"
                    TaskStatus.WAITING_CONVERT -> "រង់ចាំបំប្លែង · ភាគ ${current.episodeNumber}"
                    TaskStatus.SAVING -> "រក្សាទុកចូល Movies · ភាគ ${current.episodeNumber}"
                    else -> "កំពុងទាញយក · ភាគ ${current.episodeNumber} (${current.progress}%)"
                }

                val title = "$statusText · រួចរាល់ $completed/${tasks.size}"
                val mgr = getSystemService(NotificationManager::class.java)
                mgr.notify(NOTIFICATION_ID, buildNotification(title, current.progress, 100))
            }
        }

        return START_NOT_STICKY
    }

    override fun onDestroy() {
        serviceScope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun createChannel() {
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Hongguo Downloads",
            NotificationManager.IMPORTANCE_LOW
        )
        val mgr = getSystemService(NotificationManager::class.java)
        mgr.createNotificationChannel(channel)
    }

    private fun buildNotification(text: String, progress: Int, max: Int): Notification {
        val openIntent = Intent(this, MainActivity::class.java)
        val pending = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("Hongguo Downloader Pro")
            .setContentText(text)
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .setProgress(max, progress, progress == 0)
            .setContentIntent(pending)
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "hongguo_download_channel"
        private const val NOTIFICATION_ID = 4201
    }
}
