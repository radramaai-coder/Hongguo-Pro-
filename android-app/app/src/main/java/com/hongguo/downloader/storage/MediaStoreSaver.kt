package com.hongguo.downloader.storage

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

/**
 * Saves finished MP4 videos directly into /Movies/HongguoDownloader/<Drama Title>/001.mp4
 * using Android MediaStore so CapCut, Premiere, and Gallery detect them immediately.
 */
object MediaStoreSaver {

    private fun sanitizeFolderName(name: String): String {
        val clean = name.replace(Regex("[\\\\/:*?\"<>|\\r\\n]+"), "_").trim()
        return clean.ifBlank { "Hongguo_Drama" }.take(64)
    }

    suspend fun saveMp4ToMovies(
        context: Context,
        sourceFile: File,
        seriesTitle: String,
        episodeNumber: Int
    ): String = withContext(Dispatchers.IO) {
        val folder = sanitizeFolderName(seriesTitle)
        val fileName = "${episodeNumber.toString().padStart(3, '0')}.mp4"

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val relativePath = "${Environment.DIRECTORY_MOVIES}/HongguoDownloader/$folder"
            val values = ContentValues().apply {
                put(MediaStore.Video.Media.DISPLAY_NAME, fileName)
                put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                put(MediaStore.Video.Media.RELATIVE_PATH, relativePath)
                put(MediaStore.Video.Media.IS_PENDING, 1)
            }

            val resolver = context.contentResolver
            val uri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("មិនអាចបង្កើតឯកសារក្នុង Movies បានទេ")

            try {
                resolver.openOutputStream(uri)?.use { out ->
                    FileInputStream(sourceFile).use { input ->
                        input.copyTo(out, bufferSize = 128 * 1024)
                    }
                } ?: throw IllegalStateException("មិនអាចសរសេរទៅកាន់ Movies បានទេ")

                val doneValues = ContentValues().apply {
                    put(MediaStore.Video.Media.IS_PENDING, 0)
                }
                resolver.update(uri, doneValues, null, null)
                return@withContext "$relativePath/$fileName"
            } catch (err: Throwable) {
                resolver.delete(uri, null, null)
                throw err
            }
        } else {
            @Suppress("DEPRECATION")
            val moviesDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES)
            val targetDir = File(moviesDir, "HongguoDownloader/$folder").apply { mkdirs() }
            val dest = File(targetDir, fileName)
            FileInputStream(sourceFile).use { input ->
                FileOutputStream(dest).use { out ->
                    input.copyTo(out, bufferSize = 128 * 1024)
                }
            }
            return@withContext dest.absolutePath
        }
    }
}
