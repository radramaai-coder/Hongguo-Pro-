package com.hongguo.downloader.service

import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import com.hongguo.downloader.model.AppSettings
import com.hongguo.downloader.model.DramaDetail
import com.hongguo.downloader.model.DramaEpisode
import com.hongguo.downloader.model.DownloadTask
import com.hongguo.downloader.model.TaskStatus
import com.hongguo.downloader.network.HongguoApiClient
import com.hongguo.downloader.storage.MediaStoreSaver
import com.hongguo.downloader.transcoder.HardwareH264Transcoder
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Parallel download + serialized Hardware GPU H.264 conversion queue.
 * Downloads up to N episodes simultaneously while Hardware Media3 Transformer
 * encodes completed downloads back-to-back with zero idle wait.
 */
object DownloadQueueManager {

    private const val PREFS_NAME = "hongguo_pro_prefs"

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val apiClient = HongguoApiClient()
    private val gpuMutex = Mutex()
    private val activeJobs = ConcurrentHashMap<String, Job>()

    private val _tasks = MutableStateFlow<List<DownloadTask>>(emptyList())
    val tasks: StateFlow<List<DownloadTask>> = _tasks.asStateFlow()

    private val _settings = MutableStateFlow(AppSettings())
    val settings: StateFlow<AppSettings> = _settings.asStateFlow()

    @Volatile
    private var downloadSemaphore = Semaphore(3)

    @Volatile
    private var appContext: Context? = null

    fun init(context: Context) {
        if (appContext != null) return
        val ctx = context.applicationContext
        appContext = ctx
        val prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val loaded = AppSettings(
            backendUrl = prefs.getString("backend_url", AppSettings.DEFAULT_BACKEND_URL)
                ?: AppSettings.DEFAULT_BACKEND_URL,
            transcodeToH264 = prefs.getBoolean("transcode_h264", true),
            quality = prefs.getString("quality", "max") ?: "max",
            parallelDownloads = prefs.getInt("parallel_downloads", 3).coerceIn(1, 4)
        )
        _settings.value = loaded
        downloadSemaphore = Semaphore(loaded.parallelDownloads)
    }

    fun updateSettings(newSettings: AppSettings) {
        val normalized = newSettings.copy(
            backendUrl = newSettings.backendUrl.trim().ifBlank { AppSettings.DEFAULT_BACKEND_URL },
            parallelDownloads = newSettings.parallelDownloads.coerceIn(1, 4)
        )
        _settings.value = normalized
        downloadSemaphore = Semaphore(normalized.parallelDownloads)
        appContext?.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)?.edit()?.apply {
            putString("backend_url", normalized.backendUrl)
            putBoolean("transcode_h264", normalized.transcodeToH264)
            putString("quality", normalized.quality)
            putInt("parallel_downloads", normalized.parallelDownloads)
            apply()
        }
    }

    fun enqueueEpisodes(context: Context, drama: DramaDetail, episodes: List<DramaEpisode>) {
        init(context)
        val currentSettings = _settings.value
        val sorted = episodes.sortedBy { it.number }
        val newTasks = sorted.map { ep ->
            DownloadTask(
                taskId = UUID.randomUUID().toString(),
                seriesId = drama.id,
                seriesTitle = drama.title,
                episodeId = ep.id,
                episodeNumber = ep.number,
                quality = currentSettings.quality,
                transcodeToH264 = currentSettings.transcodeToH264,
                status = TaskStatus.PENDING
            )
        }

        _tasks.update { it + newTasks }

        // Start foreground service to keep downloads alive in background
        val intent = Intent(context.applicationContext, DownloadForegroundService::class.java)
        ContextCompat.startForegroundService(context.applicationContext, intent)

        newTasks.forEach { task ->
            launchTask(task)
        }
    }

    fun cancelTask(taskId: String) {
        activeJobs.remove(taskId)?.cancel()
        updateTask(taskId) { it.copy(status = TaskStatus.CANCELLED, speedMBps = 0.0) }
    }

    fun retryTask(context: Context, taskId: String) {
        init(context)
        val existing = _tasks.value.find { it.taskId == taskId } ?: return
        val reset = existing.copy(
            status = TaskStatus.PENDING,
            progress = 0,
            loadedBytes = 0L,
            totalBytes = 0L,
            speedMBps = 0.0,
            error = null
        )
        updateTask(taskId) { reset }
        val intent = Intent(context.applicationContext, DownloadForegroundService::class.java)
        ContextCompat.startForegroundService(context.applicationContext, intent)
        launchTask(reset)
    }

    fun clearFinished() {
        _tasks.update { list ->
            list.filter {
                it.status == TaskStatus.PENDING ||
                    it.status == TaskStatus.DOWNLOADING ||
                    it.status == TaskStatus.WAITING_CONVERT ||
                    it.status == TaskStatus.CONVERTING ||
                    it.status == TaskStatus.SAVING
            }
        }
    }

    fun clearCache(context: Context): Long {
        val dir = File(context.cacheDir, "hongguo_tmp")
        var freed = 0L
        if (dir.exists()) {
            dir.listFiles()?.forEach { file ->
                freed += file.length()
                file.delete()
            }
        }
        return freed
    }

    private fun launchTask(task: DownloadTask) {
        val ctx = appContext ?: return
        val job = scope.launch {
            val tmpDir = File(ctx.cacheDir, "hongguo_tmp").apply { mkdirs() }
            val rawFile = File(tmpDir, "raw_${task.taskId}.mp4")
            val h264File = File(tmpDir, "h264_${task.taskId}.mp4")
            try {
                // Stage 1: Parallel network download (up to N episodes at once)
                val downloaded = downloadSemaphore.withPermit {
                    updateTask(task.taskId) {
                        it.copy(status = TaskStatus.DOWNLOADING, progress = 2, error = null)
                    }
                    apiClient.downloadDecryptedOriginal(
                        baseUrl = _settings.value.backendUrl,
                        episodeId = task.episodeId,
                        quality = task.quality,
                        destFile = rawFile
                    ) { loaded, total, mbps, res ->
                        val dlPct = if (total > 0L) ((loaded * 100L) / total).toInt().coerceIn(1, 100) else 50
                        updateTask(task.taskId) {
                            it.copy(
                                status = TaskStatus.DOWNLOADING,
                                progress = if (task.transcodeToH264) (dlPct * 0.45).toInt() else dlPct,
                                loadedBytes = loaded,
                                totalBytes = total,
                                speedMBps = mbps,
                                resolution = res.ifBlank { it.resolution }
                            )
                        }
                    }
                }

                // Stage 2: Serialized Hardware GPU H.264 Media3 Transformer (zero CPU stall!)
                val alreadyH264 = downloaded.codec.lowercase().let { it.contains("264") || it.contains("avc") }
                val fileToSave: File = if (task.transcodeToH264 && !alreadyH264) {
                    updateTask(task.taskId) {
                        it.copy(
                            status = TaskStatus.WAITING_CONVERT,
                            progress = 45,
                            speedMBps = 0.0,
                            loadedBytes = downloaded.totalBytes,
                            totalBytes = downloaded.totalBytes,
                            resolution = downloaded.resolution.ifBlank { it.resolution }
                        )
                    }

                    gpuMutex.withLock {
                        updateTask(task.taskId) {
                            it.copy(status = TaskStatus.CONVERTING, progress = 46)
                        }
                        val transcoder = HardwareH264Transcoder(ctx)
                        transcoder.transcodeToH264(rawFile, h264File) { pct ->
                            updateTask(task.taskId) {
                                it.copy(
                                    status = TaskStatus.CONVERTING,
                                    progress = 46 + ((pct * 52) / 100)
                                )
                            }
                        }
                    }
                } else {
                    rawFile
                }

                // Stage 3: Save directly to /Movies/HongguoDownloader/<Drama>/001.mp4 via MediaStore
                updateTask(task.taskId) {
                    it.copy(status = TaskStatus.SAVING, progress = 98)
                }
                val savedPath = MediaStoreSaver.saveMp4ToMovies(
                    context = ctx,
                    sourceFile = fileToSave,
                    seriesTitle = task.seriesTitle,
                    episodeNumber = task.episodeNumber
                )
                val finalSize = fileToSave.length()

                updateTask(task.taskId) {
                    it.copy(
                        status = TaskStatus.COMPLETED,
                        progress = 100,
                        loadedBytes = finalSize,
                        totalBytes = finalSize,
                        speedMBps = 0.0,
                        savedDisplayPath = savedPath
                    )
                }
            } catch (_: CancellationException) {
                updateTask(task.taskId) {
                    it.copy(status = TaskStatus.CANCELLED, speedMBps = 0.0)
                }
            } catch (err: Throwable) {
                updateTask(task.taskId) {
                    it.copy(
                        status = TaskStatus.FAILED,
                        speedMBps = 0.0,
                        error = err.message ?: "ការទាញយកបរាជ័យ"
                    )
                }
            } finally {
                activeJobs.remove(task.taskId)
                rawFile.delete()
                h264File.delete()
            }
        }
        activeJobs[task.taskId] = job
    }

    private fun updateTask(taskId: String, transform: (DownloadTask) -> DownloadTask) {
        _tasks.update { list ->
            list.map { if (it.taskId == taskId) transform(it) else it }
        }
    }
}
