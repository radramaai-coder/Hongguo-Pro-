package com.hongguo.downloader.network

import com.hongguo.downloader.model.DramaDetail
import com.hongguo.downloader.model.DramaEpisode
import com.hongguo.downloader.model.DramaSummary
import com.hongguo.downloader.model.RecommendationSection
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import kotlin.coroutines.coroutineContext

data class DownloadedRawEpisode(
    val file: File,
    val definition: String,
    val resolution: String,
    val codec: String,
    val totalBytes: Long
)

class HongguoApiClient {

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    private fun normalizeBase(baseUrl: String): String =
        baseUrl.trim().trimEnd('/')

    private fun resolveAbsoluteUrl(baseUrl: String, maybeRelative: String): String {
        if (maybeRelative.isBlank()) return ""
        if (maybeRelative.startsWith("http://") || maybeRelative.startsWith("https://")) {
            return maybeRelative
        }
        return normalizeBase(baseUrl) + if (maybeRelative.startsWith("/")) maybeRelative else "/$maybeRelative"
    }

    suspend fun getRecommendations(baseUrl: String, forceRefresh: Boolean = false): List<RecommendationSection> =
        withContext(Dispatchers.IO) {
            val base = normalizeBase(baseUrl)
            val url = "$base/api/hongguo/recommendations${if (forceRefresh) "?refresh=1" else ""}"
            val req = Request.Builder().url(url).get().build()
            client.newCall(req).execute().use { res ->
                val body = res.body?.string().orEmpty()
                if (!res.isSuccessful) {
                    throw IllegalStateException("HTTP ${res.code}: មិនអាចទាញយករឿងណែនាំបានទេ")
                }
                val root = JSONObject(body)
                val arr = root.optJSONArray("sections") ?: return@withContext emptyList()
                val sections = mutableListOf<RecommendationSection>()
                for (i in 0 until arr.length()) {
                    val secObj = arr.optJSONObject(i) ?: continue
                    val itemsArr = secObj.optJSONArray("items") ?: continue
                    val items = mutableListOf<DramaSummary>()
                    for (j in 0 until itemsArr.length()) {
                        val it = itemsArr.optJSONObject(j) ?: continue
                        val id = it.optString("id")
                        val title = it.optString("title")
                        if (id.isNotBlank() && title.isNotBlank()) {
                            items.add(
                                DramaSummary(
                                    id = id,
                                    title = title,
                                    description = it.optString("description"),
                                    coverUrl = resolveAbsoluteUrl(base, it.optString("coverUrl")),
                                    episodeCount = it.optInt("episodeCount", 0),
                                    rightText = it.optString("rightText")
                                )
                            )
                        }
                    }
                    if (items.isNotEmpty()) {
                        sections.add(
                            RecommendationSection(
                                id = secObj.optString("id", "sec_$i"),
                                title = secObj.optString("title", "Trending"),
                                items = items
                            )
                        )
                    }
                }
                sections
            }
        }

    suspend fun resolveDrama(baseUrl: String, input: String): DramaDetail =
        withContext(Dispatchers.IO) {
            val base = normalizeBase(baseUrl)
            val payload = JSONObject().put("input", input.trim()).toString()
            val req = Request.Builder()
                .url("$base/api/hongguo/resolve")
                .post(payload.toRequestBody(jsonMediaType))
                .build()

            client.newCall(req).execute().use { res ->
                val body = res.body?.string().orEmpty()
                val root = runCatching { JSONObject(body) }.getOrNull()
                if (!res.isSuccessful) {
                    val msg = root?.optString("error").takeUnless { it.isNullOrBlank() }
                        ?: "មិនអាចឆែករឿងនេះបានទេ (HTTP ${res.code})"
                    throw IllegalStateException(msg)
                }
                val d = root?.optJSONObject("drama")
                    ?: throw IllegalStateException("ទិន្នន័យរឿងមិនត្រឹមត្រូវ")
                val epsArr = d.optJSONArray("episodes")
                val episodes = mutableListOf<DramaEpisode>()
                if (epsArr != null) {
                    for (i in 0 until epsArr.length()) {
                        val ep = epsArr.optJSONObject(i) ?: continue
                        episodes.add(
                            DramaEpisode(
                                id = ep.optString("id"),
                                number = ep.optInt("number", i + 1),
                                title = ep.optString("title", "ភាគទី ${i + 1}")
                            )
                        )
                    }
                }
                DramaDetail(
                    id = d.optString("id"),
                    title = d.optString("title"),
                    description = d.optString("description"),
                    coverUrl = resolveAbsoluteUrl(base, d.optString("coverUrl")),
                    episodeCount = d.optInt("episodeCount", episodes.size),
                    maxDefinition = d.optString("maxDefinition", "1080p"),
                    episodes = episodes
                )
            }
        }

    /**
     * Downloads the decrypted original MP4 directly to disk using single-shot fast-original,
     * automatically falling back to chunked Range prepare for episodes > 26 MB.
     */
    suspend fun downloadDecryptedOriginal(
        baseUrl: String,
        episodeId: String,
        quality: String,
        destFile: File,
        onProgress: (loadedBytes: Long, totalBytes: Long, speedMBps: Double, resolution: String) -> Unit
    ): DownloadedRawEpisode = withContext(Dispatchers.IO) {
        val base = normalizeBase(baseUrl)
        val encId = URLEncoder.encode(episodeId, "UTF-8")
        val encQuality = URLEncoder.encode(quality, "UTF-8")
        val fastUrl = "$base/api/hongguo/episodes/fast-original?episodeId=$encId&quality=$encQuality&threads=auto"

        val fastReq = Request.Builder().url(fastUrl).get().build()
        val fastResult = runCatching {
            client.newCall(fastReq).execute().use { res ->
                if (res.code == 202 || !res.isSuccessful) {
                    return@use null
                }
                val contentType = res.header("Content-Type").orEmpty().lowercase()
                if (!contentType.contains("video/mp4") && !contentType.contains("octet-stream")) {
                    return@use null
                }
                val totalBytes = res.header("Content-Length")?.toLongOrNull() ?: 0L
                val definition = res.header("X-Video-Definition").orEmpty().ifBlank { quality }
                val resolution = res.header("X-Video-Resolution").orEmpty()
                val codec = res.header("X-Video-Codec").orEmpty().ifBlank { "hevc" }
                val inputStream = res.body?.byteStream() ?: return@use null

                val startedAt = System.currentTimeMillis()
                var received = 0L
                var lastTick = 0L
                val buffer = ByteArray(64 * 1024)

                FileOutputStream(destFile).use { out ->
                    while (true) {
                        if (!coroutineContext.isActive) {
                            throw kotlinx.coroutines.CancellationException("Cancelled")
                        }
                        val read = inputStream.read(buffer)
                        if (read == -1) break
                        out.write(buffer, 0, read)
                        received += read
                        val now = System.currentTimeMillis()
                        if (now - lastTick >= 150L) {
                            lastTick = now
                            val elapsedSec = maxOf(0.08, (now - startedAt) / 1000.0)
                            val mbps = (received / (1024.0 * 1024.0)) / elapsedSec
                            onProgress(received, maxOf(totalBytes, received), mbps, resolution)
                        }
                    }
                }
                val elapsedSec = maxOf(0.08, (System.currentTimeMillis() - startedAt) / 1000.0)
                val mbps = (received / (1024.0 * 1024.0)) / elapsedSec
                onProgress(received, received, mbps, resolution)

                DownloadedRawEpisode(
                    file = destFile,
                    definition = definition,
                    resolution = resolution,
                    codec = codec,
                    totalBytes = received
                )
            }
        }.getOrNull()

        if (fastResult != null) {
            return@withContext fastResult
        }

        // Fallback: async prepare + 6 MiB Range chunks (immune to 32 MiB proxy caps)
        downloadViaPrepareJob(base, episodeId, quality, destFile, onProgress)
    }

    private suspend fun downloadViaPrepareJob(
        base: String,
        episodeId: String,
        quality: String,
        destFile: File,
        onProgress: (loadedBytes: Long, totalBytes: Long, speedMBps: Double, resolution: String) -> Unit
    ): DownloadedRawEpisode {
        val payload = JSONObject()
            .put("episodeId", episodeId)
            .put("quality", quality)
            .put("codec", "original")
            .put("threads", "auto")
            .toString()

        val startReq = Request.Builder()
            .url("$base/api/hongguo/episodes/prepare")
            .post(payload.toRequestBody(jsonMediaType))
            .build()

        var jobId = ""
        var jobJson: JSONObject = client.newCall(startReq).execute().use { res ->
            val body = res.body?.string().orEmpty()
            if (!res.isSuccessful) {
                throw IllegalStateException("មិនអាចរៀបចំវីដេអូបានទេ (HTTP ${res.code})")
            }
            JSONObject(body).getJSONObject("job")
        }
        jobId = jobJson.getString("jobId")

        try {
            while (true) {
                if (!coroutineContext.isActive) {
                    throw kotlinx.coroutines.CancellationException("Cancelled")
                }
                val status = jobJson.optString("status")
                if (status == "ready") break
                if (status == "error" || status == "cancelled") {
                    throw IllegalStateException(jobJson.optString("error", "ការរៀបចំវីដេអូបរាជ័យ"))
                }
                delay(400)
                val pollReq = Request.Builder()
                    .url("$base/api/hongguo/episodes/prepare/$jobId")
                    .get()
                    .build()
                client.newCall(pollReq).execute().use { res ->
                    if (res.isSuccessful) {
                        jobJson = JSONObject(res.body?.string().orEmpty()).getJSONObject("job")
                    }
                }
            }

            val totalBytes = jobJson.optLong("totalBytes", 0L)
            val definition = jobJson.optString("definition", quality)
            val resolution = jobJson.optString("resolution", "")
            val codec = jobJson.optString("resolvedCodec", "hevc")
            val chunkSize = 6L * 1024L * 1024L
            val startedAt = System.currentTimeMillis()
            var received = 0L

            FileOutputStream(destFile).use { out ->
                var offset = 0L
                while (offset < totalBytes) {
                    if (!coroutineContext.isActive) {
                        throw kotlinx.coroutines.CancellationException("Cancelled")
                    }
                    val end = minOf(totalBytes - 1, offset + chunkSize - 1)
                    val chunkReq = Request.Builder()
                        .url("$base/api/hongguo/episodes/prepare/$jobId/file")
                        .header("Range", "bytes=$offset-$end")
                        .get()
                        .build()
                    client.newCall(chunkReq).execute().use { res ->
                        if (!res.isSuccessful && res.code != 206) {
                            throw IllegalStateException("ទាញផ្នែកវីដេអូបរាជ័យ (HTTP ${res.code})")
                        }
                        val bytes = res.body?.bytes()
                            ?: throw IllegalStateException("ទិន្នន័យទទេ")
                        out.write(bytes)
                        received += bytes.size
                        offset += bytes.size
                        val elapsedSec = maxOf(0.08, (System.currentTimeMillis() - startedAt) / 1000.0)
                        val mbps = (received / (1024.0 * 1024.0)) / elapsedSec
                        onProgress(received, totalBytes, mbps, resolution)
                    }
                }
            }

            return DownloadedRawEpisode(
                file = destFile,
                definition = definition,
                resolution = resolution,
                codec = codec,
                totalBytes = received
            )
        } finally {
            if (jobId.isNotBlank()) {
                runCatching {
                    val delReq = Request.Builder()
                        .url("$base/api/hongguo/episodes/prepare/$jobId")
                        .delete()
                        .build()
                    client.newCall(delReq).execute().close()
                }
            }
        }
    }
}
