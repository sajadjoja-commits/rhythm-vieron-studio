package com.vireon.ai

import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.StatFs
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.OpenableColumns
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.nio.ByteBuffer
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong

private const val UPDATE_NOTIFICATIONS_REQUEST_CODE = 4107

/**
 * VireonBridge
 * ============
 *
 * Single JavaScript <-> Kotlin bridge used by the bundled web application.
 *
 * Protocol
 * --------
 *  JS  -> Kotlin : window.VireonNative.postMessage('{"id":1,"plugin":"VireonMedia","method":"writeChunk","args":{...}}')
 *  Kotlin -> JS  : window.__vireonBridge.resolve(id, ok, '<json>')
 *  Events        : window.__vireonBridge.event('appUrlOpen', '{"url":"..."}')
 *
 * Large binaries are streamed chunk by chunk (2 MB per message) directly into
 * MediaStore. A whole video is never serialised as a single Base64 string.
 */
class VireonBridge(
    private val context: Context,
    private val activity: Activity,
    private val webViewProvider: () -> WebView?,
    /**
     * Origin of Capacitor's local web server, for example `https://localhost`.
     * Capacitor serves arbitrary app files through `/_capacitor_file_<abs>`,
     * which is the only way a WebView on a secure origin can render a file the
     * app just wrote. The old shell used a custom asset host here.
     */
    private val assetBase: String = "https://localhost"
) {

    private val executor = Executors.newCachedThreadPool()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val sessions = ConcurrentHashMap<String, SaveSession>()
    private val requestIds = AtomicLong(0)
    private val operations = OperationRegistry { payload ->
        evaluateJs(
            "window.__vireonBridge && window.__vireonBridge.event('operationProgress', " +
                JSONObject.quote(payload.toString()) + ");"
        )
    }

    private val mediaDir: File = File(context.filesDir, "media").apply { mkdirs() }
    private val thumbDir: File = File(context.cacheDir, "vireon-thumbs").apply { mkdirs() }
    private val exportCacheDir: File = File(context.cacheDir, "vireon-exports").apply { mkdirs() }
    private val projectsDir: File = File(context.filesDir, "projects").apply { mkdirs() }
    private val projectIndex = ProjectIndexStore(File(projectsDir, "index.json"))
    private val updates = ApkUpdateManager(context, operations)

    /** Native MediaPipe vision runtime; see NativeVision.kt. */
    private val vision = NativeVisionEngine(context, operations)

    /** Set by MainActivity so the picker UI lives in the Activity, not the bridge. */
    var onOpenMediaPicker: ((type: String, multiple: Boolean, requestId: Long) -> Unit)? = null

    /** Set by MainActivity; receives serialized editor state pushed by the web side. */
    var onEditorState: ((json: String) -> Unit)? = null

    /* ------------------------------------------------------------------ */
    /* JS entry points                                                     */
    /* ------------------------------------------------------------------ */

    @JavascriptInterface
    fun postMessage(message: String) {
        val json = try {
            JSONObject(message)
        } catch (e: Exception) {
            return
        }

        val id = json.optLong("id")
        val plugin = json.optString("plugin")
        val method = json.optString("method")
        val args = json.optJSONObject("args") ?: JSONObject()
        val operationId = json.optString("operationId", id.toString())

        // Media picker requests are handled on the main thread by MainActivity
        // and answered later, once the user finishes choosing files.
        val pickerType = when (method) {
            "openMediaPicker" -> args.optString("type", "media")
            "pickImage" -> "image"
            "pickVideo" -> "video"
            "pickAudio" -> "audio"
            "pickMedia" -> "media"
            else -> null
        }

        if (plugin == "VireonMedia" && pickerType != null) {
            val multiple = args.optBoolean("multiple", false)
            mainHandler.post {
                val launcher = onOpenMediaPicker
                if (launcher == null) {
                    respondError(id, "PICKER_UNAVAILABLE", "Media picker is not attached to an Activity")
                } else {
                    launcher(pickerType, multiple, id)
                }
            }
            return
        }

        executor.execute {
            try {
                val result = dispatch(plugin, method, args, operationId)
                respond(id, result)
            } catch (e: BridgeException) {
                respondError(id, e.code, e.message ?: "Native error", e.details, e.cancelled)
            } catch (e: Exception) {
                respondError(id, "NATIVE_ERROR", e.message ?: e.javaClass.simpleName)
            }
        }
    }

    /** Synchronous bootstrap payload read by src/lib/native/index.ts. */
    @JavascriptInterface
    fun getInfo(): String {
        val info = CapabilityReporter.describe(context, freeStorageBytes())
        info.put("version", BuildConfig.VERSION_NAME)
        info.put("versionCode", BuildConfig.VERSION_CODE)
        info.put("mediaDir", mediaDir.absolutePath)
        info.put("filesDir", context.filesDir.absolutePath)
        info.put("cacheDir", context.cacheDir.absolutePath)
        return info.toString()
    }

    /**
     * Synchronous absolute path -> WebView-servable URL.
     *
     * Mirrors Capacitor's own `convertFileSrc`: `content://` goes through the
     * content proxy and every other file path through the file proxy. A plain
     * `file://` URL would be blocked because the WebView runs on a secure
     * `https://localhost` origin.
     */
    @JavascriptInterface
    fun webPathFor(path: String): String {
        if (path.isBlank()) return ""
        if (path.startsWith("http://") || path.startsWith("https://") || path.startsWith("data:") || path.startsWith("blob:")) {
            return path
        }
        if (path.startsWith("content://")) {
            return assetBase + path.replace("content:/", "/_capacitor_content_")
        }
        val file = if (path.startsWith("file://")) File(Uri.parse(path).path ?: return "") else File(path)
        if (!isWithinAppStorage(file)) return ""
        val canonical = try {
            file.canonicalFile
        } catch (_: Exception) {
            file
        }
        return "$assetBase/_capacitor_file_${canonical.absolutePath}"
    }

    /** Called by MainActivity when the system picker returns. */
    fun completePicker(requestId: Long, uris: List<Uri>) {
        executor.execute {
            try {
                if (uris.isEmpty()) {
                    respond(requestId, JSONObject().put("success", false).put("message", "CANCELLED").put("files", JSONArray()))
                    return@execute
                }
                val files = JSONArray()
                for (uri in uris) {
                    files.put(importPickedUri(uri))
                }
                respond(requestId, JSONObject().put("success", true).put("files", files))
            } catch (e: Exception) {
                respondError(requestId, "PICKER_COPY_FAILED", e.message ?: "Could not import selected file")
            }
        }
    }

    fun notifyDeepLink(url: String) {
        val payload = JSONObject().put("url", url)
        evaluateJs("window.__vireonBridge && window.__vireonBridge.event('appUrlOpen', ${JSONObject.quote(payload.toString())});")
    }

    /**
     * Warm-start navigation from the native launcher. The web editor loads the
     * project in place instead of reloading the whole bundle, so unsaved work is
     * never discarded by a WebView navigation.
     */
    fun notifyOpenProject(projectId: String) {
        if (!ProjectIndexStore.isValidId(projectId)) return
        val payload = JSONObject().put("projectId", projectId)
        evaluateJs("window.__vireonBridge && window.__vireonBridge.event('openProject', ${JSONObject.quote(payload.toString())});")
    }

    fun notifyNewProject() {
        evaluateJs("window.__vireonBridge && window.__vireonBridge.event('newProject', '{}');")
    }

    /**
     * Open the editor on the project that is already hydrated in the WebView.
     * Used by the launcher's "Open editor" action so a warm start never swaps
     * the user's active project for whatever happens to be newest on disk.
     */
    fun notifyOpenEditor() {
        evaluateJs("window.__vireonBridge && window.__vireonBridge.event('openEditor', '{}');")
    }

    /** Pushes a real editor command into the web editor (undo/redo/split/delete/export/play, panel:<tool>). */
    fun notifyEditorCommand(command: String) {
        evaluateJs(
            "window.__vireonEditorCommand && window.__vireonEditorCommand(" +
                JSONObject.quote(command) + ");"
        )
    }

    /* ------------------------------------------------------------------ */
    /* Dispatch                                                            */
    /* ------------------------------------------------------------------ */

    private fun dispatch(
        plugin: String,
        method: String,
        args: JSONObject,
        operationId: String
    ): JSONObject {
        return when (plugin) {
            "VireonMedia" -> handleMedia(method, args, operationId)
            "VireonFilesystem" -> handleFilesystem(method, args)
            "VireonShare" -> handleShare(method, args)
            "VireonBrowser" -> handleBrowser(method, args)
            "VireonHaptics" -> handleHaptics(method, args)
            "VireonApp" -> handleApp(method)
            "VireonNative" -> handleNative(method, args, operationId)
            "VireonSystem" -> handleSystem(method, args)
            "VireonProjects" -> handleProjects(method, args)
            "VireonEditor" -> handleEditor(method, args, operationId)
            "VireonUpdate" -> handleUpdate(method, args, operationId)
            "VireonAI" -> handleAI(method, args, operationId)
            else -> throw BridgeException("PLUGIN_NOT_FOUND", "Unknown native plugin: $plugin")
        }
    }

    /**
     * Native on-device vision. Inference runs on a bridge worker thread, never
     * on the WebView thread, and every model comes from the APK assets.
     */
    private fun handleAI(method: String, args: JSONObject, operationId: String): JSONObject {
        return when (method) {
            "getAICapabilities", "getCapabilities" -> vision.capabilities()
            "getAIModelStatus" -> vision.modelStatus(args.optString("modelId"))
            "removeBackground", "segmentImage" -> vision.removeBackground(args, operationId)
            "detectFaces" -> vision.detectFaces(args, operationId)
            "cancelAI", "cancel" -> JSONObject().put(
                "cancelled",
                vision.cancel(args.optString("operationId", operationId))
            )
            else -> throw BridgeException("METHOD_NOT_FOUND", "VireonAI.$method is not implemented")
        }
    }

    /** Releases native model instances when the Activity goes away. */
    fun releaseNativeAI() {
        vision.close()
    }

    private fun handleNative(method: String, args: JSONObject, operationId: String): JSONObject {
        return when (method) {
            "getCapabilities", "ping" ->
                CapabilityReporter.describe(context, freeStorageBytes())
                    .put("version", BuildConfig.VERSION_NAME)
                    .put("versionCode", BuildConfig.VERSION_CODE)
            "getVersion" -> JSONObject()
                .put("protocolVersion", BRIDGE_PROTOCOL_VERSION)
                .put("bridgeVersion", BRIDGE_IMPLEMENTATION_VERSION)
                .put("version", BuildConfig.VERSION_NAME)
                .put("versionCode", BuildConfig.VERSION_CODE)
            "cancelOperation" -> {
                val target = args.optString("operationId", operationId)
                JSONObject().put("cancelled", operations.cancel(target))
            }
            else -> throw BridgeException("METHOD_NOT_FOUND", "VireonNative.$method is not implemented")
        }
    }

    private fun handleSystem(method: String, args: JSONObject): JSONObject {
        return when (method) {
            "getCapabilities" -> CapabilityReporter.describe(context, freeStorageBytes())
            "getMemory" -> {
                val info = CapabilityReporter.describe(context, freeStorageBytes())
                info.optJSONObject("capabilities")?.optJSONObject("device") ?: JSONObject()
            }
            "getNetwork" -> NetworkReporter.describe(context)
            "setSystemBars" -> {
                mainHandler.post { SystemBarController.apply(activity, args) }
                JSONObject().put("success", true)
            }
            "requestNotificationPermission" -> {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                    JSONObject().put("requested", false).put("granted", true)
                } else {
                    val granted = context.checkSelfPermission(
                        android.Manifest.permission.POST_NOTIFICATIONS
                    ) == android.content.pm.PackageManager.PERMISSION_GRANTED
                    if (!granted) {
                        mainHandler.post {
                            try {
                                activity.requestPermissions(
                                    arrayOf(android.Manifest.permission.POST_NOTIFICATIONS),
                                    UPDATE_NOTIFICATIONS_REQUEST_CODE
                                )
                            } catch (_: Exception) {
                            }
                        }
                    }
                    JSONObject().put("requested", !granted).put("granted", granted)
                }
            }
            else -> throw BridgeException("METHOD_NOT_FOUND", "VireonSystem.$method is not implemented")
        }
    }

    /**
     * Project index mirror used by the native launcher. Metadata only: the web
     * editor keeps owning project content in IndexedDB.
     */
    private fun handleProjects(method: String, args: JSONObject): JSONObject {
        return when (method) {
            "getIndex" -> {
                val projects = projectIndex.read()
                JSONObject()
                    .put("success", true)
                    .put("projects", projects)
                    .put("count", projects.length())
            }
            "syncIndex" -> {
                val incoming = args.optJSONArray("projects")
                    ?: throw BridgeException("BAD_ARGS", "Missing projects array")
                val saved = projectIndex.replace(incoming)
                JSONObject()
                    .put("success", true)
                    .put("projects", saved)
                    .put("count", saved.length())
            }
            "upsert" -> {
                val project = args.optJSONObject("project")
                    ?: throw BridgeException("BAD_ARGS", "Missing project object")
                JSONObject()
                    .put("success", true)
                    .put("project", projectIndex.upsert(project))
            }
            "remove" -> {
                val id = args.optString("id")
                JSONObject()
                    .put("success", true)
                    .put("removed", projectIndex.remove(id))
            }
            else -> throw BridgeException("METHOD_NOT_FOUND", "VireonProjects.$method is not implemented")
        }
    }

    private fun handleEditor(method: String, args: JSONObject, operationId: String): JSONObject {
        return when (method) {
            "reportState" -> {
                val state = args.optJSONObject("state") ?: JSONObject()
                val json = state.toString()
                mainHandler.post { onEditorState?.invoke(json) }
                JSONObject().put("success", true)
            }
            "getState" -> JSONObject().put("success", true)
            else -> throw BridgeException("METHOD_NOT_FOUND", "VireonEditor.$method is not implemented")
        }
    }

    private fun handleApp(method: String): JSONObject {
        return when (method) {
            "getLaunchUrl" -> {
                val intent = activity.intent
                val data = intent?.data?.toString()
                JSONObject().put("url", data ?: "")
            }
            else -> throw BridgeException("METHOD_NOT_FOUND", "VireonApp.$method is not implemented")
        }
    }

    /**
     * Self-hosted APK updater. Downloads are long-running, cancellable
     * operations; installation always goes through the system installer.
     */
    private fun handleUpdate(method: String, args: JSONObject, operationId: String): JSONObject {
        return when (method) {
            "getState" -> updates.describe()
            "check" -> updates.check(args.optString("manifestUrl"))
            "download" -> {
                operations.begin(operationId)
                try {
                    updates.download(args, operationId)
                } finally {
                    operations.finish(operationId)
                }
            }
            "install" -> updates.install(args.optString("path"))
            "openInstallSettings" -> updates.openInstallSettings()
            "notify" -> updates.notify(args)
            "ensureChannel" -> updates.ensureChannel()
            "clear" -> updates.clear()
            else -> throw BridgeException("METHOD_NOT_FOUND", "VireonUpdate.$method is not implemented")
        }
    }

    /* ------------------------------------------------------------------ */
    /* Media: streaming saves                                              */
    /* ------------------------------------------------------------------ */

    private inner class SaveSession(
        val id: String,
        val uri: Uri?,
        val file: File?,
        val stream: OutputStream,
        val mimeType: String,
        val displayName: String,
        val gallery: Boolean
    ) {
        var bytesWritten: Long = 0
    }

    private fun handleMedia(method: String, args: JSONObject, operationId: String): JSONObject {
        return when (method) {
            "beginSaveFile" -> beginSaveFile(args)
            "writeChunk" -> writeChunk(args)
            "finishSaveFile" -> finishSaveFile(args)
            "cancelSaveFile" -> cancelSaveFile(args)
            "saveVideoToGallery" -> copyIntoGallery(args, "video")
            "saveImageToGallery" -> copyIntoGallery(args, "image")
            "saveAudioToMusic" -> copyIntoGallery(args, "audio")
            "shareFile" -> shareFile(args)
            "getMediaMetadata" -> getMediaMetadata(args)
            "prepareMediaInput", "copyMediaToAppStorage" -> copyMediaToAppStorage(args)
            "exportMediaNatively" -> exportMediaNatively(args, operationId)
            "cancelMediaOperation" -> {
                val target = args.optString("operationId", operationId)
                JSONObject().put("cancelled", operations.cancel(target))
            }
            "releaseMediaResource" -> releaseMediaResource(args)
            "generateThumbnail" -> generateThumbnail(args)
            "getStorageDiagnostics" -> getStorageDiagnostics()
            "cleanStorageCache" -> cleanStorageCache(args)
            "manageProjectCache" -> manageProjectCache(args)
            "getInstalledModelPacks" -> JSONObject().put("success", true).put("models", JSONArray())
            else -> throw BridgeException("METHOD_NOT_FOUND", "VireonMedia.$method is not implemented natively")
        }
    }

    private fun beginSaveFile(args: JSONObject): JSONObject {
        val rawName = args.optString("fileName", "vireon_export")
        val mime = args.optString("mimeType", "application/octet-stream")
        val target = args.optString("target", "gallery")
        val subfolder = args.optString("subfolder", "")
        val displayName = sanitizeFileName(rawName, mime)
        val sessionId = UUID.randomUUID().toString()

        return if (target == "gallery") {
            val collection = collectionForMime(mime)
            val relative = relativePathForMime(mime, subfolder)
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, displayName)
                put(MediaStore.MediaColumns.MIME_TYPE, mime)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    put(MediaStore.MediaColumns.RELATIVE_PATH, relative)
                    put(MediaStore.MediaColumns.IS_PENDING, 1)
                }
            }
            val uri = context.contentResolver.insert(collection, values)
                ?: throw BridgeException("MEDIASTORE_INSERT_FAILED", "Could not create a MediaStore entry")
            val stream = context.contentResolver.openOutputStream(uri)
                ?: throw BridgeException("MEDIASTORE_STREAM_FAILED", "Could not open MediaStore output stream")
            sessions[sessionId] = SaveSession(sessionId, uri, null, stream, mime, displayName, true)
            JSONObject()
                .put("sessionId", sessionId)
                .put("uri", uri.toString())
                .put("fileName", displayName)
                .put("target", "gallery")
        } else {
            val file = uniqueFile(exportCacheDir, displayName)
            val stream = FileOutputStream(file)
            sessions[sessionId] = SaveSession(sessionId, null, file, stream, mime, displayName, false)
            JSONObject()
                .put("sessionId", sessionId)
                .put("uri", "file://${file.absolutePath}")
                .put("path", file.absolutePath)
                .put("fileName", displayName)
                .put("target", "cache")
        }
    }

    private fun writeChunk(args: JSONObject): JSONObject {
        val sessionId = args.optString("sessionId")
        val session = sessions[sessionId]
            ?: throw BridgeException("SESSION_NOT_FOUND", "Save session expired or was cancelled")
        val data = args.optString("data", "")
        if (data.isEmpty()) throw BridgeException("EMPTY_CHUNK", "Received an empty data chunk")
        if (data.length > MAX_CHUNK_BASE64_CHARS) {
            throw BridgeException("CHUNK_TOO_LARGE", "Chunk exceeds the ${MAX_CHUNK_BASE64_CHARS} character limit")
        }
        val bytes = try {
            Base64.decode(data, Base64.DEFAULT)
        } catch (e: Exception) {
            throw BridgeException("BAD_CHUNK", "Chunk is not valid Base64")
        }
        try {
            session.stream.write(bytes)
            session.bytesWritten += bytes.size
        } catch (e: Exception) {
            throw BridgeException("WRITE_FAILED", e.message ?: "Chunk write failed")
        }
        return JSONObject()
            .put("bytesWritten", session.bytesWritten)
            .put("index", args.optInt("index", 0))
    }

    private fun finishSaveFile(args: JSONObject): JSONObject {
        val sessionId = args.optString("sessionId")
        val session = sessions.remove(sessionId)
            ?: throw BridgeException("SESSION_NOT_FOUND", "Save session expired or was cancelled")
        val expected = args.optLong("expectedBytes", -1L)

        try {
            session.stream.flush()
            session.stream.close()
        } catch (e: Exception) {
            cleanupFailedSession(session)
            throw BridgeException("CLOSE_FAILED", e.message ?: "Could not finalise the file")
        }

        if (session.gallery) {
            val uri = session.uri!!
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
                context.contentResolver.update(uri, values, null, null)
            }
            val size = contentUriSize(uri)
            if (size <= 0L) {
                context.contentResolver.delete(uri, null, null)
                throw BridgeException("VERIFY_FAILED", "Saved file is empty or missing from MediaStore")
            }
            if (expected > 0 && size < expected) {
                context.contentResolver.delete(uri, null, null)
                throw BridgeException("VERIFY_FAILED", "Saved file is smaller than expected ($size < $expected bytes)")
            }
            val verified = verifyReadable(uri, session.mimeType)
            if (!verified) {
                context.contentResolver.delete(uri, null, null)
                throw BridgeException("VERIFY_FAILED", "Saved file could not be opened for playback")
            }
            return JSONObject()
                .put("success", true)
                .put("uri", uri.toString())
                .put("path", uri.toString())
                .put("size", size)
                .put("verified", true)
        }

        val file = session.file!!
        if (!file.exists() || file.length() <= 0L) {
            file.delete()
            throw BridgeException("VERIFY_FAILED", "Cached file is empty")
        }
        if (expected > 0 && file.length() != expected) {
            file.delete()
            throw BridgeException("VERIFY_FAILED", "Cached file size mismatch (${file.length()} != $expected)")
        }
        return JSONObject()
            .put("success", true)
            .put("uri", "file://${file.absolutePath}")
            .put("path", file.absolutePath)
            .put("size", file.length())
            .put("verified", true)
    }

    private fun cancelSaveFile(args: JSONObject): JSONObject {
        val session = sessions.remove(args.optString("sessionId")) ?: return JSONObject().put("cancelled", false)
        cleanupFailedSession(session)
        return JSONObject().put("cancelled", true)
    }

    private fun cleanupFailedSession(session: SaveSession) {
        try { session.stream.close() } catch (_: Exception) {}
        try {
            if (session.gallery && session.uri != null) {
                context.contentResolver.delete(session.uri, null, null)
            } else {
                session.file?.delete()
            }
        } catch (_: Exception) {}
    }

    /* ------------------------------------------------------------------ */
    /* Media: gallery copies, metadata, thumbnails, remux                  */
    /* ------------------------------------------------------------------ */

    private fun copyIntoGallery(args: JSONObject, kind: String): JSONObject {
        val raw = args.optString("path")
        if (raw.isEmpty()) throw BridgeException("BAD_ARGS", "Missing path")

        val mime = when (kind) {
            "video" -> guessMimeFromName(raw, "video/mp4")
            "image" -> guessMimeFromName(raw, "image/png")
            else -> guessMimeFromName(raw, "audio/mpeg")
        }
        val name = sanitizeFileName(raw.substringAfterLast('/').substringAfterLast('\\'), mime)

        val collection = collectionForMime(mime)
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, mime)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                put(MediaStore.MediaColumns.RELATIVE_PATH, relativePathForMime(mime, ""))
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
        }
        val targetUri = context.contentResolver.insert(collection, values)
            ?: throw BridgeException("MEDIASTORE_INSERT_FAILED", "Could not create MediaStore entry")

        try {
            openInputStream(raw).use { input ->
                context.contentResolver.openOutputStream(targetUri)?.use { output ->
                    input.copyTo(output, 512 * 1024)
                    output.flush()
                } ?: throw BridgeException("MEDIASTORE_STREAM_FAILED", "Could not open output stream")
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                context.contentResolver.update(
                    targetUri,
                    ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) },
                    null,
                    null
                )
            }
            val size = contentUriSize(targetUri)
            if (size <= 0) throw BridgeException("VERIFY_FAILED", "Copied file is empty")
            return JSONObject()
                .put("success", true)
                .put("uri", targetUri.toString())
                .put("path", targetUri.toString())
                .put("size", size)
        } catch (e: Exception) {
            try { context.contentResolver.delete(targetUri, null, null) } catch (_: Exception) {}
            throw if (e is BridgeException) e else BridgeException("COPY_FAILED", e.message ?: "Copy failed")
        }
    }

    private fun getMediaMetadata(args: JSONObject): JSONObject {
        val raw = args.optString("uri")
        val retriever = MediaMetadataRetriever()
        try {
            setDataSource(retriever, raw)
            fun meta(key: Int): String? = retriever.extractMetadata(key)
            val width = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
            val height = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
            val rotation = meta(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            val durationMs = meta(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            val hasAudio = meta(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) == "yes"
            val bitrate = meta(MediaMetadataRetriever.METADATA_KEY_BITRATE)?.toLongOrNull() ?: 0L
            val mime = meta(MediaMetadataRetriever.METADATA_KEY_MIMETYPE) ?: guessMimeFromName(raw, "video/mp4")
            return JSONObject()
                .put("success", true)
                .put("width", if (rotation == 90 || rotation == 270) height else width)
                .put("height", if (rotation == 90 || rotation == 270) width else height)
                .put("rotation", rotation)
                .put("duration", durationMs / 1000.0)
                .put("mimeType", mime)
                .put("fileSize", sizeOf(raw))
                .put("bitrate", bitrate)
                .put("hasAudio", hasAudio)
        } finally {
            try { retriever.release() } catch (_: Exception) {}
        }
    }

    private fun copyMediaToAppStorage(args: JSONObject): JSONObject {
        val raw = args.optString("uri")
        val name = args.optString("destFileName").ifBlank {
            sanitizeFileName(raw.substringAfterLast('/'), guessMimeFromName(raw, "video/mp4"))
        }
        val target = uniqueFile(mediaDir, sanitizeFileName(name, guessMimeFromName(raw, "video/mp4")))
        openInputStream(raw).use { input ->
            FileOutputStream(target).use { output -> input.copyTo(output, 512 * 1024) }
        }
        if (target.length() <= 0) {
            target.delete()
            throw BridgeException("COPY_FAILED", "Copied file is empty")
        }
        return JSONObject()
            .put("success", true)
            .put("path", target.absolutePath)
            .put("webPath", webPathFor(target.absolutePath))
            .put("name", target.name)
            .put("mimeType", guessMimeFromName(target.name, "video/mp4"))
            .put("size", target.length())
    }

    private fun importPickedUri(uri: Uri): JSONObject {
        val name = queryDisplayName(uri) ?: "picked_${System.currentTimeMillis()}"
        val mime = context.contentResolver.getType(uri) ?: guessMimeFromName(name, "application/octet-stream")
        val safe = sanitizeFileName(name, mime)
        val target = uniqueFile(mediaDir, safe)
        context.contentResolver.openInputStream(uri).use { input ->
            if (input == null) throw BridgeException("PICKER_COPY_FAILED", "Could not read the selected file")
            FileOutputStream(target).use { output -> input.copyTo(output, 512 * 1024) }
        }
        if (target.length() <= 0) {
            target.delete()
            throw BridgeException("PICKER_COPY_FAILED", "Selected file is empty")
        }
        return JSONObject()
            .put("path", target.absolutePath)
            .put("webPath", webPathFor(target.absolutePath))
            .put("name", target.name)
            .put("mimeType", mime)
            .put("size", target.length())
    }

    private fun releaseMediaResource(args: JSONObject): JSONObject {
        val raw = args.optString("path")
        if (raw.isEmpty()) return JSONObject().put("success", false)
        return try {
            val file = File(normalizeBridgePath(raw))
            val base = context.cacheDir.canonicalPath + File.separator
            if (file.canonicalPath.startsWith(base)) {
                file.delete()
                JSONObject().put("success", true)
            } else {
                JSONObject().put("success", false)
            }
        } catch (e: Exception) {
            JSONObject().put("success", false)
        }
    }

    private fun generateThumbnail(args: JSONObject): JSONObject {
        val raw = args.optString("uri")
        val timestampSeconds = args.optDouble("timestampSeconds", 0.0)
        val maxWidth = args.optInt("width", 0)
        val targetHeight = args.optInt("height", 0)
        val quality = args.optInt("quality", 85).coerceIn(30, 100)

        val retriever = MediaMetadataRetriever()
        try {
            setDataSource(retriever, raw)
            val timeUs = (timestampSeconds * 1_000_000L).toLong()
            var bitmap = retriever.getFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                ?: retriever.getFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                ?: throw BridgeException("THUMBNAIL_FAILED", "No video frame available")

            val targetW = when {
                maxWidth > 0 -> maxWidth
                targetHeight > 0 -> (bitmap.width.toFloat() / bitmap.height * targetHeight).toInt()
                else -> bitmap.width.coerceAtMost(720)
            }
            if (targetW > 0 && targetW != bitmap.width) {
                val targetH = (bitmap.height.toFloat() / bitmap.width * targetW).toInt().coerceAtLeast(1)
                val scaled = Bitmap.createScaledBitmap(bitmap, targetW, targetH, true)
                if (scaled !== bitmap) bitmap.recycle()
                bitmap = scaled
            }

            val file = uniqueFile(thumbDir, "thumb_${System.currentTimeMillis()}.jpg")
            FileOutputStream(file).use { out ->
                bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)
            }
            val width = bitmap.width
            val height = bitmap.height
            bitmap.recycle()

            return JSONObject()
                .put("success", true)
                .put("filePath", file.absolutePath)
                .put("webPath", webPathFor(file.absolutePath))
                .put("width", width)
                .put("height", height)
                .put("timestampSeconds", timestampSeconds)
                .put("fromCache", false)
        } finally {
            try { retriever.release() } catch (_: Exception) {}
        }
    }

    /**
     * Native Fast Path: remux/trim a media file without re-encoding using
     * MediaExtractor + MediaMuxer. The result is written straight into the
     * gallery (or the app cache when saveToGallery is false).
     */
    private fun exportMediaNatively(args: JSONObject, operationId: String): JSONObject {
        val input = args.optString("inputUri")
        if (input.isEmpty()) throw BridgeException("BAD_ARGS", "Missing inputUri")
        val startSeconds = args.optDouble("startTime", 0.0).coerceAtLeast(0.0)
        val endSeconds = args.optDouble("endTime", -1.0)
        val saveToGallery = args.optBoolean("saveToGallery", true)
        val outputName = sanitizeFileName(
            args.optString("outputFileName").ifBlank { "vireon_${System.currentTimeMillis()}.mp4" },
            "video/mp4"
        )

        val startUs = (startSeconds * 1_000_000L).toLong()
        val endUs = if (endSeconds > 0) (endSeconds * 1_000_000L).toLong() else Long.MAX_VALUE
        val sourceDurationUs = mediaDurationUs(input)

        operations.begin(operationId)

        val extractor = MediaExtractor()
        var muxer: MediaMuxer? = null
        var tempFile: File? = null
        try {
            setExtractorDataSource(extractor, input)
            val trackMap = HashMap<Int, Int>()
            for (i in 0 until extractor.trackCount) {
                val format = extractor.getTrackFormat(i)
                val mime = format.getString(MediaFormat.KEY_MIME) ?: continue
                if (!mime.startsWith("video/") && !mime.startsWith("audio/")) continue
                extractor.selectTrack(i)
                trackMap[i] = i
            }
            if (trackMap.isEmpty()) throw BridgeException("NO_TRACKS", "No audio or video tracks found in the input")

            val outFile = uniqueFile(exportCacheDir, outputName)
            tempFile = outFile
            val muxerRef = MediaMuxer(outFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            muxer = muxerRef
            val indexMap = HashMap<Int, Int>()
            var maxInputSize = 1 shl 20
            for ((trackIndex, _) in trackMap) {
                val format = extractor.getTrackFormat(trackIndex)
                indexMap[trackIndex] = muxerRef.addTrack(format)
                if (format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
                    maxInputSize = maxOf(maxInputSize, format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE))
                }
            }
            muxerRef.start()

            // A remux cannot start on a P-frame. Seek to the previous sync
            // point and start the output there, otherwise the first seconds
            // decode as garbage. `baseUs` is the real start of the file.
            var baseUs = startUs
            if (startUs > 0) {
                extractor.seekTo(startUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
                val firstUs = extractor.sampleTime
                if (firstUs in 0 until startUs) baseUs = firstUs
            }
            val outputDurationUs = if (endUs != Long.MAX_VALUE) {
                (endUs - baseUs).coerceAtLeast(0L)
            } else {
                (sourceDurationUs - baseUs).coerceAtLeast(0L)
            }

            // 4K keyframes can exceed 1 MB; readSampleData throws if the
            // buffer is too small, which used to abort the whole export.
            val buffer = ByteBuffer.allocate(maxInputSize.coerceIn(1 shl 20, 16 shl 20))
            val info = MediaCodec.BufferInfo()
            operations.progress(operationId, 0L, outputDurationUs, "exporting", minIntervalMs = 0)
            while (true) {
                operations.throwIfCancelled(operationId)
                val size = extractor.readSampleData(buffer, 0)
                if (size < 0) break
                val timeUs = extractor.sampleTime
                if (timeUs > endUs) break
                if (timeUs >= baseUs) {
                    info.offset = 0
                    info.size = size
                    info.presentationTimeUs = timeUs - baseUs
                    info.flags = if (extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0
                    val outTrack = indexMap[extractor.sampleTrackIndex] ?: -1
                    if (outTrack >= 0) muxerRef.writeSampleData(outTrack, buffer, info)
                    operations.progress(
                        operationId,
                        (timeUs - baseUs).coerceAtLeast(0L),
                        outputDurationUs,
                        "exporting"
                    )
                }
                if (!extractor.advance()) break
            }
            operations.progress(operationId, outputDurationUs, outputDurationUs, "finalizing", minIntervalMs = 0)

            muxerRef.stop()
            muxerRef.release()
            muxer = null
            extractor.release()

            if (!outFile.exists() || outFile.length() <= 0) {
                throw BridgeException("EXPORT_EMPTY", "Native export produced an empty file")
            }

            return if (saveToGallery) {
                val copy = copyIntoGallery(JSONObject().put("path", outFile.absolutePath), "video")
                val uri = copy.optString("uri")
                val size = copy.optLong("size", outFile.length())
                outFile.delete()
                JSONObject()
                    .put("success", true)
                    .put("path", uri)
                    .put("uri", uri)
                    .put("size", size)
                    .put("savedToGallery", true)
                    .put("actualStartTime", baseUs / 1_000_000.0)
                    .put("duration", outputDurationUs / 1_000_000.0)
            } else {
                JSONObject()
                    .put("success", true)
                    .put("path", outFile.absolutePath)
                    .put("uri", "file://${outFile.absolutePath}")
                    .put("size", outFile.length())
                    .put("savedToGallery", false)
                    .put("actualStartTime", baseUs / 1_000_000.0)
                    .put("duration", outputDurationUs / 1_000_000.0)
            }
        } catch (e: Exception) {
            try { muxer?.release() } catch (_: Exception) {}
            try { extractor.release() } catch (_: Exception) {}
            tempFile?.delete()
            throw if (e is BridgeException) e else BridgeException("EXPORT_FAILED", e.message ?: "Native export failed")
        } finally {
            operations.finish(operationId)
        }
    }

    /* ------------------------------------------------------------------ */
    /* Filesystem                                                          */
    /* ------------------------------------------------------------------ */

    private fun handleFilesystem(method: String, args: JSONObject): JSONObject {
        return when (method) {
            "writeFile" -> {
                val file = resolveFile(args)
                file.parentFile?.mkdirs()
                val data = args.optString("data", "")
                val encoding = args.optString("encoding", "base64")
                val bytes = if (encoding == "base64") Base64.decode(data, Base64.DEFAULT) else data.toByteArray(Charsets.UTF_8)
                FileOutputStream(file).use { it.write(bytes) }
                JSONObject().put("uri", "file://${file.absolutePath}")
            }
            "appendFile" -> {
                val file = resolveFile(args)
                file.parentFile?.mkdirs()
                val data = args.optString("data", "")
                val encoding = args.optString("encoding", "base64")
                val bytes = if (encoding == "base64") Base64.decode(data, Base64.DEFAULT) else data.toByteArray(Charsets.UTF_8)
                FileOutputStream(file, true).use { it.write(bytes) }
                JSONObject().put("uri", "file://${file.absolutePath}")
            }
            "readFile" -> {
                val file = resolveFile(args)
                if (!file.exists()) throw BridgeException("FILE_NOT_FOUND", "File does not exist: ${file.absolutePath}")
                val bytes = file.readBytes()
                val encoding = args.optString("encoding", "base64")
                val data = if (encoding == "base64") Base64.encodeToString(bytes, Base64.NO_WRAP) else String(bytes, Charsets.UTF_8)
                JSONObject().put("data", data)
            }
            "deleteFile" -> {
                val file = resolveFile(args)
                if (file.exists()) file.delete()
                JSONObject()
            }
            "mkdir" -> {
                val file = resolveFile(args)
                file.mkdirs()
                JSONObject()
            }
            "stat" -> {
                val file = resolveFile(args)
                JSONObject()
                    .put("type", if (file.isDirectory) "directory" else "file")
                    .put("size", file.length())
                    .put("mtime", file.lastModified())
                    .put("uri", "file://${file.absolutePath}")
            }
            "readdir" -> {
                val dir = resolveDirectory(args)
                val files = JSONArray()
                dir.listFiles()?.sortedBy { it.name }?.forEach { child ->
                    files.put(
                        JSONObject()
                            .put("name", child.name)
                            .put("type", if (child.isDirectory) "directory" else "file")
                            .put("size", child.length())
                            .put("mtime", child.lastModified())
                            .put("uri", "file://${child.absolutePath}")
                    )
                }
                JSONObject().put("files", files)
            }
            "getUri" -> {
                val file = resolveFile(args)
                JSONObject().put("uri", "file://${file.absolutePath}")
            }
            else -> throw BridgeException("METHOD_NOT_FOUND", "VireonFilesystem.$method is not implemented")
        }
    }

    private fun directoryRoot(directory: String?): File = when (directory) {
        "CACHE" -> context.cacheDir
        "DATA" -> File(context.filesDir, "data").apply { mkdirs() }
        "EXTERNAL", "EXTERNAL_STORAGE" -> mediaDir
        else -> File(context.filesDir, "documents").apply { mkdirs() }
    }

    private fun appStorageRoots(): List<File> = listOfNotNull(
        context.filesDir,
        context.cacheDir,
        context.noBackupFilesDir,
        context.externalCacheDir,
        context.getExternalFilesDir(null)
    )

    private fun isWithinAppStorage(file: File): Boolean {
        val target = try {
            file.canonicalPath
        } catch (_: Exception) {
            return false
        }
        return appStorageRoots().any { root ->
            val base = try {
                root.canonicalPath
            } catch (_: Exception) {
                return@any false
            }
            target == base || target.startsWith(base + File.separator)
        }
    }

    private fun resolveReadableFile(raw: String): File {
        val path = if (raw.startsWith("file://")) {
            Uri.parse(raw).path ?: raw.removePrefix("file://")
        } else {
            raw
        }
        val file = File(path)
        if (!isWithinAppStorage(file)) {
            throw BridgeException("PATH_TRAVERSAL", "Path escapes app storage")
        }
        return file
    }

    private fun sandboxRoots(): List<File> = listOf(
        directoryRoot("DOCUMENTS"),
        directoryRoot("DATA"),
        directoryRoot("CACHE"),
        directoryRoot("EXTERNAL"),
        projectsDir
    )

    private fun isWithinSandbox(file: File): Boolean {
        val target = try {
            file.canonicalPath
        } catch (_: Exception) {
            return false
        }
        return sandboxRoots().any { root ->
            val base = try {
                root.canonicalPath
            } catch (_: Exception) {
                return@any false
            }
            target == base || target.startsWith(base + File.separator)
        }
    }

    private fun normalizeBridgePath(raw: String): String {
        if (!raw.startsWith("file://")) return raw
        return try {
            Uri.parse(raw).path ?: raw.removePrefix("file://")
        } catch (_: Exception) {
            raw.removePrefix("file://")
        }
    }

    private fun resolveFile(args: JSONObject): File {
        val raw = args.optString("path")
        if (raw.isBlank()) throw BridgeException("BAD_ARGS", "Missing path")
        val cleaned = normalizeBridgePath(raw)
        if (cleaned.startsWith("/")) {
            val file = File(cleaned)
            if (!isWithinSandbox(file)) {
                throw BridgeException("PATH_TRAVERSAL", "Path escapes the app sandbox")
            }
            return file
        }
        val root = directoryRoot(args.optString("directory", "DOCUMENTS"))
        val file = File(root, cleaned)
        val base = root.canonicalPath + File.separator
        if (!file.canonicalPath.startsWith(base)) {
            throw BridgeException("PATH_TRAVERSAL", "Path escapes the app sandbox")
        }
        return file
    }

    private fun resolveDirectory(args: JSONObject): File {
        val raw = args.optString("path", "")
        val root = directoryRoot(args.optString("directory", "DOCUMENTS"))
        val cleaned = normalizeBridgePath(raw)
        if (cleaned.isBlank() || cleaned == "." || cleaned == "/") return root
        if (cleaned.startsWith("/")) {
            val dir = File(cleaned)
            if (!isWithinSandbox(dir)) {
                throw BridgeException("PATH_TRAVERSAL", "Path escapes the app sandbox")
            }
            return dir
        }
        val dir = File(root, cleaned)
        val base = root.canonicalPath + File.separator
        if (dir.canonicalPath != root.canonicalPath && !dir.canonicalPath.startsWith(base)) {
            throw BridgeException("PATH_TRAVERSAL", "Path escapes the app sandbox")
        }
        return dir
    }

    /* ------------------------------------------------------------------ */
    /* Share, browser, haptics                                             */
    /* ------------------------------------------------------------------ */

    private fun handleShare(method: String, args: JSONObject): JSONObject {
        if (method != "share") throw BridgeException("METHOD_NOT_FOUND", "VireonShare.$method is not implemented")
        return shareFile(args)
    }

    private fun shareFile(args: JSONObject): JSONObject {
        val files = args.optJSONArray("files")
        val single = args.optString("path").ifBlank { args.optString("uri") }
        val uriStrings = mutableListOf<String>()
        if (files != null) {
            for (i in 0 until files.length()) uriStrings.add(files.getString(i))
        } else if (single.isNotBlank()) {
            uriStrings.add(single)
        }

        if (uriStrings.isEmpty()) {
            throw BridgeException("BAD_ARGS", "No file provided to share")
        }

        val uris = uriStrings.map { toShareableUri(it) }
        val mime = guessMimeFromName(uris.first().toString(), "application/octet-stream")

        val intent = if (uris.size == 1) {
            Intent(Intent.ACTION_SEND).apply {
                type = mime
                putExtra(Intent.EXTRA_STREAM, uris.first())
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
        } else {
            Intent(Intent.ACTION_SEND_MULTIPLE).apply {
                type = mime
                putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(uris))
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
        }
        args.optString("text").takeIf { it.isNotBlank() }?.let { intent.putExtra(Intent.EXTRA_TEXT, it) }
        args.optString("title").takeIf { it.isNotBlank() }?.let { intent.putExtra(Intent.EXTRA_SUBJECT, it) }

        mainHandler.post {
            activity.startActivity(Intent.createChooser(intent, args.optString("dialogTitle", "Share")))
        }
        return JSONObject().put("success", true).put("shared", uris.size)
    }

    private fun toShareableUri(raw: String): Uri {
        return when {
            raw.startsWith("content://") -> Uri.parse(raw)
            raw.startsWith("file://") -> {
                val file = File(Uri.parse(raw).path ?: raw.removePrefix("file://"))
                if (!isWithinSandbox(file)) {
                    throw BridgeException("PATH_TRAVERSAL", "File is outside the app sandbox")
                }
                providerUri(file)
            }
            raw.startsWith("/") -> {
                val file = File(raw)
                if (!isWithinSandbox(file)) {
                    throw BridgeException("PATH_TRAVERSAL", "File is outside the app sandbox")
                }
                providerUri(file)
            }
            else -> Uri.parse(raw)
        }
    }

    private fun providerUri(file: File): Uri =
        FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)

    private fun handleBrowser(method: String, args: JSONObject): JSONObject {
        if (method != "open") throw BridgeException("METHOD_NOT_FOUND", "VireonBrowser.$method is not implemented")
        val url = args.optString("url").trim()
        if (url.isBlank()) throw BridgeException("BAD_ARGS", "Missing url")
        val uri = Uri.parse(url)
        val scheme = uri.scheme?.lowercase()
        if (scheme != "http" && scheme != "https" && scheme != "mailto" && scheme != "tel") {
            throw BridgeException("BAD_ARGS", "Unsupported URL scheme")
        }
        mainHandler.post {
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW, uri))
            } catch (_: Exception) {
            }
        }
        return JSONObject().put("opened", true)
    }

    private fun handleHaptics(method: String, args: JSONObject): JSONObject {
        val vibrator = getVibrator()
        if (vibrator == null || !vibrator.hasVibrator()) return JSONObject().put("performed", false)
        when (method) {
            "impact" -> {
                val duration = when (args.optString("style", "MEDIUM")) {
                    "HEAVY" -> 24L
                    "LIGHT" -> 8L
                    else -> 14L
                }
                vibrate(vibrator, longArrayOf(0, duration))
            }
            "notification" -> vibrate(vibrator, longArrayOf(0, 12, 60, 12))
            "selection" -> vibrate(vibrator, longArrayOf(0, 6))
            else -> throw BridgeException("METHOD_NOT_FOUND", "VireonHaptics.$method is not implemented")
        }
        return JSONObject().put("performed", true)
    }

    private fun getVibrator(): Vibrator? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val manager = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
            manager?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
    }

    private fun vibrate(vibrator: Vibrator, pattern: LongArray) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1))
            } else {
                @Suppress("DEPRECATION")
                vibrator.vibrate(pattern, -1)
            }
        } catch (_: Exception) {
        }
    }

    /* ------------------------------------------------------------------ */
    /* Storage diagnostics                                                 */
    /* ------------------------------------------------------------------ */

    private fun getStorageDiagnostics(): JSONObject {
        val stat = StatFs(context.filesDir.absolutePath)
        val free = stat.availableBytes
        val total = stat.totalBytes
        return JSONObject()
            .put("success", true)
            .put("freeStorageBytes", free)
            .put("totalStorageBytes", total)
            .put("appCacheBytes", dirSize(context.cacheDir))
            .put("thumbnailCacheBytes", dirSize(thumbDir))
            .put("proxyCacheBytes", dirSize(File(context.cacheDir, "vireon-proxies")))
            .put("projectCacheBytes", dirSize(projectsDir))
            .put("modelStorageBytes", dirSize(File(context.filesDir, "models")))
            .put("tempStorageBytes", dirSize(exportCacheDir))
    }

    private fun cleanStorageCache(args: JSONObject): JSONObject {
        val target = args.optString("target", "all_cache")
        val targets = when (target) {
            "thumbnails" -> listOf(thumbDir)
            "proxies" -> listOf(File(context.cacheDir, "vireon-proxies"))
            "waveforms" -> listOf(File(context.cacheDir, "vireon-waveforms"))
            "temp" -> listOf(exportCacheDir)
            else -> listOf(context.cacheDir)
        }
        var freed = 0L
        for (dir in targets) {
            freed += dirSize(dir)
            deleteChildren(dir)
        }
        return JSONObject().put("success", true).put("freedBytes", freed)
    }

    private fun manageProjectCache(args: JSONObject): JSONObject {
        val projectId = sanitizeFileName(args.optString("projectId", "default"), "application/octet-stream")
        val action = args.optString("action", "getInfo")
        val dir = File(projectsDir, projectId)
        return when (action) {
            "clear", "delete" -> {
                val freed = dirSize(dir)
                deleteChildren(dir)
                if (action == "delete") dir.delete()
                JSONObject().put("success", true).put("freedBytes", freed).put("exists", dir.exists())
            }
            else -> JSONObject()
                .put("success", true)
                .put("exists", dir.exists())
                .put("path", dir.absolutePath)
                .put("sizeBytes", dirSize(dir))
                .put("fileCount", countFiles(dir))
        }
    }

    /* ------------------------------------------------------------------ */
    /* Helpers                                                             */
    /* ------------------------------------------------------------------ */

    private fun freeStorageBytes(): Long = try {
        StatFs(context.filesDir.absolutePath).availableBytes
    } catch (_: Exception) {
        0L
    }

    private fun respond(id: Long, result: JSONObject) {
        evaluateJs("window.__vireonBridge && window.__vireonBridge.resolve($id, true, ${JSONObject.quote(result.toString())});")
    }

    private fun respondError(
        id: Long,
        code: String,
        message: String,
        details: JSONObject? = null,
        cancelled: Boolean = false
    ) {
        val payload = JSONObject().put("code", code).put("message", message)
        if (details != null) payload.put("details", details)
        if (cancelled) payload.put("cancelled", true)
        evaluateJs("window.__vireonBridge && window.__vireonBridge.resolve($id, false, ${JSONObject.quote(payload.toString())});")
    }

    private fun evaluateJs(script: String) {
        mainHandler.post {
            try {
                webViewProvider()?.evaluateJavascript(script, null)
            } catch (_: Exception) {
            }
        }
    }

    private fun uniqueFile(dir: File, name: String): File {
        dir.mkdirs()
        var candidate = File(dir, name)
        if (!candidate.exists()) return candidate
        val base = name.substringBeforeLast('.', name)
        val ext = name.substringAfterLast('.', "")
        var counter = 1
        while (candidate.exists()) {
            val suffix = if (ext.isBlank()) "" else ".$ext"
            candidate = File(dir, "${base}_${counter++}$suffix")
        }
        return candidate
    }

    private fun sanitizeFileName(raw: String, mime: String): String {
        var name = raw.trim().substringAfterLast('/').substringAfterLast('\\')
            .replace(Regex("[^a-zA-Z0-9._\\-]"), "_")
        if (name.isEmpty()) name = "vireon_${System.currentTimeMillis()}"
        val ext = extensionForMime(mime)
        if (ext.isNotEmpty() && !name.lowercase().endsWith(".$ext")) {
            name = name.substringBeforeLast('.', name) + ".$ext"
        }
        return name
    }

    private fun extensionForMime(mime: String): String = when {
        mime.contains("mp4") -> "mp4"
        mime.contains("webm") -> "webm"
        mime.contains("quicktime") -> "mov"
        mime.contains("png") -> "png"
        mime.contains("jpeg") || mime.contains("jpg") -> "jpg"
        mime.contains("webp") -> "webp"
        mime.contains("mpeg") && mime.startsWith("audio/") -> "mp3"
        mime.contains("wav") -> "wav"
        mime.contains("m4a") || mime.contains("mp4a") -> "m4a"
        mime.contains("ogg") -> "ogg"
        mime.contains("json") -> "json"
        else -> ""
    }

    private fun guessMimeFromName(name: String, fallback: String): String {
        val ext = name.substringAfterLast('.', "").lowercase()
        return when (ext) {
            "mp4" -> "video/mp4"
            "webm" -> "video/webm"
            "mov" -> "video/quicktime"
            "mkv" -> "video/x-matroska"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "mp3" -> "audio/mpeg"
            "wav" -> "audio/wav"
            "m4a" -> "audio/mp4"
            "ogg" -> "audio/ogg"
            "json" -> "application/json"
            else -> fallback
        }
    }

    private fun collectionForMime(mime: String): Uri = when {
        mime.startsWith("video/") -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
        mime.startsWith("image/") -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        mime.startsWith("audio/") -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
        // MediaStore.Downloads only exists on API 29+; fall back on old devices.
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q -> MediaStore.Downloads.EXTERNAL_CONTENT_URI
        else -> MediaStore.Files.getContentUri("external")
    }

    private fun relativePathForMime(mime: String, subfolder: String): String {
        val base = when {
            mime.startsWith("video/") -> Environment.DIRECTORY_MOVIES
            mime.startsWith("image/") -> Environment.DIRECTORY_PICTURES
            mime.startsWith("audio/") -> Environment.DIRECTORY_MUSIC
            else -> Environment.DIRECTORY_DOWNLOADS
        }
        val folder = subfolder.trim('/').ifBlank { "VireonAI" }
        return "$base/$folder"
    }

    private fun openInputStream(raw: String): InputStream {
        return when {
            raw.startsWith("content://") -> context.contentResolver.openInputStream(Uri.parse(raw))
                ?: throw BridgeException("OPEN_FAILED", "Could not open $raw")
            else -> FileInputStream(resolveReadableFile(raw))
        }
    }

    private fun mediaDurationUs(raw: String): Long {
        return try {
            val retriever = MediaMetadataRetriever()
            try {
                setDataSource(retriever, raw)
                val durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                    ?.toLongOrNull() ?: 0L
                durationMs * 1000L
            } finally {
                try { retriever.release() } catch (_: Exception) {}
            }
        } catch (_: Exception) {
            0L
        }
    }

    private fun sizeOf(raw: String): Long {        return try {
            when {
                raw.startsWith("content://") -> contentUriSize(Uri.parse(raw))
                else -> resolveReadableFile(raw).length()
            }
        } catch (_: Exception) {
            0L
        }
    }

    private fun contentUriSize(uri: Uri): Long {
        return try {
            context.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.SIZE), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) cursor.getLong(0) else 0L
            } ?: 0L
        } catch (_: Exception) {
            0L
        }
    }

    private fun queryDisplayName(uri: Uri): String? {
        return try {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) cursor.getString(0) else null
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun setDataSource(retriever: MediaMetadataRetriever, raw: String) {
        when {
            raw.startsWith("content://") -> retriever.setDataSource(context, Uri.parse(raw))
            else -> retriever.setDataSource(resolveReadableFile(raw).absolutePath)
        }
    }

    private fun setExtractorDataSource(extractor: MediaExtractor, raw: String) {
        when {
            raw.startsWith("content://") -> extractor.setDataSource(context, Uri.parse(raw), null)
            else -> extractor.setDataSource(resolveReadableFile(raw).absolutePath)
        }
    }

    private fun verifyReadable(uri: Uri, mime: String): Boolean {
        return try {
            when {
                mime.startsWith("video/") || mime.startsWith("audio/") -> {
                    val retriever = MediaMetadataRetriever()
                    try {
                        retriever.setDataSource(context, uri)
                        val duration = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
                        duration > 0L
                    } finally {
                        retriever.release()
                    }
                }
                mime.startsWith("image/") -> {
                    context.contentResolver.openInputStream(uri)?.use { it.read() } != null
                }
                else -> true
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun dirSize(dir: File): Long {
        if (!dir.exists()) return 0L
        if (dir.isFile) return dir.length()
        var total = 0L
        dir.listFiles()?.forEach { total += dirSize(it) }
        return total
    }

    private fun deleteChildren(dir: File) {
        if (!dir.exists()) return
        if (dir.isFile) {
            dir.delete()
            return
        }
        dir.listFiles()?.forEach { child ->
            if (child.isDirectory) child.deleteRecursively() else child.delete()
        }
    }

    private fun countFiles(dir: File): Int {
        if (!dir.exists()) return 0
        if (dir.isFile) return 1
        var count = 0
        dir.listFiles()?.forEach { count += if (it.isDirectory) countFiles(it) else 1 }
        return count
    }

}
