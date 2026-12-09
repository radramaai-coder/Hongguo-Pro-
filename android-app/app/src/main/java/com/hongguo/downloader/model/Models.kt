package com.hongguo.downloader.model

data class RecommendationSection(
    val id: String,
    val title: String,
    val items: List<DramaSummary>
)

data class DramaSummary(
    val id: String,
    val title: String,
    val description: String,
    val coverUrl: String,
    val episodeCount: Int,
    val rightText: String
)

data class DramaEpisode(
    val id: String,
    val number: Int,
    val title: String
)

data class DramaDetail(
    val id: String,
    val title: String,
    val description: String,
    val coverUrl: String,
    val episodeCount: Int,
    val maxDefinition: String,
    val episodes: List<DramaEpisode>
)

enum class TaskStatus {
    PENDING,
    DOWNLOADING,
    WAITING_CONVERT,
    CONVERTING,
    SAVING,
    COMPLETED,
    FAILED,
    CANCELLED
}

data class DownloadTask(
    val taskId: String,
    val seriesId: String,
    val seriesTitle: String,
    val episodeId: String,
    val episodeNumber: Int,
    val quality: String,
    val transcodeToH264: Boolean,
    val status: TaskStatus = TaskStatus.PENDING,
    val progress: Int = 0,
    val loadedBytes: Long = 0L,
    val totalBytes: Long = 0L,
    val speedMBps: Double = 0.0,
    val resolution: String = "",
    val savedDisplayPath: String = "",
    val error: String? = null
)

data class AppSettings(
    val backendUrl: String = DEFAULT_BACKEND_URL,
    val transcodeToH264: Boolean = true,
    val quality: String = "max",
    val parallelDownloads: Int = 3
) {
    companion object {
        const val DEFAULT_BACKEND_URL =
            "https://ais-pre-e4b5eylcax5ufpffkw7ax4-275727862627.asia-northeast1.run.app"
    }
}
