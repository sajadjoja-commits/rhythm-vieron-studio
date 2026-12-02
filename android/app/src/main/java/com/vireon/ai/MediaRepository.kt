package com.vireon.ai

import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Size
import android.webkit.MimeTypeMap
import androidx.core.content.ContextCompat
import java.io.File
import java.text.DateFormat
import java.util.Date
import java.util.Locale

enum class MediaKind { VIDEO, IMAGE, AUDIO;

    companion object {

        fun from(value: String?): MediaKind? = when (value?.trim()?.lowercase()) {
            null, "", "all" -> null
            "video", "videos" -> VIDEO
            "image", "images" -> IMAGE
            "audio", "sounds", "music" -> AUDIO
            else -> VIDEO
        }
    }
}

data class MediaEntry(
    val id: Long,
    val uri: Uri,
    val name: String,
    val mime: String,
    val kind: MediaKind,
    val durationMs: Long,
    val sizeBytes: Long,
    val dateAdded: Long,
    val width: Int,
    val height: Int,
    val subtitle: String = ""
)

/**
 * Read-only MediaStore access plus a real import path.
 *
 * The library is a browser: it never pretends to edit or delete the user's
 * files. Import copies the picked document into the app's external Vireon
 * folder and asks the media scanner to publish it, so the editor's own picker
 * can use it afterwards.
 */
object MediaRepository {

    fun requiredPermissions(): Array<String> = if (Build.VERSION.SDK_INT >= 33) {
        arrayOf(
            android.Manifest.permission.READ_MEDIA_VIDEO,
            android.Manifest.permission.READ_MEDIA_IMAGES,
            android.Manifest.permission.READ_MEDIA_AUDIO
        )
    } else {
        arrayOf(android.Manifest.permission.READ_EXTERNAL_STORAGE)
    }

    fun hasPermission(context: Context): Boolean =
        requiredPermissions().all {
            ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
        }

    fun query(context: Context, kind: MediaKind?, limit: Int = 200): List<MediaEntry> {
        if (!hasPermission(context)) return emptyList()
        val kinds = if (kind == null) listOf(MediaKind.VIDEO, MediaKind.IMAGE, MediaKind.AUDIO) else listOf(kind)
        val result = mutableListOf<MediaEntry>()
        for (item in kinds) {
            result.addAll(queryKind(context, item, limit))
        }
        return result.sortedByDescending { it.dateAdded }.take(limit)
    }

    private fun queryKind(context: Context, kind: MediaKind, limit: Int): List<MediaEntry> {
        val collection = when (kind) {
            MediaKind.VIDEO -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
            MediaKind.IMAGE -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            MediaKind.AUDIO -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
        }
        val projection = when (kind) {
            MediaKind.VIDEO -> arrayOf(
                MediaStore.Video.Media._ID,
                MediaStore.Video.Media.DISPLAY_NAME,
                MediaStore.Video.Media.MIME_TYPE,
                MediaStore.Video.Media.DURATION,
                MediaStore.Video.Media.SIZE,
                MediaStore.Video.Media.DATE_ADDED,
                MediaStore.Video.Media.WIDTH,
                MediaStore.Video.Media.HEIGHT
            )
            MediaKind.IMAGE -> arrayOf(
                MediaStore.Images.Media._ID,
                MediaStore.Images.Media.DISPLAY_NAME,
                MediaStore.Images.Media.MIME_TYPE,
                MediaStore.Images.Media.SIZE,
                MediaStore.Images.Media.DATE_ADDED,
                MediaStore.Images.Media.WIDTH,
                MediaStore.Images.Media.HEIGHT
            )
            MediaKind.AUDIO -> arrayOf(
                MediaStore.Audio.Media._ID,
                MediaStore.Audio.Media.DISPLAY_NAME,
                MediaStore.Audio.Media.MIME_TYPE,
                MediaStore.Audio.Media.DURATION,
                MediaStore.Audio.Media.SIZE,
                MediaStore.Audio.Media.DATE_ADDED,
                MediaStore.Audio.Media.ARTIST
            )
        }
        val selection = if (Build.VERSION.SDK_INT >= 29) {
            "${MediaStore.MediaColumns.IS_PENDING}=0"
        } else {
            null
        }
        val order = "${MediaStore.MediaColumns.DATE_ADDED} DESC"
        val items = mutableListOf<MediaEntry>()
        try {
            context.contentResolver.query(collection, projection, selection, null, order)?.use { cursor ->
                val idCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
                val nameCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME)
                val mimeCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.MIME_TYPE)
                val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
                val dateCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_ADDED)
                val durationCol = cursor.getColumnIndex(MediaStore.Video.Media.DURATION)
                val widthCol = cursor.getColumnIndex(MediaStore.MediaColumns.WIDTH)
                val heightCol = cursor.getColumnIndex(MediaStore.MediaColumns.HEIGHT)
                val artistCol = cursor.getColumnIndex(MediaStore.Audio.Media.ARTIST)
                while (cursor.moveToNext() && items.size < limit) {
                    val id = cursor.getLong(idCol)
                    val uri = ContentUris.withAppendedId(collection, id)
                    items.add(
                        MediaEntry(
                            id = id,
                            uri = uri,
                            name = cursor.getString(nameCol) ?: "Untitled",
                            mime = cursor.getString(mimeCol) ?: "",
                            kind = kind,
                            durationMs = if (durationCol >= 0) cursor.getLong(durationCol) else 0L,
                            sizeBytes = cursor.getLong(sizeCol),
                            dateAdded = cursor.getLong(dateCol) * 1000L,
                            width = if (widthCol >= 0) cursor.getInt(widthCol) else 0,
                            height = if (heightCol >= 0) cursor.getInt(heightCol) else 0,
                            subtitle = if (artistCol >= 0) cursor.getString(artistCol).orEmpty() else ""
                        )
                    )
                }
            }
        } catch (_: Exception) {
            // A revoked permission or a vendor MediaStore quirk returns an
            // empty list instead of crashing the screen.
        }
        return items
    }

    fun loadThumbnail(context: Context, entry: MediaEntry, sizePx: Int = 320): Bitmap? {
        if (entry.kind == MediaKind.AUDIO) return null
        return try {
            if (Build.VERSION.SDK_INT >= 29) {
                context.contentResolver.loadThumbnail(entry.uri, Size(sizePx, sizePx), null)
            } else {
                @Suppress("DEPRECATION")
                when (entry.kind) {
                    MediaKind.VIDEO -> MediaStore.Video.Thumbnails.getThumbnail(
                        context.contentResolver,
                        entry.id,
                        MediaStore.Video.Thumbnails.MINI_KIND,
                        null
                    )
                    MediaKind.IMAGE -> MediaStore.Images.Thumbnails.getThumbnail(
                        context.contentResolver,
                        entry.id,
                        MediaStore.Images.Thumbnails.MINI_KIND,
                        null
                    )
                    MediaKind.AUDIO -> null
                }
            }
        } catch (_: Exception) {
            null
        }
    }

    fun videoMetadata(context: Context, entry: MediaEntry): Triple<Int, Int, Long>? {
        if (entry.kind != MediaKind.VIDEO) return null
        return try {
            val retriever = MediaMetadataRetriever()
            try {
                retriever.setDataSource(context, entry.uri)
                val width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
                val height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
                val duration = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
                Triple(width, height, duration)
            } finally {
                retriever.release()
            }
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Copy a document picked through SAF into the app's Vireon folder and
     * publish it to MediaStore. Returns the new file URI only after the copy
     * really succeeded.
     */
    fun importDocument(context: Context, uri: Uri): Uri? {
        val resolver = context.contentResolver
        val mime = resolver.getType(uri) ?: "application/octet-stream"
        val kind = when {
            mime.startsWith("video/") -> MediaKind.VIDEO
            mime.startsWith("image/") -> MediaKind.IMAGE
            mime.startsWith("audio/") -> MediaKind.AUDIO
            else -> return null
        }
        val baseDir = when (kind) {
            MediaKind.VIDEO -> context.getExternalFilesDir(Environment.DIRECTORY_MOVIES)
            MediaKind.IMAGE -> context.getExternalFilesDir(Environment.DIRECTORY_PICTURES)
            MediaKind.AUDIO -> context.getExternalFilesDir(Environment.DIRECTORY_MUSIC)
        } ?: context.filesDir
        val targetDir = File(baseDir, "Vireon").apply { mkdirs() }
        val extension = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
            ?: if (kind == MediaKind.VIDEO) "mp4" else if (kind == MediaKind.IMAGE) "jpg" else "m4a"
        val displayName = queryDisplayName(context, uri)
            ?.substringBeforeLast('.', "")
            ?.replace(Regex("[^A-Za-z0-9._-]"), "_")
            ?.take(60)
            ?.ifBlank { "vireon_${System.currentTimeMillis()}" }
            ?: "vireon_${System.currentTimeMillis()}"
        var target = File(targetDir, "$displayName.$extension")
        var index = 1
        while (target.exists()) {
            target = File(targetDir, "${displayName}_$index.$extension")
            index++
        }
        return try {
            resolver.openInputStream(uri)?.use { input ->
                target.outputStream().use { output -> input.copyTo(output) }
            } ?: return null
            if (target.length() <= 0) {
                target.delete()
                return null
            }
            android.media.MediaScannerConnection.scanFile(
                context,
                arrayOf(target.absolutePath),
                arrayOf(mime),
                null
            )
            Uri.fromFile(target)
        } catch (_: Exception) {
            target.delete()
            null
        }
    }

    private fun queryDisplayName(context: Context, uri: Uri): String? = try {
        context.contentResolver.query(
            uri,
            arrayOf(MediaStore.MediaColumns.DISPLAY_NAME),
            null,
            null,
            null
        )?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0) else null
        }
    } catch (_: Exception) {
        null
    }
}

object Format {
    fun bytes(value: Long): String {
        if (value <= 0) return "—"
        val units = arrayOf("B", "KB", "MB", "GB", "TB")
        var amount = value.toDouble()
        var unit = 0
        while (amount >= 1024.0 && unit < units.lastIndex) {
            amount /= 1024.0
            unit++
        }
        return String.format(Locale.US, if (unit == 0) "%.0f %s" else "%.1f %s", amount, units[unit])
    }

    fun duration(seconds: Double): String {
        val total = seconds.takeIf { it.isFinite() && it > 0 }?.toLong() ?: 0L
        val hours = total / 3600
        val minutes = (total % 3600) / 60
        val secs = total % 60
        return if (hours > 0) {
            String.format(Locale.US, "%d:%02d:%02d", hours, minutes, secs)
        } else {
            String.format(Locale.US, "%d:%02d", minutes, secs)
        }
    }

    fun durationMs(ms: Long): String = duration(ms / 1000.0)

    fun date(epochMs: Long): String = try {
        DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(epochMs))
    } catch (_: Exception) {
        "—"
    }

    fun resolution(width: Int, height: Int): String =
        if (width > 0 && height > 0) "$width × $height" else "—"
}
